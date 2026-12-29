/**
 * Shared runtime-agnostic (Cloudflare Workers + Node.js) business logic,
 * validation, deterministic UUID bridging, and row normalization for
 * Neon PostgreSQL (`users`, `trading_accounts`, `wallet_transactions`,
 * `affiliate_commissions`) and legacy mirror tables (`user_profiles`,
 * `self_funded_accounts`, `funded_accounts`, `deposits`).
 */
import { formatCryptoNetworkLabel } from "./neonUnifiedEngine";
import { resolveAuthoritativeFundedPackagePricing } from "./propRules";

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const LIVE_FUNDED_ACCOUNT_RULES = Object.freeze({
  accountType: "live_funded" as const,
  status: "active" as const,
  minTradeSeconds: 30,
  allowMartingale: false,
  allowHedging: false,
});

export const AFFILIATE_COMMISSION_RATES = Object.freeze({
  funded_purchase: 0.1,
  self_capital_turnover: 0.05,
  funded_withdrawal: 0.08,
});

export type AffiliateCommissionKind = keyof typeof AFFILIATE_COMMISSION_RATES;

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value.trim());
}

/**
 * Deterministically maps a non-UUID legacy identifier (e.g. `usr_7b14546433e32b50`)
 * or email address into a valid RFC-4122-shaped UUID string so `user_profiles.id`
 * bridges cleanly to `users.id (UUID)` without external runtime dependencies.
 */
export function deterministicUuidFromSeed(seed: string): string {
  const clean: string = String(seed || "").trim();
  if (isValidUuid(clean)) return clean.toLowerCase();

  const normalized: string = (clean as string) || "bft-default-user";
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i * 31), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 17 + i), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ ((ch << 5) ^ i), 0x27d4eb2f) >>> 0;
  }

  const hex =
    h1.toString(16).padStart(8, "0") +
    h2.toString(16).padStart(8, "0") +
    h3.toString(16).padStart(8, "0") +
    h4.toString(16).padStart(8, "0");

  // Set version 4 and RFC-4122 variant bits
  const part1 = hex.slice(0, 8);
  const part2 = hex.slice(8, 12);
  const part3 = "4" + hex.slice(13, 16);
  const variantNibble = ((parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  const part4 = variantNibble + hex.slice(17, 20);
  const part5 = hex.slice(20, 32);

  return `${part1}-${part2}-${part3}-${part4}-${part5}`;
}

export function roundMoney(value: number): number {
  return Number((Number.isFinite(value) ? value : 0).toFixed(2));
}

export const AFFILIATE_COMMISSION_LABELS: Record<AffiliateCommissionKind, string> = Object.freeze({
  funded_purchase: "Funded Purchase (10%)",
  self_capital_turnover: "Self Capital Turnover (5%)",
  funded_withdrawal: "Funded Withdrawal (8%)",
});

export function normalizeAffiliateCommissionSourceType(
  raw: unknown
): AffiliateCommissionKind | null {
  const s = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!s) return null;
  if (
    s === "funded_purchase" ||
    s === "purchase" ||
    s === "challenge_purchase" ||
    s === "funded_order" ||
    s === "deposit_purchase" ||
    s === "deposit"
  ) {
    return "funded_purchase";
  }
  if (
    s === "self_capital_turnover" ||
    s === "turnover" ||
    s === "trade_turnover" ||
    s === "trade_activity" ||
    s === "trading_activity" ||
    s === "trade" ||
    s === "self_capital"
  ) {
    return "self_capital_turnover";
  }
  if (
    s === "funded_withdrawal" ||
    s === "withdrawal" ||
    s === "funded_payout" ||
    s === "payout"
  ) {
    return "funded_withdrawal";
  }
  return null;
}

export function buildAffiliateCommissionIdempotencyKey(params: {
  sourceType: AffiliateCommissionKind;
  sourceId: string;
  referrerUserId: string;
}): string {
  const cleanSourceId = String(params.sourceId || "").trim().slice(0, 140);
  const cleanReferrer = String(params.referrerUserId || "").trim().toLowerCase().slice(0, 120);
  return `comm:${params.sourceType}:${cleanSourceId}:${cleanReferrer}`;
}

