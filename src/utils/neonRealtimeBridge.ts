/**
 * Server-side Neon Realtime bridge using `@neon/realtime/server`.
 *
 * Security guarantees:
 * - Reads `NEON_REALTIME_URL` and `NEON_REALTIME_SECRET` strictly on the server.
 * - Never exposes `NEON_REALTIME_SECRET`, `DATABASE_URL`, or raw SQL strings to clients.
 * - Uses `debugMode: false` so database internals are never leaked in subscription errors.
 * - Every sealed query is strictly parameterized and scoped to the authenticated user's
 *   canonical UUID (`users.id`) or legacy `user_profiles.id`.
 * - Explicitly allow-lists non-sensitive columns ONLY — never selects `password_hash`,
 *   `two_fa_secret`, `totp_secret`, `kyc_front_url`, `kyc_back_url`, `kyc_selfie_url`,
 *   or `kyc_document_number`.
 * - Gracefully degrades to authenticated SSE projection + polling when
 *   `NEON_REALTIME_SECRET` is missing or invalid.
 */

import { createRealtime, rawSql, type SealedLiveQuery } from "@neon/realtime/server";
import { deterministicUuidFromSeed, isValidUuid } from "./neonLedgerEngine";
import {
  resolveNeonRealtimeConfig,
  type RuntimeDatabaseEnv,
} from "./serverDatabaseEnv";

export interface SealedRealtimeCapabilitiesMap {
  userSecurity: SealedLiveQuery<Record<string, unknown>>;
  userProfileKyc: SealedLiveQuery<Record<string, unknown>>;
  tradingAccounts: SealedLiveQuery<Record<string, unknown>>;
  trades: SealedLiveQuery<Record<string, unknown>>;
  walletTransactions: SealedLiveQuery<Record<string, unknown>>;
  withdrawals: SealedLiveQuery<Record<string, unknown>>;
  bonuses: SealedLiveQuery<Record<string, unknown>>;
  affiliateCommissions: SealedLiveQuery<Record<string, unknown>>;
}

export type NeonRealtimeCapabilitiesResponse =
  | {
      ok: true;
      enabled: true;
      transport: "neon_realtime_sealed";
      fallbackTransport: "sse_neon_projection";
      url: string;
      dbName: string;
      expiresAt: number;
      capabilities: SealedRealtimeCapabilitiesMap;
    }
  | {
      ok: true;
      enabled: false;
      transport: "sse_neon_projection";
      fallbackTransport: "sse_neon_projection";
      endpointConfigured: boolean;
      secretConfigured: boolean;
      dbName: string;
      reason: string;
      capabilities: null;
    };

/**
 * Resolves the canonical `users.id` UUID matching `neonLedgerOperations.ts` so
 * Realtime sealed queries always match SQL writes on the same `production` branch.
 */
export function resolveCanonicalUserUuidForRealtime(
  userRow: Record<string, any> | null | undefined,
  canonicalUserId?: string | null
): string | null {
  if (canonicalUserId && isValidUuid(canonicalUserId)) {
    return canonicalUserId.toLowerCase();
  }
  const rawId = String(userRow?.id || "").trim();
  if (isValidUuid(rawId)) return rawId.toLowerCase();
  const email = String(userRow?.email || "").trim().toLowerCase();
  if (email) return deterministicUuidFromSeed(email);
  if (rawId) return deterministicUuidFromSeed(rawId);
  return null;
}

/**
 * Pure allow-listed SQL query descriptors scoped strictly to one authenticated user.
 * Exported for unit-test auditing to guarantee zero forbidden column names appear.
 */
export function buildScopedRealtimeQueries(params: {
  canonicalUserId: string;
  legacyUserId: string;
}) {
  const uid = params.canonicalUserId;
  const legacyId = params.legacyUserId;

  return {
    userSecurity: rawSql<Record<string, unknown>>(
      `SELECT id, two_fa_enabled, two_fa_verified_at, is_active, updated_at
       FROM users
       WHERE id = $1::uuid`,
      [uid]
    ),
    userProfileKyc: rawSql<Record<string, unknown>>(
      `SELECT id, kyc_status, kyc_auto_verified, kyc_submitted_at, kyc_verified_at, kyc_rejection_reason, two_fa_enabled, two_fa_verified_at, updated_at
       FROM user_profiles
       WHERE id = $1`,
      [legacyId]
    ),
    tradingAccounts: rawSql<Record<string, unknown>>(
      `SELECT id, user_id, account_type, account_label, initial_balance, balance, currency, status, breach_reason, min_trade_seconds, allow_martingale, allow_hedging, legacy_account_id, updated_at
       FROM trading_accounts
       WHERE user_id = $1::uuid`,
      [uid]
    ),
    trades: rawSql<Record<string, unknown>>(
      `SELECT id, account_id, user_id, asset_symbol, direction, stake_amount, payout_rate, entry_price, close_price, duration_seconds, is_pending, status, profit_loss, breach_reason, opened_at, expires_at, settled_at, legacy_trade_id
       FROM trades
       WHERE user_id = $1::uuid`,
      [uid]
    ),
    walletTransactions: rawSql<Record<string, unknown>>(
      `SELECT id, user_id, account_id, tx_type, network, tx_hash, amount, status, account_type, package_name, created_at, updated_at
       FROM wallet_transactions
       WHERE user_id = $1::uuid`,
      [uid]
    ),
    withdrawals: rawSql<Record<string, unknown>>(
      `SELECT id, user_id, account_type, account_id, amount, currency, tx_hash, status, created_at, processed_at
       FROM withdrawals
       WHERE user_id = $1`,
      [legacyId]
    ),
    bonuses: rawSql<Record<string, unknown>>(
      `SELECT id, user_id, bonus_code, deposit_amount, bonus_amount, turnover_required, status, created_at
       FROM bonus_history
       WHERE user_id = $1::uuid`,
      [uid]
    ),
    affiliateCommissions: rawSql<Record<string, unknown>>(
      `SELECT id, earner_user_id, tier_level, commission_rate, base_amount, commission_amount, status, created_at
       FROM affiliate_commissions
       WHERE earner_user_id = $1::uuid`,
      [uid]
    ),
  };
}

