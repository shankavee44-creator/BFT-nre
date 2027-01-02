import type { Candle, AssetInfo } from '../types/index.ts';
import {
  findAssetBySymbol,
  normalizeAssetSymbol,
  saveAssetHistoryToStorage,
  loadSelectedAssetSymbol,
} from './storage.ts';

// Listener pattern to break circular dependency with supabaseMarketSync
type BroadcastCallback = (payload: { symbol: string; price: number; prevPrice: number; timestamp: number }) => void;
let broadcastListener: BroadcastCallback | null = null;

export function setMarketBroadcastListener(callback: BroadcastCallback) {
  broadcastListener = callback;
}

/**
 * Authoritative Server Clock Offset Synchronization
 * Ensures all connected clients compute ticks and candle buckets against the identical live server UTC clock,
 * even if a user's local device clock is slightly ahead or behind.
 */
let serverTimeOffsetMs = 0;
let lastServerTimeSyncMs = 0;

export function setServerTimeOffset(serverTimestampMs: number, clientReferenceMs: number = Date.now()): void {
  if (typeof serverTimestampMs !== 'number' || !Number.isFinite(serverTimestampMs) || serverTimestampMs <= 0) {
    return;
  }
  const offset = serverTimestampMs - clientReferenceMs;
  // Ignore implausible clock offsets (> 24 hours) caused by malformed payloads
  if (Math.abs(offset) < 86400 * 1000) {
    serverTimeOffsetMs = offset;
    lastServerTimeSyncMs = clientReferenceMs;
  }
}

export function getServerTimeOffsetMs(): number {
  return serverTimeOffsetMs;
}

export function getLastServerTimeSyncMs(): number {
  return lastServerTimeSyncMs;
}

export function getSynchronizedNowMs(): number {
  return Date.now() + serverTimeOffsetMs;
}

export type MarketRegime =
  | 'bullish_trend'
  | 'bearish_trend'
  | 'consolidation'
  | 'volatile_breakout'
  | 'mean_reverting';

export interface AssetMarketState {
  symbol: string;
  category: string;
  baseTicks: Candle[]; // Granular 5s candles
  timeframeSeries: Map<number, Candle[]>; // Cached organic candle series per timeframe (5s..4h)
  lastPrice: number;
  prevPrice: number;
  momentum: number;
  volatilityRegime: number;
  tickCounter: number;
  regime: MarketRegime;
  regimeTicksRemaining: number;
  regimeIntensity: number;
  phaseOffset: number;
  primaryFrequency: number;
  secondaryFrequency: number;
  dynamicSupport: number;
  dynamicResistance: number;
  seed: number;
}

const masterStores: Map<string, AssetMarketState> = new Map();

// Global Anchor Epoch: Jan 1, 2024 00:00:00 UTC (1704067200000 ms)
const GLOBAL_EPOCH = 1704067200000;

export const INITIAL_CANDLE_HISTORY_COUNT = 2500;
export const MAX_CANDLE_HISTORY_CAPACITY = 10000;

// Multi-octave timescales (in seconds) for time-invariant global fractal price trajectory
const GLOBAL_OCTAVE_PERIODS_SEC = [5, 15, 30, 60, 180, 300, 900, 1800, 3600] as const;

/**
 * Fast 32-bit FNV-1a hash of asset symbol or string to derive deterministic seeds.
 */
