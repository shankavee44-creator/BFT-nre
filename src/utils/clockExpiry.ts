import { MAX_TRADE_DURATION_SECONDS, MIN_TRADE_DURATION_SECONDS } from './propRules';
import { formatTimeHHMM } from './tradeRowFormatter';

/**
 * Minimum purchase-to-expiry cutoff buffer for fixed wall-clock slots.
 * Enforces >= 30 seconds across all accounts (also satisfying Funded >= 30s minimum duration).
 */
export const MIN_CLOCK_EXPIRY_BUFFER_SECONDS = MIN_TRADE_DURATION_SECONDS; // 30s
export const MAX_CLOCK_EXPIRY_HORIZON_SECONDS = MAX_TRADE_DURATION_SECONDS; // 4h (14400s)

export interface ClockIntervalPreset {
  label: string;
  intervalSeconds: number;
}

export const CLOCK_QUICK_PRESETS: readonly ClockIntervalPreset[] = [
  { label: '1m', intervalSeconds: 60 },
  { label: '5m', intervalSeconds: 300 },
  { label: '15m', intervalSeconds: 900 },
  { label: '1h', intervalSeconds: 3600 },
] as const;

export const CLOCK_POPOVER_INTERVAL_PRESETS: readonly ClockIntervalPreset[] = [
  { label: '1m', intervalSeconds: 60 },
  { label: '5m', intervalSeconds: 300 },
  { label: '15m', intervalSeconds: 900 },
  { label: '30m', intervalSeconds: 1800 },
  { label: '1h', intervalSeconds: 3600 },
] as const;

export interface ClockExpirySlot {
  /** Authoritative UTC epoch timestamp (ms) aligned to a clean wall-clock boundary (:00.000s). */
  expiresAtMs: number;
  /** Static 24-hour UTC HH:MM label (no ticking seconds). */
  labelHHMM: string;
  /** Remaining whole seconds from nowMs to expiresAtMs (always >= minBufferSeconds). */
  remainingSeconds: number;
  /** Human-readable horizon tag (e.g. "1m", "5m", "15m", "30m", "1h", "2h"). */
  horizonTag: string;
}

/**
 * Computes the earliest clean UTC wall-clock slot aligned to `intervalSeconds`
 * that satisfies `slotMs - nowMs >= minBufferSeconds * 1000`.
 *
 * Example (minBufferSeconds = 30):
 * - now = 12:04:20, interval = 60s  -> 12:05:00 (40s remaining)
 * - now = 12:04:31, interval = 60s  -> 12:06:00 (12:05 is only 29s away -> skipped)
 * - now = 12:04:35, interval = 300s -> 12:10:00 (12:05 is only 25s away -> skipped)
 */
export function getNextValidClockSlot(
  nowMs: number,
  intervalSeconds: number = 60,
  minBufferSeconds: number = MIN_CLOCK_EXPIRY_BUFFER_SECONDS
): number {
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const safeIntervalSec = Math.max(60, Math.floor(intervalSeconds));
  const safeBufferSec = Math.max(MIN_CLOCK_EXPIRY_BUFFER_SECONDS, Math.floor(minBufferSeconds));
  const intervalMs = safeIntervalSec * 1000;
  const earliestValidMs = safeNowMs + safeBufferSec * 1000;
  return Math.ceil(earliestValidMs / intervalMs) * intervalMs;
}

/**
 * Maps a Timer Mode duration (seconds) to the closest clean Clock Mode slot interval
 * when switching from Timer Mode to Clock Mode.
 */
export function mapTimerDurationToClockInterval(durationSeconds: number): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 180) return 60;
  if (durationSeconds <= 600) return 300;
  if (durationSeconds <= 1200) return 900;
  if (durationSeconds <= 2700) return 1800;
  return 3600;
}

