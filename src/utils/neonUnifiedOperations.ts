/**
 * Shared atomic Neon PostgreSQL operations for BOTH Express (`src/server/neonRoutes.ts`)
 * and Cloudflare Workers (`src/worker.ts`):
 * - 3-Tier Affiliate Commission traversal (`10% / 5% / 8%`) via `users.referred_by_user_id`
 * - NOWPayments invoice creation + HMAC-SHA512 IPN processing + status reconciliation
 * - Atomic Trades (`trades` + `trade_history` + `wallet_transactions`) with strict `live_funded` rules
 * - Atomic Withdrawals (`wallet_transactions` + `withdrawals` + refund on cancel/decline)
 * - Bonus Credits (`BFT100`, `bonus_history`, `wallet_transactions`)
 * - Server-Side RFC-6238 TOTP 2FA (`users.two_fa_enabled` / `users.two_fa_secret`)
 * - Unified Payment History (`wallet_transactions` + `bonus_history` + `affiliate_commissions`)
 */

import {
  LedgerBusinessError,
  SqlQueryFn,
  SqlTransactionRunner,
  ensureCanonicalNeonUser,
  ensureCanonicalSelfCapitalAccount,
} from "./neonLedgerOperations";
import {
  isValidUuid,
  roundMoney,
} from "./neonLedgerEngine";
import {
  BFT_BONUS_RULES,
  NEON_UNIFIED_SCHEMA_STATEMENTS,
  calculateThreeTierCommissions,
  computeDrawdownMetrics,
  evaluateLiveFundedOrderRules,
  generateBase32Secret,
  hashSessionTokenSha256,
  normalizeNowPaymentsStatus,
  normalizeUnifiedPaymentRow,
  roundMoney2,
  verifyNowPaymentsHmacSha512,
  verifyTotpCode,
} from "./neonUnifiedEngine";
import { resolveAuthoritativeTwoFaFields } from "./accountSync";

export async function ensureNeonUnifiedSchema(runQuery: SqlQueryFn): Promise<void> {
  for (const stmt of NEON_UNIFIED_SCHEMA_STATEMENTS) {
    await runQuery(stmt).catch(() => {});
  }
}

async function ensureCanonicalTradingAccount(
  q: SqlQueryFn,
  params: {
    canonicalUserId: string;
    legacyUserId: string;
    accountId: string;
    accountType: "demo" | "self_capital" | "live_funded";
  }
): Promise<Record<string, any> | null> {
  // 1. Direct UUID match
  if (isValidUuid(params.accountId)) {
    const byUuid = await q(
      "SELECT * FROM trading_accounts WHERE id = $1::uuid AND user_id = $2::uuid LIMIT 1 FOR UPDATE",
      [params.accountId, params.canonicalUserId]
    );
    if (byUuid[0]) return byUuid[0];
  }
  // 2. Legacy account ID match
  if (params.accountId) {
    const byLegacy = await q(
      "SELECT * FROM trading_accounts WHERE legacy_account_id = $1 AND user_id = $2::uuid LIMIT 1 FOR UPDATE",
      [params.accountId, params.canonicalUserId]
    );
    if (byLegacy[0]) return byLegacy[0];
  }

  // 3. Fallback by account_type + mirror sync from legacy tables
  if (params.accountType === "self_capital") {
    const upRows = await q("SELECT self_balance FROM user_profiles WHERE id = $1 LIMIT 1", [
      params.legacyUserId,
    ]);
    return ensureCanonicalSelfCapitalAccount(q, {
      canonicalUserId: params.canonicalUserId,
      legacyUserId: params.legacyUserId,
      profileSelfBalance: Number(upRows[0]?.self_balance ?? 0),
      forUpdate: true,
    });
  }

  if (params.accountType === "demo") {
    const existing = await q(
      "SELECT * FROM trading_accounts WHERE user_id = $1::uuid AND account_type = 'demo' ORDER BY created_at ASC LIMIT 1 FOR UPDATE",
      [params.canonicalUserId]
    );
    if (existing[0]) return existing[0];
    const demoRows = await q(
      "SELECT * FROM demo_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1",
      [params.legacyUserId, params.accountId]
    );
    const bal = demoRows[0] ? roundMoney2(Number(demoRows[0].balance ?? 10000)) : 10000;
    const legacyId = demoRows[0] ? String(demoRows[0].id) : params.accountId || `BFT-DEMO-${params.legacyUserId.slice(-6).toUpperCase()}`;
    const inserted = await q(
      `INSERT INTO trading_accounts (
        user_id, account_type, account_label, initial_balance, balance,
        currency, status, min_trade_seconds, allow_martingale, allow_hedging,
        legacy_account_id, created_at, updated_at
      ) VALUES ($1::uuid, 'demo', 'Demo Account', $2, $2, 'USD', 'active', 30, TRUE, TRUE, $3, NOW(), NOW())
      RETURNING *`,
      [params.canonicalUserId, bal, legacyId]
    );
    return inserted[0] || null;
  }

  // live_funded: sync from funded_accounts if missing in trading_accounts
  const legacyFunded = await q(
    "SELECT * FROM funded_accounts WHERE id = $1 AND user_id = $2 LIMIT 1 FOR UPDATE",
    [params.accountId, params.legacyUserId]
  );
  if (!legacyFunded[0]) return null;
  const f = legacyFunded[0];
  const initialBal = roundMoney2(Number(f.initial_balance ?? f.account_size ?? f.balance ?? 0));
  const curBal = roundMoney2(Number(f.balance ?? initialBal));
  const normStatus = String(f.status || "active").toLowerCase().includes("breach")
    ? "breached"
    : String(f.status || "active").toLowerCase() === "suspended"
    ? "suspended"
    : String(f.status || "active").toLowerCase() === "closed"
    ? "closed"
    : "active";

  const inserted = await q(
    `INSERT INTO trading_accounts (
      user_id, account_type, account_label, initial_balance, balance,
      currency, status, breach_reason, min_trade_seconds, allow_martingale, allow_hedging,
      legacy_account_id, created_at, updated_at
    ) VALUES ($1::uuid, 'live_funded', $2, $3, $4, 'USD', $5, $6, 30, FALSE, FALSE, $7, NOW(), NOW())
    RETURNING *`,
    [
      params.canonicalUserId,
      String(f.tier_name || `Live Funded ($${initialBal.toLocaleString()})`),
      initialBal,
      curBal,
      normStatus,
      f.breach_reason || null,
      String(f.id),
    ]
  );
  return inserted[0] || null;
}

// ============================================================================
// 1. 3-Tier Affiliate Commission Traversal (10% / 5% / 8%)
// ============================================================================

