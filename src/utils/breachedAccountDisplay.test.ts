import test from 'node:test';
import assert from 'node:assert/strict';
import type { TradingAccount } from '../types';
import {
  extractBreachedFundedAccounts,
  formatBreachReasonDetails,
  formatBreachTimestamp,
} from './breachedAccountDisplay';

function makeAccount(overrides: Partial<TradingAccount> & Record<string, any> = {}): TradingAccount {
  return {
    id: 'BFT-INST-10K-1',
    loginId: 'BFT-10K-001',
    passwordHash: '',
    tier: 'instant',
    tierName: '$10K Direct Live',
    size: 10000,
    initialBalance: 10000,
    currentBalance: 8740,
    startingDayEquity: 10000,
    equity: 8740,
    dailyLossLimitPercent: 5,
    maxOverallLossPercent: 12,
    status: 'breached',
    phase: 'funded',
    tradingDaysCompleted: 1,
    tradesCount: 4,
    winRate: 25,
    createdDate: '2026-12-20T10:00:00Z',
    lastActiveDate: '2026-12-25T15:30:00Z',
    ...overrides,
  };
}

test('maps Max Open Position Violated to clear human-readable open exposure explanation', () => {
  const details = formatBreachReasonDetails(
    makeAccount({
      status: 'breached',
      breachReason: 'Max Open Position Violated',
    })
  );
  assert.equal(details.violationTitle, 'Max Open Position Limit Exceeded');
  assert.match(details.violationExplanation, /open trade exposure|open position limit/i);
  assert.equal(details.statusBadge, 'HARD BREACH');
  assert.equal(details.rawReason, 'Max Open Position Violated');
});

test('maps Daily Drawdown, Max Drawdown, < 30s duration, Martingale, and Hedging clearly', () => {
  const daily = formatBreachReasonDetails(
    makeAccount({
      status: 'soft_breached',
      breachReason: 'Daily drawdown limit breached (5.40% >= 5%).',
    })
  );
  assert.equal(daily.violationTitle, 'Daily Drawdown Limit Exceeded');
  assert.equal(daily.statusBadge, 'SOFT BREACH');
  assert.equal(daily.isSoftBreach, true);

  const overall = formatBreachReasonDetails(
    makeAccount({
      status: 'hard_breached',
      breachReason: 'Overall drawdown limit breached (12.60% >= 12%).',
    })
  );
  assert.equal(overall.violationTitle, 'Max Overall Drawdown Exceeded');
  assert.equal(overall.statusBadge, 'HARD BREACH');
  assert.match(overall.violationExplanation, /12%/);

  const sub30 = formatBreachReasonDetails(
    makeAccount({
      status: 'breached',
      breachReason: 'Minimum trade duration < 30s violated on EUR/USD',
    })
  );
  assert.equal(sub30.violationTitle, 'Minimum Trade Duration (< 30s) Violated');
  assert.match(sub30.violationExplanation, /30-second minimum duration/i);

  const martingale = formatBreachReasonDetails(
    makeAccount({
      status: 'breached',
      breachReason: 'Martingale Prohibited: Stake doubled after loss',
    })
  );
  assert.equal(martingale.violationTitle, 'Martingale Strategy Prohibited');
  assert.match(martingale.violationExplanation, /Martingale/i);

  const hedging = formatBreachReasonDetails(
    makeAccount({
      status: 'breached',
      breachReason: 'Hedging Prohibited: opposing CALL and PUT on BTC/USD',
    })
  );
  assert.equal(hedging.violationTitle, 'Hedging Rule Violated');
  assert.match(hedging.violationExplanation, /opposing CALL and PUT/i);
});

test('provides clean fallback explanation when raw breach reason is missing or generic', () => {
  const missing = formatBreachReasonDetails(
    makeAccount({
      status: 'breached',
      breachReason: undefined,
    })
  );
  assert.equal(missing.violationTitle, 'Funded Account Breached');
  assert.equal(missing.rawReason, null);
  assert.equal(missing.statusBadge, 'BREACHED');
  assert.match(missing.violationExplanation, /risk limits|Trading Rules/i);

  const generic = formatBreachReasonDetails(
    makeAccount({
      status: 'hard_breached',
      breachReason: 'HARD_BREACH',
    })
  );
  assert.equal(generic.violationTitle, 'Funded Account Breached');
  assert.equal(generic.rawReason, null);
  assert.equal(generic.statusBadge, 'HARD BREACH');
});

test('formats timestamps cleanly in UTC and falls back safely', () => {
  const iso = formatBreachTimestamp('2026-12-26T14:32:00Z');
  assert.equal(iso.formatted, 'Dec 26, 2026 · 14:32 UTC');
  assert.ok(typeof iso.ms === 'number' && iso.ms > 0);

  const invalid = formatBreachTimestamp(null);
  assert.equal(invalid.ms, null);
  assert.equal(invalid.formatted, 'Recorded on breach');
});

test('extractBreachedFundedAccounts returns only breached funded accounts sorted newest first', () => {
  const accounts: TradingAccount[] = [
    makeAccount({
      id: 'BFT-DEMO-001',
      tier: 'demo',
      phase: 'demo',
      status: 'active',
      size: 10000,
    }),
    makeAccount({
      id: 'BFT-PERS-001',
      tier: 'personal',
      phase: 'personal_live',
      status: 'active',
      size: 500,
    }),
    makeAccount({
      id: 'BFT-INST-25K-ACTIVE',
      size: 25000,
      initialBalance: 25000,
      currentBalance: 25400,
      status: 'active',
      phase: 'funded',
    }),
    makeAccount({
      id: 'BFT-INST-5K-OLD',
      size: 5000,
      initialBalance: 5000,
      currentBalance: 4320,
      status: 'breached',
      breachReason: 'Overall drawdown limit breached (13.60% >= 12%).',
      breached_at: '2026-12-20T09:15:00Z',
    }),
    makeAccount({
      id: 'BFT-INST-10K-NEW',
      size: 10000,
      initialBalance: 10000,
      currentBalance: 9650,
      status: 'hard_breached',
      breachReason: 'Max Open Position Violated',
      breachedAt: '2026-12-26T12:05:00Z',
    }),
    // Duplicate ID should be deduplicated
    makeAccount({
      id: 'BFT-INST-10K-NEW',
      size: 10000,
      status: 'hard_breached',
      breachReason: 'Max Open Position Violated',
      breachedAt: '2026-12-26T12:05:00Z',
    }),
  ];

  const list = extractBreachedFundedAccounts(accounts);
  assert.equal(list.length, 2);
  assert.equal(list[0].id, 'BFT-INST-10K-NEW');
  assert.equal(list[0].accountLabel, '$10,000 Live Funded');
  assert.equal(list[0].violationTitle, 'Max Open Position Limit Exceeded');
  assert.equal(list[0].statusBadge, 'HARD BREACH');
  assert.equal(list[0].breachedAtFormatted, 'Dec 26, 2026 · 12:05 UTC');

  assert.equal(list[1].id, 'BFT-INST-5K-OLD');
  assert.equal(list[1].accountLabel, '$5,000 Live Funded');
  assert.equal(list[1].violationTitle, 'Max Overall Drawdown Exceeded');
});