/**
 * Generates an ordered, deduplicated list of clean future UTC wall-clock slots:
 * - Next 5 clean 1-minute slots
 * - Clean 5-minute boundaries up to +30m
 * - Clean 15-minute boundaries up to +60m
 * - Clean 30-minute boundaries up to +2h
 * - Clean 1-hour boundaries up to +4h (MAX_CLOCK_EXPIRY_HORIZON_SECONDS)
 *
 * Every returned slot strictly satisfies:
 *   nowMs + minBufferSeconds * 1000 <= slotMs <= nowMs + maxHorizonSeconds * 1000
 */
export function generateValidClockSlots(
  nowMs: number,
  minBufferSeconds: number = MIN_CLOCK_EXPIRY_BUFFER_SECONDS,
  maxHorizonSeconds: number = MAX_CLOCK_EXPIRY_HORIZON_SECONDS,
  timeZone?: string
): ClockExpirySlot[] {
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const safeBufferSec = Math.max(MIN_CLOCK_EXPIRY_BUFFER_SECONDS, Math.floor(minBufferSeconds));
  const safeHorizonSec = Math.max(safeBufferSec + 60, Math.floor(maxHorizonSeconds));
  const earliestValidMs = safeNowMs + safeBufferSec * 1000;
  const maxAllowedMs = safeNowMs + safeHorizonSec * 1000;

  const slotSet = new Set<number>();

  const addRange = (intervalSec: number, limitOffsetSec: number, maxCount?: number) => {
    const stepMs = intervalSec * 1000;
    const capMs = Math.min(maxAllowedMs, safeNowMs + limitOffsetSec * 1000);
    let cursor = getNextValidClockSlot(safeNowMs, intervalSec, safeBufferSec);
    let added = 0;
    while (cursor <= capMs) {
      if (cursor >= earliestValidMs && cursor <= maxAllowedMs) {
        slotSet.add(cursor);
        added += 1;
        if (maxCount !== undefined && added >= maxCount) break;
      }
      cursor += stepMs;
    }
  };

  addRange(60, 10 * 60, 5);
  addRange(300, 30 * 60);
  addRange(900, 60 * 60);
  addRange(1800, 2 * 3600);
  addRange(3600, safeHorizonSec);

  const sortedEpochs = Array.from(slotSet).sort((a, b) => a - b);

  return sortedEpochs.map((expiresAtMs) => {
    const remainingSeconds = Math.max(
      safeBufferSec,
      Math.round((expiresAtMs - safeNowMs) / 1000)
    );
    return {
      expiresAtMs,
      labelHHMM: formatClockSlotHHMM(expiresAtMs, timeZone),
      remainingSeconds,
      horizonTag: formatClockHorizonTag(remainingSeconds),
    };
  });
}

/**
 * Formats a fixed clock slot epoch as strict 24-hour `HH:MM` (never shows seconds)
 * in the user's selected IANA timezone (or UTC when omitted).
 */
export function formatClockSlotHHMM(expiresAtMs: number, timeZone?: string): string {
  return formatTimeHHMM(expiresAtMs, timeZone);
}

/**
 * Formats a compact horizon indicator for a clock slot inside the selector popover.
 */
export function formatClockHorizonTag(remainingSeconds: number): string {
  const safeSec = Math.max(0, Math.round(remainingSeconds));
  if (safeSec < 90) return '~1m';
  if (safeSec < 3600) return `~${Math.round(safeSec / 60)}m`;
  const hours = safeSec / 3600;
  return Number.isInteger(hours) ? `${hours}h` : `~${hours.toFixed(1)}h`;
}

/**
 * Validates a currently selected clock slot against `nowMs` and `minBufferSeconds`.
 * If the slot is unset, unaligned, past, too close (< minBufferSeconds), or beyond max horizon,
 * returns the earliest valid future clock slot (never past or negative).
 */
