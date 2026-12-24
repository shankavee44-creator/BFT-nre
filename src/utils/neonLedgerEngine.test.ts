import test from "node:test";
import assert from "node:assert/strict";
import {
  isValidUuid,
  deterministicUuidFromSeed,
  validateSelfCapitalPurchaseInput,
  validateDepositSubmissionInput,
  normalizeWalletDepositRow,
  computeAffiliateCommission,
  LIVE_FUNDED_ACCOUNT_RULES,
} from "./neonLedgerEngine";
import { listUserDepositsFromNeon } from "./neonLedgerOperations";

test("deterministicUuidFromSeed produces valid stable UUIDs for legacy text IDs and preserves UUIDs", () => {
  const existingUuid = "550e8400-e29b-41d4-a716-446655440000";
  assert.equal(deterministicUuidFromSeed(existingUuid), existingUuid);

  const legacyId = "usr_7b14546433e32b50";
  const mapped1 = deterministicUuidFromSeed(legacyId);
  const mapped2 = deterministicUuidFromSeed(legacyId);
  assert.equal(isValidUuid(mapped1), true);
  assert.equal(mapped1, mapped2);
  assert.notEqual(mapped1, deterministicUuidFromSeed("usr_different_user"));
});

test("validateSelfCapitalPurchaseInput rejects invalid prices/sizes and normalizes valid funded orders", () => {
  const badPrice = validateSelfCapitalPurchaseInput({ price: 0, size: 5000 });
  assert.equal(badPrice.ok, false);

  const badSize = validateSelfCapitalPurchaseInput({ price: 83.4, size: 100 });
  assert.equal(badSize.ok, false);

  const valid = validateSelfCapitalPurchaseInput({
    tier: "funded-challenge",
    tierName: "$5,000 Direct Live Funded",
    size: 5000,
    price: 83.4,
    dailyWithdrawalsUnlocked: true,
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.data.price, 83.4);
    assert.equal(valid.data.size, 5000);
    assert.equal(valid.data.dailyWithdrawalsUnlocked, true);
  }
});

test("LIVE_FUNDED_ACCOUNT_RULES enforces 30s min duration, no martingale, and no hedging", () => {
  assert.equal(LIVE_FUNDED_ACCOUNT_RULES.accountType, "live_funded");
  assert.equal(LIVE_FUNDED_ACCOUNT_RULES.status, "active");
  assert.equal(LIVE_FUNDED_ACCOUNT_RULES.minTradeSeconds, 30);
  assert.equal(LIVE_FUNDED_ACCOUNT_RULES.allowMartingale, false);
  assert.equal(LIVE_FUNDED_ACCOUNT_RULES.allowHedging, false);
});

test("computeAffiliateCommission calculates 10% funded purchase, 5% turnover, and 8% funded withdrawal", () => {
  const fp = computeAffiliateCommission("funded_purchase", 139);
  assert.ok(fp);
  assert.equal(fp.ratePercent, 10);
  assert.equal(fp.commissionAmount, 13.9);

  const st = computeAffiliateCommission("self_capital_turnover", 200);
  assert.ok(st);
  assert.equal(st.ratePercent, 5);
  assert.equal(st.commissionAmount, 10);

  const fw = computeAffiliateCommission("funded_withdrawal", 500);
  assert.ok(fw);
  assert.equal(fw.ratePercent, 8);
  assert.equal(fw.commissionAmount, 40);

  assert.equal(computeAffiliateCommission("funded_purchase", 0), null);
});

test("validateDepositSubmissionInput defaults untrusted submit calls to pending and sanitizes fields", () => {
  const res = validateDepositSubmissionInput(
    {
      amount: 250.5,
      network: "USDT (TRC-20)",
      txHash: "TX_HASH_123456",
      status: "completed", // untrusted on submit
    },
    { allowCompleted: false }
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.amount, 250.5);
    assert.equal(res.data.status, "pending");
    assert.equal(res.data.accountType, "self_capital");
    assert.equal(res.data.txHash, "TX_HASH_123456");
  }

  const confirmed = validateDepositSubmissionInput(
    { amount: 100, status: "completed", network: "TRC-20" },
    { allowCompleted: true, minAmount: 10 }
  );
  assert.equal(confirmed.ok, true);
  if (confirmed.ok) {
    assert.equal(confirmed.data.status, "completed");
  }
});

