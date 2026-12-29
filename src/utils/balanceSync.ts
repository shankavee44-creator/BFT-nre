import { BinaryTrade, TradingAccount } from '../types';
import { normalizeTradeDirection, normalizeTradeStatus } from './tradeSettlementMath';
import { isAccountRecordBreachedOrInactive, isBreachedOrInactiveStatusString } from './accountBreachFilter';

export const AFFILIATE_COMMISSION_RATES = {
  funded_purchase: 0.1,
  self_capital_turnover: 0.05,
  funded_withdrawal: 0.08,
} as const;

export type AffiliateCommissionType = keyof typeof AFFILIATE_COMMISSION_RATES;

export function computeAffiliateCommission(
  type: AffiliateCommissionType,
  baseAmount: number
): number {
  const clean = Number(baseAmount);
  if (!Number.isFinite(clean) || clean <= 0) return 0;
  return Number((clean * AFFILIATE_COMMISSION_RATES[type]).toFixed(2));
}

function isTerminalBreachStatus(status?: string | null): boolean {
  const s = String(status || '').trim().toLowerCase();
  if (!s || s === 'soft-breached' || s === 'soft_breached') return false;
  return isBreachedOrInactiveStatusString(s);
}

function isSoftBreachStatus(status?: string | null): boolean {
  const s = String(status || '').toLowerCase();
  return s === 'soft-breached' || s === 'soft_breached';
}

function isPassedStatus(status?: string | null): boolean {
  const s = String(status || '').toLowerCase();
  return s === 'passed' || s === 'passed_phase_1';
}

function isDemoLike(acc: Partial<TradingAccount>): boolean {
  const tier = String(acc.tier || '').toLowerCase();
  const id = String(acc.id || '').toUpperCase();
  return tier === 'demo' || id.startsWith('BFT-DEMO');
}

function isPersonalLike(acc: Partial<TradingAccount>): boolean {
  const tier = String(acc.tier || '').toLowerCase();
  const id = String(acc.id || '').toUpperCase();
  return (
    tier === 'personal' ||
    tier === 'personal_live' ||
    tier === 'self_funded' ||
    id.startsWith('BFT-LIVE') ||
    id.startsWith('BFT-PERS')
  );
}

export function findMatchingAccountInList(
  list: TradingAccount[],
  candidate: Partial<TradingAccount>
): TradingAccount | undefined {
  if (!candidate) return undefined;
  const targetId = String(candidate.id || '').trim();
  const targetLogin = String(candidate.loginId || '').trim();
  const targetSupa = String(candidate.supabaseAccountId || '').trim();

  const exact = list.find(
    (item) =>
      (targetId && item.id === targetId) ||
      (targetSupa && item.supabaseAccountId === targetSupa) ||
      (targetId && item.supabaseAccountId === targetId) ||
      (targetLogin && item.loginId === targetLogin)
  );
  if (exact) return exact;

  if (isDemoLike(candidate)) {
    return list.find((item) => isDemoLike(item));
  }
  if (isPersonalLike(candidate)) {
    return list.find((item) => isPersonalLike(item));
  }
  return undefined;
}

export function hasAccountsBalanceChanged(
  prev: TradingAccount[],
  next: TradingAccount[]
): boolean {
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (!a || !b) return true;
    if (
      a.id !== b.id ||
      Math.abs(Number(a.currentBalance ?? 0) - Number(b.currentBalance ?? 0)) > 0.001 ||
      Math.abs(Number(a.equity ?? 0) - Number(b.equity ?? 0)) > 0.001 ||
      String(a.status || '') !== String(b.status || '') ||
      Number(a.tradesCount ?? 0) !== Number(b.tradesCount ?? 0) ||
      Math.abs(Number(a.winRate ?? 0) - Number(b.winRate ?? 0)) > 0.01
    ) {
      return true;
    }
  }
  return false;
}

export interface MergeAccountsOptions {
  ownerId?: string;
  ownerEmail?: string;
  /** Account IDs that currently have an in-flight local mutation (skip overwriting their balance unless forceAuthoritative) */
  protectedAccountIds?: Set<string> | string[];
  /** When true (e.g. direct response from a trade/deposit/withdrawal API call), server balance always wins */
  forceAuthoritative?: boolean;
  /** When true (e.g. forceSyncFromDB), direct Neon DB status edits override cached local status */
  trustServerStatus?: boolean;
  /** When true, treat the server account list as exhaustive and do not resurrect deleted funded accounts from localStorage */
  replaceWithServerList?: boolean;
  /** Optional normalizer such as sanitizeAccountForAntiBreach */
  normalize?: (acc: TradingAccount) => TradingAccount;
}

