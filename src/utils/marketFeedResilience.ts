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

/**
 * Returns true when the browser tab is visible (or when running outside a DOM, e.g. SSR/Worker/tests).
 */
export function isPageVisible(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState !== 'hidden';
}

export interface PollBackoffConfig {
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_POLL_BACKOFF_CONFIG: PollBackoffConfig = {
  baseDelayMs: 2000,
  maxDelayMs: 30000,
};

/**
 * Controlled exponential backoff gate for periodic REST polling loops.
 * Prevents failed fetches from hammering the server or UI thread in tight retry loops.
 */
export class PollBackoffController {
  private failures = 0;
  private nextAllowedAtMs = 0;
  private readonly config: PollBackoffConfig;

  constructor(config: Partial<PollBackoffConfig> = {}) {
    this.config = {
      baseDelayMs: config.baseDelayMs ?? DEFAULT_POLL_BACKOFF_CONFIG.baseDelayMs,
      maxDelayMs: config.maxDelayMs ?? DEFAULT_POLL_BACKOFF_CONFIG.maxDelayMs,
    };
  }

  public canAttempt(nowMs: number = Date.now()): boolean {
    return nowMs >= this.nextAllowedAtMs;
  }

  public getFailureCount(): number {
    return this.failures;
  }

  public getNextAllowedAtMs(): number {
    return this.nextAllowedAtMs;
  }

  public recordSuccess(): void {
    this.failures = 0;
    this.nextAllowedAtMs = 0;
  }

  public recordFailure(nowMs: number = Date.now()): number {
    this.failures += 1;
    const rawDelay = this.config.baseDelayMs * Math.pow(2, Math.min(6, this.failures - 1));
    const delayMs = Math.min(this.config.maxDelayMs, rawDelay);
    this.nextAllowedAtMs = nowMs + delayMs;
    return delayMs;
  }

  public reset(): void {
    this.failures = 0;
    this.nextAllowedAtMs = 0;
  }
}

export interface FetchJsonTimeoutOptions {
  timeoutMs?: number;
  headers?: Record<string, string>;
  cache?: RequestCache;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface FetchJsonResult<T = any> {
  ok: boolean;
  status: number;
  data: T | null;
  aborted: boolean;
  isHtmlFallback: boolean;
}

/**
 * Fetches JSON with an AbortController timeout and HTML-fallback guard.
 * Never throws on abort/timeout/network failure; returns a clean structured result.
 */
export async function fetchJsonWithTimeout<T = any>(
  url: string,
  options: FetchJsonTimeoutOptions = {}
): Promise<FetchJsonResult<T>> {
  const timeoutMs = Math.max(250, options.timeoutMs ?? 4500);
  const fetchFn = options.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetchFn) {
    return { ok: false, status: 0, data: null, aborted: false, isHtmlFallback: false };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;

  const onExternalAbort = () => {
    try {
      controller?.abort();
    } catch {
      // ignore
    }
  };

  if (options.signal) {
    if (options.signal.aborted) {
      return { ok: false, status: 0, data: null, aborted: true, isHtmlFallback: false };
    }
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timeoutHandle =
    controller !== null
      ? setTimeout(() => {
          timedOut = true;
          try {
            controller.abort();
          } catch {
            // ignore
          }
        }, timeoutMs)
      : null;

  try {
    const res = await fetchFn(url, {
      cache: options.cache ?? 'no-store',
      headers: {
        Accept: 'application/json',
        ...(options.headers ?? {}),
      },
      signal: controller?.signal,
    });

    const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
    const isHtmlFallback = contentType.includes('text/html');
    if (!res.ok || isHtmlFallback) {
      return {
        ok: false,
        status: res.status || 0,
        data: null,
        aborted: false,
        isHtmlFallback,
      };
    }

    const text = await res.text();
    if (!text) {
      return { ok: false, status: res.status, data: null, aborted: false, isHtmlFallback: false };
    }
    const trimmed = text.trim();
    if (trimmed.startsWith('<')) {
      return { ok: false, status: res.status, data: null, aborted: false, isHtmlFallback: true };
    }
    const data = JSON.parse(trimmed) as T;
    return { ok: true, status: res.status, data, aborted: false, isHtmlFallback: false };
  } catch {
    return {
      ok: false,
      status: 0,
      data: null,
      aborted: timedOut || Boolean(options.signal?.aborted),
      isHtmlFallback: false,
    };
  } finally {
    if (timeoutHandle !== null) {
      clearTimeout(timeoutHandle);
    }
    if (options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