export function isFundedAccountType(raw: unknown): boolean {
  const s = String(raw || "").trim().toLowerCase();
  return s === "live_funded" || s === "funded" || s === "challenge";
}

export function isSelfCapitalAccountType(raw: unknown): boolean {
  const s = String(raw || "").trim().toLowerCase();
  return s === "self_capital" || s === "self_funded";
}

export function isCompletedCommissionSourceStatus(raw: unknown): boolean {
  const s = String(raw || "").trim().toLowerCase();
  return (
    s === "completed" ||
    s === "paid" ||
    s === "approved" ||
    s === "finished" ||
    s === "success"
  );
}

export interface AffiliateCommissionEvaluationInput {
  sourceType: unknown;
  baseAmount: number;
  accountType?: string | null;
  status?: string | null;
  sourceId?: string | null;
  referrerUserId?: string | null;
  referredUserId?: string | null;
}

export type AffiliateCommissionEvaluationResult =
  | {
      eligible: true;
      sourceType: AffiliateCommissionKind;
      rate: number;
      ratePercent: number;
      commissionAmount: number;
      baseAmount: number;
      tierLevel: 1;
      label: string;
      idempotencyKey: string | null;
    }
  | {
      eligible: false;
      reason: string;
    };

/**
 * Pure authoritative evaluator for the 3 BFT affiliate commission rules:
 * 1. `self_capital_turnover` -> 5% ONLY on settled `self_capital` trade turnover (never `live_funded` or `demo`).
 * 2. `funded_purchase` -> 10% ONLY when a referred user pays/completes a Funded Account purchase (never regular `self_capital` deposits).
 * 3. `funded_withdrawal` -> 8% ONLY when a referred user's Funded Account withdrawal is approved/completed (never `pending` or `self_capital` withdrawals).
 */
export function evaluateAffiliateCommissionRule(
  input: AffiliateCommissionEvaluationInput
): AffiliateCommissionEvaluationResult {
  const sourceType = normalizeAffiliateCommissionSourceType(input.sourceType);
  if (!sourceType) {
    return { eligible: false, reason: "invalid_source_type" };
  }

  const cleanReferrer = String(input.referrerUserId || "").trim().toLowerCase();
  const cleanReferred = String(input.referredUserId || "").trim().toLowerCase();
  if (cleanReferrer && cleanReferred && cleanReferrer === cleanReferred) {
    return { eligible: false, reason: "self_referral" };
  }

  const baseAmount = roundMoney(Number(input.baseAmount ?? 0));
  if (!Number.isFinite(baseAmount) || baseAmount <= 0) {
    return { eligible: false, reason: "non_positive_amount" };
  }

  if (sourceType === "self_capital_turnover") {
    if (!isSelfCapitalAccountType(input.accountType)) {
      return { eligible: false, reason: "turnover_requires_self_capital_account" };
    }
  } else if (sourceType === "funded_purchase") {
    if (input.accountType && !isFundedAccountType(input.accountType)) {
      return { eligible: false, reason: "purchase_requires_funded_account" };
    }
    if (input.status !== undefined && input.status !== null && !isCompletedCommissionSourceStatus(input.status)) {
      return { eligible: false, reason: "purchase_not_paid_or_completed" };
    }
  } else if (sourceType === "funded_withdrawal") {
    if (!isFundedAccountType(input.accountType)) {
      return { eligible: false, reason: "withdrawal_requires_funded_account" };
    }
    if (!isCompletedCommissionSourceStatus(input.status)) {
      return { eligible: false, reason: "withdrawal_not_approved_or_completed" };
    }
  }

  const calc = computeAffiliateCommission(sourceType, baseAmount);
  if (!calc || calc.commissionAmount <= 0) {
    return { eligible: false, reason: "zero_commission_amount" };
  }

  const cleanSourceId = String(input.sourceId || "").trim();
  const idempotencyKey =
    cleanSourceId && cleanReferrer
      ? buildAffiliateCommissionIdempotencyKey({
          sourceType,
          sourceId: cleanSourceId,
          referrerUserId: cleanReferrer,
        })
      : null;

  return {
    eligible: true,
    sourceType,
    rate: calc.rate,
    ratePercent: calc.ratePercent,
    commissionAmount: calc.commissionAmount,
    baseAmount,
    tierLevel: 1,
    label: AFFILIATE_COMMISSION_LABELS[sourceType],
    idempotencyKey,
  };
}

