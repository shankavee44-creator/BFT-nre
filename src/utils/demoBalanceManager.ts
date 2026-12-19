/**
 * Demo Balance Manager & Quotex Account Switcher Utilities
 * Handles validation, formatting, 8-digit numeric Trader IDs, and Supabase persistence.
 */
import { commitProfileBalanceToSupabase, recordDirectBalanceCommit } from './supabaseRealtimeSync';
import { UserProfile } from '../types';
import { resolveUserNumericId } from './p2pTransfer';
import {
  MIN_DEMO_BALANCE,
  MAX_DEMO_BALANCE,
  DEMO_BALANCE_LIMITS,
  validateDemoBalance,
  type ValidationResult,
} from './serverSharedHelpers.ts';

export { MIN_DEMO_BALANCE, MAX_DEMO_BALANCE, DEMO_BALANCE_LIMITS, validateDemoBalance };
export type { ValidationResult };

/**
 * Computes a stable, 8-digit numeric trader ID from user profile, user id, or email.
 * Synchronizes with resolveUserNumericId to guarantee the ID displayed in the profile menu
 * matches the numeric_id used in P2P transfers and the user dashboard.
 */
export function getNumericTraderId(
  userIdentifier: string | Partial<UserProfile> | undefined | null
): string {
  if (!userIdentifier) return '90259973';
  if (typeof userIdentifier === 'object') {
    return resolveUserNumericId(userIdentifier);
  }
  const digits = String(userIdentifier).trim().replace(/^#/, '');
  if (/^\d{5,10}$/.test(digits)) {
    return digits;
  }
  return resolveUserNumericId(null, {
    numeric_id: userIdentifier,
    email: userIdentifier,
    id: userIdentifier,
  });
}

/**
 * Formats account balance with currency and privacy toggle support.
 */
export function formatAccountBalance(
  balance: number,
  currencyOrHide?: string | boolean,
  maybeHide?: boolean
): string {
  const isHidden = typeof currencyOrHide === 'boolean' ? currencyOrHide : (maybeHide ?? false);
  const currencySymbol = typeof currencyOrHide === 'string' && currencyOrHide === 'EUR' ? '€' : '$';
  if (isHidden) {
    return '••••••';
  }
  return (
    currencySymbol +
    balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  );
}

export interface PersistDemoBalanceParams {
  userId?: string;
  userEmail?: string;
  newBalance: number;
}

/**
 * Persists custom demo balance to Supabase `profiles.demo_balance`, local state, and API fallback.
 */
export async function persistCustomDemoBalance(
  params: PersistDemoBalanceParams
): Promise<{ success: boolean; balance: number; error?: string }> {
  const validation = validateDemoBalance(params.newBalance);
  if (!validation.isValid) {
    return { success: false, balance: validation.normalizedBalance, error: validation.error };
  }
  const normalized = validation.normalizedBalance;

  // 1. Save to local storage for immediate zero-latency feedback
  try {
    localStorage.setItem('bft_custom_demo_balance', String(normalized));
    const cachedProfile = localStorage.getItem('bft_user_profile');
    if (cachedProfile) {
      const parsed = JSON.parse(cachedProfile);
      parsed.demoBalance = normalized;
      localStorage.setItem('bft_user_profile', JSON.stringify(parsed));
    }
  } catch (err) {
    console.warn('[DemoBalanceManager] LocalStorage update warning:', err);
  }

  // 2. Persist directly to Neon PostgreSQL via backend API
  try {
    recordDirectBalanceCommit('demo_balance', normalized);
    let token = '';
    try {
      token =
        localStorage.getItem('bft_jwt_session') ||
        sessionStorage.getItem('bft_jwt_session') ||
        localStorage.getItem('bft_neon_token') ||
        sessionStorage.getItem('bft_neon_token') ||
        '';
    } catch {
      // ignore
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const res = await fetch('/api/profile/demo-balance', {
      method: 'POST',
      headers,
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({
        userId: params.userId,
        email: params.userEmail,
        demoBalance: normalized,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) {
      return {
        success: false,
        balance: normalized,
        error: data?.error || `Failed to save demo balance (${res.status}).`,
      };
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('bft-balance-sync-requested', {
          detail: { reason: 'demo_balance_updated', balance: normalized },
        })
      );
    }
  } catch (err: any) {
    return {
      success: false,
      balance: normalized,
      error: err?.message || 'Network error saving demo balance.',
    };
  }

  return { success: true, balance: normalized };
}
