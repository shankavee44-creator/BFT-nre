/**
 * Shared Notification Center & Admin Global Announcements engine
 * used across Express (`src/server/neonRoutes.ts`), Cloudflare Workers (`src/worker.ts`),
 * Neon atomic operations (`neonUnifiedOperations.ts` / `neonLedgerOperations.ts`),
 * and the React Notification Center UI.
 *
 * Design guarantees:
 * - Idempotent personal notifications via `UNIQUE (event_key)` (`ON CONFLICT (event_key) DO NOTHING`)
 *   so webhook retries, polling, or PC/Phone re-hydration never duplicate notifications.
 * - Per-user read state tracked cleanly via `notification_reads` (for global announcements)
 *   and `user_notifications.is_read` (for personal notifications).
 * - Strict zero-P2P, deposit/withdrawal & admin-broadcast filtering (`all` | `updates` | `payments`).
 */

import type { SqlQueryFn } from './neonLedgerOperations';

export type NotificationCategory = 'payments' | 'updates';
export type NotificationFilterTab = 'all' | 'updates' | 'payments';
export type AnnouncementSeverity = 'info' | 'maintenance' | 'update';

export type PersonalNotificationKind = 'deposit_success' | 'withdrawal_success';

const SUPPRESSED_NOTIFICATION_PATTERN = /direct\s+referral\s+partner\s+active/i;

export function isSuppressedUserNotification(title?: string | null, message?: string | null): boolean {
  const combined = `${String(title || '')} ${String(message || '')}`;
  return SUPPRESSED_NOTIFICATION_PATTERN.test(combined);
}

export interface NotificationFeedItem {
  id: string;
  scope: 'personal' | 'global';
  category: NotificationCategory;
  kind: PersonalNotificationKind | 'global_announcement';
  severity: AnnouncementSeverity | 'success';
  title: string;
  message: string;
  eventKey?: string | null;
  referenceId?: string | null;
  accountLabel?: 'Live Account' | 'Funded Account' | null;
  amountUsd?: number | null;
  isRead: boolean;
  createdAt: string;
  expiresAt?: string | null;
}

export interface AdminAnnouncementRecord {
  id: string;
  title: string;
  message: string;
  severity: AnnouncementSeverity;
  is_active: boolean;
  expires_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Safe idempotent Neon DDL statements for personal notifications,
 * global admin announcements, per-user read tracking, and profile timezone column.
 */
export const NEON_NOTIFICATION_AND_TIMEZONE_SCHEMA_STATEMENTS: readonly string[] = [
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Colombo'`,
  `CREATE TABLE IF NOT EXISTS user_notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    event_key TEXT UNIQUE,
    reference_id TEXT,
    category TEXT NOT NULL DEFAULT 'payments',
    kind TEXT NOT NULL DEFAULT 'deposit_success',
    severity TEXT NOT NULL DEFAULT 'success',
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    account_label TEXT,
    amount_usd NUMERIC,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_notifications_user_created ON user_notifications (user_id, created_at DESC)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_user_notifications_event_key_unique ON user_notifications (event_key) WHERE event_key IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS global_announcements (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'update',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    expires_at TIMESTAMPTZ,
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_global_announcements_active_created ON global_announcements (is_active, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS notification_reads (
    user_id TEXT NOT NULL,
    notification_id TEXT NOT NULL,
    read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, notification_id)
  )`,
];

function generateId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID()}`;
    }
  } catch {
    // Fallback below
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeAnnouncementSeverity(raw: unknown): AnnouncementSeverity {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'maintenance') return 'maintenance';
  if (s === 'info') return 'info';
  return 'update';
}

export function resolveAccountTypeLabelForNotification(
  rawAccountType?: string | null
): 'Live Account' | 'Funded Account' {
  const s = String(rawAccountType || '').trim().toLowerCase();
  if (
    s === 'live_funded' ||
    s === 'funded' ||
    s === 'challenge' ||
    s === 'real_funded' ||
    s === 'instant'
  ) {
    return 'Funded Account';
  }
  return 'Live Account';
}

export function formatShortPaymentReference(rawRef?: string | null): string {
  const clean = String(rawRef || '').trim();
  if (!clean) return '';
  if (clean.length <= 14) return clean;
  return `${clean.slice(0, 11)}...`;
}

/**
 * Pure builder for an idempotent `deposit_success` notification event.
 */
export function buildDepositSuccessNotificationPayload(params: {
  userId: string;
  amountUsd: number;
  accountType?: string | null;
  referenceId?: string | null;
  orderId?: string | null;
  providerPaymentId?: string | null;
}) {
  const cleanUserId = String(params.userId || '').trim();
  const safeAmt = Number.isFinite(params.amountUsd) ? Math.max(0, Number(params.amountUsd)) : 0;
  const formattedAmt = `$${safeAmt.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  const accountLabel = resolveAccountTypeLabelForNotification(params.accountType);
  const rawRef = String(
    params.orderId || params.providerPaymentId || params.referenceId || ''
  ).trim();
  const shortRef = formatShortPaymentReference(rawRef);
  const stableRef = String(params.referenceId || params.providerPaymentId || params.orderId || '').trim();
  const eventKey = stableRef ? `deposit_success:${stableRef}` : `deposit_success:${cleanUserId}:${safeAmt}`;

  return {
    id: generateId('ntf'),
    userId: cleanUserId,
    eventKey,
    referenceId: rawRef || stableRef || null,
    category: 'payments' as const,
    kind: 'deposit_success' as const,
    severity: 'success' as const,
    title: 'Deposit Successful',
    message: shortRef
      ? `${formattedAmt} credited to your ${accountLabel} · Ref ${shortRef}`
      : `${formattedAmt} credited to your ${accountLabel}.`,
    accountLabel,
    amountUsd: safeAmt,
  };
}

