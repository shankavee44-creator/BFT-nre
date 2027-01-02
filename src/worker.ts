import { neon, Pool, type PoolClient } from "@neondatabase/serverless";
import {
  resolveServerDatabaseUrl,
  resolveServerSecret,
  classifyServerDatabaseError,
  redactDatabaseSecrets,
  preferNeonPoolerUrl,
  runWithDatabaseRetry,
  ServerDatabaseConfigError,
  type RuntimeDatabaseEnv,
} from "./utils/serverDatabaseEnv";
import { tryHandleMarketApiRequest } from "./utils/workerMarketRoutes";
import {
  normalizeKycStatus,
  validateAndSanitizeKycSubmissionInput,
} from "./utils/kycVerification";
import {
  NEON_LEDGER_SCHEMA_STATEMENTS,
  normalizeAffiliateCommissionSourceType,
} from "./utils/neonLedgerEngine";
import {
  LedgerBusinessError,
  adminApproveDepositAtomic,
  adminDeclineDepositAtomic,
  adminUpdateAccountBalanceAtomic,
  creditAffiliateCommissionRuleTx,
  deleteUserAccountAtomic,
  getAdminMetricsFromNeon,
  listAdminDepositsFromNeon,
  listAdminKycFromNeon,
  listAdminUsersFromNeon,
  listAdminWithdrawalsFromNeon,
  listUserDepositsFromNeon,
  purchaseLiveFundedFromSelfCapitalAtomic,
  recordDepositAtomic,
  type SqlTransactionRunner,
} from "./utils/neonLedgerOperations";
import { NEON_UNIFIED_SCHEMA_STATEMENTS, verifyTotpCode } from "./utils/neonUnifiedEngine";
import {
  isAccountRecordBreachedOrInactive,
  isBreachedOrInactiveStatusString,
  mergeFundedWithCanonicalRow,
} from "./utils/accountBreachFilter";
import {
  adminApproveWithdrawalAtomic,
  adminDeclineWithdrawalAtomic,
  cancelWithdrawalAtomic,
  claimBonusAtomic,
  createNowPaymentsInvoiceAtomic,
  createWithdrawalAtomic,
  disableUser2faAtomic,
  getUserChartDrawingsFromNeon,
  isNeonUserSessionRevoked,
  listUnifiedPaymentHistoryFromNeon,
  listUserPurchasesFromNeon,
  listUserTradesFromNeon,
  openTradeAtomic,
  processNowPaymentsWebhookOrStatusAtomic,
  readAuthoritativeTwoFaStatus,
  recordNeonUserSession,
  repairMissedTradePayoutsAtomic,
  resolveNowPaymentsApiBaseUrl,
  resolveNowPaymentsRuntimeConfig,
  revokeNeonUserSession,
  sanitizeNowPaymentsLogText,
  settleExpiredTradesForUserAtomic,
  settleTradeAtomic,
  setupUser2faAtomic,
  syncPendingNowPaymentsDepositsForUser,
  upsertUserChartDrawingsAtomic,
  verifyAndEnable2faAtomic,
} from "./utils/neonUnifiedOperations";
import {
  resolveAuthoritativeTradeEntryPrice,
  resolveCanonicalSettlementPriceAtExpiry,
} from "./utils/priceFeedEngine";
import { NO_CACHE_HEADERS, isValidAccountLookupId, resolveAuthoritativeTwoFaFields } from "./utils/accountSync";
import {
  SSE_REALTIME_HEADERS,
  buildAuthoritativeRealtimeSnapshot,
  diffRealtimeSnapshotDomains,
  formatSseFrame,
  type AuthoritativeRealtimeSnapshot,
} from "./utils/neonRealtimeSnapshot";
import { mintUserRealtimeCapabilities } from "./utils/neonRealtimeBridge";
import {
  buildReferralCookieHeader,
  ensureNeonReferralSchema,
  fetchAuthoritativeAffiliateDashboard,
  linkReferralEdgesTx,
  normalizeReferralCode,
  resolveReferralCodeInput,
} from "./utils/neonReferralOps";
import {
  LANDING_AI_SYSTEM_INSTRUCTION,
  answerLandingFaqDeterministically,
  checkLandingAiRateLimit,
  extractLandingClientKey,
  isExactLandingQuickChip,
  isSensitiveLandingAiQuery,
  sanitizeLandingAiInput,
} from "./utils/landingAiFaq";
import { ADMIN_AUDIT_SCHEMA_STATEMENTS } from "./utils/adminInspectorEngine";
import {
  getAdminTraderInspectorDetailFromNeon,
  listAdminAffiliateSocialSubmissionsFromNeon,
  listAdminCountryManagerApplicationsFromNeon,
  listAdminTraderTradesFromNeon,
  listAdminTradersFromNeon,
  recordAdminAuditEvent,
  syncTraderNowPaymentsFromNeon,
  updateAdminCountryManagerApplicationInNeon,
} from "./utils/neonAdminOperations";
import { isValidIanaTimezone, normalizeUserTimezone } from "./utils/timezonePreference";
import { normalizeTradeDirection } from "./utils/tradeSettlementMath";
import {
  NEON_NOTIFICATION_AND_TIMEZONE_SCHEMA_STATEMENTS,
  buildWithdrawalSuccessNotificationPayload,
  createAdminAnnouncementInNeon,
  deleteAdminAnnouncementInNeon,
  insertUserNotificationIdempotent,
  listAdminAnnouncementsFromNeon,
  listMergedUserNotificationsFromNeon,
  markUserNotificationsReadInNeon,
  updateAdminAnnouncementInNeon,
} from "./utils/notificationCenter";
import {
  ACTIVITY_WATCHER_SCHEMA_STATEMENTS,
  NEUTRAL_USER_RESTRICTION_MESSAGE,
  extractNormalizedClientIp,
  normalizeWatcherMode,
  recordWatcherTransientServerError,
  type RiskFlagStatus,
} from "./utils/activityWatcher";
import {
  checkActiveWatcherEnforcement,
  listAdminActivityQueue,
  monitorTradeExecutionSafe,
  recordActivityEventSafe,
  releaseWatcherEnforcement,
  runDeterministicRiskScan,
  updateRiskFlagStatus,
  updateWatcherConfig,
} from "./server/activityWatcherService";
import { runGeminiRiskFlagTriage } from "./server/activityTriageGemini";

export interface WorkerR2Object {
  arrayBuffer: () => Promise<ArrayBuffer>;
  httpMetadata?: { contentType?: string };
}

export interface WorkerR2Bucket {
  put: (
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: { httpMetadata?: { contentType?: string } }
  ) => Promise<unknown>;
  get: (key: string) => Promise<WorkerR2Object | null>;
}

export interface WorkerEnv extends RuntimeDatabaseEnv {
  ASSETS?: {
    fetch: (request: Request) => Promise<Response>;
  };
  KYC_BUCKET?: WorkerR2Bucket;
  GEMINI_API_KEY?: string;
  WATCHER_MODE?: string;
  WATCHER_KILL_SWITCH?: string;
  FUNDED_MARTINGALE_MULTIPLIER?: string;
  NOWPAYMENTS_API_KEY?: string;
  NOWPAYMENTS_IPN_SECRET?: string;
  NOWPAYMENTS_IPN_SECRET_KEY?: string;
  NOWPAYMENTS_API_BASE_URL?: string;
  NOWPAYMENTS_ALLOW_SANDBOX?: string;
  NOWPAYMENTS_SANDBOX?: string;
  NOWPAYMENTS_CURRENCY_ALLOWLIST?: string;
  NOWPAYMENTS_CURRENCY_LIST?: string;
  NOWPAYMENTS_CURRENCIES?: string;
  APP_URL?: string;
}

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

const encoder = new TextEncoder();
const decoder = new TextDecoder();
let cachedFallbackSecret: string | null = null;
let workerSchemaInitDone = false;

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlEncodeString(str: string): string {
  return base64UrlEncodeBytes(encoder.encode(str));
}

