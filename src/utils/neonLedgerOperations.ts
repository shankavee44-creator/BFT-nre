import {
  AffiliateCommissionKind,
  LIVE_FUNDED_ACCOUNT_RULES,
  NEON_LEDGER_SCHEMA_STATEMENTS,
  computeAffiliateCommission,
  deterministicUuidFromSeed,
  evaluateAffiliateCommissionRule,
  isValidUuid,
  normalizeWalletDepositRow,
  roundMoney,
  validateDepositSubmissionInput,
  validateSelfCapitalPurchaseInput,
} from "./neonLedgerEngine";
import { formatCryptoNetworkLabel } from "./neonUnifiedEngine";
import { isStrictDepositRecord } from "./depositModalHelpers";
import {
  buildDepositSuccessNotificationPayload,
  insertUserNotificationIdempotent,
} from "./notificationCenter";

export type SqlQueryFn = <T = Record<string, any>>(
  text: string,
  params?: any[]
) => Promise<T[]>;

export type SqlTransactionRunner = <T>(
  fn: (txQuery: SqlQueryFn) => Promise<T>
) => Promise<T>;

export class LedgerBusinessError extends Error {
  status: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, any>
  ) {
    super(message);
    this.name = "LedgerBusinessError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function ensureNeonLedgerSchema(runQuery: SqlQueryFn): Promise<void> {
  for (const stmt of NEON_LEDGER_SCHEMA_STATEMENTS) {
    await runQuery(stmt).catch(() => {});
  }
}

export interface CreditAffiliateCommissionRuleParams {
  sourceType: AffiliateCommissionKind | string;
  sourceId: string;
  sourceUserId: string;
  sourceLegacyUserId?: string | null;
  sourceEmail?: string | null;
  sourceTxId?: string | null;
  baseAmount: number;
  accountType?: string | null;
  status?: string | null;
  noteSuffix?: string | null;
}

export interface CreditAffiliateCommissionRuleResult {
  credited: boolean;
  duplicate: boolean;
  reason?: string;
  commission: {
    id: string;
    tierLevel: 1;
    sourceType: AffiliateCommissionKind;
    sourceId: string;
    idempotencyKey: string;
    sponsorId: string;
    sponsorCanonicalId: string;
    sponsorEmail: string;
    commissionType: AffiliateCommissionKind;
    rate: number;
    ratePercent: number;
    baseAmount: number;
    commissionAmount: number;
    newAffiliateBalance: number;
  } | null;
}

/**
 * Atomically evaluates and credits a direct affiliate commission inside the caller's
 * Neon PostgreSQL transaction using exact 5% / 10% / 8% rules and DB-level idempotency:
 * - `self_capital_turnover` -> 5% (settled `self_capital` trades only)
 * - `funded_purchase`       -> 10% (paid/completed Funded Account purchases only)
 * - `funded_withdrawal`     -> 8% (approved/completed Funded Account withdrawals only)
 *
 * Uses `ON CONFLICT DO NOTHING RETURNING id` against unique `(idempotency_key)` and
 * `(source_type, source_id, earner_user_id)` indexes so retries, webhooks, or replays
 * never double-credit.
 */
