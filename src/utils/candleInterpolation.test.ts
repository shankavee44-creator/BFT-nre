import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampFrameDeltaMs,
  computeExpLerpAlpha,
  stepInterpolatedCandleBar,
  stepInterpolatedLivePrice,
  type InterpolatableCandleBar,
} from './candleInterpolation';

test('clampFrameDeltaMs prevents negative deltas and clamps large pause spikes', () => {
  assert.equal(clampFrameDeltaMs(-10), 0);
  assert.equal(clampFrameDeltaMs(NaN), 0);
  assert.equal(clampFrameDeltaMs(16.67), 16.67);
  assert.equal(clampFrameDeltaMs(450, 50), 50);
});

test('computeExpLerpAlpha is frame-rate independent across 60Hz vs 120Hz', () => {
  // Two 8.33ms frames (120Hz) should match one 16.66ms frame (60Hz)
  const a120 = computeExpLerpAlpha(8.333, 75);
  const a60 = computeExpLerpAlpha(16.666, 75);
  const twoSteps = 1 - (1 - a120) * (1 - a120);
  assert.ok(Math.abs(twoSteps - a60) < 1e-6);

  // At dt === halfLife, alpha === 0.5
  assert.ok(Math.abs(computeExpLerpAlpha(75, 75) - 0.5) < 1e-6);
});

test('stepInterpolatedCandleBar smoothly glides close, high, and low and converges to exact shared target', () => {
  const start: InterpolatableCandleBar = {
    time: 1700000000,
    open: 1.0840,
    high: 1.0842,
    low: 1.0839,
    close: 1.0840,
  };
  const target: InterpolatableCandleBar = {
    time: 1700000000,
    open: 1.0840,
    high: 1.0850,
    low: 1.0838,
    close: 1.0848,
  };

  let cur = start;
  const closes: number[] = [];
  let settled = false;

  for (let i = 0; i < 60; i++) {
    const res = stepInterpolatedCandleBar(cur, target, 16.67, {
      halfLifeMs: 70,
      pipDecimals: 5,
    });
    cur = res.bar;
    closes.push(cur.close);

    // OHLC invariants must hold on every single frame
    assert.ok(cur.high >= Math.max(cur.open, cur.close), 'high must be >= max(open, close)');
    assert.ok(cur.low <= Math.min(cur.open, cur.close), 'low must be <= min(open, close)');
    assert.equal(cur.time, target.time);
    assert.equal(cur.open, target.open);

    if (res.settled) {
      settled = true;
      break;
    }
  }

  assert.equal(settled, true, 'interpolation should converge and settle cleanly');
  assert.ok(closes.length >= 6, 'should take multiple smooth frames rather than snapping in 1 frame');
  // Strictly monotonic glide upward toward target.close
  for (let i = 1; i < closes.length; i++) {
    assert.ok(closes[i] >= closes[i - 1], 'close should glide monotonically toward target');
  }
  assert.deepEqual(cur, target, 'final settled candle must equal exact authoritative shared target');
});

test('stepInterpolatedCandleBar preserves exact timestamp on new candle bucket and glides smoothly from open', () => {
  const prevBucket: InterpolatableCandleBar = {
    time: 1700000000,
    open: 1.0840,
    high: 1.0845,
    low: 1.0838,
    close: 1.0844,
  };
  const nextBucket: InterpolatableCandleBar = {
    time: 1700000060,
    open: 1.0844,
    high: 1.0849,
    low: 1.0844,
    close: 1.0849,
  };

  const firstFrame = stepInterpolatedCandleBar(prevBucket, nextBucket, 16.67, {
    halfLifeMs: 75,
    pipDecimals: 5,
  });

  assert.equal(firstFrame.bar.time, nextBucket.time);
  assert.equal(firstFrame.bar.open, nextBucket.open);
  assert.ok(
    firstFrame.bar.close > nextBucket.open && firstFrame.bar.close < nextBucket.close,
    'new candle bucket should glide smoothly from open toward close'
  );
  assert.equal(firstFrame.settled, false);
});

test('stepInterpolatedLivePrice glides smoothly and snaps accurately to authoritative price', () => {
  let price: number | null = 95000.0;
  const target = 95025.5;
  let frames = 0;
  let settled = false;

  while (frames < 90) {
    frames += 1;
    const step = stepInterpolatedLivePrice(price, target, 16.67, {
      halfLifeMs: 65,
      pipDecimals: 2,
    });
    price = step.price;
    if (step.settled) {
      settled = true;
      break;
    }
  }

  assert.equal(settled, true);
  assert.ok(frames >= 5);
  assert.equal(price, target);
});
