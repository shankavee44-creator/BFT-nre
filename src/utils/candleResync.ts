/**
 * Pure helpers for cross-tab / background-return chart re-sync,
 * monotonic tick/sequence filtering, UTC timeframe bucket alignment,
 * and spike-free candle rollover resolution.
 *
 * Strictly sync/visual hygiene only:
 * - Never alters deterministic price generation, shared market feed values,
 *   or site-favorable trade settlement math.
 */

export interface MonotonicTickCandidate {
  symbol: string;
  timeframeSeconds?: number;
  serverTime?: number;
  timestamp?: number;
  bucketTime?: number;
  seq?: number;
  price: number;
}

export interface MonotonicTickCursor {
  symbol: string;
  timeframeSeconds: number;
  lastServerTimeMs: number;
  lastBucketTimeMs: number;
  lastSeq: number;
  lastPrice: number;
}

/**
 * Aligns any UTC epoch millisecond timestamp strictly to its timeframe bucket start:
 * `Math.floor(timestampMs / (timeframeSeconds * 1000)) * (timeframeSeconds * 1000)`
 * Guarantees identical UTC candle boundaries across all users and all timeframes
 * (`5s`, `15s`, `30s`, `1m`, `5m`, `15m`, `1h`, `4h`, `1D`).
 */
export function alignBucketStartMs(timestampMs: number, timeframeSeconds: number): number {
  const safeTfSec = Math.max(5, Math.floor(Number.isFinite(timeframeSeconds) ? timeframeSeconds : 60));
  const bucketMs = safeTfSec * 1000;
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return 0;
  return Math.floor(timestampMs / bucketMs) * bucketMs;
}

/**
 * Checks whether an incoming candle array has uniform, UTC-aligned spacing matching `timeframeSeconds`.
 */
export function hasAlignedTimeframeSpacing(
  candles: ReadonlyArray<{ time: number }>,
  timeframeSeconds: number
): boolean {
  if (!candles || candles.length === 0) return false;
  const safeTfSec = Math.max(5, Math.floor(Number.isFinite(timeframeSeconds) ? timeframeSeconds : 60));
  const expectedMs = safeTfSec * 1000;
  const firstRaw = Number(candles[0]?.time);
  if (!Number.isFinite(firstRaw) || firstRaw <= 0) return false;
  const firstMs = firstRaw > 1e11 ? firstRaw : firstRaw * 1000;
  if (firstMs % expectedMs !== 0) return false;

  if (candles.length < 2) return true;
  const lastRaw = Number(candles[candles.length - 1]?.time);
  const prevRaw = Number(candles[candles.length - 2]?.time);
  if (!Number.isFinite(lastRaw) || !Number.isFinite(prevRaw)) return false;
  const lastMs = lastRaw > 1e11 ? lastRaw : lastRaw * 1000;
  const prevMs = prevRaw > 1e11 ? prevRaw : prevRaw * 1000;
  return lastMs - prevMs === expectedMs;
}

/**
 * Guards live market ticks and stream events against out-of-order, duplicated, or stale payloads
 * arriving after a tab switch, reconnect, or slow in-flight REST response.
 */
export class MonotonicTickGuard {
  private cursors: Map<string, MonotonicTickCursor> = new Map();

  private normalizeKey(symbol: string): string {
    return String(symbol || '').trim().toUpperCase();
  }

  /**
   * Resets cursor state for one symbol (or all symbols).
   * Call on symbol/timeframe switch or immediately before applying an authoritative resync snapshot.
   */
  public reset(symbol?: string): void {
    if (symbol) {
      this.cursors.delete(this.normalizeKey(symbol));
    } else {
      this.cursors.clear();
    }
  }

  /**
   * Seeds the cursor directly from an authoritative server snapshot/init payload.
   */
  public anchorAuthoritative(params: {
    symbol: string;
    timeframeSeconds: number;
    serverTime: number;
    price: number;
    seq?: number;
  }): void {
    const key = this.normalizeKey(params.symbol);
    if (!key) return;
    const tf = Math.max(5, Math.floor(params.timeframeSeconds || 60));
    const ts = Number.isFinite(params.serverTime) && params.serverTime > 0 ? params.serverTime : Date.now();
    const bucket = alignBucketStartMs(ts, tf);
    const seq = Number.isFinite(params.seq) ? Number(params.seq) : 0;
    this.cursors.set(key, {
      symbol: key,
      timeframeSeconds: tf,
      lastServerTimeMs: ts,
      lastBucketTimeMs: bucket,
      lastSeq: seq,
      lastPrice: params.price,
    });
  }

