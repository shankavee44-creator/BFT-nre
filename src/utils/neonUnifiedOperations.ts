/**
 * Shared atomic Neon PostgreSQL operations for BOTH Express (`src/server/neonRoutes.ts`)
 * and Cloudflare Workers (`src/worker.ts`):
 * - 3-Tier Affiliate Commission traversal (`10% / 5% / 8%`) via `users.referred_by_user_id`
 * - NOWPayments invoice creation + HMAC-SHA512 IPN processing + status reconciliation
 * - Atomic Trades (`trades` + `trade_history` + `wallet_transactions`) with strict `live_funded` rules
 * - Atomic Withdrawals (`wallet_transactions` + `withdrawals` + refund on cancel/decline)
 * - Bonus Credits (`BFT100`, `bonus_history`, `wallet_transactions`)
 * - Server-Side RFC-6238 TOTP 2FA (`users.two_fa_enabled` / `users.two_fa_secret`)
 * - Unified Payment History (`wallet_transactions` + `bonus_history` + `affiliate_commissions`)
 */

import {
  LedgerBusinessError,
  SqlQueryFn,
  SqlTransactionRunner,
  creditAffiliateCommissionRuleTx,
  ensureCanonicalNeonUser,
  ensureCanonicalSelfCapitalAccount,
} from "./neonLedgerOperations";
import {
  isFundedAccountType,
  isValidUuid,
  roundMoney,
} from "./neonLedgerEngine";
import {
  BFT_BONUS_RULES,
  FundedWithdrawalSplitResult,
  NEON_UNIFIED_SCHEMA_STATEMENTS,
  calculateThreeTierCommissions,
  computeDrawdownMetrics,
  computeFundedWithdrawalSplit,
  evaluateLiveFundedOrderRules,
  isFundedAccountBreachedOrInactive,
  formatCryptoNetworkLabel,
  generateBase32Secret,
  hashSessionTokenSha256,
  normalizeNowPaymentsStatus,
  normalizeUnifiedPaymentRow,
  roundMoney2,
  verifyNowPaymentsHmacSha512,
  verifyTotpCode,
} from "./neonUnifiedEngine";
import { resolveAuthoritativeTwoFaFields } from "./accountSync";
import {
  computeExpectedTradePayout,
  computeTradeSettlementMath,
  evaluateHouseEdgeTradeSettlement,
  evaluateMissedPayoutCandidate,
  isOpenTradeStatus,
  normalizePayoutRate,
  normalizeTradeDirection,
  normalizeTradeStatus,
  resolvePersistedTradeSettlementSnapshot,
} from "./tradeSettlementMath";
import { computeSynchronizedTickAtTime } from "./priceFeedEngine";
import { findAssetBySymbol } from "./storage";
import {
  buildDepositSuccessNotificationPayload,
  buildWithdrawalSuccessNotificationPayload,
  insertUserNotificationIdempotent,
} from "./notificationCenter";
import {
  normalizeDrawingAssetScope,
  sanitizeDrawingList,
} from "./chartDrawingsPersistence";
import type { ChartDrawingObject } from "./drawingToolsEngine";

export async function ensureNeonUnifiedSchema(runQuery: SqlQueryFn): Promise<void> {
  for (const stmt of NEON_UNIFIED_SCHEMA_STATEMENTS) {
    await runQuery(stmt).catch(() => {});
  }
}

let txSavepointCounter = 0;

function nextSavepointName(prefix: string): string {
  txSavepointCounter = (txSavepointCounter + 1) % 1_000_000;
  return `${prefix}_${txSavepointCounter}`;
}

/**
 * Executes an optional SQL query inside a PostgreSQL transaction protected by a
 * SAVEPOINT so any SQL/schema mismatch error rolls back only the savepoint and
 * NEVER leaves the outer transaction aborted (PostgreSQL error 25P02).
 */
export async function runTxOptionalQuery<T = Record<string, any>>(
  q: SqlQueryFn,
  text: string,
  params: any[] = [],
  fallbackValue: readonly any[] = []
): Promise<T[]> {
  const sp = nextSavepointName("bft_sp_opt");
  try {
    await q(`SAVEPOINT ${sp}`);
    const rows = await q<T>(text, params);
    await q(`RELEASE SAVEPOINT ${sp}`);
    return rows;
  } catch {
    await q(`ROLLBACK TO SAVEPOINT ${sp}`).catch(() => {});
    await q(`RELEASE SAVEPOINT ${sp}`).catch(() => {});
    return [...fallbackValue] as T[];
  }
}

/**
 * Executes a primary SQL query inside a SAVEPOINT and falls back cleanly to a
 * secondary query if the primary fails, preventing PostgreSQL 25P02 aborts.
 */
export async function runTxQueryWithFallback<T = Record<string, any>>(
  q: SqlQueryFn,
  primary: () => Promise<T[]>,
  fallback: () => Promise<T[]>
): Promise<T[]> {
  const sp = nextSavepointName("bft_sp_fb");
  try {
    await q(`SAVEPOINT ${sp}`);
    const rows = await primary();
    await q(`RELEASE SAVEPOINT ${sp}`);
    return rows;
  } catch {
    await q(`ROLLBACK TO SAVEPOINT ${sp}`).catch(() => {});
    await q(`RELEASE SAVEPOINT ${sp}`).catch(() => {});
    return fallback();
  }
}

async function ensureCanonicalTradingAccount(
  q: SqlQueryFn,
  params: {
    canonicalUserId: string;
    legacyUserId: string;
    accountId: string;
    accountType: "demo" | "self_capital" | "live_funded";
  }
): Promise<Record<string, any> | null> {
  // 1. Direct UUID match
  if (isValidUuid(params.accountId)) {
    const byUuid = await q(
      "SELECT * FROM trading_accounts WHERE id = $1::uuid AND user_id = $2::uuid LIMIT 1 FOR UPDATE",
      [params.accountId, params.canonicalUserId]
    );
    if (byUuid[0]) return byUuid[0];
  }
  // 2. Legacy account ID match
  if (params.accountId) {
    const byLegacy = await q(
      "SELECT * FROM trading_accounts WHERE legacy_account_id = $1 AND user_id = $2::uuid LIMIT 1 FOR UPDATE",
      [params.accountId, params.canonicalUserId]
    );
    if (byLegacy[0]) return byLegacy[0];
  }

  // 3. Fallback by account_type + mirror sync from legacy tables
  if (params.accountType === "self_capital") {
    const upRows = await q("SELECT self_balance FROM user_profiles WHERE id = $1 LIMIT 1", [
      params.legacyUserId,
    ]);
    return ensureCanonicalSelfCapitalAccount(q, {
      canonicalUserId: params.canonicalUserId,
      legacyUserId: params.legacyUserId,
      profileSelfBalance: Number(upRows[0]?.self_balance ?? 0),
      forUpdate: true,
    });
  }

  if (params.accountType === "demo") {
    const existing = await q(
      "SELECT * FROM trading_accounts WHERE user_id = $1::uuid AND account_type = 'demo' ORDER BY created_at ASC LIMIT 1 FOR UPDATE",
      [params.canonicalUserId]
    );
    if (existing[0]) return existing[0];
    const demoRows = await q(
      "SELECT * FROM demo_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1",
      [params.legacyUserId, params.accountId]
    );
    const bal = demoRows[0] ? roundMoney2(Number(demoRows[0].balance ?? 10000)) : 10000;
    const legacyId = demoRows[0] ? String(demoRows[0].id) : params.accountId || `BFT-DEMO-${params.legacyUserId.slice(-6).toUpperCase()}`;
    const inserted = await q(
      `INSERT INTO trading_accounts (
        user_id, account_type, account_label, initial_balance, balance,
        currency, status, min_trade_seconds, allow_martingale, allow_hedging,
        legacy_account_id, created_at, updated_at
      ) VALUES ($1::uuid, 'demo', 'Demo Account', $2, $2, 'USD', 'active', 30, TRUE, TRUE, $3, NOW(), NOW())
      RETURNING *`,
      [params.canonicalUserId, bal, legacyId]
    );
    return inserted[0] || null;
  }

  // live_funded: sync from funded_accounts if missing in trading_accounts
  const legacyFunded = await q(
    "SELECT * FROM funded_accounts WHERE id = $1 AND user_id = $2 LIMIT 1 FOR UPDATE",
    [params.accountId, params.legacyUserId]
  );
  if (!legacyFunded[0]) return null;
  const f = legacyFunded[0];
  const initialBal = roundMoney2(Number(f.initial_balance ?? f.account_size ?? f.balance ?? 0));
  const curBal = roundMoney2(Number(f.balance ?? initialBal));
  const rawLegacyStatus = String(f.status || f.state || f.account_status || "active").trim().toLowerCase();
  const normStatus = isFundedAccountBreachedOrInactive(f)
    ? rawLegacyStatus === "active" || !rawLegacyStatus
      ? "breached"
      : rawLegacyStatus
    : rawLegacyStatus || "active";

  const inserted = await q(
    `INSERT INTO trading_accounts (
      user_id, account_type, account_label, initial_balance, balance,
      currency, status, breach_reason, min_trade_seconds, allow_martingale, allow_hedging,
      legacy_account_id, created_at, updated_at
    ) VALUES ($1::uuid, 'live_funded', $2, $3, $4, 'USD', $5, $6, 30, FALSE, FALSE, $7, NOW(), NOW())
    RETURNING *`,
    [
      params.canonicalUserId,
      String(f.tier_name || `Live Funded ($${initialBal.toLocaleString()})`),
      initialBal,
      curBal,
      normStatus,
      f.breach_reason || null,
      String(f.id),
    ]
  );
  return inserted[0] || null;
}

// ============================================================================
// 1. 3-Tier Affiliate Commission Traversal (10% / 5% / 8%)
// ============================================================================

