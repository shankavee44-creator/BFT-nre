/**
 * Shared runtime-agnostic (Cloudflare Workers + Node.js) referral tracking,
 * 3-tier ancestor edge mapping (`referral_edges`), orphan repair, and
 * authoritative Affiliate Dashboard payload builder for Neon PostgreSQL.
 *
 * Security & privacy guarantees:
 * - Strictly parameterized SQL queries (zero string interpolation of user input).
 * - Prevents self-referrals (by ID, email, or own referral code) and circular chains.
 * - Never overwrites an existing non-empty referral attribution with empty/stale data.
 * - Masks referred member email addresses (`al***@domain.com`) in user-facing responses.
 */

import { deterministicUuidFromSeed, isValidUuid } from "./neonLedgerEngine.ts";
import { roundMoney2 } from "./neonUnifiedEngine.ts";

export const REFERRAL_COOKIE_NAME = "bft_ref";
export const LEGACY_REFERRAL_COOKIE_NAME = "bft_ref_code";
export const REFERRAL_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days

export type ReferralSqlQueryFn = <T = Record<string, any>>(
  text: string,
  params?: any[]
) => Promise<T[]>;

export const NEON_REFERRAL_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS referral_edges (
    id BIGSERIAL PRIMARY KEY,
    referrer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    referred_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tier_level SMALLINT NOT NULL CHECK (tier_level IN (1, 2, 3)),
    referrer_legacy_id TEXT,
    referred_legacy_id TEXT,
    referral_code_used TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (referrer_user_id, referred_user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_referral_edges_referrer ON referral_edges (referrer_user_id, tier_level)`,
  `CREATE INDEX IF NOT EXISTS idx_referral_edges_referred ON referral_edges (referred_user_id)`,
  `CREATE TABLE IF NOT EXISTS referral_events_log (
    id BIGSERIAL PRIMARY KEY,
    email TEXT,
    referred_legacy_id TEXT,
    referred_user_id UUID,
    referral_code TEXT NOT NULL,
    resolved_sponsor_legacy_id TEXT,
    resolved_sponsor_user_id UUID,
    source TEXT NOT NULL DEFAULT 'register',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_referral_events_log_email ON referral_events_log (LOWER(email))`,
  `CREATE INDEX IF NOT EXISTS idx_referral_events_log_code ON referral_events_log (UPPER(referral_code))`,
];

let referralSchemaInitialized = false;

export async function ensureNeonReferralSchema(runQuery: ReferralSqlQueryFn): Promise<void> {
  if (referralSchemaInitialized) return;
  for (const stmt of NEON_REFERRAL_SCHEMA_STATEMENTS) {
    await runQuery(stmt).catch(() => {});
  }
  referralSchemaInitialized = true;
}

/**
 * Pure helper: normalizes a raw referral code string.
 * Returns `null` when empty, invalid, or too short — ensuring valid codes
 * are never overwritten by blank/malformed values.
 */
export function normalizeReferralCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, 40);
  if (cleaned.length < 3) return null;
  return cleaned;
}

/**
 * Pure helper: parses a Cookie header and extracts the active referral code.
 * Checks `bft_ref` (HttpOnly server cookie) first, then legacy `bft_ref_code`.
 */
export function extractReferralCodeFromCookieHeader(cookieHeader?: string | null): string | null {
  if (!cookieHeader || typeof cookieHeader !== "string") return null;
  const map: Record<string, string> = {};
  for (const segment of cookieHeader.split(";")) {
    const eqIdx = segment.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = segment.slice(0, eqIdx).trim();
    const val = segment.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      map[key] = decodeURIComponent(val);
    } catch {
      map[key] = val;
    }
  }
  return (
    normalizeReferralCode(map[REFERRAL_COOKIE_NAME]) ||
    normalizeReferralCode(map[LEGACY_REFERRAL_COOKIE_NAME]) ||
    null
  );
}

/**
 * Pure helper: resolves the authoritative referral code from request body and cookie.
 * Never lets an empty body field erase a valid cookie referral code.
 */
export function resolveReferralCodeInput(params: {
  bodyCode?: unknown;
  cookieHeader?: string | null;
}): string | null {
  return (
    normalizeReferralCode(params.bodyCode) ||
    extractReferralCodeFromCookieHeader(params.cookieHeader) ||
    null
  );
}

/**
 * Builds the `Set-Cookie` header for the HttpOnly server-side referral cookie.
 */
export function buildReferralCookieHeader(params: {
  requestUrl: string;
  forwardedProto?: string | null;
  code: string;
}): string | null {
  const clean = normalizeReferralCode(params.code);
  if (!clean) return null;
  const isHttps =
    params.requestUrl.startsWith("https://") || params.forwardedProto === "https";
  const sameSite = isHttps ? "SameSite=None; Secure; Partitioned" : "SameSite=Lax";
  return `${REFERRAL_COOKIE_NAME}=${encodeURIComponent(clean)}; Path=/; Max-Age=${REFERRAL_COOKIE_MAX_AGE_SECONDS}; HttpOnly; ${sameSite}`;
}

/**
 * Pure helper: masks an email address for safe affiliate dashboard display.
 * Example: `alexander.vance@gmail.com` -> `al***@gmail.com`
 */
export function maskEmailForAffiliate(email?: string | null): string {
  const clean = String(email || "").trim().toLowerCase();
  const atIdx = clean.indexOf("@");
  if (atIdx <= 0 || atIdx === clean.length - 1) return "trader@***";
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  return `${local.slice(0, 2)}***@${domain}`;
}

export function isSelfReferralMatch(params: {
  newUserId?: string | null;
  newUserEmail?: string | null;
  newUserOwnCode?: string | null;
  sponsorId?: string | null;
  sponsorEmail?: string | null;
  sponsorCode?: string | null;
}): boolean {
  const nId = String(params.newUserId || "").trim().toLowerCase();
  const sId = String(params.sponsorId || "").trim().toLowerCase();
  if (nId && sId && nId === sId) return true;

  const nEmail = String(params.newUserEmail || "").trim().toLowerCase();
  const sEmail = String(params.sponsorEmail || "").trim().toLowerCase();
  if (nEmail && sEmail && nEmail === sEmail) return true;

  const nCode = normalizeReferralCode(params.newUserOwnCode);
  const sCode = normalizeReferralCode(params.sponsorCode);
  if (nCode && sCode && nCode === sCode) return true;

  return false;
}

export interface ReferralEdgeCandidate {
  referrerUserId: string;
  referredUserId: string;
  tierLevel: 1 | 2 | 3;
  referrerLegacyId: string | null;
  referredLegacyId: string | null;
  referralCodeUsed: string | null;
}

/**
 * Pure helper: builds up to 3 cycle-free ancestor edges (Tier 1 -> Tier 2 -> Tier 3)
 * for a newly referred user.
 */
export function buildReferralEdgeChain(params: {
  newUserId: string;
  newLegacyId?: string | null;
  newUserEmail?: string | null;
  referralCodeUsed?: string | null;
  ancestors: Array<{
    userId: string;
    legacyId?: string | null;
    email?: string | null;
    referralCode?: string | null;
  }>;
}): ReferralEdgeCandidate[] {
  const edges: ReferralEdgeCandidate[] = [];
  const visitedIds = new Set<string>([String(params.newUserId || "").trim().toLowerCase()]);
  const visitedEmails = new Set<string>();
  const cleanNewEmail = String(params.newUserEmail || "").trim().toLowerCase();
  if (cleanNewEmail) visitedEmails.add(cleanNewEmail);

  let tier = 1;
  for (const anc of params.ancestors) {
    if (tier > 3) break;
    const ancId = String(anc.userId || "").trim().toLowerCase();
    const ancEmail = String(anc.email || "").trim().toLowerCase();
    if (!ancId || visitedIds.has(ancId)) break;
    if (ancEmail && visitedEmails.has(ancEmail)) break;

    visitedIds.add(ancId);
    if (ancEmail) visitedEmails.add(ancEmail);

    edges.push({
      referrerUserId: anc.userId,
      referredUserId: params.newUserId,
      tierLevel: tier as 1 | 2 | 3,
      referrerLegacyId: anc.legacyId || null,
      referredLegacyId: params.newLegacyId || null,
      referralCodeUsed: tier === 1 ? normalizeReferralCode(params.referralCodeUsed) : null,
    });
    tier += 1;
  }

  return edges;
}

export interface AffiliateMemberRow {
  id: string;
  userId: string;
  displayName: string;
  maskedEmail: string;
  email: string; // masked for safety
  tierLevel: 1 | 2 | 3;
  tier: 1 | 2 | 3;
  joinedAt: string;
  created_at: string;
  status: "active" | "funded" | "registered";
  tradingVolume: number;
  volumeContribution: number;
  commissionContribution: number;
  fundedBalance: number;
  selfBalance: number;
  hasActiveFunded: boolean;
  referralCodeUsed: string | null;
}

export interface AffiliateCommissionRow {
  id: string;
  earnerUserId: string;
  sourceUserId: string | null;
  referrer_id: string;
  referred_user_id: string;
  referred_user_name: string;
  referred_user_email: string;
  tierLevel: 1 | 2 | 3;
  level: 1 | 2 | 3;
  stream: "purchase" | "turnover" | "withdrawal";
  commissionRate: number;
  commission_rate: number;
  baseAmount: number;
  base_amount: number;
  commissionAmount: number;
  commission_amount: number;
  amount: number;
  status: "pending" | "paid" | "credited";
  description: string;
  createdAt: string;
  created_at: string;
}

/**
 * Ensures a canonical `users` UUID row exists for a `user_profiles` row inside
 * the current query/transaction runner.
 */
async function ensureCanonicalUserForReferral(
  q: ReferralSqlQueryFn,
  profile: Record<string, any>
): Promise<Record<string, any>> {
  const email = String(profile.email || "").trim().toLowerCase();
  const profileId = String(profile.id || "").trim();

  if (email) {
    const byEmail = await q("SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1", [email]);
    if (byEmail[0]) return byEmail[0];
  }

  const candidateUuid = deterministicUuidFromSeed(profileId || email);
  const byUuid = await q("SELECT * FROM users WHERE id = $1::uuid LIMIT 1", [candidateUuid]);
  if (byUuid[0]) return byUuid[0];

  const refCode =
    normalizeReferralCode(profile.referral_code) ||
    `BFT-${candidateUuid.replace(/-/g, "").slice(0, 6).toUpperCase()}`;

  const inserted = await q(
    `INSERT INTO users (
       id, email, password_hash, full_name, referral_code,
       two_fa_enabled, is_active, created_at, updated_at
     ) VALUES ($1::uuid, $2, $3, $4, $5, FALSE, TRUE, NOW(), NOW())
     ON CONFLICT (email) DO UPDATE SET
       full_name = COALESCE(NULLIF(users.full_name, ''), EXCLUDED.full_name),
       updated_at = NOW()
     RETURNING *`,
    [
      candidateUuid,
      email || `${candidateUuid.slice(0, 12)}@bft.io`,
      String(profile.password_hash || "migrated_account"),
      profile.full_name || null,
      refCode,
    ]
  ).catch(async () =>
    q(
      `INSERT INTO users (
         id, email, password_hash, full_name, referral_code,
         two_fa_enabled, is_active, created_at, updated_at
       ) VALUES ($1::uuid, $2, $3, $4, $5, FALSE, TRUE, NOW(), NOW())
       ON CONFLICT (email) DO UPDATE SET updated_at = NOW()
       RETURNING *`,
      [
        candidateUuid,
        email || `${candidateUuid.slice(0, 12)}@bft.io`,
        String(profile.password_hash || "migrated_account"),
        profile.full_name || null,
        `BFT-${candidateUuid.replace(/-/g, "").slice(0, 8).toUpperCase()}`,
      ]
    )
  );
  return inserted[0] || { id: candidateUuid, email, full_name: profile.full_name, referral_code: refCode };
}

/**
 * Inside a PostgreSQL transaction (or query runner), resolves a referral code to a
 * valid sponsor, prevents self-referrals, writes `user_profiles.referred_by` and
 * `users.referred_by_user_id`, records up to 3 ancestor tiers in `referral_edges`,
 * and logs attribution in `referral_events_log`.
 */
export async function linkReferralEdgesTx(
  q: ReferralSqlQueryFn,
  params: {
    newProfile: Record<string, any>;
    referralCode: string | null | undefined;
    source?: "register" | "session" | "repair";
  }
): Promise<{
  linked: boolean;
  referrerLegacyId: string | null;
  referrerUserId: string | null;
  edgesCreated: number;
  reason?: string;
}> {
  const cleanCode = normalizeReferralCode(params.referralCode);
  if (!cleanCode) {
    return { linked: false, referrerLegacyId: null, referrerUserId: null, edgesCreated: 0, reason: "no_code" };
  }

  const newProfileId = String(params.newProfile.id || "").trim();
  const newEmail = String(params.newProfile.email || "").trim().toLowerCase();
  const newOwnCode = normalizeReferralCode(params.newProfile.referral_code);

  // Resolve sponsor from user_profiles (by referral_code or id) first, then users
  const spProfiles = await q(
    `SELECT * FROM user_profiles
     WHERE UPPER(referral_code) = UPPER($1) OR id = $1
     LIMIT 1`,
    [cleanCode]
  );

  let sponsorProfile: Record<string, any> | null = spProfiles[0] || null;
  let sponsorCanonical: Record<string, any> | null = null;

  if (!sponsorProfile) {
    const spUsers = await q(
      `SELECT * FROM users WHERE UPPER(referral_code) = UPPER($1) LIMIT 1`,
      [cleanCode]
    );
    if (spUsers[0]) {
      sponsorCanonical = spUsers[0];
      const matchedProf = await q(
        `SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [String(spUsers[0].email || "")]
      );
      sponsorProfile = matchedProf[0] || null;
    }
  }

  if (!sponsorProfile && !sponsorCanonical) {
    // Record unresolved referral attempt in log so future repairs can resolve it
    await q(
      `INSERT INTO referral_events_log (email, referred_legacy_id, referral_code, source, status)
       VALUES ($1, $2, $3, $4, 'unresolved')`,
      [newEmail || null, newProfileId || null, cleanCode, params.source || "register"]
    ).catch(() => {});
    return { linked: false, referrerLegacyId: null, referrerUserId: null, edgesCreated: 0, reason: "sponsor_not_found" };
  }

  const resolvedSponsorId = sponsorProfile ? String(sponsorProfile.id) : String(sponsorCanonical!.id);
  const resolvedSponsorEmail = sponsorProfile
    ? String(sponsorProfile.email || "")
    : String(sponsorCanonical!.email || "");
  const resolvedSponsorCode = sponsorProfile
    ? String(sponsorProfile.referral_code || cleanCode)
    : String(sponsorCanonical!.referral_code || cleanCode);

  if (
    isSelfReferralMatch({
      newUserId: newProfileId,
      newUserEmail: newEmail,
      newUserOwnCode: newOwnCode,
      sponsorId: resolvedSponsorId,
      sponsorEmail: resolvedSponsorEmail,
      sponsorCode: resolvedSponsorCode,
    })
  ) {
    return { linked: false, referrerLegacyId: null, referrerUserId: null, edgesCreated: 0, reason: "self_referral" };
  }

  // Ensure canonical UUID rows exist for both user and direct sponsor
  const newCanonical = await ensureCanonicalUserForReferral(q, params.newProfile);
  if (!sponsorCanonical && sponsorProfile) {
    sponsorCanonical = await ensureCanonicalUserForReferral(q, sponsorProfile);
  }
  if (!sponsorCanonical) {
    return { linked: false, referrerLegacyId: null, referrerUserId: null, edgesCreated: 0, reason: "sponsor_canonical_missing" };
  }

  const newCanonicalId = String(newCanonical.id);
  const directSponsorCanonicalId = String(sponsorCanonical.id);

  // Set user_profiles.referred_by only if currently NULL/empty (never overwrite existing sponsor)
  if (newProfileId && sponsorProfile?.id) {
    await q(
      `UPDATE user_profiles
       SET referred_by = $1, updated_at = NOW()
       WHERE id = $2 AND (referred_by IS NULL OR TRIM(referred_by) = '')`,
      [String(sponsorProfile.id), newProfileId]
    ).catch(() => {});
  }

  // Set users.referred_by_user_id only if currently NULL
  await q(
    `UPDATE users
     SET referred_by_user_id = $1::uuid, updated_at = NOW()
     WHERE id = $2::uuid AND referred_by_user_id IS NULL AND id <> $1::uuid`,
    [directSponsorCanonicalId, newCanonicalId]
  ).catch(() => {});

  // Walk up to 3 ancestor levels (Tier 1 -> Tier 2 -> Tier 3)
  const ancestors: Array<{
    userId: string;
    legacyId?: string | null;
    email?: string | null;
    referralCode?: string | null;
  }> = [
    {
      userId: directSponsorCanonicalId,
      legacyId: sponsorProfile ? String(sponsorProfile.id) : null,
      email: resolvedSponsorEmail,
      referralCode: resolvedSponsorCode,
    },
  ];

  let currentProf: Record<string, any> | null = sponsorProfile;
  let currentCanonical: Record<string, any> | null = sponsorCanonical;
  const walkedIds = new Set<string>([newCanonicalId.toLowerCase(), directSponsorCanonicalId.toLowerCase()]);

  for (let depth = 2; depth <= 3; depth += 1) {
    let nextProf: Record<string, any> | null = null;
    let nextCanonical: Record<string, any> | null = null;

    if (currentCanonical?.referred_by_user_id && isValidUuid(String(currentCanonical.referred_by_user_id))) {
      const parentUuid: string = String(currentCanonical.referred_by_user_id);
      if (!walkedIds.has(parentUuid.toLowerCase())) {
        const pu: Record<string, any>[] = await q("SELECT * FROM users WHERE id = $1::uuid LIMIT 1", [parentUuid]);
        if (pu[0]) {
          nextCanonical = pu[0];
          const pp: Record<string, any>[] = await q("SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1", [
            String(pu[0].email || ""),
          ]);
          nextProf = pp[0] || null;
        }
      }
    }

    if (!nextCanonical && currentProf?.referred_by) {
      const parentRef: string = String(currentProf.referred_by).trim();
      if (parentRef) {
        const pp: Record<string, any>[] = await q(
          `SELECT * FROM user_profiles WHERE id = $1 OR UPPER(referral_code) = UPPER($1) LIMIT 1`,
          [parentRef]
        );
        if (pp[0]) {
          nextProf = pp[0];
          nextCanonical = await ensureCanonicalUserForReferral(q, pp[0]);
        }
      }
    }

    if (!nextCanonical) break;
    const nextId = String(nextCanonical.id);
    if (walkedIds.has(nextId.toLowerCase())) break;
    walkedIds.add(nextId.toLowerCase());

    ancestors.push({
      userId: nextId,
      legacyId: nextProf ? String(nextProf.id) : null,
      email: String(nextCanonical.email || ""),
      referralCode: String(nextCanonical.referral_code || ""),
    });
    currentProf = nextProf;
    currentCanonical = nextCanonical;
  }

  const edges = buildReferralEdgeChain({
    newUserId: newCanonicalId,
    newLegacyId: newProfileId || null,
    newUserEmail: newEmail,
    referralCodeUsed: cleanCode,
    ancestors,
  });

  let edgesCreated = 0;
  for (const edge of edges) {
    await q(
      `INSERT INTO referral_edges (
         referrer_user_id, referred_user_id, tier_level,
         referrer_legacy_id, referred_legacy_id, referral_code_used, created_at
       ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, NOW())
       ON CONFLICT (referrer_user_id, referred_user_id) DO NOTHING`,
      [
        edge.referrerUserId,
        edge.referredUserId,
        edge.tierLevel,
        edge.referrerLegacyId,
        edge.referredLegacyId,
        edge.referralCodeUsed,
      ]
    ).catch(() => {});
    edgesCreated += 1;
  }

  await q(
    `INSERT INTO referral_events_log (
       email, referred_legacy_id, referred_user_id, referral_code,
       resolved_sponsor_legacy_id, resolved_sponsor_user_id, source, status
     ) VALUES ($1, $2, $3::uuid, $4, $5, $6::uuid, $7, 'linked')`,
    [
      newEmail || null,
      newProfileId || null,
      newCanonicalId,
      cleanCode,
      sponsorProfile ? String(sponsorProfile.id) : null,
      directSponsorCanonicalId,
      params.source || "register",
    ]
  ).catch(() => {});

  return {
    linked: true,
    referrerLegacyId: sponsorProfile ? String(sponsorProfile.id) : null,
    referrerUserId: directSponsorCanonicalId,
    edgesCreated,
  };
}

