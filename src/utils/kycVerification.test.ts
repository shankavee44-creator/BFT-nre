import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearKycVerifiedLocks,
  isInlinePreviewableKycImage,
  isSafeRenderableKycUrl,
  markKycVerifiedLock,
  resolveDeterministicKycStatus,
  resolveProfileSecuritySummary,
  resolveProfileVerificationBadge,
  resolveStableKycStatus,
  sanitizeKycDocumentReference,
  validateAndSanitizeKycSubmissionInput,
  MAX_KYC_INLINE_DATA_URL_CHARS,
  MAX_KYC_ACCEPTED_DATA_URL_CHARS,
} from './kycVerification';

test('resolveProfileSecuritySummary stays strictly Unverified until Step 2 KYC is actually submitted', () => {
  const fresh = resolveProfileSecuritySummary({
    kycStatus: 'unverified',
    isProfileLocked: false,
    twoFactorEnabled: false,
  });
  assert.equal(fresh.headerTierLabel, 'Unverified');
  assert.equal(fresh.verificationLabel, 'Unverified');
  assert.equal(fresh.verificationTone, 'muted');
  assert.equal(fresh.securityLevelLabel, 'Low · 2FA Disabled');
  assert.equal(fresh.securityTone, 'rose');

  // Even after Step 1 Personal Details are confirmed, verification status remains Unverified (no conflicting "ID Pending")
  const step1Locked = resolveProfileSecuritySummary({
    kycStatus: 'unverified',
    isProfileLocked: true,
    twoFactorEnabled: true,
  });
  assert.equal(step1Locked.headerTierLabel, 'Step 1 Confirmed · Unverified');
  assert.equal(step1Locked.verificationLabel, 'Unverified');
  assert.equal(step1Locked.verificationTone, 'muted');
  assert.equal(step1Locked.securityLevelLabel, 'High · 2FA Active');
  assert.equal(step1Locked.securityTone, 'emerald');
});

test('resolveProfileSecuritySummary reflects pending, verified, and rejected KYC statuses consistently', () => {
  const pending = resolveProfileSecuritySummary({
    kycStatus: 'pending',
    isProfileLocked: true,
    twoFactorEnabled: false,
  });
  assert.equal(pending.headerTierLabel, 'Pending Verification');
  assert.equal(pending.verificationLabel, 'Pending Verification');
  assert.equal(pending.verificationTone, 'amber');

  const verified = resolveProfileSecuritySummary({
    kycStatus: 'verified',
    isProfileLocked: true,
    twoFactorEnabled: true,
  });
  assert.equal(verified.headerTierLabel, 'Verified');
  assert.equal(verified.verificationLabel, 'Verified');
  assert.equal(verified.verificationTone, 'emerald');
  assert.equal(verified.securityLevelLabel, 'High · 2FA Active');
  assert.equal(verified.securityTone, 'emerald');

  const rejected = resolveProfileSecuritySummary({
    kycStatus: 'rejected',
    isProfileLocked: true,
    twoFactorEnabled: false,
  });
  assert.equal(rejected.headerTierLabel, 'Verification Rejected');
  assert.equal(rejected.verificationLabel, 'Rejected');
  assert.equal(rejected.verificationTone, 'rose');
});

