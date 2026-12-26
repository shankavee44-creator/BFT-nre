import type { TradingAccount } from '../types';

export const BREACHED_OR_INACTIVE_ACCOUNT_STATUSES: ReadonlySet<string> = new Set([
  'breached',
  'hard_breached',
  'hard-breached',
  'soft_breached',
  'soft-breached',
  'failed',
  'disabled',
  'closed',
  'liquidated',
  'suspended',
  'archived',
  'terminated',
]);

const PERSONAL_OR_DEMO_BLOCKED_STATUSES: ReadonlySet<string> = new Set([
  'disabled',
  'closed',
  'liquidated',
  'suspended',
  'archived',
  'terminated',
]);

export function hasNonNullAccountTimestamp(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'number') return Number.isFinite(value) && value !== 0;
  if (value instanceof Date) return Number.isFinite(value.getTime()) && value.getTime() !== 0;
  const s = String(value).trim();
  if (!s) return false;
  const lower = s.toLowerCase();
  if (lower === '0' || lower === 'null' || lower === 'undefined' || lower === 'false') {
    return false;
  }
  return true;
}

export function isBreachedOrInactiveStatusString(raw: unknown): boolean {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return false;
  if (BREACHED_OR_INACTIVE_ACCOUNT_STATUSES.has(s)) return true;
  if (s.includes('breach')) return true;
  return false;
}

export function isDemoAccountLike(acc: Record<string, any>): boolean {
  const tier = String(acc.tier ?? acc.accountType ?? acc.account_type ?? '').trim().toLowerCase();
  const cat = String(acc.accountCategory ?? acc.account_category ?? '').trim().toLowerCase();
  const phase = String(acc.phase ?? '').trim().toLowerCase();
  const id = String(acc.id ?? '').trim().toUpperCase();
  return tier === 'demo' || cat === 'demo' || phase === 'demo' || id.startsWith('BFT-DEMO');
}

export function isPersonalLiveAccountLike(acc: Record<string, any>): boolean {
  const tier = String(acc.tier ?? acc.accountType ?? acc.account_type ?? '').trim().toLowerCase();
  const cat = String(acc.accountCategory ?? acc.account_category ?? '').trim().toLowerCase();
  const phase = String(acc.phase ?? '').trim().toLowerCase();
  const id = String(acc.id ?? '').trim().toUpperCase();
  return (
    tier === 'personal' ||
    tier === 'personal_live' ||
    tier === 'self_funded' ||
    tier === 'self_capital' ||
    cat === 'personal_live' ||
    phase === 'personal_live' ||
    phase === 'personal' ||
    id.startsWith('BFT-LIVE') ||
    id.startsWith('BFT-PERS') ||
    id.startsWith('SELF-')
  );
}

/**
 * Strict, case-insensitive check for ANY breached, failed, disabled, closed,
 * liquidated, suspended, archived, or inactive trading/funded account record.
 *
 * Checks:
 * - `status`, `state`, `account_status` / `accountStatus`, `phase`
 * - `is_breached === true` / `isBreached === true`
 * - `is_active === false` / `isActive === false` / `active === false`
 * - `breached_at`, `breachedAt`, `disabled_at`, `disabledAt`, `closed_at`, `closedAt`
 * - `breachType` / `breach_type`
 */
