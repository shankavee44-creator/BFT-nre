import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateLiveFundedOrderRules,
  isFundedAccountBreachedOrInactive,
} from './neonUnifiedEngine';
import { openTradeAtomic } from './neonUnifiedOperations';
import { isAccountHardBreached, sanitizeAccountForAntiBreach } from './propRules';
import { isBreachedOrTerminatedAccount } from '../components/BreachStatusBadge';
import { LedgerBusinessError } from './neonLedgerOperations';
import {
  filterEligibleActiveAccounts,
  isAccountRecordBreachedOrInactive,
  mergeFundedWithCanonicalRow,
  purgeBreachedAccountsFromCacheList,
  resolveFallbackActiveAccount,
} from './accountBreachFilter';
import { resolveActiveTradingAccount } from './supabaseRealtimeSync';
import type { TradingAccount } from '../types';

function makeFundedAccount(overrides: Partial<TradingAccount> = {}): TradingAccount {
  return {
    id: 'BFT-FUNDED-001',
    ownerId: 'usr-1',
    ownerEmail: 'trader@example.com',
    tier: 'instant',
    tierName: '$10,000 Direct Live Funded',
    size: 10000,
    initialBalance: 10000,
    currentBalance: 10000,
    startingDayEquity: 10000,
    equity: 10000,
    dailyLossLimitPercent: 5,
    maxOverallLossPercent: 12,
    status: 'active',
    phase: 'funded',
    accountCategory: 'funded',
    tradingDaysCompleted: 1,
    tradesCount: 0,
    winRate: 0,
    createdDate: '2026-12-25',
    lastActiveDate: '2026-12-25',
    ...overrides,
  } as TradingAccount;
}

test('isFundedAccountBreachedOrInactive detects status, is_active=false, and breached_at!=null', () => {
  assert.equal(isFundedAccountBreachedOrInactive({ status: 'active' }), false);
  assert.equal(isFundedAccountBreachedOrInactive({ status: 'breached' }), true);
  assert.equal(isFundedAccountBreachedOrInactive({ status: 'hard_breached' }), true);
  assert.equal(isFundedAccountBreachedOrInactive({ status: 'soft_breached' }), true);
  assert.equal(isFundedAccountBreachedOrInactive({ status: 'failed' }), true);
  assert.equal(isFundedAccountBreachedOrInactive({ status: 'disabled' }), true);
  assert.equal(isFundedAccountBreachedOrInactive({ status: 'suspended' }), true);
  assert.equal(isFundedAccountBreachedOrInactive({ status: 'closed' }), true);
  assert.equal(isFundedAccountBreachedOrInactive({ status: 'active', is_active: false }), true);
  assert.equal(
    isFundedAccountBreachedOrInactive({ status: 'active', breached_at: '2026-12-25T10:00:00.000Z' }),
    true
  );
  assert.equal(isFundedAccountBreachedOrInactive({ status: 'active', is_active: true, breached_at: null }), false);
});

test('evaluateLiveFundedOrderRules blocks breached, disabled, is_active=false, and breached_at!=null accounts with ACCOUNT_BREACHED', () => {
  const base = {
    accountStatus: 'active',
    initialBalance: 10000,
    currentBalance: 10000,
    assetSymbol: 'EUR/USD',
    direction: 'CALL' as const,
    stakeAmount: 50,
    durationSeconds: 60,
    openTrades: [],
  };

  assert.equal(evaluateLiveFundedOrderRules(base).allowed, true);

  for (const status of ['breached', 'hard_breached', 'failed', 'disabled']) {
    const res = evaluateLiveFundedOrderRules({ ...base, accountStatus: status });
    assert.equal(res.allowed, false);
    assert.equal(res.code, 'ACCOUNT_BREACHED');
  }

  const inactive = evaluateLiveFundedOrderRules({ ...base, isActive: false });
  assert.equal(inactive.allowed, false);
  assert.equal(inactive.code, 'ACCOUNT_BREACHED');

  const stamped = evaluateLiveFundedOrderRules({ ...base, breachedAt: '2026-12-25T00:00:00Z' });
  assert.equal(stamped.allowed, false);
  assert.equal(stamped.code, 'ACCOUNT_BREACHED');
});

