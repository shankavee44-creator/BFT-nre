import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyServerDatabaseError,
  DATABASE_CONNECTION_ERROR_CODE,
} from "./serverDatabaseEnv";
import {
  runTxOptionalQuery,
  runTxQueryWithFallback,
} from "./neonUnifiedOperations";
import type { SqlQueryFn } from "./neonLedgerOperations";

test("classifyServerDatabaseError classifies Cloudflare Worker edge/runtime errors as 503 and scopes auth copy to auth routes", () => {
  const cacheErr = classifyServerDatabaseError(
    new TypeError("The 'cache' field on 'RequestInitializerDict' is not implemented."),
    true,
    { routePath: "/api/trades" }
  );
  assert.equal(cacheErr.status, 503);
  assert.equal(cacheErr.code, DATABASE_CONNECTION_ERROR_CODE);
  assert.doesNotMatch(cacheErr.error, /Authentication service/i);

  const crossReqErr = classifyServerDatabaseError(
    new Error("Cannot perform I/O on behalf of a different request."),
    true,
    { routePath: "/api/dashboard" }
  );
  assert.equal(crossReqErr.status, 503);
  assert.equal(crossReqErr.code, DATABASE_CONNECTION_ERROR_CODE);

  const nonAuthInternal = classifyServerDatabaseError(
    new Error("Unexpected arithmetic overflow"),
    true,
    { routePath: "/api/trades" }
  );
  assert.equal(nonAuthInternal.status, 500);
  assert.equal(nonAuthInternal.code, "INTERNAL_ERROR");
  assert.doesNotMatch(nonAuthInternal.error, /Authentication service/i);

  const authInternal = classifyServerDatabaseError(
    new Error("Unexpected token crypto error"),
    true,
    { routePath: "/api/auth/me" }
  );
  assert.equal(authInternal.status, 500);
  assert.match(authInternal.error, /Authentication service/i);
});

test("runTxOptionalQuery and runTxQueryWithFallback protect PostgreSQL transactions from 25P02 aborted state via SAVEPOINT", async () => {
  // Simulate strict PostgreSQL transaction abort semantics (25P02 until ROLLBACK TO SAVEPOINT)
  let txAborted = false;
  const activeSavepoints: string[] = [];
  const executedSql: string[] = [];

  const mockPgTxQuery: SqlQueryFn = async <T = Record<string, any>>(
    text: string
  ): Promise<T[]> => {
    const trimmed = text.trim();
    executedSql.push(trimmed);

    const spMatch = trimmed.match(/^SAVEPOINT\s+(\w+)$/i);
    if (spMatch) {
      if (txAborted) {
        const err = new Error("current transaction is aborted") as Error & { code?: string };
        err.code = "25P02";
        throw err;
      }
      activeSavepoints.push(spMatch[1]);
      return [];
    }

    const rbMatch = trimmed.match(/^ROLLBACK TO SAVEPOINT\s+(\w+)$/i);
    if (rbMatch) {
      assert.ok(activeSavepoints.includes(rbMatch[1]), "Savepoint must exist before rollback");
      txAborted = false;
      return [];
    }

    const relMatch = trimmed.match(/^RELEASE SAVEPOINT\s+(\w+)$/i);
    if (relMatch) {
      const idx = activeSavepoints.lastIndexOf(relMatch[1]);
      if (idx >= 0) activeSavepoints.splice(idx, 1);
      return [];
    }

    if (txAborted) {
      const err = new Error("current transaction is aborted, commands ignored until end of transaction block") as Error & { code?: string };
      err.code = "25P02";
      throw err;
    }

    if (trimmed.includes("missing_column_fail")) {
      txAborted = true;
      const err = new Error('column "missing_column_fail" does not exist') as Error & { code?: string };
      err.code = "42703";
      throw err;
    }

    return [{ ok: true, sql: trimmed } as unknown as T];
  };

  // 1. Optional failing query inside transaction must NOT leave txAborted === true
  const optRes = await runTxOptionalQuery(
    mockPgTxQuery,
    "SELECT missing_column_fail FROM funded_accounts",
    [],
    []
  );
  assert.deepEqual(optRes, []);
  assert.equal(txAborted, false);

  // 2. Subsequent query must succeed without 25P02
  const afterOpt = await mockPgTxQuery("SELECT 1 AS alive");
  assert.equal(afterOpt.length, 1);

  // 3. Fallback query after failing primary must recover cleanly via SAVEPOINT
  const fbRes = await runTxQueryWithFallback(
    mockPgTxQuery,
    () => mockPgTxQuery("INSERT INTO trades (missing_column_fail) VALUES (1) RETURNING *"),
    () => mockPgTxQuery("INSERT INTO trades (stake_amount) VALUES (10) RETURNING *")
  );
  assert.equal(fbRes.length, 1);
  assert.equal(txAborted, false);
  assert.ok(
    executedSql.some((s) => s.startsWith("ROLLBACK TO SAVEPOINT")),
    "Must execute ROLLBACK TO SAVEPOINT after failed primary query"
  );
});

