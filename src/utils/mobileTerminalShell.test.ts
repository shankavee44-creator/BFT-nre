import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatFundedRulesCue,
  formatMobileAccountLabel,
  formatMobileAccountShortType,
  formatMobileDurationDisplay,
  shouldMobileDockSkipRender,
  sortMobileEligibleAccounts,
  type MobileDockComparableProps,
} from './mobileTerminalShell';

test('formatMobileAccountLabel preserves Demo Account and never exposes BFT-XXXXX IDs', () => {
  assert.equal(
    formatMobileAccountLabel({ id: 'BFT-DEMO-001', tier: 'demo', phase: 'demo' }),
    'Demo Account'
  );
  assert.equal(
    formatMobileAccountLabel({ id: 'BFT-LIVE-777', tier: 'personal', phase: 'personal_live' }),
    'Live Account'
  );
  assert.equal(
    formatMobileAccountLabel({ id: 'BFT-99210', tier: 'instant', phase: 'funded', status: 'active' }),
    'Funded Account'
  );
  assert.equal(
    formatMobileAccountLabel(
      { id: 'BFT-55412', tier: '10k', phase: 'challenge', status: 'active' },
      { allowDirectLiveLabel: true }
    ),
    'Direct Live Funded'
  );
  const label = formatMobileAccountLabel({ id: 'BFT-12345', status: 'active' });
  assert.equal(label.includes('BFT-'), false);
});

test('formatMobileAccountShortType returns clean 1-word labels without raw account IDs', () => {
  assert.equal(formatMobileAccountShortType({ id: 'BFT-DEMO-001', tier: 'demo' }), 'Demo');
  assert.equal(formatMobileAccountShortType({ id: 'BFT-PERS-100', tier: 'personal_live' }), 'Live');
  assert.equal(formatMobileAccountShortType({ id: 'BFT-88421', tier: 'instant', phase: 'funded' }), 'Funded');
});

test('sortMobileEligibleAccounts strictly excludes breached accounts and ranks Funded -> Live -> Demo', () => {
  const accounts = [
    { id: 'BFT-DEMO-001', tier: 'demo', phase: 'demo', status: 'active' },
    { id: 'BFT-BREACHED-1', tier: 'instant', phase: 'funded', status: 'breached', is_breached: true },
    { id: 'BFT-LIVE-001', tier: 'personal_live', phase: 'personal_live', status: 'active' },
    { id: 'BFT-FUNDED-2', tier: 'instant', phase: 'funded', status: 'active' },
    { id: 'BFT-FUNDED-1', tier: 'instant', phase: 'funded', status: 'active' },
    { id: 'BFT-DISABLED-1', tier: '10k', phase: 'funded', status: 'disabled', is_active: false },
  ] as any[];

  const sorted = sortMobileEligibleAccounts(accounts, 'BFT-FUNDED-1');
  assert.deepEqual(
    sorted.map((a) => a.id),
    ['BFT-FUNDED-1', 'BFT-FUNDED-2', 'BFT-LIVE-001', 'BFT-DEMO-001']
  );
});

test('formatFundedRulesCue returns concise funded reminder only when restricted', () => {
  assert.equal(formatFundedRulesCue(false), null);
  assert.equal(formatFundedRulesCue(undefined), null);
  const cue = formatFundedRulesCue(true);
  assert.ok(cue && cue.includes('30s') && cue.includes('2%'));
});

test('formatMobileDurationDisplay formats short and hour-scale durations cleanly', () => {
  assert.equal(formatMobileDurationDisplay(30), '00:30 min');
  assert.equal(formatMobileDurationDisplay(60), '01:00 min');
  assert.equal(formatMobileDurationDisplay(120), '02:00 min');
  assert.equal(formatMobileDurationDisplay(300), '05:00 min');
  assert.equal(formatMobileDurationDisplay(3600), '01:00:00');
});

test('shouldMobileDockSkipRender ignores idle timer ticks and quantizes active countdown ticks to 1s', () => {
  const base: MobileDockComparableProps = {
    assetSymbol: 'EUR/USD',
    assetPayout: 89,
    effectiveInvestment: 50,
    duration: 60,
    expiryMode: 'timer',
    clockExpiryMs: null,
    clockExpiryLabel: '--:--',
    activeClockIntervalSeconds: null,
    investment: 50,
    investmentMode: 'usd',
    pendingOrderEnabled: false,
    pendingTriggerPrice: '',
    isSoftBreached: false,
    isHardBreached: false,
    riskBarricaded: false,
    isFundedRestricted: false,
    tradeError: null,
    tradeSuccess: null,
    activeTradesCount: 0,
    latestActiveTradeId: null,
    nowMs: 1_700_000_000_100,
    closedTradesCount: 4,
    dailyDrawdownPercent: 0,
    isTradesDrawerOpen: false,
    activeTradesTab: 'trades',
  };

  // Idle: even 5 seconds later, dock does not re-render
  assert.equal(
    shouldMobileDockSkipRender(base, { ...base, nowMs: base.nowMs! + 5000 }),
    true
  );

  // Changing investment or funded restriction triggers re-render
  assert.equal(shouldMobileDockSkipRender(base, { ...base, investment: 100 }), false);
  assert.equal(shouldMobileDockSkipRender(base, { ...base, isFundedRestricted: true }), false);

  // Active trade: sub-second ticks within same second skip re-render
  const activeBase: MobileDockComparableProps = {
    ...base,
    activeTradesCount: 1,
    latestActiveTradeId: 'trd-1',
    nowMs: 1_700_000_000_200,
  };
  assert.equal(
    shouldMobileDockSkipRender(activeBase, { ...activeBase, nowMs: 1_700_000_000_850 }),
    true
  );
  // Crossing a 1-second boundary triggers re-render to update countdown
  assert.equal(
    shouldMobileDockSkipRender(activeBase, { ...activeBase, nowMs: 1_700_000_001_050 }),
    false
  );
});
