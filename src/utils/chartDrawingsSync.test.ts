import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearPersistedDrawings,
  loadPersistedDrawings,
  loadPersistedDrawingsEnvelope,
  MAX_CHART_DRAWINGS_PER_SYMBOL,
  reconcileChartDrawingEnvelopes,
  sanitizeDrawingList,
  savePersistedDrawingsEnvelope,
  type StorageLike,
} from './chartDrawingsPersistence';
import {
  getUserChartDrawingsFromNeon,
  upsertUserChartDrawingsAtomic,
} from './neonUnifiedOperations';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

test('sanitizeDrawingList preserves world time/price anchors, strips NaN/unknown entries, and caps length', () => {
  const raw = [
    {
      id: 'trend-1',
      type: 'trendline',
      startX: 10,
      startY: 20,
      endX: 100,
      endY: 80,
      startTimeMs: 1735171200000,
      endTimeMs: 1735171500000,
      startPrice: 1.0842,
      endPrice: 1.0895,
      color: '#ff8800',
      width: 2,
      lineStyle: 'dashed',
    },
    {
      id: 'bad-nan',
      type: 'horizontal-line',
      startX: 0,
      startY: Number.NaN,
      startPrice: Number.NaN,
      color: '#ff8800',
      width: 2,
    },
    {
      id: 'unknown-tool',
      type: 'invalid-tool-xyz',
      startX: 10,
      startY: 20,
      endX: 30,
      endY: 40,
      color: '#ffffff',
      width: 2,
    },
    {
      id: 'brush-1',
      type: 'brush',
      startX: 10,
      startY: 20,
      endX: 30,
      endY: 40,
      pointsWorld: [
        { timeMs: 1735171200000, price: 1.085 },
        { timeMs: 1735171260000, price: 1.0865 },
        { timeMs: -5, price: Number.NaN },
      ],
      color: '#00e676',
      width: 3,
      lineStyle: 'solid',
    },
  ];

  const clean = sanitizeDrawingList(raw);
  assert.equal(clean.length, 2);
  assert.equal(clean[0].id, 'trend-1');
  assert.equal(clean[0].startTimeMs, 1735171200000);
  assert.equal(clean[0].startPrice, 1.0842);
  assert.equal(clean[1].id, 'brush-1');
  assert.equal(clean[1].pointsWorld?.length, 2);

  // Enforce max 200 cap
  const oversized = Array.from({ length: MAX_CHART_DRAWINGS_PER_SYMBOL + 25 }, (_, i) => ({
    id: `hline-${i}`,
    type: 'horizontal-line',
    startX: 0,
    startY: 50,
    endX: 120,
    endY: 50,
    startTimeMs: 1735171200000 + i * 1000,
    startPrice: 1.08 + i * 0.0001,
    color: '#00e5ff',
    width: 2,
  }));
  assert.equal(sanitizeDrawingList(oversized).length, MAX_CHART_DRAWINGS_PER_SYMBOL);
});

test('reconcileChartDrawingEnvelopes syncs PC <-> Mobile by latest timestamp including Clear All', () => {
  const storage = createMemoryStorage();
  const pcDrawing = {
    id: 'pc-line-1',
    type: 'horizontal-line' as const,
    startX: 10,
    startY: 100,
    endX: 200,
    endY: 100,
    startTimeMs: 1735171200000,
    startPrice: 199.42,
    color: '#00e676',
    width: 2,
    lineStyle: 'solid' as const,
  };

  // PC creates a drawing at T=1000; Mobile starts empty at T=0 -> Mobile adopts PC's drawing
  savePersistedDrawingsEnvelope('user-1', 'GBP/JPY (OTC)', [pcDrawing], 1000, storage);
  const envAfterSave = loadPersistedDrawingsEnvelope('user-1', 'GBP/JPY (OTC)', storage);
  assert.equal(envAfterSave.updatedAt, 1000);
  assert.equal(envAfterSave.drawings.length, 1);

  const mobileAdoptsPc = reconcileChartDrawingEnvelopes({
    localDrawings: [],
    localUpdatedAt: 0,
    remoteDrawings: envAfterSave.drawings,
    remoteUpdatedAt: 1000,
  });
  assert.equal(mobileAdoptsPc.source, 'remote');
  assert.equal(mobileAdoptsPc.drawings.length, 1);
  assert.equal(mobileAdoptsPc.drawings[0].startPrice, 199.42);
  assert.equal(mobileAdoptsPc.shouldPushRemote, false);

  // Mobile clears all at T=2000; server still returns T=1000 drawing -> Clear All wins and pushes []
  clearPersistedDrawings('user-1', 'GBP/JPY (OTC)', storage);
  assert.equal(loadPersistedDrawings('user-1', 'GBP/JPY (OTC)', storage).length, 0);

  const mobileClearWins = reconcileChartDrawingEnvelopes({
    localDrawings: [],
    localUpdatedAt: 2000,
    remoteDrawings: [pcDrawing],
    remoteUpdatedAt: 1000,
  });
  assert.equal(mobileClearWins.source, 'local');
  assert.equal(mobileClearWins.drawings.length, 0);
  assert.equal(mobileClearWins.shouldPushRemote, true);

  // When PC reconnects at T=1000 and server has Clear-All at T=2000 -> PC clears cleanly
  const pcSyncsClear = reconcileChartDrawingEnvelopes({
    localDrawings: [pcDrawing],
    localUpdatedAt: 1000,
    remoteDrawings: [],
    remoteUpdatedAt: 2000,
  });
  assert.equal(pcSyncsClear.source, 'remote');
  assert.equal(pcSyncsClear.drawings.length, 0);
});

