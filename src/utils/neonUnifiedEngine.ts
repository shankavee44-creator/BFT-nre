/**
 * Shared runtime-agnostic (Cloudflare Workers + Node.js) engine for:
 * - NOWPayments canonical HMAC-SHA512 IPN verification & status normalization
 * - 3-Tier Affiliate Commission calculation (Tier 1: 10%, Tier 2: 5%, Tier 3: 8%)
 * - Strict Live Funded Account rule enforcement (>=30s, No Hedging, No Martingale, DD checks)
 * - Pure Web Crypto RFC-6238 TOTP 2FA secret generation & code verification
 * - Unified Payment History normalization
 * - Idempotent Neon PostgreSQL schema statements for unified tables
 */

export const THREE_TIER_COMMISSION_RATES = [
  { tierLevel: 1 as const, rate: 0.1, ratePercent: 10 },
  { tierLevel: 2 as const, rate: 0.05, ratePercent: 5 },
  { tierLevel: 3 as const, rate: 0.08, ratePercent: 8 },
] as const;

export const LIVE_FUNDED_RISK_LIMITS = Object.freeze({
  minDurationSeconds: 30,
  dailyDrawdownLimitPct: 5,
  overallDrawdownLimitPct: 12,
  maxRiskPerTradePct: 2,
  maxOpenExposurePct: 2,
  maxOpenTradesPerAsset: 1,
  martingaleRatioThreshold: 1.5, // stake >= 1.5x previous losing trade stake on funded account
});

export const BFT_BONUS_RULES = Object.freeze({
  BFT100: {
    code: "BFT100",
    matchPct: 1.0,
    maxBonusUsd: 5000,
    minDepositUsd: 10,
    turnoverMultiplier: 35,
  },
});

export function roundMoney2(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// ============================================================================
// NOWPayments Canonical JSON + HMAC-SHA512 Verification (Web Crypto)
// ============================================================================

export function sortObjectKeysRecursively(value: any): any {
  if (Array.isArray(value)) {
    return value.map(sortObjectKeysRecursively);
  }
  if (value !== null && typeof value === "object") {
    const sorted: Record<string, any> = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = sortObjectKeysRecursively(value[key]);
    }
    return sorted;
  }
  return value;
}

export type NormalizedDepositStatus = "pending" | "success" | "failed";

export function normalizeNowPaymentsStatus(rawStatus: unknown): {
  providerStatus:
    | "waiting"
    | "confirming"
    | "confirmed"
    | "sending"
    | "partially_paid"
    | "finished"
    | "failed"
    | "refunded"
    | "expired";
  gatewayStatus:
    | "waiting"
    | "confirming"
    | "confirmed"
    | "sending"
    | "partially_paid"
    | "finished"
    | "failed"
    | "refunded"
    | "expired";
  normalizedStatus: NormalizedDepositStatus;
  walletTxStatus: "pending" | "completed" | "failed";
  isFinished: boolean;
  isFailed: boolean;
} {
  const s = String(rawStatus || "waiting").trim().toLowerCase();
  if (s === "finished" || s === "completed" || s === "paid" || s === "success") {
    return {
      providerStatus: s === "completed" || s === "paid" || s === "success" ? "finished" : (s as "finished"),
      gatewayStatus: "finished",
      normalizedStatus: "success",
      walletTxStatus: "completed",
      isFinished: true,
      isFailed: false,
    };
  }
  if (
    s === "confirming" ||
    s === "confirmed" ||
    s === "sending" ||
    s === "partially_paid" ||
    s === "waiting" ||
    s === "pending"
  ) {
    const providerStatus = (
      s === "pending" ? "waiting" : s
    ) as "waiting" | "confirming" | "confirmed" | "sending" | "partially_paid";
    return {
      providerStatus,
      gatewayStatus: providerStatus,
      normalizedStatus: "pending",
      walletTxStatus: "pending",
      isFinished: false,
      isFailed: false,
    };
  }
  if (s === "failed" || s === "refunded" || s === "expired" || s === "cancelled" || s === "declined" || s === "rejected") {
    const providerStatus = (
      s === "cancelled" ? "expired" : s === "declined" || s === "rejected" ? "failed" : s
    ) as "failed" | "refunded" | "expired";
    return {
      providerStatus,
      gatewayStatus: providerStatus,
      normalizedStatus: "failed",
      walletTxStatus: "failed",
      isFinished: false,
      isFailed: true,
    };
  }
  return {
    providerStatus: "waiting",
    gatewayStatus: "waiting",
    normalizedStatus: "pending",
    walletTxStatus: "pending",
    isFinished: false,
    isFailed: false,
  };
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const aa = a.trim().toLowerCase();
  const bb = b.trim().toLowerCase();
  if (!aa || !bb || aa.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) {
    diff |= aa.charCodeAt(i) ^ bb.charCodeAt(i);
  }
  return diff === 0;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export async function computeHmacSha512Hex(
  message: string,
  secret: string
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

export async function verifyNowPaymentsHmacSha512(
  payload: Record<string, any>,
  signatureHeader: string | null | undefined,
  ipnSecret: string | null | undefined
): Promise<boolean> {
  const sig = String(signatureHeader || "").trim().toLowerCase();
  const secret = String(ipnSecret || "").trim();
  if (!sig || !secret || !payload || typeof payload !== "object") {
    return false;
  }
  const canonicalJson = JSON.stringify(sortObjectKeysRecursively(payload));
  const expected = await computeHmacSha512Hex(canonicalJson, secret);
  return timingSafeHexEqual(expected, sig);
}

// ============================================================================
// Pure Web Crypto RFC-6238 TOTP 2FA (Node.js + Cloudflare Workers)
// ============================================================================

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function generateBase32Secret(length: number = 32): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += BASE32_ALPHABET[bytes[i] % BASE32_ALPHABET.length];
  }
  return out;
}

export function base32ToBytes(base32: string): Uint8Array {
  const cleaned = String(base32 || "")
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export async function computeTotpCode(
  secretBase32: string,
  timestampMs: number = Date.now(),
  periodSeconds: number = 30
): Promise<string> {
  const keyBytes = base32ToBytes(secretBase32);
  if (keyBytes.length === 0) {
    throw new Error("Invalid Base32 TOTP secret.");
  }
  const counter = Math.floor(timestampMs / 1000 / periodSeconds);
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);

  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes as BufferSource,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counterBuf));
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(codeInt % 1000000).padStart(6, "0");
}

