import type { AssetInfo, BinaryOptionDirection, BinaryTrade, Candle } from '../types/index.ts';
import { isValidPriceForAsset } from './priceFeedEngine.ts';

export interface TradeChartMarkerPoint {
  id: string;
  tradeId: string;
  pointType: 'execution' | 'settlement';
  x: number;
  y: number;
  color: string;
  isWin: boolean;
  asset: string;
  direction: BinaryOptionDirection;
  investment: number;
  pnl: number;
  strikePrice: number;
  closePrice: number;
  startTime: number;
  endTime: number;
}

export interface TradeChartTrajectory {
  tradeId: string;
  color: string;
  entryPoint: TradeChartMarkerPoint;
  exitPoint: TradeChartMarkerPoint;
}

export function priceToCanvasY(
  price: number,
  minPrice: number,
  maxPrice: number,
  chartHeight: number,
  topPadding: number = 10
): number {
  const range = Math.max(maxPrice - minPrice, 1e-9);
  const ratio = (maxPrice - price) / range;
  return topPadding + ratio * chartHeight;
}

export function timestampToCanvasX(
  timestampMs: number,
  visibleCandles: Candle[],
  timeframeSeconds: number,
  canvasWidth: number
): number | null {
  if (!visibleCandles || visibleCandles.length === 0 || !Number.isFinite(timestampMs)) {
    return null;
  }
  const usableWidth = Math.max(40, canvasWidth - 80);
  const firstTime = visibleCandles[0].time;
  const lastTime = visibleCandles[visibleCandles.length - 1].time;
  const bucketMs = Math.max(1000, timeframeSeconds * 1000);
  const totalSpan = Math.max(bucketMs, lastTime - firstTime + bucketMs);

  if (timestampMs < firstTime - bucketMs || timestampMs > lastTime + bucketMs * 2) {
    return null;
  }

  const ratio = (timestampMs - firstTime) / totalSpan;
  return Math.max(8, Math.min(usableWidth, 12 + ratio * (usableWidth - 24)));
}

export function formatInlineTradeResultBadge(
  isWin: boolean,
  pnl: number,
  investment: number
): string {
  if (isWin) {
    const net = Number.isFinite(pnl) && pnl > 0 ? pnl : investment * 0.85;
    return `+${net.toFixed(2)} $`;
  }
  const loss = Number.isFinite(pnl) && pnl < 0 ? Math.abs(pnl) : Math.abs(investment);
  return `-${loss.toFixed(2)} $`;
}

export interface InlineTradeResultBadgeBoxParams {
  anchorX: number;
  anchorY: number;
  canvasWidth: number;
  chartHeight: number;
  isWin: boolean;
  profitOrPnl: number;
  investment: number;
  direction?: BinaryOptionDirection;
}

export interface InlineTradeResultBadgeBox {
  boxX: number;
  boxY: number;
  boxWidth: number;
  boxHeight: number;
  bgColor: string;
  borderColor: string;
  textColor: string;
  label: string;
}

export function computeInlineTradeResultBadgeBox(
  params: InlineTradeResultBadgeBoxParams
): InlineTradeResultBadgeBox {
  const { anchorX, anchorY, canvasWidth, chartHeight, isWin, profitOrPnl, investment } = params;
  const label = formatInlineTradeResultBadge(isWin, profitOrPnl, investment);
  const boxWidth = Math.max(66, label.length * 7 + 14);
  const boxHeight = 20;

  const boxX = Math.max(8, Math.min(canvasWidth - boxWidth - 72, anchorX - boxWidth / 2));
  const preferAbove = anchorY - boxHeight - 12 >= 12;
  const boxY = preferAbove
    ? anchorY - boxHeight - 10
    : Math.min(chartHeight - boxHeight - 6, anchorY + 10);

  return {
    boxX,
    boxY,
    boxWidth,
    boxHeight,
    bgColor: isWin ? 'rgba(0, 230, 118, 0.92)' : 'rgba(30, 20, 26, 0.92)',
    borderColor: isWin ? '#00e676' : '#ff334b',
    textColor: isWin ? '#05150c' : '#ff7b8a',
    label,
  };
}