/**
 * Reconciles authoritative Neon PostgreSQL accounts into local React state.
 * Preserves referential equality (`return localAccounts`) if no values actually changed
 * so periodic polling never causes unnecessary re-renders or chart flicker.
 */
export function mergeAuthoritativeNeonAccounts(
  localAccounts: TradingAccount[],
  serverAccounts: TradingAccount[],
  options: MergeAccountsOptions = {}
): TradingAccount[] {
  if (!Array.isArray(serverAccounts) || serverAccounts.length === 0) {
    return localAccounts;
  }

  const protectedSet = new Set<string>(
    options.forceAuthoritative
      ? []
      : Array.isArray(options.protectedAccountIds)
      ? options.protectedAccountIds
      : options.protectedAccountIds
      ? Array.from(options.protectedAccountIds)
      : []
  );

  const normalize = options.normalize || ((a: TradingAccount) => a);

  const merged: TradingAccount[] = serverAccounts.map((rawIncoming) => {
    const serverWasBreached =
      options.trustServerStatus || options.forceAuthoritative
        ? isAccountRecordBreachedOrInactive(rawIncoming)
        : false;
    const incoming = normalize({
      ...rawIncoming,
      ownerId: rawIncoming.ownerId || options.ownerId,
      ownerEmail: rawIncoming.ownerEmail || options.ownerEmail,
    });
    const preservedIncoming = serverWasBreached && !isAccountRecordBreachedOrInactive(incoming)
      ? {
          ...incoming,
          status:
            rawIncoming.status && isBreachedOrInactiveStatusString(rawIncoming.status)
              ? rawIncoming.status
              : 'breached',
        }
      : incoming;

    const localAcc = findMatchingAccountInList(localAccounts, preservedIncoming);
    if (!localAcc) {
      return preservedIncoming;
    }

    const isProtected =
      protectedSet.has(preservedIncoming.id) ||
      protectedSet.has(localAcc.id) ||
      (isDemoLike(preservedIncoming) && protectedSet.has('__demo__')) ||
      (isPersonalLike(preservedIncoming) && protectedSet.has('__personal__'));

    const serverIsHardBreached =
      isTerminalBreachStatus(preservedIncoming.status) || isAccountRecordBreachedOrInactive(rawIncoming);
    const localIsHardBreached =
      isTerminalBreachStatus(localAcc.status) || isAccountRecordBreachedOrInactive(localAcc);
    const localIsSoftBreached = isSoftBreachStatus(localAcc.status);
    const localIsPassed = isPassedStatus(localAcc.status);

    const resolvedStatus =
      options.trustServerStatus || options.forceAuthoritative || serverIsHardBreached
        ? preservedIncoming.status
        : localIsHardBreached || localIsSoftBreached || localIsPassed
        ? localAcc.status
        : preservedIncoming.status;

    const nextBalance = isProtected
      ? Number(localAcc.currentBalance)
      : Number(preservedIncoming.currentBalance);
    const nextEquity = isProtected
      ? Number(localAcc.equity ?? localAcc.currentBalance)
      : Number(preservedIncoming.equity ?? preservedIncoming.currentBalance);

    const combined = normalize({
      ...localAcc,
      ...preservedIncoming,
      supabaseAccountId: localAcc.supabaseAccountId || preservedIncoming.supabaseAccountId,
      currentBalance: Number.isFinite(nextBalance) ? Number(nextBalance.toFixed(2)) : localAcc.currentBalance,
      equity: Number.isFinite(nextEquity) ? Number(nextEquity.toFixed(2)) : localAcc.equity,
      startingDayEquity:
        localIsSoftBreached || isProtected
          ? localAcc.startingDayEquity
          : preservedIncoming.startingDayEquity ?? localAcc.startingDayEquity,
      status: resolvedStatus,
      breachType: preservedIncoming.breachType || localAcc.breachType,
      breachReason: preservedIncoming.breachReason || localAcc.breachReason,
      softBreachResetTime: localAcc.softBreachResetTime || preservedIncoming.softBreachResetTime,
      tradesCount:
        options.trustServerStatus || options.forceAuthoritative
          ? Number(preservedIncoming.tradesCount || 0)
          : Math.max(Number(localAcc.tradesCount || 0), Number(preservedIncoming.tradesCount || 0)),
      winRate:
        options.trustServerStatus || options.forceAuthoritative
          ? Number(preservedIncoming.winRate || 0)
          : Number(preservedIncoming.winRate || 0) || Number(localAcc.winRate || 0),
    });
    if (serverIsHardBreached && !isAccountRecordBreachedOrInactive(combined)) {
      return {
        ...combined,
        status:
          rawIncoming.status && isBreachedOrInactiveStatusString(rawIncoming.status)
            ? rawIncoming.status
            : resolvedStatus || 'breached',
      };
    }
    return combined;
  });

  // Preserve any local non-default funded accounts only when NOT doing an authoritative full replacement
  if (!options.replaceWithServerList) {
    for (const prevAcc of localAccounts) {
      const existsInMerged = findMatchingAccountInList(merged, prevAcc);
      if (!existsInMerged && !isPersonalLike(prevAcc) && !isDemoLike(prevAcc)) {
        merged.push(normalize(prevAcc));
      }
    }
  }

  if (!hasAccountsBalanceChanged(localAccounts, merged)) {
    return localAccounts;
  }

  return merged;
}

function parseEpochMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const asNum = Number(raw);
    if (Number.isFinite(asNum) && asNum > 0) return asNum;
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function normalizeServerTradeRow(raw: Record<string, any>): BinaryTrade {
  const canonicalStatus = normalizeTradeStatus(raw.status ?? raw.outcome ?? 'open');
  const status: BinaryTrade['status'] =
    canonicalStatus === 'open' || canonicalStatus === 'pending'
      ? 'active'
      : canonicalStatus === 'draw'
      ? 'tie'
      : canonicalStatus === 'won'
      ? 'won'
      : canonicalStatus === 'lost' || canonicalStatus === 'breached'
      ? 'lost'
      : 'cancelled';

  const direction = normalizeTradeDirection(raw.direction);
  const rawPnl = raw.pnl ?? raw.netPnl ?? raw.profit_loss ?? raw.profit ?? 0;
  const pnl = Number.isFinite(Number(rawPnl)) ? Number(rawPnl) : 0;
  const rawClose = raw.closePrice ?? raw.exit_price ?? raw.close_price;
  const closePrice =
    rawClose !== undefined && rawClose !== null && Number.isFinite(Number(rawClose)) && Number(rawClose) > 0
      ? Number(rawClose)
      : undefined;
  const rawStrike = raw.strikePrice ?? raw.entry_price ?? raw.strike_price;
  const strikePrice =
    rawStrike !== undefined && rawStrike !== null && Number.isFinite(Number(rawStrike))
      ? Number(rawStrike)
      : Number(raw.strikePrice ?? 0);
  const rawCredited = raw.creditedAmount ?? raw.credited_amount ?? raw.payoutAmount ?? raw.payout_amount;
  const creditedAmount =
    rawCredited !== undefined && rawCredited !== null && Number.isFinite(Number(rawCredited))
      ? Number(rawCredited)
      : undefined;

  const startTime =
    parseEpochMs(raw.startTime) ||
    parseEpochMs(raw.timestamp) ||
    parseEpochMs(raw.opened_at) ||
    parseEpochMs(raw.createdAt) ||
    Date.now();
  const durationSeconds = Math.max(1, Number(raw.durationSeconds ?? raw.duration_seconds ?? 30));
  const persistedExpiresAt =
    parseEpochMs(raw.expiresAt) || parseEpochMs(raw.expires_at);
  const endTime =
    status === 'active'
      ? persistedExpiresAt || parseEpochMs(raw.endTime) || startTime + durationSeconds * 1000
      : parseEpochMs(raw.endTime) ||
        parseEpochMs(raw.closed_at) ||
        parseEpochMs(raw.closedAt) ||
        persistedExpiresAt ||
        startTime + durationSeconds * 1000;

  return {
    ...(raw as BinaryTrade),
    id: String(raw.id || ''),
    accountId: String(raw.accountId || raw.account_id || ''),
    asset: String(raw.asset || raw.asset_symbol || raw.symbol || ''),
    direction,
    strikePrice,
    ...(closePrice !== undefined ? { closePrice } : {}),
    investment: Math.max(0, Number(raw.investment ?? raw.stake_amount ?? raw.amount ?? raw.stake ?? 0)),
    payoutPercentage: Number(raw.payoutPercentage ?? raw.payout_percentage ?? raw.payoutPercent ?? 92),
    pnl,
    ...(creditedAmount !== undefined ? { creditedAmount, payoutAmount: creditedAmount } : {}),
    durationSeconds,
    startTime,
    endTime,
    ...(persistedExpiresAt > 0 ? { expiresAt: persistedExpiresAt } : {}),
    status,
  };
}

