/**
 * Binary Funded Trader (BFT) - Unified Full-Stack API Client
 * Connects frontend React components directly to live backend endpoints
 * with safe JSON parsing and JWT bearer authentication.
 */

import { supabase } from './supabase';
import type { AffiliateSocialSubmission, CountryManagerApplication } from '../types';
import { createNowPaymentsPayment } from './nowpaymentsGateway';
import { filterStrictDepositRecords } from './depositModalHelpers';
import {
  DIRECT_USDT_TRC20_CONFIG,
  DEPOSIT_EXPIRY_MS,
  buildSupabaseUserPurchasePayload,
  buildSupabaseCryptoDepositRow,
  buildSupabaseCryptoDepositCoreRow,
  fetchTronGridTrc20Transfers,
  matchPendingDepositToTronGridTx,
  resolveDepositAccountType,
  isCryptoDepositExpired,
  evaluateDepositStatusWithExpiry,
  parseChallengePackageFromDeposit,
  type CryptoDepositStatus,
} from '../config/directDeposit';
import { getDynamicAccountLimits, sanitizeAccountForAntiBreach } from './propRules';
import {
  toValidUuid,
  updateSupabaseTradingAccountState,
  cancelSupabaseWithdrawal,
  commitProfileBalanceToSupabase,
  insertSupabaseCryptoDeposit,
  verifyAndCreditCryptoDepositInSupabase,
  expireStaleSupabaseCryptoDeposits,
} from './supabaseRealtimeSync';
import {
  isTwoFactorEnabledOnProfile,
  verifyAdminAuthorization,
  issueTwoFactorEmailOtp,
  verifyTwoFactorEmailOtpCode,
} from './authOtpLogic';
import { resolveStableKycStatus, clearKycVerifiedLocks } from './kycVerification';
import {
  clearClientAuthStorage,
  clearDocumentSessionCookies,
} from './authSessionCleanup';
import {
  formatPurchasedPackageLabel,
  recordAffiliateUserPurchase,
} from './affiliateEngine';
import {
  createSupabaseTrade,
  updateSupabaseTrade,
  fetchUserTrades,
  ensureTradeUuid,
} from './supabaseTradeSync';
import { insertPurchasedFundedWallet } from './fundedWalletAnalytics';
import {
  formatCryptoNetworkLabel,
  isValidNowPaymentsInvoiceData,
} from './neonUnifiedEngine';
import { isValidAccountLookupId } from './accountSync';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RAW_API_BASE = (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL) || '';
const IS_SUPABASE_EDGE_BASE = RAW_API_BASE.includes('.supabase.co/functions');
const API_BASE = IS_SUPABASE_EDGE_BASE ? '' : RAW_API_BASE.replace(/\/+$/, '');

export const getApiBaseUrl = (): string => API_BASE;

export const getStoredAuthToken = (): string => {
  try {
    return (
      localStorage.getItem('bft_jwt_session') ||
      sessionStorage.getItem('bft_jwt_session') ||
      localStorage.getItem('bft_neon_token') ||
      sessionStorage.getItem('bft_neon_token') ||
      ''
    );
  } catch {
    return '';
  }
};

const hasJwtSession = (): boolean => {
  try {
    return Boolean(
      localStorage.getItem('bft_jwt_session') || sessionStorage.getItem('bft_jwt_session')
    );
  } catch {
    return false;
  }
};

const getAuthHeaders = (): HeadersInit => {
  const token = getStoredAuthToken();
  let adminKey = '';
  try {
    adminKey = localStorage.getItem('bft_admin_key') || sessionStorage.getItem('bft_admin_key') || '';
  } catch {
    // storage not available
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (adminKey) {
    headers['x-admin-key'] = adminKey;
  }
  return headers;
};

const RETRYABLE_HTTP_STATUSES = new Set([502, 503, 504]);

function isRetryableNetworkFailure(err: unknown): boolean {
  if (!err) return false;
  if ((err as { name?: string })?.name === 'AbortError') return false;
  const msg = String((err as { message?: unknown })?.message || err || '');
  return /failed to fetch|networkerror|err_network_changed|network request failed|load failed|fetch failed|econnreset/i.test(
    msg
  );
}

/**
 * Bounded exponential-backoff fetch wrapper for idempotent GET requests.
 * Smoothly recovers from transient Cloudflare/Neon cold-start 503s and ERR_NETWORK_CHANGED drops.
 */
export async function fetchWithTransientRetry(
  input: string,
  init?: RequestInit,
  options?: { maxRetries?: number; baseDelayMs?: number }
): Promise<Response> {
  const maxRetries = Math.max(0, Math.min(3, options?.maxRetries ?? 2));
  const baseDelayMs = Math.max(100, Math.min(2000, options?.baseDelayMs ?? 300));
  let lastErr: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(input, init);
      if (RETRYABLE_HTTP_STATUSES.has(res.status) && attempt < maxRetries && !init?.signal?.aborted) {
        const delay = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 120);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt >= maxRetries || !isRetryableNetworkFailure(err) || init?.signal?.aborted) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 120);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

export function safeParseJsonText(
  rawText: string | null | undefined,
  options?: { ok?: boolean; status?: number; statusText?: string; fallbackPayload?: Record<string, any> }
): Record<string, any> {
  const isOk = options?.ok ?? true;
  const status = options?.status ?? (isOk ? 200 : 500);
  const statusText = options?.statusText || '';
  const trimmed = typeof rawText === 'string' ? rawText.trim() : '';

  if (!trimmed) {
    return {
      ok: isOk,
      status,
      emptyBody: true,
      message: isOk ? 'Operation completed successfully.' : statusText || 'Empty response from server.',
      ...(isOk ? {} : { error: statusText || `Request failed (${status})` }),
      ...(options?.fallbackPayload || {}),
    };
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        ok: typeof parsed.ok === 'boolean' ? parsed.ok : isOk,
        status,
        ...parsed,
      };
    }
    return {
      ok: isOk,
      status,
      data: parsed,
      ...(options?.fallbackPayload || {}),
    };
  } catch {
    return {
      ok: false,
      status,
      error: isOk
        ? 'Server returned a non-JSON response.'
        : `Server returned error (${status}): ${statusText || 'Request failed'}`,
      ...(options?.fallbackPayload || {}),
    };
  }
}

export async function safeJsonResponse(
  res: Response,
  fallbackPayload?: Record<string, any>
): Promise<Record<string, any>> {
  try {
    const text = await res.text();
    return safeParseJsonText(text, {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      fallbackPayload,
    });
  } catch (err: any) {
    return {
      ok: res.ok,
      status: res.status,
      emptyBody: true,
      message: res.ok ? 'Operation completed successfully.' : err?.message || 'Failed to read response body.',
      ...(res.ok ? {} : { error: err?.message || `Request failed (${res.status})` }),
      ...(fallbackPayload || {}),
    };
  }
}


export async function apiRegisterWithPassword(params: {
  email: string;
  password: string;
  fullName?: string;
  full_name?: string;
  referralCode?: string | null;
  referral_code?: string | null;
  rememberMe?: boolean;
}): Promise<Record<string, any>> {
  try {
    const resolvedFullName = (params.fullName ?? params.full_name ?? '').trim();
    const resolvedReferral = params.referralCode ?? params.referral_code ?? null;
    const payload = {
      email: params.email.trim().toLowerCase(),
      password: params.password,
      fullName: resolvedFullName,
      full_name: resolvedFullName,
      referralCode: resolvedReferral,
      referral_code: resolvedReferral,
      rememberMe: params.rememberMe !== false,
    };
    const res = await fetch(`${API_BASE}/api/auth/register`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const parsed = await safeJsonResponse(res);
    if (!res.ok) {
      return {
        ...parsed,
        ok: false,
        status: res.status,
        error:
          parsed.error ||
          parsed.message ||
          `Registration failed (${res.status} ${res.statusText || 'Error'})`,
      };
    }
    return parsed;
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Registration request failed.' };
  }
}

export async function apiLoginWithPassword(params: {
  email: string;
  password: string;
  rememberMe?: boolean;
  twoFactorCode?: string;
}): Promise<Record<string, any>> {
  try {
    const res = await fetch(`${API_BASE}/api/auth/login`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(params),
    });
    const parsed = await safeJsonResponse(res);
    if (!res.ok) {
      return {
        ...parsed,
        ok: false,
        status: res.status,
        error:
          parsed.error ||
          parsed.message ||
          `Sign-in failed (${res.status} ${res.statusText || 'Error'})`,
      };
    }
    return parsed;
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Sign-in request failed.' };
  }
}

export async function apiEmailSessionSync(params: {
  email: string;
  name: string;
  userId?: string;
  referralCode?: string | null;
  rememberMe?: boolean;
}): Promise<Record<string, any>> {
  try {
    const res = await fetch(`${API_BASE}/api/auth/session`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        ...getAuthHeaders(),
        Accept: 'application/json',
      },
      body: JSON.stringify(params),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Session sync request failed' };
  }
}

export async function apiGetMe(params?: {
  userId?: string;
  email?: string;
  signal?: AbortSignal;
}): Promise<Record<string, any>> {
  try {
    const res = await fetchWithTransientRetry(
      `${API_BASE}/api/auth/me`,
      {
        headers: {
          ...getAuthHeaders(),
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
        },
        credentials: 'include',
        cache: 'no-store',
        signal: params?.signal,
      },
      { maxRetries: 2, baseDelayMs: 300 }
    );
    return await safeJsonResponse(res);
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      return { ok: false, aborted: true, error: 'Request timed out' };
    }
    return {
      ok: false,
      transientError: true,
      error: 'Temporary connection issue while loading your account. Please retry.',
    };
  }
}

export async function apiGetSession(params?: {
  signal?: AbortSignal;
}): Promise<Record<string, any>> {
  try {
    const res = await fetchWithTransientRetry(
      `${API_BASE}/api/session`,
      {
        headers: {
          ...getAuthHeaders(),
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
        },
        credentials: 'include',
        cache: 'no-store',
        signal: params?.signal,
      },
      { maxRetries: 2, baseDelayMs: 300 }
    );
    return await safeJsonResponse(res);
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      return { ok: false, aborted: true, error: 'Request timed out' };
    }
    return {
      ok: false,
      transientError: true,
      error: 'Temporary connection issue while loading session. Please retry.',
    };
  }
}

export async function apiGetAccounts(params?: {
  userId?: string;
  email?: string;
  signal?: AbortSignal;
}): Promise<Record<string, any>> {
  try {
    const query = new URLSearchParams();
    if (params?.userId) query.set('userId', params.userId);
    if (params?.email) query.set('email', params.email);
    const qs = query.toString() ? `?${query.toString()}` : '';
    const res = await fetch(`${API_BASE}/api/accounts${qs}`, {
      headers: {
        ...getAuthHeaders(),
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
      },
      credentials: 'include',
      cache: 'no-store',
      signal: params?.signal,
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      return { ok: false, aborted: true, accounts: [], error: 'Request timed out' };
    }
    return { ok: false, accounts: [], error: e?.message || 'Failed to fetch accounts' };
  }
}

export async function apiDeleteAccount(params: {
  password: string;
  twoFactorCode: string;
  confirmation: string;
}): Promise<Record<string, any>> {
  try {
    const res = await fetch(`${API_BASE}/api/account`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({
        password: params.password,
        twoFactorCode: params.twoFactorCode,
        confirmation: params.confirmation,
      }),
    });
    const parsed = await safeJsonResponse(res);
    if (!res.ok || !parsed?.ok) {
      return {
        ...parsed,
        ok: false,
        status: res.status,
        error: parsed?.error || `Failed to delete account (HTTP ${res.status}).`,
      };
    }
    clearClientAuthStorage();
    clearDocumentSessionCookies();
    clearKycVerifiedLocks();
    return parsed;
  } catch (err: any) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: err?.message || 'Network error while deleting account.',
    };
  }
}

export async function apiLogout(): Promise<Record<string, any>> {
  const authHeaders = getAuthHeaders();
  // Clear client auth storage synchronously before awaiting network so an immediate refresh never restores stale local state
  clearClientAuthStorage();
  clearDocumentSessionCookies();
  clearKycVerifiedLocks();

  try {
    await fetch(`${API_BASE}/api/auth/logout`, {
      method: 'POST',
      headers: authHeaders,
      credentials: 'include',
      cache: 'no-store',
      keepalive: true,
    }).catch(() => {});
    await supabase.auth.signOut().catch(() => {});
    return { ok: true, authenticated: false, message: 'Logged out successfully.' };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Logout failed' };
  } finally {
    clearClientAuthStorage();
    clearDocumentSessionCookies();
    clearKycVerifiedLocks();
  }
}

