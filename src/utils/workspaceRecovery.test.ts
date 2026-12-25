import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHUNK_RELOAD_COOLDOWN_MS,
  CHUNK_RELOAD_HASH_KEY,
  CHUNK_RELOAD_TS_KEY,
  RENDER_ERROR_LOG_KEY,
  RETRY_WINDOW_MS,
  computeBoundaryRetryAction,
  extractFirstStackLines,
  formatDiagnosticSummary,
  isStaleChunkError,
  recordRenderErrorDiagnostic,
  safeCanvasDimension,
  safeDevicePixelRatio,
  safeFiniteNumber,
  safeFormatCurrency,
  safeFormatFixed,
  shouldDisplayDiagnosticDetails,
  truncateDiagnosticStack,
  tryGuardedChunkReload,
  type StorageLike,
} from './workspaceRecovery.ts';
import { stepInterpolatedCandleBar, stepUnifiedLiveFrame } from './candleInterpolation.ts';
import {
  formatDateTimePartsInTimezone,
  formatTimeHHMMInTimezone,
} from './timezonePreference.ts';
import { resolveSafeSpotlightRect } from './onboardingTour.ts';
import { formatMobileAccountBalance } from './quotexMobile.ts';
import { formatFullDateHHMM, formatShortDateHHMM, formatTimeHHMM } from './tradeRowFormatter.ts';
import { calculateLiveAccountEquity } from './propRules.ts';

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

  const first = tryGuardedChunkReload({ buildId: 'build-A', storage, reload, nowMs: 1000 });
  assert.deepEqual(first, { reloaded: true, reason: 'reloaded' });
  assert.equal(reloads, 1);
  assert.equal(storage.getItem(CHUNK_RELOAD_HASH_KEY), 'build-A');
  assert.equal(storage.getItem(CHUNK_RELOAD_TS_KEY), '1000');

  const second = tryGuardedChunkReload({ buildId: 'build-A', storage, reload, nowMs: 5000 });
  assert.deepEqual(second, { reloaded: false, reason: 'already_reloaded_for_build' });
  assert.equal(reloads, 1);

  const third = tryGuardedChunkReload({ buildId: 'build-B', storage, reload, nowMs: 6000 });
  assert.deepEqual(third, { reloaded: true, reason: 'reloaded' });
  assert.equal(reloads, 2);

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

test('recordRenderErrorDiagnostic captures scope, message, stack, buildId, route and caps history at 10', () => {
  const storage = createMemoryStorage();
  for (let i = 0; i < 12; i++) {
    recordRenderErrorDiagnostic({
      scope: 'Chart',
      error: new TypeError(`boom-${i}`),
      componentStack: `\n    at LightweightTradingChart\n    at TradingTerminal`,
      buildId: 'b-test',
      route: '/terminal',
      storage,
      nowMs: 1000 + i,
    });
  }
  const saved = JSON.parse(storage.getItem(RENDER_ERROR_LOG_KEY) || '[]');
  assert.equal(saved.length, 10);
  assert.equal(saved[9].scope, 'Chart');
  assert.equal(saved[9].buildId, 'b-test');
  assert.equal(saved[9].route, '/terminal');
  assert.match(saved[9].message, /boom-11/);
  assert.match(saved[9].componentStack, /LightweightTradingChart/);
});

test('safe numeric, currency, DPR, and canvas helpers never throw or emit NaN/Infinity', () => {
  assert.equal(safeFiniteNumber(null, 5), 5);
  assert.equal(safeFiniteNumber(undefined, 5), 5);
  assert.equal(safeFiniteNumber(Number.NaN, 5), 5);
  assert.equal(safeFiniteNumber(Number.POSITIVE_INFINITY, 5), 5);
  assert.equal(safeFiniteNumber('42.5', 0), 42.5);

  assert.equal(safeFormatFixed(null, 5, '--'), '--');
  assert.equal(safeFormatFixed(Number.NaN, 2, '0.00'), '0.00');
  assert.equal(safeFormatFixed(1.084219, 5), '1.08422');
  assert.equal(safeFormatFixed(1.23, 99), '1.23000000');

  assert.equal(safeFormatCurrency(undefined), '0.00');
  assert.equal(safeFormatCurrency(Number.POSITIVE_INFINITY), '0.00');
  assert.equal(safeFormatCurrency(25000.5), '25,000.50');

  assert.equal(safeDevicePixelRatio(0), 1);
  assert.equal(safeDevicePixelRatio(Number.NaN), 1);
  assert.equal(safeDevicePixelRatio(Number.POSITIVE_INFINITY), 1);
  assert.equal(safeDevicePixelRatio(3.5, 2), 2);

  assert.equal(safeCanvasDimension(0, 300), 300);
  assert.equal(safeCanvasDimension(-50, 300), 300);
  assert.equal(safeCanvasDimension(Number.NaN, 300), 300);
  assert.equal(safeCanvasDimension(390.4, 1), 390);
});

