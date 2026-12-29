/**
 * Pure, runtime-agnostic trade settlement math shared across Cloudflare Workers,
 * Express/Node.js, the React terminal, and unit tests.
 *
 * Accounting contract (stake locked/deducted on open):
 *   - Open:        balance_after_open  = round2(balance_before - stake)
 *   - Close (win): new_balance         = round2(balance_after_open + stake + profit), pnl = +profit
 *   - Close (tie): new_balance         = round2(balance_after_open + stake),          pnl = 0
 *   - Close (loss):new_balance         = round2(balance_after_open),                  pnl = -stake
 */

export type CanonicalTradeStatus =
  | "open"
  | "pending"
  | "won"
  | "lost"
  | "draw"
  | "breached"
  | "cancelled";

export type SettledTradeOutcome = "won" | "lost" | "draw" | "breached" | "cancelled";

export function roundMoney2(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Generates a collision-free trade ID for client optimistic placement and
 * backend idempotency (`legacy_trade_id`). Replaces the old 6-digit ms suffix
 * which collided every ~16.6 minutes.
 */
export function generateUniqueTradeId(nowMs: number = Date.now()): string {
  const tsPart = Math.max(0, Math.floor(nowMs)).toString(36).toUpperCase();
  const randBytes = new Uint8Array(4);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(randBytes);
    const hex = Array.from(randBytes, (b) => b.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
    return `TRD-${tsPart}-${hex}`;
  }
  const fallback = Math.random().toString(36).slice(2, 10).toUpperCase().padEnd(8, "0");
  return `TRD-${tsPart}-${fallback}`;
}

/**
 * Normalizes any status / outcome / result string regardless of casing or synonym.
 */
export function normalizeTradeStatus(raw: unknown): CanonicalTradeStatus {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "win" || s === "won" || s === "itm" || s === "in_the_money") return "won";
  if (s === "loss" || s === "lost" || s === "otm" || s === "out_of_the_money") return "lost";
  if (s === "tie" || s === "draw" || s === "atm" || s === "refund" || s === "refunded") return "draw";
  if (s === "breach" || s === "breached" || s === "hard_breached" || s === "hard-breached") return "breached";
  if (s === "cancel" || s === "cancelled" || s === "canceled" || s === "void") return "cancelled";
  if (s === "pending") return "pending";
  return "open";
}

/**
 * Normalizes trade direction strings across UI, REST payloads, and legacy DB rows.
 * Prevents aliases like "UP"/"BUY" from being misread as "PUT" or "DOWN"/"SELL" as "CALL".
 */
export function normalizeTradeDirection(raw: unknown): "CALL" | "PUT" {
  const d = String(raw ?? "CALL").trim().toUpperCase();
  if (d === "PUT" || d === "DOWN" || d === "SELL" || d === "LOWER" || d === "BEAR") {
    return "PUT";
  }
  return "CALL";
}

/**
 * True only when a trade row is still eligible to be settled.
 */
export function isOpenTradeStatus(raw: unknown): boolean {
  const s = String(raw ?? "").trim().toLowerCase();
  return s === "open" || s === "pending" || s === "active";
}

/**
 * Normalizes payout rate into decimal ratio (e.g. `0.92` for 92%).
 * Handles legacy rows that may have stored percentage points (`92` -> `0.92`).
 */
export function normalizePayoutRate(rawRate: unknown, fallback: number = 0.92): number {
  const n = Number(rawRate);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  const decimal = n > 2 ? n / 100 : n;
  return Math.max(0.01, Math.min(2.0, Math.round((decimal + Number.EPSILON) * 10000) / 10000));
}

export interface TradeSettlementMathInput {
  stake: number;
  payoutRate: number;
  direction: "CALL" | "PUT" | string;
  entryPrice: number;
  closePrice: number;
  statusOverride?: string | null;
}

export interface TradeSettlementMathResult {
  outcome: SettledTradeOutcome;
  stake: number;
  payoutRate: number;
  profit: number;
  pnl: number;
  credit: number;
  isWin: boolean;
  isTie: boolean;
  isLoss: boolean;
}

