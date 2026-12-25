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
import { CLOCK_QUICK_PRESETS } from '../utils/clockExpiry';
import { safeFiniteNumber, safeFormatFixed } from '../utils/workspaceRecovery';

interface QuotexMobileDockProps {
  selectedAsset: AssetInfo;
  currentPrice: number;
  effectiveInvestment: number;
  duration: number;
  expiryMode?: 'timer' | 'time';
  clockExpiryMs?: number | null;
  clockExpiryLabel?: string;
  activeClockIntervalSeconds?: number | null;
  investment: number;
  investmentMode: 'usd' | 'percent';
  pendingOrderEnabled: boolean;
  pendingTriggerPrice?: string;
  onChangePendingTriggerPrice?: (val: string) => void;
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
  onToggleExpiryMode?: () => void;
  onSelectClockInterval?: (intervalSeconds: number) => void;
  onStepDuration?: (dir: 'up' | 'down') => void;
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

function formatShortDurationBadge(sec: number): string {
  if (sec < 60) return `${sec}s`;
  if (sec % 3600 === 0) return `${sec / 3600}h`;
  if (sec % 60 === 0) return `${sec / 60}m`;
  return `${Math.floor(sec / 60)}m${sec % 60}s`;
}

export const QuotexMobileDock: React.FC<QuotexMobileDockProps> = React.memo(
  ({
    selectedAsset,
    effectiveInvestment,
    duration,
    expiryMode = 'timer',
    clockExpiryLabel = '--:--',
    activeClockIntervalSeconds = null,
    investment,
    investmentMode,
    pendingOrderEnabled,
    pendingTriggerPrice = '',
    onChangePendingTriggerPrice,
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
    onToggleExpiryMode,
    onSelectClockInterval,
    onStepDuration,
    onOpenTimeSelector,
    onChangeInvestment,
    onToggleInvestmentMode,
    onTriggerTrade,
    onToggleTradesDrawer,
    onSelectTradesTab,
    onDismissNotice,
  }) => {
    const safeInvestment = safeFiniteNumber(effectiveInvestment, 0);
    const safePayoutPct = safeFiniteNumber(selectedAsset?.payout, 0);
    const potentialProfit = (safeInvestment * safePayoutPct) / 100;
    const totalPayout = safeInvestment + potentialProfit;
    const safeDailyDrawdown = safeFiniteNumber(dailyDrawdownPercent, 0);
    const cleanSymbol = String(selectedAsset?.symbol || 'EUR/USD').replace(/\s*\(OTC\)/i, '');

    return (
      <div
        data-testid="quotex-mobile-dock"
        className="md:hidden relative z-30 bg-[#090b0f] border-t border-white/10 px-2.5 pt-2 pb-1.5 shrink-0 select-none w-full max-w-[100vw] overflow-x-clip mobile-trading-controls space-y-2"
      >
        {/* Mobile Rule / Trade Notification Banner */}
        {(tradeError || tradeSuccess) && (
          <div
            data-testid="mobile-trade-notification"
            className={`px-2.5 py-1.5 rounded-lg border text-[10.5px] flex items-center justify-between gap-2 font-sans leading-tight ${
              tradeError
                ? 'bg-rose-950/90 border-rose-500/45 text-rose-200'
                : 'bg-emerald-950/90 border-[#1ECB7B]/45 text-emerald-200'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {tradeError ? (
                <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#1ECB7B] shrink-0" />
              )}
              <span className="truncate">{tradeError || tradeSuccess}</span>
            </div>
            {onDismissNotice && (
              <button
                type="button"
                aria-label="Dismiss Notification"
                onClick={onDismissNotice}
                className="p-0.5 text-slate-300 hover:text-white shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {/* 1. Compact Asset + Payout Readout + Pending Toggle */}
        <div className="flex items-center justify-between gap-1.5 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
            <button
              type="button"
              data-testid="mobile-dock-asset-btn"
              onClick={() => {
                soundEngine.playUiClick();
                onOpenAssetModal();
              }}
              className="flex items-center gap-1.5 text-left text-white cursor-pointer shrink-0 active:opacity-80 transition-opacity"
            >
              <AssetFlagIcon
                symbol={selectedAsset.symbol}
                category={selectedAsset.category}
                flagEmoji={selectedAsset.flag}
                size="xs"
              />
              <span className="font-semibold text-[12px] tracking-tight text-white whitespace-nowrap">
                {cleanSymbol}
              </span>
              <span className="text-[11.5px] font-mono font-semibold text-[#1ECB7B] tabular-nums">
                {selectedAsset.payout}%
              </span>
              <ChevronDown className="w-3 h-3 text-[#8B94A3] shrink-0" />
            </button>

            <span className="text-white/20 text-[10px] shrink-0" aria-hidden="true">
              ·
            </span>

            <div
              data-testid="mobile-payout-display"
              className="flex items-center gap-1 text-[11px] font-mono tabular-nums min-w-0 truncate"
            >
              <span className="text-[#8B94A3] font-sans text-[10.5px] shrink-0">Payout:</span>
              <span className="font-semibold text-white shrink-0">
                ${safeFormatFixed(totalPayout, 2, '0.00')}
              </span>
              <span className="text-[#1ECB7B] font-medium text-[10.5px] truncate">
                (+${safeFormatFixed(potentialProfit, 2, '0.00')})
              </span>
            </div>
          </div>

          <button
            type="button"
            data-testid="mobile-dock-pending-trade"
            role="switch"
            aria-checked={pendingOrderEnabled}
            onClick={() => {
              soundEngine.playUiClick();
              onTogglePendingTrade();
            }}
            className="flex items-center gap-1.5 cursor-pointer shrink-0 group"
          >
            <span className="text-[11px] font-medium text-[#9BA3AF] group-hover:text-white transition-colors">
              Pending
            </span>
            <span
              className={`relative inline-flex items-center w-8 h-4 rounded-full border transition-colors duration-200 ${
                pendingOrderEnabled
                  ? 'bg-[#16B978]/25 border-[#1ECB7B]/75'
                  : 'bg-[#12161E] border-white/15'
              }`}
            >
              <span
                className={`w-2.5 h-2.5 rounded-full transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  pendingOrderEnabled
                    ? 'translate-x-[17px] bg-[#1ECB7B]'
                    : 'translate-x-[3px] bg-white/80'
                }`}
              />
            </span>
          </button>
        </div>

        {/* Inline Trigger Price when Pending Mode Enabled */}
        {pendingOrderEnabled && onChangePendingTriggerPrice && (
          <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-[#0d1016] border border-white/10 font-mono text-[11px]">
            <span className="text-[#8B94A3]">Trigger Price</span>
            <input
              type="text"
              aria-label="Pending Trigger Price"
              value={pendingTriggerPrice}
              onChange={(e) => onChangePendingTriggerPrice(e.target.value)}
              className="w-28 px-2 py-0.5 rounded bg-[#141821] border border-white/10 text-white text-right font-semibold text-[11px] tabular-nums focus:outline-none focus:border-[#1ECB7B]"
            />
          </div>
        )}

        {/* 2. Tight Two-Column Duration & Investment Row */}
        <div className="grid grid-cols-2 gap-2">
          {/* Left Column: Duration / Fixed Clock Expiry */}
          <div className="space-y-1 min-w-0">
            <div className="flex items-center justify-between gap-1 text-[10px] leading-none">
              <button
                type="button"
                data-testid="mobile-switch-time-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  onToggleExpiryMode?.();
                }}
                title={expiryMode === 'timer' ? 'Switch to Clock Mode' : 'Switch to Timer Mode'}
                className={`font-mono font-medium shrink-0 cursor-pointer transition-colors ${
                  expiryMode === 'time'
                    ? 'text-sky-300 hover:text-sky-200'
                    : 'text-[#9BA3AF] hover:text-white'
                }`}
              >
                {expiryMode === 'time' ? 'Clock' : formatShortDurationBadge(duration)}
              </button>
              <div className="flex items-center gap-0.5">
                {expiryMode === 'time'
                  ? CLOCK_QUICK_PRESETS.map((preset) => {
                      const isActive = activeClockIntervalSeconds === preset.intervalSeconds;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          data-testid={`mobile-quick-clock-${preset.label}`}
                          onClick={() => {
                            soundEngine.playUiClick();
                            onSelectClockInterval?.(preset.intervalSeconds);
                          }}
                          className={`px-1.5 py-[3px] rounded border font-mono text-[9.5px] tabular-nums cursor-pointer transition-colors flex items-center ${
                            isActive
                              ? 'bg-sky-400/15 border-sky-300/55 text-sky-200 font-semibold'
                              : 'bg-[#0d1016] border-white/[0.08] text-[#8B94A3] hover:text-white'
                          }`}
                        >
                          <span>{preset.label}</span>
                        </button>
                      );
                    })
                  : [5, 30, 60, 300].map((s) => {
                      const isActive = duration === s;
                      return (
                        <button
                          key={s}
                          type="button"
                          data-testid={`mobile-quick-duration-${s}s`}
                          onClick={() => {
                            soundEngine.playUiClick();
                            onChangeDuration(s);
                          }}
                          className={`px-1.5 py-[3px] rounded border font-mono text-[9.5px] tabular-nums cursor-pointer transition-colors flex items-center ${
                            isActive
                              ? 'bg-[#1c222d] border-white/25 text-white font-semibold'
                              : 'bg-[#0d1016] border-white/[0.08] text-[#8B94A3] hover:text-white'
                          }`}
                        >
                          <span>{s >= 60 ? `${s / 60}m` : `${s}s`}</span>
                        </button>
                      );
                    })}
              </div>
            </div>

            <div className="h-9 flex items-center justify-between bg-[#0d1016] border border-white/10 rounded-lg px-1">
              <button
                type="button"
                data-testid="mobile-time-step-down-btn"
                aria-label={expiryMode === 'time' ? 'Previous Clock Slot' : 'Decrease Duration'}
                onClick={() => {
                  soundEngine.playUiClick();
                  if (onStepDuration) {
                    onStepDuration('down');
                  } else {
                    onChangeDuration(Math.max(5, duration - (duration <= 60 ? 5 : 60)));
                  }
                }}
                className="w-6 h-6 rounded-md bg-[#161b24] active:bg-[#1e2531] text-[#E5E7EB] font-medium text-sm flex items-center justify-center cursor-pointer transition-transform active:scale-95 shrink-0"
              >
                −
              </button>
              <button
                type="button"
                data-testid="mobile-dock-time-value"
                onClick={() => {
                  soundEngine.playUiClick();
                  onOpenTimeSelector?.();
                }}
                className="flex-1 mx-1 h-7 rounded font-mono font-semibold text-white text-[12.5px] tracking-wider tabular-nums cursor-pointer flex items-center justify-center hover:text-[#1ECB7B] transition-colors truncate"
                title={
                  expiryMode === 'time'
                    ? 'Open Clock Expiry Slots (UTC)'
                    : 'Open Custom Time & Timer Selector'
                }
              >
                {expiryMode === 'time' ? clockExpiryLabel : formatSecondsToTimer(duration)}
              </button>
              <button
                type="button"
                data-testid="mobile-time-step-up-btn"
                aria-label={expiryMode === 'time' ? 'Next Clock Slot' : 'Increase Duration'}
                onClick={() => {
                  soundEngine.playUiClick();
                  if (onStepDuration) {
                    onStepDuration('up');
                  } else {
                    onChangeDuration(Math.min(14400, duration + (duration < 60 ? 5 : 60)));
                  }
                }}
                className="w-6 h-6 rounded-md bg-[#161b24] active:bg-[#1e2531] text-[#E5E7EB] font-medium text-sm flex items-center justify-center cursor-pointer transition-transform active:scale-95 shrink-0"
              >
                +
              </button>
            </div>
          </div>

          {/* Right Column: Investment Amount */}
          <div className="space-y-1 min-w-0">
            <div className="flex items-center justify-between gap-1 text-[10px] leading-none">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  onToggleInvestmentMode();
                }}
                className="text-[#9BA3AF] hover:text-white font-medium cursor-pointer shrink-0 transition-colors"
                title="Toggle USD / Percent Stake"
              >
                {investmentMode === 'usd' ? 'Amount' : 'Amount %'}
              </button>
              <div className="flex items-center gap-0.5">
                {[10, 50, 500].map((amt) => {
                  const isActive = investmentMode === 'usd' && investment === amt;
                  return (
                    <button
                      key={amt}
                      type="button"
                      data-testid={`mobile-quick-investment-${amt}`}
                      onClick={() => {
                        soundEngine.playUiClick();
                        if (investmentMode !== 'usd') onToggleInvestmentMode();
                        onChangeInvestment(amt);
                      }}
                      className={`px-1.5 py-[3px] rounded border font-mono text-[9.5px] tabular-nums cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#1c222d] border-white/25 text-white font-semibold'
                          : 'bg-[#0d1016] border-white/[0.08] text-[#8B94A3] hover:text-white'
                      }`}
                    >
                      ${amt}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className={`h-9 flex items-center justify-between bg-[#0d1016] border rounded-lg px-1 transition-colors ${
                effectiveInvestment > MAX_SINGLE_TRADE_INVESTMENT_USD
                  ? 'border-rose-500/70'
                  : 'border-white/10 focus-within:border-white/25'
              }`}
            >
              <button
                type="button"
                data-testid="mobile-investment-step-down-btn"
                aria-label="Decrease Investment"
                onClick={() => {
                  soundEngine.playUiClick();
                  onChangeInvestment(Math.max(1, investment - (investment <= 10 ? 1 : 10)));
                }}
                className="w-6 h-6 rounded-md bg-[#161b24] active:bg-[#1e2531] text-[#E5E7EB] font-medium text-sm flex items-center justify-center cursor-pointer transition-transform active:scale-95 shrink-0"
              >
                −
              </button>
              <div className="flex-1 flex items-center justify-center font-mono font-semibold text-white text-[12.5px] tabular-nums min-w-0">
                {investmentMode === 'usd' && <span className="text-white select-none">$</span>}
                <input
                  aria-label="Trade Investment Amount"
                  data-testid="mobile-investment-input"
                  type="number"
                  min={1}
                  max={investmentMode === 'usd' ? MAX_SINGLE_TRADE_INVESTMENT_USD : 100}
                  value={investment}
                  onChange={(e) => onChangeInvestment(Math.max(1, Number(e.target.value)))}
                  style={{ width: `${Math.max(2, String(investment).length + 0.5)}ch` }}
                  className="bg-transparent text-center focus:outline-none font-mono font-semibold text-white tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                {investmentMode === 'percent' && <span className="text-[#9BA3AF] ml-0.5">%</span>}
              </div>
              <button
                type="button"
                data-testid="mobile-investment-step-up-btn"
                aria-label="Increase Investment"
                onClick={() => {
                  soundEngine.playUiClick();
                  const step = investment < 10 ? 1 : investment < 100 ? 10 : 100;
                  onChangeInvestment(investment + step);
                }}
                className="w-6 h-6 rounded-md bg-[#161b24] active:bg-[#1e2531] text-[#E5E7EB] font-medium text-sm flex items-center justify-center cursor-pointer transition-transform active:scale-95 shrink-0"
              >
                +
              </button>
            </div>
          </div>
        </div>

        {/* 3. Side-by-Side Full-Width Buy & Sell Action Buttons */}
        {isSoftBreached ? (
          <div className="h-10 rounded-lg bg-rose-950/50 border border-rose-500/40 flex items-center justify-center gap-1.5 font-mono text-[11px] text-rose-200">
            <Clock className="w-3.5 h-3.5 text-rose-400" />
            <span className="font-semibold text-white">Daily Pause (Soft Breach)</span>
          </div>
        ) : isHardBreached ? (
          <div
            data-testid="mobile-breached-lock-notice"
            className="h-10 rounded-lg bg-rose-950/60 border border-rose-500/50 flex items-center justify-center gap-1.5 font-mono text-[11px] text-rose-200 px-2 text-center"
          >
            <Lock className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span className="font-semibold text-white truncate">Account Breached — Trading Disabled</span>
          </div>
        ) : riskBarricaded ? (
          <div className="h-10 rounded-lg bg-rose-950/50 border border-rose-500/45 flex items-center justify-center text-[10.5px] text-rose-200 font-medium px-2 text-center">
            Risk Barricade Active: Orders locked at 80% loss threshold.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 font-sans">
            <button
              type="button"
              data-testid="quotex-mobile-buy-btn"
              onClick={() => {
                soundEngine.playTradePlacement('CALL');
                onTriggerTrade('CALL');
              }}
              className="h-10 rounded-lg bg-[#0ECB81] hover:bg-[#15db8d] text-white font-semibold text-[14px] flex items-center justify-center gap-1.5 cursor-pointer transition-[transform,opacity,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98]"
            >
              <span>Buy</span>
              <TrendingUp className="w-4 h-4 stroke-[2.25]" />
            </button>

            <button
              type="button"
              data-testid="quotex-mobile-sell-btn"
              onClick={() => {
                soundEngine.playTradePlacement('PUT');
                onTriggerTrade('PUT');
              }}
              className="h-10 rounded-lg bg-[#F6465D] hover:bg-[#ff566d] text-white font-semibold text-[14px] flex items-center justify-center gap-1.5 cursor-pointer transition-[transform,opacity,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98]"
            >
              <span>Sell</span>
              <TrendingDown className="w-4 h-4 stroke-[2.25]" />
            </button>
          </div>
        )}

        {/* 4. Compact Trades / History Bar & Daily DD Readout */}
        <div className="flex items-center justify-between pt-1 border-t border-white/[0.08] text-[11px] gap-2">
          <div className="flex items-center gap-3 min-w-0">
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
              className={`flex items-center gap-1.5 py-0.5 font-medium cursor-pointer transition-colors whitespace-nowrap ${
                isTradesDrawerOpen && activeTradesTab === 'trades'
                  ? 'text-[#1ECB7B] font-semibold'
                  : activeTradesCount > 0
                  ? 'text-white font-semibold'
                  : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0 text-[#9BA3AF]" />
              <span className="tabular-nums">Trades ({activeTradesCount})</span>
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
              className={`flex items-center gap-1.5 py-0.5 font-medium cursor-pointer transition-colors whitespace-nowrap ${
                isTradesDrawerOpen && activeTradesTab === 'history'
                  ? 'text-[#1ECB7B] font-semibold'
                  : 'text-[#9BA3AF] hover:text-white'
              }`}
            >
              <History className="w-3.5 h-3.5 shrink-0" />
              <span className="tabular-nums">History ({closedTradesCount})</span>
            </button>

            <button
              type="button"
              data-testid="mobile-dock-drawer-toggle"
              aria-label="Toggle Trades and History Panel"
              onClick={() => {
                soundEngine.playUiClick();
                onToggleTradesDrawer();
              }}
              className="p-0.5 text-[#8B94A3] hover:text-white cursor-pointer"
            >
              <ChevronUp
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  isTradesDrawerOpen ? 'rotate-180 text-[#1ECB7B]' : ''
                }`}
              />
            </button>
          </div>

          <div
            data-testid="mobile-daily-dd-readout"
            className="text-[11px] font-mono text-[#8B94A3] shrink-0 tabular-nums whitespace-nowrap"
          >
            Daily DD:{' '}
            <span
              className={`font-semibold ${
                safeDailyDrawdown >= 8
                  ? 'text-rose-400'
                  : safeDailyDrawdown >= 5
                  ? 'text-amber-400'
                  : 'text-[#1ECB7B]'
              }`}
            >
              {safeFormatFixed(safeDailyDrawdown, 1, '0.0')}%
            </span>
          </div>
        </div>
      </div>
    );
  },
  (prev, next) => {
    return (
      prev.selectedAsset.symbol === next.selectedAsset.symbol &&
      prev.selectedAsset.payout === next.selectedAsset.payout &&
      prev.effectiveInvestment === next.effectiveInvestment &&
      prev.duration === next.duration &&
      prev.expiryMode === next.expiryMode &&
      prev.clockExpiryMs === next.clockExpiryMs &&
      prev.clockExpiryLabel === next.clockExpiryLabel &&
      prev.activeClockIntervalSeconds === next.activeClockIntervalSeconds &&
      prev.investment === next.investment &&
      prev.investmentMode === next.investmentMode &&
      prev.pendingOrderEnabled === next.pendingOrderEnabled &&
      prev.pendingTriggerPrice === next.pendingTriggerPrice &&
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
  }
);

QuotexMobileDock.displayName = 'QuotexMobileDock';