export function computeAffiliateCommission(
  kind: AffiliateCommissionKind,
  baseAmount: number
): { rate: number; ratePercent: number; commissionAmount: number; tierLevel: number } | null {
  const cleanBase = Number(baseAmount);
  if (!Number.isFinite(cleanBase) || cleanBase <= 0) return null;
  const rate = AFFILIATE_COMMISSION_RATES[kind];
  const commissionAmount = roundMoney(cleanBase * rate);
  if (commissionAmount <= 0) return null;
  return {
    rate,
    ratePercent: Math.round(rate * 100),
    commissionAmount,
    tierLevel: 1,
  };
}

export interface ValidatedFundedPurchaseInput {
  tier: string;
  tierName: string;
  size: number;
  price: number;
  basePrice: number;
  dailyAddonFee: number;
  dailyWithdrawalsUnlocked: boolean;
  dailyWithdrawalAddon: boolean;
  payoutCycle: "daily" | "weekly";
  promoCode: string;
}

export function validateSelfCapitalPurchaseInput(
  body: Record<string, any> | null | undefined
):
  | { ok: true; data: ValidatedFundedPurchaseInput }
  | { ok: false; status: number; code: string; error: string } {
  const raw = body && typeof body === "object" ? body : {};
  const size = Number(raw.size ?? raw.accountSize ?? 0);
  const rawClientPrice = raw.final_price ?? raw.finalPrice ?? raw.price ?? raw.paidAmount;
  const hasExplicitClientPrice =
    rawClientPrice !== undefined && rawClientPrice !== null && String(rawClientPrice).trim() !== "";
  const clientPrice = roundMoney(Number(rawClientPrice ?? 0));

  if (!Number.isFinite(size) || size < 1000 || size > 5_000_000) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_ACCOUNT_SIZE",
      error: "A valid funded account size (minimum $1,000) is required.",
    };
  }

  if (hasExplicitClientPrice && (!Number.isFinite(clientPrice) || clientPrice <= 0 || clientPrice > 500_000)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_PRICE",
      error: "A valid funded account purchase price greater than $0.00 is required.",
    };
  }

  const resolved = resolveAuthoritativeFundedPackagePricing({
    size,
    tier: raw.tier,
    promoCode: raw.promoCode ?? raw.promo_code ?? "NONE",
    dailyWithdrawalAddon: raw.daily_withdrawal_addon ?? raw.dailyWithdrawalAddon,
    dailyWithdrawalsUnlocked: raw.dailyWithdrawalsUnlocked ?? raw.daily_withdrawals_unlocked,
    payoutCycle: raw.payout_cycle ?? raw.payoutCycle,
  });

  if (!resolved.ok) {
    return resolved;
  }

  if (hasExplicitClientPrice && Math.abs(clientPrice - resolved.finalPrice) > 0.02) {
    return {
      ok: false,
      status: 400,
      code: "PRICE_MISMATCH",
      error: `Package price mismatch for $${resolved.size.toLocaleString("en-US")} (${resolved.payoutCycle} payout). Expected $${resolved.finalPrice.toFixed(2)}, received $${clientPrice.toFixed(2)}.`,
    };
  }

  const tier = String(raw.tier || resolved.tier || "instant").trim().slice(0, 48) || "instant";
  const tierName =
    String(raw.tierName || raw.planName || resolved.tierName)
      .trim()
      .slice(0, 120) || resolved.tierName;

  return {
    ok: true,
    data: {
      tier,
      tierName,
      size: resolved.size,
      price: resolved.finalPrice,
      basePrice: resolved.discountedBasePrice,
      dailyAddonFee: resolved.dailyAddonFee,
      dailyWithdrawalsUnlocked: resolved.dailyWithdrawalAddon,
      dailyWithdrawalAddon: resolved.dailyWithdrawalAddon,
      payoutCycle: resolved.payoutCycle,
      promoCode: String(resolved.promoCode || "NONE"),
    },
  };
}

