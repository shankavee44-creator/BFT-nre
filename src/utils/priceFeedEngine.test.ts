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
