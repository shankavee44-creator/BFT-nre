import { OTC_ASSETS_CATALOG } from './otcAssetsCatalog';
import {
  computeSynchronizedTickAtTime,
  generateDeterministicTimeframeCandles,
} from './priceFeedEngine';
import { findAssetBySymbol, normalizeAssetSymbol } from './storage';
import { MARKET_NO_CACHE_CONTROL } from './candleResync';
import type { Candle } from '../types';

export const MARKET_FEED_SOURCE = 'synchronized_global_realtime_engine';

export const DEFAULT_MARKET_FOREX_RATES: Record<string, number> = {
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

export interface MarketSnapshotResponse {
  ok: true;
  serverTime: number;
  timestamp: number;
  symbol: string;
  timeframeSeconds: number;
  price: number;
  prevPrice: number;
  activeCandle: Candle;
  candles: Candle[];
  source: string;
}

export interface MarketTickerResponse {
  ok: true;
  symbol: string;
  price: number;
  prevPrice: number;
  activeCandle: Candle;
  timestamp: number;
  serverTime: number;
  source: string;
}

export interface MarketLivePricesResponse {
  ok: true;
  timestamp: number;
  serverTime: number;
  source: string;
  prices: Record<string, number>;
  forexRates: Record<string, number>;
}

/**
 * Sanitizes untrusted query symbol parameters before resolving against the asset catalog.
 */
export function sanitizeMarketSymbol(rawSymbol?: string | null): string {
  const cleaned = String(rawSymbol ?? '')
    .replace(/[\r\n\t\0]/g, '')
    .trim()
    .slice(0, 40);
  return cleaned || 'EUR/USD (OTC)';
}

/**
 * Parses timeframe query strings ("5", "60", "5s", "1m", "15m", "1h", "1D")
 * and clamps strictly into [5, 86400] seconds.
 */
export function parseMarketTimeframeSeconds(rawTimeframe?: string | number | null): number {
  if (typeof rawTimeframe === 'number' && Number.isFinite(rawTimeframe) && rawTimeframe > 0) {
    return Math.max(5, Math.min(86400, Math.round(rawTimeframe)));
  }
  const raw = String(rawTimeframe ?? '60').trim();
  if (!raw) return 60;

  const numeric = Number(raw);
  if (Number.isFinite(numeric) && numeric > 0) {
    return Math.max(5, Math.min(86400, Math.round(numeric)));
  }

  const lower = raw.toLowerCase();
  let seconds = 60;
  if (lower.endsWith('s')) {
    seconds = parseInt(lower, 10) || 60;
  } else if (lower.endsWith('m')) {
    seconds = (parseInt(lower, 10) || 1) * 60;
  } else if (lower.endsWith('h')) {
    seconds = (parseInt(lower, 10) || 1) * 3600;
  } else if (lower === '1d' || lower === 'd') {
    seconds = 86400;
  }
  return Math.max(5, Math.min(86400, seconds));
}

/**
 * Parses candle count and clamps strictly into [10, 1500] to protect edge CPU/memory budgets.
 */
export function parseMarketCandleCount(rawCount?: string | number | null, fallback = 250): number {
  const parsed = Number(rawCount);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return Math.max(10, Math.min(1500, fallback));
  }
  return Math.max(10, Math.min(1500, Math.floor(parsed)));
}

const LIVE_PRICES_CACHE_BUCKET_MS = 250;
let cachedLivePricesBucket = -1;
let cachedLivePricesMap: Record<string, number> | null = null;
let cachedLivePricesJson: string | null = null;

/**
 * Builds the full live prices dictionary across all catalog assets (including clean + USDT aliases).
 * Reuses computed asset ticks within the same 250ms bucket to protect Worker/server CPU budgets.
 */
