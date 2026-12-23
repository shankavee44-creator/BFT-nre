import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeReferralCode,
  extractReferralCodeFromCookieHeader,
  resolveReferralCodeInput,
  buildReferralCookieHeader,
  maskEmailForAffiliate,
  isSelfReferralMatch,
  buildReferralEdgeChain,
  buildAffiliateDashboardResponse,
  type AffiliateMemberRow,
  type AffiliateCommissionRow,
} from "./neonReferralOps";
import {
  diffRealtimeSnapshotDomains,
  sanitizeUserForRealtime,
  REALTIME_INVALIDATION_EVENTS,
  type AuthoritativeRealtimeSnapshot,
} from "./neonRealtimeSnapshot";

test("normalizeReferralCode trims, uppercases, strips invalid chars, and rejects short/empty values", () => {
  assert.equal(normalizeReferralCode("  bft-abc123  "), "BFT-ABC123");
  assert.equal(normalizeReferralCode("ref_99!@#"), "REF_99");
  assert.equal(normalizeReferralCode(""), null);
  assert.equal(normalizeReferralCode("   "), null);
  assert.equal(normalizeReferralCode("ab"), null);
  assert.equal(normalizeReferralCode(null), null);
  assert.equal(normalizeReferralCode(undefined), null);
});

test("extractReferralCodeFromCookieHeader prefers bft_ref over legacy bft_ref_code", () => {
  assert.equal(
    extractReferralCodeFromCookieHeader("session=xyz; bft_ref_code=OLD123; bft_ref=NEW456"),
    "NEW456"
  );
  assert.equal(
    extractReferralCodeFromCookieHeader("session=xyz; bft_ref_code=legacy_77"),
    "LEGACY_77"
  );
  assert.equal(extractReferralCodeFromCookieHeader("session=xyz; bft_ref=%20"), null);
  assert.equal(extractReferralCodeFromCookieHeader(null), null);
});

test("resolveReferralCodeInput never lets an empty body erase a valid cookie code", () => {
  assert.equal(
    resolveReferralCodeInput({
      bodyCode: "body-999",
      cookieHeader: "bft_ref=COOKIE111",
    }),
    "BODY-999"
  );
  assert.equal(
    resolveReferralCodeInput({
      bodyCode: "",
      cookieHeader: "bft_ref=COOKIE111",
    }),
    "COOKIE111"
  );
  assert.equal(
    resolveReferralCodeInput({
      bodyCode: null,
      cookieHeader: "bft_ref_code=LEGACY222",
    }),
    "LEGACY222"
  );
  assert.equal(
    resolveReferralCodeInput({
      bodyCode: "x",
      cookieHeader: "other=1",
    }),
    null
  );
});

test("buildReferralCookieHeader sets HttpOnly and adapts SameSite/Secure for HTTPS vs local HTTP", () => {
  const httpsCookie = buildReferralCookieHeader({
    requestUrl: "https://binaryfundedtrader.com/api/affiliate/capture-ref",
    forwardedProto: "https",
    code: "bft-alpha",
  });
  assert.ok(httpsCookie);
  assert.match(httpsCookie, /^bft_ref=BFT-ALPHA;/);
  assert.match(httpsCookie, /HttpOnly/);
  assert.match(httpsCookie, /SameSite=None; Secure; Partitioned/);

  const httpCookie = buildReferralCookieHeader({
    requestUrl: "http://127.0.0.1:3000/api/affiliate/capture-ref",
    code: "bft-local",
  });
  assert.ok(httpCookie);
  assert.match(httpCookie, /HttpOnly/);
  assert.match(httpCookie, /SameSite=Lax/);
  assert.equal(
    buildReferralCookieHeader({
      requestUrl: "https://binaryfundedtrader.com",
      code: "",
    }),
    null
  );
});

test("maskEmailForAffiliate protects raw member emails", () => {
  assert.equal(maskEmailForAffiliate("alexander.vance@gmail.com"), "al***@gmail.com");
  assert.equal(maskEmailForAffiliate("ab@example.org"), "a***@example.org");
  assert.equal(maskEmailForAffiliate("x@example.org"), "x***@example.org");
  assert.equal(maskEmailForAffiliate(""), "trader@***");
});

