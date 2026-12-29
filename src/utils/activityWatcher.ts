export type ActivityEventType =
  | 'login'
  | 'login_failed'
  | 'device_change'
  | 'ip_anomaly'
  | 'two_fa_failed'
  | 'deposit_submitted'
  | 'withdrawal_requested'
  | 'funded_purchased'
  | 'trade_opened'
  | 'trade_settled'
  | 'rule_violation'
  | 'client_error';

export type RiskFlagSeverity = 'low' | 'medium' | 'high' | 'critical';
export type RiskFlagStatus = 'open' | 'acknowledged' | 'resolved' | 'dismissed';
export type TriageAction = 'approve' | 'hold' | 'inspect';

export type WatcherEnforcementMode = 'FLAG_ONLY' | 'AUTO_BLOCK';
export type EnforcementScope = 'account' | 'terminal' | 'payout';
export type EnforcementStatus = 'active' | 'released';

export type RiskRuleCode =
  | 'repeated_failed_auth'
  | 'device_change_burst'
  | 'session_ip_anomaly'
  | 'rapid_payout_requests'
  | 'aml_deposit_withdrawal_layering'
  | 'aml_split_payout_structuring'
  | 'aml_velocity_anomaly'
  | 'sub_30s_trade_violation'
  | 'martingale_pattern'
  | 'hedging_pattern'
  | 'funded_risk_limit_violation'
  | 'funded_same_asset_limit'
  | 'max_loss_limit_12'
  | 'daily_drawdown_limit'
  | 'funded_rule_violation'
  | 'stuck_trade'
  | 'repeated_client_errors'
  | 'high_frequency_deposits';

/**
 * Neutral user-facing message returned ONLY when an active server-side block
 * rejects an action. Never discloses watcher state, risk scores, internal rules,
 * or admin flags.
 */
export const NEUTRAL_USER_RESTRICTION_MESSAGE =
  'This action is temporarily restricted while your account is under review. Please contact support.';

