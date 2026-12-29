import test from "node:test";
import assert from "node:assert/strict";
import {
  computeHouseEdgeSpreadBuffer,
  evaluateHouseEdgeTradeSettlement,
  resolvePersistedTradeSettlementSnapshot,
} from "./tradeSettlementMath";
import { resolveCanonicalSettlementPriceAtExpiry } from "./priceFeedEngine";
import {
  settleExpiredTradesForUserAtomic,
  settleTradeAtomic,
} from "./neonUnifiedOperations";
import { LedgerBusinessError } from "./neonLedgerOperations";

test("resolveCanonicalSettlementPriceAtExpiry is strictly deterministic for a given asset and expires_at timestamp", () => {
  const expiresAt = Date.UTC(2026, 11, 28, 12, 30, 0);
  const p1 = resolveCanonicalSettlementPriceAtExpiry("EUR/USD (OTC)", expiresAt, 1.0);
  const p2 = resolveCanonicalSettlementPriceAtExpiry("EUR/USD (OTC)", expiresAt, 1.5);
  const p3 = resolveCanonicalSettlementPriceAtExpiry("EUR/USD", expiresAt, 1.9);

  assert.ok(p1 !== null && Number.isFinite(p1) && p1 > 0);
  assert.equal(p1, p2, "Canonical expiry price must ignore fallback when asset is in shared catalog");
  assert.equal(p1, p3, "Canonical expiry price must normalize OTC/base symbol deterministically");

  const nextTick = resolveCanonicalSettlementPriceAtExpiry("EUR/USD (OTC)", expiresAt + 5000, 1.0);
  assert.ok(nextTick !== null && Number.isFinite(nextTick) && nextTick > 0);
});

test("evaluateHouseEdgeTradeSettlement strictly prioritizes authoritative marketClosePrice over spoofed client closePrice and enforces BUY/SELL/tie rules", () => {
  const expiry = 1_766_900_000_000;
  const entry = 1.1000;
  const spread = computeHouseEdgeSpreadBuffer(entry, 5);

  // 1. BUY (CALL) with spoofed winning client closePrice, but authoritative marketClosePrice is below entry -> MUST LOSE
  const spoofedBuy = evaluateHouseEdgeTradeSettlement({
    stake: 100,
    payoutRate: 0.9,
    direction: "BUY",
    entryPrice: entry,
    closePrice: entry + 0.01,
    marketClosePrice: entry - 0.002,
    statusOverride: "win",
    pipDecimals: 5,
    expiresAtMs: expiry,
    nowMs: expiry + 200,
    enforceExpiry: true,
  });
  assert.equal(spoofedBuy.outcome, "lost");
  assert.equal(spoofedBuy.credit, 0);
  assert.equal(spoofedBuy.pnl, -100);
  assert.equal(spoofedBuy.effectiveClosePrice, entry - 0.002);

  // 2. BUY (CALL) wins strictly when authoritative marketClosePrice > entry + spread
  const winningBuy = evaluateHouseEdgeTradeSettlement({
    stake: 100,
    payoutRate: 0.9,
    direction: "BUY",
    entryPrice: entry,
    closePrice: entry - 0.01, // stale client price ignored
    marketClosePrice: entry + spread + 0.001,
    pipDecimals: 5,
    expiresAtMs: expiry,
    nowMs: expiry + 200,
    enforceExpiry: true,
  });
  assert.equal(winningBuy.outcome, "won");
  assert.equal(winningBuy.credit, 190);
  assert.equal(winningBuy.pnl, 90);
  assert.equal(winningBuy.effectiveClosePrice, entry + spread + 0.001);

  // 3. SELL (PUT) wins strictly when authoritative marketClosePrice < entry - spread
  const winningSell = evaluateHouseEdgeTradeSettlement({
    stake: 250,
    payoutRate: 0.88,
    direction: "SELL",
    entryPrice: entry,
    closePrice: entry + 0.01, // stale client price ignored
    marketClosePrice: entry - spread - 0.001,
    pipDecimals: 5,
    expiresAtMs: expiry,
    nowMs: expiry + 200,
    enforceExpiry: true,
  });
  assert.equal(winningSell.outcome, "won");
  assert.equal(winningSell.credit, 470);
  assert.equal(winningSell.pnl, 220);

  // 4. Exact tie (marketClosePrice === entry) resolves consistently under house-edge policy (lost, credit 0, pnl -stake)
  const exactTie = evaluateHouseEdgeTradeSettlement({
    stake: 100,
    payoutRate: 0.9,
    direction: "SELL",
    entryPrice: entry,
    closePrice: entry - 0.005,
    marketClosePrice: entry,
    pipDecimals: 5,
    expiresAtMs: expiry,
    nowMs: expiry + 200,
    enforceExpiry: true,
  });
  assert.equal(exactTie.outcome, "lost");
  assert.equal(exactTie.credit, 0);
  assert.equal(exactTie.pnl, -100);

  // 5. Persisted snapshot netPnl matches exact win/loss math
  const wonSnap = resolvePersistedTradeSettlementSnapshot({
    status: "won",
    direction: "CALL",
    strikePrice: entry,
    investment: 100,
    payoutPercentage: 90,
  });
  assert.equal(wonSnap.grossPayout, 190);
  assert.equal(wonSnap.netPnl, 90);

  const lostSnap = resolvePersistedTradeSettlementSnapshot({
    status: "lost",
    direction: "CALL",
    strikePrice: entry,
    investment: 100,
    payoutPercentage: 90,
  });
  assert.equal(lostSnap.grossPayout, 0);
  assert.equal(lostSnap.netPnl, -100);
});