test("isSelfReferralMatch blocks self-referral by ID, email, or own referral code", () => {
  assert.equal(
    isSelfReferralMatch({ newUserId: "u1", sponsorId: "U1" }),
    true
  );
  assert.equal(
    isSelfReferralMatch({ newUserEmail: "User@Test.com", sponsorEmail: "user@test.com" }),
    true
  );
  assert.equal(
    isSelfReferralMatch({ newUserOwnCode: "bft-123", sponsorCode: "BFT-123" }),
    true
  );
  assert.equal(
    isSelfReferralMatch({
      newUserId: "u2",
      newUserEmail: "new@test.com",
      newUserOwnCode: "BFT-NEW",
      sponsorId: "u1",
      sponsorEmail: "sponsor@test.com",
      sponsorCode: "BFT-SPN",
    }),
    false
  );
});

test("buildReferralEdgeChain builds up to 3 cycle-free ancestor tiers", () => {
  const edges = buildReferralEdgeChain({
    newUserId: "u-new",
    newLegacyId: "leg-new",
    newUserEmail: "new@example.com",
    referralCodeUsed: "bft-t1",
    ancestors: [
      { userId: "u-t1", legacyId: "leg-t1", email: "t1@example.com", referralCode: "BFT-T1" },
      { userId: "u-t2", legacyId: "leg-t2", email: "t2@example.com", referralCode: "BFT-T2" },
      { userId: "u-t3", legacyId: "leg-t3", email: "t3@example.com", referralCode: "BFT-T3" },
      { userId: "u-t4", legacyId: "leg-t4", email: "t4@example.com", referralCode: "BFT-T4" },
    ],
  });
  assert.equal(edges.length, 3);
  assert.deepEqual(
    edges.map((e) => [e.referrerUserId, e.tierLevel, e.referralCodeUsed]),
    [
      ["u-t1", 1, "BFT-T1"],
      ["u-t2", 2, null],
      ["u-t3", 3, null],
    ]
  );

  // Stops on self-referral or cycle
  const cyclic = buildReferralEdgeChain({
    newUserId: "u-new",
    newUserEmail: "new@example.com",
    referralCodeUsed: "BFT-LOOP",
    ancestors: [
      { userId: "u-t1", email: "t1@example.com" },
      { userId: "u-new", email: "new@example.com" },
      { userId: "u-t2", email: "t2@example.com" },
    ],
  });
  assert.equal(cyclic.length, 1);
  assert.equal(cyclic[0].referrerUserId, "u-t1");
});