export async function creditAffiliateCommissionRuleTx(
  q: SqlQueryFn,
  params: CreditAffiliateCommissionRuleParams
): Promise<CreditAffiliateCommissionRuleResult> {
  const cleanSourceId = String(params.sourceId || "").trim().slice(0, 140);
  if (!cleanSourceId) {
    return { credited: false, duplicate: false, reason: "missing_source_id", commission: null };
  }

  // Resolve source trader canonical UUID + legacy ID + email
  let sourceCanonicalId = isValidUuid(params.sourceUserId) ? String(params.sourceUserId) : "";
  let sourceLegacyId = String(params.sourceLegacyUserId || (!sourceCanonicalId ? params.sourceUserId : "") || "").trim();
  let sourceEmail = String(params.sourceEmail || "").trim().toLowerCase();

  let sourceCanonicalRow: Record<string, any> | null = null;
  let sourceProfileRow: Record<string, any> | null = null;

  if (sourceCanonicalId) {
    const uRows = await q("SELECT * FROM users WHERE id = $1::uuid LIMIT 1", [sourceCanonicalId]);
    sourceCanonicalRow = uRows[0] || null;
    if (sourceCanonicalRow?.email && !sourceEmail) {
      sourceEmail = String(sourceCanonicalRow.email).trim().toLowerCase();
    }
  }
  if (sourceLegacyId || sourceEmail) {
    const pRows = await q(
      `SELECT * FROM user_profiles
       WHERE ($1 <> '' AND id = $1) OR ($2 <> '' AND LOWER(email) = LOWER($2))
       LIMIT 1`,
      [sourceLegacyId, sourceEmail]
    );
    sourceProfileRow = pRows[0] || null;
    if (sourceProfileRow) {
      if (!sourceLegacyId) sourceLegacyId = String(sourceProfileRow.id);
      if (!sourceEmail && sourceProfileRow.email) {
        sourceEmail = String(sourceProfileRow.email).trim().toLowerCase();
      }
      if (!sourceCanonicalRow) {
        sourceCanonicalRow = await ensureCanonicalNeonUser(q, sourceProfileRow);
        sourceCanonicalId = String(sourceCanonicalRow.id);
      }
    }
  }
  if (!sourceCanonicalId && sourceCanonicalRow?.id) {
    sourceCanonicalId = String(sourceCanonicalRow.id);
  }
  if (!sourceCanonicalId) {
    return { credited: false, duplicate: false, reason: "source_user_not_found", commission: null };
  }

  // Resolve direct referrer (`users.referred_by_user_id` -> fallback `user_profiles.referred_by`)
  let sponsorCanonical: Record<string, any> | null = null;
  let sponsorProfile: Record<string, any> | null = null;

  const refUuid = sourceCanonicalRow?.referred_by_user_id
    ? String(sourceCanonicalRow.referred_by_user_id).trim()
    : "";
  if (refUuid && isValidUuid(refUuid) && refUuid.toLowerCase() !== sourceCanonicalId.toLowerCase()) {
    const spUsers = await q("SELECT * FROM users WHERE id = $1::uuid LIMIT 1", [refUuid]);
    if (spUsers[0]) {
      sponsorCanonical = spUsers[0];
      const spProfs = await q(
        "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1 FOR UPDATE",
        [String(spUsers[0].email || "")]
      );
      sponsorProfile = spProfs[0] || null;
    }
  }

  if (!sponsorCanonical) {
    const refVal = sourceProfileRow?.referred_by ? String(sourceProfileRow.referred_by).trim() : "";
    if (refVal) {
      const spProfs = await q(
        `SELECT * FROM user_profiles
         WHERE id = $1 OR UPPER(referral_code) = UPPER($1)
         LIMIT 1 FOR UPDATE`,
        [refVal]
      );
      if (spProfs[0]) {
        sponsorProfile = spProfs[0];
        sponsorCanonical = await ensureCanonicalNeonUser(q, sponsorProfile);
      } else {
        const spUsers = await q(
          "SELECT * FROM users WHERE UPPER(referral_code) = UPPER($1) LIMIT 1",
          [refVal]
        );
        if (spUsers[0]) {
          sponsorCanonical = spUsers[0];
          const matchedProfs = await q(
            "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1 FOR UPDATE",
            [String(spUsers[0].email || "")]
          );
          sponsorProfile = matchedProfs[0] || null;
        }
      }
    }
  }

  if (!sponsorCanonical) {
    return { credited: false, duplicate: false, reason: "no_referrer", commission: null };
  }

  const earnerCanonicalId = String(sponsorCanonical.id);
  const earnerEmail = String(sponsorProfile?.email || sponsorCanonical.email || "").trim().toLowerCase();
  const earnerLegacyId = sponsorProfile ? String(sponsorProfile.id) : earnerCanonicalId;

  // Hard self-referral protection by canonical ID, legacy ID, or email
  if (
    earnerCanonicalId.toLowerCase() === sourceCanonicalId.toLowerCase() ||
    (sourceLegacyId && earnerLegacyId === sourceLegacyId) ||
    (sourceEmail && earnerEmail && earnerEmail === sourceEmail)
  ) {
    return { credited: false, duplicate: false, reason: "self_referral", commission: null };
  }

  // Evaluate strict 5% / 10% / 8% rule eligibility
  const evaluation = evaluateAffiliateCommissionRule({
    sourceType: params.sourceType,
    baseAmount: params.baseAmount,
    accountType: params.accountType,
    status: params.status,
    sourceId: cleanSourceId,
    referrerUserId: earnerCanonicalId,
    referredUserId: sourceCanonicalId,
  });

  if (!evaluation.eligible || !evaluation.idempotencyKey) {
    return {
      credited: false,
      duplicate: false,
      reason: evaluation.eligible ? "missing_idempotency_key" : evaluation.reason,
      commission: null,
    };
  }

  const description = `${evaluation.label}${params.noteSuffix ? ` · ${params.noteSuffix}` : ""}`;
  const validSourceTxUuid = params.sourceTxId && isValidUuid(params.sourceTxId) ? params.sourceTxId : null;

  // Atomic idempotent insert — guarantees retries/webhooks/replays never double-credit
  const inserted = await q(
    `INSERT INTO affiliate_commissions (
       earner_user_id, source_user_id, source_tx_id,
       tier_level, commission_rate, base_amount, commission_amount,
       source_type, source_id, idempotency_key, description,
       status, created_at
     ) VALUES (
       $1::uuid, $2::uuid, $3::uuid,
       $4, $5, $6, $7,
       $8, $9, $10, $11,
       'credited', NOW()
     )
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [
      earnerCanonicalId,
      sourceCanonicalId,
      validSourceTxUuid,
      evaluation.tierLevel,
      evaluation.rate,
      evaluation.baseAmount,
      evaluation.commissionAmount,
      evaluation.sourceType,
      cleanSourceId,
      evaluation.idempotencyKey,
      description,
    ]
  );

  if (!inserted[0]) {
    return {
      credited: false,
      duplicate: true,
      reason: "already_credited",
      commission: null,
    };
  }

  // Credit sponsor's affiliate balance & cumulative earnings inside the same transaction
  let newSponsorAffiliateBalance = evaluation.commissionAmount;
  if (sponsorProfile) {
    const updatedSponsor = await q(
      `UPDATE user_profiles
       SET affiliate_balance = COALESCE(affiliate_balance, 0) + $1,
           total_referral_earnings = COALESCE(total_referral_earnings, 0) + $1,
           active_funded_referrals_count = COALESCE(active_funded_referrals_count, 0) + CASE WHEN $3 = 'funded_purchase' THEN 1 ELSE 0 END,
           updated_at = NOW()
       WHERE id = $2
       RETURNING id, affiliate_balance`,
      [evaluation.commissionAmount, sponsorProfile.id, evaluation.sourceType]
    );
    newSponsorAffiliateBalance = updatedSponsor[0]
      ? roundMoney(Number(updatedSponsor[0].affiliate_balance))
      : roundMoney(Number(sponsorProfile.affiliate_balance ?? 0) + evaluation.commissionAmount);
  }

  // Record isolated affiliate_commission ledger entry (strictly separated from deposits)
  await q(
    `INSERT INTO wallet_transactions (
       user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
       account_type, package_name, legacy_user_id, created_at, updated_at
     ) VALUES (
       $1::uuid, NULL, 'affiliate_commission', 'AFFILIATE', $2, $3, 'completed', $4,
       'affiliate', $5, $6, NOW(), NOW()
     )`,
    [
      earnerCanonicalId,
      evaluation.idempotencyKey,
      evaluation.commissionAmount,
      `${description} from ${sourceEmail || sourceLegacyId || sourceCanonicalId}`,
      evaluation.label,
      earnerLegacyId,
    ]
  );

  await recordLegacyTransactionHistory(q, {
    userId: earnerLegacyId,
    accountType: "affiliate",
    accountId: earnerLegacyId,
    entryType: "affiliate_commission",
    amount: evaluation.commissionAmount,
    balanceAfter: newSponsorAffiliateBalance,
    referenceId: cleanSourceId,
    note: `${description} from ${sourceLegacyId || sourceEmail || sourceCanonicalId}`,
  });

  return {
    credited: true,
    duplicate: false,
    commission: {
      id: String(inserted[0].id),
      tierLevel: 1,
      sourceType: evaluation.sourceType,
      sourceId: cleanSourceId,
      idempotencyKey: evaluation.idempotencyKey,
      sponsorId: earnerLegacyId,
      sponsorCanonicalId: earnerCanonicalId,
      sponsorEmail: earnerEmail,
      commissionType: evaluation.sourceType,
      rate: evaluation.rate,
      ratePercent: evaluation.ratePercent,
      baseAmount: evaluation.baseAmount,
      commissionAmount: evaluation.commissionAmount,
      newAffiliateBalance: newSponsorAffiliateBalance,
    },
  };
}

function randomShortHex(len: number = 6): string {
  const bytes = new Uint8Array(Math.ceil(len / 2));
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out.slice(0, len).toUpperCase();
}

/**
 * Bridges a `user_profiles` row (which may have a text ID like `usr_...` or a UUID)
 * to a canonical `users` row (`id UUID PRIMARY KEY`) so `trading_accounts`,
 * `wallet_transactions`, and `affiliate_commissions` foreign keys always succeed.
 */
export async function ensureCanonicalNeonUser(
  runQuery: SqlQueryFn,
  userProfile: Record<string, any>
): Promise<Record<string, any>> {
  const email = String(userProfile.email || "").trim().toLowerCase();
  const profileId = String(userProfile.id || "").trim();

  if (email) {
    const byEmail = await runQuery(
      "SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
      [email]
    );
    if (byEmail[0]) return byEmail[0];
  }

  const candidateUuid = deterministicUuidFromSeed(profileId || email);
  const byId = await runQuery("SELECT * FROM users WHERE id = $1::uuid LIMIT 1", [
    candidateUuid,
  ]);
  if (byId[0]) return byId[0];

  // Resolve sponsor canonical UUID if referred_by is present
  let sponsorUuid: string | null = null;
  const sponsorRef = userProfile.referred_by
    ? String(userProfile.referred_by).trim()
    : "";
  if (sponsorRef) {
    const sponsorProfiles = await runQuery(
      "SELECT id, email, full_name, referral_code, password_hash FROM user_profiles WHERE id = $1 OR UPPER(referral_code) = UPPER($1) LIMIT 1",
      [sponsorRef]
    );
    if (sponsorProfiles[0] && String(sponsorProfiles[0].id) !== profileId) {
      const spEmail = String(sponsorProfiles[0].email || "").trim().toLowerCase();
      const existingSponsor = spEmail
        ? await runQuery("SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1", [
            spEmail,
          ])
        : [];
      if (existingSponsor[0]?.id) {
        sponsorUuid = String(existingSponsor[0].id);
      } else {
        const spUuid = deterministicUuidFromSeed(
          String(sponsorProfiles[0].id || spEmail)
        );
        const spCode =
          String(sponsorProfiles[0].referral_code || "").trim().toUpperCase() ||
          `BFT-${randomShortHex(6)}`;
        const insertedSp = await runQuery(
          `INSERT INTO users (
            id, email, password_hash, full_name, referral_code,
            two_fa_enabled, is_active, created_at, updated_at
          ) VALUES ($1::uuid, $2, $3, $4, $5, FALSE, TRUE, NOW(), NOW())
          ON CONFLICT (email) DO UPDATE SET updated_at = NOW()
          RETURNING id`,
          [
            spUuid,
            spEmail || `${spUuid.slice(0, 8)}@bft.io`,
            String(sponsorProfiles[0].password_hash || "migrated_account"),
            sponsorProfiles[0].full_name || null,
            spCode,
          ]
        ).catch(async () =>
          runQuery(
            `INSERT INTO users (
              id, email, password_hash, full_name, referral_code,
              two_fa_enabled, is_active, created_at, updated_at
            ) VALUES ($1::uuid, $2, $3, $4, $5, FALSE, TRUE, NOW(), NOW())
            ON CONFLICT (email) DO UPDATE SET updated_at = NOW()
            RETURNING id`,
            [
              spUuid,
              spEmail || `${spUuid.slice(0, 8)}@bft.io`,
              String(sponsorProfiles[0].password_hash || "migrated_account"),
              sponsorProfiles[0].full_name || null,
              `BFT-${randomShortHex(6)}`,
            ]
          )
        );
        if (insertedSp[0]?.id) {
          sponsorUuid = String(insertedSp[0].id);
        }
      }
    }
  }

  const cleanEmail = email || `${candidateUuid.slice(0, 12)}@bft.io`;
  const baseRefCode =
    String(userProfile.referral_code || "").trim().toUpperCase() ||
    `BFT-${randomShortHex(6)}`;
  const passwordHash = String(userProfile.password_hash || "migrated_account");

  try {
    const inserted = await runQuery(
      `INSERT INTO users (
        id, email, password_hash, full_name, referral_code,
        referred_by_user_id, two_fa_enabled, is_active, created_at, updated_at
      ) VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid, $7, TRUE, NOW(), NOW())
      ON CONFLICT (email) DO UPDATE SET
        full_name = COALESCE(NULLIF(users.full_name, ''), EXCLUDED.full_name),
        updated_at = NOW()
      RETURNING *`,
      [
        candidateUuid,
        cleanEmail,
        passwordHash,
        userProfile.full_name || null,
        baseRefCode,
        sponsorUuid,
        Boolean(userProfile.is_2fa_enabled),
      ]
    );
    if (inserted[0]) return inserted[0];
  } catch {
    // Handle referral_code uniqueness collision with a fresh unique suffix
    const fallbackRef = `BFT-${randomShortHex(8)}`;
    const inserted = await runQuery(
      `INSERT INTO users (
        id, email, password_hash, full_name, referral_code,
        referred_by_user_id, two_fa_enabled, is_active, created_at, updated_at
      ) VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid, $7, TRUE, NOW(), NOW())
      ON CONFLICT (email) DO UPDATE SET
        full_name = COALESCE(NULLIF(users.full_name, ''), EXCLUDED.full_name),
        updated_at = NOW()
      RETURNING *`,
      [
        candidateUuid,
        cleanEmail,
        passwordHash,
        userProfile.full_name || null,
        fallbackRef,
        sponsorUuid,
        Boolean(userProfile.is_2fa_enabled),
      ]
    );
    if (inserted[0]) return inserted[0];
  }

  const finalCheck = await runQuery(
    "SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
    [cleanEmail]
  );
  if (!finalCheck[0]) {
    throw new Error("Failed to ensure canonical user record in Neon PostgreSQL.");
  }
  return finalCheck[0];
}

/**
 * Reads the authoritative `self_capital` balance directly from `trading_accounts`
 * (single source of truth), resolving deterministically by `ORDER BY balance DESC, updated_at DESC LIMIT 1`.
 */
export async function readAuthoritativeSelfCapitalAccount(
  runQuery: SqlQueryFn,
  params: {
    canonicalUserId?: string | null;
    email?: string | null;
    requestedAccountId?: string | null;
    forUpdate?: boolean;
  }
): Promise<Record<string, any> | null> {
  let canonicalUserId = params.canonicalUserId ? String(params.canonicalUserId).trim() : "";
  if (!canonicalUserId && params.email) {
    const uRows = await runQuery(
      "SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
      [String(params.email).trim().toLowerCase()]
    );
    if (uRows[0]?.id) canonicalUserId = String(uRows[0].id);
  }
  if (!canonicalUserId) return null;

  const lockClause = params.forUpdate ? " FOR UPDATE" : "";
  const reqId = params.requestedAccountId ? String(params.requestedAccountId).trim() : "";
  if (reqId) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reqId);
    const byIdRows = await runQuery(
      isUuid
        ? `SELECT * FROM trading_accounts
           WHERE user_id = $1::uuid AND account_type = 'self_capital' AND (id = $2::uuid OR legacy_account_id = $3)
           LIMIT 1${lockClause}`
        : `SELECT * FROM trading_accounts
           WHERE user_id = $1::uuid AND account_type = 'self_capital' AND legacy_account_id = $2
           LIMIT 1${lockClause}`,
      isUuid ? [canonicalUserId, reqId, reqId] : [canonicalUserId, reqId]
    );
    if (byIdRows[0]) return byIdRows[0];
  }

  const rows = await runQuery(
    `SELECT * FROM trading_accounts
     WHERE user_id = $1::uuid AND account_type = 'self_capital'
     ORDER BY balance DESC, updated_at DESC
     LIMIT 1${lockClause}`,
    [canonicalUserId]
  );
  return rows[0] || null;
}

/**
 * Ensures the user's `self_capital` account exists in `trading_accounts`.
 * IMPORTANT: `trading_accounts` is the single source of truth — once a `self_capital`
 * row exists in `trading_accounts`, its balance is NEVER overwritten by stale
 * `self_funded_accounts` or `user_profiles.self_balance` values.
 */
export async function ensureCanonicalSelfCapitalAccount(
  runQuery: SqlQueryFn,
  params: {
    canonicalUserId: string;
    legacyUserId: string;
    profileSelfBalance?: number;
    requestedAccountId?: string | null;
    forUpdate?: boolean;
  }
): Promise<Record<string, any>> {
  const lockClause = params.forUpdate ? " FOR UPDATE" : "";

  const existing = await readAuthoritativeSelfCapitalAccount(runQuery, {
    canonicalUserId: params.canonicalUserId,
    requestedAccountId: params.requestedAccountId,
    forUpdate: params.forUpdate,
  });

  if (existing) {
    return existing;
  }

  // Only bootstrap from legacy tables when no `trading_accounts` `self_capital` row exists yet
  const legacySelfRows = await runQuery(
    `SELECT id, balance, status FROM self_funded_accounts WHERE user_id = $1 ORDER BY balance DESC, updated_at DESC LIMIT 1${lockClause}`,
    [params.legacyUserId]
  );
  let legacySelfRow = legacySelfRows[0] || null;
  if (!legacySelfRow) {
    const selfId = `BFT-LIVE-${params.legacyUserId.slice(-6).toUpperCase()}`;
    const initBal = roundMoney(Math.max(0, Number(params.profileSelfBalance ?? 0)));
    const insertedLegacy = await runQuery(
      `INSERT INTO self_funded_accounts (id, user_id, account_label, balance, equity, status, created_at, updated_at)
       VALUES ($1, $2, 'Live Account (Self-Funded)', $3, $3, 'active', NOW(), NOW())
       ON CONFLICT (id) DO NOTHING
       RETURNING id, balance, status`,
      [selfId, params.legacyUserId, initBal]
    );
    legacySelfRow =
      insertedLegacy[0] ||
      (
        await runQuery(
          "SELECT id, balance, status FROM self_funded_accounts WHERE user_id = $1 ORDER BY balance DESC, updated_at DESC LIMIT 1",
          [params.legacyUserId]
        )
      )[0] ||
      null;
  }

  const seedBal = roundMoney(
    Math.max(0, Number(legacySelfRow?.balance ?? 0), Number(params.profileSelfBalance ?? 0))
  );
  const initialBal = seedBal > 0 ? seedBal : 0.01;
  const legacyStatus = String(legacySelfRow?.status || "active").toLowerCase();
  const normalizedStatus = ["active", "breached", "suspended", "closed"].includes(legacyStatus)
    ? legacyStatus
    : "active";

  const inserted = await runQuery(
    `INSERT INTO trading_accounts (
      user_id, account_type, account_label, initial_balance, balance,
      currency, status, min_trade_seconds, allow_martingale, allow_hedging,
      legacy_account_id, created_at, updated_at
    ) VALUES (
      $1::uuid, 'self_capital', 'Live Account (Self-Funded)', $2, $3,
      'USD', $4, 30, FALSE, FALSE,
      $5, NOW(), NOW()
    )
    RETURNING *`,
    [
      params.canonicalUserId,
      initialBal,
      seedBal,
      normalizedStatus,
      legacySelfRow?.id ? String(legacySelfRow.id) : null,
    ]
  );

  return inserted[0];
}

/**
 * Permanently deletes a user account and all dependent records inside a single
 * atomic PostgreSQL transaction. Respects all foreign-key constraints cleanly.
 */
export async function deleteUserAccountAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: Record<string, any>;
  }
): Promise<{ deletedProfileId: string; deletedCanonicalUserId: string | null }> {
  const profileId = String(params.userProfile.id || "").trim();
  const email = String(params.userProfile.email || "").trim().toLowerCase();
  if (!profileId || !email) {
    throw new LedgerBusinessError(400, "INVALID_ACCOUNT", "Invalid user account identity.");
  }

  return runTx(async (q) => {
    // 1. Lock user profile row
    const profileRows = await q(
      "SELECT id, email FROM user_profiles WHERE id = $1 LIMIT 1 FOR UPDATE",
      [profileId]
    );
    if (!profileRows[0]) {
      throw new LedgerBusinessError(404, "ACCOUNT_NOT_FOUND", "Account no longer exists.");
    }

    // 2. Locate canonical users UUID row
    const canonicalRows = await q(
      "SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1 FOR UPDATE",
      [email]
    );
    const canonicalUserId = canonicalRows[0]?.id ? String(canonicalRows[0].id) : null;

    // 3. Unlink downline referrals pointing to this user so other users are never broken
    await q("UPDATE user_profiles SET referred_by = NULL WHERE referred_by = $1", [profileId]);
    if (canonicalUserId) {
      await q("UPDATE users SET referred_by_user_id = NULL WHERE referred_by_user_id = $1::uuid", [
        canonicalUserId,
      ]);

      // 4. Delete canonical dependent rows explicitly
      await q(
        "DELETE FROM affiliate_commissions WHERE source_user_id = $1::uuid OR earner_user_id = $1::uuid",
        [canonicalUserId]
      );
      await q("DELETE FROM affiliate_links WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM bonus_history WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM chart_preferences WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM chat_messages WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM nowpayments_invoices WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM trades WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM wallet_transactions WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM user_sessions WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM trading_accounts WHERE user_id = $1::uuid", [canonicalUserId]);
    }

    // 5. Delete legacy profile-keyed dependent rows
    await q("DELETE FROM kyc_verifications WHERE user_id = $1", [profileId]);
    await q("DELETE FROM trade_history WHERE user_id = $1", [profileId]);
    await q("DELETE FROM transaction_history WHERE user_id = $1", [profileId]);
    await q("DELETE FROM deposits WHERE user_id = $1", [profileId]);
    await q("DELETE FROM withdrawals WHERE user_id = $1", [profileId]);
    await q("DELETE FROM funded_accounts WHERE user_id = $1", [profileId]);
    await q("DELETE FROM self_funded_accounts WHERE user_id = $1", [profileId]);
    await q("DELETE FROM demo_accounts WHERE user_id = $1", [profileId]);

    // 6. Permanently delete user_profiles and canonical users row
    await q("DELETE FROM user_profiles WHERE id = $1", [profileId]);
    if (canonicalUserId) {
      await q("DELETE FROM users WHERE id = $1::uuid", [canonicalUserId]);
    }

    return {
      deletedProfileId: profileId,
      deletedCanonicalUserId: canonicalUserId,
    };
  });
}

async function recordLegacyTransactionHistory(
  runQuery: SqlQueryFn,
  params: {
    userId: string;
    accountType?: string | null;
    accountId?: string | null;
    entryType: string;
    amount: number;
    balanceAfter?: number | null;
    referenceId?: string | null;
    note?: string | null;
  }
) {
  const id = `TXN-${Date.now().toString(36).toUpperCase()}-${randomShortHex(6)}`;
  await runQuery(
    `INSERT INTO transaction_history (
      id, user_id, account_type, account_id, entry_type, amount, balance_after, reference_id, note, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())`,
    [
      id,
      params.userId,
      params.accountType || null,
      params.accountId || null,
      params.entryType,
      params.amount,
      params.balanceAfter ?? null,
      params.referenceId || null,
      params.note || null,
    ]
  ).catch(() => {});
}

/**
 * Atomic PostgreSQL transaction for purchasing a Live Funded (`live_funded`) account
 * directly from the user's active Live (`self_capital`) account balance.
 */
export async function purchaseLiveFundedFromSelfCapitalAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: Record<string, any>;
    body: Record<string, any>;
  }
) {
  const validation = validateSelfCapitalPurchaseInput(params.body);
  if (!validation.ok) {
    throw new LedgerBusinessError(validation.status, validation.code, validation.error);
  }
  const {
    tier,
    tierName,
    size,
    price,
    basePrice,
    dailyAddonFee,
    dailyWithdrawalsUnlocked,
    dailyWithdrawalAddon,
    payoutCycle,
    promoCode,
  } = validation.data;

  return runTx(async (q) => {
    // 1. Fetch fresh user profile inside transaction
    const profileRows = await q(
      "SELECT * FROM user_profiles WHERE id = $1 LIMIT 1 FOR UPDATE",
      [params.userProfile.id]
    );
    const userProfile = profileRows[0] || params.userProfile;

    // 2. Ensure canonical `users` (UUID) and `trading_accounts` (`self_capital`) exist
    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    const canonicalUserId = String(canonicalUser.id);

    const requestedAccountId = String(
      params.body?.accountId || params.body?.sourceAccountId || params.body?.selfAccountId || ""
    ).trim() || null;

    const selfAccount = await ensureCanonicalSelfCapitalAccount(q, {
      canonicalUserId,
      legacyUserId: String(userProfile.id),
      profileSelfBalance: Number(userProfile.self_balance ?? 0),
      requestedAccountId,
      forUpdate: true,
    });

    const selfStatus = String(selfAccount.status || "active").toLowerCase();
    const availableBalance = roundMoney(Number(selfAccount.balance ?? 0));

    if (selfStatus !== "active") {
      throw new LedgerBusinessError(
        400,
        "SELF_CAPITAL_INACTIVE",
        `Your Self-Capital account status is "${selfStatus}". An active Self-Capital account is required to purchase a Live Funded account.`,
        { currentBalance: availableBalance, availableBalance, requiredAmount: price, accountStatus: selfStatus }
      );
    }

    if (availableBalance + 1e-6 < price) {
      const shortfallAmount = roundMoney(Math.max(0, price - availableBalance));
      throw new LedgerBusinessError(
        400,
        "INSUFFICIENT_ACCOUNT_BALANCE",
        `Insufficient Self-Capital balance ($${availableBalance.toFixed(2)}). Required: $${price.toFixed(2)}.`,
        {
          currentBalance: availableBalance,
          availableBalance,
          requiredAmount: price,
          shortfallAmount,
        }
      );
    }

    // 3. Atomic guarded balance deduction on `trading_accounts`
    const deductedRows = await q(
      `UPDATE trading_accounts
       SET balance = balance - $3, updated_at = NOW()
       WHERE id = $1::uuid
         AND user_id = $2::uuid
         AND account_type = 'self_capital'
         AND status = 'active'
         AND balance >= $3
       RETURNING *`,
      [selfAccount.id, canonicalUserId, price]
    );

    if (!deductedRows[0]) {
      const shortfallAmount = roundMoney(Math.max(0, price - availableBalance));
      throw new LedgerBusinessError(
        409,
        "INSUFFICIENT_ACCOUNT_BALANCE",
        `Insufficient Self-Capital balance ($${availableBalance.toFixed(2)}). Required: $${price.toFixed(2)}.`,
        {
          currentBalance: availableBalance,
          availableBalance,
          requiredAmount: price,
          shortfallAmount,
        }
      );
    }

    const updatedSelfTradingAccount = deductedRows[0];
    const remainingSelfBalance = roundMoney(Number(updatedSelfTradingAccount.balance));

    // 4. Keep legacy `self_funded_accounts` and `user_profiles` in exact lockstep
    await q(
      `UPDATE self_funded_accounts
       SET balance = $1, equity = $1, updated_at = NOW()
       WHERE user_id = $2`,
      [remainingSelfBalance, userProfile.id]
    );
    await q(
      `UPDATE user_profiles
       SET self_balance = $1,
           balance = $1,
           funded_balance = COALESCE(funded_balance, 0) + $2,
           updated_at = NOW()
       WHERE id = $3`,
      [remainingSelfBalance, size, userProfile.id]
    );

    // 5. Create the new `live_funded` trading account with strict prop rules
    const fundedLegacyId = `BFT-${Math.floor(10000 + (parseInt(randomShortHex(4), 16) % 89999))}`;
    const liveFundedRows = await q(
      `INSERT INTO trading_accounts (
        user_id, account_type, account_label, initial_balance, balance,
        currency, status, min_trade_seconds, allow_martingale, allow_hedging,
        legacy_account_id, created_at, updated_at
      ) VALUES (
        $1::uuid, $2, $3, $4, $4,
        'USD', $5, $6, $7, $8,
        $9, NOW(), NOW()
      )
      RETURNING *`,
      [
        canonicalUserId,
        LIVE_FUNDED_ACCOUNT_RULES.accountType,
        tierName,
        size,
        LIVE_FUNDED_ACCOUNT_RULES.status,
        LIVE_FUNDED_ACCOUNT_RULES.minTradeSeconds,
        LIVE_FUNDED_ACCOUNT_RULES.allowMartingale,
        LIVE_FUNDED_ACCOUNT_RULES.allowHedging,
        fundedLegacyId,
      ]
    );
    const createdTradingAccount = liveFundedRows[0];

    // 6. Mirror in `funded_accounts` so trading terminal, withdrawals, and account switcher stay synchronized
    const fundedMirrorRows = await q(
      `INSERT INTO funded_accounts (
        id, user_id, plan_name, account_size, balance, equity,
        profit_target, max_drawdown, status,
        tier, phase, daily_loss_limit_percent, starting_day_equity,
        daily_withdrawals_unlocked, trading_account_uuid, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $4, $4,
        0, 12, 'active',
        $5, 'funded', 5, $4,
        $6, $7::uuid, NOW(), NOW()
      )
      RETURNING *`,
      [
        fundedLegacyId,
        userProfile.id,
        tierName,
        size,
        tier,
        dailyWithdrawalsUnlocked,
        createdTradingAccount.id,
      ]
    );

    // 7. Record purchase ledger entry in `wallet_transactions` (and `transaction_history`)
    const txHash = `SELF_CAPITAL_${Date.now()}_${randomShortHex(4)}`;
    const payoutTag = dailyWithdrawalAddon
      ? `Daily Withdrawal Add-on (+30%, +$${dailyAddonFee.toFixed(2)})`
      : "Weekly Payout";
    const purchaseNote = `Purchased ${tierName} ($${size.toLocaleString("en-US")}) [${payoutTag}] from Self-Capital balance`;
    const walletTxRows = await q(
      `INSERT INTO wallet_transactions (
        user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
        account_type, package_name, legacy_user_id, created_at, updated_at
      ) VALUES (
        $1::uuid, $2::uuid, 'funded_purchase', 'SELF_CAPITAL', $3, $4, 'completed', $5,
        'live_funded', $6, $7, NOW(), NOW()
      )
      RETURNING *`,
      [
        canonicalUserId,
        createdTradingAccount.id,
        txHash,
        price,
        purchaseNote,
        tierName,
        String(userProfile.id),
      ]
    );
    const purchaseWalletTx = walletTxRows[0];

    await recordLegacyTransactionHistory(q, {
      userId: String(userProfile.id),
      accountType: "self_capital",
      accountId: fundedLegacyId,
      entryType: "funded_purchase",
      amount: -Math.abs(price),
      balanceAfter: remainingSelfBalance,
      referenceId: String(purchaseWalletTx?.id || fundedLegacyId),
      note: purchaseNote,
    });

    // 8. Credit 10% Funded Purchase commission atomically with DB-level idempotency
    const commRes = await creditAffiliateCommissionRuleTx(q, {
      sourceType: "funded_purchase",
      sourceId: fundedLegacyId,
      sourceUserId: canonicalUserId,
      sourceLegacyUserId: String(userProfile.id),
      sourceEmail: String(userProfile.email || ""),
      sourceTxId: purchaseWalletTx?.id ? String(purchaseWalletTx.id) : null,
      baseAmount: price,
      accountType: "live_funded",
      status: "completed",
      noteSuffix: `${tierName} (${payoutCycle})`,
    });
    const affiliateCommission: Record<string, any> | null = commRes.commission;
    const affiliateCommissions: Array<Record<string, any>> = commRes.commission ? [commRes.commission] : [];

    return {
      ok: true,
      fundedAccountId: fundedLegacyId,
      tradingAccount: createdTradingAccount,
      fundedMirror: fundedMirrorRows[0] || null,
      walletTransaction: purchaseWalletTx,
      basePrice,
      dailyAddonFee,
      finalPrice: price,
      dailyWithdrawalAddon,
      daily_withdrawal_addon: dailyWithdrawalAddon,
      payoutCycle,
      payout_cycle: payoutCycle,
      promoCode,
      deductedAmount: price,
      previousSelfBalance: availableBalance,
      remainingSelfBalance,
      affiliateCommission,
      affiliateCommissions,
    };
  });
}

/**
 * Atomic PostgreSQL transaction for persisting any deposit into `wallet_transactions`
 * (+ `deposits` mirror + crediting `self_capital` balance when `status === 'completed'`).
 */
export async function recordDepositAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userProfile: Record<string, any>;
    body: Record<string, any>;
    allowCompleted?: boolean;
    minAmount?: number;
  }
) {
  const validation = validateDepositSubmissionInput(params.body, {
    allowCompleted: params.allowCompleted,
    minAmount: params.minAmount,
  });
  if (!validation.ok) {
    throw new LedgerBusinessError(validation.status, validation.code, validation.error);
  }
  const clean = validation.data;

  return runTx(async (q) => {
    const profileRows = await q(
      "SELECT * FROM user_profiles WHERE id = $1 LIMIT 1",
      [params.userProfile.id]
    );
    const userProfile = profileRows[0] || params.userProfile;

    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    const canonicalUserId = String(canonicalUser.id);

    const selfAccount = await ensureCanonicalSelfCapitalAccount(q, {
      canonicalUserId,
      legacyUserId: String(userProfile.id),
      profileSelfBalance: Number(userProfile.self_balance ?? 0),
      forUpdate: clean.status === "completed",
    });

    const targetTradingAccountId =
      clean.accountId && isValidUuid(clean.accountId)
        ? clean.accountId
        : String(selfAccount.id);

    // Insert authoritative deposit row into `wallet_transactions`
    const walletRows = await q(
      `INSERT INTO wallet_transactions (
        user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
        account_type, package_name, wallet_address, receipt_url, legacy_user_id,
        created_at, updated_at
      ) VALUES (
        $1::uuid, $2::uuid, 'deposit', $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12,
        NOW(), NOW()
      )
      RETURNING *`,
      [
        canonicalUserId,
        targetTradingAccountId,
        clean.network,
        clean.txHash,
        clean.amount,
        clean.status,
        clean.notes,
        clean.accountType,
        clean.packageName,
        clean.walletAddress,
        clean.receiptUrl,
        String(userProfile.id),
      ]
    );
    const walletTx = walletRows[0];
    const depositId = String(walletTx.id);

    // Mirror into legacy `deposits` table with identical ID so existing queries stay consistent
    await q(
      `INSERT INTO deposits (
        id, user_id, account_type, account_id, amount, currency,
        network_or_method, tx_hash, status, created_at, completed_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, NOW(), CASE WHEN $9 = 'completed' THEN NOW() ELSE NULL END
      )
      ON CONFLICT (id) DO NOTHING`,
      [
        depositId,
        String(userProfile.id),
        clean.legacyAccountType,
        clean.accountId || String(selfAccount.legacy_account_id || selfAccount.id),
        clean.amount,
        clean.currency,
        clean.network,
        clean.txHash,
        clean.status,
      ]
    ).catch(() => {});

    let updatedBalance: number | null = roundMoney(Number(selfAccount.balance ?? 0));
    if (clean.status === "completed" && clean.accountType === "self_capital") {
      const creditedTa = await q(
        `UPDATE trading_accounts
         SET balance = balance + $1, updated_at = NOW()
         WHERE id = $2::uuid
         RETURNING balance`,
        [clean.amount, selfAccount.id]
      );
      updatedBalance = creditedTa[0]
        ? roundMoney(Number(creditedTa[0].balance))
        : roundMoney(Number(selfAccount.balance ?? 0) + clean.amount);

      await q(
        `UPDATE self_funded_accounts
         SET balance = $1, equity = $1, updated_at = NOW()
         WHERE user_id = $2`,
        [updatedBalance, userProfile.id]
      );
      await q(
        `UPDATE user_profiles
         SET self_balance = $1, balance = $1, updated_at = NOW()
         WHERE id = $2`,
        [updatedBalance, userProfile.id]
      );
    }

    await recordLegacyTransactionHistory(q, {
      userId: String(userProfile.id),
      accountType: clean.accountType,
      accountId: String(selfAccount.legacy_account_id || selfAccount.id),
      entryType: "deposit",
      amount: clean.amount,
      balanceAfter: updatedBalance,
      referenceId: depositId,
      note: clean.notes,
    });

    const normalized = normalizeWalletDepositRow(
      {
        ...walletTx,
        user_email: userProfile.email,
        user_name: userProfile.full_name || userProfile.email,
        account_label: selfAccount.account_label,
        currency: clean.currency,
      },
      { forAdmin: false }
    );

    return {
      deposit: normalized,
      walletTransaction: walletTx,
      updatedBalance,
    };
  });
}

/**
 * Fetches a user's deposit history directly from Neon `wallet_transactions`
 * (joined with `users`, `user_profiles`, and `trading_accounts`), plus any legacy
 * `deposits` rows not yet in `wallet_transactions`.
 */
export async function listUserDepositsFromNeon(
  runQuery: SqlQueryFn,
  userProfile: Record<string, any>,
  options?: { provider?: string }
): Promise<Record<string, any>[]> {
  const legacyId = String(userProfile.id || "").trim();
  const email = String(userProfile.email || "").trim().toLowerCase();
  const deterministicUuid = deterministicUuidFromSeed(legacyId || email);

  const [walletRows, npInvoiceRows, legacyRows] = await Promise.all([
    runQuery(
      `SELECT wt.*,
              COALESCE(up.email, u.email) AS user_email,
              COALESCE(up.full_name, u.full_name) AS user_name,
              up.id AS profile_id,
              ta.account_label,
              ta.account_type AS trading_account_type,
              npi.order_id,
              COALESCE(npi.provider_payment_id, npi.payment_id) AS provider_payment_id,
              COALESCE(NULLIF(LOWER(npi.provider), ''), CASE WHEN npi.id IS NOT NULL OR wt.tx_hash ILIKE 'NOWPAYMENTS:%' THEN 'nowpayments' ELSE NULL END) AS provider,
              npi.pay_currency,
              npi.pay_amount,
              npi.price_amount,
              COALESCE(npi.provider_status, npi.payment_status) AS provider_status
       FROM wallet_transactions wt
       LEFT JOIN users u ON u.id = wt.user_id
       LEFT JOIN user_profiles up
         ON (up.id = wt.legacy_user_id OR LOWER(up.email) = LOWER(COALESCE(u.email, '')))
       LEFT JOIN trading_accounts ta ON ta.id = wt.account_id
       LEFT JOIN nowpayments_invoices npi
         ON (npi.wallet_tx_id = wt.id OR (wt.tx_hash ILIKE 'NOWPAYMENTS:%' AND (npi.payment_id = SUBSTRING(wt.tx_hash FROM 13) OR npi.provider_payment_id = SUBSTRING(wt.tx_hash FROM 13))))
       WHERE LOWER(wt.tx_type) = 'deposit'
         AND (
           wt.legacy_user_id = $1
           OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2))
           OR ($2 <> '' AND LOWER(COALESCE(up.email, '')) = LOWER($2))
           OR wt.user_id = $3::uuid
         )
       ORDER BY wt.created_at DESC
       LIMIT 200`,
      [legacyId, email, deterministicUuid]
    ).catch(() =>
      runQuery(
        `SELECT wt.*,
                COALESCE(up.email, u.email) AS user_email,
                COALESCE(up.full_name, u.full_name) AS user_name,
                up.id AS profile_id,
                ta.account_label,
                ta.account_type AS trading_account_type
         FROM wallet_transactions wt
         LEFT JOIN users u ON u.id = wt.user_id
         LEFT JOIN user_profiles up
           ON (up.id = wt.legacy_user_id OR LOWER(up.email) = LOWER(COALESCE(u.email, '')))
         LEFT JOIN trading_accounts ta ON ta.id = wt.account_id
         WHERE LOWER(wt.tx_type) = 'deposit'
           AND (
             wt.legacy_user_id = $1
             OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2))
             OR ($2 <> '' AND LOWER(COALESCE(up.email, '')) = LOWER($2))
             OR wt.user_id = $3::uuid
           )
         ORDER BY wt.created_at DESC
         LIMIT 200`,
        [legacyId, email, deterministicUuid]
      ).catch(() => [])
    ),
    runQuery(
      `SELECT npi.*,
              COALESCE(up.email, u.email) AS user_email,
              COALESCE(up.full_name, u.full_name) AS user_name,
              up.id AS profile_id,
              ta.account_label,
              ta.account_type AS trading_account_type
       FROM nowpayments_invoices npi
       LEFT JOIN users u ON u.id = npi.user_id
       LEFT JOIN user_profiles up
         ON (up.id = npi.legacy_user_id OR LOWER(up.email) = LOWER(COALESCE(u.email, '')))
       LEFT JOIN trading_accounts ta ON ta.id = npi.account_id
       WHERE npi.legacy_user_id = $1
          OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2))
          OR ($2 <> '' AND LOWER(COALESCE(up.email, '')) = LOWER($2))
          OR npi.user_id = $3::uuid
       ORDER BY npi.created_at DESC
       LIMIT 200`,
      [legacyId, email, deterministicUuid]
    ).catch(() => []),
    runQuery(
      `SELECT d.*, up.email AS user_email, up.full_name AS user_name
       FROM public.deposits d
       LEFT JOIN user_profiles up ON up.id = d.user_id
       WHERE d.user_id = $1
          OR d.user_id = $3
          OR ($2 <> '' AND LOWER(COALESCE(up.email, '')) = LOWER($2))
       ORDER BY d.created_at DESC
       LIMIT 150`,
      [legacyId, email, deterministicUuid]
    ).catch(() => []),
  ]);

  const byId = new Map<string, Record<string, any>>();
  const orderToId = new Map<string, string>();
  const pidToId = new Map<string, string>();

  const registerRecord = (norm: Record<string, any>, preferIncomingMeta: boolean) => {
    const idKey = String(norm.id);
    const walletKey = norm.wallet_tx_id ? String(norm.wallet_tx_id) : "";
    const orderKey = norm.order_id ? String(norm.order_id) : "";
    const pidKey = norm.provider_payment_id ? String(norm.provider_payment_id) : "";

    const existingKey =
      (walletKey && byId.has(walletKey) && walletKey) ||
      (byId.has(idKey) && idKey) ||
      (orderKey && orderToId.get(orderKey)) ||
      (pidKey && pidToId.get(pidKey)) ||
      "";

    if (existingKey && byId.has(existingKey)) {
      const prev = byId.get(existingKey)!;
      const merged = preferIncomingMeta
        ? {
            ...prev,
            ...norm,
            id: prev.id,
            provider: norm.provider || prev.provider,
            order_id: norm.order_id || prev.order_id,
            provider_payment_id: norm.provider_payment_id || prev.provider_payment_id,
            payment_id: norm.payment_id || prev.payment_id,
            provider_status: norm.provider_status || prev.provider_status,
            pay_currency: norm.pay_currency || prev.pay_currency,
            pay_amount: norm.pay_amount ?? prev.pay_amount,
            price_amount: norm.price_amount ?? prev.price_amount,
            status: norm.status || prev.status,
          }
        : {
            ...norm,
            ...prev,
            provider: prev.provider || norm.provider,
            order_id: prev.order_id || norm.order_id,
            provider_payment_id: prev.provider_payment_id || norm.provider_payment_id,
            payment_id: prev.payment_id || norm.payment_id,
            provider_status: prev.provider_status || norm.provider_status,
            pay_currency: prev.pay_currency || norm.pay_currency,
            pay_amount: prev.pay_amount ?? norm.pay_amount,
            price_amount: prev.price_amount ?? norm.price_amount,
          };
      byId.set(existingKey, merged);
      if (merged.order_id) orderToId.set(String(merged.order_id), existingKey);
      if (merged.provider_payment_id) pidToId.set(String(merged.provider_payment_id), existingKey);
      return;
    }

    const finalKey = walletKey || idKey;
    const finalRow = walletKey ? { ...norm, id: walletKey } : norm;
    byId.set(finalKey, finalRow);
    if (orderKey) orderToId.set(orderKey, finalKey);
    if (pidKey) pidToId.set(pidKey, finalKey);
  };

  for (const row of walletRows) {
    if (!isStrictDepositRecord(row)) continue;
    registerRecord(normalizeWalletDepositRow(row, { forAdmin: false }), false);
  }
  for (const inv of npInvoiceRows) {
    if (!isStrictDepositRecord({ ...inv, provider: inv.provider || "nowpayments" })) continue;
    registerRecord(
      normalizeWalletDepositRow(
        {
          ...inv,
          id: inv.wallet_tx_id || inv.id,
          wallet_tx_id: inv.wallet_tx_id || null,
          tx_type: "deposit",
          provider: "nowpayments",
          amount: inv.price_amount,
          price_amount: inv.price_amount,
          status: inv.status || inv.payment_status || "pending",
          provider_status: inv.provider_status || inv.payment_status || "waiting",
          provider_payment_id: inv.provider_payment_id || inv.payment_id || null,
          payment_id: inv.provider_payment_id || inv.payment_id || null,
          network: formatCryptoNetworkLabel(inv.pay_currency || "USDT (TRC-20)"),
          currency: inv.price_currency || "USDT",
          tx_hash: inv.provider_payment_id || inv.payment_id
            ? `NOWPAYMENTS:${inv.provider_payment_id || inv.payment_id}`
            : "",
          wallet_address: inv.pay_address || "",
          notes: inv.package_name || (inv.order_id ? `Order: ${inv.order_id}` : ""),
        },
        { forAdmin: false }
      ),
      true
    );
  }
  for (const row of legacyRows) {
    if (!isStrictDepositRecord(row)) continue;
    registerRecord(normalizeWalletDepositRow(row, { forAdmin: false }), false);
  }

  let results = Array.from(byId.values())
    .filter((d) => isStrictDepositRecord(d))
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  const filterProvider = String(options?.provider || "").trim().toLowerCase();
  if (filterProvider === "nowpayments") {
    results = results.filter((d) => {
      const p = String(d.provider || "").trim().toLowerCase();
      const tx = String(d.tx_hash || "").toUpperCase();
      return (
        p === "nowpayments" ||
        tx.startsWith("NOWPAYMENTS:") ||
        Boolean(d.order_id) ||
        Boolean(d.provider_payment_id) ||
        Boolean(d.payment_id)
      );
    });
  }

  return results;
}

/**
 * Fetches all platform deposits for the Admin Panel directly from Neon
 * `wallet_transactions` (joined with `users`, `user_profiles`, and `trading_accounts`).
 */
export async function listAdminDepositsFromNeon(
  runQuery: SqlQueryFn,
  statusFilter?: string
): Promise<Record<string, any>[]> {
  const [walletRows, legacyRows] = await Promise.all([
    runQuery(
      `SELECT wt.*,
              COALESCE(up.email, u.email) AS user_email,
              COALESCE(up.full_name, u.full_name) AS user_name,
              up.id AS profile_id,
              ta.account_label,
              ta.account_type AS trading_account_type
       FROM wallet_transactions wt
       LEFT JOIN users u ON u.id = wt.user_id
       LEFT JOIN user_profiles up
         ON (up.id = wt.legacy_user_id OR LOWER(up.email) = LOWER(u.email))
       LEFT JOIN trading_accounts ta ON ta.id = wt.account_id
       WHERE wt.tx_type = 'deposit'
       ORDER BY wt.created_at DESC
       LIMIT 300`
    ).catch(() => []),
    runQuery(
      `SELECT d.*, up.email AS user_email, up.full_name AS user_name
       FROM deposits d
       LEFT JOIN user_profiles up ON up.id = d.user_id
       ORDER BY d.created_at DESC
       LIMIT 200`
    ).catch(() => []),
  ]);

  const byId = new Map<string, Record<string, any>>();
  for (const row of walletRows) {
    const norm = normalizeWalletDepositRow(row, { forAdmin: true });
    byId.set(String(norm.id), norm);
  }
  for (const row of legacyRows) {
    if (!byId.has(String(row.id))) {
      const norm = normalizeWalletDepositRow(row, { forAdmin: true });
      byId.set(String(norm.id), norm);
    }
  }

  let list = Array.from(byId.values()).sort(
    (a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)
  );

  const cleanFilter = String(statusFilter || "").trim().toLowerCase();
  if (cleanFilter && cleanFilter !== "all") {
    list = list.filter((d) => {
      const s = String(d.status || "").toLowerCase();
      if (cleanFilter === "completed" || cleanFilter === "approved") {
        return s === "approved" || s === "completed";
      }
      if (cleanFilter === "declined" || cleanFilter === "rejected" || cleanFilter === "failed") {
        return s === "declined" || s === "rejected" || s === "failed";
      }
      return s === cleanFilter;
    });
  }

  return list;
}

/**
 * Atomically approves a pending deposit in Neon PostgreSQL (`wallet_transactions` +
 * `deposits` + credits user's `self_capital` balance in `trading_accounts`,
 * `self_funded_accounts`, and `user_profiles`).
 */
export async function adminApproveDepositAtomic(
  runTx: SqlTransactionRunner,
  params: { depositId: string; adminUserId?: string }
) {
  const cleanId = String(params.depositId || "").trim();
  if (!cleanId) {
    throw new LedgerBusinessError(400, "INVALID_DEPOSIT_ID", "Deposit ID is required.");
  }

  return runTx(async (q) => {
    let txRow: Record<string, any> | null = null;
    if (isValidUuid(cleanId)) {
      const rows = await q(
        `SELECT * FROM wallet_transactions
         WHERE id = $1::uuid AND tx_type = 'deposit'
         LIMIT 1 FOR UPDATE`,
        [cleanId]
      );
      txRow = rows[0] || null;
    }

    // Fallback: look up legacy `deposits` row if not yet in `wallet_transactions`
    let legacyDep: Record<string, any> | null = null;
    if (!txRow) {
      const depRows = await q(
        "SELECT * FROM deposits WHERE id = $1 LIMIT 1 FOR UPDATE",
        [cleanId]
      );
      legacyDep = depRows[0] || null;
      if (!legacyDep) {
        throw new LedgerBusinessError(404, "DEPOSIT_NOT_FOUND", `Deposit ${cleanId} not found.`);
      }
    }

    const currentStatus = String((txRow || legacyDep)?.status || "pending").toLowerCase();
    if (currentStatus === "completed" || currentStatus === "approved") {
      return {
        ok: true,
        alreadyApproved: true,
        depositId: cleanId,
        message: "Deposit was already approved and credited.",
      };
    }

    // Resolve the trader's user_profile
    let userProfile: Record<string, any> | null = null;
    if (txRow?.legacy_user_id) {
      const pRows = await q("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1", [
        txRow.legacy_user_id,
      ]);
      userProfile = pRows[0] || null;
    }
    if (!userProfile && txRow?.user_id) {
      const uRows = await q("SELECT * FROM users WHERE id = $1::uuid LIMIT 1", [txRow.user_id]);
      if (uRows[0]?.email) {
        const pRows = await q(
          "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1",
          [uRows[0].email]
        );
        userProfile = pRows[0] || null;
      }
    }
    if (!userProfile && legacyDep?.user_id) {
      const pRows = await q("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1", [
        legacyDep.user_id,
      ]);
      userProfile = pRows[0] || null;
    }
    if (!userProfile) {
      throw new LedgerBusinessError(
        404,
        "USER_NOT_FOUND",
        "Associated user profile for this deposit could not be found."
      );
    }

    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    const selfAccount = await ensureCanonicalSelfCapitalAccount(q, {
      canonicalUserId: String(canonicalUser.id),
      legacyUserId: String(userProfile.id),
      profileSelfBalance: Number(userProfile.self_balance ?? 0),
      forUpdate: true,
    });

    const amount = roundMoney(Number((txRow || legacyDep)?.amount ?? 0));
    const accountTypeRaw = String(
      (txRow || legacyDep)?.account_type || "self_capital"
    ).toLowerCase();
    const isFundedOrder =
      accountTypeRaw === "live_funded" ||
      accountTypeRaw === "funded" ||
      accountTypeRaw === "challenge";

    if (txRow) {
      const transitioned = await q(
        `UPDATE wallet_transactions
         SET status = 'completed', updated_at = NOW()
         WHERE id = $1::uuid AND status = 'pending'
         RETURNING *`,
        [txRow.id]
      );
      if (!transitioned[0]) {
        return {
          ok: true,
          alreadyApproved: true,
          depositId: cleanId,
          message: "Deposit was already processed.",
        };
      }
      txRow = transitioned[0];
      await q(
        "UPDATE deposits SET status = 'completed', completed_at = NOW() WHERE id = $1",
        [String(txRow.id)]
      ).catch(() => {});
    } else if (legacyDep) {
      await q(
        "UPDATE deposits SET status = 'completed', completed_at = NOW() WHERE id = $1",
        [cleanId]
      );
      const insertedWallet = await q(
        `INSERT INTO wallet_transactions (
          user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
          account_type, legacy_user_id, created_at, updated_at
        ) VALUES (
          $1::uuid, $2::uuid, 'deposit', $3, $4, $5, 'completed', $6,
          $7, $8, NOW(), NOW()
        )
        RETURNING *`,
        [
          canonicalUser.id,
          selfAccount.id,
          String(legacyDep.network_or_method || "USDT (TRC-20)"),
          legacyDep.tx_hash || null,
          amount,
          `Approved deposit ${cleanId}`,
          isFundedOrder ? "live_funded" : "self_capital",
          String(userProfile.id),
        ]
      );
      txRow = insertedWallet[0] || null;
    }

    let updatedBalance = roundMoney(Number(selfAccount.balance ?? 0));
    if (!isFundedOrder && amount > 0) {
      const credited = await q(
        `UPDATE trading_accounts
         SET balance = balance + $1, updated_at = NOW()
         WHERE id = $2::uuid
         RETURNING balance`,
        [amount, selfAccount.id]
      );
      updatedBalance = credited[0]
        ? roundMoney(Number(credited[0].balance))
        : roundMoney(updatedBalance + amount);

      await q(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
        [updatedBalance, userProfile.id]
      );
      await q(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, userProfile.id]
      );

      await recordLegacyTransactionHistory(q, {
        userId: String(userProfile.id),
        accountType: "self_capital",
        accountId: String(selfAccount.legacy_account_id || selfAccount.id),
        entryType: "deposit",
        amount,
        balanceAfter: updatedBalance,
        referenceId: cleanId,
        note: `Admin approved deposit ($${amount.toFixed(2)})`,
      });
    }

    // Credit 10% Funded Purchase commission ONLY when an approved deposit is for a Funded Account order
    // (never credit purchase commission on regular self_capital deposits)
    let affiliateCommission: Record<string, any> | null = null;
    if (isFundedOrder && amount > 0) {
      const commRes = await creditAffiliateCommissionRuleTx(q, {
        sourceType: "funded_purchase",
        sourceId: String(txRow?.order_id || txRow?.id || cleanId),
        sourceUserId: String(canonicalUser.id),
        sourceLegacyUserId: String(userProfile.id),
        sourceEmail: String(userProfile.email || ""),
        sourceTxId: txRow?.id ? String(txRow.id) : null,
        baseAmount: amount,
        accountType: "live_funded",
        status: "completed",
        noteSuffix: String((txRow || legacyDep)?.package_name || "Funded Account"),
      });
      affiliateCommission = commRes.commission;
    }

    if (amount > 0 && userProfile?.id) {
      await insertUserNotificationIdempotent(
        q,
        buildDepositSuccessNotificationPayload({
          userId: String(userProfile.id),
          amountUsd: amount,
          accountType: isFundedOrder ? "live_funded" : "self_capital",
          referenceId: cleanId,
          orderId: txRow?.order_id ? String(txRow.order_id) : cleanId,
        })
      ).catch(() => {});
    }

    return {
      ok: true,
      deposit: txRow
        ? normalizeWalletDepositRow(
            {
              ...txRow,
              user_email: userProfile.email,
              user_name: userProfile.full_name || userProfile.email,
            },
            { forAdmin: true }
          )
        : null,
      creditedAmount: !isFundedOrder ? amount : 0,
      updatedBalance,
      affiliateCommission,
      message: isFundedOrder
        ? `Funded order approved ($${amount.toFixed(2)}).`
        : `Deposit approved! $${amount.toFixed(2)} credited to ${userProfile.email}'s Self-Capital balance.`,
    };
  });
}

