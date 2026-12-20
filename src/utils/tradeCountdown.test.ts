import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTradeCountdown, formatTradeCountdownFromMs } from './tradeCountdown';

test('formatTradeCountdown formats >= 3600s strictly as zero-padded HH:MM:SS', () => {
  assert.equal(formatTradeCountdown(14400), '04:00:00');
  assert.equal(formatTradeCountdown(14318), '03:58:38');
  assert.equal(formatTradeCountdown(14317), '03:58:37');
  assert.equal(formatTradeCountdown(3600), '01:00:00');
  assert.equal(formatTradeCountdown(3661), '01:01:01');
});

test('formatTradeCountdown formats < 3600s strictly as zero-padded MM:SS', () => {
  assert.equal(formatTradeCountdown(3599), '59:59');
  assert.equal(formatTradeCountdown(865), '14:25');
  assert.equal(formatTradeCountdown(60), '01:00');
  assert.equal(formatTradeCountdown(5), '00:05');
  assert.equal(formatTradeCountdown(0), '00:00');
  assert.equal(formatTradeCountdown(-12), '00:00');
  assert.equal(formatTradeCountdown(Number.NaN), '00:00');
});

test('formatTradeCountdownFromMs rounds remaining ms up to next second cleanly', () => {
  assert.equal(formatTradeCountdownFromMs(14317_200), '03:58:38');
  assert.equal(formatTradeCountdownFromMs(14317_000), '03:58:37');
  assert.equal(formatTradeCountdownFromMs(3600_000), '01:00:00');
  assert.equal(formatTradeCountdownFromMs(3599_000), '59:59');
  assert.equal(formatTradeCountdownFromMs(0), '00:00');
});
