import { supabase, SUPABASE_URL } from './supabase.ts';
import type {
  TradingAccount,
  UserProfile,
  WithdrawalRequest,
  ReferralRecord,
  ReferralLevel,
  KYCStatus,
} from '../types/index.ts';
import {
  isPersonalLiveAccount,
  isDemoAccount,
  getDynamicAccountLimits,
  sanitizeAccountForAntiBreach,
  normalizeDatabaseAccountStatus,
} from './propRules.ts';
import {
  filterEligibleActiveAccounts,
  isSingleAccountEligible,
  resolveFallbackActiveAccount,
} from './accountBreachFilter.ts';
import { computeFundedWithdrawalSplit, roundMoney2 } from './neonUnifiedEngine.ts';
import {
  extractProfileBonusState,
  interceptWithdrawalForBonusTurnover,
  syncProfileBonusColumnsToSupabase,
} from './depositBonus.ts';
import {
  DIRECT_USDT_TRC20_CONFIG,
  DEPOSIT_EXPIRY_MS,
  type UserPurchaseRecordInput,
  type NormalizedPurchaseRecord,
  type CryptoDepositAccountType,
  type CryptoDepositStatus,
  buildSupabaseUserPurchasePayload,
  buildSupabaseCryptoDepositRow,
  buildSupabaseCryptoDepositCoreRow,
  computeCryptoDepositVerificationCredit,
  isCryptoDepositExpired,
  mapPurchaseRecord,
  mergeRealtimePurchase,
} from '../config/directDeposit.ts';
import { isTwoFactorEnabledOnProfile } from './authOtpLogic.ts';
import { ensureTradeUuid } from './supabaseTradeSync.ts';
import {
  resolveDeterministicKycStatus,
  markKycVerifiedLock,
} from './kycVerification.ts';
import {
  mapPurchasedFundedWalletToTradingAccount,
  normalizeSupabaseFundedWalletRow,
  type PurchasedFundedWallet,
} from './fundedWalletAnalytics.ts';
import { mapFundedAccountRowToTradingAccount } from './fundedAccountsSync.ts';
import { evaluateHouseEdgeTradeSettlement } from './tradeSettlementMath.ts';


export {
  mapPurchaseRecord,
  mergeRealtimePurchase,
  buildSupabaseUserPurchasePayload,
};
export type { NormalizedPurchaseRecord, UserPurchaseRecordInput };

export type ProfileBalanceColumn = 'self_balance' | 'demo_balance' | 'funded_balance';

export type ProfileSyncSource = 'realtime' | 'poll' | 'initial' | 'direct';

export interface ApplyRealtimeProfileOptions {
  source?: ProfileSyncSource;
  nowMs?: number;
  userId?: string;
  userEmail?: string;
}

export interface RealtimeProfileSyncResult {
  updatedProfile: UserProfile;
  updatedAccounts: TradingAccount[];
  changed: boolean;
}

export interface ActiveTradeLedgerEntry {
  tradeId: string;
  accountId: string;
  column: ProfileBalanceColumn | null;
  stake: number;
  preTradeBalance: number;
  deductedBalance: number;
  placedAt: number;
  endTime: number;
}