/**
 * Atomically declines a pending deposit in Neon PostgreSQL (`wallet_transactions` + `deposits`).
 */
export async function adminDeclineDepositAtomic(
  runTx: SqlTransactionRunner,
  params: { depositId: string; reason?: string; adminUserId?: string }
) {
  const cleanId = String(params.depositId || "").trim();
  if (!cleanId) {
    throw new LedgerBusinessError(400, "INVALID_DEPOSIT_ID", "Deposit ID is required.");
  }
  const cleanReason = String(params.reason || "Declined by administrator").trim().slice(0, 300);

  return runTx(async (q) => {
    let updated: Record<string, any> | null = null;
    if (isValidUuid(cleanId)) {
      const rows = await q(
        `UPDATE wallet_transactions
         SET status = 'failed',
             notes = $2,
             updated_at = NOW()
         WHERE id = $1::uuid AND tx_type = 'deposit' AND status = 'pending'
         RETURNING *`,
        [cleanId, cleanReason]
      );
      updated = rows[0] || null;
    }

    const legacyUpdated = await q(
      "UPDATE deposits SET status = 'declined' WHERE id = $1 AND status = 'pending' RETURNING *",
      [cleanId]
    ).catch(() => []);

    if (!updated && !legacyUpdated[0]) {
      throw new LedgerBusinessError(
        400,
        "DEPOSIT_NOT_PENDING",
        "Pending deposit not found or already processed."
      );
    }

    return {
      ok: true,
      depositId: cleanId,
      status: "declined",
      reason: cleanReason,
      message: "Deposit request declined.",
    };
  });
}

