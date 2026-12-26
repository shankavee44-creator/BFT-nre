import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeAuthoritativeNeonAccounts,
  mergeAuthoritativeNeonTrades,
  applyAuthoritativeAccountPatch,
  computeAffiliateCommission,
  hasAccountsBalanceChanged,
} from './balanceSync';
import type { BinaryTrade, TradingAccount } from '../types';

function makeAccount(overrides: Partial<TradingAccount> = {}): TradingAccount {
  return {
    id: 'BFT-DEMO-001',
    loginId: 'BFT-DEMO-001',
    tier: 'demo',
    tierName: 'Demo Account',
    size: 10000,
    initialBalance: 10000,
    currentBalance: 10000,
    equity: 10000,
    startingDayEquity: 10000,
    status: 'active',
    phase: 'demo',
    tradesCount: 0,
    winRate: 0,
    dailyLossLimitPercent: 0,
    maxOverallLossPercent: 100,
    profitTargetPercent: 0,
    minTradingDaysRequired: 0,
    tradingDaysCompleted: 0,
    createdAt: '2026-01-01',
    ...overrides,
  } as TradingAccount;
}

test('mergeAuthoritativeNeonAccounts updates changed balances immediately from Neon', () => {
  const local = [
    makeAccount({ id: 'BFT-DEMO-ABC', currentBalance: 10000, equity: 10000 }),
    makeAccount({
      id: 'BFT-LIVE-ABC',
      tier: 'personal',
      tierName: 'Live Account',
      phase: 'personal',
      currentBalance: 250,
      equity: 250,
    }),
  ];
  const server = [
    makeAccount({ id: 'BFT-DEMO-ABC', currentBalance: 9850, equity: 9850 }),
    makeAccount({
      id: 'BFT-LIVE-ABC',
      tier: 'personal',
      tierName: 'Live Account',
      phase: 'personal',
      currentBalance: 500,
      equity: 500,
    }),
  ];

  const merged = mergeAuthoritativeNeonAccounts(local, server);
  assert.notEqual(merged, local);
  assert.equal(merged.find((a) => a.id === 'BFT-DEMO-ABC')?.currentBalance, 9850);
  assert.equal(merged.find((a) => a.id === 'BFT-LIVE-ABC')?.currentBalance, 500);
});

test('mergeAuthoritativeNeonAccounts preserves referential equality when nothing changed (zero chart flicker)', () => {
  const local = [
    makeAccount({ id: 'BFT-DEMO-ABC', currentBalance: 9950, equity: 9950, tradesCount: 1 }),
  ];
  const server = [
    makeAccount({ id: 'BFT-DEMO-ABC', currentBalance: 9950, equity: 9950, tradesCount: 1 }),
  ];

  const merged = mergeAuthoritativeNeonAccounts(local, server);
  assert.equal(merged, local);
  assert.equal(hasAccountsBalanceChanged(local, merged), false);
});

test('mergeAuthoritativeNeonAccounts protects in-flight local mutation unless forceAuthoritative is true', () => {
  const local = [makeAccount({ id: 'BFT-DEMO-ABC', currentBalance: 9950, equity: 9950 })];
  const serverStale = [makeAccount({ id: 'BFT-DEMO-ABC', currentBalance: 10000, equity: 10000 })];

  const protectedResult = mergeAuthoritativeNeonAccounts(local, serverStale, {
    protectedAccountIds: new Set(['BFT-DEMO-ABC']),
  });
  assert.equal(protectedResult.find((a) => a.id === 'BFT-DEMO-ABC')?.currentBalance, 9950);

  const forcedResult = mergeAuthoritativeNeonAccounts(local, serverStale, {
    protectedAccountIds: new Set(['BFT-DEMO-ABC']),
    forceAuthoritative: true,
  });
  assert.equal(forcedResult.find((a) => a.id === 'BFT-DEMO-ABC')?.currentBalance, 10000);
});

test('mergeAuthoritativeNeonAccounts preserves hard-breached status from either server or local', () => {
  const local = [
    makeAccount({
      id: 'BFT-99001',
      tier: 'instant',
      phase: 'funded',
      status: 'breached',
      breachReason: 'under_30s_trade',
      currentBalance: 9500,
    }),
  ];
  const server = [
    makeAccount({
      id: 'BFT-99001',
      tier: 'instant',
      phase: 'funded',
      status: 'active',
      currentBalance: 9500,
    }),
  ];

  const merged = mergeAuthoritativeNeonAccounts(local, server);
  assert.equal(merged[0].status, 'breached');
  assert.equal(merged[0].breachReason, 'under_30s_trade');

  // Authoritative server archived / is_active=false funded account preserves breach flags when trustServerStatus=true
  const serverArchived = [
    makeAccount({
      id: 'BFT-ARCHIVED-1',
      tier: 'instant',
      phase: 'funded',
      status: 'archived' as any,
      is_active: false as any,
      breached_at: '2026-12-25T09:00:00Z' as any,
      currentBalance: 9885.5,
    }),
  ];
  const mergedArchived = mergeAuthoritativeNeonAccounts([], serverArchived, {
    trustServerStatus: true,
    replaceWithServerList: true,
  });
  assert.equal(mergedArchived[0].status, 'archived');
  assert.equal((mergedArchived[0] as any).is_active, false);
});

test('applyAuthoritativeAccountPatch applies immediate trade/deposit balance patch cleanly', () => {
  const local = [makeAccount({ id: 'BFT-DEMO-ABC', currentBalance: 10000, equity: 10000 })];
  const next = applyAuthoritativeAccountPatch(local, {
    accountId: 'BFT-DEMO-ABC',
    accountBalance: 10046,
  });
  assert.equal(next[0].currentBalance, 10046);
  assert.equal(next[0].equity, 10046);
});

