import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Eye,
  Loader2,
  Power,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import {
  apiAdminGetActivityAlerts,
  apiAdminReleaseWatcherEnforcement,
  apiAdminRunAiTriage,
  apiAdminScanActivityAlerts,
  apiAdminUpdateRiskFlagStatus,
  apiAdminUpdateWatcherConfig,
} from '../utils/apiClient';
import type {
  ActivityEventRecord,
  AiTriageResult,
  FlaggedUserSummary,
  RiskFlagRecord,
  RiskFlagSeverity,
  RiskFlagStatus,
  TriageAction,
  WatcherAuditRecord,
  WatcherCircuitBreakerState,
  WatcherConfigRecord,
  WatcherEnforcementMode,
  WatcherEnforcementRecord,
} from '../utils/activityWatcher';
import { formatDateTimePartsInTimezone } from '../utils/timezonePreference';
import { useUserTimezone } from '../hooks/useUserTimezone';
import { soundEngine } from '../utils/soundEffects';

interface AdminActivityAlertsPanelProps {
  onFeedback?: (type: 'success' | 'error', message: string) => void;
  onInspectUser?: (userRef: string) => void;
}

const SEVERITY_STYLE: Record<RiskFlagSeverity, string> = {
  critical: 'text-rose-300 bg-rose-500/15 border-rose-500/35',
  high: 'text-amber-300 bg-amber-500/15 border-amber-500/30',
  medium: 'text-[#7dd3fc] bg-[#7dd3fc]/10 border-[#7dd3fc]/25',
  low: 'text-slate-300 bg-white/[0.05] border-white/[0.12]',
};

const ACTION_STYLE: Record<TriageAction, string> = {
  hold: 'text-rose-300 bg-rose-500/12 border-rose-500/30',
  inspect: 'text-[#7dd3fc] bg-[#7dd3fc]/10 border-[#7dd3fc]/25',
  approve: 'text-[#10b981] bg-[#10b981]/12 border-[#10b981]/30',
};

const ACTION_LABEL: Record<TriageAction, string> = {
  hold: 'Hold',
  inspect: 'Inspect',
  approve: 'Approve',
};

