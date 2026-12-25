import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {
  RETRY_WINDOW_MS,
  computeBoundaryRetryAction,
  dispatchWorkspaceResumeEvent,
  getActiveBuildId,
  isStaleChunkError,
  isWorkspaceHiddenOrResuming,
  markWorkspaceResuming,
  recordRenderErrorDiagnostic,
  tryGuardedChunkReload,
} from './utils/workspaceRecovery.ts';

function installWorkspaceRecoveryListeners(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const win = window as Window & { __bftRecoveryInstalled?: boolean };
  if (win.__bftRecoveryInstalled) return;
  win.__bftRecoveryInstalled = true;

  const buildId = getActiveBuildId();

  // Recover transparently from stale Vite/SPA hashed chunks after a deploy
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    tryGuardedChunkReload({ buildId });
  });

  window.addEventListener('unhandledrejection', (event) => {
    if (isStaleChunkError(event.reason)) {
      const result = tryGuardedChunkReload({ buildId });
      if (result.reloaded) {
        event.preventDefault();
      }
    }
  });

  // Silent bfcache / mobile tab-switch resume: never show a blocking modal/prompt
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      dispatchWorkspaceResumeEvent('pageshow');
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      dispatchWorkspaceResumeEvent('visibility');
    } else {
      markWorkspaceResuming(Date.now());
    }
  });

  window.addEventListener('online', () => {
    dispatchWorkspaceResumeEvent('online');
  });
}

installWorkspaceRecoveryListeners();

interface RootErrorBoundaryState {
  hasError: boolean;
  isChunkFallback: boolean;
  resetKey: number;
  autoRetryCount: number;
  lastErrorAtMs: number;
}

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  RootErrorBoundaryState
> {
  private retryTimer: number | null = null;
  private stabilityTimer: number | null = null;

  state: RootErrorBoundaryState = {
    hasError: false,
    isChunkFallback: false,
    resetKey: 0,
    autoRetryCount: 0,
    lastErrorAtMs: 0,
  };

  static getDerivedStateFromError(): Partial<RootErrorBoundaryState> {
    return { hasError: true };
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
        this.setState({ autoRetryCount: 0, lastErrorAtMs: 0 });
      }
    }, RETRY_WINDOW_MS);
  }

  componentDidMount() {
    if (this.state.autoRetryCount > 0 || this.state.lastErrorAtMs > 0) {
      this.setState({ autoRetryCount: 0, lastErrorAtMs: 0 });
    }
  }

  componentWillUnmount() {
    this.clearTimers();
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    recordRenderErrorDiagnostic({
      scope: 'Root',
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

  private handleHardReload = () => {
    this.clearTimers();
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleRetryMount = () => {
    this.clearTimers();
    this.setState((prev) => ({
      hasError: false,
      isChunkFallback: false,
      resetKey: prev.resetKey + 1,
      autoRetryCount: 0,
      lastErrorAtMs: 0,
    }));
    dispatchWorkspaceResumeEvent('visibility');
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          data-testid="workspace-recovery-fallback"
          className="min-h-screen bg-[#090b0f] text-slate-100 flex items-center justify-center p-6 font-sans"
        >
          <div className="max-w-sm w-full rounded-2xl bg-[#0f131a] border border-white/[0.08] p-6 text-center space-y-5 shadow-xl">
            <div className="mx-auto w-11 h-11 rounded-xl bg-sky-400/10 border border-sky-300/20 flex items-center justify-center">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="w-5 h-5 text-sky-300"
                aria-hidden="true"
              >
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <polyline points="21 3 21 9 15 9" />
              </svg>
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold tracking-tight text-white">
                {this.state.isChunkFallback ? 'Update Available' : 'Unable to Render View'}
              </h2>
              <p className="text-xs leading-relaxed text-slate-400">
                {this.state.isChunkFallback
                  ? 'A newer version of Binaryfundedtrader is ready. Reload to sync your latest live workspace.'
                  : 'A display error persisted after automatic recovery. Reload to re-sync your live account and chart.'}
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={this.handleHardReload}
                className="px-4 py-2.5 rounded-xl bg-[#10b981] hover:bg-[#34d399] text-[#05120d] font-semibold text-xs transition-colors cursor-pointer"
              >
                Reload Workspace
              </button>
              {!this.state.isChunkFallback && (
                <button
                  type="button"
                  onClick={this.handleRetryMount}
                  className="px-4 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-slate-200 font-medium text-xs transition-colors cursor-pointer"
                >
                  Try Again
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

createRoot(document.getElementById('root')!).render(
  <RootErrorBoundary>
    <App />
  </RootErrorBoundary>
);
