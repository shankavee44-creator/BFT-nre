import test from "node:test";
import assert from "node:assert/strict";
import {
  NEUTRAL_USER_RESTRICTION_MESSAGE,
  evaluateActivityRiskRules,
  evaluateTradePatternViolations,
  extractNormalizedClientIp,
  getWatcherCircuitBreakerState,
  recordWatcherTransientServerError,
  resetWatcherCircuitBreakerForTests,
  resolveEnforcementPolicy,
} from "./activityWatcher";
import {
  applyConfirmedViolationSafe,
  checkActiveWatcherEnforcement,
} from "../server/activityWatcherService";

test("evaluateTradePatternViolations detects <30s funded trades, Martingale escalations, and concurrent Hedging while skipping demo accounts", () => {
  // Demo account should never trigger funded hard-rule enforcement flags
  const demoFlags = evaluateTradePatternViolations({
    userId: "u_demo",
    userEmail: "demo@example.com",
    accountId: "BFT-DEMO-1",
    accountType: "demo",
    tradeId: "TRD-D1",
    asset: "EUR/USD",
    direction: "CALL",
    stake: 200,
    durationSeconds: 5,
    activeSameAssetTrades: [{ id: "TRD-D0", direction: "PUT", stake: 100 }],
    recentClosedTrades: [{ id: "TRD-DL", status: "lost", stake: 100 }],
  });
  assert.equal(demoFlags.length, 0);

  // Funded account violating <30s + Hedging + Martingale simultaneously
  const fundedFlags = evaluateTradePatternViolations({
    userId: "u_funded",
    userEmail: "funded@example.com",
    accountId: "BFT-FUNDED-10K",
    accountType: "live_funded",
    tradeId: "TRD-F2",
    asset: "EUR/USD",
    direction: "CALL",
    stake: 200,
    durationSeconds: 15,
    activeSameAssetTrades: [{ id: "TRD-F1", direction: "PUT", stake: 100 }],
    recentClosedTrades: [{ id: "TRD-F0", status: "lost", stake: 100 }],
  });

  const codes = fundedFlags.map((f) => f.ruleCode);
  assert.deepEqual(codes, [
    "sub_30s_trade_violation",
    "hedging_pattern",
    "martingale_pattern",
  ]);
  for (const f of fundedFlags) {
    assert.equal(f.severity, "critical");
    assert.equal(f.recommendedScope, "terminal");
    assert.equal(f.autoBlockEligible, true);
    assert.ok((f.riskScore || 0) >= 80);
  }
});

test("evaluateActivityRiskRules detects session/IP hopping anomalies and withdrawal velocity", () => {
  const flags = evaluateActivityRiskRules({
    userId: "u_ip",
    userEmail: "ip@example.com",
    distinctIpCount30m: 4,
    withdrawalCount30m: 3,
  });
  const codes = flags.map((f) => f.ruleCode);
  assert.deepEqual(codes, ["session_ip_anomaly", "rapid_payout_requests"]);
  assert.equal(flags[0].recommendedScope, "payout");
  assert.equal(flags[0].autoBlockEligible, true);
  assert.equal(flags[1].severity, "critical");

  assert.equal(
    extractNormalizedClientIp({
      cfConnectingIp: "203.0.113.42",
      xForwardedFor: "198.51.100.1, 10.0.0.1",
    }),
    "203.0.113.42"
  );
  assert.equal(
    extractNormalizedClientIp({
      xForwardedFor: "::ffff:198.51.100.9, 10.0.0.1",
    }),
    "198.51.100.9"
  );
});