export interface LocalBalanceMutationRecord {
  column: ProfileBalanceColumn;
  committedBalance: number;
  lockedPreTradeRemoteBalance?: number;
  updatedAt: number;
  confirmedBySupabase: boolean;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function toValidUuid(str?: string | null): string {
  if (!str) return '00000000-0000-4000-8000-000000000001';
  const clean = String(str).trim();
  if (UUID_REGEX.test(clean)) {
    return clean.toLowerCase();
  }
  let hash1 = 0;
  let hash2 = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    hash1 = (hash1 << 5) - hash1 + ch;
    hash1 |= 0;
    hash2 = (hash2 << 7) ^ hash2 + ch;
    hash2 |= 0;
  }
  const h1 = Math.abs(hash1).toString(16).padStart(8, '0');
  const h2 = Math.abs(hash2).toString(16).padStart(8, '0');
  const h3 = Math.abs(hash1 ^ hash2).toString(16).padStart(8, '0');
  const h4 = Math.abs(hash1 * 31 + hash2).toString(16).padStart(8, '0');
  const raw = (h1 + h2 + h3 + h4).slice(0, 32);
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-4${raw.slice(13, 16)}-a${raw.slice(17, 20)}-${raw.slice(20, 32)}`;
}
const PROFILE_SELECT_COLUMNS = '*';

// Authoritative in-memory & localStorage-backed ledger for active trades and post-trade balance guards
const LEDGER_STORAGE_KEY = 'bft_active_trades_ledger_v1';
const SETTLED_STORAGE_KEY = 'bft_settled_trades_v1';
const MUTATIONS_STORAGE_KEY = 'bft_local_balance_mutations_v1';

const activeTradesLedger = new Map<string, ActiveTradeLedgerEntry>();
const settledTradeIdsSet = new Set<string>();
const lastObservedRemoteBalances: Partial<Record<ProfileBalanceColumn, number>> = {};
const localBalanceMutations: Partial<Record<ProfileBalanceColumn, LocalBalanceMutationRecord>> = {};
let cachedSupabaseProfileUuid: string | null = null;
let ledgerRestored = false;

function persistLedgerState(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const entries = Array.from(activeTradesLedger.entries());
    localStorage.setItem(LEDGER_STORAGE_KEY, JSON.stringify(entries));
    localStorage.setItem(SETTLED_STORAGE_KEY, JSON.stringify(Array.from(settledTradeIdsSet)));
    localStorage.setItem(MUTATIONS_STORAGE_KEY, JSON.stringify(localBalanceMutations));
  } catch {
    // ignore
  }
}

function restoreLedgerState(nowMs: number = Date.now()): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const rawSettled = localStorage.getItem(SETTLED_STORAGE_KEY);
    if (rawSettled) {
      const arr = JSON.parse(rawSettled);
      if (Array.isArray(arr)) {
        for (const id of arr) {
          if (typeof id === 'string') settledTradeIdsSet.add(id);
        }
      }
    }

    const rawMutations = localStorage.getItem(MUTATIONS_STORAGE_KEY);
    if (rawMutations) {
      const obj = JSON.parse(rawMutations);
      if (obj && typeof obj === 'object') {
        for (const k of ['self_balance', 'demo_balance', 'funded_balance'] as ProfileBalanceColumn[]) {
          if (obj[k] && typeof obj[k] === 'object' && Number.isFinite(obj[k].committedBalance)) {
            if (nowMs - (obj[k].updatedAt || 0) < 60000) {
              localBalanceMutations[k] = obj[k];
            }
          }
        }
      }
    }

    const rawLedger = localStorage.getItem(LEDGER_STORAGE_KEY);
    if (rawLedger) {
      const entries = JSON.parse(rawLedger);
      if (Array.isArray(entries)) {
        for (const [id, entry] of entries) {
          if (entry && typeof entry === 'object' && entry.endTime > nowMs - 15000) {
            activeTradesLedger.set(id, entry);
          }
        }
      }
    }
  } catch {
    // ignore
  }
}

// Initial restore on module load
restoreLedgerState();

/**
 * Rehydrates active trades from persistent storage or Supabase user_trades on mount/refresh,
 * locking the balance so initial fetches and polls never override post-trade balances.
 */
export function rehydrateActiveTradesInLedger(
  trades: Array<{
    id: string;
    accountId?: string;
    accountTier?: string;
    investment?: number;
    startTime?: number;
    endTime?: number;
    status?: string;
  }>,
  nowMs: number = Date.now()
): void {
  if (!ledgerRestored) {
    restoreLedgerState(nowMs);
    ledgerRestored = true;
  }
  if (!Array.isArray(trades)) return;
  for (const trade of trades) {
    if (!trade || !trade.id) continue;
    const isAct = trade.status === 'active' || trade.status === 'OPEN';
    const isExpired = trade.endTime ? nowMs >= trade.endTime : false;
    if (isAct && !isExpired) {
      const col: ProfileBalanceColumn =
        trade.accountTier === 'personal' || String(trade.accountId || '').includes('PERS')
          ? 'self_balance'
          : trade.accountTier === 'demo' || String(trade.accountId || '').includes('DEMO')
          ? 'demo_balance'
          : 'funded_balance';

      if (!activeTradesLedger.has(trade.id)) {
        activeTradesLedger.set(trade.id, {
          tradeId: trade.id,
          accountId: trade.accountId || 'active-acc',
          column: col,
          stake: Number(trade.investment || 0),
          preTradeBalance: Number(trade.investment || 0),
          deductedBalance: 0,
          placedAt: trade.startTime || nowMs,
          endTime: trade.endTime || nowMs + 60000,
        });
      }
    } else if (trade.status === 'won' || trade.status === 'lost' || trade.status === 'tie') {
      settledTradeIdsSet.add(trade.id);
    }
  }
  persistLedgerState();
}

/**
 * Resolves which Supabase `profiles` balance column corresponds to a given TradingAccount.
 */
export function resolveAccountBalanceColumn(
  account: TradingAccount | null | undefined
): ProfileBalanceColumn | null {
  if (!account || isDemoAccount(account)) return 'demo_balance';
  if (isPersonalLiveAccount(account)) return 'self_balance';
  if (account.phase === 'funded') return 'funded_balance';
  return null;
}

/**
 * Resets the in-memory balance sync ledger (used by unit tests for clean isolation).
 */
export function resetBalanceSyncLedgerForTests(): void {
  activeTradesLedger.clear();
  settledTradeIdsSet.clear();
  delete lastObservedRemoteBalances.self_balance;
  delete lastObservedRemoteBalances.demo_balance;
  delete lastObservedRemoteBalances.funded_balance;
  delete localBalanceMutations.self_balance;
  delete localBalanceMutations.demo_balance;
  delete localBalanceMutations.funded_balance;
  cachedSupabaseProfileUuid = null;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LEDGER_STORAGE_KEY);
      localStorage.removeItem(SETTLED_STORAGE_KEY);
      localStorage.removeItem(MUTATIONS_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

/**
 * Returns true if there is currently any active (unsettled) trade for the specified balance column.
 */
export function hasActiveTradesForColumn(
  column: ProfileBalanceColumn,
  nowMs: number = Date.now()
): boolean {
  if (!ledgerRestored) {
    restoreLedgerState(nowMs);
    ledgerRestored = true;
  }
  for (const [id, entry] of activeTradesLedger.entries()) {
    // Auto-expire orphaned entries 15 seconds past their scheduled endTime
    if (entry.endTime > 0 && nowMs > entry.endTime + 15000) {
      activeTradesLedger.delete(id);
      persistLedgerState();
      continue;
    }
    if (entry.column === column) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a trade has already been settled to prevent duplicate settlement credits.
 */
export function isTradeAlreadySettled(tradeId: string): boolean {
  if (!tradeId) return false;
  return settledTradeIdsSet.has(tradeId) || settledTradeIdsSet.has(ensureTradeUuid(tradeId));
}

/**
 * Records an atomic balance deduction when a user places a trade:
 * - Immediately registers the active trade so real-time/polling listeners cannot overwrite the balance while active.
 * - Captures the pre-trade remote baseline so post-trade polls never jump back to pre-trade manual values.
 */
export function recordAtomicTradePlacement(params: {
  tradeId: string;
  accountId: string;
  column: ProfileBalanceColumn | null;
  stake: number;
  preTradeBalance: number;
  deductedBalance?: number;
  durationSeconds?: number;
  endTime?: number;
  nowMs?: number;
}): { deductedBalance: number } {
  const nowMs = params.nowMs ?? Date.now();
  const stake = Number(Math.max(0, params.stake).toFixed(2));
  const preTradeBalance = Number(params.preTradeBalance.toFixed(2));
  const deductedBalance =
    params.deductedBalance !== undefined
      ? Number(params.deductedBalance.toFixed(2))
      : Number(Math.max(0, preTradeBalance - stake).toFixed(2));
  const endTime =
    params.endTime ?? (params.durationSeconds ? nowMs + params.durationSeconds * 1000 : nowMs + 60000);

  const entry = {
    tradeId: params.tradeId,
    accountId: params.accountId,
    column: params.column,
    stake,
    preTradeBalance,
    deductedBalance,
    placedAt: nowMs,
    endTime,
  };

  activeTradesLedger.set(params.tradeId, entry);
  activeTradesLedger.set(ensureTradeUuid(params.tradeId), entry);


  if (params.column) {
    const existingMutation = localBalanceMutations[params.column];
    const baselineRemote =
      existingMutation?.lockedPreTradeRemoteBalance !== undefined
        ? existingMutation.lockedPreTradeRemoteBalance
        : lastObservedRemoteBalances[params.column] !== undefined
        ? lastObservedRemoteBalances[params.column]
        : preTradeBalance;

    localBalanceMutations[params.column] = {
      column: params.column,
      committedBalance: deductedBalance,
      lockedPreTradeRemoteBalance: baselineRemote,
      updatedAt: nowMs,
      confirmedBySupabase: false,
    };
  }

  persistLedgerState();
  return { deductedBalance };
}

/**
 * Accurately calculates the final post-trade balance when a trade closes (win, loss, or tie),
 * guaranteeing the stake was deducted once and adding the payout on win (or returning stake on tie).
 */
export function computeAuthoritativeSettledBalance(params: {
  tradeId: string;
  currentAccountBalance: number;
  stake: number;
  payoutPercentage: number;
  direction: 'CALL' | 'PUT' | string;
  strikePrice: number;
  closePrice: number;
  pipDecimals?: number;
}): {
  status: 'won' | 'lost' | 'tie';
  pnl: number;
  creditedAmount: number;
  finalBalance: number;
  closePrice: number;
  rawClosePrice: number;
  settlementAdjustmentReason: string | null;
} {
  const stake = Number(params.stake.toFixed(2));
  const evaluated = evaluateHouseEdgeTradeSettlement({
    stake,
    payoutRate: params.payoutPercentage,
    direction: params.direction,
    entryPrice: params.strikePrice,
    closePrice: params.closePrice,
    pipDecimals: params.pipDecimals,
  });

  const status: 'won' | 'lost' | 'tie' = evaluated.isWin ? 'won' : 'lost';
  const pnl = evaluated.pnl;
  const creditedAmount = evaluated.credit;

  const placementEntry = activeTradesLedger.get(params.tradeId);
  let baseBalanceAfterStakeDeduction = Number(params.currentAccountBalance.toFixed(2));

  if (placementEntry) {
    // If currentAccountBalance was somehow reverted to preTradeBalance instead of deductedBalance,
    // enforce the deducted balance so the stake is always accounted for accurately.
    const revertedToPreTrade =
      Math.abs(baseBalanceAfterStakeDeduction - placementEntry.preTradeBalance) < 0.005 &&
      Math.abs(placementEntry.preTradeBalance - placementEntry.deductedBalance) > 0.005;
    if (revertedToPreTrade) {
      baseBalanceAfterStakeDeduction = placementEntry.deductedBalance;
    }
  }

  const finalBalance = Number(
    Math.max(0, baseBalanceAfterStakeDeduction + creditedAmount).toFixed(2)
  );

  return {
    status,
    pnl,
    creditedAmount,
    finalBalance,
    closePrice: evaluated.effectiveClosePrice,
    rawClosePrice: evaluated.rawClosePrice,
    settlementAdjustmentReason: evaluated.settlementAdjustmentReason,
  };
}

/**
 * Records atomic trade settlement and locks the post-trade balance so real-time/polling listeners
 * reflect the true post-trade balance without jumping back to pre-trade manual values.
 */
export function recordAtomicTradeSettlement(params: {
  tradeId: string;
  accountId: string;
  column: ProfileBalanceColumn | null;
  finalBalance: number;
  nowMs?: number;
}): void {
  const nowMs = params.nowMs ?? Date.now();
  const placementEntry =
    activeTradesLedger.get(params.tradeId) ||
    activeTradesLedger.get(ensureTradeUuid(params.tradeId));

  activeTradesLedger.delete(params.tradeId);
  activeTradesLedger.delete(ensureTradeUuid(params.tradeId));
  settledTradeIdsSet.add(params.tradeId);
  settledTradeIdsSet.add(ensureTradeUuid(params.tradeId));


  const column = params.column ?? placementEntry?.column ?? null;
  if (column) {
    const existingMutation = localBalanceMutations[column];
    const baselineRemote =
      existingMutation?.lockedPreTradeRemoteBalance !== undefined
        ? existingMutation.lockedPreTradeRemoteBalance
        : placementEntry?.preTradeBalance ?? lastObservedRemoteBalances[column];

    localBalanceMutations[column] = {
      column,
      committedBalance: Number(params.finalBalance.toFixed(2)),
      lockedPreTradeRemoteBalance: baselineRemote,
      updatedAt: nowMs,
      confirmedBySupabase: false,
    };
  }

  persistLedgerState();
}

/**
 * Records a direct local balance change (e.g. deposit, withdrawal, or demo balance reset)
 * so polling does not revert it while the Supabase write is in flight.
 */
export function recordDirectBalanceCommit(
  column: ProfileBalanceColumn,
  newBalance: number,
  nowMs: number = Date.now()
): void {
  const rounded = Number(newBalance.toFixed(2));
  const baselineRemote = lastObservedRemoteBalances[column];
  localBalanceMutations[column] = {
    column,
    committedBalance: rounded,
    lockedPreTradeRemoteBalance: baselineRemote,
    updatedAt: nowMs,
    confirmedBySupabase: false,
  };
  persistLedgerState();
}

export interface WithdrawalDeductionResult {
  column: ProfileBalanceColumn;
  preWithdrawalBalance: number;
  newBalance: number;
  deductedAmount: number;
  traderPayoutAmount?: number;
  companySplitAmount?: number;
  updatedAccount: TradingAccount;
  updatedProfile: UserProfile;
}

/**
 * Pure helper: computes atomic withdrawal balance deduction for Personal Live (`self_balance`)
 * or Funded (`funded_balance`) accounts, locks the mutation against stale poll overrides,
 * and produces updated TradingAccount and UserProfile structures ready for UI and Supabase persistence.
 */
export function computeWithdrawalDeduction(params: {
  account: TradingAccount;
  userProfile: UserProfile;
  amount: number;
  nowMs?: number;
}): WithdrawalDeductionResult {
  const isPersonal = isPersonalLiveAccount(params.account);
  const column: ProfileBalanceColumn = isPersonal ? 'self_balance' : 'funded_balance';
  const grossAmount = Math.max(0, Number(params.amount));
  const nowMs = params.nowMs ?? Date.now();

  if (isPersonal) {
    const interception = interceptWithdrawalForBonusTurnover({
      userProfile: params.userProfile,
      account: params.account,
      requestedAmount: grossAmount,
      deductWithdrawalNow: true,
    });

    recordDirectBalanceCommit(column, interception.newSelfBalance, nowMs);

    if (
      (interception.bonusForfeited || interception.turnoverCompleted) &&
      (params.userProfile.id || params.userProfile.email || params.account.ownerId)
    ) {
      syncProfileBonusColumnsToSupabase({
        userId: params.userProfile.id || params.account.ownerId,
        userEmail: params.userProfile.email || params.account.ownerEmail,
        bonus_balance: interception.newBonusBalance,
        total_turnover_required: interception.newTotalTurnoverRequired,
        current_turnover: interception.newCurrentTurnover,
      }).catch(() => {});
    }

    return {
      column,
      preWithdrawalBalance: interception.preWithdrawalSelfBalance,
      newBalance: interception.newSelfBalance,
      deductedAmount: grossAmount,
      traderPayoutAmount: grossAmount,
      companySplitAmount: 0,
      updatedAccount: interception.updatedAccount || {
        ...params.account,
        currentBalance: interception.newSelfBalance,
        equity: interception.newSelfBalance,
        bonusBalance: interception.newBonusBalance,
        bonus_balance: interception.newBonusBalance,
      },
      updatedProfile: interception.updatedProfile,
    };
  }

  const preWithdrawalBalance =
    params.userProfile.fundedBalance !== undefined &&
    Math.abs(Number(params.userProfile.fundedBalance) - Number(params.account.currentBalance)) < 0.01
      ? Number(params.userProfile.fundedBalance)
      : Number(params.account.currentBalance);

  const baselineBalance = Math.max(
    0,
    Number(params.account.initialBalance || params.account.size || 0)
  );
  const splitPct = Number(params.account.profit_split_percent ?? 90);
  const split = computeFundedWithdrawalSplit({
    baselineBalance,
    currentBalance: preWithdrawalBalance,
    requestedAmount: grossAmount,
    profitSplitPercent: splitPct,
  });

  const companySplitAmount = split.valid ? split.companyShare : 0;
  const totalDeducted = split.valid ? split.totalAccountDebit : grossAmount;
  const newBalance = split.valid
    ? split.remainingBalance
    : Math.max(0, roundMoney2(preWithdrawalBalance - grossAmount));

  recordDirectBalanceCommit(column, newBalance, nowMs);

  const updatedAccount: TradingAccount = {
    ...params.account,
    currentBalance: newBalance,
    equity: newBalance,
  };

  const updatedProfile: UserProfile = {
    ...params.userProfile,
    fundedBalance: newBalance,
  };

  return {
    column,
    preWithdrawalBalance,
    newBalance,
    deductedAmount: totalDeducted,
    traderPayoutAmount: grossAmount,
    companySplitAmount,
    updatedAccount,
    updatedProfile,
  };
}

export interface WithdrawalRefundResult {
  column: ProfileBalanceColumn;
  preRefundBalance: number;
  newBalance: number;
  refundedAmount: number;
  updatedAccount?: TradingAccount;
  updatedProfile: UserProfile;
}

/**
 * Pure helper: computes atomic refund when a pending withdrawal is cancelled, restores the withdrawn
 * amount (plus any swept company profit-split on funded withdrawals) to the active account balance,
 * and locks the mutation against stale poll overrides.
 */
export function computeWithdrawalRefund(params: {
  amount: number;
  companySplitAmount?: number;
  accountType?: 'self' | 'funded' | string;
  account?: TradingAccount | null;
  userProfile: UserProfile;
  nowMs?: number;
}): WithdrawalRefundResult {
  const isPersonal =
    params.accountType === 'self' ||
    params.accountType === 'personal_live' ||
    params.accountType === 'self_funded' ||
    params.accountType === 'self_capital' ||
    (params.account && isPersonalLiveAccount(params.account)) ||
    (params.account && String(params.account.id).includes('PERS'));

  const column: ProfileBalanceColumn = isPersonal ? 'self_balance' : 'funded_balance';
  const traderAmount = Math.max(0, Number(params.amount));
  const companySplit =
    !isPersonal && Number.isFinite(Number(params.companySplitAmount))
      ? Math.max(0, Number(params.companySplitAmount))
      : 0;
  const refundAmount = roundMoney2(traderAmount + companySplit);

  const preRefundBalance = isPersonal
    ? (params.userProfile.selfBalance !== undefined ? params.userProfile.selfBalance : (params.account?.currentBalance ?? 0))
    : (params.account?.currentBalance ?? params.userProfile.fundedBalance ?? 0);

  const newBalance = roundMoney2(preRefundBalance + refundAmount);
  const nowMs = params.nowMs ?? Date.now();

  recordDirectBalanceCommit(column, newBalance, nowMs);

  const updatedAccount: TradingAccount | undefined = params.account
    ? {
        ...params.account,
        currentBalance: newBalance,
        equity: newBalance,
      }
    : undefined;

  const updatedProfile: UserProfile = {
    ...params.userProfile,
    selfBalance: isPersonal ? newBalance : params.userProfile.selfBalance,
    fundedBalance: !isPersonal ? newBalance : params.userProfile.fundedBalance,
  };

  return {
    column,
    preRefundBalance,
    newBalance,
    refundedAmount: refundAmount,
    updatedAccount,
    updatedProfile,
  };
}

/**
 * Determines whether an incoming balance value from Supabase (realtime or polling)
 * should be accepted or rejected (e.g. while a trade is active or if it's a stale pre-trade value).
 */
export function shouldAcceptRemoteBalance(
  column: ProfileBalanceColumn,
  incomingValue: number | undefined,
  currentLocalValue: number | undefined,
  source: ProfileSyncSource = 'realtime',
  nowMs: number = Date.now()
): boolean {
  if (incomingValue === undefined || !Number.isFinite(incomingValue)) {
    return false;
  }

  // 1. Strict Active Trade Lock: never override local balance while a trade is active on this mode
  if (hasActiveTradesForColumn(column, nowMs)) {
    return false;
  }

  const mutation = localBalanceMutations[column];
  if (mutation) {
    // If incoming remote value matches our locally committed post-trade balance, confirm & accept!
    if (Math.abs(incomingValue - mutation.committedBalance) < 0.005) {
      mutation.confirmedBySupabase = true;
      lastObservedRemoteBalances[column] = incomingValue;
      return true;
    }

    // If incoming value is the exact stale pre-trade manual balance from before the trade:
    const isStalePreTradeValue =
      mutation.lockedPreTradeRemoteBalance !== undefined &&
      Math.abs(incomingValue - mutation.lockedPreTradeRemoteBalance) < 0.005 &&
      Math.abs(mutation.committedBalance - mutation.lockedPreTradeRemoteBalance) > 0.005;

    if (isStalePreTradeValue) {
      // Background polls or initial fetches must NEVER revert a post-trade balance back to the pre-trade value.
      if (source === 'poll' || source === 'initial') {
        return false;
      }
      // Even on a realtime event, ignore stale echo events that arrive within 4.5s of our trade commit.
      if (nowMs - mutation.updatedAt < 4500) {
        return false;
      }
    }

    // While a local balance commit (e.g. Self Capital challenge deduction or trade settlement) is unconfirmed within 60s, block stale poll responses
    if ((source === 'poll' || source === 'initial') && !mutation.confirmedBySupabase && nowMs - mutation.updatedAt < 60000) {
      return false;
    }

    // Otherwise, this is a genuine new external/admin update in Supabase!
    delete localBalanceMutations[column];
    lastObservedRemoteBalances[column] = incomingValue;
    return true;
  }

  lastObservedRemoteBalances[column] = incomingValue;
  return true;
}

const knownProfileColumns = new Set<string>();
const unsupportedProfileColumns = new Set<string>();

export function recordKnownProfileColumns(row?: Record<string, any> | null): void {
  if (!row || typeof row !== 'object') return;
  for (const key of Object.keys(row)) {
    if (key) {
      knownProfileColumns.add(key);
      unsupportedProfileColumns.delete(key);
    }
  }
}

export function markUnsupportedProfileColumn(col?: string | null): void {
  if (!col) return;
  const clean = col.trim();
  if (clean) {
    unsupportedProfileColumns.add(clean);
    knownProfileColumns.delete(clean);
  }
}

function extractMissingColumnFromError(error: any): string | null {
  const msg = String(error?.message || error?.details || '');
  const m1 = msg.match(/Could not find the '([^']+)' column/i);
  if (m1?.[1]) return m1[1];
  const m2 = msg.match(/column "?([a-zA-Z0-9_]+)"? of relation "?profiles"? does not exist/i);
  if (m2?.[1]) return m2[1];
  const m3 = msg.match(/column profiles\.([a-zA-Z0-9_]+) does not exist/i);
  if (m3?.[1]) return m3[1];
  return null;
}

function buildSafeProfileBalancePayload(
  column: ProfileBalanceColumn,
  rounded: number
): Record<string, number> | null {
  const hasKnownSchema = knownProfileColumns.size > 0;
  const isColumnSupported = (col: string) => {
    if (unsupportedProfileColumns.has(col)) return false;
    if (hasKnownSchema && !knownProfileColumns.has(col)) return false;
    return true;
  };

  const payload: Record<string, number> = {};

  if (column === 'self_balance') {
    if (isColumnSupported('self_balance')) {
      payload.self_balance = rounded;
    }
    if (isColumnSupported('self_capital_balance')) {
      payload.self_capital_balance = rounded;
    }
    if (Object.keys(payload).length === 0 && isColumnSupported('balance')) {
      payload.balance = rounded;
    }
  } else {
    if (isColumnSupported(column)) {
      payload[column] = rounded;
    }
  }

  return Object.keys(payload).length > 0 ? payload : null;
}

/**
 * Atomically commits an updated account balance (`self_balance`, `demo_balance`, or `funded_balance`)
 * directly to the authenticated user's row in the Supabase `profiles` table and returns structured error info.
 */
export async function commitProfileBalanceToSupabaseWithResult(params: {
  userId?: string;
  userEmail?: string;
  column: ProfileBalanceColumn;
  newBalance: number;
}): Promise<{ ok: boolean; error?: string }> {
  const rounded = Number(params.newBalance.toFixed(2));

  const confirmLocalCommit = () => {
    lastObservedRemoteBalances[params.column] = rounded;
    if (localBalanceMutations[params.column]?.committedBalance === rounded) {
      localBalanceMutations[params.column]!.confirmedBySupabase = true;
    }
  };

  // Legacy Supabase is disconnected — authoritative balance persistence runs via Neon PostgreSQL `/api/*`.
  if (!SUPABASE_URL) {
    confirmLocalCommit();
    return { ok: true };
  }

  const candidateUuids = new Set<string>();
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    if (session?.user?.id && UUID_REGEX.test(session.user.id)) {
      candidateUuids.add(session.user.id);
    }
    const {
      data: { user },
    } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
    if (user?.id && UUID_REGEX.test(user.id)) {
      candidateUuids.add(user.id);
    }
  } catch {
    // ignore
  }

  if (cachedSupabaseProfileUuid && UUID_REGEX.test(cachedSupabaseProfileUuid)) {
    candidateUuids.add(cachedSupabaseProfileUuid);
  }
  if (params.userId && UUID_REGEX.test(params.userId)) {
    candidateUuids.add(params.userId);
  }

  let lastUpdateError: string | null = null;

  for (const uid of Array.from(candidateUuids)) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const safePayload = buildSafeProfileBalancePayload(params.column, rounded);
      if (!safePayload) {
        confirmLocalCommit();
        return { ok: true };
      }
      try {
        const { data, error } = await supabase
          .from('profiles')
          .update(safePayload)
          .eq('id', uid)
          .select('*');

        if (error) {
          const missingCol = extractMissingColumnFromError(error);
          if (missingCol) {
            markUnsupportedProfileColumn(missingCol);
            continue;
          }
          lastUpdateError = error.message;
          break;
        }

        if (Array.isArray(data) && data.length > 0) {
          recordKnownProfileColumns(data[0]);
          if (data[0]?.id && UUID_REGEX.test(String(data[0].id))) {
            cachedSupabaseProfileUuid = String(data[0].id);
          }
          confirmLocalCommit();
          return { ok: true };
        }
        break;
      } catch (err: any) {
        lastUpdateError = err?.message || 'Exception updating profiles balance';
        break;
      }
    }
  }

  const normalizedEmail = params.userEmail ? params.userEmail.trim().toLowerCase() : '';
  if (normalizedEmail) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const safePayload = buildSafeProfileBalancePayload(params.column, rounded);
      if (!safePayload) {
        confirmLocalCommit();
        return { ok: true };
      }
      try {
        const { data, error } = await supabase
          .from('profiles')
          .update(safePayload)
          .ilike('email', normalizedEmail)
          .select('*');

        if (error) {
          const missingCol = extractMissingColumnFromError(error);
          if (missingCol) {
            markUnsupportedProfileColumn(missingCol);
            continue;
          }
          lastUpdateError = error.message;
          break;
        }

        if (Array.isArray(data) && data.length > 0) {
          recordKnownProfileColumns(data[0]);
          if (data[0]?.id && UUID_REGEX.test(String(data[0].id))) {
            cachedSupabaseProfileUuid = String(data[0].id);
          }
          confirmLocalCommit();
          return { ok: true };
        }
        break;
      } catch (err: any) {
        lastUpdateError = err?.message || 'Exception updating profiles balance by email';
        break;
      }
    }
  }

  const errorMessage =
    lastUpdateError || 'No matching profile row updated (check RLS or auth session)';
  console.error('[Supabase profiles] Balance commit failed:', {
    column: params.column,
    newBalance: rounded,
    userId: params.userId,
    userEmail: normalizedEmail,
    error: errorMessage,
  });
  return { ok: false, error: errorMessage };
}

/**
 * Atomically commits an updated account balance (`self_balance`, `demo_balance`, or `funded_balance`)
 * directly to the authenticated user's row in the Supabase `profiles` table.
 */
export async function commitProfileBalanceToSupabase(params: {
  userId?: string;
  userEmail?: string;
  column: ProfileBalanceColumn;
  newBalance: number;
}): Promise<boolean> {
  const res = await commitProfileBalanceToSupabaseWithResult(params);
  return res.ok;
}

/**
 * Permanently locks a user's `kyc_status` to `'verified'` in both local state
 * and the live Supabase `profiles` table (matching by UUID and/or email) so
 * background polling or real-time updates never revert it to `'unverified'`.
 */
export async function commitKycVerifiedToSupabase(params: {
  userId?: string;
  userEmail?: string;
  fullName?: string;
}): Promise<boolean> {
  const { userId, userEmail, fullName } = params;
  markKycVerifiedLock({ userId, email: userEmail });

  const cleanEmail = userEmail ? String(userEmail).trim().toLowerCase() : '';
  const targetUuid =
    userId && UUID_REGEX.test(userId)
      ? userId
      : cachedSupabaseProfileUuid && UUID_REGEX.test(cachedSupabaseProfileUuid)
      ? cachedSupabaseProfileUuid
      : null;

  const updatePayload: Record<string, any> = {
    kyc_status: 'verified',
  };
  if (fullName && fullName.trim()) {
    updatePayload.full_name = fullName.trim();
  }

  let updated = false;
  if (targetUuid) {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .update(updatePayload)
        .eq('id', targetUuid)
        .select('id, kyc_status');
      if (!error && Array.isArray(data) && data.length > 0) {
        updated = true;
      }
    } catch {
      // ignore network error
    }
  }

