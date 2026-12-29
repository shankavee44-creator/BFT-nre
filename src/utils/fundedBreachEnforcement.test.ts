import test from "node:test";
import assert from "node:assert/strict";
import { openTradeAtomic, settleTradeAtomic } from "./neonUnifiedOperations";
import { LedgerBusinessError } from "./neonLedgerOperations";
import { formatBreachReasonDetails } from "./breachedAccountDisplay";
import {
  evaluateActivityRiskRules,
  resolveEnforcementPolicy,
} from "./activityWatcher";

interface MockFundedState {
  status: string;
  balance: number;
  initialBalance: number;
  breachCode: string | null;
  breachReason: string | null;
  breachedAt: string | null;
  fundedStatus: string;
  fundedBreachCode: string | null;
  fundedBreachReason: string | null;
  fundedBreachedAt: string | null;
  txCommitted: boolean;
  txRolledBack: boolean;
  insertedTrade: boolean;
  balanceDeducted: boolean;
}

function createOpenTradeMock(opts: {
  balance?: number;
  initialBalance?: number;
  openTrades?: Array<{ asset_symbol: string; direction: string; stake_amount: number }>;
  lastSettled?: Array<{ status: string; stake_amount: number }>;
  lastSettledSameAsset?: Array<{ status: string; stake_amount: number }>;
}) {
  const state: MockFundedState = {
    status: "active",
    balance: opts.balance ?? 10000,
    initialBalance: opts.initialBalance ?? 10000,
    breachCode: null,
    breachReason: null,
    breachedAt: null,
    fundedStatus: "active",
    fundedBreachCode: null,
    fundedBreachReason: null,
    fundedBreachedAt: null,
    txCommitted: false,
    txRolledBack: false,
    insertedTrade: false,
    balanceDeducted: false,
  };

  const runTx = async <T>(
    fn: (q: (sql: string, params?: any[]) => Promise<any[]>) => Promise<T>
  ): Promise<T> => {
    try {
      const result = await fn(async (sql: string, params: any[] = []) => {
        if (sql.includes("FROM users WHERE")) {
          return [{ id: "11111111-1111-1111-1111-111111111111", email: "funded@example.com" }];
        }
        if (sql.includes("FROM trades t")) {
          return [];
        }
        if (sql.includes("FROM trading_accounts WHERE")) {
          return [
            {
              id: "22222222-2222-2222-2222-222222222222",
              legacy_account_id: "BFT-FUNDED-TEST",
              user_id: "11111111-1111-1111-1111-111111111111",
              account_type: "live_funded",
              status: state.status,
              balance: state.balance,
              initial_balance: state.initialBalance,
              breach_reason: state.breachReason,
              breached_at: state.breachedAt,
            },
          ];
        }
        if (sql.includes("FROM funded_accounts WHERE")) {
          return [
            {
              id: "BFT-FUNDED-TEST",
              status: state.fundedStatus,
              breach_reason: state.fundedBreachReason,
              breached_at: state.fundedBreachedAt,
            },
          ];
        }
        if (sql.includes("SELECT asset_symbol, direction, stake_amount")) {
          return opts.openTrades ?? [];
        }
        if (sql.includes("UPPER(asset_symbol) = UPPER($2)")) {
          return opts.lastSettledSameAsset ?? [];
        }
        if (sql.includes("SELECT status, COALESCE(locked_stake, stake_amount)")) {
          return opts.lastSettled ?? [];
        }
        if (sql.includes("UPDATE trading_accounts") && sql.includes("status = 'breached'")) {
          state.status = "breached";
          state.breachReason = String(params[0] || "");
          state.breachCode = String(params[1] || "");
          state.breachedAt = new Date().toISOString();
          return [];
        }
        if (sql.includes("UPDATE funded_accounts") && sql.includes("status = 'breached'")) {
          state.fundedStatus = "breached";
          state.fundedBreachReason = String(params[0] || "");
          state.fundedBreachCode = String(params[1] || "");
          state.fundedBreachedAt = new Date().toISOString();
          return [];
        }
        if (sql.includes("UPDATE trading_accounts") && sql.includes("balance =")) {
          state.balanceDeducted = true;
          return [];
        }
        if (sql.includes("INSERT INTO trades")) {
          state.insertedTrade = true;
          return [];
        }
        return [];
      });
      state.txCommitted = true;
      return result;
    } catch (err) {
      state.txRolledBack = true;
      throw err;
    }
  };

  return { state, runTx };
}

