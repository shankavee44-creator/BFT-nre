import crypto from "node:crypto";
import { queryNeon, runNeonTransaction, testAndInitNeonConnection } from "./neonDb.ts";
import { resolveAuthoritativeTwoFaFields } from "../utils/accountSync.ts";
import {
  computeTradeSettlementMath,
  isOpenTradeStatus,
  roundMoney2,
} from "../utils/tradeSettlementMath.ts";
import { normalizeUserTimezone } from "../utils/timezonePreference.ts";
import {
  computeFundedWithdrawalSplit,
  isFundedAccountBreachedOrInactive,
} from "../utils/neonUnifiedEngine.ts";
import { cancelWithdrawalAtomic } from "../utils/neonUnifiedOperations.ts";

const ADMIN_EMAILS = new Set([
  "shankavee44@gmail.com",
  "admin@bft.io",
  "viktor.v@quant-prop.io",
  "superadmin@bft.io",
]);

const COUNTRY_FLAGS: Record<string, string> = {
  "United States": "🇺🇸",
  "United Kingdom": "🇬🇧",
  "United Arab Emirates": "🇦🇪",
  "Sri Lanka": "🇱🇰",
  India: "🇮🇳",
  Bangladesh: "🇧🇩",
  Pakistan: "🇵🇰",
  Malaysia: "🇲🇾",
  Singapore: "🇸🇬",
  Indonesia: "🇮🇩",
  Nigeria: "🇳🇬",
  Kenya: "🇰🇪",
  "South Africa": "🇿🇦",
  Brazil: "🇧🇷",
  Canada: "🇨🇦",
  Australia: "🇦🇺",
  Germany: "🇩🇪",
  France: "🇫🇷",
  Philippines: "🇵🇭",
  Vietnam: "🇻🇳",
  Angola: "🇦🇴",
};

export function getCountryFlagNeon(country?: string | null): string {
  if (!country) return "🇺🇸";
  return COUNTRY_FLAGS[country] || "🌍";
}

// ============================================================================
// Password Hashing (scrypt) & Stateless HMAC Session Tokens
// ============================================================================

const FALLBACK_EPHEMERAL_SECRET = crypto.randomBytes(32).toString("hex");

function getSessionSigningKey(): Buffer {
  const seed =
    process.env.SESSION_SECRET ||
    process.env.DATABASE_URL ||
    FALLBACK_EPHEMERAL_SECRET;
  return crypto.createHash("sha256").update(`bft-neon-session::${seed}`).digest();
}

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

const PBKDF2_ITERATIONS = 100000;

export function hashPasswordPbkdf2Node(password: string): string {
  const saltHex = crypto.randomBytes(16).toString("hex");
  const derived = crypto
    .pbkdf2Sync(password, saltHex, PBKDF2_ITERATIONS, 32, "sha256")
    .toString("hex");
  return `pbkdf2$${PBKDF2_ITERATIONS}$${saltHex}$${derived}`;
}

export function verifyPasswordScrypt(password: string, storedHash?: string | null): boolean {
  if (!storedHash || typeof storedHash !== "string") return false;
  if (storedHash.startsWith("pbkdf2$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    const saltHex = parts[2];
    const expectedHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 10000 || !saltHex || !expectedHex) {
      return false;
    }
    const expected = Buffer.from(expectedHex, "hex");
    if (expected.length === 0) return false;
    const derived = crypto.pbkdf2Sync(password, saltHex, iterations, expected.length, "sha256");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  if (storedHash.startsWith("scrypt$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  return false;
}

const revokedNeonTokens = new Map<string, number>();

function hashSessionTokenKey(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function pruneRevokedNeonTokens(nowSec: number): void {
  if (revokedNeonTokens.size < 64) return;
  for (const [key, expSec] of revokedNeonTokens.entries()) {
    if (expSec > 0 && expSec < nowSec) {
      revokedNeonTokens.delete(key);
    }
  }
}

export function revokeNeonSessionToken(token: string | null | undefined): void {
  if (!token || typeof token !== "string") return;
  const trimmed = token.trim();
  if (!trimmed) return;
  const nowSec = Math.floor(Date.now() / 1000);
  pruneRevokedNeonTokens(nowSec);

  let expSec = nowSec + 30 * 24 * 60 * 60;
  let jti = "";
  try {
    const parts = trimmed.split(".");
    if (parts.length === 3) {
      const decoded = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      if (decoded?.exp && Number.isFinite(Number(decoded.exp))) {
        expSec = Number(decoded.exp);
      }
      if (decoded?.jti) {
        jti = String(decoded.jti);
      }
    }
  } catch {
    // still revoke raw token hash
  }

  revokedNeonTokens.set(hashSessionTokenKey(trimmed), expSec);
  if (jti) {
    revokedNeonTokens.set(`jti:${jti}`, expSec);
  }
}

export function isNeonSessionTokenRevoked(token: string, jti?: string): boolean {
  if (!token) return false;
  if (revokedNeonTokens.has(hashSessionTokenKey(token))) return true;
  if (jti && revokedNeonTokens.has(`jti:${jti}`)) return true;
  return false;
}

export function createNeonSessionToken(
  userId: string,
  email: string,
  rememberMe: boolean = true
): { token: string; expiresAt: number } {
  const ttlMs = (rememberMe ? 30 : 1) * 24 * 60 * 60 * 1000;
  const expiresAt = Date.now() + ttlMs;
  const jti = crypto.randomBytes(12).toString("hex");
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      email: email.toLowerCase(),
      jti,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(expiresAt / 1000),
    })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSessionSigningKey())
    .update(`${header}.${payload}`)
    .digest("base64url");
  return { token: `${header}.${payload}.${sig}`, expiresAt };
}

export function verifyNeonSessionToken(
  token: string
): { sub: string; email?: string; exp?: number; jti?: string } | null {
  if (!token || typeof token !== "string") return null;
  const trimmed = token.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  try {
    const expectedSig = crypto
      .createHmac("sha256", getSessionSigningKey())
      .update(`${header}.${payload}`)
      .digest("base64url");
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    const isSignedByUs =
      sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);

    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (decoded?.exp && Date.now() / 1000 > Number(decoded.exp)) {
      return null;
    }
    const jti = decoded?.jti ? String(decoded.jti) : undefined;
    if (isNeonSessionTokenRevoked(trimmed, jti)) {
      return null;
    }
    if (isSignedByUs && (decoded?.sub || decoded?.email)) {
      return {
        sub: String(decoded.sub || ""),
        email: decoded.email ? String(decoded.email).toLowerCase() : undefined,
        exp: Number(decoded.exp || 0),
        jti,
      };
    }
    return null;
  } catch {
    return null;
  }
}

// ============================================================================
// Pure Formatting Helpers (Unit-Testable)
// ============================================================================

export function generateStableNumericId(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return 10000000 + (Math.abs(hash) % 89999999);
}

export function generateReferralCode(seed: string): string {
  const digest = crypto.createHash("sha256").update(seed).digest("hex").slice(0, 6).toUpperCase();
  return `BFT-${digest}`;
}