  if (cleanEmail) {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .update(updatePayload)
        .ilike('email', cleanEmail)
        .select('id, kyc_status');
      if (!error && Array.isArray(data) && data.length > 0) {
        updated = true;
      }
    } catch {
      // ignore network error
    }
  }

  return updated;
}

/**
 * Pure helper: applies a Supabase `profiles` row (from initial fetch or real-time UPDATE/INSERT)
 * to the current UserProfile and TradingAccount[] state, maintaining strict separation between
 * Personal Live (`self_balance`), Demo (`demo_balance`), and Funded (`funded_balance`) modes
 * while protecting active trades and post-trade balances from stale overrides.
 */
export function applyRealtimeProfileUpdate(
  prevProfile: UserProfile,
  prevAccounts: TradingAccount[],
  row: Record<string, any> | null | undefined,
  options?: ApplyRealtimeProfileOptions
): RealtimeProfileSyncResult {
  if (!row || typeof row !== 'object') {
    return { updatedProfile: prevProfile, updatedAccounts: prevAccounts, changed: false };
  }

  recordKnownProfileColumns(row);

  if (typeof row.id === 'string' && UUID_REGEX.test(row.id)) {
    cachedSupabaseProfileUuid = row.id;
  }

  const source: ProfileSyncSource = options?.source ?? 'realtime';
  const nowMs = options?.nowMs ?? Date.now();

  const parseNumeric = (val: any): number | undefined => {
    if (val === undefined || val === null || val === '') return undefined;
    const num = Number(val);
    return Number.isFinite(num) ? num : undefined;
  };

  const rawSelf = (() => {
    const sc = parseNumeric(row.self_capital_balance);
    const sb = parseNumeric(row.self_balance);
    const mut = localBalanceMutations.self_balance;
    if (sc !== undefined && sb !== undefined) {
      if (mut) {
        if (Math.abs(sb - mut.committedBalance) < 0.005) return sb;
        if (Math.abs(sc - mut.committedBalance) < 0.005) return sc;
      }
      if (sc === 0 && sb > 0) return sb;
      if (sb === 0 && sc > 0) return sc;
      return sc;
    }
    return sc ?? sb;
  })();
  const rawDemo = parseNumeric(row.demo_balance);
  const rawFunded = parseNumeric(row.funded_balance);

  const acceptSelf = shouldAcceptRemoteBalance(
    'self_balance',
    rawSelf,
    prevProfile.selfBalance,
    source,
    nowMs
  );
  const acceptDemo = shouldAcceptRemoteBalance(
    'demo_balance',
    rawDemo,
    prevProfile.demoBalance,
    source,
    nowMs
  );
  const acceptFunded = shouldAcceptRemoteBalance(
    'funded_balance',
    rawFunded,
    prevProfile.fundedBalance,
    source,
    nowMs
  );

  const newSelf = acceptSelf
    ? rawSelf
    : localBalanceMutations.self_balance?.committedBalance ?? prevProfile.selfBalance;
  const newDemo = acceptDemo
    ? rawDemo
    : localBalanceMutations.demo_balance?.committedBalance ?? prevProfile.demoBalance;
  const newFunded = acceptFunded
    ? rawFunded
    : localBalanceMutations.funded_balance?.committedBalance ?? prevProfile.fundedBalance;

  // If a poll returned a stale pre-trade balance while we have an unconfirmed local mutation,
  // proactively re-commit the authoritative post-trade balance to Supabase.
  if (source === 'poll') {
    const uid = (typeof row.id === 'string' && row.id) || options?.userId || prevProfile.id;
    const uemail = (typeof row.email === 'string' && row.email) || options?.userEmail || prevProfile.email;
    if (!acceptSelf && rawSelf !== undefined && localBalanceMutations.self_balance) {
      commitProfileBalanceToSupabase({
        userId: uid,
        userEmail: uemail,
        column: 'self_balance',
        newBalance: localBalanceMutations.self_balance.committedBalance,
      }).catch(() => {});
    }
    if (!acceptDemo && rawDemo !== undefined && localBalanceMutations.demo_balance) {
      commitProfileBalanceToSupabase({
        userId: uid,
        userEmail: uemail,
        column: 'demo_balance',
        newBalance: localBalanceMutations.demo_balance.committedBalance,
      }).catch(() => {});
    }
    if (!acceptFunded && rawFunded !== undefined && localBalanceMutations.funded_balance) {
      commitProfileBalanceToSupabase({
        userId: uid,
        userEmail: uemail,
        column: 'funded_balance',
        newBalance: localBalanceMutations.funded_balance.committedBalance,
      }).catch(() => {});
    }
  }

  const syncUid = (typeof row.id === 'string' && row.id) || options?.userId || prevProfile.id;
  const syncEmail =
    (typeof row.email === 'string' && row.email) || options?.userEmail || prevProfile.email;

  const resolvedKycStatus: KYCStatus = resolveDeterministicKycStatus({
    serverProfileStatus: typeof row.kyc_status === 'string' ? row.kyc_status : null,
    fallbackLocalStatus: prevProfile.kycStatus,
    userId: syncUid,
    email: syncEmail,
  });

  const nextSelf = newSelf !== undefined ? newSelf : prevProfile.selfBalance;
  const nextDemo = newDemo !== undefined ? newDemo : prevProfile.demoBalance;
  const nextFunded = newFunded !== undefined ? newFunded : prevProfile.fundedBalance;
  const nextFullName =
    typeof row.full_name === 'string' && row.full_name.trim()
      ? row.full_name.trim()
      : prevProfile.fullName;
  const nextReferralCode =
    typeof row.referral_code === 'string' && row.referral_code.trim()
      ? row.referral_code.trim()
      : prevProfile.referralCode;
  const nextReferredBy =
    typeof row.referred_by === 'string' && row.referred_by.trim()
      ? row.referred_by.trim()
      : prevProfile.referredBy;
  const nextLocked =
    row.profile_locked !== undefined && row.profile_locked !== null
      ? Boolean(row.profile_locked)
      : prevProfile.profileLocked;
  const nextTwoFactor =
    row.two_factor_enabled !== undefined || row.is_2fa_enabled !== undefined
      ? isTwoFactorEnabledOnProfile(row)
      : prevProfile.twoFactorEnabled;
  const rawNumericId = row.numeric_id ?? row.numericId;
  const nextNumericId =
    rawNumericId !== undefined && rawNumericId !== null && String(rawNumericId).trim() !== ''
      ? String(rawNumericId).trim()
      : prevProfile.numericId ?? prevProfile.numeric_id;
  const nextOnboardingCompleted = Boolean(
    prevProfile.onboarding_completed ||
      prevProfile.onboardingCompleted ||
      row.onboarding_completed === true ||
      row.onboardingCompleted === true
  );

  const nextAvatarUrl =
    typeof row.avatar_url === 'string' && row.avatar_url.trim()
      ? row.avatar_url.trim()
      : prevProfile.avatarUrl;
  const nextPhone =
    typeof row.phone === 'string' && row.phone.trim()
      ? row.phone.trim()
      : prevProfile.phone;

  const bonusState = extractProfileBonusState(row, prevProfile);
  const prevBonusState = extractProfileBonusState(prevProfile);
  const bonusChanged =
    bonusState.bonus_balance !== prevBonusState.bonus_balance ||
    bonusState.total_turnover_required !== prevBonusState.total_turnover_required ||
    bonusState.current_turnover !== prevBonusState.current_turnover ||
    bonusState.has_used_bft100 !== prevBonusState.has_used_bft100;

  const profileChanged =
    nextSelf !== prevProfile.selfBalance ||
    nextSelf !== prevProfile.self_capital_balance ||
    nextDemo !== prevProfile.demoBalance ||
    nextFunded !== prevProfile.fundedBalance ||
    bonusChanged ||
    resolvedKycStatus !== prevProfile.kycStatus ||
    nextFullName !== prevProfile.fullName ||
    nextReferralCode !== prevProfile.referralCode ||
    nextReferredBy !== prevProfile.referredBy ||
    nextLocked !== prevProfile.profileLocked ||
    nextTwoFactor !== prevProfile.twoFactorEnabled ||
    nextAvatarUrl !== prevProfile.avatarUrl ||
    nextPhone !== prevProfile.phone ||
    nextOnboardingCompleted !== Boolean(prevProfile.onboarding_completed || prevProfile.onboardingCompleted) ||
    String(nextNumericId ?? '') !== String(prevProfile.numericId ?? prevProfile.numeric_id ?? '');

  const updatedProfile: UserProfile = profileChanged
    ? {
        ...prevProfile,
        id: typeof row.id === 'string' && row.id ? row.id : prevProfile.id,
        email: typeof row.email === 'string' && row.email ? row.email : prevProfile.email,
        fullName: nextFullName,
        phone: nextPhone,
        avatarUrl: nextAvatarUrl,
        referralCode: nextReferralCode,
        referredBy: nextReferredBy,
        kycStatus: resolvedKycStatus,
        profileLocked: nextLocked,
        twoFactorEnabled: nextTwoFactor,
        onboarding_completed: nextOnboardingCompleted,
        onboardingCompleted: nextOnboardingCompleted,
        selfBalance: nextSelf,
        self_capital_balance: nextSelf,
        demoBalance: nextDemo,
        fundedBalance: nextFunded,
        bonusBalance: bonusState.bonus_balance,
        bonus_balance: bonusState.bonus_balance,
        totalTurnoverRequired: bonusState.total_turnover_required,
        total_turnover_required: bonusState.total_turnover_required,
        currentTurnover: bonusState.current_turnover,
        current_turnover: bonusState.current_turnover,
        hasUsedBft100: bonusState.has_used_bft100,
        has_used_bft100: bonusState.has_used_bft100,
        numericId: nextNumericId,
        numeric_id: nextNumericId,
      }
    : prevProfile;

  let accountsChanged = false;
  const updatedAccounts = prevAccounts.map((acc) => {
    if (isPersonalLiveAccount(acc) && newSelf !== undefined) {
      if (
        acc.currentBalance !== newSelf ||
        acc.equity !== newSelf ||
        (acc.bonusBalance ?? 0) !== bonusState.bonus_balance ||
        (acc.totalTurnoverRequired ?? 0) !== bonusState.total_turnover_required ||
        (acc.currentTurnover ?? 0) !== bonusState.current_turnover
      ) {
        accountsChanged = true;
        return {
          ...acc,
          currentBalance: newSelf,
          equity: newSelf,
          bonusBalance: bonusState.bonus_balance,
          bonus_balance: bonusState.bonus_balance,
          totalTurnoverRequired: bonusState.total_turnover_required,
          total_turnover_required: bonusState.total_turnover_required,
          currentTurnover: bonusState.current_turnover,
          current_turnover: bonusState.current_turnover,
          startingDayEquity: newSelf > 0 && acc.startingDayEquity === 0 ? newSelf : acc.startingDayEquity,
          initialBalance: newSelf > 0 && acc.initialBalance === 0 ? newSelf : acc.initialBalance,
        };
      }
      return acc;
    }

    if (isDemoAccount(acc) && newDemo !== undefined) {
      if (acc.currentBalance !== newDemo || acc.equity !== newDemo) {
        accountsChanged = true;
        return {
          ...acc,
          currentBalance: newDemo,
          equity: newDemo,
        };
      }
      return acc;
    }

    if (acc.phase === 'funded' && !isPersonalLiveAccount(acc) && !isDemoAccount(acc) && newFunded !== undefined && newFunded > 0) {
      if (acc.currentBalance !== newFunded || acc.equity !== newFunded) {
        accountsChanged = true;
        return {
          ...acc,
          currentBalance: newFunded,
          equity: newFunded,
        };
      }
      return acc;
    }

    return acc;
  });

  return {
    updatedProfile,
    updatedAccounts: accountsChanged ? updatedAccounts : prevAccounts,
    changed: profileChanged || accountsChanged,
  };
}

export interface SupabaseWithdrawalInsertPayload {
  user_id: string;
  account_type: 'self' | 'funded';
  amount: number;
  fee: number;
  net_amount: number;
  status: 'pending';
  countdown_ends_at: string;
  payout_method: 'crypto' | 'bank';
  wallet_address: string | null;
  network_type: string | null;
  bank_name: string | null;
  account_holder_name: string | null;
  bank_account_number: string | null;
  branch_name: string | null;
}

export interface BuildWithdrawalPayloadInput {
  userId: string;
  accountType: 'self' | 'funded' | 'personal_live' | string;
  amount: number;
  fee: number;
  netAmount: number;
  status?: 'pending';
  countdownEndsAtIso?: string;
  nowMs?: number;
  payoutMethod: 'crypto' | 'bank' | 'crypto_trc20' | 'bank_transfer';
  walletAddress?: string | null;
  networkType?: string | null;
  bankName?: string | null;
  accountHolderName?: string | null;
  bankAccountNumber?: string | null;
  branchName?: string | null;
}

/**
 * Pure helper: constructs the exact Supabase `withdrawals` table insert payload
 * matching the database schema columns:
 * - `user_id` (UUID)
 * - `account_type` (text - `'self'` | `'funded'`)
 * - `amount` (numeric)
 * - `fee` (numeric)
 * - `net_amount` (numeric)
 * - `status` (text - default `'pending'`)
 * - `countdown_ends_at` (ISO timestamp for the 1-hour timer)
 * - `payout_method` (text - `'crypto'` | `'bank'`)
 * - `wallet_address`, `network_type` (for crypto withdrawals)
 * - `bank_name`, `account_holder_name`, `bank_account_number`, `branch_name` (for bank withdrawals)
 */
export function buildSupabaseWithdrawalInsertPayload(
  input: BuildWithdrawalPayloadInput
): SupabaseWithdrawalInsertPayload {
  const accountTypeLower = String(input.accountType || '').toLowerCase();
  let normalizedAccountType: 'self' | 'funded';
  
  if (['self', 'personal', 'personal_live'].includes(accountTypeLower)) {
    normalizedAccountType = 'self';
  } else if (['funded', 'instant'].includes(accountTypeLower)) {
    normalizedAccountType = 'funded';
  } else {
    // Default to 'funded' if explicitly 'funded', otherwise assume 'self' if that's safer, or throw
    // For now, default to 'self' as it seems more common for personal accounts
    normalizedAccountType = 'self';
  }

  const isBank =
    input.payoutMethod === 'bank' || input.payoutMethod === 'bank_transfer';
  const normalizedPayoutMethod: 'crypto' | 'bank' = isBank ? 'bank' : 'crypto';

  const baseNow = input.nowMs ?? Date.now();
  const countdownEndsAt =
    input.countdownEndsAtIso || new Date(baseNow + 60 * 60 * 1000).toISOString();

  const amountRounded = Number(Math.max(0, Number(input.amount || 0)).toFixed(2));
  const feeRounded = Number(Math.max(0, Number(input.fee || 0)).toFixed(2));
  const netRounded = Number(
    Math.max(0, Number(input.netAmount ?? amountRounded - feeRounded)).toFixed(2)
  );

  return {
    user_id: String(input.userId || '').trim(),
    account_type: normalizedAccountType,
    amount: amountRounded,
    fee: feeRounded,
    net_amount: netRounded,
    status: 'pending',
    countdown_ends_at: countdownEndsAt,
    payout_method: normalizedPayoutMethod,
    wallet_address:
      normalizedPayoutMethod === 'crypto'
        ? (input.walletAddress || '').trim() || null
        : null,
    network_type:
      normalizedPayoutMethod === 'crypto'
        ? (() => {
            const nt = (input.networkType || '').trim().toUpperCase();
            if (nt.includes('TRC') || nt.includes('TRON')) return 'TRC20';
            if (nt.includes('ERC') || nt.includes('ETH')) return 'ERC20';
            if (nt.includes('BEP') || nt.includes('BSC')) return 'BEP20';
            return 'TRC20'; // Default fallback
          })()
        : null,
    bank_name:
      normalizedPayoutMethod === 'bank'
        ? (input.bankName || '').trim() || null
        : null,
    account_holder_name:
      normalizedPayoutMethod === 'bank'
        ? (input.accountHolderName || '').trim() || null
        : null,
    bank_account_number:
      normalizedPayoutMethod === 'bank'
        ? (input.bankAccountNumber || '').trim() || null
        : null,
    branch_name:
      normalizedPayoutMethod === 'bank'
        ? (input.branchName || '').trim() || null
        : null,
  };
}

/**
 * Resolves the authenticated user's Supabase `user_id` UUID for `withdrawals` queries & inserts.
 */
