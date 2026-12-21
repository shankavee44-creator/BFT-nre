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
});

test('shouldShowTabDivider hides dividers touching the active tab and trailing end', () => {
  assert.equal(shouldShowTabDivider(0, 1, 6), false);
  assert.equal(shouldShowTabDivider(1, 1, 6), false);
  assert.equal(shouldShowTabDivider(2, 1, 6), true);
  assert.equal(shouldShowTabDivider(5, 1, 6), false);
});

test('shouldShowLeadingAddDivider hides only when first tab is active or list is empty', () => {
  assert.equal(shouldShowLeadingAddDivider(1, 6), true);
  assert.equal(shouldShowLeadingAddDivider(0, 6), false);
  assert.equal(shouldShowLeadingAddDivider(-1, 0), false);
});

test('resolveSyntheticBadgeCode maps Deriv volatility indices to compact cyan badges', () => {
  assert.equal(resolveSyntheticBadgeCode('R_100'), 'R_1');
  assert.equal(resolveSyntheticBadgeCode('R_25'), 'R_2');
  assert.equal(resolveSyntheticBadgeCode('GBP/JPY'), null);
});