export async function verifyTotpCode(
  token: string,
  secretBase32: string,
  windowSteps: number = 1,
  timestampMs: number = Date.now()
): Promise<boolean> {
  const cleanToken = String(token || "").replace(/\D/g, "").trim();
  const cleanSecret = String(secretBase32 || "").trim();
  if (cleanToken.length !== 6 || !cleanSecret) return false;

  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const candidate = await computeTotpCode(
      cleanSecret,
      timestampMs + delta * 30_000,
      30
    );
    if (candidate === cleanToken) return true;
  }
  return false;
}

// ============================================================================
// 3-Tier Affiliate Commission Calculator (10% / 5% / 8%)
// ============================================================================

export interface ThreeTierCommissionItem {
  tierLevel: 1 | 2 | 3;
  rate: number;
  ratePercent: number;
  baseAmount: number;
  commissionAmount: number;
}

export function calculateThreeTierCommissions(
  baseAmount: number,
  maxTiers: number = 3
): ThreeTierCommissionItem[] {
  const clean = roundMoney2(baseAmount);
  if (!Number.isFinite(clean) || clean <= 0) return [];
  const limit = Math.max(1, Math.min(3, Math.floor(maxTiers)));
  const items: ThreeTierCommissionItem[] = [];
  for (let i = 0; i < limit; i++) {
    const cfg = THREE_TIER_COMMISSION_RATES[i];
    const commissionAmount = roundMoney2(clean * cfg.rate);
    if (commissionAmount > 0) {
      items.push({
        tierLevel: cfg.tierLevel,
        rate: cfg.rate,
        ratePercent: cfg.ratePercent,
        baseAmount: clean,
        commissionAmount,
      });
    }
  }
  return items;
}

// ============================================================================
// Strict Live Funded Account Rule Engine & Drawdown Metrics
// ============================================================================

export interface OpenTradeSnapshot {
  assetSymbol: string;
  direction: "CALL" | "PUT";
  stakeAmount: number;
}

export interface RecentSettledTradeSnapshot {
  status: string;
  stakeAmount: number;
}

export interface FundedRuleCheckResult {
  allowed: boolean;
  triggersBreach?: boolean;
  breachCode?: string | null;
  code?:
    | "ACCOUNT_BREACHED"
    | "ACCOUNT_NOT_ACTIVE"
    | "FUNDED_MIN_DURATION_VIOLATION"
    | "FUNDED_HEDGING_VIOLATION"
    | "FUNDED_SAME_ASSET_LIMIT"
    | "FUNDED_MARTINGALE_VIOLATION"
    | "FUNDED_RISK_LIMIT_VIOLATION"
    | "INSUFFICIENT_BALANCE";
  error?: string;
}

export const FUNDED_BREACH_RULE_CODES = Object.freeze({
  MIN_DURATION: "FUNDED_MIN_DURATION_VIOLATION",
  RISK_LIMIT: "FUNDED_RISK_LIMIT_VIOLATION",
  SAME_ASSET_LIMIT: "FUNDED_SAME_ASSET_LIMIT",
  HEDGING: "FUNDED_HEDGING_VIOLATION",
  MARTINGALE: "FUNDED_MARTINGALE_VIOLATION",
  MAX_LOSS_12: "MAX_LOSS_LIMIT_12",
  DAILY_DRAWDOWN: "DAILY_DRAWDOWN_LIMIT",
});

export function isBreachTriggeringFundedRuleCode(code?: string | null): boolean {
  const clean = String(code || "").trim().toUpperCase();
  return (
    clean === FUNDED_BREACH_RULE_CODES.MIN_DURATION ||
    clean === FUNDED_BREACH_RULE_CODES.RISK_LIMIT ||
    clean === FUNDED_BREACH_RULE_CODES.SAME_ASSET_LIMIT ||
    clean === FUNDED_BREACH_RULE_CODES.HEDGING ||
    clean === FUNDED_BREACH_RULE_CODES.MARTINGALE ||
    clean === FUNDED_BREACH_RULE_CODES.MAX_LOSS_12 ||
    clean === FUNDED_BREACH_RULE_CODES.DAILY_DRAWDOWN
  );
}

/**
 * Generates clear, user-facing English + Sinhala breach explanations persisted
 * to `breach_reason` and surfaced read-only on the Dashboard.
 */