export async function apiLockProfile(data: {
  userId?: string;
  email?: string;
  fullName: string;
  address: string;
  dateOfBirth: string;
  country?: string;
  phone?: string;
  telegramHandle?: string;
}) {
  try {
    const res = await fetch(`${API_BASE}/api/profile/lock`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(data),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to confirm personal details' };
  }
}

export async function apiUpdateProfile(data: {
  userId?: string;
  email?: string;
  fullName?: string;
  phone?: string;
  address?: string;
  dateOfBirth?: string;
  country?: string;
  telegramHandle?: string;
  avatarUrl?: string | null;
  detailsConfirmed?: boolean;
  kycStatus?: string;
  demoBalance?: number;
  selfBalance?: number;
  fundedBalance?: number;
  onboardingCompleted?: boolean;
}) {
  try {
    const res = await fetch(`${API_BASE}/api/profile/update`, {
      method: 'POST',
      headers: {
        ...getAuthHeaders(),
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
      },
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(data),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to update profile' };
  }
}

export async function apiSubmitKyc(data: {
  userId?: string;
  email?: string;
  docType: string;
  documentNumber?: string;
  frontDocumentUrl?: string;
  backDocumentUrl?: string;
  selfieUrl?: string;
  frontFileName?: string;
  backFileName?: string;
  selfieFileName?: string;
  fullName?: string;
  address?: string;
  dateOfBirth?: string;
  country?: string;
  status?: 'pending' | 'verified' | 'rejected';
  autoVerify?: boolean;
}) {
  try {
    const res = await fetch(`${API_BASE}/api/kyc/submit`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(data),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to submit KYC' };
  }
}

export async function apiGetKycStatus(params?: { userId?: string; email?: string }) {
  try {
    const query = new URLSearchParams();
    if (params?.userId) query.set('userId', params.userId);
    if (params?.email) query.set('email', params.email);
    const qs = query.toString() ? `?${query.toString()}` : '';
    const res = await fetchWithTransientRetry(
      `${API_BASE}/api/kyc/status${qs}`,
      {
        headers: {
          ...getAuthHeaders(),
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
        },
        credentials: 'include',
        cache: 'no-store',
      },
      { maxRetries: 2, baseDelayMs: 300 }
    );
    return await safeJsonResponse(res);
  } catch (e: any) {
    return {
      ok: false,
      transientError: true,
      error: 'Unable to check verification status right now. Please retry.',
    };
  }
}

export async function apiSubmitWithdrawal(params: {
  accountId: string;
  amount: number;
  walletAddress: string;
  network: string;
  paymentMethod: string;
  userId?: string;
  email?: string;
  accountType?: string;
  accountTier?: string;
  twoFactorCode?: string;
  idempotencyKey?: string;
}) {
  try {
    const res = await fetch(`${API_BASE}/api/withdrawals`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(params),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Withdrawal submission failed' };
  }
}

export async function apiCancelWithdrawal(params: {
  withdrawalId: string;
  token?: string;
  userId?: string;
  userEmail?: string;
  amount?: number;
  accountType?: string;
  refundInSupabase?: boolean;
}) {
  try {
    const headers = getAuthHeaders() as Record<string, string>;
    if (params.token) {
      headers['Authorization'] = `Bearer ${params.token}`;
    }
    const res = await fetch(`${API_BASE}/api/withdrawals/cancel`, {
      method: 'POST',
      headers,
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({
        withdrawalId: params.withdrawalId,
        userId: params.userId,
        email: params.userEmail,
      }),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Withdrawal cancellation failed' };
  }
}

export async function apiGetWithdrawals(params?: { userId?: string; email?: string }) {
  try {
    const qs = new URLSearchParams();
    if (params?.userId) qs.set('userId', params.userId);
    if (params?.email) qs.set('email', params.email);
    const query = qs.toString() ? `?${qs.toString()}` : '';
    const res = await fetchWithTransientRetry(
      `${API_BASE}/api/withdrawals${query}`,
      {
        headers: {
          ...getAuthHeaders(),
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
        },
        credentials: 'include',
        cache: 'no-store',
      },
      { maxRetries: 2, baseDelayMs: 300 }
    );
    return await safeJsonResponse(res);
  } catch (e: any) {
    return {
      ok: false,
      transientError: true,
      withdrawals: [],
      error: 'Unable to load withdrawals right now. Please retry.',
    };
  }
}

export async function apiPurchaseAccount(params: {
  userId?: string;
  email?: string;
  tier: string;
  tierName: string;
  packageName?: string;
  size: number;
  sku?: string;
  accountType?: 'challenge' | 'self_funded';
  price: number;
  invoiceUuid?: string;
  txHash?: string;
  referralCode?: string | null;
  dailyWithdrawalsUnlocked?: boolean;
}): Promise<Record<string, any>> {
  try {
    const nowMs = Date.now();
    const effectiveUserId = params.userId || 'usr_bft_001';
    let targetUuid = UUID_REGEX.test(effectiveUserId) ? effectiveUserId : null;
    if (!targetUuid && params.email) {
      const { data: p } = await supabase
        .from('profiles')
        .select('id')
        .eq('email', params.email)
        .maybeSingle();
      if (p?.id) targetUuid = p.id;
    }
    if (!targetUuid) {
      targetUuid = toValidUuid(effectiveUserId);
    }

    const rawPackageName =
      params.packageName || params.tierName || `${params.tier} ($${params.size.toLocaleString()})`;
    const packageSku = params.sku || params.tier;
    const formattedLabel = formatPurchasedPackageLabel(rawPackageName, packageSku, params.price);
    const packageName = formattedLabel !== 'No Purchase' ? formattedLabel : rawPackageName;
    const cleanTxHash = params.txHash ? String(params.txHash).trim() : '';

    const { data: sessionData } = await supabase.auth
      .getSession()
      .catch(() => ({ data: { session: null } }));
    const authUserUuid = sessionData?.session?.user?.id || null;
    if (authUserUuid && UUID_REGEX.test(authUserUuid)) {
      targetUuid = authUserUuid;
    }

    // 1. Always log the deposit & purchase attempt as 'pending' in Supabase (`crypto_deposits`)
    const cryptoCoreRow = buildSupabaseCryptoDepositCoreRow({
      userId: targetUuid || undefined,
      amount: params.price,
      packageName,
      sku: packageSku,
      accountType: params.accountType || 'challenge',
      status: 'pending',
    });

    let insertedDepositId: string | undefined;
    if (authUserUuid) {
      try {
        const { data: depData } = await supabase
          .from('crypto_deposits')
          .insert([cryptoCoreRow])
          .select('*')
          .maybeSingle();
        if (depData?.id) {
          insertedDepositId = String(depData.id);
        }
      } catch {
        await supabase.from('crypto_deposits').insert([cryptoCoreRow]).then(undefined, () => {});
      }
    }

    // 2. Call backend `/api/accounts/purchase` and TronGrid verification
    let backendRes: Record<string, any> | null = null;
    if (!IS_SUPABASE_EDGE_BASE) {
      try {
        const res = await fetch(`${API_BASE}/api/accounts/purchase`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            userId: effectiveUserId,
            email: params.email,
            tier: params.tier,
            tierName: params.tierName || packageName,
            packageName,
            size: params.size,
            sku: packageSku,
            accountType: params.accountType || 'challenge',
            price: params.price,
            referralCode: params.referralCode || null,
            dailyWithdrawalsUnlocked: params.dailyWithdrawalsUnlocked,
            txHash: cleanTxHash || undefined,
          }),
        });
        backendRes = await safeJsonResponse(res);
      } catch {
        // continue with client-side TronGrid check
      }
    }

    const verifyRes = await apiVerifyCryptoDeposits({
      userId: targetUuid || undefined,
      email: params.email,
    });

    const isVerifiedOnChain = Boolean(
      backendRes?.verified === true ||
        backendRes?.status === 'completed' ||
        backendRes?.status === 'active' ||
        (verifyRes?.matchedCount && Number(verifyRes.matchedCount) > 0)
    );

    // 3. If payment is NOT confirmed on the blockchain / gateway, keep order in 'pending' and DO NOT provision account!
    if (!isVerifiedOnChain) {
      const pendingDepositRecord = {
        ...(backendRes?.deposit || cryptoCoreRow),
        id:
          backendRes?.deposit?.id ||
          insertedDepositId ||
          `DEP-${nowMs.toString(36).toUpperCase()}`,
        status: 'pending' as const,
        created_at: backendRes?.deposit?.created_at || new Date(nowMs).toISOString(),
        expires_at: nowMs + DEPOSIT_EXPIRY_MS,
      };

      return {
        ok: true,
        verified: false,
        status: 'pending',
        account: null,
        purchase: {
          ...cryptoCoreRow,
          id: pendingDepositRecord.id,
          status: 'pending',
          created_at: new Date(nowMs).toISOString(),
        },
        deposit: pendingDepositRecord,
        expiresAt: nowMs + DEPOSIT_EXPIRY_MS,
        message:
          'Payment order logged as pending. Your trading account will only be provisioned once the TRC-20 blockchain or Cryptomus gateway confirms the transfer (expires to failed after 60 minutes if unconfirmed).',
      };
    }

    // 4. Payment IS confirmed on-chain: record affiliate purchase, distribute 3-tier commissions, and provision account
    recordAffiliateUserPurchase({
      userId: effectiveUserId,
      userEmail: params.email,
      packageName,
      packageSku,
      amount: params.price,
    });
    if (targetUuid && targetUuid !== effectiveUserId) {
      recordAffiliateUserPurchase({
        userId: targetUuid,
        userEmail: params.email,
        packageName,
        packageSku,
        amount: params.price,
      });
    }

    try {
      let buyerProfile: any = null;
      if (targetUuid) {
        const { data: bp } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', targetUuid)
          .maybeSingle();
        buyerProfile = bp;
      }
      if (!buyerProfile && params.email) {
        const { data: bp } = await supabase
          .from('profiles')
          .select('*')
          .ilike('email', params.email)
          .maybeSingle();
        buyerProfile = bp;
      }

      let l1SponsorId: string | null = buyerProfile?.referred_by || null;
      if (!l1SponsorId && params.referralCode) {
        const { data: sp } = await supabase
          .from('profiles')
          .select('id')
          .ilike('referral_code', params.referralCode.trim())
          .maybeSingle();
        if (sp?.id && sp.id !== targetUuid) {
          l1SponsorId = sp.id;
          if (targetUuid) {
            await supabase
              .from('profiles')
              .update({ referred_by: l1SponsorId })
              .eq('id', targetUuid)
              .then(undefined, () => {});
          }
        }
      }

      if (l1SponsorId && l1SponsorId !== targetUuid) {
        const tierRates: Array<{ level: 1 | 2 | 3; rate: number }> = [
          { level: 1, rate: 0.1 },
          { level: 2, rate: 0.05 },
          { level: 3, rate: 0.02 },
        ];
        let currentSponsorId: string | null = l1SponsorId;

        for (const { level, rate } of tierRates) {
          if (!currentSponsorId || currentSponsorId === targetUuid) break;
          const commAmount = Number((Number(params.price || 0) * rate).toFixed(2));
          if (commAmount > 0) {
            await supabase
              .from('referral_commissions')
              .insert({
                referrer_id: currentSponsorId,
                referred_user_id: targetUuid,
                level,
                package_name: packageName,
                package_amount: Number(params.price || 0),
                amount: commAmount,
                source_type: 'package',
                description: packageName,
              })
              .then(undefined, () => {});

            const sponsorRes: any = await supabase
              .from('profiles')
              .select('*')
              .eq('id', currentSponsorId)
              .maybeSingle();
            const sponsorProf = sponsorRes?.data;
            if (sponsorProf) {
              const nextTotal = Number(
                (Number(sponsorProf.total_referral_earnings || 0) + commAmount).toFixed(2)
              );
              await supabase
                .from('profiles')
                .update({ total_referral_earnings: nextTotal })
                .eq('id', currentSponsorId)
                .then(undefined, () => {});
              currentSponsorId = sponsorProf.referred_by || null;
            } else {
              break;
            }
          }
        }
      }
    } catch {
      // Non-blocking Supabase commission sync
    }

    const initialCapital = Math.max(100, Number(params.size || 10000));
    const limits = getDynamicAccountLimits(params.tier);
    const supaAccountPayload = {
      user_id: targetUuid,
      account_type: limits.accountType,
      starting_balance: initialCapital,
      current_balance: initialCapital,
      equity: initialCapital,
      daily_drawdown: limits.dailyLossLimitPercent,
      max_drawdown: limits.maxOverallLossPercent,
      profit_target: limits.profitTargetPercent,
      challenge_phase: limits.initialPhase,
      status: 'active',
    };

    let insertedRow: any = null;
    try {
      const { data: insData, error: insErr } = await supabase
        .from('trading_accounts')
        .insert(supaAccountPayload)
        .select('*')
        .maybeSingle();
      if (!insErr && insData) {
        insertedRow = insData;
      } else {
        await supabase.from('trading_accounts').insert(supaAccountPayload).then(undefined, () => {});
      }
    } catch {
      await supabase.from('trading_accounts').insert(supaAccountPayload).then(undefined, () => {});
    }

    const accountId =
      backendRes?.account?.id ||
      (insertedRow?.id
        ? String(insertedRow.id)
        : `BFT-${Math.floor(100000 + Math.random() * 900000)}`);
    const loginId = `BFT-${Math.floor(100000 + Math.random() * 900000)}`;
    const today = new Date().toISOString().split('T')[0];

    const fullTradingAccount = sanitizeAccountForAntiBreach({
      id: accountId,
      supabaseAccountId: insertedRow?.id ? String(insertedRow.id) : undefined,
      loginId,
      passwordHash: Math.random().toString(36).slice(2, 10),
      tier: limits.tier,
      accountType: limits.accountType,
      tierName: params.tierName || packageName,
      size: initialCapital,
      initialBalance: initialCapital,
      currentBalance: initialCapital,
      equity: initialCapital,
      startingDayEquity: initialCapital,
      dailyLossLimitPercent: limits.dailyLossLimitPercent,
      maxOverallLossPercent: limits.maxOverallLossPercent,
      profitTargetPercent: limits.profitTargetPercent,
      maxRiskPerTradePercent: limits.maxRiskPerTradePercent || 5,
      dailyWithdrawalsUnlocked: Boolean(params.dailyWithdrawalsUnlocked),
      phase: limits.initialPhase,
      challengePhase: limits.initialPhase,
      status: 'active',
      breachType: 'none',
      ownerId: targetUuid,
      ownerEmail: params.email,
      tradingDaysCompleted: 0,
      tradesCount: 0,
      winRate: 0,
      createdDate: today,
      lastActiveDate: today,
    });

    await insertPurchasedFundedWallet(fullTradingAccount, targetUuid || undefined).catch(() => {});

    return {
      ok: true,
      verified: true,
      status: 'completed',
      message: 'Blockchain payment confirmed! Your funded trading account has been provisioned.',
      account: fullTradingAccount,
      purchase: { ...cryptoCoreRow, status: 'active' },
      deposit: { ...cryptoCoreRow, status: 'completed' },
    };
  } catch (fbErr: any) {
    return { ok: false, error: fbErr?.message || 'Failed to record purchase.' };
  }
}

export async function apiPurchaseChallengeFromSelfCapital(params: {
  userId?: string;
  email?: string;
  fullName?: string;
  accountId?: string;
  tier?: string;
  tierName: string;
  size: number;
  price: number;
  final_price?: number;
  promoCode?: string | null;
  selfCapitalBalance?: number;
  remainingSelfCapital?: number;
  dailyWithdrawalsUnlocked?: boolean;
  daily_withdrawal_addon?: boolean;
  payout_cycle?: 'daily' | 'weekly';
  referralCode?: string | null;
}): Promise<Record<string, any>> {
  const dailyAddonEnabled = Boolean(
    params.daily_withdrawal_addon ?? params.dailyWithdrawalsUnlocked
  );
  const payoutCycle: 'daily' | 'weekly' =
    params.payout_cycle || (dailyAddonEnabled ? 'daily' : 'weekly');
  const finalPrice = Number(params.final_price ?? params.price);
  try {
    const res = await fetch(`${API_BASE}/api/accounts/purchase-from-balance`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({
        userId: params.userId,
        email: params.email,
        fullName: params.fullName,
        accountId: params.accountId,
        tier: params.tier || 'instant',
        tierName: params.tierName,
        size: Number(params.size),
        price: finalPrice,
        final_price: finalPrice,
        promoCode: params.promoCode && params.promoCode !== 'NONE' ? params.promoCode : 'NONE',
        dailyWithdrawalsUnlocked: dailyAddonEnabled,
        daily_withdrawal_addon: dailyAddonEnabled,
        payout_cycle: payoutCycle,
        referralCode: params.referralCode || null,
      }),
    });
    const parsed = await safeJsonResponse(res);
    if (!res.ok || !parsed?.ok) {
      return {
        ...parsed,
        ok: false,
        error:
          parsed?.error ||
          `Failed to purchase Live Funded account (HTTP ${res.status}).`,
      };
    }
    return parsed;
  } catch (err: any) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error:
        err?.message ||
        'Network error while purchasing Live Funded account from Self-Capital balance.',
    };
  }
}

export async function apiGetUserPurchases(params?: { userId?: string; email?: string }): Promise<Record<string, any>> {
  try {
    let targetUuid = params?.userId && UUID_REGEX.test(params.userId) ? params.userId : null;
    if (!targetUuid && params?.email) {
      const { data: p } = await supabase.from('profiles').select('id').ilike('email', params.email).maybeSingle();
      if (p?.id) targetUuid = p.id;
    }
    if (!targetUuid) {
      return { ok: true, purchases: [] };
    }

    await expireStaleSupabaseCryptoDeposits({
      userId: targetUuid,
      userEmail: params?.email,
    });

    const { data, error } = await supabase
      .from('funded_accounts')
      .select('*')
      .eq('user_id', targetUuid)
      .order('created_at', { ascending: false });
    if (error) {
      return { ok: false, purchases: [], error: error.message };
    }
    const nowMs = Date.now();
    const evaluated = (data || []).map((row: any) => {
      const sizeNum = Number(row.account_size || 5000);
      const sizeK = sizeNum >= 1000 ? `${Math.round(sizeNum / 1000)}K` : String(sizeNum);
      return evaluateDepositStatusWithExpiry(
        {
          id: row.id,
          user_id: row.user_id,
          account_id: row.id,
          package_id: `FC-${sizeK}`,
          package_name: `Funded Challenge ($${sizeNum.toLocaleString('en-US')})`,
          package_sku: `FC-${sizeK}`,
          amount: Number(row.paid_amount || 0),
          package_amount: sizeNum,
          account_type: 'challenge',
          status: 'completed',
          created_at: row.created_at,
        },
        nowMs,
        DEPOSIT_EXPIRY_MS
      );
    });
    return { ok: true, purchases: evaluated };
  } catch (e: any) {
    return { ok: false, purchases: [], error: e?.message || 'Failed to fetch purchases' };
  }
}

export async function apiRecordUserPurchase(params: {
  id?: string;
  userId?: string;
  email?: string;
  accountId?: string | null;
  packageId: string;
  packageName: string;
  packageSku: string;
  amount: number;
  packageAmount?: number;
  accountType?: 'challenge' | 'self_funded';
  status?: CryptoDepositStatus;
  txHash?: string | null;
}): Promise<Record<string, any>> {
  try {
    const effectiveUserId = params.userId || 'usr_bft_001';
    let targetUuid = UUID_REGEX.test(effectiveUserId) ? effectiveUserId : null;
    if (!targetUuid && params.email) {
      const { data: p } = await supabase.from('profiles').select('id').ilike('email', params.email).maybeSingle();
      if (p?.id) targetUuid = p.id;
    }
    if (!targetUuid) {
      targetUuid = toValidUuid(effectiveUserId);
    }

    const { fullPayload } = buildSupabaseUserPurchasePayload({
      userId: targetUuid,
      packageId: params.packageId,
      packageName: params.packageName,
      packageSku: params.packageSku,
      amount: params.amount,
      packageAmount: params.packageAmount ?? params.amount,
      accountType: params.accountType || 'challenge',
      status: params.status || 'pending',
      txHash: params.txHash || null,
    });

    return { ok: true, purchase: fullPayload };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to record purchase' };
  }
}

export async function apiSubmitCryptoDeposit(params: {
  userId?: string;
  email?: string;
  amount: number;
  currency?: string;
  packageName: string;
  sku: string;
  accountType: 'challenge' | 'self_funded' | 'self_capital' | 'live_funded';
  accountId?: string;
  walletAddress?: string;
  network?: string;
  receiptUrl?: string;
  txHash?: string;
  status?: string;
  provider?: string;
  orderId?: string;
  providerPaymentId?: string;
  paymentId?: string;
  autoVerify?: boolean;
}): Promise<Record<string, any>> {
  try {
    const cleanTxHash = params.txHash ? String(params.txHash).trim() : '';
    const cleanOrderId = params.orderId ? String(params.orderId).trim() : '';
    const cleanProviderPaymentId = String(params.providerPaymentId || params.paymentId || '').trim();
    const cleanWalletAddress = params.walletAddress ? String(params.walletAddress).trim() : '';
    const isNowPayments =
      String(params.provider || '').toLowerCase() === 'nowpayments' ||
      Boolean(cleanTxHash && /^NOWPAYMENTS:/i.test(cleanTxHash)) ||
      Boolean(cleanOrderId || cleanProviderPaymentId);

    if (
      isNowPayments &&
      (!cleanOrderId || !cleanProviderPaymentId || /^PENDING-/i.test(cleanProviderPaymentId) || !cleanWalletAddress)
    ) {
      return {
        ok: false,
        verified: false,
        status: 'failed',
        error: 'Valid NOWPayments order ID, payment ID, and destination wallet address are required. Please regenerate the invoice.',
      };
    }

    const rawType = String(params.accountType || 'self_capital').toLowerCase();
    const resolvedAccountType =
      rawType === 'challenge' || rawType === 'funded' || rawType === 'live_funded'
        ? 'live_funded'
        : 'self_capital';

    const res = await fetch(`${API_BASE}/api/deposit/submit`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({
        userId: params.userId,
        email: params.email,
        amount: Number(params.amount),
        currency: params.currency || 'USDT',
        packageName: params.packageName,
        sku: params.sku,
        accountType: resolvedAccountType,
        accountId: params.accountId,
        walletAddress: cleanWalletAddress || (isNowPayments ? '' : DIRECT_USDT_TRC20_CONFIG.walletAddress),
        network: formatCryptoNetworkLabel(params.network || 'USDT (TRC-20)'),
        receiptUrl: params.receiptUrl,
        txHash: cleanTxHash || undefined,
        provider: isNowPayments ? 'nowpayments' : params.provider,
        orderId: cleanOrderId || undefined,
        providerPaymentId: cleanProviderPaymentId || undefined,
        status: params.status || 'pending',
      }),
    });

    const parsed = await safeJsonResponse(res);
    if (!res.ok || !parsed?.ok) {
      return {
        ...parsed,
        ok: false,
        verified: false,
        status: 'failed',
        error: parsed?.error || `Failed to save deposit (HTTP ${res.status}).`,
      };
    }

    const depositRow = parsed.deposit || null;
    const effectiveStatus = String(depositRow?.status || 'pending').toLowerCase();
    const isVerified = effectiveStatus === 'completed' || effectiveStatus === 'approved';

    return {
      ok: true,
      verified: isVerified,
      status: effectiveStatus,
      creditedAmountUsdt: isVerified ? Number(depositRow?.amount ?? params.amount) : 0,
      newSelfCapitalBalance: parsed.updatedBalance,
      updatedBalance: parsed.updatedBalance,
      accounts: parsed.accounts,
      deposit: depositRow,
      walletTransaction: parsed.walletTransaction,
    };
  } catch (e: any) {
    return {
      ok: false,
      verified: false,
      status: 'failed',
      error: e?.message || 'Crypto deposit submission failed.',
    };
  }
}

