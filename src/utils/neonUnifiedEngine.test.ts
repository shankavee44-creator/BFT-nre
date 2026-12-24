import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateThreeTierCommissions,
  computeDrawdownMetrics,
  computeHmacSha512Hex,
  computeTotpCode,
  evaluateLiveFundedOrderRules,
  formatCryptoNetworkLabel,
  generateBase32Secret,
  isValidNowPaymentsInvoiceData,
  normalizeNowPaymentsStatus,
  normalizeUnifiedPaymentRow,
  sortObjectKeysRecursively,
  verifyNowPaymentsHmacSha512,
  verifyTotpCode,
} from "./neonUnifiedEngine";

test("calculateThreeTierCommissions computes 10% Tier 1, 5% Tier 2, and 8% Tier 3", () => {
  const result = calculateThreeTierCommissions(200);
  assert.equal(result.length, 3);
  assert.equal(result[0].tierLevel, 1);
  assert.equal(result[0].ratePercent, 10);
  assert.equal(result[0].commissionAmount, 20);
  assert.equal(result[1].tierLevel, 2);
  assert.equal(result[1].ratePercent, 5);
  assert.equal(result[1].commissionAmount, 10);
  assert.equal(result[2].tierLevel, 3);
  assert.equal(result[2].ratePercent, 8);
  assert.equal(result[2].commissionAmount, 16);
});

test("verifyNowPaymentsHmacSha512 validates canonical sorted payload and rejects tampering", async () => {
  const secret = "test-ipn-secret-key";
  const payload = { price_amount: 100, payment_status: "finished", order_id: "ORD-1" };
  const canonical = JSON.stringify(sortObjectKeysRecursively(payload));
  const sig = await computeHmacSha512Hex(canonical, secret);

  assert.equal(await verifyNowPaymentsHmacSha512(payload, sig, secret), true);
  assert.equal(
    await verifyNowPaymentsHmacSha512({ ...payload, price_amount: 9999 }, sig, secret),
    false
  );
  assert.equal(await verifyNowPaymentsHmacSha512(payload, "deadbeef", secret), false);
});

test("normalizeNowPaymentsStatus maps gateway statuses strictly to pending/success/failed", () => {
  for (const s of ["waiting", "confirming", "confirmed", "sending", "partially_paid"]) {
    const r = normalizeNowPaymentsStatus(s);
    assert.equal(r.normalizedStatus, "pending", `expected ${s} -> pending`);
    assert.equal(r.walletTxStatus, "pending", `expected ${s} walletTxStatus -> pending`);
    assert.equal(r.isFinished, false);
    assert.equal(r.isFailed, false);
    assert.equal(r.providerStatus, s);
  }

  const finished = normalizeNowPaymentsStatus("finished");
  assert.equal(finished.normalizedStatus, "success");
  assert.equal(finished.walletTxStatus, "completed");
  assert.equal(finished.isFinished, true);
  assert.equal(finished.isFailed, false);
  assert.equal(finished.providerStatus, "finished");

  for (const s of ["failed", "expired", "refunded"]) {
    const r = normalizeNowPaymentsStatus(s);
    assert.equal(r.normalizedStatus, "failed", `expected ${s} -> failed`);
    assert.equal(r.walletTxStatus, "failed", `expected ${s} walletTxStatus -> failed`);
    assert.equal(r.isFinished, false);
    assert.equal(r.isFailed, true);
    assert.equal(r.providerStatus, s);
  }
});

test("RFC-6238 TOTP generation and verification works with Web Crypto", async () => {
  const secret = generateBase32Secret(32);
  assert.equal(secret.length, 32);
  const now = 1_760_000_000_000;
  const code = await computeTotpCode(secret, now);
  assert.match(code, /^\d{6}$/);
  assert.equal(await verifyTotpCode(code, secret, 1, now), true);
  assert.equal(await verifyTotpCode(code, secret, 1, now + 25_000), true);
  assert.equal(await verifyTotpCode("000000", secret, 0, now), code === "000000");
});