export function buildFundedBreachExplanation(
  code: string,
  ctx?: {
    assetSymbol?: string;
    durationSeconds?: number;
    stakeAmount?: number;
    maxAllowedStake?: number;
    currentCapital?: number;
    existingExposure?: number;
    previousLossStake?: number;
    multiplier?: number;
    drawdownPct?: number;
    limitPct?: number;
  }
): { breachCode: string; breachReason: string; enReason: string; siReason: string } {
  const cleanCode = String(code || "").trim().toUpperCase();
  const asset = String(ctx?.assetSymbol || "this asset").trim();
  const dur = ctx?.durationSeconds !== undefined ? Math.floor(Number(ctx.durationSeconds)) : 0;
  const stake = ctx?.stakeAmount !== undefined ? roundMoney2(Number(ctx.stakeAmount)) : 0;
  const maxStake = ctx?.maxAllowedStake !== undefined ? roundMoney2(Number(ctx.maxAllowedStake)) : 0;
  const cap = ctx?.currentCapital !== undefined ? roundMoney2(Number(ctx.currentCapital)) : 0;
  const exposure = ctx?.existingExposure !== undefined ? roundMoney2(Number(ctx.existingExposure)) : 0;
  const prevStake = ctx?.previousLossStake !== undefined ? roundMoney2(Number(ctx.previousLossStake)) : 0;
  const mult = ctx?.multiplier !== undefined ? Number(ctx.multiplier) : LIVE_FUNDED_RISK_LIMITS.martingaleRatioThreshold;
  const ddPct = ctx?.drawdownPct !== undefined ? Number(ctx.drawdownPct) : 12;
  const limitPct = ctx?.limitPct !== undefined ? Number(ctx.limitPct) : 12;

  switch (cleanCode) {
    case FUNDED_BREACH_RULE_CODES.MIN_DURATION: {
      const en = `Minimum trade duration < 30s violated (${dur}s expiry on ${asset}). Funded accounts require at least 30 seconds per trade.`;
      const si = `අවම වෙළඳ කාල සීමාව තත්පර 30 ට අඩු වීමේ නීති කඩවීම (${asset} සඳහා ${dur}s). Funded ගිණුම්වල අවම කාලය තත්පර 30 කි.`;
      return { breachCode: cleanCode, breachReason: `${en} ${si}`, enReason: en, siReason: si };
    }
    case FUNDED_BREACH_RULE_CODES.HEDGING: {
      const en = `Hedging Prohibited: opposing CALL and PUT positions detected on ${asset}. Simultaneous opposite-direction trades are strictly prohibited on funded accounts.`;
      const si = `Hedging තහනම් නීතිය කඩවීම: ${asset} මත එකවර විරුද්ධ දිශා (BUY/CALL සහ SELL/PUT) ගනුදෙනු විවෘත කිරීම Funded ගිණුම්වල සම්පූර්ණයෙන් තහනම්ය.`;
      return { breachCode: cleanCode, breachReason: `${en} ${si}`, enReason: en, siReason: si };
    }
    case FUNDED_BREACH_RULE_CODES.SAME_ASSET_LIMIT: {
      const en = `Max 1 open trade per asset violated on ${asset}. Opening a second concurrent position on the same asset permanently breaches the funded account.`;
      const si = `එක් asset එකක් සඳහා උපරිම විවෘත trade 1 ක නීතිය කඩවීම (${asset}). එකම asset එකේ එකවර trade 2 ක් විවෘත කිරීමෙන් Funded ගිණුම ස්ථිරවම අවලංගු වේ.`;
      return { breachCode: cleanCode, breachReason: `${en} ${si}`, enReason: en, siReason: si };
    }
    case FUNDED_BREACH_RULE_CODES.MARTINGALE: {
      const en = `Martingale Prohibited: stake $${stake.toFixed(2)} escalated >= ${mult}× previous losing stake $${prevStake.toFixed(2)} in a recovery pattern.`;
      const si = `Martingale නීතිය කඩවීම: පාඩු වූ trade එකකින් ($${prevStake.toFixed(2)}) පසු ${mult}× හෝ ඊට වැඩි මුදලක් ($${stake.toFixed(2)}) යෙදීම Funded ගිණුම්වල තහනම්ය.`;
      return { breachCode: cleanCode, breachReason: `${en} ${si}`, enReason: en, siReason: si };
    }
    case FUNDED_BREACH_RULE_CODES.RISK_LIMIT: {
      const isCombined = exposure > 0;
      const totalRisk = roundMoney2(exposure + stake);
      const en = isCombined
        ? `Max Open Position Violated: total open exposure ($${totalRisk.toFixed(2)}) exceeds the 2% Live Funded limit ($${maxStake.toFixed(2)} of $${cap.toFixed(2)} capital).`
        : `Max Risk Per Trade Violated: single trade stake ($${stake.toFixed(2)}) exceeds the 2% Live Funded limit ($${maxStake.toFixed(2)} of $${cap.toFixed(2)} capital).`;
      const si = isCombined
        ? `උපරිම විවෘත අවදානම් සීමාව (2%) ඉක්මවා යාම: මුළු විවෘත අවදානම $${totalRisk.toFixed(2)} (උපරිමය $${maxStake.toFixed(2)}).`
        : `එක් trade එකක උපරිම 2% සීමාව ඉක්මවා යාම: ඔබ යෙදූ මුදල $${stake.toFixed(2)} (උපරිමය $${maxStake.toFixed(2)}).`;
      return { breachCode: cleanCode, breachReason: `${en} ${si}`, enReason: en, siReason: si };
    }
    case FUNDED_BREACH_RULE_CODES.DAILY_DRAWDOWN: {
      const en = `Daily drawdown limit breached (${ddPct.toFixed(2)}% >= ${limitPct}%).`;
      const si = `දෛනික අලාභ සීමාව ඉක්මවා යාම (${ddPct.toFixed(2)}% >= ${limitPct}%).`;
      return { breachCode: cleanCode, breachReason: `${en} ${si}`, enReason: en, siReason: si };
    }
    case FUNDED_BREACH_RULE_CODES.MAX_LOSS_12:
    default: {
      const en = `Overall drawdown limit breached (${ddPct.toFixed(2)}% >= ${limitPct}%). Maximum 12% loss limit reached.`;
      const si = `මුළු උපරිම අලාභ සීමාව (12%) ඉක්මවා යාම (${ddPct.toFixed(2)}% >= ${limitPct}%). Funded ගිණුම ස්ථිරවම Breach වී ඇත.`;
      return { breachCode: FUNDED_BREACH_RULE_CODES.MAX_LOSS_12, breachReason: `${en} ${si}`, enReason: en, siReason: si };
    }
  }
}