export async function creditThreeTierAffiliateCommissionsTx(
  q: SqlQueryFn,
  params: {
    sourceUserId: string; // canonical users.id UUID
    sourceLegacyUserId?: string | null;
    sourceEmail?: string | null;
    sourceTxId?: string | null;
    baseAmount: number;
    reasonLabel: string;
    referenceId?: string | null;
  }
): Promise<Array<{
  tierLevel: 1 | 2 | 3;
  earnerUserId: string;
  earnerLegacyId: string;
  ratePercent: number;
  commissionAmount: number;
  newAffiliateBalance: number;
}>> {
  const schedule = calculateThreeTierCommissions(params.baseAmount, 3);
  if (schedule.length === 0) return [];

  const visited = new Set<string>([params.sourceUserId]);
  let currentCanonicalId = params.sourceUserId;
  let currentLegacyId = params.sourceLegacyUserId || "";
  const credited: Array<{
    tierLevel: 1 | 2 | 3;
    earnerUserId: string;
    earnerLegacyId: string;
    ratePercent: number;
    commissionAmount: number;
    newAffiliateBalance: number;
  }> = [];

  for (const tier of schedule) {
    // Look up direct sponsor from users.referred_by_user_id first, then fallback to user_profiles.referred_by
    const uRows = await q(
      "SELECT id, email, referred_by_user_id FROM users WHERE id = $1::uuid LIMIT 1",
      [currentCanonicalId]
    );
    let sponsorCanonicalUser: Record<string, any> | null = null;
    let sponsorProfile: Record<string, any> | null = null;

    const refUuid = uRows[0]?.referred_by_user_id ? String(uRows[0].referred_by_user_id) : null;
    if (refUuid && isValidUuid(refUuid) && !visited.has(refUuid)) {
      const spUsers = await q("SELECT * FROM users WHERE id = $1::uuid LIMIT 1", [refUuid]);
      if (spUsers[0]) {
        sponsorCanonicalUser = spUsers[0];
        const spProfs = await q(
          "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1 FOR UPDATE",
          [spUsers[0].email]
        );
        sponsorProfile = spProfs[0] || null;
      }
    }

    if (!sponsorCanonicalUser) {
      const lookupEmail = uRows[0]?.email || params.sourceEmail || "";
      const pRows = await q(
        `SELECT referred_by FROM user_profiles
         WHERE ($1 <> '' AND id = $1) OR ($2 <> '' AND LOWER(email) = LOWER($2))
         LIMIT 1`,
        [currentLegacyId, lookupEmail]
      );
      const refCode = pRows[0]?.referred_by ? String(pRows[0].referred_by).trim() : "";
      if (!refCode) break;

      const spProfs = await q(
        "SELECT * FROM user_profiles WHERE id = $1 OR UPPER(referral_code) = UPPER($1) LIMIT 1 FOR UPDATE",
        [refCode]
      );
      if (!spProfs[0]) break;
      sponsorProfile = spProfs[0];
      sponsorCanonicalUser = await ensureCanonicalNeonUser(q, sponsorProfile);
    }

    if (!sponsorCanonicalUser || visited.has(String(sponsorCanonicalUser.id))) break;
    const earnerId = String(sponsorCanonicalUser.id);
    visited.add(earnerId);

    // Ensure profile exists for affiliate balance mirror
    if (!sponsorProfile) {
      const pLookup = await q(
        "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1 FOR UPDATE",
        [sponsorCanonicalUser.email]
      );
      sponsorProfile = pLookup[0] || null;
    }

    let newAffBal = tier.commissionAmount;
    const earnerLegacyId = sponsorProfile ? String(sponsorProfile.id) : earnerId;
    if (sponsorProfile) {
      const updated = await q(
        `UPDATE user_profiles
         SET affiliate_balance = COALESCE(affiliate_balance, 0) + $1,
             total_referral_earnings = COALESCE(total_referral_earnings, 0) + $1,
             updated_at = NOW()
         WHERE id = $2
         RETURNING affiliate_balance`,
        [tier.commissionAmount, sponsorProfile.id]
      );
      newAffBal = updated[0]
        ? roundMoney2(Number(updated[0].affiliate_balance))
        : roundMoney2(Number(sponsorProfile.affiliate_balance ?? 0) + tier.commissionAmount);
    }

    await q(
      `INSERT INTO affiliate_commissions (
        earner_user_id, source_user_id, source_tx_id,
        tier_level, commission_rate, base_amount, commission_amount, status, created_at
      ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, 'credited', NOW())`,
      [
        earnerId,
        params.sourceUserId,
        params.sourceTxId && isValidUuid(params.sourceTxId) ? params.sourceTxId : null,
        tier.tierLevel,
        tier.rate,
        tier.baseAmount,
        tier.commissionAmount,
      ]
    );

    const txRef = `COMM-T${tier.tierLevel}-${params.referenceId || Date.now().toString(36).toUpperCase()}`;
    await q(
      `INSERT INTO wallet_transactions (
        user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
        account_type, package_name, legacy_user_id, created_at, updated_at
      ) VALUES (
        $1::uuid, NULL, 'affiliate_commission', 'AFFILIATE', $2, $3, 'completed', $4,
        'affiliate', $5, $6, NOW(), NOW()
      )`,
      [
        earnerId,
        txRef,
        tier.commissionAmount,
        `Tier ${tier.tierLevel} (${tier.ratePercent}%) ${params.reasonLabel} commission`,
        `Tier ${tier.tierLevel} Commission (${tier.ratePercent}%)`,
        earnerLegacyId,
      ]
    );

    await q(
      `INSERT INTO transaction_history (
        id, user_id, account_type, account_id, entry_type,
        amount, balance_after, reference_id, note, created_at
      ) VALUES ($1, $2, 'affiliate', $2, 'affiliate_commission', $3, $4, $5, $6, NOW())`,
      [
        `TX-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        earnerLegacyId,
        tier.commissionAmount,
        newAffBal,
        txRef,
        `Tier ${tier.tierLevel} (${tier.ratePercent}%) ${params.reasonLabel}`,
      ]
    ).catch(() => {});

    credited.push({
      tierLevel: tier.tierLevel,
      earnerUserId: earnerId,
      earnerLegacyId,
      ratePercent: tier.ratePercent,
      commissionAmount: tier.commissionAmount,
      newAffiliateBalance: newAffBal,
    });

    currentCanonicalId = earnerId;
    currentLegacyId = earnerLegacyId;
  }

  return credited;
}

// ============================================================================
// 2. NOWPayments Invoice Creation & Idempotent IPN / Status Settlement
// ============================================================================

export const NOWPAYMENTS_PRODUCTION_API_BASE_URL = "https://api.nowpayments.io/v1";
export const NOWPAYMENTS_SANDBOX_API_BASE_URL = "https://api-sandbox.nowpayments.io/v1";

/**
 * Strictly validates and normalizes the NOWPayments API base URL.
 * Always defaults to production `https://api.nowpayments.io/v1`, rejects arbitrary
 * untrusted hosts, strips accidental `/payment` or `/invoice` suffixes, and guarantees
 * the `/v1` path segment is present so requests never 404 due to a malformed base URL.
 */
export function resolveNowPaymentsApiBaseUrl(
  raw?: string | null,
  opts?: { allowSandbox?: boolean }
): string {
  const allowSandbox = Boolean(opts?.allowSandbox);
  const trimmed = String(raw || "").trim().replace(/^["']|["']$/g, "");
  if (!trimmed) {
    return NOWPAYMENTS_PRODUCTION_API_BASE_URL;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return NOWPAYMENTS_PRODUCTION_API_BASE_URL;
  }

  const host = parsed.hostname.toLowerCase();
  const isProdHost = host === "api.nowpayments.io";
  const isSandboxHost = host === "api-sandbox.nowpayments.io";
  if (parsed.protocol !== "https:" || (!isProdHost && !(allowSandbox && isSandboxHost))) {
    return NOWPAYMENTS_PRODUCTION_API_BASE_URL;
  }

  let cleanPath = parsed.pathname.replace(/\/+$/, "");
  cleanPath = cleanPath.replace(/\/(payments?|invoices?)$/i, "");
  if (!cleanPath || cleanPath === "/") {
    cleanPath = "/v1";
  } else if (!/\/v1$/i.test(cleanPath)) {
    cleanPath = `${cleanPath}/v1`;
  }

  return `${parsed.origin}${cleanPath}`;
}

/**
 * Maps human-readable or legacy crypto network names to canonical NOWPayments `pay_currency` tickers.
 */
export function normalizeNowPaymentsPayCurrency(raw?: string | null): string {
  const compact = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[\s_()\-/]+/g, "");
  if (!compact) return "usdttrc20";

  if (compact === "usdttrc20" || compact === "trc20" || compact === "usdttron") {
    return "usdttrc20";
  }
  if (
    compact === "usdtbsc" ||
    compact === "usdtbep20" ||
    compact === "bep20" ||
    compact === "usdtbnb"
  ) {
    return "usdtbsc";
  }
  if (
    compact === "usdtmatic" ||
    compact === "usdtpolygon" ||
    compact === "polygon" ||
    compact === "matic"
  ) {
    return "usdtmatic";
  }
  if (compact === "usdterc20" || compact === "erc20" || compact === "usdteth") {
    return "usdterc20";
  }
  if (compact === "btc" || compact === "bitcoin") {
    return "btc";
  }
  if (compact === "trx" || compact === "tron") {
    return "trx";
  }

  const sanitized = compact.replace(/[^a-z0-9]/g, "").slice(0, 24);
  return sanitized || "usdttrc20";
}

/**
 * Same-network alias fallback ONLY for Polygon USDT (`usdtmatic` <-> `usdtpolygon`).
 * Never substitutes across different blockchain networks.
 */
export function resolveNowPaymentsCurrencyFallback(payCurrency: string): string | null {
  const c = String(payCurrency || "").trim().toLowerCase();
  if (c === "usdtmatic") return "usdtpolygon";
  if (c === "usdtpolygon") return "usdtmatic";
  return null;
}

export function sanitizeNowPaymentsLogText(raw: string, apiKey?: string | null): string {
  let text = String(raw || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  const key = String(apiKey || "").trim();
  if (key) {
    text = text.split(key).join("[REDACTED]");
  }
  text = text
    .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, "[REDACTED_DB_URL]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [REDACTED]")
    .replace(/([A-Za-z0-9]{6,}-[A-Za-z0-9]{6,}-[A-Za-z0-9]{6,}-[A-Za-z0-9]{6,})/g, "[REDACTED]");
  return text.slice(0, 500);
}

/**
 * Extracts a clean, HTML-stripped, secret-redacted snippet from a non-JSON upstream
 * response body (e.g. plain-text "Not found" or Cloudflare edge rejection HTML)
 * so 422 diagnostics never lose the real upstream rejection reason.
 */
export function extractSafeNowPaymentsUpstreamSnippet(
  rawText: string,
  apiKey?: string | null
): string {
  const raw = String(rawText || "").trim();
  if (!raw) return "";
  const stripped = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped) return "";
  return sanitizeNowPaymentsLogText(stripped, apiKey).slice(0, 180);
}

export function normalizeNowPaymentsApiKey(raw?: string | null): string {
  let key = String(raw || "").trim();
  if (!key) return "";
  key = key.replace(/^(?:export\s+)?NOWPAYMENTS_API_KEY\s*=\s*/i, "").trim();
  for (let i = 0; i < 2; i++) {
    if (
      (key.startsWith('"') && key.endsWith('"')) ||
      (key.startsWith("'") && key.endsWith("'"))
    ) {
      key = key.slice(1, -1).trim();
    }
  }
  key = key.replace(/[\r\n\t\s]+/g, "");
  if (
    !key ||
    key === "[object Object]" ||
    key.toLowerCase() === "undefined" ||
    key.toLowerCase() === "null"
  ) {
    return "";
  }
  return key;
}

function isLoopbackHost(hostname: string): boolean {
  const h = String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "0.0.0.0";
}

function parseNormalizedOrigin(raw?: string | null): { origin: string; host: string; hostname: string } | null {
  let value = String(raw || "").trim();
  if (!value) return null;
  for (let i = 0; i < 2; i++) {
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1).trim();
    }
  }
  if (!value || value.toLowerCase() === "undefined" || value.toLowerCase() === "null") {
    return null;
  }
  if (!/^https?:\/\//i.test(value)) {
    const looksLocal = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(value);
    value = `${looksLocal ? "http" : "https"}://${value}`;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return {
      origin: parsed.origin,
      host: parsed.host,
      hostname: parsed.hostname.toLowerCase(),
    };
  } catch {
    return null;
  }
}

function parseSafeIpnCallbackUrl(raw?: string | null): { url: string | null; host: string | null } {
  const trimmed = String(raw || "").trim().replace(/^["']|["']$/g, "");
  if (!trimmed) return { url: null, host: null };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { url: null, host: null };
    }
    if (isLoopbackHost(parsed.hostname)) {
      return { url: null, host: null };
    }
    return { url: parsed.toString(), host: parsed.host };
  } catch {
    return { url: null, host: null };
  }
}

/**
 * Resolves a clean, public IPN callback URL identically across Preview (Express)
 * and Live (Cloudflare Worker). Prevents accidentally pasted localhost APP_URLs,
 * quotes, or deep paths from triggering NOWPayments HTTP 422 rejections.
 */
export function resolveNowPaymentsIpnCallbackUrl(params: {
  envAppUrl?: string | null;
  requestOrigin?: string | null;
  explicitCallbackUrl?: string | null;
}): {
  url: string | null;
  host: string | null;
  source: "explicit" | "env_app_url" | "request_origin" | "omitted_local" | "none";
} {
  if (params.explicitCallbackUrl) {
    const explicit = parseSafeIpnCallbackUrl(params.explicitCallbackUrl);
    if (explicit.url) {
      return { url: explicit.url, host: explicit.host, source: "explicit" };
    }
  }

  const envOrigin = parseNormalizedOrigin(params.envAppUrl);
  const reqOrigin = parseNormalizedOrigin(params.requestOrigin);

  if (envOrigin && !isLoopbackHost(envOrigin.hostname)) {
    return {
      url: `${envOrigin.origin}/api/webhooks/nowpayments`,
      host: envOrigin.host,
      source: "env_app_url",
    };
  }

  if (reqOrigin && !isLoopbackHost(reqOrigin.hostname)) {
    return {
      url: `${reqOrigin.origin}/api/webhooks/nowpayments`,
      host: reqOrigin.host,
      source: "request_origin",
    };
  }

  if (envOrigin || reqOrigin) {
    return { url: null, host: null, source: "omitted_local" };
  }

  return { url: null, host: null, source: "none" };
}

export interface NowPaymentsClassifiedError {
  status: number;
  code: string;
  message: string;
}

export const PREFERRED_NOWPAYMENTS_DEPOSIT_CURRENCIES = [
  "usdttrc20",
  "usdtbsc",
  "usdtmatic",
  "usdterc20",
  "trx",
  "btc",
] as const;

/**
 * Resolves the canonical currency allowlist from optional NOWPAYMENTS_CURRENCY_ALLOWLIST,
 * defaulting identically across Preview and Live to PREFERRED_NOWPAYMENTS_DEPOSIT_CURRENCIES.
 */
export function resolveNowPaymentsCurrencyAllowlist(raw?: string | null): string[] {
  const trimmed = String(raw || "").trim().replace(/^["']|["']$/g, "");
  if (!trimmed) {
    return [...PREFERRED_NOWPAYMENTS_DEPOSIT_CURRENCIES];
  }
  const parts = /[,;\r\n]/.test(trimmed)
    ? trimmed.split(/[,;\r\n]+/)
    : trimmed.includes("(")
    ? [trimmed]
    : trimmed.split(/\s+/);
  const parsed = Array.from(
    new Set(
      parts
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => normalizeNowPaymentsPayCurrency(item))
        .filter(Boolean)
    )
  );
  return parsed.length > 0 ? parsed : [...PREFERRED_NOWPAYMENTS_DEPOSIT_CURRENCIES];
}

export interface NowPaymentsRuntimeConfigDiagnostics {
  runtimeEnv: string;
  apiMode: "production" | "sandbox";
  apiKeyMode: "production" | "sandbox" | "missing";
  apiKeyConfigured: boolean;
  apiKeyLength: number;
  apiKeyFormatValid: boolean;
  apiKeyFingerprint: string | null;
  allowSandbox: boolean;
  sandboxFlagRawSet: boolean;
  apiBaseUrl: string;
  rawApiBaseUrlCustom: boolean;
  rawApiBaseUrlIsSandbox: boolean;
  ipnSecretConfigured: boolean;
  ipnCallbackHost: string | null;
  ipnCallbackSource: "explicit" | "env_app_url" | "request_origin" | "omitted_local" | "none";
  currencyAllowlist: string[];
  currencyAllowlistCustom: boolean;
  currencyAllowlistEnvVar:
    | "NOWPAYMENTS_CURRENCY_ALLOWLIST"
    | "NOWPAYMENTS_CURRENCY_LIST"
    | "NOWPAYMENTS_CURRENCIES"
    | "default";
}

export interface ResolvedNowPaymentsRuntimeConfig extends NowPaymentsRuntimeConfigDiagnostics {
  apiKey: string;
  ipnCallbackUrl: string | null;
  diagnostics: NowPaymentsRuntimeConfigDiagnostics;
}

/**
 * Canonical Preview/Live NOWPayments runtime configuration resolver.
 * Guarantees Express (Preview) and Cloudflare Worker (Live) interpret API key,
 * sandbox flags, base URL, IPN callback URL, and currency allowlist identically,
 * while producing a 100% non-secret diagnostic snapshot for parity checks.
 */
export function resolveNowPaymentsRuntimeConfig(params: {
  runtimeEnv: "node_express" | "live_worker" | string;
  rawApiKey?: string | null;
  rawIpnSecret?: string | null;
  rawApiBaseUrl?: string | null;
  rawAllowSandbox?: string | null;
  rawLegacySandboxFlag?: string | null;
  rawAppUrl?: string | null;
  requestOrigin?: string | null;
  rawCurrencyAllowlist?: string | null;
  rawCurrencyList?: string | null;
  rawCurrencies?: string | null;
}): ResolvedNowPaymentsRuntimeConfig {
  const apiKey = normalizeNowPaymentsApiKey(params.rawApiKey);
  const ipnSecret = normalizeNowPaymentsApiKey(params.rawIpnSecret);
  const allowSandbox = /^(1|true|yes)$/i.test(String(params.rawAllowSandbox || "").trim());
  const sandboxFlagRawSet =
    allowSandbox || /^(1|true|yes)$/i.test(String(params.rawLegacySandboxFlag || "").trim());
  const rawBaseTrimmed = String(params.rawApiBaseUrl || "").trim().replace(/^["']|["']$/g, "");
  const rawApiBaseUrlCustom = Boolean(rawBaseTrimmed);
  const rawApiBaseUrlIsSandbox = /api-sandbox\.nowpayments\.io/i.test(rawBaseTrimmed);
  const apiBaseUrl = resolveNowPaymentsApiBaseUrl(rawBaseTrimmed || null, { allowSandbox });
  const apiMode: "production" | "sandbox" = apiBaseUrl.includes("api-sandbox")
    ? "sandbox"
    : "production";
  const apiKeyConfigured = Boolean(apiKey);
  const apiKeyMode: "production" | "sandbox" | "missing" = !apiKeyConfigured
    ? "missing"
    : apiMode;
  const apiKeyLength = apiKey.length;
  const apiKeyFormatValid = apiKeyConfigured
    ? /^[A-Za-z0-9]{4,}-[A-Za-z0-9]{4,}-[A-Za-z0-9]{4,}-[A-Za-z0-9]{4,}$/.test(apiKey)
    : false;
  const apiKeyFingerprint = apiKeyConfigured ? buildNonSecretCacheTag(apiKey) : null;
  const ipn = resolveNowPaymentsIpnCallbackUrl({
    envAppUrl: params.rawAppUrl,
    requestOrigin: params.requestOrigin,
  });
  const trimmedAllowlist = String(params.rawCurrencyAllowlist || "").trim().replace(/^["']|["']$/g, "");
  const trimmedCurrencyList = String(params.rawCurrencyList || "").trim().replace(/^["']|["']$/g, "");
  const trimmedCurrencies = String(params.rawCurrencies || "").trim().replace(/^["']|["']$/g, "");
  const effectiveRawAllowlist = trimmedAllowlist || trimmedCurrencyList || trimmedCurrencies || null;
  const currencyAllowlistEnvVar: NowPaymentsRuntimeConfigDiagnostics["currencyAllowlistEnvVar"] =
    trimmedAllowlist
      ? "NOWPAYMENTS_CURRENCY_ALLOWLIST"
      : trimmedCurrencyList
        ? "NOWPAYMENTS_CURRENCY_LIST"
        : trimmedCurrencies
          ? "NOWPAYMENTS_CURRENCIES"
          : "default";
  const currencyAllowlistCustom = Boolean(effectiveRawAllowlist);
  const currencyAllowlist = resolveNowPaymentsCurrencyAllowlist(effectiveRawAllowlist);

  const diagnostics: NowPaymentsRuntimeConfigDiagnostics = {
    runtimeEnv: params.runtimeEnv || "unknown",
    apiMode,
    apiKeyMode,
    apiKeyConfigured,
    apiKeyLength,
    apiKeyFormatValid,
    apiKeyFingerprint,
    allowSandbox,
    sandboxFlagRawSet,
    apiBaseUrl,
    rawApiBaseUrlCustom,
    rawApiBaseUrlIsSandbox,
    ipnSecretConfigured: Boolean(ipnSecret),
    ipnCallbackHost: ipn.host,
    ipnCallbackSource: ipn.source,
    currencyAllowlist,
    currencyAllowlistCustom,
    currencyAllowlistEnvVar,
  };

  return {
    ...diagnostics,
    apiKey,
    ipnCallbackUrl: ipn.url,
    diagnostics,
  };
}

export function buildNowPaymentsAlternativeCurrencies(
  excludedCurrency: string,
  activeCurrencies?: string[] | null,
  currencyAllowlist?: readonly string[] | null
): string[] {
  const excluded = normalizeNowPaymentsPayCurrency(excludedCurrency);
  const baseAllowlist =
    Array.isArray(currencyAllowlist) && currencyAllowlist.length > 0
      ? currencyAllowlist
      : PREFERRED_NOWPAYMENTS_DEPOSIT_CURRENCIES;
  if (Array.isArray(activeCurrencies)) {
    const activeNormalized = new Set(
      activeCurrencies
        .map((a) => normalizeNowPaymentsPayCurrency(String(a || "")))
        .filter(Boolean)
    );
    return baseAllowlist.filter((c) => activeNormalized.has(c) && c !== excluded);
  }
  return baseAllowlist.filter((c) => c !== excluded);
}

function extractNowPaymentsCurrencySet(rawList: unknown): Set<string> {
  const set = new Set<string>();
  if (!Array.isArray(rawList)) return set;
  for (const item of rawList) {
    const raw =
      typeof item === "string"
        ? item
        : item && typeof item === "object"
          ? String((item as any).code || (item as any).currency || "")
          : "";
    const clean = raw.trim().toLowerCase();
    if (!clean) continue;
    set.add(clean);
    const compact = clean.replace(/[\s_()\-/]+/g, "");
    if (compact) set.add(compact);
    const canonical = normalizeNowPaymentsPayCurrency(clean);
    if (canonical && (compact === canonical || clean === "usdtpolygon" || compact === "usdtpolygon" || compact === "usdtbep20" || compact === "usdttron" || compact === "usdteth")) {
      set.add(canonical);
    }
  }
  return set;
}

function getPreferredActiveCurrenciesFromSet(
  activeSet: Set<string>,
  currencyAllowlist?: readonly string[] | null
): string[] {
  const baseAllowlist =
    Array.isArray(currencyAllowlist) && currencyAllowlist.length > 0
      ? currencyAllowlist
      : PREFERRED_NOWPAYMENTS_DEPOSIT_CURRENCIES;
  return baseAllowlist.filter((c) => {
    if (activeSet.has(c)) return true;
    const alias = resolveNowPaymentsCurrencyFallback(c);
    return Boolean(alias && activeSet.has(alias));
  });
}

/**
 * Maps upstream NOWPayments HTTP statuses, error codes, and network failures
 * into accurate client-facing HTTP statuses and actionable messages without
 * surfacing raw proxy 502 errors.
 */
export function classifyNowPaymentsError(params: {
  httpStatus?: number | null;
  providerMessage?: string | null;
  providerCode?: string | null;
  payCurrency: string;
  networkLabel: string;
  isTimeout?: boolean;
  isNetworkError?: boolean;
  currencyGloballySupported?: boolean | null;
  supportedCurrencies?: string[] | null;
}): NowPaymentsClassifiedError {
  const httpStatus = Number(params.httpStatus || 0);
  const rawMessage = String(params.providerMessage || "").trim();
  const rawCode = String(params.providerCode || "").trim().toUpperCase();
  const combined = `${rawCode} ${rawMessage}`.toLowerCase();

  if (params.isTimeout) {
    return {
      status: 504,
      code: "NOWPAYMENTS_TIMEOUT",
      message: "NOWPayments gateway timed out while generating your deposit address. Please try again.",
    };
  }

  if (params.isNetworkError) {
    return {
      status: 503,
      code: "NOWPAYMENTS_UNAVAILABLE",
      message: "Unable to reach NOWPayments right now. Please try again in a moment.",
    };
  }

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    rawCode === "INVALID_API_KEY" ||
    /invalid[\s_-]*api[\s_-]*key|unauthorized/.test(combined)
  ) {
    return {
      status: 503,
      code: "NOWPAYMENTS_AUTH_ERROR",
      message:
        "Payment gateway authentication failed. Please verify the production NOWPayments API key configuration.",
    };
  }

  if (httpStatus === 429) {
    return {
      status: 429,
      code: "NOWPAYMENTS_RATE_LIMITED",
      message: "Payment gateway is temporarily busy. Please wait a few seconds and retry.",
    };
  }

  if (
    /less than minimal|minimum amount|min_amount|amount.*too small|estimate failed|amount_minimal_error/.test(
      combined
    )
  ) {
    return {
      status: 400,
      code: "NOWPAYMENTS_MIN_AMOUNT",
      message: rawMessage || "Deposit amount is below the minimum supported by NOWPayments for this network.",
    };
  }

  const isPlainGenericRouteNotFound =
    httpStatus === 404 &&
    !rawCode &&
    /^(?:not[\s_-]*found|404[\s_-]*not[\s_-]*found|cannot\s+post\b.*|page\s+not\s+found|error\s*404\b.*)$/i.test(
      rawMessage
    );

  if (isPlainGenericRouteNotFound) {
    return {
      status: 422,
      code: "NOWPAYMENTS_UPSTREAM_REJECTED",
      message: `NOWPayments upstream rejected the payment request (HTTP 404: ${rawMessage}). Please retry shortly.`,
    };
  }

  const indicatesCurrencyUnavailable =
    /currency|coin|not[\s_-]*found|unsupported|unavailable|can\s*not create payment for|cannot create payment for|disabled|invalid[\s_-]*currency/.test(
      combined
    );

  if (
    httpStatus === 422 &&
    !indicatesCurrencyUnavailable &&
    (rawMessage || rawCode)
  ) {
    const detail = rawMessage || rawCode;
    return {
      status: 422,
      code: "NOWPAYMENTS_VALIDATION_ERROR",
      message: `NOWPayments rejected the deposit request: ${detail}`,
    };
  }

  if (
    httpStatus === 404 ||
    (httpStatus === 422 && (indicatesCurrencyUnavailable || (!rawMessage && !rawCode))) ||
    indicatesCurrencyUnavailable
  ) {
    const alternatives = buildNowPaymentsAlternativeCurrencies(
      params.payCurrency,
      params.supportedCurrencies
    );
    const altLabels = alternatives.map((c) => formatCryptoNetworkLabel(c)).join(", ");
    const altClause = altLabels ? ` Please use an active network such as ${altLabels}.` : " Please try another active network.";
    const suffix =
      params.currencyGloballySupported === true
        ? `${params.networkLabel} (${params.payCurrency}) is currently unavailable for this merchant account.`
        : `${params.networkLabel} (${params.payCurrency}) is currently unavailable.`;
    return {
      status: 422,
      code: "CURRENCY_UNAVAILABLE",
      message: rawMessage
        ? `${params.networkLabel} is currently unavailable: ${rawMessage}.${altClause}`
        : `${suffix}${altClause}`,
    };
  }

  if (httpStatus >= 500) {
    return {
      status: 503,
      code: "NOWPAYMENTS_UPSTREAM_UNAVAILABLE",
      message: rawMessage
        ? `NOWPayments is temporarily unavailable: ${rawMessage}`
        : "NOWPayments is temporarily unavailable. Please retry shortly.",
    };
  }

  return {
    status: httpStatus >= 400 && httpStatus < 500 ? httpStatus : 422,
    code: "NOWPAYMENTS_PROVIDER_ERROR",
    message: rawMessage
      ? `Unable to generate NOWPayments deposit address: ${rawMessage}. Please retry.`
      : "NOWPayments did not return a valid payment ID and destination wallet address. Please retry.",
  };
}

interface NowPaymentsCurrencyCacheEntry {
  fetchedAt: number;
  freshUntil: number;
  staleUntil: number;
  source: "merchant_coins" | "currencies";
  currencies: Set<string>;
}

export type NowPayments503FailureCategory =
  | "missing_config"
  | "auth_key_error"
  | "timeout"
  | "upstream_rate_limit"
  | "upstream_status"
  | "upstream_network_error"
  | "worker_db_error";

export interface NowPaymentsCurrencyDiagnostics {
  merchantStatus: number | null;
  merchantBody: string | null;
  merchantError: string | null;
  merchantTimedOut: boolean;
  currenciesStatus: number | null;
  currenciesBody: string | null;
  currenciesError: string | null;
  currenciesTimedOut: boolean;
  rateLimited: boolean;
  sawTimeout: boolean;
  failureCategory: NowPayments503FailureCategory | null;
}

interface NowPaymentsCurrencyRefreshOutcome {
  ok: boolean;
  entry?: NowPaymentsCurrencyCacheEntry;
  authError?: {
    status: number;
    code?: string;
    message?: string;
    endpoint: "merchant_coins" | "currencies";
    responseBody: string;
  };
  diagnostics: NowPaymentsCurrencyDiagnostics;
}

const NOWPAYMENTS_CURRENCY_CACHE_FRESH_TTL_MS = 5 * 60 * 1000;
const NOWPAYMENTS_CURRENCY_CACHE_STALE_TTL_MS = 60 * 60 * 1000;
const NOWPAYMENTS_UNAVAILABLE_NEGATIVE_TTL_MS = 10 * 60 * 1000;
const NOWPAYMENTS_CURRENCY_FETCH_TIMEOUT_MS = 3_000;

const nowPaymentsCurrencyCache = new Map<string, NowPaymentsCurrencyCacheEntry>();
const nowPaymentsCurrencyInflightRefresh = new Map<
  string,
  Promise<NowPaymentsCurrencyRefreshOutcome>
>();
const nowPaymentsUnavailableCurrencyCache = new Map<string, number>();

function buildNonSecretCacheTag(apiKey: string): string {
  // FNV-1a 32-bit digest + length so raw API keys are never stored as map keys.
  let hash = 0x811c9dc5;
  for (let i = 0; i < apiKey.length; i++) {
    hash ^= apiKey.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${apiKey.length}:${(hash >>> 0).toString(16)}`;
}

function markNowPaymentsCurrencyUnavailableInCache(
  apiBaseUrl: string,
  apiKey: string,
  payCurrency: string,
  nowMs = Date.now()
): void {
  const cacheKey = `${apiBaseUrl}::${buildNonSecretCacheTag(apiKey)}`;
  const expiresAt = nowMs + NOWPAYMENTS_UNAVAILABLE_NEGATIVE_TTL_MS;
  const targets = new Set<string>();
  const lower = String(payCurrency || "").trim().toLowerCase();
  if (lower) targets.add(lower);
  const alias = resolveNowPaymentsCurrencyFallback(lower);
  if (alias) targets.add(alias);
  const canonical = normalizeNowPaymentsPayCurrency(lower);
  if (canonical) targets.add(canonical);

  const entry = nowPaymentsCurrencyCache.get(cacheKey);
  for (const t of targets) {
    nowPaymentsUnavailableCurrencyCache.set(`${cacheKey}::${t}`, expiresAt);
    if (entry) {
      entry.currencies.delete(t);
    }
  }
}

function isNowPaymentsCurrencyNegativelyCached(
  cacheKey: string,
  currency: string,
  nowMs: number
): boolean {
  const key = `${cacheKey}::${String(currency || "").trim().toLowerCase()}`;
  const exp = nowPaymentsUnavailableCurrencyCache.get(key);
  if (!exp) return false;
  if (exp <= nowMs) {
    nowPaymentsUnavailableCurrencyCache.delete(key);
    return false;
  }
  return true;
}

function clearNegativelyCachedCurrenciesPresentInSet(
  cacheKey: string,
  currencies: Set<string>
): void {
  for (const c of currencies) {
    nowPaymentsUnavailableCurrencyCache.delete(`${cacheKey}::${c}`);
    const canonical = normalizeNowPaymentsPayCurrency(c);
    if (canonical) {
      nowPaymentsUnavailableCurrencyCache.delete(`${cacheKey}::${canonical}`);
    }
  }
}

export function clearNowPaymentsCurrencyCache(): void {
  nowPaymentsCurrencyCache.clear();
  nowPaymentsCurrencyInflightRefresh.clear();
  nowPaymentsUnavailableCurrencyCache.clear();
}

export interface NowPaymentsCurrencyValidationResult {
  resolvedCurrency: string;
  activeCurrencies: string[];
  source: "merchant_coins" | "currencies" | "degraded_fallback";
  globallySupported: boolean;
  cacheHit: boolean;
  staleServed: boolean;
  degraded: boolean;
  coinCount: number;
  diagnostics?: NowPaymentsCurrencyDiagnostics;
}

function isNowPaymentsAuthRejection(status: number, json: Record<string, any>): boolean {
  if (status !== 401 && status !== 403) return false;
  const code = String(json?.code || "").trim().toUpperCase();
  const message = String(json?.message || json?.error || "").trim();
  return (
    code === "INVALID_API_KEY" ||
    code === "UNAUTHORIZED" ||
    /invalid[\s_-]*api[\s_-]*key|unauthorized/i.test(message)
  );
}

async function fetchLiveNowPaymentsCurrencyList(params: {
  apiBaseUrl: string;
  apiKey: string;
  cacheKey: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  nowMs: number;
}): Promise<NowPaymentsCurrencyRefreshOutcome> {
  const diagnostics: NowPaymentsCurrencyDiagnostics = {
    merchantStatus: null,
    merchantBody: null,
    merchantError: null,
    merchantTimedOut: false,
    currenciesStatus: null,
    currenciesBody: null,
    currenciesError: null,
    currenciesTimedOut: false,
    rateLimited: false,
    sawTimeout: false,
    failureCategory: null,
  };

  // 1. Try merchant-specific enabled coins first with bounded timeout
  const merchantCtrl = new AbortController();
  const merchantTimer = setTimeout(() => merchantCtrl.abort(), params.timeoutMs);
  try {
    const mRes = await params.fetchImpl(`${params.apiBaseUrl}/merchant/coins`, {
      method: "GET",
      headers: {
        "x-api-key": params.apiKey,
        Accept: "application/json",
        "User-Agent": "BinaryFundedTrader/1.0",
      },
      redirect: "follow",
      signal: merchantCtrl.signal,
    });
    diagnostics.merchantStatus = mRes.status;
    if (mRes.status === 429) diagnostics.rateLimited = true;
    const mText = await mRes.text().catch(() => "");
    let mJson: Record<string, any> = {};
    try {
      mJson = mText ? (JSON.parse(mText) as Record<string, any>) : {};
    } catch {
      mJson = {};
    }

    const merchantList = Array.isArray(mJson.selectedCurrencies)
      ? mJson.selectedCurrencies
      : Array.isArray(mJson.currencies)
        ? mJson.currencies
        : Array.isArray(mJson)
          ? mJson
          : null;

    if (mRes.ok && merchantList) {
      const set = extractNowPaymentsCurrencySet(merchantList);
      if (set.size > 0) {
        const entry: NowPaymentsCurrencyCacheEntry = {
          fetchedAt: params.nowMs,
          freshUntil: params.nowMs + NOWPAYMENTS_CURRENCY_CACHE_FRESH_TTL_MS,
          staleUntil: params.nowMs + NOWPAYMENTS_CURRENCY_CACHE_STALE_TTL_MS,
          source: "merchant_coins",
          currencies: set,
        };
        nowPaymentsCurrencyCache.set(params.cacheKey, entry);
        clearNegativelyCachedCurrenciesPresentInSet(params.cacheKey, set);
        return { ok: true, entry, diagnostics };
      }
      diagnostics.merchantError = "empty_merchant_coins_list";
    } else if (isNowPaymentsAuthRejection(mRes.status, mJson)) {
      const safeBody = sanitizeNowPaymentsLogText(mText, params.apiKey).slice(0, 200) || "<empty>";
      diagnostics.merchantBody = safeBody;
      diagnostics.failureCategory = "auth_key_error";
      return {
        ok: false,
        authError: {
          status: mRes.status,
          code: mJson?.code,
          message: mJson?.message,
          endpoint: "merchant_coins",
          responseBody: safeBody,
        },
        diagnostics,
      };
    } else {
      diagnostics.merchantBody =
        sanitizeNowPaymentsLogText(mText, params.apiKey).slice(0, 200) || "<empty>";
    }
  } catch (err: any) {
    if (err?.name === "AbortError") {
      diagnostics.merchantTimedOut = true;
      diagnostics.sawTimeout = true;
      diagnostics.merchantError = "timeout";
    } else {
      diagnostics.merchantError = sanitizeNowPaymentsLogText(
        String(err?.message || "network_error"),
        params.apiKey
      ).slice(0, 160);
    }
  } finally {
    clearTimeout(merchantTimer);
  }

  // 2. Fallback to live NOWPayments /v1/currencies (authenticated with x-api-key) with bounded timeout
  const pubCtrl = new AbortController();
  const pubTimer = setTimeout(() => pubCtrl.abort(), params.timeoutMs);
  try {
    const cRes = await params.fetchImpl(`${params.apiBaseUrl}/currencies`, {
      method: "GET",
      headers: {
        "x-api-key": params.apiKey,
        Accept: "application/json",
        "User-Agent": "BinaryFundedTrader/1.0",
      },
      redirect: "follow",
      signal: pubCtrl.signal,
    });
    diagnostics.currenciesStatus = cRes.status;
    if (cRes.status === 429) diagnostics.rateLimited = true;
    const cText = await cRes.text().catch(() => "");
    let cJson: Record<string, any> = {};
    try {
      cJson = cText ? (JSON.parse(cText) as Record<string, any>) : {};
    } catch {
      cJson = {};
    }
    const currenciesList = Array.isArray(cJson.currencies)
      ? cJson.currencies
      : Array.isArray(cJson)
        ? cJson
        : null;
    if (cRes.ok && currenciesList) {
      const set = extractNowPaymentsCurrencySet(currenciesList);
      for (const coin of Array.from(set)) {
        if (isNowPaymentsCurrencyNegativelyCached(params.cacheKey, coin, params.nowMs)) {
          set.delete(coin);
        }
      }
      if (set.size > 0) {
        const entry: NowPaymentsCurrencyCacheEntry = {
          fetchedAt: params.nowMs,
          freshUntil: params.nowMs + NOWPAYMENTS_CURRENCY_CACHE_FRESH_TTL_MS,
          staleUntil: params.nowMs + NOWPAYMENTS_CURRENCY_CACHE_STALE_TTL_MS,
          source: "currencies",
          currencies: set,
        };
        nowPaymentsCurrencyCache.set(params.cacheKey, entry);
        return { ok: true, entry, diagnostics };
      }
      diagnostics.currenciesError = "empty_currencies_list";
    } else if (isNowPaymentsAuthRejection(cRes.status, cJson)) {
      const safeBody = sanitizeNowPaymentsLogText(cText, params.apiKey).slice(0, 200) || "<empty>";
      diagnostics.currenciesBody = safeBody;
      diagnostics.failureCategory = "auth_key_error";
      return {
        ok: false,
        authError: {
          status: cRes.status,
          code: cJson?.code,
          message: cJson?.message,
          endpoint: "currencies",
          responseBody: safeBody,
        },
        diagnostics,
      };
    } else {
      diagnostics.currenciesBody =
        sanitizeNowPaymentsLogText(cText, params.apiKey).slice(0, 200) || "<empty>";
    }
  } catch (err: any) {
    if (err?.name === "AbortError") {
      diagnostics.currenciesTimedOut = true;
      diagnostics.sawTimeout = true;
      diagnostics.currenciesError = "timeout";
    } else {
      diagnostics.currenciesError = sanitizeNowPaymentsLogText(
        String(err?.message || "network_error"),
        params.apiKey
      ).slice(0, 160);
    }
  } finally {
    clearTimeout(pubTimer);
  }

  diagnostics.failureCategory = diagnostics.sawTimeout
    ? "timeout"
    : diagnostics.rateLimited
      ? "upstream_rate_limit"
      : diagnostics.merchantStatus || diagnostics.currenciesStatus
        ? "upstream_status"
        : "upstream_network_error";

  return { ok: false, diagnostics };
}

function triggerCoalescedNowPaymentsCurrencyRefresh(params: {
  apiBaseUrl: string;
  apiKey: string;
  cacheKey: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  nowMs: number;
}): Promise<NowPaymentsCurrencyRefreshOutcome> {
  const existing = nowPaymentsCurrencyInflightRefresh.get(params.cacheKey);
  if (existing) {
    return existing;
  }
  const promise = fetchLiveNowPaymentsCurrencyList(params).finally(() => {
    nowPaymentsCurrencyInflightRefresh.delete(params.cacheKey);
  });
  nowPaymentsCurrencyInflightRefresh.set(params.cacheKey, promise);
  return promise;
}

/**
 * Validates the requested `pay_currency` against live NOWPayments production currencies
 * with a bounded timeout and stale-while-revalidate (SWR) cache:
 * - Fresh cache (< 5m): served immediately.
 * - Stale cache (5m–60m): served immediately while a single coalesced refresh updates in the background.
 * - Cold / expired cache: awaits a single bounded live check; on transient rate limits/5xx/timeouts
 *   (excluding auth errors), preserves any stale last-known-good entry or gracefully degrades for
 *   strictly allowlisted non-negatively-cached networks so transient upstream blips never trigger a
 *   hard 503 across the Deposit modal.
 */
export async function validateNowPaymentsCurrencyActive(params: {
  apiBaseUrl: string;
  apiKey: string;
  payCurrency: string;
  networkLabel: string;
  runtimeEnv?: string;
  currencyAllowlist?: readonly string[] | null;
  ipnCallbackHost?: string | null;
  allowSandbox?: boolean;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
}): Promise<NowPaymentsCurrencyValidationResult> {
  const fetchImpl = params.fetchFn || fetch;
  const timeoutMs = Math.max(
    500,
    Math.min(5000, params.timeoutMs ?? NOWPAYMENTS_CURRENCY_FETCH_TIMEOUT_MS)
  );
  const apiMode: "production" | "sandbox" = params.apiBaseUrl.includes("api-sandbox")
    ? "sandbox"
    : "production";
  const allowlist: readonly string[] =
    Array.isArray(params.currencyAllowlist) && params.currencyAllowlist.length > 0
      ? params.currencyAllowlist
      : PREFERRED_NOWPAYMENTS_DEPOSIT_CURRENCIES;
  const cacheTag = buildNonSecretCacheTag(params.apiKey);
  const cacheKey = `${params.apiBaseUrl}::${cacheTag}`;
  const now = params.nowMs ?? Date.now();
  const cachedEntry = nowPaymentsCurrencyCache.get(cacheKey);
  const requested = params.payCurrency.toLowerCase();

  let entry: NowPaymentsCurrencyCacheEntry | undefined;
  let cacheHit = false;
  let staleServed = false;
  let lastDiagnostics: NowPaymentsCurrencyDiagnostics | undefined;

  if (cachedEntry && now < cachedEntry.freshUntil) {
    entry = cachedEntry;
    cacheHit = true;
  } else if (cachedEntry && now < cachedEntry.staleUntil) {
    // Stale-while-revalidate: serve immediately and coalesce one background refresh
    entry = cachedEntry;
    cacheHit = true;
    staleServed = true;
    void triggerCoalescedNowPaymentsCurrencyRefresh({
      apiBaseUrl: params.apiBaseUrl,
      apiKey: params.apiKey,
      cacheKey,
      fetchImpl,
      timeoutMs,
      nowMs: now,
    })
      .then((outcome) => {
        if (!outcome.ok) {
          console.warn(
            "[NOWPayments] Background SWR currency refresh failed; keeping stale cache",
            JSON.stringify({
              runtimeEnv: params.runtimeEnv || "unknown",
              apiBaseUrl: params.apiBaseUrl,
              apiMode,
              failureCategory: outcome.diagnostics.failureCategory,
              merchantStatus: outcome.diagnostics.merchantStatus,
              currenciesStatus: outcome.diagnostics.currenciesStatus,
              rateLimited: outcome.diagnostics.rateLimited,
              sawTimeout: outcome.diagnostics.sawTimeout,
              merchantError: outcome.diagnostics.merchantError,
              currenciesError: outcome.diagnostics.currenciesError,
            })
          );
        }
      })
      .catch(() => {});
  } else {
    const refresh = await triggerCoalescedNowPaymentsCurrencyRefresh({
      apiBaseUrl: params.apiBaseUrl,
      apiKey: params.apiKey,
      cacheKey,
      fetchImpl,
      timeoutMs,
      nowMs: now,
    });
    lastDiagnostics = refresh.diagnostics;

    if (refresh.ok && refresh.entry) {
      entry = refresh.entry;
      cacheHit = false;
    } else if (refresh.authError) {
      console.error(
        "[NOWPayments] 503 diagnostic: API key rejected during live currency validation",
        JSON.stringify({
          source: "upstream_nowpayments",
          failureCategory: "auth_key_error",
          runtimeEnv: params.runtimeEnv || "unknown",
          apiBaseUrl: params.apiBaseUrl,
          apiMode,
          apiKeyFingerprint: cacheTag,
          endpoint: refresh.authError.endpoint,
          upstreamStatus: refresh.authError.status,
          hasApiKey: true,
          apiKeyLength: params.apiKey.length,
          responseBody: refresh.authError.responseBody,
        })
      );
      const classified = classifyNowPaymentsError({
        httpStatus: refresh.authError.status,
        providerCode: refresh.authError.code,
        providerMessage: refresh.authError.message,
        payCurrency: params.payCurrency,
        networkLabel: params.networkLabel,
      });
      throw new LedgerBusinessError(classified.status, classified.code, classified.message, {
        source: "upstream_nowpayments",
        failureCategory: "auth_key_error",
        upstreamStatus: refresh.authError.status,
        ...(refresh.authError.code
          ? { upstreamCode: sanitizeNowPaymentsLogText(String(refresh.authError.code), params.apiKey).slice(0, 64) }
          : {}),
        ...(refresh.authError.message
          ? { upstreamMessage: sanitizeNowPaymentsLogText(String(refresh.authError.message), params.apiKey).slice(0, 240) }
          : {}),
        payCurrency: params.payCurrency,
        apiMode,
      });
    } else if (cachedEntry) {
      // Transient upstream failure after stale window: preserve last-known-good verified set
      entry = cachedEntry;
      cacheHit = true;
      staleServed = true;
      console.warn(
        "[NOWPayments] Serving last-known-good currency cache after transient upstream error",
        JSON.stringify({
          runtimeEnv: params.runtimeEnv || "unknown",
          apiBaseUrl: params.apiBaseUrl,
          apiMode,
          failureCategory: refresh.diagnostics.failureCategory,
          merchantStatus: refresh.diagnostics.merchantStatus,
          currenciesStatus: refresh.diagnostics.currenciesStatus,
          rateLimited: refresh.diagnostics.rateLimited,
          sawTimeout: refresh.diagnostics.sawTimeout,
          merchantError: refresh.diagnostics.merchantError,
          currenciesError: refresh.diagnostics.currenciesError,
        })
      );
    }
  }

  if (!entry) {
    // Cold cache + transient upstream error (rate limit, 5xx, timeout, or network error).
    // Log the exact secret-free diagnostic reason, block any negatively-cached or non-allowlisted
    // network cleanly with 422, and degrade gracefully for allowlisted networks instead of hard-503ing
    // the entire Deposit modal.
    console.warn(
      "[NOWPayments] Currency verification degraded on cold cache after transient upstream error",
      JSON.stringify({
        runtimeEnv: params.runtimeEnv || "unknown",
        apiBaseUrl: params.apiBaseUrl,
        apiMode,
        apiKeyFingerprint: cacheTag,
        requestedCurrency: requested,
        hasApiKey: true,
        apiKeyLength: params.apiKey.length,
        ...(lastDiagnostics || {}),
      })
    );

    const activeAllowlisted = allowlist.filter(
      (c) => !isNowPaymentsCurrencyNegativelyCached(cacheKey, c, now)
    );
    const canonicalRequested = normalizeNowPaymentsPayCurrency(requested);
    const isAllowlisted = allowlist.includes(canonicalRequested);
    const isBlockedByNegativeCache =
      isNowPaymentsCurrencyNegativelyCached(cacheKey, requested, now) ||
      isNowPaymentsCurrencyNegativelyCached(cacheKey, canonicalRequested, now);

    if (!isAllowlisted || isBlockedByNegativeCache) {
      const suggestedAlternatives = buildNowPaymentsAlternativeCurrencies(
        canonicalRequested,
        activeAllowlisted,
        allowlist
      );
      const altLabels = suggestedAlternatives.map((c) => formatCryptoNetworkLabel(c)).join(", ");
      const localReason = isBlockedByNegativeCache
        ? "recently_unavailable_cached"
        : "unsupported_currency";
      console.error(
        "[NOWPayments] 422 diagnostic",
        JSON.stringify({
          source: "local_validation",
          upstreamStatus: null,
          upstreamCode: null,
          upstreamMessage: null,
          reason: localReason,
          runtimeEnv: params.runtimeEnv || "unknown",
          apiBaseUrl: params.apiBaseUrl,
          apiMode,
          allowSandbox: Boolean(params.allowSandbox),
          apiKeyFingerprint: cacheTag,
          ipnCallbackHost: params.ipnCallbackHost || null,
          currencyAllowlist: allowlist,
          currencySource: "degraded_fallback",
          requestedCurrency: canonicalRequested,
          suggestedAlternatives,
        })
      );
      throw new LedgerBusinessError(
        422,
        "CURRENCY_UNAVAILABLE",
        `${params.networkLabel} (${canonicalRequested}) is currently unavailable.${
          altLabels ? ` Please use an active network such as ${altLabels}.` : ""
        }`,
        {
          source: "local_validation",
          upstreamStatus: null,
          upstreamCode: null,
          upstreamMessage: null,
          payCurrency: canonicalRequested,
          networkLabel: params.networkLabel,
          upstreamReason: localReason,
          currencySource: "degraded_fallback",
          cacheHit: false,
          staleServed: false,
          apiMode,
          supportedCurrencies: activeAllowlisted,
          suggestedAlternatives,
        }
      );
    }

    return {
      resolvedCurrency: canonicalRequested,
      activeCurrencies: [...activeAllowlisted],
      source: "degraded_fallback",
      globallySupported: false,
      cacheHit: false,
      staleServed: false,
      degraded: true,
      coinCount: activeAllowlisted.length,
      diagnostics: lastDiagnostics,
    };
  }

  if (entry.currencies.has(requested)) {
    return {
      resolvedCurrency: requested,
      activeCurrencies: Array.from(entry.currencies),
      source: entry.source,
      globallySupported: true,
      cacheHit,
      staleServed,
      degraded: false,
      coinCount: entry.currencies.size,
      diagnostics: lastDiagnostics,
    };
  }

  const fallback = resolveNowPaymentsCurrencyFallback(requested);
  if (fallback && entry.currencies.has(fallback)) {
    return {
      resolvedCurrency: fallback,
      activeCurrencies: Array.from(entry.currencies),
      source: entry.source,
      globallySupported: true,
      cacheHit,
      staleServed,
      degraded: false,
      coinCount: entry.currencies.size,
      diagnostics: lastDiagnostics,
    };
  }

  const supportedPreferred = getPreferredActiveCurrenciesFromSet(entry.currencies, allowlist);
  const suggestedAlternatives = buildNowPaymentsAlternativeCurrencies(
    requested,
    supportedPreferred,
    allowlist
  );
  const altLabels = suggestedAlternatives.map((c) => formatCryptoNetworkLabel(c)).join(", ");
  const reason =
    entry.source === "merchant_coins"
      ? `${params.networkLabel} (${requested}) is not enabled in the NOWPayments merchant dashboard.`
      : `${params.networkLabel} (${requested}) is not supported by NOWPayments.`;

  console.error(
    "[NOWPayments] Currency pre-flight rejected request",
    JSON.stringify({
      source: "local_validation",
      upstreamStatus: null,
      upstreamCode: null,
      upstreamMessage: null,
      runtimeEnv: params.runtimeEnv || "unknown",
      apiBaseUrl: params.apiBaseUrl,
      apiMode,
      allowSandbox: Boolean(params.allowSandbox),
      apiKeyFingerprint: cacheTag,
      ipnCallbackHost: params.ipnCallbackHost || null,
      currencyAllowlist: allowlist,
      currencySource: entry.source,
      cacheHit,
      staleServed,
      coinCount: entry.currencies.size,
      requestedCurrency: requested,
      hasApiKey: true,
      apiKeyLength: params.apiKey.length,
      activePreferredCurrencies: supportedPreferred,
      suggestedAlternatives,
    })
  );

  throw new LedgerBusinessError(
    422,
    "CURRENCY_UNAVAILABLE",
    `${reason}${altLabels ? ` Please use an active network such as ${altLabels}.` : ""}`,
    {
      source: "local_validation",
      upstreamStatus: null,
      upstreamCode: null,
      upstreamMessage: null,
      payCurrency: requested,
      networkLabel: params.networkLabel,
      upstreamReason: entry.source === "merchant_coins" ? "not_in_merchant_coins" : "not_in_currencies",
      currencySource: entry.source,
      cacheHit,
      staleServed,
      apiMode,
      supportedCurrencies: supportedPreferred,
      suggestedAlternatives,
    }
  );
}

export async function createNowPaymentsInvoiceAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: Record<string, any>;
    amountUsd: number;
    payCurrency?: string;
    accountType?: string;
    accountId?: string | null;
    packageName?: string | null;
    bonusCode?: string | null;
    ipnCallbackUrl?: string | null;
    apiKey?: string | null;
    apiBaseUrl?: string;
    allowSandbox?: boolean;
    runtimeEnv?: string;
    rawApiBaseUrlCustom?: boolean;
    currencyAllowlist?: readonly string[] | null;
    ipnCallbackSource?: string | null;
  }
) {
  const amount = roundMoney2(Number(params.amountUsd));
  if (!Number.isFinite(amount) || amount < 1) {
    throw new LedgerBusinessError(400, "INVALID_AMOUNT", "Deposit amount must be at least $1.00 USD.");
  }

  const rawPayCurrency = String(params.payCurrency || "usdttrc20").trim();
  let payCurrency = normalizeNowPaymentsPayCurrency(rawPayCurrency);
  const networkLabel = formatCryptoNetworkLabel(payCurrency);
  const orderId = `BFT-NP-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const cleanBonus = params.bonusCode ? String(params.bonusCode).trim().toUpperCase() : null;
  const accountType = params.accountType === "challenge" || params.accountType === "live_funded"
    ? "live_funded"
    : "self_capital";
  const pkgName = String(
    params.packageName || `Self-Capital Deposit via ${networkLabel} ($${amount.toFixed(2)} USD)`
  )
    .trim()
    .slice(0, 200);

  const apiKey = normalizeNowPaymentsApiKey(params.apiKey);
  const baseUrl = resolveNowPaymentsApiBaseUrl(params.apiBaseUrl, {
    allowSandbox: params.allowSandbox,
  });
  const apiMode: "production" | "sandbox" = baseUrl.includes("api-sandbox") ? "sandbox" : "production";
  const allowlist =
    Array.isArray(params.currencyAllowlist) && params.currencyAllowlist.length > 0
      ? params.currencyAllowlist
      : PREFERRED_NOWPAYMENTS_DEPOSIT_CURRENCIES;

  if (!apiKey) {
    console.error(
      "[NOWPayments] 503 diagnostic: missing NOWPAYMENTS_API_KEY configuration",
      JSON.stringify({
        source: "local_validation",
        failureCategory: "missing_config",
        runtimeEnv: params.runtimeEnv || "unknown",
        apiBaseUrl: baseUrl,
        apiMode,
        allowSandbox: Boolean(params.allowSandbox),
        currencyAllowlist: allowlist,
        payCurrency,
        hasApiKey: false,
      })
    );
    throw new LedgerBusinessError(
      503,
      "MISSING_NOWPAYMENTS_KEY",
      "NOWPayments gateway is not configured on the server. Please verify NOWPAYMENTS_API_KEY and try again.",
      {
        source: "local_validation",
        failureCategory: "missing_config",
        apiMode,
        payCurrency,
      }
    );
  }

  const apiKeyFormatValid = /^[A-Za-z0-9]{4,}-[A-Za-z0-9]{4,}-[A-Za-z0-9]{4,}-[A-Za-z0-9]{4,}$/.test(apiKey);
  const apiKeyFingerprint = buildNonSecretCacheTag(apiKey);
  const ipn = parseSafeIpnCallbackUrl(params.ipnCallbackUrl);

  // Validate requested currency against live NOWPayments production currencies with bounded timeout + SWR cache
  const validation = await validateNowPaymentsCurrencyActive({
    apiBaseUrl: baseUrl,
    apiKey,
    payCurrency,
    networkLabel,
    runtimeEnv: params.runtimeEnv,
    currencyAllowlist: allowlist,
    ipnCallbackHost: ipn.host,
    allowSandbox: params.allowSandbox,
  });
  payCurrency = validation.resolvedCurrency;
  const currencyGloballySupported: boolean = validation.globallySupported;
  const currencySource: "merchant_coins" | "currencies" | "degraded_fallback" = validation.source;
  const currencyCacheHit: boolean = validation.cacheHit;
  const currencyStaleServed: boolean = validation.staleServed;
  const merchantCoinCount: number = validation.coinCount;
  const activeCurrencySet = extractNowPaymentsCurrencySet(validation.activeCurrencies);
  const activeSupportedCurrencies: string[] = getPreferredActiveCurrenciesFromSet(
    activeCurrencySet,
    allowlist
  );

  const outgoingUrl = `${baseUrl}/payment`;
  const primaryPayCurrencySent = payCurrency;
  let livePayment: Record<string, any> | null = null;
  let lastHttpStatus = 0;
  let lastProviderMessage = "";
  let lastProviderCode = "";
  let lastWasTimeout = false;
  let lastWasNetworkError = false;
  let triedAliasFallback = false;
  let primaryAttemptFailure: {
    httpStatus: number;
    providerMessage: string;
    providerCode: string;
    payCurrency: string;
  } | null = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const requestPayload = {
        price_amount: amount,
        price_currency: "usd",
        pay_currency: payCurrency,
        order_id: orderId,
        order_description: pkgName,
        ...(ipn.url ? { ipn_callback_url: ipn.url } : {}),
      };
      const res = await fetch(outgoingUrl, {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": "BinaryFundedTrader/1.0",
        },
        body: JSON.stringify(requestPayload),
        redirect: "follow",
        signal: controller.signal,
      });
      const rawText = await res.text().catch(() => "");
      let parsed: Record<string, any> = {};
      try {
        parsed = rawText ? (JSON.parse(rawText) as Record<string, any>) : {};
      } catch {
        parsed = {};
      }
      if (res.ok && parsed && parsed.payment_id && parsed.pay_address) {
        livePayment = parsed;
        lastWasTimeout = false;
        lastWasNetworkError = false;
        break;
      }

      const sanitizedBody = sanitizeNowPaymentsLogText(rawText, apiKey);
      const parsedMessage = String(parsed?.message || parsed?.error || "").trim();
      const parsedCode = String(parsed?.code || "").trim();
      const effectiveProviderMessage =
        parsedMessage || extractSafeNowPaymentsUpstreamSnippet(rawText, apiKey);
      const isPlainGenericRouteNotFound =
        res.status === 404 &&
        !parsedCode &&
        /^(?:not[\s_-]*found|404[\s_-]*not[\s_-]*found|cannot\s+post\b.*|page\s+not\s+found|error\s*404\b.*)$/i.test(
          effectiveProviderMessage
        );
      const isCurrencyOrNotFound =
        !isPlainGenericRouteNotFound &&
        (res.status === 404 ||
          /currency|coin|not[\s_-]*found|unsupported|unavailable|can\s*not create payment for|cannot create payment for/i.test(
            `${effectiveProviderMessage} ${parsedCode} ${sanitizedBody}`
          ));
      const fallbackCurrency = !triedAliasFallback
        ? resolveNowPaymentsCurrencyFallback(payCurrency)
        : null;

      console.error(
        "[NOWPayments] Deposit address request failed",
        JSON.stringify({
          source: "upstream_nowpayments",
          runtimeEnv: params.runtimeEnv || "unknown",
          apiBaseUrl: baseUrl,
          apiMode,
          allowSandbox: Boolean(params.allowSandbox),
          rawApiBaseUrlCustom: Boolean(params.rawApiBaseUrlCustom),
          url: outgoingUrl,
          method: "POST",
          status: res.status,
          upstreamStatus: res.status,
          rawPayCurrency,
          pay_currency: payCurrency,
          networkLabel,
          amountUsd: amount,
          attempt,
          hasApiKey: true,
          apiKeyLength: apiKey.length,
          apiKeyFormatValid,
          apiKeyFingerprint,
          ipnCallbackHost: ipn.host,
          ipnCallbackSource: params.ipnCallbackSource || (ipn.url ? "explicit" : "none"),
          currencyAllowlist: allowlist,
          currencySource,
          cacheHit: currencyCacheHit,
          staleServed: currencyStaleServed,
          merchantCoinCount,
          currencyGloballySupported,
          upstreamCode: parsedCode ? sanitizeNowPaymentsLogText(parsedCode, apiKey) : null,
          upstreamMessage: effectiveProviderMessage
            ? sanitizeNowPaymentsLogText(effectiveProviderMessage, apiKey)
            : null,
          responseBody: sanitizedBody || "<empty>",
          ...(res.status === 404 || res.status === 422
            ? {
                hint: "Verify live Worker NOWPAYMENTS_API_KEY matches production mode, NOWPAYMENTS_ALLOW_SANDBOX is unset, APP_URL is public HTTPS, and pay_currency is enabled in NOWPayments dashboard.",
              }
            : {}),
        })
      );

      if (isCurrencyOrNotFound && fallbackCurrency) {
        if (!primaryAttemptFailure) {
          primaryAttemptFailure = {
            httpStatus: res.status,
            providerMessage: effectiveProviderMessage,
            providerCode: parsedCode,
            payCurrency,
          };
        }
        console.warn(
          "[NOWPayments] Retrying Polygon USDT alias after non-OK response",
          JSON.stringify({
            url: outgoingUrl,
            from: payCurrency,
            to: fallbackCurrency,
            status: res.status,
          })
        );
        triedAliasFallback = true;
        payCurrency = fallbackCurrency;
        continue;
      }

      if (triedAliasFallback && primaryAttemptFailure) {
        // Alias fallback (e.g. usdtpolygon) also failed: preserve the real primary attempt error
        lastHttpStatus = primaryAttemptFailure.httpStatus;
        lastProviderMessage = primaryAttemptFailure.providerMessage || effectiveProviderMessage;
        lastProviderCode = primaryAttemptFailure.providerCode || parsedCode;
        payCurrency = primaryAttemptFailure.payCurrency;
      } else {
        lastHttpStatus = res.status;
        lastProviderMessage = effectiveProviderMessage;
        lastProviderCode = parsedCode;
      }
      lastWasTimeout = false;
      lastWasNetworkError = false;

      // Never retry on 429 rate limit or 4xx client errors; at most 1 retry on transient 5xx/408
      const isRetryableHttp =
        (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 408) &&
        !validation.degraded;
      if (!isRetryableHttp || attempt >= 2) {
        break;
      }
    } catch (err: any) {
      lastHttpStatus = 0;
      lastProviderCode = "";
      lastWasTimeout = err?.name === "AbortError";
      lastWasNetworkError = !lastWasTimeout;
      lastProviderMessage = lastWasTimeout
        ? "NOWPayments request timed out."
        : String(err?.message || "Network error contacting NOWPayments.");
      console.error(
        "[NOWPayments] Network error creating deposit invoice",
        JSON.stringify({
          source: "upstream_nowpayments",
          runtimeEnv: params.runtimeEnv || "unknown",
          apiMode,
          apiKeyFingerprint,
          url: outgoingUrl,
          method: "POST",
          rawPayCurrency,
          pay_currency: payCurrency,
          attempt,
          hasApiKey: true,
          isTimeout: lastWasTimeout,
          error: sanitizeNowPaymentsLogText(lastProviderMessage, apiKey),
        })
      );
      if (attempt >= 2 || validation.degraded) {
        break;
      }
    } finally {
      clearTimeout(timeout);
    }
    await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
  }

  const paymentId = livePayment?.payment_id ? String(livePayment.payment_id).trim() : "";
  const payAddress = livePayment?.pay_address ? String(livePayment.pay_address).trim() : "";
  if (!livePayment || !paymentId || !payAddress || /^PENDING-/i.test(paymentId)) {
      const sanitizedUpstreamMessage = lastProviderMessage
        ? sanitizeNowPaymentsLogText(lastProviderMessage, apiKey).slice(0, 240)
        : undefined;
      const sanitizedUpstreamCode = lastProviderCode
        ? sanitizeNowPaymentsLogText(lastProviderCode, apiKey).slice(0, 64)
        : undefined;
      const failedCanonical = normalizeNowPaymentsPayCurrency(payCurrency);
      const preliminary = classifyNowPaymentsError({
        httpStatus: lastHttpStatus,
        providerMessage: sanitizedUpstreamMessage,
        providerCode: sanitizedUpstreamCode,
        payCurrency,
        networkLabel,
        isTimeout: lastWasTimeout,
        isNetworkError: lastWasNetworkError,
        currencyGloballySupported,
        supportedCurrencies: activeSupportedCurrencies,
      });
      const isCurrencyUnavailable = preliminary.code === "CURRENCY_UNAVAILABLE";
      const remainingSupportedCurrencies = isCurrencyUnavailable
        ? activeSupportedCurrencies.filter((c) => c !== failedCanonical)
        : activeSupportedCurrencies;
      if (isCurrencyUnavailable) {
        markNowPaymentsCurrencyUnavailableInCache(baseUrl, apiKey, payCurrency);
      }
      const classified = isCurrencyUnavailable
        ? classifyNowPaymentsError({
            httpStatus: lastHttpStatus,
            providerMessage: sanitizedUpstreamMessage,
            providerCode: sanitizedUpstreamCode,
            payCurrency,
            networkLabel,
            isTimeout: lastWasTimeout,
            isNetworkError: lastWasNetworkError,
            currencyGloballySupported,
            supportedCurrencies: remainingSupportedCurrencies,
          })
        : preliminary;
      const suggestedAlternatives = isCurrencyUnavailable
        ? buildNowPaymentsAlternativeCurrencies(payCurrency, remainingSupportedCurrencies, allowlist)
        : undefined;
      const failureCategory: NowPayments503FailureCategory | undefined =
        classified.code === "NOWPAYMENTS_AUTH_ERROR"
          ? "auth_key_error"
          : classified.code === "NOWPAYMENTS_TIMEOUT"
            ? "timeout"
            : classified.code === "NOWPAYMENTS_RATE_LIMITED"
              ? "upstream_rate_limit"
              : classified.code === "NOWPAYMENTS_UNAVAILABLE"
                ? "upstream_network_error"
                : classified.status >= 500
                  ? "upstream_status"
                  : undefined;

      if (classified.status === 422) {
        console.error(
          "[NOWPayments] 422 diagnostic",
          JSON.stringify({
            source: "upstream_nowpayments",
            code: classified.code,
            httpStatus: classified.status,
            upstreamStatus: lastHttpStatus || null,
            upstreamCode: sanitizedUpstreamCode || null,
            upstreamMessage: sanitizedUpstreamMessage || null,
            runtimeEnv: params.runtimeEnv || "unknown",
            apiMode,
            allowSandbox: Boolean(params.allowSandbox),
            apiBaseUrl: baseUrl,
            apiKeyFingerprint,
            ipnCallbackHost: ipn.host,
            currencyAllowlist: allowlist,
            payCurrency: failedCanonical,
            upstreamPayCurrencySent: primaryPayCurrencySent,
            currencySource,
            cacheHit: currencyCacheHit,
            staleServed: currencyStaleServed,
          })
        );
      } else if (classified.status >= 500) {
        console.error(
          "[NOWPayments] 503/504 diagnostic: payment creation failed",
          JSON.stringify({
            source: "upstream_nowpayments",
            failureCategory,
            code: classified.code,
            httpStatus: classified.status,
            upstreamStatus: lastHttpStatus || null,
            upstreamCode: sanitizedUpstreamCode || null,
            upstreamMessage: sanitizedUpstreamMessage || null,
            runtimeEnv: params.runtimeEnv || "unknown",
            apiMode,
            apiKeyFingerprint,
            payCurrency: failedCanonical,
            upstreamPayCurrencySent: primaryPayCurrencySent,
            currencySource,
            cacheHit: currencyCacheHit,
            staleServed: currencyStaleServed,
            metadataDiagnostics: validation.diagnostics || null,
          })
        );
      }

      throw new LedgerBusinessError(classified.status, classified.code, classified.message, {
        source: "upstream_nowpayments",
        ...(failureCategory ? { failureCategory } : {}),
        upstreamStatus: lastHttpStatus > 0 ? lastHttpStatus : null,
        ...(isCurrencyUnavailable ? { upstreamReason: "provider_currency_unavailable" } : {}),
        upstreamCode: sanitizedUpstreamCode || null,
        upstreamMessage: sanitizedUpstreamMessage || null,
        payCurrency: failedCanonical,
        upstreamPayCurrencySent: primaryPayCurrencySent,
        networkLabel,
        currencySource,
        cacheHit: currencyCacheHit,
        staleServed: currencyStaleServed,
        apiMode,
        ipnCallbackHost: ipn.host,
        currencyGloballySupported,
        supportedCurrencies: remainingSupportedCurrencies,
        ...(suggestedAlternatives ? { suggestedAlternatives } : {}),
      });
  }

  const payAmountRaw = Number(livePayment.pay_amount);
  const payAmount = Number.isFinite(payAmountRaw) && payAmountRaw > 0 ? payAmountRaw : amount;
  const statusNorm = normalizeNowPaymentsStatus(livePayment.payment_status || "waiting");

  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const selfAccount = await ensureCanonicalSelfCapitalAccount(q, {
      canonicalUserId,
      legacyUserId: String(params.userProfile.id),
      profileSelfBalance: Number(params.userProfile.self_balance ?? 0),
    });

    const walletRows = await q(
      `INSERT INTO wallet_transactions (
        user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
        account_type, package_name, wallet_address, legacy_user_id, created_at, updated_at
      ) VALUES (
        $1::uuid, $2::uuid, 'deposit', $3, $4, $5, $6, $7,
        $8, $9, $10, $11, NOW(), NOW()
      ) RETURNING *`,
      [
        canonicalUserId,
        selfAccount.id,
        networkLabel,
        `NOWPAYMENTS:${paymentId}`,
        amount,
        statusNorm.walletTxStatus,
        `${pkgName} | Order: ${orderId}${cleanBonus ? ` | Bonus: ${cleanBonus}` : ""}`,
        accountType,
        pkgName,
        payAddress,
        String(params.userProfile.id),
      ]
    );
    const walletTx = walletRows[0];

    await q(
      `INSERT INTO deposits (
        id, user_id, account_type, account_id, amount, currency,
        network_or_method, tx_hash, provider, provider_payment_id, order_id,
        price_amount, pay_amount, pay_currency, pay_address, provider_status,
        status, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, 'USDT',
        $6, $7, 'nowpayments', $8, $9,
        $5, $10, $11, $12, $13,
        $14, NOW(), NOW()
      )
      ON CONFLICT (id) DO NOTHING`,
      [
        String(walletTx.id),
        String(params.userProfile.id),
        accountType === "live_funded" ? "funded" : "self_funded",
        String(selfAccount.legacy_account_id || selfAccount.id),
        amount,
        `NOWPAYMENTS:${networkLabel}`,
        `NOWPAYMENTS:${paymentId}`,
        paymentId,
        orderId,
        payAmount,
        payCurrency,
        payAddress,
        statusNorm.providerStatus,
        statusNorm.normalizedStatus,
      ]
    ).catch(async () =>
      q(
        `INSERT INTO deposits (
          id, user_id, account_type, account_id, amount, currency,
          network_or_method, tx_hash, status, created_at
        ) VALUES ($1, $2, $3, $4, $5, 'USDT', $6, $7, $8, NOW())
        ON CONFLICT (id) DO NOTHING`,
        [
          String(walletTx.id),
          String(params.userProfile.id),
          accountType === "live_funded" ? "funded" : "self_funded",
          String(selfAccount.legacy_account_id || selfAccount.id),
          amount,
          `NOWPAYMENTS:${networkLabel}`,
          `NOWPAYMENTS:${paymentId}`,
          statusNorm.normalizedStatus,
        ]
      ).catch((err) => {
        console.warn("[NOWPayments] public.deposits mirror insert warning:", err?.message || err);
      })
    );

    const invRows = await q(
      `INSERT INTO nowpayments_invoices (
        order_id, payment_id, provider_payment_id, provider, user_id, legacy_user_id, account_id, wallet_tx_id,
        price_amount, price_currency, pay_currency, pay_amount, pay_address,
        payment_status, provider_status, status, bonus_code, account_type, package_name, is_live_invoice,
        created_at, updated_at
      ) VALUES (
        $1, $2, $2, 'nowpayments', $3::uuid, $4, $5::uuid, $6::uuid,
        $7, 'USD', $8, $9, $10,
        $11, $12, $13, $14, $15, $16, TRUE,
        NOW(), NOW()
      ) RETURNING *`,
      [
        orderId,
        paymentId,
        canonicalUserId,
        String(params.userProfile.id),
        selfAccount.id,
        walletTx.id,
        amount,
        payCurrency,
        payAmount,
        payAddress,
        statusNorm.gatewayStatus,
        statusNorm.providerStatus,
        statusNorm.normalizedStatus,
        cleanBonus,
        accountType,
        pkgName,
      ]
    ).catch(async () =>
      q(
        `INSERT INTO nowpayments_invoices (
          order_id, payment_id, provider_payment_id, user_id, legacy_user_id, account_id, wallet_tx_id,
          price_amount, price_currency, pay_currency, pay_amount, pay_address,
          payment_status, provider_status, status, bonus_code, account_type, package_name, is_live_invoice,
          created_at, updated_at
        ) VALUES (
          $1, $2, $2, $3::uuid, $4, $5::uuid, $6::uuid,
          $7, 'USD', $8, $9, $10,
          $11, $12, $13, $14, $15, $16, TRUE,
          NOW(), NOW()
        ) RETURNING *`,
        [
          orderId,
          paymentId,
          canonicalUserId,
          String(params.userProfile.id),
          selfAccount.id,
          walletTx.id,
          amount,
          payCurrency,
          payAmount,
          payAddress,
          statusNorm.gatewayStatus,
          statusNorm.providerStatus,
          statusNorm.normalizedStatus,
          cleanBonus,
          accountType,
          pkgName,
        ]
      ).catch(async () =>
        q(
          `INSERT INTO nowpayments_invoices (
            order_id, payment_id, user_id, legacy_user_id, account_id, wallet_tx_id,
            price_amount, price_currency, pay_currency, pay_amount, pay_address,
            payment_status, bonus_code, account_type, package_name, is_live_invoice,
            created_at, updated_at
          ) VALUES (
            $1, $2, $3::uuid, $4, $5::uuid, $6::uuid,
            $7, 'USD', $8, $9, $10,
            $11, $12, $13, $14, TRUE,
            NOW(), NOW()
          ) RETURNING *`,
          [
            orderId,
            paymentId,
            canonicalUserId,
            String(params.userProfile.id),
            selfAccount.id,
            walletTx.id,
            amount,
            payCurrency,
            payAmount,
            payAddress,
            statusNorm.gatewayStatus,
            cleanBonus,
            accountType,
            pkgName,
          ]
        )
      )
    );

    const inv = invRows[0];
    const createdAtIso = inv?.created_at
      ? new Date(inv.created_at).toISOString()
      : new Date().toISOString();
    const depositRecord = {
      id: String(walletTx.id),
      wallet_tx_id: String(walletTx.id),
      user_id: String(params.userProfile.id),
      canonical_user_id: canonicalUserId,
      account_id: String(selfAccount.id),
      account_type: accountType,
      account_label: accountType === "live_funded" ? "Funded Account" : "Self Capital",
      tx_type: "deposit",
      provider: "nowpayments",
      payment_id: paymentId,
      provider_payment_id: paymentId,
      order_id: orderId,
      amount,
      price_amount: amount,
      pay_amount: payAmount,
      pay_currency: payCurrency,
      currency: "USDT",
      network: networkLabel,
      payment_method: networkLabel,
      tx_hash: `NOWPAYMENTS:${paymentId}`,
      wallet_address: payAddress,
      package_name: pkgName,
      notes: `${pkgName} | Order: ${orderId}`,
      status: statusNorm.normalizedStatus,
      provider_status: statusNorm.providerStatus,
      db_status: statusNorm.gatewayStatus,
      created_at: createdAtIso,
      created_at_iso: createdAtIso,
      createdAt: new Date(createdAtIso).getTime(),
    };

    return {
      ok: true,
      isLiveInvoice: true,
      invoice: inv,
      walletTransaction: walletTx,
      deposit: depositRecord,
      payment: {
        payment_id: paymentId,
        provider_payment_id: paymentId,
        provider: "nowpayments",
        order_id: orderId,
        account_type: accountType,
        payment_status: statusNorm.gatewayStatus,
        provider_status: statusNorm.providerStatus,
        status: statusNorm.normalizedStatus,
        price_amount: amount,
        price_currency: "usd",
        pay_currency: payCurrency,
        network: networkLabel,
        pay_amount: payAmount,
        pay_address: payAddress,
        actually_paid: Number(livePayment.actually_paid ?? 0),
        invoice_url: livePayment.invoice_url || null,
        is_live_invoice: true,
        bonus_code: cleanBonus,
        wallet_tx_id: String(walletTx.id),
        created_at: createdAtIso,
      },
      configured: true,
    };
  });
}

export async function processNowPaymentsWebhookOrStatusAtomic(
  runTx: SqlTransactionRunner,
  params: {
    payload: Record<string, any>;
    signatureHeader?: string | null;
    ipnSecret?: string | null;
    requireValidSignature?: boolean;
  }
) {
  const ipnSecret = String(params.ipnSecret || "").trim();
  const sigHeader = String(params.signatureHeader || "").trim();
  if (params.requireValidSignature) {
    if (!ipnSecret) {
      console.error("[NOWPayments IPN] Missing NOWPAYMENTS_IPN_SECRET / NOWPAYMENTS_IPN_SECRET_KEY");
      throw new LedgerBusinessError(
        503,
        "NOWPAYMENTS_IPN_SECRET_MISSING",
        "NOWPayments IPN secret is not configured on the server."
      );
    }
    if (!sigHeader) {
      console.error("[NOWPayments IPN] Missing x-nowpayments-sig header");
      throw new LedgerBusinessError(401, "MISSING_IPN_SIGNATURE", "Missing x-nowpayments-sig header.");
    }
    const valid = await verifyNowPaymentsHmacSha512(params.payload, sigHeader, ipnSecret);
    if (!valid) {
      console.error("[NOWPayments IPN] Signature mismatch", {
        payment_id: params.payload?.payment_id || null,
        order_id: params.payload?.order_id || null,
      });
      throw new LedgerBusinessError(401, "INVALID_IPN_SIGNATURE", "Invalid NOWPayments HMAC-SHA512 signature.");
    }
  }

  const paymentId = String(params.payload.payment_id || params.payload.provider_payment_id || "").trim();
  const orderId = String(params.payload.order_id || "").trim();
  const statusNorm = normalizeNowPaymentsStatus(params.payload.payment_status);

  if (!paymentId && !orderId) {
    throw new LedgerBusinessError(400, "MISSING_PAYMENT_REF", "payment_id or order_id is required.");
  }

  return runTx(async (q) => {
    const invRows = await q(
      `SELECT * FROM nowpayments_invoices
       WHERE ($1 <> '' AND (payment_id = $1 OR provider_payment_id = $1))
          OR ($2 <> '' AND order_id = $2)
       LIMIT 1 FOR UPDATE`,
      [paymentId, orderId]
    ).catch(async () =>
      q(
        `SELECT * FROM nowpayments_invoices
         WHERE ($1 <> '' AND payment_id = $1) OR ($2 <> '' AND order_id = $2)
         LIMIT 1 FOR UPDATE`,
        [paymentId, orderId]
      )
    );
    const inv = invRows[0];
    if (!inv) {
      console.warn("[NOWPayments IPN] Invoice not found", { paymentId, orderId });
      return {
        ok: true,
        found: false,
        status: statusNorm.normalizedStatus,
        providerStatus: statusNorm.providerStatus,
      };
    }

    const currentStatusNorm = normalizeNowPaymentsStatus(inv.status || inv.payment_status);
    // Guard terminal states: never downgrade success -> pending/failed, and never promote failed -> success
    const nextNormalizedStatus =
      currentStatusNorm.isFinished
        ? "success"
        : currentStatusNorm.isFailed
        ? "failed"
        : statusNorm.normalizedStatus;
    const nextGatewayStatus =
      currentStatusNorm.isFinished
        ? "finished"
        : currentStatusNorm.isFailed
        ? currentStatusNorm.gatewayStatus
        : statusNorm.gatewayStatus;
    const nextProviderStatus =
      currentStatusNorm.isFinished
        ? "finished"
        : statusNorm.providerStatus;

    let invoiceTransitionedToSuccess = false;
    if (statusNorm.isFinished && !currentStatusNorm.isFinished && !currentStatusNorm.isFailed) {
      const transitionedInvRows = await q(
        `UPDATE nowpayments_invoices
         SET payment_status = $1,
             provider_status = $2,
             status = 'success',
             provider_payment_id = COALESCE(NULLIF($3, ''), provider_payment_id, payment_id),
             last_ipn_payload = $4::jsonb,
             credited_at = COALESCE(credited_at, NOW()),
             updated_at = NOW()
         WHERE id = $5::uuid
           AND LOWER(COALESCE(status, 'pending')) <> 'success'
           AND LOWER(COALESCE(payment_status, 'waiting')) <> 'finished'
         RETURNING *`,
        [
          nextGatewayStatus,
          nextProviderStatus,
          paymentId,
          JSON.stringify(params.payload),
          inv.id,
        ]
      ).catch(async () =>
        q(
          `UPDATE nowpayments_invoices
           SET payment_status = $1,
               last_ipn_payload = $2::jsonb,
               updated_at = NOW()
           WHERE id = $3::uuid
             AND LOWER(COALESCE(payment_status, 'waiting')) <> 'finished'
           RETURNING *`,
          [nextGatewayStatus, JSON.stringify(params.payload), inv.id]
        )
      );
      invoiceTransitionedToSuccess = Boolean(transitionedInvRows[0]);
    } else {
      await q(
        `UPDATE nowpayments_invoices
         SET payment_status = $1,
             provider_status = $2,
             status = $3,
             provider_payment_id = COALESCE(NULLIF($4, ''), provider_payment_id, payment_id),
             last_ipn_payload = $5::jsonb,
             credited_at = CASE WHEN $3 = 'success' THEN COALESCE(credited_at, NOW()) ELSE credited_at END,
             updated_at = NOW()
         WHERE id = $6::uuid`,
        [
          nextGatewayStatus,
          nextProviderStatus,
          nextNormalizedStatus,
          paymentId,
          JSON.stringify(params.payload),
          inv.id,
        ]
      ).catch(async () =>
        q(
          `UPDATE nowpayments_invoices
           SET payment_status = $1,
               last_ipn_payload = $2::jsonb,
               updated_at = NOW()
           WHERE id = $3::uuid`,
          [nextGatewayStatus, JSON.stringify(params.payload), inv.id]
        )
      );
    }

    let credited = false;
    let updatedBalance: number | null = null;
    let bonusCredited: number = 0;
    let affiliateCommissions: any[] = [];

    if (
      statusNorm.isFinished &&
      !currentStatusNorm.isFinished &&
      !currentStatusNorm.isFailed &&
      invoiceTransitionedToSuccess
    ) {
      let creditAmount = roundMoney2(Number(inv.price_amount ?? 0));
      let didTransition = false;

      if (inv.wallet_tx_id) {
        const transitioned = await q(
          `UPDATE wallet_transactions
           SET status = 'completed', updated_at = NOW()
           WHERE id = $1::uuid
             AND LOWER(status) NOT IN ('completed', 'success', 'finished', 'failed', 'cancelled')
           RETURNING *`,
          [inv.wallet_tx_id]
        );
        if (transitioned[0]) {
          didTransition = true;
          creditAmount = roundMoney2(Number(transitioned[0].amount || inv.price_amount));
        }
      } else {
        didTransition = true;
      }

      if (didTransition) {
        credited = true;
        const isFundedOrder =
          String(inv.account_type || "").toLowerCase() === "live_funded" ||
          String(inv.account_type || "").toLowerCase() === "funded";

        if (!isFundedOrder) {
          const scRows = await q(
            `UPDATE trading_accounts
             SET balance = balance + $1, updated_at = NOW()
             WHERE user_id = $2::uuid AND account_type = 'self_capital'
             RETURNING id, balance, legacy_account_id`,
            [creditAmount, inv.user_id]
          );
          if (scRows[0]) {
            updatedBalance = roundMoney2(Number(scRows[0].balance));
            await q(
              `UPDATE self_funded_accounts
               SET balance = $1, equity = $1, updated_at = NOW()
               WHERE user_id = $2`,
              [updatedBalance, inv.legacy_user_id || String(inv.user_id)]
            );
            await q(
              `UPDATE user_profiles
               SET self_balance = $1, balance = $1, updated_at = NOW()
               WHERE id = $2`,
              [updatedBalance, inv.legacy_user_id || String(inv.user_id)]
            );
          }
        }

        await q(
          `UPDATE deposits
           SET status = 'success',
               provider_status = $2,
               provider_payment_id = COALESCE(NULLIF($3, ''), provider_payment_id),
               updated_at = NOW(),
               completed_at = COALESCE(completed_at, NOW())
           WHERE (
             ($1 <> '' AND id = $1)
             OR ($4 <> '' AND order_id = $4)
             OR ($3 <> '' AND provider_payment_id = $3)
           )
             AND LOWER(COALESCE(status, 'pending')) NOT IN ('success', 'completed', 'finished')`,
          [
            inv.wallet_tx_id ? String(inv.wallet_tx_id) : "",
            nextProviderStatus,
            String(inv.provider_payment_id || inv.payment_id || paymentId || ""),
            String(inv.order_id || orderId || ""),
          ]
        ).catch(async () =>
          inv.wallet_tx_id
            ? q(
                `UPDATE deposits
                 SET status = 'completed', completed_at = NOW()
                 WHERE id = $1 AND LOWER(status) NOT IN ('completed', 'success', 'finished')`,
                [String(inv.wallet_tx_id)]
              ).catch(() => {})
            : []
        );

        // Apply BFT100 bonus atomically if attached & eligible
        if (
          inv.bonus_code &&
          String(inv.bonus_code).toUpperCase() === "BFT100" &&
          creditAmount >= BFT_BONUS_RULES.BFT100.minDepositUsd
        ) {
          const bRes = await applyBonusCreditTx(q, {
            canonicalUserId: String(inv.user_id),
            legacyUserId: String(inv.legacy_user_id || ""),
            bonusCode: "BFT100",
            depositAmount: creditAmount,
            referenceId: String(inv.order_id),
          });
          bonusCredited = bRes?.bonusAmount || 0;
        }

        // Credit 10% Funded Purchase commission ONLY on Funded Account purchase completion
        // (never credit purchase commission on regular self_capital deposits)
        if (isFundedOrder && creditAmount > 0) {
          const commRes = await creditAffiliateCommissionRuleTx(q, {
            sourceType: "funded_purchase",
            sourceId: String(inv.order_id || inv.id || paymentId),
            sourceUserId: String(inv.user_id),
            sourceLegacyUserId: String(inv.legacy_user_id || ""),
            sourceTxId: inv.wallet_tx_id ? String(inv.wallet_tx_id) : null,
            baseAmount: creditAmount,
            accountType: "live_funded",
            status: "completed",
            noteSuffix: `NOWPayments ${String(inv.order_id || paymentId || "").slice(0, 24)}`,
          }).catch((err) => {
            console.error("[NOWPayments IPN] Affiliate commission error:", err?.message || err);
            return { credited: false, duplicate: false, commission: null };
          });
          affiliateCommissions = commRes.commission ? [commRes.commission] : [];
        }

        // Persist idempotent `deposit_success` personal notification inside the same atomic transaction
        const notifyUserId = String(inv.legacy_user_id || inv.user_id || "").trim();
        if (notifyUserId && creditAmount > 0) {
          await insertUserNotificationIdempotent(
            q,
            buildDepositSuccessNotificationPayload({
              userId: notifyUserId,
              amountUsd: creditAmount,
              accountType: isFundedOrder ? "live_funded" : "self_capital",
              referenceId: String(inv.id || inv.order_id || paymentId || ""),
              orderId: inv.order_id ? String(inv.order_id) : orderId || null,
              providerPaymentId: String(inv.provider_payment_id || inv.payment_id || paymentId || "") || null,
            })
          ).catch(() => {});
        }
      }
    } else if (statusNorm.isFailed && !currentStatusNorm.isFinished) {
      if (inv.wallet_tx_id) {
        await q(
          `UPDATE wallet_transactions
           SET status = 'failed', updated_at = NOW()
           WHERE id = $1::uuid
             AND LOWER(status) NOT IN ('completed', 'success', 'finished')`,
          [inv.wallet_tx_id]
        );
      }
      await q(
        `UPDATE deposits
         SET status = 'failed',
             provider_status = $2,
             updated_at = NOW()
         WHERE (
           ($1 <> '' AND id = $1)
           OR ($3 <> '' AND order_id = $3)
           OR ($4 <> '' AND provider_payment_id = $4)
         )
           AND LOWER(COALESCE(status, 'pending')) NOT IN ('success', 'completed', 'finished')`,
        [
          inv.wallet_tx_id ? String(inv.wallet_tx_id) : "",
          nextProviderStatus,
          String(inv.order_id || orderId || ""),
          String(inv.provider_payment_id || inv.payment_id || paymentId || ""),
        ]
      ).catch(async () =>
        inv.wallet_tx_id
          ? q(
              `UPDATE deposits
               SET status = 'failed'
               WHERE id = $1
                 AND LOWER(status) NOT IN ('completed', 'success', 'finished')`,
              [String(inv.wallet_tx_id)]
            ).catch(() => {})
          : []
      );
    } else if (!statusNorm.isFinished && !statusNorm.isFailed) {
      await q(
        `UPDATE deposits
         SET provider_status = $2,
             updated_at = NOW()
         WHERE (
           ($1 <> '' AND id = $1)
           OR ($3 <> '' AND order_id = $3)
           OR ($4 <> '' AND provider_payment_id = $4)
         )
           AND LOWER(COALESCE(status, 'pending')) = 'pending'`,
        [
          inv.wallet_tx_id ? String(inv.wallet_tx_id) : "",
          nextProviderStatus,
          String(inv.order_id || orderId || ""),
          String(inv.provider_payment_id || inv.payment_id || paymentId || ""),
        ]
      ).catch(() => {});
    }

    return {
      ok: true,
      found: true,
      credited,
      updatedBalance,
      bonusCredited,
      affiliateCommissionsCount: affiliateCommissions.length,
      status: nextNormalizedStatus,
      gatewayStatus: nextGatewayStatus,
      providerStatus: nextProviderStatus,
      walletTxId: inv.wallet_tx_id ? String(inv.wallet_tx_id) : null,
      orderId: String(inv.order_id),
      paymentId: String(inv.provider_payment_id || inv.payment_id || paymentId),
    };
  });
}

/**
 * Server-side sync fallback for delayed NOWPayments webhooks.
 * Queries up to 10 recent `pending` live invoices for a user (last 72h),
 * fetches live status from NOWPayments API with short timeouts, and settles
 * atomically via `processNowPaymentsWebhookOrStatusAtomic`.
 */
export async function syncPendingNowPaymentsDepositsForUser(
  runQuery: SqlQueryFn,
  runTx: SqlTransactionRunner,
  userProfile: Record<string, any>,
  apiKey?: string | null,
  apiBaseUrl: string = "https://api.nowpayments.io/v1"
): Promise<{
  syncedCount: number;
  updatedCount: number;
  creditedCount: number;
  errors: string[];
}> {
  const cleanKey = String(apiKey || "").trim();
  if (!cleanKey) {
    return { syncedCount: 0, updatedCount: 0, creditedCount: 0, errors: [] };
  }

  const pendingRows = await runQuery(
    `SELECT id, payment_id, provider_payment_id, order_id, payment_status, status
     FROM nowpayments_invoices
     WHERE (legacy_user_id = $1 OR user_id IN (SELECT id FROM users WHERE LOWER(email) = LOWER($2)))
       AND is_live_invoice = TRUE
       AND LOWER(COALESCE(payment_status, 'waiting')) NOT IN ('finished', 'failed', 'expired', 'refunded')
       AND payment_id IS NOT NULL
       AND payment_id NOT LIKE 'PENDING-%'
       AND created_at >= NOW() - INTERVAL '72 hours'
     ORDER BY created_at DESC
     LIMIT 10`,
    [String(userProfile.id || ""), String(userProfile.email || "")]
  ).catch(() => []);

  if (pendingRows.length === 0) {
    return { syncedCount: 0, updatedCount: 0, creditedCount: 0, errors: [] };
  }

  const baseUrl = resolveNowPaymentsApiBaseUrl(apiBaseUrl);
  let updatedCount = 0;
  let creditedCount = 0;
  const errors: string[] = [];

  await Promise.allSettled(
    pendingRows.map(async (inv) => {
      const pid = String(inv.provider_payment_id || inv.payment_id || "").trim();
      if (!pid) return;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(`${baseUrl}/payment/${encodeURIComponent(pid)}`, {
          headers: { "x-api-key": cleanKey },
          signal: controller.signal,
        });
        if (!res.ok) {
          errors.push(`${pid}: HTTP ${res.status}`);
          return;
        }
        const npData = await res.json();
        const prevNorm = normalizeNowPaymentsStatus(inv.status || inv.payment_status).normalizedStatus;
        const settled = await processNowPaymentsWebhookOrStatusAtomic(runTx, {
          payload: npData,
          requireValidSignature: false,
        });
        if (settled.credited) creditedCount += 1;
        if (settled.status !== prevNorm || settled.credited) {
          updatedCount += 1;
        }
      } catch (err: any) {
        errors.push(`${pid}: ${err?.message || "timeout"}`);
      } finally {
        clearTimeout(timer);
      }
    })
  );

  return {
    syncedCount: pendingRows.length,
    updatedCount,
    creditedCount,
    errors,
  };
}

// ============================================================================
// 3. Atomic Trades + Strict Live Funded Rules + Drawdown Metrics
// ============================================================================

export async function openTradeAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: Record<string, any>;
    tradeId?: string | null;
    accountId: string;
    accountTier?: string | null;
    asset: string;
    direction: "CALL" | "PUT" | string;
    strikePrice: number;
    investment: number;
    payoutPercentage: number;
    durationSeconds: number;
    expiryMode?: "clock" | "time" | "timer" | string | null;
    expiresAt?: number | string | null;
    isPending?: boolean;
    martingaleMultiplierThreshold?: number;
    nowMs?: number;
  }
) {
  const stake = roundMoney2(Number(params.investment));
  const rawExpiryMode = String(params.expiryMode ?? "").trim().toLowerCase();
  const isClockMode = rawExpiryMode === "clock" || rawExpiryMode === "time";
  const serverNowMs =
    typeof params.nowMs === "number" && Number.isFinite(params.nowMs) && params.nowMs > 0
      ? Math.floor(params.nowMs)
      : Date.now();

  let parsedExpiresAtMs: number | null = null;
  if (params.expiresAt !== undefined && params.expiresAt !== null && params.expiresAt !== "") {
    if (typeof params.expiresAt === "number" && Number.isFinite(params.expiresAt) && params.expiresAt > 0) {
      parsedExpiresAtMs = Math.floor(params.expiresAt);
    } else if (typeof params.expiresAt === "string") {
      const asNum = Number(params.expiresAt);
      const parsed = Number.isFinite(asNum) && asNum > 0 ? asNum : Date.parse(params.expiresAt);
      if (Number.isFinite(parsed) && parsed > 0) {
        parsedExpiresAtMs = Math.floor(parsed);
      }
    }
  }

  const maxClockHorizonMs = 4 * 3600 * 1000 + 60_000;
  const useExactClockExpiresAt =
    isClockMode &&
    parsedExpiresAtMs !== null &&
    parsedExpiresAtMs > serverNowMs &&
    parsedExpiresAtMs - serverNowMs <= maxClockHorizonMs;

  let durationSec = useExactClockExpiresAt && parsedExpiresAtMs !== null
    ? Math.max(1, Math.round((parsedExpiresAtMs - serverNowMs) / 1000))
    : Math.floor(Number(params.durationSeconds || 30));

  const payoutPct = Math.max(1, Math.min(200, Number(params.payoutPercentage || 92)));
  const direction = normalizeTradeDirection(params.direction);
  const strike = Number(params.strikePrice);
  const symbol = String(params.asset || "EUR/USD").trim().toUpperCase();

  if (!Number.isFinite(stake) || stake <= 0) {
    throw new LedgerBusinessError(400, "INVALID_STAKE", "Investment stake must be greater than $0.00.");
  }
  if (!Number.isFinite(durationSec) || durationSec < 5) {
    throw new LedgerBusinessError(400, "INVALID_DURATION", "Minimum trade duration is 5 seconds.");
  }
  if (isClockMode && parsedExpiresAtMs !== null && parsedExpiresAtMs <= serverNowMs) {
    throw new LedgerBusinessError(400, "INVALID_EXPIRY", "Selected clock expiry slot has already passed.");
  }
  if (!Number.isFinite(strike) || strike <= 0) {
    throw new LedgerBusinessError(400, "INVALID_PRICE", "Invalid entry price.");
  }

  const accHint = String(params.accountTier || params.accountId || "").toLowerCase();
  const mappedAccountType: "demo" | "self_capital" | "live_funded" =
    accHint.includes("demo")
      ? "demo"
      : accHint.includes("self") || accHint.includes("personal") || String(params.accountId).startsWith("BFT-LIVE")
      ? "self_capital"
      : "live_funded";

  const legacyTradeId = params.tradeId
    ? String(params.tradeId).trim()
    : `TRD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  const txResult = await runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const legacyUserId = String(params.userProfile.id);

    // Idempotency guard — always return the committed balance from trading_accounts
    const existing = await q(
      `SELECT t.*, ta.balance AS ta_balance, ta.legacy_account_id AS ta_legacy_account_id, ta.account_type AS ta_account_type
       FROM trades t
       LEFT JOIN trading_accounts ta ON ta.id = t.account_id
       WHERE t.legacy_trade_id = $1 AND t.user_id = $2::uuid
       LIMIT 1`,
      [legacyTradeId, canonicalUserId]
    );
    if (existing[0]) {
      const ex = existing[0];
      const existingBalance =
        ex.ta_balance !== null && ex.ta_balance !== undefined
          ? roundMoney2(Number(ex.ta_balance))
          : null;
      const exOpenedMs = ex.opened_at ? new Date(ex.opened_at).getTime() : serverNowMs;
      const exDurSec = Number(ex.duration_seconds ?? durationSec);
      const exExpiresMs = ex.expires_at
        ? new Date(ex.expires_at).getTime()
        : exOpenedMs + exDurSec * 1000;
      const exLegacyAcctId = String(ex.ta_legacy_account_id || ex.account_id || params.accountId);
      return {
        ok: true,
        alreadyRecorded: true,
        trade: {
          ...ex,
          id: String(ex.legacy_trade_id || ex.id),
          canonicalId: String(ex.id),
          accountId: exLegacyAcctId,
          accountType: ex.ta_account_type || mappedAccountType,
          asset: String(ex.asset_symbol || symbol),
          direction: normalizeTradeDirection(ex.direction),
          strikePrice: Number(ex.entry_price ?? strike),
          investment: roundMoney2(Number(ex.locked_stake ?? ex.stake_amount ?? stake)),
          payoutPercentage: Math.round(normalizePayoutRate(ex.payout_rate ?? payoutPct) * 100),
          durationSeconds: exDurSec,
          startTime: exOpenedMs,
          endTime: exExpiresMs,
          expiresAt: exExpiresMs,
          status: normalizeTradeStatus(ex.status),
        },
        resolvedAccountId: exLegacyAcctId,
        accountBalance: existingBalance,
        drawdown: { dailyDrawdownPct: 0, overallDrawdownPct: 0 },
      };
    }

    const tradingAccount = await ensureCanonicalTradingAccount(q, {
      canonicalUserId,
      legacyUserId,
      accountId: params.accountId,
      accountType: mappedAccountType,
    });
    if (!tradingAccount) {
      throw new LedgerBusinessError(404, "ACCOUNT_NOT_FOUND", "Trading account not found.");
    }

    const curBal = roundMoney2(Number(tradingAccount.balance ?? 0));
    const initBal = roundMoney2(Number(tradingAccount.initial_balance ?? curBal));
    const acctType = String(tradingAccount.account_type) as "demo" | "self_capital" | "live_funded";

    // Strict rule enforcement for `live_funded` accounts
    if (acctType === "live_funded") {
      const legacyLookupId = String(tradingAccount.legacy_account_id || params.accountId || "").trim();
      const legacyFundedRows = legacyLookupId
        ? await runTxOptionalQuery(
            q,
            `SELECT * FROM funded_accounts WHERE (id = $1 OR id = $2) AND user_id = $3 LIMIT 1 FOR UPDATE`,
            [legacyLookupId, String(tradingAccount.id), legacyUserId],
            []
          )
        : [];
      const legacyFunded = legacyFundedRows[0] || null;

      const effectiveStatus = String(
        isFundedAccountBreachedOrInactive(tradingAccount)
          ? tradingAccount.status || tradingAccount.state || tradingAccount.account_status || "breached"
          : legacyFunded && isFundedAccountBreachedOrInactive(legacyFunded)
          ? legacyFunded.status || legacyFunded.state || legacyFunded.account_status || "breached"
          : tradingAccount.status || legacyFunded?.status || "active"
      ).toLowerCase();
      const effectiveIsActive =
        tradingAccount.is_active === false ||
        tradingAccount.active === false ||
        legacyFunded?.is_active === false ||
        legacyFunded?.active === false
          ? false
          : tradingAccount.is_active ?? legacyFunded?.is_active ?? true;
      const effectiveIsBreached =
        tradingAccount.is_breached === true ||
        tradingAccount.isBreached === true ||
        legacyFunded?.is_breached === true ||
        legacyFunded?.isBreached === true;
      const effectiveBreachedAt =
        tradingAccount.breached_at ?? legacyFunded?.breached_at ?? null;
      const effectiveDisabledAt =
        tradingAccount.disabled_at ?? legacyFunded?.disabled_at ?? null;
      const effectiveClosedAt =
        tradingAccount.closed_at ?? legacyFunded?.closed_at ?? null;
      const effectiveState =
        tradingAccount.state ?? legacyFunded?.state ?? null;
      const effectiveAccountStatus =
        tradingAccount.account_status ?? legacyFunded?.account_status ?? null;
      const effectivePhase =
        tradingAccount.phase ?? legacyFunded?.phase ?? null;

      if (
        isFundedAccountBreachedOrInactive({
          status: effectiveStatus,
          state: effectiveState,
          account_status: effectiveAccountStatus,
          phase: effectivePhase,
          is_breached: effectiveIsBreached,
          is_active: effectiveIsActive,
          breached_at: effectiveBreachedAt,
          disabled_at: effectiveDisabledAt,
          closed_at: effectiveClosedAt,
        })
      ) {
        const breachReasonText =
          String(tradingAccount.breach_reason || legacyFunded?.breach_reason || "").trim() ||
          `This Live Funded account is ${effectiveStatus === "active" ? "breached" : effectiveStatus} and cannot open new trades.`;
        throw new LedgerBusinessError(403, "ACCOUNT_BREACHED", breachReasonText, {
          accountId: String(tradingAccount.legacy_account_id || tradingAccount.id),
          accountStatus: effectiveStatus === "active" ? "breached" : effectiveStatus,
        });
      }

      const openRows = await q(
        `SELECT asset_symbol, direction, stake_amount
         FROM trades
         WHERE account_id = $1::uuid AND LOWER(COALESCE(status, '')) IN ('open', 'pending', 'active')`,
        [tradingAccount.id]
      );
      const lastSettledRows = await runTxQueryWithFallback(
        q,
        () =>
          q(
            `SELECT status, COALESCE(locked_stake, stake_amount) AS stake_amount
             FROM trades
             WHERE account_id = $1::uuid AND LOWER(COALESCE(status, '')) IN ('won', 'win', 'lost', 'loss', 'draw', 'tie', 'breached')
             ORDER BY COALESCE(settled_at, closed_at) DESC NULLS LAST, opened_at DESC
             LIMIT 1`,
            [tradingAccount.id]
          ),
        () =>
          q(
            `SELECT status, stake_amount
             FROM trades
             WHERE account_id = $1::uuid AND LOWER(COALESCE(status, '')) IN ('won', 'win', 'lost', 'loss', 'draw', 'tie', 'breached')
             ORDER BY closed_at DESC NULLS LAST, opened_at DESC
             LIMIT 1`,
            [tradingAccount.id]
          )
      );
      const lastSettledSameAssetRows = await runTxOptionalQuery(
        q,
        `SELECT status, COALESCE(locked_stake, stake_amount) AS stake_amount
         FROM trades
         WHERE account_id = $1::uuid
           AND UPPER(asset_symbol) = UPPER($2)
           AND LOWER(COALESCE(status, '')) IN ('won', 'win', 'lost', 'loss', 'draw', 'tie', 'breached')
         ORDER BY COALESCE(settled_at, closed_at) DESC NULLS LAST, opened_at DESC
         LIMIT 1`,
        [tradingAccount.id, symbol],
        []
      );
      const ruleDurationSec =
        useExactClockExpiresAt &&
        parsedExpiresAtMs !== null &&
        parsedExpiresAtMs % 60_000 === 0 &&
        durationSec >= 27 &&
        durationSec < 30
          ? 30
          : durationSec;
      const check = evaluateLiveFundedOrderRules({
        accountStatus: effectiveStatus,
        accountState: effectiveState ?? effectiveAccountStatus,
        accountPhase: effectivePhase,
        isBreached: effectiveIsBreached,
        isActive: effectiveIsActive,
        breachedAt: effectiveBreachedAt,
        disabledAt: effectiveDisabledAt,
        closedAt: effectiveClosedAt,
        initialBalance: initBal,
        currentBalance: curBal,
        assetSymbol: symbol,
        direction,
        stakeAmount: stake,
        durationSeconds: ruleDurationSec,
        openTrades: openRows.map((r) => ({
          assetSymbol: String(r.asset_symbol),
          direction: normalizeTradeDirection(r.direction),
          stakeAmount: Number(r.stake_amount),
        })),
        lastSettledTrade: lastSettledRows[0]
          ? {
              status: String(lastSettledRows[0].status),
              stakeAmount: Number(lastSettledRows[0].stake_amount),
            }
          : null,
        lastSettledSameAssetTrade: lastSettledSameAssetRows[0]
          ? {
              status: String(lastSettledSameAssetRows[0].status),
              stakeAmount: Number(lastSettledSameAssetRows[0].stake_amount),
            }
          : null,
        martingaleMultiplierThreshold: params.martingaleMultiplierThreshold,
      });
      if (!check.allowed) {
        if (check.triggersBreach) {
          const breachCode = String(check.breachCode || check.code || "FUNDED_RULE_VIOLATION");
          const breachReason = String(check.error || "Funded account rule violated.");
          const breachedAtIso = new Date().toISOString();
          const resolvedBreachLegacyId = String(tradingAccount.legacy_account_id || tradingAccount.id);

          // Atomically mark trading_accounts BREACHED inside the locked FOR UPDATE transaction
          await runTxQueryWithFallback(
            q,
            () =>
              q(
                `UPDATE trading_accounts
                 SET status = 'breached',
                     breach_reason = $1,
                     breach_code = $2,
                     breached_at = COALESCE(breached_at, NOW()),
                     updated_at = NOW()
                 WHERE id = $3::uuid`,
                [breachReason, breachCode, tradingAccount.id]
              ),
            () =>
              q(
                `UPDATE trading_accounts
                 SET status = 'breached',
                     breach_reason = $1,
                     updated_at = NOW()
                 WHERE id = $2::uuid`,
                [breachReason, tradingAccount.id]
              )
          );

          // Mirror atomically to funded_accounts
          await runTxQueryWithFallback(
            q,
            () =>
              q(
                `UPDATE funded_accounts
                 SET status = 'breached',
                     breach_reason = $1,
                     breach_code = $2,
                     breached_at = COALESCE(breached_at, NOW()),
                     updated_at = NOW()
                 WHERE (id = $3 OR trading_account_uuid = $5::uuid) AND user_id = $4`,
                [breachReason, breachCode, resolvedBreachLegacyId, legacyUserId, tradingAccount.id]
              ),
            () =>
              q(
                `UPDATE funded_accounts
                 SET status = 'breached',
                     breach_reason = $1,
                     breached_at = COALESCE(breached_at, NOW()),
                     updated_at = NOW()
                 WHERE id = $2 AND user_id = $3`,
                [breachReason, resolvedBreachLegacyId, legacyUserId]
              )
          );

          // Return sentinel so PostgreSQL COMMITS the atomic breach instead of rolling back on throw!
          return {
            ok: false as const,
            __txBreached: true as const,
            status: 403,
            code: breachCode,
            message: breachReason,
            accountId: resolvedBreachLegacyId,
            breachedAt: breachedAtIso,
          };
        }

        const httpStatus =
          check.code === "ACCOUNT_BREACHED" || check.code === "ACCOUNT_NOT_ACTIVE" ? 403 : 400;
        throw new LedgerBusinessError(
          httpStatus,
          check.code || "FUNDED_RULE_VIOLATION",
          check.error || "Trade rejected by funded account rules."
        );
      }
    } else if (curBal < stake) {
      throw new LedgerBusinessError(
        400,
        "INSUFFICIENT_BALANCE",
        `Insufficient balance ($${curBal.toFixed(2)}) for $${stake.toFixed(2)} trade.`
      );
    }

    // Atomic balance deduction with balance >= stake and active status guard (row already locked FOR UPDATE)
    const deducted = await q(
      `UPDATE trading_accounts
       SET balance = balance - $1, updated_at = NOW()
       WHERE id = $2::uuid AND balance >= $1 AND LOWER(COALESCE(status, 'active')) = 'active'
       RETURNING balance`,
      [stake, tradingAccount.id]
    );
    if (!deducted[0]) {
      const latestTa = await runTxOptionalQuery(
        q,
        `SELECT status, breach_reason FROM trading_accounts WHERE id = $1::uuid LIMIT 1`,
        [tradingAccount.id],
        []
      );
      const latestStatus = String(latestTa[0]?.status || tradingAccount.status || "active").toLowerCase();
      if (latestStatus !== "active") {
        throw new LedgerBusinessError(
          403,
          "ACCOUNT_BREACHED",
          String(latestTa[0]?.breach_reason || "").trim() ||
            `This account is ${latestStatus} and cannot open new trades.`,
          {
            accountId: String(tradingAccount.legacy_account_id || tradingAccount.id),
            accountStatus: latestStatus,
          }
        );
      }
      throw new LedgerBusinessError(
        400,
        "INSUFFICIENT_BALANCE",
        "Unable to place trade: insufficient active account balance."
      );
    }
    const newBalance = roundMoney2(Number(deducted[0].balance));
    const resolvedLegacyAccountId = String(tradingAccount.legacy_account_id || tradingAccount.id);

    // Sync legacy account mirror + user_profiles
    if (acctType === "demo") {
      await q("UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2", [
        newBalance,
        legacyUserId,
      ]);
      await q("UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2", [
        newBalance,
        legacyUserId,
      ]);
    } else if (acctType === "self_capital") {
      await q(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
        [newBalance, legacyUserId]
      );
      await q(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [newBalance, legacyUserId]
      );
    } else {
      await runTxQueryWithFallback(
        q,
        () =>
          q(
            `UPDATE funded_accounts
             SET balance = $1, equity = $1, trades_count = COALESCE(trades_count, 0) + 1, updated_at = NOW()
             WHERE (id = $2 OR trading_account_uuid = $4::uuid) AND user_id = $3`,
            [newBalance, resolvedLegacyAccountId, legacyUserId, tradingAccount.id]
          ),
        () =>
          q(
            `UPDATE funded_accounts
             SET balance = $1, equity = $1, trades_count = COALESCE(trades_count, 0) + 1, updated_at = NOW()
             WHERE id = $2 AND user_id = $3`,
            [newBalance, resolvedLegacyAccountId, legacyUserId]
          )
      );
      await q("UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2", [
        newBalance,
        legacyUserId,
      ]);
    }

    const payoutRateDecimal = normalizePayoutRate(payoutPct);
    const potentialPayout = roundMoney2(stake + stake * payoutRateDecimal);
    const targetExpiresAtMs =
      useExactClockExpiresAt && parsedExpiresAtMs !== null
        ? parsedExpiresAtMs
        : serverNowMs + durationSec * 1000;
    const tradeRows = await runTxQueryWithFallback(
      q,
      () =>
        q(
          `INSERT INTO trades (
            account_id, user_id, asset_symbol, direction, stake_amount, locked_stake, payout_rate,
            potential_payout, entry_price, duration_seconds, is_pending, status,
            profit_loss, credited_amount, opened_at, expires_at, legacy_trade_id
          ) VALUES (
            $1::uuid, $2::uuid, $3, $4, $5, $5, $6,
            $7, $8, $9::int, $10, $11,
            0, 0, to_timestamp($14::double precision / 1000.0),
            to_timestamp($13::double precision / 1000.0),
            $12
          ) RETURNING *`,
          [
            tradingAccount.id,
            canonicalUserId,
            symbol,
            direction,
            stake,
            payoutRateDecimal,
            potentialPayout,
            strike,
            durationSec,
            Boolean(params.isPending),
            params.isPending ? "pending" : "open",
            legacyTradeId,
            targetExpiresAtMs,
            serverNowMs,
          ]
        ),
      () =>
        q(
          `INSERT INTO trades (
            account_id, user_id, asset_symbol, direction, stake_amount, payout_rate,
            potential_payout, entry_price, duration_seconds, is_pending, status,
            profit_loss, opened_at, expires_at, legacy_trade_id
          ) VALUES (
            $1::uuid, $2::uuid, $3, $4, $5, $6,
            $7, $8, $9::int, $10, $11,
            0, to_timestamp($14::double precision / 1000.0),
            to_timestamp($13::double precision / 1000.0),
            $12
          ) RETURNING *`,
          [
            tradingAccount.id,
            canonicalUserId,
            symbol,
            direction,
            stake,
            payoutRateDecimal,
            potentialPayout,
            strike,
            durationSec,
            Boolean(params.isPending),
            params.isPending ? "pending" : "open",
            legacyTradeId,
            targetExpiresAtMs,
            serverNowMs,
          ]
        )
    );
    const tradeRow = tradeRows[0];
    const persistedOpenedMs = tradeRow?.opened_at ? new Date(tradeRow.opened_at).getTime() : serverNowMs;
    const persistedExpiresAtMs = tradeRow?.expires_at
      ? new Date(tradeRow.expires_at).getTime()
      : targetExpiresAtMs;

    // Mirror into legacy trade_history for backward compatibility (SAVEPOINT-protected)
    const legacyAcctType = acctType === "self_capital" ? "self_funded" : acctType === "live_funded" ? "funded" : "demo";
    await runTxOptionalQuery(
      q,
      `INSERT INTO trade_history (
        id, user_id, account_type, account_id, symbol, direction,
        stake_amount, payout_amount, profit_loss, duration_seconds,
        outcome, breach_flag, opened_at, strike_price, payout_percentage
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0, 0, $8, 'active', FALSE, to_timestamp($11::double precision / 1000.0), $9, $10)
      ON CONFLICT (id) DO NOTHING`,
      [
        legacyTradeId,
        legacyUserId,
        legacyAcctType,
        resolvedLegacyAccountId,
        symbol,
        direction,
        stake,
        durationSec,
        strike,
        payoutPct,
        serverNowMs,
      ]
    );

    // Compute clean drawdown snapshot
    const ddLossRows = await q(
      `SELECT COALESCE(SUM(ABS(profit_loss)), 0) AS loss_today
       FROM trades
       WHERE account_id = $1::uuid
         AND status IN ('lost', 'breached')
         AND closed_at >= DATE_TRUNC('day', NOW())`,
      [tradingAccount.id]
    );
    const drawdown = computeDrawdownMetrics({
      initialBalance: initBal,
      currentBalance: newBalance,
      dailyRealizedLoss: Number(ddLossRows[0]?.loss_today ?? 0),
    });

    return {
      ok: true,
      alreadyRecorded: false,
      trade: {
        ...tradeRow,
        id: legacyTradeId,
        canonicalId: String(tradeRow.id),
        accountId: resolvedLegacyAccountId,
        accountType: acctType,
        asset: symbol,
        direction,
        strikePrice: strike,
        investment: stake,
        payoutPercentage: payoutPct,
        durationSeconds: durationSec,
        startTime: persistedOpenedMs,
        endTime: persistedExpiresAtMs,
        expiresAt: persistedExpiresAtMs,
        expiryMode: useExactClockExpiresAt ? "clock" : "timer",
        status: tradeRow.status,
      },
      resolvedAccountId: resolvedLegacyAccountId,
      accountBalance: newBalance,
      drawdown,
    };
  });

  if (txResult && "__txBreached" in txResult && txResult.__txBreached) {
    throw new LedgerBusinessError(403, txResult.code, txResult.message, {
      breached: true,
      accountStatus: "breached",
      breachCode: txResult.code,
      breachReason: txResult.message,
      breachedAt: txResult.breachedAt,
      accountId: txResult.accountId,
    });
  }

  return txResult;
}

export async function settleTradeAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: Record<string, any>;
    tradeId: string;
    closePrice: number;
    statusOverride?: string;
    applyHouseEdge?: boolean;
    enforceExpiry?: boolean;
    useSharedFeedAnchor?: boolean;
    idempotencyKey?: string | null;
    nowMs?: number;
  }
) {
  const cleanId = String(params.tradeId || "").trim();
  const closePrice = Number(params.closePrice);
  const serverNowMs =
    typeof params.nowMs === "number" && Number.isFinite(params.nowMs) && params.nowMs > 0
      ? Math.floor(params.nowMs)
      : Date.now();
  const resolvedIdempotencyKey =
    String(params.idempotencyKey || "").trim() || (cleanId ? `settle:${cleanId}` : "");
  if (!cleanId) {
    throw new LedgerBusinessError(400, "MISSING_TRADE_ID", "Trade ID is required.");
  }

  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const legacyUserId = String(params.userProfile.id);

    const rows = isValidUuid(cleanId)
      ? await q(
          "SELECT * FROM trades WHERE (id = $1::uuid OR legacy_trade_id = $1) AND user_id = $2::uuid LIMIT 1 FOR UPDATE",
          [cleanId, canonicalUserId]
        )
      : await q(
          "SELECT * FROM trades WHERE legacy_trade_id = $1 AND user_id = $2::uuid LIMIT 1 FOR UPDATE",
          [cleanId, canonicalUserId]
        );

    let trade = rows[0] || null;
    let isLegacyOnlyTrade = false;
    let legacyTrade: Record<string, any> | null = null;

    if (!trade) {
      const legacyRows = await runTxOptionalQuery(
        q,
        "SELECT * FROM trade_history WHERE id = $1 AND user_id = $2 LIMIT 1 FOR UPDATE",
        [cleanId, legacyUserId],
        []
      );
      legacyTrade = legacyRows[0] || null;
      if (!legacyTrade) {
        throw new LedgerBusinessError(404, "TRADE_NOT_FOUND", `Trade ${cleanId} not found.`);
      }
      isLegacyOnlyTrade = true;
    }

    // Legacy-only fallback path (atomic, FOR UPDATE, idempotent)
    if (isLegacyOnlyTrade && legacyTrade) {
      const rawStatus = legacyTrade.outcome ?? legacyTrade.status;
      if (!isOpenTradeStatus(rawStatus) || legacyTrade.settled_at) {
        const acctTypeHint: "demo" | "self_capital" | "live_funded" =
          String(legacyTrade.account_type || "").toLowerCase() === "demo"
            ? "demo"
            : String(legacyTrade.account_type || "").toLowerCase().includes("self")
            ? "self_capital"
            : "live_funded";
        const ta = await ensureCanonicalTradingAccount(q, {
          canonicalUserId,
          legacyUserId,
          accountId: String(legacyTrade.account_id || ""),
          accountType: acctTypeHint,
        });
        const normLegStatus = normalizeTradeStatus(rawStatus);
        const legStake = roundMoney2(Number(legacyTrade.locked_stake ?? legacyTrade.stake_amount ?? 0));
        const legSnapshot = resolvePersistedTradeSettlementSnapshot({
          status: normLegStatus,
          direction: legacyTrade.direction,
          strikePrice: Number(legacyTrade.strike_price ?? 0),
          closePrice: legacyTrade.close_price !== null && legacyTrade.close_price !== undefined ? Number(legacyTrade.close_price) : undefined,
          investment: legStake,
          payoutPercentage: Number(legacyTrade.payout_percentage ?? 92),
          payoutAmount: legacyTrade.payout_amount !== null && legacyTrade.payout_amount !== undefined ? Number(legacyTrade.payout_amount) : undefined,
          creditedAmount: legacyTrade.credited_amount !== null && legacyTrade.credited_amount !== undefined ? Number(legacyTrade.credited_amount) : undefined,
        });
        const legPnl =
          legacyTrade.profit_loss !== null &&
          legacyTrade.profit_loss !== undefined &&
          Number(legacyTrade.profit_loss) !== 0
            ? roundMoney2(Number(legacyTrade.profit_loss))
            : legSnapshot.netPnl;
        return {
          ok: true,
          alreadySettled: true,
          idempotencyKey: resolvedIdempotencyKey,
          trade: {
            ...legacyTrade,
            id: String(legacyTrade.id),
            accountId: String(ta?.legacy_account_id || legacyTrade.account_id || ""),
            accountType: acctTypeHint,
            asset: legacyTrade.symbol,
            direction: normalizeTradeDirection(legacyTrade.direction),
            strikePrice: Number(legacyTrade.strike_price ?? 0),
            closePrice: legSnapshot.exitPrice,
            investment: legStake,
            payoutAmount: legSnapshot.grossPayout,
            creditedAmount: legSnapshot.grossPayout,
            pnl: legPnl,
            netPnl: legPnl,
            settlementAdjustmentReason: legSnapshot.adjustmentReason,
            status: normLegStatus,
          },
          resolvedAccountId: String(ta?.legacy_account_id || legacyTrade.account_id || ""),
          accountBalance: ta ? roundMoney2(Number(ta.balance)) : null,
          credit: legSnapshot.grossPayout,
          creditedAmount: legSnapshot.grossPayout,
          pnl: legPnl,
          affiliateCommissions: [],
          drawdown: null,
          breached: false,
          breachCode: null as string | null,
          breachReason: null as string | null,
        };
      }

      const acctTypeHint: "demo" | "self_capital" | "live_funded" =
        String(legacyTrade.account_type || "").toLowerCase() === "demo"
          ? "demo"
          : String(legacyTrade.account_type || "").toLowerCase().includes("self")
          ? "self_capital"
          : "live_funded";
      const ta = await ensureCanonicalTradingAccount(q, {
        canonicalUserId,
        legacyUserId,
        accountId: String(legacyTrade.account_id || ""),
        accountType: acctTypeHint,
      });

      const legacyEntry = Number(legacyTrade.strike_price ?? 0);
      const legacyOpenedMs = legacyTrade.opened_at ? new Date(legacyTrade.opened_at).getTime() : NaN;
      const legacyDurationSec = Number(legacyTrade.duration_seconds ?? 0);
      const legacyExpiresAtMs =
        legacyTrade.expires_at
          ? new Date(legacyTrade.expires_at).getTime()
          : Number.isFinite(legacyOpenedMs) && legacyOpenedMs > 0 && legacyDurationSec > 0
          ? legacyOpenedMs + legacyDurationSec * 1000
          : null;
      const legacyAsset = findAssetBySymbol(String(legacyTrade.symbol || "EUR/USD"));
      const legacyMarketClose =
        params.useSharedFeedAnchor && legacyExpiresAtMs
          ? computeSynchronizedTickAtTime(legacyAsset, legacyExpiresAtMs)?.price ?? null
          : null;

      const legacyAnchoredClose =
        params.useSharedFeedAnchor &&
        legacyMarketClose !== null &&
        Number.isFinite(legacyMarketClose) &&
        legacyMarketClose > 0
          ? legacyMarketClose
          : Number.isFinite(closePrice) && closePrice > 0
          ? closePrice
          : legacyEntry;

      if (params.enforceExpiry && legacyExpiresAtMs !== null && serverNowMs < legacyExpiresAtMs) {
        throw new LedgerBusinessError(
          400,
          "TRADE_NOT_EXPIRED",
          "Trade cannot be settled before its expiration time.",
          {
            expiresAt: legacyExpiresAtMs,
            serverTime: serverNowMs,
            retryAfterMs: Math.max(100, legacyExpiresAtMs - serverNowMs),
          }
        );
      }

      let math;
      if (params.applyHouseEdge) {
        const houseEval = evaluateHouseEdgeTradeSettlement({
          stake: Number(legacyTrade.locked_stake ?? legacyTrade.stake_amount ?? 0),
          payoutRate: Number(legacyTrade.payout_percentage ?? 92),
          direction: String(legacyTrade.direction || "CALL"),
          entryPrice: legacyEntry,
          closePrice: legacyAnchoredClose,
          marketClosePrice: legacyMarketClose,
          pipDecimals: legacyAsset?.pipDecimals,
          statusOverride: params.statusOverride,
          expiresAtMs: legacyExpiresAtMs,
          nowMs: serverNowMs,
          enforceExpiry: Boolean(params.enforceExpiry),
        });
        if (!houseEval.canSettle || houseEval.locked) {
          throw new LedgerBusinessError(
            400,
            "TRADE_NOT_EXPIRED",
            "Trade cannot be settled before its expiration time.",
            {
              expiresAt: legacyExpiresAtMs,
              serverTime: serverNowMs,
              retryAfterMs:
                legacyExpiresAtMs !== null ? Math.max(100, legacyExpiresAtMs - serverNowMs) : 250,
            }
          );
        }
        math = houseEval;
      } else {
        math = computeTradeSettlementMath({
          stake: Number(legacyTrade.locked_stake ?? legacyTrade.stake_amount ?? 0),
          payoutRate: Number(legacyTrade.payout_percentage ?? 92),
          direction: String(legacyTrade.direction || "CALL"),
          entryPrice: legacyEntry,
          closePrice: legacyAnchoredClose,
          statusOverride: params.statusOverride,
        });
      }

      const legacyEffectiveClosePrice =
        "effectiveClosePrice" in math &&
        typeof (math as any).effectiveClosePrice === "number" &&
        Number.isFinite((math as any).effectiveClosePrice) &&
        (math as any).effectiveClosePrice > 0
          ? (math as any).effectiveClosePrice
          : legacyAnchoredClose;

      const updatedLegacy = await runTxQueryWithFallback(
        q,
        () =>
          q(
            `UPDATE trade_history
             SET outcome = $1, close_price = $2, payout_amount = $3, credited_amount = $3,
                 profit_loss = $4, closed_at = NOW(), settled_at = NOW(), payout_credited_at = NOW()
             WHERE id = $5
               AND user_id = $6
               AND LOWER(COALESCE(outcome, 'active')) IN ('open', 'pending', 'active')
               AND settled_at IS NULL
             RETURNING *`,
            [math.outcome, legacyEffectiveClosePrice, math.credit, math.pnl, cleanId, legacyUserId]
          ),
        () =>
          q(
            `UPDATE trade_history
             SET outcome = $1, close_price = $2, payout_amount = $3, profit_loss = $4, closed_at = NOW()
             WHERE id = $5 AND user_id = $6 AND LOWER(COALESCE(outcome, 'active')) IN ('open', 'pending', 'active')
             RETURNING *`,
            [math.outcome, legacyEffectiveClosePrice, math.credit, math.pnl, cleanId, legacyUserId]
          )
      );
      if (!updatedLegacy[0]) {
        const legStatus = normalizeTradeStatus(legacyTrade.outcome ?? legacyTrade.status);
        const legStake = roundMoney2(Number(legacyTrade.locked_stake ?? legacyTrade.stake_amount ?? 0));
        const legPayout = roundMoney2(Number(legacyTrade.credited_amount ?? legacyTrade.payout_amount ?? 0));
        const legPnl = roundMoney2(Number(legacyTrade.profit_loss ?? 0));
        return {
          ok: true,
          alreadySettled: true,
          trade: {
            ...legacyTrade,
            id: String(legacyTrade.id),
            accountId: String(ta?.legacy_account_id || legacyTrade.account_id || ""),
            accountType: acctTypeHint,
            asset: legacyTrade.symbol,
            direction: normalizeTradeDirection(legacyTrade.direction),
            strikePrice: Number(legacyTrade.strike_price ?? 0),
            closePrice: legacyTrade.close_price !== null && legacyTrade.close_price !== undefined ? Number(legacyTrade.close_price) : undefined,
            investment: legStake,
            pnl: legPnl,
            netPnl: legPnl,
            payoutAmount: legPayout,
            creditedAmount: legPayout,
            status: legStatus,
          },
          resolvedAccountId: String(ta?.legacy_account_id || legacyTrade.account_id || ""),
          accountBalance: ta ? roundMoney2(Number(ta.balance)) : null,
          affiliateCommissions: [],
          drawdown: null,
          breached: false,
          breachCode: null as string | null,
          breachReason: null as string | null,
        };
      }

      const legacyBalanceBefore = ta ? roundMoney2(Number(ta.balance)) : null;
      let newBalance: number | null = legacyBalanceBefore;
      const resolvedLegacyAcctId = String(ta?.legacy_account_id || legacyTrade.account_id || "");
      if (ta) {
        const creditedRows = await q(
          `UPDATE trading_accounts
           SET balance = ROUND((balance + $1)::numeric, 2), updated_at = NOW()
           WHERE id = $2::uuid
           RETURNING *`,
          [math.credit, ta.id]
        );
        if (creditedRows[0]) {
          newBalance = roundMoney2(Number(creditedRows[0].balance));
        }
      }

      if (newBalance !== null) {
        if (acctTypeHint === "demo") {
          await q("UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2", [newBalance, legacyUserId]);
          await q("UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2", [newBalance, legacyUserId]);
        } else if (acctTypeHint === "self_capital") {
          await q("UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2", [newBalance, legacyUserId]);
          await q("UPDATE user_profiles SET self_balance = $1, balance = $1, current_turnover = COALESCE(current_turnover, 0) + $2, updated_at = NOW() WHERE id = $3", [newBalance, math.stake, legacyUserId]);
        } else {
          await q("UPDATE funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3", [newBalance, resolvedLegacyAcctId, legacyUserId]);
          await q("UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2", [newBalance, legacyUserId]);
        }
      }

      const legacyRawClosePrice =
        "rawClosePrice" in math &&
        typeof (math as any).rawClosePrice === "number" &&
        Number.isFinite((math as any).rawClosePrice)
          ? (math as any).rawClosePrice
          : legacyEffectiveClosePrice;
      const legacyAdjustmentReason =
        "settlementAdjustmentReason" in math ? (math as any).settlementAdjustmentReason ?? null : null;
      const legacySettledAtIso = updatedLegacy[0]?.settled_at
        ? new Date(updatedLegacy[0].settled_at).toISOString()
        : updatedLegacy[0]?.closed_at
        ? new Date(updatedLegacy[0].closed_at).toISOString()
        : new Date(serverNowMs).toISOString();
      const legacyBalanceDelta =
        legacyBalanceBefore !== null && newBalance !== null
          ? roundMoney2(newBalance - legacyBalanceBefore)
          : math.credit;

      console.info(
        "[TradeSettlement] audit",
        JSON.stringify({
          trade_id: cleanId,
          account_id: resolvedLegacyAcctId,
          account_type: acctTypeHint,
          asset: String(legacyTrade.symbol || ""),
          direction: normalizeTradeDirection(legacyTrade.direction),
          entry_price: legacyEntry,
          exit_price: legacyEffectiveClosePrice,
          raw_exit_price: legacyRawClosePrice,
          expires_at: legacyExpiresAtMs,
          settled_at: legacySettledAtIso,
          computed_result: math.outcome,
          stake: math.stake,
          credit: math.credit,
          pnl: math.pnl,
          balance_before: legacyBalanceBefore,
          balance_after: newBalance,
          balance_delta: legacyBalanceDelta,
          idempotency_key: resolvedIdempotencyKey,
          adjustment_reason: legacyAdjustmentReason,
          source: "legacy_trade_history",
        })
      );

      return {
        ok: true,
        alreadySettled: false,
        idempotencyKey: resolvedIdempotencyKey,
        trade: {
          ...updatedLegacy[0],
          id: cleanId,
          accountId: resolvedLegacyAcctId,
          accountType: acctTypeHint,
          asset: legacyTrade.symbol,
          direction: normalizeTradeDirection(legacyTrade.direction),
          strikePrice: Number(legacyTrade.strike_price ?? 0),
          closePrice: legacyEffectiveClosePrice,
          rawClosePrice: legacyRawClosePrice,
          settlementAdjustmentReason: legacyAdjustmentReason,
          investment: math.stake,
          pnl: math.pnl,
          netPnl: math.pnl,
          payoutAmount: math.credit,
          creditedAmount: math.credit,
          status: math.outcome,
          settledAt: legacySettledAtIso,
        },
        resolvedAccountId: resolvedLegacyAcctId,
        accountBalance: newBalance,
        credit: math.credit,
        creditedAmount: math.credit,
        pnl: math.pnl,
        drawdown: null,
        affiliateCommissions: [],
        breached: false,
        breachCode: null as string | null,
        breachReason: null as string | null,
      };
    }

    // Canonical `trades` settlement path
    const buildAlreadySettledCanonicalResponse = async (settledRow: Record<string, any>) => {
      const existingAcctRows = settledRow.account_id
        ? await runTxOptionalQuery(
            q,
            "SELECT id, balance, legacy_account_id, account_type FROM trading_accounts WHERE id = $1::uuid LIMIT 1",
            [settledRow.account_id],
            []
          )
        : [];
      const existingAcct = existingAcctRows[0] || null;
      const existingNormStatus = normalizeTradeStatus(settledRow.status);
      const existingStake = roundMoney2(Number(settledRow.locked_stake ?? settledRow.stake_amount ?? 0));
      const existingPayoutRate = normalizePayoutRate(settledRow.payout_rate ?? 0.92);
      const existingCredit =
        settledRow.credited_amount !== null && settledRow.credited_amount !== undefined
          ? roundMoney2(Number(settledRow.credited_amount))
          : computeExpectedTradePayout({
              status: existingNormStatus,
              stake: existingStake,
              payoutRate: existingPayoutRate,
              potentialPayout:
                settledRow.potential_payout !== null && settledRow.potential_payout !== undefined
                  ? Number(settledRow.potential_payout)
                  : null,
            });
      const existingExpiresMs = settledRow.expires_at ? new Date(settledRow.expires_at).getTime() : undefined;
      const existingSnapshot = resolvePersistedTradeSettlementSnapshot({
        status: existingNormStatus,
        direction: settledRow.direction,
        strikePrice: Number(settledRow.entry_price ?? 0),
        closePrice:
          settledRow.exit_price !== null && settledRow.exit_price !== undefined
            ? Number(settledRow.exit_price)
            : undefined,
        investment: existingStake,
        payoutPercentage: Math.round(existingPayoutRate * 100),
        payoutAmount: existingCredit,
        creditedAmount:
          settledRow.credited_amount !== null && settledRow.credited_amount !== undefined
            ? Number(settledRow.credited_amount)
            : existingCredit,
        potentialPayout:
          settledRow.potential_payout !== null && settledRow.potential_payout !== undefined
            ? Number(settledRow.potential_payout)
            : null,
      });
      const existingPnl =
        settledRow.profit_loss !== null &&
        settledRow.profit_loss !== undefined &&
        Number(settledRow.profit_loss) !== 0
          ? roundMoney2(Number(settledRow.profit_loss))
          : existingSnapshot.netPnl;
      return {
        ok: true,
        alreadySettled: true,
        idempotencyKey: resolvedIdempotencyKey,
        trade: {
          ...settledRow,
          id: String(settledRow.legacy_trade_id || settledRow.id),
          canonicalId: String(settledRow.id),
          accountId: String(existingAcct?.legacy_account_id || settledRow.account_id || ""),
          accountType: existingAcct ? String(existingAcct.account_type) : undefined,
          asset: String(settledRow.asset_symbol || ""),
          direction: normalizeTradeDirection(settledRow.direction),
          strikePrice: Number(settledRow.entry_price ?? 0),
          closePrice: existingSnapshot.exitPrice,
          investment: existingStake,
          lockedStake: existingStake,
          pnl: existingPnl,
          netPnl: existingPnl,
          payoutAmount: existingSnapshot.grossPayout,
          creditedAmount: existingSnapshot.grossPayout,
          settlementAdjustmentReason: existingSnapshot.adjustmentReason,
          ...(existingExpiresMs ? { expiresAt: existingExpiresMs } : {}),
          status: existingNormStatus,
          settledAt: settledRow.settled_at || settledRow.closed_at || null,
        },
        resolvedAccountId: String(existingAcct?.legacy_account_id || settledRow.account_id || ""),
        accountType: existingAcct ? String(existingAcct.account_type) : undefined,
        accountBalance: existingAcct ? roundMoney2(Number(existingAcct.balance)) : null,
        credit: existingSnapshot.grossPayout,
        creditedAmount: existingSnapshot.grossPayout,
        pnl: existingPnl,
        settlementAdjustmentReason: existingSnapshot.adjustmentReason,
        affiliateCommissions: [],
        drawdown: null,
        breached: false,
        breachCode: null as string | null,
        breachReason: null as string | null,
      };
    };

    if (!isOpenTradeStatus(trade.status) || trade.settled_at) {
      return buildAlreadySettledCanonicalResponse(trade);
    }

    const lockedStake = roundMoney2(Number(trade.locked_stake ?? trade.stake_amount));
    const entry = Number(trade.entry_price);
    const openedMs = trade.opened_at ? new Date(trade.opened_at).getTime() : NaN;
    const durationSec = Number(trade.duration_seconds ?? 0);
    const expiresAtMs =
      trade.expires_at
        ? new Date(trade.expires_at).getTime()
        : Number.isFinite(openedMs) && openedMs > 0 && durationSec > 0
        ? openedMs + durationSec * 1000
        : null;
    const assetMeta = findAssetBySymbol(String(trade.asset_symbol || "EUR/USD"));
    const marketClosePrice =
      params.useSharedFeedAnchor && expiresAtMs
        ? computeSynchronizedTickAtTime(assetMeta, expiresAtMs)?.price ?? null
        : null;

    // Strictly anchor settlement exit price to the canonical shared market feed tick
    // at `expires_at` when `useSharedFeedAnchor` is enabled (never trust stale/spoofed client closePrice).
    let effectiveClosePrice =
      params.useSharedFeedAnchor &&
      marketClosePrice !== null &&
      Number.isFinite(marketClosePrice) &&
      marketClosePrice > 0
        ? marketClosePrice
        : Number.isFinite(closePrice) && closePrice > 0
        ? closePrice
        : marketClosePrice && Number.isFinite(marketClosePrice) && marketClosePrice > 0
        ? marketClosePrice
        : entry;

    if (params.enforceExpiry && expiresAtMs !== null && serverNowMs < expiresAtMs) {
      throw new LedgerBusinessError(
        400,
        "TRADE_NOT_EXPIRED",
        "Trade cannot be settled before its expiration time.",
        {
          expiresAt: expiresAtMs,
          serverTime: serverNowMs,
          retryAfterMs: Math.max(100, expiresAtMs - serverNowMs),
        }
      );
    }

    let rawClosePriceForAudit = effectiveClosePrice;
    let settlementAdjustmentReason: string | null = null;
    let outcome: string;
    let credit: number;
    let profitLoss: number;

    if (params.applyHouseEdge) {
      const houseEval = evaluateHouseEdgeTradeSettlement({
        stake: lockedStake,
        payoutRate: Number(trade.payout_rate ?? 0.92),
        direction: String(trade.direction || "CALL"),
        entryPrice: entry,
        closePrice: effectiveClosePrice,
        marketClosePrice,
        pipDecimals: assetMeta?.pipDecimals,
        statusOverride: params.statusOverride,
        expiresAtMs,
        nowMs: serverNowMs,
        enforceExpiry: Boolean(params.enforceExpiry),
      });
      if (!houseEval.canSettle || houseEval.locked) {
        throw new LedgerBusinessError(
          400,
          "TRADE_NOT_EXPIRED",
          "Trade cannot be settled before its expiration time.",
          {
            expiresAt: expiresAtMs,
            serverTime: serverNowMs,
            retryAfterMs:
              expiresAtMs !== null ? Math.max(100, expiresAtMs - serverNowMs) : 250,
          }
        );
      }
      rawClosePriceForAudit = houseEval.rawClosePrice;
      settlementAdjustmentReason = houseEval.settlementAdjustmentReason;
      effectiveClosePrice = houseEval.effectiveClosePrice;
      outcome = houseEval.outcome;
      credit = houseEval.credit;
      profitLoss = houseEval.pnl;
    } else {
      const math = computeTradeSettlementMath({
        stake: lockedStake,
        payoutRate: Number(trade.payout_rate ?? 0.92),
        direction: String(trade.direction || "CALL"),
        entryPrice: entry,
        closePrice: effectiveClosePrice,
        statusOverride: params.statusOverride,
      });
      outcome = math.outcome;
      credit = math.credit;
      profitLoss = math.pnl;
    }

    // Lock the authoritative trading_accounts row BEFORE updating trade/balance
    let taRows = trade.account_id
      ? await runTxOptionalQuery(
          q,
          "SELECT * FROM trading_accounts WHERE id = $1::uuid FOR UPDATE",
          [trade.account_id],
          []
        )
      : [];
    let ta: Record<string, any> | null = taRows[0] || null;

    if (!ta) {
      // Fallback: match account via trade_history mirror if account_id UUID was detached
      const thRows = await runTxOptionalQuery(
        q,
        "SELECT account_id, account_type FROM trade_history WHERE id = $1 AND user_id = $2 LIMIT 1",
        [String(trade.legacy_trade_id || cleanId), legacyUserId],
        []
      );
      const thAcctType: "demo" | "self_capital" | "live_funded" =
        String(thRows[0]?.account_type || "").toLowerCase() === "demo"
          ? "demo"
          : String(thRows[0]?.account_type || "").toLowerCase().includes("self")
          ? "self_capital"
          : "live_funded";
      ta = await ensureCanonicalTradingAccount(q, {
        canonicalUserId,
        legacyUserId,
        accountId: String(thRows[0]?.account_id || ""),
        accountType: thAcctType,
      });
    }
    if (!ta) {
      throw new LedgerBusinessError(
        404,
        "ACCOUNT_NOT_FOUND",
        `Trading account not found for trade ${cleanId}.`
      );
    }

    // Strict atomic idempotency guard: only transition from open/pending/active & unsettled
    const updatedTradeRows = await runTxQueryWithFallback(
      q,
      () =>
        q(
          `UPDATE trades
           SET status = $1,
               exit_price = $2,
               profit_loss = $3,
               credited_amount = $4,
               account_id = $5::uuid,
               closed_at = NOW(),
               settled_at = NOW(),
               payout_credited_at = NOW()
           WHERE id = $6::uuid
             AND LOWER(COALESCE(status, '')) IN ('open', 'pending', 'active')
             AND settled_at IS NULL
           RETURNING *`,
          [outcome, effectiveClosePrice, profitLoss, credit, ta.id, trade.id]
        ),
      () =>
        q(
          `UPDATE trades
           SET status = $1,
               exit_price = $2,
               profit_loss = $3,
               closed_at = NOW()
           WHERE id = $4::uuid
             AND LOWER(COALESCE(status, '')) IN ('open', 'pending', 'active')
           RETURNING *`,
          [outcome, effectiveClosePrice, profitLoss, trade.id]
        )
    );
    const settledTrade = updatedTradeRows[0];
    if (!settledTrade) {
      // Idempotent race recovery: another request settled the row first; return committed snapshot cleanly
      const reloadedRows = await runTxOptionalQuery(
        q,
        "SELECT * FROM trades WHERE id = $1::uuid LIMIT 1",
        [trade.id],
        []
      );
      if (reloadedRows[0]) {
        return buildAlreadySettledCanonicalResponse(reloadedRows[0]);
      }
      throw new LedgerBusinessError(409, "ALREADY_SETTLED", "Trade was already settled.");
    }

    // Credit trading_accounts balance atomically (win: +stake+profit, draw/tie: +stake, loss: +0)
    const balanceBefore = roundMoney2(Number(ta.balance ?? 0));
    const acctRows = await q(
      `UPDATE trading_accounts
       SET balance = ROUND((balance + $1)::numeric, 2), updated_at = NOW()
       WHERE id = $2::uuid
       RETURNING *`,
      [credit, ta.id]
    );
    const updatedTa = acctRows[0] || ta;
    const newBalance = roundMoney2(Number(updatedTa.balance));
    const balanceDelta = roundMoney2(newBalance - balanceBefore);
    const acctType = String(updatedTa.account_type || "self_capital");
    const resolvedLegacyAccountId = String(updatedTa.legacy_account_id || updatedTa.id);

    // Evaluate real-time drawdown breach for live_funded accounts
    let drawdown: ReturnType<typeof computeDrawdownMetrics> | null = null;
    const ddLossRows = await runTxQueryWithFallback(
      q,
      () =>
        q(
          `SELECT COALESCE(SUM(ABS(profit_loss)), 0) AS loss_today
           FROM trades
           WHERE account_id = $1::uuid
             AND LOWER(COALESCE(status, '')) IN ('lost', 'loss', 'breached')
             AND COALESCE(settled_at, closed_at) >= DATE_TRUNC('day', NOW())`,
          [updatedTa.id]
        ),
      () =>
        q(
          `SELECT COALESCE(SUM(ABS(profit_loss)), 0) AS loss_today
           FROM trades
           WHERE account_id = $1::uuid
             AND LOWER(COALESCE(status, '')) IN ('lost', 'loss', 'breached')
             AND closed_at >= DATE_TRUNC('day', NOW())`,
          [updatedTa.id]
        )
    );
    drawdown = computeDrawdownMetrics({
      initialBalance: Number(updatedTa.initial_balance ?? 0),
      currentBalance: newBalance,
      dailyRealizedLoss: Number(ddLossRows[0]?.loss_today ?? 0),
    });

    let didBreachOnSettle = false;
    let settleBreachCode: string | null = null;
    if (acctType === "live_funded" && (drawdown.dailyBreached || drawdown.overallBreached)) {
      didBreachOnSettle = true;
      settleBreachCode =
        drawdown.breachCode ||
        (drawdown.overallBreached ? "MAX_LOSS_LIMIT_12" : "DAILY_DRAWDOWN_LIMIT");
      await runTxQueryWithFallback(
        q,
        () =>
          q(
            `UPDATE trading_accounts
             SET status = 'breached',
                 breach_reason = $1,
                 breach_code = $2,
                 breached_at = COALESCE(breached_at, NOW()),
                 updated_at = NOW()
             WHERE id = $3::uuid`,
            [drawdown.breachReason, settleBreachCode, updatedTa.id]
          ),
        () =>
          q(
            `UPDATE trading_accounts
             SET status = 'breached', breach_reason = $1, updated_at = NOW()
             WHERE id = $2::uuid`,
            [drawdown.breachReason, updatedTa.id]
          )
      );
      await runTxQueryWithFallback(
        q,
        () =>
          q(
            `UPDATE funded_accounts
             SET status = 'breached',
                 breach_reason = $1,
                 breach_code = $2,
                 breached_at = COALESCE(breached_at, NOW()),
                 updated_at = NOW()
             WHERE (id = $3 OR trading_account_uuid = $5::uuid) AND user_id = $4`,
            [drawdown.breachReason, settleBreachCode, resolvedLegacyAccountId, legacyUserId, updatedTa.id]
          ),
        () =>
          q(
            `UPDATE funded_accounts
             SET status = 'breached', breach_reason = $1, breached_at = COALESCE(breached_at, NOW()), updated_at = NOW()
             WHERE id = $2 AND user_id = $3`,
            [drawdown.breachReason, resolvedLegacyAccountId, legacyUserId]
          )
      );
    }

    // Keep all legacy mirror tables strictly consistent with committed trading_accounts.balance
    if (acctType === "demo") {
      await q("UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2", [
        newBalance,
        legacyUserId,
      ]);
      await q("UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2", [
        newBalance,
        legacyUserId,
      ]);
    } else if (acctType === "self_capital") {
      await q(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
        [newBalance, legacyUserId]
      );
      await q(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, current_turnover = COALESCE(current_turnover, 0) + $2, updated_at = NOW() WHERE id = $3",
        [newBalance, lockedStake, legacyUserId]
      );
    } else {
      await runTxQueryWithFallback(
        q,
        () =>
          q(
            `UPDATE funded_accounts
             SET balance = $1, equity = $1, updated_at = NOW()
             WHERE (id = $2 OR trading_account_uuid = $4::uuid) AND user_id = $3`,
            [newBalance, resolvedLegacyAccountId, legacyUserId, updatedTa.id]
          ),
        () =>
          q(
            "UPDATE funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3",
            [newBalance, resolvedLegacyAccountId, legacyUserId]
          )
      );
      await q("UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2", [
        newBalance,
        legacyUserId,
      ]);
    }

    // Mirror to trade_history (SAVEPOINT-protected)
    await runTxQueryWithFallback(
      q,
      () =>
        q(
          `UPDATE trade_history
           SET outcome = $1, close_price = $2, payout_amount = $3, credited_amount = $3,
               profit_loss = $4, closed_at = NOW(), settled_at = NOW(), payout_credited_at = NOW()
           WHERE id = $5 AND user_id = $6`,
          [outcome, effectiveClosePrice, credit, profitLoss, String(trade.legacy_trade_id || cleanId), legacyUserId]
        ),
      () =>
        runTxOptionalQuery(
          q,
          `UPDATE trade_history
           SET outcome = $1, close_price = $2, payout_amount = $3, profit_loss = $4, closed_at = NOW()
           WHERE id = $5 AND user_id = $6`,
          [outcome, effectiveClosePrice, credit, profitLoss, String(trade.legacy_trade_id || cleanId), legacyUserId]
        )
    );

    // Log trade PnL in wallet_transactions idempotently when non-demo & non-zero amount
    let pnlWalletTx: Record<string, any> | null = null;
    if (acctType !== "demo" && Math.abs(profitLoss) > 0) {
      const wt = await q(
        `INSERT INTO wallet_transactions (
          user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
          account_type, legacy_user_id, created_at, updated_at
        )
        SELECT
          $1::uuid, $2::uuid, 'trade_pnl', 'TRADING', $3, $4, 'completed', $5,
          $6, $7, NOW(), NOW()
        WHERE NOT EXISTS (
          SELECT 1 FROM wallet_transactions
          WHERE tx_type = 'trade_pnl' AND tx_hash = $3 AND user_id = $1::uuid
        )
        RETURNING id`,
        [
          canonicalUserId,
          updatedTa.id,
          String(trade.legacy_trade_id || cleanId),
          Math.abs(profitLoss),
          `${outcome.toUpperCase()} ${trade.asset_symbol} (${profitLoss >= 0 ? "+" : ""}$${profitLoss.toFixed(2)})`,
          acctType,
          legacyUserId,
        ]
      );
      pnlWalletTx = wt[0] || null;
    }

    // Credit 5% Self Capital Turnover commission ONLY on settled self_capital trades
    // (explicitly NEVER on live_funded or demo trades)
    let affiliateCommissions: any[] = [];
    if (acctType === "self_capital" && lockedStake > 0) {
      const spComm = nextSavepointName("bft_sp_aff");
      try {
        await q(`SAVEPOINT ${spComm}`);
        const commRes = await creditAffiliateCommissionRuleTx(q, {
          sourceType: "self_capital_turnover",
          sourceId: String(trade.legacy_trade_id || trade.id || cleanId),
          sourceUserId: canonicalUserId,
          sourceLegacyUserId: legacyUserId,
          sourceEmail: String(params.userProfile.email || ""),
          sourceTxId: pnlWalletTx?.id || null,
          baseAmount: lockedStake,
          accountType: "self_capital",
          status: "completed",
          noteSuffix: `${trade.asset_symbol || "Trade"} turnover`,
        });
        await q(`RELEASE SAVEPOINT ${spComm}`);
        affiliateCommissions = commRes.commission ? [commRes.commission] : [];
      } catch {
        await q(`ROLLBACK TO SAVEPOINT ${spComm}`).catch(() => {});
        await q(`RELEASE SAVEPOINT ${spComm}`).catch(() => {});
        affiliateCommissions = [];
      }
    }

    const settledAtIso = settledTrade.settled_at
      ? new Date(settledTrade.settled_at).toISOString()
      : settledTrade.closed_at
      ? new Date(settledTrade.closed_at).toISOString()
      : new Date(serverNowMs).toISOString();
    const finalExitPrice = Number(settledTrade.exit_price ?? effectiveClosePrice);
    const normalizedDirForAudit = normalizeTradeDirection(settledTrade.direction ?? trade.direction);

    console.info(
      "[TradeSettlement] audit",
      JSON.stringify({
        trade_id: String(settledTrade.legacy_trade_id || settledTrade.id),
        canonical_trade_id: String(settledTrade.id),
        account_id: resolvedLegacyAccountId,
        account_type: acctType,
        asset: String(settledTrade.asset_symbol || trade.asset_symbol || ""),
        direction: normalizedDirForAudit,
        entry_price: entry,
        exit_price: finalExitPrice,
        raw_exit_price: rawClosePriceForAudit,
        expires_at: expiresAtMs,
        settled_at: settledAtIso,
        computed_result: outcome,
        stake: lockedStake,
        payout_rate: normalizePayoutRate(trade.payout_rate ?? 0.92),
        credit,
        pnl: profitLoss,
        balance_before: balanceBefore,
        balance_after: newBalance,
        balance_delta: balanceDelta,
        idempotency_key: resolvedIdempotencyKey,
        adjustment_reason: settlementAdjustmentReason,
        breached: didBreachOnSettle,
      })
    );

    return {
      ok: true,
      alreadySettled: false,
      idempotencyKey: resolvedIdempotencyKey,
      trade: {
        ...settledTrade,
        id: String(settledTrade.legacy_trade_id || settledTrade.id),
        canonicalId: String(settledTrade.id),
        accountId: resolvedLegacyAccountId,
        accountType: acctType,
        asset: settledTrade.asset_symbol,
        direction: normalizedDirForAudit,
        strikePrice: Number(settledTrade.entry_price),
        closePrice: finalExitPrice,
        rawClosePrice: rawClosePriceForAudit,
        settlementAdjustmentReason,
        investment: lockedStake,
        lockedStake,
        pnl: profitLoss,
        netPnl: profitLoss,
        payoutAmount: credit,
        creditedAmount: credit,
        ...(expiresAtMs ? { expiresAt: expiresAtMs } : {}),
        status: outcome,
        settledAt: settledAtIso,
      },
      resolvedAccountId: resolvedLegacyAccountId,
      accountType: acctType,
      accountBalance: newBalance,
      credit,
      creditedAmount: credit,
      pnl: profitLoss,
      settlementAdjustmentReason,
      drawdown,
      breached: didBreachOnSettle,
      breachCode: settleBreachCode,
      breachReason: didBreachOnSettle ? drawdown.breachReason : null,
      affiliateCommissions,
    };
  });
}

/**
 * Settles any overdue open trades for a user strictly on the server at each trade's
 * persisted `expires_at` using the canonical shared market feed tick.
 * Bounded (max 10 per call) and fully isolated so tab switches, reloads, or transient
 * client/realtime failures never leave expired trades stuck open or out of balance sync.
 */
export async function settleExpiredTradesForUserAtomic(
  runQuery: SqlQueryFn,
  runTx: SqlTransactionRunner,
  userProfile: Record<string, any>,
  options?: { limit?: number }
): Promise<{ settledCount: number; settledIds: string[] }> {
  const email = String(userProfile?.email || "").trim();
  if (!email) return { settledCount: 0, settledIds: [] };
  const limit = Math.max(1, Math.min(20, Math.floor(Number(options?.limit ?? 10))));

  const overdueRows = await runQuery(
    `SELECT t.id, t.legacy_trade_id
     FROM trades t
     JOIN users u ON u.id = t.user_id
     WHERE LOWER(u.email) = LOWER($1)
       AND LOWER(COALESCE(t.status, '')) IN ('open', 'pending', 'active')
       AND t.settled_at IS NULL
       AND COALESCE(t.expires_at, t.opened_at + (COALESCE(t.duration_seconds, 30) * interval '1 second')) <= NOW()
     ORDER BY t.opened_at ASC
     LIMIT $2`,
    [email, limit]
  ).catch(() => []);

  if (!Array.isArray(overdueRows) || overdueRows.length === 0) {
    return { settledCount: 0, settledIds: [] };
  }

  const settledIds: string[] = [];
  for (const row of overdueRows) {
    const tid = String(row.legacy_trade_id || row.id || "").trim();
    if (!tid) continue;
    try {
      const res = await settleTradeAtomic(runTx, {
        userProfile,
        tradeId: tid,
        closePrice: 0,
        applyHouseEdge: true,
        enforceExpiry: true,
        useSharedFeedAnchor: true,
        idempotencyKey: `auto-settle:${String(row.id || tid)}`,
      });
      if (res?.ok && !res.alreadySettled) {
        settledIds.push(tid);
      }
    } catch {
      // Isolated per trade so one unready/edge row never disrupts snapshot or list queries
    }
  }

  return { settledCount: settledIds.length, settledIds };
}

/**
 * Safe, idempotent admin repair routine for historical `won` / `draw` trades whose
 * payout was missed (defaults to `dryRun: true`). Uses `FOR UPDATE` row locking,
 * stamps `payout_credited_at = NOW()` and `credited_amount = expectedCredit`, and
 * writes an idempotent `wallet_transactions` audit marker (`REPAIR_PAYOUT:<trade_id>`)
 * so re-running can never double-credit any valid settlement.
 */
export async function repairMissedTradePayoutsAtomic(
  runTx: SqlTransactionRunner,
  options?: {
    dryRun?: boolean;
    limit?: number;
    userId?: string | null;
    accountId?: string | null;
  }
): Promise<{
  ok: true;
  dryRun: boolean;
  scannedCount: number;
  candidateCount: number;
  repairedCount: number;
  totalShortfallCredited: number;
  items: Array<{
    tradeId: string;
    legacyTradeId: string | null;
    accountId: string;
    accountType: string;
    status: string;
    stake: number;
    expectedCredit: number;
    creditedAmount: number;
    shortfall: number;
    reason: string;
    repaired: boolean;
    newBalance: number | null;
  }>;
}> {
  const dryRun = options?.dryRun !== false;
  const limit = Math.max(1, Math.min(500, Math.floor(Number(options?.limit ?? 200))));
  const filterUserId = options?.userId ? String(options.userId).trim() : null;
  const filterAccountId = options?.accountId ? String(options.accountId).trim() : null;

  return runTx(async (q) => {
    const candidateRows = await q(
      `SELECT
         t.id,
         t.legacy_trade_id,
         t.account_id,
         t.user_id,
         t.status,
         t.stake_amount,
         t.locked_stake,
         t.payout_rate,
         t.profit_loss,
         t.credited_amount,
         t.payout_credited_at,
         ta.account_type,
         ta.legacy_account_id,
         ta.balance AS account_balance,
         ta.initial_balance AS account_initial_balance,
         th.payout_amount AS legacy_payout_amount,
         up.id AS legacy_user_id,
         EXISTS (
           SELECT 1 FROM wallet_transactions wt
           WHERE wt.tx_hash = ('REPAIR_PAYOUT:' || t.id::text)
         ) AS has_repair_row
       FROM trades t
       JOIN trading_accounts ta ON ta.id = t.account_id
       LEFT JOIN users u ON u.id = t.user_id
       LEFT JOIN user_profiles up ON LOWER(up.email) = LOWER(u.email)
       LEFT JOIN trade_history th ON th.id = t.legacy_trade_id
       WHERE LOWER(COALESCE(t.status, '')) IN ('won', 'win', 'draw', 'tie', 'cancelled')
         AND t.payout_credited_at IS NULL
         AND ($1::text IS NULL OR t.user_id::text = $1 OR up.id = $1)
         AND ($2::text IS NULL OR t.account_id::text = $2 OR ta.legacy_account_id = $2)
       ORDER BY COALESCE(t.settled_at, t.closed_at, t.opened_at) ASC
       LIMIT $3`,
      [filterUserId, filterAccountId, limit]
    ).catch(() => []);

    const items: Array<{
      tradeId: string;
      legacyTradeId: string | null;
      accountId: string;
      accountType: string;
      status: string;
      stake: number;
      expectedCredit: number;
      creditedAmount: number;
      shortfall: number;
      reason: string;
      repaired: boolean;
      newBalance: number | null;
    }> = [];

    let repairedCount = 0;
    let totalShortfallCredited = 0;

    for (const row of candidateRows) {
      const evaluation = evaluateMissedPayoutCandidate({
        id: String(row.id),
        status: row.status,
        stakeAmount: Number(row.stake_amount ?? 0),
        lockedStake: row.locked_stake !== null && row.locked_stake !== undefined ? Number(row.locked_stake) : null,
        payoutRate: Number(row.payout_rate ?? 0.92),
        profitLoss: row.profit_loss !== null && row.profit_loss !== undefined ? Number(row.profit_loss) : null,
        creditedAmount: row.credited_amount !== null && row.credited_amount !== undefined ? Number(row.credited_amount) : null,
        payoutCreditedAt: row.payout_credited_at || null,
        legacyPayoutAmount:
          row.legacy_payout_amount !== null && row.legacy_payout_amount !== undefined
            ? Number(row.legacy_payout_amount)
            : null,
        hasRepairLedgerRow: Boolean(row.has_repair_row),
      });

      if (!evaluation.missed || evaluation.shortfall <= 0) continue;

      let repaired = false;
      let newBalance: number | null = null;
      const acctType = String(row.account_type || "self_capital");
      const legacyAcctId = String(row.legacy_account_id || row.account_id);
      const legacyUserId = row.legacy_user_id ? String(row.legacy_user_id) : "";

      if (!dryRun) {
        const lockedTrade = await q(
          `SELECT id, payout_credited_at FROM trades WHERE id = $1::uuid FOR UPDATE`,
          [row.id]
        );
        if (lockedTrade[0] && !lockedTrade[0].payout_credited_at) {
          const alreadyRepaired = await q(
            `SELECT id FROM wallet_transactions WHERE tx_hash = $1 LIMIT 1`,
            [`REPAIR_PAYOUT:${row.id}`]
          );
          if (!alreadyRepaired[0]) {
            await q(`SELECT id FROM trading_accounts WHERE id = $1::uuid FOR UPDATE`, [row.account_id]);
            const acctRes = await q(
              `UPDATE trading_accounts
               SET balance = ROUND((balance + $1)::numeric, 2), updated_at = NOW()
               WHERE id = $2::uuid
               RETURNING balance`,
              [evaluation.shortfall, row.account_id]
            );
            newBalance = acctRes[0] ? roundMoney2(Number(acctRes[0].balance)) : null;

            await q(
              `UPDATE trades
               SET credited_amount = $1,
                   payout_credited_at = NOW(),
                   settled_at = COALESCE(settled_at, closed_at, NOW())
               WHERE id = $2::uuid`,
              [evaluation.expectedCredit, row.id]
            );

            if (newBalance !== null && legacyUserId) {
              if (acctType === "demo") {
                await q("UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2", [newBalance, legacyUserId]);
                await q("UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2", [newBalance, legacyUserId]);
              } else if (acctType === "self_capital") {
                await q("UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2", [newBalance, legacyUserId]);
                await q("UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2", [newBalance, legacyUserId]);
              } else {
                await q(
                  "UPDATE funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3",
                  [newBalance, legacyAcctId, legacyUserId]
                );
                await q("UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2", [newBalance, legacyUserId]);
              }
            }

            if (row.legacy_trade_id && legacyUserId) {
              await q(
                `UPDATE trade_history
                 SET payout_amount = $1, credited_amount = $1, payout_credited_at = NOW()
                 WHERE id = $2 AND user_id = $3`,
                [evaluation.expectedCredit, String(row.legacy_trade_id), legacyUserId]
              ).catch(() => {});
            }

            await q(
              `INSERT INTO wallet_transactions (
                user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
                account_type, legacy_user_id, created_at, updated_at
              ) VALUES (
                $1::uuid, $2::uuid, 'trade_pnl', 'REPAIR', $3, $4, 'completed', $5,
                $6, $7, NOW(), NOW()
              )`,
              [
                row.user_id,
                row.account_id,
                `REPAIR_PAYOUT:${row.id}`,
                evaluation.shortfall,
                `Missed payout repair for ${evaluation.status.toUpperCase()} trade ${row.legacy_trade_id || row.id} (+$${evaluation.shortfall.toFixed(2)})`,
                acctType,
                legacyUserId || null,
              ]
            );

            repaired = true;
            repairedCount += 1;
            totalShortfallCredited = roundMoney2(totalShortfallCredited + evaluation.shortfall);
          }
        }
      } else {
        totalShortfallCredited = roundMoney2(totalShortfallCredited + evaluation.shortfall);
      }

      items.push({
        tradeId: String(row.id),
        legacyTradeId: row.legacy_trade_id ? String(row.legacy_trade_id) : null,
        accountId: legacyAcctId,
        accountType: acctType,
        status: evaluation.status,
        stake: evaluation.stake,
        expectedCredit: evaluation.expectedCredit,
        creditedAmount: evaluation.creditedAmount,
        shortfall: evaluation.shortfall,
        reason: evaluation.reason,
        repaired,
        newBalance,
      });
    }

    return {
      ok: true,
      dryRun,
      scannedCount: candidateRows.length,
      candidateCount: items.length,
      repairedCount,
      totalShortfallCredited,
      items,
    };
  });
}

export async function listUserTradesFromNeon(
  runQuery: SqlQueryFn,
  userProfile: Record<string, any>,
  accountId?: string
) {
  const canonicalRows = await runQuery(
    `SELECT t.*, ta.account_type, ta.legacy_account_id
     FROM trades t
     JOIN users u ON u.id = t.user_id
     LEFT JOIN trading_accounts ta ON ta.id = t.account_id
     WHERE LOWER(u.email) = LOWER($1)
     ORDER BY t.opened_at DESC
     LIMIT 200`,
    [String(userProfile.email || "")]
  ).catch(() => []);

  const legacyRows = await runQuery(
    `SELECT * FROM trade_history WHERE user_id = $1 ORDER BY opened_at DESC LIMIT 200`,
    [String(userProfile.id || "")]
  ).catch(() => []);

  const seen = new Set<string>();
  const combined: any[] = [];

  for (const r of canonicalRows) {
    const id = String(r.legacy_trade_id || r.id);
    seen.add(id);
    const resolvedAcctId = String(r.legacy_account_id || r.account_id || "");
    if (accountId && resolvedAcctId !== accountId && String(r.account_id) !== accountId) {
      continue;
    }
    const normStatus = normalizeTradeStatus(r.status);
    const stake = roundMoney2(Number(r.locked_stake ?? r.stake_amount ?? 0));
    const payoutRate = normalizePayoutRate(r.payout_rate ?? 0.92);
    const payoutPct = Math.round(payoutRate * 100);
    const payoutAmount = computeExpectedTradePayout({
      status: normStatus,
      stake,
      payoutRate,
      potentialPayout: r.potential_payout !== null && r.potential_payout !== undefined ? Number(r.potential_payout) : null,
    });
    const canonicalExitPrice =
      r.exit_price !== null && r.exit_price !== undefined ? Number(r.exit_price) : undefined;
    const canonicalCredited =
      r.credited_amount !== null && r.credited_amount !== undefined
        ? roundMoney2(Number(r.credited_amount))
        : payoutAmount;
    const snapshot = resolvePersistedTradeSettlementSnapshot({
      status: normStatus,
      direction: r.direction,
      strikePrice: Number(r.entry_price ?? 0),
      closePrice: canonicalExitPrice,
      investment: stake,
      payoutPercentage: payoutPct,
      payoutAmount,
      creditedAmount: canonicalCredited,
      potentialPayout: r.potential_payout !== null && r.potential_payout !== undefined ? Number(r.potential_payout) : null,
    });
    const persistedExpiresAtMs = r.expires_at ? new Date(r.expires_at).getTime() : undefined;
    const isRowOpen = normStatus === "open" || normStatus === "pending";
    const openedMs = r.opened_at ? new Date(r.opened_at).getTime() : Date.now();
    const rowDurationSec = Number(r.duration_seconds ?? 30);
    combined.push({
      id,
      canonicalId: String(r.id),
      accountId: resolvedAcctId,
      accountType: r.account_type || "self_capital",
      asset: r.asset_symbol,
      direction: normalizeTradeDirection(r.direction),
      strikePrice: Number(r.entry_price ?? 0),
      closePrice: canonicalExitPrice,
      settlementAdjustmentReason: snapshot.adjustmentReason,
      investment: stake,
      lockedStake: stake,
      payoutPercentage: payoutPct,
      payoutAmount: snapshot.grossPayout,
      creditedAmount: snapshot.grossPayout,
      pnl:
        r.profit_loss !== null && r.profit_loss !== undefined && Number(r.profit_loss) !== 0
          ? roundMoney2(Number(r.profit_loss))
          : snapshot.netPnl,
      netPnl:
        r.profit_loss !== null && r.profit_loss !== undefined && Number(r.profit_loss) !== 0
          ? roundMoney2(Number(r.profit_loss))
          : snapshot.netPnl,
      durationSeconds: rowDurationSec,
      status: normStatus,
      breachReason: r.breach_reason || undefined,
      startTime: openedMs,
      ...(persistedExpiresAtMs ? { expiresAt: persistedExpiresAtMs } : {}),
      endTime: isRowOpen
        ? persistedExpiresAtMs || openedMs + rowDurationSec * 1000
        : r.settled_at || r.closed_at
        ? new Date(r.settled_at || r.closed_at).getTime()
        : persistedExpiresAtMs || openedMs + rowDurationSec * 1000,
      settledAt: r.settled_at ? new Date(r.settled_at).toISOString() : r.closed_at ? new Date(r.closed_at).toISOString() : null,
    });
  }

  for (const r of legacyRows) {
    const id = String(r.id);
    if (seen.has(id)) continue;
    if (accountId && String(r.account_id) !== accountId) continue;
    const normStatus = normalizeTradeStatus(r.outcome);
    const legStake = roundMoney2(Number(r.locked_stake ?? r.stake_amount ?? 0));
    const legPct = Number(r.payout_percentage ?? 92);
    const legClose = r.close_price !== null && r.close_price !== undefined ? Number(r.close_price) : undefined;
    const legSnapshot = resolvePersistedTradeSettlementSnapshot({
      status: normStatus,
      direction: r.direction,
      strikePrice: Number(r.strike_price ?? 0),
      closePrice: legClose,
      investment: legStake,
      payoutPercentage: legPct,
      payoutAmount: r.payout_amount !== null && r.payout_amount !== undefined ? Number(r.payout_amount) : undefined,
      creditedAmount: r.credited_amount !== null && r.credited_amount !== undefined ? Number(r.credited_amount) : undefined,
    });
    combined.push({
      id,
      accountId: r.account_id,
      accountType: r.account_type,
      asset: r.symbol,
      direction: normalizeTradeDirection(r.direction),
      strikePrice: Number(r.strike_price ?? 0),
      closePrice: legClose,
      settlementAdjustmentReason: legSnapshot.adjustmentReason,
      investment: legStake,
      payoutPercentage: legPct,
      payoutAmount: legSnapshot.grossPayout,
      creditedAmount: legSnapshot.grossPayout,
      pnl:
        r.profit_loss !== null && r.profit_loss !== undefined && Number(r.profit_loss) !== 0
          ? roundMoney2(Number(r.profit_loss))
          : legSnapshot.netPnl,
      netPnl:
        r.profit_loss !== null && r.profit_loss !== undefined && Number(r.profit_loss) !== 0
          ? roundMoney2(Number(r.profit_loss))
          : legSnapshot.netPnl,
      durationSeconds: Number(r.duration_seconds ?? 30),
      status: normStatus,
      breachFlag: Boolean(r.breach_flag),
      breachReason: r.breach_reason || undefined,
      startTime: r.opened_at ? new Date(r.opened_at).getTime() : Date.now(),
      endTime: r.settled_at || r.closed_at
        ? new Date(r.settled_at || r.closed_at).getTime()
        : (r.opened_at ? new Date(r.opened_at).getTime() : Date.now()) + Number(r.duration_seconds ?? 30) * 1000,
      settledAt: r.settled_at ? new Date(r.settled_at).toISOString() : r.closed_at ? new Date(r.closed_at).toISOString() : null,
    });
  }

  combined.sort((a, b) => Number(b.startTime || 0) - Number(a.startTime || 0));
  return combined;
}

// ============================================================================
// 4. Atomic Withdrawals (`wallet_transactions` + `withdrawals` + 3-tier comm)
// ============================================================================

export async function createWithdrawalAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: Record<string, any>;
    accountId: string;
    accountTypeHint?: string;
    amount: number;
    walletAddress: string;
    twoFactorCode?: string | null;
    idempotencyKey?: string | null;
  }
) {
  const amount = roundMoney2(Number(params.amount));
  const walletAddress = String(params.walletAddress || "").trim();
  if (!params.accountId || !Number.isFinite(amount) || amount <= 0 || !walletAddress) {
    throw new LedgerBusinessError(400, "INVALID_WITHDRAWAL", "Missing required withdrawal parameters.");
  }

  const rawIdempKey = String(params.idempotencyKey || "").trim();

  return runTx(async (q) => {
    const profileRows = await q("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1 FOR UPDATE", [
      params.userProfile.id,
    ]);
    const userProfile = profileRows[0] || params.userProfile;
    if (String(userProfile.kyc_status || "").toLowerCase() !== "verified") {
      throw new LedgerBusinessError(
        403,
        "KYC_REQUIRED",
        "Please complete KYC verification before withdrawing."
      );
    }

    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const legacyUserId = String(userProfile.id);

    const idempRowId = rawIdempKey
      ? `WD-IDEMP-${(await hashSessionTokenSha256(`${legacyUserId}:${rawIdempKey}`)).slice(0, 32)}`
      : null;

    if (idempRowId) {
      const existingIdemp = await q(
        "SELECT reference_id, balance_after FROM transaction_history WHERE id = $1 LIMIT 1",
        [idempRowId]
      ).catch(() => []);
      const existingWdId = existingIdemp[0]?.reference_id ? String(existingIdemp[0].reference_id) : "";
      if (existingWdId) {
        const [wdExisting, wtExisting, splitExisting] = await Promise.all([
          q("SELECT * FROM withdrawals WHERE id = $1 LIMIT 1", [existingWdId]).catch(() => []),
          isValidUuid(existingWdId)
            ? q("SELECT * FROM wallet_transactions WHERE id = $1::uuid LIMIT 1", [existingWdId]).catch(() => [])
            : Promise.resolve([]),
          q(
            "SELECT ABS(amount) AS split_amt FROM transaction_history WHERE id = $1 OR (reference_id = $2 AND entry_type = 'company_profit_split') LIMIT 1",
            [`TX-SPLIT-${existingWdId}`, existingWdId]
          ).catch(() => []),
        ]);
        const wdRow = wdExisting[0] || { id: existingWdId, status: "pending", amount };
        const traderAmt = roundMoney2(Number(wdRow.amount ?? amount));
        const companySplitAmt = roundMoney2(Number(splitExisting[0]?.split_amt ?? 0));
        const resolvedAcctId = String(wdRow.account_id || params.accountId);
        const balAfter =
          existingIdemp[0]?.balance_after !== null && existingIdemp[0]?.balance_after !== undefined
            ? roundMoney2(Number(existingIdemp[0].balance_after))
            : null;
        return {
          ok: true,
          idempotentReplay: true,
          withdrawal: wdRow,
          walletTransaction: wtExisting[0] || null,
          resolvedAccountId: resolvedAcctId,
          updatedBalance: balAfter,
          traderPayoutAmount: traderAmt,
          companySplitAmount: companySplitAmt,
          totalAccountDeducted: roundMoney2(traderAmt + companySplitAmt),
          profitSplitSummary: null,
          affiliateCommissions: [],
        };
      }
    }

    // Enforce server-side 2FA using unified canonical state (`users` + `user_profiles`)
    const prof2faRows = await q(
      "SELECT is_2fa_enabled, totp_secret, updated_at FROM user_profiles WHERE id = $1 LIMIT 1",
      [legacyUserId]
    ).catch(() => []);
    const twoFaState = resolveAuthoritativeTwoFaFields(
      prof2faRows[0] || userProfile,
      canonicalUser
    );
    const twoFaSecret = String(
      canonicalUser.two_fa_secret || prof2faRows[0]?.totp_secret || userProfile.totp_secret || ""
    ).trim();
    if (twoFaState.two_fa_enabled && twoFaSecret) {
      const valid = await verifyTotpCode(String(params.twoFactorCode || ""), twoFaSecret, 1);
      if (!valid) {
        throw new LedgerBusinessError(
          400,
          "INVALID_2FA_CODE",
          "Valid 6-digit 2FA verification code required for withdrawal."
        );
      }
    }

    const hint = String(params.accountTypeHint || params.accountId || "").toLowerCase();
    const mappedType: "self_capital" | "live_funded" =
      hint.includes("self") || hint.includes("personal") || params.accountId.startsWith("BFT-LIVE")
        ? "self_capital"
        : "live_funded";

    const tradingAccount = await ensureCanonicalTradingAccount(q, {
      canonicalUserId,
      legacyUserId,
      accountId: params.accountId,
      accountType: mappedType,
    });
    if (!tradingAccount) {
      throw new LedgerBusinessError(404, "ACCOUNT_NOT_FOUND", "Withdrawal account not found.");
    }

    let totalAccountDebit = amount;
    let companyShare = 0;
    let fundedSplitSummary: FundedWithdrawalSplitResult | null = null;
    let fundedRow: Record<string, any> | null = null;

    if (mappedType === "live_funded") {
      const fundedRows = await q(
        `SELECT * FROM funded_accounts
         WHERE user_id = $1
           AND (id = $2 OR id = $3 OR ($4::uuid IS NOT NULL AND trading_account_uuid = $4::uuid))
         ORDER BY (id = $2) DESC
         LIMIT 1 FOR UPDATE`,
        [
          legacyUserId,
          String(tradingAccount.legacy_account_id || params.accountId),
          params.accountId,
          isValidUuid(String(tradingAccount.id)) ? String(tradingAccount.id) : null,
        ]
      ).catch(() => []);
      fundedRow = fundedRows[0] || null;

      if (
        isFundedAccountBreachedOrInactive(tradingAccount) ||
        (fundedRow && isFundedAccountBreachedOrInactive(fundedRow))
      ) {
        throw new LedgerBusinessError(
          403,
          "ACCOUNT_BREACHED",
          "Withdrawals are blocked on breached or inactive funded accounts."
        );
      }

      const rawBaseline = [
        fundedRow?.initial_balance,
        fundedRow?.account_size,
        tradingAccount.initial_balance,
      ].find((v) => v !== undefined && v !== null && Number.isFinite(Number(v)) && Number(v) > 0);
      const baselineBalance = roundMoney2(Number(rawBaseline ?? 0));
      const currentBalance = roundMoney2(
        Number(tradingAccount.balance ?? fundedRow?.balance ?? 0)
      );
      const profitSplitPct = Number(fundedRow?.profit_split_pct ?? 90);

      fundedSplitSummary = computeFundedWithdrawalSplit({
        baselineBalance,
        currentBalance,
        requestedAmount: amount,
        profitSplitPercent: profitSplitPct,
      });

      if (!fundedSplitSummary.valid) {
        throw new LedgerBusinessError(
          400,
          fundedSplitSummary.code || "INVALID_WITHDRAWAL",
          fundedSplitSummary.error || "Funded withdrawal exceeds eligible profit split."
        );
      }

      companyShare = fundedSplitSummary.companyShare;
      totalAccountDebit = fundedSplitSummary.totalAccountDebit;
    }

    const deducted = await q(
      `UPDATE trading_accounts
       SET balance = ROUND((balance - $1)::numeric, 2), updated_at = NOW()
       WHERE id = $2::uuid AND balance >= $1 AND status = 'active'
       RETURNING balance`,
      [totalAccountDebit, tradingAccount.id]
    );
    if (!deducted[0]) {
      if (mappedType === "live_funded" && isFundedAccountBreachedOrInactive(tradingAccount)) {
        throw new LedgerBusinessError(
          403,
          "ACCOUNT_BREACHED",
          "Withdrawals are blocked on breached or inactive funded accounts."
        );
      }
      throw new LedgerBusinessError(
        400,
        "INSUFFICIENT_BALANCE",
        `Insufficient balance ($${roundMoney2(Number(tradingAccount.balance ?? 0)).toFixed(2)}) for $${totalAccountDebit.toFixed(2)} withdrawal settlement.`
      );
    }

    const updatedBalance = roundMoney2(Number(deducted[0].balance));
    const resolvedLegacyAcctId = String(
      fundedRow?.id || tradingAccount.legacy_account_id || tradingAccount.id
    );

    if (mappedType === "self_capital") {
      await q(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
        [updatedBalance, legacyUserId]
      );
      await q(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, legacyUserId]
      );
    } else {
      await q(
        "UPDATE funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3",
        [updatedBalance, resolvedLegacyAcctId, legacyUserId]
      );
      await q("UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2", [
        updatedBalance,
        legacyUserId,
      ]);
    }

    // Authoritative `wallet_transactions` row (records trader's 90% payout amount)
    const wtRows = await q(
      `INSERT INTO wallet_transactions (
        user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
        account_type, package_name, wallet_address, legacy_user_id, created_at, updated_at
      ) VALUES (
        $1::uuid, $2::uuid, 'withdrawal', 'TRC20', NULL, $3, 'pending', $4,
        $5, 'USDT TRC-20 Withdrawal', $6, $7, NOW(), NOW()
      ) RETURNING *`,
      [
        canonicalUserId,
        tradingAccount.id,
        amount,
        companyShare > 0
          ? `Withdrawal request to ${walletAddress} (90% trader share: $${amount.toFixed(2)}; 10% company profit split swept: $${companyShare.toFixed(2)})`
          : `Withdrawal request to ${walletAddress}`,
        mappedType,
        walletAddress,
        legacyUserId,
      ]
    );
    const walletTx = wtRows[0];
    const wdId = String(walletTx.id);

    // Mirror into `withdrawals` with matching ID
    const wdRows = await q(
      `INSERT INTO withdrawals (
        id, user_id, account_type, account_id, amount, currency,
        wallet_or_method, tx_hash, status, created_at
      ) VALUES ($1, $2, $3, $4, $5, 'USDT', $6, NULL, 'pending', NOW())
      RETURNING *`,
      [
        wdId,
        legacyUserId,
        mappedType === "self_capital" ? "self_funded" : "funded",
        resolvedLegacyAcctId,
        amount,
        walletAddress,
      ]
    );

    // NOTE: Do NOT credit affiliate commission while withdrawal is `pending`.
    // 8% Funded Withdrawal commission is credited atomically inside `adminApproveWithdrawalAtomic`
    // ONLY when an admin approves/completes a Funded Account payout.
    const affiliateCommissions: any[] = [];

    const balanceAfterTraderDebit =
      companyShare > 0 ? roundMoney2(updatedBalance + companyShare) : updatedBalance;

    await q(
      `INSERT INTO transaction_history (
        id, user_id, account_type, account_id, entry_type,
        amount, balance_after, reference_id, note, created_at
      ) VALUES ($1, $2, $3, $4, 'withdrawal', $5, $6, $7, $8, NOW())
      ON CONFLICT (id) DO NOTHING`,
      [
        `TX-WD-${wdId}`,
        legacyUserId,
        mappedType,
        resolvedLegacyAcctId,
        -Math.abs(amount),
        balanceAfterTraderDebit,
        wdId,
        `Withdrawal request to ${walletAddress}`,
      ]
    ).catch(() => {});

    if (mappedType === "live_funded" && companyShare > 0) {
      await q(
        `INSERT INTO transaction_history (
          id, user_id, account_type, account_id, entry_type,
          amount, balance_after, reference_id, note, created_at
        ) VALUES ($1, $2, $3, $4, 'company_profit_split', $5, $6, $7, $8, NOW())
        ON CONFLICT (id) DO NOTHING`,
        [
          `TX-SPLIT-${wdId}`,
          legacyUserId,
          mappedType,
          resolvedLegacyAcctId,
          -Math.abs(companyShare),
          updatedBalance,
          wdId,
          `10% Company Profit Split swept on funded withdrawal ${wdId} (trader payout $${amount.toFixed(2)})`,
        ]
      ).catch(() => {});
    }

    if (idempRowId) {
      await q(
        `INSERT INTO transaction_history (
          id, user_id, account_type, account_id, entry_type,
          amount, balance_after, reference_id, note, created_at
        ) VALUES ($1, $2, $3, $4, 'withdrawal_idempotency', 0, $5, $6, $7, NOW())
        ON CONFLICT (id) DO NOTHING`,
        [
          idempRowId,
          legacyUserId,
          mappedType,
          resolvedLegacyAcctId,
          updatedBalance,
          wdId,
          `Idempotency record for withdrawal ${wdId}`,
        ]
      ).catch(() => {});
    }

    return {
      ok: true,
      withdrawal: wdRows[0] || { id: wdId, status: "pending", amount },
      walletTransaction: walletTx,
      resolvedAccountId: resolvedLegacyAcctId,
      updatedBalance,
      traderPayoutAmount: amount,
      companySplitAmount: companyShare,
      totalAccountDeducted: totalAccountDebit,
      profitSplitSummary: fundedSplitSummary,
      affiliateCommissions,
    };
  });
}

async function resolveAndRefundPendingWithdrawalTx(
  q: SqlQueryFn,
  params: {
    withdrawalId: string;
    targetStatus: "cancelled" | "declined";
    ownerUserId?: string;
    notePrefix: string;
  }
) {
  const wdId = String(params.withdrawalId || "").trim();
  const rows = params.ownerUserId
    ? await q(
        `UPDATE withdrawals
         SET status = $1, processed_at = NOW()
         WHERE id = $2 AND user_id = $3 AND status = 'pending'
         RETURNING *`,
        [params.targetStatus, wdId, params.ownerUserId]
      )
    : await q(
        `UPDATE withdrawals
         SET status = $1, processed_at = NOW()
         WHERE id = $2 AND status = 'pending'
         RETURNING *`,
        [params.targetStatus, wdId]
      );

  if (!rows[0]) {
    throw new LedgerBusinessError(
      400,
      "WD_NOT_PENDING",
      "Pending withdrawal not found or already processed."
    );
  }

  const wd = rows[0];
  const traderRefund = roundMoney2(Math.max(0, Number(wd.amount ?? 0)));
  const splitRows = await q(
    `SELECT ABS(amount) AS split_amt
     FROM transaction_history
     WHERE (id = $1 OR (reference_id = $2 AND entry_type = 'company_profit_split'))
     LIMIT 1`,
    [`TX-SPLIT-${wdId}`, wdId]
  ).catch(() => []);
  const companyRefund = roundMoney2(Math.max(0, Number(splitRows[0]?.split_amt ?? 0)));
  const totalRefund = roundMoney2(traderRefund + companyRefund);

  let wtAccountUuid: string | null = null;
  if (isValidUuid(wdId)) {
    const wt = await q(
      "UPDATE wallet_transactions SET status = 'cancelled', updated_at = NOW() WHERE id = $1::uuid AND status = 'pending' RETURNING account_id",
      [wdId]
    ).catch(() => []);
    if (wt[0]?.account_id) wtAccountUuid = String(wt[0].account_id);
  }

  let updatedBalance: number | null = null;
  const wdUserId = String(wd.user_id || params.ownerUserId || "");
  const isSelf =
    wd.account_type === "self_funded" ||
    wd.account_type === "self" ||
    wd.account_type === "self_capital" ||
    String(wd.account_id || "").startsWith("BFT-LIVE");

  if (totalRefund > 0) {
    if (wtAccountUuid) {
      const taRows = await q(
        "UPDATE trading_accounts SET balance = ROUND((balance + $1)::numeric, 2), updated_at = NOW() WHERE id = $2::uuid RETURNING balance",
        [totalRefund, wtAccountUuid]
      ).catch(() => []);
      if (taRows[0]?.balance !== undefined) {
        updatedBalance = roundMoney2(Number(taRows[0].balance));
      }
    } else if (wd.account_id) {
      const taRows = await q(
        "UPDATE trading_accounts SET balance = ROUND((balance + $1)::numeric, 2), updated_at = NOW() WHERE legacy_account_id = $2 RETURNING balance",
        [totalRefund, String(wd.account_id)]
      ).catch(() => []);
      if (taRows[0]?.balance !== undefined) {
        updatedBalance = roundMoney2(Number(taRows[0].balance));
      }
    }

    if (isSelf) {
      const s = await q(
        "UPDATE self_funded_accounts SET balance = ROUND((balance + $1)::numeric, 2), equity = ROUND((equity + $1)::numeric, 2), updated_at = NOW() WHERE user_id = $2 RETURNING balance",
        [totalRefund, wdUserId]
      );
      if (s[0]) {
        updatedBalance = roundMoney2(Number(s[0].balance));
        await q(
          "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
          [updatedBalance, wdUserId]
        );
      }
    } else {
      const f = await q(
        "UPDATE funded_accounts SET balance = ROUND((balance + $1)::numeric, 2), equity = ROUND((equity + $1)::numeric, 2), updated_at = NOW() WHERE id = $2 AND user_id = $3 RETURNING balance",
        [totalRefund, wd.account_id, wdUserId]
      );
      if (f[0]) {
        updatedBalance = roundMoney2(Number(f[0].balance));
        await q(
          "UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2",
          [updatedBalance, wdUserId]
        );
      }
    }

    await q(
      `INSERT INTO transaction_history (
        id, user_id, account_type, account_id, entry_type,
        amount, balance_after, reference_id, note, created_at
      ) VALUES ($1, $2, $3, $4, 'withdrawal_refund', $5, $6, $7, $8, NOW())
      ON CONFLICT (id) DO NOTHING`,
      [
        `TX-REFUND-${wdId}`,
        wdUserId,
        wd.account_type || (isSelf ? "self_funded" : "funded"),
        wd.account_id || null,
        traderRefund,
        companyRefund > 0 && updatedBalance !== null
          ? roundMoney2(updatedBalance - companyRefund)
          : updatedBalance,
        wdId,
        `${params.notePrefix} withdrawal ${wdId}`,
      ]
    ).catch(() => {});

    if (companyRefund > 0) {
      await q(
        `INSERT INTO transaction_history (
          id, user_id, account_type, account_id, entry_type,
          amount, balance_after, reference_id, note, created_at
        ) VALUES ($1, $2, $3, $4, 'company_profit_split_refund', $5, $6, $7, $8, NOW())
        ON CONFLICT (id) DO NOTHING`,
        [
          `TX-SPLIT-REFUND-${wdId}`,
          wdUserId,
          wd.account_type || "funded",
          wd.account_id || null,
          companyRefund,
          updatedBalance,
          wdId,
          `Reversed 10% Company Profit Split for ${params.targetStatus} withdrawal ${wdId}`,
        ]
      ).catch(() => {});
    }
  }

  return {
    ok: true,
    withdrawal: wd,
    refundedAmount: traderRefund,
    refundedCompanySplit: companyRefund,
    totalRefunded: totalRefund,
    updatedBalance,
  };
}

export async function cancelWithdrawalAtomic(
  runTx: SqlTransactionRunner,
  params: { userId: string; withdrawalId: string }
) {
  const userId = String(params.userId || "").trim();
  const wdId = String(params.withdrawalId || "").trim();
  if (!userId || !wdId) {
    throw new LedgerBusinessError(400, "INVALID_WITHDRAWAL_ID", "User ID and withdrawal ID are required.");
  }
  return runTx((q) =>
    resolveAndRefundPendingWithdrawalTx(q, {
      withdrawalId: wdId,
      targetStatus: "cancelled",
      ownerUserId: userId,
      notePrefix: "Refund for cancelled",
    })
  );
}

export async function adminDeclineWithdrawalAtomic(
  runTx: SqlTransactionRunner,
  params: { withdrawalId: string; adminUserId?: string; reason?: string }
) {
  const wdId = String(params.withdrawalId || "").trim();
  if (!wdId) {
    throw new LedgerBusinessError(400, "INVALID_WITHDRAWAL_ID", "Withdrawal ID is required.");
  }
  return runTx((q) =>
    resolveAndRefundPendingWithdrawalTx(q, {
      withdrawalId: wdId,
      targetStatus: "declined",
      notePrefix: params.reason ? `Declined (${params.reason}) refund for` : "Refund for declined",
    })
  );
}

/**
 * Atomically approves a pending withdrawal (`pending` -> `completed`),
 * credits 8% Funded Withdrawal commission ONLY when the payout is from a Funded Account
 * (never on `self_capital` withdrawals, and strictly idempotent on retries), and writes
 * the idempotent `withdrawal_success` personal notification inside the same transaction.
 */
export async function adminApproveWithdrawalAtomic(
  runTx: SqlTransactionRunner,
  params: { withdrawalId: string; adminUserId?: string }
) {
  const wdId = String(params.withdrawalId || "").trim();
  if (!wdId) {
    throw new LedgerBusinessError(400, "INVALID_WITHDRAWAL_ID", "Withdrawal ID is required.");
  }

  return runTx(async (q) => {
    const updated = await q(
      "UPDATE withdrawals SET status = 'completed', processed_at = NOW() WHERE id = $1 AND status = 'pending' RETURNING *",
      [wdId]
    );
    if (!updated[0]) {
      throw new LedgerBusinessError(400, "PENDING_WITHDRAWAL_NOT_FOUND", "Pending withdrawal not found.");
    }
    const wdRow = updated[0];

    if (isValidUuid(wdId)) {
      await q(
        "UPDATE wallet_transactions SET status = 'completed', updated_at = NOW() WHERE id = $1::uuid",
        [wdId]
      ).catch(() => {});
    }

    // Credit 8% Funded Withdrawal commission ONLY when a Funded Account withdrawal is approved/completed
    let affiliateCommission: Record<string, any> | null = null;
    const rawAccountType = String(wdRow.account_type || "").trim().toLowerCase();
    const wdAmount = roundMoney2(Number(wdRow.amount ?? 0));
    if (isFundedAccountType(rawAccountType) && wdAmount > 0 && wdRow.user_id) {
      const commRes = await creditAffiliateCommissionRuleTx(q, {
        sourceType: "funded_withdrawal",
        sourceId: String(wdRow.id || wdId),
        sourceUserId: String(wdRow.user_id),
        sourceLegacyUserId: String(wdRow.user_id),
        sourceTxId: isValidUuid(wdId) ? wdId : null,
        baseAmount: wdAmount,
        accountType: rawAccountType,
        status: "completed",
        noteSuffix: `Withdrawal ${String(wdRow.id || wdId).slice(0, 12)}`,
      });
      affiliateCommission = commRes.commission;
    }

    if (wdRow?.user_id) {
      await insertUserNotificationIdempotent(
        q,
        buildWithdrawalSuccessNotificationPayload({
          userId: String(wdRow.user_id),
          amountUsd: wdAmount,
          accountType: wdRow.account_type ? String(wdRow.account_type) : "self_capital",
          withdrawalId: String(wdRow.id || wdId),
          destination: wdRow.wallet_or_method ? String(wdRow.wallet_or_method) : null,
        })
      ).catch(() => {});
    }

    return {
      ok: true,
      withdrawal: wdRow,
      affiliateCommission,
      message: "Withdrawal marked as completed.",
    };
  });
}

// ============================================================================
// 5. Bonus Credits (`BFT100`, `bonus_history`, `wallet_transactions`)
// ============================================================================

async function applyBonusCreditTx(
  q: SqlQueryFn,
  params: {
    canonicalUserId: string;
    legacyUserId: string;
    bonusCode: string;
    depositAmount: number;
    referenceId?: string | null;
  }
) {
  const code = String(params.bonusCode || "").trim().toUpperCase();
  if (code !== "BFT100") return null;

  const profRows = await q(
    "SELECT id, has_used_bft100, bonus_balance FROM user_profiles WHERE id = $1 LIMIT 1 FOR UPDATE",
    [params.legacyUserId]
  );
  if (!profRows[0] || profRows[0].has_used_bft100) return null;

  const dep = roundMoney2(Number(params.depositAmount));
  if (dep < BFT_BONUS_RULES.BFT100.minDepositUsd) return null;

  const bonusAmount = roundMoney2(
    Math.min(dep * BFT_BONUS_RULES.BFT100.matchPct, BFT_BONUS_RULES.BFT100.maxBonusUsd)
  );
  const turnoverReq = roundMoney2(bonusAmount * BFT_BONUS_RULES.BFT100.turnoverMultiplier);

  const updated = await q(
    `UPDATE user_profiles
     SET bonus_balance = COALESCE(bonus_balance, 0) + $1,
         total_turnover_required = COALESCE(total_turnover_required, 0) + $2,
         has_used_bft100 = TRUE,
         updated_at = NOW()
     WHERE id = $3
     RETURNING bonus_balance, total_turnover_required`,
    [bonusAmount, turnoverReq, params.legacyUserId]
  );

  await q(
    `INSERT INTO bonus_history (
      user_id, legacy_user_id, bonus_code, deposit_amount, bonus_amount,
      turnover_required, status, reference_id, created_at
    ) VALUES ($1::uuid, $2, $3, $4, $5, $6, 'credited', $7, NOW())`,
    [
      params.canonicalUserId,
      params.legacyUserId,
      code,
      dep,
      bonusAmount,
      turnoverReq,
      params.referenceId || null,
    ]
  );

  await q(
    `INSERT INTO wallet_transactions (
      user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
      account_type, package_name, legacy_user_id, created_at, updated_at
    ) VALUES (
      $1::uuid, NULL, 'bonus', 'BONUS', $2, $3, 'completed', $4,
      'bonus', 'BFT100 100% Deposit Bonus', $5, NOW(), NOW()
    )`,
    [
      params.canonicalUserId,
      params.referenceId || `BFT100-${Date.now().toString(36).toUpperCase()}`,
      bonusAmount,
      `BFT100 100% bonus on $${dep.toFixed(2)} deposit (turnover req $${turnoverReq.toFixed(2)})`,
      params.legacyUserId,
    ]
  ).catch(() => {});

  return {
    bonusCode: code,
    bonusAmount,
    turnoverRequired: turnoverReq,
    newBonusBalance: roundMoney2(Number(updated[0]?.bonus_balance ?? bonusAmount)),
  };
}

export async function claimBonusAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: Record<string, any>;
    bonusCode: string;
    depositAmount: number;
  }
) {
  const code = String(params.bonusCode || "").trim().toUpperCase();
  if (code !== "BFT100") {
    throw new LedgerBusinessError(400, "INVALID_BONUS_CODE", `Bonus code "${code}" is not valid.`);
  }
  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const result = await applyBonusCreditTx(q, {
      canonicalUserId: String(canonicalUser.id),
      legacyUserId: String(params.userProfile.id),
      bonusCode: code,
      depositAmount: params.depositAmount,
    });
    if (!result) {
      throw new LedgerBusinessError(
        400,
        "BONUS_NOT_ELIGIBLE",
        "BFT100 bonus has already been claimed or deposit amount is below the $10 minimum."
      );
    }
    return { ok: true, ...result };
  });
}

// ============================================================================
// 6. Server-Side 2FA Management (`users.two_fa_enabled`, `users.two_fa_secret`, `two_fa_verified_at`)
// ============================================================================

export async function readAuthoritativeTwoFaStatus(
  runQuery: SqlQueryFn,
  userProfile: Record<string, any>
) {
  const profileId = String(userProfile?.id || "").trim();
  const email = String(userProfile?.email || "").trim().toLowerCase();
  const [profRows, canonicalRows] = await Promise.all([
    profileId
      ? runQuery("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1", [profileId]).catch(() => [])
      : Promise.resolve([]),
    email
      ? runQuery("SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1", [email]).catch(() => [])
      : Promise.resolve([]),
  ]);
  const prof = profRows[0] || userProfile;
  const canonical = canonicalRows[0] || null;
  const resolved = resolveAuthoritativeTwoFaFields(prof, canonical);

  // Opportunistic self-heal when `users` and `user_profiles` drifted
  const canonicalEnabled = Boolean(canonical?.two_fa_enabled);
  const profileEnabled = Boolean(prof?.is_2fa_enabled);
  if (canonical?.id && prof?.id && canonicalEnabled !== profileEnabled) {
    const syncSecret = String(canonical.two_fa_secret || prof.totp_secret || "").trim() || null;
    await runQuery(
      "UPDATE users SET two_fa_enabled = $1, two_fa_secret = COALESCE($2, two_fa_secret), updated_at = NOW() WHERE id = $3::uuid",
      [resolved.two_fa_enabled, syncSecret, canonical.id]
    ).catch(() => {});
    await runQuery(
      "UPDATE user_profiles SET is_2fa_enabled = $1, totp_secret = COALESCE($2, totp_secret), updated_at = NOW() WHERE id = $3",
      [resolved.two_fa_enabled, syncSecret, prof.id]
    ).catch(() => {});
  }

  return resolved;
}

export async function setupUser2faAtomic(
  runTx: SqlTransactionRunner,
  userProfile: Record<string, any>
) {
  const secret = generateBase32Secret(32);
  const emailLabel = encodeURIComponent(String(userProfile.email || "trader@bft.io").trim().toLowerCase());
  const otpauthUrl = `otpauth://totp/Binaryfundedtrader:${emailLabel}?secret=${secret}&issuer=Binaryfundedtrader`;

  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    const profRows = await q(
      "SELECT * FROM user_profiles WHERE id = $1 LIMIT 1",
      [userProfile.id]
    );
    const prof = profRows[0] || userProfile;
    await q(
      "UPDATE users SET two_fa_secret = $1, updated_at = NOW() WHERE id = $2::uuid",
      [secret, canonicalUser.id]
    );
    await q(
      "UPDATE user_profiles SET totp_secret = $1, updated_at = NOW() WHERE id = $2",
      [secret, userProfile.id]
    );
    const state = resolveAuthoritativeTwoFaFields(
      { ...prof, totp_secret: secret },
      { ...canonicalUser, two_fa_secret: secret }
    );
    return {
      ok: true,
      secret,
      otpauthUrl,
      otpauth_url: otpauthUrl,
      ...state,
    };
  });
}

export async function verifyAndEnable2faAtomic(
  runTx: SqlTransactionRunner,
  params: { userProfile: Record<string, any>; code: string }
) {
  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const profRows = await q(
      "SELECT totp_secret FROM user_profiles WHERE id = $1 LIMIT 1",
      [params.userProfile.id]
    );
    const secret = String(canonicalUser.two_fa_secret || profRows[0]?.totp_secret || "").trim();
    if (!secret) {
      throw new LedgerBusinessError(
        400,
        "2FA_NOT_INITIALIZED",
        "2FA secret not found. Please start 2FA setup first."
      );
    }
    const valid = await verifyTotpCode(params.code, secret, 1);
    if (!valid) {
      throw new LedgerBusinessError(
        400,
        "INVALID_2FA_CODE",
        "Invalid 6-digit verification code. Please check your authenticator app."
      );
    }
    const verifiedAtIso = new Date().toISOString();
    try {
      await q(
        "UPDATE users SET two_fa_enabled = TRUE, two_fa_secret = $1, two_fa_verified_at = $2::timestamptz, updated_at = NOW() WHERE id = $3::uuid",
        [secret, verifiedAtIso, canonicalUser.id]
      );
    } catch {
      await q(
        "UPDATE users SET two_fa_enabled = TRUE, two_fa_secret = $1, updated_at = NOW() WHERE id = $2::uuid",
        [secret, canonicalUser.id]
      );
    }
    try {
      await q(
        "UPDATE user_profiles SET is_2fa_enabled = TRUE, totp_secret = $1, two_fa_verified_at = $2::timestamptz, updated_at = NOW() WHERE id = $3",
        [secret, verifiedAtIso, params.userProfile.id]
      );
    } catch {
      await q(
        "UPDATE user_profiles SET is_2fa_enabled = TRUE, totp_secret = $1, updated_at = NOW() WHERE id = $2",
        [secret, params.userProfile.id]
      );
    }
    return {
      ok: true,
      two_fa_enabled: true,
      is2faEnabled: true,
      twoFactorEnabled: true,
      two_fa_configured: true,
      hasSecret: true,
      two_fa_verified_at: verifiedAtIso,
      twoFaVerifiedAt: verifiedAtIso,
    };
  });
}