/**
 * Computes exact settlement outcome, PnL, and account credit assuming stake
 * was locked/subtracted on trade open.
 *
 * Example ($25,000 balance, $500 stake, 92% payout):
 *   - Open: $25,000 - $500 = $24,500
 *   - Win:  profit = $460, credit = $960 ($500 + $460), pnl = +$460 -> $25,460
 *   - Tie:  profit = $0,   credit = $500,                pnl = $0    -> $25,000
 *   - Loss: profit = $0,   credit = $0,                  pnl = -$500 -> $24,500
 */
export function computeTradeSettlementMath(
  input: TradeSettlementMathInput
): TradeSettlementMathResult {
  const stake = roundMoney2(Math.max(0, Number(input.stake ?? 0)));
  const payoutRate = normalizePayoutRate(input.payoutRate);
  const entry = Number(input.entryPrice ?? 0);
  const close = Number(input.closePrice ?? entry);
  const dir = normalizeTradeDirection(input.direction);
  const rawOverride = input.statusOverride ? String(input.statusOverride).trim().toLowerCase() : "";

  let outcome: SettledTradeOutcome;
  if (rawOverride) {
    const norm = normalizeTradeStatus(rawOverride);
    if (norm === "won" || norm === "lost" || norm === "draw" || norm === "breached" || norm === "cancelled") {
      outcome = norm;
    } else if (Math.abs(close - entry) < 1e-9) {
      outcome = "draw";
    } else if (dir === "CALL") {
      outcome = close > entry ? "won" : "lost";
    } else {
      outcome = close < entry ? "won" : "lost";
    }
  } else if (Math.abs(close - entry) < 1e-9) {
    outcome = "draw";
  } else if (dir === "CALL") {
    outcome = close > entry ? "won" : "lost";
  } else {
    outcome = close < entry ? "won" : "lost";
  }

  if (outcome === "won") {
    const profit = roundMoney2(stake * payoutRate);
    return {
      outcome: "won",
      stake,
      payoutRate,
      profit,
      pnl: profit,
      credit: roundMoney2(stake + profit),
      isWin: true,
      isTie: false,
      isLoss: false,
    };
  }

  if (outcome === "draw" || outcome === "cancelled") {
    return {
      outcome,
      stake,
      payoutRate,
      profit: 0,
      pnl: 0,
      credit: stake,
      isWin: false,
      isTie: true,
      isLoss: false,
    };
  }

  return {
    outcome,
    stake,
    payoutRate,
    profit: 0,
    pnl: -stake,
    credit: 0,
    isWin: false,
    isTie: false,
    isLoss: true,
  };
}

export interface HouseEdgeTradeSettlementInput {
  stake: number;
  payoutRate: number;
  direction: "CALL" | "PUT" | string;
  entryPrice: number;
  closePrice: number;
  /** Authoritative shared market feed close price at expiry (used when client close price is missing/invalid or for platform-favorable anchoring). */
  marketClosePrice?: number | null;
  pipDecimals?: number;
  statusOverride?: string | null;
  expiresAtMs?: number | null;
  nowMs?: number;
  enforceExpiry?: boolean;
}

export type SettlementAdjustmentReason =
  | "execution_spread_slippage"
  | "atm_tie_house_settlement"
  | null;

export interface HouseEdgeTradeSettlementResult extends TradeSettlementMathResult {
  canSettle: boolean;
  locked: boolean;
  effectiveClosePrice: number;
  rawClosePrice: number;
  spreadBuffer: number;
  settlementAdjustmentReason: SettlementAdjustmentReason;
}

export function resolvePipDecimals(entryPrice: number, pipDecimals?: number): number {
  if (typeof pipDecimals === "number" && Number.isFinite(pipDecimals) && pipDecimals >= 0) {
    return Math.min(8, Math.floor(pipDecimals));
  }
  const absEntry = Math.abs(Number(entryPrice) || 0);
  return absEntry >= 500 ? 2 : absEntry >= 10 ? 3 : 5;
}

/**
 * Computes a deterministic execution spread + adverse micro-slippage buffer
 * scaled to asset price & pip precision.
 * Flat ties and borderline finishes inside this buffer resolve in the house's favor.
 */