export async function creditThreeTierAffiliateCommissionsTx(
  q: SqlQueryFn,
  params: {
    sourceUserId: string; // canonical users.id UUID
    sourceLegacyUserId?: string | null;
    sourceEmail?: string | null;
    sourceTxId?: string | null;
    baseAmount: number;
    reasonLabel: string;
    referenceId?: string | null;
  }
): Promise<Array<{
  tierLevel: 1 | 2 | 3;
  earnerUserId: string;
  earnerLegacyId: string;
  ratePercent: number;
  commissionAmount: number;
  newAffiliateBalance: number;
}>> {
  const schedule = calculateThreeTierCommissions(params.baseAmount, 3);
  if (schedule.length === 0) return [];

  const visited = new Set<string>([params.sourceUserId]);
  let currentCanonicalId = params.sourceUserId;
  let currentLegacyId = params.sourceLegacyUserId || "";
  const credited: Array<{
    tierLevel: 1 | 2 | 3;
    earnerUserId: string;
    earnerLegacyId: string;
    ratePercent: number;
    commissionAmount: number;
    newAffiliateBalance: number;
  }> = [];

  for (const tier of schedule) {
    // Look up direct sponsor from users.referred_by_user_id first, then fallback to user_profiles.referred_by
    const uRows = await q(
      "SELECT id, email, referred_by_user_id FROM users WHERE id = $1::uuid LIMIT 1",
      [currentCanonicalId]
    );
    let sponsorCanonicalUser: Record<string, any> | null = null;
    let sponsorProfile: Record<string, any> | null = null;

    const refUuid = uRows[0]?.referred_by_user_id ? String(uRows[0].referred_by_user_id) : null;
    if (refUuid && isValidUuid(refUuid) && !visited.has(refUuid)) {
      const spUsers = await q("SELECT * FROM users WHERE id = $1::uuid LIMIT 1", [refUuid]);
      if (spUsers[0]) {
        sponsorCanonicalUser = spUsers[0];
        const spProfs = await q(
          "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1 FOR UPDATE",
          [spUsers[0].email]
        );
        sponsorProfile = spProfs[0] || null;
      }
    }

    if (!sponsorCanonicalUser) {
      const lookupEmail = uRows[0]?.email || params.sourceEmail || "";
      const pRows = await q(
        `SELECT referred_by FROM user_profiles
         WHERE ($1 <> '' AND id = $1) OR ($2 <> '' AND LOWER(email) = LOWER($2))
         LIMIT 1`,
        [currentLegacyId, lookupEmail]
      );
      const refCode = pRows[0]?.referred_by ? String(pRows[0].referred_by).trim() : "";
      if (!refCode) break;

      const spProfs = await q(
        "SELECT * FROM user_profiles WHERE id = $1 OR UPPER(referral_code) = UPPER($1) LIMIT 1 FOR UPDATE",
        [refCode]
      );
      if (!spProfs[0]) break;
      sponsorProfile = spProfs[0];
      sponsorCanonicalUser = await ensureCanonicalNeonUser(q, sponsorProfile);
    }

    if (!sponsorCanonicalUser || visited.has(String(sponsorCanonicalUser.id))) break;
    const earnerId = String(sponsorCanonicalUser.id);
    visited.add(earnerId);

    // Ensure profile exists for affiliate balance mirror
    if (!sponsorProfile) {
      const pLookup = await q(
        "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1 FOR UPDATE",
        [sponsorCanonicalUser.email]
      );
      sponsorProfile = pLookup[0] || null;
    }

    let newAffBal = tier.commissionAmount;
    const earnerLegacyId = sponsorProfile ? String(sponsorProfile.id) : earnerId;
    if (sponsorProfile) {
      const updated = await q(
        `UPDATE user_profiles
         SET affiliate_balance = COALESCE(affiliate_balance, 0) + $1,
             total_referral_earnings = COALESCE(total_referral_earnings, 0) + $1,
             updated_at = NOW()
         WHERE id = $2
         RETURNING affiliate_balance`,
        [tier.commissionAmount, sponsorProfile.id]
      );
      newAffBal = updated[0]
        ? roundMoney2(Number(updated[0].affiliate_balance))
        : roundMoney2(Number(sponsorProfile.affiliate_balance ?? 0) + tier.commissionAmount);
    }

    await q(
      `INSERT INTO affiliate_commissions (
        earner_user_id, source_user_id, source_tx_id,
        tier_level, commission_rate, base_amount, commission_amount, status, created_at
      ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, 'credited', NOW())`,
      [
        earnerId,
        params.sourceUserId,
        params.sourceTxId && isValidUuid(params.sourceTxId) ? params.sourceTxId : null,
        tier.tierLevel,
        tier.rate,
        tier.baseAmount,
        tier.commissionAmount,
      ]
    );

    const txRef = `COMM-T${tier.tierLevel}-${params.referenceId || Date.now().toString(36).toUpperCase()}`;
    await q(
      `INSERT INTO wallet_transactions (
        user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
        account_type, package_name, legacy_user_id, created_at, updated_at
      ) VALUES (
        $1::uuid, NULL, 'affiliate_commission', 'AFFILIATE', $2, $3, 'completed', $4,
        'affiliate', $5, $6, NOW(), NOW()
      )`,
      [
        earnerId,
        txRef,
        tier.commissionAmount,
        `Tier ${tier.tierLevel} (${tier.ratePercent}%) ${params.reasonLabel} commission`,
        `Tier ${tier.tierLevel} Commission (${tier.ratePercent}%)`,
        earnerLegacyId,
      ]
    );

    await q(
      `INSERT INTO transaction_history (
        id, user_id, account_type, account_id, entry_type,
        amount, balance_after, reference_id, note, created_at
      ) VALUES ($1, $2, 'affiliate', $2, 'affiliate_commission', $3, $4, $5, $6, NOW())`,
      [
        `TX-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        earnerLegacyId,
        tier.commissionAmount,
        newAffBal,
        txRef,
        `Tier ${tier.tierLevel} (${tier.ratePercent}%) ${params.reasonLabel}`,
      ]
    ).catch(() => {});

    credited.push({
      tierLevel: tier.tierLevel,
      earnerUserId: earnerId,
      earnerLegacyId,
      ratePercent: tier.ratePercent,
      commissionAmount: tier.commissionAmount,
      newAffiliateBalance: newAffBal,
    });

    currentCanonicalId = earnerId;
    currentLegacyId = earnerLegacyId;
  }

  return credited;
}

// ============================================================================
// 2. NOWPayments Invoice Creation & Idempotent IPN / Status Settlement
// ============================================================================

export async function createNowPaymentsInvoiceAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: Record<string, any>;
    amountUsd: number;
    payCurrency?: string;
    accountType?: string;
    accountId?: string | null;
    packageName?: string | null;
    bonusCode?: string | null;
    ipnCallbackUrl?: string | null;
    apiKey?: string | null;
    apiBaseUrl?: string;
  }
) {
  const amount = roundMoney2(Number(params.amountUsd));
  if (!Number.isFinite(amount) || amount < 1) {
    throw new LedgerBusinessError(400, "INVALID_AMOUNT", "Deposit amount must be at least $1.00 USD.");
  }

  const payCurrency = String(params.payCurrency || "usdttrc20").trim().toLowerCase();
  const orderId = `BFT-NP-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const cleanBonus = params.bonusCode ? String(params.bonusCode).trim().toUpperCase() : null;
  const accountType = params.accountType === "challenge" || params.accountType === "live_funded"
    ? "live_funded"
    : "self_capital";
  const pkgName =
    params.packageName || `Self-Capital Deposit via ${payCurrency.toUpperCase()} ($${amount.toFixed(2)} USD)`;

  let livePayment: Record<string, any> | null = null;
  const apiKey = String(params.apiKey || "").trim();
  const baseUrl = String(params.apiBaseUrl || "https://api.nowpayments.io/v1").replace(/\/+$/, "");

  if (apiKey) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);
      const res = await fetch(`${baseUrl}/payment`, {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          price_amount: amount,
          price_currency: "usd",
          pay_currency: payCurrency,
          order_id: orderId,
          order_description: pkgName,
          ...(params.ipnCallbackUrl ? { ipn_callback_url: params.ipnCallbackUrl } : {}),
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        livePayment = await res.json();
      }
    } catch {
      livePayment = null;
    }
  }

  const paymentId = livePayment?.payment_id ? String(livePayment.payment_id) : `PENDING-${orderId}`;
  const payAddress = livePayment?.pay_address ? String(livePayment.pay_address) : "";
  const payAmount = livePayment?.pay_amount !== undefined ? Number(livePayment.pay_amount) : amount;
  const statusNorm = normalizeNowPaymentsStatus(livePayment?.payment_status || "waiting");

  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const selfAccount = await ensureCanonicalSelfCapitalAccount(q, {
      canonicalUserId,
      legacyUserId: String(params.userProfile.id),
      profileSelfBalance: Number(params.userProfile.self_balance ?? 0),
    });

    const walletRows = await q(
      `INSERT INTO wallet_transactions (
        user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
        account_type, package_name, wallet_address, legacy_user_id, created_at, updated_at
      ) VALUES (
        $1::uuid, $2::uuid, 'deposit', $3, $4, $5, $6, $7,
        $8, $9, $10, $11, NOW(), NOW()
      ) RETURNING *`,
      [
        canonicalUserId,
        selfAccount.id,
        payCurrency.toUpperCase(),
        `NOWPAYMENTS:${paymentId}`,
        amount,
        statusNorm.walletTxStatus,
        `${pkgName} | Order: ${orderId}${cleanBonus ? ` | Bonus: ${cleanBonus}` : ""}`,
        accountType,
        pkgName,
        payAddress || null,
        String(params.userProfile.id),
      ]
    );
    const walletTx = walletRows[0];

    await q(
      `INSERT INTO deposits (
        id, user_id, account_type, account_id, amount, currency,
        network_or_method, tx_hash, status, created_at
      ) VALUES ($1, $2, $3, $4, $5, 'USDT', $6, $7, 'pending', NOW())
      ON CONFLICT (id) DO NOTHING`,
      [
        String(walletTx.id),
        String(params.userProfile.id),
        accountType === "live_funded" ? "funded" : "self_funded",
        String(selfAccount.legacy_account_id || selfAccount.id),
        amount,
        `NOWPAYMENTS:${payCurrency.toUpperCase()}`,
        `NOWPAYMENTS:${paymentId}`,
      ]
    ).catch(() => {});

    const invRows = await q(
      `INSERT INTO nowpayments_invoices (
        order_id, payment_id, provider_payment_id, provider, user_id, legacy_user_id, account_id, wallet_tx_id,
        price_amount, price_currency, pay_currency, pay_amount, pay_address,
        payment_status, provider_status, status, bonus_code, account_type, package_name, is_live_invoice,
        created_at, updated_at
      ) VALUES (
        $1, $2, $2, 'nowpayments', $3::uuid, $4, $5::uuid, $6::uuid,
        $7, 'USD', $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17,
        NOW(), NOW()
      ) RETURNING *`,
      [
        orderId,
        paymentId,
        canonicalUserId,
        String(params.userProfile.id),
        selfAccount.id,
        walletTx.id,
        amount,
        payCurrency,
        payAmount,
        payAddress || null,
        statusNorm.gatewayStatus,
        statusNorm.providerStatus,
        statusNorm.normalizedStatus,
        cleanBonus,
        accountType,
        pkgName,
        Boolean(livePayment),
      ]
    ).catch(async () =>
      q(
        `INSERT INTO nowpayments_invoices (
          order_id, payment_id, provider_payment_id, user_id, legacy_user_id, account_id, wallet_tx_id,
          price_amount, price_currency, pay_currency, pay_amount, pay_address,
          payment_status, provider_status, status, bonus_code, account_type, package_name, is_live_invoice,
          created_at, updated_at
        ) VALUES (
          $1, $2, $2, $3::uuid, $4, $5::uuid, $6::uuid,
          $7, 'USD', $8, $9, $10,
          $11, $12, $13, $14, $15, $16, $17,
          NOW(), NOW()
        ) RETURNING *`,
        [
          orderId,
          paymentId,
          canonicalUserId,
          String(params.userProfile.id),
          selfAccount.id,
          walletTx.id,
          amount,
          payCurrency,
          payAmount,
          payAddress || null,
          statusNorm.gatewayStatus,
          statusNorm.providerStatus,
          statusNorm.normalizedStatus,
          cleanBonus,
          accountType,
          pkgName,
          Boolean(livePayment),
        ]
      ).catch(async () =>
        q(
          `INSERT INTO nowpayments_invoices (
            order_id, payment_id, user_id, legacy_user_id, account_id, wallet_tx_id,
            price_amount, price_currency, pay_currency, pay_amount, pay_address,
            payment_status, bonus_code, account_type, package_name, is_live_invoice,
            created_at, updated_at
          ) VALUES (
            $1, $2, $3::uuid, $4, $5::uuid, $6::uuid,
            $7, 'USD', $8, $9, $10,
            $11, $12, $13, $14, $15,
            NOW(), NOW()
          ) RETURNING *`,
          [
            orderId,
            paymentId,
            canonicalUserId,
            String(params.userProfile.id),
            selfAccount.id,
            walletTx.id,
            amount,
            payCurrency,
            payAmount,
            payAddress || null,
            statusNorm.gatewayStatus,
            cleanBonus,
            accountType,
            pkgName,
            Boolean(livePayment),
          ]
        )
      )
    );

    const inv = invRows[0];
    const createdAtIso = inv?.created_at
      ? new Date(inv.created_at).toISOString()
      : new Date().toISOString();
    const depositRecord = {
      id: String(walletTx.id),
      wallet_tx_id: String(walletTx.id),
      user_id: String(params.userProfile.id),
      canonical_user_id: canonicalUserId,
      account_id: String(selfAccount.id),
      account_type: accountType,
      account_label: accountType === "live_funded" ? "Funded Account" : "Self Capital",
      tx_type: "deposit",
      provider: "nowpayments",
      payment_id: paymentId,
      provider_payment_id: paymentId,
      order_id: orderId,
      amount,
      price_amount: amount,
      pay_amount: payAmount,
      pay_currency: payCurrency,
      currency: "USDT",
      network: payCurrency.toUpperCase(),
      payment_method: payCurrency.toUpperCase(),
      tx_hash: `NOWPAYMENTS:${paymentId}`,
      wallet_address: payAddress || "",
      package_name: pkgName,
      notes: `${pkgName} | Order: ${orderId}`,
      status: statusNorm.normalizedStatus,
      provider_status: statusNorm.providerStatus,
      db_status: statusNorm.gatewayStatus,
      created_at: createdAtIso,
      created_at_iso: createdAtIso,
      createdAt: new Date(createdAtIso).getTime(),
    };

    return {
      ok: true,
      invoice: inv,
      walletTransaction: walletTx,
      deposit: depositRecord,
      payment: {
        payment_id: paymentId,
        provider_payment_id: paymentId,
        provider: "nowpayments",
        order_id: orderId,
        account_type: accountType,
        payment_status: statusNorm.gatewayStatus,
        provider_status: statusNorm.providerStatus,
        status: statusNorm.normalizedStatus,
        price_amount: amount,
        price_currency: "usd",
        pay_currency: payCurrency,
        pay_amount: payAmount,
        pay_address: payAddress,
        invoice_url: livePayment?.invoice_url || null,
        is_live_invoice: Boolean(livePayment),
        bonus_code: cleanBonus,
        wallet_tx_id: String(walletTx.id),
        created_at: createdAtIso,
      },
      configured: Boolean(apiKey),
    };
  });
}