test("resolveEnforcementPolicy enforces FLAG_ONLY, kill-switch, and transient-error circuit breaker safety", () => {
  resetWatcherCircuitBreakerForTests();

  // 1. FLAG_ONLY never auto-blocks
  const flagOnly = resolveEnforcementPolicy({
    ruleCode: "sub_30s_trade_violation",
    severity: "critical",
    mode: "FLAG_ONLY",
    killSwitch: false,
  });
  assert.equal(flagOnly.shouldAudit, true);
  assert.equal(flagOnly.shouldFlag, true);
  assert.equal(flagOnly.shouldAutoBlock, false);
  assert.equal(flagOnly.suppressionReason, "flag_only_mode");

  // 2. AUTO_BLOCK + DB kill-switch or env kill-switch never auto-blocks
  const killedDb = resolveEnforcementPolicy({
    ruleCode: "hedging_pattern",
    severity: "critical",
    mode: "AUTO_BLOCK",
    killSwitch: true,
  });
  assert.equal(killedDb.shouldAutoBlock, false);
  assert.equal(killedDb.suppressionReason, "kill_switch_enabled");

  const killedEnv = resolveEnforcementPolicy({
    ruleCode: "hedging_pattern",
    severity: "critical",
    mode: "AUTO_BLOCK",
    killSwitch: false,
    envKillSwitch: true,
  });
  assert.equal(killedEnv.shouldAutoBlock, false);
  assert.equal(killedEnv.suppressionReason, "kill_switch_enabled");

  // 3. Transient 500/auth glitch circuit breaker trips after 5 errors in 60s and suppresses auto-block
  const now = Date.now();
  for (let i = 0; i < 5; i++) {
    recordWatcherTransientServerError(now + i * 100);
  }
  const cb = getWatcherCircuitBreakerState(now + 1000);
  assert.equal(cb.tripped, true);

  const breakerSuppressed = resolveEnforcementPolicy({
    ruleCode: "martingale_pattern",
    severity: "critical",
    mode: "AUTO_BLOCK",
    killSwitch: false,
    circuitBreakerTripped: cb.tripped,
  });
  assert.equal(breakerSuppressed.shouldAutoBlock, false);
  assert.equal(breakerSuppressed.suppressionReason, "transient_error_circuit_breaker");

  // 4. Clean AUTO_BLOCK on confirmed violation enables auto-block
  resetWatcherCircuitBreakerForTests();
  const enforced = resolveEnforcementPolicy({
    ruleCode: "martingale_pattern",
    severity: "critical",
    mode: "AUTO_BLOCK",
    killSwitch: false,
    circuitBreakerTripped: false,
  });
  assert.equal(enforced.shouldAutoBlock, true);
  assert.equal(enforced.scope, "terminal");
  assert.equal(enforced.suppressionReason, null);

  // 5. Low-confidence noise rules never auto-block even in AUTO_BLOCK mode
  const noisy = resolveEnforcementPolicy({
    ruleCode: "repeated_client_errors",
    severity: "high",
    mode: "AUTO_BLOCK",
    killSwitch: false,
    circuitBreakerTripped: false,
  });
  assert.equal(noisy.shouldAutoBlock, false);
  assert.equal(noisy.suppressionReason, "rule_below_auto_block_threshold");
});

test("checkActiveWatcherEnforcement fails open on transient DB errors and never blocks when kill-switch is ON", async () => {
  resetWatcherCircuitBreakerForTests();

  // Simulated transient Neon outage must fail open (blocked: false) and increment transient counter
  const failingQuery = async () => {
    throw new Error("Connection terminated unexpectedly");
  };
  const failOpen = await checkActiveWatcherEnforcement(failingQuery as any, {
    userId: "u_safe",
    userEmail: "safe@example.com",
    requiredScope: "terminal",
  });
  assert.equal(failOpen.blocked, false);

  // Mocked DB with active enforcement + env kill-switch ON -> must NOT block
  const activeBlockQuery = async (sql: string) => {
    if (sql.includes("FROM watcher_config")) {
      return [{ id: "default", mode: "AUTO_BLOCK", kill_switch: false }];
    }
    if (sql.includes("FROM watcher_enforcements")) {
      return [{ id: "99", scope: "terminal" }];
    }
    return [];
  };
  const bypassed = await checkActiveWatcherEnforcement(activeBlockQuery as any, {
    userId: "u_blocked",
    userEmail: "blocked@example.com",
    requiredScope: "terminal",
    env: { WATCHER_KILL_SWITCH: "true" },
  });
  assert.equal(bypassed.blocked, false);

  // With kill-switch OFF -> must block
  const enforced = await checkActiveWatcherEnforcement(activeBlockQuery as any, {
    userId: "u_blocked",
    userEmail: "blocked@example.com",
    requiredScope: "terminal",
    env: { WATCHER_KILL_SWITCH: "false" },
  });
  assert.equal(enforced.blocked, true);
  assert.equal(enforced.scope, "terminal");
});

