import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_CLOCK_EXPIRY_BUFFER_SECONDS,
  getNextValidClockSlot,
  generateValidClockSlots,
  resolveActiveClockExpirySlot,
  stepClockExpirySlot,
  resolveTradeExpiryTiming,
  formatClockSlotHHMM,
  mapTimerDurationToClockInterval,
} from './clockExpiry';

describe('clockExpiry (Fixed Wall-Clock Expiry Mode)', () => {
  it('aligns slots to clean UTC boundaries and enforces the 30s purchase cutoff', () => {
    // 12:04:20.000 UTC -> 12:05:00 is 40s away (>= 30s) -> valid
    const at20s = Date.UTC(2026, 11, 24, 12, 4, 20, 0);
    assert.equal(getNextValidClockSlot(at20s, 60, 30), Date.UTC(2026, 11, 24, 12, 5, 0, 0));
    assert.equal(getNextValidClockSlot(at20s, 300, 30), Date.UTC(2026, 11, 24, 12, 5, 0, 0));
    assert.equal(getNextValidClockSlot(at20s, 900, 30), Date.UTC(2026, 11, 24, 12, 15, 0, 0));
    assert.equal(getNextValidClockSlot(at20s, 1800, 30), Date.UTC(2026, 11, 24, 12, 30, 0, 0));
    assert.equal(getNextValidClockSlot(at20s, 3600, 30), Date.UTC(2026, 11, 24, 13, 0, 0, 0));

    // Exact 30s boundary: 12:04:30.000 UTC -> 12:05:00 is exactly 30s away -> valid
    const at30s = Date.UTC(2026, 11, 24, 12, 4, 30, 0);
    assert.equal(getNextValidClockSlot(at30s, 60, 30), Date.UTC(2026, 11, 24, 12, 5, 0, 0));

    // Past 30s cutoff: 12:04:31.000 UTC -> 12:05:00 is 29s away (< 30s) -> auto-skipped!
    const at31s = Date.UTC(2026, 11, 24, 12, 4, 31, 0);
    assert.equal(getNextValidClockSlot(at31s, 60, 30), Date.UTC(2026, 11, 24, 12, 6, 0, 0));
    assert.equal(getNextValidClockSlot(at31s, 300, 30), Date.UTC(2026, 11, 24, 12, 10, 0, 0));
  });

  it('auto-rolls a previously selected slot forward once time enters the <30s cutoff window', () => {
    const selected1205 = Date.UTC(2026, 11, 24, 12, 5, 0, 0);
    const beforeCutoff = Date.UTC(2026, 11, 24, 12, 4, 25, 0);
    const afterCutoff = Date.UTC(2026, 11, 24, 12, 4, 35, 0);

    // Still valid before cutoff
    assert.equal(resolveActiveClockExpirySlot(selected1205, beforeCutoff), selected1205);
    // Automatically skips 12:05 -> 12:06 once <30s remain
    assert.equal(
      resolveActiveClockExpirySlot(selected1205, afterCutoff),
      Date.UTC(2026, 11, 24, 12, 6, 0, 0)
    );
    // Past or unaligned slots are rejected and snapped to next valid future slot
    const unaligned = Date.UTC(2026, 11, 24, 12, 7, 17, 0);
    assert.equal(
      resolveActiveClockExpirySlot(unaligned, afterCutoff),
      Date.UTC(2026, 11, 24, 12, 6, 0, 0)
    );
  });

  it('steps strictly between valid future clock slots on - / + and never steps into past or negative durations', () => {
    const nowMs = Date.UTC(2026, 11, 24, 12, 4, 35, 0);
    const slots = generateValidClockSlots(nowMs, MIN_CLOCK_EXPIRY_BUFFER_SECONDS);
    assert.ok(slots.length >= 10);

    // All generated slots must be strictly increasing, aligned to :00.000s, and >= 30s away
    for (let i = 0; i < slots.length; i++) {
      assert.equal(slots[i].expiresAtMs % 60_000, 0);
      assert.ok(slots[i].expiresAtMs - nowMs >= 30_000);
      assert.match(slots[i].labelHHMM, /^\d{2}:\d{2}$/);
      if (i > 0) {
        assert.ok(slots[i].expiresAtMs > slots[i - 1].expiresAtMs);
      }
    }

    const first = slots[0].expiresAtMs;
    const second = slots[1].expiresAtMs;
    const third = slots[2].expiresAtMs;
    assert.equal(formatClockSlotHHMM(first), '12:06');
    assert.equal(formatClockSlotHHMM(second), '12:07');

    // Stepping down at the earliest valid slot clamps to the earliest valid future slot
    assert.equal(stepClockExpirySlot(first, 'down', nowMs), first);
    // Stepping up moves strictly to next valid future slot
    assert.equal(stepClockExpirySlot(first, 'up', nowMs), second);
    assert.equal(stepClockExpirySlot(second, 'up', nowMs), third);
    // Stepping back down returns to second, then first
    assert.equal(stepClockExpirySlot(third, 'down', nowMs), second);
    assert.equal(stepClockExpirySlot(second, 'down', nowMs), first);
  });

  it('resolves exact settlement expiresAt and >=30s duration in Clock Mode while leaving Timer Mode untouched', () => {
    // Authoritative synced UTC time (completely independent of skewed local clock)
    const syncedNowMs = Date.UTC(2026, 11, 24, 14, 10, 12, 0);
    const selectedSlotMs = Date.UTC(2026, 11, 24, 14, 15, 0, 0);

    const clockExec = resolveTradeExpiryTiming({
      expiryMode: 'time',
      syncedNowMs,
      timerDurationSeconds: 5, // Even if Timer Mode was 5s, Clock Mode enforces fixed slot & >= 30s
      selectedClockExpiryMs: selectedSlotMs,
    });
    assert.equal(clockExec.usedClockSlot, true);
    assert.equal(clockExec.startTimeMs, syncedNowMs);
    assert.equal(clockExec.endTimeMs, selectedSlotMs);
    assert.equal(clockExec.durationSeconds, 288); // 4m48s to exact 14:15:00 UTC boundary
    assert.ok(clockExec.durationSeconds >= 30);

    // Timer Mode remains strictly duration-based (5s allowed on Self-Capital/Demo, >=30s checked on Funded)
    const timerExec = resolveTradeExpiryTiming({
      expiryMode: 'timer',
      syncedNowMs,
      timerDurationSeconds: 5,
      selectedClockExpiryMs: selectedSlotMs,
    });
    assert.equal(timerExec.usedClockSlot, false);
    assert.equal(timerExec.startTimeMs, syncedNowMs);
    assert.equal(timerExec.endTimeMs, syncedNowMs + 5_000);
    assert.equal(timerExec.durationSeconds, 5);
  });

  it('formats clock readout strictly as HH:MM without seconds and maps timer horizons cleanly', () => {
    assert.equal(formatClockSlotHHMM(Date.UTC(2026, 11, 24, 9, 5, 0, 0)), '09:05');
    assert.equal(formatClockSlotHHMM(Date.UTC(2026, 11, 24, 23, 59, 0, 0)), '23:59');
    assert.equal(mapTimerDurationToClockInterval(60), 60);
    assert.equal(mapTimerDurationToClockInterval(300), 300);
    assert.equal(mapTimerDurationToClockInterval(900), 900);
    assert.equal(mapTimerDurationToClockInterval(1800), 1800);
    assert.equal(mapTimerDurationToClockInterval(3600), 3600);
  });
});