export async function resolveSupabaseWithdrawalUserUuid(params: {
  userId?: string;
  userEmail?: string;
}): Promise<string> {
  if (params.userId && UUID_REGEX.test(params.userId.trim())) {
    cachedSupabaseProfileUuid = params.userId.trim();
    return params.userId.trim();
  }

  if (cachedSupabaseProfileUuid && UUID_REGEX.test(cachedSupabaseProfileUuid)) {
    return cachedSupabaseProfileUuid;
  }

  try {
    const {
      data: { user },
    } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
    if (user?.id && UUID_REGEX.test(user.id)) {
      cachedSupabaseProfileUuid = user.id;
      return user.id;
    }
  } catch {
    // ignore
  }

  if (params.userEmail) {
    try {
      const profileRow = await fetchSupabaseProfileRow({
        userId: params.userId,
        userEmail: params.userEmail,
      });
      if (profileRow?.id && UUID_REGEX.test(String(profileRow.id))) {
        cachedSupabaseProfileUuid = String(profileRow.id);
        return String(profileRow.id);
      }
    } catch {
      // ignore
    }
  }

  const fallbackUuid = toValidUuid(params.userId || params.userEmail || 'usr_bft_001');
  cachedSupabaseProfileUuid = fallbackUuid;

  if (params.userEmail || params.userId) {
    const email = (params.userEmail || `${fallbackUuid.slice(0, 8)}@client-bft.com`).toLowerCase();
    try {
      await supabase
        .from('profiles')
        .upsert(
          [
            {
              id: fallbackUuid,
              email,
              full_name: 'Trader User',
            },
          ],
          { onConflict: 'id' }
        );
    } catch (e) {
      console.error('Upsert failed', e);
    }
  }

  return fallbackUuid;
}

/**
 * Inserts a new withdrawal request into the Supabase `withdrawals` table using the exact column schema.
 */
export async function insertSupabaseWithdrawal(
  input: Omit<BuildWithdrawalPayloadInput, 'userId'> & {
    userId?: string;
    userEmail?: string;
  }
): Promise<{ ok: boolean; row?: Record<string, any>; error?: string }> {
  const resolvedUuid = await resolveSupabaseWithdrawalUserUuid({
    userId: input.userId,
    userEmail: input.userEmail,
  });

  if (!resolvedUuid) {
    return { ok: false, error: 'Could not resolve authenticated user UUID for Supabase.' };
  }

  const payload = buildSupabaseWithdrawalInsertPayload({
    ...input,
    userId: resolvedUuid,
  });

  try {
    const { data, error } = await supabase
      .from('withdrawals')
      .insert(payload)
      .select('*')
      .maybeSingle();

    if (!error) {
      return {
        ok: true,
        row: data || {
          ...payload,
          created_at: new Date().toISOString(),
        },
      };
    }

    // Fallback: if SELECT after INSERT is restricted by RLS, try plain insert without returning row
    const { error: plainError } = await supabase.from('withdrawals').insert(payload);
    if (!plainError) {
      return {
        ok: true,
        row: {
          ...payload,
          created_at: new Date().toISOString(),
        },
      };
    }

    return { ok: false, error: plainError.message || error.message };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Supabase withdrawal insert error' };
  }
}

/**
 * Helper to check if a withdrawal is strictly pending.
 */
export function isWithdrawalStrictlyPending(status: string | undefined | null): boolean {
  if (!status) return false;
  return status.trim().toLowerCase() === 'pending';
}

const activeCancellationLockSet = new Set<string>();

/**
 * Cancels a user's pending withdrawal request in Supabase (`status = 'cancelled'` or `'rejected'`).
 * Strictly validates that the withdrawal status is 'pending' before permitting cancellation.
 * If already 'cancelled', 'rejected', 'success', or 'completed', blocks cancellation and returns ok: false.
 */
export async function cancelSupabaseWithdrawal(params: {
  withdrawalId: string;
  userId?: string;
  userEmail?: string;
}): Promise<{
  ok: boolean;
  currentStatus?: string;
  row?: Record<string, any>;
  error?: string;
  alreadyCancelled?: boolean;
}> {
  if (!params.withdrawalId) {
    return { ok: false, error: 'Missing withdrawal ID', alreadyCancelled: false };
  }

  const cancellationKey = String(params.withdrawalId).trim();
  if (activeCancellationLockSet.has(cancellationKey)) {
    return {
      ok: false,
      error: `Cancellation request for #${cancellationKey.slice(0, 8)} is already being processed.`,
      alreadyCancelled: false,
    };
  }
  activeCancellationLockSet.add(cancellationKey);

  try {
    const resolvedUuid = await resolveSupabaseWithdrawalUserUuid({
      userId: params.userId,
      userEmail: params.userEmail,
    });

    let targetSupaId: string | null = UUID_REGEX.test(params.withdrawalId) ? params.withdrawalId : null;

    if (!targetSupaId) {
      const { data: allRows } = await supabase
        .from('withdrawals')
        .select('id, status, user_id, amount, gross_amount, created_at')
        .order('created_at', { ascending: false });

      if (allRows && allRows.length > 0) {
        const cleanId = String(params.withdrawalId).replace(/^WD-/, '').toLowerCase();
        const match = allRows.find((r: any) => {
          const rIdStr = String(r.id || '').toLowerCase();
          return (
            rIdStr === cleanId ||
            cleanId.includes(rIdStr.slice(0, 8)) ||
            rIdStr.includes(cleanId)
          );
        });
        if (match?.id) {
          targetSupaId = String(match.id);
        }
      }
    }

    if (!targetSupaId) {
      return {
        ok: false,
        error: `Withdrawal request #${cancellationKey.slice(0, 8)} not found in database or already cancelled.`,
        alreadyCancelled: true,
      };
    }

    // 1. Query current status in Supabase before attempting cancellation
    const { data: existingRow } = await supabase
      .from('withdrawals')
      .select('id, status, user_id, amount, gross_amount, account_type')
      .eq('id', targetSupaId)
      .maybeSingle();

    if (existingRow) {
      const currentStatus = String(existingRow.status || '').toLowerCase();
      if (currentStatus !== 'pending') {
        return {
          ok: false,
          currentStatus,
          error: `Cannot cancel withdrawal #${cancellationKey.slice(0, 8)}: request has already been marked as '${currentStatus}'.`,
          row: existingRow,
          alreadyCancelled: true,
        };
      }
    }

    // 2. Strict atomic update: only update if status is currently 'pending'
    const { data, error } = await supabase
      .from('withdrawals')
      .update({ status: 'cancelled', updated_at: new Date().toISOString() })
      .eq('id', targetSupaId)
      .eq('status', 'pending')
      .select('*')
      .maybeSingle();

    if (!error && data) {
      return { ok: true, currentStatus: 'cancelled', row: data, alreadyCancelled: false };
    }

    const { data: data2, error: err2 } = await supabase
      .from('withdrawals')
      .update({ status: 'cancelled' })
      .eq('id', targetSupaId)
      .eq('status', 'pending')
      .select('*')
      .maybeSingle();

    if (!err2 && data2) {
      return { ok: true, currentStatus: 'cancelled', row: data2, alreadyCancelled: false };
    }

    // Fallback to 'rejected' status if DB constraint requires 'rejected'
    const { data: fbData, error: fbError } = await supabase
      .from('withdrawals')
      .update({ status: 'rejected' })
      .eq('id', targetSupaId)
      .eq('status', 'pending')
      .select('*')
      .maybeSingle();

    if (!fbError && fbData) {
      return { ok: true, currentStatus: 'rejected', row: fbData, alreadyCancelled: false };
    }

    return {
      ok: false,
      error: `Withdrawal #${cancellationKey.slice(0, 8)} is no longer pending or has already been cancelled/refunded.`,
      alreadyCancelled: true,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Withdrawal cancellation failed.',
      alreadyCancelled: false,
    };
  } finally {
    activeCancellationLockSet.delete(cancellationKey);
  }
}

/**
 * Fetches all withdrawal rows from Supabase `withdrawals` for the authenticated user.
 */
export async function fetchSupabaseWithdrawalsForUser(params: {
  userId?: string;
  userEmail?: string;
}): Promise<Record<string, any>[]> {
  const resolvedUuid = await resolveSupabaseWithdrawalUserUuid(params);
  if (!resolvedUuid) return [];

  try {
    const { data, error } = await supabase
      .from('withdrawals')
      .select('*')
      .eq('user_id', resolvedUuid)
      .order('created_at', { ascending: false });
    if (error || !Array.isArray(data)) return [];
    return data;
  } catch {
    return [];
  }
}

/**
 * Inserts a user deposit/order record into Supabase `crypto_deposits`.
 */
export async function insertSupabaseUserPurchase(
  input: Omit<UserPurchaseRecordInput, 'userId'> & {
    userId?: string;
    userEmail?: string;
    walletAddress?: string;
    skipCryptoDepositInsert?: boolean;
  }
): Promise<{ ok: boolean; row: NormalizedPurchaseRecord; error?: string }> {
  const resolvedUuid = await resolveSupabaseWithdrawalUserUuid({
    userId: input.userId,
    userEmail: input.userEmail,
  });

  const effectiveUserId = resolvedUuid || String(input.userId || 'usr_bft_001').trim();
  const { fullPayload } = buildSupabaseUserPurchasePayload({
    ...input,
    userId: effectiveUserId,
  });

  const optimisticRow = mapPurchaseRecord({
    ...fullPayload,
    id: input.id || `PUR-${Date.now().toString(36).toUpperCase()}`,
    account_id: input.accountId || null,
    created_at: new Date().toISOString(),
  });

  if (!resolvedUuid) {
    return {
      ok: true,
      row: optimisticRow,
    };
  }

  let savedRow: Record<string, any> | null = null;

  if (!input.skipCryptoDepositInsert) {
    try {
      const cryptoRow = buildSupabaseCryptoDepositRow({
        userId: resolvedUuid,
        walletAddress: input.walletAddress || DIRECT_USDT_TRC20_CONFIG.walletAddress,
        amount: fullPayload.amount,
        packageName: fullPayload.package_name,
        sku: fullPayload.package_sku,
        accountType: fullPayload.account_type,
        status: fullPayload.status,
      });
      const { data: depData, error: depErr } = await supabase
        .from('crypto_deposits')
        .insert([cryptoRow])
        .select('*')
        .maybeSingle();

      if (!depErr && depData && !savedRow) {
        savedRow = { ...fullPayload, ...depData };
      } else if (depErr) {
        await supabase.from('crypto_deposits').insert([cryptoRow]);
      }
    } catch {
      // Ignore network/RLS warning if backend also persists
    }
  }

  return {
    ok: true,
    row: savedRow ? mapPurchaseRecord(savedRow) : optimisticRow,
  };
}

/**
 * Sweeps any `pending` rows in Supabase `crypto_deposits`
 * that have exceeded the 1-hour (60-minute) confirmation window and updates their status to `failed`.
 */
export async function expireStaleSupabaseCryptoDeposits(
  userOrParams?: string | { userId?: string; userEmail?: string; nowMs?: number }
): Promise<{ expiredCount: number }> {
  const rawUserId =
    typeof userOrParams === 'string' ? userOrParams : userOrParams?.userId;
  const nowMs =
    typeof userOrParams === 'object' && userOrParams?.nowMs
      ? userOrParams.nowMs
      : Date.now();
  const cutoffIso = new Date(nowMs - 60 * 60 * 1000).toISOString();
  let expiredCount = 0;

  if (!rawUserId || !UUID_REGEX.test(rawUserId)) {
    return { expiredCount: 0 };
  }

  try {
    const { data } = await supabase
      .from('crypto_deposits')
      .update({ status: 'failed' })
      .eq('user_id', rawUserId)
      .eq('status', 'pending')
      .lt('created_at', cutoffIso)
      .select('id');
    if (Array.isArray(data)) {
      expiredCount += data.length;
    }
  } catch {
    // ignore
  }

  return { expiredCount };
}

/**
 * Fetches all user challenge purchases and deposits from Supabase (`funded_accounts` and `crypto_deposits`)
 * for the authenticated user and normalizes them into `NormalizedPurchaseRecord[]`.
 */
export async function fetchSupabasePurchasesForUser(params: {
  userId?: string;
  userEmail?: string;
}): Promise<NormalizedPurchaseRecord[]> {
  const resolvedUuid = await resolveSupabaseWithdrawalUserUuid(params);
  if (!resolvedUuid) return [];

  await expireStaleSupabaseCryptoDeposits(resolvedUuid).catch(() => {});

  let merged: NormalizedPurchaseRecord[] = [];

  try {
    const [fundedRes, depositsRes] = await Promise.all([
      supabase
        .from('funded_accounts')
        .select('*')
        .eq('user_id', resolvedUuid)
        .order('created_at', { ascending: false }),
      supabase
        .from('crypto_deposits')
        .select('*')
        .eq('user_id', resolvedUuid)
        .order('created_at', { ascending: false }),
    ]);

    if (Array.isArray(fundedRes.data)) {
      for (const r of fundedRes.data) {
        const sizeNum = Number(r.account_size || 5000);
        const sizeK = sizeNum >= 1000 ? `${Math.round(sizeNum / 1000)}K` : String(sizeNum);
        merged = mergeRealtimePurchase(
          merged,
          {
            id: r.id,
            user_id: r.user_id,
            account_id: r.id,
            package_id: `FC-${sizeK}`,
            package_name: `Direct Live Funded ($${sizeNum.toLocaleString('en-US')})`,
            package_sku: `FC-${sizeK}`,
            amount: Number(r.paid_amount || 0),
            package_amount: sizeNum,
            account_type: 'challenge',
            status: 'completed',
            created_at: r.created_at,
          },
          'INSERT'
        );
      }
    }
    if (Array.isArray(depositsRes.data)) {
      for (const r of depositsRes.data) {
        merged = mergeRealtimePurchase(merged, r, 'INSERT');
      }
    }
  } catch {
    // Ignore network error
  }

  return merged;
}

/**
 * Pure helper: maps a Supabase `withdrawals` row into a frontend `WithdrawalRequest`.
 */
