import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignBucketStartMs,
  hasAlignedTimeframeSpacing,
  MARKET_NO_CACHE_CONTROL,
  MonotonicTickGuard,
  resolveRolloverPrevClose,
  shouldForceAuthoritativeResync,
} from './candleResync.ts';
import {
  appendLiveTick,
  computeSynchronizedTickAtTime,
  generateDeterministicTimeframeCandles,
  resetAssetMarketState,
  syncAssetStoreWithServerTime,
} from './priceFeedEngine.ts';
import { findAssetBySymbol } from './storage.ts';

const ALL_SIX_TIMEFRAMES = [5, 15, 30, 60, 300, 900] as const;

test('alignBucketStartMs aligns all 6 timeframes strictly to UTC epoch boundaries', () => {
  const sampleMs = 1798203087432; // arbitrary mid-second UTC timestamp
  for (const tf of ALL_SIX_TIMEFRAMES) {
    const tfMs = tf * 1000;
    const aligned = alignBucketStartMs(sampleMs, tf);
    assert.equal(aligned % tfMs, 0, `tf=${tf}s must align to UTC epoch boundary`);
    assert.ok(aligned <= sampleMs && aligned + tfMs > sampleMs);
  }
});

test('hasAlignedTimeframeSpacing validates uniform UTC spacing and rejects stale previous-timeframe bars', () => {
  const now = 1798203120000;
  const asset = findAssetBySymbol('EUR/USD (OTC)');
  const c5 = generateDeterministicTimeframeCandles(asset, 5, 40, undefined, now);
  const c60 = generateDeterministicTimeframeCandles(asset, 60, 40, undefined, now);

  assert.equal(hasAlignedTimeframeSpacing(c5, 5), true);
  assert.equal(hasAlignedTimeframeSpacing(c60, 60), true);
  // Stale 5s candles must be rejected when checking 60s timeframe
  assert.equal(hasAlignedTimeframeSpacing(c5, 60), false);
  // Stale 60s candles must be rejected when checking 5s timeframe
  assert.equal(hasAlignedTimeframeSpacing(c60, 5), false);
  // Unaligned shifted bar must be rejected
  assert.equal(
    hasAlignedTimeframeSpacing(
      c5.map((bar) => ({ time: bar.time + 1000 })),
      5
    ),
    false
  );
  assert.equal(hasAlignedTimeframeSpacing([], 5), false);
});

test('multi-user deterministic OHLC parity across all 6 timeframes (5s, 15s, 30s, 1m, 5m, 15m)', () => {
  const fixedNow = 1798203123456;
  const symbols = ['EUR/USD (OTC)', 'GBP/JPY (OTC)', 'BTC/USD (OTC)', 'XAU/USD (OTC)'];

  for (const sym of symbols) {
    const asset = findAssetBySymbol(sym);
    const liveSnap = computeSynchronizedTickAtTime(asset, fixedNow);

    for (const tf of ALL_SIX_TIMEFRAMES) {
      const tfMs = tf * 1000;
      const userA = generateDeterministicTimeframeCandles(asset, tf, 60, liveSnap.price, fixedNow);
      const userB = generateDeterministicTimeframeCandles(asset, tf, 60, liveSnap.price, fixedNow);

      assert.equal(userA.length, 60);
      assert.deepEqual(userA, userB, `${sym} tf=${tf}s must produce identical OHLC across users`);
      assert.equal(hasAlignedTimeframeSpacing(userA, tf), true);

      for (let i = 0; i < userA.length; i++) {
        const b = userA[i];
        assert.equal(b.time % tfMs, 0);
        assert.ok(Number.isFinite(b.open) && b.open > 0);
        assert.ok(Number.isFinite(b.high) && b.high >= Math.max(b.open, b.close));
        assert.ok(Number.isFinite(b.low) && b.low <= Math.min(b.open, b.close));
        assert.ok(Number.isFinite(b.close) && b.close > 0);
        if (i > 0) {
          assert.equal(b.time - userA[i - 1].time, tfMs);
        }
      }
    }
  }
});

test('simulated background gap does NOT synthesize flat-bottom 1.08450 spike candles and re-sync matches fresh user', () => {
  const sym = 'EUR/USD (OTC)';
  const asset = findAssetBySymbol(sym);
  resetAssetMarketState(sym);

  const t0 = 1798203000000;
  // User A opens at t0, gets a stale/pinned price 1.08450, then backgrounds tab for 40s (8 x 5s buckets)
  const initial = syncAssetStoreWithServerTime(asset, 5, t0, 1.0845);
  assert.ok(initial.length >= 2500);

  // Stale backgrounded tick arrives for an OLD bucket (t0 - 15000): must be ignored
  const beforeLen = initial.length;
  const lastBefore = initial[initial.length - 1];
  appendLiveTick(asset, 1.0845, true, t0 - 15000);
  const afterStale = syncAssetStoreWithServerTime(asset, 5, t0, computeSynchronizedTickAtTime(asset, t0).price);
  assert.equal(afterStale.length, beforeLen);
  assert.equal(afterStale[afterStale.length - 1].time, lastBefore.time);

  // Tab wakes up 40s later at t1 with authoritative shared tick
  const t1 = t0 + 40_000;
  const authPrice = computeSynchronizedTickAtTime(asset, t1).price;
  appendLiveTick(asset, authPrice, true, t1);
  const userAAfterResume = syncAssetStoreWithServerTime(asset, 5, t1, authPrice);

  // User B joins fresh at t1
  const userBFresh = generateDeterministicTimeframeCandles(asset, 5, userAAfterResume.length, authPrice, t1);

  // Last 30 candles MUST be bit-for-bit identical between returning User A and fresh User B
  assert.deepEqual(
    userAAfterResume.slice(-30),
    userBFresh.slice(-30),
    'Returning tab candles must match fresh user candles with zero spike/gap divergence'
  );

  // Verify NO run of 3+ consecutive flat-bottom 1px vertical spike bars at 1.08450
  const recent = userAAfterResume.slice(-20);
  let flatBottomRun = 0;
  let maxFlatBottomRun = 0;
  for (const bar of recent) {
    if (bar.open === 1.0845 && bar.close === 1.0845 && bar.low === 1.0845 && bar.high > bar.open) {
      flatBottomRun += 1;
      maxFlatBottomRun = Math.max(maxFlatBottomRun, flatBottomRun);
    } else {
      flatBottomRun = 0;
    }
  }
  assert.ok(maxFlatBottomRun < 2, `Unexpected flat-bottom 1.08450 spike run: ${maxFlatBottomRun}`);
});

