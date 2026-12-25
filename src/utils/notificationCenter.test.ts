import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDepositSuccessNotificationPayload,
  buildWithdrawalSuccessNotificationPayload,
  filterNotificationsByTab,
  insertUserNotificationIdempotent,
  isSuppressedUserNotification,
  mergeAndDedupeNotifications,
} from './notificationCenter';

test('builds deterministic idempotent deposit_success and withdrawal_success notification payloads', () => {
  const dep1 = buildDepositSuccessNotificationPayload({
    userId: 'user-1',
    amountUsd: 300,
    accountType: 'self_capital',
    orderId: 'BFT-NP-MY91A03C',
    providerPaymentId: '55889911',
  });
  const dep2 = buildDepositSuccessNotificationPayload({
    userId: 'user-1',
    amountUsd: 300,
    accountType: 'self_capital',
    orderId: 'BFT-NP-MY91A03C',
    providerPaymentId: '55889911',
  });
  assert.equal(dep1.eventKey, dep2.eventKey);
  assert.equal(dep1.accountLabel, 'Live Account');
  assert.match(dep1.message, /\$300\.00 credited to your Live Account/);

  const depFunded = buildDepositSuccessNotificationPayload({
    userId: 'user-1',
    amountUsd: 100,
    accountType: 'live_funded',
    orderId: 'BFT-NP-FUNDED99',
  });
  assert.equal(depFunded.accountLabel, 'Funded Account');
  assert.match(depFunded.message, /Funded Account/);

  const wd = buildWithdrawalSuccessNotificationPayload({
    userId: 'user-1',
    amountUsd: 450,
    accountType: 'funded',
    withdrawalId: 'wd-91823',
    destination: 'TQr9Lm42Kp8VX2n1B87Wqm3ZjR9H5K3P8',
    network: 'TRC-20',
  });
  assert.equal(wd.eventKey, 'withdrawal_success:wd-91823');
  assert.equal(wd.accountLabel, 'Funded Account');
  assert.match(wd.message, /\$450\.00 payout from Funded Account completed to TQr9Lm\.\.\.K3P8 \(TRC-20\)/);
});

test('insertUserNotificationIdempotent prevents duplicate rows on webhook retry via event_key', async () => {
  const seenKeys = new Set<string>();
  const mockQuery = async (_sql: string, params: any[] = []) => {
    const eventKey = String(params[2] || '');
    if (seenKeys.has(eventKey)) return [];
    seenKeys.add(eventKey);
    return [{ id: params[0] }];
  };

  const payload = buildDepositSuccessNotificationPayload({
    userId: 'user-1',
    amountUsd: 250,
    accountType: 'self_capital',
    providerPaymentId: 'np-7744',
  });

  const first = await insertUserNotificationIdempotent(mockQuery as any, payload);
  const second = await insertUserNotificationIdempotent(mockQuery as any, payload);

  assert.equal(first.inserted, true);
  assert.equal(second.inserted, false);
  assert.equal(seenKeys.size, 1);
});

test('merges personal + active global announcements with per-user read tracking, blocks expired/P2P, and filters tabs cleanly', () => {
  const nowMs = Date.UTC(2026, 11, 24, 14, 0, 0);
  const personalRows = [
    {
      id: 'ntf_dep_1',
      event_key: 'deposit_success:5588',
      kind: 'deposit_success',
      title: 'Deposit Successful',
      message: '$300.00 credited to your Live Account',
      account_label: 'Live Account',
      amount_usd: 300,
      is_read: false,
      created_at: new Date(nowMs - 60_000).toISOString(),
    },
    {
      // Duplicate event_key should be dropped
      id: 'ntf_dep_1_dup',
      event_key: 'deposit_success:5588',
      kind: 'deposit_success',
      title: 'Deposit Successful',
      message: '$300.00 credited to your Live Account',
      is_read: false,
      created_at: new Date(nowMs - 55_000).toISOString(),
    },
    {
      // P2P legacy row must be blocked
      id: 'ntf_p2p_blocked',
      kind: 'p2p_received',
      title: 'P2P Transfer',
      message: 'Should never show',
      is_read: false,
      created_at: new Date(nowMs - 50_000).toISOString(),
    },
  ];
  const globalRows = [
    {
      id: 'ann_live_1',
      title: 'Clock Mode Timezone Sync',
      message: 'Set your IANA timezone in Profile for synced expiry times.',
      severity: 'update',
      is_active: true,
      expires_at: new Date(nowMs + 3600_000).toISOString(),
      created_at: new Date(nowMs - 10_000).toISOString(),
    },
    {
      id: 'ann_expired',
      title: 'Old Maintenance',
      message: 'Already expired.',
      severity: 'maintenance',
      is_active: true,
      expires_at: new Date(nowMs - 10_000).toISOString(),
      created_at: new Date(nowMs - 7200_000).toISOString(),
    },
    {
      id: 'ann_inactive',
      title: 'Draft Update',
      message: 'Inactive.',
      severity: 'info',
      is_active: false,
      expires_at: null,
      created_at: new Date(nowMs - 30_000).toISOString(),
    },
  ];

  const merged = mergeAndDedupeNotifications({
    personalRows,
    globalRows,
    readIds: ['ann_live_1'],
    nowMs,
  });

  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'ann_live_1');
  assert.equal(merged[0].isRead, true);
  assert.equal(merged[1].id, 'ntf_dep_1');
  assert.equal(merged[1].isRead, false);

  assert.deepEqual(
    filterNotificationsByTab(merged, 'updates').map((x) => x.id),
    ['ann_live_1']
  );
  assert.deepEqual(
    filterNotificationsByTab(merged, 'payments').map((x) => x.id),
    ['ntf_dep_1']
  );
  assert.deepEqual(
    filterNotificationsByTab(merged, 'all').map((x) => x.id),
    ['ann_live_1', 'ntf_dep_1']
  );
});

test('suppresses "Direct referral partner active" notifications on write and read', async () => {
  assert.equal(isSuppressedUserNotification('Direct Referral Partner Active', 'Sponsor Code ABC'), true);
  assert.equal(isSuppressedUserNotification('Notice', 'Your direct referral partner active banner'), true);
  assert.equal(isSuppressedUserNotification('Deposit Successful', '$100 credited'), false);

  let called = false;
  const res = await insertUserNotificationIdempotent(
    async () => {
      called = true;
      return [];
    },
    {
      userId: 'u1',
      eventKey: 'ref_banner:u1',
      kind: 'deposit_success',
      title: 'Direct Referral Partner Active',
      message: 'Sponsor Code XYZ stored',
    }
  );
  assert.equal(called, false);
  assert.equal(res.inserted, false);

  const merged = mergeAndDedupeNotifications({
    personalRows: [
      {
        id: 'ntf_ref_1',
        kind: 'deposit_success',
        title: 'Direct referral partner active',
        message: 'Sponsor code stored',
        is_read: false,
        created_at: new Date().toISOString(),
      },
    ],
    globalRows: [
      {
        id: 'ann_ref_1',
        title: 'Platform Update',
        message: 'Direct Referral Partner Active: Sponsor Code ABC',
        is_active: true,
        created_at: new Date().toISOString(),
      },
      {
        id: 'ann_ok_1',
        title: 'Maintenance Complete',
        message: 'Systems are live.',
        is_active: true,
        created_at: new Date().toISOString(),
      },
    ],
    readIds: [],
  });

  assert.deepEqual(merged.map((n) => n.id), ['ann_ok_1']);
});
