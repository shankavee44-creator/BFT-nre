import test from "node:test";
import assert from "node:assert/strict";
import {
  computeExpectedTradePayout,
  computeTradeSettlementMath,
  evaluateMissedPayoutCandidate,
  generateUniqueTradeId,
  isOpenTradeStatus,
  normalizePayoutRate,
  normalizeTradeDirection,
  normalizeTradeStatus,
} from "./tradeSettlementMath.ts";
import {
  openTradeAtomic,
  repairMissedTradePayoutsAtomic,
  settleTradeAtomic,
} from "./neonUnifiedOperations.ts";
import { LedgerBusinessError, type SqlTransactionRunner } from "./neonLedgerOperations.ts";
import {
  resolveAuthoritativeTradeEntryPrice,
  resolveCanonicalSettlementPriceAtExpiry,
} from "./priceFeedEngine.ts";
import { mergeTradesAuthoritatively } from "./supabaseTradeSync.ts";

// ---------------------------------------------------------------------------
// 1. Pure Settlement Math Tests
// ---------------------------------------------------------------------------

test("exact win / tie / loss math matches $25,000 funded account with $500 stake at 92%", () => {
  const initialBalance = 25000;
  const stake = 500;
  const balanceAfterOpen = initialBalance - stake;
  assert.equal(balanceAfterOpen, 24500);

  // Win: $24,500 + $500 stake + $460 profit = $25,460
  const win = computeTradeSettlementMath({
    stake,
    payoutRate: 0.92,
    direction: "CALL",
    entryPrice: 1.085,
    closePrice: 1.086,
  });
  assert.equal(win.outcome, "won");
  assert.equal(win.profit, 460);
  assert.equal(win.pnl, 460);
  assert.equal(win.credit, 960);
  assert.equal(balanceAfterOpen + win.credit, 25460);

  // Tie / Draw: $24,500 + $500 stake = $25,000
  const tie = computeTradeSettlementMath({
    stake,
    payoutRate: 0.92,
    direction: "CALL",
    entryPrice: 1.085,
    closePrice: 1.085,
  });
  assert.equal(tie.outcome, "draw");
  assert.equal(tie.profit, 0);
  assert.equal(tie.pnl, 0);
  assert.equal(tie.credit, 500);
  assert.equal(balanceAfterOpen + tie.credit, 25000);

  // Loss: $24,500 + $0 = $24,500
  const loss = computeTradeSettlementMath({
    stake,
    payoutRate: 0.92,
    direction: "CALL",
    entryPrice: 1.085,
    closePrice: 1.084,
  });
  assert.equal(loss.outcome, "lost");
  assert.equal(loss.profit, 0);
  assert.equal(loss.pnl, -500);
  assert.equal(loss.credit, 0);
  assert.equal(balanceAfterOpen + loss.credit, 24500);
});

test("status / result override handles uppercase and synonym values safely", () => {
  assert.equal(normalizeTradeStatus("WIN"), "won");
  assert.equal(normalizeTradeStatus("won"), "won");
  assert.equal(normalizeTradeStatus("ITM"), "won");
  assert.equal(normalizeTradeStatus("LOSS"), "lost");
  assert.equal(normalizeTradeStatus("lost"), "lost");
  assert.equal(normalizeTradeStatus("TIE"), "draw");
  assert.equal(normalizeTradeStatus("DRAW"), "draw");
  assert.equal(normalizeTradeStatus("OPEN"), "open");
  assert.equal(normalizeTradeStatus("PENDING"), "pending");
  assert.equal(isOpenTradeStatus("ACTIVE"), true);
  assert.equal(isOpenTradeStatus("open"), true);
  assert.equal(isOpenTradeStatus("PENDING"), true);
  assert.equal(isOpenTradeStatus("won"), false);
  assert.equal(isOpenTradeStatus("SETTLED"), false);

  // Explicit 'win' override even when closePrice === entryPrice (prevents draw bug)
  const overrideWin = computeTradeSettlementMath({
    stake: 500,
    payoutRate: 92, // percent form
    direction: "PUT",
    entryPrice: 1.1,
    closePrice: 1.1,
    statusOverride: "win",
  });
  assert.equal(overrideWin.outcome, "won");
  assert.equal(overrideWin.payoutRate, 0.92);
  assert.equal(overrideWin.pnl, 460);
  assert.equal(overrideWin.credit, 960);

  const overrideTie = computeTradeSettlementMath({
    stake: 500,
    payoutRate: 92,
    direction: "CALL",
    entryPrice: 1.1,
    closePrice: 1.0,
    statusOverride: "TIE",
  });
  assert.equal(overrideTie.outcome, "draw");
  assert.equal(overrideTie.credit, 500);
  assert.equal(overrideTie.pnl, 0);

  const overrideLoss = computeTradeSettlementMath({
    stake: 500,
    payoutRate: 0.92,
    direction: "CALL",
    entryPrice: 1.1,
    closePrice: 1.2,
    statusOverride: "loss",
  });
  assert.equal(overrideLoss.outcome, "lost");
  assert.equal(overrideLoss.credit, 0);
  assert.equal(overrideLoss.pnl, -500);
});

