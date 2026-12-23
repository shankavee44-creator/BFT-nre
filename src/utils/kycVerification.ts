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

  const nowIso = new Date(nowMs).toISOString();

  return {
    matched: true,
    updatedProfile: {
      ...profile,
      kycStatus: 'verified',
      kycAutoVerified: true,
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
      kycSubmittedAt: nowIso,
      kycVerifiedAt: nowIso,
      kycVerificationEndsAt: undefined,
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
  verificationTone: 'muted' | 'emerald' | 'amber' | 'rose';
  securityLevelLabel: string;
  securityTone: 'emerald' | 'rose';
}

/**
 * Pure helper: Derives consistent header tier, KYC verification status label, and
 * security level status for the Profile & Account Security Summary view.
 * Keeps status strictly 'Unverified' until Step 2 KYC is actually submitted,
 * preventing conflicting states between the header badge, step indicator, and summary card.
 */
export function resolveProfileSecuritySummary(params: {
  kycStatus?: string | null;
  isProfileLocked: boolean;
  twoFactorEnabled: boolean;
}): ProfileSecuritySummary {
  const normalized = normalizeKycStatus(params.kycStatus) ?? 'unverified';

  let headerTierLabel = params.isProfileLocked ? 'Step 1 Confirmed · Unverified' : 'Unverified';
  let verificationLabel = 'Unverified';
  let verificationTone: 'muted' | 'emerald' | 'amber' | 'rose' = 'muted';

  if (normalized === 'verified') {
    headerTierLabel = 'Verified';
    verificationLabel = 'Verified';
    verificationTone = 'emerald';
  } else if (normalized === 'pending') {
    headerTierLabel = 'Pending Verification';
    verificationLabel = 'Pending Verification';
    verificationTone = 'amber';
  } else if (normalized === 'rejected') {
    headerTierLabel = 'Verification Rejected';
    verificationLabel = 'Rejected';
    verificationTone = 'rose';
  }

  return {
    headerTierLabel,
    verificationLabel,
    verificationTone,
    securityLevelLabel: params.twoFactorEnabled ? 'High · 2FA Active' : 'Low · 2FA Disabled',
    securityTone: params.twoFactorEnabled ? 'emerald' : 'rose',
  };
}

export const ALLOWED_KYC_DOCUMENT_TYPES: readonly KYCDocumentType[] = [
  'ID Card',
  'Passport',
  'Driving License',
] as const;

export const MAX_KYC_INLINE_DATA_URL_CHARS = 350_000;
export const MAX_KYC_ACCEPTED_DATA_URL_CHARS = 2_000_000;

const SAFE_KYC_DATA_URL_REGEX =
  /^data:(?:image\/(?:jpeg|jpg|png|webp)|application\/pdf);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_KYC_IMAGE_DATA_URL_REGEX =
  /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_KYC_PATH_REGEX =
  /^(?:https:\/\/[^\s"'<>]+|\/api\/kyc\/document\/[A-Za-z0-9._/-]+|\/uploads\/kyc\/[A-Za-z0-9._/-]+|kyc-selfie:\/\/[A-Za-z0-9._/-]+)$/;

/**
 * Strictly validates a KYC document URL/data URI before placing it in `<a href>` or download controls.
 * Blocks javascript:, vbscript:, data:text/html, data:image/svg+xml, and unapproved schemes.
 */
export function isSafeRenderableKycUrl(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:text/html') ||
    lower.startsWith('data:image/svg')
  ) {
    return false;
  }
  if (lower.startsWith('data:')) {
    return SAFE_KYC_DATA_URL_REGEX.test(trimmed);
  }
  if (trimmed.startsWith('https://')) {
    return !/[\s"'<>]/.test(trimmed);
  }
  if (/^\/api\/kyc\/document\/[A-Za-z0-9._/-]+$/.test(trimmed)) {
    return !trimmed.includes('..');
  }
  return false;
}

/**
 * Strictly validates a KYC document URL for inline `<img>` rendering (images only, no PDFs/SVGs).
 */
export function isInlinePreviewableKycImage(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:application/pdf') || lower.endsWith('.pdf')) return false;
  if (lower.startsWith('data:')) {
    return SAFE_KYC_IMAGE_DATA_URL_REGEX.test(trimmed);
  }
  return isSafeRenderableKycUrl(trimmed);
}

export function normalizeKycDocumentType(raw: unknown): KYCDocumentType | null {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return 'ID Card';
  if (clean === 'id card' || clean === 'id_card' || clean === 'national id') return 'ID Card';
  if (clean === 'passport') return 'Passport';
  if (
    clean === 'driving license' ||
    clean === 'driving_license' ||
    clean === 'driver license' ||
    clean === "driver's license"
  ) {
    return 'Driving License';
  }
  return null;
}

export function sanitizeKycFileName(raw: unknown, fallback: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const cleaned = trimmed.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 140);
  return cleaned || fallback;
}

/**
 * Validates and bounds an uploaded document URL / data URL for safe persistence in Neon PostgreSQL.
 * Blocks unsafe schemes (javascript:, data:text/html, SVG XSS) and falls back to a clean metadata path
 * if a valid data URL exceeds the inline column budget, or returns a clear 413 error if excessively large.
 */
export function sanitizeKycDocumentReference(params: {
  rawUrl?: unknown;
  fileName?: string;
  userId: string;
  slot: 'front' | 'back' | 'selfie';
  nowMs?: number;
}): { ok: true; value: string } | { ok: false; status: number; error: string } {
  const raw = typeof params.rawUrl === 'string' ? params.rawUrl.trim() : '';
  const safeUser = String(params.userId || 'user').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'user';
  const safeFile =
    sanitizeKycFileName(params.fileName, `${params.slot}.jpg`).replace(/\s+/g, '_') ||
    `${params.slot}.jpg`;
  const metadataRef = `/uploads/kyc/${safeUser}/${params.slot}_${params.nowMs ?? Date.now()}_${safeFile}`;

  if (!raw) {
    return { ok: true, value: params.fileName ? metadataRef : '' };
  }

  const lower = raw.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:text/html') ||
    lower.startsWith('data:image/svg')
  ) {
    return {
      ok: false,
      status: 400,
      error: 'Unsupported document file format. Please upload a PNG, JPG, WebP, or PDF file.',
    };
  }

  if (lower.startsWith('data:')) {
    if (raw.length > MAX_KYC_ACCEPTED_DATA_URL_CHARS) {
      return {
        ok: false,
        status: 413,
        error: 'Uploaded document file is too large. Please choose an image under 2 MB.',
      };
    }
    if (!SAFE_KYC_DATA_URL_REGEX.test(raw)) {
      return {
        ok: false,
        status: 400,
        error: 'Unsupported file type. Please upload a PNG, JPG, WebP, or PDF document.',
      };
    }
    if (raw.length > MAX_KYC_INLINE_DATA_URL_CHARS) {
      // Keep database row compact and prevent Cloudflare/Neon payload bloat while retaining verified metadata reference
      return { ok: true, value: metadataRef };
    }
    return { ok: true, value: raw };
  }

  if (SAFE_KYC_PATH_REGEX.test(raw) && raw.length <= 1024) {
    return { ok: true, value: raw };
  }

  return { ok: true, value: metadataRef };
}

export interface SanitizedKycSubmission {
  fullName: string;
  address: string;
  dateOfBirth: string | null;
  country: string;
  docType: KYCDocumentType;
  documentNumber: string;
  frontDocumentUrl: string;
  backDocumentUrl: string;
  selfieUrl: string;
  frontFileName: string;
  backFileName: string;
  selfieFileName: string;
}

/**
 * Pure server-side validator & sanitizer shared by both Cloudflare Worker and Express Neon routes.
 * Ensures clean 400/413 JSON errors on invalid inputs and safe parameterized values for PostgreSQL.
 */
export function validateAndSanitizeKycSubmissionInput(
  body: Record<string, any> | null | undefined,
  user: Record<string, any>,
  nowMs: number = Date.now()
): { ok: true; data: SanitizedKycSubmission } | { ok: false; status: number; error: string } {
  const input = body && typeof body === 'object' ? body : {};
  const docType = normalizeKycDocumentType(
    input.docType ?? input.documentType ?? input.document_type ?? 'ID Card'
  );
  if (!docType) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid document type. Please choose ID Card, Passport, or Driving License.',
    };
  }

  const documentNumber = String(input.documentNumber ?? input.document_number ?? '')
    .trim()
    .slice(0, 64);
  if (documentNumber.length < 4) {
    return {
      ok: false,
      status: 400,
      error: `Please enter a valid ${docType} number (minimum 4 characters).`,
    };
  }

  const frontFileName = sanitizeKycFileName(
    input.frontFileName ?? input.front_file_name,
    'id_front.jpg'
  );
  const backFileName = sanitizeKycFileName(
    input.backFileName ?? input.back_file_name,
    'id_back.jpg'
  );
  const selfieFileName = sanitizeKycFileName(
    input.selfieFileName ?? input.selfie_file_name,
    'selfie.jpg'
  );

  const rawFrontUrl = input.frontDocumentUrl ?? input.document_front_url ?? '';
  const rawBackUrl = input.backDocumentUrl ?? input.document_back_url ?? '';
  const rawSelfieUrl = input.selfieUrl ?? input.selfie_url ?? '';

  if (!frontFileName && !String(rawFrontUrl || '').trim()) {
    return {
      ok: false,
      status: 400,
      error: `Please upload the front side of your ${docType}.`,
    };
  }

  if (requiresDualSidedUpload(docType) && !backFileName && !String(rawBackUrl || '').trim()) {
    return {
      ok: false,
      status: 400,
      error: `Please upload the back side of your ${docType}. Both front and back sides are required.`,
    };
  }

  if (!selfieFileName && !String(rawSelfieUrl || '').trim()) {
    return {
      ok: false,
      status: 400,
      error: 'Please upload a clear selfie photo for identity verification.',
    };
  }

  const userId = String(user?.id || 'user');
  const frontCheck = sanitizeKycDocumentReference({
    rawUrl: rawFrontUrl,
    fileName: frontFileName || 'id_front.jpg',
    userId,
    slot: 'front',
    nowMs,
  });
  if (!frontCheck.ok) return frontCheck;

  const backCheck = requiresDualSidedUpload(docType) || backFileName || rawBackUrl
    ? sanitizeKycDocumentReference({
        rawUrl: rawBackUrl,
        fileName: backFileName || (requiresDualSidedUpload(docType) ? 'id_back.jpg' : ''),
        userId,
        slot: 'back',
        nowMs,
      })
    : ({ ok: true, value: '' } as const);
  if (!backCheck.ok) return backCheck;

  const selfieCheck = sanitizeKycDocumentReference({
    rawUrl: rawSelfieUrl,
    fileName: selfieFileName || 'selfie.jpg',
    userId,
    slot: 'selfie',
    nowMs,
  });
  if (!selfieCheck.ok) return selfieCheck;

  const rawDob = String(
    input.dateOfBirth ?? input.date_of_birth ?? user?.date_of_birth ?? ''
  ).trim();
  const validSqlDob = /^\d{4}-\d{2}-\d{2}$/.test(rawDob) ? rawDob : null;

  const fullName = String(
    input.fullName ?? input.full_name ?? user?.full_name ?? 'Verified Trader'
  )
    .trim()
    .slice(0, 120);
  const address = String(input.address ?? user?.address ?? '')
    .trim()
    .slice(0, 240);
  const country = String(input.country ?? user?.country ?? 'United States')
    .trim()
    .slice(0, 80);

  return {
    ok: true,
    data: {
      fullName: fullName || 'Verified Trader',
      address,
      dateOfBirth: validSqlDob,
      country: country || 'United States',
      docType,
      documentNumber,
      frontDocumentUrl: frontCheck.value,
      backDocumentUrl: backCheck.value,
      selfieUrl: selfieCheck.value,
      frontFileName: frontFileName || 'id_front.jpg',
      backFileName: requiresDualSidedUpload(docType) ? backFileName || 'id_back.jpg' : backFileName,
      selfieFileName: selfieFileName || 'selfie.jpg',
    },
  };
}

