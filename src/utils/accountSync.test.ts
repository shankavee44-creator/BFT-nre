import test from "node:test";
import assert from "node:assert/strict";
import {
  NO_CACHE_HEADERS,
  hasTwoFactorEnabled,
  mergeServerProfileOverLocal,
  resolveAuthoritativeTwoFaFields,
} from "./accountSync";

test("NO_CACHE_HEADERS enforces strict zero-cache directives", () => {
  assert.equal(NO_CACHE_HEADERS["Cache-Control"], "no-store, no-cache, must-revalidate, max-age=0");
  assert.equal(NO_CACHE_HEADERS.Pragma, "no-cache");
  assert.equal(NO_CACHE_HEADERS.Expires, "0");
  assert.equal(NO_CACHE_HEADERS.Vary, "Cookie, Authorization");
});

test("resolveAuthoritativeTwoFaFields trusts canonical enabled state and hides secret", () => {
  const res = resolveAuthoritativeTwoFaFields(
    {
      is_2fa_enabled: false,
      totp_secret: null,
      updated_at: "2026-12-22T10:00:00.000Z",
    },
    {
      two_fa_enabled: true,
      two_fa_secret: "SUPERSECRETBASE32",
      two_fa_verified_at: "2026-12-22T10:05:00.000Z",
      updated_at: "2026-12-22T10:05:00.000Z",
    }
  );
  assert.equal(res.two_fa_enabled, true);
  assert.equal(res.twoFactorEnabled, true);
  assert.equal(res.is2faEnabled, true);
  assert.equal(res.hasSecret, true);
  assert.equal(res.two_fa_configured, true);
  assert.equal(res.two_fa_verified_at, "2026-12-22T10:05:00.000Z");
  assert.equal("two_fa_secret" in (res as any), false);
});

test("resolveAuthoritativeTwoFaFields does not resurrect disabled 2FA when canonical row is newer", () => {
  const res = resolveAuthoritativeTwoFaFields(
    {
      is_2fa_enabled: true,
      totp_secret: "OLDSECRET",
      updated_at: "2026-12-22T09:00:00.000Z",
    },
    {
      two_fa_enabled: false,
      two_fa_secret: null,
      two_fa_verified_at: null,
      updated_at: "2026-12-22T10:00:00.000Z",
    }
  );
  assert.equal(res.two_fa_enabled, false);
  assert.equal(res.twoFactorEnabled, false);
  assert.equal(res.is2faEnabled, false);
  assert.equal(res.two_fa_verified_at, null);
});

test("resolveAuthoritativeTwoFaFields respects newer profile row if canonical lagged behind enable", () => {
  const res = resolveAuthoritativeTwoFaFields(
    {
      is_2fa_enabled: true,
      totp_secret: "NEWSECRET",
      two_fa_verified_at: "2026-12-22T11:00:00.000Z",
      updated_at: "2026-12-22T11:00:00.000Z",
    },
    {
      two_fa_enabled: false,
      two_fa_secret: null,
      updated_at: "2026-12-22T10:00:00.000Z",
    }
  );
  assert.equal(res.two_fa_enabled, true);
  assert.equal(res.hasSecret, true);
  assert.equal(res.two_fa_verified_at, "2026-12-22T11:00:00.000Z");
});

test("hasTwoFactorEnabled handles all canonical and legacy property names", () => {
  assert.equal(hasTwoFactorEnabled({ two_fa_enabled: true }), true);
  assert.equal(hasTwoFactorEnabled({ two_fa_enabled: false, twoFactorEnabled: true }), false);
  assert.equal(hasTwoFactorEnabled({ twoFactorEnabled: true }), true);
  assert.equal(hasTwoFactorEnabled({ is2faEnabled: true }), true);
  assert.equal(hasTwoFactorEnabled({ is_2fa_enabled: true }), true);
  assert.equal(hasTwoFactorEnabled({}), false);
});

test("mergeServerProfileOverLocal overwrites stale local cache and preserves ref equality when unchanged", () => {
  const local = {
    id: "usr_1",
    email: "t@example.com",
    fullName: "Trader",
    phone: "",
    country: "US",
    address: "",
    dateOfBirth: "",
    avatarUrl: "",
    profileLocked: false,
    twoFactorEnabled: false,
    is2faEnabled: false,
    two_fa_enabled: false,
    two_fa_verified_at: null,
    kycStatus: "unverified",
    selfBalance: 10,
    demoBalance: 10000,
    fundedBalance: 0,
    onboardingCompleted: false,
    onboarding_completed: false,
    updatedAt: "2026-12-22T10:00:00.000Z",
  };

  const server = {
    id: "usr_1",
    email: "t@example.com",
    fullName: "Trader",
    two_fa_enabled: true,
    twoFactorEnabled: true,
    is2faEnabled: true,
    two_fa_verified_at: "2026-12-22T10:10:00.000Z",
    kycStatus: "verified",
    selfBalance: 500,
    demoBalance: 9850,
    fundedBalance: 5000,
    updatedAt: "2026-12-22T10:10:00.000Z",
  };

  const updated = mergeServerProfileOverLocal(local, server, {
    resolvedKycStatus: "verified",
  });
  assert.notEqual(updated, local);
  assert.equal(updated.twoFactorEnabled, true);
  assert.equal(updated.two_fa_enabled, true);
  assert.equal(updated.is2faEnabled, true);
  assert.equal(updated.selfBalance, 500);
  assert.equal(updated.two_fa_verified_at, "2026-12-22T10:10:00.000Z");

  // Re-merging identical snapshot preserves object identity
  const same = mergeServerProfileOverLocal(updated, server, {
    resolvedKycStatus: "verified",
  });
  assert.equal(same, updated);

  // Older in-flight server response must not clobber newer state
  const stale = mergeServerProfileOverLocal(
    updated,
    { ...server, two_fa_enabled: false, twoFactorEnabled: false, is2faEnabled: false, selfBalance: 1, updatedAt: "2026-12-22T09:59:00.000Z" },
    { resolvedKycStatus: "verified" }
  );
  assert.equal(stale, updated);
  assert.equal(stale.two_fa_enabled, true);
  assert.equal(stale.selfBalance, 500);

  // Authoritative forceSyncFromDB() bypasses updatedAt guard so direct SQL edits reflect immediately
  const forced = mergeServerProfileOverLocal(
    updated,
    { ...server, selfBalance: 777.55, kycStatus: "pending", updatedAt: "2026-12-22T09:59:00.000Z" },
    { resolvedKycStatus: "pending", ignoreUpdatedAtGuard: true }
  );
  assert.equal(forced.selfBalance, 777.55);
  assert.equal(forced.kycStatus, "pending");

  // onboardingCompleted / onboarding_completed syncs across devices
  const onboarded = mergeServerProfileOverLocal(
    forced,
    {
      ...server,
      selfBalance: 777.55,
      kycStatus: "pending",
      onboardingCompleted: true,
      updatedAt: "2026-12-22T12:00:00.000Z",
    },
    { resolvedKycStatus: "pending" }
  );
  assert.notEqual(onboarded, forced);
  assert.equal(onboarded.onboardingCompleted, true);
  assert.equal(onboarded.onboarding_completed, true);
});

