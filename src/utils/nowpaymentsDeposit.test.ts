import test from "node:test";
import assert from "node:assert/strict";
import {
  NOWPAYMENTS_PRODUCTION_API_BASE_URL,
  NOWPAYMENTS_SANDBOX_API_BASE_URL,
  classifyNowPaymentsError,
  clearNowPaymentsCurrencyCache,
  createNowPaymentsInvoiceAtomic,
  listUserPurchasesFromNeon,
  normalizeNowPaymentsApiKey,
  normalizeNowPaymentsPayCurrency,
  processNowPaymentsWebhookOrStatusAtomic,
  resolveNowPaymentsApiBaseUrl,
  resolveNowPaymentsCurrencyAllowlist,
  resolveNowPaymentsIpnCallbackUrl,
  resolveNowPaymentsRuntimeConfig,
  sanitizeNowPaymentsLogText,
  settleTradeAtomic,
  validateNowPaymentsCurrencyActive,
} from "./neonUnifiedOperations";
import { normalizeNowPaymentsStatus } from "./neonUnifiedEngine";
import { LedgerBusinessError } from "./neonLedgerOperations";

function createMockRunTx(queries: Array<{ sql: string; params?: any[] }>) {
  return async <T>(fn: (q: (text: string, params?: any[]) => Promise<any[]>) => Promise<T>): Promise<T> => {
    const mockQ = async (text: string, params?: any[]) => {
      queries.push({ sql: text.trim(), params });
      if (text.includes("FROM users") && text.includes("SELECT")) {
        return [{ id: "550e8400-e29b-41d4-a716-446655440000", email: "trader@example.com" }];
      }
      if (text.includes("INSERT INTO users")) {
        return [{ id: "550e8400-e29b-41d4-a716-446655440000", email: "trader@example.com" }];
      }
      if (text.includes("FROM trading_accounts")) {
        return [
          {
            id: "22222222-3333-4444-8555-666666666666",
            user_id: "550e8400-e29b-41d4-a716-446655440000",
            account_type: "self_capital",
            balance: "0.00",
            status: "active",
            legacy_account_id: "PERS-1",
          },
        ];
      }
      if (text.includes("INSERT INTO wallet_transactions")) {
        return [{ id: "33333333-3333-4444-8555-666666666666", status: "pending" }];
      }
      if (text.includes("INSERT INTO nowpayments_invoices")) {
        return [{ id: "44444444-3333-4444-8555-666666666666", created_at: "2026-12-23T12:00:00.000Z" }];
      }
      return [];
    };
    return fn(mockQ);
  };
}

test("createNowPaymentsInvoiceAtomic throws 503 MISSING_NOWPAYMENTS_KEY when apiKey is missing", async () => {
  const queries: Array<{ sql: string; params?: any[] }> = [];
  await assert.rejects(
    () =>
      createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
        userProfile: { id: "usr_1", email: "trader@example.com" },
        amountUsd: 100,
        payCurrency: "usdttrc20",
        apiKey: "",
      }),
    (err: any) =>
      err instanceof LedgerBusinessError &&
      err.status === 503 &&
      err.code === "MISSING_NOWPAYMENTS_KEY"
  );
  assert.equal(queries.length, 0);
});