test("openTradeAtomic commits breach atomically before throwing 403 for all funded violations", async () => {
  const cases = [
    {
      name: "duration < 30s",
      expectedCode: "FUNDED_MIN_DURATION_VIOLATION",
      mock: {},
      input: { asset: "EUR/USD", direction: "CALL" as const, investment: 50, durationSeconds: 15 },
    },
    {
      name: "max stake > 2% of current_capital",
      expectedCode: "FUNDED_RISK_LIMIT_VIOLATION",
      mock: { balance: 9000, initialBalance: 10000 },
      // 2% of $9,000 = $180, so $190 violates even though < 2% of initial $10,000
      input: { asset: "EUR/USD", direction: "CALL" as const, investment: 190, durationSeconds: 60 },
    },
    {
      name: "single trade per asset",
      expectedCode: "FUNDED_SAME_ASSET_LIMIT",
      mock: {
        openTrades: [{ asset_symbol: "EUR/USD", direction: "CALL", stake_amount: 50 }],
      },
      input: { asset: "EUR/USD", direction: "CALL" as const, investment: 50, durationSeconds: 60 },
    },
    {
      name: "hedging opposite direction same asset",
      expectedCode: "FUNDED_HEDGING_VIOLATION",
      mock: {
        openTrades: [{ asset_symbol: "EUR/USD", direction: "CALL", stake_amount: 50 }],
      },
      input: { asset: "EUR/USD", direction: "PUT" as const, investment: 50, durationSeconds: 60 },
    },
    {
      name: "martingale post-loss escalation on same asset (default 1.5x)",
      expectedCode: "FUNDED_MARTINGALE_VIOLATION",
      mock: {
        lastSettled: [{ status: "won", stake_amount: 200 }],
        lastSettledSameAsset: [{ status: "lost", stake_amount: 50 }],
      },
      input: { asset: "GBP/USD", direction: "CALL" as const, investment: 80, durationSeconds: 60 },
    },
    {
      name: "martingale custom server threshold (1.25x)",
      expectedCode: "FUNDED_MARTINGALE_VIOLATION",
      mock: {
        lastSettledSameAsset: [{ status: "lost", stake_amount: 40 }],
      },
      input: {
        asset: "USD/JPY",
        direction: "PUT" as const,
        investment: 52,
        durationSeconds: 60,
        martingaleMultiplierThreshold: 1.25,
      },
    },
  ];

  for (const c of cases) {
    const { state, runTx } = createOpenTradeMock(c.mock);
    await assert.rejects(
      () =>
        openTradeAtomic(runTx as any, {
          userProfile: { id: "usr-funded-1", email: "funded@example.com" },
          accountId: "BFT-FUNDED-TEST",
          accountTier: "live_funded",
          asset: c.input.asset,
          direction: c.input.direction,
          strikePrice: 1.1,
          investment: c.input.investment,
          payoutPercentage: 92,
          durationSeconds: c.input.durationSeconds,
          martingaleMultiplierThreshold: c.input.martingaleMultiplierThreshold,
        }),
      (err: any) => {
        assert.ok(err instanceof LedgerBusinessError, `${c.name}: expected LedgerBusinessError`);
        assert.equal(err.status, 403, `${c.name}: expected HTTP 403`);
        assert.equal(err.code, c.expectedCode, `${c.name}: wrong breach code`);
        assert.equal(err.details?.breached, true, `${c.name}: expected details.breached=true`);
        assert.equal(err.details?.breachCode, c.expectedCode);
        return true;
      }
    );

    assert.equal(state.txCommitted, true, `${c.name}: DB transaction MUST commit breach`);
    assert.equal(state.txRolledBack, false, `${c.name}: DB transaction MUST NOT roll back`);
    assert.equal(state.status, "breached", `${c.name}: trading_accounts.status must be breached`);
    assert.equal(state.fundedStatus, "breached", `${c.name}: funded_accounts.status must be breached`);
    assert.equal(state.breachCode, c.expectedCode);
    assert.equal(state.fundedBreachCode, c.expectedCode);
    assert.ok(state.breachedAt, `${c.name}: breached_at must be set`);
    assert.ok(state.fundedBreachedAt, `${c.name}: funded_accounts.breached_at must be set`);
    assert.match(
      String(state.breachReason),
      /[\u0D80-\u0DFF]/,
      `${c.name}: breach reason should include Sinhala explanation`
    );
    assert.equal(state.balanceDeducted, false, `${c.name}: balance must NOT be deducted`);
    assert.equal(state.insertedTrade, false, `${c.name}: violating trade must NOT be inserted`);
  }
});