export function computeTradeHistoryChartMarkers(params: {
  trades: BinaryTrade[];
  assetSymbol: string;
  visibleCandles: Candle[];
  timeframeSeconds: number;
  canvasWidth: number;
  chartHeight: number;
  minPrice: number;
  maxPrice: number;
}): {
  markers: TradeChartMarkerPoint[];
  trajectories: TradeChartTrajectory[];
} {
  const {
    trades,
    assetSymbol,
    visibleCandles,
    timeframeSeconds,
    canvasWidth,
    chartHeight,
    minPrice,
    maxPrice,
  } = params;

  const markers: TradeChartMarkerPoint[] = [];
  const trajectories: TradeChartTrajectory[] = [];

  if (!trades || trades.length === 0 || !visibleCandles || visibleCandles.length === 0) {
    return { markers, trajectories };
  }

  const targetSym = String(assetSymbol || '').toUpperCase().trim();

  for (const trade of trades) {
    const sym = String(trade.asset || '').toUpperCase().trim();
    if (sym !== targetSym) continue;
    if (trade.status !== 'won' && trade.status !== 'lost') continue;

    const isWin = trade.status === 'won';
    const color = isWin ? '#00e676' : '#ff334b';
    const closePrice = Number(trade.closePrice ?? trade.currentPrice ?? trade.strikePrice) || 0;
    const strikePrice = Number(trade.strikePrice) || closePrice;
    const pnl =
      typeof trade.pnl === 'number' && Number.isFinite(trade.pnl)
        ? trade.pnl
        : isWin
        ? Number(((trade.investment * (trade.payoutPercentage || 85)) / 100).toFixed(2))
        : -Number(trade.investment || 0);

    const entryX = timestampToCanvasX(trade.startTime, visibleCandles, timeframeSeconds, canvasWidth);
    const exitX = timestampToCanvasX(trade.endTime, visibleCandles, timeframeSeconds, canvasWidth);

    let entryPoint: TradeChartMarkerPoint | null = null;
    let exitPoint: TradeChartMarkerPoint | null = null;

    if (entryX !== null) {
      entryPoint = {
        id: `${trade.id}_exec`,
        tradeId: trade.id,
        pointType: 'execution',
        x: entryX,
        y: priceToCanvasY(strikePrice, minPrice, maxPrice, chartHeight),
        color,
        isWin,
        asset: trade.asset,
        direction: trade.direction,
        investment: Number(trade.investment) || 0,
        pnl,
        strikePrice,
        closePrice,
        startTime: trade.startTime,
        endTime: trade.endTime,
      };
      markers.push(entryPoint);
    }

    if (exitX !== null) {
      exitPoint = {
        id: `${trade.id}_settle`,
        tradeId: trade.id,
        pointType: 'settlement',
        x: exitX,
        y: priceToCanvasY(closePrice, minPrice, maxPrice, chartHeight),
        color,
        isWin,
        asset: trade.asset,
        direction: trade.direction,
        investment: Number(trade.investment) || 0,
        pnl,
        strikePrice,
        closePrice,
        startTime: trade.startTime,
        endTime: trade.endTime,
      };
      markers.push(exitPoint);
    }

    if (entryPoint && exitPoint) {
      trajectories.push({
        tradeId: trade.id,
        color,
        entryPoint,
        exitPoint,
      });
    }
  }

  return { markers, trajectories };
}

export function findHoveredTradeMarker(
  x: number,
  y: number,
  markers: TradeChartMarkerPoint[],
  hitRadius: number = 14
): TradeChartMarkerPoint | null {
  let closest: TradeChartMarkerPoint | null = null;
  let closestDist = hitRadius;
  for (const m of markers) {
    const dist = Math.hypot(m.x - x, m.y - y);
    if (dist <= closestDist) {
      closestDist = dist;
      closest = m;
    }
  }
  return closest;
}

export function generateSeededPastTradesForCandles(
  _candles: Candle[],
  _assetSymbol: string
): BinaryTrade[] {
  return [];
}

export interface TradeExecutionPriceParams {
  asset: AssetInfo;
  isSelectedAsset: boolean;
  liveFeedPrice?: number | null;
  targetRefPrice?: number | null;
  marketStatePrice?: number | null;
  latestCandleClose?: number | null;
  reactCurrentPrice?: number | null;
}

/**
 * Resolves the exact authoritative live execution price for a trade at the instant
 * the user triggers UP (CALL) or DOWN (PUT), preventing stale React closures or
 * mobile UI tick-throttling from anchoring the entry price line below/away from
 * the current live market price.
 */
export function resolveTradeExecutionPrice(params: TradeExecutionPriceParams): number {
  const {
    asset,
    isSelectedAsset,
    liveFeedPrice,
    targetRefPrice,
    marketStatePrice,
    latestCandleClose,
    reactCurrentPrice,
  } = params;

  const decimals = Math.max(0, Math.min(8, Number(asset.pipDecimals ?? 5)));
  const candidates: Array<number | null | undefined> = isSelectedAsset
    ? [
        liveFeedPrice,
        targetRefPrice,
        marketStatePrice,
        latestCandleClose,
        reactCurrentPrice,
        asset.basePrice,
      ]
    : [liveFeedPrice, marketStatePrice, asset.basePrice];

  for (const candidate of candidates) {
    if (
      typeof candidate === 'number' &&
      Number.isFinite(candidate) &&
      candidate > 0 &&
      isValidPriceForAsset(asset, candidate)
    ) {
      return Number(candidate.toFixed(decimals));
    }
  }

  return Number((asset.basePrice || 0).toFixed(decimals));
}

