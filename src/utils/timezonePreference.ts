/**
 * Centralized IANA Timezone preference & deterministic formatter for the BFT platform.
 *
 * Design rules:
 * - Default fallback timezone is `Asia/Colombo` (UTC+05:30) when unset or unsupported.
 * - Server truth (`user_profiles.timezone`) is authoritative; `localStorage` is ONLY
 *   a temporary pre-hydration hint and never overrides a persisted server timezone.
 * - Never changes UTC trade settlement timestamps or backend settlement math; only
 *   converts authoritative UTC epochs into the user's selected timezone for display.
 */

export const DEFAULT_USER_TIMEZONE = 'Asia/Colombo';
export const TIMEZONE_HINT_STORAGE_KEY = 'bft_user_timezone_hint';
export const TIMEZONE_CHANGED_EVENT = 'bft-timezone-changed';

export interface TimezoneOption {
  iana: string;
  city: string;
  region: string;
  country: string;
}

export const CURATED_TIMEZONE_OPTIONS: readonly TimezoneOption[] = [
  { iana: 'Asia/Colombo', city: 'Colombo', region: 'Sri Lanka', country: 'Sri Lanka' },
  { iana: 'UTC', city: 'UTC', region: 'Coordinated Universal Time', country: 'Global' },
  { iana: 'Europe/London', city: 'London', region: 'United Kingdom', country: 'United Kingdom' },
  { iana: 'Europe/Berlin', city: 'Berlin', region: 'Germany', country: 'Germany' },
  { iana: 'Europe/Paris', city: 'Paris', region: 'France', country: 'France' },
  { iana: 'Europe/Zurich', city: 'Zurich', region: 'Switzerland', country: 'Switzerland' },
  { iana: 'Europe/Istanbul', city: 'Istanbul', region: 'Turkey', country: 'Turkey' },
  { iana: 'Europe/Moscow', city: 'Moscow', region: 'Russia', country: 'Russia' },
  { iana: 'Asia/Dubai', city: 'Dubai', region: 'UAE', country: 'United Arab Emirates' },
  { iana: 'Asia/Riyadh', city: 'Riyadh', region: 'Saudi Arabia', country: 'Saudi Arabia' },
  { iana: 'Asia/Karachi', city: 'Karachi', region: 'Pakistan', country: 'Pakistan' },
  { iana: 'Asia/Kolkata', city: 'Mumbai / Delhi', region: 'India', country: 'India' },
  { iana: 'Asia/Dhaka', city: 'Dhaka', region: 'Bangladesh', country: 'Bangladesh' },
  { iana: 'Asia/Bangkok', city: 'Bangkok', region: 'Thailand', country: 'Thailand' },
  { iana: 'Asia/Jakarta', city: 'Jakarta', region: 'Indonesia', country: 'Indonesia' },
  { iana: 'Asia/Singapore', city: 'Singapore', region: 'Singapore', country: 'Singapore' },
  { iana: 'Asia/Kuala_Lumpur', city: 'Kuala Lumpur', region: 'Malaysia', country: 'Malaysia' },
  { iana: 'Asia/Hong_Kong', city: 'Hong Kong', region: 'China', country: 'Hong Kong' },
  { iana: 'Asia/Manila', city: 'Manila', region: 'Philippines', country: 'Philippines' },
  { iana: 'Asia/Tokyo', city: 'Tokyo', region: 'Japan', country: 'Japan' },
  { iana: 'Asia/Seoul', city: 'Seoul', region: 'South Korea', country: 'South Korea' },
  { iana: 'Australia/Sydney', city: 'Sydney', region: 'Australia', country: 'Australia' },
  { iana: 'Pacific/Auckland', city: 'Auckland', region: 'New Zealand', country: 'New Zealand' },
  { iana: 'America/New_York', city: 'New York', region: 'US Eastern', country: 'United States' },
  { iana: 'America/Chicago', city: 'Chicago', region: 'US Central', country: 'United States' },
  { iana: 'America/Denver', city: 'Denver', region: 'US Mountain', country: 'United States' },
  { iana: 'America/Los_Angeles', city: 'Los Angeles', region: 'US Pacific', country: 'United States' },
  { iana: 'America/Toronto', city: 'Toronto', region: 'Canada', country: 'Canada' },
  { iana: 'America/Mexico_City', city: 'Mexico City', region: 'Mexico', country: 'Mexico' },
  { iana: 'America/Sao_Paulo', city: 'Sao Paulo', region: 'Brazil', country: 'Brazil' },
  { iana: 'America/Argentina/Buenos_Aires', city: 'Buenos Aires', region: 'Argentina', country: 'Argentina' },
  { iana: 'Africa/Lagos', city: 'Lagos', region: 'Nigeria', country: 'Nigeria' },
  { iana: 'Africa/Johannesburg', city: 'Johannesburg', region: 'South Africa', country: 'South Africa' },
  { iana: 'Africa/Cairo', city: 'Cairo', region: 'Egypt', country: 'Egypt' },
  { iana: 'Africa/Nairobi', city: 'Nairobi', region: 'Kenya', country: 'Kenya' },
] as const;

