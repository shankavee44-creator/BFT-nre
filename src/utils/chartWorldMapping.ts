import type { Candle } from '../types';
import type { ChartDrawingObject } from './drawingToolsEngine';
import {
  calculateBollingerBands,
  calculateEMA,
  calculateFibonacciLevels,
  calculateMACD,
  calculateRSI,
  calculateSMA,
  calculateSupportResistanceLevels,
  type IndicatorSettings,
  type SupportResistanceLevel,
} from './technicalIndicators';

export interface WorldCoordMapper {
  barTimesSec: number[];
  tfSec: number;
  logicalToX: (logical: number) => number | null;
  xToLogical: (x: number) => number | null;
  priceToY: (price: number) => number | null;
  yToPrice: (y: number) => number | null;
}

export function normalizeCandleTimeSec(rawTime: number): number {
  if (!Number.isFinite(rawTime) || rawTime <= 0) return 0;
  return rawTime > 1e11 ? Math.floor(rawTime / 1000) : Math.floor(rawTime);
}

/**
 * Deduplicates and sorts candles ascending by integer epoch seconds,
 * matching LightweightTradingChart's series timestamps 1:1.
 */
export function normalizeSortedCandles(candles: Candle[], maxBars?: number): Candle[] {
  if (!candles || candles.length === 0) return [];
  const bySec = new Map<number, Candle>();
  for (const c of candles) {
    if (!c || typeof c.time !== 'number' || Number.isNaN(c.close)) continue;
    const sec = normalizeCandleTimeSec(c.time);
    if (sec <= 0) continue;
    bySec.set(sec, { ...c, time: sec });
  }
  const sorted = Array.from(bySec.values()).sort((a, b) => a.time - b.time);
  if (maxBars && sorted.length > maxBars) {
    return sorted.slice(-maxBars);
  }
  return sorted;
}

export function extractSortedBarTimesSec(candles: Candle[], maxBars?: number): number[] {
  return normalizeSortedCandles(candles, maxBars).map((c) => c.time);
}

/**
 * Converts a continuous epoch timestamp (ms) into a fractional logical bar index
 * on the given barTimesSec grid, supporting interpolation inside candles and
 * linear extrapolation before the first candle or into future right-offset space.
 */
export function timeMsToLogicalIndex(
  timeMs: number,
  barTimesSec: number[],
  tfSec: number
): number | null {
  if (!Number.isFinite(timeMs) || barTimesSec.length === 0 || tfSec <= 0) return null;
  const tSec = timeMs / 1000;
  const n = barTimesSec.length;

  if (tSec <= barTimesSec[0]) {
    return (tSec - barTimesSec[0]) / tfSec;
  }
  if (tSec >= barTimesSec[n - 1]) {
    return n - 1 + (tSec - barTimesSec[n - 1]) / tfSec;
  }

  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (barTimesSec[mid] <= tSec) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const span = Math.max(1e-6, barTimesSec[lo + 1] - barTimesSec[lo]);
  const frac = (tSec - barTimesSec[lo]) / span;
  return lo + frac;
}

/**
 * Inverse of timeMsToLogicalIndex: converts a continuous logical bar index
 * into exact epoch milliseconds.
 */
export function logicalIndexToTimeMs(
  logical: number,
  barTimesSec: number[],
  tfSec: number
): number | null {
  if (!Number.isFinite(logical) || barTimesSec.length === 0 || tfSec <= 0) return null;
  const n = barTimesSec.length;

  if (logical <= 0) {
    return (barTimesSec[0] + logical * tfSec) * 1000;
  }
  if (logical >= n - 1) {
    return (barTimesSec[n - 1] + (logical - (n - 1)) * tfSec) * 1000;
  }

  const i0 = Math.floor(logical);
  const frac = logical - i0;
  const t0 = barTimesSec[i0];
  const t1 = i0 + 1 < n ? barTimesSec[i0 + 1] : t0 + tfSec;
  return (t0 + frac * (t1 - t0)) * 1000;
}

