import dotenv from "dotenv";
import pkg from "pg";
import {
  preferNeonPoolerUrl,
  resolveServerDatabaseUrlSync,
  runWithDatabaseRetry,
  ServerDatabaseConfigError,
} from "../utils/serverDatabaseEnv.ts";
import { NEON_LEDGER_SCHEMA_STATEMENTS } from "../utils/neonLedgerEngine.ts";
import { NEON_UNIFIED_SCHEMA_STATEMENTS } from "../utils/neonUnifiedEngine.ts";
import { ADMIN_AUDIT_SCHEMA_STATEMENTS } from "../utils/adminInspectorEngine.ts";
import { NEON_NOTIFICATION_AND_TIMEZONE_SCHEMA_STATEMENTS } from "../utils/notificationCenter.ts";
import { ACTIVITY_WATCHER_SCHEMA_STATEMENTS } from "../utils/activityWatcher.ts";

dotenv.config();

const { Pool } = pkg;

let poolInstance: InstanceType<typeof Pool> | null = null;
let schemaVerifiedPromise: Promise<void> | null = null;

export function isNeonDatabaseConfigured(): boolean {
  return Boolean(resolveServerDatabaseUrlSync());
}

function requireDatabaseUrl(): string {
  const url = resolveServerDatabaseUrlSync();
  if (!url) {
    throw new ServerDatabaseConfigError();
  }
  return url;
}

export function getNeonPool(): InstanceType<typeof Pool> {
  if (!poolInstance) {
    const connectionString = preferNeonPoolerUrl(requireDatabaseUrl());
    poolInstance = new Pool({
      connectionString,
      ssl: { rejectUnauthorized: false },
      max: 15,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 12000,
    });

    poolInstance.on("error", (err) => {
      console.error("[Neon PostgreSQL] Unexpected idle client error:", err?.message || err);
    });
  }
  return poolInstance;
}

export async function queryNeon<T = Record<string, any>>(
  text: string,
  params: any[] = []
): Promise<T[]> {
  return runWithDatabaseRetry(
    async () => {
      const pool = getNeonPool();
      const res = await pool.query(text, params);
      return res.rows as T[];
    },
    { maxAttempts: 3, baseDelayMs: 150, timeoutMs: 12_000 }
  );
}

export async function queryNeonResult<T = Record<string, any>>(
  text: string,
  params: any[] = []
): Promise<{ rows: T[]; rowCount: number }> {
  return runWithDatabaseRetry(
    async () => {
      const pool = getNeonPool();
      const res = await pool.query(text, params);
      return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
    },
    { maxAttempts: 3, baseDelayMs: 150, timeoutMs: 12_000 }
  );
}

export async function runNeonTransaction<T>(
  fn: (
    txQuery: <R = Record<string, any>>(text: string, params?: any[]) => Promise<R[]>
  ) => Promise<T>
): Promise<T> {
  const pool = getNeonPool();
  const client = await runWithDatabaseRetry(() => pool.connect(), {
    maxAttempts: 3,
    baseDelayMs: 150,
    timeoutMs: 12_000,
  });
  try {
    await client.query("BEGIN");
    const txQuery = async <R = Record<string, any>>(
      text: string,
      params: any[] = []
    ): Promise<R[]> => {
      const res = await client.query(text, params);
      return res.rows as R[];
    };
    const result = await fn(txQuery);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Verifies live connectivity to Neon PostgreSQL using DATABASE_URL and ensures
 * required supplementary columns exist on the 9 production tables without
 * altering existing columns or constraints.
 */
export async function testAndInitNeonConnection(): Promise<{
  ok: boolean;
  database: string;
  serverTime: string;
}> {
  if (!schemaVerifiedPromise) {
    schemaVerifiedPromise = (async () => {
      const rows = await queryNeon<{ db_name: string; server_time: string }>(
        "SELECT current_database() AS db_name, NOW()::text AS server_time"
      );
      const dbName = rows[0]?.db_name || "neondb";
      const serverTime = rows[0]?.server_time || new Date().toISOString();

      // Safely add supplementary columns used by profile/auth/accounts/trades if not already present
      await queryNeon(`
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS address TEXT;
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS date_of_birth TEXT;
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS telegram_handle TEXT;
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS password_hash TEXT;
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'trader';
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_document_type TEXT;
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_document_number TEXT;
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_submitted_at TIMESTAMPTZ;
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS two_fa_verified_at TIMESTAMPTZ;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS two_fa_verified_at TIMESTAMPTZ;

        ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS front_file_name TEXT;
        ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS back_file_name TEXT;
        ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS selfie_file_name TEXT;
        ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS tier TEXT DEFAULT 'instant';
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS phase TEXT DEFAULT 'funded';
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS daily_loss_limit_percent NUMERIC DEFAULT 5;
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS starting_day_equity NUMERIC;
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS trades_count INTEGER DEFAULT 0;
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS win_rate NUMERIC DEFAULT 0;
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS daily_withdrawals_unlocked BOOLEAN DEFAULT FALSE;
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS first_withdrawal_completed BOOLEAN DEFAULT FALSE;
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

        ALTER TABLE trade_history ADD COLUMN IF NOT EXISTS strike_price NUMERIC DEFAULT 0;
        ALTER TABLE trade_history ADD COLUMN IF NOT EXISTS close_price NUMERIC;
        ALTER TABLE trade_history ADD COLUMN IF NOT EXISTS payout_percentage NUMERIC DEFAULT 92;
      `);

      for (const stmt of [
        ...NEON_LEDGER_SCHEMA_STATEMENTS,
        ...NEON_UNIFIED_SCHEMA_STATEMENTS,
        ...ADMIN_AUDIT_SCHEMA_STATEMENTS,
        ...NEON_NOTIFICATION_AND_TIMEZONE_SCHEMA_STATEMENTS,
        ...ACTIVITY_WATCHER_SCHEMA_STATEMENTS,
      ]) {
        await queryNeon(stmt).catch((err) => {
          console.warn("[Neon Ledger Schema Notice]:", err?.message || err);
        });
      }

      console.log(
        `[Neon PostgreSQL] Connected to database "${dbName}" at ${serverTime} (production ledger tables verified).`
      );
    })().catch((err) => {
      schemaVerifiedPromise = null;
      console.error("[Neon PostgreSQL] Connection/initialization failed:", err?.message || err);
      throw err;
    });
  }

  await schemaVerifiedPromise;
  const check = await queryNeon<{ db_name: string; server_time: string }>(
    "SELECT current_database() AS db_name, NOW()::text AS server_time"
  );
  return {
    ok: true,
    database: check[0]?.db_name || "neondb",
    serverTime: check[0]?.server_time || new Date().toISOString(),
  };
}

export async function closeNeonPool(): Promise<void> {
  if (poolInstance) {
    const p = poolInstance;
    poolInstance = null;
    schemaVerifiedPromise = null;
    await p.end();
  }
}