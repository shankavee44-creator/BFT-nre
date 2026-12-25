import React, { useState, useEffect, useMemo, useDeferredValue, useCallback, useRef } from 'react';
import { Search, X, Star, TrendingUp } from 'lucide-react';
import { AssetInfo, BinaryTrade } from '../types';
import {
  getDynamicAssets,
  getLivePayoutPercentage,
  loadFavoritesFromStorage,
  saveFavoritesToStorage,
} from '../utils/storage';
import { getAssetMarketState } from '../utils/priceFeedEngine';
import { soundEngine } from '../utils/soundEffects';
import { resolveTradingViewSymbol } from '../utils/tradingViewOrderLineEngine';
import {
  computeAssetActiveTradeBadge,
  type AssetActiveTradeBadgeInfo,
} from '../utils/supabaseTradeSync';
import {
  buildMarketCategoryTabs,
  filterMarketAssets,
  formatMarketShortName,
  formatMarketTickerLabel,
  type ModalCategoryTab,
} from '../utils/assetModalHelpers';
import { AssetFlagIcon } from './CountryFlagIcon';

interface QuotexAssetModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectAsset: (asset: AssetInfo) => void;
  currentAssetSymbol: string;
  activeTrades?: BinaryTrade[];
}

interface AssetRowItemProps {
  asset: AssetInfo;
  isSelected: boolean;
  isFav: boolean;
  payoutSeed: number;
  activeBadge: AssetActiveTradeBadgeInfo;
  onSelect: (asset: AssetInfo, livePayout: number) => void;
  onToggleFavorite: (e: React.MouseEvent, symbol: string) => void;
}

const ROW_HEIGHT = 44; // px — sleek compact rows so more instruments fit cleanly
const EXIT_ANIMATION_MS = 160;

