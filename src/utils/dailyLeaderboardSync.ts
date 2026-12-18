import { supabase } from './supabase';
import {
  getIsoCountryCode,
  getCountryNameFromIso,
  getFlagEmojiFromIso,
} from '../components/CountryFlagIcon';
import {
  LeaderboardTabCategory,
  LeaderboardTrader,
  resolveLeaderboardDisplayName,
  LeaderboardDisplayNameProfile,
} from './leaderboardEngine';

export type DailyLeaderboardAccountType = 'funded' | 'self_funded';

export interface DailyLeaderboardEntryRow {
  id: string;
  user_id: string;
  display_name: string;
  country?: string | null;
  country_code?: string | null;
  account_type: DailyLeaderboardAccountType;
  leaderboard_date: string; // YYYY-MM-DD (UTC)
  daily_pnl: number;
  daily_pnl_pct: number;
  trades_count: number;
  wins_count?: number;
  updated_at: string;
}

export interface RankedDailyLeaderboardEntry extends LeaderboardTrader {
  userId: string;
  accountType: DailyLeaderboardAccountType;
  leaderboardDate: string;
  dailyPnl: number;
  dailyPnlPct: number;
  tradesCount: number;
  winsCount: number;
  updatedAt: string;
}

export interface UtcLeaderboardDayInfo {
  leaderboardDate: string; // YYYY-MM-DD in UTC
  dayStartUtcMs: number;
  nextResetUtcMs: number;
  elapsedMsSinceReset: number;
  remainingMsUntilReset: number;
  hoursUntilReset: number;
  minutesUntilReset: number;
  secondsUntilReset: number;
  activeDayLabel: string;
  resetCountdownLabel: string;
  resetScheduleLabel: string;
}

export interface UserDailyLeaderboardStats {
  accountType: DailyLeaderboardAccountType;
  leaderboardDate: string;
  dailyPnl: number;
  dailyPnlPct: number;
  tradesCount: number;
  winsCount: number;
  winRate: number;
  startingCapitalBase: number;
  hasEligibleAccount: boolean;
}

export interface DailyLeaderboardUpsertPayload {
  user_id: string;
  display_name: string;
  country: string;
  country_code: string;
  account_type: DailyLeaderboardAccountType;
  leaderboard_date: string;
  daily_pnl: number;
  daily_pnl_pct: number;
  trades_count: number;
  wins_count: number;
  updated_at: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAILY_LEADERBOARD_TABLE = 'daily_leaderboard_entries';

let dailyLeaderboardTableMissing = false;

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(2));
}

/**
 * Pure helper: formats a UTC timestamp (ms) into `YYYY-MM-DD`.
 */
export function getUtcLeaderboardDate(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Pure helper: computes active UTC trading day boundaries and reset countdown.
 * Daily reset occurs strictly at 00:00:00 UTC every day.
 */
export function getUtcLeaderboardDayInfo(nowMs: number = Date.now()): UtcLeaderboardDayInfo {
  const now = new Date(nowMs);
  const dayStartUtcMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    0,
    0,
    0,
    0
  );
  const nextResetUtcMs = dayStartUtcMs + 24 * 60 * 60 * 1000;
  const elapsedMsSinceReset = Math.max(0, nowMs - dayStartUtcMs);
  const remainingMsUntilReset = Math.max(0, nextResetUtcMs - nowMs);

  const hoursUntilReset = Math.floor(remainingMsUntilReset / (60 * 60 * 1000));
  const minutesUntilReset = Math.floor((remainingMsUntilReset % (60 * 60 * 1000)) / (60 * 1000));
  const secondsUntilReset = Math.floor((remainingMsUntilReset % (60 * 1000)) / 1000);

  const leaderboardDate = getUtcLeaderboardDate(nowMs);
  const activeDayLabel = `${leaderboardDate} UTC`;
  const resetCountdownLabel = `${String(hoursUntilReset).padStart(2, '0')}h ${String(
    minutesUntilReset
  ).padStart(2, '0')}m`;
  const resetScheduleLabel = `${activeDayLabel} · Resets 00:00 UTC (${hoursUntilReset}h ${minutesUntilReset}m)`;

  return {
    leaderboardDate,
    dayStartUtcMs,
    nextResetUtcMs,
    elapsedMsSinceReset,
    remainingMsUntilReset,
    hoursUntilReset,
    minutesUntilReset,
    secondsUntilReset,
    activeDayLabel,
    resetCountdownLabel,
    resetScheduleLabel,
  };
}