export function computeHouseEdgeSpreadBuffer(entryPrice: number, pipDecimals?: number): number {
  const absEntry = Math.abs(Number(entryPrice) || 0);
  if (absEntry <= 0) return 1e-6;
  const resolvedDecimals = resolvePipDecimals(absEntry, pipDecimals);
  const pipStep = Math.pow(10, -resolvedDecimals);
  return Math.max(absEntry * 0.00008, pipStep * 1.5);
}

/**
 * Ensures when a site-favorable house-edge spread or ATM-tie rule resolves a trade as "lost",
 * the persisted settlement exit price never stays misleadingly on the winning/tie side of strike.
 */
export function alignHouseEdgeLossClosePrice(params: {
  direction: "CALL" | "PUT" | string;
  entryPrice: number;
  rawClosePrice: number;
  pipDecimals?: number;
}): {
  effectiveClosePrice: number;
  settlementAdjustmentReason: SettlementAdjustmentReason;
} {
  const dir = normalizeTradeDirection(params.direction);
  const entry = Number(params.entryPrice);
  const rawClose = Number(params.rawClosePrice);
  if (!Number.isFinite(entry) || entry <= 0) {
    return {
      effectiveClosePrice: Number.isFinite(rawClose) && rawClose > 0 ? rawClose : 0,
      settlementAdjustmentReason: null,
    };
  }
  const safeRawClose = Number.isFinite(rawClose) && rawClose > 0 ? rawClose : entry;
  const decimals = resolvePipDecimals(entry, params.pipDecimals);
  const pipStep = Math.pow(10, -decimals);
  const favorableMove = dir === "CALL" ? safeRawClose - entry : entry - safeRawClose;

  if (favorableMove > pipStep * 0.25) {
    let adjusted =
      dir === "CALL"
        ? Number((entry - pipStep).toFixed(decimals))
        : Number((entry + pipStep).toFixed(decimals));
    if ((dir === "CALL" && adjusted >= entry) || (dir === "PUT" && adjusted <= entry)) {
      adjusted = dir === "CALL" ? entry - pipStep : entry + pipStep;
    }
    adjusted = Math.max(pipStep, adjusted);
    return {
      effectiveClosePrice: adjusted,
      settlementAdjustmentReason: "execution_spread_slippage",
    };
  }

  if (Math.abs(safeRawClose - entry) <= pipStep * 0.25) {
    let adjusted =
      dir === "CALL"
        ? Number((entry - pipStep).toFixed(decimals))
        : Number((entry + pipStep).toFixed(decimals));
    if ((dir === "CALL" && adjusted >= entry) || (dir === "PUT" && adjusted <= entry)) {
      adjusted = dir === "CALL" ? entry - pipStep : entry + pipStep;
    }
    adjusted = Math.max(pipStep, adjusted);
    return {
      effectiveClosePrice: adjusted,
      settlementAdjustmentReason: "atm_tie_house_settlement",
    };
  }

  return {
    effectiveClosePrice: safeRawClose,
    settlementAdjustmentReason: null,
  };
}

/**
 * Inspects a persisted trade snapshot so UI cards read authoritative persisted outcome/exit/payout
 * and flag any legacy row where a house-edge spread/tie loss still carries a winning-side exit price.
 */