test('computeAffiliateCommission strictly enforces 10% / 5% / 8% rules', () => {
  assert.equal(computeAffiliateCommission('funded_purchase', 200), 20);
  assert.equal(computeAffiliateCommission('self_capital_turnover', 100), 5);
  assert.equal(computeAffiliateCommission('funded_withdrawal', 500), 40);
  assert.equal(computeAffiliateCommission('funded_purchase', 0), 0);
  assert.equal(computeAffiliateCommission('funded_withdrawal', -10), 0);
});

test('mergeAuthoritativeNeonAccounts removes deleted funded accounts when replaceWithServerList is true', () => {
  const local = [
    makeAccount({ id: 'BFT-DEMO-1', currentBalance: 10000 }),
    makeAccount({ id: 'BFT-FUNDED-DELETED', tier: 'instant', phase: 'funded', currentBalance: 5000 }),
  ];
  const server = [makeAccount({ id: 'BFT-DEMO-1', currentBalance: 9800, tradesCount: 0 })];

  const replaced = mergeAuthoritativeNeonAccounts(local, server, {
    trustServerStatus: true,
    replaceWithServerList: true,
  });
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0].id, 'BFT-DEMO-1');
  assert.equal(replaced[0].currentBalance, 9800);
});

test('mergeAuthoritativeNeonTrades normalizes netPnl, keeps running local trades, and lets Neon settled edits win', () => {
  const nowMs = Date.now();
  const local: BinaryTrade[] = [
    {
      id: 't_running',
      accountId: 'BFT-LIVE-1',
      asset: 'EUR/USD',
      direction: 'CALL',
      investment: 50,
      payoutPercentage: 92,
      pnl: 0,
      durationSeconds: 60,
      startTime: nowMs - 5000,
      endTime: nowMs + 55000,
      status: 'active',
    } as BinaryTrade,
    {
      id: 't_old',
      accountId: 'BFT-LIVE-1',
      asset: 'EUR/USD',
      direction: 'CALL',
      investment: 50,
      payoutPercentage: 92,
      pnl: 46,
      durationSeconds: 60,
      startTime: nowMs - 120000,
      endTime: nowMs - 60000,
      status: 'won',
    } as BinaryTrade,
  ];
  const server = [
    {
      id: 't_old',
      accountId: 'BFT-LIVE-1',
      asset: 'EUR/USD',
      direction: 'CALL',
      investment: 50,
      payoutPercentage: 92,
      netPnl: -50,
      durationSeconds: 60,
      startTime: nowMs - 120000,
      endTime: nowMs - 60000,
      status: 'lost',
    },
  ];

  const merged = mergeAuthoritativeNeonTrades(local, server, nowMs);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((t) => t.id === 't_running')?.status, 'active');
  const edited = merged.find((t) => t.id === 't_old');
  assert.equal(edited?.status, 'lost');
  assert.equal(edited?.pnl, -50);

  // Referential equality when unchanged
  const mergedAgain = mergeAuthoritativeNeonTrades(merged, server, nowMs);
  assert.equal(mergedAgain, merged);
});

test('mergeAuthoritativeNeonTrades parses ISO expires_at and normalizes win/draw/UP/DOWN server rows', () => {
  const nowMs = Date.UTC(2026, 11, 25, 10, 0, 0);
  const exactClockSlotIso = new Date(nowMs + 120_000).toISOString();
  const merged = mergeAuthoritativeNeonTrades(
    [],
    [
      {
        id: 't_clock',
        account_id: 'BFT-FUNDED-25K',
        asset_symbol: 'EUR/USD',
        direction: 'UP',
        stake_amount: 500,
        payout_percentage: 92,
        duration_seconds: 120,
        opened_at: new Date(nowMs - 5000).toISOString(),
        expires_at: exactClockSlotIso,
        status: 'open',
      },
      {
        id: 't_draw',
        account_id: 'BFT-LIVE-1',
        asset_symbol: 'GBP/USD',
        direction: 'DOWN',
        stake_amount: 100,
        payout_percentage: 92,
        profit_loss: 0,
        credited_amount: 100,
        duration_seconds: 60,
        opened_at: new Date(nowMs - 120_000).toISOString(),
        closed_at: new Date(nowMs - 60_000).toISOString(),
        status: 'draw',
      },
      {
        id: 't_win_alias',
        account_id: 'BFT-DEMO-01',
        asset_symbol: 'BTC/USD',
        direction: 'BUY',
        stake_amount: 200,
        payout_percentage: 90,
        profit_loss: 180,
        credited_amount: 380,
        exit_price: 96500,
        duration_seconds: 60,
        opened_at: new Date(nowMs - 180_000).toISOString(),
        closed_at: new Date(nowMs - 120_000).toISOString(),
        status: 'WIN',
      },
    ],
    nowMs
  );

  const clockTrade = merged.find((t) => t.id === 't_clock');
  assert.equal(clockTrade?.status, 'active');
  assert.equal(clockTrade?.direction, 'CALL');
  assert.equal(clockTrade?.expiresAt, Date.parse(exactClockSlotIso));
  assert.equal(clockTrade?.endTime, Date.parse(exactClockSlotIso));

  const drawTrade = merged.find((t) => t.id === 't_draw');
  assert.equal(drawTrade?.status, 'tie');
  assert.equal(drawTrade?.direction, 'PUT');
  assert.equal(drawTrade?.creditedAmount, 100);

  const winTrade = merged.find((t) => t.id === 't_win_alias');
  assert.equal(winTrade?.status, 'won');
  assert.equal(winTrade?.direction, 'CALL');
  assert.equal(winTrade?.pnl, 180);
  assert.equal(winTrade?.creditedAmount, 380);
  assert.equal(winTrade?.closePrice, 96500);
});

