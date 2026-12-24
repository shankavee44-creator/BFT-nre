import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeDatabaseConnectionString,
  resolveServerDatabaseUrl,
  resolveServerDatabaseUrlSync,
  classifyServerDatabaseError,
  redactDatabaseSecrets,
  preferNeonPoolerUrl,
  isTransientDatabaseError,
  runWithDatabaseRetry,
  ServerDatabaseConfigError,
  MISSING_DATABASE_URL_ERROR_CODE,
  DATABASE_CONNECTION_ERROR_CODE,
} from "./serverDatabaseEnv";

test("normalizeDatabaseConnectionString cleans quotes, whitespace, psql wrapper, and KEY= prefix", () => {
  const uri = "postgresql://user:pass@ep-demo.aws.neon.tech/neondb?sslmode=require";
  assert.equal(normalizeDatabaseConnectionString(`  ${uri}  `), uri);
  assert.equal(normalizeDatabaseConnectionString(`"${uri}"`), uri);
  assert.equal(normalizeDatabaseConnectionString(`'${uri}'`), uri);
  assert.equal(normalizeDatabaseConnectionString(`psql '${uri}'`), uri);
  assert.equal(normalizeDatabaseConnectionString(`DATABASE_URL="${uri}"`), uri);
  assert.equal(normalizeDatabaseConnectionString("   "), null);
  assert.equal(normalizeDatabaseConnectionString("[object Object]"), null);
  assert.equal(normalizeDatabaseConnectionString("undefined"), null);
});

