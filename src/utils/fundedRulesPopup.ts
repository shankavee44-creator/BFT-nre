import type { TradingAccount } from '../types';
import {
  isAccountRecordBreachedOrInactive,
  isDemoAccountLike,
  isPersonalLiveAccountLike,
} from './accountBreachFilter';
import { isRealFundedAccount } from './propRules';

export interface FundedRulePopupItem {
  id: string;
  label: string;
  value: string;
}

/**
 * Canonical compact list of Funded Rules shown whenever the active account
 * transitions into an eligible Funded account.
 */
export const FUNDED_RULES_POPUP_ITEMS: readonly FundedRulePopupItem[] = [
  { id: 'min-duration', label: 'Minimum trade duration', value: '≥ 30s' },
  { id: 'max-stake', label: 'Max stake per trade', value: '≤ 2% of capital' },
  { id: 'max-open', label: 'Max open trades per asset', value: '1' },
  { id: 'prohibited-strategies', label: 'Martingale & Hedging', value: 'Not allowed' },
  { id: 'max-loss', label: 'Max loss limit', value: '12%' },
  { id: 'aml-policy', label: 'Gambling & money laundering', value: 'Not allowed' },
  { id: 'profit-split', label: 'Profit split', value: '90% / 10%' },
] as const;

/**
 * Returns true strictly for active, non-breached Funded accounts.
 * Explicitly excludes Demo accounts, Personal Live (self-capital) accounts,
 * and breached/terminated/inactive accounts.
 */
export function isFundedRulesPopupAccount(account?: TradingAccount | null): boolean {
  if (!account) return false;
  const record = account as Record<string, any>;
  if (isDemoAccountLike(record) || isPersonalLiveAccountLike(record)) return false;
  if (isAccountRecordBreachedOrInactive(record)) return false;

  const category = String(record.accountCategory ?? record.account_category ?? '')
    .trim()
    .toLowerCase();
  const tier = String(record.tier ?? record.accountType ?? record.account_type ?? '')
    .trim()
    .toLowerCase();
  const phase = String(record.phase ?? '').trim().toLowerCase();

  return (
    isRealFundedAccount(account) ||
    category === 'funded' ||
    tier === 'funded' ||
    tier === 'live_funded' ||
    phase === 'funded'
  );
}

/**
 * Pure transition guard: opens the popup EVERY time the active account ID
 * transitions into an eligible Funded account (including initial load when
 * `previousAccountId` is null/empty), and never re-opens on background refreshes
 * of the same active account ID.
 */
export function evaluateFundedRulesTransition(input: {
  isAuthenticated: boolean;
  previousAccountId: string | null;
  nextAccount: TradingAccount | null;
}): { shouldOpen: boolean; nextObservedAccountId: string | null } {
  if (!input.isAuthenticated || !input.nextAccount || !input.nextAccount.id) {
    return {
      shouldOpen: false,
      nextObservedAccountId: input.isAuthenticated ? input.previousAccountId : null,
    };
  }

  const nextId = String(input.nextAccount.id).trim();
  if (!nextId) {
    return { shouldOpen: false, nextObservedAccountId: input.previousAccountId };
  }

  if (input.previousAccountId === nextId) {
    return { shouldOpen: false, nextObservedAccountId: nextId };
  }

  return {
    shouldOpen: isFundedRulesPopupAccount(input.nextAccount),
    nextObservedAccountId: nextId,
  };
}
