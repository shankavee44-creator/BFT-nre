import {
  deriveEventSeverity,
  evaluateActivityRiskRules,
  groupFlaggedUsers,
  isRoutineActivityEvent,
  sanitizeEventMetadata,
  sortRiskFlagsByPriority,
  type ActivityEventRecord,
  type ActivityEventType,
  type RiskFlagCandidate,
  type RiskFlagRecord,
  type RiskFlagSeverity,
  type RiskFlagStatus,
  type TriageAction,
} from "../utils/activityWatcher.ts";

export type NeonQueryFn = <T = Record<string, any>>(
  text: string,
  params?: any[]
) => Promise<T[]>;

export interface RecordActivityEventInput {
  userId?: string | null;
  userEmail?: string | null;
  eventType: ActivityEventType;
  severity?: RiskFlagSeverity;
  fingerprint?: string | null;
  summary: string;
  metadata?: Record<string, unknown> | null;
}

function cleanText(val: unknown, maxLen: number): string {
  return String(val ?? "").trim().slice(0, maxLen);
}

/**
 * Inserts or updates an open risk flag idempotently so repeated events from the same user/rule
 * enrich evidence without flooding the admin queue with duplicate rows.
 */
export async function upsertOpenRiskFlag(
  queryFn: NeonQueryFn,
  candidate: RiskFlagCandidate
): Promise<void> {
  const userId = candidate.userId ? cleanText(candidate.userId, 128) : null;
  const userEmail = candidate.userEmail ? cleanText(candidate.userEmail, 180).toLowerCase() : null;
  if (!userId && !userEmail) return;

  const existing = await queryFn<{ id: string }>(
    `SELECT id
       FROM risk_flags
      WHERE rule_code = $1
        AND status IN ('open', 'acknowledged')
        AND (
          ($2::text IS NOT NULL AND user_id = $2::text)
          OR ($3::text IS NOT NULL AND LOWER(user_email) = LOWER($3::text))
        )
      ORDER BY updated_at DESC
      LIMIT 1`,
    [candidate.ruleCode, userId, userEmail]
  );

  const safeEvidence = JSON.stringify(sanitizeEventMetadata(candidate.evidence));

  if (existing.length > 0) {
    await queryFn(
      `UPDATE risk_flags
          SET severity = $2,
              title = $3,
              description = $4,
              evidence = $5::jsonb,
              suggested_action = $6,
              updated_at = NOW()
        WHERE id = $1`,
      [
        existing[0].id,
        candidate.severity,
        cleanText(candidate.title, 160),
        cleanText(candidate.description, 480),
        safeEvidence,
        candidate.suggestedAction,
      ]
    );
    return;
  }

  await queryFn(
    `INSERT INTO risk_flags (
       user_id, user_email, rule_code, severity, status,
       title, description, evidence, suggested_action, created_at, updated_at
     ) VALUES ($1, $2, $3, $4, 'open', $5, $6, $7::jsonb, $8, NOW(), NOW())`,
    [
      userId,
      userEmail,
      candidate.ruleCode,
      candidate.severity,
      cleanText(candidate.title, 160),
      cleanText(candidate.description, 480),
      safeEvidence,
      candidate.suggestedAction,
    ]
  );
}

/**
 * Evaluates lightweight SQL counters for a single user and records any triggered risk flags.
 * Strictly read-only on financial tables and never mutates balances/trades/commissions.
 */
