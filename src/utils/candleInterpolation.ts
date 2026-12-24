/**
 * Pure frame-paced visual interpolation engine for live candlestick & price-line animation.
 *
 * Strictly visual-only:
 * - Never alters underlying shared price feed values, OHLC candle timestamps, or settlement math.
 * - Uses clamped frame delta (`dt`) and exponential decay smoothing (`1 - 2^(-dt/halfLife)`)
 *   so 60Hz, 120Hz, and mobile displays glide smoothly at identical visual velocity without
 *   jumps after tab backgrounding or GC pauses.
 * - Converges deterministically to the exact authoritative target tick (`settled: true`) so
 *   the rAF loop goes completely idle between ticks (0% background CPU).
 */

export interface InterpolatableCandleBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface CandleInterpolationOptions {
  /** Half-life in ms for exponential smoothing toward target (default 75ms -> ~95% in 320ms). */
  halfLifeMs?: number;
  /** Maximum frame delta clamp in ms to prevent teleport jumps after pause/backgrounding (default 50ms). */
  maxDtMs?: number;
  /** Asset decimal precision used to compute sub-pip convergence threshold (default 5). */
  pipDecimals?: number;
  /** Optional explicit convergence epsilon override. */
  snapEpsilon?: number;
}

export interface CandleStepResult {
  bar: InterpolatableCandleBar;
  changed: boolean;
  settled: boolean;
}

export interface LivePriceStepResult {
  price: number;
  changed: boolean;
  settled: boolean;
}

export const DEFAULT_INTERPOLATION_HALF_LIFE_MS = 75;
export const DEFAULT_MAX_FRAME_DT_MS = 50;

/**
 * Clamps frame delta `dtMs` into `[0, maxDtMs]` so tab switches or timer jitter
 * never produce negative deltas or jarring multi-second extrapolation leaps.
 */
export function clampFrameDeltaMs(
  dtMs: number,
  maxDtMs: number = DEFAULT_MAX_FRAME_DT_MS
): number {
  if (!Number.isFinite(dtMs) || dtMs <= 0) return 0;
  const safeMax = Number.isFinite(maxDtMs) && maxDtMs > 0 ? maxDtMs : DEFAULT_MAX_FRAME_DT_MS;
  return Math.min(dtMs, safeMax);
}

/**
 * Computes frame-rate-independent exponential interpolation factor `alpha` in `[0, 1]`.
 * At `dtMs = halfLifeMs`, `alpha === 0.5`.
 */
export function computeExpLerpAlpha(
  dtMs: number,
  halfLifeMs: number = DEFAULT_INTERPOLATION_HALF_LIFE_MS
): number {
  const clamped = clampFrameDeltaMs(dtMs, 250);
  if (clamped <= 0) return 0;
  const safeHalfLife = Number.isFinite(halfLifeMs) && halfLifeMs > 1 ? halfLifeMs : DEFAULT_INTERPOLATION_HALF_LIFE_MS;
  const alpha = 1 - Math.exp(-Math.LN2 * (clamped / safeHalfLife));
  return Math.max(0, Math.min(1, alpha));
}

/**
 * Computes a sub-pip snap threshold so visual interpolation glides smoothly
 * across sub-pixel increments and snaps cleanly onto the exact authoritative price.
 */
export function computeConvergenceEpsilon(pipDecimals: number = 5, snapEpsilon?: number): number {
  if (typeof snapEpsilon === 'number' && Number.isFinite(snapEpsilon) && snapEpsilon > 0) {
    return snapEpsilon;
  }
  const safeDecimals = Math.max(0, Math.min(8, Math.floor(Number.isFinite(pipDecimals) ? pipDecimals : 5)));
  return Math.pow(10, -safeDecimals) * 0.15;
}

function normalizeBarOhlc(bar: InterpolatableCandleBar): InterpolatableCandleBar {
  const open = Number(bar.open);
  const close = Number(bar.close);
  const high = Math.max(open, close, Number(bar.high));
  const low = Math.min(open, close, Number(bar.low));
  return {
    time: bar.time,
    open,
    high,
    low,
    close,
  };
}

/**
 * Advances the visually rendered live candle one animation frame toward the latest
 * authoritative shared candle state.
 *
 * Rules:
 * - If `current` is null or `target.time !== current.time` (new candle bucket or symbol reset),
 *   starts cleanly on `target` (for a new bucket, the candle opens at `target.open` and glides
 *   toward `target.close` if `target.close !== target.open`, keeping OHLC timestamps exact).
 * - For the same active candle (`target.time === current.time`):
 *   - `open` stays locked to authoritative `target.open`.
 *   - `close`, `high`, and `low` interpolate smoothly via exponential `lerp` toward `target`.
 *   - High/low invariants (`high >= max(open, close)` and `low <= min(open, close)`) are
 *     always preserved on every frame so wicks and bodies never detach or flicker.
 *   - Once within sub-pip epsilon, snaps to the exact `target` values and returns `settled: true`.
 */
