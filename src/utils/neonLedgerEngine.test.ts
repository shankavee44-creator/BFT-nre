import test from "node:test";
import assert from "node:assert/strict";
import {
  isValidUuid,
  deterministicUuidFromSeed,
  validateSelfCapitalPurchaseInput,
  validateDepositSubmissionInput,
  normalizeWalletDepositRow,
  computeAffiliateCommission,
  normalizeAffiliateCommissionSourceType,
  buildAffiliateCommissionIdempotencyKey,
  evaluateAffiliateCommissionRule,
  LIVE_FUNDED_ACCOUNT_RULES,
} from "./neonLedgerEngine";
import {
  listUserDepositsFromNeon,
  purchaseLiveFundedFromSelfCapitalAtomic,
} from "./neonLedgerOperations";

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

test("validateSelfCapitalPurchaseInput enforces catalog pricing, Daily Withdrawal Add-On (+30%), and rejects price tampering", () => {
  const badPrice = validateSelfCapitalPurchaseInput({ price: 0, size: 5000 });
  assert.equal(badPrice.ok, false);

  const badSize = validateSelfCapitalPurchaseInput({ price: 139, size: 100 });
  assert.equal(badSize.ok, false);

  const tamperedPrice = validateSelfCapitalPurchaseInput({
    size: 5000,
    price: 0.01,
    daily_withdrawal_addon: true,
    payout_cycle: "daily",
  });
  assert.equal(tamperedPrice.ok, false);
  if (!tamperedPrice.ok) {
    assert.equal(tamperedPrice.code, "PRICE_MISMATCH");
  }

  const mismatchedCycle = validateSelfCapitalPurchaseInput({
    size: 5000,
    final_price: 180.7,
    daily_withdrawal_addon: true,
    payout_cycle: "weekly",
  });
  assert.equal(mismatchedCycle.ok, false);
  if (!mismatchedCycle.ok) {
    assert.equal(mismatchedCycle.code, "INVALID_PAYOUT_CYCLE");
  }

  const validWeekly = validateSelfCapitalPurchaseInput({
    tier: "funded-challenge",
    size: 5000,
    final_price: 139,
    daily_withdrawal_addon: false,
    payout_cycle: "weekly",
  });
  assert.equal(validWeekly.ok, true);
  if (validWeekly.ok) {
    assert.equal(validWeekly.data.price, 139);
    assert.equal(validWeekly.data.basePrice, 139);
    assert.equal(validWeekly.data.dailyAddonFee, 0);
    assert.equal(validWeekly.data.dailyWithdrawalsUnlocked, false);
    assert.equal(validWeekly.data.payoutCycle, "weekly");
  }

  const validDaily = validateSelfCapitalPurchaseInput({
    tier: "funded-challenge",
    tierName: "$5,000 Direct Live Funded",
    size: 5000,
    final_price: 180.7,
    daily_withdrawal_addon: true,
    payout_cycle: "daily",
  });
  assert.equal(validDaily.ok, true);
  if (validDaily.ok) {
    assert.equal(validDaily.data.price, 180.7);
    assert.equal(validDaily.data.basePrice, 139);
    assert.equal(validDaily.data.dailyAddonFee, 41.7);
    assert.equal(validDaily.data.size, 5000);
    assert.equal(validDaily.data.dailyWithdrawalsUnlocked, true);
    assert.equal(validDaily.data.dailyWithdrawalAddon, true);
    assert.equal(validDaily.data.payoutCycle, "daily");
  }

  const validPromoDaily = validateSelfCapitalPurchaseInput({
    size: 5000,
    promoCode: "SPOOKY40",
    daily_withdrawal_addon: true,
    payout_cycle: "daily",
  });
  assert.equal(validPromoDaily.ok, true);
  if (validPromoDaily.ok) {
    // 5000 base = 139; 40% off = 83; +30% addon = 24.90; total = 107.90
    assert.equal(validPromoDaily.data.basePrice, 83);
    assert.equal(validPromoDaily.data.dailyAddonFee, 24.9);
    assert.equal(validPromoDaily.data.price, 107.9);
    assert.equal(validPromoDaily.data.payoutCycle, "daily");
  }
});