test("createNowPaymentsInvoiceAtomic fails cleanly with 422 and writes zero PENDING- rows if NOWPayments omits pay_address", async () => {
  clearNowPaymentsCurrencyCache();
  const queries: Array<{ sql: string; params?: any[] }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any) => {
    if (String(url).includes("/merchant/coins")) {
      return new Response(JSON.stringify({ selectedCurrencies: ["usdttrc20", "usdtmatic"] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({ payment_id: "999888777", pay_address: "", payment_status: "waiting" }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as any;

  try {
    await assert.rejects(
      () =>
        createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
          userProfile: { id: "usr_1", email: "trader@example.com" },
          amountUsd: 100,
          payCurrency: "usdttrc20",
          apiKey: "live-np-test-key",
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 422 &&
        err.code === "NOWPAYMENTS_PROVIDER_ERROR" &&
        err.details?.currencySource === "merchant_coins"
    );
    assert.equal(queries.length, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("createNowPaymentsInvoiceAtomic retries transient 503, persists public.deposits, and returns valid pay_address + USDT (TRC-20)", async () => {
  clearNowPaymentsCurrencyCache();
  const queries: Array<{ sql: string; params?: any[] }> = [];
  const origFetch = globalThis.fetch;
  let paymentAttempts = 0;
  globalThis.fetch = (async (url: any) => {
    if (String(url).includes("/merchant/coins")) {
      return new Response(JSON.stringify({ selectedCurrencies: ["usdttrc20", "usdtmatic"] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    paymentAttempts += 1;
    if (paymentAttempts === 1) {
      return new Response(JSON.stringify({ message: "Upstream temporarily busy" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        payment_id: "654321987",
        pay_address: "TRealTronDepositAddress999888777666",
        pay_amount: 100.25,
        pay_currency: "usdttrc20",
        payment_status: "waiting",
      }),
      { status: 201, headers: { "Content-Type": "application/json" } }
    );
  }) as any;

  try {
    const res = await createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
      userProfile: { id: "usr_1", email: "trader@example.com" },
      amountUsd: 100,
      payCurrency: "usdttrc20",
      apiKey: "live-np-test-key",
    });

    assert.equal(paymentAttempts, 2);
    assert.equal(res.ok, true);
    assert.equal(res.isLiveInvoice, true);
    assert.equal(res.payment.payment_id, "654321987");
    assert.equal(res.payment.pay_address, "TRealTronDepositAddress999888777666");
    assert.equal(res.payment.network, "USDT (TRC-20)");
    assert.equal(res.payment.status, "pending");
    assert.equal(res.deposit.network, "USDT (TRC-20)");
    assert.equal(res.deposit.wallet_address, "TRealTronDepositAddress999888777666");
    assert.equal(res.deposit.status, "pending");

    const depositInsert = queries.find((q) => q.sql.includes("INSERT INTO deposits"));
    assert.ok(depositInsert, "Expected INSERT INTO deposits inside atomic invoice transaction");
    assert.equal(depositInsert.params?.[7], "654321987");
    assert.equal(depositInsert.params?.[11], "TRealTronDepositAddress999888777666");
    assert.equal(depositInsert.params?.[13], "pending");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("normalizeNowPaymentsStatus maps all gateway states strictly to pending / success / failed", () => {
  for (const s of ["waiting", "confirming", "confirmed", "sending", "partially_paid"]) {
    assert.equal(normalizeNowPaymentsStatus(s).normalizedStatus, "pending");
  }
  assert.equal(normalizeNowPaymentsStatus("finished").normalizedStatus, "success");
  for (const s of ["failed", "expired", "refunded"]) {
    assert.equal(normalizeNowPaymentsStatus(s).normalizedStatus, "failed");
  }
});

test("processNowPaymentsWebhookOrStatusAtomic credits Self Capital once and enforces WHERE status <> 'success'", async () => {
  let invoiceStatus = "pending";
  let gatewayStatus = "waiting";
  let walletStatus = "pending";
  let depositStatus = "pending";
  let accountBalance = 0;

  const mockRunTx = async <T>(fn: (q: (text: string, params?: any[]) => Promise<any[]>) => Promise<T>): Promise<T> => {
    const q = async (text: string, params: any[] = []) => {
      if (text.includes("FROM nowpayments_invoices") && text.includes("FOR UPDATE")) {
        return [
          {
            id: "44444444-3333-4444-8555-666666666666",
            order_id: "BFT-NP-TEST-1",
            payment_id: "99887766",
            provider_payment_id: "99887766",
            user_id: "550e8400-e29b-41d4-a716-446655440000",
            legacy_user_id: "usr_1",
            wallet_tx_id: "33333333-3333-4444-8555-666666666666",
            price_amount: "250.00",
            account_type: "self_capital",
            status: invoiceStatus,
            payment_status: gatewayStatus,
          },
        ];
      }
      if (text.includes("UPDATE nowpayments_invoices") && text.includes("<> 'success'")) {
        if (invoiceStatus === "success" || gatewayStatus === "finished") {
          return [];
        }
        invoiceStatus = "success";
        gatewayStatus = "finished";
        return [{ id: "44444444-3333-4444-8555-666666666666", status: "success" }];
      }
      if (text.includes("UPDATE wallet_transactions")) {
        if (walletStatus === "completed") return [];
        walletStatus = "completed";
        return [{ id: "33333333-3333-4444-8555-666666666666", amount: "250.00", status: "completed" }];
      }
      if (text.includes("UPDATE trading_accounts")) {
        accountBalance += Number(params[0] || 0);
        return [{ id: "22222222-3333-4444-8555-666666666666", balance: accountBalance.toFixed(2) }];
      }
      if (text.includes("UPDATE deposits")) {
        if (depositStatus !== "success") depositStatus = "success";
        return [{ status: depositStatus }];
      }
      return [];
    };
    return fn(q);
  };

  const first = await processNowPaymentsWebhookOrStatusAtomic(mockRunTx as any, {
    payload: { payment_id: "99887766", order_id: "BFT-NP-TEST-1", payment_status: "finished" },
    requireValidSignature: false,
  });
  assert.equal(first.credited, true);
  assert.equal(first.status, "success");
  assert.equal(first.updatedBalance, 250);
  assert.equal(accountBalance, 250);
  assert.equal(depositStatus, "success");

  const second = await processNowPaymentsWebhookOrStatusAtomic(mockRunTx as any, {
    payload: { payment_id: "99887766", order_id: "BFT-NP-TEST-1", payment_status: "finished" },
    requireValidSignature: false,
  });
  assert.equal(second.credited, false);
  assert.equal(second.status, "success");
  assert.equal(accountBalance, 250);
});

test("settleTradeAtomic credits stake + profit on $500 Funded Account win ($25,000 -> $24,500 on open -> $25,460 on win)", async () => {
  // Initial $25,000 live_funded account already had $500 stake locked on open -> current balance = $24,500
  let taBalance = 24500;
  let tradeStatus = "open";
  let settledAt: string | null = null;

  const mockRunTx = async <T>(fn: (q: (text: string, params?: any[]) => Promise<any[]>) => Promise<T>): Promise<T> => {
    const q = async (text: string, params: any[] = []) => {
      if (text.includes("FROM users") && text.includes("SELECT")) {
        return [{ id: "550e8400-e29b-41d4-a716-446655440000", email: "funded@example.com" }];
      }
      if (text.includes("FROM trades") && text.includes("FOR UPDATE")) {
        return [
          {
            id: "77777777-3333-4444-8555-666666666666",
            legacy_trade_id: "TRD-FUNDED-500",
            user_id: "550e8400-e29b-41d4-a716-446655440000",
            account_id: "88888888-3333-4444-8555-666666666666",
            asset_symbol: "EUR/USD",
            direction: "CALL",
            stake_amount: "500.00",
            locked_stake: "500.00",
            payout_rate: "0.92",
            entry_price: "1.08500",
            status: tradeStatus,
            settled_at: settledAt,
          },
        ];
      }
      if (text.includes("FROM trading_accounts")) {
        return [
          {
            id: "88888888-3333-4444-8555-666666666666",
            user_id: "550e8400-e29b-41d4-a716-446655440000",
            account_type: "live_funded",
            legacy_account_id: "BFT-FUNDED-25K",
            initial_balance: "25000.00",
            balance: taBalance.toFixed(2),
            status: "active",
          },
        ];
      }
      if (text.includes("UPDATE trades") && text.includes("settled_at IS NULL")) {
        if (settledAt !== null) return [];
        tradeStatus = String(params[0]);
        settledAt = "2026-12-23T12:05:00.000Z";
        return [
          {
            id: "77777777-3333-4444-8555-666666666666",
            legacy_trade_id: "TRD-FUNDED-500",
            asset_symbol: "EUR/USD",
            entry_price: "1.08500",
            exit_price: params[1],
            status: tradeStatus,
            settled_at: settledAt,
          },
        ];
      }
      if (text.includes("UPDATE trading_accounts") && text.includes("balance + $1")) {
        taBalance += Number(params[0] || 0);
        return [
          {
            id: "88888888-3333-4444-8555-666666666666",
            account_type: "live_funded",
            legacy_account_id: "BFT-FUNDED-25K",
            initial_balance: "25000.00",
            balance: taBalance.toFixed(2),
            status: "active",
          },
        ];
      }
      if (text.includes("SUM(ABS(profit_loss))")) {
        return [{ loss_today: "0" }];
      }
      return [];
    };
    return fn(q);
  };

  const settled = await settleTradeAtomic(mockRunTx as any, {
    userProfile: { id: "usr_funded", email: "funded@example.com" },
    tradeId: "TRD-FUNDED-500",
    closePrice: 1.0865,
    statusOverride: "won",
  });

  assert.equal(settled.ok, true);
  assert.equal(settled.alreadySettled, false);
  assert.equal(settled.pnl, 460);
  assert.equal(settled.credit, 960);
  assert.equal(settled.accountBalance, 25460);
  assert.equal(taBalance, 25460);

  // Re-settling must be idempotent and never double-credit
  const replay = await settleTradeAtomic(mockRunTx as any, {
    userProfile: { id: "usr_funded", email: "funded@example.com" },
    tradeId: "TRD-FUNDED-500",
    closePrice: 1.0865,
    statusOverride: "won",
  });
  assert.equal(replay.alreadySettled, true);
  assert.equal(replay.accountBalance, 25460);
});

test("resolveNowPaymentsApiBaseUrl enforces production HTTPS allowlist and appends /v1", () => {
  assert.equal(resolveNowPaymentsApiBaseUrl(undefined), NOWPAYMENTS_PRODUCTION_API_BASE_URL);
  assert.equal(resolveNowPaymentsApiBaseUrl(""), NOWPAYMENTS_PRODUCTION_API_BASE_URL);
  assert.equal(
    resolveNowPaymentsApiBaseUrl("https://api.nowpayments.io"),
    NOWPAYMENTS_PRODUCTION_API_BASE_URL
  );
  assert.equal(
    resolveNowPaymentsApiBaseUrl("https://api.nowpayments.io/payment"),
    NOWPAYMENTS_PRODUCTION_API_BASE_URL
  );
  assert.equal(
    resolveNowPaymentsApiBaseUrl("https://api.nowpayments.io/v1/payments/"),
    NOWPAYMENTS_PRODUCTION_API_BASE_URL
  );
  assert.equal(
    resolveNowPaymentsApiBaseUrl("https://evil.example.com/v1"),
    NOWPAYMENTS_PRODUCTION_API_BASE_URL
  );
  assert.equal(
    resolveNowPaymentsApiBaseUrl("http://api.nowpayments.io/v1"),
    NOWPAYMENTS_PRODUCTION_API_BASE_URL
  );
  assert.equal(
    resolveNowPaymentsApiBaseUrl(NOWPAYMENTS_SANDBOX_API_BASE_URL),
    NOWPAYMENTS_PRODUCTION_API_BASE_URL
  );
  assert.equal(
    resolveNowPaymentsApiBaseUrl(NOWPAYMENTS_SANDBOX_API_BASE_URL, { allowSandbox: true }),
    NOWPAYMENTS_SANDBOX_API_BASE_URL
  );
});

test("normalizeNowPaymentsPayCurrency maps network labels to canonical NOWPayments tickers", () => {
  assert.equal(normalizeNowPaymentsPayCurrency("USDT (TRC-20)"), "usdttrc20");
  assert.equal(normalizeNowPaymentsPayCurrency("trc20"), "usdttrc20");
  assert.equal(normalizeNowPaymentsPayCurrency("USDT-BEP20"), "usdtbsc");
  assert.equal(normalizeNowPaymentsPayCurrency("usdtbsc"), "usdtbsc");
  assert.equal(normalizeNowPaymentsPayCurrency("USDT (Polygon)"), "usdtmatic");
  assert.equal(normalizeNowPaymentsPayCurrency("usdtpolygon"), "usdtmatic");
  assert.equal(normalizeNowPaymentsPayCurrency("USDT (MATIC)"), "usdtmatic");
  assert.equal(normalizeNowPaymentsPayCurrency("USDT (ERC-20)"), "usdterc20");
  assert.equal(normalizeNowPaymentsPayCurrency("Bitcoin"), "btc");
  assert.equal(normalizeNowPaymentsPayCurrency("TRON"), "trx");
  assert.equal(normalizeNowPaymentsPayCurrency(""), "usdttrc20");
});

test("sanitizeNowPaymentsLogText redacts API keys and caps length", () => {
  const key = "ABCD123-EFGH456-IJKL789-MNOP012";
  const redacted = sanitizeNowPaymentsLogText(
    `Failed using ${key}\nwith key ZXCV123-ASDF456-QWER789-TYUI012`,
    key
  );
  assert.equal(redacted.includes(key), false);
  assert.equal(redacted.includes("ZXCV123-ASDF456-QWER789-TYUI012"), false);
  assert.equal(redacted.includes("\n"), false);
  assert.ok(redacted.includes("[REDACTED]"));

  const long = "x".repeat(800);
  assert.equal(sanitizeNowPaymentsLogText(long).length, 500);
});

test("createNowPaymentsInvoiceAtomic retries Polygon alias on 404, normalizes missing /v1, and logs without secrets", async () => {
  clearNowPaymentsCurrencyCache();
  const queries: Array<{ sql: string; params?: any[] }> = [];
  const origFetch = globalThis.fetch;
  const origError = console.error;
  const origWarn = console.warn;
  const secretKey = "LIVEKEY1-LIVEKEY2-LIVEKEY3-LIVEKEY4";
  const seenUrls: string[] = [];
  const seenCurrencies: string[] = [];
  const errorLogs: string[] = [];

  console.error = (...args: any[]) => {
    errorLogs.push(args.map((a) => String(a)).join(" "));
  };
  console.warn = () => {};
  globalThis.fetch = (async (url: any, init: any) => {
    const urlStr = String(url);
    if (urlStr.includes("/merchant/coins")) {
      return new Response(JSON.stringify({ selectedCurrencies: ["usdtmatic", "trx", "btc"] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    seenUrls.push(urlStr);
    const body = JSON.parse(String(init?.body || "{}"));
    seenCurrencies.push(String(body.pay_currency));
    if (seenCurrencies.length === 1) {
      return new Response(`Not Found for key ${secretKey}`, { status: 404 });
    }
    return new Response(
      JSON.stringify({
        payment_id: "777666555",
        pay_address: "0xPolygonDepositAddress0000000000000000001",
        pay_amount: 50.0,
        pay_currency: "usdtpolygon",
        payment_status: "waiting",
      }),
      { status: 201, headers: { "Content-Type": "application/json" } }
    );
  }) as any;

  try {
    const res = await createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
      userProfile: { id: "usr_1", email: "trader@example.com" },
      amountUsd: 50,
      payCurrency: "USDT (Polygon)",
      apiKey: secretKey,
      apiBaseUrl: "https://api.nowpayments.io",
      ipnCallbackUrl: "https://binaryfundedtrader.com/api/webhooks/nowpayments",
    });

    assert.equal(res.ok, true);
    assert.deepEqual(seenUrls, [
      "https://api.nowpayments.io/v1/payment",
      "https://api.nowpayments.io/v1/payment",
    ]);
    assert.deepEqual(seenCurrencies, ["usdtmatic", "usdtpolygon"]);
    assert.ok(errorLogs.length >= 1, "Expected structured diagnostic log on HTTP 404");
    assert.equal(errorLogs.join(" ").includes(secretKey), false, "Secret key must never appear in logs");
    assert.ok(errorLogs[0].includes("https://api.nowpayments.io/v1/payment"));
    assert.ok(errorLogs[0].includes("usdtmatic"));
    assert.ok(errorLogs[0].includes('"status":404'));
  } finally {
    globalThis.fetch = origFetch;
    console.error = origError;
    console.warn = origWarn;
  }
});

test("createNowPaymentsInvoiceAtomic rejects disabled usdtbsc pre-flight before /v1/payment with no skipped source and no upstreamStatus 404", async () => {
  clearNowPaymentsCurrencyCache();
  const queries: Array<{ sql: string; params?: any[] }> = [];
  const origFetch = globalThis.fetch;
  const origError = console.error;
  console.error = () => {};
  let paymentCalls = 0;
  globalThis.fetch = (async (url: any) => {
    const urlStr = String(url);
    if (urlStr.includes("/merchant/coins")) {
      return new Response(
        JSON.stringify({ selectedCurrencies: ["usdtmatic", "usdterc20", "trx", "btc"] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    paymentCalls += 1;
    return new Response("Not Found", { status: 404 });
  }) as any;

  try {
    await assert.rejects(
      () =>
        createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
          userProfile: { id: "usr_1", email: "trader@example.com" },
          amountUsd: 50,
          payCurrency: "usdtbsc",
          apiKey: "TESTKEY1-TESTKEY2-TESTKEY3-TESTKEY4",
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 422 &&
        err.code === "CURRENCY_UNAVAILABLE" &&
        err.details?.currencySource === "merchant_coins" &&
        err.details?.upstreamStatus === null &&
        Array.isArray(err.details?.suggestedAlternatives) &&
        !err.details.suggestedAlternatives.includes("usdtbsc") &&
        !err.details.suggestedAlternatives.includes("usdttrc20") &&
        err.details.suggestedAlternatives.includes("usdtmatic") &&
        err.details.suggestedAlternatives.includes("trx")
    );
    assert.equal(paymentCalls, 0, "Disabled currency must be rejected before calling /v1/payment");
    assert.equal(queries.length, 0);
  } finally {
    globalThis.fetch = origFetch;
    console.error = origError;
  }
});

test("createNowPaymentsInvoiceAtomic handles upstream 404/422 on /v1/payment cleanly (no skipped source, no upstreamStatus 404, evicts cache)", async () => {
  clearNowPaymentsCurrencyCache();
  const queries: Array<{ sql: string; params?: any[] }> = [];
  const origFetch = globalThis.fetch;
  const origError = console.error;
  console.error = () => {};
  let paymentCalls = 0;
  globalThis.fetch = (async (url: any) => {
    const urlStr = String(url);
    if (urlStr.includes("/merchant/coins")) {
      return new Response("Forbidden", { status: 403 });
    }
    if (urlStr.includes("/currencies")) {
      return new Response(
        JSON.stringify({ currencies: ["usdtbsc", "usdtmatic", "trx", "btc"] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    paymentCalls += 1;
    return new Response(
      JSON.stringify({ message: "Can not create payment for selected currency" }),
      { status: 404, headers: { "Content-Type": "application/json" } }
    );
  }) as any;

  try {
    await assert.rejects(
      () =>
        createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
          userProfile: { id: "usr_1", email: "trader@example.com" },
          amountUsd: 50,
          payCurrency: "usdtbsc",
          apiKey: "EVICTKEY-EVICTKEY-EVICTKEY-EVICTKEY",
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 422 &&
        err.code === "CURRENCY_UNAVAILABLE" &&
        err.details?.currencySource === "currencies" &&
        err.details?.upstreamStatus === 404 &&
        Array.isArray(err.details?.supportedCurrencies) &&
        !err.details.supportedCurrencies.includes("usdtbsc") &&
        Array.isArray(err.details?.suggestedAlternatives) &&
        !err.details.suggestedAlternatives.includes("usdtbsc") &&
        err.details.suggestedAlternatives.includes("usdtmatic") &&
        err.details.suggestedAlternatives.includes("trx")
    );
    assert.equal(paymentCalls, 1, "HTTP 404/422 must never retry in a loop");

    // Second request for usdtbsc must now be rejected pre-flight from evicted cache with 0 additional /v1/payment calls
    await assert.rejects(
      () =>
        createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
          userProfile: { id: "usr_1", email: "trader@example.com" },
          amountUsd: 50,
          payCurrency: "usdtbsc",
          apiKey: "EVICTKEY-EVICTKEY-EVICTKEY-EVICTKEY",
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 422 &&
        err.code === "CURRENCY_UNAVAILABLE" &&
        err.details?.currencySource === "currencies"
    );
    assert.equal(paymentCalls, 1, "Evicted currency must be blocked before calling /v1/payment again");
    assert.equal(queries.length, 0);
  } finally {
    globalThis.fetch = origFetch;
    console.error = origError;
  }
});

test("createNowPaymentsInvoiceAtomic degrades gracefully on cold-cache transient metadata 503/429 instead of hard 503, and caches rejected currencies", async () => {
  clearNowPaymentsCurrencyCache();
  const queries: Array<{ sql: string; params?: any[] }> = [];
  const origFetch = globalThis.fetch;
  const origError = console.error;
  const origWarn = console.warn;
  const warnLogs: string[] = [];
  console.error = () => {};
  console.warn = (...args: any[]) => {
    warnLogs.push(args.map((a) => String(a)).join(" "));
  };
  let paymentCalls = 0;
  globalThis.fetch = (async (url: any, init?: any) => {
    const urlStr = String(url);
    if (urlStr.includes("/merchant/coins") || urlStr.includes("/currencies")) {
      return new Response("Service Unavailable", { status: 503 });
    }
    paymentCalls += 1;
    const body = JSON.parse(String(init?.body || "{}"));
    if (body.pay_currency === "usdtmatic") {
      return new Response(
        JSON.stringify({
          payment_id: "99887766",
          payment_status: "waiting",
          pay_address: "0xPolygonLiveAddress1234567890",
          pay_amount: 50.12,
          pay_currency: "usdtmatic",
          order_id: body.order_id,
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({ message: "Can not create payment for selected currency" }),
      { status: 404, headers: { "Content-Type": "application/json" } }
    );
  }) as any;

  try {
    // 1. Allowlisted active network succeeds instead of failing with a hard 503
    const liveDeposit = await createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
      userProfile: { id: "usr_1", email: "trader@example.com" },
      amountUsd: 50,
      payCurrency: "usdtmatic",
      apiKey: "FAILVAL1-FAILVAL2-FAILVAL3-FAILVAL4",
      runtimeEnv: "live_worker",
    });
    assert.equal(liveDeposit.ok, true);
    assert.equal(liveDeposit.payment.pay_address, "0xPolygonLiveAddress1234567890");
    assert.equal(liveDeposit.payment.pay_currency, "usdtmatic");
    assert.equal(paymentCalls, 1);
    assert.ok(
      warnLogs.some((l) => l.includes('"failureCategory":"upstream_status"') && l.includes('"merchantStatus":503')),
      "Degraded metadata fallback must log exact secret-free upstream status diagnostics"
    );

    // 2. Disabled network rejected by /v1/payment returns clean 422 CURRENCY_UNAVAILABLE (not 503) and populates negative cache
    await assert.rejects(
      () =>
        createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
          userProfile: { id: "usr_1", email: "trader@example.com" },
          amountUsd: 50,
          payCurrency: "usdtbsc",
          apiKey: "FAILVAL1-FAILVAL2-FAILVAL3-FAILVAL4",
          runtimeEnv: "live_worker",
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 422 &&
        err.code === "CURRENCY_UNAVAILABLE" &&
        err.details?.currencySource === "degraded_fallback" &&
        err.details?.upstreamStatus === 404 &&
        Array.isArray(err.details?.suggestedAlternatives) &&
        !err.details.suggestedAlternatives.includes("usdtbsc")
    );
    assert.equal(paymentCalls, 2);

    // 3. Subsequent attempt for the negatively-cached currency is blocked pre-flight with 0 additional /v1/payment calls
    await assert.rejects(
      () =>
        createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
          userProfile: { id: "usr_1", email: "trader@example.com" },
          amountUsd: 50,
          payCurrency: "usdtbsc",
          apiKey: "FAILVAL1-FAILVAL2-FAILVAL3-FAILVAL4",
          runtimeEnv: "live_worker",
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 422 &&
        err.code === "CURRENCY_UNAVAILABLE" &&
        err.details?.upstreamReason === "recently_unavailable_cached"
    );
    assert.equal(paymentCalls, 2, "Negatively-cached currency must not hit /v1/payment again");
  } finally {
    globalThis.fetch = origFetch;
    console.error = origError;
    console.warn = origWarn;
  }
});

test("classifyNowPaymentsError maps upstream statuses without raw 502 masking", () => {
  const auth = classifyNowPaymentsError({
    httpStatus: 403,
    providerCode: "INVALID_API_KEY",
    providerMessage: "Invalid api key",
    payCurrency: "usdttrc20",
    networkLabel: "USDT (TRC-20)",
  });
  assert.equal(auth.status, 503);
  assert.equal(auth.code, "NOWPAYMENTS_AUTH_ERROR");

  const timeout = classifyNowPaymentsError({
    isTimeout: true,
    payCurrency: "usdttrc20",
    networkLabel: "USDT (TRC-20)",
  });
  assert.equal(timeout.status, 504);
  assert.equal(timeout.code, "NOWPAYMENTS_TIMEOUT");

  const rate = classifyNowPaymentsError({
    httpStatus: 429,
    payCurrency: "usdttrc20",
    networkLabel: "USDT (TRC-20)",
  });
  assert.equal(rate.status, 429);
  assert.equal(rate.code, "NOWPAYMENTS_RATE_LIMITED");

  const minAmt = classifyNowPaymentsError({
    httpStatus: 400,
    providerMessage: "Amount is less than minimal",
    payCurrency: "usdttrc20",
    networkLabel: "USDT (TRC-20)",
  });
  assert.equal(minAmt.status, 400);
  assert.equal(minAmt.code, "NOWPAYMENTS_MIN_AMOUNT");

  const notFound = classifyNowPaymentsError({
    httpStatus: 404,
    payCurrency: "usdttrc20",
    networkLabel: "USDT (TRC-20)",
    currencyGloballySupported: true,
    supportedCurrencies: ["usdtbsc", "usdtmatic", "trx", "btc"],
  });
  assert.equal(notFound.status, 422);
  assert.equal(notFound.code, "CURRENCY_UNAVAILABLE");
  assert.ok(notFound.message.includes("USDT (BEP-20)"));
  assert.ok(notFound.message.includes("USDT (Polygon)"));

  const netErr = classifyNowPaymentsError({
    isNetworkError: true,
    payCurrency: "usdttrc20",
    networkLabel: "USDT (TRC-20)",
  });
  assert.equal(netErr.status, 503);
  assert.equal(netErr.code, "NOWPAYMENTS_UNAVAILABLE");

  const validationErr = classifyNowPaymentsError({
    httpStatus: 422,
    providerMessage: "Invalid ipn_callback_url format",
    payCurrency: "usdttrc20",
    networkLabel: "USDT (TRC-20)",
  });
  assert.equal(validationErr.status, 422);
  assert.equal(validationErr.code, "NOWPAYMENTS_VALIDATION_ERROR");
  assert.ok(validationErr.message.includes("Invalid ipn_callback_url"));
});

test("createNowPaymentsInvoiceAtomic logs exact secret-free 422 env/upstream payload and attaches safe diagnostics", async () => {
  clearNowPaymentsCurrencyCache();
  const queries: Array<{ sql: string; params?: any[] }> = [];
  const origFetch = globalThis.fetch;
  const origError = console.error;
  const logs: string[] = [];
  const secretKey = "LIVE422A-LIVE422B-LIVE422C-LIVE422D";
  console.error = (...args: any[]) => {
    logs.push(args.map((a) => String(a)).join(" "));
  };
  globalThis.fetch = (async (url: any) => {
    if (String(url).includes("/merchant/coins")) {
      return new Response(JSON.stringify({ selectedCurrencies: ["usdttrc20", "trx"] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        code: "INVALID_CALLBACK",
        message: `Rejected ipn_callback_url for key ${secretKey}`,
      }),
      { status: 422, headers: { "Content-Type": "application/json" } }
    );
  }) as any;

  try {
    await assert.rejects(
      () =>
        createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
          userProfile: { id: "usr_1", email: "trader@example.com" },
          amountUsd: 50,
          payCurrency: "usdttrc20",
          apiKey: secretKey,
          runtimeEnv: "live_worker",
          rawApiBaseUrlCustom: false,
          ipnCallbackUrl: "https://binaryfundedtrader.com/api/webhooks/nowpayments",
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 422 &&
        err.code === "NOWPAYMENTS_VALIDATION_ERROR" &&
        err.details?.upstreamStatus === 422 &&
        err.details?.upstreamCode === "INVALID_CALLBACK" &&
        err.details?.currencySource === "merchant_coins" &&
        err.details?.apiMode === "production" &&
        !String(err.details?.upstreamMessage || "").includes(secretKey)
    );
    const joined = logs.join(" ");
    assert.ok(joined.includes('"runtimeEnv":"live_worker"'));
    assert.ok(joined.includes('"apiMode":"production"'));
    assert.ok(joined.includes('"ipnCallbackHost":"binaryfundedtrader.com"'));
    assert.ok(joined.includes('"upstreamCode":"INVALID_CALLBACK"'));
    assert.equal(joined.includes(secretKey), false, "API key must never appear in diagnostic logs");
  } finally {
    globalThis.fetch = origFetch;
    console.error = origError;
  }
});

test("validateNowPaymentsCurrencyActive checks /merchant/coins, handles 403 auth errors, and falls back to /currencies", async () => {
  clearNowPaymentsCurrencyCache();

  // 1. Enabled coin in merchant_coins succeeds
  const okMerchant = await validateNowPaymentsCurrencyActive({
    apiBaseUrl: NOWPAYMENTS_PRODUCTION_API_BASE_URL,
    apiKey: "KEY-MERCHANT-OK-1",
    payCurrency: "usdttrc20",
    networkLabel: "USDT (TRC-20)",
    fetchFn: (async () =>
      new Response(JSON.stringify({ selectedCurrencies: ["usdttrc20", "usdtbsc"] }), {
        status: 200,
      })) as any,
  });
  assert.equal(okMerchant.source, "merchant_coins");
  assert.equal(okMerchant.resolvedCurrency, "usdttrc20");

  // 2. Disabled coin throws 400 with available networks
  await assert.rejects(
    () =>
      validateNowPaymentsCurrencyActive({
        apiBaseUrl: NOWPAYMENTS_PRODUCTION_API_BASE_URL,
        apiKey: "KEY-MERCHANT-OK-1",
        payCurrency: "trx",
        networkLabel: "TRON (TRX)",
      }),
    (err: any) =>
      err instanceof LedgerBusinessError &&
      err.status === 422 &&
      err.code === "CURRENCY_UNAVAILABLE" &&
      err.message.includes("not enabled in the NOWPayments merchant dashboard") &&
      Array.isArray(err.details?.suggestedAlternatives) &&
      err.details.suggestedAlternatives.includes("usdttrc20")
  );

  // 3. 403 INVALID_API_KEY fails immediately with 503 NOWPAYMENTS_AUTH_ERROR
  const origError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      () =>
        validateNowPaymentsCurrencyActive({
          apiBaseUrl: NOWPAYMENTS_PRODUCTION_API_BASE_URL,
          apiKey: "KEY-BAD-AUTH-2",
          payCurrency: "usdttrc20",
          networkLabel: "USDT (TRC-20)",
          fetchFn: (async () =>
            new Response(
              JSON.stringify({ code: "INVALID_API_KEY", message: "Invalid api key" }),
              { status: 403 }
            )) as any,
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 503 &&
        err.code === "NOWPAYMENTS_AUTH_ERROR"
    );
  } finally {
    console.error = origError;
  }

  // 4. Fallback to live /currencies sends x-api-key when /merchant/coins is unavailable
  const seenCurrencyHeaders: Array<string | null> = [];
  const pubFallback = await validateNowPaymentsCurrencyActive({
    apiBaseUrl: NOWPAYMENTS_PRODUCTION_API_BASE_URL,
    apiKey: "KEY-FALLBACK-3",
    payCurrency: "usdttrc20",
    networkLabel: "USDT (TRC-20)",
    fetchFn: (async (url: any, init: any) => {
      const keyHeader = init?.headers?.["x-api-key"] ?? null;
      if (String(url).includes("/merchant/coins")) {
        return new Response("Forbidden", { status: 403 });
      }
      seenCurrencyHeaders.push(keyHeader);
      return new Response(JSON.stringify({ currencies: ["usdttrc20", "usdtmatic", "btc"] }), {
        status: 200,
      });
    }) as any,
  });
  assert.equal(pubFallback.source, "currencies");
  assert.equal(pubFallback.globallySupported, true);
  assert.deepEqual(seenCurrencyHeaders, ["KEY-FALLBACK-3"]);
});

test("listUserPurchasesFromNeon returns deduplicated user purchases and never mixes deposits", async () => {
  const seenSql: string[] = [];
  const mockQuery = async (sql: string) => {
    seenSql.push(sql);
    if (sql.includes("FROM funded_accounts")) {
      return [
        {
          id: "BFT-FUNDED-10K",
          user_id: "usr_1",
          tier_name: "Direct Live $10K",
          initial_balance: "10000",
          balance: "10250",
          status: "active",
          created_at: "2026-12-20T00:00:00.000Z",
        },
      ];
    }
    if (sql.includes("FROM wallet_transactions")) {
      return [
        {
          id: "wt_dup",
          account_id: "BFT-FUNDED-10K",
          tx_type: "funded_purchase",
          amount: "179",
          status: "completed",
        },
        {
          id: "wt_purchase_2",
          account_id: "BFT-FUNDED-5K",
          tx_type: "funded_purchase",
          package_name: "Direct Live $5K",
          amount: "139",
          status: "completed",
          created_at: "2026-12-19T00:00:00.000Z",
        },
      ];
    }
    return [];
  };

  const rows = await listUserPurchasesFromNeon(mockQuery as any, {
    id: "usr_1",
    email: "trader@example.com",
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, "BFT-FUNDED-10K");
  assert.equal(rows[1].id, "wt_purchase_2");
  assert.ok(seenSql.some((s) => s.includes("'funded_purchase'")));

  const empty = await listUserPurchasesFromNeon(mockQuery as any, {});
  assert.deepEqual(empty, []);
});

test("validateNowPaymentsCurrencyActive uses stale-while-revalidate and preserves last-known-good cache on transient 429/timeout", async () => {
  clearNowPaymentsCurrencyCache();
  const origWarn = console.warn;
  console.warn = () => {};
  let upstreamMode: "ok" | "rate_limit" | "timeout" = "ok";
  let upstreamCalls = 0;

  const mockFetch = (async (url: any) => {
    const urlStr = String(url);
    upstreamCalls += 1;
    if (upstreamMode === "ok" && urlStr.includes("/merchant/coins")) {
      return new Response(JSON.stringify({ selectedCurrencies: ["usdtmatic", "trx", "btc"] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (upstreamMode === "rate_limit") {
      return new Response("Too Many Requests", { status: 429 });
    }
    const err = new Error("aborted");
    err.name = "AbortError";
    throw err;
  }) as any;

  try {
    const t0 = 1_700_000_000_000;
    // 1. Cold fetch populates fresh cache
    const cold = await validateNowPaymentsCurrencyActive({
      apiBaseUrl: NOWPAYMENTS_PRODUCTION_API_BASE_URL,
      apiKey: "SWRKEY11-SWRKEY22-SWRKEY33-SWRKEY44",
      payCurrency: "usdtmatic",
      networkLabel: "USDT (Polygon)",
      fetchFn: mockFetch,
      nowMs: t0,
    });
    assert.equal(cold.source, "merchant_coins");
    assert.equal(cold.cacheHit, false);
    assert.equal(cold.staleServed, false);
    assert.equal(upstreamCalls, 1);

    // 2. Fresh hit at T0 + 2m makes 0 upstream calls
    const fresh = await validateNowPaymentsCurrencyActive({
      apiBaseUrl: NOWPAYMENTS_PRODUCTION_API_BASE_URL,
      apiKey: "SWRKEY11-SWRKEY22-SWRKEY33-SWRKEY44",
      payCurrency: "trx",
      networkLabel: "TRON (TRX)",
      fetchFn: mockFetch,
      nowMs: t0 + 2 * 60 * 1000,
    });
    assert.equal(fresh.cacheHit, true);
    assert.equal(fresh.staleServed, false);
    assert.equal(upstreamCalls, 1);

    // 3. Stale-while-revalidate window (T0 + 10m): serves immediately even if background refresh gets 429
    upstreamMode = "rate_limit";
    const swr = await validateNowPaymentsCurrencyActive({
      apiBaseUrl: NOWPAYMENTS_PRODUCTION_API_BASE_URL,
      apiKey: "SWRKEY11-SWRKEY22-SWRKEY33-SWRKEY44",
      payCurrency: "btc",
      networkLabel: "Bitcoin (BTC)",
      fetchFn: mockFetch,
      nowMs: t0 + 10 * 60 * 1000,
    });
    assert.equal(swr.cacheHit, true);
    assert.equal(swr.staleServed, true);
    assert.equal(swr.source, "merchant_coins");
    // Allow background refresh promise to settle
    await new Promise((r) => setTimeout(r, 10));

    // 4. Beyond stale window (T0 + 2h): awaits live refresh, falls back to last-known-good cache on timeout (no 503)
    upstreamMode = "timeout";
    const lkg = await validateNowPaymentsCurrencyActive({
      apiBaseUrl: NOWPAYMENTS_PRODUCTION_API_BASE_URL,
      apiKey: "SWRKEY11-SWRKEY22-SWRKEY33-SWRKEY44",
      payCurrency: "usdtmatic",
      networkLabel: "USDT (Polygon)",
      fetchFn: mockFetch,
      nowMs: t0 + 2 * 60 * 60 * 1000,
    });
    assert.equal(lkg.cacheHit, true);
    assert.equal(lkg.staleServed, true);
    assert.equal(lkg.source, "merchant_coins");
  } finally {
    console.warn = origWarn;
  }
});

test("validateNowPaymentsCurrencyActive coalesces concurrent cold refreshes into a single upstream check", async () => {
  clearNowPaymentsCurrencyCache();
  let merchantCalls = 0;
  const mockFetch = (async () => {
    merchantCalls += 1;
    await new Promise((r) => setTimeout(r, 15));
    return new Response(JSON.stringify({ selectedCurrencies: ["usdtmatic", "trx", "btc"] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as any;

  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      validateNowPaymentsCurrencyActive({
        apiBaseUrl: NOWPAYMENTS_PRODUCTION_API_BASE_URL,
        apiKey: "COALKEY1-COALKEY2-COALKEY3-COALKEY4",
        payCurrency: "usdtmatic",
        networkLabel: "USDT (Polygon)",
        fetchFn: mockFetch,
      })
    )
  );

  assert.equal(results.length, 5);
  assert.equal(merchantCalls, 1, "Concurrent cold validations must coalesce into 1 upstream call");
});

test("createNowPaymentsInvoiceAtomic does not retry on HTTP 429 and redacts secrets/DB URLs/Bearer tokens in 503 logs", async () => {
  clearNowPaymentsCurrencyCache();
  const queries: Array<{ sql: string; params?: any[] }> = [];
  const origFetch = globalThis.fetch;
  const origError = console.error;
  const errorLogs: string[] = [];
  const secretKey = "RATELIM1-RATELIM2-RATELIM3-RATELIM4";
  console.error = (...args: any[]) => {
    errorLogs.push(args.map((a) => String(a)).join(" "));
  };

  let paymentAttempts = 0;
  globalThis.fetch = (async (url: any) => {
    const urlStr = String(url);
    if (urlStr.includes("/merchant/coins")) {
      return new Response(JSON.stringify({ selectedCurrencies: ["usdtmatic", "trx"] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    paymentAttempts += 1;
    return new Response(JSON.stringify({ message: "Rate limit exceeded" }), {
      status: 429,
      headers: { "Content-Type": "application/json" },
    });
  }) as any;

  try {
    await assert.rejects(
      () =>
        createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
          userProfile: { id: "usr_1", email: "trader@example.com" },
          amountUsd: 50,
          payCurrency: "usdtmatic",
          apiKey: secretKey,
          runtimeEnv: "live_worker",
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 429 &&
        err.code === "NOWPAYMENTS_RATE_LIMITED"
    );
    assert.equal(paymentAttempts, 1, "HTTP 429 must never trigger a retry storm");

    // Verify sanitizeNowPaymentsLogText redacts API keys, Postgres URLs, and Bearer tokens
    const rawDiagnostic = `Failed key=${secretKey} db=postgresql://admin:supersecret@ep-xyz.neon.tech/neondb?sslmode=require auth=Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig`;
    const redacted = sanitizeNowPaymentsLogText(rawDiagnostic, secretKey);
    assert.equal(redacted.includes(secretKey), false);
    assert.equal(redacted.includes("supersecret"), false);
    assert.equal(redacted.includes("eyJhbGciOiJIUzI1NiJ9"), false);
    assert.ok(redacted.includes("[REDACTED]"));
    assert.ok(redacted.includes("[REDACTED_DB_URL]"));
    assert.ok(redacted.includes("Bearer [REDACTED]"));
  } finally {
    globalThis.fetch = origFetch;
    console.error = origError;
  }
});

test("resolveNowPaymentsRuntimeConfig enforces Preview vs Live parity and never exposes secrets", () => {
  const rawLiveKey = '  NOWPAYMENTS_API_KEY="PROD1234-PROD5678-PROD9012-PROD3456"\r\n';
  const rawPreviewKey = "PROD1234-PROD5678-PROD9012-PROD3456";

  assert.equal(normalizeNowPaymentsApiKey(rawLiveKey), rawPreviewKey);
  assert.deepEqual(resolveNowPaymentsCurrencyAllowlist("USDT (TRC-20), usdtbsc, usdtpolygon"), [
    "usdttrc20",
    "usdtbsc",
    "usdtmatic",
  ]);

  const previewCfg = resolveNowPaymentsRuntimeConfig({
    runtimeEnv: "node_express",
    rawApiKey: rawPreviewKey,
    rawIpnSecret: "ipn-secret-preview",
    rawApiBaseUrl: "https://api.nowpayments.io",
    rawAllowSandbox: "false",
    rawAppUrl: "https://preview.example.run.app/terminal",
    requestOrigin: "https://preview.example.run.app",
  });

  const liveCfg = resolveNowPaymentsRuntimeConfig({
    runtimeEnv: "live_worker",
    rawApiKey: rawLiveKey,
    rawIpnSecret: '"ipn-secret-live"',
    rawApiBaseUrl: "https://api-sandbox.nowpayments.io/v1",
    rawAllowSandbox: "",
    rawAppUrl: '"http://localhost:3000"',
    requestOrigin: "https://binaryfundedtrader.com",
  });

  // Identical production mode, base URL, key fingerprint, and currency allowlist across Preview & Live
  assert.equal(previewCfg.apiMode, "production");
  assert.equal(liveCfg.apiMode, "production");
  assert.equal(previewCfg.apiBaseUrl, NOWPAYMENTS_PRODUCTION_API_BASE_URL);
  assert.equal(liveCfg.apiBaseUrl, NOWPAYMENTS_PRODUCTION_API_BASE_URL);
  assert.equal(previewCfg.apiKeyFingerprint, liveCfg.apiKeyFingerprint);
  assert.equal(liveCfg.apiKeyFormatValid, true);
  assert.equal(liveCfg.rawApiBaseUrlIsSandbox, true);
  assert.deepEqual(previewCfg.currencyAllowlist, liveCfg.currencyAllowlist);

  // APP_URL localhost in Live safely falls back to live requestOrigin; pure localhost omits IPN URL
  assert.equal(previewCfg.ipnCallbackUrl, "https://preview.example.run.app/api/webhooks/nowpayments");
  assert.equal(liveCfg.ipnCallbackUrl, "https://binaryfundedtrader.com/api/webhooks/nowpayments");
  assert.equal(liveCfg.ipnCallbackSource, "request_origin");

  const localOnlyIpn = resolveNowPaymentsIpnCallbackUrl({
    envAppUrl: "http://localhost:3000",
    requestOrigin: "http://127.0.0.1:3000",
  });
  assert.equal(localOnlyIpn.url, null);
  assert.equal(localOnlyIpn.source, "omitted_local");

  // Diagnostics snapshot must never contain raw secrets
  const serializedDiag = JSON.stringify(liveCfg.diagnostics);
  assert.equal(serializedDiag.includes(rawPreviewKey), false);
  assert.equal(serializedDiag.includes("ipn-secret-live"), false);
});

test("createNowPaymentsInvoiceAtomic returns explicit 422 source/upstreamStatus diagnostics and never poisons cache on non-currency 422", async () => {
  clearNowPaymentsCurrencyCache();
  const queries: Array<{ sql: string; params?: any[] }> = [];
  const origFetch = globalThis.fetch;
  const origError = console.error;
  const errorLogs: string[] = [];
  const secretKey = "PARITY11-PARITY22-PARITY33-PARITY44";
  console.error = (...args: any[]) => {
    errorLogs.push(args.map((a) => String(a)).join(" "));
  };

  let paymentCall = 0;
  globalThis.fetch = (async (url: any) => {
    const urlStr = String(url);
    if (urlStr.includes("/merchant/coins")) {
      return new Response(
        JSON.stringify({ selectedCurrencies: ["USDT_TRC20", "USDT-BSC", "usdtpolygon"] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    paymentCall += 1;
    if (paymentCall === 1) {
      // Upstream non-currency 422 (e.g., merchant payout wallet / bad request params)
      return new Response(
        JSON.stringify({
          code: "BAD_CREATE_PAYMENT_REQUEST",
          message: `Payout wallet not configured for ${secretKey}`,
        }),
        { status: 422, headers: { "Content-Type": "application/json" } }
      );
    }
    // Second call for the exact same currency must NOT be blocked by negative cache and must return pay_address
    return new Response(
      JSON.stringify({
        payment_id: "888777666",
        pay_address: "TParityLiveDepositAddress1234567890",
        pay_amount: 100.0,
        pay_currency: "usdttrc20",
        payment_status: "waiting",
      }),
      { status: 201, headers: { "Content-Type": "application/json" } }
    );
  }) as any;

  try {
    // 1. Local pre-flight 422 logs source="local_validation" + upstreamStatus=null
    await assert.rejects(
      () =>
        createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
          userProfile: { id: "usr_1", email: "trader@example.com" },
          amountUsd: 100,
          payCurrency: "btc",
          apiKey: secretKey,
          runtimeEnv: "live_worker",
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 422 &&
        err.code === "CURRENCY_UNAVAILABLE" &&
        err.details?.source === "local_validation"
    );
    assert.ok(
      errorLogs.some(
        (l) => l.includes('"source":"local_validation"') && l.includes('"upstreamStatus":null')
      ),
      "Local pre-flight 422 must log source=local_validation and upstreamStatus=null"
    );

    // 2. Upstream non-currency 422 returns explicit source="upstream_nowpayments", upstreamStatus=422, non-secret code/message
    await assert.rejects(
      () =>
        createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
          userProfile: { id: "usr_1", email: "trader@example.com" },
          amountUsd: 100,
          payCurrency: "usdttrc20",
          apiKey: secretKey,
          runtimeEnv: "live_worker",
          ipnCallbackUrl: "https://binaryfundedtrader.com/api/webhooks/nowpayments",
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 422 &&
        err.code === "NOWPAYMENTS_VALIDATION_ERROR" &&
        err.details?.source === "upstream_nowpayments" &&
        err.details?.upstreamStatus === 422 &&
        err.details?.upstreamCode === "BAD_CREATE_PAYMENT_REQUEST" &&
        typeof err.details?.upstreamMessage === "string" &&
        err.details.upstreamMessage.includes("Payout wallet not configured") &&
        !err.details.upstreamMessage.includes(secretKey)
    );
    assert.ok(
      errorLogs.some(
        (l) =>
          l.includes('"source":"upstream_nowpayments"') &&
          l.includes('"upstreamStatus":422') &&
          l.includes('"upstreamCode":"BAD_CREATE_PAYMENT_REQUEST"')
      ),
      "Upstream 422 must log source=upstream_nowpayments and upstreamStatus=422"
    );
    assert.equal(errorLogs.join(" ").includes(secretKey), false, "Secret key must never leak in logs");

    // 3. Subsequent request for usdttrc20 succeeds (proving non-currency 422 did NOT poison currency cache, and USDT_TRC20 matched)
    const okRes = await createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
      userProfile: { id: "usr_1", email: "trader@example.com" },
      amountUsd: 100,
      payCurrency: "usdttrc20",
      apiKey: secretKey,
      runtimeEnv: "live_worker",
      ipnCallbackUrl: "https://binaryfundedtrader.com/api/webhooks/nowpayments",
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.payment.payment_id, "888777666");
    assert.equal(okRes.payment.pay_address, "TParityLiveDepositAddress1234567890");
    assert.equal(paymentCall, 2);
  } finally {
    globalThis.fetch = origFetch;
    console.error = origError;
  }
});

test("createNowPaymentsInvoiceAtomic returns upstreamStatus=422 and source=upstream_nowpayments when NOWPayments returns 422 currency error", async () => {
  clearNowPaymentsCurrencyCache();
  const queries: Array<{ sql: string; params?: any[] }> = [];
  const origFetch = globalThis.fetch;
  const origError = console.error;
  const errorLogs: string[] = [];
  console.error = (...args: any[]) => {
    errorLogs.push(args.map((a) => String(a)).join(" "));
  };

  globalThis.fetch = (async (url: any) => {
    if (String(url).includes("/merchant/coins")) {
      return new Response(
        JSON.stringify({ selectedCurrencies: ["usdttrc20", "usdtmatic", "trx"] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({
        code: "CURRENCY_NOT_AVAILABLE",
        message: "Currency usdttrc20 is temporarily unavailable",
      }),
      { status: 422, headers: { "Content-Type": "application/json" } }
    );
  }) as any;

  try {
    await assert.rejects(
      () =>
        createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
          userProfile: { id: "usr_1", email: "trader@example.com" },
          amountUsd: 100,
          payCurrency: "usdttrc20",
          apiKey: "CURR4221-CURR4222-CURR4223-CURR4224",
          runtimeEnv: "live_worker",
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 422 &&
        err.code === "CURRENCY_UNAVAILABLE" &&
        err.details?.source === "upstream_nowpayments" &&
        err.details?.upstreamStatus === 422 &&
        err.details?.upstreamCode === "CURRENCY_NOT_AVAILABLE" &&
        err.details?.upstreamMessage === "Currency usdttrc20 is temporarily unavailable"
    );
    assert.ok(
      errorLogs.some(
        (l) => l.includes('"source":"upstream_nowpayments"') && l.includes('"upstreamStatus":422')
      )
    );
  } finally {
    globalThis.fetch = origFetch;
    console.error = origError;
  }
});

test("createNowPaymentsInvoiceAtomic classifies plain-text edge 404 as NOWPAYMENTS_UPSTREAM_REJECTED with upstreamStatus=404 without poisoning usdtmatic cache", async () => {
  clearNowPaymentsCurrencyCache();
  const queries: Array<{ sql: string; params?: any[] }> = [];
  const origFetch = globalThis.fetch;
  const origError = console.error;
  console.error = () => {};
  const seenPayCurrencies: string[] = [];
  let paymentAttempt = 0;

  globalThis.fetch = (async (url: any, init?: any) => {
    const urlStr = String(url);
    if (urlStr.includes("/merchant/coins")) {
      return new Response(
        JSON.stringify({ selectedCurrencies: ["USDTTRC20", "USDTBSC", "USDTMATIC", "USDTERC20", "TRX", "BTC"] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    paymentAttempt += 1;
    const body = JSON.parse(String(init?.body || "{}"));
    seenPayCurrencies.push(body.pay_currency);
    if (paymentAttempt === 1) {
      return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain" } });
    }
    return new Response(
      JSON.stringify({
        payment_id: "777666555",
        payment_status: "waiting",
        pay_address: "0xPolygonRecoveredAddress1234567890",
        pay_amount: 299.7,
        pay_currency: "usdtmatic",
        order_id: body.order_id,
      }),
      { status: 201, headers: { "Content-Type": "application/json" } }
    );
  }) as any;

  try {
    // 1. Plain-text 404 must surface upstreamStatus=404 & upstreamMessage="Not found", NOT rewrite to usdtpolygon, and NOT poison cache
    await assert.rejects(
      () =>
        createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
          userProfile: { id: "usr_1", email: "trader@example.com" },
          amountUsd: 300,
          payCurrency: "usdtmatic",
          apiKey: "EDGE4041-EDGE4042-EDGE4043-EDGE4044",
          runtimeEnv: "live_worker",
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 422 &&
        err.code === "NOWPAYMENTS_UPSTREAM_REJECTED" &&
        err.details?.source === "upstream_nowpayments" &&
        err.details?.upstreamStatus === 404 &&
        err.details?.upstreamMessage === "Not found" &&
        err.details?.upstreamPayCurrencySent === "usdtmatic"
    );
    assert.deepEqual(seenPayCurrencies, ["usdtmatic"]);

    // 2. Subsequent usdtmatic deposit succeeds immediately (proving cache was NOT poisoned)
    const recovered = await createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
      userProfile: { id: "usr_1", email: "trader@example.com" },
      amountUsd: 300,
      payCurrency: "usdtmatic",
      apiKey: "EDGE4041-EDGE4042-EDGE4043-EDGE4044",
      runtimeEnv: "live_worker",
    });
    assert.equal(recovered.ok, true);
    assert.equal(recovered.payment.pay_address, "0xPolygonRecoveredAddress1234567890");
  } finally {
    globalThis.fetch = origFetch;
    console.error = origError;
  }
});

test("createNowPaymentsInvoiceAtomic preserves primary usdtmatic 422 reason when usdtpolygon alias fallback also fails", async () => {
  clearNowPaymentsCurrencyCache();
  const queries: Array<{ sql: string; params?: any[] }> = [];
  const origFetch = globalThis.fetch;
  const origError = console.error;
  const origWarn = console.warn;
  console.error = () => {};
  console.warn = () => {};

  globalThis.fetch = (async (url: any, init?: any) => {
    const urlStr = String(url);
    if (urlStr.includes("/merchant/coins")) {
      return new Response(
        JSON.stringify({ selectedCurrencies: ["USDTMATIC", "TRX", "BTC"] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    const body = JSON.parse(String(init?.body || "{}"));
    if (body.pay_currency === "usdtmatic") {
      return new Response(
        JSON.stringify({
          code: "CURRENCY_MAINTENANCE",
          message: "Can not create payment for usdtmatic right now",
        }),
        { status: 422, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({
        code: "BAD_REQUEST",
        message: "Currency usdtpolygon was not found",
      }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }) as any;

  try {
    await assert.rejects(
      () =>
        createNowPaymentsInvoiceAtomic(createMockRunTx(queries) as any, {
          userProfile: { id: "usr_1", email: "trader@example.com" },
          amountUsd: 300,
          payCurrency: "usdtmatic",
          apiKey: "POLY4221-POLY4222-POLY4223-POLY4224",
          runtimeEnv: "live_worker",
        }),
      (err: any) =>
        err instanceof LedgerBusinessError &&
        err.status === 422 &&
        err.code === "CURRENCY_UNAVAILABLE" &&
        err.details?.upstreamStatus === 422 &&
        err.details?.upstreamCode === "CURRENCY_MAINTENANCE" &&
        err.details?.upstreamMessage === "Can not create payment for usdtmatic right now" &&
        err.details?.payCurrency === "usdtmatic"
    );
  } finally {
    globalThis.fetch = origFetch;
    console.error = origError;
    console.warn = origWarn;
  }
});

test("resolveNowPaymentsRuntimeConfig honors NOWPAYMENTS_CURRENCY_* env aliases consistently", () => {
  const fromList = resolveNowPaymentsRuntimeConfig({
    runtimeEnv: "live_worker",
    rawApiKey: "PROD1234-PROD5678-PROD9012-PROD3456",
    rawCurrencyList: "usdtmatic, usdterc20, trx, btc",
  });
  assert.equal(fromList.currencyAllowlistEnvVar, "NOWPAYMENTS_CURRENCY_LIST");
  assert.deepEqual(fromList.currencyAllowlist, ["usdtmatic", "usdterc20", "trx", "btc"]);

  const fromDefault = resolveNowPaymentsRuntimeConfig({
    runtimeEnv: "live_worker",
    rawApiKey: "PROD1234-PROD5678-PROD9012-PROD3456",
  });
  assert.equal(fromDefault.currencyAllowlistEnvVar, "default");
  assert.ok(fromDefault.currencyAllowlist.includes("usdtmatic"));
});