export interface TradeBadgePositionParams {
  entryX: number;
  entryY: number;
  containerWidth: number;
  containerHeight: number;
  isMobile: boolean;
  badgeWidth?: number;
  badgeHeight?: number;
  priceAxisWidth?: number;
}

export interface TradeBadgePositionResult {
  /** Exact Y coordinate for vertical center (paired with translateY(-50%)) */
  top: number;
  /** Clamped X left coordinate so the badge never overflows off-screen or overlaps the price axis */
  left: number;
  /** Exact entry-point anchor dot coordinates aligned to the horizontal price line */
  entryDotX: number;
  entryDotY: number;
  placedLeftOfCandle: boolean;
}

/**
 * Computes the exact TradeBadge and entry-dot coordinates so the marker and pill align
 * precisely with the live price line across desktop and mobile viewports/DPI scaling.
 */
export function computeTradeBadgePosition(
  params: TradeBadgePositionParams
): TradeBadgePositionResult {
  const {
    entryX,
    entryY,
    containerWidth,
    containerHeight,
    isMobile,
    badgeWidth = isMobile ? 156 : 136,
    badgeHeight = 44,
    priceAxisWidth = isMobile ? 126 : 126,
  } = params;

  const safeWidth = Math.max(200, Math.round(containerWidth || 0));
  const safeHeight = Math.max(120, Math.round(containerHeight || 0));

  const minTop = Math.round(badgeHeight / 2) + 6;
  const maxTop = Math.max(minTop, safeHeight - Math.round(badgeHeight / 2) - 6);
  const clampedTop = Math.max(minTop, Math.min(maxTop, Math.round(entryY)));

  const plotRightLimit = Math.max(badgeWidth + 12, safeWidth - priceAxisWidth);
  const gap = isMobile ? 10 : 15;
  const preferredRightLeft = Math.round(entryX) + gap;

  let left = preferredRightLeft;
  let placedLeftOfCandle = false;

  if (preferredRightLeft + badgeWidth > plotRightLimit) {
    const leftCandidate = Math.round(entryX) - badgeWidth - gap;
    if (leftCandidate >= 8) {
      left = leftCandidate;
      placedLeftOfCandle = true;
    } else {
      left = Math.max(8, Math.min(plotRightLimit - badgeWidth, Math.round(entryX) - Math.round(badgeWidth / 2)));
      placedLeftOfCandle = left < entryX;
    }
  } else if (left < 8) {
    left = 8;
  }

  const axisOnlyReserve = isMobile ? 64 : 74;
  const entryDotX = Math.max(6, Math.min(safeWidth - axisOnlyReserve, Math.round(entryX)));
  const entryDotY = Math.max(4, Math.min(safeHeight - 4, Math.round(entryY)));

  return {
    top: clampedTop,
    left,
    entryDotX,
    entryDotY,
    placedLeftOfCandle,
  };
}

export type ActiveTradeLiveStatus = 'winning' | 'losing' | 'tie';

export interface ActiveTradeVisualStateParams {
  direction: BinaryOptionDirection;
  investment: number;
  payoutPercentage: number;
  strikePrice: number;
  currentPrice: number;
  pipDecimals: number;
  remainingMs: number;
  totalDurationMs: number;
}

export interface ActiveTradeVisualState {
  isCall: boolean;
  status: ActiveTradeLiveStatus;
  isInTheMoney: boolean;
  isTie: boolean;
  livePnl: number;
  formattedStake: string;
  formattedPnl: string;
  formattedAxisTag: string;
  formattedStrikePrice: string;
  progressRatio: number;
}

/**
 * Pure helper computing crisp display values, live status, and GPU scaleX
 * progress ratio for an active trade floating card and right-axis pill badge.
 */