test("payout rate normalization handles both decimal and percentage forms", () => {
  assert.equal(normalizePayoutRate(0.92), 0.92);
  assert.equal(normalizePayoutRate(92), 0.92);
  assert.equal(normalizePayoutRate(85), 0.85);
  assert.equal(normalizePayoutRate(0), 0.92);
  assert.equal(normalizePayoutRate(null), 0.92);
  assert.equal(computeExpectedTradePayout({ status: "won", stake: 500, payoutRate: 92 }), 960);
  assert.equal(computeExpectedTradePayout({ status: "draw", stake: 500, payoutRate: 92 }), 500);
  assert.equal(computeExpectedTradePayout({ status: "lost", stake: 500, payoutRate: 92 }), 0);
});

test("generateUniqueTradeId produces collision-free IDs even at identical timestamps", () => {
  const sameTs = 1766545775000;
  const ids = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    ids.add(generateUniqueTradeId(sameTs));
  }
  assert.equal(ids.size, 1000);
  for (const id of ids) {
    assert.match(id, /^TRD-[0-9A-Z]+-[0-9A-Z]{8}$/);
  }
});

test("evaluateMissedPayoutCandidate flags uncredited wins and prevents double-crediting", () => {
  // Explicit zero credited on win -> flag shortfall of full $960
  const missedExplicit = evaluateMissedPayoutCandidate({
    id: "t-1",
    status: "won",
    stakeAmount: 500,
    lockedStake: 500,
    payoutRate: 0.92,
    creditedAmount: 0,
    payoutCreditedAt: null,
  });
  assert.equal(missedExplicit.missed, true);
  assert.equal(missedExplicit.expectedCredit, 960);
  assert.equal(missedExplicit.shortfall, 960);

  // Legacy trade_history row with payout_amount = 0 -> flag shortfall
  const missedLegacy = evaluateMissedPayoutCandidate({
    id: "t-2",
    status: "WIN",
    stakeAmount: 500,
    payoutRate: 92,
    creditedAmount: null,
    legacyPayoutAmount: 0,
    payoutCreditedAt: null,
  });
  assert.equal(missedLegacy.missed, true);
  assert.equal(missedLegacy.shortfall, 960);

  // Already stamped payout_credited_at -> never double-credit
  const stamped = evaluateMissedPayoutCandidate({
    id: "t-3",
    status: "won",
    stakeAmount: 500,
    payoutRate: 0.92,
    creditedAmount: 0,
    payoutCreditedAt: "2026-12-23T18:00:00.000Z",
  });
  assert.equal(stamped.missed, false);
  assert.equal(stamped.shortfall, 0);

  // Already has REPAIR_PAYOUT ledger marker -> never double-credit
  const repaired = evaluateMissedPayoutCandidate({
    id: "t-4",
    status: "won",
    stakeAmount: 500,
    payoutRate: 0.92,
    creditedAmount: 0,
    hasRepairLedgerRow: true,
  });
  assert.equal(repaired.missed, false);
  assert.equal(repaired.shortfall, 0);

  // Unknown legacy row with no evidence of shortfall -> skip safely
  const ambiguous = evaluateMissedPayoutCandidate({
    id: "t-5",
    status: "won",
    stakeAmount: 500,
    payoutRate: 0.92,
    creditedAmount: null,
    legacyPayoutAmount: null,
    payoutCreditedAt: null,
  });
  assert.equal(ambiguous.missed, false);
});

// ---------------------------------------------------------------------------
// 2. Atomic Open / Settle / Repair Transaction Tests (In-Memory Fake Neon DB)
// ---------------------------------------------------------------------------

interface FakeDb {
  user: { id: string; email: string; role: string };
  legacyUserId: string;
  accounts: Map<string, any>;
  trades: Map<string, any>;
  tradeHistory: Map<string, any>;
  walletTx: Array<{ id: string; tx_hash: string; amount: number; tx_type: string }>;
  queries: string[];
}

