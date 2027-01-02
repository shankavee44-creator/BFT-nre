import type { Express, Request, Response } from "express";
import { verify as verifyTotp } from "otplib";
import {
  testAndInitNeonConnection,
  queryNeon,
  runNeonTransaction,
  isNeonDatabaseConfigured,
} from "./neonDb.ts";
import {
  checkActiveWatcherEnforcement,
  listAdminActivityQueue,
  monitorTradeExecutionSafe,
  recordActivityEventSafe,
  releaseWatcherEnforcement,
  runDeterministicRiskScan,
  updateRiskFlagStatus,
  updateWatcherConfig,
} from "./activityWatcherService.ts";
import { runGeminiRiskFlagTriage } from "./activityTriageGemini.ts";
import {
  NEUTRAL_USER_RESTRICTION_MESSAGE,
  extractNormalizedClientIp,
  normalizeWatcherMode,
  recordWatcherTransientServerError,
  type RiskFlagStatus,
} from "../utils/activityWatcher.ts";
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
} from "../utils/neonLedgerOperations.ts";
import { normalizeAffiliateCommissionSourceType } from "../utils/neonLedgerEngine.ts";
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
} from "../utils/neonUnifiedOperations.ts";
import { verifyTotpCode } from "../utils/neonUnifiedEngine.ts";
import { resolveAuthoritativeTradeEntryPrice } from "../utils/priceFeedEngine.ts";
import { NO_CACHE_HEADERS, isValidAccountLookupId, resolveAuthoritativeTwoFaFields } from "../utils/accountSync.ts";
import {
  SSE_REALTIME_HEADERS,
  buildAuthoritativeRealtimeSnapshot,
  diffRealtimeSnapshotDomains,
  formatSseFrame,
  type AuthoritativeRealtimeSnapshot,
} from "../utils/neonRealtimeSnapshot.ts";
import { mintUserRealtimeCapabilities } from "../utils/neonRealtimeBridge.ts";
import {
  buildReferralCookieHeader,
  ensureNeonReferralSchema,
  fetchAuthoritativeAffiliateDashboard,
  linkReferralEdgesTx,
  normalizeReferralCode,
  resolveReferralCodeInput,
} from "../utils/neonReferralOps.ts";
import {
  checkLandingAiRateLimit,
  extractLandingClientKey,
  sanitizeLandingAiInput,
} from "../utils/landingAiFaq.ts";
import { generateNodeLandingAiReply } from "./landingAiGemini.ts";
import {
  getAdminTraderInspectorDetailFromNeon,
  listAdminAffiliateSocialSubmissionsFromNeon,
  listAdminCountryManagerApplicationsFromNeon,
  listAdminTraderTradesFromNeon,
  listAdminTradersFromNeon,
  recordAdminAuditEvent,
  syncTraderNowPaymentsFromNeon,
  updateAdminCountryManagerApplicationInNeon,
} from "../utils/neonAdminOperations.ts";
import {
  classifyServerDatabaseError,
  redactDatabaseSecrets,
  resolveServerDatabaseUrlSync,
} from "../utils/serverDatabaseEnv.ts";
import {
  hashPasswordPbkdf2Node,
  verifyPasswordScrypt,
  createNeonSessionToken,
  verifyNeonSessionToken,
  revokeNeonSessionToken,
  formatNeonUserProfile,
  findNeonUser,
  ensureNeonUserProfile,
  updateNeonUserProfile,
  updateNeonUserTimezone,
  lockNeonUserProfile,
  getLatestNeonKycVerification,
  submitNeonKycVerification,
  getNeonAccountsForUser,
  updateNeonDemoBalance,
  createNeonFundedAccount,
  updateNeonAccountState,
  recordNeonTrade,
  settleNeonTrade,
  getNeonUserTrades,
  createNeonDeposit,
  getNeonUserDeposits,
  createNeonWithdrawal,
  getNeonUserWithdrawals,
  getNeonUserTransactions,
  resolveNeonAccountType,
} from "./neonRepository.ts";
import { validateDemoBalance } from "../utils/serverSharedHelpers.ts";
import { validateAndSanitizeKycSubmissionInput } from "../utils/kycVerification.ts";
import { isValidIanaTimezone, normalizeUserTimezone } from "../utils/timezonePreference.ts";
import { normalizeTradeDirection } from "../utils/tradeSettlementMath.ts";
import {
  buildWithdrawalSuccessNotificationPayload,
  createAdminAnnouncementInNeon,
  deleteAdminAnnouncementInNeon,
  insertUserNotificationIdempotent,
  listAdminAnnouncementsFromNeon,
  listMergedUserNotificationsFromNeon,
  markUserNotificationsReadInNeon,
  updateAdminAnnouncementInNeon,
} from "../utils/notificationCenter.ts";

function parseCookiesHeader(req: Request): Record<string, string> {
  const list: Record<string, string> = {};
  const rc = req.headers.cookie;
  if (!rc) return list;
  for (const cookie of rc.split(";")) {
    const parts = cookie.split("=");
    const key = parts.shift()?.trim();
    if (key) {
      try {
        list[key] = decodeURIComponent(parts.join("="));
      } catch {
        list[key] = parts.join("=");
      }
    }
  }
  return list;
}

function setSessionCookie(req: Request, res: Response, token: string, expiresAt: number) {
  const maxAgeSec = Math.max(60, Math.floor((expiresAt - Date.now()) / 1000));
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  const sameSite = isHttps ? "SameSite=None; Secure; Partitioned" : "SameSite=Lax";
  res.setHeader(
    "Set-Cookie",
    `bft_session=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; ${sameSite}`
  );
}

function clearSessionCookie(req: Request, res: Response) {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  const base = "bft_session=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly";
  if (isHttps) {
    res.setHeader("Set-Cookie", [
      `${base}; SameSite=None; Secure; Partitioned`,
      `${base}; SameSite=None; Secure`,
      `${base}; SameSite=Lax`,
    ]);
  } else {
    res.setHeader("Set-Cookie", [
      `${base}; SameSite=Lax`,
      `${base}; SameSite=None; Secure; Partitioned`,
    ]);
  }
}

function extractRequestSessionTokens(req: Request): {
  bearerToken: string | null;
  cookieToken: string | null;
} {
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() || null : null;
  const cookies = parseCookiesHeader(req);
  const cookieToken = cookies["bft_session"] ? String(cookies["bft_session"]).trim() || null : null;
  return { bearerToken, cookieToken };
}

async function resolveAuthenticatedNeonUser(
  req: Request,
  options?: { allowAutoProvision?: boolean; requireValidToken?: boolean }
): Promise<Record<string, any> | null> {
  const { bearerToken, cookieToken } = extractRequestSessionTokens(req);
  const candidateTokens = [bearerToken, cookieToken].filter(
    (t): t is string => Boolean(t && t.length > 0)
  );

  let tokenSub = "";
  let tokenEmail = "";

  for (const token of candidateTokens) {
    let decoded: ReturnType<typeof verifyNeonSessionToken> = null;
    try {
      decoded = verifyNeonSessionToken(token);
    } catch {
      decoded = null;
    }
    if (decoded) {
      const revoked = await isNeonUserSessionRevoked(queryNeon, token).catch(() => false);
      if (revoked) continue;
      tokenSub = decoded.sub || "";
      tokenEmail = decoded.email || "";
      const found = await findNeonUser({ userId: tokenSub, email: tokenEmail });
      if (found) return found;
    }
  }

  if (options?.requireValidToken) {
    return null;
  }

  const fallbackId = String(req.body?.userId || req.query?.userId || tokenSub || "").trim();
  const fallbackEmail = String(req.body?.email || req.query?.email || tokenEmail || "")
    .trim()
    .toLowerCase();

  if (fallbackId || fallbackEmail) {
    const found = await findNeonUser({ userId: fallbackId, email: fallbackEmail });
    if (found) return found;
    if (options?.allowAutoProvision && (fallbackEmail || fallbackId)) {
      return ensureNeonUserProfile({
        id: fallbackId || undefined,
        email: fallbackEmail || undefined,
        fullName: req.body?.fullName ? String(req.body.fullName) : undefined,
      });
    }
  }

  return null;
}

const ADMIN_EMAILS_SET = new Set([
  "shankavee44@gmail.com",
  "admin@bft.io",
  "viktor.v@quant-prop.io",
  "superadmin@bft.io",
]);

function getConfiguredAdminMasterKey(): string {
  return String(process.env.ADMIN_MASTER_KEY || "bft_admin_master_key_2026").trim();
}

function hasConfiguredAdminMasterKey(req?: Request): boolean {
  if (!req) return false;
  const headerKey = String(req.headers["x-admin-key"] || "").trim();
  const authHeader = req.headers.authorization;
  const bearer =
    authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const masterKey = getConfiguredAdminMasterKey();
  return Boolean(masterKey && (headerKey === masterKey || bearer === masterKey));
}

function isNeonAdminUser(user: Record<string, any> | null, req?: Request): boolean {
  if (hasConfiguredAdminMasterKey(req)) {
    return true;
  }
  if (!user) return false;
  if (Boolean(user.is_admin) || String(user.role || "").toLowerCase() === "admin") {
    return true;
  }
  return ADMIN_EMAILS_SET.has(String(user.email || "").trim().toLowerCase());
}

