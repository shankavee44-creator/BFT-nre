import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeEventMetadata,
  evaluateActivityRiskRules,
  sortRiskFlagsByPriority,
  groupFlaggedUsers,
  isRoutineActivityEvent,
  validateAiTriageOutput,
  type RiskFlagRecord,
} from './activityWatcher.ts';

test('sanitizeEventMetadata strips sensitive credential keys and caps strings', () => {
  const cleaned = sanitizeEventMetadata({
    route: '/terminal',
    password: 'super-secret-password',
    twoFaSecret: 'BASE32SECRET',
    authToken: 'Bearer abc',
    api_key: 'AIzaTest',
    message: 'x'.repeat(500),
    nested: { cookie: 'sid=1', device: 'Android Chrome' },
  });

  assert.equal('password' in cleaned, false);
  assert.equal('twoFaSecret' in cleaned, false);
  assert.equal('authToken' in cleaned, false);
  assert.equal('api_key' in cleaned, false);
  assert.equal((cleaned.message as string).length, 240);
  assert.equal((cleaned.nested as Record<string, unknown>).device, 'Android Chrome');
  assert.equal('cookie' in (cleaned.nested as Record<string, unknown>), false);
});

test('evaluateActivityRiskRules flags repeated failed auth, device bursts, rapid payouts, stuck trades, client errors, and deposits', () => {
  const none = evaluateActivityRiskRules({
    userId: 'u1',
    userEmail: 'calm@bft.io',
    failedAuthCount15m: 1,
    deviceChangeCount60m: 1,
    withdrawalCount30m: 1,
    withdrawalCount24h: 1,
    depositCount30m: 2,
    clientErrorCount15m: 1,
    stuckTradesCount: 0,
  });
  assert.equal(none.length, 0);

  const flags = evaluateActivityRiskRules({
    userId: 'u2',
    userEmail: 'FLAG@BFT.IO',
    failedAuthCount15m: 4,
    deviceChangeCount60m: 3,
    withdrawalCount30m: 2,
    depositCount30m: 5,
    clientErrorCount15m: 4,
    stuckTradesCount: 2,
    stuckTradeIds: ['t1', 't2'],
    latestErrorMessage: 'ReferenceError boom',
  });

  const codes = flags.map((f) => f.ruleCode);
  assert.deepEqual(codes, [
    'repeated_failed_auth',
    'device_change_burst',
    'rapid_payout_requests',
    'stuck_trade',
    'repeated_client_errors',
    'high_frequency_deposits',
  ]);
  assert.equal(flags[0].userEmail, 'flag@bft.io');
  assert.equal(flags[0].suggestedAction, 'hold');
  assert.equal(flags[2].severity, 'high');
});

test('isRoutineActivityEvent separates routine noise from reviewable events', () => {
  assert.equal(isRoutineActivityEvent('login'), true);
  assert.equal(isRoutineActivityEvent('trade_settled'), true);
  assert.equal(isRoutineActivityEvent('withdrawal_requested'), false);
  assert.equal(isRoutineActivityEvent('client_error'), false);
  assert.equal(isRoutineActivityEvent('login_failed'), false);
});

test('sortRiskFlagsByPriority and groupFlaggedUsers put open highest-severity flagged users first', () => {
  const sample: RiskFlagRecord[] = [
    {
      id: '1',
      user_id: 'u-low',
      user_email: 'low@bft.io',
      rule_code: 'high_frequency_deposits',
      severity: 'low',
      status: 'open',
      title: 'Deposits',
      description: '',
      evidence: {},
      suggested_action: 'inspect',
      ai_summary: null,
      ai_recommended_action: null,
      ai_triaged_at: null,
      resolved_by: null,
      resolved_at: null,
      created_at: '2026-12-25T10:00:00Z',
      updated_at: '2026-12-25T10:00:00Z',
    },
    {
      id: '2',
      user_id: 'u-resolved',
      user_email: 'done@bft.io',
      rule_code: 'rapid_payout_requests',
      severity: 'critical',
      status: 'resolved',
      title: 'Payouts',
      description: '',
      evidence: {},
      suggested_action: 'hold',
      ai_summary: null,
      ai_recommended_action: null,
      ai_triaged_at: null,
      resolved_by: 'admin',
      resolved_at: '2026-12-25T11:00:00Z',
      created_at: '2026-12-25T09:00:00Z',
      updated_at: '2026-12-25T11:00:00Z',
    },
    {
      id: '3',
      user_id: 'u-high',
      user_email: 'high@bft.io',
      rule_code: 'rapid_payout_requests',
      severity: 'high',
      status: 'open',
      title: 'Payouts',
      description: '',
      evidence: {},
      suggested_action: 'hold',
      ai_summary: null,
      ai_recommended_action: null,
      ai_triaged_at: null,
      resolved_by: null,
      resolved_at: null,
      created_at: '2026-12-25T10:30:00Z',
      updated_at: '2026-12-25T10:30:00Z',
    },
  ];

  const sorted = sortRiskFlagsByPriority(sample);
  assert.deepEqual(
    sorted.map((f) => f.id),
    ['3', '1', '2']
  );

  const grouped = groupFlaggedUsers(sample);
  assert.deepEqual(
    grouped.map((g) => g.userId),
    ['u-high', 'u-low', 'u-resolved']
  );
  assert.equal(grouped[0].suggestedAction, 'hold');
});

test('validateAiTriageOutput clamps unknown IDs and normalizes action labels', () => {
  const result = validateAiTriageOutput(
    {
      overview: '  Two high-priority items require hold review.  ',
      items: [
        { flagId: '10', recommendedAction: 'HOLD', summary: 'Hold payout pending check.' },
        { flagId: '99', recommendedAction: 'approve', summary: 'Should be dropped.' },
        { flagId: '11', recommendedAction: 'AUTO_SETTLE', summary: 'Unknown action becomes inspect.' },
        { flagId: '10', recommendedAction: 'approve', summary: 'Duplicate flagId dropped.' },
      ],
    },
    new Set(['10', '11']),
    '2026-12-25T12:00:00.000Z',
    'gemini-helium'
  );

  assert.equal(result.overview, 'Two high-priority items require hold review.');
  assert.equal(result.items.length, 2);
  assert.deepEqual(result.items[0], {
    flagId: '10',
    recommendedAction: 'hold',
    summary: 'Hold payout pending check.',
  });
  assert.deepEqual(result.items[1], {
    flagId: '11',
    recommendedAction: 'inspect',
    summary: 'Unknown action becomes inspect.',
  });
});