function createFakeRunTx(db: FakeDb): SqlTransactionRunner {
  return async (fn) => {
    const q = async (sql: string, params: any[] = []): Promise<any[]> => {
      const s = sql.replace(/\s+/g, " ").trim();
      db.queries.push(s);

      // Canonical user lookup / upsert
      if (s.includes("FROM users WHERE LOWER(email)")) {
        return [db.user];
      }
      if (s.includes("FROM user_profiles")) {
        return [{ id: db.legacyUserId, email: db.user.email }];
      }

      // Idempotency lookup on openTradeAtomic
      if (s.includes("FROM trades t LEFT JOIN trading_accounts ta") && s.includes("legacy_trade_id = $1")) {
        const legacyTradeId = String(params[0]);
        for (const t of db.trades.values()) {
          if (t.legacy_trade_id === legacyTradeId) {
            const ta = db.accounts.get(t.account_id);
            return [
              {
                ...t,
                ta_balance: ta?.balance ?? null,
                ta_legacy_account_id: ta?.legacy_account_id ?? null,
                ta_account_type: ta?.account_type ?? null,
              },
            ];
          }
        }
        return [];
      }

      // Canonical trading_accounts lookups
      if (s.includes("FROM trading_accounts") && s.includes("legacy_account_id = $1")) {
        const acctHint = String(params[0]);
        for (const ta of db.accounts.values()) {
          if (ta.legacy_account_id === acctHint || ta.id === acctHint) return [ta];
        }
        return [];
      }
      if (s.includes("FROM trading_accounts") && s.includes("WHERE id = $1::uuid")) {
        const ta = db.accounts.get(String(params[0]));
        return ta ? [ta] : [];
      }
      if (s.includes("FROM trading_accounts") && s.includes("account_type = $2")) {
        const type = String(params[1]);
        for (const ta of db.accounts.values()) {
          if (ta.account_type === type) return [ta];
        }
        return [];
      }

      // Open balance deduction
      if (s.startsWith("UPDATE trading_accounts SET balance = balance - $1")) {
        const stake = Number(params[0]);
        const acctId = String(params[1]);
        const ta = db.accounts.get(acctId);
        if (!ta || ta.balance < stake) return [];
        ta.balance = Math.round((ta.balance - stake) * 100) / 100;
        return [{ ...ta }];
      }

      // Settle balance credit
      if (s.startsWith("UPDATE trading_accounts SET balance = ROUND((balance + $1)::numeric, 2)")) {
        const credit = Number(params[0]);
        const acctId = String(params[1]);
        const ta = db.accounts.get(acctId);
        if (!ta) return [];
        ta.balance = Math.round((ta.balance + credit) * 100) / 100;
        return [{ ...ta }];
      }

      // Insert trade
      if (s.startsWith("INSERT INTO trades (")) {
        const id = `00000000-0000-4000-8000-${String(db.trades.size + 1).padStart(12, "0")}`;
        const openedMs = typeof params[13] === "number" && Number.isFinite(params[13]) ? params[13] : Date.now();
        const expiresMs =
          typeof params[12] === "number" && Number.isFinite(params[12])
            ? params[12]
            : openedMs + Number(params[8]) * 1000;
        const row = {
          id,
          account_id: String(params[0]),
          user_id: String(params[1]),
          asset_symbol: String(params[2]),
          direction: String(params[3]),
          stake_amount: Number(params[4]),
          locked_stake: Number(params[4]),
          payout_rate: Number(params[5]),
          potential_payout: Number(params[6]),
          entry_price: Number(params[7]),
          duration_seconds: Number(params[8]),
          is_pending: Boolean(params[9]),
          status: String(params[10]),
          legacy_trade_id: String(params[11]),
          opened_at: new Date(openedMs).toISOString(),
          expires_at: new Date(expiresMs).toISOString(),
          credited_amount: 0,
          profit_loss: 0,
          settled_at: null,
          payout_credited_at: null,
          exit_price: null,
        };
        db.trades.set(id, row);
        return [{ ...row }];
      }

      // Lock trade for settle or repair
      if (s.startsWith("SELECT * FROM trades WHERE") && s.includes("FOR UPDATE")) {
        const cleanId = String(params[0]);
        for (const t of db.trades.values()) {
          if (t.id === cleanId || t.legacy_trade_id === cleanId) return [{ ...t }];
        }
        return [];
      }
      if (s.startsWith("SELECT id, payout_credited_at FROM trades WHERE id = $1::uuid FOR UPDATE")) {
        const t = db.trades.get(String(params[0]));
        return t ? [{ id: t.id, payout_credited_at: t.payout_credited_at }] : [];
      }

      // Atomic trade settlement update
      if (s.startsWith("UPDATE trades SET status = $1")) {
        const targetId = s.includes("WHERE id = $6::uuid") ? String(params[5]) : String(params[3]);
        const t = db.trades.get(targetId);
        if (!t) return [];
        const openStatuses = new Set(["open", "pending", "active"]);
        if (!openStatuses.has(String(t.status).toLowerCase()) || t.settled_at) return [];
        t.status = String(params[0]);
        t.exit_price = Number(params[1]);
        t.profit_loss = Number(params[2]);
        if (s.includes("credited_amount")) {
          t.credited_amount = Number(params[3]);
          t.account_id = String(params[4]);
          t.settled_at = new Date().toISOString();
          t.payout_credited_at = new Date().toISOString();
        }
        t.closed_at = new Date().toISOString();
        return [{ ...t }];
      }

      // Repair trade update
      if (s.startsWith("UPDATE trades SET credited_amount = $1, payout_credited_at = NOW()")) {
        const t = db.trades.get(String(params[1]));
        if (!t) return [];
        t.credited_amount = Number(params[0]);
        t.payout_credited_at = new Date().toISOString();
        t.settled_at = t.settled_at || new Date().toISOString();
        return [{ ...t }];
      }

      // Repair candidate scan
      if (s.includes("AS has_repair_row") && s.includes("FROM trades t")) {
        const results: any[] = [];
        for (const t of db.trades.values()) {
          const st = String(t.status || "").toLowerCase();
          if (!["won", "win", "draw", "tie", "cancelled"].includes(st)) continue;
          if (t.payout_credited_at) continue;
          const ta = db.accounts.get(t.account_id);
          if (!ta) continue;
          const hasRepairRow = db.walletTx.some((w) => w.tx_hash === `REPAIR_PAYOUT:${t.id}`);
          results.push({
            ...t,
            account_type: ta.account_type,
            legacy_account_id: ta.legacy_account_id,
            account_balance: ta.balance,
            account_initial_balance: ta.initial_balance,
            legacy_payout_amount: db.tradeHistory.get(t.legacy_trade_id)?.payout_amount ?? null,
            legacy_user_id: db.legacyUserId,
            has_repair_row: hasRepairRow,
          });
        }
        return results;
      }

      // Repair wallet_transactions check & insert
      if (s.includes("FROM wallet_transactions WHERE tx_hash = $1")) {
        const found = db.walletTx.find((w) => w.tx_hash === String(params[0]));
        return found ? [found] : [];
      }
      if (s.startsWith("INSERT INTO wallet_transactions")) {
        const isRepair = s.includes("'payout_repair'");
        const row = isRepair
          ? {
              id: `wt-${db.walletTx.length + 1}`,
              tx_hash: String(params[2]),
              amount: Number(params[3]),
              tx_type: "payout_repair",
            }
          : {
              id: `wt-${db.walletTx.length + 1}`,
              tx_hash: String(params[2]),
              amount: Number(params[3]),
              tx_type: "trade_pnl",
            };
        db.walletTx.push(row);
        return [{ id: row.id }];
      }

      // Mirror / aggregate queries
      if (s.includes("AS loss_today")) return [{ loss_today: 0 }];
      if (s.includes("FROM trades WHERE account_id = $1::uuid AND LOWER(COALESCE(status")) return [];
      if (s.startsWith("UPDATE trade_history") && s.includes("SET outcome = $1")) {
        const thId = String(params[4]);
        const th = db.tradeHistory.get(thId);
        if (th) {
          th.outcome = params[0];
          th.payout_amount = params[2];
          th.credited_amount = params[2];
          th.profit_loss = params[3];
        }
        return th ? [th] : [];
      }
      if (s.startsWith("INSERT INTO trade_history")) {
        db.tradeHistory.set(String(params[0]), { id: String(params[0]), outcome: "active", payout_amount: 0 });
        return [];
      }
      return [];
    };
    return fn(q);
  };
}

