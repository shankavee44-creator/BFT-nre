import { TradingAccount } from '../types';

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
  const s = String(status || '').toLowerCase();
  return s === 'breached' || s === 'hard-breached' || s === 'hard_breached';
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
    const incoming = normalize({
      ...rawIncoming,
      ownerId: rawIncoming.ownerId || options.ownerId,
      ownerEmail: rawIncoming.ownerEmail || options.ownerEmail,
    });

    const localAcc = findMatchingAccountInList(localAccounts, incoming);
    if (!localAcc) {
      return incoming;
    }

    const isProtected =
      protectedSet.has(incoming.id) ||
      protectedSet.has(localAcc.id) ||
      (isDemoLike(incoming) && protectedSet.has('__demo__')) ||
      (isPersonalLike(incoming) && protectedSet.has('__personal__'));

    const serverIsHardBreached = isTerminalBreachStatus(incoming.status);
    const localIsHardBreached = isTerminalBreachStatus(localAcc.status);
    const localIsSoftBreached = isSoftBreachStatus(localAcc.status);
    const localIsPassed = isPassedStatus(localAcc.status);

    const resolvedStatus =
      options.trustServerStatus || options.forceAuthoritative || serverIsHardBreached
        ? incoming.status
        : localIsHardBreached || localIsSoftBreached || localIsPassed
        ? localAcc.status
        : incoming.status;

    const nextBalance = isProtected
      ? Number(localAcc.currentBalance)
      : Number(incoming.currentBalance);
    const nextEquity = isProtected
      ? Number(localAcc.equity ?? localAcc.currentBalance)
      : Number(incoming.equity ?? incoming.currentBalance);

    return normalize({
      ...localAcc,
      ...incoming,
      supabaseAccountId: localAcc.supabaseAccountId || incoming.supabaseAccountId,
      currentBalance: Number.isFinite(nextBalance) ? Number(nextBalance.toFixed(2)) : localAcc.currentBalance,
      equity: Number.isFinite(nextEquity) ? Number(nextEquity.toFixed(2)) : localAcc.equity,
      startingDayEquity:
        localIsSoftBreached || isProtected
          ? localAcc.startingDayEquity
          : incoming.startingDayEquity ?? localAcc.startingDayEquity,
      status: resolvedStatus,
      breachType: incoming.breachType || localAcc.breachType,
      breachReason: incoming.breachReason || localAcc.breachReason,
      softBreachResetTime: localAcc.softBreachResetTime || incoming.softBreachResetTime,
      tradesCount: Math.max(Number(localAcc.tradesCount || 0), Number(incoming.tradesCount || 0)),
      winRate: Number(incoming.winRate || 0) || Number(localAcc.winRate || 0),
    });
  });

  // Preserve any local non-default funded accounts not yet returned if server list is partial
  for (const prevAcc of localAccounts) {
    const existsInMerged = findMatchingAccountInList(merged, prevAcc);
    if (!existsInMerged && !isPersonalLike(prevAcc) && !isDemoLike(prevAcc)) {
      merged.push(normalize(prevAcc));
    }
  }

  if (!hasAccountsBalanceChanged(localAccounts, merged)) {
    return localAccounts;
  }

  return merged;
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
