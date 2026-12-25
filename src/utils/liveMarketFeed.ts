/**
 * Binary Funded Trader (BFT) - Live Synchronized 268+ Asset Market Data Feed Engine
 *
 * Connects to the centralized server real-time stream (`/api/market/stream` SSE + `/api/market/snapshot`)
 * combined with server-clock-aligned deterministic sub-second synchronization (`computeSynchronizedTickAtTime`)
 * across all 268+ Forex, Crypto, Stocks, Indices, and Commodities assets.
 *
 * Guarantees:
 * - Every connected user (whether newly joined or long-active) reads from the identical global pricing array
 * - Automatic heartbeat monitoring and instant reconnection + state catch-up if a connection lags
 * - Immediate live server state sync when opening the trading page or switching assets/timeframes
 */

import type { Candle } from '../types/index.ts';
import { OTC_ASSETS_CATALOG } from './otcAssetsCatalog.ts';
import {
  computeSynchronizedTickAtTime,
  setServerTimeOffset,
  getSynchronizedNowMs,
  syncAssetStoreWithServerTime,
} from './priceFeedEngine.ts';
import { findAssetBySymbol, normalizeAssetSymbol } from './storage.ts';
import { WORKSPACE_RESUME_EVENT } from './workspaceRecovery.ts';
import {
  fetchJsonWithTimeout,
  isPageVisible,
  PollBackoffController,
} from './marketFeedResilience.ts';

export interface LiveMarketTick {
  symbol: string;
  price: number;
  prevPrice: number;
  timestamp: number;
  serverTime?: number;
  activeCandle?: Candle;
  source: 'binance_ws' | 'binance_rest' | 'interbank_forex' | 'commodities' | 'server_sync' | 'server_stream';
  change24h?: number;
}

export interface LiveMarketResyncPayload {
  symbol: string;
  timeframeSeconds: number;
  price: number;
  prevPrice: number;
  serverTime: number;
  activeCandle?: Candle;
  candles: Candle[];
}

export interface LiveFeedStatus {
  binanceStatus: 'connected' | 'connecting' | 'disconnected' | 'fallback';
  forexStatus: 'synchronized' | 'updating' | 'offline';
  latencyMs: number;
  lastTickTime: number;
  lastHeartbeatTime?: number;
  reconnectCount?: number;
  totalTicksReceived: number;
  activePairsCount: number;
  connectedStream: string;
}

export type LiveTickListener = (tick: LiveMarketTick) => void;
export type LiveStatusListener = (status: LiveFeedStatus) => void;
export type LiveResyncListener = (payload: LiveMarketResyncPayload) => void;

export const DEFAULT_FOREX_RATES: Record<string, number> = {
  EUR: 1.0845,
  GBP: 1.2921,
  JPY: 154.25,
  CHF: 0.8872,
  CAD: 1.3912,
  AUD: 0.6542,
  NZD: 0.5984,
  XAU: 2742.5,
  XAG: 31.85,
  WTI: 71.4,
};

export class LiveMarketFeedEngine {
  private currentActiveSymbol: string | null = null;
  private currentTimeframeSeconds: number = 60;
  private isDestroyed = false;
  private restPollInterval: ReturnType<typeof setInterval> | null = null;
  private activeSymbolPollInterval: ReturnType<typeof setInterval> | null = null;
  private activeSymbolAbortController: AbortController | null = null;
  private microTickInterval: ReturnType<typeof setInterval> | null = null;
  private heartbeatWatchdogInterval: ReturnType<typeof setInterval> | null = null;
  private eventSource: EventSource | null = null;
  private sseRetryCount: number = 0;
  private sseRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private lastServerHeartbeatMs: number = Date.now();
  private lastSseEventMs: number = 0;
  private reconnectCount: number = 0;
  private serverApiAvailable: boolean | null = null;

  // In-flight deduplication guards and capped exponential backoffs
  private isRestPollInFlight = false;
  private isTickerPollInFlight = false;
  private isSnapshotSyncInFlight = false;
  private restPollBackoff = new PollBackoffController({ baseDelayMs: 2500, maxDelayMs: 30000 });
  private tickerPollBackoff = new PollBackoffController({ baseDelayMs: 2000, maxDelayMs: 30000 });
  private snapshotBackoff = new PollBackoffController({ baseDelayMs: 2000, maxDelayMs: 30000 });

  private latestPrices: Map<string, number> = new Map();
  private prevPrices: Map<string, number> = new Map();
  private tickListeners: Set<LiveTickListener> = new Set();
  private statusListeners: Set<LiveStatusListener> = new Set();
  private resyncListeners: Set<LiveResyncListener> = new Set();