export function screenPointToWorld(
  x: number,
  y: number,
  mapper: WorldCoordMapper
): { timeMs?: number; price?: number } {
  const logical = mapper.xToLogical(x);
  const timeMs =
    logical !== null && Number.isFinite(logical)
      ? logicalIndexToTimeMs(logical, mapper.barTimesSec, mapper.tfSec) ?? undefined
      : undefined;
  const rawPrice = mapper.yToPrice(y);
  const price =
    rawPrice !== null && Number.isFinite(rawPrice) ? Number(rawPrice) : undefined;
  return { timeMs, price };
}

export function worldPointToScreen(
  timeMs: number | undefined,
  price: number | undefined,
  fallbackX: number,
  fallbackY: number,
  mapper: WorldCoordMapper
): { x: number; y: number } {
  let x = fallbackX;
  let y = fallbackY;

  if (typeof timeMs === 'number' && Number.isFinite(timeMs)) {
    const logical = timeMsToLogicalIndex(timeMs, mapper.barTimesSec, mapper.tfSec);
    if (logical !== null && Number.isFinite(logical)) {
      const mappedX = mapper.logicalToX(logical);
      if (mappedX !== null && Number.isFinite(mappedX)) {
        x = mappedX;
      }
    }
  }

  if (typeof price === 'number' && Number.isFinite(price)) {
    const mappedY = mapper.priceToY(price);
    if (mappedY !== null && Number.isFinite(mappedY)) {
      y = mappedY;
    }
  }

  return { x, y };
}

/**
 * Anchors a drawing object's pixel coordinates into chart-space world coordinates
 * (epoch timestamp ms + exact price), preserving strictly horizontal/vertical invariants.
 */
export function anchorDrawingToWorld(
  drawing: ChartDrawingObject,
  mapper: WorldCoordMapper
): ChartDrawingObject {
  const startW = screenPointToWorld(drawing.startX, drawing.startY, mapper);
  const endW = screenPointToWorld(drawing.endX, drawing.endY, mapper);
  const isHorizontalOnly =
    drawing.type === 'horizontal-line' ||
    drawing.type === 'horizontal-ray' ||
    drawing.type === 'support-resistance';
  const isVerticalOnly = drawing.type === 'vertical-ray';

  const next: ChartDrawingObject = {
    ...drawing,
    startTimeMs: startW.timeMs ?? drawing.startTimeMs,
    startPrice: startW.price ?? drawing.startPrice,
    endTimeMs: isVerticalOnly ? (startW.timeMs ?? drawing.startTimeMs) : (endW.timeMs ?? drawing.endTimeMs),
    endPrice: isHorizontalOnly ? (startW.price ?? drawing.startPrice) : (endW.price ?? drawing.endPrice),
  };

  if (drawing.controlX !== undefined && drawing.controlY !== undefined) {
    const ctrlW = screenPointToWorld(drawing.controlX, drawing.controlY, mapper);
    next.controlTimeMs = ctrlW.timeMs ?? drawing.controlTimeMs;
    next.controlPrice = ctrlW.price ?? drawing.controlPrice;
  }

  if (drawing.points && drawing.points.length > 0) {
    next.pointsWorld = drawing.points.map((pt, idx) => {
      const w = screenPointToWorld(pt.x, pt.y, mapper);
      const prev = drawing.pointsWorld?.[idx];
      return {
        timeMs: w.timeMs ?? prev?.timeMs ?? Date.now(),
        price: w.price ?? prev?.price ?? (startW.price ?? 0),
      };
    });
  }

  return next;
}

/**
 * Projects a world-anchored drawing back into fresh viewport screen pixels (x, y)
 * for the current pan offset, zoom level, pane height, and active timeframe.
 */