export function buildMarketLivePricesPayload(nowMs: number = Date.now()): MarketLivePricesResponse {
  const bucket = Math.floor(nowMs / LIVE_PRICES_CACHE_BUCKET_MS);
  let prices: Record<string, number>;

  if (cachedLivePricesBucket === bucket && cachedLivePricesMap) {
    prices = cachedLivePricesMap;
  } else {
    prices = {};
    for (const asset of OTC_ASSETS_CATALOG) {
      const snap = computeSynchronizedTickAtTime(asset, nowMs);
      prices[asset.symbol] = snap.price;
      const clean = asset.symbol.replace(/\s*\(OTC\)/i, '').trim();
      prices[clean] = snap.price;
      if (clean.endsWith('/USD')) {
        prices[`${clean}T`] = snap.price;
      }
    }
    cachedLivePricesBucket = bucket;
    cachedLivePricesMap = prices;
    cachedLivePricesJson = null;
  }

  return {
    ok: true,
    timestamp: nowMs,
    serverTime: nowMs,
    source: MARKET_FEED_SOURCE,
    prices,
    forexRates: { ...DEFAULT_MARKET_FOREX_RATES },
  };
}

/**
 * Returns pre-serialized JSON for `/api/market/live-prices`, cached per 250ms bucket.
 */
export function getCachedLivePricesJson(nowMs: number = Date.now()): string {
  const bucket = Math.floor(nowMs / LIVE_PRICES_CACHE_BUCKET_MS);
  if (cachedLivePricesBucket === bucket && cachedLivePricesJson) {
    return cachedLivePricesJson;
  }
  const payload = buildMarketLivePricesPayload(nowMs);
  cachedLivePricesJson = JSON.stringify(payload);
  return cachedLivePricesJson;
}

/**
 * Builds an authoritative deterministic market snapshot for any requested asset and timeframe.
 */
export function buildMarketSnapshotPayload(
  rawSymbol?: string | null,
  rawTimeframe?: string | number | null,
  rawCount?: string | number | null,
  nowMs: number = Date.now()
): MarketSnapshotResponse {
  const sanitized = sanitizeMarketSymbol(rawSymbol);
  const canonical = normalizeAssetSymbol(sanitized);
  const asset = findAssetBySymbol(canonical);
  const tfSec = parseMarketTimeframeSeconds(rawTimeframe);
  const count = parseMarketCandleCount(rawCount, 250);

  const snap5s = computeSynchronizedTickAtTime(asset, nowMs);
  const candles = generateDeterministicTimeframeCandles(asset, tfSec, count, snap5s.price, nowMs);
  const activeCandle = candles[candles.length - 1];

  return {
    ok: true,
    serverTime: nowMs,
    timestamp: nowMs,
    symbol: asset.symbol,
    timeframeSeconds: tfSec,
    price: snap5s.price,
    prevPrice: activeCandle?.open ?? snap5s.open,
    activeCandle,
    candles,
    source: MARKET_FEED_SOURCE,
  };
}

/**
 * Builds a lightweight live ticker payload for a single symbol.
 */
export function buildMarketTickerPayload(
  rawSymbol?: string | null,
  rawTimeframe?: string | number | null,
  nowMs: number = Date.now()
): MarketTickerResponse {
  const snap = buildMarketSnapshotPayload(rawSymbol, rawTimeframe, 10, nowMs);
  return {
    ok: true,
    symbol: snap.symbol,
    price: snap.price,
    prevPrice: snap.prevPrice,
    activeCandle: snap.activeCandle,
    timestamp: snap.serverTime,
    serverTime: snap.serverTime,
    source: snap.source,
  };
}

/**
 * Creates an edge-safe Server-Sent Events (SSE) Response for `/api/market/stream`
 * that emits `init`, periodic `tick`, and `heartbeat` events and cleanly terminates
 * on client disconnect or after a bounded duration to remain Cloudflare Workers friendly.
 */
