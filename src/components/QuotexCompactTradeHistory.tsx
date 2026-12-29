import React, { useState, useEffect } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Repeat,
  Activity,
  History as HistoryIcon,
  Crosshair,
} from 'lucide-react';
import { BinaryTrade } from '../types';
import { findAssetBySymbol } from '../utils/storage';
import {
  getAssetMarketState,
  getSynchronizedNowMs,
  resolveCanonicalSettlementPriceAtExpiry,
} from '../utils/priceFeedEngine';
import { liveMarketFeed } from '../utils/liveMarketFeed';
import { isTradeActiveOrOpen, resolveOptimisticTradeResult } from '../utils/supabaseTradeSync';
import { AssetFlagIcon } from './CountryFlagIcon';
import { soundEngine } from '../utils/soundEffects';
import { formatTradeCountdown } from '../utils/tradeCountdown';
import { formatTimeHHMM } from '../utils/tradeRowFormatter';
import { resolvePersistedTradeSettlementSnapshot } from '../utils/tradeSettlementMath';
import { safeFiniteNumber, safeFormatFixed } from '../utils/workspaceRecovery';

export interface QuotexCompactTradeHistoryProps {
  trades: BinaryTrade[];
  currentPrice: number;
  selectedAssetSymbol?: string;
  onDoubleUp?: (trade: BinaryTrade) => void;
  onSelectTradeForChart?: (trade: BinaryTrade) => void;
  initialTab?: 'trades' | 'history';
  onTabChange?: (tab: 'trades' | 'history') => void;
  className?: string;
}

/**
 * Formats duration seconds into HH:MM:SS format (e.g., 5s -> "00:00:05", 60s -> "00:01:00").
 */
export function formatDurationToClock(durationSeconds: number): string {
  const secs = Math.max(0, Math.floor(durationSeconds || 0));
  const hrs = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const remSecs = secs % 60;

  const hh = hrs.toString().padStart(2, '0');
  const mm = mins.toString().padStart(2, '0');
  const ss = remSecs.toString().padStart(2, '0');

  return hrs > 0 ? `${hh}:${mm}:${ss}` : `00:${mm}:${ss}`;
}

/**
 * Formats date into uppercase Quotex date string e.g. "5 NOVEMBER 24".
 */
export function formatDateGroupTitle(timestampMs: number): string {
  if (!timestampMs || !Number.isFinite(Number(timestampMs))) return 'TODAY';
  const date = new Date(Number(timestampMs));
  if (Number.isNaN(date.getTime())) return 'TODAY';
  const MONTHS = [
    'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
    'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
  ];
  const day = date.getDate();
  const month = MONTHS[date.getMonth()] || 'JANUARY';
  const year = String(date.getFullYear()).slice(-2);
  return `${day} ${month} ${year}`;
}