/**
 * Pure helper: classifies any TradingAccount into 'funded', 'self_funded', or null (demo/ineligible).
 */
export function classifyAccountForDailyLeaderboard(
  account?: any | null
): DailyLeaderboardAccountType | null {
  if (!account) return null;

  const tier = String(account.tier || '').toLowerCase();
  const accountType = String(account.accountType || account.account_type || '').toLowerCase();
  const accountTier = String(account.account_tier || '').toUpperCase();
  const category = String(account.accountCategory || account.account_category || '').toLowerCase();
  const phase = String(account.phase || '').toLowerCase();
  const id = String(account.id || '').toUpperCase();

  // Strictly exclude demo accounts from both real leaderboards
  if (
    tier === 'demo' ||
    accountType === 'demo' ||
    accountTier === 'DEMO' ||
    category === 'demo' ||
    phase === 'demo' ||
    id.startsWith('BFT-DEMO')
  ) {
    return null;
  }

  const isSelfFunded =
    tier === 'personal' ||
    tier === 'live_self' ||
    accountType === 'personal' ||
    accountType === 'live_self' ||
    accountType === 'self_funded' ||
    accountTier === 'LIVE' ||
    category === 'personal_live' ||
    category === 'self_funded' ||
    phase === 'personal_live' ||
    phase === 'live' ||
    id.includes('PERS') ||
    id.startsWith('SELF_LIVE');

  return isSelfFunded ? 'self_funded' : 'funded';
}

/**
 * Pure helper: parses a trade timestamp (number ms or ISO string) safely.
 */