export function isAccountRecordBreachedOrInactive(account: unknown): boolean {
  if (!account || typeof account !== 'object') return false;
  const a = account as Record<string, any>;

  if (a.is_active === false || a.isActive === false || a.active === false) {
    return true;
  }

  if (
    hasNonNullAccountTimestamp(a.disabled_at ?? a.disabledAt) ||
    hasNonNullAccountTimestamp(a.closed_at ?? a.closedAt)
  ) {
    return true;
  }

  const isDemoOrPersonal = isDemoAccountLike(a) || isPersonalLiveAccountLike(a);
  if (isDemoOrPersonal) {
    const candidates = [a.status, a.state, a.account_status, a.accountStatus];
    for (const raw of candidates) {
      const s = String(raw ?? '').trim().toLowerCase();
      if (s && PERSONAL_OR_DEMO_BLOCKED_STATUSES.has(s)) {
        return true;
      }
    }
    return false;
  }

  if (a.is_breached === true || a.isBreached === true) {
    return true;
  }

  if (hasNonNullAccountTimestamp(a.breached_at ?? a.breachedAt)) {
    return true;
  }

  const breachType = String(a.breachType ?? a.breach_type ?? '').trim().toLowerCase();
  if (breachType === 'hard' || breachType === 'soft' || breachType.includes('breach')) {
    return true;
  }

  const statusCandidates = [
    a.status,
    a.state,
    a.account_status,
    a.accountStatus,
    a.phase,
  ];
  for (const raw of statusCandidates) {
    if (isBreachedOrInactiveStatusString(raw)) {
      return true;
    }
  }

  return false;
}

export function isWalletRecordBreachedOrInactive(wallet: unknown, nowMs: number = Date.now()): boolean {
  if (!wallet || typeof wallet !== 'object') return false;
  const w = wallet as Record<string, any>;

  if (w.is_breached === true || w.isBreached === true) return true;
  if (w.is_active === false || w.isActive === false || w.active === false) return true;

  if (
    hasNonNullAccountTimestamp(w.breached_at ?? w.breachedAt) ||
    hasNonNullAccountTimestamp(w.disabled_at ?? w.disabledAt) ||
    hasNonNullAccountTimestamp(w.closed_at ?? w.closedAt)
  ) {
    return true;
  }

  const statusCandidates = [w.status, w.state, w.account_status, w.accountStatus, w.phase];
  for (const raw of statusCandidates) {
    const s = String(raw ?? '').trim().toLowerCase();
    if (!s) continue;
    if (s === 'soft_breach' || s === 'soft-breach' || s === 'soft_breached' || s === 'soft-breached') {
      const untilRaw = w.soft_breach_until ?? w.softBreachUntil;
      const untilMs = untilRaw ? Date.parse(String(untilRaw)) : NaN;
      if (!Number.isFinite(untilMs) || untilMs > nowMs) {
        return true;
      }
      continue;
    }
    if (s === 'hard_breach' || s === 'hard-breach' || isBreachedOrInactiveStatusString(s)) {
      return true;
    }
  }

  return false;
}

function findMatchingWalletForRecord(
  wallets: unknown[] | undefined,
  account: Record<string, any>
): Record<string, any> | null {
  if (!Array.isArray(wallets) || wallets.length === 0) return null;
  const ids = [account.id, account.supabaseAccountId, account.loginId]
    .filter((v) => v !== undefined && v !== null)
    .map((v) => String(v).trim())
    .filter(Boolean);
  if (ids.length === 0) return null;

  for (const w of wallets) {
    if (!w || typeof w !== 'object') continue;
    const rec = w as Record<string, any>;
    const wAccId = rec.account_id ? String(rec.account_id).trim() : '';
    const wId = rec.id ? String(rec.id).trim() : '';
    if (ids.includes(wAccId) || ids.includes(wId)) {
      return rec;
    }
  }
  return null;
}

/**
 * Shared selector/normalizer used at hydration boundaries, mobile header pill,
 * and mobile `TRADING ACCOUNTS` switcher dropdown.
 */
export function filterEligibleActiveAccounts<T>(
  accounts: readonly T[] | null | undefined,
  wallets?: readonly unknown[]
): T[] {
  if (!Array.isArray(accounts)) return [];
  const walletArr = Array.isArray(wallets) ? (wallets as unknown[]) : undefined;
  return accounts.filter((item): item is T => {
    if (!item || typeof item !== 'object') return false;
    const rec = item as Record<string, any>;
    if (isAccountRecordBreachedOrInactive(rec)) return false;
    if (!isDemoAccountLike(rec) && !isPersonalLiveAccountLike(rec) && walletArr && walletArr.length > 0) {
      const matchedWallet = findMatchingWalletForRecord(walletArr, rec);
      if (matchedWallet && isWalletRecordBreachedOrInactive(matchedWallet)) {
        return false;
      }
    }
    return true;
  });
}

