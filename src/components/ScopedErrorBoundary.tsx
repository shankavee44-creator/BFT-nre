import React from 'react';
import {
  RETRY_WINDOW_MS,
  computeBoundaryRetryAction,
  dispatchWorkspaceResumeEvent,
  extractFirstStackLines,
  formatDiagnosticSummary,
  getActiveBuildId,
  isWorkspaceHiddenOrResuming,
  recordRenderErrorDiagnostic,
  shouldDisplayDiagnosticDetails,
  truncateDiagnosticStack,
  tryGuardedChunkReload,
} from '../utils/workspaceRecovery.ts';

export interface ScopedErrorBoundaryDiagnosticContext {
  accountMode?: string;
  timezone?: string;
}

export interface ScopedErrorBoundaryProps {
  /** Human-readable area label logged in diagnostics (e.g. "Chart", "Notifications", "Timezone"). */
  scope: string;
  /** Compact inline fallback for embedded widgets (drawer, card, chart, table). */
  compact?: boolean;
  /** Optional values that reset the boundary and retry counter when changed (e.g. symbol, timeframe, tab). */
  resetKeys?: ReadonlyArray<unknown>;
  /** Optional callback triggered when the user taps Retry Panel (e.g. remount key + no-store re-hydration). */
  onRetry?: () => void;
  /** Optional callback notified whenever the boundary enters or exits its visible fallback state. */
  onErrorStateChange?: (hasError: boolean) => void;
  /** Explicitly show dev/admin diagnostic badge on repeated failures (also auto-enabled in DEV or ?debug=1). */
  showDiagnosticDetails?: boolean;
  /** Contextual metadata attached to diagnostics (never leaks PII). */
  diagnosticContext?: ScopedErrorBoundaryDiagnosticContext;
  /** Optional custom height/fill class for the fallback container. */
  fallbackClassName?: string;
  children: React.ReactNode;
}

interface ScopedErrorBoundaryState {
  hasError: boolean;
  isChunkFallback: boolean;
  errorName: string;
  errorMessage: string;
  componentStack: string;
  copiedDiagnostic: boolean;
  resetKey: number;
  autoRetryCount: number;
  lastErrorAtMs: number;
}

function areResetKeysEqual(
  prev?: ReadonlyArray<unknown>,
  next?: ReadonlyArray<unknown>
): boolean {
  if (prev === next) return true;
  if (!prev || !next || prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return false;
  }
  return true;
}

function detectIsDevEnv(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const meta = (import.meta as any)?.env;
    return Boolean(meta?.DEV);
  } catch {
    return false;
  }
}

/**
 * Isolated ErrorBoundary that keeps crashes inside individual widgets (chart, notifications,
 * timezone card, history table, dashboard panels) from taking down the entire trading terminal.
 */
export class ScopedErrorBoundary extends React.Component<
  ScopedErrorBoundaryProps,
  ScopedErrorBoundaryState
