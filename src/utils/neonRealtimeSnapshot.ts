/**
 * Safe, authenticated server-side real-time snapshot builder and SSE helpers
 * shared across Express (`src/server/neonRoutes.ts`) and Cloudflare Workers
 * (`src/worker.ts`).
 *
 * Security boundary:
 * - Strictly allow-lists user-safe projections.
 * - Never exposes raw `users` rows, `password_hash`, `two_fa_secret`,
 *   `totp_secret`, private KYC R2 storage paths/URLs, or admin records.
 */

import type { SqlQueryFn } from "./neonLedgerOperations";
import {
  listUnifiedPaymentHistoryFromNeon,
  listUserTradesFromNeon,
} from "./neonUnifiedOperations";
import { NO_CACHE_HEADERS, type AuthoritativeTwoFaState } from "./accountSync";
import { normalizeUserTimezone } from "./timezonePreference";

export const FORBIDDEN_REALTIME_KEYS = [
  "password_hash",
  "passwordHash",
  "two_fa_secret",
  "twoFaSecret",
  "totp_secret",
  "totpSecret",
  "kyc_front_url",
  "kyc_back_url",
  "kyc_selfie_url",
  "kycFrontDocumentUrl",
  "kycBackDocumentUrl",
  "kycSelfieUrl",
  "kyc_storage_provider",
  "kycStorageProvider",
  "kyc_document_number",
  "kycDocumentNumber",
  "session_token",
  "token_hash",
] as const;

export const SSE_REALTIME_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  ...NO_CACHE_HEADERS,
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
} as const;

export const REALTIME_INVALIDATION_EVENTS = [
  "account_updated",
  "deposit_updated",
  "trade_updated",
  "trade_settled",
  "auth_updated",
  "kyc_updated",
  "referral_updated",
  "profile_updated",
  "notifications_updated",
] as const;

export type RealtimeInvalidationEvent = (typeof REALTIME_INVALIDATION_EVENTS)[number];

export interface SafeRealtimeUser {
  id: string;
  numericId: string;
  email: string;
  fullName: string;
  country: string;
  timezone: string;
  role: string;
  referralCode: string;
  referredBy: string | null;
  detailsConfirmed: boolean;
  profileLocked: boolean;
  kycStatus: string;
  kycAutoVerified: boolean;
  kycSubmittedAt: string | null;
  kycVerifiedAt: string | null;
  kycRejectionReason: string | null;
  two_fa_enabled: boolean;
  twoFactorEnabled: boolean;
  is2faEnabled: boolean;
  two_fa_configured: boolean;
  has2faSecret: boolean;
  two_fa_verified_at: string | null;
  twoFaVerifiedAt: string | null;
  demoBalance: number;
  selfBalance: number;
  self_capital_balance: number;
  fundedBalance: number;
  bonusBalance: number;
  totalTurnoverRequired: number;
  currentTurnover: number;
  hasUsedBft100: boolean;
  affiliateBalance: number;
  totalReferralEarnings: number;
  affiliateTier: string;
  activeFundedReferralsCount: number;
  onboardingCompleted: boolean;
  updatedAt: string;
}

export interface AuthoritativeRealtimeSnapshot {
  ok: true;
  transport: "sse_neon_projection";
  source: "neon";
  syncedAt: string;
  version: string;
  serverTime: number;
  user: SafeRealtimeUser;
  twoFactor: AuthoritativeTwoFaState;
  accounts: Record<string, any>[];
  trades: Record<string, any>[];
  payments: Record<string, any>[];
  withdrawals: Record<string, any>[];
  bonuses: Record<string, any>[];
  commissions: Record<string, any>[];
  referralCount?: number;
  notificationsUnreadCount?: number;
  notificationsDigest?: string;
}

