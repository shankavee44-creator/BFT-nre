import type { Candle, AssetInfo } from '../types/index.ts';
import { normalizeAssetSymbol, findAssetBySymbol, DEFAULT_ASSETS } from './storage.ts';
import {
  setMarketBroadcastListener,
  appendLiveTick,
  hasMasterHistoryInMemory,
  setServerTimeOffset,
  getSynchronizedNowMs,
  syncAssetStoreWithServerTime,
} from './priceFeedEngine.ts';
import {
  fetchJsonWithTimeout,
  isPageVisible,
  PollBackoffController,
} from './marketFeedResilience.ts';
import { MARKET_NO_CACHE_CONTROL } from './candleResync.ts';

export interface MarketTickPayload {
  symbol: string;
  price: number;
  prevPrice: number;
  timestamp: number;
  serverTime?: number;
  candle?: Candle;
}

export interface MarketSnapshot {
  symbol: string;
  lastPrice: number;
  prevPrice: number;
  updatedAt: number;
  serverTime?: number;
  activeCandle?: Candle;
  candles5s?: Candle[];
  candles?: Candle[];
}

export type MarketTickCallback = (payload: MarketTickPayload) => void;

export class SupabaseMarketSyncEngine {
  private listeners: Set<MarketTickCallback> = new Set();
  private lastBroadcastMs: Record<string, number> = {};
  private latestRemotePrices: Map<string, number> = new Map();
  private serverApiAvailable: boolean = true;
  private isFetchAssetsInFlight = false;
  private fetchAssetsBackoff = new PollBackoffController({ baseDelayMs: 2500, maxDelayMs: 30000 });
  private snapshotBackoff = new PollBackoffController({ baseDelayMs: 2000, maxDelayMs: 30000 });

  constructor() {
    if (typeof window !== 'undefined') {
      setMarketBroadcastListener((payload) => this.broadcastTick(payload));
    }
  }

  /**
   * Kept as a lightweight no-op hook: server price polling is consolidated into
   * `liveMarketFeed` to avoid duplicate `/api/market/live-prices` loops and main-thread stalls.
   */
  public initRealtimeChannel() {
    // Polling is centrally managed by liveMarketFeed with visibility throttling & backoff.
  }

  /**
   * Returns all 268+ synchronized OTC assets and primes lightweight price cache from `/api/market/live-prices`
   * without synchronously building 268 full historical candle stores on the main UI thread.
   */
  public async fetchAllOtcAssets(): Promise<AssetInfo[]> {
    if (!this.serverApiAvailable || !isPageVisible()) return DEFAULT_ASSETS;
    if (this.isFetchAssetsInFlight || !this.fetchAssetsBackoff.canAttempt()) {
      return DEFAULT_ASSETS;
    }

    this.isFetchAssetsInFlight = true;
    try {
      const res = await fetchJsonWithTimeout<{
        ok?: boolean;
        serverTime?: number;
        timestamp?: number;
        prices?: Record<string, number>;
      }>(`/api/market/live-prices?_t=${Date.now()}`, {
        timeoutMs: 4000,
        cache: 'no-store',
        headers: {
          'Cache-Control': MARKET_NO_CACHE_CONTROL,
          Pragma: 'no-cache',
        },
      });

      if (res.status === 404 || res.isHtmlFallback) {
        this.serverApiAvailable = false;
        return DEFAULT_ASSETS;
      }

      if (!res.ok || !res.data?.ok || !res.data.prices) {
        this.fetchAssetsBackoff.recordFailure();
        return DEFAULT_ASSETS;
      }

      this.fetchAssetsBackoff.recordSuccess();
      const responseServerTime = Number(res.data.serverTime || res.data.timestamp);
      if (Number.isFinite(responseServerTime) && responseServerTime > 0) {
        setServerTimeOffset(responseServerTime);
      }

      const tickTs = Number.isFinite(responseServerTime) && responseServerTime > 0
        ? responseServerTime
        : getSynchronizedNowMs();
      for (const [sym, priceVal] of Object.entries(res.data.prices)) {
        const livePrice = Number(priceVal);
        if (!Number.isNaN(livePrice) && livePrice > 0) {
          this.latestRemotePrices.set(sym, livePrice);
          // Only update an asset's candle store if the user has already opened that asset in memory
          const canonical = normalizeAssetSymbol(sym);
          if (hasMasterHistoryInMemory(canonical)) {
            const asset = findAssetBySymbol(canonical);
            if (asset) {
              appendLiveTick(asset, livePrice, true, tickTs);
            }
          }
        }
      }
    } catch {
      this.fetchAssetsBackoff.recordFailure();
    } finally {
      this.isFetchAssetsInFlight = false;
    }
    return DEFAULT_ASSETS;
  }