const SAFE_IANA_PATTERN = /^[A-Za-z0-9_+\-/]{2,64}$/;

/**
 * Strictly validates an IANA timezone identifier using `Intl.DateTimeFormat`.
 */
export function isValidIanaTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string') return false;
  const trimmed = tz.trim();
  if (!trimmed || !SAFE_IANA_PATTERN.test(trimmed)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

/**
 * Normalizes any timezone input to a guaranteed valid IANA string,
 * falling back to `Asia/Colombo` (or custom fallback).
 */
export function normalizeUserTimezone(
  rawTz: unknown,
  fallback: string = DEFAULT_USER_TIMEZONE
): string {
  if (isValidIanaTimezone(rawTz)) {
    return rawTz.trim();
  }
  return isValidIanaTimezone(fallback) ? fallback : DEFAULT_USER_TIMEZONE;
}

/**
 * Detects the browser's current IANA timezone if available and valid;
 * otherwise returns `Asia/Colombo`.
 */
export function detectBrowserTimezone(): string {
  try {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValidIanaTimezone(detected)) {
      return detected;
    }
  } catch {
    // Fallback below
  }
  return DEFAULT_USER_TIMEZONE;
}

// Runtime active timezone state (single client-side source of truth synced from server profile)
let activeTimezoneMemory: string | null = null;

function readHintFromStorage(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(TIMEZONE_HINT_STORAGE_KEY);
    return isValidIanaTimezone(raw) ? raw.trim() : null;
  } catch {
    return null;
  }
}

function writeHintToStorage(tz: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(TIMEZONE_HINT_STORAGE_KEY, tz);
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Returns the currently active user timezone for UI formatting.
 * Uses in-memory server-hydrated timezone first, then temporary pre-hydration
 * localStorage hint, then browser auto-detect or `Asia/Colombo`.
 */
export function getActiveUserTimezone(): string {
  if (activeTimezoneMemory && isValidIanaTimezone(activeTimezoneMemory)) {
    return activeTimezoneMemory;
  }
  const hint = readHintFromStorage();
  if (hint) {
    return hint;
  }
  return DEFAULT_USER_TIMEZONE;
}

/**
 * Sets the active user timezone (called on server hydration or explicit user save)
 * and broadcasts a lightweight DOM event so Clock Mode, Chart, Payments, and Notifications
 * immediately re-render in the chosen timezone.
 */
export function setActiveUserTimezone(
  rawTz: unknown,
  options?: { persistHint?: boolean; emitEvent?: boolean }
): string {
  const normalized = normalizeUserTimezone(rawTz, DEFAULT_USER_TIMEZONE);
  const changed = activeTimezoneMemory !== normalized;
  activeTimezoneMemory = normalized;

  if (options?.persistHint !== false) {
    writeHintToStorage(normalized);
  }

  if (changed && options?.emitEvent !== false && typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(TIMEZONE_CHANGED_EVENT, {
        detail: { timezone: normalized },
      })
    );
  }

  return normalized;
}

