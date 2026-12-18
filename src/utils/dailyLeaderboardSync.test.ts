import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getUtcLeaderboardDate,
  getUtcLeaderboardDayInfo,
  classifyAccountForDailyLeaderboard,
  computeUserDailyLeaderboardStats,
  mapDailyLeaderboardRow,
  rankDailyLeaderboardEntries,
  applyDailyLeaderboardRealtimeEvent,
  resolveLiveUserDailyStanding,
  buildDailyLeaderboardUpsertPayload,
  upsertDailyLeaderboardEntryWithAdapter,
  DailyLeaderboardUpsertPayload,
} from './dailyLeaderboardSync.ts';

test('getUtcLeaderboardDate & getUtcLeaderboardDayInfo strictly roll over at 00:00:00 UTC', () => {
  const beforeMidnightMs = Date.UTC(2026, 10, 26, 23, 59, 30); // 2026-11-26 23:59:30 UTC
  const afterMidnightMs = Date.UTC(2026, 10, 27, 0, 0, 5); // 2026-11-27 00:00:05 UTC

  assert.equal(getUtcLeaderboardDate(beforeMidnightMs), '2026-11-26');
  assert.equal(getUtcLeaderboardDate(afterMidnightMs), '2026-11-27');

  const infoBefore = getUtcLeaderboardDayInfo(beforeMidnightMs);
  assert.equal(infoBefore.leaderboardDate, '2026-11-26');
  assert.equal(infoBefore.hoursUntilReset, 0);
  assert.equal(infoBefore.minutesUntilReset, 0);
  assert.equal(infoBefore.secondsUntilReset, 30);
  assert.ok(infoBefore.resetScheduleLabel.includes('2026-11-26 UTC'));
  assert.ok(infoBefore.resetScheduleLabel.includes('00:00 UTC'));

  const infoAfter = getUtcLeaderboardDayInfo(afterMidnightMs);
  assert.equal(infoAfter.leaderboardDate, '2026-11-27');
  assert.equal(infoAfter.dayStartUtcMs, Date.UTC(2026, 10, 27, 0, 0, 0));
  assert.equal(infoAfter.nextResetUtcMs, Date.UTC(2026, 10, 28, 0, 0, 0));
  assert.equal(infoAfter.hoursUntilReset, 23);
  assert.equal(infoAfter.minutesUntilReset, 59);
});

test('classifyAccountForDailyLeaderboard separates funded, self_funded, and excludes demo', () => {
  assert.equal(classifyAccountForDailyLeaderboard({ id: 'BFT-DEMO-01', tier: 'demo' }), null);
  assert.equal(classifyAccountForDailyLeaderboard({ id: 'acc-1', account_tier: 'DEMO' }), null);
  assert.equal(
    classifyAccountForDailyLeaderboard({ id: 'SELF_LIVE_1', tier: 'live_self' }),
    'self_funded'
  );
  assert.equal(
    classifyAccountForDailyLeaderboard({ id: 'BFT-PERS-100', tier: 'personal' }),
    'self_funded'
  );
  assert.equal(
    classifyAccountForDailyLeaderboard({ id: 'acc-2', account_tier: 'LIVE' }),
    'self_funded'
  );
  assert.equal(
    classifyAccountForDailyLeaderboard({
      id: 'BFT-CHAL-5K',
      tier: 'funded_challenge',
      account_tier: 'CHALLENGE',
    }),
    'funded'
  );
  assert.equal(
    classifyAccountForDailyLeaderboard({
      id: 'BFT-RF-10K',
      account_tier: 'REAL_FUNDED',
      phase: 'funded',
    }),
    'funded'
  );
});