export function computeActiveTradeVisualState(
  params: ActiveTradeVisualStateParams
): ActiveTradeVisualState {
  const {
    direction,
    investment,
    payoutPercentage,
    strikePrice,
    currentPrice,
    pipDecimals,
    remainingMs,
    totalDurationMs,
  } = params;

  const isCall = direction === 'CALL';
  const stake = Math.max(0, Number(investment) || 0);
  const payout = Math.max(0, Number(payoutPercentage) || 92);
  const strike = Number(strikePrice) || 0;
  const live = Number.isFinite(currentPrice) ? currentPrice : strike;
  const decimals = Math.max(0, Math.min(8, Number(pipDecimals ?? 2)));

  const epsilon = Math.pow(10, -(decimals + 1));
  const diff = live - strike;
  const isTie = Math.abs(diff) < epsilon;
  const isWinning = !isTie && (isCall ? diff > 0 : diff < 0);
  const status: ActiveTradeLiveStatus = isTie ? 'tie' : isWinning ? 'winning' : 'losing';
  const isInTheMoney = isWinning || isTie;

  const livePnl = isWinning
    ? Number(((stake * payout) / 100).toFixed(2))
    : isTie
    ? 0
    : -Number(stake.toFixed(2));

  const formattedStake = Number.isInteger(stake)
    ? `$${stake.toLocaleString('en-US')}`
    : `$${stake.toFixed(2)}`;

  const formattedPnl =
    status === 'winning'
      ? `+$${livePnl.toFixed(2)}`
      : status === 'tie'
      ? `$0.00`
      : `-$${Math.abs(livePnl).toFixed(2)}`;

  const formattedAxisTag = `${isCall ? 'CALL' : 'PUT'} ${formattedStake}`;
  const formattedStrikePrice = strike.toFixed(decimals);

  const safeTotal = Math.max(1000, Number(totalDurationMs) || 30000);
  const clampedRem = Math.max(0, Math.min(safeTotal, Number(remainingMs) || 0));
  const progressRatio = Number((clampedRem / safeTotal).toFixed(4));

  return {
    isCall,
    status,
    isInTheMoney,
    isTie,
    livePnl,
    formattedStake,
    formattedPnl,
    formattedAxisTag,
    formattedStrikePrice,
    progressRatio,
  };
}

export interface ActiveTradeEntryLineGeometryParams {
  entryX: number;
  entryY: number;
  plotRightEdge: number;
  paneHeight: number;
}

export interface ActiveTradeEntryLineGeometry {
  isVerticallyVisible: boolean;
  isEntryDotVisible: boolean;
  lineStartX: number;
  lineWidth: number;
  leftHairlineWidth: number;
  dotX: number;
  y: number;
}

/**
 * Computes clipped horizontal dashed entry line, optional subtle left guide,
 * and entry-dot visibility inside the primary candlestick pane (pane 0).
 */
export function computeActiveTradeEntryLineGeometry(
  params: ActiveTradeEntryLineGeometryParams
): ActiveTradeEntryLineGeometry {
  const { entryX, entryY, plotRightEdge, paneHeight } = params;
  const safePlotRight = Math.max(40, Number(plotRightEdge) || 0);
  const safePaneH = Math.max(80, Number(paneHeight) || 0);
  const y = Number.isFinite(entryY) ? entryY : -999;

  const isVerticallyVisible = y >= 4 && y <= safePaneH - 4;
  const isEntryDotVisible =
    isVerticallyVisible &&
    Number.isFinite(entryX) &&
    entryX >= 4 &&
    entryX <= safePlotRight - 2;

  const clampedStart = Number.isFinite(entryX)
    ? Math.max(0, Math.min(safePlotRight, entryX))
    : 0;
  const lineWidth = Math.max(0, safePlotRight - clampedStart);
  const leftHairlineWidth = isEntryDotVisible ? clampedStart : 0;

  return {
    isVerticallyVisible,
    isEntryDotVisible,
    lineStartX: clampedStart,
    lineWidth,
    leftHairlineWidth,
    dotX: clampedStart,
    y,
  };
}

export interface ResolveTradeAxisBadgeYParams {
  entryY: number;
  livePriceY: number | null;
  paneHeight: number;
  minGapPx?: number;
  occupiedYs?: number[];
}

/**
 * Resolves a vertical Y coordinate for the right-axis entry pill badge so it
 * stays crisp and never collides with the live white price badge or another
 * active trade's axis badge, while remaining clamped inside pane 0.
 */