export function mapSupabaseWithdrawalToRequest(row: Record<string, any>): WithdrawalRequest {
  const rawAccountType = String(row.account_type || row.accountType || 'self').toLowerCase();
  const isSelfAccount =
    rawAccountType === 'self' ||
    rawAccountType === 'self_capital' ||
    rawAccountType === 'personal_live' ||
    rawAccountType === 'personal';

  const grossAmount = Number(
    row.amount ?? row.gross_amount ?? row.requested_amount ?? 0
  );
  const defaultFeeRate = isSelfAccount ? 0.03 : 0.1;
  const feeAmount = Number(
    row.fee ?? row.fee_amount ?? row.withdrawalFee ?? Number((grossAmount * defaultFeeRate).toFixed(2))
  );
  const netAmount = Number(
    row.net_amount ??
      row.net_payout ??
      row.netReceivedAmount ??
      Math.max(0, Number((grossAmount - feeAmount).toFixed(2)))
  );

  const rawStatus = String(row.status || 'pending').toLowerCase();
  let normalizedStatus: WithdrawalRequest['status'] = 'pending';
  if (rawStatus === 'success') {
    normalizedStatus = 'success';
  } else if (rawStatus === 'completed' || rawStatus === 'approved') {
    normalizedStatus = 'completed';
  } else if (rawStatus === 'paid') {
    normalizedStatus = 'paid';
  } else if (rawStatus === 'cancelled' || rawStatus === 'canceled') {
    normalizedStatus = 'cancelled';
  } else if (rawStatus === 'declined' || rawStatus === 'rejected') {
    normalizedStatus = 'rejected';
  } else if (rawStatus === 'processing') {
    normalizedStatus = 'processing';
  } else if (rawStatus === 'doubled') {
    normalizedStatus = 'doubled';
  } else {
    normalizedStatus = 'pending';
  }

  let requestedAtMs = Date.now();
  const rawReqAt = row.requested_at ?? row.requestedAt ?? row.created_at ?? row.createdAt;
  if (typeof rawReqAt === 'number' && Number.isFinite(rawReqAt) && rawReqAt > 0) {
    requestedAtMs = rawReqAt < 1e12 ? rawReqAt * 1000 : rawReqAt;
  } else if (typeof rawReqAt === 'string' && rawReqAt.trim()) {
    const num = Number(rawReqAt);
    const parsed = Number.isFinite(num) && num > 0 ? (num < 1e12 ? num * 1000 : num) : Date.parse(rawReqAt);
    if (!Number.isNaN(parsed)) requestedAtMs = parsed;
  }

  let countdownEndsAtMs: number | undefined;
  if (typeof row.countdown_ends_at === 'string' && row.countdown_ends_at) {
    const parsedCountdown = Date.parse(row.countdown_ends_at);
    if (!Number.isNaN(parsedCountdown)) {
      countdownEndsAtMs = parsedCountdown;
    }
  } else if (typeof row.countdown_ends_at === 'number' && row.countdown_ends_at > 0) {
    countdownEndsAtMs = row.countdown_ends_at;
  } else {
    countdownEndsAtMs = requestedAtMs + 60 * 60 * 1000;
  }

  let completedAtMs: number | undefined;
  if (typeof row.processed_at === 'number' && row.processed_at > 0) {
    completedAtMs = row.processed_at;
  } else if (typeof row.updated_at === 'string' && (normalizedStatus === 'completed' || normalizedStatus === 'success' || normalizedStatus === 'paid')) {
    const parsed = Date.parse(row.updated_at);
    if (!Number.isNaN(parsed)) completedAtMs = parsed;
  } else if (normalizedStatus === 'completed' || normalizedStatus === 'success' || normalizedStatus === 'paid') {
    completedAtMs = Date.now();
  }

  const rawPayoutMethod = String(row.payout_method || row.payment_method || 'crypto').toLowerCase();
  const isBankMethod =
    rawPayoutMethod === 'bank' ||
    rawPayoutMethod === 'bank_transfer' ||
    Boolean(row.bank_name || row.bank_account_number);

  const paymentMethod: WithdrawalRequest['paymentMethod'] = isBankMethod
    ? 'bank_transfer'
    : 'crypto_trc20';
  const payoutMethod: 'crypto' | 'bank' = isBankMethod ? 'bank' : 'crypto';

  const bankNameVal = String(
    row.bank_name || (row.bank_details && row.bank_details.bankName) || ''
  ).trim();
  const accountHolderVal = String(
    row.account_holder_name || (row.bank_details && row.bank_details.accountHolder) || ''
  ).trim();
  const bankAccountNumberVal = String(
    row.bank_account_number || (row.bank_details && row.bank_details.accountNumber) || ''
  ).trim();
  const branchNameVal = String(
    row.branch_name ||
      (row.bank_details && (row.bank_details.branchName || row.bank_details.swiftCode)) ||
      ''
  ).trim();

  const bankDetails =
    isBankMethod || bankNameVal || bankAccountNumberVal
      ? {
          bankName: bankNameVal,
          accountHolder: accountHolderVal,
          accountNumber: bankAccountNumberVal,
          swiftCode: branchNameVal,
          branchName: branchNameVal,
        }
      : undefined;

  const walletOrBankDisplay = isBankMethod
    ? [bankNameVal, bankAccountNumberVal].filter(Boolean).join(' • ') ||
      String(row.wallet_address || row.trc20Address || row.address || '')
    : String(row.wallet_address || row.trc20_address || row.trc20Address || row.address || '');

  const fallbackAccountId = isSelfAccount ? 'BFT-PERS-LIVE' : 'BFT-LIVE-001';

  return {
    id: String(row.id || `WD-${requestedAtMs}`),
    userId: row.user_id || row.userId ? String(row.user_id || row.userId) : undefined,
    accountId: String(row.account_id || row.accountId || fallbackAccountId),
    accountType: isSelfAccount ? 'self' : 'funded',
    amount: grossAmount,
    withdrawalFee: feeAmount,
    netReceivedAmount: netAmount,
    profitSplitApplied: Number(row.profitSplitApplied ?? (isSelfAccount ? 100 : 90)),
    paymentMethod,
    payoutMethod,
    networkType: row.network_type ? String(row.network_type) : row.network ? String(row.network) : undefined,
    trc20Address: walletOrBankDisplay,
    bankDetails,
    referenceNumber: String(row.reference_number || row.tx_hash || `REF-${String(row.id || '').slice(0, 8)}`),
    requestedAt: requestedAtMs,
    countdownEndsAt: countdownEndsAtMs,
    completedAt: completedAtMs,
    status: normalizedStatus,
    rejectionReason: row.rejection_reason ? String(row.rejection_reason) : undefined,
    txHash: row.tx_hash ? String(row.tx_hash) : undefined,
    isDoublePayoutEligible: Boolean(row.is_double_payout_eligible),
    timeElapsedSeconds: Number(row.time_elapsed_seconds || 92),
  };
}

/**
 * Pure helper: merges a real-time withdrawal event (`INSERT`, `UPDATE`, `DELETE`)
 * into the existing `WithdrawalRequest[]` list without duplicates.
 */
export function mergeRealtimeWithdrawal(
  prevWithdrawals: WithdrawalRequest[],
  row: Record<string, any> | null | undefined,
  eventType: 'INSERT' | 'UPDATE' | 'DELETE' | string,
  oldRow?: Record<string, any> | null
): WithdrawalRequest[] {
  if (eventType === 'DELETE') {
    const deleteId = String(oldRow?.id || row?.id || '');
    if (!deleteId) return prevWithdrawals;
    return prevWithdrawals.filter((w) => String(w.id) !== deleteId);
  }

  if (!row || typeof row !== 'object') return prevWithdrawals;
  const incoming = mapSupabaseWithdrawalToRequest(row);

  // Check if we already have this withdrawal by exact ID or by matching optimistic record
  const existingIdx = prevWithdrawals.findIndex((w) => {
    if (String(w.id) === incoming.id) return true;
    const sameAccount =
      w.accountId === incoming.accountId ||
      (w.accountType && incoming.accountType && w.accountType === incoming.accountType) ||
      (String(w.accountId || '').includes('PERS') && incoming.accountType === 'self') ||
      (w.accountType === 'self' && incoming.accountType === 'self');
    const sameAmount = Math.abs(w.amount - incoming.amount) < 0.01;

    // If w.id is an optimistic non-UUID ID, match by account and amount regardless of elapsed time
    const isOptimisticId = !UUID_REGEX.test(w.id);
    if (isOptimisticId && sameAccount && sameAmount) {
      return true;
    }

    const wTime = typeof w.requestedAt === 'number' ? w.requestedAt : new Date(w.requestedAt).getTime();
    const incTime = typeof incoming.requestedAt === 'number' ? incoming.requestedAt : new Date(incoming.requestedAt).getTime();
    const closeTimestamp = Math.abs(wTime - incTime) < 120000;
    return Boolean(sameAccount && sameAmount && closeTimestamp);
  });

  if (existingIdx >= 0) {
    const existing = prevWithdrawals[existingIdx];
    const next = [...prevWithdrawals];
    next[existingIdx] = {
      ...existing,
      ...incoming,
      accountId: row.account_id ? String(row.account_id) : existing.accountId || incoming.accountId,
    };
    return next;
  }

  return [incoming, ...prevWithdrawals];
}

export const PENDING_WITHDRAWAL_WARNING_MESSAGE =
  'You already have a pending withdrawal request. Please wait for it to be processed or cancel it before submitting a new one.';

/**
 * Checks if a user already has an active withdrawal request (status 'pending' or 'processing')
 * for the given account or account type ('self' | 'funded').
 */
export function hasActivePendingWithdrawal(
  withdrawals: WithdrawalRequest[] | null | undefined,
  accountOrType: TradingAccount | 'self' | 'funded' | 'personal_live' | string | null | undefined
): boolean {
  return Boolean(getActivePendingWithdrawal(withdrawals, accountOrType));
}

/**
 * Finds and returns the active pending or processing withdrawal request
 * matching the given account or account type.
 */
export function getActivePendingWithdrawal(
  withdrawals: WithdrawalRequest[] | null | undefined,
  accountOrType: TradingAccount | 'self' | 'funded' | 'personal_live' | string | null | undefined
): WithdrawalRequest | null {
  if (!Array.isArray(withdrawals) || withdrawals.length === 0 || !accountOrType) {
    return null;
  }

  let targetType: 'self' | 'funded' = 'funded';
  let targetAccountId: string | undefined;

  if (typeof accountOrType === 'string') {
    const clean = accountOrType.toLowerCase();
    targetType =
      clean === 'self' ||
      clean === 'personal_live' ||
      clean === 'personal' ||
      clean.includes('pers')
        ? 'self'
        : 'funded';
    if (clean.startsWith('bft-') || clean.startsWith('acc-')) {
      targetAccountId = accountOrType;
    }
  } else {
    targetAccountId = accountOrType.id;
    targetType = isPersonalLiveAccount(accountOrType) ? 'self' : 'funded';
  }

  for (const w of withdrawals) {
    const isPending = w.status === 'pending';
    if (!isPending) continue;

    const wType: 'self' | 'funded' =
      w.accountType === 'self' ||
      w.accountType === 'personal_live' ||
      Boolean(w.accountId && w.accountId.includes('PERS'))
        ? 'self'
        : 'funded';

    if (wType === targetType) {
      return w;
    }
    if (targetAccountId && w.accountId === targetAccountId) {
      return w;
    }
  }

  return null;
}

/**
 * Pure helper: maps a Supabase `referral_commissions` row into a frontend `ReferralRecord`.
 */
export function mapSupabaseCommissionToReferralRecord(row: Record<string, any>): ReferralRecord {
  const levelNum = Number(row.level);
  const validLevel: ReferralLevel = levelNum === 2 ? 2 : levelNum === 3 ? 3 : 1;
  const amount = Number(row.amount ?? row.commission_amount ?? 0);
  const rawType = String(row.source_type || row.commission_type || 'package').toLowerCase();
  const isWithdrawalBonus =
    rawType.includes('withdrawal') || rawType.includes('payout') || rawType.includes('royalty');

  const defaultRate = isWithdrawalBonus
    ? 0.08
    : validLevel === 1
    ? 0.1
    : validLevel === 2
    ? 0.05
    : 0.02;
  const rate = Number(row.commission_rate ?? defaultRate);
  const basePrice = Number(
    row.package_amount ?? row.package_price ?? (rate > 0 ? Number((amount / rate).toFixed(2)) : amount)
  );

  const sourceId = String(row.referred_user_id || row.source_user_id || 'usr_referred');
  const createdAt =
    typeof row.created_at === 'string' && row.created_at
      ? row.created_at.split('T')[0]
      : new Date().toISOString().split('T')[0];

  return {
    id: String(row.id || `COM-${Date.now()}`),
    referrerId: String(row.referrer_id || row.earner_id || ''),
    referredUserId: sourceId,
    referredUserName: String(
      row.source_name || row.referred_user_name || `Trader #${sourceId.slice(0, 6)}`
    ),
    referredUserEmail: String(
      row.source_email || row.referred_user_email || `${sourceId.slice(0, 6)}@trader.bft`
    ),
    level: validLevel,
    commissionType: isWithdrawalBonus ? 'withdrawal' : 'package',
    packageTier: (row.package_tier as any) || 'two-step',
    packageName: String(
      row.description ||
        row.package_name ||
        (isWithdrawalBonus ? '8% Lifetime Payout Royalty' : `Level ${validLevel} Referral Commission`)
    ),
    packagePrice: basePrice,
    commissionRate: rate,
    commissionAmount: amount,
    status: row.status === 'pending' ? 'pending' : 'paid',
    createdAt,
  };
}

/**
 * Pure helper: merges a real-time referral commission event (`INSERT`, `UPDATE`, `DELETE`)
 * into the existing `ReferralRecord[]` list without duplicates.
 */
export function mergeRealtimeCommission(
  prevReferrals: ReferralRecord[],
  row: Record<string, any> | null | undefined,
  eventType: 'INSERT' | 'UPDATE' | 'DELETE' | string,
  oldRow?: Record<string, any> | null
): ReferralRecord[] {
  if (eventType === 'DELETE') {
    const deleteId = String(oldRow?.id || row?.id || '');
    if (!deleteId) return prevReferrals;
    return prevReferrals.filter((r) => String(r.id) !== deleteId);
  }

  if (!row || typeof row !== 'object') return prevReferrals;
  const incoming = mapSupabaseCommissionToReferralRecord(row);

  const existingIdx = prevReferrals.findIndex((r) => String(r.id) === incoming.id);
  if (existingIdx >= 0) {
    const next = [...prevReferrals];
    next[existingIdx] = {
      ...prevReferrals[existingIdx],
      ...incoming,
    };
    return next;
  }

  return [incoming, ...prevReferrals];
}

export interface UserRealtimeSubscriptionCallbacks {
  userId: string;
  userEmail?: string;
  accountIds?: string[];
  onProfileRow: (row: Record<string, any>, source?: ProfileSyncSource) => void;
  onWithdrawalsInitial?: (rows: Record<string, any>[]) => void;
  onWithdrawalEvent?: (
    eventType: 'INSERT' | 'UPDATE' | 'DELETE' | string,
    newRow: Record<string, any> | null,
    oldRow: Record<string, any> | null
  ) => void;
  onCommissionsInitial?: (rows: Record<string, any>[]) => void;
  onCommissionEvent?: (
    eventType: 'INSERT' | 'UPDATE' | 'DELETE' | string,
    newRow: Record<string, any> | null,
    oldRow: Record<string, any> | null
  ) => void;
  onPurchasesInitial?: (rows: Record<string, any>[]) => void;
  onPurchaseEvent?: (
    eventType: 'INSERT' | 'UPDATE' | 'DELETE' | string,
    newRow: Record<string, any> | null,
    oldRow: Record<string, any> | null
  ) => void;
  onAccountsInitial?: (accounts: TradingAccount[]) => void;
  onAccountEvent?: (
    eventType: 'INSERT' | 'UPDATE' | 'DELETE' | string,
    account: TradingAccount | null
  ) => void;
}

export function buildSupabaseTradingAccountPayload(account: TradingAccount, userId: string) {
  const sanitized = sanitizeAccountForAntiBreach(account);
  const limits = getDynamicAccountLimits(
    sanitized.accountType || sanitized.tier,
    sanitized.phase || sanitized.challengePhase
  );

  const startBal = Number(sanitized.initialBalance || sanitized.size || 10000);
  const curBal =
    Number.isFinite(Number(sanitized.currentBalance)) &&
    (Number(sanitized.currentBalance) > 0 || (sanitized.tradesCount || 0) > 0)
      ? Number(sanitized.currentBalance)
      : startBal;
  const eq =
    Number.isFinite(Number(sanitized.equity)) &&
    (Number(sanitized.equity) > 0 || (sanitized.tradesCount || 0) > 0)
      ? Number(sanitized.equity)
      : curBal;

  const dbStatus = normalizeDatabaseAccountStatus(sanitized.status, sanitized.breachType);

  return {
    user_id: userId,
    account_type: limits.accountType,
    starting_balance: startBal,
    current_balance: curBal,
    equity: eq,
    daily_drawdown: limits.dailyLossLimitPercent,
    max_drawdown: limits.maxOverallLossPercent,
    profit_target: limits.profitTargetPercent,
    challenge_phase: sanitized.phase || sanitized.challengePhase || limits.initialPhase,
    status: dbStatus,
  };
}

export function mapSupabaseTradingAccountRow(row: Record<string, any>): TradingAccount {
  const limits = getDynamicAccountLimits(
    row.account_type || row.tier,
    row.challenge_phase || row.phase
  );

  const rawStartBal = Number(row.starting_balance ?? row.initial_balance ?? row.size ?? 10000);
  const startBal = Number.isFinite(rawStartBal) && rawStartBal > 0 ? rawStartBal : 10000;
  const tradesCount = Number(row.trades_count || 0);
  const rawCurBal = Number(row.current_balance);
  const curBal =
    Number.isFinite(rawCurBal) && (rawCurBal > 0 || tradesCount > 0)
      ? rawCurBal
      : startBal;
  const rawEq = Number(row.equity);
  const eq =
    Number.isFinite(rawEq) && (rawEq > 0 || tradesCount > 0)
      ? rawEq
      : curBal;
  const phase = (row.challenge_phase || row.phase || limits.initialPhase) as any;
  const normalizedStatus = normalizeDatabaseAccountStatus(row.status, row.breach_type);
  const breachType =
    normalizedStatus === 'soft_breached'
      ? 'soft'
      : normalizedStatus === 'hard_breached'
      ? 'hard'
      : 'none';

  const isPropFunded =
    limits.accountType !== 'personal' && limits.accountType !== 'demo';
  const isRealFunded = isPropFunded
    ? true
    : Boolean(
        row.is_real_funded ||
          row.account_tier === 'REAL_FUNDED' ||
          phase === 'funded' ||
          limits.accountType === 'instant'
      );

  const resolvedTierName =
    row.tier_name && String(row.tier_name).trim()
      ? String(row.tier_name).trim()
      : limits.accountType === 'personal'
      ? 'Personal Live Balance (Self-Funded)'
      : limits.accountType === 'demo'
      ? 'Demo Practice'
      : 'Direct Live Funded';

  const rawAcc: TradingAccount = {
    id: String(row.id || `ACC-${Date.now()}`),
    supabaseAccountId: String(row.id || ''),
    ownerId: row.user_id ? String(row.user_id) : undefined,
    loginId: String(row.login_id || row.id || `BFT-${Math.floor(10000 + Math.random() * 89999)}`),
    passwordHash: 'bft_live_' + String(row.id || 'acc').slice(0, 8),
    tier: limits.tier,
    accountType: limits.accountType,
    tierName: resolvedTierName,
    ...(isPropFunded
      ? {
          account_tier: isRealFunded ? ('REAL_FUNDED' as const) : ('CHALLENGE' as const),
          badge_color: isRealFunded ? ('purple' as const) : ('red' as const),
          isRealFunded,
          is_real_funded: isRealFunded,
          principalLocked: isRealFunded,
          principal_locked: isRealFunded,
        }
      : {}),
    size: startBal,
    initialBalance: startBal,
    currentBalance: curBal,
    startingDayEquity: Number(row.starting_day_equity || curBal || startBal),
    equity: eq,
    dailyLossLimitPercent:
      row.daily_drawdown !== undefined && row.daily_drawdown !== null
        ? Number(row.daily_drawdown)
        : limits.dailyLossLimitPercent,
    maxOverallLossPercent:
      row.max_drawdown !== undefined && row.max_drawdown !== null && Number(row.max_drawdown) > 0
        ? Number(row.max_drawdown)
        : limits.maxOverallLossPercent,
    profitTargetPercent:
      row.profit_target !== undefined && row.profit_target !== null
        ? Number(row.profit_target)
        : limits.profitTargetPercent,
    maxRiskPerTradePercent: limits.maxRiskPerTradePercent || 2,
    status: normalizedStatus,
    breachType,
    phase,
    challengePhase: phase,
    tradingDaysCompleted: Number(row.trading_days_completed || 0),
    tradesCount,
    winRate: Number(row.win_rate || 0),
    createdDate: row.created_at ? String(row.created_at).split('T')[0] : new Date().toISOString().split('T')[0],
    lastActiveDate: row.updated_at ? String(row.updated_at).split('T')[0] : new Date().toISOString().split('T')[0],
  };

  return sanitizeAccountForAntiBreach(rawAcc);
}