test('isBreachedOrTerminatedAccount and sanitizeAccountForAntiBreach preserve explicit server breaches', () => {
  const healthy = makeFundedAccount();
  assert.equal(isBreachedOrTerminatedAccount(healthy), false);
  assert.equal(isAccountHardBreached(healthy), false);

  const byFlag = makeFundedAccount({ is_active: false });
  assert.equal(isBreachedOrTerminatedAccount(byFlag), true);
  assert.equal(isAccountHardBreached(byFlag), true);

  const byTimestamp = makeFundedAccount({ breached_at: '2026-12-25T02:00:00.000Z' });
  assert.equal(isBreachedOrTerminatedAccount(byTimestamp), true);
  assert.equal(isAccountHardBreached(byTimestamp), true);

  const byFailed = makeFundedAccount({ status: 'failed' });
  assert.equal(isBreachedOrTerminatedAccount(byFailed), true);

  const byDisabled = makeFundedAccount({ status: 'disabled' });
  assert.equal(isBreachedOrTerminatedAccount(byDisabled), true);

  // Even with tradesCount=0 and full balance, explicit breachReason / breached_at must not reset to active
  const explicitZeroTradesBreach = sanitizeAccountForAntiBreach(
    makeFundedAccount({
      status: 'breached',
      tradesCount: 0,
      breachReason: 'Sub-30s rule violation',
      breached_at: '2026-12-25T02:00:00.000Z',
    })
  );
  assert.equal(explicitZeroTradesBreach.status, 'breached');
  assert.equal(isBreachedOrTerminatedAccount(explicitZeroTradesBreach), true);

  // Demo and Self-Capital accounts remain tradable/visible
  const demo = makeFundedAccount({ id: 'BFT-DEMO-001', tier: 'demo', phase: 'demo', accountCategory: 'demo', status: 'active' });
  const self = makeFundedAccount({ id: 'BFT-LIVE-001', tier: 'personal', phase: 'personal_live', accountCategory: 'personal_live', status: 'active' });
  assert.equal(isBreachedOrTerminatedAccount(demo), false);
  assert.equal(isBreachedOrTerminatedAccount(self), false);
});

