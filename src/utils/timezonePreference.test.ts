import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_USER_TIMEZONE,
  formatDateTimePartsInTimezone,
  formatTimeHHMMInTimezone,
  formatUtcOffsetBadge,
  getActiveUserTimezone,
  getAvailableTimezoneOptions,
  isValidIanaTimezone,
  normalizeUserTimezone,
  resetActiveUserTimezoneCache,
  setActiveUserTimezone,
} from './timezonePreference';

test('validates IANA timezones and defaults cleanly to Asia/Colombo (UTC+05:30)', () => {
  resetActiveUserTimezoneCache();
  assert.equal(DEFAULT_USER_TIMEZONE, 'Asia/Colombo');
  assert.equal(getActiveUserTimezone(), 'Asia/Colombo');

  assert.equal(isValidIanaTimezone('Asia/Colombo'), true);
  assert.equal(isValidIanaTimezone('America/New_York'), true);
  assert.equal(isValidIanaTimezone('UTC'), true);
  assert.equal(isValidIanaTimezone('Invalid/Mars_City'), false);
  assert.equal(isValidIanaTimezone('<script>alert(1)</script>'), false);
  assert.equal(isValidIanaTimezone(''), false);

  assert.equal(normalizeUserTimezone('Europe/London'), 'Europe/London');
  assert.equal(normalizeUserTimezone('not-a-zone'), 'Asia/Colombo');
  assert.equal(formatUtcOffsetBadge('Asia/Colombo', Date.UTC(2026, 11, 24, 12, 0, 0)), 'UTC+05:30');
  assert.equal(formatUtcOffsetBadge('UTC', Date.UTC(2026, 11, 24, 12, 0, 0)), 'UTC+00:00');
});

test('converts authoritative UTC epochs into user timezone HH:MM and DD/MM/YYYY without seconds', () => {
  // 2026-12-24 20:45:37 UTC
  // Asia/Colombo (+05:30) -> 25/12/2026 02:15
  // America/New_York (-05:00 in Dec) -> 24/12/2026 15:45
  const epochMs = Date.UTC(2026, 11, 24, 20, 45, 37);

  assert.equal(formatTimeHHMMInTimezone(epochMs, 'UTC'), '20:45');
  assert.equal(formatTimeHHMMInTimezone(epochMs, 'Asia/Colombo'), '02:15');
  assert.equal(formatTimeHHMMInTimezone(epochMs, 'America/New_York'), '15:45');

  assert.deepEqual(formatDateTimePartsInTimezone(epochMs, 'Asia/Colombo'), {
    dateLine: '25/12/2026',
    timeLine: '02:15',
  });
  assert.deepEqual(formatDateTimePartsInTimezone(epochMs, 'America/New_York'), {
    dateLine: '24/12/2026',
    timeLine: '15:45',
  });

  // Never includes seconds
  assert.equal(/^\d{2}:\d{2}$/.test(formatTimeHHMMInTimezone(epochMs, 'Asia/Colombo')), true);
});

test('server-hydrated timezone updates active formatter immediately and exposes custom valid zones in catalog', () => {
  resetActiveUserTimezoneCache();
  setActiveUserTimezone('Asia/Tokyo', { persistHint: false, emitEvent: false });
  assert.equal(getActiveUserTimezone(), 'Asia/Tokyo');

  const epochMs = Date.UTC(2026, 11, 24, 12, 0, 0);
  // 12:00 UTC -> 21:00 JST (+09:00)
  assert.equal(formatTimeHHMMInTimezone(epochMs), '21:00');

  const options = getAvailableTimezoneOptions('Pacific/Honolulu', epochMs);
  assert.equal(options[0].iana, 'Pacific/Honolulu');
  assert.equal(options.some((o) => o.iana === 'Asia/Colombo'), true);

  resetActiveUserTimezoneCache();
});