export function isSingleAccountEligible(
  account: unknown,
  wallets?: readonly unknown[]
): boolean {
  if (!account || typeof account !== 'object') return false;
  return filterEligibleActiveAccounts([account], wallets).length === 1;
}

function accountMatchesLookupId(acc: Record<string, any>, targetId: string): boolean {
  const clean = targetId.trim();
  if (!clean) return false;
  if (
    String(acc.id || '') === clean ||
    String(acc.supabaseAccountId || '') === clean ||
    String(acc.loginId || '') === clean
  ) {
    return true;
  }
  if ((clean === 'personal_live' || clean.startsWith('BFT-PERS')) && isPersonalLiveAccountLike(acc)) {
    return true;
  }
  if ((clean === 'demo' || clean.startsWith('BFT-DEMO')) && isDemoAccountLike(acc)) {
    return true;
  }
  return false;
}

/**
 * Resolves the active account ONLY from eligible non-breached accounts.
 * If `preferredId` is absent or points to a breached/inactive/missing account,
 * falls back in priority order:
 *   1. Eligible `live_funded` (funded phase / instant)
 *   2. Other eligible funded/challenge
 *   3. Eligible `self_capital` (personal live)
 *   4. Eligible `demo`
 */
export function resolveFallbackActiveAccount<T extends Record<string, any>>(
  accounts: readonly T[] | null | undefined,
  preferredId?: string | null,
  wallets?: readonly unknown[]
): T | undefined {
  const eligible = filterEligibleActiveAccounts(accounts, wallets);
  if (eligible.length === 0) return undefined;

  const cleanPreferred = String(preferredId || '').trim();
  if (cleanPreferred) {
    const matched = eligible.find((acc) => accountMatchesLookupId(acc, cleanPreferred));
    if (matched) return matched;
  }

  const isRealFunded = (acc: Record<string, any>) => {
    if (isDemoAccountLike(acc) || isPersonalLiveAccountLike(acc)) return false;
    const phase = String(acc.phase || '').trim().toLowerCase();
    const tier = String(acc.tier || acc.accountType || acc.account_type || '').trim().toLowerCase();
    return phase === 'funded' || tier === 'instant' || tier === 'live_funded';
  };

  return (
    eligible.find((a) => isRealFunded(a)) ||
    eligible.find((a) => !isDemoAccountLike(a) && !isPersonalLiveAccountLike(a)) ||
    eligible.find((a) => isPersonalLiveAccountLike(a)) ||
    eligible.find((a) => isDemoAccountLike(a)) ||
    eligible[0]
  );
}

/**
 * Strips breached/inactive funded accounts from cached storage arrays and returns
 * a sanitized active account fallback ID.
 */
export function purgeBreachedAccountsFromCacheList<T extends Partial<TradingAccount>>(
  cachedAccounts: readonly T[] | null | undefined,
  cachedActiveId?: string | null,
  wallets?: readonly unknown[]
): {
  eligibleAccounts: T[];
  nextActiveId: string;
  didPurgeAccounts: boolean;
  didSwitchActive: boolean;
} {
  const rawList = Array.isArray(cachedAccounts) ? cachedAccounts : [];
  const eligibleAccounts = filterEligibleActiveAccounts(rawList, wallets);
  const didPurgeAccounts = eligibleAccounts.length !== rawList.length;

  const cleanActive = String(cachedActiveId || '').trim();
  const fallback = resolveFallbackActiveAccount(
    eligibleAccounts as Record<string, any>[],
    cleanActive,
    wallets
  ) as T | undefined;
  const nextActiveId = fallback?.id ? String(fallback.id) : '';
  const didSwitchActive = Boolean(cleanActive) && cleanActive !== nextActiveId;

  return {
    eligibleAccounts,
    nextActiveId,
    didPurgeAccounts,
    didSwitchActive,
  };
}
