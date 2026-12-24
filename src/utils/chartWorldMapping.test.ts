import test from 'node:test';
import assert from 'node:assert/strict';
import type { Candle } from '../types';
import { createInitialDrawing, updateDrawingOnDrag } from './drawingToolsEngine';
import { DEFAULT_INDICATOR_SETTINGS } from './technicalIndicators';
import {
  anchorDrawingToWorld,
  buildChartIndicatorData,
  computeLivePriceAnchor,
  extractSortedBarTimesSec,
  logicalIndexToTimeMs,
  projectDrawingToScreen,
  timeMsToLogicalIndex,
  type WorldCoordMapper,
} from './chartWorldMapping';

function makeCandles(count: number, startSec: number, stepSec: number, basePrice = 1.084): Candle[] {
  const out: Candle[] = [];
  let p = basePrice;
  for (let i = 0; i < count; i++) {
    const delta = Math.sin(i * 0.45) * 0.0004 + 0.00005;
    const open = p;
    const close = Number((open + delta).toFixed(5));
    const high = Number((Math.max(open, close) + 0.00025).toFixed(5));
    const low = Number((Math.min(open, close) - 0.00022).toFixed(5));
    out.push({
      time: startSec + i * stepSec,
      open,
      high,
      low,
      close,
      volume: 100 + i,
    });
    p = close;
  }
  return out;
}

function makeLinearMapper(
  barTimesSec: number[],
  tfSec: number,
  opts: { barSpacing: number; scrollOffsetBars: number; priceMin: number; priceMax: number; height: number }
): WorldCoordMapper {
  const { barSpacing, scrollOffsetBars, priceMin, priceMax, height } = opts;
  return {
    barTimesSec,
    tfSec,
    logicalToX: (logical) => (logical - scrollOffsetBars) * barSpacing + 100,
    xToLogical: (x) => (x - 100) / barSpacing + scrollOffsetBars,
    priceToY: (price) => ((priceMax - price) / (priceMax - priceMin)) * height,
    yToPrice: (y) => priceMax - (y / height) * (priceMax - priceMin),
  };
}

test('world-time mapping converts timestamps to fractional logical indices across interior, past, and future space', () => {
  const times = [1000, 1060, 1120, 1180];
  assert.equal(timeMsToLogicalIndex(1000_000, times, 60), 0);
  assert.equal(timeMsToLogicalIndex(1090_000, times, 60), 1.5);
  assert.equal(timeMsToLogicalIndex(1240_000, times, 60), 4);
  assert.equal(timeMsToLogicalIndex(940_000, times, 60), -1);

  assert.equal(logicalIndexToTimeMs(1.5, times, 60), 1090_000);
  assert.equal(logicalIndexToTimeMs(4, times, 60), 1240_000);
  assert.equal(logicalIndexToTimeMs(-1, times, 60), 940_000);
});

test('drawings stay locked to exact world (timeMs, price) coordinates across pan, zoom, and timeframe switch (1m <-> 5m <-> 15s)', () => {
  const baseStartSec = 1700000400; // aligned to 15m/5m/1m/15s boundary
  const candles1m = makeCandles(60, baseStartSec, 60);
  const candles5m = makeCandles(12, baseStartSec, 300);
  const candles15s = makeCandles(240, baseStartSec, 15);

  const mapper1mInitial = makeLinearMapper(extractSortedBarTimesSec(candles1m), 60, {
    barSpacing: 10,
    scrollOffsetBars: 0,
    priceMin: 1.08,
    priceMax: 1.09,
    height: 400,
  });

  // Draw a trendline from bar 10 (10m) at y=240 (1.084) to bar 25 (25m) at y=120 (1.087)
  let trend = createInitialDrawing('trendline', 200, 240, '#ff8800', 2, 'solid');
  trend = updateDrawingOnDrag(trend, 350, 120);
  const anchored = anchorDrawingToWorld(trend, mapper1mInitial);

  assert.equal(anchored.startTimeMs, (baseStartSec + 10 * 60) * 1000);
  assert.equal(anchored.endTimeMs, (baseStartSec + 25 * 60) * 1000);
  assert.ok(Math.abs((anchored.startPrice ?? 0) - 1.084) < 1e-6);
  assert.ok(Math.abs((anchored.endPrice ?? 0) - 1.087) < 1e-6);

  // Pan +20 bars left and zoom 2x on 1m -> pixel coordinates MUST move cleanly to track the same candles
  const mapper1mPannedZoomed = makeLinearMapper(extractSortedBarTimesSec(candles1m), 60, {
    barSpacing: 20,
    scrollOffsetBars: 5,
    priceMin: 1.08,
    priceMax: 1.09,
    height: 400,
  });
  const projPanned = projectDrawingToScreen(anchored, mapper1mPannedZoomed);
  assert.equal(projPanned.startX, (10 - 5) * 20 + 100);
  assert.equal(projPanned.endX, (25 - 5) * 20 + 100);
  assert.ok(Math.abs(projPanned.startY - 240) < 1e-6);
  assert.ok(Math.abs(projPanned.endY - 120) < 1e-6);

  // Switch to 5m timeframe: bar 10m = bar index 2 on 5m, bar 25m = bar index 5 on 5m
  const mapper5m = makeLinearMapper(extractSortedBarTimesSec(candles5m), 300, {
    barSpacing: 16,
    scrollOffsetBars: 0,
    priceMin: 1.08,
    priceMax: 1.09,
    height: 400,
  });
  const proj5m = projectDrawingToScreen(anchored, mapper5m);
  assert.equal(proj5m.startX, 2 * 16 + 100);
  assert.equal(proj5m.endX, 5 * 16 + 100);
  assert.ok(Math.abs(proj5m.startY - 240) < 1e-6);

  // Switch to 15s timeframe: bar 10m = bar index 40 on 15s, bar 25m = bar index 100 on 15s
  const mapper15s = makeLinearMapper(extractSortedBarTimesSec(candles15s), 15, {
    barSpacing: 10,
    scrollOffsetBars: 0,
    priceMin: 1.08,
    priceMax: 1.09,
    height: 400,
  });
  const proj15s = projectDrawingToScreen(anchored, mapper15s);
  assert.equal(proj15s.startX, 40 * 10 + 100);
  assert.equal(proj15s.endX, 100 * 10 + 100);
});

