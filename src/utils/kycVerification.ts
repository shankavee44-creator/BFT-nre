import type { KYCDocumentType, TradingAccount, UserProfile } from '../types/index.ts';

export const KYC_VERIFICATION_DURATION_SECONDS = 120; // 2-minute automated verification timer
export const KYC_VERIFICATION_DURATION_MS = KYC_VERIFICATION_DURATION_SECONDS * 1000;

export const KYC_WITHDRAWAL_LOCK_MESSAGE =
  'Please complete your KYC verification to unlock withdrawals.';

const KYC_VERIFIED_LOCK_PREFIX = 'bft_kyc_verified_lock_';
const memoryKycVerifiedLocks = new Set<string>();

export type CanonicalKycStatus = 'unverified' | 'pending' | 'verified' | 'rejected';

export interface ProfileVerificationBadgeState {
  state: 'loading' | CanonicalKycStatus;
  label: string;
  shortLabel: string;
  tone: 'muted' | 'emerald' | 'amber' | 'rose';
}

/**
 * Normalizes any raw KYC status string into a canonical status or null if empty/unknown.
 */
export function normalizeKycStatus(status: string | undefined | null): CanonicalKycStatus | null {
  const clean = String(status || '').trim().toLowerCase();
  if (!clean) return null;
  if (clean === 'verified' || clean === 'approved') return 'verified';
  if (clean === 'pending' || clean === 'pending verification' || clean === 'pending_verification') {
    return 'pending';
  }
  if (clean === 'rejected' || clean === 'declined') return 'rejected';
  if (clean === 'unverified' || clean === 'none' || clean === 'not_verified') return 'unverified';
  return null;
}

/**
 * Clears all in-memory and localStorage KYC verified locks (used on logout and session reset).
 */
