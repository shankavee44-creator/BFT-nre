import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Trophy,
  HelpCircle,
  ChevronDown,
  ChevronUp,
  CalendarClock,
  Award,
  Wallet,
  Radio,
} from 'lucide-react';
import { soundEngine } from '../utils/soundEffects';
import { CountryFlagIcon } from './CountryFlagIcon';
import { supabase } from '../utils/supabase';
import {
  LeaderboardTrader,
  LeaderboardTabCategory,
  formatDailyProfitLoss,
  formatCleanLeaderboardRow,
  resolveLeaderboardDisplayName,
  LeaderboardDisplayNameProfile,
} from '../utils/leaderboardEngine';
import {
  DailyLeaderboardAccountType,
  RankedDailyLeaderboardEntry,
  getUtcLeaderboardDayInfo,
  computeUserDailyLeaderboardStats,
  resolveLiveUserDailyStanding,
  applyDailyLeaderboardRealtimeEvent,
  fetchDailyLeaderboardEntries,
  upsertDailyLeaderboardEntryInSupabase,
  subscribeDailyLeaderboardRealtime,
} from '../utils/dailyLeaderboardSync';

export type { LeaderboardTrader, LeaderboardTabCategory };

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface QuotexLeaderboardModalProps {
  isOpen: boolean;
  onClose: () => void;
  userProfit?: number;
  weeklyTradesCount?: number;
  userName?: string;
  userProfile?: (LeaderboardDisplayNameProfile & { id?: string }) | null;
  userCountry?: string;
  userCountryIso?: string;
  userAccountId?: string;
  activeAccount?: any;
  accounts?: any[];
  trades?: any[];
  defaultTab?: LeaderboardTabCategory;
}

