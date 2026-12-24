import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeHouseEdgeSpreadBuffer,
  evaluateHouseEdgeTradeSettlement,
} from './tradeSettlementMath';
import { evaluateLockedTradeSettlement } from './tradingViewOrderLineEngine';
import {
  computeAuthoritativeSettledBalance,
  resolveActiveTradingAccount,
} from './supabaseRealtimeSync';
import { resolveOptimisticTradeResult } from './supabaseTradeSync';
import { settleTradeAtomic } from './neonUnifiedOperations';
import { LedgerBusinessError } from './neonLedgerOperations';
import { computeSynchronizedTickAtTime } from './priceFeedEngine';
import { findAssetBySymbol } from './storage';
import {
  formatFullDateHHMM,
  formatShortDateHHMM,
  formatTimeHHMM,
  formatTradeRowDisplay,
} from './tradeRowFormatter';
import { formatQuotexDateAndTime } from './quotexWithdrawalPortal';
import { normalizeCryptoDepositStatus } from '../config/directDeposit';
import type { TradingAccount, UserProfile } from '../types';

test('shared price feed tick is strictly identical across users at any timestamp', () => {
  const eurUsd = findAssetBySymbol('EUR/USD (OTC)');
  const btcUsd = findAssetBySymbol('BTC/USD');
  const ts = Date.UTC(2026, 11, 24, 14, 15, 30);

  // Two independent callers at the same server timestamp see identical shared ticks
  const priceUserA = computeSynchronizedTickAtTime(eurUsd, ts);
  const priceUserB = computeSynchronizedTickAtTime(eurUsd, ts);
  assert.deepEqual(priceUserA, priceUserB);

  const btcUserA = computeSynchronizedTickAtTime(btcUsd, ts);
  const btcUserB = computeSynchronizedTickAtTime(btcUsd, ts);
  assert.deepEqual(btcUserA, btcUserB);
});

test('house-edge settlement rejects early expiry, favors house on tie/spread, rejects client win spoof, and preserves full funded win payout', () => {
  const expiry = 1_766_585_660_000;
  const entry = 1.085;
  const spread = computeHouseEdgeSpreadBuffer(entry, 5);
  assert.ok(spread > 0.00005 && spread < 0.0002);

  // 1. Early expiry blocked
  const early = evaluateHouseEdgeTradeSettlement({
    stake: 500,
    payoutRate: 0.92,
    direction: 'CALL',
    entryPrice: entry,
    closePrice: 1.087,
    pipDecimals: 5,
    expiresAtMs: expiry,
    nowMs: expiry - 5000,
    enforceExpiry: true,
  });
  assert.equal(early.canSettle, false);
  assert.equal(early.locked, true);

  // 2. Exact tie resolves as lost (house-favored, no draw refund)
  const exactTie = evaluateHouseEdgeTradeSettlement({
    stake: 500,
    payoutRate: 0.92,
    direction: 'CALL',
    entryPrice: entry,
    closePrice: entry,
    pipDecimals: 5,
    expiresAtMs: expiry,
    nowMs: expiry + 500,
    enforceExpiry: true,
  });
  assert.equal(exactTie.outcome, 'lost');
  assert.equal(exactTie.credit, 0);
  assert.equal(exactTie.pnl, -500);

  // 3. Micro-tick inside execution spread/slippage deadband + spoofed client statusOverride="win" still resolves lost
  const spreadLoss = evaluateHouseEdgeTradeSettlement({
    stake: 500,
    payoutRate: 0.92,
    direction: 'CALL',
    entryPrice: entry,
    closePrice: entry + spread * 0.5,
    pipDecimals: 5,
    statusOverride: 'win',
    expiresAtMs: expiry,
    nowMs: expiry + 500,
    enforceExpiry: true,
  });
  assert.equal(spreadLoss.outcome, 'lost');
  assert.equal(spreadLoss.credit, 0);
  assert.equal(spreadLoss.pnl, -500);

  // 4. Genuine directional win beyond spread buffer credits full stake + profit ($24,500 -> $25,460)
  const cleanWin = evaluateHouseEdgeTradeSettlement({
    stake: 500,
    payoutRate: 0.92,
    direction: 'CALL',
    entryPrice: entry,
    closePrice: 1.0865,
    pipDecimals: 5,
    expiresAtMs: expiry,
    nowMs: expiry + 500,
    enforceExpiry: true,
  });
  assert.equal(cleanWin.outcome, 'won');
  assert.equal(cleanWin.profit, 460);
  assert.equal(cleanWin.credit, 960);
  assert.equal(24500 + cleanWin.credit, 25460);
});