test("settleTradeAtomic anchors to canonical expires_at feed tick, prevents double-credit across retries/races, and guards ledger inserts", async () => {
  const expiresAtMs = Date.UTC(2026, 11, 28, 10, 0, 5);
  const openedAtIso = new Date(expiresAtMs - 5000).toISOString();
  const expiresAtIso = new Date(expiresAtMs).toISOString();
  const canonicalExit = resolveCanonicalSettlementPriceAtExpiry("EUR/USD (OTC)", expiresAtMs, 1.085);
  assert.ok(canonicalExit !== null && Number.isFinite(canonicalExit));
  // Set entry well below canonicalExit so a CALL trade cleanly wins
  const entryPrice = Number((canonicalExit - 0.005).toFixed(5));

  let taBalance = 9900;
  let tradeStatus = "open";
  let settledAt: string | null = null;
  let storedExitPrice: number | null = null;
  let creditUpdates = 0;
  let walletLedgerRows = 0;

  const mockRunTx = async <T>(fn: (q: (text: string, params?: any[]) => Promise<any[]>) => Promise<T>): Promise<T> => {
    const q = async (text: string, params: any[] = []) => {
      const sql = text.trim();
      if (/^(SAVEPOINT|ROLLBACK TO SAVEPOINT|RELEASE SAVEPOINT)/i.test(sql)) return [];
      if (sql.includes("FROM users") && sql.includes("SELECT")) {
        return [{ id: "550e8400-e29b-41d4-a716-446655440001", email: "idem@example.com" }];
      }
      if (sql.includes("FROM trades") && sql.includes("FOR UPDATE")) {
        return [
          {
            id: "77777777-3333-4444-8555-666666666601",
            legacy_trade_id: "TRD-IDEM-1",
            user_id: "550e8400-e29b-41d4-a716-446655440001",
            account_id: "88888888-3333-4444-8555-666666666601",
            asset_symbol: "EUR/USD (OTC)",
            direction: "CALL",
            stake_amount: "100.00",
            locked_stake: "100.00",
            payout_rate: "0.90",
            entry_price: String(entryPrice),
            exit_price: storedExitPrice,
            opened_at: openedAtIso,
            expires_at: expiresAtIso,
            duration_seconds: 5,
            status: tradeStatus,
            settled_at: settledAt,
          },
        ];
      }
      if (sql.includes("FROM trading_accounts")) {
        return [
          {
            id: "88888888-3333-4444-8555-666666666601",
            user_id: "550e8400-e29b-41d4-a716-446655440001",
            account_type: "self_capital",
            legacy_account_id: "BFT-LIVE-IDEM",
            initial_balance: "10000.00",
            balance: taBalance.toFixed(2),
            status: "active",
          },
        ];
      }
      if (sql.includes("UPDATE trades") && sql.includes("settled_at IS NULL")) {
        if (settledAt) return [];
        tradeStatus = String(params[0]);
        storedExitPrice = Number(params[1]);
        settledAt = new Date().toISOString();
        return [
          {
            id: "77777777-3333-4444-8555-666666666601",
            legacy_trade_id: "TRD-IDEM-1",
            asset_symbol: "EUR/USD (OTC)",
            entry_price: String(entryPrice),
            exit_price: storedExitPrice,
            status: tradeStatus,
            settled_at: settledAt,
          },
        ];
      }
      if (sql.includes("UPDATE trading_accounts") && sql.includes("balance + $1")) {
        creditUpdates += 1;
        taBalance += Number(params[0] || 0);
        return [
          {
            id: "88888888-3333-4444-8555-666666666601",
            account_type: "self_capital",
            legacy_account_id: "BFT-LIVE-IDEM",
            initial_balance: "10000.00",
            balance: taBalance.toFixed(2),
            status: "active",
          },
        ];
      }
      if (sql.includes("INSERT INTO wallet_transactions") && sql.includes("WHERE NOT EXISTS")) {
        if (walletLedgerRows === 0) walletLedgerRows += 1;
        return [];
      }
      return [];
    };
    return fn(q);
  };

  // First call: pass a spoofed losing closePrice and spoofed statusOverride="lost";
  // server MUST ignore both and settle using canonicalExit -> WON ($9,900 + $190 = $10,090)
  const first = await settleTradeAtomic(mockRunTx as any, {
    userProfile: { id: "usr_idem", email: "idem@example.com" },
    tradeId: "TRD-IDEM-1",
    closePrice: entryPrice - 0.1,
    statusOverride: "lost",
    idempotencyKey: "settle:TRD-IDEM-1",
    applyHouseEdge: true,
    enforceExpiry: true,
    useSharedFeedAnchor: true,
  });

  assert.equal(first.alreadySettled, false);
  assert.equal((first.trade as any).status, "won");
  assert.equal(Number((first.trade as any).exit_price), canonicalExit);
  assert.equal(first.creditedAmount, 190);
  assert.equal(first.accountBalance, 10090);
  assert.equal(creditUpdates, 1);
  assert.equal(walletLedgerRows, 1);

  // Second call (retry / duplicate request): MUST be idempotent, never double-credit, never flip status
  const second = await settleTradeAtomic(mockRunTx as any, {
    userProfile: { id: "usr_idem", email: "idem@example.com" },
    tradeId: "TRD-IDEM-1",
    closePrice: entryPrice - 0.5,
    statusOverride: "lost",
    idempotencyKey: "settle:TRD-IDEM-1",
    applyHouseEdge: true,
    enforceExpiry: true,
    useSharedFeedAnchor: true,
  });

  assert.equal(second.alreadySettled, true);
  assert.equal((second.trade as any).status, "won");
  assert.equal(second.accountBalance, 10090);
  assert.equal(second.creditedAmount, 190);
  assert.equal(creditUpdates, 1, "Balance must never be credited twice");
  assert.equal(walletLedgerRows, 1, "Ledger entry must never be duplicated");
});