/**
 * Admin users list + accounts directly from Neon PostgreSQL.
 */
export async function listAdminUsersFromNeon(runQuery: SqlQueryFn) {
  const [profiles, fundedRows, selfRows, demoRows] = await Promise.all([
    runQuery("SELECT * FROM user_profiles ORDER BY created_at DESC LIMIT 300"),
    runQuery("SELECT * FROM funded_accounts ORDER BY created_at DESC"),
    runQuery("SELECT * FROM self_funded_accounts ORDER BY created_at ASC"),
    runQuery("SELECT * FROM demo_accounts ORDER BY created_at ASC"),
  ]);

  const accountsByUser = new Map<string, any[]>();
  const pushAcc = (uid: string, acc: any) => {
    const list = accountsByUser.get(uid) || [];
    list.push(acc);
    accountsByUser.set(uid, list);
  };

  for (const f of fundedRows) {
    pushAcc(String(f.user_id), {
      id: String(f.id),
      tier: String(f.tier || "instant"),
      tier_name: String(f.plan_name || `$${Number(f.account_size || 0).toLocaleString()} Funded`),
      accountCategory: "funded",
      phase: String(f.phase || "funded"),
      size: Number(f.account_size ?? 0),
      current_balance: Number(f.balance ?? 0),
      equity: Number(f.equity ?? f.balance ?? 0),
      status: String(f.status || "active"),
    });
  }
  for (const s of selfRows) {
    pushAcc(String(s.user_id), {
      id: String(s.id),
      tier: "personal",
      tier_name: String(s.account_label || "Live Account (Self-Capital)"),
      accountCategory: "personal_live",
      phase: "personal_live",
      size: Number(s.balance ?? 0),
      current_balance: Number(s.balance ?? 0),
      equity: Number(s.equity ?? s.balance ?? 0),
      status: String(s.status || "active"),
    });
  }
  for (const d of demoRows) {
    pushAcc(String(d.user_id), {
      id: String(d.id),
      tier: "demo",
      tier_name: "Demo Account",
      accountCategory: "demo",
      phase: "demo",
      size: Number(d.balance ?? 10000),
      current_balance: Number(d.balance ?? 10000),
      equity: Number(d.balance ?? 10000),
      status: String(d.status || "active"),
    });
  }

  return profiles.map((p) => {
    const uid = String(p.id);
    const accs = accountsByUser.get(uid) || [];
    const totalBalance = accs
      .filter((a) => a.tier !== "demo")
      .reduce((sum, a) => sum + Number(a.current_balance || 0), 0);
    return {
      id: uid,
      email: String(p.email || ""),
      full_name: String(p.full_name || p.email || ""),
      role: p.is_admin || String(p.role || "").toLowerCase() === "admin" ? "admin" : "trader",
      kyc_status: String(p.kyc_status || "unverified").toLowerCase(),
      country: p.country || "United States",
      referral_code: p.referral_code || "",
      referred_by: p.referred_by || null,
      self_balance: Number(p.self_balance ?? 0),
      funded_balance: Number(p.funded_balance ?? 0),
      demo_balance: Number(p.demo_balance ?? 10000),
      affiliate_balance: Number(p.affiliate_balance ?? 0),
      total_balance: roundMoney(totalBalance),
      created_at: p.created_at ? new Date(p.created_at).getTime() : Date.now(),
      accounts: accs,
    };
  });
}