async function resolveAdminRequest(req: Request): Promise<Record<string, any> | null> {
  const hasMasterKey = hasConfiguredAdminMasterKey(req);
  let user: Record<string, any> | null = null;
  try {
    user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
  } catch (err) {
    if (!hasMasterKey) {
      throw err;
    }
    user = null;
  }
  if (!hasMasterKey && !isNeonAdminUser(user, req)) {
    return null;
  }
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

export function registerNeonRoutes(
  app: Express,
  deps: { marketEngine: { getPrice: (symbol: string) => number } }
) {
  // Prevent browser, proxy, and CDN caching of dynamic account/balance/auth/2FA/KYC/admin API responses
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", NO_CACHE_HEADERS["Cache-Control"]);
    res.setHeader("Pragma", NO_CACHE_HEADERS.Pragma);
    res.setHeader("Expires", NO_CACHE_HEADERS.Expires);
    res.vary("Cookie");
    res.vary("Authorization");

    const origJson = res.json.bind(res);
    res.json = (body: any) => {
      if (body && typeof body === "object" && !Array.isArray(body)) {
        const enriched = {
          ...body,
          ...(body.syncedAt ? {} : { syncedAt: new Date().toISOString() }),
          ...(body.source ? {} : { source: "neon" }),
        };
        return origJson(enriched);
      }
      return origJson(body);
    };
    next();
  });

  // 1. Health check (verifies live Neon PostgreSQL connectivity)
  app.get(["/api/health", "/healthz"], async (req, res) => {
    const databaseConfigured = isNeonDatabaseConfigured();
    try {
      const dbStatus = await testAndInitNeonConnection();
      const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https");
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
      const npConfig = resolveNowPaymentsRuntimeConfig({
        runtimeEnv: "node_express",
        rawApiKey: process.env.NOWPAYMENTS_API_KEY,
        rawIpnSecret: process.env.NOWPAYMENTS_IPN_SECRET || process.env.NOWPAYMENTS_IPN_SECRET_KEY,
        rawApiBaseUrl: process.env.NOWPAYMENTS_API_BASE_URL,
        rawAllowSandbox: process.env.NOWPAYMENTS_ALLOW_SANDBOX,
        rawLegacySandboxFlag: process.env.NOWPAYMENTS_SANDBOX,
        rawAppUrl: process.env.APP_URL,
        requestOrigin: host ? `${proto}://${host}` : null,
        rawCurrencyAllowlist: process.env.NOWPAYMENTS_CURRENCY_ALLOWLIST,
        rawCurrencyList: process.env.NOWPAYMENTS_CURRENCY_LIST,
        rawCurrencies: process.env.NOWPAYMENTS_CURRENCIES,
      });
      return res.status(200).json({
        ok: true,
        status: "healthy",
        databaseConfigured: true,
        nowpaymentsConfigured: npConfig.apiKeyConfigured,
        nowpaymentsIpnConfigured: npConfig.ipnSecretConfigured,
        nowpaymentsApiBaseUrl: npConfig.apiBaseUrl,
        nowpaymentsConfig: npConfig.diagnostics,
        database: "neon_postgresql",
        dbName: dbStatus.database,
        serverTime: dbStatus.serverTime,
        timestamp: Date.now(),
      });
    } catch (err: any) {
      const classified = classifyServerDatabaseError(err, databaseConfigured);
      return res.status(classified.status).json({
        ok: false,
        status:
          classified.code === "DATABASE_URL_MISSING"
            ? "database_not_configured"
            : "database_connection_error",
        code: classified.code,
        databaseConfigured: classified.databaseConfigured,
        error: classified.error,
        timestamp: Date.now(),
      });
    }
  });

  // 1b. Stateless Landing Page AI FAQ endpoint (zero DB access, no PII, rate-limited)
  app.options(["/api/landing-ai-chat", "/api/landing-ai-chat/"], (_req, res) => {
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(204).end();
  });
  app.post(["/api/landing-ai-chat", "/api/landing-ai-chat/"], async (req: Request, res: Response) => {
    res.set(NO_CACHE_HEADERS);
    const clientKey = extractLandingClientKey({
      get: (name: string) => {
        const val = req.headers[name.toLowerCase()];
        return Array.isArray(val) ? val[0] : val;
      },
    });
    const rate = checkLandingAiRateLimit(clientKey);
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: `Too many requests. Please try again in ${rate.retryAfterSec}s.`,
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const validated = sanitizeLandingAiInput(req.body);
    if (!validated.ok) {
      return res.status(validated.status).json({
        ok: false,
        error: validated.error,
      });
    }

    const result = await generateNodeLandingAiReply(validated.data);
    return res.status(200).json({
      ok: true,
      reply: result.reply,
      source: result.source,
      timestamp: new Date().toISOString(),
    });
  });
  app.all(["/api/landing-ai-chat", "/api/landing-ai-chat/"], (req: Request, res: Response) => {
    res.set(NO_CACHE_HEADERS);
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(405).json({
      ok: false,
      error: `Method ${req.method} not allowed on /api/landing-ai-chat. Use POST.`,
    });
  });

  // 2. Register with Email & Password (Neon user_profiles + default demo/self accounts)
  app.options(["/api/auth/register", "/api/auth/register/"], (_req, res) => {
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(204).end();
  });

  app.post(["/api/auth/register", "/api/auth/register/"], async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const fullName = String(body.fullName || body.full_name || body.name || "")
        .trim()
        .slice(0, 120);
      const rawReferral = body.referralCode ?? body.referral_code ?? null;
      const referralCode = resolveReferralCodeInput({
        bodyCode: rawReferral,
        cookieHeader: String(req.headers.cookie || ""),
      });
      const rememberMe = body.rememberMe !== false && body.remember_me !== false;

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ ok: false, error: "Valid email address is required." });
      }
      if (!password || password.length < 6) {
        return res
          .status(400)
          .json({ ok: false, error: "Password must be at least 6 characters." });
      }

      const existing = await findNeonUser({ email });
      if (existing && existing.password_hash) {
        return res.status(409).json({
          ok: false,
          error: "An account with this email already exists. Please sign in instead.",
        });
      }

      await ensureNeonReferralSchema(queryNeon);
      const passwordHash = hashPasswordPbkdf2Node(password);
      const { userRow, referralLinkResult } = await runNeonTransaction(async (txQuery) => {
        const createdRow = await ensureNeonUserProfile(
          {
            email,
            fullName: fullName || undefined,
            sponsorCode: referralCode,
            passwordHash,
          },
          txQuery
        );

        const linkRes = referralCode
          ? await linkReferralEdgesTx(txQuery, {
              newProfile: createdRow,
              referralCode,
              source: "register",
            })
          : { linked: false, referrerLegacyId: null, referrerUserId: null, edgesCreated: 0 };

        const resolvedRow =
          linkRes.linked && linkRes.referrerLegacyId && !createdRow.referred_by
            ? { ...createdRow, referred_by: linkRes.referrerLegacyId }
            : createdRow;

        return { userRow: resolvedRow, referralLinkResult: linkRes };
      });

      const { token, expiresAt } = createNeonSessionToken(
        String(userRow.id),
        String(userRow.email),
        rememberMe
      );
      setSessionCookie(req, res, token, expiresAt);
      await recordNeonUserSession(queryNeon, {
        userId: String(userRow.id),
        email: String(userRow.email),
        token,
        rememberMe,
        expiresAtMs: expiresAt,
        userAgent: String(req.headers["user-agent"] || ""),
      });

      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(userRow.id)),
        getNeonAccountsForUser(String(userRow.id), String(userRow.email)),
      ]);

      return res.status(201).json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        token,
        user: formatNeonUserProfile(userRow, latestKyc),
        accounts,
        referralLinked: referralLinkResult.linked,
      });
    } catch (err: any) {
      console.error(
        "[POST /api/auth/register] Neon error:",
        redactDatabaseSecrets(String(err?.message || err || ""))
      );
      const classified = classifyServerDatabaseError(err, isNeonDatabaseConfigured());
      return res.status(classified.status).json({
        ok: false,
        code: classified.code,
        databaseConfigured: classified.databaseConfigured,
        error: classified.error,
      });
    }
  });

  app.all(["/api/auth/register", "/api/auth/register/"], (req, res) => {
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(405).json({
      ok: false,
      error: `Method ${req.method} not allowed on /api/auth/register. Use POST with a JSON body.`,
    });
  });

  // 3. Sign In with Email & Password (Neon user_profiles)
  app.post(["/api/auth/login", "/api/auth/login/"], async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const rememberMe = body.rememberMe !== false && body.remember_me !== false;

      if (!email || !email.includes("@") || !password) {
        return res
          .status(400)
          .json({ ok: false, error: "Please enter a valid email and password." });
      }

      const existing = await findNeonUser({ email });
      if (!existing) {
        return res.status(401).json({
          ok: false,
          error: "Invalid email or password. Register a new account if you are new.",
        });
      }

      if (existing.password_hash) {
        const valid = verifyPasswordScrypt(password, existing.password_hash);
        if (!valid) {
          void recordActivityEventSafe(queryNeon, {
            userId: String(existing.id),
            userEmail: String(existing.email),
            eventType: "login_failed",
            summary: "Failed password sign-in attempt",
            metadata: { route: "/api/auth/login" },
          });
          return res.status(401).json({ ok: false, error: "Invalid email or password." });
        }
        if (existing.password_hash.startsWith("scrypt$")) {
          const upgradedHash = hashPasswordPbkdf2Node(password);
          await queryNeon(
            "UPDATE user_profiles SET password_hash = $1, updated_at = NOW() WHERE id = $2",
            [upgradedHash, existing.id]
          ).catch(() => {});
        }
      } else {
        // First password sign-in for a migrated profile without password_hash yet
        const hash = hashPasswordPbkdf2Node(password);
        await queryNeon(
          "UPDATE user_profiles SET password_hash = $1, updated_at = NOW() WHERE id = $2",
          [hash, existing.id]
        );
      }

      // Server-side 2FA enforcement using unified canonical state (`users` + `user_profiles`)
      const canonicalCheck = await queryNeon(
        "SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
        [String(existing.email)]
      ).catch(() => []);
      const loginTwoFa = resolveAuthoritativeTwoFaFields(existing, canonicalCheck[0] || null);
      const twoFaEnabled = loginTwoFa.two_fa_enabled;
      const twoFaSecret = String(canonicalCheck[0]?.two_fa_secret || existing.totp_secret || "").trim();
      if (twoFaEnabled && twoFaSecret) {
        const suppliedCode = String(
          body.twoFactorCode || body.totpCode || body.code || ""
        )
          .replace(/\D/g, "")
          .trim();
        if (!suppliedCode) {
          return res.status(401).json({
            ok: false,
            requires2FA: true,
            is2faRequired: true,
            code: "2FA_REQUIRED",
            error: "2FA verification code required.",
          });
        }
        const valid2fa = await verifyTotpCode(suppliedCode, twoFaSecret, 1);
        if (!valid2fa) {
          void recordActivityEventSafe(queryNeon, {
            userId: String(existing.id),
            userEmail: String(existing.email),
            eventType: "two_fa_failed",
            summary: "Failed 2FA code during sign-in",
            metadata: { route: "/api/auth/login" },
          });
          return res.status(401).json({
            ok: false,
            requires2FA: true,
            is2faRequired: true,
            code: "INVALID_2FA_CODE",
            error: "Invalid 6-digit 2FA verification code.",
          });
        }
      }

      const { token, expiresAt } = createNeonSessionToken(
        String(existing.id),
        String(existing.email),
        rememberMe
      );
      setSessionCookie(req, res, token, expiresAt);
      await recordNeonUserSession(queryNeon, {
        userId: String(existing.id),
        email: String(existing.email),
        token,
        rememberMe,
        expiresAtMs: expiresAt,
        userAgent: String(req.headers["user-agent"] || ""),
      });

      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(existing.id)),
        getNeonAccountsForUser(String(existing.id), String(existing.email)),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;

      const uaFingerprint = String(req.headers["user-agent"] || "").trim().slice(0, 120) || null;
      const loginIp = extractNormalizedClientIp({
        cfConnectingIp: String(req.headers["cf-connecting-ip"] || ""),
        xForwardedFor: String(req.headers["x-forwarded-for"] || ""),
        xRealIp: String(req.headers["x-real-ip"] || ""),
        remoteAddress: req.ip || req.socket?.remoteAddress || null,
      });
      void recordActivityEventSafe(queryNeon, {
        userId: String(existing.id),
        userEmail: String(existing.email),
        eventType: "login",
        fingerprint: uaFingerprint,
        clientIp: loginIp,
        summary: "User signed in",
        metadata: { route: "/api/auth/login", twoFaEnabled },
      });

      return res.json({
        ok: true,
        token,
        is2faRequired: false,
        user: formatNeonUserProfile(existing, latestKyc, authoritativeSelfBalance),
        accounts,
        twoFactor: loginTwoFa,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      console.error(
        "[POST /api/auth/login] Neon error:",
        redactDatabaseSecrets(String(err?.message || err || ""))
      );
      const classified = classifyServerDatabaseError(err, isNeonDatabaseConfigured());
      return res.status(classified.status).json({
        ok: false,
        code: classified.code,
        databaseConfigured: classified.databaseConfigured,
        error: classified.error,
      });
    }
  });

  // 4. Session Sync (Upserts user_profiles in Neon & returns full profile + accounts)
  app.post(["/api/auth/session", "/api/auth/session/"], async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const email = String(body.email || "").trim().toLowerCase();
      const fullName = String(body.name || body.fullName || body.full_name || "").trim();
      const userIdInput = body.userId ? String(body.userId).trim() : undefined;
      const rawReferral = body.referralCode ?? body.referral_code ?? null;
      const referralCode = rawReferral ? String(rawReferral).trim().toUpperCase() : null;
      const rememberMe = body.rememberMe !== false && body.remember_me !== false;

      if (!email || !email.includes("@")) {
        return res.status(400).json({ ok: false, error: "Valid email address is required." });
      }

      const userRow = await ensureNeonUserProfile({
        id: userIdInput,
        email,
        fullName: fullName || undefined,
        sponsorCode: referralCode,
      });

      const { token, expiresAt } = createNeonSessionToken(
        String(userRow.id),
        String(userRow.email),
        rememberMe
      );
      setSessionCookie(req, res, token, expiresAt);
      await recordNeonUserSession(queryNeon, {
        userId: String(userRow.id),
        email: String(userRow.email),
        token,
        rememberMe,
        expiresAtMs: expiresAt,
        userAgent: String(req.headers["user-agent"] || ""),
      });

      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(userRow.id)),
        getNeonAccountsForUser(String(userRow.id), String(userRow.email)),
      ]);

      return res.json({
        ok: true,
        token,
        user: formatNeonUserProfile(userRow, latestKyc),
        accounts,
      });
    } catch (err: any) {
      console.error("[POST /api/auth/session] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Session sync failed.",
      });
    }
  });

  // 5. Current Authenticated User & Accounts (Reads directly from Neon PostgreSQL)
  app.get(["/api/auth/me", "/api/session"], async (req, res) => {
    try {
      const { bearerToken, cookieToken } = extractRequestSessionTokens(req);
      const hasPresentedCredentials = Boolean(bearerToken || cookieToken);
      const userRow = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true,
      });
      if (!userRow) {
        if (cookieToken) {
          clearSessionCookie(req, res);
        }
        return res.status(hasPresentedCredentials ? 401 : 200).json({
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
        });
      }

      const fallbackTwoFa = resolveAuthoritativeTwoFaFields(userRow, null);
      const [latestKyc, accounts, twoFactor] = await Promise.all([
        getLatestNeonKycVerification(String(userRow.id)).catch(() => null),
        getNeonAccountsForUser(String(userRow.id), String(userRow.email)),
        readAuthoritativeTwoFaStatus(queryNeon, userRow).catch(() => fallbackTwoFa),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      const formattedUser = {
        ...formatNeonUserProfile(userRow, latestKyc, authoritativeSelfBalance),
        two_fa_enabled: twoFactor.two_fa_enabled,
        twoFactorEnabled: twoFactor.twoFactorEnabled,
        is2faEnabled: twoFactor.is2faEnabled,
        two_fa_configured: twoFactor.two_fa_configured,
        has2faSecret: twoFactor.hasSecret,
        two_fa_verified_at: twoFactor.two_fa_verified_at,
        twoFaVerifiedAt: twoFactor.twoFaVerifiedAt,
      };

      return res.json({
        ok: true,
        authenticated: true,
        user: formattedUser,
        accounts,
        twoFactor,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      const safeErr = redactDatabaseSecrets(String(err?.message || err || ""));
      console.error("[GET /api/auth/me] Neon error:", safeErr);
      const classified = classifyServerDatabaseError(err, isNeonDatabaseConfigured(), {
        routePath: req.path,
      });
      return res.status(classified.status).json({
        ok: false,
        code: classified.code,
        error: classified.error,
      });
    }
  });

  // 6. Logout (Revokes active bearer & cookie session tokens and expires HttpOnly cookie)
  app.post("/api/auth/logout", async (req, res) => {
    const { bearerToken, cookieToken } = extractRequestSessionTokens(req);
    if (bearerToken) {
      revokeNeonSessionToken(bearerToken);
      await revokeNeonUserSession(queryNeon, bearerToken);
    }
    if (cookieToken) {
      revokeNeonSessionToken(cookieToken);
      await revokeNeonUserSession(queryNeon, cookieToken);
    }
    clearSessionCookie(req, res);
    return res.json({ ok: true, authenticated: false, message: "Logged out successfully." });
  });

  // 7. Profile Update — writes directly to Neon `user_profiles` with UPSERT + RETURNING *
  app.post("/api/profile/update", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: true });
      if (!user) {
        return res.status(401).json({
          ok: false,
          error: "Unauthenticated: please sign in before updating your profile.",
        });
      }

      const body = req.body || {};
      const updatedRow = await updateNeonUserProfile({
        userId: String(user.id),
        email: String(user.email),
        fullName: body.fullName !== undefined ? String(body.fullName) : undefined,
        phone: body.phone !== undefined ? String(body.phone) : undefined,
        country: body.country !== undefined ? String(body.country) : undefined,
        timezone:
          body.timezone !== undefined && isValidIanaTimezone(body.timezone)
            ? String(body.timezone).trim()
            : undefined,
        address: body.address !== undefined ? String(body.address) : undefined,
        dateOfBirth: body.dateOfBirth !== undefined ? String(body.dateOfBirth) : undefined,
        telegramHandle:
          body.telegramHandle !== undefined ? String(body.telegramHandle) : undefined,
        avatarUrl:
          body.avatarUrl !== undefined
            ? body.avatarUrl === null
              ? null
              : String(body.avatarUrl)
            : undefined,
        detailsConfirmed:
          body.detailsConfirmed !== undefined ? Boolean(body.detailsConfirmed) : undefined,
        demoBalance:
          body.demoBalance !== undefined ? Number(body.demoBalance) : undefined,
        selfBalance:
          body.selfBalance !== undefined ? Number(body.selfBalance) : undefined,
        fundedBalance:
          body.fundedBalance !== undefined ? Number(body.fundedBalance) : undefined,
        onboardingCompleted:
          body.onboardingCompleted !== undefined
            ? Boolean(body.onboardingCompleted)
            : undefined,
      });

      const latestKyc = await getLatestNeonKycVerification(String(updatedRow.id));
      res.set(NO_CACHE_HEADERS);
      return res.json({
        ok: true,
        user: formatNeonUserProfile(updatedRow, latestKyc),
      });
    } catch (err: any) {
      console.error("[POST /api/profile/update] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to persist profile update to Neon PostgreSQL.",
      });
    }
  });

  // 7b. Profile Timezone Update (Always editable, synced to Neon `user_profiles.timezone`)
  const handleProfileTimezoneUpdate = async (req: Request, res: Response) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const user = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true,
      });
      if (!user) {
        return res.status(401).json({
          ok: false,
          error: "Authentication required to update timezone preference.",
        });
      }
      const rawTz = String(req.body?.timezone || "").trim();
      if (!isValidIanaTimezone(rawTz)) {
        return res.status(400).json({
          ok: false,
          code: "INVALID_TIMEZONE",
          error: "Please select a valid IANA timezone.",
        });
      }
      const updatedRow = await updateNeonUserTimezone(String(user.id), rawTz);
      const resolvedRow = updatedRow || { ...user, timezone: normalizeUserTimezone(rawTz) };
      const latestKyc = await getLatestNeonKycVerification(String(user.id));
      return res.json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        timezone: normalizeUserTimezone(resolvedRow.timezone),
        user: formatNeonUserProfile(resolvedRow, latestKyc),
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to save timezone preference.",
      });
    }
  };
  app.patch("/api/profile/timezone", handleProfileTimezoneUpdate);
  app.post("/api/profile/timezone", handleProfileTimezoneUpdate);

  // 7c. Cross-Device Chart Drawings & Annotations Persistence (per user + symbol)
  app.get("/api/terminal/drawings", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const user = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true,
      });
      if (!user) {
        return res.status(401).json({
          ok: false,
          error: "Authentication required to load chart drawings.",
          drawings: [],
        });
      }
      const symbol = typeof req.query?.symbol === "string" ? req.query.symbol : "";
      const result = await getUserChartDrawingsFromNeon(queryNeon, {
        userProfile: {
          id: String(user.id),
          email: user.email,
          full_name: user.full_name,
        },
        symbol,
      });
      return res.json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        symbol: result.symbol,
        drawings: result.drawings,
        updatedAtMs: result.updatedAtMs,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load chart drawings.",
        drawings: [],
      });
    }
  });

  const handleSaveTerminalDrawings = async (req: Request, res: Response) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const user = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true,
      });
      if (!user) {
        return res.status(401).json({
          ok: false,
          error: "Authentication required to save chart drawings.",
        });
      }
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const symbol = typeof body.symbol === "string" ? body.symbol : "";
      const drawings = body.drawings;
      const updatedAtMs =
        body.updatedAtMs !== undefined ? Number(body.updatedAtMs) : Date.now();
      const saved = await upsertUserChartDrawingsAtomic(runNeonTransaction, {
        userProfile: {
          id: String(user.id),
          email: user.email,
          full_name: user.full_name,
        },
        symbol,
        drawings,
        updatedAtMs,
      });
      return res.json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        symbol: saved.symbol,
        drawings: saved.drawings,
        updatedAtMs: saved.updatedAtMs,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
        });
      }
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to save chart drawings.",
      });
    }
  };
  app.put("/api/terminal/drawings", handleSaveTerminalDrawings);
  app.post("/api/terminal/drawings", handleSaveTerminalDrawings);

  // 8. Lock / Confirm Step 1 Personal Details -> `user_profiles.details_confirmed = TRUE`
  app.post("/api/profile/lock", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: true });
      if (!user) {
        return res.status(401).json({
          ok: false,
          error: "Unauthenticated: please sign in before confirming personal details.",
        });
      }

      const { fullName, address, dateOfBirth, country, phone, telegramHandle } = req.body || {};
      if (!fullName || !address || !dateOfBirth) {
        return res.status(400).json({
          ok: false,
          error: "Full Name, Address, Date of Birth, and Country are mandatory to confirm details.",
        });
      }

      const updatedRow = await lockNeonUserProfile({
        userId: String(user.id),
        email: String(user.email),
        fullName: String(fullName),
        address: String(address),
        dateOfBirth: String(dateOfBirth),
        country: country ? String(country) : "United States",
        phone: phone !== undefined ? String(phone) : undefined,
        telegramHandle: telegramHandle !== undefined ? String(telegramHandle) : undefined,
      });

      const latestKyc = await getLatestNeonKycVerification(String(updatedRow.id));
      return res.json({
        ok: true,
        user: formatNeonUserProfile(updatedRow, latestKyc),
        kycSubmission: latestKyc || null,
      });
    } catch (err: any) {
      console.error("[POST /api/profile/lock] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to confirm personal details in Neon PostgreSQL.",
      });
    }
  });

  // 9. Update Demo Balance -> `user_profiles.demo_balance` + `demo_accounts.balance`
  app.post("/api/profile/demo-balance", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: true });
      if (!user) {
        return res.status(401).json({ ok: false, error: "Unauthenticated" });
      }

      const validation = validateDemoBalance(req.body?.demoBalance);
      if (!validation.valid) {
        return res.status(400).json({ ok: false, error: validation.error });
      }

      const { userRow } = await updateNeonDemoBalance(String(user.id), validation.normalized);
      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(userRow.id)),
        getNeonAccountsForUser(String(userRow.id), String(userRow.email)),
      ]);
      const demoAccount = accounts.find((a) => a.tier === "demo") || null;
      return res.json({
        ok: true,
        demoBalance: validation.normalized,
        updatedBalance: validation.normalized,
        account: demoAccount,
        accounts,
        user: formatNeonUserProfile(userRow, latestKyc),
        serverTime: Date.now(),
      });
    } catch (err: any) {
      console.error("[POST /api/profile/demo-balance] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to update demo balance in Neon PostgreSQL.",
      });
    }
  });

  // 10. KYC Submission & Auto-Verify -> `kyc_verifications` + `user_profiles.kyc_status`
  const handleKycSubmission = async (req: Request, res: Response, forceVerify: boolean) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: true });
      if (!user) {
        return res.status(401).json({ ok: false, error: "Unauthenticated" });
      }

      const validation = validateAndSanitizeKycSubmissionInput(req.body || {}, user);
      if (!validation.ok) {
        return res.status(validation.status).json({
          ok: false,
          code: validation.status === 413 ? "PAYLOAD_TOO_LARGE" : "VALIDATION_ERROR",
          error: validation.error,
        });
      }

      const clean = validation.data;
      const targetStatus: "verified" = "verified";

      const { userRow, kycRow } = await submitNeonKycVerification({
        userId: String(user.id),
        email: String(user.email),
        fullName: clean.fullName,
        address: clean.address,
        dateOfBirth: clean.dateOfBirth || undefined,
        country: clean.country,
        docType: clean.docType,
        documentNumber: clean.documentNumber,
        frontDocumentUrl: clean.frontDocumentUrl,
        backDocumentUrl: clean.backDocumentUrl,
        selfieUrl: clean.selfieUrl,
        frontFileName: clean.frontFileName,
        backFileName: clean.backFileName,
        selfieFileName: clean.selfieFileName,
        autoVerified: true,
        status: targetStatus,
      });

      return res.json({
        ok: true,
        kycStatus: targetStatus,
        kycAutoVerified: true,
        user: formatNeonUserProfile(userRow, kycRow),
        kycSubmission: kycRow,
        message:
          "Identity verification completed automatically. Your account is now Verified and withdrawals are unlocked.",
      });
    } catch (err: any) {
      console.error(
        "[POST /api/kyc/submit] Neon error:",
        redactDatabaseSecrets(String(err?.message || err || ""))
      );
      const classified = classifyServerDatabaseError(err, isNeonDatabaseConfigured());
      return res.status(classified.status).json({
        ok: false,
        code: classified.code,
        databaseConfigured: classified.databaseConfigured,
        error: classified.error,
      });
    }
  };

  app.post("/api/kyc/submit", (req, res) => handleKycSubmission(req, res, false));
  app.post("/api/kyc/auto-verify", (req, res) => handleKycSubmission(req, res, true));

  app.get("/api/kyc/status", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const latestKyc = await getLatestNeonKycVerification(String(user.id));
      return res.json({
        ok: true,
        user: formatNeonUserProfile(user, latestKyc),
        kycSubmission: latestKyc || null,
      });
    } catch (err: any) {
      const classified = classifyServerDatabaseError(err, isNeonDatabaseConfigured());
      return res.status(classified.status === 503 ? 503 : 500).json({
        ok: false,
        code: classified.code,
        error:
          classified.status === 503
            ? classified.error
            : err?.message || "Failed to fetch KYC status from Neon PostgreSQL.",
      });
    }
  });

  // 11. Account & Accounts (Funded, Self-Funded, Demo — direct Neon read)
  app.get("/api/account", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const user = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true,
      });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const [latestKyc, accounts, twoFactor] = await Promise.all([
        getLatestNeonKycVerification(String(user.id)),
        getNeonAccountsForUser(String(user.id), String(user.email)),
        readAuthoritativeTwoFaStatus(queryNeon, user),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      const formattedUser = {
        ...formatNeonUserProfile(user, latestKyc, authoritativeSelfBalance),
        two_fa_enabled: twoFactor.two_fa_enabled,
        twoFactorEnabled: twoFactor.twoFactorEnabled,
        is2faEnabled: twoFactor.is2faEnabled,
        two_fa_configured: twoFactor.two_fa_configured,
        has2faSecret: twoFactor.hasSecret,
        two_fa_verified_at: twoFactor.two_fa_verified_at,
        twoFaVerifiedAt: twoFactor.twoFaVerifiedAt,
      };
      return res.json({
        ok: true,
        authenticated: true,
        user: formattedUser,
        accounts,
        twoFactor,
        syncedAt: new Date().toISOString(),
        source: "neon",
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load account from Neon PostgreSQL.",
      });
    }
  });

  app.get("/api/accounts", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(user.id)),
        getNeonAccountsForUser(String(user.id), String(user.email)),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      return res.json({
        ok: true,
        accounts,
        user: formatNeonUserProfile(user, latestKyc, authoritativeSelfBalance),
        syncedAt: new Date().toISOString(),
        source: "neon",
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load trading accounts from Neon PostgreSQL.",
      });
    }
  });

  app.get("/api/accounts/:id", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const targetId = String(req.params.id || "").trim();
      if (!isValidAccountLookupId(targetId)) {
        return res.status(400).json({
          ok: false,
          code: "INVALID_ACCOUNT_ID",
          error: "Invalid account ID format.",
        });
      }
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matched = accounts.find(
        (a) =>
          String(a.id || "").trim() === targetId ||
          (a.supabaseAccountId && String(a.supabaseAccountId).trim() === targetId) ||
          (a.loginId && String(a.loginId).trim() === targetId)
      );
      if (!matched) {
        return res.status(404).json({ ok: false, error: "Account not found." });
      }
      return res.json({
        ok: true,
        account: matched,
        syncedAt: new Date().toISOString(),
        source: "neon",
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Account lookup error." });
    }
  });

  app.put("/api/accounts/:id", async (req, res) => {
    try {
      const accountId = String(req.params.id || "").trim();
      if (!isValidAccountLookupId(accountId)) {
        return res.status(400).json({
          ok: false,
          code: "INVALID_ACCOUNT_ID",
          error: "Invalid account ID format.",
        });
      }
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const rawUpdated = await updateNeonAccountState(String(user.id), accountId, req.body || {});
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matched =
        accounts.find((a) => String(a.id) === String(rawUpdated?.id || accountId)) ||
        accounts.find((a) => String(a.id) === accountId) ||
        null;
      const updatedBalance =
        matched && typeof matched.currentBalance === "number"
          ? matched.currentBalance
          : rawUpdated?.balance !== undefined
          ? Number(rawUpdated.balance)
          : null;
      return res.json({
        ok: true,
        account: matched || rawUpdated,
        accounts,
        updatedBalance,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      console.error("[PUT /api/accounts/:id] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to update account state in Neon PostgreSQL.",
      });
    }
  });

  app.post("/api/accounts/deposit-personal", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const result = await recordDepositAtomic(runNeonTransaction, {
        userProfile: user,
        body: {
          ...(req.body || {}),
          accountType: "self_capital",
          currency: req.body?.currency || "USDT",
          network: req.body?.network || "TRC-20",
          status: "completed",
        },
        allowCompleted: true,
        minAmount: 10,
      });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const selfAccount = accounts.find((a) => a.tier === "personal") || null;
      return res.json({
        ok: true,
        deposit: result.deposit,
        walletTransaction: result.walletTransaction,
        account: selfAccount,
        accounts,
        creditedAmountUsdt: Number(result.deposit.amount),
        updatedBalance: result.updatedBalance ?? selfAccount?.currentBalance ?? null,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
          ...(err.details || {}),
        });
      }
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to credit personal deposit in Neon PostgreSQL.",
      });
    }
  });

  app.post(["/api/accounts/purchase-from-balance", "/api/funded/buy"], async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });

      const result = await purchaseLiveFundedFromSelfCapitalAtomic(runNeonTransaction, {
        userProfile: user,
        body: req.body || {},
      });

      const [freshUser, accounts] = await Promise.all([
        findNeonUser({ userId: String(user.id), email: String(user.email) }),
        getNeonAccountsForUser(String(user.id), String(user.email)),
      ]);
      const latestKyc = freshUser
        ? await getLatestNeonKycVerification(String(freshUser.id))
        : null;
      const createdAccount =
        accounts.find((a) => String(a.id) === String(result.fundedAccountId)) ||
        result.fundedMirror ||
        null;

      void recordActivityEventSafe(queryNeon, {
        userId: String(user.id),
        userEmail: String(user.email),
        eventType: "funded_purchased",
        summary: `Funded account purchased ($${Number(result.deductedAmount || 0).toFixed(2)})`,
        metadata: {
          fundedAccountId: result.fundedAccountId,
          deductedAmount: Number(result.deductedAmount || 0),
        },
      });

      return res.json({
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
        user: freshUser ? formatNeonUserProfile(freshUser, latestKyc, result.remainingSelfBalance) : undefined,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
          ...(err.details || {}),
        });
      }
      console.error("[POST /api/accounts/purchase-from-balance] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to purchase funded account from Self-Capital balance.",
      });
    }
  });

  // 12. Trades (Canonical `trades` + `trade_history` + strict `live_funded` rules + drawdown)
  app.post("/api/trades", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });

      const {
        id,
        accountId,
        asset,
        direction,
        strikePrice,
        investment,
        payoutPercentage,
        durationSeconds,
        expiryMode,
        expiry_mode,
        expiresAt,
        expires_at,
        endTime,
        accountTier,
        isPending,
      } = req.body || {};

      if (!accountId || !asset || !direction || !investment) {
        return res.status(400).json({ ok: false, error: "Missing required trade parameters." });
      }

      const tradeClientIp = extractNormalizedClientIp({
        cfConnectingIp: String(req.headers["cf-connecting-ip"] || ""),
        xForwardedFor: String(req.headers["x-forwarded-for"] || ""),
        xRealIp: String(req.headers["x-real-ip"] || ""),
        remoteAddress: req.ip || req.socket?.remoteAddress || null,
      });
      const tradeFingerprint = String(req.headers["user-agent"] || "").trim().slice(0, 120) || null;
      const normalizedDir = normalizeTradeDirection(direction);
      const safeDurationSec = Number(durationSeconds) || 30;

      // Server-side idempotent terminal/account enforcement check (neutral error, zero watcher leakage)
      const terminalEnf = await checkActiveWatcherEnforcement(queryNeon, {
        userId: String(user.id),
        userEmail: String(user.email),
        accountId: String(accountId),
        requiredScope: "terminal",
      });
      if (terminalEnf.blocked) {
        return res.set(NO_CACHE_HEADERS).status(403).json({
          ok: false,
          code: "ACCOUNT_RESTRICTED",
          error: NEUTRAL_USER_RESTRICTION_MESSAGE,
        });
      }

      const openServerNowMs = Date.now();
      const requestedStrike = Number(strikePrice);
      const executionPrice = resolveAuthoritativeTradeEntryPrice(
        String(asset),
        Number.isFinite(requestedStrike) && requestedStrike > 0
          ? requestedStrike
          : deps.marketEngine.getPrice(String(asset)),
        openServerNowMs
      );

      const parsedMartingaleMult = Number(process.env.FUNDED_MARTINGALE_MULTIPLIER);
      const martingaleMultiplierThreshold =
        Number.isFinite(parsedMartingaleMult) && parsedMartingaleMult > 1
          ? parsedMartingaleMult
          : undefined;

      let result: Awaited<ReturnType<typeof openTradeAtomic>>;
      try {
        result = await openTradeAtomic(runNeonTransaction, {
          userProfile: user,
          tradeId: id ? String(id) : null,
          accountId: String(accountId),
          accountTier: accountTier ? String(accountTier) : null,
          asset: String(asset),
          direction: normalizedDir,
          strikePrice: executionPrice,
          investment: Number(investment),
          payoutPercentage: Number(payoutPercentage) || 92,
          durationSeconds: safeDurationSec,
          expiryMode: expiryMode ?? expiry_mode ?? null,
          expiresAt: expiresAt ?? expires_at ?? endTime ?? null,
          isPending: Boolean(isPending),
          martingaleMultiplierThreshold,
          nowMs: openServerNowMs,
        });
      } catch (openErr: any) {
        if (
          openErr instanceof LedgerBusinessError &&
          /BREACH|MARTINGALE|HEDG|SUB_30|DURATION|SAME_ASSET|RISK_LIMIT|MAX_LOSS/i.test(openErr.code)
        ) {
          void monitorTradeExecutionSafe(queryNeon, {
            userId: String(user.id),
            userEmail: String(user.email),
            accountId: String(accountId),
            accountType: String(accountTier || "live_funded"),
            tradeId: String(id || `breach_${Date.now()}`),
            asset: String(asset),
            direction: normalizedDir,
            stake: Number(investment),
            durationSeconds: safeDurationSec,
            clientIp: tradeClientIp,
            fingerprint: tradeFingerprint,
            breachCodeFromLedger: openErr.code,
          });
        }
        throw openErr;
      }

      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matchedAccount = accounts.find((a) => a.id === result.resolvedAccountId) || null;

      void monitorTradeExecutionSafe(queryNeon, {
        userId: String(user.id),
        userEmail: String(user.email),
        accountId: result.resolvedAccountId || String(accountId),
        accountType: String(matchedAccount?.accountType || matchedAccount?.tier || accountTier || "demo"),
        tradeId: String((result.trade as any)?.id || id || ""),
        asset: String(asset),
        direction: normalizedDir,
        stake: Number(investment),
        durationSeconds: safeDurationSec,
        clientIp: tradeClientIp,
        fingerprint: tradeFingerprint,
      });

      return res.set(NO_CACHE_HEADERS).json({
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
        message: "Trade saved to Neon PostgreSQL.",
      });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.set(NO_CACHE_HEADERS).status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
          ...(err.details || {}),
        });
      }
      const safeErr = redactDatabaseSecrets(String(err?.message || err || ""));
      console.error("[POST /api/trades] Neon error:", safeErr);
      const classified = classifyServerDatabaseError(err, isNeonDatabaseConfigured(), {
        routePath: req.path,
      });
      if (classified.status >= 500) {
        recordWatcherTransientServerError();
      }
      return res.set(NO_CACHE_HEADERS).status(classified.status).json({
        ok: false,
        code: classified.code,
        error:
          classified.status === 503
            ? classified.error
            : "Failed to save trade. Please try again.",
      });
    }
  });

  app.post("/api/trades/settle", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });

      const tradeId = String(req.body?.tradeId || req.body?.id || "").trim();
      const closePrice = Number(req.body?.closePrice ?? 0);
      const statusOverride = req.body?.status ? String(req.body.status) : undefined;
      if (!tradeId) {
        return res.status(400).json({ ok: false, error: "Trade ID is required." });
      }

      const idempotencyKey = String(
        req.body?.idempotencyKey ||
          req.body?.idempotency_key ||
          req.headers["idempotency-key"] ||
          `settle:${tradeId}`
      ).trim();

      const result = await settleTradeAtomic(runNeonTransaction, {
        userProfile: user,
        tradeId,
        closePrice,
        statusOverride,
        applyHouseEdge: true,
        enforceExpiry: true,
        useSharedFeedAnchor: true,
        idempotencyKey,
      });

      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const settledTradeObj = result.trade as Record<string, any> | undefined;
      const resolvedId = result.resolvedAccountId || settledTradeObj?.accountId || settledTradeObj?.account_id;
      const matchedAccount = accounts.find((a) => a.id === resolvedId) || null;

      if (result.breached) {
        const settleClientIp = extractNormalizedClientIp({
          cfConnectingIp: String(req.headers["cf-connecting-ip"] || ""),
          xForwardedFor: String(req.headers["x-forwarded-for"] || ""),
          xRealIp: String(req.headers["x-real-ip"] || ""),
          remoteAddress: req.ip || req.socket?.remoteAddress || null,
        });
        void monitorTradeExecutionSafe(queryNeon, {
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
          fingerprint: String(req.headers["user-agent"] || "").trim().slice(0, 120) || null,
          breachCodeFromLedger: String(result.breachCode || "MAX_LOSS_LIMIT_12"),
        });
      }

      // Strictly non-blocking post-settlement log (never inside settlement transaction or math)
      void recordActivityEventSafe(queryNeon, {
        userId: String(user.id),
        userEmail: String(user.email),
        eventType: "trade_settled",
        summary: `Trade ${tradeId} settled (${String(settledTradeObj?.status || "closed")})`,
        metadata: {
          tradeId,
          outcome: settledTradeObj?.status || null,
          accountId: resolvedId || null,
        },
      });

      return res.set(NO_CACHE_HEADERS).json({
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
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.set(NO_CACHE_HEADERS).status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
          ...(err.details || {}),
        });
      }
      const safeErr = redactDatabaseSecrets(String(err?.message || err || ""));
      console.error("[POST /api/trades/settle] Neon error:", safeErr);
      const classified = classifyServerDatabaseError(err, isNeonDatabaseConfigured(), {
        routePath: req.path,
      });
      return res.set(NO_CACHE_HEADERS).status(classified.status).json({
        ok: false,
        code: classified.code,
        error:
          classified.status === 503
            ? classified.error
            : "Failed to settle trade. Please try again.",
      });
    }
  });

  app.get("/api/trades", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) {
        return res.status(200).json({
          ok: true,
          source: "neon",
          syncedAt: new Date().toISOString(),
          trades: [],
        });
      }
      await settleExpiredTradesForUserAtomic(queryNeon, runNeonTransaction, user).catch(() => null);
      const accountId = req.query.accountId ? String(req.query.accountId).trim() : undefined;
      const trades = await listUserTradesFromNeon(queryNeon, user, accountId);
      return res.set(NO_CACHE_HEADERS).json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        trades,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      const safeErr = redactDatabaseSecrets(String(err?.message || err || ""));
      console.error("[GET /api/trades] Neon error:", safeErr);
      const classified = classifyServerDatabaseError(err, isNeonDatabaseConfigured(), {
        routePath: req.path,
      });
      return res.set(NO_CACHE_HEADERS).status(classified.status).json({
        ok: false,
        code: classified.code,
        error:
          classified.status === 503
            ? classified.error
            : "Failed to load trade history. Please try again.",
      });
    }
  });

  // 13. Withdrawals, Deposits & Transaction History
  app.get("/api/withdrawals", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.json({ ok: true, withdrawals: [] });
      const withdrawals = await getNeonUserWithdrawals(String(user.id));
      return res.json({ ok: true, withdrawals });
    } catch (err: any) {
      const classified = classifyServerDatabaseError(err, isNeonDatabaseConfigured());
      return res.status(classified.status === 503 ? 503 : 500).json({
        ok: false,
        code: classified.code,
        error:
          classified.status === 503
            ? classified.error
            : err?.message || "Failed to load withdrawals from Neon PostgreSQL.",
      });
    }
  });

  app.post("/api/withdrawals", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });

      const wdAccountId = String(req.body?.accountId || "").trim();
      const wdClientIp = extractNormalizedClientIp({
        cfConnectingIp: String(req.headers["cf-connecting-ip"] || ""),
        xForwardedFor: String(req.headers["x-forwarded-for"] || ""),
        xRealIp: String(req.headers["x-real-ip"] || ""),
        remoteAddress: req.ip || req.socket?.remoteAddress || null,
      });
      const wdFingerprint = String(req.headers["user-agent"] || "").trim().slice(0, 120) || null;

      // Server-side idempotent payout/account enforcement check (neutral error, zero watcher leakage)
      const payoutEnf = await checkActiveWatcherEnforcement(queryNeon, {
        userId: String(user.id),
        userEmail: String(user.email),
        accountId: wdAccountId || null,
        requiredScope: "payout",
      });
      if (payoutEnf.blocked) {
        return res.set(NO_CACHE_HEADERS).status(403).json({
          ok: false,
          code: "ACCOUNT_RESTRICTED",
          error: NEUTRAL_USER_RESTRICTION_MESSAGE,
        });
      }

      const headerIdemp = req.headers["x-idempotency-key"];
      const wdResult = await createWithdrawalAtomic(runNeonTransaction, {
        userProfile: user,
        accountId: wdAccountId,
        accountTypeHint: req.body?.accountTier || req.body?.accountType,
        amount: Number(req.body?.amount),
        walletAddress: String(req.body?.walletAddress || req.body?.purseAddress || "").trim(),
        twoFactorCode: req.body?.twoFactorCode ? String(req.body.twoFactorCode).trim() : null,
        idempotencyKey:
          req.body?.idempotencyKey
            ? String(req.body.idempotencyKey).trim()
            : typeof headerIdemp === "string"
            ? headerIdemp.trim()
            : null,
      });

      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matchedAccount = accounts.find((a) => a.id === wdResult.resolvedAccountId) || null;

      void recordActivityEventSafe(queryNeon, {
        userId: String(user.id),
        userEmail: String(user.email),
        eventType: "withdrawal_requested",
        clientIp: wdClientIp,
        fingerprint: wdFingerprint,
        summary: `Withdrawal requested ($${Number(req.body?.amount || 0).toFixed(2)})`,
        metadata: {
          amount: Number(req.body?.amount || 0),
          companySplitAmount: wdResult.companySplitAmount || 0,
          accountId: wdResult.resolvedAccountId || wdAccountId || null,
        },
      });

      return res.json({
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
      });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
        });
      }
      console.error("[POST /api/withdrawals] Neon error:", err?.message || err);
      const statusCode = /insufficient|not found|must be greater/i.test(String(err?.message || ""))
        ? 400
        : 500;
      return res.status(statusCode).json({
        ok: false,
        error: err?.message || "Failed to record withdrawal in Neon PostgreSQL.",
      });
    }
  });

  app.post(["/api/withdrawals/cancel", "/functions/v1/api/withdrawals/cancel"], async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const withdrawalId = String(req.body?.withdrawalId || "").trim();
      if (!withdrawalId) {
        return res.status(400).json({ ok: false, error: "Missing withdrawal ID." });
      }
      const cancelResult = await cancelWithdrawalAtomic(runNeonTransaction, {
        userId: String(user.id),
        withdrawalId,
      });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matchedAccount =
        accounts.find((a) => a.id === cancelResult.withdrawal?.account_id) || null;
      return res.json({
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
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
        });
      }
      return res.status(400).json({
        ok: false,
        error: err?.message || "Failed to cancel withdrawal.",
      });
    }
  });

  app.post("/api/deposit/submit", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const isAdminCaller = isNeonAdminUser(user, req);
      const result = await recordDepositAtomic(runNeonTransaction, {
        userProfile: user,
        body: req.body || {},
        allowCompleted: isAdminCaller,
        minAmount: 1,
      });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      void recordActivityEventSafe(queryNeon, {
        userId: String(user.id),
        userEmail: String(user.email),
        eventType: "deposit_submitted",
        summary: `Deposit submitted ($${Number(req.body?.amount || 0).toFixed(2)})`,
        metadata: {
          amount: Number(req.body?.amount || 0),
          depositId: result.deposit?.id || null,
        },
      });

      return res.status(201).json({
        ok: true,
        deposit: result.deposit,
        walletTransaction: result.walletTransaction,
        accounts,
        updatedBalance: result.updatedBalance,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
          ...(err.details || {}),
        });
      }
      console.error("[POST /api/deposit/submit] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to record deposit in Neon PostgreSQL.",
      });
    }
  });

  app.get(
    ["/api/deposit/history", "/api/deposits/history", "/api/deposits/nowpayments/history"],
    async (req, res) => {
      res.set(NO_CACHE_HEADERS);
      try {
        const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
        if (!user) {
          return res.status(401).json({
            ok: false,
            source: "neon",
            syncedAt: new Date().toISOString(),
            error: "Unauthenticated",
            deposits: [],
          });
        }
        const shouldSync = String(req.query.sync || "") !== "0";
        let syncSummary = { syncedCount: 0, updatedCount: 0, creditedCount: 0 };
        if (shouldSync && process.env.NOWPAYMENTS_API_KEY) {
          syncSummary = await syncPendingNowPaymentsDepositsForUser(
            queryNeon,
            runNeonTransaction,
            user,
            process.env.NOWPAYMENTS_API_KEY
          ).catch(() => syncSummary);
        }
        const isNowPaymentsRoute = req.path === "/api/deposits/nowpayments/history";
        const providerQuery = String(req.query.provider || "").trim().toLowerCase();
        const deposits = await listUserDepositsFromNeon(
          queryNeon,
          user,
          isNowPaymentsRoute || providerQuery === "nowpayments"
            ? { provider: "nowpayments" }
            : undefined
        );
        return res.json({
          ok: true,
          source: "neon",
          syncedAt: new Date().toISOString(),
          sync: syncSummary,
          deposits,
          serverTime: Date.now(),
        });
      } catch (err: any) {
        console.error("[GET /api/deposits/history] Neon error:", err?.message || err);
        return res.status(500).json({
          ok: false,
          source: "neon",
          syncedAt: new Date().toISOString(),
          error: err?.message || "Failed to load deposit history from Neon PostgreSQL.",
        });
      }
    }
  );

  app.get("/api/deposits/sync", async (req, res) => {
    res.set(NO_CACHE_HEADERS);
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) {
        return res.status(401).json({
          ok: false,
          source: "neon",
          syncedAt: new Date().toISOString(),
          error: "Unauthenticated",
          deposits: [],
        });
      }
      const syncResult = await syncPendingNowPaymentsDepositsForUser(
        queryNeon,
        runNeonTransaction,
        user,
        process.env.NOWPAYMENTS_API_KEY || null
      ).catch((err: any) => ({
        syncedCount: 0,
        updatedCount: 0,
        creditedCount: 0,
        errors: [err?.message || "sync_failed"],
      }));
      const [deposits, accounts] = await Promise.all([
        listUserDepositsFromNeon(queryNeon, user),
        getNeonAccountsForUser(String(user.id), String(user.email)),
      ]);
      return res.json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        sync: syncResult,
        deposits,
        accounts,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      console.error("[GET /api/deposits/sync] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        source: "neon",
        syncedAt: new Date().toISOString(),
        error: err?.message || "Failed to sync NOWPayments deposits.",
      });
    }
  });

  app.get("/api/transactions", async (req, res) => {
    res.set(NO_CACHE_HEADERS);
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) {
        return res.status(401).json({
          ok: false,
          source: "neon",
          syncedAt: new Date().toISOString(),
          error: "Unauthenticated",
          transactions: [],
        });
      }
      const filterType = req.query.type ? String(req.query.type) : undefined;
      const transactions = await listUnifiedPaymentHistoryFromNeon(queryNeon, user, filterType);
      return res.json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        transactions,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        source: "neon",
        syncedAt: new Date().toISOString(),
        error: err?.message || "Failed to load transaction history from Neon PostgreSQL.",
      });
    }
  });

  app.get(["/api/purchases", "/api/orders"], async (req, res) => {
    res.set(NO_CACHE_HEADERS);
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const purchases = await listUserPurchasesFromNeon(queryNeon, user);
      return res.json({
        ok: true,
        purchases,
        source: "neon",
        syncedAt: new Date().toISOString(),
        serverTime: Date.now(),
      });
    } catch (err: any) {
      console.error("[GET /api/purchases] Neon error:", err?.message || err);
      return res.json({
        ok: true,
        purchases: [],
        source: "neon",
        syncedAt: new Date().toISOString(),
        serverTime: Date.now(),
      });
    }
  });

  // 13b. NOWPayments Invoice Creation, Status Reconciliation & HMAC-SHA512 IPN Webhook
  app.post(
    [
      "/api/deposits/nowpayments",
      "/api/nowpayments/create-payment",
      "/api/nowpayments/payment",
      "/api/nowpayments/create",
      "/api/payment",
    ],
    async (req, res) => {
      res.set(NO_CACHE_HEADERS);
      try {
        const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
        if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
        const body = req.body || {};
        const amountUsd = Number(body.amount ?? body.price_amount ?? body.amountUsd);
        const payCurrency = String(
          body.pay_currency || body.payCurrency || body.currency || "usdttrc20"
        ).trim();
        const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https");
        const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
        const npConfig = resolveNowPaymentsRuntimeConfig({
          runtimeEnv: "node_express",
          rawApiKey: process.env.NOWPAYMENTS_API_KEY,
          rawIpnSecret: process.env.NOWPAYMENTS_IPN_SECRET || process.env.NOWPAYMENTS_IPN_SECRET_KEY,
          rawApiBaseUrl: process.env.NOWPAYMENTS_API_BASE_URL,
          rawAllowSandbox: process.env.NOWPAYMENTS_ALLOW_SANDBOX,
          rawLegacySandboxFlag: process.env.NOWPAYMENTS_SANDBOX,
          rawAppUrl: process.env.APP_URL,
          requestOrigin: host ? `${proto}://${host}` : null,
          rawCurrencyAllowlist: process.env.NOWPAYMENTS_CURRENCY_ALLOWLIST,
          rawCurrencyList: process.env.NOWPAYMENTS_CURRENCY_LIST,
          rawCurrencies: process.env.NOWPAYMENTS_CURRENCIES,
        });
        const result = await createNowPaymentsInvoiceAtomic(runNeonTransaction, {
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
          runtimeEnv: "node_express",
          rawApiBaseUrlCustom: npConfig.rawApiBaseUrlCustom,
          currencyAllowlist: npConfig.currencyAllowlist,
        });
        return res.status(201).json({
          ...result,
          source: "neon",
          syncedAt: new Date().toISOString(),
          serverTime: Date.now(),
        });
      } catch (err: any) {
        if (err instanceof LedgerBusinessError) {
          if (err.status === 422) {
            console.error(
              "[Express POST /api/deposits/nowpayments] 422 diagnostic",
              JSON.stringify({
                runtimeEnv: "node_express",
                status: 422,
                code: err.code,
                source: err.details?.source || "upstream_nowpayments",
                upstreamStatus: err.details?.upstreamStatus ?? null,
                upstreamCode: err.details?.upstreamCode ?? null,
                upstreamMessage: err.details?.upstreamMessage
                  ? sanitizeNowPaymentsLogText(String(err.details.upstreamMessage), process.env.NOWPAYMENTS_API_KEY)
                  : null,
                apiMode: err.details?.apiMode || "production",
                payCurrency: err.details?.payCurrency || null,
                currencySource: err.details?.currencySource || null,
                message: sanitizeNowPaymentsLogText(err.message, process.env.NOWPAYMENTS_API_KEY),
              })
            );
          } else if (err.status >= 500) {
            console.error(
              "[Express POST /api/deposits/nowpayments] 5xx diagnostic",
              JSON.stringify({
                runtimeEnv: "node_express",
                status: err.status,
                code: err.code,
                source: err.details?.source || "upstream_nowpayments",
                failureCategory: err.details?.failureCategory || "upstream_status",
                upstreamStatus: err.details?.upstreamStatus ?? null,
                apiMode: err.details?.apiMode || "production",
                payCurrency: err.details?.payCurrency || null,
                message: sanitizeNowPaymentsLogText(err.message, process.env.NOWPAYMENTS_API_KEY),
              })
            );
          }
          return res.status(err.status).json({
            ok: false,
            code: err.code,
            message: err.message,
            error: err.message,
            upstreamStatus: err.details?.upstreamStatus ?? null,
            ...(err.details || {}),
          });
        }
        const safeErrMsg = sanitizeNowPaymentsLogText(
          String(err?.message || err || "Unknown server/DB error"),
          process.env.NOWPAYMENTS_API_KEY
        );
        console.error(
          "[Express POST /api/deposits/nowpayments] 503 worker/DB diagnostic",
          JSON.stringify({
            runtimeEnv: "node_express",
            status: 503,
            code: "NOWPAYMENTS_UNAVAILABLE",
            failureCategory: "worker_db_error",
            errorName: String(err?.name || "Error"),
            error: safeErrMsg,
          })
        );
        return res.status(503).json({
          ok: false,
          code: "NOWPAYMENTS_UNAVAILABLE",
          failureCategory: "worker_db_error",
          error: "Unable to create NOWPayments deposit address right now. Please try again.",
        });
      }
    }
  );

  app.get("/api/nowpayments/payment-status/:paymentId", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const paymentId = String(req.params.paymentId || "").trim();
      const invRows = await queryNeon(
        `SELECT * FROM nowpayments_invoices
         WHERE (payment_id = $1 OR order_id = $1)
           AND (legacy_user_id = $2 OR user_id IN (SELECT id FROM users WHERE LOWER(email) = LOWER($3)))
         LIMIT 1`,
        [paymentId, String(user.id), String(user.email || "")]
      ).catch(() => []);
      if (!invRows[0]) {
        return res.status(404).json({ ok: false, error: "Invoice not found." });
      }
      let inv = invRows[0];
      const apiKey = String(process.env.NOWPAYMENTS_API_KEY || "").trim();
      const allowSandbox = /^(1|true|yes)$/i.test(String(process.env.NOWPAYMENTS_ALLOW_SANDBOX || ""));
      const npApiBaseUrl = resolveNowPaymentsApiBaseUrl(process.env.NOWPAYMENTS_API_BASE_URL, {
        allowSandbox,
      });
      if (apiKey && inv.is_live_invoice && inv.payment_status !== "finished" && inv.payment_status !== "failed") {
        try {
          const controller = new AbortController();
          const t = setTimeout(() => controller.abort(), 8000);
          const npRes = await fetch(`${npApiBaseUrl}/payment/${encodeURIComponent(String(inv.payment_id))}`, {
            headers: { "x-api-key": apiKey },
            signal: controller.signal,
          });
          clearTimeout(t);
          if (npRes.ok) {
            const npData = await npRes.json();
            await processNowPaymentsWebhookOrStatusAtomic(runNeonTransaction, {
              payload: npData,
              requireValidSignature: false,
            });
            const refreshed = await queryNeon("SELECT * FROM nowpayments_invoices WHERE id = $1::uuid LIMIT 1", [inv.id]);
            if (refreshed[0]) inv = refreshed[0];
          }
        } catch {
          // Return persisted DB invoice state on transient gateway errors
        }
      }
      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(user.id)),
        getNeonAccountsForUser(String(user.id), String(user.email)),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      return res.json({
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
        user: formatNeonUserProfile(user, latestKyc, authoritativeSelfBalance),
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch payment status." });
    }
  });

  app.post(["/api/webhooks/nowpayments", "/api/nowpayments/ipn", "/api/ipn"], async (req, res) => {
    res.set(NO_CACHE_HEADERS);
    try {
      const sigHeader = String(req.headers["x-nowpayments-sig"] || "").trim();
      const payload = req.body && typeof req.body === "object" ? req.body : {};
      const ipnSecret =
        process.env.NOWPAYMENTS_IPN_SECRET || process.env.NOWPAYMENTS_IPN_SECRET_KEY || null;
      const result = await processNowPaymentsWebhookOrStatusAtomic(runNeonTransaction, {
        payload,
        signatureHeader: sigHeader,
        ipnSecret,
        requireValidSignature: true,
      });
      return res.json({
        ...result,
        source: "neon",
        syncedAt: new Date().toISOString(),
        serverTime: Date.now(),
      });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      console.error("[POST /api/webhooks/nowpayments] Error:", err?.message || err);
      return res.status(500).json({ ok: false, error: err?.message || "IPN processing error." });
    }
  });

  // 13c. Bonus Credits (`BFT100`)
  app.post("/api/bonus/claim", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const result = await claimBonusAtomic(runNeonTransaction, {
        userProfile: user,
        bonusCode: String(req.body?.bonusCode || req.body?.code || "BFT100"),
        depositAmount: Number(req.body?.depositAmount ?? req.body?.amount ?? 0),
      });
      return res.json({ ...result, serverTime: Date.now() });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to claim bonus." });
    }
  });

  app.get("/api/bonus/history", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated", bonuses: [] });
      const bonuses = await queryNeon(
        `SELECT bh.* FROM bonus_history bh
         LEFT JOIN users u ON u.id = bh.user_id
         WHERE bh.legacy_user_id = $1 OR LOWER(COALESCE(u.email, '')) = LOWER($2)
         ORDER BY bh.created_at DESC LIMIT 50`,
        [String(user.id), String(user.email || "")]
      ).catch(() => []);
      return res.json({ ok: true, bonuses, serverTime: Date.now() });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load bonus history." });
    }
  });

  // 13d. Server-Side RFC-6238 TOTP 2FA Routes
  app.get("/api/2fa/status", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true,
      });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const twoFactor = await readAuthoritativeTwoFaStatus(queryNeon, user);
      return res.json({
        ok: true,
        ...twoFactor,
        twoFactor,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load 2FA status." });
    }
  });

  app.post("/api/2fa/generate", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const result = await setupUser2faAtomic(runNeonTransaction, user);
      const [freshUser, latestKyc, accounts] = await Promise.all([
        findNeonUser({ userId: String(user.id), email: String(user.email) }),
        getLatestNeonKycVerification(String(user.id)),
        getNeonAccountsForUser(String(user.id), String(user.email)),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      return res.json({
        ...result,
        user: formatNeonUserProfile(freshUser || user, latestKyc, authoritativeSelfBalance),
        serverTime: Date.now(),
      });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to generate 2FA secret." });
    }
  });

  app.post("/api/2fa/verify", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const result = await verifyAndEnable2faAtomic(runNeonTransaction, {
        userProfile: user,
        code: String(req.body?.code || req.body?.token || ""),
      });
      const [freshUser, latestKyc, accounts] = await Promise.all([
        findNeonUser({ userId: String(user.id), email: String(user.email) }),
        getLatestNeonKycVerification(String(user.id)),
        getNeonAccountsForUser(String(user.id), String(user.email)),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      return res.json({
        ...result,
        user: formatNeonUserProfile(freshUser || user, latestKyc, authoritativeSelfBalance),
        accounts,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to verify 2FA code." });
    }
  });

  app.post("/api/2fa/disable", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const result = await disableUser2faAtomic(runNeonTransaction, {
        userProfile: user,
        code: req.body?.code ? String(req.body.code) : null,
      });
      const [freshUser, latestKyc, accounts] = await Promise.all([
        findNeonUser({ userId: String(user.id), email: String(user.email) }),
        getLatestNeonKycVerification(String(user.id)),
        getNeonAccountsForUser(String(user.id), String(user.email)),
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      return res.json({
        ...result,
        user: formatNeonUserProfile(freshUser || user, latestKyc, authoritativeSelfBalance),
        accounts,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to disable 2FA." });
    }
  });

  app.post("/api/2fa/validate", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, isValid: false, error: "Unauthenticated" });
      const canonicalCheck = await queryNeon(
        "SELECT two_fa_secret FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
        [String(user.email || "")]
      ).catch(() => []);
      const secret = String(canonicalCheck[0]?.two_fa_secret || user.totp_secret || "").trim();
      if (!secret) {
        return res.json({ ok: false, isValid: false, error: "2FA is not configured for this account." });
      }
      const valid = await verifyTotpCode(String(req.body?.code || req.body?.token || ""), secret, 1);
      if (!valid) {
        void recordActivityEventSafe(queryNeon, {
          userId: String(user.id),
          userEmail: String(user.email),
          eventType: "two_fa_failed",
          summary: "Failed 2FA verification check",
          metadata: { route: "/api/2fa/validate" },
        });
      }
      return res.json({
        ok: valid,
        isValid: valid,
        ...(valid ? {} : { error: "Invalid 6-digit verification code." }),
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, isValid: false, error: err?.message || "Failed to validate 2FA code." });
    }
  });

  app.post("/api/affiliate/capture-ref", (req, res) => {
    res.set(NO_CACHE_HEADERS);
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const code = normalizeReferralCode(body.referralCode ?? body.referral_code ?? body.ref);
    const existingCookie = resolveReferralCodeInput({
      cookieHeader: String(req.headers.cookie || ""),
    });
    const finalCode = code || existingCookie;
    if (!finalCode) {
      return res.json({ ok: true, captured: false, referralCode: null, source: "neon", syncedAt: new Date().toISOString() });
    }
    const reqUrl = `${req.protocol || "http"}://${req.get("host") || "localhost"}${req.originalUrl || ""}`;
    const cookieHeader = buildReferralCookieHeader({
      requestUrl: reqUrl,
      forwardedProto: String(req.headers["x-forwarded-proto"] || ""),
      code: finalCode,
    });
    if (cookieHeader) {
      res.setHeader("Set-Cookie", cookieHeader);
    }
    return res.json({
      ok: true,
      captured: Boolean(code),
      referralCode: finalCode,
      source: "neon",
      syncedAt: new Date().toISOString(),
    });
  });

  app.get(["/api/affiliate/dashboard", "/api/affiliate/referrals"], async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const payload = await fetchAuthoritativeAffiliateDashboard(queryNeon, user);
      return res.json(payload);
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load affiliate dashboard from Neon PostgreSQL.",
      });
    }
  });

  // 14. Admin Panel Routes (Authoritative Neon PostgreSQL queries & atomic mutations)
  app.get("/api/admin/check-access", async (req, res) => {
    const adminUser = await resolveAdminRequest(req);
    if (!adminUser) {
      return res.status(403).json({
        ok: false,
        isAdmin: false,
        error: "Admin authorization required.",
      });
    }
    return res.json({
      ok: true,
      isAdmin: true,
      adminUser: {
        id: String(adminUser.id),
        email: String(adminUser.email),
        role: "admin",
      },
    });
  });

  app.post("/api/admin/auth/verify-key", async (req, res) => {
    const suppliedKey = String(req.body?.adminKey || "").trim();
    const masterKey = getConfiguredAdminMasterKey();
    if (suppliedKey && masterKey && suppliedKey === masterKey) {
      return res.json({
        ok: true,
        adminKey: masterKey,
        role: "admin",
        message: "Admin authorization granted.",
      });
    }
    return res.status(403).json({ ok: false, error: "Invalid Admin Security Key." });
  });

  app.get("/api/admin/metrics", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const metrics = await getAdminMetricsFromNeon(queryNeon);
      return res.set(NO_CACHE_HEADERS).json({ ok: true, metrics, serverTime: Date.now() });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load admin metrics." });
    }
  });

  app.post("/api/admin/trades/repair-missed-payouts", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const dryRun = req.body?.dryRun !== false;
      const limit = req.body?.limit !== undefined ? Number(req.body.limit) : undefined;
      const userId = req.body?.userId ? String(req.body.userId).trim() : null;
      const accountId = req.body?.accountId ? String(req.body.accountId).trim() : null;

      const report = await repairMissedTradePayoutsAtomic(runNeonTransaction, {
        dryRun,
        limit,
        userId,
        accountId,
      });
      return res.set(NO_CACHE_HEADERS).json({
        ...report,
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        serverTime: Date.now(),
      });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.set(NO_CACHE_HEADERS).status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
        });
      }
      return res.set(NO_CACHE_HEADERS).status(500).json({
        ok: false,
        error: err?.message || "Failed to repair missed trade payouts.",
      });
    }
  });

  app.get("/api/admin/users", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const users = await listAdminUsersFromNeon(queryNeon);
      return res.json({ ok: true, users, serverTime: Date.now() });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load admin users." });
    }
  });

  app.post("/api/admin/users/:userId/accounts/:accountId/balance", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const result = await adminUpdateAccountBalanceAtomic(runNeonTransaction, {
        userId: String(req.params.userId),
        accountId: String(req.params.accountId),
        newBalance: Number(req.body?.newBalance),
        reason: req.body?.reason ? String(req.body.reason) : undefined,
      });
      return res.json({ ...result, serverTime: Date.now() });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to update balance." });
    }
  });

  app.post("/api/admin/users/:userId/role", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const role = String(req.body?.role || "trader").toLowerCase() === "admin" ? "admin" : "trader";
      await queryNeon(
        "UPDATE user_profiles SET role = $1, updated_at = NOW() WHERE id = $2",
        [role, String(req.params.userId)]
      );
      return res.json({ ok: true, role, serverTime: Date.now() });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to update user role." });
    }
  });

  app.get("/api/admin/deposits", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const statusFilter = req.query.status ? String(req.query.status) : undefined;
      const deposits = await listAdminDepositsFromNeon(queryNeon, statusFilter);
      return res.json({ ok: true, deposits, serverTime: Date.now() });
    } catch (err: any) {
      console.error("[GET /api/admin/deposits] Neon error:", err?.message || err);
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch admin deposits." });
    }
  });

  app.post("/api/admin/deposits/create", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const targetUserId = String(req.body?.userId || "").trim();
      const targetUser = await findNeonUser({ userId: targetUserId });
      if (!targetUser) {
        return res.status(404).json({ ok: false, error: "Target user not found." });
      }
      const result = await recordDepositAtomic(runNeonTransaction, {
        userProfile: targetUser,
        body: req.body || {},
        allowCompleted: true,
        minAmount: 1,
      });
      return res.status(201).json({
        ok: true,
        deposit: result.deposit,
        updatedBalance: result.updatedBalance,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to create deposit." });
    }
  });

  app.post("/api/admin/deposits/:depositId/approve", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const result = await adminApproveDepositAtomic(runNeonTransaction, {
        depositId: String(req.params.depositId),
        adminUserId: String(adminUser.id),
      });
      return res.json({ ...result, serverTime: Date.now() });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      console.error("[POST /api/admin/deposits/:id/approve] Neon error:", err?.message || err);
      return res.status(500).json({ ok: false, error: err?.message || "Failed to approve deposit." });
    }
  });

  app.post("/api/admin/deposits/:depositId/decline", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const result = await adminDeclineDepositAtomic(runNeonTransaction, {
        depositId: String(req.params.depositId),
        reason: req.body?.reason ? String(req.body.reason) : undefined,
        adminUserId: String(adminUser.id),
      });
      return res.json({ ...result, serverTime: Date.now() });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to decline deposit." });
    }
  });

  app.get("/api/admin/withdrawals", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const statusFilter = req.query.status ? String(req.query.status) : undefined;
      const withdrawals = await listAdminWithdrawalsFromNeon(queryNeon, statusFilter);
      return res.json({ ok: true, withdrawals, serverTime: Date.now() });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch withdrawals." });
    }
  });

  app.post("/api/admin/withdrawals/:withdrawalId/approve", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const wdId = String(req.params.withdrawalId);
      const result = await adminApproveWithdrawalAtomic(runNeonTransaction, {
        withdrawalId: wdId,
        adminUserId: String(adminUser.id),
      });
      return res.json({ ...result, serverTime: Date.now() });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to approve withdrawal." });
    }
  });

  app.post("/api/admin/withdrawals/:withdrawalId/decline", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const wdId = String(req.params.withdrawalId);
      const result = await adminDeclineWithdrawalAtomic(runNeonTransaction, {
        withdrawalId: wdId,
        adminUserId: String(adminUser.id),
      });
      return res.json({
        ok: true,
        withdrawal: result.withdrawal,
        refundedAmount: result.refundedAmount,
        refundedCompanySplit: result.refundedCompanySplit,
        totalRefunded: result.totalRefunded,
        message: "Withdrawal declined and refunded.",
      });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to decline withdrawal." });
    }
  });

  app.get("/api/admin/kyc", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const statusFilter = req.query.status ? String(req.query.status) : undefined;
      const kycSubmissions = await listAdminKycFromNeon(queryNeon, statusFilter);
      return res.json({ ok: true, kycSubmissions, serverTime: Date.now() });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load KYC queue." });
    }
  });

  app.post("/api/admin/kyc/:userId/approve", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const uid = String(req.params.userId);
      const reviewer = String(adminUser.email || "admin").trim().toLowerCase();
      await runNeonTransaction(async (txQuery) => {
        await txQuery(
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
        await txQuery(
          `UPDATE kyc_verifications
           SET status = 'verified',
               reviewed_at = NOW(),
               reviewed_by = $2,
               rejection_reason = NULL
           WHERE user_id = $1`,
          [uid, reviewer]
        ).catch(() => {});
      });
      return res.json({ ok: true, kycStatus: "verified", message: "KYC verified successfully." });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to approve KYC." });
    }
  });

  app.post("/api/admin/kyc/:userId/reject", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const uid = String(req.params.userId);
      const reviewer = String(adminUser.email || "admin").trim().toLowerCase();
      const reason = String(req.body?.reason || "").trim().slice(0, 500) || null;
      await runNeonTransaction(async (txQuery) => {
        await txQuery(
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
        await txQuery(
          `UPDATE kyc_verifications
           SET status = 'rejected',
               auto_verified = FALSE,
               reviewed_at = NOW(),
               reviewed_by = $2,
               rejection_reason = $3
           WHERE user_id = $1`,
          [uid, reviewer, reason]
        ).catch(() => {});
      });
      return res.json({ ok: true, kycStatus: "rejected", reason, message: "KYC rejected." });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to reject KYC." });
    }
  });

  app.post("/api/admin/kyc/:userId/reset", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const uid = String(req.params.userId);
      const reviewer = String(adminUser.email || "admin").trim().toLowerCase();
      await runNeonTransaction(async (txQuery) => {
        await txQuery(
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
        await txQuery(
          `UPDATE kyc_verifications
           SET status = 'unverified',
               auto_verified = FALSE,
               reviewed_at = NOW(),
               reviewed_by = $2,
               rejection_reason = NULL
           WHERE user_id = $1`,
          [uid, reviewer]
        ).catch(() => {});
      });
      return res.json({ ok: true, kycStatus: "unverified", message: "KYC status reset to Unverified." });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to reset KYC status." });
    }
  });

  app.get("/api/admin/referrals/tree", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const rows = await queryNeon(
        "SELECT id, email, full_name, referral_code, referred_by, affiliate_balance, total_referral_earnings, created_at FROM user_profiles ORDER BY created_at DESC LIMIT 200"
      );
      return res.json({ ok: true, tree: rows, syncedAt: new Date().toISOString(), serverTime: Date.now() });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch referral tree." });
    }
  });

  app.get("/api/admin/referrals/commissions", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const rows = await queryNeon(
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
      return res.json({ ok: true, commissions: rows, syncedAt: new Date().toISOString(), serverTime: Date.now() });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch commissions." });
    }
  });

  app.post("/api/admin/referrals/distribute-commission", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }

      const sourceUserId = String(req.body?.sourceUserId || req.body?.userId || "").trim();
      const baseAmount = Number(req.body?.baseAmount ?? req.body?.amount ?? 0);
      const normalizedKind = normalizeAffiliateCommissionSourceType(req.body?.sourceType || "funded_purchase");
      const rawSourceId = String(req.body?.sourceId || "").trim();

      if (!sourceUserId) {
        return res.status(400).json({ ok: false, code: "INVALID_USER", error: "Source trader user ID is required." });
      }
      if (!Number.isFinite(baseAmount) || baseAmount <= 0 || baseAmount > 1_000_000) {
        return res.status(400).json({ ok: false, code: "INVALID_AMOUNT", error: "Base amount must be greater than $0.00." });
      }
      if (!normalizedKind) {
        return res.status(400).json({
          ok: false,
          code: "INVALID_SOURCE_TYPE",
          error: "Source type must be funded_purchase (10%), self_capital_turnover (5%), or funded_withdrawal (8%).",
        });
      }

      const sourceId = rawSourceId || `admin_dist_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const accountType =
        normalizedKind === "self_capital_turnover" ? "self_capital" : "live_funded";

      const result = await runNeonTransaction(async (q) => {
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
        return res.status(result.duplicate ? 409 : 400).json({
          ok: false,
          duplicate: result.duplicate,
          reason: result.reason,
          error: errMsg,
          distributions: [],
        });
      }

      await recordAdminAuditEvent(queryNeon, {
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

      return res.json({
        ok: true,
        commission: result.commission,
        distributions,
        message: `Credited $${result.commission?.commissionAmount.toFixed(2)} (${result.commission?.ratePercent}%) to ${result.commission?.sponsorEmail || result.commission?.sponsorId}.`,
        syncedAt: new Date().toISOString(),
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to distribute affiliate commission." });
    }
  });

  app.get("/api/admin/audit-logs", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const adminLogs = await queryNeon(
        "SELECT id, admin_user_id, admin_email, action, target_user_id, summary, created_at FROM admin_audit_logs ORDER BY created_at DESC LIMIT 100"
      ).catch(() => []);
      const txLogs = await queryNeon(
        "SELECT * FROM transaction_history ORDER BY created_at DESC LIMIT 100"
      ).catch(() => []);
      const combined = [
        ...adminLogs.map((l: any) => ({
          id: String(l.id),
          action: String(l.action || "INSPECT"),
          admin_user_id: String(l.admin_email || l.admin_user_id || "admin"),
          target_entity_type: "trader",
          target_entity_id: String(l.target_user_id || "—"),
          description: String(l.summary || ""),
          created_at: l.created_at,
        })),
        ...txLogs,
      ].slice(0, 100);
      return res.set(NO_CACHE_HEADERS).json({ ok: true, logs: combined, serverTime: Date.now() });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch audit logs." });
    }
  });

  app.get("/api/admin/country-manager-applications", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const statusFilter = String(req.query.status || "all");
      const applications = await listAdminCountryManagerApplicationsFromNeon(
        queryNeon,
        statusFilter
      ).catch(() => []);
      return res.set(NO_CACHE_HEADERS).json({
        ok: true,
        applications,
        syncedAt: new Date().toISOString(),
        source: "neon",
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.set(NO_CACHE_HEADERS).json({
        ok: true,
        applications: [],
        syncedAt: new Date().toISOString(),
        serverTime: Date.now(),
      });
    }
  });

  app.post("/api/admin/country-manager-applications/:id/approve", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const appId = String(req.params.id || "").trim();
      const application = await updateAdminCountryManagerApplicationInNeon(queryNeon, {
        appId,
        nextStatus: "approved",
        notesOrReason: req.body?.notes ? String(req.body.notes) : undefined,
        adminUser: { id: String(adminUser.id), email: adminUser.email },
      }).catch(() => null);
      return res.set(NO_CACHE_HEADERS).json({
        ok: true,
        application,
        message: "Country Manager application approved.",
        syncedAt: new Date().toISOString(),
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.set(NO_CACHE_HEADERS).status(500).json({
        ok: false,
        code: "ADMIN_CM_APPROVE_ERROR",
        error: redactDatabaseSecrets(String(err?.message || "Failed to approve application.")),
      });
    }
  });

  app.post("/api/admin/country-manager-applications/:id/reject", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const appId = String(req.params.id || "").trim();
      const application = await updateAdminCountryManagerApplicationInNeon(queryNeon, {
        appId,
        nextStatus: "rejected",
        notesOrReason: req.body?.reason ? String(req.body.reason) : undefined,
        adminUser: { id: String(adminUser.id), email: adminUser.email },
      }).catch(() => null);
      return res.set(NO_CACHE_HEADERS).json({
        ok: true,
        application,
        message: "Country Manager application rejected.",
        syncedAt: new Date().toISOString(),
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.set(NO_CACHE_HEADERS).status(500).json({
        ok: false,
        code: "ADMIN_CM_REJECT_ERROR",
        error: redactDatabaseSecrets(String(err?.message || "Failed to reject application.")),
      });
    }
  });

  app.get("/api/admin/affiliate/social-submissions", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const submissions = await listAdminAffiliateSocialSubmissionsFromNeon(queryNeon).catch(
        () => []
      );
      return res.set(NO_CACHE_HEADERS).json({
        ok: true,
        submissions,
        syncedAt: new Date().toISOString(),
        source: "neon",
        serverTime: Date.now(),
      });
    } catch {
      return res.set(NO_CACHE_HEADERS).json({
        ok: true,
        submissions: [],
        syncedAt: new Date().toISOString(),
        serverTime: Date.now(),
      });
    }
  });

  // Trader Inspector Routes (Neon PostgreSQL + Admin RBAC + no-store)
  app.get("/api/admin/traders", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const result = await listAdminTradersFromNeon(queryNeon, {
        q: req.query.q,
        accountState: req.query.accountState,
        status: req.query.status,
        page: req.query.page,
        limit: req.query.limit,
      });
      return res.set(NO_CACHE_HEADERS).json({
        ok: true,
        ...result,
        source: "neon",
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.set(NO_CACHE_HEADERS).status(500).json({
        ok: false,
        code: "ADMIN_TRADERS_QUERY_ERROR",
        error: redactDatabaseSecrets(String(err?.message || "Failed to load traders.")),
      });
    }
  });

  app.post("/api/admin/traders/:id/deposits/sync", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const traderId = String(req.params.id || "").trim();
      const npApiKey = String(process.env.NOWPAYMENTS_API_KEY || "").trim() || null;
      const result = await syncTraderNowPaymentsFromNeon(queryNeon, runNeonTransaction, traderId, npApiKey);
      if (!result) {
        return res.status(404).json({ ok: false, error: "Trader not found." });
      }
      await recordAdminAuditEvent(queryNeon, {
        adminId: String(adminUser.id),
        adminEmail: adminUser.email,
        action: "SYNC_DEPOSITS",
        targetUserId: traderId,
        summary: `Synced NOWPayments deposits for trader (${result.syncResult.updatedCount} updated, ${result.syncResult.creditedCount} credited)`,
      });
      return res.set(NO_CACHE_HEADERS).json({ ...result, serverTime: Date.now() });
    } catch (err: any) {
      return res.set(NO_CACHE_HEADERS).status(500).json({ ok: false, error: err?.message || "Failed to sync trader deposits." });
    }
  });

  app.get("/api/admin/traders/:id/trades", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const traderId = String(req.params.id || "").trim();
      const result = await listAdminTraderTradesFromNeon(queryNeon, traderId, {
        accountType: req.query.accountType,
        status: req.query.status,
        from: req.query.from,
        to: req.query.to,
        cursor: req.query.cursor,
        page: req.query.page,
        limit: req.query.limit,
        format: req.query.format,
      });
      if (!result) {
        return res.status(404).json({ ok: false, error: "Trader not found." });
      }
      await recordAdminAuditEvent(queryNeon, {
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
        const safeId = traderId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 36);
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="bft-trader-${safeId}-trades.csv"`
        );
        return res.status(200).send(result.csv);
      }
      return res.set(NO_CACHE_HEADERS).json({ ok: true, ...result, serverTime: Date.now() });
    } catch (err: any) {
      return res.set(NO_CACHE_HEADERS).status(500).json({ ok: false, error: err?.message || "Failed to load trader trades." });
    }
  });

  app.get("/api/admin/traders/:id", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const traderId = String(req.params.id || "").trim();
      const detail = await getAdminTraderInspectorDetailFromNeon(queryNeon, traderId);
      if (!detail) {
        return res.status(404).json({ ok: false, error: "Trader not found." });
      }
      await recordAdminAuditEvent(queryNeon, {
        adminId: String(adminUser.id),
        adminEmail: adminUser.email,
        action: "INSPECT_TRADER",
        targetUserId: detail.profile.id,
        summary: `Inspected trader profile (${detail.profile.fullName})`,
      });
      return res.set(NO_CACHE_HEADERS).json({
        ok: true,
        trader: detail,
        syncedAt: detail.syncedAt,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.set(NO_CACHE_HEADERS).status(500).json({ ok: false, error: err?.message || "Failed to load trader detail." });
    }
  });

  // Permanent Account Deletion (Password + 2FA TOTP + DELETE confirmation required)
  const handleDeleteAccount = async (req: Request, res: Response) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true,
      });
      if (!user) {
        return res.status(401).json({ ok: false, error: "Authentication required." });
      }

      const body = req.body || {};
      const password = String(body.password || "");
      const confirmation = String(body.confirmation || body.confirmText || "").trim();
      const twoFactorCode = String(body.twoFactorCode || body.totpCode || body.code || "")
        .replace(/\D/g, "")
        .trim();

      if (confirmation !== "DELETE") {
        return res.status(400).json({
          ok: false,
          code: "CONFIRMATION_REQUIRED",
          error: 'Please type "DELETE" to confirm permanent account deletion.',
        });
      }
      if (!password) {
        return res.status(400).json({
          ok: false,
          code: "PASSWORD_REQUIRED",
          error: "Current account password is required.",
        });
      }

      // Fetch fresh credentials from Neon
      const profileRows = await queryNeon(
        "SELECT id, email, password_hash, is_2fa_enabled, totp_secret FROM user_profiles WHERE id = $1 LIMIT 1",
        [user.id]
      );
      const profile = profileRows[0];
      if (!profile) {
        return res.status(404).json({ ok: false, error: "Account not found." });
      }

      if (!profile.password_hash) {
        return res.status(403).json({
          ok: false,
          code: "PASSWORD_NOT_SET",
          error: "No password is configured for this account. Please set a password before deleting.",
        });
      }
      const passwordValid = verifyPasswordScrypt(password, String(profile.password_hash));
      if (!passwordValid) {
        return res.status(403).json({
          ok: false,
          code: "INVALID_PASSWORD",
          error: "Incorrect password. Account deletion cancelled.",
        });
      }

      const canonicalRows = await queryNeon(
        "SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
        [profile.email]
      ).catch(() => []);
      const deleteTwoFa = resolveAuthoritativeTwoFaFields(profile, canonicalRows[0] || null);
      const is2faEnabled = deleteTwoFa.two_fa_enabled;
      const twoFaSecret = String(canonicalRows[0]?.two_fa_secret || profile.totp_secret || "").trim();

      if (!is2faEnabled || !twoFaSecret) {
        return res.status(403).json({
          ok: false,
          code: "TWO_FACTOR_REQUIRED",
          error: "Two-Factor Authentication (2FA) must be enabled before deleting your account.",
        });
      }
      if (twoFactorCode.length !== 6) {
        return res.status(400).json({
          ok: false,
          code: "INVALID_2FA_CODE",
          error: "Enter a valid 6-digit authenticator (2FA) code.",
        });
      }

      const valid2fa = await verifyTotpCode(twoFactorCode, twoFaSecret, 1);
      if (!valid2fa) {
        return res.status(403).json({
          ok: false,
          code: "INVALID_2FA_CODE",
          error: "Invalid 2FA code. Account deletion cancelled.",
        });
      }

      const { bearerToken, cookieToken } = extractRequestSessionTokens(req);
      if (bearerToken) revokeNeonSessionToken(bearerToken);
      if (cookieToken) revokeNeonSessionToken(cookieToken);

      await deleteUserAccountAtomic(runNeonTransaction, { userProfile: profile });
      clearSessionCookie(req, res);

      return res.json({
        ok: true,
        deleted: true,
        message: "Your account and all associated data have been permanently deleted.",
      });
    } catch (err: any) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
        });
      }
      console.error("[DELETE /api/account] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to delete account. No changes were saved.",
      });
    }
  };

  app.delete("/api/account", handleDeleteAccount);
  app.post("/api/account/delete", handleDeleteAccount);

  // ============================================================================
  // Authenticated Real-Time Sync Bridge (SSE Projection + Neon Sealed Queries)
  // Strictly requires valid session token/cookie; never leaks sensitive fields.
  // ============================================================================
  const buildUserSnapshotForRequest = async (userRow: Record<string, any>) => {
    await settleExpiredTradesForUserAtomic(queryNeon, runNeonTransaction, userRow).catch(() => null);
    const fallbackTwoFa = resolveAuthoritativeTwoFaFields(userRow, null);
    const [latestKyc, accounts, twoFactor] = await Promise.all([
      getLatestNeonKycVerification(String(userRow.id)).catch(() => null),
      getNeonAccountsForUser(String(userRow.id), String(userRow.email)).catch(() => []),
      readAuthoritativeTwoFaStatus(queryNeon, userRow).catch(() => fallbackTwoFa),
    ]);
    const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
    const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
    const formattedUser = formatNeonUserProfile(userRow, latestKyc, authoritativeSelfBalance);
    return buildAuthoritativeRealtimeSnapshot({
      runQuery: queryNeon,
      userRow,
      formattedUser,
      accounts,
      twoFactor,
    });
  };

  app.get(["/api/realtime/snapshot", "/api/dashboard"], async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const userRow = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true,
      });
      if (!userRow) {
        return res.status(401).json({ ok: false, error: "Authentication required." });
      }
      const snapshot = await buildUserSnapshotForRequest(userRow);
      return res.json(snapshot);
    } catch (err: any) {
      const safeErr = redactDatabaseSecrets(String(err?.message || err || ""));
      console.error(`[GET ${req.path}] error:`, safeErr);
      const classified = classifyServerDatabaseError(err, isNeonDatabaseConfigured(), {
        routePath: req.path,
      });
      return res.status(classified.status).json({
        ok: false,
        code: classified.code,
        error:
          classified.status === 503
            ? classified.error
            : "Failed to build live snapshot.",
      });
    }
  });

  app.get("/api/realtime/stream", async (req, res) => {
    try {
      const userRow = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true,
      });
      if (!userRow) {
        res.set(NO_CACHE_HEADERS);
        return res.status(401).json({ ok: false, error: "Authentication required." });
      }

      res.set(SSE_REALTIME_HEADERS);
      res.flushHeaders?.();

      let closed = false;
      let lastVersion = "";
      let lastSnapshot: AuthoritativeRealtimeSnapshot | null = null;
      let pollInFlight = false;
      let pollTimer: ReturnType<typeof setInterval> | null = null;
      let closeTimer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        if (closeTimer) {
          clearTimeout(closeTimer);
          closeTimer = null;
        }
        try {
          if (!res.writableEnded) res.end();
        } catch {
          // ignore stream end error
        }
      };

      req.on("close", cleanup);

      const initial = await buildUserSnapshotForRequest(userRow);
      if (closed) return;
      lastVersion = initial.version;
      lastSnapshot = initial;
      res.write(formatSseFrame("snapshot", initial, 3000));

      pollTimer = setInterval(async () => {
        if (closed || pollInFlight) return;
        pollInFlight = true;
        try {
          const freshUser = await resolveAuthenticatedNeonUser(req, {
            allowAutoProvision: false,
            requireValidToken: true,
          });
          if (!freshUser || closed) {
            cleanup();
            return;
          }
          const snap = await buildUserSnapshotForRequest(freshUser);
          if (closed) return;
          if (snap.version !== lastVersion) {
            const changedEvents = diffRealtimeSnapshotDomains(lastSnapshot, snap);
            lastVersion = snap.version;
            lastSnapshot = snap;
            for (const ev of changedEvents) {
              res.write(
                formatSseFrame(ev, {
                  type: ev,
                  version: snap.version,
                  syncedAt: snap.syncedAt,
                  source: "neon",
                })
              );
            }
            res.write(formatSseFrame("snapshot", snap));
          } else {
            res.write(": keepalive\n\n");
          }
        } catch {
          if (!closed) res.write(": keepalive\n\n");
        } finally {
          pollInFlight = false;
        }
      }, 3000);

      closeTimer = setTimeout(cleanup, 24000);
    } catch (err: any) {
      if (!res.headersSent) {
        res.set(NO_CACHE_HEADERS);
        return res.status(500).json({ ok: false, error: "Failed to open live stream." });
      }
      try {
        res.end();
      } catch {
        // ignore
      }
    }
  });

  const handleRealtimeCapabilities = async (req: Request, res: Response) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const userRow = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true,
      });
      if (!userRow) {
        return res.status(401).json({ ok: false, error: "Authentication required." });
      }
      const canonicalRows = await queryNeon(
        "SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
        [userRow.email]
      ).catch(() => []);
      const result = await mintUserRealtimeCapabilities({
        env: null,
        databaseUrl: resolveServerDatabaseUrlSync(null),
        userRow,
        canonicalUserId: canonicalRows[0]?.id ? String(canonicalRows[0].id) : null,
      });
      return res.json(result);
    } catch {
      res.set(NO_CACHE_HEADERS);
      return res.json({
        ok: true,
        enabled: false,
        transport: "sse_neon_projection",
        fallbackTransport: "sse_neon_projection",
        endpointConfigured: false,
        secretConfigured: false,
        dbName: "neondb",
        reason: "Unable to issue Neon Realtime capabilities; using authenticated SSE sync.",
        capabilities: null,
      });
    }
  };

  app.get("/api/realtime/capabilities", handleRealtimeCapabilities);
  app.post("/api/realtime/capabilities", handleRealtimeCapabilities);

  // ============================================================================
  // Notification Center & Admin Global Announcements (Neon PostgreSQL + no-store)
  // ============================================================================

  app.get("/api/notifications", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const user = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true,
      });
      if (!user) {
        return res.status(401).json({ ok: false, error: "Authentication required." });
      }
      await testAndInitNeonConnection().catch(() => {});
      const { notifications, unreadCount } = await listMergedUserNotificationsFromNeon(
        queryNeon,
        String(user.id)
      );
      return res.json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        unreadCount,
        notifications,
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      console.error(
        "[GET /api/notifications] Isolated fallback:",
        redactDatabaseSecrets(String(err?.message || err || ""))
      );
      return res.status(200).json({
        ok: true,
        degraded: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        unreadCount: 0,
        notifications: [],
      });
    }
  });

  app.post("/api/notifications/read", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const user = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true,
      });
      if (!user) {
        return res.status(401).json({ ok: false, error: "Authentication required." });
      }
      await testAndInitNeonConnection();
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const notificationId = body.notificationId ? String(body.notificationId).trim() : null;
      const markAll = Boolean(body.markAll) || !notificationId;
      const { unreadCount } = await markUserNotificationsReadInNeon(queryNeon, {
        userId: String(user.id),
        notificationId,
        markAll,
      });
      return res.json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        unreadCount,
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to mark notifications as read.",
      });
    }
  });

  app.get("/api/admin/announcements", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      await testAndInitNeonConnection();
      const announcements = await listAdminAnnouncementsFromNeon(queryNeon);
      return res.json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        announcements,
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load announcements.",
      });
    }
  });

  app.post("/api/admin/announcements", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      await testAndInitNeonConnection();
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const title = String(body.title || "").trim();
      const message = String(body.message || "").trim();
      if (!title || !message) {
        return res.status(400).json({ ok: false, error: "Title and message are required." });
      }
      const announcement = await createAdminAnnouncementInNeon(queryNeon, {
        title,
        message,
        severity: body.severity,
        expiresAt: body.expires_at ?? body.expiresAt ?? null,
        adminEmail: String(adminUser.email || "admin"),
      });
      return res.status(201).json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        announcement,
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      return res.status(400).json({
        ok: false,
        error: err?.message || "Failed to publish announcement.",
      });
    }
  });

  app.patch("/api/admin/announcements/:id", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      await testAndInitNeonConnection();
      const body = req.body && typeof req.body === "object" ? req.body : {};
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
      const updated = await updateAdminAnnouncementInNeon(queryNeon, {
        id: String(req.params.id),
        isActive,
        expiresAt,
      });
      if (!updated) {
        return res.status(404).json({ ok: false, error: "Announcement not found." });
      }
      return res.json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        announcement: updated,
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      return res.status(400).json({
        ok: false,
        error: err?.message || "Failed to update announcement.",
      });
    }
  });

  app.delete("/api/admin/announcements/:id", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      await testAndInitNeonConnection();
      const deleted = await deleteAdminAnnouncementInNeon(queryNeon, String(req.params.id));
      if (!deleted) {
        return res.status(404).json({ ok: false, error: "Announcement not found." });
      }
      return res.json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        deleted: true,
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to delete announcement.",
      });
    }
  });

  // =========================================================================
  // Activity Watcher & Read-Only AI Triage Layer (Zero AI in trading/money loop)
  // =========================================================================
  const clientErrRateWindow = new Map<string, { count: number; resetAt: number }>();

  app.post("/api/telemetry/client-error", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const ipKey = String(req.headers["x-forwarded-for"] || req.ip || "anon")
        .split(",")[0]
        .trim()
        .slice(0, 64);
      const now = Date.now();
      const bucket = clientErrRateWindow.get(ipKey);
      if (!bucket || now >= bucket.resetAt) {
        clientErrRateWindow.set(ipKey, { count: 1, resetAt: now + 60_000 });
      } else if (bucket.count >= 20) {
        return res.status(429).json({ ok: false, error: "Telemetry rate limit exceeded." });
      } else {
        bucket.count += 1;
      }

      const authedUser = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false }).catch(
        () => null
      );
      const scope = String(req.body?.scope || "UI").trim().slice(0, 60);
      const name = String(req.body?.name || "Error").trim().slice(0, 60);
      const message = String(req.body?.message || "Unknown render error").trim().slice(0, 220);
      const route = String(req.body?.route || req.body?.pathname || "/").trim().slice(0, 120);
      const buildId = String(req.body?.buildId || "").trim().slice(0, 48);
      const accountMode = String(req.body?.accountMode || "").trim().slice(0, 32);
      const timezone = String(req.body?.timezone || "").trim().slice(0, 64);

      await testAndInitNeonConnection().catch(() => {});
      void recordActivityEventSafe(queryNeon, {
        userId: authedUser ? String(authedUser.id) : null,
        userEmail: authedUser ? String(authedUser.email) : `ip:${ipKey}`,
        eventType: "client_error",
        summary: `[${scope}] ${name}: ${message}`.slice(0, 280),
        metadata: { scope, name, message, route, buildId, accountMode, timezone },
      });

      return res.status(202).json({ ok: true });
    } catch {
      return res.status(202).json({ ok: true });
    }
  });

  app.get("/api/admin/activity-alerts", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      await testAndInitNeonConnection();
      const rawStatus = String(req.query.status || "all").trim().toLowerCase();
      const statusFilter: RiskFlagStatus | "all" =
        rawStatus === "open" ||
        rawStatus === "acknowledged" ||
        rawStatus === "resolved" ||
        rawStatus === "dismissed"
          ? rawStatus
          : "all";
      const includeRoutine = String(req.query.includeRoutine || "0") === "1";
      const limit = Number(req.query.limit || 80);

      const data = await listAdminActivityQueue(queryNeon, {
        statusFilter,
        includeRoutine,
        limit,
      });

      return res.json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        ...data,
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load activity alerts.",
      });
    }
  });

  app.post("/api/admin/activity-alerts/scan", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      await testAndInitNeonConnection();
      const scan = await runDeterministicRiskScan(queryNeon);
      const queue = await listAdminActivityQueue(queryNeon, { statusFilter: "all", includeRoutine: false });
      return res.json({
        ok: true,
        source: "neon",
        syncedAt: new Date().toISOString(),
        scan,
        ...queue,
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to run risk scan.",
      });
    }
  });

  app.post("/api/admin/activity-alerts/:flagId/status", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const flagId = String(req.params.flagId || "").trim();
      const nextStatus = String(req.body?.status || "").trim().toLowerCase();
      if (
        !flagId ||
        !["open", "acknowledged", "resolved", "dismissed"].includes(nextStatus)
      ) {
        return res.status(400).json({ ok: false, error: "Valid flagId and status are required." });
      }
      await testAndInitNeonConnection();
      const updated = await updateRiskFlagStatus(queryNeon, {
        flagId,
        status: nextStatus as RiskFlagStatus,
        adminUserId: String((adminUser as any).id || ""),
        adminEmail: String((adminUser as any).email || ""),
      });
      if (!updated) {
        return res.status(404).json({ ok: false, error: "Risk flag not found." });
      }
      return res.json({
        ok: true,
        flag: updated,
        syncedAt: new Date().toISOString(),
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to update risk flag status.",
      });
    }
  });

  app.post("/api/admin/activity-alerts/ai-triage", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      await testAndInitNeonConnection();
      const queue = await listAdminActivityQueue(queryNeon, {
        statusFilter: "all",
        includeRoutine: false,
        limit: 80,
      });
      const openFlags = queue.flags.filter(
        (f) => f.status === "open" || f.status === "acknowledged"
      );

      const aiRes = await runGeminiRiskFlagTriage(openFlags);
      if (!aiRes.ok) {
        return res.status(aiRes.status).json({
          ok: false,
          error: aiRes.error,
        });
      }

      // Persist read-only AI summary/recommendation fields back onto risk_flags (no balance/trade/commission mutations)
      for (const item of aiRes.triage.items) {
        await queryNeon(
          `UPDATE risk_flags
              SET ai_summary = $2,
                  ai_recommended_action = $3,
                  ai_triaged_at = NOW(),
                  updated_at = NOW()
            WHERE id::text = $1`,
          [item.flagId, item.summary, item.recommendedAction]
        ).catch(() => {});
      }

      const refreshed = await listAdminActivityQueue(queryNeon, {
        statusFilter: "all",
        includeRoutine: false,
        limit: 80,
      });

      return res.json({
        ok: true,
        triage: aiRes.triage,
        ...refreshed,
        syncedAt: new Date().toISOString(),
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to run AI triage.",
      });
    }
  });

  app.post("/api/admin/activity-alerts/config", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const mode =
        req.body?.mode !== undefined ? normalizeWatcherMode(req.body.mode) : undefined;
      const killSwitch =
        typeof req.body?.killSwitch === "boolean"
          ? req.body.killSwitch
          : typeof req.body?.kill_switch === "boolean"
          ? req.body.kill_switch
          : undefined;
      if (mode === undefined && killSwitch === undefined) {
        return res.status(400).json({
          ok: false,
          error: "Provide mode ('FLAG_ONLY' | 'AUTO_BLOCK') or killSwitch (boolean).",
        });
      }
      await testAndInitNeonConnection();
      const config = await updateWatcherConfig(queryNeon, {
        mode,
        killSwitch,
        adminUserId: String((adminUser as any).id || ""),
        adminEmail: String((adminUser as any).email || ""),
      });
      return res.json({
        ok: true,
        config,
        syncedAt: new Date().toISOString(),
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      return res.status(500).json({
        ok: false,
        error: "Failed to update watcher configuration.",
      });
    }
  });

  app.post("/api/admin/activity-alerts/enforcements/:enforcementId/release", async (req, res) => {
    try {
      res.set(NO_CACHE_HEADERS);
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const enforcementId = String(req.params.enforcementId || "").trim();
      if (!enforcementId) {
        return res.status(400).json({ ok: false, error: "Valid enforcementId is required." });
      }
      await testAndInitNeonConnection();
      const released = await releaseWatcherEnforcement(queryNeon, {
        enforcementId,
        adminUserId: String((adminUser as any).id || ""),
        adminEmail: String((adminUser as any).email || ""),
        note: req.body?.note ? String(req.body.note) : null,
      });
      if (!released) {
        return res.status(404).json({ ok: false, error: "Active enforcement not found." });
      }
      return res.json({
        ok: true,
        enforcement: released,
        syncedAt: new Date().toISOString(),
      });
    } catch (err: any) {
      res.set(NO_CACHE_HEADERS);
      return res.status(500).json({
        ok: false,
        error: "Failed to release active enforcement.",
      });
    }
  });
}