test("settleExpiredTradesForUserAtomic settles overdue open trades strictly on the server at expires_at", async () => {
  const expiredAtMs = Date.now() - 10_000;
  const canonicalExit = resolveCanonicalSettlementPriceAtExpiry("BTC/USD", expiredAtMs, 95000);
  assert.ok(canonicalExit !== null && Number.isFinite(canonicalExit));
  const entryPrice = Number((canonicalExit + 500).toFixed(2)); // PUT wins cleanly

  let settled = false;
  let taBalance = 9800;

  const mockQuery = async (text: string) => {
    if (text.includes("FROM users")) {
      return [{ id: "550e8400-e29b-41d4-a716-446655440002", email: "overdue@example.com" }];
    }
    if (text.includes("FROM trades") && text.includes("settled_at IS NULL")) {
      return settled
        ? []
        : [{ id: "77777777-3333-4444-8555-666666666602", legacy_trade_id: "TRD-OVERDUE-1" }];
    }
    return [];
  };

  const mockRunTx = async <T>(fn: (q: (text: string, params?: any[]) => Promise<any[]>) => Promise<T>): Promise<T> => {
    const q = async (text: string, params: any[] = []) => {
      const sql = text.trim();
      if (/^(SAVEPOINT|ROLLBACK TO SAVEPOINT|RELEASE SAVEPOINT)/i.test(sql)) return [];
      if (sql.includes("FROM users")) {
        return [{ id: "550e8400-e29b-41d4-a716-446655440002", email: "overdue@example.com" }];
      }
      if (sql.includes("FROM trades") && sql.includes("FOR UPDATE")) {
        return [
          {
            id: "77777777-3333-4444-8555-666666666602",
            legacy_trade_id: "TRD-OVERDUE-1",
            user_id: "550e8400-e29b-41d4-a716-446655440002",
            account_id: "88888888-3333-4444-8555-666666666602",
            asset_symbol: "BTC/USD",
            direction: "PUT",
            stake_amount: "200.00",
            locked_stake: "200.00",
            payout_rate: "0.85",
            entry_price: String(entryPrice),
            opened_at: new Date(expiredAtMs - 5000).toISOString(),
            expires_at: new Date(expiredAtMs).toISOString(),
            duration_seconds: 5,
            status: settled ? "won" : "open",
            settled_at: settled ? new Date().toISOString() : null,
          },
        ];
      }
      if (sql.includes("FROM trading_accounts")) {
        return [
          {
            id: "88888888-3333-4444-8555-666666666602",
            user_id: "550e8400-e29b-41d4-a716-446655440002",
            account_type: "demo",
            legacy_account_id: "BFT-DEMO-OVERDUE",
            initial_balance: "10000.00",
            balance: taBalance.toFixed(2),
            status: "active",
          },
        ];
      }
      if (sql.includes("UPDATE trades") && sql.includes("settled_at IS NULL")) {
        settled = true;
        return [
          {
            id: "77777777-3333-4444-8555-666666666602",
            legacy_trade_id: "TRD-OVERDUE-1",
            asset_symbol: "BTC/USD",
            entry_price: String(entryPrice),
            exit_price: params[1],
            status: params[0],
            settled_at: new Date().toISOString(),
          },
        ];
      }
      if (sql.includes("UPDATE trading_accounts") && sql.includes("balance + $1")) {
        taBalance += Number(params[0] || 0);
        return [
          {
            id: "88888888-3333-4444-8555-666666666602",
            account_type: "demo",
            legacy_account_id: "BFT-DEMO-OVERDUE",
            initial_balance: "10000.00",
            balance: taBalance.toFixed(2),
            status: "active",
          },
        ];
      }
      return [];
    };
    return fn(q);
  };

  const sweepResult = await settleExpiredTradesForUserAtomic(
    mockQuery as any,
    mockRunTx as any,
    { id: "usr_overdue", email: "overdue@example.com" }
  );
  assert.equal(sweepResult.settledCount, 1);
  assert.deepEqual(sweepResult.settledIds, ["TRD-OVERDUE-1"]);
  assert.equal(settled, true);
  assert.equal(taBalance, 10170); // 9800 + 200 * 1.85
});