function resolveTradeTimestampMs(trade: any): number | null {
  const candidates = [
    trade?.closedAt,
    trade?.closed_at,
    trade?.endTime,
    trade?.end_time,
    trade?.settledAt,
    trade?.settled_at,
    trade?.startTime,
    trade?.start_time,
    trade?.createdAt,
    trade?.created_at,
  ];
  for (const raw of candidates) {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      return raw;
    }
    if (typeof raw === 'string' && raw.trim()) {
      const asNum = Number(raw);
      if (Number.isFinite(asNum) && asNum > 1_000_000_000_000) return asNum;
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

/**
 * Pure helper: resolves a single settled trade's realized profit/loss.
 */
function resolveTradeRealizedPnl(trade: any): number {
  const status = String(trade?.status || '').toLowerCase();
  const investment = Number(trade?.investment ?? trade?.amount ?? 0);
  const payoutPct = Number(trade?.payoutPercentage ?? trade?.payout_percentage ?? 92);

  if (status === 'won' || status === 'win') {
    if (trade?.pnl !== undefined && Number.isFinite(Number(trade.pnl))) {
      return Number(trade.pnl);
    }
    if (trade?.profit !== undefined && Number.isFinite(Number(trade.profit))) {
      return Number(trade.profit);
    }
    return investment * (payoutPct / 100);
  }

  if (status === 'lost' || status === 'loss') {
    if (trade?.pnl !== undefined && Number.isFinite(Number(trade.pnl)) && Number(trade.pnl) < 0) {
      return Number(trade.pnl);
    }
    if (
      trade?.profit !== undefined &&
      Number.isFinite(Number(trade.profit)) &&
      Number(trade.profit) < 0
    ) {
      return Number(trade.profit);
    }
    return -Math.abs(investment);
  }

  return 0;
}

/**
 * Pure helper: computes a user's strictly daily-scoped (UTC) leaderboard stats
 * for either `'funded'` or `'self_funded'`.
 *
 * Zero carry-over guarantee:
 * - Only settled trades (`won` / `lost`) whose timestamp falls inside `[dayStartUtcMs, nextResetUtcMs)`
 *   are counted.
 * - If no eligible settled trades occurred today in UTC, returns `dailyPnl: 0`, `dailyPnlPct: 0`, `tradesCount: 0`.
 */
export function computeUserDailyLeaderboardStats(params: {
  accountType: DailyLeaderboardAccountType;
  trades?: any[];
  accounts?: any[];
  activeAccount?: any | null;
  nowMs?: number;
}): UserDailyLeaderboardStats {
  const nowMs = params.nowMs ?? Date.now();
  const dayInfo = getUtcLeaderboardDayInfo(nowMs);
  const { leaderboardDate, dayStartUtcMs, nextResetUtcMs } = dayInfo;

  const accountPool: any[] = [];
  if (Array.isArray(params.accounts)) {
    accountPool.push(...params.accounts);
  }
  if (
    params.activeAccount &&
    !accountPool.some((a) => String(a?.id || '') === String(params.activeAccount?.id || ''))
  ) {
    accountPool.push(params.activeAccount);
  }

  const eligibleAccounts = accountPool.filter(
    (acc) => classifyAccountForDailyLeaderboard(acc) === params.accountType
  );
  const eligibleAccountIds = new Set(
    eligibleAccounts
      .flatMap((acc) => [acc?.id, acc?.supabaseAccountId, acc?.fundedAccountId, acc?.loginId])
      .filter(Boolean)
      .map((v) => String(v))
  );

  // Map every known account id to its classified type so we can reject trades from the opposite tier or demo
  const allAccountTypeById = new Map<string, DailyLeaderboardAccountType | null>();
  for (const acc of accountPool) {
    const classified = classifyAccountForDailyLeaderboard(acc);
    for (const key of [acc?.id, acc?.supabaseAccountId, acc?.fundedAccountId, acc?.loginId]) {
      if (key) allAccountTypeById.set(String(key), classified);
    }
  }

  const tradesList = Array.isArray(params.trades) ? params.trades : [];
  let dailyPnlRaw = 0;
  let tradesCount = 0;
  let winsCount = 0;
  let totalInvestmentToday = 0;

  for (const trade of tradesList) {
    const status = String(trade?.status || '').toLowerCase();
    if (status !== 'won' && status !== 'win' && status !== 'lost' && status !== 'loss') {
      continue;
    }

    const ts = resolveTradeTimestampMs(trade);
    if (ts === null || ts < dayStartUtcMs || ts >= nextResetUtcMs) {
      continue;
    }

    const tradeAccId = String(trade?.accountId || trade?.account_id || '').trim();
    const tradeTierHint = String(trade?.accountType || trade?.account_type || trade?.accountTier || '')
      .trim()
      .toLowerCase();

    let tradeCategory: DailyLeaderboardAccountType | null = null;
    if (tradeAccId && allAccountTypeById.has(tradeAccId)) {
      tradeCategory = allAccountTypeById.get(tradeAccId) ?? null;
    } else if (tradeAccId && eligibleAccountIds.has(tradeAccId)) {
      tradeCategory = params.accountType;
    } else if (tradeAccId.toUpperCase().startsWith('BFT-DEMO')) {
      tradeCategory = null;
    } else if (
      tradeTierHint === 'demo' ||
      tradeAccId.toLowerCase().includes('demo')
    ) {
      tradeCategory = null;
    } else if (
      tradeTierHint === 'self_funded' ||
      tradeTierHint === 'personal' ||
      tradeTierHint === 'live_self' ||
      tradeAccId.toUpperCase().includes('PERS')
    ) {
      tradeCategory = 'self_funded';
    } else if (
      tradeTierHint === 'funded' ||
      tradeTierHint === 'funded_challenge' ||
      tradeTierHint === 'challenge' ||
      tradeTierHint === 'real_funded' ||
      tradeTierHint === 'one-step' ||
      tradeTierHint === 'two-step' ||
      tradeTierHint === 'instant' ||
      tradeTierHint === 'evaluation' ||
      tradeTierHint === 'passed'
    ) {
      tradeCategory = 'funded';
    } else if (!tradeAccId && params.activeAccount) {
      tradeCategory = classifyAccountForDailyLeaderboard(params.activeAccount);
    }

    if (tradeCategory !== params.accountType) {
      continue;
    }

    const pnl = resolveTradeRealizedPnl(trade);
    dailyPnlRaw += pnl;
    tradesCount += 1;
    if (status === 'won' || status === 'win') {
      winsCount += 1;
    }
    totalInvestmentToday += Math.max(0, Number(trade?.investment ?? trade?.amount ?? 0));
  }

  const startingCapitalBase = eligibleAccounts.reduce((sum, acc) => {
    const base = Number(
      acc?.startingDayEquity ?? acc?.initialBalance ?? acc?.size ?? acc?.currentBalance ?? 0
    );
    return sum + (Number.isFinite(base) && base > 0 ? base : 0);
  }, 0);

  const pctDenominator =
    startingCapitalBase > 0 ? startingCapitalBase : totalInvestmentToday > 0 ? totalInvestmentToday : 0;
  const dailyPnl = round2(dailyPnlRaw);
  const dailyPnlPct = pctDenominator > 0 ? round2((dailyPnl / pctDenominator) * 100) : 0;
  const winRate = tradesCount > 0 ? round2((winsCount / tradesCount) * 100) : 0;

  return {
    accountType: params.accountType,
    leaderboardDate,
    dailyPnl,
    dailyPnlPct,
    tradesCount,
    winsCount,
    winRate,
    startingCapitalBase: round2(startingCapitalBase),
    hasEligibleAccount: eligibleAccounts.length > 0,
  };
}

/**
 * Pure helper: maps a `public.daily_leaderboard_entries` row into a `RankedDailyLeaderboardEntry`.
 */
export function mapDailyLeaderboardRow(
  row: Record<string, any>,
  currentUserId?: string | null
): RankedDailyLeaderboardEntry {
  const accountType: DailyLeaderboardAccountType =
    String(row.account_type || 'funded').toLowerCase() === 'self_funded' ||
    String(row.account_type || '').toLowerCase() === 'self-funded'
      ? 'self_funded'
      : 'funded';

  const rawCode = String(row.country_code || row.iso_code || '').trim();
  const rawCountry = String(row.country || '').trim();
  const resolvedIso = (rawCode || getIsoCountryCode(rawCountry)).toUpperCase();
  const resolvedCountry =
    rawCountry || (resolvedIso ? getCountryNameFromIso(resolvedIso) : 'Global');
  const flag = resolvedIso ? getFlagEmojiFromIso(resolvedIso) : '🌐';

  const userId = String(row.user_id || row.id || '').trim();
  const displayName = resolveLeaderboardDisplayName({
    userName: String(row.display_name || row.trader_name || row.name || ''),
  });

  const dailyPnl = round2(Number(row.daily_pnl ?? row.profit ?? 0));
  const dailyPnlPct = round2(Number(row.daily_pnl_pct ?? 0));
  const tradesCount = Math.max(0, Math.floor(Number(row.trades_count ?? 0) || 0));
  const winsCount = Math.max(0, Math.floor(Number(row.wins_count ?? 0) || 0));
  const winRate =
    tradesCount > 0
      ? round2((winsCount / tradesCount) * 100)
      : Number.isFinite(Number(row.win_rate))
      ? round2(Number(row.win_rate))
      : dailyPnl > 0
      ? 100
      : 0;

  const isCurrentUser = Boolean(currentUserId && userId && userId === currentUserId);

  return {
    id: String(row.id || `${accountType}_${userId}_${row.leaderboard_date || ''}`),
    userId,
    rank: 0,
    name: displayName,
    country: resolvedCountry,
    countryCode: resolvedIso,
    country_code: resolvedIso,
    flag,
    isoCode: resolvedIso,
    category: accountType as LeaderboardTabCategory,
    accountType,
    accountTier: accountType === 'funded' ? 'Funded Challenge' : 'Self-Funded Live',
    leaderboardDate: String(row.leaderboard_date || getUtcLeaderboardDate()),
    profit: dailyPnl,
    dailyPnl,
    dailyPnlPct,
    tradesCount,
    winsCount,
    winRate,
    payoutTime: 'Live',
    updatedAt: String(row.updated_at || new Date().toISOString()),
    isCurrentUser,
  };
}

/**
 * Pure helper: sorts daily leaderboard entries dynamically by `daily_pnl` DESC
 * (tie-breakers: `daily_pnl_pct` DESC, `trades_count` DESC, `updated_at` ASC)
 * and computes accurate 1-based ranks (#1, #2, #3...).
 * Deduplicates by `userId` (keeping the latest `updatedAt` row).
 */
export function rankDailyLeaderboardEntries(
  entries: RankedDailyLeaderboardEntry[],
  options?: {
    leaderboardDate?: string;
    accountType?: DailyLeaderboardAccountType;
    currentUserId?: string | null;
  }
): RankedDailyLeaderboardEntry[] {
  const byUser = new Map<string, RankedDailyLeaderboardEntry>();

  for (const entry of entries) {
    if (options?.leaderboardDate && entry.leaderboardDate !== options.leaderboardDate) {
      continue;
    }
    if (options?.accountType && entry.accountType !== options.accountType) {
      continue;
    }
    const key = `${entry.accountType}:${entry.userId || entry.id}`;
    const existing = byUser.get(key);
    if (!existing || Date.parse(entry.updatedAt) >= Date.parse(existing.updatedAt)) {
      byUser.set(key, {
        ...entry,
        isCurrentUser: Boolean(
          options?.currentUserId
            ? entry.userId === options.currentUserId
            : entry.isCurrentUser
        ),
      });
    }
  }

  const sorted = Array.from(byUser.values()).sort((a, b) => {
    if (b.dailyPnl !== a.dailyPnl) return b.dailyPnl - a.dailyPnl;
    if (b.dailyPnlPct !== a.dailyPnlPct) return b.dailyPnlPct - a.dailyPnlPct;
    if (b.tradesCount !== a.tradesCount) return b.tradesCount - a.tradesCount;
    return Date.parse(a.updatedAt || '0') - Date.parse(b.updatedAt || '0');
  });

  return sorted.map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
  }));
}

