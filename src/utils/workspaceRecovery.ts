export const WORKSPACE_RESUME_EVENT = 'bft-workspace-resume';
export const RENDER_ERROR_EVENT = 'bft-render-error';
export const CHUNK_RELOAD_HASH_KEY = 'bft_chunk_reload_hash_v1';
export const CHUNK_RELOAD_TS_KEY = 'bft_chunk_reload_ts_v1';
export const RENDER_ERROR_LOG_KEY = 'bft_last_render_errors_v1';

export const MAX_RAPID_AUTO_RETRIES = 2;
export const RETRY_WINDOW_MS = 15_000;
export const CHUNK_RELOAD_COOLDOWN_MS = 60_000;
export const RESUME_GRACE_MS = 2_500;
export const RESUME_EVENT_COOLDOWN_MS = 800;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ChunkReloadOptions {
  buildId: string;
  storage?: StorageLike | null;
  reload?: () => void;
  nowMs?: number;
  cooldownMs?: number;
}

export interface ChunkReloadResult {
  reloaded: boolean;
  reason: 'reloaded' | 'already_reloaded_for_build' | 'no_reload_fn';
}

export type BoundaryRetryAction =
  | 'chunk_reload'
  | 'silent_retry'
  | 'show_fallback';

export interface BoundaryRetryInput {
  error: unknown;
  retryCount: number;
  lastErrorAtMs: number;
  nowMs: number;
  isHiddenOrResuming: boolean;
  windowMs?: number;
  maxRapidRetries?: number;
}

export interface BoundaryRetryDecision {
  action: BoundaryRetryAction;
  nextRetryCount: number;
  nextLastErrorAtMs: number;
  delayMs: number;
}

export interface RenderErrorDiagnostic {
  scope: string;
  name: string;
  message: string;
  componentStack: string;
  buildId: string;
  route: string;
  viewport: string;
  accountMode?: string;
  timezone?: string;
  timestamp: number;
}

export function extractFirstStackLines(rawStack: unknown, maxLines = 3): string {
  const text = String(rawStack || '').trim();
  if (!text) return '';
  const limit = Math.max(1, Math.min(10, Math.floor(safeFiniteNumber(maxLines, 3))));
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return '';
  return lines.slice(0, limit).join('\n');
}