test("settleTradeAtomic commits MAX_LOSS_LIMIT_12 breach when funded balance crosses 12% drawdown", async () => {
  const pastExpiryIso = new Date(Date.now() - 10_000).toISOString();
  let taBreachCode: string | null = null;
  let taBreachReason: string | null = null;
  let faBreachCode: string | null = null;
  let faBreached = false;

  const mockRunTx = async <T>(
    fn: (q: (sql: string, params?: any[]) => Promise<any[]>) => Promise<T>
  ): Promise<T> => {
    return fn(async (sql: string, params: any[] = []) => {
      if (sql.includes("FROM users WHERE")) {
        return [{ id: "11111111-1111-1111-1111-111111111111", email: "funded@example.com" }];
      }
      if (sql.includes("FROM trades WHERE") && sql.includes("FOR UPDATE")) {
        return [
          {
            id: "33333333-3333-3333-3333-333333333333",
            legacy_trade_id: "TRD-DD-12",
            account_id: "22222222-2222-2222-2222-222222222222",
            user_id: "11111111-1111-1111-1111-111111111111",
            account_type: "live_funded",
            legacy_account_id: "BFT-FUNDED-DD",
            account_status: "active",
            account_balance: 8790,
            account_initial_balance: 10000,
            asset_symbol: "EUR/USD",
            direction: "CALL",
            entry_price: 1.1,
            stake_amount: 100,
            locked_stake: 100,
            payout_rate: 0.9,
            duration_seconds: 60,
            status: "open",
            opened_at: new Date(Date.now() - 70_000).toISOString(),
            expires_at: pastExpiryIso,
            settlement_idempotency_key: null,
          },
        ];
      }
      if (sql.includes("FROM trading_accounts WHERE")) {
        return [
          {
            id: "22222222-2222-2222-2222-222222222222",
            legacy_account_id: "BFT-FUNDED-DD",
            user_id: "11111111-1111-1111-1111-111111111111",
            account_type: "live_funded",
            balance: 8790,
            initial_balance: 10000,
            status: "active",
          },
        ];
      }
      if (sql.includes("UPDATE trades")) {
        return [
          {
            id: "33333333-3333-3333-3333-333333333333",
            legacy_trade_id: "TRD-DD-12",
            account_id: "22222222-2222-2222-2222-222222222222",
            asset_symbol: "EUR/USD",
            direction: "CALL",
            entry_price: 1.1,
            exit_price: 1.09,
            stake_amount: 100,
            payout_rate: 0.9,
            status: "lost",
            profit_loss: -100,
            duration_seconds: 60,
            opened_at: new Date(Date.now() - 70_000).toISOString(),
            closed_at: new Date().toISOString(),
          },
        ];
      }
      if (sql.includes("UPDATE trading_accounts") && sql.includes("status = 'breached'")) {
        taBreachReason = String(params[0] || "");
        taBreachCode = String(params[1] || "");
        return [];
      }
      if (sql.includes("UPDATE trading_accounts")) {
        return [
          {
            id: "22222222-2222-2222-2222-222222222222",
            legacy_account_id: "BFT-FUNDED-DD",
            account_type: "live_funded",
            balance: 8790,
            initial_balance: 10000,
            status: "active",
          },
        ];
      }
      if (sql.includes("SELECT COALESCE(SUM")) {
        return [{ loss_today: 100 }];
      }
      if (sql.includes("UPDATE funded_accounts") && sql.includes("status = 'breached'")) {
        faBreached = true;
        faBreachCode = String(params[1] || "");
        return [];
      }
      return [];
    });
  };

  const result = await settleTradeAtomic(mockRunTx as any, {
    userProfile: { id: "usr-dd-1", email: "funded@example.com" },
    tradeId: "TRD-DD-12",
    closePrice: 1.09,
    statusOverride: "lost",
    applyHouseEdge: false,
    enforceExpiry: true,
    useSharedFeedAnchor: false,
    idempotencyKey: "settle:TRD-DD-12",
  });

  assert.equal(result.breached, true);
  assert.equal(result.breachCode, "MAX_LOSS_LIMIT_12");
  assert.equal(taBreachCode, "MAX_LOSS_LIMIT_12");
  assert.equal(faBreachCode, "MAX_LOSS_LIMIT_12");
  assert.equal(faBreached, true);
  assert.match(String(taBreachReason), /Overall drawdown limit breached/i);
  assert.match(String(taBreachReason), /[\u0D80-\u0DFF]/);
});