  /**
   * Synchronizes asset updates via live server state.
   */
  public initGlobalMarketSync(_onUpdate?: (asset: Partial<AssetInfo>) => void) {
    this.initRealtimeChannel();
  }

  /**
   * Register a subscriber callback for synchronized live market ticks
   */
  public subscribeTicks(callback: MarketTickCallback): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  /**
   * Dispatches a live market price tick to local subscribers
   */
  public async broadcastTick(payload: MarketTickPayload): Promise<void> {
    const symKey = normalizeAssetSymbol(payload.symbol);
    const now = getSynchronizedNowMs();

    this.latestRemotePrices.set(symKey, payload.price);
    this.notifySubscribers(payload);
    this.lastBroadcastMs[symKey] = now;
  }

  /**
   * Returns cached remote price if present without triggering synchronous candle synthesis.
   */
  public getCachedPrice(symbol: string): number | undefined {
    return this.latestRemotePrices.get(normalizeAssetSymbol(symbol)) ?? this.latestRemotePrices.get(symbol);
  }

  private notifySubscribers(payload: MarketTickPayload) {
    this.listeners.forEach((listener) => {
      try {
        listener(payload);
      } catch {
        // ignore listener error
      }
    });
  }

  /**
   * No-op or lightweight persistence
   */
  public async persistSnapshotToSupabase(_payload: MarketTickPayload): Promise<void> {
    // Handled by backend server memory cache
  }

  /**
   * Fetches latest synchronized market state snapshot from `/api/market/snapshot` (with timeout & backoff)
   */
  public async fetchMarketSnapshot(symbol: string, timeframeSeconds: number = 60): Promise<MarketSnapshot | null> {
    if (!this.serverApiAvailable || !this.snapshotBackoff.canAttempt()) {
      return null;
    }

    const canonical = normalizeAssetSymbol(symbol);
    const asset = findAssetBySymbol(canonical);
    try {
      const res = await fetchJsonWithTimeout<{
        ok?: boolean;
        price?: number;
        prevPrice?: number;
        serverTime?: number;
        activeCandle?: Candle;
      }>(
        `/api/market/snapshot?symbol=${encodeURIComponent(canonical)}&timeframe=${encodeURIComponent(
          String(timeframeSeconds)
        )}&count=250&_t=${Date.now()}`,
        { timeoutMs: 4500 }
      );

      if (res.status === 404 || res.isHtmlFallback) {
        this.serverApiAvailable = false;
        return null;
      }

      if (res.ok && res.data) {
        const price = Number(res.data.price);
        if (!Number.isNaN(price) && price > 0) {
          this.snapshotBackoff.recordSuccess();
          if (res.data.serverTime) {
            setServerTimeOffset(Number(res.data.serverTime));
          }
          const syncedCandles = syncAssetStoreWithServerTime(
            asset,
            timeframeSeconds,
            res.data.serverTime,
            price
          );
          return {
            symbol: canonical,
            lastPrice: price,
            prevPrice: Number(res.data.prevPrice) || price,
            updatedAt: getSynchronizedNowMs(),
            serverTime: Number(res.data.serverTime) || getSynchronizedNowMs(),
            activeCandle: res.data.activeCandle,
            candles: syncedCandles,
          };
        }
      }
      this.snapshotBackoff.recordFailure();
    } catch {
      this.snapshotBackoff.recordFailure();
    }
    return null;
  }

  /**
   * Cleans up resources
   */
  public cleanup() {
    this.listeners.clear();
  }
}

export const supabaseMarketSync = new SupabaseMarketSyncEngine();