export function projectDrawingToScreen(
  drawing: ChartDrawingObject,
  mapper: WorldCoordMapper
): ChartDrawingObject {
  const startS = worldPointToScreen(
    drawing.startTimeMs,
    drawing.startPrice,
    drawing.startX,
    drawing.startY,
    mapper
  );
  const endS = worldPointToScreen(
    drawing.endTimeMs,
    drawing.endPrice,
    drawing.endX,
    drawing.endY,
    mapper
  );

  const isHorizontalOnly =
    drawing.type === 'horizontal-line' ||
    drawing.type === 'horizontal-ray' ||
    drawing.type === 'support-resistance';
  const isVerticalOnly = drawing.type === 'vertical-ray';

  const projected: ChartDrawingObject = {
    ...drawing,
    startX: startS.x,
    startY: startS.y,
    endX: isVerticalOnly ? startS.x : endS.x,
    endY: isHorizontalOnly ? startS.y : endS.y,
  };

  if (drawing.controlX !== undefined && drawing.controlY !== undefined) {
    const ctrlS = worldPointToScreen(
      drawing.controlTimeMs,
      drawing.controlPrice,
      drawing.controlX,
      drawing.controlY,
      mapper
    );
    projected.controlX = ctrlS.x;
    projected.controlY = ctrlS.y;
  }

  if (drawing.pointsWorld && drawing.pointsWorld.length > 0) {
    projected.points = drawing.pointsWorld.map((pt, idx) => {
      const fb = drawing.points?.[idx] ?? startS;
      return worldPointToScreen(pt.timeMs, pt.price, fb.x, fb.y, mapper);
    });
  }

  return projected;
}

export interface TimeValuePoint {
  time: number;
  value: number;
}

export interface HistogramValuePoint {
  time: number;
  value: number;
  color: string;
}

export interface ComputedChartIndicators {
  sma: TimeValuePoint[];
  ema: TimeValuePoint[];
  bollingerUpper: TimeValuePoint[];
  bollingerMiddle: TimeValuePoint[];
  bollingerLower: TimeValuePoint[];
  rsi: TimeValuePoint[];
  macdLine: TimeValuePoint[];
  macdSignal: TimeValuePoint[];
  macdHistogram: HistogramValuePoint[];
  supportResistance: SupportResistanceLevel[];
  fibonacci: { ratio: number; price: number; label: string }[];
  lastSma: number | null;
  lastEma: number | null;
  lastRsi: number | null;
  lastMacd: number | null;
  lastMacdSignal: number | null;
}

export function buildChartIndicatorData(
  candles: Candle[],
  settings: IndicatorSettings,
  pipDecimals: number,
  maxBars?: number
): ComputedChartIndicators {
  const sortedAll = normalizeSortedCandles(candles);
  const startIdx = maxBars && sortedAll.length > maxBars ? sortedAll.length - maxBars : 0;

  const mapSeries = (values: (number | null)[]): TimeValuePoint[] => {
    const pts: TimeValuePoint[] = [];
    for (let i = startIdx; i < sortedAll.length; i++) {
      const v = values[i];
      if (v !== null && Number.isFinite(v)) {
        pts.push({ time: sortedAll[i].time, value: v });
      }
    }
    return pts;
  };

  const sma = settings.showSma
    ? mapSeries(calculateSMA(sortedAll, Math.max(2, settings.smaPeriod || 14)))
    : [];
  const ema = settings.showEma
    ? mapSeries(calculateEMA(sortedAll, Math.max(2, settings.emaPeriod || 9)))
    : [];

  let bollingerUpper: TimeValuePoint[] = [];
  let bollingerMiddle: TimeValuePoint[] = [];
  let bollingerLower: TimeValuePoint[] = [];
  if (settings.showBollinger) {
    const bb = calculateBollingerBands(
      sortedAll,
      Math.max(2, settings.bollingerPeriod || 20),
      Math.max(0.5, settings.bollingerStd || 2)
    );
    bollingerUpper = mapSeries(bb.upper);
    bollingerMiddle = mapSeries(bb.middle);
    bollingerLower = mapSeries(bb.lower);
  }

  const rsi = settings.showRsi
    ? mapSeries(calculateRSI(sortedAll, Math.max(2, settings.rsiPeriod || 14)))
    : [];

  let macdLine: TimeValuePoint[] = [];
  let macdSignal: TimeValuePoint[] = [];
  const macdHistogram: HistogramValuePoint[] = [];
  if (settings.showMacd) {
    const macdData = calculateMACD(
      sortedAll,
      Math.max(2, settings.macdFast || 12),
      Math.max(3, settings.macdSlow || 26),
      Math.max(2, settings.macdSignal || 9)
    );
    macdLine = mapSeries(macdData.macd);
    macdSignal = mapSeries(macdData.signal);
    for (let i = startIdx; i < sortedAll.length; i++) {
      const h = macdData.histogram[i];
      if (h !== null && Number.isFinite(h)) {
        macdHistogram.push({
          time: sortedAll[i].time,
          value: h,
          color: h >= 0 ? 'rgba(30, 203, 123, 0.52)' : 'rgba(246, 70, 93, 0.52)',
        });
      }
    }
  }

  const windowed = startIdx > 0 ? sortedAll.slice(startIdx) : sortedAll;
  const supportResistance = settings.showSupportResistance
    ? calculateSupportResistanceLevels(windowed, pipDecimals)
    : [];

  let fibonacci: { ratio: number; price: number; label: string }[] = [];
  if (settings.showFib && windowed.length >= 2) {
    const recent = windowed.slice(-120);
    const high = Math.max(...recent.map((c) => c.high));
    const low = Math.min(...recent.map((c) => c.low));
    if (high > low) {
      fibonacci = calculateFibonacciLevels(high, low);
    }
  }

  return {
    sma,
    ema,
    bollingerUpper,
    bollingerMiddle,
    bollingerLower,
    rsi,
    macdLine,
    macdSignal,
    macdHistogram,
    supportResistance,
    fibonacci,
    lastSma: sma.length > 0 ? sma[sma.length - 1].value : null,
    lastEma: ema.length > 0 ? ema[ema.length - 1].value : null,
    lastRsi: rsi.length > 0 ? rsi[rsi.length - 1].value : null,
    lastMacd: macdLine.length > 0 ? macdLine[macdLine.length - 1].value : null,
    lastMacdSignal: macdSignal.length > 0 ? macdSignal[macdSignal.length - 1].value : null,
  };
}