/**
 * Uploads a deposit payment receipt screenshot image (DataURL or File)
 * to Supabase Storage in the `deposit-receipts` bucket with a unique path
 * convention: `${user_id}/${Date.now()}_${file_name}`.
 */
export async function uploadDepositReceiptScreenshot(params: {
  userId?: string;
  fileOrDataUrl: File | Blob | string;
  fileName?: string;
}): Promise<{ ok: boolean; publicUrl: string; error?: string }> {
  const userId = params.userId || 'usr_bft_001';
  const rawFileName = params.fileName || 'receipt.png';
  const cleanFileName = rawFileName.replace(/[^a-zA-Z0-9_.-]/g, '_');
  const filePath = `${userId}/${Date.now()}_${cleanFileName}`;

  try {
    let uploadBody: Blob | File;
    if (typeof params.fileOrDataUrl === 'string') {
      if (params.fileOrDataUrl.startsWith('data:')) {
        const parts = params.fileOrDataUrl.split(',');
        const mimeMatch = parts[0].match(/:(.*?);/);
        const mime = mimeMatch ? mimeMatch[1] : 'image/png';
        const bstr = atob(parts[1]);
        let n = bstr.length;
        const u8arr = new Uint8Array(n);
        while (n--) {
          u8arr[n] = bstr.charCodeAt(n);
        }
        uploadBody = new Blob([u8arr], { type: mime });
      } else {
        return { ok: true, publicUrl: params.fileOrDataUrl };
      }
    } else {
      uploadBody = params.fileOrDataUrl;
    }

    console.log(`[Supabase Storage] Uploading screenshot to deposit-receipts bucket at path: ${filePath}`);
    const { error: uploadErr } = await supabase.storage
      .from('deposit-receipts')
      .upload(filePath, uploadBody, {
        cacheControl: '3600',
        upsert: true,
      });

    if (uploadErr) {
      console.warn('[Supabase Storage] Storage upload warning in deposit-receipts bucket:', uploadErr.message);
      if (typeof params.fileOrDataUrl === 'string') {
        return { ok: true, publicUrl: params.fileOrDataUrl };
      }
      return { ok: false, publicUrl: '', error: uploadErr.message };
    }

    const { data: publicUrlData } = supabase.storage
      .from('deposit-receipts')
      .getPublicUrl(filePath);

    const publicUrl = publicUrlData?.publicUrl || filePath;
    console.log(`[Supabase Storage] Successfully uploaded deposit receipt screenshot: ${publicUrl}`);

    return { ok: true, publicUrl };
  } catch (err: any) {
    console.warn('[Supabase Storage] Exception uploading receipt screenshot:', err?.message || err);
    if (typeof params.fileOrDataUrl === 'string') {
      return { ok: true, publicUrl: params.fileOrDataUrl };
    }
    return { ok: false, publicUrl: '', error: err?.message || 'Upload exception' };
  }
}

export async function insertSupabaseCryptoDeposit(params: {
  userId?: string;
  userEmail?: string;
  walletAddress?: string;
  amount: number;
  packageName: string;
  sku: string;
  accountType?: 'challenge' | 'self_funded' | string;
  status?: CryptoDepositStatus | string;
  network?: string;
  receiptUrl?: string;
  txHash?: string | null;
  accountId?: string | null;
}): Promise<{ ok: boolean; row?: Record<string, any>; error?: string }> {
  const effectiveUserId = await resolveSupabaseWithdrawalUserUuid({
    userId: params.userId,
    userEmail: params.userEmail,
  });

  const amountLkr = Number((params.amount * 350.44).toFixed(2));

  const payload = {
    ...buildSupabaseCryptoDepositRow({
      userId: effectiveUserId,
      walletAddress: params.walletAddress || DIRECT_USDT_TRC20_CONFIG.walletAddress,
      network: params.network,
      receiptUrl: params.receiptUrl,
      amount: params.amount,
      packageName: params.packageName,
      sku: params.sku,
      accountType: (params.accountType as CryptoDepositAccountType) || 'self_funded',
      status: (params.status as CryptoDepositStatus) || 'pending',
      txHash: params.txHash || undefined,
    }),
    amount_lkr: amountLkr,
    lkr_amount: amountLkr,
  };

  const corePayload = {
    ...buildSupabaseCryptoDepositCoreRow({
      userId: effectiveUserId,
      walletAddress: params.walletAddress || DIRECT_USDT_TRC20_CONFIG.walletAddress,
      network: params.network,
      receiptUrl: params.receiptUrl,
      amount: params.amount,
      packageName: params.packageName,
      sku: params.sku,
      accountType: (params.accountType as CryptoDepositAccountType) || 'self_funded',
      status: (params.status as CryptoDepositStatus) || 'pending',
    }),
    amount_lkr: amountLkr,
    lkr_amount: amountLkr,
    payment_method: params.network || 'crypto',
  };

  if (!effectiveUserId || !UUID_REGEX.test(effectiveUserId)) {
    return {
      ok: true,
      row: { ...payload, created_at: new Date().toISOString() },
    };
  }

  const resolvedPayMethod = params.network || 'crypto';

  // Dual insertion attempt into public.deposits and public.crypto_deposits
  const depositsTablePayload = {
    user_id: effectiveUserId,
    amount: params.amount,
    payment_method: resolvedPayMethod,
    network: params.network || 'USDT (TRC-20)',
    wallet_address: params.walletAddress || '',
    receipt_url: params.receiptUrl || '',
    status: params.status || 'pending',
    tx_hash: params.txHash || null,
    package_name: params.packageName || '',
    account_type: params.accountType || 'self_funded',
  };

  try {
    const { data: depData, error: depErr } = await supabase
      .from('deposits')
      .insert([depositsTablePayload])
      .select('*')
      .maybeSingle();
    if (depErr) {
      console.warn('[Supabase DB] Note on deposits table insert:', depErr.message);
    } else {
      console.log('[Supabase DB] Successfully inserted record into deposits table:', depData);
    }
  } catch (err: any) {
    console.warn('[Supabase DB] Exception on deposits table insert:', err?.message);
  }

  try {
    console.log('[Supabase DB] Inserting record into crypto_deposits table for user:', effectiveUserId);
    const { data: coreData, error: coreErr } = await supabase
      .from('crypto_deposits')
      .insert([corePayload])
      .select('*')
      .maybeSingle();

    if (!coreErr && coreData) {
      console.log('[Supabase DB] Successfully inserted into crypto_deposits:', coreData);
      return { ok: true, row: { ...payload, ...coreData } };
    }

    if (coreErr) {
      console.warn('[Supabase DB] crypto_deposits insert note:', coreErr.message);
    }

    // Fallback if select after insert is restricted by RLS
    const { error: plainErr } = await supabase.from('crypto_deposits').insert([corePayload]);
    if (!plainErr) {
      console.log('[Supabase DB] Successfully inserted into crypto_deposits via plain insert');
      return { ok: true, row: { ...payload, created_at: new Date().toISOString() } };
    }

    return { ok: true, row: { ...payload, created_at: new Date().toISOString() } };
  } catch (err: any) {
    console.warn('[Supabase DB] Exception on crypto_deposits insert:', err?.message);
    return { ok: true, row: { ...payload, created_at: new Date().toISOString() } };
  }
}

/**
 * Marks a crypto deposit as 'completed' in `public.deposits` & `crypto_deposits` and automatically credits
 * the exact deposit amount to `self_capital_balance` & `self_balance` in `profiles`
 * ONLY when `accountType === 'self_funded'` (never crediting self-capital for `challenge` purchases).
 */
export async function verifyAndCreditCryptoDepositInSupabase(params: {
  depositId?: string;
  userId?: string;
  userEmail?: string;
  amount: number;
  accountType?: 'challenge' | 'self_funded' | string;
  txHash?: string | null;
}): Promise<{
  ok: boolean;
  creditedSelfCapitalAmount: number;
  newSelfCapitalBalance?: number;
  accountType: CryptoDepositAccountType;
  error?: string;
}> {
  const effectiveUserId = await resolveSupabaseWithdrawalUserUuid({
    userId: params.userId,
    userEmail: params.userEmail,
  });

  if (params.depositId && UUID_REGEX.test(params.depositId)) {
    try {
      await supabase
        .from('deposits')
        .update({ status: 'completed' })
        .eq('id', params.depositId);
    } catch {
      // ignore
    }
    try {
      await supabase
        .from('crypto_deposits')
        .update({ status: 'completed' })
        .eq('id', params.depositId);
    } catch {
      // ignore
    }
  }

  const profileRow = await fetchSupabaseProfileRow({
    userId: effectiveUserId,
    userEmail: params.userEmail,
  });

  const creditEval = computeCryptoDepositVerificationCredit({
    amount: params.amount,
    accountType: params.accountType,
    currentSelfCapitalBalance: profileRow?.self_capital_balance,
    currentSelfBalance: profileRow?.self_balance,
  });

  if (creditEval.shouldCreditSelfCapital) {
    recordDirectBalanceCommit('self_balance', creditEval.newSelfCapitalBalance);
    await commitProfileBalanceToSupabase({
      userId: profileRow?.id || effectiveUserId,
      userEmail: profileRow?.email || params.userEmail,
      column: 'self_balance',
      newBalance: creditEval.newSelfCapitalBalance,
    });

    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(
          new CustomEvent('bft-realtime-profile-update', {
            detail: {
              ...(profileRow || {}),
              id: profileRow?.id || effectiveUserId,
              email: profileRow?.email || params.userEmail,
              self_balance: creditEval.newSelfCapitalBalance,
              self_capital_balance: creditEval.newSelfCapitalBalance,
            },
          })
        );
      } catch {
        // ignore
      }
    }
  }

  return {
    ok: true,
    creditedSelfCapitalAmount: creditEval.creditedSelfCapitalAmount,
    newSelfCapitalBalance: creditEval.newSelfCapitalBalance,
    accountType: creditEval.accountType,
  };
}

const unsupportedTradingAccountColumns = new Set<string>();

function extractMissingTradingAccountColumnFromError(error: any): string | null {
  const msg = String(error?.message || error?.details || '');
  const m1 = msg.match(/Could not find the '([^']+)' column/i);
  if (m1?.[1]) return m1[1];
  const m2 = msg.match(/column "?([a-zA-Z0-9_]+)"? of relation "?trading_accounts"? does not exist/i);
  if (m2?.[1]) return m2[1];
  const m3 = msg.match(/column trading_accounts\.([a-zA-Z0-9_]+) does not exist/i);
  if (m3?.[1]) return m3[1];
  return null;
}

function isAccountTypeCheckViolation(error: any): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || error?.details || '').toLowerCase();
  return (
    code === '23514' ||
    (msg.includes('check constraint') && msg.includes('account_type')) ||
    msg.includes('trading_accounts_account_type_check')
  );
}

export interface TradingAccountInsertAdapter {
  insertSelect: (payload: Record<string, any>) => Promise<{ data: any; error: any }>;
  insertPlain: (payload: Record<string, any>) => Promise<{ error: any }>;
}

export async function insertTradingAccountWithAdapter(params: {
  account: TradingAccount;
  userId: string;
  adapter: TradingAccountInsertAdapter;
  unsupportedColumnsSet?: Set<string>;
}): Promise<{ ok: boolean; account?: TradingAccount; error?: string; errorCode?: string }> {
  const { account, userId, adapter } = params;
  if (!userId || !UUID_REGEX.test(userId)) {
    return {
      ok: false,
      error: 'No authenticated Supabase user UUID available to insert trading account.',
      errorCode: 'UNAUTHENTICATED_USER_ID',
    };
  }

  const localUnsupported = params.unsupportedColumnsSet || unsupportedTradingAccountColumns;
  let useLegacyAccountTypeFallback = false;
  let lastErrorMsg = '';
  let lastErrorCode = '';

  for (let attempt = 0; attempt < 12; attempt++) {
    const payload: Record<string, any> = buildSupabaseTradingAccountPayload(account, userId);
    if (useLegacyAccountTypeFallback && payload.account_type === 'funded_challenge') {
      payload.account_type = 'one_step';
    }
    for (const col of Array.from(localUnsupported)) {
      delete payload[col];
    }

    try {
      const { data, error } = await adapter.insertSelect(payload);
      if (!error && data) {
        const mapped = mapSupabaseTradingAccountRow(data);
        return {
          ok: true,
          account: {
            ...account,
            ...mapped,
            id: account.id || mapped.id,
            supabaseAccountId: String(data.id || mapped.supabaseAccountId || ''),
            loginId: account.loginId || mapped.loginId,
            tier: account.tier || mapped.tier,
            accountType: account.accountType || mapped.accountType,
            tierName: account.tierName || mapped.tierName,
            account_tier: account.account_tier || mapped.account_tier,
            badge_color: account.badge_color || mapped.badge_color,
          },
        };
      }

      if (error) {
        const missingCol = extractMissingTradingAccountColumnFromError(error);
        if (missingCol) {
          localUnsupported.add(missingCol);
          continue;
        }
        if (
          !useLegacyAccountTypeFallback &&
          payload.account_type === 'funded_challenge' &&
          isAccountTypeCheckViolation(error)
        ) {
          useLegacyAccountTypeFallback = true;
          continue;
        }

        // Fallback if SELECT after INSERT is restricted by RLS
        const { error: plainErr } = await adapter.insertPlain(payload);
        if (!plainErr) {
          return { ok: true, account };
        }
        const plainMissing = extractMissingTradingAccountColumnFromError(plainErr);
        if (plainMissing) {
          localUnsupported.add(plainMissing);
          continue;
        }
        if (
          !useLegacyAccountTypeFallback &&
          payload.account_type === 'funded_challenge' &&
          isAccountTypeCheckViolation(plainErr)
        ) {
          useLegacyAccountTypeFallback = true;
          continue;
        }

        lastErrorMsg = String(
          plainErr?.message || error?.message || 'Failed to insert into trading_accounts.'
        );
        lastErrorCode = String(plainErr?.code || error?.code || 'INSERT_ERROR');
        return { ok: false, error: lastErrorMsg, errorCode: lastErrorCode };
      }

      return { ok: true, account };
    } catch (err: any) {
      lastErrorMsg = String(err?.message || 'Error inserting trading account.');
      lastErrorCode = String(err?.code || 'EXCEPTION');
      return { ok: false, error: lastErrorMsg, errorCode: lastErrorCode };
    }
  }

  return {
    ok: false,
    error: lastErrorMsg || 'Exceeded retry attempts inserting into trading_accounts.',
    errorCode: lastErrorCode || 'MAX_ATTEMPTS_EXCEEDED',
  };
}

export async function insertSupabaseTradingAccount(params: {
  account: TradingAccount;
  userId?: string;
  userEmail?: string;
}): Promise<{ ok: boolean; account?: TradingAccount; error?: string; errorCode?: string }> {
  // Always prefer the active Supabase Auth session UUID first so RLS `auth.uid() = user_id` succeeds.
  let effectiveUserId = '';
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    if (session?.user?.id && UUID_REGEX.test(session.user.id)) {
      effectiveUserId = session.user.id;
    } else {
      const {
        data: { user },
      } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
      if (user?.id && UUID_REGEX.test(user.id)) {
        effectiveUserId = user.id;
      }
    }
  } catch {
    // ignore
  }

  if (!effectiveUserId) {
    effectiveUserId = await resolveSupabaseWithdrawalUserUuid({
      userId: params.userId,
      userEmail: params.userEmail,
    });
  }

  const result = await insertTradingAccountWithAdapter({
    account: params.account,
    userId: effectiveUserId,
    adapter: {
      insertSelect: async (payload) => {
        const { data, error } = await supabase
          .from('trading_accounts')
          .insert([payload])
          .select('*')
          .maybeSingle();
        return { data, error };
      },
      insertPlain: async (payload) => {
        const { error } = await supabase.from('trading_accounts').insert([payload]);
        return { error };
      },
    },
  });

  if (!result.ok) {
    console.error('[Supabase trading_accounts] Insert failed:', {
      accountId: params.account?.id,
      userId: effectiveUserId,
      code: result.errorCode,
      error: result.error,
    });
  }
  return result;
}

