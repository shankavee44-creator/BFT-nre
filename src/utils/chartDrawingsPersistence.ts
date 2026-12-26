import type { ChartDrawingObject, DrawingLineStyle, DrawingToolId } from './drawingToolsEngine';

export const CHART_DRAWINGS_STORAGE_PREFIX = 'bft_chart_drawings_v1';
export const CHART_DRAWINGS_PREFS_PREFIX = 'bft_chart_drawings_prefs_v1';
export const CHART_DRAWINGS_SCHEMA_VERSION = 1;
export const MAX_CHART_DRAWINGS_PER_SYMBOL = 200;

const ALLOWED_DRAWING_TYPES: ReadonlySet<DrawingToolId> = new Set<DrawingToolId>([
  'trendline',
  'horizontal-line',
  'rectangle',
  'gann-box',
  'arc',
  'curve',
  'cross-line',
  'parallel-channel',
  'ray',
  'extended-line',
  'triangle',
  'horizontal-ray',
  'support-resistance',
  'vertical-ray',
  'fibonacci',
  'brush',
]);

const ALLOWED_LINE_STYLES: ReadonlySet<DrawingLineStyle> = new Set<DrawingLineStyle>([
  'solid',
  'dashed',
  'dotted',
]);

export interface PersistedChartDrawingsEnvelope {
  version: number;
  userId: string;
  symbol: string;
  updatedAt: number;
  drawings: ChartDrawingObject[];
}

export interface PersistedChartDrawingPrefs {
  version: number;
  showDrawings: boolean;
}

export function normalizeDrawingUserScope(userId?: string | null): string {
  const clean = String(userId ?? '').trim().toLowerCase();
  if (!clean) return 'guest';
  return clean.replace(/[^a-z0-9@._-]/g, '_').slice(0, 96) || 'guest';
}

export function normalizeDrawingAssetScope(symbol?: string | null): string {
  const clean = String(symbol ?? '').trim().toUpperCase();
  if (!clean) return 'EUR/USD_(OTC)';
  return clean.replace(/\s+/g, '_').replace(/[^A-Z0-9/_-]/g, '');
}

export function buildChartDrawingsStorageKey(
  userId?: string | null,
  symbol?: string | null
): string {
  return `${CHART_DRAWINGS_STORAGE_PREFIX}:${normalizeDrawingUserScope(userId)}:${normalizeDrawingAssetScope(symbol)}`;
}

export function buildChartDrawingPrefsStorageKey(userId?: string | null): string {
  return `${CHART_DRAWINGS_PREFS_PREFIX}:${normalizeDrawingUserScope(userId)}`;
}