  private boundVisibilityHandler: (() => void) | null = null;
  private boundOnlineHandler: (() => void) | null = null;
  private boundPageShowHandler: ((event: PageTransitionEvent) => void) | null = null;
  private boundResumeHandler: (() => void) | null = null;
  private lastReconnectMs: number = 0;

  private status: LiveFeedStatus = {
    binanceStatus: 'connected',
    forexStatus: 'synchronized',
    latencyMs: 12,
    lastTickTime: Date.now(),
    lastHeartbeatTime: Date.now(),
    reconnectCount: 0,
    totalTicksReceived: 0,
    activePairsCount: OTC_ASSETS_CATALOG.length,
    connectedStream: `Global Realtime Stream (${OTC_ASSETS_CATALOG.length} Markets • Synced)`,
  };

  constructor() {
    const now = getSynchronizedNowMs();
    for (const asset of OTC_ASSETS_CATALOG) {
      const snap = computeSynchronizedTickAtTime(asset, now);
      this.latestPrices.set(asset.symbol, snap.price);
      this.prevPrices.set(asset.symbol, snap.open);
    }

    if (typeof window !== 'undefined') {
      this.init();
    }
  }

  public init() {
    this.isDestroyed = false;
    this.startRestPollingEngine();
    this.startSynchronizedMicroTickEngine();
    this.startHeartbeatWatchdog();
    this.attachBrowserLifecycleListeners();
  }

  public addTickListener(cb: LiveTickListener): () => void {
    this.tickListeners.add(cb);
    return () => this.tickListeners.delete(cb);
  }

  public addStatusListener(cb: LiveStatusListener): () => void {
    this.statusListeners.add(cb);
    cb(this.status);
    return () => this.statusListeners.delete(cb);
  }

  public addResyncListener(cb: LiveResyncListener): () => void {
    this.resyncListeners.add(cb);
    return () => this.resyncListeners.delete(cb);
  }

  public getStatus(): LiveFeedStatus {
    return { ...this.status };
  }

  public getLatestPrice(symbol: string): number | undefined {
    const canonical = normalizeAssetSymbol(symbol);
    const asset = findAssetBySymbol(canonical);
    if (asset) {
      const snap = computeSynchronizedTickAtTime(asset, getSynchronizedNowMs());
      this.latestPrices.set(canonical, snap.price);
      return snap.price;
    }
    if (this.latestPrices.has(canonical)) {
      return this.latestPrices.get(canonical);
    }
    return undefined;
  }

  /**
   * Completely unsubscribes and disconnects the active asset polling interval, SSE stream, and in-flight requests
   */
  public unsubscribeActiveSymbol() {
    if (this.activeSymbolPollInterval) {
      clearInterval(this.activeSymbolPollInterval);
      this.activeSymbolPollInterval = null;
    }
    if (this.activeSymbolAbortController) {
      try {
        this.activeSymbolAbortController.abort();
      } catch {
        // ignore abort error
      }
      this.activeSymbolAbortController = null;
    }
    if (this.eventSource) {
      try {
        this.eventSource.close();
      } catch {
        // ignore
      }
      this.eventSource = null;
    }
    if (this.sseRetryTimer) {
      clearTimeout(this.sseRetryTimer);
      this.sseRetryTimer = null;
    }
    this.isTickerPollInFlight = false;
    this.lastSseEventMs = 0;
    this.currentActiveSymbol = null;
  }

  private disableServerApiStreamAndPolling() {
    this.serverApiAvailable = false;
    if (this.eventSource) {
      try {
        this.eventSource.close();
      } catch {
        // ignore
      }
      this.eventSource = null;
    }
    if (this.sseRetryTimer) {
      clearTimeout(this.sseRetryTimer);
      this.sseRetryTimer = null;
    }
    if (this.activeSymbolPollInterval) {
      clearInterval(this.activeSymbolPollInterval);
      this.activeSymbolPollInterval = null;
    }
    if (this.restPollInterval) {
      clearInterval(this.restPollInterval);
      this.restPollInterval = null;
    }
  }

  private isSseHealthy(): boolean {
    if (!this.eventSource) return false;
    if (typeof EventSource !== 'undefined' && this.eventSource.readyState !== EventSource.OPEN) {
      return false;
    }
    return Date.now() - this.lastSseEventMs < 4500;
  }

