/**
 * Pure frame-paced visual interpolation engine for live candlestick & price-line animation.
 *
 * Strictly visual-only:
 * - Never alters underlying shared price feed values, OHLC candle timestamps, or settlement math.
 * - Uses ONE unified scalar `displayPrice` per frame driven by clamped `dt` and exponential
 *   smoothing (`alpha = 1 - Math.exp(-speed * dt)`).
 * - Derives BOTH the live price line / right-axis badge / expiry marker AND the active candle's
 *   live `close` / `high` / `low` / body geometry from that exact same `displayPrice`,
 *   eliminating any lag or desync between the price line and active candle.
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
  /** Half-life in ms for exponential smoothing toward target (default 60ms -> crisp, fluid glide). */
  halfLifeMs?: number;
  /** Optional explicit exponential decay rate `speed` (per ms) for `alpha = 1 - Math.exp(-speed * dt)`. */
  speed?: number;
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

export interface UnifiedLiveFrameInput {
  /** Current unified `displayPrice` from the previous frame (null on first load / reset). */
  currentDisplayPrice: number | null;
  /** Currently rendered active candle bar on screen (null on first load / reset). */
  currentBar: InterpolatableCandleBar | null;
  /** Latest authoritative shared candle bar from the feed (`time`, `open`, `high`, `low`, `close`). */
  targetBar: InterpolatableCandleBar;
  /** Latest authoritative shared live tick price (defaults to `targetBar.close` when omitted/invalid). */
  targetPrice: number;
  /** Previous candle's finalized close price used on rollover to eliminate ghost gaps. */
  prevClosedClose?: number | null;
  /** Whether to snap a newly opened candle's `open` to `prevClosedClose` when adjacent. */
  snapRolloverOpen?: boolean;
  /** Elapsed milliseconds since previous animation frame. */
  dtMs: number;
}

export interface UnifiedLiveFrameResult {
  /** Single authoritative visual price for BOTH price line overlays and candle close. */
  displayPrice: number;
  /** Active candle bar derived directly from `displayPrice`. */
  bar: InterpolatableCandleBar;
  /** True when this frame crossed into a newer candle bucket. */
  rolledOver: boolean;
  /** True when `displayPrice` or bar geometry changed since the previous frame. */
  changed: boolean;
  /** True when `displayPrice` and bar have converged to the exact shared target state. */
  settled: boolean;
}

export const DEFAULT_INTERPOLATION_HALF_LIFE_MS = 60;
/** Exponential rate equivalent to `DEFAULT_INTERPOLATION_HALF_LIFE_MS`: `alpha = 1 - Math.exp(-speed * dt)`. */
export const DEFAULT_INTERPOLATION_SPEED = Math.LN2 / DEFAULT_INTERPOLATION_HALF_LIFE_MS;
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
 * Uses `alpha = 1 - Math.exp(-speed * dtMs)` where `speed = Math.LN2 / halfLifeMs` by default.
 */