test('all client settlement evaluators agree on house-edge tie/spread loss and win math', () => {
  const expiry = 1_766_585_660_000;
  const orderTie = evaluateLockedTradeSettlement(
    { direction: 'CALL', strikePrice: 1.085, investment: 100, payoutPercentage: 92, endTime: expiry },
    1.085,
    1000,
    expiry + 100,
    5
  );
  assert.equal(orderTie.outcome, 'lost');
  assert.equal(orderTie.creditedAmount, 0);

  const authTie = computeAuthoritativeSettledBalance({
    tradeId: 'TRD-TIE-1',
    currentAccountBalance: 24500,
    stake: 500,
    payoutPercentage: 92,
    direction: 'PUT',
    strikePrice: 1.085,
    closePrice: 1.085,
    pipDecimals: 5,
  });
  assert.equal(authTie.status, 'lost');
  assert.equal(authTie.finalBalance, 24500);

  const optTie = resolveOptimisticTradeResult(
    {
      id: 'TRD-OPT-1',
      accountId: 'BFT-FUNDED-25K',
      asset: 'EUR/USD',
      direction: 'CALL',
      strikePrice: 1.085,
      investment: 500,
      payoutPercentage: 92,
      potentialPayout: 960,
      startTime: expiry - 60_000,
      endTime: expiry,
      durationSeconds: 60,
      status: 'active',
    },
    1.085
  );
  assert.equal(optTie.status, 'lost');
  assert.equal(optTie.pnl, -500);
});

test('settleTradeAtomic with applyHouseEdge + enforceExpiry blocks early close, rejects spoofed tie/win, and credits clean funded win', async () => {
  let taBalance = 24500;
  let tradeStatus = 'open';
  let settledAt: string | null = null;
  const openedAt = new Date(Date.now() - 15_000).toISOString(); // opened 15s ago with 60s expiry -> not expired yet
  let durationSeconds = 60;

  const mockRunTx = async <T>(fn: (q: (text: string, params?: any[]) => Promise<any[]>) => Promise<T>): Promise<T> => {
    const q = async (text: string, params: any[] = []) => {
      if (text.includes('FROM users') && text.includes('SELECT')) {
        return [{ id: '550e8400-e29b-41d4-a716-446655440000', email: 'funded@example.com' }];
      }
      if (text.includes('FROM trades') && text.includes('FOR UPDATE')) {
        return [
          {
            id: '77777777-3333-4444-8555-666666666666',
            legacy_trade_id: 'TRD-HE-500',
            user_id: '550e8400-e29b-41d4-a716-446655440000',
            account_id: '88888888-3333-4444-8555-666666666666',
            asset_symbol: 'EUR/USD',
            direction: 'CALL',
            stake_amount: '500.00',
            locked_stake: '500.00',
            payout_rate: '0.92',
            entry_price: '1.08500',
            opened_at: openedAt,
            duration_seconds: durationSeconds,
            status: tradeStatus,
            settled_at: settledAt,
          },
        ];
      }
      if (text.includes('FROM trading_accounts')) {
        return [
          {
            id: '88888888-3333-4444-8555-666666666666',
            user_id: '550e8400-e29b-41d4-a716-446655440000',
            account_type: 'live_funded',
            legacy_account_id: 'BFT-FUNDED-25K',
            initial_balance: '25000.00',
            balance: taBalance.toFixed(2),
            status: 'active',
          },
        ];
      }
      if (text.includes('UPDATE trades') && text.includes('settled_at IS NULL')) {
        tradeStatus = String(params[0]);
        settledAt = new Date().toISOString();
        return [
          {
            id: '77777777-3333-4444-8555-666666666666',
            legacy_trade_id: 'TRD-HE-500',
            asset_symbol: 'EUR/USD',
            entry_price: '1.08500',
            exit_price: params[1],
            status: tradeStatus,
            settled_at: settledAt,
          },
        ];
      }
      if (text.includes('UPDATE trading_accounts') && text.includes('balance + $1')) {
        taBalance += Number(params[0] || 0);
        return [
          {
            id: '88888888-3333-4444-8555-666666666666',
            account_type: 'live_funded',
            legacy_account_id: 'BFT-FUNDED-25K',
            initial_balance: '25000.00',
            balance: taBalance.toFixed(2),
            status: 'active',
          },
        ];
      }
      if (text.includes('SUM(ABS(profit_loss))')) return [{ loss_today: '0' }];
      return [];
    };
    return fn(q);
  };

  // Early settlement before expiration throws TRADE_NOT_EXPIRED
  await assert.rejects(
    () =>
      settleTradeAtomic(mockRunTx as any, {
        userProfile: { id: 'usr_funded', email: 'funded@example.com' },
        tradeId: 'TRD-HE-500',
        closePrice: 1.0865,
        applyHouseEdge: true,
        enforceExpiry: true,
      }),
    (err: any) => err instanceof LedgerBusinessError && err.code === 'TRADE_NOT_EXPIRED'
  );

  // Now simulate trade has expired -> spoofed tie with statusOverride="win" settles as LOST
  durationSeconds = 5;
  const tieLoss = await settleTradeAtomic(mockRunTx as any, {
    userProfile: { id: 'usr_funded', email: 'funded@example.com' },
    tradeId: 'TRD-HE-500',
    closePrice: 1.085,
    statusOverride: 'win',
    applyHouseEdge: true,
    enforceExpiry: true,
  });
  assert.equal((tieLoss.trade as any).status, 'lost');
  assert.equal(tieLoss.accountBalance, 24500);

  // Reset trade open & test genuine win -> credits full $960 ($24,500 -> $25,460)
  tradeStatus = 'open';
  settledAt = null;
  const genuineWin = await settleTradeAtomic(mockRunTx as any, {
    userProfile: { id: 'usr_funded', email: 'funded@example.com' },
    tradeId: 'TRD-HE-500',
    closePrice: 1.0865,
    applyHouseEdge: true,
    enforceExpiry: true,
  });
  assert.equal((genuineWin.trade as any).status, 'won');
  assert.equal(genuineWin.accountBalance, 25460);
});

