export const WORKSPACE_RESUME_EVENT = 'bft-workspace-resume';
export const CHUNK_RELOAD_HASH_KEY = 'bft_chunk_reload_hash_v1';
export const CHUNK_RELOAD_TS_KEY = 'bft_chunk_reload_ts_v1';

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
 * Pure retry state-machine decision for the root ErrorBoundary.
 *
 * - Never burns fatal retry budget on hidden/bfcache-resuming mobile tabs.
 * - Resets the retry budget automatically after `windowMs` of stability so isolated
 *   hiccups across a long trading day never lock the user onto a fallback screen.
 * - Flags stale chunk errors for a one-time guarded build reload.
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

/**
 * Marks the app as resuming from background/bfcache for a brief grace window
 * so transient detached-DOM/canvas errors auto-recover silently.
 */
export function markWorkspaceResuming(nowMs = Date.now(), graceMs = RESUME_GRACE_MS): void {
  resumeGraceUntilMs = Math.max(resumeGraceUntilMs, nowMs + graceMs);
}

/**
 * Returns true if the page is currently hidden or within the post-resume grace window.
 */
export function isWorkspaceHiddenOrResuming(nowMs = Date.now()): boolean {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    return true;
  }
  return nowMs < resumeGraceUntilMs;
}

/**
 * Dispatches a coalesced silent workspace resume event so Neon hydration,
 * realtime SSE/WS streams, and chart feeds re-attach cleanly without user prompts.
 */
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
