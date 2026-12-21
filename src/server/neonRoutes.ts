import type { Express, Request, Response } from "express";
import { verify as verifyTotp } from "otplib";
import {
  testAndInitNeonConnection,
  queryNeon,
  isNeonDatabaseConfigured,
} from "./neonDb.ts";
import {
  classifyServerDatabaseError,
  redactDatabaseSecrets,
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
  cancelNeonWithdrawal,
  getNeonUserWithdrawals,
  getNeonUserTransactions,
  resolveNeonAccountType,
} from "./neonRepository.ts";
import { validateDemoBalance } from "../utils/serverSharedHelpers.ts";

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
    const decoded = verifyNeonSessionToken(token);
    if (decoded) {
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

export function registerNeonRoutes(
  app: Express,
  deps: { marketEngine: { getPrice: (symbol: string) => number } }
) {
  // Prevent browser, proxy, and CDN caching of dynamic account/balance/auth API responses
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    next();
  });

  // 1. Health check (verifies live Neon PostgreSQL connectivity)
  app.get(["/api/health", "/healthz"], async (_req, res) => {
    const databaseConfigured = isNeonDatabaseConfigured();
    try {
      const dbStatus = await testAndInitNeonConnection();
      return res.status(200).json({
        ok: true,
        status: "healthy",
        databaseConfigured: true,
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
      const referralCode = rawReferral ? String(rawReferral).trim().toUpperCase().slice(0, 40) : null;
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

      const passwordHash = hashPasswordPbkdf2Node(password);
      const userRow = await ensureNeonUserProfile({
        email,
        fullName: fullName || undefined,
        sponsorCode: referralCode,
        passwordHash,
      });

      const { token, expiresAt } = createNeonSessionToken(
        String(userRow.id),
        String(userRow.email),
        rememberMe
      );
      setSessionCookie(req, res, token, expiresAt);

      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(userRow.id)),
        getNeonAccountsForUser(String(userRow.id), String(userRow.email)),
      ]);

      return res.status(201).json({
        ok: true,
        token,
        user: formatNeonUserProfile(userRow, latestKyc),
        accounts,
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

      const { token, expiresAt } = createNeonSessionToken(
        String(existing.id),
        String(existing.email),
        rememberMe
      );
      setSessionCookie(req, res, token, expiresAt);

      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(existing.id)),
        getNeonAccountsForUser(String(existing.id), String(existing.email)),
      ]);

      return res.json({
        ok: true,
        token,
        is2faRequired: Boolean(existing.is_2fa_enabled),
        user: formatNeonUserProfile(existing, latestKyc),
        accounts,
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
  app.get("/api/auth/me", async (req, res) => {
    try {
      const userRow = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true,
      });
      if (!userRow) {
        const { cookieToken } = extractRequestSessionTokens(req);
        if (cookieToken) {
          clearSessionCookie(req, res);
        }
        return res.status(200).json({
          ok: false,
          authenticated: false,
          user: null,
          accounts: [],
        });
      }

      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(userRow.id)),
        getNeonAccountsForUser(String(userRow.id), String(userRow.email)),
      ]);

      return res.json({
        ok: true,
        authenticated: true,
        user: formatNeonUserProfile(userRow, latestKyc),
        accounts,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      console.error("[GET /api/auth/me] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load authenticated profile from Neon PostgreSQL.",
      });
    }
  });

  // 6. Logout (Revokes active bearer & cookie session tokens and expires HttpOnly cookie)
  app.post("/api/auth/logout", (req, res) => {
    const { bearerToken, cookieToken } = extractRequestSessionTokens(req);
    if (bearerToken) revokeNeonSessionToken(bearerToken);
    if (cookieToken) revokeNeonSessionToken(cookieToken);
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
        kycStatus: body.kycStatus !== undefined ? String(body.kycStatus) : undefined,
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

      const {
        docType,
        documentNumber,
        frontDocumentUrl,
        backDocumentUrl,
        selfieUrl,
        frontFileName,
        backFileName,
        selfieFileName,
        fullName,
        address,
        dateOfBirth,
        country,
        status,
        autoVerify,
      } = req.body || {};

      const targetStatus: "pending" | "verified" | "rejected" =
        forceVerify || autoVerify !== false || status === "verified" || status === "approved"
          ? "verified"
          : status === "rejected"
          ? "rejected"
          : "pending";

      const { userRow, kycRow } = await submitNeonKycVerification({
        userId: String(user.id),
        email: String(user.email),
        fullName: fullName ? String(fullName) : undefined,
        address: address ? String(address) : undefined,
        dateOfBirth: dateOfBirth ? String(dateOfBirth) : undefined,
        country: country ? String(country) : undefined,
        docType: String(docType || "ID Card").trim(),
        documentNumber: documentNumber ? String(documentNumber).trim() : undefined,
        frontDocumentUrl: frontDocumentUrl ? String(frontDocumentUrl).trim() : undefined,
        backDocumentUrl: backDocumentUrl ? String(backDocumentUrl).trim() : undefined,
        selfieUrl: selfieUrl ? String(selfieUrl).trim() : undefined,
        frontFileName: frontFileName ? String(frontFileName).trim() : undefined,
        backFileName: backFileName ? String(backFileName).trim() : undefined,
        selfieFileName: selfieFileName ? String(selfieFileName).trim() : undefined,
        status: targetStatus,
      });

      return res.json({
        ok: true,
        user: formatNeonUserProfile(userRow, kycRow),
        kycSubmission: kycRow,
        message:
          targetStatus === "verified"
            ? "KYC Verification Completed! Status updated to Verified and withdrawals unlocked."
            : "KYC Documents submitted! Status updated to Pending Verification.",
      });
    } catch (err: any) {
      console.error("[POST /api/kyc/submit] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to save KYC verification to Neon PostgreSQL.",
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
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to fetch KYC status from Neon PostgreSQL.",
      });
    }
  });

  // 11. Accounts (Funded, Self-Funded, Demo)
  app.get("/api/accounts", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(user.id)),
        getNeonAccountsForUser(String(user.id), String(user.email)),
      ]);
      return res.json({
        ok: true,
        accounts,
        user: formatNeonUserProfile(user, latestKyc),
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
      const targetId = String(req.params.id || "").trim();
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matched = accounts.find((a) => String(a.id) === targetId);
      if (!matched) {
        return res.status(404).json({ ok: false, error: "Account not found." });
      }
      return res.json({ ok: true, account: matched, serverTime: Date.now() });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || "Account lookup error." });
    }
  });

  app.put("/api/accounts/:id", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const accountId = String(req.params.id || "").trim();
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
      const amount = Number(req.body?.amount);
      if (!Number.isFinite(amount) || amount < 10) {
        return res.status(400).json({ ok: false, error: "Minimum deposit is $10.00 USDT." });
      }
      const { deposit, updatedBalance } = await createNeonDeposit({
        userId: String(user.id),
        accountType: "self_funded",
        accountId: req.body?.accountId ? String(req.body.accountId) : null,
        amount,
        currency: "USDT",
        networkOrMethod: String(req.body?.network || "TRC-20"),
        txHash: req.body?.txHash ? String(req.body.txHash) : null,
        status: "completed",
      });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const selfAccount = accounts.find((a) => a.tier === "personal") || null;
      return res.json({
        ok: true,
        deposit,
        account: selfAccount,
        accounts,
        creditedAmountUsdt: amount,
        updatedBalance: updatedBalance ?? selfAccount?.currentBalance ?? null,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to credit personal deposit in Neon PostgreSQL.",
      });
    }
  });

  app.post("/api/accounts/purchase-from-balance", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });

      const tier = String(req.body?.tier || "instant");
      const tierName = String(req.body?.tierName || "$10,000 Direct Funded");
      const size = Number(req.body?.size || 10000);
      const price = Number(req.body?.price || 0);

      if (!Number.isFinite(price) || price <= 0) {
        return res.status(400).json({ ok: false, error: "Invalid package price." });
      }

      const selfRows = await queryNeon(
        "SELECT id, balance FROM self_funded_accounts WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1",
        [user.id]
      );
      const currentSelf = selfRows[0]
        ? Number(selfRows[0].balance ?? 0)
        : Number(user.self_balance ?? 0);
      if (currentSelf < price) {
        return res.status(400).json({
          ok: false,
          error: `Insufficient Self-Funded balance ($${currentSelf.toFixed(2)}). Required: $${price.toFixed(2)}.`,
        });
      }

      const nextSelf = Number((currentSelf - price).toFixed(2));
      await queryNeon(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [nextSelf, user.id]
      );
      await queryNeon(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
        [nextSelf, user.id]
      );

      const funded = await createNeonFundedAccount({
        userId: String(user.id),
        tier,
        tierName,
        size,
        purchasePrice: price,
      });

      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      return res.json({
        ok: true,
        account: accounts.find((a) => a.id === funded.id) || funded,
        accounts,
        remainingSelfBalance: nextSelf,
        updatedBalance: nextSelf,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to purchase funded account from balance.",
      });
    }
  });

  // 12. Trades (`trade_history` + account balances + `transaction_history`)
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
        accountTier,
        breachFlag,
        breachReason,
      } = req.body || {};

      if (!accountId || !asset || !direction || !investment) {
        return res.status(400).json({ ok: false, error: "Missing required trade parameters." });
      }

      const serverPrice = deps.marketEngine.getPrice(String(asset));
      const executionPrice = Number(strikePrice) || serverPrice || 1;

      const result = await recordNeonTrade({
        id: id ? String(id) : undefined,
        userId: String(user.id),
        accountId: String(accountId),
        accountTier: accountTier ? String(accountTier) : undefined,
        asset: String(asset),
        direction: direction === "CALL" ? "CALL" : "PUT",
        strikePrice: executionPrice,
        investment: Number(investment),
        payoutPercentage: Number(payoutPercentage) || 92,
        durationSeconds: Number(durationSeconds) || 30,
        breachFlag: Boolean(breachFlag),
        breachReason: breachReason ? String(breachReason) : null,
      });

      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matchedAccount = accounts.find((a) => a.id === result.resolvedAccountId) || null;

      return res.json({
        ok: true,
        trade: result.trade,
        account: matchedAccount,
        accounts,
        accountBalance: result.accountBalance ?? matchedAccount?.currentBalance ?? null,
        updatedBalance: result.accountBalance ?? matchedAccount?.currentBalance ?? null,
        serverTime: Date.now(),
        message: "Trade saved to Neon PostgreSQL.",
      });
    } catch (err: any) {
      console.error("[POST /api/trades] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to save trade to Neon PostgreSQL.",
      });
    }
  });

  app.post("/api/trades/settle", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });

      const tradeId = String(req.body?.tradeId || req.body?.id || "").trim();
      const closePrice = Number(req.body?.closePrice ?? 1);
      const statusOverride = req.body?.status ? String(req.body.status) : undefined;
      if (!tradeId) {
        return res.status(400).json({ ok: false, error: "Trade ID is required." });
      }

      const result = await settleNeonTrade({
        userId: String(user.id),
        tradeId,
        closePrice,
        statusOverride,
      });

      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const resolvedId = (result as any).resolvedAccountId || result.trade?.account_id;
      const matchedAccount = accounts.find((a) => a.id === resolvedId) || null;

      return res.json({
        ok: true,
        ...result,
        account: matchedAccount,
        accounts,
        accountBalance: (result as any).accountBalance ?? matchedAccount?.currentBalance ?? null,
        updatedBalance: (result as any).accountBalance ?? matchedAccount?.currentBalance ?? null,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      console.error("[POST /api/trades/settle] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to settle trade in Neon PostgreSQL.",
      });
    }
  });

  app.get("/api/trades", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.json({ ok: true, trades: [] });
      const accountId = req.query.accountId ? String(req.query.accountId).trim() : undefined;
      const trades = await getNeonUserTrades(String(user.id), accountId);
      return res.json({ ok: true, trades });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load trade history from Neon PostgreSQL.",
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
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load withdrawals from Neon PostgreSQL.",
      });
    }
  });

  app.post("/api/withdrawals", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });

      const accountId = String(req.body?.accountId || "").trim();
      const amount = Number(req.body?.amount);
      const walletAddress = String(
        req.body?.walletAddress || req.body?.purseAddress || ""
      ).trim();
      const twoFactorCode = String(req.body?.twoFactorCode || "").trim();

      if (!accountId || !Number.isFinite(amount) || amount <= 0 || !walletAddress) {
        return res
          .status(400)
          .json({ ok: false, error: "Missing required withdrawal parameters." });
      }
      if (String(user.kyc_status || "").toLowerCase() !== "verified") {
        return res
          .status(403)
          .json({ ok: false, error: "Please complete KYC verification before withdrawing." });
      }
      if (user.is_2fa_enabled && user.totp_secret) {
        if (!twoFactorCode) {
          return res.status(400).json({ ok: false, error: "2FA verification code required." });
        }
        const check = await verifyTotp({ token: twoFactorCode, secret: user.totp_secret });
        if (!check.valid) {
          return res.status(400).json({ ok: false, error: "Invalid 2FA verification code." });
        }
      }

      const accountType = resolveNeonAccountType(
        accountId,
        req.body?.accountTier || req.body?.accountType
      );
      const wdResult = await createNeonWithdrawal({
        userId: String(user.id),
        accountType,
        accountId,
        amount,
        currency: "USDT",
        walletOrMethod: walletAddress,
      });

      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matchedAccount = accounts.find((a) => a.id === wdResult.resolvedAccountId) || null;

      return res.json({
        ok: true,
        withdrawal: wdResult.withdrawal,
        account: matchedAccount,
        accounts,
        updatedBalance: wdResult.updatedBalance ?? matchedAccount?.currentBalance ?? null,
        affiliateCommission: wdResult.affiliateCommission,
        serverTime: Date.now(),
      });
    } catch (err: any) {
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
      const cancelResult = await cancelNeonWithdrawal(String(user.id), withdrawalId);
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matchedAccount =
        accounts.find((a) => a.id === cancelResult.withdrawal?.account_id) || null;
      return res.json({
        ok: true,
        withdrawal: cancelResult.withdrawal,
        refundedAmount: cancelResult.refundedAmount,
        account: matchedAccount,
        accounts,
        updatedBalance: cancelResult.updatedBalance ?? matchedAccount?.currentBalance ?? null,
        serverTime: Date.now(),
      });
    } catch (err: any) {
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
      const amount = Number(req.body?.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ ok: false, error: "Valid deposit amount is required." });
      }
      const rawType = String(req.body?.accountType || "self_funded").toLowerCase();
      const accountType = rawType === "challenge" || rawType === "funded" ? "funded" : "self_funded";
      const status = String(req.body?.status || "pending").toLowerCase() === "completed" ? "completed" : "pending";
      const { deposit, updatedBalance } = await createNeonDeposit({
        userId: String(user.id),
        accountType,
        accountId: req.body?.accountId ? String(req.body.accountId) : null,
        amount,
        currency: String(req.body?.currency || "USDT"),
        networkOrMethod: String(req.body?.network || "TRC-20"),
        txHash: req.body?.txHash ? String(req.body.txHash) : null,
        status,
      });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      return res.status(201).json({
        ok: true,
        deposit,
        accounts,
        updatedBalance,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to record deposit in Neon PostgreSQL.",
      });
    }
  });

  app.get("/api/deposit/history", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.json({ ok: true, deposits: [] });
      const deposits = await getNeonUserDeposits(String(user.id));
      return res.json({ ok: true, deposits, serverTime: Date.now() });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load deposit history from Neon PostgreSQL.",
      });
    }
  });

  app.get("/api/transactions", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.json({ ok: true, transactions: [] });
      const transactions = await getNeonUserTransactions(String(user.id));
      return res.json({ ok: true, transactions, serverTime: Date.now() });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load transaction history from Neon PostgreSQL.",
      });
    }
  });

  app.get("/api/affiliate/dashboard", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const referrals = await queryNeon(
        "SELECT id, email, full_name, created_at, funded_balance, self_balance FROM user_profiles WHERE referred_by = $1 OR UPPER(referred_by) = UPPER($2) ORDER BY created_at DESC",
        [user.id, user.referral_code || ""]
      );
      return res.json({
        ok: true,
        referralCode: user.referral_code || "",
        affiliateBalance: Number(user.affiliate_balance ?? 0),
        totalReferralEarnings: Number(user.total_referral_earnings ?? 0),
        commissionRates: {
          fundedPurchasePct: 10,
          selfCapitalTurnoverPct: 5,
          fundedWithdrawalPct: 8,
        },
        referrals,
        serverTime: Date.now(),
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load affiliate dashboard from Neon PostgreSQL.",
      });
    }
  });
}