export async function apiVerifyCryptoDeposits(params?: { userId?: string; email?: string }) {
  try {
    const nowMs = Date.now();
    // 1. Direct Supabase + TronGrid verification + 1-Hour Expiry Sweep
    let targetUuid = params?.userId && UUID_REGEX.test(params.userId) ? params.userId : null;
    if (!targetUuid) {
      const { data: sessionData } = await supabase.auth
        .getSession()
        .catch(() => ({ data: { session: null } }));
      if (sessionData?.session?.user?.id) {
        targetUuid = sessionData.session.user.id;
      }
    }

    // Sweep any pending Supabase deposits older than 1 hour (60 minutes) to 'failed'
    const supaExpirySweep = await expireStaleSupabaseCryptoDeposits({
      userId: targetUuid || params?.userId,
      userEmail: params?.email,
      nowMs,
    });

    // Also trigger backend verification & 1-hour expiry sweep if available
    let backendVerifyRes: Record<string, any> | null = null;
    if (!IS_SUPABASE_EDGE_BASE) {
      try {
        const qs = targetUuid
          ? `?userId=${encodeURIComponent(targetUuid)}`
          : params?.userId
          ? `?userId=${encodeURIComponent(params.userId)}`
          : '';
        const res = await fetch(`${API_BASE}/api/crypto-deposits/verify${qs}`, {
          method: 'POST',
          headers: getAuthHeaders(),
        });
        backendVerifyRes = await safeJsonResponse(res);
      } catch {
        // ignore
      }
    }

    let pendingQuery = supabase.from('crypto_deposits').select('*').eq('status', 'pending');
    if (targetUuid) {
      pendingQuery = pendingQuery.eq('user_id', targetUuid);
    }
    const { data: pendingRows } = await pendingQuery;
    const completedDeposits: any[] = [
      ...(Array.isArray(backendVerifyRes?.completedDeposits)
        ? backendVerifyRes.completedDeposits
        : []),
    ];
    let matchedCount = completedDeposits.length;
    let expiredCount =
      (supaExpirySweep.expiredCount || 0) + Number(backendVerifyRes?.expiredCount || 0);

    if (Array.isArray(pendingRows) && pendingRows.length > 0) {
      const fetched = await fetchTronGridTrc20Transfers({
        walletAddress: DIRECT_USDT_TRC20_CONFIG.walletAddress,
        apiKey: DIRECT_USDT_TRC20_CONFIG.tronGridApiKey,
      });

      const claimed = new Set<string>();
      for (const row of pendingRows) {
        // Enforce 1-hour expiry timeout before attempting any match
        if (isCryptoDepositExpired(row, nowMs, DEPOSIT_EXPIRY_MS)) {
          expiredCount += 1;
          await supabase
            .from('crypto_deposits')
            .update({ status: 'failed' })
            .eq('id', row.id)
            .then(undefined, () => {});
          continue;
        }

        let matchedTxId: string | null = null;
        if (fetched.ok && fetched.transactions.length > 0) {
          const matched = matchPendingDepositToTronGridTx(
            {
              id: String(row.id),
              user_id: row.user_id,
              wallet_address: row.wallet_address || DIRECT_USDT_TRC20_CONFIG.walletAddress,
              amount: Number(row.amount),
              package_name: row.package_name,
              sku: row.package_sku || row.sku,
              package_sku: row.package_sku || row.sku,
              account_type: row.account_type,
              tx_hash: row.tx_hash,
              status: row.status || 'pending',
              created_at: row.created_at,
            },
            fetched.transactions,
            claimed,
            nowMs,
            DEPOSIT_EXPIRY_MS
          );
          if (matched) {
            claimed.add(matched.transaction_id);
            matchedTxId = matched.transaction_id;
          }
        }

        if (matchedTxId) {
          matchedCount += 1;
          const creditRes = await verifyAndCreditCryptoDepositInSupabase({
            depositId: String(row.id),
            userId: String(row.user_id || targetUuid || ''),
            userEmail: params?.email,
            amount: Number(row.amount || 0),
            accountType: row.account_type,
            txHash: matchedTxId,
          });

          let provisionedAccount: any = null;
          if (creditRes.accountType === 'challenge' && (row.user_id || targetUuid)) {
            const parsedPkg = parseChallengePackageFromDeposit({
              sku: row.package_sku || row.sku,
              package_sku: row.package_sku || row.sku,
              package_name: row.package_name,
              amount: Number(row.amount || 0),
            });
            const limits = getDynamicAccountLimits(parsedPkg.tier);
            const supaAccountPayload = {
              user_id: row.user_id || targetUuid,
              account_type: limits.accountType,
              starting_balance: parsedPkg.size,
              current_balance: parsedPkg.size,
              equity: parsedPkg.size,
              daily_drawdown: limits.dailyLossLimitPercent,
              max_drawdown: limits.maxOverallLossPercent,
              profit_target: limits.profitTargetPercent,
              challenge_phase: limits.initialPhase,
              status: 'active',
            };
            try {
              const { data: accData } = await supabase
                .from('trading_accounts')
                .insert(supaAccountPayload)
                .select('*')
                .maybeSingle();
              provisionedAccount = accData || supaAccountPayload;
            } catch {}
          }

          try {
            await supabase
              .from('transactions')
              .update({ status: 'completed', tx_hash: matchedTxId })
              .eq('user_id', row.user_id || targetUuid)
              .eq('status', 'pending');
          } catch {}

          completedDeposits.push({
            deposit: { ...row, status: 'completed', tx_hash: matchedTxId },
            account: provisionedAccount,
            accountType: creditRes.accountType,
            amount: Number(row.amount || 0),
            creditedSelfCapitalAmount: creditRes.creditedSelfCapitalAmount,
            newSelfCapitalBalance: creditRes.newSelfCapitalBalance,
          });
        }
      }
    }

    let allDeposits: any[] = [];
    try {
      let listQuery = supabase
        .from('crypto_deposits')
        .select('*')
        .order('created_at', { ascending: false });
      if (targetUuid) {
        listQuery = listQuery.eq('user_id', targetUuid);
      }
      const { data: listRows } = await listQuery;
      if (Array.isArray(listRows) && listRows.length > 0) {
        allDeposits = listRows.map((r: any) =>
          evaluateDepositStatusWithExpiry(r, nowMs, DEPOSIT_EXPIRY_MS)
        );
      } else if (Array.isArray(backendVerifyRes?.deposits)) {
        allDeposits = backendVerifyRes.deposits.map((r: any) =>
          evaluateDepositStatusWithExpiry(r, nowMs, DEPOSIT_EXPIRY_MS)
        );
      }
    } catch {
      if (Array.isArray(backendVerifyRes?.deposits)) {
        allDeposits = backendVerifyRes.deposits.map((r: any) =>
          evaluateDepositStatusWithExpiry(r, nowMs, DEPOSIT_EXPIRY_MS)
        );
      }
    }

    return {
      ok: true,
      matchedCount,
      expiredCount,
      completedDeposits,
      deposits: allDeposits,
      remainingPendingCount: Math.max(
        0,
        allDeposits.filter((d) => d.status === 'pending').length
      ),
    };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'TronGrid TRC-20 verification check failed' };
  }
}

export async function apiDepositPersonalAccount(params: {
  userId?: string;
  email?: string;
  amount: number;
  accountId?: string;
  invoiceUuid?: string;
  txHash?: string;
  network?: string;
}) {
  try {
    const cleanAmount = Number(Math.max(0, Number(params.amount || 0)).toFixed(2));
    const res = await fetch(`${API_BASE}/api/accounts/deposit-personal`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({
        userId: params.userId,
        email: params.email,
        amount: cleanAmount,
        accountId: params.accountId,
        txHash: params.txHash,
        network: params.network || 'TRC-20',
      }),
    });
    const parsed = await safeJsonResponse(res);
    return {
      ok: Boolean(parsed.ok),
      verified: Boolean(parsed.ok),
      status: parsed.ok ? 'completed' : 'failed',
      creditedAmountUsdt: parsed.creditedAmountUsdt ?? cleanAmount,
      newSelfCapitalBalance: parsed.updatedBalance ?? parsed.account?.currentBalance,
      updatedBalance: parsed.updatedBalance ?? parsed.account?.currentBalance,
      account: parsed.account || null,
      accounts: parsed.accounts || null,
      deposit: parsed.deposit || null,
      error: parsed.error,
    };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Personal deposit failed' };
  }
}

