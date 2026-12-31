import test from 'node:test';
import assert from 'node:assert/strict';
import type { TradingAccount } from '../types';
import {
  FUNDED_RULES_POPUP_ITEMS,
  evaluateFundedRulesTransition,
  isFundedRulesPopupAccount,
} from './fundedRulesPopup';

function makeAccount(overrides: Partial<TradingAccount> & Record<string, any> = {}): TradingAccount {
  return {
    id: 'BFT-FUNDED-001',
    tier: 'instant',
    tierName: '$10,000 Direct Live Funded',
    size: 10000,
    initialBalance: 10000,
    currentBalance: 10000,
    equity: 10000,
    startingDayEquity: 10000,
    dailyLossLimitPercent: 5,
    maxOverallLossPercent: 12,
    maxRiskPerTradePercent: 2,
    status: 'active',
    phase: 'funded',
    accountCategory: 'funded',
    createdDate: '2026-12-28',
    tradingDaysCompleted: 0,
    tradesCount: 0,
    winRate: 0,
    ...overrides,
  } as TradingAccount;
}

test('FUNDED_RULES_POPUP_ITEMS contains strictly the 7 required funded rules', () => {
  assert.equal(FUNDED_RULES_POPUP_ITEMS.length, 7);
  const text = FUNDED_RULES_POPUP_ITEMS.map((i) => `${i.label}: ${i.value}`).join(' | ');
  assert.match(text, /30s/);
  assert.match(text, /2% of capital/);
  assert.match(text, /Max open trades per asset: 1/);
  assert.match(text, /Martingale & Hedging: Not allowed/);
  assert.match(text, /12%/);
  assert.match(text, /Gambling & money laundering: Not allowed/);
  assert.match(text, /90% \/ 10%/);
});

test('isFundedRulesPopupAccount returns true strictly for active non-breached Funded accounts', () => {
  assert.equal(isFundedRulesPopupAccount(null), false);
  assert.equal(isFundedRulesPopupAccount(makeAccount()), true);
  assert.equal(
    isFundedRulesPopupAccount(
      makeAccount({ id: 'BFT-DEMO-001', tier: 'demo', phase: 'demo', accountCategory: 'demo' })
    ),
    false
  );
  assert.equal(
    isFundedRulesPopupAccount(
      makeAccount({
        id: 'BFT-LIVE-001',
        tier: 'personal',
        phase: 'personal_live',
        accountCategory: 'personal_live',
      })
    ),
    false
  );
  assert.equal(
    isFundedRulesPopupAccount(makeAccount({ id: 'BFT-FUNDED-BR', status: 'breached' })),
    false
  );
  assert.equal(
    isFundedRulesPopupAccount(
      makeAccount({ id: 'BFT-FUNDED-BR2', status: 'active', is_breached: true } as any)
    ),
    false
  );
});

test('evaluateFundedRulesTransition opens on initial funded load, on every switch to funded, and never on refresh/demo/live', () => {
  const fundedA = makeAccount({ id: 'BFT-FUNDED-A' });
  const fundedB = makeAccount({ id: 'BFT-FUNDED-B' });
  const demo = makeAccount({
    id: 'BFT-DEMO-001',
    tier: 'demo',
    phase: 'demo',
    accountCategory: 'demo',
  });
  const live = makeAccount({
    id: 'BFT-LIVE-001',
    tier: 'personal',
    phase: 'personal_live',
    accountCategory: 'personal_live',
  });

  // Logged out never opens
  const loggedOut = evaluateFundedRulesTransition({
    isAuthenticated: false,
    previousAccountId: null,
    nextAccount: fundedA,
  });
  assert.equal(loggedOut.shouldOpen, false);
  assert.equal(loggedOut.nextObservedAccountId, null);

  // Initial authenticated load on Funded opens
  const initialFunded = evaluateFundedRulesTransition({
    isAuthenticated: true,
    previousAccountId: null,
    nextAccount: fundedA,
  });
  assert.equal(initialFunded.shouldOpen, true);
  assert.equal(initialFunded.nextObservedAccountId, 'BFT-FUNDED-A');

  // Background refresh of same Funded account does NOT re-open
  const sameFundedRefresh = evaluateFundedRulesTransition({
    isAuthenticated: true,
    previousAccountId: 'BFT-FUNDED-A',
    nextAccount: makeAccount({ id: 'BFT-FUNDED-A', currentBalance: 10050 }),
  });
  assert.equal(sameFundedRefresh.shouldOpen, false);

  // Switching to Demo does NOT open
  const toDemo = evaluateFundedRulesTransition({
    isAuthenticated: true,
    previousAccountId: 'BFT-FUNDED-A',
    nextAccount: demo,
  });
  assert.equal(toDemo.shouldOpen, false);
  assert.equal(toDemo.nextObservedAccountId, 'BFT-DEMO-001');

  // Switching back from Demo to same Funded opens AGAIN
  const backToFundedA = evaluateFundedRulesTransition({
    isAuthenticated: true,
    previousAccountId: 'BFT-DEMO-001',
    nextAccount: fundedA,
  });
  assert.equal(backToFundedA.shouldOpen, true);
  assert.equal(backToFundedA.nextObservedAccountId, 'BFT-FUNDED-A');

  // Switching from Funded A to Funded B opens
  const toFundedB = evaluateFundedRulesTransition({
    isAuthenticated: true,
    previousAccountId: 'BFT-FUNDED-A',
    nextAccount: fundedB,
  });
  assert.equal(toFundedB.shouldOpen, true);
  assert.equal(toFundedB.nextObservedAccountId, 'BFT-FUNDED-B');

  // Switching to Personal Live does NOT open
  const toLive = evaluateFundedRulesTransition({
    isAuthenticated: true,
    previousAccountId: 'BFT-FUNDED-B',
    nextAccount: live,
  });
  assert.equal(toLive.shouldOpen, false);
  assert.equal(toLive.nextObservedAccountId, 'BFT-LIVE-001');
});
