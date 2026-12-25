export type ActivityEventType =
  | 'login'
  | 'login_failed'
  | 'device_change'
  | 'two_fa_failed'
  | 'deposit_submitted'
  | 'withdrawal_requested'
  | 'funded_purchased'
  | 'trade_settled'
  | 'client_error';

export type RiskFlagSeverity = 'low' | 'medium' | 'high' | 'critical';
export type RiskFlagStatus = 'open' | 'acknowledged' | 'resolved' | 'dismissed';
export type TriageAction = 'approve' | 'hold' | 'inspect';

export type RiskRuleCode =
  | 'repeated_failed_auth'
  | 'device_change_burst'
  | 'rapid_payout_requests'
  | 'stuck_trade'
  | 'repeated_client_errors'
  | 'high_frequency_deposits';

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
  ruleCode: RiskRuleCode;
  severity: RiskFlagSeverity;
  title: string;
  description: string;
  evidence: Record<string, unknown>;
  suggestedAction: TriageAction;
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

const ROUTINE_EVENT_TYPES = new Set<string>(['login', 'trade_settled']);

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
    case 'two_fa_failed':
    case 'login_failed':
      return 'medium';
    case 'device_change':
    case 'client_error':
    case 'withdrawal_requested':
      return 'medium';
    case 'deposit_submitted':
    case 'funded_purchased':
    case 'trade_settled':
    case 'login':
    default:
      return 'low';
  }
}

export interface ActivityRuleSnapshot {
  userId: string | null;
  userEmail: string | null;
  failedAuthCount15m?: number;
  deviceChangeCount60m?: number;
  withdrawalCount30m?: number;
  withdrawalCount24h?: number;
  depositCount30m?: number;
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
    flags.push({
      userId,
      userEmail,
      ruleCode: 'repeated_failed_auth',
      severity: failedAuth >= 6 ? 'critical' : 'high',
      title: 'Repeated failed login / 2FA attempts',
      description: `${failedAuth} failed authentication or 2FA checks recorded in the last 15 minutes.`,
      evidence: { failedAuthCount15m: failedAuth },
      suggestedAction: 'hold',
    });
  }

  const deviceChanges = Number(snapshot.deviceChangeCount60m || 0);
  if (deviceChanges >= 2) {
    flags.push({
      userId,
      userEmail,
      ruleCode: 'device_change_burst',
      severity: deviceChanges >= 4 ? 'high' : 'medium',
      title: 'Multiple device changes detected',
      description: `${deviceChanges} device fingerprint changes occurred within 60 minutes.`,
      evidence: { deviceChangeCount60m: deviceChanges },
      suggestedAction: 'inspect',
    });
  }

  const wd30m = Number(snapshot.withdrawalCount30m || 0);
  const wd24h = Number(snapshot.withdrawalCount24h || 0);
  if (wd30m >= 2 || wd24h >= 3) {
    flags.push({
      userId,
      userEmail,
      ruleCode: 'rapid_payout_requests',
      severity: wd30m >= 3 || wd24h >= 5 ? 'critical' : 'high',
      title: 'Rapid withdrawal request velocity',
      description:
        wd30m >= 2
          ? `${wd30m} withdrawal requests submitted within 30 minutes.`
          : `${wd24h} withdrawal requests submitted within 24 hours.`,
      evidence: { withdrawalCount30m: wd30m, withdrawalCount24h: wd24h },
      suggestedAction: 'hold',
    });
  }

  const stuckCount = Number(snapshot.stuckTradesCount || 0);
  if (stuckCount >= 1) {
    flags.push({
      userId,
      userEmail,
      ruleCode: 'stuck_trade',
      severity: stuckCount >= 3 ? 'high' : 'medium',
      title: 'Overdue unsettled trade detected',
      description: `${stuckCount} trade(s) remain open more than 2 minutes past expiry.`,
      evidence: {
        stuckTradesCount: stuckCount,
        tradeIds: (snapshot.stuckTradeIds || []).slice(0, 5),
      },
      suggestedAction: 'inspect',
    });
  }

  const clientErrors = Number(snapshot.clientErrorCount15m || 0);
  if (clientErrors >= 3) {
    flags.push({
      userId,
      userEmail,
      ruleCode: 'repeated_client_errors',
      severity: clientErrors >= 8 ? 'high' : 'medium',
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
    });
  }

  return flags;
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