/**
 * Updates `current_balance`, `equity`, `status`, and `challenge_phase` directly in the
 * Supabase `trading_accounts` table so closed trades and drawdown breaches persist across refreshes.
 */
export async function updateSupabaseTradingAccountState(params: {
  accountId: string;
  supabaseAccountId?: string;
  userId?: string;
  userEmail?: string;
  accountType?: string;
  startingBalance?: number;
  currentBalance?: number;
  equity?: number;
  startingDayEquity?: number;
  status?: string;
  phase?: string;
  tradesCount?: number;
  winRate?: number;
  tradingDaysCompleted?: number;
}): Promise<{ ok: boolean; row?: Record<string, any>; error?: string }> {
  if (!params.accountId || params.accountId.startsWith('BFT-DEMO') || params.accountId.startsWith('BFT-PERS')) {
    return { ok: true };
  }

  const updatePayload: Record<string, any> = {};
  if (params.currentBalance !== undefined && Number.isFinite(params.currentBalance)) {
    updatePayload.current_balance = Number(params.currentBalance.toFixed(2));
  }
  if (params.equity !== undefined && Number.isFinite(params.equity)) {
    updatePayload.equity = Number(params.equity.toFixed(2));
  } else if (updatePayload.current_balance !== undefined) {
    updatePayload.equity = updatePayload.current_balance;
  }
  if (params.status) {
    updatePayload.status = normalizeDatabaseAccountStatus(params.status);
  }
  if (params.phase) {
    updatePayload.challenge_phase = params.phase;
  }

  if (Object.keys(updatePayload).length === 0) {
    return { ok: true };
  }

  const candidateAccUuid =
    params.supabaseAccountId && UUID_REGEX.test(params.supabaseAccountId)
      ? params.supabaseAccountId
      : UUID_REGEX.test(params.accountId)
      ? params.accountId
      : null;

  try {
    if (candidateAccUuid) {
      const { data, error } = await supabase
        .from('trading_accounts')
        .update(updatePayload)
        .eq('id', candidateAccUuid)
        .select('*')
        .maybeSingle();
      if (!error) {
        return { ok: true, row: data || undefined };
      }
    }

    // Fallback: match by user_id and account_type / starting_balance when local ID is BFT-XXXXXX
    const effectiveUserUuid = await resolveSupabaseWithdrawalUserUuid({
      userId: params.userId,
      userEmail: params.userEmail,
    });
    if (effectiveUserUuid && UUID_REGEX.test(effectiveUserUuid)) {
      const { data: userAccounts } = await supabase
        .from('trading_accounts')
        .select('id, account_type, starting_balance, current_balance, created_at')
        .eq('user_id', effectiveUserUuid)
        .order('created_at', { ascending: false });

      if (Array.isArray(userAccounts) && userAccounts.length > 0) {
        const normType = params.accountType
          ? getDynamicAccountLimits(params.accountType).accountType
          : undefined;
        const matchedRow =
          userAccounts.find(
            (r) =>
              (!normType || r.account_type === normType) &&
              (!params.startingBalance || Number(r.starting_balance) === Number(params.startingBalance))
          ) ||
          userAccounts.find((r) => !normType || r.account_type === normType) ||
          userAccounts[0];

        if (matchedRow?.id) {
          const { data, error } = await supabase
            .from('trading_accounts')
            .update(updatePayload)
            .eq('id', matchedRow.id)
            .select('*')
            .maybeSingle();
          if (!error) {
            return { ok: true, row: data || undefined };
          }
        }
      }
    }

    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to update trading_accounts row' };
  }
}

/**
 * Pure helper: merges rows fetched from `public.funded_accounts` (primary)
 * and `trading_accounts` into a single deduplicated
 * `TradingAccount[]` list so funded challenge accounts always appear cleanly
 * in Dashboard & Account Switcher without duplicates.
 */
export function mergeSupabaseFundedAccounts(params: {
  fundedAccountRows?: Record<string, any>[];
  tradingAccountRows?: Record<string, any>[];
  fundedWalletRows?: Record<string, any>[];
  ownerEmail?: string;
}): TradingAccount[] {
  const rawFundedRows = Array.isArray(params.fundedAccountRows) ? params.fundedAccountRows : [];
  const rawAccRows = Array.isArray(params.tradingAccountRows) ? params.tradingAccountRows : [];
  const rawWalletRows = Array.isArray(params.fundedWalletRows) ? params.fundedWalletRows : [];

  const fundedEntries = rawFundedRows.map((row) => ({
    row,
    account: mapFundedAccountRowToTradingAccount(row, params.ownerEmail),
    createdMs: Date.parse(String(row.created_at || '')) || 0,
  }));

  const merged: TradingAccount[] = fundedEntries.map((e) => e.account);
  const mergedCreatedMs: number[] = fundedEntries.map((e) => e.createdMs);
  const matchedFundedIndices = new Set<number>();

  // 1. Merge local/in-memory funded wallet records (deduplicating against funded_accounts)
  const wallets = rawWalletRows.map((row) => normalizeSupabaseFundedWalletRow(row));
  const walletEntries = wallets.map((w) => ({
    wallet: w,
    account: sanitizeAccountForAntiBreach(
      mapPurchasedFundedWalletToTradingAccount(w, params.ownerEmail)
    ),
    createdMs: Date.parse(w.created_at || '') || 0,
  }));

  for (const w of walletEntries) {
    const exactOrCloseIdx = merged.findIndex((existing, idx) => {
      if (
        existing.id === w.account.id ||
        existing.id === w.wallet.id ||
        existing.fundedAccountId === w.wallet.id ||
        existing.loginId === w.account.loginId ||
        existing.supabaseAccountId === w.wallet.id ||
        w.wallet.account_id === existing.id
      ) {
        return true;
      }
      if (
        existing.sourceTable === 'funded_accounts' &&
        !matchedFundedIndices.has(idx) &&
        Math.abs(existing.initialBalance - w.account.initialBalance) < 0.01
      ) {
        const fMs = mergedCreatedMs[idx] || 0;
        if (fMs > 0 && w.createdMs > 0 && Math.abs(fMs - w.createdMs) <= 120_000) {
          return true;
        }
      }
      return false;
    });

    if (exactOrCloseIdx >= 0) {
      matchedFundedIndices.add(exactOrCloseIdx);
      const existing = merged[exactOrCloseIdx];
      merged[exactOrCloseIdx] = {
        ...w.account,
        ...existing,
        id: existing.id,
        supabaseAccountId: existing.supabaseAccountId || existing.id,
        fundedAccountId: existing.fundedAccountId || existing.id,
        currentBalance: existing.currentBalance,
        equity: existing.equity,
        status: existing.status,
        phase: existing.phase,
        account_tier: existing.account_tier,
        badge_color: existing.badge_color,
      };
    } else {
      merged.push(w.account);
      mergedCreatedMs.push(w.createdMs);
    }
  }

  // 2. Merge trading_accounts (deduplicating against funded_accounts)
  const matchedExistingForTradingAcc = new Set<number>();
  for (const row of rawAccRows) {
    const mapped = mapSupabaseTradingAccountRow(row);
    const rowCreatedMs = Date.parse(String(row.created_at || '')) || 0;
    const rowId = String(row.id || '');

    let matchIdx = merged.findIndex(
      (existing, idx) =>
        !matchedExistingForTradingAcc.has(idx) &&
        (existing.id === mapped.id ||
          existing.loginId === mapped.loginId ||
          (existing.supabaseAccountId && existing.supabaseAccountId === rowId) ||
          (existing.fundedAccountId && existing.fundedAccountId === rowId))
    );

    if (matchIdx < 0 && !isPersonalLiveAccount(mapped) && !isDemoAccount(mapped)) {
      matchIdx = merged.findIndex((existing, idx) => {
        if (matchedExistingForTradingAcc.has(idx)) return false;
        if (isPersonalLiveAccount(existing) || isDemoAccount(existing)) return false;
        const sameSize = Math.abs(existing.initialBalance - mapped.initialBalance) < 0.01;
        const exMs = mergedCreatedMs[idx] || 0;
        const closeInTime =
          rowCreatedMs > 0 && exMs > 0
            ? Math.abs(rowCreatedMs - exMs) <= 120_000
            : existing.createdDate === mapped.createdDate;
        return sameSize && closeInTime;
      });
    }

    if (matchIdx >= 0) {
      matchedExistingForTradingAcc.add(matchIdx);
      const existing = merged[matchIdx];
      if (existing.sourceTable === 'funded_accounts') {
        merged[matchIdx] = {
          ...existing,
          tradesCount: Math.max(existing.tradesCount || 0, mapped.tradesCount || 0),
          winRate: existing.winRate || mapped.winRate,
        };
      } else {
        merged[matchIdx] = sanitizeAccountForAntiBreach({
          ...mapped,
          ...existing,
          id: existing.id,
          loginId: existing.loginId,
          supabaseAccountId: rowId || existing.supabaseAccountId,
          currentBalance:
            existing.currentBalance !== existing.initialBalance
              ? existing.currentBalance
              : mapped.currentBalance,
          equity:
            existing.equity !== existing.initialBalance ? existing.equity : mapped.equity,
          tradesCount: Math.max(existing.tradesCount || 0, mapped.tradesCount || 0),
          winRate: existing.winRate || mapped.winRate,
        });
      }
    } else {
      merged.push(
        sanitizeAccountForAntiBreach({
          ...mapped,
          ownerEmail: mapped.ownerEmail || params.ownerEmail,
        })
      );
      mergedCreatedMs.push(rowCreatedMs);
    }
  }

  return merged;
}

function isMissingSupabaseTableError(error: any): boolean {
  const code = String(error?.code || '').toUpperCase();
  const msg = String(error?.message || error?.details || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    (msg.includes('relation') && msg.includes('does not exist'))
  );
}

let tradingAccountsTableMissing = false;

export async function fetchSupabaseTradingAccountsForUser(params: {
  userId?: string;
  userEmail?: string;
}): Promise<TradingAccount[]> {
  const candidateUuids = new Set<string>();
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    if (session?.user?.id && UUID_REGEX.test(session.user.id)) {
      candidateUuids.add(session.user.id);
    }
    const {
      data: { user },
    } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
    if (user?.id && UUID_REGEX.test(user.id)) {
      candidateUuids.add(user.id);
    }
  } catch {
    // ignore
  }

  if (params.userId && UUID_REGEX.test(params.userId.trim())) {
    candidateUuids.add(params.userId.trim());
  }
  if (candidateUuids.size === 0) {
    const resolvedUuid = await resolveSupabaseWithdrawalUserUuid(params);
    if (resolvedUuid && UUID_REGEX.test(resolvedUuid)) {
      candidateUuids.add(resolvedUuid);
    }
  }

  const uuids = Array.from(candidateUuids);
  if (uuids.length === 0) return [];

  try {
    const [fundedRes, accRes] = await Promise.all([
      supabase
        .from('funded_accounts')
        .select('*')
        .in('user_id', uuids)
        .order('created_at', { ascending: false }),
      tradingAccountsTableMissing
        ? Promise.resolve({ data: [] as any[], error: null })
        : supabase
            .from('trading_accounts')
            .select('*')
            .in('user_id', uuids)
            .order('created_at', { ascending: false }),
    ]);

    if (fundedRes.error && !isMissingSupabaseTableError(fundedRes.error)) {
      console.error('[Supabase funded_accounts] Fetch failed:', fundedRes.error.message);
    }
    if (accRes.error) {
      if (isMissingSupabaseTableError(accRes.error)) {
        tradingAccountsTableMissing = true;
      } else {
        console.error('[Supabase trading_accounts] Fetch failed:', accRes.error.message);
      }
    }

    return mergeSupabaseFundedAccounts({
      fundedAccountRows: Array.isArray(fundedRes.data) ? fundedRes.data : [],
      tradingAccountRows: Array.isArray(accRes.data) ? accRes.data : [],
      ownerEmail: params.userEmail,
    });
  } catch (err: any) {
    console.error('[Supabase accounts] Combined fetch exception:', err?.message || err);
    return [];
  }
}

/**
 * Resolves the authoritative balance for a given account mode directly from the synchronized
 * UserProfile state (`selfBalance` for Personal Live / Self-Capital mode, `demoBalance` for Demo mode),
 * and uses the account's own `currentBalance` for Prop Evaluation & Instant Funded accounts.
 */
export function getAuthoritativeAccountBalance(
  account: TradingAccount | null | undefined,
  userProfile?: UserProfile | null
): number {
  if (!account || isDemoAccount(account)) {
    if (
      userProfile?.demoBalance !== undefined &&
      userProfile?.demoBalance !== null &&
      Number.isFinite(Number(userProfile.demoBalance))
    ) {
      return Number(userProfile.demoBalance);
    }
    return Number(account?.currentBalance ?? 10000);
  }

  if (isPersonalLiveAccount(account)) {
    const candidates = [
      userProfile?.selfBalance,
      userProfile?.self_capital_balance,
      (userProfile as any)?.selfCapitalBalance,
      (userProfile as any)?.self_balance,
    ]
      .filter((v) => v !== undefined && v !== null && v !== '')
      .map((v) => Number(v))
      .filter((n) => Number.isFinite(n) && n >= 0);

    if (candidates.length > 0) {
      const positive = candidates.find((n) => n > 0);
      return positive !== undefined ? positive : candidates[0];
    }
    return Number(account.currentBalance ?? 0);
  }

  // For Prop Evaluation (1-Step, 2-Step) and Instant Funded accounts:
  // If the account already has a valid positive currentBalance (or has executed trades),
  // its own currentBalance from `trading_accounts` is authoritative.
  if (
    Number.isFinite(Number(account.currentBalance)) &&
    (Number(account.currentBalance) > 0 || (account.tradesCount || 0) > 0)
  ) {
    return Number(account.currentBalance);
  }

  if (
    account.phase === 'funded' &&
    userProfile?.fundedBalance !== undefined &&
    userProfile?.fundedBalance !== null &&
    Number.isFinite(Number(userProfile.fundedBalance)) &&
    Number(userProfile.fundedBalance) > 0
  ) {
    return Number(userProfile.fundedBalance);
  }

  return Number(account.initialBalance || account.size || 10000);
}

/**
 * Resolves the active trading account when toggling between Demo Mode (`demo_balance`),
 * Self-Capital / Personal Live Mode (`self_balance`), and Prop Evaluation/Funded accounts,
 * guaranteeing that the returned account carries the latest synchronized balance.
 */
export function resolveActiveTradingAccount(
  accounts: TradingAccount[],
  activeAccountId: string,
  userProfile?: UserProfile | null,
  options?: { strictMatch?: boolean; wallets?: readonly unknown[] }
): TradingAccount | undefined {
  if (!Array.isArray(accounts) || accounts.length === 0) return undefined;

  const eligibleAccounts = filterEligibleActiveAccounts(accounts, options?.wallets);
  const cleanId = (activeAccountId || '').trim();
  let matched: TradingAccount | undefined;

  if (cleanId) {
    // Even with strictMatch: true, NEVER resolve a breached/inactive/disabled account as active
    matched = eligibleAccounts.find(
      (acc) =>
        acc.id === cleanId ||
        (acc.supabaseAccountId && acc.supabaseAccountId === cleanId) ||
        (acc.loginId && acc.loginId === cleanId)
    );
  }

  if (!matched && (cleanId === 'personal_live' || cleanId.startsWith('BFT-PERS'))) {
    matched = eligibleAccounts.find((acc) => isPersonalLiveAccount(acc));
  }

  if (!matched && (cleanId === 'demo' || cleanId.startsWith('BFT-DEMO'))) {
    matched = eligibleAccounts.find((acc) => isDemoAccount(acc));
  }

  if (!matched && options?.strictMatch && cleanId) {
    return undefined;
  }

  if (matched && !isSingleAccountEligible(matched, options?.wallets)) {
    matched = undefined;
  }

  if (!matched) {
    const pool = eligibleAccounts;
    if (pool.length === 0) return undefined;
    matched =
      pool.find(
        (acc) =>
          !isDemoAccount(acc) &&
          !isPersonalLiveAccount(acc) &&
          acc.phase === 'funded' &&
          getAuthoritativeAccountBalance(acc, userProfile) > 0
      ) ||
      resolveFallbackActiveAccount(pool, cleanId, options?.wallets) ||
      pool.find((acc) => isPersonalLiveAccount(acc) && getAuthoritativeAccountBalance(acc, userProfile) > 0) ||
      pool[0];
  }

  if (!matched) return undefined;

  const authoritativeBal = getAuthoritativeAccountBalance(matched, userProfile);
  if (matched.currentBalance !== authoritativeBal || matched.equity !== authoritativeBal) {
    return {
      ...matched,
      currentBalance: authoritativeBal,
      equity: authoritativeBal,
    };
  }
  return matched;
}

