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
  assert.equal(userView.status, "completed");
  assert.equal(userView.network, "USDT (TRC-20)");
  assert.equal(userView.tx_hash, "0xabc123");
});