test("evaluateLiveFundedOrderRules strictly enforces >=30s, No Hedging, No Martingale, and 2% risk", () => {
  // Valid trade
  assert.equal(
    evaluateLiveFundedOrderRules({
      accountStatus: "active",
      initialBalance: 10000,
      currentBalance: 10000,
      assetSymbol: "EUR/USD",
      direction: "CALL",
      stakeAmount: 100,
      durationSeconds: 60,
      openTrades: [],
    }).allowed,
    true
  );

  // <30s blocked
  const shortRes = evaluateLiveFundedOrderRules({
    accountStatus: "active",
    initialBalance: 10000,
    currentBalance: 10000,
    assetSymbol: "EUR/USD",
    direction: "CALL",
    stakeAmount: 50,
    durationSeconds: 15,
    openTrades: [],
  });
  assert.equal(shortRes.allowed, false);
  assert.equal(shortRes.code, "FUNDED_MIN_DURATION_VIOLATION");

  // Hedging blocked
  const hedgeRes = evaluateLiveFundedOrderRules({
    accountStatus: "active",
    initialBalance: 10000,
    currentBalance: 10000,
    assetSymbol: "EUR/USD",
    direction: "PUT",
    stakeAmount: 50,
    durationSeconds: 60,
    openTrades: [{ assetSymbol: "EUR/USD", direction: "CALL", stakeAmount: 50 }],
  });
  assert.equal(hedgeRes.allowed, false);
  assert.equal(hedgeRes.code, "FUNDED_HEDGING_VIOLATION");

  // Martingale blocked (stake >= 1.5x previous loss)
  const martRes = evaluateLiveFundedOrderRules({
    accountStatus: "active",
    initialBalance: 10000,
    currentBalance: 9950,
    assetSymbol: "GBP/USD",
    direction: "CALL",
    stakeAmount: 100,
    durationSeconds: 60,
    openTrades: [],
    lastSettledTrade: { status: "lost", stakeAmount: 50 },
  });
  assert.equal(martRes.allowed, false);
  assert.equal(martRes.code, "FUNDED_MARTINGALE_VIOLATION");

  // >2% max risk blocked
  const riskRes = evaluateLiveFundedOrderRules({
    accountStatus: "active",
    initialBalance: 10000,
    currentBalance: 10000,
    assetSymbol: "EUR/USD",
    direction: "CALL",
    stakeAmount: 250,
    durationSeconds: 60,
    openTrades: [],
  });
  assert.equal(riskRes.allowed, false);
  assert.equal(riskRes.code, "FUNDED_RISK_LIMIT_VIOLATION");
});

test("computeDrawdownMetrics returns 0.0% when clean and detects daily/overall breach accurately", () => {
  const clean = computeDrawdownMetrics({
    initialBalance: 10000,
    currentBalance: 10200,
    dailyRealizedLoss: 0,
  });
  assert.equal(clean.dailyDrawdownPct, 0);
  assert.equal(clean.overallDrawdownPct, 0);
  assert.equal(clean.dailyBreached, false);
  assert.equal(clean.overallBreached, false);

  const dailyHit = computeDrawdownMetrics({
    initialBalance: 10000,
    currentBalance: 9500,
    dailyRealizedLoss: 500,
  });
  assert.equal(dailyHit.dailyDrawdownPct, 5);
  assert.equal(dailyHit.dailyBreached, true);
  assert.equal(dailyHit.overallBreached, false);

  const overallHit = computeDrawdownMetrics({
    initialBalance: 10000,
    currentBalance: 8800,
    dailyRealizedLoss: 200,
  });
  assert.equal(overallHit.overallDrawdownPct, 12);
  assert.equal(overallHit.overallBreached, true);
});

test("normalizeUnifiedPaymentRow maps wallet_transactions rows for Payment History", () => {
  const row = normalizeUnifiedPaymentRow({
    id: "tx-1",
    tx_type: "bonus",
    amount: "100.00",
    status: "completed",
    notes: "BFT100 bonus",
    created_at: "2026-12-22T01:00:00.000Z",
  });
  assert.equal(row.tx_type, "bonus");
  assert.equal(row.amount, 100);
  assert.equal(row.status, "approved");
  assert.equal(row.network, "BONUS");
});