/**
 * Admin overview metrics directly from Neon PostgreSQL (`wallet_transactions`, `user_profiles`, etc.).
 */
export async function getAdminMetricsFromNeon(runQuery: SqlQueryFn) {
  const [userCounts, depositAgg, withdrawalAgg, kycAgg, fundedAgg] = await Promise.all([
    runQuery("SELECT COUNT(*)::int AS total_users FROM user_profiles"),
    runQuery(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_deposits_count,
         COALESCE(SUM(amount) FILTER (WHERE status = 'completed'), 0)::numeric AS total_deposits_usd
       FROM wallet_transactions
       WHERE tx_type = 'deposit'`
    ),
    runQuery(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_withdrawals_count,
         COALESCE(SUM(amount) FILTER (WHERE status = 'completed'), 0)::numeric AS total_withdrawals_usd
       FROM withdrawals`
    ).catch(() => [{ pending_withdrawals_count: 0, total_withdrawals_usd: 0 }]),
    runQuery(
      `SELECT COUNT(*) FILTER (WHERE LOWER(kyc_status) = 'pending')::int AS pending_kyc_count
       FROM user_profiles`
    ),
    runQuery(
      `SELECT COUNT(*) FILTER (WHERE status = 'active')::int AS active_funded_accounts,
              COALESCE(SUM(balance) FILTER (WHERE status = 'active'), 0)::numeric AS total_funded_capital
       FROM funded_accounts`
    ).catch(() => [{ active_funded_accounts: 0, total_funded_capital: 0 }]),
  ]);

  const totalDeposits = roundMoney(Number(depositAgg[0]?.total_deposits_usd ?? 0));
  const totalWithdrawals = roundMoney(Number(withdrawalAgg[0]?.total_withdrawals_usd ?? 0));

  return {
    totalUsers: Number(userCounts[0]?.total_users ?? 0),
    pendingDepositsCount: Number(depositAgg[0]?.pending_deposits_count ?? 0),
    totalDepositsVolume: totalDeposits,
    pendingWithdrawalsCount: Number(withdrawalAgg[0]?.pending_withdrawals_count ?? 0),
    totalWithdrawalsVolume: totalWithdrawals,
    pendingKycCount: Number(kycAgg[0]?.pending_kyc_count ?? 0),
    activeFundedAccounts: Number(fundedAgg[0]?.active_funded_accounts ?? 0),
    totalFundedCapital: roundMoney(Number(fundedAgg[0]?.total_funded_capital ?? 0)),
    netPlatformFlow: roundMoney(totalDeposits - totalWithdrawals),
  };
}

