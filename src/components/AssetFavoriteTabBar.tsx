import React from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { AssetInfo, BinaryTrade } from '../types';
import { AssetFlagIcon } from './CountryFlagIcon';
import {
  formatAssetTabDisplayLabel,
  shouldShowLeadingAddDivider,
  shouldShowTabDivider,
} from '../utils/assetTabBarHelpers';
import { getLivePayoutPercentage } from '../utils/storage';
import { getAssetMarketState } from '../utils/priceFeedEngine';
import { liveMarketFeed } from '../utils/liveMarketFeed';
import { resolveTradingViewSymbol } from '../utils/tradingViewOrderLineEngine';
import {
  computeAssetActiveTradeBadge,
  normalizeTradeAssetKey,
} from '../utils/supabaseTradeSync';
import { safeFiniteNumber, safeFormatFixed } from '../utils/workspaceRecovery';

export interface AssetFavoriteTabBarProps {
  openTabs: AssetInfo[];
  selectedAsset: AssetInfo;
  smoothPrice: number;
  payoutSeed: number;
  activeTrades: BinaryTrade[];
  onOpenAssetModal: () => void;
  onSelectTab: (asset: AssetInfo) => void;
  onCloseTab: (e: React.MouseEvent, symbol: string) => void;
}

export const AssetFavoriteTabBar: React.FC<AssetFavoriteTabBarProps> = React.memo(
  ({
    openTabs,
    selectedAsset,
    smoothPrice,
    payoutSeed,
    activeTrades,
    onOpenAssetModal,
    onSelectTab,
    onCloseTab,
  }) => {
    const safeOpenTabs = Array.isArray(openTabs) ? openTabs.filter(Boolean) : [];
    const safeActiveTrades = Array.isArray(activeTrades) ? activeTrades.filter(Boolean) : [];
    const selectedKey = normalizeTradeAssetKey(selectedAsset?.symbol || '');
    const activeIndex = safeOpenTabs.findIndex(
      (tab) => normalizeTradeAssetKey(tab.symbol) === selectedKey
    );
    const showLeadDivider = shouldShowLeadingAddDivider(activeIndex, safeOpenTabs.length);
    const mobileActiveChipRef = React.useRef<HTMLButtonElement | null>(null);
    const mobileScrollRef = React.useRef<HTMLDivElement | null>(null);

    React.useEffect(() => {
      const scrollActiveIntoView = () => {
        const container = mobileScrollRef.current;
        const el = mobileActiveChipRef.current;
        if (!container || !el || container.clientWidth <= 0) return;
        const elLeft = el.offsetLeft;
        const elRight = elLeft + el.offsetWidth;
        const viewLeft = container.scrollLeft;
        const viewRight = viewLeft + container.clientWidth;
        if (elLeft < viewLeft + 4) {
          container.scrollLeft = Math.max(0, elLeft - 4);
        } else if (elRight > viewRight - 4) {
          container.scrollLeft = elRight - container.clientWidth + 6;
        }
      };
      scrollActiveIntoView();
      const container = mobileScrollRef.current;
      if (!container || typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(() => scrollActiveIntoView());
      ro.observe(container);
      return () => ro.disconnect();
    }, [activeIndex, selectedKey, safeOpenTabs.length]);

    return (
      <>
        {/* MOBILE COMPACT PAIR CHIPS STRIP + SEARCH BUTTON */}
        <div
          data-testid="mobile-asset-ticker-bar"
          role="tablist"
          aria-label="Favorite Assets"
          className="flex md:hidden items-center gap-1.5 px-2.5 h-[40px] bg-[#090b0f] border-b border-white/[0.06] shrink-0 z-25 select-none mobile-trading-controls w-full max-w-full overflow-hidden"
        >
          <div
            ref={mobileScrollRef}
            className="flex-1 flex items-center gap-2 overflow-x-auto no-scrollbar min-w-0"
          >
            {safeOpenTabs.map((tabAsset, index) => {
              const isTabActive = index === activeIndex;
              const livePayout = getLivePayoutPercentage(tabAsset, payoutSeed);
              const tabState = getAssetMarketState(tabAsset.symbol);
              const feedPrice = liveMarketFeed.getLatestPrice(tabAsset.symbol);
              const displayPrice = safeFiniteNumber(
                isTabActive
                  ? smoothPrice
                  : (feedPrice ?? tabState?.lastPrice ?? tabAsset.basePrice),
                safeFiniteNumber(tabAsset.basePrice, 0)
              );
              const tabTv = resolveTradingViewSymbol(tabAsset.symbol, tabAsset.category);
              const cleanTestKey = tabTv.cleanTicker.replace(/[^A-Z0-9]/g, '');
              const baseLabel = formatAssetTabDisplayLabel(tabAsset.symbol);
              const isOtcSymbol = tabAsset.symbol.toUpperCase().includes('OTC');
              const mobileChipLabel = isOtcSymbol ? `${baseLabel} OTC` : baseLabel;
              const activeBadge = computeAssetActiveTradeBadge(
                tabAsset.symbol,
                safeActiveTrades,
                displayPrice
              );

              return (
                <button
                  key={`mob-${tabAsset.symbol}`}
                  ref={isTabActive ? mobileActiveChipRef : undefined}
                  type="button"
                  role="tab"
                  aria-selected={isTabActive}
                  data-testid={`mobile-asset-chip-${cleanTestKey}`}
                  data-active={isTabActive ? 'true' : 'false'}
                  onClick={() => onSelectTab(tabAsset)}
                  className={`relative h-[28px] rounded-full border flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors duration-150 ${
                    isTabActive
                      ? 'px-2.5 bg-[#d4a238]/[0.10] border-[#d4a238]/85 text-white'
                      : 'px-1.5 bg-transparent border-transparent text-[#9ca3af] hover:text-white hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="relative shrink-0 flex items-center">
                    <AssetFlagIcon
                      symbol={tabAsset.symbol}
                      category={tabAsset.category}
                      flagEmoji={tabAsset.flag}
                      size="xs"
                    />
                    {activeBadge.hasActiveTrades && (
                      <span className="absolute -top-0.5 -right-0.5 flex h-1.5 w-1.5">
                        <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-[#16e088] border border-[#090b0f]" />
                      </span>
                    )}
                  </span>

                  <span
                    className={`text-[11.5px] tracking-tight whitespace-nowrap leading-none ${
                      isTabActive ? 'font-bold text-white' : 'font-medium text-[#9ca3af]'
                    }`}
                  >
                    {mobileChipLabel}
                  </span>

                  {isTabActive ? (
                    <>
                      <span className="text-[#d4a238]/80 text-[10px] leading-none" aria-hidden="true">
                        ·
                      </span>
                      <span
                        className={`text-[11.5px] font-mono font-bold tabular-nums leading-none whitespace-nowrap ${
                          activeBadge.hasActiveTrades
                            ? activeBadge.isWinning
                              ? 'text-[#16e088]'
                              : 'text-[#F6465D]'
                            : 'text-[#f2c14e]'
                        }`}
                      >
                        {activeBadge.hasActiveTrades ? activeBadge.formattedPnL : `${livePayout}%`}
                      </span>
                    </>
                  ) : activeBadge.hasActiveTrades ? (
                    <span
                      className={`text-[10.5px] font-mono font-semibold tabular-nums leading-none whitespace-nowrap ${
                        activeBadge.isWinning ? 'text-[#16e088]' : 'text-[#F6465D]'
                      }`}
                    >
                      {activeBadge.formattedPnL}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="mobile-add-asset-search-btn"
            onClick={onOpenAssetModal}
            title="Search & Add Markets"
            aria-label="Search Markets"
            className="w-[28px] h-[28px] rounded-full bg-transparent hover:bg-white/[0.06] text-[#9ca3af] hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors duration-150"
          >
            <Search className="w-[15px] h-[15px] stroke-[2]" />
          </button>
        </div>

        {/* DESKTOP TAB BAR (UNCHANGED) */}
        <div
          data-testid="top-multi-asset-ticker-bar"
          role="tablist"
          aria-label="Favorite Assets"
          className="hidden md:flex items-end overflow-x-auto overflow-y-hidden h-[40px] px-2.5 pt-1 pb-0 bg-[#090b0f] border-b border-white/[0.08] shrink-0 z-25 font-mono text-xs select-none no-scrollbar mobile-trading-controls min-w-0 max-w-full"
        >
          {/* Pinned left "+ Asset" trigger */}
          <div className="sticky left-0 z-20 flex items-center bg-[#090b0f] pr-1 pb-[3px] shrink-0">
            <button
              type="button"
              data-testid="add-asset-ticker-btn"
              onClick={onOpenAssetModal}
              title="Open Asset Selector (+)"
              aria-label="Add Asset"
              className="group/add flex items-center justify-center gap-1.5 h-[30px] px-2.5 rounded-[6px] bg-transparent hover:bg-white/[0.05] border border-transparent hover:border-white/[0.09] text-white/90 hover:text-white cursor-pointer shrink-0 transition-[transform,background-color,border-color,color] duration-[170ms] ease-out hover:-translate-y-[1px] hover:scale-[1.01] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#16d88b]/60"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5] text-[#16d88b] transition-transform duration-150 ease-out group-hover/add:scale-110" />
              <span className="text-[12.5px] font-sans font-medium tracking-[-0.01em] whitespace-nowrap">
                Asset
              </span>
            </button>

            {showLeadDivider && (
              <span
                aria-hidden="true"
                className="w-px h-4 bg-white/[0.09] ml-1 shrink-0"
              />
            )}
          </div>

          {/* Asset favorite tabs */}
          <div className="flex items-end gap-0.5 shrink-0">
            {safeOpenTabs.map((tabAsset, index) => {
              const isTabActive = index === activeIndex;
              const livePayout = getLivePayoutPercentage(tabAsset, payoutSeed);
              const tabState = getAssetMarketState(tabAsset.symbol);
              const feedPrice = liveMarketFeed.getLatestPrice(tabAsset.symbol);
              const displayPrice = safeFiniteNumber(
                isTabActive
                  ? smoothPrice
                  : (feedPrice ?? tabState?.lastPrice ?? tabAsset.basePrice),
                safeFiniteNumber(tabAsset.basePrice, 0)
              );
              const tabTv = resolveTradingViewSymbol(tabAsset.symbol, tabAsset.category);
              const cleanTestKey = tabTv.cleanTicker.replace(/[^A-Z0-9]/g, '');
              const cleanLabel = formatAssetTabDisplayLabel(tabAsset.symbol);
              const activeBadge = computeAssetActiveTradeBadge(
                tabAsset.symbol,
                safeActiveTrades,
                displayPrice
              );
              const isOtcAsset =
                tabAsset.symbol.toUpperCase().includes('OTC') || tabAsset.category === 'forex';
              const showRightDivider = shouldShowTabDivider(index, activeIndex, safeOpenTabs.length);
              const canClose = safeOpenTabs.length > 1 && !activeBadge.hasActiveTrades;

              return (
                <React.Fragment key={tabAsset.symbol}>
                  <div
                    data-testid={`open-asset-tab-${cleanTestKey}`}
                    data-active={isTabActive ? 'true' : 'false'}
                    data-has-active-trade={activeBadge.hasActiveTrades ? 'true' : 'false'}
                    title={`${cleanLabel} • ${isOtcAsset ? 'OTC Market' : tabAsset.category.toUpperCase()} • ${safeFormatFixed(displayPrice, tabAsset.pipDecimals ?? 5, '--')}`}
                    className={`group relative flex items-center shrink-0 transition-[transform,background-color,border-color,color,opacity] duration-[170ms] ease-out ${
                      isTabActive
                        ? 'h-[34px] rounded-t-[7px] rounded-b-none bg-[#161b23] hover:bg-[#191f29] border-t border-x border-white/[0.09] text-white z-10'
                        : activeBadge.hasActiveTrades
                        ? activeBadge.isWinning
                          ? 'mb-[3px] h-[30px] rounded-[6px] bg-[#0ECB81]/[0.06] hover:bg-[#0ECB81]/[0.12] border border-[#0ECB81]/35 hover:border-[#0ECB81]/55 text-white hover:-translate-y-[1px] hover:scale-[1.01] active:scale-[0.985]'
                          : 'mb-[3px] h-[30px] rounded-[6px] bg-[#F6465D]/[0.06] hover:bg-[#F6465D]/[0.12] border border-[#F6465D]/35 hover:border-[#F6465D]/55 text-white hover:-translate-y-[1px] hover:scale-[1.01] active:scale-[0.985]'
                        : 'mb-[3px] h-[30px] rounded-[6px] bg-transparent hover:bg-[#141922] border border-transparent hover:border-white/[0.09] text-[#b7c1d1] hover:text-white hover:-translate-y-[1px] hover:scale-[1.01] active:scale-[0.985]'
                    }`}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isTabActive}
                      onClick={() => onSelectTab(tabAsset)}
                      className={`flex items-center gap-1.5 h-full cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#16d88b]/60 rounded-[6px] ${
                        canClose ? 'pl-2.5 pr-1.5' : 'px-2.5'
                      }`}
                    >
                      <span className="relative shrink-0 flex items-center">
                        <AssetFlagIcon
                          symbol={tabAsset.symbol}
                          category={tabAsset.category}
                          flagEmoji={tabAsset.flag}
                          size="xs"
                        />
                        {activeBadge.hasActiveTrades && (
                          <span
                            className="absolute -top-0.5 -right-0.5 flex h-1.5 w-1.5"
                            title={`${activeBadge.activeCount} Active Trade(s) on ${cleanLabel}`}
                          >
                            <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-[#0ECB81] border border-[#090b0f]" />
                          </span>
                        )}
                      </span>

                      <span
                        className={`font-mono font-semibold text-[12px] tracking-[-0.015em] whitespace-nowrap transition-colors duration-150 ${
                          isTabActive ? 'text-white' : 'text-[#c3cddb] group-hover:text-white'
                        }`}
                      >
                        {cleanLabel}
                      </span>

                      {activeBadge.hasActiveTrades ? (
                        <span
                          data-testid={`asset-tab-active-trade-badge-${cleanTestKey}`}
                          className={`inline-flex items-center gap-1 px-1.5 py-[2px] rounded-[4px] border text-[10px] font-mono font-bold leading-none shrink-0 tabular-nums transition-[background-color,color,opacity] duration-150 ${
                            activeBadge.isWinning
                              ? 'bg-[#0ECB81]/15 border-[#0ECB81]/40 text-[#1fe094]'
                              : 'bg-[#F6465D]/15 border-[#F6465D]/40 text-[#ff6b80]'
                          }`}
                          title={`${activeBadge.activeCount} running trade(s) • Live P/L: ${activeBadge.formattedPnL}`}
                        >
                          <span className="px-0.5 rounded bg-black/40 text-white text-[8.5px] font-bold">
                            {activeBadge.activeCount}
                          </span>
                          <span>{activeBadge.formattedPnL}</span>
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center px-1.5 py-[2.5px] rounded-[4px] text-[11px] font-mono font-semibold leading-none shrink-0 tabular-nums transition-[background-color,color,opacity] duration-150 ease-out ${
                            isTabActive
                              ? 'bg-[#0ECB81]/16 text-[#1ee394]'
                              : 'bg-[#0ECB81]/12 text-[#16c980] group-hover:bg-[#0ECB81]/22 group-hover:text-[#36f2a6]'
                          }`}
                        >
                          {livePayout}%
                        </span>
                      )}
                    </button>

                    {canClose && (
                      <button
                        type="button"
                        aria-label={`Close tab ${cleanLabel}`}
                        onClick={(e) => onCloseTab(e, tabAsset.symbol)}
                        className={`flex items-center justify-center w-5 h-5 mr-1.5 rounded-[4px] text-[#7a8599] hover:text-white hover:bg-white/[0.08] transition-[opacity,color,background-color,transform] duration-150 ease-out active:scale-90 cursor-pointer shrink-0 ${
                          isTabActive
                            ? 'opacity-80 hover:opacity-100'
                            : 'opacity-55 group-hover:opacity-100'
                        }`}
                      >
                        <X className="w-3 h-3 stroke-[2]" />
                      </button>
                    )}

                    {isTabActive && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-[#16d88b]"
                      />
                    )}
                  </div>

                  {showRightDivider && (
                    <span
                      aria-hidden="true"
                      className="w-px h-4 bg-white/[0.08] mb-[10px] mx-0.5 shrink-0"
                    />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      </>
    );
  }
);