export function resolvePersistedTradeSettlementSnapshot(params: {
  status: unknown;
  direction: unknown;
  strikePrice: number;
  closePrice?: number | null;
  settlementPrice?: number | null;
  exitPrice?: number | null;
  currentPrice?: number | null;
  rawClosePrice?: number | null;
  settlementAdjustmentReason?: string | null;
  investment: number;
  payoutPercentage?: number | null;
  payoutAmount?: number | null;
  creditedAmount?: number | null;
  potentialPayout?: number | null;
}): {
  normalizedStatus: CanonicalTradeStatus;
  isWin: boolean;
  isTie: boolean;
  isLoss: boolean;
  exitPrice: number;
  grossPayout: number;
  netPnl: number;
  adjustmentReason: string | null;
  hasDirectionOutcomeMismatch: boolean;
} {
  const normalizedStatus = normalizeTradeStatus(params.status);
  const isWin = normalizedStatus === "won";
  const isTie = normalizedStatus === "draw" || normalizedStatus === "cancelled";
  const isLoss = !isWin && !isTie && normalizedStatus !== "open" && normalizedStatus !== "pending";
  const dir = normalizeTradeDirection(params.direction);

  const strike = Number(params.strikePrice);
  const safeStrike = Number.isFinite(strike) && strike > 0 ? strike : 0;

  const candidateExit = [
    params.settlementPrice,
    params.closePrice,
    params.exitPrice,
    params.currentPrice,
    safeStrike,
  ].find((v) => v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) > 0);
  const exitPrice = candidateExit !== undefined ? Number(candidateExit) : safeStrike;

  const stake = roundMoney2(Math.max(0, Number(params.investment ?? 0)));
  const payoutPct = Number(params.payoutPercentage);
  const safePct = Number.isFinite(payoutPct) && payoutPct > 0 ? payoutPct : 85;
  const computedWinPayout = roundMoney2(stake * (1 + safePct / 100));

  const rawCredited = Number(params.creditedAmount ?? params.payoutAmount);
  const rawPotential = Number(params.potentialPayout);

  let grossPayout = 0;
  if (isWin) {
    if (Number.isFinite(rawCredited) && rawCredited >= stake) {
      grossPayout = roundMoney2(rawCredited);
    } else if (Number.isFinite(rawPotential) && rawPotential >= stake) {
      grossPayout = roundMoney2(rawPotential);
    } else {
      grossPayout = computedWinPayout;
    }
  } else if (isTie) {
    grossPayout = stake;
  }

  const hasDirectionOutcomeMismatch =
    isLoss &&
    safeStrike > 0 &&
    exitPrice > 0 &&
    ((dir === "CALL" && exitPrice >= safeStrike) || (dir === "PUT" && exitPrice <= safeStrike));

  let adjustmentReason: string | null = params.settlementAdjustmentReason
    ? String(params.settlementAdjustmentReason)
    : null;

  if (!adjustmentReason && hasDirectionOutcomeMismatch) {
    adjustmentReason =
      Math.abs(exitPrice - safeStrike) < 1e-9
        ? "atm_tie_house_settlement"
        : "execution_spread_slippage";
  }

  const netPnl = isWin
    ? roundMoney2(Math.max(0, grossPayout - stake))
    : isTie
    ? 0
    : isLoss
    ? -stake
    : 0;

  return {
    normalizedStatus,
    isWin,
    isTie,
    isLoss,
    exitPrice,
    grossPayout,
    netPnl,
    adjustmentReason,
    hasDirectionOutcomeMismatch,
  };
}

/**
 * Platform-favored settlement evaluation on top of the shared price feed:
 * 1. Strict expiry gating: refuses settlement before `expiresAtMs` when `enforceExpiry` is enabled.
 * 2. Authoritative close price: falls back to shared market feed price if client close is missing/invalid.
 * 3. Execution spread & slippage buffer + tie-to-house: exact ties and inside-spread micro-moves
 *    resolve as "lost" (`credit: 0`, `pnl: -stake`) rather than refunding/winning; client overrides
 *    cannot force "won" or "draw".
 * 4. Genuine wins past the spread buffer still credit full `stake + round2(stake * payoutRate)`
 *    so funded/live win accounting (e.g. $25,000 -> $24,500 -> $25,460) remains intact.
 */