export function stepInterpolatedCandleBar(
  current: InterpolatableCandleBar | null,
  target: InterpolatableCandleBar,
  dtMs: number,
  options: CandleInterpolationOptions = {}
): CandleStepResult {
  const safeTarget = normalizeBarOhlc(target);
  const eps = computeConvergenceEpsilon(options.pipDecimals ?? 5, options.snapEpsilon);

  if (!current || current.time !== safeTarget.time) {
    // New candle bucket or fresh chart load: preserve exact OHLC timestamp & open price.
    // If the newly opened candle already has slight tick movement, start from open and glide smoothly.
    if (
      current &&
      safeTarget.time > current.time &&
      Math.abs(safeTarget.close - safeTarget.open) > eps
    ) {
      const seedBar: InterpolatableCandleBar = {
        time: safeTarget.time,
        open: safeTarget.open,
        high: safeTarget.open,
        low: safeTarget.open,
        close: safeTarget.open,
      };
      return stepInterpolatedCandleBar(seedBar, safeTarget, dtMs, options);
    }
    return {
      bar: safeTarget,
      changed: true,
      settled: true,
    };
  }

  const clampedDt = clampFrameDeltaMs(dtMs, options.maxDtMs ?? DEFAULT_MAX_FRAME_DT_MS);
  if (clampedDt <= 0) {
    const alreadySettled =
      Math.abs(current.close - safeTarget.close) <= eps &&
      Math.abs(current.high - safeTarget.high) <= eps &&
      Math.abs(current.low - safeTarget.low) <= eps &&
      current.open === safeTarget.open;
    return {
      bar: alreadySettled ? safeTarget : current,
      changed: false,
      settled: alreadySettled,
    };
  }

  const alpha = computeExpLerpAlpha(clampedDt, options.halfLifeMs ?? DEFAULT_INTERPOLATION_HALF_LIFE_MS);

  const lerpVal = (cur: number, tgt: number): number => {
    const diff = tgt - cur;
    if (Math.abs(diff) <= eps) return tgt;
    return cur + diff * alpha;
  };

  const nextOpen = safeTarget.open;
  const nextClose = lerpVal(current.close, safeTarget.close);
  const rawHigh = lerpVal(current.high, safeTarget.high);
  const rawLow = lerpVal(current.low, safeTarget.low);

  const nextHigh = Math.max(nextOpen, nextClose, rawHigh);
  const nextLow = Math.min(nextOpen, nextClose, rawLow);

  const settled =
    Math.abs(nextClose - safeTarget.close) <= eps &&
    Math.abs(nextHigh - safeTarget.high) <= eps &&
    Math.abs(nextLow - safeTarget.low) <= eps;

  const finalBar: InterpolatableCandleBar = settled
    ? safeTarget
    : {
        time: safeTarget.time,
        open: nextOpen,
        high: nextHigh,
        low: nextLow,
        close: nextClose,
      };

  const changed =
    finalBar.open !== current.open ||
    finalBar.close !== current.close ||
    finalBar.high !== current.high ||
    finalBar.low !== current.low;

  return {
    bar: finalBar,
    changed,
    settled,
  };
}

/**
 * Advances a scalar live display price smoothly toward the authoritative target price.
 */
export function stepInterpolatedLivePrice(
  currentPrice: number | null,
  targetPrice: number,
  dtMs: number,
  options: CandleInterpolationOptions = {}
): LivePriceStepResult {
  if (!Number.isFinite(targetPrice) || targetPrice <= 0) {
    return {
      price: currentPrice && Number.isFinite(currentPrice) ? currentPrice : 0,
      changed: false,
      settled: true,
    };
  }
  const eps = computeConvergenceEpsilon(options.pipDecimals ?? 5, options.snapEpsilon);
  if (currentPrice === null || !Number.isFinite(currentPrice) || currentPrice <= 0) {
    return { price: targetPrice, changed: true, settled: true };
  }
  const diff = targetPrice - currentPrice;
  if (Math.abs(diff) <= eps) {
    return { price: targetPrice, changed: currentPrice !== targetPrice, settled: true };
  }
  const clampedDt = clampFrameDeltaMs(dtMs, options.maxDtMs ?? DEFAULT_MAX_FRAME_DT_MS);
  if (clampedDt <= 0) {
    return { price: currentPrice, changed: false, settled: false };
  }
  const alpha = computeExpLerpAlpha(clampedDt, options.halfLifeMs ?? DEFAULT_INTERPOLATION_HALF_LIFE_MS);
  const next = currentPrice + diff * alpha;
  if (Math.abs(targetPrice - next) <= eps) {
    return { price: targetPrice, changed: true, settled: true };
  }
  return { price: next, changed: next !== currentPrice, settled: false };
}
