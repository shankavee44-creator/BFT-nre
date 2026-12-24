import React, { useEffect, useMemo, useState } from 'react';
import { Check, Clock, Globe, Loader2, Search, Sparkles } from 'lucide-react';
import {
  detectBrowserTimezone,
  getAvailableTimezoneOptions,
  normalizeUserTimezone,
  setActiveUserTimezone,
} from '../utils/timezonePreference';
import { useUserTimezone } from '../hooks/useUserTimezone';
import { apiUpdateProfileTimezone } from '../utils/apiClient';
import { soundEngine } from '../utils/soundEffects';

interface ProfileTimezoneCardProps {
  profileTimezone?: string | null;
  onTimezoneSaved?: (timezone: string, updatedUser?: Record<string, any>) => void;
}

export const ProfileTimezoneCard: React.FC<ProfileTimezoneCardProps> = ({
  profileTimezone,
  onTimezoneSaved,
}) => {
  const { timezone: activeTimezone, offsetBadge, previewHHMM } = useUserTimezone(profileTimezone);
  const [selectedTz, setSelectedTz] = useState<string>(() =>
    normalizeUserTimezone(profileTimezone || activeTimezone)
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    const resolved = normalizeUserTimezone(profileTimezone || activeTimezone);
    setSelectedTz(resolved);
  }, [profileTimezone, activeTimezone]);

  const allOptions = useMemo(
    () => getAvailableTimezoneOptions(selectedTz),
    [selectedTz]
  );

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allOptions;
    const matches = allOptions.filter(
      (opt) =>
        opt.city.toLowerCase().includes(q) ||
        opt.region.toLowerCase().includes(q) ||
        opt.country.toLowerCase().includes(q) ||
        opt.iana.toLowerCase().includes(q) ||
        opt.offsetBadge.toLowerCase().includes(q)
    );
    // Keep currently selected timezone in list so controlled <select> never loses value
    if (matches.length > 0 && !matches.some((m) => m.iana === selectedTz)) {
      const current = allOptions.find((m) => m.iana === selectedTz);
      if (current) return [current, ...matches];
    }
    return matches.length > 0 ? matches : allOptions;
  }, [allOptions, searchQuery, selectedTz]);

  const persistTimezone = async (nextTz: string) => {
    const normalized = normalizeUserTimezone(nextTz);
    setSelectedTz(normalized);
    setActiveUserTimezone(normalized);
    setIsSaving(true);
    setSaveStatus('idle');
    setErrorText(null);

    try {
      const res = await apiUpdateProfileTimezone(normalized);
      if (res.ok) {
        const confirmed = normalizeUserTimezone(res.timezone || normalized);
        setSelectedTz(confirmed);
        setActiveUserTimezone(confirmed);
        setSaveStatus('saved');
        onTimezoneSaved?.(confirmed, res.user);
        setTimeout(() => {
          setSaveStatus((prev) => (prev === 'saved' ? 'idle' : prev));
        }, 3000);
      } else {
        setSaveStatus('error');
        setErrorText(res.error || 'Could not sync timezone to server.');
      }
    } catch {
      setSaveStatus('error');
      setErrorText('Network error while saving timezone.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAutoDetect = () => {
    soundEngine.playUiClick();
    const detected = detectBrowserTimezone();
    setSearchQuery('');
    void persistTimezone(detected);
  };

  return (
    <section
      data-testid="profile-timezone-card"
      aria-label="Trading Timezone"
      className="rounded-2xl bg-[#090b0f] border border-white/10 p-5 sm:p-5 space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-[#0d1016] border border-[#7dd3fc]/20 flex items-center justify-center text-[#7dd3fc] shrink-0">
            <Globe className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h3 className="text-[14px] font-semibold text-[#F5F7FA] tracking-tight leading-tight">
              Trading Timezone
            </h3>
            <p className="text-[11px] text-[#8E96A4] mt-0.5 leading-snug">
              Used for Clock Mode expiry slots, chart labels, payments, and alerts.
            </p>
          </div>
        </div>

        {/* Live HH:MM Preview (no ticking seconds) + UTC Offset Badge */}
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            data-testid="profile-timezone-preview"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0d1016] border border-white/[0.08] font-mono tabular-nums text-xs font-semibold text-[#F5F7FA]"
          >
            <Clock className="w-3 h-3 text-[#7dd3fc]" />
            <span>{previewHHMM}</span>
          </span>
          <span
            data-testid="profile-timezone-offset"
            className="px-2 py-1 rounded-md bg-[#7dd3fc]/[0.10] border border-[#7dd3fc]/25 font-mono tabular-nums text-[11px] font-medium text-[#7dd3fc]"
          >
            {offsetBadge}
          </span>
        </div>
      </div>

      {/* Compact Search + Select + Auto Detect */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
        <div className="sm:col-span-4 relative">
          <Search
            className="w-3.5 h-3.5 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter city or UTC..."
            aria-label="Filter timezones"
            data-testid="profile-timezone-search"
            className="w-full h-9 pl-8 pr-2.5 rounded-lg bg-[#0d1016] border border-white/10 text-xs text-[#E5E7EB] placeholder-[#6B7280] focus:outline-none focus:border-[#7dd3fc]/60 focus:ring-1 focus:ring-[#7dd3fc]/35 transition-colors"
          />
        </div>

        <div className="sm:col-span-6">
          <select
            id="profile-timezone-select"
            data-testid="profile-timezone-select"
            aria-label="Select IANA Timezone"
            value={selectedTz}
            disabled={isSaving}
            onChange={(e) => {
              soundEngine.playUiClick();
              void persistTimezone(e.target.value);
            }}
            className="w-full h-9 px-3 rounded-lg bg-[#0d1016] border border-white/10 text-xs font-medium text-[#F5F7FA] focus:outline-none focus:border-[#7dd3fc]/60 focus:ring-1 focus:ring-[#7dd3fc]/35 transition-colors [color-scheme:dark] cursor-pointer disabled:opacity-60"
          >
            {filteredOptions.map((opt) => (
              <option key={opt.iana} value={opt.iana} className="bg-[#090b0f] text-[#F5F7FA]">
                {opt.displayLabel}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2">
          <button
            type="button"
            data-testid="profile-timezone-auto-btn"
            onClick={handleAutoDetect}
            disabled={isSaving}
            title="Auto-detect device timezone"
            className="w-full h-9 px-3 rounded-lg bg-[#0d1016] hover:bg-[#141923] border border-white/10 hover:border-[#7dd3fc]/35 text-[#E5E7EB] hover:text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#7dd3fc]" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-[#7dd3fc]" />
            )}
            <span>Auto</span>
          </button>
        </div>
      </div>

      {/* Inline Status Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-0.5">
        <span className="font-mono text-[#7D8590] truncate">
          Zone: <span className="text-[#CBD5E1]">{selectedTz}</span>
        </span>

        {saveStatus === 'saved' && (
          <span
            data-testid="profile-timezone-saved"
            className="inline-flex items-center gap-1 text-[#34d399] font-medium"
          >
            <Check className="w-3.5 h-3.5 text-[#10b981]" />
            <span>Timezone synced across devices</span>
          </span>
        )}
        {saveStatus === 'error' && errorText && (
          <span data-testid="profile-timezone-error" className="text-rose-400 font-medium">
            {errorText}
          </span>
        )}
      </div>
    </section>
  );
};