export function normalizeAssetKey(symbol: string): string {
  return String(symbol || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export type FundedRuleErrorCode =
  | "ACCOUNT_BREACHED"
  | "ACCOUNT_NOT_ACTIVE"
  | "FUNDED_MIN_DURATION_VIOLATION"
  | "FUNDED_HEDGING_VIOLATION"
  | "FUNDED_SAME_ASSET_LIMIT"
  | "FUNDED_MARTINGALE_VIOLATION"
  | "FUNDED_RISK_LIMIT_VIOLATION"
  | "INSUFFICIENT_BALANCE";

const NON_TRADABLE_FUNDED_STATUSES = new Set([
  "breached",
  "hard_breached",
  "hard-breached",
  "soft_breached",
  "soft-breached",
  "failed",
  "disabled",
  "suspended",
  "closed",
  "liquidated",
  "archived",
  "terminated",
]);

function hasNonEmptyTimestamp(val: unknown): boolean {
  if (val === undefined || val === null) return false;
  if (typeof val === "number") return Number.isFinite(val) && val !== 0;
  if (val instanceof Date) return Number.isFinite(val.getTime()) && val.getTime() !== 0;
  const s = String(val).trim();
  if (!s) return false;
  const lower = s.toLowerCase();
  return lower !== "0" && lower !== "null" && lower !== "undefined" && lower !== "false";
}

export function isNonTradableFundedStatus(status?: string | null): boolean {
  const s = String(status || "").trim().toLowerCase();
  if (!s || s === "active") return false;
  return NON_TRADABLE_FUNDED_STATUSES.has(s) || s.includes("breach");
}

export function isFundedAccountBreachedOrInactive(row: {
  status?: string | null;
  state?: string | null;
  account_status?: string | null;
  accountStatus?: string | null;
  phase?: string | null;
  is_breached?: boolean | null;
  isBreached?: boolean | null;
  is_active?: boolean | null;
  isActive?: boolean | null;
  active?: boolean | null;
  breached_at?: string | number | Date | null;
  breachedAt?: string | number | Date | null;
  disabled_at?: string | number | Date | null;
  disabledAt?: string | number | Date | null;
  closed_at?: string | number | Date | null;
  closedAt?: string | number | Date | null;
}): boolean {
  if (row.is_breached === true || row.isBreached === true) return true;
  if (row.is_active === false || row.isActive === false || row.active === false) return true;
  if (
    hasNonEmptyTimestamp(row.breached_at ?? row.breachedAt) ||
    hasNonEmptyTimestamp(row.disabled_at ?? row.disabledAt) ||
    hasNonEmptyTimestamp(row.closed_at ?? row.closedAt)
  ) {
    return true;
  }
  return (
    isNonTradableFundedStatus(row.status) ||
    isNonTradableFundedStatus(row.state) ||
    isNonTradableFundedStatus(row.account_status ?? row.accountStatus) ||
    isNonTradableFundedStatus(row.phase)
  );
}

export function evaluateLiveFundedOrderRules(params: {
  accountStatus: string;
  accountState?: string | null;
  accountPhase?: string | null;
  isBreached?: boolean | null;
  isActive?: boolean | null;
  breachedAt?: string | number | Date | null;
  disabledAt?: string | number | Date | null;
  closedAt?: string | number | Date | null;
  initialBalance: number;
  currentBalance: number;
  assetSymbol: string;
  direction: "CALL" | "PUT";
  stakeAmount: number;
  durationSeconds: number;
  openTrades: OpenTradeSnapshot[];
  lastSettledTrade?: RecentSettledTradeSnapshot | null;
  lastSettledSameAssetTrade?: RecentSettledTradeSnapshot | null;
  martingaleMultiplierThreshold?: number;
}): FundedRuleCheckResult {
  const status = String(params.accountStatus || "active").trim().toLowerCase();
  if (
    isFundedAccountBreachedOrInactive({
      status,
      state: params.accountState,
      phase: params.accountPhase,
      isBreached: params.isBreached,
      isActive: params.isActive,
      breachedAt: params.breachedAt,
      disabledAt: params.disabledAt,
      closedAt: params.closedAt,
    })
  ) {
    const label =
      params.isActive === false
        ? "disabled"
        : status === "active" &&
          (params.breachedAt != null ||
            params.disabledAt != null ||
            params.closedAt != null ||
            params.isBreached === true)
        ? "breached"
        : status || "breached";
    return {
      allowed: false,
      triggersBreach: false,
      code: "ACCOUNT_BREACHED",
      error: `This Live Funded account is ${label} and cannot open new trades.`,
    };
  }
  if (status !== "active") {
    return {
      allowed: false,
      triggersBreach: false,
      code: "ACCOUNT_NOT_ACTIVE",
      error: `This Live Funded account is currently ${status} and cannot open new trades.`,
    };
  }

  const stake = roundMoney2(params.stakeAmount);
  if (!Number.isFinite(stake) || stake <= 0) {
    return {
      allowed: false,
      triggersBreach: false,
      code: "FUNDED_RISK_LIMIT_VIOLATION",
      error: "Investment stake must be greater than $0.00.",
    };
  }

  if (stake > roundMoney2(params.currentBalance)) {
    return {
      allowed: false,
      triggersBreach: false,
      code: "INSUFFICIENT_BALANCE",
      error: `Insufficient balance ($${roundMoney2(params.currentBalance).toFixed(2)}) for $${stake.toFixed(2)} trade.`,
    };
  }

  const duration = Math.floor(Number(params.durationSeconds || 0));
  if (duration < LIVE_FUNDED_RISK_LIMITS.minDurationSeconds) {
    const explained = buildFundedBreachExplanation(FUNDED_BREACH_RULE_CODES.MIN_DURATION, {
      assetSymbol: params.assetSymbol,
      durationSeconds: duration,
    });
    return {
      allowed: false,
      triggersBreach: true,
      breachCode: explained.breachCode,
      code: "FUNDED_MIN_DURATION_VIOLATION",
      error: explained.breachReason,
    };
  }

  const assetKey = normalizeAssetKey(params.assetSymbol);
  const sameAssetTrades = (params.openTrades || []).filter(
    (t) => normalizeAssetKey(t.assetSymbol) === assetKey
  );

  // Hedging check: opposing CALL / PUT open on same asset
  const opposing = sameAssetTrades.some(
    (t) => String(t.direction || "").toUpperCase() !== params.direction
  );
  if (opposing) {
    const explained = buildFundedBreachExplanation(FUNDED_BREACH_RULE_CODES.HEDGING, {
      assetSymbol: params.assetSymbol,
    });
    return {
      allowed: false,
      triggersBreach: true,
      breachCode: explained.breachCode,
      code: "FUNDED_HEDGING_VIOLATION",
      error: explained.breachReason,
    };
  }

  // Max 1 open trade per asset check
  if (sameAssetTrades.length >= LIVE_FUNDED_RISK_LIMITS.maxOpenTradesPerAsset) {
    const explained = buildFundedBreachExplanation(FUNDED_BREACH_RULE_CODES.SAME_ASSET_LIMIT, {
      assetSymbol: params.assetSymbol,
    });
    return {
      allowed: false,
      triggersBreach: true,
      breachCode: explained.breachCode,
      code: "FUNDED_SAME_ASSET_LIMIT",
      error: explained.breachReason,
    };
  }

  // Martingale check: configurable stake escalation multiplier after loss on account OR same asset
  const rawMult = Number(params.martingaleMultiplierThreshold);
  const martingaleThreshold =
    Number.isFinite(rawMult) && rawMult >= 1.1 && rawMult <= 10
      ? rawMult
      : LIVE_FUNDED_RISK_LIMITS.martingaleRatioThreshold;
  const candidateLosses = [params.lastSettledTrade, params.lastSettledSameAssetTrade].filter(
    (t): t is RecentSettledTradeSnapshot => {
      if (!t) return false;
      const st = String(t.status || "").toLowerCase();
      return (st === "lost" || st === "loss") && Number(t.stakeAmount) > 0;
    }
  );
  for (const prevLoss of candidateLosses) {
    const prevStake = Number(prevLoss.stakeAmount);
    if (stake >= roundMoney2(prevStake * martingaleThreshold)) {
      const explained = buildFundedBreachExplanation(FUNDED_BREACH_RULE_CODES.MARTINGALE, {
        assetSymbol: params.assetSymbol,
        stakeAmount: stake,
        previousLossStake: prevStake,
        multiplier: martingaleThreshold,
      });
      return {
        allowed: false,
        triggersBreach: true,
        breachCode: explained.breachCode,
        code: "FUNDED_MARTINGALE_VIOLATION",
        error: explained.breachReason,
      };
    }
  }

  // Max 2% single-trade risk & total open exposure against current capital (balance + open stake exposure)
  const existingExposure = roundMoney2(
    (params.openTrades || []).reduce((sum, t) => sum + Math.max(0, Number(t.stakeAmount || 0)), 0)
  );
  const effectiveCurrentCapital = roundMoney2(
    Math.max(0, Number(params.currentBalance || 0) + existingExposure)
  );
  const cap =
    effectiveCurrentCapital > 0
      ? effectiveCurrentCapital
      : Number(params.initialBalance) > 0
      ? Number(params.initialBalance)
      : 0;
  if (cap > 0) {
    const maxAllowedRisk = roundMoney2(cap * (LIVE_FUNDED_RISK_LIMITS.maxRiskPerTradePct / 100));
    if (stake > maxAllowedRisk + 0.01) {
      const explained = buildFundedBreachExplanation(FUNDED_BREACH_RULE_CODES.RISK_LIMIT, {
        assetSymbol: params.assetSymbol,
        stakeAmount: stake,
        maxAllowedStake: maxAllowedRisk,
        currentCapital: cap,
        existingExposure: 0,
      });
      return {
        allowed: false,
        triggersBreach: true,
        breachCode: explained.breachCode,
        code: "FUNDED_RISK_LIMIT_VIOLATION",
        error: explained.breachReason,
      };
    }
    if (roundMoney2(existingExposure + stake) > maxAllowedRisk + 0.01) {
      const explained = buildFundedBreachExplanation(FUNDED_BREACH_RULE_CODES.RISK_LIMIT, {
        assetSymbol: params.assetSymbol,
        stakeAmount: stake,
        maxAllowedStake: maxAllowedRisk,
        currentCapital: cap,
        existingExposure,
      });
      return {
        allowed: false,
        triggersBreach: true,
        breachCode: explained.breachCode,
        code: "FUNDED_RISK_LIMIT_VIOLATION",
        error: explained.breachReason,
      };
    }
  }

  return { allowed: true };
}

export function computeDrawdownMetrics(params: {
  initialBalance: number;
  currentBalance: number;
  dailyRealizedLoss: number; // positive number representing losses today
}): {
  dailyDrawdownPct: number;
  overallDrawdownPct: number;
  dailyBreached: boolean;
  overallBreached: boolean;
  breachCode: string | null;
  breachReason: string | null;
} {
  const initial = Number(params.initialBalance);
  const current = Number(params.currentBalance);
  if (!Number.isFinite(initial) || initial <= 0) {
    return {
      dailyDrawdownPct: 0,
      overallDrawdownPct: 0,
      dailyBreached: false,
      overallBreached: false,
      breachCode: null,
      breachReason: null,
    };
  }

  const lossFromInitial = Math.max(0, initial - current);
  const overallDrawdownPct = roundMoney2((lossFromInitial / initial) * 100);
  const cleanDailyLoss = Math.max(0, Number(params.dailyRealizedLoss || 0));
  const dailyDrawdownPct = roundMoney2((cleanDailyLoss / initial) * 100);

  const overallBreached = overallDrawdownPct >= LIVE_FUNDED_RISK_LIMITS.overallDrawdownLimitPct;
  const dailyBreached = dailyDrawdownPct >= LIVE_FUNDED_RISK_LIMITS.dailyDrawdownLimitPct;
  let breachCode: string | null = null;
  let breachReason: string | null = null;
  if (overallBreached) {
    const explained = buildFundedBreachExplanation(FUNDED_BREACH_RULE_CODES.MAX_LOSS_12, {
      drawdownPct: overallDrawdownPct,
      limitPct: LIVE_FUNDED_RISK_LIMITS.overallDrawdownLimitPct,
    });
    breachCode = explained.breachCode;
    breachReason = explained.breachReason;
  } else if (dailyBreached) {
    const explained = buildFundedBreachExplanation(FUNDED_BREACH_RULE_CODES.DAILY_DRAWDOWN, {
      drawdownPct: dailyDrawdownPct,
      limitPct: LIVE_FUNDED_RISK_LIMITS.dailyDrawdownLimitPct,
    });
    breachCode = explained.breachCode;
    breachReason = explained.breachReason;
  }

  return {
    dailyDrawdownPct,
    overallDrawdownPct,
    dailyBreached,
    overallBreached,
    breachCode,
    breachReason,
  };
}

export interface FundedWithdrawalSplitResult {
  valid: boolean;
  code?: "INVALID_AMOUNT" | "NO_PROFIT" | "EXCEEDS_PROFIT_SPLIT";
  error?: string;
  baselineBalance: number;
  currentBalance: number;
  earnedNetProfit: number;
  profitSplitPercent: number;
  companySplitPercent: number;
  maxTraderWithdrawable: number;
  maxCompanyShare: number;
  requestedAmount: number;
  traderShare: number;
  companyShare: number;
  totalAccountDebit: number;
  remainingBalance: number;
  remainingProfit: number;
  isFullProfitWithdrawal: boolean;
}

/**
 * Pure funded account profit-split accounting engine:
 * - Funded principal (`baselineBalance`) is permanently locked.
 * - Withdrawable profit = `max(0, currentBalance - baselineBalance)`.
 * - Trader receives up to `profitSplitPercent` (default 90%) of earned profit.
 * - When trader withdraws `traderShare` (90% of a profit slice), BOTH `traderShare` (90%)
 *   AND `companyShare` (10% of that profit slice) MUST be atomically deducted from the
 *   funded account balance so the company share never remains in the account to be
 *   re-traded or re-withdrawn.
 */
export function computeFundedWithdrawalSplit(params: {
  baselineBalance: number;
  currentBalance: number;
  requestedAmount: number;
  profitSplitPercent?: number;
}): FundedWithdrawalSplitResult {
  const baselineBalance = roundMoney2(Math.max(0, Number(params.baselineBalance || 0)));
  const currentBalance = roundMoney2(Math.max(0, Number(params.currentBalance || 0)));
  const requestedAmount = roundMoney2(Number(params.requestedAmount || 0));
  const rawSplit = Number(params.profitSplitPercent);
  const profitSplitPercent =
    Number.isFinite(rawSplit) && rawSplit > 0 && rawSplit <= 100 ? rawSplit : 90;
  const companySplitPercent = roundMoney2(100 - profitSplitPercent);

  const earnedNetProfit = roundMoney2(Math.max(0, currentBalance - baselineBalance));
  const maxTraderWithdrawable = roundMoney2((earnedNetProfit * profitSplitPercent) / 100);
  const maxCompanyShare = roundMoney2(Math.max(0, earnedNetProfit - maxTraderWithdrawable));

  if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
    return {
      valid: false,
      code: "INVALID_AMOUNT",
      error: "Withdrawal amount must be greater than $0.00.",
      baselineBalance,
      currentBalance,
      earnedNetProfit,
      profitSplitPercent,
      companySplitPercent,
      maxTraderWithdrawable,
      maxCompanyShare,
      requestedAmount: 0,
      traderShare: 0,
      companyShare: 0,
      totalAccountDebit: 0,
      remainingBalance: currentBalance,
      remainingProfit: earnedNetProfit,
      isFullProfitWithdrawal: false,
    };
  }

  if (earnedNetProfit <= 0 || maxTraderWithdrawable <= 0) {
    return {
      valid: false,
      code: "NO_PROFIT",
      error: `Funded principal ($${baselineBalance.toFixed(2)}) is locked. Account has no withdrawable net profit (balance: $${currentBalance.toFixed(2)}).`,
      baselineBalance,
      currentBalance,
      earnedNetProfit,
      profitSplitPercent,
      companySplitPercent,
      maxTraderWithdrawable,
      maxCompanyShare,
      requestedAmount,
      traderShare: 0,
      companyShare: 0,
      totalAccountDebit: 0,
      remainingBalance: currentBalance,
      remainingProfit: earnedNetProfit,
      isFullProfitWithdrawal: false,
    };
  }

  if (requestedAmount > maxTraderWithdrawable) {
    return {
      valid: false,
      code: "EXCEEDS_PROFIT_SPLIT",
      error: `Withdrawal exceeds the ${profitSplitPercent}% profit split limit. Maximum withdrawable is $${maxTraderWithdrawable.toFixed(2)} (${profitSplitPercent}% of $${earnedNetProfit.toFixed(2)} net profit; funded principal $${baselineBalance.toFixed(2)} is locked).`,
      baselineBalance,
      currentBalance,
      earnedNetProfit,
      profitSplitPercent,
      companySplitPercent,
      maxTraderWithdrawable,
      maxCompanyShare,
      requestedAmount,
      traderShare: 0,
      companyShare: 0,
      totalAccountDebit: 0,
      remainingBalance: currentBalance,
      remainingProfit: earnedNetProfit,
      isFullProfitWithdrawal: false,
    };
  }

  const traderShare = requestedAmount;
  const isFullProfitWithdrawal = traderShare === maxTraderWithdrawable;

  let companyShare = 0;
  if (profitSplitPercent < 100) {
    if (isFullProfitWithdrawal) {
      companyShare = maxCompanyShare;
    } else {
      const splitRatio = profitSplitPercent / 100;
      const grossProfitSlice = roundMoney2(traderShare / splitRatio);
      const rawCompanySlice = roundMoney2(Math.max(0, grossProfitSlice - traderShare));
      const maxRemainingProfitForSplit = roundMoney2(Math.max(0, earnedNetProfit - traderShare));
      companyShare = roundMoney2(Math.min(rawCompanySlice, maxRemainingProfitForSplit));
    }
  }

  const totalAccountDebit = roundMoney2(traderShare + companyShare);
  const remainingBalance = roundMoney2(Math.max(0, currentBalance - totalAccountDebit));
  const remainingProfit = roundMoney2(Math.max(0, remainingBalance - baselineBalance));

  return {
    valid: true,
    baselineBalance,
    currentBalance,
    earnedNetProfit,
    profitSplitPercent,
    companySplitPercent,
    maxTraderWithdrawable,
    maxCompanyShare,
    requestedAmount,
    traderShare,
    companyShare,
    totalAccountDebit,
    remainingBalance,
    remainingProfit,
    isFullProfitWithdrawal,
  };
}

// ============================================================================
// Unified Payment History Row Normalizer & Crypto Network Formatter
// ============================================================================

export function formatCryptoNetworkLabel(raw: unknown): string {
  const original = String(raw || "").trim();
  if (!original) return "USDT (TRC-20)";
  const upper = original.toUpperCase();
  if (upper === "BONUS" || upper === "AFFILIATE" || upper === "USD" || upper === "SELF-CAPITAL") {
    return upper;
  }
  const compact = original.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (
    compact === "usdttrc20" ||
    compact === "trc20" ||
    compact === "usdtonline" ||
    compact === "usdttrc"
  ) {
    return "USDT (TRC-20)";
  }
  if (compact === "usdtbsc" || compact === "usdtbep20" || compact === "bep20") {
    return "USDT (BEP-20)";
  }
  if (compact === "usdtmatic" || compact === "usdtpolygon" || compact === "polygon") {
    return "USDT (Polygon)";
  }
  if (compact === "usdterc20" || compact === "erc20") {
    return "USDT (ERC-20)";
  }
  if (compact === "usdtsol" || compact === "solana") {
    return "USDT (Solana)";
  }
  if (compact === "btc" || compact === "bitcoin" || compact === "btcusd") {
    return "Bitcoin (BTC)";
  }
  if (compact === "eth" || compact === "ethereum" || compact === "ethusd") {
    return "Ethereum (ETH)";
  }
  if (compact === "trx" || compact === "tron" || compact === "trxusd") {
    return "TRON (TRX)";
  }
  if (compact === "usdc") {
    return "USDC";
  }
  return original;
}

export function isValidNowPaymentsInvoiceData(payment: any): boolean {
  if (!payment || typeof payment !== "object") return false;
  const orderId = String(payment.order_id ?? payment.orderId ?? "").trim();
  const paymentId = String(
    payment.payment_id ?? payment.provider_payment_id ?? payment.paymentId ?? ""
  ).trim();
  const payAddress = String(
    payment.pay_address ?? payment.payAddress ?? payment.wallet_address ?? ""
  ).trim();
  if (!orderId || !paymentId || !payAddress) return false;
  if (/^PENDING-/i.test(paymentId) || /^NOWPAYMENTS:PENDING-/i.test(paymentId)) {
    return false;
  }
  if (payAddress.length < 8) return false;
  if (payment.is_live_invoice === false) return false;
  return true;
}

export function normalizeUnifiedPaymentRow(row: Record<string, any>) {
  const createdRaw = row.created_at || row.createdAt || new Date().toISOString();
  const createdMs = new Date(createdRaw).getTime();
  const safeMs = Number.isFinite(createdMs) ? createdMs : Date.now();
  const txType = String(row.tx_type || row.entry_type || "deposit").toLowerCase();
  const rawStatus = String(row.status || "completed").toLowerCase();

  let displayStatus = rawStatus;
  if (rawStatus === "completed" || rawStatus === "finished" || rawStatus === "credited" || rawStatus === "success") {
    displayStatus = txType === "deposit" ? "success" : "approved";
  } else if (rawStatus === "failed" || rawStatus === "expired" || rawStatus === "refunded" || rawStatus === "cancelled" || rawStatus === "rejected" || rawStatus === "declined") {
    displayStatus = txType === "deposit" ? "failed" : "rejected";
  } else if (rawStatus === "waiting" || rawStatus === "confirming" || rawStatus === "confirmed" || rawStatus === "sending" || rawStatus === "partially_paid") {
    displayStatus = "pending";
  }

  const rawNetwork =
    row.network ||
    row.network_or_method ||
    row.pay_currency ||
    (txType === "bonus" ? "BONUS" : txType === "affiliate_commission" ? "AFFILIATE" : "USD");

  return {
    id: String(row.id || ""),
    tx_type: txType,
    entry_type: txType,
    amount: roundMoney2(Number(row.amount ?? 0)),
    currency: String(row.currency || "USD").toUpperCase(),
    network: formatCryptoNetworkLabel(rawNetwork),
    tx_hash: row.tx_hash || row.reference_id || null,
    provider_payment_id: row.provider_payment_id || row.payment_id || null,
    payment_id: row.provider_payment_id || row.payment_id || null,
    order_id: row.order_id || null,
    provider: row.provider
      ? String(row.provider).trim().toLowerCase()
      : String(row.tx_hash || "").toUpperCase().startsWith("NOWPAYMENTS:") || row.payment_id || row.provider_payment_id || row.order_id
      ? "nowpayments"
      : null,
    pay_currency: row.pay_currency || null,
    pay_amount: row.pay_amount !== undefined && row.pay_amount !== null ? Number(row.pay_amount) : null,
    price_amount: row.price_amount !== undefined && row.price_amount !== null ? Number(row.price_amount) : null,
    provider_status: row.provider_status || row.payment_status || null,
    wallet_address: row.wallet_address || null,
    account_type: row.account_type || null,
    account_id: row.account_id || null,
    package_name: row.package_name || null,
    note: row.notes || row.note || "",
    notes: row.notes || row.note || "",
    status: displayStatus,
    db_status: rawStatus,
    created_at: new Date(safeMs).toISOString(),
    created_at_iso: new Date(safeMs).toISOString(),
    createdAt: safeMs,
  };
}

// ============================================================================
// Schema Statements (idempotent, safe for both Express & Cloudflare Worker)
// ============================================================================

export const NEON_UNIFIED_SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS nowpayments_invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id TEXT UNIQUE NOT NULL,
    payment_id TEXT UNIQUE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    legacy_user_id TEXT,
    account_id UUID REFERENCES trading_accounts(id) ON DELETE SET NULL,
    wallet_tx_id UUID REFERENCES wallet_transactions(id) ON DELETE SET NULL,
    price_amount NUMERIC(18, 2) NOT NULL CHECK (price_amount > 0),
    price_currency TEXT NOT NULL DEFAULT 'USD',
    pay_currency TEXT NOT NULL DEFAULT 'usdttrc20',
    pay_amount NUMERIC(24, 10),
    pay_address TEXT,
    payment_status TEXT NOT NULL DEFAULT 'waiting',
    bonus_code TEXT,
    account_type TEXT NOT NULL DEFAULT 'self_capital',
    package_name TEXT,
    is_live_invoice BOOLEAN NOT NULL DEFAULT FALSE,
    last_ipn_payload JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_nowpayments_invoices_user_id ON nowpayments_invoices(user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_nowpayments_invoices_payment_id ON nowpayments_invoices(payment_id)`,
  `ALTER TABLE nowpayments_invoices ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'nowpayments'`,
  `ALTER TABLE nowpayments_invoices ADD COLUMN IF NOT EXISTS provider_payment_id TEXT`,
  `ALTER TABLE nowpayments_invoices ADD COLUMN IF NOT EXISTS provider_status TEXT`,
  `ALTER TABLE nowpayments_invoices ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending'`,
  `ALTER TABLE nowpayments_invoices ADD COLUMN IF NOT EXISTS credited_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS idx_nowpayments_invoices_status ON nowpayments_invoices(status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_nowpayments_invoices_provider_pid ON nowpayments_invoices(provider_payment_id)`,
  `CREATE INDEX IF NOT EXISTS idx_nowpayments_invoices_order_id ON nowpayments_invoices(order_id)`,
  `ALTER TABLE deposits ADD COLUMN IF NOT EXISTS provider TEXT`,
  `ALTER TABLE deposits ADD COLUMN IF NOT EXISTS provider_payment_id TEXT`,
  `ALTER TABLE deposits ADD COLUMN IF NOT EXISTS order_id TEXT`,
  `ALTER TABLE deposits ADD COLUMN IF NOT EXISTS price_amount NUMERIC(18, 2)`,
  `ALTER TABLE deposits ADD COLUMN IF NOT EXISTS pay_amount NUMERIC(24, 10)`,
  `ALTER TABLE deposits ADD COLUMN IF NOT EXISTS pay_currency TEXT`,
  `ALTER TABLE deposits ADD COLUMN IF NOT EXISTS pay_address TEXT`,
  `ALTER TABLE deposits ADD COLUMN IF NOT EXISTS provider_status TEXT`,
  `ALTER TABLE deposits ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()`,
  `ALTER TABLE deposits ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS idx_deposits_user_created ON deposits(user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_deposits_order_id ON deposits(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_deposits_provider_pid ON deposits(provider_payment_id)`,
  `CREATE TABLE IF NOT EXISTS bonus_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    legacy_user_id TEXT,
    bonus_code TEXT NOT NULL,
    deposit_amount NUMERIC(18, 2) NOT NULL DEFAULT 0,
    bonus_amount NUMERIC(18, 2) NOT NULL CHECK (bonus_amount > 0),
    turnover_required NUMERIC(18, 2) NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'credited',
    reference_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_bonus_history_user_id ON bonus_history(user_id, created_at DESC)`,
  // Allow demo & self_capital trades down to 5s inside canonical `trades` table
  // while `live_funded` strictly enforces >= 30s in backend + UI rules.
  `DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'trades_duration_seconds_check'
        AND conrelid = 'trades'::regclass
    ) THEN
      ALTER TABLE trades DROP CONSTRAINT trades_duration_seconds_check;
    END IF;
    ALTER TABLE trades ADD CONSTRAINT trades_duration_seconds_check CHECK (duration_seconds >= 5);
  EXCEPTION WHEN OTHERS THEN NULL;
  END $$`,
  // Allow bonus tx_type in wallet_transactions safely so bonuses appear in Payment History
  `DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'wallet_transactions_tx_type_check'
        AND conrelid = 'wallet_transactions'::regclass
    ) THEN
      ALTER TABLE wallet_transactions DROP CONSTRAINT wallet_transactions_tx_type_check;
    END IF;
    ALTER TABLE wallet_transactions
      ADD CONSTRAINT wallet_transactions_tx_type_check
      CHECK (tx_type = ANY (ARRAY['deposit','withdrawal','trade_pnl','affiliate_commission','funded_purchase','bonus']));
  EXCEPTION WHEN OTHERS THEN NULL;
  END $$`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS legacy_trade_id TEXT`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS breach_reason TEXT`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS exit_price NUMERIC`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS locked_stake NUMERIC(18, 2)`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS credited_amount NUMERIC(18, 2)`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS payout_credited_at TIMESTAMPTZ`,
  `ALTER TABLE trade_history ADD COLUMN IF NOT EXISTS locked_stake NUMERIC(18, 2)`,
  `ALTER TABLE trade_history ADD COLUMN IF NOT EXISTS credited_amount NUMERIC(18, 2)`,
  `ALTER TABLE trade_history ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ`,
  `ALTER TABLE trade_history ADD COLUMN IF NOT EXISTS payout_credited_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS idx_trades_legacy_id ON trades(legacy_trade_id)`,
  `CREATE INDEX IF NOT EXISTS idx_trades_user_opened ON trades(user_id, opened_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_trades_account_status ON trades(account_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_trades_uncredited_wins ON trades(status, payout_credited_at) WHERE payout_credited_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS user_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_token_hash TEXT UNIQUE NOT NULL,
    user_agent TEXT,
    ip_address TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions(expires_at)`,
  // KYC auto-verify, document URLs, storage provider, and admin audit columns (idempotent)
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_document_type TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_document_number TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_submitted_at TIMESTAMPTZ`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_verified_at TIMESTAMPTZ`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_front_url TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_back_url TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_selfie_url TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_storage_provider TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_auto_verified BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_reviewed_by TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_reviewed_at TIMESTAMPTZ`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_rejection_reason TEXT`,
  `ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS front_file_name TEXT`,
  `ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS back_file_name TEXT`,
  `ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS selfie_file_name TEXT`,
  `ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS reviewed_by TEXT`,
  `ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS auto_verified BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS storage_provider TEXT`,
  `CREATE INDEX IF NOT EXISTS idx_kyc_verifications_user_submitted ON kyc_verifications(user_id, submitted_at DESC)`,
  // Unified 2FA verification timestamp columns (idempotent)
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS two_fa_verified_at TIMESTAMPTZ`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS two_fa_verified_at TIMESTAMPTZ`,
  // Cross-device chart drawings persistence (per canonical user_id + symbol)
  `CREATE TABLE IF NOT EXISTS user_chart_drawings (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    symbol TEXT NOT NULL,
    drawings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at_ms BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, symbol)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_chart_drawings_user_updated ON user_chart_drawings(user_id, updated_at DESC)`,
];

/**
 * Pure Web Crypto SHA-256 hex digest for storing session token hashes safely
 * inside PostgreSQL `user_sessions` without storing raw bearer tokens.
 */
export async function hashSessionTokenSha256(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(String(token || ""));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
