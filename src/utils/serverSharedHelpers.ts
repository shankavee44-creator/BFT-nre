/**
 * Pure, dependency-free helpers shared between the Node.js backend (`server.ts`)
 * and frontend utilities. Keeping these free of browser globals, React, and
 * Supabase prevents backend bundles from pulling in frontend-only packages.
 */

export const MIN_DEMO_BALANCE = 1;
export const MAX_DEMO_BALANCE = 10000;

export const DEMO_BALANCE_LIMITS = {
  min: MIN_DEMO_BALANCE,
  max: MAX_DEMO_BALANCE,
};

export interface ValidationResult {
  valid: boolean;
  isValid: boolean;
  normalized: number;
  normalizedBalance: number;
  error?: string;
}

/**
 * Validates and normalizes custom demo account balance strictly between $1.00 and $10,000.00.
 */
export function validateDemoBalance(rawInput: number | string): ValidationResult {
  const parsed =
    typeof rawInput === 'number'
      ? rawInput
      : parseFloat(String(rawInput).replace(/[^0-9.]/g, ''));
  if (isNaN(parsed) || !isFinite(parsed)) {
    return {
      valid: false,
      isValid: false,
      normalized: 10000,
      normalizedBalance: 10000,
      error: 'Please enter a valid numeric balance.',
    };
  }
  if (parsed < MIN_DEMO_BALANCE) {
    return {
      valid: false,
      isValid: false,
      normalized: MIN_DEMO_BALANCE,
      normalizedBalance: MIN_DEMO_BALANCE,
      error: `Minimum demo balance allowed is $${MIN_DEMO_BALANCE.toFixed(2)}.`,
    };
  }
  if (parsed > MAX_DEMO_BALANCE) {
    return {
      valid: false,
      isValid: false,
      normalized: MAX_DEMO_BALANCE,
      normalizedBalance: MAX_DEMO_BALANCE,
      error: `Maximum demo balance allowed is $${MAX_DEMO_BALANCE.toLocaleString('en-US', { minimumFractionDigits: 2 })}.`,
    };
  }
  const normalized = Math.round(parsed * 100) / 100;
  return {
    valid: true,
    isValid: true,
    normalized,
    normalizedBalance: normalized,
  };
}

function round2(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

export interface FundedAccountInsertPayload {
  user_id: string;
  account_size: number;
  paid_amount: number;
  current_balance: number;
  status: string;
  profit_target_pct: number;
  max_loss_pct: number;
  min_trading_days: number;
  profit_split_pct: number;
}

/**
 * Pure helper: builds the exact insert payload matching `public.funded_accounts`.
 */
export function buildFundedAccountInsertPayload(params: {
  userId: string;
  accountSize: number;
  paidAmount: number;
  status?: string;
  profitTargetPct?: number;
  maxLossPct?: number;
  minTradingDays?: number;
  profitSplitPct?: number;
}): FundedAccountInsertPayload {
  const size = round2(Math.max(0, Number(params.accountSize) || 0));
  const paid = round2(Math.max(0, Number(params.paidAmount) || 0));
  return {
    user_id: String(params.userId).trim(),
    account_size: size,
    paid_amount: paid,
    current_balance: size,
    status: params.status && params.status.trim() ? params.status.trim() : 'Real Funded',
    profit_target_pct: Number.isFinite(Number(params.profitTargetPct))
      ? Number(params.profitTargetPct)
      : 0,
    max_loss_pct: Number.isFinite(Number(params.maxLossPct)) ? Number(params.maxLossPct) : 12,
    min_trading_days: Number.isFinite(Number(params.minTradingDays))
      ? Number(params.minTradingDays)
      : 0,
    profit_split_pct: Number.isFinite(Number(params.profitSplitPct))
      ? Number(params.profitSplitPct)
      : 90,
  };
}