test("normalizeUnifiedPaymentRow maps deposit statuses strictly to pending/success/failed with references", () => {
  for (const s of ["waiting", "confirming", "confirmed", "sending", "partially_paid"]) {
    const dep = normalizeUnifiedPaymentRow({
      id: `dep-${s}`,
      tx_type: "deposit",
      amount: "150.00",
      status: s,
      provider_status: s,
      provider_payment_id: "np_55501",
      order_id: "ORD-DEP-55501",
      pay_currency: "usdttrc20",
      pay_amount: "150.12",
      created_at: "2026-12-22T02:00:00.000Z",
    });
    assert.equal(dep.status, "pending", `expected ${s} -> pending`);
    assert.equal(dep.provider_status, s);
    assert.equal(dep.provider_payment_id, "np_55501");
    assert.equal(dep.order_id, "ORD-DEP-55501");
  }

  const okDep = normalizeUnifiedPaymentRow({
    id: "dep-ok",
    tx_type: "deposit",
    amount: "200.00",
    status: "finished",
    provider_status: "finished",
    provider_payment_id: "np_55502",
    order_id: "ORD-DEP-55502",
    created_at: "2026-12-22T03:00:00.000Z",
  });
  assert.equal(okDep.status, "success");
  assert.equal(okDep.provider_status, "finished");

  for (const s of ["failed", "expired", "refunded"]) {
    const badDep = normalizeUnifiedPaymentRow({
      id: `dep-${s}`,
      tx_type: "deposit",
      amount: "50.00",
      status: s,
      provider_status: s,
      created_at: "2026-12-22T04:00:00.000Z",
    });
    assert.equal(badDep.status, "failed", `expected ${s} -> failed`);
    assert.equal(badDep.provider_status, s);
  }
});

test("formatCryptoNetworkLabel fixes USDTTRC20 typos into clean readable labels", () => {
  assert.equal(formatCryptoNetworkLabel("USDTTRC20"), "USDT (TRC-20)");
  assert.equal(formatCryptoNetworkLabel("usdttrc20"), "USDT (TRC-20)");
  assert.equal(formatCryptoNetworkLabel("USDT TRC-20"), "USDT (TRC-20)");
  assert.equal(formatCryptoNetworkLabel("usdtbsc"), "USDT (BEP-20)");
  assert.equal(formatCryptoNetworkLabel("usdtmatic"), "USDT (Polygon)");
  assert.equal(formatCryptoNetworkLabel("usdterc20"), "USDT (ERC-20)");
  assert.equal(formatCryptoNetworkLabel("btc"), "Bitcoin (BTC)");
  assert.equal(formatCryptoNetworkLabel("trx"), "TRON (TRX)");
  assert.equal(formatCryptoNetworkLabel("BONUS"), "BONUS");
});

test("isValidNowPaymentsInvoiceData rejects PENDING- IDs, missing pay_address, and non-live invoices", () => {
  assert.equal(
    isValidNowPaymentsInvoiceData({
      order_id: "BFT-NP-123",
      payment_id: "PENDING-BFT-NP-123",
      pay_address: "TValidTronAddress123456",
      is_live_invoice: true,
    }),
    false
  );
  assert.equal(
    isValidNowPaymentsInvoiceData({
      order_id: "BFT-NP-123",
      payment_id: "590112233",
      pay_address: "",
      is_live_invoice: true,
    }),
    false
  );
  assert.equal(
    isValidNowPaymentsInvoiceData({
      order_id: "BFT-NP-123",
      payment_id: "590112233",
      pay_address: "TValidTronAddress123456",
      is_live_invoice: false,
    }),
    false
  );
  assert.equal(
    isValidNowPaymentsInvoiceData({
      order_id: "BFT-NP-123",
      payment_id: "590112233",
      pay_address: "TValidTronAddress123456",
      is_live_invoice: true,
    }),
    true
  );
});