function isFinitePositiveOrZero(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isValidTimeMs(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function isValidPrice(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

/**
 * Validates and sanitizes a single persisted drawing object so corrupted localStorage
 * values (`NaN`, `Infinity`, missing prices/times, unknown tool types) never crash rendering.
 */
export function sanitizePersistedDrawing(raw: unknown): ChartDrawingObject | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const rawType = String(obj.type ?? '').trim() as DrawingToolId;
  if (!ALLOWED_DRAWING_TYPES.has(rawType)) return null;

  const id = String(obj.id ?? '').trim();
  if (!id) return null;

  const startPrice = isValidPrice(obj.startPrice) ? obj.startPrice : undefined;
  const endPrice = isValidPrice(obj.endPrice) ? obj.endPrice : undefined;
  const startTimeMs = isValidTimeMs(obj.startTimeMs) ? obj.startTimeMs : undefined;
  const endTimeMs = isValidTimeMs(obj.endTimeMs) ? obj.endTimeMs : undefined;

  const startX = isFinitePositiveOrZero(obj.startX) ? obj.startX : 0;
  const startY = isFinitePositiveOrZero(obj.startY) ? obj.startY : 0;
  const endX = isFinitePositiveOrZero(obj.endX) ? obj.endX : startX;
  const endY = isFinitePositiveOrZero(obj.endY) ? obj.endY : startY;

  let pointsWorld: Array<{ timeMs: number; price: number }> | undefined;
  if (Array.isArray(obj.pointsWorld)) {
    const validWorld = obj.pointsWorld
      .filter(
        (pt): pt is { timeMs: number; price: number } =>
          Boolean(pt && typeof pt === 'object') &&
          isValidTimeMs((pt as any).timeMs) &&
          isValidPrice((pt as any).price)
      )
      .map((pt) => ({ timeMs: pt.timeMs, price: pt.price }));
    if (validWorld.length > 0) pointsWorld = validWorld;
  }

  let points: Array<{ x: number; y: number }> | undefined;
  if (Array.isArray(obj.points)) {
    const validScreen = obj.points
      .filter(
        (pt): pt is { x: number; y: number } =>
          Boolean(pt && typeof pt === 'object') &&
          isFinitePositiveOrZero((pt as any).x) &&
          isFinitePositiveOrZero((pt as any).y)
      )
      .map((pt) => ({ x: pt.x, y: pt.y }));
    if (validScreen.length > 0) points = validScreen;
  }

  if (rawType === 'brush') {
    if ((!pointsWorld || pointsWorld.length < 2) && (!points || points.length < 2)) {
      return null;
    }
  } else if (
    rawType === 'horizontal-line' ||
    rawType === 'horizontal-ray' ||
    rawType === 'support-resistance'
  ) {
    if (startPrice === undefined && !isFinitePositiveOrZero(obj.startY)) {
      return null;
    }
  } else if (rawType === 'vertical-ray' || rawType === 'cross-line') {
    const hasWorldAnchor = startTimeMs !== undefined && (rawType === 'vertical-ray' || startPrice !== undefined);
    const hasScreenFallback = isFinitePositiveOrZero(obj.startX) && isFinitePositiveOrZero(obj.startY);
    if (!hasWorldAnchor && !hasScreenFallback) {
      return null;
    }
  } else {
    // 2-point tools (trendline, ray, rectangle, extended-line, etc.) require valid world or screen anchors
    const hasWorldAnchors =
      startTimeMs !== undefined &&
      startPrice !== undefined &&
      endTimeMs !== undefined &&
      endPrice !== undefined;
    const hasScreenFallback =
      isFinitePositiveOrZero(obj.startX) &&
      isFinitePositiveOrZero(obj.startY) &&
      isFinitePositiveOrZero(obj.endX) &&
      isFinitePositiveOrZero(obj.endY);
    if (!hasWorldAnchors && !hasScreenFallback) {
      return null;
    }
  }

  const rawColor = typeof obj.color === 'string' && obj.color.trim() ? obj.color.trim() : '#ff8800';
  const rawWidth = Number(obj.width);
  const width = Number.isFinite(rawWidth) && rawWidth >= 1 && rawWidth <= 8 ? rawWidth : 2;
  const rawStyle = String(obj.lineStyle ?? 'solid') as DrawingLineStyle;
  const lineStyle: DrawingLineStyle = ALLOWED_LINE_STYLES.has(rawStyle) ? rawStyle : 'solid';

  const sanitized: ChartDrawingObject = {
    id,
    type: rawType,
    startX,
    startY,
    endX,
    endY,
    color: rawColor,
    width,
    lineStyle,
    fillOpacity:
      typeof obj.fillOpacity === 'number' && Number.isFinite(obj.fillOpacity)
        ? Math.max(0.02, Math.min(0.8, obj.fillOpacity))
        : 0.14,
    ...(isFinitePositiveOrZero(obj.controlX) ? { controlX: obj.controlX } : {}),
    ...(isFinitePositiveOrZero(obj.controlY) ? { controlY: obj.controlY } : {}),
    ...(isFinitePositiveOrZero(obj.startCandleIndex) ? { startCandleIndex: obj.startCandleIndex } : {}),
    ...(isFinitePositiveOrZero(obj.endCandleIndex) ? { endCandleIndex: obj.endCandleIndex } : {}),
    ...(isFinitePositiveOrZero(obj.controlCandleIndex)
      ? { controlCandleIndex: obj.controlCandleIndex }
      : {}),
    ...(startPrice !== undefined ? { startPrice } : {}),
    ...(endPrice !== undefined ? { endPrice } : {}),
    ...(startTimeMs !== undefined ? { startTimeMs } : {}),
    ...(endTimeMs !== undefined ? { endTimeMs } : {}),
    ...(isValidPrice(obj.controlPrice) ? { controlPrice: obj.controlPrice } : {}),
    ...(isValidTimeMs(obj.controlTimeMs) ? { controlTimeMs: obj.controlTimeMs } : {}),
    ...(points ? { points } : {}),
    ...(pointsWorld ? { pointsWorld } : {}),
    ...(isValidTimeMs(obj.createdAt) ? { createdAt: obj.createdAt } : {}),
  };

  return sanitized;
}

export function sanitizeDrawingList(rawList: unknown): ChartDrawingObject[] {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const result: ChartDrawingObject[] = [];
  for (const item of rawList) {
    const clean = sanitizePersistedDrawing(item);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    result.push(clean);
    if (result.length >= MAX_CHART_DRAWINGS_PER_SYMBOL) break;
  }
  return result;
}

export function parsePersistedDrawingsPayload(rawJson: string | null | undefined): ChartDrawingObject[] {
  if (!rawJson || typeof rawJson !== 'string') return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (Array.isArray(parsed)) {
      return sanitizeDrawingList(parsed);
    }
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as any).drawings)) {
      return sanitizeDrawingList((parsed as any).drawings);
    }
    return [];
  } catch {
    return [];
  }
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function resolveDefaultStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
    return (globalThis as any).localStorage as StorageLike;
  }
  return null;
}

