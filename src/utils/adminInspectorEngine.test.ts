import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTradesCsvExport,
  computeAdminKpiStrip,
  detectTraderRiskFlags,
  formatCleanAccountTypeLabel,
  formatCsvSafeCell,
  maskIpAddress,
  normalizeAdminDepositRow,
  normalizeAdminTradeRow,
  parseAdminTraderTradesQuery,
  parseAdminTradersQuery,
  sanitizeUserAgentSummary,
} from "./adminInspectorEngine";

test("parseAdminTradersQuery clamps limits and validates filters safely", () => {
  const parsed = parseAdminTradersQuery({
    q: "  trader@bft.io  ",
    accountState: "live_funded",
    status: "kyc_verified",
    page: "2",
    limit: "500",
  });
  assert.equal(parsed.q, "trader@bft.io");
  assert.equal(parsed.accountState, "live_funded");
  assert.equal(parsed.status, "kyc_verified");
  assert.equal(parsed.page, 2);
  assert.equal(parsed.limit, 100);

  const fallback = parseAdminTradersQuery({
    accountState: "DROP TABLE users",
    status: "unknown",
    page: "-3",
    limit: "0",
  });
  assert.equal(fallback.accountState, "all");
  assert.equal(fallback.status, "all");
  assert.equal(fallback.page, 1);
  assert.equal(fallback.limit, 25);
});

test("parseAdminTraderTradesQuery supports CSV export, dates, and account filters", () => {
  const q = parseAdminTraderTradesQuery({
    accountType: "self_funded",
    status: "won",
    from: "2026-01-01",
    to: "2026-12-31",
    format: "csv",
    limit: "1500",
  });
  assert.equal(q.accountType, "self_capital");
  assert.equal(q.status, "won");
  assert.equal(q.format, "csv");
  assert.equal(q.limit, 1500);
  assert.ok(q.from?.startsWith("2026-01-01"));
  assert.ok(q.to?.startsWith("2026-12-31"));
});

test("formatCleanAccountTypeLabel omits internal account ID clutter", () => {
  assert.equal(formatCleanAccountTypeLabel("live_funded"), "Funded Account");
  assert.equal(formatCleanAccountTypeLabel("self_capital"), "Live Account");
  assert.equal(formatCleanAccountTypeLabel("demo"), "Demo Account");
});

test("maskIpAddress and sanitizeUserAgentSummary protect raw PII", () => {
  assert.equal(maskIpAddress("203.0.113.42"), "203.0.113.xxx");
  assert.equal(maskIpAddress("::ffff:198.51.100.7"), "198.51.100.xxx");
  assert.equal(maskIpAddress("2001:0db8:85a3:0000:0000:8a2e:0370:7334"), "2001:0db8::xxxx");
  assert.equal(maskIpAddress(null), "—");
  assert.equal(
    sanitizeUserAgentSummary("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36"),
    "Chrome on macOS"
  );
});

test("normalizeAdminDepositRow normalizes NOWPayments statuses and avoids PENDING- fake IDs", () => {
  const pending = normalizeAdminDepositRow({
    id: "inv-1",
    provider: "nowpayments",
    provider_payment_id: "PENDING-1234",
    order_id: "NP-ORDER-1",
    pay_currency: "usdttrc20",
    price_amount: 300,
    pay_amount: 300.12,
    payment_status: "confirming",
    account_type: "self_capital",
    created_at: "2026-05-01T10:00:00Z",
  });
  assert.equal(pending.status, "pending");
  assert.equal(pending.providerPaymentId, null);
  assert.equal(pending.network, "USDT (TRC-20)");

  const finished = normalizeAdminDepositRow({
    id: "inv-2",
    provider_payment_id: "581294812",
    order_id: "NP-ORDER-2",
    pay_currency: "usdtbsc",
    price_amount: 500,
    payment_status: "finished",
    account_type: "live_funded",
    created_at: "2026-05-02T10:00:00Z",
  });
  assert.equal(finished.status, "success");
  assert.equal(finished.providerPaymentId, "581294812");
  assert.equal(finished.network, "USDT (BEP-20)");
});

test("detectTraderRiskFlags flags <30s, martingale doubling, and opposing hedge attempts", () => {
  const baseTrades = [
    normalizeAdminTradeRow({
      id: "t1",
      asset_symbol: "EUR/USD",
      direction: "CALL",
      stake_amount: 100,
      duration_seconds: 15,
      status: "lost",
      profit_loss: -100,
      account_type: "live_funded",
      opened_at: "2026-05-01T10:00:00Z",
      settled_at: "2026-05-01T10:00:15Z",
    }),
    normalizeAdminTradeRow({
      id: "t2",
      asset_symbol: "EUR/USD",
      direction: "PUT",
      stake_amount: 200,
      duration_seconds: 60,
      status: "open",
      profit_loss: 0,
      account_type: "live_funded",
      opened_at: "2026-05-01T10:00:10Z",
      settled_at: null,
    }),
  ];

  const analysis = detectTraderRiskFlags({
    trades: baseTrades,
    accounts: [
      {
        id: "acc-1",
        accountType: "live_funded",
        status: "active",
        initialBalance: 25000,
        balance: 24900,
      },
    ],
  });

  assert.equal(analysis.shortDurationAttempts, 1);
  assert.equal(analysis.martingaleFlags, 1);
  assert.equal(analysis.hedgingFlags, 1);
  assert.equal(analysis.riskLevel, "high");
});

test("formatCsvSafeCell and buildTradesCsvExport neutralize CSV formula injection", () => {
  assert.equal(formatCsvSafeCell("=SUM(A1:A2)"), "'=SUM(A1:A2)");
  assert.equal(formatCsvSafeCell("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0");
  const csv = buildTradesCsvExport([
    normalizeAdminTradeRow({
      id: "t-csv-1",
      asset_symbol: "BTC/USD",
      direction: "CALL",
      stake_amount: 500,
      payout_rate: 92,
      profit_loss: 460,
      credited_amount: 960,
      entry_price: 62500,
      exit_price: 62600,
      duration_seconds: 60,
      status: "won",
      account_type: "live_funded",
      breach_reason: "=1+1",
      opened_at: "2026-05-01T12:00:00Z",
      settled_at: "2026-05-01T12:01:00Z",
    }),
  ]);
  assert.ok(csv.includes("Settlement Audit ID,Pair,Direction"));
  assert.ok(csv.includes("'=1+1"));
  assert.ok(csv.includes("960.00"));
});

test("computeAdminKpiStrip calculates exact win/loss percentage and aggregates", () => {
  const kpis = computeAdminKpiStrip({
    totalTraders: 48,
    activeFunded: 19,
    selfCapitalBalance: 142350.755,
    totalDeposits: 89120.4,
    pendingWithdrawals: 3,
    wonTradesCount: 75,
    lostTradesCount: 25,
  });
  assert.equal(kpis.totalTraders, 48);
  assert.equal(kpis.activeFunded, 19);
  assert.equal(kpis.selfCapitalBalance, 142350.76);
  assert.equal(kpis.winLossRatio, 75);
});
