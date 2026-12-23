import test from "node:test";
import assert from "node:assert/strict";
import {
  computeWinLossBarPercentages,
  formatDashboardProfitShareBadge,
  formatDashboardSignedUsd,
  formatDashboardUsd,
  resolveNetPnlSublabel,
} from "./dashboardMetrics";

test("formatDashboardUsd and formatDashboardSignedUsd handle positive, negative, and break-even values", () => {
  assert.equal(formatDashboardUsd(1234.5), "$1,234.50");
  assert.equal(formatDashboardUsd(-50), "$50.00");
  assert.equal(formatDashboardSignedUsd(0), "$0.00");
  assert.equal(formatDashboardSignedUsd(0.002), "$0.00");
  assert.equal(formatDashboardSignedUsd(125.75), "+$125.75");
  assert.equal(formatDashboardSignedUsd(-42.1), "-$42.10");
});

test("computeWinLossBarPercentages handles empty and settled counts cleanly", () => {
  assert.deepEqual(computeWinLossBarPercentages(0, 0), {
    winWidthPct: 0,
    lossWidthPct: 0,
    hasData: false,
  });
  const split = computeWinLossBarPercentages(3, 1);
  assert.equal(split.hasData, true);
  assert.equal(split.winWidthPct, 75);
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