test("Worker handleApiRequest never passes RequestInit.cache to Neon fetch, returns 401 on invalid sessions, and commits trades atomically", async (t) => {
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

  // Install a Cloudflare workerd-faithful fetch guard that rejects any `init.cache` option
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    if (init && "cache" in init && init.cache !== undefined) {
      throw new TypeError("The 'cache' field on 'RequestInitializerDict' is not implemented.");
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  const workerEnv = { DATABASE_URL: liveUrl };
  const testEmail = `bft_resilience_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`;
  let profileId: string | null = null;
  let canonicalId: string | null = null;

  try {
    // 1. Anonymous /api/auth/me (no credentials) -> 200 authenticated: false
    const anonRes = await handleApiRequest(
      new Request("https://binaryfundedtrader.com/api/auth/me"),
      workerEnv
    );
    assert.equal(anonRes.status, 200);
    const anonBody = (await anonRes.json()) as Record<string, any>;
    assert.equal(anonBody.authenticated, false);

    // 2. Invalid/expired Bearer token on /api/auth/me -> 401 (never 500)
    const badBearerRes = await handleApiRequest(
      new Request("https://binaryfundedtrader.com/api/auth/me", {
        headers: { Authorization: "Bearer malformed.invalid.jwt" },
      }),
      workerEnv
    );
    assert.equal(badBearerRes.status, 401);
    const badBearerBody = (await badBearerRes.json()) as Record<string, any>;
    assert.equal(badBearerBody.ok, false);
    assert.equal(badBearerBody.authenticated, false);
    assert.equal(badBearerBody.code, "SESSION_INVALID");

    // 3. Invalid cookie on /api/auth/me -> 401 + Set-Cookie clear
    const badCookieRes = await handleApiRequest(
      new Request("https://binaryfundedtrader.com/api/auth/me", {
        headers: { Cookie: "bft_session=expired.cookie.token" },
      }),
      workerEnv
    );
    assert.equal(badCookieRes.status, 401);
    assert.match(String(badCookieRes.headers.get("Set-Cookie") || ""), /Max-Age=0/i);

    // 4. Unauthenticated / invalid-token cascade check across all dashboard/realtime/notifications/trades routes -> 401 (never 500)
    const unauthResults = await Promise.all([
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/dashboard", {
          headers: { Authorization: "Bearer bad.token.1" },
        }),
        workerEnv
      ),
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/notifications", {
          headers: { Authorization: "Bearer bad.token.1" },
        }),
        workerEnv
      ),
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/realtime/snapshot", {
          headers: { Authorization: "Bearer bad.token.1" },
        }),
        workerEnv
      ),
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/realtime/capabilities", {
          method: "POST",
          headers: { Authorization: "Bearer bad.token.1" },
        }),
        workerEnv
      ),
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/trades", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer bad.token.1",
          },
          body: JSON.stringify({ accountId: "BFT-DEMO-000000", asset: "EUR/USD", direction: "CALL", investment: 25 }),
        }),
        workerEnv
      ),
    ]);
    for (const r of unauthResults) {
      assert.equal(r.status, 401, `Expected 401, got ${r.status}`);
    }

    // 5. Register temp user & run concurrent authenticated requests + atomic POST /api/trades
    const regRes = await handleApiRequest(
      new Request("https://binaryfundedtrader.com/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: testEmail,
          password: "TestPassword123!",
          fullName: "Resilience QA Trader",
        }),
      }),
      workerEnv
    );
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as Record<string, any>;
    assert.equal(regBody.ok, true);
    const token = String(regBody.token);
    profileId = String(regBody.user.id);
    const demoAccount = (regBody.accounts || []).find((a: any) => a.tier === "demo");
    assert.ok(demoAccount?.id, "Registered user should have a demo account");

    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const [meRes, dashRes, notifRes, snapRes, capRes] = await Promise.all([
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/auth/me", { headers: authHeaders }),
        workerEnv
      ),
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/dashboard", { headers: authHeaders }),
        workerEnv
      ),
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/notifications", { headers: authHeaders }),
        workerEnv
      ),
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/realtime/snapshot", { headers: authHeaders }),
        workerEnv
      ),
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/realtime/capabilities", {
          method: "POST",
          headers: authHeaders,
        }),
        workerEnv
      ),
    ]);

    assert.equal(meRes.status, 200);
    assert.equal(dashRes.status, 200);
    assert.equal(notifRes.status, 200);
    assert.equal(snapRes.status, 200);
    assert.equal(capRes.status, 200);

    // 6. Atomic POST /api/trades must commit & deduct stake cleanly (201)
    const tradeId = `TRD-QA-${Date.now()}`;
    const tradeRes = await handleApiRequest(
      new Request("https://binaryfundedtrader.com/api/trades", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          id: tradeId,
          accountId: demoAccount.id,
          accountTier: "demo",
          asset: "GBP/JPY",
          direction: "CALL",
          strikePrice: 199.205,
          investment: 40,
          payoutPercentage: 91,
          durationSeconds: 60,
        }),
      }),
      workerEnv
    );
    assert.equal(tradeRes.status, 201);
    const tradeBody = (await tradeRes.json()) as Record<string, any>;
    assert.equal(tradeBody.ok, true);
    assert.equal(tradeBody.trade.id, tradeId);
    assert.equal(Number(tradeBody.accountBalance), 9960);

    // 7. Subsequent GET /api/trades confirms trade persisted atomically
    const listRes = await handleApiRequest(
      new Request(`https://binaryfundedtrader.com/api/trades?accountId=${encodeURIComponent(demoAccount.id)}`, {
        headers: authHeaders,
      }),
      workerEnv
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as Record<string, any>;
    assert.ok(
      Array.isArray(listBody.trades) && listBody.trades.some((tr: any) => tr.id === tradeId),
      "Committed trade must be returned by GET /api/trades"
    );

    const uRows = await sql.query("SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1", [testEmail]);
    canonicalId = uRows[0]?.id ? String(uRows[0].id) : null;
  } finally {
    globalThis.fetch = originalFetch;
    if (canonicalId) {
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
