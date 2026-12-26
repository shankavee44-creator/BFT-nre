import type { TradingAccount, UserProfile, WithdrawalRequest, BinaryTrade, AssetInfo, Candle } from '../types/index.ts';
import { OTC_ASSETS_CATALOG } from './otcAssetsCatalog.ts';
import {
  clearClientAuthStorage,
  clearDocumentSessionCookies,
  createLoggedOutProfile,
} from './authSessionCleanup.ts';
import { clearKycVerifiedLocks, normalizeKycStatus } from './kycVerification.ts';
import {
  filterEligibleActiveAccounts,
  purgeBreachedAccountsFromCacheList,
} from './accountBreachFilter.ts';

export const DEFAULT_ASSETS: AssetInfo[] = OTC_ASSETS_CATALOG;

/**
 * Computes a realistic live fluctuating payout percentage around the asset's base payout (79% - 97%).
 */
export function getLivePayoutPercentage(asset: AssetInfo, tickSeed: number = Math.floor(Date.now() / 3000)): number {
  let hash = 0;
  for (let i = 0; i < asset.symbol.length; i++) {
    hash = (hash * 31 + asset.symbol.charCodeAt(i)) | 0;
  }
  const wave = Math.sin(tickSeed * 0.7 + hash);
  const delta = Math.round(wave * 2); // -2% to +2% live institutional liquidity fluctuation
  return Math.max(79, Math.min(97, asset.payout + delta));
}

export function getFlagForCountry(countryName: string): string {
  const found = SUPPORTED_COUNTRIES.find((c) => c.name.toLowerCase() === countryName.toLowerCase());
  return found ? found.flag : '🌐';
}

