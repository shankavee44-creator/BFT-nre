/**
 * Server-Side Neon PostgreSQL DATABASE_URL Resolution & Error Classification
 *
 * Strictly for server/edge runtimes (Cloudflare Workers, Cloudflare Pages Functions,
 * and Node.js/Express). Never relies on browser-side `process.env`.
 */

export interface SecretStoreBinding {
  get: () => Promise<string | null | undefined>;
}

export interface HyperdriveBinding {
  connectionString?: string;
}

export interface RuntimeDatabaseEnv {
  DATABASE_URL?: string | SecretStoreBinding;
  NEON_DATABASE_URL?: string | SecretStoreBinding;
  POSTGRES_URL?: string | SecretStoreBinding;
  POSTGRES_PRISMA_URL?: string | SecretStoreBinding;
  POSTGRES_URL_NON_POOLING?: string | SecretStoreBinding;
  DATABASE_URL_UNPOOLED?: string | SecretStoreBinding;
  NEON_URL?: string | SecretStoreBinding;
  HYPERDRIVE?: HyperdriveBinding;
  SESSION_SECRET?: string | SecretStoreBinding;
  NEON_REALTIME_URL?: string | SecretStoreBinding;
  NEON_REALTIME_SECRET?: string | SecretStoreBinding;
  [key: string]: unknown;
}

const CANDIDATE_ENV_KEYS = [
  "DATABASE_URL",
  "NEON_DATABASE_URL",
  "POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL_NON_POOLING",
  "DATABASE_URL_UNPOOLED",
  "NEON_URL",
] as const;

export const MISSING_DATABASE_URL_ERROR_CODE = "DATABASE_URL_MISSING" as const;
export const DATABASE_CONNECTION_ERROR_CODE = "DATABASE_CONNECTION_ERROR" as const;

export const MISSING_DATABASE_URL_MESSAGE =
  "DATABASE_URL is not configured in server environment variables. Set DATABASE_URL in Cloudflare Workers/Pages Settings -> Variables and Secrets (or server .env).";

/**
 * Strips accidental whitespace, surrounding quotes, `DATABASE_URL=` prefix,
 * or Neon dashboard `psql '...'` copy-paste wrappers from a connection string.
 */