export function truncateDiagnosticStack(rawStack: unknown, maxChars = 600): string {
  const text = String(rawStack || '').trim();
  if (!text) return '';
  const limit = Math.max(80, Math.floor(safeFiniteNumber(maxChars, 600)));
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

/**
 * Pure gate controlling whether the compact technical diagnostic badge is rendered
 * inside a ScopedErrorBoundary fallback (dev, admin users, or explicit ?debug=1 only).
 */
export function shouldDisplayDiagnosticDetails(options?: {
  explicitFlag?: boolean;
  isDev?: boolean;
  isAdmin?: boolean;
  search?: string;
}): boolean {
  if (options?.explicitFlag === true) return true;
  if (options?.isDev === true) return true;
  if (options?.isAdmin === true) return true;
  const rawSearch =
    options?.search ??
    (typeof window !== 'undefined' && window.location ? window.location.search : '');
  if (typeof rawSearch === 'string' && rawSearch.length > 0) {
    try {
      const params = new URLSearchParams(rawSearch);
      const dbg = params.get('debug') || params.get('bft_debug');
      if (dbg === '1' || dbg === 'true') return true;
    } catch {
      // ignore invalid query strings
    }
  }
  return false;
}

export function formatDiagnosticSummary(diag: {
  scope?: string;
  name?: string;
  message?: string;
  componentStack?: string;
  buildId?: string;
  pathname?: string;
  accountMode?: string;
  timezone?: string;
}): string {
  const errName = diag.name || 'Error';
  const rawMsg = String(diag.message || 'Unknown render error').trim();
  const cleanMsg =
    rawMsg.startsWith(`${errName}: `)
      ? rawMsg.slice(errName.length + 2)
      : rawMsg.startsWith(`${errName} `)
      ? rawMsg.slice(errName.length + 1)
      : rawMsg;
  const resolvedPath =
    diag.pathname ||
    (typeof window !== 'undefined' && window.location ? window.location.pathname : 'unknown');
  const lines = [
    `Scope: ${diag.scope || 'Unknown'}`,
    `Error: ${errName}: ${cleanMsg}`,
    `Build: ${diag.buildId || 'dev'}`,
    `Path: ${resolvedPath}`,
    `Mode: ${diag.accountMode || 'unknown'} | TZ: ${diag.timezone || 'unknown'}`,
  ];
  const stack = extractFirstStackLines(diag.componentStack, 3);
  if (stack) lines.push(`Stack:\n${stack}`);
  return lines.join('\n');
}

const STALE_CHUNK_PATTERNS: RegExp[] = [
  /ChunkLoadError/i,
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Loading chunk [^\s]+ failed/i,
  /Loading CSS chunk [^\s]+ failed/i,
  /Unable to preload CSS for/i,
  /Failed to load module script/i,
];

function extractErrorText(error: unknown): string {
  if (!error) return '';
  if (typeof error === 'string') return error;
  if (typeof error === 'object') {
    const record = error as { name?: unknown; message?: unknown; cause?: unknown };
    const name = typeof record.name === 'string' ? record.name : '';
    const message = typeof record.message === 'string' ? record.message : '';
    const cause = record.cause ? extractErrorText(record.cause) : '';
    return `${name} ${message} ${cause}`.trim();
  }
  return String(error);
}

/**
 * Returns true when an error represents a stale Vite/SPA dynamic chunk or CSS preload
 * failure caused by a client referencing outdated hashed assets after a deploy.
 */
export function isStaleChunkError(error: unknown): boolean {
  const text = extractErrorText(error);
  if (!text) return false;
  return STALE_CHUNK_PATTERNS.some((pattern) => pattern.test(text));
}

function getSafeSessionStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Performs a one-time guarded page reload for the current build hash so post-deploy
 * mobile clients recover automatically from stale chunks without entering a reload loop.
 */
export function tryGuardedChunkReload(options: ChunkReloadOptions): ChunkReloadResult {
  const {
    buildId,
    storage = getSafeSessionStorage(),
    reload = typeof window !== 'undefined' ? () => window.location.reload() : undefined,
    nowMs = Date.now(),
    cooldownMs = CHUNK_RELOAD_COOLDOWN_MS,
  } = options;

  if (!reload) {
    return { reloaded: false, reason: 'no_reload_fn' };
  }

  const normalizedBuildId = String(buildId || 'default').trim() || 'default';
  let prevHash: string | null = null;
  let prevTs = 0;

  if (storage) {
    try {
      prevHash = storage.getItem(CHUNK_RELOAD_HASH_KEY);
      prevTs = Number(storage.getItem(CHUNK_RELOAD_TS_KEY) || '0') || 0;
    } catch {
      prevHash = null;
      prevTs = 0;
    }
  }

  const withinCooldown = prevTs > 0 && nowMs - prevTs < cooldownMs;
  if (prevHash === normalizedBuildId && withinCooldown) {
    return { reloaded: false, reason: 'already_reloaded_for_build' };
  }

  if (storage) {
    try {
      storage.setItem(CHUNK_RELOAD_HASH_KEY, normalizedBuildId);
      storage.setItem(CHUNK_RELOAD_TS_KEY, String(nowMs));
    } catch {
      // Storage may be blocked in restricted private browsing modes; proceed once.
    }
  }

  reload();
  return { reloaded: true, reason: 'reloaded' };
}

/**
 * Pure retry state-machine decision for scoped and root ErrorBoundaries.
 */
export function computeBoundaryRetryAction(input: BoundaryRetryInput): BoundaryRetryDecision {
  const {
    error,
    retryCount,
    lastErrorAtMs,
    nowMs,
    isHiddenOrResuming,
    windowMs = RETRY_WINDOW_MS,
    maxRapidRetries = MAX_RAPID_AUTO_RETRIES,
  } = input;

  if (isStaleChunkError(error)) {
    return {
      action: 'chunk_reload',
      nextRetryCount: retryCount,
      nextLastErrorAtMs: nowMs,
      delayMs: 0,
    };
  }

  const windowExpired = lastErrorAtMs <= 0 || nowMs - lastErrorAtMs > windowMs;
  const effectiveCount = windowExpired ? 0 : Math.max(0, retryCount);

  if (isHiddenOrResuming) {
    return {
      action: 'silent_retry',
      nextRetryCount: effectiveCount,
      nextLastErrorAtMs: nowMs,
      delayMs: 120,
    };
  }

  if (effectiveCount < maxRapidRetries) {
    const nextCount = effectiveCount + 1;
    return {
      action: 'silent_retry',
      nextRetryCount: nextCount,
      nextLastErrorAtMs: nowMs,
      delayMs: nextCount === 1 ? 0 : 250,
    };
  }

  return {
    action: 'show_fallback',
    nextRetryCount: effectiveCount,
    nextLastErrorAtMs: nowMs,
    delayMs: 0,
  };
}

let resumeGraceUntilMs = 0;
let lastResumeDispatchMs = 0;

export function markWorkspaceResuming(nowMs = Date.now(), graceMs = RESUME_GRACE_MS): void {
  resumeGraceUntilMs = Math.max(resumeGraceUntilMs, nowMs + graceMs);
}

export function isWorkspaceHiddenOrResuming(nowMs = Date.now()): boolean {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    return true;
  }
  return nowMs < resumeGraceUntilMs;
}

export function dispatchWorkspaceResumeEvent(
  source: 'visibility' | 'pageshow' | 'online',
  nowMs = Date.now()
): boolean {
  markWorkspaceResuming(nowMs);
  if (typeof window === 'undefined') return false;
  if (nowMs - lastResumeDispatchMs < RESUME_EVENT_COOLDOWN_MS) {
    return false;
  }
  lastResumeDispatchMs = nowMs;
  window.dispatchEvent(
    new CustomEvent(WORKSPACE_RESUME_EVENT, {
      detail: { source, timestamp: nowMs },
    })
  );
  return true;
}