export interface LivePriceAnchorInput {
  price: number;
  lastBarTimeSec: number;
  lastBarIndex: number;
  containerWidth: number;
  pane0Width: number;
  pane0Height: number;
  rightScaleWidth: number;
  barSpacingPx: number;
  tfSec: number;
  tradeDurationSeconds: number;
  priceToY: (price: number) => number | null;
  logicalToX: (logical: number) => number | null;
  timeToX: (timeSec: number) => number | null;
  /** Optional visible top/bottom price range used as fallback if priceToY transiently returns null on zoom/resize. */
  topPrice?: number | null;
  botPrice?: number | null;
}

export type LivePriceEdgeState = 'in' | 'above' | 'below';

export interface LivePriceAnchorLayout {
  visibleLine: boolean;
  visibleCandleAnchor: boolean;
  edgeState: LivePriceEdgeState;
  isOffscreenVertical: boolean;
  /** True unrounded Y coordinate on the active price scale. */
  priceY: number;
  /** Axis-clamped Y coordinate so the price line and right-axis pill stay visible when scrolled above/below bounds. */
  clampedY: number;
  candleX: number;
  plotWidth: number;
  rightScaleWidth: number;
  tradeEndX: number;
  showTradeEndGuide: boolean;
  countdownOnRight: boolean;
  countdownX: number;
}

const EDGE_CLAMP_PADDING_PX = 14;

/**
 * Computes exact unrounded world-to-screen coordinates for the live horizontal
 * price line, right-axis live price badge, diamond candle anchor, timer pill,
 * and Trade start / Trade end vertical guides so zero drift occurs across
 * zoom, pan, vertical price-scale drag, or sub-pane resizing.
 *
 * When `price` sits above or below the visible vertical bounds, `visibleLine`
 * stays `true` with `edgeState: 'above' | 'below'` and `clampedY` pinned to the
 * top/bottom axis edge so the trader never loses sight of the live price.
 */
