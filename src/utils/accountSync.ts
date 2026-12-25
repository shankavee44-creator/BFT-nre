/**
 * Pure deterministic synchronization helpers shared across Express,
 * Cloudflare Workers, and the React client.
 */

export const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  Vary: "Cookie, Authorization",
} as const;

export const ACCOUNT_STATE_SYNC_EVENT = "bft-balance-sync-requested";

export interface AuthoritativeTwoFaState {
  two_fa_enabled: boolean;
  twoFactorEnabled: boolean;
  is2faEnabled: boolean;
  two_fa_configured: boolean;
  hasSecret: boolean;
  two_fa_verified_at: string | null;
  twoFaVerifiedAt: string | null;
}

function toTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (val instanceof Date) return Number.isFinite(val.getTime()) ? val.getTime() : 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
}

function toIsoOrNull(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return Number.isFinite(val.getTime()) ? val.toISOString() : null;
  const ms = Date.parse(String(val));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Resolves the canonical 2FA status from the Neon `users` row (single source
 * of truth) and legacy `user_profiles` row. Uses `updated_at` when both rows
 * exist so a newly disabled state is never resurrected by a stale boolean OR,
 * and a newly enabled state is never lost if one table lagged behind.
 * Never returns the raw TOTP secret.
 */
export function resolveAuthoritativeTwoFaFields(
  profileRow: Record<string, any> | null | undefined,
  canonicalUserRow?: Record<string, any> | null
): AuthoritativeTwoFaState {
  const hasCanonical = Boolean(
    canonicalUserRow &&
      (canonicalUserRow.two_fa_enabled !== undefined ||
        canonicalUserRow.two_fa_secret !== undefined ||
        canonicalUserRow.two_fa_verified_at !== undefined)
  );

  const canonicalEnabled = Boolean(canonicalUserRow?.two_fa_enabled);
  const profileEnabled = Boolean(
    profileRow?.two_fa_enabled ?? profileRow?.is_2fa_enabled
  );

  const canonicalSecret = String(canonicalUserRow?.two_fa_secret || "").trim();
  const profileSecret = String(profileRow?.totp_secret || "").trim();
  const hasSecret = Boolean(canonicalSecret || profileSecret);

  let enabled = profileEnabled;
  if (hasCanonical) {
    const hasInlineCanonicalFlag =
      profileRow?.canonical_two_fa_enabled !== undefined &&
      profileRow?.canonical_two_fa_enabled !== null;
    if (canonicalEnabled === profileEnabled) {
      enabled = canonicalEnabled;
    } else if (hasInlineCanonicalFlag) {
      const canonicalTs = toTimestampMs(
        canonicalUserRow?.updated_at ?? profileRow?.canonical_two_fa_updated_at
      );
      const profileTs = toTimestampMs(profileRow?.updated_at);
      enabled = profileTs > canonicalTs ? profileEnabled : canonicalEnabled;
    } else {
      const canonicalTs = toTimestampMs(canonicalUserRow?.updated_at);
      const profileTs = toTimestampMs(profileRow?.updated_at);
      if (canonicalTs > 0 && profileTs > 0) {
        enabled = profileTs > canonicalTs ? profileEnabled : canonicalEnabled;
      } else {
        // Canonical `users` row wins when timestamps are absent/tied
        enabled = canonicalEnabled;
      }
    }
  }

  const verifiedAtRaw =
    canonicalUserRow?.two_fa_verified_at ??
    profileRow?.canonical_two_fa_verified_at ??
    profileRow?.two_fa_verified_at ??
    null;
  const verifiedAt = enabled ? toIsoOrNull(verifiedAtRaw) : null;

  return {
    two_fa_enabled: enabled,
    twoFactorEnabled: enabled,
    is2faEnabled: enabled,
    two_fa_configured: hasSecret,
    hasSecret,
    two_fa_verified_at: verifiedAt,
    twoFaVerifiedAt: verifiedAt,
  };
}

/**
 * Normalizes any client-side user profile object to extract the boolean 2FA state
 * consistently across Profile, Security Summary, and Delete Account modal checks.
 */
export function hasTwoFactorEnabled(
  profile: Record<string, any> | null | undefined
): boolean {
  if (!profile) return false;
  if (profile.two_fa_enabled !== undefined && profile.two_fa_enabled !== null) {
    return Boolean(profile.two_fa_enabled);
  }
  if (profile.twoFactorEnabled !== undefined && profile.twoFactorEnabled !== null) {
    return Boolean(profile.twoFactorEnabled);
  }
  if (profile.is2faEnabled !== undefined && profile.is2faEnabled !== null) {
    return Boolean(profile.is2faEnabled);
  }
  if (profile.is_2fa_enabled !== undefined && profile.is_2fa_enabled !== null) {
    return Boolean(profile.is_2fa_enabled);
  }
  return false;
}

/**
 * Triggers an immediate account/security/balance state re-fetch on the client
 * without creating overlapping requests.
 */
export function requestAccountStateSync(reason?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(ACCOUNT_STATE_SYNC_EVENT, {
      detail: { reason: reason || "mutation", timestamp: Date.now() },
    })
  );
}