  /**
   * Sets the currently active symbol & timeframe, connects to the live SSE stream,
   * and immediately fetches the authoritative server snapshot so no manual refresh is needed.
   */
  public setActiveSymbol(symbol: string, timeframeSeconds: number = 60) {
    this.unsubscribeActiveSymbol();
    this.currentActiveSymbol = normalizeAssetSymbol(symbol);
    this.currentTimeframeSeconds = Math.max(5, Number(timeframeSeconds) || 60);
    this.sseRetryCount = 0;
    this.tickerPollBackoff.reset();
    this.snapshotBackoff.reset();

    if (this.currentActiveSymbol && typeof window !== 'undefined') {
      const targetSym = this.currentActiveSymbol;
      const targetTf = this.currentTimeframeSeconds;

      // 1. Immediately sync authoritative snapshot from server (no cache)
      this.syncActiveSymbolSnapshot(targetSym, targetTf).catch(() => {});

      if (this.serverApiAvailable !== false) {
        // 2. Connect to unified Server-Sent Events (/api/market/stream) real-time push feed once server JSON API is verified
        if (this.serverApiAvailable === true && isPageVisible()) {
          this.connectServerStream(targetSym, targetTf);
        }

        // 3. Fallback 1.5s active ticker poll ONLY when SSE is not actively streaming & tab is visible
        this.activeSymbolPollInterval = setInterval(() => {
          if (
            !this.isDestroyed &&
            isPageVisible() &&
            this.currentActiveSymbol === targetSym &&
            this.serverApiAvailable !== false &&
            !this.isSseHealthy()
          ) {
            this.pollActiveSymbolFromServerProxy(targetSym);
          }
        }, 1500);
      }
    }
  }

  /**
   * Connects to `/api/market/stream` (SSE) to receive live server ticks and heartbeats in real time.
   */
  private connectServerStream(symbol: string, timeframeSeconds: number) {
    if (
      typeof window === 'undefined' ||
      typeof EventSource === 'undefined' ||
      this.isDestroyed ||
      !isPageVisible() ||
      this.serverApiAvailable === false
    ) {
      return;
    }
    if (this.eventSource) {
      try {
        this.eventSource.close();
      } catch {
        // ignore
      }
      this.eventSource = null;
    }

    try {
      const url = `/api/market/stream?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(
        String(timeframeSeconds)
      )}&_t=${Date.now()}`;
      const es = new EventSource(url);
      this.eventSource = es;

      es.addEventListener('init', (event: MessageEvent) => {
        if (this.isDestroyed || this.currentActiveSymbol !== symbol) return;
        try {
          const data = JSON.parse(event.data);
          if (data?.serverTime) {
            setServerTimeOffset(Number(data.serverTime));
          }
          const nowWall = Date.now();
          this.lastServerHeartbeatMs = nowWall;
          this.lastSseEventMs = nowWall;
          const asset = findAssetBySymbol(symbol);
          const freshCandles = syncAssetStoreWithServerTime(
            asset,
            timeframeSeconds,
            data?.serverTime,
            Number(data?.price)
          );
          const livePrice = Number(data?.price) || freshCandles[freshCandles.length - 1]?.close || asset.basePrice;
          this.dispatchTick({
            symbol,
            price: livePrice,
            prevPrice: Number(data?.prevPrice) || livePrice,
            timestamp: getSynchronizedNowMs(),
            serverTime: data?.serverTime,
            activeCandle: data?.activeCandle,
            source: 'server_stream',
          });
          this.notifyResyncListeners({
            symbol,
            timeframeSeconds,
            price: livePrice,
            prevPrice: Number(data?.prevPrice) || livePrice,
            serverTime: Number(data?.serverTime) || getSynchronizedNowMs(),
            activeCandle: data?.activeCandle,
            candles: freshCandles,
          });
        } catch {
          // ignore malformed init payload
        }
      });

      es.addEventListener('tick', (event: MessageEvent) => {
        if (this.isDestroyed || this.currentActiveSymbol !== symbol || !isPageVisible()) return;
        try {
          const data = JSON.parse(event.data);
          if (data?.serverTime) {
            setServerTimeOffset(Number(data.serverTime));
          }
          const nowWall = Date.now();
          this.lastServerHeartbeatMs = nowWall;
          this.lastSseEventMs = nowWall;
          const livePrice = Number(data?.price);
          if (!Number.isNaN(livePrice) && livePrice > 0) {
            this.dispatchTick({
              symbol,
              price: livePrice,
              prevPrice: this.latestPrices.get(symbol) || livePrice,
              timestamp: getSynchronizedNowMs(),
              serverTime: data?.serverTime,
              activeCandle: data?.activeCandle,
              source: 'server_stream',
            });
          }
        } catch {
          // ignore malformed tick
        }
      });

      es.addEventListener('heartbeat', (event: MessageEvent) => {
        if (this.isDestroyed) return;
        try {
          const data = JSON.parse(event.data);
          if (data?.serverTime) {
            setServerTimeOffset(Number(data.serverTime));
          }
          const nowWall = Date.now();
          this.lastServerHeartbeatMs = nowWall;
          this.lastSseEventMs = nowWall;
          this.updateStatus({
            binanceStatus: 'connected',
            forexStatus: 'synchronized',
            lastHeartbeatTime: this.lastServerHeartbeatMs,
          });
        } catch {
          // ignore
        }
      });

      es.onopen = () => {
        this.sseRetryCount = 0;
        const nowWall = Date.now();
        this.lastServerHeartbeatMs = nowWall;
        this.lastSseEventMs = nowWall;
      };

      es.onerror = () => {
        // Explicitly close EventSource on error/EOF to halt browser native uncontrolled retry loops
        try {
          es.close();
        } catch {
          // ignore
        }
        if (this.eventSource === es) {
          this.eventSource = null;
        }

        if (this.sseRetryCount >= 2) {
          this.updateStatus({
            binanceStatus: 'fallback',
            forexStatus: 'synchronized',
          });
        }

        // Controlled exponential backoff capped at 30s (paused when hidden)
        if (
          !this.isDestroyed &&
          isPageVisible() &&
          this.serverApiAvailable === true &&
          this.currentActiveSymbol === symbol &&
          !this.sseRetryTimer &&
          this.sseRetryCount < 5
        ) {
          const delay =
            this.sseRetryCount === 0
              ? 2000
              : Math.min(30000, 3000 * Math.pow(2, Math.min(3, this.sseRetryCount - 1)));
          this.sseRetryCount++;
          this.sseRetryTimer = setTimeout(() => {
            this.sseRetryTimer = null;
            if (
              !this.isDestroyed &&
              isPageVisible() &&
              this.serverApiAvailable === true &&
              this.currentActiveSymbol === symbol &&
              !this.eventSource
            ) {
              this.connectServerStream(symbol, timeframeSeconds);
            }
          }, delay);
        }
      };
    } catch {
      // Fallback to REST polling if EventSource is unavailable
    }
  }

