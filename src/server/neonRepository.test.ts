import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { testAndInitNeonConnection, queryNeon, closeNeonPool } from "./neonDb.ts";
import {
  hashPasswordScrypt,
  hashPasswordPbkdf2Node,
  verifyPasswordScrypt,
  createNeonSessionToken,
  verifyNeonSessionToken,
  revokeNeonSessionToken,
  formatNeonUserProfile,
  ensureNeonUserProfile,
  updateNeonUserProfile,
  lockNeonUserProfile,
  submitNeonKycVerification,
  getLatestNeonKycVerification,
  getNeonAccountsForUser,
  updateNeonDemoBalance,
  createNeonFundedAccount,
  updateNeonAccountState,
  recordNeonTrade,
  settleNeonTrade,
  getNeonUserTrades,
  createNeonDeposit,
  getNeonUserDeposits,
  createNeonWithdrawal,
  getNeonUserWithdrawals,
  getNeonUserTransactions,
} from "./neonRepository.ts";

test("password hashing and verification with scrypt", () => {
  const hash = hashPasswordScrypt("S3cur3Pass!");
  assert.ok(hash.startsWith("scrypt$"));
  assert.equal(verifyPasswordScrypt("S3cur3Pass!", hash), true);
  assert.equal(verifyPasswordScrypt("WrongPass!", hash), false);
});

test("signed HMAC session token roundtrip and logout revocation", () => {
  const { token, expiresAt } = createNeonSessionToken("usr_test_123", "trader@example.com", true);
  assert.ok(expiresAt > Date.now());
  const decoded = verifyNeonSessionToken(token);
  assert.equal(decoded?.sub, "usr_test_123");
  assert.equal(decoded?.email, "trader@example.com");
  assert.ok(decoded?.jti);

  // Revoking the session token immediately invalidates it
  revokeNeonSessionToken(token);
  assert.equal(verifyNeonSessionToken(token), null);

  // A freshly issued token for the same user gets a new jti and remains valid
  const fresh = createNeonSessionToken("usr_test_123", "trader@example.com", true);
  assert.equal(verifyNeonSessionToken(fresh.token)?.sub, "usr_test_123");
});