function makeAccountDb(accountType: "live_funded" | "self_capital" | "demo", initialBalance: number): FakeDb {
  const acctUuid = `11111111-1111-4111-8111-${
    accountType === "live_funded" ? "000000000001" : accountType === "self_capital" ? "000000000002" : "000000000003"
  }`;
  const legacyId =
    accountType === "live_funded" ? "BFT-FUNDED-25K" : accountType === "self_capital" ? "BFT-LIVE-SELF" : "BFT-DEMO-01";
  const accounts = new Map<string, any>();
  accounts.set(acctUuid, {
    id: acctUuid,
    user_id: "99999999-9999-4999-8999-999999999999",
    legacy_account_id: legacyId,
    legacy_user_id: "usr-legacy-1",
    account_type: accountType,
    balance: initialBalance,
    initial_balance: initialBalance,
    status: "active",
  });
  return {
    user: { id: "99999999-9999-4999-8999-999999999999", email: "trader@example.com", role: "user" },
    legacyUserId: "usr-legacy-1",
    accounts,
    trades: new Map(),
    tradeHistory: new Map(),
    walletTx: [],
    queries: [],
  };
}

for (const accountType of ["live_funded", "self_capital", "demo"] as const) {
  test(`atomic open -> win/tie/loss settle + duplicate idempotency for ${accountType}`, async () => {
    const db = makeAccountDb(accountType, 25000);
    const runTx = createFakeRunTx(db);
    const userProfile = { id: db.legacyUserId, email: db.user.email };
    const [acct] = Array.from(db.accounts.values());

    // 1. Open $500 trade -> balance drops from $25,000 to $24,500
    const openWin = await openTradeAtomic(runTx, {
      userProfile,
      tradeId: `TRD-WIN-${accountType}`,
      accountId: acct.legacy_account_id,
      accountTier: accountType,
      asset: "EUR/USD",
      direction: "CALL",
      strikePrice: 1.085,
      investment: 500,
      payoutPercentage: 92,
      durationSeconds: 60,
    });
    assert.equal(openWin.alreadyRecorded, false);
    assert.equal(openWin.accountBalance, 24500);

    // Duplicate open returns committed balance (never null)
    const openDup = await openTradeAtomic(runTx, {
      userProfile,
      tradeId: `TRD-WIN-${accountType}`,
      accountId: acct.legacy_account_id,
      accountTier: accountType,
      asset: "EUR/USD",
      direction: "CALL",
      strikePrice: 1.085,
      investment: 500,
      payoutPercentage: 92,
      durationSeconds: 60,
    });
    assert.equal(openDup.alreadyRecorded, true);
    assert.equal(openDup.accountBalance, 24500);

    // 2. Settle WIN -> balance credited $960 ($500 stake + $460 profit) -> $25,460
    const settleWin = await settleTradeAtomic(runTx, {
      userProfile,
      tradeId: `TRD-WIN-${accountType}`,
      closePrice: 1.086,
      statusOverride: "win",
    });
    assert.equal(settleWin.alreadySettled, false);
    assert.equal(settleWin.credit, 960);
    assert.equal(settleWin.pnl, 460);
    assert.equal(settleWin.accountBalance, 25460);
    assert.ok(db.queries.some((q) => q.includes("FROM trading_accounts WHERE id = $1::uuid FOR UPDATE")));

    // Duplicate settle must be idempotent and return committed $25,460 (no double-credit!)
    const settleDup = await settleTradeAtomic(runTx, {
      userProfile,
      tradeId: `TRD-WIN-${accountType}`,
      closePrice: 1.086,
      statusOverride: "win",
    });
    assert.equal(settleDup.alreadySettled, true);
    assert.equal(settleDup.accountBalance, 25460);

    // 3. Open + TIE -> refunds $500 -> balance stays $25,460
    await openTradeAtomic(runTx, {
      userProfile,
      tradeId: `TRD-TIE-${accountType}`,
      accountId: acct.legacy_account_id,
      accountTier: accountType,
      asset: "EUR/USD",
      direction: "CALL",
      strikePrice: 1.085,
      investment: 500,
      payoutPercentage: 92,
      durationSeconds: 60,
    });
    const settleTie = await settleTradeAtomic(runTx, {
      userProfile,
      tradeId: `TRD-TIE-${accountType}`,
      closePrice: 1.085,
      statusOverride: "TIE",
    });
    assert.equal(settleTie.credit, 500);
    assert.equal(settleTie.pnl, 0);
    assert.equal(settleTie.accountBalance, 25460);

    // 4. Open + LOSS -> $0 credit -> balance becomes $24,960
    await openTradeAtomic(runTx, {
      userProfile,
      tradeId: `TRD-LOSS-${accountType}`,
      accountId: acct.legacy_account_id,
      accountTier: accountType,
      asset: "EUR/USD",
      direction: "CALL",
      strikePrice: 1.085,
      investment: 500,
      payoutPercentage: 92,
      durationSeconds: 60,
    });
    const settleLoss = await settleTradeAtomic(runTx, {
      userProfile,
      tradeId: `TRD-LOSS-${accountType}`,
      closePrice: 1.084,
      statusOverride: "loss",
    });
    assert.equal(settleLoss.credit, 0);
    assert.equal(settleLoss.pnl, -500);
    assert.equal(settleLoss.accountBalance, 24960);
  });
}

