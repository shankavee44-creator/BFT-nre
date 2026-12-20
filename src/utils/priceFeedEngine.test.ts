import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSynchronizedTickAtTime,
  computeDeterministicCandleForBucket,
  aggregateCandlesForTimeframe,
  getAssetTimeOffsetMs,
  resetAssetMarketState,
  stepOrganicLiveTick,
  appendLiveTick,
  syncAssetStoreWithServerTime,
} from './priceFeedEngine';
import { BackendMarketEngine } from '../server/marketEngine';
import { findAssetBySymbol } from './storage';

test('active candle keeps open fixed and preserves intrabar high/low wicks independently on pullbacks', () => {
  const asset = findAssetBySymbol('EUR/USD (OTC)');
  const tf = 60;
  const tfMs = tf * 1000;
  const offsetMs = getAssetTimeOffsetMs(asset.symbol, tf);
  const bucketTime = Math.floor((1760000000000 + offsetMs) / tfMs) * tfMs - offsetMs;

  let prevOpen: number | null = null;
  let runningMaxHigh = -Infinity;
  let runningMinLow = Infinity;
  let sawPullbackFromHigh = false;
  let sawBounceFromLow = false;

  for (let elapsed = 0; elapsed < tfMs; elapsed += 250) {
    const nowMs = bucketTime + elapsed;
    const tick = computeSynchronizedTickAtTime(asset, nowMs);
    const candle = computeDeterministicCandleForBucket(asset, tf, bucketTime, true, tick.price, nowMs);

    if (prevOpen === null) {
      prevOpen = candle.open;
    } else {
      assert.equal(candle.open, prevOpen, 'open must remain fixed throughout candle period');
    }

    assert.ok(candle.high >= candle.open && candle.high >= candle.close, 'high >= max(open, close)');
    assert.ok(candle.low <= candle.open && candle.low <= candle.close, 'low <= min(open, close)');

    // Monotonicity: once high/low are reached, they must NEVER shrink/move back with body
    assert.ok(
      candle.high >= runningMaxHigh,
      `high must never drop on pullback (was ${runningMaxHigh}, got ${candle.high} at +${elapsed}ms)`
    );
    assert.ok(
      candle.low <= runningMinLow,
      `low must never rise on bounce (was ${runningMinLow}, got ${candle.low} at +${elapsed}ms)`
    );

    if (candle.high > Math.max(candle.open, candle.close)) {
      sawPullbackFromHigh = true;
    }
    if (candle.low < Math.min(candle.open, candle.close)) {
      sawBounceFromLow = true;
    }

    runningMaxHigh = candle.high;
    runningMinLow = candle.low;
  }

  assert.ok(sawPullbackFromHigh, 'candle must form an independent upper wick when pulling back from peak');
  assert.ok(sawBounceFromLow, 'candle must form an independent lower wick when bouncing from trough');

  // Closing the candle must preserve the full bucket extremes with zero jump
  const closed = computeDeterministicCandleForBucket(asset, tf, bucketTime, false, undefined, bucketTime + tfMs);
  assert.equal(closed.open, prevOpen);
  assert.ok(closed.high >= runningMaxHigh);
  assert.ok(closed.low <= runningMinLow);
});

test('5s live ticks preserve reached peak high and trough low when price retraces', () => {
  const btc = findAssetBySymbol('BTC/USD (OTC)');
  const baseTime = Math.floor(1760000100000 / 5000) * 5000;

  let maxHigh = -Infinity;
  let minLow = Infinity;
  let observedRetraceAfterPeak = false;

  for (let ms = 0; ms < 5000; ms += 250) {
    const tick = computeSynchronizedTickAtTime(btc, baseTime + ms);
    assert.ok(tick.high >= maxHigh, '5s active candle high must stay pinned at reached peak');
    assert.ok(tick.low <= minLow, '5s active candle low must stay pinned at reached trough');
    if (tick.price < tick.high && tick.high > tick.open) {
      observedRetraceAfterPeak = true;
    }
    maxHigh = tick.high;
    minLow = tick.low;
  }

  assert.ok(observedRetraceAfterPeak, '5s candle shows upper wick while price retraces from intrabar high');
});