  /**
   * Fetches the authoritative server market snapshot (`/api/market/snapshot`) with timeout & backoff,
   * aligns the local server clock offset, rebuilds the deterministic candle state, and notifies subscribers.
   */
  public async syncActiveSymbolSnapshot(
    symbol?: string,
    timeframeSeconds?: number
  ): Promise<LiveMarketResyncPayload | null> {
    const targetSymbol = normalizeAssetSymbol(symbol || this.currentActiveSymbol || 'EUR/USD (OTC)');
    const targetTf = Math.max(5, Number(timeframeSeconds || this.currentTimeframeSeconds || 60));
    const asset = findAssetBySymbol(targetSymbol);
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (
      !this.isSnapshotSyncInFlight &&
      typeof fetch !== 'undefined' &&
      this.serverApiAvailable !== false &&
      this.snapshotBackoff.canAttempt()
    ) {
      this.isSnapshotSyncInFlight = true;
      try {
        const res = await fetchJsonWithTimeout<{
          ok?: boolean;
          price?: number;
          prevPrice?: number;
          serverTime?: number;
          activeCandle?: Candle;
        }>(
          `/api/market/snapshot?symbol=${encodeURIComponent(targetSymbol)}&timeframe=${encodeURIComponent(
            String(targetTf)
          )}&count=250&_t=${Date.now()}`,
          { timeoutMs: 4500 }
        );

        if (res.status === 404 || res.isHtmlFallback) {
          this.disableServerApiStreamAndPolling();
        } else if (res.ok && res.data?.ok) {
          this.snapshotBackoff.recordSuccess();
          this.serverApiAvailable = true;
          if (this.currentActiveSymbol === targetSymbol && !this.eventSource && isPageVisible()) {
            this.connectServerStream(targetSymbol, targetTf);
          }
          const rttMs = Math.max(
            4,
            Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs)
          );
          const estimatedServerNow = Number(res.data.serverTime || Date.now()) + Math.round(rttMs / 2);
          setServerTimeOffset(estimatedServerNow);
          this.lastServerHeartbeatMs = Date.now();

          const authoritativePrice = Number(res.data.price);
          const syncedCandles = syncAssetStoreWithServerTime(
            asset,
            targetTf,
            estimatedServerNow,
            authoritativePrice
          );
          const finalPrice =
            !Number.isNaN(authoritativePrice) && authoritativePrice > 0
              ? authoritativePrice
              : syncedCandles[syncedCandles.length - 1]?.close || asset.basePrice;

          this.dispatchTick({
            symbol: targetSymbol,
            price: finalPrice,
            prevPrice: Number(res.data.prevPrice) || finalPrice,
            timestamp: getSynchronizedNowMs(),
            serverTime: estimatedServerNow,
            activeCandle: res.data.activeCandle,
            source: 'server_sync',
          });

          this.updateStatus({
            binanceStatus: 'connected',
            forexStatus: 'synchronized',
            latencyMs: rttMs,
            lastTickTime: Date.now(),
            lastHeartbeatTime: this.lastServerHeartbeatMs,
          });

          const payload: LiveMarketResyncPayload = {
            symbol: targetSymbol,
            timeframeSeconds: targetTf,
            price: finalPrice,
            prevPrice: Number(res.data.prevPrice) || finalPrice,
            serverTime: estimatedServerNow,
            activeCandle: syncedCandles[syncedCandles.length - 1],
            candles: syncedCandles,
          };
          this.notifyResyncListeners(payload);
          return payload;
        } else if (!res.aborted) {
          this.snapshotBackoff.recordFailure();
        }
      } catch {
        this.snapshotBackoff.recordFailure();
      } finally {
        this.isSnapshotSyncInFlight = false;
      }
    }

