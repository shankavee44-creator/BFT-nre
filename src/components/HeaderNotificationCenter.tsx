import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  CheckCheck,
  Megaphone,
  RefreshCw,
  Wrench,
  X,
} from 'lucide-react';
import {
  filterNotificationsByTab,
  isSuppressedUserNotification,
  type NotificationFeedItem,
  type NotificationFilterTab,
} from '../utils/notificationCenter';
import { apiGetNotifications, apiMarkNotificationsRead } from '../utils/apiClient';
import { formatDateTimePartsInTimezone } from '../utils/timezonePreference';
import { useUserTimezone } from '../hooks/useUserTimezone';
import { soundEngine } from '../utils/soundEffects';

export interface HeaderNotificationCenterProps {
  userId?: string | null;
  compact?: boolean;
  buttonTestId?: string;
}

const FILTER_TABS: readonly { id: NotificationFilterTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'updates', label: 'Updates' },
  { id: 'payments', label: 'Payments' },
];

export const HeaderNotificationCenter: React.FC<HeaderNotificationCenterProps> = ({
  userId,
  compact = false,
  buttonTestId = 'header-notifications-bell-btn',
}) => {
  const { timezone: userTimezone, offsetBadge } = useUserTimezone();
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<NotificationFilterTab>('all');
  const [items, setItems] = useState<NotificationFeedItem[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isMarkingRead, setIsMarkingRead] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const lastScrollMsRef = useRef<number>(0);

  const fetchNotifications = useCallback(async (opts?: { silent?: boolean }) => {
    if (inFlightRef.current && opts?.silent) return;
    if (opts?.silent && Date.now() - lastScrollMsRef.current < 450) return;
    inFlightRef.current = true;
    if (!opts?.silent) setIsLoading(true);
    try {
      const res = await apiGetNotifications();
      if (res && res.ok) {
        const safeItems = Array.isArray(res.notifications)
          ? res.notifications.filter(
              (item): item is NotificationFeedItem =>
                Boolean(item && typeof item === 'object') &&
                !isSuppressedUserNotification(item.title, item.message)
            )
          : [];
        const safeUnread =
          typeof res.unreadCount === 'number' && Number.isFinite(res.unreadCount)
            ? Math.min(safeItems.filter((n) => !n.isRead).length, Math.max(0, Math.floor(res.unreadCount)))
            : 0;
        setItems(safeItems);
        setUnreadCount(safeUnread);
      }
    } catch {
      // Preserve last known state on transient network failure
    } finally {
      inFlightRef.current = false;
      if (!opts?.silent) setIsLoading(false);
    }
  }, []);

  // Hydrate on mount & user switch
  useEffect(() => {
    void fetchNotifications({ silent: false });
  }, [fetchNotifications, userId]);

  // Re-sync on visibilitychange, window focus, and SSE realtime invalidation events
  useEffect(() => {
    const handleReSync = () => {
      if (document.visibilityState === 'hidden') return;
      void fetchNotifications({ silent: true });
    };
    const handleStreamNotice = (event: Event) => {
      const detail = (event as CustomEvent<{ unreadCount?: number }>)?.detail;
      if (typeof detail?.unreadCount === 'number') {
        setUnreadCount(detail.unreadCount);
      }
      void fetchNotifications({ silent: true });
    };

    window.addEventListener('focus', handleReSync);
    document.addEventListener('visibilitychange', handleReSync);
    window.addEventListener('bft-notifications-updated', handleStreamNotice);
    window.addEventListener('bft-payments-updated', handleReSync);
    window.addEventListener('bft-withdrawals-updated', handleReSync);

    return () => {
      window.removeEventListener('focus', handleReSync);
      document.removeEventListener('visibilitychange', handleReSync);
      window.removeEventListener('bft-notifications-updated', handleStreamNotice);
      window.removeEventListener('bft-payments-updated', handleReSync);
      window.removeEventListener('bft-withdrawals-updated', handleReSync);
    };
  }, [fetchNotifications]);

  // Close on outside click or Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const filteredItems = useMemo(
    () => filterNotificationsByTab(items, activeTab),
    [items, activeTab]
  );

  const handleToggleOpen = () => {
    soundEngine.playUiClick();
    const next = !isOpen;
    setIsOpen(next);
    if (next) {
      void fetchNotifications({ silent: items.length > 0 });
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0 || isMarkingRead) return;
    soundEngine.playUiClick();
    setIsMarkingRead(true);
    // Optimistic update
    setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setUnreadCount(0);
    try {
      const res = await apiMarkNotificationsRead({ markAll: true });
      const nextCount = res.ok && typeof res.unreadCount === 'number' ? res.unreadCount : 0;
      setUnreadCount(nextCount);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('bft-notifications-updated', { detail: { unreadCount: nextCount } })
        );
      }
    } finally {
      setIsMarkingRead(false);
    }
  };

  const handleMarkItemRead = async (item: NotificationFeedItem) => {
    if (item.isRead) return;
    setItems((prev) =>
      prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n))
    );
    const optimisticNext = Math.max(0, unreadCount - 1);
    setUnreadCount(optimisticNext);
    const res = await apiMarkNotificationsRead({ notificationId: item.id, markAll: false });
    const nextCount =
      res.ok && typeof res.unreadCount === 'number' ? res.unreadCount : optimisticNext;
    setUnreadCount(nextCount);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('bft-notifications-updated', { detail: { unreadCount: nextCount } })
      );
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-testid={buttonTestId}
        aria-label="Notifications"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        title="Notifications & Site Updates"
        onClick={handleToggleOpen}
        className={`relative border transition-colors cursor-pointer flex items-center justify-center ${
          compact ? 'w-[26px] h-[26px] rounded-full' : 'p-2 rounded-xl'
        } ${
          isOpen
            ? 'bg-[#0e1520] border-[#7dd3fc]/45 text-white'
            : compact
            ? 'bg-transparent hover:bg-white/[0.06] border-transparent text-[#CBD5E1] hover:text-white'
            : 'bg-[#11141A] hover:bg-[#171B23] border-white/[0.08] text-[#9BA3AF] hover:text-white'
        }`}
      >
        <Bell className={compact ? 'w-[15px] h-[15px] stroke-[1.9]' : 'w-4 h-4'} />
        {unreadCount > 0 && (
          <span
            data-testid="header-notifications-unread-badge"
            className={
              compact
                ? 'absolute top-0.5 right-0.5 min-w-[13px] h-[13px] px-0.5 rounded-full bg-[#F6465D] text-white font-mono tabular-nums text-[8.5px] font-bold flex items-center justify-center border border-[#090b0f] leading-none'
                : 'absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-[#10b981] text-[#05150d] font-mono tabular-nums text-[9.5px] font-bold flex items-center justify-center border border-[#090b0f] leading-none'
            }
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="notification-center-popover"
            data-testid="notification-center-popover"
            role="dialog"
            aria-label="Notification Center"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.13, ease: [0.22, 1, 0.36, 1] }}
            style={{ willChange: 'transform, opacity' }}
            className={`fixed inset-x-2.5 ${
              compact ? 'top-[52px]' : 'top-[62px]'
            } sm:inset-auto sm:absolute sm:right-0 sm:top-full sm:mt-2 sm:w-[390px] z-[90] rounded-xl sm:rounded-2xl bg-[#090b0f] border border-white/[0.10] shadow-none sm:shadow-[0_24px_60px_rgba(0,0,0,0.85)] overflow-hidden flex flex-col max-h-[min(520px,calc(100vh-88px))]`}
          >
            {/* Header */}
            <div className="px-4 py-3 bg-[#0d1016] border-b border-white/[0.07] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[13.5px] font-semibold text-[#F5F7FA] tracking-tight">
                  Notifications
                </span>
                {unreadCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-[#10b981]/15 border border-[#10b981]/30 text-[#34d399] font-mono tabular-nums text-[10px] font-semibold">
                    {unreadCount} new
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    data-testid="notifications-mark-all-read-btn"
                    disabled={isMarkingRead}
                    onClick={handleMarkAllRead}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-[#7dd3fc] hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>Mark all read</span>
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Refresh notifications"
                  onClick={() => {
                    soundEngine.playUiClick();
                    void fetchNotifications({ silent: false });
                  }}
                  className="p-1.5 rounded-md text-[#7D8590] hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-[#7dd3fc]' : ''}`} />
                </button>
                <button
                  type="button"
                  aria-label="Close notifications"
                  onClick={() => setIsOpen(false)}
                  className="p-1.5 rounded-md text-[#7D8590] hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Filter Pills (`All` / `Updates` / `Payments`) */}
            <div className="px-4 py-2.5 bg-[#090b0f] border-b border-white/[0.06] flex items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="Filter notifications"
                className="inline-flex items-center p-0.5 rounded-lg bg-[#0d1016] border border-white/[0.07]"
              >
                {FILTER_TABS.map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      data-testid={`notifications-filter-${tab.id}`}
                      onClick={() => {
                        soundEngine.playUiClick();
                        setActiveTab(tab.id);
                      }}
                      className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#7dd3fc]/[0.14] border border-[#7dd3fc]/25 text-[#F5F7FA]'
                          : 'border border-transparent text-[#8E96A4] hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <span className="font-mono tabular-nums text-[10px] text-[#6B7280]">
                {offsetBadge}
              </span>
            </div>

            {/* Notification Feed */}
            <div
              onScroll={() => {
                lastScrollMsRef.current = Date.now();
              }}
              className="flex-1 overflow-y-auto divide-y divide-white/[0.06]"
            >
              {isLoading && items.length === 0 ? (
                <div className="py-12 px-4 text-center text-xs text-[#8E96A4]">
                  Loading notifications...
                </div>
              ) : filteredItems.length === 0 ? (
                <div
                  data-testid="notifications-empty-state"
                  className="py-12 px-6 text-center space-y-1.5"
                >
                  <div className="w-9 h-9 rounded-xl bg-[#0d1016] border border-white/[0.08] flex items-center justify-center mx-auto text-[#6B7280] mb-2">
                    <Bell className="w-4 h-4" />
                  </div>
                  <p className="text-[13px] font-medium text-[#E5E7EB]">You're all caught up</p>
                  <p className="text-[11.5px] text-[#7D8590] leading-relaxed">
                    {activeTab === 'payments'
                      ? 'Successful deposits and completed withdrawals will appear here.'
                      : activeTab === 'updates'
                      ? 'Platform updates and announcements from BFT will appear here.'
                      : 'Deposit confirmations, payouts, and site announcements will appear here.'}
                  </p>
                </div>
              ) : (
                filteredItems.map((item) => {
                  const isPayment = item.scope === 'personal' || item.category === 'payments';
                  const isWithdrawal = item.kind === 'withdrawal_success';
                  const isMaintenance = item.severity === 'maintenance';
                  const dp = formatDateTimePartsInTimezone(item.createdAt, userTimezone);

                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`notification-item-${item.id}`}
                      data-notification-scope={item.scope}
                      data-notification-read={item.isRead ? 'true' : 'false'}
                      onClick={() => void handleMarkItemRead(item)}
                      className={`w-full text-left px-4 py-3.5 transition-colors flex items-start gap-3 cursor-pointer ${
                        item.isRead
                          ? 'bg-[#090b0f] hover:bg-white/[0.02]'
                          : 'bg-[#0d1016] hover:bg-[#111620]'
                      }`}
                    >
                      {/* Icon + Unread Accent Dot (Emerald for Payments, Ice-Blue for Announcements) */}
                      <div className="relative shrink-0 mt-0.5">
                        <span
                          className={`w-8 h-8 rounded-lg border flex items-center justify-center ${
                            isPayment
                              ? 'bg-[#10b981]/[0.10] border-[#10b981]/25 text-[#34d399]'
                              : isMaintenance
                              ? 'bg-amber-400/[0.10] border-amber-400/25 text-amber-300'
                              : 'bg-[#7dd3fc]/[0.10] border-[#7dd3fc]/25 text-[#7dd3fc]'
                          }`}
                        >
                          {isPayment ? (
                            isWithdrawal ? (
                              <ArrowUpRight className="w-4 h-4" />
                            ) : (
                              <ArrowDownLeft className="w-4 h-4" />
                            )
                          ) : isMaintenance ? (
                            <Wrench className="w-3.5 h-3.5" />
                          ) : (
                            <Megaphone className="w-3.5 h-3.5" />
                          )}
                        </span>
                        {!item.isRead && (
                          <span
                            aria-label="Unread"
                            className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border-2 border-[#090b0f] ${
                              isPayment ? 'bg-[#10b981]' : 'bg-[#7dd3fc]'
                            }`}
                          />
                        )}
                      </div>

                      {/* Content */}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`text-[12.5px] font-semibold leading-snug truncate ${
                                item.isRead ? 'text-[#CBD5E1]' : 'text-[#F5F7FA]'
                              }`}
                            >
                              {item.title}
                            </span>
                            {!isPayment && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9.5px] font-medium uppercase tracking-wide shrink-0 ${
                                  isMaintenance
                                    ? 'bg-amber-400/10 text-amber-300 border border-amber-400/25'
                                    : 'bg-[#7dd3fc]/10 text-[#7dd3fc] border border-[#7dd3fc]/20'
                                }`}
                              >
                                {item.severity === 'maintenance'
                                  ? 'Maintenance'
                                  : item.severity === 'info'
                                  ? 'Info'
                                  : 'Update'}
                              </span>
                            )}
                          </div>
                        </div>

                        <p className="text-[11.5px] text-[#9BA3AF] leading-relaxed break-words">
                          {item.message}
                        </p>

                        <div className="flex items-center justify-between gap-2 pt-0.5 font-mono tabular-nums text-[10.5px] text-[#6B7280]">
                          <span>
                            {dp.dateLine} · {dp.timeLine}
                          </span>
                          {item.accountLabel && (
                            <span
                              className={
                                item.accountLabel === 'Funded Account'
                                  ? 'text-[#7dd3fc]'
                                  : 'text-[#34d399]'
                              }
                            >
                              {item.accountLabel}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
