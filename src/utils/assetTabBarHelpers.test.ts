import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatAssetTabDisplayLabel,
  shouldShowTabDivider,
  shouldShowLeadingAddDivider,
  resolveSyntheticBadgeCode,
} from './assetTabBarHelpers';

test('formatAssetTabDisplayLabel strips redundant (OTC) suffix cleanly', () => {
  assert.equal(formatAssetTabDisplayLabel('GBP/JPY (OTC)'), 'GBP/JPY');
  assert.equal(formatAssetTabDisplayLabel('USD/CHF (otc)'), 'USD/CHF');
  assert.equal(formatAssetTabDisplayLabel('AUD/CAD'), 'AUD/CAD');
  assert.equal(formatAssetTabDisplayLabel('R_100'), 'R_100');
  assert.equal(formatAssetTabDisplayLabel('R_25'), 'R_25');
  assert.equal(formatAssetTabDisplayLabel('  BTC/USD (OTC)  '), 'BTC/USD');
  assert.equal(formatAssetTabDisplayLabel(''), '');
});

test('shouldShowTabDivider hides dividers touching the active tab and trailing end', () => {
  // Tabs: [0: R_100, 1: R_25 (active), 2: R_10, 3: GBP/JPY, 4: USD/CHF, 5: AUD/CAD]
  const total = 6;
  const activeIndex = 1;

  // Between 0 (R_100) and 1 (R_25 active) -> hidden
  assert.equal(shouldShowTabDivider(0, activeIndex, total), false);
  // Between 1 (R_25 active) and 2 (R_10) -> hidden
  assert.equal(shouldShowTabDivider(1, activeIndex, total), false);
  // Between 2 (R_10) and 3 (GBP/JPY) -> shown
  assert.equal(shouldShowTabDivider(2, activeIndex, total), true);
  // Between 3 (GBP/JPY) and 4 (USD/CHF) -> shown
  assert.equal(shouldShowTabDivider(3, activeIndex, total), true);
  // Between 4 (USD/CHF) and 5 (AUD/CAD) -> shown
  assert.equal(shouldShowTabDivider(4, activeIndex, total), true);
  // After last tab -> hidden
  assert.equal(shouldShowTabDivider(5, activeIndex, total), false);
});

test('shouldShowLeadingAddDivider hides only when first tab is active or list is empty', () => {
  assert.equal(shouldShowLeadingAddDivider(1, 6), true);
  assert.equal(shouldShowLeadingAddDivider(0, 6), false);
  assert.equal(shouldShowLeadingAddDivider(-1, 0), false);
});

test('resolveSyntheticBadgeCode maps Deriv volatility indices to compact cyan badges', () => {
  assert.equal(resolveSyntheticBadgeCode('R_100'), 'R_1');
  assert.equal(resolveSyntheticBadgeCode('R_25'), 'R_2');
  assert.equal(resolveSyntheticBadgeCode('R_10'), 'R_1');
  assert.equal(resolveSyntheticBadgeCode('R_50'), 'R_5');
  assert.equal(resolveSyntheticBadgeCode('R_75'), 'R_7');
  assert.equal(resolveSyntheticBadgeCode('GBP/JPY'), null);
});