export function resolveTradeAxisBadgeY(params: ResolveTradeAxisBadgeYParams): number {
  const { entryY, livePriceY, paneHeight, minGapPx = 22, occupiedYs = [] } = params;
  const minY = 12;
  const maxY = Math.max(minY, Math.round(paneHeight || 200) - 12);
  const clamp = (val: number) => Math.max(minY, Math.min(maxY, val));

  const targetY = clamp(Number.isFinite(entryY) ? entryY : minY);
  const blockers: number[] = [];
  if (typeof livePriceY === 'number' && Number.isFinite(livePriceY)) {
    blockers.push(livePriceY);
  }
  for (const occ of occupiedYs) {
    if (Number.isFinite(occ)) blockers.push(occ);
  }

  const isClear = (cand: number): boolean => {
    if (cand < minY - 0.01 || cand > maxY + 0.01) return false;
    for (const b of blockers) {
      if (Math.abs(cand - b) < minGapPx - 0.05) return false;
    }
    return true;
  };

  if (isClear(targetY)) {
    return Number(targetY.toFixed(2));
  }

  // Exact boundary candidates adjacent to every blocker (guarantees crisp tight packing)
  const candidates: number[] = [];
  for (const b of blockers) {
    candidates.push(b - minGapPx, b + minGapPx);
  }
  candidates.push(minY, maxY);

  let bestY: number | null = null;
  let bestDist = Infinity;

  for (const cand of candidates) {
    if (!isClear(cand)) continue;
    const dist = Math.abs(cand - targetY);
    if (dist < bestDist - 0.001 || (Math.abs(dist - bestDist) <= 0.001 && cand > (bestY ?? -Infinity))) {
      bestDist = dist;
      bestY = cand;
    }
  }

  if (bestY !== null) {
    return Number(bestY.toFixed(2));
  }

  // Fallback fine scan outward from targetY in 2px increments (for dense 4+ trade stacks)
  const maxOffset = Math.ceil(maxY - minY);
  for (let offset = 2; offset <= maxOffset; offset += 2) {
    const below = targetY + offset;
    const above = targetY - offset;
    if (isClear(below)) return Number(below.toFixed(2));
    if (isClear(above)) return Number(above.toFixed(2));
  }

  // Extreme fallback if pane is too short for all badges: pick position maximizing min distance to blockers
  let safestY = targetY;
  let safestMinDist = -1;
  for (let y = minY; y <= maxY; y += 2) {
    let minD = Infinity;
    for (const b of blockers) {
      const d = Math.abs(y - b);
      if (d < minD) minD = d;
    }
    if (minD > safestMinDist) {
      safestMinDist = minD;
      safestY = y;
    }
  }

  return Number(safestY.toFixed(2));
}

export interface ProjectTradeAnchorParams {
  startTimeMs: number;
  strikePrice: number;
  barTimesSec: number[];
  tfSec: number;
  logicalToX: (logical: number) => number | null;
  priceToY: (price: number) => number | null;
  fallbackX: number;
  barSpacingPx: number;
}

export interface ProjectedTradeAnchor {
  entryX: number;
  entryY: number;
  logicalIndex: number | null;
  isValid: boolean;
}

/**
 * Converts a trade's epoch timestamp (ms) into the exact logical bar index
 * on the active timeframe grid so entry markers remain pinned to their exact
 * candle across pan, scroll, zoom, and timeframe switches (5s–15m).
 */
export function resolveTradeLogicalIndex(
  startTimeMs: number,
  barTimesSec: number[],
  tfSec: number
): number | null {
  if (!Number.isFinite(startTimeMs) || startTimeMs <= 0 || tfSec <= 0 || barTimesSec.length === 0) {
    return null;
  }

  const tSec = startTimeMs / 1000;
  const n = barTimesSec.length;
  const firstSec = barTimesSec[0];
  const lastSec = barTimesSec[n - 1];

  // Before the oldest loaded bar -> extrapolate backwards cleanly in tfSec steps
  if (tSec < firstSec) {
    const bucketSec = Math.floor(tSec / tfSec) * tfSec;
    return (bucketSec - firstSec) / tfSec;
  }

  // Inside the active live bar [lastSec, lastSec + tfSec) -> lock directly to last candle center
  if (tSec >= lastSec) {
    if (tSec < lastSec + tfSec) {
      return n - 1;
    }
    const bucketSec = Math.floor(tSec / tfSec) * tfSec;
    return n - 1 + (bucketSec - lastSec) / tfSec;
  }

  // Binary search for the bar whose candle interval [barTimesSec[lo], barTimesSec[lo + 1]) contains tSec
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

  // If there is a weekend/session gap larger than 1.5x tfSec and tSec is past the end of bar[lo],
  // snap to the nearest valid bar index within the chart's discrete bar sequence.
  const gapSec = barTimesSec[lo + 1] - barTimesSec[lo];
  if (gapSec > tfSec * 1.5 && tSec >= barTimesSec[lo] + tfSec) {
    const frac = Math.max(0, Math.min(1, (tSec - barTimesSec[lo]) / gapSec));
    return lo + frac;
  }

  return lo;
}

/**
 * Projects a trade's exact (startTimeMs, strikePrice) onto live sub-pixel chart
 * coordinates using the chart's timeScale logicalToCoordinate and priceScale priceToCoordinate.
 */
