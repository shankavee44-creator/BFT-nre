import React from 'react';
import {
  RETRY_WINDOW_MS,
  computeBoundaryRetryAction,
  dispatchWorkspaceResumeEvent,
  getActiveBuildId,
  isWorkspaceHiddenOrResuming,
  recordRenderErrorDiagnostic,
  tryGuardedChunkReload,
} from '../utils/workspaceRecovery.ts';

export interface ScopedErrorBoundaryProps {
  /** Human-readable area label logged in diagnostics (e.g. "Chart", "Notifications", "Timezone"). */
  scope: string;
  /** Compact inline fallback for embedded widgets (drawer, card, chart, table). */
  compact?: boolean;
  /** Optional values that reset the boundary and retry counter when changed (e.g. symbol, timeframe, tab). */
  resetKeys?: ReadonlyArray<unknown>;
  children: React.ReactNode;
}

interface ScopedErrorBoundaryState {
  hasError: boolean;
  isChunkFallback: boolean;
  errorMessage: string;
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

  state: ScopedErrorBoundaryState = {
    hasError: false,
    isChunkFallback: false,
    errorMessage: '',
    resetKey: 0,
    autoRetryCount: 0,
    lastErrorAtMs: 0,
  };

  static getDerivedStateFromError(error: unknown): Partial<ScopedErrorBoundaryState> {
    const message =
      error && typeof error === 'object' && 'message' in error
        ? String((error as { message?: unknown }).message || '')
        : String(error || '');
    return { hasError: true, errorMessage: message };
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
  }

  private scheduleStabilityReset() {
    if (this.stabilityTimer !== null) {
      window.clearTimeout(this.stabilityTimer);
    }
    this.stabilityTimer = window.setTimeout(() => {
      this.stabilityTimer = null;
      if (!this.state.hasError && this.state.autoRetryCount > 0) {
        this.setState({ autoRetryCount: 0, lastErrorAtMs: 0, errorMessage: '' });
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
      this.setState((prev) => ({
        hasError: false,
        isChunkFallback: false,
        errorMessage: '',
        resetKey: prev.resetKey + 1,
        autoRetryCount: 0,
        lastErrorAtMs: 0,
      }));
    }
  }

  componentWillUnmount() {
    this.clearTimers();
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    recordRenderErrorDiagnostic({
      scope: this.props.scope,
      error,
      componentStack: errorInfo?.componentStack || '',
      buildId: getActiveBuildId(),
    });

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
        this.setState({
          hasError: true,
          isChunkFallback: true,
          lastErrorAtMs: decision.nextLastErrorAtMs,
        });
      }
      return;
    }

    if (decision.action === 'silent_retry') {
      const applyRetry = () => {
        this.retryTimer = null;
        this.setState((prev) => ({
          hasError: false,
          isChunkFallback: false,
          errorMessage: '',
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

    this.setState({
      hasError: true,
      isChunkFallback: false,
      autoRetryCount: decision.nextRetryCount,
      lastErrorAtMs: decision.nextLastErrorAtMs,
    });
  }

  private handleRetry = () => {
    this.clearTimers();
    this.setState((prev) => ({
      hasError: false,
      isChunkFallback: false,
      errorMessage: '',
      resetKey: prev.resetKey + 1,
      autoRetryCount: 0,
      lastErrorAtMs: 0,
    }));
    dispatchWorkspaceResumeEvent('visibility');
  };

  private handleReload = () => {
    this.clearTimers();
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      if (this.props.compact) {
        return (
          <div
            data-testid={`scoped-error-fallback-${this.props.scope.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
            className="w-full h-full min-h-[44px] flex items-center justify-center p-2.5 bg-[#090b0f] border border-white/[0.08] rounded-xl text-center"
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

      return (
        <div
          data-testid={`scoped-error-fallback-${this.props.scope.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
          className="w-full min-h-[240px] bg-[#090b0f] text-slate-100 flex items-center justify-center p-6 font-sans"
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
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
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