export function loadPersistedDrawingsEnvelope(
  userId?: string | null,
  symbol?: string | null,
  storage?: StorageLike | null
): {
  drawings: ChartDrawingObject[];
  updatedAt: number;
  hasStoredRecord: boolean;
} {
  const store = resolveDefaultStorage(storage);
  if (!store) return { drawings: [], updatedAt: 0, hasStoredRecord: false };

  const parseEnvelope = (rawJson: string): { drawings: ChartDrawingObject[]; updatedAt: number } => {
    try {
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed)) {
        return { drawings: sanitizeDrawingList(parsed), updatedAt: 0 };
      }
      if (parsed && typeof parsed === 'object') {
        const rawTs = Number((parsed as any).updatedAt ?? (parsed as any).updated_at ?? 0);
        const updatedAt = Number.isFinite(rawTs) && rawTs > 0 ? Math.floor(rawTs) : 0;
        const drawings = sanitizeDrawingList((parsed as any).drawings);
        return { drawings, updatedAt };
      }
    } catch {
      // ignore malformed JSON safely
    }
    return { drawings: [], updatedAt: 0 };
  };

  try {
    const primaryKey = buildChartDrawingsStorageKey(userId, symbol);
    const primaryRaw = store.getItem(primaryKey);
    if (primaryRaw) {
      const parsed = parseEnvelope(primaryRaw);
      return { ...parsed, hasStoredRecord: true };
    }
    const userScope = normalizeDrawingUserScope(userId);
    if (userScope !== 'guest') {
      const guestKey = buildChartDrawingsStorageKey('guest', symbol);
      const guestRaw = store.getItem(guestKey);
      if (guestRaw) {
        const parsed = parseEnvelope(guestRaw);
        return { ...parsed, hasStoredRecord: true };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { drawings: [], updatedAt: 0, hasStoredRecord: false };
}

export function savePersistedDrawingsEnvelope(
  userId: string | null | undefined,
  symbol: string | null | undefined,
  drawings: ChartDrawingObject[],
  updatedAtMs: number = Date.now(),
  storage?: StorageLike | null
): {
  drawings: ChartDrawingObject[];
  updatedAt: number;
} {
  const clean = sanitizeDrawingList(drawings);
  const safeUpdatedAt =
    typeof updatedAtMs === 'number' && Number.isFinite(updatedAtMs) && updatedAtMs >= 0
      ? Math.floor(updatedAtMs)
      : Date.now();
  const store = resolveDefaultStorage(storage);
  if (!store) return { drawings: clean, updatedAt: safeUpdatedAt };
  try {
    const key = buildChartDrawingsStorageKey(userId, symbol);
    const payload: PersistedChartDrawingsEnvelope = {
      version: CHART_DRAWINGS_SCHEMA_VERSION,
      userId: normalizeDrawingUserScope(userId),
      symbol: normalizeDrawingAssetScope(symbol),
      updatedAt: safeUpdatedAt,
      drawings: clean,
    };
    store.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or restricted context errors safely
  }
  return { drawings: clean, updatedAt: safeUpdatedAt };
}

export function reconcileChartDrawingEnvelopes(params: {
  localDrawings: ChartDrawingObject[];
  localUpdatedAt: number;
  remoteDrawings: ChartDrawingObject[];
  remoteUpdatedAt: number;
}): {
  drawings: ChartDrawingObject[];
  updatedAt: number;
  source: 'local' | 'remote';
  shouldPushRemote: boolean;
} {
  const cleanLocal = sanitizeDrawingList(params.localDrawings);
  const cleanRemote = sanitizeDrawingList(params.remoteDrawings);
  const localTs = Number.isFinite(params.localUpdatedAt) && params.localUpdatedAt > 0 ? Math.floor(params.localUpdatedAt) : 0;
  const remoteTs = Number.isFinite(params.remoteUpdatedAt) && params.remoteUpdatedAt > 0 ? Math.floor(params.remoteUpdatedAt) : 0;

  if (remoteTs > localTs) {
    return {
      drawings: cleanRemote,
      updatedAt: remoteTs,
      source: 'remote',
      shouldPushRemote: false,
    };
  }
  if (localTs > remoteTs) {
    return {
      drawings: cleanLocal,
      updatedAt: localTs,
      source: 'local',
      shouldPushRemote: true,
    };
  }
  if (cleanRemote.length === 0 && cleanLocal.length > 0) {
    return {
      drawings: cleanLocal,
      updatedAt: localTs || Date.now(),
      source: 'local',
      shouldPushRemote: true,
    };
  }
  return {
    drawings: cleanRemote,
    updatedAt: remoteTs,
    source: 'remote',
    shouldPushRemote: false,
  };
}

export function loadPersistedDrawings(
  userId?: string | null,
  symbol?: string | null,
  storage?: StorageLike | null
): ChartDrawingObject[] {
  return loadPersistedDrawingsEnvelope(userId, symbol, storage).drawings;
}

export function savePersistedDrawings(
  userId: string | null | undefined,
  symbol: string | null | undefined,
  drawings: ChartDrawingObject[],
  storage?: StorageLike | null
): ChartDrawingObject[] {
  return savePersistedDrawingsEnvelope(userId, symbol, drawings, Date.now(), storage).drawings;
}

export function clearPersistedDrawings(
  userId?: string | null,
  symbol?: string | null,
  storage?: StorageLike | null
): void {
  savePersistedDrawingsEnvelope(userId, symbol, [], Date.now(), storage);
}

export function loadPersistedShowDrawings(
  userId?: string | null,
  storage?: StorageLike | null
): boolean {
  const store = resolveDefaultStorage(storage);
  if (!store) return true;
  try {
    const raw = store.getItem(buildChartDrawingPrefsStorageKey(userId));
    if (!raw) return true;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof parsed.showDrawings === 'boolean') {
      return parsed.showDrawings;
    }
    return true;
  } catch {
    return true;
  }
}

export function savePersistedShowDrawings(
  userId: string | null | undefined,
  showDrawings: boolean,
  storage?: StorageLike | null
): void {
  const store = resolveDefaultStorage(storage);
  if (!store) return;
  try {
    const payload: PersistedChartDrawingPrefs = {
      version: CHART_DRAWINGS_SCHEMA_VERSION,
      showDrawings: Boolean(showDrawings),
    };
    store.setItem(buildChartDrawingPrefsStorageKey(userId), JSON.stringify(payload));
  } catch {
    // ignore
  }
}
