import type { TradingAccount } from '../types';
import {
  filterEligibleActiveAccounts,
  isDemoAccountLike,
  isPersonalLiveAccountLike,
} from './accountBreachFilter';
import {
  isDemoAccount,
  isPersonalLiveAccount,
  resolveAccountBadgeMeta,
} from './propRules';

export interface MobileDockComparableProps {
  assetSymbol: string;
  assetPayout: number;
  effectiveInvestment: number;
  duration: number;
  expiryMode: 'timer' | 'time';
  clockExpiryMs?: number | null;
  clockExpiryLabel?: string;
  activeClockIntervalSeconds?: number | null;
  investment: number;
  investmentMode: 'usd' | 'percent';
  pendingOrderEnabled: boolean;
  pendingTriggerPrice?: string;
  isSoftBreached: boolean;
  isHardBreached: boolean;
  riskBarricaded: boolean;
  isFundedRestricted?: boolean;
  tradeError?: string | null;
  tradeSuccess?: string | null;
  activeTradesCount: number;
  latestActiveTradeId?: string | null;
  nowMs?: number;
  closedTradesCount: number;
  dailyDrawdownPercent: number;
  isTradesDrawerOpen: boolean;
  activeTradesTab?: string;
}

/**
 * Formats an active account into a clean, user-friendly mobile label.
 * Preserves the exact "Demo Account" label and NEVER leaks raw `BFT-XXXXX` IDs.
 */
export function formatMobileAccountLabel(
  account: Partial<TradingAccount> | Record<string, any> | null | undefined,
  options?: { allowDirectLiveLabel?: boolean }
): 'Demo Account' | 'Live Account' | 'Funded Account' | 'Direct Live Funded' {
  if (!account) return 'Demo Account';
  if (isDemoAccount(account as TradingAccount) || isDemoAccountLike(account as Record<string, any>)) {
    return 'Demo Account';
  }
  if (
    isPersonalLiveAccount(account as TradingAccount) ||
    isPersonalLiveAccountLike(account as Record<string, any>)
  ) {
    return 'Live Account';
  }
  if (options?.allowDirectLiveLabel) {
    const badge = resolveAccountBadgeMeta(account as TradingAccount);
    if (badge.account_tier === 'CHALLENGE' && !badge.isPassedChallenge) {
      return 'Direct Live Funded';
    }
  }
  return 'Funded Account';
}

/**
 * Compact 1-word account mode tag for mobile drawer summary lines.
 * Never returns raw account IDs such as `BFT-XXXXX`.
 */
export function formatMobileAccountShortType(
  account: Partial<TradingAccount> | Record<string, any> | null | undefined
): 'Demo' | 'Live' | 'Funded' {
  const full = formatMobileAccountLabel(account);
  if (full === 'Demo Account') return 'Demo';
  if (full === 'Live Account') return 'Live';
  return 'Funded';
}

/**
 * Filters out all breached/inactive accounts and deterministically ranks
 * active mobile switcher accounts: Real Funded -> Personal Live -> Funded/Challenge -> Demo.
 */
export function sortMobileEligibleAccounts<T extends Partial<TradingAccount>>(
  accounts: readonly T[] | null | undefined,
  activeAccountId?: string | null,
  wallets?: readonly unknown[]
): T[] {
  const eligible = filterEligibleActiveAccounts(accounts, wallets);
  const rank = (item: T): number => {
    const badge = resolveAccountBadgeMeta(item as TradingAccount);
    if (badge.account_tier === 'REAL_FUNDED') return 0;
    if (isPersonalLiveAccount(item as TradingAccount) || isPersonalLiveAccountLike(item as Record<string, any>)) {
      return 1;
    }
    if (isDemoAccount(item as TradingAccount) || isDemoAccountLike(item as Record<string, any>)) {
      return 3;
    }
    return 2;
  };

  return [...eligible].sort((a, b) => {
    const rDiff = rank(a) - rank(b);
    if (rDiff !== 0) return rDiff;
    if (activeAccountId) {
      if (a.id === activeAccountId && b.id !== activeAccountId) return -1;
      if (b.id === activeAccountId && a.id !== activeAccountId) return 1;
    }
    return 0;
  });
}

/**
 * Concise single-line funded rules cue for the mobile trade dock.
 * Returns null for unrestricted Demo or Personal Live accounts.
 */
export function formatFundedRulesCue(isFundedRestricted?: boolean): string | null {
  if (!isFundedRestricted) return null;
  return 'Funded · ≥30s · 2% max';
}

/**
 * Formats a duration in seconds for the compact mobile trade dock display
 * (e.g. 60 -> "01:00 min", 30 -> "00:30 min", 3600 -> "01:00:00").
 */
export function formatMobileDurationDisplay(seconds: number): string {
  const safeSec = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 60));
  const h = Math.floor(safeSec / 3600);
  const m = Math.floor((safeSec % 3600) / 60);
  const s = safeSec % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  if (h > 0) {
    return `${pad(h)}:${pad(m)}:${pad(s)}`;
  }
  return `${pad(m)}:${pad(s)} min`;
}

/**
 * Pure React.memo equality predicate for QuotexMobileDock.
 * Skips tick-driven re-renders completely when no active trades are running,
 * and quantizes countdown updates to whole-second boundaries when trades are open.
 */
export function shouldMobileDockSkipRender(
  prev: MobileDockComparableProps,
  next: MobileDockComparableProps
): boolean {
  if (
    prev.assetSymbol !== next.assetSymbol ||
    prev.assetPayout !== next.assetPayout ||
    prev.effectiveInvestment !== next.effectiveInvestment ||
    prev.duration !== next.duration ||
    prev.expiryMode !== next.expiryMode ||
    prev.clockExpiryMs !== next.clockExpiryMs ||
    prev.clockExpiryLabel !== next.clockExpiryLabel ||
    prev.activeClockIntervalSeconds !== next.activeClockIntervalSeconds ||
    prev.investment !== next.investment ||
    prev.investmentMode !== next.investmentMode ||
    prev.pendingOrderEnabled !== next.pendingOrderEnabled ||
    prev.pendingTriggerPrice !== next.pendingTriggerPrice ||
    prev.isSoftBreached !== next.isSoftBreached ||
    prev.isHardBreached !== next.isHardBreached ||
    prev.riskBarricaded !== next.riskBarricaded ||
    prev.isFundedRestricted !== next.isFundedRestricted ||
    prev.tradeError !== next.tradeError ||
    prev.tradeSuccess !== next.tradeSuccess ||
    prev.activeTradesCount !== next.activeTradesCount ||
    prev.latestActiveTradeId !== next.latestActiveTradeId ||
    prev.closedTradesCount !== next.closedTradesCount ||
    prev.dailyDrawdownPercent !== next.dailyDrawdownPercent ||
    prev.isTradesDrawerOpen !== next.isTradesDrawerOpen ||
    prev.activeTradesTab !== next.activeTradesTab
  ) {
    return false;
  }

  // Zero re-renders on timer ticks when there are no active trades open
  if (next.activeTradesCount <= 0) {
    return true;
  }

  // When an active trade is open, only re-render on whole-second countdown changes
  const prevSec = Math.floor((prev.nowMs ?? 0) / 1000);
  const nextSec = Math.floor((next.nowMs ?? 0) / 1000);
  return prevSec === nextSec;
}