test("buildAffiliateDashboardResponse aggregates Tier 1/2/3 counts, pending/paid totals, and backwards-compatible stats", () => {
  const memberRows: AffiliateMemberRow[] = [
    {
      id: "m1",
      userId: "m1",
      displayName: "Elena R",
      maskedEmail: "el***@gmail.com",
      email: "el***@gmail.com",
      tierLevel: 1,
      tier: 1,
      joinedAt: "2026-12-20T10:00:00.000Z",
      created_at: "2026-12-20T10:00:00.000Z",
      status: "funded",
      tradingVolume: 1200,
      volumeContribution: 1200,
      commissionContribution: 25,
      fundedBalance: 10000,
      selfBalance: 500,
      hasActiveFunded: true,
      referralCodeUsed: "BFT-SPN",
    },
    {
      id: "m2",
      userId: "m2",
      displayName: "Marcus T",
      maskedEmail: "ma***@outlook.com",
      email: "ma***@outlook.com",
      tierLevel: 2,
      tier: 2,
      joinedAt: "2026-12-21T10:00:00.000Z",
      created_at: "2026-12-21T10:00:00.000Z",
      status: "active",
      tradingVolume: 400,
      volumeContribution: 400,
      commissionContribution: 20,
      fundedBalance: 0,
      selfBalance: 200,
      hasActiveFunded: false,
      referralCodeUsed: null,
    },
    {
      id: "m3",
      userId: "m3",
      displayName: "Sofia L",
      maskedEmail: "so***@proton.me",
      email: "so***@proton.me",
      tierLevel: 3,
      tier: 3,
      joinedAt: "2026-12-22T10:00:00.000Z",
      created_at: "2026-12-22T10:00:00.000Z",
      status: "registered",
      tradingVolume: 0,
      volumeContribution: 0,
      commissionContribution: 8,
      fundedBalance: 0,
      selfBalance: 0,
      hasActiveFunded: false,
      referralCodeUsed: null,
    },
  ];

  const commissionRows: AffiliateCommissionRow[] = [
    {
      id: "c1",
      earnerUserId: "u-spn",
      sourceUserId: "u-m1",
      referrer_id: "spn",
      referred_user_id: "m1",
      referred_user_name: "Elena R",
      referred_user_email: "el***@gmail.com",
      tierLevel: 1,
      level: 1,
      stream: "purchase",
      commissionRate: 0.1,
      commission_rate: 0.1,
      baseAmount: 250,
      base_amount: 250,
      commissionAmount: 25,
      commission_amount: 25,
      amount: 25,
      status: "paid",
      description: "Tier 1 Funded Purchase (10%)",
      createdAt: "2026-12-20T12:00:00.000Z",
      created_at: "2026-12-20T12:00:00.000Z",
    },
    {
      id: "c2",
      earnerUserId: "u-spn",
      sourceUserId: "u-m2",
      referrer_id: "spn",
      referred_user_id: "m2",
      referred_user_name: "Marcus T",
      referred_user_email: "ma***@outlook.com",
      tierLevel: 2,
      level: 2,
      stream: "turnover",
      commissionRate: 0.05,
      commission_rate: 0.05,
      baseAmount: 400,
      base_amount: 400,
      commissionAmount: 20,
      commission_amount: 20,
      amount: 20,
      status: "pending",
      description: "Tier 2 Self-Capital Turnover (5%)",
      createdAt: "2026-12-21T12:00:00.000Z",
      created_at: "2026-12-21T12:00:00.000Z",
    },
    {
      id: "c3",
      earnerUserId: "u-spn",
      sourceUserId: "u-m3",
      referrer_id: "spn",
      referred_user_id: "m3",
      referred_user_name: "Sofia L",
      referred_user_email: "so***@proton.me",
      tierLevel: 3,
      level: 3,
      stream: "withdrawal",
      commissionRate: 0.08,
      commission_rate: 0.08,
      baseAmount: 100,
      base_amount: 100,
      commissionAmount: 8,
      commission_amount: 8,
      amount: 8,
      status: "credited",
      description: "Tier 3 Funded Withdrawal (8%)",
      createdAt: "2026-12-22T12:00:00.000Z",
      created_at: "2026-12-22T12:00:00.000Z",
    },
  ];

  const payload = buildAffiliateDashboardResponse({
    userRow: {
      referral_code: "BFT-SPN",
      affiliate_balance: 33,
      total_referral_earnings: 53,
    },
    memberRows,
    commissionRows,
    syncedAt: "2026-12-23T08:00:00.000Z",
  });

  assert.equal(payload.ok, true);
  assert.equal(payload.source, "neon");
  assert.equal(payload.syncedAt, "2026-12-23T08:00:00.000Z");
  assert.equal(payload.referralCode, "BFT-SPN");
  assert.equal(payload.summary.totalReferred, 3);
  assert.equal(payload.summary.tier1Count, 1);
  assert.equal(payload.summary.tier2Count, 1);
  assert.equal(payload.summary.tier3Count, 1);
  assert.equal(payload.summary.activeFundedCount, 1);
  assert.equal(payload.summary.activeCount, 2);
  assert.equal(payload.summary.totalVolume, 1600);
  assert.equal(payload.summary.pendingCommissions, 20);
  assert.equal(payload.summary.paidCommissions, 33);
  assert.equal(payload.summary.totalEarnings, 53);
  assert.equal(payload.pendingCommissions.length, 1);
  assert.equal(payload.paidCommissions.length, 2);
  assert.equal(payload.stats.level1Earnings, 25);
  assert.equal(payload.stats.level2Earnings, 20);
  assert.equal(payload.stats.level3Earnings, 8);
  assert.equal(payload.stats.teamSize, 3);
  assert.equal(payload.stats.recentCommissions.length, 3);
  assert.equal(payload.stats.networkTree.length, 3);
  assert.equal(payload.stats.networkTree[0].email, "el***@gmail.com");
});

test("diffRealtimeSnapshotDomains emits referral_updated on referralCount or commission change", () => {
  assert.ok((REALTIME_INVALIDATION_EVENTS as readonly string[]).includes("referral_updated"));

  const user = sanitizeUserForRealtime(
    {
      id: "usr_1",
      email: "sponsor@example.com",
      demoBalance: 10000,
      selfBalance: 250,
      fundedBalance: 0,
      kycStatus: "verified",
      affiliateBalance: 0,
      totalReferralEarnings: 0,
      updatedAt: "2026-12-23T08:00:00.000Z",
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
    syncedAt: "2026-12-23T08:00:00.000Z",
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
    accounts: [],
    trades: [],
    payments: [],
    withdrawals: [],
    bonuses: [],
    commissions: [],
    referralCount: 0,
  };

  assert.deepEqual(
    diffRealtimeSnapshotDomains(base, { ...base, referralCount: 1 }),
    ["referral_updated"]
  );
  assert.ok(
    diffRealtimeSnapshotDomains(base, {
      ...base,
      commissions: [{ id: "c1", status: "pending", commission_amount: 10 }],
    }).includes("referral_updated")
  );
});
