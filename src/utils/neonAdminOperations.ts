import {
  buildTradesCsvExport,
  computeAdminKpiStrip,
  detectTraderRiskFlags,
  formatCleanAccountTypeLabel,
  maskIpAddress,
  normalizeAdminDepositRow,
  normalizeAdminTradeRow,
  normalizeCanonicalAccountType,
  parseAdminTraderTradesQuery,
  parseAdminTradersQuery,
  sanitizeUserAgentSummary,
  type AdminKpiStripMetrics,
  type NormalizedAdminDeposit,
  type NormalizedAdminTrade,
  type TraderRiskAnalysis,
} from "./adminInspectorEngine";
import { type SqlQueryFn, type SqlTransactionRunner } from "./neonLedgerOperations";
import { roundMoney2 as roundMoney } from "./neonUnifiedEngine";
import { syncPendingNowPaymentsDepositsForUser } from "./neonUnifiedOperations";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function recordAdminAuditEvent(
  runQuery: SqlQueryFn,
  params: {
    adminId: string;
    adminEmail?: string | null;
    action: string;
    targetUserId?: string | null;
    summary: string;
    metadata?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    const cleanMeta = { ...(params.metadata || {}) };
    delete (cleanMeta as any).password;
    delete (cleanMeta as any).password_hash;
    delete (cleanMeta as any).totp_secret;
    delete (cleanMeta as any).two_fa_secret;
    delete (cleanMeta as any).session_token_hash;

    await runQuery(
      `INSERT INTO admin_audit_logs (admin_user_id, admin_email, action, target_user_id, summary, metadata)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        String(params.adminId || "admin"),
        params.adminEmail ? String(params.adminEmail).trim().toLowerCase() : null,
        String(params.action || "INSPECT").slice(0, 64),
        params.targetUserId ? String(params.targetUserId).slice(0, 128) : null,
        String(params.summary || "Admin operation").slice(0, 300),
        JSON.stringify(cleanMeta),
      ]
    );
  } catch {
    // Non-blocking audit log fallback if schema init is still running
  }
}

const SENSITIVE_USER_COLUMNS = [
  "password_hash",
  "two_fa_secret",
  "totp_secret",
  "session_token_hash",
  "recovery_codes",
];

function stripSensitiveUserFields<T extends Record<string, any>>(row: T): T {
  if (!row || typeof row !== "object") return row;
  const clean = { ...row };
  for (const key of SENSITIVE_USER_COLUMNS) {
    if (key in clean) {
      delete (clean as Record<string, unknown>)[key];
    }
  }
  return clean;
}

export async function getAdminKpiStripFromNeon(
  runQuery: SqlQueryFn
): Promise<AdminKpiStripMetrics> {
  const [
    traderCountRows,
    activeFundedCanonicalRows,
    activeFundedLegacyRows,
    selfBalCanonicalRows,
    selfBalProfileRows,
    walletDepositRows,
    directDepositRows,
    invoiceDepositRows,
    withdrawalRows,
    tradeRatioRows,
  ] = await Promise.all([
    runQuery("SELECT COUNT(*)::int AS total_traders FROM user_profiles").catch(() => [
      { total_traders: 0 },
    ]),
    runQuery(
      `SELECT COUNT(*)::int AS active_funded
       FROM trading_accounts
       WHERE account_type = 'live_funded' AND LOWER(COALESCE(status, 'active')) = 'active'`
    ).catch(() => [{ active_funded: 0 }]),
    runQuery(
      `SELECT COUNT(*)::int AS active_funded
       FROM funded_accounts
       WHERE LOWER(COALESCE(status, 'active')) = 'active'`
    ).catch(() => [{ active_funded: 0 }]),
    runQuery(
      `SELECT COALESCE(SUM(balance), 0)::numeric AS self_capital_balance
       FROM trading_accounts
       WHERE account_type = 'self_capital'`
    ).catch(() => [{ self_capital_balance: 0 }]),
    runQuery(
      `SELECT COALESCE(SUM(COALESCE(self_balance, 0)), 0)::numeric AS self_capital_balance
       FROM user_profiles`
    ).catch(() => [{ self_capital_balance: 0 }]),
    runQuery(
      `SELECT COALESCE(SUM(amount), 0)::numeric AS total_deposits
       FROM wallet_transactions
       WHERE tx_type = 'deposit' AND LOWER(COALESCE(status, '')) IN ('completed', 'success', 'finished', 'approved')`
    ).catch(() => [{ total_deposits: 0 }]),
    runQuery(
      `SELECT COALESCE(SUM(COALESCE(price_amount, amount, 0)), 0)::numeric AS total_deposits
       FROM deposits
       WHERE LOWER(COALESCE(status, '')) IN ('completed', 'success', 'finished', 'approved')`
    ).catch(() => [{ total_deposits: 0 }]),
    runQuery(
      `SELECT COALESCE(SUM(price_amount), 0)::numeric AS total_deposits
       FROM nowpayments_invoices
       WHERE LOWER(COALESCE(status, '')) IN ('completed', 'success', 'finished')`
    ).catch(() => [{ total_deposits: 0 }]),
    runQuery(
      `SELECT COUNT(*)::int AS pending_withdrawals
       FROM withdrawals
       WHERE LOWER(COALESCE(status, '')) IN ('pending', 'processing')`
    ).catch(() => [{ pending_withdrawals: 0 }]),
    runQuery(
      `SELECT
         COUNT(*) FILTER (WHERE LOWER(COALESCE(status, '')) IN ('won', 'win'))::int AS won_count,
         COUNT(*) FILTER (WHERE LOWER(COALESCE(status, '')) IN ('lost', 'loss', 'breached'))::int AS lost_count
       FROM trades`
    ).catch(() => [{ won_count: 0, lost_count: 0 }]),
  ]);

  const activeFundedCanonical = Number(activeFundedCanonicalRows[0]?.active_funded ?? 0);
  const activeFundedLegacy = Number(activeFundedLegacyRows[0]?.active_funded ?? 0);
  const selfBalCanonical = Number(selfBalCanonicalRows[0]?.self_capital_balance ?? 0);
  const selfBalProfile = Number(selfBalProfileRows[0]?.self_capital_balance ?? 0);
  const walletDepTotal = Number(walletDepositRows[0]?.total_deposits ?? 0);
  const directDepTotal = Number(directDepositRows[0]?.total_deposits ?? 0);
  const invoiceDepTotal = Number(invoiceDepositRows[0]?.total_deposits ?? 0);

  return computeAdminKpiStrip({
    totalTraders: Number(traderCountRows[0]?.total_traders ?? 0),
    activeFunded: activeFundedCanonical > 0 ? activeFundedCanonical : activeFundedLegacy,
    selfCapitalBalance: selfBalCanonical > 0 ? selfBalCanonical : selfBalProfile,
    totalDeposits: Math.max(walletDepTotal, directDepTotal, invoiceDepTotal),
    pendingWithdrawals: Number(withdrawalRows[0]?.pending_withdrawals ?? 0),
    wonTradesCount: Number(tradeRatioRows[0]?.won_count ?? 0),
    lostTradesCount: Number(tradeRatioRows[0]?.lost_count ?? 0),
  });
}

async function resolveTraderIdentity(
  runQuery: SqlQueryFn,
  traderId: string
): Promise<{
  profile: Record<string, any> | null;
  canonicalUser: Record<string, any> | null;
}> {
  const cleanId = String(traderId || "").trim();
  if (!cleanId) return { profile: null, canonicalUser: null };

  let profileRows = await runQuery(
    `SELECT id, email, full_name, numeric_id, role, is_admin, kyc_status, country,
            referral_code, referred_by, self_balance, funded_balance, demo_balance,
            affiliate_balance, total_referral_earnings, two_fa_enabled, two_fa_verified_at,
            kyc_submitted_at, kyc_verified_at, kyc_reviewed_at, kyc_rejection_reason,
            created_at, updated_at
     FROM user_profiles
     WHERE id = $1 OR LOWER(email) = LOWER($1)
     LIMIT 1`,
    [cleanId]
  ).catch(async () =>
    runQuery(
      `SELECT * FROM user_profiles
       WHERE id = $1 OR LOWER(email) = LOWER($1)
       LIMIT 1`,
      [cleanId]
    ).catch(() => [])
  );

  let canonicalRows = await runQuery(
    `SELECT id, email, full_name, role, is_admin, two_fa_enabled, two_fa_verified_at,
            referral_code, referred_by_user_id, created_at, updated_at
     FROM users
     WHERE ${UUID_REGEX.test(cleanId) ? "id = $1::uuid OR" : ""} LOWER(email) = LOWER($1)
     LIMIT 1`,
    [cleanId]
  ).catch(async () =>
    runQuery(
      `SELECT * FROM users
       WHERE ${UUID_REGEX.test(cleanId) ? "id = $1::uuid OR" : ""} LOWER(email) = LOWER($1)
       LIMIT 1`,
      [cleanId]
    ).catch(() => [])
  );

  if (!profileRows[0] && canonicalRows[0]?.email) {
    profileRows = await runQuery(
      `SELECT * FROM user_profiles
       WHERE LOWER(email) = LOWER($1)
       LIMIT 1`,
      [String(canonicalRows[0].email)]
    ).catch(() => []);
  }

  if (!canonicalRows[0] && profileRows[0]?.email) {
    canonicalRows = await runQuery(
      `SELECT * FROM users
       WHERE LOWER(email) = LOWER($1)
       LIMIT 1`,
      [String(profileRows[0].email)]
    ).catch(() => []);
  }

  return {
    profile: profileRows[0] ? stripSensitiveUserFields(profileRows[0]) : null,
    canonicalUser: canonicalRows[0] ? stripSensitiveUserFields(canonicalRows[0]) : null,
  };
}

export async function listAdminTradersFromNeon(
  runQuery: SqlQueryFn,
  rawQuery: Record<string, unknown>
) {
  const filters = parseAdminTradersQuery(rawQuery);
  const cleanSearch = filters.q.trim().toLowerCase();
  const searchPattern = cleanSearch ? `%${cleanSearch}%` : null;

  const queryProfileRowsSafe = async (): Promise<Array<Record<string, any>>> => {
    try {
      const rows = await runQuery(
        `SELECT id, email, full_name, numeric_id, role, is_admin, kyc_status, country,
                referral_code, referred_by, self_balance, funded_balance, demo_balance,
                affiliate_balance, total_referral_earnings, two_fa_enabled, two_fa_verified_at,
                created_at, updated_at
         FROM user_profiles
         WHERE ($1::text IS NULL
           OR LOWER(COALESCE(email, '')) LIKE $1
           OR LOWER(COALESCE(full_name, '')) LIKE $1
           OR LOWER(COALESCE(id, '')) LIKE $1
           OR LOWER(COALESCE(numeric_id::text, '')) LIKE $1
           OR LOWER(COALESCE(referral_code, '')) LIKE $1)
         ORDER BY created_at DESC
         LIMIT 500`,
        [searchPattern]
      );
      return rows.map(stripSensitiveUserFields);
    } catch {
      // Schema-resilient fallback when optional columns (e.g. numeric_id / two_fa_verified_at) differ
      const rows = await runQuery(
        "SELECT * FROM user_profiles ORDER BY created_at DESC LIMIT 1000"
      ).catch(() => []);
      return rows
        .map(stripSensitiveUserFields)
        .filter((p) => {
          if (!cleanSearch) return true;
          const haystack = [
            p.email,
            p.full_name,
            p.id,
            p.numeric_id,
            p.referral_code,
          ]
            .map((v) => String(v ?? "").toLowerCase())
            .join(" ");
          return haystack.includes(cleanSearch);
        })
        .slice(0, 500);
    }
  };

  const [kpis, profileRows, canonicalUsers, taRows, fundedRows, selfRows, demoRows, tradeAggRows] =
    await Promise.all([
      getAdminKpiStripFromNeon(runQuery),
      queryProfileRowsSafe(),
      runQuery(
        `SELECT id, email, two_fa_enabled, two_fa_verified_at, referral_code
         FROM users`
      ).catch(() =>
        runQuery("SELECT * FROM users")
          .then((rows) => rows.map(stripSensitiveUserFields))
          .catch(() => [])
      ),
      runQuery(
        `SELECT id, user_id, account_type, initial_balance, balance, status, breach_reason, updated_at
         FROM trading_accounts`
      ).catch(() => []),
      runQuery(
        `SELECT id, user_id, account_size, balance, status, breach_reason, updated_at
         FROM funded_accounts`
      ).catch(() => []),
      runQuery(
        `SELECT id, user_id, balance, status, updated_at
         FROM self_funded_accounts`
      ).catch(() => []),
      runQuery(
        `SELECT id, user_id, balance, status, updated_at
         FROM demo_accounts`
      ).catch(() => []),
      runQuery(
        `SELECT
           t.user_id::text AS canonical_user_id,
           LOWER(COALESCE(u.email, '')) AS user_email,
           COUNT(*)::int AS total_trades,
           COUNT(*) FILTER (WHERE LOWER(COALESCE(t.status, '')) IN ('won', 'win'))::int AS won_trades,
           COUNT(*) FILTER (WHERE LOWER(COALESCE(t.status, '')) IN ('lost', 'loss', 'breached'))::int AS lost_trades,
           COUNT(*) FILTER (WHERE ta.account_type = 'live_funded' AND COALESCE(t.duration_seconds, 60) < 30)::int AS short_duration_count,
           COUNT(*) FILTER (WHERE t.breach_reason IS NOT NULL AND t.breach_reason <> '')::int AS flagged_trade_count,
           MAX(t.opened_at) AS last_trade_at
         FROM trades t
         LEFT JOIN users u ON u.id = t.user_id
         LEFT JOIN trading_accounts ta ON ta.id = t.account_id
         GROUP BY t.user_id, LOWER(COALESCE(u.email, ''))`
      ).catch(() => []),
    ]);

  const canonicalByEmail = new Map<string, Record<string, any>>();
  const emailByCanonicalId = new Map<string, string>();
  for (const cu of canonicalUsers) {
    const email = String(cu.email || "").trim().toLowerCase();
    if (email) {
      canonicalByEmail.set(email, cu);
      emailByCanonicalId.set(String(cu.id), email);
    }
  }

  const accountsByEmail = new Map<string, Array<Record<string, any>>>();
  const accountsByUserId = new Map<string, Array<Record<string, any>>>();

  const pushAccount = (keyMap: Map<string, any[]>, key: string, item: Record<string, any>) => {
    if (!key) return;
    const arr = keyMap.get(key) || [];
    arr.push(item);
    keyMap.set(key, arr);
  };

  for (const ta of taRows) {
    const uid = String(ta.user_id || "");
    const email = emailByCanonicalId.get(uid) || "";
    const normalized = {
      id: String(ta.id),
      accountType: normalizeCanonicalAccountType(ta.account_type),
      accountLabel: formatCleanAccountTypeLabel(ta.account_type),
      initialBalance: roundMoney(Number(ta.initial_balance ?? ta.balance ?? 0)),
      balance: roundMoney(Number(ta.balance ?? 0)),
      status: String(ta.status || "active").toLowerCase(),
      breachReason: ta.breach_reason ? String(ta.breach_reason) : null,
      source: "canonical",
    };
    pushAccount(accountsByUserId, uid, normalized);
    if (email) pushAccount(accountsByEmail, email, normalized);
  }

  // Fallback legacy balances if canonical accounts are missing for older rows
  const legacyAccsByUser = new Map<string, Array<Record<string, any>>>();
  for (const f of fundedRows) {
    pushAccount(legacyAccsByUser, String(f.user_id), {
      id: String(f.id),
      accountType: "live_funded",
      accountLabel: "Funded Account",
      initialBalance: roundMoney(Number(f.account_size ?? f.balance ?? 0)),
      balance: roundMoney(Number(f.balance ?? 0)),
      status: String(f.status || "active").toLowerCase(),
      breachReason: f.breach_reason ? String(f.breach_reason) : null,
      source: "legacy",
    });
  }
  for (const s of selfRows) {
    pushAccount(legacyAccsByUser, String(s.user_id), {
      id: String(s.id),
      accountType: "self_capital",
      accountLabel: "Live Account",
      initialBalance: roundMoney(Number(s.balance ?? 0)),
      balance: roundMoney(Number(s.balance ?? 0)),
      status: String(s.status || "active").toLowerCase(),
      breachReason: null,
      source: "legacy",
    });
  }
  for (const d of demoRows) {
    pushAccount(legacyAccsByUser, String(d.user_id), {
      id: String(d.id),
      accountType: "demo",
      accountLabel: "Demo Account",
      initialBalance: 10000,
      balance: roundMoney(Number(d.balance ?? 10000)),
      status: String(d.status || "active").toLowerCase(),
      breachReason: null,
      source: "legacy",
    });
  }

  const tradeAggByEmail = new Map<string, Record<string, any>>();
  const tradeAggByCanonicalId = new Map<string, Record<string, any>>();
  for (const row of tradeAggRows) {
    if (row.user_email) tradeAggByEmail.set(String(row.user_email), row);
    if (row.canonical_user_id) tradeAggByCanonicalId.set(String(row.canonical_user_id), row);
  }

  const allSummaries = profileRows.map((p) => {
    const uid = String(p.id);
    const email = String(p.email || "").trim().toLowerCase();
    const cu = canonicalByEmail.get(email);
    const cuId = cu ? String(cu.id) : "";

    const canonicalAccs =
      (cuId ? accountsByUserId.get(cuId) : undefined) ||
      accountsByEmail.get(email) ||
      [];
    const legacyAccs = legacyAccsByUser.get(uid) || [];

    // Prefer canonical trading_accounts rows per type, fall back to legacy/profile
    const mergedAccs: Array<Record<string, any>> = [];
    const hasCanonicalFunded = canonicalAccs.some((a) => a.accountType === "live_funded");
    const hasCanonicalSelf = canonicalAccs.some((a) => a.accountType === "self_capital");
    const hasCanonicalDemo = canonicalAccs.some((a) => a.accountType === "demo");

    mergedAccs.push(...canonicalAccs);
    if (!hasCanonicalFunded) {
      mergedAccs.push(...legacyAccs.filter((a) => a.accountType === "live_funded"));
    }
    if (!hasCanonicalSelf) {
      const legacySelf = legacyAccs.find((a) => a.accountType === "self_capital");
      mergedAccs.push(
        legacySelf || {
          id: `self-${uid}`,
          accountType: "self_capital",
          accountLabel: "Live Account",
          initialBalance: roundMoney(Number(p.self_balance ?? 0)),
          balance: roundMoney(Number(p.self_balance ?? 0)),
          status: "active",
          breachReason: null,
        }
      );
    }
    if (!hasCanonicalDemo) {
      const legacyDemo = legacyAccs.find((a) => a.accountType === "demo");
      mergedAccs.push(
        legacyDemo || {
          id: `demo-${uid}`,
          accountType: "demo",
          accountLabel: "Demo Account",
          initialBalance: 10000,
          balance: roundMoney(Number(p.demo_balance ?? 10000)),
          status: "active",
          breachReason: null,
        }
      );
    }

    const fundedAccounts = mergedAccs.filter((a) => a.accountType === "live_funded");
    const selfAccount = mergedAccs.find((a) => a.accountType === "self_capital");
    const demoAccount = mergedAccs.find((a) => a.accountType === "demo");

    const fundedBalance = roundMoney(
      fundedAccounts.reduce((acc, a) => acc + Number(a.balance || 0), 0)
    );
    const selfCapitalBalance = roundMoney(Number(selfAccount?.balance ?? p.self_balance ?? 0));
    const demoBalance = roundMoney(Number(demoAccount?.balance ?? p.demo_balance ?? 10000));

    const hasActiveFunded = fundedAccounts.some((a) => a.status === "active");
    const hasBreachedFunded = fundedAccounts.some((a) => a.status === "breached");

    const tAgg =
      (cuId ? tradeAggByCanonicalId.get(cuId) : undefined) ||
      tradeAggByEmail.get(email) ||
      null;
    const totalTrades = Number(tAgg?.total_trades ?? 0);
    const wonTrades = Number(tAgg?.won_trades ?? 0);
    const lostTrades = Number(tAgg?.lost_trades ?? 0);
    const winRate =
      wonTrades + lostTrades > 0
        ? roundMoney((wonTrades / (wonTrades + lostTrades)) * 100)
        : 0;
    const flagCount =
      Number(tAgg?.short_duration_count ?? 0) +
      Number(tAgg?.flagged_trade_count ?? 0) +
      (hasBreachedFunded ? 1 : 0);

    const kycStatus = String(p.kyc_status || "unverified").toLowerCase();
    const twoFaEnabled = Boolean(
      cu?.two_fa_enabled ?? p.two_fa_enabled ?? false
    );

    const accountStateBadge: "live_funded" | "breached" | "self_capital" | "demo" =
      hasActiveFunded
        ? "live_funded"
        : hasBreachedFunded
        ? "breached"
        : selfCapitalBalance > 0
        ? "self_capital"
        : "demo";

    return {
      id: uid,
      canonicalUserId: cuId || null,
      email: String(p.email || ""),
      fullName: String(p.full_name || p.email || "Trader"),
      numericId: p.numeric_id ? String(p.numeric_id) : null,
      role: p.is_admin || String(p.role || "").toLowerCase() === "admin" ? "admin" : "trader",
      kycStatus,
      twoFaEnabled,
      country: String(p.country || "United States"),
      referralCode: p.referral_code ? String(p.referral_code) : null,
      referredBy: p.referred_by ? String(p.referred_by) : null,
      fundedBalance,
      selfCapitalBalance,
      demoBalance,
      fundedAccountsCount: fundedAccounts.length,
      hasActiveFunded,
      hasBreachedFunded,
      accountStateBadge,
      totalTrades,
      wonTrades,
      lostTrades,
      winRate,
      lastTradeAt: tAgg?.last_trade_at ? new Date(tAgg.last_trade_at).toISOString() : null,
      flagCount,
      createdAt: p.created_at ? new Date(p.created_at).toISOString() : new Date().toISOString(),
    };
  });

  // Apply accountState & status filters
  const filtered = allSummaries.filter((t) => {
    if (filters.accountState === "live_funded" && t.fundedAccountsCount === 0) return false;
    if (filters.accountState === "active_funded" && !t.hasActiveFunded) return false;
    if (filters.accountState === "breached" && !t.hasBreachedFunded) return false;
    if (filters.accountState === "self_capital" && t.selfCapitalBalance <= 0) return false;
    if (filters.accountState === "demo" && (t.hasActiveFunded || t.selfCapitalBalance > 0)) {
      return false;
    }

    if (filters.status === "kyc_verified" && t.kycStatus !== "verified") return false;
    if (filters.status === "kyc_pending" && t.kycStatus !== "pending") return false;
    if (filters.status === "kyc_unverified" && (t.kycStatus === "verified" || t.kycStatus === "pending")) {
      return false;
    }
    if (filters.status === "two_fa_enabled" && !t.twoFaEnabled) return false;
    if (filters.status === "flagged" && t.flagCount === 0) return false;

    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / filters.limit));
  const safePage = Math.min(filters.page, totalPages);
  const offset = (safePage - 1) * filters.limit;
  const traders = filtered.slice(offset, offset + filters.limit);

  return {
    traders,
    total,
    page: safePage,
    limit: filters.limit,
    totalPages,
    kpis,
    syncedAt: new Date().toISOString(),
  };
}

export async function getAdminTraderInspectorDetailFromNeon(
  runQuery: SqlQueryFn,
  traderId: string
) {
  const { profile, canonicalUser } = await resolveTraderIdentity(runQuery, traderId);
  if (!profile && !canonicalUser) {
    return null;
  }

  const legacyId = String(profile?.id || canonicalUser?.id || "");
  const canonicalId = canonicalUser?.id ? String(canonicalUser.id) : null;
  const email = String(profile?.email || canonicalUser?.email || "").trim().toLowerCase();
  const refCode = String(profile?.referral_code || canonicalUser?.referral_code || "").trim();

  const [
    taRows,
    fundedRows,
    selfRows,
    demoRows,
    tradeRows,
    invoiceRows,
    depositRows,
    withdrawalRows,
    uplineProfileRows,
    referralEdgeRows,
    downlineCountsRows,
    commissionAggRows,
    sessionRows,
    auditRows,
  ] = await Promise.all([
    canonicalId
      ? runQuery(
          `SELECT id, account_type, initial_balance, balance, status, breach_reason,
                  min_trade_seconds, allow_martingale, allow_hedging, updated_at
           FROM trading_accounts
           WHERE user_id = $1::uuid
           ORDER BY CASE account_type WHEN 'live_funded' THEN 1 WHEN 'self_capital' THEN 2 ELSE 3 END, updated_at DESC`,
          [canonicalId]
        ).catch(() => [])
      : Promise.resolve([]),
    runQuery(
      `SELECT id, account_size, balance, status, breach_reason, updated_at
       FROM funded_accounts
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [legacyId]
    ).catch(() => []),
    runQuery(
      `SELECT id, balance, status, updated_at
       FROM self_funded_accounts
       WHERE user_id = $1
       ORDER BY created_at ASC`,
      [legacyId]
    ).catch(() => []),
    runQuery(
      `SELECT id, balance, status, updated_at
       FROM demo_accounts
       WHERE user_id = $1
       ORDER BY created_at ASC`,
      [legacyId]
    ).catch(() => []),
    runQuery(
      `SELECT t.*, ta.account_type
       FROM trades t
       LEFT JOIN trading_accounts ta ON ta.id = t.account_id
       WHERE ${canonicalId ? "t.user_id = $1::uuid" : "FALSE"}
       ORDER BY t.opened_at DESC
       LIMIT 250`,
      canonicalId ? [canonicalId] : []
    ).catch(async () =>
      runQuery(
        `SELECT * FROM trade_history WHERE user_id = $1 ORDER BY opened_at DESC LIMIT 250`,
        [legacyId]
      ).catch(() => [])
    ),
    runQuery(
      `SELECT id, order_id, payment_id, provider, provider_payment_id, provider_status,
              payment_status, status, price_amount, pay_amount, pay_currency, pay_address,
              account_type, created_at, updated_at, credited_at
       FROM nowpayments_invoices
       WHERE legacy_user_id = $1 ${canonicalId ? "OR user_id = $2::uuid" : ""}
       ORDER BY created_at DESC
       LIMIT 100`,
      canonicalId ? [legacyId, canonicalId] : [legacyId]
    ).catch(() => []),
    runQuery(
      `SELECT id, order_id, provider, provider_payment_id, provider_status, status,
              amount, price_amount, pay_amount, pay_currency, pay_address, network,
              account_type, created_at, updated_at, completed_at
       FROM deposits
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [legacyId]
    ).catch(() => []),
    runQuery(
      `SELECT id, account_type, amount, wallet_or_method, tx_hash, status, created_at, processed_at
       FROM withdrawals
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [legacyId]
    ).catch(() => []),
    profile?.referred_by
      ? runQuery(
          `SELECT id, email, full_name, referral_code, referred_by
           FROM user_profiles
           WHERE id = $1 OR UPPER(referral_code) = UPPER($1)
           LIMIT 1`,
          [String(profile.referred_by)]
        ).catch(() => [])
      : Promise.resolve([]),
    canonicalId
      ? runQuery(
          `SELECT re.tier_level, re.upline_user_id::text AS upline_id, u.email AS upline_email, u.full_name AS upline_name, u.referral_code
           FROM referral_edges re
           JOIN users u ON u.id = re.upline_user_id
           WHERE re.downline_user_id = $1::uuid
           ORDER BY re.tier_level ASC`,
          [canonicalId]
        ).catch(() => [])
      : Promise.resolve([]),
    canonicalId
      ? runQuery(
          `SELECT tier_level, COUNT(*)::int AS count
           FROM referral_edges
           WHERE upline_user_id = $1::uuid
           GROUP BY tier_level`,
          [canonicalId]
        ).catch(() => [])
      : Promise.resolve([]),
    canonicalId
      ? runQuery(
          `SELECT tier_level, COUNT(*)::int AS tx_count, COALESCE(SUM(commission_amount), 0)::numeric AS total_amount
           FROM affiliate_commissions
           WHERE earner_user_id = $1::uuid
           GROUP BY tier_level`,
          [canonicalId]
        ).catch(() => [])
      : Promise.resolve([]),
    canonicalId
      ? runQuery(
          `SELECT id, user_agent, ip_address, expires_at, revoked_at, created_at, last_seen_at
           FROM user_sessions
           WHERE user_id = $1::uuid
           ORDER BY last_seen_at DESC
           LIMIT 10`,
          [canonicalId]
        ).catch(() => [])
      : Promise.resolve([]),
    runQuery(
      `SELECT id, admin_user_id, admin_email, action, target_user_id, summary, created_at
       FROM admin_audit_logs
       WHERE target_user_id = $1 ${canonicalId ? "OR target_user_id = $2" : ""}
       ORDER BY created_at DESC
       LIMIT 30`,
      canonicalId ? [legacyId, canonicalId] : [legacyId]
    ).catch(() => []),
  ]);

  // Build clean accounts list (Funded Account, Live Account, Demo Account — no BFT-XXXXX clutter)
  const cleanAccounts: Array<{
    id: string;
    accountType: "live_funded" | "self_capital" | "demo";
    accountLabel: "Funded Account" | "Live Account" | "Demo Account";
    initialBalance: number;
    balance: number;
    status: string;
    breachReason: string | null;
    updatedAt: string | null;
  }> = [];

  for (const ta of taRows) {
    const type = normalizeCanonicalAccountType(ta.account_type);
    cleanAccounts.push({
      id: String(ta.id),
      accountType: type,
      accountLabel: formatCleanAccountTypeLabel(type),
      initialBalance: roundMoney(Number(ta.initial_balance ?? ta.balance ?? 0)),
      balance: roundMoney(Number(ta.balance ?? 0)),
      status: String(ta.status || "active").toLowerCase(),
      breachReason: ta.breach_reason ? String(ta.breach_reason) : null,
      updatedAt: ta.updated_at ? new Date(ta.updated_at).toISOString() : null,
    });
  }

  if (!cleanAccounts.some((a) => a.accountType === "live_funded")) {
    for (const f of fundedRows) {
      cleanAccounts.push({
        id: String(f.id),
        accountType: "live_funded",
        accountLabel: "Funded Account",
        initialBalance: roundMoney(Number(f.account_size ?? f.balance ?? 0)),
        balance: roundMoney(Number(f.balance ?? 0)),
        status: String(f.status || "active").toLowerCase(),
        breachReason: f.breach_reason ? String(f.breach_reason) : null,
        updatedAt: f.updated_at ? new Date(f.updated_at).toISOString() : null,
      });
    }
  }
  if (!cleanAccounts.some((a) => a.accountType === "self_capital")) {
    const s = selfRows[0];
    cleanAccounts.push({
      id: s ? String(s.id) : `self-${legacyId}`,
      accountType: "self_capital",
      accountLabel: "Live Account",
      initialBalance: roundMoney(Number(s?.balance ?? profile?.self_balance ?? 0)),
      balance: roundMoney(Number(s?.balance ?? profile?.self_balance ?? 0)),
      status: String(s?.status || "active").toLowerCase(),
      breachReason: null,
      updatedAt: s?.updated_at ? new Date(s.updated_at).toISOString() : null,
    });
  }
  if (!cleanAccounts.some((a) => a.accountType === "demo")) {
    const d = demoRows[0];
    cleanAccounts.push({
      id: d ? String(d.id) : `demo-${legacyId}`,
      accountType: "demo",
      accountLabel: "Demo Account",
      initialBalance: 10000,
      balance: roundMoney(Number(d?.balance ?? profile?.demo_balance ?? 10000)),
      status: String(d?.status || "active").toLowerCase(),
      breachReason: null,
      updatedAt: d?.updated_at ? new Date(d.updated_at).toISOString() : null,
    });
  }

  // Merge NOWPayments invoices + legacy deposits deduplicated by orderId/providerPaymentId
  const normalizedDepositsMap = new Map<string, NormalizedAdminDeposit>();
  for (const inv of invoiceRows) {
    const norm = normalizeAdminDepositRow(inv);
    const key = norm.orderId || norm.providerPaymentId || norm.id;
    normalizedDepositsMap.set(key, norm);
  }
  for (const dep of depositRows) {
    const norm = normalizeAdminDepositRow(dep);
    const key = norm.orderId || norm.providerPaymentId || norm.id;
    if (!normalizedDepositsMap.has(key)) {
      normalizedDepositsMap.set(key, norm);
    }
  }
  const deposits = Array.from(normalizedDepositsMap.values()).sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
  );

  const withdrawals = withdrawalRows.map((w) => {
    const amount = roundMoney(Number(w.amount ?? 0));
    const acctType = normalizeCanonicalAccountType(w.account_type || "self_capital");
    const feeRate = acctType === "live_funded" ? 0.1 : 0.03;
    const fee = roundMoney(amount * feeRate);
    return {
      id: String(w.id),
      accountType: acctType,
      accountLabel: formatCleanAccountTypeLabel(acctType),
      amount,
      fee,
      netAmount: roundMoney(amount - fee),
      destination: w.wallet_or_method ? String(w.wallet_or_method) : "Crypto / Bank",
      txHash: w.tx_hash ? String(w.tx_hash) : null,
      status: String(w.status || "pending").toLowerCase(),
      createdAt: w.created_at ? new Date(w.created_at).toISOString() : new Date().toISOString(),
      processedAt: w.processed_at ? new Date(w.processed_at).toISOString() : null,
    };
  });

  // Fallback legacy downline count if referral_edges wasn't populated for older users
  let tier1DownlineCount = 0;
  let tier2DownlineCount = 0;
  let tier3DownlineCount = 0;
  for (const row of downlineCountsRows) {
    if (Number(row.tier_level) === 1) tier1DownlineCount = Number(row.count ?? 0);
    if (Number(row.tier_level) === 2) tier2DownlineCount = Number(row.count ?? 0);
    if (Number(row.tier_level) === 3) tier3DownlineCount = Number(row.count ?? 0);
  }
  if (tier1DownlineCount === 0 && (refCode || legacyId)) {
    const fallbackDownline = await runQuery(
      `SELECT COUNT(*)::int AS cnt
       FROM user_profiles
       WHERE referred_by = $1 OR ($2 <> '' AND UPPER(referred_by) = UPPER($2))`,
      [legacyId, refCode]
    ).catch(() => [{ cnt: 0 }]);
    tier1DownlineCount = Number(fallbackDownline[0]?.cnt ?? 0);
  }

  const tierEarnings = { tier1: 0, tier2: 0, tier3: 0 };
  for (const c of commissionAggRows) {
    if (Number(c.tier_level) === 1) tierEarnings.tier1 = roundMoney(Number(c.total_amount ?? 0));
    if (Number(c.tier_level) === 2) tierEarnings.tier2 = roundMoney(Number(c.total_amount ?? 0));
    if (Number(c.tier_level) === 3) tierEarnings.tier3 = roundMoney(Number(c.total_amount ?? 0));
  }

  const uplines = referralEdgeRows.map((u) => ({
    tierLevel: Number(u.tier_level),
    id: String(u.upline_id),
    email: String(u.upline_email || ""),
    fullName: String(u.upline_name || u.upline_email || ""),
    referralCode: u.referral_code ? String(u.referral_code) : null,
  }));
  if (uplines.length === 0 && uplineProfileRows[0]) {
    uplines.push({
      tierLevel: 1,
      id: String(uplineProfileRows[0].id),
      email: String(uplineProfileRows[0].email || ""),
      fullName: String(uplineProfileRows[0].full_name || uplineProfileRows[0].email || ""),
      referralCode: uplineProfileRows[0].referral_code
        ? String(uplineProfileRows[0].referral_code)
        : null,
    });
  }

  const normalizedTrades: NormalizedAdminTrade[] = tradeRows.map(normalizeAdminTradeRow);
  const riskAnalysis: TraderRiskAnalysis = detectTraderRiskFlags({
    trades: normalizedTrades,
    accounts: cleanAccounts,
  });

  const sessions = sessionRows.map((s) => ({
    id: String(s.id),
    deviceSummary: sanitizeUserAgentSummary(s.user_agent),
    maskedIp: maskIpAddress(s.ip_address),
    status: s.revoked_at
      ? "revoked"
      : Date.parse(String(s.expires_at || "")) < Date.now()
      ? "expired"
      : "active",
    createdAt: s.created_at ? new Date(s.created_at).toISOString() : null,
    lastSeenAt: s.last_seen_at ? new Date(s.last_seen_at).toISOString() : null,
  }));

  const auditLog = auditRows.map((a) => ({
    id: String(a.id),
    action: String(a.action || "INSPECT"),
    adminEmail: a.admin_email ? String(a.admin_email) : String(a.admin_user_id || "admin"),
    summary: String(a.summary || ""),
    createdAt: a.created_at ? new Date(a.created_at).toISOString() : new Date().toISOString(),
  }));

  const wonCount = normalizedTrades.filter((t) => t.status === "won").length;
  const lostCount = normalizedTrades.filter((t) => t.status === "lost").length;

  return {
    profile: {
      id: legacyId,
      canonicalUserId: canonicalId,
      email,
      fullName: String(profile?.full_name || canonicalUser?.full_name || email || "Trader"),
      numericId: profile?.numeric_id ? String(profile.numeric_id) : null,
      role:
        profile?.is_admin ||
        canonicalUser?.is_admin ||
        String(profile?.role || canonicalUser?.role || "").toLowerCase() === "admin"
          ? "admin"
          : "trader",
      country: String(profile?.country || "United States"),
      kycStatus: String(profile?.kyc_status || "unverified").toLowerCase(),
      kycSubmittedAt: profile?.kyc_submitted_at
        ? new Date(profile.kyc_submitted_at).toISOString()
        : null,
      kycVerifiedAt: profile?.kyc_verified_at
        ? new Date(profile.kyc_verified_at).toISOString()
        : null,
      kycRejectionReason: profile?.kyc_rejection_reason
        ? String(profile.kyc_rejection_reason)
        : null,
      twoFaEnabled: Boolean(canonicalUser?.two_fa_enabled ?? profile?.two_fa_enabled ?? false),
      twoFaVerifiedAt:
        canonicalUser?.two_fa_verified_at || profile?.two_fa_verified_at
          ? new Date(
              canonicalUser?.two_fa_verified_at || profile?.two_fa_verified_at
            ).toISOString()
          : null,
      referralCode: refCode || null,
      referredBy: profile?.referred_by ? String(profile.referred_by) : null,
      affiliateBalance: roundMoney(Number(profile?.affiliate_balance ?? 0)),
      totalReferralEarnings: roundMoney(Number(profile?.total_referral_earnings ?? 0)),
      createdAt:
        profile?.created_at || canonicalUser?.created_at
          ? new Date(profile?.created_at || canonicalUser?.created_at).toISOString()
          : new Date().toISOString(),
    },
    accounts: cleanAccounts,
    referrals: {
      rates: { tier1: 10, tier2: 5, tier3: 8 },
      uplines,
      downlineCounts: {
        tier1: tier1DownlineCount,
        tier2: tier2DownlineCount,
        tier3: tier3DownlineCount,
        total: tier1DownlineCount + tier2DownlineCount + tier3DownlineCount,
      },
      tierEarnings,
    },
    stats: {
      recentTradesCount: normalizedTrades.length,
      wonCount,
      lostCount,
      winRate:
        wonCount + lostCount > 0 ? roundMoney((wonCount / (wonCount + lostCount)) * 100) : 0,
    },
    deposits,
    withdrawals,
    riskAnalysis,
    sessions,
    auditLog,
    syncedAt: new Date().toISOString(),
  };
}