function hashSymbol(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Allocation-free 32-bit deterministic integer mixer for hot candle/tick evaluation loops.
 */
function mixHash(seed: number, a: number, b: number, c: number = 0): number {
  let h = (seed ^ Math.imul(a | 0, 374761393)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = (h ^ Math.imul(b | 0, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  if (c !== 0) {
    h = (h ^ Math.imul(c | 0, 2246822519)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  }
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Get category-specific volatility and behavior multipliers tailored to each asset class.
 */
function getCategoryParameters(category: string, symbol: string = '') {
  const cat = (category || '').toLowerCase();
  const sym = (symbol || '').toLowerCase();

  const isVolatileFx =
    sym.includes('jpy') ||
    sym.includes('gbp') ||
    sym.includes('mxn') ||
    sym.includes('brl') ||
    sym.includes('try') ||
    sym.includes('zar');

  if (cat.includes('crypto')) {
    return {
      volMultiplier: 2.85,
      trendLengthMin: 20,
      trendLengthMax: 65,
      breakoutChance: 0.32,
      jumpChance: 0.08,
      wickMultiplier: 1.45,
      maxRunCandles: 7,
    };
  }
  if (cat.includes('commodit')) {
    return {
      volMultiplier: sym.includes('xau') || sym.includes('wti') || sym.includes('cocoa') ? 2.1 : 1.65,
      trendLengthMin: 30,
      trendLengthMax: 85,
      breakoutChance: 0.24,
      jumpChance: 0.06,
      wickMultiplier: 1.30,
      maxRunCandles: 6,
    };
  }
  if (cat.includes('stock')) {
    return {
      volMultiplier: sym.includes('tsla') || sym.includes('nvda') || sym.includes('mstr') || sym.includes('coin') ? 2.2 : 1.55,
      trendLengthMin: 25,
      trendLengthMax: 75,
      breakoutChance: 0.22,
      jumpChance: 0.05,
      wickMultiplier: 1.25,
      maxRunCandles: 5,
    };
  }
  return {
    volMultiplier: isVolatileFx ? 1.35 : 1.0,
    trendLengthMin: 30,
    trendLengthMax: 85,
    breakoutChance: 0.16,
    jumpChance: 0.03,
    wickMultiplier: 1.10,
    maxRunCandles: 5,
  };
}

/**
 * All timeframes align strictly to clean UTC epoch boundaries:
 * `Math.floor(timestampMs / timeframeMs) * timeframeMs`
 * so 15s, 30s, 1m, 5m, 15m, 1h, 4h, and 1D candles nest seamlessly.
 */
export function getAssetTimeOffsetMs(_symbol: string, _timeframeSeconds: number): number {
  return 0;
}

/**
 * Pure, time-invariant global price evaluation at any UTC timestamp `tMs`.
 *
 * Guarantees that the server and every connected client (whether long-active or newly joined)
 * compute the exact same price at any timestamp `tMs`, with zero historical array shifting,
 * uncorrelated cross-asset returns, and realistic multi-timeframe candle bodies.
 */
export function evalGlobalPriceAtTime(asset: AssetInfo, tMs: number): number {
  const canonical = normalizeAssetSymbol(asset.symbol);
  const catParams = getCategoryParameters(asset.category, canonical);
  const unitVol = asset.volatility * catParams.volMultiplier;
  const minPip = Math.pow(10, -asset.pipDecimals);
  const symSeed = hashSymbol(canonical);

  const tSec = (tMs - GLOBAL_EPOCH) / 1000;
  let totalOffset = 0;

  for (let k = 0; k < GLOBAL_OCTAVE_PERIODS_SEC.length; k++) {
    const periodSec = GLOBAL_OCTAVE_PERIODS_SEC[k];
    const phaseShiftSec = ((symSeed >>> ((k * 3) % 24)) % periodSec);
    const gridCoord = (tSec + phaseShiftSec) / periodSec;
    const idx0 = Math.floor(gridCoord);
    const frac = gridCoord - idx0;

    const h0 = mixHash(symSeed, periodSec, idx0);
    const h1 = mixHash(symSeed, periodSec, idx0 + 1);

    const v0 = ((h0 % 20001) - 10000) / 10000; // [-1, 1]
    const v1 = ((h1 % 20001) - 10000) / 10000; // [-1, 1]

    const interp = v0 + (v1 - v0) * frac;
    const octaveScale = Math.pow(periodSec / 5, 0.34);
    totalOffset += interp * unitVol * octaveScale * 0.62;
  }

  // Smoothly bound maximum excursion to ±7.5% of asset.basePrice so price never leaves valid scale
  const maxSafeExcursion = Math.max(minPip * 50, asset.basePrice * 0.075);
  const boundedOffset = Math.tanh(totalOffset / maxSafeExcursion) * maxSafeExcursion;

  const rawPrice = asset.basePrice + boundedOffset;
  return Number(Math.max(minPip * 10, rawPrice).toFixed(asset.pipDecimals));
}

const SUBTICK_MS = 250;
const BASE_5S_MS = 5000;
const BASE_SUBTICK_STEPS = BASE_5S_MS / SUBTICK_MS; // 20 steps of 250ms per 5s bucket

interface Bucket5sExtremes {
  open: number;
  high: number;
  low: number;
  close: number;
}

const COMPLETED_5S_CACHE_MAX = 80000;
const completed5sBucketCache = new Map<string, Bucket5sExtremes>();

/**
 * Evaluates a smooth, deterministic 250ms sub-tick price inside a 5s base bucket `[b5, b5 + 5000)`.
 * At `stepIdx === 0` it equals `open5` and at `stepIdx === 20` it equals `close5`, ensuring seamless
 * open/close continuity while creating genuine bidirectional intrabar test swings and micro-ticks.
 */
function eval5sSubTickPrice(
  asset: AssetInfo,
  symSeed: number,
  catParams: ReturnType<typeof getCategoryParameters>,
  b5Sec: number,
  open5: number,
  close5: number,
  stepIdx: number,
  unitVol: number,
  minPip: number
): number {
  const clampedStep = Math.max(0, Math.min(BASE_SUBTICK_STEPS, stepIdx));
  if (clampedStep === 0) return open5;
  if (clampedStep === BASE_SUBTICK_STEPS) return close5;

  const progress = clampedStep / BASE_SUBTICK_STEPS;
  const bridge = open5 + (close5 - open5) * progress;
  const env = Math.sin(progress * Math.PI);

  const bHash = mixHash(symSeed, b5Sec, 5000);
  const phase1 = (bHash % 628) / 100;
  const freq1 = 1.0 + ((bHash >>> 10) % 3) * 0.5;
  const amp1 = unitVol * (0.42 + (((bHash >>> 14) % 1000) / 1000) * 0.68) * catParams.wickMultiplier;
  const swing = Math.sin(progress * Math.PI * freq1 + phase1) * env * amp1;

  const hCur = mixHash(symSeed, b5Sec, clampedStep, 17);
  const hPrev = mixHash(symSeed, b5Sec, clampedStep - 1, 17);
  const rCur = ((hCur % 2001) - 1000) / 1000;
  const rPrev = clampedStep === 1 ? 0 : ((hPrev % 2001) - 1000) / 1000;
  const smoothJitter = (rPrev * 0.4 + rCur * 0.6) * env * unitVol * 0.24 * catParams.wickMultiplier;

  const rawPrice = bridge + swing + smoothJitter;
  return Number(Math.max(minPip * 10, rawPrice).toFixed(asset.pipDecimals));
}

/**
 * Computes true deterministic prefix extremes (`open`, `high`, `low`, `close`) for a 5s base bucket `b5`
 * from `step = 0` up to `maxStep` (where `maxStep = 20` is a completed 5s bucket).
 * Prefix monotonicity guarantees `high` never shrinks when price pulls back and `low` never rises when price bounces.
 */
function eval5sBucketExtremes(
  asset: AssetInfo,
  canonical: string,
  symSeed: number,
  catParams: ReturnType<typeof getCategoryParameters>,
  b5: number,
  maxStep: number,
  unitVol: number,
  minPip: number,
  knownOpen5?: number,
  knownClose5?: number,
  skipCache: boolean = false
): Bucket5sExtremes {
  const clampedMax = Math.max(0, Math.min(BASE_SUBTICK_STEPS, maxStep));
  const cacheKey = !skipCache && clampedMax === BASE_SUBTICK_STEPS ? `${canonical}:${asset.pipDecimals}:${b5}` : '';

  if (cacheKey) {
    const cached = completed5sBucketCache.get(cacheKey);
    if (cached) return cached;
  }

  const open5 = typeof knownOpen5 === 'number' ? knownOpen5 : evalGlobalPriceAtTime(asset, b5);
  const close5 = typeof knownClose5 === 'number' ? knownClose5 : evalGlobalPriceAtTime(asset, b5 + BASE_5S_MS);
  const b5Sec = Math.floor((b5 - GLOBAL_EPOCH) / 1000);

  let high = open5;
  let low = open5;
  let latest = open5;

  for (let s = 1; s <= clampedMax; s++) {
    const p = eval5sSubTickPrice(
      asset,
      symSeed,
      catParams,
      b5Sec,
      open5,
      close5,
      s,
      unitVol,
      minPip
    );
    if (p > high) high = p;
    if (p < low) low = p;
    latest = p;
  }

  const result: Bucket5sExtremes = {
    open: open5,
    high,
    low,
    close: latest,
  };

  if (cacheKey) {
    if (completed5sBucketCache.size >= COMPLETED_5S_CACHE_MAX) {
      completed5sBucketCache.clear();
    }
    completed5sBucketCache.set(cacheKey, result);
  }

  return result;
}

/**
 * Deterministically computes the exact synchronized market tick and active 5s candle at timestamp `nowMs`.
 * Tracks true intrabar prefix `high` and `low` independently from `open` and current `close`,
 * so wicks remain anchored at reached extremes when price pulls back.
 */
export function computeSynchronizedTickAtTime(
  asset: AssetInfo,
  nowMs: number = getSynchronizedNowMs()
): { price: number; open: number; high: number; low: number; close: number; bucketTime: number } {
  const canonical = normalizeAssetSymbol(asset.symbol);
  const symSeed = hashSymbol(canonical);
  const tf = 5;
  const tfMs = tf * 1000;
  const offsetMs = getAssetTimeOffsetMs(canonical, tf);
  const currentBucketTime = Math.floor((nowMs + offsetMs) / tfMs) * tfMs - offsetMs;

  const catParams = getCategoryParameters(asset.category, canonical);
  const unitVol = asset.volatility * catParams.volMultiplier;
  const minPip = Math.pow(10, -asset.pipDecimals);

  const elapsedMs = ((nowMs + offsetMs) % tfMs + tfMs) % tfMs;
  const stepIdx = Math.min(BASE_SUBTICK_STEPS - 1, Math.max(0, Math.floor(elapsedMs / SUBTICK_MS)));

  const extremes = eval5sBucketExtremes(
    asset,
    canonical,
    symSeed,
    catParams,
    currentBucketTime,
    stepIdx,
    unitVol,
    minPip
  );

  return {
    price: extremes.close,
    open: extremes.open,
    high: extremes.high,
    low: extremes.low,
    close: extremes.close,
    bucketTime: currentBucketTime,
  };
}

/**
 * Resolves the canonical shared market feed tick strictly at a trade's exact
 * `expires_at` timestamp so client and server always evaluate the identical exit price
 * regardless of tab-throttling, timer jitter, or post-expiry wall-clock drift.
 */
export function resolveCanonicalSettlementPriceAtExpiry(
  assetSymbol: string,
  expiresAtMs: number | null | undefined,
  fallbackPrice?: number | null
): number | null {
  const ts = Number(expiresAtMs);
  if (Number.isFinite(ts) && ts > 0 && assetSymbol) {
    const asset = findAssetBySymbol(assetSymbol);
    if (asset) {
      const snap = computeSynchronizedTickAtTime(asset, ts);
      if (snap && Number.isFinite(snap.price) && snap.price > 0) {
        return snap.price;
      }
    }
  }
  const fb = Number(fallbackPrice);
  return Number.isFinite(fb) && fb > 0 ? fb : null;
}

/**
 * Resolves the authoritative server-side entry_price at POST /api/trades commit time.
 * - Accepts the client's click price only if it lies within the canonical shared market feed's
 *   recent execution band (`[serverNowMs - 2000ms, serverNowMs + 500ms]`), matching normal
 *   network latency against what the user saw on the synchronized chart.
 * - Overrides missing, invalid, stale-tab, or drifted prices with the exact canonical tick at
 *   `serverNowMs` so entry_price and exit_price always share the same canonical price source.
 */
export function resolveAuthoritativeTradeEntryPrice(
  assetSymbol: string,
  requestedStrike: number | null | undefined,
  serverNowMs: number = Date.now()
): number {
  const asset = findAssetBySymbol(assetSymbol);
  const canonicalNowSnap = computeSynchronizedTickAtTime(asset, serverNowMs);
  const canonicalNow =
    canonicalNowSnap && Number.isFinite(canonicalNowSnap.price) && canonicalNowSnap.price > 0
      ? canonicalNowSnap.price
      : 1;

  const req = Number(requestedStrike);
  if (!Number.isFinite(req) || req <= 0) {
    return canonicalNow;
  }

  let bandMin = canonicalNow;
  let bandMax = canonicalNow;
  for (let offsetMs = -2000; offsetMs <= 500; offsetMs += 250) {
    const snap = computeSynchronizedTickAtTime(asset, serverNowMs + offsetMs);
    if (snap && Number.isFinite(snap.price) && snap.price > 0) {
      if (snap.price < bandMin) bandMin = snap.price;
      if (snap.price > bandMax) bandMax = snap.price;
    }
  }

  const pipStep = Math.pow(10, -(asset?.pipDecimals ?? 5));
  const tolerance = Math.max(pipStep * 2, canonicalNow * 0.00025);
  if (req >= bandMin - tolerance && req <= bandMax + tolerance) {
    return req;
  }

  return canonicalNow;
}

/**
 * Computes a single deterministic candlestick for bucket `candleTime`.
 * Tracks true intrabar `high` and `low` extremes independently from `open` and `close`
 * across deterministic sub-buckets and 250ms sub-ticks up to `nowMs`.
 */
export function computeDeterministicCandleForBucket(
  asset: AssetInfo,
  timeframeSeconds: number,
  candleTime: number,
  isCurrentActiveBucket: boolean,
  livePrice?: number,
  nowMs: number = getSynchronizedNowMs(),
  knownOpen5?: number,
  knownClose5?: number
): Candle {
  const canonical = normalizeAssetSymbol(asset.symbol);
  const symSeed = hashSymbol(canonical);
  const tf = Math.max(5, timeframeSeconds);
  const tfMs = tf * 1000;
  const catParams = getCategoryParameters(asset.category, canonical);
  const unitVol5s = asset.volatility * catParams.volMultiplier;
  const minPip = Math.pow(10, -asset.pipDecimals);

  const open =
    typeof knownOpen5 === 'number'
      ? knownOpen5
      : evalGlobalPriceAtTime(asset, candleTime);

  const endMs = candleTime + tfMs;
  const evalEndMs = isCurrentActiveBucket
    ? Math.max(candleTime, Math.min(nowMs, endMs))
    : endMs;

  const hasLiveOverride =
    isCurrentActiveBucket &&
    typeof livePrice === 'number' &&
    Number.isFinite(livePrice) &&
    livePrice > 0;

  let close = open;
  let high = open;
  let low = open;

  // Use exact 5s sub-bucket + 250ms prefix sweep across all short/intraday timeframes:
  // - All 5s, 15s, 30s, 1m candles always aggregate the exact 5s base series
  // - 5m / 15m / 1h / 4h / 1D aggregate exact 5s buckets across the full 48h active/recent window
  //   (so 100% of overlapping 1m/5m/15m history shares identical OHLC extremes)
  const exactWindowMs =
    tf <= 60
      ? Number.MAX_SAFE_INTEGER
      : 48 * 3600 * 1000;
  const useExact5sSweep =
    tf <= 60 ||
    isCurrentActiveBucket ||
    nowMs - candleTime <= exactWindowMs;

  if (useExact5sSweep) {
    let rollingOpen5: number | undefined = open;
    const isSingle5s = tf === 5;
    let b5 = candleTime;

    while (b5 < endMs && b5 <= evalEndMs) {
      const subEnd = b5 + BASE_5S_MS;
      const isCompletedSub = subEnd <= evalEndMs;
      const maxStep = isCompletedSub
        ? BASE_SUBTICK_STEPS
        : Math.min(BASE_SUBTICK_STEPS - 1, Math.max(0, Math.floor((evalEndMs - b5) / SUBTICK_MS)));

      const subCloseOverride = isSingle5s && typeof knownClose5 === 'number' ? knownClose5 : undefined;
      const subExt = eval5sBucketExtremes(
        asset,
        canonical,
        symSeed,
        catParams,
        b5,
        maxStep,
        unitVol5s,
        minPip,
        rollingOpen5,
        subCloseOverride,
        false
      );

      if (subExt.high > high) high = subExt.high;
      if (subExt.low < low) low = subExt.low;
      close = subExt.close;
      rollingOpen5 = isCompletedSub ? subExt.close : undefined;

      if (!isCompletedSub) break;
      b5 = subEnd;
    }

    if (!isCurrentActiveBucket) {
      close = typeof knownClose5 === 'number' ? knownClose5 : evalGlobalPriceAtTime(asset, endMs);
      if (close > high) high = close;
      if (close < low) low = close;
    }
  } else {
    // Deterministic multi-checkpoint sweep for deep multi-day historical bars beyond 48h
    // Uses the exact same underlying global price trajectory without artificial random wick offsets.
    const macroSteps = tf >= 86400 ? 144 : tf >= 14400 ? 96 : 48;
    const stepMs = Math.max(BASE_5S_MS, Math.floor(tfMs / macroSteps));

    for (let t = candleTime + stepMs; t < endMs; t += stepMs) {
      const p = evalGlobalPriceAtTime(asset, t);
      if (p > high) high = p;
      if (p < low) low = p;
    }

    close = typeof knownClose5 === 'number' ? knownClose5 : evalGlobalPriceAtTime(asset, endMs);
    if (close > high) high = close;
    if (close < low) low = close;
  }

  if (hasLiveOverride) {
    const roundedLive = Number((livePrice as number).toFixed(asset.pipDecimals));
    close = roundedLive;
    if (roundedLive > high) high = roundedLive;
    if (roundedLive < low) low = roundedLive;
  }

  const wickHash = mixHash(symSeed, Math.floor((candleTime - GLOBAL_EPOCH) / 1000), tf, 91);
  const progress = isCurrentActiveBucket
    ? Math.max(0.05, Math.min(1, (evalEndMs - candleTime) / tfMs))
    : 1.0;

  return {
    time: candleTime,
    open,
    high: Number(Math.max(high, open, close).toFixed(asset.pipDecimals)),
    low: Number(Math.max(minPip * 5, Math.min(low, open, close)).toFixed(asset.pipDecimals)),
    close,
    volume: isCurrentActiveBucket
      ? Math.max(1, Math.floor((45 + (wickHash % 115)) * progress))
      : Math.floor(45 + (wickHash % 115)),
  };
}

/**
 * Deterministically generates a sequence of timeframe candles anchored to the clean UTC epoch timeline.
 * Ensures that any user joining at any time sees the exact same historical and live candles
 * across every timeframe with zero drift.
 */
export function generateDeterministicTimeframeCandles(
  asset: AssetInfo,
  timeframeSeconds: number,
  count: number = INITIAL_CANDLE_HISTORY_COUNT,
  anchorEndPrice?: number,
  referenceNowMs: number = getSynchronizedNowMs()
): Candle[] {
  const tf = Math.max(5, timeframeSeconds);
  const tfMs = tf * 1000;

  const currentBucketTime = Math.floor(referenceNowMs / tfMs) * tfMs;
  const startBucketTime = currentBucketTime - (count - 1) * tfMs;

  const liveEndPrice =
    typeof anchorEndPrice === 'number' && anchorEndPrice > 0
      ? anchorEndPrice
      : computeSynchronizedTickAtTime(asset, referenceNowMs).price;

  const result: Candle[] = new Array(count);
  let prevClose: number | undefined = evalGlobalPriceAtTime(asset, startBucketTime);

  for (let i = 0; i < count; i++) {
    const candleTime = startBucketTime + i * tfMs;
    const isLast = i === count - 1;
    const nextBoundaryClose = isLast ? undefined : evalGlobalPriceAtTime(asset, candleTime + tfMs);

    result[i] = computeDeterministicCandleForBucket(
      asset,
      tf,
      candleTime,
      isLast,
      isLast ? liveEndPrice : undefined,
      referenceNowMs,
      prevClose,
      nextBoundaryClose
    );

    prevClose = nextBoundaryClose;
  }

  return result;
}

/**
 * Folds observed 5s base tick extremes (e.g. external Deriv WebSocket ticks or active intrabar highs/lows)
 * into matching aligned buckets of a higher-timeframe series so switching timeframes preserves wicks and live close.
 */
function foldBaseTicksIntoTimeframeSeries(
  store: AssetMarketState,
  series: Candle[],
  tfSeconds: number,
  livePrice?: number
): void {
  if (!series || series.length === 0) return;

  if (store.baseTicks && store.baseTicks.length > 0) {
    const tfMs = Math.max(5, tfSeconds) * 1000;
    const tailLimit = Math.max(
      0,
      store.baseTicks.length - Math.max(48, Math.ceil(tfMs / BASE_5S_MS) * 6)
    );
    const bucketIdx = new Map<number, Candle>();
    const scanStart = Math.max(0, series.length - 60);
    for (let i = scanStart; i < series.length; i++) {
      bucketIdx.set(series[i].time, series[i]);
    }
    for (let i = tailLimit; i < store.baseTicks.length; i++) {
      const b5c = store.baseTicks[i];
      if (!b5c) continue;
      const parentTime = Math.floor(b5c.time / tfMs) * tfMs;
      const parent = bucketIdx.get(parentTime);
      if (parent) {
        if (b5c.high > parent.high) parent.high = b5c.high;
        if (b5c.low < parent.low) parent.low = b5c.low;
      }
    }
  }

  if (typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0) {
    const active = series[series.length - 1];
    active.close = livePrice;
    if (livePrice > active.high) active.high = livePrice;
    if (livePrice < active.low) active.low = livePrice;
  }
}

const lastSteppedTimeBySymbol: Map<string, number> = new Map();

/**
 * Returns true if the asset's candle history has already been initialized in memory.
 */
export function hasMasterHistoryInMemory(symbol: string): boolean {
  return masterStores.has(normalizeAssetSymbol(symbol));
}

/**
 * Creates or retrieves the isolated state machine for a specific asset pair.
 */
export function getOrCreateMasterHistory(asset: AssetInfo): AssetMarketState {
  const symbolKey = normalizeAssetSymbol(asset.symbol);

  if (!masterStores.has(symbolKey)) {
    const seed = hashSymbol(symbolKey);
    const catParams = getCategoryParameters(asset.category, symbolKey);

    const initialRegimes: MarketRegime[] = [
      'bullish_trend',
      'bearish_trend',
      'consolidation',
      'volatile_breakout',
      'mean_reverting',
    ];
    const initialRegime = initialRegimes[seed % initialRegimes.length];
    const initialTicks =
      catParams.trendLengthMin + ((seed >> 5) % (catParams.trendLengthMax - catParams.trendLengthMin));

    const primaryFrequency = 0.16 + ((seed % 100) / 100) * 0.44;
    const secondaryFrequency = 0.04 + (((seed >> 4) % 100) / 100) * 0.14;
    const phaseOffset = (((seed >> 8) % 1000) / 1000) * Math.PI * 2;

    const initNow = getSynchronizedNowMs();
    const liveSnap = computeSynchronizedTickAtTime(asset, initNow);
    const baseCandles = generateDeterministicTimeframeCandles(asset, 5, INITIAL_CANDLE_HISTORY_COUNT, liveSnap.price, initNow);
    lastSteppedTimeBySymbol.set(symbolKey, initNow);
    const lastPrice = liveSnap.price;

    const timeframeMap = new Map<number, Candle[]>();
    timeframeMap.set(5, baseCandles);

    const newState: AssetMarketState = {
      symbol: symbolKey,
      category: asset.category,
      baseTicks: baseCandles,
      timeframeSeries: timeframeMap,
      lastPrice,
      prevPrice: liveSnap.open,
      momentum: 0,
      volatilityRegime: 1.0,
      tickCounter: Math.floor((initNow - GLOBAL_EPOCH) / 5000),
      regime: initialRegime,
      regimeTicksRemaining: initialTicks,
      regimeIntensity: 0.7 + ((seed % 50) / 50) * 0.8,
      phaseOffset,
      primaryFrequency,
      secondaryFrequency,
      dynamicSupport: lastPrice - asset.volatility * 40,
      dynamicResistance: lastPrice + asset.volatility * 40,
      seed,
    };

    masterStores.set(symbolKey, newState);
    if (asset.symbol !== symbolKey) {
      masterStores.set(asset.symbol, newState);
    }
  }

  const existingStore = masterStores.get(symbolKey)!;
  if (!isValidPriceForAsset(asset, existingStore.lastPrice)) {
    const snap = computeSynchronizedTickAtTime(asset, getSynchronizedNowMs());
    existingStore.lastPrice = snap.price;
    existingStore.prevPrice = snap.open;
    existingStore.timeframeSeries.clear();
  }

  return existingStore;
}

/**
 * Forces an immediate state reset and resync for an asset & timeframe against the authoritative server clock.
 * Prevents newly joined or re-navigating users from seeing cached or stale starting states.
 */
export function syncAssetStoreWithServerTime(
  asset: AssetInfo,
  timeframeSeconds: number,
  serverTimestampMs?: number,
  authoritativePrice?: number
): Candle[] {
  if (typeof serverTimestampMs === 'number' && serverTimestampMs > 0) {
    setServerTimeOffset(serverTimestampMs);
  }
  const nowMs = getSynchronizedNowMs();
  const symbolKey = normalizeAssetSymbol(asset.symbol);
  const store = getOrCreateMasterHistory(asset);

  const liveSnap = computeSynchronizedTickAtTime(asset, nowMs);
  const isDerivAsset =
    asset.symbol.includes('R_') || (asset.category || '').toLowerCase().includes('deriv');
  const hasRecentExternalDerivPrice =
    isDerivAsset &&
    isValidPriceForAsset(asset, store.lastPrice) &&
    nowMs - (lastSteppedTimeBySymbol.get(symbolKey) || 0) < 5000;

  const resolvedPrice =
    typeof authoritativePrice === 'number' && isValidPriceForAsset(asset, authoritativePrice)
      ? authoritativePrice
      : hasRecentExternalDerivPrice
      ? store.lastPrice
      : liveSnap.price;

  store.prevPrice = liveSnap.open;
  store.lastPrice = resolvedPrice;
  lastSteppedTimeBySymbol.set(symbolKey, nowMs);

  const tf = Math.max(5, timeframeSeconds);
  const existingSeries = store.timeframeSeries.get(tf);
  const preservedCount = Math.min(
    MAX_CANDLE_HISTORY_CAPACITY,
    Math.max(INITIAL_CANDLE_HISTORY_COUNT, existingSeries?.length || 0)
  );
  const freshSeries = generateDeterministicTimeframeCandles(asset, tf, preservedCount, resolvedPrice, nowMs);
  // Skip folding potentially stale local baseTicks extremes during authoritative resync so every user
  // sees 100% identical UTC-aligned OHLC candles across all timeframes.
  const isAuthoritativeResync = typeof authoritativePrice === 'number' && isValidPriceForAsset(asset, authoritativePrice);
  if (!isAuthoritativeResync) {
    foldBaseTicksIntoTimeframeSeries(store, freshSeries, tf, resolvedPrice);
  }
  store.timeframeSeries.set(tf, freshSeries);
  if (tf === 5) {
    store.baseTicks = freshSeries;
  }

  return [...freshSeries];
}

/**
 * Validates that a price belongs strictly to the expected price scale of the given asset
 * (prevents cross-asset tick contamination between pairs like EUR/USD 1.08, GBP/USD 1.29, GBP/JPY 199.32, or 3.03).
 */
export function isValidPriceForAsset(asset: AssetInfo, price: number): boolean {
  if (!asset || typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return false;
  const base = Number(asset.basePrice) || 0;
  if (base <= 0) return price > 0;
  return price >= base * 0.88 && price <= base * 1.12;
}

/**
 * Validates that a candle series matches the expected price scale of the active asset and contains no flat/corrupted scale jumps.
 */
export function validateCandlesForAsset(asset: AssetInfo, candles: Candle[]): boolean {
  if (!candles || candles.length === 0) return false;
  const first = candles[0];
  const mid = candles[Math.floor(candles.length / 2)];
  const last = candles[candles.length - 1];
  if (
    !isValidPriceForAsset(asset, first.close) ||
    !isValidPriceForAsset(asset, mid.close) ||
    !isValidPriceForAsset(asset, last.close) ||
    !isValidPriceForAsset(asset, last.open)
  ) {
    return false;
  }

  // Also check recent window to ensure no mixed-asset outlier bars or single-candle scale spikes exist
  const checkStart = Math.max(0, candles.length - 120);
  const windowCount = candles.length - checkStart;
  let minLow = Infinity;
  let maxHigh = -Infinity;
  let sumBarRange = 0;
  let maxBarRange = 0;

  for (let i = checkStart; i < candles.length; i++) {
    const c = candles[i];
    if (!c || !isValidPriceForAsset(asset, c.close) || c.low <= 0 || c.high < c.low) return false;
    if (c.low < minLow) minLow = c.low;
    if (c.high > maxHigh) maxHigh = c.high;
    const barRange = Math.max(0, c.high - c.low);
    sumBarRange += barRange;
    if (barRange > maxBarRange) maxBarRange = barRange;
  }
  if (minLow <= 0 || maxHigh / minLow > 1.35) {
    return false;
  }
  const maxSafeBarSpan = Math.max(asset.volatility * 150, asset.basePrice * 0.2);
  if (maxBarRange > maxSafeBarSpan) {
    return false;
  }
  void sumBarRange;
  void windowCount;
  return true;
}

/**
 * Access the existing market state or lazily initialize it using the canonical asset definition.
 */
export function getAssetMarketState(symbol: string): AssetMarketState | undefined {
  if (!symbol) return undefined;

  const exact = masterStores.get(symbol);
  if (exact) return exact;

  const canonical = normalizeAssetSymbol(symbol);
  const normalizedMatch = masterStores.get(canonical);
  if (normalizedMatch) return normalizedMatch;

  const asset = findAssetBySymbol(symbol);
  if (asset) {
    return getOrCreateMasterHistory(asset);
  }

  return undefined;
}

/**
 * Clear internal market stores
 */
export function resetAssetMarketState(symbol?: string): void {
  if (symbol) {
    const canonical = normalizeAssetSymbol(symbol);
    masterStores.delete(symbol);
    masterStores.delete(canonical);
    lastSteppedTimeBySymbol.delete(symbol);
    lastSteppedTimeBySymbol.delete(canonical);
  } else {
    masterStores.clear();
    lastSteppedTimeBySymbol.clear();
  }
}

export interface ActiveTradeExposure {
  id?: string;
  direction: 'CALL' | 'PUT';
  strikePrice: number;
  startTime: number;
  endTime: number;
  investment?: number;
}

export interface LiveTickOptions {
  timeframeSeconds?: number;
  activeTrades?: ActiveTradeExposure[];
  nowMs?: number;
}

export interface CandleCloseDynamics {
  progress: number;
  remainingMs: number;
  isTighteningPhase: boolean;
  isLastSecondSpike: boolean;
  volatilityMultiplier: number;
  microBurstImpulse: number;
}

export interface RiskManagementAdjustment {
  priceOffset: number;
  probabilityBias: number;
  strikeTightening: number;
}

/**
 * Computes realistic candle-expiration dynamics.
 */
export function calculateCandleCloseDynamics(
  symbol: string,
  timeframeSeconds: number = 5,
  nowMs: number = getSynchronizedNowMs()
): CandleCloseDynamics {
  const tf = Math.max(5, timeframeSeconds);
  const bucketMs = tf * 1000;
  const offsetMs = getAssetTimeOffsetMs(symbol, tf);
  const elapsedInBucketMs = ((nowMs + offsetMs) % bucketMs + bucketMs) % bucketMs;
  const remainingMs = bucketMs - elapsedInBucketMs;
  const progress = elapsedInBucketMs / bucketMs;

  const isTighteningPhase = progress >= 0.65 && progress < 0.82;
  const spikeWindowMs = Math.min(4000, Math.max(1200, bucketMs * 0.18));
  const isLastSecondSpike = remainingMs <= spikeWindowMs;
  const isChaosPhase = remainingMs <= 800;

  let volatilityMultiplier = 1.0;
  let microBurstImpulse = 0;

  if (isTighteningPhase) {
    const tightenDepth = Math.sin(((progress - 0.65) / 0.17) * Math.PI);
    volatilityMultiplier = 1.0 - tightenDepth * 0.22;
  } else if (isLastSecondSpike) {
    const spikeProgress = Math.min(1, Math.max(0, 1 - remainingMs / spikeWindowMs));
    volatilityMultiplier = 1.25 + spikeProgress * 0.85;

    if (isChaosPhase) {
      volatilityMultiplier *= 1.45;
    }

    const subSecBucket = Math.floor(nowMs / 120);
    const burstHash = hashSymbol(`${normalizeAssetSymbol(symbol)}:closeBurst:${subSecBucket}`);
    const burstSign = burstHash % 3 === 0 ? 0 : burstHash % 2 === 0 ? 1 : -1;
    const burstStrength = ((burstHash >>> 4) % 1000) / 1000;
    microBurstImpulse =
      burstSign * (0.25 + burstStrength * 0.95) * (spikeProgress + (isChaosPhase ? 0.5 : 0));
  }

  return {
    progress,
    remainingMs,
    isTighteningPhase,
    isLastSecondSpike,
    volatilityMultiplier,
    microBurstImpulse,
  };
}

/**
 * Computes a subtle risk-management adjustment.
 */
export function calculateRiskManagementOffset(params: {
  asset: AssetInfo;
  currentPrice: number;
  unitVol: number;
  activeTrades?: ActiveTradeExposure[];
  nowMs?: number;
  tickCounter?: number;
}): RiskManagementAdjustment {
  const {
    asset,
    currentPrice,
    unitVol,
    activeTrades,
    nowMs = getSynchronizedNowMs(),
    tickCounter = 0,
  } = params;
  if (!activeTrades || activeTrades.length === 0 || unitVol <= 0) {
    return { priceOffset: 0, probabilityBias: 0, strikeTightening: 1.0 };
  }

  const openTrades = activeTrades.filter((t) => t.endTime > nowMs);
  if (openTrades.length === 0) {
    return { priceOffset: 0, probabilityBias: 0, strikeTightening: 1.0 };
  }

  const minPip = Math.pow(10, -asset.pipDecimals);
  let netWeightedExposure = 0;
  let totalWeight = 0;
  let nearestStrikeDistanceVol = Infinity;
  let nearestStrikePrice = currentPrice;
  let maxUrgency = 0;

  for (const trade of openTrades) {
    const durationMs = Math.max(3000, trade.endTime - trade.startTime);
    const remainingMs = Math.max(0, trade.endTime - nowMs);
    const elapsedRatio = Math.min(1, Math.max(0, 1 - remainingMs / durationMs));
    const urgency =
      elapsedRatio < 0.4 ? 0.25 : 0.25 + Math.pow((elapsedRatio - 0.4) / 0.6, 1.35) * 0.75;
    if (urgency > maxUrgency) maxUrgency = urgency;

    const stakeWeight = Math.log10(Math.max(10, trade.investment || 10));
    const dirSign = trade.direction === 'CALL' ? 1 : -1;
    const priceDiff = currentPrice - trade.strikePrice;
    const isCurrentlyWinning =
      (dirSign === 1 && priceDiff > 0) || (dirSign === -1 && priceDiff < 0);
    const distVol = Math.abs(priceDiff) / Math.max(minPip, unitVol);

    if (distVol < nearestStrikeDistanceVol) {
      nearestStrikeDistanceVol = distVol;
      nearestStrikePrice = trade.strikePrice;
    }

    const contestFactor = distVol < 3.5 ? 1.25 : isCurrentlyWinning ? 1.0 : 0.45;
    const weight = stakeWeight * urgency * contestFactor;
    netWeightedExposure += dirSign * weight;
    totalWeight += weight;
  }

  if (totalWeight <= 0) {
    return { priceOffset: 0, probabilityBias: 0, strikeTightening: 1.0 };
  }

  const normalizedImbalance = Math.max(-1, Math.min(1, netWeightedExposure / totalWeight));
  const strikeTightening =
    nearestStrikeDistanceVol < 2.2 ? 0.82 + (nearestStrikeDistanceVol / 2.2) * 0.14 : 1.0;
  const gateHash = hashSymbol(`${asset.symbol}:riskGate:${Math.floor(nowMs / 1000)}:${tickCounter}`);
  const gateRoll = (gateHash % 1000) / 1000;
  const activeGate = gateRoll < 0.62 ? 1.0 : -0.18;
  const probabilityBias = -normalizedImbalance * maxUrgency * 0.18 * activeGate;

  let strikePull = 0;
  if (nearestStrikeDistanceVol > 0.05 && nearestStrikeDistanceVol < 2.8 && maxUrgency > 0.5) {
    const pullSign = nearestStrikePrice > currentPrice ? 1 : -1;
    strikePull = pullSign * unitVol * 0.055 * maxUrgency;
  }

  const rawOffset = probabilityBias * unitVol + strikePull;
  const maxAllowedOffset = unitVol * 0.22;
  const priceOffset = Math.max(-maxAllowedOffset, Math.min(maxAllowedOffset, rawOffset));

  return { priceOffset, probabilityBias, strikeTightening };
}

/**
 * Advances live price deterministically based on absolute synchronized UTC time across all 268+ assets.
 */
export function stepOrganicLiveTick(
  assetOrSymbol: AssetInfo | string,
  options?: LiveTickOptions
): number {
  const asset = typeof assetOrSymbol === 'string' ? findAssetBySymbol(assetOrSymbol) : assetOrSymbol;
  if (!asset) return 1.085;

  const store = getOrCreateMasterHistory(asset);
  store.tickCounter += 1;

  let nowMs: number;
  if (typeof options?.nowMs === 'number') {
    nowMs = options.nowMs;
    lastSteppedTimeBySymbol.set(store.symbol, nowMs);
  } else {
    const rawNow = getSynchronizedNowMs();
    const prevNow = lastSteppedTimeBySymbol.get(store.symbol) || 0;
    nowMs = rawNow < prevNow + 250 ? prevNow + 250 : rawNow;
    lastSteppedTimeBySymbol.set(store.symbol, nowMs);
  }

  const snap = computeSynchronizedTickAtTime(asset, nowMs);
  appendLiveTick(asset, snap.price, true, nowMs);
  return snap.price;
}

const lastStorageSaveBySymbolTf: Map<string, number> = new Map();
const STORAGE_SAVE_THROTTLE_MS = 25000;
let cachedSelectedSymbol = '';
let cachedSelectedSymbolAtMs = 0;

function getCachedSelectedAssetSymbol(nowMs: number): string {
  if (nowMs - cachedSelectedSymbolAtMs >= 2000 || !cachedSelectedSymbol) {
    cachedSelectedSymbol = loadSelectedAssetSymbol();
    cachedSelectedSymbolAtMs = nowMs;
  }
  return cachedSelectedSymbol;
}

/**
 * Appends live tick to all active timeframe candle series using the unified deterministic bucket engine.
 */
export function appendLiveTick(
  asset: AssetInfo,
  newPrice: number,
  skipBroadcast = false,
  explicitNowMs?: number
): void {
  if (!isValidPriceForAsset(asset, newPrice)) {
    return;
  }
  const store = getOrCreateMasterHistory(asset);
  const prevPrice = store.lastPrice;
  store.prevPrice = prevPrice;
  store.lastPrice = newPrice;
  const now =
    typeof explicitNowMs === 'number'
      ? explicitNowMs
      : Math.max(getSynchronizedNowMs(), lastSteppedTimeBySymbol.get(store.symbol) || 0);
  lastSteppedTimeBySymbol.set(store.symbol, now);
  const activeSym = getCachedSelectedAssetSymbol(now);

  // Always update the underlying 5s base series first so all higher timeframes share identical extremes
  const base5sInMap = store.timeframeSeries.get(5);
  if (store.baseTicks && store.baseTicks !== base5sInMap) {
    updateCandleArrayWithTick(store.baseTicks, asset, 5, newPrice, now);
  }

  store.timeframeSeries.forEach((series, tfSeconds) => {
    updateCandleArrayWithTick(series, asset, tfSeconds, newPrice, now);

    // Throttle localStorage JSON serialization to once every 25s for the active asset
    if (asset.symbol === activeSym) {
      const storageKey = `${asset.symbol}:${tfSeconds}`;
      const lastSaved = lastStorageSaveBySymbolTf.get(storageKey) || 0;
      if (now - lastSaved >= STORAGE_SAVE_THROTTLE_MS) {
        lastStorageSaveBySymbolTf.set(storageKey, now);
        saveAssetHistoryToStorage(asset.symbol, series, tfSeconds);
      }
    }
  });

  if (!skipBroadcast && broadcastListener) {
    broadcastListener({
      symbol: asset.symbol,
      price: newPrice,
      prevPrice,
      timestamp: now,
    });
  }
}

function updateCandleArrayWithTick(
  candles: Candle[],
  asset: AssetInfo,
  timeframeSeconds: number,
  newPrice: number,
  now: number
): void {
  if (!candles) return;
  if (Number.isNaN(newPrice)) return;

  const tf = Math.max(5, timeframeSeconds);
  const bucketMs = tf * 1000;
  const offsetMs = getAssetTimeOffsetMs(asset.symbol, tf);
  const currentBucket = Math.floor((now + offsetMs) / bucketMs) * bucketMs - offsetMs;

  if (candles.length === 0) {
    candles.push(computeDeterministicCandleForBucket(asset, tf, currentBucket, true, newPrice, now));
    return;
  }

  const lastCandle = candles[candles.length - 1];

  if (lastCandle && lastCandle.time === currentBucket) {
    const updatedActive = computeDeterministicCandleForBucket(
      asset,
      tf,
      currentBucket,
      true,
      newPrice,
      now
    );
    lastCandle.open = updatedActive.open;
    lastCandle.close = updatedActive.close;
    lastCandle.high = Number(
      Math.max(lastCandle.high, updatedActive.high, updatedActive.close).toFixed(asset.pipDecimals)
    );
    lastCandle.low = Number(
      Math.min(lastCandle.low, updatedActive.low, updatedActive.close).toFixed(asset.pipDecimals)
    );
    lastCandle.volume = updatedActive.volume;
  } else if (lastCandle && currentBucket > lastCandle.time) {
    const numBucketsPassed = Math.floor((currentBucket - lastCandle.time) / bucketMs);

    // If a time gap occurred while backgrounded (>= 4 buckets), regenerate cleanly from the shared
    // deterministic feed so stale extremes or synthetic gap spikes never appear.
    if (numBucketsPassed >= 4) {
      const targetLen = Math.min(MAX_CANDLE_HISTORY_CAPACITY, Math.max(INITIAL_CANDLE_HISTORY_COUNT, candles.length));
      const fresh = generateDeterministicTimeframeCandles(asset, tf, targetLen, newPrice, now);
      candles.splice(0, candles.length, ...fresh);
      return;
    }

    // Lock the previously active candle to its exact deterministic completed state for OTC feeds.
    // For external live WebSocket feeds (Deriv synthetics), preserve real reached intrabar wicks on adjacent rollover.
    const isDerivLiveFeed =
      asset.symbol.includes('R_') || (asset.category || '').toLowerCase().includes('deriv');
    const completedPrev = computeDeterministicCandleForBucket(
      asset,
      tf,
      lastCandle.time,
      false,
      undefined,
      now
    );
    candles[candles.length - 1] =
      isDerivLiveFeed && numBucketsPassed === 1
        ? {
            ...completedPrev,
            high: Number(Math.max(lastCandle.high, completedPrev.high).toFixed(asset.pipDecimals)),
            low: Number(Math.min(lastCandle.low, completedPrev.low).toFixed(asset.pipDecimals)),
          }
        : completedPrev;

    // Fill any intermediate buckets and the new active bucket using the exact same deterministic function
    for (let b = 1; b <= numBucketsPassed; b++) {
      const bTime = lastCandle.time + b * bucketMs;
      const isCurrent = b === numBucketsPassed;
      candles.push(
        computeDeterministicCandleForBucket(
          asset,
          tf,
          bTime,
          isCurrent,
          isCurrent ? newPrice : undefined,
          now
        )
      );
    }

    if (candles.length > MAX_CANDLE_HISTORY_CAPACITY) {
      candles.splice(0, candles.length - MAX_CANDLE_HISTORY_CAPACITY);
    }
  } else if (lastCandle && currentBucket < lastCandle.time) {
    const isDerivLiveFeed =
      asset.symbol.includes('R_') || (asset.category || '').toLowerCase().includes('deriv');
    if (!isDerivLiveFeed) {
      // Out-of-order / stale tick from a slow in-flight packet: ignore so closed candles are never overwritten.
      // Clock offset corrections rebuild explicitly via `syncAssetStoreWithServerTime`.
      return;
    }
    const targetLen = Math.min(MAX_CANDLE_HISTORY_CAPACITY, Math.max(INITIAL_CANDLE_HISTORY_COUNT, candles.length));
    const fresh = generateDeterministicTimeframeCandles(asset, tf, targetLen, newPrice, now);
    candles.splice(0, candles.length, ...fresh);
  }
}

/**
 * Aggregates or generates timeframe candles deterministically.
 */
export function aggregateCandlesForTimeframe(
  asset: AssetInfo,
  timeframeSeconds: number
): Candle[] {
  const store = getOrCreateMasterHistory(asset);
  const tf = Math.max(5, timeframeSeconds);
  const now = Math.max(getSynchronizedNowMs(), lastSteppedTimeBySymbol.get(store.symbol) || 0);

  let series = store.timeframeSeries.get(tf);

  if (!series || series.length === 0 || !validateCandlesForAsset(asset, series)) {
    series = generateDeterministicTimeframeCandles(asset, tf, INITIAL_CANDLE_HISTORY_COUNT, store.lastPrice, now);
    foldBaseTicksIntoTimeframeSeries(store, series, tf, store.lastPrice);
    store.timeframeSeries.set(tf, series);
    if (tf === 5) {
      store.baseTicks = series;
    }
  } else {
    updateCandleArrayWithTick(series, asset, tf, store.lastPrice, now);
    foldBaseTicksIntoTimeframeSeries(store, series, tf, store.lastPrice);
  }

  store.timeframeSeries.set(tf, series);
  return [...series];
}

export function prependHistoricalCandles(
  asset: AssetInfo,
  timeframeSeconds: number,
  chunkCount: number = 1000
): Candle[] {
  const store = getOrCreateMasterHistory(asset);
  const tf = Math.max(5, timeframeSeconds);
  const existing = store.timeframeSeries.get(tf) || aggregateCandlesForTimeframe(asset, tf);
  if (existing.length >= MAX_CANDLE_HISTORY_CAPACITY || existing.length === 0) {
    return [...existing];
  }

  const remainingCapacity = MAX_CANDLE_HISTORY_CAPACITY - existing.length;
  const countToPrepend = Math.max(0, Math.min(chunkCount, remainingCapacity));
  if (countToPrepend === 0) {
    return [...existing];
  }

  const earliest = existing[0];
  const bucketMs = tf * 1000;
  const now = getSynchronizedNowMs();

  const olderCandles: Candle[] = new Array(countToPrepend);
  for (let i = 0; i < countToPrepend; i++) {
    const candleTime = earliest.time - (countToPrepend - i) * bucketMs;
    olderCandles[i] = computeDeterministicCandleForBucket(asset, tf, candleTime, false, undefined, now);
  }

  const combined = [...olderCandles, ...existing];
  store.timeframeSeries.set(tf, combined);
  return [...combined];
}
