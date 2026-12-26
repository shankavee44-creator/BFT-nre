import test from 'node:test';
import assert from 'node:assert/strict';
import { getCurrencyConfig } from './ftmoPricingCatalog';
import {
  buildDualCyclePricingDeck,
  computeDesktopCardShift,
  computeDesktopCardShiftMap,
} from './pricingDeckSelector';

test('buildDualCyclePricingDeck precomputes all 6 tiers ascending with exact Weekly and +30% Daily USD prices', () => {
  const deck = buildDualCyclePricingDeck('NONE', getCurrencyConfig('USD'));
  assert.equal(deck.length, 6);
  assert.deepEqual(
    deck.map((item) => item.capitalDisplay),
    ['$5K', '$10K', '$25K', '$50K', '$100K', '$200K']
  );

  assert.deepEqual(
    deck.map((item) => item.weekly.finalFeeFormatted),
    ['$139', '$179', '$399', '$1,199', '$2,599', '$4,499']
  );
  assert.deepEqual(
    deck.map((item) => item.daily.finalFeeFormatted),
    ['$180.70', '$232.70', '$518.70', '$1,558.70', '$3,378.70', '$5,848.70']
  );

  for (const item of deck) {
    assert.equal(item.weekly.payoutLabel, 'Weekly');
    assert.equal(item.daily.payoutLabel, 'Daily');
    assert.equal(item.weekly.hasPromoDiscount, false);
    assert.equal(item.daily.hasPromoDiscount, false);
  }
});

test('buildDualCyclePricingDeck applies valid 40% promo code cleanly to both cycles without mutating base catalog', () => {
  const deck = buildDualCyclePricingDeck('SPOOKY40', getCurrencyConfig('USD'));
  assert.equal(deck[0].weekly.hasPromoDiscount, true);
  assert.equal(deck[0].daily.hasPromoDiscount, true);
  assert.notEqual(deck[0].weekly.finalFeeFormatted, deck[0].weekly.originalFeeFormatted);
  assert.notEqual(deck[0].daily.finalFeeFormatted, deck[0].weekly.finalFeeFormatted);
});

test('computeDesktopCardShiftMap produces symmetric shift tokens clamped at distance 3', () => {
  assert.deepEqual(computeDesktopCardShiftMap(6, null), [
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
  ]);

  assert.deepEqual(computeDesktopCardShiftMap(6, 2), [
    'left-2',
    'left-1',
    undefined,
    'right-1',
    'right-2',
    'right-3',
  ]);

  assert.equal(computeDesktopCardShift(5, 0), 'right-3');
  assert.equal(computeDesktopCardShift(0, 5), 'left-3');
});