export const QuotexLeaderboardModal: React.FC<QuotexLeaderboardModalProps> = ({
  isOpen,
  onClose,
  userName = 'Trader',
  userProfile,
  userCountry = 'Sri Lanka',
  userCountryIso = 'LK',
  userAccountId = 'ACTIVE',
  activeAccount,
  accounts = [],
  trades = [],
  defaultTab = 'funded',
}) => {
  const [activeTab, setActiveTab] = useState<DailyLeaderboardAccountType>(defaultTab);
  const [fundedEntries, setFundedEntries] = useState<RankedDailyLeaderboardEntry[]>([]);
  const [selfFundedEntries, setSelfFundedEntries] = useState<RankedDailyLeaderboardEntry[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [showHowItWorks, setShowHowItWorks] = useState<boolean>(false);
  const [lastUpdatedTraderId, setLastUpdatedTraderId] = useState<string | null>(null);
  const [dayInfo, setDayInfo] = useState(() => getUtcLeaderboardDayInfo());
  const [resolvedUserId, setResolvedUserId] = useState<string | null>(() => {
    const candidate = String(userProfile?.id || '').trim();
    return UUID_REGEX.test(candidate) ? candidate : null;
  });

  const activeDateRef = useRef<string>(dayInfo.leaderboardDate);
  const lastSyncedSignatureRef = useRef<string>('');
  const highlightTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const displayUserName = resolveLeaderboardDisplayName({
    userName,
    userProfile,
  });

  const resolvedUserCountry =
    userCountry === 'United States' ? 'Sri Lanka' : userCountry || 'Sri Lanka';

  // Keep resolvedUserId synced with userProfile or active Supabase auth session
  useEffect(() => {
    const profileId = String(userProfile?.id || '').trim();
    if (UUID_REGEX.test(profileId)) {
      setResolvedUserId(profileId);
      return;
    }
    let cancelled = false;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (cancelled) return;
        const sessionId = String(data?.session?.user?.id || '').trim();
        if (UUID_REGEX.test(sessionId)) {
          setResolvedUserId(sessionId);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userProfile?.id, isOpen]);

  const loadDailyLeaderboardsForDate = useCallback(
    async (targetDate: string, userId: string | null, showSpinner = false) => {
      if (showSpinner) setIsLoading(true);
      try {
        const [fundedRes, selfRes] = await Promise.all([
          fetchDailyLeaderboardEntries({
            accountType: 'funded',
            leaderboardDate: targetDate,
            currentUserId: userId,
          }),
          fetchDailyLeaderboardEntries({
            accountType: 'self_funded',
            leaderboardDate: targetDate,
            currentUserId: userId,
          }),
        ]);

        // Guard against stale async responses if UTC midnight rolled over mid-fetch
        if (activeDateRef.current !== targetDate) return;

        if (fundedRes.ok) {
          setFundedEntries(fundedRes.entries);
        } else if (fundedRes.missingTable) {
          setFundedEntries([]);
        }

        if (selfRes.ok) {
          setSelfFundedEntries(selfRes.entries);
        } else if (selfRes.missingTable) {
          setSelfFundedEntries([]);
        }
      } finally {
        if (showSpinner) setIsLoading(false);
      }
    },
    []
  );

  // Fetch today's UTC entries, subscribe to Supabase Realtime, and handle automatic UTC midnight rollover
  useEffect(() => {
    if (!isOpen) return;

    const freshDay = getUtcLeaderboardDayInfo();
    setDayInfo(freshDay);
    activeDateRef.current = freshDay.leaderboardDate;

    loadDailyLeaderboardsForDate(freshDay.leaderboardDate, resolvedUserId, true);

    const unsubscribeRealtime = subscribeDailyLeaderboardRealtime({
      leaderboardDate: freshDay.leaderboardDate,
      onChange: ({ eventType, newRow, oldRow }) => {
        const currentDate = activeDateRef.current;

        setFundedEntries((prev) => {
          const result = applyDailyLeaderboardRealtimeEvent({
            currentEntries: prev,
            eventType,
            newRow,
            oldRow,
            activeDate: currentDate,
            accountType: 'funded',
            currentUserId: resolvedUserId,
          });
          if (result.changed && result.updatedEntryId) {
            setLastUpdatedTraderId(result.updatedEntryId);
            if (highlightTimeoutRef.current) clearTimeout(highlightTimeoutRef.current);
            highlightTimeoutRef.current = setTimeout(() => setLastUpdatedTraderId(null), 2200);
          }
          return result.changed ? result.entries : prev;
        });

        setSelfFundedEntries((prev) => {
          const result = applyDailyLeaderboardRealtimeEvent({
            currentEntries: prev,
            eventType,
            newRow,
            oldRow,
            activeDate: currentDate,
            accountType: 'self_funded',
            currentUserId: resolvedUserId,
          });
          if (result.changed && result.updatedEntryId) {
            setLastUpdatedTraderId(result.updatedEntryId);
            if (highlightTimeoutRef.current) clearTimeout(highlightTimeoutRef.current);
            highlightTimeoutRef.current = setTimeout(() => setLastUpdatedTraderId(null), 2200);
          }
          return result.changed ? result.entries : prev;
        });
      },
    });

    const handleLocalTradeSyncEvent = () => {
      loadDailyLeaderboardsForDate(activeDateRef.current, resolvedUserId, false);
    };
    window.addEventListener('bft-daily-leaderboard-synced', handleLocalTradeSyncEvent);

    // Automatic UTC midnight rollover check + live countdown refresh
    const rolloverInterval = setInterval(() => {
      const nextDayInfo = getUtcLeaderboardDayInfo();
      setDayInfo(nextDayInfo);

      if (nextDayInfo.leaderboardDate !== activeDateRef.current) {
        activeDateRef.current = nextDayInfo.leaderboardDate;
        lastSyncedSignatureRef.current = '';
        // Fresh trading day: zero carry-over from previous UTC day
        setFundedEntries([]);
        setSelfFundedEntries([]);
        loadDailyLeaderboardsForDate(nextDayInfo.leaderboardDate, resolvedUserId, false);
      }
    }, 15000);

    return () => {
      unsubscribeRealtime();
      window.removeEventListener('bft-daily-leaderboard-synced', handleLocalTradeSyncEvent);
      clearInterval(rolloverInterval);
      if (highlightTimeoutRef.current) {
        clearTimeout(highlightTimeoutRef.current);
        highlightTimeoutRef.current = null;
      }
    };
  }, [isOpen, resolvedUserId, loadDailyLeaderboardsForDate]);

  // Compute strictly today-only (UTC) user daily stats for the active tab (zero carry-over from prior days)
  const localUserStats = useMemo(() => {
    return computeUserDailyLeaderboardStats({
      accountType: activeTab,
      trades,
      accounts,
      activeAccount,
      nowMs: dayInfo.dayStartUtcMs + dayInfo.elapsedMsSinceReset,
    });
  }, [activeTab, trades, accounts, activeAccount, dayInfo.dayStartUtcMs, dayInfo.elapsedMsSinceReset]);

  const activeDbEntries = activeTab === 'funded' ? fundedEntries : selfFundedEntries;

  // Merge user's today trades into today's live ranked list so their position is always accurate
  const userStanding = useMemo(() => {
    return resolveLiveUserDailyStanding({
      entries: activeDbEntries,
      userId: resolvedUserId,
      displayName: displayUserName,
      country: resolvedUserCountry,
      countryCode: userCountryIso,
      accountType: activeTab,
      leaderboardDate: dayInfo.leaderboardDate,
      localStats: localUserStats,
    });
  }, [
    activeDbEntries,
    resolvedUserId,
    displayUserName,
    resolvedUserCountry,
    userCountryIso,
    activeTab,
    dayInfo.leaderboardDate,
    localUserStats,
  ]);

  // Upsert current user's today stats into `public.daily_leaderboard_entries` when they have settled trades today
  useEffect(() => {
    if (!isOpen || !resolvedUserId || localUserStats.tradesCount <= 0) return;

    const signature = `${resolvedUserId}:${activeTab}:${dayInfo.leaderboardDate}:${localUserStats.dailyPnl}:${localUserStats.tradesCount}:${localUserStats.winsCount}`;
    if (lastSyncedSignatureRef.current === signature) return;
    lastSyncedSignatureRef.current = signature;

    upsertDailyLeaderboardEntryInSupabase({
      userId: resolvedUserId,
      userProfile,
      displayName: displayUserName,
      country: resolvedUserCountry,
      countryCode: userCountryIso,
      accountType: activeTab,
      leaderboardDate: dayInfo.leaderboardDate,
      dailyPnl: localUserStats.dailyPnl,
      dailyPnlPct: localUserStats.dailyPnlPct,
      tradesCount: localUserStats.tradesCount,
      winsCount: localUserStats.winsCount,
    })
      .then((res) => {
        if (!res.ok) {
          lastSyncedSignatureRef.current = '';
        }
      })
      .catch(() => {
        lastSyncedSignatureRef.current = '';
      });
  }, [
    isOpen,
    resolvedUserId,
    activeTab,
    dayInfo.leaderboardDate,
    localUserStats.dailyPnl,
    localUserStats.dailyPnlPct,
    localUserStats.tradesCount,
    localUserStats.winsCount,
    userProfile,
    displayUserName,
    resolvedUserCountry,
    userCountryIso,
  ]);

  const userPnlFormatted = formatDailyProfitLoss(userStanding.dailyPnl);
  const displayedTraders = userStanding.rankedEntries;

  if (!isOpen) return null;

  const modalContent = (
    <div
      className="fixed inset-0 top-0 z-[100] flex items-start sm:items-center justify-center pt-0 mt-0 p-0 sm:p-4 bg-black/90 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        data-testid="quotex-leaderboard-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-2xl rounded-none sm:rounded-2xl bg-[#0B0D10] border-0 sm:border border-white/[0.08] overflow-hidden flex flex-col h-[100dvh] max-h-[100dvh] sm:h-auto sm:max-h-[92dvh] pt-0 mt-0 font-sans text-[#F5F7FA] select-none shadow-2xl"
      >
        {/* 1. Header Bar */}
        <div className="px-3.5 py-2.5 sm:px-5 sm:py-3.5 bg-[#11141A] border-b border-white/[0.08] flex items-center justify-between shrink-0 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/30 flex items-center justify-center text-[#22C55E] shrink-0">
              <Trophy className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <h3
                  data-testid="leaderboard-modal-title"
                  className="text-xs sm:text-base font-bold font-display text-white leading-tight truncate"
                >
                  {activeTab === 'funded'
                    ? 'Daily Funded Traders'
                    : 'Daily Self-Funded Traders'}
                </h3>
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#22C55E]/15 border border-[#22C55E]/30 text-[#22C55E] font-mono text-[9px] font-bold shrink-0">
                  <Radio className="w-2.5 h-2.5" />
                  LIVE
                </span>
              </div>
              <div
                data-testid="leaderboard-weekly-reset"
                className="text-[9.5px] sm:text-[10.5px] font-mono text-[#9BA3AF] flex items-center gap-1 leading-tight truncate mt-0.5"
              >
                <CalendarClock className="w-3 h-3 shrink-0 text-[#22C55E]" />
                <span data-testid="leaderboard-utc-reset" className="truncate">
                  {dayInfo.resetScheduleLabel}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            data-testid="close-leaderboard-btn"
            onClick={() => {
              soundEngine.playUiClick();
              onClose();
            }}
            aria-label="Close Leaderboard"
            className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.08] text-[#9BA3AF] hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 2. Distinct Two-Tab Switcher: [ Funded Traders | Self-Funded Traders ] */}
        <div className="px-3.5 pt-2.5 pb-2 sm:px-5 bg-[#0B0D10] border-b border-white/[0.08] shrink-0">
          <div
            role="tablist"
            aria-label="Leaderboard Tabs"
            className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#11141A] border border-white/[0.08]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'funded'}
              data-testid="tab-funded-leaderboard"
              onClick={() => {
                soundEngine.playUiClick();
                setActiveTab('funded');
              }}
              className={`py-2 px-3 rounded-lg font-bold text-xs sm:text-[13px] flex items-center justify-center gap-2 transition-all cursor-pointer ${
                activeTab === 'funded'
                  ? 'bg-[#22C55E] text-[#07080A] font-black'
                  : 'text-[#9BA3AF] hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <Award className="w-3.5 h-3.5 shrink-0" />
              <span>Funded Traders</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'self_funded'}
              data-testid="tab-self-funded-leaderboard"
              onClick={() => {
                soundEngine.playUiClick();
                setActiveTab('self_funded');
              }}
              className={`py-2 px-3 rounded-lg font-bold text-xs sm:text-[13px] flex items-center justify-center gap-2 transition-all cursor-pointer ${
                activeTab === 'self_funded'
                  ? 'bg-[#22C55E] text-[#07080A] font-black'
                  : 'text-[#9BA3AF] hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <Wallet className="w-3.5 h-3.5 shrink-0" />
              <span>Self-Funded Traders</span>
            </button>
          </div>
        </div>

        {/* 3. Dedicated "Your Position" Personal Standing Card (Mobile-Safe Header Preserved) */}
        <div
          data-testid="leaderboard-user-position-card"
          className="px-3.5 py-2.5 sm:px-5 sm:py-3 bg-[#0e111a] border-b border-white/10 shrink-0 space-y-2"
        >
          <div className="flex items-center justify-between gap-2 sm:gap-3 text-[11px] sm:text-xs">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-hidden">
              <CountryFlagIcon
                country={resolvedUserCountry}
                countryCode={userCountryIso}
                isoCode={userCountryIso}
                flagEmoji="🇱🇰"
                showIsoBadge={true}
                className="w-5 h-3.5 rounded-[2px] shadow-sm border border-white/15 shrink-0 inline-block align-middle object-cover"
              />
              <span
                data-testid="leaderboard-user-display-name"
                className="font-bold text-white truncate min-w-0"
                title={displayUserName}
              >
                {displayUserName}
              </span>
              <span
                data-testid="leaderboard-user-you-badge"
                className="px-1.5 py-0.5 rounded bg-[#22C55E]/15 border border-[#22C55E]/30 text-[#22C55E] font-mono text-[9px] font-bold shrink-0"
              >
                YOU
              </span>
              <span
                data-testid="leaderboard-user-account-id"
                className="hidden sm:inline text-[10px] font-mono text-[#9BA3AF] truncate max-w-[160px]"
              >
                · {userAccountId}
              </span>
            </div>

            <button
              type="button"
              data-testid="toggle-how-it-works-btn"
              onClick={() => {
                soundEngine.playUiClick();
                setShowHowItWorks(!showHowItWorks);
              }}
              className="text-[10px] sm:text-[11px] font-medium text-[#22C55E] hover:text-[#16A34A] flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <HelpCircle className="w-3.5 h-3.5 shrink-0" />
              <span>How does it work?</span>
              {showHowItWorks ? (
                <ChevronUp className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl bg-[#11141A] border border-white/[0.08] flex items-center justify-between gap-1.5 sm:block min-w-0">
              <div className="text-[9.5px] sm:text-[10px] text-[#9BA3AF] font-medium truncate min-w-0">
                <span className="sm:hidden">Today&apos;s P&amp;L:</span>
                <span className="hidden sm:inline">
                  {activeTab === 'funded'
                    ? `Today's Funded P&L (${dayInfo.leaderboardDate}):`
                    : `Today's Self-Funded P&L (${dayInfo.leaderboardDate}):`}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5 sm:mt-0.5 shrink-0">
                <span
                  data-testid="user-leaderboard-profit"
                  className={`text-xs sm:text-sm font-black font-mono tabular-nums ${userPnlFormatted.colorClass}`}
                >
                  {userPnlFormatted.formatted}
                </span>
                {userStanding.tradesCount > 0 && (
                  <span
                    className={`hidden sm:inline text-[10px] font-mono font-bold tabular-nums ${
                      userStanding.dailyPnlPct < 0 ? 'text-rose-400' : 'text-[#22C55E]'
                    }`}
                  >
                    ({userStanding.dailyPnlPct >= 0 ? '+' : ''}
                    {userStanding.dailyPnlPct.toFixed(2)}%)
                  </span>
                )}
              </div>
            </div>

            <div className="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl bg-[#11141A] border border-white/[0.08] flex items-center justify-between gap-1.5 sm:block min-w-0">
              <div className="text-[9.5px] sm:text-[10px] text-[#9BA3AF] font-medium truncate min-w-0">
                <span className="sm:hidden">Rank:</span>
                <span className="hidden sm:inline">Your Live Position:</span>
              </div>
              <div className="flex items-baseline gap-1.5 sm:mt-0.5 shrink-0">
                <span
                  data-testid="user-leaderboard-rank"
                  className="text-xs sm:text-sm font-black font-mono tabular-nums text-[#22C55E]"
                >
                  {userStanding.isRanked && userStanding.userRank
                    ? `#${userStanding.userRank}`
                    : 'Unranked'}
                </span>
                {userStanding.isRanked && userStanding.totalRanked > 0 && (
                  <span className="hidden sm:inline text-[10px] font-mono text-[#9BA3AF]">
                    of {userStanding.totalRanked}
                  </span>
                )}
              </div>
            </div>
          </div>

          {showHowItWorks && (
            <div className="p-2.5 sm:p-3 rounded-xl bg-[#11141A] border border-white/[0.08] text-[10px] sm:text-[11px] text-[#9BA3AF] leading-relaxed font-sans space-y-1">
              <p>
                <strong className="text-white">Daily UTC Reset (00:00 UTC):</strong> Both{' '}
                <span className="text-[#F5F7FA] font-semibold">Funded</span> and{' '}
                <span className="text-[#22C55E] font-semibold">Self-Funded</span> leaderboards track
                strictly today&apos;s settled P&amp;L ({dayInfo.activeDayLabel}). Previous day profits
                never carry over — every trader starts fresh at $0.00 each UTC day.
              </p>
              <p>
                <strong className="text-white">Live Real-Time Ranking:</strong> As soon as any trader
                closes a real Funded or Self-Funded trade, their daily P&amp;L syncs to the leaderboard
                and positions (#1, #2, #3...) recalculate live across all users. Demo trades are excluded.
              </p>
            </div>
          )}
        </div>

        {/* 4. Clean Table Column Headers: Rank | Trader Name | Country | Daily P&L */}
        <div className="px-3.5 sm:px-5 py-2 bg-[#11141A] border-b border-white/[0.08] grid grid-cols-12 items-center text-[10px] sm:text-[11px] font-mono uppercase tracking-wider text-[#9BA3AF] shrink-0">
          <div className="col-span-2">Rank</div>
          <div className="col-span-4">Trader Name</div>
          <div className="col-span-3">Country</div>
          <div className="col-span-3 text-right">Daily P&amp;L (UTC)</div>
        </div>

        {/* 5. Live Daily Traders Table Rows */}
        <div
          data-testid="leaderboard-traders-list"
          className="flex-1 overflow-y-auto divide-y divide-white/[0.06] px-2 sm:px-3.5 py-1.5 bg-[#07080A] min-h-[240px]"
        >
          {isLoading && displayedTraders.length === 0 ? (
            <div className="py-12 text-center text-xs font-mono text-[#9BA3AF]">
              Syncing live {dayInfo.activeDayLabel} rankings...
            </div>
          ) : displayedTraders.length === 0 ? (
            <div
              data-testid="leaderboard-empty-state"
              className="py-10 px-4 text-center space-y-2"
            >
              <div className="w-10 h-10 rounded-xl bg-white/[0.04] border border-white/[0.08] flex items-center justify-center mx-auto text-[#22C55E]">
                <Trophy className="w-5 h-5" />
              </div>
              <div className="text-xs sm:text-sm font-bold text-white">
                Fresh Trading Day · {dayInfo.activeDayLabel}
              </div>
              <p className="text-[11px] text-[#9BA3AF] max-w-sm mx-auto leading-relaxed">
                No {activeTab === 'funded' ? 'Funded' : 'Self-Funded'} trades have settled yet today.
                Close a trade on your{' '}
                {activeTab === 'funded' ? 'Funded / Challenge' : 'Self-Funded'} account to claim{' '}
                <span className="text-[#22C55E] font-mono font-bold">#1</span>.
              </p>
            </div>
          ) : (
            displayedTraders.map((trader) => {
              const row = formatCleanLeaderboardRow(trader);
              const wasJustUpdated = lastUpdatedTraderId === trader.id;

              return (
                <div
                  key={`${activeTab}-${trader.userId || trader.id}-${trader.rank}`}
                  data-testid={`leaderboard-row-${trader.rank}`}
                  className={`grid grid-cols-12 items-center py-2 sm:py-2.5 px-1.5 sm:px-2 rounded-lg transition-colors ${
                    trader.isCurrentUser
                      ? 'bg-[#22C55E]/10 border border-[#22C55E]/30'
                      : wasJustUpdated
                      ? 'bg-white/[0.06]'
                      : 'hover:bg-white/[0.02]'
                  }`}
                >
                  {/* Column 1: Rank */}
                  <div className="col-span-2 flex items-center">
                    <span
                      className={`w-6 h-6 rounded-md font-mono font-black text-[11px] sm:text-xs tabular-nums flex items-center justify-center shrink-0 ${
                        row.rank === 1
                          ? 'bg-[#22C55E] text-[#07080A] shadow-sm'
                          : row.rank === 2
                          ? 'bg-white/15 text-[#F5F7FA] border border-white/25'
                          : row.rank === 3
                          ? 'bg-sky-400/15 text-sky-300 border border-sky-400/30'
                          : 'text-[#9BA3AF] bg-white/[0.04]'
                      }`}
                    >
                      {row.rankDisplay}
                    </span>
                  </div>

                  {/* Column 2: Trader Name */}
                  <div className="col-span-4 min-w-0 pr-2 flex items-center gap-1.5">
                    <span
                      data-testid={`trader-name-${trader.rank}`}
                      className="text-xs sm:text-sm font-semibold text-slate-100 truncate"
                      title={row.name}
                    >
                      {row.name}
                    </span>
                    {trader.isCurrentUser && (
                      <span className="px-1.5 py-0.5 rounded bg-[#00e676]/20 text-[#00e676] font-mono text-[9px] font-bold shrink-0">
                        YOU
                      </span>
                    )}
                  </div>

                  {/* Column 3: Country Flag & ISO / Name */}
                  <div
                    data-testid={`trader-country-${trader.rank}`}
                    className="col-span-3 flex items-center gap-1.5 min-w-0"
                    title={`${trader.country} (${(trader.isoCode || '').toUpperCase()})`}
                  >
                    <CountryFlagIcon
                      country={trader.country}
                      countryCode={trader.countryCode || trader.country_code}
                      isoCode={trader.isoCode}
                      flagEmoji={row.flag}
                      showIsoBadge={true}
                      className="w-5 h-3.5 rounded-[2px] shadow-sm border border-white/15 shrink-0 inline-block align-middle object-cover"
                    />
                    <span className="hidden sm:inline text-[11px] text-slate-300 truncate">
                      {trader.country}
                    </span>
                  </div>

                  {/* Column 4: Daily P&L & % */}
                  <div className="col-span-3 text-right min-w-0">
                    <div
                      data-testid={`trader-profit-${trader.rank}`}
                      className={`text-xs sm:text-sm font-black font-mono tabular-nums ${
                        row.isLoss ? 'text-rose-500' : 'text-[#00e676]'
                      }`}
                    >
                      {row.profitFormatted}
                    </div>
                    <div className="text-[9.5px] font-mono text-slate-400 tabular-nums">
                      {trader.dailyPnlPct >= 0 ? '+' : ''}
                      {trader.dailyPnlPct.toFixed(1)}% · {trader.tradesCount}T
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