test('external live ticks (e.g. Deriv feed) preserve intrabar high/low without wick sticking to body', () => {
  const r100 = findAssetBySymbol('R_100');
  resetAssetMarketState(r100.symbol);

  const tf = 60;
  const tfMs = tf * 1000;
  const offsetMs = getAssetTimeOffsetMs(r100.symbol, tf);
  const bucketTime = Math.floor((Date.now() + offsetMs) / tfMs) * tfMs - offsetMs;

  // Initialize series at bucket start
  appendLiveTick(r100, r100.basePrice, true, bucketTime + 500);
  const spikeHigh = Number((r100.basePrice + r100.volatility * 12).toFixed(r100.pipDecimals));
  appendLiveTick(r100, spikeHigh, true, bucketTime + 3000);

  // Pull back down significantly
  const pullbackClose = Number((r100.basePrice - r100.volatility * 4).toFixed(r100.pipDecimals));
  appendLiveTick(r100, pullbackClose, true, bucketTime + 6000);

  const series = aggregateCandlesForTimeframe(r100, tf);
  const active = series[series.length - 1];
  assert.equal(active.time, bucketTime);
  assert.equal(active.close, pullbackClose);
  assert.ok(active.high >= spikeHigh, `expected high >= ${spikeHigh} after pullback, got ${active.high}`);

  // When candle rolls to next bucket, closed candle retains spikeHigh
  stepOrganicLiveTick(r100, { nowMs: bucketTime + tfMs + 1000 });
  const afterRoll = aggregateCandlesForTimeframe(r100, tf);
  const closedPrev = afterRoll[afterRoll.length - 2];
  assert.equal(closedPrev.time, bucketTime);
  assert.ok(closedPrev.high >= spikeHigh, 'closed candle must keep previously reached spikeHigh');
});

test('market ticks and OHLC candles are 100% deterministically synchronized across users and server', () => {
  const symbols = ['EUR/USD (OTC)', 'BTC/USD (OTC)', 'XAU/USD (OTC)', 'GBP/JPY (OTC)'];
  const backend = new BackendMarketEngine();

  try {
    for (const sym of symbols) {
      const asset = findAssetBySymbol(sym);

      // Simulate Client A and Client B joining at different moments then querying the same server snapshot
      resetAssetMarketState(asset.symbol);
      const snapA = backend.getMarketSnapshot(sym, 60, 100);
      const clientACandles = syncAssetStoreWithServerTime(asset, 60, snapA.serverTime, snapA.price);

      resetAssetMarketState(asset.symbol);
      const clientBCandles = syncAssetStoreWithServerTime(asset, 60, snapA.serverTime, snapA.price);

      const tailA = clientACandles.slice(-20);
      const tailB = clientBCandles.slice(-20);
      assert.deepEqual(tailA, tailB, `${sym} candles must be bit-for-bit identical across devices`);

      const serverTail = snapA.candles.slice(-20);
      assert.deepEqual(tailA, serverTail, `${sym} client candles must match server snapshot identically`);
    }
  } finally {
    backend.stop();
  }
});

test('historical generation performance remains fast across all timeframes including 1m, 1h, and 1D', () => {
  const asset = findAssetBySymbol('EUR/USD (OTC)');
  const start = performance.now();

  for (const tf of [5, 60, 300, 3600, 86400]) {
    resetAssetMarketState(asset.symbol);
    const candles = aggregateCandlesForTimeframe(asset, tf);
    assert.ok(candles.length >= 2500);
  }

  const elapsedMs = performance.now() - start;
  assert.ok(elapsedMs < 2000, `expected all 5 timeframes (12,500 candles) under 2000ms, took ${elapsedMs.toFixed(1)}ms`);
});