export function formatNeonUserProfile(
  row: Record<string, any>,
  latestKyc?: Record<string, any> | null,
  authoritativeSelfBalance?: number | null
) {
  const email = String(row.email || "").trim().toLowerCase();
  const isAdmin =
    Boolean(row.is_admin) ||
    String(row.role || "").toLowerCase() === "admin" ||
    ADMIN_EMAILS.has(email);
  const kycStatus = String(row.kyc_status || "unverified").toLowerCase();
  const detailsConfirmed = Boolean(
    row.details_confirmed || kycStatus === "verified" || kycStatus === "pending"
  );
  const country = row.country || "United States";
  const resolvedDocType = row.kyc_document_type || latestKyc?.document_type || "ID Card";
  const resolvedDocNumber = row.kyc_document_number || latestKyc?.document_number || "";
  const rawSubmittedAt = row.kyc_submitted_at || latestKyc?.submitted_at || null;
  const resolvedSubmittedAt = rawSubmittedAt
    ? (() => {
        const d = new Date(rawSubmittedAt);
        return Number.isNaN(d.getTime()) ? "" : d.toISOString();
      })()
    : "";
  const rawVerifiedAt = row.kyc_verified_at || (kycStatus === "verified" ? latestKyc?.reviewed_at : null) || null;
  const resolvedVerifiedAt = rawVerifiedAt
    ? (() => {
        const d = new Date(rawVerifiedAt);
        return Number.isNaN(d.getTime()) ? "" : d.toISOString();
      })()
    : "";
  const rawReviewedAt = row.kyc_reviewed_at || latestKyc?.reviewed_at || null;
  const resolvedReviewedAt = rawReviewedAt
    ? (() => {
        const d = new Date(rawReviewedAt);
        return Number.isNaN(d.getTime()) ? "" : d.toISOString();
      })()
    : "";
  const kycAutoVerified = Boolean(row.kyc_auto_verified ?? latestKyc?.auto_verified ?? false);
  const kycRejectionReason = row.kyc_rejection_reason || latestKyc?.rejection_reason || "";
  const kycStorageProvider = row.kyc_storage_provider || latestKyc?.storage_provider || "";
  const frontUrl = row.kyc_front_url || latestKyc?.document_front_url || "";
  const backUrl = row.kyc_back_url || latestKyc?.document_back_url || "";
  const selfieUrl = row.kyc_selfie_url || latestKyc?.selfie_url || "";

  return {
    id: String(row.id),
    email,
    fullName: row.full_name || latestKyc?.full_name || "",
    full_name: row.full_name || latestKyc?.full_name || "",
    phone: row.phone || "",
    country,
    timezone: normalizeUserTimezone(row.timezone),
    flag: getCountryFlagNeon(country),
    address: row.address || "",
    dateOfBirth:
      row.date_of_birth ||
      (latestKyc?.date_of_birth
        ? new Date(latestKyc.date_of_birth).toISOString().split("T")[0]
        : ""),
    telegramHandle: row.telegram_handle || "",
    avatarUrl: row.avatar_url ?? "",
    avatar_url: row.avatar_url ?? "",
    numericId: row.numeric_id ? String(row.numeric_id) : String(generateStableNumericId(String(row.id || email))),
    numeric_id: row.numeric_id ? String(row.numeric_id) : String(generateStableNumericId(String(row.id || email))),
    role: isAdmin ? "admin" : row.role || "trader",
    isAdmin,
    referralCode: row.referral_code || "",
    referredBy: row.referred_by || null,
    detailsConfirmed,
    details_confirmed: detailsConfirmed,
    profileLocked: detailsConfirmed,
    kycStatus,
    kyc_status: kycStatus,
    kycAutoVerified,
    kyc_auto_verified: kycAutoVerified,
    kycDocType: resolvedDocType,
    kycDocumentType: resolvedDocType,
    kycDocumentNumber: resolvedDocNumber,
    kycFrontDocumentUrl: frontUrl,
    kycBackDocumentUrl: backUrl,
    kycSelfieUrl: selfieUrl,
    kycDocumentFileName: latestKyc?.front_file_name || "",
    kycBackDocumentFileName: latestKyc?.back_file_name || "",
    kycSelfieFileName: latestKyc?.selfie_file_name || "",
    kycSubmittedAt: resolvedSubmittedAt,
    kycVerifiedAt: resolvedVerifiedAt,
    kyc_verified_at: resolvedVerifiedAt,
    kycReviewedAt: resolvedReviewedAt,
    kycReviewedBy: row.kyc_reviewed_by || latestKyc?.reviewed_by || "",
    kycRejectionReason,
    kyc_rejection_reason: kycRejectionReason,
    kycStorageProvider,
    ...(() => {
      const twoFa = resolveAuthoritativeTwoFaFields(
        row,
        row.canonical_two_fa_enabled !== undefined ||
          row.canonical_two_fa_verified_at !== undefined ||
          row.canonical_two_fa_secret !== undefined
          ? {
              two_fa_enabled: row.canonical_two_fa_enabled,
              two_fa_secret: row.canonical_two_fa_secret,
              two_fa_verified_at: row.canonical_two_fa_verified_at,
              updated_at: row.canonical_two_fa_updated_at,
            }
          : null
      );
      return {
        two_fa_enabled: twoFa.two_fa_enabled,
        is2faEnabled: twoFa.is2faEnabled,
        twoFactorEnabled: twoFa.twoFactorEnabled,
        two_fa_configured: twoFa.two_fa_configured,
        has2faSecret: twoFa.hasSecret,
        two_fa_verified_at: twoFa.two_fa_verified_at,
        twoFaVerifiedAt: twoFa.twoFaVerifiedAt,
      };
    })(),
    balance:
      typeof authoritativeSelfBalance === "number" && Number.isFinite(authoritativeSelfBalance)
        ? authoritativeSelfBalance
        : Number(row.balance ?? 0),
    selfBalance:
      typeof authoritativeSelfBalance === "number" && Number.isFinite(authoritativeSelfBalance)
        ? authoritativeSelfBalance
        : Number(row.self_balance ?? 0),
    self_capital_balance:
      typeof authoritativeSelfBalance === "number" && Number.isFinite(authoritativeSelfBalance)
        ? authoritativeSelfBalance
        : Number(row.self_balance ?? 0),
    demoBalance: Number(row.demo_balance ?? 10000),
    fundedBalance: Number(row.funded_balance ?? 0),
    bonusBalance: Number(row.bonus_balance ?? 0),
    bonus_balance: Number(row.bonus_balance ?? 0),
    totalTurnoverRequired: Number(row.total_turnover_required ?? 0),
    total_turnover_required: Number(row.total_turnover_required ?? 0),
    currentTurnover: Number(row.current_turnover ?? 0),
    current_turnover: Number(row.current_turnover ?? 0),
    hasUsedBft100: Boolean(row.has_used_bft100),
    has_used_bft100: Boolean(row.has_used_bft100),
    affiliateBalance: Number(row.affiliate_balance ?? 0),
    totalReferralEarnings: Number(row.total_referral_earnings ?? 0),
    affiliateTier: row.affiliate_tier || "basic",
    activeFundedReferralsCount: Number(row.active_funded_referrals_count ?? 0),
    onboardingCompleted: Boolean(row.onboarding_completed),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

export function mapNeonAccountsToTradingAccounts(params: {
  userId: string;
  userEmail: string;
  fundedRows: Record<string, any>[];
  selfRows: Record<string, any>[];
  demoRows: Record<string, any>[];
}) {
  const { userId, userEmail, fundedRows, selfRows, demoRows } = params;
  const result: Record<string, any>[] = [];

  for (const f of fundedRows) {
    const size = Number(f.account_size ?? 10000);
    const bal = Number(f.balance ?? size);
    const eq = Number(f.equity ?? bal);
    const status = String(f.status || "active").toLowerCase();
    const maxDrawdown = Number(f.max_drawdown ?? 12);
    const dailyLimit = Number(f.daily_loss_limit_percent ?? 5);
    const tier = String(f.tier || "instant");
    const phase = String(f.phase || "funded");
    result.push({
      id: String(f.id),
      ownerId: userId,
      ownerEmail: userEmail,
      tier,
      tierName: String(f.plan_name || `$${size.toLocaleString()} Funded`),
      size,
      initialBalance: size,
      currentBalance: bal,
      equity: eq,
      startingDayEquity: Number(f.starting_day_equity ?? eq),
      dailyLossLimitPercent: dailyLimit,
      maxOverallLossPercent: maxDrawdown,
      profitTargetPercent: f.profit_target !== null && f.profit_target !== undefined ? Number(f.profit_target) : 0,
      maxRiskPerTradePercent: 5,
      status,
      ...(f.state ? { state: String(f.state).toLowerCase() } : {}),
      ...(f.account_status ? { account_status: String(f.account_status).toLowerCase() } : {}),
      phase,
      accountCategory: "funded",
      breachReason: f.breach_reason || undefined,
      breachType:
        status.includes("breach") || status === "failed" || Boolean(f.breached_at) || Boolean(f.is_breached)
          ? status.includes("soft")
            ? "soft"
            : "hard"
          : undefined,
      breachedAt: f.breached_at ? new Date(f.breached_at).getTime() : undefined,
      breached_at: f.breached_at ? new Date(f.breached_at).toISOString() : null,
      disabled_at: f.disabled_at ? new Date(f.disabled_at).toISOString() : null,
      closed_at: f.closed_at ? new Date(f.closed_at).toISOString() : null,
      ...(typeof f.is_breached === "boolean" ? { is_breached: f.is_breached, isBreached: f.is_breached } : {}),
      is_active: typeof f.is_active === "boolean" ? f.is_active : undefined,
      isActive: typeof f.is_active === "boolean" ? f.is_active : undefined,
      ...(typeof f.active === "boolean" ? { active: f.active } : {}),
      tradesCount: Number(f.trades_count ?? 0),
      winRate: Number(f.win_rate ?? 0),
      tradingDaysCompleted: 1,
      dailyWithdrawalsUnlocked: Boolean(f.daily_withdrawals_unlocked),
      firstWithdrawalCompleted: Boolean(f.first_withdrawal_completed),
      createdDate: f.created_at
        ? new Date(f.created_at).toISOString().split("T")[0]
        : new Date().toISOString().split("T")[0],
      createdAt: f.created_at ? new Date(f.created_at).getTime() : Date.now(),
    });
  }

  for (const s of selfRows) {
    const bal = Number(s.balance ?? 0);
    const eq = Number(s.equity ?? bal);
    const status = String(s.status || "active").toLowerCase();
    result.push({
      id: String(s.id),
      ownerId: userId,
      ownerEmail: userEmail,
      tier: "personal",
      tierName: String(s.account_label || "Live Account (Self-Funded)"),
      size: Math.max(bal, 0),
      initialBalance: bal,
      depositedCapital: bal,
      currentBalance: bal,
      equity: eq,
      startingDayEquity: eq,
      dailyLossLimitPercent: 10,
      maxOverallLossPercent: 100,
      maxRiskPerTradePercent: 100,
      status,
      phase: "personal_live",
      accountCategory: "personal_live",
      breachReason: s.breach_reason || undefined,
      tradesCount: 0,
      winRate: 0,
      tradingDaysCompleted: 0,
      dailyWithdrawalsUnlocked: true,
      firstWithdrawalCompleted: false,
      createdDate: s.created_at
        ? new Date(s.created_at).toISOString().split("T")[0]
        : new Date().toISOString().split("T")[0],
      createdAt: s.created_at ? new Date(s.created_at).getTime() : Date.now(),
    });
  }

  for (const d of demoRows) {
    const bal = Number(d.balance ?? 10000);
    const status = String(d.status || "active").toLowerCase();
    result.push({
      id: String(d.id),
      ownerId: userId,
      ownerEmail: userEmail,
      tier: "demo",
      tierName: "Demo Account",
      size: bal,
      initialBalance: bal,
      currentBalance: bal,
      equity: bal,
      startingDayEquity: bal,
      dailyLossLimitPercent: 100,
      maxOverallLossPercent: 100,
      maxRiskPerTradePercent: 100,
      status,
      phase: "demo",
      accountCategory: "demo",
      tradesCount: 0,
      winRate: 0,
      tradingDaysCompleted: 0,
      dailyWithdrawalsUnlocked: false,
      firstWithdrawalCompleted: false,
      createdDate: d.created_at
        ? new Date(d.created_at).toISOString().split("T")[0]
        : new Date().toISOString().split("T")[0],
      createdAt: d.created_at ? new Date(d.created_at).getTime() : Date.now(),
    });
  }

  return result;
}

// ============================================================================
// Neon PostgreSQL Queries — User Profiles
// ============================================================================

export async function findNeonUser(params: {
  userId?: string | null;
  email?: string | null;
}, runQuery: typeof queryNeon = queryNeon): Promise<Record<string, any> | null> {
  await testAndInitNeonConnection();
  const cleanId = params.userId ? String(params.userId).trim() : "";
  const cleanEmail = params.email ? String(params.email).trim().toLowerCase() : "";

  const hydrateCanonicalTwoFa = async (profileRow: Record<string, any> | null) => {
    if (!profileRow) return null;
    const email = String(profileRow.email || "").trim().toLowerCase();
    if (!email) return profileRow;
    const canonicalRows = await runQuery(
      "SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
      [email]
    ).catch(() => []);
    const canonical = canonicalRows[0];
    if (!canonical) return profileRow;
    const resolved = resolveAuthoritativeTwoFaFields(profileRow, canonical);
    return {
      ...profileRow,
      is_2fa_enabled: resolved.two_fa_enabled,
      two_fa_enabled: resolved.two_fa_enabled,
      two_fa_verified_at: resolved.two_fa_verified_at,
      canonical_two_fa_enabled: canonical.two_fa_enabled,
      canonical_two_fa_secret: canonical.two_fa_secret,
      canonical_two_fa_verified_at: canonical.two_fa_verified_at ?? null,
      canonical_two_fa_updated_at: canonical.updated_at ?? null,
    };
  };

  if (cleanId) {
    const byId = await runQuery("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1", [cleanId]);
    if (byId[0]) return hydrateCanonicalTwoFa(byId[0]);
  }
  if (cleanEmail) {
    const byEmail = await runQuery(
      "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1",
      [cleanEmail]
    );
    if (byEmail[0]) return hydrateCanonicalTwoFa(byEmail[0]);
  }
  return null;
}

export async function findNeonUserByReferralCode(
  code: string,
  runQuery: typeof queryNeon = queryNeon
): Promise<Record<string, any> | null> {
  await testAndInitNeonConnection();
  const clean = String(code || "").trim().toUpperCase();
  if (!clean) return null;
  const rows = await runQuery(
    "SELECT * FROM user_profiles WHERE UPPER(referral_code) = $1 LIMIT 1",
    [clean]
  );
  return rows[0] || null;
}

export async function ensureNeonUserProfile(params: {
  id?: string | null;
  email?: string | null;
  fullName?: string | null;
  referralCode?: string | null;
  sponsorCode?: string | null;
  passwordHash?: string | null;
}, runQuery: typeof queryNeon = queryNeon): Promise<Record<string, any>> {
  await testAndInitNeonConnection();

  const existing = await findNeonUser({ userId: params.id, email: params.email }, runQuery);
  if (existing) {
    let resolvedRow = existing;
    const incomingName = params.fullName ? String(params.fullName).trim() : "";
    const needsPasswordSet = Boolean(params.passwordHash && !existing.password_hash);
    const needsNameSet = Boolean(incomingName && !String(existing.full_name || "").trim());
    if (needsPasswordSet || needsNameSet) {
      const updated = await runQuery(
        `UPDATE user_profiles
         SET password_hash = COALESCE(password_hash, $1),
             full_name = COALESCE(NULLIF(full_name, ''), $2),
             updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [params.passwordHash || null, incomingName || null, existing.id]
      );
      resolvedRow = updated[0] || existing;
    }
    await ensureDefaultNeonAccounts(String(resolvedRow.id), runQuery);
    return resolvedRow;
  }

  const cleanEmail =
    (params.email ? String(params.email).trim().toLowerCase() : "") ||
    `${(params.id || "trader").replace(/[^a-zA-Z0-9]/g, "").toLowerCase().slice(0, 16) || "trader"}@bft.io`;
  const targetId =
    (params.id && String(params.id).trim()) ||
    `usr_${crypto.createHash("sha256").update(cleanEmail).digest("hex").slice(0, 16)}`;
  const cleanName =
    (params.fullName && String(params.fullName).trim()) ||
    cleanEmail
      .split("@")[0]
      .replace(/[._-]+/g, " ")
      .replace(/\b\w/g, (l) => l.toUpperCase());

  let sponsorId: string | null = null;
  if (params.sponsorCode) {
    const sponsor = await findNeonUserByReferralCode(params.sponsorCode, runQuery);
    if (sponsor && sponsor.id !== targetId) {
      sponsorId = String(sponsor.id);
    }
  }

  const refCode =
    (params.referralCode && String(params.referralCode).trim().toUpperCase()) ||
    generateReferralCode(`${targetId}:${cleanEmail}`);
  const numericId = generateStableNumericId(`${targetId}:${cleanEmail}`);
  const isAdmin = ADMIN_EMAILS.has(cleanEmail);

  const rows = await runQuery(
    `
    INSERT INTO user_profiles (
      id, email, full_name, referral_code, referred_by,
      numeric_id, is_admin, role, password_hash,
      details_confirmed, kyc_status, country,
      balance, self_balance, demo_balance, funded_balance,
      created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5,
      $6, $7, $8, $9,
      FALSE, 'unverified', 'United States',
      0, 0, 10000, 0,
      NOW(), NOW()
    )
    ON CONFLICT (email) DO UPDATE SET
      full_name = COALESCE(NULLIF(user_profiles.full_name, ''), EXCLUDED.full_name),
      password_hash = COALESCE(user_profiles.password_hash, EXCLUDED.password_hash),
      updated_at = NOW()
    RETURNING *
    `,
    [
      targetId,
      cleanEmail,
      cleanName,
      refCode,
      sponsorId,
      numericId,
      isAdmin,
      isAdmin ? "admin" : "trader",
      params.passwordHash || null,
    ]
  );

  const user = rows[0];
  await ensureDefaultNeonAccounts(String(user.id), runQuery);
  return user;
}

export async function updateNeonUserProfile(params: {
  userId?: string | null;
  email?: string | null;
  fullName?: string;
  phone?: string;
  country?: string;
  timezone?: string;
  address?: string;
  dateOfBirth?: string;
  telegramHandle?: string;
  avatarUrl?: string | null;
  detailsConfirmed?: boolean;
  kycStatus?: string;
  demoBalance?: number;
  selfBalance?: number;
  fundedBalance?: number;
  onboardingCompleted?: boolean;
  is2faEnabled?: boolean;
  totpSecret?: string | null;
}): Promise<Record<string, any>> {
  await testAndInitNeonConnection();

  // Ensure the user row exists first so UPDATE/UPSERT never affects 0 rows
  const existing = await ensureNeonUserProfile({
    id: params.userId,
    email: params.email,
    fullName: params.fullName,
  });

  const isLocked =
    Boolean(existing.details_confirmed) ||
    String(existing.kyc_status || "").toLowerCase() === "verified" ||
    String(existing.kyc_status || "").toLowerCase() === "pending";

  const nextFullName =
    !isLocked && params.fullName !== undefined && params.fullName.trim() !== ""
      ? params.fullName.trim()
      : existing.full_name;
  const nextAddress =
    !isLocked && params.address !== undefined
      ? params.address.trim()
      : existing.address;
  const nextDob =
    !isLocked && params.dateOfBirth !== undefined
      ? params.dateOfBirth.trim()
      : existing.date_of_birth;
  const nextCountry =
    !isLocked && params.country !== undefined && params.country.trim() !== ""
      ? params.country.trim()
      : existing.country;

  const nextPhone = params.phone !== undefined ? params.phone.trim() : existing.phone;
  const nextTelegram =
    params.telegramHandle !== undefined ? params.telegramHandle.trim() : existing.telegram_handle;

  // Explicit empty string or null clears avatar_url; undefined preserves existing avatar_url
  const nextAvatarUrl =
    params.avatarUrl === undefined
      ? existing.avatar_url
      : params.avatarUrl === null || params.avatarUrl === ""
      ? null
      : String(params.avatarUrl);

  const nextDetailsConfirmed =
    params.detailsConfirmed !== undefined
      ? Boolean(params.detailsConfirmed)
      : Boolean(existing.details_confirmed);

  const nextKycStatus =
    params.kycStatus !== undefined && params.kycStatus.trim() !== ""
      ? params.kycStatus.trim().toLowerCase()
      : existing.kyc_status;

  const nextDemoBalance =
    params.demoBalance !== undefined && Number.isFinite(params.demoBalance)
      ? Number(params.demoBalance)
      : Number(existing.demo_balance ?? 10000);

  const nextSelfBalance =
    params.selfBalance !== undefined && Number.isFinite(params.selfBalance)
      ? Number(params.selfBalance)
      : Number(existing.self_balance ?? 0);

  const nextFundedBalance =
    params.fundedBalance !== undefined && Number.isFinite(params.fundedBalance)
      ? Number(params.fundedBalance)
      : Number(existing.funded_balance ?? 0);

  const nextOnboarding =
    params.onboardingCompleted !== undefined
      ? Boolean(params.onboardingCompleted)
      : Boolean(existing.onboarding_completed);

  const next2fa =
    params.is2faEnabled !== undefined
      ? Boolean(params.is2faEnabled)
      : Boolean(existing.is_2fa_enabled);

  const nextTotpSecret =
    params.totpSecret !== undefined ? params.totpSecret : existing.totp_secret;

  const nextTimezone =
    params.timezone !== undefined && params.timezone.trim() !== ""
      ? normalizeUserTimezone(params.timezone)
      : normalizeUserTimezone(existing.timezone);

  const rows = await queryNeon(
    `
    INSERT INTO user_profiles (
      id, email, full_name, phone, country, timezone, address, date_of_birth, telegram_handle,
      avatar_url, details_confirmed, kyc_status,
      demo_balance, self_balance, funded_balance, balance,
      onboarding_completed, is_2fa_enabled, totp_secret,
      created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $18, $6, $7, $8,
      $9, $10, $11,
      $12, $13, $14, $13,
      $15, $16, $17,
      NOW(), NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      full_name = EXCLUDED.full_name,
      phone = EXCLUDED.phone,
      country = EXCLUDED.country,
      timezone = EXCLUDED.timezone,
      address = EXCLUDED.address,
      date_of_birth = EXCLUDED.date_of_birth,
      telegram_handle = EXCLUDED.telegram_handle,
      avatar_url = EXCLUDED.avatar_url,
      details_confirmed = EXCLUDED.details_confirmed,
      kyc_status = EXCLUDED.kyc_status,
      demo_balance = EXCLUDED.demo_balance,
      self_balance = EXCLUDED.self_balance,
      funded_balance = EXCLUDED.funded_balance,
      balance = EXCLUDED.balance,
      onboarding_completed = EXCLUDED.onboarding_completed,
      is_2fa_enabled = EXCLUDED.is_2fa_enabled,
      totp_secret = EXCLUDED.totp_secret,
      updated_at = NOW()
    RETURNING *
    `,
    [
      existing.id,
      existing.email,
      nextFullName,
      nextPhone,
      nextCountry,
      nextAddress,
      nextDob,
      nextTelegram,
      nextAvatarUrl,
      nextDetailsConfirmed,
      nextKycStatus,
      nextDemoBalance,
      nextSelfBalance,
      nextFundedBalance,
      nextOnboarding,
      next2fa,
      nextTotpSecret,
      nextTimezone,
    ]
  );

  if (!rows[0]) {
    throw new Error("Failed to persist user profile changes in Neon PostgreSQL.");
  }
  return rows[0];
}

export async function updateNeonUserTimezone(
  userId: string,
  timezone: string
): Promise<Record<string, any> | null> {
  await testAndInitNeonConnection();
  const normalized = normalizeUserTimezone(timezone);
  const rows = await queryNeon(
    `UPDATE user_profiles
     SET timezone = $1, updated_at = NOW()
     WHERE id = $2
     RETURNING *`,
    [normalized, userId]
  );
  return rows[0] || null;
}

export async function lockNeonUserProfile(params: {
  userId?: string | null;
  email?: string | null;
  fullName: string;
  address: string;
  dateOfBirth: string;
  country: string;
  phone?: string;
  telegramHandle?: string;
}): Promise<Record<string, any>> {
  const fullName = String(params.fullName || "").trim();
  const address = String(params.address || "").trim();
  const dateOfBirth = String(params.dateOfBirth || "").trim();
  const country = String(params.country || "United States").trim();

  if (!fullName || !address || !dateOfBirth) {
    throw new Error("Full Name, Address, Date of Birth, and Country are required to confirm details.");
  }

  return updateNeonUserProfile({
    userId: params.userId,
    email: params.email,
    fullName,
    address,
    dateOfBirth,
    country,
    phone: params.phone,
    telegramHandle: params.telegramHandle,
    detailsConfirmed: true,
  });
}

// ============================================================================
// Neon PostgreSQL Queries — KYC Verifications
// ============================================================================

export async function getLatestNeonKycVerification(userId: string): Promise<Record<string, any> | null> {
  await testAndInitNeonConnection();
  const rows = await queryNeon(
    "SELECT * FROM kyc_verifications WHERE user_id = $1 ORDER BY submitted_at DESC LIMIT 1",
    [userId]
  );
  return rows[0] || null;
}

export async function submitNeonKycVerification(params: {
  userId?: string | null;
  email?: string | null;
  fullName?: string;
  address?: string;
  dateOfBirth?: string;
  country?: string;
  docType: string;
  documentNumber?: string;
  frontDocumentUrl?: string;
  backDocumentUrl?: string;
  selfieUrl?: string;
  frontFileName?: string;
  backFileName?: string;
  selfieFileName?: string;
  storageProvider?: string;
  autoVerified?: boolean;
  status: "pending" | "verified" | "rejected";
}): Promise<{ userRow: Record<string, any>; kycRow: Record<string, any> }> {
  await testAndInitNeonConnection();

  const ensuredUser = await ensureNeonUserProfile({
    id: params.userId,
    email: params.email,
    fullName: params.fullName,
  });

  const cleanName = String(params.fullName || ensuredUser.full_name || "Verified Trader").trim();
  const cleanDocType = String(params.docType || "ID Card").trim();
  const cleanDocNum = params.documentNumber ? String(params.documentNumber).trim() : null;
  const cleanFrontUrl = params.frontDocumentUrl ? String(params.frontDocumentUrl).trim() : null;
  const cleanBackUrl = params.backDocumentUrl ? String(params.backDocumentUrl).trim() : null;
  const cleanSelfieUrl = params.selfieUrl ? String(params.selfieUrl).trim() : null;
  const storageProvider =
    params.storageProvider ||
    ([cleanFrontUrl, cleanBackUrl, cleanSelfieUrl].some((u) => u?.startsWith("/api/kyc/document/"))
      ? "r2"
      : [cleanFrontUrl, cleanBackUrl, cleanSelfieUrl].some((u) => u?.startsWith("data:"))
      ? "neon_inline"
      : "metadata_ref");
  const isAutoVerified = params.status === "verified" ? Boolean(params.autoVerified ?? true) : false;

  const rawDob = String(params.dateOfBirth || ensuredUser.date_of_birth || "").trim();
  const validSqlDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDob) ? rawDob : null;

  const kycId = `KYC-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const nowIso = new Date().toISOString();
  const reviewedAt = params.status === "verified" ? nowIso : null;

  const { userRow, kycRow } = await runNeonTransaction(async (txQuery) => {
    const kycRows = await txQuery(
      `
      INSERT INTO kyc_verifications (
        id, user_id, full_name, date_of_birth, document_type, document_number,
        document_front_url, document_back_url, selfie_url,
        front_file_name, back_file_name, selfie_file_name,
        status, rejection_reason, submitted_at, reviewed_at, auto_verified, storage_provider
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9,
        $10, $11, $12,
        $13, NULL, NOW(), $14, $15, $16
      )
      RETURNING *
      `,
      [
        kycId,
        ensuredUser.id,
        cleanName,
        validSqlDate,
        cleanDocType,
        cleanDocNum,
        cleanFrontUrl,
        cleanBackUrl,
        cleanSelfieUrl,
        params.frontFileName || null,
        params.backFileName || null,
        params.selfieFileName || null,
        params.status,
        reviewedAt,
        isAutoVerified,
        storageProvider,
      ]
    );

    const updatedRows = await txQuery(
      `
      UPDATE user_profiles
      SET kyc_status = $1,
          kyc_auto_verified = $2,
          kyc_document_type = $3,
          kyc_document_number = $4,
          kyc_front_url = $5,
          kyc_back_url = $6,
          kyc_selfie_url = $7,
          kyc_storage_provider = $8,
          kyc_submitted_at = NOW(),
          kyc_verified_at = CASE WHEN $1 = 'verified' THEN NOW() ELSE NULL END,
          kyc_reviewed_at = CASE WHEN $1 = 'verified' THEN NOW() ELSE kyc_reviewed_at END,
          kyc_rejection_reason = NULL,
          details_confirmed = TRUE,
          full_name = COALESCE(NULLIF(full_name, ''), NULLIF($9::text, ''), full_name),
          address = COALESCE(NULLIF(address, ''), NULLIF($10::text, ''), address),
          date_of_birth = COALESCE(NULLIF(date_of_birth, ''), NULLIF($11::text, ''), date_of_birth),
          country = COALESCE(NULLIF(country, ''), NULLIF($12::text, ''), country),
          updated_at = NOW()
      WHERE id = $13
      RETURNING *
      `,
      [
        params.status,
        isAutoVerified,
        cleanDocType,
        cleanDocNum,
        cleanFrontUrl,
        cleanBackUrl,
        cleanSelfieUrl,
        storageProvider,
        cleanName,
        String(params.address || "").trim(),
        validSqlDate || "",
        String(params.country || "").trim(),
        ensuredUser.id,
      ]
    );

    return {
      userRow: updatedRows[0] || {
        ...ensuredUser,
        kyc_status: params.status,
        kyc_auto_verified: isAutoVerified,
        kyc_document_type: cleanDocType,
        kyc_document_number: cleanDocNum,
        kyc_front_url: cleanFrontUrl,
        kyc_back_url: cleanBackUrl,
        kyc_selfie_url: cleanSelfieUrl,
        kyc_storage_provider: storageProvider,
        kyc_submitted_at: nowIso,
        kyc_verified_at: params.status === "verified" ? nowIso : null,
        kyc_rejection_reason: null,
        details_confirmed: true,
      },
      kycRow: kycRows[0] || {
        id: kycId,
        user_id: ensuredUser.id,
        full_name: cleanName,
        date_of_birth: validSqlDate,
        document_type: cleanDocType,
        document_number: cleanDocNum,
        document_front_url: cleanFrontUrl,
        document_back_url: cleanBackUrl,
        selfie_url: cleanSelfieUrl,
        front_file_name: params.frontFileName || null,
        back_file_name: params.backFileName || null,
        selfie_file_name: params.selfieFileName || null,
        status: params.status,
        auto_verified: isAutoVerified,
        storage_provider: storageProvider,
        submitted_at: nowIso,
        reviewed_at: reviewedAt,
      },
    };
  });

  return { userRow, kycRow };
}

// ============================================================================
// Neon PostgreSQL Queries — Accounts (Funded, Self-Funded, Demo)
// ============================================================================

export async function ensureDefaultNeonAccounts(
  userId: string,
  runQuery: typeof queryNeon = queryNeon
): Promise<void> {
  await testAndInitNeonConnection();

  const existingDemo = await runQuery(
    "SELECT id FROM demo_accounts WHERE user_id = $1 LIMIT 1",
    [userId]
  );
  if (existingDemo.length === 0) {
    const demoId = `BFT-DEMO-${userId.replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase() || "001"}`;
    await runQuery(
      `
      INSERT INTO demo_accounts (id, user_id, balance, status, created_at, updated_at)
      VALUES ($1, $2, 10000, 'active', NOW(), NOW())
      ON CONFLICT (id) DO NOTHING
      `,
      [demoId, userId]
    );
  }

  const existingSelf = await runQuery(
    "SELECT id FROM self_funded_accounts WHERE user_id = $1 LIMIT 1",
    [userId]
  );
  if (existingSelf.length === 0) {
    const selfId = `BFT-LIVE-${userId.replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase() || "001"}`;
    await runQuery(
      `
      INSERT INTO self_funded_accounts (id, user_id, account_label, balance, equity, status, created_at, updated_at)
      VALUES ($1, $2, 'Live Account (Self-Funded)', 0, 0, 'active', NOW(), NOW())
      ON CONFLICT (id) DO NOTHING
      `,
      [selfId, userId]
    );
  }
}

export async function getNeonAccountsForUser(userId: string, userEmail: string) {
  await ensureDefaultNeonAccounts(userId);
  const [fundedRows, selfRows, demoRows, canonicalRows] = await Promise.all([
    queryNeon("SELECT * FROM funded_accounts WHERE user_id = $1 ORDER BY created_at DESC", [userId]),
    queryNeon("SELECT * FROM self_funded_accounts WHERE user_id = $1 ORDER BY balance DESC, updated_at DESC", [userId]),
    queryNeon("SELECT * FROM demo_accounts WHERE user_id = $1 ORDER BY created_at DESC", [userId]),
    queryNeon(
      `SELECT ta.*
       FROM trading_accounts ta
       JOIN users u ON u.id = ta.user_id
       WHERE LOWER(u.email) = LOWER($1)
       ORDER BY ta.updated_at DESC, ta.balance DESC`,
      [userEmail]
    ).catch(() => []),
  ]);

  const canonicalSelfRows = canonicalRows
    .filter((r: any) => String(r.account_type || "").toLowerCase() === "self_capital")
    .sort((a: any, b: any) => Number(b.balance ?? 0) - Number(a.balance ?? 0));
  const canonicalDemoRows = canonicalRows.filter(
    (r: any) => String(r.account_type || "").toLowerCase() === "demo"
  );
  const canonicalFundedRows = canonicalRows.filter(
    (r: any) => String(r.account_type || "").toLowerCase() === "live_funded"
  );

  // Single source of truth: trading_accounts overrides legacy mirrors for all account types
  let effectiveSelfRows = selfRows;
  if (canonicalSelfRows.length > 0) {
    const primaryTa = canonicalSelfRows[0];
    const authBal = Number(primaryTa.balance ?? 0);
    const authStatus = String(primaryTa.status || "active").toLowerCase();
    const mappedSelfId = primaryTa.legacy_account_id
      ? String(primaryTa.legacy_account_id)
      : selfRows[0]?.id
      ? String(selfRows[0].id)
      : String(primaryTa.id);
    effectiveSelfRows = [
      {
        ...(selfRows[0] || {}),
        id: mappedSelfId,
        trading_account_uuid: String(primaryTa.id),
        user_id: userId,
        account_label: primaryTa.account_label || selfRows[0]?.account_label || "Live Account (Self-Funded)",
        balance: authBal,
        equity: authBal,
        status: authStatus,
        created_at: primaryTa.created_at || selfRows[0]?.created_at,
        updated_at: primaryTa.updated_at || selfRows[0]?.updated_at,
      },
    ];
  }

  let effectiveDemoRows = demoRows;
  if (canonicalDemoRows.length > 0) {
    const primaryDemo = canonicalDemoRows[0];
    const demoBal = Number(primaryDemo.balance ?? 10000);
    effectiveDemoRows = [
      {
        ...(demoRows[0] || {}),
        id: primaryDemo.legacy_account_id
          ? String(primaryDemo.legacy_account_id)
          : demoRows[0]?.id
          ? String(demoRows[0].id)
          : String(primaryDemo.id),
        balance: demoBal,
        status: String(primaryDemo.status || "active").toLowerCase(),
        created_at: primaryDemo.created_at || demoRows[0]?.created_at,
        updated_at: primaryDemo.updated_at || demoRows[0]?.updated_at,
      },
    ];
  }

  const canonicalFundedByKey = new Map<string, Record<string, any>>();
  for (const cf of canonicalFundedRows) {
    canonicalFundedByKey.set(String(cf.id), cf);
    if (cf.legacy_account_id) {
      canonicalFundedByKey.set(String(cf.legacy_account_id), cf);
    }
  }
  const effectiveFundedRows = fundedRows.map((f: any) => {
    const match =
      (f.trading_account_uuid && canonicalFundedByKey.get(String(f.trading_account_uuid))) ||
      canonicalFundedByKey.get(String(f.id));
    if (!match) return f;
    const authBal = Number(match.balance ?? f.balance ?? f.account_size ?? 10000);
    const effectiveIsActive =
      match.is_active === false ||
      f.is_active === false ||
      match.active === false ||
      f.active === false
        ? false
        : typeof match.is_active === "boolean"
        ? match.is_active
        : typeof f.is_active === "boolean"
        ? f.is_active
        : undefined;
    const effectiveIsBreached =
      match.is_breached === true ||
      match.isBreached === true ||
      f.is_breached === true ||
      f.isBreached === true;
    return {
      ...f,
      balance: authBal,
      equity: authBal,
      status: String(match.status || f.status || "active").toLowerCase(),
      ...(match.state || f.state ? { state: String(match.state || f.state).toLowerCase() } : {}),
      ...(match.account_status || f.account_status
        ? { account_status: String(match.account_status || f.account_status).toLowerCase() }
        : {}),
      breach_reason: match.breach_reason ?? f.breach_reason,
      breached_at: match.breached_at ?? f.breached_at ?? null,
      disabled_at: match.disabled_at ?? f.disabled_at ?? null,
      closed_at: match.closed_at ?? f.closed_at ?? null,
      ...(effectiveIsBreached ? { is_breached: true } : {}),
      ...(effectiveIsActive !== undefined ? { is_active: effectiveIsActive } : {}),
      updated_at: match.updated_at || f.updated_at,
    };
  });
  const seenFundedIds = new Set(
    effectiveFundedRows.flatMap((f: any) => [String(f.id), f.trading_account_uuid ? String(f.trading_account_uuid) : ""])
  );
  for (const cf of canonicalFundedRows) {
    if (!seenFundedIds.has(String(cf.id)) && (!cf.legacy_account_id || !seenFundedIds.has(String(cf.legacy_account_id)))) {
      const size = Number(cf.initial_balance ?? cf.balance ?? 10000);
      const bal = Number(cf.balance ?? size);
      effectiveFundedRows.push({
        id: String(cf.legacy_account_id || cf.id),
        trading_account_uuid: String(cf.id),
        account_size: size,
        balance: bal,
        equity: bal,
        starting_day_equity: bal,
        plan_name: cf.account_label || `$${size.toLocaleString()} Direct Live Funded`,
        tier: "instant",
        phase: "funded",
        status: String(cf.status || "active").toLowerCase(),
        ...(cf.state ? { state: String(cf.state).toLowerCase() } : {}),
        ...(cf.account_status ? { account_status: String(cf.account_status).toLowerCase() } : {}),
        breach_reason: cf.breach_reason || null,
        breached_at: cf.breached_at ?? null,
        disabled_at: cf.disabled_at ?? null,
        closed_at: cf.closed_at ?? null,
        ...(typeof cf.is_breached === "boolean" ? { is_breached: cf.is_breached } : {}),
        ...(typeof cf.is_active === "boolean" ? { is_active: cf.is_active } : {}),
        ...(typeof cf.active === "boolean" ? { active: cf.active } : {}),
        created_at: cf.created_at,
        updated_at: cf.updated_at,
      });
    }
  }

  return mapNeonAccountsToTradingAccounts({
    userId,
    userEmail,
    fundedRows: effectiveFundedRows,
    selfRows: effectiveSelfRows,
    demoRows: effectiveDemoRows,
  });
}

export async function updateNeonDemoBalance(
  userId: string,
  newBalance: number
): Promise<{ userRow: Record<string, any>; demoAccount: Record<string, any> }> {
  await ensureDefaultNeonAccounts(userId);

  const userRows = await queryNeon(
    `UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
    [newBalance, userId]
  );
  const demoRows = await queryNeon(
    `UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2 RETURNING *`,
    [newBalance, userId]
  );

  if (!userRows[0]) {
    throw new Error(`User profile ${userId} not found in Neon.`);
  }
  return { userRow: userRows[0], demoAccount: demoRows[0] };
}

export async function creditNeonAffiliateCommission(params: {
  sourceUserId: string;
  commissionType: "funded_purchase" | "self_capital_turnover" | "funded_withdrawal";
  baseAmount: number;
  referenceId?: string | null;
}) {
  const rate =
    params.commissionType === "funded_purchase"
      ? 0.1
      : params.commissionType === "self_capital_turnover"
      ? 0.05
      : 0.08;
  const cleanBase = Number(params.baseAmount);
  if (!Number.isFinite(cleanBase) || cleanBase <= 0) return null;

  const commissionAmount = Number((cleanBase * rate).toFixed(2));
  if (commissionAmount <= 0) return null;

  const userRows = await queryNeon(
    "SELECT id, referred_by FROM user_profiles WHERE id = $1 LIMIT 1",
    [params.sourceUserId]
  );
  const sponsorRef = userRows[0]?.referred_by ? String(userRows[0].referred_by).trim() : null;
  if (!sponsorRef) return null;

  const sponsorRows = await queryNeon(
    "SELECT id, affiliate_balance, total_referral_earnings FROM user_profiles WHERE id = $1 OR UPPER(referral_code) = UPPER($1) LIMIT 1",
    [sponsorRef]
  );
  const sponsor = sponsorRows[0];
  if (!sponsor || String(sponsor.id) === String(params.sourceUserId)) return null;

  const updatedSponsor = await queryNeon(
    `
    UPDATE user_profiles
    SET
      affiliate_balance = COALESCE(affiliate_balance, 0) + $1,
      total_referral_earnings = COALESCE(total_referral_earnings, 0) + $1,
      updated_at = NOW()
    WHERE id = $2
    RETURNING id, affiliate_balance, total_referral_earnings
    `,
    [commissionAmount, sponsor.id]
  );

  const newAffiliateBalance = updatedSponsor[0]
    ? Number(updatedSponsor[0].affiliate_balance)
    : Number(sponsor.affiliate_balance ?? 0) + commissionAmount;

  await recordNeonTransaction({
    userId: String(sponsor.id),
    accountType: "affiliate",
    accountId: String(sponsor.id),
    entryType: "affiliate_commission",
    amount: commissionAmount,
    balanceAfter: newAffiliateBalance,
    referenceId: params.referenceId || null,
    note: `${Math.round(rate * 100)}% ${params.commissionType} commission from ${params.sourceUserId}`,
  });

  return {
    sponsorId: String(sponsor.id),
    commissionType: params.commissionType,
    ratePercent: Math.round(rate * 100),
    commissionAmount,
    newAffiliateBalance,
  };
}

export async function createNeonFundedAccount(params: {
  id?: string;
  userId: string;
  tier: string;
  tierName: string;
  size: number;
  purchasePrice?: number;
  dailyLossLimitPercent?: number;
  maxOverallLossPercent?: number;
  profitTarget?: number;
  phase?: string;
  dailyWithdrawalsUnlocked?: boolean;
}) {
  await testAndInitNeonConnection();
  const id =
    params.id ||
    `BFT-${Math.floor(10000 + Math.random() * 89999)}`;

  const rows = await queryNeon(
    `
    INSERT INTO funded_accounts (
      id, user_id, plan_name, account_size, balance, equity,
      profit_target, max_drawdown, status,
      tier, phase, daily_loss_limit_percent, starting_day_equity,
      daily_withdrawals_unlocked, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $4, $4,
      $5, $6, 'active',
      $7, $8, $9, $4,
      $10, NOW(), NOW()
    )
    RETURNING *
    `,
    [
      id,
      params.userId,
      params.tierName,
      params.size,
      params.profitTarget ?? 0,
      params.maxOverallLossPercent ?? 12,
      params.tier,
      params.phase || "funded",
      params.dailyLossLimitPercent ?? 5,
      Boolean(params.dailyWithdrawalsUnlocked),
    ]
  );

  await queryNeon(
    `UPDATE user_profiles SET funded_balance = COALESCE(funded_balance, 0) + $1, updated_at = NOW() WHERE id = $2`,
    [params.size, params.userId]
  );

  if (params.purchasePrice && Number(params.purchasePrice) > 0) {
    await creditNeonAffiliateCommission({
      sourceUserId: params.userId,
      commissionType: "funded_purchase",
      baseAmount: Number(params.purchasePrice),
      referenceId: id,
    }).catch(() => null);
  }

  return rows[0];
}

export async function updateNeonAccountState(
  userId: string,
  accountId: string,
  patch: Record<string, any>
) {
  await testAndInitNeonConnection();

  const nextBalance =
    patch.currentBalance !== undefined ? Number(patch.currentBalance) : undefined;
  const nextEquity =
    patch.equity !== undefined ? Number(patch.equity) : nextBalance;
  const nextStatus = patch.status ? String(patch.status).toLowerCase() : undefined;
  const breachReason = patch.breachReason ? String(patch.breachReason) : undefined;

  // 1. Check funded_accounts
  const funded = await queryNeon(
    "SELECT * FROM funded_accounts WHERE id = $1 AND user_id = $2 LIMIT 1",
    [accountId, userId]
  );
  if (funded[0]) {
    const f = funded[0];
    const finalBal = nextBalance !== undefined ? nextBalance : Number(f.balance);
    const finalEq = nextEquity !== undefined ? nextEquity : Number(f.equity);
    const finalStatus = nextStatus || f.status;
    const isBreached = finalStatus === "breached" || finalStatus === "hard-breached";
    const updated = await queryNeon(
      `
      UPDATE funded_accounts SET
        balance = $1,
        equity = $2,
        status = $3,
        breach_reason = COALESCE($4, breach_reason),
        breached_at = CASE WHEN $5 THEN COALESCE(breached_at, NOW()) ELSE breached_at END,
        trades_count = COALESCE($6, trades_count),
        win_rate = COALESCE($7, win_rate),
        starting_day_equity = COALESCE($8, starting_day_equity),
        updated_at = NOW()
      WHERE id = $9 AND user_id = $10
      RETURNING *
      `,
      [
        finalBal,
        finalEq,
        isBreached ? "breached" : finalStatus,
        breachReason || null,
        isBreached,
        patch.tradesCount !== undefined ? Number(patch.tradesCount) : null,
        patch.winRate !== undefined ? Number(patch.winRate) : null,
        patch.startingDayEquity !== undefined ? Number(patch.startingDayEquity) : null,
        accountId,
        userId,
      ]
    );
    await queryNeon(
      `UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2`,
      [finalBal, userId]
    );
    await queryNeon(
      `UPDATE trading_accounts
       SET balance = $1, status = $2, breach_reason = COALESCE($3, breach_reason), updated_at = NOW()
       WHERE account_type = 'live_funded'
         AND (legacy_account_id = $4 OR id::text = $4 OR ($5::uuid IS NOT NULL AND id = $5::uuid))`,
      [finalBal, isBreached ? "breached" : finalStatus, breachReason || null, accountId, f.trading_account_uuid || null]
    ).catch(() =>
      queryNeon(
        `UPDATE trading_accounts
         SET balance = $1, status = $2, breach_reason = COALESCE($3, breach_reason), updated_at = NOW()
         WHERE account_type = 'live_funded' AND legacy_account_id = $4`,
        [finalBal, isBreached ? "breached" : finalStatus, breachReason || null, accountId]
      )
    );
    return updated[0];
  }

  // 2. Check self_funded_accounts (exact ID or fallback for user's self-funded account)
  const accountTypeHint = resolveNeonAccountType(accountId, patch.accountType || patch.tier);
  const selfAcc = await queryNeon(
    accountTypeHint === "self_funded"
      ? "SELECT * FROM self_funded_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1"
      : "SELECT * FROM self_funded_accounts WHERE id = $1 AND user_id = $2 LIMIT 1",
    accountTypeHint === "self_funded" ? [userId, accountId] : [accountId, userId]
  );
  if (selfAcc[0]) {
    const s = selfAcc[0];
    const finalBal = nextBalance !== undefined ? nextBalance : Number(s.balance);
    const finalEq = nextEquity !== undefined ? nextEquity : Number(s.equity);
    const finalStatus = nextStatus || s.status;
    const updated = await queryNeon(
      `
      UPDATE self_funded_accounts SET
        balance = $1,
        equity = $2,
        status = $3,
        breach_reason = COALESCE($4, breach_reason),
        updated_at = NOW()
      WHERE id = $5 AND user_id = $6
      RETURNING *
      `,
      [finalBal, finalEq, finalStatus, breachReason || null, s.id, userId]
    );
    await queryNeon(
      `UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2`,
      [finalBal, userId]
    );
    await queryNeon(
      `UPDATE trading_accounts
       SET balance = $1, status = $2, breach_reason = COALESCE($3, breach_reason), updated_at = NOW()
       WHERE account_type = 'self_capital' AND legacy_account_id = $4`,
      [finalBal, finalStatus, breachReason || null, String(s.id)]
    ).catch(() => {});
    return updated[0];
  }

  // 3. Check demo_accounts (exact ID or fallback for user's demo account)
  if (accountTypeHint === "demo") {
    await ensureDefaultNeonAccounts(userId);
  }
  const demoAcc = await queryNeon(
    accountTypeHint === "demo"
      ? "SELECT * FROM demo_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1"
      : "SELECT * FROM demo_accounts WHERE id = $1 AND user_id = $2 LIMIT 1",
    accountTypeHint === "demo" ? [userId, accountId] : [accountId, userId]
  );
  if (demoAcc[0]) {
    const d = demoAcc[0];
    const finalBal = nextBalance !== undefined ? nextBalance : Number(d.balance);
    const finalStatus = nextStatus || d.status;
    const updated = await queryNeon(
      `
      UPDATE demo_accounts SET
        balance = $1,
        status = $2,
        updated_at = NOW()
      WHERE id = $3 AND user_id = $4
      RETURNING *
      `,
      [finalBal, finalStatus, d.id, userId]
    );
    await queryNeon(
      `UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2`,
      [finalBal, userId]
    );
    await queryNeon(
      `UPDATE trading_accounts
       SET balance = $1, status = $2, updated_at = NOW()
       WHERE account_type = 'demo' AND legacy_account_id = $3`,
      [finalBal, finalStatus, String(d.id)]
    ).catch(() => {});
    return updated[0];
  }

  throw new Error(`Account ${accountId} not found for user ${userId} in Neon PostgreSQL.`);
}

// ============================================================================
// Neon PostgreSQL Queries — Trades, Deposits, Withdrawals, Transactions
// ============================================================================

export function resolveNeonAccountType(accountId: string, accountTier?: string): "demo" | "self_funded" | "funded" {
  const tier = String(accountTier || "").toLowerCase();
  const id = String(accountId || "").toUpperCase();
  if (tier === "demo" || id.includes("DEMO")) return "demo";
  if (tier === "personal" || tier === "self_funded" || tier === "personal_live" || id.includes("LIVE") || id.includes("PERS")) {
    return "self_funded";
  }
  return "funded";
}

export async function recordNeonTransaction(params: {
  userId: string;
  accountType?: string | null;
  accountId?: string | null;
  entryType: string;
  amount: number;
  balanceAfter?: number | null;
  referenceId?: string | null;
  note?: string | null;
}) {
  const id = `TXN-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const rows = await queryNeon(
    `
    INSERT INTO transaction_history (
      id, user_id, account_type, account_id, entry_type, amount, balance_after, reference_id, note, created_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, NOW()
    )
    RETURNING *
    `,
    [
      id,
      params.userId,
      params.accountType || null,
      params.accountId || null,
      params.entryType,
      params.amount,
      params.balanceAfter ?? null,
      params.referenceId || null,
      params.note || null,
    ]
  );
  return rows[0];
}

export async function recordNeonTrade(params: {
  id?: string;
  userId: string;
  accountId: string;
  accountTier?: string;
  asset: string;
  direction: "CALL" | "PUT";
  strikePrice: number;
  investment: number;
  payoutPercentage: number;
  durationSeconds: number;
  breachFlag?: boolean;
  breachReason?: string | null;
}) {
  await ensureDefaultNeonAccounts(params.userId);
  const tradeId =
    params.id || `TRD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const accountType = resolveNeonAccountType(params.accountId, params.accountTier);

  // Idempotency guard: if this trade ID was already recorded, do not deduct balance a second time
  if (params.id) {
    const existingTrade = await queryNeon(
      "SELECT * FROM trade_history WHERE id = $1 AND user_id = $2 LIMIT 1",
      [tradeId, params.userId]
    );
    if (existingTrade[0]) {
      const existingAccType = existingTrade[0].account_type || accountType;
      const existingAccId = existingTrade[0].account_id || params.accountId;
      let existingBal: number | null = null;
      if (existingAccType === "demo") {
        const r = await queryNeon("SELECT balance FROM demo_accounts WHERE id = $1 LIMIT 1", [existingAccId]);
        if (r[0]) existingBal = Number(r[0].balance);
      } else if (existingAccType === "self_funded") {
        const r = await queryNeon("SELECT balance FROM self_funded_accounts WHERE id = $1 LIMIT 1", [existingAccId]);
        if (r[0]) existingBal = Number(r[0].balance);
      } else {
        const r = await queryNeon("SELECT balance FROM funded_accounts WHERE id = $1 LIMIT 1", [existingAccId]);
        if (r[0]) existingBal = Number(r[0].balance);
      }
      return {
        trade: existingTrade[0],
        accountBalance: existingBal,
        resolvedAccountId: existingAccId,
        alreadyRecorded: true,
      };
    }
  }

  // Enforce <30s hard-breach flag check on funded accounts
  const isUnder30sBreach = accountType === "funded" && Number(params.durationSeconds) < 30;
  const breachFlag = Boolean(params.breachFlag || isUnder30sBreach);
  const breachReason = params.breachReason || (isUnder30sBreach ? "under_30s_trade" : null);

  // Resolve target account and deduct stake
  let updatedBalance: number | null = null;
  let resolvedAccountId = params.accountId;

  if (accountType === "demo") {
    const accRows = await queryNeon(
      "SELECT * FROM demo_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1",
      [params.userId, params.accountId]
    );
    if (accRows[0]) {
      resolvedAccountId = accRows[0].id;
      updatedBalance = Math.max(0, Number((Number(accRows[0].balance) - params.investment).toFixed(2)));
      await queryNeon(
        "UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, resolvedAccountId]
      );
      await queryNeon(
        "UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, params.userId]
      );
    }
  } else if (accountType === "self_funded") {
    const accRows = await queryNeon(
      "SELECT * FROM self_funded_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1",
      [params.userId, params.accountId]
    );
    if (accRows[0]) {
      resolvedAccountId = accRows[0].id;
      updatedBalance = Math.max(0, Number((Number(accRows[0].balance) - params.investment).toFixed(2)));
      await queryNeon(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, resolvedAccountId]
      );
      await queryNeon(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, params.userId]
      );
    }
  } else {
    const accRows = await queryNeon(
      "SELECT * FROM funded_accounts WHERE id = $1 AND user_id = $2 LIMIT 1",
      [params.accountId, params.userId]
    );
    if (accRows[0]) {
      resolvedAccountId = accRows[0].id;
      updatedBalance = Math.max(0, Number((Number(accRows[0].balance) - params.investment).toFixed(2)));
      await queryNeon(
        `
        UPDATE funded_accounts SET
          balance = $1,
          equity = $1,
          status = CASE WHEN $2 THEN 'breached' ELSE status END,
          breach_reason = COALESCE($3, breach_reason),
          breached_at = CASE WHEN $2 THEN COALESCE(breached_at, NOW()) ELSE breached_at END,
          trades_count = COALESCE(trades_count, 0) + 1,
          updated_at = NOW()
        WHERE id = $4
        `,
        [updatedBalance, breachFlag, breachReason, resolvedAccountId]
      );
      await queryNeon(
        "UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, params.userId]
      );
    }
  }

  const tradeRows = await queryNeon(
    `
    INSERT INTO trade_history (
      id, user_id, account_type, account_id, symbol, direction,
      stake_amount, payout_amount, profit_loss, duration_seconds,
      outcome, breach_flag, breach_reason, opened_at,
      strike_price, payout_percentage
    ) VALUES (
      $1, $2, $3, $4, $5, $6,
      $7, 0, 0, $8,
      'active', $9, $10, NOW(),
      $11, $12
    )
    ON CONFLICT (id) DO UPDATE SET
      strike_price = EXCLUDED.strike_price
    RETURNING *
    `,
    [
      tradeId,
      params.userId,
      accountType,
      resolvedAccountId,
      params.asset,
      params.direction,
      params.investment,
      params.durationSeconds,
      breachFlag,
      breachReason,
      params.strikePrice,
      params.payoutPercentage,
    ]
  );

  await recordNeonTransaction({
    userId: params.userId,
    accountType,
    accountId: resolvedAccountId,
    entryType: "trade_open",
    amount: -Math.abs(params.investment),
    balanceAfter: updatedBalance,
    referenceId: tradeId,
    note: `${params.direction} ${params.asset} (${params.durationSeconds}s)`,
  });

  return { trade: tradeRows[0], accountBalance: updatedBalance, resolvedAccountId };
}

export async function settleNeonTrade(params: {
  userId: string;
  tradeId: string;
  closePrice: number;
  statusOverride?: string;
}) {
  await testAndInitNeonConnection();
  return runNeonTransaction(async (txQuery) => {
    const rows = await txQuery(
      "SELECT * FROM trade_history WHERE id = $1 AND user_id = $2 LIMIT 1 FOR UPDATE",
      [params.tradeId, params.userId]
    );
    const trade = rows[0];
    if (!trade) {
      throw new Error(`Trade ${params.tradeId} not found in Neon PostgreSQL.`);
    }
    if (!isOpenTradeStatus(trade.outcome)) {
      return { trade, alreadySettled: true };
    }

    const math = computeTradeSettlementMath({
      stake: Number(trade.locked_stake ?? trade.stake_amount ?? 0),
      payoutRate: Number(trade.payout_percentage ?? 92),
      direction: String(trade.direction || "CALL"),
      entryPrice: Number(trade.strike_price || 0),
      closePrice: Number(params.closePrice),
      statusOverride: params.statusOverride,
    });
    const { outcome, credit, pnl: profitLoss, stake } = math;

    const updatedTradeRows = await txQuery(
      `
      UPDATE trade_history SET
        outcome = $1,
        close_price = $2,
        payout_amount = $3,
        credited_amount = $3,
        profit_loss = $4,
        closed_at = NOW(),
        settled_at = NOW(),
        payout_credited_at = NOW()
      WHERE id = $5 AND user_id = $6 AND LOWER(COALESCE(outcome, 'active')) IN ('active', 'open', 'pending')
      RETURNING *
      `,
      [outcome, params.closePrice, credit, profitLoss, params.tradeId, params.userId]
    ).catch(() =>
      txQuery(
        `
        UPDATE trade_history SET
          outcome = $1,
          close_price = $2,
          payout_amount = $3,
          profit_loss = $4,
          closed_at = NOW()
        WHERE id = $5 AND user_id = $6 AND LOWER(COALESCE(outcome, 'active')) IN ('active', 'open', 'pending')
        RETURNING *
        `,
        [outcome, params.closePrice, credit, profitLoss, params.tradeId, params.userId]
      )
    );
    if (!updatedTradeRows[0]) {
      return { trade, alreadySettled: true };
    }

    let updatedBalance: number | null = null;
    if (trade.account_type === "demo") {
      await txQuery("SELECT id FROM demo_accounts WHERE id = $1 FOR UPDATE", [trade.account_id]);
      const r = await txQuery(
        "UPDATE demo_accounts SET balance = ROUND((balance + $1)::numeric, 2), updated_at = NOW() WHERE id = $2 RETURNING balance",
        [credit, trade.account_id]
      );
      if (r[0]) {
        updatedBalance = roundMoney2(Number(r[0].balance));
        await txQuery(
          "UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2",
          [updatedBalance, params.userId]
        );
        await txQuery(
          "UPDATE trading_accounts SET balance = $1, updated_at = NOW() WHERE account_type = 'demo' AND legacy_account_id = $2",
          [updatedBalance, String(trade.account_id)]
        ).catch(() => {});
      }
    } else if (trade.account_type === "self_funded") {
      await txQuery("SELECT id FROM self_funded_accounts WHERE id = $1 FOR UPDATE", [trade.account_id]);
      const r = await txQuery(
        "UPDATE self_funded_accounts SET balance = ROUND((balance + $1)::numeric, 2), equity = ROUND((balance + $1)::numeric, 2), updated_at = NOW() WHERE id = $2 RETURNING balance",
        [credit, trade.account_id]
      );
      if (r[0]) {
        updatedBalance = roundMoney2(Number(r[0].balance));
        await txQuery(
          "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
          [updatedBalance, params.userId]
        );
        await txQuery(
          "UPDATE trading_accounts SET balance = $1, updated_at = NOW() WHERE account_type = 'self_capital' AND legacy_account_id = $2",
          [updatedBalance, String(trade.account_id)]
        ).catch(() => {});
      }
    } else {
      await txQuery("SELECT id FROM funded_accounts WHERE id = $1 FOR UPDATE", [trade.account_id]);
      const r = await txQuery(
        "UPDATE funded_accounts SET balance = ROUND((balance + $1)::numeric, 2), equity = ROUND((balance + $1)::numeric, 2), updated_at = NOW() WHERE id = $2 RETURNING balance",
        [credit, trade.account_id]
      );
      if (r[0]) {
        updatedBalance = roundMoney2(Number(r[0].balance));
        await txQuery(
          "UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2",
          [updatedBalance, params.userId]
        );
        await txQuery(
          "UPDATE trading_accounts SET balance = $1, updated_at = NOW() WHERE account_type = 'live_funded' AND legacy_account_id = $2",
          [updatedBalance, String(trade.account_id)]
        ).catch(() => {});
      }
    }

    // 5% self-capital turnover affiliate commission on settled self-funded trades
    let affiliateCommission: Record<string, any> | null = null;
    if (trade.account_type === "self_funded" && stake > 0) {
      affiliateCommission = await creditNeonAffiliateCommission({
        sourceUserId: params.userId,
        commissionType: "self_capital_turnover",
        baseAmount: stake,
        referenceId: params.tradeId,
      }).catch(() => null);
    }

    await recordNeonTransaction({
      userId: params.userId,
      accountType: trade.account_type,
      accountId: trade.account_id,
      entryType: outcome === "won" ? "trade_win" : outcome === "draw" ? "trade_draw" : "trade_loss",
      amount: credit,
      balanceAfter: updatedBalance,
      referenceId: params.tradeId,
      note: `Settled ${trade.symbol} (${outcome.toUpperCase()})`,
    });

    return {
      trade: updatedTradeRows[0],
      accountBalance: updatedBalance,
      resolvedAccountId: trade.account_id,
      affiliateCommission,
    };
  });
}

export async function getNeonUserTrades(userId: string, accountId?: string) {
  await testAndInitNeonConnection();
  const rows = accountId
    ? await queryNeon(
        "SELECT * FROM trade_history WHERE user_id = $1 AND account_id = $2 ORDER BY opened_at DESC LIMIT 200",
        [userId, accountId]
      )
    : await queryNeon(
        "SELECT * FROM trade_history WHERE user_id = $1 ORDER BY opened_at DESC LIMIT 200",
        [userId]
      );

  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    accountType: r.account_type,
    asset: r.symbol,
    direction: r.direction,
    strikePrice: Number(r.strike_price ?? 0),
    closePrice: r.close_price !== null && r.close_price !== undefined ? Number(r.close_price) : undefined,
    investment: Number(r.stake_amount),
    payoutPercentage: Number(r.payout_percentage ?? 92),
    payoutAmount: Number(r.payout_amount ?? 0),
    netPnl: Number(r.profit_loss ?? 0),
    durationSeconds: Number(r.duration_seconds),
    status: r.outcome,
    breachFlag: Boolean(r.breach_flag),
    breachReason: r.breach_reason || undefined,
    startTime: r.opened_at ? new Date(r.opened_at).getTime() : Date.now(),
    endTime: r.closed_at
      ? new Date(r.closed_at).getTime()
      : (r.opened_at ? new Date(r.opened_at).getTime() : Date.now()) + Number(r.duration_seconds || 30) * 1000,
  }));
}

export async function createNeonDeposit(params: {
  id?: string;
  userId: string;
  accountType: string;
  accountId?: string | null;
  amount: number;
  currency?: string;
  networkOrMethod?: string;
  txHash?: string | null;
  status?: string;
}) {
  await ensureDefaultNeonAccounts(params.userId);
  const id = params.id || `DEP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const status = params.status || "completed";

  const rows = await queryNeon(
    `
    INSERT INTO deposits (
      id, user_id, account_type, account_id, amount, currency,
      network_or_method, tx_hash, status, created_at, completed_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9, NOW(), CASE WHEN $9 = 'completed' THEN NOW() ELSE NULL END
    )
    RETURNING *
    `,
    [
      id,
      params.userId,
      params.accountType,
      params.accountId || null,
      params.amount,
      params.currency || "USDT",
      params.networkOrMethod || "TRC-20",
      params.txHash || null,
      status,
    ]
  );

  let updatedBalance: number | null = null;
  if (status === "completed" && params.accountType === "self_funded") {
    const updatedSelf = await queryNeon(
      `
      UPDATE self_funded_accounts
      SET balance = balance + $1, equity = equity + $1, updated_at = NOW()
      WHERE user_id = $2
      RETURNING *
      `,
      [params.amount, params.userId]
    );
    if (updatedSelf[0]) {
      updatedBalance = Number(updatedSelf[0].balance);
      await queryNeon(
        `UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2`,
        [updatedBalance, params.userId]
      );
    }
  }

  await recordNeonTransaction({
    userId: params.userId,
    accountType: params.accountType,
    accountId: params.accountId || null,
    entryType: "deposit",
    amount: params.amount,
    balanceAfter: updatedBalance,
    referenceId: id,
    note: `Deposit ${params.amount} ${params.currency || "USDT"} (${params.networkOrMethod || "TRC-20"})`,
  });

  return { deposit: rows[0], updatedBalance };
}

export async function getNeonUserDeposits(userId: string) {
  await testAndInitNeonConnection();
  return queryNeon(
    "SELECT * FROM deposits WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
    [userId]
  );
}

export async function createNeonWithdrawal(params: {
  id?: string;
  userId: string;
  accountType: string;
  accountId: string;
  amount: number;
  currency?: string;
  walletOrMethod: string;
  txHash?: string | null;
  status?: string;
}) {
  await ensureDefaultNeonAccounts(params.userId);
  const id = params.id || `WD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const status = params.status || "pending";
  const amount = Number(Number(params.amount).toFixed(2));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Withdrawal amount must be greater than $0.00.");
  }

  const normalizedType =
    params.accountType === "self" || params.accountType === "self_funded" || params.accountType === "personal"
      ? "self_funded"
      : "funded";

  let updatedBalance: number | null = null;
  let resolvedAccountId = params.accountId;
  let companyShare = 0;

  if (normalizedType === "self_funded") {
    const accRows = await queryNeon(
      "SELECT * FROM self_funded_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1",
      [params.userId, params.accountId]
    );
    if (!accRows[0]) {
      throw new Error("Self-funded account not found for withdrawal.");
    }
    const currentBal = Number(accRows[0].balance ?? 0);
    if (currentBal < amount) {
      throw new Error(`Insufficient balance ($${currentBal.toFixed(2)}) for $${amount.toFixed(2)} withdrawal.`);
    }
    resolvedAccountId = String(accRows[0].id);
    updatedBalance = Number((currentBal - amount).toFixed(2));
    await queryNeon(
      "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2",
      [updatedBalance, resolvedAccountId]
    );
    await queryNeon(
      "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
      [updatedBalance, params.userId]
    );
  } else {
    const accRows = await queryNeon(
      "SELECT * FROM funded_accounts WHERE id = $1 AND user_id = $2 LIMIT 1",
      [params.accountId, params.userId]
    );
    if (!accRows[0]) {
      throw new Error("Funded account not found for withdrawal.");
    }
    const fundedRow = accRows[0];
    if (isFundedAccountBreachedOrInactive(fundedRow)) {
      throw new Error("Withdrawals are blocked on breached or inactive funded accounts.");
    }
    const baselineBal = Number(fundedRow.initial_balance ?? fundedRow.account_size ?? 0);
    const currentBal = Number(fundedRow.balance ?? 0);
    const split = computeFundedWithdrawalSplit({
      baselineBalance: baselineBal,
      currentBalance: currentBal,
      requestedAmount: amount,
      profitSplitPercent: Number(fundedRow.profit_split_pct ?? 90),
    });
    if (!split.valid) {
      throw new Error(split.error || "Funded withdrawal exceeds eligible profit split.");
    }
    companyShare = split.companyShare;
    const totalDebit = split.totalAccountDebit;
    if (currentBal < totalDebit) {
      throw new Error(`Insufficient funded balance ($${currentBal.toFixed(2)}) for $${totalDebit.toFixed(2)} withdrawal settlement.`);
    }
    resolvedAccountId = String(fundedRow.id);
    updatedBalance = Number((currentBal - totalDebit).toFixed(2));
    await queryNeon(
      "UPDATE funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2",
      [updatedBalance, resolvedAccountId]
    );
    await queryNeon(
      "UPDATE trading_accounts SET balance = $1, updated_at = NOW() WHERE account_type = 'live_funded' AND legacy_account_id = $2",
      [updatedBalance, resolvedAccountId]
    ).catch(() => {});
    await queryNeon(
      "UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2",
      [updatedBalance, params.userId]
    );
  }

  const rows = await queryNeon(
    `
    INSERT INTO withdrawals (
      id, user_id, account_type, account_id, amount, currency,
      wallet_or_method, tx_hash, status, created_at, processed_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9, NOW(), CASE WHEN $9 = 'completed' THEN NOW() ELSE NULL END
    )
    RETURNING *
    `,
    [
      id,
      params.userId,
      normalizedType,
      resolvedAccountId,
      amount,
      params.currency || "USDT",
      params.walletOrMethod,
      params.txHash || null,
      status,
    ]
  );

  // 8% affiliate commission on funded account withdrawals
  let affiliateCommission: Record<string, any> | null = null;
  if (normalizedType === "funded" && status === "completed") {
    affiliateCommission = await creditNeonAffiliateCommission({
      sourceUserId: params.userId,
      commissionType: "funded_withdrawal",
      baseAmount: amount,
      referenceId: id,
    }).catch(() => null);
  }

  await recordNeonTransaction({
    userId: params.userId,
    accountType: normalizedType,
    accountId: resolvedAccountId,
    entryType: "withdrawal",
    amount: -Math.abs(amount),
    balanceAfter: companyShare > 0 && updatedBalance !== null ? Number((updatedBalance + companyShare).toFixed(2)) : updatedBalance,
    referenceId: id,
    note: `Withdrawal request to ${params.walletOrMethod}`,
  });

  if (normalizedType === "funded" && companyShare > 0) {
    await queryNeon(
      `INSERT INTO transaction_history (
        id, user_id, account_type, account_id, entry_type,
        amount, balance_after, reference_id, note, created_at
      ) VALUES ($1, $2, $3, $4, 'company_profit_split', $5, $6, $7, $8, NOW())
      ON CONFLICT (id) DO NOTHING`,
      [
        `TX-SPLIT-${id}`,
        params.userId,
        normalizedType,
        resolvedAccountId,
        -Math.abs(companyShare),
        updatedBalance,
        id,
        `10% Company Profit Split swept on funded withdrawal ${id}`,
      ]
    ).catch(() => {});
  }

  return {
    withdrawal: rows[0],
    updatedBalance,
    resolvedAccountId,
    companySplitAmount: companyShare,
    affiliateCommission,
  };
}

export async function cancelNeonWithdrawal(userId: string, withdrawalId: string) {
  await testAndInitNeonConnection();
  return cancelWithdrawalAtomic(runNeonTransaction, { userId, withdrawalId });
}

export async function getNeonUserWithdrawals(userId: string) {
  await testAndInitNeonConnection();
  const rows = await queryNeon(
    "SELECT * FROM withdrawals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
    [userId]
  );
  return rows.map((r) => {
    const gross = Number(r.amount);
    const fee = Number((gross * 0.03).toFixed(2));
    return {
      id: r.id,
      user_id: r.user_id,
      account_id: r.account_id,
      account_type: r.account_type,
      gross_amount: gross,
      fee_amount: fee,
      net_payout: Number((gross - fee).toFixed(2)),
      profit_share_rate: r.account_type === "funded" ? 0.9 : 1.0,
      payment_method: "crypto_trc20",
      wallet_address: r.wallet_or_method,
      tx_hash: r.tx_hash || r.id,
      reference_number: r.id,
      status: r.status,
      requested_at: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
      processed_at: r.processed_at ? new Date(r.processed_at).getTime() : null,
    };
  });
}

export async function getNeonUserTransactions(userId: string) {
  await testAndInitNeonConnection();
  return queryNeon(
    "SELECT * FROM transaction_history WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200",
    [userId]
  );
}