test('resolveDeterministicKycStatus strictly trusts authoritative server status over stale local verified locks', () => {
  clearKycVerifiedLocks();
  markKycVerifiedLock({ userId: 'usr_1', email: 'fresh@test.com' });

  const unverified = resolveDeterministicKycStatus({
    serverProfileStatus: 'unverified',
    serverSubmissionStatus: null,
    fallbackLocalStatus: 'verified',
    userId: 'usr_1',
    email: 'fresh@test.com',
  });
  assert.equal(unverified, 'unverified');

  const pending = resolveDeterministicKycStatus({
    serverProfileStatus: 'pending',
    serverSubmissionStatus: 'pending',
    fallbackLocalStatus: 'unverified',
    userId: 'usr_1',
    email: 'fresh@test.com',
  });
  assert.equal(pending, 'pending');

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

test('validateAndSanitizeKycSubmissionInput validates fields, blocks unsafe schemes, and bounds data URLs', () => {
  const baseUser = {
    id: 'usr_kyc_test_01',
    full_name: 'Alex Morgan',
    date_of_birth: '1994-06-15',
    country: 'United States',
    address: '100 Wall St, New York',
  };

  // Valid Passport submission (back side optional)
  const validPassport = validateAndSanitizeKycSubmissionInput(
    {
      docType: 'Passport',
      documentNumber: 'P98765432',
      frontFileName: 'passport.jpg',
      frontDocumentUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      selfieFileName: 'selfie.png',
      selfieUrl: 'data:image/png;base64,iVBORw0KGgo=',
      dateOfBirth: 'invalid-date-string',
    },
    baseUser,
    1700000000000
  );
  assert.equal(validPassport.ok, true);
  if (validPassport.ok) {
    assert.equal(validPassport.data.docType, 'Passport');
    assert.equal(validPassport.data.documentNumber, 'P98765432');
    assert.equal(validPassport.data.dateOfBirth, null); // invalid date sanitized safely to null
    assert.equal(validPassport.data.backDocumentUrl, '');
  }

  // Missing back side on ID Card returns clear 400 validation error
  const missingBack = validateAndSanitizeKycSubmissionInput(
    {
      docType: 'ID Card',
      documentNumber: 'ID123456',
      frontFileName: 'id_front.jpg',
      selfieFileName: 'selfie.jpg',
    },
    baseUser
  );
  assert.equal(missingBack.ok, false);
  if (!missingBack.ok) {
    assert.equal(missingBack.status, 400);
    assert.match(missingBack.error, /back side/i);
  }

  // Unsafe SVG/HTML data URL is rejected cleanly with 400
  const unsafeSvg = sanitizeKycDocumentReference({
    rawUrl: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Pjwvc2NyaXB0Pjwvc3ZnPg==',
    fileName: 'bad.svg',
    userId: 'usr_1',
    slot: 'front',
  });
  assert.equal(unsafeSvg.ok, false);
  if (!unsafeSvg.ok) {
    assert.equal(unsafeSvg.status, 400);
  }

  // Medium-large valid JPEG data URL degrades cleanly to compact metadata path
  const mediumDataUrl = `data:image/jpeg;base64,${'A'.repeat(MAX_KYC_INLINE_DATA_URL_CHARS + 100)}`;
  const compacted = sanitizeKycDocumentReference({
    rawUrl: mediumDataUrl,
    fileName: 'camera.jpg',
    userId: 'usr_1',
    slot: 'front',
    nowMs: 1700000000000,
  });
  assert.equal(compacted.ok, true);
  if (compacted.ok) {
    assert.equal(compacted.value, '/uploads/kyc/usr_1/front_1700000000000_camera.jpg');
  }

  // Excessively large payload returns clean 413
  const hugeDataUrl = `data:image/jpeg;base64,${'A'.repeat(MAX_KYC_ACCEPTED_DATA_URL_CHARS + 100)}`;
  const rejectedSize = sanitizeKycDocumentReference({
    rawUrl: hugeDataUrl,
    fileName: 'huge.jpg',
    userId: 'usr_1',
    slot: 'front',
  });
  assert.equal(rejectedSize.ok, false);
  if (!rejectedSize.ok) {
    assert.equal(rejectedSize.status, 413);
  }
});

test('isSafeRenderableKycUrl and isInlinePreviewableKycImage allow safe media and block XSS/traversal URIs', () => {
  assert.equal(isSafeRenderableKycUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg=='), true);
  assert.equal(isInlinePreviewableKycImage('data:image/jpeg;base64,/9j/4AAQSkZJRg=='), true);
  assert.equal(isSafeRenderableKycUrl('data:application/pdf;base64,JVBERi0x'), true);
  assert.equal(isInlinePreviewableKycImage('data:application/pdf;base64,JVBERi0x'), false);
  assert.equal(isSafeRenderableKycUrl('/api/kyc/document/kyc/usr_1/front_123.jpg'), true);
  assert.equal(isSafeRenderableKycUrl('/api/kyc/document/kyc/../secret.txt'), false);
  assert.equal(isSafeRenderableKycUrl('https://cdn.example.com/kyc/doc.png'), true);

  assert.equal(isSafeRenderableKycUrl('javascript:alert(1)'), false);
  assert.equal(isSafeRenderableKycUrl('vbscript:msgbox(1)'), false);
  assert.equal(isSafeRenderableKycUrl('data:text/html;base64,PHNjcmlwdD4='), false);
  assert.equal(isSafeRenderableKycUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isInlinePreviewableKycImage('data:image/svg+xml;base64,PHN2Zz4='), false);
});

test('Worker /api/kyc/submit auto-verifies atomically in Neon PostgreSQL, stores docs/metadata, supports R2 owner-only access, and enables admin audit overrides', async (t) => {
  const dotenv = await import('dotenv');
  dotenv.config();
  const liveUrl = process.env.DATABASE_URL;
  if (!liveUrl) {
    t.skip('No live DATABASE_URL configured in environment');
    return;
  }

  const { handleApiRequest } = await import('../worker');
  const { neon } = await import('@neondatabase/serverless');
  const testEmail = `kyc_worker_verify_${Date.now()}@example.com`;
  const otherEmail = `kyc_worker_other_${Date.now()}@example.com`;
  const prevEnvDbUrl = process.env.DATABASE_URL;
  const adminKey = process.env.ADMIN_MASTER_KEY || 'bft_admin_master_key_2026';
  let createdUserId: string | null = null;
  let otherUserId: string | null = null;

  // Lightweight in-memory R2 bucket stub to verify Worker R2 persistence + owner/admin access control
  const r2Store = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  const mockR2Bucket = {
    async put(key: string, value: ArrayBuffer | Uint8Array | string, options?: { httpMetadata?: { contentType?: string } }) {
      const bytes =
        value instanceof Uint8Array
          ? value
          : value instanceof ArrayBuffer
          ? new Uint8Array(value)
          : new TextEncoder().encode(value);
      r2Store.set(key, { bytes, contentType: options?.httpMetadata?.contentType });
    },
    async get(key: string) {
      const item = r2Store.get(key);
      if (!item) return null;
      return {
        httpMetadata: { contentType: item.contentType },
        async arrayBuffer(): Promise<ArrayBuffer> {
          const copy = new Uint8Array(item.bytes.byteLength);
          copy.set(item.bytes);
          return copy.buffer;
        },
      };
    },
  };

  // Simulate Cloudflare Worker where ONLY runtime env.DATABASE_URL is set
  delete process.env.DATABASE_URL;
  const workerEnv = { DATABASE_URL: liveUrl, KYC_BUCKET: mockR2Bucket };
  try {
    // 1. Register primary user & secondary user
    const regRes = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: testEmail,
          password: 'KycTestPassword123!',
          fullName: 'Jordan Vance',
        }),
      }),
      workerEnv
    );
    const regBody = (await regRes.json()) as Record<string, any>;
    assert.equal(regRes.status, 201);
    assert.equal(regBody.ok, true);
    assert.equal(regBody.user.kycStatus, 'unverified');
    createdUserId = regBody.user.id;
    const token = regBody.token;

    const otherRegRes = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: otherEmail,
          password: 'KycTestPassword123!',
          fullName: 'Other User',
        }),
      }),
      workerEnv
    );
    const otherRegBody = (await otherRegRes.json()) as Record<string, any>;
    otherUserId = otherRegBody.user?.id || null;
    const otherToken = otherRegBody.token;

    // 2. Attempt to spoof kycStatus='verified' via /api/profile/update -> must remain 'unverified'
    const spoofRes = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/profile/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ kycStatus: 'verified', phone: '+15550199999' }),
      }),
      workerEnv
    );
    const spoofBody = (await spoofRes.json()) as Record<string, any>;
    assert.equal(spoofRes.status, 200);
    assert.equal(spoofBody.user.kycStatus, 'unverified');

    // 3. Submit invalid Step 2 KYC (missing document number) -> clean 400 JSON, never 500
    const badKycRes = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/kyc/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ docType: 'Passport', documentNumber: '' }),
      }),
      workerEnv
    );
    const badKycBody = (await badKycRes.json()) as Record<string, any>;
    assert.equal(badKycRes.status, 400);
    assert.equal(badKycBody.ok, false);
    assert.doesNotMatch(String(badKycBody.error || ''), /unexpected server error/i);

    // 4. Submit valid Step 2 KYC -> 200 OK, auto-verified in transaction, docs stored in R2 & referenced on user_profiles
    const submitRes = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/kyc/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          docType: 'Passport',
          documentNumber: 'P98765432',
          frontFileName: 'passport_front.jpg',
          frontDocumentUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
          selfieFileName: 'selfie.jpg',
          selfieUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
          fullName: 'Jordan Vance',
          dateOfBirth: '1993-08-21',
          address: '400 Market St, San Francisco',
          country: 'United States',
        }),
      }),
      workerEnv
    );
    const submitBody = (await submitRes.json()) as Record<string, any>;
    assert.equal(submitRes.status, 200);
    assert.equal(submitBody.ok, true);
    assert.equal(submitBody.kycStatus, 'verified');
    assert.equal(submitBody.kycAutoVerified, true);
    assert.equal(submitBody.user.kycStatus, 'verified');
    assert.equal(submitBody.user.kycAutoVerified, true);
    assert.equal(submitBody.user.kycDocumentType, 'Passport');
    assert.equal(submitBody.user.kycDocumentNumber, 'P98765432');
    assert.equal(submitBody.user.kycStorageProvider, 'r2');
    assert.match(String(submitBody.user.kycFrontDocumentUrl || ''), /^\/api\/kyc\/document\/kyc\//);
    assert.match(String(submitBody.user.kycSelfieUrl || ''), /^\/api\/kyc\/document\/kyc\//);
    assert.ok(submitBody.user.kycSubmittedAt);
    assert.ok(submitBody.user.kycVerifiedAt);

    // 5. Verify owner can fetch R2 document (200), while another user is blocked (403)
    const frontDocPath = submitBody.user.kycFrontDocumentUrl;
    const ownerDocRes = await handleApiRequest(
      new Request(`https://bft-nre.pages.dev${frontDocPath}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      }),
      workerEnv
    );
    assert.equal(ownerDocRes.status, 200);
    assert.equal(ownerDocRes.headers.get('X-Content-Type-Options'), 'nosniff');

    const otherDocRes = await handleApiRequest(
      new Request(`https://bft-nre.pages.dev${frontDocPath}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${otherToken}` },
      }),
      workerEnv
    );
    assert.equal(otherDocRes.status, 403);

    // 6. Verify /api/kyc/status returns persisted 'verified' status cleanly
    const statusRes = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/kyc/status', {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      }),
      workerEnv
    );
    const statusBody = (await statusRes.json()) as Record<string, any>;
    assert.equal(statusRes.status, 200);
    assert.equal(statusBody.kycStatus, 'verified');
    assert.equal(statusBody.kycAutoVerified, true);
    assert.equal(statusBody.user.kycDocumentNumber, 'P98765432');

    // 7. Verify Admin KYC list contains the auto-verified user + document URLs
    const adminListRes = await handleApiRequest(
      new Request('https://bft-nre.pages.dev/api/admin/kyc', {
        method: 'GET',
        headers: { 'x-admin-key': adminKey },
      }),
      workerEnv
    );
    const adminListBody = (await adminListRes.json()) as Record<string, any>;
    assert.equal(adminListRes.status, 200);
    const row = (adminListBody.kycSubmissions || []).find((k: any) => k.id === createdUserId);
    assert.ok(row, 'Submitted user must appear in Admin KYC list');
    assert.equal(row.kyc_status, 'verified');
    assert.equal(row.kyc_auto_verified, true);
    assert.equal(row.kyc_front_document_url, frontDocPath);

    // 8. Admin Reject (with reason) -> Reset to Unverified -> Approve override
    const rejectRes = await handleApiRequest(
      new Request(`https://bft-nre.pages.dev/api/admin/kyc/${createdUserId}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
        body: JSON.stringify({ reason: 'Blurry passport corner' }),
      }),
      workerEnv
    );
    const rejectBody = (await rejectRes.json()) as Record<string, any>;
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectBody.kycStatus, 'rejected');

    const statusAfterReject = await (
      await handleApiRequest(
        new Request('https://bft-nre.pages.dev/api/kyc/status', {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        }),
        workerEnv
      )
    ).json() as Record<string, any>;
    assert.equal(statusAfterReject.kycStatus, 'rejected');
    assert.equal(statusAfterReject.user.kycRejectionReason, 'Blurry passport corner');

    const resetRes = await handleApiRequest(
      new Request(`https://bft-nre.pages.dev/api/admin/kyc/${createdUserId}/reset`, {
        method: 'POST',
        headers: { 'x-admin-key': adminKey },
      }),
      workerEnv
    );
    assert.equal(resetRes.status, 200);

    const statusAfterReset = await (
      await handleApiRequest(
        new Request('https://bft-nre.pages.dev/api/kyc/status', {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        }),
        workerEnv
      )
    ).json() as Record<string, any>;
    assert.equal(statusAfterReset.kycStatus, 'unverified');

    const approveRes = await handleApiRequest(
      new Request(`https://bft-nre.pages.dev/api/admin/kyc/${createdUserId}/approve`, {
        method: 'POST',
        headers: { 'x-admin-key': adminKey },
      }),
      workerEnv
    );
    assert.equal(approveRes.status, 200);

    const statusAfterApprove = await (
      await handleApiRequest(
        new Request('https://bft-nre.pages.dev/api/kyc/status', {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        }),
        workerEnv
      )
    ).json() as Record<string, any>;
    assert.equal(statusAfterApprove.kycStatus, 'verified');
    assert.equal(statusAfterApprove.user.kycRejectionReason, '');
  } finally {
    process.env.DATABASE_URL = prevEnvDbUrl;
    const sql = neon(liveUrl);
    for (const uid of [createdUserId, otherUserId].filter(Boolean) as string[]) {
      await sql.query('DELETE FROM kyc_verifications WHERE user_id = $1', [uid]).catch(() => {});
      await sql.query('DELETE FROM demo_accounts WHERE user_id = $1', [uid]).catch(() => {});
      await sql.query('DELETE FROM self_funded_accounts WHERE user_id = $1', [uid]).catch(() => {});
      await sql.query('DELETE FROM user_profiles WHERE id = $1', [uid]).catch(() => {});
    }
    for (const em of [testEmail, otherEmail]) {
      const uRows = await sql.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [em]).catch(() => []);
      for (const u of uRows) {
        await sql.query('DELETE FROM user_sessions WHERE user_id = $1', [u.id]).catch(() => {});
        await sql.query('DELETE FROM trading_accounts WHERE user_id = $1', [u.id]).catch(() => {});
        await sql.query('DELETE FROM users WHERE id = $1', [u.id]).catch(() => {});
      }
    }
  }
});