test('cross-device formatting uses deterministic HH:MM without seconds and account resolver prioritizes Funded -> Self Capital -> Demo', () => {
  const ts = Date.UTC(2026, 11, 24, 9, 7, 45);
  assert.equal(formatTimeHHMM(ts), '09:07');
  assert.equal(formatShortDateHHMM(ts), '24 DEC 09:07');
  assert.equal(formatFullDateHHMM(ts), 'Dec 24, 2026 09:07');

  const qDate = formatQuotexDateAndTime(ts);
  assert.equal(qDate.timeFormatted, '09:07');
  assert.equal(qDate.combined, '24/12/2026 09:07');

  const formattedRow = formatTradeRowDisplay({
    id: 'trd_hhmm',
    accountId: 'BFT-FUNDED-25K',
    asset: 'EUR/USD',
    direction: 'CALL',
    strikePrice: 1.085,
    investment: 100,
    payoutPercentage: 92,
    potentialPayout: 192,
    startTime: ts - 60_000,
    endTime: ts,
    durationSeconds: 60,
    status: 'won',
  });
  assert.equal(formattedRow.timestampLabel, '24 DEC 09:07');

  assert.equal(normalizeCryptoDepositStatus('waiting'), 'pending');
  assert.equal(normalizeCryptoDepositStatus('confirming'), 'pending');
  assert.equal(normalizeCryptoDepositStatus('success'), 'completed');
  assert.equal(normalizeCryptoDepositStatus('finished'), 'completed');
  assert.equal(normalizeCryptoDepositStatus('refunded'), 'failed');

  const demoAcc: TradingAccount = {
    id: 'BFT-DEMO-001',
    loginId: 'BFT-DEMO-001',
    passwordHash: 'test',
    tier: 'demo',
    accountType: 'demo',
    tierName: 'Demo Account',
    size: 10000,
    initialBalance: 10000,
    currentBalance: 10000,
    equity: 10000,
    startingDayEquity: 10000,
    dailyLossLimitPercent: 100,
    maxOverallLossPercent: 100,
    profitTargetPercent: 0,
    phase: 'demo',
    status: 'active',
    tradingDaysCompleted: 0,
    tradesCount: 0,
    winRate: 0,
    createdDate: '2026-12-24',
    lastActiveDate: '2026-12-24',
  };
  const selfAcc: TradingAccount = {
    ...demoAcc,
    id: 'BFT-PERS-LIVE',
    loginId: 'BFT-PERS-LIVE',
    tier: 'personal_live',
    accountType: 'personal_live',
    tierName: 'Live Account',
    phase: 'funded',
    currentBalance: 300,
    initialBalance: 300,
    equity: 300,
  };
  const fundedAcc: TradingAccount = {
    ...demoAcc,
    id: 'BFT-FUNDED-25K',
    loginId: 'BFT-FUNDED-25K',
    tier: 'instant',
    accountType: 'funded',
    tierName: 'Funded Account',
    phase: 'funded',
    size: 5000,
    initialBalance: 5000,
    currentBalance: 5000,
    equity: 5000,
  };
  const user: UserProfile = {
    id: 'usr_1',
    email: 'trader@example.com',
    fullName: 'Trader',
    country: 'United States',
    kycStatus: 'verified',
    isLoggedIn: true,
    fundedBalance: 5000,
    selfBalance: 300,
    demoBalance: 10000,
  };

  // Fresh device without local activeAccountId resolvesFunded -> Self -> Demo consistently
  const resolved = resolveActiveTradingAccount([demoAcc, selfAcc, fundedAcc], '', user);
  assert.equal(resolved?.id, 'BFT-FUNDED-25K');
  assert.equal(resolved?.currentBalance, 5000);
});