test('computeUserDailyLeaderboardStats enforces zero carry-over from previous UTC days and excludes demo/open trades', () => {
  const nowMs = Date.UTC(2026, 10, 26, 14, 30, 0); // 2026-11-26 14:30 UTC
  const yesterdayMs = Date.UTC(2026, 10, 25, 23, 59, 59); // 1 second before today UTC
  const todayWinMs = Date.UTC(2026, 10, 26, 8, 15, 0);
  const todayLossMs = Date.UTC(2026, 10, 26, 11, 45, 0);

  const accounts = [
    {
      id: 'BFT-CHAL-5K',
      tier: 'funded_challenge',
      account_tier: 'CHALLENGE',
      size: 5000,
      initialBalance: 5000,
      currentBalance: 6500, // cumulative balance from prior days must NOT leak into daily P&L
    },
    {
      id: 'BFT-PERS-1',
      tier: 'live_self',
      account_tier: 'LIVE',
      size: 1000,
      initialBalance: 1000,
      currentBalance: 1450,
    },
    {
      id: 'BFT-DEMO-01',
      tier: 'demo',
      account_tier: 'DEMO',
      size: 10000,
      initialBalance: 10000,
      currentBalance: 12000,
    },
  ];

  const trades = [
    // Yesterday funded win -> MUST NOT carry over!
    { id: 't-yest', accountId: 'BFT-CHAL-5K', status: 'won', investment: 500, pnl: 460, closedAt: yesterdayMs },
    // Today funded win -> counts (+$420)
    { id: 't-today-1', accountId: 'BFT-CHAL-5K', status: 'won', investment: 500, pnl: 420, closedAt: todayWinMs },
    // Today funded loss -> counts (-$100)
    { id: 't-today-2', accountId: 'BFT-CHAL-5K', status: 'lost', investment: 100, pnl: -100, closedAt: todayLossMs },
    // Today open funded trade -> ignored until settled
    { id: 't-open', accountId: 'BFT-CHAL-5K', status: 'open', investment: 200, pnl: 184, startTime: nowMs - 10000 },
    // Today demo trade -> strictly excluded
    { id: 't-demo', accountId: 'BFT-DEMO-01', status: 'won', investment: 1000, pnl: 920, closedAt: todayWinMs },
    // Today self-funded loss -> counted only on self_funded tab (-$75)
    { id: 't-self', accountId: 'BFT-PERS-1', status: 'lost', investment: 75, pnl: -75, closedAt: todayLossMs },
  ];

  const fundedStats = computeUserDailyLeaderboardStats({
    accountType: 'funded',
    trades,
    accounts,
    nowMs,
  });
  assert.equal(fundedStats.leaderboardDate, '2026-11-26');
  assert.equal(fundedStats.dailyPnl, 320); // +420 - 100 (yesterday's +460 excluded!)
  assert.equal(fundedStats.dailyPnlPct, 6.4); // 320 / 5000 * 100
  assert.equal(fundedStats.tradesCount, 2);
  assert.equal(fundedStats.winsCount, 1);
  assert.equal(fundedStats.winRate, 50);

  const selfStats = computeUserDailyLeaderboardStats({
    accountType: 'self_funded',
    trades,
    accounts,
    nowMs,
  });
  assert.equal(selfStats.dailyPnl, -75);
  assert.equal(selfStats.dailyPnlPct, -7.5);
  assert.equal(selfStats.tradesCount, 1);
  assert.equal(selfStats.winsCount, 0);

  // Next UTC day (00:00:01 UTC): fresh zero for both funded & self_funded!
  const nextDayMs = Date.UTC(2026, 10, 27, 0, 0, 1);
  const nextDayFunded = computeUserDailyLeaderboardStats({
    accountType: 'funded',
    trades,
    accounts,
    nowMs: nextDayMs,
  });
  assert.equal(nextDayFunded.leaderboardDate, '2026-11-27');
  assert.equal(nextDayFunded.dailyPnl, 0);
  assert.equal(nextDayFunded.dailyPnlPct, 0);
  assert.equal(nextDayFunded.tradesCount, 0);
});

