import { useEffect, useState } from 'react';
import {
  TIMEZONE_CHANGED_EVENT,
  formatTimeHHMMInTimezone,
  formatUtcOffsetBadge,
  getActiveUserTimezone,
  normalizeUserTimezone,
} from '../utils/timezonePreference';

export interface ActiveTimezoneState {
  timezone: string;
  offsetBadge: string;
  previewHHMM: string;
}

/**
 * Subscribes to the authoritative active user IANA timezone and keeps a
 * minute-aligned `HH:MM` preview (strictly no ticking seconds).
 */
export function useUserTimezone(overrideTimezone?: string | null): ActiveTimezoneState {
  const [timezone, setTimezone] = useState<string>(() =>
    overrideTimezone ? normalizeUserTimezone(overrideTimezone) : getActiveUserTimezone()
  );
  const [minuteTick, setMinuteTick] = useState<number>(() => Math.floor(Date.now() / 60_000));

  useEffect(() => {
    if (overrideTimezone) {
      setTimezone(normalizeUserTimezone(overrideTimezone));
    }
  }, [overrideTimezone]);

  useEffect(() => {
    const handleTimezoneChange = (event: Event) => {
      const detailTz = (event as CustomEvent<{ timezone?: string }>)?.detail?.timezone;
      setTimezone(detailTz ? normalizeUserTimezone(detailTz) : getActiveUserTimezone());
    };
    window.addEventListener(TIMEZONE_CHANGED_EVENT, handleTimezoneChange);
    return () => window.removeEventListener(TIMEZONE_CHANGED_EVENT, handleTimezoneChange);
  }, []);

  useEffect(() => {
    // Align timer to minute boundaries so preview stays accurate without 1s ticking noise
    let intervalId: ReturnType<typeof setInterval> | null = null;
    const msIntoMinute = Date.now() % 60_000;
    const delayToNextMinute = Math.max(250, 60_000 - msIntoMinute + 50);

    const timeoutId = setTimeout(() => {
      setMinuteTick(Math.floor(Date.now() / 60_000));
      intervalId = setInterval(() => {
        setMinuteTick(Math.floor(Date.now() / 60_000));
      }, 60_000);
    }, delayToNextMinute);

    return () => {
      clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);
    };
  }, []);

  const refMs = minuteTick * 60_000;
  return {
    timezone,
    offsetBadge: formatUtcOffsetBadge(timezone, refMs),
    previewHHMM: formatTimeHHMMInTimezone(Date.now(), timezone),
  };
}