/**
 * Pure helper: applies a Supabase Realtime `postgres_changes` event
 * (`INSERT`, `UPDATE`, `DELETE`) on `public.daily_leaderboard_entries`
 * and recalculates all live ranks immediately.
 */
export function applyDailyLeaderboardRealtimeEvent(params: {
  currentEntries: RankedDailyLeaderboardEntry[];
  eventType: 'INSERT' | 'UPDATE' | 'DELETE' | string;
  newRow?: Record<string, any> | null;
  oldRow?: Record<string, any> | null;
  activeDate: string;
  accountType: DailyLeaderboardAccountType;
  currentUserId?: string | null;
}): {
  changed: boolean;
  entries: RankedDailyLeaderboardEntry[];
  updatedEntryId: string | null;
} {
  const {
    currentEntries,
    eventType,
    newRow,
    oldRow,
    activeDate,
    accountType,
    currentUserId,
  } = params;

  const eventUpper = String(eventType || '').toUpperCase();

  if (eventUpper === 'DELETE') {
    const targetId = String(oldRow?.id || newRow?.id || '').trim();
    const targetUserId = String(oldRow?.user_id || newRow?.user_id || '').trim();
    const next = currentEntries.filter(
      (e) =>
        (!targetId || e.id !== targetId) &&
        (!targetUserId || e.userId !== targetUserId)
    );
    if (next.length === currentEntries.length) {
      return { changed: false, entries: currentEntries, updatedEntryId: null };
    }
    return {
      changed: true,
      entries: rankDailyLeaderboardEntries(next, {
        leaderboardDate: activeDate,
        accountType,
        currentUserId,
      }),
      updatedEntryId: null,
    };
  }

  if (!newRow || typeof newRow !== 'object') {
    return { changed: false, entries: currentEntries, updatedEntryId: null };
  }

  const rowDate = String(newRow.leaderboard_date || '').slice(0, 10);
  const rowType = String(newRow.account_type || '').toLowerCase();

  // Strictly ignore rows belonging to other UTC dates or the opposite account type
  if (rowDate !== activeDate || rowType !== accountType) {
    return { changed: false, entries: currentEntries, updatedEntryId: null };
  }

  const mapped = mapDailyLeaderboardRow(newRow, currentUserId);
  const filtered = currentEntries.filter(
    (e) => e.id !== mapped.id && (!mapped.userId || e.userId !== mapped.userId)
  );
  const ranked = rankDailyLeaderboardEntries([...filtered, mapped], {
    leaderboardDate: activeDate,
    accountType,
    currentUserId,
  });

  return {
    changed: true,
    entries: ranked,
    updatedEntryId: mapped.id,
  };
}