test("normalizeWalletDepositRow maps wallet_transactions rows for both user history and admin panel", () => {
  const row = {
    id: "11111111-2222-4333-8444-555555555555",
    user_id: "550e8400-e29b-41d4-a716-446655440000",
    legacy_user_id: "usr_abc123",
    user_email: "trader@example.com",
    user_name: "Alex Mercer",
    account_id: "22222222-3333-4444-8555-666666666666",
    account_type: "self_capital",
    tx_type: "deposit",
    network: "USDT (TRC-20)",
    tx_hash: "0xabc123",
    amount: "250.00",
    status: "completed",
    notes: "Self-Capital Deposit",
    created_at: "2026-12-21T10:00:00.000Z",
  };

  const adminView = normalizeWalletDepositRow(row, { forAdmin: true });
  assert.equal(adminView.status, "approved");
  assert.equal(adminView.amount, 250);
  assert.equal(adminView.user_email, "trader@example.com");
  assert.equal(adminView.user_name, "Alex Mercer");
  assert.equal(adminView.account_type, "self_capital");

  const userView = normalizeWalletDepositRow(row, { forAdmin: false });
  assert.equal(userView.status, "success");
  assert.equal(userView.network, "USDT (TRC-20)");
  assert.equal(userView.tx_hash, "0xabc123");
});

test("listUserDepositsFromNeon includes unjoined nowpayments_invoices, deduplicates, and sorts DESC", async () => {
  const mockQuery = async (sql: string) => {
    if (sql.includes("FROM wallet_transactions wt")) {
      return [
        {
          id: "wt-older",
          user_id: "550e8400-e29b-41d4-a716-446655440000",
          legacy_user_id: "usr_abc123",
          tx_type: "deposit",
          provider: "NOWPayments",
          network: "USDTTRC20",
          tx_hash: "NOWPAYMENTS:np_100",
          provider_payment_id: "np_100",
          order_id: "ORD-100",
          amount: "100.00",
          status: "waiting",
          created_at: "2026-12-23T10:00:00.000Z",
        },
      ];
    }
    if (sql.includes("FROM nowpayments_invoices npi")) {
      return [
        {
          id: "inv-new-unjoined",
          wallet_tx_id: null,
          user_id: "550e8400-e29b-41d4-a716-446655440000",
          legacy_user_id: "usr_abc123",
          provider: "NOWPAYMENTS",
          account_type: "live_funded",
          order_id: "ORD-200",
          payment_id: "np_200",
          provider_payment_id: "np_200",
          price_amount: "250.00",
          price_currency: "USD",
          pay_currency: "usdttrc20",
          pay_amount: "250.15",
          payment_status: "confirming",
          provider_status: "confirming",
          status: "pending",
          created_at: "2026-12-23T12:00:00.000Z",
        },
        {
          // Duplicate of wt-older (matched by order_id / provider_payment_id)
          id: "inv-dup-100",
          wallet_tx_id: "wt-older",
          user_id: "550e8400-e29b-41d4-a716-446655440000",
          legacy_user_id: "usr_abc123",
          provider: "nowpayments",
          account_type: "self_capital",
          order_id: "ORD-100",
          payment_id: "np_100",
          provider_payment_id: "np_100",
          price_amount: "100.00",
          price_currency: "USD",
          pay_currency: "usdttrc20",
          pay_amount: "100.00",
          payment_status: "finished",
          provider_status: "finished",
          status: "success",
          created_at: "2026-12-23T10:00:00.000Z",
        },
      ];
    }
    return [];
  };

  const rows = await listUserDepositsFromNeon(
    mockQuery as any,
    { id: "usr_abc123", email: "trader@example.com" },
    { provider: "nowpayments" }
  );

  assert.equal(rows.length, 2);
  assert.equal(rows[0].order_id, "ORD-200");
  assert.equal(rows[0].provider, "nowpayments");
  assert.equal(rows[0].account_type, "live_funded");
  assert.equal(rows[0].status, "pending");
  assert.equal(rows[0].provider_status, "confirming");

  assert.equal(rows[1].order_id, "ORD-100");
  assert.equal(rows[1].provider, "nowpayments");
  assert.equal(rows[1].network, "USDT (TRC-20)");
  assert.equal(rows[1].status, "success");
  assert.equal(rows[1].provider_status, "finished");
});

