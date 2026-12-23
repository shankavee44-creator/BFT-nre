import test from "node:test";
import assert from "node:assert/strict";
import {
  buildEquityCurveSeries,
  buildRecentDashboardTradeRows,
  computeDashboardSummaryStats,
  computeTodayRealizedPnl,
  computeWinLossBarPercentages,
  computeWinLossTieBarPercentages,
  filterTradesMatchingAccount,
  formatDashboardProfitShareBadge,
  formatDashboardSignedUsd,
  formatDashboardUsd,
  formatRelativeSyncLabel,
  resolveNetPnlSublabel,
  resolveSyncStatusDisplay,
} from "./dashboardMetrics";

test("formatDashboardUsd and formatDashboardSignedUsd handle positive, negative, and break-even values", () => {
  assert.equal(formatDashboardUsd(1234.5), "$1,234.50");
  assert.equal(formatDashboardUsd(-50), "$50.00");
  assert.equal(formatDashboardSignedUsd(0), "$0.00");
  assert.equal(formatDashboardSignedUsd(0.002), "$0.00");
  assert.equal(formatDashboardSignedUsd(125.75), "+$125.75");
  assert.equal(formatDashboardSignedUsd(-42.1), "-$42.10");
});

test("computeWinLossBarPercentages and tie variant handle empty and settled counts", () => {
  assert.deepEqual(computeWinLossBarPercentages(0, 0), {
    winWidthPct: 0,
    lossWidthPct: 0,
    hasData: false,
  });
  const split = computeWinLossTieBarPercentages(2, 1, 1);
  assert.equal(split.hasData, true);
  assert.equal(split.winWidthPct, 50);
  assert.equal(split.tieWidthPct, 25);
  assert.equal(split.lossWidthPct, 25);
});

test("resolveNetPnlSublabel returns Break-even for zero or empty history", () => {
  assert.equal(resolveNetPnlSublabel(0, 0), "Break-even");
  assert.equal(resolveNetPnlSublabel(5, 0), "Break-even");
  assert.equal(resolveNetPnlSublabel(5, 12.5), "Net realized profit");
  assert.equal(resolveNetPnlSublabel(5, -4.2), "Net realized loss");
});

test("formatDashboardProfitShareBadge returns accurate split badges per account type", () => {
  assert.deepEqual(
    formatDashboardProfitShareBadge({ isFunded: false, isPersonalLive: true }),
    { label: "100%", isMuted: false }
  );
  assert.deepEqual(
    formatDashboardProfitShareBadge({ isFunded: true, isPersonalLive: false, fundedSplitPercent: 90 }),
    { label: "90%", isMuted: false }
  );
  assert.deepEqual(
    formatDashboardProfitShareBadge({ isFunded: false, isPersonalLive: false }),
    { label: "Demo", isMuted: true }
  );
});

test("computeTodayRealizedPnl sums only settled trades from today", () => {
  const now = new Date(2026, 11, 23, 14, 0, 0).getTime();
  const yesterday = new Date(2026, 11, 22, 23, 55, 0).getTime();
  const result = computeTodayRealizedPnl(
    [
      { status: "won", pnl: 46, endTime: now - 10_000 },
      { status: "lost", pnl: -20, endTime: now - 5_000 },
      { status: "won", pnl: 99, endTime: yesterday },
      { status: "active", pnl: 50, endTime: now },
    ],
    now
  );
  assert.equal(result.count, 2);
  assert.equal(result.pnl, 26);
});