  /**
   * Evaluates whether an incoming tick is monotonically fresh and should be applied.
   * Rejects:
   * - non-finite / non-positive prices
   * - strictly older sequence numbers (when both cursor and tick carry `seq > 0`)
   * - strictly older `serverTime` / `timestamp` (out-of-order REST/SSE packet)
   * - strictly older `bucketTime` than the latest applied candle bucket
   * - exact duplicate `(serverTime, price)` ticks
   */
  public accept(candidate: MonotonicTickCandidate): boolean {
    const key = this.normalizeKey(candidate.symbol);
    if (!key) return false;
    if (!Number.isFinite(candidate.price) || candidate.price <= 0) return false;

    const tf = Math.max(5, Math.floor(candidate.timeframeSeconds || 60));
    const rawTs =
      Number.isFinite(candidate.serverTime) && (candidate.serverTime as number) > 0
        ? Number(candidate.serverTime)
        : Number.isFinite(candidate.timestamp) && (candidate.timestamp as number) > 0
        ? Number(candidate.timestamp)
        : 0;
    const rawBucket =
      Number.isFinite(candidate.bucketTime) && (candidate.bucketTime as number) > 0
        ? Number(candidate.bucketTime)
        : rawTs > 0
        ? alignBucketStartMs(rawTs, tf)
        : 0;
    const rawSeq =
      Number.isFinite(candidate.seq) && (candidate.seq as number) > 0 ? Number(candidate.seq) : 0;

    const existing = this.cursors.get(key);
    if (!existing || existing.timeframeSeconds !== tf) {
      this.cursors.set(key, {
        symbol: key,
        timeframeSeconds: tf,
        lastServerTimeMs: rawTs,
        lastBucketTimeMs: rawBucket,
        lastSeq: rawSeq,
        lastPrice: candidate.price,
      });
      return true;
    }

    if (rawSeq > 0 && existing.lastSeq > 0 && rawSeq <= existing.lastSeq) {
      return false;
    }
    if (rawBucket > 0 && existing.lastBucketTimeMs > 0 && rawBucket < existing.lastBucketTimeMs) {
      return false;
    }
    if (rawTs > 0 && existing.lastServerTimeMs > 0) {
      if (rawTs < existing.lastServerTimeMs) {
        return false;
      }
      if (rawTs === existing.lastServerTimeMs && candidate.price === existing.lastPrice) {
        return false;
      }
    }

    existing.lastServerTimeMs = Math.max(existing.lastServerTimeMs, rawTs);
    existing.lastBucketTimeMs = Math.max(existing.lastBucketTimeMs, rawBucket);
    if (rawSeq > 0) existing.lastSeq = rawSeq;
    existing.lastPrice = candidate.price;
    return true;
  }

  public getCursor(symbol: string): MonotonicTickCursor | null {
    const c = this.cursors.get(this.normalizeKey(symbol));
    return c ? { ...c } : null;
  }
}

/**
 * Resolves the safe finalized close price of the previous candle during a rollover.
 *
 * CRITICAL: Never stamps a stale/frozen `targetPriceRef` onto a completed candle across
 * a backgrounded tab gap or multi-bucket jump (which causes 1px vertical spike bars all
 * pinned to the old price like `1.08450`).
 *
 * - If the rollover is strictly adjacent (`nextTimeSec - prevTimeSec === expectedTfSec`)
 *   and we have a fresh authoritative closed bar close from the incoming series, prefer
 *   the incoming closed bar's exact `close` first.
 * - Otherwise, prefer the finalized bar's own `close` over any cached scalar ref.
 */
export function resolveRolloverPrevClose(params: {
  prevTimeSec: number;
  nextTimeSec: number;
  expectedTfSec: number;
  incomingClosedBarClose?: number | null;
  finalizedPrevBarClose?: number | null;
  isValidPrice: (price: number) => boolean;
}): number | null {
  const {
    prevTimeSec,
    nextTimeSec,
    expectedTfSec,
    incomingClosedBarClose,
    finalizedPrevBarClose,
    isValidPrice,
  } = params;

  const isAdjacent =
    expectedTfSec > 0 && prevTimeSec > 0 && nextTimeSec - prevTimeSec === expectedTfSec;

  if (
    typeof incomingClosedBarClose === 'number' &&
    Number.isFinite(incomingClosedBarClose) &&
    incomingClosedBarClose > 0 &&
    isValidPrice(incomingClosedBarClose)
  ) {
    return incomingClosedBarClose;
  }

  if (
    isAdjacent &&
    typeof finalizedPrevBarClose === 'number' &&
    Number.isFinite(finalizedPrevBarClose) &&
    finalizedPrevBarClose > 0 &&
    isValidPrice(finalizedPrevBarClose)
  ) {
    return finalizedPrevBarClose;
  }

  return null;
}

/**
 * Determines whether returning from a tab/window transition must force an immediate
 * authoritative re-sync (bypassing routine reconnect debounces).
 */
export function shouldForceAuthoritativeResync(params: {
  reason: 'visibility' | 'pageshow' | 'focus' | 'online' | 'resume' | 'watchdog' | 'sse_reconnect';
  lastForceSyncMs: number;
  nowMs?: number;
  minForceGapMs?: number;
}): boolean {
  const now = params.nowMs ?? Date.now();
  const minGap = params.minForceGapMs ?? 400;
  if (now - params.lastForceSyncMs < minGap) {
    return false;
  }
  if (
    params.reason === 'visibility' ||
    params.reason === 'pageshow' ||
    params.reason === 'resume' ||
    params.reason === 'online' ||
    params.reason === 'sse_reconnect'
  ) {
    return true;
  }
  if (params.reason === 'focus') {
    return now - params.lastForceSyncMs >= 1200;
  }
  return now - params.lastForceSyncMs >= 5000;
}

/**
 * Builds the authoritative `Cache-Control` header value for all market feed endpoints.
 */
export const MARKET_NO_CACHE_CONTROL = 'no-store, no-cache, must-revalidate, max-age=0';
