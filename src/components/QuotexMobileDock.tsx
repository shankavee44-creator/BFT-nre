import React from 'react';
import {
  TrendingUp,
  TrendingDown,
  ChevronDown,
  ChevronUp,
  Layers,
  Clock,
  Lock,
  History,
  AlertCircle,
  CheckCircle2,
  X,
} from 'lucide-react';
import { AssetInfo } from '../types';
import { soundEngine } from '../utils/soundEffects';
import { MobileTradesTab } from '../utils/quotexMobile';
import { AssetFlagIcon } from './CountryFlagIcon';
import { MAX_SINGLE_TRADE_INVESTMENT_USD } from '../utils/propRules';

interface QuotexMobileDockProps {
  selectedAsset: AssetInfo;
  currentPrice: number;
  effectiveInvestment: number;
  duration: number;
  investment: number;
  investmentMode: 'usd' | 'percent';
  pendingOrderEnabled: boolean;
  isSoftBreached: boolean;
  isHardBreached: boolean;
  riskBarricaded: boolean;
  isFundedRestricted?: boolean;
  tradeError?: string | null;
  tradeSuccess?: string | null;
  activeTradesCount: number;
  closedTradesCount: number;
  dailyDrawdownPercent: number;
  isTradesDrawerOpen: boolean;
  activeTradesTab?: MobileTradesTab;
  onOpenAssetModal: () => void;
  onTogglePendingTrade: () => void;
  onChangeDuration: (duration: number) => void;
  onOpenTimeSelector?: () => void;
  onChangeInvestment: (investment: number) => void;
  onToggleInvestmentMode: () => void;
  onTriggerTrade: (direction: 'CALL' | 'PUT') => void;
  onToggleTradesDrawer: () => void;
  onSelectTradesTab?: (tab: MobileTradesTab) => void;
  onDismissNotice?: () => void;
}