export function computeExpLerpAlpha(
  dtMs: number,
  halfLifeMs: number = DEFAULT_INTERPOLATION_HALF_LIFE_MS,
  speedOverride?: number
): number {
  const clamped = clampFrameDeltaMs(dtMs, 250);
  if (clamped <= 0) return 0;
  const speed =
    typeof speedOverride === 'number' && Number.isFinite(speedOverride) && speedOverride > 0
      ? speedOverride
      : Math.LN2 /
        (Number.isFinite(halfLifeMs) && halfLifeMs > 1
          ? halfLifeMs
          : DEFAULT_INTERPOLATION_HALF_LIFE_MS);
  const alpha = 1 - Math.exp(-speed * clamped);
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
 * Advances the SINGLE unified `displayPrice` and derives the active candle bar from it
 * in one atomic frame step so the price line, right-axis badge, diamond marker, expiry
 * countdown height, and active candle close/body/wick NEVER lag or drift apart.
 *
 * Guaranteed invariants on EVERY frame:
 * 1. `result.bar.close === result.displayPrice` (exact bit-for-bit lock).
 * 2. `result.bar.open === authoritativeOpen` (snapped to previous close on rollover when requested).
 * 3. `result.bar.high >= Math.max(result.bar.open, result.displayPrice)`.
 * 4. `result.bar.low <= Math.min(result.bar.open, result.displayPrice)`.
 * 5. `result.bar.time === targetBar.time` (shared server/feed candle slot preserved).
 */
export function stepUnifiedLiveFrame(
  input: UnifiedLiveFrameInput,
  options: CandleInterpolationOptions = {}
): UnifiedLiveFrameResult {
  const safeTargetBar = normalizeBarOhlc(input.targetBar);
  const validTargetPrice =
    Number.isFinite(input.targetPrice) && input.targetPrice > 0
      ? input.targetPrice
      : safeTargetBar.close;
  const eps = computeConvergenceEpsilon(options.pipDecimals ?? 5, options.snapEpsilon);
  const maxDtMs = options.maxDtMs ?? DEFAULT_MAX_FRAME_DT_MS;
  const clampedDt = clampFrameDeltaMs(input.dtMs, maxDtMs);
  const alpha = computeExpLerpAlpha(
    clampedDt,
    options.halfLifeMs ?? DEFAULT_INTERPOLATION_HALF_LIFE_MS,
    options.speed
  );

  // Fresh load or symbol/timeframe reset: lock both displayPrice & candle directly onto shared target.
  if (!input.currentBar || input.targetBar.time < input.currentBar.time) {
    const exactHigh = Math.max(safeTargetBar.open, safeTargetBar.high, validTargetPrice);
    const exactLow = Math.min(safeTargetBar.open, safeTargetBar.low, validTargetPrice);
    return {
      displayPrice: validTargetPrice,
      bar: {
        time: safeTargetBar.time,
        open: safeTargetBar.open,
        high: exactHigh,
        low: exactLow,
        close: validTargetPrice,
      },
      rolledOver: false,
      changed: true,
      settled: true,
    };
  }

  // New candle bucket rollover: snap open cleanly to previous close boundary (if requested)
  // and re-anchor displayPrice to the new candle's open so there is zero ghost gap.
  if (safeTargetBar.time > input.currentBar.time) {
    const prevCloseCandidate =
      typeof input.prevClosedClose === 'number' &&
      Number.isFinite(input.prevClosedClose) &&
      input.prevClosedClose > 0
        ? input.prevClosedClose
        : input.currentBar.close;
    const useSnappedOpen =
      Boolean(input.snapRolloverOpen) &&
      Number.isFinite(prevCloseCandidate) &&
      prevCloseCandidate > 0;
    const anchoredOpen = useSnappedOpen ? prevCloseCandidate : safeTargetBar.open;

    const diffFromOpen = validTargetPrice - anchoredOpen;
    if (Math.abs(diffFromOpen) <= eps || clampedDt <= 0) {
      const displayPrice = Math.abs(diffFromOpen) <= eps ? validTargetPrice : anchoredOpen;
      const bar: InterpolatableCandleBar = {
        time: safeTargetBar.time,
        open: anchoredOpen,
        high: Math.max(anchoredOpen, displayPrice),
        low: Math.min(anchoredOpen, displayPrice),
        close: displayPrice,
      };
      return {
        displayPrice,
        bar,
        rolledOver: true,
        changed: true,
        settled: Math.abs(validTargetPrice - displayPrice) <= eps,
      };
    }

    const nextDisplayPrice = anchoredOpen + diffFromOpen * alpha;
    const settled = Math.abs(validTargetPrice - nextDisplayPrice) <= eps;
    const finalDisplayPrice = settled ? validTargetPrice : nextDisplayPrice;

    const highBase = settled
      ? Math.max(anchoredOpen, safeTargetBar.high, finalDisplayPrice)
      : Math.max(anchoredOpen, finalDisplayPrice);
    const lowBase = settled
      ? Math.min(anchoredOpen, safeTargetBar.low, finalDisplayPrice)
      : Math.min(anchoredOpen, finalDisplayPrice);

    return {
      displayPrice: finalDisplayPrice,
      bar: {
        time: safeTargetBar.time,
        open: anchoredOpen,
        high: highBase,
        low: lowBase,
        close: finalDisplayPrice,
      },
      rolledOver: true,
      changed: true,
      settled,
    };
  }

  // Same active candle bucket: step ONE scalar `displayPrice` and derive the entire active candle from it.
  const activeOpen = input.currentBar.open;
  const startPrice =
    input.currentDisplayPrice !== null &&
    Number.isFinite(input.currentDisplayPrice) &&
    input.currentDisplayPrice > 0
      ? input.currentDisplayPrice
      : input.currentBar.close;

  const diff = validTargetPrice - startPrice;
  const alreadyAtTarget = Math.abs(diff) <= eps;

  let nextDisplayPrice = startPrice;
  let priceSettled = alreadyAtTarget;

  if (alreadyAtTarget) {
    nextDisplayPrice = validTargetPrice;
    priceSettled = true;
  } else if (clampedDt > 0) {
    const stepped = startPrice + diff * alpha;
    if (Math.abs(validTargetPrice - stepped) <= eps) {
      nextDisplayPrice = validTargetPrice;
      priceSettled = true;
    } else {
      nextDisplayPrice = stepped;
      priceSettled = false;
    }
  }

  // Keep candle close locked identically to displayPrice.
  // Keep historical intra-candle wicks without letting unreached future spikes jump ahead of displayPrice.
  const nextHigh = priceSettled
    ? Math.max(activeOpen, input.currentBar.high, safeTargetBar.high, nextDisplayPrice)
    : Math.max(activeOpen, input.currentBar.high, nextDisplayPrice);
  const nextLow = priceSettled
    ? Math.min(activeOpen, input.currentBar.low, safeTargetBar.low, nextDisplayPrice)
    : Math.min(activeOpen, input.currentBar.low, nextDisplayPrice);

  const nextBar: InterpolatableCandleBar = {
    time: safeTargetBar.time,
    open: activeOpen,
    high: nextHigh,
    low: nextLow,
    close: nextDisplayPrice,
  };

  const changed =
    nextDisplayPrice !== input.currentDisplayPrice ||
    nextBar.open !== input.currentBar.open ||
    nextBar.high !== input.currentBar.high ||
    nextBar.low !== input.currentBar.low ||
    nextBar.close !== input.currentBar.close;

  return {
    displayPrice: nextDisplayPrice,
    bar: nextBar,
    rolledOver: false,
    changed,
    settled: priceSettled,
  };
}

/**
 * Advances the visually rendered live candle one animation frame toward the latest
 * authoritative shared candle state (kept for backward compatibility).
 */
export function stepInterpolatedCandleBar(
  current: InterpolatableCandleBar | null,
  target: InterpolatableCandleBar,
  dtMs: number,
  options: CandleInterpolationOptions = {}
): CandleStepResult {
  const safeTarget = normalizeBarOhlc(target);
  const res = stepUnifiedLiveFrame(
    {
      currentDisplayPrice: current ? current.close : null,
      currentBar: current,
      targetBar: safeTarget,
      targetPrice: safeTarget.close,
      dtMs,
    },
    options
  );
  return {
    bar: res.bar,
    changed: res.changed,
    settled: res.settled,
  };
}

/**
 * Advances a scalar live display price smoothly toward the authoritative target price
 * (kept for backward compatibility).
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
  const alpha = computeExpLerpAlpha(
    clampedDt,
    options.halfLifeMs ?? DEFAULT_INTERPOLATION_HALF_LIFE_MS,
    options.speed
  );
  const next = currentPrice + diff * alpha;
  if (Math.abs(targetPrice - next) <= eps) {
    return { price: targetPrice, changed: true, settled: true };
  }
  return { price: next, changed: next !== currentPrice, settled: false };
}
