import { LIVE_FUNDED_RISK_LIMITS, normalizeNowPaymentsStatus, roundMoney2 } from "./neonUnifiedEngine";

export type AdminAccountTypeFilter = "all" | "live_funded" | "self_capital" | "demo";
export type AdminAccountStateFilter =
  | "all"
  | "live_funded"
  | "self_capital"
  | "demo"
  | "active_funded"
  | "breached";
export type AdminTraderStatusFilter =
  | "all"
  | "kyc_verified"
  | "kyc_pending"
  | "kyc_unverified"
  | "two_fa_enabled"
  | "flagged";
export type AdminTradeStatusFilter = "all" | "open" | "won" | "lost" | "draw";

export interface AdminTradersQueryInput {
  q: string;
  accountState: AdminAccountStateFilter;
  status: AdminTraderStatusFilter;
  page: number;
  limit: number;
}

export interface AdminTraderTradesQueryInput {
  accountType: AdminAccountTypeFilter;
  status: AdminTradeStatusFilter;
  from: string | null;
  to: string | null;
  cursor: string | null;
  page: number;
  limit: number;
  format: "json" | "csv";
}

export interface NormalizedAdminTrade {
  id: string;
  settlementAuditId: string;
  pair: string;
  direction: "CALL" | "PUT";
  stake: number;
  payoutPct: number;
  payoutAmount: number;
  profitLoss: number;
  entryPrice: number;
  exitPrice: number | null;
  durationSeconds: number;
  status: "open" | "won" | "lost" | "draw";
  accountType: "live_funded" | "self_capital" | "demo";
  accountLabel: "Funded Account" | "Live Account" | "Demo Account";
  breachReason: string | null;
  openedAt: string;
  settledAt: string | null;
}

export interface NormalizedAdminDeposit {
  id: string;
  provider: string;
  providerPaymentId: string | null;
  orderId: string | null;
  network: string;
  amountUsd: number;
  payAmount: number | null;
  payCurrency: string | null;
  payAddress: string | null;
  status: "pending" | "success" | "failed";
  providerStatus: string | null;
  accountType: "live_funded" | "self_capital" | "demo";
  accountLabel: string;
  createdAt: string;
  updatedAt: string | null;
  creditedAt: string | null;
}

export interface TraderRiskFlagItem {
  id: string;
  category: "duration_under_30s" | "martingale" | "hedging" | "drawdown_breach";
  severity: "warning" | "critical";
  title: string;
  detail: string;
  tradeId: string | null;
  accountType: "live_funded" | "self_capital" | "demo";
  occurredAt: string;
}

export interface TraderRiskAnalysis {
  riskLevel: "low" | "elevated" | "high";
  shortDurationAttempts: number;
  martingaleFlags: number;
  hedgingFlags: number;
  breachedAccounts: number;
  flags: TraderRiskFlagItem[];
  drawdownSummary: Array<{
    accountId: string;
    accountLabel: string;
    status: string;
    initialBalance: number;
    balance: number;
    overallDrawdownPct: number;
    dailyLimitPct: number;
    overallLimitPct: number;
    breachReason: string | null;
  }>;
}

export interface AdminKpiStripMetrics {
  totalTraders: number;
  activeFunded: number;
  selfCapitalBalance: number;
  totalDeposits: number;
  pendingWithdrawals: number;
  winLossRatio: number;
  wonTradesCount: number;
  lostTradesCount: number;
}