/**
 * Idempotently backfills missing `referral_edges` and `users.referred_by_user_id`
 * for any users already referencing this sponsor via `user_profiles.referred_by`
 * or unresolved `referral_events_log` entries.
 */
export async function repairOrphanedReferralsForSponsor(
  q: ReferralSqlQueryFn,
  sponsorProfile: Record<string, any>
): Promise<number> {
  const sponsorId = String(sponsorProfile.id || "").trim();
  const sponsorCode = normalizeReferralCode(sponsorProfile.referral_code);
  if (!sponsorId) return 0;

  let repaired = 0;

  // 1. Direct referred profiles whose referral_edges row may be missing
  const directProfiles = await q(
    `SELECT * FROM user_profiles
     WHERE (referred_by = $1 OR ($2 <> '' AND UPPER(referred_by) = UPPER($2)))
       AND id <> $1
     ORDER BY created_at ASC
     LIMIT 200`,
    [sponsorId, sponsorCode || ""]
  ).catch(() => []);

  for (const child of directProfiles) {
    const res = await linkReferralEdgesTx(q, {
      newProfile: child,
      referralCode: sponsorCode || sponsorId,
      source: "repair",
    }).catch(() => ({ linked: false, edgesCreated: 0 }));
    if (res.linked) repaired += 1;
  }

  // 2. Unresolved log entries matching this sponsor's referral code
  if (sponsorCode) {
    const logs = await q(
      `SELECT id, email, referred_legacy_id FROM referral_events_log
       WHERE UPPER(referral_code) = UPPER($1) AND status = 'unresolved'
       ORDER BY created_at ASC
       LIMIT 100`,
      [sponsorCode]
    ).catch(() => []);

    for (const log of logs) {
      const childRows = await q(
        `SELECT * FROM user_profiles
         WHERE ($1 <> '' AND id = $1) OR ($2 <> '' AND LOWER(email) = LOWER($2))
         LIMIT 1`,
        [String(log.referred_legacy_id || ""), String(log.email || "")]
      ).catch(() => []);
      if (childRows[0] && String(childRows[0].id) !== sponsorId) {
        const res = await linkReferralEdgesTx(q, {
          newProfile: childRows[0],
          referralCode: sponsorCode,
          source: "repair",
        }).catch(() => ({ linked: false, edgesCreated: 0 }));
        if (res.linked) {
          await q(
            `UPDATE referral_events_log SET status = 'repaired', updated_at = NOW() WHERE id = $1`,
            [log.id]
          ).catch(() => {});
          repaired += 1;
        }
      }
    }
  }

  return repaired;
}