export async function processNowPaymentsWebhookOrStatusAtomic(
  runTx: SqlTransactionRunner,
  params: {
    payload: Record<string, any>;
    signatureHeader?: string | null;
    ipnSecret?: string | null;
    requireValidSignature?: boolean;
  }
) {
  const ipnSecret = String(params.ipnSecret || "").trim();
  const sigHeader = String(params.signatureHeader || "").trim();
  if (params.requireValidSignature) {
    if (!ipnSecret) {
      console.error("[NOWPayments IPN] Missing NOWPAYMENTS_IPN_SECRET / NOWPAYMENTS_IPN_SECRET_KEY");
      throw new LedgerBusinessError(
        503,
        "NOWPAYMENTS_IPN_SECRET_MISSING",
        "NOWPayments IPN secret is not configured on the server."
      );
    }
    if (!sigHeader) {
      console.error("[NOWPayments IPN] Missing x-nowpayments-sig header");
      throw new LedgerBusinessError(401, "MISSING_IPN_SIGNATURE", "Missing x-nowpayments-sig header.");
    }
    const valid = await verifyNowPaymentsHmacSha512(params.payload, sigHeader, ipnSecret);
    if (!valid) {
      console.error("[NOWPayments IPN] Signature mismatch", {
        payment_id: params.payload?.payment_id || null,
        order_id: params.payload?.order_id || null,
      });
      throw new LedgerBusinessError(401, "INVALID_IPN_SIGNATURE", "Invalid NOWPayments HMAC-SHA512 signature.");
    }
  }

  const paymentId = String(params.payload.payment_id || params.payload.provider_payment_id || "").trim();
  const orderId = String(params.payload.order_id || "").trim();
  const statusNorm = normalizeNowPaymentsStatus(params.payload.payment_status);

  if (!paymentId && !orderId) {
    throw new LedgerBusinessError(400, "MISSING_PAYMENT_REF", "payment_id or order_id is required.");
  }

  return runTx(async (q) => {
    const invRows = await q(
      `SELECT * FROM nowpayments_invoices
       WHERE ($1 <> '' AND (payment_id = $1 OR provider_payment_id = $1))
          OR ($2 <> '' AND order_id = $2)
       LIMIT 1 FOR UPDATE`,
      [paymentId, orderId]
    ).catch(async () =>
      q(
        `SELECT * FROM nowpayments_invoices
         WHERE ($1 <> '' AND payment_id = $1) OR ($2 <> '' AND order_id = $2)
         LIMIT 1 FOR UPDATE`,
        [paymentId, orderId]
      )
    );
    const inv = invRows[0];
    if (!inv) {
      console.warn("[NOWPayments IPN] Invoice not found", { paymentId, orderId });
      return {
        ok: true,
        found: false,
        status: statusNorm.normalizedStatus,
        providerStatus: statusNorm.providerStatus,
      };
    }

    const currentStatusNorm = normalizeNowPaymentsStatus(inv.status || inv.payment_status);
    // Guard terminal states: never downgrade success -> pending/failed, and never promote failed -> success
    const nextNormalizedStatus =
      currentStatusNorm.isFinished
        ? "success"
        : currentStatusNorm.isFailed
        ? "failed"
        : statusNorm.normalizedStatus;
    const nextGatewayStatus =
      currentStatusNorm.isFinished
        ? "finished"
        : currentStatusNorm.isFailed
        ? currentStatusNorm.gatewayStatus
        : statusNorm.gatewayStatus;
    const nextProviderStatus =
      currentStatusNorm.isFinished
        ? "finished"
        : statusNorm.providerStatus;

    await q(
      `UPDATE nowpayments_invoices
       SET payment_status = $1,
           provider_status = $2,
           status = $3,
           provider_payment_id = COALESCE(NULLIF($4, ''), provider_payment_id, payment_id),
           last_ipn_payload = $5::jsonb,
           credited_at = CASE WHEN $3 = 'success' THEN COALESCE(credited_at, NOW()) ELSE credited_at END,
           updated_at = NOW()
       WHERE id = $6::uuid`,
      [
        nextGatewayStatus,
        nextProviderStatus,
        nextNormalizedStatus,
        paymentId,
        JSON.stringify(params.payload),
        inv.id,
      ]
    ).catch(async () =>
      q(
        `UPDATE nowpayments_invoices
         SET payment_status = $1,
             last_ipn_payload = $2::jsonb,
             updated_at = NOW()
         WHERE id = $3::uuid`,
        [nextGatewayStatus, JSON.stringify(params.payload), inv.id]
      )
    );

    let credited = false;
    let updatedBalance: number | null = null;
    let bonusCredited: number = 0;
    let affiliateCommissions: any[] = [];

    if (statusNorm.isFinished && !currentStatusNorm.isFinished && !currentStatusNorm.isFailed) {
      let creditAmount = roundMoney2(Number(inv.price_amount ?? 0));
      let didTransition = false;

      if (inv.wallet_tx_id) {
        const transitioned = await q(
          `UPDATE wallet_transactions
           SET status = 'completed', updated_at = NOW()
           WHERE id = $1::uuid
             AND LOWER(status) NOT IN ('completed', 'success', 'finished', 'failed', 'cancelled')
           RETURNING *`,
          [inv.wallet_tx_id]
        );
        if (transitioned[0]) {
          didTransition = true;
          creditAmount = roundMoney2(Number(transitioned[0].amount || inv.price_amount));
        }
      } else {
        didTransition = true;
      }

      if (didTransition) {
        credited = true;
        const isFundedOrder =
          String(inv.account_type || "").toLowerCase() === "live_funded" ||
          String(inv.account_type || "").toLowerCase() === "funded";

        if (!isFundedOrder) {
          const scRows = await q(
            `UPDATE trading_accounts
             SET balance = balance + $1, updated_at = NOW()
             WHERE user_id = $2::uuid AND account_type = 'self_capital'
             RETURNING id, balance, legacy_account_id`,
            [creditAmount, inv.user_id]
          );
          if (scRows[0]) {
            updatedBalance = roundMoney2(Number(scRows[0].balance));
            await q(
              `UPDATE self_funded_accounts
               SET balance = $1, equity = $1, updated_at = NOW()
               WHERE user_id = $2`,
              [updatedBalance, inv.legacy_user_id || String(inv.user_id)]
            );
            await q(
              `UPDATE user_profiles
               SET self_balance = $1, balance = $1, updated_at = NOW()
               WHERE id = $2`,
              [updatedBalance, inv.legacy_user_id || String(inv.user_id)]
            );
          }
        }

        if (inv.wallet_tx_id) {
          await q(
            `UPDATE deposits
             SET status = 'completed', completed_at = NOW()
             WHERE id = $1 AND LOWER(status) NOT IN ('completed', 'success', 'finished')`,
            [String(inv.wallet_tx_id)]
          ).catch(() => {});
        }

        // Apply BFT100 bonus atomically if attached & eligible
        if (
          inv.bonus_code &&
          String(inv.bonus_code).toUpperCase() === "BFT100" &&
          creditAmount >= BFT_BONUS_RULES.BFT100.minDepositUsd
        ) {
          const bRes = await applyBonusCreditTx(q, {
            canonicalUserId: String(inv.user_id),
            legacyUserId: String(inv.legacy_user_id || ""),
            bonusCode: "BFT100",
            depositAmount: creditAmount,
            referenceId: String(inv.order_id),
          });
          bonusCredited = bRes?.bonusAmount || 0;
        }

        // Trigger 3-tier affiliate commission (10% / 5% / 8%) strictly ONCE on transition to success
        if (creditAmount > 0) {
          affiliateCommissions = await creditThreeTierAffiliateCommissionsTx(q, {
            sourceUserId: String(inv.user_id),
            sourceLegacyUserId: String(inv.legacy_user_id || ""),
            sourceTxId: inv.wallet_tx_id ? String(inv.wallet_tx_id) : null,
            baseAmount: creditAmount,
            reasonLabel: isFundedOrder ? "funded purchase" : "deposit",
            referenceId: String(inv.order_id || paymentId),
          }).catch((err) => {
            console.error("[NOWPayments IPN] Affiliate commission error:", err?.message || err);
            return [];
          });
        }
      }
    } else if (statusNorm.isFailed && !currentStatusNorm.isFinished && inv.wallet_tx_id) {
      await q(
        `UPDATE wallet_transactions
         SET status = 'failed', updated_at = NOW()
         WHERE id = $1::uuid
           AND LOWER(status) NOT IN ('completed', 'success', 'finished')`,
        [inv.wallet_tx_id]
      );
      await q(
        `UPDATE deposits
         SET status = 'failed'
         WHERE id = $1
           AND LOWER(status) NOT IN ('completed', 'success', 'finished')`,
        [String(inv.wallet_tx_id)]
      ).catch(() => {});
    }

    return {
      ok: true,
      found: true,
      credited,
      updatedBalance,
      bonusCredited,
      affiliateCommissionsCount: affiliateCommissions.length,
      status: nextNormalizedStatus,
      gatewayStatus: nextGatewayStatus,
      providerStatus: nextProviderStatus,
      walletTxId: inv.wallet_tx_id ? String(inv.wallet_tx_id) : null,
      orderId: String(inv.order_id),
      paymentId: String(inv.provider_payment_id || inv.payment_id || paymentId),
    };
  });
}