test('MonotonicTickGuard rejects out-of-order, older-bucket, older-seq, and duplicate ticks', () => {
  const guard = new MonotonicTickGuard();

  guard.anchorAuthoritative({
    symbol: 'EUR/USD (OTC)',
    timeframeSeconds: 60,
    serverTime: 1798203120000,
    price: 1.08505,
    seq: 10,
  });

  // Older sequence rejected
  assert.equal(
    guard.accept({
      symbol: 'EUR/USD (OTC)',
      timeframeSeconds: 60,
      serverTime: 1798203121000,
      seq: 9,
      price: 1.0851,
    }),
    false
  );
  // Duplicate sequence rejected
  assert.equal(
    guard.accept({
      symbol: 'EUR/USD (OTC)',
      timeframeSeconds: 60,
      serverTime: 1798203121000,
      seq: 10,
      price: 1.0851,
    }),
    false
  );
  // Older serverTime rejected
  assert.equal(
    guard.accept({
      symbol: 'EUR/USD (OTC)',
      timeframeSeconds: 60,
      serverTime: 1798203119000,
      seq: 11,
      price: 1.08502,
    }),
    false
  );
  // Duplicate (serverTime, price) rejected
  assert.equal(
    guard.accept({
      symbol: 'EUR/USD (OTC)',
      timeframeSeconds: 60,
      serverTime: 1798203120000,
      price: 1.08505,
    }),
    false
  );
  // Older bucketTime rejected
  assert.equal(
    guard.accept({
      symbol: 'EUR/USD (OTC)',
      timeframeSeconds: 60,
      serverTime: 1798203122000,
      bucketTime: 1798203060000,
      price: 1.0849,
    }),
    false
  );
  // Invalid prices rejected
  assert.equal(
    guard.accept({
      symbol: 'EUR/USD (OTC)',
      timeframeSeconds: 60,
      serverTime: 1798203122000,
      price: Number.NaN,
    }),
    false
  );
  // Fresh monotonic tick accepted
  assert.equal(
    guard.accept({
      symbol: 'EUR/USD (OTC)',
      timeframeSeconds: 60,
      serverTime: 1798203121000,
      seq: 11,
      price: 1.08512,
    }),
    true
  );

  // Switching timeframe resets cursor cleanly
  assert.equal(
    guard.accept({
      symbol: 'EUR/USD (OTC)',
      timeframeSeconds: 5,
      serverTime: 1798203120500,
      seq: 1,
      price: 1.08508,
    }),
    true
  );
});

test('resolveRolloverPrevClose prefers authoritative closed bar and refuses stale refs across gaps', () => {
  const valid = (p: number) => p > 0.9 && p < 1.3;

  // Adjacent rollover prefers incoming authoritative closed bar close
  assert.equal(
    resolveRolloverPrevClose({
      prevTimeSec: 1000,
      nextTimeSec: 1060,
      expectedTfSec: 60,
      incomingClosedBarClose: 1.08515,
      finalizedPrevBarClose: 1.0845,
      isValidPrice: valid,
    }),
    1.08515
  );

  // Non-adjacent multi-bucket gap with no incoming closed bar returns null (never stamps stale 1.08450)
  assert.equal(
    resolveRolloverPrevClose({
      prevTimeSec: 1000,
      nextTimeSec: 1300,
      expectedTfSec: 60,
      incomingClosedBarClose: null,
      finalizedPrevBarClose: 1.0845,
      isValidPrice: valid,
    }),
    null
  );
});

test('shouldForceAuthoritativeResync bypasses 5s debounce on tab return and enforces strict no-store header', () => {
  const base = 1_000_000;
  // Visibility return 1s after previous sync MUST force resync
  assert.equal(
    shouldForceAuthoritativeResync({
      reason: 'visibility',
      lastForceSyncMs: base,
      nowMs: base + 1000,
    }),
    true
  );
  // Pageshow return 800ms after previous sync MUST force resync
  assert.equal(
    shouldForceAuthoritativeResync({
      reason: 'pageshow',
      lastForceSyncMs: base,
      nowMs: base + 800,
    }),
    true
  );
  // Rapid duplicate event within 200ms is coalesced
  assert.equal(
    shouldForceAuthoritativeResync({
      reason: 'visibility',
      lastForceSyncMs: base,
      nowMs: base + 200,
    }),
    false
  );
  // Routine watchdog still respects 5s cadence
  assert.equal(
    shouldForceAuthoritativeResync({
      reason: 'watchdog',
      lastForceSyncMs: base,
      nowMs: base + 2500,
    }),
    false
  );

  // Header contract
  assert.equal(MARKET_NO_CACHE_CONTROL, 'no-store, no-cache, must-revalidate, max-age=0');
});
