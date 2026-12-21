/**
 * Pure resilience helpers for external WebSocket and server stream fallback handling.
 * Prevents console error spam on handshake failures (e.g., HTTP 530 / close code 1006)
 * using controlled exponential backoff and circuit-breaker cooldowns.
 */

export interface ReconnectBackoffConfig {
  baseDelayMs: number;
  maxDelayMs: number;
  maxAttemptsBeforeFallback: number;
  circuitBreakerCooldownMs: number;
}

export interface ReconnectState {
  failedAttempts: number;
  cooldownUntilMs: number;
  mode: 'idle' | 'connected' | 'retrying' | 'fallback';
}

export const DEFAULT_WS_BACKOFF_CONFIG: ReconnectBackoffConfig = {
  baseDelayMs: 5000,
  maxDelayMs: 60000,
  maxAttemptsBeforeFallback: 2,
  circuitBreakerCooldownMs: 10 * 60 * 1000, // 10 minutes before retrying after hard handshake failure
};

export function createInitialReconnectState(cooldownUntilMs = 0): ReconnectState {
  const now = Date.now();
  if (cooldownUntilMs > now) {
    return {
      failedAttempts: DEFAULT_WS_BACKOFF_CONFIG.maxAttemptsBeforeFallback,
      cooldownUntilMs,
      mode: 'fallback',
    };
  }
  return {
    failedAttempts: 0,
    cooldownUntilMs: 0,
    mode: 'idle',
  };
}

/**
 * Returns whether an external WebSocket connection attempt is permitted at `nowMs`.
 */
export function canAttemptExternalConnection(
  state: ReconnectState,
  nowMs: number = Date.now(),
  config: ReconnectBackoffConfig = DEFAULT_WS_BACKOFF_CONFIG
): boolean {
  if (state.cooldownUntilMs > nowMs) {
    return false;
  }
  if (state.failedAttempts >= config.maxAttemptsBeforeFallback) {
    return false;
  }
  return true;
}

/**
 * Computes controlled exponential backoff delay in milliseconds.
 */
export function computeBackoffDelayMs(
  failedAttempts: number,
  config: ReconnectBackoffConfig = DEFAULT_WS_BACKOFF_CONFIG
): number {
  const safeAttempts = Math.max(1, Math.floor(failedAttempts));
  const raw = config.baseDelayMs * Math.pow(3, Math.min(4, safeAttempts - 1));
  return Math.min(config.maxDelayMs, raw);
}

/**
 * Records a connection/handshake failure (such as HTTP 530 or abnormal close 1006)
 * and transitions smoothly into either a controlled retry delay or full server-feed fallback.
 */
export function recordConnectionFailure(
  state: ReconnectState,
  nowMs: number = Date.now(),
  options?: { isHandshakeFailure?: boolean; config?: ReconnectBackoffConfig }
): { nextState: ReconnectState; retryDelayMs: number | null; shouldFallbackToServer: boolean } {
  const config = options?.config ?? DEFAULT_WS_BACKOFF_CONFIG;
  const nextAttempts = state.failedAttempts + 1;

  // Immediate circuit-breaker on handshake failure (never opened -> e.g. 530 / blocked origin)
  // or once retry cap is reached.
  if (options?.isHandshakeFailure || nextAttempts >= config.maxAttemptsBeforeFallback) {
    return {
      nextState: {
        failedAttempts: Math.max(nextAttempts, config.maxAttemptsBeforeFallback),
        cooldownUntilMs: nowMs + config.circuitBreakerCooldownMs,
        mode: 'fallback',
      },
      retryDelayMs: null,
      shouldFallbackToServer: true,
    };
  }

  const retryDelayMs = computeBackoffDelayMs(nextAttempts, config);
  return {
    nextState: {
      failedAttempts: nextAttempts,
      cooldownUntilMs: 0,
      mode: 'retrying',
    },
    retryDelayMs,
    shouldFallbackToServer: false,
  };
}

/**
 * Resets failure state when a connection succeeds.
 */
export function recordConnectionSuccess(): ReconnectState {
  return {
    failedAttempts: 0,
    cooldownUntilMs: 0,
    mode: 'connected',
  };
}