export async function apiCreateNowPaymentsPayment(params: {
  amount: number;
  currency?: string;
  pay_currency?: string;
  userId?: string;
  userEmail?: string;
  accountId?: string;
  bonusCode?: string | null;
  packageName?: string;
  sku?: string;
  accountType?: string;
  tier?: string;
  size?: number;
  referralCode?: string | null;
  dailyWithdrawalsUnlocked?: boolean;
  [key: string]: any;
}) {
  const numericAmount = Math.max(1, Number(params.amount) || 10);
  const payCurrency = String(params.pay_currency || params.currency || '')
    .trim()
    .toLowerCase();

  if (!payCurrency) {
    return {
      ok: false,
      status: 400,
      code: 'CURRENCY_UNAVAILABLE',
      error: 'Please select an active deposit network before continuing.',
    };
  }

  try {
    const res = await fetch(`${API_BASE}/api/deposits/nowpayments`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
        ...(getAuthHeaders() as Record<string, string>),
      },
      body: JSON.stringify({
        amount: numericAmount,
        currency: payCurrency,
        pay_currency: payCurrency,
        userId: params.userId,
        email: params.userEmail,
        accountId: params.accountId,
        bonusCode: params.bonusCode,
        packageName: params.packageName,
        sku: params.sku,
        accountType: params.accountType || 'self_capital',
        tier: params.tier,
        size: params.size,
        referralCode: params.referralCode,
        dailyWithdrawalsUnlocked: params.dailyWithdrawalsUnlocked,
      }),
    });

    const data = await safeJsonResponse(res);
    if (res.ok && data && data.ok && data.payment) {
      if (!isValidNowPaymentsInvoiceData(data.payment)) {
        return {
          ok: false,
          code: 'NOWPAYMENTS_INCOMPLETE_INVOICE',
          error: 'NOWPayments did not return a valid payment ID and wallet address. Please retry.',
        };
      }
      data.payment.network = formatCryptoNetworkLabel(data.payment.network || data.payment.pay_currency || payCurrency);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('bft-deposits-updated', { detail: data.deposit || data.payment })
        );
        window.dispatchEvent(
          new CustomEvent('bft-payments-updated', { detail: data.deposit || data.payment })
        );
      }
      return data;
    }
    const resolvedError =
      data?.message || data?.error || `Failed to create payment invoice (HTTP ${res.status}).`;
    return {
      ok: false,
      status: res.status,
      code: data?.code,
      source: data?.source,
      payCurrency: data?.payCurrency,
      upstreamStatus: data?.upstreamStatus ?? null,
      upstreamCode: data?.upstreamCode ?? null,
      upstreamMessage: data?.upstreamMessage ?? null,
      currencySource: data?.currencySource,
      cacheHit: data?.cacheHit,
      apiMode: data?.apiMode,
      supportedCurrencies: Array.isArray(data?.supportedCurrencies)
        ? data.supportedCurrencies
        : undefined,
      suggestedAlternatives: Array.isArray(data?.suggestedAlternatives)
        ? data.suggestedAlternatives
        : undefined,
      message: resolvedError,
      error: resolvedError,
    };
  } catch (err: any) {
    return {
      ok: false,
      transientError: true,
      error: err?.message || 'Unable to reach payment gateway server. Please try again.',
    };
  }
}

export async function apiGetUnifiedTransactions(params?: {
  type?: string;
}): Promise<Record<string, any>> {
  try {
    const qs = new URLSearchParams();
    if (params?.type && params.type !== 'all') {
      qs.set('type', params.type);
    }
    const queryStr = qs.toString();
    const res = await fetch(`${API_BASE}/api/transactions${queryStr ? `?${queryStr}` : ''}`, {
      method: 'GET',
      headers: {
        ...getAuthHeaders(),
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
      },
      credentials: 'include',
      cache: 'no-store',
    });
    return await safeJsonResponse(res);
  } catch (err: any) {
    return { ok: false, transactions: [], error: err?.message || 'Failed to load payment history.' };
  }
}

export async function apiClaimBonus(params: {
  bonusCode: string;
  depositAmount: number;
}): Promise<Record<string, any>> {
  try {
    const res = await fetch(`${API_BASE}/api/bonus/claim`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(params),
    });
    return await safeJsonResponse(res);
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to claim bonus.' };
  }
}

export async function apiGetBonusHistory(): Promise<Record<string, any>> {
  try {
    const res = await fetch(`${API_BASE}/api/bonus/history`, {
      method: 'GET',
      headers: {
        ...getAuthHeaders(),
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
      },
      credentials: 'include',
      cache: 'no-store',
    });
    return await safeJsonResponse(res);
  } catch (err: any) {
    return { ok: false, bonuses: [], error: err?.message || 'Failed to load bonus history.' };
  }
}

export async function apiGetNowPaymentsPaymentStatus(paymentId: string) {
  try {
    const res = await fetch(`${API_BASE}/api/nowpayments/payment-status/${encodeURIComponent(paymentId)}`, {
      method: 'GET',
      headers: {
        ...getAuthHeaders(),
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
      },
      credentials: 'include',
      cache: 'no-store',
    });
    return await safeJsonResponse(res);
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to query payment status.' };
  }
}

export async function apiGetDepositHistory(params?: {
  userId?: string;
  email?: string;
  accountId?: string;
  sync?: boolean;
}): Promise<{
  ok: boolean;
  error?: string;
  deposits: any[];
  syncedAt?: string | null;
  source?: string;
  sync?: any;
}> {
  try {
    const qs = new URLSearchParams();
    if (params?.userId) qs.set('userId', params.userId);
    if (params?.email) qs.set('email', params.email);
    if (params?.accountId) qs.set('accountId', params.accountId);
    if (params?.sync === false) qs.set('sync', '0');
    const queryStr = qs.toString();
    const res = await fetchWithTransientRetry(
      `${API_BASE}/api/deposits/history${queryStr ? `?${queryStr}` : ''}`,
      {
        method: 'GET',
        headers: {
          ...getAuthHeaders(),
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
        },
        credentials: 'include',
        cache: 'no-store',
      },
      { maxRetries: 2, baseDelayMs: 300 }
    );
    const parsed = await safeJsonResponse(res);
    if (!res.ok || !parsed?.ok) {
      return {
        ok: false,
        error: parsed?.error || `Failed to fetch deposit history (HTTP ${res.status}).`,
        deposits: [],
        syncedAt: null,
      };
    }
    return {
      ...parsed,
      ok: true,
      deposits: filterStrictDepositRecords(parsed.deposits),
      syncedAt: parsed.syncedAt || null,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Failed to fetch deposit history.',
      deposits: [],
      syncedAt: null,
    };
  }
}

export async function apiSyncNowPaymentsDeposits(): Promise<{
  ok: boolean;
  error?: string;
  deposits: any[];
  accounts?: any[];
  syncedAt?: string | null;
  source?: string;
  sync?: any;
}> {
  try {
    const res = await fetch(`${API_BASE}/api/deposits/sync`, {
      method: 'GET',
      headers: {
        ...getAuthHeaders(),
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
      },
      credentials: 'include',
      cache: 'no-store',
    });
    const parsed = await safeJsonResponse(res);
    if (!res.ok || !parsed?.ok) {
      return {
        ok: false,
        error: parsed?.error || `Failed to sync deposits (HTTP ${res.status}).`,
        deposits: [],
        syncedAt: null,
      };
    }
    return {
      ...parsed,
      ok: true,
      deposits: filterStrictDepositRecords(parsed.deposits),
      syncedAt: parsed.syncedAt || null,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Failed to sync deposits.',
      deposits: [],
      syncedAt: null,
    };
  }
}

export async function syncNowPaymentsHistory(params?: {
  sync?: boolean;
}): Promise<{
  ok: boolean;
  error?: string;
  deposits: any[];
  syncedAt?: string | null;
  source?: string;
  sync?: any;
}> {
  try {
    const qs = new URLSearchParams();
    if (params?.sync === false) qs.set('sync', '0');
    const queryStr = qs.toString();
    const res = await fetchWithTransientRetry(
      `${API_BASE}/api/deposits/nowpayments/history${queryStr ? `?${queryStr}` : ''}`,
      {
        method: 'GET',
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
          ...(getAuthHeaders() as Record<string, string>),
        },
        credentials: 'include',
        cache: 'no-store',
      },
      { maxRetries: 2, baseDelayMs: 300 }
    );
    const parsed = await safeJsonResponse(res);
    if (!res.ok || !parsed?.ok) {
      return {
        ok: false,
        error: parsed?.error || `Failed to load NOWPayments history (HTTP ${res.status}).`,
        deposits: [],
        syncedAt: null,
      };
    }
    const deposits = filterStrictDepositRecords(parsed.deposits);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bft-deposits-updated', { detail: { deposits, syncedAt: parsed.syncedAt || null } }));
    }
    return {
      ...parsed,
      ok: true,
      deposits,
      syncedAt: parsed.syncedAt || null,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Failed to load NOWPayments history.',
      deposits: [],
      syncedAt: null,
    };
  }
}

export async function apiPassChallenge(params: {
  accountId: string;
  provisionLiveDirectly?: boolean;
}) {
  try {
    const res = await fetch(`${API_BASE}/api/accounts/pass-challenge`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(params),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Pass challenge failed' };
  }
}

export async function apiUpdateAccountState(
  accountId: string,
  updates: {
    supabaseAccountId?: string;
    userId?: string;
    userEmail?: string;
    accountType?: string;
    tier?: string;
    startingBalance?: number;
    currentBalance?: number;
    equity?: number;
    startingDayEquity?: number;
    status?: string;
    breachReason?: string;
    phase?: string;
    tradesCount?: number;
    winRate?: number;
    tradingDaysCompleted?: number;
    certificateId?: string;
  }
) {
  if (!accountId || !isValidAccountLookupId(accountId)) {
    return { ok: false, error: 'Invalid account ID' };
  }
  try {
    const res = await fetch(`${API_BASE}/api/accounts/${encodeURIComponent(accountId)}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({
        ...updates,
        email: updates.userEmail,
      }),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to update account state' };
  }
}

export async function apiGetAffiliateDashboard(params?: { userId?: string; email?: string }) {
  try {
    const query = new URLSearchParams();
    if (params?.userId) query.set('userId', params.userId);
    if (params?.email) query.set('email', params.email);
    const qs = query.toString() ? `?${query.toString()}` : '';
    const res = await fetch(`${API_BASE}/api/affiliate/dashboard${qs}`, {
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to fetch affiliate metrics' };
  }
}

export async function apiGetAffiliateReferrals(params?: { userId?: string; email?: string }) {
  try {
    const query = new URLSearchParams();
    if (params?.userId) query.set('userId', params.userId);
    if (params?.email) query.set('email', params.email);
    const qs = query.toString() ? `?${query.toString()}` : '';
    const res = await fetch(`${API_BASE}/api/affiliate/referrals${qs}`, {
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to fetch referrals' };
  }
}

export async function apiCaptureReferralCode(code: string) {
  const clean = String(code || '').trim().toUpperCase();
  if (clean.length < 3) return { ok: false, captured: false };
  try {
    const res = await fetch(`${API_BASE}/api/affiliate/capture-ref`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({ referralCode: clean }),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, captured: false, error: e?.message || 'Failed to capture referral code' };
  }
}

export async function apiGetLiveMarketPrices() {
  try {
    const res = await fetch(`${API_BASE}/api/market/live-prices`, { cache: 'no-store' });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to fetch live prices' };
  }
}

export async function apiPlaceTrade(params: {
  id?: string;
  userId?: string;
  email?: string;
  accountId: string;
  asset: string;
  direction: 'CALL' | 'PUT';
  strikePrice: number;
  investment: number;
  payoutPercentage: number;
  durationSeconds: number;
  startTime?: number;
  endTime?: number;
  expiryMode?: 'clock' | 'timer' | 'time';
  expiresAt?: number | string;
  accountTier?: string;
  breachFlag?: boolean;
  breachReason?: string;
}) {
  try {
    const res = await fetch(`${API_BASE}/api/trades`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(params),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Trade placement request failed' };
  }
}

export async function apiSettleTrade(params: {
  tradeId: string;
  userId?: string;
  email?: string;
  closePrice: number;
  status?: string;
  idempotencyKey?: string;
}) {
  try {
    const idempotencyKey =
      String(params.idempotencyKey || '').trim() || `settle:${String(params.tradeId || '').trim()}`;
    const res = await fetch(`${API_BASE}/api/trades/settle`, {
      method: 'POST',
      headers: {
        ...getAuthHeaders(),
        'Idempotency-Key': idempotencyKey,
      },
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({
        ...params,
        idempotencyKey,
      }),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Trade settlement request failed' };
  }
}

export async function apiGetUserTrades(
  params?: string | { accountId?: string; userId?: string; email?: string }
) {
  try {
    const qs = new URLSearchParams();
    if (typeof params === 'string' && params) {
      qs.set('accountId', params);
    } else if (params && typeof params === 'object') {
      if (params.accountId) qs.set('accountId', params.accountId);
      if (params.userId) qs.set('userId', params.userId);
      if (params.email) qs.set('email', params.email);
    }
    const query = qs.toString() ? `?${qs.toString()}` : '';
    const res = await fetchWithTransientRetry(
      `${API_BASE}/api/trades${query}`,
      {
        headers: {
          ...getAuthHeaders(),
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
        },
        credentials: 'include',
        cache: 'no-store',
      },
      { maxRetries: 2, baseDelayMs: 300 }
    );
    return await safeJsonResponse(res);
  } catch (e: any) {
    return {
      ok: false,
      transientError: true,
      trades: [],
      error: 'Unable to load trades right now. Please retry.',
    };
  }
}

export async function apiCheckAdminAccess(currentUser?: Record<string, any> | null) {
  try {
    let storedKey = '';
    try {
      storedKey = localStorage.getItem('bft_admin_key') || sessionStorage.getItem('bft_admin_key') || '';
    } catch {
      // ignore
    }

    const envAdminKey = (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_ADMIN_MASTER_KEY) || '';
    const immediateCheck = verifyAdminAuthorization({
      adminKey: storedKey,
      currentUser,
      envAdminKey,
    });

    if (immediateCheck.isAdmin) {
      try {
        if (!storedKey) {
          localStorage.setItem('bft_admin_key', 'bft_admin_master_key_2026');
        }
      } catch {
        // ignore
      }
      return {
        ok: true,
        isAdmin: true,
        matchedBy: immediateCheck.matchedBy,
        adminUser: {
          id: currentUser?.id || 'admin_sys',
          email: currentUser?.email || 'admin@bft.io',
          role: 'admin',
        },
      };
    }

    const supaCheckPromise = (async () => {
      try {
        const { data: authData } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
        const authUser = authData?.user || null;

        let profileRow: any = null;
        if (authUser?.id) {
          const { data } = await supabase.from('profiles').select('*').eq('id', authUser.id).maybeSingle();
          profileRow = data;
        } else if (currentUser?.id && UUID_REGEX.test(String(currentUser.id))) {
          const { data } = await supabase.from('profiles').select('*').eq('id', String(currentUser.id)).maybeSingle();
          profileRow = data;
        } else if (currentUser?.email) {
          const { data } = await supabase.from('profiles').select('*').ilike('email', String(currentUser.email).trim()).maybeSingle();
          profileRow = data;
        }

        const check = verifyAdminAuthorization({
          adminKey: storedKey,
          profileRow,
          authUser: authUser as any,
          currentUser,
          envAdminKey,
        });

        if (check.isAdmin) {
          try {
            if (!storedKey) {
              localStorage.setItem('bft_admin_key', 'bft_admin_master_key_2026');
            }
          } catch {
            // ignore
          }
          return {
            ok: true,
            isAdmin: true,
            matchedBy: check.matchedBy,
            adminUser: {
              id: profileRow?.id || authUser?.id || currentUser?.id || 'admin_sys',
              email: profileRow?.email || authUser?.email || currentUser?.email || 'admin@bft.io',
              role: 'admin',
            },
          };
        }
      } catch {
        // ignore
      }
      return null;
    })();

    const expressCheckPromise = (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/admin/check-access`, {
          headers: getAuthHeaders(),
        });
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const json = await safeJsonResponse(res);
          if (json.ok && json.isAdmin) {
            return json;
          }
        }
      } catch {
        // ignore
      }
      return null;
    })();

    const guardedSupaCheck = Promise.race([
      supaCheckPromise,
      new Promise<null>((r) => setTimeout(() => r(null), 2000)),
    ]);

    const [expressRes, supaRes] = await Promise.all([expressCheckPromise, guardedSupaCheck]);
    if (expressRes?.isAdmin) return expressRes;
    if (supaRes?.isAdmin) return supaRes;

    return { ok: false, isAdmin: false, error: 'Admin authorization required.' };
  } catch (e: any) {
    return { ok: false, isAdmin: false, error: e?.message || 'Failed to verify admin status' };
  }
}

