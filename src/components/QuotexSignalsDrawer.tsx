import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  X,
  TrendingUp,
  TrendingDown,
  Zap,
  RefreshCw,
} from 'lucide-react';
import { AssetInfo } from '../types';
import { DEFAULT_ASSETS } from '../utils/storage';
import { soundEngine } from '../utils/soundEffects';
import { AssetFlagIcon } from './CountryFlagIcon';
import {
  type BFTSignalItem,
  type SignalFilter,
  filterBftSignals,
  formatSignalIndicatorLine,
  pulseSignalConfidence,
  resolveSignalAsset,
} from '../utils/signalsHelpers';

export type { BFTSignalItem };

const INITIAL_BFT_SIGNALS: BFTSignalItem[] = [
  {
    id: 'BFT-SIG-01',
    symbol: 'EUR/USD (OTC)',
    direction: 'CALL',
    timeframe: '1m',
    durationSeconds: 60,
    confidence: 93.4,
    strength: 'Ultra',
    volatilityIndex: 'Low (Ideal Scalp)',
    indicator: 'RSI Oversold (27.2) • MACD Golden Crossover',
    aiRationale: 'Multi-timeframe momentum convergence at key support.',
    createdAgo: 'Just now',
  },
  {
    id: 'BFT-SIG-02',
    symbol: 'AUD/CAD (OTC)',
    direction: 'PUT',
    timeframe: '1m',
    durationSeconds: 60,
    confidence: 89.8,
    strength: 'High',
    volatilityIndex: 'Medium (Trend Reversal)',
    indicator: 'Bollinger Upper Rejection • Bearish Exhaustion Wick',
    aiRationale: 'Resistance ceiling confirmed by failed breakout wicks.',
    createdAgo: '1m ago',
  },
  {
    id: 'BFT-SIG-03',
    symbol: 'GBP/JPY (OTC)',
    direction: 'CALL',
    timeframe: '3m',
    durationSeconds: 180,
    confidence: 91.5,
    strength: 'Ultra',
    volatilityIndex: 'High Momentum',
    indicator: 'EMA (9) > SMA (14) • Heikin-Ashi Green Trend',
    aiRationale: 'Breakout above 194.30 with institutional order flow.',
    createdAgo: '2m ago',
  },
  {
    id: 'BFT-SIG-04',
    symbol: 'BTC/USD (OTC)',
    direction: 'CALL',
    timeframe: '5m',
    durationSeconds: 300,
    confidence: 87.2,
    strength: 'Strong',
    volatilityIndex: 'High Volatility',
    indicator: 'Bullish Engulfing • Support Volume Spike',
    aiRationale: 'Algorithmic accumulation detected on 5m timeframe.',
    createdAgo: '3m ago',
  },
  {
    id: 'BFT-SIG-05',
    symbol: 'USD/JPY (OTC)',
    direction: 'PUT',
    timeframe: '1m',
    durationSeconds: 60,
    confidence: 90.1,
    strength: 'Ultra',
    volatilityIndex: 'Medium Volatility',
    indicator: 'RSI Overbought (78.9) • Bearish Divergence',
    aiRationale: 'Mean-reversion wave expected after liquidity sweep.',
    createdAgo: '4m ago',
  },
  {
    id: 'BFT-SIG-06',
    symbol: 'XAU/USD (OTC)',
    direction: 'CALL',
    timeframe: '2m',
    durationSeconds: 120,
    confidence: 94.6,
    strength: 'Ultra',
    volatilityIndex: 'Surge Momentum',
    indicator: 'Institutional Bid • Fibonacci 61.8% Bounce',
    aiRationale: 'Liquidity shelf defense with upside continuation.',
    createdAgo: 'Just now',
  },
];

interface QuotexSignalsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onApplySignal: (asset: AssetInfo, direction: 'CALL' | 'PUT', durationSeconds: number) => void;
}