async function evaluateUserActivityRulesInDb(
  queryFn: NeonQueryFn,
  userId: string | null,
  userEmail: string | null,
  latestErrorMessage?: string | null
): Promise<number> {
  if (!userId && !userEmail) return 0;

  const rows = await queryFn<{
    failed_auth_15m: string;
    device_change_60m: string;
    withdrawals_30m: string;
    withdrawals_24h: string;
    deposits_30m: string;
    client_errors_15m: string;
  }>(
    `SELECT
       COUNT(*) FILTER (WHERE event_type IN ('login_failed', 'two_fa_failed') AND created_at >= NOW() - INTERVAL '15 minutes') AS failed_auth_15m,
       COUNT(*) FILTER (WHERE event_type = 'device_change' AND created_at >= NOW() - INTERVAL '60 minutes') AS device_change_60m,
       COUNT(*) FILTER (WHERE event_type = 'withdrawal_requested' AND created_at >= NOW() - INTERVAL '30 minutes') AS withdrawals_30m,
       COUNT(*) FILTER (WHERE event_type = 'withdrawal_requested' AND created_at >= NOW() - INTERVAL '24 hours') AS withdrawals_24h,
       COUNT(*) FILTER (WHERE event_type = 'deposit_submitted' AND created_at >= NOW() - INTERVAL '30 minutes') AS deposits_30m,
       COUNT(*) FILTER (WHERE event_type = 'client_error' AND created_at >= NOW() - INTERVAL '15 minutes') AS client_errors_15m
     FROM activity_events
     WHERE (
       ($1::text IS NOT NULL AND user_id = $1::text)
       OR ($2::text IS NOT NULL AND LOWER(user_email) = LOWER($2::text))
     )
       AND created_at >= NOW() - INTERVAL '24 hours'`,
    [userId, userEmail]
  );

  const counts = rows[0];
  if (!counts) return 0;

  const candidates = evaluateActivityRiskRules({
    userId,
    userEmail,
    failedAuthCount15m: Number(counts.failed_auth_15m || 0),
    deviceChangeCount60m: Number(counts.device_change_60m || 0),
    withdrawalCount30m: Number(counts.withdrawals_30m || 0),
    withdrawalCount24h: Number(counts.withdrawals_24h || 0),
    depositCount30m: Number(counts.deposits_30m || 0),
    clientErrorCount15m: Number(counts.client_errors_15m || 0),
    latestErrorMessage: latestErrorMessage || null,
  });

  for (const cand of candidates) {
    await upsertOpenRiskFlag(queryFn, cand);
  }
  return candidates.length;
}

/**
 * Non-blocking, fail-safe event recorder for key platform actions.
 * Never throws into critical login, deposit, withdrawal, or trade paths.
 */