export interface ActivityEventRecord {
  id: string;
  user_id: string | null;
  user_email: string | null;
  event_type: ActivityEventType;
  severity: RiskFlagSeverity;
  fingerprint: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface RiskFlagRecord {
  id: string;
  user_id: string | null;
  user_email: string | null;
  rule_code: RiskRuleCode | string;
  severity: RiskFlagSeverity;
  status: RiskFlagStatus;
  title: string;
  description: string;
  evidence: Record<string, unknown>;
  suggested_action: TriageAction;
  ai_summary: string | null;
  ai_recommended_action: TriageAction | null;
  ai_triaged_at: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WatcherConfigRecord {
  id: string;
  mode: WatcherEnforcementMode;
  kill_switch: boolean;
  env_kill_switch?: boolean;
  effective_mode?: WatcherEnforcementMode;
  updated_by: string | null;
  updated_at: string;
}

export interface WatcherEnforcementRecord {
  id: string;
  idempotency_key: string;
  user_id: string | null;
  user_email: string | null;
  account_id: string | null;
  scope: EnforcementScope;
  status: EnforcementStatus;
  rule_code: RiskRuleCode | string;
  severity: RiskFlagSeverity;
  risk_score: number;
  reason_internal: string;
  source_mode: WatcherEnforcementMode;
  created_at: string;
  released_at: string | null;
  released_by: string | null;
  release_note: string | null;
}

export interface WatcherAuditRecord {
  id: string;
  idempotency_key: string;
  user_id: string | null;
  user_email: string | null;
  account_id: string | null;
  rule_code: string;
  severity: RiskFlagSeverity;
  risk_score: number;
  mode: WatcherEnforcementMode;
  enforcement_action: string;
  enforcement_scope: string | null;
  summary: string;
  evidence: Record<string, unknown>;
  created_at: string;
}

export interface WatcherCircuitBreakerState {
  tripped: boolean;
  recentTransientErrors: number;
  threshold: number;
  windowMs: number;
  lastErrorAt: string | null;
}

export interface FlaggedUserSummary {
  userKey: string;
  userId: string | null;
  userEmail: string | null;
  highestSeverity: RiskFlagSeverity;
  openCount: number;
  totalFlags: number;
  suggestedAction: TriageAction;
  latestFlagAt: string;
  ruleCodes: string[];
}

export interface RiskFlagCandidate {
  userId: string | null;
  userEmail: string | null;
  accountId?: string | null;
  ruleCode: RiskRuleCode;
  severity: RiskFlagSeverity;
  title: string;
  description: string;
  evidence: Record<string, unknown>;
  suggestedAction: TriageAction;
  riskScore?: number;
  recommendedScope?: EnforcementScope;
  autoBlockEligible?: boolean;
  idempotencyKey?: string;
}

export interface AiTriageFlagItem {
  flagId: string;
  recommendedAction: TriageAction;
  summary: string;
}

export interface AiTriageResult {
  overview: string;
  items: AiTriageFlagItem[];
  generatedAt: string;
  model: string;
}

export const ACTIVITY_WATCHER_SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS activity_events (
    id BIGSERIAL PRIMARY KEY,
    user_id TEXT,
    user_email TEXT,
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'low',
    fingerprint TEXT,
    summary TEXT NOT NULL DEFAULT '',
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_activity_events_created ON activity_events (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_activity_events_user_type_created ON activity_events (user_id, event_type, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_activity_events_email_type_created ON activity_events (user_email, event_type, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS risk_flags (
    id BIGSERIAL PRIMARY KEY,
    user_id TEXT,
    user_email TEXT,
    rule_code TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'medium',
    status TEXT NOT NULL DEFAULT 'open',
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
    suggested_action TEXT NOT NULL DEFAULT 'inspect',
    ai_summary TEXT,
    ai_recommended_action TEXT,
    ai_triaged_at TIMESTAMPTZ,
    resolved_by TEXT,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_risk_flags_status_updated ON risk_flags (status, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_risk_flags_user_rule ON risk_flags (user_id, rule_code, status)`,
  `CREATE INDEX IF NOT EXISTS idx_risk_flags_email_rule ON risk_flags (user_email, rule_code, status)`,
  `CREATE TABLE IF NOT EXISTS watcher_config (
    id TEXT PRIMARY KEY DEFAULT 'default',
    mode TEXT NOT NULL DEFAULT 'FLAG_ONLY',
    kill_switch BOOLEAN NOT NULL DEFAULT FALSE,
    updated_by TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `INSERT INTO watcher_config (id, mode, kill_switch)
   VALUES ('default', 'FLAG_ONLY', FALSE)
   ON CONFLICT (id) DO NOTHING`,
  `CREATE TABLE IF NOT EXISTS watcher_enforcements (
    id BIGSERIAL PRIMARY KEY,
    idempotency_key TEXT UNIQUE NOT NULL,
    user_id TEXT,
    user_email TEXT,
    account_id TEXT,
    scope TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    rule_code TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'high',
    risk_score INT NOT NULL DEFAULT 0,
    reason_internal TEXT NOT NULL DEFAULT '',
    source_mode TEXT NOT NULL DEFAULT 'AUTO_BLOCK',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    released_at TIMESTAMPTZ,
    released_by TEXT,
    release_note TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_watcher_enforcements_user_active ON watcher_enforcements (user_id, status, scope)`,
  `CREATE INDEX IF NOT EXISTS idx_watcher_enforcements_email_active ON watcher_enforcements (LOWER(user_email), status, scope)`,
  `CREATE INDEX IF NOT EXISTS idx_watcher_enforcements_account_active ON watcher_enforcements (account_id, status, scope)`,
  `CREATE TABLE IF NOT EXISTS watcher_audit_log (
    id BIGSERIAL PRIMARY KEY,
    idempotency_key TEXT UNIQUE NOT NULL,
    user_id TEXT,
    user_email TEXT,
    account_id TEXT,
    rule_code TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'medium',
    risk_score INT NOT NULL DEFAULT 0,
    mode TEXT NOT NULL DEFAULT 'FLAG_ONLY',
    enforcement_action TEXT NOT NULL DEFAULT 'flagged',
    enforcement_scope TEXT,
    summary TEXT NOT NULL DEFAULT '',
    evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_watcher_audit_log_created ON watcher_audit_log (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_watcher_audit_log_user ON watcher_audit_log (user_id, created_at DESC)`,
];

const SENSITIVE_META_KEY_RE =
  /(password|passhash|hash|secret|token|authorization|cookie|api[_-]?key|totp|otp|private|cvv|card|seed|mnemonic)/i;

const SEVERITY_RANK: Record<RiskFlagSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const ACTION_RANK: Record<TriageAction, number> = {
  hold: 3,
  inspect: 2,
  approve: 1,
};

const ROUTINE_EVENT_TYPES = new Set<string>(['login', 'trade_opened', 'trade_settled']);

// ---------------------------------------------------------------------------
// Transient-Error Circuit Breaker (prevents mass-banning during 500/auth glitches)
// ---------------------------------------------------------------------------
const CIRCUIT_BREAKER_WINDOW_MS = 60_000;
const CIRCUIT_BREAKER_THRESHOLD = 5;
const transientErrorTimestamps: number[] = [];

function pruneTransientErrors(nowMs: number): void {
  const cutoff = nowMs - CIRCUIT_BREAKER_WINDOW_MS;
  while (transientErrorTimestamps.length > 0 && transientErrorTimestamps[0] < cutoff) {
    transientErrorTimestamps.shift();
  }
}

export function recordWatcherTransientServerError(nowMs: number = Date.now()): WatcherCircuitBreakerState {
  pruneTransientErrors(nowMs);
  transientErrorTimestamps.push(nowMs);
  if (transientErrorTimestamps.length > 100) {
    transientErrorTimestamps.splice(0, transientErrorTimestamps.length - 100);
  }
  return getWatcherCircuitBreakerState(nowMs);
}

export function getWatcherCircuitBreakerState(nowMs: number = Date.now()): WatcherCircuitBreakerState {
  pruneTransientErrors(nowMs);
  const count = transientErrorTimestamps.length;
  const lastTs = count > 0 ? transientErrorTimestamps[count - 1] : null;
  return {
    tripped: count >= CIRCUIT_BREAKER_THRESHOLD,
    recentTransientErrors: count,
    threshold: CIRCUIT_BREAKER_THRESHOLD,
    windowMs: CIRCUIT_BREAKER_WINDOW_MS,
    lastErrorAt: lastTs ? new Date(lastTs).toISOString() : null,
  };
}

export function resetWatcherCircuitBreakerForTests(): void {
  transientErrorTimestamps.length = 0;
}

export function normalizeWatcherMode(raw: unknown): WatcherEnforcementMode {
  const s = String(raw || '').trim().toUpperCase();
  return s === 'AUTO_BLOCK' ? 'AUTO_BLOCK' : 'FLAG_ONLY';
}

export function parseEnvBooleanFlag(raw: unknown): boolean {
  const s = String(raw || '').trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'on';
}

export function isRoutineActivityEvent(eventType: string): boolean {
  return ROUTINE_EVENT_TYPES.has(String(eventType || '').trim().toLowerCase());
}

/**
 * Strips secrets/credentials and bounds string/array sizes before storing metadata
 * in Neon PostgreSQL or passing context to AI triage.
 */
export function sanitizeEventMetadata(
  raw: Record<string, unknown> | null | undefined,
  maxDepth = 2
): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};

  const cleanValue = (val: unknown, depth: number): unknown => {
    if (val === null || val === undefined) return null;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return Number.isFinite(val) ? val : null;
    if (typeof val === 'string') return val.slice(0, 240);
    if (depth >= maxDepth) return '[truncated]';
    if (Array.isArray(val)) {
      return val.slice(0, 10).map((item) => cleanValue(item, depth + 1));
    }
    if (typeof val === 'object') {
      const out: Record<string, unknown> = {};
      let keys = 0;
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (keys >= 16) break;
        if (SENSITIVE_META_KEY_RE.test(k)) continue;
        out[k.slice(0, 48)] = cleanValue(v, depth + 1);
        keys++;
      }
      return out;
    }
    return String(val).slice(0, 120);
  };

  return cleanValue(raw, 0) as Record<string, unknown>;
}

export function normalizeUserKey(userId?: string | null, userEmail?: string | null): string {
  const id = String(userId || '').trim();
  if (id) return `uid:${id}`;
  const email = String(userEmail || '').trim().toLowerCase();
  if (email) return `email:${email}`;
  return 'unknown';
}

export function deriveEventSeverity(eventType: ActivityEventType): RiskFlagSeverity {
  switch (eventType) {
    case 'rule_violation':
    case 'ip_anomaly':
      return 'high';
    case 'two_fa_failed':
    case 'login_failed':
    case 'device_change':
    case 'client_error':
    case 'withdrawal_requested':
      return 'medium';
    case 'deposit_submitted':
    case 'funded_purchased':
    case 'trade_opened':
    case 'trade_settled':
    case 'login':
    default:
      return 'low';
  }
}

export function computeViolationRiskScore(
  ruleCode: RiskRuleCode | string,
  severity: RiskFlagSeverity
): number {
  const baseByRule: Record<string, number> = {
    sub_30s_trade_violation: 82,
    martingale_pattern: 85,
    hedging_pattern: 88,
    aml_deposit_withdrawal_layering: 84,
    aml_split_payout_structuring: 86,
    aml_velocity_anomaly: 76,
    rapid_payout_requests: 78,
    session_ip_anomaly: 80,
    repeated_failed_auth: 72,
    device_change_burst: 52,
    stuck_trade: 45,
    repeated_client_errors: 35,
    high_frequency_deposits: 25,
  };
  const sevAdjust: Record<RiskFlagSeverity, number> = {
    critical: 12,
    high: 5,
    medium: 0,
    low: -10,
  };
  const base = baseByRule[String(ruleCode)] ?? 50;
  return Math.max(5, Math.min(100, base + (sevAdjust[severity] ?? 0)));
}

export interface EnforcementPolicyDecision {
  shouldAudit: boolean;
  shouldFlag: boolean;
  shouldAutoBlock: boolean;
  effectiveMode: WatcherEnforcementMode;
  scope: EnforcementScope;
  riskScore: number;
  suppressionReason: string | null;
}

const AUTO_BLOCK_ELIGIBLE_RULES = new Set<string>([
  'sub_30s_trade_violation',
  'martingale_pattern',
  'hedging_pattern',
  'aml_deposit_withdrawal_layering',
  'aml_split_payout_structuring',
  'aml_velocity_anomaly',
  'rapid_payout_requests',
  'session_ip_anomaly',
  'repeated_failed_auth',
]);

export function resolveEnforcementScopeForRule(ruleCode: RiskRuleCode | string): EnforcementScope {
  switch (String(ruleCode)) {
    case 'sub_30s_trade_violation':
    case 'martingale_pattern':
    case 'hedging_pattern':
      return 'terminal';
    case 'rapid_payout_requests':
    case 'aml_deposit_withdrawal_layering':
    case 'aml_split_payout_structuring':
    case 'aml_velocity_anomaly':
      return 'payout';
    case 'session_ip_anomaly':
    case 'repeated_failed_auth':
    default:
      return 'account';
  }
}

/**
 * Pure server-side enforcement policy resolver.
 * Guarantees that FLAG_ONLY mode, kill-switch, transient-error circuit breaker,
 * or non-high-confidence rules NEVER trigger automated user blocks.
 */
export function resolveEnforcementPolicy(input: {
  ruleCode: RiskRuleCode | string;
  severity: RiskFlagSeverity;
  mode: WatcherEnforcementMode;
  killSwitch: boolean;
  envKillSwitch?: boolean;
  circuitBreakerTripped?: boolean;
  recommendedScope?: EnforcementScope;
  autoBlockEligible?: boolean;
}): EnforcementPolicyDecision {
  const scope = input.recommendedScope || resolveEnforcementScopeForRule(input.ruleCode);
  const riskScore = computeViolationRiskScore(input.ruleCode, input.severity);
  const ruleEligible =
    typeof input.autoBlockEligible === 'boolean'
      ? input.autoBlockEligible
      : AUTO_BLOCK_ELIGIBLE_RULES.has(String(input.ruleCode)) &&
        (input.severity === 'critical' ||
          (input.severity === 'high' && String(input.ruleCode) !== 'repeated_failed_auth'));

  if (input.killSwitch || input.envKillSwitch) {
    return {
      shouldAudit: true,
      shouldFlag: true,
      shouldAutoBlock: false,
      effectiveMode: 'FLAG_ONLY',
      scope,
      riskScore,
      suppressionReason: 'kill_switch_enabled',
    };
  }

  if (input.circuitBreakerTripped) {
    return {
      shouldAudit: true,
      shouldFlag: true,
      shouldAutoBlock: false,
      effectiveMode: 'FLAG_ONLY',
      scope,
      riskScore,
      suppressionReason: 'transient_error_circuit_breaker',
    };
  }

  if (input.mode !== 'AUTO_BLOCK') {
    return {
      shouldAudit: true,
      shouldFlag: true,
      shouldAutoBlock: false,
      effectiveMode: 'FLAG_ONLY',
      scope,
      riskScore,
      suppressionReason: 'flag_only_mode',
    };
  }

  if (!ruleEligible) {
    return {
      shouldAudit: true,
      shouldFlag: true,
      shouldAutoBlock: false,
      effectiveMode: 'AUTO_BLOCK',
      scope,
      riskScore,
      suppressionReason: 'rule_below_auto_block_threshold',
    };
  }

  return {
    shouldAudit: true,
    shouldFlag: true,
    shouldAutoBlock: true,
    effectiveMode: 'AUTO_BLOCK',
    scope,
    riskScore,
    suppressionReason: null,
  };
}

/**
 * Pure deterministic trade pattern detector for server-side hooks:
 * - Sub-30s execution violations on funded accounts
 * - Martingale escalation after recent losses
 * - Concurrent opposite-direction hedging on the same asset/account
 */
export interface TradePatternCheckInput {
  userId: string | null;
  userEmail: string | null;
  accountId: string;
  accountType: string;
  tradeId: string;
  asset: string;
  direction: 'CALL' | 'PUT' | string;
  stake: number;
  durationSeconds: number;
  activeSameAssetTrades: Array<{
    id?: string;
    direction: string;
    stake?: number;
  }>;
  recentClosedTrades: Array<{
    id?: string;
    status: string;
    stake: number;
    closedAtMs?: number;
  }>;
}

export function evaluateTradePatternViolations(
  input: TradePatternCheckInput
): RiskFlagCandidate[] {
  const flags: RiskFlagCandidate[] = [];
  const userId = input.userId ? String(input.userId).trim() : null;
  const userEmail = input.userEmail ? String(input.userEmail).trim().toLowerCase() : null;
  const accountType = String(input.accountType || '').trim().toLowerCase();
  const isFunded = accountType === 'live_funded' || accountType === 'funded';
  const dir = String(input.direction || '').trim().toUpperCase() === 'PUT' ? 'PUT' : 'CALL';
  const stake = Number(input.stake || 0);
  const durationSeconds = Number(input.durationSeconds || 0);

  // Skip demo sandbox accounts for hard trading-rule enforcement
  if (accountType === 'demo') {
    return flags;
  }

  // 1. Sub-30s trade duration violation (strictly prohibited on funded accounts)
  if (isFunded && durationSeconds > 0 && durationSeconds < 30) {
    flags.push({
      userId,
      userEmail,
      accountId: input.accountId,
      ruleCode: 'sub_30s_trade_violation',
      severity: 'critical',
      title: 'Funded sub-30s trade duration violation',
      description: `Funded account ${input.accountId} executed a ${durationSeconds}s trade on ${input.asset} (< 30s minimum).`,
      evidence: {
        tradeId: input.tradeId,
        accountId: input.accountId,
        accountType,
        asset: input.asset,
        durationSeconds,
        stake,
      },
      suggestedAction: 'hold',
      riskScore: computeViolationRiskScore('sub_30s_trade_violation', 'critical'),
      recommendedScope: 'terminal',
      autoBlockEligible: true,
      idempotencyKey: `sub30:${input.accountId}:${input.tradeId}`,
    });
  }

  // 2. Hedging pattern: simultaneous opposite direction on same asset/account
  const opposingOpen = (input.activeSameAssetTrades || []).filter((t) => {
    if (t.id && String(t.id) === String(input.tradeId)) return false;
    const otherDir = String(t.direction || '').trim().toUpperCase() === 'PUT' ? 'PUT' : 'CALL';
    return otherDir !== dir;
  });
  if (opposingOpen.length > 0) {
    flags.push({
      userId,
      userEmail,
      accountId: input.accountId,
      ruleCode: 'hedging_pattern',
      severity: isFunded ? 'critical' : 'high',
      title: 'Simultaneous hedging pattern detected',
      description: `Opposing ${dir} trade opened on ${input.asset} while ${opposingOpen.length} opposite position(s) remain active on ${input.accountId}.`,
      evidence: {
        tradeId: input.tradeId,
        accountId: input.accountId,
        accountType,
        asset: input.asset,
        direction: dir,
        opposingTradeIds: opposingOpen.map((o) => String(o.id || '')).filter(Boolean).slice(0, 5),
      },
      suggestedAction: 'hold',
      riskScore: computeViolationRiskScore('hedging_pattern', isFunded ? 'critical' : 'high'),
      recommendedScope: 'terminal',
      autoBlockEligible: isFunded,
      idempotencyKey: `hedge:${input.accountId}:${input.tradeId}`,
    });
  }

  // 3. Martingale pattern: stake escalation >= 1.85x immediately after recent loss(es)
  const closed = Array.isArray(input.recentClosedTrades) ? input.recentClosedTrades : [];
  if (stake > 0 && closed.length > 0) {
    const mostRecent = closed[0];
    const recentStatus = String(mostRecent.status || '').trim().toLowerCase();
    const isMostRecentLoss = recentStatus === 'lost' || recentStatus === 'loss';
    const prevStake = Number(mostRecent.stake || 0);
    if (isMostRecentLoss && prevStake > 0) {
      const ratio = stake / prevStake;
      // Count consecutive escalating losses for multi-step Martingale confidence
      let consecutiveEscalations = ratio >= 1.85 ? 1 : 0;
      if (consecutiveEscalations === 1 && closed.length >= 2) {
        const secondPrev = closed[1];
        const secondStatus = String(secondPrev.status || '').trim().toLowerCase();
        const secondStake = Number(secondPrev.stake || 0);
        if (
          (secondStatus === 'lost' || secondStatus === 'loss') &&
          secondStake > 0 &&
          prevStake / secondStake >= 1.85
        ) {
          consecutiveEscalations = 2;
        }
      }

      if (ratio >= 1.85 && (isFunded || consecutiveEscalations >= 2)) {
        const severity: RiskFlagSeverity =
          isFunded || consecutiveEscalations >= 2 ? 'critical' : 'high';
        flags.push({
          userId,
          userEmail,
          accountId: input.accountId,
          ruleCode: 'martingale_pattern',
          severity,
          title: 'Martingale stake escalation detected',
          description: `Stake escalated ${ratio.toFixed(2)}x ($${prevStake.toFixed(2)} -> $${stake.toFixed(2)}) immediately after a losing trade on ${input.accountId}.`,
          evidence: {
            tradeId: input.tradeId,
            accountId: input.accountId,
            accountType,
            previousStake: prevStake,
            currentStake: stake,
            ratio: Number(ratio.toFixed(2)),
            consecutiveEscalations,
          },
          suggestedAction: 'hold',
          riskScore: computeViolationRiskScore('martingale_pattern', severity),
          recommendedScope: 'terminal',
          autoBlockEligible: isFunded || consecutiveEscalations >= 2,
          idempotencyKey: `martingale:${input.accountId}:${input.tradeId}`,
        });
      }
    }
  }

  return flags;
}

export interface ActivityRuleSnapshot {
  userId: string | null;
  userEmail: string | null;
  failedAuthCount15m?: number;
  deviceChangeCount60m?: number;
  distinctIpCount30m?: number;
  withdrawalCount30m?: number;
  withdrawalCount24h?: number;
  depositCount30m?: number;
  depositCount60m?: number;
  tradeCount15m?: number;
  splitPayoutCount24h?: number;
  splitPayoutTotal24h?: number;
  clientErrorCount15m?: number;
  stuckTradesCount?: number;
  stuckTradeIds?: string[];
  latestErrorMessage?: string | null;
}

/**
 * Pure deterministic rule evaluator. Never touches money, balances, or settlement math.
 * Returns zero or more risk flag candidates for a single user snapshot.
 */
export function evaluateActivityRiskRules(snapshot: ActivityRuleSnapshot): RiskFlagCandidate[] {
  const flags: RiskFlagCandidate[] = [];
  const userId = snapshot.userId ? String(snapshot.userId).trim() : null;
  const userEmail = snapshot.userEmail ? String(snapshot.userEmail).trim().toLowerCase() : null;

  const failedAuth = Number(snapshot.failedAuthCount15m || 0);
  if (failedAuth >= 3) {
    const severity: RiskFlagSeverity = failedAuth >= 6 ? 'critical' : 'high';
    flags.push({
      userId,
      userEmail,
      ruleCode: 'repeated_failed_auth',
      severity,
      title: 'Repeated failed login / 2FA attempts',
      description: `${failedAuth} failed authentication or 2FA checks recorded in the last 15 minutes.`,
      evidence: { failedAuthCount15m: failedAuth },
      suggestedAction: 'hold',
      riskScore: computeViolationRiskScore('repeated_failed_auth', severity),
      recommendedScope: 'account',
      autoBlockEligible: severity === 'critical',
    });
  }

  const deviceChanges = Number(snapshot.deviceChangeCount60m || 0);
  if (deviceChanges >= 2) {
    const severity: RiskFlagSeverity = deviceChanges >= 4 ? 'high' : 'medium';
    flags.push({
      userId,
      userEmail,
      ruleCode: 'device_change_burst',
      severity,
      title: 'Multiple device changes detected',
      description: `${deviceChanges} device fingerprint changes occurred within 60 minutes.`,
      evidence: { deviceChangeCount60m: deviceChanges },
      suggestedAction: 'inspect',
      riskScore: computeViolationRiskScore('device_change_burst', severity),
      recommendedScope: 'account',
      autoBlockEligible: false,
    });
  }

  const distinctIps = Number(snapshot.distinctIpCount30m || 0);
  if (distinctIps >= 3) {
    const severity: RiskFlagSeverity = distinctIps >= 5 ? 'critical' : 'high';
    flags.push({
      userId,
      userEmail,
      ruleCode: 'session_ip_anomaly',
      severity,
      title: 'Session / IP hopping anomaly detected',
      description: `${distinctIps} distinct client IP addresses observed for this account within 30 minutes.`,
      evidence: { distinctIpCount30m: distinctIps },
      suggestedAction: 'hold',
      riskScore: computeViolationRiskScore('session_ip_anomaly', severity),
      recommendedScope: 'payout',
      autoBlockEligible: true,
    });
  }

  const wd30m = Number(snapshot.withdrawalCount30m || 0);
  const wd24h = Number(snapshot.withdrawalCount24h || 0);
  if (wd30m >= 2 || wd24h >= 3) {
    const severity: RiskFlagSeverity = wd30m >= 3 || wd24h >= 5 ? 'critical' : 'high';
    flags.push({
      userId,
      userEmail,
      ruleCode: 'rapid_payout_requests',
      severity,
      title: 'Rapid withdrawal request velocity',
      description:
        wd30m >= 2
          ? `${wd30m} withdrawal requests submitted within 30 minutes.`
          : `${wd24h} withdrawal requests submitted within 24 hours.`,
      evidence: { withdrawalCount30m: wd30m, withdrawalCount24h: wd24h },
      suggestedAction: 'hold',
      riskScore: computeViolationRiskScore('rapid_payout_requests', severity),
      recommendedScope: 'payout',
      autoBlockEligible: true,
    });
  }

  const stuckCount = Number(snapshot.stuckTradesCount || 0);
  if (stuckCount >= 1) {
    const severity: RiskFlagSeverity = stuckCount >= 3 ? 'high' : 'medium';
    flags.push({
      userId,
      userEmail,
      ruleCode: 'stuck_trade',
      severity,
      title: 'Overdue unsettled trade detected',
      description: `${stuckCount} trade(s) remain open more than 2 minutes past expiry.`,
      evidence: {
        stuckTradesCount: stuckCount,
        tradeIds: (snapshot.stuckTradeIds || []).slice(0, 5),
      },
      suggestedAction: 'inspect',
      riskScore: computeViolationRiskScore('stuck_trade', severity),
      recommendedScope: 'terminal',
      autoBlockEligible: false,
    });
  }

  const clientErrors = Number(snapshot.clientErrorCount15m || 0);
  if (clientErrors >= 3) {
    const severity: RiskFlagSeverity = clientErrors >= 8 ? 'high' : 'medium';
    flags.push({
      userId,
      userEmail,
      ruleCode: 'repeated_client_errors',
      severity,
      title: 'Repeated client render errors',
      description: `${clientErrors} client error reports received within 15 minutes${
        snapshot.latestErrorMessage ? ` (latest: ${String(snapshot.latestErrorMessage).slice(0, 120)})` : ''
      }.`,
      evidence: {
        clientErrorCount15m: clientErrors,
        latestErrorMessage: snapshot.latestErrorMessage
          ? String(snapshot.latestErrorMessage).slice(0, 180)
          : null,
      },
      suggestedAction: 'inspect',
      riskScore: computeViolationRiskScore('repeated_client_errors', severity),
      recommendedScope: 'account',
      autoBlockEligible: false,
    });
  }

  const dep30m = Number(snapshot.depositCount30m || 0);
  if (dep30m >= 4) {
    flags.push({
      userId,
      userEmail,
      ruleCode: 'high_frequency_deposits',
      severity: 'low',
      title: 'High-frequency deposit submissions',
      description: `${dep30m} deposit submissions created within 30 minutes.`,
      evidence: { depositCount30m: dep30m },
      suggestedAction: 'inspect',
      riskScore: computeViolationRiskScore('high_frequency_deposits', 'low'),
      recommendedScope: 'account',
      autoBlockEligible: false,
    });
  }

  // AML: Deposit / withdrawal layering (deposits and withdrawals cycling rapidly with minimal trading)
  const hasExplicitLayeringMetrics =
    typeof snapshot.depositCount60m === 'number' && typeof snapshot.tradeCount15m === 'number';
  const dep60m = Number(snapshot.depositCount60m || 0);
  const trades15m = Number(snapshot.tradeCount15m || 0);
  if (hasExplicitLayeringMetrics && dep60m >= 2 && wd30m >= 1 && trades15m <= 1) {
    const severity: RiskFlagSeverity = dep60m >= 3 || wd30m >= 2 ? 'critical' : 'high';
    flags.push({
      userId,
      userEmail,
      ruleCode: 'aml_deposit_withdrawal_layering',
      severity,
      title: 'Potential deposit/withdrawal layering detected',
      description: `${dep60m} deposit(s) in 60m paired with ${wd30m} withdrawal request(s) in 30m and minimal trading activity (${trades15m} trade(s)).`,
      evidence: { depositCount60m: dep60m, withdrawalCount30m: wd30m, tradeCount15m: trades15m },
      suggestedAction: 'hold',
      riskScore: computeViolationRiskScore('aml_deposit_withdrawal_layering', severity),
      recommendedScope: 'payout',
      autoBlockEligible: true,
    });
  }

  // AML: Split-payout structuring (multiple payouts just under $3,000 auto-payout cap summing >= $3,000)
  const splitCount = Number(snapshot.splitPayoutCount24h || 0);
  const splitTotal = Number(snapshot.splitPayoutTotal24h || 0);
  if (splitCount >= 2 && splitTotal >= 3000) {
    const severity: RiskFlagSeverity = splitCount >= 3 || splitTotal >= 6000 ? 'critical' : 'high';
    flags.push({
      userId,
      userEmail,
      ruleCode: 'aml_split_payout_structuring',
      severity,
      title: 'Split-payout structuring alert (< $3,000 threshold)',
      description: `${splitCount} withdrawal requests below $3,000 submitted within 24h totaling $${splitTotal.toFixed(2)}.`,
      evidence: { splitPayoutCount24h: splitCount, splitPayoutTotal24h: Number(splitTotal.toFixed(2)) },
      suggestedAction: 'hold',
      riskScore: computeViolationRiskScore('aml_split_payout_structuring', severity),
      recommendedScope: 'payout',
      autoBlockEligible: true,
    });
  }

  // Anti-gambling / AML: Anomalous rapid trade velocity
  if (trades15m >= 40) {
    const severity: RiskFlagSeverity = trades15m >= 80 ? 'critical' : 'high';
    flags.push({
      userId,
      userEmail,
      ruleCode: 'aml_velocity_anomaly',
      severity,
      title: 'Anomalous trade execution velocity',
      description: `${trades15m} trades executed within 15 minutes — flagged for anti-gambling / abuse review.`,
      evidence: { tradeCount15m: trades15m },
      suggestedAction: 'hold',
      riskScore: computeViolationRiskScore('aml_velocity_anomaly', severity),
      recommendedScope: 'payout',
      autoBlockEligible: severity === 'critical',
    });
  }

  return flags;
}

export function extractNormalizedClientIp(headers: {
  cfConnectingIp?: string | null;
  xForwardedFor?: string | null;
  xRealIp?: string | null;
  remoteAddress?: string | null;
}): string | null {
  const candidates = [
    headers.cfConnectingIp,
    headers.xForwardedFor ? String(headers.xForwardedFor).split(',')[0] : null,
    headers.xRealIp,
    headers.remoteAddress,
  ];
  for (const raw of candidates) {
    const ip = String(raw || '').trim().replace(/^::ffff:/i, '');
    if (ip && ip.length <= 64 && ip !== 'unknown') {
      return ip;
    }
  }
  return null;
}

export function sortRiskFlagsByPriority(flags: RiskFlagRecord[]): RiskFlagRecord[] {
  return [...flags].sort((a, b) => {
    const aOpen = a.status === 'open' ? 2 : a.status === 'acknowledged' ? 1 : 0;
    const bOpen = b.status === 'open' ? 2 : b.status === 'acknowledged' ? 1 : 0;
    if (aOpen !== bOpen) return bOpen - aOpen;

    const sevDiff = (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0);
    if (sevDiff !== 0) return sevDiff;

    const aTs = Date.parse(a.updated_at || a.created_at || '') || 0;
    const bTs = Date.parse(b.updated_at || b.created_at || '') || 0;
    return bTs - aTs;
  });
}

export function groupFlaggedUsers(flags: RiskFlagRecord[]): FlaggedUserSummary[] {
  const map = new Map<string, FlaggedUserSummary>();
  for (const f of flags) {
    const key = normalizeUserKey(f.user_id, f.user_email);
    const isOpen = f.status === 'open' || f.status === 'acknowledged';
    const existing = map.get(key);
    const sev = f.severity || 'low';
    const action: TriageAction =
      f.ai_recommended_action || f.suggested_action || 'inspect';
    const ts = f.updated_at || f.created_at || '';

    if (!existing) {
      map.set(key, {
        userKey: key,
        userId: f.user_id || null,
        userEmail: f.user_email || null,
        highestSeverity: sev,
        openCount: isOpen ? 1 : 0,
        totalFlags: 1,
        suggestedAction: action,
        latestFlagAt: ts,
        ruleCodes: [String(f.rule_code)],
      });
    } else {
      existing.totalFlags += 1;
      if (isOpen) existing.openCount += 1;
      if ((SEVERITY_RANK[sev] || 0) > (SEVERITY_RANK[existing.highestSeverity] || 0)) {
        existing.highestSeverity = sev;
      }
      if ((ACTION_RANK[action] || 0) > (ACTION_RANK[existing.suggestedAction] || 0)) {
        existing.suggestedAction = action;
      }
      if ((Date.parse(ts) || 0) > (Date.parse(existing.latestFlagAt) || 0)) {
        existing.latestFlagAt = ts;
      }
      if (!existing.ruleCodes.includes(String(f.rule_code))) {
        existing.ruleCodes.push(String(f.rule_code));
      }
    }
  }

  return [...map.values()].sort((a, b) => {
    if ((a.openCount > 0) !== (b.openCount > 0)) return b.openCount - a.openCount;
    const sevDiff =
      (SEVERITY_RANK[b.highestSeverity] || 0) - (SEVERITY_RANK[a.highestSeverity] || 0);
    if (sevDiff !== 0) return sevDiff;
    return (Date.parse(b.latestFlagAt) || 0) - (Date.parse(a.latestFlagAt) || 0);
  });
}

export function normalizeTriageAction(raw: unknown): TriageAction {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'approve') return 'approve';
  if (s === 'hold') return 'hold';
  return 'inspect';
}

export function validateAiTriageOutput(
  parsed: unknown,
  allowedFlagIds: Set<string>,
  nowIso: string = new Date().toISOString(),
  model: string = 'gemini-helium'
): AiTriageResult {
  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  const overview = String(obj.overview || 'Review open risk flags before manual account decisions.')
    .trim()
    .slice(0, 600);
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const items: AiTriageFlagItem[] = [];
  const seen = new Set<string>();

  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const flagId = String(rec.flagId || '').trim();
    if (!flagId || !allowedFlagIds.has(flagId) || seen.has(flagId)) continue;
    seen.add(flagId);
    items.push({
      flagId,
      recommendedAction: normalizeTriageAction(rec.recommendedAction),
      summary: String(rec.summary || '').trim().slice(0, 320),
    });
  }

  return {
    overview,
    items,
    generatedAt: nowIso,
    model,
  };
}
