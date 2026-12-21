import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAttemptExternalConnection,
  computeBackoffDelayMs,
  createInitialReconnectState,
  DEFAULT_WS_BACKOFF_CONFIG,
  recordConnectionFailure,
  recordConnectionSuccess,
} from './marketFeedResilience';

test('handshake failure (e.g. HTTP 530) trips circuit-breaker immediately and falls back to server feed', () => {
  const now = 1_700_000_000_000;
  const initial = createInitialReconnectState(0);
  assert.equal(canAttemptExternalConnection(initial, now), true);

  const result = recordConnectionFailure(initial, now, { isHandshakeFailure: true });
  assert.equal(result.shouldFallbackToServer, true);
  assert.equal(result.retryDelayMs, null);
  assert.equal(result.nextState.mode, 'fallback');
  assert.equal(
    result.nextState.cooldownUntilMs,
    now + DEFAULT_WS_BACKOFF_CONFIG.circuitBreakerCooldownMs
  );

  // Subsequent connection attempts during cooldown are suppressed cleanly
  assert.equal(canAttemptExternalConnection(result.nextState, now + 1000), false);
  assert.equal(canAttemptExternalConnection(result.nextState, now + 60_000), false);
});

test('non-handshake disconnect applies controlled exponential backoff before falling back', () => {
  const now = 1_700_000_000_000;
  const cfg = {
    baseDelayMs: 5000,
    maxDelayMs: 60000,
    maxAttemptsBeforeFallback: 3,
    circuitBreakerCooldownMs: 300_000,
  };

  let state = createInitialReconnectState(0);
  const first = recordConnectionFailure(state, now, { isHandshakeFailure: false, config: cfg });
  assert.equal(first.shouldFallbackToServer, false);
  assert.equal(first.retryDelayMs, 5000);
  assert.equal(first.nextState.mode, 'retrying');

  const second = recordConnectionFailure(first.nextState, now + 5000, {
    isHandshakeFailure: false,
    config: cfg,
  });
  assert.equal(second.shouldFallbackToServer, false);
  assert.equal(second.retryDelayMs, 15000);

  const third = recordConnectionFailure(second.nextState, now + 20000, {
    isHandshakeFailure: false,
    config: cfg,
  });
  assert.equal(third.shouldFallbackToServer, true);
  assert.equal(third.retryDelayMs, null);
  assert.equal(third.nextState.mode, 'fallback');
});

test('recordConnectionSuccess resets failure counters and backoff delay clamps at maxDelayMs', () => {
  const connected = recordConnectionSuccess();
  assert.equal(connected.mode, 'connected');
  assert.equal(connected.failedAttempts, 0);
  assert.equal(connected.cooldownUntilMs, 0);

  assert.equal(computeBackoffDelayMs(1), 5000);
  assert.equal(computeBackoffDelayMs(2), 15000);
  assert.equal(computeBackoffDelayMs(3), 45000);
  assert.equal(computeBackoffDelayMs(4), 60000);
});