export async function disableUser2faAtomic(
  runTx: SqlTransactionRunner,
  params: { userProfile: Record<string, any>; code?: string | null }
) {
  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const profRows = await q(
      "SELECT is_2fa_enabled, totp_secret, updated_at FROM user_profiles WHERE id = $1 LIMIT 1",
      [params.userProfile.id]
    );
    const state = resolveAuthoritativeTwoFaFields(profRows[0] || params.userProfile, canonicalUser);
    const secret = String(canonicalUser.two_fa_secret || profRows[0]?.totp_secret || "").trim();
    if (state.two_fa_enabled && secret && params.code) {
      const valid = await verifyTotpCode(params.code, secret, 1);
      if (!valid) {
        throw new LedgerBusinessError(400, "INVALID_2FA_CODE", "Invalid 2FA code.");
      }
    }
    try {
      await q(
        "UPDATE users SET two_fa_enabled = FALSE, two_fa_secret = NULL, two_fa_verified_at = NULL, updated_at = NOW() WHERE id = $1::uuid",
        [canonicalUser.id]
      );
    } catch {
      await q(
        "UPDATE users SET two_fa_enabled = FALSE, two_fa_secret = NULL, updated_at = NOW() WHERE id = $1::uuid",
        [canonicalUser.id]
      );
    }
    try {
      await q(
        "UPDATE user_profiles SET is_2fa_enabled = FALSE, totp_secret = NULL, two_fa_verified_at = NULL, updated_at = NOW() WHERE id = $1",
        [params.userProfile.id]
      );
    } catch {
      await q(
        "UPDATE user_profiles SET is_2fa_enabled = FALSE, totp_secret = NULL, updated_at = NOW() WHERE id = $1",
        [params.userProfile.id]
      );
    }
    return {
      ok: true,
      two_fa_enabled: false,
      is2faEnabled: false,
      twoFactorEnabled: false,
      two_fa_configured: false,
      hasSecret: false,
      two_fa_verified_at: null,
      twoFaVerifiedAt: null,
    };
  });
}

