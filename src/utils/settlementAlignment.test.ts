import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateHouseEdgeTradeSettlement,
  resolvePersistedTradeSettlementSnapshot,
} from './tradeSettlementMath';
import { computeAuthoritativeSettledBalance } from './supabaseRealtimeSync';
import { resolveOptimisticTradeResult, reconcileLoadedTradesOnMount } from './supabaseTradeSync';
import { evaluateLockedTradeSettlement } from './tradingViewOrderLineEngine';
import { settleTradeAtomic, listUserTradesFromNeon } from './neonUnifiedOperations';
import { formatTradeRowDisplay } from './tradeRowFormatter';
import {
  buildChartDrawingsStorageKey,
  clearPersistedDrawings,
  loadPersistedDrawings,
  loadPersistedShowDrawings,
  parsePersistedDrawingsPayload,
  sanitizeDrawingList,
  savePersistedDrawings,
  savePersistedShowDrawings,
  type StorageLike,
} from './chartDrawingsPersistence';
import { projectDrawingToScreen, type WorldCoordMapper } from './chartWorldMapping';
import type { ChartDrawingObject } from './drawingToolsEngine';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, val) => {
      map.set(key, String(val));
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

test('GBP/JPY tight CALL inside spread aligns exit price on losing side across all evaluators', () => {
  const expiry = 1_766_585_660_000;
  const entry = 199.364;
  const rawClose = 199.378; // +0.014 inside 0.01595 GBP/JPY spread buffer

  const house = evaluateHouseEdgeTradeSettlement({
    stake: 50,
    payoutRate: 91,
    direction: 'CALL',
    entryPrice: entry,
    closePrice: rawClose,
    pipDecimals: 3,
    expiresAtMs: expiry,
    nowMs: expiry + 200,
    enforceExpiry: true,
  });

  assert.equal(house.outcome, 'lost');
  assert.equal(house.credit, 0);
  assert.equal(house.pnl, -50);
  assert.equal(house.rawClosePrice, rawClose);
  assert.equal(house.settlementAdjustmentReason, 'execution_spread_slippage');
  assert.ok(house.effectiveClosePrice < entry, `Expected ${house.effectiveClosePrice} < ${entry}`);

  const auth = computeAuthoritativeSettledBalance({
    tradeId: 'TRD-GBPJPY-1',
    currentAccountBalance: 950,
    stake: 50,
    payoutPercentage: 91,
    direction: 'CALL',
    strikePrice: entry,
    closePrice: rawClose,
    pipDecimals: 3,
  });
  assert.equal(auth.status, 'lost');
  assert.equal(auth.creditedAmount, 0);
  assert.equal(auth.pnl, -50);
  assert.equal(auth.finalBalance, 950);
  assert.ok(auth.closePrice < entry);
  assert.equal(auth.settlementAdjustmentReason, 'execution_spread_slippage');

  const locked = evaluateLockedTradeSettlement(
    { direction: 'CALL', strikePrice: entry, investment: 50, payoutPercentage: 91, endTime: expiry },
    rawClose,
    950,
    expiry + 100,
    3
  );
  assert.equal(locked.outcome, 'lost');
  assert.equal(locked.creditedAmount, 0);
  assert.ok((locked.effectiveClosePrice ?? 999) < entry);
  assert.equal(locked.settlementAdjustmentReason, 'execution_spread_slippage');

  const opt = resolveOptimisticTradeResult(
    {
      id: 'TRD-OPT-GBPJPY',
      accountId: 'BFT-SELF-1',
      asset: 'GBP/JPY',
      direction: 'CALL',
      strikePrice: entry,
      investment: 50,
      payoutPercentage: 91,
      potentialPayout: 95.5,
      startTime: expiry - 120_000,
      endTime: expiry,
      durationSeconds: 120,
      status: 'active',
    },
    rawClose
  );
  assert.equal(opt.status, 'lost');
  assert.equal(opt.creditedAmount, 0);
  assert.equal(opt.payoutAmount, 0);
  assert.equal(opt.pnl, -50);
  assert.equal(opt.potentialPayout, 95.5);
  assert.ok((opt.closePrice ?? 999) < entry);
  assert.equal(opt.settlementAdjustmentReason, 'execution_spread_slippage');
});

test('settleTradeAtomic and listUserTradesFromNeon enforce aligned exit & payout across demo, self_capital, and live_funded', async () => {
  for (const accountType of ['demo', 'self_capital', 'live_funded'] as const) {
    let persistedStatus = 'open';
    let persistedExit: number | null = null;
    let persistedPnl = 0;
    let persistedCredit = 0;
    let settledAt: string | null = null;
    let balance = 950;
    const openedAt = new Date(Date.now() - 130_000).toISOString();

    const mockRunTx = async <T>(
      fn: (q: (text: string, params?: any[]) => Promise<any[]>) => Promise<T>
    ): Promise<T> => {
      const q = async (text: string, params: any[] = []) => {
        if (text.includes('FROM users') && text.includes('SELECT')) {
          return [{ id: '550e8400-e29b-41d4-a716-446655440000', email: 't@bft.io' }];
        }
        if (text.includes('FROM trades') && text.includes('FOR UPDATE')) {
          return [
            {
              id: '77777777-3333-4444-8555-666666666666',
              legacy_trade_id: `TRD-${accountType}`,
              user_id: '550e8400-e29b-41d4-a716-446655440000',
              account_id: '88888888-3333-4444-8555-666666666666',
              asset_symbol: 'GBP/JPY',
              direction: 'CALL',
              stake_amount: '50.00',
              locked_stake: '50.00',
              payout_rate: '0.91',
              entry_price: '199.364',
              opened_at: openedAt,
              duration_seconds: 60,
              status: persistedStatus,
              exit_price: persistedExit,
              settled_at: settledAt,
            },
          ];
        }
        if (text.includes('FROM trading_accounts')) {
          return [
            {
              id: '88888888-3333-4444-8555-666666666666',
              user_id: '550e8400-e29b-41d4-a716-446655440000',
              account_type: accountType,
              legacy_account_id: `ACCT-${accountType}`,
              initial_balance: '1000.00',
              balance: balance.toFixed(2),
              status: 'active',
            },
          ];
        }
        if (text.includes('UPDATE trades') && text.includes('settled_at IS NULL')) {
          persistedStatus = String(params[0]);
          persistedExit = Number(params[1]);
          persistedPnl = Number(params[2]);
          persistedCredit = Number(params[3]);
          settledAt = new Date().toISOString();
          return [
            {
              id: '77777777-3333-4444-8555-666666666666',
              legacy_trade_id: `TRD-${accountType}`,
              asset_symbol: 'GBP/JPY',
              direction: 'CALL',
              entry_price: '199.364',
              exit_price: persistedExit,
              profit_loss: persistedPnl,
              credited_amount: persistedCredit,
              status: persistedStatus,
              settled_at: settledAt,
            },
          ];
        }
        if (text.includes('UPDATE trading_accounts') && text.includes('balance + $1')) {
          balance += Number(params[0] || 0);
          return [
            {
              id: '88888888-3333-4444-8555-666666666666',
              account_type: accountType,
              legacy_account_id: `ACCT-${accountType}`,
              initial_balance: '1000.00',
              balance: balance.toFixed(2),
              status: 'active',
            },
          ];
        }
        if (text.includes('SUM(ABS(profit_loss))')) return [{ loss_today: '0' }];
        return [];
      };
      return fn(q);
    };

    const spreadLoss = await settleTradeAtomic(mockRunTx as any, {
      userProfile: { id: 'usr_1', email: 't@bft.io' },
      tradeId: `TRD-${accountType}`,
      closePrice: 199.378,
      applyHouseEdge: true,
      enforceExpiry: true,
    });
    assert.equal(spreadLoss.trade.status, 'lost');
    assert.equal(spreadLoss.creditedAmount, 0);
    assert.equal(spreadLoss.accountBalance, 950);
    assert.ok(spreadLoss.trade.closePrice < 199.364);
    assert.equal(spreadLoss.settlementAdjustmentReason, 'execution_spread_slippage');

    // Reset and test genuine win -> full $95.50 return ($950 + $95.50 = $1045.50)
    persistedStatus = 'open';
    settledAt = null;
    const cleanWin = await settleTradeAtomic(mockRunTx as any, {
      userProfile: { id: 'usr_1', email: 't@bft.io' },
      tradeId: `TRD-${accountType}`,
      closePrice: 199.45,
      applyHouseEdge: true,
      enforceExpiry: true,
    });
    assert.equal(cleanWin.trade.status, 'won');
    assert.equal(cleanWin.creditedAmount, 95.5);
    assert.equal(cleanWin.accountBalance, 1045.5);
    assert.equal(cleanWin.trade.closePrice, 199.45);
    assert.equal(cleanWin.settlementAdjustmentReason, null);
  }

  // Legacy contradictory DB row returned by listUserTradesFromNeon is flagged cleanly with adjustment note & 0 payout
  const rows = await listUserTradesFromNeon(
    (async (text: string) => {
      if (text.includes('FROM trades t')) {
        return [
          {
            id: '77777777-3333-4444-8555-666666666666',
            legacy_trade_id: 'TRD-OLD-ROW',
            account_id: '88888888-3333-4444-8555-666666666666',
            account_type: 'self_capital',
            legacy_account_id: 'BFT-SELF-1',
            asset_symbol: 'GBP/JPY',
            direction: 'CALL',
            entry_price: '199.364',
            exit_price: '199.378',
            stake_amount: '50',
            locked_stake: '50',
            payout_rate: '0.91',
            profit_loss: '-50',
            credited_amount: '0',
            status: 'lost',
            duration_seconds: 120,
            opened_at: new Date(Date.now() - 180_000).toISOString(),
            settled_at: new Date(Date.now() - 60_000).toISOString(),
          },
        ];
      }
      return [];
    }) as any,
    { id: 'usr_1', email: 't@bft.io' }
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'lost');
  assert.equal(rows[0].payoutAmount, 0);
  assert.equal(rows[0].creditedAmount, 0);
  assert.equal(rows[0].settlementAdjustmentReason, 'execution_spread_slippage');
});

test('resolvePersistedTradeSettlementSnapshot & formatTradeRowDisplay reject profit-only potentialPayout and detect legacy mismatches', () => {
  const legacyMismatch = resolvePersistedTradeSettlementSnapshot({
    status: 'lost',
    direction: 'CALL',
    strikePrice: 199.364,
    closePrice: 199.378,
    investment: 50,
    payoutPercentage: 91,
    creditedAmount: 0,
  });
  assert.equal(legacyMismatch.isLoss, true);
  assert.equal(legacyMismatch.grossPayout, 0);
  assert.equal(legacyMismatch.hasDirectionOutcomeMismatch, true);
  assert.equal(legacyMismatch.adjustmentReason, 'execution_spread_slippage');

  // If potentialPayout erroneously stored profit-only (45.5 < 50 stake), use full stake+profit (95.5) on win
  const winDisplay = formatTradeRowDisplay({
    id: 'TRD-WIN-1',
    accountId: 'BFT-SELF-1',
    asset: 'GBP/JPY',
    direction: 'PUT',
    strikePrice: 199.364,
    closePrice: 199.28,
    investment: 50,
    payoutPercentage: 91,
    potentialPayout: 45.5,
    startTime: Date.now() - 60_000,
    endTime: Date.now(),
    durationSeconds: 60,
    status: 'won',
  });
  assert.equal(winDisplay.payoutFormatted, '+$95.50');

  const mountRec = reconcileLoadedTradesOnMount(
    [
      {
        id: 'TRD-MOUNT-1',
        accountId: 'BFT-DEMO-001',
        asset: 'GBP/JPY',
        direction: 'CALL',
        strikePrice: 199.364,
        investment: 50,
        payoutPercentage: 91,
        potentialPayout: 95.5,
        startTime: Date.now() - 120_000,
        endTime: Date.now() - 5_000,
        durationSeconds: 115,
        status: 'active',
      },
    ],
    Date.now(),
    () => 199.378
  );
  assert.equal(mountRec.reconciledTrades[0].status, 'lost');
  assert.ok((mountRec.reconciledTrades[0].closePrice ?? 999) < 199.364);
});

test('chartDrawingsPersistence scopes per user + symbol, survives refresh & timeframe change, and drops corrupted payloads', () => {
  const store = createMemoryStorage();
  const baseTime = Date.UTC(2026, 11, 25, 10, 0, 0);

  const trendline: ChartDrawingObject = {
    id: 'DRW-TREND-1',
    type: 'trendline',
    startX: 120,
    startY: 220,
    endX: 360,
    endY: 140,
    startTimeMs: baseTime,
    startPrice: 1.0842,
    endTimeMs: baseTime + 5 * 60_000,
    endPrice: 1.0868,
    color: '#00e676',
    width: 3,
    lineStyle: 'dashed',
  };
  const hline: ChartDrawingObject = {
    id: 'DRW-HLINE-1',
    type: 'horizontal-line',
    startX: 80,
    startY: 190,
    endX: 200,
    endY: 190,
    startTimeMs: baseTime + 60_000,
    startPrice: 1.0855,
    endPrice: 1.0855,
    color: '#ff8800',
    width: 2,
    lineStyle: 'solid',
  };

  savePersistedDrawings('usr_alpha', 'EUR/USD (OTC)', [trendline, hline], store);
  savePersistedDrawings('usr_alpha', 'GBP/JPY', [{ ...hline, id: 'DRW-JPY-1', startPrice: 199.4 }], store);
  savePersistedDrawings('usr_beta', 'EUR/USD (OTC)', [{ ...hline, id: 'DRW-BETA-1', startPrice: 1.09 }], store);

  // Reloading restores exact drawings for user+symbol without cross-bleeding
  const loadedAlphaEur = loadPersistedDrawings('usr_alpha', 'EUR/USD (OTC)', store);
  assert.equal(loadedAlphaEur.length, 2);
  assert.equal(loadedAlphaEur[0].id, 'DRW-TREND-1');
  assert.equal(loadedAlphaEur[0].startPrice, 1.0842);
  assert.equal(loadedAlphaEur[0].lineStyle, 'dashed');
  assert.equal(loadedAlphaEur[1].id, 'DRW-HLINE-1');

  const loadedBetaEur = loadPersistedDrawings('usr_beta', 'EUR/USD (OTC)', store);
  assert.equal(loadedBetaEur.length, 1);
  assert.equal(loadedBetaEur[0].id, 'DRW-BETA-1');

  // Re-projecting persisted UTC world coordinates across a timeframe change (1m -> 5m) preserves exact prices & positions
  const fiveMinMapper: WorldCoordMapper = {
    barTimesSec: [
      Math.floor((baseTime - 5 * 60_000) / 1000),
      Math.floor(baseTime / 1000),
      Math.floor((baseTime + 5 * 60_000) / 1000),
    ],
    tfSec: 300,
    logicalToX: (logical) => 100 + logical * 80,
    xToLogical: (x) => (x - 100) / 80,
    priceToY: (p) => 400 - (p - 1.08) * 10000,
    yToPrice: (y) => 1.08 + (400 - y) / 10000,
  };
  const projected = projectDrawingToScreen(loadedAlphaEur[0], fiveMinMapper);
  assert.equal(Math.round(projected.startX), 180);
  assert.equal(Math.round(projected.endX), 260);
  assert.equal(Math.round(projected.startY), 358);
  assert.equal(Math.round(projected.endY), 332);

  // Clear All removes only active symbol for that user
  clearPersistedDrawings('usr_alpha', 'EUR/USD (OTC)', store);
  assert.equal(loadPersistedDrawings('usr_alpha', 'EUR/USD (OTC)', store).length, 0);
  assert.equal(loadPersistedDrawings('usr_alpha', 'GBP/JPY', store).length, 1);

  // Corrupted / NaN / invalid payloads are safely ignored/sanitized without throwing
  const corruptKey = buildChartDrawingsStorageKey('usr_alpha', 'EUR/USD (OTC)');
  store.setItem(corruptKey, '{not valid json');
  assert.deepEqual(loadPersistedDrawings('usr_alpha', 'EUR/USD (OTC)', store), []);

  const mixed = sanitizeDrawingList([
    null,
    { id: 'BAD-TOOL', type: 'unknown-tool', startX: 10, startY: 20 },
    { id: 'BAD-NAN', type: 'trendline', startX: NaN, startY: NaN, endX: Infinity, endY: 10, startPrice: NaN },
    { id: 'GOOD-RAY', type: 'ray', startTimeMs: baseTime, startPrice: 1.085, endTimeMs: baseTime + 60_000, endPrice: 1.086, color: '#ffffff', width: 2 },
  ]);
  assert.equal(mixed.length, 1);
  assert.equal(mixed[0].id, 'GOOD-RAY');
  assert.deepEqual(parsePersistedDrawingsPayload('{"version":1,"drawings":[{"id":"X"}]}'), []);

  // Show/hide preference round-trips cleanly
  savePersistedShowDrawings('usr_alpha', false, store);
  assert.equal(loadPersistedShowDrawings('usr_alpha', store), false);
});
