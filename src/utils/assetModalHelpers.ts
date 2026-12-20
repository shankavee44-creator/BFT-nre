import { AssetInfo } from '../types';
import { resolveTradingViewSymbol } from './tradingViewOrderLineEngine';

export type ModalCategoryTab =
  | 'All'
  | 'Favorites'
  | 'Forex'
  | 'Crypto'
  | 'Stocks'
  | 'Commodities';

export interface MarketCategoryTabItem {
  id: ModalCategoryTab;
  label: string;
  count: number;
}

export function buildMarketCategoryTabs(
  allAssets: AssetInfo[],
  favoritesCount: number
): MarketCategoryTabItem[] {
  let forex = 0;
  let crypto = 0;
  let stocks = 0;
  let commodities = 0;

  for (const asset of allAssets) {
    if (asset.category.includes('Forex')) forex += 1;
    if (asset.category.includes('Crypto')) crypto += 1;
    if (asset.category.includes('Stocks') || asset.category.includes('Indices')) stocks += 1;
    if (asset.category.includes('Commodities')) commodities += 1;
  }

  return [
    { id: 'All', label: 'All Markets', count: allAssets.length },
    { id: 'Favorites', label: 'Watchlist', count: favoritesCount },
    { id: 'Forex', label: 'Forex', count: forex },
    { id: 'Crypto', label: 'Crypto', count: crypto },
    { id: 'Stocks', label: 'Stocks & Indices', count: stocks },
    { id: 'Commodities', label: 'Commodities', count: commodities },
  ];
}

export function filterMarketAssets(
  allAssets: AssetInfo[],
  searchQuery: string,
  activeCategory: ModalCategoryTab,
  favorites: string[]
): AssetInfo[] {
  const q = searchQuery.trim().toLowerCase();
  const favSet = activeCategory === 'Favorites' && q.length === 0 ? new Set(favorites) : null;

  return allAssets.filter((asset) => {
    if (q.length > 0) {
      const tvInfo = resolveTradingViewSymbol(asset.symbol, asset.category);
      return (
        asset.symbol.toLowerCase().includes(q) ||
        asset.name.toLowerCase().includes(q) ||
        tvInfo.tvSymbol.toLowerCase().includes(q)
      );
    }

    if (activeCategory === 'Favorites') return favSet ? favSet.has(asset.symbol) : false;
    if (activeCategory === 'Forex') return asset.category.includes('Forex');
    if (activeCategory === 'Crypto') return asset.category.includes('Crypto');
    if (activeCategory === 'Stocks') {
      return asset.category.includes('Stocks') || asset.category.includes('Indices');
    }
    if (activeCategory === 'Commodities') return asset.category.includes('Commodities');

    return true;
  });
}

export function formatMarketTickerLabel(symbol: string): string {
  return symbol.includes('R_') ? symbol : `${symbol} (OTC)`;
}

export function formatMarketShortName(asset: Pick<AssetInfo, 'symbol' | 'name'>): string {
  if (asset.symbol.includes('R_')) return asset.name;
  return asset.name.replace(/\s*\(OTC\)\s*$/i, '').trim();
}