export const QuotexCompactTradeHistory: React.FC<QuotexCompactTradeHistoryProps> = ({
  trades = [],
  currentPrice,
  selectedAssetSymbol = 'EUR/USD (OTC)',
  onDoubleUp,
  onSelectTradeForChart,
  initialTab = 'trades',
  onTabChange,
  className = '',
}) => {
  const [activeTab, setActiveTab] = useState<'trades' | 'history'>(initialTab);
  const [expandedTradeIds, setExpandedTradeIds] = useState<Set<string>>(new Set());
  const [nowMs, setNowMs] = useState(() => getSynchronizedNowMs());

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const safeTrades = React.useMemo(
    () => (Array.isArray(trades) ? trades.filter((t): t is BinaryTrade => Boolean(t && typeof t === 'object')) : []),
    [trades]
  );

  // Periodic tick for live open trade timers (coarser on mobile to prevent scroll/list lag)
  useEffect(() => {
    const hasOpen = safeTrades.some((t) => isTradeActiveOrOpen(t));
    if (!hasOpen) return;
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    const interval = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      setNowMs(getSynchronizedNowMs());
    }, isMobile ? 1000 : 250);
    return () => clearInterval(interval);
  }, [safeTrades]);

  const activeTrades = React.useMemo(() => {
    return safeTrades.filter((t) => isTradeActiveOrOpen(t) && nowMs < safeFiniteNumber(t.endTime, 0));
  }, [safeTrades, nowMs]);

  const closedTrades = React.useMemo(() => {
    return safeTrades
      .filter((t) => !isTradeActiveOrOpen(t) || nowMs >= safeFiniteNumber(t.endTime, 0))
      .map((t) => {
        if (isTradeActiveOrOpen(t) && nowMs >= safeFiniteNumber(t.endTime, 0)) {
          const livePriceFromFeed = liveMarketFeed.getLatestPrice(t.asset);
          const tradeMarket = getAssetMarketState(t.asset);
          const fallbackPrice =
            livePriceFromFeed ??
            (t.asset === selectedAssetSymbol ? currentPrice : undefined) ??
            tradeMarket?.lastPrice ??
            (t.closePrice && t.closePrice !== t.strikePrice ? t.closePrice : undefined) ??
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
      .sort(
        (a, b) =>
          safeFiniteNumber(b.endTime || b.startTime, 0) -
          safeFiniteNumber(a.endTime || a.startTime, 0)
      );
  }, [safeTrades, nowMs, currentPrice, selectedAssetSymbol]);

  const handleSelectTab = (tab: 'trades' | 'history') => {
    soundEngine.playUiClick();
    setActiveTab(tab);
    onTabChange?.(tab);
  };

  const toggleExpandTrade = (tradeId: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    soundEngine.playUiClick();
    setExpandedTradeIds((prev) => {
      const next = new Set(prev);
      if (next.has(tradeId)) {
        next.delete(tradeId);
      } else {
        next.add(tradeId);
      }
      return next;
    });
  };

  // Group closed trades by Date Headers (e.g. "5 NOVEMBER 24")
  const dateGroups = React.useMemo(() => {
    const groups: Array<{ dateLabel: string; items: BinaryTrade[] }> = [];
    const map = new Map<string, BinaryTrade[]>();

    for (const t of closedTrades) {
      const ts = t.endTime || t.startTime || Date.now();
      const label = formatDateGroupTitle(ts);
      if (!map.has(label)) {
        map.set(label, []);
      }
      map.get(label)!.push(t);
    }

    map.forEach((items, dateLabel) => {
      groups.push({ dateLabel, items });
    });

    return groups;
  }, [closedTrades]);

  return (
    <div
      data-testid="quotex-compact-trade-panel"
      className={`flex flex-col w-full h-full bg-transparent text-[#F5F7FA] select-none font-sans overflow-hidden ${className}`}
    >
      {/* 1. Clean Underline Tabs ("Trades" | "History") */}
      <div className="grid grid-cols-2 border-b border-white/[0.08] shrink-0">
        <button
          type="button"
          data-testid="right-tab-trades"
          onClick={() => handleSelectTab('trades')}
          className={`relative py-2.5 px-2.5 text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors duration-200 whitespace-nowrap ${
            activeTab === 'trades'
              ? 'text-white font-semibold'
              : 'text-[#8B94A3] hover:text-[#D1D5DB]'
          }`}
        >
          <ArrowLeftRight className="w-3.5 h-3.5 shrink-0 opacity-85" />
          <span>Trades</span>
          <span
            data-testid="active-trades-count-pill"
            className={`min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-semibold font-mono tabular-nums inline-flex items-center justify-center ${
              activeTrades.length > 0
                ? 'bg-[#1ECB7B]/18 text-[#1ECB7B]'
                : 'bg-white/[0.07] text-[#8B94A3]'
            }`}
          >
            {activeTrades.length}
          </span>
          {activeTab === 'trades' && (
            <span
              aria-hidden="true"
              className="absolute bottom-0 inset-x-0 h-[2px] bg-[#1ECB7B]"
            />
          )}
        </button>

        <button
          type="button"
          data-testid="right-tab-history"
          onClick={() => handleSelectTab('history')}
          className={`relative py-2.5 px-2.5 text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors duration-200 whitespace-nowrap ${
            activeTab === 'history'
              ? 'text-white font-semibold'
              : 'text-[#8B94A3] hover:text-[#D1D5DB]'
          }`}
        >
          <HistoryIcon className="w-3.5 h-3.5 shrink-0 opacity-85" />
          <span>History</span>
          <span
            data-testid="closed-trades-count-pill"
            className="min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-semibold font-mono tabular-nums inline-flex items-center justify-center bg-white/[0.07] text-[#8B94A3]"
          >
            {closedTrades.length}
          </span>
          {activeTab === 'history' && (
            <span
              aria-hidden="true"
              className="absolute bottom-0 inset-x-0 h-[2px] bg-[#1ECB7B]"
            />
          )}
        </button>
      </div>

      {/* 2. Scrollable Trades Content */}
      <div className="flex-1 overflow-y-auto min-h-[120px] no-scrollbar">
        {/* ACTIVE TRADES LIST */}
        {activeTab === 'trades' && (
          <div className={activeTrades.length === 0 ? 'h-full flex items-center justify-center' : 'divide-y divide-white/[0.06]'}>
            {activeTrades.length === 0 ? (
              <div
                data-testid="empty-active-trades-msg"
                className="px-4 py-6 text-center space-y-1.5"
              >
                <Activity className="w-5 h-5 text-[#64748B] mx-auto stroke-[1.75]" />
                <div className="text-white font-semibold text-[13px] tracking-tight">
                  No Active Trades
                </div>
                <p className="text-[11px] text-[#8B94A3] leading-snug">
                  Tap Buy or Sell to enter a live position.
                </p>
              </div>
            ) : (
              activeTrades.map((t) => {
                const isExpanded = expandedTradeIds.has(t.id);
                const isCall = t.direction === 'CALL';
                const assetObj = findAssetBySymbol(t.asset);
                const tradeMarket = getAssetMarketState(t.asset);
                const livePrice =
                  t.asset === selectedAssetSymbol
                    ? currentPrice
                    : tradeMarket?.lastPrice ?? t.strikePrice;
                const isInTheMoney = isCall
                  ? livePrice > t.strikePrice
                  : livePrice < t.strikePrice;
                const secondsRemaining = Math.max(0, Math.ceil((t.endTime - nowMs) / 1000));
                const potentialPayout =
                  t.potentialPayout || (t.investment * (1 + (t.payoutPercentage || 85) / 100));
                const durationStr = t.durationSeconds
                  ? formatDurationToClock(t.durationSeconds)
                  : '00:00:05';

                return (
                  <div
                    key={t.id}
                    data-testid={`active-trade-row-${t.id}`}
                    onClick={(e) => toggleExpandTrade(t.id, e)}
                    className="px-2.5 py-2 bg-transparent hover:bg-[#171B23] cursor-pointer transition-colors"
                  >
                    {/* Top Micro-Row: Chevron + Asset Flag(s) + Asset Name + Duration */}
                    <div className="flex items-center justify-between text-[11px] font-bold text-white mb-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <button
                          type="button"
                          data-testid={`toggle-expand-${t.id}`}
                          onClick={(e) => toggleExpandTrade(t.id, e)}
                          className="p-0.5 rounded text-slate-400 hover:text-white shrink-0"
                          aria-label="Toggle active trade details"
                        >
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <AssetFlagIcon
                          symbol={t.asset}
                          category={assetObj?.category}
                          flagEmoji={assetObj?.flag}
                          size="xs"
                        />
                        <span className="truncate text-[11px] font-extrabold tracking-tight">
                          {t.asset}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-400 font-medium shrink-0 tabular-nums">
                        {durationStr}
                      </span>
                    </div>

                    {/* Bottom Micro-Row: Direction Arrow + Invested Amount (Left) & Countdown + Potential Payout (Right) */}
                    <div className="flex items-center justify-between font-mono text-[11px] pl-5">
                      <div className="flex items-center gap-1 font-bold">
                        <span className={isCall ? 'text-[#22C55E]' : 'text-[#F43F5E]'}>
                          {isCall ? '↑' : '↓'} {t.investment} $
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          data-testid={`active-trade-timer-${t.id}`}
                          className={`text-[9.5px] font-bold font-mono px-1 rounded tabular-nums whitespace-nowrap ${
                            isInTheMoney ? 'text-[#22C55E]' : 'text-[#F43F5E]'
                          }`}
                        >
                          {secondsRemaining > 0 ? formatTradeCountdown(secondsRemaining) : 'EXP'}
                        </span>
                        <span
                          data-testid={`active-trade-payout-${t.id}`}
                          className={`font-black text-xs tabular-nums ${
                            isInTheMoney ? 'text-[#22C55E]' : 'text-[#F43F5E]'
                          }`}
                        >
                          {isInTheMoney ? `+$${safeFormatFixed(potentialPayout, 2, '0.00')}` : '0.00 $'}
                        </span>
                      </div>
                    </div>

                    {/* Expanded Detail Box */}
                    {isExpanded && (
                      <div
                        data-testid={`active-trade-details-${t.id}`}
                        className="mt-2 pt-2 border-t border-white/[0.08] bg-[#11141A] rounded-lg p-2.5 text-[10px] font-mono space-y-1.5 text-[#9BA3AF]"
                      >
                        <div className="flex items-center justify-between">
                          <span>Strike (Entry):</span>
                          <span className="text-white font-bold">
                            {safeFormatFixed(t.strikePrice, assetObj?.pipDecimals ?? 2, '--')}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span>Live Price:</span>
                          <span
                            className={`font-bold ${
                              isInTheMoney ? 'text-[#22C55E]' : 'text-[#F43F5E]'
                            }`}
                          >
                            {safeFormatFixed(livePrice, assetObj?.pipDecimals ?? 2, '--')}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span>Payout Rate:</span>
                          <span className="text-[#22C55E] font-bold">
                            {t.payoutPercentage || 85}%
                          </span>
                        </div>
                        {onDoubleUp && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              soundEngine.playUiClick();
                              onDoubleUp(t);
                            }}
                            className="w-full mt-1.5 py-1 px-2 rounded bg-white/[0.08] hover:bg-white/[0.15] text-white font-bold text-[10px] flex items-center justify-center gap-1 cursor-pointer border border-white/[0.1]"
                          >
                            <Repeat className="w-3 h-3 text-[#22C55E]" />
                            <span>Repeat Trade (x2)</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* CLOSED TRADE HISTORY LIST */}
        {activeTab === 'history' && (
          <div className={closedTrades.length === 0 ? 'h-full flex items-center justify-center' : ''}>
            {closedTrades.length === 0 ? (
              <div
                data-testid="empty-closed-trades-msg"
                className="px-4 py-6 text-center space-y-1.5"
              >
                <HistoryIcon className="w-5 h-5 text-[#64748B] mx-auto stroke-[1.75]" />
                <div className="text-white font-semibold text-[13px] tracking-tight">
                  No Trade History
                </div>
                <p className="text-[11px] text-[#8B94A3] leading-snug">
                  Completed trades will appear here grouped by date.
                </p>
              </div>
            ) : (
              dateGroups.map(({ dateLabel, items }) => (
                <div key={dateLabel} className="space-y-0">
                  {/* Date Header */}
                  <div className="py-1.5 px-3 bg-[#0d1016] border-y border-white/[0.07] flex items-center justify-center gap-2 text-[9.5px] font-mono font-semibold text-[#8B94A3] tracking-wider tabular-nums">
                    <span className="uppercase">{dateLabel}</span>
                    <span className="min-w-[16px] h-4 px-1 rounded-full bg-white/[0.07] text-[#CBD5E1] flex items-center justify-center text-[8.5px] font-semibold">
                      {items.length}
                    </span>
                  </div>

                  {/* Compact Trade Items */}
                  <div className="divide-y divide-white/[0.06]">
                    {items.map((t) => {
                      const payoutRate = t.payoutPercentage || 85;
                      const snapshot = resolvePersistedTradeSettlementSnapshot({
                        status: t.status,
                        direction: t.direction,
                        strikePrice: safeFiniteNumber(t.strikePrice, 0),
                        closePrice: t.closePrice,
                        settlementPrice: t.settlementPrice,
                        exitPrice: t.exit_price,
                        currentPrice: t.currentPrice,
                        rawClosePrice: t.rawClosePrice,
                        settlementAdjustmentReason: t.settlementAdjustmentReason,
                        investment: safeFiniteNumber(t.investment, 0),
                        payoutPercentage: payoutRate,
                        payoutAmount: t.payoutAmount,
                        creditedAmount: t.creditedAmount,
                        potentialPayout: t.potentialPayout,
                      });
                      const isWin = snapshot.isWin;
                      const isTie = snapshot.isTie;
                      const isCall = t.direction === 'CALL';
                      const isExpanded = expandedTradeIds.has(t.id);
                      const assetObj = findAssetBySymbol(t.asset);
                      const exitPrice = snapshot.exitPrice;
                      const grossPayout = snapshot.grossPayout;

                      const formattedPayout = isWin
                        ? `+${safeFormatFixed(grossPayout, 2, '0.00')} $`
                        : isTie
                        ? `${safeFormatFixed(grossPayout, 2, '0.00')} $`
                        : '0.00 $';

                      const durationStr = t.durationSeconds
                        ? formatDurationToClock(t.durationSeconds)
                        : '00:00:05';

                      return (
                        <div
                          key={t.id}
                          data-testid={`history-trade-row-${t.id}`}
                          onClick={(e) => {
                            onSelectTradeForChart?.(t);
                            toggleExpandTrade(t.id, e);
                          }}
                          className="px-2.5 py-2 bg-transparent hover:bg-[#171B23] cursor-pointer transition-colors"
                        >
                          {/* Top Micro-Row: Chevron + Asset Flag(s) + Asset Name + Duration */}
                          <div className="flex items-center justify-between text-[11px] font-bold text-white mb-0.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <button
                                type="button"
                                data-testid={`toggle-history-expand-${t.id}`}
                                onClick={(e) => toggleExpandTrade(t.id, e)}
                                className="p-0.5 rounded text-slate-400 hover:text-white shrink-0"
                                aria-label="Toggle trade history details"
                              >
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>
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
                            <span className="font-mono text-[10.5px] text-slate-400 font-medium shrink-0">
                              {durationStr}
                            </span>
                          </div>

                          {/* Bottom Micro-Row: Direction Arrow + Invested Amount (Left) & Payout / Outcome (Right) */}
                          <div className="flex items-center justify-between font-mono text-[11px] pl-5">
                            <div className="flex items-center gap-1 font-bold">
                              <span className={isCall ? 'text-[#22C55E]' : 'text-[#F43F5E]'}>
                                {isCall ? '↑' : '↓'} {t.investment} $
                              </span>
                            </div>

                            <div className="flex items-center gap-2">
                              <span
                                data-testid={`history-trade-payout-${t.id}`}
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

                          {/* Expanded Detail Box */}
                          {isExpanded && (
                            <div
                              data-testid={`history-trade-details-${t.id}`}
                              className="mt-2 pt-2 border-t border-white/[0.08] bg-[#11141A] rounded-lg p-2.5 text-[10px] font-mono space-y-1.5 text-[#9BA3AF]"
                            >
                              <div className="flex items-center justify-between">
                                <span>Strike (Entry):</span>
                                <span className="text-white font-bold">
                                  {safeFormatFixed(t.strikePrice, assetObj?.pipDecimals ?? 2, '--')}
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span>Exit (Close):</span>
                                <span
                                  className={`font-bold ${
                                    isWin
                                      ? 'text-[#22C55E]'
                                      : isTie
                                      ? 'text-[#9BA3AF]'
                                      : 'text-[#F43F5E]'
                                  }`}
                                >
                                  {safeFormatFixed(exitPrice, assetObj?.pipDecimals ?? 2, '--')}
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span>Payout Rate:</span>
                                <span className="text-[#22C55E] font-bold">{payoutRate}%</span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span>Outcome:</span>
                                <span
                                  className={`px-1.5 py-0.2 rounded text-[8.5px] font-black uppercase tracking-wider ${
                                    isWin
                                      ? 'bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/35'
                                      : isTie
                                      ? 'bg-white/10 text-[#F5F7FA] border border-white/20'
                                      : 'bg-[#F43F5E]/15 text-[#F43F5E] border border-[#F43F5E]/35'
                                  }`}
                                >
                                  {isWin ? 'WIN' : isTie ? 'TIE' : 'LOSS'}
                                </span>
                              </div>
                              {snapshot.hasDirectionOutcomeMismatch && snapshot.adjustmentReason && (
                                <div
                                  data-testid={`history-settlement-note-${t.id}`}
                                  className="flex items-center justify-between text-[9.5px] text-amber-300/90"
                                >
                                  <span>Settlement Note:</span>
                                  <span>
                                    {snapshot.adjustmentReason === 'atm_tie_house_settlement'
                                      ? 'ATM Tie (House Rule)'
                                      : 'Spread / Slippage Adj.'}
                                  </span>
                                </div>
                              )}
                              <div className="flex items-center justify-between">
                                <span>Order Time:</span>
                                <span className="text-slate-300 font-mono tabular-nums">
                                  {formatTimeHHMM(t.startTime)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span>Expiration Time:</span>
                                <span className="text-slate-300 font-mono tabular-nums">
                                  {formatTimeHHMM(t.endTime)}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 pt-1">
                                {onDoubleUp && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      soundEngine.playUiClick();
                                      onDoubleUp(t);
                                    }}
                                    className="flex-1 py-1 px-2 rounded bg-white/[0.08] hover:bg-white/[0.15] text-white font-bold text-[10px] flex items-center justify-center gap-1 cursor-pointer border border-white/[0.1]"
                                  >
                                    <Repeat className="w-3 h-3 text-[#22C55E]" />
                                    <span>Repeat (x2)</span>
                                  </button>
                                )}
                                {onSelectTradeForChart && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      soundEngine.playUiClick();
                                      onSelectTradeForChart(t);
                                    }}
                                    className="flex-1 py-1 px-2 rounded bg-[#22C55E]/15 hover:bg-[#22C55E]/25 text-[#22C55E] font-bold text-[10px] flex items-center justify-center gap-1 cursor-pointer border border-[#22C55E]/30"
                                  >
                                    <Crosshair className="w-3 h-3" />
                                    <span>On Chart</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