// ============================================================================
// 7. Unified Payment History (Deposits, Withdrawals, Plans, Bonus, Commissions)
// ============================================================================

export async function listUnifiedPaymentHistoryFromNeon(
  runQuery: SqlQueryFn,
  userProfile: Record<string, any>,
  filterType?: string
) {
  const email = String(userProfile.email || "").trim();
  const userId = String(userProfile.id || "").trim();

  const [walletTx, npInvoices, bonusRows, legacyTx] = await Promise.all([
    runQuery(
      `SELECT wt.*,
              npi.order_id,
              COALESCE(npi.provider_payment_id, npi.payment_id) AS provider_payment_id,
              COALESCE(NULLIF(LOWER(npi.provider), ''), CASE WHEN npi.id IS NOT NULL OR wt.tx_hash ILIKE 'NOWPAYMENTS:%' THEN 'nowpayments' ELSE NULL END) AS provider,
              npi.pay_currency,
              npi.pay_amount,
              npi.price_amount,
              COALESCE(npi.provider_status, npi.payment_status) AS provider_status
       FROM wallet_transactions wt
       LEFT JOIN users u ON u.id = wt.user_id
       LEFT JOIN nowpayments_invoices npi
         ON (npi.wallet_tx_id = wt.id OR (wt.tx_hash ILIKE 'NOWPAYMENTS:%' AND (npi.payment_id = SUBSTRING(wt.tx_hash FROM 13) OR npi.provider_payment_id = SUBSTRING(wt.tx_hash FROM 13))))
       WHERE wt.legacy_user_id = $1
          OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2))
       ORDER BY wt.created_at DESC
       LIMIT 200`,
      [userId, email]
    ).catch(() =>
      runQuery(
        `SELECT wt.*
         FROM wallet_transactions wt
         LEFT JOIN users u ON u.id = wt.user_id
         WHERE wt.legacy_user_id = $1 OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2))
         ORDER BY wt.created_at DESC
         LIMIT 200`,
        [userId, email]
      ).catch(() => [])
    ),
    runQuery(
      `SELECT npi.*, u.email AS user_email
       FROM nowpayments_invoices npi
       LEFT JOIN users u ON u.id = npi.user_id
       WHERE npi.legacy_user_id = $1
          OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2))
       ORDER BY npi.created_at DESC
       LIMIT 200`,
      [userId, email]
    ).catch(() => []),
    runQuery(
      `SELECT bh.*
       FROM bonus_history bh
       LEFT JOIN users u ON u.id = bh.user_id
       WHERE bh.legacy_user_id = $1 OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2))
       ORDER BY bh.created_at DESC
       LIMIT 50`,
      [userId, email]
    ).catch(() => []),
    runQuery(
      `SELECT * FROM transaction_history WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200`,
      [userId]
    ).catch(() => []),
  ]);

  const seen = new Set<string>();
  const seenOrderIds = new Set<string>();
  const seenPaymentIds = new Set<string>();
  const items: any[] = [];

  for (const w of walletTx) {
    const key = String(w.id);
    seen.add(key);
    const norm = normalizeUnifiedPaymentRow(w);
    if (norm.order_id) seenOrderIds.add(String(norm.order_id));
    if (norm.provider_payment_id) seenPaymentIds.add(String(norm.provider_payment_id));
    items.push(norm);
  }
  for (const inv of npInvoices) {
    const invWalletTxId = inv.wallet_tx_id ? String(inv.wallet_tx_id) : "";
    const invOrderId = inv.order_id ? String(inv.order_id) : "";
    const invPaymentId = String(inv.provider_payment_id || inv.payment_id || "");
    if (
      (invWalletTxId && seen.has(invWalletTxId)) ||
      (invOrderId && seenOrderIds.has(invOrderId)) ||
      (invPaymentId && seenPaymentIds.has(invPaymentId)) ||
      seen.has(String(inv.id))
    ) {
      continue;
    }
    seen.add(String(inv.id));
    if (invOrderId) seenOrderIds.add(invOrderId);
    if (invPaymentId) seenPaymentIds.add(invPaymentId);
    items.push(
      normalizeUnifiedPaymentRow({
        id: invWalletTxId || String(inv.id),
        tx_type: "deposit",
        provider: "nowpayments",
        amount: inv.price_amount,
        price_amount: inv.price_amount,
        pay_amount: inv.pay_amount,
        pay_currency: inv.pay_currency,
        currency: inv.price_currency || "USD",
        network: formatCryptoNetworkLabel(inv.pay_currency || "USDT (TRC-20)"),
        tx_hash: invPaymentId ? `NOWPAYMENTS:${invPaymentId}` : null,
        provider_payment_id: invPaymentId || null,
        payment_id: invPaymentId || null,
        order_id: invOrderId || null,
        provider_status: inv.provider_status || inv.payment_status || "waiting",
        wallet_address: inv.pay_address || null,
        account_type: inv.account_type || "self_capital",
        account_id: inv.account_id || null,
        package_name: inv.package_name || null,
        notes: inv.package_name || (invOrderId ? `Order: ${invOrderId}` : ""),
        status: inv.status || inv.payment_status || "pending",
        created_at: inv.created_at,
      })
    );
  }
  for (const b of bonusRows) {
    const ref = String(b.reference_id || b.id);
    if (seen.has(ref)) continue;
    items.push(
      normalizeUnifiedPaymentRow({
        id: String(b.id),
        tx_type: "bonus",
        amount: b.bonus_amount,
        network: "BONUS",
        tx_hash: b.bonus_code,
        notes: `${b.bonus_code} bonus credited (turnover $${roundMoney(Number(b.turnover_required ?? 0)).toFixed(2)})`,
        status: b.status || "credited",
        created_at: b.created_at,
      })
    );
  }
  for (const t of legacyTx) {
    const entryType = String(t.entry_type || "").toLowerCase();
    if (
      entryType === "company_profit_split" ||
      entryType === "company_profit_split_refund" ||
      entryType === "withdrawal_idempotency" ||
      entryType === "withdrawal_refund"
    ) {
      continue;
    }
    const ref = String(t.reference_id || t.id);
    if (seen.has(ref)) continue;
    items.push(
      normalizeUnifiedPaymentRow({
        id: String(t.id),
        tx_type: t.entry_type,
        amount: Math.abs(Number(t.amount ?? 0)),
        network: t.account_type || "USD",
        tx_hash: t.reference_id,
        notes: t.note,
        status: "completed",
        created_at: t.created_at,
      })
    );
  }

  items.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  const cleanFilter = String(filterType || "").trim().toLowerCase();
  if (cleanFilter && cleanFilter !== "all") {
    return items.filter((item) => item.tx_type === cleanFilter);
  }
  return items;
}

