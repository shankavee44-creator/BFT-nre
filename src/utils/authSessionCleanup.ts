import type { UserProfile } from '../types/index.ts';

export const AUTH_STORAGE_KEYS_TO_CLEAR: readonly string[] = [
  'bft_jwt_session',
  'bft_neon_token',
  'bft_profile_v1',
  'bft_profiles_by_email_v1',
  'bft_accounts_v1',
  'bft_active_account_v1',
  'bft_trades_v1',
  'bft_trades',
  'bft_withdrawals_v1',
  'bft_admin_key',
];

export const AUTH_STORAGE_PREFIXES_TO_CLEAR: readonly string[] = [
  'bft_kyc_verified_lock_',
  'bft_custom_avatar_backup_',
  'sb-',
];

export interface MinimalStorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  removeItem(key: string): void;
}

/**
 * Pure helper: determines whether a browser storage key belongs to auth, user session,
 * cached profile/account records, or KYC local locks and must be cleared on logout.
 */
export function shouldClearStorageKeyOnLogout(key: string | null | undefined): boolean {
  if (!key || typeof key !== 'string') return false;
  if (AUTH_STORAGE_KEYS_TO_CLEAR.includes(key)) return true;
  return AUTH_STORAGE_PREFIXES_TO_CLEAR.some((prefix) => key.startsWith(prefix));
}

function sweepStorage(storage: MinimalStorageLike | null | undefined, cleared: string[]): void {
  if (!storage) return;
  try {
    const keysToRemove = new Set<string>(AUTH_STORAGE_KEYS_TO_CLEAR);
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && shouldClearStorageKeyOnLogout(k)) {
        keysToRemove.add(k);
      }
    }
    for (const k of keysToRemove) {
      try {
        if (storage.getItem(k) !== null) {
          cleared.push(k);
        }
        storage.removeItem(k);
      } catch {
        // ignore individual key failures
      }
    }
  } catch {
    // ignore storage access errors
  }
}

/**
 * Clears all client-side authentication tokens, cached profiles, trading accounts,
 * withdrawals, and KYC verification locks from both localStorage and sessionStorage.
 */
export function clearClientAuthStorage(
  local?: MinimalStorageLike | null,
  session?: MinimalStorageLike | null
): string[] {
  const targetLocal =
    local !== undefined
      ? local
      : typeof localStorage !== 'undefined'
      ? localStorage
      : null;
  const targetSession =
    session !== undefined
      ? session
      : typeof sessionStorage !== 'undefined'
      ? sessionStorage
      : null;

  const cleared: string[] = [];
  sweepStorage(targetLocal, cleared);
  sweepStorage(targetSession, cleared);
  return cleared;
}

/**
 * Checks whether a client-side session token is currently stored.
 */
export function hasStoredAuthToken(
  local?: MinimalStorageLike | null,
  session?: MinimalStorageLike | null
): boolean {
  const targetLocal =
    local !== undefined
      ? local
      : typeof localStorage !== 'undefined'
      ? localStorage
      : null;
  const targetSession =
    session !== undefined
      ? session
      : typeof sessionStorage !== 'undefined'
      ? sessionStorage
      : null;

  try {
    return Boolean(
      targetLocal?.getItem('bft_jwt_session') ||
        targetSession?.getItem('bft_jwt_session') ||
        targetLocal?.getItem('bft_neon_token') ||
        targetSession?.getItem('bft_neon_token')
    );
  } catch {
    return false;
  }
}

/**
 * Expires any non-HttpOnly client-accessible session cookies on the current document.
 */
export function clearDocumentSessionCookies(): void {
  if (typeof document === 'undefined') return;
  try {
    const expired = 'Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/';
    document.cookie = `bft_session=; ${expired}; SameSite=Lax`;
    document.cookie = `bft_session=; ${expired}; SameSite=None; Secure`;
  } catch {
    // ignore cookie write errors in restricted contexts
  }
}

/**
 * Returns a clean, unauthenticated UserProfile object with zero stale user identity
 * and deterministic 'unverified' KYC status.
 */
export function createLoggedOutProfile(): UserProfile {
  return {
    id: '',
    email: '',
    fullName: '',
    avatarUrl: '',
    telegramHandle: '',
    country: 'United States',
    kycStatus: 'unverified',
    kycDocumentType: 'ID Card',
    profileLocked: false,
    twoFactorEnabled: false,
    activeAccountId: '',
    selfBalance: undefined,
    demoBalance: undefined,
    fundedBalance: undefined,
    isLoggedIn: false,
  };
}
