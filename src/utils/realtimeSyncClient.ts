/**
 * Authenticated dual-layer real-time Neon DB-to-UI sync client:
 *
 * Layer 1 (Primary Live Push when `NEON_REALTIME_SECRET` is configured server-side):
 *   Fetches short-lived, opaque, user-scoped sealed query capabilities from
 *   `POST /api/realtime/capabilities` (never exposes secrets or raw SQL to browser),
 *   opens a `@neon/realtime/client` WebSocket, and triggers an immediate authenticated
 *   snapshot hydration whenever any user-scoped row changes in Neon PostgreSQL.
 *
 * Layer 2 (Always-on Authenticated SSE Stream):
 *   Uses `fetch` + `ReadableStream` (not EventSource) so bearer tokens stay in the
 *   `Authorization` header and are never leaked in query strings or server logs.
 *
 * Both layers pause cleanly when the tab is hidden and pair with the existing
 * 4s polling fallback + immediate post-mutation `requestAccountStateSync()`.
 */

import { getApiBaseUrl, getStoredAuthToken } from "./apiClient";
import {
  REALTIME_INVALIDATION_EVENTS,
  type RealtimeInvalidationEvent,
} from "./neonRealtimeSnapshot";
import { WORKSPACE_RESUME_EVENT } from "./workspaceRecovery";

export interface RealtimeStreamHandlers {
  onSnapshot: (snapshot: Record<string, any>) => void;
  onInvalidate?: (eventName: RealtimeInvalidationEvent, payload: Record<string, any>) => void;
  onStatusChange?: (connected: boolean) => void;
}

function buildAuthHeaders(accept: string): Record<string, string> {
  const token = getStoredAuthToken();
  const headers: Record<string, string> = {
    Accept: accept,
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

/**
 * Fetches an authoritative zero-cache snapshot directly from Neon PostgreSQL
 * (`/api/realtime/snapshot`) covering balances, 2FA, KYC, trades, transactions,
 * withdrawals, bonuses, and affiliate commissions.
 */
export async function fetchAuthoritativeRealtimeSnapshot(
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  status: number;
  aborted?: boolean;
  endpoint?: string;
  data: Record<string, any> | null;
}> {
  if (typeof fetch === "undefined") {
    return { ok: false, status: 0, data: null };
  }
  const endpoints = ["/api/realtime/snapshot", "/api/dashboard"];
  let lastStatus = 0;

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(`${getApiBaseUrl()}${endpoint}`, {
        method: "GET",
        headers: buildAuthHeaders("application/json"),
        credentials: "include",
        cache: "no-store",
        signal,
      });
      lastStatus = res.status;
      if (res.status === 401 || res.status === 403) {
        return { ok: false, status: res.status, endpoint, data: null };
      }
      if (!res.ok) {
        // Fall through to /api/dashboard if snapshot route returns 404 or 5xx
        continue;
      }
      const data = await res.json().catch(() => null);
      if (data?.ok) {
        return { ok: true, status: res.status, endpoint, data };
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || signal?.aborted) {
        return { ok: false, status: 0, aborted: true, endpoint, data: null };
      }
      lastStatus = 0;
    }
  }
  return { ok: false, status: lastStatus, data: null };
}

