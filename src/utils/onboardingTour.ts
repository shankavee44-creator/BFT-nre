import { supabase } from './supabase.ts';
import { apiUpdateProfile } from './apiClient.ts';
import type { UserProfile } from '../types/index.ts';

export type OnboardingStepId =
  | 'accounts_parity'
  | 'clock_timezone'
  | 'payments_alerts'
  | 'rules_affiliate';

export const OPEN_ONBOARDING_TOUR_EVENT = 'bft-open-onboarding-tour';

export function dispatchOpenOnboardingTour(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_ONBOARDING_TOUR_EVENT));
  }
}

export interface OnboardingTourStep {
  stepNumber: number;
  id: OnboardingStepId;
  kicker: string;
  title: string;
  description: string;
  highlights: string[];
  accent: 'ice' | 'emerald';
  targetSelectors: string[];
  recommendedTab?: 'dashboard' | 'terminal' | 'home';
  dashboardSubTab?: 'accounts' | 'kyc' | 'security' | 'affiliate' | 'profile';
}

export interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Safely resolves the first visible, connected DOM target matching `selectors`.
 * Returns null cleanly if selectors fail, elements are detached, or rects are 0/NaN/Infinity.
 */
export function resolveSafeSpotlightRect(
  selectors: ReadonlyArray<string>,
  queryFn: (selector: string) => {
    isConnected?: boolean;
    getBoundingClientRect?: () => { top: number; left: number; width: number; height: number } | null;
  } | null,
  viewport: { width: number; height: number },
  pad = 6
): { rect: SpotlightRect | null; matchedElement: unknown | null } {
  const vw = Number.isFinite(viewport?.width) && viewport.width > 0 ? viewport.width : 0;
  const vh = Number.isFinite(viewport?.height) && viewport.height > 0 ? viewport.height : 0;
  if (vw <= 0 || vh <= 0 || !Array.isArray(selectors)) {
    return { rect: null, matchedElement: null };
  }
  for (const selector of selectors) {
    if (typeof selector !== 'string' || !selector.trim()) continue;
    try {
      const el = queryFn(selector);
      if (!el || el.isConnected === false || typeof el.getBoundingClientRect !== 'function') {
        continue;
      }
      const r = el.getBoundingClientRect();
      if (
        !r ||
        !Number.isFinite(r.top) ||
        !Number.isFinite(r.left) ||
        !Number.isFinite(r.width) ||
        !Number.isFinite(r.height) ||
        r.width <= 0 ||
        r.height <= 0
      ) {
        continue;
      }
      return {
        matchedElement: el,
        rect: {
          top: Math.max(4, r.top - pad),
          left: Math.max(4, r.left - pad),
          width: Math.min(Math.max(1, vw - 8), r.width + pad * 2),
          height: Math.min(Math.max(1, vh - 8), r.height + pad * 2),
        },
      };
    } catch {
      continue;
    }
  }
  return { rect: null, matchedElement: null };
}

export const ONBOARDING_TOUR_STEPS: OnboardingTourStep[] = [
  {
    stepNumber: 1,
    id: 'accounts_parity',
    kicker: 'Step 1 of 4 · Accounts',
    title: 'Accounts & Parity',
    description:
      'Switch smoothly between your trading accounts with live PC & Mobile balance parity.',
    highlights: [
      'Funded Account (ice-blue diamond) appears first for instant access',
      'Self Capital (emerald diamond) trades with 5s+ expiry',
      'Demo stays untouched for risk-free practice',
    ],
    accent: 'ice',
    targetSelectors: [
      '[data-testid="mobile-account-switcher"]',
      '[data-testid="header-account-switcher"]',
      '[data-testid="dashboard-trades-summary-card"]',
    ],
    recommendedTab: 'terminal',
    dashboardSubTab: 'accounts',
  },
  {
    stepNumber: 2,
    id: 'clock_timezone',
    kicker: 'Step 2 of 4 · Timing',
    title: 'Clock Mode & Timezone',
    description:
      'Pick your exact HH:MM expiry slot aligned to your saved Profile timezone.',
    highlights: [
      'Set your zone in Profile (e.g., Asia/Colombo UTC+05:30)',
      'Clock Mode locks exact wall-clock expiry timestamps',
      'Identical countdown & settlement across PC and Mobile',
    ],
    accent: 'emerald',
    targetSelectors: [
      '[data-testid="clock-mode-toggle"]',
      '[data-testid="profile-timezone-card"]',
      '[data-testid="nav-terminal-btn"]',
    ],
    recommendedTab: 'terminal',
    dashboardSubTab: 'profile',
  },
  {
    stepNumber: 3,
    id: 'payments_alerts',
    kicker: 'Step 3 of 4 · Funding',
    title: 'Payments & Alerts',
    description:
      'Manage crypto funding and real-time updates from clean, isolated views.',
    highlights: [
      'Compact 2-step Deposit popup (deposits only in History)',
      'Isolated Payments, Withdrawals & Trades tabs — no P2P',
      'Notification Center tracks deposits, payouts & site updates',
    ],
    accent: 'ice',
    targetSelectors: [
      '[data-testid="header-notifications-bell-btn"]',
      '[data-testid="mobile-terminal-notifications-bell-btn"]',
      '[data-testid="header-deposit-btn"]',
    ],
    recommendedTab: 'dashboard',
    dashboardSubTab: 'accounts',
  },
  {
    stepNumber: 4,
    id: 'rules_affiliate',
    kicker: 'Step 4 of 4 · Rules & Rewards',
    title: 'Rules & Affiliate Tiers',
    description:
      'Follow funded risk rules and earn tiered commissions from every active referral.',
    highlights: [
      'Funded rules: >= 30s trades, no Martingale, no Hedging',
      '5% Self Capital turnover · 10% Funded Purchase',
      '8% Funded Withdrawal commission — reopen anytime via Profile',
    ],
    accent: 'emerald',
    targetSelectors: [
      '[data-testid="dashboard-tab-affiliate"]',
      '[data-testid="dashboard-tab-profile"]',
      '[data-testid="nav-dashboard-btn"]',
    ],
    recommendedTab: 'dashboard',
    dashboardSubTab: 'affiliate',
  },
];

