import crypto from "node:crypto";
import { neon } from "@neondatabase/serverless";

export interface WorkerEnv {
  DATABASE_URL?: string;
  SESSION_SECRET?: string;
  ASSETS?: {
    fetch: (request: Request) => Promise<Response>;
  };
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

const FALLBACK_WORKER_SECRET = crypto.randomBytes(32).toString("hex");
let workerSchemaInitDone = false;

function getCountryFlag(country?: string | null): string {
  if (!country) return "🇺🇸";
  return COUNTRY_FLAGS[country] || "🌍";
}

function getSigningKey(env: WorkerEnv): Buffer {
  const seed = env.SESSION_SECRET || env.DATABASE_URL || FALLBACK_WORKER_SECRET;
  return crypto.createHash("sha256").update(`bft-neon-session::${seed}`).digest();
}

function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

function verifyPasswordScrypt(password: string, storedHash?: string | null): boolean {
  if (!storedHash || !storedHash.startsWith("scrypt$")) return false;
  const parts = storedHash.split("$");
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function createSessionToken(
  env: WorkerEnv,
  userId: string,
  email: string,
  rememberMe: boolean = true
): { token: string; expiresAt: number } {
  const ttlMs = (rememberMe ? 30 : 1) * 24 * 60 * 60 * 1000;
  const expiresAt = Date.now() + ttlMs;
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      email: email.toLowerCase(),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(expiresAt / 1000),
    })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningKey(env))
    .update(`${header}.${payload}`)
    .digest("base64url");
  return { token: `${header}.${payload}.${sig}`, expiresAt };
}

function verifySessionToken(
  env: WorkerEnv,
  token: string
): { sub: string; email?: string; exp?: number } | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  try {
    const expectedSig = crypto
      .createHmac("sha256", getSigningKey(env))
      .update(`${header}.${payload}`)
      .digest("base64url");
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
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

function generateStableNumericId(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return 10000000 + (Math.abs(hash) % 89999999);
}

function generateReferralCode(seed: string): string {
  const digest = crypto.createHash("sha256").update(seed).digest("hex").slice(0, 6).toUpperCase();
  return `BFT-${digest}`;
}

function buildCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("Origin");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, PATCH, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-admin-key, prefer",
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Vary"] = "Origin";
  }
  return headers;
}

function jsonResponse(
  request: Request,
  body: Record<string, any>,
  status: number = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...buildCorsHeaders(request),
      ...(extraHeaders || {}),
    },
  });
}