export function computeLivePriceAnchor(
  input: LivePriceAnchorInput
): LivePriceAnchorLayout {
  const safeContainerW = Math.max(1, input.containerWidth);
  const safePane0H = Math.max(40, input.pane0Height);
  const safeRightScaleW = Math.max(
    40,
    Math.min(
      180,
      input.pane0Width > 0 && input.pane0Width < safeContainerW
        ? safeContainerW - input.pane0Width
        : input.rightScaleWidth
    )
  );
  const plotWidth = Math.max(
    1,
    input.pane0Width > 0 && input.pane0Width <= safeContainerW
      ? input.pane0Width
      : safeContainerW - safeRightScaleW
  );

  let rawY: number | null = null;
  if (Number.isFinite(input.price) && input.price > 0) {
    const py = input.priceToY(input.price);
    if (typeof py === 'number' && Number.isFinite(py)) {
      rawY = py;
    }
  }

  let fallbackEdge: LivePriceEdgeState | null = null;
  if (
    rawY === null &&
    Number.isFinite(input.price) &&
    input.price > 0 &&
    typeof input.topPrice === 'number' &&
    typeof input.botPrice === 'number' &&
    Number.isFinite(input.topPrice) &&
    Number.isFinite(input.botPrice) &&
    input.topPrice > input.botPrice
  ) {
    if (input.price >= input.topPrice) {
      rawY = -20;
      fallbackEdge = 'above';
    } else if (input.price <= input.botPrice) {
      rawY = safePane0H + 20;
      fallbackEdge = 'below';
    } else {
      rawY = ((input.topPrice - input.price) / (input.topPrice - input.botPrice)) * safePane0H;
      fallbackEdge = 'in';
    }
  }

  let rawX: number | null = null;
  if (input.lastBarIndex >= 0) {
    const lx = input.logicalToX(input.lastBarIndex);
    if (typeof lx === 'number' && Number.isFinite(lx)) {
      rawX = lx;
    }
  }
  if (rawX === null && input.lastBarTimeSec > 0) {
    const tx = input.timeToX(input.lastBarTimeSec);
    if (typeof tx === 'number' && Number.isFinite(tx)) {
      rawX = tx;
    }
  }

  const hasValidY = rawY !== null;
  const priceY = rawY ?? 0;
  let edgeState: LivePriceEdgeState = 'in';
  if (fallbackEdge !== null) {
    edgeState = fallbackEdge;
  } else if (hasValidY) {
    if (priceY < -2) edgeState = 'above';
    else if (priceY > safePane0H + 2) edgeState = 'below';
  }

  const isOffscreenVertical = hasValidY && edgeState !== 'in';
  const minEdgeY = Math.min(EDGE_CLAMP_PADDING_PX, safePane0H * 0.25);
  const maxEdgeY = Math.max(minEdgeY, safePane0H - minEdgeY);
  const clampedY = !hasValidY
    ? 0
    : edgeState === 'above'
    ? minEdgeY
    : edgeState === 'below'
    ? maxEdgeY
    : priceY;

  // NEVER hide the live price line or right-axis pill just because vertical scroll/zoom moved it out of range
  const visibleLine = hasValidY;

  const candleX = rawX ?? 0;
  const visibleCandleAnchor =
    hasValidY &&
    !isOffscreenVertical &&
    rawX !== null &&
    candleX >= 8 &&
    candleX <= plotWidth - 2;

  const safeTfSec = Math.max(5, input.tfSec);
  const safeSpacing = Math.max(1, input.barSpacingPx);
  const projectedEndGap = Math.max(
    54,
    Math.min(165, (Math.max(5, input.tradeDurationSeconds) / safeTfSec) * safeSpacing)
  );
  const tradeEndX = candleX + projectedEndGap;
  const showTradeEndGuide = visibleCandleAnchor && tradeEndX < plotWidth - 24;
  const countdownOnRight = visibleCandleAnchor && candleX + 64 < plotWidth;
  const countdownX = countdownOnRight ? candleX + 10 : Math.max(8, candleX - 46);

  return {
    visibleLine,
    visibleCandleAnchor,
    edgeState,
    isOffscreenVertical,
    priceY,
    clampedY,
    candleX,
    plotWidth,
    rightScaleWidth: safeRightScaleW,
    tradeEndX,
    showTradeEndGuide,
    countdownOnRight,
    countdownX,
  };
}