/**
 * Server-side sync fallback for delayed NOWPayments webhooks.
 * Queries up to 10 recent `pending` live invoices for a user (last 72h),
 * fetches live status from NOWPayments API with short timeouts, and settles
 * atomically via `processNowPaymentsWebhookOrStatusAtomic`.
 */
export async function syncPendingNowPaymentsDepositsForUser(
  runQuery: SqlQueryFn,
  runTx: SqlTransactionRunner,
  userProfile: Record<string, any>,
  apiKey?: string | null,
  apiBaseUrl: string = "https://api.nowpayments.io/v1"
): Promise<{
  syncedCount: number;
  updatedCount: number;
  creditedCount: number;
  errors: string[];
}> {
  const cleanKey = String(apiKey || "").trim();
  if (!cleanKey) {
    return { syncedCount: 0, updatedCount: 0, creditedCount: 0, errors: [] };
  }

  const pendingRows = await runQuery(
    `SELECT id, payment_id, provider_payment_id, order_id, payment_status, status
     FROM nowpayments_invoices
     WHERE (legacy_user_id = $1 OR user_id IN (SELECT id FROM users WHERE LOWER(email) = LOWER($2)))
       AND is_live_invoice = TRUE
       AND LOWER(COALESCE(payment_status, 'waiting')) NOT IN ('finished', 'failed', 'expired', 'refunded')
       AND payment_id IS NOT NULL
       AND payment_id NOT LIKE 'PENDING-%'
       AND created_at >= NOW() - INTERVAL '72 hours'
     ORDER BY created_at DESC
     LIMIT 10`,
    [String(userProfile.id || ""), String(userProfile.email || "")]
  ).catch(() => []);

  if (pendingRows.length === 0) {
    return { syncedCount: 0, updatedCount: 0, creditedCount: 0, errors: [] };
  }

  const baseUrl = apiBaseUrl.replace(/\/+$/, "");
  let updatedCount = 0;
  let creditedCount = 0;
  const errors: string[] = [];

  await Promise.allSettled(
    pendingRows.map(async (inv) => {
      const pid = String(inv.provider_payment_id || inv.payment_id || "").trim();
      if (!pid) return;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(`${baseUrl}/payment/${encodeURIComponent(pid)}`, {
          headers: { "x-api-key": cleanKey },
          signal: controller.signal,
        });
        if (!res.ok) {
          errors.push(`${pid}: HTTP ${res.status}`);
          return;
        }
        const npData = await res.json();
        const prevNorm = normalizeNowPaymentsStatus(inv.status || inv.payment_status).normalizedStatus;
        const settled = await processNowPaymentsWebhookOrStatusAtomic(runTx, {
          payload: npData,
          requireValidSignature: false,
        });
        if (settled.credited) creditedCount += 1;
        if (settled.status !== prevNorm || settled.credited) {
          updatedCount += 1;
        }
      } catch (err: any) {
        errors.push(`${pid}: ${err?.message || "timeout"}`);
      } finally {
        clearTimeout(timer);
      }
    })
  );

  return {
    syncedCount: pendingRows.length,
    updatedCount,
    creditedCount,
    errors,
  };
}

// ============================================================================
// 3. Atomic Trades + Strict Live Funded Rules + Drawdown Metrics
// ============================================================================