function base64UrlDecodeString(b64url: string): string {
  const normalized = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return decoder.decode(bytes);
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function sha256Bytes(input: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return new Uint8Array(digest);
}

async function sha256Hex(input: string): Promise<string> {
  return bytesToHex(await sha256Bytes(input));
}

function getFallbackSecret(): string {
  if (!cachedFallbackSecret) {
    cachedFallbackSecret = randomHex(32);
  }
  return cachedFallbackSecret;
}

async function getHmacKey(env: WorkerEnv, resolvedDbUrl?: string | null): Promise<CryptoKey> {
  const sessionSecret = await resolveServerSecret(env, "SESSION_SECRET");
  const dbUrl = resolvedDbUrl ?? (await resolveServerDatabaseUrl(env)).url;
  const seed = sessionSecret || dbUrl || getFallbackSecret();
  const keyBytes = await sha256Bytes(`bft-neon-session::${seed}`);
  return crypto.subtle.importKey(
    "raw",
    keyBytes.buffer as ArrayBuffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

const PBKDF2_ITERATIONS = 100000;

export async function hashPasswordPbkdf2(password: string): Promise<string> {
  const saltHex = randomHex(16);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: encoder.encode(saltHex),
      iterations: PBKDF2_ITERATIONS,
    },
    keyMaterial,
    256
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${saltHex}$${bytesToHex(new Uint8Array(derivedBits))}`;
}

export async function verifyPasswordWeb(
  password: string,
  storedHash?: string | null
): Promise<boolean> {
  if (!storedHash || typeof storedHash !== "string") return false;
  if (storedHash.startsWith("pbkdf2$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 4) return false;
    const iterations = Math.min(100000, Math.max(1000, Number(parts[1]) || PBKDF2_ITERATIONS));
    const salt = parts[2];
    const expectedBytes = hexToBytes(parts[3]);
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      encoder.encode(password),
      "PBKDF2",
      false,
      ["deriveBits"]
    );
    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        hash: "SHA-256",
        salt: encoder.encode(salt),
        iterations,
      },
      keyMaterial,
      expectedBytes.length * 8
    );
    return timingSafeEqualBytes(new Uint8Array(derivedBits), expectedBytes);
  }
  return false;
}

async function createSessionToken(
  env: WorkerEnv,
  userId: string,
  email: string,
  rememberMe: boolean = true
): Promise<{ token: string; expiresAt: number }> {
  const ttlMs = (rememberMe ? 30 : 1) * 24 * 60 * 60 * 1000;
  const expiresAt = Date.now() + ttlMs;
  const header = base64UrlEncodeString(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncodeString(
    JSON.stringify({
      sub: userId,
      email: email.toLowerCase(),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(expiresAt / 1000),
    })
  );
  const key = await getHmacKey(env);
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(`${header}.${payload}`));
  const sig = base64UrlEncodeBytes(new Uint8Array(sigBuf));
  return { token: `${header}.${payload}.${sig}`, expiresAt };
}

async function verifySessionToken(
  env: WorkerEnv,
  token: string
): Promise<{ sub: string; email?: string; exp?: number } | null> {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  try {
    const key = await getHmacKey(env);
    const expectedBuf = await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(`${header}.${payload}`)
    );
    const expectedSig = base64UrlEncodeBytes(new Uint8Array(expectedBuf));
    if (!timingSafeEqualBytes(encoder.encode(sig), encoder.encode(expectedSig))) {
      return null;
    }
    const decoded = JSON.parse(base64UrlDecodeString(payload));
    if (decoded?.exp && Date.now() / 1000 > Number(decoded.exp)) return null;
    if (decoded?.sub || decoded?.email) {
      return {
        sub: String(decoded.sub || ""),
        email: decoded.email ? String(decoded.email).toLowerCase() : undefined,
        exp: Number(decoded.exp || 0),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function getCountryFlag(country?: string | null): string {
  if (!country) return "🇺🇸";
  return COUNTRY_FLAGS[country] || "🌍";
}

function generateStableNumericId(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return 10000000 + (Math.abs(hash) % 89999999);
}

async function generateReferralCode(seed: string): Promise<string> {
  const digest = (await sha256Hex(seed)).slice(0, 6).toUpperCase();
  return `BFT-${digest}`;
}

function buildCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("Origin");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, PATCH, OPTIONS",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, x-admin-key, prefer, cache-control, pragma",
    Vary: "Cookie, Authorization",
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Vary"] = "Origin, Cookie, Authorization";
  }
  return headers;
}

function jsonResponse(
  request: Request,
  body: Record<string, any>,
  status: number = 200,
  extraHeaders?: Record<string, string>
): Response {
  const enrichedBody =
    body && typeof body === "object" && !Array.isArray(body)
      ? {
          ...body,
          ...(body.syncedAt ? {} : { syncedAt: new Date().toISOString() }),
          ...(body.source ? {} : { source: "neon" }),
        }
      : body;
  const corsHeaders = buildCorsHeaders(request);
  return new Response(JSON.stringify(enrichedBody), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...NO_CACHE_HEADERS,
      ...corsHeaders,
      ...(extraHeaders || {}),
      Vary: corsHeaders.Vary,
    },
  });
}

function resolveWorkerAccountType(accountId: string, accountTier?: string): "demo" | "self_funded" | "funded" {
  const tier = String(accountTier || "").toLowerCase();
  const id = String(accountId || "").toUpperCase();
  if (tier === "demo" || id.includes("DEMO")) return "demo";
  if (
    tier === "personal" ||
    tier === "self_funded" ||
    tier === "personal_live" ||
    tier === "self" ||
    id.includes("LIVE") ||
    id.includes("PERS")
  ) {
    return "self_funded";
  }
  return "funded";
}

async function recordWorkerTransaction(
  query: ReturnType<typeof createQueryRunner>,
  params: {
    userId: string;
    accountType?: string | null;
    accountId?: string | null;
    entryType: string;
    amount: number;
    balanceAfter?: number | null;
    referenceId?: string | null;
    note?: string | null;
  }
) {
  const id = `TXN-${Date.now().toString(36).toUpperCase()}-${randomHex(3).toUpperCase()}`;
  await query(
    `INSERT INTO transaction_history (
      id, user_id, account_type, account_id, entry_type, amount, balance_after, reference_id, note, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())`,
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
  ).catch(() => {});
}

async function creditWorkerAffiliateCommission(
  query: ReturnType<typeof createQueryRunner>,
  params: {
    sourceUserId: string;
    commissionType: "funded_purchase" | "self_capital_turnover" | "funded_withdrawal";
    baseAmount: number;
    referenceId?: string | null;
  }
) {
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

  const userRows = await query(
    "SELECT id, referred_by FROM user_profiles WHERE id = $1 LIMIT 1",
    [params.sourceUserId]
  );
  const sponsorRef = userRows[0]?.referred_by ? String(userRows[0].referred_by).trim() : null;
  if (!sponsorRef) return null;

  const sponsorRows = await query(
    "SELECT id, affiliate_balance FROM user_profiles WHERE id = $1 OR UPPER(referral_code) = UPPER($1) LIMIT 1",
    [sponsorRef]
  );
  const sponsor = sponsorRows[0];
  if (!sponsor || String(sponsor.id) === String(params.sourceUserId)) return null;

  const updated = await query(
    `UPDATE user_profiles
     SET affiliate_balance = COALESCE(affiliate_balance, 0) + $1,
         total_referral_earnings = COALESCE(total_referral_earnings, 0) + $1,
         updated_at = NOW()
     WHERE id = $2
     RETURNING id, affiliate_balance`,
    [commissionAmount, sponsor.id]
  );
  const newAffiliateBalance = updated[0]
    ? Number(updated[0].affiliate_balance)
    : Number(sponsor.affiliate_balance ?? 0) + commissionAmount;

  await recordWorkerTransaction(query, {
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

function buildSessionCookieHeader(request: Request, token: string, expiresAt: number): string {
  const maxAgeSec = Math.max(60, Math.floor((expiresAt - Date.now()) / 1000));
  const isHttps =
    request.url.startsWith("https://") || request.headers.get("x-forwarded-proto") === "https";
  const sameSite = isHttps ? "SameSite=None; Secure; Partitioned" : "SameSite=Lax";
  return `bft_session=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; ${sameSite}`;
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

async function readJsonBody(request: Request): Promise<Record<string, any>> {
  try {
    const text = await request.text();
    if (!text || !text.trim()) return {};
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function createQueryRunner(dbUrl: string) {
  const cleanUrl = String(dbUrl || "").trim();
  if (!cleanUrl) {
    throw new ServerDatabaseConfigError();
  }
  // Never pass `fetchOptions: { cache: "no-store" }` here: Cloudflare Workers
  // throws `The 'cache' field on 'RequestInitializerDict' is not implemented`
  // on fetch() when `cache` is set, and Neon HTTP SQL uses POST (uncached).
  const sql = neon(cleanUrl);
  return async <T = Record<string, any>>(text: string, params: any[] = []): Promise<T[]> => {
    return runWithDatabaseRetry(
      async () => {
        const rows = await sql.query(text, params);
        return rows as T[];
      },
      { maxAttempts: 3, baseDelayMs: 150, timeoutMs: 10_000 }
    );
  };
}

function createWorkerTransactionRunner(dbUrl: string): SqlTransactionRunner {
  const cleanUrl = String(dbUrl || "").trim();
  if (!cleanUrl) {
    throw new ServerDatabaseConfigError();
  }
  const pooledUrl = preferNeonPoolerUrl(cleanUrl);
  return async <T>(
    fn: (
      txQuery: <R = Record<string, any>>(text: string, params?: any[]) => Promise<R[]>
    ) => Promise<T>
  ): Promise<T> => {
    const pool = new Pool({ connectionString: pooledUrl });
    let client: PoolClient | null = null;
    try {
      client = await runWithDatabaseRetry<PoolClient>(() => pool.connect(), {
        maxAttempts: 3,
        baseDelayMs: 150,
        timeoutMs: 10_000,
      });
      await client.query("BEGIN");
      const activeClient = client;
      const txQuery = async <R = Record<string, any>>(
        text: string,
        params: any[] = []
      ): Promise<R[]> => {
        const res = await activeClient.query(text, params);
        return res.rows as R[];
      };
      const result = await fn(txQuery);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }
      throw err;
    } finally {
      if (client) {
        try {
          client.release();
        } catch {
          // ignore release error on closed socket
        }
      }
      await pool.end().catch(() => {});
    }
  };
}

async function getWorkerAdminMasterKey(env: WorkerEnv): Promise<string> {
  const envKey = await resolveServerSecret(env, "ADMIN_MASTER_KEY");
  return String(envKey || "bft_admin_master_key_2026").trim();
}

async function hasWorkerAdminMasterKey(
  request: Request,
  env: WorkerEnv
): Promise<boolean> {
  const headerKey = String(request.headers.get("x-admin-key") || "").trim();
  const authHeader = request.headers.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const masterKey = await getWorkerAdminMasterKey(env);
  return Boolean(masterKey && (headerKey === masterKey || bearer === masterKey));
}

async function isWorkerAdmin(
  user: Record<string, any> | null,
  request: Request,
  env: WorkerEnv
): Promise<boolean> {
  if (await hasWorkerAdminMasterKey(request, env)) {
    return true;
  }
  if (!user) return false;
  if (Boolean(user.is_admin) || String(user.role || "").toLowerCase() === "admin") {
    return true;
  }
  return ADMIN_EMAILS.has(String(user.email || "").trim().toLowerCase());
}

async function resolveWorkerAdminUser(
  request: Request,
  env: WorkerEnv,
  query: ReturnType<typeof createQueryRunner>,
  body?: Record<string, any>
): Promise<Record<string, any> | null> {
  const hasMasterKey = await hasWorkerAdminMasterKey(request, env);
  let user: Record<string, any> | null = null;
  try {
    user = await resolveAuthUser(request, env, query, body);
  } catch (err) {
    if (!hasMasterKey) {
      throw err;
    }
    user = null;
  }
  if (hasMasterKey || (await isWorkerAdmin(user, request, env))) {
    return (
      user || {
        id: "usr_admin_master",
        email: "admin@bft.io",
        full_name: "BFT Super Administrator",
        role: "admin",
        is_admin: true,
      }
    );
  }
  return null;
}

let workerSchemaInitForDbUrl: string | null = null;

async function ensureWorkerSchema(query: ReturnType<typeof createQueryRunner>, dbUrlKey?: string) {
  const normalizedKey = dbUrlKey || "configured";
  if (workerSchemaInitDone && workerSchemaInitForDbUrl === normalizedKey) return;

  // IMPORTANT: Never share an in-flight I/O Promise across Cloudflare Worker requests
  // (awaiting another request's fetch Promise throws "Cannot perform I/O on behalf of a different request").
  // Run a single lightweight read probe per cold isolate; do NOT fall through into 100+ DDL
  // subrequests if the probe itself fails due to a transient DB/network error.
  const probeRows = await query<{
    u: string | null;
    up: string | null;
    ta: string | null;
    wt: string | null;
    npi: string | null;
    bh: string | null;
    kyc: string | null;
    cma: string | null;
    ass: string | null;
    un: string | null;
    ga: string | null;
    nr: string | null;
    has_provider_cols: boolean;
    has_deposit_cols: boolean;
    has_profile_ext_cols: boolean;
    has_breach_cols: boolean;
    wcfg: string | null;
    wenf: string | null;
    waud: string | null;
    rflg: string | null;
    aevt: string | null;
  }>(
    `SELECT
      to_regclass('public.users')::text AS u,
      to_regclass('public.user_profiles')::text AS up,
      to_regclass('public.trading_accounts')::text AS ta,
      to_regclass('public.wallet_transactions')::text AS wt,
      to_regclass('public.nowpayments_invoices')::text AS npi,
      to_regclass('public.bonus_history')::text AS bh,
      to_regclass('public.kyc_verifications')::text AS kyc,
      to_regclass('public.country_manager_applications')::text AS cma,
      to_regclass('public.affiliate_social_submissions')::text AS ass,
      to_regclass('public.user_notifications')::text AS un,
      to_regclass('public.global_announcements')::text AS ga,
      to_regclass('public.notification_reads')::text AS nr,
      to_regclass('public.watcher_config')::text AS wcfg,
      to_regclass('public.watcher_enforcements')::text AS wenf,
      to_regclass('public.watcher_audit_log')::text AS waud,
      to_regclass('public.risk_flags')::text AS rflg,
      to_regclass('public.activity_events')::text AS aevt,
      (
        SELECT COUNT(*)::int >= 3
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'nowpayments_invoices'
          AND column_name IN ('provider', 'provider_payment_id', 'status')
      ) AS has_provider_cols,
      (
        SELECT COUNT(*)::int >= 2
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'deposits'
          AND column_name IN ('provider_payment_id', 'order_id')
      ) AS has_deposit_cols,
      (
        SELECT COUNT(*)::int >= 4
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'user_profiles'
          AND column_name IN ('two_fa_verified_at', 'country_manager_status', 'affiliate_profile_locked', 'timezone')
      ) AS has_profile_ext_cols,
      (
        SELECT COUNT(*)::int >= 4
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name IN ('trading_accounts', 'funded_accounts')
          AND column_name IN ('breach_code', 'breached_at')
      ) AS has_breach_cols`
  );
  const probe = probeRows[0];
  if (
    probe &&
    probe.u &&
    probe.up &&
    probe.ta &&
    probe.wt &&
    probe.npi &&
    probe.bh &&
    probe.kyc &&
    probe.cma &&
    probe.ass &&
    probe.un &&
    probe.ga &&
    probe.nr &&
    probe.wcfg &&
    probe.wenf &&
    probe.waud &&
    probe.rflg &&
    probe.aevt &&
    probe.has_provider_cols &&
    probe.has_deposit_cols &&
    probe.has_profile_ext_cols &&
    probe.has_breach_cols
  ) {
    workerSchemaInitForDbUrl = normalizedKey;
    workerSchemaInitDone = true;
    return;
  }

  // Only run targeted missing DDL groups so a single Worker request stays well within
  // Cloudflare's subrequest budget.
  const statements: string[] = [];
  if (!probe?.has_profile_ext_cols) {
    statements.push(
      "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS address TEXT",
      "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS date_of_birth TEXT",
      "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS telegram_handle TEXT",
      "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS password_hash TEXT",
      "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'trader'",
      "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_document_type TEXT",
      "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_document_number TEXT",
      "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_submitted_at TIMESTAMPTZ",
      "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS two_fa_verified_at TIMESTAMPTZ",
      "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS country_manager_status TEXT",
      "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS affiliate_profile_locked BOOLEAN DEFAULT FALSE",
      "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS social_platform_type TEXT",
      "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS social_platform_links JSONB DEFAULT '[]'::jsonb"
    );
  }
  if (!probe?.kyc) {
    statements.push(
      `CREATE TABLE IF NOT EXISTS kyc_verifications (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        full_name TEXT,
        date_of_birth DATE,
        document_type TEXT,
        document_number TEXT,
        document_front_url TEXT,
        document_back_url TEXT,
        selfie_url TEXT,
        front_file_name TEXT,
        back_file_name TEXT,
        selfie_file_name TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        submitted_at TIMESTAMPTZ DEFAULT NOW(),
        reviewed_at TIMESTAMPTZ
      )`
    );
  }
  if (!probe?.u || !probe?.ta || !probe?.wt) {
    statements.push(...NEON_LEDGER_SCHEMA_STATEMENTS);
  }
  if (!probe?.npi || !probe?.bh || !probe?.has_provider_cols || !probe?.has_deposit_cols) {
    statements.push(...NEON_UNIFIED_SCHEMA_STATEMENTS);
  }
  if (!probe?.cma || !probe?.ass) {
    statements.push(...ADMIN_AUDIT_SCHEMA_STATEMENTS);
  }
  if (!probe?.un || !probe?.ga || !probe?.nr || !probe?.has_profile_ext_cols) {
    statements.push(...NEON_NOTIFICATION_AND_TIMEZONE_SCHEMA_STATEMENTS);
  }
  if (!probe?.wcfg || !probe?.wenf || !probe?.waud || !probe?.rflg || !probe?.aevt) {
    statements.push(...ACTIVITY_WATCHER_SCHEMA_STATEMENTS);
  }
  if (!probe?.has_breach_cols) {
    statements.push(
      "ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS breach_code TEXT",
      "ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS breached_at TIMESTAMPTZ",
      "ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS breach_code TEXT",
      "ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS breached_at TIMESTAMPTZ"
    );
  }

  // Cap per-request DDL subrequests to leave ample headroom for the actual API query
  const maxDdlSubrequests = 30;
  for (const stmt of statements.slice(0, maxDdlSubrequests)) {
    await query(stmt).catch(() => {});
  }
  workerSchemaInitForDbUrl = normalizedKey;
  workerSchemaInitDone = true;
}

function formatUserProfile(
  row: Record<string, any>,
  latestKyc?: Record<string, any> | null,
  authoritativeSelfBalance?: number | null
) {
  const email = String(row.email || "").trim().toLowerCase();
  const isAdmin =
    Boolean(row.is_admin) ||
    String(row.role || "").toLowerCase() === "admin" ||
    ADMIN_EMAILS.has(email);
  const kycStatus = normalizeKycStatus(row.kyc_status) ?? "unverified";
  const detailsConfirmed = Boolean(
    row.details_confirmed || kycStatus === "verified" || kycStatus === "pending"
  );
  const country = row.country || "United States";
  const numericId = row.numeric_id
    ? String(row.numeric_id)
    : String(generateStableNumericId(String(row.id || email)));
  const resolvedDocType = row.kyc_document_type || latestKyc?.document_type || "ID Card";
  const resolvedDocNumber = row.kyc_document_number || latestKyc?.document_number || "";
  const rawSubmittedAt = row.kyc_submitted_at || latestKyc?.submitted_at || null;
  const resolvedSubmittedAt = rawSubmittedAt
    ? (() => {
        const d = new Date(rawSubmittedAt);
        return Number.isNaN(d.getTime()) ? "" : d.toISOString();
      })()
    : "";
  const rawVerifiedAt =
    row.kyc_verified_at || (kycStatus === "verified" ? latestKyc?.reviewed_at : null) || null;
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
    flag: getCountryFlag(country),
    address: row.address || "",
    dateOfBirth:
      row.date_of_birth ||
      (latestKyc?.date_of_birth
        ? new Date(latestKyc.date_of_birth).toISOString().split("T")[0]
        : ""),
    telegramHandle: row.telegram_handle || "",
    avatarUrl: row.avatar_url ?? "",
    avatar_url: row.avatar_url ?? "",
    numericId,
    numeric_id: numericId,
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
    affiliateBalance: Number(row.affiliate_balance ?? 0),
    totalReferralEarnings: Number(row.total_referral_earnings ?? 0),
    affiliateTier: row.affiliate_tier || "basic",
    activeFundedReferralsCount: Number(row.active_funded_referrals_count ?? 0),
    onboardingCompleted: Boolean(row.onboarding_completed),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

async function ensureDefaultAccounts(query: ReturnType<typeof createQueryRunner>, userId: string) {
  const existingSelf = await query(
    "SELECT id FROM self_funded_accounts WHERE user_id = $1 LIMIT 1",
    [userId]
  );
  if (existingSelf.length === 0) {
    const selfId = `BFT-LIVE-${userId.slice(-6).toUpperCase()}`;
    await query(
      `INSERT INTO self_funded_accounts (id, user_id, account_label, balance, equity, status, created_at, updated_at)
       VALUES ($1, $2, 'Live Account (Self-Funded)', 0, 0, 'active', NOW(), NOW())
       ON CONFLICT (id) DO NOTHING`,
      [selfId, userId]
    );
  }

  const existingDemo = await query(
    "SELECT id FROM demo_accounts WHERE user_id = $1 LIMIT 1",
    [userId]
  );
  if (existingDemo.length === 0) {
    const demoId = `BFT-DEMO-${userId.slice(-6).toUpperCase()}`;
    await query(
      `INSERT INTO demo_accounts (id, user_id, balance, status, created_at, updated_at)
       VALUES ($1, $2, 10000, 'active', NOW(), NOW())
       ON CONFLICT (id) DO NOTHING`,
      [demoId, userId]
    );
  }
}

async function getAccountsForUser(
  query: ReturnType<typeof createQueryRunner>,
  userId: string,
  userEmail: string
) {
  await ensureDefaultAccounts(query, userId);
  const [fundedRows, legacySelfRows, legacyDemoRows, canonicalRows] = await Promise.all([
    query("SELECT * FROM funded_accounts WHERE user_id = $1 ORDER BY created_at DESC", [userId]),
    query("SELECT * FROM self_funded_accounts WHERE user_id = $1 ORDER BY balance DESC, updated_at DESC", [
      userId,
    ]),
    query("SELECT * FROM demo_accounts WHERE user_id = $1 ORDER BY created_at ASC", [userId]),
    query(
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

  let selfRows = legacySelfRows;
  if (canonicalSelfRows.length > 0) {
    const primaryTa = canonicalSelfRows[0];
    const authBal = Number(primaryTa.balance ?? 0);
    const authStatus = String(primaryTa.status || "active").toLowerCase();
    const mappedSelfId = primaryTa.legacy_account_id
      ? String(primaryTa.legacy_account_id)
      : legacySelfRows[0]?.id
      ? String(legacySelfRows[0].id)
      : String(primaryTa.id);
    selfRows = [
      {
        ...(legacySelfRows[0] || {}),
        id: mappedSelfId,
        trading_account_uuid: String(primaryTa.id),
        user_id: userId,
        account_label: primaryTa.account_label || legacySelfRows[0]?.account_label || "Live Account (Self-Funded)",
        balance: authBal,
        equity: authBal,
        status: authStatus,
        created_at: primaryTa.created_at || legacySelfRows[0]?.created_at,
        updated_at: primaryTa.updated_at || legacySelfRows[0]?.updated_at,
      },
    ];
  }

  let demoRows = legacyDemoRows;
  if (canonicalDemoRows.length > 0) {
    const primaryDemo = canonicalDemoRows[0];
    const demoBal = Number(primaryDemo.balance ?? 10000);
    demoRows = [
      {
        ...(legacyDemoRows[0] || {}),
        id: primaryDemo.legacy_account_id
          ? String(primaryDemo.legacy_account_id)
          : legacyDemoRows[0]?.id
          ? String(legacyDemoRows[0].id)
          : String(primaryDemo.id),
        balance: demoBal,
        status: String(primaryDemo.status || "active").toLowerCase(),
        created_at: primaryDemo.created_at || legacyDemoRows[0]?.created_at,
        updated_at: primaryDemo.updated_at || legacyDemoRows[0]?.updated_at,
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
    return mergeFundedWithCanonicalRow(f, match);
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
        breach_code: cf.breach_code || null,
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

  const accounts: Record<string, any>[] = [];
  for (const f of effectiveFundedRows) {
    const size = Number(f.account_size ?? 10000);
    const bal = Number(f.balance ?? size);
    const eq = Number(f.equity ?? bal);
    const status = String(f.status || "active").toLowerCase();
    const rowIsBreached = isAccountRecordBreachedOrInactive(f);
    const derivedIsBreached =
      typeof f.is_breached === "boolean"
        ? f.is_breached
        : rowIsBreached && !["disabled", "closed", "suspended", "archived", "inactive"].includes(status);
    const derivedIsActive =
      typeof f.is_active === "boolean"
        ? f.is_active
        : rowIsBreached
        ? false
        : undefined;
    accounts.push({
      id: String(f.id),
      ownerId: userId,
      ownerEmail: userEmail,
      tier: String(f.tier || "instant"),
      tierName: String(f.plan_name || `$${size.toLocaleString()} Funded`),
      size,
      initialBalance: size,
      currentBalance: bal,
      equity: eq,
      startingDayEquity: Number(f.starting_day_equity ?? eq),
      dailyLossLimitPercent: Number(f.daily_loss_limit_percent ?? 5),
      maxOverallLossPercent: Number(f.max_drawdown ?? 12),
      profitTargetPercent: f.profit_target != null ? Number(f.profit_target) : 0,
      maxRiskPerTradePercent: 5,
      status,
      ...(f.state ? { state: String(f.state).toLowerCase() } : {}),
      ...(f.account_status ? { account_status: String(f.account_status).toLowerCase() } : {}),
      phase: String(f.phase || "funded"),
      accountCategory: "funded",
      breachReason: f.breach_reason || undefined,
      breachCode: f.breach_code || undefined,
      breach_code: f.breach_code || null,
      breachType:
        isBreachedOrInactiveStatusString(status) || Boolean(f.breached_at) || rowIsBreached
          ? status.includes("soft")
            ? "soft"
            : "hard"
          : undefined,
      breachedAt: f.breached_at ? new Date(f.breached_at).getTime() : undefined,
      breached_at: f.breached_at ? new Date(f.breached_at).toISOString() : null,
      disabled_at: f.disabled_at ? new Date(f.disabled_at).toISOString() : null,
      closed_at: f.closed_at ? new Date(f.closed_at).toISOString() : null,
      ...(derivedIsBreached ? { is_breached: true, isBreached: true } : typeof f.is_breached === "boolean" ? { is_breached: f.is_breached, isBreached: f.is_breached } : {}),
      is_active: derivedIsActive,
      isActive: derivedIsActive,
      ...(typeof f.active === "boolean" ? { active: f.active } : {}),
      tradesCount: Number(f.trades_count ?? 0),
      winRate: Number(f.win_rate ?? 0),
      tradingDaysCompleted: 1,
      dailyWithdrawalsUnlocked: Boolean(f.daily_withdrawals_unlocked),
      withdrawalFrequency: Boolean(f.daily_withdrawals_unlocked) ? "DAILY" : "WEEKLY",
      payoutCycle: Boolean(f.daily_withdrawals_unlocked) ? "daily" : "weekly",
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
    accounts.push({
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
      status: String(s.status || "active").toLowerCase(),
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
    accounts.push({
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
      status: String(d.status || "active").toLowerCase(),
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
  return accounts;
}

async function getLatestKyc(query: ReturnType<typeof createQueryRunner>, userId: string) {
  const rows = await query(
    "SELECT * FROM kyc_verifications WHERE user_id = $1 ORDER BY submitted_at DESC LIMIT 1",
    [userId]
  );
  return rows[0] || null;
}

async function findUser(
  query: ReturnType<typeof createQueryRunner>,
  params: { userId?: string | null; email?: string | null }
) {
  const cleanId = params.userId ? String(params.userId).trim() : "";
  const cleanEmail = params.email ? String(params.email).trim().toLowerCase() : "";
  const hydrateCanonicalTwoFa = async (profileRow: Record<string, any> | null) => {
    if (!profileRow) return null;
    const email = String(profileRow.email || "").trim().toLowerCase();
    if (!email) return profileRow;
    const canonicalRows = await query(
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
    const byId = await query("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1", [cleanId]);
    if (byId[0]) return hydrateCanonicalTwoFa(byId[0]);
  }
  if (cleanEmail) {
    const byEmail = await query(
      "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1",
      [cleanEmail]
    );
    if (byEmail[0]) return hydrateCanonicalTwoFa(byEmail[0]);
  }
  return null;
}

async function upsertUserProfile(
  query: ReturnType<typeof createQueryRunner>,
  params: {
    id?: string | null;
    email?: string | null;
    fullName?: string | null;
    sponsorCode?: string | null;
    passwordHash?: string | null;
  }
) {
  const existing = await findUser(query, { userId: params.id, email: params.email });
  if (existing) {
    let row = existing;
    const incomingName = params.fullName ? String(params.fullName).trim() : "";
    if (
      (params.passwordHash && !existing.password_hash) ||
      (incomingName && !String(existing.full_name || "").trim())
    ) {
      const updated = await query(
        `UPDATE user_profiles
         SET password_hash = COALESCE(password_hash, $1),
             full_name = COALESCE(NULLIF(full_name, ''), $2),
             updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [params.passwordHash || null, incomingName || null, existing.id]
      );
      row = updated[0] || existing;
    }
    await ensureDefaultAccounts(query, String(row.id));
    return row;
  }

  const cleanEmail =
    (params.email ? String(params.email).trim().toLowerCase() : "") ||
    `${(params.id || "trader").replace(/[^a-zA-Z0-9]/g, "").toLowerCase().slice(0, 16) || "trader"}@bft.io`;
  const targetId =
    (params.id && String(params.id).trim()) ||
    `usr_${(await sha256Hex(cleanEmail)).slice(0, 16)}`;
  const cleanName =
    (params.fullName && String(params.fullName).trim()) ||
    cleanEmail
      .split("@")[0]
      .replace(/[._-]+/g, " ")
      .replace(/\b\w/g, (l) => l.toUpperCase());

  let sponsorId: string | null = null;
  if (params.sponsorCode) {
    const sponsors = await query(
      "SELECT id FROM user_profiles WHERE UPPER(referral_code) = $1 LIMIT 1",
      [params.sponsorCode.trim().toUpperCase()]
    );
    if (sponsors[0]?.id && sponsors[0].id !== targetId) {
      sponsorId = String(sponsors[0].id);
    }
  }

  const refCode = await generateReferralCode(`${targetId}:${cleanEmail}`);
  const numericId = generateStableNumericId(`${targetId}:${cleanEmail}`);
  const isAdmin = ADMIN_EMAILS.has(cleanEmail);

  const rows = await query(
    `INSERT INTO user_profiles (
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
    RETURNING *`,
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
  await ensureDefaultAccounts(query, String(user.id));
  return user;
}

function buildClearSessionCookieHeader(request: Request): string {
  const isHttps =
    request.url.startsWith("https://") ||
    request.headers.get("x-forwarded-proto") === "https";
  const sameSite = isHttps ? "SameSite=None; Secure; Partitioned" : "SameSite=Lax";
  return `bft_session=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; ${sameSite}`;
}

function extractWorkerSessionTokens(request: Request): {
  bearerToken: string | null;
  cookieToken: string | null;
} {
  const authHeader = request.headers.get("Authorization") || "";
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() || null : null;
  const cookies = parseCookies(request.headers.get("Cookie"));
  const cookieToken = cookies["bft_session"] ? String(cookies["bft_session"]).trim() || null : null;
  return { bearerToken, cookieToken };
}

async function resolveAuthUser(
  request: Request,
  env: WorkerEnv,
  query: ReturnType<typeof createQueryRunner>,
  body?: Record<string, any>,
  options?: { requireValidToken?: boolean }
) {
  const { bearerToken, cookieToken } = extractWorkerSessionTokens(request);
  for (const token of [bearerToken, cookieToken]) {
    if (!token) continue;
    const decoded = await verifySessionToken(env, token).catch(() => null);
    if (decoded) {
      const revoked = await isNeonUserSessionRevoked(query, token).catch(() => false);
      if (revoked) continue;
      const found = await findUser(query, { userId: decoded.sub, email: decoded.email });
      if (found) return found;
    }
  }
  if (options?.requireValidToken) {
    return null;
  }
  const url = new URL(request.url);
  const fallbackId = String(body?.userId || url.searchParams.get("userId") || "").trim();
  const fallbackEmail = String(body?.email || url.searchParams.get("email") || "")
    .trim()
    .toLowerCase();
  if (fallbackId || fallbackEmail) {
    return findUser(query, { userId: fallbackId, email: fallbackEmail });
  }
  return null;
}