test('getUserChartDrawingsFromNeon and upsertUserChartDrawingsAtomic enforce user scoping, sanitization, and LWW SQL', async () => {
  const queries: Array<{ sql: string; params: any[] }> = [];
  const fakeRunQuery = async (sql: string, params: any[] = []) => {
    queries.push({ sql, params });
    if (sql.includes('FROM users WHERE')) {
      return [{ id: '11111111-1111-1111-1111-111111111111', email: 'trader@example.com' }];
    }
    if (sql.includes('FROM user_chart_drawings')) {
      return [
        {
          symbol: 'EUR/USD_OTC',
          drawings_json: JSON.stringify([
            {
              id: 'srv-1',
              type: 'trendline',
              startX: 1,
              startY: 2,
              endX: 3,
              endY: 4,
              startTimeMs: 1735171200000,
              endTimeMs: 1735171260000,
              startPrice: 1.084,
              endPrice: 1.086,
              color: '#ff8800',
              width: 2,
            },
            { id: 'corrupt', type: 'bad', startX: 0, startY: Number.NaN },
          ]),
          updated_at_ms: 55555,
        },
      ];
    }
    return [];
  };

  const readRes = await getUserChartDrawingsFromNeon(fakeRunQuery as any, {
    userProfile: { id: 'usr-1', email: 'trader@example.com' },
    symbol: 'EUR/USD (OTC)',
  });
  assert.equal(readRes.symbol, 'EUR/USD_OTC');
  assert.equal(readRes.updatedAtMs, 55555);
  assert.equal(readRes.drawings.length, 1);
  assert.equal(readRes.drawings[0].id, 'srv-1');
  assert.ok(
    queries.some(
      (q) =>
        q.sql.includes('WHERE user_id = $1::uuid AND symbol = $2') &&
        q.params[0] === '11111111-1111-1111-1111-111111111111' &&
        q.params[1] === 'EUR/USD_OTC'
    )
  );

  const txQueries: Array<{ sql: string; params: any[] }> = [];
  const fakeRunTx = async <T>(fn: (q: (sql: string, params?: any[]) => Promise<any[]>) => Promise<T>) => {
    return fn(async (sql: string, params: any[] = []) => {
      txQueries.push({ sql, params });
      if (sql.includes('FROM users WHERE')) {
        return [{ id: '11111111-1111-1111-1111-111111111111', email: 'trader@example.com' }];
      }
      if (sql.includes('INSERT INTO user_chart_drawings')) {
        return [
          {
            symbol: params[1],
            drawings_json: params[2],
            updated_at_ms: params[3],
          },
        ];
      }
      return [];
    });
  };

  const writeRes = await upsertUserChartDrawingsAtomic(fakeRunTx as any, {
    userProfile: { id: 'usr-1', email: 'trader@example.com' },
    symbol: 'EUR/USD (OTC)',
    drawings: [
      {
        id: 'hline-ok',
        type: 'horizontal-line',
        startX: 10,
        startY: 50,
        endX: 100,
        endY: 50,
        startTimeMs: 1735171200000,
        startPrice: 1.085,
        color: '#00e676',
        width: 2,
      },
      { id: 'bad-nan', type: 'trendline', startX: Number.NaN, startY: 0, endX: 1, endY: 1 },
    ],
    updatedAtMs: 77777,
  });

  assert.equal(writeRes.drawings.length, 1);
  assert.equal(writeRes.drawings[0].id, 'hline-ok');
  assert.equal(writeRes.updatedAtMs, 77777);
  const insertCall = txQueries.find((q) => q.sql.includes('INSERT INTO user_chart_drawings'));
  assert.ok(insertCall);
  assert.ok(insertCall.sql.includes('user_chart_drawings.updated_at_ms <= EXCLUDED.updated_at_ms'));
  assert.equal(insertCall.params[0], '11111111-1111-1111-1111-111111111111');
});
