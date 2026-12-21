import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveProfileSecuritySummary } from './kycVerification';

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
