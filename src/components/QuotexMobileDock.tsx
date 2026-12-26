import React from 'react';
import {
  Clock,
  Lock,
  AlertCircle,
  CheckCircle2,
  X,
} from 'lucide-react';
import { AssetInfo, BinaryTrade } from '../types';
import { soundEngine } from '../utils/soundEffects';
import { MobileTradesTab } from '../utils/quotexMobile';
import { MAX_SINGLE_TRADE_INVESTMENT_USD } from '../utils/propRules';
import { CLOCK_QUICK_PRESETS } from '../utils/clockExpiry';
import { formatTradeCountdown } from '../utils/tradeCountdown';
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
  latestActiveTrade?: BinaryTrade | null;
  nowMs?: number;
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
    tradeError = null,
    tradeSuccess = null,
    activeTradesCount,
    latestActiveTrade = null,
    nowMs = Date.now(),
    dailyDrawdownPercent,
    isTradesDrawerOpen,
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

    const activeTradeSummary = React.useMemo(() => {
      if (!latestActiveTrade || activeTradesCount <= 0) return null;
      const rawSym = String(latestActiveTrade.asset || selectedAsset?.symbol || 'EUR/USD');
      const cleanSym = rawSym.replace(/\s*\(OTC\)/i, '').trim();
      const startMs = Number(latestActiveTrade.startTime) || nowMs;
      const endMs =
        Number(latestActiveTrade.expiresAt) ||
        Number(latestActiveTrade.endTime) ||
        startMs + (Number(latestActiveTrade.durationSeconds) || 60) * 1000;
      const totalMs = Math.max(1000, endMs - startMs);
      const remMs = Math.max(0, endMs - nowMs);
      const remSec = Math.ceil(remMs / 1000);
      const progressPct = Math.max(6, Math.min(100, Math.round((remMs / totalMs) * 100)));
      return {
        symbol: cleanSym,
        isCall: latestActiveTrade.direction === 'CALL',
        amount: safeFiniteNumber(latestActiveTrade.investment, 0),
        countdown: formatTradeCountdown(remSec),
        progressPct,
      };
    }, [latestActiveTrade, activeTradesCount, nowMs, selectedAsset?.symbol]);

    return (
      <div
        data-testid="quotex-mobile-dock"
        className="md:hidden relative z-30 bg-[#0b0e14] border-t border-white/[0.08] px-2.5 pt-1.5 pb-1 shrink-0 select-none w-full max-w-[100vw] overflow-x-clip mobile-trading-controls space-y-1.5"
      >
        {/* Mobile Rule / Trade Notification Banner */}
        {(tradeError || tradeSuccess) && (
          <div
            data-testid="mobile-trade-notification"
            className={`px-2.5 py-1.5 rounded-lg border text-[10.5px] flex items-center justify-between gap-2 font-sans leading-tight ${
              tradeError
                ? 'bg-rose-950/90 border-rose-500/45 text-rose-200'
                : 'bg-emerald-950/90 border-[#0ECB81]/45 text-emerald-200'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {tradeError ? (
                <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0ECB81] shrink-0" />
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

        {/* Inline Trigger Price when Pending Mode Enabled */}
        {pendingOrderEnabled && onChangePendingTriggerPrice && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-[#11151e] border border-white/10 font-mono text-[11px]">
            <span className="text-[#8B94A3]">Trigger Price</span>
            <input
              type="text"
              aria-label="Pending Trigger Price"
              value={pendingTriggerPrice}
              onChange={(e) => onChangePendingTriggerPrice(e.target.value)}
              className="w-28 px-2 py-0.5 rounded bg-[#161b26] border border-white/10 text-white text-right font-semibold text-[11px] tabular-nums focus:outline-none focus:border-[#0ECB81]"
            />
          </div>
        )}

        {/* 1. Two-Column Time & Investment Inputs + Quick Chips */}
        <div className="grid grid-cols-2 gap-2">
          {/* Left Column: Time */}
          <div className="min-w-0 space-y-1">
            <div className="flex items-center justify-between gap-1 leading-none">
              <span className="text-[10px] font-medium text-[#8B94A3]">Time</span>
              {onToggleExpiryMode && (
                <button
                  type="button"
                  data-testid="mobile-switch-time-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    onToggleExpiryMode();
                  }}
                  title={expiryMode === 'timer' ? 'Switch to Clock Mode' : 'Switch to Timer Mode'}
                  className={`text-[10px] font-medium cursor-pointer transition-colors ${
                    expiryMode === 'time'
                      ? 'text-sky-300 hover:text-sky-200'
                      : 'text-[#6E7681] hover:text-white'
                  }`}
                >
                  {expiryMode === 'time' ? 'Clock' : 'Timer'}
                </button>
              )}
            </div>

            <div className="h-8 flex items-center justify-between bg-[#11151e] border border-white/[0.1] rounded-lg overflow-hidden">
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
                className="w-7 h-full border-r border-white/[0.08] text-[#cbd5e1] hover:bg-white/[0.05] active:bg-white/[0.09] font-medium text-sm flex items-center justify-center cursor-pointer transition-colors shrink-0"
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
                className="flex-1 h-full px-1 font-mono font-semibold text-white text-[12px] tracking-wide tabular-nums cursor-pointer flex items-center justify-center hover:text-[#0ECB81] transition-colors truncate"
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
                className="w-7 h-full border-l border-white/[0.08] text-[#cbd5e1] hover:bg-white/[0.05] active:bg-white/[0.09] font-medium text-sm flex items-center justify-center cursor-pointer transition-colors shrink-0"
              >
                +
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1">
              {expiryMode === 'time'
                ? CLOCK_QUICK_PRESETS.slice(0, 4).map((preset) => {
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
                        className={`h-[20px] rounded-md border font-mono text-[9.5px] tabular-nums cursor-pointer transition-colors flex items-center justify-center ${
                          isActive
                            ? 'bg-[#1c2330] border-white/25 text-white font-semibold'
                            : 'bg-[#11151e] border-white/[0.08] text-[#8B94A3] hover:text-white'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })
                : [30, 60, 120, 300].map((s) => {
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
                        className={`h-[20px] rounded-md border font-mono text-[9.5px] tabular-nums cursor-pointer transition-colors flex items-center justify-center ${
                          isActive
                            ? 'bg-[#1c2330] border-white/25 text-white font-semibold'
                            : 'bg-[#11151e] border-white/[0.08] text-[#8B94A3] hover:text-white'
                        }`}
                      >
                        {s >= 60 ? `${s / 60}m` : `${s}s`}
                      </button>
                    );
                  })}
            </div>
          </div>

          {/* Right Column: Investment */}
          <div className="min-w-0 space-y-1">
            <div className="flex items-center justify-between gap-1 leading-none">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  onToggleInvestmentMode();
                }}
                className="text-[10px] font-medium text-[#8B94A3] hover:text-white cursor-pointer transition-colors"
                title="Toggle USD / Percent Stake"
              >
                {investmentMode === 'usd' ? 'Investment' : 'Investment %'}
              </button>
            </div>

            <div
              className={`h-8 flex items-center justify-between bg-[#11151e] border rounded-lg overflow-hidden transition-colors ${
                effectiveInvestment > MAX_SINGLE_TRADE_INVESTMENT_USD
                  ? 'border-rose-500/70'
                  : 'border-white/[0.1] focus-within:border-white/25'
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
                className="w-7 h-full border-r border-white/[0.08] text-[#cbd5e1] hover:bg-white/[0.05] active:bg-white/[0.09] font-medium text-sm flex items-center justify-center cursor-pointer transition-colors shrink-0"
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
                className="w-7 h-full border-l border-white/[0.08] text-[#cbd5e1] hover:bg-white/[0.05] active:bg-white/[0.09] font-medium text-sm flex items-center justify-center cursor-pointer transition-colors shrink-0"
              >
                +
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1">
              {[10, 25, 50, 100].map((amt) => {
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
                    className={`h-[20px] rounded-md border font-mono text-[9.5px] tabular-nums cursor-pointer transition-colors flex items-center justify-center ${
                      isActive
                        ? 'bg-[#1c2330] border-white/25 text-white font-semibold'
                        : 'bg-[#11151e] border-white/[0.08] text-[#8B94A3] hover:text-white'
                    }`}
                  >
                    ${amt}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* 2. Centered Single-Line Payout Summary Bar */}
        <div
          data-testid="mobile-payout-display"
          className="h-7 rounded-lg bg-[#11151e] border border-white/[0.07] px-2.5 flex items-center justify-center gap-1.5 text-[11px] font-sans tabular-nums"
        >
          <span className="text-[#8B94A3]">Payout:</span>
          <span className="font-semibold text-[#0ECB81]">{safePayoutPct}%</span>
          <span className="text-white/25" aria-hidden="true">
            ·
          </span>
          <span className="font-semibold text-[#0ECB81]">
            +${safeFormatFixed(potentialProfit, 2, '0.00')}
          </span>
          <span className="text-[#8B94A3]" aria-hidden="true">
            →
          </span>
          <span className="font-bold text-white">${safeFormatFixed(totalPayout, 2, '0.00')}</span>
        </div>

        {/* 3. Side-by-Side Primary Action Buttons: Buy & Sell */}
        {isSoftBreached ? (
          <div className="h-[40px] rounded-lg bg-rose-950/50 border border-rose-500/40 flex items-center justify-center gap-1.5 font-mono text-[11px] text-rose-200">
            <Clock className="w-3.5 h-3.5 text-rose-400" />
            <span className="font-semibold text-white">Daily Pause (Soft Breach)</span>
          </div>
        ) : isHardBreached ? (
          <div
            data-testid="mobile-breached-lock-notice"
            className="h-[40px] rounded-lg bg-rose-950/60 border border-rose-500/50 flex items-center justify-center gap-1.5 font-mono text-[11px] text-rose-200 px-2 text-center"
          >
            <Lock className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span className="font-semibold text-white truncate">Account Breached — Trading Disabled</span>
          </div>
        ) : riskBarricaded ? (
          <div className="h-[40px] rounded-lg bg-rose-950/50 border border-rose-500/45 flex items-center justify-center text-[10.5px] text-rose-200 font-medium px-2 text-center">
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
              className="h-[40px] rounded-lg bg-[#0ECB81] hover:bg-[#15db8d] text-white flex flex-col items-center justify-center leading-tight cursor-pointer transition-[transform,opacity,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98]"
            >
              <span className="flex items-center gap-1.5 text-[13.5px] font-bold tracking-tight">
                <span className="text-[9.5px] leading-none" aria-hidden="true">▲</span>
                <span>Buy</span>
              </span>
              <span className="text-[10px] font-medium text-white/90 tabular-nums mt-0.5 leading-none">
                +{safePayoutPct}% (${safeFormatFixed(totalPayout, 2, '0.00')})
              </span>
            </button>

            <button
              type="button"
              data-testid="quotex-mobile-sell-btn"
              onClick={() => {
                soundEngine.playTradePlacement('PUT');
                onTriggerTrade('PUT');
              }}
              className="h-[40px] rounded-lg bg-[#F6465D] hover:bg-[#ff566d] text-white flex flex-col items-center justify-center leading-tight cursor-pointer transition-[transform,opacity,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98]"
            >
              <span className="flex items-center gap-1.5 text-[13.5px] font-bold tracking-tight">
                <span className="text-[9.5px] leading-none" aria-hidden="true">▼</span>
                <span>Sell</span>
              </span>
              <span className="text-[10px] font-medium text-white/90 tabular-nums mt-0.5 leading-none">
                +{safePayoutPct}% (${safeFormatFixed(totalPayout, 2, '0.00')})
              </span>
            </button>
          </div>
        )}

        {/* 4. Compact Active (N) Summary Strip */}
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
          className="w-full flex items-center justify-between gap-2 pt-1 border-t border-white/[0.07] text-[10.5px] cursor-pointer text-left"
        >
          <div className="flex items-center gap-1.5 min-w-0 truncate">
            <span
              className={`font-semibold tabular-nums shrink-0 ${
                isTradesDrawerOpen ? 'text-[#0ECB81]' : 'text-white'
              }`}
            >
              Active ({activeTradesCount})
            </span>
            {activeTradeSummary ? (
              <>
                <span className="text-white/25 shrink-0" aria-hidden="true">·</span>
                <span className="text-[#9BA3AF] font-medium truncate">
                  {activeTradeSummary.symbol}
                </span>
                <span
                  className={`font-semibold tabular-nums shrink-0 ${
                    activeTradeSummary.isCall ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                  }`}
                >
                  {activeTradeSummary.isCall ? '↑' : '↓'} ${safeFormatFixed(activeTradeSummary.amount, 0, '0')}
                </span>
                <span className="text-white/25 shrink-0" aria-hidden="true">·</span>
                <span className="text-[#9BA3AF] font-mono text-[10px] tabular-nums shrink-0">
                  {activeTradeSummary.countdown} left
                </span>
              </>
            ) : (
              <>
                <span className="text-white/25 shrink-0" aria-hidden="true">·</span>
                <span className="text-[#6E7681] truncate">No open positions</span>
              </>
            )}
          </div>

          {activeTradeSummary ? (
            <span
              aria-hidden="true"
              className="w-12 h-1 rounded-full bg-white/10 overflow-hidden shrink-0"
            >
              <span
                className="block h-full rounded-full bg-[#9BA3AF] transition-all duration-300"
                style={{ width: `${activeTradeSummary.progressPct}%` }}
              />
            </span>
          ) : (
            <span
              data-testid="mobile-daily-dd-readout"
              className="text-[10px] font-mono text-[#6E7681] tabular-nums shrink-0 whitespace-nowrap"
            >
              DD:{' '}
              <span
                className={`font-semibold ${
                  safeDailyDrawdown >= 8
                    ? 'text-rose-400'
                    : safeDailyDrawdown >= 5
                    ? 'text-amber-400'
                    : 'text-[#0ECB81]'
                }`}
              >
                {safeFormatFixed(safeDailyDrawdown, 1, '0.0')}%
              </span>
            </span>
          )}
        </button>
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
      prev.latestActiveTrade?.id === next.latestActiveTrade?.id &&
      prev.nowMs === next.nowMs &&
      prev.closedTradesCount === next.closedTradesCount &&
      prev.dailyDrawdownPercent === next.dailyDrawdownPercent &&
      prev.isTradesDrawerOpen === next.isTradesDrawerOpen &&
      prev.activeTradesTab === next.activeTradesTab
    );
  }
);

QuotexMobileDock.displayName = 'QuotexMobileDock';

