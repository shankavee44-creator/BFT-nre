import React, { useEffect, useRef, useMemo, useCallback, useState } from 'react';
import {
  createChart,
  CandlestickSeries,
  AreaSeries,
  BarSeries,
  LineSeries,
  HistogramSeries,
  ColorType,
  LineStyle,
  PriceScaleMode,
  type IChartApi,
  type ISeriesApi,
  type IPriceLine,
  type IPaneApi,
  type Logical,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { AssetInfo, BinaryTrade, Candle, TradeResultOverlayData } from '../types';
import { normalizeAssetSymbol } from '../utils/storage';
import {
  calculateHeikinAshi,
  DEFAULT_INDICATOR_SETTINGS,
  type IndicatorSettings,
} from '../utils/technicalIndicators';
import {
  safeCanvasDimension,
  safeDevicePixelRatio,
  safeFormatFixed,
} from '../utils/workspaceRecovery';
import type { IndicatorToggleKey } from '../utils/indicatorPersistence';
import {
  type DrawingToolId,
  type DrawingLineStyle,
  type ChartDrawingObject,
  createInitialDrawing,
  updateDrawingOnDrag,
  finalizeDrawingObject,
  translateDrawing,
  updateDrawingHandle,
  findHitDrawing,
  findHitDrawingHandle,
  renderDrawingOnCanvas,
} from '../utils/drawingToolsEngine';
import {
  anchorDrawingToWorld,
  buildChartIndicatorData,
  computeLivePriceAnchor,
  extractSortedBarTimesSec,
  projectDrawingToScreen,
  type WorldCoordMapper,
} from '../utils/chartWorldMapping';
import {
  isValidPriceForAsset,
  validateCandlesForAsset,
  getSynchronizedNowMs,
} from '../utils/priceFeedEngine';
import { getDevicePerformanceProfile } from '../utils/devicePerformance';
import {
  computeActiveTradeVisualState,
  projectTradeAnchorPoint,
  computeMultiTradeCardLayout,
} from '../utils/tradeChartOverlay';
import { formatTradeCountdown } from '../utils/tradeCountdown';
import { isPageVisible } from '../utils/marketFeedResilience';
import { TradeBadge } from './TradeBadge';
import { useUserTimezone } from '../hooks/useUserTimezone';
import { formatDateTimePartsInTimezone, formatTimeHHMMInTimezone } from '../utils/timezonePreference';
import {
  DEFAULT_INTERPOLATION_SPEED,
  stepUnifiedLiveFrame,
  type InterpolatableCandleBar,
} from '../utils/candleInterpolation';
import {
  hasAlignedTimeframeSpacing,
  resolveRolloverPrevClose,
} from '../utils/candleResync';
import { WORKSPACE_RESUME_EVENT } from '../utils/workspaceRecovery';
import { liveMarketFeed } from '../utils/liveMarketFeed';
import {
  buildActiveTradesSignature,
  resolveMobileChartDpr,
  shouldLightweightChartSkipRender,
} from '../utils/mobileChartPerformance';

export interface LightweightTradingChartProps {
  asset: AssetInfo;
  candles: Candle[];
  currentPrice: number;
  timeframe: string;
  chartType: 'candles' | 'heikin-ashi' | 'line' | 'bars';
  activeTrades: BinaryTrade[];
  tradeResultOverlay?: TradeResultOverlayData | null;
  indicators?: IndicatorSettings;
  zoomLevel?: number;
  onHoverCandle?: (candle: Candle | null) => void;
  drawings?: ChartDrawingObject[];
  activeDrawingTool?: DrawingToolId;
  drawingColor?: string;
  drawingWidth?: number;
  drawingLineStyle?: DrawingLineStyle;
  selectedDrawingId?: string | null;
  onSelectDrawing?: (id: string | null) => void;
  onAddDrawing?: (drawing: ChartDrawingObject) => void;
  onUpdateDrawing?: (drawing: ChartDrawingObject) => void;
  onCompleteDrawingTool?: () => void;
  onLoadMoreHistory?: () => void;
  tradeDurationSeconds?: number;
  clockExpiryLabel?: string | null;
  onRemoveIndicator?: (key: IndicatorToggleKey) => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onResetView?: () => void;
  /** Optional ref fed directly by incoming ticks/stream so rAF never waits on React state commits. */
  liveTargetPriceRef?: React.MutableRefObject<number | null>;
  /** Incremented on authoritative tab-return / stream reconnect resync to drop lerp backlog and replace series cleanly. */
  resyncVersion?: number;
}

interface FormattedBar {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
}

function parseTimeframeSeconds(tf: string): number {
  if (tf.endsWith('s')) return parseInt(tf) || 30;
  if (tf.endsWith('m')) return (parseInt(tf) || 1) * 60;
  if (tf.endsWith('h')) return (parseInt(tf) || 1) * 3600;
  if (tf === '1D' || tf === 'D') return 86400;
  return 60;
}

function formatSingleCandle(c: Candle, decimals: number): FormattedBar | null {
  if (!c || typeof c.time !== 'number') return null;
  const rawTime = Number(c.time);
  const openNum = Number(c.open);
  const closeNum = Number(c.close);
  if (
    !Number.isFinite(rawTime) ||
    rawTime <= 0 ||
    !Number.isFinite(openNum) ||
    !Number.isFinite(closeNum) ||
    openNum <= 0 ||
    closeNum <= 0
  ) {
    return null;
  }
  const highRaw = Number(c.high);
  const lowRaw = Number(c.low);
  const highNum = Number.isFinite(highRaw) && highRaw > 0 ? highRaw : Math.max(openNum, closeNum);
  const lowNum = Number.isFinite(lowRaw) && lowRaw > 0 ? lowRaw : Math.min(openNum, closeNum);
  const safeDecimals = Math.max(0, Math.min(8, Math.floor(Number.isFinite(decimals) ? decimals : 5)));
  const sec = rawTime > 1e11 ? Math.floor(rawTime / 1000) : Math.floor(rawTime);
  return {
    time: sec as UTCTimestamp,
    open: Number(openNum.toFixed(safeDecimals)),
    high: Number(Math.max(openNum, closeNum, highNum).toFixed(safeDecimals)),
    low: Number(Math.min(openNum, closeNum, lowNum).toFixed(safeDecimals)),
    close: Number(closeNum.toFixed(safeDecimals)),
  };
}

export function prepareLightweightBars(
  candles: Candle[],
  chartType: 'candles' | 'heikin-ashi' | 'line' | 'bars',
  decimals: number,
  asset?: AssetInfo
): FormattedBar[] {
  if (!candles || candles.length === 0) return [];
  if (asset && !validateCandlesForAsset(asset, candles)) return [];
  const perf = getDevicePerformanceProfile();
  const maxBars = perf.recommendedMaxCandles;
  const windowed = candles.length > maxBars ? candles.slice(-maxBars) : candles;
  const source = chartType === 'heikin-ashi' ? calculateHeikinAshi(windowed) : windowed;
  const bySec = new Map<number, FormattedBar>();
  for (const c of source) {
    const formatted = formatSingleCandle(c, decimals);
    if (!formatted) continue;
    if (asset && !isValidPriceForAsset(asset, formatted.close)) continue;
    bySec.set(formatted.time as number, formatted);
  }
  return Array.from(bySec.values()).sort((a, b) => (a.time as number) - (b.time as number));
}

function createSeriesForType(
  chart: IChartApi,
  type: 'candles' | 'heikin-ashi' | 'line' | 'bars',
  pipDecimals: number = 5
): ISeriesApi<any> {
  const minMove = Number(Math.pow(10, -Math.max(0, Math.min(8, pipDecimals))).toFixed(8));
  const bullColor = '#1ECB7B';
  const bearColor = '#F6465D';
  const seriesOptions = {
    upColor: bullColor,
    downColor: bearColor,
    wickUpColor: bullColor,
    wickDownColor: bearColor,
    borderUpColor: bullColor,
    borderDownColor: bearColor,
    borderVisible: false,
    priceLineVisible: false,
    lastValueVisible: false,
    priceFormat: {
      type: 'price' as const,
      precision: pipDecimals,
      minMove,
    },
  };
  if (type === 'line') {
    return chart.addSeries(AreaSeries, {
      ...seriesOptions,
      lineColor: bullColor,
      lineWidth: 2,
      topColor: 'rgba(30, 203, 123, 0.24)',
      bottomColor: 'rgba(30, 203, 123, 0.0)',
    });
  } else if (type === 'bars') {
    return chart.addSeries(BarSeries, seriesOptions);
  } else {
    return chart.addSeries(CandlestickSeries, seriesOptions);
  }
}

export const LightweightTradingChart: React.FC<LightweightTradingChartProps> = React.memo(({
  asset,
  candles,
  currentPrice,
  chartType,
  timeframe,
  activeTrades,
  tradeResultOverlay,
  indicators = DEFAULT_INDICATOR_SETTINGS,
  zoomLevel = 1,
  drawings = [],
  activeDrawingTool = 'none',
  drawingColor = '#ff8800',
  drawingWidth = 2,
  drawingLineStyle = 'solid',
  selectedDrawingId = null,
  onSelectDrawing,
  onAddDrawing,
  onUpdateDrawing,
  onCompleteDrawingTool,
  onLoadMoreHistory,
  tradeDurationSeconds = 60,
  clockExpiryLabel = null,
  onRemoveIndicator,
  onZoomIn,
  onZoomOut,
  onResetView,
  liveTargetPriceRef,
  resyncVersion = 0,
}) => {
  const { timezone: userTimezone } = useUserTimezone();
  const userTimezoneRef = useRef<string>(userTimezone);
  userTimezoneRef.current = userTimezone;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const drawingCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<any> | null>(null);
  const priceLinesRef = useRef<Map<string, IPriceLine>>(new Map());
  const srPriceLinesRef = useRef<IPriceLine[]>([]);
  const fibPriceLinesRef = useRef<IPriceLine[]>([]);
  const smaSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const emaSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const bbUpperSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const bbMiddleSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const bbLowerSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const rsiPaneRef = useRef<IPaneApi<any> | null>(null);
  const rsiSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const macdPaneRef = useRef<IPaneApi<any> | null>(null);
  const macdHistSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const macdLineSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const macdSignalSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const lastIndicatorConfigRef = useRef<string>('');
  const barTimesSecRef = useRef<number[]>([]);
  const redrawDrawingsRef = useRef<() => void>(() => {});
  const [draftDrawing, setDraftDrawing] = useState<ChartDrawingObject | null>(null);
  const draftDrawingRef = useRef<ChartDrawingObject | null>(null);
  const drawingDragRef = useRef<{
    id: string;
    mode: 'move' | 'start' | 'end' | 'control';
    lastX: number;
    lastY: number;
  } | null>(null);
  const lastLoadedSymbolRef = useRef<string>('');
  const lastLoadedTimeframeRef = useRef<string>('');
  const lastLoadedChartTypeRef = useRef<string>('');
  const lastLoadedCandleIntervalSecRef = useRef<number>(0);
  const lastLoadedResyncVersionRef = useRef<number>(resyncVersion);
  const pendingResumeSnapRef = useRef<boolean>(false);
  const barsCountRef = useRef<number>(0);
  const firstFormattedBarTimeRef = useRef<number>(0);
  const lastFormattedBarRef = useRef<FormattedBar | null>(null);
  const lastPriceYRef = useRef<number>(0);
  const lastPriceXRef = useRef<number>(0);
  const lastCoordUpdateMsRef = useRef<number>(0);
  const isLoadingHistoryRef = useRef<boolean>(false);
  const lastHistoryLoadMsRef = useRef<number>(0);
  const prevZoomLevelRef = useRef<number>(zoomLevel);
  const onLoadMoreHistoryRef = useRef(onLoadMoreHistory);
  onLoadMoreHistoryRef.current = onLoadMoreHistory;

  // Direct DOM refs for 0-frame-lag, sub-pixel exact GPU positioning of live price line, badge & timer
  const tradeGuidesOverlayRef = useRef<HTMLDivElement | null>(null);
  const liveOverlayContainerRef = useRef<HTMLDivElement | null>(null);
  const tradeStartGuideRef = useRef<HTMLDivElement | null>(null);
  const tradeEndGuideRef = useRef<HTMLDivElement | null>(null);
  const liveHairlineRef = useRef<HTMLDivElement | null>(null);
  const liveBrightRayRef = useRef<HTMLDivElement | null>(null);
  const liveDiamondRef = useRef<HTMLDivElement | null>(null);
  const liveCountdownRef = useRef<HTMLDivElement | null>(null);
  const liveCountdownValueRef = useRef<HTMLSpanElement | null>(null);
  const liveMobilePurchaseTextRef = useRef<HTMLSpanElement | null>(null);
  const livePriceBadgeRef = useRef<HTMLButtonElement | null>(null);
  const liveSyncRafRef = useRef<number | null>(null);
  const liveSyncUntilMsRef = useRef<number>(0);
  const liveTargetPricePropRef = useRef(liveTargetPriceRef);
  liveTargetPricePropRef.current = liveTargetPriceRef;

  // Unified single-state frame-paced rAF visual interpolation refs (visual-only; zero impact on shared feed or settlement)
  const displayedBarRef = useRef<InterpolatableCandleBar | null>(null);
  const targetBarRef = useRef<InterpolatableCandleBar | null>(null);
  const interpolatedPriceRef = useRef<number | null>(null);
  const targetPriceRef = useRef<number | null>(null);
  const prevClosedCloseRef = useRef<number | null>(null);
  const candleAnimRafRef = useRef<number | null>(null);
  const candleAnimLastTsRef = useRef<number>(0);
  const overlayFlushRafRef = useRef<number | null>(null);
  const pendingOverlayPriceRef = useRef<number | null>(null);
  const lastDirectTickTsRef = useRef<number>(0);
  const lastAuthoritativeTickMsRef = useRef<number>(0);
  const overlayMetricsCacheRef = useRef({
    pane0W: 800,
    pane0H: 472,
    rightScaleW: 70,
    barSpacing: 10,
    dirty: true,
  });
  const overlayStyleCacheRef = useRef({
    paneHStr: '',
    hairlineOpacity: '',
    hairlineWidth: '',
    hairlineBorderTop: '',
    rayOpacity: '',
    rayWidth: '',
    diamondOpacity: '',
    countdownOpacity: '',
    countdownCandleX: '',
    countdownPriceY: '',
    badgeOpacity: '',
    badgePriceY: '',
    badgeRawPriceY: '',
    badgeEdgeState: '',
    badgeCandleX: '',
    badgePlotWidth: '',
    badgePointerEvents: '',
    badgeCursor: '',
    badgeBg: '',
    badgeColor: '',
    badgeBorderColor: '',
    badgeTitle: '',
    startGuideOpacity: '',
    endGuideOpacity: '',
  });
  const drawingCanvasHasContentRef = useRef<boolean>(false);
  const drawingsCountRef = useRef<number>(drawings.length);
  drawingsCountRef.current = drawings.length;
  const isTouchInteractingRef = useRef<boolean>(false);
  const pendingScrolledFromLiveRef = useRef<boolean | null>(null);
  const pendingPriceOffscreenRef = useRef<boolean | null>(null);
  const lastPriceOffscreenRef = useRef<boolean>(false);
  const [isPriceOffscreen, setIsPriceOffscreen] = useState<boolean>(false);

  const latestLiveStateRef = useRef({
    asset,
    currentPrice,
    timeframe,
    chartType,
    tradeDurationSeconds,
    clockExpiryLabel: clockExpiryLabel ?? null,
    containerSize: { width: 800, height: 500 },
    pane0Height: 500,
    candlesLength: 0,
    hasValidCandles: false,
    lastCandleClose: asset.basePrice,
  });

  const [badgeCoords, setBadgeCoords] = useState<
    Record<string, { y: number; x: number; entryX: number }>
  >({});
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 800,
    height: 500,
  });
  const [paneLayout, setPaneLayout] = useState<{
    pane0Height: number;
    rsiTop: number | null;
    macdTop: number | null;
  }>({
    pane0Height: 0,
    rsiTop: null,
    macdTop: null,
  });
  const [resultBadgeCoords, setResultBadgeCoords] = useState<{ y: number; x: number } | null>(null);
  const [rightScaleWidth, setRightScaleWidth] = useState<number>(70);
  const [candleCountdown, setCandleCountdown] = useState<string>('00:30');
  const [now, setNow] = useState<number>(() => getSynchronizedNowMs());
  const [isScrolledFromLive, setIsScrolledFromLive] = useState<boolean>(false);

  const assetActiveTrades = useMemo(() => {
    const targetSym = normalizeAssetSymbol(asset.symbol);
    return activeTrades.filter((t) => {
      const st = String(t.status || '').toUpperCase().trim();
      const isOpen = st === 'ACTIVE' || st === 'OPEN';
      const tradeSym = (t as any).asset_symbol || t.asset || (t as any).symbol || '';
      return isOpen && normalizeAssetSymbol(tradeSym) === targetSym;
    });
  }, [activeTrades, asset.symbol]);

  // Direct DOM refs for 60fps zero-lag pan/scroll/zoom syncing of active trade overlays
  const latestActiveTradesRef = useRef<BinaryTrade[]>(assetActiveTrades);
  latestActiveTradesRef.current = assetActiveTrades;

  const activeTradeDomRefsRef = useRef<
    Map<
      string,
      {
        leftHairline?: HTMLDivElement | null;
        entryLine?: HTMLDivElement | null;
        entryMarker?: HTMLDivElement | null;
        axisBadge?: HTMLDivElement | null;
        card?: HTMLDivElement | null;
        connectorPath?: SVGPathElement | null;
      }
    >
  >(new Map());

  const setActiveTradeDomNode = useCallback(
    (
      tradeId: string,
      key: 'leftHairline' | 'entryLine' | 'entryMarker' | 'axisBadge' | 'card' | 'connectorPath',
      el: HTMLDivElement | SVGPathElement | null
    ) => {
      const map = activeTradeDomRefsRef.current;
      let entry = map.get(tradeId);
      if (!entry) {
        if (!el) return;
        entry = {};
        map.set(tradeId, entry);
      }
      (entry as any)[key] = el;
      if (
        !entry.leftHairline &&
        !entry.entryLine &&
        !entry.entryMarker &&
        !entry.axisBadge &&
        !entry.card &&
        !entry.connectorPath
      ) {
        map.delete(tradeId);
      }
    },
    []
  );

  // Active-trade countdown timer: runs ONLY when this asset has active trades & tab is visible
  const hasAssetActiveTrades = assetActiveTrades.length > 0;
  useEffect(() => {
    if (!hasAssetActiveTrades) return;
    setNow(getSynchronizedNowMs());
    const timer = setInterval(() => {
      if (!isPageVisible()) return;
      setNow(getSynchronizedNowMs());
    }, 500);
    return () => clearInterval(timer);
  }, [hasAssetActiveTrades]);

  // Lightweight 1s candle expiry countdown (direct DOM text write on mobile for zero React re-renders)
  useEffect(() => {
    const tfSec = parseTimeframeSeconds(timeframe);
    let lastFormatted = '';
    const computeCountdown = () => {
      const lastBar = lastFormattedBarRef.current;
      const rawBarTime = lastBar
        ? Number(lastBar.time) * 1000
        : candles.length > 0
        ? Number(candles[candles.length - 1].time)
        : getSynchronizedNowMs();
      const barStartTime = rawBarTime < 1e11 ? rawBarTime * 1000 : rawBarTime;
      const barEndTime = barStartTime + tfSec * 1000;
      const remainingMs = Math.max(0, barEndTime - getSynchronizedNowMs());
      const remSec = Math.floor(remainingMs / 1000);
      const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
      const ss = String(remSec % 60).padStart(2, '0');
      const formatted = `${mm}:${ss}`;
      if (formatted === lastFormatted) return;
      lastFormatted = formatted;

      const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 1024;
      if (isMobileViewport) {
        if (liveCountdownValueRef.current) {
          liveCountdownValueRef.current.textContent = formatted;
        }
        if (liveMobilePurchaseTextRef.current && !latestLiveStateRef.current.clockExpiryLabel) {
          liveMobilePurchaseTextRef.current.textContent = `${formatted} till purchase`;
        }
        return;
      }
      setCandleCountdown((prev) => (prev === formatted ? prev : formatted));
    };

    computeCountdown();
    const timer = setInterval(() => {
      if (!isPageVisible()) return;
      computeCountdown();
    }, 1000);
    return () => clearInterval(timer);
  }, [candles.length, timeframe, asset.symbol]);

  const syncLiveOverlayDOM = useCallback((overrideDisplayPrice?: number) => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const state = latestLiveStateRef.current;
    if (!chart || !series || lastLoadedSymbolRef.current !== state.asset.symbol) return;

    if (overlayFlushRafRef.current !== null) {
      cancelAnimationFrame(overlayFlushRafRef.current);
      overlayFlushRafRef.current = null;
    }

    // Use ResizeObserver-cached dimensions and lazily refresh pane/scale metrics only when invalidated
    const cw = state.containerSize.width || 800;
    const ch = state.containerSize.height || 500;
    const timeScale = chart.timeScale();
    const metrics = overlayMetricsCacheRef.current;
    let p0W = metrics.pane0W > 40 ? metrics.pane0W : cw;
    let p0H =
      metrics.pane0H > 40
        ? metrics.pane0H
        : state.pane0Height > 40
        ? state.pane0Height
        : Math.max(120, ch - 28);
    let rsw = metrics.rightScaleW > 24 && metrics.rightScaleW < 180 ? metrics.rightScaleW : 70;
    let spacing = metrics.barSpacing > 0 ? metrics.barSpacing : 10;

    if (metrics.dirty) {
      p0W = cw;
      p0H = state.pane0Height > 40 ? state.pane0Height : Math.max(120, ch - 28);
      try {
        const ps0 = chart.paneSize(0);
        if (ps0 && ps0.width > 40) p0W = ps0.width;
        if (ps0 && ps0.height > 40) p0H = ps0.height;
      } catch {
        // ignore
      }
      rsw = 70;
      try {
        const w = chart.priceScale('right').width();
        if (Number.isFinite(w) && w > 24 && w < 180) rsw = w;
      } catch {
        // ignore
      }
      spacing = 10;
      try {
        const sp = Number(timeScale.options().barSpacing);
        if (Number.isFinite(sp) && sp > 0) spacing = sp;
      } catch {
        // ignore
      }
      metrics.pane0W = p0W;
      metrics.pane0H = p0H;
      metrics.rightScaleW = rsw;
      metrics.barSpacing = spacing;
      metrics.dirty = false;
    }

    const authoritativePrice = isValidPriceForAsset(state.asset, Number(state.currentPrice))
      ? Number(state.currentPrice)
      : state.lastCandleClose;
    // When no explicit override is supplied (pan/zoom/scroll/resize), lock strictly to the active candle close
    // currently committed inside the series so the price line never steps ahead of the visible candle.
    const committedCandleClose = displayedBarRef.current?.close;
    const candidateVisualPrice =
      typeof overrideDisplayPrice === 'number' && Number.isFinite(overrideDisplayPrice) && overrideDisplayPrice > 0
        ? overrideDisplayPrice
        : typeof committedCandleClose === 'number' &&
          Number.isFinite(committedCandleClose) &&
          committedCandleClose > 0
        ? committedCandleClose
        : interpolatedPriceRef.current !== null &&
          Number.isFinite(interpolatedPriceRef.current) &&
          interpolatedPriceRef.current > 0
        ? interpolatedPriceRef.current
        : authoritativePrice;
    const visualPrice = isValidPriceForAsset(state.asset, candidateVisualPrice)
      ? candidateVisualPrice
      : authoritativePrice;
    const lastBar = displayedBarRef.current || lastFormattedBarRef.current;
    const lastBarIdx = Math.max(0, barsCountRef.current - 1);

    let topPrice: number | null = null;
    let botPrice: number | null = null;
    try {
      const tp = series.coordinateToPrice(0);
      const bp = series.coordinateToPrice(p0H);
      if (typeof tp === 'number' && Number.isFinite(tp)) topPrice = tp;
      if (typeof bp === 'number' && Number.isFinite(bp)) botPrice = bp;
    } catch {
      // ignore
    }

    const layout = computeLivePriceAnchor({
      price: visualPrice,
      lastBarTimeSec: lastBar ? Number(lastBar.time) : 0,
      lastBarIndex: barsCountRef.current > 0 ? lastBarIdx : -1,
      containerWidth: cw,
      pane0Width: p0W,
      pane0Height: p0H,
      rightScaleWidth: rsw,
      barSpacingPx: spacing,
      tfSec: parseTimeframeSeconds(state.timeframe),
      tradeDurationSeconds: state.tradeDurationSeconds,
      topPrice,
      botPrice,
      priceToY: (p) => {
        try {
          const y = series.priceToCoordinate(p);
          return typeof y === 'number' && Number.isFinite(y) ? y : null;
        } catch {
          return null;
        }
      },
      logicalToX: (logical) => {
        try {
          const x = timeScale.logicalToCoordinate(logical as Logical);
          return typeof x === 'number' && Number.isFinite(x) ? x : null;
        } catch {
          return null;
        }
      },
      timeToX: (tSec) => {
        try {
          const x = timeScale.timeToCoordinate(tSec as UTCTimestamp);
          return typeof x === 'number' && Number.isFinite(x) ? x : null;
        } catch {
          return null;
        }
      },
    });

    lastPriceXRef.current = layout.candleX;
    lastPriceYRef.current = layout.clampedY;

    if (lastPriceOffscreenRef.current !== layout.isOffscreenVertical) {
      lastPriceOffscreenRef.current = layout.isOffscreenVertical;
      if (isTouchInteractingRef.current) {
        pendingPriceOffscreenRef.current = layout.isOffscreenVertical;
      } else {
        setIsPriceOffscreen(layout.isOffscreenVertical);
      }
    }

    const styleCache = overlayStyleCacheRef.current;
    const yStr = layout.clampedY.toFixed(2);
    const xStr = layout.candleX.toFixed(2);
    const paneHStr = `${Math.max(40, Math.round(p0H))}px`;
    if (styleCache.paneHStr !== paneHStr) {
      styleCache.paneHStr = paneHStr;
      if (liveOverlayContainerRef.current) liveOverlayContainerRef.current.style.height = paneHStr;
      if (tradeGuidesOverlayRef.current) tradeGuidesOverlayRef.current.style.height = paneHStr;
    }
    const showLine = state.hasValidCandles && layout.visibleLine;
    const showCandle = state.hasValidCandles && layout.visibleCandleAnchor;

    if (liveHairlineRef.current) {
      const nextOpacity = showLine ? (layout.isOffscreenVertical ? '0.7' : '1') : '0';
      const nextWidth = `${layout.plotWidth.toFixed(2)}px`;
      const nextBorderTop = layout.isOffscreenVertical
        ? '1px dashed rgba(125, 211, 252, 0.55)'
        : '1px solid rgba(255, 255, 255, 0.1)';
      if (styleCache.hairlineOpacity !== nextOpacity) {
        styleCache.hairlineOpacity = nextOpacity;
        liveHairlineRef.current.style.opacity = nextOpacity;
      }
      if (styleCache.hairlineWidth !== nextWidth) {
        styleCache.hairlineWidth = nextWidth;
        liveHairlineRef.current.style.width = nextWidth;
      }
      liveHairlineRef.current.style.transform = `translate3d(0, ${yStr}px, 0)`;
      if (styleCache.hairlineBorderTop !== nextBorderTop) {
        styleCache.hairlineBorderTop = nextBorderTop;
        liveHairlineRef.current.style.borderTop = nextBorderTop;
      }
    }
    if (liveBrightRayRef.current) {
      const rayWidth = `${Math.max(0, layout.plotWidth - layout.candleX).toFixed(2)}px`;
      const nextOpacity = showCandle ? '1' : '0';
      if (styleCache.rayOpacity !== nextOpacity) {
        styleCache.rayOpacity = nextOpacity;
        liveBrightRayRef.current.style.opacity = nextOpacity;
      }
      if (styleCache.rayWidth !== rayWidth) {
        styleCache.rayWidth = rayWidth;
        liveBrightRayRef.current.style.width = rayWidth;
      }
      liveBrightRayRef.current.style.transform = `translate3d(${xStr}px, ${yStr}px, 0)`;
    }
    if (liveDiamondRef.current) {
      const nextOpacity = showCandle ? '1' : '0';
      if (styleCache.diamondOpacity !== nextOpacity) {
        styleCache.diamondOpacity = nextOpacity;
        liveDiamondRef.current.style.opacity = nextOpacity;
      }
      liveDiamondRef.current.style.transform = `translate3d(${xStr}px, ${yStr}px, 0) translate(-50%, -50%)`;
    }
    if (liveCountdownRef.current) {
      const nextOpacity = showCandle ? '1' : '0';
      if (styleCache.countdownOpacity !== nextOpacity) {
        styleCache.countdownOpacity = nextOpacity;
        liveCountdownRef.current.style.opacity = nextOpacity;
      }
      liveCountdownRef.current.style.transform = `translate3d(${layout.countdownX.toFixed(2)}px, ${yStr}px, 0) translateY(-50%)`;
      if (styleCache.countdownCandleX !== xStr) {
        styleCache.countdownCandleX = xStr;
        liveCountdownRef.current.dataset.candleX = xStr;
      }
      if (styleCache.countdownPriceY !== yStr) {
        styleCache.countdownPriceY = yStr;
        liveCountdownRef.current.dataset.priceY = yStr;
      }
      if (liveCountdownValueRef.current && lastBar) {
        const tfSecNow = parseTimeframeSeconds(state.timeframe);
        const rawBarTime = Number(lastBar.time);
        const barStartMs = rawBarTime < 1e11 ? rawBarTime * 1000 : rawBarTime;
        const remainingMs = Math.max(0, barStartMs + tfSecNow * 1000 - getSynchronizedNowMs());
        const remSec = Math.floor(remainingMs / 1000);
        const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
        const ss = String(remSec % 60).padStart(2, '0');
        const formattedCountdown = `${mm}:${ss}`;
        if (liveCountdownValueRef.current.textContent !== formattedCountdown) {
          liveCountdownValueRef.current.textContent = formattedCountdown;
        }
      }
    }
    if (livePriceBadgeRef.current) {
      const nextOpacity = showLine ? '1' : '0';
      const rawYStr = layout.priceY.toFixed(2);
      const plotWidthStr = layout.plotWidth.toFixed(2);
      const nextPointerEvents = layout.isOffscreenVertical ? 'auto' : 'none';
      const nextCursor = layout.isOffscreenVertical ? 'pointer' : 'default';
      const nextBg = layout.isOffscreenVertical ? '#090b0f' : '#F5F7FA';
      const nextColor = layout.isOffscreenVertical ? '#7dd3fc' : '#090B0E';
      const nextBorderColor = layout.isOffscreenVertical
        ? 'rgba(125, 211, 252, 0.55)'
        : 'rgba(0, 0, 0, 0.15)';
      const nextTitle = layout.isOffscreenVertical ? 'Click to center on live price' : '';

      if (styleCache.badgeOpacity !== nextOpacity) {
        styleCache.badgeOpacity = nextOpacity;
        livePriceBadgeRef.current.style.opacity = nextOpacity;
      }
      livePriceBadgeRef.current.style.transform = `translate3d(0, ${yStr}px, 0) translateY(-50%)`;
      if (styleCache.badgePriceY !== yStr) {
        styleCache.badgePriceY = yStr;
        livePriceBadgeRef.current.dataset.priceY = yStr;
      }
      if (styleCache.badgeRawPriceY !== rawYStr) {
        styleCache.badgeRawPriceY = rawYStr;
        livePriceBadgeRef.current.dataset.rawPriceY = rawYStr;
      }
      if (styleCache.badgeEdgeState !== layout.edgeState) {
        styleCache.badgeEdgeState = layout.edgeState;
        livePriceBadgeRef.current.dataset.edgeState = layout.edgeState;
      }
      if (styleCache.badgeCandleX !== xStr) {
        styleCache.badgeCandleX = xStr;
        livePriceBadgeRef.current.dataset.candleX = xStr;
      }
      if (styleCache.badgePlotWidth !== plotWidthStr) {
        styleCache.badgePlotWidth = plotWidthStr;
        livePriceBadgeRef.current.dataset.plotWidth = plotWidthStr;
      }
      if (styleCache.badgePointerEvents !== nextPointerEvents) {
        styleCache.badgePointerEvents = nextPointerEvents;
        livePriceBadgeRef.current.style.pointerEvents = nextPointerEvents;
      }
      if (styleCache.badgeCursor !== nextCursor) {
        styleCache.badgeCursor = nextCursor;
        livePriceBadgeRef.current.style.cursor = nextCursor;
      }
      if (styleCache.badgeBg !== nextBg) {
        styleCache.badgeBg = nextBg;
        livePriceBadgeRef.current.style.backgroundColor = nextBg;
      }
      if (styleCache.badgeColor !== nextColor) {
        styleCache.badgeColor = nextColor;
        livePriceBadgeRef.current.style.color = nextColor;
      }
      if (styleCache.badgeBorderColor !== nextBorderColor) {
        styleCache.badgeBorderColor = nextBorderColor;
        livePriceBadgeRef.current.style.borderColor = nextBorderColor;
      }
      if (styleCache.badgeTitle !== nextTitle) {
        styleCache.badgeTitle = nextTitle;
        livePriceBadgeRef.current.title = nextTitle;
      }
      const priceText = safeFormatFixed(visualPrice, state.asset?.pipDecimals ?? 5, '--');
      const formattedText =
        layout.edgeState === 'above'
          ? `↑ ${priceText}`
          : layout.edgeState === 'below'
          ? `↓ ${priceText}`
          : priceText;
      if (livePriceBadgeRef.current.textContent !== formattedText) {
        livePriceBadgeRef.current.textContent = formattedText;
      }
    }
    if (liveMobilePurchaseTextRef.current) {
      const remSecGuide = Math.max(0, Math.floor(Number(state.tradeDurationSeconds || 60)));
      const guideText = state.clockExpiryLabel
        ? `${state.clockExpiryLabel} expiry`
        : liveCountdownValueRef.current?.textContent
        ? `${liveCountdownValueRef.current.textContent} till purchase`
        : `${String(Math.floor(remSecGuide / 60)).padStart(2, '0')}:${String(remSecGuide % 60).padStart(2, '0')} till purchase`;
      if (liveMobilePurchaseTextRef.current.textContent !== guideText) {
        liveMobilePurchaseTextRef.current.textContent = guideText;
      }
    }
    if (tradeStartGuideRef.current) {
      const nextOpacity = showCandle ? '1' : '0';
      if (styleCache.startGuideOpacity !== nextOpacity) {
        styleCache.startGuideOpacity = nextOpacity;
        tradeStartGuideRef.current.style.opacity = nextOpacity;
      }
      tradeStartGuideRef.current.style.transform = `translate3d(${xStr}px, 0, 0)`;
    }
    if (tradeEndGuideRef.current) {
      const nextOpacity = showCandle && layout.showTradeEndGuide ? '1' : '0';
      if (styleCache.endGuideOpacity !== nextOpacity) {
        styleCache.endGuideOpacity = nextOpacity;
        tradeEndGuideRef.current.style.opacity = nextOpacity;
      }
      tradeEndGuideRef.current.style.transform = `translate3d(${layout.tradeEndX.toFixed(2)}px, 0, 0)`;
    }

    // 60fps direct DOM coordinate lock for ALL active trade markers, lines, connectors, axis badges & cards
    const activeList = latestActiveTradesRef.current;
    if (activeList.length > 0 && activeTradeDomRefsRef.current.size > 0) {
      const tfSecNow = parseTimeframeSeconds(state.timeframe);
      const barTimes = barTimesSecRef.current;
      const isMobileNow =
        cw < 768 || (typeof window !== 'undefined' && window.innerWidth < 768);

      const projectedItems: Array<{
        id: string;
        startTime: number;
        entryX: number;
        entryY: number;
        direction: BinaryTrade['direction'];
      }> = [];

      for (const trade of activeList) {
        const strikePriceNum = Number(trade.strikePrice) || 0;
        const startTimeMs = Number(trade.startTime) || 0;
        const projected = projectTradeAnchorPoint({
          startTimeMs,
          strikePrice: strikePriceNum,
          barTimesSec: barTimes,
          tfSec: tfSecNow,
          logicalToX: (logical) => {
            try {
              const x = timeScale.logicalToCoordinate(logical as Logical);
              return typeof x === 'number' && Number.isFinite(x) ? x : null;
            } catch {
              return null;
            }
          },
          priceToY: (p) => {
            try {
              const y = series.priceToCoordinate(p);
              return typeof y === 'number' && Number.isFinite(y) ? y : null;
            } catch {
              return null;
            }
          },
          fallbackX: layout.candleX,
          barSpacingPx: spacing,
        });

        if (projected.isValid) {
          projectedItems.push({
            id: trade.id,
            startTime: startTimeMs,
            entryX: projected.entryX,
            entryY: projected.entryY,
            direction: trade.direction,
          });
        }
      }

      const cardLayouts = computeMultiTradeCardLayout({
        trades: projectedItems,
        containerWidth: cw,
        paneHeight: p0H,
        plotRightEdge: layout.plotWidth,
        isMobile: isMobileNow,
        livePriceY: showLine ? layout.priceY : null,
        cardWidth: isMobileNow ? 120 : 138,
        cardHeight: isMobileNow ? 24 : 28,
        cardGap: isMobileNow ? 4 : 6,
        preferSide: 'right',
        entryGapPx: isMobileNow ? 20 : 28,
      });

      for (const trade of activeList) {
        const dom = activeTradeDomRefsRef.current.get(trade.id);
        if (!dom) continue;
        const itemLayout = cardLayouts[trade.id];

        if (!itemLayout || !itemLayout.isVisible) {
          if (dom.leftHairline) dom.leftHairline.style.opacity = '0';
          if (dom.entryLine) dom.entryLine.style.opacity = '0';
          if (dom.entryMarker) dom.entryMarker.style.opacity = '0';
          if (dom.axisBadge) dom.axisBadge.style.opacity = '0';
          if (dom.card) dom.card.style.opacity = '0';
          if (dom.connectorPath) {
            dom.connectorPath.style.opacity = '0';
            dom.connectorPath.setAttribute('d', '');
          }
          continue;
        }

        const { lineGeom } = itemLayout;
        const lineYStr = lineGeom.y.toFixed(2);
        const dotXStr = lineGeom.dotX.toFixed(2);
        const entryXStr = itemLayout.entryX.toFixed(2);
        const cardLeftStr = itemLayout.cardLeft.toFixed(2);
        const cardTopStr = itemLayout.cardTop.toFixed(2);
        const axisYStr = itemLayout.axisBadgeY.toFixed(2);

        if (dom.leftHairline) {
          const showLeft = lineGeom.leftHairlineWidth > 0.5;
          dom.leftHairline.style.opacity = showLeft ? '1' : '0';
          dom.leftHairline.style.width = `${lineGeom.leftHairlineWidth.toFixed(2)}px`;
          dom.leftHairline.style.transform = `translate3d(0, ${lineYStr}px, 0)`;
        }
        if (dom.entryLine) {
          const showEntryLine = lineGeom.lineWidth > 0.5;
          dom.entryLine.style.opacity = showEntryLine ? '1' : '0';
          dom.entryLine.style.width = `${lineGeom.lineWidth.toFixed(2)}px`;
          dom.entryLine.style.transform = `translate3d(${lineGeom.lineStartX.toFixed(2)}px, ${lineYStr}px, 0)`;
        }
        if (dom.entryMarker) {
          dom.entryMarker.style.opacity = lineGeom.isEntryDotVisible ? '1' : '0';
          dom.entryMarker.style.transform = `translate3d(${dotXStr}px, ${lineYStr}px, 0) translate(-50%, -50%)`;
          dom.entryMarker.dataset.entryX = entryXStr;
          dom.entryMarker.dataset.entryY = lineYStr;
        }
        if (dom.axisBadge) {
          dom.axisBadge.style.opacity = '1';
          dom.axisBadge.style.transform = `translate3d(0, ${axisYStr}px, 0) translateY(-50%)`;
          dom.axisBadge.dataset.axisY = axisYStr;
        }
        if (dom.card) {
          dom.card.style.opacity = '1';
          dom.card.style.zIndex = String(30 + itemLayout.stackIndex);
          dom.card.style.transform = `translate3d(${cardLeftStr}px, ${cardTopStr}px, 0) translateY(-50%)`;
          dom.card.dataset.entryX = entryXStr;
          dom.card.dataset.entryY = lineYStr;
          dom.card.dataset.cardLeft = cardLeftStr;
          dom.card.dataset.cardTop = cardTopStr;
          dom.card.dataset.stackIndex = String(itemLayout.stackIndex);
          dom.card.dataset.stackSize = String(itemLayout.stackSize);
        }
        if (dom.connectorPath) {
          if (itemLayout.needsConnector && itemLayout.connectorPath) {
            dom.connectorPath.setAttribute('d', itemLayout.connectorPath);
            dom.connectorPath.style.opacity = '1';
          } else {
            dom.connectorPath.setAttribute('d', '');
            dom.connectorPath.style.opacity = '0';
          }
        }
      }
    }
  }, []);

  const syncLiveOverlayDOMRef = useRef(syncLiveOverlayDOM);
  syncLiveOverlayDOMRef.current = syncLiveOverlayDOM;

  // Coordinate sync for floating PnL badge pills, entry markers & live moving price tag
  const updateCoordinates = useCallback((force: boolean = false) => {
    if (!seriesRef.current || !chartRef.current) return;
    if (lastLoadedSymbolRef.current !== asset.symbol) return;

    syncLiveOverlayDOMRef.current();

    const perf = getDevicePerformanceProfile();
    if (!force && perf.isLowEnd && perf.chartUpdateThrottleMs > 0) {
      const nowMs = performance.now();
      if (nowMs - lastCoordUpdateMsRef.current < perf.chartUpdateThrottleMs) {
        return;
      }
      lastCoordUpdateMsRef.current = nowMs;
    } else {
      lastCoordUpdateMsRef.current = performance.now();
    }

    const series = seriesRef.current;
    const timeScale = chartRef.current.timeScale();
    const lastBar = lastFormattedBarRef.current;

    let defaultX = lastPriceXRef.current || 180;
    if (barsCountRef.current > 0) {
      try {
        const lx = timeScale.logicalToCoordinate((barsCountRef.current - 1) as Logical);
        if (typeof lx === 'number' && Number.isFinite(lx)) {
          defaultX = lx;
        } else if (lastBar) {
          const cx = timeScale.timeToCoordinate(lastBar.time);
          if (typeof cx === 'number' && Number.isFinite(cx)) defaultX = cx;
        }
        lastPriceXRef.current = defaultX;
      } catch {
        // ignore
      }
    }

    try {
      const rsw = chartRef.current.priceScale('right').width();
      if (Number.isFinite(rsw) && rsw > 24 && rsw < 160) {
        setRightScaleWidth((prev) => (Math.abs(prev - rsw) < 0.5 ? prev : rsw));
      }
    } catch {
      // ignore
    }

    try {
      const liveState = latestLiveStateRef.current;
      const rawP =
        interpolatedPriceRef.current !== null &&
        isValidPriceForAsset(asset, interpolatedPriceRef.current)
          ? interpolatedPriceRef.current
          : isValidPriceForAsset(asset, Number(liveState.currentPrice))
          ? Number(liveState.currentPrice)
          : lastBar?.close || 0;
      if (rawP > 0) {
        const py = series.priceToCoordinate(rawP);
        if (typeof py === 'number' && Number.isFinite(py)) {
          lastPriceYRef.current = py;
        }
      }
    } catch {
      // ignore
    }

    if (assetActiveTrades.length > 0) {
      const nextCoords: Record<string, { y: number; x: number; entryX: number }> = {};
      const tfSec = parseTimeframeSeconds(timeframe);
      const spacingPx = Number(timeScale.options().barSpacing) || 10;
      const barTimes = barTimesSecRef.current;
      for (const t of assetActiveTrades) {
        try {
          const strikePriceNum = Number(t.strikePrice) || 0;
          const startTimeMs = Number(t.startTime) || 0;
          const projected = projectTradeAnchorPoint({
            startTimeMs,
            strikePrice: strikePriceNum,
            barTimesSec: barTimes,
            tfSec,
            logicalToX: (logical) => {
              try {
                const x = timeScale.logicalToCoordinate(logical as Logical);
                return typeof x === 'number' && Number.isFinite(x) ? x : null;
              } catch {
                return null;
              }
            },
            priceToY: (p) => {
              try {
                const y = series.priceToCoordinate(p);
                return typeof y === 'number' && Number.isFinite(y) ? y : null;
              } catch {
                return null;
              }
            },
            fallbackX: defaultX,
            barSpacingPx: spacingPx,
          });
          if (projected.isValid) {
            nextCoords[t.id] = {
              y: projected.entryY,
              x: Number(defaultX.toFixed(2)),
              entryX: projected.entryX,
            };
          }
        } catch {
          // ignore
        }
      }
      setBadgeCoords((prev) => {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(nextCoords);
        if (prevKeys.length !== nextKeys.length) return nextCoords;
        for (const k of nextKeys) {
          if (
            !prev[k] ||
            Math.abs(prev[k].x - nextCoords[k].x) > 0.5 ||
            Math.abs(prev[k].y - nextCoords[k].y) > 0.5 ||
            Math.abs(prev[k].entryX - nextCoords[k].entryX) > 0.5
          ) {
            return nextCoords;
          }
        }
        return prev;
      });
    } else {
      setBadgeCoords((prev) => (Object.keys(prev).length === 0 ? prev : {}));
    }

    // Calculate coordinate for trade settlement result overlay badge
    if (tradeResultOverlay) {
      try {
        const closeP = Number(tradeResultOverlay.closePrice) || Number(tradeResultOverlay.strikePrice) || 0;
        const ry = series.priceToCoordinate(closeP);
        let rx = defaultX;
        const endTimeSec = Math.floor((tradeResultOverlay.endTime || getSynchronizedNowMs()) / 1000) as UTCTimestamp;
        const cx = timeScale.timeToCoordinate(endTimeSec);
        if (typeof cx === 'number' && !Number.isNaN(cx)) {
          rx = Math.round(cx);
        }
        if (typeof ry === 'number' && !Number.isNaN(ry)) {
          const nextRes = { y: Math.round(ry), x: rx };
          setResultBadgeCoords((prev) =>
            prev && prev.x === nextRes.x && prev.y === nextRes.y ? prev : nextRes
          );
        } else {
          setResultBadgeCoords((prev) => (prev === null ? prev : null));
        }
      } catch {
        setResultBadgeCoords((prev) => (prev === null ? prev : null));
      }
    } else {
      setResultBadgeCoords((prev) => (prev === null ? prev : null));
    }

    // Re-project world-anchored drawings whenever coordinates sync
    redrawDrawingsRef.current();
  }, [asset, assetActiveTrades, timeframe, tradeResultOverlay]);

  const updateCoordinatesRef = useRef(updateCoordinates);
  updateCoordinatesRef.current = updateCoordinates;

  const stopLiveCandleAnimation = useCallback(() => {
    if (candleAnimRafRef.current !== null) {
      cancelAnimationFrame(candleAnimRafRef.current);
      candleAnimRafRef.current = null;
    }
    candleAnimLastTsRef.current = 0;
  }, []);

  // Queue the DOM overlay update on the exact rAF frame queued right after series.update()
  // so lightweight-charts paints the candle canvas FIRST and the price line/diamond/badge
  // commit on the exact same compositor frame (zero price-line-ahead-of-candle split on mobile).
  const scheduleOverlaySyncAfterPaint = useCallback((displayPrice: number) => {
    pendingOverlayPriceRef.current = displayPrice;
    if (overlayFlushRafRef.current !== null) return;
    overlayFlushRafRef.current = requestAnimationFrame(() => {
      overlayFlushRafRef.current = null;
      const committedClose = displayedBarRef.current?.close;
      const nextPrice =
        typeof committedClose === 'number' && Number.isFinite(committedClose) && committedClose > 0
          ? committedClose
          : pendingOverlayPriceRef.current ?? undefined;
      syncLiveOverlayDOMRef.current(nextPrice);
    });
  }, []);

  const scheduleOverlaySyncAfterPaintRef = useRef(scheduleOverlaySyncAfterPaint);
  scheduleOverlaySyncAfterPaintRef.current = scheduleOverlaySyncAfterPaint;

  const startLiveCandleAnimation = useCallback(() => {
    if (candleAnimRafRef.current !== null) return;
    candleAnimLastTsRef.current = 0;

    const animateFrame = (ts: number) => {
      candleAnimRafRef.current = null;
      const series = seriesRef.current;
      const targetBar = targetBarRef.current;
      const state = latestLiveStateRef.current;

      if (!series || !chartRef.current || !targetBar || lastLoadedSymbolRef.current !== state.asset.symbol) {
        candleAnimLastTsRef.current = 0;
        return;
      }

      const decimals = state.asset.pipDecimals ?? 5;
      const streamedPrice = liveTargetPricePropRef.current?.current;
      const desiredPrice =
        targetPriceRef.current !== null && isValidPriceForAsset(state.asset, targetPriceRef.current)
          ? targetPriceRef.current
          : typeof streamedPrice === 'number' && isValidPriceForAsset(state.asset, streamedPrice)
          ? streamedPrice
          : targetBar.close;

      // Pause smooth interpolation when tab is hidden and commit exact authoritative state atomically
      if (!isPageVisible()) {
        const committedBar: InterpolatableCandleBar = {
          time: targetBar.time,
          open: targetBar.open,
          high: Math.max(targetBar.open, targetBar.high, desiredPrice),
          low: Math.min(targetBar.open, targetBar.low, desiredPrice),
          close: desiredPrice,
        };
        displayedBarRef.current = committedBar;
        interpolatedPriceRef.current = desiredPrice;
        try {
          if (state.chartType === 'line') {
            series.update({ time: committedBar.time as UTCTimestamp, value: desiredPrice });
          } else {
            series.update({
              time: committedBar.time as UTCTimestamp,
              open: committedBar.open,
              high: committedBar.high,
              low: committedBar.low,
              close: desiredPrice,
            });
          }
        } catch {
          // ignore
        }
        syncLiveOverlayDOMRef.current(desiredPrice);
        candleAnimLastTsRef.current = 0;
        return;
      }

      const dtMs = candleAnimLastTsRef.current > 0 ? ts - candleAnimLastTsRef.current : 16.67;
      candleAnimLastTsRef.current = ts;

      try {
        // Single unified displayPrice drives BOTH the active candle (close/high/low/body)
        // AND every live price-line overlay (hairline, bright ray, diamond, countdown, right-axis pill).
        const frame = stepUnifiedLiveFrame(
          {
            currentDisplayPrice: interpolatedPriceRef.current,
            currentBar: displayedBarRef.current,
            targetBar,
            targetPrice: desiredPrice,
            prevClosedClose: prevClosedCloseRef.current,
            snapRolloverOpen: state.chartType !== 'heikin-ashi',
            dtMs,
          },
          {
            speed: DEFAULT_INTERPOLATION_SPEED,
            maxDtMs: 50,
            pipDecimals: decimals,
          }
        );

        if (frame.changed) {
          displayedBarRef.current = frame.bar;
          interpolatedPriceRef.current = frame.displayPrice;
          try {
            if (state.chartType === 'line') {
              series.update({
                time: frame.bar.time as UTCTimestamp,
                value: frame.displayPrice,
              });
            } else {
              series.update({
                time: frame.bar.time as UTCTimestamp,
                open: frame.bar.open,
                high: frame.bar.high,
                low: frame.bar.low,
                close: frame.displayPrice,
              });
            }
          } catch {
            // ignore
          }
          scheduleOverlaySyncAfterPaintRef.current(frame.displayPrice);
        }

        if (!frame.settled) {
          candleAnimRafRef.current = requestAnimationFrame(animateFrame);
        } else {
          displayedBarRef.current = frame.bar;
          interpolatedPriceRef.current = frame.displayPrice;
          if (!frame.changed) {
            scheduleOverlaySyncAfterPaintRef.current(frame.displayPrice);
          }
          candleAnimLastTsRef.current = 0;
        }
      } catch {
        candleAnimLastTsRef.current = 0;
      }
    };

    candleAnimRafRef.current = requestAnimationFrame(animateFrame);
  }, []);

  const startLiveCandleAnimationRef = useRef(startLiveCandleAnimation);
  startLiveCandleAnimationRef.current = startLiveCandleAnimation;
  const stopLiveCandleAnimationRef = useRef(stopLiveCandleAnimation);
  stopLiveCandleAnimationRef.current = stopLiveCandleAnimation;

  const pumpLiveSync = useCallback((durationMs: number = 320) => {
    const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 1024;
    if (!isMobileViewport) {
      try {
        syncLiveOverlayDOMRef.current();
      } catch {
        // ignore transient chart sizing errors
      }
    }
    const targetUntil = performance.now() + durationMs;
    if (targetUntil > liveSyncUntilMsRef.current) {
      liveSyncUntilMsRef.current = targetUntil;
    }
    if (liveSyncRafRef.current !== null) return;
    const step = () => {
      try {
        syncLiveOverlayDOMRef.current();
        if (
          drawingsCountRef.current > 0 ||
          draftDrawingRef.current ||
          drawingCanvasHasContentRef.current
        ) {
          redrawDrawingsRef.current();
        }
        if (performance.now() < liveSyncUntilMsRef.current) {
          liveSyncRafRef.current = requestAnimationFrame(step);
        } else {
          liveSyncRafRef.current = null;
          updateCoordinatesRef.current(true);
        }
      } catch {
        liveSyncRafRef.current = null;
      }
    };
    liveSyncRafRef.current = requestAnimationFrame(step);
  }, []);

  const pumpLiveSyncRef = useRef(pumpLiveSync);
  pumpLiveSyncRef.current = pumpLiveSync;

  // 1. Initialize Chart ONCE with empty dependency array []
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      width: container.clientWidth || 800,
      height: container.clientHeight || 500,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#6E7681',
        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
        fontSize: 10,
        attributionLogo: false,
      },
      grid: {
        vertLines: { visible: true, color: 'rgba(255, 255, 255, 0.042)' },
        horzLines: { visible: true, color: 'rgba(255, 255, 255, 0.042)' },
      },
      crosshair: {
        vertLine: {
          color: 'rgba(255, 255, 255, 0.2)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#191D24',
        },
        horzLine: {
          color: 'rgba(255, 255, 255, 0.2)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#191D24',
        },
      },
      kineticScroll: {
        touch: true,
        mouse: true,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: {
          time: true,
          price: true,
        },
        axisDoubleClickReset: {
          time: true,
          price: true,
        },
        mouseWheel: true,
        pinch: true,
      },
      localization: {
        timeFormatter: (time: any) => {
          if (typeof time === 'number') {
            const dp = formatDateTimePartsInTimezone(time * 1000, userTimezoneRef.current);
            return `${dp.dateLine} ${dp.timeLine}`;
          }
          return String(time ?? '');
        },
      },
      timeScale: {
        barSpacing: (container.clientWidth || 800) < 640 ? 8 : 10,
        minBarSpacing: 1.5,
        maxBarSpacing: 46,
        rightOffset: (container.clientWidth || 800) < 640 ? 10 : 22,
        fixLeftEdge: false,
        fixRightEdge: false,
        lockVisibleTimeRangeOnResize: false,
        timeVisible: true,
        secondsVisible: false,
        borderVisible: false,
        borderColor: 'rgba(255, 255, 255, 0.05)',
        tickMarkFormatter: (time: any) => {
          if (typeof time === 'number') {
            return formatTimeHHMMInTimezone(time * 1000, userTimezoneRef.current);
          }
          return '';
        },
      },
      rightPriceScale: {
        autoScale: true,
        mode: PriceScaleMode.Normal,
        alignLabels: true,
        visible: true,
        borderVisible: false,
        borderColor: 'rgba(255, 255, 255, 0.05)',
        scaleMargins: { top: 0.12, bottom: 0.21 },
      },
    });
    chartRef.current = chart;

    const series = createSeriesForType(chart, chartType, asset.pipDecimals);
    seriesRef.current = series;

    const bars = prepareLightweightBars(candles, chartType, asset.pipDecimals, asset);
    barsCountRef.current = bars.length;
    barTimesSecRef.current = bars.map((b) => b.time as number);
    if (bars.length > 0) {
      firstFormattedBarTimeRef.current = bars[0].time as number;
      const initialLast = bars[bars.length - 1];
      lastFormattedBarRef.current = initialLast;
      const initialPrice = isValidPriceForAsset(asset, Number(currentPrice))
        ? Number(currentPrice)
        : initialLast.close;
      const initialBar: InterpolatableCandleBar = {
        time: initialLast.time as number,
        open: initialLast.open,
        high: Math.max(initialLast.open, initialLast.high, initialPrice),
        low: Math.min(initialLast.open, initialLast.low, initialPrice),
        close: initialPrice,
      };
      displayedBarRef.current = initialBar;
      targetBarRef.current = initialBar;
      interpolatedPriceRef.current = initialPrice;
      targetPriceRef.current = initialPrice;
      prevClosedCloseRef.current =
        bars.length >= 2 ? bars[bars.length - 2].close : initialLast.open;
      if (chartType === 'line') {
        series.setData(bars.map((b: FormattedBar) => ({ time: b.time, value: b.close })));
      } else {
        series.setData(bars);
      }
      lastLoadedSymbolRef.current = asset.symbol;
      lastLoadedTimeframeRef.current = timeframe;
      lastLoadedChartTypeRef.current = chartType;
      lastLoadedCandleIntervalSecRef.current =
        bars.length >= 2
          ? (bars[bars.length - 1].time as number) - (bars[bars.length - 2].time as number)
          : parseTimeframeSeconds(timeframe);
      chart.priceScale('right').applyOptions({
        autoScale: true,
        mode: PriceScaleMode.Normal,
        scaleMargins: { top: 0.12, bottom: 0.21 },
      });
      chart.timeScale().resetTimeScale();
      chart.timeScale().scrollToRealTime();
      requestAnimationFrame(() => updateCoordinatesRef.current(true));
    }

    // Coalesced passive drag / wheel / pinch rAF scheduler so vertical/horizontal scroll & zoom
    // never stack redundant synchronous overlay repaints or React setState calls mid-gesture on mobile.
    let interactionSyncRaf = 0;
    const scheduleInteractionSync = () => {
      if (interactionSyncRaf) return;
      interactionSyncRaf = requestAnimationFrame(() => {
        interactionSyncRaf = 0;
        syncLiveOverlayDOMRef.current();
        if (
          drawingsCountRef.current > 0 ||
          draftDrawingRef.current ||
          drawingCanvasHasContentRef.current
        ) {
          redrawDrawingsRef.current();
        }
      });
    };

    const flushDeferredTouchStates = () => {
      if (pendingScrolledFromLiveRef.current !== null) {
        const nextScrolled = pendingScrolledFromLiveRef.current;
        pendingScrolledFromLiveRef.current = null;
        setIsScrolledFromLive((prev) => (prev === nextScrolled ? prev : nextScrolled));
      }
      if (pendingPriceOffscreenRef.current !== null) {
        const nextOffscreen = pendingPriceOffscreenRef.current;
        pendingPriceOffscreenRef.current = null;
        setIsPriceOffscreen((prev) => (prev === nextOffscreen ? prev : nextOffscreen));
      }
    };

    const handleLogicalRangeChange = (logicalRange: { from: number; to: number } | null) => {
      const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 1024;
      if (!logicalRange || barsCountRef.current === 0) {
        if (isTouchInteractingRef.current && isMobileViewport) {
          pendingScrolledFromLiveRef.current = false;
          scheduleInteractionSync();
        } else {
          setIsScrolledFromLive((prev) => (prev ? false : prev));
          updateCoordinatesRef.current();
        }
        return;
      }
      const lastBarIndex = barsCountRef.current - 1;
      const scrolled = logicalRange.to < lastBarIndex - 2;
      if (isTouchInteractingRef.current && isMobileViewport) {
        pendingScrolledFromLiveRef.current = scrolled;
      } else {
        setIsScrolledFromLive((prev) => (prev === scrolled ? prev : scrolled));
      }

      // Seamlessly load deeper historical candles when scrolling/zooming near the left boundary
      const perf = getDevicePerformanceProfile();
      if (
        logicalRange.from <= 120 &&
        barsCountRef.current < perf.recommendedMaxCandles &&
        onLoadMoreHistoryRef.current &&
        !isLoadingHistoryRef.current
      ) {
        const nowMs = performance.now();
        if (nowMs - lastHistoryLoadMsRef.current > 180) {
          lastHistoryLoadMsRef.current = nowMs;
          isLoadingHistoryRef.current = true;
          try {
            onLoadMoreHistoryRef.current();
          } finally {
            setTimeout(() => {
              isLoadingHistoryRef.current = false;
            }, 180);
          }
        }
      }

      overlayMetricsCacheRef.current.dirty = true;
      if (isMobileViewport) {
        scheduleInteractionSync();
      } else {
        syncLiveOverlayDOMRef.current();
        redrawDrawingsRef.current();
        pumpLiveSyncRef.current(180);
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleLogicalRangeChange);
    chart.timeScale().subscribeVisibleTimeRangeChange(() => {
      overlayMetricsCacheRef.current.dirty = true;
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        scheduleInteractionSync();
      } else {
        syncLiveOverlayDOMRef.current();
        redrawDrawingsRef.current();
      }
    });

    const handleCenterChartEvent = () => {
      if (chartRef.current) {
        try {
          chartRef.current.priceScale('right').applyOptions({ autoScale: true });
          chartRef.current.timeScale().resetTimeScale();
          chartRef.current.timeScale().scrollToRealTime();
          pendingScrolledFromLiveRef.current = null;
          pendingPriceOffscreenRef.current = null;
          setIsScrolledFromLive(false);
          lastPriceOffscreenRef.current = false;
          setIsPriceOffscreen(false);
          updateCoordinatesRef.current(true);
          pumpLiveSyncRef.current(260);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('bft-center-chart', handleCenterChartEvent);

    // Tab-return / background-resume guard: cancel any stale rAF lerp backlog immediately
    // and arm a full authoritative snap so background throttling never produces 1px catch-up spikes.
    const handleVisibilityLifecycle = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        stopLiveCandleAnimationRef.current();
        candleAnimLastTsRef.current = 0;
        pendingResumeSnapRef.current = true;
      } else {
        stopLiveCandleAnimationRef.current();
        candleAnimLastTsRef.current = 0;
        pendingResumeSnapRef.current = true;
        updateCoordinatesRef.current(true);
      }
    };
    const handleResumeSnap = () => {
      if (!isPageVisible()) return;
      stopLiveCandleAnimationRef.current();
      candleAnimLastTsRef.current = 0;
      pendingResumeSnapRef.current = true;
      updateCoordinatesRef.current(true);
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityLifecycle);
    }
    window.addEventListener('pageshow', handleResumeSnap);
    window.addEventListener('focus', handleResumeSnap);
    window.addEventListener(WORKSPACE_RESUME_EVENT, handleResumeSnap);

    let isPointerDownOnChart = false;
    const onPointerDown = () => {
      isPointerDownOnChart = true;
    };
    const onPointerMove = () => {
      if (!isPointerDownOnChart) return;
      scheduleInteractionSync();
    };
    const onPointerUp = () => {
      if (!isPointerDownOnChart) return;
      isPointerDownOnChart = false;
      scheduleInteractionSync();
      pumpLiveSyncRef.current(160);
    };
    const onWheel = () => {
      scheduleInteractionSync();
      pumpLiveSyncRef.current(160);
    };
    const onTouchStart = () => {
      isTouchInteractingRef.current = true;
      scheduleInteractionSync();
    };
    const onTouchMove = () => {
      isTouchInteractingRef.current = true;
      scheduleInteractionSync();
    };
    const onTouchEnd = () => {
      isTouchInteractingRef.current = false;
      flushDeferredTouchStates();
      scheduleInteractionSync();
      pumpLiveSyncRef.current(220);
    };
    container.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });
    container.addEventListener('wheel', onWheel, { passive: true });
    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: true });
    container.addEventListener('touchend', onTouchEnd, { passive: true });
    container.addEventListener('touchcancel', onTouchEnd, { passive: true });

    let resizeRaf = 0;
    let lastObservedW = 0;
    let lastObservedH = 0;
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        if (resizeRaf) cancelAnimationFrame(resizeRaf);
        resizeRaf = requestAnimationFrame(() => {
          for (const entry of entries) {
            const rawW = entry?.contentRect?.width;
            const rawH = entry?.contentRect?.height;
            if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW <= 0 || rawH <= 0) {
              continue;
            }
            const w = safeCanvasDimension(Math.floor(rawW), 1);
            const h = safeCanvasDimension(Math.floor(rawH), 1);
            if (Math.abs(w - lastObservedW) < 1 && Math.abs(h - lastObservedH) < 1) {
              continue;
            }
            lastObservedW = w;
            lastObservedH = h;
            if (chartRef.current) {
              try {
                chartRef.current.resize(w, h, true);
                chartRef.current.timeScale().applyOptions({
                  rightOffset: w < 640 ? 10 : 22,
                });
                overlayMetricsCacheRef.current.dirty = true;
                setContainerSize((prev) =>
                  prev.width === w && prev.height === h ? prev : { width: w, height: h }
                );
                updateCoordinatesRef.current(true);
                redrawDrawingsRef.current();
                pumpLiveSyncRef.current(180);
              } catch {
                // ignore
              }
            }
          }
        });
      });
      try {
        resizeObserver.observe(container);
      } catch {
        resizeObserver = null;
      }
    }

    // Re-sync DPR canvas backing buffer & overlay projection on browser zoom / display DPR changes
    let dprMql: MediaQueryList | null = null;
    const handleDprChange = () => {
      try {
        if (chartRef.current && container.clientWidth > 0 && container.clientHeight > 0) {
          chartRef.current.resize(container.clientWidth, container.clientHeight, true);
        }
      } catch {
        // ignore
      }
      overlayMetricsCacheRef.current.dirty = true;
      scheduleInteractionSync();
      attachDprListener();
    };
    const attachDprListener = () => {
      if (dprMql) {
        try {
          if (typeof dprMql.removeEventListener === 'function') {
            dprMql.removeEventListener('change', handleDprChange);
          } else if (typeof dprMql.removeListener === 'function') {
            dprMql.removeListener(handleDprChange);
          }
        } catch {
          // ignore
        }
      }
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        try {
          const safeDpr = safeDevicePixelRatio(window.devicePixelRatio);
          dprMql = window.matchMedia(`(resolution: ${safeDpr}dppx)`);
          if (typeof dprMql.addEventListener === 'function') {
            dprMql.addEventListener('change', handleDprChange);
          } else if (typeof dprMql.addListener === 'function') {
            dprMql.addListener(handleDprChange);
          }
        } catch {
          dprMql = null;
        }
      }
    };
    attachDprListener();

    return () => {
      window.removeEventListener('bft-center-chart', handleCenterChartEvent);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityLifecycle);
      }
      window.removeEventListener('pageshow', handleResumeSnap);
      window.removeEventListener('focus', handleResumeSnap);
      window.removeEventListener(WORKSPACE_RESUME_EVENT, handleResumeSnap);
      container.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      container.removeEventListener('wheel', onWheel);
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEnd);
      container.removeEventListener('touchcancel', onTouchEnd);
      if (dprMql) {
        try {
          dprMql.removeEventListener('change', handleDprChange);
        } catch {
          // ignore
        }
      }
      if (interactionSyncRaf) cancelAnimationFrame(interactionSyncRaf);
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      if (overlayFlushRafRef.current !== null) {
        cancelAnimationFrame(overlayFlushRafRef.current);
        overlayFlushRafRef.current = null;
      }
      stopLiveCandleAnimationRef.current();
      if (liveSyncRafRef.current !== null) {
        cancelAnimationFrame(liveSyncRafRef.current);
        liveSyncRafRef.current = null;
      }
      resizeObserver?.disconnect();
      try {
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleLogicalRangeChange);
        chart.remove();
      } catch {
        // ignore
      }
      chartRef.current = null;
      seriesRef.current = null;
      smaSeriesRef.current = null;
      emaSeriesRef.current = null;
      bbUpperSeriesRef.current = null;
      bbMiddleSeriesRef.current = null;
      bbLowerSeriesRef.current = null;
      rsiPaneRef.current = null;
      rsiSeriesRef.current = null;
      macdPaneRef.current = null;
      macdHistSeriesRef.current = null;
      macdLineSeriesRef.current = null;
      macdSignalSeriesRef.current = null;
      srPriceLinesRef.current = [];
      fibPriceLinesRef.current = [];
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync user IANA timezone changes immediately to chart x-axis ticks and crosshair tooltips
  useEffect(() => {
    if (!chartRef.current) return;
    try {
      chartRef.current.applyOptions({
        localization: {
          timeFormatter: (time: any) => {
            if (typeof time === 'number') {
              const dp = formatDateTimePartsInTimezone(time * 1000, userTimezone);
              return `${dp.dateLine} ${dp.timeLine}`;
            }
            return String(time ?? '');
          },
        },
        timeScale: {
          tickMarkFormatter: (time: any) => {
            if (typeof time === 'number') {
              return formatTimeHHMMInTimezone(time * 1000, userTimezone);
            }
            return '';
          },
        },
      });
    } catch {
      // ignore if chart disposed
    }
  }, [userTimezone]);

  // Sync external zoomLevel changes smoothly to timeScale barSpacing
  useEffect(() => {
    if (!chartRef.current) return;
    if (prevZoomLevelRef.current === zoomLevel) return;
    prevZoomLevelRef.current = zoomLevel;
    try {
      const targetSpacing = Number(Math.max(0.6, Math.min(48, 12 * zoomLevel)).toFixed(2));
      chartRef.current.timeScale().applyOptions({ barSpacing: targetSpacing });
      overlayMetricsCacheRef.current.dirty = true;
      updateCoordinatesRef.current(true);
      pumpLiveSyncRef.current(240);
    } catch {
      // ignore
    }
  }, [zoomLevel]);

  // 2. Strict Symbol Binding & Fast O(1) Live Tick Streaming (Never interrupts touch pan/zoom)
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const isSymbolChanged = lastLoadedSymbolRef.current !== asset.symbol;
    const isTimeframeChanged = lastLoadedTimeframeRef.current !== timeframe;
    const isChartTypeChanged = lastLoadedChartTypeRef.current !== chartType;

    // Immediately clear previous series data array upon asset switch so old candles never mix with new asset
    if (isSymbolChanged && seriesRef.current) {
      try {
        seriesRef.current.setData([]);
      } catch {
        // ignore
      }
      for (const [, line] of priceLinesRef.current.entries()) {
        try {
          seriesRef.current.removePriceLine(line);
        } catch {
          // ignore
        }
      }
      for (const line of srPriceLinesRef.current) {
        try {
          seriesRef.current.removePriceLine(line);
        } catch {
          // ignore
        }
      }
      srPriceLinesRef.current = [];
      for (const line of fibPriceLinesRef.current) {
        try {
          seriesRef.current.removePriceLine(line);
        } catch {
          // ignore
        }
      }
      fibPriceLinesRef.current = [];
      priceLinesRef.current.clear();
      try {
        smaSeriesRef.current?.setData([]);
        emaSeriesRef.current?.setData([]);
        bbUpperSeriesRef.current?.setData([]);
        bbMiddleSeriesRef.current?.setData([]);
        bbLowerSeriesRef.current?.setData([]);
        rsiSeriesRef.current?.setData([]);
        macdHistSeriesRef.current?.setData([]);
        macdLineSeriesRef.current?.setData([]);
        macdSignalSeriesRef.current?.setData([]);
      } catch {
        // ignore
      }
      stopLiveCandleAnimationRef.current();
      displayedBarRef.current = null;
      targetBarRef.current = null;
      interpolatedPriceRef.current = null;
      targetPriceRef.current = null;
      prevClosedCloseRef.current = null;
      barTimesSecRef.current = [];
      lastFormattedBarRef.current = null;
      firstFormattedBarTimeRef.current = 0;
      lastLoadedCandleIntervalSecRef.current = 0;
      barsCountRef.current = 0;
      lastPriceYRef.current = 0;
      lastPriceXRef.current = 0;
      if (overlayFlushRafRef.current !== null) {
        cancelAnimationFrame(overlayFlushRafRef.current);
        overlayFlushRafRef.current = null;
      }
      lastDirectTickTsRef.current = 0;
      lastAuthoritativeTickMsRef.current = 0;
      overlayMetricsCacheRef.current.dirty = true;
      syncLiveOverlayDOMRef.current();
    }

    // Validate incoming candles against active asset price scale to prevent cross-contamination
    const hasValidCandles = candles && candles.length > 0 && validateCandlesForAsset(asset, candles);

    if (!hasValidCandles) {
      return;
    }

    const expectedTfSec = parseTimeframeSeconds(timeframe);
    const rawLen = candles.length;
    let incomingIntervalSec = expectedTfSec;
    if (rawLen >= 2) {
      const t1 = Number(candles[rawLen - 1].time);
      const t0 = Number(candles[rawLen - 2].time);
      const s1 = t1 > 1e11 ? Math.floor(t1 / 1000) : Math.floor(t1);
      const s0 = t0 > 1e11 ? Math.floor(t0 / 1000) : Math.floor(t0);
      if (s1 > s0) incomingIntervalSec = s1 - s0;
    }

    // Guard: if candles still carry the previous timeframe's bar spacing or are not UTC-aligned
    // on the render where `timeframe` changed, wait for the matching candles instead of locking `lastLoadedTimeframeRef`.
    if (
      isTimeframeChanged &&
      rawLen >= 2 &&
      (incomingIntervalSec !== expectedTfSec || !hasAlignedTimeframeSpacing(candles, expectedTfSec))
    ) {
      return;
    }

    const isIntervalChanged =
      lastLoadedCandleIntervalSecRef.current > 0 &&
      incomingIntervalSec > 0 &&
      lastLoadedCandleIntervalSecRef.current !== incomingIntervalSec;

    const isResyncRebuild =
      resyncVersion !== lastLoadedResyncVersionRef.current || pendingResumeSnapRef.current;

    // Full series rebuild when symbol, chartType, timeframe, bar interval, or authoritative resync changes
    if (
      isChartTypeChanged ||
      isSymbolChanged ||
      isTimeframeChanged ||
      isIntervalChanged ||
      isResyncRebuild ||
      barsCountRef.current === 0 ||
      !lastFormattedBarRef.current
    ) {
      const preserveViewportOnResync =
        isResyncRebuild &&
        !isChartTypeChanged &&
        !isSymbolChanged &&
        !isTimeframeChanged &&
        !isIntervalChanged &&
        barsCountRef.current > 0;
      const savedRangeBeforeResync = preserveViewportOnResync
        ? (() => {
            try {
              return chart.timeScale().getVisibleLogicalRange();
            } catch {
              return null;
            }
          })()
        : null;
      const wasScrolledFromLiveBeforeResync = preserveViewportOnResync && isScrolledFromLive;

      stopLiveCandleAnimationRef.current();
      pendingResumeSnapRef.current = false;
      lastLoadedResyncVersionRef.current = resyncVersion;

      const bars = prepareLightweightBars(candles, chartType, asset.pipDecimals, asset);
      barsCountRef.current = bars.length;
      barTimesSecRef.current = bars.map((b) => b.time as number);
      if (bars.length === 0) return;
      firstFormattedBarTimeRef.current = bars[0].time as number;
      const rebuiltLast = bars[bars.length - 1];
      lastFormattedBarRef.current = rebuiltLast;
      // Always anchor directly to the authoritative rebuilt bar close on rebuild/resync
      // (never a potentially stale pre-background React currentPrice prop).
      const rebuiltPrice = rebuiltLast.close;
      const rebuiltBar: InterpolatableCandleBar = {
        time: rebuiltLast.time as number,
        open: rebuiltLast.open,
        high: Math.max(rebuiltLast.open, rebuiltLast.high, rebuiltPrice),
        low: Math.min(rebuiltLast.open, rebuiltLast.low, rebuiltPrice),
        close: rebuiltPrice,
      };
      displayedBarRef.current = rebuiltBar;
      targetBarRef.current = rebuiltBar;
      interpolatedPriceRef.current = rebuiltPrice;
      targetPriceRef.current = rebuiltPrice;
      prevClosedCloseRef.current =
        bars.length >= 2 ? bars[bars.length - 2].close : rebuiltLast.open;
      lastLoadedCandleIntervalSecRef.current =
        bars.length >= 2
          ? (bars[bars.length - 1].time as number) - (bars[bars.length - 2].time as number)
          : expectedTfSec;

      if (isChartTypeChanged || isSymbolChanged || !seriesRef.current) {
        if (seriesRef.current) {
          try {
            seriesRef.current.setData([]);
            chart.removeSeries(seriesRef.current);
          } catch {
            // ignore
          }
        }
        srPriceLinesRef.current = [];
        fibPriceLinesRef.current = [];
        priceLinesRef.current.clear();
        const newSeries = createSeriesForType(chart, chartType, asset.pipDecimals);
        seriesRef.current = newSeries;
      }

      lastLoadedSymbolRef.current = asset.symbol;
      lastLoadedTimeframeRef.current = timeframe;
      lastLoadedChartTypeRef.current = chartType;

      try {
        if (chartType === 'line') {
          seriesRef.current.setData(bars.map((b: FormattedBar) => ({ time: b.time, value: b.close })));
        } else {
          seriesRef.current.setData(bars);
        }
        if (preserveViewportOnResync && wasScrolledFromLiveBeforeResync && savedRangeBeforeResync) {
          try {
            chart.timeScale().setVisibleLogicalRange(savedRangeBeforeResync);
          } catch {
            // ignore
          }
        } else {
          seriesRef.current.priceScale().applyOptions({
            autoScale: true,
            mode: PriceScaleMode.Normal,
            scaleMargins: { top: 0.12, bottom: 0.21 },
          });
          chart.priceScale('right').applyOptions({
            autoScale: true,
            mode: PriceScaleMode.Normal,
            scaleMargins: { top: 0.12, bottom: 0.21 },
          });
          chart.timeScale().resetTimeScale();
          chart.timeScale().scrollToRealTime();
          setIsScrolledFromLive(false);
          requestAnimationFrame(() => {
            if (chartRef.current && lastLoadedSymbolRef.current === asset.symbol) {
              try {
                chartRef.current.priceScale('right').applyOptions({
                  autoScale: true,
                  mode: PriceScaleMode.Normal,
                  scaleMargins: { top: 0.12, bottom: 0.21 },
                });
                chartRef.current.timeScale().scrollToRealTime();
                updateCoordinatesRef.current(true);
              } catch {
                // ignore
              }
            }
          });
        }
        syncLiveOverlayDOMRef.current(rebuiltPrice);
      } catch {
        // ignore
      }
      updateCoordinates(true);
      return;
    }

    // Fast O(1) incremental live tick update & new candle bucket append (preserves active touch drag & pinch-zoom!)
    const series = seriesRef.current;
    if (!series) return;

    // Detect if older historical candles were prepended when scrolling backward
    const firstIncomingRaw = Number(candles[0]?.time || 0);
    const firstIncomingSec =
      firstIncomingRaw > 1e11 ? Math.floor(firstIncomingRaw / 1000) : Math.floor(firstIncomingRaw);
    const hasPrependedHistory =
      firstFormattedBarTimeRef.current > 0 &&
      firstIncomingSec > 0 &&
      firstIncomingSec < firstFormattedBarTimeRef.current;

    if (hasPrependedHistory) {
      const prevFirstTime = firstFormattedBarTimeRef.current;
      const prevRange = chart.timeScale().getVisibleLogicalRange();
      const bars = prepareLightweightBars(candles, chartType, asset.pipDecimals, asset);
      if (bars.length > 0) {
        let prependedCount = 0;
        for (const b of bars) {
          if ((b.time as number) < prevFirstTime) {
            prependedCount += 1;
          } else {
            break;
          }
        }
        barsCountRef.current = bars.length;
        barTimesSecRef.current = bars.map((b) => b.time as number);
        firstFormattedBarTimeRef.current = bars[0].time as number;
        const latestAfterPrepend = bars[bars.length - 1];
        lastFormattedBarRef.current = latestAfterPrepend;
        const latestBarState: InterpolatableCandleBar = {
          time: latestAfterPrepend.time as number,
          open: latestAfterPrepend.open,
          high: latestAfterPrepend.high,
          low: latestAfterPrepend.low,
          close: latestAfterPrepend.close,
        };
        displayedBarRef.current = latestBarState;
        targetBarRef.current = latestBarState;
        try {
          if (chartType === 'line') {
            series.setData(bars.map((b: FormattedBar) => ({ time: b.time, value: b.close })));
          } else {
            series.setData(bars);
          }
          if (prevRange && prependedCount > 0) {
            chart.timeScale().setVisibleLogicalRange({
              from: prevRange.from + prependedCount,
              to: prevRange.to + prependedCount,
            });
          }
        } catch {
          // ignore
        }
      }
      updateCoordinates();
      return;
    }

    const prevBar = lastFormattedBarRef.current;
    const recentSlice = candles.slice(-6);
    const sourceSlice = chartType === 'heikin-ashi' ? calculateHeikinAshi(recentSlice) : recentSlice;

    if (sourceSlice.length === 0) return;

    // Collect any bars >= prevBar.time so new candle buckets append cleanly via series.update()
    const barsToApply: FormattedBar[] = [];
    for (const c of sourceSlice) {
      const formatted = formatSingleCandle(c, asset.pipDecimals);
      if (!formatted || !isValidPriceForAsset(asset, formatted.close)) continue;
      if (!prevBar || (formatted.time as number) >= (prevBar.time as number)) {
        barsToApply.push(formatted);
      }
    }

    if (barsToApply.length === 0) return;

    let openedNewBar = false;
    const maxCandlesCap = getDevicePerformanceProfile().recommendedMaxCandles;

    const incomingClosedBarForPrev = (() => {
      if (!prevBar) return null;
      const prevTimeSec = prevBar.time as number;
      for (let idx = sourceSlice.length - 1; idx >= 0; idx--) {
        const cand = formatSingleCandle(sourceSlice[idx], asset.pipDecimals);
        if (cand && (cand.time as number) === prevTimeSec) {
          return cand;
        }
      }
      return null;
    })();

    try {
      for (let i = 0; i < barsToApply.length; i++) {
        const b = barsToApply[i];
        const isLastIncoming = i === barsToApply.length - 1;
        const prev = lastFormattedBarRef.current;
        const prevTime = prev ? (prev.time as number) : 0;
        const bTime = b.time as number;
        const isSameActiveBar =
          chartType !== 'heikin-ashi' &&
          prev !== null &&
          bTime === prevTime;

        const barToApply: FormattedBar = isSameActiveBar
          ? {
              time: b.time,
              open: b.open,
              high: Number(Math.max(b.open, b.high, b.close).toFixed(asset.pipDecimals)),
              low: Number(Math.min(b.open, b.low, b.close).toFixed(asset.pipDecimals)),
              close: b.close,
            }
          : b;

        const isNewBucket = bTime > prevTime;
        const isAdjacentRollover =
          isNewBucket && expectedTfSec > 0 && prevTime > 0 && bTime - prevTime === expectedTfSec;
        let rolledAnchoredOpen = barToApply.open;
        if (isNewBucket) {
          openedNewBar = true;
          // Finalize the previous active candle cleanly using the authoritative incoming closed bar
          // (NEVER a stale/frozen targetPriceRef from before a background tab pause!).
          const finalizedPrevClose = resolveRolloverPrevClose({
            prevTimeSec: prevTime,
            nextTimeSec: bTime,
            expectedTfSec,
            incomingClosedBarClose:
              incomingClosedBarForPrev && (incomingClosedBarForPrev.time as number) === prevTime
                ? incomingClosedBarForPrev.close
                : null,
            finalizedPrevBarClose:
              targetBarRef.current && targetBarRef.current.time === prevTime
                ? targetBarRef.current.close
                : prev?.close ?? null,
            isValidPrice: (p) => isValidPriceForAsset(asset, p),
          });

          if (
            incomingClosedBarForPrev &&
            (incomingClosedBarForPrev.time as number) === prevTime &&
            isValidPriceForAsset(asset, incomingClosedBarForPrev.close)
          ) {
            const closedBar: InterpolatableCandleBar = {
              time: incomingClosedBarForPrev.time as number,
              open: incomingClosedBarForPrev.open,
              high: incomingClosedBarForPrev.high,
              low: incomingClosedBarForPrev.low,
              close: incomingClosedBarForPrev.close,
            };
            displayedBarRef.current = closedBar;
            if (chartType === 'line') {
              series.update({ time: closedBar.time as UTCTimestamp, value: closedBar.close });
            } else {
              series.update({
                time: closedBar.time as UTCTimestamp,
                open: closedBar.open,
                high: closedBar.high,
                low: closedBar.low,
                close: closedBar.close,
              });
            }
          }

          if (finalizedPrevClose !== null) {
            prevClosedCloseRef.current = finalizedPrevClose;
            if (chartType !== 'heikin-ashi' && isAdjacentRollover) {
              rolledAnchoredOpen = finalizedPrevClose;
            }
          }
          barsCountRef.current += 1;
          // Append new bar timestamp in O(1) instead of rescanning and sorting the entire candles array every tick
          const barTimes = barTimesSecRef.current;
          if (barTimes.length === 0 || barTimes[barTimes.length - 1] < bTime) {
            barTimes.push(bTime);
            if (barTimes.length > maxCandlesCap) {
              barTimes.shift();
            }
          }
        }

        const effectiveBar: FormattedBar =
          isNewBucket && rolledAnchoredOpen !== barToApply.open
            ? {
                time: barToApply.time,
                open: rolledAnchoredOpen,
                high: Math.max(rolledAnchoredOpen, barToApply.high, barToApply.close),
                low: Math.min(rolledAnchoredOpen, barToApply.low, barToApply.close),
                close: barToApply.close,
              }
            : barToApply;

        lastFormattedBarRef.current = effectiveBar;

        if (!isLastIncoming || !isPageVisible() || (isNewBucket && !isAdjacentRollover)) {
          // Commit closed bars, background-tab updates, and gap jumps immediately at their exact OHLC
          // (never leave a flat {open, open, open, open} seed bar waiting for a paused rAF loop).
          if (chartType === 'line') {
            series.update({ time: effectiveBar.time, value: effectiveBar.close });
          } else {
            series.update(effectiveBar);
          }
          const committed: InterpolatableCandleBar = {
            time: bTime,
            open: effectiveBar.open,
            high: effectiveBar.high,
            low: effectiveBar.low,
            close: effectiveBar.close,
          };
          displayedBarRef.current = committed;
          targetBarRef.current = committed;
          interpolatedPriceRef.current = committed.close;
          targetPriceRef.current = committed.close;
          prevClosedCloseRef.current = committed.close;
          if (isLastIncoming) {
            syncLiveOverlayDOMRef.current(committed.close);
          }
        } else {
          // Drive the live active candle AND price line from ONE unified displayPrice in rAF
          const nextTargetBar: InterpolatableCandleBar = {
            time: bTime,
            open: effectiveBar.open,
            high: effectiveBar.high,
            low: effectiveBar.low,
            close: effectiveBar.close,
          };
          if (isNewBucket || !displayedBarRef.current || displayedBarRef.current.time !== bTime) {
            // Seed with the real authoritative bar close/body so even if the browser throttles rAF,
            // the candle never collapses into a 1px flat-bottom spike.
            displayedBarRef.current = nextTargetBar;
            interpolatedPriceRef.current = nextTargetBar.close;
            if (chartType === 'line') {
              series.update({ time: effectiveBar.time, value: nextTargetBar.close });
            } else {
              series.update({
                time: effectiveBar.time,
                open: nextTargetBar.open,
                high: nextTargetBar.high,
                low: nextTargetBar.low,
                close: nextTargetBar.close,
              });
            }
            scheduleOverlaySyncAfterPaintRef.current(nextTargetBar.close);
          }
          targetBarRef.current = nextTargetBar;
          // Preserve a fresher live feed ref tick during the same candle bucket so delayed React
          // props on mobile never pull the candle or price line backwards.
          const hasFreshDirectTick =
            !isNewBucket &&
            targetPriceRef.current !== null &&
            Date.now() - lastAuthoritativeTickMsRef.current < 1500;
          if (!hasFreshDirectTick) {
            targetPriceRef.current = nextTargetBar.close;
          }
          startLiveCandleAnimationRef.current();
        }
      }
    } catch {
      // Fallback full sync only if time series became non-monotonic
      stopLiveCandleAnimationRef.current();
      const bars = prepareLightweightBars(candles, chartType, asset.pipDecimals, asset);
      barsCountRef.current = bars.length;
      barTimesSecRef.current = bars.map((b) => b.time as number);
      if (bars.length > 0) {
        firstFormattedBarTimeRef.current = bars[0].time as number;
        const fallbackLast = bars[bars.length - 1];
        lastFormattedBarRef.current = fallbackLast;
        const fallbackBar: InterpolatableCandleBar = {
          time: fallbackLast.time as number,
          open: fallbackLast.open,
          high: fallbackLast.high,
          low: fallbackLast.low,
          close: fallbackLast.close,
        };
        displayedBarRef.current = fallbackBar;
        targetBarRef.current = fallbackBar;
        interpolatedPriceRef.current = fallbackLast.close;
        targetPriceRef.current = fallbackLast.close;
        prevClosedCloseRef.current =
          bars.length >= 2 ? bars[bars.length - 2].close : fallbackLast.open;
        try {
          if (chartType === 'line') {
            series.setData(bars.map((b: FormattedBar) => ({ time: b.time, value: b.close })));
          } else {
            series.setData(bars);
          }
        } catch {
          // ignore
        }
      }
    }

    if (openedNewBar) {
      updateCoordinates();
    }
  }, [candles, chartType, timeframe, asset, resyncVersion, updateCoordinates]);

  // 2B. Live Technical Indicators Engine (SMA, EMA, Bollinger, Support/Resistance, Fibonacci, RSI & MACD Sub-Panes)
  const hasAnyIndicatorEnabled = Boolean(
    indicators.showSma ||
      indicators.showEma ||
      indicators.showBollinger ||
      indicators.showSupportResistance ||
      indicators.showFib ||
      indicators.showRsi ||
      indicators.showMacd
  );
  const indicatorPerfMaxBars = getDevicePerformanceProfile().recommendedMaxCandles;
  const computedIndicators = useMemo(() => {
    if (
      !hasAnyIndicatorEnabled ||
      !candles ||
      candles.length === 0 ||
      !validateCandlesForAsset(asset, candles)
    ) {
      return buildChartIndicatorData([], indicators, asset.pipDecimals, indicatorPerfMaxBars);
    }
    return buildChartIndicatorData(candles, indicators, asset.pipDecimals, indicatorPerfMaxBars);
  }, [hasAnyIndicatorEnabled, candles, indicators, asset, indicatorPerfMaxBars]);

  useEffect(() => {
    const chart = chartRef.current;
    const mainSeries = seriesRef.current;
    if (!chart || !mainSeries) return;

    const removeSeriesRef = (ref: React.MutableRefObject<ISeriesApi<any> | null>) => {
      if (!ref.current) return;
      try {
        chart.removeSeries(ref.current);
      } catch {
        // ignore
      }
      ref.current = null;
    };

    const removeSubPane = (
      paneRef: React.MutableRefObject<IPaneApi<any> | null>,
      seriesRefs: React.MutableRefObject<ISeriesApi<any> | null>[]
    ) => {
      for (const sr of seriesRefs) {
        removeSeriesRef(sr);
      }
      if (paneRef.current) {
        try {
          const idx = paneRef.current.paneIndex();
          if (idx > 0) chart.removePane(idx);
        } catch {
          // ignore
        }
        paneRef.current = null;
      }
    };

    // Always clean up disabled indicators immediately—even mid-asset-switch—so no ghost series or sub-panes linger across assets
    if (!indicators.showSma) removeSeriesRef(smaSeriesRef);
    if (!indicators.showEma) removeSeriesRef(emaSeriesRef);
    if (!indicators.showBollinger) {
      removeSeriesRef(bbUpperSeriesRef);
      removeSeriesRef(bbMiddleSeriesRef);
      removeSeriesRef(bbLowerSeriesRef);
    }
    if (!indicators.showSupportResistance && srPriceLinesRef.current.length > 0) {
      for (const line of srPriceLinesRef.current) {
        try {
          mainSeries.removePriceLine(line);
        } catch {
          // ignore
        }
      }
      srPriceLinesRef.current = [];
    }
    if (!indicators.showFib && fibPriceLinesRef.current.length > 0) {
      for (const line of fibPriceLinesRef.current) {
        try {
          mainSeries.removePriceLine(line);
        } catch {
          // ignore
        }
      }
      fibPriceLinesRef.current = [];
    }
    if (!indicators.showRsi && (rsiPaneRef.current || rsiSeriesRef.current)) {
      removeSubPane(rsiPaneRef, [rsiSeriesRef]);
    }
    if (
      !indicators.showMacd &&
      (macdPaneRef.current ||
        macdHistSeriesRef.current ||
        macdLineSeriesRef.current ||
        macdSignalSeriesRef.current)
    ) {
      removeSubPane(macdPaneRef, [macdHistSeriesRef, macdLineSeriesRef, macdSignalSeriesRef]);
    }

    if (!hasAnyIndicatorEnabled) {
      lastIndicatorConfigRef.current = '';
      setPaneLayout((prev) =>
        prev.rsiTop === null && prev.macdTop === null && prev.pane0Height === 0
          ? prev
          : { pane0Height: 0, rsiTop: null, macdTop: null }
      );
      return;
    }

    if (lastLoadedSymbolRef.current !== asset.symbol) {
      lastIndicatorConfigRef.current = '';
      if (!indicators.showRsi && !indicators.showMacd) {
        setPaneLayout((prev) =>
          prev.rsiTop === null && prev.macdTop === null && prev.pane0Height === 0
            ? prev
            : { pane0Height: 0, rsiTop: null, macdTop: null }
        );
      }
      return;
    }

    const minMove = Number(Math.pow(10, -Math.max(0, Math.min(8, asset.pipDecimals))).toFixed(8));
    const priceFormat = {
      type: 'price' as const,
      precision: asset.pipDecimals,
      minMove,
    };

    const syncLineOverlay = (
      ref: React.MutableRefObject<ISeriesApi<any> | null>,
      enabled: boolean,
      data: { time: number; value: number }[],
      options: {
        color: string;
        lineWidth: number;
        lineStyle?: LineStyle;
      },
      forceFullSet: boolean
    ) => {
      if (!enabled) {
        removeSeriesRef(ref);
        return;
      }
      if (!ref.current) {
        ref.current = chart.addSeries(LineSeries, {
          color: options.color,
          lineWidth: options.lineWidth as any,
          lineStyle: options.lineStyle ?? LineStyle.Solid,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          priceFormat,
        });
        forceFullSet = true;
      } else {
        ref.current.applyOptions({
          color: options.color,
          lineWidth: options.lineWidth as any,
          lineStyle: options.lineStyle ?? LineStyle.Solid,
          priceFormat,
        });
      }

      if (data.length === 0) {
        ref.current.setData([]);
        return;
      }
      try {
        if (forceFullSet) {
          ref.current.setData(data.map((d) => ({ time: d.time as UTCTimestamp, value: d.value })));
        } else {
          const last = data[data.length - 1];
          ref.current.update({ time: last.time as UTCTimestamp, value: last.value });
        }
      } catch {
        try {
          ref.current.setData(data.map((d) => ({ time: d.time as UTCTimestamp, value: d.value })));
        } catch {
          // ignore
        }
      }
    };

    const configSig = `${asset.symbol}|${timeframe}|${chartType}|${indicators.smaPeriod}|${indicators.smaColor}|${indicators.smaWidth}|${indicators.emaPeriod}|${indicators.emaColor}|${indicators.emaWidth}|${indicators.bollingerPeriod}|${indicators.bollingerStd}|${indicators.bollingerColor}|${indicators.rsiPeriod}|${indicators.rsiColor}|${indicators.macdFast}|${indicators.macdSlow}|${indicators.macdSignal}|${indicators.macdColor}|${indicators.macdSignalColor}|${indicators.showSma}|${indicators.showEma}|${indicators.showBollinger}|${indicators.showRsi}|${indicators.showMacd}|${Boolean(indicators.showSupportResistance)}|${Boolean(indicators.showFib)}|${computedIndicators.sma.length}|${computedIndicators.ema.length}|${computedIndicators.bollingerUpper.length}|${computedIndicators.rsi.length}|${computedIndicators.macdLine.length}|${computedIndicators.supportResistance.length}|${computedIndicators.fibonacci.length}`;
    const forceFullSet = lastIndicatorConfigRef.current !== configSig;
    lastIndicatorConfigRef.current = configSig;

    // Main-Pane Overlays
    syncLineOverlay(
      smaSeriesRef,
      indicators.showSma,
      computedIndicators.sma,
      { color: indicators.smaColor || '#2962ff', lineWidth: indicators.smaWidth || 2 },
      forceFullSet
    );
    syncLineOverlay(
      emaSeriesRef,
      indicators.showEma,
      computedIndicators.ema,
      { color: indicators.emaColor || '#ff9800', lineWidth: indicators.emaWidth || 2 },
      forceFullSet
    );
    syncLineOverlay(
      bbUpperSeriesRef,
      indicators.showBollinger,
      computedIndicators.bollingerUpper,
      { color: indicators.bollingerColor || '#00e5ff', lineWidth: 1.5 },
      forceFullSet
    );
    syncLineOverlay(
      bbMiddleSeriesRef,
      indicators.showBollinger,
      computedIndicators.bollingerMiddle,
      {
        color: indicators.bollingerColor || '#00e5ff',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
      },
      forceFullSet
    );
    syncLineOverlay(
      bbLowerSeriesRef,
      indicators.showBollinger,
      computedIndicators.bollingerLower,
      { color: indicators.bollingerColor || '#00e5ff', lineWidth: 1.5 },
      forceFullSet
    );

    // Support & Resistance Price Lines
    for (const line of srPriceLinesRef.current) {
      try {
        mainSeries.removePriceLine(line);
      } catch {
        // ignore
      }
    }
    srPriceLinesRef.current = [];
    if (indicators.showSupportResistance) {
      for (const lvl of computedIndicators.supportResistance) {
        if (!isValidPriceForAsset(asset, lvl.price)) continue;
        try {
          const line = mainSeries.createPriceLine({
            price: lvl.price,
            color: lvl.type === 'resistance' ? 'rgba(246, 70, 93, 0.55)' : 'rgba(30, 203, 123, 0.55)',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: false,
            title: lvl.type === 'resistance' ? 'RES' : 'SUP',
          });
          srPriceLinesRef.current.push(line);
        } catch {
          // ignore
        }
      }
    }

    // Fibonacci Retracement Price Lines
    for (const line of fibPriceLinesRef.current) {
      try {
        mainSeries.removePriceLine(line);
      } catch {
        // ignore
      }
    }
    fibPriceLinesRef.current = [];
    if (indicators.showFib) {
      for (const fib of computedIndicators.fibonacci) {
        if (!isValidPriceForAsset(asset, fib.price)) continue;
        try {
          const isGolden = fib.ratio === 0.618;
          const line = mainSeries.createPriceLine({
            price: fib.price,
            color: isGolden ? 'rgba(245, 158, 11, 0.72)' : 'rgba(148, 163, 184, 0.38)',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: false,
            title: `Fib ${(fib.ratio * 100).toFixed(1)}%`,
          });
          fibPriceLinesRef.current.push(line);
        } catch {
          // ignore
        }
      }
    }

    // RSI Sub-Pane
    if (indicators.showRsi) {
      if (!rsiPaneRef.current) {
        const pane = chart.addPane();
        pane.setHeight(88);
        rsiPaneRef.current = pane;
        const rsiSeries = pane.addSeries(LineSeries, {
          color: indicators.rsiColor || '#00e5ff',
          lineWidth: 1.5 as any,
          priceLineVisible: false,
          lastValueVisible: true,
          crosshairMarkerVisible: true,
          autoscaleInfoProvider: () => ({
            priceRange: { minValue: 0, maxValue: 100 },
          }),
          priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
        });
        rsiSeries.createPriceLine({
          price: 70,
          color: 'rgba(246, 70, 93, 0.42)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: false,
          title: '70',
        });
        rsiSeries.createPriceLine({
          price: 50,
          color: 'rgba(255, 255, 255, 0.14)',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: false,
          title: '',
        });
        rsiSeries.createPriceLine({
          price: 30,
          color: 'rgba(30, 203, 123, 0.42)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: false,
          title: '30',
        });
        rsiSeriesRef.current = rsiSeries;
      } else if (rsiSeriesRef.current) {
        rsiSeriesRef.current.applyOptions({
          color: indicators.rsiColor || '#00e5ff',
        });
      }
      if (rsiSeriesRef.current) {
        const rData = computedIndicators.rsi;
        try {
          if (rData.length === 0) {
            rsiSeriesRef.current.setData([]);
          } else if (forceFullSet) {
            rsiSeriesRef.current.setData(
              rData.map((d) => ({ time: d.time as UTCTimestamp, value: d.value }))
            );
          } else {
            const last = rData[rData.length - 1];
            rsiSeriesRef.current.update({ time: last.time as UTCTimestamp, value: last.value });
          }
        } catch {
          try {
            rsiSeriesRef.current.setData(
              rData.map((d) => ({ time: d.time as UTCTimestamp, value: d.value }))
            );
          } catch {
            // ignore
          }
        }
      }
    } else if (rsiPaneRef.current) {
      try {
        if (rsiSeriesRef.current) chart.removeSeries(rsiSeriesRef.current);
        const idx = rsiPaneRef.current.paneIndex();
        if (idx > 0) chart.removePane(idx);
      } catch {
        // ignore
      }
      rsiPaneRef.current = null;
      rsiSeriesRef.current = null;
    }

    // MACD Sub-Pane
    if (indicators.showMacd) {
      const macdPrecision = Math.min(6, Math.max(4, asset.pipDecimals));
      const macdMinMove = Number(Math.pow(10, -macdPrecision).toFixed(8));
      const macdPriceFormat = {
        type: 'price' as const,
        precision: macdPrecision,
        minMove: macdMinMove,
      };
      if (!macdPaneRef.current) {
        const pane = chart.addPane();
        pane.setHeight(96);
        macdPaneRef.current = pane;
        const histSeries = pane.addSeries(HistogramSeries, {
          base: 0,
          priceLineVisible: false,
          lastValueVisible: false,
          priceFormat: macdPriceFormat,
        });
        const lineSeries = pane.addSeries(LineSeries, {
          color: indicators.macdColor || '#2962ff',
          lineWidth: 1.5 as any,
          priceLineVisible: false,
          lastValueVisible: true,
          priceFormat: macdPriceFormat,
        });
        lineSeries.createPriceLine({
          price: 0,
          color: 'rgba(255, 255, 255, 0.16)',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: false,
          title: '',
        });
        const sigSeries = pane.addSeries(LineSeries, {
          color: indicators.macdSignalColor || '#ff334b',
          lineWidth: 1.5 as any,
          priceLineVisible: false,
          lastValueVisible: false,
          priceFormat: macdPriceFormat,
        });
        macdHistSeriesRef.current = histSeries;
        macdLineSeriesRef.current = lineSeries;
        macdSignalSeriesRef.current = sigSeries;
      } else {
        macdLineSeriesRef.current?.applyOptions({
          color: indicators.macdColor || '#2962ff',
          priceFormat: macdPriceFormat,
        });
        macdSignalSeriesRef.current?.applyOptions({
          color: indicators.macdSignalColor || '#ff334b',
          priceFormat: macdPriceFormat,
        });
        macdHistSeriesRef.current?.applyOptions({ priceFormat: macdPriceFormat });
      }

      try {
        const hData = computedIndicators.macdHistogram;
        const lData = computedIndicators.macdLine;
        const sData = computedIndicators.macdSignal;
        if (forceFullSet) {
          macdHistSeriesRef.current?.setData(
            hData.map((d) => ({ time: d.time as UTCTimestamp, value: d.value, color: d.color }))
          );
          macdLineSeriesRef.current?.setData(
            lData.map((d) => ({ time: d.time as UTCTimestamp, value: d.value }))
          );
          macdSignalSeriesRef.current?.setData(
            sData.map((d) => ({ time: d.time as UTCTimestamp, value: d.value }))
          );
        } else {
          if (hData.length > 0) {
            const lh = hData[hData.length - 1];
            macdHistSeriesRef.current?.update({
              time: lh.time as UTCTimestamp,
              value: lh.value,
              color: lh.color,
            });
          }
          if (lData.length > 0) {
            const ll = lData[lData.length - 1];
            macdLineSeriesRef.current?.update({ time: ll.time as UTCTimestamp, value: ll.value });
          }
          if (sData.length > 0) {
            const ls = sData[sData.length - 1];
            macdSignalSeriesRef.current?.update({ time: ls.time as UTCTimestamp, value: ls.value });
          }
        }
      } catch {
        try {
          macdHistSeriesRef.current?.setData(
            computedIndicators.macdHistogram.map((d) => ({
              time: d.time as UTCTimestamp,
              value: d.value,
              color: d.color,
            }))
          );
          macdLineSeriesRef.current?.setData(
            computedIndicators.macdLine.map((d) => ({ time: d.time as UTCTimestamp, value: d.value }))
          );
          macdSignalSeriesRef.current?.setData(
            computedIndicators.macdSignal.map((d) => ({
              time: d.time as UTCTimestamp,
              value: d.value,
            }))
          );
        } catch {
          // ignore
        }
      }
    } else if (macdPaneRef.current) {
      try {
        if (macdHistSeriesRef.current) chart.removeSeries(macdHistSeriesRef.current);
        if (macdLineSeriesRef.current) chart.removeSeries(macdLineSeriesRef.current);
        if (macdSignalSeriesRef.current) chart.removeSeries(macdSignalSeriesRef.current);
        const idx = macdPaneRef.current.paneIndex();
        if (idx > 0) chart.removePane(idx);
      } catch {
        // ignore
      }
      macdPaneRef.current = null;
      macdHistSeriesRef.current = null;
      macdLineSeriesRef.current = null;
      macdSignalSeriesRef.current = null;
    }

    // Measure sub-pane vertical offsets & Pane 0 height on next frame so badges & drawings align pixel-perfectly
    const rafId = requestAnimationFrame(() => {
      if (!chartRef.current) return;
      try {
        const panes = chartRef.current.panes();
        let topAcc = 0;
        let p0H = containerSize.height;
        let rsiTop: number | null = null;
        let macdTop: number | null = null;
        const rsiIdx = rsiPaneRef.current ? rsiPaneRef.current.paneIndex() : -1;
        const macdIdx = macdPaneRef.current ? macdPaneRef.current.paneIndex() : -1;

        for (let i = 0; i < panes.length; i++) {
          const ph = panes[i].getHeight();
          if (i === 0) p0H = ph;
          if (i === rsiIdx) rsiTop = topAcc;
          if (i === macdIdx) macdTop = topAcc;
          topAcc += ph;
        }
        setPaneLayout((prev) =>
          prev.pane0Height === p0H && prev.rsiTop === rsiTop && prev.macdTop === macdTop
            ? prev
            : { pane0Height: p0H, rsiTop, macdTop }
        );
      } catch {
        // ignore
      }
      updateCoordinatesRef.current(true);
      redrawDrawingsRef.current();
    });
    return () => cancelAnimationFrame(rafId);
  }, [asset, timeframe, chartType, indicators, computedIndicators, containerSize.height]);

  // 3. Native Canvas Trade Execution Lines (series.createPriceLine)
  useEffect(() => {
    const series = seriesRef.current;
    if (!series || lastLoadedSymbolRef.current !== asset.symbol) return;

    const currentLines = priceLinesRef.current;
    const activeIds = new Set(assetActiveTrades.map((t) => t.id));

    for (const [id, line] of currentLines.entries()) {
      if (!activeIds.has(id)) {
        try {
          series.removePriceLine(line);
        } catch {
          // ignore
        }
        currentLines.delete(id);
      }
    }

    for (const t of assetActiveTrades) {
      let line = currentLines.get(t.id);
      const strikePriceNum = Number(t.strikePrice) || 0;

      if (!isValidPriceForAsset(asset, strikePriceNum)) continue;

      // Invisible autoscale anchor so Lightweight Charts preserves vertical framing
      // while our sleek custom dashed entry line and compact right-axis pill render cleanly.
      if (!line) {
        line = series.createPriceLine({
          price: strikePriceNum,
          color: 'rgba(0, 0, 0, 0)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: false,
          title: '',
        });
        currentLines.set(t.id, line);
      } else {
        line.applyOptions({
          price: strikePriceNum,
          color: 'rgba(0, 0, 0, 0)',
          axisLabelVisible: false,
          title: '',
        });
      }
    }
    updateCoordinates(true);
    const rafId = requestAnimationFrame(() => {
      updateCoordinatesRef.current(true);
    });
    return () => cancelAnimationFrame(rafId);
  }, [asset, assetActiveTrades, updateCoordinates]);

  const handleGoToLive = useCallback(() => {
    if (chartRef.current) {
      const isCompact = (containerRef.current?.clientWidth || containerSize.width) < 640;
      chartRef.current.priceScale('right').applyOptions({
        autoScale: true,
        scaleMargins: { top: 0.12, bottom: 0.21 },
      });
      chartRef.current.timeScale().applyOptions({
        barSpacing: isCompact ? 8 : 10,
        rightOffset: isCompact ? 10 : 22,
      });
      chartRef.current.timeScale().resetTimeScale();
      chartRef.current.timeScale().scrollToRealTime();
      setIsScrolledFromLive(false);
      requestAnimationFrame(() => {
        if (chartRef.current) {
          chartRef.current.timeScale().scrollToRealTime();
          updateCoordinatesRef.current(true);
          redrawDrawingsRef.current();
          pumpLiveSyncRef.current(240);
          setIsScrolledFromLive(false);
        }
      });
    }
    onResetView?.();
  }, [containerSize.width, onResetView]);

  const handleInternalZoomOut = useCallback(() => {
    if (onZoomOut) {
      onZoomOut();
      return;
    }
    if (chartRef.current) {
      const currentSpacing = Number(chartRef.current.timeScale().options().barSpacing) || 10;
      chartRef.current.timeScale().applyOptions({
        barSpacing: Math.max(1.5, Number((currentSpacing * 0.82).toFixed(2))),
      });
      overlayMetricsCacheRef.current.dirty = true;
      updateCoordinatesRef.current(true);
      pumpLiveSyncRef.current(240);
    }
  }, [onZoomOut]);

  const handleInternalZoomIn = useCallback(() => {
    if (onZoomIn) {
      onZoomIn();
      return;
    }
    if (chartRef.current) {
      const currentSpacing = Number(chartRef.current.timeScale().options().barSpacing) || 10;
      chartRef.current.timeScale().applyOptions({
        barSpacing: Math.min(46, Number((currentSpacing * 1.22).toFixed(2))),
      });
      overlayMetricsCacheRef.current.dirty = true;
      updateCoordinatesRef.current(true);
      pumpLiveSyncRef.current(240);
    }
  }, [onZoomIn]);

  const isDataValidAndReady =
    candles && candles.length > 0 && validateCandlesForAsset(asset, candles);

  const hasSubPane = Boolean(indicators.showRsi || indicators.showMacd);
  const effectivePane0H =
    hasSubPane && paneLayout.pane0Height > 40
      ? paneLayout.pane0Height
      : Math.max(120, containerSize.height - 28);
  const plotRightEdge = Math.max(160, containerSize.width - rightScaleWidth);

  latestLiveStateRef.current = {
    asset,
    chartType,
    currentPrice,
    timeframe,
    tradeDurationSeconds,
    clockExpiryLabel: clockExpiryLabel ?? null,
    containerSize,
    pane0Height: effectivePane0H,
    candlesLength: candles?.length || 0,
    hasValidCandles: Boolean(isDataValidAndReady),
    lastCandleClose: candles?.length > 0 ? candles[candles.length - 1].close : asset.basePrice,
  };

  // Subscribe directly to the shared market feed inside refs ONLY (zero React re-renders per tick)
  // so mobile animates both the active candle and price line smoothly at 60fps from one displayPrice.
  useEffect(() => {
    const activeSymNormalized = normalizeAssetSymbol(asset.symbol);
    const tfSecNow = parseTimeframeSeconds(timeframe);

    const unsub = liveMarketFeed.addTickListener((tick) => {
      if (!isPageVisible()) return;
      if (normalizeAssetSymbol(tick.symbol) !== activeSymNormalized) return;
      const state = latestLiveStateRef.current;
      if (lastLoadedSymbolRef.current !== state.asset.symbol) return;
      if (!isValidPriceForAsset(state.asset, tick.price)) return;

      const nowMs = getSynchronizedNowMs();
      const rawTs = tick.serverTime ?? tick.timestamp;
      const effectiveTs =
        typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs > 0 ? rawTs : nowMs;
      if (lastDirectTickTsRef.current > 0 && effectiveTs < lastDirectTickTsRef.current) {
        return;
      }
      lastDirectTickTsRef.current = Math.max(lastDirectTickTsRef.current, effectiveTs);
      lastAuthoritativeTickMsRef.current = Date.now();

      const rawDecimals = state.asset?.pipDecimals ?? 5;
      const decimals = Math.max(0, Math.min(8, Math.floor(rawDecimals)));
      const roundedPrice = Number(tick.price.toFixed(decimals));
      targetPriceRef.current = roundedPrice;

      const currentTarget = targetBarRef.current;
      if (currentTarget) {
        const tickBucketSec = Math.floor(Math.floor(effectiveTs / 1000) / tfSecNow) * tfSecNow;
        if (currentTarget.time === tickBucketSec) {
          targetBarRef.current = {
            time: currentTarget.time,
            open: currentTarget.open,
            high: Math.max(currentTarget.open, currentTarget.high, roundedPrice),
            low: Math.min(currentTarget.open, currentTarget.low, roundedPrice),
            close: roundedPrice,
          };
        }
        startLiveCandleAnimationRef.current();
      }
    });

    return () => {
      unsub();
    };
  }, [asset.symbol, timeframe]);

  // Drive unified live displayPrice + active candle interpolation whenever authoritative price ticks
  useEffect(() => {
    if (!isDataValidAndReady || lastLoadedSymbolRef.current !== asset.symbol) return;
    const validPrice = isValidPriceForAsset(asset, Number(currentPrice))
      ? Number(currentPrice)
      : candles[candles.length - 1]?.close;
    if (typeof validPrice === 'number' && Number.isFinite(validPrice)) {
      const hasFreshDirectTick =
        targetPriceRef.current !== null && Date.now() - lastAuthoritativeTickMsRef.current < 1500;
      if (!hasFreshDirectTick) {
        targetPriceRef.current = validPrice;
      }
      if (targetBarRef.current) {
        startLiveCandleAnimationRef.current();
      } else {
        interpolatedPriceRef.current = validPrice;
        syncLiveOverlayDOMRef.current(validPrice);
      }
    }
  }, [currentPrice, asset, isDataValidAndReady, candles]);

  // Keep live DOM overlays synchronized immediately on structural layout / mode changes
  useEffect(() => {
    overlayMetricsCacheRef.current.dirty = true;
    syncLiveOverlayDOM();
  }, [
    syncLiveOverlayDOM,
    timeframe,
    chartType,
    asset,
    tradeDurationSeconds,
    paneLayout,
    containerSize,
    isDataValidAndReady,
  ]);

  const tfSec = parseTimeframeSeconds(timeframe);

  const lastBarEpochMs =
    candles.length > 0
      ? Number(candles[candles.length - 1].time) < 1e11
        ? Number(candles[candles.length - 1].time) * 1000
        : Number(candles[candles.length - 1].time)
      : 0;
  const activeCandleIntervalSec =
    candles.length >= 2
      ? Math.round(
          ((Number(candles[candles.length - 1].time) > 1e11
            ? Number(candles[candles.length - 1].time) / 1000
            : Number(candles[candles.length - 1].time)) -
            (Number(candles[candles.length - 2].time) > 1e11
              ? Number(candles[candles.length - 2].time) / 1000
              : Number(candles[candles.length - 2].time)))
        )
      : tfSec;

  // Clear any in-progress draft when asset changes or tool resets to Pointer mode
  useEffect(() => {
    if (activeDrawingTool === 'none' && draftDrawingRef.current) {
      draftDrawingRef.current = null;
      setDraftDrawing(null);
    }
  }, [activeDrawingTool, asset.symbol]);

  const getWorldMapper = useCallback((): WorldCoordMapper | null => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const barTimesSec = barTimesSecRef.current;
    if (!chart || !series || barTimesSec.length === 0) return null;
    const timeScale = chart.timeScale();
    const curTfSec = parseTimeframeSeconds(timeframe);
    return {
      barTimesSec,
      tfSec: curTfSec,
      logicalToX: (logical) => {
        try {
          if (!Number.isFinite(logical)) return null;
          const i0 = Math.floor(logical);
          const frac = logical - i0;
          const x0 = timeScale.logicalToCoordinate(i0 as Logical);
          if (typeof x0 !== 'number' || !Number.isFinite(x0)) return null;
          if (Math.abs(frac) < 1e-6) return x0;
          const x1 = timeScale.logicalToCoordinate((i0 + 1) as Logical);
          if (typeof x1 !== 'number' || !Number.isFinite(x1)) return x0;
          return x0 + frac * (x1 - x0);
        } catch {
          return null;
        }
      },
      xToLogical: (x) => {
        try {
          if (!Number.isFinite(x)) return null;
          const l = timeScale.coordinateToLogical(x);
          if (typeof l !== 'number' || !Number.isFinite(l)) return null;
          const xL = timeScale.logicalToCoordinate(l as Logical);
          const xNext = timeScale.logicalToCoordinate((l + 1) as Logical);
          if (
            typeof xL === 'number' &&
            typeof xNext === 'number' &&
            Number.isFinite(xL) &&
            Number.isFinite(xNext)
          ) {
            const step = xNext - xL;
            if (Math.abs(step) > 1e-3) {
              return l + (x - xL) / step;
            }
          }
          return l;
        } catch {
          return null;
        }
      },
      priceToY: (price) => {
        try {
          const y = series.priceToCoordinate(price);
          return typeof y === 'number' && Number.isFinite(y) ? y : null;
        } catch {
          return null;
        }
      },
      yToPrice: (y) => {
        try {
          const p = series.coordinateToPrice(y);
          return typeof p === 'number' && Number.isFinite(p) ? p : null;
        } catch {
          return null;
        }
      },
    };
  }, [timeframe]);

  // 4. World-Locked Interactive Drawing Canvas Overlay Render (updates on pan, zoom, resize, timeframe, indicators)
  const redrawDrawings = useCallback(() => {
    const canvas = drawingCanvasRef.current;
    if (!canvas) return;
    const items = draftDrawingRef.current ? [...drawings, draftDrawingRef.current] : drawings;
    if (items.length === 0) {
      if (drawingCanvasHasContentRef.current) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
        drawingCanvasHasContentRef.current = false;
      }
      if (canvas.dataset.projectedDrawings !== '[]') {
        canvas.dataset.projectedDrawings = '[]';
      }
      return;
    }

    const w = safeCanvasDimension(containerSize.width, 1);
    const h = safeCanvasDimension(containerSize.height, 1);
    const dpr = resolveMobileChartDpr(
      typeof window !== 'undefined' ? window.devicePixelRatio : 1,
      typeof window !== 'undefined' ? window.innerWidth : 1440,
      getDevicePerformanceProfile().isLowEnd
    );
    const pixelW = safeCanvasDimension(w * dpr, 1);
    const pixelH = safeCanvasDimension(h * dpr, 1);
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, w, h);
    drawingCanvasHasContentRef.current = true;

    let pane0H = Math.max(120, h - 28);
    if (chartRef.current) {
      try {
        const ps = chartRef.current.paneSize(0);
        if (ps && ps.height > 40) {
          pane0H = ps.height;
        }
      } catch {
        // ignore
      }
    }

    let maxPrice = asset.basePrice * 1.01;
    let minPrice = asset.basePrice * 0.99;
    const series = seriesRef.current;
    if (series) {
      const topP = series.coordinateToPrice(10);
      const botP = series.coordinateToPrice(Math.max(40, pane0H - 10));
      if (
        typeof topP === 'number' &&
        typeof botP === 'number' &&
        Number.isFinite(topP) &&
        Number.isFinite(botP) &&
        topP > botP
      ) {
        maxPrice = topP;
        minPrice = botP;
      }
    } else if (candles.length > 0) {
      const slice = candles.slice(-60);
      maxPrice = Math.max(...slice.map((c) => c.high));
      minPrice = Math.min(...slice.map((c) => c.low));
    }

    const mapper = getWorldMapper();
    const projectedSummary: Array<{
      id: string;
      type: string;
      startX: number;
      startY: number;
      endX: number;
      endY: number;
      startPrice?: number;
      startTimeMs?: number;
    }> = [];

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, pane0H);
    ctx.clip();

    for (const d of items) {
      const projected = mapper ? projectDrawingToScreen(d, mapper) : d;
      projectedSummary.push({
        id: projected.id,
        type: projected.type,
        startX: Math.round(projected.startX * 10) / 10,
        startY: Math.round(projected.startY * 10) / 10,
        endX: Math.round(projected.endX * 10) / 10,
        endY: Math.round(projected.endY * 10) / 10,
        startPrice: projected.startPrice,
        startTimeMs: projected.startTimeMs,
      });
      renderDrawingOnCanvas(
        ctx,
        projected,
        w,
        pane0H,
        pane0H,
        minPrice,
        maxPrice,
        asset.pipDecimals,
        d.id === selectedDrawingId
      );
    }

    ctx.restore();
    canvas.dataset.projectedDrawings = JSON.stringify(projectedSummary);
  }, [drawings, selectedDrawingId, containerSize, asset, candles, getWorldMapper]);

  redrawDrawingsRef.current = redrawDrawings;

  useEffect(() => {
    redrawDrawings();
  }, [redrawDrawings, draftDrawing, currentPrice, timeframe, chartType, indicators, paneLayout]);

  const getOverlayCoords = useCallback((clientX: number, clientY: number) => {
    const el = containerRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    let maxY = rect.height;
    if (chartRef.current) {
      try {
        const ps = chartRef.current.paneSize(0);
        if (ps && ps.height > 40) maxY = ps.height;
      } catch {
        // ignore
      }
    }
    return {
      x: Math.max(0, Math.min(rect.width, clientX - rect.left)),
      y: Math.max(0, Math.min(maxY, clientY - rect.top)),
    };
  }, []);

  const handleOverlayDrawStart = useCallback(
    (clientX: number, clientY: number) => {
      if (activeDrawingTool === 'none') return;
      const coords = getOverlayCoords(clientX, clientY);
      const created = createInitialDrawing(
        activeDrawingTool,
        coords.x,
        coords.y,
        drawingColor,
        drawingWidth,
        drawingLineStyle
      );
      const mapper = getWorldMapper();
      const anchored = mapper ? anchorDrawingToWorld(created, mapper) : created;
      draftDrawingRef.current = anchored;
      setDraftDrawing(anchored);
      onSelectDrawing?.(null);
    },
    [
      activeDrawingTool,
      drawingColor,
      drawingWidth,
      drawingLineStyle,
      getOverlayCoords,
      getWorldMapper,
      onSelectDrawing,
    ]
  );

  const handleOverlayDrawMove = useCallback(
    (clientX: number, clientY: number) => {
      const currentDraft = draftDrawingRef.current;
      if (!currentDraft) return;
      const coords = getOverlayCoords(clientX, clientY);
      const mapper = getWorldMapper();
      const screenBase = mapper ? projectDrawingToScreen(currentDraft, mapper) : currentDraft;
      const updated = updateDrawingOnDrag(screenBase, coords.x, coords.y);
      const anchored = mapper ? anchorDrawingToWorld(updated, mapper) : updated;
      draftDrawingRef.current = anchored;
      setDraftDrawing(anchored);
    },
    [getOverlayCoords, getWorldMapper]
  );

  const handleOverlayDrawEnd = useCallback(() => {
    const currentDraft = draftDrawingRef.current;
    if (!currentDraft) return;
    const mapper = getWorldMapper();
    const screenDraft = mapper ? projectDrawingToScreen(currentDraft, mapper) : currentDraft;
    const finalizedScreen = finalizeDrawingObject(screenDraft);
    const finalizedWorld = mapper ? anchorDrawingToWorld(finalizedScreen, mapper) : finalizedScreen;
    draftDrawingRef.current = null;
    setDraftDrawing(null);
    onAddDrawing?.(finalizedWorld);
    onCompleteDrawingTool?.();
  }, [getWorldMapper, onAddDrawing, onCompleteDrawingTool]);

  const handleContainerPointerDownCapture = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      pumpLiveSyncRef.current(280);
      if (activeDrawingTool !== 'none') return;
      if (drawings.length === 0) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest('button, [role="button"], input, select')) return;

      const coords = getOverlayCoords(e.clientX, e.clientY);
      const mapper = getWorldMapper();
      const projectedDrawings = mapper
        ? drawings.map((d) => projectDrawingToScreen(d, mapper))
        : drawings;

      const selected = projectedDrawings.find((d) => d.id === selectedDrawingId) || null;
      if (selected) {
        const hitHandle = findHitDrawingHandle(coords.x, coords.y, selected, 12);
        if (hitHandle) {
          e.stopPropagation();
          drawingDragRef.current = {
            id: selected.id,
            mode: hitHandle,
            lastX: coords.x,
            lastY: coords.y,
          };
          return;
        }
      }

      const hit = findHitDrawing(
        coords.x,
        coords.y,
        projectedDrawings,
        containerSize.width,
        containerSize.height,
        10
      );
      if (hit) {
        e.stopPropagation();
        onSelectDrawing?.(hit.id);
        drawingDragRef.current = {
          id: hit.id,
          mode: 'move',
          lastX: coords.x,
          lastY: coords.y,
        };
      } else if (selectedDrawingId) {
        onSelectDrawing?.(null);
      }
    },
    [
      activeDrawingTool,
      drawings,
      selectedDrawingId,
      containerSize,
      getOverlayCoords,
      getWorldMapper,
      onSelectDrawing,
    ]
  );

  const handleContainerPointerMoveCapture = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const drag = drawingDragRef.current;
      if (!drag) {
        // Keep live price overlay, drawings & axis aligned on every drag/price-axis scale frame
        if (e.buttons > 0) {
          pumpLiveSyncRef.current(260);
        }
        return;
      }
      e.stopPropagation();
      const coords = getOverlayCoords(e.clientX, e.clientY);
      const target = drawings.find((d) => d.id === drag.id);
      if (!target) return;
      const mapper = getWorldMapper();
      const screenTarget = mapper ? projectDrawingToScreen(target, mapper) : target;
      const dx = coords.x - drag.lastX;
      const dy = coords.y - drag.lastY;
      drawingDragRef.current = { ...drag, lastX: coords.x, lastY: coords.y };
      const updatedScreen =
        drag.mode === 'move'
          ? translateDrawing(screenTarget, dx, dy)
          : updateDrawingHandle(screenTarget, drag.mode, coords.x, coords.y);
      const anchored = mapper ? anchorDrawingToWorld(updatedScreen, mapper) : updatedScreen;
      onUpdateDrawing?.(anchored);
    },
    [drawings, getOverlayCoords, getWorldMapper, onUpdateDrawing]
  );

  const handleContainerPointerUpCapture = useCallback(() => {
    if (drawingDragRef.current) {
      drawingDragRef.current = null;
    }
    pumpLiveSyncRef.current(520);
  }, []);

  const activeIndicatorBadges = useMemo(() => {
    const items: {
      id: string;
      toggleKey: IndicatorToggleKey;
      label: string;
      value?: string;
      color: string;
    }[] = [];
    if (indicators.showSma) {
      items.push({
        id: 'sma',
        toggleKey: 'showSma',
        label: `SMA(${indicators.smaPeriod})`,
        value:
          typeof computedIndicators.lastSma === 'number' && Number.isFinite(computedIndicators.lastSma)
            ? safeFormatFixed(computedIndicators.lastSma, asset?.pipDecimals ?? 5)
            : undefined,
        color: indicators.smaColor || '#2962ff',
      });
    }
    if (indicators.showEma) {
      items.push({
        id: 'ema',
        toggleKey: 'showEma',
        label: `EMA(${indicators.emaPeriod})`,
        value:
          typeof computedIndicators.lastEma === 'number' && Number.isFinite(computedIndicators.lastEma)
            ? safeFormatFixed(computedIndicators.lastEma, asset?.pipDecimals ?? 5)
            : undefined,
        color: indicators.emaColor || '#ff9800',
      });
    }
    if (indicators.showBollinger) {
      items.push({
        id: 'bb',
        toggleKey: 'showBollinger',
        label: `BB(${indicators.bollingerPeriod},${indicators.bollingerStd})`,
        color: indicators.bollingerColor || '#00e5ff',
      });
    }
    if (indicators.showSupportResistance) {
      items.push({
        id: 'sr',
        toggleKey: 'showSupportResistance',
        label: 'S/R',
        color: '#1ECB7B',
      });
    }
    if (indicators.showFib) {
      items.push({
        id: 'fib',
        toggleKey: 'showFib',
        label: 'Fib',
        color: '#f59e0b',
      });
    }
    return items;
  }, [indicators, computedIndicators, asset.pipDecimals]);

  return (
    <div
      ref={containerRef}
      data-testid="lightweight-chart-root"
      data-timeframe={timeframe}
      data-bar-interval-sec={activeCandleIntervalSec}
      data-last-bar-time={lastBarEpochMs}
      data-last-bar-close={candles.length > 0 ? candles[candles.length - 1].close : ''}
      data-active-indicators={activeIndicatorBadges
        .map((b) => b.id)
        .concat(indicators.showRsi ? ['rsi'] : [])
        .concat(indicators.showMacd ? ['macd'] : [])
        .join(',')}
      onMouseDownCapture={handleContainerPointerDownCapture}
      onMouseMoveCapture={handleContainerPointerMoveCapture}
      onMouseUpCapture={handleContainerPointerUpCapture}
      onMouseLeave={handleContainerPointerUpCapture}
      onDoubleClickCapture={() => pumpLiveSyncRef.current(320)}
      onWheel={() => {
        pumpLiveSyncRef.current(360);
      }}
      className="relative w-full h-full overflow-hidden select-none tradingview-chart-container tv-chart-container chart-container hw-accelerate gpu-accelerated bg-[#090b0f] [&>.tv-lightweight-charts]:relative [&>.tv-lightweight-charts]:z-[2]"
      style={{
        touchAction: 'pan-x pan-y',
        contain: 'layout style paint',
      }}
    >
      {/* Interactive World-Locked Chart Drawing Overlay Canvas */}
      <canvas
        ref={drawingCanvasRef}
        data-testid="chart-drawing-overlay"
        data-drawings-count={drawings.length}
        data-draft-active={draftDrawing ? '1' : '0'}
        onMouseDown={(e) => {
          if (activeDrawingTool === 'none') return;
          e.stopPropagation();
          handleOverlayDrawStart(e.clientX, e.clientY);
        }}
        onMouseMove={(e) => {
          if (activeDrawingTool === 'none' || !draftDrawingRef.current) return;
          e.stopPropagation();
          handleOverlayDrawMove(e.clientX, e.clientY);
        }}
        onMouseUp={(e) => {
          if (!draftDrawingRef.current) return;
          e.stopPropagation();
          handleOverlayDrawEnd();
        }}
        onMouseLeave={() => {
          if (draftDrawingRef.current) handleOverlayDrawEnd();
        }}
        onTouchStart={(e) => {
          if (activeDrawingTool === 'none' || e.touches.length !== 1) return;
          e.stopPropagation();
          handleOverlayDrawStart(e.touches[0].clientX, e.touches[0].clientY);
        }}
        onTouchMove={(e) => {
          if (activeDrawingTool === 'none' || !draftDrawingRef.current || e.touches.length !== 1) return;
          e.stopPropagation();
          handleOverlayDrawMove(e.touches[0].clientX, e.touches[0].clientY);
        }}
        onTouchEnd={() => {
          if (draftDrawingRef.current) handleOverlayDrawEnd();
        }}
        className={`absolute inset-0 z-[18] w-full h-full ${
          activeDrawingTool !== 'none'
            ? 'pointer-events-auto cursor-crosshair'
            : 'pointer-events-none'
        }`}
      />

      {/* Compact Matte-Dark Active Indicator Strip & Sub-Pane Readout Badges */}
      {isDataValidAndReady && activeIndicatorBadges.length > 0 && (
        <div
          data-testid="chart-active-indicators-strip"
          className="select-none absolute top-[42px] left-2 md:top-[44px] md:left-3 z-[19] hidden sm:flex flex-wrap items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#090b0f]/88 border border-white/10 font-mono text-[9.5px] text-[#CBD5E1] tabular-nums"
        >
          {activeIndicatorBadges.map((b) => (
            <span key={b.id} className="inline-flex items-center gap-1">
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: b.color }}
              />
              <span className="text-[#9BA3AF]">{b.label}</span>
              {b.value && <span className="text-white font-semibold">{b.value}</span>}
              {onRemoveIndicator && (
                <button
                  type="button"
                  data-testid={`remove-indicator-badge-${b.id}`}
                  aria-label={`Remove ${b.label}`}
                  title={`Remove ${b.label} across all assets`}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveIndicator(b.toggleKey);
                  }}
                  className="ml-0.5 inline-flex items-center justify-center w-3.5 h-3.5 rounded text-[#8B94A3] hover:text-white hover:bg-white/10 transition-colors cursor-pointer leading-none"
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {isDataValidAndReady && indicators.showRsi && paneLayout.rsiTop !== null && (
        <div
          data-testid="rsi-subpane-badge"
          style={{ top: `${paneLayout.rsiTop + 6}px` }}
          className="select-none absolute left-[52px] z-[19] inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#090b0f]/88 border border-white/10 font-mono text-[10px] text-[#E5E7EB] tabular-nums"
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: indicators.rsiColor || '#00e5ff' }}
          />
          <span className="text-[#8B94A3]">RSI({indicators.rsiPeriod})</span>
          <span className="font-semibold text-white">
            {typeof computedIndicators.lastRsi === 'number' && Number.isFinite(computedIndicators.lastRsi)
              ? safeFormatFixed(computedIndicators.lastRsi, 1, '--')
              : '--'}
          </span>
          {onRemoveIndicator && (
            <button
              type="button"
              data-testid="remove-indicator-badge-rsi"
              aria-label={`Remove RSI(${indicators.rsiPeriod})`}
              title="Remove RSI across all assets"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onRemoveIndicator('showRsi');
              }}
              className="ml-0.5 inline-flex items-center justify-center w-3.5 h-3.5 rounded text-[#8B94A3] hover:text-white hover:bg-white/10 transition-colors cursor-pointer leading-none"
            >
              ×
            </button>
          )}
        </div>
      )}

      {isDataValidAndReady && indicators.showMacd && paneLayout.macdTop !== null && (
        <div
          data-testid="macd-subpane-badge"
          style={{ top: `${paneLayout.macdTop + 6}px` }}
          className="select-none absolute left-[52px] z-[19] inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#090b0f]/88 border border-white/10 font-mono text-[10px] text-[#E5E7EB] tabular-nums"
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: indicators.macdColor || '#2962ff' }}
          />
          <span className="text-[#8B94A3]">
            MACD({indicators.macdFast},{indicators.macdSlow},{indicators.macdSignal})
          </span>
          {typeof computedIndicators.lastMacd === 'number' && Number.isFinite(computedIndicators.lastMacd) && (
            <span className="font-semibold text-white">
              {safeFormatFixed(
                computedIndicators.lastMacd,
                Math.min(5, Math.max(2, asset?.pipDecimals ?? 5)),
                '--'
              )}
            </span>
          )}
          {onRemoveIndicator && (
            <button
              type="button"
              data-testid="remove-indicator-badge-macd"
              aria-label={`Remove MACD(${indicators.macdFast},${indicators.macdSlow},${indicators.macdSignal})`}
              title="Remove MACD across all assets"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onRemoveIndicator('showMacd');
              }}
              className="ml-0.5 inline-flex items-center justify-center w-3.5 h-3.5 rounded text-[#8B94A3] hover:text-white hover:bg-white/10 transition-colors cursor-pointer leading-none"
            >
              ×
            </button>
          )}
        </div>
      )}
      {/* Matte-obsidian atmospheric backdrop & subtle monochrome alpine terrain along the bottom edge */}
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-0 z-0 overflow-hidden"
      >
        {/* Deep obsidian sky blending smoothly into subtle warm-slate horizon haze on desktop, pure matte #090b0f on mobile */}
        <div
          className="hidden md:block absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, #060709 0%, #090B0E 38%, #13151A 60%, rgba(92, 90, 85, 0.34) 78%, rgba(118, 115, 108, 0.28) 87%, #080A0D 100%)',
          }}
        />

        {/* Refined monochrome jagged alpine ridge silhouette anchored cleanly to the bottom edge (desktop accent) */}
        <svg
          viewBox="0 0 1440 280"
          preserveAspectRatio="none"
          className="hidden md:block absolute bottom-0 inset-x-0 w-full h-[25%] max-h-[195px] min-h-[76px] opacity-[0.62]"
        >
          <defs>
            <linearGradient id="bft-alpine-far" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#464A52" stopOpacity="0.48" />
              <stop offset="100%" stopColor="#0E1014" stopOpacity="0.92" />
            </linearGradient>
            <linearGradient id="bft-alpine-mid-lit" x1="0.15" y1="0" x2="0.85" y2="1">
              <stop offset="0%" stopColor="#A6ABB4" stopOpacity="0.34" />
              <stop offset="48%" stopColor="#3B3F46" stopOpacity="0.62" />
              <stop offset="100%" stopColor="#0B0D10" stopOpacity="0.95" />
            </linearGradient>
            <linearGradient id="bft-alpine-dark" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#23262B" stopOpacity="0.9" />
              <stop offset="100%" stopColor="#060709" stopOpacity="0.98" />
            </linearGradient>
            <linearGradient id="bft-alpine-snow" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#D7DBE0" stopOpacity="0.38" />
              <stop offset="50%" stopColor="#6D737C" stopOpacity="0.2" />
              <stop offset="100%" stopColor="#121418" stopOpacity="0.06" />
            </linearGradient>
          </defs>

          {/* Far atmospheric mountain skyline with organic craggy profile */}
          <path
            d="M0 280 L0 198 L36 184 L68 190 L108 166 L142 174 L182 152 L214 162 L254 134 L288 148 L328 136 L364 152 L408 118 L442 132 L478 124 L518 148 L560 132 L602 146 L646 130 L692 156 L738 134 L782 108 L818 122 L858 112 L904 136 L952 98 L992 84 L1036 112 L1078 104 L1122 138 L1168 120 L1212 134 L1258 150 L1306 128 L1352 142 L1398 134 L1440 156 L1440 280 Z"
            fill="url(#bft-alpine-far)"
          />

          {/* Main rocky alpine mass */}
          <path
            d="M0 280 L0 212 L42 194 L76 182 L114 196 L152 184 L196 156 L236 132 L268 148 L302 162 L346 138 L384 114 L406 104 L438 124 L476 144 L514 134 L552 124 L594 146 L638 166 L682 142 L726 112 L762 128 L804 148 L848 126 L898 92 L948 64 L982 88 L1022 114 L1056 132 L1094 122 L1132 114 L1174 138 L1218 154 L1264 140 L1308 126 L1348 144 L1392 156 L1440 144 L1440 280 Z"
            fill="url(#bft-alpine-dark)"
          />

          {/* Subtle granite light-catching ridges */}
          <path
            d="M236 132 L262 154 L276 184 L234 198 L196 176 L218 154 Z"
            fill="url(#bft-alpine-mid-lit)"
          />
          <path
            d="M406 104 L438 134 L468 172 L488 214 L434 194 L404 162 L386 142 Z"
            fill="url(#bft-alpine-mid-lit)"
          />
          <path
            d="M476 144 L522 178 L566 232 L512 216 L468 172 Z"
            fill="url(#bft-alpine-snow)"
          />
          <path
            d="M726 112 L762 144 L796 184 L824 222 L762 198 L724 166 L706 148 Z"
            fill="url(#bft-alpine-mid-lit)"
          />
          <path
            d="M948 64 L992 104 L1038 156 L1088 214 L1018 192 L978 148 L956 112 Z"
            fill="url(#bft-alpine-snow)"
          />
          <path
            d="M948 64 L922 108 L884 152 L854 184 L916 170 L956 112 Z"
            fill="url(#bft-alpine-mid-lit)"
          />
          <path
            d="M1132 114 L1178 152 L1234 222 L1164 198 L1116 158 Z"
            fill="url(#bft-alpine-snow)"
          />
          <path
            d="M1308 126 L1352 162 L1398 218 L1342 196 L1292 162 Z"
            fill="url(#bft-alpine-mid-lit)"
          />

          {/* Foreground craggy shadow band grounding cleanly into bottom time axis */}
          <path
            d="M0 280 L0 236 L58 218 L112 206 L168 222 L222 232 L286 208 L348 190 L408 214 L468 228 L534 208 L598 198 L658 220 L718 236 L788 202 L860 178 L924 208 L992 228 L1062 204 L1132 194 L1198 216 L1264 232 L1322 214 L1378 206 L1440 222 L1440 280 Z"
            fill="#080A0D"
            fillOpacity="0.86"
          />
        </svg>

        {/* Subtle right-axis and bottom-axis dark scrim so price/time labels stay razor-legible */}
        <div
          className="absolute inset-y-0 right-0 w-[84px]"
          style={{
            background:
              'linear-gradient(90deg, rgba(6, 7, 9, 0) 0%, rgba(6, 7, 9, 0.72) 45%, rgba(6, 7, 9, 0.92) 100%)',
          }}
        />
        <div
          className="absolute inset-x-0 bottom-0 h-10"
          style={{
            background:
              'linear-gradient(180deg, rgba(6, 7, 9, 0) 0%, rgba(6, 7, 9, 0.78) 65%, rgba(6, 7, 9, 0.95) 100%)',
          }}
        />
      </div>

      {/* Subtle Vertical "Trade start" & "Trade end" Timing Guides (Pane 0 clipped, GPU transform synced) */}
      <div
        ref={tradeGuidesOverlayRef}
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-x-0 top-0 z-[3] overflow-hidden"
        style={{ height: `${effectivePane0H}px`, contain: 'layout paint' }}
      >
        {/* Trade start vertical dotted guide aligned to active live candle (Desktop) */}
        <div
          ref={tradeStartGuideRef}
          className="hidden sm:block absolute top-0 bottom-0 left-0 border-l border-dashed border-white/[0.17]"
          style={{
            opacity: 0,
            willChange: 'transform, opacity',
          }}
        >
          <div className="absolute top-2.5 right-1.5 text-right leading-[1.15] font-sans text-[9.5px] font-medium tracking-wide text-white/35 whitespace-nowrap">
            <div>Trade</div>
            <div>start</div>
          </div>
        </div>

        {/* Trade end vertical hairline aligned to selected trade duration */}
        <div
          ref={tradeEndGuideRef}
          className="absolute top-0 bottom-0 left-0 w-0 border-l border-dashed border-white/[0.18] sm:border-solid sm:border-white/[0.14]"
          style={{
            opacity: 0,
            willChange: 'transform, opacity',
          }}
        >
          <div className="hidden sm:block absolute top-2.5 left-1.5 text-left leading-[1.15] font-sans text-[9.5px] font-medium tracking-wide text-white/35 whitespace-nowrap">
            <div>Trade</div>
            <div>end</div>
            {clockExpiryLabel && (
              <div className="mt-0.5 font-mono text-[9px] font-semibold text-sky-300/75 tabular-nums">
                {clockExpiryLabel}
              </div>
            )}
          </div>
          <span
            ref={liveMobilePurchaseTextRef}
            className="sm:hidden absolute bottom-10 left-3.5 origin-bottom-left -rotate-90 font-mono text-[9.5px] font-medium text-white/40 whitespace-nowrap tabular-nums"
          >
            {clockExpiryLabel ? `${clockExpiryLabel} expiry` : `${candleCountdown} till purchase`}
          </span>
        </div>
      </div>

      {/* Crisp Live Price Ray, Diamond Anchor Dot, Countdown Pill & Sharp White Right-Axis Price Badge */}
      <div
        ref={liveOverlayContainerRef}
        className="pointer-events-none select-none absolute inset-x-0 top-0 z-[15] overflow-hidden"
        style={{ height: `${effectivePane0H}px`, contain: 'layout paint' }}
      >
        {/* Full-width horizontal reference hairline (switches to dashed edge indicator when scrolled off-scale) */}
        <div
          ref={liveHairlineRef}
          className="absolute top-0 left-0 h-0"
          style={{
            opacity: 0,
            borderTop: '1px solid rgba(255, 255, 255, 0.08)',
            willChange: 'transform, opacity',
          }}
        />

        {/* Crisp bright horizontal white ray from active candle close to right price scale */}
        <div
          ref={liveBrightRayRef}
          className="absolute top-0 left-0 h-px bg-white/80"
          style={{
            opacity: 0,
            willChange: 'transform, opacity',
          }}
        />

        {/* Pinpoint diamond/star marker at exact live candle close */}
        <div
          ref={liveDiamondRef}
          className="absolute top-0 left-0 flex items-center justify-center"
          style={{
            opacity: 0,
            willChange: 'transform, opacity',
          }}
        >
          <span className="absolute w-3.5 h-3.5 rounded-full bg-white/15" />
          <svg className="w-3 h-3 text-white" viewBox="0 0 12 12" fill="currentColor">
            <path d="M6 0.5 L7.5 4.5 L11.5 6 L7.5 7.5 L6 11.5 L4.5 7.5 L0.5 6 L4.5 4.5 Z" />
          </svg>
        </div>

        {/* Compact dark countdown timer pill sitting cleanly right next to the live candle close */}
        <div
          ref={liveCountdownRef}
          data-testid="candle-expiry-timer"
          data-candle-x="0.00"
          data-price-y="0.00"
          className="absolute top-0 left-0 px-1.5 py-[2px] rounded-[5px] bg-[#181B21] border border-white/[0.1] font-mono text-[10px] font-semibold text-[#E5E7EB] tabular-nums tracking-tight"
          style={{
            opacity: 0,
            willChange: 'transform, opacity',
          }}
        >
          <span ref={liveCountdownValueRef} data-testid="candle-expiry-timer-value">
            {candleCountdown}
          </span>
        </div>

        {/* Sharp high-contrast live price badge pinned on the right price axis (edge-clamped & clickable to Center when off-scale) */}
        <button
          ref={livePriceBadgeRef}
          type="button"
          onClick={() => {
            if (lastPriceOffscreenRef.current) handleGoToLive();
          }}
          data-testid="chart-live-price-tag"
          data-price-y="0.00"
          data-raw-price-y="0.00"
          data-edge-state="in"
          data-candle-x="0.00"
          data-plot-width={plotRightEdge.toFixed(2)}
          className="absolute top-0 right-[4px] z-[26] px-2 py-[3px] rounded-full bg-[#F5F7FA] text-[#090B0E] font-mono text-[10.5px] font-bold tabular-nums leading-none border border-black/15"
          style={{
            opacity: 0,
            willChange: 'transform, opacity',
          }}
        />
      </div>

      {/* Loading state indicator when data is empty, switching symbol, or validating */}
      {!isDataValidAndReady && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-[#060709]/90 pointer-events-none select-none">
          <div className="flex items-center gap-3 px-4 py-2.5 rounded-lg bg-[#11141A] border border-white/[0.1] shadow-none sm:shadow-lg">
            <div className="w-4 h-4 rounded-full border-2 border-[#1ECB7B] border-t-transparent animate-spin" />
            <span className="text-xs font-mono font-medium text-[#F5F7FA] tracking-wide">
              Loading {asset.symbol} Chart Data...
            </span>
          </div>
        </div>
      )}

      {/* Active Trades: Pan/Zoom-Locked Entry Line, Anchor Dot, Elbow Connector, Right-Axis Pill & Anti-Overlap Floating Cards */}
      {assetActiveTrades.length > 0 && (() => {
        const isMobileChart =
          containerSize.width < 768 || (typeof window !== 'undefined' && window.innerWidth < 768);
        const layoutInputs = assetActiveTrades
          .map((trade) => {
            const coords = badgeCoords[trade.id];
            if (!coords) return null;
            return {
              id: trade.id,
              startTime: Number(trade.startTime) || 0,
              entryX: coords.entryX,
              entryY: coords.y,
              direction: trade.direction,
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);

        const cardWidthPx = isMobileChart ? 120 : 138;
        const cardHeightPx = isMobileChart ? 24 : 28;
        const cardGapPx = isMobileChart ? 4 : 6;
        const entryGapPx = isMobileChart ? 20 : 28;

        const tradeLayouts = computeMultiTradeCardLayout({
          trades: layoutInputs,
          containerWidth: containerSize.width,
          paneHeight: effectivePane0H,
          plotRightEdge,
          isMobile: isMobileChart,
          livePriceY: isDataValidAndReady && lastPriceYRef.current >= 0 ? lastPriceYRef.current : null,
          cardWidth: cardWidthPx,
          cardHeight: cardHeightPx,
          cardGap: cardGapPx,
          preferSide: 'right',
          entryGapPx,
        });

        return (
          <div
            data-testid="active-trades-overlay"
            className="pointer-events-none select-none absolute inset-x-0 top-0 z-[22] overflow-hidden"
            style={{ height: `${effectivePane0H}px`, contain: 'layout paint' }}
          >
            {/* Ultra-clean 1px orthogonal elbow connectors linking stacked floating cards to their exact entry dots */}
            <svg
              aria-hidden="true"
              className="absolute inset-0 w-full h-full pointer-events-none z-[23] overflow-visible"
            >
              {assetActiveTrades.map((trade) => {
                const itemLayout = tradeLayouts[trade.id];
                const isCall = trade.direction === 'CALL';
                return (
                  <path
                    key={`conn-${trade.id}`}
                    ref={(el) => setActiveTradeDomNode(trade.id, 'connectorPath', el)}
                    data-testid="trade-connector"
                    data-trade-id={trade.id}
                    d={itemLayout?.needsConnector ? itemLayout.connectorPath : ''}
                    fill="none"
                    stroke={isCall ? 'rgba(16, 185, 129, 0.72)' : 'rgba(239, 68, 68, 0.72)'}
                    strokeWidth="1"
                    strokeDasharray="2.5 2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={{
                      opacity: itemLayout?.needsConnector ? 1 : 0,
                    }}
                  />
                );
              })}
            </svg>

            {assetActiveTrades.map((trade) => {
              const coords = badgeCoords[trade.id];
              if (!coords) return null;

              const itemLayout = tradeLayouts[trade.id];
              const isVisible = Boolean(itemLayout?.isVisible);
              const lineGeom = itemLayout?.lineGeom;

              const investmentNum = Number(trade.investment) || 0;
              const payoutPct = Number(trade.payoutPercentage) || 92;
              const strikePriceNum = Number(trade.strikePrice) || 0;
              const currentPriceNum = Number(currentPrice) || strikePriceNum;

              const durationSec = Number(trade.durationSeconds) || 30;
              const startTimeMs = Number(trade.startTime) || Date.now();
              const expiresAt = Number(trade.expiresAt) || Number(trade.endTime) || startTimeMs + durationSec * 1000;
              const totalDurationMs = Math.max(1000, expiresAt - startTimeMs);
              const remainingMs = Math.max(0, expiresAt - now);
              const remainingSeconds = Math.ceil(remainingMs / 1000);
              const formattedTimer = formatTradeCountdown(remainingSeconds);

              const visual = computeActiveTradeVisualState({
                direction: trade.direction,
                investment: investmentNum,
                payoutPercentage: payoutPct,
                strikePrice: strikePriceNum,
                currentPrice: currentPriceNum,
                pipDecimals: asset.pipDecimals,
                remainingMs,
                totalDurationMs,
              });

              const yVal = lineGeom ? lineGeom.y : coords.y;
              const dotXVal = lineGeom ? lineGeom.dotX : coords.entryX;
              const leftHairlineW = lineGeom ? lineGeom.leftHairlineWidth : 0;
              const lineStartX = lineGeom ? lineGeom.lineStartX : 0;
              const lineWidth = lineGeom ? lineGeom.lineWidth : 0;
              const axisBadgeY = itemLayout ? itemLayout.axisBadgeY : yVal;
              const cardTop = itemLayout ? itemLayout.cardTop : yVal;
              const cardLeft = itemLayout ? itemLayout.cardLeft : 10;
              const stackIndex = itemLayout ? itemLayout.stackIndex : 0;
              const stackSize = itemLayout ? itemLayout.stackSize : 1;

              return (
                <React.Fragment key={trade.id}>
                  {/* Subtle left-of-entry horizontal reference hairline */}
                  <div
                    ref={(el) => setActiveTradeDomNode(trade.id, 'leftHairline', el)}
                    className={`absolute top-0 left-0 h-px ${
                      visual.isCall ? 'bg-[#10b981]/[0.16]' : 'bg-[#ef4444]/[0.16]'
                    }`}
                    style={{
                      opacity: isVisible && leftHairlineW > 0.5 ? 1 : 0,
                      width: `${leftHairlineW.toFixed(2)}px`,
                      transform: `translate3d(0, ${yVal.toFixed(2)}px, 0)`,
                      willChange: 'transform, opacity',
                    }}
                  />

                  {/* Clean dashed horizontal entry price line extending from entry point to right axis */}
                  <div
                    ref={(el) => setActiveTradeDomNode(trade.id, 'entryLine', el)}
                    data-testid="trade-entry-line"
                    data-trade-id={trade.id}
                    data-trade-direction={trade.direction}
                    data-strike-price={visual.formattedStrikePrice}
                    className={`absolute top-0 left-0 h-0 border-t border-dashed ${
                      visual.isCall ? 'border-[#10b981]/80' : 'border-[#ef4444]/80'
                    }`}
                    style={{
                      opacity: isVisible && lineWidth > 0.5 ? 1 : 0,
                      width: `${lineWidth.toFixed(2)}px`,
                      transform: `translate3d(${lineStartX.toFixed(2)}px, ${yVal.toFixed(2)}px, 0)`,
                      willChange: 'transform, opacity',
                    }}
                  />

                  {/* Concentric pulsing target ring locked to exact entry candle & strike price */}
                  <div
                    ref={(el) => setActiveTradeDomNode(trade.id, 'entryMarker', el)}
                    data-testid="trade-entry-marker"
                    data-trade-id={trade.id}
                    data-trade-direction={trade.direction}
                    data-strike-price={visual.formattedStrikePrice}
                    data-entry-x={coords.entryX.toFixed(2)}
                    data-entry-y={yVal.toFixed(2)}
                    className="absolute top-0 left-0 z-[24] w-[20px] h-[20px] sm:w-[24px] sm:h-[24px] flex items-center justify-center"
                    style={{
                      opacity: isVisible && lineGeom?.isEntryDotVisible ? 1 : 0,
                      transform: `translate3d(${dotXVal.toFixed(2)}px, ${yVal.toFixed(2)}px, 0) translate(-50%, -50%)`,
                      willChange: 'transform, opacity',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className={`absolute inset-0 rounded-full border-[1.5px] ${
                        visual.isCall ? 'bft-target-ring-call' : 'bft-target-ring-put'
                      }`}
                    />
                    <span
                      aria-hidden="true"
                      className={`absolute inset-[1px] rounded-full border-[1.5px] ${
                        visual.isCall
                          ? 'border-[#10b981]/80 bg-[#10b981]/20'
                          : 'border-[#ef4444]/80 bg-[#ef4444]/20'
                      }`}
                    />
                    <span
                      aria-hidden="true"
                      className={`relative w-[7px] h-[7px] sm:w-[8px] sm:h-[8px] rounded-full ${
                        visual.isCall ? 'bft-target-dot-call' : 'bft-target-dot-put'
                      }`}
                    />
                  </div>

                  {/* Compact right-axis pill badge: CALL $50 | 259.98 (or PUT in red/coral) */}
                  <div
                    ref={(el) => setActiveTradeDomNode(trade.id, 'axisBadge', el)}
                    data-testid="trade-axis-badge"
                    data-trade-id={trade.id}
                    data-trade-direction={trade.direction}
                    data-strike-price={visual.formattedStrikePrice}
                    data-axis-y={axisBadgeY.toFixed(2)}
                    className={`absolute top-0 right-[4px] z-[25] inline-flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-[2.5px] sm:py-[3px] rounded-full font-mono text-[9.5px] sm:text-[10px] leading-none tabular-nums border whitespace-nowrap ${
                      visual.isCall
                        ? 'bg-[#15803D] border-[#4ADE80]/35 text-white'
                        : 'bg-[#DC2626] border-[#FCA5A5]/35 text-white'
                    }`}
                    style={{
                      opacity: isVisible ? 1 : 0,
                      transform: `translate3d(0, ${axisBadgeY.toFixed(2)}px, 0) translateY(-50%)`,
                      willChange: 'transform, opacity',
                    }}
                  >
                    <span className="font-semibold tracking-tight text-white/95">
                      <span className="md:hidden">
                        {visual.isCall ? 'BUY' : 'SELL'} {visual.formattedStake}
                      </span>
                      <span className="hidden md:inline">{visual.formattedAxisTag}</span>
                    </span>
                    <span className="w-px h-2.5 bg-white/25 shrink-0" aria-hidden="true" />
                    <span className="font-bold text-white tabular-nums">
                      {visual.formattedStrikePrice}
                    </span>
                  </div>

                  {/* Minimalist Floating Matte-Dark Trade Card with Anti-Overlap Stacking */}
                  <TradeBadge
                    tradeId={trade.id}
                    badgeRef={(el) => setActiveTradeDomNode(trade.id, 'card', el)}
                    direction={trade.direction}
                    formattedStake={visual.formattedStake}
                    formattedTimer={formattedTimer}
                    progressRatio={visual.progressRatio}
                    formattedPnl={visual.formattedPnl}
                    status={visual.status}
                    top={cardTop}
                    left={cardLeft}
                    entryX={coords.entryX}
                    entryY={yVal}
                    cardWidth={cardWidthPx}
                    zIndex={30 + stackIndex}
                    stackIndex={stackIndex}
                    stackSize={stackSize}
                    visible={isVisible}
                  />
                </React.Fragment>
              );
            })}
          </div>
        );
      })()}

      {/* Floating Trade Settlement Result Badge directly at exact Candle & Price Settlement Coordinate */}
      {tradeResultOverlay && resultBadgeCoords && (
        <div
          data-testid="settlement-result-badge"
          className="absolute z-40 pointer-events-none select-none transition-all duration-100"
          style={{
            top: `${resultBadgeCoords.y - 20}px`,
            left: `${resultBadgeCoords.x + 10}px`,
          }}
        >
          <div
            className={`px-3 py-1.5 rounded-xl flex items-center gap-1.5 font-mono text-xs font-black shadow-none sm:shadow-lg border bg-[#11141A]/95 animate-in fade-in zoom-in-90 slide-in-from-bottom-2 duration-300 ${
              tradeResultOverlay.isWin
                ? 'border-[#1ECB7B]/60 text-[#1ECB7B]'
                : tradeResultOverlay.isTie
                ? 'border-white/25 text-[#F5F7FA]'
                : 'border-[#F6465D]/60 text-[#F6465D]'
            }`}
          >
            <span className="text-[11px]">
              {tradeResultOverlay.isWin ? '▲ WIN' : tradeResultOverlay.isTie ? '► TIE' : '▼ LOSS'}
            </span>
            <span className="tabular-nums font-extrabold">
              {tradeResultOverlay.isWin
                ? `+$${safeFormatFixed(tradeResultOverlay.profitAmount, 2, '0.00')}`
                : tradeResultOverlay.isTie
                ? '±$0.00'
                : `-$${safeFormatFixed(tradeResultOverlay.investment, 2, '0.00')}`}
            </span>
          </div>
        </div>
      )}

      {/* Minimal Bottom-Center Zoom (- / +) & Auto-Scale / Center Reset Pill (Desktop Only; mobile uses pinch/pan + bottom-left tools) */}
      <div
        data-testid="chart-zoom-controls"
        className="hidden md:flex absolute bottom-7 left-1/2 -translate-x-1/2 z-25 items-center gap-1.5 select-none"
      >
        <div className="flex items-center rounded-lg overflow-hidden bg-[#181B21]/95 border border-white/[0.08]">
          <button
            type="button"
            data-testid="chart-zoom-out-btn"
            onClick={handleInternalZoomOut}
            className="w-7 h-7 sm:w-8 sm:h-7 flex items-center justify-center text-[#D1D5DB] hover:text-white hover:bg-white/[0.08] active:scale-95 transition-colors cursor-pointer"
            title="Zoom Out"
            aria-label="Zoom Out"
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M3.5 8h9" />
            </svg>
          </button>
          <div className="w-px h-4 bg-white/[0.08]" />
          <button
            type="button"
            data-testid="chart-zoom-in-btn"
            onClick={handleInternalZoomIn}
            className="w-7 h-7 sm:w-8 sm:h-7 flex items-center justify-center text-[#D1D5DB] hover:text-white hover:bg-white/[0.08] active:scale-95 transition-colors cursor-pointer"
            title="Zoom In"
            aria-label="Zoom In"
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M8 3.5v9M3.5 8h9" />
            </svg>
          </button>
        </div>

        <button
          type="button"
          data-testid="chart-reset-view-btn"
          onClick={handleGoToLive}
          className={`w-7 h-7 sm:w-8 sm:h-7 rounded-lg flex items-center justify-center border active:scale-95 transition-colors cursor-pointer ${
            isScrolledFromLive || isPriceOffscreen
              ? 'bg-[#1ECB7B]/20 border-[#1ECB7B]/45 text-[#1ECB7B] hover:bg-[#1ECB7B]/30'
              : 'bg-[#181B21]/95 border-white/[0.08] text-[#D1D5DB] hover:text-white hover:bg-white/[0.08]'
          }`}
          title="Center & Reset Zoom to Live"
          aria-label="Reset Zoom and Snap to Live"
        >
          <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 2.5v11M5.5 5L8 2.5 10.5 5M5.5 11L8 13.5 10.5 11" />
          </svg>
        </button>
      </div>

      {/* Floating 'Go to Live' / 'Center' Quick Pill when user pans horizontally OR scrolls price vertically off-screen */}
      {(isScrolledFromLive || isPriceOffscreen) && (
        <button
          onClick={handleGoToLive}
          data-testid="go-to-live-button"
          className="absolute bottom-16 right-20 z-30 flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#15181E]/92 hover:bg-[#1D222B] text-[#F5F7FA] border border-white/[0.12] hover:border-white/25 shadow-none sm:shadow-lg transition-all duration-200 cursor-pointer animate-in fade-in zoom-in-95 group select-none"
          title="Snap back to real-time market candles"
        >
          <span className="inline-flex rounded-full h-1.5 w-1.5 bg-[#1ECB7B]" />
          <span className="text-[10px] font-bold tracking-wider font-mono uppercase">Live</span>
          <svg
            className="w-3 h-3 transform group-hover:translate-x-0.5 transition-transform text-[#1ECB7B]"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M13 5l7 7-7 7M5 12h15" />
          </svg>
        </button>
      )}
    </div>
  );
}, (prev, next) => {
  const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 1024;
  return shouldLightweightChartSkipRender(
    {
      assetSymbol: prev.asset.symbol,
      assetPayout: prev.asset.payout,
      candlesRef: prev.candles,
      candlesLength: prev.candles.length,
      lastCandleTime: prev.candles.length > 0 ? prev.candles[prev.candles.length - 1].time : null,
      currentPrice: prev.currentPrice,
      timeframe: prev.timeframe,
      chartType: prev.chartType,
      activeTradesCount: prev.activeTrades.length,
      activeTradesSignature: buildActiveTradesSignature(prev.activeTrades),
      tradeResultOverlayId: prev.tradeResultOverlay?.tradeId ?? null,
      indicatorsRef: prev.indicators,
      zoomLevel: prev.zoomLevel ?? 1,
      drawingsRef: prev.drawings ?? [],
      drawingsLength: prev.drawings?.length ?? 0,
      activeDrawingTool: prev.activeDrawingTool ?? 'none',
      drawingColor: prev.drawingColor ?? '#ff8800',
      drawingWidth: prev.drawingWidth ?? 2,
      drawingLineStyle: prev.drawingLineStyle ?? 'solid',
      selectedDrawingId: prev.selectedDrawingId ?? null,
      tradeDurationSeconds: prev.tradeDurationSeconds ?? 60,
      clockExpiryLabel: prev.clockExpiryLabel ?? null,
      resyncVersion: prev.resyncVersion ?? 0,
    },
    {
      assetSymbol: next.asset.symbol,
      assetPayout: next.asset.payout,
      candlesRef: next.candles,
      candlesLength: next.candles.length,
      lastCandleTime: next.candles.length > 0 ? next.candles[next.candles.length - 1].time : null,
      currentPrice: next.currentPrice,
      timeframe: next.timeframe,
      chartType: next.chartType,
      activeTradesCount: next.activeTrades.length,
      activeTradesSignature: buildActiveTradesSignature(next.activeTrades),
      tradeResultOverlayId: next.tradeResultOverlay?.tradeId ?? null,
      indicatorsRef: next.indicators,
      zoomLevel: next.zoomLevel ?? 1,
      drawingsRef: next.drawings ?? [],
      drawingsLength: next.drawings?.length ?? 0,
      activeDrawingTool: next.activeDrawingTool ?? 'none',
      drawingColor: next.drawingColor ?? '#ff8800',
      drawingWidth: next.drawingWidth ?? 2,
      drawingLineStyle: next.drawingLineStyle ?? 'solid',
      selectedDrawingId: next.selectedDrawingId ?? null,
      tradeDurationSeconds: next.tradeDurationSeconds ?? 60,
      clockExpiryLabel: next.clockExpiryLabel ?? null,
      resyncVersion: next.resyncVersion ?? 0,
    },
    isMobileViewport
  );
});
