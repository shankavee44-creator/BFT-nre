import {
  DEFAULT_INDICATOR_SETTINGS,
  type IndicatorSettings,
} from './technicalIndicators';

export type IndicatorToggleKey =
  | 'showSma'
  | 'showEma'
  | 'showBollinger'
  | 'showRsi'
  | 'showMacd'
  | 'showSupportResistance'
  | 'showFib';

export const INDICATOR_TOGGLE_KEYS: readonly IndicatorToggleKey[] = [
  'showSma',
  'showEma',
  'showBollinger',
  'showRsi',
  'showMacd',
  'showSupportResistance',
  'showFib',
] as const;

/**
 * Versioned global indicator storage key.
 * All indicators are global across assets so removing an indicator clears it across every asset
 * and persists across refreshes without ever re-enabling legacy defaults.
 */
export const INDICATORS_STORAGE_KEY = 'bft_chart_indicators_v2';

export const LEGACY_INDICATOR_STORAGE_KEYS: readonly string[] = [
  'bft_indicators',
  'bft_chart_indicators',
  'bft_asset_indicators',
];

export interface MinimalStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
  length?: number;
  key?: (index: number) => string | null;
}

function getBrowserStorage(): MinimalStorage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage access restrictions
  }
  return null;
}

function clampPositiveNumber(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function safeColor(val: unknown, fallback: string): string {
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : fallback;
}

/**
 * Sanitizes arbitrary saved/incoming indicator settings against all-OFF defaults.
 * Never auto-enables any indicator unless explicitly set to `true`.
 */
export function sanitizeIndicatorSettings(raw: unknown): IndicatorSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    showSma: src.showSma === true,
    smaPeriod: clampPositiveNumber(src.smaPeriod, DEFAULT_INDICATOR_SETTINGS.smaPeriod, 2, 200),
    smaColor: safeColor(src.smaColor, DEFAULT_INDICATOR_SETTINGS.smaColor),
    smaWidth: clampPositiveNumber(src.smaWidth, DEFAULT_INDICATOR_SETTINGS.smaWidth, 1, 5),

    showEma: src.showEma === true,
    emaPeriod: clampPositiveNumber(src.emaPeriod, DEFAULT_INDICATOR_SETTINGS.emaPeriod, 2, 200),
    emaColor: safeColor(src.emaColor, DEFAULT_INDICATOR_SETTINGS.emaColor),
    emaWidth: clampPositiveNumber(src.emaWidth, DEFAULT_INDICATOR_SETTINGS.emaWidth, 1, 5),

    showBollinger: src.showBollinger === true,
    bollingerPeriod: clampPositiveNumber(
      src.bollingerPeriod,
      DEFAULT_INDICATOR_SETTINGS.bollingerPeriod,
      5,
      100
    ),
    bollingerStd: clampPositiveNumber(
      src.bollingerStd,
      DEFAULT_INDICATOR_SETTINGS.bollingerStd,
      0.5,
      5
    ),
    bollingerColor: safeColor(src.bollingerColor, DEFAULT_INDICATOR_SETTINGS.bollingerColor),

    showRsi: src.showRsi === true,
    rsiPeriod: clampPositiveNumber(src.rsiPeriod, DEFAULT_INDICATOR_SETTINGS.rsiPeriod, 2, 100),
    rsiColor: safeColor(src.rsiColor, DEFAULT_INDICATOR_SETTINGS.rsiColor),

    showMacd: src.showMacd === true,
    macdFast: clampPositiveNumber(src.macdFast, DEFAULT_INDICATOR_SETTINGS.macdFast, 2, 50),
    macdSlow: clampPositiveNumber(src.macdSlow, DEFAULT_INDICATOR_SETTINGS.macdSlow, 5, 100),
    macdSignal: clampPositiveNumber(src.macdSignal, DEFAULT_INDICATOR_SETTINGS.macdSignal, 2, 50),
    macdColor: safeColor(src.macdColor, DEFAULT_INDICATOR_SETTINGS.macdColor),
    macdSignalColor: safeColor(src.macdSignalColor, DEFAULT_INDICATOR_SETTINGS.macdSignalColor),

    showVolume: src.showVolume === true,
    showFib: src.showFib === true,
    showSupportResistance: src.showSupportResistance === true,
  };
}

/**
 * Loads persisted indicator settings from storage.
 * Returns all-OFF defaults if nothing was saved or if stored JSON is malformed.
 */
export function loadPersistedIndicators(storage?: MinimalStorage | null): IndicatorSettings {
  const store = storage === undefined ? getBrowserStorage() : storage;
  if (!store) return sanitizeIndicatorSettings(null);
  try {
    const raw = store.getItem(INDICATORS_STORAGE_KEY);
    if (!raw) return sanitizeIndicatorSettings(null);
    return sanitizeIndicatorSettings(JSON.parse(raw));
  } catch {
    return sanitizeIndicatorSettings(null);
  }
}