test("applyConfirmedViolationSafe writes immutable audit & flag idempotently and respects FLAG_ONLY vs AUTO_BLOCK", async () => {
  resetWatcherCircuitBreakerForTests();
  const auditKeys = new Set<string>();
  const enforcementKeys = new Set<string>();
  let mode: "FLAG_ONLY" | "AUTO_BLOCK" = "FLAG_ONLY";

  const mockQuery = async (sql: string, params: any[] = []) => {
    if (sql.includes("FROM watcher_config")) {
      return [{ id: "default", mode, kill_switch: false }];
    }
    if (sql.includes("FROM risk_flags")) return [];
    if (sql.includes("INSERT INTO risk_flags")) return [{ id: "1" }];
    if (sql.includes("FROM watcher_enforcements")) {
      return enforcementKeys.size > 0 ? [{ id: "1" }] : [];
    }
    if (sql.includes("INSERT INTO watcher_enforcements")) {
      enforcementKeys.add(String(params[0]));
      return [];
    }
    if (sql.includes("INSERT INTO watcher_audit_log")) {
      auditKeys.add(String(params[0]));
      return [];
    }
    return [];
  };

  // In FLAG_ONLY: audit + flag written, ZERO enforcements
  const flagRes = await applyConfirmedViolationSafe(mockQuery as any, {
    userId: "u_1",
    userEmail: "u1@example.com",
    accountId: "BFT-FUNDED-5K",
    ruleCode: "sub_30s_trade_violation",
    severity: "critical",
    title: "Sub-30s",
    description: "15s trade on funded account",
    evidence: { durationSeconds: 15 },
    suggestedAction: "hold",
    idempotencyKey: "sub30:BFT-FUNDED-5K:TRD-1",
  });
  assert.equal(flagRes.flagged, true);
  assert.equal(flagRes.audited, true);
  assert.equal(flagRes.enforced, false);
  assert.equal(enforcementKeys.size, 0);
  assert.equal(auditKeys.size, 1);

  // Switch to AUTO_BLOCK: writes idempotent enforcement + audit; repeated call does not duplicate
  mode = "AUTO_BLOCK";
  const blockRes1 = await applyConfirmedViolationSafe(mockQuery as any, {
    userId: "u_1",
    userEmail: "u1@example.com",
    accountId: "BFT-FUNDED-5K",
    ruleCode: "sub_30s_trade_violation",
    severity: "critical",
    title: "Sub-30s",
    description: "15s trade on funded account",
    evidence: { durationSeconds: 15 },
    suggestedAction: "hold",
    idempotencyKey: "sub30:BFT-FUNDED-5K:TRD-2",
  });
  assert.equal(blockRes1.enforced, true);
  assert.equal(enforcementKeys.size, 1);

  const blockRes2 = await applyConfirmedViolationSafe(mockQuery as any, {
    userId: "u_1",
    userEmail: "u1@example.com",
    accountId: "BFT-FUNDED-5K",
    ruleCode: "sub_30s_trade_violation",
    severity: "critical",
    title: "Sub-30s",
    description: "15s trade on funded account",
    evidence: { durationSeconds: 15 },
    suggestedAction: "hold",
    idempotencyKey: "sub30:BFT-FUNDED-5K:TRD-2",
  });
  assert.equal(blockRes2.enforced, true);
  assert.equal(enforcementKeys.size, 1, "Idempotent enforcement must not duplicate active rows");
});

