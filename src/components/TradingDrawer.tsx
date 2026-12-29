import React, { useState, useEffect } from 'react';
import {
  Clock,
  ChevronUp,
  ChevronDown,
  ShieldAlert,
  Target,
  CheckCircle2,
  Activity,
  History,
  X,
} from 'lucide-react';
import { BinaryTrade, TradingAccount } from '../types';
import {
  calculateDrawdownMetrics,
  getChallengeProfitTarget,
  isPersonalLiveAccount,
  isDemoAccount,
} from '../utils/propRules';
import { DEFAULT_ASSETS, findAssetBySymbol } from '../utils/storage';
import {
  getAssetMarketState,
  getSynchronizedNowMs,
  resolveCanonicalSettlementPriceAtExpiry,
} from '../utils/priceFeedEngine';
import { liveMarketFeed } from '../utils/liveMarketFeed';
import { isTradeActiveOrOpen, resolveOptimisticTradeResult } from '../utils/supabaseTradeSync';
import { formatTradeCountdown } from '../utils/tradeCountdown';
import { resolvePersistedTradeSettlementSnapshot } from '../utils/tradeSettlementMath';
import { AssetFlagIcon } from './CountryFlagIcon';

interface TradingDrawerProps {
  account: TradingAccount;
  trades: BinaryTrade[];
  currentPrice: number;
  onDoubleUp?: (trade: BinaryTrade) => void;
  onSettleTrade?: (trade: BinaryTrade) => void;
  onInspectClosedTrade?: (trade: BinaryTrade) => void;
  initialTab?: 'open' | 'history' | 'risk';
  onTabChange?: (tab: 'open' | 'history' | 'risk') => void;
  onClose?: () => void;
}