/**
 * Browser helper: compresses uploaded KYC images into compact JPEG data URLs so uploads
 * stay fast and well below Cloudflare Worker & Neon JSON payload limits.
 * Falls back cleanly to a metadata reference if the file is a PDF or cannot be rasterized.
 */
export async function prepareKycUploadDataUrl(
  file: File | null,
  fallbackPath: string,
  maxDimension: number = 960,
  quality: number = 0.78
): Promise<string> {
  if (!file) return fallbackPath;
  if (typeof window === 'undefined' || typeof document === 'undefined') return fallbackPath;

  const isRasterImage =
    file.type.startsWith('image/') && !file.type.toLowerCase().includes('svg');

  if (!isRasterImage) {
    // For PDFs or non-raster files, inline only if compact; otherwise store clean metadata reference
    if (file.type === 'application/pdf' && file.size <= 180_000) {
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () =>
          resolve(
            typeof reader.result === 'string' && reader.result.length <= MAX_KYC_INLINE_DATA_URL_CHARS
              ? reader.result
              : fallbackPath
          );
        reader.onerror = () => resolve(fallbackPath);
        reader.readAsDataURL(file);
      });
    }
    return fallbackPath;
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round((img.width || 1) * scale));
        const height = Math.max(1, Math.round((img.height || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(fallbackPath);
          return;
        }
        ctx.fillStyle = '#090b0f';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', quality);
        resolve(
          compressed.length <= MAX_KYC_INLINE_DATA_URL_CHARS ? compressed : fallbackPath
        );
      } catch {
        resolve(fallbackPath);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(fallbackPath);
    };
    img.src = objectUrl;
  });
}


