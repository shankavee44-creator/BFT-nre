/**
 * Formats an active trade's remaining time in seconds cleanly with zero-padding:
 * - >= 3600s (1 hour or more): HH:MM:SS (e.g., 14318 -> "03:58:38")
 * - <  3600s (under 1 hour):   MM:SS    (e.g., 865   -> "14:25")
 */
export function formatTradeCountdown(remainingSeconds: number): string {
  if (typeof remainingSeconds !== 'number' || !Number.isFinite(remainingSeconds) || remainingSeconds <= 0) {
    return '00:00';
  }
  const totalSec = Math.floor(remainingSeconds);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');

  if (hours >= 1) {
    const hh = String(hours).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  return `${mm}:${ss}`;
}

/**
 * Formats an active trade's remaining milliseconds into HH:MM:SS (>= 1h) or MM:SS (< 1h)
 * using ceil-to-second rounding so countdown ticks align cleanly with expiration.
 */
export function formatTradeCountdownFromMs(remainingMs: number): string {
  if (typeof remainingMs !== 'number' || !Number.isFinite(remainingMs) || remainingMs <= 0) {
    return '00:00';
  }
  return formatTradeCountdown(Math.ceil(remainingMs / 1000));
}