test('horizontal lines preserve identical price levels across every timeframe', () => {
  const baseStartSec = 1700000400;
  const candles1m = makeCandles(30, baseStartSec, 60);
  const candles5s = makeCandles(120, baseStartSec, 5);

  const mapper1m = makeLinearMapper(extractSortedBarTimesSec(candles1m), 60, {
    barSpacing: 10,
    scrollOffsetBars: 0,
    priceMin: 1.082,
    priceMax: 1.086,
    height: 400,
  });
  const hLine = createInitialDrawing('horizontal-line', 240, 200, '#00e676', 2, 'dashed');
  const anchored = anchorDrawingToWorld(hLine, mapper1m);
  assert.ok(Math.abs((anchored.startPrice ?? 0) - 1.084) < 1e-6);
  assert.equal(anchored.endPrice, anchored.startPrice);

  const mapper5s = makeLinearMapper(extractSortedBarTimesSec(candles5s), 5, {
    barSpacing: 10,
    scrollOffsetBars: 0,
    priceMin: 1.08,
    priceMax: 1.088,
    height: 400,
  });
  const proj5s = projectDrawingToScreen(anchored, mapper5s);
  // 1.084 is halfway between 1.08 and 1.088 -> y = 200
  assert.ok(Math.abs(proj5s.startY - 200) < 1e-6);
  assert.equal(proj5s.endY, proj5s.startY);
});

test('buildChartIndicatorData computes all active indicators with ascending timestamps matching active candles', () => {
  const candles = makeCandles(60, 1700000000, 60);
  const settings = {
    ...DEFAULT_INDICATOR_SETTINGS,
    showSma: true,
    showEma: true,
    showBollinger: true,
    showRsi: true,
    showMacd: true,
    showSupportResistance: true,
    showFib: true,
  };

  const data = buildChartIndicatorData(candles, settings, 5);
  assert.equal(data.sma.length, 60 - 14 + 1);
  assert.equal(data.ema.length, 60 - 9 + 1);
  assert.equal(data.bollingerUpper.length, 60 - 20 + 1);
  assert.equal(data.bollingerLower.length, 60 - 20 + 1);
  assert.equal(data.rsi.length, 60 - 14);
  assert.ok(data.macdLine.length > 20);
  assert.ok(data.macdSignal.length > 10);
  assert.ok(data.macdHistogram.length > 10);
  assert.equal(data.supportResistance.length, 2);
  assert.equal(data.fibonacci.length, 7);
  assert.ok(data.lastRsi !== null && data.lastRsi >= 0 && data.lastRsi <= 100);

  // Timestamps must be strictly ascending
  for (let i = 1; i < data.sma.length; i++) {
    assert.ok(data.sma[i].time > data.sma[i - 1].time);
  }
});