const ONBOARDING_STORAGE_PREFIX = 'bft_onboarding_completed_';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const inMemoryOnboardingCompleted = new Set<string>();

function normalizeIdentityKeys(params: {
  userId?: string | null;
  email?: string | null;
}): string[] {
  const keys: string[] = [];
  const cleanId = String(params.userId || '').trim();
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  if (cleanId) keys.push(`id:${cleanId}`);
  if (cleanEmail) keys.push(`email:${cleanEmail}`);
  return keys;
}

/**
 * Checks whether the given user has already completed or skipped the Onboarding Tour,
 * checking both the UserProfile fields (`onboarding_completed` / `onboardingCompleted`)
 * and persistent local storage flags.
 */
export function isUserOnboardingCompleted(
  profile: Partial<UserProfile> | Record<string, any> | null | undefined
): boolean {
  if (!profile || typeof profile !== 'object') return false;

  if (
    profile.onboarding_completed === true ||
    profile.onboardingCompleted === true
  ) {
    return true;
  }

  const keys = normalizeIdentityKeys({
    userId: profile.id || profile.user_id,
    email: profile.email,
  });

  for (const key of keys) {
    if (inMemoryOnboardingCompleted.has(key)) {
      return true;
    }
    try {
      if (
        typeof localStorage !== 'undefined' &&
        localStorage.getItem(`${ONBOARDING_STORAGE_PREFIX}${key}`) === 'true'
      ) {
        return true;
      }
    } catch {
      // ignore storage errors
    }
  }

  return false;
}

/**
 * Marks onboarding as completed in local storage and memory for immediate persistence across reloads.
 */
export function markLocalOnboardingCompleted(params: {
  userId?: string | null;
  email?: string | null;
}): void {
  const keys = normalizeIdentityKeys(params);
  for (const key of keys) {
    inMemoryOnboardingCompleted.add(key);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`${ONBOARDING_STORAGE_PREFIX}${key}`, 'true');
      }
    } catch {
      // ignore storage errors
    }
  }
}

/**
 * Clears local onboarding completion state for a specific user (used on fresh registration or test reset).
 */
export function clearLocalOnboardingCompleted(params: {
  userId?: string | null;
  email?: string | null;
}): void {
  const keys = normalizeIdentityKeys(params);
  for (const key of keys) {
    inMemoryOnboardingCompleted.delete(key);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`${ONBOARDING_STORAGE_PREFIX}${key}`);
      }
    } catch {
      // ignore storage errors
    }
  }
}

/**
 * Pure helper to determine whether the Onboarding Tour should automatically display.
 */
export function shouldShowOnboardingTour(params: {
  profile: Partial<UserProfile> | null | undefined;
  isAutostart?: boolean;
  forceTourParam?: boolean;
}): boolean {
  const { profile, isAutostart = false, forceTourParam = false } = params;
  if (forceTourParam) return true;
  if (!profile || !profile.isLoggedIn) return false;
  if (isAutostart) return false;
  return !isUserOnboardingCompleted(profile);
}

/**
 * Pure step navigation state machine for the Onboarding Tour.
 */