> {
  private retryTimer: number | null = null;
  private stabilityTimer: number | null = null;
  private copyTimer: number | null = null;
  private lastReportedHasError = false;

  state: ScopedErrorBoundaryState = {
    hasError: false,
    isChunkFallback: false,
    errorName: '',
    errorMessage: '',
    componentStack: '',
    copiedDiagnostic: false,
    resetKey: 0,
    autoRetryCount: 0,
    lastErrorAtMs: 0,
  };

  static getDerivedStateFromError(error: unknown): Partial<ScopedErrorBoundaryState> {
    const name =
      error && typeof error === 'object' && 'name' in error
        ? String((error as { name?: unknown }).name || 'Error')
        : 'Error';
    const message =
      error && typeof error === 'object' && 'message' in error
        ? String((error as { message?: unknown }).message || '')
        : String(error || '');
    return { hasError: true, errorName: name, errorMessage: message };
  }

  private notifyErrorState(hasError: boolean) {
    if (this.lastReportedHasError === hasError) return;
    this.lastReportedHasError = hasError;
    try {
      this.props.onErrorStateChange?.(hasError);
    } catch {
      // ignore listener errors
    }
  }

  private clearTimers() {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.stabilityTimer !== null) {
      window.clearTimeout(this.stabilityTimer);
      this.stabilityTimer = null;
    }
    if (this.copyTimer !== null) {
      window.clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
  }

  private scheduleStabilityReset() {
    if (this.stabilityTimer !== null) {
      window.clearTimeout(this.stabilityTimer);
    }
    this.stabilityTimer = window.setTimeout(() => {
      this.stabilityTimer = null;
      if (!this.state.hasError && this.state.autoRetryCount > 0) {
        this.setState({
          autoRetryCount: 0,
          lastErrorAtMs: 0,
          errorName: '',
          errorMessage: '',
          componentStack: '',
        });
      }
    }, RETRY_WINDOW_MS);
  }

  componentDidMount() {
    // Reset retry counter cleanly on fresh mount so transient mobile reloads never stay stuck
    if (this.state.autoRetryCount > 0 || this.state.lastErrorAtMs > 0) {
      this.setState({ autoRetryCount: 0, lastErrorAtMs: 0 });
    }
  }

  componentDidUpdate(prevProps: ScopedErrorBoundaryProps) {
    if (this.state.hasError && !areResetKeysEqual(prevProps.resetKeys, this.props.resetKeys)) {
      this.clearTimers();
      this.notifyErrorState(false);
      this.setState((prev) => ({
        hasError: false,
        isChunkFallback: false,
        errorName: '',
        errorMessage: '',
        componentStack: '',
        copiedDiagnostic: false,
        resetKey: prev.resetKey + 1,
        autoRetryCount: 0,
        lastErrorAtMs: 0,
      }));
    }
  }

  componentWillUnmount() {
    this.clearTimers();
    this.notifyErrorState(false);
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    const truncatedStack = truncateDiagnosticStack(errorInfo?.componentStack || '', 600);
    recordRenderErrorDiagnostic({
      scope: this.props.scope,
      error,
      componentStack: errorInfo?.componentStack || '',
      buildId: getActiveBuildId(),
      accountMode: this.props.diagnosticContext?.accountMode,
      timezone: this.props.diagnosticContext?.timezone,
    });

    // Non-blocking throttled server telemetry so repeated crashes raise a deterministic risk flag
    if (typeof window !== 'undefined') {
      const reportKey = `${this.props.scope}:${error?.name || 'Error'}:${String(error?.message || '').slice(0, 80)}`;
      const nowMs = Date.now();
      const cache = ((window as any).__bftErrReportTs ||= {}) as Record<string, number>;
      if (!cache[reportKey] || nowMs - cache[reportKey] > 10_000) {
        cache[reportKey] = nowMs;
        void import('../utils/apiClient')
          .then((m) =>
            m.apiReportClientError({
              scope: this.props.scope,
              name: error?.name || 'Error',
              message: String(error?.message || 'Unknown render error').slice(0, 220),
              route: window.location?.pathname || '/',
              buildId: getActiveBuildId(),
              accountMode: this.props.diagnosticContext?.accountMode,
              timezone: this.props.diagnosticContext?.timezone,
            })
          )
          .catch(() => {});
      }
    }

    const decision = computeBoundaryRetryAction({
      error,
      retryCount: this.state.autoRetryCount,
      lastErrorAtMs: this.state.lastErrorAtMs,
      nowMs: Date.now(),
      isHiddenOrResuming: isWorkspaceHiddenOrResuming(),
    });

    if (decision.action === 'chunk_reload') {
      const reloadResult = tryGuardedChunkReload({ buildId: getActiveBuildId() });
      if (!reloadResult.reloaded) {
        this.notifyErrorState(true);
        this.setState({
          hasError: true,
          isChunkFallback: true,
          errorName: error?.name || 'ChunkLoadError',
          errorMessage: error?.message || String(error || ''),
          componentStack: truncatedStack,
          lastErrorAtMs: decision.nextLastErrorAtMs,
        });
      }
      return;
    }

    if (decision.action === 'silent_retry') {
      const applyRetry = () => {
        this.retryTimer = null;
        this.notifyErrorState(false);
        this.setState((prev) => ({
          hasError: false,
          isChunkFallback: false,
          errorName: '',
          errorMessage: '',
          componentStack: '',
          copiedDiagnostic: false,
          resetKey: prev.resetKey + 1,
          autoRetryCount: decision.nextRetryCount,
          lastErrorAtMs: decision.nextLastErrorAtMs,
        }));
        this.scheduleStabilityReset();
        dispatchWorkspaceResumeEvent('visibility');
      };

      if (decision.delayMs > 0) {
        if (this.retryTimer !== null) {
          window.clearTimeout(this.retryTimer);
        }
        this.retryTimer = window.setTimeout(applyRetry, decision.delayMs);
      } else {
        applyRetry();
      }
      return;
    }

    this.notifyErrorState(true);
    this.setState({
      hasError: true,
      isChunkFallback: false,
      errorName: error?.name || 'Error',
      errorMessage: error?.message || String(error || ''),
      componentStack: truncatedStack,
      autoRetryCount: decision.nextRetryCount,
      lastErrorAtMs: decision.nextLastErrorAtMs,
    });
  }

  private handleRetry = () => {
    this.clearTimers();
    this.notifyErrorState(false);
    this.setState((prev) => ({
      hasError: false,
      isChunkFallback: false,
      errorName: '',
      errorMessage: '',
      componentStack: '',
      copiedDiagnostic: false,
      resetKey: prev.resetKey + 1,
      autoRetryCount: 0,
      lastErrorAtMs: 0,
    }));
    try {
      this.props.onRetry?.();
    } catch {
      // ignore retry hook errors
    }
    dispatchWorkspaceResumeEvent('visibility');
  };

  private handleReload = () => {
    this.clearTimers();
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleCopyDiagnostic = () => {
    const pathname =
      typeof window !== 'undefined' && window.location ? window.location.pathname : 'unknown';
    const summary = formatDiagnosticSummary({
      scope: this.props.scope,
      name: this.state.errorName,
      message: this.state.errorMessage,
      componentStack: this.state.componentStack,
      buildId: getActiveBuildId(),
      pathname,
      accountMode: this.props.diagnosticContext?.accountMode,
      timezone: this.props.diagnosticContext?.timezone,
    });
    const markCopied = () => {
      this.setState({ copiedDiagnostic: true });
      if (this.copyTimer !== null) window.clearTimeout(this.copyTimer);
      this.copyTimer = window.setTimeout(() => {
        this.copyTimer = null;
        this.setState({ copiedDiagnostic: false });
      }, 2000);
    };
    const fallbackCopy = () => {
      try {
        if (typeof document === 'undefined') return;
        const ta = document.createElement('textarea');
        ta.value = summary;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, summary.length);
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) markCopied();
      } catch {
        // ignore fallback copy errors
      }
    };
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(summary)
        .then(markCopied)
        .catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  };

  render() {
    if (this.state.hasError) {
      const scopeTestId = `scoped-error-fallback-${this.props.scope.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      const showDiagnostics =
        !this.state.isChunkFallback &&
        shouldDisplayDiagnosticDetails({
          explicitFlag: this.props.showDiagnosticDetails,
          isDev: detectIsDevEnv(),
        });

      if (this.props.compact) {
        return (
          <div
            data-testid={scopeTestId}
            className={`w-full h-full min-h-[44px] flex items-center justify-center p-2.5 bg-[#090b0f] border border-white/[0.08] rounded-xl text-center ${this.props.fallbackClassName || ''}`}
          >
            <div className="flex flex-wrap items-center justify-center gap-2">
              <span className="text-[11px] font-medium text-slate-300">
                {this.state.isChunkFallback
                  ? `${this.props.scope} update ready`
                  : `${this.props.scope} paused`}
              </span>
              <button
                type="button"
                onClick={this.state.isChunkFallback ? this.handleReload : this.handleRetry}
                className="px-2.5 py-1 rounded-lg bg-[#10b981] hover:bg-[#34d399] text-[#05120d] font-semibold text-[10.5px] transition-colors cursor-pointer"
              >
                {this.state.isChunkFallback ? 'Reload' : 'Retry'}
              </button>
            </div>
          </div>
        );
      }

      const buildId = getActiveBuildId();
      const pathname =
        typeof window !== 'undefined' && window.location ? window.location.pathname : 'unknown';
      const firstThreeStackLines = extractFirstStackLines(this.state.componentStack, 3);
      const accountMode = this.props.diagnosticContext?.accountMode || 'unknown';
      const timezone = this.props.diagnosticContext?.timezone || 'unknown';

      return (
        <div
          data-testid={scopeTestId}
          className={`w-full flex-1 bg-[#090b0f] text-slate-100 flex items-center justify-center p-5 sm:p-6 font-sans ${this.props.fallbackClassName || 'min-h-[360px] h-full'}`}
        >
          <div className="max-w-sm w-full rounded-2xl bg-[#0f131a] border border-white/[0.08] p-5 text-center space-y-4">
            <div className="mx-auto w-10 h-10 rounded-xl bg-sky-400/10 border border-sky-300/20 flex items-center justify-center">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="w-4 h-4 text-sky-300"
                aria-hidden="true"
              >
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <polyline points="21 3 21 9 15 9" />
              </svg>
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-white tracking-tight">
                {this.state.isChunkFallback
                  ? 'Update Available'
                  : `${this.props.scope} Temporarily Paused`}
              </h3>
              <p className="text-[11.5px] leading-relaxed text-slate-400">
                {this.state.isChunkFallback
                  ? 'A newer version is ready. Reload to refresh this panel.'
                  : 'Your account and live session remain active. Retry to restore this panel.'}
              </p>
            </div>

            {showDiagnostics && (
              <details
                open
                data-testid={`${scopeTestId}-diagnostics`}
                className="rounded-xl bg-[#090b0f] border border-sky-300/20 p-3 text-left font-mono text-[10px] select-text"
              >
                <summary className="flex items-center justify-between gap-2 cursor-pointer list-none select-none">
                  <span className="text-sky-300 font-semibold uppercase tracking-wide text-[9.5px] truncate">
                    Error Details ({this.state.errorName || 'Error'})
                  </span>
                  <button
                    type="button"
                    data-testid={`${scopeTestId}-copy-error-btn`}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      this.handleCopyDiagnostic();
                    }}
                    className="shrink-0 px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-slate-200 text-[9.5px] cursor-pointer"
                  >
                    {this.state.copiedDiagnostic ? 'Copied' : 'Copy Error'}
                  </button>
                </summary>
                <div className="mt-2 pt-2 border-t border-white/[0.06] space-y-1.5 select-text">
                  <div className="text-rose-300 break-words leading-snug">
                    <span className="text-slate-400">{this.state.errorName || 'Error'}: </span>
                    {this.state.errorMessage || 'Unknown render error'}
                  </div>
                  <div className="text-slate-400 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[9.5px]">
                    <span>buildId: {buildId}</span>
                    <span className="break-all">path: {pathname}</span>
                    <span>mode: {accountMode}</span>
                    <span>tz: {timezone}</span>
                  </div>
                  {firstThreeStackLines && (
                    <pre className="text-[9px] leading-tight text-slate-400 max-h-24 overflow-y-auto whitespace-pre-wrap break-words pt-1.5 border-t border-white/[0.06] select-text">
                      {firstThreeStackLines}
                    </pre>
                  )}
                </div>
              </details>
            )}

            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                data-testid={`${scopeTestId}-retry-btn`}
                onClick={this.state.isChunkFallback ? this.handleReload : this.handleRetry}
                className="px-4 py-2 rounded-xl bg-[#10b981] hover:bg-[#34d399] text-[#05120d] font-semibold text-xs transition-colors cursor-pointer"
              >
                {this.state.isChunkFallback ? 'Reload Workspace' : 'Retry Panel'}
              </button>
              {!this.state.isChunkFallback && (
                <button
                  type="button"
                  onClick={this.handleReload}
                  className="px-3.5 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-slate-200 font-medium text-xs transition-colors cursor-pointer"
                >
                  Reload
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return <React.Fragment key={this.state.resetKey}>{this.props.children}</React.Fragment>;
  }
}