test('candleInterpolation holds last valid bar cleanly when given NaN/Infinity/0 OHLC inputs', () => {
  const prev = { time: 1000, open: 1.084, high: 1.085, low: 1.083, close: 1.0842 };
  const badTarget = {
    time: 1060,
    open: Number.NaN,
    high: Number.POSITIVE_INFINITY,
    low: 0,
    close: Number.NaN,
  };
  const res = stepUnifiedLiveFrame({
    currentDisplayPrice: 1.0842,
    currentBar: prev,
    targetBar: badTarget,
    targetPrice: Number.NaN,
    dtMs: 16.67,
  });
  assert.equal(Number.isFinite(res.displayPrice), true);
  assert.equal(Number.isFinite(res.bar.open), true);
  assert.equal(Number.isFinite(res.bar.high), true);
  assert.equal(Number.isFinite(res.bar.low), true);
  assert.equal(Number.isFinite(res.bar.close), true);
  assert.equal(res.displayPrice, prev.close);
  assert.equal(res.changed, false);

  const partial = stepInterpolatedCandleBar(
    prev,
    { time: 1000, open: 1.084, high: Number.NaN, low: Number.NEGATIVE_INFINITY, close: 1.0845 },
    16.67
  );
  assert.equal(Number.isFinite(partial.bar.high), true);
  assert.equal(Number.isFinite(partial.bar.low), true);
  assert.ok(partial.bar.high >= partial.bar.close);
  assert.ok(partial.bar.low <= partial.bar.close);
});

test('recordRenderErrorDiagnostic records accountMode, timezone, and truncated componentStack', () => {
  const storage = createMemoryStorage();
  const longStack = '\n    at TradingTerminal'.repeat(120);
  const entry = recordRenderErrorDiagnostic({
    scope: 'Trading Terminal',
    error: new RangeError('Invalid fraction digits'),
    componentStack: longStack,
    buildId: 'build-mobile-1',
    route: '/terminal',
    accountMode: 'live_funded',
    timezone: 'Asia/Colombo',
    storage,
    nowMs: 2500,
  });
  assert.equal(entry.scope, 'Trading Terminal');
  assert.equal(entry.name, 'RangeError');
  assert.equal(entry.accountMode, 'live_funded');
  assert.equal(entry.timezone, 'Asia/Colombo');
  assert.equal(entry.buildId, 'build-mobile-1');
  assert.ok(entry.componentStack.length <= 1201);
  assert.equal(truncateDiagnosticStack('a'.repeat(500), 120).length, 121);

  const summary = formatDiagnosticSummary(entry);
  assert.match(summary, /Trading Terminal/);
  assert.match(summary, /RangeError: Invalid fraction digits/);
  assert.match(summary, /build-mobile-1/);
  assert.match(summary, /live_funded/);
  assert.match(summary, /Asia\/Colombo/);
});

test('shouldDisplayDiagnosticDetails only enables diagnostic badge for dev, admin, or ?debug=1', () => {
  assert.equal(shouldDisplayDiagnosticDetails({ isDev: false, isAdmin: false, search: '' }), false);
  assert.equal(shouldDisplayDiagnosticDetails({ isDev: false, isAdmin: false, search: '?tab=terminal' }), false);
  assert.equal(shouldDisplayDiagnosticDetails({ isDev: true, isAdmin: false, search: '' }), true);
  assert.equal(shouldDisplayDiagnosticDetails({ isDev: false, isAdmin: true, search: '' }), true);
  assert.equal(shouldDisplayDiagnosticDetails({ isDev: false, isAdmin: false, search: '?debug=1' }), true);
  assert.equal(shouldDisplayDiagnosticDetails({ isDev: false, isAdmin: false, search: '?bft_debug=true' }), true);
  assert.equal(shouldDisplayDiagnosticDetails({ explicitFlag: true }), true);
});

test('resolveSafeSpotlightRect safely ignores missing, detached, throwing, or zero/NaN DOM nodes', () => {
  const resMissing = resolveSafeSpotlightRect(['.missing'], () => null, { width: 390, height: 844 });
  assert.equal(resMissing.rect, null);
  assert.equal(resMissing.matchedElement, null);

  const resThrowing = resolveSafeSpotlightRect(
    ['.throws', '.zero', '.detached', '.nan', '.valid'],
    (sel) => {
      if (sel === '.throws') throw new Error('Invalid selector');
      if (sel === '.zero') return { isConnected: true, getBoundingClientRect: () => ({ top: 10, left: 10, width: 0, height: 20 }) };
      if (sel === '.detached') return { isConnected: false, getBoundingClientRect: () => ({ top: 10, left: 10, width: 100, height: 40 }) };
      if (sel === '.nan') return { isConnected: true, getBoundingClientRect: () => ({ top: Number.NaN, left: 10, width: 100, height: 40 }) };
      return { isConnected: true, getBoundingClientRect: () => ({ top: 20, left: 16, width: 120, height: 40 }) };
    },
    { width: 390, height: 844 },
    6
  );
  assert.deepEqual(resThrowing.rect, { top: 14, left: 10, width: 132, height: 52 });
});