    const syncedNow = getSynchronizedNowMs();
    const fallbackCandles = syncAssetStoreWithServerTime(asset, targetTf, syncedNow);
    const fallbackPrice = fallbackCandles[fallbackCandles.length - 1]?.close || asset.basePrice;
    const payload: LiveMarketResyncPayload = {
      symbol: targetSymbol,
      timeframeSeconds: targetTf,
      price: fallbackPrice,
      prevPrice: fallbackCandles[fallbackCandles.length - 1]?.open || fallbackPrice,
      serverTime: syncedNow,
      activeCandle: fallbackCandles[fallbackCandles.length - 1],
      candles: fallbackCandles,
    };
    this.notifyResyncListeners(payload);
    return payload;
  }

  /**
   * Automatic Heartbeat & Reconnection Watchdog:
   * Monitors connection health every 5 seconds while tab is visible.
   */
  private startHeartbeatWatchdog() {
    if (this.heartbeatWatchdogInterval) clearInterval(this.heartbeatWatchdogInterval);

    this.heartbeatWatchdogInterval = setInterval(() => {
      if (
        this.isDestroyed ||
        typeof window === 'undefined' ||
        !isPageVisible() ||
        this.serverApiAvailable === false
      ) {
        return;
      }
      const elapsedSinceHeartbeat = Date.now() - this.lastServerHeartbeatMs;
      if (elapsedSinceHeartbeat > 12000 && this.snapshotBackoff.canAttempt()) {
        this.reconnectAndCatchUp();
      }
    }, 5000);
  }

  private attachBrowserLifecycleListeners() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    this.boundVisibilityHandler = () => {
      if (this.isDestroyed) return;
      if (document.visibilityState === 'hidden') {
        // Close SSE stream cleanly while tab is hidden to save network & CPU
        if (this.eventSource) {
          try {
            this.eventSource.close();
          } catch {
            // ignore
          }
          this.eventSource = null;
        }
        if (this.sseRetryTimer) {
          clearTimeout(this.sseRetryTimer);
          this.sseRetryTimer = null;
        }
        if (this.activeSymbolAbortController) {
          try {
            this.activeSymbolAbortController.abort();
          } catch {
            // ignore
          }
          this.activeSymbolAbortController = null;
        }
      } else if (document.visibilityState === 'visible') {
        this.sseRetryCount = 0;
        this.restPollBackoff.reset();
        this.tickerPollBackoff.reset();
        this.snapshotBackoff.reset();
        this.reconnectAndCatchUp();
      }
    };
    this.boundOnlineHandler = () => {
      if (!this.isDestroyed && isPageVisible()) {
        this.sseRetryCount = 0;
        this.restPollBackoff.reset();
        this.tickerPollBackoff.reset();
        this.snapshotBackoff.reset();
        this.reconnectAndCatchUp();
      }
    };

    this.boundPageShowHandler = (event: PageTransitionEvent) => {
      if (event.persisted && !this.isDestroyed) {
        this.sseRetryCount = 0;
        this.restPollBackoff.reset();
        this.tickerPollBackoff.reset();
        this.snapshotBackoff.reset();
        this.reconnectAndCatchUp();
      }
    };
    this.boundResumeHandler = () => {
      if (!this.isDestroyed && isPageVisible()) {
        this.sseRetryCount = 0;
        this.restPollBackoff.reset();
        this.tickerPollBackoff.reset();
        this.snapshotBackoff.reset();
        this.reconnectAndCatchUp();
      }
    };

    document.addEventListener('visibilitychange', this.boundVisibilityHandler);
    window.addEventListener('online', this.boundOnlineHandler);
    window.addEventListener('pageshow', this.boundPageShowHandler);
    window.addEventListener(WORKSPACE_RESUME_EVENT, this.boundResumeHandler);
  }

  /**
   * Forces a debounced reconnection of the real-time stream and catches up the chart state.
   */
  public reconnectAndCatchUp() {
    if (this.isDestroyed || !isPageVisible()) return;
    const now = Date.now();
    if (now - this.lastReconnectMs < 5000) {
      return;
    }
    this.lastReconnectMs = now;
    this.reconnectCount += 1;
    this.lastServerHeartbeatMs = now;

    const activeSym = this.currentActiveSymbol || 'EUR/USD (OTC)';
    const activeTf = this.currentTimeframeSeconds || 60;

    this.updateStatus({
      binanceStatus: 'connected',
      forexStatus: 'synchronized',
      reconnectCount: this.reconnectCount,
      lastHeartbeatTime: this.lastServerHeartbeatMs,
    });

    if (typeof window !== 'undefined' && this.currentActiveSymbol && this.serverApiAvailable === true) {
      this.connectServerStream(activeSym, activeTf);
    }
    this.syncActiveSymbolSnapshot(activeSym, activeTf).catch(() => {});
  }

  public resolveBinanceSymbol(symbol: string): string | null {
    const matched = findAssetBySymbol(symbol);
    if (matched && !matched.category.toLowerCase().includes('crypto')) {
      return null;
    }
    const clean = symbol
      .replace(/\s*\(OTC\)/gi, '')
      .replace(/\//g, '')
      .trim()
      .toUpperCase();
    const fiatPrefixes = ['EUR', 'GBP', 'AUD', 'NZD', 'USD', 'CAD', 'CHF', 'JPY', 'XAU', 'XAG', 'WTI'];
    if (fiatPrefixes.some((fiat) => clean.startsWith(fiat))) {
      return null;
    }
    if (clean.endsWith('USDT')) return clean;
    if (clean.endsWith('USD')) return `${clean}T`;
    return null;
  }

  private startRestPollingEngine() {
    if (this.restPollInterval) clearInterval(this.restPollInterval);

    if (isPageVisible()) {
      this.fetchInitialSnapshots();
    }

    // Throttled 4s background multi-asset sync, paused when tab is hidden
    this.restPollInterval = setInterval(() => {
      if (!this.isDestroyed && isPageVisible() && this.serverApiAvailable !== false) {
        this.fetchInitialSnapshots();
      }
    }, 4000);
  }

  private async pollActiveSymbolFromServerProxy(symbol: string) {
    if (
      this.serverApiAvailable === false ||
      !isPageVisible() ||
      this.isTickerPollInFlight ||
      !this.tickerPollBackoff.canAttempt()
    ) {
      return;
    }
    const canonical = normalizeAssetSymbol(symbol);
    if (this.currentActiveSymbol !== canonical) return;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    this.activeSymbolAbortController = controller;
    this.isTickerPollInFlight = true;

    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const res = await fetchJsonWithTimeout<{
        ok?: boolean;
        price?: number;
        serverTime?: number;
        activeCandle?: Candle;
      }>(
        `/api/market/ticker?symbol=${encodeURIComponent(canonical)}&timeframe=${encodeURIComponent(
          String(this.currentTimeframeSeconds)
        )}&_t=${Date.now()}`,
        {
          timeoutMs: 4000,
          signal: controller?.signal,
        }
      );

      if (res.status === 404 || res.isHtmlFallback) {
        this.disableServerApiStreamAndPolling();
        return;
      }

      if (!res.ok || !res.data) {
        if (!res.aborted) {
          this.tickerPollBackoff.recordFailure();
        }
        return;
      }

      this.tickerPollBackoff.recordSuccess();
      if (this.currentActiveSymbol !== canonical) return;
      const rtt = Math.max(
        4,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs)
      );
      if (res.data.serverTime) {
        setServerTimeOffset(Number(res.data.serverTime) + Math.round(rtt / 2));
      }
      this.lastServerHeartbeatMs = Date.now();
      const rawPrice = Number(res.data.price);
      if (!Number.isNaN(rawPrice) && rawPrice > 0) {
        const now = getSynchronizedNowMs();
        this.dispatchTick({
          symbol: canonical,
          price: rawPrice,
          prevPrice: this.latestPrices.get(canonical) || rawPrice,
          timestamp: now,
          serverTime: res.data.serverTime,
          activeCandle: res.data.activeCandle,
          source: 'server_sync',
        });
      }
    } catch {
      this.tickerPollBackoff.recordFailure();
    } finally {
      this.isTickerPollInFlight = false;
      if (this.activeSymbolAbortController === controller) {
        this.activeSymbolAbortController = null;
      }
    }
  }

  public async fetchInitialSnapshots() {
    if (
      this.serverApiAvailable === false ||
      !isPageVisible() ||
      this.isRestPollInFlight ||
      !this.restPollBackoff.canAttempt()
    ) {
      return;
    }

    this.isRestPollInFlight = true;
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    try {
      const res = await fetchJsonWithTimeout<{
        ok?: boolean;
        serverTime?: number;
        timestamp?: number;
        prices?: Record<string, number>;
      }>(`/api/market/live-prices?_t=${Date.now()}`, { timeoutMs: 4000 });

      if (res.status === 404 || res.isHtmlFallback) {
        this.disableServerApiStreamAndPolling();
        return;
      }

      if (!res.ok || !res.data?.ok || !res.data.prices || typeof res.data.prices !== 'object') {
        if (!res.aborted) {
          this.restPollBackoff.recordFailure();
        }
        return;
      }

      this.restPollBackoff.recordSuccess();
      this.serverApiAvailable = true;
      if (this.currentActiveSymbol && !this.eventSource && isPageVisible()) {
        this.connectServerStream(this.currentActiveSymbol, this.currentTimeframeSeconds);
      }

      const latency = Math.max(
        4,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs)
      );
      if (res.data.serverTime || res.data.timestamp) {
        setServerTimeOffset(Number(res.data.serverTime || res.data.timestamp) + Math.round(latency / 2));
      }
      this.lastServerHeartbeatMs = Date.now();
      const now = getSynchronizedNowMs();

      for (const [sym, priceVal] of Object.entries(res.data.prices)) {
        const numPrice = Number(priceVal);
        if (!Number.isNaN(numPrice) && numPrice > 0) {
          this.latestPrices.set(sym, numPrice);
        }
      }

      // Only dispatch active symbol if SSE is not already pushing fresh ticks
      if (this.currentActiveSymbol && !this.isSseHealthy()) {
        const activePrice = this.latestPrices.get(this.currentActiveSymbol);
        if (activePrice) {
          this.dispatchTick({
            symbol: this.currentActiveSymbol,
            price: activePrice,
            prevPrice: this.prevPrices.get(this.currentActiveSymbol) || activePrice,
            timestamp: now,
            serverTime: res.data.serverTime || res.data.timestamp,
            source: 'server_sync',
          });
        }
      }

      this.updateStatus({
        binanceStatus: 'connected',
        forexStatus: 'synchronized',
        latencyMs: latency,
        lastTickTime: now,
        lastHeartbeatTime: this.lastServerHeartbeatMs,
        activePairsCount: OTC_ASSETS_CATALOG.length,
      });
    } catch {
      this.restPollBackoff.recordFailure();
    } finally {
      this.isRestPollInFlight = false;
    }
  }

  private startSynchronizedMicroTickEngine() {
    if (this.microTickInterval) clearInterval(this.microTickInterval);

    this.microTickInterval = setInterval(() => {
      if (!this.isDestroyed && isPageVisible()) {
        this.generateSynchronizedTicks();
      }
    }, 350);
  }

  private generateSynchronizedTicks() {
    if (!this.currentActiveSymbol) return;
    const now = getSynchronizedNowMs();

    // Step only the currently active symbol cleanly; background assets compute on-demand in O(1) via getLatestPrice()
    const activeAsset = findAssetBySymbol(this.currentActiveSymbol);
    if (activeAsset) {
      const snap = computeSynchronizedTickAtTime(activeAsset, now);
      const prev = this.latestPrices.get(activeAsset.symbol) || snap.price;
      this.dispatchTick({
        symbol: activeAsset.symbol,
        price: snap.price,
        prevPrice: prev,
        timestamp: now,
        source: activeAsset.category.includes('Crypto')
          ? 'binance_rest'
          : activeAsset.category.includes('Commodit')
          ? 'commodities'
          : 'interbank_forex',
      });
    }
  }

  private dispatchTick(tick: LiveMarketTick) {
    this.prevPrices.set(tick.symbol, this.latestPrices.get(tick.symbol) || tick.price);
    this.latestPrices.set(tick.symbol, tick.price);

    this.status.lastTickTime = tick.timestamp;
    this.status.totalTicksReceived++;

    for (const listener of this.tickListeners) {
      try {
        listener(tick);
      } catch {
        // ignore callback error
      }
    }
  }

  private notifyResyncListeners(payload: LiveMarketResyncPayload) {
    for (const listener of this.resyncListeners) {
      try {
        listener(payload);
      } catch {
        // ignore
      }
    }
  }

  private updateStatus(partial: Partial<LiveFeedStatus>) {
    const prev = this.status;
    const nextBinance = partial.binanceStatus ?? prev.binanceStatus;
    const nextForex = partial.forexStatus ?? prev.forexStatus;
    const nextReconnects = partial.reconnectCount ?? prev.reconnectCount;
    const nextPairs = partial.activePairsCount ?? prev.activePairsCount;
    const statusChanged =
      nextBinance !== prev.binanceStatus ||
      nextForex !== prev.forexStatus ||
      nextReconnects !== prev.reconnectCount ||
      nextPairs !== prev.activePairsCount;

    this.status = { ...prev, ...partial };
    if (!statusChanged) return;

    for (const listener of this.statusListeners) {
      try {
        listener(this.status);
      } catch {
        // ignore
      }
    }
  }

  public destroy() {
    this.isDestroyed = true;
    this.unsubscribeActiveSymbol();
    if (this.restPollInterval) {
      clearInterval(this.restPollInterval);
      this.restPollInterval = null;
    }
    if (this.activeSymbolPollInterval) {
      clearInterval(this.activeSymbolPollInterval);
      this.activeSymbolPollInterval = null;
    }
    if (this.microTickInterval) {
      clearInterval(this.microTickInterval);
      this.microTickInterval = null;
    }
    if (this.heartbeatWatchdogInterval) {
      clearInterval(this.heartbeatWatchdogInterval);
      this.heartbeatWatchdogInterval = null;
    }
    if (this.sseRetryTimer) {
      clearTimeout(this.sseRetryTimer);
      this.sseRetryTimer = null;
    }
    if (typeof document !== 'undefined' && this.boundVisibilityHandler) {
      document.removeEventListener('visibilitychange', this.boundVisibilityHandler);
    }
    if (typeof window !== 'undefined' && this.boundOnlineHandler) {
      window.removeEventListener('online', this.boundOnlineHandler);
    }
    if (typeof window !== 'undefined' && this.boundPageShowHandler) {
      window.removeEventListener('pageshow', this.boundPageShowHandler);
    }
    if (typeof window !== 'undefined' && this.boundResumeHandler) {
      window.removeEventListener(WORKSPACE_RESUME_EVENT, this.boundResumeHandler);
    }
    this.tickListeners.clear();
    this.statusListeners.clear();
    this.resyncListeners.clear();
  }
}