test("buildEquityCurveSeries builds valid baseline and range series", () => {
  const now = new Date(2026, 11, 23, 14, 0, 0).getTime();
  const empty = buildEquityCurveSeries({
    trades: [],
    currentBalance: 5000,
    range: "1D",
    nowMs: now,
  });
  assert.equal(empty.hasTradesInRange, false);
  assert.equal(empty.latestEquity, 5000);
  assert.equal(empty.points.length, 3);

  const series = buildEquityCurveSeries({
    trades: [
      { status: "won", pnl: 50, endTime: now - 60 * 60 * 1000 },
      { status: "lost", pnl: -20, endTime: now - 30 * 60 * 1000 },
      { status: "won", pnl: 65, endTime: now - 5 * 60 * 1000 },
    ],
    currentBalance: 5095,
    range: "1D",
    nowMs: now,
  });
  assert.equal(series.hasTradesInRange, true);
  assert.equal(series.points[0].equity, 5000);
  assert.equal(series.latestEquity, 5095);
});

test("computeDashboardSummaryStats computes most traded asset, best trade, and win streak", () => {
  const base = 1_700_000_000_000;
  const stats = computeDashboardSummaryStats([
    { asset: "EUR/USD", status: "won", pnl: 46, endTime: base + 1000 },
    { asset: "GBP/JPY", status: "lost", pnl: -50, endTime: base + 2000 },
    { asset: "EUR/USD", status: "won", pnl: 60, endTime: base + 3000 },
    { asset: "EUR/USD", status: "won", pnl: 46, endTime: base + 4000 },
  ]);
  assert.equal(stats.mostTradedAsset, "EUR/USD");
  assert.equal(stats.bestTradePnl, 60);
  assert.equal(stats.winStreak, 2);
});

test("formatRelativeSyncLabel and buildRecentDashboardTradeRows format cleanly", () => {
  const now = 1_700_000_120_000;
  assert.equal(formatRelativeSyncLabel(null, now), "Waiting for sync");
  assert.equal(formatRelativeSyncLabel(undefined, now), "Waiting for sync");
  assert.equal(formatRelativeSyncLabel(new Date(now - 5_000).toISOString(), now), "Updated just now");
  assert.equal(formatRelativeSyncLabel(new Date(now - 180_000).toISOString(), now), "Updated 3m ago");

  const live = resolveSyncStatusDisplay("live", new Date(now - 5_000).toISOString(), now);
  assert.deepEqual(live, { mode: "live", label: "Live", detail: "Updated just now" });
  const polling = resolveSyncStatusDisplay("polling", null, now);
  assert.deepEqual(polling, { mode: "polling", label: "Polling", detail: "Waiting for sync" });
  const offline = resolveSyncStatusDisplay("offline", null, now);
  assert.deepEqual(offline, { mode: "offline", label: "Offline", detail: "Reconnecting" });

  const rows = buildRecentDashboardTradeRows([
    { id: "1", asset: "EUR/USD", direction: "CALL", investment: 50, pnl: 46, status: "won", endTime: now },
    { id: "2", asset: "BTC/USD", direction: "PUT", investment: 92, pnl: -92, status: "lost", endTime: now - 60_000 },
  ]);
  assert.equal(rows[0].typeLabel, "Buy");
  assert.equal(rows[0].isBuy, true);
  assert.equal(rows[1].typeLabel, "Sell");
  assert.equal(rows[1].isBuy, false);
});

test("filterTradesMatchingAccount matches canonical UUID, legacy ID, and demo/personal aliases", () => {
  const trades = [
    { id: "t1", accountId: "uuid-funded-1", accountTier: "funded" },
    { id: "t2", accountId: "BFT-LIVE-999", accountTier: "funded" },
    { id: "t3", accountId: "BFT-DEMO-001", accountTier: "demo" },
    { id: "t4", accountId: "BFT-10000", accountTier: "demo" },
  ];

  const fundedMatched = filterTradesMatchingAccount(trades, {
    id: "BFT-LIVE-999",
    supabaseAccountId: "uuid-funded-1",
    tier: "funded",
  });
  assert.deepEqual(fundedMatched.map((t) => t.id), ["t1", "t2"]);

  const demoMatched = filterTradesMatchingAccount(
    trades,
    { id: "uuid-demo-abc", tier: "demo", phase: "demo" },
    { allowTierFallback: true }
  );
  assert.deepEqual(demoMatched.map((t) => t.id), ["t3", "t4"]);
});