export const TradingDrawer: React.FC<TradingDrawerProps> = ({
  account,
  trades,
  currentPrice,
  onDoubleUp,
  onSettleTrade,
  onInspectClosedTrade,
  initialTab = 'open',
  onTabChange,
  onClose,
}) => {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState<'open' | 'history' | 'risk'>(initialTab);
  const [nowMs, setNowMs] = useState(() => getSynchronizedNowMs());

  useEffect(() => {
    setActiveTab(initialTab);
    setIsCollapsed(false);
  }, [initialTab]);

  const openTrades = React.useMemo(
    () => trades.filter((t) => isTradeActiveOrOpen(t) && nowMs < t.endTime),
    [trades, nowMs]
  );
  const closedTrades = React.useMemo(() => {
    return trades
      .filter((t) => !isTradeActiveOrOpen(t) || nowMs >= t.endTime)
      .map((t) => {
        if (isTradeActiveOrOpen(t) && nowMs >= t.endTime) {
          const livePriceFromFeed = liveMarketFeed.getLatestPrice(t.asset);
          const tradeMarket = getAssetMarketState(t.asset);
          const fallbackPrice =
            livePriceFromFeed ??
            tradeMarket?.lastPrice ??
            (t.closePrice && t.closePrice !== t.strikePrice ? t.closePrice : undefined) ??
            currentPrice ??
            t.strikePrice;
          const canonicalPriceAtExpiry =
            resolveCanonicalSettlementPriceAtExpiry(
              t.asset,
              t.expiresAt ?? t.endTime,
              fallbackPrice
            ) ?? fallbackPrice;
          return resolveOptimisticTradeResult(t, canonicalPriceAtExpiry);
        }
        return t;
      })
      .sort((a, b) => (b.endTime || b.startTime) - (a.endTime || a.startTime));
  }, [trades, nowMs, currentPrice]);

  useEffect(() => {
    const hasOpenTrades = trades.some((t) => isTradeActiveOrOpen(t));
    if (!hasOpenTrades) return;
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      setNowMs(getSynchronizedNowMs());
    }, isMobile ? 1000 : 250);
    return () => clearInterval(timer);
  }, [trades]);

  // Risk metrics
  const isUnrestrictedSelfOrDemo = isPersonalLiveAccount(account) || isDemoAccount(account);
  const metrics = calculateDrawdownMetrics(account);
  const dailyLossLimitDollars = (account.startingDayEquity * account.dailyLossLimitPercent) / 100;
  const remainingDailyBuffer = Number.isFinite(metrics.remainingDailyBuffer)
    ? metrics.remainingDailyBuffer
    : Math.max(0, dailyLossLimitDollars - metrics.dailyDrawdownAmount);
  const dailyBufferPercent =
    dailyLossLimitDollars > 0
      ? Math.max(0, Math.min(100, (remainingDailyBuffer / dailyLossLimitDollars) * 100))
      : 100;

  // Profit target metrics (30% Single Challenge Profit Target, NONE for Real Funded/Self-Funded)
  const challengeTarget = getChallengeProfitTarget(account);
  const currentNetProfit = Math.max(0, account.currentBalance - account.initialBalance);
  const targetProfitDollars = challengeTarget.isChallenge ? challengeTarget.targetAmount : 0;
  const targetPercent = challengeTarget.isChallenge
    ? Math.min(100, Math.round(challengeTarget.progressPercent))
    : 100;

  const handleSelectTab = (tabId: 'open' | 'history' | 'risk') => {
    setActiveTab(tabId);
    if (isCollapsed) setIsCollapsed(false);
    onTabChange?.(tabId);
  };

  return (
    <div
      data-testid="trading-drawer-panel"
      className="w-full bg-[#0B0D10] border-t border-white/[0.08] overflow-hidden select-none font-mono"
    >
      {/* Drawer Control Header */}
      <div className="px-3 py-2 bg-[#11141A] border-b border-white/[0.08] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {[
            {
              id: 'open' as const,
              testId: 'drawer-tab-trades',
              label: `Trades (${openTrades.length})`,
              icon: Activity,
            },
            {
              id: 'history' as const,
              testId: 'drawer-tab-history',
              label: `History (${closedTrades.length})`,
              icon: History,
            },
            {
              id: 'risk' as const,
              testId: 'drawer-tab-risk',
              label: 'Risk Meter',
              icon: Target,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id && !isCollapsed;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={tab.testId}
                onClick={() => handleSelectTab(tab.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#22C55E] text-[#07080A] font-black'
                    : 'text-[#9BA3AF] hover:text-white bg-[#171B23] border border-white/[0.08]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="drawer-collapse-btn"
            onClick={() => setIsCollapsed(!isCollapsed)}
            className="p-1.5 rounded-lg bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.08] text-[#9BA3AF] hover:text-white flex items-center gap-1 text-xs cursor-pointer"
            title={isCollapsed ? 'Expand Panel' : 'Collapse Panel'}
          >
            <span className="text-[10px] hidden sm:inline">
              {isCollapsed ? 'Expand' : 'Collapse'}
            </span>
            {isCollapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {onClose && (
            <button
              type="button"
              data-testid="drawer-close-btn"
              onClick={onClose}
              aria-label="Close trades drawer"
              className="p-1.5 rounded-lg bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.08] text-[#9BA3AF] hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Drawer Content */}
      {!isCollapsed && (
        <div className="p-2 sm:p-3 max-h-[60vh] md:max-h-56 overflow-y-auto bg-[#0B0D10]">
          {/* TAB 1: OPEN TRADES */}
          {activeTab === 'open' && (
            <div data-testid="drawer-open-trades-content">
              {openTrades.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                  {openTrades.map((t) => {
                    const secondsLeft = Math.max(0, Math.ceil((t.endTime - nowMs) / 1000));
                    const isCall = t.direction === 'CALL';
                    const assetObj = findAssetBySymbol(t.asset);
                    const tradeMarket = getAssetMarketState(t.asset);
                    const livePrice = tradeMarket?.lastPrice ?? t.strikePrice;
                    const isInTheMoney = isCall ? livePrice > t.strikePrice : livePrice < t.strikePrice;
                    const percentRemaining = Math.max(
                      0,
                      Math.min(100, (secondsLeft / t.durationSeconds) * 100)
                    );

                    return (
                      <div
                        key={t.id}
                        data-testid={`open-trade-card-${t.id}`}
                        className={`p-2 rounded-xl border transition-colors bg-[#11141A] ${
                          isInTheMoney
                            ? 'border-[#22C55E]/40'
                            : 'border-[#F43F5E]/40'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-bold text-[11px] text-white flex items-center gap-1.5 truncate">
                            <AssetFlagIcon symbol={t.asset} category={assetObj?.category} flagEmoji={assetObj?.flag} size="xs" />
                            <span className="truncate">{t.asset}</span>
                          </span>
                          <span
                            className={`text-[9.5px] font-black px-1.5 py-0.5 rounded shrink-0 ${
                              isCall
                                ? 'bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/30'
                                : 'bg-[#F43F5E]/15 text-[#F43F5E] border border-[#F43F5E]/30'
                            }`}
                          >
                            {isCall ? '▲ BUY' : '▼ SELL'} ${t.investment}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-1 text-[10.5px] my-1 font-mono">
                          <div>
                            <span className="text-[#9BA3AF] text-[9px] block">Strike</span>
                            <span className="text-white tabular-nums">{t.strikePrice.toFixed(assetObj.pipDecimals)}</span>
                          </div>
                          <div className="text-right">
                            <span className="text-[#9BA3AF] text-[9px] block">Current</span>
                            <span
                              className={`tabular-nums font-bold ${
                                isInTheMoney ? 'text-[#22C55E]' : 'text-[#F43F5E]'
                              }`}
                            >
                              {livePrice.toFixed(assetObj.pipDecimals)}
                            </span>
                          </div>
                        </div>

                        <div className="w-full h-1 bg-[#171B23] rounded-full overflow-hidden my-1">
                          <div
                            className={`h-full transition-all duration-500 ${
                              isInTheMoney ? 'bg-[#22C55E]' : 'bg-[#F43F5E]'
                            }`}
                            style={{ width: `${percentRemaining}%` }}
                          />
                        </div>

                        <div className="flex items-center justify-between text-[10.5px] pt-0.5 font-mono">
                          <span
                            data-testid={`drawer-trade-timer-${t.id}`}
                            className="text-slate-300 flex items-center gap-1 font-bold tabular-nums whitespace-nowrap"
                          >
                            <Clock className="w-3 h-3 text-[#9BA3AF]" /> {secondsLeft > 0 ? formatTradeCountdown(secondsLeft) : '00:00'}
                          </span>
                          <div className="flex items-center gap-1">
                            <span
                              data-testid={`trade-locked-badge-${t.id}`}
                              className="px-1.5 py-0.5 rounded bg-slate-800/80 text-slate-300 border border-white/10 text-[8.5px] font-bold uppercase tracking-wider"
                              title="Trades are strictly locked until full expiration duration is met"
                            >
                              LOCKED
                            </span>
                            {onDoubleUp && (
                              <button
                                type="button"
                                onClick={() => onDoubleUp(t)}
                                className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/15 text-white border border-white/20 text-[9px] font-bold cursor-pointer"
                                title="Place another trade with identical parameters"
                              >
                                x2
                              </button>
                            )}
                            <span
                              className={`font-black tabular-nums ${
                                isInTheMoney ? 'text-[#22C55E]' : 'text-[#F43F5E]'
                              }`}
                            >
                              {isInTheMoney
                                ? `+$${t.potentialPayout.toFixed(2)}`
                                : `-$${t.investment.toFixed(2)}`}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center py-5 text-xs text-slate-400">
                  <Activity className="w-5 h-5 text-slate-500 mx-auto mb-1.5 opacity-60" />
                  <span>No active positions open. Tap Buy or Sell to execute an OTC trade.</span>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: CLOSED HISTORY (Quotex Ultra-Compact Style Matching Screenshot 1) */}
          {activeTab === 'history' && (
            <div data-testid="drawer-history-content">
              {closedTrades.length > 0 ? (
                <div className="space-y-2">
                  {(() => {
                    const groups = closedTrades.slice(0, 30).reduce((acc, t) => {
                      const dateStr = new Date(t.endTime || t.startTime)
                        .toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' })
                        .toUpperCase();
                      if (!acc[dateStr]) acc[dateStr] = [];
                      acc[dateStr].push(t);
                      return acc;
                    }, {} as Record<string, typeof closedTrades>);

                    return Object.entries(groups).map(([dateLabel, items]) => (
                      <div key={dateLabel} className="space-y-1">
                        {/* Date Header Pill */}
                        <div className="py-1 px-3 bg-[#11141A] border-y border-white/[0.08] flex items-center justify-center gap-2 text-[9.5px] font-mono font-bold text-[#9BA3AF] tracking-wider">
                          <span className="uppercase">{dateLabel}</span>
                          <span className="w-4 h-4 rounded-full bg-[#171B23] text-white flex items-center justify-center text-[8.5px] font-bold">
                            {items.length}
                          </span>
                        </div>

                        <div className="space-y-1">
                          {items.map((t) => {
                            const payoutRate = t.payoutPercentage || 85;
                            const snapshot = resolvePersistedTradeSettlementSnapshot({
                              status: t.status,
                              direction: t.direction,
                              strikePrice: t.strikePrice,
                              closePrice: t.closePrice,
                              settlementPrice: t.settlementPrice,
                              exitPrice: t.exit_price,
                              currentPrice: t.currentPrice,
                              rawClosePrice: t.rawClosePrice,
                              settlementAdjustmentReason: t.settlementAdjustmentReason,
                              investment: t.investment,
                              payoutPercentage: payoutRate,
                              payoutAmount: t.payoutAmount,
                              creditedAmount: t.creditedAmount,
                              potentialPayout: t.potentialPayout,
                            });
                            const isWin = snapshot.isWin;
                            const isTie = snapshot.isTie;
                            const isCall = t.direction === 'CALL';
                            const assetObj = findAssetBySymbol(t.asset);
                            const grossPayout = snapshot.grossPayout;

                            const formattedPayout = isWin
                              ? `+${grossPayout.toFixed(2)} $`
                              : isTie
                              ? `${grossPayout.toFixed(2)} $`
                              : '0.00 $';

                            return (
                              <div
                                key={t.id}
                                data-testid={`history-trade-row-${t.id}`}
                                onClick={() => onInspectClosedTrade?.(t)}
                                className="p-2 bg-[#11141A] hover:bg-[#171B23] cursor-pointer transition-colors border border-white/[0.06] rounded-lg"
                              >
                                {/* Top Line: Asset Flag + Asset Name + Expiration Duration */}
                                <div className="flex items-center justify-between text-[11px] font-bold text-white mb-1">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <AssetFlagIcon
                                      symbol={t.asset}
                                      category={assetObj?.category}
                                      flagEmoji={assetObj?.flag}
                                      size="xs"
                                    />
                                    <span className="truncate text-xs font-extrabold tracking-tight">
                                      {t.asset}
                                    </span>
                                  </div>
                                  <span className="font-mono text-[10px] text-[#9BA3AF] font-semibold shrink-0">
                                    {t.durationSeconds ? `${t.durationSeconds}s` : '00:00:05'}
                                  </span>
                                </div>

                                {/* Bottom Line: Direction Icon + Invested Amount (Left) & Return Payout Amount (Right) */}
                                <div className="flex items-center justify-between font-mono text-[11px]">
                                  <div className="flex items-center gap-1 font-bold">
                                    <span
                                      className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                                        isCall
                                          ? 'bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/40'
                                          : 'bg-[#F43F5E]/15 text-[#F43F5E] border border-[#F43F5E]/40'
                                      }`}
                                    >
                                      {isCall ? '↑' : '↓'}
                                    </span>
                                    <span className={isCall ? 'text-[#22C55E]' : 'text-[#F43F5E]'}>
                                      {t.investment} $
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`font-black text-xs tabular-nums ${
                                        isWin
                                          ? 'text-[#22C55E]'
                                          : isTie
                                          ? 'text-[#9BA3AF]'
                                          : 'text-[#F43F5E]'
                                      }`}
                                    >
                                      {formattedPayout}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ));
                  })()}
                </div>
              ) : (
                <div className="text-center py-5 text-xs text-slate-400">
                  <History className="w-5 h-5 text-slate-500 mx-auto mb-1.5 opacity-60" />
                  <span>No completed trade history on this account yet.</span>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: RISK ANALYTICS METER */}
          {activeTab === 'risk' && (
            <div data-testid="drawer-risk-content" className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3 rounded-xl bg-[#11141A] border border-white/[0.08]">
                <div className="flex items-center justify-between text-xs font-bold text-white mb-1.5">
                  <span className="flex items-center gap-1.5 text-[#F5F7FA]">
                    <ShieldAlert className="w-3.5 h-3.5 text-[#22C55E]" />
                    Daily Loss Buffer
                  </span>
                  <span className="text-[#22C55E] tabular-nums">
                    {isUnrestrictedSelfOrDemo || !account.dailyLossLimitPercent
                      ? 'NONE'
                      : `$${remainingDailyBuffer.toFixed(2)}`}
                  </span>
                </div>
                <div className="w-full h-2 bg-[#07080A] rounded-full overflow-hidden border border-white/[0.08] my-1.5">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      dailyBufferPercent > 50
                        ? 'bg-[#22C55E]'
                        : dailyBufferPercent > 25
                        ? 'bg-white/70'
                        : 'bg-[#F43F5E]'
                    }`}
                    style={{ width: `${dailyBufferPercent}%` }}
                  />
                </div>
                <div className="flex justify-between text-[10px] text-[#9BA3AF] mt-1 tabular-nums">
                  <span>
                    Limit:{' '}
                    {isUnrestrictedSelfOrDemo || !account.dailyLossLimitPercent
                      ? 'NONE'
                      : `${account.dailyLossLimitPercent}% ($${dailyLossLimitDollars.toFixed(0)})`}
                  </span>
                  <span>
                    Safety:{' '}
                    {isUnrestrictedSelfOrDemo || !account.dailyLossLimitPercent
                      ? 'NONE'
                      : `${dailyBufferPercent.toFixed(0)}%`}
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#11141A] border border-white/[0.08]">
                <div className="flex items-center justify-between text-xs font-bold text-white mb-1.5">
                  <span className="flex items-center gap-1.5 text-[#F5F7FA]">
                    <Target className="w-3.5 h-3.5 text-[#22C55E]" />
                    Profit Target
                  </span>
                  <span className="text-[#22C55E] tabular-nums">
                    {challengeTarget.isChallenge ? `${challengeTarget.targetPercent}%` : 'NONE'}
                  </span>
                </div>
                <div className="w-full h-2 bg-[#07080A] rounded-full overflow-hidden border border-white/[0.08] my-1.5">
                  <div
                    className="h-full rounded-full bg-[#22C55E] transition-all duration-300"
                    style={{ width: `${targetPercent}%` }}
                  />
                </div>
                <div className="flex justify-between text-[10px] text-[#9BA3AF] mt-1 tabular-nums">
                  <span>Profit: ${currentNetProfit.toFixed(2)}</span>
                  <span>
                    Target: {targetProfitDollars > 0 ? `$${targetProfitDollars.toFixed(0)}` : 'NONE'}
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#11141A] border border-white/[0.08]">
                <div className="flex items-center justify-between text-xs font-bold text-white mb-1.5">
                  <span className="flex items-center gap-1.5 text-[#F5F7FA]">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E]" />
                    Execution Status
                  </span>
                  <span className="text-[#22C55E]">Compliant</span>
                </div>
                <div className="space-y-1 text-[10px] text-[#F5F7FA] mt-1.5 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-[#9BA3AF]">Max Risk / Trade:</span>
                    <span className="text-[#22C55E] font-bold">
                      {isUnrestrictedSelfOrDemo ? 'NONE' : `${account.maxRiskPerTradePercent || 2}%`}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#9BA3AF]">Max Overall Loss:</span>
                    <span className="text-[#22C55E] font-bold">
                      {!isUnrestrictedSelfOrDemo && account.maxOverallLossPercent > 0
                        ? `${account.maxOverallLossPercent}%`
                        : 'NONE'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

