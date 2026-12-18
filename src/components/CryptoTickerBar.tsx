import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Trophy, TrendingUp, CalendarClock } from 'lucide-react';
import { CountryFlagIcon } from './CountryFlagIcon';
import { formatCleanLeaderboardRow } from '../utils/leaderboardEngine';
import {
  RankedDailyLeaderboardEntry,
  getUtcLeaderboardDate,
  getUtcLeaderboardDayInfo,
  fetchDailyLeaderboardEntries,
  rankDailyLeaderboardEntries,
  applyDailyLeaderboardRealtimeEvent,
  subscribeDailyLeaderboardRealtime,
} from '../utils/dailyLeaderboardSync';

export interface DailyTopTradersTickerProps {
  onSelectPair?: () => void;
  onOpenLeaderboard?: () => void;
}

export type CryptoTickerBarProps = DailyTopTradersTickerProps;

export const DailyTopTradersTicker: React.FC<DailyTopTradersTickerProps> = ({
  onSelectPair,
  onOpenLeaderboard,
}) => {
  const [traders, setTraders] = useState<RankedDailyLeaderboardEntry[]>([]);
  const [activeDayLabel, setActiveDayLabel] = useState<string>(
    () => getUtcLeaderboardDayInfo().activeDayLabel
  );
  const activeDateRef = useRef<string>(getUtcLeaderboardDate());

  const handleClick = () => {
    if (onOpenLeaderboard) onOpenLeaderboard();
    else if (onSelectPair) onSelectPair();
  };

  const loadTodayCombinedTopTraders = useCallback(async (targetDate: string) => {
    const [fundedRes, selfRes] = await Promise.all([
      fetchDailyLeaderboardEntries({
        accountType: 'funded',
        leaderboardDate: targetDate,
        limit: 15,
      }),
      fetchDailyLeaderboardEntries({
        accountType: 'self_funded',
        leaderboardDate: targetDate,
        limit: 15,
      }),
    ]);

    if (activeDateRef.current !== targetDate) return;

    const combined = [
      ...(fundedRes.ok ? fundedRes.entries : []),
      ...(selfRes.ok ? selfRes.entries : []),
    ];

    const ranked = rankDailyLeaderboardEntries(combined, {
      leaderboardDate: targetDate,
    }).slice(0, 15);

    setTraders(ranked);
  }, []);

  useEffect(() => {
    const initialDate = getUtcLeaderboardDate();
    activeDateRef.current = initialDate;
    setActiveDayLabel(getUtcLeaderboardDayInfo().activeDayLabel);

    // 1. Initial fetch from Supabase `daily_leaderboard_entries` for today's UTC date
    loadTodayCombinedTopTraders(initialDate);

    // 2. Realtime listener for active DB shifts across both Funded & Self-Funded accounts
    const unsubscribeRealtime = subscribeDailyLeaderboardRealtime({
      leaderboardDate: initialDate,
      onChange: ({ eventType, newRow, oldRow }) => {
        const currentDate = activeDateRef.current;
        const rowType = String(newRow?.account_type || oldRow?.account_type || '').toLowerCase();
        const targetType = rowType === 'self_funded' ? 'self_funded' : 'funded';

        setTraders((prev) => {
          const sameType = prev.filter((e) => e.accountType === targetType);
          const otherType = prev.filter((e) => e.accountType !== targetType);
          const result = applyDailyLeaderboardRealtimeEvent({
            currentEntries: sameType,
            eventType,
            newRow,
            oldRow,
            activeDate: currentDate,
            accountType: targetType,
          });
          if (!result.changed) return prev;
          return rankDailyLeaderboardEntries([...otherType, ...result.entries], {
            leaderboardDate: currentDate,
          }).slice(0, 15);
        });
      },
    });

    const handleLocalTradeSync = () => {
      loadTodayCombinedTopTraders(activeDateRef.current);
    };
    window.addEventListener('bft-daily-leaderboard-synced', handleLocalTradeSync);

    // 3. Automatic UTC midnight rollover detection (zero carry-over from previous day)
    const rolloverInterval = setInterval(() => {
      const nextInfo = getUtcLeaderboardDayInfo();
      setActiveDayLabel(nextInfo.activeDayLabel);
      if (nextInfo.leaderboardDate !== activeDateRef.current) {
        activeDateRef.current = nextInfo.leaderboardDate;
        setTraders([]);
        loadTodayCombinedTopTraders(nextInfo.leaderboardDate);
      }
    }, 30000);

    return () => {
      unsubscribeRealtime();
      window.removeEventListener('bft-daily-leaderboard-synced', handleLocalTradeSync);
      clearInterval(rolloverInterval);
    };
  }, [loadTodayCombinedTopTraders]);

  // Duplicate list to create a seamless infinite marquee scrolling effect
  const marqueeItems = traders.length > 0 ? [...traders, ...traders] : [];

  return (
    <div
      data-testid="daily-top-traders-ticker"
      className="w-full bg-[#0B0D10] border-b border-white/[0.08] overflow-hidden py-1.5 flex items-center text-xs relative select-none font-sans"
    >
      {/* Ticker Title Badge - Matte Dark Styling */}
      <button
        type="button"
        onClick={handleClick}
        data-testid="ticker-header-badge"
        className="hidden sm:flex items-center gap-2 px-3 py-1 bg-[#11141A] hover:bg-[#171B23] border-r border-white/[0.08] text-[10.5px] font-mono font-bold text-[#22C55E] z-10 shrink-0 transition-colors cursor-pointer"
      >
        <span className="inline-flex rounded-full h-2 w-2 bg-[#22C55E]" />
        <Trophy className="w-3.5 h-3.5 text-sky-300 shrink-0" />
        <span className="tracking-wide text-white">DAILY TOP TRADERS</span>
      </button>

      {/* Marquee Feed Area */}
      <div
        className="relative flex-1 overflow-hidden cursor-pointer"
        onClick={handleClick}
      >
        <div className="absolute left-0 top-0 bottom-0 w-6 sm:w-10 bg-gradient-to-r from-[#0B0D10] to-transparent z-10 pointer-events-none" />
        <div className="absolute right-0 top-0 bottom-0 w-6 sm:w-10 bg-gradient-to-l from-[#0B0D10] to-transparent z-10 pointer-events-none" />

        {marqueeItems.length > 0 ? (
          <div className="animate-marquee flex items-center gap-6 whitespace-nowrap">
            {marqueeItems.map((trader, index) => {
              const row = formatCleanLeaderboardRow(trader);

              return (
                <div
                  key={`${trader.accountType}-${trader.userId || trader.id}-${index}`}
                  data-testid={`trader-ticker-item-${index}`}
                  className="flex items-center gap-2.5 shrink-0 text-xs py-0.5 px-2 rounded hover:bg-white/[0.04] transition-colors"
                >
                  {/* Rank Badge */}
                  <span className="font-mono font-black text-[11px] text-sky-300 bg-sky-500/10 px-1.5 py-0.5 rounded border border-sky-400/25">
                    #{row.rank}
                  </span>

                  {/* Country Flag & ISO Code */}
                  <span className="flex items-center justify-center shrink-0">
                    <CountryFlagIcon
                      country={trader.country}
                      countryCode={trader.countryCode || trader.country_code}
                      isoCode={trader.isoCode}
                      flagEmoji={row.flag}
                      showIsoBadge={true}
                      className="w-5 h-3.5 rounded-[2px] shadow-sm border border-white/15 shrink-0 inline-block align-middle object-cover"
                    />
                  </span>

                  {/* Trader Name */}
                  <span className="font-semibold text-slate-100 truncate max-w-[120px] sm:max-w-[160px]">
                    {row.name}
                  </span>

                  {/* Account Type Pill */}
                  <span
                    className={`font-mono text-[9.5px] font-bold px-1.5 py-0.5 rounded border ${
                      trader.accountType === 'funded'
                        ? 'text-sky-300 bg-sky-500/10 border-sky-400/25'
                        : 'text-[#22C55E] bg-[#22C55E]/10 border-[#22C55E]/25'
                    }`}
                  >
                    {trader.accountType === 'funded' ? 'FUNDED' : 'SELF'}
                  </span>

                  {/* Daily P&L % */}
                  <span className="font-mono text-[10.5px] font-semibold text-slate-400 bg-white/[0.05] px-1.5 py-0.5 rounded border border-white/10 flex items-center gap-1">
                    <TrendingUp className="w-3 h-3 text-[#22C55E] inline-block shrink-0" />
                    <span>
                      {trader.dailyPnlPct >= 0 ? '+' : ''}
                      {trader.dailyPnlPct.toFixed(1)}%
                    </span>
                  </span>

                  {/* Profit Amount */}
                  <span
                    className={`font-mono font-black tabular-nums ${
                      row.isLoss ? 'text-rose-500' : 'text-[#22C55E]'
                    }`}
                  >
                    {row.profitFormatted}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex items-center justify-center sm:justify-start gap-3 px-4 py-0.5 text-[11px] font-mono text-slate-300 whitespace-nowrap overflow-hidden">
            <CalendarClock className="w-3.5 h-3.5 text-sky-300 shrink-0" />
            <span className="text-white font-semibold">{activeDayLabel}</span>
            <span className="text-slate-500">·</span>
            <span className="truncate">
              Live Funded &amp; Self-Funded Daily Leaderboard (Resets 00:00 UTC) — Click to view standings
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export const CryptoTickerBar = DailyTopTradersTicker;