/**
 * Pure builder for an idempotent `withdrawal_success` notification event.
 */
export function buildWithdrawalSuccessNotificationPayload(params: {
  userId: string;
  amountUsd: number;
  accountType?: string | null;
  withdrawalId: string;
  destination?: string | null;
  network?: string | null;
}) {
  const cleanUserId = String(params.userId || '').trim();
  const cleanWdId = String(params.withdrawalId || '').trim();
  const safeAmt = Number.isFinite(params.amountUsd) ? Math.max(0, Number(params.amountUsd)) : 0;
  const formattedAmt = `$${safeAmt.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  const accountLabel = resolveAccountTypeLabelForNotification(params.accountType);
  const cleanDest = String(params.destination || '').trim();
  const maskedDest =
    cleanDest.length > 12
      ? `${cleanDest.slice(0, 6)}...${cleanDest.slice(-4)}`
      : cleanDest;
  const netSuffix = params.network ? ` (${String(params.network).trim()})` : '';
  const destPart = maskedDest ? ` to ${maskedDest}${netSuffix}` : netSuffix;

  return {
    id: generateId('ntf'),
    userId: cleanUserId,
    eventKey: `withdrawal_success:${cleanWdId}`,
    referenceId: cleanWdId,
    category: 'payments' as const,
    kind: 'withdrawal_success' as const,
    severity: 'success' as const,
    title: 'Withdrawal Completed',
    message: `${formattedAmt} payout from ${accountLabel} completed${destPart}.`,
    accountLabel,
    amountUsd: safeAmt,
  };
}

/**
 * Idempotently persists a personal notification inside an existing Neon transaction or query runner.
 * Enforces `ON CONFLICT (event_key) DO NOTHING` so retries/webhook replays never create duplicates.
 */
export async function insertUserNotificationIdempotent(
  query: SqlQueryFn,
  payload: {
    id?: string;
    userId: string;
    eventKey: string;
    referenceId?: string | null;
    category?: NotificationCategory;
    kind: PersonalNotificationKind;
    severity?: string;
    title: string;
    message: string;
    accountLabel?: string | null;
    amountUsd?: number | null;
  }
): Promise<{ inserted: boolean; id: string }> {
  if (isSuppressedUserNotification(payload.title, payload.message)) {
    return { inserted: false, id: '' };
  }
  const id = payload.id || generateId('ntf');
  const rows = await query(
    `INSERT INTO user_notifications (
      id, user_id, event_key, reference_id, category, kind, severity,
      title, message, account_label, amount_usd, is_read, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, FALSE, NOW())
    ON CONFLICT (event_key) DO NOTHING
    RETURNING id`,
    [
      id,
      payload.userId,
      payload.eventKey,
      payload.referenceId ?? null,
      payload.category || 'payments',
      payload.kind,
      payload.severity || 'success',
      payload.title,
      payload.message,
      payload.accountLabel ?? null,
      payload.amountUsd ?? null,
    ]
  );
  return {
    inserted: Boolean(rows[0]),
    id: String(rows[0]?.id || id),
  };
}

/**
 * Pure merger & deduplicator combining personal user notifications and active global announcements
 * with per-user read state, sorted newest-first.
 */
export function mergeAndDedupeNotifications(params: {
  personalRows: Array<Record<string, any>>;
  globalRows: Array<Record<string, any>>;
  readIds: Iterable<string>;
  nowMs?: number;
}): NotificationFeedItem[] {
  const nowMs = params.nowMs ?? Date.now();
  const readSet = new Set<string>(Array.from(params.readIds).map((id) => String(id)));
  const seenEventKeys = new Set<string>();
  const seenIds = new Set<string>();
  const merged: NotificationFeedItem[] = [];

  for (const row of params.personalRows || []) {
    if (!row) continue;
    const id = String(row.id || '').trim();
    if (!id || seenIds.has(id)) continue;
    const eventKey = row.event_key ? String(row.event_key).trim() : null;
    if (eventKey && seenEventKeys.has(eventKey)) continue;

    // Strictly block any legacy P2P notification types or suppressed referral partner banners
    const rawKind = String(row.kind || row.type || '').toLowerCase();
    if (rawKind.includes('p2p')) continue;
    if (isSuppressedUserNotification(row.title, row.message)) continue;

    seenIds.add(id);
    if (eventKey) seenEventKeys.add(eventKey);

    const kind: PersonalNotificationKind =
      rawKind === 'withdrawal_success' ? 'withdrawal_success' : 'deposit_success';

    merged.push({
      id,
      scope: 'personal',
      category: 'payments',
      kind,
      severity: 'success',
      title: String(row.title || (kind === 'withdrawal_success' ? 'Withdrawal Completed' : 'Deposit Successful')),
      message: String(row.message || ''),
      eventKey,
      referenceId: row.reference_id ? String(row.reference_id) : null,
      accountLabel: row.account_label
        ? resolveAccountTypeLabelForNotification(String(row.account_label))
        : null,
      amountUsd: row.amount_usd !== undefined && row.amount_usd !== null ? Number(row.amount_usd) : null,
      isRead: Boolean(row.is_read) || readSet.has(id),
      createdAt: String(row.created_at || new Date(nowMs).toISOString()),
      expiresAt: null,
    });
  }

  for (const row of params.globalRows || []) {
    if (!row) continue;
    if (row.is_active === false) continue;
    if (row.expires_at) {
      const expMs = Date.parse(String(row.expires_at));
      if (Number.isFinite(expMs) && expMs <= nowMs) continue;
    }

    const id = String(row.id || '').trim();
    if (!id || seenIds.has(id)) continue;
    if (isSuppressedUserNotification(row.title, row.message)) continue;
    seenIds.add(id);

    merged.push({
      id,
      scope: 'global',
      category: 'updates',
      kind: 'global_announcement',
      severity: normalizeAnnouncementSeverity(row.severity),
      title: String(row.title || 'Platform Update'),
      message: String(row.message || ''),
      eventKey: `global_announcement:${id}`,
      referenceId: id,
      accountLabel: null,
      amountUsd: null,
      isRead: readSet.has(id),
      createdAt: String(row.created_at || new Date(nowMs).toISOString()),
      expiresAt: row.expires_at ? String(row.expires_at) : null,
    });
  }

  return merged.sort((a, b) => {
    const tA = Date.parse(a.createdAt) || 0;
    const tB = Date.parse(b.createdAt) || 0;
    return tB - tA;
  });
}

/**
 * Pure UI filter for `All` / `Updates` / `Payments` tabs inside the Notification Center.
 */
export function filterNotificationsByTab(
  items: NotificationFeedItem[],
  tab: NotificationFilterTab
): NotificationFeedItem[] {
  if (tab === 'all') return items;
  if (tab === 'updates') {
    return items.filter((item) => item.category === 'updates' || item.scope === 'global');
  }
  return items.filter((item) => item.category === 'payments' || item.scope === 'personal');
}

/**
 * Server helper: fetches merged notifications (personal + active global announcements)
 * and unread count directly from Neon PostgreSQL.
 */
export async function listMergedUserNotificationsFromNeon(
  query: SqlQueryFn,
  userId: string
): Promise<{ notifications: NotificationFeedItem[]; unreadCount: number }> {
  const cleanUserId = String(userId || '').trim();
  if (!cleanUserId) {
    return { notifications: [], unreadCount: 0 };
  }

  const [personalRows, globalRows, readRows] = await Promise.all([
    query(
      `SELECT id, user_id, event_key, reference_id, category, kind, severity,
              title, message, account_label, amount_usd, is_read, created_at
       FROM user_notifications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [cleanUserId]
    ).catch(() => []),
    query(
      `SELECT id, title, message, severity, is_active, expires_at, created_at
       FROM global_announcements
       WHERE is_active = TRUE
         AND (expires_at IS NULL OR expires_at > NOW())
       ORDER BY created_at DESC
       LIMIT 30`
    ).catch(() => []),
    query(
      `SELECT notification_id FROM notification_reads WHERE user_id = $1`,
      [cleanUserId]
    ).catch(() => []),
  ]);

  const readIds = readRows.map((r: any) => String(r.notification_id));
  const notifications = mergeAndDedupeNotifications({
    personalRows,
    globalRows,
    readIds,
  });
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return { notifications, unreadCount };
}