/**
 * Pure helper: resolves the current user's live standing and merges their local
 * today's trade stats into today's ranked list if they traded today and aren't yet
 * reflected in the DB snapshot (or if local settled trades are newer).
 */
export function resolveLiveUserDailyStanding(params: {
  entries: RankedDailyLeaderboardEntry[];
  userId?: string | null;
  displayName: string;
  country?: string;
  countryCode?: string;
  accountType: DailyLeaderboardAccountType;
  leaderboardDate: string;
  localStats: UserDailyLeaderboardStats;
}): {
  rankedEntries: RankedDailyLeaderboardEntry[];
  userRank: number | null;
  totalRanked: number;
  dailyPnl: number;
  dailyPnlPct: number;
  tradesCount: number;
  isRanked: boolean;
} {
  const {
    entries,
    userId,
    displayName,
    country = 'Global',
    countryCode = '',
    accountType,
    leaderboardDate,
    localStats,
  } = params;

  const baseRanked = rankDailyLeaderboardEntries(entries, {
    leaderboardDate,
    accountType,
    currentUserId: userId,
  });

  const existingUserEntry = userId
    ? baseRanked.find((e) => e.userId === userId)
    : undefined;

  // Prefer the fresher source between DB row and local settled trades for today
  const shouldMergeLocal =
    Boolean(userId) &&
    localStats.tradesCount > 0 &&
    (!existingUserEntry ||
      localStats.tradesCount > existingUserEntry.tradesCount ||
      Math.abs(localStats.dailyPnl - existingUserEntry.dailyPnl) >= 0.01);

  let finalRanked = baseRanked;
  if (shouldMergeLocal && userId) {
    const iso = (countryCode || getIsoCountryCode(country)).toUpperCase();
    const resolvedCountry = country || (iso ? getCountryNameFromIso(iso) : 'Global');
    const localEntry: RankedDailyLeaderboardEntry = {
      id: existingUserEntry?.id || `local_${accountType}_${userId}_${leaderboardDate}`,
      userId,
      rank: 0,
      name: displayName,
      country: resolvedCountry,
      countryCode: iso,
      country_code: iso,
      flag: iso ? getFlagEmojiFromIso(iso) : '🌐',
      isoCode: iso,
      category: accountType,
      accountType,
      accountTier: accountType === 'funded' ? 'Funded Challenge' : 'Self-Funded Live',
      leaderboardDate,
      profit: localStats.dailyPnl,
      dailyPnl: localStats.dailyPnl,
      dailyPnlPct: localStats.dailyPnlPct,
      tradesCount: localStats.tradesCount,
      winsCount: localStats.winsCount,
      winRate: localStats.winRate,
      payoutTime: 'Live',
      updatedAt: new Date().toISOString(),
      isCurrentUser: true,
    };
    const withoutUser = baseRanked.filter((e) => e.userId !== userId);
    finalRanked = rankDailyLeaderboardEntries([...withoutUser, localEntry], {
      leaderboardDate,
      accountType,
      currentUserId: userId,
    });
  }

  const finalUserEntry = userId
    ? finalRanked.find((e) => e.userId === userId)
    : undefined;

  return {
    rankedEntries: finalRanked,
    userRank: finalUserEntry ? finalUserEntry.rank : null,
    totalRanked: finalRanked.length,
    dailyPnl: finalUserEntry ? finalUserEntry.dailyPnl : localStats.dailyPnl,
    dailyPnlPct: finalUserEntry ? finalUserEntry.dailyPnlPct : localStats.dailyPnlPct,
    tradesCount: finalUserEntry ? finalUserEntry.tradesCount : localStats.tradesCount,
    isRanked: Boolean(finalUserEntry),
  };
}