export function startAuthenticatedRealtimeStream(
  handlers: RealtimeStreamHandlers
): () => void {
  if (typeof window === "undefined" || typeof fetch === "undefined") {
    return () => {};
  }

  let disposed = false;
  let activeController: AbortController | null = null;
  let reconnectTimer: number | null = null;
  let retryDelayMs = 1500;
  let lastVersion = "";

  // Neon Realtime sealed-query WebSocket state (only used when backend reports enabled: true)
  let wsClient: { close: () => void; subscribe: (q: any, opts?: any) => any } | null = null;
  let wsSubscriptions: Array<{ unsubscribe: () => void }> = [];
  let wsRenewTimer: number | null = null;
  let wsHydrateTimer: number | null = null;
  let wsConnecting = false;
  let wsLastFailureAtMs = 0;

  const clearReconnect = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const clearWsTimers = () => {
    if (wsRenewTimer !== null) {
      window.clearTimeout(wsRenewTimer);
      wsRenewTimer = null;
    }
    if (wsHydrateTimer !== null) {
      window.clearTimeout(wsHydrateTimer);
      wsHydrateTimer = null;
    }
  };

  const teardownNeonRealtimeWs = () => {
    clearWsTimers();
    for (const sub of wsSubscriptions) {
      try {
        sub.unsubscribe();
      } catch {
        // ignore unsubscribe errors
      }
    }
    wsSubscriptions = [];
    if (wsClient) {
      try {
        wsClient.close();
      } catch {
        // ignore close errors
      }
      wsClient = null;
    }
  };

  const fetchSnapshotOnce = async () => {
    if (disposed || document.visibilityState !== "visible") return;
    try {
      const snapRes = await fetchAuthoritativeRealtimeSnapshot();
      if (!snapRes.ok || !snapRes.data) return;
      const parsed = snapRes.data;
      if (!parsed.version || parsed.version !== lastVersion) {
        if (parsed.version) lastVersion = String(parsed.version);
        handlers.onSnapshot(parsed);
      }
    } catch {
      // Transient network error — SSE + polling remain active
    }
  };

  const scheduleWsHydration = () => {
    if (disposed || wsHydrateTimer !== null) return;
    wsHydrateTimer = window.setTimeout(() => {
      wsHydrateTimer = null;
      lastVersion = "";
      if (handlers.onInvalidate) {
        handlers.onInvalidate("account_updated", {
          type: "account_updated",
          source: "neon_realtime_ws",
          syncedAt: new Date().toISOString(),
        });
      }
      void fetchSnapshotOnce();
    }, 100);
  };

  const connectNeonRealtimeSealed = async () => {
    if (disposed || wsConnecting || document.visibilityState !== "visible") return;
    // Avoid hammering /api/realtime/capabilities on repeated focus events after a failure
    if (wsLastFailureAtMs > 0 && Date.now() - wsLastFailureAtMs < 30_000) return;
    wsConnecting = true;
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/realtime/capabilities`, {
        method: "POST",
        headers: {
          ...buildAuthHeaders("application/json"),
          "Content-Type": "application/json",
        },
        credentials: "include",
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) {
        wsLastFailureAtMs = Date.now();
        teardownNeonRealtimeWs();
        return;
      }
      if (!res.ok || disposed) {
        wsLastFailureAtMs = Date.now();
        return;
      }
      const data = await res.json().catch(() => null);
      if (!data?.enabled || !data?.url || !data?.capabilities || disposed) {
        // Server does not have NEON_REALTIME_SECRET configured yet — stay cleanly on SSE.
        wsLastFailureAtMs = Date.now();
        return;
      }

      wsLastFailureAtMs = 0;
      const { createRealtimeClient } = await import("@neon/realtime/client");
      if (disposed) return;

      teardownNeonRealtimeWs();
      const client = createRealtimeClient({
        url: String(data.url),
        logLevel: "silent",
      });
      wsClient = client;

      const capEntries = Object.values(data.capabilities).filter(
        (cap: any) => cap && typeof cap.capability === "string"
      );

      for (const sealedQuery of capEntries) {
        let initialSeen = false;
        const sub = client.subscribe(sealedQuery as any, { materialize: false });
        sub.onUpdate(() => {
          if (!initialSeen) {
            initialSeen = true;
            return;
          }
          scheduleWsHydration();
        });
        wsSubscriptions.push(sub);
      }

      // Renew short-lived sealed capabilities safely before expiry
      const expiresAt = Number(data.expiresAt || 0);
      if (Number.isFinite(expiresAt) && expiresAt > Date.now() + 20_000) {
        const renewInMs = Math.max(15_000, expiresAt - Date.now() - 15_000);
        wsRenewTimer = window.setTimeout(() => {
          wsRenewTimer = null;
          void connectNeonRealtimeSealed();
        }, renewInMs);
      }
    } catch {
      // Gracefully keep SSE + polling running if WS or capabilities are unavailable
      wsLastFailureAtMs = Date.now();
      teardownNeonRealtimeWs();
    } finally {
      wsConnecting = false;
    }
  };

  const scheduleReconnect = (delayMs: number) => {
    if (disposed || document.visibilityState !== "visible") return;
    clearReconnect();
    reconnectTimer = window.setTimeout(() => {
      void connectSse();
    }, delayMs);
  };

  const processEventBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    if (
      (REALTIME_INVALIDATION_EVENTS as readonly string[]).includes(eventName)
    ) {
      // Reset local dedup version so the next snapshot frame is guaranteed to apply
      lastVersion = "";
      try {
        const parsed = JSON.parse(dataLines.join("\n"));
        handlers.onInvalidate?.(eventName as RealtimeInvalidationEvent, parsed);
      } catch {
        handlers.onInvalidate?.(eventName as RealtimeInvalidationEvent, {
          type: eventName,
          source: "neon",
          syncedAt: new Date().toISOString(),
        });
      }
      return;
    }
    if (eventName === "snapshot") {
      try {
        const parsed = JSON.parse(dataLines.join("\n"));
        if (parsed?.ok && (!parsed.version || parsed.version !== lastVersion)) {
          if (parsed.version) lastVersion = String(parsed.version);
          handlers.onSnapshot(parsed);
        }
      } catch {
        // Ignore malformed SSE payload chunks
      }
    }
  };

  const connectSse = async () => {
    if (disposed || document.visibilityState !== "visible") return;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;

    try {
      const res = await fetch(`${getApiBaseUrl()}/api/realtime/stream`, {
        method: "GET",
        headers: buildAuthHeaders("text/event-stream"),
        credentials: "include",
        cache: "no-store",
        signal: controller.signal,
      });

      if (res.status === 401 || res.status === 403) {
        handlers.onStatusChange?.(false);
        teardownNeonRealtimeWs();
        return;
      }
      if (!res.ok || !res.body) {
        handlers.onStatusChange?.(false);
        retryDelayMs = Math.min(retryDelayMs * 1.5, 12000);
        scheduleReconnect(retryDelayMs);
        return;
      }

      retryDelayMs = 1500;
      handlers.onStatusChange?.(true);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let idleTimer: number | null = null;
      const clearIdleWatchdog = () => {
        if (idleTimer !== null) {
          window.clearTimeout(idleTimer);
          idleTimer = null;
        }
      };
      const resetIdleWatchdog = () => {
        clearIdleWatchdog();
        idleTimer = window.setTimeout(() => {
          // Silently stalled stream (common on edge proxies / Worker limits): abort and fall back to polling
          if (!controller.signal.aborted) {
            controller.abort();
          }
        }, 18000);
      };

      try {
        resetIdleWatchdog();
        while (!disposed && !controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          resetIdleWatchdog();
          buffer += decoder.decode(value, { stream: true });
          let boundaryIdx = buffer.indexOf("\n\n");
          while (boundaryIdx !== -1) {
            const block = buffer.slice(0, boundaryIdx);
            buffer = buffer.slice(boundaryIdx + 2);
            processEventBlock(block);
            boundaryIdx = buffer.indexOf("\n\n");
          }
        }
      } finally {
        clearIdleWatchdog();
      }

      handlers.onStatusChange?.(false);
      if (!disposed && document.visibilityState === "visible") {
        // Bounded SSE stream closed normally or timed out — reconnect swiftly while 3s poll continues
        scheduleReconnect(1500);
      }
    } catch {
      if (disposed) return;
      handlers.onStatusChange?.(false);
      if (controller.signal.aborted && document.visibilityState !== "visible") {
        return;
      }
      retryDelayMs = Math.min(retryDelayMs * 1.5, 12000);
      scheduleReconnect(retryDelayMs);
    }
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === "visible") {
      void connectSse();
      void connectNeonRealtimeSealed();
    } else {
      clearReconnect();
      activeController?.abort();
      teardownNeonRealtimeWs();
      handlers.onStatusChange?.(false);
    }
  };

  const handleFocus = () => {
    if (document.visibilityState === "visible") {
      if (!activeController || activeController.signal.aborted) {
        void connectSse();
      }
      if (!wsClient) {
        void connectNeonRealtimeSealed();
      }
    }
  };

  const handlePageShow = (event: PageTransitionEvent) => {
    if (event.persisted) {
      handleFocus();
    }
  };

  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("focus", handleFocus);
  window.addEventListener("pageshow", handlePageShow);
  window.addEventListener(WORKSPACE_RESUME_EVENT, handleFocus);
  void connectSse();
  void connectNeonRealtimeSealed();

  return () => {
    disposed = true;
    clearReconnect();
    activeController?.abort();
    teardownNeonRealtimeWs();
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    window.removeEventListener("focus", handleFocus);
    window.removeEventListener("pageshow", handlePageShow);
    window.removeEventListener(WORKSPACE_RESUME_EVENT, handleFocus);
    handlers.onStatusChange?.(false);
  };
}
