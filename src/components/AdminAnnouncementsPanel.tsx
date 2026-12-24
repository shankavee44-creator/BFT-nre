import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Loader2,
  Megaphone,
  Pause,
  Play,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import {
  apiAdminCreateAnnouncement,
  apiAdminDeleteAnnouncement,
  apiAdminGetAnnouncements,
  apiAdminUpdateAnnouncement,
} from '../utils/apiClient';
import type {
  AdminAnnouncementRecord,
  AnnouncementSeverity,
} from '../utils/notificationCenter';
import { formatDateTimePartsInTimezone } from '../utils/timezonePreference';
import { useUserTimezone } from '../hooks/useUserTimezone';
import { soundEngine } from '../utils/soundEffects';

interface AdminAnnouncementsPanelProps {
  onFeedback?: (type: 'success' | 'error', message: string) => void;
}

export const AdminAnnouncementsPanel: React.FC<AdminAnnouncementsPanelProps> = ({
  onFeedback,
}) => {
  const { timezone: userTimezone, offsetBadge } = useUserTimezone();
  const [announcements, setAnnouncements] = useState<AdminAnnouncementRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [title, setTitle] = useState<string>('');
  const [message, setMessage] = useState<string>('');
  const [severity, setSeverity] = useState<AnnouncementSeverity>('update');
  const [expiresAtInput, setExpiresAtInput] = useState<string>('');

  const loadAnnouncements = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await apiAdminGetAnnouncements();
      if (res.ok) {
        setAnnouncements(res.announcements);
      } else if (res.error) {
        onFeedback?.('error', res.error);
      }
    } finally {
      setIsLoading(false);
    }
  }, [onFeedback]);

  useEffect(() => {
    void loadAnnouncements();
  }, [loadAnnouncements]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanMsg = message.trim();
    if (!cleanTitle || !cleanMsg) {
      onFeedback?.('error', 'Please enter both a title and announcement message.');
      return;
    }

    soundEngine.playUiClick();
    setIsSubmitting(true);
    try {
      const expiresIso = expiresAtInput ? new Date(expiresAtInput).toISOString() : null;
      const res = await apiAdminCreateAnnouncement({
        title: cleanTitle,
        message: cleanMsg,
        severity,
        expires_at: expiresIso,
      });
      if (res.ok && res.announcement) {
        setAnnouncements((prev) => [res.announcement!, ...prev]);
        setTitle('');
        setMessage('');
        setSeverity('update');
        setExpiresAtInput('');
        onFeedback?.('success', 'Global announcement published to all users.');
      } else {
        onFeedback?.('error', res.error || 'Failed to publish announcement.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleActive = async (item: AdminAnnouncementRecord) => {
    soundEngine.playUiClick();
    setBusyId(item.id);
    try {
      const res = await apiAdminUpdateAnnouncement(item.id, {
        is_active: !item.is_active,
      });
      if (res.ok && res.announcement) {
        setAnnouncements((prev) =>
          prev.map((a) => (a.id === item.id ? res.announcement! : a))
        );
        onFeedback?.(
          'success',
          res.announcement.is_active
            ? 'Announcement activated.'
            : 'Announcement paused.'
        );
      } else {
        onFeedback?.('error', res.error || 'Failed to update announcement.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: AdminAnnouncementRecord) => {
    soundEngine.playUiClick();
    setBusyId(item.id);
    try {
      const res = await apiAdminDeleteAnnouncement(item.id);
      if (res.ok) {
        setAnnouncements((prev) => prev.filter((a) => a.id !== item.id));
        onFeedback?.('success', 'Announcement deleted.');
      } else {
        onFeedback?.('error', res.error || 'Failed to delete announcement.');
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      data-testid="admin-announcements-panel"
      className="max-w-5xl mx-auto space-y-5"
    >
      {/* Composer Card */}
      <section className="rounded-2xl bg-[#0d1016] border border-white/[0.08] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-4 border-b border-white/[0.07]">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-[#7dd3fc]/10 border border-[#7dd3fc]/25 flex items-center justify-center text-[#7dd3fc]">
              <Megaphone className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-[#F5F7FA] tracking-tight">
                Global Announcements Broadcast
              </h2>
              <p className="text-xs text-[#8E96A4] mt-0.5">
                Publish live platform updates or maintenance alerts to every trader's Notification Center.
              </p>
            </div>
          </div>
          <span className="font-mono tabular-nums text-[11px] text-[#7D8590]">
            {offsetBadge}
          </span>
        </div>

        <form onSubmit={handlePublish} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
            <div className="sm:col-span-6">
              <label
                htmlFor="admin-announcement-title"
                className="block text-[11.5px] font-medium text-[#B8C0CC] mb-1.5"
              >
                Title <span className="text-rose-400">*</span>
              </label>
              <input
                id="admin-announcement-title"
                data-testid="admin-announcement-title-input"
                type="text"
                required
                maxLength={140}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Scheduled Maintenance or Platform Upgrade"
                className="w-full h-10 px-3 rounded-lg bg-[#090b0f] border border-white/10 text-xs text-[#F5F7FA] placeholder-[#6B7280] focus:outline-none focus:border-[#7dd3fc]/60 focus:ring-1 focus:ring-[#7dd3fc]/30 transition-colors"
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="admin-announcement-severity"
                className="block text-[11.5px] font-medium text-[#B8C0CC] mb-1.5"
              >
                Severity
              </label>
              <select
                id="admin-announcement-severity"
                data-testid="admin-announcement-severity-select"
                value={severity}
                onChange={(e) => setSeverity(e.target.value as AnnouncementSeverity)}
                className="w-full h-10 px-3 rounded-lg bg-[#090b0f] border border-white/10 text-xs text-[#F5F7FA] focus:outline-none focus:border-[#7dd3fc]/60 focus:ring-1 focus:ring-[#7dd3fc]/30 [color-scheme:dark]"
              >
                <option value="update">Update</option>
                <option value="info">Info</option>
                <option value="maintenance">Maintenance</option>
              </select>
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="admin-announcement-expires"
                className="block text-[11.5px] font-medium text-[#B8C0CC] mb-1.5"
              >
                Expires At (Optional)
              </label>
              <input
                id="admin-announcement-expires"
                data-testid="admin-announcement-expires-input"
                type="datetime-local"
                value={expiresAtInput}
                onChange={(e) => setExpiresAtInput(e.target.value)}
                className="w-full h-10 px-2.5 rounded-lg bg-[#090b0f] border border-white/10 text-xs font-mono tabular-nums text-[#F5F7FA] focus:outline-none focus:border-[#7dd3fc]/60 [color-scheme:dark]"
              />
            </div>

            <div className="sm:col-span-12">
              <label
                htmlFor="admin-announcement-message"
                className="block text-[11.5px] font-medium text-[#B8C0CC] mb-1.5"
              >
                Message <span className="text-rose-400">*</span>
              </label>
              <textarea
                id="admin-announcement-message"
                data-testid="admin-announcement-message-input"
                required
                rows={3}
                maxLength={1200}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Write a clear, concise update for all traders..."
                className="w-full p-3 rounded-lg bg-[#090b0f] border border-white/10 text-xs text-[#F5F7FA] placeholder-[#6B7280] focus:outline-none focus:border-[#7dd3fc]/60 focus:ring-1 focus:ring-[#7dd3fc]/30 resize-none transition-colors"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="submit"
              data-testid="admin-announcement-publish-btn"
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-[#10b981] hover:bg-[#059669] text-[#04140a] text-xs font-semibold cursor-pointer transition-colors disabled:opacity-55"
            >
              {isSubmitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>{isSubmitting ? 'Publishing...' : 'Publish Broadcast'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Published Announcements List */}
      <section className="rounded-2xl bg-[#0d1016] border border-white/[0.08] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-[13.5px] font-semibold text-[#F5F7FA]">
              Published Announcements
            </h3>
            <span className="px-2 py-0.5 rounded bg-white/[0.05] text-[11px] font-mono tabular-nums text-[#9BA3AF]">
              {announcements.length}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void loadAnnouncements()}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#090b0f] border border-white/[0.08] hover:border-[#7dd3fc]/35 text-[11.5px] text-[#CBD5E1] cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#7dd3fc] ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {isLoading && announcements.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#8E96A4]">
            Loading announcements...
          </div>
        ) : announcements.length === 0 ? (
          <div
            data-testid="admin-announcements-empty"
            className="py-12 px-4 text-center space-y-1"
          >
            <p className="text-sm font-medium text-[#E5E7EB]">No announcements published yet</p>
            <p className="text-xs text-[#7D8590]">
              Use the broadcast composer above to send your first site-wide update.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {announcements.map((item) => {
              const isExpired =
                Boolean(item.expires_at) && Date.parse(item.expires_at!) <= Date.now();
              const dp = formatDateTimePartsInTimezone(item.created_at, userTimezone);
              const expDp = item.expires_at
                ? formatDateTimePartsInTimezone(item.expires_at, userTimezone)
                : null;
              const isBusy = busyId === item.id;

              return (
                <div
                  key={item.id}
                  data-testid={`admin-announcement-row-${item.id}`}
                  className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#090b0f] hover:bg-white/[0.02] transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-semibold text-[#F5F7FA]">
                        {item.title}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-medium uppercase tracking-wide border ${
                          item.severity === 'maintenance'
                            ? 'bg-amber-400/10 text-amber-300 border-amber-400/25'
                            : 'bg-[#7dd3fc]/10 text-[#7dd3fc] border-[#7dd3fc]/25'
                        }`}
                      >
                        {item.severity}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium border ${
                          isExpired
                            ? 'bg-rose-500/10 text-rose-300 border-rose-500/25'
                            : item.is_active
                            ? 'bg-[#10b981]/12 text-[#34d399] border-[#10b981]/25'
                            : 'bg-white/[0.05] text-[#9BA3AF] border-white/10'
                        }`}
                      >
                        {item.is_active && !isExpired && <Check className="w-2.5 h-2.5" />}
                        <span>{isExpired ? 'Expired' : item.is_active ? 'Active' : 'Paused'}</span>
                      </span>
                    </div>

                    <p className="text-xs text-[#9BA3AF] leading-relaxed break-words">
                      {item.message}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums text-[10.5px] text-[#6B7280]">
                      <span>
                        Published {dp.dateLine} · {dp.timeLine}
                      </span>
                      {expDp && (
                        <span>
                          Expires {expDp.dateLine} · {expDp.timeLine}
                        </span>
                      )}
                      {item.created_by && <span>by {item.created_by}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid={`admin-announcement-toggle-${item.id}`}
                      disabled={isBusy}
                      onClick={() => void handleToggleActive(item)}
                      className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg bg-[#0d1016] hover:bg-[#141a24] border border-white/10 text-xs font-medium text-[#E5E7EB] cursor-pointer transition-colors disabled:opacity-50"
                    >
                      {item.is_active ? (
                        <>
                          <Pause className="w-3.5 h-3.5 text-amber-300" />
                          <span>Pause</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 text-[#34d399]" />
                          <span>Activate</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      data-testid={`admin-announcement-delete-${item.id}`}
                      disabled={isBusy}
                      onClick={() => void handleDelete(item)}
                      aria-label="Delete announcement"
                      className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-xs font-medium cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
