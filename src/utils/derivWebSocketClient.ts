/**
 * Resilient Deriv WebSocket API Client with Controlled Backoff & Server Fallback
 *
 * By default, Deriv synthetic assets (R_100, R_75, R_50, R_25, R_10) are served
 * cleanly by our authoritative server/Worker `/api/market/snapshot` & `/api/market/live-prices`
 * endpoints so browser clients never spam Cloudflare 530 WebSocket handshake errors.
 *
 * External browser WebSocket streaming can be opted in via `VITE_ENABLE_EXTERNAL_DERIV_WS=true`
 * (or `connect({ force: true })`), and if an external handshake fails (e.g. HTTP 530 / close 1006),
 * this client immediately engages controlled exponential backoff + a session circuit-breaker
 * and falls back smoothly to the server snapshot/live price feed without console spam.
 */

import {
  canAttemptExternalConnection,
  createInitialReconnectState,
  DEFAULT_WS_BACKOFF_CONFIG,
  recordConnectionFailure,
  recordConnectionSuccess,
  type ReconnectState,
} from './marketFeedResilience';

export interface DerivTick {
  symbol: string;
  price: number;
  time: number; // epoch ms
  bid?: number;
  ask?: number;
}

export interface DerivCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export type DerivWsMode = 'idle' | 'connected' | 'retrying' | 'fallback';

type TickCallback = (tick: DerivTick) => void;
type CandleCallback = (candles: DerivCandle[]) => void;
type FallbackCallback = (reason: string) => void;

const COOLDOWN_STORAGE_KEY = 'bft_deriv_ws_cooldown_until_v1';

function readPersistedCooldown(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.sessionStorage?.getItem(COOLDOWN_STORAGE_KEY);
    const parsed = Number(raw || 0);
    return Number.isFinite(parsed) && parsed > Date.now() ? parsed : 0;
  } catch {
    return 0;
  }
}

function persistCooldown(cooldownUntilMs: number): void {
  if (typeof window === 'undefined') return;
  try {
    if (cooldownUntilMs > Date.now()) {
      window.sessionStorage?.setItem(COOLDOWN_STORAGE_KEY, String(cooldownUntilMs));
    } else {
      window.sessionStorage?.removeItem(COOLDOWN_STORAGE_KEY);
    }
  } catch {
    // Ignore restricted storage environments
  }
}

function isExternalDerivWsEnabled(): boolean {
  try {
    const envVal = (import.meta as any)?.env?.VITE_ENABLE_EXTERNAL_DERIV_WS;
    return String(envVal || '').trim().toLowerCase() === 'true';
  } catch {
    return false;
  }
}

class DerivWebSocketClient {
  private ws: WebSocket | null = null;
  private url = 'wss://ws.derivws.com/websockets/v3?app_id=1089';
  private isConnected = false;
  private openedAtLeastOnce = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private tickSubscribers: Map<string, Set<TickCallback>> = new Map();
  private candleSubscribers: Map<string, Set<CandleCallback>> = new Map();
  private fallbackListeners: Set<FallbackCallback> = new Set();
  private activeSubscriptions: Set<string> = new Set();
  private reqIdCounter = 1;
  private reconnectState: ReconnectState = createInitialReconnectState(readPersistedCooldown());
  private currentActiveDerivSymbol: string | null = null;

  public getMode(): DerivWsMode {
    return this.reconnectState.mode;
  }

  public addFallbackListener(cb: FallbackCallback): () => void {
    this.fallbackListeners.add(cb);
    return () => {
      this.fallbackListeners.delete(cb);
    };
  }

  private notifyFallback(reason: string): void {
    for (const cb of this.fallbackListeners) {
      try {
        cb(reason);
      } catch {
        // ignore callback errors
      }
    }
  }

  private teardownSocket(): void {
    const sock = this.ws;
    this.ws = null;
    this.isConnected = false;
    if (!sock) return;
    try {
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      if (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING) {
        sock.close();
      }
    } catch {
      // ignore close errors
    }
  }