test('timezonePreference never throws on null, undefined, invalid dates, or unsupported zones', () => {
  assert.equal(formatTimeHHMMInTimezone(null, 'Mars/Olympus'), '--:--');
  assert.equal(formatTimeHHMMInTimezone(undefined, ''), '--:--');
  assert.equal(formatTimeHHMMInTimezone('not-a-date', 'Asia/Colombo'), '--:--');
  assert.deepEqual(formatDateTimePartsInTimezone(Number.NaN, 'Invalid/Zone'), {
    dateLine: '--/--/----',
    timeLine: '--:--',
  });
  const valid = formatDateTimePartsInTimezone(1735000000000, 'Asia/Colombo');
  assert.match(valid.dateLine, /^\d{2}\/\d{2}\/\d{4}$/);
  assert.match(valid.timeLine, /^\d{2}:\d{2}$/);
});

test('extractFirstStackLines returns at most 3 trimmed non-empty stack lines and formatDiagnosticSummary includes pathname', () => {
  const stack = '\n\n  at Chart\n  at Terminal\n  at App\n  at Root\n';
  assert.equal(extractFirstStackLines(stack, 3), 'at Chart\nat Terminal\nat App');
  assert.equal(extractFirstStackLines('', 3), '');
  assert.equal(extractFirstStackLines(null, 3), '');

  const summary = formatDiagnosticSummary({
    scope: 'Trading Terminal',
    name: 'TypeError',
    message: 'Cannot read properties of undefined',
    componentStack: stack,
    buildId: 'bft-2026-12-25',
    pathname: '/terminal',
    accountMode: 'demo',
    timezone: 'UTC',
  });
  assert.match(summary, /Error: TypeError: Cannot read properties of undefined/);
  assert.match(summary, /Build: bft-2026-12-25/);
  assert.match(summary, /Path: \/terminal/);
  assert.match(summary, /at Chart\nat Terminal\nat App/);
  assert.doesNotMatch(summary, /at Root/);
});

test('formatMobileAccountBalance and tradeRowFormatter stay safe on invalid decimals, balances, and timezones', () => {
  assert.equal(formatMobileAccountBalance(1234.5, 2), '1,234.50');
  assert.equal(formatMobileAccountBalance(Number.NaN, 2), '0.00');
  assert.equal(formatMobileAccountBalance(null, -5), '0');
  assert.equal(formatMobileAccountBalance(42.123456789, 99), '42.12345679');

  const epochMs = Date.UTC(2026, 11, 25, 14, 30, 0);
  assert.equal(formatTimeHHMM(epochMs, ''), '14:30');
  assert.equal(formatTimeHHMM(epochMs, 'UTC'), '14:30');
  assert.match(formatTimeHHMM(epochMs, 'Invalid/Timezone'), /^\d{2}:\d{2}$/);
  assert.match(formatShortDateHHMM(epochMs, 'Invalid/Timezone'), /^\d{2} [A-Z]{3} \d{2}:\d{2}$/);
  assert.match(formatFullDateHHMM(epochMs, 'Invalid/Timezone'), /^[A-Z][a-z]{2} \d{1,2}, \d{4} \d{2}:\d{2}$/);
});

test('calculateLiveAccountEquity never returns NaN or throws on malformed trades or balances', () => {
  const resEmpty = calculateLiveAccountEquity(Number.NaN, null as unknown as [], () => Number.NaN, true);
  assert.deepEqual(resEmpty, { liveEquity: 0, floatingReturn: 0, netFloatingPnL: 0 });

  const resMalformed = calculateLiveAccountEquity(
    1000,
    [
      {
        id: 't1',
        asset: 'EUR/USD (OTC)',
        direction: 'CALL',
        investment: 50,
        payoutPercentage: Number.NaN,
        strikePrice: Number.NaN,
        status: 'active',
      } as unknown as Parameters<typeof calculateLiveAccountEquity>[1][number],
    ],
    () => Number.POSITIVE_INFINITY,
    true
  );
  assert.deepEqual(resMalformed, { liveEquity: 1000, floatingReturn: 0, netFloatingPnL: 0 });
});

test('TradingTerminal declares live refs before first reference (no TDZ) and excludes LandingAiChatWidget', async () => {
  const fs = await import('node:fs');
  const terminalSrc = fs.readFileSync('src/components/TradingTerminal.tsx', 'utf8');
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');

  for (const refName of ['currentPriceRef', 'openTradesRef', 'activeTradesRef', 'accountRef']) {
    const declIdx = terminalSrc.search(new RegExp(`const\\s+${refName}\\s*=`));
    assert.ok(declIdx >= 0, `${refName} declaration should exist in TradingTerminal.tsx`);
    const firstUseIdx = terminalSrc.indexOf(refName);
    assert.ok(
      firstUseIdx >= declIdx,
      `${refName} must be declared before its first reference (firstUse=${firstUseIdx}, decl=${declIdx})`
    );
  }

  assert.equal(/LandingAiChatWidget/.test(terminalSrc), false);
  assert.match(appSrc, /React\.lazy\([\s\S]*LandingAiChatWidget/);
});