export const AdminActivityAlertsPanel: React.FC<AdminActivityAlertsPanelProps> = ({
  onFeedback,
  onInspectUser,
}) => {
  const { timezone: userTimezone } = useUserTimezone();
  const [flags, setFlags] = useState<RiskFlagRecord[]>([]);
  const [flaggedUsers, setFlaggedUsers] = useState<FlaggedUserSummary[]>([]);
  const [events, setEvents] = useState<ActivityEventRecord[]>([]);
  const [watcherConfig, setWatcherConfig] = useState<WatcherConfigRecord | null>(null);
  const [circuitBreaker, setCircuitBreaker] = useState<WatcherCircuitBreakerState | null>(null);
  const [activeEnforcements, setActiveEnforcements] = useState<WatcherEnforcementRecord[]>([]);
  const [recentAuditLogs, setRecentAuditLogs] = useState<WatcherAuditRecord[]>([]);
  const [counts, setCounts] = useState({
    openFlags: 0,
    highCritical: 0,
    stuckTrades: 0,
    acknowledged: 0,
    flaggedUsers: 0,
    activeBlocks: 0,
  });
  const [statusFilter, setStatusFilter] = useState<RiskFlagStatus | 'all'>('all');
  const [includeRoutine, setIncludeRoutine] = useState(false);
  const [rightTab, setRightTab] = useState<'events' | 'audit'>('events');
  const [isLoading, setIsLoading] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [isTriaging, setIsTriaging] = useState(false);
  const [isUpdatingConfig, setIsUpdatingConfig] = useState(false);
  const [busyFlagId, setBusyFlagId] = useState<string | null>(null);
  const [releasingId, setReleasingId] = useState<string | null>(null);
  const [triageOverview, setTriageOverview] = useState<AiTriageResult | null>(null);
  const [triageError, setTriageError] = useState<string | null>(null);

  const applyQueueResponse = useCallback(
    (res: Awaited<ReturnType<typeof apiAdminGetActivityAlerts>>) => {
      setFlags(res.flags);
      setFlaggedUsers(res.flaggedUsers);
      setEvents(res.events);
      if (res.config) setWatcherConfig(res.config);
      if (res.circuitBreaker) setCircuitBreaker(res.circuitBreaker);
      if (Array.isArray(res.activeEnforcements)) setActiveEnforcements(res.activeEnforcements);
      if (Array.isArray(res.recentAuditLogs)) setRecentAuditLogs(res.recentAuditLogs);
      setCounts({
        ...res.counts,
        activeBlocks: res.counts.activeBlocks ?? (res.activeEnforcements?.length || 0),
      });
    },
    []
  );

  const loadQueue = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await apiAdminGetActivityAlerts({
        status: statusFilter,
        includeRoutine,
        limit: 80,
      });
      if (res.ok) {
        applyQueueResponse(res);
      } else if (res.error) {
        onFeedback?.('error', res.error);
      }
    } finally {
      setIsLoading(false);
    }
  }, [statusFilter, includeRoutine, onFeedback, applyQueueResponse]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const handleRunScan = async () => {
    soundEngine.playUiClick();
    setIsScanning(true);
    try {
      const res = await apiAdminScanActivityAlerts();
      if (res.ok) {
        applyQueueResponse(res);
        onFeedback?.(
          'success',
          `Rule scan complete: ${res.scan?.flagsUpserted ?? 0} flag(s) updated, ${res.scan?.stuckTradesDetected ?? 0} stuck trade(s).`
        );
      } else {
        onFeedback?.('error', res.error || 'Failed to run rule scan.');
      }
    } finally {
      setIsScanning(false);
    }
  };

  const handleRunAiTriage = async () => {
    soundEngine.playUiClick();
    setIsTriaging(true);
    setTriageError(null);
    try {
      const res = await apiAdminRunAiTriage();
      if (res.ok) {
        applyQueueResponse(res);
        if (res.triage) {
          setTriageOverview(res.triage);
        }
        onFeedback?.('success', 'AI triage summary refreshed (read-only).');
      } else {
        setTriageError(res.error || 'AI triage unavailable.');
        onFeedback?.('error', res.error || 'AI triage unavailable.');
      }
    } finally {
      setIsTriaging(false);
    }
  };

  const handleUpdateWatcherMode = async (nextMode: WatcherEnforcementMode) => {
    soundEngine.playUiClick();
    setIsUpdatingConfig(true);
    try {
      const res = await apiAdminUpdateWatcherConfig({ mode: nextMode });
      if (res.ok && res.config) {
        setWatcherConfig(res.config);
        onFeedback?.('success', `Activity Watcher mode set to ${nextMode}.`);
        await loadQueue();
      } else {
        onFeedback?.('error', res.error || 'Failed to update watcher mode.');
      }
    } finally {
      setIsUpdatingConfig(false);
    }
  };

  const handleToggleKillSwitch = async () => {
    if (!watcherConfig) return;
    soundEngine.playUiClick();
    setIsUpdatingConfig(true);
    const nextKill = !watcherConfig.kill_switch;
    try {
      const res = await apiAdminUpdateWatcherConfig({ killSwitch: nextKill });
      if (res.ok && res.config) {
        setWatcherConfig(res.config);
        onFeedback?.(
          'success',
          nextKill
            ? 'Kill-Switch ENGAGED — all automated enforcement suspended.'
            : 'Kill-Switch disengaged — configured watcher mode restored.'
        );
        await loadQueue();
      } else {
        onFeedback?.('error', res.error || 'Failed to toggle kill-switch.');
      }
    } finally {
      setIsUpdatingConfig(false);
    }
  };

  const handleReleaseEnforcement = async (enf: WatcherEnforcementRecord) => {
    soundEngine.playUiClick();
    setReleasingId(enf.id);
    try {
      const res = await apiAdminReleaseWatcherEnforcement(enf.id, 'Released via Admin Panel');
      if (res.ok) {
        onFeedback?.('success', `Released ${enf.scope} block #${enf.id}.`);
        await loadQueue();
      } else {
        onFeedback?.('error', res.error || 'Failed to release enforcement.');
      }
    } finally {
      setReleasingId(null);
    }
  };

  const handleUpdateFlagStatus = async (flag: RiskFlagRecord, nextStatus: RiskFlagStatus) => {
    soundEngine.playUiClick();
    setBusyFlagId(flag.id);
    try {
      const res = await apiAdminUpdateRiskFlagStatus(flag.id, nextStatus);
      if (res.ok) {
        onFeedback?.('success', `Flag #${flag.id} marked ${nextStatus}.`);
        await loadQueue();
      } else {
        onFeedback?.('error', res.error || 'Failed to update flag status.');
      }
    } finally {
      setBusyFlagId(null);
    }
  };

  const formatTs = (iso: string) => {
    const parts = formatDateTimePartsInTimezone(iso, userTimezone);
    return `${parts.dateLine} ${parts.timeLine}`;
  };

  const killSwitchEngaged = Boolean(watcherConfig?.kill_switch || watcherConfig?.env_kill_switch);
  const currentMode: WatcherEnforcementMode = watcherConfig?.mode || 'FLAG_ONLY';

  return (
    <div className="space-y-5 max-w-7xl mx-auto" data-testid="admin-activity-alerts-panel">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#7dd3fc]" />
            <h2 className="text-base font-semibold text-white tracking-tight">
              Activity Watcher &amp; Auto-Enforcement
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Invisible server-side monitoring for &lt;30s trades, Martingale/Hedging, withdrawal velocity, and session/IP anomalies. Zero user-facing visibility.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="activity-alerts-refresh-btn"
            onClick={() => void loadQueue()}
            disabled={isLoading}
            className="h-8 px-3 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            data-testid="activity-alerts-scan-btn"
            onClick={() => void handleRunScan()}
            disabled={isScanning}
            className="h-8 px-3 rounded-lg bg-[#7dd3fc]/15 hover:bg-[#7dd3fc]/25 border border-[#7dd3fc]/30 text-xs font-semibold text-[#7dd3fc] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {isScanning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ScanSearch className="w-3.5 h-3.5" />
            )}
            <span>Scan Rules</span>
          </button>

          <button
            type="button"
            data-testid="activity-alerts-ai-triage-btn"
            onClick={() => void handleRunAiTriage()}
            disabled={isTriaging}
            className="h-8 px-3 rounded-lg bg-[#10b981] hover:bg-[#34d399] text-[#05120d] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {isTriaging ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>AI Triage</span>
          </button>
        </div>
      </div>

      {/* Enforcement Mode & Kill-Switch Bar */}
      <div
        data-testid="watcher-enforcement-controls"
        className="p-3.5 rounded-xl bg-[#11141A] border border-white/[0.08] flex flex-col md:flex-row md:items-center md:justify-between gap-3"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
            {killSwitchEngaged ? (
              <ShieldOff className="w-4 h-4 text-rose-400" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-[#10b981]" />
            )}
            <span>Enforcement Policy:</span>
          </div>

          <div className="inline-flex rounded-lg bg-black/30 p-0.5 border border-white/[0.08]">
            <button
              type="button"
              data-testid="watcher-mode-flag-only"
              disabled={isUpdatingConfig}
              onClick={() => void handleUpdateWatcherMode('FLAG_ONLY')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                currentMode === 'FLAG_ONLY'
                  ? 'bg-[#7dd3fc]/20 text-[#7dd3fc]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              FLAG_ONLY
            </button>
            <button
              type="button"
              data-testid="watcher-mode-auto-block"
              disabled={isUpdatingConfig}
              onClick={() => void handleUpdateWatcherMode('AUTO_BLOCK')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                currentMode === 'AUTO_BLOCK'
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              AUTO_BLOCK
            </button>
          </div>

          {circuitBreaker?.tripped && (
            <span className="px-2 py-0.5 rounded text-[10.5px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
              Circuit Breaker Active ({circuitBreaker.recentTransientErrors} transient 5xx)
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="watcher-kill-switch-btn"
            disabled={isUpdatingConfig || Boolean(watcherConfig?.env_kill_switch)}
            onClick={() => void handleToggleKillSwitch()}
            className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border cursor-pointer disabled:opacity-50 ${
              killSwitchEngaged
                ? 'bg-rose-500/20 border-rose-500/40 text-rose-200 hover:bg-rose-500/30'
                : 'bg-white/[0.04] border-white/[0.1] text-slate-200 hover:bg-white/[0.08]'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            <span>
              {watcherConfig?.env_kill_switch
                ? 'Env Kill-Switch ON'
                : watcherConfig?.kill_switch
                ? 'Kill-Switch ON (Resume)'
                : 'Engage Kill-Switch'}
            </span>
          </button>
        </div>
      </div>

      {/* Compact KPI Row */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="p-3.5 rounded-xl bg-[#11141A] border border-white/[0.08]">
          <div className="text-[11px] text-slate-400">Open Flags</div>
          <div className="text-xl font-bold text-white tabular-nums mt-1">
            {counts.openFlags}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#11141A] border border-white/[0.08]">
          <div className="text-[11px] text-slate-400">High / Critical</div>
          <div className="text-xl font-bold text-amber-300 tabular-nums mt-1">
            {counts.highCritical}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#11141A] border border-white/[0.08]">
          <div className="text-[11px] text-slate-400">Active Blocks</div>
          <div className="text-xl font-bold text-rose-300 tabular-nums mt-1">
            {counts.activeBlocks}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#11141A] border border-white/[0.08]">
          <div className="text-[11px] text-slate-400">Flagged Users</div>
          <div className="text-xl font-bold text-[#7dd3fc] tabular-nums mt-1">
            {counts.flaggedUsers}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#11141A] border border-white/[0.08]">
          <div className="text-[11px] text-slate-400">Stuck Trades</div>
          <div className="text-xl font-bold text-[#10b981] tabular-nums mt-1">
            {counts.stuckTrades}
          </div>
        </div>
      </div>

      {/* Active Server-Side Enforcements */}
      {activeEnforcements.length > 0 && (
        <div
          data-testid="active-enforcements-section"
          className="p-3.5 rounded-xl bg-rose-500/[0.06] border border-rose-500/25 space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-rose-200 uppercase tracking-wide">
              Active Server-Side Blocks ({activeEnforcements.length})
            </h3>
            {killSwitchEngaged && (
              <span className="text-[11px] text-amber-300 font-medium">
                Paused by Kill-Switch
              </span>
            )}
          </div>
          <div className="space-y-2">
            {activeEnforcements.map((enf) => (
              <div
                key={enf.id}
                className="p-2.5 rounded-lg bg-[#11141A]/90 border border-white/[0.08] flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase bg-rose-500/15 text-rose-300 border border-rose-500/30">
                      {enf.scope} block
                    </span>
                    <span className="text-[11px] font-mono text-slate-300">{enf.rule_code}</span>
                    <span className="text-[10.5px] font-mono text-amber-300 tabular-nums">
                      Score {enf.risk_score}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-300 truncate">
                    {enf.user_email || enf.user_id || 'Unknown'}
                    {enf.account_id ? ` · ${enf.account_id}` : ''} · {formatTs(enf.created_at)}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={releasingId === enf.id}
                  onClick={() => void handleReleaseEnforcement(enf)}
                  className="h-7 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.12] text-[11px] font-medium text-emerald-300 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <Unlock className="w-3 h-3" />
                  <span>Release</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* AI Triage Overview Card (read-only summary or real error) */}
      {(triageOverview || triageError) && (
        <div
          data-testid="activity-alerts-triage-banner"
          className={`p-3.5 rounded-xl border text-xs ${
            triageError
              ? 'bg-rose-500/10 border-rose-500/25 text-rose-200'
              : 'bg-[#0d1418] border-[#10b981]/30 text-slate-200'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              {triageError ? (
                <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              ) : (
                <Sparkles className="w-4 h-4 text-[#10b981] shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-semibold text-white">
                  {triageError ? 'AI Triage Unavailable' : 'AI Triage Summary (Read-Only)'}
                </div>
                <p className="text-slate-300 leading-relaxed mt-0.5">
                  {triageError || triageOverview?.overview}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setTriageOverview(null);
                setTriageError(null);
              }}
              className="p-1 rounded hover:bg-white/[0.06] text-slate-400 hover:text-white cursor-pointer"
              aria-label="Dismiss triage notice"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {(['all', 'open', 'acknowledged', 'resolved', 'dismissed'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize cursor-pointer border transition-colors ${
                statusFilter === st
                  ? 'bg-[#10b981]/15 border-[#10b981]/40 text-[#10b981]'
                  : 'bg-white/[0.02] border-white/[0.08] text-slate-400 hover:text-white'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeRoutine}
            onChange={(e) => setIncludeRoutine(e.target.checked)}
            className="accent-[#10b981] rounded"
          />
          <span>Show routine events (logins &amp; trades)</span>
        </label>
      </div>

      {/* Main 2-column compact layout: Flagged Users Queue + Events / Immutable Audit Trail */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Risk Flags Queue (2 cols) */}
        <div className="lg:col-span-2 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-200 uppercase tracking-wide">
              Flagged Users &amp; Risk Queue ({flags.length})
            </h3>
            {flaggedUsers.filter((u) => u.openCount > 0).length > 0 && (
              <span className="text-[11px] text-[#7dd3fc] tabular-nums">
                {flaggedUsers.filter((u) => u.openCount > 0).length} active user(s)
              </span>
            )}
          </div>

          {isLoading ? (
            <div className="p-8 rounded-2xl bg-[#11141A] border border-white/[0.08] flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading risk flags...</span>
            </div>
          ) : flags.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#11141A] border border-white/[0.08] text-center space-y-1">
              <div className="text-sm font-medium text-white">Queue is clear</div>
              <p className="text-xs text-slate-400">
                No risk flags match the selected filter. Click <span className="text-[#7dd3fc]">Scan Rules</span> to check recent events and overdue trades.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {flags.map((flag) => {
                const action: TriageAction =
                  flag.ai_recommended_action || flag.suggested_action || 'inspect';
                const userRef = flag.user_email || flag.user_id || 'Unknown user';
                const isBusy = busyFlagId === flag.id;

                return (
                  <div
                    key={flag.id}
                    data-testid={`risk-flag-row-${flag.id}`}
                    className="p-3.5 rounded-xl bg-[#11141A] border border-white/[0.08] space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase border ${SEVERITY_STYLE[flag.severity]}`}
                          >
                            {flag.severity}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${ACTION_STYLE[action]}`}
                          >
                            Suggest: {ACTION_LABEL[action]}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">
                            {flag.status}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-white">
                          {flag.title}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono truncate">
                          {userRef} · {formatTs(flag.updated_at)}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {onInspectUser && (flag.user_email || flag.user_id) && (
                          <button
                            type="button"
                            onClick={() => onInspectUser(flag.user_email || flag.user_id || '')}
                            className="h-7 px-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-[10.5px] font-medium text-[#7dd3fc] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Inspect</span>
                          </button>
                        )}
                        {flag.status === 'open' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleUpdateFlagStatus(flag, 'acknowledged')}
                            className="h-7 px-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-[10.5px] font-medium text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            Acknowledge
                          </button>
                        )}
                        {(flag.status === 'open' || flag.status === 'acknowledged') && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleUpdateFlagStatus(flag, 'resolved')}
                              className="h-7 px-2 rounded-lg bg-[#10b981]/15 hover:bg-[#10b981]/25 border border-[#10b981]/30 text-[10.5px] font-semibold text-[#10b981] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3 h-3" />
                              <span>Resolve</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleUpdateFlagStatus(flag, 'dismissed')}
                              className="h-7 px-2 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.08] text-[10.5px] font-medium text-slate-400 hover:text-white cursor-pointer disabled:opacity-50"
                            >
                              Dismiss
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <p className="text-[11.5px] text-slate-300 leading-snug">
                      {flag.description}
                    </p>

                    {flag.ai_summary && (
                      <div className="rounded-lg bg-[#10b981]/[0.06] border border-[#10b981]/20 px-2.5 py-1.5 text-[11px] text-emerald-100 flex items-start gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-[#10b981] shrink-0 mt-0.5" />
                        <span>{flag.ai_summary}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right column: Toggle between Activity Events and Immutable Enforcement Audit Log */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-[#11141A] p-0.5 border border-white/[0.08]">
              <button
                type="button"
                onClick={() => setRightTab('events')}
                className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                  rightTab === 'events' ? 'bg-white/[0.08] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Events ({events.length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('audit')}
                className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                  rightTab === 'audit' ? 'bg-white/[0.08] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Audit Log ({recentAuditLogs.length})
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-[#11141A] border border-white/[0.08] divide-y divide-white/[0.06] max-h-[540px] overflow-y-auto">
            {rightTab === 'events' ? (
              events.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  No {includeRoutine ? '' : 'non-routine '}events recorded yet.
                </div>
              ) : (
                events.map((ev) => (
                  <div key={ev.id} className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-mono text-[#7dd3fc] truncate">
                        {ev.event_type}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500 whitespace-nowrap">
                        {formatTs(ev.created_at)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-200 leading-snug break-words">
                      {ev.summary}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500 truncate">
                      {ev.user_email || ev.user_id || 'anonymous'}
                    </div>
                  </div>
                ))
              )
            ) : recentAuditLogs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                No immutable watcher audit entries recorded yet.
              </div>
            ) : (
              recentAuditLogs.map((row) => (
                <div key={row.id} className="p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-mono text-amber-300 truncate">
                      {row.enforcement_action}
                    </span>
                    <span className="text-[10px] font-mono text-slate-500 whitespace-nowrap">
                      {formatTs(row.created_at)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-200 leading-snug break-words">
                    {row.summary}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 truncate">
                    {row.rule_code} · {row.mode} · {row.user_email || row.user_id || 'system'}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