export function sanitizeUserForRealtime(
  formattedUser: Record<string, any>,
  twoFactor: AuthoritativeTwoFaState
): SafeRealtimeUser {
  const selfBalance = Number(
    formattedUser.self_capital_balance ?? formattedUser.selfBalance ?? 0
  );
  return {
    id: String(formattedUser.id || ""),
    numericId: String(formattedUser.numericId ?? formattedUser.numeric_id ?? ""),
    email: String(formattedUser.email || ""),
    fullName: String(formattedUser.fullName ?? formattedUser.full_name ?? ""),
    country: String(formattedUser.country || "United States"),
    timezone: normalizeUserTimezone(formattedUser.timezone),
    role: String(formattedUser.role || "trader"),
    referralCode: String(formattedUser.referralCode ?? formattedUser.referral_code ?? ""),
    referredBy: formattedUser.referredBy ?? formattedUser.referred_by ?? null,
    detailsConfirmed: Boolean(formattedUser.detailsConfirmed ?? formattedUser.details_confirmed),
    profileLocked: Boolean(formattedUser.profileLocked ?? formattedUser.detailsConfirmed),
    kycStatus: String(formattedUser.kycStatus ?? formattedUser.kyc_status ?? "unverified"),
    kycAutoVerified: Boolean(formattedUser.kycAutoVerified ?? formattedUser.kyc_auto_verified),
    kycSubmittedAt: formattedUser.kycSubmittedAt ?? null,
    kycVerifiedAt: formattedUser.kycVerifiedAt ?? formattedUser.kyc_verified_at ?? null,
    kycRejectionReason: formattedUser.kycRejectionReason ?? formattedUser.kyc_rejection_reason ?? null,
    two_fa_enabled: Boolean(twoFactor.two_fa_enabled),
    twoFactorEnabled: Boolean(twoFactor.twoFactorEnabled),
    is2faEnabled: Boolean(twoFactor.is2faEnabled),
    two_fa_configured: Boolean(twoFactor.two_fa_configured),
    has2faSecret: Boolean(twoFactor.hasSecret),
    two_fa_verified_at: twoFactor.two_fa_verified_at ?? null,
    twoFaVerifiedAt: twoFactor.twoFaVerifiedAt ?? null,
    demoBalance: Number(formattedUser.demoBalance ?? 10000),
    selfBalance,
    self_capital_balance: selfBalance,
    fundedBalance: Number(formattedUser.fundedBalance ?? 0),
    bonusBalance: Number(formattedUser.bonusBalance ?? formattedUser.bonus_balance ?? 0),
    totalTurnoverRequired: Number(
      formattedUser.totalTurnoverRequired ?? formattedUser.total_turnover_required ?? 0
    ),
    currentTurnover: Number(formattedUser.currentTurnover ?? formattedUser.current_turnover ?? 0),
    hasUsedBft100: Boolean(formattedUser.hasUsedBft100 ?? formattedUser.has_used_bft100),
    affiliateBalance: Number(formattedUser.affiliateBalance ?? 0),
    totalReferralEarnings: Number(formattedUser.totalReferralEarnings ?? 0),
    affiliateTier: String(formattedUser.affiliateTier || "basic"),
    activeFundedReferralsCount: Number(formattedUser.activeFundedReferralsCount ?? 0),
    onboardingCompleted: Boolean(formattedUser.onboardingCompleted),
    updatedAt: String(formattedUser.updatedAt || new Date().toISOString()),
  };
}

/**
 * Recursively strips any accidentally attached sensitive keys from payloads
 * before streaming them to browser clients.
 */
export function findSensitiveRealtimeKeys(
  value: unknown,
  path: string = "root",
  seen = new Set<object>()
): string[] {
  if (!value || typeof value !== "object") return [];
  if (seen.has(value as object)) return [];
  seen.add(value as object);
  const forbidden = new Set<string>(FORBIDDEN_REALTIME_KEYS);
  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findSensitiveRealtimeKeys(value[i], `${path}[${i}]`, seen));
    }
    return hits;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (forbidden.has(k)) {
      hits.push(`${path}.${k}`);
    }
    if (v && typeof v === "object") {
      hits.push(...findSensitiveRealtimeKeys(v, `${path}.${k}`, seen));
    }
  }
  return hits;
}