const AssetRowItem: React.FC<AssetRowItemProps> = React.memo(({
  asset,
  isSelected,
  isFav,
  payoutSeed,
  activeBadge,
  onSelect,
  onToggleFavorite,
}) => {
  const livePayout = getLivePayoutPercentage(asset, payoutSeed);
  const marketState = getAssetMarketState(asset.symbol);
  const displayPrice = marketState?.lastPrice ?? asset.basePrice;
  const tvResolved = useMemo(
    () => resolveTradingViewSymbol(asset.symbol, asset.category),
    [asset.symbol, asset.category]
  );

  const tickerLabel = formatMarketTickerLabel(asset.symbol);
  const shortName = formatMarketShortName(asset);
  const cleanTestId = tvResolved.cleanTicker.replace(/[^A-Z0-9]/g, '');

  return (
    <div
      data-testid={`asset-row-${cleanTestId}`}
      data-has-active-trade={activeBadge.hasActiveTrades ? 'true' : 'false'}
      data-selected={isSelected ? 'true' : 'false'}
      onClick={() => onSelect(asset, livePayout)}
      style={{ height: `${ROW_HEIGHT - 2}px` }}
      className={`group flex items-center justify-between px-2.5 sm:px-3 mb-[2px] rounded-lg border transition-colors duration-150 cursor-pointer ${
        isSelected
          ? 'bg-[#22C55E]/[0.09] border-[#22C55E]/35 text-white'
          : activeBadge.hasActiveTrades
          ? 'bg-[#22C55E]/[0.05] border-[#22C55E]/25 hover:bg-[#22C55E]/[0.09] text-white'
          : 'border-transparent hover:bg-white/[0.04] hover:border-white/[0.08] text-[#9BA3AF]'
      }`}
    >
      <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1 mr-2">
        <button
          type="button"
          aria-label={isFav ? `Remove ${asset.symbol} from watchlist` : `Add ${asset.symbol} to watchlist`}
          onClick={(e) => onToggleFavorite(e, asset.symbol)}
          className="p-1 rounded-md text-[#6B7280] hover:text-[#22C55E] hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
        >
          <Star
            className={`w-3.5 h-3.5 ${
              isFav ? 'fill-[#22C55E] text-[#22C55E]' : ''
            }`}
          />
        </button>

        <div className="relative w-6 h-6 sm:w-7 sm:h-7 rounded-md bg-[#141820] border border-white/[0.08] flex items-center justify-center shrink-0">
          <AssetFlagIcon symbol={asset.symbol} category={asset.category} flagEmoji={asset.flag} size="xs" />
          {activeBadge.hasActiveTrades && (
            <span className="absolute -top-0.5 -right-0.5 flex h-2 w-2">
              <span className="relative inline-flex rounded-full h-2 w-2 bg-[#22C55E] border border-[#0B0D10]" />
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1 flex items-center gap-2">
          <span className="font-semibold text-[#F5F7FA] text-xs sm:text-[13px] whitespace-nowrap truncate">
            {tickerLabel}
          </span>
          <span className="text-[11px] text-[#7D8694] font-mono tabular-nums truncate">
            <span className="hidden sm:inline">{shortName} · </span>
            {displayPrice.toFixed(asset.pipDecimals)}
          </span>
          {activeBadge.hasActiveTrades && (
            <span
              data-testid={`modal-asset-active-trade-badge-${cleanTestId}`}
              className={`hidden xs:inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-mono tabular-nums font-semibold shrink-0 border ${
                activeBadge.isWinning
                  ? 'bg-[#22C55E]/10 text-[#22C55E] border-[#22C55E]/30'
                  : 'bg-[#ff334b]/10 text-[#ff334b] border-[#ff334b]/30'
              }`}
            >
              <span>{activeBadge.activeCount} OPEN</span>
              <span>·</span>
              <span>{activeBadge.formattedPnL}</span>
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        <span className="text-xs font-mono font-semibold tabular-nums text-[#22C55E] min-w-[42px] text-right">
          +{livePayout}%
        </span>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect(asset, livePayout);
          }}
          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
            isSelected
              ? 'bg-[#22C55E] text-[#07080A] border-[#22C55E]'
              : 'bg-[#141820] border-white/10 text-[#E5E7EB] group-hover:bg-[#22C55E] group-hover:text-[#07080A] group-hover:border-[#22C55E]'
          }`}
        >
          {isSelected ? 'Active' : 'Select'}
        </button>
      </div>
    </div>
  );
});

AssetRowItem.displayName = 'AssetRowItem';

export const QuotexAssetModal: React.FC<QuotexAssetModalProps> = React.memo(({
  isOpen,
  onClose,
  onSelectAsset,
  currentAssetSymbol,
  activeTrades = [],
}) => {
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isExiting, setIsExiting] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [activeCategory, setActiveCategory] = useState<ModalCategoryTab>('All');
  const [favorites, setFavorites] = useState<string[]>(() => loadFavoritesFromStorage());
  const [payoutSeed, setPayoutSeed] = useState<number>(() => Math.floor(Date.now() / 2500));

  const listContainerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrollRafRef = useRef<number | null>(null);
  const lastScrollMsRef = useRef<number>(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [containerHeight, setContainerHeight] = useState(440);

  // Manage smooth entrance and exit lifecycle
  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      setIsExiting(false);
      return;
    }

    if (shouldRender) {
      setIsExiting(true);
      const timer = window.setTimeout(() => {
        setShouldRender(false);
        setIsExiting(false);
      }, EXIT_ANIMATION_MS);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen, shouldRender]);

  // Escape key closes modal cleanly
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        soundEngine.playUiClick();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    setFavorites(loadFavoritesFromStorage());
    if (typeof window !== 'undefined') {
      const raf = window.requestAnimationFrame(() => {
        if (window.innerWidth >= 640) {
          searchInputRef.current?.focus();
        } else {
          panelRef.current?.focus();
        }
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    const interval = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastScrollMsRef.current < 450) return;
      setPayoutSeed(Math.floor(Date.now() / 2500));
    }, isMobile ? 4000 : 2500);
    return () => {
      clearInterval(interval);
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (!shouldRender || !listContainerRef.current) return;
    const updateHeight = () => {
      if (listContainerRef.current) {
        setContainerHeight(listContainerRef.current.clientHeight || 440);
      }
    };
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(listContainerRef.current);
    return () => observer.disconnect();
  }, [shouldRender]);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop;
    lastScrollMsRef.current = Date.now();
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      setScrollTop(nextTop);
    });
  }, []);

  useEffect(() => {
    setScrollTop(0);
    if (listContainerRef.current) {
      listContainerRef.current.scrollTop = 0;
    }
  }, [deferredSearch, activeCategory]);

  const toggleFavorite = useCallback((e: React.MouseEvent, symbol: string) => {
    e.stopPropagation();
    soundEngine.playUiClick();
    setFavorites((prev) => {
      const next = prev.includes(symbol)
        ? prev.filter((s) => s !== symbol)
        : [...prev, symbol];
      saveFavoritesToStorage(next);
      return next;
    });
  }, []);

  const handleSelect = useCallback(
    (asset: AssetInfo, livePayout: number) => {
      soundEngine.playUiClick();
      onSelectAsset({ ...asset, payout: livePayout });
      onClose();
    },
    [onSelectAsset, onClose]
  );

  const allAssets = useMemo(() => getDynamicAssets(), []);

  const categoryTabs = useMemo(
    () => buildMarketCategoryTabs(allAssets, favorites.length),
    [allAssets, favorites.length]
  );

  const filteredAssets = useMemo(
    () => filterMarketAssets(allAssets, deferredSearch, activeCategory, favorites),
    [allAssets, deferredSearch, activeCategory, favorites]
  );

  // Virtualized Window Calculation
  const totalListHeight = filteredAssets.length * ROW_HEIGHT;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 2);
  const visibleItemCount = Math.ceil(containerHeight / ROW_HEIGHT) + 5;
  const endIndex = Math.min(filteredAssets.length, startIndex + visibleItemCount);
  const visibleAssets = filteredAssets.slice(startIndex, endIndex);
  const offsetY = startIndex * ROW_HEIGHT;

  if (!shouldRender) return null;

  return (
    <div
      data-testid="native-asset-selector-modal"
      data-state={isExiting ? 'closing' : 'open'}
      role="dialog"
      aria-modal="true"
      aria-labelledby="select-market-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          soundEngine.playUiClick();
          onClose();
        }
      }}
      className={`fixed inset-0 z-50 flex flex-col sm:items-center sm:justify-center p-0 sm:p-4 market-modal-backdrop ${
        isExiting ? 'animate-market-backdrop-out pointer-events-none' : 'animate-market-backdrop-in'
      }`}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`market-modal-panel w-full h-full sm:h-auto sm:max-w-[660px] sm:rounded-xl rounded-none bg-[#0B0D10] sm:border sm:border-white/10 shadow-none sm:shadow-[0_24px_64px_rgba(0,0,0,0.85)] overflow-hidden flex flex-col max-h-full sm:max-h-[82dvh] focus:outline-none ${
          isExiting ? 'animate-market-popup-out' : 'animate-market-popup-in'
        }`}
      >
        {/* Compact Header */}
        <div className="px-3.5 py-2.5 sm:px-4 sm:py-2.5 bg-[#0F1217] border-b border-white/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#161B23] border border-white/10 flex items-center justify-center text-[#22C55E] shrink-0">
              <TrendingUp className="w-3.5 h-3.5" />
            </div>
            <div className="flex items-baseline gap-2 min-w-0">
              <h3
                id="select-market-modal-title"
                className="text-sm font-semibold text-[#F5F7FA] tracking-tight whitespace-nowrap"
              >
                Select Market
              </h3>
              <span className="text-[11px] font-mono tabular-nums text-[#7D8694] truncate">
                · {allAssets.length} markets
              </span>
            </div>
          </div>

          <button
            type="button"
            data-testid="close-asset-modal-btn"
            aria-label="Close Select Market"
            onClick={() => {
              soundEngine.playUiClick();
              onClose();
            }}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#8C96A6] hover:text-white hover:bg-white/[0.06] border border-transparent hover:border-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Slim Search & Category Filter Row */}
        <div className="px-3.5 py-2.5 bg-[#0E1116] border-b border-white/10 space-y-2 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#7D8694] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              data-testid="asset-modal-search-input"
              aria-label="Search markets or tickers"
              placeholder="Search markets (e.g. R_100, EUR/USD, BTC)..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-8 sm:h-9 pl-8 pr-8 bg-[#07090C] border border-white/10 rounded-lg text-xs sm:text-[13px] text-[#F5F7FA] placeholder-[#6B7280] focus:outline-none focus:border-[#22C55E]/60 transition-colors font-mono"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-[#7D8694] hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 overflow-x-auto touch-scroll no-scrollbar">
            {categoryTabs.map((tab) => {
              const isActive = activeCategory === tab.id && searchQuery.trim().length === 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`asset-category-tab-${tab.id}`}
                  onClick={() => {
                    soundEngine.playUiClick();
                    setSearchQuery('');
                    setActiveCategory(tab.id);
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 border ${
                    isActive
                      ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/45 font-semibold'
                      : 'bg-white/[0.025] text-[#9BA3AF] border-white/[0.07] hover:bg-white/[0.06] hover:text-[#F5F7FA]'
                  }`}
                >
                  {tab.id === 'Favorites' && (
                    <Star className={`w-3 h-3 ${isActive ? 'fill-[#22C55E] text-[#22C55E]' : ''}`} />
                  )}
                  <span>{tab.label}</span>
                  <span className="text-[10px] font-mono tabular-nums opacity-75">
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Compact Virtualized Asset List */}
        <div
          ref={listContainerRef}
          onScroll={handleScroll}
          className="px-2 py-1.5 sm:px-2.5 sm:py-2 overflow-y-auto flex-1 touch-scroll custom-scrollbar relative bg-[#0B0D10]"
          style={{ minHeight: '280px' }}
        >
          {filteredAssets.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2.5">
              <p className="text-xs text-[#9BA3AF]">
                {activeCategory === 'Favorites' && searchQuery.trim().length === 0
                  ? 'Your watchlist is empty. Star any market to pin it here.'
                  : 'No matching trading instruments found.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setActiveCategory('All');
                }}
                className="px-3 py-1.5 rounded-md text-[11px] font-semibold bg-white/[0.05] hover:bg-white/[0.09] text-[#F5F7FA] border border-white/10 transition-colors cursor-pointer"
              >
                Show All Markets
              </button>
            </div>
          ) : (
            <div style={{ height: `${totalListHeight}px`, position: 'relative' }}>
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  transform: `translateY(${offsetY}px)`,
                  willChange: 'transform',
                }}
              >
                {visibleAssets.map((asset) => {
                  const marketState = getAssetMarketState(asset.symbol);
                  const rowPrice = marketState?.lastPrice ?? asset.basePrice;
                  const activeBadge = computeAssetActiveTradeBadge(
                    asset.symbol,
                    activeTrades,
                    rowPrice
                  );
                  return (
                    <AssetRowItem
                      key={asset.symbol}
                      asset={asset}
                      isSelected={asset.symbol === currentAssetSymbol}
                      isFav={favorites.includes(asset.symbol)}
                      payoutSeed={payoutSeed}
                      activeBadge={activeBadge}
                      onSelect={handleSelect}
                      onToggleFavorite={toggleFavorite}
                    />
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Slim Bottom Status Bar */}
        <div className="px-4 py-2 bg-[#0F1217] border-t border-white/10 flex items-center justify-between text-[11px] text-[#8C96A6] font-mono tabular-nums shrink-0">
          <span className="truncate">
            24/7 OTC Feeds · {filteredAssets.length} active
          </span>
          <span className="text-[#22C55E] font-medium shrink-0">Zero Slippage</span>
        </div>
      </div>
    </div>
  );
});

QuotexAssetModal.displayName = 'QuotexAssetModal';