test("Neon PostgreSQL live persistence roundtrip across all 9 tables", async (t) => {
  if (!process.env.DATABASE_URL) {
    t.skip("DATABASE_URL not set");
    return;
  }

  const testId = `usr_test_${Date.now().toString(36)}`;
  const testEmail = `${testId}@neon-verify.test`;

  try {
    const conn = await testAndInitNeonConnection();
    assert.equal(conn.ok, true);

    // 1. Ensure user_profiles & default demo/self accounts
    const created = await ensureNeonUserProfile({
      id: testId,
      email: testEmail,
      fullName: "Neon Test Trader",
      passwordHash: hashPasswordScrypt("TestPass123!"),
    });
    assert.equal(created.id, testId);
    assert.equal(created.email, testEmail);

    // 2. Lock / confirm personal details & update avatar_url + phone
    const locked = await lockNeonUserProfile({
      userId: testId,
      email: testEmail,
      fullName: "Aarav Patel",
      address: "100 Market St, Singapore",
      dateOfBirth: "1996-05-14",
      country: "Singapore",
      phone: "+65 9123 4567",
      telegramHandle: "@aarav_fx",
    });
    assert.equal(locked.details_confirmed, true);
    assert.equal(locked.full_name, "Aarav Patel");
    assert.equal(locked.phone, "+65 9123 4567");
    assert.equal(locked.country, "Singapore");

    const avatarData = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const withAvatar = await updateNeonUserProfile({
      userId: testId,
      email: testEmail,
      avatarUrl: avatarData,
    });
    assert.equal(withAvatar.avatar_url, avatarData);

    // 3. Submit KYC verification
    const { userRow: kycUser, kycRow } = await submitNeonKycVerification({
      userId: testId,
      email: testEmail,
      fullName: "Aarav Patel",
      dateOfBirth: "1996-05-14",
      docType: "Passport",
      documentNumber: "SG998877",
      frontDocumentUrl: "kyc-front://passport.png",
      selfieUrl: "kyc-selfie://selfie.png",
      frontFileName: "passport.png",
      selfieFileName: "selfie.png",
      status: "verified",
    });
    assert.equal(kycUser.kyc_status, "verified");
    assert.equal(kycRow.document_number, "SG998877");

    const fetchedKyc = await getLatestNeonKycVerification(testId);
    assert.equal(fetchedKyc?.id, kycRow.id);

    const formatted = formatNeonUserProfile(kycUser, fetchedKyc);
    assert.equal(formatted.avatarUrl, avatarData);
    assert.equal(formatted.detailsConfirmed, true);
    assert.equal(formatted.kycStatus, "verified");
    assert.equal(formatted.phone, "+65 9123 4567");

    // 4. Demo balance update & Funded account + breach tracking
    await updateNeonDemoBalance(testId, 5000);
    const funded = await createNeonFundedAccount({
      userId: testId,
      tier: "instant",
      tierName: "$10,000 Direct Funded",
      size: 10000,
    });
    assert.equal(Number(funded.account_size), 10000);

    // 5. Deposit to self-funded account
    const depRes = await createNeonDeposit({
      userId: testId,
      accountType: "self_funded",
      amount: 250,
      networkOrMethod: "TRC-20",
      status: "completed",
    });
    assert.equal(Number(depRes.updatedBalance), 250);
    const deposits = await getNeonUserDeposits(testId);
    assert.equal(deposits.length, 1);

    // 6. Record & settle a trade in trade_history
    const accounts = await getNeonAccountsForUser(testId, testEmail);
    const demoAcc = accounts.find((a) => a.tier === "demo");
    assert.ok(demoAcc);
    assert.equal(demoAcc.currentBalance, 5000);

    const trd = await recordNeonTrade({
      userId: testId,
      accountId: demoAcc.id,
      accountTier: "demo",
      asset: "EUR/USD (OTC)",
      direction: "CALL",
      strikePrice: 1.085,
      investment: 100,
      payoutPercentage: 92,
      durationSeconds: 60,
    });
    assert.equal(trd.accountBalance, 4900);

    const settled = await settleNeonTrade({
      userId: testId,
      tradeId: trd.trade.id,
      closePrice: 1.086,
      statusOverride: "won",
    });
    assert.equal(settled.trade.outcome, "won");
    assert.equal(settled.accountBalance, 5092);

    const trades = await getNeonUserTrades(testId);
    assert.equal(trades.length, 1);

    // 7. Breach update on funded account
    const breached = await updateNeonAccountState(testId, funded.id, {
      status: "breached",
      breachReason: "under_30s_trade",
    });
    assert.equal(breached.status, "breached");
    assert.equal(breached.breach_reason, "under_30s_trade");

    // 8. Withdrawal & transaction history
    await createNeonWithdrawal({
      userId: testId,
      accountType: "self_funded",
      accountId: accounts.find((a) => a.tier === "personal")!.id,
      amount: 50,
      walletOrMethod: "TTestWalletAddress1234567890",
    });
    const withdrawals = await getNeonUserWithdrawals(testId);
    assert.equal(withdrawals.length, 1);

    const txns = await getNeonUserTransactions(testId);
    assert.ok(txns.length >= 4);
  } finally {
    // Clean up test user (ON DELETE CASCADE removes all child rows across all 9 tables)
    await queryNeon("DELETE FROM user_profiles WHERE id = $1", [testId]).catch(() => {});
    await closeNeonPool();
  }
});

test("verifyNeonSessionToken rejects unsigned or tampered tokens", () => {
  const { token } = createNeonSessionToken("usr_legit", "legit@example.com", true);
  const parts = token.split(".");
  const tampered = `${parts[0]}.${parts[1]}.tampered_sig`;
  assert.equal(verifyNeonSessionToken(tampered), null);
});