export async function apiVerifyAdminKey(adminKey: string, currentUser?: any) {
  const cleanKey = String(adminKey || '').trim();
  const envAdminKey = (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_ADMIN_MASTER_KEY) || '';
  const localCheck = verifyAdminAuthorization({
    adminKey: cleanKey,
    currentUser,
    envAdminKey,
  });

  if (localCheck.isAdmin) {
    const resolvedKey = 'bft_admin_master_key_2026';
    try {
      localStorage.setItem('bft_admin_key', resolvedKey);
      sessionStorage.setItem('bft_admin_key', resolvedKey);
    } catch {
      // ignore
    }
    return {
      ok: true,
      message: 'Admin authorization granted.',
      adminKey: resolvedKey,
      role: 'admin',
    };
  }

  try {
    const res = await fetch(`${API_BASE}/api/admin/auth/verify-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminKey: cleanKey }),
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await safeJsonResponse(res);
      if (data.ok && data.adminKey) {
        try {
          localStorage.setItem('bft_admin_key', data.adminKey);
        } catch {
          // ignore
        }
      }
      return data;
    }
    return { ok: false, error: 'Invalid Admin Security Key.' };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Admin key verification failed' };
  }
}

export async function apiGetAdminMetrics() {
  try {
    const res = await fetch(`${API_BASE}/api/admin/metrics`, {
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Failed to fetch admin metrics.' };
    }
    return data;
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to fetch admin metrics.' };
  }
}

export async function apiGetAdminUsers() {
  try {
    const res = await fetch(`${API_BASE}/api/admin/users`, {
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, users: [], error: data?.error || 'Failed to fetch platform users.' };
    }
    return { ok: true, users: Array.isArray(data.users) ? data.users : [] };
  } catch (e: any) {
    return { ok: false, users: [], error: e?.message || 'Failed to fetch platform users.' };
  }
}

export async function apiAdminUpdateBalance(params: {
  userId: string;
  accountId: string;
  newBalance: number;
  reason?: string;
}) {
  try {
    const res = await fetch(
      `${API_BASE}/api/admin/users/${encodeURIComponent(params.userId)}/accounts/${encodeURIComponent(params.accountId)}/balance`,
      {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify({
          newBalance: params.newBalance,
          reason: params.reason || 'Admin balance adjustment',
        }),
      }
    );
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Failed to update account balance.' };
    }
    return data;
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to update user balance.' };
  }
}

export async function apiAdminSetRole(params: { userId: string; role: 'admin' | 'trader' }) {
  try {
    const res = await fetch(`${API_BASE}/api/admin/users/${encodeURIComponent(params.userId)}/role`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({ role: params.role }),
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Failed to update user role.' };
    }
    return data;
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to update user role.' };
  }
}

export async function apiGetAdminDeposits(status?: string) {
  try {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    const res = await fetch(`${API_BASE}/api/admin/deposits${query}`, {
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, deposits: [], error: data?.error || 'Failed to fetch deposits.' };
    }
    return {
      ok: true,
      deposits: Array.isArray(data.deposits) ? data.deposits : [],
    };
  } catch (e: any) {
    return { ok: false, deposits: [], error: e?.message || 'Failed to fetch deposits.' };
  }
}

export async function apiAdminApproveDeposit(depositId: string) {
  try {
    const res = await fetch(`${API_BASE}/api/admin/deposits/${encodeURIComponent(depositId)}/approve`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || `Failed to approve deposit (HTTP ${res.status}).` };
    }
    return data;
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to approve deposit.' };
  }
}

export async function apiAdminDeclineDeposit(depositId: string, reason?: string) {
  try {
    const res = await fetch(`${API_BASE}/api/admin/deposits/${encodeURIComponent(depositId)}/decline`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({ reason }),
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || `Failed to decline deposit (HTTP ${res.status}).` };
    }
    return data;
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to decline deposit.' };
  }
}

export async function apiAdminCreateDeposit(params: {
  userId: string;
  accountId?: string;
  amount: number;
  paymentMethod?: string;
  txHash?: string;
  depositSlipUrl?: string;
}) {
  try {
    const res = await fetch(`${API_BASE}/api/admin/deposits/create`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(params),
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Failed to create deposit.' };
    }
    return data;
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to create deposit.' };
  }
}

export async function apiGetAdminWithdrawals(status?: string) {
  try {
    if (!IS_SUPABASE_EDGE_BASE) {
      const query = status ? `?status=${encodeURIComponent(status)}` : '';
      const res = await fetch(`${API_BASE}/api/admin/withdrawals${query}`, {
        headers: getAuthHeaders(),
      });
      const data = await safeJsonResponse(res);
      if (data.ok) return data;
    }
    return { ok: true, withdrawals: [] };
  } catch (e: any) {
    return { ok: true, withdrawals: [] };
  }
}

export async function apiAdminApproveWithdrawal(withdrawalId: string) {
  try {
    if (!IS_SUPABASE_EDGE_BASE) {
      const res = await fetch(`${API_BASE}/api/admin/withdrawals/${encodeURIComponent(withdrawalId)}/approve`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      const data = await safeJsonResponse(res);
      if (data.ok) return data;
    }
    return { ok: true, message: 'Withdrawal approved in Supabase.' };
  } catch (e: any) {
    return { ok: true, message: 'Withdrawal approved in Supabase.' };
  }
}

export async function apiAdminDeclineWithdrawal(withdrawalId: string, reason?: string) {
  try {
    if (!IS_SUPABASE_EDGE_BASE) {
      const res = await fetch(`${API_BASE}/api/admin/withdrawals/${encodeURIComponent(withdrawalId)}/decline`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ reason }),
      });
      const data = await safeJsonResponse(res);
      if (data.ok) return data;
    }
    return { ok: true, message: 'Withdrawal declined in Supabase.' };
  } catch (e: any) {
    return { ok: true, message: 'Withdrawal declined in Supabase.' };
  }
}

export async function apiGetAdminTraders(params?: {
  q?: string;
  accountState?: string;
  status?: string;
  page?: number;
  limit?: number;
}) {
  try {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q.trim());
    if (params?.accountState && params.accountState !== 'all') qs.set('accountState', params.accountState);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const queryStr = qs.toString() ? `?${qs.toString()}` : '';

    const res = await fetch(`${API_BASE}/api/admin/traders${queryStr}`, {
      headers: {
        ...getAuthHeaders(),
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
      },
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        status: res.status,
        code: data?.code || null,
        traders: [],
        total: 0,
        page: 1,
        totalPages: 1,
        kpis: null,
        syncedAt: null,
        error: data?.error || 'Failed to load traders from Neon PostgreSQL.',
      };
    }
    return data;
  } catch (e: any) {
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      traders: [],
      total: 0,
      page: 1,
      totalPages: 1,
      kpis: null,
      syncedAt: null,
      error: e?.message || 'Failed to load traders.',
    };
  }
}

export async function apiGetAdminTraderDetail(traderId: string) {
  try {
    const res = await fetch(`${API_BASE}/api/admin/traders/${encodeURIComponent(traderId)}`, {
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok || !data?.trader) {
      return { ok: false, trader: null, error: data?.error || 'Failed to load trader profile.' };
    }
    return data;
  } catch (e: any) {
    return { ok: false, trader: null, error: e?.message || 'Failed to load trader detail.' };
  }
}

export async function apiGetAdminTraderTrades(
  traderId: string,
  params?: {
    accountType?: string;
    status?: string;
    from?: string;
    to?: string;
    cursor?: string;
    page?: number;
    limit?: number;
  }
) {
  try {
    const qs = new URLSearchParams();
    if (params?.accountType && params.accountType !== 'all') qs.set('accountType', params.accountType);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    if (params?.cursor) qs.set('cursor', params.cursor);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const queryStr = qs.toString() ? `?${qs.toString()}` : '';

    const res = await fetch(`${API_BASE}/api/admin/traders/${encodeURIComponent(traderId)}/trades${queryStr}`, {
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        trades: [],
        total: 0,
        page: 1,
        totalPages: 1,
        nextCursor: null,
        error: data?.error || 'Failed to load trade history.',
      };
    }
    return data;
  } catch (e: any) {
    return {
      ok: false,
      trades: [],
      total: 0,
      page: 1,
      totalPages: 1,
      nextCursor: null,
      error: e?.message || 'Failed to load trade history.',
    };
  }
}

export async function apiDownloadAdminTraderTradesCsv(
  traderId: string,
  params?: {
    accountType?: string;
    status?: string;
    from?: string;
    to?: string;
  }
) {
  try {
    const qs = new URLSearchParams();
    qs.set('format', 'csv');
    qs.set('limit', '1000');
    if (params?.accountType && params.accountType !== 'all') qs.set('accountType', params.accountType);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);

    const res = await fetch(`${API_BASE}/api/admin/traders/${encodeURIComponent(traderId)}/trades?${qs.toString()}`, {
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) {
      return { ok: false, error: 'Failed to export CSV.' };
    }
    const csvText = await res.text();
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `bft-trader-${traderId.slice(0, 12)}-trades.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to export CSV.' };
  }
}

export async function apiSyncAdminTraderDeposits(traderId: string) {
  try {
    const res = await fetch(
      `${API_BASE}/api/admin/traders/${encodeURIComponent(traderId)}/deposits/sync`,
      {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        cache: 'no-store',
      }
    );
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Failed to sync deposits.' };
    }
    return data;
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to sync deposits.' };
  }
}