test("resolveServerDatabaseUrl prefers Cloudflare runtime env.DATABASE_URL over process.env", async () => {
  const prev = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "postgresql://proc:secret@proc.neon.tech/neondb";
  try {
    const result = await resolveServerDatabaseUrl({
      DATABASE_URL: "  'postgresql://cf:secret@cf.neon.tech/neondb?sslmode=require'  ",
    });
    assert.equal(result.source, "worker_env");
    assert.equal(result.url, "postgresql://cf:secret@cf.neon.tech/neondb?sslmode=require");
  } finally {
    if (prev === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prev;
  }
});

test("resolveServerDatabaseUrl supports Cloudflare Secrets Store and Hyperdrive bindings", async () => {
  const secretResult = await resolveServerDatabaseUrl(
    {
      DATABASE_URL: {
        get: async () => "postgresql://secretstore:pw@ep-test.neon.tech/neondb",
      },
    },
    { allowProcessEnvFallback: false }
  );
  assert.equal(secretResult.source, "worker_env");
  assert.equal(secretResult.url, "postgresql://secretstore:pw@ep-test.neon.tech/neondb");

  const hyperdriveResult = await resolveServerDatabaseUrl(
    {
      HYPERDRIVE: {
        connectionString: "postgresql://hd:pw@hyperdrive.internal/neondb",
      },
    },
    { allowProcessEnvFallback: false }
  );
  assert.equal(hyperdriveResult.source, "hyperdrive");
  assert.equal(hyperdriveResult.url, "postgresql://hd:pw@hyperdrive.internal/neondb");
});

test("resolveServerDatabaseUrl supports alternate Neon/Postgres keys and case-insensitive match", async () => {
  const altResult = await resolveServerDatabaseUrl(
    { NEON_DATABASE_URL: "postgresql://alt:pw@ep-alt.neon.tech/neondb" },
    { allowProcessEnvFallback: false }
  );
  assert.equal(altResult.source, "worker_env");
  assert.equal(altResult.url, "postgresql://alt:pw@ep-alt.neon.tech/neondb");

  const caseResult = await resolveServerDatabaseUrl(
    { " database_url ": "postgresql://case:pw@ep-case.neon.tech/neondb" },
    { allowProcessEnvFallback: false }
  );
  assert.equal(caseResult.source, "worker_env");
  assert.equal(caseResult.url, "postgresql://case:pw@ep-case.neon.tech/neondb");
});

test("resolveServerDatabaseUrl falls back to server process.env when worker env is empty", async () => {
  const prev = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "postgresql://node:pw@ep-node.neon.tech/neondb";
  try {
    const result = await resolveServerDatabaseUrl({});
    assert.equal(result.source, "process_env");
    assert.equal(result.url, "postgresql://node:pw@ep-node.neon.tech/neondb");

    const syncResult = resolveServerDatabaseUrlSync({});
    assert.equal(syncResult, "postgresql://node:pw@ep-node.neon.tech/neondb");
  } finally {
    if (prev === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prev;
  }
});

test("resolveServerDatabaseUrl returns null when unconfigured everywhere", async () => {
  const result = await resolveServerDatabaseUrl({}, { allowProcessEnvFallback: false });
  assert.equal(result.url, null);
  assert.equal(result.source, null);
});

test("classifyServerDatabaseError never reports missing DATABASE_URL when configured", () => {
  const missing = classifyServerDatabaseError(new ServerDatabaseConfigError(), false);
  assert.equal(missing.status, 503);
  assert.equal(missing.code, MISSING_DATABASE_URL_ERROR_CODE);
  assert.equal(missing.databaseConfigured, false);
  assert.match(missing.error, /DATABASE_URL is not configured/i);

  // Even if the Neon driver throws an error mentioning "environment variable" or connection string
  const badUrl = classifyServerDatabaseError(
    new Error("Database connection string provided to neon() is not a valid URL: postgresql://user:supersecret@bad/db"),
    true
  );
  assert.equal(badUrl.status, 503);
  assert.equal(badUrl.code, DATABASE_CONNECTION_ERROR_CODE);
  assert.equal(badUrl.databaseConfigured, true);
  assert.doesNotMatch(badUrl.error, /DATABASE_URL is not configured/i);
  assert.doesNotMatch(badUrl.error, /supersecret/);

  const timeout = classifyServerDatabaseError(new Error("connect ETIMEDOUT ep-neon.tech:5432"), true);
  assert.equal(timeout.status, 503);
  assert.equal(timeout.code, DATABASE_CONNECTION_ERROR_CODE);
  assert.equal(timeout.databaseConfigured, true);
  assert.doesNotMatch(timeout.error, /DATABASE_URL/i);
});

test("redactDatabaseSecrets removes embedded passwords from PostgreSQL URLs", () => {
  const raw = "Connection failed for postgresql://neondb_owner:npg_SecretPass123@ep-icy.neon.tech/neondb";
  const safe = redactDatabaseSecrets(raw);
  assert.doesNotMatch(safe, /npg_SecretPass123/);
  assert.match(safe, /postgresql:\/\/\*\*\*:\*\*\*@ep-icy\.neon\.tech\/neondb/);
});

test("Worker handleApiRequest reports DATABASE_URL_MISSING only when env and server process.env are empty", async () => {
  const { handleApiRequest } = await import("../worker");
  const prev = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  try {
    const req = new Request("https://bft-nre.pages.dev/api/health", { method: "GET" });
    const res = await handleApiRequest(req, {});
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(res.status, 503);
    assert.equal(body.ok, false);
    assert.equal(body.databaseConfigured, false);
    assert.equal(body.code, MISSING_DATABASE_URL_ERROR_CODE);
  } finally {
    if (prev !== undefined) process.env.DATABASE_URL = prev;
  }
});

test("Worker handleApiRequest with configured invalid DATABASE_URL returns connection error, not missing config", async () => {
  const { handleApiRequest } = await import("../worker");
  const req = new Request("https://bft-nre.pages.dev/api/health", { method: "GET" });
  const res = await handleApiRequest(req, {
    DATABASE_URL: "not-a-valid-postgres-uri",
  });
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(res.status, 503);
  assert.equal(body.ok, false);
  assert.equal(body.databaseConfigured, true);
  assert.equal(body.code, DATABASE_CONNECTION_ERROR_CODE);
  assert.doesNotMatch(String(body.error || ""), /DATABASE_URL is not configured/i);
});

test("Worker handleApiRequest reads env.DATABASE_URL on /api/health and returns 401 for wrong login credentials", async (t) => {
  const dotenv = await import("dotenv");
  dotenv.config();
  const liveUrl = process.env.DATABASE_URL;
  if (!liveUrl) {
    t.skip("No live DATABASE_URL in environment");
    return;
  }

  const { handleApiRequest } = await import("../worker");
  // Simulate Cloudflare runtime where ONLY env.DATABASE_URL is populated (process.env empty)
  delete process.env.DATABASE_URL;
  try {
    const healthReq = new Request("https://bft-nre.pages.dev/api/health", { method: "GET" });
    const healthRes = await handleApiRequest(healthReq, { DATABASE_URL: liveUrl });
    const healthBody = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthRes.status, 200);
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.databaseConfigured, true);

    const loginReq = new Request("https://bft-nre.pages.dev/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "nonexistent-cloudflare-check@example.com",
        password: "wrong-password-123",
      }),
    });
    const loginRes = await handleApiRequest(loginReq, { DATABASE_URL: liveUrl });
    const loginBody = (await loginRes.json()) as Record<string, unknown>;
    assert.equal(loginRes.status, 401);
    assert.equal(loginBody.ok, false);
    assert.match(String(loginBody.error || ""), /Invalid email or password/i);
    assert.doesNotMatch(String(loginBody.error || ""), /DATABASE_URL/i);
  } finally {
    process.env.DATABASE_URL = liveUrl;
  }
});