/**
 * Persists an active session record (storing only SHA-256 token hash) in `user_sessions`.
 */
export async function recordNeonUserSession(
  runQuery: SqlQueryFn,
  params: {
    userId: string;
    email: string;
    token: string;
    rememberMe: boolean;
    expiresAtMs: number;
    userAgent?: string | null;
    ipAddress?: string | null;
  }
): Promise<void> {
  if (!params.token || !params.userId || !params.email) return;
  try {
    const tokenHash = await hashSessionTokenSha256(params.token);
    const expiresIso = new Date(params.expiresAtMs || Date.now() + 86400_000).toISOString();
    const canonicalUser = await ensureCanonicalNeonUser(runQuery, {
      id: params.userId,
      email: params.email,
      full_name: params.email.split("@")[0] || "Trader",
    });
    const canonicalUserId = String(canonicalUser?.id || "");
    if (!isValidUuid(canonicalUserId)) return;

    await runQuery(
      `INSERT INTO user_sessions (user_id, session_token_hash, user_agent, ip_address, expires_at, created_at, last_seen_at)
       VALUES ($1::uuid, $2, $3, $4, $5::timestamptz, NOW(), NOW())
       ON CONFLICT (session_token_hash) DO UPDATE
       SET revoked_at = NULL, expires_at = EXCLUDED.expires_at, last_seen_at = NOW()`,
      [
        canonicalUserId,
        tokenHash,
        params.userAgent ? String(params.userAgent).slice(0, 280) : null,
        params.ipAddress ? String(params.ipAddress).slice(0, 64) : null,
        expiresIso,
      ]
    );
  } catch {
    // Non-blocking safeguard if table is temporarily unavailable
  }
}