  private handleConnectionFailure(isHandshakeFailure: boolean, reason: string): void {
    this.teardownSocket();
    const result = recordConnectionFailure(this.reconnectState, Date.now(), {
      isHandshakeFailure,
      config: DEFAULT_WS_BACKOFF_CONFIG,
    });
    this.reconnectState = result.nextState;

    if (result.nextState.cooldownUntilMs > 0) {
      persistCooldown(result.nextState.cooldownUntilMs);
    }

    if (result.shouldFallbackToServer) {
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.notifyFallback(reason);
      return;
    }

    if (result.retryDelayMs && !this.reconnectTimer && this.activeSubscriptions.size > 0) {
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        if (this.activeSubscriptions.size > 0) {
          this.connect({ force: true });
        }
      }, result.retryDelayMs);
    }
  }

  public connect(options?: { force?: boolean }): void {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;

    // Default to our authoritative server/Worker market snapshot & live price feed
    // unless external browser Deriv WS is explicitly enabled.
    if (!options?.force && !isExternalDerivWsEnabled()) {
      this.reconnectState = { ...this.reconnectState, mode: 'fallback' };
      return;
    }

    if (!canAttemptExternalConnection(this.reconnectState, Date.now(), DEFAULT_WS_BACKOFF_CONFIG)) {
      this.reconnectState = { ...this.reconnectState, mode: 'fallback' };
      return;
    }

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    try {
      this.openedAtLeastOnce = false;
      const socket = new WebSocket(this.url);
      this.ws = socket;

      socket.onopen = () => {
        if (this.ws !== socket) return;
        this.isConnected = true;
        this.openedAtLeastOnce = true;
        this.reconnectState = recordConnectionSuccess();
        persistCooldown(0);
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        for (const sym of this.activeSubscriptions) {
          this.sendSubscription(sym);
        }
      };

      socket.onmessage = (event) => {
        if (this.ws !== socket) return;
        try {
          const data = JSON.parse(event.data);
          this.handleMessage(data);
        } catch {
          // ignore malformed payload
        }
      };

      socket.onerror = () => {
        if (this.ws !== socket) return;
        // Handshake error (e.g., HTTP 530 / origin blocked) fires error before open.
        // Tear down cleanly and fall back without retrying every second.
        this.handleConnectionFailure(!this.openedAtLeastOnce, 'ws_handshake_error');
      };

      socket.onclose = (ev) => {
        if (this.ws !== socket) return;
        const handshakeFailed = !this.openedAtLeastOnce || ev.code === 1006;
        this.handleConnectionFailure(handshakeFailed, `ws_closed_${ev.code || 0}`);
      };
    } catch {
      this.handleConnectionFailure(true, 'ws_init_exception');
    }
  }

  public mapToDerivSymbol(symbol: string): string {
    const clean = (symbol || '').toUpperCase().trim();
    if (
      clean.includes('R_') ||
      clean.includes('1HZ') ||
      clean.includes('BOOM') ||
      clean.includes('CRASH')
    ) {
      return clean;
    }
    if (clean.startsWith('FRX') || clean.startsWith('CRY')) {
      return clean;
    }
    if (clean === 'EUR/USD' || clean.includes('EUR/USD')) return 'frxEURUSD';
    if (clean === 'GBP/USD' || clean.includes('GBP/USD')) return 'frxGBPUSD';
    if (clean === 'USD/JPY' || clean.includes('USD/JPY')) return 'frxUSDJPY';
    if (clean === 'AUD/USD' || clean.includes('AUD/USD')) return 'frxAUDUSD';
    if (clean === 'GBP/JPY' || clean.includes('GBP/JPY')) return 'frxGBPJPY';

    return 'R_100';
  }

  public unsubscribeAll(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    for (const sym of Array.from(this.activeSubscriptions)) {
      this.sendUnsubscription(sym);
    }
    this.tickSubscribers.clear();
    this.candleSubscribers.clear();
    this.activeSubscriptions.clear();
    this.currentActiveDerivSymbol = null;
  }

  public subscribeTicks(symbol: string, callback: TickCallback): () => void {
    const derivSym = this.mapToDerivSymbol(symbol);

    if (this.currentActiveDerivSymbol && this.currentActiveDerivSymbol !== derivSym) {
      this.unsubscribeAll();
    }
    this.currentActiveDerivSymbol = derivSym;

    if (!this.tickSubscribers.has(derivSym)) {
      this.tickSubscribers.set(derivSym, new Set());
    }
    this.tickSubscribers.get(derivSym)!.add(callback);
    this.activeSubscriptions.add(derivSym);

    if (this.isConnected && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendUnsubscription(derivSym);
      this.sendSubscription(derivSym);
    } else if (typeof window !== 'undefined') {
      this.connect();
    }

    return () => {
      const set = this.tickSubscribers.get(derivSym);
      if (set) {
        set.delete(callback);
        if (set.size === 0) {
          this.tickSubscribers.delete(derivSym);
          this.activeSubscriptions.delete(derivSym);
          if (this.currentActiveDerivSymbol === derivSym) {
            this.currentActiveDerivSymbol = null;
          }
          this.sendUnsubscription(derivSym);
        }
      }
    };
  }

  private sendSubscription(derivSym: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(
        JSON.stringify({
          ticks_history: derivSym,
          adjust_start_time: 1,
          count: 100,
          end: 'latest',
          start: 1,
          style: 'ticks',
          subscribe: 1,
          req_id: this.reqIdCounter++,
        })
      );
    } catch {
      // ignore send error
    }
  }

  private sendUnsubscription(_derivSym?: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(
        JSON.stringify({
          forget_all: 'ticks',
          req_id: this.reqIdCounter++,
        })
      );
      this.ws.send(
        JSON.stringify({
          forget_all: 'candles',
          req_id: this.reqIdCounter++,
        })
      );
    } catch {
      // ignore
    }
  }

  private handleMessage(data: any) {
    if (!data) return;

    if ((data.msg_type === 'tick' || data.msg_type === 'history') && data.tick) {
      const t = data.tick;
      const derivSym = t.symbol;
      const price = Number(t.quote);
      const time = Number(t.epoch) * 1000 || Date.now();

      if (
        !Number.isNaN(price) &&
        derivSym &&
        derivSym === this.currentActiveDerivSymbol &&
        this.activeSubscriptions.has(derivSym)
      ) {
        const subs = this.tickSubscribers.get(derivSym);
        if (subs && subs.size > 0) {
          const tickObj: DerivTick = { symbol: derivSym, price, time };
          for (const cb of subs) {
            try {
              cb(tickObj);
            } catch {
              // ignore
            }
          }
        }
      }
    }
  }
}

export const derivClient = new DerivWebSocketClient();