test("Worker + Neon live settlement lifecycle enforces expiry, canonical exit price, idempotency under concurrency, and server-side sweep on GET /api/trades", async (t) => {
  const dotenv = await import("dotenv");
  dotenv.config();
  const liveUrl = process.env.DATABASE_URL;
  if (!liveUrl) {
    t.skip("No live DATABASE_URL in environment");
    return;
  }

  const { handleApiRequest } = await import("../worker");
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(liveUrl);

  const workerEnv = { DATABASE_URL: liveUrl };
  const testEmail = `bft_settle_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`;
  let profileId: string | null = null;
  let canonicalId: string | null = null;

  try {
    // 1. Register QA user
    const regRes = await handleApiRequest(
      new Request("https://binaryfundedtrader.com/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: testEmail,
          password: "TestPassword123!",
          fullName: "Settlement QA Trader",
        }),
      }),
      workerEnv
    );
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as Record<string, any>;
    const token = String(regBody.token);
    profileId = String(regBody.user.id);
    const demoAccount = (regBody.accounts || []).find((a: any) => a.tier === "demo");
    assert.ok(demoAccount?.id);

    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // 2. Open a 5s trade on EUR/USD (OTC)
    const tradeId1 = `TRD-SET1-${Date.now()}`;
    const openRes1 = await handleApiRequest(
      new Request("https://binaryfundedtrader.com/api/trades", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          id: tradeId1,
          accountId: demoAccount.id,
          accountTier: "demo",
          asset: "EUR/USD (OTC)",
          direction: "CALL",
          strikePrice: 1.05, // intentionally below feed (~1.08+) so outcome is deterministic
          investment: 100,
          payoutPercentage: 90,
          durationSeconds: 5,
        }),
      }),
      workerEnv
    );
    assert.equal(openRes1.status, 201);
    const openBody1 = (await openRes1.json()) as Record<string, any>;
    assert.equal(openBody1.ok, true);
    assert.equal(Number(openBody1.accountBalance), 9900);
    const committedExpiresAt = Number(openBody1.trade.expiresAt || openBody1.trade.endTime);
    assert.ok(committedExpiresAt > Date.now() + 2000, "Server must commit expires_at ~5s ahead");

    // 3. Early settle BEFORE expires_at must be rejected with 400 TRADE_NOT_EXPIRED
    const earlyRes = await handleApiRequest(
      new Request("https://binaryfundedtrader.com/api/trades/settle", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          tradeId: tradeId1,
          closePrice: 1.99999,
          status: "win",
          idempotencyKey: `settle:${tradeId1}`,
        }),
      }),
      workerEnv
    );
    assert.equal(earlyRes.status, 400);
    const earlyBody = (await earlyRes.json()) as Record<string, any>;
    assert.equal(earlyBody.code, "TRADE_NOT_EXPIRED");

    // 4. Wait until past expires_at, then fire two CONCURRENT settle requests with spoofed closePrice/status
    const waitMs = Math.max(0, committedExpiresAt - Date.now() + 350);
    await new Promise((r) => setTimeout(r, waitMs));

    const expectedCanonicalExit = resolveCanonicalSettlementPriceAtExpiry(
      "EUR/USD (OTC)",
      committedExpiresAt,
      1.05
    );
    assert.ok(expectedCanonicalExit !== null && Number.isFinite(expectedCanonicalExit));

    const [settleA, settleB] = await Promise.all([
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/trades/settle", {
          method: "POST",
          headers: { ...authHeaders, "Idempotency-Key": `settle:${tradeId1}` },
          body: JSON.stringify({
            tradeId: tradeId1,
            closePrice: 0.0001, // spoofed losing price -> must be ignored
            status: "lost",
            idempotencyKey: `settle:${tradeId1}`,
          }),
        }),
        workerEnv
      ),
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/trades/settle", {
          method: "POST",
          headers: { ...authHeaders, "Idempotency-Key": `settle:${tradeId1}` },
          body: JSON.stringify({
            tradeId: tradeId1,
            closePrice: 9.9999, // spoofed price -> must be ignored
            status: "win",
            idempotencyKey: `settle:${tradeId1}`,
          }),
        }),
        workerEnv
      ),
    ]);

    assert.equal(settleA.status, 200);
    assert.equal(settleB.status, 200);
    const bodyA = (await settleA.json()) as Record<string, any>;
    const bodyB = (await settleB.json()) as Record<string, any>;

    assert.equal(bodyA.trade.status, bodyB.trade.status);
    assert.equal(Number(bodyA.accountBalance), Number(bodyB.accountBalance));
    assert.ok(
      Math.abs(Number(bodyA.trade.exit_price) - expectedCanonicalExit) < 0.00002,
      `Exit price ${bodyA.trade.exit_price} must match canonical expires_at tick ${expectedCanonicalExit}`
    );

    const expectedEval = evaluateHouseEdgeTradeSettlement({
      stake: 100,
      payoutRate: 0.9,
      direction: "CALL",
      entryPrice: 1.05,
      closePrice: expectedCanonicalExit,
      marketClosePrice: expectedCanonicalExit,
      pipDecimals: 5,
      expiresAtMs: committedExpiresAt,
      nowMs: committedExpiresAt + 100,
      enforceExpiry: true,
    });
    const expectedBalanceAfterTrade1 = 9900 + expectedEval.credit;
    assert.equal(bodyA.trade.status, expectedEval.outcome);
    assert.equal(Number(bodyA.accountBalance), expectedBalanceAfterTrade1);

    // 5. Verify GET /api/trades & GET /api/dashboard agree on settled trade & balance
    const [tradesRes, dashRes] = await Promise.all([
      handleApiRequest(
        new Request(`https://binaryfundedtrader.com/api/trades?accountId=${encodeURIComponent(demoAccount.id)}`, {
          headers: authHeaders,
        }),
        workerEnv
      ),
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/dashboard", { headers: authHeaders }),
        workerEnv
      ),
    ]);
    assert.equal(tradesRes.status, 200);
    assert.equal(dashRes.status, 200);
    const tradesBody = (await tradesRes.json()) as Record<string, any>;
    const dashBody = (await dashRes.json()) as Record<string, any>;
    const persistedTrade1 = (tradesBody.trades || []).find((tr: any) => tr.id === tradeId1);
    assert.ok(persistedTrade1);
    assert.equal(persistedTrade1.status, expectedEval.outcome);
    assert.equal(Number(persistedTrade1.pnl), expectedEval.pnl);

    const dashDemo = (dashBody.accounts || []).find((a: any) => a.id === demoAccount.id);
    assert.equal(Number(dashDemo.currentBalance), expectedBalanceAfterTrade1);

    // 6. Open a second 5s trade and NEVER call POST /api/trades/settle — verify GET /api/trades sweeps & settles it server-side at expires_at
    const tradeId2 = `TRD-SET2-${Date.now()}`;
    const openRes2 = await handleApiRequest(
      new Request("https://binaryfundedtrader.com/api/trades", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          id: tradeId2,
          accountId: demoAccount.id,
          accountTier: "demo",
          asset: "EUR/USD (OTC)",
          direction: "PUT",
          strikePrice: 1.05,
          investment: 50,
          payoutPercentage: 90,
          durationSeconds: 5,
        }),
      }),
      workerEnv
    );
    assert.equal(openRes2.status, 201);
    const openBody2 = (await openRes2.json()) as Record<string, any>;
    const expiresAt2 = Number(openBody2.trade.expiresAt || openBody2.trade.endTime);

    await new Promise((r) => setTimeout(r, Math.max(0, expiresAt2 - Date.now() + 350)));

    const sweptRes = await handleApiRequest(
      new Request(`https://binaryfundedtrader.com/api/trades?accountId=${encodeURIComponent(demoAccount.id)}`, {
        headers: authHeaders,
      }),
      workerEnv
    );
    assert.equal(sweptRes.status, 200);
    const sweptBody = (await sweptRes.json()) as Record<string, any>;
    const persistedTrade2 = (sweptBody.trades || []).find((tr: any) => tr.id === tradeId2);
    assert.ok(persistedTrade2, "Second trade must be returned");
    assert.notEqual(persistedTrade2.status, "active", "Overdue trade must be settled automatically by server on GET /api/trades");

    const uRows = await sql.query("SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1", [testEmail]);
    canonicalId = uRows[0]?.id ? String(uRows[0].id) : null;
  } finally {
    if (canonicalId) {
      await sql.query("DELETE FROM wallet_transactions WHERE user_id = $1::uuid", [canonicalId]).catch(() => {});
      await sql.query("DELETE FROM trades WHERE user_id = $1::uuid", [canonicalId]).catch(() => {});
      await sql.query("DELETE FROM trading_accounts WHERE user_id = $1::uuid", [canonicalId]).catch(() => {});
      await sql.query("DELETE FROM users WHERE id = $1::uuid", [canonicalId]).catch(() => {});
    }
    if (profileId) {
      await sql.query("DELETE FROM trade_history WHERE user_id = $1", [profileId]).catch(() => {});
      await sql.query("DELETE FROM demo_accounts WHERE user_id = $1", [profileId]).catch(() => {});
      await sql.query("DELETE FROM self_funded_accounts WHERE user_id = $1", [profileId]).catch(() => {});
      await sql.query("DELETE FROM user_profiles WHERE id = $1", [profileId]).catch(() => {});
    }
  }
});