export async function openTradeAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: Record<string, any>;
    tradeId?: string | null;
    accountId: string;
    accountTier?: string | null;
    asset: string;
    direction: "CALL" | "PUT";
    strikePrice: number;
    investment: number;
    payoutPercentage: number;
    durationSeconds: number;
    isPending?: boolean;
  }
) {
  const stake = roundMoney2(Number(params.investment));
  const durationSec = Math.floor(Number(params.durationSeconds || 30));
  const payoutPct = Math.max(1, Math.min(200, Number(params.payoutPercentage || 92)));
  const direction = params.direction === "CALL" ? "CALL" : "PUT";
  const strike = Number(params.strikePrice);
  const symbol = String(params.asset || "EUR/USD").trim().toUpperCase();

  if (!Number.isFinite(stake) || stake <= 0) {
    throw new LedgerBusinessError(400, "INVALID_STAKE", "Investment stake must be greater than $0.00.");
  }
  if (!Number.isFinite(durationSec) || durationSec < 5) {
    throw new LedgerBusinessError(400, "INVALID_DURATION", "Minimum trade duration is 5 seconds.");
  }
  if (!Number.isFinite(strike) || strike <= 0) {
    throw new LedgerBusinessError(400, "INVALID_PRICE", "Invalid entry price.");
  }

  const accHint = String(params.accountTier || params.accountId || "").toLowerCase();
  const mappedAccountType: "demo" | "self_capital" | "live_funded" =
    accHint.includes("demo")
      ? "demo"
      : accHint.includes("self") || accHint.includes("personal") || String(params.accountId).startsWith("BFT-LIVE")
      ? "self_capital"
      : "live_funded";

  const legacyTradeId = params.tradeId
    ? String(params.tradeId).trim()
    : `TRD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const legacyUserId = String(params.userProfile.id);

    // Idempotency guard
    const existing = await q(
      "SELECT * FROM trades WHERE legacy_trade_id = $1 AND user_id = $2::uuid LIMIT 1",
      [legacyTradeId, canonicalUserId]
    );
    if (existing[0]) {
      return {
        ok: true,
        alreadyRecorded: true,
        trade: existing[0],
        resolvedAccountId: params.accountId,
        accountBalance: null,
        drawdown: { dailyDrawdownPct: 0, overallDrawdownPct: 0 },
      };
    }

    const tradingAccount = await ensureCanonicalTradingAccount(q, {
      canonicalUserId,
      legacyUserId,
      accountId: params.accountId,
      accountType: mappedAccountType,
    });
    if (!tradingAccount) {
      throw new LedgerBusinessError(404, "ACCOUNT_NOT_FOUND", "Trading account not found.");
    }

    const curBal = roundMoney2(Number(tradingAccount.balance ?? 0));
    const initBal = roundMoney2(Number(tradingAccount.initial_balance ?? curBal));
    const acctType = String(tradingAccount.account_type) as "demo" | "self_capital" | "live_funded";

    // Strict rule enforcement for `live_funded` accounts
    if (acctType === "live_funded") {
      const openRows = await q(
        `SELECT asset_symbol, direction, stake_amount
         FROM trades
         WHERE account_id = $1::uuid AND status IN ('open', 'pending')`,
        [tradingAccount.id]
      );
      const lastSettledRows = await q(
        `SELECT status, stake_amount
         FROM trades
         WHERE account_id = $1::uuid AND status IN ('won', 'lost', 'draw', 'breached')
         ORDER BY closed_at DESC NULLS LAST, opened_at DESC
         LIMIT 1`,
        [tradingAccount.id]
      );
      const check = evaluateLiveFundedOrderRules({
        accountStatus: String(tradingAccount.status || "active"),
        initialBalance: initBal,
        currentBalance: curBal,
        assetSymbol: symbol,
        direction,
        stakeAmount: stake,
        durationSeconds: durationSec,
        openTrades: openRows.map((r) => ({
          assetSymbol: String(r.asset_symbol),
          direction: r.direction === "CALL" ? "CALL" : "PUT",
          stakeAmount: Number(r.stake_amount),
        })),
        lastSettledTrade: lastSettledRows[0]
          ? {
              status: String(lastSettledRows[0].status),
              stakeAmount: Number(lastSettledRows[0].stake_amount),
            }
          : null,
      });
      if (!check.allowed) {
        throw new LedgerBusinessError(400, check.code || "FUNDED_RULE_VIOLATION", check.error || "Trade rejected by funded account rules.");
      }
    } else if (curBal < stake) {
      throw new LedgerBusinessError(
        400,
        "INSUFFICIENT_BALANCE",
        `Insufficient balance ($${curBal.toFixed(2)}) for $${stake.toFixed(2)} trade.`
      );
    }

    // Atomic balance deduction with balance >= stake guard
    const deducted = await q(
      `UPDATE trading_accounts
       SET balance = balance - $1, updated_at = NOW()
       WHERE id = $2::uuid AND balance >= $1 AND status = 'active'
       RETURNING balance`,
      [stake, tradingAccount.id]
    );
    if (!deducted[0]) {
      throw new LedgerBusinessError(
        400,
        "INSUFFICIENT_BALANCE",
        "Unable to place trade: insufficient active account balance."
      );
    }
    const newBalance = roundMoney2(Number(deducted[0].balance));
    const resolvedLegacyAccountId = String(tradingAccount.legacy_account_id || tradingAccount.id);

    // Sync legacy account mirror + user_profiles
    if (acctType === "demo") {
      await q("UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2", [
        newBalance,
        legacyUserId,
      ]);
      await q("UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2", [
        newBalance,
        legacyUserId,
      ]);
    } else if (acctType === "self_capital") {
      await q(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
        [newBalance, legacyUserId]
      );
      await q(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [newBalance, legacyUserId]
      );
    } else {
      await q(
        `UPDATE funded_accounts
         SET balance = $1, equity = $1, trades_count = COALESCE(trades_count, 0) + 1, updated_at = NOW()
         WHERE id = $2 AND user_id = $3`,
        [newBalance, resolvedLegacyAccountId, legacyUserId]
      );
      await q("UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2", [
        newBalance,
        legacyUserId,
      ]);
    }

    const potentialPayout = roundMoney2(stake + stake * (payoutPct / 100));
    const tradeRows = await q(
      `INSERT INTO trades (
        account_id, user_id, asset_symbol, direction, stake_amount, payout_rate,
        potential_payout, entry_price, duration_seconds, is_pending, status,
        profit_loss, opened_at, expires_at, legacy_trade_id
      ) VALUES (
        $1::uuid, $2::uuid, $3, $4, $5, $6,
        $7, $8, $9::int, $10, $11,
        0, NOW(), NOW() + ($9::int * interval '1 second'), $12
      ) RETURNING *`,
      [
        tradingAccount.id,
        canonicalUserId,
        symbol,
        direction,
        stake,
        roundMoney2(payoutPct / 100),
        potentialPayout,
        strike,
        durationSec,
        Boolean(params.isPending),
        params.isPending ? "pending" : "open",
        legacyTradeId,
      ]
    );
    const tradeRow = tradeRows[0];

    // Mirror into legacy trade_history for backward compatibility
    const legacyAcctType = acctType === "self_capital" ? "self_funded" : acctType === "live_funded" ? "funded" : "demo";
    await q(
      `INSERT INTO trade_history (
        id, user_id, account_type, account_id, symbol, direction,
        stake_amount, payout_amount, profit_loss, duration_seconds,
        outcome, breach_flag, opened_at, strike_price, payout_percentage
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0, 0, $8, 'active', FALSE, NOW(), $9, $10)
      ON CONFLICT (id) DO NOTHING`,
      [
        legacyTradeId,
        legacyUserId,
        legacyAcctType,
        resolvedLegacyAccountId,
        symbol,
        direction,
        stake,
        durationSec,
        strike,
        payoutPct,
      ]
    ).catch(() => {});

    // Compute clean drawdown snapshot
    const ddLossRows = await q(
      `SELECT COALESCE(SUM(ABS(profit_loss)), 0) AS loss_today
       FROM trades
       WHERE account_id = $1::uuid
         AND status IN ('lost', 'breached')
         AND closed_at >= DATE_TRUNC('day', NOW())`,
      [tradingAccount.id]
    );
    const drawdown = computeDrawdownMetrics({
      initialBalance: initBal,
      currentBalance: newBalance,
      dailyRealizedLoss: Number(ddLossRows[0]?.loss_today ?? 0),
    });

    return {
      ok: true,
      alreadyRecorded: false,
      trade: {
        ...tradeRow,
        id: legacyTradeId,
        canonicalId: String(tradeRow.id),
        accountId: resolvedLegacyAccountId,
        accountType: acctType,
        asset: symbol,
        strikePrice: strike,
        investment: stake,
        payoutPercentage: payoutPct,
        durationSeconds: durationSec,
        status: tradeRow.status,
      },
      resolvedAccountId: resolvedLegacyAccountId,
      accountBalance: newBalance,
      drawdown,
    };
  });
}

export async function settleTradeAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: Record<string, any>;
    tradeId: string;
    closePrice: number;
    statusOverride?: string;
  }
) {
  const cleanId = String(params.tradeId || "").trim();
  const closePrice = Number(params.closePrice);
  if (!cleanId) {
    throw new LedgerBusinessError(400, "MISSING_TRADE_ID", "Trade ID is required.");
  }

  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const legacyUserId = String(params.userProfile.id);

    const rows = isValidUuid(cleanId)
      ? await q(
          "SELECT * FROM trades WHERE (id = $1::uuid OR legacy_trade_id = $1) AND user_id = $2::uuid LIMIT 1 FOR UPDATE",
          [cleanId, canonicalUserId]
        )
      : await q(
          "SELECT * FROM trades WHERE legacy_trade_id = $1 AND user_id = $2::uuid LIMIT 1 FOR UPDATE",
          [cleanId, canonicalUserId]
        );

    const trade = rows[0];
    if (!trade) {
      throw new LedgerBusinessError(404, "TRADE_NOT_FOUND", `Trade ${cleanId} not found.`);
    }

    if (trade.status !== "open" && trade.status !== "pending") {
      return {
        ok: true,
        alreadySettled: true,
        trade,
        accountBalance: null,
        affiliateCommissions: [],
        drawdown: null,
      };
    }

    const stake = roundMoney2(Number(trade.stake_amount));
    const entry = Number(trade.entry_price);
    const payoutRate = Number(trade.payout_rate || 0.92);
    const override = params.statusOverride ? String(params.statusOverride).toLowerCase() : "";

    let outcome: "won" | "lost" | "draw" | "breached" | "cancelled";
    if (["won", "lost", "draw", "breached", "cancelled"].includes(override)) {
      outcome = override as typeof outcome;
    } else if (override === "tie") {
      outcome = "draw";
    } else if (Math.abs(closePrice - entry) < 1e-9) {
      outcome = "draw";
    } else if (trade.direction === "CALL") {
      outcome = closePrice > entry ? "won" : "lost";
    } else {
      outcome = closePrice < entry ? "won" : "lost";
    }

    const credit =
      outcome === "won"
        ? roundMoney2(stake + stake * payoutRate)
        : outcome === "draw" || outcome === "cancelled"
        ? stake
        : 0;
    const profitLoss =
      outcome === "won"
        ? roundMoney2(stake * payoutRate)
        : outcome === "draw" || outcome === "cancelled"
        ? 0
        : -stake;

    const updatedTradeRows = await q(
      `UPDATE trades
       SET status = $1, exit_price = $2, profit_loss = $3, closed_at = NOW()
       WHERE id = $4::uuid AND status IN ('open', 'pending')
       RETURNING *`,
      [outcome, closePrice, profitLoss, trade.id]
    );
    const settledTrade = updatedTradeRows[0];
    if (!settledTrade) {
      throw new LedgerBusinessError(409, "ALREADY_SETTLED", "Trade was already settled.");
    }

    // Update trading_accounts balance atomically
    const acctRows = await q(
      `UPDATE trading_accounts
       SET balance = balance + $1, updated_at = NOW()
       WHERE id = $2::uuid
       RETURNING *`,
      [credit, trade.account_id]
    );
    const ta = acctRows[0];
    const newBalance = ta ? roundMoney2(Number(ta.balance)) : null;
    const acctType = ta ? String(ta.account_type) : "self_capital";
    const resolvedLegacyAccountId = ta ? String(ta.legacy_account_id || ta.id) : "";

    // Evaluate real-time drawdown breach for live_funded accounts
    let drawdown: ReturnType<typeof computeDrawdownMetrics> | null = null;
    if (ta) {
      const ddLossRows = await q(
        `SELECT COALESCE(SUM(ABS(profit_loss)), 0) AS loss_today
         FROM trades
         WHERE account_id = $1::uuid
           AND status IN ('lost', 'breached')
           AND closed_at >= DATE_TRUNC('day', NOW())`,
        [ta.id]
      );
      drawdown = computeDrawdownMetrics({
        initialBalance: Number(ta.initial_balance ?? 0),
        currentBalance: Number(ta.balance ?? 0),
        dailyRealizedLoss: Number(ddLossRows[0]?.loss_today ?? 0),
      });

      if (acctType === "live_funded" && (drawdown.dailyBreached || drawdown.overallBreached)) {
        await q(
          `UPDATE trading_accounts
           SET status = 'breached', breach_reason = $1, updated_at = NOW()
           WHERE id = $2::uuid`,
          [drawdown.breachReason, ta.id]
        );
        await q(
          `UPDATE funded_accounts
           SET status = 'breached', breach_reason = $1, breached_at = COALESCE(breached_at, NOW()), updated_at = NOW()
           WHERE id = $2 AND user_id = $3`,
          [drawdown.breachReason, resolvedLegacyAccountId, legacyUserId]
        );
      }

      if (acctType === "demo") {
        await q("UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2", [
          newBalance,
          legacyUserId,
        ]);
        await q("UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2", [
          newBalance,
          legacyUserId,
        ]);
      } else if (acctType === "self_capital") {
        await q(
          "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
          [newBalance, legacyUserId]
        );
        await q(
          "UPDATE user_profiles SET self_balance = $1, balance = $1, current_turnover = COALESCE(current_turnover, 0) + $2, updated_at = NOW() WHERE id = $3",
          [newBalance, stake, legacyUserId]
        );
      } else {
        await q(
          "UPDATE funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3",
          [newBalance, resolvedLegacyAccountId, legacyUserId]
        );
        await q("UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2", [
          newBalance,
          legacyUserId,
        ]);
      }
    }

    // Mirror to trade_history
    await q(
      `UPDATE trade_history
       SET outcome = $1, close_price = $2, payout_amount = $3, profit_loss = $4, closed_at = NOW()
       WHERE id = $5 AND user_id = $6`,
      [outcome, closePrice, credit, profitLoss, String(trade.legacy_trade_id || cleanId), legacyUserId]
    ).catch(() => {});

    // Log trade PnL in wallet_transactions when non-demo & non-zero amount
    let pnlWalletTx: Record<string, any> | null = null;
    if (acctType !== "demo" && Math.abs(profitLoss) > 0) {
      const wt = await q(
        `INSERT INTO wallet_transactions (
          user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
          account_type, legacy_user_id, created_at, updated_at
        ) VALUES (
          $1::uuid, $2::uuid, 'trade_pnl', 'TRADING', $3, $4, 'completed', $5,
          $6, $7, NOW(), NOW()
        ) RETURNING id`,
        [
          canonicalUserId,
          trade.account_id,
          String(trade.legacy_trade_id || cleanId),
          Math.abs(profitLoss),
          `${outcome.toUpperCase()} ${trade.asset_symbol} (${profitLoss >= 0 ? "+" : ""}$${profitLoss.toFixed(2)})`,
          acctType,
          legacyUserId,
        ]
      );
      pnlWalletTx = wt[0] || null;
    }

    // Credit 3-tier affiliate commissions (10% / 5% / 8%) on settled live self_capital turnover
    let affiliateCommissions: any[] = [];
    if (acctType === "self_capital" && stake > 0) {
      affiliateCommissions = await creditThreeTierAffiliateCommissionsTx(q, {
        sourceUserId: canonicalUserId,
        sourceLegacyUserId: legacyUserId,
        sourceEmail: String(params.userProfile.email || ""),
        sourceTxId: pnlWalletTx?.id || null,
        baseAmount: stake,
        reasonLabel: "trade turnover",
        referenceId: String(trade.legacy_trade_id || cleanId),
      }).catch(() => []);
    }

    return {
      ok: true,
      alreadySettled: false,
      trade: {
        ...settledTrade,
        id: String(settledTrade.legacy_trade_id || settledTrade.id),
        canonicalId: String(settledTrade.id),
        accountId: resolvedLegacyAccountId,
        accountType: acctType,
        asset: settledTrade.asset_symbol,
        strikePrice: Number(settledTrade.entry_price),
        closePrice: Number(settledTrade.exit_price),
        investment: stake,
        netPnl: profitLoss,
        payoutAmount: credit,
        status: outcome,
      },
      resolvedAccountId: resolvedLegacyAccountId,
      accountBalance: newBalance,
      drawdown,
      affiliateCommissions,
    };
  });
}

export async function listUserTradesFromNeon(
  runQuery: SqlQueryFn,
  userProfile: Record<string, any>,
  accountId?: string
) {
  const canonicalRows = await runQuery(
    `SELECT t.*, ta.account_type, ta.legacy_account_id
     FROM trades t
     JOIN users u ON u.id = t.user_id
     LEFT JOIN trading_accounts ta ON ta.id = t.account_id
     WHERE LOWER(u.email) = LOWER($1)
     ORDER BY t.opened_at DESC
     LIMIT 200`,
    [String(userProfile.email || "")]
  ).catch(() => []);

  const legacyRows = await runQuery(
    `SELECT * FROM trade_history WHERE user_id = $1 ORDER BY opened_at DESC LIMIT 200`,
    [String(userProfile.id || "")]
  ).catch(() => []);

  const seen = new Set<string>();
  const combined: any[] = [];

  for (const r of canonicalRows) {
    const id = String(r.legacy_trade_id || r.id);
    seen.add(id);
    const resolvedAcctId = String(r.legacy_account_id || r.account_id || "");
    if (accountId && resolvedAcctId !== accountId && String(r.account_id) !== accountId) {
      continue;
    }
    combined.push({
      id,
      canonicalId: String(r.id),
      accountId: resolvedAcctId,
      accountType: r.account_type || "self_capital",
      asset: r.asset_symbol,
      direction: r.direction,
      strikePrice: Number(r.entry_price ?? 0),
      closePrice: r.exit_price !== null && r.exit_price !== undefined ? Number(r.exit_price) : undefined,
      investment: Number(r.stake_amount ?? 0),
      payoutPercentage: Math.round(Number(r.payout_rate ?? 0.92) * 100),
      payoutAmount:
        r.status === "won"
          ? Number(r.potential_payout ?? 0)
          : r.status === "draw" || r.status === "cancelled"
          ? Number(r.stake_amount ?? 0)
          : 0,
      pnl: Number(r.profit_loss ?? 0),
      netPnl: Number(r.profit_loss ?? 0),
      durationSeconds: Number(r.duration_seconds ?? 30),
      status: r.status,
      breachReason: r.breach_reason || undefined,
      startTime: r.opened_at ? new Date(r.opened_at).getTime() : Date.now(),
      endTime: r.closed_at
        ? new Date(r.closed_at).getTime()
        : r.expires_at
        ? new Date(r.expires_at).getTime()
        : (r.opened_at ? new Date(r.opened_at).getTime() : Date.now()) + Number(r.duration_seconds ?? 30) * 1000,
    });
  }

  for (const r of legacyRows) {
    const id = String(r.id);
    if (seen.has(id)) continue;
    if (accountId && String(r.account_id) !== accountId) continue;
    combined.push({
      id,
      accountId: r.account_id,
      accountType: r.account_type,
      asset: r.symbol,
      direction: r.direction,
      strikePrice: Number(r.strike_price ?? 0),
      closePrice: r.close_price !== null && r.close_price !== undefined ? Number(r.close_price) : undefined,
      investment: Number(r.stake_amount ?? 0),
      payoutPercentage: Number(r.payout_percentage ?? 92),
      payoutAmount: Number(r.payout_amount ?? 0),
      pnl: Number(r.profit_loss ?? 0),
      netPnl: Number(r.profit_loss ?? 0),
      durationSeconds: Number(r.duration_seconds ?? 30),
      status: r.outcome === "active" ? "open" : r.outcome,
      breachFlag: Boolean(r.breach_flag),
      breachReason: r.breach_reason || undefined,
      startTime: r.opened_at ? new Date(r.opened_at).getTime() : Date.now(),
      endTime: r.closed_at
        ? new Date(r.closed_at).getTime()
        : (r.opened_at ? new Date(r.opened_at).getTime() : Date.now()) + Number(r.duration_seconds ?? 30) * 1000,
    });
  }

  combined.sort((a, b) => Number(b.startTime || 0) - Number(a.startTime || 0));
  return combined;
}

// ============================================================================
// 4. Atomic Withdrawals (`wallet_transactions` + `withdrawals` + 3-tier comm)
// ============================================================================

export async function createWithdrawalAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: Record<string, any>;
    accountId: string;
    accountTypeHint?: string;
    amount: number;
    walletAddress: string;
    twoFactorCode?: string | null;
  }
) {
  const amount = roundMoney2(Number(params.amount));
  const walletAddress = String(params.walletAddress || "").trim();
  if (!params.accountId || !Number.isFinite(amount) || amount <= 0 || !walletAddress) {
    throw new LedgerBusinessError(400, "INVALID_WITHDRAWAL", "Missing required withdrawal parameters.");
  }

  return runTx(async (q) => {
    const profileRows = await q("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1 FOR UPDATE", [
      params.userProfile.id,
    ]);
    const userProfile = profileRows[0] || params.userProfile;
    if (String(userProfile.kyc_status || "").toLowerCase() !== "verified") {
      throw new LedgerBusinessError(
        403,
        "KYC_REQUIRED",
        "Please complete KYC verification before withdrawing."
      );
    }

    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const legacyUserId = String(userProfile.id);

    // Enforce server-side 2FA using unified canonical state (`users` + `user_profiles`)
    const prof2faRows = await q(
      "SELECT is_2fa_enabled, totp_secret, updated_at FROM user_profiles WHERE id = $1 LIMIT 1",
      [legacyUserId]
    ).catch(() => []);
    const twoFaState = resolveAuthoritativeTwoFaFields(
      prof2faRows[0] || userProfile,
      canonicalUser
    );
    const twoFaSecret = String(
      canonicalUser.two_fa_secret || prof2faRows[0]?.totp_secret || userProfile.totp_secret || ""
    ).trim();
    if (twoFaState.two_fa_enabled && twoFaSecret) {
      const valid = await verifyTotpCode(String(params.twoFactorCode || ""), twoFaSecret, 1);
      if (!valid) {
        throw new LedgerBusinessError(
          400,
          "INVALID_2FA_CODE",
          "Valid 6-digit 2FA verification code required for withdrawal."
        );
      }
    }

    const hint = String(params.accountTypeHint || params.accountId || "").toLowerCase();
    const mappedType: "self_capital" | "live_funded" =
      hint.includes("self") || hint.includes("personal") || params.accountId.startsWith("BFT-LIVE")
        ? "self_capital"
        : "live_funded";

    const tradingAccount = await ensureCanonicalTradingAccount(q, {
      canonicalUserId,
      legacyUserId,
      accountId: params.accountId,
      accountType: mappedType,
    });
    if (!tradingAccount) {
      throw new LedgerBusinessError(404, "ACCOUNT_NOT_FOUND", "Withdrawal account not found.");
    }

    const deducted = await q(
      `UPDATE trading_accounts
       SET balance = balance - $1, updated_at = NOW()
       WHERE id = $2::uuid AND balance >= $1 AND status = 'active'
       RETURNING balance`,
      [amount, tradingAccount.id]
    );
    if (!deducted[0]) {
      throw new LedgerBusinessError(
        400,
        "INSUFFICIENT_BALANCE",
        `Insufficient balance ($${roundMoney2(Number(tradingAccount.balance ?? 0)).toFixed(2)}) for $${amount.toFixed(2)} withdrawal.`
      );
    }

    const updatedBalance = roundMoney2(Number(deducted[0].balance));
    const resolvedLegacyAcctId = String(tradingAccount.legacy_account_id || tradingAccount.id);

    if (mappedType === "self_capital") {
      await q(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
        [updatedBalance, legacyUserId]
      );
      await q(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, legacyUserId]
      );
    } else {
      await q(
        "UPDATE funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3",
        [updatedBalance, resolvedLegacyAcctId, legacyUserId]
      );
      await q("UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2", [
        updatedBalance,
        legacyUserId,
      ]);
    }

    // Authoritative `wallet_transactions` row
    const wtRows = await q(
      `INSERT INTO wallet_transactions (
        user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
        account_type, package_name, wallet_address, legacy_user_id, created_at, updated_at
      ) VALUES (
        $1::uuid, $2::uuid, 'withdrawal', 'TRC20', NULL, $3, 'pending', $4,
        $5, 'USDT TRC-20 Withdrawal', $6, $7, NOW(), NOW()
      ) RETURNING *`,
      [
        canonicalUserId,
        tradingAccount.id,
        amount,
        `Withdrawal request to ${walletAddress}`,
        mappedType,
        walletAddress,
        legacyUserId,
      ]
    );
    const walletTx = wtRows[0];
    const wdId = String(walletTx.id);

    // Mirror into `withdrawals` with matching ID
    const wdRows = await q(
      `INSERT INTO withdrawals (
        id, user_id, account_type, account_id, amount, currency,
        wallet_or_method, tx_hash, status, created_at
      ) VALUES ($1, $2, $3, $4, $5, 'USDT', $6, NULL, 'pending', NOW())
      RETURNING *`,
      [
        wdId,
        legacyUserId,
        mappedType === "self_capital" ? "self_funded" : "funded",
        resolvedLegacyAcctId,
        amount,
        walletAddress,
      ]
    );

    // 3-tier affiliate commissions on live_funded withdrawals
    let affiliateCommissions: any[] = [];
    if (mappedType === "live_funded") {
      affiliateCommissions = await creditThreeTierAffiliateCommissionsTx(q, {
        sourceUserId: canonicalUserId,
        sourceLegacyUserId: legacyUserId,
        sourceEmail: String(userProfile.email || ""),
        sourceTxId: wdId,
        baseAmount: amount,
        reasonLabel: "funded withdrawal",
        referenceId: wdId,
      }).catch(() => []);
    }

    await q(
      `INSERT INTO transaction_history (
        id, user_id, account_type, account_id, entry_type,
        amount, balance_after, reference_id, note, created_at
      ) VALUES ($1, $2, $3, $4, 'withdrawal', $5, $6, $7, $8, NOW())`,
      [
        `TX-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        legacyUserId,
        mappedType,
        resolvedLegacyAcctId,
        -Math.abs(amount),
        updatedBalance,
        wdId,
        `Withdrawal request to ${walletAddress}`,
      ]
    ).catch(() => {});

    return {
      ok: true,
      withdrawal: wdRows[0] || { id: wdId, status: "pending", amount },
      walletTransaction: walletTx,
      resolvedAccountId: resolvedLegacyAcctId,
      updatedBalance,
      affiliateCommissions,
    };
  });
}