test("purchaseLiveFundedFromSelfCapitalAtomic charges +30% Daily Withdrawal Add-On, unlocks daily_withdrawals_unlocked, and computes 10% affiliate commission on total charged", async () => {
  const insertedFunded: any[] = [];
  const insertedCommissions: any[] = [];
  const canonicalUserUuid = "550e8400-e29b-41d4-a716-446655440000";
  const selfAccountUuid = "660e8400-e29b-41d4-a716-446655440001";
  const createdFundedUuid = "770e8400-e29b-41d4-a716-446655440002";
  const sponsorProfileId = "usr_sponsor_001";
  const sponsorUuid = "880e8400-e29b-41d4-a716-446655440003";

  const mockRunTx = async (fn: (q: (sql: string, params?: any[]) => Promise<any[]>) => Promise<any>) => {
    const q = async (sql: string, params: any[] = []) => {
      if (sql.includes("FROM user_profiles")) {
        if (sql.includes("UPPER(referral_code)") || String(params[0]) === "PARTNER1") {
          return [{ id: sponsorProfileId, email: "sponsor@example.com", referral_code: "PARTNER1" }];
        }
        return [
          {
            id: "usr_buyer_001",
            email: "buyer@example.com",
            full_name: "Buyer Trader",
            self_balance: 500,
            referred_by: "PARTNER1",
          },
        ];
      }
      if (sql.includes("FROM users WHERE")) {
        if (String(params[0] || "").toLowerCase().includes("sponsor")) {
          return [{ id: sponsorUuid, email: "sponsor@example.com", legacy_user_id: sponsorProfileId }];
        }
        return [{ id: canonicalUserUuid, email: "buyer@example.com", legacy_user_id: "usr_buyer_001" }];
      }
      if (sql.includes("FROM trading_accounts") && sql.includes("account_type = 'self_capital'")) {
        return [
          {
            id: selfAccountUuid,
            user_id: canonicalUserUuid,
            account_type: "self_capital",
            status: "active",
            balance: 500,
            legacy_account_id: "LIVE-001",
          },
        ];
      }
      if (sql.includes("UPDATE trading_accounts") && sql.includes("balance = balance - $3")) {
        const deducted = Number(params[2]);
        return [{ id: selfAccountUuid, balance: Number((500 - deducted).toFixed(2)) }];
      }
      if (sql.includes("INSERT INTO trading_accounts")) {
        return [{ id: createdFundedUuid, account_type: "live_funded", balance: params[3], status: "active" }];
      }
      if (sql.includes("INSERT INTO funded_accounts")) {
        insertedFunded.push(params);
        return [
          {
            id: params[0],
            account_size: params[3],
            daily_withdrawals_unlocked: params[5],
            trading_account_uuid: params[6],
          },
        ];
      }
      if (sql.includes("INSERT INTO wallet_transactions")) {
        return [{ id: "990e8400-e29b-41d4-a716-446655440004", amount: params[3], notes: params[4] }];
      }
      if (sql.includes("INSERT INTO affiliate_commissions")) {
        insertedCommissions.push(params);
        return [{ id: "comm_1", commission_amount: params[6], base_amount: params[5] }];
      }
      return [];
    };
    return fn(q);
  };

  const res = await purchaseLiveFundedFromSelfCapitalAtomic(mockRunTx as any, {
    userProfile: { id: "usr_buyer_001", email: "buyer@example.com", self_balance: 500 },
    body: {
      size: 5000,
      final_price: 180.7,
      daily_withdrawal_addon: true,
      payout_cycle: "daily",
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.basePrice, 139);
  assert.equal(res.dailyAddonFee, 41.7);
  assert.equal(res.finalPrice, 180.7);
  assert.equal(res.deductedAmount, 180.7);
  assert.equal(res.remainingSelfBalance, 319.3);
  assert.equal(res.dailyWithdrawalAddon, true);
  assert.equal(res.payoutCycle, "daily");
  assert.equal(insertedFunded[0]?.[5], true, "funded_accounts.daily_withdrawals_unlocked must be true");
  assert.ok(insertedCommissions.length === 1, "10% affiliate commission must be credited");
  assert.equal(
    Number(res.affiliateCommission?.commissionAmount ?? res.affiliateCommission?.commission_amount ?? insertedCommissions[0]?.[6]),
    18.07
  );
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

test("normalizeAffiliateCommissionSourceType normalizes aliases for all 3 BFT commission rules", () => {
  assert.equal(normalizeAffiliateCommissionSourceType("funded_purchase"), "funded_purchase");
  assert.equal(normalizeAffiliateCommissionSourceType("purchase"), "funded_purchase");
  assert.equal(normalizeAffiliateCommissionSourceType("self_capital_turnover"), "self_capital_turnover");
  assert.equal(normalizeAffiliateCommissionSourceType("trade_activity"), "self_capital_turnover");
  assert.equal(normalizeAffiliateCommissionSourceType("funded_withdrawal"), "funded_withdrawal");
  assert.equal(normalizeAffiliateCommissionSourceType("withdrawal"), "funded_withdrawal");
  assert.equal(normalizeAffiliateCommissionSourceType("unknown_kind"), null);
});

test("evaluateAffiliateCommissionRule enforces exact 5% Self Capital Turnover rule (rejects funded/demo)", () => {
  const ok = evaluateAffiliateCommissionRule({
    sourceType: "self_capital_turnover",
    baseAmount: 250,
    accountType: "self_capital",
    sourceId: "trade_001",
    referrerUserId: "550e8400-e29b-41d4-a716-446655440000",
    referredUserId: "660e8400-e29b-41d4-a716-446655440001",
  });
  assert.equal(ok.eligible, true);
  if (ok.eligible) {
    assert.equal(ok.sourceType, "self_capital_turnover");
    assert.equal(ok.rate, 0.05);
    assert.equal(ok.ratePercent, 5);
    assert.equal(ok.commissionAmount, 12.5);
    assert.equal(
      ok.idempotencyKey,
      buildAffiliateCommissionIdempotencyKey({
        sourceType: "self_capital_turnover",
        sourceId: "trade_001",
        referrerUserId: "550e8400-e29b-41d4-a716-446655440000",
      })
    );
  }

  const fundedRejected = evaluateAffiliateCommissionRule({
    sourceType: "self_capital_turnover",
    baseAmount: 250,
    accountType: "live_funded",
    sourceId: "trade_002",
    referrerUserId: "550e8400-e29b-41d4-a716-446655440000",
    referredUserId: "660e8400-e29b-41d4-a716-446655440001",
  });
  assert.equal(fundedRejected.eligible, false);

  const demoRejected = evaluateAffiliateCommissionRule({
    sourceType: "self_capital_turnover",
    baseAmount: 250,
    accountType: "demo",
    sourceId: "trade_003",
  });
  assert.equal(demoRejected.eligible, false);
});

test("evaluateAffiliateCommissionRule enforces exact 10% Funded Purchase rule (rejects regular self-capital deposits and unpaid orders)", () => {
  const ok = evaluateAffiliateCommissionRule({
    sourceType: "funded_purchase",
    baseAmount: 139,
    accountType: "live_funded",
    status: "paid",
    sourceId: "ORD-FUNDED-1",
    referrerUserId: "ref_1",
    referredUserId: "usr_2",
  });
  assert.equal(ok.eligible, true);
  if (ok.eligible) {
    assert.equal(ok.ratePercent, 10);
    assert.equal(ok.commissionAmount, 13.9);
    assert.equal(ok.idempotencyKey, "comm:funded_purchase:ORD-FUNDED-1:ref_1");
  }

  const selfDepositRejected = evaluateAffiliateCommissionRule({
    sourceType: "funded_purchase",
    baseAmount: 300,
    accountType: "self_capital",
    status: "completed",
    sourceId: "ORD-SELF-1",
  });
  assert.equal(selfDepositRejected.eligible, false);

  const pendingOrderRejected = evaluateAffiliateCommissionRule({
    sourceType: "funded_purchase",
    baseAmount: 139,
    accountType: "live_funded",
    status: "pending",
    sourceId: "ORD-FUNDED-PENDING",
  });
  assert.equal(pendingOrderRejected.eligible, false);
});

test("evaluateAffiliateCommissionRule enforces exact 8% Funded Withdrawal rule (approved/completed funded only; rejects pending & self-capital)", () => {
  const ok = evaluateAffiliateCommissionRule({
    sourceType: "funded_withdrawal",
    baseAmount: 1000,
    accountType: "live_funded",
    status: "completed",
    sourceId: "WD-101",
    referrerUserId: "REF_ABC",
    referredUserId: "USR_XYZ",
  });
  assert.equal(ok.eligible, true);
  if (ok.eligible) {
    assert.equal(ok.ratePercent, 8);
    assert.equal(ok.commissionAmount, 80);
    assert.equal(ok.idempotencyKey, "comm:funded_withdrawal:WD-101:ref_abc");
  }

  const pendingRejected = evaluateAffiliateCommissionRule({
    sourceType: "funded_withdrawal",
    baseAmount: 1000,
    accountType: "live_funded",
    status: "pending",
    sourceId: "WD-102",
  });
  assert.equal(pendingRejected.eligible, false);

  const selfWithdrawalRejected = evaluateAffiliateCommissionRule({
    sourceType: "funded_withdrawal",
    baseAmount: 1000,
    accountType: "self_capital",
    status: "completed",
    sourceId: "WD-103",
  });
  assert.equal(selfWithdrawalRejected.eligible, false);

  const selfReferralRejected = evaluateAffiliateCommissionRule({
    sourceType: "funded_withdrawal",
    baseAmount: 1000,
    accountType: "live_funded",
    status: "completed",
    sourceId: "WD-104",
    referrerUserId: "same-user",
    referredUserId: "SAME-USER",
  });
  assert.equal(selfReferralRejected.eligible, false);
});


