import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from '../worker';
import {
  parseMarketTimeframeSeconds,
  parseMarketCandleCount,
  sanitizeMarketSymbol,
  createMarketStreamResponse,
} from './workerMarketRoutes';

test('query parsers sanitize symbol, timeframe, and clamp candle count', () => {
  assert.equal(sanitizeMarketSymbol('  EUR/USD\r\n  '), 'EUR/USD');
  assert.equal(sanitizeMarketSymbol(''), 'EUR/USD (OTC)');

  assert.equal(parseMarketTimeframeSeconds('5s'), 5);
  assert.equal(parseMarketTimeframeSeconds('1m'), 60);
  assert.equal(parseMarketTimeframeSeconds('5m'), 300);
  assert.equal(parseMarketTimeframeSeconds('1h'), 3600);
  assert.equal(parseMarketTimeframeSeconds('1D'), 86400);
  assert.equal(parseMarketTimeframeSeconds('2'), 5); // clamped lower bound
  assert.equal(parseMarketTimeframeSeconds('999999'), 86400); // clamped upper bound
  assert.equal(parseMarketTimeframeSeconds('invalid'), 60);

  assert.equal(parseMarketCandleCount('999999'), 1500);
  assert.equal(parseMarketCandleCount('2'), 10);
  assert.equal(parseMarketCandleCount(undefined), 250);
});

test('Worker /api/market/snapshot returns 200 valid JSON for major FX, crypto, metals, and Deriv synthetics without DATABASE_URL', async () => {
  const symbols = ['EUR/USD', 'BTC/USD', 'XAU/USD', 'GBP/USD', 'USD/JPY', 'R_100'];

  for (const sym of symbols) {
    const req = new Request(
      `https://bft-nre.pages.dev/api/market/snapshot?symbol=${encodeURIComponent(sym)}&timeframe=60&count=120`,
      { method: 'GET' }
    );
    // Explicitly pass empty env (no DATABASE_URL) to prove market routes never fail with 404 or DB config errors
    const res = await handleApiRequest(req, {});
    assert.equal(res.status, 200, `Expected 200 for ${sym}`);
    assert.match(res.headers.get('content-type') || '', /application\/json/i);
    assert.match(res.headers.get('cache-control') || '', /no-store/i);

    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.timeframeSeconds, 60);
    assert.equal(typeof data.price, 'number');
    assert.ok(data.price > 0, `Expected positive price for ${sym}`);
    assert.ok(Array.isArray(data.candles));
    assert.equal(data.candles.length, 120);
    assert.ok(data.activeCandle && typeof data.activeCandle.close === 'number');
    assert.equal(typeof data.serverTime, 'number');
  }
});

test('Worker /api/market/live-prices and /api/market/ticker return 200 valid JSON across assets', async () => {
  const liveRes = await handleApiRequest(
    new Request('https://bft-nre.pages.dev/api/market/live-prices', { method: 'GET' }),
    {}
  );
  assert.equal(liveRes.status, 200);
  const liveData = await liveRes.json();
  assert.equal(liveData.ok, true);
  assert.ok(liveData.prices['EUR/USD'] > 0);
  assert.ok(liveData.prices['BTC/USD'] > 0);
  assert.ok(liveData.prices['XAU/USD'] > 0);
  assert.ok(liveData.prices['GBP/USD'] > 0);
  assert.ok(liveData.prices['USD/JPY'] > 0);
  assert.ok(liveData.prices['R_100'] > 0);
  assert.ok(liveData.forexRates && liveData.forexRates.EUR > 0);

  const tickerRes = await handleApiRequest(
    new Request('https://bft-nre.pages.dev/api/market/ticker?symbol=R_100&timeframe=60', {
      method: 'GET',
    }),
    {}
  );
  assert.equal(tickerRes.status, 200);
  const tickerData = await tickerRes.json();
  assert.equal(tickerData.ok, true);
  assert.equal(tickerData.symbol, 'R_100');
  assert.ok(tickerData.price > 0);
});

test('Worker /api/market/candles supports string timeframes and rejects non-GET with 405', async () => {
  const candlesRes = await handleApiRequest(
    new Request('https://bft-nre.pages.dev/api/market/candles?symbol=R_25&timeframe=5m&count=40', {
      method: 'GET',
    }),
    {}
  );
  assert.equal(candlesRes.status, 200);
  const candlesData = await candlesRes.json();
  assert.equal(candlesData.ok, true);
  assert.equal(candlesData.timeframeSeconds, 300);
  assert.equal(candlesData.candles.length, 40);

  const postRes = await handleApiRequest(
    new Request('https://bft-nre.pages.dev/api/market/snapshot', { method: 'POST' }),
    {}
  );
  assert.equal(postRes.status, 405);
});

test('Worker /api/market/stream returns SSE init event and terminates cleanly on abort', async () => {
  const controller = new AbortController();
  const req = new Request('https://bft-nre.pages.dev/api/market/stream?symbol=EUR/USD&timeframe=60', {
    method: 'GET',
    signal: controller.signal,
  });
  const res = createMarketStreamResponse(req, 'EUR/USD', '60', {}, { maxDurationMs: 2000, tickIntervalMs: 500 });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/event-stream/i);

  const reader = res.body!.getReader();
  const firstChunk = await reader.read();
  assert.equal(firstChunk.done, false);
  const text = new TextDecoder().decode(firstChunk.value);
  assert.match(text, /event: init/);
  assert.match(text, /"ok":true/);

  controller.abort();
  await reader.cancel();
});