/**
 * Persists global indicator settings and cleans up any legacy/per-asset indicator storage keys
 * so previously removed indicators never return after switching assets or refreshing.
 */
export function savePersistedIndicators(
  settings: IndicatorSettings,
  storage?: MinimalStorage | null
): IndicatorSettings {
  const clean = sanitizeIndicatorSettings(settings);
  const store = storage === undefined ? getBrowserStorage() : storage;
  if (!store) return clean;
  try {
    store.setItem(INDICATORS_STORAGE_KEY, JSON.stringify(clean));
    if (typeof store.removeItem === 'function') {
      for (const legacyKey of LEGACY_INDICATOR_STORAGE_KEYS) {
        try {
          store.removeItem(legacyKey);
        } catch {
          // ignore
        }
      }
      // Also clear any legacy per-asset indicator keys (e.g. bft_indicators_EURUSD)
      if (typeof store.length === 'number' && typeof store.key === 'function') {
        const toRemove: string[] = [];
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i);
          if (
            k &&
            k !== INDICATORS_STORAGE_KEY &&
            (k.startsWith('bft_indicators_') || k.startsWith('bft_chart_indicators_'))
          ) {
            toRemove.push(k);
          }
        }
        for (const k of toRemove) {
          try {
            store.removeItem(k);
          } catch {
            // ignore
          }
        }
      }
    }
  } catch {
    // ignore quota or privacy mode errors
  }
  return clean;
}

export function toggleIndicatorFlag(
  prev: IndicatorSettings,
  key: IndicatorToggleKey
): IndicatorSettings {
  return {
    ...prev,
    [key]: !prev[key],
  };
}

export function disableIndicatorFlag(
  prev: IndicatorSettings,
  key: IndicatorToggleKey
): IndicatorSettings {
  if (!prev[key]) return prev;
  return {
    ...prev,
    [key]: false,
  };
}

export function clearAllIndicators(prev: IndicatorSettings): IndicatorSettings {
  return {
    ...prev,
    showSma: false,
    showEma: false,
    showBollinger: false,
    showRsi: false,
    showMacd: false,
    showVolume: false,
    showFib: false,
    showSupportResistance: false,
  };
}

export function countActiveIndicators(settings: IndicatorSettings): number {
  let count = 0;
  for (const key of INDICATOR_TOGGLE_KEYS) {
    if (settings[key]) count += 1;
  }
  return count;
}

export function hasActiveIndicators(settings: IndicatorSettings): boolean {
  return countActiveIndicators(settings) > 0;
}

export const INDICATOR_COLOR_PALETTE = [
  { hex: '#2962ff', label: 'Royal Blue' },
  { hex: '#00e5ff', label: 'Cyan' },
  { hex: '#00e676', label: 'Emerald' },
  { hex: '#ff9800', label: 'Amber' },
  { hex: '#ff334b', label: 'Crimson' },
  { hex: '#e040fb', label: 'Violet' },
  { hex: '#ffffff', label: 'White' },
] as const;

export const INDICATOR_LINE_WIDTH_OPTIONS = [
  { value: 1, label: '1px (Thin)' },
  { value: 2, label: '2px (Medium)' },
  { value: 3, label: '3px (Bold)' },
] as const;

/**
 * Matches a stored indicator color (including legacy rgba strings like Bollinger's default cyan)
 * to one of the circular palette swatches so the active ring always highlights cleanly.
 */
export function resolveSelectedSwatchColor(color: string | undefined | null): string {
  const normalized = typeof color === 'string' ? color.trim().toLowerCase() : '';
  if (!normalized) return INDICATOR_COLOR_PALETTE[0].hex;
  const direct = INDICATOR_COLOR_PALETTE.find((swatch) => swatch.hex.toLowerCase() === normalized);
  if (direct) return direct.hex;
  if (normalized.includes('0, 229, 255') || normalized.includes('0,229,255')) return '#00e5ff';
  if (normalized.includes('41, 98, 255') || normalized.includes('41,98,255')) return '#2962ff';
  if (normalized.includes('0, 230, 118') || normalized.includes('0,230,118')) return '#00e676';
  if (normalized.includes('255, 152, 0') || normalized.includes('255,152,0')) return '#ff9800';
  if (normalized.includes('255, 51, 75') || normalized.includes('255,51,75')) return '#ff334b';
  if (normalized.includes('224, 64, 251') || normalized.includes('224,64,251')) return '#e040fb';
  if (normalized.includes('255, 255, 255') || normalized.includes('255,255,255')) return '#ffffff';
  return normalized;
}

export function clampIndicatorDraftValue(
  raw: string,
  fallback: number,
  min: number,
  max: number,
  allowFloat = false
): number {
  const parsed = allowFloat ? Number.parseFloat(raw) : Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  const clamped = Math.max(min, Math.min(max, parsed));
  return allowFloat ? Number(clamped.toFixed(2)) : Math.round(clamped);
}

