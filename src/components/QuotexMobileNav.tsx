import React from 'react';
import {
  TrendingUp,
  Briefcase,
  History,
  Gauge,
  Layers,
} from 'lucide-react';
import { soundEngine } from '../utils/soundEffects';
import { MobileTradesTab } from '../utils/quotexMobile';

interface QuotexMobileNavProps {
  activeTab: 'chart' | 'hub';
  activeTradesCount: number;
  isTradesDrawerOpen: boolean;
  activeTradesTab: MobileTradesTab;
  onChangeTab: (tab: 'chart' | 'hub') => void;
  onSelectTradesTab: (tab: MobileTradesTab) => void;
  onNavigateTab?: (tab: string) => void;
  onNavigateToPricing?: () => void;
}

export const QuotexMobileNav: React.FC<QuotexMobileNavProps> = React.memo(
  ({
    activeTab,
    activeTradesCount,
    isTradesDrawerOpen,
    activeTradesTab,
    onChangeTab,
    onSelectTradesTab,
    onNavigateTab,
    onNavigateToPricing,
  }) => {
    const isTradeActive = activeTab === 'chart' && !isTradesDrawerOpen;
    const isPositionsActive = isTradesDrawerOpen && activeTradesTab === 'trades';
    const isHistoryActive = isTradesDrawerOpen && activeTradesTab === 'history';

    return (
      <nav
        data-testid="quotex-mobile-nav"
        aria-label="Mobile Terminal Navigation"
        className="md:hidden h-[56px] shrink-0 z-[80] bg-[#090b0f] border-t border-white/[0.08] px-1 grid grid-cols-5 items-center select-none safe-area-pb max-w-[100vw] overflow-x-hidden w-full mobile-trading-controls"
      >
        {/* 1. Trade */}
        <button
          type="button"
          data-testid="mobile-nav-chart"
          onClick={() => {
            soundEngine.playUiClick();
            onChangeTab('chart');
          }}
          className={`relative flex flex-col items-center justify-center h-full transition-colors duration-150 active:opacity-75 cursor-pointer ${
            isTradeActive ? 'text-[#16e088]' : 'text-[#8B94A3] hover:text-white'
          }`}
        >
          {isTradeActive && (
            <>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-1 top-0 h-8 bg-[radial-gradient(ellipse_75%_65%_at_50%_0%,rgba(22,224,136,0.28)_0%,rgba(22,224,136,0)_78%)]"
              />
              <span
                aria-hidden="true"
                className="absolute top-0 left-1/2 -translate-x-1/2 w-11 h-[2px] rounded-full bg-[#16e088]"
              />
            </>
          )}
          <TrendingUp className="w-[18px] h-[18px] mb-1 stroke-[2]" />
          <span className="text-[10.5px] font-medium tracking-tight leading-none whitespace-nowrap">
            Trade
          </span>
        </button>

        {/* 2. Positions */}
        <button
          type="button"
          data-testid="mobile-nav-positions"
          onClick={() => {
            soundEngine.playUiClick();
            onSelectTradesTab('trades');
          }}
          className={`relative flex flex-col items-center justify-center h-full transition-colors duration-150 active:opacity-75 cursor-pointer ${
            isPositionsActive ? 'text-[#16e088]' : 'text-[#8B94A3] hover:text-white'
          }`}
        >
          {isPositionsActive && (
            <>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-1 top-0 h-8 bg-[radial-gradient(ellipse_75%_65%_at_50%_0%,rgba(22,224,136,0.28)_0%,rgba(22,224,136,0)_78%)]"
              />
              <span
                aria-hidden="true"
                className="absolute top-0 left-1/2 -translate-x-1/2 w-11 h-[2px] rounded-full bg-[#16e088]"
              />
            </>
          )}
          <div className="relative flex items-center justify-center mb-1">
            <Briefcase className="w-[18px] h-[18px] stroke-[1.8]" />
            {activeTradesCount > 0 && (
              <span
                data-testid="mobile-nav-positions-badge"
                className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#16e088] text-[#04140b] text-[8.5px] font-bold flex items-center justify-center leading-none tabular-nums"
              >
                {activeTradesCount}
              </span>
            )}
          </div>
          <span className="text-[10.5px] font-medium tracking-tight leading-none whitespace-nowrap">
            Positions
          </span>
        </button>

        {/* 3. History */}
        <button
          type="button"
          data-testid="mobile-nav-history"
          onClick={() => {
            soundEngine.playUiClick();
            onSelectTradesTab('history');
          }}
          className={`relative flex flex-col items-center justify-center h-full transition-colors duration-150 active:opacity-75 cursor-pointer ${
            isHistoryActive ? 'text-[#16e088]' : 'text-[#8B94A3] hover:text-white'
          }`}
        >
          {isHistoryActive && (
            <>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-1 top-0 h-8 bg-[radial-gradient(ellipse_75%_65%_at_50%_0%,rgba(22,224,136,0.28)_0%,rgba(22,224,136,0)_78%)]"
              />
              <span
                aria-hidden="true"
                className="absolute top-0 left-1/2 -translate-x-1/2 w-11 h-[2px] rounded-full bg-[#16e088]"
              />
            </>
          )}
          <History className="w-[18px] h-[18px] mb-1 stroke-[1.8]" />
          <span className="text-[10.5px] font-medium tracking-tight leading-none whitespace-nowrap">
            History
          </span>
        </button>

        {/* 4. Dashboard */}
        <button
          type="button"
          data-testid="mobile-nav-dashboard"
          onClick={() => {
            soundEngine.playUiClick();
            onNavigateTab?.('dashboard');
          }}
          className="relative flex flex-col items-center justify-center h-full text-[#8B94A3] hover:text-white transition-colors duration-150 active:opacity-75 cursor-pointer"
        >
          <Gauge className="w-[18px] h-[18px] mb-1 stroke-[1.8]" />
          <span className="text-[10.5px] font-medium tracking-tight leading-none whitespace-nowrap">
            Dashboard
          </span>
        </button>

        {/* 5. Funding */}
        <button
          type="button"
          data-testid="mobile-nav-funding-plans"
          onClick={() => {
            soundEngine.playUiClick();
            if (onNavigateToPricing) {
              onNavigateToPricing();
            } else {
              onNavigateTab?.('pricing');
            }
          }}
          className="relative flex flex-col items-center justify-center h-full text-[#8B94A3] hover:text-white transition-colors duration-150 active:opacity-75 cursor-pointer"
        >
          <Layers className="w-[18px] h-[18px] mb-1 stroke-[1.8]" />
          <span className="text-[10.5px] font-medium tracking-tight leading-none whitespace-nowrap">
            Funding
          </span>
        </button>
      </nav>
    );
  }
);

QuotexMobileNav.displayName = 'QuotexMobileNav';