export function projectTradeAnchorPoint(params: ProjectTradeAnchorParams): ProjectedTradeAnchor {
  const {
    startTimeMs,
    strikePrice,
    barTimesSec,
    tfSec,
    logicalToX,
    priceToY,
    fallbackX,
    barSpacingPx,
  } = params;

  const y = Number.isFinite(strikePrice) && strikePrice > 0 ? priceToY(strikePrice) : null;
  if (typeof y !== 'number' || !Number.isFinite(y)) {
    return {
      entryX: fallbackX,
      entryY: -999,
      logicalIndex: null,
      isValid: false,
    };
  }

  const logicalIndex = resolveTradeLogicalIndex(startTimeMs, barTimesSec, tfSec);
  let entryX = fallbackX;

  if (logicalIndex !== null && Number.isFinite(logicalIndex)) {
    const i0 = Math.floor(logicalIndex);
    const frac = logicalIndex - i0;
    const x0 = logicalToX(i0);

    if (typeof x0 === 'number' && Number.isFinite(x0)) {
      if (Math.abs(frac) < 1e-6) {
        entryX = x0;
      } else {
        const x1 = logicalToX(i0 + 1);
        const step =
          typeof x1 === 'number' && Number.isFinite(x1)
            ? x1 - x0
            : Math.max(1, Number(barSpacingPx) || 10);
        entryX = x0 + frac * step;
      }
    } else if (barTimesSec.length > 0) {
      // Fallback via last bar coordinate + barSpacing when logical index is far out of range
      const lastIdx = barTimesSec.length - 1;
      const lastX = logicalToX(lastIdx);
      const anchorX = typeof lastX === 'number' && Number.isFinite(lastX) ? lastX : fallbackX;
      const spacing = Math.max(1, Number(barSpacingPx) || 10);
      entryX = anchorX + (logicalIndex - lastIdx) * spacing;
    }
  }

  return {
    entryX: Number(entryX.toFixed(2)),
    entryY: Number(y.toFixed(2)),
    logicalIndex,
    isValid: true,
  };
}

export interface MultiTradeLayoutInputItem {
  id: string;
  startTime: number;
  entryX: number;
  entryY: number;
  direction: BinaryOptionDirection;
}

export interface MultiTradeCardLayoutParams {
  trades: MultiTradeLayoutInputItem[];
  containerWidth: number;
  paneHeight: number;
  plotRightEdge: number;
  isMobile: boolean;
  livePriceY: number | null;
  cardWidth?: number;
  cardHeight?: number;
  cardGap?: number;
  axisBadgeGap?: number;
  preferSide?: 'left' | 'right';
  entryGapPx?: number;
}

export interface ComputedTradeCardLayout {
  id: string;
  entryX: number;
  entryY: number;
  lineGeom: ActiveTradeEntryLineGeometry;
  cardLeft: number;
  cardTop: number;
  cardWidth: number;
  cardHeight: number;
  placedLeftOfEntry: boolean;
  needsConnector: boolean;
  connectorPath: string;
  axisBadgeY: number;
  stackIndex: number;
  stackSize: number;
  isVisible: boolean;
}

/**
 * Computes consistent, pan-locked, non-overlapping floating card positions,
 * orthogonal elbow connectors, horizontal entry lines, and right-axis pill Y
 * coordinates for 1..N simultaneous active trades on a chart pane.
 */