export function formatSecondsToTimer(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export const QuotexMobileDock: React.FC<QuotexMobileDockProps> = React.memo(({
  selectedAsset,
  effectiveInvestment,
  duration,
  investment,
  investmentMode,
  pendingOrderEnabled,
  isSoftBreached,
  isHardBreached,
  riskBarricaded,
  isFundedRestricted = false,
  tradeError = null,
  tradeSuccess = null,
  activeTradesCount,
  closedTradesCount,
  dailyDrawdownPercent,
  isTradesDrawerOpen,
  activeTradesTab = 'trades',
  onOpenAssetModal,
  onTogglePendingTrade,
  onChangeDuration,
  onOpenTimeSelector,
  onChangeInvestment,
  onToggleInvestmentMode,
  onTriggerTrade,
  onToggleTradesDrawer,
  onSelectTradesTab,
  onDismissNotice,
}) => {
  const potentialProfit = (effectiveInvestment * selectedAsset.payout) / 100;
  const totalPayout = effectiveInvestment + potentialProfit;

  return (
    <div
      data-testid="quotex-mobile-dock"
      className="md:hidden fixed bottom-[48px] left-0 right-0 z-40 bg-[#0B0D10] border-t border-white/[0.08] px-2 py-1 shrink-0 font-mono select-none w-full max-w-[100vw] overflow-x-clip mobile-trading-controls shadow-[0_-8px_24px_rgba(0,0,0,0.9)] space-y-1"
    >
      {/* Mobile Rule / Trade Notification Banner */}
      {(tradeError || tradeSuccess) && (
        <div
          data-testid="mobile-trade-notification"
          className={`px-2 py-1 rounded-md border text-[9.5px] flex items-center justify-between gap-1.5 font-sans leading-tight ${
            tradeError
              ? 'bg-rose-950/95 border-rose-500/60 text-rose-200'
              : 'bg-emerald-950/95 border-[#00e676]/60 text-emerald-200'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {tradeError ? (
              <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#00e676] shrink-0" />
            )}
            <span className="break-words">{tradeError || tradeSuccess}</span>
          </div>
          {onDismissNotice && (
            <button
              type="button"
              aria-label="Dismiss Notification"
              onClick={onDismissNotice}
              className="p-0.5 text-slate-300 hover:text-white shrink-0 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}
      {/* 1. Compact Asset Selector, Inline Payout Pill & Pending Switch */}
      <div className="flex items-center justify-between gap-1.5">
        <button
          type="button"
          data-testid="mobile-dock-asset-btn"
          onClick={() => {
            soundEngine.playUiClick();
            onOpenAssetModal();
          }}
          className="flex items-center gap-1 text-left py-0.5 px-2 rounded-md bg-[#11141A] border border-white/[0.08] active:bg-[#171B23] text-white cursor-pointer min-w-0 shrink bft-touch-scale"
        >
          <AssetFlagIcon symbol={selectedAsset.symbol} category={selectedAsset.category} flagEmoji={selectedAsset.flag} size="xs" />
          <span className="font-black text-[11px] tracking-tight truncate">{selectedAsset.symbol}</span>
          <span className="text-[10px] font-black text-[#22C55E] ml-0.5 shrink-0 tabular-nums">
            {selectedAsset.payout}%
          </span>
          <ChevronDown className="w-3 h-3 text-[#9BA3AF] shrink-0" />
        </button>

        {/* Inline Compact Payout Display */}
        <div
          data-testid="mobile-payout-display"
          className="flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#11141A] border border-white/[0.08] text-[9.5px] font-mono tabular-nums shrink-0"
        >
          <span className="text-[#9BA3AF] font-bold hidden xs:inline">Payout</span>
          <span className="font-black text-white text-[10.5px]">${totalPayout.toFixed(2)}</span>
          <span className="text-[9px] font-black text-[#22C55E]">
            (+${potentialProfit.toFixed(2)})
          </span>
        </div>

        <button
          type="button"
          data-testid="mobile-dock-pending-trade"
          onClick={() => {
            soundEngine.playUiClick();
            onTogglePendingTrade();
          }}
          className="flex items-center gap-1 py-0.5 px-1.5 rounded-md bg-[#11141A] border border-white/[0.08] active:bg-[#171B23] text-[9px] font-bold text-[#9BA3AF] cursor-pointer shrink-0 bft-touch-scale"
        >
          <span className="text-[#F5F7FA] font-bold text-[8.5px]">PENDING</span>
          <div
            className={`w-5 h-2.5 rounded-full p-0.5 transition-colors flex items-center ${
              pendingOrderEnabled ? 'bg-[#22C55E] justify-end' : 'bg-[#171B23] border border-white/10 justify-start'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-white" />
          </div>
        </button>
      </div>

      {/* 2. Ultra-Compact Sticky Duration & Amount Selectors */}
      <div className="grid grid-cols-2 gap-1.5">
        {/* Duration / Time Box */}
        <div className="px-1.5 py-0.5 rounded-md bg-[#11141A] border border-white/[0.08] font-mono">
          <div className="flex items-center justify-between text-[8.5px] text-[#9BA3AF] leading-tight mb-0.5">
            <span>Duration</span>
            <div className="flex gap-0.5">
              {[5, 30, 60, 300].map((s) => {
                const lockedForFunded = isFundedRestricted && s < 30;
                return (
                  <button
                    key={s}
                    type="button"
                    data-testid={`mobile-quick-duration-${s}s`}
                    onClick={() => {
                      soundEngine.playUiClick();
                      onChangeDuration(s);
                    }}
                    className={`px-1 rounded text-[8px] font-bold cursor-pointer flex items-center gap-0.5 ${
                      duration === s
                        ? 'bg-[#22C55E] text-[#07080A] font-black'
                        : lockedForFunded
                        ? 'bg-[#07080A] text-[#9BA3AF] border border-rose-500/30'
                        : 'bg-[#07080A] text-[#9BA3AF]'
                    }`}
                  >
                    {lockedForFunded && <Lock className="w-2 h-2 text-rose-400" />}
                    <span>{s >= 60 ? `${s / 60}m` : `${s}s`}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex items-center justify-between bg-[#07080A] border border-white/[0.08] rounded px-1 py-0.5">
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onChangeDuration(Math.max(5, duration - (duration <= 60 ? 5 : 60)));
              }}
              className="w-4 h-4 rounded bg-[#171B23] text-white font-black flex items-center justify-center text-[11px] cursor-pointer active:bg-white/10"
            >
              -
            </button>
            <button
              type="button"
              data-testid="mobile-dock-time-value"
              onClick={() => {
                soundEngine.playUiClick();
                onOpenTimeSelector?.();
              }}
              className="font-black text-white hover:text-[#22C55E] text-[10.5px] tracking-wider tabular-nums cursor-pointer px-1 rounded"
              title="Open Custom Time & Timer Selector"
            >
              {formatSecondsToTimer(duration)}
            </button>
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onChangeDuration(Math.min(14400, duration + (duration < 60 ? 5 : 60)));
              }}
              className="w-4 h-4 rounded bg-[#171B23] text-white font-black flex items-center justify-center text-[11px] cursor-pointer active:bg-white/10"
            >
              +
            </button>
          </div>
        </div>

        {/* Investment / Amount Box */}
        <div className="px-1.5 py-0.5 rounded-md bg-[#11141A] border border-white/[0.08] font-mono">
          <div className="flex items-center justify-between text-[8.5px] text-[#9BA3AF] leading-tight mb-0.5">
            <span>Amount</span>
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onToggleInvestmentMode();
              }}
              className="text-[#F5F7FA] hover:text-[#22C55E] font-bold cursor-pointer text-[8px]"
            >
              {investmentMode === 'usd' ? '$ → %' : '% → $'}
            </button>
          </div>
          <div
            className={`flex items-center justify-between bg-[#07080A] border rounded px-1 py-0.5 transition-colors ${
              effectiveInvestment > MAX_SINGLE_TRADE_INVESTMENT_USD
                ? 'border-rose-500/70'
                : 'border-white/[0.08]'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onChangeInvestment(Math.max(1, investment - (investment <= 10 ? 1 : 10)));
              }}
              className="w-4 h-4 rounded bg-[#171B23] text-white font-black flex items-center justify-center text-[11px] cursor-pointer active:bg-white/10"
            >
              -
            </button>
            <div className="flex items-center gap-0.5 font-black text-white text-[10.5px]">
              <input
                aria-label="Trade Investment Amount"
                data-testid="mobile-investment-input"
                type="number"
                min={1}
                max={investmentMode === 'usd' ? MAX_SINGLE_TRADE_INVESTMENT_USD : 100}
                value={investment}
                onChange={(e) => onChangeInvestment(Math.max(1, Number(e.target.value)))}
                className="w-11 bg-transparent text-center focus:outline-none font-black text-white"
              />
              <span className="text-[10px] text-[#9BA3AF]">{investmentMode === 'usd' ? '$' : '%'}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onChangeInvestment(investment + (investment < 10 ? 1 : 10));
              }}
              className="w-4 h-4 rounded bg-[#171B23] text-white font-black flex items-center justify-center text-[11px] cursor-pointer active:bg-white/10"
            >
              +
            </button>
          </div>
        </div>
      </div>

      {/* 3. Prominent Instant-Touch Buy & Sell Action Buttons */}
      {isSoftBreached ? (
        <div className="p-1 rounded-md bg-rose-950/60 border border-rose-500/40 text-center font-mono text-[9.5px] text-rose-200">
          <div className="font-black uppercase flex items-center justify-center gap-1 text-white">
            <Clock className="w-3 h-3 text-rose-400" />
            <span>Daily Pause (Soft Breach)</span>
          </div>
        </div>
      ) : isHardBreached ? (
        <div className="p-1 rounded-md bg-rose-950/60 border border-rose-500/60 text-center font-mono text-[9.5px] text-rose-200">
          <div className="font-black uppercase flex items-center justify-center gap-1 text-white">
            <Lock className="w-3 h-3 text-rose-400" />
            <span>Terminal Locked (Hard Breach)</span>
          </div>
        </div>
      ) : riskBarricaded ? (
        <div className="p-1 rounded-md bg-rose-950/60 border border-rose-500/50 text-center text-[9.5px] text-rose-200 font-bold">
          Risk Barricade Active: Orders blocked at 80% loss threshold.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-1.5 font-sans">
          {/* Clean Matte Green "Buy" Button */}
          <button
            type="button"
            data-testid="quotex-mobile-buy-btn"
            onClick={() => {
              soundEngine.playTradePlacement('CALL');
              onTriggerTrade('CALL');
            }}
            style={{ willChange: 'transform' }}
            className="h-9 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-white font-bold text-xs flex items-center justify-between px-3 cursor-pointer transition-colors"
          >
            <span>Buy</span>
            <span className="w-5 h-5 rounded-full bg-black/15 flex items-center justify-center">
              <TrendingUp className="w-3 h-3 stroke-[2.5]" />
            </span>
          </button>

          {/* Clean Matte Coral-Red "Sell" Button */}
          <button
            type="button"
            data-testid="quotex-mobile-sell-btn"
            onClick={() => {
              soundEngine.playTradePlacement('PUT');
              onTriggerTrade('PUT');
            }}
            style={{ willChange: 'transform' }}
            className="h-9 rounded-lg bg-[#F43F5E] hover:bg-[#E11D48] text-white font-bold text-xs flex items-center justify-between px-3 cursor-pointer transition-colors"
          >
            <span>Sell</span>
            <span className="w-5 h-5 rounded-full bg-black/15 flex items-center justify-center">
              <TrendingDown className="w-3 h-3 stroke-[2.5]" />
            </span>
          </button>
        </div>
      )}

      {/* 4. Compact Trades & History Drawer Toggle Bar */}
      <div className="flex items-center justify-between pt-0.5 border-t border-white/10 text-[9.5px] gap-1">
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="mobile-dock-trades-tab"
            onClick={() => {
              soundEngine.playUiClick();
              if (onSelectTradesTab) {
                onSelectTradesTab('trades');
              } else {
                onToggleTradesDrawer();
              }
            }}
            className={`px-1.5 py-0.5 rounded font-bold flex items-center gap-1 cursor-pointer transition-colors ${
              isTradesDrawerOpen && activeTradesTab === 'trades'
                ? 'bg-[#22C55E] text-[#07080A] font-black'
                : activeTradesCount > 0
                ? 'bg-[#11141A] text-[#22C55E] border border-[#22C55E]/40'
                : 'bg-[#11141A] text-slate-200 hover:text-white border border-white/[0.08]'
            }`}
          >
            {activeTradesCount > 0 ? (
              <span className="relative flex h-1.5 w-1.5 shrink-0">
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-[#22C55E]" />
              </span>
            ) : (
              <Layers className="w-2.5 h-2.5 shrink-0" />
            )}
            <span>Trades ({activeTradesCount})</span>
          </button>

          <button
            type="button"
            data-testid="mobile-dock-history-tab"
            onClick={() => {
              soundEngine.playUiClick();
              if (onSelectTradesTab) {
                onSelectTradesTab('history');
              } else {
                onToggleTradesDrawer();
              }
            }}
            className={`px-1.5 py-0.5 rounded font-bold flex items-center gap-1 cursor-pointer transition-colors ${
              isTradesDrawerOpen && activeTradesTab === 'history'
                ? 'bg-[#22C55E] text-[#07080A] font-black'
                : 'bg-[#11141A] text-slate-200 hover:text-white border border-white/[0.08]'
            }`}
          >
            <History className="w-2.5 h-2.5 shrink-0" />
            <span>History ({closedTradesCount})</span>
          </button>

          <button
            type="button"
            data-testid="mobile-dock-drawer-toggle"
            aria-label="Toggle Trades and History Panel"
            onClick={() => {
              soundEngine.playUiClick();
              onToggleTradesDrawer();
            }}
            className="p-0.5 rounded bg-[#11141A] border border-white/[0.08] text-[#9BA3AF] hover:text-white cursor-pointer"
          >
            <ChevronUp
              className={`w-3 h-3 transition-transform duration-200 ${
                isTradesDrawerOpen ? 'rotate-180 text-[#22C55E]' : ''
              }`}
            />
          </button>
        </div>

        <div className="text-[9px] text-slate-400 shrink-0 tabular-nums">
          Daily DD:{' '}
          <span
            className={`font-black ${
              dailyDrawdownPercent >= 8 ? 'text-rose-400' : 'text-[#00e676]'
            }`}
          >
            {dailyDrawdownPercent.toFixed(1)}%
          </span>
        </div>
      </div>
    </div>
  );
}, (prev, next) => {
  return (
    prev.selectedAsset.symbol === next.selectedAsset.symbol &&
    prev.selectedAsset.payout === next.selectedAsset.payout &&
    prev.effectiveInvestment === next.effectiveInvestment &&
    prev.duration === next.duration &&
    prev.investment === next.investment &&
    prev.investmentMode === next.investmentMode &&
    prev.pendingOrderEnabled === next.pendingOrderEnabled &&
    prev.isSoftBreached === next.isSoftBreached &&
    prev.isHardBreached === next.isHardBreached &&
    prev.riskBarricaded === next.riskBarricaded &&
    prev.isFundedRestricted === next.isFundedRestricted &&
    prev.tradeError === next.tradeError &&
    prev.tradeSuccess === next.tradeSuccess &&
    prev.activeTradesCount === next.activeTradesCount &&
    prev.closedTradesCount === next.closedTradesCount &&
    prev.dailyDrawdownPercent === next.dailyDrawdownPercent &&
    prev.isTradesDrawerOpen === next.isTradesDrawerOpen &&
    prev.activeTradesTab === next.activeTradesTab
  );
});

QuotexMobileDock.displayName = 'QuotexMobileDock';