/**
 * Fetches the user's row from the Supabase `profiles` table by `auth.uid()`, candidate UUIDs, or email fallback.
 */
export async function fetchSupabaseProfileRow(params: {
  userId?: string;
  userEmail?: string;
  authUid?: string;
  candidateIds?: Iterable<string>;
}): Promise<Record<string, any> | null> {
  const uuidsToTry = new Set<string>();
  if (params.authUid && UUID_REGEX.test(params.authUid)) {
    uuidsToTry.add(params.authUid);
  }
  if (params.userId && UUID_REGEX.test(params.userId)) {
    uuidsToTry.add(params.userId);
  }
  if (params.candidateIds) {
    for (const cid of params.candidateIds) {
      if (cid && UUID_REGEX.test(cid)) {
        uuidsToTry.add(cid);
      }
    }
  }

  for (const uid of Array.from(uuidsToTry)) {
    try {
      const { data } = await supabase
        .from('profiles')
        .select(PROFILE_SELECT_COLUMNS)
        .eq('id', uid)
        .maybeSingle();
      if (data) {
        recordKnownProfileColumns(data);
        return data;
      }
    } catch {
      // ignore and try next
    }
  }

  const normalizedEmail = params.userEmail ? params.userEmail.trim().toLowerCase() : '';
  if (normalizedEmail) {
    try {
      const { data } = await supabase
        .from('profiles')
        .select(PROFILE_SELECT_COLUMNS)
        .ilike('email', normalizedEmail)
        .maybeSingle();
      if (data) {
        recordKnownProfileColumns(data);
        return data;
      }
    } catch {
      // ignore
    }
  }

  return null;
}

/**
 * Sets up comprehensive Supabase real-time subscriptions (`postgres_changes`) for:
 * 1. `profiles` table (instant `self_balance`, `demo_balance`, `funded_balance`, and `kyc_status` sync)
 * 2. `withdrawals` table (instant pending -> completed/approved/declined status sync)
 * 3. `referral_commissions` table (instant affiliate commission & 8% withdrawal royalty sync)
 */
export function subscribeUserRealtimeChannels(callbacks: UserRealtimeSubscriptionCallbacks): () => void {
  const {
    userId,
    userEmail,
    accountIds = [],
    onProfileRow,
    onWithdrawalsInitial,
    onWithdrawalEvent,
    onCommissionsInitial,
    onCommissionEvent,
    onPurchasesInitial,
    onPurchaseEvent,
  } = callbacks;

  let isDisposed = false;
  const candidateIds = new Set<string>();
  if (userId) candidateIds.add(userId);
  let normalizedEmail = userEmail ? userEmail.trim().toLowerCase() : '';
  const accountIdSet = new Set<string>(accountIds.filter(Boolean));
  let resolvedAuthUid: string | undefined;
  let authUidChannel: ReturnType<typeof supabase.channel> | null = null;
  let fundedAccountsChannel: ReturnType<typeof supabase.channel> | null = null;
  let attachedFundedAccountsUid: string | null = null;

  const matchesUserProfile = (row: Record<string, any> | null | undefined): boolean => {
    if (!row || typeof row !== 'object') return false;
    if (row.id && candidateIds.has(String(row.id))) return true;
    if (
      normalizedEmail &&
      typeof row.email === 'string' &&
      row.email.trim().toLowerCase() === normalizedEmail
    ) {
      if (row.id) candidateIds.add(String(row.id));
      return true;
    }
    return false;
  };

  const matchesUserWithdrawal = (row: Record<string, any> | null | undefined): boolean => {
    if (!row || typeof row !== 'object') return false;
    if (row.user_id && candidateIds.has(String(row.user_id))) return true;
    if (
      normalizedEmail &&
      typeof row.user_email === 'string' &&
      row.user_email.trim().toLowerCase() === normalizedEmail
    ) {
      return true;
    }
    if (row.account_id && accountIdSet.has(String(row.account_id))) return true;
    return false;
  };

  const matchesUserCommission = (row: Record<string, any> | null | undefined): boolean => {
    if (!row || typeof row !== 'object') return false;
    const earnerId = String(row.earner_id || row.referrer_id || '');
    return Boolean(earnerId && candidateIds.has(earnerId));
  };

  const matchesUserPurchase = (row: Record<string, any> | null | undefined): boolean => {
    if (!row || typeof row !== 'object') return false;
    const uid = String(row.user_id || '');
    return Boolean(uid && candidateIds.has(uid));
  };

  const attachFilteredFundedAccountsChannel = (uid: string) => {
    if (isDisposed || !UUID_REGEX.test(uid)) return;
    if (attachedFundedAccountsUid === uid && fundedAccountsChannel) return;
    if (fundedAccountsChannel) {
      supabase.removeChannel(fundedAccountsChannel);
      fundedAccountsChannel = null;
    }
    attachedFundedAccountsUid = uid;
    fundedAccountsChannel = supabase
      .channel(`realtime:funded_accounts_uid:${uid}:${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'funded_accounts',
          filter: `user_id=eq.${uid}`,
        },
        (payload) => {
          if (isDisposed || !callbacks.onAccountEvent) return;
          const newRow = (payload.new as Record<string, any>) || null;
          const oldRow = (payload.old as Record<string, any>) || null;
          const targetRow =
            payload.eventType === 'DELETE' ? oldRow || newRow : newRow || oldRow;
          if (!targetRow) return;
          callbacks.onAccountEvent(
            payload.eventType,
            mapFundedAccountRowToTradingAccount(targetRow, normalizedEmail || undefined)
          );
        }
      )
      .subscribe();
  };

  const attachFilteredProfileChannel = (uid: string) => {
    if (isDisposed || !UUID_REGEX.test(uid)) return;
    attachFilteredFundedAccountsChannel(uid);
    if (authUidChannel) {
      supabase.removeChannel(authUidChannel);
      authUidChannel = null;
    }
    authUidChannel = supabase
      .channel(`realtime:profile_uid:${uid}:${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'profiles',
          filter: `id=eq.${uid}`,
        },
        (payload) => {
          if (isDisposed) return;
          const newRow = (payload.new as Record<string, any>) || null;
          if (newRow) {
            if (newRow.id) candidateIds.add(String(newRow.id));
            onProfileRow(newRow, 'realtime');
          }
        }
      )
      .subscribe();
  };

  let lastSyncedFundedAccountsKey = '';
  const syncInitialFundedAccountsNow = async (force: boolean = false) => {
    if (!callbacks.onAccountsInitial || isDisposed) return;
    const uuidIds = Array.from(candidateIds).filter((id) => UUID_REGEX.test(id));
    if (uuidIds.length === 0) return;

    const fetchKey = uuidIds.slice().sort().join(',');
    if (!force && fetchKey === lastSyncedFundedAccountsKey) return;
    lastSyncedFundedAccountsKey = fetchKey;

    try {
      const [fundedRes, accRes] = await Promise.all([
        supabase
          .from('funded_accounts')
          .select('*')
          .in('user_id', uuidIds)
          .order('created_at', { ascending: false }),
        tradingAccountsTableMissing
          ? Promise.resolve({ data: [] as any[], error: null })
          : supabase
              .from('trading_accounts')
              .select('*')
              .in('user_id', uuidIds)
              .order('created_at', { ascending: false }),
      ]);

      if (fundedRes.error && !isMissingSupabaseTableError(fundedRes.error)) {
        console.error('[Supabase Realtime] Initial funded_accounts fetch failed:', fundedRes.error.message);
      }
      if (accRes.error) {
        if (isMissingSupabaseTableError(accRes.error)) {
          tradingAccountsTableMissing = true;
        } else {
          console.error('[Supabase Realtime] Initial trading_accounts fetch failed:', accRes.error.message);
        }
      }

      const combinedAccounts = mergeSupabaseFundedAccounts({
        fundedAccountRows: Array.isArray(fundedRes.data) ? fundedRes.data : [],
        tradingAccountRows: Array.isArray(accRes.data) ? accRes.data : [],
        ownerEmail: normalizedEmail || undefined,
      });

      if (!isDisposed && combinedAccounts.length > 0) {
        callbacks.onAccountsInitial(combinedAccounts);
      }
    } catch (err) {
      console.error('[Supabase Realtime] Initial funded_accounts hydration exception:', err);
    }
  };

  // Immediately subscribe to filtered funded_accounts channel & hydrate rows if we already have a valid UUID
  if (userId && UUID_REGEX.test(userId)) {
    attachFilteredFundedAccountsChannel(userId);
    void syncInitialFundedAccountsNow();
  }

  const syncLatestProfileNow = async () => {
    if (isDisposed) return;
    try {
      const profileRow = await fetchSupabaseProfileRow({
        userId,
        userEmail: normalizedEmail,
        authUid: resolvedAuthUid,
        candidateIds,
      });
      if (!isDisposed && profileRow) {
        if (profileRow.id) {
          const pid = String(profileRow.id);
          const wasKnown = candidateIds.has(pid);
          candidateIds.add(pid);
          if (UUID_REGEX.test(pid)) {
            attachFilteredFundedAccountsChannel(pid);
          }
          if (!wasKnown && UUID_REGEX.test(pid) && !authUidChannel) {
            attachFilteredProfileChannel(pid);
          }
        }
        onProfileRow(profileRow, 'poll');
      }
    } catch {
      // Ignore network/offline errors
    }
  };

  // Initial resolution of Supabase Auth user + initial data fetch
  const initAsync = async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      if (session?.access_token) {
        try {
          supabase.realtime.setAuth(session.access_token);
        } catch {
          // ignore
        }
      }

      const {
        data: { user },
      } = await supabase.auth.getUser().catch(() => ({ data: { user: session?.user ?? null } }));
      if (isDisposed) return;
      if (user?.id) {
        resolvedAuthUid = user.id;
        candidateIds.add(user.id);
        attachFilteredProfileChannel(user.id);
        attachFilteredFundedAccountsChannel(user.id);
      }
      if (user?.email && !normalizedEmail) {
        normalizedEmail = user.email.trim().toLowerCase();
      }

      // 1. Fetch profile row by auth.uid(), ID, or Email
      await syncLatestProfileNow();
      if (isDisposed) return;

      const uuidIds = Array.from(candidateIds).filter((id) => UUID_REGEX.test(id));
      await Promise.allSettled([
        // 2. Fetch initial withdrawals from Supabase (only query with valid UUIDs)
        (async () => {
          if (!onWithdrawalsInitial || uuidIds.length === 0) return;
          const { data: wRows } = await supabase
            .from('withdrawals')
            .select('*')
            .in('user_id', uuidIds)
            .order('created_at', { ascending: false });
          if (!isDisposed && Array.isArray(wRows) && wRows.length > 0) {
            onWithdrawalsInitial(wRows);
          }
        })(),

        // 3. Fetch initial referral commissions from Supabase using exact referrer_id column
        (async () => {
          if (!onCommissionsInitial || uuidIds.length === 0) return;
          const { data: cRows, error: cErr } = await supabase
            .from('referral_commissions')
            .select('*')
            .in('referrer_id', uuidIds)
            .order('created_at', { ascending: false });

          if (!isDisposed && !cErr && Array.isArray(cRows) && cRows.length > 0) {
            onCommissionsInitial(cRows);
          }
        })(),

        // 4. Fetch initial challenge purchases & crypto_deposits from Supabase (only query with valid UUIDs)
        (async () => {
          if (!onPurchasesInitial || uuidIds.length === 0) return;
          const [faRes, cdRes] = await Promise.all([
            supabase
              .from('funded_accounts')
              .select('*')
              .in('user_id', uuidIds)
              .order('created_at', { ascending: false }),
            supabase
              .from('crypto_deposits')
              .select('*')
              .in('user_id', uuidIds)
              .order('created_at', { ascending: false }),
          ]);

          let combined: NormalizedPurchaseRecord[] = [];
          if (Array.isArray(faRes.data)) {
            for (const r of faRes.data) {
              const sizeNum = Number(r.account_size || 5000);
              const sizeK = sizeNum >= 1000 ? `${Math.round(sizeNum / 1000)}K` : String(sizeNum);
              combined = mergeRealtimePurchase(
                combined,
                {
                  id: r.id,
                  user_id: r.user_id,
                  account_id: r.id,
                  package_id: `FC-${sizeK}`,
                  package_name: `Direct Live Funded ($${sizeNum.toLocaleString('en-US')})`,
                  package_sku: `FC-${sizeK}`,
                  amount: Number(r.paid_amount || 0),
                  package_amount: sizeNum,
                  account_type: 'challenge',
                  status: 'completed',
                  created_at: r.created_at,
                },
                'INSERT'
              );
            }
          }
          if (Array.isArray(cdRes.data)) {
            for (const row of cdRes.data) {
              combined = mergeRealtimePurchase(combined, row, 'INSERT');
            }
          }
          if (!isDisposed && combined.length > 0) {
            onPurchasesInitial(combined);
          }
        })(),

        // 5. Re-sync funded_accounts if auth/profile resolved additional UUIDs
        syncInitialFundedAccountsNow(),
      ]);
    } catch {
      // Ignore network/offline errors on initial sync
    }
  };

  initAsync();

  const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
    if (isDisposed) return;
    if (session?.access_token) {
      try {
        supabase.realtime.setAuth(session.access_token);
      } catch {
        // ignore
      }
    }
    if (session?.user?.id) {
      resolvedAuthUid = session.user.id;
      candidateIds.add(session.user.id);
      attachFilteredProfileChannel(session.user.id);
    }
    if (session?.user?.email && !normalizedEmail) {
      normalizedEmail = session.user.email.trim().toLowerCase();
    }
    if (session?.user) {
      syncLatestProfileNow();
      if (callbacks.onAccountsInitial) {
        fetchSupabaseTradingAccountsForUser({
          userId: session.user.id,
          userEmail: session.user.email || normalizedEmail,
        })
          .then((accs) => {
            if (!isDisposed && accs.length > 0) {
              callbacks.onAccountsInitial?.(accs);
            }
          })
          .catch(() => {});
      }
    }
  });

  const channelKey = `realtime:user_sync:${userId || 'anon'}:${Date.now()}`;
  const channel = supabase
    .channel(channelKey)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'profiles',
      },
      (payload) => {
        if (isDisposed) return;
        const newRow = (payload.new as Record<string, any>) || null;
        if (newRow && matchesUserProfile(newRow)) {
          onProfileRow(newRow, 'realtime');
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'withdrawals',
      },
      (payload) => {
        if (isDisposed || !onWithdrawalEvent) return;
        const newRow = (payload.new as Record<string, any>) || null;
        const oldRow = (payload.old as Record<string, any>) || null;
        if (matchesUserWithdrawal(newRow) || matchesUserWithdrawal(oldRow)) {
          onWithdrawalEvent(payload.eventType, newRow, oldRow);
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'referral_commissions',
      },
      (payload) => {
        if (isDisposed || !onCommissionEvent) return;
        const newRow = (payload.new as Record<string, any>) || null;
        const oldRow = (payload.old as Record<string, any>) || null;
        if (matchesUserCommission(newRow) || matchesUserCommission(oldRow)) {
          onCommissionEvent(payload.eventType, newRow, oldRow);
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'crypto_deposits',
      },
      (payload) => {
        if (isDisposed || !onPurchaseEvent) return;
        const newRow = (payload.new as Record<string, any>) || null;
        const oldRow = (payload.old as Record<string, any>) || null;
        if (matchesUserPurchase(newRow) || matchesUserPurchase(oldRow)) {
          onPurchaseEvent(
            payload.eventType,
            newRow ? mapPurchaseRecord(newRow) : null,
            oldRow ? mapPurchaseRecord(oldRow) : null
          );
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'trading_accounts',
      },
      (payload) => {
        if (isDisposed || !callbacks.onAccountEvent) return;
        const newRow = (payload.new as Record<string, any>) || null;
        const oldRow = (payload.old as Record<string, any>) || null;
        if (matchesUserPurchase(newRow) || matchesUserPurchase(oldRow)) {
          callbacks.onAccountEvent(
            payload.eventType,
            newRow ? mapSupabaseTradingAccountRow(newRow) : oldRow ? mapSupabaseTradingAccountRow(oldRow) : null
          );
        }
      }
    )
    .subscribe();

  const pollInterval = setInterval(() => {
    if (!isDisposed) {
      syncLatestProfileNow();
    }
  }, 3000);

  const handleVisibilityOrFocus = () => {
    if (!isDisposed && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
      syncLatestProfileNow();
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
  }

  return () => {
    isDisposed = true;
    clearInterval(pollInterval);
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    }
    authListener?.subscription?.unsubscribe();
    if (authUidChannel) {
      supabase.removeChannel(authUidChannel);
    }
    if (fundedAccountsChannel) {
      supabase.removeChannel(fundedAccountsChannel);
    }
    supabase.removeChannel(channel);
  };
}