/**
 * Marks a session token revoked inside `user_sessions` on logout.
 */
export async function revokeNeonUserSession(
  runQuery: SqlQueryFn,
  token: string | null | undefined
): Promise<void> {
  if (!token) return;
  try {
    const tokenHash = await hashSessionTokenSha256(token);
    await runQuery(
      `UPDATE user_sessions SET revoked_at = NOW(), last_seen_at = NOW() WHERE session_token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash]
    );
  } catch {
    // ignore
  }
}

/**
 * Returns true if a session token hash exists in `user_sessions` and is revoked or expired.
 */
export async function isNeonUserSessionRevoked(
  runQuery: SqlQueryFn,
  token: string | null | undefined
): Promise<boolean> {
  if (!token) return false;
  try {
    const tokenHash = await hashSessionTokenSha256(token);
    const rows = await runQuery(
      `SELECT revoked_at, expires_at FROM user_sessions WHERE session_token_hash = $1 LIMIT 1`,
      [tokenHash]
    );
    const row = rows[0];
    if (!row) return false;
    if (row.revoked_at) return true;
    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Reads persisted chart drawings for the authenticated user & asset symbol from Neon PostgreSQL.
 */
export async function getUserChartDrawingsFromNeon(
  runQuery: SqlQueryFn,
  params: {
    userProfile: { id: string; email?: string | null; full_name?: string | null; name?: string | null };
    symbol?: string | null;
  }
): Promise<{
  symbol: string;
  drawings: ChartDrawingObject[];
  updatedAtMs: number;
}> {
  const cleanSymbol = normalizeDrawingAssetScope(params.symbol);
  const canonicalUser = await ensureCanonicalNeonUser(runQuery, {
    id: params.userProfile.id,
    email: String(params.userProfile.email || ""),
    full_name: params.userProfile.full_name || params.userProfile.name || "Trader",
  });
  const canonicalUserId = String(canonicalUser?.id || "");
  if (!isValidUuid(canonicalUserId)) {
    return { symbol: cleanSymbol, drawings: [], updatedAtMs: 0 };
  }

  const rows = await runQuery(
    `SELECT symbol, drawings_json, updated_at_ms
     FROM user_chart_drawings
     WHERE user_id = $1::uuid AND symbol = $2
     LIMIT 1`,
    [canonicalUserId, cleanSymbol]
  ).catch(() => []);

  const row = rows[0];
  if (!row) {
    return { symbol: cleanSymbol, drawings: [], updatedAtMs: 0 };
  }

  let rawList: unknown = row.drawings_json;
  if (typeof rawList === "string") {
    try {
      rawList = JSON.parse(rawList);
    } catch {
      rawList = [];
    }
  }
  const cleanDrawings = sanitizeDrawingList(rawList);
  const updatedAtMs = Number(row.updated_at_ms ?? 0);
  return {
    symbol: cleanSymbol,
    drawings: cleanDrawings,
    updatedAtMs: Number.isFinite(updatedAtMs) && updatedAtMs > 0 ? Math.floor(updatedAtMs) : 0,
  };
}

/**
 * Atomically upserts sanitized chart drawings for an authenticated user + symbol
 * using a last-write-wins timestamp guard so stale devices never overwrite newer edits or Clear-All.
 */
export async function upsertUserChartDrawingsAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: { id: string; email?: string | null; full_name?: string | null; name?: string | null };
    symbol?: string | null;
    drawings: unknown;
    updatedAtMs?: number | null;
  }
): Promise<{
  symbol: string;
  drawings: ChartDrawingObject[];
  updatedAtMs: number;
}> {
  if (!Array.isArray(params.drawings)) {
    throw new LedgerBusinessError(400, "INVALID_DRAWINGS_PAYLOAD", "Drawings payload must be an array.");
  }
  const cleanSymbol = normalizeDrawingAssetScope(params.symbol);
  const sanitizedDrawings = sanitizeDrawingList(params.drawings);
  const nowMs = Date.now();
  const rawTs = Number(params.updatedAtMs ?? nowMs);
  const safeUpdatedAtMs =
    Number.isFinite(rawTs) && rawTs > 0
      ? Math.min(nowMs + 60_000, Math.floor(rawTs))
      : nowMs;

  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, {
      id: params.userProfile.id,
      email: String(params.userProfile.email || ""),
      full_name: params.userProfile.full_name || params.userProfile.name || "Trader",
    });
    const canonicalUserId = String(canonicalUser?.id || "");
    if (!isValidUuid(canonicalUserId)) {
      throw new LedgerBusinessError(401, "UNAUTHENTICATED", "Authenticated user account not found.");
    }

    await q(
      `CREATE TABLE IF NOT EXISTS user_chart_drawings (
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        drawings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_at_ms BIGINT NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, symbol)
      )`
    ).catch(() => {});

    const savedRows = await q(
      `INSERT INTO user_chart_drawings (user_id, symbol, drawings_json, updated_at_ms, updated_at)
       VALUES ($1::uuid, $2, $3::jsonb, $4::bigint, NOW())
       ON CONFLICT (user_id, symbol) DO UPDATE
         SET drawings_json = CASE
               WHEN user_chart_drawings.updated_at_ms <= EXCLUDED.updated_at_ms
                 THEN EXCLUDED.drawings_json
               ELSE user_chart_drawings.drawings_json
             END,
             updated_at_ms = GREATEST(user_chart_drawings.updated_at_ms, EXCLUDED.updated_at_ms),
             updated_at = NOW()
       RETURNING symbol, drawings_json, updated_at_ms`,
      [canonicalUserId, cleanSymbol, JSON.stringify(sanitizedDrawings), safeUpdatedAtMs]
    );

    const row = savedRows[0];
    if (!row) {
      return {
        symbol: cleanSymbol,
        drawings: sanitizedDrawings,
        updatedAtMs: safeUpdatedAtMs,
      };
    }

    let rawList: unknown = row.drawings_json;
    if (typeof rawList === "string") {
      try {
        rawList = JSON.parse(rawList);
      } catch {
        rawList = [];
      }
    }
    const finalDrawings = sanitizeDrawingList(rawList);
    const finalUpdatedAt = Number(row.updated_at_ms ?? safeUpdatedAtMs);
    return {
      symbol: cleanSymbol,
      drawings: finalDrawings,
      updatedAtMs: Number.isFinite(finalUpdatedAt) && finalUpdatedAt > 0 ? Math.floor(finalUpdatedAt) : safeUpdatedAtMs,
    };
  });
}

/**
 * Lists funded/package purchases strictly scoped to the authenticated user.
 * Keeps deposits isolated to the Deposit History tab while satisfying `/api/purchases`
 * and `/api/orders` lookups (e.g. `accountLoader.ts`) without 404 errors.
 */
export async function listUserPurchasesFromNeon(
  runQuery: SqlQueryFn,
  userProfile: Record<string, any>
): Promise<Array<Record<string, any>>> {
  const userId = String(userProfile?.id || "").trim();
  const email = String(userProfile?.email || "").trim();
  if (!userId && !email) return [];

  const [fundedRows, purchaseTxRows] = await Promise.all([
    runQuery(
      `SELECT id, user_id, tier_name, account_size, initial_balance, balance,
              status, created_at, updated_at
       FROM funded_accounts
       WHERE ($1 <> '' AND user_id = $1)
       ORDER BY created_at DESC
       LIMIT 100`,
      [userId]
    ).catch(() => []),
    runQuery(
      `SELECT wt.id, wt.account_id, wt.tx_type, wt.amount, wt.status,
              wt.package_name, wt.account_type, wt.tx_hash, wt.created_at, wt.updated_at
       FROM wallet_transactions wt
       LEFT JOIN users u ON u.id = wt.user_id
       WHERE (wt.legacy_user_id = $1 OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2)))
         AND LOWER(COALESCE(wt.tx_type, '')) IN (
           'funded_purchase', 'challenge_purchase', 'purchase', 'package_purchase', 'account_purchase'
         )
       ORDER BY wt.created_at DESC
       LIMIT 100`,
      [userId, email]
    ).catch(() => []),
  ]);

  const seenIds = new Set<string>();
  const purchases: Array<Record<string, any>> = [];

  for (const f of fundedRows) {
    const id = String(f.id || "").trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    const size = roundMoney2(Number(f.initial_balance ?? f.account_size ?? f.balance ?? 0));
    const bal = roundMoney2(Number(f.balance ?? size));
    purchases.push({
      id,
      account_id: id,
      user_id: String(f.user_id || userId),
      account_type: "live_funded",
      tier: "funded",
      phase: "live_funded",
      package_name: String(f.tier_name || `Live Funded ($${size.toLocaleString()})`),
      amount: size,
      account_size: size,
      initial_balance: size,
      balance: bal,
      status: String(f.status || "active").toLowerCase(),
      created_at: f.created_at ? new Date(f.created_at).toISOString() : new Date().toISOString(),
      updated_at: f.updated_at ? new Date(f.updated_at).toISOString() : undefined,
    });
  }

  for (const wt of purchaseTxRows) {
    const id = String(wt.id || "").trim();
    const accId = wt.account_id ? String(wt.account_id).trim() : id;
    if (!id || seenIds.has(id) || (accId && seenIds.has(accId))) continue;
    seenIds.add(id);
    const amt = roundMoney2(Math.abs(Number(wt.amount ?? 0)));
    purchases.push({
      id,
      account_id: accId || undefined,
      user_id: userId,
      account_type: String(wt.account_type || "live_funded"),
      package_name: String(wt.package_name || "Funded Account Purchase"),
      amount: amt,
      tx_type: String(wt.tx_type || "funded_purchase"),
      tx_hash: wt.tx_hash ? String(wt.tx_hash) : undefined,
      status: String(wt.status || "completed").toLowerCase(),
      created_at: wt.created_at ? new Date(wt.created_at).toISOString() : new Date().toISOString(),
      updated_at: wt.updated_at ? new Date(wt.updated_at).toISOString() : undefined,
    });
  }

  return purchases;
}


