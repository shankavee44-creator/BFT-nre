import test from "node:test";
import assert from "node:assert/strict";
import { createNowPaymentsInvoiceAtomic } from "./neonUnifiedOperations";
import { LedgerBusinessError } from "./neonLedgerOperations";

function createMockRunTx(queries: string[]) {
  return async <T>(fn: (q: (text: string, params?: any[]) => Promise<any[]>) => Promise<T>): Promise<T> => {
    const mockQ = async (text: string) => {
      queries.push(text.trim());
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

test("createNowPaymentsInvoiceAtomic throws 503 NOWPAYMENTS_NOT_CONFIGURED when apiKey is missing", async () => {
  const queries: string[] = [];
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
      err.code === "NOWPAYMENTS_NOT_CONFIGURED"
  );
  assert.equal(queries.length, 0);
});

test("createNowPaymentsInvoiceAtomic fails cleanly with 502 and writes zero PENDING- rows if NOWPayments omits pay_address", async () => {
  const queries: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ payment_id: "999888777", pay_address: "", payment_status: "waiting" }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )) as any;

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
        err.status === 502 &&
        err.code === "NOWPAYMENTS_PROVIDER_ERROR"
    );
    assert.equal(queries.length, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("createNowPaymentsInvoiceAtomic retries transient 503 and returns valid pay_address + USDT (TRC-20)", async () => {
  const queries: string[] = [];
  const origFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = (async () => {
    attempts += 1;
    if (attempts === 1) {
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

    assert.equal(attempts, 2);
    assert.equal(res.ok, true);
    assert.equal(res.isLiveInvoice, true);
    assert.equal(res.payment.payment_id, "654321987");
    assert.equal(res.payment.pay_address, "TRealTronDepositAddress999888777666");
    assert.equal(res.payment.network, "USDT (TRC-20)");
    assert.equal(res.payment.status, "pending");
    assert.equal(res.deposit.network, "USDT (TRC-20)");
    assert.equal(res.deposit.wallet_address, "TRealTronDepositAddress999888777666");
    assert.equal(res.deposit.status, "pending");
  } finally {
    globalThis.fetch = origFetch;
  }
});