export function normalizeDatabaseConnectionString(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  if (!value) return null;

  // Strip accidental `DATABASE_URL=...` or `export DATABASE_URL=...` prefix
  value = value.replace(/^(?:export\s+)?DATABASE_URL\s*=\s*/i, "").trim();

  // Strip accidental Neon dashboard `psql '...'` or `psql "..."` wrapper
  const psqlMatch = value.match(/^psql\s+(['"]?)(.+?)\1$/i);
  if (psqlMatch && psqlMatch[2]) {
    value = psqlMatch[2].trim();
  }

  // Strip matching outer single or double quotes (repeated up to twice for nested copy-paste)
  for (let i = 0; i < 2; i++) {
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1).trim();
    }
  }

  if (!value) return null;
  // Guard against coerced objects like "[object Object]" or literal "undefined"/"null"
  if (
    value === "[object Object]" ||
    value.toLowerCase() === "undefined" ||
    value.toLowerCase() === "null"
  ) {
    return null;
  }

  return value;
}

function isSecretStoreBinding(val: unknown): val is SecretStoreBinding {
  return (
    Boolean(val) &&
    typeof val === "object" &&
    typeof (val as SecretStoreBinding).get === "function"
  );
}

function isBrowserRuntime(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

function readServerProcessEnvRecord(): Record<string, unknown> | null {
  if (isBrowserRuntime()) {
    return null;
  }
  const g = globalThis as { process?: { env?: Record<string, unknown> } };
  if (g.process && typeof g.process.env === "object" && g.process.env !== null) {
    return g.process.env;
  }
  return null;
}

async function resolveBindingString(raw: unknown): Promise<string | null> {
  if (typeof raw === "string") {
    return normalizeDatabaseConnectionString(raw);
  }
  if (isSecretStoreBinding(raw)) {
    try {
      const secretVal = await raw.get();
      return normalizeDatabaseConnectionString(secretVal);
    } catch {
      return null;
    }
  }
  return null;
}

function resolveBindingStringSync(raw: unknown): string | null {
  if (typeof raw === "string") {
    return normalizeDatabaseConnectionString(raw);
  }
  return null;
}

function findEnvValueByKey(
  record: Record<string, unknown>,
  targetKey: string
): unknown {
  if (Object.prototype.hasOwnProperty.call(record, targetKey)) {
    return record[targetKey];
  }
  const lowerTarget = targetKey.toLowerCase();
  for (const key of Object.keys(record)) {
    if (key.trim().toLowerCase() === lowerTarget) {
      return record[key];
    }
  }
  return undefined;
}

/**
 * Resolves the Neon PostgreSQL connection string strictly on the server:
 * 1. Cloudflare Workers / Pages runtime `env` bindings (string, Secrets Store, Hyperdrive, alternate keys)
 * 2. Fallback to server-side `process.env` (populated in Node.js or Cloudflare `nodejs_compat`)
 *    ONLY when not running in a browser context.
 */
export async function resolveServerDatabaseUrl(
  env?: RuntimeDatabaseEnv | null,
  options?: { allowProcessEnvFallback?: boolean }
): Promise<{
  url: string | null;
  source: "worker_env" | "hyperdrive" | "process_env" | null;
}> {
  // 1. Cloudflare Worker / Pages runtime `env`
  if (env && typeof env === "object") {
    for (const key of CANDIDATE_ENV_KEYS) {
      const candidate = findEnvValueByKey(env, key);
      const resolved = await resolveBindingString(candidate);
      if (resolved) {
        return { url: resolved, source: "worker_env" };
      }
    }

    const hyperdrive = env.HYPERDRIVE;
    if (hyperdrive && typeof hyperdrive === "object") {
      const hdUrl = normalizeDatabaseConnectionString(hyperdrive.connectionString);
      if (hdUrl) {
        return { url: hdUrl, source: "hyperdrive" };
      }
    }
  }

  // 2. Server-side `process.env` fallback (Node.js or Cloudflare `nodejs_compat_populate_process_env`)
  if (options?.allowProcessEnvFallback !== false) {
    const procEnv = readServerProcessEnvRecord();
    if (procEnv) {
      for (const key of CANDIDATE_ENV_KEYS) {
        const candidate = findEnvValueByKey(procEnv, key);
        const resolved = resolveBindingStringSync(candidate);
        if (resolved) {
          return { url: resolved, source: "process_env" };
        }
      }
    }
  }

  return { url: null, source: null };
}

/**
 * Synchronous server-only resolution for Node.js/Express pools (reads server `process.env`
 * or an explicit server env record). Never reads browser-side `process.env`.
 */
export function resolveServerDatabaseUrlSync(
  env?: RuntimeDatabaseEnv | null,
  options?: { allowProcessEnvFallback?: boolean }
): string | null {
  if (env && typeof env === "object") {
    for (const key of CANDIDATE_ENV_KEYS) {
      const resolved = resolveBindingStringSync(findEnvValueByKey(env, key));
      if (resolved) return resolved;
    }
    if (env.HYPERDRIVE && typeof env.HYPERDRIVE === "object") {
      const hdUrl = normalizeDatabaseConnectionString(env.HYPERDRIVE.connectionString);
      if (hdUrl) return hdUrl;
    }
  }

  if (options?.allowProcessEnvFallback !== false) {
    const procEnv = readServerProcessEnvRecord();
    if (procEnv) {
      for (const key of CANDIDATE_ENV_KEYS) {
        const resolved = resolveBindingStringSync(findEnvValueByKey(procEnv, key));
        if (resolved) return resolved;
      }
    }
  }

  return null;
}

/**
 * Resolves a string secret (such as SESSION_SECRET) from Cloudflare runtime `env`
 * (including Secrets Store bindings) with safe server-side `process.env` fallback.
 */
export async function resolveServerSecret(
  env: RuntimeDatabaseEnv | null | undefined,
  key: string
): Promise<string | null> {
  if (env && typeof env === "object") {
    const val = findEnvValueByKey(env, key);
    if (typeof val === "string" && val.trim()) return val.trim();
    if (isSecretStoreBinding(val)) {
      try {
        const s = await val.get();
        if (typeof s === "string" && s.trim()) return s.trim();
      } catch {
        // ignore secret store read error
      }
    }
  }
  const procEnv = readServerProcessEnvRecord();
  if (procEnv) {
    const val = findEnvValueByKey(procEnv, key);
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return null;
}

export interface ResolvedNeonRealtimeConfig {
  endpointUrl: string | null;
  wsUrl: string | null;
  secret: string | null;
  dbName: string;
  endpointConfigured: boolean;
  secretConfigured: boolean;
  ready: boolean;
}

/**
 * Extracts the PostgreSQL database name from `DATABASE_URL` so Neon Realtime
 * sealed queries always target the exact same branch/database as SQL writes.
 */
export function extractDatabaseNameFromUrl(databaseUrl: string | null | undefined): string {
  const clean = normalizeDatabaseConnectionString(databaseUrl);
  if (!clean) return "neondb";
  try {
    const parsed = new URL(clean);
    const rawPath = parsed.pathname.replace(/^\/+/, "").split("/")[0]?.trim() || "";
    if (!rawPath) return "neondb";
    return decodeURIComponent(rawPath).slice(0, 63) || "neondb";
  } catch {
    return "neondb";
  }
}

/**
 * Validates and normalizes a Neon Realtime endpoint URL (`https://` or `wss://`)
 * into both HTTP and WebSocket URLs.
 */
export function normalizeRealtimeEndpointUrl(
  raw: string | null | undefined
): { endpointUrl: string; wsUrl: string } | null {
  const trimmed = typeof raw === "string" ? raw.trim().replace(/^["']|["']$/g, "") : "";
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if (proto !== "https:" && proto !== "wss:" && proto !== "http:" && proto !== "ws:") {
      return null;
    }
    const isSecure = proto === "https:" || proto === "wss:";
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    const endpointUrl = `${isSecure ? "https:" : "http:"}//${parsed.host}${cleanPath}/`;
    const wsUrl = `${isSecure ? "wss:" : "ws:"}//${parsed.host}${cleanPath}`;
    return { endpointUrl, wsUrl };
  } catch {
    return null;
  }
}

/**
 * Resolves server-only Neon Realtime configuration (`NEON_REALTIME_URL` and
 * `NEON_REALTIME_SECRET`). Never reads browser env and never leaks the secret.
 */
export async function resolveNeonRealtimeConfig(
  env: RuntimeDatabaseEnv | null | undefined,
  databaseUrl: string | null | undefined
): Promise<ResolvedNeonRealtimeConfig> {
  const [rawUrl, rawSecret] = await Promise.all([
    resolveServerSecret(env, "NEON_REALTIME_URL"),
    resolveServerSecret(env, "NEON_REALTIME_SECRET"),
  ]);
  const normalizedUrl = normalizeRealtimeEndpointUrl(rawUrl);
  const secret =
    rawSecret && rawSecret !== "undefined" && rawSecret !== "null" ? rawSecret.trim() : null;
  const dbName = extractDatabaseNameFromUrl(databaseUrl);

  return {
    endpointUrl: normalizedUrl?.endpointUrl ?? null,
    wsUrl: normalizedUrl?.wsUrl ?? null,
    secret,
    dbName,
    endpointConfigured: Boolean(normalizedUrl),
    secretConfigured: Boolean(secret),
    ready: Boolean(normalizedUrl && secret),
  };
}

/**
 * Redacts embedded credentials from any PostgreSQL URL that might appear inside driver errors.
 */
export function redactDatabaseSecrets(message: string): string {
  return message.replace(
    /(postgres(?:ql)?:\/\/)([^:@\s]+):([^@\s]+)@/gi,
    "$1***:***@"
  );
}

export class ServerDatabaseConfigError extends Error {
  readonly code = MISSING_DATABASE_URL_ERROR_CODE;
  readonly databaseConfigured = false;
  readonly statusCode = 503;

  constructor(message: string = MISSING_DATABASE_URL_MESSAGE) {
    super(message);
    this.name = "ServerDatabaseConfigError";
  }
}

export interface ClassifiedDatabaseError {
  status: number;
  code: typeof MISSING_DATABASE_URL_ERROR_CODE | typeof DATABASE_CONNECTION_ERROR_CODE | "INTERNAL_ERROR";
  databaseConfigured: boolean;
  error: string;
}

/**
 * Classifies server database/auth errors cleanly so a configured `DATABASE_URL`
 * NEVER produces a false "DATABASE_URL is not configured" message when the actual
 * issue is a Neon connection/TLS/query/credential error.
 */
export function classifyServerDatabaseError(
  err: unknown,
  databaseConfigured: boolean
): ClassifiedDatabaseError {
  if (!databaseConfigured || err instanceof ServerDatabaseConfigError) {
    return {
      status: 503,
      code: MISSING_DATABASE_URL_ERROR_CODE,
      databaseConfigured: false,
      error: MISSING_DATABASE_URL_MESSAGE,
    };
  }

  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === "string"
      ? err
      : String((err as { message?: unknown })?.message || "");
  const safeMsg = redactDatabaseSecrets(rawMsg).trim();

  // Check for Neon / PostgreSQL connection, URL format, TLS, or auth errors
  const isConnectionOrDriverIssue =
    /neon|postgres|pg|connect|econnrefused|enotfound|etimedout|timeout|socket|ssl|tls|password authentication failed|role .* does not exist|database .* does not exist|invalid url|connection string|fetch failed|network/i.test(
      safeMsg
    );

  if (isConnectionOrDriverIssue) {
    if (/invalid url|not a valid url|connection string/i.test(safeMsg)) {
      return {
        status: 503,
        code: DATABASE_CONNECTION_ERROR_CODE,
        databaseConfigured: true,
        error:
          "Database connection error: the configured server connection string format is invalid. Verify your Neon PostgreSQL URI in server settings.",
      };
    }
    if (/password authentication failed|role .* does not exist/i.test(safeMsg)) {
      return {
        status: 503,
        code: DATABASE_CONNECTION_ERROR_CODE,
        databaseConfigured: true,
        error:
          "Database connection error: Neon PostgreSQL rejected the configured database credentials.",
      };
    }
    return {
      status: 503,
      code: DATABASE_CONNECTION_ERROR_CODE,
      databaseConfigured: true,
      error:
        "Database connection error: unable to reach Neon PostgreSQL right now. Please try again shortly.",
    };
  }

  return {
    status: 500,
    code: "INTERNAL_ERROR",
    databaseConfigured: true,
    error: "Authentication service encountered an unexpected server error. Please try again.",
  };
}