test("Cloudflare Worker handleApiRequest handles POST /api/auth/register with Neon PostgreSQL", async (t) => {
  if (!process.env.DATABASE_URL) {
    t.skip("DATABASE_URL not set");
    return;
  }

  const { handleApiRequest } = await import("../worker.ts");
  const env = { DATABASE_URL: process.env.DATABASE_URL };
  const email = `worker_reg_${Date.now().toString(36)}@neon-verify.test`;
  let createdUserId = "";

  try {
    // 1. GET /api/auth/register returns 405 with Allow: POST, OPTIONS
    const getRes = await handleApiRequest(
      new Request("https://app.example.com/api/auth/register", { method: "GET" }),
      env
    );
    assert.equal(getRes.status, 405);
    assert.equal(getRes.headers.get("Allow"), "POST, OPTIONS");

    // 2. OPTIONS preflight returns 204
    const optRes = await handleApiRequest(
      new Request("https://app.example.com/api/auth/register", {
        method: "OPTIONS",
        headers: { Origin: "https://app.example.com" },
      }),
      env
    );
    assert.equal(optRes.status, 204);

    // 3. POST /api/auth/register with snake_case full_name succeeds with 201 and creates default accounts
    const postRes = await handleApiRequest(
      new Request("https://app.example.com/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://app.example.com" },
        body: JSON.stringify({
          full_name: "Worker Register Trader",
          email,
          password: "SecurePassword123!",
          referral_code: null,
        }),
      }),
      env
    );
    assert.equal(postRes.status, 201);
    const body = (await postRes.json()) as any;
    assert.equal(body.ok, true);
    assert.ok(body.token);
    assert.equal(body.user.email, email);
    assert.equal(body.user.fullName, "Worker Register Trader");
    assert.ok(Array.isArray(body.accounts) && body.accounts.length >= 2);
    assert.ok(body.accounts.some((a: any) => a.tier === "demo" && a.currentBalance === 10000));
    createdUserId = body.user.id;

    // 4. Duplicate registration returns 409
    const dupRes = await handleApiRequest(
      new Request("https://app.example.com/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: "Worker Register Trader",
          email,
          password: "SecurePassword123!",
        }),
      }),
      env
    );
    assert.equal(dupRes.status, 409);

    // 5. Login succeeds with the newly registered PBKDF2 password on Cloudflare Worker
    const loginRes = await handleApiRequest(
      new Request("https://app.example.com/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password: "SecurePassword123!",
        }),
      }),
      env
    );
    assert.equal(loginRes.status, 200);
    const loginBody = (await loginRes.json()) as any;
    assert.equal(loginBody.ok, true);
    assert.equal(loginBody.user.id, createdUserId);
  } finally {
    if (createdUserId) {
      await queryNeon("DELETE FROM user_profiles WHERE id = $1", [createdUserId]).catch(() => {});
      await closeNeonPool();
    }
  }
});

test("cross-runtime PBKDF2 hashes interoperate between Node Express and Cloudflare Worker", async () => {
  const { hashPasswordPbkdf2, verifyPasswordWeb } = await import("../worker.ts");

  const webHash = await hashPasswordPbkdf2("CrossRuntime#2026");
  assert.ok(webHash.startsWith("pbkdf2$100000$"));
  assert.equal(verifyPasswordScrypt("CrossRuntime#2026", webHash), true);
  assert.equal(verifyPasswordScrypt("WrongPass!", webHash), false);

  const nodeHash = hashPasswordPbkdf2Node("NodeOrigin#2026");
  assert.ok(nodeHash.startsWith("pbkdf2$100000$"));
  assert.equal(await verifyPasswordWeb("NodeOrigin#2026", nodeHash), true);
  assert.equal(await verifyPasswordWeb("WrongPass!", nodeHash), false);
});

test("Cloudflare Pages/Worker dist bundle is pure Web Standards and routes /api/*", () => {
  const distDir = path.resolve(process.cwd(), "dist");
  const workerBundlePath = path.join(distDir, "_worker.js");
  const routesJsonPath = path.join(distDir, "_routes.json");
  const assetsIgnorePath = path.join(distDir, ".assetsignore");

  if (!fs.existsSync(workerBundlePath)) {
    // Allow running unit tests before build; build verification runs after compile_applet
    return;
  }

  const workerCode = fs.readFileSync(workerBundlePath, "utf8");
  assert.equal(
    /from\s+["']node:|require\(["']node:/.test(workerCode),
    false,
    "dist/_worker.js must not import node:* builtins"
  );
  assert.ok(fs.existsSync(routesJsonPath), "dist/_routes.json must exist");
  const routesConfig = JSON.parse(fs.readFileSync(routesJsonPath, "utf8"));
  assert.ok(
    Array.isArray(routesConfig.include) && routesConfig.include.includes("/api/*"),
    "dist/_routes.json must include /api/*"
  );
  assert.ok(fs.existsSync(assetsIgnorePath), "dist/.assetsignore must exist");
  const assetsIgnore = fs.readFileSync(assetsIgnorePath, "utf8");
  assert.ok(assetsIgnore.includes("_worker.js"), "dist/.assetsignore must exclude _worker.js");
});