export const QuotexSignalsDrawer: React.FC<QuotexSignalsDrawerProps> = ({
  isOpen,
  onClose,
  onApplySignal,
}) => {
  const [signals, setSignals] = useState<BFTSignalItem[]>(INITIAL_BFT_SIGNALS);
  const [filter, setFilter] = useState<SignalFilter>('ALL');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleRefresh = () => {
    soundEngine.playUiClick();
    setIsRefreshing(true);
    setTimeout(() => {
      setSignals((prev) => pulseSignalConfidence(prev));
      setIsRefreshing(false);
    }, 360);
  };

  const filteredSignals = filterBftSignals(signals, filter);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="signals-drawer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 md:absolute md:inset-y-0 md:left-14 md:right-0 z-50 md:z-40 flex items-stretch justify-start bg-black/55 font-sans overflow-hidden select-none"
          onClick={onClose}
        >
          <motion.div
            key="signals-drawer-panel"
            data-testid="quotex-signals-drawer"
            initial={{ x: '-100%', opacity: 0.92 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '-100%', opacity: 0.92 }}
            transition={{ type: 'tween', duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:w-[328px] md:w-[336px] h-full bg-[#090b0f] border-r border-white/10 shadow-[12px_0_36px_rgba(0,0,0,0.65)] flex flex-col will-change-transform"
          >
            {/* Slim Matte-Dark Header */}
            <div className="px-3.5 py-2.5 bg-[#0d1016] border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                />
                <h3 className="text-[13px] font-semibold tracking-tight text-[#F5F7FA] truncate">
                  BFT Trading Signals
                </h3>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={handleRefresh}
                  aria-label="Refresh signals"
                  title="Refresh signals"
                  className="w-7 h-7 rounded-md border border-transparent hover:border-white/10 hover:bg-white/[0.05] text-slate-400 hover:text-white flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-150 hover:scale-[1.04] active:scale-95 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      isRefreshing ? 'animate-spin text-emerald-400' : ''
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playUiClick();
                    onClose();
                  }}
                  aria-label="Close signals panel"
                  title="Close"
                  className="w-7 h-7 rounded-md border border-transparent hover:border-white/10 hover:bg-white/[0.05] text-slate-400 hover:text-white flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-150 hover:scale-[1.04] active:scale-95 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Compact Summary Strip */}
            <div className="px-3.5 py-1.5 bg-[#090b0f] border-b border-white/[0.07] flex items-center justify-between text-[11px] font-mono tabular-nums">
              <span className="text-emerald-400 font-medium">
                91.2% Backtested Win Rate
              </span>
              <span className="text-slate-400">Real-Time OTC</span>
            </div>

            {/* Compact Filter Strip */}
            <div
              role="tablist"
              aria-label="Filter trading signals"
              className="px-3.5 py-2 bg-[#0b0e13] border-b border-white/10 grid grid-cols-3 gap-1.5"
            >
              {(['ALL', 'CALL', 'PUT'] as const).map((t) => {
                const isActive = filter === t;
                const activeClasses =
                  t === 'PUT'
                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
                return (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      soundEngine.playUiClick();
                      setFilter(t);
                    }}
                    className={`h-7 px-2 rounded-md border text-[11px] font-medium whitespace-nowrap transition-[transform,opacity,background-color,border-color,color] duration-150 hover:-translate-y-[0.5px] active:scale-[0.98] cursor-pointer ${
                      isActive
                        ? activeClasses
                        : 'bg-[#11151d] text-slate-400 border-white/10 hover:text-slate-200 hover:border-white/20 hover:bg-white/[0.04]'
                    }`}
                  >
                    {t === 'ALL'
                      ? 'All Signals'
                      : t === 'CALL'
                      ? 'Calls (Up)'
                      : 'Puts (Down)'}
                  </button>
                );
              })}
            </div>

            {/* Compact Signal Cards Feed */}
            <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-2">
              {filteredSignals.map((sig) => {
                const asset = resolveSignalAsset(sig.symbol, DEFAULT_ASSETS);
                const isCall = sig.direction === 'CALL';
                const indicatorLine = formatSignalIndicatorLine(sig.indicator);

                return (
                  <div
                    key={sig.id}
                    data-testid={`signal-card-${sig.id}`}
                    className="px-3 py-2.5 rounded-lg bg-[#10131a] border border-white/10 hover:border-white/20 hover:bg-[#131720] transition-[transform,opacity,background-color,border-color] duration-150 hover:-translate-y-[1px] space-y-2 will-change-transform"
                  >
                    {/* Top Row: Asset + Payout + Timestamp */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <AssetFlagIcon
                          symbol={asset.symbol}
                          category={asset.category}
                          flagEmoji={asset.flag}
                          size="xs"
                        />
                        <span className="text-[12.5px] font-semibold text-[#F5F7FA] tracking-tight truncate">
                          {sig.symbol}
                        </span>
                        <span className="px-1.5 py-[1px] rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 font-mono text-[10px] font-semibold tabular-nums shrink-0">
                          +{asset.payout}%
                        </span>
                      </div>
                      <span className="text-[10.5px] text-slate-400 font-mono tabular-nums whitespace-nowrap shrink-0">
                        {sig.createdAgo}
                      </span>
                    </div>

                    {/* Middle Row: Direction Pill + Timeframe | Confidence */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-[2px] rounded border text-[10.5px] font-semibold tracking-tight whitespace-nowrap ${
                            isCall
                              ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                              : 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                          }`}
                        >
                          {isCall ? (
                            <TrendingUp className="w-3 h-3 stroke-[2.5]" />
                          ) : (
                            <TrendingDown className="w-3 h-3 stroke-[2.5]" />
                          )}
                          <span>{isCall ? 'CALL (UP)' : 'PUT (DOWN)'}</span>
                        </span>
                        <span className="text-[11px] font-mono text-slate-300 tabular-nums">
                          {sig.timeframe}
                        </span>
                      </div>

                      <div className="text-[11px] font-mono tabular-nums whitespace-nowrap">
                        <span className="font-semibold text-emerald-400">
                          {sig.confidence.toFixed(1)}%
                        </span>{' '}
                        <span className="text-slate-400 font-sans">Confidence</span>
                      </div>
                    </div>

                    {/* Single Concise Indicator Line (No nested box) */}
                    <div className="pt-1.5 border-t border-white/[0.06] text-[11px] text-slate-400 truncate">
                      {indicatorLine}
                    </div>

                    {/* Sleek Action Button */}
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onApplySignal(asset, sig.direction, sig.durationSeconds);
                        onClose();
                      }}
                      className={`w-full h-8 px-3 rounded-md border text-[11.5px] font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-[transform,opacity,background-color,border-color] duration-150 hover:opacity-95 active:scale-[0.985] cursor-pointer ${
                        isCall
                          ? 'bg-emerald-500/[0.14] hover:bg-emerald-500/[0.22] text-emerald-300 border-emerald-500/30 hover:border-emerald-500/50'
                          : 'bg-rose-500/[0.12] hover:bg-rose-500/[0.2] text-rose-300 border-rose-500/30 hover:border-rose-500/50'
                      }`}
                    >
                      <Zap className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        Trade Signal ({sig.direction} {sig.timeframe})
                      </span>
                    </button>
                  </div>
                );
              })}

              {filteredSignals.length === 0 && (
                <div className="py-10 text-center text-xs text-slate-400">
                  No signals match this filter.
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