/**
 * Server helper: marks one or all notifications (both personal and active global announcements)
 * as read for the authenticated user.
 */
export async function markUserNotificationsReadInNeon(
  query: SqlQueryFn,
  params: { userId: string; notificationId?: string | null; markAll?: boolean }
): Promise<{ unreadCount: number }> {
  const cleanUserId = String(params.userId || '').trim();
  if (!cleanUserId) return { unreadCount: 0 };

  if (params.markAll || !params.notificationId) {
    await query(
      `UPDATE user_notifications
       SET is_read = TRUE, read_at = COALESCE(read_at, NOW())
       WHERE user_id = $1 AND is_read = FALSE`,
      [cleanUserId]
    ).catch(() => {});

    const activeGlobals = await query(
      `SELECT id FROM global_announcements
       WHERE is_active = TRUE AND (expires_at IS NULL OR expires_at > NOW())`
    ).catch(() => []);

    for (const row of activeGlobals) {
      await query(
        `INSERT INTO notification_reads (user_id, notification_id, read_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (user_id, notification_id) DO NOTHING`,
        [cleanUserId, String(row.id)]
      ).catch(() => {});
    }
  } else {
    const targetId = String(params.notificationId).trim();
    await query(
      `UPDATE user_notifications
       SET is_read = TRUE, read_at = COALESCE(read_at, NOW())
       WHERE id = $1 AND user_id = $2`,
      [targetId, cleanUserId]
    ).catch(() => {});

    await query(
      `INSERT INTO notification_reads (user_id, notification_id, read_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id, notification_id) DO NOTHING`,
      [cleanUserId, targetId]
    ).catch(() => {});
  }

  const latest = await listMergedUserNotificationsFromNeon(query, cleanUserId);
  return { unreadCount: latest.unreadCount };
}