/**
 * Clears in-memory timezone cache (useful for unit tests and sign-out).
 */
export function resetActiveUserTimezoneCache(): void {
  activeTimezoneMemory = null;
}

/**
 * Computes the exact UTC offset badge (e.g., `UTC+05:30`, `UTC-05:00`, `UTC+00:00`)
 * for a given IANA timezone at `referenceMs` (accounting for DST automatically).
 */
export function formatUtcOffsetBadge(
  timeZone: string = getActiveUserTimezone(),
  referenceMs: number = Date.now()
): string {
  const safeTz = normalizeUserTimezone(timeZone);
  const date = new Date(Number.isFinite(referenceMs) ? referenceMs : Date.now());
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      timeZoneName: 'shortOffset',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const offsetPart = parts.find((p) => p.type === 'timeZoneName')?.value || 'GMT';
    if (offsetPart === 'GMT' || offsetPart === 'UTC') {
      return 'UTC+00:00';
    }
    const match = offsetPart.match(/([+-])(\d{1,2})(?::?(\d{2}))?/);
    if (match) {
      const sign = match[1];
      const hh = match[2].padStart(2, '0');
      const mm = (match[3] || '00').padStart(2, '0');
      return `UTC${sign}${hh}:${mm}`;
    }
  } catch {
    // Fallback calculation below
  }

  // Fallback via wall-clock comparison against UTC
  try {
    const wall = getDatePartsInTimezone(date.getTime(), safeTz);
    const asUtcMs = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, 0, 0);
    const roundedRefMs = Math.floor(date.getTime() / 60_000) * 60_000;
    const diffMin = Math.round((asUtcMs - roundedRefMs) / 60_000);
    const sign = diffMin >= 0 ? '+' : '-';
    const absMin = Math.abs(diffMin);
    const hh = String(Math.floor(absMin / 60)).padStart(2, '0');
    const mm = String(absMin % 60).padStart(2, '0');
    return `UTC${sign}${hh}:${mm}`;
  } catch {
    return 'UTC+05:30';
  }
}

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dateDDMMYYYY: string;
  timeHHMM: string;
}

/**
 * Extracts deterministic calendar & 24-hour clock parts in any IANA timezone (no seconds).
 */