test("Worker + Neon live test: zero user visibility, admin-only access, neutral 403 auto-block, and kill-switch override", async (t) => {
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
  const testEmail = `bft_watcher_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`;
  let profileId: string | null = null;
  let canonicalId: string | null = null;
  let insertedEnfKey: string | null = null;

  try {
    // 1. Register regular trader
    const regRes = await handleApiRequest(
      new Request("https://binaryfundedtrader.com/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: testEmail,
          password: "TestPassword123!",
          fullName: "Watcher QA Trader",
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

    // 2. Zero User Visibility check across /api/auth/me & /api/dashboard (body + headers)
    const [meRes, dashRes] = await Promise.all([
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/auth/me", { headers: authHeaders }),
        workerEnv
      ),
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/dashboard", { headers: authHeaders }),
        workerEnv
      ),
    ]);
    assert.equal(meRes.status, 200);
    assert.equal(dashRes.status, 200);

    for (const r of [meRes, dashRes]) {
      for (const [hk] of r.headers.entries()) {
        assert.doesNotMatch(hk, /watcher|risk|flag|enforce/i, `Header ${hk} must not leak watcher info`);
      }
      const txt = await r.text();
      assert.doesNotMatch(
        txt,
        /"risk_score"|"riskScore"|"watcher_config"|"watcher_enforcements"|"risk_flags"|"watcherStatus"/i,
        "User-facing JSON must never expose internal watcher/risk fields"
      );
    }

    // 3. Regular trader MUST get 403 on all admin activity-alerts routes
    const adminForbidden = await Promise.all([
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/admin/activity-alerts", { headers: authHeaders }),
        workerEnv
      ),
      handleApiRequest(
        new Request("https://binaryfundedtrader.com/api/admin/activity-alerts/config", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ mode: "AUTO_BLOCK" }),
        }),
        workerEnv
      ),
    ]);
    assert.equal(adminForbidden[0].status, 403);
    assert.equal(adminForbidden[1].status, 403);

    // 4. Insert an active server-side terminal enforcement row -> verify POST /api/trades blocks with neutral 403
    insertedEnfKey = `qa_enf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await sql.query(
      `INSERT INTO watcher_enforcements (
         idempotency_key, user_id, user_email, account_id, scope, status,
         rule_code, severity, risk_score, reason_internal, source_mode
       ) VALUES ($1, $2, $3, $4, 'terminal', 'active', 'martingale_pattern', 'critical', 92, 'QA internal martingale test', 'AUTO_BLOCK')`,
      [insertedEnfKey, profileId, testEmail, demoAccount.id]
    );

    const blockedTradeRes = await handleApiRequest(
      new Request("https://binaryfundedtrader.com/api/trades", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          id: `TRD-BLK-${Date.now()}`,
          accountId: demoAccount.id,
          accountTier: "demo",
          asset: "EUR/USD",
          direction: "CALL",
          strikePrice: 1.085,
          investment: 25,
          payoutPercentage: 92,
          durationSeconds: 30,
        }),
      }),
      workerEnv
    );
    assert.equal(blockedTradeRes.status, 403);
    const blockedBody = (await blockedTradeRes.json()) as Record<string, any>;
    assert.equal(blockedBody.ok, false);
    assert.equal(blockedBody.code, "ACCOUNT_RESTRICTED");
    assert.equal(blockedBody.error, NEUTRAL_USER_RESTRICTION_MESSAGE);
    // Ensure internal rule/score/watcher NEVER leaks in blocked response
    const blockedStr = JSON.stringify(blockedBody);
    assert.doesNotMatch(blockedStr, /martingale|watcher|risk_score|flag|92/i);

    // 5. Engage env Kill-Switch -> exact same trade immediately succeeds (201)
    const killSwitchTradeRes = await handleApiRequest(
      new Request("https://binaryfundedtrader.com/api/trades", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          id: `TRD-KS-${Date.now()}`,
          accountId: demoAccount.id,
          accountTier: "demo",
          asset: "EUR/USD",
          direction: "CALL",
          strikePrice: 1.085,
          investment: 25,
          payoutPercentage: 92,
          durationSeconds: 30,
        }),
      }),
      { ...workerEnv, WATCHER_KILL_SWITCH: "true" }
    );
    assert.equal(killSwitchTradeRes.status, 201);

    const uRows = await sql.query("SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1", [testEmail]);
    canonicalId = uRows[0]?.id ? String(uRows[0].id) : null;
  } finally {
    if (insertedEnfKey) {
      await sql.query("DELETE FROM watcher_enforcements WHERE idempotency_key = $1", [insertedEnfKey]).catch(() => {});
    }
    await sql.query("DELETE FROM watcher_audit_log WHERE LOWER(user_email) = LOWER($1)", [testEmail]).catch(() => {});
    await sql.query("DELETE FROM risk_flags WHERE LOWER(user_email) = LOWER($1)", [testEmail]).catch(() => {});
    await sql.query("DELETE FROM activity_events WHERE LOWER(user_email) = LOWER($1)", [testEmail]).catch(() => {});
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