/**
 * Pure helper: builds the exact upsert payload for `public.daily_leaderboard_entries`.
 */
export function buildDailyLeaderboardUpsertPayload(params: {
  userId: string;
  userProfile?: LeaderboardDisplayNameProfile | null;
  displayName?: string;
  country?: string;
  countryCode?: string;
  accountType: DailyLeaderboardAccountType;
  leaderboardDate: string;
  dailyPnl: number;
  dailyPnlPct: number;
  tradesCount: number;
  winsCount?: number;
  nowIso?: string;
}): DailyLeaderboardUpsertPayload {
  const resolvedName = resolveLeaderboardDisplayName({
    userName: params.displayName,
    userProfile: params.userProfile,
  });
  const rawCountry = String(params.country || '').trim();
  const iso = (String(params.countryCode || '').trim() || getIsoCountryCode(rawCountry)).toUpperCase();
  const country = rawCountry || (iso ? getCountryNameFromIso(iso) : 'Global');

  return {
    user_id: params.userId,
    display_name: resolvedName,
    country,
    country_code: iso,
    account_type: params.accountType,
    leaderboard_date: params.leaderboardDate,
    daily_pnl: round2(params.dailyPnl),
    daily_pnl_pct: round2(params.dailyPnlPct),
    trades_count: Math.max(0, Math.floor(Number(params.tradesCount || 0))),
    wins_count: Math.max(0, Math.floor(Number(params.winsCount || 0))),
    updated_at: params.nowIso || new Date().toISOString(),
  };
}