export async function computeRealtimeSnapshotVersion(payload: {
  user: SafeRealtimeUser;
  twoFactor: AuthoritativeTwoFaState;
  accounts: Record<string, any>[];
  trades: Record<string, any>[];
  payments: Record<string, any>[];
  withdrawals: Record<string, any>[];
  bonuses: Record<string, any>[];
  commissions: Record<string, any>[];
  referralCount?: number;
  notificationsUnreadCount?: number;
  notificationsDigest?: string;
}): Promise<string> {
  const canonical = JSON.stringify({
    u: {
      id: payload.user.id,
      tz: payload.user.timezone,
      kyc: payload.user.kycStatus,
      kycV: payload.user.kycVerifiedAt,
      tfa: payload.twoFactor.two_fa_enabled,
      tfaV: payload.twoFactor.two_fa_verified_at,
      demo: payload.user.demoBalance,
      self: payload.user.self_capital_balance,
      fun: payload.user.fundedBalance,
      bon: payload.user.bonusBalance,
      tReq: payload.user.totalTurnoverRequired,
      tCur: payload.user.currentTurnover,
      b100: payload.user.hasUsedBft100,
      aff: payload.user.affiliateBalance,
      ref: payload.user.totalReferralEarnings,
      refCnt: Number(payload.referralCount ?? 0),
      nCnt: Number(payload.notificationsUnreadCount ?? 0),
      nDig: String(payload.notificationsDigest ?? ""),
      upd: payload.user.updatedAt,
    },
    a: payload.accounts.map((x) => [
      x.id,
      x.tier,
      x.status,
      Number(x.currentBalance ?? x.balance ?? 0),
      Number(x.equity ?? 0),
      x.updatedAt ?? x.updated_at ?? "",
    ]),
    t: payload.trades.slice(0, 200).map((x) => [
      x.id,
      x.status,
      Number(x.pnl ?? x.netPnl ?? x.profit_loss ?? 0),
      Number(x.closePrice ?? x.exit_price ?? 0),
      x.closed_at ?? x.endTime ?? "",
      x.asset ?? x.asset_symbol ?? "",
      Number(x.investment ?? x.stake_amount ?? 0),
    ]),
    p: payload.payments.slice(0, 50).map((x) => [
      x.id,
      x.status,
      Number(x.amount ?? 0),
      x.type ?? x.tx_type ?? "",
    ]),
    w: payload.withdrawals.slice(0, 50).map((x) => [
      x.id,
      x.status,
      Number(x.gross_amount ?? x.amount ?? 0),
    ]),
    b: payload.bonuses.slice(0, 25).map((x) => [x.id, x.status, Number(x.bonus_amount ?? 0)]),
    c: payload.commissions.slice(0, 50).map((x) => [
      x.id,
      x.status,
      Number(x.commission_amount ?? x.amount ?? 0),
      Number(x.rate ?? 0),
    ]),
  });

  if (globalThis.crypto?.subtle?.digest) {
    const bytes = new TextEncoder().encode(canonical);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .slice(0, 12)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  // Deterministic non-crypto fallback (never used for security decisions)
  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function formatSseFrame(event: string, data: unknown, retryMs?: number): string {
  const retry = retryMs ? `retry: ${retryMs}\n` : "";
  return `${retry}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Compares two authoritative snapshots and returns the lightweight domain
 * invalidation events that changed between them (`account_updated`,
 * `trade_updated`, `auth_updated`, `kyc_updated`).
 */
export function diffRealtimeSnapshotDomains(
  prev: AuthoritativeRealtimeSnapshot | null | undefined,
  next: AuthoritativeRealtimeSnapshot
): RealtimeInvalidationEvent[] {
  if (!prev) return [...REALTIME_INVALIDATION_EVENTS];
  const events: RealtimeInvalidationEvent[] = [];

  const prevAccountSig = JSON.stringify({
    demo: prev.user.demoBalance,
    self: prev.user.self_capital_balance,
    fun: prev.user.fundedBalance,
    bon: prev.user.bonusBalance,
    tReq: prev.user.totalTurnoverRequired,
    tCur: prev.user.currentTurnover,
    b100: prev.user.hasUsedBft100,
    aff: prev.user.affiliateBalance,
    ref: prev.user.totalReferralEarnings,
    a: prev.accounts.map((x) => [
      x.id,
      x.status,
      Number(x.currentBalance ?? x.balance ?? 0),
      Number(x.equity ?? 0),
    ]),
    p: prev.payments.map((x) => [x.id, x.status, x.provider_payment_id ?? x.payment_id ?? ""]),
    w: prev.withdrawals.map((x) => [x.id, x.status, Number(x.gross_amount ?? x.amount ?? 0)]),
    b: prev.bonuses.length,
    c: prev.commissions.map((x) => [x.id, x.status, Number(x.commission_amount ?? x.amount ?? 0)]),
  });
  const nextAccountSig = JSON.stringify({
    demo: next.user.demoBalance,
    self: next.user.self_capital_balance,
    fun: next.user.fundedBalance,
    bon: next.user.bonusBalance,
    tReq: next.user.totalTurnoverRequired,
    tCur: next.user.currentTurnover,
    b100: next.user.hasUsedBft100,
    aff: next.user.affiliateBalance,
    ref: next.user.totalReferralEarnings,
    a: next.accounts.map((x) => [
      x.id,
      x.status,
      Number(x.currentBalance ?? x.balance ?? 0),
      Number(x.equity ?? 0),
    ]),
    p: next.payments.map((x) => [x.id, x.status, x.provider_payment_id ?? x.payment_id ?? ""]),
    w: next.withdrawals.map((x) => [x.id, x.status, Number(x.gross_amount ?? x.amount ?? 0)]),
    b: next.bonuses.length,
    c: next.commissions.map((x) => [x.id, x.status, Number(x.commission_amount ?? x.amount ?? 0)]),
  });
  if (prevAccountSig !== nextAccountSig) {
    events.push("account_updated");
  }
  const prevDepSig = JSON.stringify(
    prev.payments
      .filter((x) => String(x.tx_type || x.entry_type || "deposit").toLowerCase() === "deposit")
      .map((x) => [x.id, x.order_id ?? "", x.provider_payment_id ?? x.payment_id ?? "", x.status])
  );
  const nextDepSig = JSON.stringify(
    next.payments
      .filter((x) => String(x.tx_type || x.entry_type || "deposit").toLowerCase() === "deposit")
      .map((x) => [x.id, x.order_id ?? "", x.provider_payment_id ?? x.payment_id ?? "", x.status])
  );
  if (prevDepSig !== nextDepSig) {
    events.push("deposit_updated");
  }

  const prevTradeSig = JSON.stringify(
    prev.trades.map((x) => [
      x.id,
      x.status,
      Number(x.pnl ?? x.netPnl ?? x.profit_loss ?? 0),
      x.asset ?? x.asset_symbol ?? "",
      Number(x.investment ?? x.stake_amount ?? 0),
    ])
  );
  const nextTradeSig = JSON.stringify(
    next.trades.map((x) => [
      x.id,
      x.status,
      Number(x.pnl ?? x.netPnl ?? x.profit_loss ?? 0),
      x.asset ?? x.asset_symbol ?? "",
      Number(x.investment ?? x.stake_amount ?? 0),
    ])
  );
  if (prevTradeSig !== nextTradeSig) {
    events.push("trade_updated");
    const isOpen = (s: unknown) => {
      const n = String(s ?? "").trim().toLowerCase();
      return n === "open" || n === "pending" || n === "active";
    };
    const prevStatusById = new Map(prev.trades.map((t) => [String(t.id), String(t.status ?? "")]));
    const anyNewlySettled = next.trades.some((t) => {
      const id = String(t.id);
      const nextStatus = String(t.status ?? "");
      if (isOpen(nextStatus)) return false;
      const prevStatus = prevStatusById.get(id);
      return prevStatus !== undefined ? isOpen(prevStatus) : true;
    });
    if (anyNewlySettled) {
      events.push("trade_settled");
    }
  }

  const authChanged =
    Boolean(prev.twoFactor?.two_fa_enabled) !== Boolean(next.twoFactor?.two_fa_enabled) ||
    (prev.twoFactor?.two_fa_verified_at ?? null) !== (next.twoFactor?.two_fa_verified_at ?? null) ||
    String(prev.user.role || "") !== String(next.user.role || "") ||
    Boolean(prev.user.detailsConfirmed) !== Boolean(next.user.detailsConfirmed);
  if (authChanged) {
    events.push("auth_updated");
  }

  const kycChanged =
    String(prev.user.kycStatus || "") !== String(next.user.kycStatus || "") ||
    Boolean(prev.user.kycAutoVerified) !== Boolean(next.user.kycAutoVerified) ||
    (prev.user.kycVerifiedAt ?? null) !== (next.user.kycVerifiedAt ?? null) ||
    (prev.user.kycRejectionReason ?? null) !== (next.user.kycRejectionReason ?? null);
  if (kycChanged) {
    events.push("kyc_updated");
  }

  const prevRefSig = JSON.stringify({
    cnt: Number(prev.referralCount ?? 0),
    aff: prev.user.affiliateBalance,
    ref: prev.user.totalReferralEarnings,
    c: prev.commissions.map((x) => [x.id, x.status, Number(x.commission_amount ?? x.amount ?? 0)]),
  });
  const nextRefSig = JSON.stringify({
    cnt: Number(next.referralCount ?? 0),
    aff: next.user.affiliateBalance,
    ref: next.user.totalReferralEarnings,
    c: next.commissions.map((x) => [x.id, x.status, Number(x.commission_amount ?? x.amount ?? 0)]),
  });
  if (prevRefSig !== nextRefSig) {
    events.push("referral_updated");
  }

  if (String(prev.user.timezone || "") !== String(next.user.timezone || "")) {
    events.push("profile_updated");
  }

  if (
    Number(prev.notificationsUnreadCount ?? 0) !== Number(next.notificationsUnreadCount ?? 0) ||
    String(prev.notificationsDigest ?? "") !== String(next.notificationsDigest ?? "")
  ) {
    events.push("notifications_updated");
  }

  return events;
}

export async function buildAuthoritativeRealtimeSnapshot(params: {
  runQuery: SqlQueryFn;
  userRow: Record<string, any>;
  formattedUser: Record<string, any>;
  accounts: Record<string, any>[];
  twoFactor: AuthoritativeTwoFaState;
}): Promise<AuthoritativeRealtimeSnapshot> {
  const userId = String(params.userRow.id || "");
  const email = String(params.userRow.email || "");

  const refCode = String(params.userRow.referral_code || "").trim();
  const [tradesRaw, paymentsRaw, withdrawalsRaw, bonusesRaw, commissionsRaw, refCountRaw, notifMetaRaw] = await Promise.all([
    listUserTradesFromNeon(params.runQuery, params.userRow).catch(() => []),
    listUnifiedPaymentHistoryFromNeon(params.runQuery, params.userRow).catch(() => []),
    params.runQuery(
      `SELECT id, account_id, account_type, amount, wallet_or_method, tx_hash, status, created_at, processed_at
       FROM withdrawals
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [userId]
    ).catch(() => []),
    params.runQuery(
      `SELECT bh.id, bh.bonus_code, bh.deposit_amount, bh.bonus_amount, bh.turnover_required, bh.status, bh.created_at
       FROM bonus_history bh
       JOIN users u ON u.id = bh.user_id
       WHERE LOWER(u.email) = LOWER($1)
       ORDER BY bh.created_at DESC
       LIMIT 25`,
      [email]
    ).catch(() => []),
    params.runQuery(
      `SELECT ac.id, ac.tier_level, ac.commission_rate, ac.base_amount, ac.commission_amount, ac.status, ac.created_at
       FROM affiliate_commissions ac
       JOIN users eu ON eu.id = ac.earner_user_id
       WHERE LOWER(eu.email) = LOWER($1)
       ORDER BY ac.created_at DESC
       LIMIT 50`,
      [email]
    ).catch(() => []),
    params.runQuery(
      `SELECT COUNT(*)::int AS cnt FROM (
         SELECT DISTINCT LOWER(u.email) AS key
         FROM referral_edges re
         JOIN users eu ON eu.id = re.referrer_user_id
         JOIN users u ON u.id = re.referred_user_id
         WHERE LOWER(eu.email) = LOWER($1)
         UNION
         SELECT DISTINCT LOWER(email) AS key
         FROM user_profiles
         WHERE (referred_by = $2 OR ($3 <> '' AND UPPER(referred_by) = UPPER($3)))
           AND id <> $2
       ) combined_refs`,
      [email, userId, refCode]
    ).catch(() =>
      params.runQuery(
        `SELECT COUNT(*)::int AS cnt
         FROM user_profiles
         WHERE (referred_by = $1 OR ($2 <> '' AND UPPER(referred_by) = UPPER($2)))
           AND id <> $1`,
        [userId, refCode]
      ).catch(() => [{ cnt: 0 }])
    ),
    params.runQuery(
      `SELECT
         (SELECT COUNT(*)::int FROM user_notifications WHERE user_id = $1 AND is_read = FALSE) AS personal_unread,
         (SELECT COALESCE(MAX(created_at)::text, '') FROM user_notifications WHERE user_id = $1) AS personal_latest,
         (SELECT COUNT(*)::int FROM global_announcements ga
          WHERE ga.is_active = TRUE
            AND (ga.expires_at IS NULL OR ga.expires_at > NOW())
            AND NOT EXISTS (
              SELECT 1 FROM notification_reads nr
              WHERE nr.user_id = $1 AND nr.notification_id = ga.id
            )
         ) AS global_unread,
         (SELECT COALESCE(MAX(updated_at)::text, '') FROM global_announcements WHERE is_active = TRUE) AS global_latest,
         (SELECT COUNT(*)::int FROM notification_reads WHERE user_id = $1) AS reads_count`,
      [userId]
    ).catch(() => []),
  ]);
  const referralCount = Number(refCountRaw?.[0]?.cnt ?? 0);
  const notifMeta = notifMetaRaw?.[0] || {};
  const notificationsUnreadCount =
    Number(notifMeta.personal_unread ?? 0) + Number(notifMeta.global_unread ?? 0);
  const notificationsDigest = `${notifMeta.personal_unread ?? 0}:${notifMeta.personal_latest ?? ""}|${notifMeta.global_unread ?? 0}:${notifMeta.global_latest ?? ""}|${notifMeta.reads_count ?? 0}`;

  const trades = Array.isArray(tradesRaw) ? tradesRaw.slice(0, 50) : [];
  const payments = Array.isArray(paymentsRaw) ? paymentsRaw.slice(0, 100) : [];
  const withdrawals = (Array.isArray(withdrawalsRaw) ? withdrawalsRaw : []).map((r) => {
    const gross = Number(r.amount ?? 0);
    const fee = Number((gross * 0.03).toFixed(2));
    return {
      id: r.id,
      account_id: r.account_id,
      account_type: r.account_type,
      gross_amount: gross,
      fee_amount: fee,
      net_payout: Number((gross - fee).toFixed(2)),
      payment_method: "crypto_trc20",
      wallet_address: r.wallet_or_method,
      tx_hash: r.tx_hash || r.id,
      status: r.status,
      requested_at: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
      processed_at: r.processed_at ? new Date(r.processed_at).getTime() : null,
    };
  });
  const bonuses = (Array.isArray(bonusesRaw) ? bonusesRaw : []).map((r) => ({
    id: r.id,
    promo_code: r.bonus_code ?? r.promo_code ?? "",
    bonus_code: r.bonus_code ?? r.promo_code ?? "",
    deposit_amount: Number(r.deposit_amount ?? 0),
    bonus_amount: Number(r.bonus_amount ?? 0),
    turnover_required: Number(r.turnover_required ?? 0),
    status: r.status,
    created_at: r.created_at ? new Date(r.created_at).toISOString() : null,
  }));
  const commissions = (Array.isArray(commissionsRaw) ? commissionsRaw : []).map((r) => {
    const tierLevel = Number(r.tier_level ?? r.tier ?? 1);
    const rate = Number(r.commission_rate ?? r.rate ?? 0);
    return {
      id: r.id,
      tier_level: tierLevel,
      tier: tierLevel,
      commission_rate: rate,
      rate,
      base_amount: Number(r.base_amount ?? 0),
      commission_amount: Number(r.commission_amount ?? 0),
      status: r.status,
      created_at: r.created_at ? new Date(r.created_at).toISOString() : null,
    };
  });

  const safeUser = sanitizeUserForRealtime(params.formattedUser, params.twoFactor);
  const version = await computeRealtimeSnapshotVersion({
    user: safeUser,
    twoFactor: params.twoFactor,
    accounts: params.accounts,
    trades,
    payments,
    withdrawals,
    bonuses,
    commissions,
    referralCount,
    notificationsUnreadCount,
    notificationsDigest,
  });

  const nowMs = Date.now();
  return {
    ok: true,
    transport: "sse_neon_projection",
    source: "neon",
    syncedAt: new Date(nowMs).toISOString(),
    version,
    serverTime: nowMs,
    user: safeUser,
    twoFactor: params.twoFactor,
    accounts: params.accounts,
    trades,
    payments,
    withdrawals,
    bonuses,
    commissions,
    referralCount,
    notificationsUnreadCount,
    notificationsDigest,
  };
}