export function resolveActiveClockExpirySlot(
  selectedSlotMs: number | null | undefined,
  nowMs: number,
  minBufferSeconds: number = MIN_CLOCK_EXPIRY_BUFFER_SECONDS,
  maxHorizonSeconds: number = MAX_CLOCK_EXPIRY_HORIZON_SECONDS
): number {
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const safeBufferSec = Math.max(MIN_CLOCK_EXPIRY_BUFFER_SECONDS, Math.floor(minBufferSeconds));
  const safeHorizonSec = Math.max(safeBufferSec + 60, Math.floor(maxHorizonSeconds));
  const earliestValidMs = safeNowMs + safeBufferSec * 1000;
  const maxAllowedMs = safeNowMs + safeHorizonSec * 1000;

  if (
    typeof selectedSlotMs === 'number' &&
    Number.isFinite(selectedSlotMs) &&
    selectedSlotMs % 60_000 === 0 &&
    selectedSlotMs >= earliestValidMs &&
    selectedSlotMs <= maxAllowedMs
  ) {
    return selectedSlotMs;
  }

  return getNextValidClockSlot(safeNowMs, 60, safeBufferSec);
}

/**
 * Steps strictly forward (`up`) or backward (`down`) across valid future clock slots.
 * Never returns a past slot, a slot inside the cutoff window, or a negative duration.
 */
export function stepClockExpirySlot(
  currentSlotMs: number | null | undefined,
  direction: 'up' | 'down',
  nowMs: number,
  minBufferSeconds: number = MIN_CLOCK_EXPIRY_BUFFER_SECONDS
): number {
  const slots = generateValidClockSlots(nowMs, minBufferSeconds);
  if (slots.length === 0) {
    return getNextValidClockSlot(nowMs, 60, minBufferSeconds);
  }
  const resolved = resolveActiveClockExpirySlot(currentSlotMs, nowMs, minBufferSeconds);

  if (direction === 'up') {
    const next = slots.find((s) => s.expiresAtMs > resolved);
    return next ? next.expiresAtMs : slots[slots.length - 1].expiresAtMs;
  }

  let prev: ClockExpirySlot | null = null;
  for (const s of slots) {
    if (s.expiresAtMs < resolved) {
      prev = s;
    } else {
      break;
    }
  }
  return prev ? prev.expiresAtMs : slots[0].expiresAtMs;
}

/**
 * Resolves exact trade execution timing (`startTimeMs`, `endTimeMs`, `durationSeconds`)
 * for both Timer Mode and Clock Mode using the single authoritative synced UTC clock.
 */
export function resolveTradeExpiryTiming(params: {
  expiryMode: 'timer' | 'time';
  syncedNowMs: number;
  timerDurationSeconds: number;
  selectedClockExpiryMs?: number | null;
  explicitTargetDurationSeconds?: number;
  minClockBufferSeconds?: number;
}): {
  startTimeMs: number;
  endTimeMs: number;
  durationSeconds: number;
  usedClockSlot: boolean;
} {
  const startTimeMs = Number.isFinite(params.syncedNowMs) ? params.syncedNowMs : Date.now();

  // Explicit duration override (e.g., Double Up on an existing trade) or Timer Mode
  if (
    params.explicitTargetDurationSeconds !== undefined ||
    params.expiryMode === 'timer'
  ) {
    const durationSeconds = Math.max(
      1,
      Math.round(params.explicitTargetDurationSeconds ?? params.timerDurationSeconds)
    );
    return {
      startTimeMs,
      endTimeMs: startTimeMs + durationSeconds * 1000,
      durationSeconds,
      usedClockSlot: false,
    };
  }

  const minBuf = Math.max(
    MIN_CLOCK_EXPIRY_BUFFER_SECONDS,
    Math.floor(params.minClockBufferSeconds ?? MIN_CLOCK_EXPIRY_BUFFER_SECONDS)
  );
  const endTimeMs = resolveActiveClockExpirySlot(
    params.selectedClockExpiryMs,
    startTimeMs,
    minBuf
  );
  const durationSeconds = Math.max(
    minBuf,
    Math.round((endTimeMs - startTimeMs) / 1000)
  );

  return {
    startTimeMs,
    endTimeMs,
    durationSeconds,
    usedClockSlot: true,
  };
}