test("validateDepositSubmissionInput normalizes USDTTRC20 to USDT (TRC-20) and rejects PENDING- references", () => {
  const rejected = validateDepositSubmissionInput({
    amount: 100,
    provider: "nowpayments",
    network: "USDTTRC20",
    orderId: "BFT-NP-123",
    providerPaymentId: "PENDING-BFT-NP-123",
    txHash: "NOWPAYMENTS:PENDING-BFT-NP-123",
  });
  assert.equal(rejected.ok, false);
  if (!rejected.ok) {
    assert.equal(rejected.code, "INVALID_NOWPAYMENTS_DEPOSIT");
  }

  const missingAddr = validateDepositSubmissionInput({
    amount: 100,
    provider: "nowpayments",
    network: "usdttrc20",
    orderId: "BFT-NP-123",
    providerPaymentId: "590123456",
    walletAddress: "",
  });
  assert.equal(missingAddr.ok, false);

  const accepted = validateDepositSubmissionInput({
    amount: 100,
    provider: "nowpayments",
    network: "USDTTRC20",
    orderId: "BFT-NP-123",
    providerPaymentId: "590123456",
    walletAddress: "TValidWalletAddress1234567890",
    txHash: "NOWPAYMENTS:590123456",
  });
  assert.equal(accepted.ok, true);
  if (accepted.ok) {
    assert.equal(accepted.data.network, "USDT (TRC-20)");
    assert.equal(accepted.data.status, "pending");
  }
});

test("listUserDepositsFromNeon excludes trade_pnl/commission/withdrawal rows and avoids cross-user email LEFT JOIN leak", async () => {
  const executedSql: string[] = [];
  const mockQuery = async (sql: string) => {
    executedSql.push(sql);
    if (sql.includes("FROM wallet_transactions wt")) {
      return [
        {
          id: "wt-dep-1",
          user_id: "550e8400-e29b-41d4-a716-446655440000",
          legacy_user_id: "usr_strict",
          tx_type: "deposit",
          provider: "nowpayments",
          provider_payment_id: "NP-555",
          order_id: "ORD-555",
          amount: "300.00",
          status: "pending",
          created_at: "2026-12-24T10:00:00.000Z",
        },
        {
          id: "wt-pnl-leak",
          user_id: "550e8400-e29b-41d4-a716-446655440000",
          legacy_user_id: "usr_strict",
          tx_type: "trade_pnl",
          amount: "92.00",
          notes: "WON EUR/USD",
          status: "completed",
          created_at: "2026-12-24T10:05:00.000Z",
        },
        {
          id: "wt-comm-leak",
          user_id: "550e8400-e29b-41d4-a716-446655440000",
          legacy_user_id: "usr_strict",
          tx_type: "affiliate_commission",
          amount: "15.00",
          notes: "Tier 1 (10%) referral",
          status: "completed",
          created_at: "2026-12-24T10:06:00.000Z",
        },
      ];
    }
    if (sql.includes("FROM public.deposits d")) {
      return [
        {
          id: "dep-legacy-1",
          user_id: "usr_strict",
          provider: "nowpayments",
          provider_payment_id: "NP-777",
          order_id: "ORD-777",
          amount: "179.00",
          account_type: "live_funded",
          status: "finished",
          created_at: "2026-12-24T09:00:00.000Z",
        },
        {
          id: "dep-wd-leak",
          user_id: "usr_strict",
          type: "withdrawal",
          amount: "250.00",
          status: "pending",
          created_at: "2026-12-24T09:30:00.000Z",
        },
      ];
    }
    return [];
  };

  const rows = await listUserDepositsFromNeon(mockQuery as any, {
    id: "usr_strict",
    email: "strict@example.com",
  });

  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((r) => r.order_id),
    ["ORD-555", "ORD-777"]
  );
  assert.ok(
    executedSql.some((s) => s.includes("FROM public.deposits d")),
    "expected explicit public.deposits query"
  );
  for (const s of executedSql) {
    assert.ok(
      !s.includes("ON (up.id = wt.legacy_user_id OR ($2 <> '' AND LOWER(up.email) = LOWER($2)))") &&
        !s.includes("ON (up.id = npi.legacy_user_id OR ($2 <> '' AND LOWER(up.email) = LOWER($2)))"),
      "user_profiles LEFT JOIN must never match $2 directly across unrelated users"
    );
  }
});