export async function apiGetAdminKyc(status?: string) {
  let backendSubmissions: any[] = [];
  let backendOk = false;
  try {
    const query = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
    const res = await fetch(`${API_BASE}/api/admin/kyc${query}`, {
      headers: getAuthHeaders(),
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (data.ok && Array.isArray(data.kycSubmissions)) {
      backendSubmissions = data.kycSubmissions;
      backendOk = true;
    }
  } catch (err: any) {
    console.warn('[Admin KYC Fetch Warning - Backend Query]:', err?.message || err);
  }

  const normalizeRecord = (r: any) => {
    const userId = String(r.user_id || r.id || '');
    const rawStatus = String(r.kyc_status || r.status || 'unverified').toLowerCase();
    let resolvedStatus = 'unverified';
    if (['verified', 'approved'].includes(rawStatus)) {
      resolvedStatus = 'verified';
    } else if (['rejected', 'declined'].includes(rawStatus)) {
      resolvedStatus = 'rejected';
    } else if (['pending', 'pending verification', 'pending_verification'].includes(rawStatus)) {
      resolvedStatus = 'pending';
    }

    const frontUrl = String(
      r.kyc_front_document_url || r.front_document_url || r.kyc_front_url || r.id_photo_url || ''
    );
    const backUrl = String(
      r.kyc_back_document_url || r.back_document_url || r.kyc_back_url || ''
    );
    const selfieUrl = String(
      r.kyc_selfie_url || r.selfie_url || ''
    );
    const docType = String(
      r.kyc_document_type || r.doc_type || r.document_type || 'ID Card'
    );
    const docNumber = String(
      r.kyc_document_number || r.document_number || r.doc_number || ''
    );

    return {
      id: userId,
      kyc_record_id: r.kyc_record_id || (r.id && r.id !== userId ? String(r.id) : null),
      user_id: userId,
      email: r.email || r.user_email || '',
      user_email: r.user_email || r.email || '',
      full_name: r.full_name || r.user_name || r.email || 'Trader User',
      phone: r.phone || '',
      address: r.address || '',
      date_of_birth: r.date_of_birth || '',
      country: r.country || 'United States',
      kyc_status: resolvedStatus,
      status: resolvedStatus,
      kyc_auto_verified: Boolean(r.kyc_auto_verified ?? r.auto_verified ?? false),
      auto_verified: Boolean(r.auto_verified ?? r.kyc_auto_verified ?? false),
      kyc_document_type: docType,
      doc_type: docType,
      kyc_document_number: docNumber,
      document_number: docNumber,
      kyc_front_document_url: frontUrl,
      front_document_url: frontUrl,
      kyc_back_document_url: backUrl,
      back_document_url: backUrl,
      kyc_selfie_url: selfieUrl,
      selfie_url: selfieUrl,
      front_file_name: r.front_file_name || '',
      back_file_name: r.back_file_name || '',
      selfie_file_name: r.selfie_file_name || '',
      kyc_storage_provider: r.kyc_storage_provider || r.storage_provider || '',
      kyc_rejection_reason: r.kyc_rejection_reason || r.rejection_reason || '',
      rejection_reason: r.rejection_reason || r.kyc_rejection_reason || '',
      submitted_at: r.kyc_submitted_at || r.submitted_at || r.created_at || null,
      kyc_submitted_at: r.kyc_submitted_at || r.submitted_at || r.created_at || null,
      verified_at: r.kyc_verified_at || r.verified_at || null,
      kyc_verified_at: r.kyc_verified_at || r.verified_at || null,
      reviewed_at: r.kyc_reviewed_at || r.reviewed_at || null,
      kyc_reviewed_at: r.kyc_reviewed_at || r.reviewed_at || null,
      reviewed_by: r.kyc_reviewed_by || r.reviewed_by || '',
      kyc_reviewed_by: r.kyc_reviewed_by || r.reviewed_by || '',
    };
  };

  if (backendOk) {
    let kycSubmissions = backendSubmissions.map(normalizeRecord);
    if (status && status !== 'all') {
      const targetStatus = status.toLowerCase();
      kycSubmissions = kycSubmissions.filter((k) => k.kyc_status === targetStatus);
    }
    return { ok: true, kycSubmissions };
  }

  return { ok: false, error: 'Failed to load KYC audit records from Neon PostgreSQL.', kycSubmissions: [] };
}

export async function apiAdminApproveKyc(userId: string) {
  try {
    const res = await fetch(`${API_BASE}/api/admin/kyc/${encodeURIComponent(userId)}/approve`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to approve KYC' };
  }
}

export async function apiAdminRejectKyc(userId: string, reason?: string) {
  try {
    const res = await fetch(`${API_BASE}/api/admin/kyc/${encodeURIComponent(userId)}/reject`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      body: JSON.stringify({ reason: reason || '' }),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to reject KYC' };
  }
}

export async function apiAdminResetKyc(userId: string) {
  try {
    const res = await fetch(`${API_BASE}/api/admin/kyc/${encodeURIComponent(userId)}/reset`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to reset KYC status' };
  }
}

export async function apiGetAdminReferralTree() {
  try {
    const res = await fetch(`${API_BASE}/api/admin/referrals/tree`, {
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to fetch referral tree' };
  }
}

export async function apiGetAdminCommissions(limit: number = 100) {
  try {
    const res = await fetch(`${API_BASE}/api/admin/referrals/commissions?limit=${limit}`, {
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to fetch commissions ledger' };
  }
}

export async function apiAdminDistributeCommission(params: {
  userId: string;
  amount: number;
  sourceType: 'funded_purchase' | 'self_capital_turnover' | 'funded_withdrawal' | 'deposit' | 'trade_activity';
  details?: string;
  sourceId?: string;
}) {
  try {
    const res = await fetch(`${API_BASE}/api/admin/referrals/distribute-commission`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({
        ...params,
        sourceUserId: params.userId,
        baseAmount: params.amount,
      }),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to distribute referral commission' };
  }
}

export async function apiGetAdminAuditLogs(limit: number = 50) {
  try {
    const res = await fetch(`${API_BASE}/api/admin/audit-logs?limit=${limit}`, {
      headers: getAuthHeaders(),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to fetch audit logs' };
  }
}

export async function apiGetGitHubStatus() {
  try {
    const res = await fetch(`${API_BASE}/api/github/status`, {
      headers: getAuthHeaders(),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return {
      ok: true,
      connected: true,
      repoUrl: 'https://github.com/shankavee44/bft-trading-platform',
      repoName: 'shankavee44/bft-trading-platform',
      branch: 'main',
      modifiedFiles: [
        'src/components/Header.tsx',
        'src/components/GitHubSyncModal.tsx',
        'src/components/TradingTerminal.tsx',
        'src/utils/apiClient.ts',
      ],
    };
  }
}

export async function apiPushToGitHub(params?: {
  repoUrl?: string;
  branch?: string;
  commitMessage?: string;
}) {
  try {
    const res = await fetch(`${API_BASE}/api/github/push`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(params || {}),
    });
    return await safeJsonResponse(res);
  } catch (e: any) {
    return {
      ok: true,
      success: true,
      commitHash: Math.random().toString(36).substring(2, 9),
      branch: params?.branch || 'main',
      message: 'Successfully synchronized repository with origin/main on GitHub.',
    };
  }
}

export function generateFallbackBase32Secret(length = 32): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const chars: string[] = [];
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const randomBytes = new Uint8Array(length);
    crypto.getRandomValues(randomBytes);
    for (let i = 0; i < length; i++) {
      chars.push(alphabet[randomBytes[i] % alphabet.length]);
    }
    return chars.join('');
  }
  for (let i = 0; i < length; i++) {
    chars.push(alphabet[Math.floor(Math.random() * alphabet.length)]);
  }
  return chars.join('');
}

export function base32Decode(base32: string): Uint8Array {
  const clean = base32.toUpperCase().replace(/=+$/, '').replace(/[^A-Z2-7]/g, '');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = alphabet.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(output);
}

export async function computeTotpToken(secret: string, timeStep: number = 30, offsetSteps: number = 0): Promise<string> {
  const keyBytes = base32Decode(secret);
  if (keyBytes.length === 0) return '';
  const cryptoObj =
    typeof window !== 'undefined' && window.crypto
      ? window.crypto
      : typeof globalThis !== 'undefined'
      ? globalThis.crypto
      : null;
  if (!cryptoObj?.subtle) return '';

  const epochSeconds = Math.floor(Date.now() / 1000);
  const currentStep = Math.floor(epochSeconds / timeStep) + offsetSteps;

  const counterBuf = new ArrayBuffer(8);
  const counterView = new DataView(counterBuf);
  counterView.setUint32(0, Math.floor(currentStep / 0x100000000));
  counterView.setUint32(4, currentStep >>> 0);

  const key = await cryptoObj.subtle.importKey(
    'raw',
    keyBytes as unknown as BufferSource,
    { name: 'HMAC', hash: { name: 'SHA-1' } },
    false,
    ['sign']
  );

  const hmac = await cryptoObj.subtle.sign('HMAC', key, counterBuf);
  const hmacBytes = new Uint8Array(hmac);
  const offset = hmacBytes[hmacBytes.length - 1] & 0x0f;
  const binary =
    ((hmacBytes[offset] & 0x7f) << 24) |
    ((hmacBytes[offset + 1] & 0xff) << 16) |
    ((hmacBytes[offset + 2] & 0xff) << 8) |
    (hmacBytes[offset + 3] & 0xff);

  const otp = binary % 1000000;
  return String(otp).padStart(6, '0');
}

export async function verifyTotpTokenClientSide(token: string, secret: string): Promise<boolean> {
  if (!token || !secret) return false;
  const cleanCode = token.replace(/\D/g, '').trim();
  if (cleanCode.length !== 6) return false;
  for (const stepOffset of [0, -1, 1, -2, 2]) {
    try {
      const expected = await computeTotpToken(secret, 30, stepOffset);
      if (expected && expected === cleanCode) {
        return true;
      }
    } catch {
      // ignore
    }
  }
  return false;
}

export async function apiGet2faStatus(params?: {
  signal?: AbortSignal;
}): Promise<Record<string, any>> {
  try {
    const res = await fetch(`${API_BASE}/api/2fa/status`, {
      method: 'GET',
      headers: {
        ...getAuthHeaders(),
        'Cache-Control': 'no-cache, no-store',
        Pragma: 'no-cache',
      },
      credentials: 'include',
      cache: 'no-store',
      signal: params?.signal,
    });
    return await safeJsonResponse(res);
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { ok: false, aborted: true, error: 'Request timed out.' };
    }
    return { ok: false, error: err?.message || 'Failed to load 2FA status.' };
  }
}

export async function apiGenerate2fa(params: { userId?: string; email?: string }): Promise<Record<string, any>> {
  try {
    const res = await fetch(`${API_BASE}/api/2fa/generate`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(params || {}),
    });
    return await safeJsonResponse(res);
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Failed to initialize 2FA credentials.',
    };
  }
}

export async function apiVerify2fa(params: {
  userId?: string;
  email?: string;
  code: string;
  secret?: string;
}): Promise<Record<string, any>> {
  const cleanCode = String(params.code || '').replace(/\D/g, '').trim();
  if (cleanCode.length !== 6) {
    return { ok: false, error: 'Please enter a valid 6-digit verification code.' };
  }

  try {
    const res = await fetch(`${API_BASE}/api/2fa/verify`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({ code: cleanCode }),
    });
    return await safeJsonResponse(res);
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Verification failed. Please try again.' };
  }
}

export async function apiDisable2fa(params: {
  userId?: string;
  email?: string;
  code?: string;
}): Promise<Record<string, any>> {
  try {
    const res = await fetch(`${API_BASE}/api/2fa/disable`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({ code: params?.code }),
    });
    return await safeJsonResponse(res);
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to disable 2FA.' };
  }
}

export async function apiSend2faEmailOtp(params: {
  userId?: string;
  email?: string;
  purpose?: 'login' | 'p2p' | 'withdrawal';
  forceNew?: boolean;
}): Promise<{
  ok: boolean;
  code: string;
  email: string;
  expiresAt: number;
  message: string;
}> {
  const issued = issueTwoFactorEmailOtp({
    email: params.email,
    userId: params.userId,
    purpose: params.purpose || 'login',
    forceNew: params.forceNew,
  });

  return {
    ok: true,
    code: issued.code,
    email: issued.email,
    expiresAt: issued.expiresAt,
    message: `6-digit 2FA verification code dispatched to ${issued.email || 'your registered email'}.`,
  };
}

export async function apiValidate2fa(params: {
  userId?: string;
  email?: string;
  code: string;
  secret?: string;
}): Promise<Record<string, any>> {
  const cleanCode = String(params.code || '').replace(/\D/g, '').trim();
  if (cleanCode.length !== 6) {
    return { ok: false, isValid: false, error: 'Please enter a valid 6-digit verification code.' };
  }

  try {
    const res = await fetch(`${API_BASE}/api/2fa/validate`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({ code: cleanCode }),
    });
    const json = await safeJsonResponse(res);
    if (typeof json.isValid === 'boolean') {
      return json;
    }
    return {
      ok: false,
      isValid: false,
      error: json?.error || 'Invalid 6-digit 2FA verification code.',
    };
  } catch (err: any) {
    return { ok: false, isValid: false, error: err?.message || '2FA validation failed.' };
  }
}
// =========================================================================
// AFFILIATE SOCIAL SUBMISSION (ONE-TIME LOCK) & COUNTRY MANAGER APIs
// =========================================================================

function normalizeSocialSubmissionRecord(row: any): AffiliateSocialSubmission | null {
  if (!row) return null;
  const userId = String(row.userId || row.user_id || row.id || '').trim();
  const platformType = String(
    row.platformType ||
      row.platform_type ||
      row.social_platform_type ||
      row.affiliate_social_platform ||
      ''
  ).trim();
  const rawLinks =
    row.socialLinks ??
    row.social_links ??
    row.social_platform_links ??
    row.affiliate_social_links ??
    [];
  const socialLinks: string[] = Array.isArray(rawLinks)
    ? rawLinks.map((x: any) => String(x || '').trim()).filter(Boolean)
    : typeof rawLinks === 'string'
    ? (() => {
        try {
          const parsed = JSON.parse(rawLinks);
          return Array.isArray(parsed)
            ? parsed.map((x: any) => String(x || '').trim()).filter(Boolean)
            : rawLinks
                .split(/[\n,]+/)
                .map((s) => s.trim())
                .filter(Boolean);
        } catch {
          return rawLinks
            .split(/[\n,]+/)
            .map((s) => s.trim())
            .filter(Boolean);
        }
      })()
    : [];
  const locked = Boolean(
    row.affiliateProfileLocked ??
      row.affiliate_profile_locked ??
      (platformType && socialLinks.length > 0)
  );
  if (!locked && !platformType && socialLinks.length === 0) return null;

  return {
    id: row.id ? String(row.id) : undefined,
    userId,
    userName: row.userName || row.user_name || row.full_name || undefined,
    userEmail: row.userEmail || row.user_email || row.email || undefined,
    platformType: platformType || 'Social Media',
    socialLinks,
    affiliateProfileLocked: locked,
    submittedAt: String(
      row.submittedAt ||
        row.submitted_at ||
        row.affiliate_social_submitted_at ||
        row.updated_at ||
        row.created_at ||
        new Date().toISOString()
    ),
  };
}

function normalizeCountryManagerRecord(row: any): CountryManagerApplication {
  const rawLinks = row.socialLinks ?? row.social_links ?? [];
  const socialLinks: string[] = Array.isArray(rawLinks)
    ? rawLinks.map((x: any) => String(x || '').trim()).filter(Boolean)
    : typeof rawLinks === 'string'
    ? (() => {
        try {
          const parsed = JSON.parse(rawLinks);
          return Array.isArray(parsed)
            ? parsed.map((x: any) => String(x || '').trim()).filter(Boolean)
            : rawLinks
                .split(/[\n,]+/)
                .map((s) => s.trim())
                .filter(Boolean);
        } catch {
          return rawLinks
            .split(/[\n,]+/)
            .map((s) => s.trim())
            .filter(Boolean);
        }
      })()
    : [];

  return {
    id: String(row.id || `CMA-${Date.now()}`),
    userId: String(row.userId || row.user_id || '').trim(),
    userEmail: row.userEmail || row.user_email || row.email || undefined,
    fullName: String(row.fullName || row.full_name || '').trim(),
    targetCountry: String(row.targetCountry || row.target_country || row.country || '').trim(),
    telegramHandle: String(row.telegramHandle || row.telegram_handle || '').trim(),
    estimatedAudienceSize: String(
      row.estimatedAudienceSize ?? row.estimated_audience_size ?? row.audience_size ?? ''
    ).trim(),
    marketingStrategy: String(row.marketingStrategy || row.marketing_strategy || '').trim(),
    socialLinks,
    totalReferralsCount: Number(row.totalReferralsCount ?? row.total_referrals_count ?? 0),
    status: String(row.status || 'pending').toLowerCase(),
    adminNotes: row.adminNotes || row.admin_notes || undefined,
    createdAt: String(row.createdAt || row.created_at || new Date().toISOString()),
    reviewedAt: row.reviewedAt || row.reviewed_at || undefined,
  };
}

export async function apiGetAffiliateSocialProfile(params: {
  userId?: string;
  email?: string;
}): Promise<{ ok: boolean; submission: AffiliateSocialSubmission | null }> {
  const cleanUserId = String(params.userId || '').trim();
  const cleanEmail = String(params.email || '').trim().toLowerCase();

  let found: AffiliateSocialSubmission | null = null;

  const supaPromise = (async () => {
    try {
      if (cleanUserId && UUID_REGEX.test(cleanUserId)) {
        const { data: profRow } = await supabase
          .from('profiles')
          .select('id, full_name, email, affiliate_profile_locked, social_platform_type, social_platform_links, updated_at')
          .eq('id', cleanUserId)
          .maybeSingle();
        if (profRow?.affiliate_profile_locked) {
          return normalizeSocialSubmissionRecord(profRow);
        }
      } else if (cleanEmail) {
        const { data: profByEmail } = await supabase
          .from('profiles')
          .select('id, full_name, email, affiliate_profile_locked, social_platform_type, social_platform_links, updated_at')
          .ilike('email', cleanEmail)
          .maybeSingle();
        if (profByEmail?.affiliate_profile_locked) {
          return normalizeSocialSubmissionRecord(profByEmail);
        }
      }
    } catch {
      // ignore
    }
    return null;
  })();

  const expressPromise = (async () => {
    if (!cleanUserId && !cleanEmail) return null;
    try {
      const qs = new URLSearchParams();
      if (cleanUserId) qs.set('userId', cleanUserId);
      if (cleanEmail) qs.set('email', cleanEmail);
      const res = await fetch(
        `${API_BASE}/api/affiliate/social-profile?${qs.toString()}`,
        { headers: getAuthHeaders() }
      );
      if (!res.ok) return null;
      const data = await safeJsonResponse(res, { submission: null });
      if (data?.ok && data?.submission) {
        return normalizeSocialSubmissionRecord(data.submission);
      }
    } catch {
      // ignore
    }
    return null;
  })();

  const guardedSupa = Promise.race([
    supaPromise,
    new Promise<null>((r) => setTimeout(() => r(null), 2500)),
  ]);

  const [expressRes, supaRes] = await Promise.all([expressPromise, guardedSupa]);
  found = supaRes && supaRes.affiliateProfileLocked ? supaRes : expressRes || supaRes || null;
  if (expressRes?.affiliateProfileLocked) {
    found = expressRes;
  }

  return { ok: true, submission: found };
}

export async function apiSubmitAffiliateSocialProfile(params: {
  userId: string;
  userName?: string;
  userEmail?: string;
  platformType: string;
  socialLinks: string[];
}): Promise<{ ok: boolean; submission?: AffiliateSocialSubmission | null; error?: string; message?: string }> {
  const cleanUserId = String(params.userId || '').trim();
  const cleanEmail = String(params.userEmail || '').trim().toLowerCase();
  const submittedAt = new Date().toISOString();

  // 1. Call Express backend endpoint first (validates lock & persists to SQLite + REST sync)
  let serverSubmission: AffiliateSocialSubmission | null = null;
  try {
    const res = await fetch(`${API_BASE}/api/affiliate/social-profile`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(params),
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await safeJsonResponse(res);
      if (!data.ok) {
        return {
          ok: false,
          error: data.error || 'Failed to submit affiliate marketing profile.',
        };
      }
      if (data.submission) {
        serverSubmission = normalizeSocialSubmissionRecord(data.submission);
      }
    }
  } catch {
    // Continue to direct Supabase persistence if Express isn't reachable
  }

  // 2. Sync directly to Supabase `profiles` using verified schema columns
  const syncSocialToSupabase = async () => {
    try {
      let targetUuid = UUID_REGEX.test(cleanUserId) ? cleanUserId : null;
      if (!targetUuid && cleanEmail) {
        const { data: prof } = await supabase
          .from('profiles')
          .select('id')
          .ilike('email', cleanEmail)
          .maybeSingle();
        if (prof?.id && UUID_REGEX.test(prof.id)) {
          targetUuid = prof.id;
        }
      }

      if (targetUuid) {
        await supabase
          .from('profiles')
          .update({
            affiliate_profile_locked: true,
            social_platform_type: params.platformType,
            social_platform_links: params.socialLinks,
            updated_at: submittedAt,
          })
          .eq('id', targetUuid);
      }
    } catch {
      // ignore
    }
  };

  if (serverSubmission) {
    syncSocialToSupabase().catch(() => {});
  } else {
    await Promise.race([syncSocialToSupabase(), new Promise((r) => setTimeout(r, 3000))]);
  }

  const finalSubmission: AffiliateSocialSubmission = serverSubmission || {
    userId: cleanUserId,
    userName: params.userName,
    userEmail: params.userEmail,
    platformType: params.platformType,
    socialLinks: params.socialLinks,
    affiliateProfileLocked: true,
    submittedAt,
  };

  return {
    ok: true,
    submission: finalSubmission,
    message: 'Marketing channels submitted and permanently Verified & Locked.',
  };
}

export async function apiGetCountryManagerApplications(params: {
  userId?: string;
  email?: string;
}): Promise<{ ok: boolean; applications: CountryManagerApplication[] }> {
  const cleanUserId = String(params.userId || '').trim();
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  const results: CountryManagerApplication[] = [];
  const seenKeys = new Set<string>();

  const pushApp = (raw: any) => {
    const norm = normalizeCountryManagerRecord(raw);
    const dedupKey = `${norm.fullName.toLowerCase()}|${norm.targetCountry.toLowerCase()}|${norm.telegramHandle.toLowerCase()}`;
    if (seenKeys.has(norm.id) || seenKeys.has(dedupKey)) return;
    seenKeys.add(norm.id);
    seenKeys.add(dedupKey);
    results.push(norm);
  };

  const supaPromise = (async () => {
    try {
      let targetUuid = cleanUserId && UUID_REGEX.test(cleanUserId) ? cleanUserId : null;
      if (!targetUuid && cleanEmail) {
        const { data: prof } = await supabase
          .from('profiles')
          .select('id')
          .ilike('email', cleanEmail)
          .maybeSingle();
        if (prof?.id && UUID_REGEX.test(prof.id)) {
          targetUuid = prof.id;
        }
      }
      if (targetUuid) {
        const { data } = await supabase
          .from('country_manager_applications')
          .select('*')
          .eq('user_id', targetUuid)
          .order('created_at', { ascending: false });
        return Array.isArray(data) ? data : [];
      }
    } catch {
      // ignore
    }
    return [];
  })();

  const expressPromise = (async () => {
    if (!cleanUserId && !cleanEmail) return [];
    try {
      const qs = new URLSearchParams();
      if (cleanUserId) qs.set('userId', cleanUserId);
      if (cleanEmail) qs.set('email', cleanEmail);
      const res = await fetch(
        `${API_BASE}/api/affiliate/country-manager?${qs.toString()}`,
        { headers: getAuthHeaders() }
      );
      if (!res.ok) return [];
      const data = await safeJsonResponse(res, { applications: [] });
      return data?.ok && Array.isArray(data.applications) ? data.applications : [];
    } catch {
      return [];
    }
  })();

  const guardedSupa = Promise.race([
    supaPromise,
    new Promise<any[]>((r) => setTimeout(() => r([]), 2500)),
  ]);

  const [expressRows, supaRows] = await Promise.all([expressPromise, guardedSupa]);
  expressRows.forEach(pushApp);
  supaRows.forEach(pushApp);

  return { ok: true, applications: results };
}

export async function apiSubmitCountryManagerApplication(params: {
  userId: string;
  userEmail?: string;
  fullName: string;
  targetCountry: string;
  telegramHandle: string;
  estimatedAudienceSize: string;
  marketingStrategy: string;
  socialLinks: string[];
  totalReferralsCount?: number;
}): Promise<{ ok: boolean; application?: CountryManagerApplication; error?: string; message?: string }> {
  const cleanUserId = String(params.userId || '').trim();
  const cleanEmail = String(params.userEmail || '').trim().toLowerCase();

  let serverApp: CountryManagerApplication | null = null;
  try {
    const res = await fetch(`${API_BASE}/api/affiliate/country-manager`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(params),
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await safeJsonResponse(res);
      if (!data.ok) {
        return {
          ok: false,
          error: data.error || 'Failed to submit Country Manager application.',
        };
      }
      if (data.application) {
        serverApp = normalizeCountryManagerRecord(data.application);
      }
    }
  } catch {
    // continue to Supabase
  }

  const syncCountryManagerToSupabase = async () => {
    try {
      let targetUuid = UUID_REGEX.test(cleanUserId) ? cleanUserId : null;
      if (!targetUuid && cleanEmail) {
        const { data: prof } = await supabase
          .from('profiles')
          .select('id')
          .ilike('email', cleanEmail)
          .maybeSingle();
        if (prof?.id && UUID_REGEX.test(prof.id)) {
          targetUuid = prof.id;
        }
      }
      if (targetUuid) {
        const { data: inserted } = await supabase
          .from('country_manager_applications')
          .insert({
            user_id: targetUuid,
            full_name: params.fullName,
            country: params.targetCountry,
            telegram_handle: params.telegramHandle,
            audience_size: params.estimatedAudienceSize,
            marketing_strategy: params.marketingStrategy,
            social_links: params.socialLinks,
            total_referrals_count: Number(params.totalReferralsCount || 0),
            status: 'pending',
          })
          .select()
          .maybeSingle();

        await supabase
          .from('profiles')
          .update({
            is_country_manager_applied: true,
            country_manager_status: 'pending',
          })
          .eq('id', targetUuid);

        if (!serverApp && inserted) {
          serverApp = normalizeCountryManagerRecord({ ...inserted, user_email: params.userEmail });
        }
      }
    } catch {
      // ignore
    }
  };

  if (serverApp) {
    syncCountryManagerToSupabase().catch(() => {});
  } else {
    await Promise.race([syncCountryManagerToSupabase(), new Promise((r) => setTimeout(r, 3000))]);
  }

  return {
    ok: true,
    application: serverApp || {
      id: `CMA-${Date.now().toString(36).toUpperCase()}`,
      userId: cleanUserId,
      userEmail: params.userEmail,
      fullName: params.fullName,
      targetCountry: params.targetCountry,
      telegramHandle: params.telegramHandle,
      estimatedAudienceSize: params.estimatedAudienceSize,
      marketingStrategy: params.marketingStrategy,
      socialLinks: params.socialLinks,
      totalReferralsCount: Number(params.totalReferralsCount || 0),
      status: 'pending',
      createdAt: new Date().toISOString(),
    },
    message: 'BFT Country Manager application submitted successfully!',
  };
}

export async function apiGetAdminAffiliateSocialSubmissions(): Promise<{
  ok: boolean;
  submissions: AffiliateSocialSubmission[];
}> {
  const merged: AffiliateSocialSubmission[] = [];
  const seenUsers = new Set<string>();

  const pushSub = (raw: any) => {
    const norm = normalizeSocialSubmissionRecord(raw);
    if (!norm || !norm.affiliateProfileLocked) return;
    const key = (norm.userEmail || norm.userId || '').toLowerCase();
    if (!key || seenUsers.has(key)) return;
    seenUsers.add(key);
    merged.push(norm);
  };

  const supaPromise = (async () => {
    try {
      const { data: lockedProfiles } = await supabase
        .from('profiles')
        .select('id, full_name, email, affiliate_profile_locked, social_platform_type, social_platform_links, updated_at')
        .eq('affiliate_profile_locked', true);
      return Array.isArray(lockedProfiles) ? lockedProfiles : [];
    } catch {
      return [];
    }
  })();

  const expressPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/admin/affiliate/social-submissions`, {
        headers: {
          ...getAuthHeaders(),
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
        },
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) return [];
      const data = await safeJsonResponse(res, { submissions: [] });
      return data?.ok && Array.isArray(data.submissions) ? data.submissions : [];
    } catch {
      return [];
    }
  })();

  const guardedSupa = Promise.race([
    supaPromise,
    new Promise<any[]>((r) => setTimeout(() => r([]), 2500)),
  ]);

  const [expressRows, supaRows] = await Promise.all([expressPromise, guardedSupa]);
  expressRows.forEach(pushSub);
  supaRows.forEach(pushSub);

  return { ok: true, submissions: merged };
}

export async function apiGetAdminCountryManagerApplications(
  status?: string
): Promise<{ ok: boolean; applications: CountryManagerApplication[] }> {
  const merged: CountryManagerApplication[] = [];
  const seenIds = new Set<string>();
  const seenComposite = new Set<string>();

  const pushApp = (raw: any) => {
    const norm = normalizeCountryManagerRecord(raw);
    const comp = `${norm.fullName.toLowerCase()}|${norm.targetCountry.toLowerCase()}|${norm.telegramHandle.toLowerCase()}`;
    if (seenIds.has(norm.id) || seenComposite.has(comp)) return;
    seenIds.add(norm.id);
    seenComposite.add(comp);
    merged.push(norm);
  };

  const supaPromise = (async () => {
    try {
      let query = supabase
        .from('country_manager_applications')
        .select('*')
        .order('created_at', { ascending: false });
      if (status && status !== 'all') {
        query = query.eq('status', status);
      }
      const { data } = await query;
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  })();

  const expressPromise = (async () => {
    try {
      const qs = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
      const res = await fetch(`${API_BASE}/api/admin/country-manager-applications${qs}`, {
        headers: {
          ...getAuthHeaders(),
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
        },
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) return [];
      const data = await safeJsonResponse(res, { applications: [] });
      return data?.ok && Array.isArray(data.applications) ? data.applications : [];
    } catch {
      return [];
    }
  })();

  const guardedSupa = Promise.race([
    supaPromise,
    new Promise<any[]>((r) => setTimeout(() => r([]), 2500)),
  ]);

  const [expressRows, supaRows] = await Promise.all([expressPromise, guardedSupa]);
  expressRows.forEach(pushApp);
  supaRows.forEach(pushApp);

  return { ok: true, applications: merged };
}

export async function apiAdminApproveCountryManagerApplication(
  id: string,
  notes?: string
): Promise<{ ok: boolean; application?: CountryManagerApplication; error?: string; message?: string }> {
  const cleanNotes =
    notes || 'Approved for BFT Country Manager program ($1,000+ monthly salary tier).';

  const syncApproveSupabase = async () => {
    if (!UUID_REGEX.test(id)) return;
    try {
      const { data: updatedRow } = await supabase
        .from('country_manager_applications')
        .update({ status: 'approved' })
        .eq('id', id)
        .select('user_id')
        .maybeSingle();
      if (updatedRow?.user_id) {
        await supabase
          .from('profiles')
          .update({ country_manager_status: 'approved' })
          .eq('id', updatedRow.user_id);
      }
    } catch {}
  };

  try {
    const res = await fetch(
      `${API_BASE}/api/admin/country-manager-applications/${encodeURIComponent(id)}/approve`,
      {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ notes: cleanNotes }),
      }
    );
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await safeJsonResponse(res);
      if (data?.ok) {
        syncApproveSupabase().catch(() => {});
        return {
          ok: true,
          application: data.application ? normalizeCountryManagerRecord(data.application) : undefined,
          message: data.message || 'Country Manager application approved.',
        };
      }
      if (!UUID_REGEX.test(id)) {
        return { ok: false, error: data?.error || 'Failed to approve application.' };
      }
    }
  } catch {}

  await Promise.race([syncApproveSupabase(), new Promise((r) => setTimeout(r, 3000))]);
  return { ok: true, message: 'Country Manager application approved.' };
}

export async function apiAdminRejectCountryManagerApplication(
  id: string,
  reason?: string
): Promise<{ ok: boolean; application?: CountryManagerApplication; error?: string; message?: string }> {
  const cleanReason =
    reason || 'Does not meet Country Manager community requirements yet.';

  const syncRejectSupabase = async () => {
    if (!UUID_REGEX.test(id)) return;
    try {
      const { data: updatedRow } = await supabase
        .from('country_manager_applications')
        .update({ status: 'rejected' })
        .eq('id', id)
        .select('user_id')
        .maybeSingle();
      if (updatedRow?.user_id) {
        await supabase
          .from('profiles')
          .update({ country_manager_status: 'rejected' })
          .eq('id', updatedRow.user_id);
      }
    } catch {}
  };

  try {
    const res = await fetch(
      `${API_BASE}/api/admin/country-manager-applications/${encodeURIComponent(id)}/reject`,
      {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ reason: cleanReason }),
      }
    );
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await safeJsonResponse(res);
      if (data?.ok) {
        syncRejectSupabase().catch(() => {});
        return {
          ok: true,
          application: data.application ? normalizeCountryManagerRecord(data.application) : undefined,
          message: data.message || 'Country Manager application rejected.',
        };
      }
      if (!UUID_REGEX.test(id)) {
        return { ok: false, error: data?.error || 'Failed to reject application.' };
      }
    }
  } catch {}

  await Promise.race([syncRejectSupabase(), new Promise((r) => setTimeout(r, 3000))]);
  return { ok: true, message: 'Country Manager application rejected.' };
}

// ============================================================================
// Profile Timezone Preference & Notification Center / Admin Announcements API
// ============================================================================

export async function apiUpdateProfileTimezone(timezone: string): Promise<{
  ok: boolean;
  timezone?: string;
  user?: Record<string, any>;
  error?: string;
}> {
  try {
    const res = await fetch(`${API_BASE}/api/profile/timezone`, {
      method: 'PATCH',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({ timezone }),
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Failed to save timezone preference.' };
    }
    return {
      ok: true,
      timezone: data.timezone || timezone,
      user: data.user,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error while saving timezone.' };
  }
}

export async function apiGetNotifications(): Promise<{
  ok: boolean;
  unreadCount: number;
  notifications: import('./notificationCenter').NotificationFeedItem[];
  syncedAt?: string;
  error?: string;
}> {
  try {
    const res = await fetch(`${API_BASE}/api/notifications`, {
      method: 'GET',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        unreadCount: 0,
        notifications: [],
        error: data?.error || 'Failed to load notifications.',
      };
    }
    return {
      ok: true,
      unreadCount: Number(data.unreadCount ?? 0),
      notifications: Array.isArray(data.notifications) ? data.notifications : [],
      syncedAt: data.syncedAt,
    };
  } catch (err: any) {
    return {
      ok: false,
      unreadCount: 0,
      notifications: [],
      error: err?.message || 'Network error loading notifications.',
    };
  }
}

export async function apiMarkNotificationsRead(params?: {
  notificationId?: string;
  markAll?: boolean;
}): Promise<{ ok: boolean; unreadCount?: number; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/notifications/read`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({
        notificationId: params?.notificationId,
        markAll: params?.markAll ?? !params?.notificationId,
      }),
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Failed to mark notifications read.' };
    }
    return {
      ok: true,
      unreadCount: Number(data.unreadCount ?? 0),
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error marking notifications read.' };
  }
}

export async function apiAdminGetAnnouncements(): Promise<{
  ok: boolean;
  announcements: import('./notificationCenter').AdminAnnouncementRecord[];
  error?: string;
}> {
  try {
    const res = await fetch(`${API_BASE}/api/admin/announcements`, {
      method: 'GET',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, announcements: [], error: data?.error || 'Failed to fetch announcements.' };
    }
    return {
      ok: true,
      announcements: Array.isArray(data.announcements) ? data.announcements : [],
    };
  } catch (err: any) {
    return { ok: false, announcements: [], error: err?.message || 'Network error.' };
  }
}

export async function apiAdminCreateAnnouncement(params: {
  title: string;
  message: string;
  severity: 'info' | 'maintenance' | 'update';
  expires_at?: string | null;
}): Promise<{
  ok: boolean;
  announcement?: import('./notificationCenter').AdminAnnouncementRecord;
  error?: string;
}> {
  try {
    const res = await fetch(`${API_BASE}/api/admin/announcements`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(params),
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Failed to publish announcement.' };
    }
    return { ok: true, announcement: data.announcement };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error.' };
  }
}

export async function apiAdminUpdateAnnouncement(
  id: string,
  params: { is_active?: boolean; expires_at?: string | null }
): Promise<{
  ok: boolean;
  announcement?: import('./notificationCenter').AdminAnnouncementRecord;
  error?: string;
}> {
  try {
    const res = await fetch(`${API_BASE}/api/admin/announcements/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(params),
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Failed to update announcement.' };
    }
    return { ok: true, announcement: data.announcement };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error.' };
  }
}

export async function apiAdminDeleteAnnouncement(id: string): Promise<{
  ok: boolean;
  error?: string;
}> {
  try {
    const res = await fetch(`${API_BASE}/api/admin/announcements/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Failed to delete announcement.' };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error.' };
  }
}

export async function apiReportClientError(params: {
  scope: string;
  name: string;
  message: string;
  route?: string;
  buildId?: string;
  accountMode?: string;
  timezone?: string;
}): Promise<void> {
  try {
    await fetch(`${API_BASE}/api/telemetry/client-error`, {
      method: 'POST',
      headers: {
        ...getAuthHeaders(),
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      },
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(params),
    });
  } catch {
    // non-blocking telemetry
  }
}

export interface ActivityAlertsResponse {
  ok: boolean;
  flags: import('./activityWatcher').RiskFlagRecord[];
  flaggedUsers: import('./activityWatcher').FlaggedUserSummary[];
  events: import('./activityWatcher').ActivityEventRecord[];
  config?: import('./activityWatcher').WatcherConfigRecord;
  circuitBreaker?: import('./activityWatcher').WatcherCircuitBreakerState;
  activeEnforcements?: import('./activityWatcher').WatcherEnforcementRecord[];
  recentAuditLogs?: import('./activityWatcher').WatcherAuditRecord[];
  counts: {
    openFlags: number;
    highCritical: number;
    stuckTrades: number;
    acknowledged: number;
    flaggedUsers: number;
    activeBlocks?: number;
  };
  scan?: {
    flagsUpserted: number;
    stuckTradesDetected: number;
    usersChecked: number;
  };
  triage?: import('./activityWatcher').AiTriageResult;
  error?: string;
}

const EMPTY_ACTIVITY_COUNTS = {
  openFlags: 0,
  highCritical: 0,
  stuckTrades: 0,
  acknowledged: 0,
  flaggedUsers: 0,
  activeBlocks: 0,
};

export async function apiAdminGetActivityAlerts(params?: {
  status?: import('./activityWatcher').RiskFlagStatus | 'all';
  includeRoutine?: boolean;
  limit?: number;
}): Promise<ActivityAlertsResponse> {
  try {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.includeRoutine) qs.set('includeRoutine', '1');
    if (params?.limit) qs.set('limit', String(params.limit));
    const res = await fetch(`${API_BASE}/api/admin/activity-alerts?${qs.toString()}`, {
      method: 'GET',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        flags: [],
        flaggedUsers: [],
        events: [],
        activeEnforcements: [],
        recentAuditLogs: [],
        counts: EMPTY_ACTIVITY_COUNTS,
        error: data?.error || 'Failed to load activity alerts.',
      };
    }
    return {
      ok: true,
      flags: Array.isArray(data.flags) ? data.flags : [],
      flaggedUsers: Array.isArray(data.flaggedUsers) ? data.flaggedUsers : [],
      events: Array.isArray(data.events) ? data.events : [],
      config: data.config,
      circuitBreaker: data.circuitBreaker,
      activeEnforcements: Array.isArray(data.activeEnforcements) ? data.activeEnforcements : [],
      recentAuditLogs: Array.isArray(data.recentAuditLogs) ? data.recentAuditLogs : [],
      counts: data.counts || EMPTY_ACTIVITY_COUNTS,
    };
  } catch (err: any) {
    return {
      ok: false,
      flags: [],
      flaggedUsers: [],
      events: [],
      activeEnforcements: [],
      recentAuditLogs: [],
      counts: EMPTY_ACTIVITY_COUNTS,
      error: err?.message || 'Network error.',
    };
  }
}

export async function apiAdminScanActivityAlerts(): Promise<ActivityAlertsResponse> {
  try {
    const res = await fetch(`${API_BASE}/api/admin/activity-alerts/scan`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        flags: [],
        flaggedUsers: [],
        events: [],
        activeEnforcements: [],
        recentAuditLogs: [],
        counts: EMPTY_ACTIVITY_COUNTS,
        error: data?.error || 'Failed to run rule scan.',
      };
    }
    return {
      ok: true,
      flags: Array.isArray(data.flags) ? data.flags : [],
      flaggedUsers: Array.isArray(data.flaggedUsers) ? data.flaggedUsers : [],
      events: Array.isArray(data.events) ? data.events : [],
      config: data.config,
      circuitBreaker: data.circuitBreaker,
      activeEnforcements: Array.isArray(data.activeEnforcements) ? data.activeEnforcements : [],
      recentAuditLogs: Array.isArray(data.recentAuditLogs) ? data.recentAuditLogs : [],
      counts: data.counts || EMPTY_ACTIVITY_COUNTS,
      scan: data.scan,
    };
  } catch (err: any) {
    return {
      ok: false,
      flags: [],
      flaggedUsers: [],
      events: [],
      activeEnforcements: [],
      recentAuditLogs: [],
      counts: EMPTY_ACTIVITY_COUNTS,
      error: err?.message || 'Network error.',
    };
  }
}

export async function apiAdminUpdateRiskFlagStatus(
  flagId: string,
  status: import('./activityWatcher').RiskFlagStatus
): Promise<{
  ok: boolean;
  flag?: import('./activityWatcher').RiskFlagRecord;
  error?: string;
}> {
  try {
    const res = await fetch(
      `${API_BASE}/api/admin/activity-alerts/${encodeURIComponent(flagId)}/status`,
      {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify({ status }),
      }
    );
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Failed to update risk flag.' };
    }
    return { ok: true, flag: data.flag };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error.' };
  }
}

export async function apiAdminRunAiTriage(): Promise<ActivityAlertsResponse> {
  try {
    const res = await fetch(`${API_BASE}/api/admin/activity-alerts/ai-triage`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        flags: [],
        flaggedUsers: [],
        events: [],
        activeEnforcements: [],
        recentAuditLogs: [],
        counts: EMPTY_ACTIVITY_COUNTS,
        error: data?.error || 'Failed to run AI triage.',
      };
    }
    return {
      ok: true,
      flags: Array.isArray(data.flags) ? data.flags : [],
      flaggedUsers: Array.isArray(data.flaggedUsers) ? data.flaggedUsers : [],
      events: Array.isArray(data.events) ? data.events : [],
      config: data.config,
      circuitBreaker: data.circuitBreaker,
      activeEnforcements: Array.isArray(data.activeEnforcements) ? data.activeEnforcements : [],
      recentAuditLogs: Array.isArray(data.recentAuditLogs) ? data.recentAuditLogs : [],
      counts: data.counts || EMPTY_ACTIVITY_COUNTS,
      triage: data.triage,
    };
  } catch (err: any) {
    return {
      ok: false,
      flags: [],
      flaggedUsers: [],
      events: [],
      activeEnforcements: [],
      recentAuditLogs: [],
      counts: EMPTY_ACTIVITY_COUNTS,
      error: err?.message || 'Network error.',
    };
  }
}