test("repairMissedTradePayoutsAtomic dry-runs, applies shortfall once, and never double-credits on re-run", async () => {
  const db = makeAccountDb("live_funded", 24500);
  const [acct] = Array.from(db.accounts.values());
  const missedTradeId = "22222222-2222-4222-8222-222222222222";
  db.trades.set(missedTradeId, {
    id: missedTradeId,
    user_id: db.user.id,
    account_id: acct.id,
    legacy_trade_id: "TRD-MISSED-500",
    asset_symbol: "EUR/USD",
    direction: "CALL",
    entry_price: 1.085,
    exit_price: 1.086,
    stake_amount: 500,
    locked_stake: 500,
    payout_rate: 0.92,
    status: "won",
    profit_loss: 460,
    credited_amount: 0,
    settled_at: "2026-12-23T17:00:00.000Z",
    payout_credited_at: null,
  });
  const runTx = createFakeRunTx(db);

  // 1. Default dryRun: true -> detects $960 shortfall without mutating balance
  const dryReport = await repairMissedTradePayoutsAtomic(runTx);
  assert.equal(dryReport.dryRun, true);
  assert.equal(dryReport.candidateCount, 1);
  assert.equal(dryReport.repairedCount, 0);
  assert.equal(dryReport.items[0].shortfall, 960);
  assert.equal(acct.balance, 24500);

  // 2. Apply repair -> credits $960 once ($24,500 -> $25,460) and stamps marker
  const applied = await repairMissedTradePayoutsAtomic(runTx, { dryRun: false });
  assert.equal(applied.repairedCount, 1);
  assert.equal(applied.totalShortfallCredited, 960);
  assert.equal(applied.items[0].newBalance, 25460);
  assert.equal(acct.balance, 25460);

  // 3. Re-run -> 0 candidates, balance untouched ($25,460)
  const rerun = await repairMissedTradePayoutsAtomic(runTx, { dryRun: false });
  assert.equal(rerun.candidateCount, 0);
  assert.equal(rerun.repairedCount, 0);
  assert.equal(rerun.totalShortfallCredited, 0);
  assert.equal(acct.balance, 25460);
});

