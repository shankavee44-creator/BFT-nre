import React, { useEffect, useRef, useMemo, useCallback, useState } from 'react';
import {
  createChart,
  CandlestickSeries,
  AreaSeries,
  BarSeries,
  ColorType,
  LineStyle,
  PriceScaleMode,
  type IChartApi,
  type ISeriesApi,
  type IPriceLine,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { AssetInfo, BinaryTrade, Candle, TradeResultOverlayData } from '../types';
import { normalizeAssetSymbol } from '../utils/storage';
import {
  calculateHeikinAshi,
  type IndicatorSettings,
} from '../utils/technicalIndicators';
import {
  type DrawingToolId,
  type DrawingLineStyle,
  type ChartDrawingObject,
} from '../utils/drawingToolsEngine';
import {
  isValidPriceForAsset,
  validateCandlesForAsset,
  getSynchronizedNowMs,
} from '../utils/priceFeedEngine';
import { getDevicePerformanceProfile } from '../utils/devicePerformance';
import { computeTradeBadgePosition } from '../utils/tradeChartOverlay';
import { TradeBadge } from './TradeBadge';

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
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onResetView?: () => void;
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
  if (!c || typeof c.time !== 'number' || Number.isNaN(c.open) || Number.isNaN(c.close)) return null;
  const rawTime = Number(c.time);
  if (!rawTime || Number.isNaN(rawTime)) return null;
  const sec = rawTime > 1e11 ? Math.floor(rawTime / 1000) : Math.floor(rawTime);
  return {
    time: sec as UTCTimestamp,
    open: Number(Number(c.open).toFixed(decimals)),
    high: Number(Math.max(Number(c.open), Number(c.close), Number(c.high)).toFixed(decimals)),
    low: Number(Math.min(Number(c.open), Number(c.close), Number(c.low)).toFixed(decimals)),
    close: Number(Number(c.close).toFixed(decimals)),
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
  zoomLevel = 1,
  onLoadMoreHistory,
  tradeDurationSeconds = 60,
  onZoomIn,
  onZoomOut,
  onResetView,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<any> | null>(null);
  const priceLinesRef = useRef<Map<string, IPriceLine>>(new Map());
  const lastLoadedSymbolRef = useRef<string>('');
  const lastLoadedTimeframeRef = useRef<string>('');
  const lastLoadedChartTypeRef = useRef<string>('');
  const lastLoadedCandleIntervalSecRef = useRef<number>(0);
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

  const [badgeCoords, setBadgeCoords] = useState<
    Record<string, { y: number; x: number; entryX: number }>
  >({});
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 800,
    height: 500,
  });
  const [resultBadgeCoords, setResultBadgeCoords] = useState<{ y: number; x: number } | null>(null);
  const [currentPriceY, setCurrentPriceY] = useState<number>(0);
  const [currentPriceX, setCurrentPriceX] = useState<number>(0);
  const [rightScaleWidth, setRightScaleWidth] = useState<number>(70);
  const [barSpacingPx, setBarSpacingPx] = useState<number>(10);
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

  // 250ms tick interval for live timers synchronized to authoritative server clock
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(getSynchronizedNowMs());
    }, 250);
    return () => clearInterval(timer);
  }, []);

  // Candle expiry countdown calculation
  useEffect(() => {
    const tfSec = parseTimeframeSeconds(timeframe);
    const lastBar = candles.length > 0 ? candles[candles.length - 1] : null;
    if (!lastBar) return;

    const rawBarTime = Number(lastBar.time) || getSynchronizedNowMs();
    const barStartTime = rawBarTime < 1e11 ? rawBarTime * 1000 : rawBarTime;
    const barEndTime = barStartTime + tfSec * 1000;
    const remainingMs = Math.max(0, barEndTime - now);
    const remSec = Math.floor(remainingMs / 1000);
    const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
    const ss = String(remSec % 60).padStart(2, '0');
    const formatted = `${mm}:${ss}`;
    setCandleCountdown((prev) => (prev === formatted ? prev : formatted));
  }, [candles, timeframe, now]);

  // Coordinate sync for floating PnL badge pills, entry markers & live moving price tag
  const updateCoordinates = useCallback((force: boolean = false) => {
    if (!seriesRef.current || !chartRef.current) return;
    if (lastLoadedSymbolRef.current !== asset.symbol) return;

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

    const container = containerRef.current;
    if (container && container.clientWidth > 0 && container.clientHeight > 0) {
      const nextW = Math.round(container.clientWidth);
      const nextH = Math.round(container.clientHeight);
      setContainerSize((prev) =>
        prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }
      );
    }

    const series = seriesRef.current;
    const timeScale = chartRef.current.timeScale();
    const lastBar = lastFormattedBarRef.current;

    let defaultX = 180;
    if (lastBar) {
      try {
        const cx = timeScale.timeToCoordinate(lastBar.time);
        if (typeof cx === 'number' && !Number.isNaN(cx)) {
          defaultX = Math.round(cx);
          if (force || Math.abs(defaultX - lastPriceXRef.current) >= 1) {
            lastPriceXRef.current = defaultX;
            setCurrentPriceX(defaultX);
          }
        }
      } catch {
        // ignore
      }
    }

    try {
      const rsw = Math.round(chartRef.current.priceScale('right').width());
      if (rsw > 24 && rsw < 160) {
        setRightScaleWidth((prev) => (Math.abs(prev - rsw) >= 2 ? rsw : prev));
      }
      const tsOpts = timeScale.options();
      const spacing = Number(tsOpts.barSpacing) || 10;
      setBarSpacingPx((prev) => (Math.abs(prev - spacing) >= 0.5 ? spacing : prev));
    } catch {
      // ignore
    }

    try {
      const priceToUse =
        isValidPriceForAsset(asset, Number(currentPrice))
          ? Number(currentPrice)
          : lastBar?.close || 0;
      if (priceToUse > 0) {
        const py = series.priceToCoordinate(priceToUse);
        if (typeof py === 'number' && !Number.isNaN(py)) {
          const roundedY = Math.round(py);
          if (force || Math.abs(roundedY - lastPriceYRef.current) >= 1) {
            lastPriceYRef.current = roundedY;
            setCurrentPriceY(roundedY);
          }
        }
      }
    } catch {
      // ignore
    }

    if (assetActiveTrades.length > 0) {
      const nextCoords: Record<string, { y: number; x: number; entryX: number }> = {};
      const tfSec = parseTimeframeSeconds(timeframe);
      for (const t of assetActiveTrades) {
        try {
          const strikePriceNum = Number(t.strikePrice) || 0;
          const y = series.priceToCoordinate(strikePriceNum);
          if (typeof y === 'number' && !Number.isNaN(y)) {
            let entryX = defaultX;
            if (typeof t.startTime === 'number' && t.startTime > 0 && tfSec > 0) {
              const bucketSec = (Math.floor(t.startTime / 1000 / tfSec) * tfSec) as UTCTimestamp;
              const tx = timeScale.timeToCoordinate(bucketSec);
              if (typeof tx === 'number' && !Number.isNaN(tx)) {
                entryX = Math.round(tx);
              }
            }
            nextCoords[t.id] = { y: Math.round(y), x: defaultX, entryX };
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
            prev[k].x !== nextCoords[k].x ||
            prev[k].y !== nextCoords[k].y ||
            prev[k].entryX !== nextCoords[k].entryX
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
  }, [asset, assetActiveTrades, currentPrice, timeframe, tradeResultOverlay]);

  const updateCoordinatesRef = useRef(updateCoordinates);
  updateCoordinatesRef.current = updateCoordinates;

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
      timeScale: {
        barSpacing: (container.clientWidth || 800) < 640 ? 8 : 10,
        minBarSpacing: 1.5,
        maxBarSpacing: 46,
        rightOffset: (container.clientWidth || 800) < 640 ? 10 : 22,
        fixLeftEdge: false,
        fixRightEdge: false,
        lockVisibleTimeRangeOnResize: false,
        timeVisible: true,
        secondsVisible: true,
        borderVisible: false,
        borderColor: 'rgba(255, 255, 255, 0.05)',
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
    if (bars.length > 0) {
      firstFormattedBarTimeRef.current = bars[0].time as number;
      lastFormattedBarRef.current = bars[bars.length - 1];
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

    const handleLogicalRangeChange = (logicalRange: { from: number; to: number } | null) => {
      if (!logicalRange || barsCountRef.current === 0) {
        setIsScrolledFromLive((prev) => (prev ? false : prev));
        updateCoordinatesRef.current();
        return;
      }
      const lastBarIndex = barsCountRef.current - 1;
      const scrolled = logicalRange.to < lastBarIndex - 2;
      setIsScrolledFromLive((prev) => (prev === scrolled ? prev : scrolled));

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

      updateCoordinatesRef.current();
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleLogicalRangeChange);

    const handleCenterChartEvent = () => {
      if (chartRef.current) {
        try {
          chartRef.current.priceScale('right').applyOptions({ autoScale: true });
          chartRef.current.timeScale().resetTimeScale();
          chartRef.current.timeScale().scrollToRealTime();
          setIsScrolledFromLive(false);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('bft-center-chart', handleCenterChartEvent);

    let resizeRaf = 0;
    const resizeObserver = new ResizeObserver((entries) => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        for (const entry of entries) {
          const { width, height } = entry.contentRect;
          const w = Math.floor(width);
          const h = Math.floor(height);
          if (w > 0 && h > 0 && chartRef.current) {
            try {
              chartRef.current.resize(w, h, true);
              chartRef.current.timeScale().applyOptions({
                rightOffset: w < 640 ? 10 : 22,
              });
              setContainerSize((prev) =>
                prev.width === w && prev.height === h ? prev : { width: w, height: h }
              );
              updateCoordinatesRef.current(true);
            } catch {
              // ignore
            }
          }
        }
      });
    });
    resizeObserver.observe(container);

    return () => {
      window.removeEventListener('bft-center-chart', handleCenterChartEvent);
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeObserver.disconnect();
      try {
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleLogicalRangeChange);
        chart.remove();
      } catch {
        // ignore
      }
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync external zoomLevel changes smoothly to timeScale barSpacing
  useEffect(() => {
    if (!chartRef.current) return;
    if (prevZoomLevelRef.current === zoomLevel) return;
    prevZoomLevelRef.current = zoomLevel;
    try {
      const targetSpacing = Number(Math.max(0.6, Math.min(48, 12 * zoomLevel)).toFixed(2));
      chartRef.current.timeScale().applyOptions({ barSpacing: targetSpacing });
      updateCoordinatesRef.current();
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
      priceLinesRef.current.clear();
      lastFormattedBarRef.current = null;
      firstFormattedBarTimeRef.current = 0;
      lastLoadedCandleIntervalSecRef.current = 0;
      barsCountRef.current = 0;
      lastPriceYRef.current = 0;
      lastPriceXRef.current = 0;
      setCurrentPriceY(0);
      setCurrentPriceX(0);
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

    // Guard: if candles still carry the previous timeframe's bar spacing on the render where
    // `timeframe` changed, wait for the matching candles instead of locking `lastLoadedTimeframeRef`
    if (isTimeframeChanged && rawLen >= 2 && incomingIntervalSec !== expectedTfSec) {
      return;
    }

    const isIntervalChanged =
      lastLoadedCandleIntervalSecRef.current > 0 &&
      incomingIntervalSec > 0 &&
      lastLoadedCandleIntervalSecRef.current !== incomingIntervalSec;

    // Full series rebuild when symbol, chartType, timeframe, or bar interval changes, or on initial load
    if (
      isChartTypeChanged ||
      isSymbolChanged ||
      isTimeframeChanged ||
      isIntervalChanged ||
      barsCountRef.current === 0 ||
      !lastFormattedBarRef.current
    ) {
      const bars = prepareLightweightBars(candles, chartType, asset.pipDecimals, asset);
      barsCountRef.current = bars.length;
      if (bars.length === 0) return;
      firstFormattedBarTimeRef.current = bars[0].time as number;
      lastFormattedBarRef.current = bars[bars.length - 1];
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
        firstFormattedBarTimeRef.current = bars[0].time as number;
        lastFormattedBarRef.current = bars[bars.length - 1];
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

    try {
      for (const b of barsToApply) {
        const prev = lastFormattedBarRef.current;
        const prevTime = prev ? (prev.time as number) : 0;
        const isSameActiveBar =
          chartType !== 'heikin-ashi' &&
          prev !== null &&
          (b.time as number) === prevTime;

        const barToApply: FormattedBar = isSameActiveBar
          ? {
              time: b.time,
              open: prev.open,
              high: Number(Math.max(prev.high, b.high, b.close).toFixed(asset.pipDecimals)),
              low: Number(Math.min(prev.low, b.low, b.close).toFixed(asset.pipDecimals)),
              close: b.close,
            }
          : b;

        if ((barToApply.time as number) > prevTime) {
          barsCountRef.current += 1;
        }
        lastFormattedBarRef.current = barToApply;
        if (chartType === 'line') {
          series.update({ time: barToApply.time, value: barToApply.close });
        } else {
          series.update(barToApply);
        }
      }
    } catch {
      // Fallback full sync only if time series became non-monotonic
      const bars = prepareLightweightBars(candles, chartType, asset.pipDecimals, asset);
      barsCountRef.current = bars.length;
      if (bars.length > 0) {
        firstFormattedBarTimeRef.current = bars[0].time as number;
        lastFormattedBarRef.current = bars[bars.length - 1];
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

    updateCoordinates();
  }, [candles, chartType, timeframe, asset, updateCoordinates]);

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
      const isCall = t.direction === 'CALL';
      const lineColor = isCall ? '#1ECB7B' : '#F6465D';
      const investmentNum = Number(t.investment) || 0;
      const title = `${isCall ? 'CALL' : 'PUT'} $${investmentNum}`;
      const strikePriceNum = Number(t.strikePrice) || 0;

      if (!isValidPriceForAsset(asset, strikePriceNum)) continue;

      if (!line) {
        line = series.createPriceLine({
          price: strikePriceNum,
          color: lineColor,
          lineWidth: 2,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title,
        });
        currentLines.set(t.id, line);
      } else {
        line.applyOptions({
          price: strikePriceNum,
          color: lineColor,
          title,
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
      updateCoordinatesRef.current(true);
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
      updateCoordinatesRef.current(true);
    }
  }, [onZoomIn]);

  const isDataValidAndReady =
    candles && candles.length > 0 && validateCandlesForAsset(asset, candles);

  const displayLivePrice = Number(
    isValidPriceForAsset(asset, Number(currentPrice))
      ? currentPrice
      : candles[candles.length - 1]?.close || asset.basePrice
  ).toFixed(asset.pipDecimals);

  const plotRightEdge = Math.max(160, containerSize.width - rightScaleWidth);
  const clampedPriceY = Math.max(
    18,
    Math.min(Math.max(18, containerSize.height - 34), currentPriceY)
  );
  const showLiveAnchor =
    isDataValidAndReady &&
    currentPriceY > 0 &&
    currentPriceX > 16 &&
    currentPriceX < plotRightEdge - 8;
  const tfSec = parseTimeframeSeconds(timeframe);
  const projectedEndGap = Math.max(
    54,
    Math.min(165, Math.round((Math.max(5, tradeDurationSeconds) / Math.max(5, tfSec)) * barSpacingPx))
  );
  const tradeEndX = currentPriceX + projectedEndGap;
  const showTradeEndGuide = showLiveAnchor && tradeEndX < plotRightEdge - 24;
  const showCountdownOnRight = showLiveAnchor && currentPriceX + 64 < plotRightEdge;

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

  return (
    <div
      ref={containerRef}
      data-testid="lightweight-chart-root"
      data-timeframe={timeframe}
      data-bar-interval-sec={activeCandleIntervalSec}
      data-last-bar-time={lastBarEpochMs}
      data-last-bar-close={candles.length > 0 ? candles[candles.length - 1].close : ''}
      className="relative w-full h-full overflow-hidden select-none tradingview-chart-container tv-chart-container chart-container hw-accelerate gpu-accelerated bg-[#060709] [&>.tv-lightweight-charts]:relative [&>.tv-lightweight-charts]:z-[2]"
      style={{
        transform: 'translateZ(0)',
        willChange: 'transform',
        touchAction: 'pan-x pan-y pinch-zoom',
        WebkitOverflowScrolling: 'touch',
      }}
    >
      {/* Matte-obsidian atmospheric backdrop & subtle monochrome alpine terrain along the bottom edge */}
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-0 z-0 overflow-hidden"
      >
        {/* Deep obsidian sky blending smoothly into subtle warm-slate horizon haze behind the mountain silhouette */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, #060709 0%, #090B0E 38%, #13151A 60%, rgba(92, 90, 85, 0.34) 78%, rgba(118, 115, 108, 0.28) 87%, #080A0D 100%)',
          }}
        />

        {/* Refined monochrome jagged alpine ridge silhouette anchored cleanly to the bottom edge */}
        <svg
          viewBox="0 0 1440 280"
          preserveAspectRatio="none"
          className="absolute bottom-0 inset-x-0 w-full h-[25%] max-h-[195px] min-h-[76px] opacity-[0.62]"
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

      {/* Subtle Vertical "Trade start" & "Trade end" Timing Guides */}
      {showLiveAnchor && (
        <div
          aria-hidden="true"
          className="pointer-events-none select-none absolute inset-0 z-[3]"
        >
          {/* Trade start vertical dotted guide aligned to active live candle */}
          <div
            className="absolute top-0 bottom-[26px] border-l border-dashed border-white/[0.17]"
            style={{ left: `${currentPriceX}px` }}
          >
            <div className="absolute top-9 sm:top-2.5 right-1.5 text-right leading-[1.15] font-sans text-[9px] sm:text-[9.5px] font-medium tracking-wide text-white/30 whitespace-nowrap">
              <div>Trade</div>
              <div>start</div>
            </div>
          </div>

          {/* Trade end vertical hairline aligned to selected trade duration */}
          {showTradeEndGuide && (
            <div
              className="absolute top-0 bottom-[26px] w-px bg-white/[0.14]"
              style={{ left: `${tradeEndX}px` }}
            >
              <div className="absolute top-9 sm:top-2.5 left-1.5 text-left leading-[1.15] font-sans text-[9px] sm:text-[9.5px] font-medium tracking-wide text-white/30 whitespace-nowrap">
                <div>Trade</div>
                <div>end</div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Crisp Live Price Ray, Diamond Anchor Dot, Countdown Pill & Sharp White Right-Axis Price Badge */}
      {isDataValidAndReady && currentPriceY > 0 && (
        <div className="pointer-events-none select-none absolute inset-0 z-[15]">
          {/* Faint full-width horizontal reference hairline */}
          <div
            className="absolute left-0 h-px bg-white/[0.08]"
            style={{
              top: `${clampedPriceY}px`,
              right: `${rightScaleWidth}px`,
            }}
          />

          {/* Crisp bright horizontal white ray from active candle close to right price scale */}
          {showLiveAnchor && (
            <div
              className="absolute h-px bg-white/80"
              style={{
                top: `${clampedPriceY}px`,
                left: `${currentPriceX}px`,
                right: `${Math.max(48, rightScaleWidth - 4)}px`,
              }}
            />
          )}

          {/* Pinpoint diamond/star marker at exact live candle close */}
          {showLiveAnchor && (
            <div
              className="absolute flex items-center justify-center"
              style={{
                top: `${clampedPriceY}px`,
                left: `${currentPriceX}px`,
                transform: 'translate(-50%, -50%) translateZ(0)',
              }}
            >
              <span className="absolute w-4 h-4 rounded-full bg-white/20 blur-[2px]" />
              <svg className="w-3 h-3 text-white drop-shadow-[0_0_4px_rgba(255,255,255,0.9)]" viewBox="0 0 12 12" fill="currentColor">
                <path d="M6 0.5 L7.5 4.5 L11.5 6 L7.5 7.5 L6 11.5 L4.5 7.5 L0.5 6 L4.5 4.5 Z" />
              </svg>
            </div>
          )}

          {/* Compact dark countdown timer pill sitting cleanly right next to the live candle close */}
          {showLiveAnchor && (
            <div
              data-testid="candle-expiry-timer"
              className="absolute px-1.5 py-[2px] rounded-[5px] bg-[#181B21]/92 border border-white/[0.1] shadow-sm font-mono text-[10px] font-semibold text-[#E5E7EB] tabular-nums tracking-tight"
              style={{
                top: `${clampedPriceY}px`,
                left: showCountdownOnRight ? `${currentPriceX + 10}px` : `${Math.max(8, currentPriceX - 46)}px`,
                transform: 'translateY(-50%) translateZ(0)',
              }}
            >
              <span data-testid="candle-expiry-timer-value">{candleCountdown}</span>
            </div>
          )}

          {/* Sharp high-contrast white live price badge pinned on the right price axis */}
          <div
            data-testid="chart-live-price-tag"
            data-price-y={currentPriceY}
            className="absolute right-[4px] px-2 py-[3px] rounded-full bg-[#F5F7FA] text-[#090B0E] font-mono text-[10.5px] font-bold tabular-nums leading-none shadow-[0_2px_10px_rgba(0,0,0,0.45)]"
            style={{
              top: `${clampedPriceY}px`,
              transform: 'translateY(-50%) translateZ(0)',
              willChange: 'transform',
            }}
          >
            {displayLivePrice}
          </div>
        </div>
      )}

      {/* Loading state indicator when data is empty, switching symbol, or validating */}
      {!isDataValidAndReady && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-[#060709]/90 pointer-events-none select-none">
          <div className="flex items-center gap-3 px-4 py-2.5 rounded-lg bg-[#11141A] border border-white/[0.1] shadow-lg">
            <div className="w-4 h-4 rounded-full border-2 border-[#1ECB7B] border-t-transparent animate-spin" />
            <span className="text-xs font-mono font-medium text-[#F5F7FA] tracking-wide">
              Loading {asset.symbol} Chart Data...
            </span>
          </div>
        </div>
      )}

      {/* Active Trades Entry Anchor Markers & PnL Pill Badges */}
      {assetActiveTrades.map((trade) => {
        const coords = badgeCoords[trade.id];
        if (!coords) return null;

        const investmentNum = Number(trade.investment) || 0;
        const payoutPct = Number(trade.payoutPercentage) || 92;
        const strikePriceNum = Number(trade.strikePrice) || 0;
        const currentPriceNum = Number(currentPrice) || strikePriceNum;
        const isCall = trade.direction === 'CALL';
        const isInTheMoney = isCall
          ? currentPriceNum >= strikePriceNum
          : currentPriceNum <= strikePriceNum;
        const livePnl = isInTheMoney ? (investmentNum * payoutPct) / 100 : -investmentNum;

        const durationSec = Number(trade.durationSeconds) || 30;
        const startTimeMs = Number(trade.startTime) || Date.now();
        const expiresAt = Number(trade.endTime) || startTimeMs + durationSec * 1000;
        const remainingMs = Math.max(0, expiresAt - now);
        const remainingSeconds = Math.ceil(remainingMs / 1000);
        const mm = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
        const ss = String(remainingSeconds % 60).padStart(2, '0');
        const formattedTimer = `${mm}:${ss}`;
        const formattedPnl = livePnl >= 0 ? `+$${livePnl.toFixed(2)}` : `-$${Math.abs(livePnl).toFixed(2)}`;

        const isMobileChart =
          containerSize.width < 768 || (typeof window !== 'undefined' && window.innerWidth < 768);
        const pos = computeTradeBadgePosition({
          entryX: coords.entryX,
          entryY: coords.y,
          containerWidth: containerSize.width,
          containerHeight: containerSize.height,
          isMobile: isMobileChart,
        });

        return (
          <React.Fragment key={trade.id}>
            <div
              data-testid="trade-entry-marker"
              data-trade-direction={trade.direction}
              data-strike-price={strikePriceNum.toFixed(asset.pipDecimals)}
              data-entry-y={coords.y}
              className={`absolute z-30 w-2.5 h-2.5 rounded-full border-2 border-[#060709] pointer-events-none ${
                isCall
                  ? 'bg-[#1ECB7B] shadow-sm'
                  : 'bg-[#F6465D] shadow-sm'
              }`}
              style={{
                top: `${pos.entryDotY}px`,
                left: `${pos.entryDotX}px`,
                transform: 'translate(-50%, -50%) translateZ(0)',
              }}
            />
            <TradeBadge
              direction={trade.direction}
              investment={investmentNum}
              formattedTimer={formattedTimer}
              remainingSeconds={remainingSeconds}
              totalDuration={durationSec}
              formattedPnl={formattedPnl}
              isInTheMoney={isInTheMoney}
              top={pos.top}
              left={pos.left}
            />
          </React.Fragment>
        );
      })}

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
            className={`px-3 py-1.5 rounded-xl flex items-center gap-1.5 font-mono text-xs font-black shadow-lg border bg-[#11141A]/95 animate-in fade-in zoom-in-90 slide-in-from-bottom-2 duration-300 ${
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
                ? `+$${Number(tradeResultOverlay.profitAmount || 0).toFixed(2)}`
                : tradeResultOverlay.isTie
                ? '±$0.00'
                : `-$${Number(tradeResultOverlay.investment || 0).toFixed(2)}`}
            </span>
          </div>
        </div>
      )}

      {/* Minimal Bottom-Center Zoom (- / +) & Auto-Scale / Center Reset Pill */}
      <div
        data-testid="chart-zoom-controls"
        className="absolute bottom-7 left-1/2 -translate-x-1/2 z-25 flex items-center gap-1.5 select-none"
      >
        <div className="flex items-center rounded-lg overflow-hidden bg-[#1D2026]/75 backdrop-blur-md border border-white/[0.08] shadow-md">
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
          className={`w-7 h-7 sm:w-8 sm:h-7 rounded-lg flex items-center justify-center backdrop-blur-md border shadow-md active:scale-95 transition-colors cursor-pointer ${
            isScrolledFromLive
              ? 'bg-[#1ECB7B]/20 border-[#1ECB7B]/45 text-[#1ECB7B] hover:bg-[#1ECB7B]/30'
              : 'bg-[#1D2026]/75 border-white/[0.08] text-[#D1D5DB] hover:text-white hover:bg-white/[0.08]'
          }`}
          title="Reset Zoom & Snap to Live"
          aria-label="Reset Zoom and Snap to Live"
        >
          <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 2.5v11M5.5 5L8 2.5 10.5 5M5.5 11L8 13.5 10.5 11" />
          </svg>
        </button>
      </div>

      {/* Floating 'Go to Live' Quick Pill when user pans far back into history */}
      {isScrolledFromLive && (
        <button
          onClick={handleGoToLive}
          data-testid="go-to-live-button"
          className="absolute bottom-16 right-20 z-30 flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#15181E]/92 hover:bg-[#1D222B] text-[#F5F7FA] border border-white/[0.12] hover:border-white/25 shadow-lg transition-all duration-200 cursor-pointer animate-in fade-in zoom-in-95 group select-none"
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
});