export const BUILTIN_AVATARS: string[] = [
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ff8800"/><stop offset="100%" stop-color="#ffaa00"/></linearGradient></defs><rect width="120" height="120" rx="28" fill="#141414"/><circle cx="60" cy="44" r="22" fill="url(#g1)"/><path d="M24 104c4-22 22-34 36-34s32 12 36 34" fill="url(#g1)"/></svg>`
  )}`,
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#10b981"/><stop offset="100%" stop-color="#059669"/></linearGradient></defs><rect width="120" height="120" rx="28" fill="#121816"/><circle cx="60" cy="44" r="22" fill="url(#g2)"/><path d="M24 104c4-22 22-34 36-34s32 12 36 34" fill="url(#g2)"/></svg>`
  )}`,
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g3" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#06b6d4"/><stop offset="100%" stop-color="#3b82f6"/></linearGradient></defs><rect width="120" height="120" rx="28" fill="#101720"/><circle cx="60" cy="44" r="22" fill="url(#g3)"/><path d="M24 104c4-22 22-34 36-34s32 12 36 34" fill="url(#g3)"/></svg>`
  )}`,
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g4" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#a855f7"/><stop offset="100%" stop-color="#ec4899"/></linearGradient></defs><rect width="120" height="120" rx="28" fill="#18121e"/><circle cx="60" cy="44" r="22" fill="url(#g4)"/><path d="M24 104c4-22 22-34 36-34s32 12 36 34" fill="url(#g4)"/></svg>`
  )}`,
];

export const SUPPORTED_COUNTRIES: Array<{ name: string; code: string; flag: string }> = [
  { name: 'United States', code: 'US', flag: '🇺🇸' },
  { name: 'Sri Lanka', code: 'LK', flag: '🇱🇰' },
  { name: 'United Kingdom', code: 'GB', flag: '🇬🇧' },
  { name: 'United Arab Emirates', code: 'AE', flag: '🇦🇪' },
  { name: 'India', code: 'IN', flag: '🇮🇳' },
  { name: 'Malaysia', code: 'MY', flag: '🇲🇾' },
  { name: 'Singapore', code: 'SG', flag: '🇸🇬' },
  { name: 'Australia', code: 'AU', flag: '🇦🇺' },
  { name: 'Canada', code: 'CA', flag: '🇨🇦' },
  { name: 'Germany', code: 'DE', flag: '🇩🇪' },
  { name: 'France', code: 'FR', flag: '🇫🇷' },
  { name: 'Japan', code: 'JP', flag: '🇯🇵' },
  { name: 'Brazil', code: 'BR', flag: '🇧🇷' },
];

/**
 * Canonical symbol aliases map for common shorthand user inputs across views and tabs
 */
const SYMBOL_ALIASES: Record<string, string> = {
  'gold': 'XAU/USD',
  'xau/usd': 'XAU/USD',
  'silver': 'XAG/USD',
  'xag/usd': 'XAG/USD',
  'oil': 'WTI/USD',
  'crude': 'CRUDE OIL',
  'crude oil': 'CRUDE OIL',
  'us oil': 'WTI/USD',
  'brent': 'BRENT/USD',
  'brent oil': 'BRENT/USD',
  'gas': 'NGAS/USD',
  'natural gas': 'NGAS/USD',
  'nasdaq': 'NAS100',
  'ndx': 'NAS100',
  'spx': 'SPX500',
  'sp500': 'SPX500',
  's&p500': 'SPX500',
  'dow': 'US30',
  'dji': 'US30',
  'btc': 'BTC/USD',
  'btc/usdt': 'BTC/USDT',
  'eth': 'ETH/USD',
  'eth/usdt': 'ETH/USDT',
  'sol': 'SOL/USD',
  'sol/usdt': 'SOL/USDT',
  'eurusd': 'EUR/USD',
  'gbpjpy': 'GBP/JPY',
  'gbpusd': 'GBP/USD',
  'usdjpy': 'USD/JPY',
};

/**
 * Normalizes any asset symbol variant (e.g. "EUR/USD", "eur/usd", "Gold", "BTC/USD")
 * to its canonical real-market representation in DEFAULT_ASSETS.
 */
export function normalizeAssetSymbol(symbol: string): string {
  const fallback = 'EUR/USD (OTC)';
  if (!symbol || typeof symbol !== 'string') return fallback;
  const allAssets = dynamicAssetsRegistry.length > 0 ? dynamicAssetsRegistry : DEFAULT_ASSETS;

  // 1. Exact match in Registry
  const exact = allAssets.find((a) => a.symbol.toLowerCase() === symbol.toLowerCase());
  if (exact) return exact.symbol;

  const cleaned = symbol.replace(/\s*\(otc\)/gi, '').trim();
  const lower = cleaned.toLowerCase();

  // 2. Direct alias match
  if (SYMBOL_ALIASES[lower]) {
    return SYMBOL_ALIASES[lower];
  }

  // 3. Match cleaned symbol or name
  const cleanMatch = allAssets.find((a) => a.symbol.replace(/\s*\(otc\)/gi, '').trim().toLowerCase() === lower);
  if (cleanMatch) return cleanMatch.symbol;

  const caseMatch = allAssets.find((a) => a.symbol.toLowerCase() === lower || a.name.toLowerCase() === lower);
  if (caseMatch) return caseMatch.symbol;

  return symbol.toUpperCase();
}

let dynamicAssetsRegistry: AssetInfo[] = [...OTC_ASSETS_CATALOG];

/**
 * Registers externally fetched assets into the local lookup registry while preserving the 260+ catalog.
 */
export function registerDynamicAssets(assets: AssetInfo[]): void {
  if (!assets || assets.length === 0) {
    dynamicAssetsRegistry = [...OTC_ASSETS_CATALOG];
    return;
  }
  const bySymbol = new Map<string, AssetInfo>();
  for (const catAsset of OTC_ASSETS_CATALOG) {
    bySymbol.set(catAsset.symbol, catAsset);
  }
  for (const extAsset of assets) {
    if (extAsset && extAsset.symbol) {
      bySymbol.set(extAsset.symbol, extAsset);
    }
  }
  dynamicAssetsRegistry = Array.from(bySymbol.values());
}

/**
 * Returns all currently registered dynamic assets (268+ synchronized markets).
 */
export function getDynamicAssets(): AssetInfo[] {
  return dynamicAssetsRegistry.length > 0 ? dynamicAssetsRegistry : OTC_ASSETS_CATALOG;
}

/**
 * Computes and returns the top N most volatile assets for the quick-access horizontal scroll strip.
 * Ranks assets by normalized volatility ratio (volatility / basePrice) weighted by institutional liquidity/payout.
 */
export function getTopVolatileAssets(
  assets: AssetInfo[] = getDynamicAssets(),
  count: number = 5
): AssetInfo[] {
  const source = Array.isArray(assets) && assets.length > 0 ? assets : OTC_ASSETS_CATALOG;
  const scored = source.map((asset) => {
    const safeBase = Math.max(0.0001, Number(asset.basePrice) || 1);
    const vol = Math.max(0, Number(asset.volatility) || 0);
    const relativeVol = vol / safeBase;
    const payoutBoost = (Number(asset.payout) || 85) >= 92 ? 1.5 : 1.0;
    return {
      asset,
      score: relativeVol * payoutBoost,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.asset.payout || 0) - (a.asset.payout || 0);
  });

  return scored.slice(0, Math.max(1, count)).map((item) => item.asset);
}

/**
 * Finds the complete AssetInfo object for any symbol variant.
 * Guarantees a valid, fully-formed AssetInfo is ALWAYS returned without throwing or returning undefined.
 */
export function findAssetBySymbol(symbol: string): AssetInfo {
  const allAssets = getDynamicAssets();
  if (!symbol) {
    return allAssets.find((a) => a.symbol === 'EUR/USD') || allAssets[0];
  }

  const canonicalSymbol = normalizeAssetSymbol(symbol);
  
  // 1. Check dynamic registry first
  const foundDynamic = allAssets.find((a) => a.symbol === canonicalSymbol);
  if (foundDynamic) return foundDynamic;

  // 2. Search by name contains
  const lower = symbol.trim().toLowerCase();
  const byName = allAssets.find((a) => 
    a.name.toLowerCase().includes(lower)
  );
  if (byName) return byName;

  // Resilient organic fallback asset info
  return {
    symbol: canonicalSymbol,
    name: canonicalSymbol,
    payout: 92,
    category: canonicalSymbol.includes('/') ? 'Forex (OTC)' : 'Stocks (OTC)',
    basePrice: 100.0,
    volatility: 0.05,
    pipDecimals: canonicalSymbol.includes('JPY') ? 3 : canonicalSymbol.includes('/') ? 5 : 2,
    flag: '📈',
  };
}

const STORAGE_KEYS = {
  PROFILE: 'bft_profile_v1',
  PROFILES_BY_EMAIL: 'bft_profiles_by_email_v1',
  ACCOUNTS: 'bft_accounts_v1',
  ACTIVE_ACCOUNT: 'bft_active_account_v1',
  WITHDRAWALS: 'bft_withdrawals_v1',
  TRADES: 'bft_trades_v1',
  AFFILIATE_USERS: 'bft_affiliate_users_v1',
  AFFILIATE_REFERRALS: 'bft_affiliate_referrals_v1',
  AFFILIATE_PAYOUTS: 'bft_affiliate_payouts_v1',
  SELECTED_ASSET_SYMBOL: 'bft_selected_asset_symbol_v1',
  OPEN_ASSET_TABS: 'bft_open_asset_tabs_v1',
  SELECTED_TIMEFRAME: 'bft_selected_timeframe_v1',
  CHART_TYPE: 'bft_chart_type_v1',
  FAVORITES: 'bft_favorites_v1',
};

export function loadProfile(): UserProfile {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PROFILE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          ...parsed,
          kycStatus: normalizeKycStatus(parsed.kycStatus) ?? 'unverified',
        };
      }
    }
  } catch {
    // fallback
  }
  return createLoggedOutProfile();
}

function sanitizeProfileForStorage(profile: UserProfile): UserProfile {
  if (!profile) return profile;
  const copy = { ...profile };
  if (copy.kycFrontDocumentUrl && copy.kycFrontDocumentUrl.length > 50000) {
    copy.kycFrontDocumentUrl = '[SAVED_DOC_TOO_LARGE]';
  }
  if (copy.kycBackDocumentUrl && copy.kycBackDocumentUrl.length > 50000) {
    copy.kycBackDocumentUrl = '[SAVED_DOC_TOO_LARGE]';
  }
  if (copy.avatarUrl && copy.avatarUrl.length > 50000) {
    copy.avatarUrl = '';
  }
  return copy;
}

function clearNonEssentialLocalStorageCache(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        (key.includes('p2p_history') ||
          key.includes('withdrawals') ||
          key.includes('trades') ||
          key.includes('notifications') ||
          key.includes('cache'))
      ) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
}

export function saveProfile(profile: UserProfile): void {
  try {
    const sanitized = sanitizeProfileForStorage(profile);
    try {
      localStorage.setItem(STORAGE_KEYS.PROFILE, JSON.stringify(sanitized));
    } catch (err: any) {
      if (err instanceof DOMException && (err.name === 'QuotaExceededError' || err.code === 22)) {
        clearNonEssentialLocalStorageCache();
        localStorage.setItem(STORAGE_KEYS.PROFILE, JSON.stringify(sanitized));
      } else {
        throw err;
      }
    }

    if (sanitized.email) {
      const emailKey = sanitized.email.toLowerCase().trim();
      const mapRaw = localStorage.getItem(STORAGE_KEYS.PROFILES_BY_EMAIL);
      const map: Record<string, UserProfile> = mapRaw ? JSON.parse(mapRaw) : {};
      
      const keys = Object.keys(map);
      if (keys.length >= 3 && !map[emailKey]) {
        delete map[keys[0]];
      }
      map[emailKey] = sanitized;

      try {
        localStorage.setItem(STORAGE_KEYS.PROFILES_BY_EMAIL, JSON.stringify(map));
      } catch (mapErr: any) {
        if (mapErr instanceof DOMException && (mapErr.name === 'QuotaExceededError' || mapErr.code === 22)) {
          clearNonEssentialLocalStorageCache();
          localStorage.setItem(STORAGE_KEYS.PROFILES_BY_EMAIL, JSON.stringify({ [emailKey]: sanitized }));
        } else {
          throw mapErr;
        }
      }
    }
  } catch (e: any) {
    if (e instanceof DOMException && (e.name === 'QuotaExceededError' || e.code === 22)) {
      try {
        clearNonEssentialLocalStorageCache();
        localStorage.removeItem(STORAGE_KEYS.PROFILES_BY_EMAIL);
        const minimal = {
          id: profile.id,
          email: profile.email,
          fullName: profile.fullName,
          numericId: profile.numericId,
          numeric_id: profile.numeric_id,
          isLoggedIn: profile.isLoggedIn,
          onboarding_completed: profile.onboarding_completed,
          onboardingCompleted: profile.onboardingCompleted,
          selfBalance: profile.selfBalance,
          demoBalance: profile.demoBalance,
          fundedBalance: profile.fundedBalance,
        } as UserProfile;
        localStorage.setItem(STORAGE_KEYS.PROFILE, JSON.stringify(minimal));
      } catch (innerErr) {
        console.error('LocalStorage quota permanently exceeded', innerErr);
      }
    } else {
      console.error('Failed to save profile', e);
    }
  }
}

export function clearAuthSession(): void {
  clearClientAuthStorage();
  clearDocumentSessionCookies();
  clearKycVerifiedLocks();
}

export function loadOrCreateUserProfileByEmail(params: {
  email: string;
  fullName: string;
  userId?: string;
  numericId?: string;
  referralCode?: string;
  referredBy?: string;
  kycStatus?: 'verified' | 'pending' | 'unverified';
  kycDocType?: string;
  kycDocumentNumber?: string;
  kycFrontDocumentUrl?: string;
  kycBackDocumentUrl?: string;
  kycSelfieUrl?: string;
  kycDocumentFileName?: string;
  kycBackDocumentFileName?: string;
  kycSelfieFileName?: string;
  kycSubmittedAt?: string;
  kycVerifiedAt?: string;
  kycAutoVerified?: boolean;
  kycReviewedAt?: string;
  kycReviewedBy?: string;
  kycRejectionReason?: string;
  kycStorageProvider?: string;
  address?: string;
  dateOfBirth?: string;
  country?: string;
  phone?: string;
  telegramHandle?: string;
  avatarUrl?: string;
  rememberMe?: boolean;
  profileLocked?: boolean;
  isNewRegistration?: boolean;
  onboardingCompleted?: boolean;
  selfBalance?: number;
  demoBalance?: number;
  fundedBalance?: number;
  bonusBalance?: number;
  totalTurnoverRequired?: number;
  currentTurnover?: number;
  hasUsedBft100?: boolean;
  twoFactorEnabled?: boolean;
  is2faEnabled?: boolean;
  two_fa_enabled?: boolean;
  twoFaVerifiedAt?: string | null;
  two_fa_verified_at?: string | null;
  updatedAt?: string;
}): UserProfile {
  const emailKey = params.email.toLowerCase().trim();
  try {
    if (!params.isNewRegistration) {
      const mapRaw = localStorage.getItem(STORAGE_KEYS.PROFILES_BY_EMAIL);
      if (mapRaw) {
        const map: Record<string, UserProfile> = JSON.parse(mapRaw);
        const existing = map[emailKey];
        if (existing) {
          const resolvedOnboarding = Boolean(
            params.onboardingCompleted ??
              existing.onboarding_completed ??
              existing.onboardingCompleted ??
              false
          );
          const authoritativeKyc =
            normalizeKycStatus(params.kycStatus) ??
            normalizeKycStatus(existing.kycStatus) ??
            'unverified';
          const updated: UserProfile = {
            ...existing,
            id: params.userId || existing.id,
            numericId: params.numericId || existing.numericId,
            numeric_id: params.numericId || existing.numeric_id,
            fullName: params.fullName || existing.fullName,
            referralCode: params.referralCode || existing.referralCode,
            referredBy: params.referredBy ?? existing.referredBy,
            kycStatus: authoritativeKyc,
            kycDocumentType: params.kycDocType || existing.kycDocumentType || 'ID Card',
            kycDocumentNumber: params.kycDocumentNumber || existing.kycDocumentNumber,
            kycFrontDocumentUrl: params.kycFrontDocumentUrl || existing.kycFrontDocumentUrl,
            kycBackDocumentUrl: params.kycBackDocumentUrl || existing.kycBackDocumentUrl,
            kycSelfieUrl: params.kycSelfieUrl || existing.kycSelfieUrl,
            kycDocumentFileName: params.kycDocumentFileName || existing.kycDocumentFileName,
            kycBackDocumentFileName: params.kycBackDocumentFileName || existing.kycBackDocumentFileName,
            kycSelfieFileName: params.kycSelfieFileName || existing.kycSelfieFileName,
            kycSubmittedAt: params.kycSubmittedAt || existing.kycSubmittedAt,
            kycVerifiedAt: params.kycVerifiedAt ?? existing.kycVerifiedAt,
            kycAutoVerified:
              params.kycAutoVerified !== undefined
                ? Boolean(params.kycAutoVerified)
                : existing.kycAutoVerified,
            kyc_auto_verified:
              params.kycAutoVerified !== undefined
                ? Boolean(params.kycAutoVerified)
                : existing.kyc_auto_verified,
            kycReviewedAt: params.kycReviewedAt ?? existing.kycReviewedAt,
            kycReviewedBy: params.kycReviewedBy ?? existing.kycReviewedBy,
            kycRejectionReason: params.kycRejectionReason ?? existing.kycRejectionReason,
            kycStorageProvider: params.kycStorageProvider ?? existing.kycStorageProvider,
            selfBalance: params.selfBalance !== undefined ? params.selfBalance : existing.selfBalance,
            demoBalance: params.demoBalance !== undefined ? params.demoBalance : existing.demoBalance,
            fundedBalance: params.fundedBalance !== undefined ? params.fundedBalance : existing.fundedBalance,
            bonusBalance: params.bonusBalance !== undefined ? params.bonusBalance : existing.bonusBalance,
            bonus_balance: params.bonusBalance !== undefined ? params.bonusBalance : existing.bonus_balance,
            totalTurnoverRequired:
              params.totalTurnoverRequired !== undefined
                ? params.totalTurnoverRequired
                : existing.totalTurnoverRequired,
            total_turnover_required:
              params.totalTurnoverRequired !== undefined
                ? params.totalTurnoverRequired
                : existing.total_turnover_required,
            currentTurnover:
              params.currentTurnover !== undefined ? params.currentTurnover : existing.currentTurnover,
            current_turnover:
              params.currentTurnover !== undefined ? params.currentTurnover : existing.current_turnover,
            hasUsedBft100:
              params.hasUsedBft100 !== undefined ? params.hasUsedBft100 : existing.hasUsedBft100,
            has_used_bft100:
              params.hasUsedBft100 !== undefined ? params.hasUsedBft100 : existing.has_used_bft100,
            profileLocked: Boolean(
              params.profileLocked !== undefined
                ? params.profileLocked
                : existing.profileLocked ||
                  authoritativeKyc === 'verified' ||
                  authoritativeKyc === 'pending'
            ),
            onboarding_completed: resolvedOnboarding,
            onboardingCompleted: resolvedOnboarding,
            address: params.address || existing.address || '',
            dateOfBirth: params.dateOfBirth || existing.dateOfBirth || '',
            country: params.country || existing.country || 'United States',
            phone: params.phone !== undefined ? params.phone : (existing.phone || ''),
            telegramHandle: params.telegramHandle || existing.telegramHandle || '',
            avatarUrl:
              params.avatarUrl !== undefined
                ? params.avatarUrl
                : existing.avatarUrl || BUILTIN_AVATARS[0],
            twoFactorEnabled:
              params.two_fa_enabled !== undefined ||
              params.twoFactorEnabled !== undefined ||
              params.is2faEnabled !== undefined
                ? Boolean(params.two_fa_enabled ?? params.twoFactorEnabled ?? params.is2faEnabled)
                : Boolean(existing.twoFactorEnabled ?? (existing as any).is2faEnabled),
            is2faEnabled:
              params.two_fa_enabled !== undefined ||
              params.twoFactorEnabled !== undefined ||
              params.is2faEnabled !== undefined
                ? Boolean(params.two_fa_enabled ?? params.twoFactorEnabled ?? params.is2faEnabled)
                : Boolean(existing.twoFactorEnabled ?? (existing as any).is2faEnabled),
            two_fa_enabled:
              params.two_fa_enabled !== undefined ||
              params.twoFactorEnabled !== undefined ||
              params.is2faEnabled !== undefined
                ? Boolean(params.two_fa_enabled ?? params.twoFactorEnabled ?? params.is2faEnabled)
                : Boolean(existing.twoFactorEnabled ?? (existing as any).is2faEnabled),
            twoFaVerifiedAt:
              params.two_fa_verified_at !== undefined || params.twoFaVerifiedAt !== undefined
                ? params.two_fa_verified_at ?? params.twoFaVerifiedAt ?? null
                : (existing as any).two_fa_verified_at ?? (existing as any).twoFaVerifiedAt ?? null,
            two_fa_verified_at:
              params.two_fa_verified_at !== undefined || params.twoFaVerifiedAt !== undefined
                ? params.two_fa_verified_at ?? params.twoFaVerifiedAt ?? null
                : (existing as any).two_fa_verified_at ?? (existing as any).twoFaVerifiedAt ?? null,
            ...(params.updatedAt ? { updatedAt: params.updatedAt } : {}),
            isLoggedIn: true,
            rememberMe: params.rememberMe,
          } as UserProfile;
          saveProfile(updated);
          return updated;
        }
      }
    }
  } catch {
    // fallback to creating fresh profile
  }

  const initialOnboarding = params.isNewRegistration
    ? false
    : Boolean(params.onboardingCompleted ?? false);

  const freshProfile: UserProfile = {
    id: params.userId || 'trader_' + Math.floor(Math.random() * 900000 + 100000),
    numericId: params.numericId,
    numeric_id: params.numericId,
    email: params.email.trim(),
    fullName: params.fullName.trim(),
    selfBalance: params.selfBalance,
    demoBalance: params.demoBalance,
    fundedBalance: params.fundedBalance,
    bonusBalance: params.bonusBalance,
    bonus_balance: params.bonusBalance,
    totalTurnoverRequired: params.totalTurnoverRequired,
    total_turnover_required: params.totalTurnoverRequired,
    currentTurnover: params.currentTurnover,
    current_turnover: params.currentTurnover,
    hasUsedBft100: params.hasUsedBft100,
    has_used_bft100: params.hasUsedBft100,
    address: params.address || '',
    dateOfBirth: params.dateOfBirth || '',
    phone: params.phone || '',
    profileLocked: Boolean(
      params.profileLocked || params.kycStatus === 'verified' || params.kycStatus === 'pending'
    ),
    country: params.country || 'United States',
    avatarUrl: params.avatarUrl !== undefined ? params.avatarUrl : BUILTIN_AVATARS[0],
    telegramHandle: params.telegramHandle || '',
    kycStatus: normalizeKycStatus(params.kycStatus) ?? 'unverified',
    kycDocumentType: params.kycDocType || 'ID Card',
    kycDocumentNumber: params.kycDocumentNumber,
    kycFrontDocumentUrl: params.kycFrontDocumentUrl,
    kycBackDocumentUrl: params.kycBackDocumentUrl,
    kycSelfieUrl: params.kycSelfieUrl,
    kycDocumentFileName: params.kycDocumentFileName,
    kycBackDocumentFileName: params.kycBackDocumentFileName,
    kycSelfieFileName: params.kycSelfieFileName,
    kycSubmittedAt: params.kycSubmittedAt,
    kycVerifiedAt: params.kycVerifiedAt,
    kycAutoVerified: Boolean(params.kycAutoVerified),
    kyc_auto_verified: Boolean(params.kycAutoVerified),
    kycReviewedAt: params.kycReviewedAt,
    kycReviewedBy: params.kycReviewedBy,
    kycRejectionReason: params.kycRejectionReason,
    kycStorageProvider: params.kycStorageProvider,
    twoFactorEnabled: Boolean(
      params.two_fa_enabled ?? params.twoFactorEnabled ?? params.is2faEnabled ?? false
    ),
    is2faEnabled: Boolean(
      params.two_fa_enabled ?? params.twoFactorEnabled ?? params.is2faEnabled ?? false
    ),
    two_fa_enabled: Boolean(
      params.two_fa_enabled ?? params.twoFactorEnabled ?? params.is2faEnabled ?? false
    ),
    twoFaVerifiedAt: params.two_fa_verified_at ?? params.twoFaVerifiedAt ?? null,
    two_fa_verified_at: params.two_fa_verified_at ?? params.twoFaVerifiedAt ?? null,
    ...(params.updatedAt ? { updatedAt: params.updatedAt } : {}),
    onboarding_completed: initialOnboarding,
    onboardingCompleted: initialOnboarding,
    activeAccountId: '',
    referralCode: params.referralCode,
    referredBy: params.referredBy,
    isLoggedIn: true,
    rememberMe: params.rememberMe,
  } as UserProfile;
  saveProfile(freshProfile);
  return freshProfile;
}

export function loadAccounts(): TradingAccount[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ACCOUNTS);
    if (raw) {
      const parsed: TradingAccount[] = JSON.parse(raw).map((a: TradingAccount) =>
        a.tier === 'instant'
          ? { ...a, dailyLossLimitPercent: 6, maxOverallLossPercent: 12 }
          : a
      );
      const { eligibleAccounts, didPurgeAccounts } = purgeBreachedAccountsFromCacheList(parsed);
      if (didPurgeAccounts) {
        try {
          localStorage.setItem(STORAGE_KEYS.ACCOUNTS, JSON.stringify(eligibleAccounts));
        } catch {
          // ignore
        }
      }
      return eligibleAccounts;
    }
  } catch {
    // fallback
  }
  return [];
}

export function saveAccounts(accounts: TradingAccount[]): void {
  try {
    const cleanAccounts = filterEligibleActiveAccounts(accounts);
    localStorage.setItem(STORAGE_KEYS.ACCOUNTS, JSON.stringify(cleanAccounts));
  } catch (e) {
    if (e instanceof DOMException && e.name === 'QuotaExceededError') {
      console.warn('QuotaExceededError in saveAccounts');
      // No truncation for accounts as it's critical data, just log and handle
    } else {
      console.error('Failed to save accounts', e);
    }
  }
}

export function loadActiveAccountId(): string {
  try {
    const id = localStorage.getItem(STORAGE_KEYS.ACTIVE_ACCOUNT);
    if (id) return id;
  } catch {
    // fallback
  }
  return '';
}

export function saveActiveAccountId(id: string): void {
  try {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_ACCOUNT, id);
  } catch (e) {
    console.error('Failed to save active account id', e);
  }
}

export function purgeStaleAccountCacheFromStorage(wallets?: readonly unknown[]): {
  eligibleAccounts: TradingAccount[];
  nextActiveId: string;
  didPurge: boolean;
} {
  const loaded = loadAccounts();
  const currentActiveId = loadActiveAccountId();
  const result = purgeBreachedAccountsFromCacheList(loaded, currentActiveId, wallets);
  if (result.didPurgeAccounts) {
    saveAccounts(result.eligibleAccounts);
  }
  if (result.didSwitchActive && result.nextActiveId) {
    saveActiveAccountId(result.nextActiveId);
  }
  return {
    eligibleAccounts: result.eligibleAccounts,
    nextActiveId: result.nextActiveId,
    didPurge: result.didPurgeAccounts || result.didSwitchActive,
  };
}

export function loadWithdrawals(): WithdrawalRequest[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.WITHDRAWALS);
    if (raw) return JSON.parse(raw);
  } catch {
    // fallback
  }
  return [];
}

export function saveWithdrawals(withdrawals: WithdrawalRequest[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.WITHDRAWALS, JSON.stringify(withdrawals));
  } catch (e: any) {
    if (e instanceof DOMException && (e.name === 'QuotaExceededError' || e.code === 22)) {
      try {
        clearNonEssentialLocalStorageCache();
        const truncated = withdrawals.slice(0, 50);
        localStorage.setItem(STORAGE_KEYS.WITHDRAWALS, JSON.stringify(truncated));
      } catch {
        localStorage.removeItem(STORAGE_KEYS.WITHDRAWALS);
      }
    } else {
      console.error('Failed to save withdrawals', e);
    }
  }
}

export function loadTrades(): BinaryTrade[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.TRADES);
    if (raw) return JSON.parse(raw);
  } catch {
    // fallback
  }
  return [];
}

export function saveTrades(trades: BinaryTrade[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.TRADES, JSON.stringify(trades));
  } catch (e) {
    if (e instanceof DOMException && e.name === 'QuotaExceededError') {
      console.warn('QuotaExceededError in saveTrades, attempting aggressive truncation');
      
      // Try to save fewer and fewer trades until it fits
      let truncated = trades;
      let success = false;
      const sizes = [200, 100, 50, 20, 10];
      
      for (const size of sizes) {
        truncated = trades.slice(-size);
        try {
          localStorage.setItem(STORAGE_KEYS.TRADES, JSON.stringify(truncated));
          success = true;
          console.warn(`Successfully saved ${size} trades after truncation`);
          break;
        } catch (e2) {
          continue;
        }
      }
      
      if (!success) {
        console.error('Failed to save trades even after aggressive truncation');
        localStorage.removeItem(STORAGE_KEYS.TRADES); // Last resort
      }
    } else {
      console.error('Failed to save trades', e);
    }
  }
}

const inMemoryStore: Record<string, string> = {};

function safeGetItem(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {}
  return inMemoryStore[key] ?? null;
}

function safeSetItem(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {}
  inMemoryStore[key] = value;
}

export function loadSelectedAssetSymbol(): string {
  try {
    const sym = safeGetItem(STORAGE_KEYS.SELECTED_ASSET_SYMBOL);
    if (sym) return normalizeAssetSymbol(sym);
  } catch {
    // fallback
  }
  return normalizeAssetSymbol('EUR/USD');
}

export function saveSelectedAssetSymbol(symbol: string): void {
  try {
    safeSetItem(STORAGE_KEYS.SELECTED_ASSET_SYMBOL, normalizeAssetSymbol(symbol));
  } catch (e) {
    console.error('Failed to save selected asset symbol', e);
  }
}

export function loadOpenAssetTabSymbols(): string[] {
  try {
    const raw = safeGetItem(STORAGE_KEYS.OPEN_ASSET_TABS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((s) => normalizeAssetSymbol(String(s)));
      }
    }
  } catch {
    // fallback
  }

  return [
    normalizeAssetSymbol('R_100'),
    normalizeAssetSymbol('R_25'),
    normalizeAssetSymbol('R_10'),
    normalizeAssetSymbol('EUR/USD'),
    normalizeAssetSymbol('GBP/JPY'),
    normalizeAssetSymbol('USD/CHF'),
    normalizeAssetSymbol('AUD/CAD'),
  ];
}

export function saveOpenAssetTabSymbols(symbols: string[]): void {
  try {
    const normalized = symbols.map((s) => normalizeAssetSymbol(s));
    safeSetItem(STORAGE_KEYS.OPEN_ASSET_TABS, JSON.stringify(normalized));
  } catch (e) {
    console.error('Failed to save open asset tabs', e);
  }
}

export function loadFavoritesFromStorage(): string[] {
  try {
    const raw = safeGetItem(STORAGE_KEYS.FAVORITES);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((s) => normalizeAssetSymbol(String(s)));
      }
    }
  } catch {}
  return [
    'EUR/USD (OTC)',
    'GBP/JPY (OTC)',
    'BTC/USD (OTC)',
    'XAU/USD (OTC)',
    'TSLA (OTC)',
  ];
}

export function saveFavoritesToStorage(favorites: string[]): void {
  try {
    const normalized = favorites.map((s) => normalizeAssetSymbol(s));
    safeSetItem(STORAGE_KEYS.FAVORITES, JSON.stringify(normalized));
  } catch (e) {
    console.error('Failed to save favorites', e);
  }
}

export function loadSelectedTimeframe(): string {
  try {
    const tf = safeGetItem(STORAGE_KEYS.SELECTED_TIMEFRAME);
    if (tf) return tf;
  } catch {
    // fallback
  }
  return '1m';
}

export function saveSelectedTimeframe(tf: string): void {
  try {
    safeSetItem(STORAGE_KEYS.SELECTED_TIMEFRAME, tf);
  } catch (e) {
    console.error('Failed to save selected timeframe', e);
  }
}

export function loadChartType(): string {
  try {
    const ct = safeGetItem(STORAGE_KEYS.CHART_TYPE);
    if (ct) return ct;
  } catch {
    // fallback
  }
  return 'candles';
}

export function saveChartType(ct: string): void {
  try {
    safeSetItem(STORAGE_KEYS.CHART_TYPE, ct);
  } catch (e) {
    console.error('Failed to save chart type', e);
  }
}

export function saveAssetHistoryToStorage(symbol: string, candles: Candle[], timeframeSeconds: number): void {
  try {
    const canonical = normalizeAssetSymbol(symbol);
    const key = `bft_candles_${canonical}_${timeframeSeconds}`;
    const recentCandles = candles.slice(-1500);
    safeSetItem(key, JSON.stringify(recentCandles));
  } catch (e) {
    console.error('Failed to save asset history', e);
  }
}

export function loadAssetHistoryFromStorage(symbol: string, timeframeSeconds: number): Candle[] | null {
  try {
    const canonical = normalizeAssetSymbol(symbol);
    const key = `bft_candles_${canonical}_${timeframeSeconds}`;
    const raw = safeGetItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // fallback
  }
  return null;
}


