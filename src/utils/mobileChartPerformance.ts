import { safeDevicePixelRatio } from './workspaceRecovery';

export interface MobileChartComparableProps {
  assetSymbol: string;
  assetPayout: number;
  candlesRef: readonly unknown[];
  candlesLength: number;
  lastCandleTime: number | null;
  currentPrice: number;
  timeframe: string;
  chartType: string;
  activeTradesCount: number;
  activeTradesSignature: string;
  tradeResultOverlayId: string | null;
  indicatorsRef: unknown;
  zoomLevel: number;
  drawingsRef: readonly unknown[];
  drawingsLength: number;
  activeDrawingTool: string;
  drawingColor: string;
  drawingWidth: number;
  drawingLineStyle: string;
  selectedDrawingId: string | null;
  tradeDurationSeconds: number;
  clockExpiryLabel: string | null;
  resyncVersion: number;
}

/**
 * Resolves a GPU-safe devicePixelRatio for mobile chart canvases.
 * Desktop (>= 1024px) keeps exact existing DPR behavior (max 2).
 * Mobile caps safely at 2 on high-end devices and 1.5 on low-end mobile GPUs
 * to prevent 3x Retina overdraw stuttering during pan/zoom.
 */
export function resolveMobileChartDpr(
  rawDpr: number | undefined,
  viewportWidth: number,
  isLowEndDevice: boolean
): number {
  const isMobileViewport = Number.isFinite(viewportWidth) && viewportWidth > 0 && viewportWidth < 1024;
  if (!isMobileViewport) {
    return safeDevicePixelRatio(rawDpr, 2);
  }
  const cap = isLowEndDevice ? 1.5 : 2;
  return safeDevicePixelRatio(rawDpr, cap);
}

/**
 * Pure React.memo comparator for LightweightTradingChart.
 *
 * On mobile viewports (< 1024px), incoming price ticks are streamed directly into
 * chart refs via liveMarketFeed + requestAnimationFrame, so we decouple chart
 * React re-renders from pure intra-bucket `currentPrice` changes and unstable
 * callback references.
 *
 * On desktop viewports (>= 1024px), preserves exact existing prop sensitivity.
 */
export function shouldLightweightChartSkipRender(
  prev: MobileChartComparableProps,
  next: MobileChartComparableProps,
  isMobileViewport: boolean
): boolean {
  if (
    prev.assetSymbol !== next.assetSymbol ||
    prev.assetPayout !== next.assetPayout ||
    prev.timeframe !== next.timeframe ||
    prev.chartType !== next.chartType ||
    prev.activeTradesCount !== next.activeTradesCount ||
    prev.activeTradesSignature !== next.activeTradesSignature ||
    prev.tradeResultOverlayId !== next.tradeResultOverlayId ||
    prev.indicatorsRef !== next.indicatorsRef ||
    prev.zoomLevel !== next.zoomLevel ||
    prev.drawingsRef !== next.drawingsRef ||
    prev.drawingsLength !== next.drawingsLength ||
    prev.activeDrawingTool !== next.activeDrawingTool ||
    prev.drawingColor !== next.drawingColor ||
    prev.drawingWidth !== next.drawingWidth ||
    prev.drawingLineStyle !== next.drawingLineStyle ||
    prev.selectedDrawingId !== next.selectedDrawingId ||
    prev.tradeDurationSeconds !== next.tradeDurationSeconds ||
    prev.clockExpiryLabel !== next.clockExpiryLabel ||
    prev.resyncVersion !== next.resyncVersion
  ) {
    return false;
  }

  // Always re-render if candle bucket count or latest candle timestamp changed (e.g. rollover / history load / asset switch)
  if (
    prev.candlesLength !== next.candlesLength ||
    prev.lastCandleTime !== next.lastCandleTime
  ) {
    return false;
  }

  // On mobile, skip React re-renders triggered only by intra-bucket currentPrice or shallow candle clones
  // because LightweightTradingChart updates the live candle + overlay directly in rAF via liveMarketFeed refs.
  if (isMobileViewport) {
    return true;
  }

  // Desktop preserves exact previous sensitivity
  return prev.candlesRef === next.candlesRef && prev.currentPrice === next.currentPrice;
}

/**
 * Builds a lightweight stable signature for active trades so React.memo can detect
 * trade additions, settlements, or price/expiry updates without deep cloning.
 */
export function buildActiveTradesSignature(
  trades: readonly { id?: string; entryPrice?: number; expiresAt?: number; status?: string }[] | null | undefined
): string {
  if (!Array.isArray(trades) || trades.length === 0) return '';
  let sig = '';
  for (let i = 0; i < trades.length; i++) {
    const t = trades[i];
    if (!t) continue;
    if (i > 0) sig += '|';
    sig += `${t.id ?? ''}:${t.entryPrice ?? ''}:${t.expiresAt ?? ''}:${t.status ?? ''}`;
  }
  return sig;
}

/**
 * Coalesces multiple rapid ticks or interaction events into a single
 * requestAnimationFrame flush carrying only the latest payload.
 */
export function createRafTickBatcher<T>(
  onFlush: (latest: T) => void,
  scheduleFrame: (cb: () => void) => number = (cb) => requestAnimationFrame(cb),
  cancelFrame: (id: number) => void = (id) => cancelAnimationFrame(id)
): {
  push: (payload: T) => void;
  cancel: () => void;
  hasPending: () => boolean;
} {
  let rafId: number | null = null;
  let pending: T | null = null;
  let hasValue = false;

  return {
    push(payload: T) {
      pending = payload;
      hasValue = true;
      if (rafId !== null) return;
      rafId = scheduleFrame(() => {
        rafId = null;
        if (!hasValue) return;
        const latest = pending as T;
        pending = null;
        hasValue = false;
        onFlush(latest);
      });
    },
    cancel() {
      if (rafId !== null) {
        cancelFrame(rafId);
        rafId = null;
      }
      pending = null;
      hasValue = false;
    },
    hasPending() {
      return hasValue;
    },
  };
}