export function createMarketStreamResponse(
  request: Request,
  rawSymbol?: string | null,
  rawTimeframe?: string | number | null,
  corsHeaders: Record<string, string> = {},
  options?: { maxDurationMs?: number; tickIntervalMs?: number }
): Response {
  const symbol = sanitizeMarketSymbol(rawSymbol);
  const tfSec = parseMarketTimeframeSeconds(rawTimeframe);
  const maxDurationMs = Math.max(1000, Math.min(28000, options?.maxDurationMs ?? 25000));
  const tickIntervalMs = Math.max(250, Math.min(5000, options?.tickIntervalMs ?? 500));
  const textEncoder = new TextEncoder();

  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const cleanup = () => {
    closed = true;
    if (tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const safeEnqueue = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(textEncoder.encode(chunk));
        } catch {
          cleanup();
        }
      };

      const safeClose = () => {
        if (closed) return;
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      if (request.signal) {
        if (request.signal.aborted) {
          safeClose();
          return;
        }
        request.signal.addEventListener('abort', safeClose, { once: true });
      }

      // Send initial snapshot immediately with monotonic sequence seed
      let streamSeq = 1;
      const initSnap = buildMarketSnapshotPayload(symbol, tfSec, 150, Date.now());
      safeEnqueue(
        `retry: 1500\nevent: init\ndata: ${JSON.stringify({ ...initSnap, seq: streamSeq })}\n\n`
      );

      let tickCount = 0;
      tickTimer = setInterval(() => {
        if (closed) return;
        tickCount += 1;
        streamSeq += 1;
        const now = Date.now();
        const ticker = buildMarketTickerPayload(symbol, tfSec, now);
        safeEnqueue(
          `event: tick\ndata: ${JSON.stringify({
            symbol: ticker.symbol,
            price: ticker.price,
            prevPrice: ticker.prevPrice,
            activeCandle: ticker.activeCandle,
            serverTime: ticker.serverTime,
            seq: streamSeq,
          })}\n\n`
        );
        if (tickCount % 4 === 0) {
          safeEnqueue(`event: heartbeat\ndata: ${JSON.stringify({ serverTime: now, seq: streamSeq })}\n\n`);
        }
      }, tickIntervalMs);

      closeTimer = setTimeout(safeClose, maxDurationMs);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': MARKET_NO_CACHE_CONTROL,
      Pragma: 'no-cache',
      Expires: '0',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...corsHeaders,
    },
  });
}

/**
 * Handles all `/api/market/*` endpoints directly without requiring database access.
 * Returns `null` if the request path is not a market endpoint.
 */
export function tryHandleMarketApiRequest(
  request: Request,
  rawPath: string,
  method: string,
  corsHeaders: Record<string, string>
): Response | null {
  if (!rawPath.startsWith('/api/market/')) {
    return null;
  }

  const noCacheJsonHeaders: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': MARKET_NO_CACHE_CONTROL,
    Pragma: 'no-cache',
    Expires: '0',
    ...corsHeaders,
  };

  if (method !== 'GET') {
    return new Response(
      JSON.stringify({
        ok: false,
        error: `Method ${method} not allowed on ${rawPath}. Use GET.`,
      }),
      {
        status: 405,
        headers: {
          ...noCacheJsonHeaders,
          Allow: 'GET, OPTIONS',
        },
      }
    );
  }

  const url = new URL(request.url);
  const symbolParam = url.searchParams.get('symbol') || url.searchParams.get('asset');
  const timeframeParam = url.searchParams.get('timeframe') || url.searchParams.get('tf');
  const countParam = url.searchParams.get('count') || url.searchParams.get('limit');

  if (rawPath === '/api/market/live-prices' || rawPath === '/api/market/prices') {
    const json = getCachedLivePricesJson(Date.now());
    return new Response(json, {
      status: 200,
      headers: noCacheJsonHeaders,
    });
  }

  if (rawPath === '/api/market/ticker' || rawPath === '/api/market/price') {
    const payload = buildMarketTickerPayload(symbolParam, timeframeParam, Date.now());
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: noCacheJsonHeaders,
    });
  }

  if (rawPath === '/api/market/snapshot' || rawPath === '/api/market/candles') {
    const payload = buildMarketSnapshotPayload(symbolParam, timeframeParam, countParam, Date.now());
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: noCacheJsonHeaders,
    });
  }

  if (rawPath === '/api/market/stream') {
    return createMarketStreamResponse(request, symbolParam, timeframeParam, corsHeaders);
  }

  return null;
}
