import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

function base32Decode(input: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx >= 0) bits += idx.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return new Uint8Array(bytes);
}

function generateTotp(secretBase32: string): string {
  const key = Buffer.from(base32Decode(secretBase32));
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1_000_000;
  return String(code).padStart(6, '0');
}

test('Worker self_capital single source of truth, atomic funded buy, and password+2FA atomic account deletion', async (t) => {
  const dotenv = await import('dotenv');
  dotenv.config();
  const liveUrl = process.env.DATABASE_URL;
  if (!liveUrl) {
    t.skip('No live DATABASE_URL configured in environment');
    return;
  }

  const { handleApiRequest } = await import('../worker');
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(liveUrl);
  const workerEnv = { DATABASE_URL: liveUrl };
  const email = `selfcap_del_${Date.now()}@example.com`;
  const password = 'StrongTestPassword!2026';
  let profileId: string | null = null;
  let canonicalId: string | null = null;

  try {
    // 1. Register user
    const regRes = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          fullName: 'Test Trader',
        }),
      }),
      workerEnv
    );
    const regBody = (await regRes.json()) as Record<string, any>;
    assert.equal(regRes.status, 201);
    assert.equal(regBody.ok, true);
    const token = regBody.token as string;
    profileId = String(regBody.user.id);

    const uRows = await sql.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [email]);
    canonicalId = String(uRows[0].id);

    // 2. Simulate stale legacy balances ($2.50 in self_funded_accounts, $1.00 in user_profiles)
    //    while authoritative trading_accounts (`self_capital`) has $500.00
    await sql.query(
      `UPDATE self_funded_accounts SET balance = 2.50, equity = 2.50, updated_at = NOW() WHERE user_id = $1`,
      [profileId]
    );
    await sql.query(
      `UPDATE user_profiles SET self_balance = 1.00, balance = 1.00, updated_at = NOW() WHERE id = $1`,
      [profileId]
    );
    const taCheck = await sql.query(
      `SELECT id FROM trading_accounts WHERE user_id = $1::uuid AND account_type = 'self_capital' LIMIT 1`,
      [canonicalId]
    );
    let selfTaId: string;
    if (taCheck[0]?.id) {
      selfTaId = String(taCheck[0].id);
      await sql.query(
        `UPDATE trading_accounts SET balance = 500.00, status = 'active', updated_at = NOW() WHERE id = $1::uuid`,
        [selfTaId]
      );
    } else {
      const ins = await sql.query(
        `INSERT INTO trading_accounts (user_id, account_type, account_label, initial_balance, balance, currency, status, min_trade_seconds, allow_martingale, allow_hedging)
         VALUES ($1::uuid, 'self_capital', 'Live Account (Self-Funded)', 500.00, 500.00, 'USD', 'active', 30, FALSE, FALSE)
         RETURNING id`,
        [canonicalId]
      );
      selfTaId = String(ins[0].id);
    }

    // 3. /api/auth/me must return authoritative $500.00 with Cache-Control: no-store
    const meRes = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      workerEnv
    );
    assert.match(String(meRes.headers.get('Cache-Control') || ''), /no-store/i);
    const meBody = (await meRes.json()) as Record<string, any>;
    assert.equal(meBody.ok, true);
    assert.equal(Number(meBody.user.selfBalance), 500);
    const meSelfAcc = meBody.accounts.find((a: any) => a.tier === 'personal');
    assert.equal(Number(meSelfAcc.currentBalance), 500);

    // 4. Atomic funded account buy ($179 from $500 -> $321 remaining) MUST succeed using trading_accounts balance
    const buyRes = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/accounts/purchase-from-balance', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          accountId: selfTaId,
          tier: 'instant',
          tierName: 'Direct Live $10K',
          size: 10000,
          price: 179,
        }),
      }),
      workerEnv
    );
    const buyBody = (await buyRes.json()) as Record<string, any>;
    assert.equal(buyRes.status, 200);
    assert.equal(buyBody.ok, true);
    assert.equal(Number(buyBody.remainingSelfBalance), 321);
    assert.equal(Number(buyBody.user.selfBalance), 321);
    assert.equal(buyBody.tradingAccount.account_type, 'live_funded');
    assert.equal(Number(buyBody.tradingAccount.min_trade_seconds), 30);
    assert.equal(Boolean(buyBody.tradingAccount.allow_martingale), false);
    assert.equal(Boolean(buyBody.tradingAccount.allow_hedging), false);

    // 5. Insufficient balance buy ($4,499 > $321) returns 400 with exact currentBalance and requiredAmount
    const failBuyRes = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/accounts/purchase-from-balance', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          accountId: selfTaId,
          tier: 'instant',
          tierName: 'Direct Live $200K',
          size: 200000,
          price: 4499,
        }),
      }),
      workerEnv
    );
    const failBuyBody = (await failBuyRes.json()) as Record<string, any>;
    assert.equal(failBuyRes.status, 400);
    assert.equal(failBuyBody.code, 'INSUFFICIENT_ACCOUNT_BALANCE');
    assert.equal(Number(failBuyBody.currentBalance), 321);
    assert.equal(Number(failBuyBody.requiredAmount), 4499);

    // 6. Delete account without 2FA enabled -> blocked with 403 TWO_FACTOR_REQUIRED
    const delNo2fa = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/account', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ password, twoFactorCode: '123456', confirmation: 'DELETE' }),
      }),
      workerEnv
    );
    const delNo2faBody = (await delNo2fa.json()) as Record<string, any>;
    assert.equal(delNo2fa.status, 403);
    assert.equal(delNo2faBody.code, 'TWO_FACTOR_REQUIRED');

    // 7. Enable 2FA via Worker routes
    const setupRes = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/2fa/generate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }),
      workerEnv
    );
    const setupBody = (await setupRes.json()) as Record<string, any>;
    assert.equal(setupRes.status, 200);
    const secret = String(setupBody.secret);
    const totpCode = generateTotp(secret);

    const enableRes = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/2fa/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ code: totpCode }),
      }),
      workerEnv
    );
    assert.equal(enableRes.status, 200);

    // 8. Wrong confirmation phrase -> 400
    const badPhrase = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/account', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ password, twoFactorCode: totpCode, confirmation: 'YES' }),
      }),
      workerEnv
    );
    assert.equal(badPhrase.status, 400);

    // 9. Wrong password -> 403 INVALID_PASSWORD
    const badPwd = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/account', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ password: 'WrongPassword!', twoFactorCode: totpCode, confirmation: 'DELETE' }),
      }),
      workerEnv
    );
    const badPwdBody = (await badPwd.json()) as Record<string, any>;
    assert.equal(badPwd.status, 403);
    assert.equal(badPwdBody.code, 'INVALID_PASSWORD');

    // 10. Wrong 2FA code -> 403 INVALID_2FA_CODE
    const bad2faCode = totpCode === '000000' ? '999999' : '000000';
    const bad2fa = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/account', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ password, twoFactorCode: bad2faCode, confirmation: 'DELETE' }),
      }),
      workerEnv
    );
    const bad2faBody = (await bad2fa.json()) as Record<string, any>;
    assert.equal(bad2fa.status, 403);
    assert.equal(bad2faBody.code, 'INVALID_2FA_CODE');

    // 11. Valid Password + 2FA + DELETE -> atomic deletion
    const delOk = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/account', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ password, twoFactorCode: generateTotp(secret), confirmation: 'DELETE' }),
      }),
      workerEnv
    );
    const delOkBody = (await delOk.json()) as Record<string, any>;
    assert.equal(delOk.status, 200);
    assert.equal(delOkBody.ok, true);
    assert.equal(delOkBody.deleted, true);

    // 12. Confirm all rows are permanently deleted from Neon
    const remProfile = await sql.query('SELECT COUNT(*)::int AS cnt FROM user_profiles WHERE id = $1', [profileId]);
    const remUser = await sql.query('SELECT COUNT(*)::int AS cnt FROM users WHERE id = $1::uuid', [canonicalId]);
    const remTa = await sql.query('SELECT COUNT(*)::int AS cnt FROM trading_accounts WHERE user_id = $1::uuid', [canonicalId]);
    const remTx = await sql.query('SELECT COUNT(*)::int AS cnt FROM wallet_transactions WHERE user_id = $1::uuid', [canonicalId]);
    assert.equal(remProfile[0].cnt, 0);
    assert.equal(remUser[0].cnt, 0);
    assert.equal(remTa[0].cnt, 0);
    assert.equal(remTx[0].cnt, 0);

    // 13. Confirm old session token is rejected
    const afterMe = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      workerEnv
    );
    const afterMeBody = (await afterMe.json()) as Record<string, any>;
    assert.equal(afterMeBody.authenticated, false);

    profileId = null;
    canonicalId = null;
  } finally {
    // Cleanup safety net if test threw before step 11
    if (canonicalId) {
      await sql.query('DELETE FROM users WHERE id = $1::uuid', [canonicalId]).catch(() => {});
    }
    if (profileId) {
      await sql.query('DELETE FROM user_profiles WHERE id = $1', [profileId]).catch(() => {});
    }
  }
});