test("preferNeonPoolerUrl rewrites direct Neon compute hostnames to -pooler while preserving already-pooled and custom URLs", () => {
  assert.equal(
    preferNeonPoolerUrl("postgresql://user:pw@ep-icy-lake-123456.us-east-2.aws.neon.tech/neondb?sslmode=require"),
    "postgresql://user:pw@ep-icy-lake-123456-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require"
  );
  assert.equal(
    preferNeonPoolerUrl("postgresql://user:pw@ep-icy-lake-123456-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require"),
    "postgresql://user:pw@ep-icy-lake-123456-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require"
  );
  assert.equal(
    preferNeonPoolerUrl("postgresql://user:pw@localhost:5432/bft"),
    "postgresql://user:pw@localhost:5432/bft"
  );
});

test("isTransientDatabaseError distinguishes transient cold-start/timeout errors from permanent SQL/business errors", () => {
  assert.equal(isTransientDatabaseError(new Error("connect ETIMEDOUT ep-neon.tech:5432")), true);
  assert.equal(isTransientDatabaseError({ status: 503, message: "Service Unavailable" }), true);
  assert.equal(isTransientDatabaseError({ code: "57P01", message: "terminating connection" }), true);
  assert.equal(isTransientDatabaseError({ code: "42P01", message: "relation does not exist" }), false);
  assert.equal(isTransientDatabaseError({ code: "23505", message: "duplicate key violation" }), false);
  assert.equal(isTransientDatabaseError(new ServerDatabaseConfigError()), false);
});

test("runWithDatabaseRetry retries transient failures and stops immediately on permanent SQL errors", async () => {
  let transientAttempts = 0;
  const result = await runWithDatabaseRetry(
    async () => {
      transientAttempts += 1;
      if (transientAttempts < 3) {
        const err = new Error("socket hang up") as Error & { code?: string };
        err.code = "ECONNRESET";
        throw err;
      }
      return "ok-after-retry";
    },
    { maxAttempts: 3, baseDelayMs: 5 }
  );
  assert.equal(result, "ok-after-retry");
  assert.equal(transientAttempts, 3);

  let permanentAttempts = 0;
  await assert.rejects(
    () =>
      runWithDatabaseRetry(
        async () => {
          permanentAttempts += 1;
          const err = new Error("syntax error at or near SELECT") as Error & { code?: string };
          err.code = "42601";
          throw err;
        },
        { maxAttempts: 3, baseDelayMs: 5 }
      ),
    /syntax error/
  );
  assert.equal(permanentAttempts, 1);
});