/**
 * Admin balance update synced across `trading_accounts`, legacy account tables, and `user_profiles`.
 */
export async function adminUpdateAccountBalanceAtomic(
  runTx: SqlTransactionRunner,
  params: {
    userId: string;
    accountId: string;
    newBalance: number;
    reason?: string;
  }
) {
  const balance = roundMoney(Number(params.newBalance));
  if (!Number.isFinite(balance) || balance < 0) {
    throw new LedgerBusinessError(400, "INVALID_BALANCE", "New balance must be a valid non-negative number.");
  }

  return runTx(async (q) => {
    const profileRows = await q(
      "SELECT * FROM user_profiles WHERE id = $1 LIMIT 1",
      [params.userId]
    );
    const userProfile = profileRows[0];
    if (!userProfile) {
      throw new LedgerBusinessError(404, "USER_NOT_FOUND", "User not found.");
    }

    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    const accIdUpper = String(params.accountId || "").toUpperCase();

    if (accIdUpper.includes("DEMO")) {
      await q(
        "UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2",
        [balance, userProfile.id]
      );
      await q(
        "UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2",
        [balance, userProfile.id]
      );
    } else if (accIdUpper.includes("LIVE") || accIdUpper.includes("PERS") || accIdUpper.includes("SELF")) {
      const selfTa = await ensureCanonicalSelfCapitalAccount(q, {
        canonicalUserId: String(canonicalUser.id),
        legacyUserId: String(userProfile.id),
        profileSelfBalance: Number(userProfile.self_balance ?? 0),
        forUpdate: true,
      });
      await q(
        "UPDATE trading_accounts SET balance = $1, updated_at = NOW() WHERE id = $2::uuid",
        [balance, selfTa.id]
      );
      await q(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
        [balance, userProfile.id]
      );
      await q(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [balance, userProfile.id]
      );
    } else {
      await q(
        "UPDATE funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3",
        [balance, params.accountId, userProfile.id]
      );
      await q(
        "UPDATE trading_accounts SET balance = $1, updated_at = NOW() WHERE (legacy_account_id = $2 OR id::text = $2) AND user_id = $3::uuid",
        [balance, params.accountId, canonicalUser.id]
      ).catch(() => {});
      await q(
        "UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2",
        [balance, userProfile.id]
      );
    }

    await recordLegacyTransactionHistory(q, {
      userId: String(userProfile.id),
      accountType: "admin_adjustment",
      accountId: params.accountId,
      entryType: "admin_balance_adjustment",
      amount: balance,
      balanceAfter: balance,
      referenceId: params.accountId,
      note: params.reason || "Administrative balance adjustment",
    });

    return {
      ok: true,
      userId: userProfile.id,
      accountId: params.accountId,
      newBalance: balance,
      message: `Account balance updated to $${balance.toFixed(2)}.`,
    };
  });
}