export interface ValidatedDepositInput {
  amount: number;
  currency: string;
  network: string;
  txHash: string | null;
  accountType: "self_capital" | "live_funded";
  legacyAccountType: "self_funded" | "funded";
  accountId: string | null;
  packageName: string;
  walletAddress: string | null;
  receiptUrl: string | null;
  status: "pending" | "completed";
  notes: string;
}

export function validateDepositSubmissionInput(
  body: Record<string, any> | null | undefined,
  options?: { allowCompleted?: boolean; minAmount?: number }
):
  | { ok: true; data: ValidatedDepositInput }
  | { ok: false; status: number; code: string; error: string } {
  const raw = body && typeof body === "object" ? body : {};
  const amount = roundMoney(Number(raw.amount ?? 0));
  const minAmount = options?.minAmount ?? 1;

  if (!Number.isFinite(amount) || amount < minAmount || amount > 1_000_000) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_AMOUNT",
      error:
        minAmount >= 10
          ? `Minimum deposit is $${minAmount.toFixed(2)} USDT.`
          : "A valid deposit amount greater than $0.00 is required.",
    };
  }

  const rawType = String(raw.accountType || raw.account_type || "self_capital")
    .trim()
    .toLowerCase();
  const isFundedOrder =
    rawType === "challenge" || rawType === "funded" || rawType === "live_funded";

  const rawNetworkInput =
    String(raw.network || raw.network_or_method || raw.paymentMethod || "USDT (TRC-20)")
      .trim()
      .slice(0, 80) || "USDT (TRC-20)";
  const network = formatCryptoNetworkLabel(rawNetworkInput);
  const currency =
    String(raw.currency || "USDT")
      .trim()
      .toUpperCase()
      .slice(0, 16) || "USDT";
  const txHashRaw = raw.txHash ?? raw.tx_hash ?? null;
  const txHash = txHashRaw ? String(txHashRaw).trim().slice(0, 180) || null : null;
  const walletAddressRaw = raw.walletAddress ?? raw.wallet_address ?? null;
  const walletAddress = walletAddressRaw
    ? String(walletAddressRaw).trim().slice(0, 180) || null
    : null;
  const providerRaw = String(raw.provider || "").trim().toLowerCase();
  const orderIdRaw = String(raw.orderId ?? raw.order_id ?? "").trim();
  const providerPaymentIdRaw = String(
    raw.providerPaymentId ?? raw.provider_payment_id ?? raw.paymentId ?? raw.payment_id ?? ""
  ).trim();

  if (
    (txHash && (/^NOWPAYMENTS:PENDING-/i.test(txHash) || /^PENDING-/i.test(txHash))) ||
    (providerPaymentIdRaw && /^PENDING-/i.test(providerPaymentIdRaw))
  ) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_NOWPAYMENTS_DEPOSIT",
      error: "Invalid temporary NOWPayments reference. Please generate a live payment invoice first.",
    };
  }
  if (providerRaw === "nowpayments" && (!orderIdRaw || !providerPaymentIdRaw || !walletAddress)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_NOWPAYMENTS_DEPOSIT",
      error: "NOWPayments submission requires valid order ID, payment ID, and destination wallet address.",
    };
  }

  const rawReceipt = raw.receiptUrl ?? raw.receipt_url ?? raw.screenshotUrl ?? null;
  // Cap receipt URL / data URL at 1.5MB to keep Neon rows fast & safe
  const receiptUrl =
    rawReceipt && String(rawReceipt).trim().length <= 1_500_000
      ? String(rawReceipt).trim()
      : null;

  const packageName =
    String(
      raw.packageName ||
        raw.package_name ||
        (isFundedOrder
          ? `Live Funded Order ($${amount.toFixed(2)} ${currency})`
          : `Self-Capital Deposit via ${network} ($${amount.toFixed(2)} ${currency})`)
    )
      .trim()
      .slice(0, 200);

  const requestedStatus = String(raw.status || "pending").trim().toLowerCase();
  const status: "pending" | "completed" =
    options?.allowCompleted &&
    (requestedStatus === "completed" ||
      requestedStatus === "approved" ||
      requestedStatus === "finished")
      ? "completed"
      : "pending";

  const notes = String(
    raw.notes ||
      `${packageName}${txHash ? ` | Ref: ${txHash}` : ""}`
  )
    .trim()
    .slice(0, 500);

  return {
    ok: true,
    data: {
      amount,
      currency,
      network,
      txHash,
      accountType: isFundedOrder ? "live_funded" : "self_capital",
      legacyAccountType: isFundedOrder ? "funded" : "self_funded",
      accountId: raw.accountId ? String(raw.accountId).trim().slice(0, 120) : null,
      packageName,
      walletAddress,
      receiptUrl,
      status,
      notes,
    },
  };
}

