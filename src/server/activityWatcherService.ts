import {
  computeViolationRiskScore,
  deriveEventSeverity,
  evaluateActivityRiskRules,
  evaluateTradePatternViolations,
  getWatcherCircuitBreakerState,
  groupFlaggedUsers,
  isRoutineActivityEvent,
  normalizeWatcherMode,
  parseEnvBooleanFlag,
  recordWatcherTransientServerError,
  resolveEnforcementPolicy,
  sanitizeEventMetadata,
  sortRiskFlagsByPriority,
  type ActivityEventRecord,
  type ActivityEventType,
  type EnforcementScope,
  type RiskFlagCandidate,
  type RiskFlagRecord,
  type RiskFlagSeverity,
  type RiskFlagStatus,
  type RiskRuleCode,
  type TriageAction,
  type WatcherAuditRecord,
  type WatcherCircuitBreakerState,
  type WatcherConfigRecord,
  type WatcherEnforcementMode,
  type WatcherEnforcementRecord,
} from "../utils/activityWatcher.ts";

export type NeonQueryFn = <T = Record<string, any>>(
  text: string,
  params?: any[]
) => Promise<T[]>;

export interface WatcherRuntimeEnv {
  WATCHER_MODE?: string;
  WATCHER_KILL_SWITCH?: string;
}

export interface RecordActivityEventInput {
  userId?: string | null;
  userEmail?: string | null;
  eventType: ActivityEventType;
  severity?: RiskFlagSeverity;
  fingerprint?: string | null;
  clientIp?: string | null;
  summary: string;
  metadata?: Record<string, unknown> | null;
  env?: WatcherRuntimeEnv;
}

function cleanText(val: unknown, maxLen: number): string {
  return String(val ?? "").trim().slice(0, maxLen);
}

function readRuntimeEnv(env?: WatcherRuntimeEnv): {
  defaultMode: WatcherEnforcementMode;
  envKillSwitch: boolean;
} {
  const procEnv =
    typeof process !== "undefined" && process?.env ? (process.env as Record<string, string | undefined>) : {};
  const rawMode = env?.WATCHER_MODE ?? procEnv.WATCHER_MODE ?? "FLAG_ONLY";
  const rawKill = env?.WATCHER_KILL_SWITCH ?? procEnv.WATCHER_KILL_SWITCH ?? "false";
  return {
    defaultMode: normalizeWatcherMode(rawMode),
    envKillSwitch: parseEnvBooleanFlag(rawKill),
  };
}

function buildTimeBucketKey(prefix: string, userRef: string, ruleCode: string, bucketMs = 15 * 60_000): string {
  const bucket = Math.floor(Date.now() / bucketMs);
  return `${prefix}:${cleanText(userRef, 96).toLowerCase()}:${ruleCode}:${bucket}`;
}

/**
 * Reads the persisted watcher configuration (FLAG_ONLY vs AUTO_BLOCK + kill_switch)
 * combined with environment kill-switch and transient-error circuit breaker.
 * Fail-safe: never throws into user routes.
 */
export async function getWatcherConfigSafe(
  queryFn: NeonQueryFn,
  env?: WatcherRuntimeEnv
): Promise<{
  config: WatcherConfigRecord;
  envKillSwitch: boolean;
  circuitBreaker: WatcherCircuitBreakerState;
  effectiveMode: WatcherEnforcementMode;
}> {
  const { defaultMode, envKillSwitch } = readRuntimeEnv(env);
  const circuitBreaker = getWatcherCircuitBreakerState();

  try {
    const rows = await queryFn<any>(
      `SELECT id, mode, kill_switch, updated_by, updated_at
         FROM watcher_config
        WHERE id = 'default'
        LIMIT 1`
    );
    const row = rows[0];
    const mode: WatcherEnforcementMode = row ? normalizeWatcherMode(row.mode) : defaultMode;
    const killSwitch = row ? Boolean(row.kill_switch) : false;
    const effectiveMode: WatcherEnforcementMode =
      killSwitch || envKillSwitch || circuitBreaker.tripped ? "FLAG_ONLY" : mode;

    return {
      config: {
        id: "default",
        mode,
        kill_switch: killSwitch,
        env_kill_switch: envKillSwitch,
        effective_mode: effectiveMode,
        updated_by: row?.updated_by ? String(row.updated_by) : null,
        updated_at: row?.updated_at
          ? new Date(row.updated_at).toISOString()
          : new Date().toISOString(),
      },
      envKillSwitch,
      circuitBreaker,
      effectiveMode,
    };
  } catch {
    return {
      config: {
        id: "default",
        mode: defaultMode,
        kill_switch: false,
        env_kill_switch: envKillSwitch,
        effective_mode: "FLAG_ONLY",
        updated_by: null,
        updated_at: new Date().toISOString(),
      },
      envKillSwitch,
      circuitBreaker,
      effectiveMode: "FLAG_ONLY",
    };
  }
}