test('all timeframes align strictly to clean epoch boundaries and aggregate identically from the 5s base feed', async () => {
  const { generateDeterministicTimeframeCandles } = await import('./priceFeedEngine');
  const symbols = ['EUR/USD (OTC)', 'BTC/USD (OTC)', 'XAU/USD (OTC)', 'R_100'];
  const timeframes = [5, 15, 30, 60, 300, 900];
  // Fixed mid-bucket timestamp across all timeframes (123.4s past a 15m boundary)
  const fixedNowMs = Math.floor(Date.now() / 900000) * 900000 - 900000 + 123400;

  for (const sym of symbols) {
    const asset = findAssetBySymbol(sym);
    resetAssetMarketState(asset.symbol);

    const seriesByTf = new Map<number, ReturnType<typeof generateDeterministicTimeframeCandles>>();
    for (const tf of timeframes) {
      const candles = generateDeterministicTimeframeCandles(asset, tf, 2500, undefined, fixedNowMs);
      seriesByTf.set(tf, candles);

      // Every candle timestamp must be strictly aligned to Math.floor(ts / tfMs) * tfMs
      const tfMs = tf * 1000;
      for (const c of candles.slice(-25)) {
        assert.equal(c.time % tfMs, 0, `${sym} ${tf}s candle ${c.time} must align to clean epoch boundary`);
      }
    }

    // Active candle close across every timeframe must equal exact live synchronized price
    const live5s = seriesByTf.get(5)!;
    const expectedLivePrice = live5s[live5s.length - 1].close;
    for (const tf of timeframes) {
      const s = seriesByTf.get(tf)!;
      assert.equal(
        s[s.length - 1].close,
        expectedLivePrice,
        `${sym} ${tf}s active close must match 5s live price`
      );
    }

    // Every higher timeframe bucket (15s, 30s, 1m, 5m, 15m) must match exact aggregation of 5s candles
    const base5sMap = new Map(live5s.map((c) => [c.time, c]));
    for (const tf of [15, 30, 60, 300, 900]) {
      const tfMs = tf * 1000;
      const subCount = tfMs / 5000;
      const higher = seriesByTf.get(tf)!;
      // Check recent completed + active candles covered by the 2,500 5s history (~3.47h = 13+ 15m candles)
      const checkTail = higher.slice(-10);
      for (let idx = 0; idx < checkTail.length; idx++) {
        const parent = checkTail[idx];
        const isLast = idx === checkTail.length - 1;
        const children = [];
        for (let k = 0; k < subCount; k++) {
          const child = base5sMap.get(parent.time + k * 5000);
          if (child) children.push(child);
        }
        assert.ok(children.length > 0, `expected 5s children for ${sym} ${tf}s bucket ${parent.time}`);
        assert.equal(parent.open, children[0].open, `${sym} ${tf}s open must match first 5s child open`);
        assert.equal(
          parent.close,
          children[children.length - 1].close,
          `${sym} ${tf}s close must match last 5s child close`
        );
        const maxChildHigh = Math.max(...children.map((c) => c.high));
        const minChildLow = Math.min(...children.map((c) => c.low));
        assert.equal(parent.high, maxChildHigh, `${sym} ${tf}s high must equal max 5s child high (active=${isLast})`);
        assert.equal(parent.low, minChildLow, `${sym} ${tf}s low must equal min 5s child low (active=${isLast})`);
      }
    }
  }
});

test('server snapshots match client candles across all intraday timeframes (5s, 15s, 30s, 1m, 5m, 15m)', () => {
  const asset = findAssetBySymbol('EUR/USD (OTC)');
  const backend = new BackendMarketEngine();
  try {
    for (const tf of [5, 15, 30, 60, 300, 900]) {
      resetAssetMarketState(asset.symbol);
      const snap = backend.getMarketSnapshot('EUR/USD (OTC)', tf, 100);
      const client = syncAssetStoreWithServerTime(asset, tf, snap.serverTime, snap.price);
      assert.deepEqual(
        client.slice(-30),
        snap.candles.slice(-30),
        `client and server candles must match identically for ${tf}s`
      );
    }
  } finally {
    backend.stop();
  }
});