export async function recordActivityEventSafe(
  queryFn: NeonQueryFn,
  input: RecordActivityEventInput
): Promise<void> {
  try {
    const userId = input.userId ? cleanText(input.userId, 128) : null;
    const userEmail = input.userEmail ? cleanText(input.userEmail, 180).toLowerCase() : null;
    const fingerprint = input.fingerprint ? cleanText(input.fingerprint, 128) : null;
    const severity = input.severity || deriveEventSeverity(input.eventType);
    const summary = cleanText(input.summary, 280);
    const metadata = sanitizeEventMetadata(input.metadata);

    // Detect device_change automatically on login when fingerprint differs from last login
    if (input.eventType === "login" && fingerprint && (userId || userEmail)) {
      const prev = await queryFn<{ fingerprint: string | null }>(
        `SELECT fingerprint
           FROM activity_events
          WHERE event_type = 'login'
            AND fingerprint IS NOT NULL
            AND (
              ($1::text IS NOT NULL AND user_id = $1::text)
              OR ($2::text IS NOT NULL AND LOWER(user_email) = LOWER($2::text))
            )
          ORDER BY created_at DESC
          LIMIT 1`,
        [userId, userEmail]
      ).catch(() => []);

      if (prev.length > 0 && prev[0].fingerprint && prev[0].fingerprint !== fingerprint) {
        await queryFn(
          `INSERT INTO activity_events (user_id, user_email, event_type, severity, fingerprint, summary, metadata)
           VALUES ($1, $2, 'device_change', 'medium', $3, $4, $5::jsonb)`,
          [
            userId,
            userEmail,
            fingerprint,
            "Sign-in from a different device/browser fingerprint",
            JSON.stringify({ previousSeen: true }),
          ]
        ).catch(() => {});
      }
    }

    await queryFn(
      `INSERT INTO activity_events (user_id, user_email, event_type, severity, fingerprint, summary, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [userId, userEmail, input.eventType, severity, fingerprint, summary, JSON.stringify(metadata)]
    );

    // Only run lightweight rule check on risk-relevant events (skip routine trade_settled noise)
    if (input.eventType !== "trade_settled") {
      const latestErr =
        input.eventType === "client_error" && typeof metadata.message === "string"
          ? metadata.message
          : null;
      await evaluateUserActivityRulesInDb(queryFn, userId, userEmail, latestErr);
    }
  } catch (err: any) {
    console.warn("[ActivityWatcher] Non-blocking write skipped:", err?.message || err);
  }
}

/**
 * Runs a lightweight deterministic scan across recent activity anomalies and overdue open trades.
 * Never mutates balances, trades, or commissions.
 */
export async function runDeterministicRiskScan(queryFn: NeonQueryFn): Promise<{
  flagsUpserted: number;
  stuckTradesDetected: number;
  usersChecked: number;
}> {
  let flagsUpserted = 0;
  let stuckTradesDetected = 0;
  const seenUsers = new Set<string>();

  // 1. Scan active users with risk-relevant events in the past 24 hours
  const activeUsers = await queryFn<{ user_id: string | null; user_email: string | null }>(
    `SELECT DISTINCT user_id, LOWER(user_email) AS user_email
       FROM activity_events
      WHERE created_at >= NOW() - INTERVAL '24 hours'
        AND event_type IN ('login_failed', 'two_fa_failed', 'device_change', 'withdrawal_requested', 'deposit_submitted', 'client_error')
      LIMIT 150`
  ).catch(() => []);

  for (const row of activeUsers) {
    const key = `${row.user_id || ""}:${row.user_email || ""}`;
    if (seenUsers.has(key)) continue;
    seenUsers.add(key);
    flagsUpserted += await evaluateUserActivityRulesInDb(
      queryFn,
      row.user_id || null,
      row.user_email || null
    );
  }

  // 2. Scan stuck / overdue unsettled trades (> 2 minutes past expiry) — read-only on trade_history
  const stuckRows = await queryFn<{
    user_id: string | null;
    user_email: string | null;
    cnt: string;
    trade_ids: string[];
  }>(
    `SELECT
       t.user_id::text AS user_id,
       NULL::text AS user_email,
       COUNT(*)::text AS cnt,
       ARRAY_AGG(t.id::text ORDER BY t.created_at DESC) AS trade_ids
     FROM trade_history t
     WHERE LOWER(COALESCE(t.status, '')) IN ('open', 'active', 'pending')
       AND t.created_at <= NOW() - INTERVAL '20 minutes'
     GROUP BY t.user_id
     LIMIT 50`
  ).catch(() => []);

  for (const st of stuckRows) {
    const cnt = Number(st.cnt || 0);
    if (cnt <= 0) continue;
    stuckTradesDetected += cnt;
    let email = st.user_email || null;
    if (!email && st.user_id) {
      const u = await queryFn<{ email: string }>(
        `SELECT email FROM user_profiles WHERE id::text = $1 LIMIT 1`,
        [st.user_id]
      ).catch(() => []);
      email = u[0]?.email || null;
    }
    const candidates = evaluateActivityRiskRules({
      userId: st.user_id || null,
      userEmail: email,
      stuckTradesCount: cnt,
      stuckTradeIds: Array.isArray(st.trade_ids) ? st.trade_ids.slice(0, 5) : [],
    });
    for (const cand of candidates) {
      await upsertOpenRiskFlag(queryFn, cand);
      flagsUpserted++;
    }
  }

  return {
    flagsUpserted,
    stuckTradesDetected,
    usersChecked: seenUsers.size,
  };
}

export async function listAdminActivityQueue(
  queryFn: NeonQueryFn,
  options: {
    statusFilter?: RiskFlagStatus | "all";
    includeRoutine?: boolean;
    limit?: number;
  } = {}
) {
  const safeLimit = Math.max(10, Math.min(200, Number(options.limit || 80)));
  const statusFilter = options.statusFilter || "all";
  const includeRoutine = Boolean(options.includeRoutine);

  const flagRows =
    statusFilter === "all"
      ? await queryFn<RiskFlagRecord>(
          `SELECT * FROM risk_flags ORDER BY updated_at DESC LIMIT $1`,
          [safeLimit]
        )
      : await queryFn<RiskFlagRecord>(
          `SELECT * FROM risk_flags WHERE status = $1 ORDER BY updated_at DESC LIMIT $2`,
          [statusFilter, safeLimit]
        );

  const normalizedFlags: RiskFlagRecord[] = flagRows.map((r: any) => ({
    ...r,
    id: String(r.id),
    user_id: r.user_id ? String(r.user_id) : null,
    user_email: r.user_email ? String(r.user_email) : null,
    evidence: r.evidence && typeof r.evidence === "object" ? r.evidence : {},
    suggested_action: (r.suggested_action || "inspect") as TriageAction,
    ai_recommended_action: r.ai_recommended_action || null,
    created_at: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
    resolved_at: r.resolved_at ? new Date(r.resolved_at).toISOString() : null,
    ai_triaged_at: r.ai_triaged_at ? new Date(r.ai_triaged_at).toISOString() : null,
  }));

  const sortedFlags = sortRiskFlagsByPriority(normalizedFlags);
  const flaggedUsers = groupFlaggedUsers(sortedFlags);

  const eventRows = await queryFn<ActivityEventRecord>(
    includeRoutine
      ? `SELECT * FROM activity_events ORDER BY created_at DESC LIMIT $1`
      : `SELECT * FROM activity_events
          WHERE event_type NOT IN ('login', 'trade_settled')
          ORDER BY created_at DESC
          LIMIT $1`,
    [safeLimit]
  );

  const normalizedEvents: ActivityEventRecord[] = eventRows
    .filter((e) => includeRoutine || !isRoutineActivityEvent(String(e.event_type)))
    .map((e: any) => ({
      ...e,
      id: String(e.id),
      user_id: e.user_id ? String(e.user_id) : null,
      user_email: e.user_email ? String(e.user_email) : null,
      metadata: e.metadata && typeof e.metadata === "object" ? e.metadata : {},
      created_at: e.created_at ? new Date(e.created_at).toISOString() : new Date().toISOString(),
    }));

  const countRows = await queryFn<{
    open_count: string;
    high_critical_count: string;
    stuck_trade_count: string;
    acknowledged_count: string;
  }>(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'open') AS open_count,
       COUNT(*) FILTER (WHERE status IN ('open', 'acknowledged') AND severity IN ('high', 'critical')) AS high_critical_count,
       COUNT(*) FILTER (WHERE status IN ('open', 'acknowledged') AND rule_code = 'stuck_trade') AS stuck_trade_count,
       COUNT(*) FILTER (WHERE status = 'acknowledged') AS acknowledged_count
     FROM risk_flags`
  ).catch(() => []);

  const c = countRows[0];
  return {
    flags: sortedFlags,
    flaggedUsers,
    events: normalizedEvents,
    counts: {
      openFlags: Number(c?.open_count || 0),
      highCritical: Number(c?.high_critical_count || 0),
      stuckTrades: Number(c?.stuck_trade_count || 0),
      acknowledged: Number(c?.acknowledged_count || 0),
      flaggedUsers: flaggedUsers.filter((u) => u.openCount > 0).length,
    },
  };
}

export async function updateRiskFlagStatus(
  queryFn: NeonQueryFn,
  input: {
    flagId: string;
    status: RiskFlagStatus;
    adminUserId?: string | null;
    adminEmail?: string | null;
  }
): Promise<RiskFlagRecord | null> {
  const isTerminal = input.status === "resolved" || input.status === "dismissed";
  const resolvedBy = isTerminal ? cleanText(input.adminEmail || input.adminUserId || "admin", 180) : null;

  const updated = await queryFn<RiskFlagRecord>(
    `UPDATE risk_flags
        SET status = $2,
            resolved_by = CASE WHEN $3::boolean THEN $4 ELSE NULL END,
            resolved_at = CASE WHEN $3::boolean THEN NOW() ELSE NULL END,
            updated_at = NOW()
      WHERE id::text = $1
      RETURNING *`,
    [input.flagId, input.status, isTerminal, resolvedBy]
  );

  if (updated.length === 0) return null;

  await queryFn(
    `INSERT INTO admin_audit_logs (admin_user_id, admin_email, action, target_user_id, summary, metadata)
     VALUES ($1, $2, 'RISK_FLAG_STATUS', $3, $4, $5::jsonb)`,
    [
      input.adminUserId || null,
      input.adminEmail || null,
      updated[0].user_id || updated[0].user_email || null,
      `Risk flag #${input.flagId} (${updated[0].rule_code}) marked ${input.status}`,
      JSON.stringify({ flagId: input.flagId, status: input.status, ruleCode: updated[0].rule_code }),
    ]
  ).catch(() => {});

  return {
    ...updated[0],
    id: String(updated[0].id),
  };
}