test("direction aliases (UP/BUY vs DOWN/SELL) evaluate winning trades accurately without inversion", () => {
  assert.equal(normalizeTradeDirection("CALL"), "CALL");
  assert.equal(normalizeTradeDirection("up"), "CALL");
  assert.equal(normalizeTradeDirection("BUY"), "CALL");
  assert.equal(normalizeTradeDirection("PUT"), "PUT");
  assert.equal(normalizeTradeDirection("down"), "PUT");
  assert.equal(normalizeTradeDirection("SELL"), "PUT");

  const upWin = computeTradeSettlementMath({
    stake: 100,
    payoutRate: 0.92,
    direction: "UP",
    entryPrice: 1.085,
    closePrice: 1.0865,
  });
  assert.equal(upWin.outcome, "won");
  assert.equal(upWin.credit, 192);
  assert.equal(upWin.pnl, 92);

  const downWin = computeTradeSettlementMath({
    stake: 100,
    payoutRate: 0.92,
    direction: "DOWN",
    entryPrice: 1.085,
    closePrice: 1.0835,
  });
  assert.equal(downWin.outcome, "won");
  assert.equal(downWin.credit, 192);
  assert.equal(downWin.pnl, 92);
});

test("openTradeAtomic persists exact Clock Mode expires_at and settleTradeAtomic returns normalized alreadySettled fields", async () => {
  const db = makeAccountDb("live_funded", 25000);
  const runTx = createFakeRunTx(db);
  const userProfile = { id: db.legacyUserId, email: db.user.email };
  const [acct] = Array.from(db.accounts.values());

  // Pick a clean future minute boundary ~120s ahead
  const exactSlotMs = Math.ceil((Date.now() + 120_000) / 60_000) * 60_000;
  const openRes = await openTradeAtomic(runTx, {
    userProfile,
    tradeId: "TRD-CLOCK-EXACT",
    accountId: acct.legacy_account_id,
    accountTier: "live_funded",
    asset: "EUR/USD",
    direction: "UP",
    strikePrice: 1.085,
    investment: 500,
    payoutPercentage: 92,
    durationSeconds: 120,
    expiryMode: "clock",
    expiresAt: exactSlotMs,
  });
  assert.equal(openRes.alreadyRecorded, false);
  assert.equal((openRes.trade as any).direction, "CALL");
  assert.equal((openRes.trade as any).expiryMode, "clock");
  assert.equal((openRes.trade as any).expiresAt, exactSlotMs);
  assert.equal((openRes.trade as any).endTime, exactSlotMs);

  // Too-close funded Clock Mode slot (< 27s) must be rejected
  const tooCloseSlotMs = Date.now() + 15_000;
  await assert.rejects(
    () =>
      openTradeAtomic(runTx, {
        userProfile,
        tradeId: "TRD-CLOCK-TOO-CLOSE",
        accountId: acct.legacy_account_id,
        accountTier: "live_funded",
        asset: "EUR/USD",
        direction: "DOWN",
        strikePrice: 1.085,
        investment: 500,
        payoutPercentage: 92,
        durationSeconds: 15,
        expiryMode: "clock",
        expiresAt: tooCloseSlotMs,
      }),
    /FUNDED|30/i
  );

  // First settle wins ($24,500 -> $25,460) and duplicate settle returns complete normalized fields
  await settleTradeAtomic(runTx, {
    userProfile,
    tradeId: "TRD-CLOCK-EXACT",
    closePrice: 1.087,
  });
  const dup = await settleTradeAtomic(runTx, {
    userProfile,
    tradeId: "TRD-CLOCK-EXACT",
    closePrice: 1.087,
  });
  assert.equal(dup.alreadySettled, true);
  assert.equal((dup.trade as any).status, "won");
  assert.equal((dup.trade as any).direction, "CALL");
  assert.equal((dup.trade as any).pnl, 460);
  assert.equal((dup.trade as any).netPnl, 460);
  assert.equal((dup.trade as any).creditedAmount, 960);
  assert.equal((dup.trade as any).payoutAmount, 960);
  assert.equal((dup.trade as any).closePrice, 1.087);
});

