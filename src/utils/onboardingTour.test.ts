import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ONBOARDING_TOUR_STEPS,
  isUserOnboardingCompleted,
  markLocalOnboardingCompleted,
  clearLocalOnboardingCompleted,
  shouldShowOnboardingTour,
  resolveNextTourStepIndex,
  persistOnboardingCompletedToNeon,
  persistOnboardingCompletedToSupabase,
  resolveSafeSpotlightRect,
} from './onboardingTour.ts';

test('Onboarding Tour defines the 4 compact guided steps with emerald/ice accents', () => {
  assert.equal(ONBOARDING_TOUR_STEPS.length, 4);

  assert.equal(ONBOARDING_TOUR_STEPS[0].stepNumber, 1);
  assert.equal(ONBOARDING_TOUR_STEPS[0].id, 'accounts_parity');
  assert.equal(ONBOARDING_TOUR_STEPS[0].title, 'Accounts & Parity');
  assert.equal(ONBOARDING_TOUR_STEPS[0].accent, 'ice');

  assert.equal(ONBOARDING_TOUR_STEPS[1].stepNumber, 2);
  assert.equal(ONBOARDING_TOUR_STEPS[1].id, 'clock_timezone');
  assert.equal(ONBOARDING_TOUR_STEPS[1].title, 'Clock Mode & Timezone');
  assert.equal(ONBOARDING_TOUR_STEPS[1].accent, 'emerald');

  assert.equal(ONBOARDING_TOUR_STEPS[2].stepNumber, 3);
  assert.equal(ONBOARDING_TOUR_STEPS[2].id, 'payments_alerts');
  assert.equal(ONBOARDING_TOUR_STEPS[2].title, 'Payments & Alerts');
  assert.equal(ONBOARDING_TOUR_STEPS[2].accent, 'ice');

  assert.equal(ONBOARDING_TOUR_STEPS[3].stepNumber, 4);
  assert.equal(ONBOARDING_TOUR_STEPS[3].id, 'rules_affiliate');
  assert.equal(ONBOARDING_TOUR_STEPS[3].title, 'Rules & Affiliate Tiers');
  assert.equal(ONBOARDING_TOUR_STEPS[3].accent, 'emerald');
});

test('resolveNextTourStepIndex advances forward, steps backward, and marks completion after Step 4', () => {
  const backAtStart = resolveNextTourStepIndex({ currentIndex: 0, action: 'back' });
  assert.equal(backAtStart.nextIndex, 0);
  assert.equal(backAtStart.isCompleted, false);

  const toStep2 = resolveNextTourStepIndex({ currentIndex: 0, action: 'next' });
  assert.equal(toStep2.nextIndex, 1);
  assert.equal(toStep2.isCompleted, false);

  const toStep4 = resolveNextTourStepIndex({ currentIndex: 2, action: 'next' });
  assert.equal(toStep4.nextIndex, 3);
  assert.equal(toStep4.isCompleted, false);

  const completeFromStep4 = resolveNextTourStepIndex({ currentIndex: 3, action: 'next' });
  assert.equal(completeFromStep4.isCompleted, true);
});

test('shouldShowOnboardingTour triggers on first login and suppresses once onboarding_completed is true', () => {
  const testUser = {
    id: '11111111-2222-4333-8444-555555555555',
    email: 'newtrader@bft.io',
    isLoggedIn: true,
    onboarding_completed: false,
  };

  clearLocalOnboardingCompleted({ userId: testUser.id, email: testUser.email });

  assert.equal(
    shouldShowOnboardingTour({ profile: { ...testUser, isLoggedIn: false } }),
    false
  );

  assert.equal(shouldShowOnboardingTour({ profile: testUser }), true);

  assert.equal(
    shouldShowOnboardingTour({ profile: testUser, isAutostart: true }),
    false
  );
  assert.equal(
    shouldShowOnboardingTour({ profile: testUser, isAutostart: true, forceTourParam: true }),
    true
  );

  assert.equal(
    shouldShowOnboardingTour({
      profile: { ...testUser, onboarding_completed: true },
    }),
    false
  );

  assert.equal(
    shouldShowOnboardingTour({
      profile: { ...testUser, onboardingCompleted: true } as any,
    }),
    false
  );
});

