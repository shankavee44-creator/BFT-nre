import test from 'node:test';
import assert from 'node:assert/strict';
import { AssetInfo } from '../types';
import {
  buildMarketCategoryTabs,
  filterMarketAssets,
  formatMarketShortName,
  formatMarketTickerLabel,
} from './assetModalHelpers';

const SAMPLE_ASSETS: AssetInfo[] = [
  {
    symbol: 'R_100',
    name: 'Volatility 100 Index',
    category: 'Stocks & Indices',
    payout: 94,
    basePrice: 1124.55,
    pipDecimals: 2,
    volatility: 0.4,
    flag: '📈',
  },
  {
    symbol: 'EUR/USD',
    name: 'Euro / US Dollar',
    category: 'Forex OTC',
    payout: 92,
    basePrice: 1.0842,
    pipDecimals: 5,
    volatility: 0.0002,
    flag: '🇪🇺',
  },
  {
    symbol: 'BTC/USD',
    name: 'Bitcoin / US Dollar',
    category: 'Crypto OTC',
    payout: 91,
    basePrice: 94200.5,
    pipDecimals: 2,
    volatility: 12.5,
    flag: '₿',
  },
  {
    symbol: 'XAU/USD',
    name: 'Gold / US Dollar (OTC)',
    category: 'Commodities OTC',
    payout: 89,
    basePrice: 2650.25,
    pipDecimals: 2,
    volatility: 0.5,
    flag: '🥇',
  },
];

test('buildMarketCategoryTabs computes accurate counts across categories and watchlist', () => {
  const tabs = buildMarketCategoryTabs(SAMPLE_ASSETS, 2);
  assert.deepEqual(
    tabs.map((t) => [t.id, t.count]),
    [
      ['All', 4],
      ['Favorites', 2],
      ['Forex', 1],
      ['Crypto', 1],
      ['Stocks', 1],
      ['Commodities', 1],
    ]
  );
});

test('filterMarketAssets filters by category, watchlist, and search query across symbol/name/TV symbol', () => {
  assert.equal(filterMarketAssets(SAMPLE_ASSETS, '', 'All', []).length, 4);
  assert.deepEqual(
    filterMarketAssets(SAMPLE_ASSETS, '', 'Favorites', ['R_100', 'BTC/USD']).map((a) => a.symbol),
    ['R_100', 'BTC/USD']
  );
  assert.deepEqual(
    filterMarketAssets(SAMPLE_ASSETS, '', 'Forex', []).map((a) => a.symbol),
    ['EUR/USD']
  );
  assert.deepEqual(
    filterMarketAssets(SAMPLE_ASSETS, 'gold', 'All', []).map((a) => a.symbol),
    ['XAU/USD']
  );
  assert.deepEqual(
    filterMarketAssets(SAMPLE_ASSETS, 'btcusd', 'Forex', []).map((a) => a.symbol),
    ['BTC/USD']
  );
});

test('formatMarketTickerLabel and formatMarketShortName produce clean compact labels', () => {
  assert.equal(formatMarketTickerLabel('R_100'), 'R_100');
  assert.equal(formatMarketTickerLabel('EUR/USD'), 'EUR/USD (OTC)');
  assert.equal(formatMarketShortName({ symbol: 'R_100', name: 'Volatility 100 Index' }), 'Volatility 100 Index');
  assert.equal(formatMarketShortName({ symbol: 'XAU/USD', name: 'Gold / US Dollar (OTC)' }), 'Gold / US Dollar');
});