/**
 * Reconciles authoritative Neon PostgreSQL trades into React state.
 * - Preserves referential equality when nothing changed (zero chart flicker).
 * - Always lets Neon settled/edited/deleted rows win over stale localStorage.
 * - Keeps currently running local active trades (expiry in the future) until Neon returns them.
 */
export function mergeAuthoritativeNeonTrades(
  localTrades: BinaryTrade[],
  serverTrades: Record<string, any>[],
  nowMs: number = Date.now()
): BinaryTrade[] {
  if (!Array.isArray(serverTrades)) return localTrades;

  const normalizedServer = serverTrades
    .filter((t) => t && (t.id || t.legacy_trade_id))
    .map(normalizeServerTradeRow);

  const serverIds = new Set(normalizedServer.map((t) => t.id));
  const stillRunningLocal = localTrades.filter((t) => {
    if (serverIds.has(String(t.id))) return false;
    return String(t.status || '').toLowerCase() === 'active' && Number(t.endTime || 0) > nowMs;
  });

  const combined = [...stillRunningLocal, ...normalizedServer].sort(
    (a, b) => Number(b.startTime || 0) - Number(a.startTime || 0)
  );

  if (combined.length === localTrades.length) {
    let same = true;
    for (let i = 0; i < combined.length; i += 1) {
      const a = combined[i];
      const b = localTrades[i];
      if (
        !b ||
        a.id !== b.id ||
        a.status !== b.status ||
        a.accountId !== b.accountId ||
        a.asset !== b.asset ||
        a.direction !== b.direction ||
        Number(a.endTime ?? 0) !== Number(b.endTime ?? 0) ||
        Math.abs(Number(a.strikePrice ?? 0) - Number(b.strikePrice ?? 0)) > 1e-8 ||
        Math.abs(Number(a.closePrice ?? 0) - Number(b.closePrice ?? 0)) > 1e-8 ||
        Math.abs(Number(a.investment ?? 0) - Number(b.investment ?? 0)) > 0.001 ||
        Math.abs(Number(a.payoutPercentage ?? 0) - Number(b.payoutPercentage ?? 0)) > 0.001 ||
        Math.abs(Number(a.creditedAmount ?? 0) - Number(b.creditedAmount ?? 0)) > 0.001 ||
        Math.abs(Number(a.pnl ?? 0) - Number(b.pnl ?? 0)) > 0.001
      ) {
        same = false;
        break;
      }
    }
    if (same) return localTrades;
  }

  return combined;
}

/**
 * Applies an immediate single-account authoritative response (from trade open,
 * trade settle, deposit, withdrawal, or demo balance reset) to local accounts.
 */
export function applyAuthoritativeAccountPatch(
  localAccounts: TradingAccount[],
  patch: {
    accountId?: string | null;
    account?: Partial<TradingAccount> | null;
    accountBalance?: number | null;
    tierHint?: string | null;
  }
): TradingAccount[] {
  const { accountId, account, accountBalance, tierHint } = patch;
  const resolvedBal =
    typeof accountBalance === 'number' && Number.isFinite(accountBalance)
      ? Number(accountBalance.toFixed(2))
      : typeof account?.currentBalance === 'number' && Number.isFinite(account.currentBalance)
      ? Number(account.currentBalance.toFixed(2))
      : null;

  if (!account && resolvedBal === null) {
    return localAccounts;
  }

  let matched = false;
  const next = localAccounts.map((acc) => {
    const isMatch =
      (accountId && acc.id === accountId) ||
      (account?.id && acc.id === account.id) ||
      (account?.loginId && acc.loginId === account.loginId) ||
      (!accountId && !account?.id && tierHint === 'demo' && isDemoLike(acc)) ||
      (!accountId && !account?.id && tierHint === 'personal' && isPersonalLike(acc));

    if (!isMatch) return acc;
    matched = true;

    const nextBal = resolvedBal !== null ? resolvedBal : acc.currentBalance;
    const nextEq =
      typeof account?.equity === 'number' && Number.isFinite(account.equity)
        ? Number(account.equity.toFixed(2))
        : nextBal;

    return {
      ...acc,
      ...(account || {}),
      id: account?.id || acc.id,
      currentBalance: nextBal,
      equity: nextEq,
    };
  });

  if (!matched && account && account.id) {
    return [...localAccounts, account as TradingAccount];
  }

  if (!hasAccountsBalanceChanged(localAccounts, next)) {
    return localAccounts;
  }

  return next;
}

export function dispatchBalanceSyncEvent(detail?: {
  reason?: string;
  accountId?: string;
  balance?: number;
}) {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('bft-balance-sync-requested', { detail: detail || {} }));
  } catch {
    // ignore in non-browser environments
  }
}