/**
 * Mints short-lived, tamper-proof sealed query capabilities for an authenticated user
 * strictly on the server using `NEON_REALTIME_SECRET`.
 */
export async function mintUserRealtimeCapabilities(params: {
  env?: RuntimeDatabaseEnv | null;
  databaseUrl: string | null | undefined;
  userRow: Record<string, any>;
  canonicalUserId?: string | null;
}): Promise<NeonRealtimeCapabilitiesResponse> {
  const cfg = await resolveNeonRealtimeConfig(params.env, params.databaseUrl);

  if (!cfg.endpointConfigured) {
    return {
      ok: true,
      enabled: false,
      transport: "sse_neon_projection",
      fallbackTransport: "sse_neon_projection",
      endpointConfigured: false,
      secretConfigured: cfg.secretConfigured,
      dbName: cfg.dbName,
      reason: "NEON_REALTIME_URL is not configured on the server; using authenticated SSE sync.",
      capabilities: null,
    };
  }

  if (!cfg.secretConfigured || !cfg.secret || !cfg.wsUrl) {
    return {
      ok: true,
      enabled: false,
      transport: "sse_neon_projection",
      fallbackTransport: "sse_neon_projection",
      endpointConfigured: true,
      secretConfigured: false,
      dbName: cfg.dbName,
      reason:
        "NEON_REALTIME_SECRET is not configured in server secrets; using authenticated SSE sync.",
      capabilities: null,
    };
  }

  const canonicalUserId = resolveCanonicalUserUuidForRealtime(
    params.userRow,
    params.canonicalUserId
  );
  const legacyUserId = String(params.userRow?.id || "").trim();
  if (!canonicalUserId || !legacyUserId) {
    return {
      ok: true,
      enabled: false,
      transport: "sse_neon_projection",
      fallbackTransport: "sse_neon_projection",
      endpointConfigured: true,
      secretConfigured: true,
      dbName: cfg.dbName,
      reason: "Unable to resolve authenticated user scope for Neon Realtime.",
      capabilities: null,
    };
  }

  try {
    const realtime = createRealtime({
      secret: cfg.secret,
      db: cfg.dbName,
      debugMode: false,
    });

    const queries = buildScopedRealtimeQueries({ canonicalUserId, legacyUserId });
    const [
      userSecurity,
      userProfileKyc,
      tradingAccounts,
      trades,
      walletTransactions,
      withdrawals,
      bonuses,
      affiliateCommissions,
    ] = await Promise.all([
      realtime.seal({ query: queries.userSecurity }),
      realtime.seal({ query: queries.userProfileKyc }),
      realtime.seal({ query: queries.tradingAccounts }),
      realtime.seal({ query: queries.trades }),
      realtime.seal({ query: queries.walletTransactions }),
      realtime.seal({ query: queries.withdrawals }),
      realtime.seal({ query: queries.bonuses }),
      realtime.seal({ query: queries.affiliateCommissions }),
    ]);

    const expiresAt = Math.min(
      userSecurity.expiresAt,
      userProfileKyc.expiresAt,
      tradingAccounts.expiresAt,
      trades.expiresAt,
      walletTransactions.expiresAt,
      withdrawals.expiresAt,
      bonuses.expiresAt,
      affiliateCommissions.expiresAt
    );

    return {
      ok: true,
      enabled: true,
      transport: "neon_realtime_sealed",
      fallbackTransport: "sse_neon_projection",
      url: cfg.wsUrl,
      dbName: cfg.dbName,
      expiresAt,
      capabilities: {
        userSecurity,
        userProfileKyc,
        tradingAccounts,
        trades,
        walletTransactions,
        withdrawals,
        bonuses,
        affiliateCommissions,
      },
    };
  } catch {
    // Never include raw exception messages here in case the SDK references secret format details.
    return {
      ok: true,
      enabled: false,
      transport: "sse_neon_projection",
      fallbackTransport: "sse_neon_projection",
      endpointConfigured: true,
      secretConfigured: true,
      dbName: cfg.dbName,
      reason:
        "NEON_REALTIME_SECRET format could not seal queries; falling back to authenticated SSE sync.",
      capabilities: null,
    };
  }
}