function buildSessionCookieHeader(request: Request, token: string, expiresAt: number): string {
  const maxAgeSec = Math.max(60, Math.floor((expiresAt - Date.now()) / 1000));
  const isHttps = request.url.startsWith("https://") || request.headers.get("x-forwarded-proto") === "https";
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

function createQueryRunner(env: WorkerEnv) {
  const dbUrl = String(env.DATABASE_URL || "").trim();
  if (!dbUrl) {
    throw new Error(
      "DATABASE_URL is not configured in server environment variables. Add DATABASE_URL in Cloudflare Worker secrets / environment variables."
    );
  }
  const sql = neon(dbUrl);
  return async <T = Record<string, any>>(text: string, params: any[] = []): Promise<T[]> => {
    const rows = await sql.query(text, params);
    return rows as T[];
  };
}

async function ensureWorkerSchema(query: ReturnType<typeof createQueryRunner>) {
  if (workerSchemaInitDone) return;
  const statements = [
    "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS address TEXT",
    "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS date_of_birth TEXT",
    "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS telegram_handle TEXT",
    "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS password_hash TEXT",
    "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'trader'",
    "ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS front_file_name TEXT",
    "ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS back_file_name TEXT",
    "ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS selfie_file_name TEXT",
  ];
  for (const stmt of statements) {
    await query(stmt).catch(() => {});
  }
  workerSchemaInitDone = true;
}

function formatUserProfile(row: Record<string, any>, latestKyc?: Record<string, any> | null) {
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
  const numericId = row.numeric_id
    ? String(row.numeric_id)
    : String(generateStableNumericId(String(row.id || email)));

  return {
    id: String(row.id),
    email,
    fullName: row.full_name || latestKyc?.full_name || "",
    full_name: row.full_name || latestKyc?.full_name || "",
    phone: row.phone || "",
    country,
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
    kycDocType: latestKyc?.document_type || "ID Card",
    kycDocumentType: latestKyc?.document_type || "ID Card",
    kycDocumentNumber: latestKyc?.document_number || "",
    kycFrontDocumentUrl: latestKyc?.document_front_url || "",
    kycBackDocumentUrl: latestKyc?.document_back_url || "",
    kycSelfieUrl: latestKyc?.selfie_url || "",
    kycDocumentFileName: latestKyc?.front_file_name || "",
    kycBackDocumentFileName: latestKyc?.back_file_name || "",
    kycSelfieFileName: latestKyc?.selfie_file_name || "",
    kycSubmittedAt: latestKyc?.submitted_at ? new Date(latestKyc.submitted_at).toISOString() : "",
    is2faEnabled: Boolean(row.is_2fa_enabled),
    twoFactorEnabled: Boolean(row.is_2fa_enabled),
    balance: Number(row.balance ?? 0),
    selfBalance: Number(row.self_balance ?? 0),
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
  const [fundedRows, selfRows, demoRows] = await Promise.all([
    query("SELECT * FROM funded_accounts WHERE user_id = $1 ORDER BY created_at DESC", [userId]),
    query("SELECT * FROM self_funded_accounts WHERE user_id = $1 ORDER BY created_at ASC", [userId]),
    query("SELECT * FROM demo_accounts WHERE user_id = $1 ORDER BY created_at ASC", [userId]),
  ]);

  const accounts: Record<string, any>[] = [];
  for (const f of fundedRows) {
    const size = Number(f.account_size ?? 10000);
    const bal = Number(f.balance ?? size);
    const eq = Number(f.equity ?? bal);
    const status = String(f.status || "active").toLowerCase();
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
      phase: String(f.phase || "funded"),
      accountCategory: "funded",
      breachReason: f.breach_reason || undefined,
      breachType: status === "breached" ? "hard" : undefined,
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
  if (cleanId) {
    const byId = await query("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1", [cleanId]);
    if (byId[0]) return byId[0];
  }
  if (cleanEmail) {
    const byEmail = await query(
      "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1",
      [cleanEmail]
    );
    if (byEmail[0]) return byEmail[0];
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
    if ((params.passwordHash && !existing.password_hash) || (incomingName && !String(existing.full_name || "").trim())) {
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
    `usr_${crypto.createHash("sha256").update(cleanEmail).digest("hex").slice(0, 16)}`;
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

  const refCode = generateReferralCode(`${targetId}:${cleanEmail}`);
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

async function resolveAuthUser(
  request: Request,
  env: WorkerEnv,
  query: ReturnType<typeof createQueryRunner>,
  body?: Record<string, any>
) {
  const authHeader = request.headers.get("Authorization") || "";
  let token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  if (!token) {
    const cookies = parseCookies(request.headers.get("Cookie"));
    token = cookies["bft_session"] || null;
  }
  if (token) {
    const decoded = verifySessionToken(env, token);
    if (decoded) {
      const found = await findUser(query, { userId: decoded.sub, email: decoded.email });
      if (found) return found;
    }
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

export async function handleApiRequest(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  const rawPath = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildCorsHeaders(request),
    });
  }

  try {
    const query = createQueryRunner(env);
    await ensureWorkerSchema(query);

    // 1. Health
    if ((rawPath === "/api/health" || rawPath === "/healthz") && method === "GET") {
      const check = await query<{ db_name: string; server_time: string }>(
        "SELECT current_database() AS db_name, NOW()::text AS server_time"
      );
      return jsonResponse(request, {
        ok: true,
        status: "healthy",
        database: "neon_postgresql",
        dbName: check[0]?.db_name || "neondb",
        serverTime: check[0]?.server_time || new Date().toISOString(),
        timestamp: Date.now(),
      });
    }

    // 2. Register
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
      const referralCode = rawReferral ? String(rawReferral).trim().toUpperCase().slice(0, 40) : null;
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

      const passwordHash = hashPasswordScrypt(password);
      const userRow = await upsertUserProfile(query, {
        email,
        fullName: fullName || undefined,
        sponsorCode: referralCode,
        passwordHash,
      });

      const { token, expiresAt } = createSessionToken(
        env,
        String(userRow.id),
        String(userRow.email),
        rememberMe
      );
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

      const existing = await findUser(query, { email });
      if (!existing) {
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
        if (!verifyPasswordScrypt(password, existing.password_hash)) {
          return jsonResponse(request, { ok: false, error: "Invalid email or password." }, 401);
        }
      } else {
        const hash = hashPasswordScrypt(password);
        await query("UPDATE user_profiles SET password_hash = $1, updated_at = NOW() WHERE id = $2", [
          hash,
          existing.id,
        ]);
      }

      const { token, expiresAt } = createSessionToken(
        env,
        String(existing.id),
        String(existing.email),
        rememberMe
      );
      const [latestKyc, accounts] = await Promise.all([
        getLatestKyc(query, String(existing.id)),
        getAccountsForUser(query, String(existing.id), String(existing.email)),
      ]);

      return jsonResponse(
        request,
        {
          ok: true,
          token,
          is2faRequired: Boolean(existing.is_2fa_enabled),
          user: formatUserProfile(existing, latestKyc),
          accounts,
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
      const rawReferral = body.referralCode ?? body.referral_code ?? null;
      const referralCode = rawReferral ? String(rawReferral).trim().toUpperCase() : null;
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

      const { token, expiresAt } = createSessionToken(
        env,
        String(userRow.id),
        String(userRow.email),
        rememberMe
      );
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

    // 5. Current authenticated user
    if (rawPath === "/api/auth/me" && method === "GET") {
      const userRow = await resolveAuthUser(request, env, query);
      if (!userRow) {
        return jsonResponse(request, {
          ok: false,
          authenticated: false,
          user: null,
          accounts: [],
        });
      }
      const [latestKyc, accounts] = await Promise.all([
        getLatestKyc(query, String(userRow.id)),
        getAccountsForUser(query, String(userRow.id), String(userRow.email)),
      ]);
      return jsonResponse(request, {
        ok: true,
        authenticated: true,
        user: formatUserProfile(userRow, latestKyc),
        accounts,
      });
    }

    // 6. Logout
    if (rawPath === "/api/auth/logout" && method === "POST") {
      return jsonResponse(
        request,
        { ok: true, message: "Logged out successfully." },
        200,
        { "Set-Cookie": "bft_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax" }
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
      const kycStatus = body.kycStatus ?? body.kyc_status;
      const dateOfBirth = body.dateOfBirth ?? body.date_of_birth;
      const telegramHandle = body.telegramHandle ?? body.telegram_handle;

      const updatedRows = await query(
        `UPDATE user_profiles
         SET full_name = COALESCE($1, full_name),
             phone = COALESCE($2, phone),
             country = COALESCE($3, country),
             address = COALESCE($4, address),
             date_of_birth = COALESCE($5, date_of_birth),
             telegram_handle = COALESCE($6, telegram_handle),
             avatar_url = CASE WHEN $7::boolean THEN $8 ELSE avatar_url END,
             details_confirmed = COALESCE($9, details_confirmed),
             kyc_status = COALESCE($10, kyc_status),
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
          kycStatus !== undefined ? String(kycStatus).trim().toLowerCase() : null,
          user.id,
        ]
      );

      const updated = updatedRows[0] || user;
      const latestKyc = await getLatestKyc(query, String(updated.id));
      return jsonResponse(request, {
        ok: true,
        user: formatUserProfile(updated, latestKyc),
      });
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
      await query("UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2", [
        amount,
        user.id,
      ]);
      await query("UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2", [
        amount,
        user.id,
      ]);
      return jsonResponse(request, { ok: true, demoBalance: amount });
    }

    // 10. KYC submit & status
    if ((rawPath === "/api/kyc/submit" || rawPath === "/api/kyc/auto-verify") && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) {
        return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      }
      const isAutoVerify = rawPath === "/api/kyc/auto-verify";
      const kycStatus = isAutoVerify ? "verified" : "pending";
      const kycId = `kyc_${crypto.randomBytes(6).toString("hex")}`;
      await query(
        `INSERT INTO kyc_verifications (
          id, user_id, full_name, date_of_birth, document_type, document_number,
          document_front_url, document_back_url, selfie_url,
          front_file_name, back_file_name, selfie_file_name,
          status, submitted_at, verified_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW(), $14)`,
        [
          kycId,
          user.id,
          String(body.fullName || body.full_name || user.full_name || "").trim(),
          body.dateOfBirth || body.date_of_birth || user.date_of_birth || null,
          String(body.docType || body.documentType || body.document_type || "ID Card"),
          String(body.documentNumber || body.document_number || "").trim(),
          String(body.frontDocumentUrl || body.document_front_url || ""),
          String(body.backDocumentUrl || body.document_back_url || ""),
          String(body.selfieUrl || body.selfie_url || ""),
          String(body.frontFileName || body.front_file_name || ""),
          String(body.backFileName || body.back_file_name || ""),
          String(body.selfieFileName || body.selfie_file_name || ""),
          kycStatus,
          isAutoVerify ? new Date().toISOString() : null,
        ]
      );
      const updatedRows = await query(
        `UPDATE user_profiles SET kyc_status = $1, details_confirmed = TRUE, updated_at = NOW() WHERE id = $2 RETURNING *`,
        [kycStatus, user.id]
      );
      const latestKyc = await getLatestKyc(query, String(user.id));
      return jsonResponse(request, {
        ok: true,
        kycStatus,
        user: formatUserProfile(updatedRows[0] || user, latestKyc),
        kycSubmission: latestKyc,
      });
    }

    if (rawPath === "/api/kyc/status" && method === "GET") {
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const latestKyc = await getLatestKyc(query, String(user.id));
      return jsonResponse(request, {
        ok: true,
        kycStatus: String(user.kyc_status || "unverified"),
        user: formatUserProfile(user, latestKyc),
        kycSubmission: latestKyc,
      });
    }

    // 11. Accounts
    if (rawPath === "/api/accounts" && method === "GET") {
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const accounts = await getAccountsForUser(query, String(user.id), String(user.email));
      return jsonResponse(request, { ok: true, accounts });
    }

    // 12. Trades
    if (rawPath === "/api/trades" && method === "GET") {
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const trades = await query(
        "SELECT * FROM trade_history WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200",
        [user.id]
      );
      return jsonResponse(request, { ok: true, trades });
    }

    if (rawPath === "/api/trades" && method === "POST") {
      const body = await readJsonBody(request);
      const user = await resolveAuthUser(request, env, query, body);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const tradeId = String(body.id || `trd_${crypto.randomBytes(6).toString("hex")}`);
      const accountId = String(body.accountId || body.account_id || "");
      const accountType = String(body.accountType || body.account_type || "demo");
      const asset = String(body.asset || body.symbol || "EUR/USD");
      const direction = String(body.direction || "CALL").toUpperCase();
      const amount = Number(body.amount ?? 10);
      const durationSec = Number(body.durationSeconds ?? body.duration_seconds ?? 60);
      const entryPrice = Number(body.entryPrice ?? body.strike_price ?? 0);
      const payoutPct = Number(body.payoutPercentage ?? body.payout_percentage ?? 92);

      const rows = await query(
        `INSERT INTO trade_history (
          id, user_id, account_id, account_type, asset, direction,
          amount, duration_seconds, strike_price, payout_percentage,
          outcome, pnl, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending', 0, NOW())
        ON CONFLICT (id) DO NOTHING
        RETURNING *`,
        [tradeId, user.id, accountId, accountType, asset, direction, amount, durationSec, entryPrice, payoutPct]
      );
      return jsonResponse(request, { ok: true, trade: rows[0] || { id: tradeId } }, 201);
    }

    // 13. Deposits, Withdrawals, Transactions
    if (rawPath === "/api/deposit/history" && method === "GET") {
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const deposits = await query(
        "SELECT * FROM deposits WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
        [user.id]
      );
      return jsonResponse(request, { ok: true, deposits });
    }

    if (rawPath === "/api/withdrawals" && method === "GET") {
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const withdrawals = await query(
        "SELECT * FROM withdrawals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
        [user.id]
      );
      return jsonResponse(request, { ok: true, withdrawals });
    }

    if (rawPath === "/api/transactions" && method === "GET") {
      const user = await resolveAuthUser(request, env, query);
      if (!user) return jsonResponse(request, { ok: false, error: "Unauthenticated." }, 401);
      const transactions = await query(
        "SELECT * FROM transaction_history WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200",
        [user.id]
      );
      return jsonResponse(request, { ok: true, transactions });
    }

    return jsonResponse(
      request,
      { ok: false, error: `API endpoint not found: ${method} ${rawPath}`, code: "NOT_FOUND" },
      404
    );
  } catch (err: any) {
    console.error(`[Worker ${method} ${rawPath}] Error:`, err?.message || err);
    return jsonResponse(
      request,
      { ok: false, error: err?.message || "Internal server error." },
      500
    );
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/") || url.pathname === "/healthz") {
      return handleApiRequest(request, env);
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not Found", { status: 404 });
  },
};