export function computeMultiTradeCardLayout(
  params: MultiTradeCardLayoutParams
): Record<string, ComputedTradeCardLayout> {
  const {
    trades,
    containerWidth,
    paneHeight,
    plotRightEdge,
    isMobile,
    livePriceY,
    cardWidth = isMobile ? 166 : 196,
    cardHeight = 46,
    cardGap = 8,
    axisBadgeGap = 22,
    preferSide = 'left',
    entryGapPx,
  } = params;

  const result: Record<string, ComputedTradeCardLayout> = {};
  if (!trades || trades.length === 0) return result;

  const safeWidth = Math.max(220, Number(containerWidth) || 0);
  const safePaneH = Math.max(120, Number(paneHeight) || 0);
  const safePlotRight = Math.max(120, Math.min(safeWidth, Number(plotRightEdge) || safeWidth - 70));

  // Keep cards clear of top OHLC bar and bottom zoom controls / edge
  const horizontalMargin = 10;
  const entryGap = entryGapPx !== undefined ? entryGapPx : isMobile ? 10 : 14;
  const maxRightLimit = Math.max(horizontalMargin + cardWidth, safePlotRight - 10);
  const minTop = Math.round(cardHeight / 2) + 12;
  const maxTop = Math.max(minTop, Math.round(safePaneH - cardHeight / 2 - 14));

  type WorkingNode = {
    trade: MultiTradeLayoutInputItem;
    lineGeom: ActiveTradeEntryLineGeometry;
    cardLeft: number;
    idealTop: number;
    resolvedTop: number;
    placedLeftOfEntry: boolean;
    stackIndex: number;
    stackSize: number;
  };

  const visibleNodes: WorkingNode[] = [];

  for (const trade of trades) {
    const lineGeom = computeActiveTradeEntryLineGeometry({
      entryX: trade.entryX,
      entryY: trade.entryY,
      plotRightEdge: safePlotRight,
      paneHeight: safePaneH,
    });

    if (!lineGeom.isVerticallyVisible) continue;

    // Prefer the requested side of the entry marker so panning never jumps the
    // capsule across candles. Default remains 'left' for backward compatibility;
    // 'right' sits in the open future space to the right of the entry candle
    // and only flips left when near the right price axis.
    const leftSideCandidate = trade.entryX - cardWidth - entryGap;
    const rightSideCandidate = trade.entryX + entryGap;

    let cardLeft: number;
    let placedLeftOfEntry = true;

    if (preferSide === 'right') {
      if (rightSideCandidate >= horizontalMargin && rightSideCandidate + cardWidth <= maxRightLimit) {
        cardLeft = rightSideCandidate;
        placedLeftOfEntry = false;
      } else if (
        rightSideCandidate + cardWidth > maxRightLimit &&
        leftSideCandidate >= horizontalMargin
      ) {
        cardLeft = leftSideCandidate;
        placedLeftOfEntry = true;
      } else {
        cardLeft = Math.max(horizontalMargin, Math.min(maxRightLimit - cardWidth, rightSideCandidate));
        placedLeftOfEntry = cardLeft + cardWidth / 2 <= trade.entryX;
      }
    } else if (leftSideCandidate >= horizontalMargin && leftSideCandidate + cardWidth <= maxRightLimit) {
      cardLeft = leftSideCandidate;
      placedLeftOfEntry = true;
    } else if (
      leftSideCandidate < horizontalMargin &&
      trade.entryX >= horizontalMargin &&
      rightSideCandidate + cardWidth <= maxRightLimit
    ) {
      cardLeft = rightSideCandidate;
      placedLeftOfEntry = false;
    } else {
      cardLeft = Math.max(horizontalMargin, Math.min(maxRightLimit - cardWidth, leftSideCandidate));
      placedLeftOfEntry = cardLeft + cardWidth / 2 <= trade.entryX;
    }

    const idealTop = Math.max(minTop, Math.min(maxTop, trade.entryY));

    visibleNodes.push({
      trade,
      lineGeom,
      cardLeft: Number(cardLeft.toFixed(2)),
      idealTop: Number(idealTop.toFixed(2)),
      resolvedTop: Number(idealTop.toFixed(2)),
      placedLeftOfEntry,
      stackIndex: 0,
      stackSize: 1,
    });
  }

  if (visibleNodes.length === 0) return result;

  // Sort deterministically top-to-bottom by exact entryY, then chronological startTime, then id
  visibleNodes.sort((a, b) => {
    if (Math.abs(a.idealTop - b.idealTop) > 0.5) return a.idealTop - b.idealTop;
    if (a.trade.startTime !== b.trade.startTime) return a.trade.startTime - b.trade.startTime;
    return a.trade.id.localeCompare(b.trade.id);
  });

  // Cluster cards whose horizontal footprints overlap (including small breathing margin)
  const horizOverlapMargin = 10;
  const visited = new Array<boolean>(visibleNodes.length).fill(false);
  const clusters: WorkingNode[][] = [];

  for (let i = 0; i < visibleNodes.length; i++) {
    if (visited[i]) continue;
    const queue = [i];
    visited[i] = true;
    const cluster: WorkingNode[] = [];

    while (queue.length > 0) {
      const idx = queue.shift()!;
      const cur = visibleNodes[idx];
      cluster.push(cur);

      for (let j = 0; j < visibleNodes.length; j++) {
        if (visited[j]) continue;
        const other = visibleNodes[j];
        const horizOverlap =
          cur.cardLeft < other.cardLeft + cardWidth + horizOverlapMargin &&
          other.cardLeft < cur.cardLeft + cardWidth + horizOverlapMargin;
        if (horizOverlap) {
          visited[j] = true;
          queue.push(j);
        }
      }
    }

    cluster.sort((a, b) => {
      if (Math.abs(a.idealTop - b.idealTop) > 0.5) return a.idealTop - b.idealTop;
      if (a.trade.startTime !== b.trade.startTime) return a.trade.startTime - b.trade.startTime;
      return a.trade.id.localeCompare(b.trade.id);
    });
    clusters.push(cluster);
  }

  // Spread colliding vertical sub-groups symmetrically around their mean Y and clamp inside [minTop, maxTop]
  const basePitch = cardHeight + cardGap;
  const availableSpan = Math.max(0, maxTop - minTop);

  for (const cluster of clusters) {
    if (cluster.length <= 1) continue;

    const effectivePitch =
      cluster.length > 1 && availableSpan > 0
        ? Math.min(basePitch, Math.max(cardHeight * 0.72, availableSpan / (cluster.length - 1)))
        : basePitch;

    // Iterative block relaxation (isotonic/center-preserving stacking):
    // Only separate cards that actually collide vertically, leaving distant cards at their exact entryY.
    type Block = { indices: number[]; topStart: number };
    const blocks: Block[] = cluster.map((node, idx) => ({
      indices: [idx],
      topStart: node.idealTop,
    }));

    const blockCenter = (b: Block) => {
      let sum = 0;
      for (const idx of b.indices) sum += cluster[idx].idealTop;
      return sum / b.indices.length;
    };

    const recalcBlockTopStart = (b: Block) => {
      const span = (b.indices.length - 1) * effectivePitch;
      let topStart = blockCenter(b) - span / 2;
      if (topStart < minTop) topStart = minTop;
      if (topStart + span > maxTop) topStart = Math.max(minTop, maxTop - span);
      b.topStart = topStart;
    };

    let merged = true;
    while (merged) {
      merged = false;
      for (let b = 0; b < blocks.length - 1; b++) {
        const cur = blocks[b];
        const next = blocks[b + 1];
        const curLastY = cur.topStart + (cur.indices.length - 1) * effectivePitch;
        if (next.topStart - curLastY < effectivePitch - 0.1) {
          cur.indices = cur.indices.concat(next.indices);
          recalcBlockTopStart(cur);
          blocks.splice(b + 1, 1);
          merged = true;
          break;
        }
      }
    }

    for (const block of blocks) {
      recalcBlockTopStart(block);
      for (let k = 0; k < block.indices.length; k++) {
        const node = cluster[block.indices[k]];
        node.resolvedTop = Number(
          Math.max(minTop, Math.min(maxTop, block.topStart + k * effectivePitch)).toFixed(2)
        );
        node.stackIndex = k;
        node.stackSize = block.indices.length;
      }
    }
  }

  // Resolve right-axis pills without colliding with live price badge or sibling trades
  const occupiedAxisYs: number[] = [];

  for (const node of visibleNodes) {
    const axisBadgeY = resolveTradeAxisBadgeY({
      entryY: node.lineGeom.y,
      livePriceY,
      paneHeight: safePaneH,
      minGapPx: axisBadgeGap,
      occupiedYs: occupiedAxisYs,
    });
    occupiedAxisYs.push(axisBadgeY);

    const verticalDelta = Math.abs(node.resolvedTop - node.lineGeom.y);
    const cardAnchorEdgeX = node.placedLeftOfEntry ? node.cardLeft + cardWidth : node.cardLeft;
    const horizontalGapToDot = Math.abs(node.lineGeom.dotX - cardAnchorEdgeX);

    const needsConnector =
      node.lineGeom.isEntryDotVisible &&
      (verticalDelta > 3.5 || horizontalGapToDot > Math.max(24, entryGap + 8));

    let connectorPath = '';
    if (needsConnector) {
      const sx = Number(cardAnchorEdgeX.toFixed(2));
      const sy = Number(node.resolvedTop.toFixed(2));
      const ex = Number(node.lineGeom.dotX.toFixed(2));
      const ey = Number(node.lineGeom.y.toFixed(2));
      const elbowX = Number(((sx + ex) / 2).toFixed(2));
      connectorPath = `M ${sx} ${sy} L ${elbowX} ${sy} L ${elbowX} ${ey} L ${ex} ${ey}`;
    }

    result[node.trade.id] = {
      id: node.trade.id,
      entryX: node.trade.entryX,
      entryY: node.trade.entryY,
      lineGeom: node.lineGeom,
      cardLeft: node.cardLeft,
      cardTop: node.resolvedTop,
      cardWidth,
      cardHeight,
      placedLeftOfEntry: node.placedLeftOfEntry,
      needsConnector,
      connectorPath,
      axisBadgeY,
      stackIndex: node.stackIndex,
      stackSize: node.stackSize,
      isVisible: true,
    };
  }

  return result;
}