// Global Singleton Instance
export const liveMarketFeed = new LiveMarketFeedEngine();

/**
 * Payout and Settlement Calculation Engine
 * Accurately determines binary option outcome based on synchronized live strike price vs close price.
 */
export interface TradeSettlementResult {
  status: 'won' | 'lost' | 'tie';
  pnl: number;
  creditedAmount: number;
  profitPercentage: number;
  strikePrice: number;
  closePrice: number;
}

export function calculateTradeSettlement(params: {
  direction: 'CALL' | 'PUT';
  strikePrice: number;
  closePrice: number;
  investment: number;
  payoutPercentage: number;
}): TradeSettlementResult {
  const { direction, strikePrice, closePrice, investment, payoutPercentage } = params;

  const priceDiff = closePrice - strikePrice;
  const isTie = Math.abs(priceDiff) < 1e-7;

  if (isTie) {
    return {
      status: 'tie',
      pnl: 0,
      creditedAmount: investment,
      profitPercentage: 0,
      strikePrice,
      closePrice,
    };
  }

  const isWin =
    (direction === 'CALL' && priceDiff > 0) ||
    (direction === 'PUT' && priceDiff < 0);

  if (isWin) {
    const profit = Number(((investment * payoutPercentage) / 100).toFixed(2));
    const creditedAmount = Number((investment + profit).toFixed(2));
    return {
      status: 'won',
      pnl: profit,
      creditedAmount,
      profitPercentage: payoutPercentage,
      strikePrice,
      closePrice,
    };
  }

  return {
    status: 'lost',
    pnl: -investment,
    creditedAmount: 0,
    profitPercentage: -100,
    strikePrice,
    closePrice,
  };
}

