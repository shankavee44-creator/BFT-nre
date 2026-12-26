import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BFT_ORIGINAL_ACCOUNT_SIZES,
  getUnifiedChallengeCards,
  getBftCardsForTier,
  getCurrencyConfig,
  formatMetricValue,
  formatFtmoCurrencyAmount,
} from './ftmoPricingCatalog';

test('getUnifiedChallengeCards returns exact 6 Direct Live Funded packages and prices', () => {
  assert.deepEqual(BFT_ORIGINAL_ACCOUNT_SIZES, [200000, 100000, 50000, 25000, 10000, 5000]);

  const cards = getUnifiedChallengeCards('NONE', false);
  assert.equal(cards.length, 6);
  assert.deepEqual(
    cards.map((c) => [c.size, c.finalPriceUsd]),
    [
      [200000, 4499],
      [100000, 2599],
      [50000, 1199],
      [25000, 399],
      [10000, 179],
      [5000, 139],
    ]
  );

  for (const card of cards) {
    assert.equal(card.tier, 'funded-challenge');
    assert.equal(card.phase1TargetPercent, 0);
    assert.equal(card.phase2TargetPercent, null);
    assert.equal(card.maxDailyLossPercent, 0);
    assert.equal(card.maxLossPercent, 12);
    assert.equal(card.maxRiskPerTradePercent, 2);
    assert.equal(card.maxCombinedRiskPercent, 2);
    assert.equal(card.maxOpenTradesPerPair, 1);
    assert.equal(card.minTradingDaysLabel, 'None');
    assert.equal(card.rewardsLabel, '90%');
    assert.equal(card.withdrawalCycleLabel, 'Weekly (Every 7 Days)');
  }

  // With +30% Daily Withdrawals Add-on
  const dailyCards = getUnifiedChallengeCards('NONE', true);
  const c5k = dailyCards.find((c) => c.size === 5000)!;
  assert.equal(c5k.baseAfterPromoUsd, 139);
  assert.equal(c5k.dailyAddonFeeUsd, Number((139 * 0.3).toFixed(2)));
  assert.equal(c5k.finalPriceUsd, Number((139 * 1.3).toFixed(2)));
  assert.equal(c5k.dailyWithdrawalAddon, true);
  assert.equal(c5k.payoutCycle, 'daily');
  assert.equal(c5k.payoutLabel, 'Daily');
  assert.match(c5k.withdrawalCycleLabel, /Daily/i);

  // Disabled again -> reverts cleanly to base price & Weekly payout
  const revertedCards = getUnifiedChallengeCards('NONE', false);
  const r5k = revertedCards.find((c) => c.size === 5000)!;
  assert.equal(r5k.dailyAddonFeeUsd, 0);
  assert.equal(r5k.finalPriceUsd, 139);
  assert.equal(r5k.dailyWithdrawalAddon, false);
  assert.equal(r5k.payoutCycle, 'weekly');
  assert.equal(r5k.payoutLabel, 'Weekly');

  // Legacy getBftCardsForTier delegates cleanly to unified model
  const legacyCall = getBftCardsForTier('funded-challenge', 'NONE', false);
  assert.equal(legacyCall.length, 6);
  assert.equal(legacyCall.find((c) => c.size === 50000)?.finalPriceUsd, 1199);
});

test('formatMetricValue toggles between dollar amounts with percentages and percentage-only view', () => {
  const usd = getCurrencyConfig('USD');
  assert.equal(
    formatMetricValue({
      size: 10000,
      percent: 12,
      showNumbers: true,
      accountSymbol: usd.accountSymbol,
      accountMultiplier: usd.accountMultiplier,
    }),
    '$1,200 (12%)'
  );
  assert.equal(
    formatMetricValue({
      size: 10000,
      percent: 12,
      showNumbers: false,
      accountSymbol: usd.accountSymbol,
      accountMultiplier: usd.accountMultiplier,
    }),
    '12%'
  );
  assert.equal(formatFtmoCurrencyAmount(179, usd.feeSymbol), '$179');
});