test("resolveAuthoritativeTradeEntryPrice accepts recent click ticks and overrides stale/spoofed prices", () => {
  const serverNow = Date.UTC(2026, 11, 28, 12, 0, 30);
  const canonicalNow = resolveCanonicalSettlementPriceAtExpiry("EUR/USD (OTC)", serverNow)!;
  const canonical500msAgo = resolveCanonicalSettlementPriceAtExpiry("EUR/USD (OTC)", serverNow - 500)!;

  // Live click price from 500ms ago is within the canonical execution band -> accepted
  assert.equal(
    resolveAuthoritativeTradeEntryPrice("EUR/USD (OTC)", canonical500msAgo, serverNow),
    canonical500msAgo
  );

  // Stale tab or spoofed outlier price (+5% off) -> overridden to exact server canonical tick
  const spoofedPrice = Number((canonicalNow * 1.05).toFixed(5));
  assert.equal(
    resolveAuthoritativeTradeEntryPrice("EUR/USD (OTC)", spoofedPrice, serverNow),
    canonicalNow
  );

  // Missing / zero price -> overridden to exact server canonical tick
  assert.equal(resolveAuthoritativeTradeEntryPrice("EUR/USD (OTC)", 0, serverNow), canonicalNow);
});

test("strict expiry lock blocks settlement even 100ms early, anchors to canonical expires_at tick, enforces deterministic tie policy, and emits full settlement audit log", async () => {
  const db = makeAccountDb("live_funded", 25000);
  const runTx = createFakeRunTx(db);
  const userProfile = { id: db.legacyUserId, email: db.user.email };
  const [acct] = Array.from(db.accounts.values());

  const openTs = Date.UTC(2026, 11, 28, 14, 0, 0);
  const durationSec = 60;
  const expectedExpiresAt = openTs + durationSec * 1000;
  const canonicalExpiryTick = resolveCanonicalSettlementPriceAtExpiry("EUR/USD (OTC)", expectedExpiresAt)!;

  // Pick an entry price clearly below canonicalExpiryTick so BUY (CALL) is a deterministic canonical WIN
  const winningBuyEntry = Number((canonicalExpiryTick - 0.005).toFixed(5));

  const openRes = await openTradeAtomic(runTx, {
    userProfile,
    tradeId: "TRD-STRICT-LOCK-1",
    accountId: acct.legacy_account_id,
    accountTier: "live_funded",
    asset: "EUR/USD (OTC)",
    direction: "BUY",
    strikePrice: winningBuyEntry,
    investment: 500,
    payoutPercentage: 92,
    durationSeconds: durationSec,
    nowMs: openTs,
  });

  assert.equal((openRes.trade as any).startTime, openTs);
  assert.equal((openRes.trade as any).expiresAt, expectedExpiresAt);
  assert.equal((openRes.trade as any).endTime, expectedExpiresAt);
  assert.equal(openRes.accountBalance, 24500);

  // 1. Attempting settlement even 100ms BEFORE expires_at MUST fail with 400 TRADE_NOT_EXPIRED (no 1-second bypass)
  await assert.rejects(
    () =>
      settleTradeAtomic(runTx, {
        userProfile,
        tradeId: "TRD-STRICT-LOCK-1",
        closePrice: winningBuyEntry + 0.01,
        applyHouseEdge: true,
        enforceExpiry: true,
        useSharedFeedAnchor: true,
        nowMs: expectedExpiresAt - 100,
      }),
    (err: any) =>
      err instanceof LedgerBusinessError &&
      err.status === 400 &&
      err.code === "TRADE_NOT_EXPIRED" &&
      err.details?.expiresAt === expectedExpiresAt &&
      err.details?.serverTime === expectedExpiresAt - 100 &&
      err.details?.retryAfterMs === 100
  );

  // 2. Settling AFTER expires_at (even 2 minutes late after tab switch, with a spoofed losing client closePrice)
  //    MUST read the exact canonical market feed tick at expires_at, compute WIN, credit once, and emit structured audit log
  const origInfo = console.info;
  const auditLogs: any[] = [];
  console.info = (...args: any[]) => {
    if (String(args[0]) === "[TradeSettlement] audit" && typeof args[1] === "string") {
      auditLogs.push(JSON.parse(args[1]));
    }
  };
  try {
    const settled = await settleTradeAtomic(runTx, {
      userProfile,
      tradeId: "TRD-STRICT-LOCK-1",
      closePrice: winningBuyEntry - 0.05, // spoofed/stale losing client closePrice MUST be ignored
      statusOverride: "loss",
      applyHouseEdge: true,
      enforceExpiry: true,
      useSharedFeedAnchor: true,
      idempotencyKey: "settle:TRD-STRICT-LOCK-1",
      nowMs: expectedExpiresAt + 120_000,
    });

    assert.equal(settled.alreadySettled, false);
    assert.equal(settled.trade.status, "won");
    assert.equal(settled.trade.closePrice, canonicalExpiryTick);
    assert.equal(settled.credit, 960);
    assert.equal(settled.pnl, 460);
    assert.equal(settled.accountBalance, 25460);

    // Structured audit log verification (all mandatory fields present, zero watcher leakage)
    assert.equal(auditLogs.length, 1);
    const audit = auditLogs[0];
    assert.equal(audit.trade_id, "TRD-STRICT-LOCK-1");
    assert.equal(audit.direction, "CALL");
    assert.equal(audit.entry_price, winningBuyEntry);
    assert.equal(audit.exit_price, canonicalExpiryTick);
    assert.equal(audit.expires_at, expectedExpiresAt);
    assert.ok(typeof audit.settled_at === "string" && audit.settled_at.length > 0);
    assert.equal(audit.computed_result, "won");
    assert.equal(audit.balance_delta, 960);
    assert.equal(audit.idempotency_key, "settle:TRD-STRICT-LOCK-1");
    assert.equal("watcherMode" in audit, false);
    assert.equal("riskScore" in audit, false);

    // 3. Retry with conflicting client closePrice / auth refresh must NEVER overwrite status or double-credit
    const retry = await settleTradeAtomic(runTx, {
      userProfile,
      tradeId: "TRD-STRICT-LOCK-1",
      closePrice: 0.5,
      applyHouseEdge: true,
      enforceExpiry: true,
      useSharedFeedAnchor: true,
      idempotencyKey: "settle:TRD-STRICT-LOCK-1",
      nowMs: expectedExpiresAt + 180_000,
    });
    assert.equal(retry.alreadySettled, true);
    assert.equal(retry.trade.status, "won");
    assert.equal(retry.accountBalance, 25460);
    assert.equal(auditLogs.length, 1, "Idempotent retry must not emit duplicate settlement mutation");

    // 4. Exact tie (entry_price === canonicalExpiryTick) follows deterministic server tie policy across retries
    const tieOpenTs = openTs + 120_000;
    const tieExpiresAt = tieOpenTs + 60_000;
    const tieTick = resolveCanonicalSettlementPriceAtExpiry("EUR/USD (OTC)", tieExpiresAt)!;
    await openTradeAtomic(runTx, {
      userProfile,
      tradeId: "TRD-EXACT-TIE-1",
      accountId: acct.legacy_account_id,
      accountTier: "live_funded",
      asset: "EUR/USD (OTC)",
      direction: "SELL",
      strikePrice: tieTick,
      investment: 100,
      payoutPercentage: 92,
      durationSeconds: 60,
      nowMs: tieOpenTs,
    });

    const tieSettle1 = await settleTradeAtomic(runTx, {
      userProfile,
      tradeId: "TRD-EXACT-TIE-1",
      closePrice: tieTick - 0.02, // spoofed winning SELL closePrice ignored
      applyHouseEdge: true,
      enforceExpiry: true,
      useSharedFeedAnchor: true,
      nowMs: tieExpiresAt,
    });
    assert.equal(tieSettle1.trade.status, "lost");
    assert.equal(tieSettle1.settlementAdjustmentReason, "atm_tie_house_settlement");
    assert.equal(tieSettle1.credit, 0);

    const tieSettle2 = await settleTradeAtomic(runTx, {
      userProfile,
      tradeId: "TRD-EXACT-TIE-1",
      closePrice: tieTick - 0.02,
      applyHouseEdge: true,
      enforceExpiry: true,
      useSharedFeedAnchor: true,
      nowMs: tieExpiresAt + 5000,
    });
    assert.equal(tieSettle2.alreadySettled, true);
    assert.equal(tieSettle2.trade.status, "lost");
  } finally {
    console.info = origInfo;
  }
});

