/**
 * Pure formatting, equity-curve, and summary analytics helpers
 * for the BFT Trading Dashboard. Runtime-agnostic & unit-tested.
 */

import type { BinaryTrade } from "../types";

export type EquityCurveRange = "1D" | "7D" | "30D" | "All";

export const EQUITY_CURVE_RANGES: readonly EquityCurveRange[] = [
  "1D",
  "7D",
  "30D",
  "All",
] as const;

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
  const res = computeWinLossTieBarPercentages(wonCount, lostCount, 0);
  return {
    winWidthPct: res.winWidthPct,
    lossWidthPct: res.lossWidthPct,
    hasData: res.hasData,
  };
}

export function computeWinLossTieBarPercentages(
  wonCount: number,
  lostCount: number,
  tieCount: number = 0
): {
  winWidthPct: number;
  lossWidthPct: number;
  tieWidthPct: number;
  hasData: boolean;
} {
  const won = Math.max(0, Math.floor(Number.isFinite(wonCount) ? wonCount : 0));
  const lost = Math.max(0, Math.floor(Number.isFinite(lostCount) ? lostCount : 0));
  const tie = Math.max(0, Math.floor(Number.isFinite(tieCount) ? tieCount : 0));
  const total = won + lost + tie;
  if (total <= 0) {
    return { winWidthPct: 0, lossWidthPct: 0, tieWidthPct: 0, hasData: false };
  }
  const winWidthPct = Number(((won / total) * 100).toFixed(2));
  const tieWidthPct = Number(((tie / total) * 100).toFixed(2));
  const lossWidthPct = Number(Math.max(0, 100 - winWidthPct - tieWidthPct).toFixed(2));
  return { winWidthPct, lossWidthPct, tieWidthPct, hasData: true };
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

function getTradeTimestampMs(trade: Partial<BinaryTrade>): number {
  const rawEnd = Number(trade.endTime ?? trade.settledAt ?? 0);
  if (Number.isFinite(rawEnd) && rawEnd > 0) return rawEnd;
  const rawStart = Number(trade.startTime ?? trade.createdAt ?? 0);
  if (Number.isFinite(rawStart) && rawStart > 0) return rawStart;
  return 0;
}

function isSettledTrade(trade: Partial<BinaryTrade>): boolean {
  const s = String(trade.status || "").toLowerCase();
  return s === "won" || s === "lost" || s === "draw" || s === "tie";
}

export function resolveTradeRealizedPnl(trade: Partial<BinaryTrade>): number {
  const raw = Number(trade.pnl);
  if (Number.isFinite(raw)) return raw;
  const status = String(trade.status || "").toLowerCase();
  const inv = Math.max(0, Number(trade.investment || 0));
  if (status === "lost") return -inv;
  if (status === "won") {
    const pct = Number(trade.payoutPercentage ?? 85);
    return inv * (pct / 100);
  }
  return 0;
}

export function computeTodayRealizedPnl(
  trades: Partial<BinaryTrade>[],
  nowMs: number = Date.now()
): { pnl: number; count: number } {
  const now = new Date(nowMs);
  const startOfDayMs = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();

  let pnl = 0;
  let count = 0;
  for (const t of trades) {
    if (!isSettledTrade(t)) continue;
    const ts = getTradeTimestampMs(t);
    if (ts >= startOfDayMs) {
      pnl += resolveTradeRealizedPnl(t);
      count += 1;
    }
  }
  return {
    pnl: Math.abs(pnl) < 0.005 ? 0 : Number(pnl.toFixed(2)),
    count,
  };
}

export interface EquityCurvePoint {
  label: string;
  equity: number;
  timestamp: number;
}

export function buildEquityCurveSeries(params: {
  trades: Partial<BinaryTrade>[];
  currentBalance: number;
  range: EquityCurveRange;
  nowMs?: number;
}): {
  points: EquityCurvePoint[];
  hasTradesInRange: boolean;
  minEquity: number;
  maxEquity: number;
  latestEquity: number;
} {
  const nowMs = params.nowMs ?? Date.now();
  const safeCurrent = Number.isFinite(params.currentBalance) ? params.currentBalance : 0;

  const windowMsMap: Record<EquityCurveRange, number> = {
    "1D": 24 * 60 * 60 * 1000,
    "7D": 7 * 24 * 60 * 60 * 1000,
    "30D": 30 * 24 * 60 * 60 * 1000,
    All: Infinity,
  };
  const cutoffMs =
    windowMsMap[params.range] === Infinity ? 0 : nowMs - windowMsMap[params.range];

  const settledInRange = params.trades
    .filter((t) => isSettledTrade(t))
    .map((t) => ({ ts: getTradeTimestampMs(t), pnl: resolveTradeRealizedPnl(t) }))
    .filter((t) => t.ts === 0 || t.ts >= cutoffMs)
    .sort((a, b) => a.ts - b.ts);

  const formatAxisLabel = (ts: number): string => {
    if (!ts || !Number.isFinite(ts)) return "";
    const d = new Date(ts);
    if (params.range === "1D") {
      return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    }
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };

  if (settledInRange.length === 0) {
    const startTs = params.range === "1D" ? nowMs - 3 * 60 * 60 * 1000 : nowMs - 24 * 60 * 60 * 1000;
    const midTs = Math.round((startTs + nowMs) / 2);
    const pad = Math.max(25, Math.abs(safeCurrent) * 0.01);
    return {
      points: [
        { label: formatAxisLabel(startTs), equity: Number(safeCurrent.toFixed(2)), timestamp: startTs },
        { label: formatAxisLabel(midTs), equity: Number(safeCurrent.toFixed(2)), timestamp: midTs },
        { label: formatAxisLabel(nowMs), equity: Number(safeCurrent.toFixed(2)), timestamp: nowMs },
      ],
      hasTradesInRange: false,
      minEquity: Math.max(0, Number((safeCurrent - pad).toFixed(2))),
      maxEquity: Number((safeCurrent + pad).toFixed(2)),
      latestEquity: Number(safeCurrent.toFixed(2)),
    };
  }

  const netRangePnl = settledInRange.reduce((sum, t) => sum + t.pnl, 0);
  const startEquity = safeCurrent - netRangePnl;
  const firstTs = settledInRange[0].ts || nowMs - 60 * 60 * 1000;
  const points: EquityCurvePoint[] = [
    {
      label: formatAxisLabel(Math.max(0, firstTs - 60_000)),
      equity: Number(startEquity.toFixed(2)),
      timestamp: Math.max(0, firstTs - 60_000),
    },
  ];

  let running = startEquity;
  for (const item of settledInRange) {
    running += item.pnl;
    points.push({
      label: formatAxisLabel(item.ts || nowMs),
      equity: Number(running.toFixed(2)),
      timestamp: item.ts || nowMs,
    });
  }

  const values = points.map((p) => p.equity);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const spread = rawMax - rawMin;
  const pad = spread > 0 ? spread * 0.25 : Math.max(25, Math.abs(safeCurrent) * 0.01);

  return {
    points,
    hasTradesInRange: true,
    minEquity: Math.max(0, Number((rawMin - pad).toFixed(2))),
    maxEquity: Number((rawMax + pad).toFixed(2)),
    latestEquity: points[points.length - 1].equity,
  };
}

export function computeDashboardSummaryStats(trades: Partial<BinaryTrade>[]): {
  mostTradedAsset: string;
  bestTradePnl: number;
  winStreak: number;
} {
  const settled = trades.filter((t) => isSettledTrade(t));
  if (settled.length === 0) {
    return {
      mostTradedAsset: "—",
      bestTradePnl: 0,
      winStreak: 0,
    };
  }

  const assetCounts = new Map<string, number>();
  let bestTradePnl = 0;
  for (const t of settled) {
    const asset = String(t.asset || "").trim().toUpperCase();
    if (asset) {
      assetCounts.set(asset, (assetCounts.get(asset) || 0) + 1);
    }
    const pnl = resolveTradeRealizedPnl(t);
    if (pnl > bestTradePnl) {
      bestTradePnl = pnl;
    }
  }

  let mostTradedAsset = "—";
  let highestCount = 0;
  for (const [asset, count] of assetCounts.entries()) {
    if (count > highestCount) {
      highestCount = count;
      mostTradedAsset = asset;
    }
  }

  // Current active win streak from most recent settled trade backwards (fallback to best streak if currently 0)
  const ordered = [...settled].sort((a, b) => getTradeTimestampMs(b) - getTradeTimestampMs(a));
  let currentStreak = 0;
  for (const t of ordered) {
    if (String(t.status || "").toLowerCase() === "won") {
      currentStreak += 1;
    } else {
      break;
    }
  }

  let bestStreak = 0;
  let runningStreak = 0;
  for (const t of [...ordered].reverse()) {
    if (String(t.status || "").toLowerCase() === "won") {
      runningStreak += 1;
      if (runningStreak > bestStreak) bestStreak = runningStreak;
    } else {
      runningStreak = 0;
    }
  }

  return {
    mostTradedAsset,
    bestTradePnl: Number(bestTradePnl.toFixed(2)),
    winStreak: currentStreak > 0 ? currentStreak : bestStreak,
  };
}

export type DashboardSyncMode = "live" | "polling" | "offline";

export function formatRelativeSyncLabel(
  syncedAtIso?: string | null,
  nowMs: number = Date.now()
): string {
  if (!syncedAtIso) return "Waiting for sync";
  const ts = Date.parse(syncedAtIso);
  if (!Number.isFinite(ts)) return "Waiting for sync";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return "Updated just now";
  if (diffSec < 3600) {
    return `Updated ${Math.floor(diffSec / 60)}m ago`;
  }
  const d = new Date(ts);
  return `Updated ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function resolveSyncStatusDisplay(
  mode: DashboardSyncMode,
  syncedAtIso?: string | null,
  nowMs: number = Date.now()
): {
  mode: DashboardSyncMode;
  label: "Live" | "Polling" | "Offline";
  detail: string;
} {
  const detail = formatRelativeSyncLabel(syncedAtIso, nowMs);
  if (mode === "live") {
    return { mode: "live", label: "Live", detail };
  }
  if (mode === "offline") {
    return {
      mode: "offline",
      label: "Offline",
      detail: syncedAtIso ? detail : "Reconnecting",
    };
  }
  return { mode: "polling", label: "Polling", detail };
}

/**
 * Matches trades to the currently selected account across canonical UUID,
 * legacy display ID, loginId, and single-demo / single-personal tier aliases
 * so Neon PostgreSQL trades never disappear due to ID format mismatch.
 */
export function filterTradesMatchingAccount<
  T extends {
    accountId?: string | null;
    accountTier?: string | null;
    supabaseAccountId?: string | null;
  }
>(
  trades: T[],
  account?: {
    id?: string | null;
    supabaseAccountId?: string | null;
    loginId?: string | null;
    tier?: string | null;
    phase?: string | null;
    accountType?: string | null;
  } | null,
  options?: { allowTierFallback?: boolean }
): T[] {
  if (!Array.isArray(trades) || trades.length === 0 || !account) return [];

  const candidateIds = new Set<string>(
    [account.id, account.supabaseAccountId, account.loginId]
      .map((v) => String(v || "").trim())
      .filter(Boolean)
  );

  const accTier = String(account.tier || account.accountType || "").toLowerCase();
  const accPhase = String(account.phase || "").toLowerCase();
  const accIdUpper = String(account.id || "").toUpperCase();
  const isDemo =
    accTier === "demo" || accPhase === "demo" || accIdUpper.startsWith("BFT-DEMO");
  const isPersonal =
    accTier === "personal" ||
    accTier === "personal_live" ||
    accTier === "self_funded" ||
    accPhase === "personal_live" ||
    accIdUpper.startsWith("BFT-PERS") ||
    accIdUpper.startsWith("BFT-LIVE");

  return trades.filter((t) => {
    const tId = String(t.accountId || "").trim();
    const tSupaId = String(t.supabaseAccountId || "").trim();
    if ((tId && candidateIds.has(tId)) || (tSupaId && candidateIds.has(tSupaId))) {
      return true;
    }
    if (!options?.allowTierFallback) return false;
    const tTier = String(t.accountTier || "").toLowerCase();
    const tUpper = tId.toUpperCase();
    if (
      isDemo &&
      (tTier === "demo" || tUpper.startsWith("BFT-DEMO") || tUpper === "BFT-10000")
    ) {
      return true;
    }
    if (
      isPersonal &&
      (tTier === "personal" ||
        tTier === "personal_live" ||
        tTier === "self_funded" ||
        tUpper.startsWith("BFT-PERS") ||
        tUpper === "BFT-LIVE-DB")
    ) {
      return true;
    }
    return false;
  });
}

export interface DashboardRecentTradeRow {
  id: string;
  asset: string;
  typeLabel: "Buy" | "Sell";
  isBuy: boolean;
  amount: number;
  pnl: number;
  status: string;
  timeLabel: string;
}

export function buildRecentDashboardTradeRows(
  trades: Partial<BinaryTrade>[],
  limit: number = 5
): DashboardRecentTradeRow[] {
  return [...trades]
    .sort((a, b) => getTradeTimestampMs(b) - getTradeTimestampMs(a))
    .slice(0, Math.max(1, limit))
    .map((t, idx) => {
      const dir = String(t.direction || "CALL").toUpperCase();
      const isBuy = dir === "CALL" || dir === "BUY" || dir === "UP" || dir === "HIGHER";
      const ts = getTradeTimestampMs(t);
      const d = ts > 0 ? new Date(ts) : null;
      const timeLabel = d
        ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
        : "--:--";
      return {
        id: String(t.id || `trade-${idx}`),
        asset: String(t.asset || "—"),
        typeLabel: isBuy ? "Buy" : "Sell",
        isBuy,
        amount: Math.max(0, Number(t.investment || 0)),
        pnl: resolveTradeRealizedPnl(t),
        status: String(t.status || "active").toLowerCase(),
        timeLabel,
      };
    });
}