export function resolveNextTourStepIndex(params: {
  currentIndex: number;
  action: 'next' | 'back' | 'goto';
  targetIndex?: number;
  totalSteps?: number;
}): { nextIndex: number; isCompleted: boolean } {
  const total = params.totalSteps ?? ONBOARDING_TOUR_STEPS.length;
  const safeCurrent = Math.max(0, Math.min(total - 1, params.currentIndex));

  if (params.action === 'next') {
    if (safeCurrent + 1 >= total) {
      return { nextIndex: safeCurrent, isCompleted: true };
    }
    return { nextIndex: safeCurrent + 1, isCompleted: false };
  }

  if (params.action === 'back') {
    return { nextIndex: Math.max(0, safeCurrent - 1), isCompleted: false };
  }

  if (params.action === 'goto' && typeof params.targetIndex === 'number') {
    const clamped = Math.max(0, Math.min(total - 1, params.targetIndex));
    return { nextIndex: clamped, isCompleted: false };
  }

  return { nextIndex: safeCurrent, isCompleted: false };
}

const TUTORIAL_DISMISSED_AT_PREFIX = 'bft_tutorial_dismissed_at_';

/**
 * Persists `onboarding_completed: true` to Neon PostgreSQL via the existing
 * `POST /api/profile/update` endpoint (`Cache-Control: no-store, no-cache, must-revalidate, max-age=0`)
 * plus local storage hints (`tutorial_dismissed_at`) for zero-flash cross-device parity.
 */
export async function persistOnboardingCompletedToNeon(params: {
  userId?: string | null;
  email?: string | null;
  completed?: boolean;
  updateProfileFn?: (data: {
    userId?: string;
    email?: string;
    onboardingCompleted?: boolean;
  }) => Promise<{ ok?: boolean; error?: string }>;
  nowIso?: string;
}): Promise<{ ok: boolean; updatedInNeon: boolean; dismissedAt: string; error?: string }> {
  const {
    userId,
    email,
    completed = true,
    updateProfileFn,
    nowIso = new Date().toISOString(),
  } = params;

  if (completed) {
    markLocalOnboardingCompleted({ userId, email });
    const keys = normalizeIdentityKeys({ userId, email });
    for (const key of keys) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(`${TUTORIAL_DISMISSED_AT_PREFIX}${key}`, nowIso);
        }
      } catch {
        // ignore storage errors
      }
    }
  } else {
    clearLocalOnboardingCompleted({ userId, email });
  }

  let updatedInNeon = false;
  try {
    const updater = updateProfileFn ?? apiUpdateProfile;
    const res = await updater({
      userId: userId || undefined,
      email: email || undefined,
      onboardingCompleted: completed,
    });
    updatedInNeon = Boolean(res?.ok);
    return {
      ok: true,
      updatedInNeon,
      dismissedAt: nowIso,
      ...(res?.ok ? {} : { error: res?.error || 'Deferred remote sync' }),
    };
  } catch (err: any) {
    return {
      ok: true,
      updatedInNeon: false,
      dismissedAt: nowIso,
      error: err?.message || 'Saved locally; remote sync deferred',
    };
  }
}

/**
 * Persists `onboarding_completed: true` to the Supabase `profiles` table
 * (matching by user UUID and/or email) as well as local storage and Auth metadata.
 */
export async function persistOnboardingCompletedToSupabase(params: {
  userId?: string | null;
  email?: string | null;
  supabaseClient?: any;
}): Promise<{ ok: boolean; updatedInSupabase: boolean; error?: string }> {
  const { userId, email, supabaseClient = supabase } = params;
  markLocalOnboardingCompleted({ userId, email });

  const cleanId = String(userId || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  let updatedInSupabase = false;

  try {
    // 1. Update public.profiles by UUID if valid
    if (cleanId && UUID_REGEX.test(cleanId) && supabaseClient?.from) {
      const { data, error } = await supabaseClient
        .from('profiles')
        .update({ onboarding_completed: true })
        .eq('id', cleanId)
        .select('id, onboarding_completed');

      if (!error && Array.isArray(data) && data.length > 0) {
        updatedInSupabase = true;
      } else if (error) {
        const msg = String(error.message || '');
        if (!msg.includes('onboarding_completed') && !msg.includes('column')) {
          console.warn('[Onboarding Tour] Supabase profile update notice:', msg);
        }
      }
    }

    // 2. Fallback / complement: update public.profiles by email if not yet confirmed
    if (!updatedInSupabase && cleanEmail && supabaseClient?.from) {
      const { data, error } = await supabaseClient
        .from('profiles')
        .update({ onboarding_completed: true })
        .ilike('email', cleanEmail)
        .select('id, onboarding_completed');

      if (!error && Array.isArray(data) && data.length > 0) {
        updatedInSupabase = true;
      }
    }

    // 3. Also sync to Supabase Auth user_metadata if an authenticated session is active
    if (supabaseClient?.auth?.updateUser) {
      await supabaseClient.auth
        .updateUser({
          data: { onboarding_completed: true },
        })
        .catch(() => {});
    }

    return { ok: true, updatedInSupabase };
  } catch (err: any) {
    return {
      ok: true,
      updatedInSupabase: false,
      error: err?.message || 'Saved locally; remote sync deferred',
    };
  }
}
