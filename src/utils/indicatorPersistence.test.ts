import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INDICATOR_SETTINGS } from './technicalIndicators';
import {
  INDICATORS_STORAGE_KEY,
  INDICATOR_TOGGLE_KEYS,
  clearAllIndicators,
  countActiveIndicators,
  disableIndicatorFlag,
  hasActiveIndicators,
  loadPersistedIndicators,
  savePersistedIndicators,
  sanitizeIndicatorSettings,
  toggleIndicatorFlag,
  type MinimalStorage,
} from './indicatorPersistence';

function createMemoryStorage(initial: Record<string, string> = {}): MinimalStorage & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    get length() {
      return map.size;
    },
    key: (idx: number) => Array.from(map.keys())[idx] ?? null,
    dump: () => Object.fromEntries(map.entries()),
  };
}

test('DEFAULT_INDICATOR_SETTINGS disables every indicator by default (no auto-added indicators)', () => {
  for (const key of INDICATOR_TOGGLE_KEYS) {
    assert.equal(DEFAULT_INDICATOR_SETTINGS[key], false, `Expected ${key} to default to false`);
  }
  assert.equal(DEFAULT_INDICATOR_SETTINGS.showVolume, false);
  assert.equal(countActiveIndicators(DEFAULT_INDICATOR_SETTINGS), 0);
  assert.equal(hasActiveIndicators(DEFAULT_INDICATOR_SETTINGS), false);
});

test('loadPersistedIndicators returns all-OFF defaults when storage is empty or corrupted', () => {
  const emptyStore = createMemoryStorage();
  const loadedEmpty = loadPersistedIndicators(emptyStore);
  assert.equal(countActiveIndicators(loadedEmpty), 0);
  assert.equal(loadedEmpty.showSma, false);
  assert.equal(loadedEmpty.showEma, false);
  assert.equal(loadedEmpty.showSupportResistance, false);

  const corruptStore = createMemoryStorage({
    [INDICATORS_STORAGE_KEY]: '{not-valid-json',
  });
  const loadedCorrupt = loadPersistedIndicators(corruptStore);
  assert.equal(countActiveIndicators(loadedCorrupt), 0);
});

test('savePersistedIndicators + loadPersistedIndicators persists user-enabled and removed state across reloads', () => {
  const store = createMemoryStorage({
    bft_indicators: JSON.stringify({ showSma: true, showEma: true }),
    bft_indicators_EURUSD: JSON.stringify({ showRsi: true }),
  });

  // Enable SMA and RSI explicitly
  let state = loadPersistedIndicators(store);
  assert.equal(countActiveIndicators(state), 0);

  state = toggleIndicatorFlag(state, 'showSma');
  state = toggleIndicatorFlag(state, 'showRsi');
  savePersistedIndicators(state, store);

  // Legacy per-asset and old keys should be cleaned up automatically
  assert.equal(store.getItem('bft_indicators'), null);
  assert.equal(store.getItem('bft_indicators_EURUSD'), null);

  // Reloading preserves exact user-enabled indicators
  const afterReloadEnabled = loadPersistedIndicators(store);
  assert.equal(afterReloadEnabled.showSma, true);
  assert.equal(afterReloadEnabled.showRsi, true);
  assert.equal(afterReloadEnabled.showEma, false);
  assert.equal(afterReloadEnabled.showSupportResistance, false);
  assert.equal(countActiveIndicators(afterReloadEnabled), 2);

  // Removing SMA updates immediately and persists across reload
  const afterRemoveSma = disableIndicatorFlag(afterReloadEnabled, 'showSma');
  savePersistedIndicators(afterRemoveSma, store);
  const reloadedAfterRemove = loadPersistedIndicators(store);
  assert.equal(reloadedAfterRemove.showSma, false);
  assert.equal(reloadedAfterRemove.showRsi, true);
  assert.equal(countActiveIndicators(reloadedAfterRemove), 1);

  // Clearing all indicators persists all-OFF across reload while preserving custom periods
  const withCustomPeriod = { ...reloadedAfterRemove, smaPeriod: 21, rsiPeriod: 7 };
  const cleared = clearAllIndicators(withCustomPeriod);
  savePersistedIndicators(cleared, store);

  const reloadedCleared = loadPersistedIndicators(store);
  assert.equal(countActiveIndicators(reloadedCleared), 0);
  assert.equal(reloadedCleared.showRsi, false);
  assert.equal(reloadedCleared.smaPeriod, 21);
  assert.equal(reloadedCleared.rsiPeriod, 7);
});

test('sanitizeIndicatorSettings ignores truthy non-boolean values and clamps invalid periods', () => {
  const sanitized = sanitizeIndicatorSettings({
    showSma: 'true',
    showEma: 1,
    showBollinger: true,
    smaPeriod: -5,
    rsiPeriod: 999,
    emaColor: '',
  });
  assert.equal(sanitized.showSma, false);
  assert.equal(sanitized.showEma, false);
  assert.equal(sanitized.showBollinger, true);
  assert.equal(sanitized.smaPeriod, 2);
  assert.equal(sanitized.rsiPeriod, 100);
  assert.equal(sanitized.emaColor, DEFAULT_INDICATOR_SETTINGS.emaColor);
});

test('resolveSelectedSwatchColor matches exact hex and legacy rgba Bollinger cyan cleanly', async () => {
  const { resolveSelectedSwatchColor, clampIndicatorDraftValue } = await import(
    './indicatorPersistence'
  );
  assert.equal(resolveSelectedSwatchColor('#2962ff'), '#2962ff');
  assert.equal(resolveSelectedSwatchColor('#FF9800'), '#ff9800');
  assert.equal(resolveSelectedSwatchColor('rgba(0, 229, 255, 0.5)'), '#00e5ff');
  assert.equal(resolveSelectedSwatchColor(''), '#2962ff');

  assert.equal(clampIndicatorDraftValue('14', 14, 2, 200), 14);
  assert.equal(clampIndicatorDraftValue('0', 14, 2, 200), 2);
  assert.equal(clampIndicatorDraftValue('500', 14, 2, 200), 200);
  assert.equal(clampIndicatorDraftValue('', 14, 2, 200), 14);
  assert.equal(clampIndicatorDraftValue('2.5', 2, 0.5, 5, true), 2.5);
});