/**
 * Normalizes a `wallet_transactions` row (or legacy `deposits` row) into the unified
 * shape consumed by both User Deposit History and Admin Panel Deposits Management.
 */
export function normalizeWalletDepositRow(
  row: Record<string, any>,
  options?: { forAdmin?: boolean }
): Record<string, any> {
  const rawStatus = String(row.status || "pending").trim().toLowerCase();
  const adminStatus =
    rawStatus === "completed" ||
    rawStatus === "approved" ||
    rawStatus === "finished" ||
    rawStatus === "success"
      ? "approved"
      : rawStatus === "failed" || rawStatus === "cancelled" || rawStatus === "declined" || rawStatus === "rejected"
      ? "declined"
      : "pending";

  const userStatus =
    rawStatus === "approved" || rawStatus === "finished" || rawStatus === "completed" || rawStatus === "success"
      ? "success"
      : rawStatus === "declined" || rawStatus === "rejected" || rawStatus === "expired" || rawStatus === "cancelled" || rawStatus === "refunded" || rawStatus === "failed"
      ? "failed"
      : "pending";

  const createdAtDate = row.created_at ? new Date(row.created_at) : new Date();
  const createdAtMs = Number.isNaN(createdAtDate.getTime()) ? Date.now() : createdAtDate.getTime();
  const createdAtIso = new Date(createdAtMs).toISOString();

  const amount = roundMoney(Number(row.amount ?? row.price_amount ?? 0));
  const rawNet =
    row.network ||
    row.network_or_method ||
    row.pay_currency ||
    "USDT (TRC-20)";
  const network = formatCryptoNetworkLabel(rawNet);
  const accountTypeRaw = String(
    row.account_type || row.trading_account_type || "self_capital"
  ).toLowerCase();
  const isFunded =
    accountTypeRaw === "live_funded" ||
    accountTypeRaw === "funded" ||
    accountTypeRaw === "challenge";

  const userEmail = row.user_email || row.profile_email || row.email || "";
  const userName = row.user_name || row.full_name || row.profile_full_name || userEmail || "";
  const accountLabel =
    row.account_label ||
    (isFunded ? "Funded Account" : "Self Capital");

  const txHashStr = String(row.tx_hash || "");
  const fallbackPid = txHashStr.toUpperCase().startsWith("NOWPAYMENTS:")
    ? txHashStr.slice("NOWPAYMENTS:".length).trim()
    : null;
  const providerPaymentId = row.provider_payment_id || row.payment_id || fallbackPid || null;
  const providerStatus = row.provider_status || row.payment_status || null;
  const rawProvider = row.provider
    ? String(row.provider).trim().toLowerCase()
    : fallbackPid || row.payment_id || row.provider_payment_id || row.order_id
    ? "nowpayments"
    : null;

  return {
    id: String(row.id),
    wallet_tx_id: row.wallet_tx_id ? String(row.wallet_tx_id) : null,
    user_id: String(row.legacy_user_id || row.profile_id || row.user_id || ""),
    canonical_user_id: String(row.user_id || ""),
    user_email: userEmail,
    user_name: userName,
    account_id: row.account_id ? String(row.account_id) : null,
    account_label: accountLabel,
    account_type: isFunded ? "live_funded" : "self_capital",
    tx_type: String(row.tx_type || row.entry_type || row.type || "deposit"),
    provider: rawProvider,
    amount,
    price_amount: row.price_amount !== undefined && row.price_amount !== null ? roundMoney(Number(row.price_amount)) : amount,
    pay_amount: row.pay_amount !== undefined && row.pay_amount !== null ? Number(row.pay_amount) : null,
    pay_currency: row.pay_currency ? String(row.pay_currency).toLowerCase() : null,
    currency: String(row.currency || row.price_currency || "USDT"),
    network,
    network_or_method: network,
    payment_method: network,
    tx_hash: txHashStr || (providerPaymentId ? `NOWPAYMENTS:${providerPaymentId}` : ""),
    provider_payment_id: providerPaymentId,
    payment_id: providerPaymentId,
    order_id: row.order_id || null,
    provider_status: providerStatus,
    wallet_address: row.wallet_address || row.pay_address || "",
    receipt_url: row.receipt_url || null,
    package_name:
      row.package_name ||
      row.notes ||
      `${isFunded ? "Funded Account" : "Self Capital"} Deposit (${network})`,
    notes: row.notes || "",
    status: options?.forAdmin ? adminStatus : userStatus,
    db_status: rawStatus,
    created_at: options?.forAdmin ? createdAtMs : createdAtIso,
    created_at_iso: createdAtIso,
    createdAt: createdAtMs,
  };
}