export function evaluateHouseEdgeTradeSettlement(
  input: HouseEdgeTradeSettlementInput
): HouseEdgeTradeSettlementResult {
  const stake = roundMoney2(Math.max(0, Number(input.stake ?? 0)));
  const payoutRate = normalizePayoutRate(input.payoutRate);
  const entry = Number(input.entryPrice ?? 0);
  const dir = normalizeTradeDirection(input.direction);
  const nowMs = typeof input.nowMs === "number" && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const expiresAtMs =
    typeof input.expiresAtMs === "number" && Number.isFinite(input.expiresAtMs) && input.expiresAtMs > 0
      ? input.expiresAtMs
      : null;

  const clientClose = Number(input.closePrice);
  const marketClose = Number(input.marketClosePrice);
  // When an authoritative shared-feed tick at `expires_at` is supplied, strictly anchor
  // settlement to it so delayed tabs, clock drift, or spoofed client prices cannot alter outcome.
  const rawClosePrice =
    Number.isFinite(marketClose) && marketClose > 0
      ? marketClose
      : Number.isFinite(clientClose) && clientClose > 0
      ? clientClose
      : entry;

  const spreadBuffer = computeHouseEdgeSpreadBuffer(entry, input.pipDecimals);

  if (input.enforceExpiry && expiresAtMs !== null && nowMs < expiresAtMs - 1000) {
    return {
      canSettle: false,
      locked: true,
      effectiveClosePrice: rawClosePrice,
      rawClosePrice,
      spreadBuffer,
      settlementAdjustmentReason: null,
      outcome: "lost",
      stake,
      payoutRate,
      profit: 0,
      pnl: 0,
      credit: 0,
      isWin: false,
      isTie: false,
      isLoss: false,
    };
  }

  // Only administrative breach/cancel overrides are honored; client cannot force a win or tie refund.
  const rawOverride = input.statusOverride ? normalizeTradeStatus(input.statusOverride) : null;
  if (rawOverride === "breached" || rawOverride === "cancelled") {
    const math = computeTradeSettlementMath({
      stake,
      payoutRate,
      direction: dir,
      entryPrice: entry,
      closePrice: rawClosePrice,
      statusOverride: rawOverride,
    });
    return {
      ...math,
      canSettle: true,
      locked: false,
      effectiveClosePrice: rawClosePrice,
      rawClosePrice,
      spreadBuffer,
      settlementAdjustmentReason: null,
    };
  }

  const favorableMove = dir === "CALL" ? rawClosePrice - entry : entry - rawClosePrice;
  const isWin = favorableMove > spreadBuffer;

  if (isWin) {
    const profit = roundMoney2(stake * payoutRate);
    return {
      canSettle: true,
      locked: false,
      effectiveClosePrice: rawClosePrice,
      rawClosePrice,
      spreadBuffer,
      settlementAdjustmentReason: null,
      outcome: "won",
      stake,
      payoutRate,
      profit,
      pnl: profit,
      credit: roundMoney2(stake + profit),
      isWin: true,
      isTie: false,
      isLoss: false,
    };
  }

  // Tie or inside spread/slippage buffer or out-of-the-money -> House wins ("lost")
  // Align effectiveClosePrice onto the losing side so persisted exit price never contradicts "lost".
  const alignedLoss = alignHouseEdgeLossClosePrice({
    direction: dir,
    entryPrice: entry,
    rawClosePrice,
    pipDecimals: input.pipDecimals,
  });

  return {
    canSettle: true,
    locked: false,
    effectiveClosePrice: alignedLoss.effectiveClosePrice,
    rawClosePrice,
    spreadBuffer,
    settlementAdjustmentReason: alignedLoss.settlementAdjustmentReason,
    outcome: "lost",
    stake,
    payoutRate,
    profit: 0,
    pnl: -stake,
    credit: 0,
    isWin: false,
    isTie: false,
    isLoss: true,
  };
}

export function computeExpectedTradePayout(params: {
  status: unknown;
  stake: number;
  payoutRate: unknown;
  potentialPayout?: number | null;
}): number {
  const norm = normalizeTradeStatus(params.status);
  const stake = roundMoney2(Math.max(0, Number(params.stake ?? 0)));
  if (norm === "draw" || norm === "cancelled") return stake;
  if (norm === "won") {
    const rate = normalizePayoutRate(params.payoutRate);
    const computed = roundMoney2(stake + stake * rate);
    const potential = Number(params.potentialPayout ?? 0);
    return Number.isFinite(potential) && potential >= stake ? roundMoney2(potential) : computed;
  }
  return 0;
}

export interface MissedPayoutEvaluationInput {
  id: string;
  status: unknown;
  stakeAmount: number;
  lockedStake?: number | null;
  payoutRate: number;
  profitLoss?: number | null;
  creditedAmount?: number | null;
  payoutCreditedAt?: string | Date | null;
  legacyPayoutAmount?: number | null;
  hasRepairLedgerRow?: boolean;
  /** Optional account balance shortfall (expectedBalance - actualBalance) */
  accountShortfall?: number | null;
}