export async function listAdminAnnouncementsFromNeon(
  query: SqlQueryFn
): Promise<AdminAnnouncementRecord[]> {
  const rows = await query(
    `SELECT id, title, message, severity, is_active, expires_at, created_by, created_at, updated_at
     FROM global_announcements
     ORDER BY created_at DESC
     LIMIT 100`
  ).catch(() => []);
  return rows.map((r: any) => ({
    id: String(r.id),
    title: String(r.title || ''),
    message: String(r.message || ''),
    severity: normalizeAnnouncementSeverity(r.severity),
    is_active: Boolean(r.is_active),
    expires_at: r.expires_at ? new Date(r.expires_at).toISOString() : null,
    created_by: r.created_by ? String(r.created_by) : null,
    created_at: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
  }));
}

export async function createAdminAnnouncementInNeon(
  query: SqlQueryFn,
  params: {
    title: string;
    message: string;
    severity?: unknown;
    expiresAt?: string | null;
    adminEmail?: string | null;
  }
): Promise<AdminAnnouncementRecord> {
  const title = String(params.title || '').trim().slice(0, 140);
  const message = String(params.message || '').trim().slice(0, 1200);
  if (!title || !message) {
    throw new Error('Title and message are required for a global announcement.');
  }
  const severity = normalizeAnnouncementSeverity(params.severity);
  let expiresIso: string | null = null;
  if (params.expiresAt && String(params.expiresAt).trim()) {
    const parsed = Date.parse(String(params.expiresAt).trim());
    if (!Number.isFinite(parsed)) {
      throw new Error('Invalid expires_at timestamp.');
    }
    expiresIso = new Date(parsed).toISOString();
  }

  const id = generateId('ann');
  const rows = await query(
    `INSERT INTO global_announcements (
      id, title, message, severity, is_active, expires_at, created_by, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, TRUE, $5::timestamptz, $6, NOW(), NOW())
    RETURNING *`,
    [id, title, message, severity, expiresIso, params.adminEmail || 'admin']
  );

  const r = rows[0] || {};
  return {
    id: String(r.id || id),
    title: String(r.title || title),
    message: String(r.message || message),
    severity: normalizeAnnouncementSeverity(r.severity || severity),
    is_active: r.is_active !== false,
    expires_at: r.expires_at ? new Date(r.expires_at).toISOString() : expiresIso,
    created_by: r.created_by ? String(r.created_by) : params.adminEmail || 'admin',
    created_at: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
  };
}