export async function listAdminTraderTradesFromNeon(
  runQuery: SqlQueryFn,
  traderId: string,
  rawQuery: Record<string, unknown>
) {
  const queryParams = parseAdminTraderTradesQuery(rawQuery);
  const { profile, canonicalUser } = await resolveTraderIdentity(runQuery, traderId);
  if (!profile && !canonicalUser) {
    return null;
  }

  const legacyId = String(profile?.id || canonicalUser?.id || "");
  const canonicalId = canonicalUser?.id ? String(canonicalUser.id) : null;

  let rawRows: Array<Record<string, any>> = [];
  if (canonicalId) {
    rawRows = await runQuery(
      `SELECT t.*, ta.account_type
       FROM trades t
       LEFT JOIN trading_accounts ta ON ta.id = t.account_id
       WHERE t.user_id = $1::uuid
         AND ($2::text = 'all' OR COALESCE(ta.account_type, 'self_capital') = $2)
         AND ($3::timestamptz IS NULL OR t.opened_at >= $3::timestamptz)
         AND ($4::timestamptz IS NULL OR t.opened_at <= $4::timestamptz)
       ORDER BY t.opened_at DESC
       LIMIT 2000`,
      [
        canonicalId,
        queryParams.accountType,
        queryParams.from,
        queryParams.to,
      ]
    ).catch(() => []);
  }

  if (rawRows.length === 0 && legacyId) {
    rawRows = await runQuery(
      `SELECT *
       FROM trade_history
       WHERE user_id = $1
         AND ($2::timestamptz IS NULL OR opened_at >= $2::timestamptz)
         AND ($3::timestamptz IS NULL OR opened_at <= $3::timestamptz)
       ORDER BY opened_at DESC
       LIMIT 2000`,
      [legacyId, queryParams.from, queryParams.to]
    ).catch(() => []);
  }

  let normalized = rawRows.map(normalizeAdminTradeRow);

  if (queryParams.accountType !== "all") {
    normalized = normalized.filter((t) => t.accountType === queryParams.accountType);
  }
  if (queryParams.status !== "all") {
    normalized = normalized.filter((t) => t.status === queryParams.status);
  }
  if (queryParams.cursor) {
    const cursorMs = Date.parse(queryParams.cursor);
    normalized = normalized.filter((t) => Date.parse(t.openedAt) < cursorMs);
  }

  const total = normalized.length;
  if (queryParams.format === "csv") {
    const sliced = normalized.slice(0, queryParams.limit);
    return {
      format: "csv" as const,
      csv: buildTradesCsvExport(sliced),
      total,
      syncedAt: new Date().toISOString(),
    };
  }

  const totalPages = Math.max(1, Math.ceil(total / queryParams.limit));
  const safePage = Math.min(queryParams.page, totalPages);
  const offset = queryParams.cursor ? 0 : (safePage - 1) * queryParams.limit;
  const trades = normalized.slice(offset, offset + queryParams.limit);
  const nextCursor =
    offset + trades.length < total && trades.length > 0
      ? trades[trades.length - 1].openedAt
      : null;

  return {
    format: "json" as const,
    trades,
    total,
    page: safePage,
    limit: queryParams.limit,
    totalPages,
    nextCursor,
    syncedAt: new Date().toISOString(),
  };
}