export interface MissedPayoutEvaluationResult {
  missed: boolean;
  status: CanonicalTradeStatus;
  stake: number;
  expectedCredit: number;
  creditedAmount: number;
  shortfall: number;
  reason: string;
}

/**
 * Conservatively identifies historical `won` or `draw` trades whose payout was
 * never credited, without risking double-crediting valid settlements.
 */
export function evaluateMissedPayoutCandidate(
  input: MissedPayoutEvaluationInput
): MissedPayoutEvaluationResult {
  const status = normalizeTradeStatus(input.status);
  const stake = roundMoney2(Math.max(0, Number(input.lockedStake ?? input.stakeAmount ?? 0)));
  const expectedCredit =
    status === "won"
      ? roundMoney2(stake + stake * normalizePayoutRate(input.payoutRate))
      : status === "draw" || status === "cancelled"
      ? stake
      : 0;

  if (expectedCredit <= 0) {
    return {
      missed: false,
      status,
      stake,
      expectedCredit: 0,
      creditedAmount: 0,
      shortfall: 0,
      reason: "Non-crediting trade status.",
    };
  }
  if (input.hasRepairLedgerRow) {
    return {
      missed: false,
      status,
      stake,
      expectedCredit,
      creditedAmount: expectedCredit,
      shortfall: 0,
      reason: "Already repaired in ledger.",
    };
  }
  if (input.payoutCreditedAt) {
    return {
      missed: false,
      status,
      stake,
      expectedCredit,
      creditedAmount: roundMoney2(Number(input.creditedAmount ?? expectedCredit)),
      shortfall: 0,
      reason: "payout_credited_at already stamped.",
    };
  }

  const hasExplicitCredited = input.creditedAmount !== null && input.creditedAmount !== undefined;
  const creditedAmount = hasExplicitCredited ? roundMoney2(Number(input.creditedAmount)) : 0;
  const legacyPaid =
    input.legacyPayoutAmount !== null && input.legacyPayoutAmount !== undefined
      ? roundMoney2(Number(input.legacyPayoutAmount))
      : null;

  // Explicit zero or partial credited_amount recorded by settlement
  if (hasExplicitCredited && creditedAmount < expectedCredit - 0.01) {
    const shortfall = roundMoney2(expectedCredit - creditedAmount);
    return {
      missed: true,
      status,
      stake,
      expectedCredit,
      creditedAmount,
      shortfall,
      reason: `Explicit credited_amount ($${creditedAmount.toFixed(2)}) < expected payout ($${expectedCredit.toFixed(2)}).`,
    };
  }

  // Legacy trade_history row explicitly shows 0 payout on a win/draw
  if (!hasExplicitCredited && legacyPaid !== null && legacyPaid < stake - 0.01) {
    const shortfall = roundMoney2(expectedCredit - Math.max(0, legacyPaid));
    return {
      missed: true,
      status,
      stake,
      expectedCredit,
      creditedAmount: Math.max(0, legacyPaid),
      shortfall,
      reason: `trade_history.payout_amount ($${legacyPaid.toFixed(2)}) < expected payout ($${expectedCredit.toFixed(2)}).`,
    };
  }

  // Optional ledger conservation check: if we know the account is strictly short by >= expectedCredit
  if (
    !hasExplicitCredited &&
    typeof input.accountShortfall === "number" &&
    Number.isFinite(input.accountShortfall) &&
    input.accountShortfall >= expectedCredit - 0.01
  ) {
    return {
      missed: true,
      status,
      stake,
      expectedCredit,
      creditedAmount: 0,
      shortfall: expectedCredit,
      reason: `Account balance shortfall ($${input.accountShortfall.toFixed(2)}) matches missing payout ($${expectedCredit.toFixed(2)}).`,
    };
  }

  return {
    missed: false,
    status,
    stake,
    expectedCredit,
    creditedAmount: hasExplicitCredited ? creditedAmount : legacyPaid ?? expectedCredit,
    shortfall: 0,
    reason: "No verifiable missing payout evidence; skipped to prevent double-credit.",
  };
}