/**
 * Resolves the build identifier injected by Vite at build time.
 */
export function getActiveBuildId(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const injected = (globalThis as any).__BFT_BUILD_ID__;
    if (typeof injected === 'string' && injected.trim().length > 0) {
      return injected.trim();
    }
  } catch {
    // ignore
  }
  return 'dev';
}

/**
 * Non-blocking structured error diagnostic recorder for scoped/root ErrorBoundaries.
 * Writes the exact error message, component stack, buildId, and route to console,
 * window debug reference, and sessionStorage (never throws).
 */
export function recordRenderErrorDiagnostic(input: {
  scope: string;
  error: unknown;
  componentStack?: string | null;
  buildId?: string;
  route?: string;
  accountMode?: string;
  timezone?: string;
  storage?: StorageLike | null;
  nowMs?: number;
}): RenderErrorDiagnostic {
  const errObj = input.error as { name?: unknown; message?: unknown } | null | undefined;
  const route =
    input.route ??
    (typeof window !== 'undefined'
      ? `${window.location.pathname}${window.location.search}${window.location.hash}`
      : 'unknown');
  const viewport =
    typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : 'unknown';

  const entry: RenderErrorDiagnostic = {
    scope: String(input.scope || 'Unknown').trim() || 'Unknown',
    name: typeof errObj?.name === 'string' && errObj.name ? errObj.name : 'Error',
    message: extractErrorText(input.error) || 'Unknown render error',
    componentStack: truncateDiagnosticStack(input.componentStack, 1200),
    buildId: String(input.buildId || getActiveBuildId()),
    route,
    viewport,
    accountMode: input.accountMode ? String(input.accountMode) : undefined,
    timezone: input.timezone ? String(input.timezone) : undefined,
    timestamp: input.nowMs ?? Date.now(),
  };

  try {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error(`[BFT RenderError:${entry.scope}]`, {
        name: entry.name,
        message: entry.message,
        buildId: entry.buildId,
        route: entry.route,
        viewport: entry.viewport,
        accountMode: entry.accountMode,
        timezone: entry.timezone,
        componentStack: entry.componentStack,
      });
    }
  } catch {
    // ignore
  }

  try {
    if (typeof window !== 'undefined') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).__BFT_LAST_RENDER_ERROR__ = entry;
      window.dispatchEvent(new CustomEvent(RENDER_ERROR_EVENT, { detail: entry }));
    }
  } catch {
    // ignore
  }

  const storage = input.storage !== undefined ? input.storage : getSafeSessionStorage();
  if (storage) {
    try {
      const existingRaw = storage.getItem(RENDER_ERROR_LOG_KEY);
      const existing = existingRaw ? (JSON.parse(existingRaw) as RenderErrorDiagnostic[]) : [];
      const list = Array.isArray(existing) ? existing.slice(-9) : [];
      list.push(entry);
      storage.setItem(RENDER_ERROR_LOG_KEY, JSON.stringify(list));
    } catch {
      // Ignore quota / privacy errors
    }
  }

  return entry;
}

/**
 * Returns a finite number or the safe fallback (guards null, undefined, NaN, Infinity).
 */
export function safeFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

/**
 * Safely formats a number with fixed decimals without ever throwing on null/undefined/NaN/Infinity.
 */
export function safeFormatFixed(value: unknown, decimals = 2, fallback = '0.00'): string {
  const num = safeFiniteNumber(value, Number.NaN);
  if (!Number.isFinite(num)) return fallback;
  const safeDecimals = Math.max(0, Math.min(8, Math.floor(safeFiniteNumber(decimals, 2))));
  try {
    return num.toFixed(safeDecimals);
  } catch {
    return fallback;
  }
}

/**
 * Safely formats a USD currency balance string without ever throwing on null/undefined/NaN.
 */
export function safeFormatCurrency(value: unknown, fallback = '0.00'): string {
  const num = safeFiniteNumber(value, Number.NaN);
  if (!Number.isFinite(num)) return fallback;
  try {
    return num.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  } catch {
    return safeFormatFixed(num, 2, fallback);
  }
}

/**
 * Safely clamps window.devicePixelRatio into [1, maxDpr], defaulting to 1 on 0/NaN/Infinity.
 */
export function safeDevicePixelRatio(rawDpr: unknown, maxDpr = 2): number {
  const num = safeFiniteNumber(rawDpr, 1);
  if (num <= 0) return 1;
  const safeMax = Math.max(1, safeFiniteNumber(maxDpr, 2));
  return Math.max(1, Math.min(safeMax, num));
}

/**
 * Safely computes a positive integer canvas dimension (>= 1px), never returning 0/NaN/Infinity.
 */
export function safeCanvasDimension(rawDim: unknown, fallback = 1): number {
  const safeFallback = Math.max(1, Math.round(safeFiniteNumber(fallback, 1)));
  const num = safeFiniteNumber(rawDim, safeFallback);
  if (num <= 0) return safeFallback;
  return Math.max(1, Math.round(num));
}
