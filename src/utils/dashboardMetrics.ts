/**
 * Pure formatting and metric helpers for the minimalist 4x2 BFT Trading Dashboard.
 */

export function formatDashboardUsd(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `$${Math.abs(safe).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDashboardSignedUsd(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  if (Math.abs(safe) < 0.005) return "$0.00";
  return `${safe > 0 ? "+" : "-"}${formatDashboardUsd(safe)}`;
}

export function computeWinLossBarPercentages(
  wonCount: number,
  lostCount: number
): { winWidthPct: number; lossWidthPct: number; hasData: boolean } {
  const won = Math.max(0, Math.floor(Number.isFinite(wonCount) ? wonCount : 0));
  const lost = Math.max(0, Math.floor(Number.isFinite(lostCount) ? lostCount : 0));
  const total = won + lost;
  if (total <= 0) {
    return { winWidthPct: 0, lossWidthPct: 0, hasData: false };
  }
  const winWidthPct = Number(((won / total) * 100).toFixed(2));
  const lossWidthPct = Number((100 - winWidthPct).toFixed(2));
  return { winWidthPct, lossWidthPct, hasData: true };
}

export function resolveNetPnlSublabel(closedCount: number, netPnl: number): string {
  if (closedCount <= 0 || Math.abs(netPnl) < 0.005) {
    return "Break-even";
  }
  return netPnl > 0 ? "Net realized profit" : "Net realized loss";
}

export function formatDashboardProfitShareBadge(params: {
  isFunded: boolean;
  isPersonalLive: boolean;
  fundedSplitPercent?: number;
}): { label: string; isMuted: boolean } {
  if (params.isFunded) {
    const pct = Math.max(1, Math.min(100, Math.round(params.fundedSplitPercent || 90)));
    return { label: `${pct}%`, isMuted: false };
  }
  if (params.isPersonalLive) {
    return { label: "100%", isMuted: false };
  }
  return { label: "Demo", isMuted: true };
}