export function getDatePartsInTimezone(
  rawValue: number | string | Date,
  timeZone: string = getActiveUserTimezone()
): ZonedDateParts {
  let safeTz = 'UTC';
  try {
    safeTz = normalizeUserTimezone(timeZone);
  } catch {
    safeTz = 'UTC';
  }
  const d = rawValue instanceof Date ? rawValue : new Date(rawValue);
  if (Number.isNaN(d.getTime())) {
    return {
      year: 1970,
      month: 1,
      day: 1,
      hour: 0,
      minute: 0,
      dateDDMMYYYY: '--/--/----',
      timeHHMM: '--:--',
    };
  }

  let parts: Intl.DateTimeFormatPart[] | null = null;
  if (isValidIanaTimezone(safeTz)) {
    try {
      parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: safeTz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(d);
    } catch {
      try {
        parts = new Intl.DateTimeFormat('en-GB', {
          timeZone: safeTz,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).formatToParts(d);
      } catch {
        parts = null;
      }
    }
  }

  if (!parts) {
    const yearStr = String(d.getUTCFullYear());
    const monthStr = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dayStr = String(d.getUTCDate()).padStart(2, '0');
    const hourStr = String(d.getUTCHours()).padStart(2, '0');
    const minuteStr = String(d.getUTCMinutes()).padStart(2, '0');
    return {
      year: Number(yearStr),
      month: Number(monthStr),
      day: Number(dayStr),
      hour: Number(hourStr),
      minute: Number(minuteStr),
      dateDDMMYYYY: `${dayStr}/${monthStr}/${yearStr}`,
      timeHHMM: `${hourStr}:${minuteStr}`,
    };
  }

  const lookup = (type: Intl.DateTimeFormatPartTypes): string =>
    parts!.find((p) => p.type === type)?.value || '';

  const yearStr = lookup('year') || '1970';
  const monthStr = lookup('month').padStart(2, '0') || '01';
  const dayStr = lookup('day').padStart(2, '0') || '01';
  const rawHour = lookup('hour');
  const hourNum = rawHour === '24' ? 0 : Number(rawHour || 0);
  const hourStr = String(Number.isFinite(hourNum) ? hourNum : 0).padStart(2, '0');
  const minuteStr = lookup('minute').padStart(2, '0') || '00';

  return {
    year: Number(yearStr) || 1970,
    month: Number(monthStr) || 1,
    day: Number(dayStr) || 1,
    hour: Number(hourStr) || 0,
    minute: Number(minuteStr) || 0,
    dateDDMMYYYY: `${dayStr}/${monthStr}/${yearStr}`,
    timeHHMM: `${hourStr}:${minuteStr}`,
  };
}

/**
 * Formats a UTC epoch / ISO timestamp into strict 24-hour `HH:MM` (no seconds)
 * in the specified or active user IANA timezone.
 */
export function formatTimeHHMMInTimezone(
  rawValue: number | string | Date | null | undefined,
  timeZone?: string
): string {
  if (rawValue === null || rawValue === undefined || rawValue === '') return '--:--';
  const d = rawValue instanceof Date ? rawValue : new Date(rawValue);
  if (Number.isNaN(d.getTime())) return '--:--';
  const resolvedTz = timeZone ? normalizeUserTimezone(timeZone) : getActiveUserTimezone();
  return getDatePartsInTimezone(d, resolvedTz).timeHHMM;
}

/**
 * Formats a UTC epoch / ISO timestamp into `{ dateLine: 'DD/MM/YYYY', timeLine: 'HH:MM' }`
 * (strictly no seconds) in the specified or active user IANA timezone.
 */
export function formatDateTimePartsInTimezone(
  rawValue: number | string | Date | null | undefined,
  timeZone?: string
): { dateLine: string; timeLine: string } {
  if (rawValue === null || rawValue === undefined || rawValue === '') {
    return { dateLine: '--/--/----', timeLine: '--:--' };
  }
  const d = rawValue instanceof Date ? rawValue : new Date(rawValue);
  if (Number.isNaN(d.getTime())) {
    return { dateLine: '--/--/----', timeLine: '--:--' };
  }
  const resolvedTz = timeZone ? normalizeUserTimezone(timeZone) : getActiveUserTimezone();
  const parts = getDatePartsInTimezone(d, resolvedTz);
  return {
    dateLine: parts.dateDDMMYYYY,
    timeLine: parts.timeHHMM,
  };
}

/**
 * Returns the full option list, dynamically prepending the user's current IANA zone
 * if it is a valid IANA zone not already in the curated list.
 */
export function getAvailableTimezoneOptions(
  currentTimezone?: string | null,
  referenceMs: number = Date.now()
): Array<TimezoneOption & { offsetBadge: string; displayLabel: string }> {
  const list: TimezoneOption[] = [...CURATED_TIMEZONE_OPTIONS];
  const normalizedCurrent =
    currentTimezone && isValidIanaTimezone(currentTimezone) ? currentTimezone.trim() : null;

  if (normalizedCurrent && !list.some((item) => item.iana === normalizedCurrent)) {
    const cityGuess = normalizedCurrent.split('/').pop()?.replace(/_/g, ' ') || normalizedCurrent;
    list.unshift({
      iana: normalizedCurrent,
      city: cityGuess,
      region: normalizedCurrent,
      country: normalizedCurrent.split('/')[0] || 'Custom',
    });
  }

  return list.map((item) => {
    const offsetBadge = formatUtcOffsetBadge(item.iana, referenceMs);
    return {
      ...item,
      offsetBadge,
      displayLabel: `${item.city} — ${item.region} (${offsetBadge})`,
    };
  });
}
