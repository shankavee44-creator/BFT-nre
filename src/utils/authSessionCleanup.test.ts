import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearClientAuthStorage,
  createLoggedOutProfile,
  hasStoredAuthToken,
  shouldClearStorageKeyOnLogout,
  type MinimalStorageLike,
} from './authSessionCleanup';

function createMemoryStorage(initial: Record<string, string> = {}): MinimalStorageLike & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

test('shouldClearStorageKeyOnLogout matches auth, profile, account, and KYC lock keys only', () => {
  assert.equal(shouldClearStorageKeyOnLogout('bft_jwt_session'), true);
  assert.equal(shouldClearStorageKeyOnLogout('bft_neon_token'), true);
  assert.equal(shouldClearStorageKeyOnLogout('bft_profile_v1'), true);
  assert.equal(shouldClearStorageKeyOnLogout('bft_profiles_by_email_v1'), true);
  assert.equal(shouldClearStorageKeyOnLogout('bft_accounts_v1'), true);
  assert.equal(shouldClearStorageKeyOnLogout('bft_kyc_verified_lock_user@example.com'), true);
  assert.equal(shouldClearStorageKeyOnLogout('bft_custom_avatar_backup_usr1'), true);
  assert.equal(shouldClearStorageKeyOnLogout('sb-project-auth-token'), true);

  // Non-auth chart/UI preferences remain preserved
  assert.equal(shouldClearStorageKeyOnLogout('bft_selected_asset_symbol_v1'), false);
  assert.equal(shouldClearStorageKeyOnLogout('bft_favorites_v1'), false);
});

test('clearClientAuthStorage removes all auth/user keys from both local and session storage', () => {
  const local = createMemoryStorage({
    bft_jwt_session: 'jwt-123',
    bft_profile_v1: '{"isLoggedIn":true,"email":"a@b.com"}',
    bft_accounts_v1: '[{"id":"acc1"}]',
    bft_kyc_verified_lock_a: 'verified',
    bft_selected_asset_symbol_v1: 'EUR/USD',
  });
  const session = createMemoryStorage({
    bft_neon_token: 'neon-456',
    bft_admin_key: 'secret',
  });

  assert.equal(hasStoredAuthToken(local, session), true);

  const cleared = clearClientAuthStorage(local, session);
  assert.ok(cleared.includes('bft_jwt_session'));
  assert.ok(cleared.includes('bft_profile_v1'));
  assert.ok(cleared.includes('bft_kyc_verified_lock_a'));
  assert.ok(cleared.includes('bft_neon_token'));

  assert.equal(hasStoredAuthToken(local, session), false);
  assert.deepEqual(local.dump(), { bft_selected_asset_symbol_v1: 'EUR/USD' });
  assert.deepEqual(session.dump(), {});
});

test('createLoggedOutProfile returns unauthenticated, unverified clean state', () => {
  const p = createLoggedOutProfile();
  assert.equal(p.isLoggedIn, false);
  assert.equal(p.id, '');
  assert.equal(p.email, '');
  assert.equal(p.kycStatus, 'unverified');
  assert.equal(p.profileLocked, false);
});
