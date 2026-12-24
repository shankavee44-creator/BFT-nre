import test from "node:test";
import assert from "node:assert/strict";
import {
  SSE_REALTIME_HEADERS,
  computeRealtimeSnapshotVersion,
  diffRealtimeSnapshotDomains,
  findSensitiveRealtimeKeys,
  formatSseFrame,
  sanitizeUserForRealtime,
  type AuthoritativeRealtimeSnapshot,
} from "./neonRealtimeSnapshot";

test("sanitizeUserForRealtime strips password hashes, 2FA secrets, and private KYC paths", () => {
  const dirtyUser = {
    id: "usr_123",
    numericId: "12345678",
    email: "trader@example.com",
    fullName: "Alex Trader",
    password_hash: "scrypt:salt:hash",
    passwordHash: "scrypt:salt:hash",
    two_fa_secret: "BASE32SECRET",
    totp_secret: "BASE32SECRET",
    kyc_front_url: "/api/kyc/document/private/front.jpg",
    kyc_back_url: "/api/kyc/document/private/back.jpg",
    kyc_selfie_url: "/api/kyc/document/private/selfie.jpg",
    kycFrontDocumentUrl: "/api/kyc/document/private/front.jpg",
    kycBackDocumentUrl: "/api/kyc/document/private/back.jpg",
    kycSelfieUrl: "/api/kyc/document/private/selfie.jpg",
    kyc_storage_provider: "r2",
    kycStorageProvider: "r2",
    kyc_document_number: "P1234567",
    kycDocumentNumber: "P1234567",
    kycStatus: "verified",
    kycAutoVerified: true,
    demoBalance: 10000,
    selfBalance: 450,
    fundedBalance: 5000,
    bonusBalance: 100,
    affiliateBalance: 55,
    updatedAt: "2026-12-22T12:00:00.000Z",
  };
  const twoFactor = {
    two_fa_enabled: true,
    twoFactorEnabled: true,
    is2faEnabled: true,
    two_fa_configured: true,
    hasSecret: true,
    two_fa_verified_at: "2026-12-22T12:00:00.000Z",
    twoFaVerifiedAt: "2026-12-22T12:00:00.000Z",
  };

  const safe = sanitizeUserForRealtime(dirtyUser, twoFactor);
  assert.deepEqual(findSensitiveRealtimeKeys(safe), []);
  assert.equal(safe.two_fa_enabled, true);
  assert.equal(safe.self_capital_balance, 450);
  assert.equal(safe.demoBalance, 10000);
  assert.equal(safe.fundedBalance, 5000);
  assert.equal(safe.kycStatus, "verified");
});

test("computeRealtimeSnapshotVersion is deterministic and reacts to every state domain", async () => {
  const baseUser = sanitizeUserForRealtime(
    {
      id: "usr_1",
      email: "t@example.com",
      demoBalance: 10000,
      selfBalance: 100,
      fundedBalance: 0,
      kycStatus: "unverified",
      updatedAt: "2026-12-22T12:00:00.000Z",
    },
    {
      two_fa_enabled: false,
      twoFactorEnabled: false,
      is2faEnabled: false,
      two_fa_configured: false,
      hasSecret: false,
      two_fa_verified_at: null,
      twoFaVerifiedAt: null,
    }
  );
  const base = {
    user: baseUser,
    twoFactor: {
      two_fa_enabled: false,
      twoFactorEnabled: false,
      is2faEnabled: false,
      two_fa_configured: false,
      hasSecret: false,
      two_fa_verified_at: null,
      twoFaVerifiedAt: null,
    },
    accounts: [{ id: "acc_1", tier: "personal", status: "active", currentBalance: 100, equity: 100 }],
    trades: [],
    payments: [],
    withdrawals: [],
    bonuses: [],
    commissions: [],
  };

  const v1 = await computeRealtimeSnapshotVersion(base);
  const v2 = await computeRealtimeSnapshotVersion(base);
  assert.equal(v1, v2);

  const vBal = await computeRealtimeSnapshotVersion({
    ...base,
    accounts: [{ id: "acc_1", tier: "personal", status: "active", currentBalance: 250, equity: 250 }],
  });
  assert.notEqual(vBal, v1);

  const v2fa = await computeRealtimeSnapshotVersion({
    ...base,
    twoFactor: { ...base.twoFactor, two_fa_enabled: true, twoFactorEnabled: true, is2faEnabled: true },
  });
  assert.notEqual(v2fa, v1);

  const vComm = await computeRealtimeSnapshotVersion({
    ...base,
    commissions: [{ id: "c1", status: "credited", commission_amount: 17.9, rate: 0.1 }],
  });
  assert.notEqual(vComm, v1);
});