test("evaluateActivityRiskRules detects AML layering, split-payout structuring, and velocity while respecting FLAG_ONLY and killSwitch", () => {
  const layeringFlags = evaluateActivityRiskRules({
    userId: "u-aml-1",
    userEmail: "aml@example.com",
    failedAuthCount15m: 0,
    deviceChangeCount60m: 1,
    withdrawalCount30m: 2,
    withdrawalCount24h: 3,
    depositCount30m: 2,
    depositCount60m: 3,
    tradeCount15m: 0,
    splitPayoutCount24h: 2,
    splitPayoutTotal24h: 5200,
    clientErrorCount15m: 0,
    stuckTradesCount: 0,
  });
  const layeringCodes = new Set(layeringFlags.map((f) => f.ruleCode));
  assert.ok(layeringCodes.has("aml_deposit_withdrawal_layering"));
  assert.ok(layeringCodes.has("aml_split_payout_structuring"));

  const velocityFlags = evaluateActivityRiskRules({
    userId: "u-aml-2",
    userEmail: "vel@example.com",
    failedAuthCount15m: 0,
    deviceChangeCount60m: 1,
    withdrawalCount30m: 0,
    withdrawalCount24h: 0,
    depositCount30m: 0,
    depositCount60m: 0,
    tradeCount15m: 45,
    clientErrorCount15m: 0,
    stuckTradesCount: 0,
  });
  assert.ok(velocityFlags.some((f) => f.ruleCode === "aml_velocity_anomaly"));

  const flagOnly = resolveEnforcementPolicy({
    ruleCode: "aml_split_payout_structuring",
    severity: "high",
    mode: "FLAG_ONLY",
    killSwitch: false,
  });
  assert.equal(flagOnly.shouldAutoBlock, false);
  assert.equal(flagOnly.shouldAudit, true);

  const killed = resolveEnforcementPolicy({
    ruleCode: "aml_split_payout_structuring",
    severity: "high",
    mode: "AUTO_BLOCK",
    killSwitch: true,
  });
  assert.equal(killed.shouldAutoBlock, false);
  assert.equal(killed.suppressionReason, "kill_switch_enabled");

  const autoBlocked = resolveEnforcementPolicy({
    ruleCode: "aml_split_payout_structuring",
    severity: "high",
    mode: "AUTO_BLOCK",
    killSwitch: false,
  });
  assert.equal(autoBlocked.shouldAutoBlock, true);
  assert.equal(autoBlocked.scope, "payout");
});

test("formatBreachReasonDetails maps all canonical breach codes and preserves bilingual EN/SI explanations", () => {
  const codes = [
    "FUNDED_RISK_LIMIT_VIOLATION",
    "FUNDED_MIN_DURATION_VIOLATION",
    "FUNDED_MARTINGALE_VIOLATION",
    "FUNDED_HEDGING_VIOLATION",
    "FUNDED_SAME_ASSET_LIMIT",
    "DAILY_DRAWDOWN_LIMIT",
    "MAX_LOSS_LIMIT_12",
  ];
  for (const code of codes) {
    const info = formatBreachReasonDetails({
      status: "breached",
      breach_code: code,
      breach_reason: "",
    });
    assert.ok(info.violationTitle.length > 0, `${code}: missing violationTitle`);
    assert.ok(info.violationExplanation.length > 0, `${code}: missing violationExplanation`);
  }

  const bilingual = formatBreachReasonDetails({
    status: "breached",
    breach_code: "FUNDED_RISK_LIMIT_VIOLATION",
    breach_reason:
      "Max Open Position Limit Exceeded: $250 exceeds 2% limit. | ඔබගේ 2% උපරිම අවදානම් සීමාව ඉක්මවා ඇත.",
  });
  assert.match(bilingual.violationExplanation, /Max Open Position Limit Exceeded/);
  assert.match(bilingual.violationExplanation, /[\u0D80-\u0DFF]/);
});
