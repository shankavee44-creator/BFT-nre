import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  extractDatabaseNameFromUrl,
  normalizeRealtimeEndpointUrl,
  resolveNeonRealtimeConfig,
} from "./serverDatabaseEnv";
import {
  buildScopedRealtimeQueries,
  mintUserRealtimeCapabilities,
} from "./neonRealtimeBridge";

const FORBIDDEN_SQL_IDENTIFIERS = [
  "password_hash",
  "two_fa_secret",
  "totp_secret",
  "kyc_front_url",
  "kyc_back_url",
  "kyc_selfie_url",
  "kyc_document_number",
  "kyc_storage_provider",
  "session_token_hash",
];

function makeEphemeralTestSecret(): string {
  const b64url = randomBytes(32)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `nrt_live_1${b64url}`;
}

test("normalizeRealtimeEndpointUrl converts https endpoint to wss and rejects invalid schemes", () => {
  const out = normalizeRealtimeEndpointUrl(
    "https://ep-icy-leaf-biipx4e1.rt.c-5.ap-southeast-1.aws.neon.tech/"
  );
  assert.deepEqual(out, {
    endpointUrl: "https://ep-icy-leaf-biipx4e1.rt.c-5.ap-southeast-1.aws.neon.tech/",
    wsUrl: "wss://ep-icy-leaf-biipx4e1.rt.c-5.ap-southeast-1.aws.neon.tech",
  });
  assert.equal(normalizeRealtimeEndpointUrl("ftp://invalid.example.com/"), null);
  assert.equal(normalizeRealtimeEndpointUrl(""), null);
});

test("extractDatabaseNameFromUrl parses production database name from DATABASE_URL", () => {
  assert.equal(
    extractDatabaseNameFromUrl("postgresql://user:pass@ep-cool.neon.tech/bft_prod?sslmode=require"),
    "bft_prod"
  );
  assert.equal(extractDatabaseNameFromUrl("postgresql://user:pass@ep-cool.neon.tech/neondb"), "neondb");
  assert.equal(extractDatabaseNameFromUrl(null), "neondb");
});

test("buildScopedRealtimeQueries strictly allow-lists columns and scopes every query by user parameter", () => {
  const uid = "11111111-2222-4333-8444-555555555555";
  const legacyId = "usr_test_123";
  const queries = buildScopedRealtimeQueries({ canonicalUserId: uid, legacyUserId: legacyId });

  for (const [name, q] of Object.entries(queries)) {
    const sqlLower = q.sql.toLowerCase();
    for (const forbidden of FORBIDDEN_SQL_IDENTIFIERS) {
      assert.equal(
        sqlLower.includes(forbidden),
        false,
        `Query "${name}" must never reference sensitive column "${forbidden}"`
      );
    }
    assert.equal(sqlLower.includes("select *"), false, `Query "${name}" must not use SELECT *`);
    assert.equal(q.parameters.length, 1, `Query "${name}" must be parameterized for single user`);
    assert.equal(sqlLower.includes("$1"), true, `Query "${name}" must bind $1`);
  }
});

test("mintUserRealtimeCapabilities falls back safely when NEON_REALTIME_SECRET is missing or invalid", async () => {
  const missing = await mintUserRealtimeCapabilities({
    env: {
      NEON_REALTIME_URL: "https://ep-icy-leaf-biipx4e1.rt.c-5.ap-southeast-1.aws.neon.tech/",
    },
    databaseUrl: "postgresql://u:p@host/neondb",
    userRow: { id: "usr_abc", email: "user@example.com" },
  });
  assert.equal(missing.enabled, false);
  assert.equal(missing.transport, "sse_neon_projection");
  assert.equal(missing.endpointConfigured, true);
  assert.equal(missing.secretConfigured, false);
  assert.equal(missing.capabilities, null);

  const badSecret = "not-a-valid-secret-value";
  const invalid = await mintUserRealtimeCapabilities({
    env: {
      NEON_REALTIME_URL: "https://ep-icy-leaf-biipx4e1.rt.c-5.ap-southeast-1.aws.neon.tech/",
      NEON_REALTIME_SECRET: badSecret,
    },
    databaseUrl: "postgresql://u:p@host/neondb",
    userRow: { id: "usr_abc", email: "user@example.com" },
  });
  assert.equal(invalid.enabled, false);
  assert.equal(invalid.capabilities, null);
  assert.equal(JSON.stringify(invalid).includes(badSecret), false);
});

test("mintUserRealtimeCapabilities seals all 8 user-scoped queries without leaking secret or raw SQL", async () => {
  const secret = makeEphemeralTestSecret();
  const cfg = await resolveNeonRealtimeConfig(
    {
      NEON_REALTIME_URL: "https://ep-icy-leaf-biipx4e1.rt.c-5.ap-southeast-1.aws.neon.tech/",
      NEON_REALTIME_SECRET: secret,
    },
    "postgresql://u:p@ep-cool.neon.tech/neondb?sslmode=require"
  );
  assert.equal(cfg.ready, true);
  assert.equal(cfg.dbName, "neondb");

  const result = await mintUserRealtimeCapabilities({
    env: {
      NEON_REALTIME_URL: "https://ep-icy-leaf-biipx4e1.rt.c-5.ap-southeast-1.aws.neon.tech/",
      NEON_REALTIME_SECRET: secret,
    },
    databaseUrl: "postgresql://u:p@ep-cool.neon.tech/neondb?sslmode=require",
    userRow: { id: "usr_abc", email: "trader@example.com" },
    canonicalUserId: "11111111-2222-4333-8444-555555555555",
  });

  assert.equal(result.enabled, true);
  if (!result.enabled) return;

  assert.equal(result.transport, "neon_realtime_sealed");
  assert.equal(result.url, "wss://ep-icy-leaf-biipx4e1.rt.c-5.ap-southeast-1.aws.neon.tech");
  assert.ok(result.expiresAt > Date.now());

  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(secret), false, "Secret must never appear in response");
  assert.equal(serialized.includes("password_hash"), false);
  assert.equal(serialized.includes("two_fa_secret"), false);
  assert.equal(serialized.includes("SELECT "), false, "Raw SQL must never appear in response");

  for (const key of [
    "userSecurity",
    "userProfileKyc",
    "tradingAccounts",
    "trades",
    "walletTransactions",
    "withdrawals",
    "bonuses",
    "affiliateCommissions",
  ] as const) {
    assert.equal(typeof result.capabilities[key].capability, "string");
    assert.ok(result.capabilities[key].capability.length > 20);
  }
});