export async function updateWatcherConfig(
  queryFn: NeonQueryFn,
  input: {
    mode?: WatcherEnforcementMode;
    killSwitch?: boolean;
    adminUserId?: string | null;
    adminEmail?: string | null;
    env?: WatcherRuntimeEnv;
  }
): Promise<WatcherConfigRecord> {
  const current = await getWatcherConfigSafe(queryFn, input.env);
  const nextMode = input.mode ? normalizeWatcherMode(input.mode) : current.config.mode;
  const nextKill =
    typeof input.killSwitch === "boolean" ? input.killSwitch : current.config.kill_switch;
  const actor = cleanText(input.adminEmail || input.adminUserId || "admin", 180);

  const rows = await queryFn<any>(
    `INSERT INTO watcher_config (id, mode, kill_switch, updated_by, updated_at)
     VALUES ('default', $1, $2, $3, NOW())
     ON CONFLICT (id) DO UPDATE
       SET mode = EXCLUDED.mode,
           kill_switch = EXCLUDED.kill_switch,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()
     RETURNING id, mode, kill_switch, updated_by, updated_at`,
    [nextMode, nextKill, actor]
  );

  const saved = rows[0] || {
    id: "default",
    mode: nextMode,
    kill_switch: nextKill,
    updated_by: actor,
    updated_at: new Date().toISOString(),
  };

  await appendWatcherAuditRecord(queryFn, {
    idempotencyKey: `config:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    userId: input.adminUserId || null,
    userEmail: input.adminEmail || null,
    ruleCode: "watcher_config_changed",
    severity: nextKill ? "high" : "low",
    riskScore: 0,
    mode: nextMode,
    enforcementAction: nextKill ? "kill_switch_enabled" : `mode_set_${nextMode.toLowerCase()}`,
    enforcementScope: null,
    summary: `Watcher config updated by ${actor}: mode=${nextMode}, kill_switch=${nextKill}`,
    evidence: {
      previousMode: current.config.mode,
      previousKillSwitch: current.config.kill_switch,
      nextMode,
      nextKillSwitch: nextKill,
    },
  }).catch(() => {});

  await queryFn(
    `INSERT INTO admin_audit_logs (admin_user_id, admin_email, action, target_user_id, summary, metadata)
     VALUES ($1, $2, 'WATCHER_CONFIG_UPDATE', NULL, $3, $4::jsonb)`,
    [
      input.adminUserId || null,
      input.adminEmail || null,
      `Activity Watcher set to ${nextMode} (kill_switch=${nextKill})`,
      JSON.stringify({ mode: nextMode, killSwitch: nextKill }),
    ]
  ).catch(() => {});

  const effectiveMode: WatcherEnforcementMode =
    Boolean(saved.kill_switch) || current.envKillSwitch || current.circuitBreaker.tripped
      ? "FLAG_ONLY"
      : normalizeWatcherMode(saved.mode);

  return {
    id: "default",
    mode: normalizeWatcherMode(saved.mode),
    kill_switch: Boolean(saved.kill_switch),
    env_kill_switch: current.envKillSwitch,
    effective_mode: effectiveMode,
    updated_by: saved.updated_by ? String(saved.updated_by) : actor,
    updated_at: saved.updated_at ? new Date(saved.updated_at).toISOString() : new Date().toISOString(),
  };
}

/**
 * Append-only immutable audit log insert (never updates or deletes rows).
 * Deduplicated via unique `idempotency_key`.
 */
export async function appendWatcherAuditRecord(
  queryFn: NeonQueryFn,
  input: {
    idempotencyKey: string;
    userId?: string | null;
    userEmail?: string | null;
    accountId?: string | null;
    ruleCode: string;
    severity: RiskFlagSeverity;
    riskScore: number;
    mode: WatcherEnforcementMode;
    enforcementAction: string;
    enforcementScope?: EnforcementScope | null;
    summary: string;
    evidence?: Record<string, unknown> | null;
  }
): Promise<void> {
  const safeKey = cleanText(input.idempotencyKey, 180);
  if (!safeKey) return;
  const safeEvidence = JSON.stringify(sanitizeEventMetadata(input.evidence || {}));

  await queryFn(
    `INSERT INTO watcher_audit_log (
       idempotency_key, user_id, user_email, account_id, rule_code,
       severity, risk_score, mode, enforcement_action, enforcement_scope,
       summary, evidence, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, NOW())
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [
      safeKey,
      input.userId ? cleanText(input.userId, 128) : null,
      input.userEmail ? cleanText(input.userEmail, 180).toLowerCase() : null,
      input.accountId ? cleanText(input.accountId, 128) : null,
      cleanText(input.ruleCode, 80),
      input.severity,
      Math.max(0, Math.min(100, Math.round(Number(input.riskScore || 0)))),
      normalizeWatcherMode(input.mode),
      cleanText(input.enforcementAction, 64),
      input.enforcementScope ? cleanText(input.enforcementScope, 32) : null,
      cleanText(input.summary, 480),
      safeEvidence,
    ]
  );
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

  const safeEvidence = JSON.stringify(
    sanitizeEventMetadata({
      ...(candidate.evidence || {}),
      riskScore:
        typeof candidate.riskScore === "number"
          ? candidate.riskScore
          : computeViolationRiskScore(candidate.ruleCode, candidate.severity),
      accountId: candidate.accountId || null,
    })
  );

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
 * Processes a confirmed violation candidate through the policy engine:
 * 1. Always pushes alert into `risk_flags` (Admin Panel queue)
 * 2. Always writes an immutable record into `watcher_audit_log`
 * 3. Only inserts an idempotent active block into `watcher_enforcements` when
 *    mode === 'AUTO_BLOCK', kill-switch is OFF, circuit breaker is healthy,
 *    and the rule passes auto-block eligibility.
 */
export async function applyConfirmedViolationSafe(
  queryFn: NeonQueryFn,
  candidate: RiskFlagCandidate,
  env?: WatcherRuntimeEnv
): Promise<{
  flagged: boolean;
  audited: boolean;
  enforced: boolean;
  scope: EnforcementScope;
  suppressionReason: string | null;
}> {
  const userId = candidate.userId ? cleanText(candidate.userId, 128) : null;
  const userEmail = candidate.userEmail ? cleanText(candidate.userEmail, 180).toLowerCase() : null;
  const accountId = candidate.accountId ? cleanText(candidate.accountId, 128) : null;

  const { config, envKillSwitch, circuitBreaker } = await getWatcherConfigSafe(queryFn, env);
  const decision = resolveEnforcementPolicy({
    ruleCode: candidate.ruleCode,
    severity: candidate.severity,
    mode: config.mode,
    killSwitch: config.kill_switch,
    envKillSwitch,
    circuitBreakerTripped: circuitBreaker.tripped,
    recommendedScope: candidate.recommendedScope,
    autoBlockEligible: candidate.autoBlockEligible,
  });

  const userRef = userId || userEmail || "anonymous";
  const baseIdempKey =
    candidate.idempotencyKey || buildTimeBucketKey("viol", userRef, candidate.ruleCode);

  let flagged = false;
  let audited = false;
  let enforced = false;

  try {
    await upsertOpenRiskFlag(queryFn, {
      ...candidate,
      riskScore: decision.riskScore,
      evidence: {
        ...(candidate.evidence || {}),
        enforcementDecision: decision.shouldAutoBlock ? "auto_blocked" : "flagged_only",
        suppressionReason: decision.suppressionReason,
        scope: decision.scope,
      },
    });
    flagged = true;
  } catch {
    flagged = false;
  }

  if (decision.shouldAutoBlock && (userId || userEmail)) {
    try {
      // Idempotently check for an existing active block of the same scope/rule before inserting
      const existingActive = await queryFn<{ id: string }>(
        `SELECT id
           FROM watcher_enforcements
          WHERE status = 'active'
            AND scope = $1
            AND rule_code = $2
            AND (
              ($3::text IS NOT NULL AND user_id = $3::text)
              OR ($4::text IS NOT NULL AND LOWER(user_email) = LOWER($4::text))
            )
            AND COALESCE(account_id, '') = COALESCE($5::text, '')
          LIMIT 1`,
        [decision.scope, candidate.ruleCode, userId, userEmail, accountId]
      );

      if (existingActive.length === 0) {
        const enfKey = `enf:${baseIdempKey}:${decision.scope}`;
        await queryFn(
          `INSERT INTO watcher_enforcements (
             idempotency_key, user_id, user_email, account_id, scope, status,
             rule_code, severity, risk_score, reason_internal, source_mode, created_at
           ) VALUES ($1, $2, $3, $4, $5, 'active', $6, $7, $8, $9, 'AUTO_BLOCK', NOW())
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            cleanText(enfKey, 180),
            userId,
            userEmail,
            accountId,
            decision.scope,
            candidate.ruleCode,
            candidate.severity,
            decision.riskScore,
            cleanText(`${candidate.title}: ${candidate.description}`, 420),
          ]
        );
      }
      enforced = true;
    } catch {
      enforced = false;
    }
  }

  try {
    await appendWatcherAuditRecord(queryFn, {
      idempotencyKey: `aud:${baseIdempKey}:${enforced ? "blocked" : "flagged"}`,
      userId,
      userEmail,
      accountId,
      ruleCode: candidate.ruleCode,
      severity: candidate.severity,
      riskScore: decision.riskScore,
      mode: decision.effectiveMode,
      enforcementAction: enforced
        ? `auto_block_${decision.scope}`
        : decision.suppressionReason
        ? `flagged_${decision.suppressionReason}`
        : "flagged",
      enforcementScope: enforced ? decision.scope : null,
      summary: candidate.description || candidate.title,
      evidence: {
        ...(candidate.evidence || {}),
        configuredMode: config.mode,
        killSwitch: config.kill_switch,
        envKillSwitch,
        circuitBreakerTripped: circuitBreaker.tripped,
        suppressionReason: decision.suppressionReason,
      },
    });
    audited = true;
  } catch {
    audited = false;
  }

  return {
    flagged,
    audited,
    enforced,
    scope: decision.scope,
    suppressionReason: decision.suppressionReason,
  };
}

/**
 * Server-side idempotent enforcement check executed before privileged trader actions
 * (`POST /api/trades` -> 'terminal', `POST /api/withdrawals` -> 'payout').
 *
 * Safety invariants:
 * - Respects DB + env Kill-Switch immediately (returns `{ blocked: false }`)
 * - Fail-open on transient DB errors (records circuit breaker error, never causes mass lockouts)
 * - Never exposes internal rule codes, risk scores, or flags to users
 */
export async function checkActiveWatcherEnforcement(
  queryFn: NeonQueryFn,
  input: {
    userId?: string | null;
    userEmail?: string | null;
    accountId?: string | null;
    requiredScope: "terminal" | "payout" | "account";
    env?: WatcherRuntimeEnv;
  }
): Promise<{
  blocked: boolean;
  enforcementId?: string;
  scope?: EnforcementScope;
}> {
  const userId = input.userId ? cleanText(input.userId, 128) : null;
  const userEmail = input.userEmail ? cleanText(input.userEmail, 180).toLowerCase() : null;
  const accountId = input.accountId ? cleanText(input.accountId, 128) : null;
  if (!userId && !userEmail) return { blocked: false };

  try {
    const { config, envKillSwitch } = await getWatcherConfigSafe(queryFn, input.env);
    if (config.kill_switch || envKillSwitch) {
      return { blocked: false };
    }

    const rows = await queryFn<{ id: string; scope: EnforcementScope }>(
      `SELECT id::text AS id, scope
         FROM watcher_enforcements
        WHERE status = 'active'
          AND (scope = 'account' OR scope = $3)
          AND (
            ($1::text IS NOT NULL AND user_id = $1::text)
            OR ($2::text IS NOT NULL AND LOWER(user_email) = LOWER($2::text))
          )
          AND (
            account_id IS NULL
            OR account_id = ''
            OR ($4::text IS NOT NULL AND account_id = $4::text)
          )
        ORDER BY created_at DESC
        LIMIT 1`,
      [userId, userEmail, input.requiredScope, accountId]
    );

    if (rows.length > 0) {
      return {
        blocked: true,
        enforcementId: String(rows[0].id),
        scope: rows[0].scope,
      };
    }
    return { blocked: false };
  } catch {
    recordWatcherTransientServerError();
    return { blocked: false };
  }
}

export async function releaseWatcherEnforcement(
  queryFn: NeonQueryFn,
  input: {
    enforcementId: string;
    adminUserId?: string | null;
    adminEmail?: string | null;
    note?: string | null;
  }
): Promise<WatcherEnforcementRecord | null> {
  const actor = cleanText(input.adminEmail || input.adminUserId || "admin", 180);
  const note = cleanText(input.note || "Released by admin", 240);

  const rows = await queryFn<any>(
    `UPDATE watcher_enforcements
        SET status = 'released',
            released_at = NOW(),
            released_by = $2,
            release_note = $3
      WHERE id::text = $1
        AND status = 'active'
      RETURNING *`,
    [cleanText(input.enforcementId, 64), actor, note]
  );

  if (rows.length === 0) return null;
  const r = rows[0];

  await appendWatcherAuditRecord(queryFn, {
    idempotencyKey: `release:${r.id}:${Date.now()}`,
    userId: r.user_id || null,
    userEmail: r.user_email || null,
    accountId: r.account_id || null,
    ruleCode: String(r.rule_code || "manual_release"),
    severity: "low",
    riskScore: 0,
    mode: "FLAG_ONLY",
    enforcementAction: "enforcement_released",
    enforcementScope: r.scope || null,
    summary: `Enforcement #${r.id} (${r.scope}) released by ${actor}: ${note}`,
    evidence: { enforcementId: String(r.id), releasedBy: actor, note },
  }).catch(() => {});

  await queryFn(
    `INSERT INTO admin_audit_logs (admin_user_id, admin_email, action, target_user_id, summary, metadata)
     VALUES ($1, $2, 'WATCHER_ENFORCEMENT_RELEASE', $3, $4, $5::jsonb)`,
    [
      input.adminUserId || null,
      input.adminEmail || null,
      r.user_id || r.user_email || null,
      `Released ${r.scope} enforcement #${r.id} (${r.rule_code})`,
      JSON.stringify({ enforcementId: String(r.id), scope: r.scope, ruleCode: r.rule_code, note }),
    ]
  ).catch(() => {});

  return {
    ...r,
    id: String(r.id),
    created_at: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    released_at: r.released_at ? new Date(r.released_at).toISOString() : new Date().toISOString(),
  };
}

/**
 * Evaluates lightweight SQL counters for a single user and processes triggered risk flags
 * through `applyConfirmedViolationSafe`.
 */
async function evaluateUserActivityRulesInDb(
  queryFn: NeonQueryFn,
  userId: string | null,
  userEmail: string | null,
  latestErrorMessage?: string | null,
  env?: WatcherRuntimeEnv
): Promise<number> {
  if (!userId && !userEmail) return 0;

  const rows = await queryFn<{
    failed_auth_15m: string;
    device_change_60m: string;
    distinct_ips_30m: string;
    withdrawals_30m: string;
    withdrawals_24h: string;
    deposits_30m: string;
    deposits_60m: string;
    trades_15m: string;
    client_errors_15m: string;
  }>(
    `SELECT
       COUNT(*) FILTER (WHERE event_type IN ('login_failed', 'two_fa_failed') AND created_at >= NOW() - INTERVAL '15 minutes') AS failed_auth_15m,
       COUNT(*) FILTER (WHERE event_type = 'device_change' AND created_at >= NOW() - INTERVAL '60 minutes') AS device_change_60m,
       COUNT(DISTINCT NULLIF(metadata->>'clientIp', '')) FILTER (WHERE created_at >= NOW() - INTERVAL '30 minutes') AS distinct_ips_30m,
       COUNT(*) FILTER (WHERE event_type = 'withdrawal_requested' AND created_at >= NOW() - INTERVAL '30 minutes') AS withdrawals_30m,
       COUNT(*) FILTER (WHERE event_type = 'withdrawal_requested' AND created_at >= NOW() - INTERVAL '24 hours') AS withdrawals_24h,
       COUNT(*) FILTER (WHERE event_type = 'deposit_submitted' AND created_at >= NOW() - INTERVAL '30 minutes') AS deposits_30m,
       COUNT(*) FILTER (WHERE event_type = 'deposit_submitted' AND created_at >= NOW() - INTERVAL '60 minutes') AS deposits_60m,
       COUNT(*) FILTER (WHERE event_type = 'trade_opened' AND created_at >= NOW() - INTERVAL '15 minutes') AS trades_15m,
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

  let splitPayoutCount24h = 0;
  let splitPayoutTotal24h = 0;
  if (Number(counts.withdrawals_24h || 0) >= 2 && userId) {
    const splitRows = await queryFn<{ cnt: string; total_amt: string }>(
      `SELECT COUNT(*)::text AS cnt, COALESCE(SUM(amount), 0)::text AS total_amt
         FROM withdrawals
        WHERE user_id = $1
          AND created_at >= NOW() - INTERVAL '24 hours'
          AND amount > 0
          AND amount < 3000`,
      [userId]
    ).catch(() => []);
    if (splitRows[0]) {
      splitPayoutCount24h = Number(splitRows[0].cnt || 0);
      splitPayoutTotal24h = Number(splitRows[0].total_amt || 0);
    }
  }

  const candidates = evaluateActivityRiskRules({
    userId,
    userEmail,
    failedAuthCount15m: Number(counts.failed_auth_15m || 0),
    deviceChangeCount60m: Number(counts.device_change_60m || 0),
    distinctIpCount30m: Number(counts.distinct_ips_30m || 0),
    withdrawalCount30m: Number(counts.withdrawals_30m || 0),
    withdrawalCount24h: Number(counts.withdrawals_24h || 0),
    depositCount30m: Number(counts.deposits_30m || 0),
    depositCount60m: Number(counts.deposits_60m || 0),
    tradeCount15m: Number(counts.trades_15m || 0),
    splitPayoutCount24h,
    splitPayoutTotal24h,
    clientErrorCount15m: Number(counts.client_errors_15m || 0),
    latestErrorMessage: latestErrorMessage || null,
  });

  for (const cand of candidates) {
    await applyConfirmedViolationSafe(queryFn, cand, env);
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
    const clientIp = input.clientIp ? cleanText(input.clientIp, 64) : null;
    const severity = input.severity || deriveEventSeverity(input.eventType);
    const summary = cleanText(input.summary, 280);
    const metadata = sanitizeEventMetadata({
      ...(input.metadata || {}),
      ...(clientIp ? { clientIp } : {}),
    });

    // Detect device_change / IP jump automatically on login
    if (input.eventType === "login" && (fingerprint || clientIp) && (userId || userEmail)) {
      const prev = await queryFn<{ fingerprint: string | null; prev_ip: string | null }>(
        `SELECT fingerprint, metadata->>'clientIp' AS prev_ip
           FROM activity_events
          WHERE event_type = 'login'
            AND (
              ($1::text IS NOT NULL AND user_id = $1::text)
              OR ($2::text IS NOT NULL AND LOWER(user_email) = LOWER($2::text))
            )
          ORDER BY created_at DESC
          LIMIT 1`,
        [userId, userEmail]
      ).catch(() => []);

      if (prev.length > 0 && fingerprint && prev[0].fingerprint && prev[0].fingerprint !== fingerprint) {
        await queryFn(
          `INSERT INTO activity_events (user_id, user_email, event_type, severity, fingerprint, summary, metadata)
           VALUES ($1, $2, 'device_change', 'medium', $3, $4, $5::jsonb)`,
          [
            userId,
            userEmail,
            fingerprint,
            "Sign-in from a different device/browser fingerprint",
            JSON.stringify({ previousSeen: true, ...(clientIp ? { clientIp } : {}) }),
          ]
        ).catch(() => {});
      }

      if (prev.length > 0 && clientIp && prev[0].prev_ip && prev[0].prev_ip !== clientIp) {
        await queryFn(
          `INSERT INTO activity_events (user_id, user_email, event_type, severity, fingerprint, summary, metadata)
           VALUES ($1, $2, 'ip_anomaly', 'medium', $3, $4, $5::jsonb)`,
          [
            userId,
            userEmail,
            fingerprint,
            "Session IP changed across sign-ins",
            JSON.stringify({ clientIp, previousIpChanged: true }),
          ]
        ).catch(() => {});
      }
    }

    await queryFn(
      `INSERT INTO activity_events (user_id, user_email, event_type, severity, fingerprint, summary, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [userId, userEmail, input.eventType, severity, fingerprint, summary, JSON.stringify(metadata)]
    );

    if (input.eventType !== "trade_settled" && input.eventType !== "trade_opened") {
      const latestErr =
        input.eventType === "client_error" && typeof metadata.message === "string"
          ? metadata.message
          : null;
      await evaluateUserActivityRulesInDb(queryFn, userId, userEmail, latestErr, input.env);
    }
  } catch (err: any) {
    console.warn("[ActivityWatcher] Non-blocking write skipped:", err?.message || err);
  }
}

/**
 * Invisible server-side trade execution monitor:
 * Inspects `< 30s` timing, Martingale stake escalation, Hedging opposite positions,
 * and IP anomalies without altering trade execution or exposing anything to the user.
 */
export async function monitorTradeExecutionSafe(
  queryFn: NeonQueryFn,
  input: {
    userId: string | null;
    userEmail: string | null;
    accountId: string;
    accountType: string;
    tradeId: string;
    asset: string;
    direction: "CALL" | "PUT" | string;
    stake: number;
    durationSeconds: number;
    clientIp?: string | null;
    fingerprint?: string | null;
    breachCodeFromLedger?: string | null;
    env?: WatcherRuntimeEnv;
  }
): Promise<void> {
  try {
    const userId = input.userId ? cleanText(input.userId, 128) : null;
    const userEmail = input.userEmail ? cleanText(input.userEmail, 180).toLowerCase() : null;
    const accountId = cleanText(input.accountId, 128);
    const accountType = cleanText(input.accountType, 32).toLowerCase();
    const asset = cleanText(input.asset, 48);
    const tradeId = cleanText(input.tradeId || `trd_${Date.now()}`, 96);

    // Record lightweight routine trade_opened event (carries clientIp for IP anomaly tracking)
    await recordActivityEventSafe(queryFn, {
      userId,
      userEmail,
      eventType: input.breachCodeFromLedger ? "rule_violation" : "trade_opened",
      fingerprint: input.fingerprint || null,
      clientIp: input.clientIp || null,
      summary: input.breachCodeFromLedger
        ? `Trade rule violation (${input.breachCodeFromLedger}) on ${asset} (${input.durationSeconds}s, $${input.stake})`
        : `Trade opened on ${asset} (${input.direction}, ${input.durationSeconds}s, $${input.stake})`,
      metadata: {
        tradeId,
        accountId,
        accountType,
        asset,
        direction: input.direction,
        stake: input.stake,
        durationSeconds: input.durationSeconds,
        breachCode: input.breachCodeFromLedger || null,
      },
      env: input.env,
    });

    // Skip heavy trade-pattern queries on demo sandbox accounts
    if (accountType === "demo") {
      return;
    }

    // Read-only lookup of concurrent open trades on same asset & recent closed trades for Martingale/Hedging checks
    const [activeSameAssetRows, recentClosedRows] = await Promise.all([
      queryFn<{ id: string; direction: string; stake_amount: string }>(
        `SELECT COALESCE(legacy_trade_id, id::text) AS id, direction, stake_amount::text AS stake_amount
           FROM trades
          WHERE account_id::text = $1
            AND UPPER(asset_symbol) = UPPER($2)
            AND LOWER(COALESCE(status, '')) IN ('open', 'active', 'pending')
            AND settled_at IS NULL
          LIMIT 10`,
        [accountId, asset]
      ).catch(() => []),
      queryFn<{ id: string; status: string; stake_amount: string; closed_at: string }>(
        `SELECT COALESCE(legacy_trade_id, id::text) AS id, status, stake_amount::text AS stake_amount,
                COALESCE(settled_at, closed_at, opened_at) AS closed_at
           FROM trades
          WHERE account_id::text = $1
            AND LOWER(COALESCE(status, '')) IN ('won', 'win', 'lost', 'loss', 'draw', 'tie', 'breached')
          ORDER BY COALESCE(settled_at, closed_at, opened_at) DESC
          LIMIT 5`,
        [accountId]
      ).catch(() => []),
    ]);

    const candidates = evaluateTradePatternViolations({
      userId,
      userEmail,
      accountId,
      accountType,
      tradeId,
      asset,
      direction: input.direction,
      stake: Number(input.stake || 0),
      durationSeconds: Number(input.durationSeconds || 0),
      activeSameAssetTrades: activeSameAssetRows.map((r) => ({
        id: String(r.id),
        direction: String(r.direction),
        stake: Number(r.stake_amount || 0),
      })),
      recentClosedTrades: recentClosedRows.map((r) => ({
        id: String(r.id),
        status: String(r.status),
        stake: Number(r.stake_amount || 0),
        closedAtMs: r.closed_at ? new Date(r.closed_at).getTime() : undefined,
      })),
    });

    for (const cand of candidates) {
      await applyConfirmedViolationSafe(queryFn, cand, input.env);
    }

    if (input.breachCodeFromLedger) {
      const upperCode = String(input.breachCodeFromLedger).trim().toUpperCase();
      const mappedRuleCode: RiskRuleCode =
        upperCode.includes("MIN_DURATION") || upperCode.includes("SUB_30")
          ? "sub_30s_trade_violation"
          : upperCode.includes("HEDG")
          ? "hedging_pattern"
          : upperCode.includes("MARTINGALE")
          ? "martingale_pattern"
          : upperCode.includes("RISK_LIMIT")
          ? "funded_risk_limit_violation"
          : upperCode.includes("SAME_ASSET")
          ? "funded_same_asset_limit"
          : upperCode.includes("MAX_LOSS")
          ? "max_loss_limit_12"
          : upperCode.includes("DRAWDOWN")
          ? "daily_drawdown_limit"
          : "funded_rule_violation";
      const alreadyCovered = candidates.some((c) => c.ruleCode === mappedRuleCode);
      if (!alreadyCovered) {
        const isDrawdownBreach =
          upperCode.includes("MAX_LOSS") || upperCode.includes("DRAWDOWN");
        await applyConfirmedViolationSafe(
          queryFn,
          {
            userId,
            userEmail,
            accountId,
            ruleCode: mappedRuleCode,
            severity: isDrawdownBreach ? "critical" : "high",
            title: `Funded Breach: ${upperCode}`,
            description: `Server ledger confirmed funded account rule breach (${upperCode}) on ${asset} (stake $${input.stake}, duration ${input.durationSeconds}s).`,
            evidence: {
              breachCode: upperCode,
              tradeId,
              accountId,
              accountType,
              asset,
              direction: input.direction,
              stake: input.stake,
              durationSeconds: input.durationSeconds,
              clientIp: input.clientIp || null,
            },
            suggestedAction: "hold",
            recommendedScope: "terminal",
            autoBlockEligible: false,
            idempotencyKey: `ledger_breach:${accountId}:${upperCode}:${tradeId}`,
          },
          input.env
        );
      }
    }

    // Also evaluate IP velocity if clientIp is present
    if (input.clientIp) {
      await evaluateUserActivityRulesInDb(queryFn, userId, userEmail, null, input.env);
    }
  } catch (err: any) {
    console.warn("[ActivityWatcher] Trade monitor skipped:", err?.message || err);
  }
}

/**
 * Runs a lightweight deterministic scan across recent activity anomalies and overdue open trades.
 * Never mutates balances, trades, or commissions.
 */
export async function runDeterministicRiskScan(
  queryFn: NeonQueryFn,
  env?: WatcherRuntimeEnv
): Promise<{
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
        AND event_type IN ('login_failed', 'two_fa_failed', 'device_change', 'ip_anomaly', 'withdrawal_requested', 'deposit_submitted', 'rule_violation', 'client_error')
      LIMIT 150`
  ).catch(() => []);

  for (const row of activeUsers) {
    const key = `${row.user_id || ""}:${row.user_email || ""}`;
    if (seenUsers.has(key)) continue;
    seenUsers.add(key);
    flagsUpserted += await evaluateUserActivityRulesInDb(
      queryFn,
      row.user_id || null,
      row.user_email || null,
      null,
      env
    );
  }

  // 2. Scan stuck / overdue unsettled trades (> 20 minutes old) — read-only on trade_history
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
      await applyConfirmedViolationSafe(queryFn, cand, env);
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
    env?: WatcherRuntimeEnv;
  } = {}
) {
  const safeLimit = Math.max(10, Math.min(200, Number(options.limit || 80)));
  const statusFilter = options.statusFilter || "all";
  const includeRoutine = Boolean(options.includeRoutine);

  const [flagRows, eventRows, countRows, watcherState, enforcementRows, auditRows] =
    await Promise.all([
      statusFilter === "all"
        ? queryFn<RiskFlagRecord>(
            `SELECT * FROM risk_flags ORDER BY updated_at DESC LIMIT $1`,
            [safeLimit]
          ).catch(() => [])
        : queryFn<RiskFlagRecord>(
            `SELECT * FROM risk_flags WHERE status = $1 ORDER BY updated_at DESC LIMIT $2`,
            [statusFilter, safeLimit]
          ).catch(() => []),
      queryFn<ActivityEventRecord>(
        includeRoutine
          ? `SELECT * FROM activity_events ORDER BY created_at DESC LIMIT $1`
          : `SELECT * FROM activity_events
              WHERE event_type NOT IN ('login', 'trade_opened', 'trade_settled')
              ORDER BY created_at DESC
              LIMIT $1`,
        [safeLimit]
      ).catch(() => []),
      queryFn<{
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
      ).catch(() => []),
      getWatcherConfigSafe(queryFn, options.env),
      queryFn<any>(
        `SELECT * FROM watcher_enforcements
          WHERE status = 'active'
          ORDER BY created_at DESC
          LIMIT 60`
      ).catch(() => []),
      queryFn<any>(
        `SELECT * FROM watcher_audit_log
          ORDER BY created_at DESC
          LIMIT 50`
      ).catch(() => []),
    ]);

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

  const activeEnforcements: WatcherEnforcementRecord[] = enforcementRows.map((e: any) => ({
    ...e,
    id: String(e.id),
    user_id: e.user_id ? String(e.user_id) : null,
    user_email: e.user_email ? String(e.user_email) : null,
    account_id: e.account_id ? String(e.account_id) : null,
    risk_score: Number(e.risk_score || 0),
    created_at: e.created_at ? new Date(e.created_at).toISOString() : new Date().toISOString(),
    released_at: e.released_at ? new Date(e.released_at).toISOString() : null,
  }));

  const recentAuditLogs: WatcherAuditRecord[] = auditRows.map((a: any) => ({
    ...a,
    id: String(a.id),
    user_id: a.user_id ? String(a.user_id) : null,
    user_email: a.user_email ? String(a.user_email) : null,
    account_id: a.account_id ? String(a.account_id) : null,
    risk_score: Number(a.risk_score || 0),
    evidence: a.evidence && typeof a.evidence === "object" ? a.evidence : {},
    created_at: a.created_at ? new Date(a.created_at).toISOString() : new Date().toISOString(),
  }));

  const c = countRows[0];
  return {
    flags: sortedFlags,
    flaggedUsers,
    events: normalizedEvents,
    config: watcherState.config,
    circuitBreaker: watcherState.circuitBreaker,
    activeEnforcements,
    recentAuditLogs,
    counts: {
      openFlags: Number(c?.open_count || 0),
      highCritical: Number(c?.high_critical_count || 0),
      stuckTrades: Number(c?.stuck_trade_count || 0),
      acknowledged: Number(c?.acknowledged_count || 0),
      flaggedUsers: flaggedUsers.filter((u) => u.openCount > 0).length,
      activeBlocks: activeEnforcements.length,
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