export async function listAdminWithdrawalsFromNeon(runQuery: SqlQueryFn, statusFilter?: string) {
  const rows = await runQuery(
    `SELECT w.*, up.email AS user_email, up.full_name AS user_name
     FROM withdrawals w
     LEFT JOIN user_profiles up ON up.id = w.user_id
     ORDER BY w.created_at DESC
     LIMIT 200`
  ).catch(() => []);

  let list = rows.map((r) => {
    const gross = roundMoney(Number(r.amount ?? 0));
    const feeRate = r.account_type === "funded" ? 0.1 : 0.03;
    const fee = roundMoney(gross * feeRate);
    return {
      id: String(r.id),
      user_id: String(r.user_id),
      user_email: r.user_email || "",
      user_name: r.user_name || r.user_email || "",
      account_id: String(r.account_id || ""),
      account_type: r.account_type === "self_funded" ? "self" : "funded",
      amount: gross,
      gross_amount: gross,
      fee,
      fee_amount: fee,
      net_amount: roundMoney(gross - fee),
      net_payout: roundMoney(gross - fee),
      wallet_address: r.wallet_or_method || "",
      tx_hash: r.tx_hash || "",
      status: String(r.status || "pending").toLowerCase(),
      requested_at: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
      processed_at: r.processed_at ? new Date(r.processed_at).getTime() : null,
    };
  });

  const clean = String(statusFilter || "").trim().toLowerCase();
  if (clean && clean !== "all") {
    list = list.filter((w) => w.status === clean);
  }
  return list;
}