test('computeLivePriceAnchor stays sub-pixel exact across zoom, horizontal pan, and vertical price-scale scroll', () => {
  const layoutLive = computeLivePriceAnchor({
    price: 1.08463,
    lastBarTimeSec: 1700003540,
    lastBarIndex: 59,
    containerWidth: 1000,
    pane0Width: 924,
    pane0Height: 420,
    rightScaleWidth: 76,
    barSpacingPx: 14,
    tfSec: 60,
    tradeDurationSeconds: 60,
    priceToY: () => 213.45,
    logicalToX: () => 684.25,
    timeToX: () => null,
  });

  assert.equal(layoutLive.visibleLine, true);
  assert.equal(layoutLive.visibleCandleAnchor, true);
  assert.equal(layoutLive.edgeState, 'in');
  assert.equal(layoutLive.isOffscreenVertical, false);
  assert.equal(layoutLive.clampedY, 213.45);
  assert.equal(layoutLive.priceY, 213.45);
  assert.equal(layoutLive.candleX, 684.25);
  assert.equal(layoutLive.plotWidth, 924);
  assert.equal(layoutLive.rightScaleWidth, 76);
  assert.equal(layoutLive.countdownOnRight, true);
  assert.equal(layoutLive.countdownX, 694.25);

  // Scrolled left so active candle is off-screen right: line stays locked to exact priceY, candle anchor hides cleanly
  const layoutPannedLeft = computeLivePriceAnchor({
    price: 1.08463,
    lastBarTimeSec: 1700003540,
    lastBarIndex: 59,
    containerWidth: 1000,
    pane0Width: 924,
    pane0Height: 420,
    rightScaleWidth: 76,
    barSpacingPx: 14,
    tfSec: 60,
    tradeDurationSeconds: 60,
    priceToY: () => 188.75,
    logicalToX: () => 1120,
    timeToX: () => null,
  });

  assert.equal(layoutPannedLeft.visibleLine, true);
  assert.equal(layoutPannedLeft.visibleCandleAnchor, false);
  assert.equal(layoutPannedLeft.edgeState, 'in');
  assert.equal(layoutPannedLeft.clampedY, 188.75);

  // Vertical price-scale drag moving current price BELOW pane: line & pill STAY visible clamped to bottom edge
  const layoutBelowPane = computeLivePriceAnchor({
    price: 1.08463,
    lastBarTimeSec: 1700003540,
    lastBarIndex: 59,
    containerWidth: 1000,
    pane0Width: 924,
    pane0Height: 420,
    rightScaleWidth: 76,
    barSpacingPx: 14,
    tfSec: 60,
    tradeDurationSeconds: 60,
    priceToY: () => 455,
    logicalToX: () => 684.25,
    timeToX: () => null,
  });

  assert.equal(layoutBelowPane.visibleLine, true);
  assert.equal(layoutBelowPane.visibleCandleAnchor, false);
  assert.equal(layoutBelowPane.edgeState, 'below');
  assert.equal(layoutBelowPane.isOffscreenVertical, true);
  assert.equal(layoutBelowPane.clampedY, 406);

  // Vertical price-scale drag moving current price ABOVE pane: line & pill STAY visible clamped to top edge
  const layoutAbovePane = computeLivePriceAnchor({
    price: 1.08463,
    lastBarTimeSec: 1700003540,
    lastBarIndex: 59,
    containerWidth: 1000,
    pane0Width: 924,
    pane0Height: 420,
    rightScaleWidth: 76,
    barSpacingPx: 14,
    tfSec: 60,
    tradeDurationSeconds: 60,
    priceToY: () => -60,
    logicalToX: () => 684.25,
    timeToX: () => null,
  });

  assert.equal(layoutAbovePane.visibleLine, true);
  assert.equal(layoutAbovePane.visibleCandleAnchor, false);
  assert.equal(layoutAbovePane.edgeState, 'above');
  assert.equal(layoutAbovePane.isOffscreenVertical, true);
  assert.equal(layoutAbovePane.clampedY, 14);

  // Transient null priceToY during aggressive zoom/resize falls back cleanly using visible topPrice/botPrice range
  const layoutFallbackAbove = computeLivePriceAnchor({
    price: 1.0900,
    lastBarTimeSec: 1700003540,
    lastBarIndex: 59,
    containerWidth: 1000,
    pane0Width: 924,
    pane0Height: 420,
    rightScaleWidth: 76,
    barSpacingPx: 14,
    tfSec: 60,
    tradeDurationSeconds: 60,
    priceToY: () => null,
    logicalToX: () => 684.25,
    timeToX: () => null,
    topPrice: 1.0860,
    botPrice: 1.0820,
  });

  assert.equal(layoutFallbackAbove.visibleLine, true);
  assert.equal(layoutFallbackAbove.edgeState, 'above');
  assert.equal(layoutFallbackAbove.clampedY, 14);
});