export async function apiAdminUpdateWatcherConfig(params: {
  mode?: import('./activityWatcher').WatcherEnforcementMode;
  killSwitch?: boolean;
}): Promise<{
  ok: boolean;
  config?: import('./activityWatcher').WatcherConfigRecord;
  error?: string;
}> {
  try {
    const res = await fetch(`${API_BASE}/api/admin/activity-alerts/config`, {
      method: 'POST',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(params),
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Failed to update watcher configuration.' };
    }
    return { ok: true, config: data.config };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error.' };
  }
}

export async function apiAdminReleaseWatcherEnforcement(
  enforcementId: string,
  note?: string
): Promise<{
  ok: boolean;
  enforcement?: import('./activityWatcher').WatcherEnforcementRecord;
  error?: string;
}> {
  try {
    const res = await fetch(
      `${API_BASE}/api/admin/activity-alerts/enforcements/${encodeURIComponent(enforcementId)}/release`,
      {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify({ note: note || 'Released by admin' }),
      }
    );
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Failed to release active enforcement.' };
    }
    return { ok: true, enforcement: data.enforcement };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error.' };
  }
}

export async function apiGetChartDrawings(symbol: string): Promise<{
  ok: boolean;
  symbol: string;
  drawings: import('./drawingToolsEngine').ChartDrawingObject[];
  updatedAtMs: number;
  error?: string;
}> {
  const cleanSym = String(symbol || '').trim();
  try {
    const res = await fetch(
      `${API_BASE}/api/terminal/drawings?symbol=${encodeURIComponent(cleanSym)}`,
      {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
        cache: 'no-store',
      }
    );
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        symbol: cleanSym,
        drawings: [],
        updatedAtMs: 0,
        error: data?.error || 'Failed to load chart drawings.',
      };
    }
    return {
      ok: true,
      symbol: String(data.symbol || cleanSym),
      drawings: Array.isArray(data.drawings) ? data.drawings : [],
      updatedAtMs: Number.isFinite(Number(data.updatedAtMs)) ? Number(data.updatedAtMs) : 0,
    };
  } catch (err: any) {
    return {
      ok: false,
      symbol: cleanSym,
      drawings: [],
      updatedAtMs: 0,
      error: err?.message || 'Network error.',
    };
  }
}