export async function syncTraderNowPaymentsFromNeon(
  runQuery: SqlQueryFn,
  runTx: SqlTransactionRunner,
  traderId: string,
  npApiKey?: string | null
) {
  const { profile, canonicalUser } = await resolveTraderIdentity(runQuery, traderId);
  if (!profile && !canonicalUser) {
    return null;
  }

  const userProfile = profile || {
    id: String(canonicalUser?.id || traderId),
    email: String(canonicalUser?.email || ""),
  };

  const syncResult = await syncPendingNowPaymentsDepositsForUser(
    runQuery,
    runTx,
    userProfile,
    npApiKey
  ).catch((err: any) => ({
    syncedCount: 0,
    updatedCount: 0,
    creditedCount: 0,
    errors: [err?.message || "Sync skipped"],
  }));

  const legacyId = String(profile?.id || canonicalUser?.id || "");
  const canonicalId = canonicalUser?.id ? String(canonicalUser.id) : null;
  const [invoiceRows, depositRows] = await Promise.all([
    runQuery(
      `SELECT id, order_id, payment_id, provider, provider_payment_id, provider_status,
              payment_status, status, price_amount, pay_amount, pay_currency, pay_address,
              account_type, created_at, updated_at, credited_at
       FROM nowpayments_invoices
       WHERE legacy_user_id = $1 ${canonicalId ? "OR user_id = $2::uuid" : ""}
       ORDER BY created_at DESC
       LIMIT 100`,
      canonicalId ? [legacyId, canonicalId] : [legacyId]
    ).catch(() => []),
    runQuery(
      `SELECT id, order_id, provider, provider_payment_id, provider_status, status,
              amount, price_amount, pay_amount, pay_currency, pay_address, network,
              account_type, created_at, updated_at, completed_at
       FROM deposits
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [legacyId]
    ).catch(() => []),
  ]);

  const map = new Map<string, NormalizedAdminDeposit>();
  for (const inv of invoiceRows) {
    const n = normalizeAdminDepositRow(inv);
    map.set(n.orderId || n.providerPaymentId || n.id, n);
  }
  for (const dep of depositRows) {
    const n = normalizeAdminDepositRow(dep);
    const key = n.orderId || n.providerPaymentId || n.id;
    if (!map.has(key)) map.set(key, n);
  }

  return {
    ok: true,
    syncResult,
    deposits: Array.from(map.values()).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    ),
    syncedAt: new Date().toISOString(),
  };
}

function parseJsonStringArraySafe(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item || "").trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item || "").trim()).filter(Boolean);
      }
    } catch {
      return raw
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
    }
  }
  return [];
}

function normalizeCountryManagerAppRow(row: Record<string, any>) {
  return {
    id: String(row.id),
    userId: String(row.user_id || ""),
    userEmail: row.user_email ? String(row.user_email) : "",
    fullName: String(row.full_name || row.user_email || "Applicant"),
    targetCountry: String(row.target_country || ""),
    telegramHandle: String(row.telegram_handle || ""),
    estimatedAudienceSize: String(row.estimated_audience_size || ""),
    marketingStrategy: String(row.marketing_strategy || ""),
    socialLinks: parseJsonStringArraySafe(row.social_links_json ?? row.social_links),
    totalReferralsCount: Number(row.total_referrals_count ?? 0),
    status: String(row.status || "pending").toLowerCase(),
    adminNotes: row.admin_notes ? String(row.admin_notes) : "",
    reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : undefined,
    createdAt: row.created_at
      ? new Date(row.created_at).toISOString()
      : new Date().toISOString(),
  };
}

export async function listAdminCountryManagerApplicationsFromNeon(
  runQuery: SqlQueryFn,
  statusFilter?: string
) {
  const cleanStatus = String(statusFilter || "all").trim().toLowerCase();
  const rows = await runQuery(
    `SELECT id, user_id, user_email, full_name, target_country, telegram_handle,
            estimated_audience_size, marketing_strategy, social_links_json,
            total_referrals_count, status, admin_notes, reviewed_at, created_at
     FROM country_manager_applications
     WHERE ($1::text = 'all' OR LOWER(COALESCE(status, 'pending')) = $1)
     ORDER BY created_at DESC
     LIMIT 300`,
    [cleanStatus || "all"]
  ).catch(() => []);

  return rows.map(normalizeCountryManagerAppRow);
}

export async function updateAdminCountryManagerApplicationInNeon(
  runQuery: SqlQueryFn,
  params: {
    appId: string;
    nextStatus: "approved" | "rejected";
    notesOrReason?: string;
    adminUser: { id: string; email?: string | null };
  }
) {
  const cleanId = String(params.appId || "").trim();
  const cleanNotes = String(params.notesOrReason || "").trim().slice(0, 600) || null;
  if (!cleanId) {
    return null;
  }

  const updated = await runQuery(
    `UPDATE country_manager_applications
     SET status = $1,
         admin_notes = COALESCE($2, admin_notes),
         reviewed_at = NOW(),
         updated_at = NOW()
     WHERE id = $3
     RETURNING *`,
    [params.nextStatus, cleanNotes, cleanId]
  ).catch(() => []);

  const row = updated[0];
  if (row?.user_id) {
    await runQuery(
      `UPDATE user_profiles
       SET country_manager_status = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [params.nextStatus, String(row.user_id)]
    ).catch(() => {});
  }

  await recordAdminAuditEvent(runQuery, {
    adminId: String(params.adminUser.id),
    adminEmail: params.adminUser.email,
    action: params.nextStatus === "approved" ? "APPROVE_COUNTRY_MANAGER" : "REJECT_COUNTRY_MANAGER",
    targetUserId: row?.user_id ? String(row.user_id) : cleanId,
    summary:
      params.nextStatus === "approved"
        ? `Approved Country Manager application ${cleanId}`
        : `Rejected Country Manager application ${cleanId}`,
  });

  return row ? normalizeCountryManagerAppRow(row) : null;
}

export async function listAdminAffiliateSocialSubmissionsFromNeon(runQuery: SqlQueryFn) {
  const [tableRows, profileRows] = await Promise.all([
    runQuery(
      `SELECT id, user_id, user_name, user_email, platform_type, social_links_json,
              submitted_at, created_at
       FROM affiliate_social_submissions
       ORDER BY created_at DESC
       LIMIT 300`
    ).catch(() => []),
    runQuery(
      `SELECT id, full_name, email, affiliate_profile_locked,
              social_platform_type, social_platform_links, updated_at, created_at
       FROM user_profiles
       WHERE affiliate_profile_locked = TRUE
       ORDER BY updated_at DESC
       LIMIT 300`
    ).catch(() => []),
  ]);

  const byUserId = new Map<string, Record<string, any>>();
  for (const r of tableRows) {
    const uid = String(r.user_id || r.id || "");
    if (!uid || byUserId.has(uid)) continue;
    const links = parseJsonStringArraySafe(r.social_links_json);
    byUserId.set(uid, {
      userId: uid,
      userName: String(r.user_name || r.user_email || uid),
      userEmail: r.user_email ? String(r.user_email) : "",
      platformType: String(r.platform_type || "Social Media"),
      socialLinks: links,
      locked: true,
      submittedAt: r.submitted_at
        ? new Date(r.submitted_at).toISOString()
        : r.created_at
        ? new Date(r.created_at).toISOString()
        : new Date().toISOString(),
    });
  }

  for (const p of profileRows) {
    const uid = String(p.id || "");
    if (!uid || byUserId.has(uid)) continue;
    const links = parseJsonStringArraySafe(p.social_platform_links);
    if (links.length === 0 && !p.social_platform_type) continue;
    byUserId.set(uid, {
      userId: uid,
      userName: String(p.full_name || p.email || uid),
      userEmail: p.email ? String(p.email) : "",
      platformType: String(p.social_platform_type || "Social Media"),
      socialLinks: links,
      locked: true,
      submittedAt: p.updated_at
        ? new Date(p.updated_at).toISOString()
        : p.created_at
        ? new Date(p.created_at).toISOString()
        : new Date().toISOString(),
    });
  }

  return Array.from(byUserId.values());
}