function isMissingTableError(error: any): boolean {
  const code = String(error?.code || '').toUpperCase();
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

export interface DailyLeaderboardAdapter {
  upsertRow: (
    payload: DailyLeaderboardUpsertPayload
  ) => Promise<{ ok: boolean; row?: DailyLeaderboardEntryRow; missingTable?: boolean; error?: string }>;
}

/**
 * Pure adapter-based upsert helper for unit testing and production Supabase writes.
 */
export async function upsertDailyLeaderboardEntryWithAdapter(
  params: Parameters<typeof buildDailyLeaderboardUpsertPayload>[0],
  adapter: DailyLeaderboardAdapter
): Promise<{
  ok: boolean;
  payload: DailyLeaderboardUpsertPayload;
  row?: DailyLeaderboardEntryRow;
  missingTable?: boolean;
  error?: string;
}> {
  const payload = buildDailyLeaderboardUpsertPayload(params);
  if (!payload.user_id || !UUID_REGEX.test(payload.user_id)) {
    return {
      ok: false,
      payload,
      error: 'Valid Supabase user UUID required to upsert daily leaderboard entry.',
    };
  }
  const result = await adapter.upsertRow(payload);
  return {
    ...result,
    payload,
  };
}

/**
 * Fetches today's UTC leaderboard entries from `public.daily_leaderboard_entries`
 * for the specified `accountType` (`'funded'` | `'self_funded'`), strictly ordered by `daily_pnl` DESC.
 */
export async function fetchDailyLeaderboardEntries(params: {
  accountType: DailyLeaderboardAccountType;
  leaderboardDate?: string;
  currentUserId?: string | null;
  limit?: number;
}): Promise<{
  ok: boolean;
  entries: RankedDailyLeaderboardEntry[];
  leaderboardDate: string;
  missingTable?: boolean;
  error?: string;
}> {
  const leaderboardDate = params.leaderboardDate || getUtcLeaderboardDate();
  const limit = params.limit ?? 100;

  try {
    const { data, error } = await supabase
      .from(DAILY_LEADERBOARD_TABLE)
      .select('*')
      .eq('leaderboard_date', leaderboardDate)
      .eq('account_type', params.accountType)
      .order('daily_pnl', { ascending: false })
      .order('daily_pnl_pct', { ascending: false })
      .limit(limit);

    if (error) {
      if (isMissingTableError(error)) {
        dailyLeaderboardTableMissing = true;
        return {
          ok: false,
          entries: [],
          leaderboardDate,
          missingTable: true,
          error: error.message,
        };
      }
      return {
        ok: false,
        entries: [],
        leaderboardDate,
        error: error.message,
      };
    }

    dailyLeaderboardTableMissing = false;
    const mapped = (Array.isArray(data) ? data : []).map((row) =>
      mapDailyLeaderboardRow(row, params.currentUserId)
    );
    const ranked = rankDailyLeaderboardEntries(mapped, {
      leaderboardDate,
      accountType: params.accountType,
      currentUserId: params.currentUserId,
    });

    return {
      ok: true,
      entries: ranked,
      leaderboardDate,
    };
  } catch (err: any) {
    return {
      ok: false,
      entries: [],
      leaderboardDate,
      error: err?.message || 'Failed to fetch daily leaderboard entries',
    };
  }
}

/**
 * Upserts a logged-in user's daily leaderboard entry for today's UTC date and account type
 * directly into `public.daily_leaderboard_entries`.
 */
export async function upsertDailyLeaderboardEntryInSupabase(params: {
  userId: string;
  userProfile?: LeaderboardDisplayNameProfile | null;
  displayName?: string;
  country?: string;
  countryCode?: string;
  accountType: DailyLeaderboardAccountType;
  leaderboardDate?: string;
  dailyPnl: number;
  dailyPnlPct: number;
  tradesCount: number;
  winsCount?: number;
}): Promise<{
  ok: boolean;
  row?: DailyLeaderboardEntryRow;
  missingTable?: boolean;
  error?: string;
}> {
  if (dailyLeaderboardTableMissing) {
    return { ok: false, missingTable: true, error: 'daily_leaderboard_entries table not yet created.' };
  }
  const leaderboardDate = params.leaderboardDate || getUtcLeaderboardDate();

  return upsertDailyLeaderboardEntryWithAdapter(
    {
      ...params,
      leaderboardDate,
    },
    {
      upsertRow: async (payload) => {
        try {
          const { data, error } = await supabase
            .from(DAILY_LEADERBOARD_TABLE)
            .upsert(payload, { onConflict: 'user_id,account_type,leaderboard_date' })
            .select('*')
            .maybeSingle();

          if (error) {
            if (isMissingTableError(error)) {
              dailyLeaderboardTableMissing = true;
              return { ok: false, missingTable: true, error: error.message };
            }
            console.warn('[Daily Leaderboard] Supabase upsert failed:', error.message);
            return { ok: false, error: error.message };
          }

          return {
            ok: true,
            row: (data as DailyLeaderboardEntryRow) || undefined,
          };
        } catch (err: any) {
          return { ok: false, error: err?.message || 'Exception upserting daily leaderboard entry' };
        }
      },
    }
  );
}

/**
 * Subscribes to Supabase Realtime (`postgres_changes`) on `public.daily_leaderboard_entries`
 * so any trader's daily P&L change broadcasts immediately to all users viewing the site.
 */
export function subscribeDailyLeaderboardRealtime(callbacks: {
  leaderboardDate?: string;
  onChange: (payload: {
    eventType: 'INSERT' | 'UPDATE' | 'DELETE' | string;
    newRow: Record<string, any> | null;
    oldRow: Record<string, any> | null;
  }) => void;
}): () => void {
  const channelName = `realtime:daily_leaderboard:${callbacks.leaderboardDate || 'all'}:${Date.now()}:${Math.random()
    .toString(36)
    .slice(2, 7)}`;

  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: DAILY_LEADERBOARD_TABLE,
      },
      (payload) => {
        callbacks.onChange({
          eventType: payload.eventType,
          newRow: (payload.new as Record<string, any>) || null,
          oldRow: (payload.old as Record<string, any>) || null,
        });
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

/**
 * Helper invoked on trade close/settlement to recompute and upsert the real user's
 * daily P&L for the settled trade's account type (`'funded'` or `'self_funded'`).
 */
export async function syncUserTradeToDailyLeaderboard(params: {
  trade: any;
  allTrades: any[];
  accounts: any[];
  activeAccount?: any | null;
  userProfile: {
    id?: string;
    fullName?: string;
    full_name?: string;
    display_name?: string;
    username?: string;
    name?: string;
    email?: string;
    country?: string;
  };
  nowMs?: number;
}): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  const status = String(params.trade?.status || '').toLowerCase();
  if (status !== 'won' && status !== 'win' && status !== 'lost' && status !== 'loss') {
    return { ok: true, skipped: true };
  }

  const userId = String(params.userProfile?.id || '').trim();
  if (!userId || !UUID_REGEX.test(userId)) {
    return { ok: true, skipped: true };
  }

  const tradeAccId = String(params.trade?.accountId || params.trade?.account_id || '').trim();
  const matchedAccount =
    params.accounts.find(
      (a) =>
        String(a?.id || '') === tradeAccId ||
        String(a?.supabaseAccountId || '') === tradeAccId ||
        String(a?.loginId || '') === tradeAccId
    ) || params.activeAccount;

  const accountType = classifyAccountForDailyLeaderboard(matchedAccount);
  if (!accountType) {
    // Demo account trade: never publish to real leaderboards
    return { ok: true, skipped: true };
  }

  const stats = computeUserDailyLeaderboardStats({
    accountType,
    trades: params.allTrades,
    accounts: params.accounts,
    activeAccount: matchedAccount,
    nowMs: params.nowMs,
  });

  if (stats.tradesCount === 0) {
    return { ok: true, skipped: true };
  }

  const result = await upsertDailyLeaderboardEntryInSupabase({
    userId,
    userProfile: params.userProfile,
    country: params.userProfile.country,
    accountType,
    leaderboardDate: stats.leaderboardDate,
    dailyPnl: stats.dailyPnl,
    dailyPnlPct: stats.dailyPnlPct,
    tradesCount: stats.tradesCount,
    winsCount: stats.winsCount,
  });

  return {
    ok: result.ok,
    error: result.error,
  };
}