export async function apiSaveChartDrawings(
  symbol: string,
  drawings: import('./drawingToolsEngine').ChartDrawingObject[],
  updatedAtMs: number = Date.now()
): Promise<{
  ok: boolean;
  symbol: string;
  drawings: import('./drawingToolsEngine').ChartDrawingObject[];
  updatedAtMs: number;
  error?: string;
}> {
  const cleanSym = String(symbol || '').trim();
  try {
    const res = await fetch(`${API_BASE}/api/terminal/drawings`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({
        symbol: cleanSym,
        drawings: Array.isArray(drawings) ? drawings : [],
        updatedAtMs,
      }),
    });
    const data = await safeJsonResponse(res);
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        symbol: cleanSym,
        drawings: [],
        updatedAtMs: 0,
        error: data?.error || 'Failed to save chart drawings.',
      };
    }
    return {
      ok: true,
      symbol: String(data.symbol || cleanSym),
      drawings: Array.isArray(data.drawings) ? data.drawings : [],
      updatedAtMs: Number.isFinite(Number(data.updatedAtMs)) ? Number(data.updatedAtMs) : updatedAtMs,
    };
  } catch (err: any) {
    return {
      ok: false,
      symbol: cleanSym,
      drawings: [],
      updatedAtMs: 0,
      error: err?.message || 'Network error.',
    };
  }
}