export const ADMIN_AUDIT_SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_user_id TEXT NOT NULL,
    admin_email TEXT,
    action TEXT NOT NULL,
    target_user_id TEXT,
    summary TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created ON admin_audit_logs(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_target ON admin_audit_logs(target_user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS country_manager_applications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    user_email TEXT,
    full_name TEXT NOT NULL,
    target_country TEXT NOT NULL,
    telegram_handle TEXT NOT NULL,
    estimated_audience_size TEXT NOT NULL DEFAULT '',
    marketing_strategy TEXT NOT NULL DEFAULT '',
    social_links_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    total_referrals_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    admin_notes TEXT,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cma_status_created ON country_manager_applications(status, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS affiliate_social_submissions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    user_name TEXT,
    user_email TEXT,
    platform_type TEXT NOT NULL DEFAULT 'Social Media',
    social_links_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
];

export function formatCleanAccountTypeLabel(
  rawType: unknown
): "Funded Account" | "Live Account" | "Demo Account" {
  const s = String(rawType || "").trim().toLowerCase();
  if (s === "demo") return "Demo Account";
  if (s === "self" || s === "self_capital" || s === "self_funded" || s === "personal_live") {
    return "Live Account";
  }
  return "Funded Account";
}

export function normalizeCanonicalAccountType(
  rawType: unknown
): "live_funded" | "self_capital" | "demo" {
  const s = String(rawType || "").trim().toLowerCase();
  if (s === "demo") return "demo";
  if (s === "self" || s === "self_capital" || s === "self_funded" || s === "personal_live") {
    return "self_capital";
  }
  return "live_funded";
}

export function parseAdminTradersQuery(
  raw: Record<string, unknown>
): AdminTradersQueryInput {
  const q = String(raw.q ?? "")
    .trim()
    .slice(0, 120);

  const rawAcc = String(raw.accountState ?? "all").trim().toLowerCase();
  const allowedAcc: AdminAccountStateFilter[] = [
    "all",
    "live_funded",
    "self_capital",
    "demo",
    "active_funded",
    "breached",
  ];
  const accountState = allowedAcc.includes(rawAcc as AdminAccountStateFilter)
    ? (rawAcc as AdminAccountStateFilter)
    : "all";

  const rawStatus = String(raw.status ?? "all").trim().toLowerCase();
  const allowedStatus: AdminTraderStatusFilter[] = [
    "all",
    "kyc_verified",
    "kyc_pending",
    "kyc_unverified",
    "two_fa_enabled",
    "flagged",
  ];
  const status = allowedStatus.includes(rawStatus as AdminTraderStatusFilter)
    ? (rawStatus as AdminTraderStatusFilter)
    : "all";

  const parsedPage = Number.parseInt(String(raw.page ?? "1"), 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? Math.min(parsedPage, 1000) : 1;

  const parsedLimit = Number.parseInt(String(raw.limit ?? "25"), 10);
  const limit =
    Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.min(parsedLimit, 100) : 25;

  return { q, accountState, status, page, limit };
}

function parseIsoDateBoundary(raw: unknown): string | null {
  const clean = String(raw ?? "").trim();
  if (!clean) return null;
  const ms = Date.parse(clean);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

export function parseAdminTraderTradesQuery(
  raw: Record<string, unknown>
): AdminTraderTradesQueryInput {
  const rawAcc = String(raw.accountType ?? "all").trim().toLowerCase();
  const accountType: AdminAccountTypeFilter =
    rawAcc === "live_funded" || rawAcc === "funded"
      ? "live_funded"
      : rawAcc === "self_capital" || rawAcc === "self_funded" || rawAcc === "self"
      ? "self_capital"
      : rawAcc === "demo"
      ? "demo"
      : "all";

  const rawStatus = String(raw.status ?? "all").trim().toLowerCase();
  const status: AdminTradeStatusFilter =
    rawStatus === "open" || rawStatus === "won" || rawStatus === "lost" || rawStatus === "draw"
      ? rawStatus
      : "all";

  const from = parseIsoDateBoundary(raw.from);
  const to = parseIsoDateBoundary(raw.to);
  const cursorRaw = String(raw.cursor ?? "").trim();
  const cursor = cursorRaw && !Number.isNaN(Date.parse(cursorRaw)) ? new Date(cursorRaw).toISOString() : null;

  const parsedPage = Number.parseInt(String(raw.page ?? "1"), 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? Math.min(parsedPage, 1000) : 1;

  const format = String(raw.format ?? "json").trim().toLowerCase() === "csv" ? "csv" : "json";
  const maxLimit = format === "csv" ? 2000 : 100;
  const defaultLimit = format === "csv" ? 1000 : 25;
  const parsedLimit = Number.parseInt(String(raw.limit ?? defaultLimit), 10);
  const limit =
    Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.min(parsedLimit, maxLimit) : defaultLimit;

  return { accountType, status, from, to, cursor, page, limit, format };
}

export function maskIpAddress(rawIp: unknown): string {
  const ip = String(rawIp ?? "").trim();
  if (!ip) return "—";
  // Handle IPv4 or IPv4-mapped IPv6
  const v4Match = ip.match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4Match) {
    return `${v4Match[1]}.${v4Match[2]}.${v4Match[3]}.xxx`;
  }
  if (ip.includes(":")) {
    const parts = ip.split(":").filter((p) => p.length > 0);
    if (parts.length >= 2) {
      return `${parts.slice(0, 2).join(":")}::xxxx`;
    }
    return "ipv6::xxxx";
  }
  return "masked";
}

export function sanitizeUserAgentSummary(rawUa: unknown): string {
  const ua = String(rawUa ?? "").trim();
  if (!ua) return "Unknown client";
  let browser = "Browser";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = "Chrome";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = "Safari";
  else if (/curl|node|undici/i.test(ua)) browser = "API Client";

  let os = "";
  if (/iPhone|iPad/i.test(ua)) os = "iOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Linux/i.test(ua)) os = "Linux";

  return os ? `${browser} on ${os}` : browser;
}

export function maskEmailForLog(rawEmail: unknown): string {
  const email = String(rawEmail ?? "").trim();
  const at = email.indexOf("@");
  if (at <= 1) return email ? "***" : "";
  return `${email.slice(0, 2)}***${email.slice(at)}`;
}

export function normalizeAdminTradeStatus(rawStatus: unknown): "open" | "won" | "lost" | "draw" {
  const s = String(rawStatus ?? "open").trim().toLowerCase();
  if (s === "won" || s === "win") return "won";
  if (s === "lost" || s === "loss" || s === "breached") return "lost";
  if (s === "draw" || s === "tie" || s === "refunded" || s === "cancelled") return "draw";
  return "open";
}

export function normalizeAdminTradeRow(row: Record<string, any>): NormalizedAdminTrade {
  const status = normalizeAdminTradeStatus(row.status ?? row.outcome);
  const stake = roundMoney2(Number(row.stake_amount ?? row.investment ?? row.locked_stake ?? 0));
  const payoutPct = Number(row.payout_rate ?? row.payout_percentage ?? 92);
  const profitLossRaw = Number(row.profit_loss ?? 0);
  const creditedRaw =
    row.credited_amount !== undefined && row.credited_amount !== null
      ? Number(row.credited_amount)
      : row.payout_amount !== undefined && row.payout_amount !== null
      ? Number(row.payout_amount)
      : status === "won"
      ? roundMoney2(stake + Math.max(0, profitLossRaw))
      : status === "draw"
      ? stake
      : 0;
  const accountType = normalizeCanonicalAccountType(row.account_type);
  const openedIso = row.opened_at
    ? new Date(row.opened_at).toISOString()
    : row.created_at
    ? new Date(row.created_at).toISOString()
    : new Date().toISOString();
  const settledRaw = row.settled_at || row.closed_at || null;
  const settledIso = settledRaw ? new Date(settledRaw).toISOString() : null;
  const tradeId = String(row.id || row.legacy_trade_id || "");
  const auditId = String(row.legacy_trade_id || tradeId).slice(0, 18);

  return {
    id: tradeId,
    settlementAuditId: auditId,
    pair: String(row.asset_symbol || row.asset || "EUR/USD").toUpperCase(),
    direction: String(row.direction || "CALL").toUpperCase() === "PUT" ? "PUT" : "CALL",
    stake,
    payoutPct: Number.isFinite(payoutPct) ? payoutPct : 92,
    payoutAmount: roundMoney2(creditedRaw),
    profitLoss: roundMoney2(profitLossRaw),
    entryPrice: Number(row.entry_price ?? row.strike_price ?? 0),
    exitPrice:
      row.exit_price !== undefined && row.exit_price !== null
        ? Number(row.exit_price)
        : row.close_price !== undefined && row.close_price !== null
        ? Number(row.close_price)
        : null,
    durationSeconds: Math.max(0, Math.round(Number(row.duration_seconds ?? 60))),
    status,
    accountType,
    accountLabel: formatCleanAccountTypeLabel(accountType),
    breachReason: row.breach_reason ? String(row.breach_reason) : null,
    openedAt: openedIso,
    settledAt: settledIso,
  };
}

export function formatNetworkDisplayLabel(rawCurrency: unknown, rawNetwork?: unknown): string {
  const c = String(rawCurrency || rawNetwork || "").trim().toLowerCase();
  if (c === "usdttrc20" || c.includes("trc-20") || c.includes("trc20")) return "USDT (TRC-20)";
  if (c === "usdtbsc" || c.includes("bep-20") || c.includes("bep20")) return "USDT (BEP-20)";
  if (c === "usdtmatic" || c.includes("polygon")) return "USDT (Polygon)";
  if (c === "usdterc20" || c.includes("erc-20") || c.includes("erc20")) return "USDT (ERC-20)";
  if (c === "btc" || c.includes("bitcoin")) return "Bitcoin (BTC)";
  if (c === "trx" || c === "tron") return "TRON (TRX)";
  if (rawNetwork && String(rawNetwork).trim()) return String(rawNetwork).trim();
  if (rawCurrency && String(rawCurrency).trim()) return String(rawCurrency).trim().toUpperCase();
  return "Crypto";
}

export function normalizeAdminDepositRow(row: Record<string, any>): NormalizedAdminDeposit {
  const statusInfo = normalizeNowPaymentsStatus(
    row.status || row.payment_status || row.provider_status || "waiting"
  );
  const accountType = normalizeCanonicalAccountType(row.account_type || "self_capital");
  const createdMs = Date.parse(String(row.created_at || "")) || Date.now();
  const updatedIso = row.updated_at ? new Date(row.updated_at).toISOString() : null;
  const creditedIso = row.credited_at
    ? new Date(row.credited_at).toISOString()
    : row.completed_at
    ? new Date(row.completed_at).toISOString()
    : null;

  const rawPid = row.provider_payment_id || row.payment_id || null;
  const pid =
    rawPid && !String(rawPid).startsWith("PENDING-") ? String(rawPid) : null;

  return {
    id: String(row.id || row.order_id || pid || createdMs),
    provider: String(row.provider || "nowpayments").toLowerCase(),
    providerPaymentId: pid,
    orderId: row.order_id ? String(row.order_id) : null,
    network: formatNetworkDisplayLabel(row.pay_currency, row.network),
    amountUsd: roundMoney2(Number(row.price_amount ?? row.amount ?? 0)),
    payAmount:
      row.pay_amount !== undefined && row.pay_amount !== null ? Number(row.pay_amount) : null,
    payCurrency: row.pay_currency ? String(row.pay_currency).toUpperCase() : null,
    payAddress: row.pay_address || row.wallet_address ? String(row.pay_address || row.wallet_address) : null,
    status: statusInfo.normalizedStatus,
    providerStatus: row.provider_status || row.payment_status ? String(row.provider_status || row.payment_status) : null,
    accountType,
    accountLabel: formatCleanAccountTypeLabel(accountType),
    createdAt: new Date(createdMs).toISOString(),
    updatedAt: updatedIso,
    creditedAt: creditedIso,
  };
}

export function detectTraderRiskFlags(input: {
  trades: NormalizedAdminTrade[];
  accounts: Array<{
    id: string;
    accountType: "live_funded" | "self_capital" | "demo";
    status: string;
    initialBalance: number;
    balance: number;
    breachReason?: string | null;
  }>;
}): TraderRiskAnalysis {
  const flags: TraderRiskFlagItem[] = [];
  let shortDurationAttempts = 0;
  let martingaleFlags = 0;
  let hedgingFlags = 0;

  const chronological = [...input.trades].sort(
    (a, b) => Date.parse(a.openedAt) - Date.parse(b.openedAt)
  );

  // 1. Duration < 30s on live_funded or explicit breach tags
  for (const t of chronological) {
    const reasonUpper = String(t.breachReason || "").toUpperCase();
    if (
      (t.accountType === "live_funded" && t.durationSeconds < LIVE_FUNDED_RISK_LIMITS.minDurationSeconds) ||
      reasonUpper.includes("DURATION") ||
      reasonUpper.includes("30S")
    ) {
      shortDurationAttempts += 1;
      flags.push({
        id: `dur-${t.id}`,
        category: "duration_under_30s",
        severity: "warning",
        title: `Trade under 30s (${t.durationSeconds}s)`,
        detail: `${t.pair} ${t.direction} $${t.stake.toFixed(2)} on ${t.accountLabel}`,
        tradeId: t.id,
        accountType: t.accountType,
        occurredAt: t.openedAt,
      });
    }
  }

  // 2. Martingale detection: stake >= 1.5x immediately following a losing trade within 30 mins
  const lastLossByAccountType = new Map<string, NormalizedAdminTrade>();
  for (const t of chronological) {
    const prevLoss = lastLossByAccountType.get(t.accountType);
    const reasonUpper = String(t.breachReason || "").toUpperCase();
    const isExplicitMartingale = reasonUpper.includes("MARTINGALE");
    const elapsedMs = prevLoss ? Date.parse(t.openedAt) - Date.parse(prevLoss.openedAt) : Infinity;
    const isDetectedMartingale =
      prevLoss &&
      prevLoss.stake > 0 &&
      elapsedMs >= 0 &&
      elapsedMs <= 30 * 60 * 1000 &&
      t.stake >= prevLoss.stake * LIVE_FUNDED_RISK_LIMITS.martingaleRatioThreshold;

    if (isExplicitMartingale || (t.accountType === "live_funded" && isDetectedMartingale)) {
      martingaleFlags += 1;
      flags.push({
        id: `mart-${t.id}`,
        category: "martingale",
        severity: "critical",
        title: "Martingale stake escalation",
        detail: prevLoss
          ? `Stake $${t.stake.toFixed(2)} followed loss of $${prevLoss.stake.toFixed(2)} on ${t.pair}`
          : `Stake escalation detected on ${t.pair}`,
        tradeId: t.id,
        accountType: t.accountType,
        occurredAt: t.openedAt,
      });
    }

    if (t.status === "lost") {
      lastLossByAccountType.set(t.accountType, t);
    } else if (t.status === "won") {
      lastLossByAccountType.delete(t.accountType);
    }
  }

  // 3. Hedging detection: overlapping open windows on same pair with opposite direction
  const seenHedgeIds = new Set<string>();
  for (let i = 0; i < chronological.length; i++) {
    const a = chronological[i];
    const reasonUpper = String(a.breachReason || "").toUpperCase();
    if (reasonUpper.includes("HEDG")) {
      seenHedgeIds.add(a.id);
      hedgingFlags += 1;
      flags.push({
        id: `hedge-${a.id}`,
        category: "hedging",
        severity: "critical",
        title: "Opposing hedge attempt",
        detail: `${a.pair} ${a.direction} flagged on ${a.accountLabel}`,
        tradeId: a.id,
        accountType: a.accountType,
        occurredAt: a.openedAt,
      });
      continue;
    }

    if (a.accountType !== "live_funded") continue;
    const aStart = Date.parse(a.openedAt);
    const aEnd = a.settledAt ? Date.parse(a.settledAt) : aStart + a.durationSeconds * 1000;

    for (let j = i + 1; j < chronological.length; j++) {
      const b = chronological[j];
      if (b.accountType !== "live_funded" || b.pair !== a.pair || b.direction === a.direction) {
        continue;
      }
      const bStart = Date.parse(b.openedAt);
      if (bStart < aEnd && !seenHedgeIds.has(b.id)) {
        seenHedgeIds.add(b.id);
        hedgingFlags += 1;
        flags.push({
          id: `hedge-${b.id}`,
          category: "hedging",
          severity: "critical",
          title: `Concurrent opposing trade on ${b.pair}`,
          detail: `${a.direction} overlapped with ${b.direction} on ${b.accountLabel}`,
          tradeId: b.id,
          accountType: b.accountType,
          occurredAt: b.openedAt,
        });
      }
    }
  }

  // 4. Drawdown summary for Funded Accounts
  const fundedAccounts = input.accounts.filter((a) => a.accountType === "live_funded");
  let breachedAccounts = 0;
  const drawdownSummary = fundedAccounts.map((acc) => {
    const initial = Math.max(0, Number(acc.initialBalance || 0));
    const bal = Math.max(0, Number(acc.balance || 0));
    const ddPct =
      initial > 0 && bal < initial
        ? roundMoney2(((initial - bal) / initial) * 100)
        : 0;
    const isBreached =
      String(acc.status).toLowerCase() === "breached" ||
      ddPct >= LIVE_FUNDED_RISK_LIMITS.overallDrawdownLimitPct;
    if (isBreached) {
      breachedAccounts += 1;
      flags.push({
        id: `dd-${acc.id}`,
        category: "drawdown_breach",
        severity: "critical",
        title: "Funded account drawdown breach",
        detail: acc.breachReason || `Drawdown reached ${ddPct.toFixed(2)}% (12% max)`,
        tradeId: null,
        accountType: "live_funded",
        occurredAt: new Date().toISOString(),
      });
    }
    return {
      accountId: acc.id,
      accountLabel: formatCleanAccountTypeLabel(acc.accountType),
      status: String(acc.status || "active").toLowerCase(),
      initialBalance: roundMoney2(initial),
      balance: roundMoney2(bal),
      overallDrawdownPct: ddPct,
      dailyLimitPct: LIVE_FUNDED_RISK_LIMITS.dailyDrawdownLimitPct,
      overallLimitPct: LIVE_FUNDED_RISK_LIMITS.overallDrawdownLimitPct,
      breachReason: acc.breachReason ? String(acc.breachReason) : null,
    };
  });

  const sortedFlags = flags.sort(
    (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt)
  );
  const riskLevel: "low" | "elevated" | "high" =
    breachedAccounts > 0 || martingaleFlags > 0 || hedgingFlags > 0
      ? "high"
      : shortDurationAttempts > 0
      ? "elevated"
      : "low";

  return {
    riskLevel,
    shortDurationAttempts,
    martingaleFlags,
    hedgingFlags,
    breachedAccounts,
    flags: sortedFlags,
    drawdownSummary,
  };
}

export function formatCsvSafeCell(raw: unknown): string {
  const s = raw === null || raw === undefined ? "" : String(raw);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildTradesCsvExport(trades: NormalizedAdminTrade[]): string {
  const headers = [
    "Settlement Audit ID",
    "Pair",
    "Direction",
    "Account Type",
    "Stake (USD)",
    "Payout (%)",
    "Credited Payout (USD)",
    "Profit/Loss (USD)",
    "Entry Price",
    "Exit Price",
    "Duration (s)",
    "Status",
    "Opened At",
    "Settled At",
    "Rule Note",
  ];
  const lines = [headers.map(formatCsvSafeCell).join(",")];
  for (const t of trades) {
    lines.push(
      [
        t.settlementAuditId,
        t.pair,
        t.direction,
        t.accountLabel,
        t.stake.toFixed(2),
        t.payoutPct,
        t.payoutAmount.toFixed(2),
        t.profitLoss.toFixed(2),
        t.entryPrice,
        t.exitPrice ?? "",
        t.durationSeconds,
        t.status,
        t.openedAt,
        t.settledAt ?? "",
        t.breachReason ?? "",
      ]
        .map(formatCsvSafeCell)
        .join(",")
    );
  }
  return lines.join("\n");
}

export function computeAdminKpiStrip(raw: {
  totalTraders: number;
  activeFunded: number;
  selfCapitalBalance: number;
  totalDeposits: number;
  pendingWithdrawals: number;
  wonTradesCount: number;
  lostTradesCount: number;
}): AdminKpiStripMetrics {
  const won = Math.max(0, Number(raw.wonTradesCount || 0));
  const lost = Math.max(0, Number(raw.lostTradesCount || 0));
  const totalSettled = won + lost;
  const winLossRatio = totalSettled > 0 ? roundMoney2((won / totalSettled) * 100) : 0;

  return {
    totalTraders: Math.max(0, Math.round(Number(raw.totalTraders || 0))),
    activeFunded: Math.max(0, Math.round(Number(raw.activeFunded || 0))),
    selfCapitalBalance: roundMoney2(Number(raw.selfCapitalBalance || 0)),
    totalDeposits: roundMoney2(Number(raw.totalDeposits || 0)),
    pendingWithdrawals: Math.max(0, Math.round(Number(raw.pendingWithdrawals || 0))),
    winLossRatio,
    wonTradesCount: won,
    lostTradesCount: lost,
  };
}