test("SSE headers enforce strict no-store and formatSseFrame formats events cleanly", () => {
  assert.equal(SSE_REALTIME_HEADERS["Content-Type"], "text/event-stream; charset=utf-8");
  assert.equal(SSE_REALTIME_HEADERS["Cache-Control"], "no-store, no-cache, must-revalidate, max-age=0");
  assert.equal(SSE_REALTIME_HEADERS["X-Accel-Buffering"], "no");
  const frame = formatSseFrame("snapshot", { ok: true, version: "abc123" }, 3000);
  assert.equal(frame, 'retry: 3000\nevent: snapshot\ndata: {"ok":true,"version":"abc123"}\n\n');
});

test("diffRealtimeSnapshotDomains emits exact invalidation events per changed domain", () => {
  const user = sanitizeUserForRealtime(
    {
      id: "usr_1",
      email: "t@example.com",
      demoBalance: 10000,
      selfBalance: 250,
      fundedBalance: 0,
      kycStatus: "pending",
      updatedAt: "2026-12-22T12:00:00.000Z",
    },
    {
      two_fa_enabled: false,
      twoFactorEnabled: false,
      is2faEnabled: false,
      two_fa_configured: false,
      hasSecret: false,
      two_fa_verified_at: null,
      twoFaVerifiedAt: null,
    }
  );
  const base: AuthoritativeRealtimeSnapshot = {
    ok: true,
    transport: "sse_neon_projection",
    source: "neon",
    syncedAt: "2026-12-22T12:00:00.000Z",
    version: "v1",
    serverTime: 1,
    user,
    twoFactor: {
      two_fa_enabled: false,
      twoFactorEnabled: false,
      is2faEnabled: false,
      two_fa_configured: false,
      hasSecret: false,
      two_fa_verified_at: null,
      twoFaVerifiedAt: null,
    },
    accounts: [{ id: "acc_1", status: "active", currentBalance: 250, equity: 250 }],
    trades: [{ id: "t1", status: "won", pnl: 46, asset: "EUR/USD", investment: 50 }],
    payments: [],
    withdrawals: [],
    bonuses: [],
    commissions: [],
  };

  assert.deepEqual(diffRealtimeSnapshotDomains(base, base), []);
  assert.deepEqual(
    diffRealtimeSnapshotDomains(base, {
      ...base,
      accounts: [{ id: "acc_1", status: "active", currentBalance: 500, equity: 500 }],
    }),
    ["account_updated"]
  );
  assert.deepEqual(
    diffRealtimeSnapshotDomains(base, {
      ...base,
      trades: [{ id: "t1", status: "won", netPnl: 92, asset: "EUR/USD", investment: 100 }],
    }),
    ["trade_updated"]
  );
  const withOpenTrade: AuthoritativeRealtimeSnapshot = {
    ...base,
    trades: [{ id: "t-open", status: "open", pnl: 0, asset: "EUR/USD", investment: 500 }],
  };
  const settledEvents = diffRealtimeSnapshotDomains(withOpenTrade, {
    ...withOpenTrade,
    trades: [{ id: "t-open", status: "won", pnl: 460, asset: "EUR/USD", investment: 500 }],
  });
  assert.ok(settledEvents.includes("trade_updated"));
  assert.ok(settledEvents.includes("trade_settled"));
  assert.deepEqual(
    diffRealtimeSnapshotDomains(base, {
      ...base,
      twoFactor: { ...base.twoFactor, two_fa_enabled: true, twoFactorEnabled: true, is2faEnabled: true },
    }),
    ["auth_updated"]
  );
  assert.deepEqual(
    diffRealtimeSnapshotDomains(base, {
      ...base,
      user: { ...base.user, kycStatus: "verified" },
    }),
    ["kyc_updated"]
  );

  const withDeposits: AuthoritativeRealtimeSnapshot = {
    ...base,
    payments: [
      { id: "d-top", tx_type: "deposit", order_id: "ORD-2", provider_payment_id: "np_2", status: "pending" },
      { id: "d-old", tx_type: "deposit", order_id: "ORD-1", provider_payment_id: "np_1", status: "pending" },
    ],
  };
  const oldUpdated: AuthoritativeRealtimeSnapshot = {
    ...withDeposits,
    payments: [
      { id: "d-top", tx_type: "deposit", order_id: "ORD-2", provider_payment_id: "np_2", status: "pending" },
      { id: "d-old", tx_type: "deposit", order_id: "ORD-1", provider_payment_id: "np_1", status: "success" },
    ],
  };
  const depEvents = diffRealtimeSnapshotDomains(withDeposits, oldUpdated);
  assert.ok(depEvents.includes("account_updated"));
  assert.ok(depEvents.includes("deposit_updated"));
});