export function clearKycVerifiedLocks(): void {
  memoryKycVerifiedLocks.clear();
  try {
    if (typeof localStorage === 'undefined') return;
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(KYC_VERIFIED_LOCK_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore storage errors
  }
}

/**
 * Records that an account has been confirmed 'verified' in persisted backend storage.
 */
export function markKycVerifiedLock(
  userIdOrParams?: string | null | { userId?: string | null; email?: string | null },
  emailArg?: string | null
): void {
  const userId =
    typeof userIdOrParams === 'object' && userIdOrParams !== null
      ? userIdOrParams.userId
      : userIdOrParams;
  const email =
    typeof userIdOrParams === 'object' && userIdOrParams !== null
      ? userIdOrParams.email
      : emailArg;

  const cleanId = (userId || '').trim().toLowerCase();
  const cleanEmail = (email || '').trim().toLowerCase();

  if (cleanId) memoryKycVerifiedLocks.add(cleanId);
  if (cleanEmail) memoryKycVerifiedLocks.add(cleanEmail);

  try {
    if (typeof localStorage === 'undefined') return;
    if (cleanId) {
      localStorage.setItem(`${KYC_VERIFIED_LOCK_PREFIX}${cleanId}`, 'verified');
    }
    if (cleanEmail) {
      localStorage.setItem(`${KYC_VERIFIED_LOCK_PREFIX}${cleanEmail}`, 'verified');
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Removes any stale local 'verified' lock for a specific user when the authoritative
 * database record reports a non-verified status.
 */
export function clearKycVerifiedLockForUser(
  userId?: string | null,
  email?: string | null
): void {
  const cleanId = (userId || '').trim().toLowerCase();
  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanId) memoryKycVerifiedLocks.delete(cleanId);
  if (cleanEmail) memoryKycVerifiedLocks.delete(cleanEmail);
  try {
    if (typeof localStorage === 'undefined') return;
    if (cleanId) localStorage.removeItem(`${KYC_VERIFIED_LOCK_PREFIX}${cleanId}`);
    if (cleanEmail) localStorage.removeItem(`${KYC_VERIFIED_LOCK_PREFIX}${cleanEmail}`);
  } catch {
    // ignore
  }
}

/**
 * Checks whether the provided status explicitly reflects a verified KYC state.
 * Only checks local lock when no authoritative non-verified status is provided.
 */
export function isKycVerifiedLocked(
  userId?: string | null,
  email?: string | null,
  currentStatus?: string | null
): boolean {
  const normalizedCurrent = normalizeKycStatus(currentStatus);
  if (normalizedCurrent === 'verified') {
    return true;
  }
  if (normalizedCurrent !== null) {
    // Explicit non-verified status ('unverified' | 'pending' | 'rejected') is authoritative
    return false;
  }
  const cleanId = (userId || '').trim().toLowerCase();
  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanId && memoryKycVerifiedLocks.has(cleanId)) return true;
  if (cleanEmail && memoryKycVerifiedLocks.has(cleanEmail)) return true;
  return false;
}

/**
 * Deterministically resolves KYC verification status from authoritative persisted
 * database fields without optimistic overrides or stale local lock flipping.
 */
export function resolveDeterministicKycStatus(params: {
  serverProfileStatus?: string | null;
  serverSubmissionStatus?: string | null;
  fallbackLocalStatus?: string | null;
  userId?: string | null;
  email?: string | null;
}): CanonicalKycStatus {
  const fromProfile = normalizeKycStatus(params.serverProfileStatus);
  const fromSubmission = normalizeKycStatus(params.serverSubmissionStatus);

  if (fromProfile !== null || fromSubmission !== null) {
    let resolved: CanonicalKycStatus = 'unverified';
    if (fromProfile === 'verified' || fromSubmission === 'verified') {
      resolved = 'verified';
    } else if (fromProfile === 'pending' || fromSubmission === 'pending') {
      resolved = 'pending';
    } else if (fromProfile === 'rejected' || fromSubmission === 'rejected') {
      resolved = 'rejected';
    } else {
      resolved = 'unverified';
    }

    if (resolved === 'verified') {
      markKycVerifiedLock(params.userId, params.email);
    } else {
      clearKycVerifiedLockForUser(params.userId, params.email);
    }
    return resolved;
  }

  return normalizeKycStatus(params.fallbackLocalStatus) ?? 'unverified';
}

/**
 * Resolves a deterministic KYC status from ordered status candidates (authoritative sources first).
 * Never promotes an explicit 'unverified' status to 'verified' via stale storage locks.
 */
export function resolveStableKycStatus(
  statuses: Array<string | undefined | null>,
  options?: { userId?: string | null; email?: string | null }
): CanonicalKycStatus {
  const normalized = statuses
    .map((s) => normalizeKycStatus(s))
    .filter((s): s is CanonicalKycStatus => s !== null);

  if (normalized.length === 0) {
    return 'unverified';
  }

  if (normalized.includes('verified')) {
    markKycVerifiedLock(options?.userId, options?.email);
    return 'verified';
  }

  if (normalized.includes('pending')) {
    clearKycVerifiedLockForUser(options?.userId, options?.email);
    return 'pending';
  }

  if (normalized.includes('rejected')) {
    clearKycVerifiedLockForUser(options?.userId, options?.email);
    return 'rejected';
  }

  clearKycVerifiedLockForUser(options?.userId, options?.email);
  return 'unverified';
}

/**
 * Pure UI helper: computes the exact steady verification badge state & label for Profile & Header views.
 * Shows a loading skeleton state while profile data is loading, and ONLY shows 'Account Verified' / 'Verified'
 * when persisted status is genuinely 'verified' or 'approved'.
 */
export function resolveProfileVerificationBadge(params: {
  kycStatus?: string | null;
  isLoading?: boolean;
}): ProfileVerificationBadgeState {
  if (params.isLoading) {
    return {
      state: 'loading',
      label: 'Checking status...',
      shortLabel: 'Checking...',
      tone: 'muted',
    };
  }
  const normalized = normalizeKycStatus(params.kycStatus) ?? 'unverified';
  if (normalized === 'verified') {
    return {
      state: 'verified',
      label: 'Account Verified',
      shortLabel: 'Verified',
      tone: 'emerald',
    };
  }
  if (normalized === 'pending') {
    return {
      state: 'pending',
      label: 'Pending Verification',
      shortLabel: 'Pending Verification',
      tone: 'amber',
    };
  }
  if (normalized === 'rejected') {
    return {
      state: 'rejected',
      label: 'Verification Rejected',
      shortLabel: 'Rejected',
      tone: 'rose',
    };
  }
  return {
    state: 'unverified',
    label: 'Unverified',
    shortLabel: 'Unverified',
    tone: 'muted',
  };
}

export function normalizeIdentityString(val: string | undefined | null): string {
  return (val || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Formats internal KYC status values into clean user-facing badge labels.
 * Specifically maps 'pending' to 'Pending Verification'.
 */
export function formatKycStatusBadgeText(status: string | undefined | null): string {
  const clean = (status || '').trim().toLowerCase();
  if (clean === 'pending' || clean === 'pending verification' || clean === 'pending_verification') {
    return 'Pending Verification';
  }
  if (clean === 'verified' || clean === 'approved') {
    return 'Verified';
  }
  if (clean === 'rejected') {
    return 'Rejected';
  }
  return 'Unverified';
}

/**
 * Determines whether a given KYC document type requires both Front Side and Back Side uploads.
 * Passports only require the single bio-data page (Back Side optional), whereas ID Cards
 * and Driving Licenses strictly require both Front Side and Back Side uploads.
 */
export function requiresDualSidedUpload(docType: KYCDocumentType | string | undefined): boolean {
  return docType !== 'Passport';
}

/**
 * Checks whether a user is permitted to submit a withdrawal request based on strict KYC compliance.
 */
export function canUserWithdraw(profile: UserProfile | null | undefined): {
  allowed: boolean;
  message: string;
} {
  const status = normalizeKycStatus(profile?.kycStatus);
  if (!profile || status !== 'verified') {
    return {
      allowed: false,
      message: KYC_WITHDRAWAL_LOCK_MESSAGE,
    };
  }
  return {
    allowed: true,
    message: 'KYC Verified. Withdrawals unlocked.',
  };
}

/**
 * Validates and permanently locks a user's personal identity fields (Full Name, Address, Date of Birth, Country).
 * Once locked, Full Name, Address, Date of Birth, and Country are immutable in the KYC identity record.
 */
export function validateAndLockProfileDetails(
  currentProfile: UserProfile,
  input: {
    fullName: string;
    address: string;
    dateOfBirth: string;
    country?: string;
    phone?: string;
    telegramHandle?: string;
  },
  nowIso: string = new Date().toISOString()
): {
  success: boolean;
  error?: string;
  updatedProfile: UserProfile;
} {
  if (currentProfile.profileLocked) {
    const attemptedNameChange =
      normalizeIdentityString(input.fullName) !== normalizeIdentityString(currentProfile.fullName);
    const attemptedAddressChange =
      normalizeIdentityString(input.address) !== normalizeIdentityString(currentProfile.address);
    const attemptedDobChange =
      (input.dateOfBirth || '').trim() !== (currentProfile.dateOfBirth || '').trim();
    const attemptedCountryChange =
      Boolean(input.country && currentProfile.country) &&
      normalizeIdentityString(input.country) !== normalizeIdentityString(currentProfile.country);

    if (
      attemptedNameChange ||
      attemptedAddressChange ||
      attemptedDobChange ||
      attemptedCountryChange
    ) {
      return {
        success: false,
        error:
          'Personal details (Full Name, Address, Date of Birth, and Country) are permanently locked and cannot be edited after submission.',
        updatedProfile: currentProfile,
      };
    }

    return {
      success: true,
      updatedProfile: {
        ...currentProfile,
        phone: input.phone !== undefined ? input.phone.trim() : currentProfile.phone,
        telegramHandle: input.telegramHandle?.trim() ?? currentProfile.telegramHandle,
      },
    };
  }

  const cleanName = (input.fullName || '').trim().replace(/\s+/g, ' ');
  const cleanAddress = (input.address || '').trim();
  const cleanDob = (input.dateOfBirth || '').trim();
  const cleanCountry = (input.country || currentProfile.country || 'United States').trim();

  if (cleanName.length < 3) {
    return {
      success: false,
      error: 'Please enter your official Full Name (minimum 3 characters).',
      updatedProfile: currentProfile,
    };
  }

  if (cleanAddress.length < 6) {
    return {
      success: false,
      error: 'Please enter your complete residential Address.',
      updatedProfile: currentProfile,
    };
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDob)) {
    return {
      success: false,
      error: 'Please select a valid Date of Birth (YYYY-MM-DD).',
      updatedProfile: currentProfile,
    };
  }

  if (cleanCountry.length < 2) {
    return {
      success: false,
      error: 'Please select your Country of Residence.',
      updatedProfile: currentProfile,
    };
  }

  const updatedProfile: UserProfile = {
    ...currentProfile,
    fullName: cleanName,
    address: cleanAddress,
    dateOfBirth: cleanDob,
    country: cleanCountry,
    phone: input.phone !== undefined ? input.phone.trim() : currentProfile.phone,
    telegramHandle: input.telegramHandle?.trim() ?? currentProfile.telegramHandle,
    profileLocked: true,
    profileLockedAt: nowIso,
  };

  return {
    success: true,
    updatedProfile,
  };
}

/**
 * Evaluates uploaded KYC documents against the user's locked personal details.
 * Enforces Front Side + Back Side uploads for ID Card and Driving License (single-page for Passport),
 * and transitions the user's KYC status to 'pending' ("Pending Verification").
 */
export function evaluateKycDocumentUpload(
  profile: UserProfile,
  doc: {
    docType: KYCDocumentType;
    documentNumber: string;
    frontFileName: string;
    backFileName?: string;
    selfieFileName?: string;
    frontDocumentUrl?: string;
    backDocumentUrl?: string;
    selfieUrl?: string;
    extractedFullName?: string;
    extractedDob?: string;
  },
  nowMs: number = Date.now()
): {
  matched: boolean;
  error?: string;
  updatedProfile: UserProfile;
} {
  if (!profile.profileLocked || !profile.fullName || !profile.address || !profile.dateOfBirth) {
    return {
      matched: false,
      error:
        'Please complete and save your Personal Profile Details (Full Name, Address, Date of Birth, Country) before uploading your KYC document.',
      updatedProfile: profile,
    };
  }

  if (!doc.frontFileName || !doc.frontFileName.trim()) {
    return {
      matched: false,
      error: `Please upload a valid Front Side scan or photo of your ${doc.docType}.`,
      updatedProfile: profile,
    };
  }

  if (requiresDualSidedUpload(doc.docType) && (!doc.backFileName || !doc.backFileName.trim())) {
    return {
      matched: false,
      error: `Please upload a valid Back Side scan or photo of your ${doc.docType}. Both Front Side and Back Side are required.`,
      updatedProfile: profile,
    };
  }

  if (!doc.selfieFileName && !doc.selfieUrl) {
    return {
      matched: false,
      error: `Please upload a clear Live Selfie Photo to verify your photo ID against your face.`,
      updatedProfile: profile,
    };
  }

  const cleanDocNumber = (doc.documentNumber || '').trim() || `DOC-${nowMs.toString(36).toUpperCase()}`;
  if (cleanDocNumber.length < 4) {
    return {
      matched: false,
      error: `Please enter a valid ${doc.docType} serial or document number.`,
      updatedProfile: profile,
    };
  }

  const effectiveExtractedName =
    doc.extractedFullName !== undefined ? doc.extractedFullName : profile.fullName;
  const effectiveExtractedDob =
    doc.extractedDob !== undefined ? doc.extractedDob : profile.dateOfBirth;

  const nameMatches =
    normalizeIdentityString(effectiveExtractedName) === normalizeIdentityString(profile.fullName);
  const dobMatches =
    (effectiveExtractedDob || '').trim() === (profile.dateOfBirth || '').trim();

  if (!nameMatches || !dobMatches) {
    const mismatchReason = !nameMatches
      ? `Document name ("${effectiveExtractedName.trim()}") does not match locked profile Full Name ("${profile.fullName}").`
      : `Document Date of Birth ("${effectiveExtractedDob.trim()}") does not match locked profile Date of Birth ("${profile.dateOfBirth}").`;

    return {
      matched: false,
      error: `KYC Verification Failed: ${mismatchReason}`,
      updatedProfile: {
        ...profile,
        kycStatus: 'unverified',
        kycRejectionReason: mismatchReason,
      },
    };
  }

  return {
    matched: true,
    updatedProfile: {
      ...profile,
      kycStatus: 'pending',
      kycDocumentType: doc.docType,
      kycDocumentNumber: cleanDocNumber,
      kycDocumentFileName: doc.frontFileName.trim(),
      kycBackDocumentFileName: doc.backFileName?.trim() || undefined,
      kycSelfieFileName: doc.selfieFileName?.trim() || undefined,
      kycFrontDocumentUrl: doc.frontDocumentUrl?.trim() || profile.kycFrontDocumentUrl,
      kycBackDocumentUrl: doc.backDocumentUrl?.trim() || profile.kycBackDocumentUrl,
      kycSelfieUrl: doc.selfieUrl?.trim() || profile.kycSelfieUrl,
      kycExtractedName: effectiveExtractedName.trim(),
      kycExtractedDob: effectiveExtractedDob.trim(),
      kycSubmittedAt: new Date(nowMs).toISOString().split('T')[0],
      kycVerificationEndsAt: nowMs + KYC_VERIFICATION_DURATION_MS,
      kycRejectionReason: undefined,
      profileLocked: true,
    },
  };
}

/**
 * Automated Verification Status Check
 */
export function checkKycTimerCompletion(
  profile: UserProfile,
  nowMs: number = Date.now()
): {
  completed: boolean;
  remainingSeconds: number;
  updatedProfile: UserProfile;
} {
  if (profile.kycStatus === 'verified' || profile.kycStatus === 'approved') {
    return {
      completed: true,
      remainingSeconds: 0,
      updatedProfile: {
        ...profile,
        kycStatus: 'verified',
      },
    };
  }

  if (profile.kycStatus !== 'pending') {
    return {
      completed: false,
      remainingSeconds: 0,
      updatedProfile: profile,
    };
  }

  if (!profile.kycVerificationEndsAt) {
    return {
      completed: false,
      remainingSeconds: KYC_VERIFICATION_DURATION_SECONDS,
      updatedProfile: profile,
    };
  }

  const remainingMs = profile.kycVerificationEndsAt - nowMs;
  if (remainingMs > 0) {
    return {
      completed: false,
      remainingSeconds: Math.ceil(remainingMs / 1000),
      updatedProfile: profile,
    };
  }

  return {
    completed: true,
    remainingSeconds: 0,
    updatedProfile: {
      ...profile,
      kycStatus: 'verified',
      kycVerificationEndsAt: undefined,
    },
  };
}

/**
 * Filters trading accounts so that a user only sees accounts they have explicitly purchased.
 */
export function filterAccountsForUser(
  allAccounts: TradingAccount[],
  profile: UserProfile | null | undefined
): TradingAccount[] {
  if (!profile || !profile.isLoggedIn) return [];
  return allAccounts.filter((acc) => {
    if (acc.ownerEmail && profile.email) {
      return acc.ownerEmail.toLowerCase() === profile.email.toLowerCase();
    }
    if (acc.ownerId && profile.id) {
      return acc.ownerId === profile.id;
    }
    return false;
  });
}

export interface ProfileSecuritySummary {
  headerTierLabel: string;
  verificationLabel: string;
  verificationTone: 'emerald' | 'amber';
  securityLevelLabel: string;
  securityTone: 'emerald' | 'rose';
}

/**
 * Pure helper: Derives consistent header tier, KYC verification tier label, and
 * security level status for the redesigned Profile & Security Summary view.
 */
export function resolveProfileSecuritySummary(params: {
  kycStatus?: string | null;
  isProfileLocked: boolean;
  twoFactorEnabled: boolean;
}): ProfileSecuritySummary {
  const status = String(params.kycStatus || 'unverified').trim().toLowerCase();
  const isVerified = status === 'verified' || status === 'approved';
  const isPending = status === 'pending';

  let headerTierLabel = 'Tier 1 (In Progress)';
  let verificationLabel = 'Tier 1: Personal Info';
  let verificationTone: 'emerald' | 'amber' = 'amber';

  if (isVerified) {
    headerTierLabel = 'Tier 2 (Verified)';
    verificationLabel = 'Tier 2: Verified';
    verificationTone = 'emerald';
  } else if (isPending) {
    headerTierLabel = 'Tier 2 (Under Review)';
    verificationLabel = 'Tier 2: Under Review';
    verificationTone = 'amber';
  } else if (params.isProfileLocked) {
    headerTierLabel = 'Tier 1 (Completed)';
    verificationLabel = 'Tier 2: ID Pending';
    verificationTone = 'amber';
  }

  return {
    headerTierLabel,
    verificationLabel,
    verificationTone,
    securityLevelLabel: params.twoFactorEnabled ? 'High · 2FA Active' : 'Low · 2FA Disabled',
    securityTone: params.twoFactorEnabled ? 'emerald' : 'rose',
  };
}