export function computeAccountWinRate(trades: Array<{ status: 'won' | 'lost' | 'tie' | string }>): number {
  if (!trades || trades.length === 0) return 0;
  const closedTrades = trades.filter((t) => t.status === 'won' || t.status === 'lost' || t.status === 'tie');
  if (closedTrades.length === 0) return 0;
  const wonTrades = closedTrades.filter((t) => t.status === 'won').length;
  return Number(((wonTrades / closedTrades.length) * 100).toFixed(1));
}

/**
 * Locked Trade Execution Guard:
 * Ensures active binary option trades cannot be closed, cancelled, or cashed out prematurely
 * once placed, forcing them to run strictly until full expiration duration is met.
 */
export function isTradeLockedUntilExpiry(
  trade: { status?: string; startTime: number; endTime: number },
  nowMs: number = getSynchronizedNowMs()
): boolean {
  if (trade.status && trade.status !== 'active') return false;
  return nowMs < trade.endTime;
}

export function canSettleTradeAtTime(
  trade: { status?: string; startTime: number; endTime: number },
  nowMs: number = getSynchronizedNowMs()
): { allowed: boolean; remainingMs: number; reason?: string } {
  const remainingMs = Math.max(0, trade.endTime - nowMs);
  if (remainingMs > 0) {
    return {
      allowed: false,
      remainingMs,
      reason: `Trade is locked until expiration (${Math.ceil(remainingMs / 1000)}s remaining). Early closure or cancellation is prohibited.`,
    };
  }
  return {
    allowed: true,
    remainingMs: 0,
  };
}