// ============================================================================
// 5. Bonus Credits (`BFT100`, `bonus_history`, `wallet_transactions`)
// ============================================================================

async function applyBonusCreditTx(
  q: SqlQueryFn,
  params: {
    canonicalUserId: string;
    legacyUserId: string;
    bonusCode: string;
    depositAmount: number;
    referenceId?: string | null;
  }
) {
  const code = String(params.bonusCode || "").trim().toUpperCase();
  if (code !== "BFT100") return null;

  const profRows = await q(
    "SELECT id, has_used_bft100, bonus_balance FROM user_profiles WHERE id = $1 LIMIT 1 FOR UPDATE",
    [params.legacyUserId]
  );
  if (!profRows[0] || profRows[0].has_used_bft100) return null;

  const dep = roundMoney2(Number(params.depositAmount));
  if (dep < BFT_BONUS_RULES.BFT100.minDepositUsd) return null;

  const bonusAmount = roundMoney2(
    Math.min(dep * BFT_BONUS_RULES.BFT100.matchPct, BFT_BONUS_RULES.BFT100.maxBonusUsd)
  );
  const turnoverReq = roundMoney2(bonusAmount * BFT_BONUS_RULES.BFT100.turnoverMultiplier);

  const updated = await q(
    `UPDATE user_profiles
     SET bonus_balance = COALESCE(bonus_balance, 0) + $1,
         total_turnover_required = COALESCE(total_turnover_required, 0) + $2,
         has_used_bft100 = TRUE,
         updated_at = NOW()
     WHERE id = $3
     RETURNING bonus_balance, total_turnover_required`,
    [bonusAmount, turnoverReq, params.legacyUserId]
  );

  await q(
    `INSERT INTO bonus_history (
      user_id, legacy_user_id, bonus_code, deposit_amount, bonus_amount,
      turnover_required, status, reference_id, created_at
    ) VALUES ($1::uuid, $2, $3, $4, $5, $6, 'credited', $7, NOW())`,
    [
      params.canonicalUserId,
      params.legacyUserId,
      code,
      dep,
      bonusAmount,
      turnoverReq,
      params.referenceId || null,
    ]
  );

  await q(
    `INSERT INTO wallet_transactions (
      user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
      account_type, package_name, legacy_user_id, created_at, updated_at
    ) VALUES (
      $1::uuid, NULL, 'bonus', 'BONUS', $2, $3, 'completed', $4,
      'bonus', 'BFT100 100% Deposit Bonus', $5, NOW(), NOW()
    )`,
    [
      params.canonicalUserId,
      params.referenceId || `BFT100-${Date.now().toString(36).toUpperCase()}`,
      bonusAmount,
      `BFT100 100% bonus on $${dep.toFixed(2)} deposit (turnover req $${turnoverReq.toFixed(2)})`,
      params.legacyUserId,
    ]
  ).catch(() => {});

  return {
    bonusCode: code,
    bonusAmount,
    turnoverRequired: turnoverReq,
    newBonusBalance: roundMoney2(Number(updated[0]?.bonus_balance ?? bonusAmount)),
  };
}