export function classifyCommissionStreamFromRow(row: Record<string, any>): "purchase" | "turnover" | "withdrawal" {
  const sourceType = String(row.source_type || "").trim().toLowerCase();
  if (sourceType === "funded_withdrawal" || sourceType === "withdrawal") return "withdrawal";
  if (sourceType === "self_capital_turnover" || sourceType === "turnover" || sourceType === "trade_activity") return "turnover";
  if (sourceType === "funded_purchase" || sourceType === "purchase") return "purchase";

  const rate = Number(row.commission_rate ?? row.rate ?? 0);
  const tier = Number(row.tier_level ?? row.level ?? 1);
  const notes = String(row.notes || row.package_name || row.description || "").toLowerCase();
  if (notes.includes("withdrawal") || (tier === 1 && Math.abs(rate - 0.08) < 0.005)) {
    return "withdrawal";
  }
  if (notes.includes("turnover") || notes.includes("self-capital") || notes.includes("self capital") || (tier === 1 && Math.abs(rate - 0.05) < 0.005)) {
    return "turnover";
  }
  return "purchase";
}

/**
 * Pure helper to build a consistent, backwards-compatible Affiliate Dashboard response.
 */
export function buildAffiliateDashboardResponse(params: {
  userRow: Record<string, any>;
  memberRows: AffiliateMemberRow[];
  commissionRows: AffiliateCommissionRow[];
  syncedAt?: string;
}) {
  const syncedAt = params.syncedAt || new Date().toISOString();
  const referrals = params.memberRows;
  const commissions = params.commissionRows;

  let pendingCommissionTotal = 0;
  let paidCommissionTotal = 0;
  let purchaseTotal = 0;
  let turnoverTotal = 0;
  let withdrawalTotal = 0;
  let tier1Earnings = 0;
  let tier2Earnings = 0;
  let tier3Earnings = 0;

  const pendingCommissions: AffiliateCommissionRow[] = [];
  const paidCommissions: AffiliateCommissionRow[] = [];

  for (const c of commissions) {
    const amt = Number(c.commissionAmount || 0);
    if (c.status === "pending") {
      pendingCommissionTotal += amt;
      pendingCommissions.push(c);
    } else {
      paidCommissionTotal += amt;
      paidCommissions.push(c);
    }
    if (c.stream === "withdrawal") withdrawalTotal += amt;
    else if (c.stream === "turnover") turnoverTotal += amt;
    else purchaseTotal += amt;

    if (c.tierLevel === 2) tier2Earnings += amt;
    else if (c.tierLevel === 3) tier3Earnings += amt;
    else tier1Earnings += amt;
  }

  const tier1Count = referrals.filter((r) => r.tierLevel === 1).length;
  const tier2Count = referrals.filter((r) => r.tierLevel === 2).length;
  const tier3Count = referrals.filter((r) => r.tierLevel === 3).length;
  const activeFundedCount = referrals.filter((r) => r.hasActiveFunded).length;
  const activeCount = referrals.filter((r) => r.status === "active" || r.status === "funded").length;
  const totalVolume = roundMoney2(referrals.reduce((s, r) => s + Number(r.volumeContribution || 0), 0));

  const computedTotalEarned = roundMoney2(pendingCommissionTotal + paidCommissionTotal);
  const storedTotalEarned = roundMoney2(Number(params.userRow.total_referral_earnings ?? 0));
  const totalReferralEarnings = Math.max(computedTotalEarned, storedTotalEarned);
  const affiliateBalance = roundMoney2(
    Math.max(Number(params.userRow.affiliate_balance ?? 0), roundMoney2(paidCommissionTotal))
  );

  return {
    ok: true,
    source: "neon" as const,
    syncedAt,
    serverTime: Date.now(),
    referralCode: String(params.userRow.referral_code || ""),
    affiliateBalance,
    totalReferralEarnings,
    commissionRates: {
      tier1Pct: 10,
      tier2Pct: 5,
      tier3Pct: 8,
      fundedPurchasePct: 10,
      selfCapitalTurnoverPct: 5,
      fundedWithdrawalPct: 8,
    },
    summary: {
      totalReferred: referrals.length,
      tier1Count,
      tier2Count,
      tier3Count,
      activeCount,
      activeFundedCount,
      totalVolume,
      pendingCommissions: roundMoney2(pendingCommissionTotal),
      paidCommissions: roundMoney2(paidCommissionTotal),
      purchaseEarnings: roundMoney2(purchaseTotal),
      turnoverEarnings: roundMoney2(turnoverTotal),
      withdrawalEarnings: roundMoney2(withdrawalTotal),
      totalEarnings: totalReferralEarnings,
      availableBalance: affiliateBalance,
    },
    referrals,
    commissions,
    pendingCommissions,
    paidCommissions,
    // Backwards-compatible `stats` envelope consumed by existing dashboard widgets
    stats: {
      totalEarned: totalReferralEarnings,
      unpaidEarnings: roundMoney2(pendingCommissionTotal),
      paidEarnings: roundMoney2(paidCommissionTotal),
      level1Earnings: roundMoney2(tier1Earnings),
      level2Earnings: roundMoney2(tier2Earnings),
      level3Earnings: roundMoney2(tier3Earnings),
      withdrawalEarnings: roundMoney2(withdrawalTotal),
      teamSize: referrals.length,
      totalRegisteredReferrals: referrals.length,
      activeDepositedCount: activeCount,
      activeFundedCount,
      totalPurchasedAccountsCount: activeFundedCount,
      isVipUnlocked: activeFundedCount >= 5,
      recentCommissions: commissions,
      networkTree: referrals.map((r) => ({
        id: r.id,
        fullName: r.displayName,
        email: r.maskedEmail,
        joinedDate: r.joinedAt,
        level: r.tierLevel,
        status: r.status,
        hasActiveFunded: r.hasActiveFunded,
        totalTurnover: r.volumeContribution,
        commissionContribution: r.commissionContribution,
      })),
    },
  };
}