test('openTradeAtomic rejects breached funded accounts with HTTP 403 ACCOUNT_BREACHED before balance mutation', async () => {
  const executedSql: string[] = [];
  const fakeRunTx = async <T>(fn: (q: (sql: string, params?: any[]) => Promise<any[]>) => Promise<T>) => {
    return fn(async (sql: string) => {
      executedSql.push(sql);
      if (sql.includes('FROM users WHERE')) {
        return [{ id: '11111111-1111-1111-1111-111111111111', email: 'trader@example.com' }];
      }
      if (sql.includes('FROM trades t')) {
        return [];
      }
      if (sql.includes('FROM trading_accounts WHERE')) {
        return [
          {
            id: '22222222-2222-2222-2222-222222222222',
            legacy_account_id: 'BFT-FUNDED-BREACHED',
            user_id: '11111111-1111-1111-1111-111111111111',
            account_type: 'live_funded',
            status: 'breached',
            breach_reason: 'Overall drawdown limit breached.',
            breached_at: '2026-12-25T02:00:00.000Z',
            balance: 8700,
            initial_balance: 10000,
          },
        ];
      }
      if (sql.includes('FROM funded_accounts WHERE')) {
        return [
          {
            id: 'BFT-FUNDED-BREACHED',
            status: 'breached',
            breach_reason: 'Overall drawdown limit breached.',
            breached_at: '2026-12-25T02:00:00.000Z',
          },
        ];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });
  };

  await assert.rejects(
    () =>
      openTradeAtomic(fakeRunTx as any, {
        userProfile: { id: 'usr-1', email: 'trader@example.com' },
        accountId: 'BFT-FUNDED-BREACHED',
        accountTier: 'live_funded',
        asset: 'EUR/USD',
        direction: 'CALL',
        strikePrice: 1.085,
        investment: 50,
        payoutPercentage: 92,
        durationSeconds: 60,
      }),
    (err: any) => {
      assert.ok(err instanceof LedgerBusinessError);
      assert.equal(err.status, 403);
      assert.equal(err.code, 'ACCOUNT_BREACHED');
      return true;
    }
  );

  // Confirm zero balance UPDATE or trade INSERT ever ran
  assert.equal(
    executedSql.some((s) => s.includes('UPDATE trading_accounts') || s.includes('INSERT INTO trades')),
    false
  );
});

test('filterEligibleActiveAccounts excludes ALL case-insensitive breach/inactive states, flags, and timestamps', () => {
  const activeFunded = makeFundedAccount({
    id: 'BFT-FUNDED-OK',
    currentBalance: 49900,
    equity: 49900,
    status: 'active',
  });
  const selfCapital = makeFundedAccount({
    id: 'BFT-LIVE-OK',
    tier: 'personal',
    accountType: 'personal',
    accountCategory: 'personal_live',
    phase: 'personal_live',
    currentBalance: 2307.8,
  });
  const demoAcc = makeFundedAccount({
    id: 'BFT-DEMO-OK',
    tier: 'demo',
    accountType: 'demo',
    accountCategory: 'demo',
    phase: 'demo',
    currentBalance: 10036.5,
  });

  const breachedVariants: any[] = [
    makeFundedAccount({ id: 'B-1', status: 'BREACHED' as any }),
    makeFundedAccount({ id: 'B-2', status: 'Hard_Breached' as any }),
    makeFundedAccount({ id: 'B-3', status: 'SOFT_BREACHED' as any }),
    makeFundedAccount({ id: 'B-4', status: 'Failed' as any }),
    makeFundedAccount({ id: 'B-5', status: 'DISABLED' as any }),
    makeFundedAccount({ id: 'B-6', status: 'Closed' as any }),
    makeFundedAccount({ id: 'B-7', status: 'LIQUIDATED' as any }),
    makeFundedAccount({ id: 'B-8', status: 'Suspended' as any }),
    makeFundedAccount({ id: 'B-9', status: 'ARCHIVED' as any }),
    makeFundedAccount({ id: 'B-10', state: 'liquidated' } as any),
    makeFundedAccount({ id: 'B-11', account_status: 'ARCHIVED' } as any),
    makeFundedAccount({ id: 'B-12', phase: 'failed' as any }),
    makeFundedAccount({ id: 'B-13', is_breached: true } as any),
    makeFundedAccount({ id: 'B-14', isBreached: true } as any),
    makeFundedAccount({ id: 'B-15', is_active: false } as any),
    makeFundedAccount({ id: 'B-16', active: false } as any),
    makeFundedAccount({ id: 'B-17', breached_at: '2026-12-25T10:00:00Z' } as any),
    makeFundedAccount({ id: 'B-18', disabled_at: '2026-12-25T10:00:00Z' } as any),
    makeFundedAccount({ id: 'B-19', closed_at: '2026-12-25T10:00:00Z' } as any),
    // Healthy-looking account row paired with a breached wallet record
    makeFundedAccount({ id: 'B-20', currentBalance: 9885.5, status: 'active' }),
  ];

  const wallets = [
    { account_id: 'B-20', account_status: 'HARD_BREACH', breached_at: '2026-12-25T08:00:00Z' },
  ];

  for (let i = 0; i < breachedVariants.length - 1; i++) {
    assert.equal(
      isAccountRecordBreachedOrInactive(breachedVariants[i]),
      true,
      `Expected variant ${breachedVariants[i].id} to be detected as breached/inactive`
    );
  }

  const eligible = filterEligibleActiveAccounts(
    [...breachedVariants, activeFunded, selfCapital, demoAcc],
    wallets
  );
  assert.deepEqual(
    eligible.map((a) => a.id),
    ['BFT-FUNDED-OK', 'BFT-LIVE-OK', 'BFT-DEMO-OK']
  );

  // Auto-fallback switches away from breached active ID to eligible live_funded -> self_capital -> demo
  assert.equal(
    resolveFallbackActiveAccount([...breachedVariants, activeFunded, selfCapital, demoAcc], 'B-20', wallets)?.id,
    'BFT-FUNDED-OK'
  );
  assert.equal(
    resolveFallbackActiveAccount([...breachedVariants, selfCapital, demoAcc], 'B-20', wallets)?.id,
    'BFT-LIVE-OK'
  );
  assert.equal(
    resolveFallbackActiveAccount([...breachedVariants, demoAcc], 'B-20', wallets)?.id,
    'BFT-DEMO-OK'
  );
  const zeroSelfCapital = { ...selfCapital, currentBalance: 0, balance: 0, equity: 0 };
  assert.equal(
    resolveFallbackActiveAccount([...breachedVariants, zeroSelfCapital, demoAcc], 'B-20', wallets)?.id,
    'BFT-DEMO-OK'
  );

  // Stale cache purge removes breached funded accounts and updates nextActiveId
  const purged = purgeBreachedAccountsFromCacheList(
    [breachedVariants[0], breachedVariants[19], selfCapital, demoAcc],
    'B-20',
    wallets
  );
  assert.equal(purged.didPurgeAccounts, true);
  assert.equal(purged.didSwitchActive, true);
  assert.equal(purged.nextActiveId, 'BFT-LIVE-OK');
  assert.deepEqual(
    purged.eligibleAccounts.map((a) => a.id),
    ['BFT-LIVE-OK', 'BFT-DEMO-OK']
  );
});

test('mergeFundedWithCanonicalRow prevents stale active status from masking breached/inactive rows on either side', () => {
  // Case A: funded_accounts has breached/hard_breached while canonical trading_accounts row still says active
  const mergedA = mergeFundedWithCanonicalRow(
    {
      id: 'BFT-FUND-A',
      status: 'hard_breached',
      breach_reason: 'Max drawdown hit',
      breached_at: '2026-12-25T05:00:00Z',
      balance: 8900,
    },
    {
      id: 'uuid-a',
      status: 'active',
      balance: 8900,
      is_active: true,
    }
  );
  assert.equal(mergedA.status, 'hard_breached');
  assert.equal(mergedA.is_breached, true);
  assert.equal(isAccountRecordBreachedOrInactive(mergedA), true);

  // Case B: canonical trading_accounts is breached/failed/is_active=false while funded_accounts says active
  const mergedB = mergeFundedWithCanonicalRow(
    {
      id: 'BFT-FUND-B',
      status: 'active',
      balance: 9885.5,
      is_active: true,
    },
    {
      id: 'uuid-b',
      status: 'failed',
      is_active: false,
      balance: 9885.5,
      breach_reason: 'Breached',
    }
  );
  assert.equal(mergedB.status, 'failed');
  assert.equal(mergedB.is_breached, true);
  assert.equal(mergedB.is_active, false);
  assert.equal(isAccountRecordBreachedOrInactive(mergedB), true);
});

test('resolveActiveTradingAccount rejects breached accounts even under strictMatch: true and falls back safely otherwise', () => {
  const breached = makeFundedAccount({
    id: 'BFT-FUNDED-BREACHED-99',
    status: 'breached',
    is_breached: true,
    breached_at: '2026-12-25T01:00:00Z',
  });
  const liveOk = makeFundedAccount({
    id: 'BFT-LIVE-OK',
    tier: 'personal',
    accountType: 'personal',
    accountCategory: 'personal_live',
    phase: 'personal_live',
    currentBalance: 2351.4,
  });
  const demoOk = makeFundedAccount({
    id: 'BFT-DEMO-OK',
    tier: 'demo',
    accountType: 'demo',
    accountCategory: 'demo',
    phase: 'demo',
    currentBalance: 10036.5,
  });

  // strictMatch (used when parsing URL ?accountId=...) must reject breached ID rather than opening it
  assert.equal(
    resolveActiveTradingAccount([breached, liveOk, demoOk], 'BFT-FUNDED-BREACHED-99', undefined, {
      strictMatch: true,
    }),
    undefined
  );

  // Without strictMatch, auto-falls back to eligible personal live / active funded / demo
  const resolved = resolveActiveTradingAccount([breached, liveOk, demoOk], 'BFT-FUNDED-BREACHED-99');
  assert.equal(resolved?.id, 'BFT-LIVE-OK');
});