export async function claimBonusAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: Record<string, any>;
    bonusCode: string;
    depositAmount: number;
  }
) {
  const code = String(params.bonusCode || "").trim().toUpperCase();
  if (code !== "BFT100") {
    throw new LedgerBusinessError(400, "INVALID_BONUS_CODE", `Bonus code "${code}" is not valid.`);
  }
  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const result = await applyBonusCreditTx(q, {
      canonicalUserId: String(canonicalUser.id),
      legacyUserId: String(params.userProfile.id),
      bonusCode: code,
      depositAmount: params.depositAmount,
    });
    if (!result) {
      throw new LedgerBusinessError(
        400,
        "BONUS_NOT_ELIGIBLE",
        "BFT100 bonus has already been claimed or deposit amount is below the $10 minimum."
      );
    }
    return { ok: true, ...result };
  });
}

// ============================================================================
// 6. Server-Side 2FA Management (`users.two_fa_enabled`, `users.two_fa_secret`, `two_fa_verified_at`)
// ============================================================================

export async function readAuthoritativeTwoFaStatus(
  runQuery: SqlQueryFn,
  userProfile: Record<string, any>
) {
  const profileId = String(userProfile?.id || "").trim();
  const email = String(userProfile?.email || "").trim().toLowerCase();
  const [profRows, canonicalRows] = await Promise.all([
    profileId
      ? runQuery("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1", [profileId]).catch(() => [])
      : Promise.resolve([]),
    email
      ? runQuery("SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1", [email]).catch(() => [])
      : Promise.resolve([]),
  ]);
  const prof = profRows[0] || userProfile;
  const canonical = canonicalRows[0] || null;
  const resolved = resolveAuthoritativeTwoFaFields(prof, canonical);

  // Opportunistic self-heal when `users` and `user_profiles` drifted
  const canonicalEnabled = Boolean(canonical?.two_fa_enabled);
  const profileEnabled = Boolean(prof?.is_2fa_enabled);
  if (canonical?.id && prof?.id && canonicalEnabled !== profileEnabled) {
    const syncSecret = String(canonical.two_fa_secret || prof.totp_secret || "").trim() || null;
    await runQuery(
      "UPDATE users SET two_fa_enabled = $1, two_fa_secret = COALESCE($2, two_fa_secret), updated_at = NOW() WHERE id = $3::uuid",
      [resolved.two_fa_enabled, syncSecret, canonical.id]
    ).catch(() => {});
    await runQuery(
      "UPDATE user_profiles SET is_2fa_enabled = $1, totp_secret = COALESCE($2, totp_secret), updated_at = NOW() WHERE id = $3",
      [resolved.two_fa_enabled, syncSecret, prof.id]
    ).catch(() => {});
  }

  return resolved;
}

export async function setupUser2faAtomic(
  runTx: SqlTransactionRunner,
  userProfile: Record<string, any>
) {
  const secret = generateBase32Secret(32);
  const emailLabel = encodeURIComponent(String(userProfile.email || "trader@bft.io").trim().toLowerCase());
  const otpauthUrl = `otpauth://totp/Binaryfundedtrader:${emailLabel}?secret=${secret}&issuer=Binaryfundedtrader`;

  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    const profRows = await q(
      "SELECT * FROM user_profiles WHERE id = $1 LIMIT 1",
      [userProfile.id]
    );
    const prof = profRows[0] || userProfile;
    await q(
      "UPDATE users SET two_fa_secret = $1, updated_at = NOW() WHERE id = $2::uuid",
      [secret, canonicalUser.id]
    );
    await q(
      "UPDATE user_profiles SET totp_secret = $1, updated_at = NOW() WHERE id = $2",
      [secret, userProfile.id]
    );
    const state = resolveAuthoritativeTwoFaFields(
      { ...prof, totp_secret: secret },
      { ...canonicalUser, two_fa_secret: secret }
    );
    return {
      ok: true,
      secret,
      otpauthUrl,
      otpauth_url: otpauthUrl,
      ...state,
    };
  });
}

export async function verifyAndEnable2faAtomic(
  runTx: SqlTransactionRunner,
  params: { userProfile: Record<string, any>; code: string }
) {
  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const profRows = await q(
      "SELECT totp_secret FROM user_profiles WHERE id = $1 LIMIT 1",
      [params.userProfile.id]
    );
    const secret = String(canonicalUser.two_fa_secret || profRows[0]?.totp_secret || "").trim();
    if (!secret) {
      throw new LedgerBusinessError(
        400,
        "2FA_NOT_INITIALIZED",
        "2FA secret not found. Please start 2FA setup first."
      );
    }
    const valid = await verifyTotpCode(params.code, secret, 1);
    if (!valid) {
      throw new LedgerBusinessError(
        400,
        "INVALID_2FA_CODE",
        "Invalid 6-digit verification code. Please check your authenticator app."
      );
    }
    const verifiedAtIso = new Date().toISOString();
    try {
      await q(
        "UPDATE users SET two_fa_enabled = TRUE, two_fa_secret = $1, two_fa_verified_at = $2::timestamptz, updated_at = NOW() WHERE id = $3::uuid",
        [secret, verifiedAtIso, canonicalUser.id]
      );
    } catch {
      await q(
        "UPDATE users SET two_fa_enabled = TRUE, two_fa_secret = $1, updated_at = NOW() WHERE id = $2::uuid",
        [secret, canonicalUser.id]
      );
    }
    try {
      await q(
        "UPDATE user_profiles SET is_2fa_enabled = TRUE, totp_secret = $1, two_fa_verified_at = $2::timestamptz, updated_at = NOW() WHERE id = $3",
        [secret, verifiedAtIso, params.userProfile.id]
      );
    } catch {
      await q(
        "UPDATE user_profiles SET is_2fa_enabled = TRUE, totp_secret = $1, updated_at = NOW() WHERE id = $2",
        [secret, params.userProfile.id]
      );
    }
    return {
      ok: true,
      two_fa_enabled: true,
      is2faEnabled: true,
      twoFactorEnabled: true,
      two_fa_configured: true,
      hasSecret: true,
      two_fa_verified_at: verifiedAtIso,
      twoFaVerifiedAt: verifiedAtIso,
    };
  });
}