/**
 * Forces an authoritative live re-sync from Neon PostgreSQL across balances,
 * 2FA, KYC, trades, transactions, funded accounts, bonuses, and commissions.
 */
export function forceSyncFromDB(reason: string = "manual"): void {
  requestAccountStateSync(reason);
}

/**
 * Alias for `forceSyncFromDB()` used across real-time invalidation listeners
 * and post-mutation hooks to hydrate all Neon domains atomically.
 */
export function hydrateAllFromDB(reason: string = "realtime"): void {
  requestAccountStateSync(reason);
}

/**
 * Merges an authoritative server user payload into the local React profile state.
 * Server values always win over stale cached snapshots; returns the exact `prev`
 * reference when no tracked field changed so charts and memos stay stable.
 */
export function mergeServerProfileOverLocal<T extends Record<string, any>>(
  prev: T,
  serverUser: Record<string, any>,
  opts: {
    freshDemoBal?: number | null;
    freshSelfBal?: number | null;
    freshFundedBal?: number | null;
    resolvedKycStatus: string;
    ignoreUpdatedAtGuard?: boolean;
  }
): T {
  const prevUpdatedMs = toTimestampMs(prev.updatedAt ?? prev.updated_at);
  const serverUpdatedMs = toTimestampMs(serverUser.updatedAt ?? serverUser.updated_at);
  // Server DB payload always wins unless both carry timestamps and server is strictly older
  // (protects against an older in-flight poll completing after a newer mutation response).
  // Bypassed during explicit authoritative forceSyncFromDB() so direct SQL edits without
  // bumping `updated_at` always reflect immediately in the live UI.
  const isStaleResponse =
    !opts.ignoreUpdatedAtGuard &&
    prevUpdatedMs > 0 &&
    serverUpdatedMs > 0 &&
    serverUpdatedMs < prevUpdatedMs &&
    String(prev.id || "") === String(serverUser.id || "");
  if (isStaleResponse) {
    return prev;
  }

  const nextDemo =
    opts.freshDemoBal !== null && opts.freshDemoBal !== undefined
      ? opts.freshDemoBal
      : typeof serverUser.demoBalance === "number"
      ? serverUser.demoBalance
      : prev.demoBalance;
  const nextSelf =
    opts.freshSelfBal !== null && opts.freshSelfBal !== undefined
      ? opts.freshSelfBal
      : typeof serverUser.self_capital_balance === "number"
      ? serverUser.self_capital_balance
      : typeof serverUser.selfBalance === "number"
      ? serverUser.selfBalance
      : prev.selfBalance;
  const nextFunded =
    opts.freshFundedBal !== null && opts.freshFundedBal !== undefined
      ? opts.freshFundedBal
      : typeof serverUser.fundedBalance === "number"
      ? serverUser.fundedBalance
      : prev.fundedBalance;
  const nextAffiliate =
    typeof serverUser.affiliateBalance === "number"
      ? serverUser.affiliateBalance
      : prev.affiliateBalance;
  const nextTotalRef =
    typeof serverUser.totalReferralEarnings === "number"
      ? serverUser.totalReferralEarnings
      : prev.totalReferralEarnings;

  const hasServer2fa =
    serverUser.two_fa_enabled !== undefined ||
    serverUser.twoFactorEnabled !== undefined ||
    serverUser.is2faEnabled !== undefined ||
    serverUser.is_2fa_enabled !== undefined;
  const nextTwoFactorEnabled = hasServer2fa
    ? hasTwoFactorEnabled(serverUser)
    : hasTwoFactorEnabled(prev);
  const nextTwoFactorVerifiedAt =
    serverUser.two_fa_verified_at !== undefined || serverUser.twoFaVerifiedAt !== undefined
      ? serverUser.two_fa_verified_at ?? serverUser.twoFaVerifiedAt ?? null
      : prev.two_fa_verified_at ?? prev.twoFaVerifiedAt ?? null;

  const nextPhone =
    serverUser.phone !== undefined && serverUser.phone !== null
      ? String(serverUser.phone)
      : prev.phone;
  const nextCountry = serverUser.country || prev.country;
  const nextTimezone =
    typeof serverUser.timezone === "string" && serverUser.timezone.trim() !== ""
      ? serverUser.timezone.trim()
      : prev.timezone;
  const nextAddress =
    serverUser.address !== undefined && serverUser.address !== null
      ? String(serverUser.address)
      : prev.address;
  const nextDob =
    serverUser.dateOfBirth !== undefined && serverUser.dateOfBirth !== null
      ? String(serverUser.dateOfBirth)
      : prev.dateOfBirth;
  const nextAvatar =
    serverUser.avatarUrl !== undefined && serverUser.avatarUrl !== null
      ? String(serverUser.avatarUrl)
      : prev.avatarUrl;
  const nextLocked = Boolean(serverUser.detailsConfirmed || serverUser.profileLocked);
  const nextFullName = serverUser.fullName || prev.fullName;
  const hasServerOnboarding =
    serverUser.onboardingCompleted !== undefined || serverUser.onboarding_completed !== undefined;
  const nextOnboardingCompleted = hasServerOnboarding
    ? Boolean(serverUser.onboardingCompleted ?? serverUser.onboarding_completed)
    : Boolean(prev.onboardingCompleted ?? prev.onboarding_completed);
  const nextBonus =
    typeof serverUser.bonusBalance === "number"
      ? serverUser.bonusBalance
      : prev.bonusBalance;
  const nextTurnoverReq =
    typeof serverUser.totalTurnoverRequired === "number"
      ? serverUser.totalTurnoverRequired
      : prev.totalTurnoverRequired;
  const nextTurnoverCur =
    typeof serverUser.currentTurnover === "number"
      ? serverUser.currentTurnover
      : prev.currentTurnover;
  const nextHasUsedBft100 =
    serverUser.hasUsedBft100 !== undefined
      ? Boolean(serverUser.hasUsedBft100)
      : prev.hasUsedBft100;
  const nextKycAutoVerified =
    serverUser.kycAutoVerified !== undefined || serverUser.kyc_auto_verified !== undefined
      ? Boolean(serverUser.kycAutoVerified ?? serverUser.kyc_auto_verified)
      : Boolean(prev.kycAutoVerified ?? prev.kyc_auto_verified);
  const nextKycVerifiedAt =
    serverUser.kycVerifiedAt !== undefined
      ? serverUser.kycVerifiedAt || undefined
      : prev.kycVerifiedAt;
  const nextKycRejectionReason =
    serverUser.kycRejectionReason !== undefined
      ? serverUser.kycRejectionReason || undefined
      : prev.kycRejectionReason;
  const nextUpdatedAt = serverUser.updatedAt ?? serverUser.updated_at ?? prev.updatedAt;

  const isUnchanged =
    prev.id === (serverUser.id || prev.id) &&
    prev.email === (serverUser.email || prev.email) &&
    prev.fullName === nextFullName &&
    prev.phone === nextPhone &&
    prev.country === nextCountry &&
    prev.timezone === nextTimezone &&
    prev.address === nextAddress &&
    prev.dateOfBirth === nextDob &&
    prev.avatarUrl === nextAvatar &&
    prev.profileLocked === nextLocked &&
    Boolean(prev.twoFactorEnabled) === nextTwoFactorEnabled &&
    Boolean(prev.is2faEnabled) === nextTwoFactorEnabled &&
    Boolean(prev.two_fa_enabled) === nextTwoFactorEnabled &&
    (prev.two_fa_verified_at ?? null) === nextTwoFactorVerifiedAt &&
    prev.kycStatus === opts.resolvedKycStatus &&
    Boolean(prev.kycAutoVerified ?? prev.kyc_auto_verified) === nextKycAutoVerified &&
    prev.kycVerifiedAt === nextKycVerifiedAt &&
    prev.kycRejectionReason === nextKycRejectionReason &&
    prev.selfBalance === nextSelf &&
    prev.demoBalance === nextDemo &&
    prev.fundedBalance === nextFunded &&
    prev.bonusBalance === nextBonus &&
    prev.totalTurnoverRequired === nextTurnoverReq &&
    prev.currentTurnover === nextTurnoverCur &&
    prev.hasUsedBft100 === nextHasUsedBft100 &&
    Boolean(prev.onboardingCompleted ?? prev.onboarding_completed) === nextOnboardingCompleted &&
    prev.affiliateBalance === nextAffiliate &&
    prev.totalReferralEarnings === nextTotalRef;

  if (isUnchanged) return prev;

  return {
    ...prev,
    id: serverUser.id || prev.id,
    email: serverUser.email || prev.email,
    fullName: nextFullName,
    phone: nextPhone,
    country: nextCountry,
    timezone: nextTimezone,
    address: nextAddress,
    dateOfBirth: nextDob,
    avatarUrl: nextAvatar,
    profileLocked: nextLocked,
    twoFactorEnabled: nextTwoFactorEnabled,
    is2faEnabled: nextTwoFactorEnabled,
    two_fa_enabled: nextTwoFactorEnabled,
    twoFaVerifiedAt: nextTwoFactorVerifiedAt,
    two_fa_verified_at: nextTwoFactorVerifiedAt,
    kycStatus: opts.resolvedKycStatus,
    kycAutoVerified: nextKycAutoVerified,
    kyc_auto_verified: nextKycAutoVerified,
    kycVerifiedAt: nextKycVerifiedAt,
    kycRejectionReason: nextKycRejectionReason,
    selfBalance: nextSelf,
    self_capital_balance: nextSelf,
    demoBalance: nextDemo,
    fundedBalance: nextFunded,
    bonusBalance: nextBonus,
    bonus_balance: nextBonus,
    totalTurnoverRequired: nextTurnoverReq,
    total_turnover_required: nextTurnoverReq,
    currentTurnover: nextTurnoverCur,
    current_turnover: nextTurnoverCur,
    hasUsedBft100: nextHasUsedBft100,
    has_used_bft100: nextHasUsedBft100,
    onboardingCompleted: nextOnboardingCompleted,
    onboarding_completed: nextOnboardingCompleted,
    ...(nextAffiliate !== undefined ? { affiliateBalance: nextAffiliate } : {}),
    ...(nextTotalRef !== undefined ? { totalReferralEarnings: nextTotalRef } : {}),
    ...(nextUpdatedAt ? { updatedAt: nextUpdatedAt } : {}),
  } as T;
}

/**
 * Validates that an account lookup identifier is a well-formed account ID
 * (UUID, alphanumeric/hyphen ID, or known account key like `personal_live`)
 * and rejects malformed or email-concatenated strings (e.g. `BFT-141_rader@gmail.com`).
 */
export function isValidAccountLookupId(rawId?: string | null): boolean {
  const clean = String(rawId ?? "").trim();
  if (!clean || clean.length < 2 || clean.length > 80) return false;
  if (/[\s@./\\?#&=%,<>'"]/.test(clean)) return false;
  if (/^BFT-.*_/i.test(clean)) return false;
  return /^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$/.test(clean);
}