export async function listAdminKycFromNeon(runQuery: SqlQueryFn, statusFilter?: string) {
  const rows = await runQuery(
    `SELECT
       up.id AS profile_id,
       up.email AS user_email,
       up.full_name AS profile_name,
       up.phone AS profile_phone,
       up.address AS profile_address,
       up.date_of_birth AS profile_dob,
       up.country AS profile_country,
       up.kyc_status AS profile_kyc_status,
       up.kyc_auto_verified AS profile_auto_verified,
       up.kyc_document_type AS profile_doc_type,
       up.kyc_document_number AS profile_doc_number,
       up.kyc_front_url AS profile_front_url,
       up.kyc_back_url AS profile_back_url,
       up.kyc_selfie_url AS profile_selfie_url,
       up.kyc_storage_provider AS profile_storage_provider,
       up.kyc_submitted_at AS profile_submitted_at,
       up.kyc_verified_at AS profile_verified_at,
       up.kyc_reviewed_at AS profile_reviewed_at,
       up.kyc_reviewed_by AS profile_reviewed_by,
       up.kyc_rejection_reason AS profile_rejection_reason,
       u.id AS canonical_user_id,
       k.id AS kyc_id,
       k.full_name AS kyc_full_name,
       k.date_of_birth AS kyc_dob,
       k.document_type AS kyc_doc_type,
       k.document_number AS kyc_doc_number,
       k.document_front_url AS kyc_front_url,
       k.document_back_url AS kyc_back_url,
       k.selfie_url AS kyc_selfie_url,
       k.front_file_name AS kyc_front_file_name,
       k.back_file_name AS kyc_back_file_name,
       k.selfie_file_name AS kyc_selfie_file_name,
       k.status AS kyc_row_status,
       k.auto_verified AS kyc_row_auto_verified,
       k.storage_provider AS kyc_row_storage_provider,
       k.rejection_reason AS kyc_row_rejection_reason,
       k.submitted_at AS kyc_row_submitted_at,
       k.reviewed_at AS kyc_row_reviewed_at,
       k.reviewed_by AS kyc_row_reviewed_by
     FROM user_profiles up
     LEFT JOIN users u ON LOWER(u.email) = LOWER(up.email)
     LEFT JOIN LATERAL (
       SELECT *
       FROM kyc_verifications kv
       WHERE kv.user_id = up.id
       ORDER BY kv.submitted_at DESC NULLS LAST
       LIMIT 1
     ) k ON TRUE
     WHERE up.kyc_submitted_at IS NOT NULL
        OR COALESCE(LOWER(up.kyc_status), 'unverified') <> 'unverified'
        OR up.kyc_front_url IS NOT NULL
        OR up.kyc_selfie_url IS NOT NULL
        OR up.kyc_reviewed_at IS NOT NULL
        OR k.id IS NOT NULL
     ORDER BY COALESCE(up.kyc_submitted_at, k.submitted_at, up.updated_at, up.created_at) DESC NULLS LAST
     LIMIT 250`
  ).catch(() => []);

  const toIsoOrNull = (val: any): string | null => {
    if (!val) return null;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  };

  let list = rows.map((r) => {
    const profileId = String(r.profile_id || "");
    const status = String(r.profile_kyc_status || r.kyc_row_status || "unverified").toLowerCase();
    const frontUrl = String(r.profile_front_url || r.kyc_front_url || "");
    const backUrl = String(r.profile_back_url || r.kyc_back_url || "");
    const selfieUrl = String(r.profile_selfie_url || r.kyc_selfie_url || "");
    const docType = String(r.profile_doc_type || r.kyc_doc_type || "ID Card");
    const docNumber = String(r.profile_doc_number || r.kyc_doc_number || "");
    const autoVerified = Boolean(r.profile_auto_verified ?? r.kyc_row_auto_verified ?? false);
    const storageProvider = String(r.profile_storage_provider || r.kyc_row_storage_provider || "");
    const rejectionReason = String(r.profile_rejection_reason || r.kyc_row_rejection_reason || "");
    const submittedAtIso = toIsoOrNull(r.profile_submitted_at || r.kyc_row_submitted_at);
    const verifiedAtIso = toIsoOrNull(
      r.profile_verified_at || (status === "verified" ? r.kyc_row_reviewed_at : null)
    );
    const reviewedAtIso = toIsoOrNull(r.profile_reviewed_at || r.kyc_row_reviewed_at);
    const reviewedBy = String(r.profile_reviewed_by || r.kyc_row_reviewed_by || "");
    const dob = r.profile_dob
      ? String(r.profile_dob)
      : r.kyc_dob
      ? (() => {
          const d = new Date(r.kyc_dob);
          return Number.isNaN(d.getTime()) ? "" : d.toISOString().split("T")[0];
        })()
      : "";

    return {
      id: profileId,
      kyc_record_id: r.kyc_id ? String(r.kyc_id) : null,
      user_id: profileId,
      canonical_user_id: r.canonical_user_id ? String(r.canonical_user_id) : null,
      email: r.user_email || "",
      user_email: r.user_email || "",
      full_name: r.profile_name || r.kyc_full_name || r.user_email || "",
      phone: r.profile_phone || "",
      address: r.profile_address || "",
      date_of_birth: dob,
      country: r.profile_country || "United States",
      doc_type: docType,
      kyc_document_type: docType,
      document_number: docNumber,
      kyc_document_number: docNumber,
      front_document_url: frontUrl,
      kyc_front_document_url: frontUrl,
      back_document_url: backUrl,
      kyc_back_document_url: backUrl,
      selfie_url: selfieUrl,
      kyc_selfie_url: selfieUrl,
      front_file_name: r.kyc_front_file_name || "",
      back_file_name: r.kyc_back_file_name || "",
      selfie_file_name: r.kyc_selfie_file_name || "",
      storage_provider: storageProvider,
      kyc_storage_provider: storageProvider,
      status,
      kyc_status: status,
      auto_verified: autoVerified,
      kyc_auto_verified: autoVerified,
      rejection_reason: rejectionReason,
      kyc_rejection_reason: rejectionReason,
      submitted_at: submittedAtIso,
      kyc_submitted_at: submittedAtIso,
      verified_at: verifiedAtIso,
      kyc_verified_at: verifiedAtIso,
      reviewed_at: reviewedAtIso,
      kyc_reviewed_at: reviewedAtIso,
      reviewed_by: reviewedBy,
      kyc_reviewed_by: reviewedBy,
    };
  });

  const clean = String(statusFilter || "").trim().toLowerCase();
  if (clean && clean !== "all") {
    list = list.filter((k) => k.status === clean);
  }
  return list;
}