export async function handleApiRequest(request: Request, rawEnv?: WorkerEnv): Promise<Response> {
  const env: WorkerEnv = rawEnv && typeof rawEnv === "object" ? rawEnv : {};
  const url = new URL(request.url);
  const rawPath = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildCorsHeaders(request),
    });
  }

  // Stateless edge market data routes (/api/market/snapshot, /api/market/live-prices,
  // /api/market/ticker, /api/market/candles, /api/market/stream) do not require DATABASE_URL.
  const marketResponse = tryHandleMarketApiRequest(
    request,
    rawPath,
    method,
    buildCorsHeaders(request)
  );
  if (marketResponse) {
    return marketResponse;
  }

  // Stateless Landing Page AI FAQ route (/api/landing-ai-chat) — zero DB access, no PII, rate-limited.
  if (rawPath === "/api/landing-ai-chat") {
    if (method !== "POST") {
      return jsonResponse(
        request,
        { ok: false, error: `Method ${method} not allowed on /api/landing-ai-chat. Use POST.` },
        405,
        { ...NO_CACHE_HEADERS, Allow: "POST, OPTIONS" }
      );
    }

    const clientKey = extractLandingClientKey(request.headers);
    const rate = checkLandingAiRateLimit(clientKey);
    if (!rate.allowed) {
      return jsonResponse(
        request,
        {
          ok: false,
          error: `Too many requests. Please try again in ${rate.retryAfterSec}s.`,
          retryAfterSec: rate.retryAfterSec,
        },
        429,
        { ...NO_CACHE_HEADERS, "Retry-After": String(rate.retryAfterSec) }
      );
    }

    const rawBody = await readJsonBody(request);
    const validated = sanitizeLandingAiInput(rawBody);
    if (!validated.ok) {
      return jsonResponse(
        request,
        { ok: false, error: validated.error },
        validated.status,
        { ...NO_CACHE_HEADERS }
      );
    }

    const { message, history } = validated.data;
    const workerGeminiKey = String(env.GEMINI_API_KEY || "").trim();

    if (
      !isSensitiveLandingAiQuery(message) &&
      !isExactLandingQuickChip(message) &&
      workerGeminiKey
    ) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4500);
      try {
        const formattedHistory = history
          .map((item) => `${item.role === "assistant" ? "Assistant" : "User"}: ${item.text}`)
          .join("\n");
        const promptInput = formattedHistory
          ? `Recent conversation:\n${formattedHistory}\n\nUser question: ${message}`
          : message;

        const apiRes = await fetch(
          "https://generativelanguage.googleapis.com/v1beta/interactions",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": workerGeminiKey,
              "User-Agent": "aistudio-build",
            },
            body: JSON.stringify({
              model: "gemini-helium",
              input: promptInput,
              system_instruction: LANDING_AI_SYSTEM_INSTRUCTION,
              generation_config: { thinking_level: "minimal" },
              store: false,
            }),
            signal: controller.signal,
          }
        );

        if (apiRes.ok) {
          const payload = (await apiRes.json().catch(() => null)) as
            | { output_text?: string }
            | null;
          const aiText = typeof payload?.output_text === "string" ? payload.output_text.trim() : "";
          if (aiText) {
            return jsonResponse(
              request,
              {
                ok: true,
                reply: aiText.slice(0, 600),
                source: "gemini",
                timestamp: new Date().toISOString(),
              },
              200,
              { ...NO_CACHE_HEADERS }
            );
          }
        }
      } catch {
        // Fall through cleanly to deterministic verified FAQ response
      } finally {
        clearTimeout(timeoutId);
      }
    }

    return jsonResponse(
      request,
      {
        ok: true,
        reply: answerLandingFaqDeterministically(message),
        source: "faq",
        timestamp: new Date().toISOString(),
      },
      200,
      { ...NO_CACHE_HEADERS }
    );
  }

  let databaseConfigured = false;
  try {
    const resolvedDb = await resolveServerDatabaseUrl(env);
    const dbUrl = resolvedDb.url;
    databaseConfigured = Boolean(dbUrl);

    if (!dbUrl) {
      throw new ServerDatabaseConfigError();
    }

    const query = createQueryRunner(dbUrl);
    const runTx = createWorkerTransactionRunner(dbUrl);

    // 1. Health — verify live Neon PostgreSQL connectivity using resolved server env
    if ((rawPath === "/api/health" || rawPath === "/healthz") && method === "GET") {
      const [
        check,
        npApiKey,
        npIpnSecret,
        npIpnSecretAlt,
        npRawBaseUrl,
        npAllowSandboxRaw,
        npLegacySandboxRaw,
        npAllowlistRaw,
        npCurrencyListRaw,
        npCurrenciesRaw,
        envAppUrl,
      ] = await Promise.all([
        query<{ db_name: string; server_time: string }>(
          "SELECT current_database() AS db_name, NOW()::text AS server_time"
        ),
        resolveServerSecret(env, "NOWPAYMENTS_API_KEY"),
        resolveServerSecret(env, "NOWPAYMENTS_IPN_SECRET"),
        resolveServerSecret(env, "NOWPAYMENTS_IPN_SECRET_KEY"),
        resolveServerSecret(env, "NOWPAYMENTS_API_BASE_URL"),
        resolveServerSecret(env, "NOWPAYMENTS_ALLOW_SANDBOX"),
        resolveServerSecret(env, "NOWPAYMENTS_SANDBOX"),
        resolveServerSecret(env, "NOWPAYMENTS_CURRENCY_ALLOWLIST"),
        resolveServerSecret(env, "NOWPAYMENTS_CURRENCY_LIST"),
        resolveServerSecret(env, "NOWPAYMENTS_CURRENCIES"),
        resolveServerSecret(env, "APP_URL"),
      ]);
      const npConfig = resolveNowPaymentsRuntimeConfig({
        runtimeEnv: "live_worker",
        rawApiKey: npApiKey,
        rawIpnSecret: npIpnSecret || npIpnSecretAlt,
        rawApiBaseUrl: npRawBaseUrl,
        rawAllowSandbox: npAllowSandboxRaw,
        rawLegacySandboxFlag: npLegacySandboxRaw,
        rawAppUrl: envAppUrl,
        requestOrigin: `${url.protocol}//${url.host}`,
        rawCurrencyAllowlist: npAllowlistRaw,
        rawCurrencyList: npCurrencyListRaw,
        rawCurrencies: npCurrenciesRaw,
      });
      return jsonResponse(request, {
        ok: true,
        status: "healthy",
        databaseConfigured: true,
        nowpaymentsConfigured: npConfig.apiKeyConfigured,
        nowpaymentsIpnConfigured: npConfig.ipnSecretConfigured,
        nowpaymentsApiBaseUrl: npConfig.apiBaseUrl,
        nowpaymentsConfig: npConfig.diagnostics,
        database: "neon_postgresql",
        dbName: check[0]?.db_name || "neondb",
        serverTime: check[0]?.server_time || new Date().toISOString(),
        timestamp: Date.now(),
      });
    }

    await ensureWorkerSchema(query, dbUrl);

    // 2. Register (Explicit POST handler)
    if (rawPath === "/api/auth/register") {
      if (method !== "POST") {
        return jsonResponse(
          request,
          { ok: false, error: `Method ${method} not allowed on /api/auth/register. Use POST.` },
          405,
          { Allow: "POST, OPTIONS" }
        );
      }
      const body = await readJsonBody(request);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const fullName = String(body.fullName || body.full_name || body.name || "")
        .trim()
        .slice(0, 120);
      const rawReferral = body.referralCode ?? body.referral_code ?? null;
      const referralCode = resolveReferralCodeInput({
        bodyCode: rawReferral,
        cookieHeader: request.headers.get("Cookie"),
      });
      const rememberMe = body.rememberMe !== false && body.remember_me !== false;

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return jsonResponse(request, { ok: false, error: "Valid email address is required." }, 400);
      }
      if (!password || password.length < 6) {
        return jsonResponse(
          request,
          { ok: false, error: "Password must be at least 6 characters." },
          400
        );
      }

      const existing = await findUser(query, { email });
      if (existing && existing.password_hash) {
        return jsonResponse(
          request,
          {
            ok: false,
            error: "An account with this email already exists. Please sign in instead.",
          },
          409
        );
      }

      await ensureNeonReferralSchema(query);
      const passwordHash = await hashPasswordPbkdf2(password);
      const runTx = createWorkerTransactionRunner(dbUrl);

      const { userRow, referralLinkResult } = await runTx(async (txQuery) => {
        const createdUser = await upsertUserProfile(txQuery, {
          email,
          fullName: fullName || undefined,
          sponsorCode: referralCode,
          passwordHash,
        });
        const linkRes = referralCode
          ? await linkReferralEdgesTx(txQuery, {
              newProfile: createdUser,
              referralCode,
              source: "register",
            })
          : { linked: false, referrerLegacyId: null, referrerUserId: null, edgesCreated: 0 };

        let freshUser = createdUser;
        if (linkRes.linked && linkRes.referrerLegacyId && !createdUser.referred_by) {
          freshUser = { ...createdUser, referred_by: linkRes.referrerLegacyId };
        }
        return { userRow: freshUser, referralLinkResult: linkRes };
      });

      const { token, expiresAt } = await createSessionToken(
        env,
        String(userRow.id),
        String(userRow.email),
        rememberMe
      );
      await recordNeonUserSession(query, {
        userId: String(userRow.id),
        email: String(userRow.email),
        token,
        rememberMe,
        expiresAtMs: expiresAt,
        userAgent: request.headers.get("User-Agent") || "",
      });
      const [latestKyc, accounts] = await Promise.all([
        getLatestKyc(query, String(userRow.id)),
        getAccountsForUser(query, String(userRow.id), String(userRow.email)),
      ]);

      return jsonResponse(
        request,
        {
          ok: true,
          token,
          user: formatUserProfile(userRow, latestKyc),
          accounts,
          referralLinked: referralLinkResult.linked,
        },
        201,
        { "Set-Cookie": buildSessionCookieHeader(request, token, expiresAt) }
      );
    }

    // 3. Login
    if (rawPath === "/api/auth/login" && method === "POST") {
      const body = await readJsonBody(request);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const rememberMe = body.rememberMe !== false && body.remember_me !== false;

      if (!email || !email.includes("@") || !password) {
        return jsonResponse(
          request,
          { ok: false, error: "Please enter a valid email and password." },
          400
        );
      }

      const reqClientIp = extractNormalizedClientIp({
        cfConnectingIp: request.headers.get("CF-Connecting-IP"),
        xForwardedFor: request.headers.get("X-Forwarded-For"),
        xRealIp: request.headers.get("X-Real-IP"),
      });
      const reqFingerprint = String(request.headers.get("User-Agent") || "").slice(0, 120) || null;
      const watcherEnv = {
        WATCHER_MODE: env.WATCHER_MODE,
        WATCHER_KILL_SWITCH: env.WATCHER_KILL_SWITCH,
      };

      const existing = await findUser(query, { email });
      if (!existing) {
        await recordActivityEventSafe(query, {
          userId: null,
          userEmail: email,
          eventType: "login_failed",
          clientIp: reqClientIp,
          fingerprint: reqFingerprint,
          summary: "Failed sign-in attempt (unknown email)",
          metadata: { route: "/api/auth/login" },
          env: watcherEnv,
        });
        return jsonResponse(
          request,
          {
            ok: false,
            error: "Invalid email or password. Register a new account if you are new.",
          },
          401
        );
      }

      if (existing.password_hash) {
        const stored = String(existing.password_hash);
        if (stored.startsWith("pbkdf2$")) {
          const valid = await verifyPasswordWeb(password, stored);
          if (!valid) {
            await recordActivityEventSafe(query, {
              userId: String(existing.id),
              userEmail: String(existing.email),
              eventType: "login_failed",
              clientIp: reqClientIp,
              fingerprint: reqFingerprint,
              summary: "Failed sign-in attempt (invalid password)",
              metadata: { route: "/api/auth/login" },
              env: watcherEnv,
            });
            return jsonResponse(request, { ok: false, error: "Invalid email or password." }, 401);
          }
        } else {
          // Legacy hash format — upgrade seamlessly on verified reset/migration or reject empty
          const valid = await verifyPasswordWeb(password, stored);
          if (!valid) {
            await recordActivityEventSafe(query, {
              userId: String(existing.id),
              userEmail: String(existing.email),
              eventType: "login_failed",
              clientIp: reqClientIp,
              fingerprint: reqFingerprint,
              summary: "Failed sign-in attempt (invalid password)",
              metadata: { route: "/api/auth/login" },
              env: watcherEnv,
            });
            return jsonResponse(request, { ok: false, error: "Invalid email or password." }, 401);
          }
        }
      } else {
        const hash = await hashPasswordPbkdf2(password);
        await query(
          "UPDATE user_profiles SET password_hash = $1, updated_at = NOW() WHERE id = $2",
          [hash, existing.id]
        );
      }

      // Server-side 2FA enforcement using unified canonical state (`users` + `user_profiles`)
      const canonicalCheck = await query(
        "SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
        [String(existing.email)]
      ).catch(() => []);
      const loginTwoFa = resolveAuthoritativeTwoFaFields(existing, canonicalCheck[0] || null);
      const twoFaEnabled = loginTwoFa.two_fa_enabled;
      const twoFaSecret = String(canonicalCheck[0]?.two_fa_secret || existing.totp_secret || "").trim();
      if (twoFaEnabled && twoFaSecret) {
        const suppliedCode = String(body.twoFactorCode || body.totpCode || body.code || "")
          .replace(/\D/g, "")
          .trim();
        if (!suppliedCode) {
          return jsonResponse(
            request,
            {
              ok: false,
              requires2FA: true,
              is2faRequired: true,
              code: "2FA_REQUIRED",
              error: "2FA verification code required.",
            },
            401
          );
        }
        const valid2fa = await verifyTotpCode(suppliedCode, twoFaSecret, 1);
        if (!valid2fa) {
          await recordActivityEventSafe(query, {
            userId: String(existing.id),
            userEmail: String(existing.email),
            eventType: "two_fa_failed",
            clientIp: reqClientIp,
            fingerprint: reqFingerprint,
            summary: "Failed 2FA verification during login",
            metadata: { route: "/api/auth/login" },
            env: watcherEnv,
          });
          return jsonResponse(
            request,
            {
              ok: false,
              requires2FA: true,
              is2faRequired: true,
              code: "INVALID_2FA_CODE",
              error: "Invalid 6-digit 2FA verification code.",
            },
            401
          );
        }
      }

      const { token, expiresAt } = await createSessionToken(
        env,
        String(existing.id),
        String(existing.email),
        rememberMe
      );
      await recordNeonUserSession(query, {
        userId: String(existing.id),
        email: String(existing.email),
        token,
        rememberMe,
        expiresAtMs: expiresAt,
        userAgent: request.headers.get("User-Agent") || "",
      });
      await recordActivityEventSafe(query, {
        userId: String(existing.id),
        userEmail: String(existing.email),
        eventType: "login",
        clientIp: reqClientIp,
        fingerprint: reqFingerprint,
        summary: "User signed in",
        metadata: { route: "/api/auth/login", twoFaEnabled },
        env: watcherEnv,
      });
      const [latestKyc, accounts] = await Promise.all([
        getLatestKyc(query, String(existing.id)),
        getAccountsForUser(query, String(existing.id), String(existing.email)),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;

      return jsonResponse(
        request,
        {
          ok: true,
          token,
          is2faRequired: false,
          user: formatUserProfile(existing, latestKyc, authoritativeSelfBalance),
          accounts,
          twoFactor: loginTwoFa,
          serverTime: Date.now(),
        },
        200,
        { "Set-Cookie": buildSessionCookieHeader(request, token, expiresAt) }
      );
    }

    // 4. Session sync
    if (rawPath === "/api/auth/session" && method === "POST") {
      const body = await readJsonBody(request);
      const email = String(body.email || "").trim().toLowerCase();
      const fullName = String(body.name || body.fullName || body.full_name || "").trim();
      const userIdInput = body.userId ? String(body.userId).trim() : undefined;
      const referralCode = resolveReferralCodeInput({
        bodyCode: body.referralCode ?? body.referral_code ?? null,
        cookieHeader: request.headers.get("Cookie"),
      });
      const rememberMe = body.rememberMe !== false && body.remember_me !== false;

      if (!email || !email.includes("@")) {
        return jsonResponse(request, { ok: false, error: "Valid email address is required." }, 400);
      }

      const userRow = await upsertUserProfile(query, {
        id: userIdInput,
        email,
        fullName: fullName || undefined,
        sponsorCode: referralCode,
      });

      if (referralCode) {
        await ensureNeonReferralSchema(query).catch(() => {});
        await linkReferralEdgesTx(query, {
          newProfile: userRow,
          referralCode,
          source: "session",
        }).catch(() => {});
      }

      const { token, expiresAt } = await createSessionToken(
        env,
        String(userRow.id),
        String(userRow.email),
        rememberMe
      );
      await recordNeonUserSession(query, {
        userId: String(userRow.id),
        email: String(userRow.email),
        token,
        rememberMe,
        expiresAtMs: expiresAt,
        userAgent: request.headers.get("User-Agent") || "",
      });
      const [latestKyc, accounts] = await Promise.all([
        getLatestKyc(query, String(userRow.id)),
        getAccountsForUser(query, String(userRow.id), String(userRow.email)),
      ]);

      return jsonResponse(
        request,
        {
          ok: true,
          token,
          user: formatUserProfile(userRow, latestKyc),
          accounts,
        },
        200,
        { "Set-Cookie": buildSessionCookieHeader(request, token, expiresAt) }
      );
    }

    // 5. Current authenticated user & unified session snapshot (always direct from Neon)
    if ((rawPath === "/api/auth/me" || rawPath === "/api/session") && method === "GET") {
      const { bearerToken, cookieToken } = extractWorkerSessionTokens(request);
      const hasPresentedCredentials = Boolean(bearerToken || cookieToken);
      const userRow = await resolveAuthUser(request, env, query, undefined, {
        requireValidToken: true,
      });
      if (!userRow) {
        const extraHeaders = cookieToken
          ? { "Set-Cookie": buildClearSessionCookieHeader(request) }
          : undefined;
        return jsonResponse(
          request,
          {
            ok: false,
            authenticated: false,
            ...(hasPresentedCredentials
              ? {
                  code: "SESSION_INVALID",
                  error: "Session is invalid or expired. Please sign in again.",
                }
              : {}),
            user: null,
            accounts: [],
            twoFactor: {
              two_fa_enabled: false,
              twoFactorEnabled: false,
              is2faEnabled: false,
              two_fa_configured: false,
              hasSecret: false,
              two_fa_verified_at: null,
              twoFaVerifiedAt: null,
            },
            serverTime: Date.now(),
          },
          hasPresentedCredentials ? 401 : 200,
          extraHeaders
        );
      }
      const fallbackTwoFa = resolveAuthoritativeTwoFaFields(userRow, null);
      const [latestKyc, accounts, twoFactor] = await Promise.all([
        getLatestKyc(query, String(userRow.id)).catch(() => null),
        getAccountsForUser(query, String(userRow.id), String(userRow.email)),
        readAuthoritativeTwoFaStatus(query, userRow).catch(() => fallbackTwoFa),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      const formattedUser = {
        ...formatUserProfile(userRow, latestKyc, authoritativeSelfBalance),
        two_fa_enabled: twoFactor.two_fa_enabled,
        twoFactorEnabled: twoFactor.twoFactorEnabled,
        is2faEnabled: twoFactor.is2faEnabled,
        two_fa_configured: twoFactor.two_fa_configured,
        has2faSecret: twoFactor.hasSecret,
        two_fa_verified_at: twoFactor.two_fa_verified_at,
        twoFaVerifiedAt: twoFactor.twoFaVerifiedAt,
      };
      return jsonResponse(request, {
        ok: true,
        authenticated: true,
        user: formattedUser,
        accounts,
        twoFactor,
        serverTime: Date.now(),
      });
    }

    // 6. Logout
    if (rawPath === "/api/auth/logout" && method === "POST") {
      const authHeader = request.headers.get("Authorization") || "";
      const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() || null : null;
      const cookies = parseCookies(request.headers.get("Cookie"));
      const cookieToken = cookies["bft_session"] ? String(cookies["bft_session"]).trim() || null : null;
      if (bearerToken) await revokeNeonUserSession(query, bearerToken);
      if (cookieToken) await revokeNeonUserSession(query, cookieToken);
      return jsonResponse(
        request,
        { ok: true, authenticated: false, message: "Logged out successfully." },
        200,
        { "Set-Cookie": buildClearSessionCookieHeader(request) }
      );
    }

    // 7. Profile update
    if (rawPath === "/api/profile/update" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) {
        return jsonResponse(
          request,
          { ok: false, error: "Unauthenticated: please sign in before updating your profile." },
          401
        );
      }

      const fullName = body.fullName ?? body.full_name;
      const avatarUrl = body.avatarUrl ?? body.avatar_url;
      const detailsConfirmed = body.detailsConfirmed ?? body.details_confirmed;
      const dateOfBirth = body.dateOfBirth ?? body.date_of_birth;
      const telegramHandle = body.telegramHandle ?? body.telegram_handle;
      const isProfileLocked = Boolean(
        user.details_confirmed ||
          String(user.kyc_status || "").toLowerCase() === "verified" ||
          String(user.kyc_status || "").toLowerCase() === "pending"
      );

      const rawTz =
        body.timezone !== undefined && isValidIanaTimezone(body.timezone)
          ? String(body.timezone).trim()
          : null;

      // Regular profile updates cannot overwrite kyc_status or locked Step 1 identity fields
      const updatedRows = await query(
        `UPDATE user_profiles
         SET full_name = CASE WHEN $10::boolean THEN full_name ELSE COALESCE($1, full_name) END,
             phone = COALESCE($2, phone),
             country = CASE WHEN $10::boolean THEN country ELSE COALESCE($3, country) END,
             timezone = COALESCE($12, timezone),
             address = CASE WHEN $10::boolean THEN address ELSE COALESCE($4, address) END,
             date_of_birth = CASE WHEN $10::boolean THEN date_of_birth ELSE COALESCE($5, date_of_birth) END,
             telegram_handle = COALESCE($6, telegram_handle),
             avatar_url = CASE WHEN $7::boolean THEN $8 ELSE avatar_url END,
             details_confirmed = COALESCE($9, details_confirmed),
             updated_at = NOW()
         WHERE id = $11
         RETURNING *`,
        [
          fullName !== undefined ? String(fullName).trim() : null,
          body.phone !== undefined ? String(body.phone).trim() : null,
          body.country !== undefined ? String(body.country).trim() : null,
          body.address !== undefined ? String(body.address).trim() : null,
          dateOfBirth !== undefined ? String(dateOfBirth).trim() : null,
          telegramHandle !== undefined ? String(telegramHandle).trim() : null,
          avatarUrl !== undefined,
          avatarUrl !== undefined ? (avatarUrl === null ? "" : String(avatarUrl)) : null,
          detailsConfirmed !== undefined ? Boolean(detailsConfirmed) : null,
          isProfileLocked,
          user.id,
          rawTz,
        ]
      );

      const updated = updatedRows[0] || user;
      const latestKyc = await getLatestKyc(query, String(updated.id));
      return jsonResponse(
        request,
        {
          ok: true,
          user: formatUserProfile(updated, latestKyc),
        },
        200,
        NO_CACHE_HEADERS
      );
    }

    // 7b. Profile timezone update (always editable)
    if (rawPath === "/api/profile/timezone" && (method === "PATCH" || method === "POST")) {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body, { requireValidToken: true });
      if (!user) {
        return jsonResponse(
          request,
          { ok: false, error: "Authentication required to update timezone preference." },
          401,
          NO_CACHE_HEADERS
        );
      }
      const rawTz = String(body.timezone || "").trim();
      if (!isValidIanaTimezone(rawTz)) {
        return jsonResponse(
          request,
          { ok: false, code: "INVALID_TIMEZONE", error: "Please select a valid IANA timezone." },
          400,
          NO_CACHE_HEADERS
        );
      }
      const normalized = normalizeUserTimezone(rawTz);
      const updatedRows = await query(
        `UPDATE user_profiles
         SET timezone = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [normalized, user.id]
      );
      const updated = updatedRows[0] || { ...user, timezone: normalized };
      const latestKyc = await getLatestKyc(query, String(user.id));
      return jsonResponse(
        request,
        {
          ok: true,
          source: "neon",
          syncedAt: new Date().toISOString(),
          timezone: normalizeUserTimezone(updated.timezone),
          user: formatUserProfile(updated, latestKyc),
        },
        200,
        NO_CACHE_HEADERS
      );
    }

    // 8. Profile lock (Step 1 KYC confirmation)
    if (rawPath === "/api/profile/lock" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) {
        return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      }
      const fullName = String(body.fullName || body.full_name || "").trim();
      const address = String(body.address || "").trim();
      const dateOfBirth = String(body.dateOfBirth || body.date_of_birth || "").trim();
      const country = String(body.country || "United States").trim();
      const phone = body.phone !== undefined ? String(body.phone).trim() : null;
      if (!fullName || !address || !dateOfBirth) {
        return jsonResponse(
          request,
          { ok: false, error: "Full Name, Address, and Date of Birth are required." },
          400
        );
      }
      const updatedRows = await query(
        `UPDATE user_profiles
         SET full_name = $1, address = $2, date_of_birth = $3, country = $4,
             phone = COALESCE($5, phone), details_confirmed = TRUE, updated_at = NOW()
         WHERE id = $6
         RETURNING *`,
        [fullName, address, dateOfBirth, country, phone, user.id]
      );
      const updated = updatedRows[0] || user;
      const latestKyc = await getLatestKyc(query, String(updated.id));
      return jsonResponse(request, {
        ok: true,
        user: formatUserProfile(updated, latestKyc),
        kycSubmission: latestKyc,
      });
    }

    // 9. Demo balance update
    if (rawPath === "/api/profile/demo-balance" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) {
        return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      }
      const amount = Number(body.demoBalance ?? body.balance);
      if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) {
        return jsonResponse(request, { ok: false, error: "Invalid demo balance amount." }, 400);
      }
      await ensureDefaultAccounts(query, String(user.id));
      const updatedUserRows = await query(
        "UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
        [amount, user.id]
      );
      await query("UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2", [
        amount,
        user.id,
      ]);
      const [latestKyc, accounts] = await Promise.all([
        getLatestKyc(query, String(user.id)),
        getAccountsForUser(query, String(user.id), String(user.email)),
      ]);
      const demoAccount = accounts.find((a) => a.tier === "demo") || null;
      return jsonResponse(request, {
        ok: true,
        demoBalance: amount,
        updatedBalance: amount,
        account: demoAccount,
        accounts,
        user: formatUserProfile(updatedUserRows[0] || user, latestKyc),
        serverTime: Date.now(),
      });
    }

    // 10. KYC submit (auto-verify atomically), status & authenticated R2 document streaming
    if (rawPath.startsWith("/api/kyc/document/") && method === "GET") {
      if (!env.KYC_BUCKET) {
        return jsonResponse(request, { ok: false, error: "Document storage bucket not configured." }, 404);
      }
      const docKeyRaw = decodeURIComponent(rawPath.slice("/api/kyc/document/".length));
      if (!docKeyRaw || docKeyRaw.includes("..") || !/^kyc\/[A-Za-z0-9_-]+\/[A-Za-z0-9._-]+$/.test(docKeyRaw)) {
        return jsonResponse(request, { ok: false, error: "Invalid document key." }, 400);
      }
      const user = await resolveAuthUser(request, env, query);
      if (!user) {
        return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      }
      const ownerPrefix = String(user.id || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
      const isAdminCaller = await isWorkerAdmin(user, request, env);
      const keyOwner = docKeyRaw.split("/")[1] || "";
      if (!isAdminCaller && keyOwner !== ownerPrefix) {
        return jsonResponse(request, { ok: false, error: "Forbidden." }, 403);
      }
      const obj = await env.KYC_BUCKET.get(docKeyRaw);
      if (!obj) {
        return jsonResponse(request, { ok: false, error: "Document not found." }, 404);
      }
      const rawContentType = String(obj.httpMetadata?.contentType || "application/octet-stream").toLowerCase();
      const safeContentType =
        rawContentType === "image/jpeg" ||
        rawContentType === "image/png" ||
        rawContentType === "image/webp" ||
        rawContentType === "application/pdf"
          ? rawContentType
          : "application/octet-stream";
      const bytes = await obj.arrayBuffer();
      return new Response(bytes, {
        status: 200,
        headers: {
          "Content-Type": safeContentType,
          "X-Content-Type-Options": "nosniff",
          ...NO_CACHE_HEADERS,
        },
      });
    }

    if ((rawPath === "/api/kyc/submit" || rawPath === "/api/kyc/auto-verify") && method === "POST") {
      const contentLength = Number(request.headers.get("content-length") || 0);
      if (Number.isFinite(contentLength) && contentLength > 6_000_000) {
        return jsonResponse(
          request,
          {
            ok: false,
            code: "PAYLOAD_TOO_LARGE",
            error: "Uploaded verification files are too large. Please upload images under 2 MB each.",
          },
          413
        );
      }

      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) {
        return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      }

      const validation = validateAndSanitizeKycSubmissionInput(body, user);
      if (!validation.ok) {
        return jsonResponse(
          request,
          {
            ok: false,
            code: validation.status === 413 ? "PAYLOAD_TOO_LARGE" : "VALIDATION_ERROR",
            error: validation.error,
          },
          validation.status
        );
      }

      const clean = validation.data;
      const safeUserKey =
        String(user.id || "user").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "user";
      const uploadTs = Date.now();

      const persistSlot = async (
        urlValue: string,
        slot: "front" | "back" | "selfie"
      ): Promise<{ url: string; provider: "r2" | "neon_inline" | "metadata_ref" }> => {
        if (!urlValue) return { url: "", provider: "metadata_ref" };
        if (env.KYC_BUCKET && urlValue.toLowerCase().startsWith("data:")) {
          const match = urlValue.match(
            /^data:(image\/(?:jpeg|jpg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/=\s]+)$/i
          );
          if (match) {
            try {
              const mime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
              const ext =
                mime === "application/pdf"
                  ? "pdf"
                  : mime === "image/png"
                  ? "png"
                  : mime === "image/webp"
                  ? "webp"
                  : "jpg";
              const binStr = atob(match[2].replace(/\s+/g, ""));
              const bytes = new Uint8Array(binStr.length);
              for (let i = 0; i < binStr.length; i++) {
                bytes[i] = binStr.charCodeAt(i);
              }
              const objectKey = `kyc/${safeUserKey}/${slot}_${uploadTs}.${ext}`;
              await env.KYC_BUCKET.put(objectKey, bytes, { httpMetadata: { contentType: mime } });
              return { url: `/api/kyc/document/${objectKey}`, provider: "r2" };
            } catch (r2Err: any) {
              console.warn(
                "[Worker KYC R2 upload fallback]:",
                redactDatabaseSecrets(String(r2Err?.message || r2Err || ""))
              );
            }
          }
        }
        return {
          url: urlValue,
          provider: urlValue.toLowerCase().startsWith("data:") ? "neon_inline" : "metadata_ref",
        };
      };

      const [frontStored, backStored, selfieStored] = await Promise.all([
        persistSlot(clean.frontDocumentUrl, "front"),
        persistSlot(clean.backDocumentUrl, "back"),
        persistSlot(clean.selfieUrl, "selfie"),
      ]);

      const storageProvider = [frontStored, backStored, selfieStored].some((s) => s.provider === "r2")
        ? "r2"
        : [frontStored, backStored, selfieStored].some((s) => s.provider === "neon_inline")
        ? "neon_inline"
        : "metadata_ref";

      const kycStatus: "verified" = "verified";
      const kycAutoVerified = true;
      const kycId = `KYC-${uploadTs.toString(36).toUpperCase()}-${randomHex(3).toUpperCase()}`;
      const nowIso = new Date(uploadTs).toISOString();

      const executeAtomicKycWrite = async (
        runQ: <R = Record<string, any>>(text: string, params?: any[]) => Promise<R[]>
      ) => {
        const kycRows = await runQ(
          `INSERT INTO kyc_verifications (
            id, user_id, full_name, date_of_birth, document_type, document_number,
            document_front_url, document_back_url, selfie_url,
            front_file_name, back_file_name, selfie_file_name,
            status, rejection_reason, submitted_at, reviewed_at, auto_verified, storage_provider
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NULL, NOW(), NOW(), TRUE, $14)
          RETURNING *`,
          [
            kycId,
            user.id,
            clean.fullName,
            clean.dateOfBirth,
            clean.docType,
            clean.documentNumber,
            frontStored.url || null,
            backStored.url || null,
            selfieStored.url || null,
            clean.frontFileName || null,
            clean.backFileName || null,
            clean.selfieFileName || null,
            kycStatus,
            storageProvider,
          ]
        );

        const updatedRows = await runQ(
          `UPDATE user_profiles
           SET kyc_status = 'verified',
               kyc_auto_verified = TRUE,
               kyc_document_type = $1,
               kyc_document_number = $2,
               kyc_front_url = $3,
               kyc_back_url = $4,
               kyc_selfie_url = $5,
               kyc_storage_provider = $6,
               kyc_submitted_at = NOW(),
               kyc_verified_at = NOW(),
               kyc_reviewed_at = NOW(),
               kyc_rejection_reason = NULL,
               details_confirmed = TRUE,
               full_name = COALESCE(NULLIF(full_name, ''), NULLIF($7::text, ''), full_name),
               address = COALESCE(NULLIF(address, ''), NULLIF($8::text, ''), address),
               date_of_birth = COALESCE(NULLIF(date_of_birth, ''), NULLIF($9::text, ''), date_of_birth),
               country = COALESCE(NULLIF(country, ''), NULLIF($10::text, ''), country),
               updated_at = NOW()
           WHERE id = $11
           RETURNING *`,
          [
            clean.docType,
            clean.documentNumber,
            frontStored.url || null,
            backStored.url || null,
            selfieStored.url || null,
            storageProvider,
            clean.fullName,
            clean.address,
            clean.dateOfBirth || "",
            clean.country,
            user.id,
          ]
        );

        return {
          insertedKyc: kycRows[0] || null,
          updatedUserRow: updatedRows[0] || null,
        };
      };

      let txResult: { insertedKyc: Record<string, any> | null; updatedUserRow: Record<string, any> | null };
      try {
        txResult = await createWorkerTransactionRunner(dbUrl)(executeAtomicKycWrite);
      } catch (txErr: any) {
        console.warn(
          "[Worker POST /api/kyc/submit] Transaction pool fallback to HTTP query:",
          redactDatabaseSecrets(String(txErr?.message || txErr || ""))
        );
        txResult = await executeAtomicKycWrite(query);
      }

      const updatedUserRow = txResult.updatedUserRow || {
        ...user,
        kyc_status: kycStatus,
        kyc_auto_verified: kycAutoVerified,
        kyc_document_type: clean.docType,
        kyc_document_number: clean.documentNumber,
        kyc_front_url: frontStored.url || null,
        kyc_back_url: backStored.url || null,
        kyc_selfie_url: selfieStored.url || null,
        kyc_storage_provider: storageProvider,
        kyc_submitted_at: nowIso,
        kyc_verified_at: nowIso,
        kyc_rejection_reason: null,
        details_confirmed: true,
      };
      const latestKyc =
        txResult.insertedKyc ||
        (await getLatestKyc(query, String(user.id)).catch(() => null)) || {
          id: kycId,
          user_id: user.id,
          full_name: clean.fullName,
          date_of_birth: clean.dateOfBirth,
          document_type: clean.docType,
          document_number: clean.documentNumber,
          document_front_url: frontStored.url,
          document_back_url: backStored.url,
          selfie_url: selfieStored.url,
          front_file_name: clean.frontFileName,
          back_file_name: clean.backFileName,
          selfie_file_name: clean.selfieFileName,
          status: kycStatus,
          auto_verified: kycAutoVerified,
          storage_provider: storageProvider,
          submitted_at: nowIso,
          reviewed_at: nowIso,
        };

      return jsonResponse(request, {
        ok: true,
        kycStatus,
        kycAutoVerified,
        user: formatUserProfile(updatedUserRow, latestKyc),
        kycSubmission: latestKyc,
        message:
          "Identity verification completed automatically. Your account is now Verified and withdrawals are unlocked.",
      });
    }

    if (rawPath === "/api/kyc/status" && method === "GET") {
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const latestKyc = await getLatestKyc(query, String(user.id)).catch(() => null);
      const normalizedStatus = normalizeKycStatus(user.kyc_status) ?? "unverified";
      return jsonResponse(request, {
        ok: true,
        kycStatus: normalizedStatus,
        kycAutoVerified: Boolean(user.kyc_auto_verified ?? latestKyc?.auto_verified ?? false),
        user: formatUserProfile(user, latestKyc),
        kycSubmission: latestKyc,
      });
    }

    // 11. Account & Accounts (Direct Neon PostgreSQL read, zero edge/browser cache)
    if (rawPath === "/api/account" && method === "GET") {
      const user = await resolveAuthUser(request, env, query, undefined, {
        requireValidToken: true,
      });
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const [latestKyc, accounts, twoFactor] = await Promise.all([
        getLatestKyc(query, String(user.id)),
        getAccountsForUser(query, String(user.id), String(user.email)),
        readAuthoritativeTwoFaStatus(query, user),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      const formattedUser = {
        ...formatUserProfile(user, latestKyc, authoritativeSelfBalance),
        two_fa_enabled: twoFactor.two_fa_enabled,
        twoFactorEnabled: twoFactor.twoFactorEnabled,
        is2faEnabled: twoFactor.is2faEnabled,
        two_fa_configured: twoFactor.two_fa_configured,
        has2faSecret: twoFactor.hasSecret,
        two_fa_verified_at: twoFactor.two_fa_verified_at,
        twoFaVerifiedAt: twoFactor.twoFaVerifiedAt,
      };
      return jsonResponse(request, {
        ok: true,
        authenticated: true,
        user: formattedUser,
        accounts,
        twoFactor,
        syncedAt: new Date().toISOString(),
        source: "neon",
        serverTime: Date.now(),
      });
    }

    if (rawPath === "/api/accounts" && method === "GET") {
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const [latestKyc, accounts] = await Promise.all([
        getLatestKyc(query, String(user.id)),
        getAccountsForUser(query, String(user.id), String(user.email)),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      return jsonResponse(request, {
        ok: true,
        accounts,
        user: formatUserProfile(user, latestKyc, authoritativeSelfBalance),
        syncedAt: new Date().toISOString(),
        source: "neon",
        serverTime: Date.now(),
      });
    }

    if (rawPath === "/api/accounts/deposit-personal" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const result = await recordDepositAtomic(runTx, {
        userProfile: user,
        body: {
          ...body,
          accountType: "self_capital",
          currency: body.currency || "USDT",
          network: body.network || "TRC-20",
          status: "completed",
        },
        allowCompleted: true,
        minAmount: 10,
      });
      const accounts = await getAccountsForUser(query, String(user.id), String(user.email));
      const selfAccount = accounts.find((a) => a.tier === "personal") || null;
      return jsonResponse(request, {
        ok: true,
        deposit: result.deposit,
        walletTransaction: result.walletTransaction,
        account: selfAccount,
        accounts,
        creditedAmountUsdt: Number(result.deposit.amount),
        updatedBalance: result.updatedBalance ?? selfAccount?.currentBalance ?? null,
        serverTime: Date.now(),
      });
    }

    if ((rawPath === "/api/accounts/purchase-from-balance" || rawPath === "/api/funded/buy") && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);

      const result = await purchaseLiveFundedFromSelfCapitalAtomic(runTx, {
        userProfile: user,
        body,
      });

      const [freshRows, latestKyc, accounts] = await Promise.all([
        query("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1", [user.id]),
        getLatestKyc(query, String(user.id)),
        getAccountsForUser(query, String(user.id), String(user.email)),
      ]);
      const freshUser = freshRows[0] || user;
      const createdAccount =
        accounts.find((a) => String(a.id) === String(result.fundedAccountId)) ||
        result.fundedMirror ||
        null;

      return jsonResponse(request, {
        ok: true,
        account: createdAccount,
        accounts,
        tradingAccount: result.tradingAccount,
        walletTransaction: result.walletTransaction,
        basePrice: result.basePrice,
        dailyAddonFee: result.dailyAddonFee,
        finalPrice: result.finalPrice,
        dailyWithdrawalAddon: result.dailyWithdrawalAddon,
        daily_withdrawal_addon: result.daily_withdrawal_addon,
        payoutCycle: result.payoutCycle,
        payout_cycle: result.payout_cycle,
        deductedAmount: result.deductedAmount,
        previousSelfBalance: result.previousSelfBalance,
        remainingSelfBalance: result.remainingSelfBalance,
        updatedBalance: result.remainingSelfBalance,
        affiliateCommission: result.affiliateCommission,
        affiliateCommissions: result.affiliateCommissions,
        user: formatUserProfile(freshUser, latestKyc, result.remainingSelfBalance),
        serverTime: Date.now(),
      });
    }

    const accountGetMatch = rawPath.match(/^\/api\/accounts\/([^/]+)$/);
    if (accountGetMatch && method === "GET") {
      const targetId = decodeURIComponent(accountGetMatch[1]).trim();
      if (!isValidAccountLookupId(targetId)) {
        return jsonResponse(
          request,
          { ok: false, code: "INVALID_ACCOUNT_ID", error: "Invalid account ID format." },
          400
        );
      }
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const accounts = await getAccountsForUser(query, String(user.id), String(user.email));
      const matched = accounts.find(
        (a) =>
          String(a.id || "").trim() === targetId ||
          (a.supabaseAccountId && String(a.supabaseAccountId).trim() === targetId) ||
          (a.loginId && String(a.loginId).trim() === targetId)
      );
      if (!matched) {
        return jsonResponse(request, { ok: false, error: "Account not found." }, 404);
      }
      return jsonResponse(request, {
        ok: true,
        account: matched,
        syncedAt: new Date().toISOString(),
        source: "neon",
        serverTime: Date.now(),
      });
    }

    if (rawPath.startsWith("/api/accounts/") && method === "PUT") {
      const accountId = decodeURIComponent(rawPath.slice("/api/accounts/".length)).trim();
      if (!isValidAccountLookupId(accountId)) {
        return jsonResponse(
          request,
          { ok: false, code: "INVALID_ACCOUNT_ID", error: "Invalid account ID format." },
          400
        );
      }
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      await ensureDefaultAccounts(query, String(user.id));

      const balance =
        body.currentBalance !== undefined
          ? Number(body.currentBalance)
          : body.balance !== undefined
          ? Number(body.balance)
          : null;
      const equity = body.equity !== undefined ? Number(body.equity) : balance;
      const status = body.status ? String(body.status).toLowerCase() : null;
      const breachReason = body.breachReason ? String(body.breachReason) : null;
      const accType = resolveWorkerAccountType(accountId, body.accountType || body.tier);

      let resolvedId = accountId;
      if (accType === "demo") {
        const dRows = await query(
          "SELECT id FROM demo_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1",
          [user.id, accountId]
        );
        if (dRows[0]) {
          resolvedId = String(dRows[0].id);
          if (balance !== null && Number.isFinite(balance)) {
            await query(
              "UPDATE demo_accounts SET balance = $1, status = COALESCE($2, status), updated_at = NOW() WHERE id = $3 AND user_id = $4",
              [balance, status, resolvedId, user.id]
            );
            await query(
              "UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2",
              [balance, user.id]
            );
            await query(
              `UPDATE trading_accounts
               SET balance = $1,
                   status = COALESCE($2, status),
                   updated_at = NOW()
               WHERE (legacy_account_id = $3 OR id::text = $3)
                 AND account_type = 'demo'
                 AND (legacy_user_id = $4 OR user_id IN (SELECT id FROM users WHERE LOWER(email) = LOWER($5)))`,
              [balance, status, resolvedId, String(user.id), String(user.email || "")]
            ).catch(() => {});
          }
        }
      } else if (accType === "self_funded") {
        const sRows = await query(
          "SELECT id FROM self_funded_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1",
          [user.id, accountId]
        );
        if (sRows[0]) {
          resolvedId = String(sRows[0].id);
          await query(
            `UPDATE self_funded_accounts
             SET balance = COALESCE($1, balance),
                 equity = COALESCE($2, equity),
                 status = COALESCE($3, status),
                 breach_reason = COALESCE($4, breach_reason),
                 updated_at = NOW()
             WHERE id = $5 AND user_id = $6`,
            [balance, equity, status, breachReason, resolvedId, user.id]
          );
          if (balance !== null && Number.isFinite(balance)) {
            await query(
              "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
              [balance, user.id]
            );
          }
          await query(
            `UPDATE trading_accounts
             SET balance = COALESCE($1, balance),
                 status = COALESCE($2, status),
                 updated_at = NOW()
             WHERE (legacy_account_id = $3 OR id::text = $3)
               AND account_type = 'self_capital'
               AND (legacy_user_id = $4 OR user_id IN (SELECT id FROM users WHERE LOWER(email) = LOWER($5)))`,
            [balance !== null && Number.isFinite(balance) ? balance : null, status, resolvedId, String(user.id), String(user.email || "")]
          ).catch(() => {});
        }
      } else {
        const isBreached = status === "breached" || status === "hard-breached";
        const normalizedFundedStatus = isBreached ? "breached" : status;
        await query(
          `UPDATE funded_accounts
           SET balance = COALESCE($1, balance),
               equity = COALESCE($2, equity),
               status = COALESCE($3, status),
               breach_reason = COALESCE($4, breach_reason),
               breached_at = CASE WHEN $5 THEN COALESCE(breached_at, NOW()) ELSE breached_at END,
               trades_count = COALESCE($6, trades_count),
               win_rate = COALESCE($7, win_rate),
               starting_day_equity = COALESCE($8, starting_day_equity),
               updated_at = NOW()
           WHERE (id = $9 OR trading_account_uuid::text = $9) AND user_id = $10`,
          [
            balance,
            equity,
            normalizedFundedStatus,
            breachReason,
            isBreached,
            body.tradesCount !== undefined ? Number(body.tradesCount) : null,
            body.winRate !== undefined ? Number(body.winRate) : null,
            body.startingDayEquity !== undefined ? Number(body.startingDayEquity) : null,
            accountId,
            user.id,
          ]
        );
        if (balance !== null && Number.isFinite(balance)) {
          await query(
            "UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2",
            [balance, user.id]
          );
        }
        await query(
          `UPDATE trading_accounts
           SET balance = COALESCE($1, balance),
               status = COALESCE($2, status),
               updated_at = NOW()
           WHERE (legacy_account_id = $3 OR id::text = $3)
             AND account_type = 'live_funded'
             AND (legacy_user_id = $4 OR user_id IN (SELECT id FROM users WHERE LOWER(email) = LOWER($5)))`,
          [
            balance !== null && Number.isFinite(balance) ? balance : null,
            normalizedFundedStatus,
            accountId,
            String(user.id),
            String(user.email || ""),
          ]
        ).catch(() => {});
      }
      const accounts = await getAccountsForUser(query, String(user.id), String(user.email));
      const updated = accounts.find((a) => a.id === resolvedId || a.id === accountId) || null;
      return jsonResponse(request, {
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        account: updated,
        accounts,
        updatedBalance: updated?.currentBalance ?? balance,
        serverTime: Date.now(),
      });
    }

    // 12. Trades (Canonical `trades` + `trade_history` + strict `live_funded` rules + drawdown)
    if (rawPath === "/api/trades" && method === "GET") {
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated.", trades: [] }, 401);
      await settleExpiredTradesForUserAtomic(query, runTx, user).catch(() => null);
      const urlObj = new URL(request.url);
      const accountId = urlObj.searchParams.get("accountId")?.trim() || undefined;
      const trades = await listUserTradesFromNeon(query, user, accountId);
      return jsonResponse(request, {
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        trades,
        serverTime: Date.now(),
      });
    }

    if (rawPath === "/api/trades" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);

      const accountId = String(body.accountId || body.account_id || "").trim();
      const asset = String(body.asset || body.symbol || "EUR/USD");
      const direction = normalizeTradeDirection(body.direction);
      const investment = Number(body.investment ?? body.amount ?? 0);
      if (!accountId || !investment) {
        return jsonResponse(request, { ok: false, error: "Missing required trade parameters." }, 400);
      }

      const watcherEnv = {
        WATCHER_MODE: env.WATCHER_MODE,
        WATCHER_KILL_SWITCH: env.WATCHER_KILL_SWITCH,
      };
      const reqClientIp = extractNormalizedClientIp({
        cfConnectingIp: request.headers.get("CF-Connecting-IP"),
        xForwardedFor: request.headers.get("X-Forwarded-For"),
        xRealIp: request.headers.get("X-Real-IP"),
      });
      const reqFingerprint = String(request.headers.get("User-Agent") || "").slice(0, 120) || null;
      const durationSec = Number(body.durationSeconds ?? body.duration_seconds ?? 30);

      // Server-side idempotent terminal/account enforcement check (neutral error, zero watcher leakage)
      const terminalEnf = await checkActiveWatcherEnforcement(query, {
        userId: String(user.id),
        userEmail: String(user.email),
        accountId,
        requiredScope: "terminal",
        env: watcherEnv,
      });
      if (terminalEnf.blocked) {
        return jsonResponse(
          request,
          { ok: false, code: "ACCOUNT_RESTRICTED", error: NEUTRAL_USER_RESTRICTION_MESSAGE },
          403
        );
      }

      const openServerNowMs = Date.now();
      const requestedStrike = Number(body.strikePrice ?? body.entryPrice ?? body.strike_price ?? 0);
      const executionPrice = resolveAuthoritativeTradeEntryPrice(
        asset,
        requestedStrike,
        openServerNowMs
      );

      const parsedMartingaleMult = Number(env.FUNDED_MARTINGALE_MULTIPLIER);
      const martingaleMultiplierThreshold =
        Number.isFinite(parsedMartingaleMult) && parsedMartingaleMult > 1
          ? parsedMartingaleMult
          : undefined;

      let result: Awaited<ReturnType<typeof openTradeAtomic>>;
      try {
        result = await openTradeAtomic(runTx, {
          userProfile: user,
          tradeId: body.id ? String(body.id) : null,
          accountId,
          accountTier: body.accountTier || body.accountType || body.account_type || null,
          asset,
          direction,
          strikePrice: executionPrice,
          investment,
          payoutPercentage: Number(body.payoutPercentage ?? body.payout_percentage ?? 92),
          durationSeconds: durationSec,
          expiryMode: body.expiryMode ?? body.expiry_mode ?? null,
          expiresAt: body.expiresAt ?? body.expires_at ?? body.endTime ?? null,
          isPending: Boolean(body.isPending),
          martingaleMultiplierThreshold,
          nowMs: openServerNowMs,
        });
      } catch (openErr: any) {
        if (
          openErr instanceof LedgerBusinessError &&
          /BREACH|MARTINGALE|HEDG|SUB_30|DURATION|SAME_ASSET|RISK_LIMIT|MAX_LOSS/i.test(openErr.code)
        ) {
          await monitorTradeExecutionSafe(query, {
            userId: String(user.id),
            userEmail: String(user.email),
            accountId,
            accountType: String(body.accountTier || body.accountType || body.account_type || "live_funded"),
            tradeId: String(body.id || `breach_${Date.now()}`),
            asset,
            direction,
            stake: investment,
            durationSeconds: durationSec,
            clientIp: reqClientIp,
            fingerprint: reqFingerprint,
            breachCodeFromLedger: openErr.code,
            env: watcherEnv,
          });
        }
        throw openErr;
      }

      const accounts = await getAccountsForUser(query, String(user.id), String(user.email));
      const matchedAccount = accounts.find((a) => a.id === result.resolvedAccountId) || null;
      await monitorTradeExecutionSafe(query, {
        userId: String(user.id),
        userEmail: String(user.email),
        accountId: result.resolvedAccountId || accountId,
        accountType: String(
          matchedAccount?.accountType ||
            matchedAccount?.tier ||
            body.accountTier ||
            body.accountType ||
            "demo"
        ),
        tradeId: String((result.trade as any)?.id || body.id || ""),
        asset,
        direction,
        stake: investment,
        durationSeconds: durationSec,
        clientIp: reqClientIp,
        fingerprint: reqFingerprint,
        env: watcherEnv,
      });

      return jsonResponse(
        request,
        {
          ok: true,
          source: "neon",
          syncedAt: new Date().toISOString(),
          trade: result.trade,
          alreadyRecorded: result.alreadyRecorded,
          drawdown: result.drawdown,
          account: matchedAccount,
          accounts,
          accountBalance: result.accountBalance ?? matchedAccount?.currentBalance ?? null,
          updatedBalance: result.accountBalance ?? matchedAccount?.currentBalance ?? null,
          serverTime: Date.now(),
        },
        201
      );
    }

    if (rawPath === "/api/trades/settle" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);

      const tradeId = String(body.tradeId || body.id || "").trim();
      if (!tradeId) {
        return jsonResponse(request, { ok: false, error: "Trade ID is required." }, 400);
      }

      const idempotencyKey = String(
        body.idempotencyKey || body.idempotency_key || request.headers.get("Idempotency-Key") || `settle:${tradeId}`
      ).trim();

      const result = await settleTradeAtomic(runTx, {
        userProfile: user,
        tradeId,
        closePrice: Number(body.closePrice ?? body.close_price ?? 0),
        statusOverride: body.status ? String(body.status) : undefined,
        applyHouseEdge: true,
        enforceExpiry: true,
        useSharedFeedAnchor: true,
        idempotencyKey,
      });

      const accounts = await getAccountsForUser(query, String(user.id), String(user.email));
      const settledTradeObj = result.trade as Record<string, any> | undefined;
      const resolvedId = result.resolvedAccountId || settledTradeObj?.accountId || settledTradeObj?.account_id;
      const matchedAccount = accounts.find((a) => a.id === resolvedId) || null;
      if (result.breached) {
        const settleClientIp = extractNormalizedClientIp({
          cfConnectingIp: request.headers.get("CF-Connecting-IP"),
          xForwardedFor: request.headers.get("X-Forwarded-For"),
          xRealIp: request.headers.get("X-Real-IP"),
        });
        await monitorTradeExecutionSafe(query, {
          userId: String(user.id),
          userEmail: String(user.email),
          accountId: String(resolvedId || ""),
          accountType: String(matchedAccount?.accountCategory || matchedAccount?.tier || "live_funded"),
          tradeId,
          asset: String(settledTradeObj?.asset || settledTradeObj?.symbol || "UNKNOWN"),
          direction: String(settledTradeObj?.direction || "CALL"),
          stake: Number(settledTradeObj?.investment ?? settledTradeObj?.stake ?? 0),
          durationSeconds: Number(settledTradeObj?.durationSeconds ?? settledTradeObj?.duration_seconds ?? 30),
          clientIp: settleClientIp,
          fingerprint: String(request.headers.get("User-Agent") || "").slice(0, 120) || null,
          breachCodeFromLedger: String(result.breachCode || "MAX_LOSS_LIMIT_12"),
          env: {
            WATCHER_MODE: env.WATCHER_MODE,
            WATCHER_KILL_SWITCH: env.WATCHER_KILL_SWITCH,
          },
        });
      }
      return jsonResponse(request, {
        ...result,
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        affiliateCommission: result.affiliateCommissions?.[0] || null,
        account: matchedAccount,
        accounts,
        accountBalance: result.accountBalance ?? matchedAccount?.currentBalance ?? null,
        updatedBalance: result.accountBalance ?? matchedAccount?.currentBalance ?? null,
        serverTime: Date.now(),
      });
    }

    // 13. Deposits, Withdrawals, Transactions, Affiliate
    if (
      (rawPath === "/api/deposit/history" ||
        rawPath === "/api/deposits/history" ||
        rawPath === "/api/deposits/nowpayments/history") &&
      method === "GET"
    ) {
      const user = await resolveAuthUser(request, env, query, undefined, { requireValidToken: true });
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated.", deposits: [] }, 401);
      const shouldSync = url.searchParams.get("sync") !== "0";
      let syncSummary = { syncedCount: 0, updatedCount: 0, creditedCount: 0 };
      if (shouldSync) {
        const npApiKey = await resolveServerSecret(env, "NOWPAYMENTS_API_KEY");
        if (npApiKey) {
          syncSummary = await syncPendingNowPaymentsDepositsForUser(query, runTx, user, npApiKey).catch(() => syncSummary);
        }
      }
      const isNowPaymentsRoute = rawPath === "/api/deposits/nowpayments/history";
      const providerQuery = String(url.searchParams.get("provider") || "").trim().toLowerCase();
      const deposits = await listUserDepositsFromNeon(
        query,
        user,
        isNowPaymentsRoute || providerQuery === "nowpayments"
          ? { provider: "nowpayments" }
          : undefined
      );
      return jsonResponse(request, {
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        sync: syncSummary,
        deposits,
        serverTime: Date.now(),
      });
    }

    if (rawPath === "/api/deposits/sync" && method === "GET") {
      const user = await resolveAuthUser(request, env, query, undefined, { requireValidToken: true });
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated.", deposits: [] }, 401);
      const npApiKey = await resolveServerSecret(env, "NOWPAYMENTS_API_KEY");
      const syncResult = await syncPendingNowPaymentsDepositsForUser(query, runTx, user, npApiKey || null).catch(
        (err: any) => ({
          syncedCount: 0,
          updatedCount: 0,
          creditedCount: 0,
          errors: [err?.message || "sync_failed"],
        })
      );
      const [deposits, accounts] = await Promise.all([
        listUserDepositsFromNeon(query, user),
        getAccountsForUser(query, String(user.id), String(user.email)),
      ]);
      return jsonResponse(request, {
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        sync: syncResult,
        deposits,
        accounts,
        serverTime: Date.now(),
      });
    }

    if (rawPath === "/api/deposit/submit" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const isAdminCaller = await isWorkerAdmin(user, request, env);
      const result = await recordDepositAtomic(runTx, {
        userProfile: user,
        body,
        allowCompleted: isAdminCaller,
        minAmount: 1,
      });
      const accounts = await getAccountsForUser(query, String(user.id), String(user.email));
      return jsonResponse(
        request,
        {
          ok: true,
          deposit: result.deposit,
          walletTransaction: result.walletTransaction,
          accounts,
          updatedBalance: result.updatedBalance,
          serverTime: Date.now(),
        },
        201
      );
    }

    if (rawPath === "/api/withdrawals" && method === "GET") {
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const rows = await query(
        "SELECT * FROM withdrawals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
        [user.id]
      );
      const withdrawals = rows.map((r) => {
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
      return jsonResponse(request, { ok: true, withdrawals, serverTime: Date.now() });
    }

    if (rawPath === "/api/withdrawals" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);

      const watcherEnv = {
        WATCHER_MODE: env.WATCHER_MODE,
        WATCHER_KILL_SWITCH: env.WATCHER_KILL_SWITCH,
      };
      const reqClientIp = extractNormalizedClientIp({
        cfConnectingIp: request.headers.get("CF-Connecting-IP"),
        xForwardedFor: request.headers.get("X-Forwarded-For"),
        xRealIp: request.headers.get("X-Real-IP"),
      });
      const reqFingerprint = String(request.headers.get("User-Agent") || "").slice(0, 120) || null;
      const reqAccountId = String(body.accountId || "").trim();

      // Server-side idempotent payout/account enforcement check (neutral error, zero watcher leakage)
      const payoutEnf = await checkActiveWatcherEnforcement(query, {
        userId: String(user.id),
        userEmail: String(user.email),
        accountId: reqAccountId || null,
        requiredScope: "payout",
        env: watcherEnv,
      });
      if (payoutEnf.blocked) {
        return jsonResponse(
          request,
          { ok: false, code: "ACCOUNT_RESTRICTED", error: NEUTRAL_USER_RESTRICTION_MESSAGE },
          403
        );
      }

      const wdResult = await createWithdrawalAtomic(runTx, {
        userProfile: user,
        accountId: reqAccountId,
        accountTypeHint: body.accountTier || body.accountType,
        amount: Number(body.amount ?? 0),
        walletAddress: String(body.walletAddress || body.purseAddress || "").trim(),
        twoFactorCode: body.twoFactorCode ? String(body.twoFactorCode).trim() : null,
        idempotencyKey:
          body.idempotencyKey
            ? String(body.idempotencyKey).trim()
            : request.headers.get("x-idempotency-key")?.trim() || null,
      });

      await recordActivityEventSafe(query, {
        userId: String(user.id),
        userEmail: String(user.email),
        eventType: "withdrawal_requested",
        clientIp: reqClientIp,
        fingerprint: reqFingerprint,
        summary: `Withdrawal requested ($${Number(body.amount || 0).toFixed(2)})`,
        metadata: {
          amount: Number(body.amount || 0),
          companySplitAmount: wdResult.companySplitAmount || 0,
          accountId: wdResult.resolvedAccountId || reqAccountId || null,
        },
        env: watcherEnv,
      });

      const accounts = await getAccountsForUser(query, String(user.id), String(user.email));
      const matchedAccount = accounts.find((a) => a.id === wdResult.resolvedAccountId) || null;
      return jsonResponse(
        request,
        {
          ok: true,
          idempotentReplay: Boolean((wdResult as any).idempotentReplay),
          withdrawal: wdResult.withdrawal,
          walletTransaction: wdResult.walletTransaction,
          account: matchedAccount,
          accounts,
          updatedBalance: wdResult.updatedBalance ?? matchedAccount?.currentBalance ?? null,
          traderPayoutAmount: wdResult.traderPayoutAmount,
          companySplitAmount: wdResult.companySplitAmount,
          totalAccountDeducted: wdResult.totalAccountDeducted,
          affiliateCommission: wdResult.affiliateCommissions?.[0] || null,
          affiliateCommissions: wdResult.affiliateCommissions,
          serverTime: Date.now(),
        },
        201
      );
    }

    if (rawPath === "/api/withdrawals/cancel" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const wdId = String(body.withdrawalId || "").trim();
      if (!wdId) return jsonResponse(request, { ok: false, error: "Withdrawal ID is required." }, 400);
      const cancelResult = await cancelWithdrawalAtomic(runTx, {
        userId: String(user.id),
        withdrawalId: wdId,
      });
      const accounts = await getAccountsForUser(query, String(user.id), String(user.email));
      const matchedAccount =
        accounts.find((a) => a.id === cancelResult.withdrawal?.account_id) || null;
      return jsonResponse(request, {
        ok: true,
        withdrawal: cancelResult.withdrawal,
        refundedAmount: cancelResult.refundedAmount,
        refundedCompanySplit: cancelResult.refundedCompanySplit,
        totalRefunded: cancelResult.totalRefunded,
        account: matchedAccount,
        accounts,
        updatedBalance: cancelResult.updatedBalance ?? matchedAccount?.currentBalance ?? null,
        serverTime: Date.now(),
      });
    }

    if (rawPath === "/api/transactions" && method === "GET") {
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated.", transactions: [] }, 401);
      const filterType = url.searchParams.get("type") || undefined;
      const transactions = await listUnifiedPaymentHistoryFromNeon(query, user, filterType);
      return jsonResponse(request, { ok: true, transactions, serverTime: Date.now() });
    }

    if ((rawPath === "/api/purchases" || rawPath === "/api/orders") && method === "GET") {
      try {
        const user = await resolveAuthUser(request, env, query);
        if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
        const purchases = await listUserPurchasesFromNeon(query, user);
        return jsonResponse(request, {
          ok: true,
          purchases,
          source: "neon",
          syncedAt: new Date().toISOString(),
          serverTime: Date.now(),
        });
      } catch (err: any) {
        console.error("[Worker GET /api/purchases] Error:", redactDatabaseSecrets(String(err?.message || err || "")));
        return jsonResponse(request, {
          ok: true,
          purchases: [],
          source: "neon",
          syncedAt: new Date().toISOString(),
          serverTime: Date.now(),
        });
      }
    }

    // 13b. NOWPayments Invoice Creation, Status Reconciliation & HMAC-SHA512 IPN Webhook
    if (
      (rawPath === "/api/deposits/nowpayments" ||
        rawPath === "/api/nowpayments/create-payment" ||
        rawPath === "/api/nowpayments/payment" ||
        rawPath === "/api/nowpayments/create" ||
        rawPath === "/api/payment") &&
      method === "POST"
    ) {
      try {
        const body = await readJsonBody(request);
        const user = await resolveAuthUser(request, env, query, body, { requireValidToken: true });
        if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
        const amountUsd = Number(body.amount ?? body.price_amount ?? body.amountUsd);
        const payCurrency = String(
          body.pay_currency || body.payCurrency || body.currency || "usdttrc20"
        ).trim();
        const [
          npApiKey,
          npIpnSecret,
          npIpnSecretAlt,
          npRawBaseUrl,
          npAllowSandboxRaw,
          npLegacySandboxRaw,
          npAllowlistRaw,
          npCurrencyListRaw,
          npCurrenciesRaw,
          envAppUrl,
        ] = await Promise.all([
          resolveServerSecret(env, "NOWPAYMENTS_API_KEY"),
          resolveServerSecret(env, "NOWPAYMENTS_IPN_SECRET"),
          resolveServerSecret(env, "NOWPAYMENTS_IPN_SECRET_KEY"),
          resolveServerSecret(env, "NOWPAYMENTS_API_BASE_URL"),
          resolveServerSecret(env, "NOWPAYMENTS_ALLOW_SANDBOX"),
          resolveServerSecret(env, "NOWPAYMENTS_SANDBOX"),
          resolveServerSecret(env, "NOWPAYMENTS_CURRENCY_ALLOWLIST"),
          resolveServerSecret(env, "NOWPAYMENTS_CURRENCY_LIST"),
          resolveServerSecret(env, "NOWPAYMENTS_CURRENCIES"),
          resolveServerSecret(env, "APP_URL"),
        ]);
        const npConfig = resolveNowPaymentsRuntimeConfig({
          runtimeEnv: "live_worker",
          rawApiKey: npApiKey,
          rawIpnSecret: npIpnSecret || npIpnSecretAlt,
          rawApiBaseUrl: npRawBaseUrl,
          rawAllowSandbox: npAllowSandboxRaw,
          rawLegacySandboxFlag: npLegacySandboxRaw,
          rawAppUrl: envAppUrl,
          requestOrigin: `${url.protocol}//${url.host}`,
          rawCurrencyAllowlist: npAllowlistRaw,
          rawCurrencyList: npCurrencyListRaw,
          rawCurrencies: npCurrenciesRaw,
        });
        const result = await createNowPaymentsInvoiceAtomic(runTx, {
          userProfile: user,
          amountUsd,
          payCurrency,
          accountType: body.accountType || body.account_type || "self_capital",
          accountId: body.accountId || body.account_id || null,
          packageName: body.order_description || body.packageName || null,
          bonusCode: body.bonusCode || body.bonus_code || null,
          ipnCallbackUrl: npConfig.ipnCallbackUrl,
          ipnCallbackSource: npConfig.ipnCallbackSource,
          apiKey: npConfig.apiKey || null,
          apiBaseUrl: npConfig.apiBaseUrl,
          allowSandbox: npConfig.allowSandbox,
          runtimeEnv: "live_worker",
          rawApiBaseUrlCustom: npConfig.rawApiBaseUrlCustom,
          currencyAllowlist: npConfig.currencyAllowlist,
        });
        return jsonResponse(
          request,
          {
            ...result,
            source: "neon",
            syncedAt: new Date().toISOString(),
            serverTime: Date.now(),
          },
          201
        );
      } catch (err: any) {
        if (err instanceof LedgerBusinessError) {
          if (err.status === 422) {
            console.error(
              "[Worker POST /api/deposits/nowpayments] 422 diagnostic",
              JSON.stringify({
                runtimeEnv: "live_worker",
                status: 422,
                code: err.code,
                source: err.details?.source || "upstream_nowpayments",
                upstreamStatus: err.details?.upstreamStatus ?? null,
                upstreamCode: err.details?.upstreamCode ?? null,
                upstreamMessage: err.details?.upstreamMessage
                  ? sanitizeNowPaymentsLogText(String(err.details.upstreamMessage))
                  : null,
                apiMode: err.details?.apiMode || "production",
                payCurrency: err.details?.payCurrency || null,
                currencySource: err.details?.currencySource || null,
                message: sanitizeNowPaymentsLogText(redactDatabaseSecrets(String(err.message || ""))),
              })
            );
          } else if (err.status >= 500) {
            console.error(
              "[Worker POST /api/deposits/nowpayments] 5xx diagnostic",
              JSON.stringify({
                runtimeEnv: "live_worker",
                status: err.status,
                code: err.code,
                source: err.details?.source || "upstream_nowpayments",
                failureCategory: err.details?.failureCategory || "upstream_status",
                upstreamStatus: err.details?.upstreamStatus ?? null,
                apiMode: err.details?.apiMode || "production",
                payCurrency: err.details?.payCurrency || null,
                message: sanitizeNowPaymentsLogText(redactDatabaseSecrets(String(err.message || ""))),
              })
            );
          }
          return jsonResponse(
            request,
            {
              ok: false,
              code: err.code,
              message: err.message,
              error: err.message,
              upstreamStatus: err.details?.upstreamStatus ?? null,
              ...(err.details || {}),
              timestamp: Date.now(),
            },
            err.status
          );
        }
        const safeErrMsg = redactDatabaseSecrets(String(err?.message || err || ""));
        console.error(
          "[Worker POST /api/deposits/nowpayments] 503 worker/DB diagnostic",
          JSON.stringify({
            runtimeEnv: "live_worker",
            status: 503,
            code: "NOWPAYMENTS_UNAVAILABLE",
            failureCategory: "worker_db_error",
            errorName: String(err?.name || "Error"),
            error: safeErrMsg,
          })
        );
        return jsonResponse(
          request,
          {
            ok: false,
            code: "NOWPAYMENTS_UNAVAILABLE",
            failureCategory: "worker_db_error",
            error: "Unable to create NOWPayments deposit address right now. Please try again.",
            timestamp: Date.now(),
          },
          503
        );
      }
    }

    const npStatusMatch = rawPath.match(/^\/api\/nowpayments\/payment-status\/([^/]+)$/);
    if (npStatusMatch && method === "GET") {
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const paymentId = decodeURIComponent(npStatusMatch[1]).trim();
      const invRows = await query(
        `SELECT * FROM nowpayments_invoices
         WHERE (payment_id = $1 OR order_id = $1)
           AND (legacy_user_id = $2 OR user_id IN (SELECT id FROM users WHERE LOWER(email) = LOWER($3)))
         LIMIT 1`,
        [paymentId, String(user.id), String(user.email || "")]
      ).catch(() => []);
      if (!invRows[0]) {
        return jsonResponse(request, { ok: false, error: "Invoice not found." }, 404);
      }
      let inv = invRows[0];
      const [npApiKey, npRawBaseUrl, npAllowSandboxRaw] = await Promise.all([
        resolveServerSecret(env, "NOWPAYMENTS_API_KEY"),
        resolveServerSecret(env, "NOWPAYMENTS_API_BASE_URL"),
        resolveServerSecret(env, "NOWPAYMENTS_ALLOW_SANDBOX"),
      ]);
      const npApiBaseUrl = resolveNowPaymentsApiBaseUrl(npRawBaseUrl, {
        allowSandbox: /^(1|true|yes)$/i.test(String(npAllowSandboxRaw || "")),
      });
      if (npApiKey && inv.is_live_invoice && inv.payment_status !== "finished" && inv.payment_status !== "failed") {
        try {
          const controller = new AbortController();
          const t = setTimeout(() => controller.abort(), 8000);
          const npRes = await fetch(
            `${npApiBaseUrl}/payment/${encodeURIComponent(String(inv.payment_id))}`,
            { headers: { "x-api-key": npApiKey }, signal: controller.signal }
          );
          clearTimeout(t);
          if (npRes.ok) {
            const npData = await npRes.json();
            await processNowPaymentsWebhookOrStatusAtomic(runTx, {
              payload: npData,
              requireValidSignature: false,
            });
            const refreshed = await query(
              "SELECT * FROM nowpayments_invoices WHERE id = $1::uuid LIMIT 1",
              [inv.id]
            );
            if (refreshed[0]) inv = refreshed[0];
          }
        } catch {
          // Return persisted DB invoice state
        }
      }
      const [latestKyc, accounts] = await Promise.all([
        getLatestKyc(query, String(user.id)),
        getAccountsForUser(query, String(user.id), String(user.email)),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      return jsonResponse(request, {
        ok: true,
        payment: {
          payment_id: inv.payment_id,
          order_id: inv.order_id,
          payment_status: inv.payment_status,
          price_amount: Number(inv.price_amount ?? 0),
          pay_currency: inv.pay_currency,
          pay_amount: Number(inv.pay_amount ?? 0),
          pay_address: inv.pay_address || "",
          wallet_tx_id: inv.wallet_tx_id,
        },
        accounts,
        user: formatUserProfile(user, latestKyc, authoritativeSelfBalance),
        serverTime: Date.now(),
      });
    }

    if (
      (rawPath === "/api/webhooks/nowpayments" ||
        rawPath === "/api/nowpayments/ipn" ||
        rawPath === "/api/ipn") &&
      method === "POST"
    ) {
      const sigHeader = String(request.headers.get("x-nowpayments-sig") || "").trim();
      const payload = await readJsonBody(request);
      const ipnSecret =
        (await resolveServerSecret(env, "NOWPAYMENTS_IPN_SECRET")) ||
        (await resolveServerSecret(env, "NOWPAYMENTS_IPN_SECRET_KEY"));
      const result = await processNowPaymentsWebhookOrStatusAtomic(runTx, {
        payload,
        signatureHeader: sigHeader,
        ipnSecret: ipnSecret || null,
        requireValidSignature: true,
      });
      return jsonResponse(request, {
        ...result,
        source: "neon",
        syncedAt: new Date().toISOString(),
        serverTime: Date.now(),
      });
    }

    // 13c. Bonus Credits (`BFT100`)
    if (rawPath === "/api/bonus/claim" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const result = await claimBonusAtomic(runTx, {
        userProfile: user,
        bonusCode: String(body.bonusCode || body.code || "BFT100"),
        depositAmount: Number(body.depositAmount ?? body.amount ?? 0),
      });
      return jsonResponse(request, { ...result, serverTime: Date.now() });
    }

    if (rawPath === "/api/bonus/history" && method === "GET") {
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated.", bonuses: [] }, 401);
      const bonuses = await query(
        `SELECT bh.* FROM bonus_history bh
         LEFT JOIN users u ON u.id = bh.user_id
         WHERE bh.legacy_user_id = $1 OR LOWER(COALESCE(u.email, '')) = LOWER($2)
         ORDER BY bh.created_at DESC LIMIT 50`,
        [String(user.id), String(user.email || "")]
      ).catch(() => []);
      return jsonResponse(request, { ok: true, bonuses, serverTime: Date.now() });
    }

    // 13d. Server-Side RFC-6238 TOTP 2FA Routes
    if (rawPath === "/api/2fa/status" && method === "GET") {
      const user = await resolveAuthUser(request, env, query, undefined, {
        requireValidToken: true,
      });
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const twoFactor = await readAuthoritativeTwoFaStatus(query, user);
      return jsonResponse(request, {
        ok: true,
        ...twoFactor,
        twoFactor,
        serverTime: Date.now(),
      });
    }

    if (rawPath === "/api/2fa/generate" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const result = await setupUser2faAtomic(runTx, user);
      const [freshUser, latestKyc, accounts] = await Promise.all([
        findUser(query, { userId: String(user.id), email: String(user.email) }),
        getLatestKyc(query, String(user.id)),
        getAccountsForUser(query, String(user.id), String(user.email)),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      return jsonResponse(request, {
        ...result,
        user: formatUserProfile(freshUser || user, latestKyc, authoritativeSelfBalance),
        serverTime: Date.now(),
      });
    }

    if (rawPath === "/api/2fa/verify" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const result = await verifyAndEnable2faAtomic(runTx, {
        userProfile: user,
        code: String(body.code || body.token || ""),
      });
      const [freshUser, latestKyc, accounts] = await Promise.all([
        findUser(query, { userId: String(user.id), email: String(user.email) }),
        getLatestKyc(query, String(user.id)),
        getAccountsForUser(query, String(user.id), String(user.email)),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      return jsonResponse(request, {
        ...result,
        user: formatUserProfile(freshUser || user, latestKyc, authoritativeSelfBalance),
        accounts,
        serverTime: Date.now(),
      });
    }

    if (rawPath === "/api/2fa/disable" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const result = await disableUser2faAtomic(runTx, {
        userProfile: user,
        code: body.code ? String(body.code) : null,
      });
      const [freshUser, latestKyc, accounts] = await Promise.all([
        findUser(query, { userId: String(user.id), email: String(user.email) }),
        getLatestKyc(query, String(user.id)),
        getAccountsForUser(query, String(user.id), String(user.email)),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      return jsonResponse(request, {
        ...result,
        user: formatUserProfile(freshUser || user, latestKyc, authoritativeSelfBalance),
        accounts,
        serverTime: Date.now(),
      });
    }

    if (rawPath === "/api/2fa/validate" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, isValid: false, error: "Unauthenticated." }, 401);
      const canonicalCheck = await query(
        "SELECT two_fa_secret FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
        [String(user.email || "")]
      ).catch(() => []);
      const secret = String(canonicalCheck[0]?.two_fa_secret || user.totp_secret || "").trim();
      if (!secret) {
        return jsonResponse(request, { ok: false, isValid: false, error: "2FA is not configured." });
      }
      const valid = await verifyTotpCode(String(body.code || body.token || ""), secret, 1);
      return jsonResponse(request, {
        ok: valid,
        isValid: valid,
        ...(valid ? {} : { error: "Invalid 6-digit verification code." }),
      });
    }

    if (rawPath === "/api/affiliate/capture-ref" && method === "POST") {
      const body = await readJsonBody(request);
      const code = normalizeReferralCode(body.referralCode ?? body.referral_code ?? body.ref);
      const existingCookie = resolveReferralCodeInput({
        cookieHeader: request.headers.get("Cookie"),
      });
      // Never overwrite an existing valid referral cookie with an empty/invalid code
      const finalCode = code || existingCookie;
      if (!finalCode) {
        return jsonResponse(request, { ok: true, captured: false, referralCode: null }, 200);
      }
      const cookieHeader = buildReferralCookieHeader({
        requestUrl: request.url,
        forwardedProto: request.headers.get("x-forwarded-proto"),
        code: finalCode,
      });
      return jsonResponse(
        request,
        { ok: true, captured: Boolean(code), referralCode: finalCode },
        200,
        cookieHeader ? { "Set-Cookie": cookieHeader } : undefined
      );
    }

    if (
      (rawPath === "/api/affiliate/dashboard" || rawPath === "/api/affiliate/referrals") &&
      method === "GET"
    ) {
      const user = await resolveAuthUser(request, env, query, undefined, {
        requireValidToken: true,
      });
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const payload = await fetchAuthoritativeAffiliateDashboard(query, user);
      return jsonResponse(request, payload, 200);
    }

    // 14. Admin Panel Routes (Authoritative Neon PostgreSQL queries & atomic mutations)
    if (rawPath === "/api/admin/check-access" && method === "GET") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, isAdmin: false, error: "Admin authorization required." }, 403);
      }
      return jsonResponse(request, {
        ok: true,
        isAdmin: true,
        adminUser: {
          id: String(adminUser.id),
          email: String(adminUser.email),
          role: "admin",
        },
      });
    }

    if (rawPath === "/api/admin/auth/verify-key" && method === "POST") {
      const body = await readJsonBody(request);
      const suppliedKey = String(body.adminKey || "").trim();
      const masterKey = await getWorkerAdminMasterKey(env);
      if (suppliedKey && masterKey && suppliedKey === masterKey) {
        return jsonResponse(request, {
          ok: true,
          adminKey: masterKey,
          role: "admin",
          message: "Admin authorization granted.",
        });
      }
      return jsonResponse(request, { ok: false, error: "Invalid Admin Security Key." }, 403);
    }

    if (rawPath === "/api/admin/metrics" && method === "GET") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const metrics = await getAdminMetricsFromNeon(query);
      return jsonResponse(request, { ok: true, metrics, serverTime: Date.now() });
    }

    if (rawPath === "/api/admin/trades/repair-missed-payouts" && method === "POST") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const body = await readJsonBody(request);
      const dryRun = body.dryRun !== false;
      const limit = body.limit !== undefined ? Number(body.limit) : undefined;
      const userId = body.userId ? String(body.userId).trim() : null;
      const accountId = body.accountId ? String(body.accountId).trim() : null;

      const report = await repairMissedTradePayoutsAtomic(runTx, {
        dryRun,
        limit,
        userId,
        accountId,
      });
      return jsonResponse(request, {
        ...report,
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        serverTime: Date.now(),
      });
    }

    if (rawPath === "/api/admin/users" && method === "GET") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const users = await listAdminUsersFromNeon(query);
      return jsonResponse(request, { ok: true, users, serverTime: Date.now() });
    }

    const adminBalMatch = rawPath.match(/^\/api\/admin\/users\/([^/]+)\/accounts\/([^/]+)\/balance$/);
    if (adminBalMatch && method === "POST") {
      const body = await readJsonBody(request);
      const adminUser = await resolveWorkerAdminUser(request, env, query, body);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const result = await adminUpdateAccountBalanceAtomic(runTx, {
        userId: decodeURIComponent(adminBalMatch[1]),
        accountId: decodeURIComponent(adminBalMatch[2]),
        newBalance: Number(body.newBalance),
        reason: body.reason ? String(body.reason) : undefined,
      });
      return jsonResponse(request, { ...result, serverTime: Date.now() });
    }

    const adminRoleMatch = rawPath.match(/^\/api\/admin\/users\/([^/]+)\/role$/);
    if (adminRoleMatch && method === "POST") {
      const body = await readJsonBody(request);
      const adminUser = await resolveWorkerAdminUser(request, env, query, body);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const role = String(body.role || "trader").toLowerCase() === "admin" ? "admin" : "trader";
      await query(
        "UPDATE user_profiles SET role = $1, updated_at = NOW() WHERE id = $2",
        [role, decodeURIComponent(adminRoleMatch[1])]
      );
      return jsonResponse(request, { ok: true, role, serverTime: Date.now() });
    }

    if (rawPath === "/api/admin/deposits" && method === "GET") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const statusFilter = url.searchParams.get("status") || undefined;
      const deposits = await listAdminDepositsFromNeon(query, statusFilter);
      return jsonResponse(request, { ok: true, deposits, serverTime: Date.now() });
    }

    if (rawPath === "/api/admin/deposits/create" && method === "POST") {
      const body = await readJsonBody(request);
      const adminUser = await resolveWorkerAdminUser(request, env, query, body);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const targetRows = await query(
        "SELECT * FROM user_profiles WHERE id = $1 LIMIT 1",
        [String(body.userId || "").trim()]
      );
      if (!targetRows[0]) {
        return jsonResponse(request, { ok: false, error: "Target user not found." }, 404);
      }
      const result = await recordDepositAtomic(runTx, {
        userProfile: targetRows[0],
        body,
        allowCompleted: true,
        minAmount: 1,
      });
      return jsonResponse(
        request,
        {
          ok: true,
          deposit: result.deposit,
          updatedBalance: result.updatedBalance,
          serverTime: Date.now(),
        },
        201
      );
    }

    const approveDepMatch = rawPath.match(/^\/api\/admin\/deposits\/([^/]+)\/approve$/);
    if (approveDepMatch && method === "POST") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const result = await adminApproveDepositAtomic(runTx, {
        depositId: decodeURIComponent(approveDepMatch[1]),
        adminUserId: String(adminUser.id),
      });
      return jsonResponse(request, { ...result, serverTime: Date.now() });
    }

    const declineDepMatch = rawPath.match(/^\/api\/admin\/deposits\/([^/]+)\/decline$/);
    if (declineDepMatch && method === "POST") {
      const body = await readJsonBody(request);
      const adminUser = await resolveWorkerAdminUser(request, env, query, body);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const result = await adminDeclineDepositAtomic(runTx, {
        depositId: decodeURIComponent(declineDepMatch[1]),
        reason: body.reason ? String(body.reason) : undefined,
        adminUserId: String(adminUser.id),
      });
      return jsonResponse(request, { ...result, serverTime: Date.now() });
    }

    if (rawPath === "/api/admin/withdrawals" && method === "GET") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const statusFilter = url.searchParams.get("status") || undefined;
      const withdrawals = await listAdminWithdrawalsFromNeon(query, statusFilter);
      return jsonResponse(request, { ok: true, withdrawals, serverTime: Date.now() });
    }

    const approveWdMatch = rawPath.match(/^\/api\/admin\/withdrawals\/([^/]+)\/approve$/);
    if (approveWdMatch && method === "POST") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const wdId = decodeURIComponent(approveWdMatch[1]);
      const result = await adminApproveWithdrawalAtomic(runTx, {
        withdrawalId: wdId,
        adminUserId: String(adminUser.id),
      });
      return jsonResponse(request, { ...result, serverTime: Date.now() });
    }

    const declineWdMatch = rawPath.match(/^\/api\/admin\/withdrawals\/([^/]+)\/decline$/);
    if (declineWdMatch && method === "POST") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const wdId = decodeURIComponent(declineWdMatch[1]);
      const result = await adminDeclineWithdrawalAtomic(runTx, {
        withdrawalId: wdId,
        adminUserId: String(adminUser.id),
      });
      return jsonResponse(request, {
        ok: true,
        withdrawal: result.withdrawal,
        refundedAmount: result.refundedAmount,
        refundedCompanySplit: result.refundedCompanySplit,
        totalRefunded: result.totalRefunded,
        message: "Withdrawal declined and refunded.",
      });
    }

    if (rawPath === "/api/admin/kyc" && method === "GET") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const statusFilter = url.searchParams.get("status") || undefined;
      const kycSubmissions = await listAdminKycFromNeon(query, statusFilter);
      return jsonResponse(request, { ok: true, kycSubmissions, serverTime: Date.now() });
    }

    const approveKycMatch = rawPath.match(/^\/api\/admin\/kyc\/([^/]+)\/approve$/);
    if (approveKycMatch && method === "POST") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const uid = decodeURIComponent(approveKycMatch[1]);
      const reviewer = String(adminUser.email || "admin").trim().toLowerCase();
      await query(
        `UPDATE user_profiles
         SET kyc_status = 'verified',
             kyc_verified_at = COALESCE(kyc_verified_at, NOW()),
             kyc_reviewed_at = NOW(),
             kyc_reviewed_by = $2,
             kyc_rejection_reason = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [uid, reviewer]
      );
      await query(
        `UPDATE kyc_verifications
         SET status = 'verified',
             reviewed_at = NOW(),
             reviewed_by = $2,
             rejection_reason = NULL
         WHERE user_id = $1`,
        [uid, reviewer]
      ).catch(() => {});
      return jsonResponse(request, { ok: true, kycStatus: "verified", message: "KYC verified successfully." });
    }

    const rejectKycMatch = rawPath.match(/^\/api\/admin\/kyc\/([^/]+)\/reject$/);
    if (rejectKycMatch && method === "POST") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const uid = decodeURIComponent(rejectKycMatch[1]);
      const body = await readJsonBody(request);
      const reason = String(body?.reason || "").trim().slice(0, 500) || null;
      const reviewer = String(adminUser.email || "admin").trim().toLowerCase();
      await query(
        `UPDATE user_profiles
         SET kyc_status = 'rejected',
             kyc_auto_verified = FALSE,
             kyc_verified_at = NULL,
             kyc_reviewed_at = NOW(),
             kyc_reviewed_by = $2,
             kyc_rejection_reason = $3,
             updated_at = NOW()
         WHERE id = $1`,
        [uid, reviewer, reason]
      );
      await query(
        `UPDATE kyc_verifications
         SET status = 'rejected',
             auto_verified = FALSE,
             reviewed_at = NOW(),
             reviewed_by = $2,
             rejection_reason = $3
         WHERE user_id = $1`,
        [uid, reviewer, reason]
      ).catch(() => {});
      return jsonResponse(request, { ok: true, kycStatus: "rejected", reason, message: "KYC rejected." });
    }

    const resetKycMatch = rawPath.match(/^\/api\/admin\/kyc\/([^/]+)\/reset$/);
    if (resetKycMatch && method === "POST") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const uid = decodeURIComponent(resetKycMatch[1]);
      const reviewer = String(adminUser.email || "admin").trim().toLowerCase();
      await query(
        `UPDATE user_profiles
         SET kyc_status = 'unverified',
             kyc_auto_verified = FALSE,
             kyc_verified_at = NULL,
             kyc_reviewed_at = NOW(),
             kyc_reviewed_by = $2,
             kyc_rejection_reason = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [uid, reviewer]
      );
      await query(
        `UPDATE kyc_verifications
         SET status = 'unverified',
             auto_verified = FALSE,
             reviewed_at = NOW(),
             reviewed_by = $2,
             rejection_reason = NULL
         WHERE user_id = $1`,
        [uid, reviewer]
      ).catch(() => {});
      return jsonResponse(request, { ok: true, kycStatus: "unverified", message: "KYC status reset to Unverified." });
    }

    if (rawPath === "/api/admin/referrals/tree" && method === "GET") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const rows = await query(
        "SELECT id, email, full_name, referral_code, referred_by, affiliate_balance, total_referral_earnings, created_at FROM user_profiles ORDER BY created_at DESC LIMIT 200"
      );
      return jsonResponse(request, { ok: true, tree: rows, syncedAt: new Date().toISOString(), serverTime: Date.now() });
    }

    if (rawPath === "/api/admin/referrals/commissions" && method === "GET") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const rows = await query(
        `SELECT ac.*, eu.email AS earner_email, su.email AS source_email,
                COALESCE(ep.full_name, eu.full_name) AS earner_name,
                COALESCE(sp.full_name, su.full_name) AS source_name
         FROM affiliate_commissions ac
         LEFT JOIN users eu ON eu.id = ac.earner_user_id
         LEFT JOIN users su ON su.id = ac.source_user_id
         LEFT JOIN user_profiles ep ON LOWER(ep.email) = LOWER(eu.email)
         LEFT JOIN user_profiles sp ON LOWER(sp.email) = LOWER(su.email)
         ORDER BY ac.created_at DESC
         LIMIT 150`
      ).catch(() => []);
      return jsonResponse(request, { ok: true, commissions: rows, syncedAt: new Date().toISOString(), serverTime: Date.now() });
    }

    if (rawPath === "/api/admin/referrals/distribute-commission" && method === "POST") {
      const body = await readJsonBody(request);
      const adminUser = await resolveWorkerAdminUser(request, env, query, body);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }

      const sourceUserId = String(body?.sourceUserId || body?.userId || "").trim();
      const baseAmount = Number(body?.baseAmount ?? body?.amount ?? 0);
      const normalizedKind = normalizeAffiliateCommissionSourceType(body?.sourceType || "funded_purchase");
      const rawSourceId = String(body?.sourceId || "").trim();

      if (!sourceUserId) {
        return jsonResponse(request, { ok: false, code: "INVALID_USER", error: "Source trader user ID is required." }, 400);
      }
      if (!Number.isFinite(baseAmount) || baseAmount <= 0 || baseAmount > 1_000_000) {
        return jsonResponse(request, { ok: false, code: "INVALID_AMOUNT", error: "Base amount must be greater than $0.00." }, 400);
      }
      if (!normalizedKind) {
        return jsonResponse(
          request,
          {
            ok: false,
            code: "INVALID_SOURCE_TYPE",
            error: "Source type must be funded_purchase (10%), self_capital_turnover (5%), or funded_withdrawal (8%).",
          },
          400
        );
      }

      const sourceId = rawSourceId || `admin_dist_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const accountType =
        normalizedKind === "self_capital_turnover" ? "self_capital" : "live_funded";

      const result = await runTx(async (q) => {
        return creditAffiliateCommissionRuleTx(q, {
          sourceType: normalizedKind,
          sourceId,
          sourceUserId,
          sourceLegacyUserId: sourceUserId,
          baseAmount,
          accountType,
          status: "completed",
          noteSuffix: `Admin distribution by ${adminUser.email || adminUser.id}`,
        });
      });

      if (!result.credited) {
        const errMsg =
          result.duplicate
            ? "Commission was already credited for this reference (idempotent guard)."
            : result.reason === "no_referrer"
            ? "This trader does not have an eligible upline referrer."
            : result.reason === "self_referral"
            ? "Self-referral commissions are not permitted."
            : `Commission not eligible (${result.reason || "rule_rejected"}).`;
        return jsonResponse(
          request,
          {
            ok: false,
            duplicate: result.duplicate,
            reason: result.reason,
            error: errMsg,
            distributions: [],
          },
          result.duplicate ? 409 : 400
        );
      }

      await recordAdminAuditEvent(query, {
        adminId: String(adminUser.id),
        adminEmail: String(adminUser.email || ""),
        action: "DISTRIBUTE_AFFILIATE_COMMISSION",
        targetUserId: sourceUserId,
        summary: `Credited $${result.commission?.commissionAmount.toFixed(2)} (${result.commission?.ratePercent}% ${normalizedKind}) to ${result.commission?.sponsorEmail || result.commission?.sponsorId}`,
      }).catch(() => {});

      const distributions = result.commission
        ? [
            {
              level: 1,
              referrerId: result.commission.sponsorId,
              referrerEmail: result.commission.sponsorEmail,
              sourceType: result.commission.sourceType,
              ratePercent: result.commission.ratePercent,
              amount: result.commission.commissionAmount,
              idempotencyKey: result.commission.idempotencyKey,
            },
          ]
        : [];

      return jsonResponse(request, {
        ok: true,
        commission: result.commission,
        distributions,
        message: `Credited $${result.commission?.commissionAmount.toFixed(2)} (${result.commission?.ratePercent}%) to ${result.commission?.sponsorEmail || result.commission?.sponsorId}.`,
        syncedAt: new Date().toISOString(),
        serverTime: Date.now(),
      });
    }

    if (rawPath === "/api/admin/audit-logs" && method === "GET") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const adminLogs = await query(
        "SELECT id, admin_user_id, admin_email AS description, action, target_user_id AS target_entity_id, summary, created_at FROM admin_audit_logs ORDER BY created_at DESC LIMIT 100"
      ).catch(() => []);
      const txLogs = await query(
        "SELECT * FROM transaction_history ORDER BY created_at DESC LIMIT 100"
      ).catch(() => []);
      const combined = [
        ...adminLogs.map((l: any) => ({
          id: String(l.id),
          action: String(l.action || "INSPECT"),
          admin_user_id: String(l.admin_email || l.admin_user_id || "admin"),
          target_entity_type: "trader",
          target_entity_id: String(l.target_entity_id || "—"),
          description: String(l.summary || ""),
          created_at: l.created_at,
        })),
        ...txLogs,
      ].slice(0, 100);
      return jsonResponse(request, { ok: true, logs: combined, serverTime: Date.now() });
    }

    if (rawPath === "/api/admin/country-manager-applications" && method === "GET") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const statusFilter = url.searchParams.get("status") || "all";
      const applications = await listAdminCountryManagerApplicationsFromNeon(query, statusFilter).catch(
        () => []
      );
      return jsonResponse(request, { ok: true, applications, serverTime: Date.now() });
    }

    const approveCmMatch = rawPath.match(
      /^\/api\/admin\/country-manager-applications\/([^/]+)\/approve$/
    );
    if (approveCmMatch && method === "POST") {
      const body = await readJsonBody(request);
      const adminUser = await resolveWorkerAdminUser(request, env, query, body);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const appId = decodeURIComponent(approveCmMatch[1]).trim();
      const application = await updateAdminCountryManagerApplicationInNeon(query, {
        appId,
        nextStatus: "approved",
        notesOrReason: body?.notes ? String(body.notes) : undefined,
        adminUser: { id: String(adminUser.id), email: adminUser.email },
      }).catch(() => null);
      return jsonResponse(request, {
        ok: true,
        application,
        message: "Country Manager application approved.",
        serverTime: Date.now(),
      });
    }

    const rejectCmMatch = rawPath.match(
      /^\/api\/admin\/country-manager-applications\/([^/]+)\/reject$/
    );
    if (rejectCmMatch && method === "POST") {
      const body = await readJsonBody(request);
      const adminUser = await resolveWorkerAdminUser(request, env, query, body);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const appId = decodeURIComponent(rejectCmMatch[1]).trim();
      const application = await updateAdminCountryManagerApplicationInNeon(query, {
        appId,
        nextStatus: "rejected",
        notesOrReason: body?.reason ? String(body.reason) : undefined,
        adminUser: { id: String(adminUser.id), email: adminUser.email },
      }).catch(() => null);
      return jsonResponse(request, {
        ok: true,
        application,
        message: "Country Manager application rejected.",
        serverTime: Date.now(),
      });
    }

    if (rawPath === "/api/admin/affiliate/social-submissions" && method === "GET") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
      }
      const submissions = await listAdminAffiliateSocialSubmissionsFromNeon(query).catch(() => []);
      return jsonResponse(request, { ok: true, submissions, serverTime: Date.now() });
    }

    // Trader Inspector Routes (Neon PostgreSQL + Admin RBAC + no-store)
    if (rawPath === "/api/admin/traders" && method === "GET") {
      try {
        const adminUser = await resolveWorkerAdminUser(request, env, query);
        if (!adminUser) {
          return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
        }
        const result = await listAdminTradersFromNeon(query, {
          q: url.searchParams.get("q") || "",
          accountState: url.searchParams.get("accountState") || "all",
          status: url.searchParams.get("status") || "all",
          page: url.searchParams.get("page") || "1",
          limit: url.searchParams.get("limit") || "25",
        });
        return jsonResponse(request, {
          ok: true,
          ...result,
          serverTime: Date.now(),
        });
      } catch (err: any) {
        const classified = classifyServerDatabaseError(err, databaseConfigured);
        if (classified.code !== "INTERNAL_ERROR") {
          return jsonResponse(
            request,
            { ok: false, code: classified.code, error: classified.error },
            classified.status
          );
        }
        return jsonResponse(
          request,
          {
            ok: false,
            code: "ADMIN_TRADERS_QUERY_ERROR",
            error: redactDatabaseSecrets(String(err?.message || "Failed to load traders from Neon PostgreSQL.")),
          },
          500
        );
      }
    }

    const traderSyncMatch = rawPath.match(/^\/api\/admin\/traders\/([^/]+)\/deposits\/sync$/);
    if (traderSyncMatch && method === "POST") {
      try {
        const adminUser = await resolveWorkerAdminUser(request, env, query);
        if (!adminUser) {
          return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
        }
        const traderId = decodeURIComponent(traderSyncMatch[1]);
        const npApiKey = await resolveServerSecret(env, "NOWPAYMENTS_API_KEY");
        const result = await syncTraderNowPaymentsFromNeon(query, runTx, traderId, npApiKey);
        if (!result) {
          return jsonResponse(request, { ok: false, error: "Trader not found." }, 404);
        }
        await recordAdminAuditEvent(query, {
          adminId: String(adminUser.id),
          adminEmail: adminUser.email,
          action: "SYNC_DEPOSITS",
          targetUserId: traderId,
          summary: `Synced NOWPayments deposits for trader (${result.syncResult.updatedCount} updated, ${result.syncResult.creditedCount} credited)`,
        });
        return jsonResponse(request, {
          ...result,
          serverTime: Date.now(),
        });
      } catch (err: any) {
        return jsonResponse(
          request,
          {
            ok: false,
            code: "ADMIN_TRADER_SYNC_ERROR",
            error: redactDatabaseSecrets(String(err?.message || "Failed to sync trader deposits.")),
          },
          500
        );
      }
    }

    const traderTradesMatch = rawPath.match(/^\/api\/admin\/traders\/([^/]+)\/trades$/);
    if (traderTradesMatch && method === "GET") {
      try {
        const adminUser = await resolveWorkerAdminUser(request, env, query);
        if (!adminUser) {
          return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
        }
        const traderId = decodeURIComponent(traderTradesMatch[1]);
        const result = await listAdminTraderTradesFromNeon(query, traderId, {
          accountType: url.searchParams.get("accountType") || "all",
          status: url.searchParams.get("status") || "all",
          from: url.searchParams.get("from") || "",
          to: url.searchParams.get("to") || "",
          cursor: url.searchParams.get("cursor") || "",
          page: url.searchParams.get("page") || "1",
          limit: url.searchParams.get("limit") || (url.searchParams.get("format") === "csv" ? "1000" : "25"),
          format: url.searchParams.get("format") || "json",
        });
        if (!result) {
          return jsonResponse(request, { ok: false, error: "Trader not found." }, 404);
        }
        await recordAdminAuditEvent(query, {
          adminId: String(adminUser.id),
          adminEmail: adminUser.email,
          action: result.format === "csv" ? "EXPORT_TRADES_CSV" : "VIEW_TRADES",
          targetUserId: traderId,
          summary:
            result.format === "csv"
              ? `Exported ${result.total} trader trades to CSV`
              : `Viewed trader trade history (${result.total} matching trades)`,
        });
        if (result.format === "csv") {
          const corsHeaders = buildCorsHeaders(request);
          const safeId = traderId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 36);
          return new Response(result.csv, {
            status: 200,
            headers: {
              "Content-Type": "text/csv; charset=utf-8",
              "Content-Disposition": `attachment; filename="bft-trader-${safeId}-trades.csv"`,
              ...NO_CACHE_HEADERS,
              ...corsHeaders,
              Vary: corsHeaders.Vary,
            },
          });
        }
        return jsonResponse(request, {
          ok: true,
          ...result,
          serverTime: Date.now(),
        });
      } catch (err: any) {
        return jsonResponse(
          request,
          {
            ok: false,
            code: "ADMIN_TRADER_TRADES_ERROR",
            error: redactDatabaseSecrets(String(err?.message || "Failed to load trader trades.")),
          },
          500
        );
      }
    }

    const traderDetailMatch = rawPath.match(/^\/api\/admin\/traders\/([^/]+)$/);
    if (traderDetailMatch && method === "GET") {
      try {
        const adminUser = await resolveWorkerAdminUser(request, env, query);
        if (!adminUser) {
          return jsonResponse(request, { ok: false, error: "Access Denied: Admin authorization required." }, 403);
        }
        const traderId = decodeURIComponent(traderDetailMatch[1]);
        const detail = await getAdminTraderInspectorDetailFromNeon(query, traderId);
        if (!detail) {
          return jsonResponse(request, { ok: false, error: "Trader not found." }, 404);
        }
        await recordAdminAuditEvent(query, {
          adminId: String(adminUser.id),
          adminEmail: adminUser.email,
          action: "INSPECT_TRADER",
          targetUserId: detail.profile.id,
          summary: `Inspected trader profile (${detail.profile.fullName})`,
        });
        return jsonResponse(request, {
          ok: true,
          trader: detail,
          syncedAt: detail.syncedAt,
          serverTime: Date.now(),
        });
      } catch (err: any) {
        return jsonResponse(
          request,
          {
            ok: false,
            code: "ADMIN_TRADER_DETAIL_ERROR",
            error: redactDatabaseSecrets(String(err?.message || "Failed to load trader detail.")),
          },
          500
        );
      }
    }

    // Permanent Account Deletion (Password + 2FA TOTP + DELETE confirmation required)
    if (
      (rawPath === "/api/account" && method === "DELETE") ||
      (rawPath === "/api/account/delete" && method === "POST")
    ) {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body, {
        requireValidToken: true,
      });
      if (!user) {
        return jsonResponse(request, { ok: false, error: "Authentication required." }, 401);
      }

      const password = String(body.password || "");
      const confirmation = String(body.confirmation || body.confirmText || "").trim();
      const twoFactorCode = String(body.twoFactorCode || body.totpCode || body.code || "")
        .replace(/\D/g, "")
        .trim();

      if (confirmation !== "DELETE") {
        return jsonResponse(
          request,
          {
            ok: false,
            code: "CONFIRMATION_REQUIRED",
            error: 'Please type "DELETE" to confirm permanent account deletion.',
          },
          400
        );
      }
      if (!password) {
        return jsonResponse(
          request,
          {
            ok: false,
            code: "PASSWORD_REQUIRED",
            error: "Current account password is required.",
          },
          400
        );
      }

      const profileRows = await query(
        "SELECT id, email, password_hash, is_2fa_enabled, totp_secret FROM user_profiles WHERE id = $1 LIMIT 1",
        [user.id]
      );
      const profile = profileRows[0];
      if (!profile) {
        return jsonResponse(request, { ok: false, error: "Account not found." }, 404);
      }

      if (!profile.password_hash) {
        return jsonResponse(
          request,
          {
            ok: false,
            code: "PASSWORD_NOT_SET",
            error: "No password is configured for this account. Please set a password before deleting.",
          },
          403
        );
      }

      const passwordValid = await verifyPasswordWeb(password, String(profile.password_hash));
      if (!passwordValid) {
        return jsonResponse(
          request,
          {
            ok: false,
            code: "INVALID_PASSWORD",
            error: "Incorrect password. Account deletion cancelled.",
          },
          403
        );
      }

      const canonicalRows = await query(
        "SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
        [profile.email]
      ).catch(() => []);
      const deleteTwoFa = resolveAuthoritativeTwoFaFields(profile, canonicalRows[0] || null);
      const is2faEnabled = deleteTwoFa.two_fa_enabled;
      const twoFaSecret = String(canonicalRows[0]?.two_fa_secret || profile.totp_secret || "").trim();

      if (!is2faEnabled || !twoFaSecret) {
        return jsonResponse(
          request,
          {
            ok: false,
            code: "TWO_FACTOR_REQUIRED",
            error: "Two-Factor Authentication (2FA) must be enabled before deleting your account.",
          },
          403
        );
      }
      if (twoFactorCode.length !== 6) {
        return jsonResponse(
          request,
          {
            ok: false,
            code: "INVALID_2FA_CODE",
            error: "Enter a valid 6-digit authenticator (2FA) code.",
          },
          400
        );
      }

      const valid2fa = await verifyTotpCode(twoFactorCode, twoFaSecret, 1);
      if (!valid2fa) {
        return jsonResponse(
          request,
          {
            ok: false,
            code: "INVALID_2FA_CODE",
            error: "Invalid 2FA code. Account deletion cancelled.",
          },
          403
        );
      }

      await deleteUserAccountAtomic(runTx, { userProfile: profile });

      return jsonResponse(
        request,
        {
          ok: true,
          deleted: true,
          message: "Your account and all associated data have been permanently deleted.",
        },
        200,
        { "Set-Cookie": buildClearSessionCookieHeader(request) }
      );
    }

    // =========================================================================
    // Authenticated Real-Time Sync Bridge (SSE Projection + Neon Sealed Queries)
    // Strictly requires valid session token/cookie; never leaks sensitive fields.
    // =========================================================================
    if (
      (rawPath === "/api/realtime/snapshot" ||
        rawPath === "/api/dashboard" ||
        rawPath === "/api/realtime/stream" ||
        rawPath === "/api/realtime/capabilities") &&
      (method === "GET" || (rawPath === "/api/realtime/capabilities" && method === "POST"))
    ) {
      const userRow = await resolveAuthUser(request, env, query, undefined, {
        requireValidToken: true,
      });
      if (!userRow) {
        return jsonResponse(request, { ok: false, error: "Authentication required." }, 401);
      }

      if (rawPath === "/api/realtime/capabilities") {
        try {
          const canonicalRows = await query(
            "SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
            [userRow.email]
          ).catch(() => []);
          const result = await mintUserRealtimeCapabilities({
            env,
            databaseUrl: dbUrl,
            userRow,
            canonicalUserId: canonicalRows[0]?.id ? String(canonicalRows[0].id) : null,
          });
          return jsonResponse(request, result, 200);
        } catch (capErr: any) {
          console.error(
            `[Worker ${method} ${rawPath}] Capability fallback:`,
            redactDatabaseSecrets(String(capErr?.message || capErr || ""))
          );
          return jsonResponse(
            request,
            {
              ok: true,
              enabled: false,
              transport: "sse_neon_projection",
              fallbackTransport: "sse_neon_projection",
              endpointConfigured: false,
              secretConfigured: false,
              dbName: "neondb",
              reason: "Unable to issue Neon Realtime capabilities; using authenticated SSE sync.",
              capabilities: null,
            },
            200
          );
        }
      }

      const buildUserSnapshot = async (activeUser: Record<string, any>) => {
        await settleExpiredTradesForUserAtomic(query, runTx, activeUser).catch(() => null);
        const fallbackTwoFa = resolveAuthoritativeTwoFaFields(activeUser, null);
        const [latestKyc, accounts, twoFactor] = await Promise.all([
          getLatestKyc(query, String(activeUser.id)).catch(() => null),
          getAccountsForUser(query, String(activeUser.id), String(activeUser.email)).catch(() => []),
          readAuthoritativeTwoFaStatus(query, activeUser).catch(() => fallbackTwoFa),
        ]);
        const selfAcc = accounts.find(
          (a) => a.tier === "personal" || a.phase === "personal_live"
        );
        const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
        const formattedUser = formatUserProfile(
          activeUser,
          latestKyc,
          authoritativeSelfBalance
        );
        return buildAuthoritativeRealtimeSnapshot({
          runQuery: query,
          userRow: activeUser,
          formattedUser,
          accounts,
          twoFactor,
        });
      };

      if (rawPath === "/api/realtime/snapshot" || rawPath === "/api/dashboard") {
        try {
          const snapshot = await buildUserSnapshot(userRow);
          return jsonResponse(request, snapshot, 200);
        } catch (snapErr: any) {
          console.error(
            `[Worker ${method} ${rawPath}] Snapshot error:`,
            redactDatabaseSecrets(String(snapErr?.message || snapErr || ""))
          );
          const classified = classifyServerDatabaseError(snapErr, databaseConfigured, {
            routePath: rawPath,
          });
          return jsonResponse(
            request,
            {
              ok: false,
              code: classified.code,
              error:
                classified.status === 503
                  ? classified.error
                  : "Failed to load dashboard snapshot. Please retry.",
              timestamp: Date.now(),
            },
            classified.status
          );
        }
      }

      // Bounded SSE stream for Cloudflare Workers wall-clock safety (24s max, 3s poll)
      let initialSnapshot: AuthoritativeRealtimeSnapshot;
      try {
        initialSnapshot = await buildUserSnapshot(userRow);
      } catch (streamErr: any) {
        console.error(
          `[Worker ${method} ${rawPath}] Stream init error:`,
          redactDatabaseSecrets(String(streamErr?.message || streamErr || ""))
        );
        const classified = classifyServerDatabaseError(streamErr, databaseConfigured, {
          routePath: rawPath,
        });
        return jsonResponse(
          request,
          {
            ok: false,
            code: classified.code,
            error:
              classified.status === 503
                ? classified.error
                : "Failed to initialize live stream. Please retry.",
            timestamp: Date.now(),
          },
          classified.status
        );
      }
      const sseEncoder = new TextEncoder();
      let closed = false;
      let pollInFlight = false;
      let lastVersion = initialSnapshot.version;
      let lastSnapshot: AuthoritativeRealtimeSnapshot = initialSnapshot;
      let pollTimer: ReturnType<typeof setInterval> | null = null;
      let closeTimer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        closed = true;
        if (pollTimer !== null) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        if (closeTimer !== null) {
          clearTimeout(closeTimer);
          closeTimer = null;
        }
      };

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const safeEnqueue = (chunk: string) => {
            if (closed) return;
            try {
              controller.enqueue(sseEncoder.encode(chunk));
            } catch {
              cleanup();
            }
          };

          const safeClose = () => {
            if (closed) return;
            cleanup();
            try {
              controller.close();
            } catch {
              // already closed
            }
          };

          if (request.signal) {
            if (request.signal.aborted) {
              safeClose();
              return;
            }
            request.signal.addEventListener("abort", safeClose, { once: true });
          }

          safeEnqueue(formatSseFrame("snapshot", initialSnapshot, 3000));

          pollTimer = setInterval(async () => {
            if (closed || pollInFlight) return;
            pollInFlight = true;
            try {
              const freshUser = await resolveAuthUser(request, env, query, undefined, {
                requireValidToken: true,
              });
              if (!freshUser || closed) {
                safeClose();
                return;
              }
              const snap = await buildUserSnapshot(freshUser);
              if (closed) return;
              if (snap.version !== lastVersion) {
                const changedEvents = diffRealtimeSnapshotDomains(lastSnapshot, snap);
                lastVersion = snap.version;
                lastSnapshot = snap;
                for (const ev of changedEvents) {
                  safeEnqueue(
                    formatSseFrame(ev, {
                      type: ev,
                      version: snap.version,
                      syncedAt: snap.syncedAt,
                      source: "neon",
                    })
                  );
                }
                safeEnqueue(formatSseFrame("snapshot", snap));
              } else {
                safeEnqueue(": keepalive\n\n");
              }
            } catch {
              if (!closed) safeEnqueue(": keepalive\n\n");
            } finally {
              pollInFlight = false;
            }
          }, 3000);

          closeTimer = setTimeout(safeClose, 24000);
        },
        cancel() {
          cleanup();
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          ...SSE_REALTIME_HEADERS,
          ...buildCorsHeaders(request),
        },
      });
    }

    // Notification Center & Admin Global Announcements
    if (rawPath === "/api/notifications" && method === "GET") {
      const user = await resolveAuthUser(request, env, query, undefined, { requireValidToken: true });
      if (!user) {
        return jsonResponse(
          request,
          { ok: false, error: "Authentication required." },
          401,
          NO_CACHE_HEADERS
        );
      }
      try {
        const { notifications, unreadCount } = await listMergedUserNotificationsFromNeon(
          query,
          String(user.id)
        );
        return jsonResponse(
          request,
          {
            ok: true,
            source: "neon",
            syncedAt: new Date().toISOString(),
            unreadCount,
            notifications,
          },
          200,
          NO_CACHE_HEADERS
        );
      } catch (notifErr: any) {
        console.error(
          `[Worker ${method} ${rawPath}] Isolated notifications fallback:`,
          redactDatabaseSecrets(String(notifErr?.message || notifErr || ""))
        );
        return jsonResponse(
          request,
          {
            ok: true,
            degraded: true,
            source: "neon",
            syncedAt: new Date().toISOString(),
            unreadCount: 0,
            notifications: [],
          },
          200,
          NO_CACHE_HEADERS
        );
      }
    }

    if (rawPath === "/api/notifications/read" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body, { requireValidToken: true });
      if (!user) {
        return jsonResponse(
          request,
          { ok: false, error: "Authentication required." },
          401,
          NO_CACHE_HEADERS
        );
      }
      const notificationId = body.notificationId ? String(body.notificationId).trim() : null;
      const markAll = Boolean(body.markAll) || !notificationId;
      const { unreadCount } = await markUserNotificationsReadInNeon(query, {
        userId: String(user.id),
        notificationId,
        markAll,
      });
      return jsonResponse(
        request,
        {
          ok: true,
          source: "neon",
          syncedAt: new Date().toISOString(),
          unreadCount,
        },
        200,
        NO_CACHE_HEADERS
      );
    }

    // Cross-Device Chart Drawings Persistence (GET / PUT / POST /api/terminal/drawings)
    if (rawPath === "/api/terminal/drawings" && method === "GET") {
      const user = await resolveAuthUser(request, env, query, undefined, { requireValidToken: true });
      if (!user) {
        return jsonResponse(
          request,
          { ok: false, error: "Authentication required to load chart drawings.", drawings: [] },
          401,
          NO_CACHE_HEADERS
        );
      }
      const symbol = url.searchParams.get("symbol") || "";
      const result = await getUserChartDrawingsFromNeon(query, {
        userProfile: {
          id: String(user.id),
          email: user.email,
          full_name: user.full_name,
        },
        symbol,
      });
      return jsonResponse(
        request,
        {
          ok: true,
          source: "neon",
          syncedAt: new Date().toISOString(),
          symbol: result.symbol,
          drawings: result.drawings,
          updatedAtMs: result.updatedAtMs,
          serverTime: Date.now(),
        },
        200,
        NO_CACHE_HEADERS
      );
    }

    if (rawPath === "/api/terminal/drawings" && (method === "PUT" || method === "POST")) {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body, { requireValidToken: true });
      if (!user) {
        return jsonResponse(
          request,
          { ok: false, error: "Authentication required to save chart drawings." },
          401,
          NO_CACHE_HEADERS
        );
      }
      try {
        const saved = await upsertUserChartDrawingsAtomic(runTx, {
          userProfile: {
            id: String(user.id),
            email: user.email,
            full_name: user.full_name,
          },
          symbol: typeof body.symbol === "string" ? body.symbol : "",
          drawings: body.drawings,
          updatedAtMs: body.updatedAtMs !== undefined ? Number(body.updatedAtMs) : Date.now(),
        });
        return jsonResponse(
          request,
          {
            ok: true,
            source: "neon",
            syncedAt: new Date().toISOString(),
            symbol: saved.symbol,
            drawings: saved.drawings,
            updatedAtMs: saved.updatedAtMs,
            serverTime: Date.now(),
          },
          200,
          NO_CACHE_HEADERS
        );
      } catch (err: any) {
        if (err instanceof LedgerBusinessError) {
          return jsonResponse(
            request,
            { ok: false, code: err.code, error: err.message },
            err.status,
            NO_CACHE_HEADERS
          );
        }
        return jsonResponse(
          request,
          { ok: false, error: err?.message || "Failed to save chart drawings." },
          500,
          NO_CACHE_HEADERS
        );
      }
    }

    if (rawPath === "/api/admin/announcements" && method === "GET") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(
          request,
          { ok: false, error: "Access Denied: Admin authorization required." },
          403,
          NO_CACHE_HEADERS
        );
      }
      const announcements = await listAdminAnnouncementsFromNeon(query);
      return jsonResponse(
        request,
        {
          ok: true,
          source: "neon",
          syncedAt: new Date().toISOString(),
          announcements,
        },
        200,
        NO_CACHE_HEADERS
      );
    }

    if (rawPath === "/api/admin/announcements" && method === "POST") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(
          request,
          { ok: false, error: "Access Denied: Admin authorization required." },
          403,
          NO_CACHE_HEADERS
        );
      }
      const body = await readJsonBody(request);
      const title = String(body.title || "").trim();
      const message = String(body.message || "").trim();
      if (!title || !message) {
        return jsonResponse(
          request,
          { ok: false, error: "Title and message are required." },
          400,
          NO_CACHE_HEADERS
        );
      }
      const announcement = await createAdminAnnouncementInNeon(query, {
        title,
        message,
        severity: body.severity,
        expiresAt: body.expires_at ?? body.expiresAt ?? null,
        adminEmail: String(adminUser.email || "admin"),
      });
      return jsonResponse(
        request,
        {
          ok: true,
          source: "neon",
          syncedAt: new Date().toISOString(),
          announcement,
        },
        201,
        NO_CACHE_HEADERS
      );
    }

    const adminAnnouncementIdMatch = rawPath.match(/^\/api\/admin\/announcements\/([^/]+)$/);
    if (adminAnnouncementIdMatch && method === "PATCH") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(
          request,
          { ok: false, error: "Access Denied: Admin authorization required." },
          403,
          NO_CACHE_HEADERS
        );
      }
      const annId = decodeURIComponent(adminAnnouncementIdMatch[1]);
      const body = await readJsonBody(request);
      const isActive =
        typeof body.is_active === "boolean"
          ? body.is_active
          : typeof body.isActive === "boolean"
          ? body.isActive
          : undefined;
      const expiresAt =
        body.expires_at !== undefined
          ? body.expires_at
          : body.expiresAt !== undefined
          ? body.expiresAt
          : undefined;
      const updated = await updateAdminAnnouncementInNeon(query, {
        id: annId,
        isActive,
        expiresAt,
      });
      if (!updated) {
        return jsonResponse(
          request,
          { ok: false, error: "Announcement not found." },
          404,
          NO_CACHE_HEADERS
        );
      }
      return jsonResponse(
        request,
        {
          ok: true,
          source: "neon",
          syncedAt: new Date().toISOString(),
          announcement: updated,
        },
        200,
        NO_CACHE_HEADERS
      );
    }

    if (adminAnnouncementIdMatch && method === "DELETE") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(
          request,
          { ok: false, error: "Access Denied: Admin authorization required." },
          403,
          NO_CACHE_HEADERS
        );
      }
      const annId = decodeURIComponent(adminAnnouncementIdMatch[1]);
      const deleted = await deleteAdminAnnouncementInNeon(query, annId);
      if (!deleted) {
        return jsonResponse(
          request,
          { ok: false, error: "Announcement not found." },
          404,
          NO_CACHE_HEADERS
        );
      }
      return jsonResponse(
        request,
        {
          ok: true,
          source: "neon",
          syncedAt: new Date().toISOString(),
          deleted: true,
        },
        200,
        NO_CACHE_HEADERS
      );
    }

    // -------------------------------------------------------------------------
    // Admin-Only Invisible Activity Watcher & Auto-Enforcement Endpoints
    // -------------------------------------------------------------------------
    if (rawPath === "/api/admin/activity-alerts" && method === "GET") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(
          request,
          { ok: false, error: "Access Denied: Admin authorization required." },
          403,
          NO_CACHE_HEADERS
        );
      }
      const urlObj = new URL(request.url);
      const rawStatus = String(urlObj.searchParams.get("status") || "all").trim().toLowerCase();
      const statusFilter: RiskFlagStatus | "all" =
        rawStatus === "open" ||
        rawStatus === "acknowledged" ||
        rawStatus === "resolved" ||
        rawStatus === "dismissed"
          ? rawStatus
          : "all";
      const includeRoutine = String(urlObj.searchParams.get("includeRoutine") || "0") === "1";
      const limit = Number(urlObj.searchParams.get("limit") || 80);

      const data = await listAdminActivityQueue(query, {
        statusFilter,
        includeRoutine,
        limit,
        env: { WATCHER_MODE: env.WATCHER_MODE, WATCHER_KILL_SWITCH: env.WATCHER_KILL_SWITCH },
      });
      return jsonResponse(
        request,
        {
          ok: true,
          source: "neon",
          syncedAt: new Date().toISOString(),
          ...data,
        },
        200,
        NO_CACHE_HEADERS
      );
    }

    if (rawPath === "/api/admin/activity-alerts/scan" && method === "POST") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(
          request,
          { ok: false, error: "Access Denied: Admin authorization required." },
          403,
          NO_CACHE_HEADERS
        );
      }
      const watcherEnv = {
        WATCHER_MODE: env.WATCHER_MODE,
        WATCHER_KILL_SWITCH: env.WATCHER_KILL_SWITCH,
      };
      const scan = await runDeterministicRiskScan(query, watcherEnv);
      const queue = await listAdminActivityQueue(query, {
        statusFilter: "all",
        includeRoutine: false,
        env: watcherEnv,
      });
      return jsonResponse(
        request,
        {
          ok: true,
          source: "neon",
          syncedAt: new Date().toISOString(),
          scan,
          ...queue,
        },
        200,
        NO_CACHE_HEADERS
      );
    }

    if (rawPath === "/api/admin/activity-alerts/config" && method === "POST") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(
          request,
          { ok: false, error: "Access Denied: Admin authorization required." },
          403,
          NO_CACHE_HEADERS
        );
      }
      const body = await readJsonBody(request);
      const mode =
        body.mode !== undefined ? normalizeWatcherMode(body.mode) : undefined;
      const killSwitch =
        typeof body.killSwitch === "boolean"
          ? body.killSwitch
          : typeof body.kill_switch === "boolean"
          ? body.kill_switch
          : undefined;
      if (mode === undefined && killSwitch === undefined) {
        return jsonResponse(
          request,
          { ok: false, error: "Provide mode ('FLAG_ONLY' | 'AUTO_BLOCK') or killSwitch (boolean)." },
          400,
          NO_CACHE_HEADERS
        );
      }
      const watcherEnv = {
        WATCHER_MODE: env.WATCHER_MODE,
        WATCHER_KILL_SWITCH: env.WATCHER_KILL_SWITCH,
      };
      const config = await updateWatcherConfig(query, {
        mode,
        killSwitch,
        adminUserId: String(adminUser.id || ""),
        adminEmail: String(adminUser.email || ""),
        env: watcherEnv,
      });
      return jsonResponse(
        request,
        {
          ok: true,
          config,
          syncedAt: new Date().toISOString(),
        },
        200,
        NO_CACHE_HEADERS
      );
    }

    if (rawPath === "/api/admin/activity-alerts/ai-triage" && method === "POST") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(
          request,
          { ok: false, error: "Access Denied: Admin authorization required." },
          403,
          NO_CACHE_HEADERS
        );
      }
      const watcherEnv = {
        WATCHER_MODE: env.WATCHER_MODE,
        WATCHER_KILL_SWITCH: env.WATCHER_KILL_SWITCH,
      };
      const queue = await listAdminActivityQueue(query, {
        statusFilter: "all",
        includeRoutine: false,
        limit: 80,
        env: watcherEnv,
      });
      const openFlags = queue.flags.filter(
        (f) => f.status === "open" || f.status === "acknowledged"
      );
      const aiRes = await runGeminiRiskFlagTriage(openFlags, env.GEMINI_API_KEY);
      if (!aiRes.ok) {
        return jsonResponse(
          request,
          { ok: false, error: aiRes.error },
          aiRes.status,
          NO_CACHE_HEADERS
        );
      }
      for (const item of aiRes.triage.items) {
        await query(
          `UPDATE risk_flags
              SET ai_summary = $2,
                  ai_recommended_action = $3,
                  ai_triaged_at = NOW(),
                  updated_at = NOW()
            WHERE id::text = $1`,
          [item.flagId, item.summary, item.recommendedAction]
        ).catch(() => {});
      }
      const refreshed = await listAdminActivityQueue(query, {
        statusFilter: "all",
        includeRoutine: false,
        limit: 80,
        env: watcherEnv,
      });
      return jsonResponse(
        request,
        {
          ok: true,
          triage: aiRes.triage,
          ...refreshed,
          syncedAt: new Date().toISOString(),
        },
        200,
        NO_CACHE_HEADERS
      );
    }

    const adminFlagStatusMatch = rawPath.match(/^\/api\/admin\/activity-alerts\/([^/]+)\/status$/);
    if (adminFlagStatusMatch && method === "POST") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(
          request,
          { ok: false, error: "Access Denied: Admin authorization required." },
          403,
          NO_CACHE_HEADERS
        );
      }
      const flagId = decodeURIComponent(adminFlagStatusMatch[1]).trim();
      const body = await readJsonBody(request);
      const nextStatus = String(body.status || "").trim().toLowerCase();
      if (!flagId || !["open", "acknowledged", "resolved", "dismissed"].includes(nextStatus)) {
        return jsonResponse(
          request,
          { ok: false, error: "Valid flagId and status are required." },
          400,
          NO_CACHE_HEADERS
        );
      }
      const updated = await updateRiskFlagStatus(query, {
        flagId,
        status: nextStatus as RiskFlagStatus,
        adminUserId: String(adminUser.id || ""),
        adminEmail: String(adminUser.email || ""),
      });
      if (!updated) {
        return jsonResponse(
          request,
          { ok: false, error: "Risk flag not found." },
          404,
          NO_CACHE_HEADERS
        );
      }
      return jsonResponse(
        request,
        { ok: true, flag: updated, syncedAt: new Date().toISOString() },
        200,
        NO_CACHE_HEADERS
      );
    }

    const adminEnforcementReleaseMatch = rawPath.match(
      /^\/api\/admin\/activity-alerts\/enforcements\/([^/]+)\/release$/
    );
    if (adminEnforcementReleaseMatch && method === "POST") {
      const adminUser = await resolveWorkerAdminUser(request, env, query);
      if (!adminUser) {
        return jsonResponse(
          request,
          { ok: false, error: "Access Denied: Admin authorization required." },
          403,
          NO_CACHE_HEADERS
        );
      }
      const enforcementId = decodeURIComponent(adminEnforcementReleaseMatch[1]).trim();
      const body = await readJsonBody(request);
      const released = await releaseWatcherEnforcement(query, {
        enforcementId,
        adminUserId: String(adminUser.id || ""),
        adminEmail: String(adminUser.email || ""),
        note: body.note ? String(body.note) : null,
      });
      if (!released) {
        return jsonResponse(
          request,
          { ok: false, error: "Active enforcement not found." },
          404,
          NO_CACHE_HEADERS
        );
      }
      return jsonResponse(
        request,
        { ok: true, enforcement: released, syncedAt: new Date().toISOString() },
        200,
        NO_CACHE_HEADERS
      );
    }

    return jsonResponse(
      request,
      { ok: false, error: `API endpoint not found: ${method} ${rawPath}`, code: "NOT_FOUND" },
      404
    );
  } catch (err: any) {
    if (err instanceof LedgerBusinessError) {
      return jsonResponse(
        request,
        {
          ok: false,
          code: err.code,
          error: err.message,
          ...(err.details || {}),
          timestamp: Date.now(),
        },
        err.status
      );
    }
    const safeErrMsg = redactDatabaseSecrets(String(err?.message || err || ""));
    console.error(`[Worker ${method} ${rawPath}] Error:`, safeErrMsg);
    const classified = classifyServerDatabaseError(err, databaseConfigured, {
      routePath: rawPath,
    });
    if (classified.status >= 500) {
      recordWatcherTransientServerError();
    }
    return jsonResponse(
      request,
      {
        ok: false,
        status:
          classified.code === "DATABASE_URL_MISSING"
            ? "database_not_configured"
            : classified.code === "DATABASE_CONNECTION_ERROR"
            ? "database_connection_error"
            : "error",
        code: classified.code,
        databaseConfigured: classified.databaseConfigured,
        error: classified.error,
        timestamp: Date.now(),
      },
      classified.status
    );
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const runtimeEnv: WorkerEnv = env && typeof env === "object" ? env : {};
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/") || url.pathname === "/api" || url.pathname === "/healthz") {
      return handleApiRequest(request, runtimeEnv);
    }
    if (runtimeEnv.ASSETS) {
      const assetRes = await runtimeEnv.ASSETS.fetch(request);
      const contentType = String(assetRes.headers.get("content-type") || "").toLowerCase();
      const hasAuth =
        Boolean(request.headers.get("Authorization")) ||
        String(request.headers.get("Cookie") || "").includes("bft_session=");
      const isAppRoute =
        url.pathname === "/" ||
        /^\/(dashboard|terminal|affiliate|profile|kyc|withdrawals|deposit|admin)(\/|$)/i.test(
          url.pathname
        );
      if (contentType.includes("text/html") || hasAuth || isAppRoute) {
        const headers = new Headers(assetRes.headers);
        headers.set("Cache-Control", NO_CACHE_HEADERS["Cache-Control"]);
        headers.set("Pragma", NO_CACHE_HEADERS.Pragma);
        headers.set("Expires", NO_CACHE_HEADERS.Expires);
        headers.set("Vary", NO_CACHE_HEADERS.Vary);
        return new Response(assetRes.body, {
          status: assetRes.status,
          statusText: assetRes.statusText,
          headers,
        });
      }
      return assetRes;
    }
    return new Response("Not Found", { status: 404 });
  },
};