test('rankDailyLeaderboardEntries & applyDailyLeaderboardRealtimeEvent dynamically reorder live ranks and reject stale dates', () => {
  const activeDate = '2026-11-26';
  const rowA = mapDailyLeaderboardRow({
    id: 'row-a',
    user_id: '11111111-1111-4111-8111-111111111111',
    display_name: 'Elena Vance',
    country: 'United Kingdom',
    country_code: 'GB',
    account_type: 'funded',
    leaderboard_date: activeDate,
    daily_pnl: 650,
    daily_pnl_pct: 6.5,
    trades_count: 4,
    wins_count: 3,
    updated_at: '2026-11-26T09:00:00Z',
  });
  const rowB = mapDailyLeaderboardRow({
    id: 'row-b',
    user_id: '22222222-2222-4222-8222-222222222222',
    display_name: 'Kenji Sato',
    country: 'Japan',
    country_code: 'JP',
    account_type: 'funded',
    leaderboard_date: activeDate,
    daily_pnl: 910,
    daily_pnl_pct: 9.1,
    trades_count: 5,
    wins_count: 5,
    updated_at: '2026-11-26T09:10:00Z',
  });

  const initial = rankDailyLeaderboardEntries([rowA, rowB], {
    leaderboardDate: activeDate,
    accountType: 'funded',
  });
  assert.equal(initial[0].name, 'Kenji Sato');
  assert.equal(initial[0].rank, 1);
  assert.equal(initial[1].name, 'Elena Vance');
  assert.equal(initial[1].rank, 2);

  // Realtime UPDATE: Elena overtakes Kenji to claim #1
  const updateRes = applyDailyLeaderboardRealtimeEvent({
    currentEntries: initial,
    eventType: 'UPDATE',
    newRow: {
      id: 'row-a',
      user_id: '11111111-1111-4111-8111-111111111111',
      display_name: 'Elena Vance',
      country: 'United Kingdom',
      country_code: 'GB',
      account_type: 'funded',
      leaderboard_date: activeDate,
      daily_pnl: 1240,
      daily_pnl_pct: 12.4,
      trades_count: 6,
      wins_count: 5,
      updated_at: '2026-11-26T10:00:00Z',
    },
    activeDate,
    accountType: 'funded',
  });
  assert.equal(updateRes.changed, true);
  assert.equal(updateRes.entries[0].name, 'Elena Vance');
  assert.equal(updateRes.entries[0].rank, 1);
  assert.equal(updateRes.entries[1].name, 'Kenji Sato');
  assert.equal(updateRes.entries[1].rank, 2);

  // Realtime INSERT from yesterday -> strictly rejected!
  const staleRes = applyDailyLeaderboardRealtimeEvent({
    currentEntries: updateRes.entries,
    eventType: 'INSERT',
    newRow: {
      id: 'row-old',
      user_id: '33333333-3333-4333-8333-333333333333',
      display_name: 'Old Trader',
      account_type: 'funded',
      leaderboard_date: '2026-11-25',
      daily_pnl: 99999,
      daily_pnl_pct: 99,
      trades_count: 20,
      updated_at: '2026-11-25T23:55:00Z',
    },
    activeDate,
    accountType: 'funded',
  });
  assert.equal(staleRes.changed, false);
  assert.equal(staleRes.entries.length, 2);

  // Realtime DELETE removes entry and recalculates ranks
  const deleteRes = applyDailyLeaderboardRealtimeEvent({
    currentEntries: updateRes.entries,
    eventType: 'DELETE',
    oldRow: { id: 'row-a', user_id: '11111111-1111-4111-8111-111111111111' },
    activeDate,
    accountType: 'funded',
  });
  assert.equal(deleteRes.changed, true);
  assert.equal(deleteRes.entries.length, 1);
  assert.equal(deleteRes.entries[0].name, 'Kenji Sato');
  assert.equal(deleteRes.entries[0].rank, 1);
});

