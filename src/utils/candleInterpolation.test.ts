import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampFrameDeltaMs,
  computeExpLerpAlpha,
  stepUnifiedLiveFrame,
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

test('stepUnifiedLiveFrame locks candle close/high/low strictly to single displayPrice every frame', () => {
  const startBar: InterpolatableCandleBar = {
    time: 1700000000,
    open: 1.0840,
    high: 1.0841,
    low: 1.0839,
    close: 1.0840,
  };
  // Simulate targetPrice arriving slightly ahead of targetBar.close
  const targetBar: InterpolatableCandleBar = {
    time: 1700000000,
    open: 1.0840,
    high: 1.08425,
    low: 1.0839,
    close: 1.08415,
  };
  const targetPrice = 1.08425;

  let curBar = startBar;
  let curPrice: number | null = startBar.close;
  let settled = false;
  let frames = 0;

  for (let i = 0; i < 60; i++) {
    frames += 1;
    const step = stepUnifiedLiveFrame(
      {
        currentDisplayPrice: curPrice,
        currentBar: curBar,
        targetBar,
        targetPrice,
        dtMs: 16.67,
      },
      { halfLifeMs: 60, pipDecimals: 5 }
    );

    // CRITICAL INVARIANT: exact lock between candle close and price line displayPrice
    assert.equal(step.bar.close, step.displayPrice, 'candle close must match displayPrice bit-for-bit');
    assert.equal(step.bar.open, startBar.open, 'candle open must remain anchored');
    assert.equal(step.bar.time, targetBar.time, 'candle timestamp must stay on shared slot');
    assert.ok(
      step.bar.high >= Math.max(step.bar.open, step.displayPrice),
      'high must track upward displayPrice with zero lag'
    );
    assert.ok(
      step.bar.low <= Math.min(step.bar.open, step.displayPrice),
      'low must enclose open and displayPrice'
    );

    // For a clean upward push, live high tracks displayPrice directly while gliding
    if (!step.settled && step.displayPrice > startBar.high) {
      assert.equal(step.bar.high, step.displayPrice, 'rising wick tip must lock to displayPrice');
    }

    curBar = step.bar;
    curPrice = step.displayPrice;
    if (step.settled) {
      settled = true;
      break;
    }
  }

  assert.equal(settled, true);
  assert.ok(frames >= 5, 'should glide across multiple frames');
  assert.equal(curPrice, targetPrice);
  assert.equal(curBar.close, targetPrice);
  assert.equal(curBar.high, targetPrice);
});

test('stepUnifiedLiveFrame eliminates ghost gap on candle rollover by snapping open to previous close', () => {
  const prevBucket: InterpolatableCandleBar = {
    time: 1700000000,
    open: 1.08400,
    high: 1.08440,
    low: 1.08390,
    close: 1.08425,
  };
  // Suppose the next bucket payload carries a slight boundary discrepancy
  const nextBucket: InterpolatableCandleBar = {
    time: 1700000060,
    open: 1.08418,
    high: 1.08445,
    low: 1.08418,
    close: 1.08445,
  };

  const firstFrame = stepUnifiedLiveFrame(
    {
      currentDisplayPrice: 1.08425,
      currentBar: prevBucket,
      targetBar: nextBucket,
      targetPrice: 1.08445,
      prevClosedClose: prevBucket.close,
      snapRolloverOpen: true,
      dtMs: 16.67,
    },
    { halfLifeMs: 60, pipDecimals: 5 }
  );

  assert.equal(firstFrame.rolledOver, true);
  assert.equal(firstFrame.bar.time, nextBucket.time);
  assert.equal(firstFrame.bar.open, prevBucket.close, 'new candle open must snap to previous close');
  assert.equal(firstFrame.bar.close, firstFrame.displayPrice);
  assert.ok(
    firstFrame.displayPrice > prevBucket.close && firstFrame.displayPrice < 1.08445,
    'displayPrice must glide smoothly from snapped rollover open toward targetPrice'
  );
  assert.equal(firstFrame.settled, false);
});

test('stepUnifiedLiveFrame preserves intra-candle pullback wick on settle without detaching close', () => {
  const curBar: InterpolatableCandleBar = {
    time: 1700000000,
    open: 1.08400,
    high: 1.08420,
    low: 1.08395,
    close: 1.08410,
  };
  const targetBar: InterpolatableCandleBar = {
    time: 1700000000,
    open: 1.08400,
    high: 1.08460, // intra-tick spike that already pulled back
    low: 1.08395,
    close: 1.08405,
  };

  let cur = curBar;
  let price: number | null = curBar.close;
  for (let i = 0; i < 60; i++) {
    const res = stepUnifiedLiveFrame(
      {
        currentDisplayPrice: price,
        currentBar: cur,
        targetBar,
        targetPrice: 1.08405,
        dtMs: 16.67,
      },
      { halfLifeMs: 60, pipDecimals: 5 }
    );
    assert.equal(res.bar.close, res.displayPrice);
    cur = res.bar;
    price = res.displayPrice;
    if (res.settled) break;
  }

  assert.equal(cur.close, 1.08405);
  assert.equal(price, 1.08405);
  assert.equal(cur.high, 1.08460, 'historical intra-candle spike wick must be preserved');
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
      halfLifeMs: 60,
      pipDecimals: 5,
    });
    cur = res.bar;
    closes.push(cur.close);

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
  assert.ok(closes.length >= 5, 'should take multiple smooth frames rather than snapping in 1 frame');
  for (let i = 1; i < closes.length; i++) {
    assert.ok(closes[i] >= closes[i - 1], 'close should glide monotonically toward target');
  }
  assert.equal(cur.close, target.close);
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
    halfLifeMs: 60,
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
      halfLifeMs: 60,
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
