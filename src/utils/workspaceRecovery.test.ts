import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHUNK_RELOAD_COOLDOWN_MS,
  CHUNK_RELOAD_HASH_KEY,
  CHUNK_RELOAD_TS_KEY,
  RETRY_WINDOW_MS,
  computeBoundaryRetryAction,
  isStaleChunkError,
  tryGuardedChunkReload,
  type StorageLike,
} from './workspaceRecovery.ts';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

test('isStaleChunkError matches Vite/SPA dynamic import and CSS preload failures only', () => {
  assert.equal(isStaleChunkError(new Error('Failed to fetch dynamically imported module: /assets/app-123.js')), true);
  assert.equal(isStaleChunkError(new Error('Importing a module script failed.')), true);
  assert.equal(isStaleChunkError(new Error('Unable to preload CSS for /assets/main-abc.css')), true);
  const chunkErr = new Error('Loading chunk 42 failed');
  chunkErr.name = 'ChunkLoadError';
  assert.equal(isStaleChunkError(chunkErr), true);

  // Normal runtime or network errors must NOT trigger full-page chunk reloads
  assert.equal(isStaleChunkError(new Error('Cannot read properties of null (reading width)')), false);
  assert.equal(isStaleChunkError(new Error('401 Unauthorized')), false);
  assert.equal(isStaleChunkError(null), false);
});

test('tryGuardedChunkReload reloads once per build hash and blocks loops within cooldown', () => {
  const storage = createMemoryStorage();
  let reloads = 0;
  const reload = () => {
    reloads += 1;
  };

  // First stale-chunk error for build A -> reload allowed
  const first = tryGuardedChunkReload({ buildId: 'build-A', storage, reload, nowMs: 1000 });
  assert.deepEqual(first, { reloaded: true, reason: 'reloaded' });
  assert.equal(reloads, 1);
  assert.equal(storage.getItem(CHUNK_RELOAD_HASH_KEY), 'build-A');
  assert.equal(storage.getItem(CHUNK_RELOAD_TS_KEY), '1000');

  // Repeated error for SAME build A within cooldown -> blocked
  const second = tryGuardedChunkReload({ buildId: 'build-A', storage, reload, nowMs: 5000 });
  assert.deepEqual(second, { reloaded: false, reason: 'already_reloaded_for_build' });
  assert.equal(reloads, 1);

  // New deploy build B -> allowed immediately
  const third = tryGuardedChunkReload({ buildId: 'build-B', storage, reload, nowMs: 6000 });
  assert.deepEqual(third, { reloaded: true, reason: 'reloaded' });
  assert.equal(reloads, 2);

  // Same build B after cooldown expires -> allowed once more
  const fourth = tryGuardedChunkReload({
    buildId: 'build-B',
    storage,
    reload,
    nowMs: 6000 + CHUNK_RELOAD_COOLDOWN_MS + 1,
  });
  assert.deepEqual(fourth, { reloaded: true, reason: 'reloaded' });
  assert.equal(reloads, 3);
});

test('tryGuardedChunkReload gracefully handles storage throwing in private mode', () => {
  const brokenStorage: StorageLike = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('SecurityError');
    },
  };
  let reloads = 0;
  const res = tryGuardedChunkReload({
    buildId: 'build-X',
    storage: brokenStorage,
    reload: () => {
      reloads += 1;
    },
    nowMs: 10_000,
  });
  assert.deepEqual(res, { reloaded: true, reason: 'reloaded' });
  assert.equal(reloads, 1);
});

test('computeBoundaryRetryAction retries silently on hidden/resuming tabs without burning budget', () => {
  const d = computeBoundaryRetryAction({
    error: new Error('detached canvas'),
    retryCount: 2,
    lastErrorAtMs: 1000,
    nowMs: 2000,
    isHiddenOrResuming: true,
  });
  assert.equal(d.action, 'silent_retry');
  assert.equal(d.nextRetryCount, 2);
});

test('computeBoundaryRetryAction resets retry budget after stability window expires', () => {
  // Prior crash exhausted budget, then app stayed healthy past RETRY_WINDOW_MS
  const d = computeBoundaryRetryAction({
    error: new Error('transient render glitch'),
    retryCount: 2,
    lastErrorAtMs: 1_000,
    nowMs: 1_000 + RETRY_WINDOW_MS + 500,
    isHiddenOrResuming: false,
  });
  assert.equal(d.action, 'silent_retry');
  assert.equal(d.nextRetryCount, 1);
  assert.equal(d.delayMs, 0);
});

test('computeBoundaryRetryAction shows fallback only after persistent rapid crashes while visible', () => {
  const r1 = computeBoundaryRetryAction({
    error: new Error('boom'),
    retryCount: 0,
    lastErrorAtMs: 0,
    nowMs: 10_000,
    isHiddenOrResuming: false,
  });
  assert.equal(r1.action, 'silent_retry');
  assert.equal(r1.nextRetryCount, 1);
  assert.equal(r1.delayMs, 0);

  const r2 = computeBoundaryRetryAction({
    error: new Error('boom'),
    retryCount: r1.nextRetryCount,
    lastErrorAtMs: r1.nextLastErrorAtMs,
    nowMs: 10_500,
    isHiddenOrResuming: false,
  });
  assert.equal(r2.action, 'silent_retry');
  assert.equal(r2.nextRetryCount, 2);
  assert.equal(r2.delayMs, 250);

  const r3 = computeBoundaryRetryAction({
    error: new Error('boom'),
    retryCount: r2.nextRetryCount,
    lastErrorAtMs: r2.nextLastErrorAtMs,
    nowMs: 11_000,
    isHiddenOrResuming: false,
  });
  assert.equal(r3.action, 'show_fallback');
});

test('computeBoundaryRetryAction routes stale chunk errors to chunk_reload', () => {
  const d = computeBoundaryRetryAction({
    error: new Error('Failed to fetch dynamically imported module: /assets/foo.js'),
    retryCount: 0,
    lastErrorAtMs: 0,
    nowMs: 1_000,
    isHiddenOrResuming: false,
  });
  assert.equal(d.action, 'chunk_reload');
});