test("mergeTradesAuthoritatively never overwrites active server trade with premature local optimistic status before expiresAt", () => {
  const serverNow = 1_766_600_000_000;
  const remoteExpiresAt = serverNow + 5_000; // 5s remaining on authoritative server clock

  const localPremature = {
    id: "TRD-PREMATURE-1",
    accountId: "BFT-SELF-1",
    asset: "EUR/USD (OTC)",
    direction: "CALL" as const,
    strikePrice: 1.085,
    closePrice: 1.086,
    investment: 100,
    payoutPercentage: 92,
    potentialPayout: 192,
    startTime: serverNow - 55_000,
    endTime: serverNow - 1_000, // skewed local clock thought it expired 1s ago
    durationSeconds: 60,
    status: "won" as const,
    pnl: 92,
    creditedAmount: 192,
  };

  const remoteAuthoritative = {
    ...localPremature,
    closePrice: undefined,
    endTime: remoteExpiresAt,
    expiresAt: remoteExpiresAt,
    status: "active" as const,
    pnl: 0,
    creditedAmount: 0,
  };

  const merged = mergeTradesAuthoritatively([localPremature], [remoteAuthoritative], serverNow);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].status, "active", "Premature local WIN must not overwrite active server trade before expiresAt");
  assert.equal(merged[0].expiresAt, remoteExpiresAt);
  assert.equal(merged[0].endTime, remoteExpiresAt);
});