test('resolveLiveUserDailyStanding merges current user live today P&L and computes exact live position', () => {
  const activeDate = '2026-11-26';
  const dbRows = [
    mapDailyLeaderboardRow({
      id: 'r1',
      user_id: '11111111-1111-4111-8111-111111111111',
      display_name: 'Top Trader',
      country: 'Singapore',
      country_code: 'SG',
      account_type: 'funded',
      leaderboard_date: activeDate,
      daily_pnl: 800,
      daily_pnl_pct: 8.0,
      trades_count: 3,
      wins_count: 3,
      updated_at: '2026-11-26T08:00:00Z',
    }),
    mapDailyLeaderboardRow({
      id: 'r2',
      user_id: '22222222-2222-4222-8222-222222222222',
      display_name: 'Third Place',
      country: 'India',
      country_code: 'IN',
      account_type: 'funded',
      leaderboard_date: activeDate,
      daily_pnl: 250,
      daily_pnl_pct: 5.0,
      trades_count: 2,
      wins_count: 2,
      updated_at: '2026-11-26T08:10:00Z',
    }),
  ];

  const standing = resolveLiveUserDailyStanding({
    entries: dbRows,
    userId: '5e0fb76f-4193-4e28-b91e-77a9486f1234',
    displayName: 'Yohan Siriwardana',
    country: 'Sri Lanka',
    countryCode: 'LK',
    accountType: 'funded',
    leaderboardDate: activeDate,
    localStats: {
      accountType: 'funded',
      leaderboardDate: activeDate,
      dailyPnl: 420,
      dailyPnlPct: 8.4,
      tradesCount: 2,
      winsCount: 2,
      winRate: 100,
      startingCapitalBase: 5000,
      hasEligibleAccount: true,
    },
  });

  assert.equal(standing.isRanked, true);
  assert.equal(standing.userRank, 2);
  assert.equal(standing.totalRanked, 3);
  assert.equal(standing.rankedEntries[1].name, 'Yohan Siriwardana');
  assert.equal(standing.rankedEntries[1].isCurrentUser, true);
  assert.equal(standing.rankedEntries[1].dailyPnl, 420);
});

test('upsertDailyLeaderboardEntryWithAdapter validates UUID and builds clean display_name payload', async () => {
  const captured: DailyLeaderboardUpsertPayload[] = [];
  const validUserId = '5e0fb76f-4193-4e28-b91e-77a9486f1234';

  const okRes = await upsertDailyLeaderboardEntryWithAdapter(
    {
      userId: validUserId,
      userProfile: { full_name: 'Yohan Siriwardana' },
      displayName: validUserId, // raw UUID must never leak into display_name!
      country: 'Sri Lanka',
      countryCode: 'LK',
      accountType: 'self_funded',
      leaderboardDate: '2026-11-26',
      dailyPnl: 315.456,
      dailyPnlPct: 15.772,
      tradesCount: 4,
      winsCount: 3,
      nowIso: '2026-11-26T12:00:00.000Z',
    },
    {
      upsertRow: async (payload) => {
        captured.push(payload);
        return { ok: true };
      },
    }
  );

  assert.equal(okRes.ok, true);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].display_name, 'Yohan Siriwardana');
  assert.equal(captured[0].account_type, 'self_funded');
  assert.equal(captured[0].leaderboard_date, '2026-11-26');
  assert.equal(captured[0].daily_pnl, 315.46);
  assert.equal(captured[0].daily_pnl_pct, 15.77);

  // Invalid non-UUID userId is rejected cleanly without hitting DB
  const badRes = await upsertDailyLeaderboardEntryWithAdapter(
    {
      userId: 'guest-local-123',
      accountType: 'funded',
      leaderboardDate: '2026-11-26',
      dailyPnl: 100,
      dailyPnlPct: 2,
      tradesCount: 1,
    },
    {
      upsertRow: async () => {
        throw new Error('Should not be called for non-UUID');
      },
    }
  );
  assert.equal(badRes.ok, false);

  const built = buildDailyLeaderboardUpsertPayload({
    userId: validUserId,
    displayName: 'Test User',
    accountType: 'funded',
    leaderboardDate: '2026-11-26',
    dailyPnl: -45,
    dailyPnlPct: -0.9,
    tradesCount: 1,
    winsCount: 0,
  });
  assert.equal(built.daily_pnl, -45);
  assert.equal(built.wins_count, 0);
});