export async function updateAdminAnnouncementInNeon(
  query: SqlQueryFn,
  params: {
    id: string;
    isActive?: boolean;
    expiresAt?: string | null;
  }
): Promise<AdminAnnouncementRecord | null> {
  const cleanId = String(params.id || '').trim();
  if (!cleanId) return null;

  const hasToggle = typeof params.isActive === 'boolean';
  const hasExpiry = params.expiresAt !== undefined;
  let expiresIso: string | null = null;
  if (hasExpiry && params.expiresAt) {
    const parsed = Date.parse(String(params.expiresAt));
    if (!Number.isFinite(parsed)) {
      throw new Error('Invalid expires_at timestamp.');
    }
    expiresIso = new Date(parsed).toISOString();
  }

  const rows = await query(
    `UPDATE global_announcements
     SET is_active = CASE WHEN $2::boolean THEN $3::boolean ELSE is_active END,
         expires_at = CASE WHEN $4::boolean THEN $5::timestamptz ELSE expires_at END,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [cleanId, hasToggle, Boolean(params.isActive), hasExpiry, expiresIso]
  );

  const r = rows[0];
  if (!r) return null;
  return {
    id: String(r.id),
    title: String(r.title || ''),
    message: String(r.message || ''),
    severity: normalizeAnnouncementSeverity(r.severity),
    is_active: Boolean(r.is_active),
    expires_at: r.expires_at ? new Date(r.expires_at).toISOString() : null,
    created_by: r.created_by ? String(r.created_by) : null,
    created_at: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
  };
}

export async function deleteAdminAnnouncementInNeon(
  query: SqlQueryFn,
  id: string
): Promise<boolean> {
  const cleanId = String(id || '').trim();
  if (!cleanId) return false;
  const rows = await query(
    `DELETE FROM global_announcements WHERE id = $1 RETURNING id`,
    [cleanId]
  );
  await query(`DELETE FROM notification_reads WHERE notification_id = $1`, [cleanId]).catch(() => {});
  return Boolean(rows[0]);
}