export async function disableUser2faAtomic(
  runTx: SqlTransactionRunner,
  params: { userProfile: Record<string, any>; code?: string | null }
) {
  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const profRows = await q(
      "SELECT is_2fa_enabled, totp_secret, updated_at FROM user_profiles WHERE id = $1 LIMIT 1",
      [params.userProfile.id]
    );
    const state = resolveAuthoritativeTwoFaFields(profRows[0] || params.userProfile, canonicalUser);
    const secret = String(canonicalUser.two_fa_secret || profRows[0]?.totp_secret || "").trim();
    if (state.two_fa_enabled && secret && params.code) {
      const valid = await verifyTotpCode(params.code, secret, 1);
      if (!valid) {
        throw new LedgerBusinessError(400, "INVALID_2FA_CODE", "Invalid 2FA code.");
      }
    }
    try {
      await q(
        "UPDATE users SET two_fa_enabled = FALSE, two_fa_secret = NULL, two_fa_verified_at = NULL, updated_at = NOW() WHERE id = $1::uuid",
        [canonicalUser.id]
      );
    } catch {
      await q(
        "UPDATE users SET two_fa_enabled = FALSE, two_fa_secret = NULL, updated_at = NOW() WHERE id = $1::uuid",
        [canonicalUser.id]
      );
    }
    try {
      await q(
        "UPDATE user_profiles SET is_2fa_enabled = FALSE, totp_secret = NULL, two_fa_verified_at = NULL, updated_at = NOW() WHERE id = $1",
        [params.userProfile.id]
      );
    } catch {
      await q(
        "UPDATE user_profiles SET is_2fa_enabled = FALSE, totp_secret = NULL, updated_at = NOW() WHERE id = $1",
        [params.userProfile.id]
      );
    }
    return {
      ok: true,
      two_fa_enabled: false,
      is2faEnabled: false,
      twoFactorEnabled: false,
      two_fa_configured: false,
      hasSecret: false,
      two_fa_verified_at: null,
      twoFaVerifiedAt: null,
    };
  });
}

// ============================================================================
// 7. Unified Payment History (Deposits, Withdrawals, Plans, Bonus, Commissions)
// ============================================================================

export async function listUnifiedPaymentHistoryFromNeon(
  runQuery: SqlQueryFn,
  userProfile: Record<string, any>,
  filterType?: string
) {
  const email = String(userProfile.email || "").trim();
  const userId = String(userProfile.id || "").trim();

  const [walletTx, npInvoices, bonusRows, legacyTx] = await Promise.all([
    runQuery(
      `SELECT wt.*,
              npi.order_id,
              COALESCE(npi.provider_payment_id, npi.payment_id) AS provider_payment_id,
              COALESCE(NULLIF(LOWER(npi.provider), ''), CASE WHEN npi.id IS NOT NULL OR wt.tx_hash ILIKE 'NOWPAYMENTS:%' THEN 'nowpayments' ELSE NULL END) AS provider,
              npi.pay_currency,
              npi.pay_amount,
              npi.price_amount,
              COALESCE(npi.provider_status, npi.payment_status) AS provider_status
       FROM wallet_transactions wt
       LEFT JOIN users u ON u.id = wt.user_id
       LEFT JOIN nowpayments_invoices npi
         ON (npi.wallet_tx_id = wt.id OR (wt.tx_hash ILIKE 'NOWPAYMENTS:%' AND (npi.payment_id = SUBSTRING(wt.tx_hash FROM 13) OR npi.provider_payment_id = SUBSTRING(wt.tx_hash FROM 13))))
       WHERE wt.legacy_user_id = $1
          OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2))
       ORDER BY wt.created_at DESC
       LIMIT 200`,
      [userId, email]
    ).catch(() =>
      runQuery(
        `SELECT wt.*
         FROM wallet_transactions wt
         LEFT JOIN users u ON u.id = wt.user_id
         WHERE wt.legacy_user_id = $1 OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2))
         ORDER BY wt.created_at DESC
         LIMIT 200`,
        [userId, email]
      ).catch(() => [])
    ),
    runQuery(
      `SELECT npi.*, u.email AS user_email
       FROM nowpayments_invoices npi
       LEFT JOIN users u ON u.id = npi.user_id
       WHERE npi.legacy_user_id = $1
          OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2))
       ORDER BY npi.created_at DESC
       LIMIT 200`,
      [userId, email]
    ).catch(() => []),
    runQuery(
      `SELECT bh.*
       FROM bonus_history bh
       LEFT JOIN users u ON u.id = bh.user_id
       WHERE bh.legacy_user_id = $1 OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2))
       ORDER BY bh.created_at DESC
       LIMIT 50`,
      [userId, email]
    ).catch(() => []),
    runQuery(
      `SELECT * FROM transaction_history WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200`,
      [userId]
    ).catch(() => []),
  ]);

  const seen = new Set<string>();
  const seenOrderIds = new Set<string>();
  const seenPaymentIds = new Set<string>();
  const items: any[] = [];

  for (const w of walletTx) {
    const key = String(w.id);
    seen.add(key);
    const norm = normalizeUnifiedPaymentRow(w);
    if (norm.order_id) seenOrderIds.add(String(norm.order_id));
    if (norm.provider_payment_id) seenPaymentIds.add(String(norm.provider_payment_id));
    items.push(norm);
  }
  for (const inv of npInvoices) {
    const invWalletTxId = inv.wallet_tx_id ? String(inv.wallet_tx_id) : "";
    const invOrderId = inv.order_id ? String(inv.order_id) : "";
    const invPaymentId = String(inv.provider_payment_id || inv.payment_id || "");
    if (
      (invWalletTxId && seen.has(invWalletTxId)) ||
      (invOrderId && seenOrderIds.has(invOrderId)) ||
      (invPaymentId && seenPaymentIds.has(invPaymentId)) ||
      seen.has(String(inv.id))
    ) {
      continue;
    }
    seen.add(String(inv.id));
    if (invOrderId) seenOrderIds.add(invOrderId);
    if (invPaymentId) seenPaymentIds.add(invPaymentId);
    items.push(
      normalizeUnifiedPaymentRow({
        id: invWalletTxId || String(inv.id),
        tx_type: "deposit",
        provider: "nowpayments",
        amount: inv.price_amount,
        price_amount: inv.price_amount,
        pay_amount: inv.pay_amount,
        pay_currency: inv.pay_currency,
        currency: inv.price_currency || "USD",
        network: String(inv.pay_currency || "USDTTRC20").toUpperCase(),
        tx_hash: invPaymentId ? `NOWPAYMENTS:${invPaymentId}` : null,
        provider_payment_id: invPaymentId || null,
        payment_id: invPaymentId || null,
        order_id: invOrderId || null,
        provider_status: inv.provider_status || inv.payment_status || "waiting",
        wallet_address: inv.pay_address || null,
        account_type: inv.account_type || "self_capital",
        account_id: inv.account_id || null,
        package_name: inv.package_name || null,
        notes: inv.package_name || (invOrderId ? `Order: ${invOrderId}` : ""),
        status: inv.status || inv.payment_status || "pending",
        created_at: inv.created_at,
      })
    );
  }
  for (const b of bonusRows) {
    const ref = String(b.reference_id || b.id);
    if (seen.has(ref)) continue;
    items.push(
      normalizeUnifiedPaymentRow({
        id: String(b.id),
        tx_type: "bonus",
        amount: b.bonus_amount,
        network: "BONUS",
        tx_hash: b.bonus_code,
        notes: `${b.bonus_code} bonus credited (turnover $${roundMoney(Number(b.turnover_required ?? 0)).toFixed(2)})`,
        status: b.status || "credited",
        created_at: b.created_at,
      })
    );
  }
  for (const t of legacyTx) {
    const ref = String(t.reference_id || t.id);
    if (seen.has(ref)) continue;
    items.push(
      normalizeUnifiedPaymentRow({
        id: String(t.id),
        tx_type: t.entry_type,
        amount: Math.abs(Number(t.amount ?? 0)),
        network: t.account_type || "USD",
        tx_hash: t.reference_id,
        notes: t.note,
        status: "completed",
        created_at: t.created_at,
      })
    );
  }

  items.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  const cleanFilter = String(filterType || "").trim().toLowerCase();
  if (cleanFilter && cleanFilter !== "all") {
    return items.filter((item) => item.tx_type === cleanFilter);
  }
  return items;
}

/**
 * Persists an active session record (storing only SHA-256 token hash) in `user_sessions`.
 */
export async function recordNeonUserSession(
  runQuery: SqlQueryFn,
  params: {
    userId: string;
    email: string;
    token: string;
    rememberMe: boolean;
    expiresAtMs: number;
    userAgent?: string | null;
    ipAddress?: string | null;
  }
): Promise<void> {
  if (!params.token || !params.userId || !params.email) return;
  try {
    const tokenHash = await hashSessionTokenSha256(params.token);
    const expiresIso = new Date(params.expiresAtMs || Date.now() + 86400_000).toISOString();
    const canonicalUser = await ensureCanonicalNeonUser(runQuery, {
      id: params.userId,
      email: params.email,
      full_name: params.email.split("@")[0] || "Trader",
    });
    const canonicalUserId = String(canonicalUser?.id || "");
    if (!isValidUuid(canonicalUserId)) return;

    await runQuery(
      `INSERT INTO user_sessions (user_id, session_token_hash, user_agent, ip_address, expires_at, created_at, last_seen_at)
       VALUES ($1::uuid, $2, $3, $4, $5::timestamptz, NOW(), NOW())
       ON CONFLICT (session_token_hash) DO UPDATE
       SET revoked_at = NULL, expires_at = EXCLUDED.expires_at, last_seen_at = NOW()`,
      [
        canonicalUserId,
        tokenHash,
        params.userAgent ? String(params.userAgent).slice(0, 280) : null,
        params.ipAddress ? String(params.ipAddress).slice(0, 64) : null,
        expiresIso,
      ]
    );
  } catch {
    // Non-blocking safeguard if table is temporarily unavailable
  }
}

/**
 * Marks a session token revoked inside `user_sessions` on logout.
 */
export async function revokeNeonUserSession(
  runQuery: SqlQueryFn,
  token: string | null | undefined
): Promise<void> {
  if (!token) return;
  try {
    const tokenHash = await hashSessionTokenSha256(token);
    await runQuery(
      `UPDATE user_sessions SET revoked_at = NOW(), last_seen_at = NOW() WHERE session_token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash]
    );
  } catch {
    // ignore
  }
}

/**
 * Returns true if a session token hash exists in `user_sessions` and is revoked or expired.
 */
export async function isNeonUserSessionRevoked(
  runQuery: SqlQueryFn,
  token: string | null | undefined
): Promise<boolean> {
  if (!token) return false;
  try {
    const tokenHash = await hashSessionTokenSha256(token);
    const rows = await runQuery(
      `SELECT revoked_at, expires_at FROM user_sessions WHERE session_token_hash = $1 LIMIT 1`,
      [tokenHash]
    );
    const row = rows[0];
    if (!row) return false;
    if (row.revoked_at) return true;
    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return true;
    return false;
  } catch {
    return false;
  }
}