test('persistOnboardingCompletedToNeon calls updateProfileFn with onboardingCompleted: true and stores dismissedAt locally', async () => {
  const userId = '77777777-6666-4555-8444-333333333333';
  const email = 'neon_onboard@bft.io';
  clearLocalOnboardingCompleted({ userId, email });

  const originalLocalStorage = (globalThis as any).localStorage;
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };

  try {
    let capturedPayload: Record<string, any> | null = null;
    const nowIso = '2026-12-25T12:00:00.000Z';

    assert.equal(isUserOnboardingCompleted({ id: userId, email }), false);

    const res = await persistOnboardingCompletedToNeon({
      userId,
      email,
      completed: true,
      nowIso,
      updateProfileFn: async (data) => {
        capturedPayload = data;
        return { ok: true };
      },
    });

    assert.equal(res.ok, true);
    assert.equal(res.updatedInNeon, true);
    assert.equal(res.dismissedAt, nowIso);
    assert.deepEqual(capturedPayload, {
      userId,
      email,
      onboardingCompleted: true,
    });
    assert.equal(isUserOnboardingCompleted({ id: userId, email }), true);
    assert.equal(store.get(`bft_tutorial_dismissed_at_id:${userId}`), nowIso);
    assert.equal(store.get(`bft_tutorial_dismissed_at_email:${email}`), nowIso);
  } finally {
    if (originalLocalStorage === undefined) {
      delete (globalThis as any).localStorage;
    } else {
      (globalThis as any).localStorage = originalLocalStorage;
    }
  }
});

test('resolveSafeSpotlightRect safely ignores missing, disconnected, or zero/NaN rects', () => {
  const missing = resolveSafeSpotlightRect(
    ['[data-missing="true"]'],
    () => null,
    { width: 390, height: 844 }
  );
  assert.equal(missing.rect, null);

  const nanRect = resolveSafeSpotlightRect(
    ['[data-nan="true"]'],
    () => ({
      isConnected: true,
      getBoundingClientRect: () => ({ top: NaN, left: 10, width: 100, height: 40 }),
    }),
    { width: 390, height: 844 }
  );
  assert.equal(nanRect.rect, null);

  const valid = resolveSafeSpotlightRect(
    ['[data-ok="true"]'],
    () => ({
      isConnected: true,
      getBoundingClientRect: () => ({ top: 20, left: 16, width: 120, height: 44 }),
    }),
    { width: 390, height: 844 },
    6
  );
  assert.deepEqual(valid.rect, { top: 14, left: 10, width: 132, height: 56 });
});

test('persistOnboardingCompletedToSupabase updates Supabase profiles table with onboarding_completed: true and persists locally', async () => {
  const userId = '99999999-8888-4777-8666-555555555555';
  const email = 'verified_onboard@bft.io';
  clearLocalOnboardingCompleted({ userId, email });

  let capturedTable = '';
  let capturedPayload: Record<string, any> | null = null;
  let capturedFilterCol = '';
  let capturedFilterVal = '';

  const mockSupabase = {
    from: (table: string) => {
      capturedTable = table;
      return {
        update: (payload: Record<string, any>) => {
          capturedPayload = payload;
          return {
            eq: (col: string, val: string) => {
              capturedFilterCol = col;
              capturedFilterVal = val;
              return {
                select: async () => ({
                  data: [{ id: userId, onboarding_completed: true }],
                  error: null,
                }),
              };
            },
          };
        },
      };
    },
  };

  assert.equal(isUserOnboardingCompleted({ id: userId, email }), false);

  const res = await persistOnboardingCompletedToSupabase({
    userId,
    email,
    supabaseClient: mockSupabase,
  });

  assert.equal(res.ok, true);
  assert.equal(res.updatedInSupabase, true);
  assert.equal(capturedTable, 'profiles');
  assert.deepEqual(capturedPayload, { onboarding_completed: true });
  assert.equal(capturedFilterCol, 'id');
  assert.equal(capturedFilterVal, userId);
  assert.equal(isUserOnboardingCompleted({ id: userId, email }), true);
});