/**
 * Authoritative Neon PostgreSQL loader for `/api/affiliate/dashboard` and
 * `/api/affiliate/referrals`. Automatically repairs any orphaned Tier 1/2/3 edges
 * before returning safe masked rows and exact commission totals.
 */
export async function fetchAuthoritativeAffiliateDashboard(
  q: ReferralSqlQueryFn,
  userRow: Record<string, any>
) {
  await ensureNeonReferralSchema(q);

  const userId = String(userRow.id || "").trim();
  const userEmail = String(userRow.email || "").trim().toLowerCase();
  const refCode = normalizeReferralCode(userRow.referral_code);

  // Best-effort idempotent orphan repair so legacy/direct registrations appear immediately
  await repairOrphanedReferralsForSponsor(q, userRow).catch(() => 0);

  const canonicalUsers = userEmail
    ? await q("SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1", [userEmail]).catch(() => [])
    : [];
  const canonicalUserId = canonicalUsers[0]?.id ? String(canonicalUsers[0].id) : deterministicUuidFromSeed(userId || userEmail);

  // Query 1: referral_edges across Tier 1, 2, 3
  const edgeRows = await q(
    `SELECT re.tier_level, re.referral_code_used, re.created_at AS edge_created_at,
            u.id AS canonical_id, u.email AS u_email, u.full_name AS u_name, u.created_at AS u_created_at,
            up.id AS profile_id, up.email AS p_email, up.full_name AS p_name, up.created_at AS p_created_at,
            up.funded_balance, up.self_balance
     FROM referral_edges re
     JOIN users u ON u.id = re.referred_user_id
     LEFT JOIN user_profiles up ON LOWER(up.email) = LOWER(u.email)
     WHERE re.referrer_user_id = $1::uuid
     ORDER BY re.tier_level ASC, COALESCE(up.created_at, u.created_at, re.created_at) DESC
     LIMIT 500`,
    [canonicalUserId]
  ).catch(() => []);

  // Query 2: direct user_profiles fallback (covers accounts where edge creation hasn't run yet)
  const directProfileRows = await q(
    `SELECT id AS profile_id, email AS p_email, full_name AS p_name, created_at AS p_created_at,
            funded_balance, self_balance
     FROM user_profiles
     WHERE (referred_by = $1 OR ($2 <> '' AND UPPER(referred_by) = UPPER($2)))
       AND id <> $1
     ORDER BY created_at DESC
     LIMIT 500`,
    [userId, refCode || ""]
  ).catch(() => []);

  // Query 3: commissions earned by this user
  const rawCommRows = await q(
    `SELECT ac.*, su.email AS source_email, su.full_name AS source_name, sp.id AS source_profile_id
     FROM affiliate_commissions ac
     JOIN users eu ON eu.id = ac.earner_user_id
     LEFT JOIN users su ON su.id = ac.source_user_id
     LEFT JOIN user_profiles sp ON LOWER(sp.email) = LOWER(su.email)
     WHERE LOWER(eu.email) = LOWER($1) OR ac.earner_user_id = $2::uuid
     ORDER BY ac.created_at DESC
     LIMIT 200`,
    [userEmail, canonicalUserId]
  ).catch(() => []);

  // Merge unique referred members (preferring edge row tierLevel)
  const memberMap = new Map<string, {
    id: string;
    canonicalId: string;
    displayName: string;
    email: string;
    tierLevel: 1 | 2 | 3;
    joinedAt: string;
    fundedBalance: number;
    selfBalance: number;
    referralCodeUsed: string | null;
  }>();

  for (const row of edgeRows) {
    const email = String(row.p_email || row.u_email || "").trim().toLowerCase();
    const id = String(row.profile_id || row.canonical_id || "").trim();
    const key = email || id;
    if (!key) continue;
    const rawTier = Number(row.tier_level || 1);
    const tierLevel: 1 | 2 | 3 = rawTier === 2 ? 2 : rawTier === 3 ? 3 : 1;
    memberMap.set(key, {
      id,
      canonicalId: String(row.canonical_id || deterministicUuidFromSeed(id || email)),
      displayName: String(row.p_name || row.u_name || "Trader").trim() || "Trader",
      email,
      tierLevel,
      joinedAt: new Date(row.p_created_at || row.u_created_at || row.edge_created_at || Date.now()).toISOString(),
      fundedBalance: roundMoney2(Number(row.funded_balance ?? 0)),
      selfBalance: roundMoney2(Number(row.self_balance ?? 0)),
      referralCodeUsed: row.referral_code_used ? String(row.referral_code_used) : null,
    });
  }

  for (const row of directProfileRows) {
    const email = String(row.p_email || "").trim().toLowerCase();
    const id = String(row.profile_id || "").trim();
    const key = email || id;
    if (!key || memberMap.has(key)) continue;
    memberMap.set(key, {
      id,
      canonicalId: deterministicUuidFromSeed(id || email),
      displayName: String(row.p_name || "Trader").trim() || "Trader",
      email,
      tierLevel: 1,
      joinedAt: new Date(row.p_created_at || Date.now()).toISOString(),
      fundedBalance: roundMoney2(Number(row.funded_balance ?? 0)),
      selfBalance: roundMoney2(Number(row.self_balance ?? 0)),
      referralCodeUsed: refCode,
    });
  }

  // Fetch trading volume contribution for referred members
  const memberCanonicalIds = Array.from(memberMap.values())
    .map((m) => m.canonicalId)
    .filter((id) => isValidUuid(id));

  const volumeByCanonicalId = new Map<string, number>();
  const activeFundedByCanonicalId = new Map<string, boolean>();

  if (memberCanonicalIds.length > 0) {
    const volRows = await q(
      `SELECT user_id, COALESCE(SUM(stake_amount), 0) AS total_volume
       FROM trades
       WHERE user_id = ANY($1::uuid[])
       GROUP BY user_id`,
      [memberCanonicalIds]
    ).catch(() => []);
    for (const vr of volRows) {
      volumeByCanonicalId.set(String(vr.user_id), roundMoney2(Number(vr.total_volume ?? 0)));
    }

    const acctRows = await q(
      `SELECT user_id, account_type, status
       FROM trading_accounts
       WHERE user_id = ANY($1::uuid[]) AND status = 'active'`,
      [memberCanonicalIds]
    ).catch(() => []);
    for (const ar of acctRows) {
      if (String(ar.account_type || "") === "live_funded") {
        activeFundedByCanonicalId.set(String(ar.user_id), true);
      }
    }
  }

  // Map commissions & aggregate commission contribution per referred member
  const commissionBySourceKey = new Map<string, number>();
  const commissionRows: AffiliateCommissionRow[] = rawCommRows.map((c) => {
    const tierRaw = Number(c.tier_level ?? 1);
    const tierLevel: 1 | 2 | 3 = tierRaw === 2 ? 2 : tierRaw === 3 ? 3 : 1;
    const rate = Number(c.commission_rate ?? (tierLevel === 2 ? 0.05 : tierLevel === 3 ? 0.08 : 0.1));
    const baseAmount = roundMoney2(Number(c.base_amount ?? 0));
    const commissionAmount = roundMoney2(Number(c.commission_amount ?? 0));
    const sourceEmail = String(c.source_email || "").trim().toLowerCase();
    const sourceUserId = c.source_user_id ? String(c.source_user_id) : null;
    const maskedEmail = maskEmailForAffiliate(sourceEmail);
    const stream = classifyCommissionStreamFromRow(c);

    if (sourceEmail) {
      commissionBySourceKey.set(
        sourceEmail,
        roundMoney2((commissionBySourceKey.get(sourceEmail) || 0) + commissionAmount)
      );
    } else if (sourceUserId) {
      commissionBySourceKey.set(
        sourceUserId,
        roundMoney2((commissionBySourceKey.get(sourceUserId) || 0) + commissionAmount)
      );
    }

    const rawStatus = String(c.status || "credited").toLowerCase();
    const status: "pending" | "paid" | "credited" =
      rawStatus === "pending" ? "pending" : rawStatus === "paid" ? "paid" : "credited";

    const desc =
      String(c.description || "").trim() ||
      (stream === "withdrawal"
        ? `Funded Withdrawal (${Math.round(rate * 100)}%)`
        : stream === "turnover"
        ? `Self Capital Turnover (${Math.round(rate * 100)}%)`
        : `Funded Purchase (${Math.round(rate * 100)}%)`);

    return {
      id: String(c.id),
      earnerUserId: String(c.earner_user_id || canonicalUserId),
      sourceUserId,
      referrer_id: userId,
      referred_user_id: String(c.source_profile_id || sourceUserId || "trader"),
      referred_user_name: String(c.source_name || maskedEmail || "Trader"),
      referred_user_email: maskedEmail,
      tierLevel,
      level: tierLevel,
      stream,
      commissionRate: rate,
      commission_rate: rate,
      baseAmount,
      base_amount: baseAmount,
      commissionAmount,
      commission_amount: commissionAmount,
      amount: commissionAmount,
      status,
      description: desc,
      createdAt: c.created_at ? new Date(c.created_at).toISOString() : new Date().toISOString(),
      created_at: c.created_at ? new Date(c.created_at).toISOString() : new Date().toISOString(),
    };
  });

  const memberRows: AffiliateMemberRow[] = Array.from(memberMap.values())
    .map((m) => {
      const vol = volumeByCanonicalId.get(m.canonicalId) || 0;
      const comm =
        commissionBySourceKey.get(m.email) ??
        commissionBySourceKey.get(m.canonicalId) ??
        0;
      const hasFunded = Boolean(activeFundedByCanonicalId.get(m.canonicalId) || m.fundedBalance > 0);
      const status: "active" | "funded" | "registered" = hasFunded
        ? "funded"
        : m.selfBalance > 0 || vol > 0
        ? "active"
        : "registered";
      const maskedEmail = maskEmailForAffiliate(m.email);

      return {
        id: m.id,
        userId: m.id,
        displayName: m.displayName,
        maskedEmail,
        email: maskedEmail,
        tierLevel: m.tierLevel,
        tier: m.tierLevel,
        joinedAt: m.joinedAt,
        created_at: m.joinedAt,
        status,
        tradingVolume: vol,
        volumeContribution: vol,
        commissionContribution: comm,
        fundedBalance: m.fundedBalance,
        selfBalance: m.selfBalance,
        hasActiveFunded: hasFunded,
        referralCodeUsed: m.referralCodeUsed,
      };
    })
    .sort((a, b) => {
      if (a.tierLevel !== b.tierLevel) return a.tierLevel - b.tierLevel;
      return new Date(b.joinedAt).getTime() - new Date(a.joinedAt).getTime();
    });

  return buildAffiliateDashboardResponse({
    userRow,
    memberRows,
    commissionRows,
  });
}