/**
 * Idempotent DDL statements to ensure `wallet_transactions` and `trading_accounts`
 * support funded account purchases, self-capital initialization, and rich deposit metadata
 * cleanly on Neon PostgreSQL without altering or breaking any existing columns.
 */
export const NEON_LEDGER_SCHEMA_STATEMENTS: readonly string[] = [
  `ALTER TABLE wallet_transactions DROP CONSTRAINT IF EXISTS wallet_transactions_tx_type_check`,
  `ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_tx_type_check CHECK (tx_type IN ('deposit', 'withdrawal', 'trade_pnl', 'affiliate_commission', 'funded_purchase'))`,
  `ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS account_type TEXT`,
  `ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS package_name TEXT`,
  `ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS wallet_address TEXT`,
  `ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS receipt_url TEXT`,
  `ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS legacy_user_id TEXT`,
  `ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()`,
  `ALTER TABLE trading_accounts DROP CONSTRAINT IF EXISTS trading_accounts_initial_balance_check`,
  `ALTER TABLE trading_accounts ADD CONSTRAINT trading_accounts_initial_balance_check CHECK (initial_balance >= 0)`,
  `ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS legacy_account_id TEXT`,
  `ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS breach_code TEXT`,
  `ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS breached_at TIMESTAMPTZ`,
  `ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS trading_account_uuid UUID`,
  `ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS breach_code TEXT`,
  `ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS breached_at TIMESTAMPTZ`,
  `ALTER TABLE affiliate_commissions ADD COLUMN IF NOT EXISTS source_type TEXT`,
  `ALTER TABLE affiliate_commissions ADD COLUMN IF NOT EXISTS source_id TEXT`,
  `ALTER TABLE affiliate_commissions ADD COLUMN IF NOT EXISTS idempotency_key TEXT`,
  `ALTER TABLE affiliate_commissions ADD COLUMN IF NOT EXISTS description TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_affiliate_commissions_idempotency ON affiliate_commissions (idempotency_key) WHERE idempotency_key IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_affiliate_commissions_source_referrer ON affiliate_commissions (source_type, source_id, earner_user_id) WHERE source_type IS NOT NULL AND source_id IS NOT NULL`,
];
