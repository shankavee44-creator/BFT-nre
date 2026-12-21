import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearKycVerifiedLocks,
  markKycVerifiedLock,
  resolveDeterministicKycStatus,
  resolveProfileSecuritySummary,
  resolveProfileVerificationBadge,
  resolveStableKycStatus,
} from './kycVerification';

test('resolveProfileSecuritySummary returns Tier 1 In Progress and Low 2FA Disabled for new unverified user', () => {
  const res = resolveProfileSecuritySummary({
    kycStatus: 'unverified',
    isProfileLocked: false,
    twoFactorEnabled: false,
  });
  assert.equal(res.headerTierLabel, 'Tier 1 (In Progress)');
  assert.equal(res.verificationLabel, 'Tier 1: Personal Info');
  assert.equal(res.verificationTone, 'amber');
  assert.equal(res.securityLevelLabel, 'Low · 2FA Disabled');
  assert.equal(res.securityTone, 'rose');
});

test('resolveProfileSecuritySummary reflects Step 1 locked and 2FA active', () => {
  const res = resolveProfileSecuritySummary({
    kycStatus: 'unverified',
    isProfileLocked: true,
    twoFactorEnabled: true,
  });
  assert.equal(res.headerTierLabel, 'Tier 1 (Completed)');
  assert.equal(res.verificationLabel, 'Tier 2: ID Pending');
  assert.equal(res.verificationTone, 'amber');
  assert.equal(res.securityLevelLabel, 'High · 2FA Active');
  assert.equal(res.securityTone, 'emerald');
});

test('resolveProfileSecuritySummary reflects pending and verified KYC statuses', () => {
  const pending = resolveProfileSecuritySummary({
    kycStatus: 'pending',
    isProfileLocked: true,
    twoFactorEnabled: false,
  });
  assert.equal(pending.headerTierLabel, 'Tier 2 (Under Review)');
  assert.equal(pending.verificationLabel, 'Tier 2: Under Review');
  assert.equal(pending.verificationTone, 'amber');

  const verified = resolveProfileSecuritySummary({
    kycStatus: 'verified',
    isProfileLocked: true,
    twoFactorEnabled: true,
  });
  assert.equal(verified.headerTierLabel, 'Tier 2 (Verified)');
  assert.equal(verified.verificationLabel, 'Tier 2: Verified');
  assert.equal(verified.verificationTone, 'emerald');
  assert.equal(verified.securityLevelLabel, 'High · 2FA Active');
  assert.equal(verified.securityTone, 'emerald');
});

test('resolveDeterministicKycStatus strictly trusts authoritative server status over stale local verified locks', () => {
  clearKycVerifiedLocks();
  markKycVerifiedLock({ userId: 'usr_1', email: 'fresh@test.com' });

  // Server explicitly reports unverified -> must stay unverified (never flicker to verified)
  const unverified = resolveDeterministicKycStatus({
    serverProfileStatus: 'unverified',
    serverSubmissionStatus: null,
    fallbackLocalStatus: 'verified',
    userId: 'usr_1',
    email: 'fresh@test.com',
  });
  assert.equal(unverified, 'unverified');

  // Server reports pending -> pending
  const pending = resolveDeterministicKycStatus({
    serverProfileStatus: 'pending',
    serverSubmissionStatus: 'pending',
    fallbackLocalStatus: 'unverified',
    userId: 'usr_1',
    email: 'fresh@test.com',
  });
  assert.equal(pending, 'pending');

  // Server reports verified/approved -> verified
  const verified = resolveDeterministicKycStatus({
    serverProfileStatus: 'approved',
    serverSubmissionStatus: null,
    fallbackLocalStatus: 'unverified',
    userId: 'usr_1',
    email: 'fresh@test.com',
  });
  assert.equal(verified, 'verified');
});

test('resolveStableKycStatus never promotes explicit unverified to verified via stale lock', () => {
  clearKycVerifiedLocks();
  markKycVerifiedLock({ userId: 'usr_stale', email: 'stale@test.com' });

  assert.equal(
    resolveStableKycStatus(['unverified'], { userId: 'usr_stale', email: 'stale@test.com' }),
    'unverified'
  );
  assert.equal(
    resolveStableKycStatus([undefined, null], { userId: 'usr_stale', email: 'stale@test.com' }),
    'unverified'
  );
  assert.equal(
    resolveStableKycStatus(['pending'], { userId: 'usr_stale', email: 'stale@test.com' }),
    'pending'
  );
  assert.equal(
    resolveStableKycStatus(['verified'], { userId: 'usr_stale', email: 'stale@test.com' }),
    'verified'
  );
});

test('resolveProfileVerificationBadge shows loading state while loading and ONLY Verified when truly verified', () => {
  const loading = resolveProfileVerificationBadge({ kycStatus: 'unverified', isLoading: true });
  assert.equal(loading.state, 'loading');
  assert.equal(loading.tone, 'muted');

  const unverified = resolveProfileVerificationBadge({ kycStatus: 'unverified', isLoading: false });
  assert.equal(unverified.state, 'unverified');
  assert.equal(unverified.label, 'Unverified');
  assert.equal(unverified.tone, 'muted');

  const missing = resolveProfileVerificationBadge({ kycStatus: undefined, isLoading: false });
  assert.equal(missing.state, 'unverified');
  assert.equal(missing.label, 'Unverified');

  const pending = resolveProfileVerificationBadge({ kycStatus: 'pending', isLoading: false });
  assert.equal(pending.state, 'pending');
  assert.equal(pending.label, 'Pending Verification');
  assert.equal(pending.tone, 'amber');

  const rejected = resolveProfileVerificationBadge({ kycStatus: 'rejected', isLoading: false });
  assert.equal(rejected.state, 'rejected');
  assert.equal(rejected.label, 'Verification Rejected');
  assert.equal(rejected.tone, 'rose');

  const verified = resolveProfileVerificationBadge({ kycStatus: 'verified', isLoading: false });
  assert.equal(verified.state, 'verified');
  assert.equal(verified.label, 'Account Verified');
  assert.equal(verified.tone, 'emerald');
});
