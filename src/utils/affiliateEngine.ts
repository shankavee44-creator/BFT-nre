import type {
  UserAccount,
  ReferralRecord,
  AffiliatePayout,
  AffiliateStats,
  ChallengeTier,
  ReferredUser,
  ReferredPurchaseItem,
  AffiliateReferralDetail,
} from '../types/index.ts';

export type {
  UserAccount,
  ReferralRecord,
  AffiliatePayout,
  AffiliateStats,
  ReferredUser,
  ReferredPurchaseItem,
  AffiliateReferralDetail,
};

// ==========================================
// 1. COOKIE & CLIENT PERSISTENCE (30-DAY TTL)
// ==========================================

export const COOKIE_NAME = 'bft_ref_code';
export const COOKIE_EXPIRY_DAYS = 30;
export const LOCAL_STORAGE_REF_KEY = 'bft_affiliate_referral_code';
export const LOCAL_STORAGE_REF_TS_KEY = 'bft_affiliate_referral_timestamp';

/**
 * Parses browser cookies and returns the value for the given key.
 */
export function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(^|;\\s*)(' + name + ')=([^;]*)'));
  return match ? decodeURIComponent(match[3]) : null;
}

/**
 * Sets a browser cookie with strict 30-day lifetime and path=/
 */
export function setCookie(name: string, value: string, days: number = COOKIE_EXPIRY_DAYS): void {
  if (typeof document === 'undefined') return;
  const maxAgeSeconds = days * 24 * 60 * 60;
  const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; max-age=${maxAgeSeconds}; expires=${expires}; path=/; SameSite=Lax`;
}

/**
 * Removes a cookie.
 */
export function deleteCookie(name: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
}

/**
 * Saves referral code with 30-day persistence in cookie AND localStorage fallback.
 */
export function storeReferralCode(code: string, currentUserId?: string): boolean {
  if (!code || typeof code !== 'string') return false;
  const cleanCode = code.trim().toUpperCase();
  if (cleanCode.length < 3) return false;

  // Prevent self-referral if current user has the same referral code
  if (currentUserId && isSelfReferral(cleanCode, currentUserId)) {
    return false;
  }

  try {
    setCookie(COOKIE_NAME, cleanCode, COOKIE_EXPIRY_DAYS);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCAL_STORAGE_REF_KEY, cleanCode);
      localStorage.setItem(LOCAL_STORAGE_REF_TS_KEY, Date.now().toString());
    }
    return true;
  } catch (e) {
    console.error('Failed to store referral code', e);
    return false;
  }
}

/**
 * Retrieves the currently active stored referral code (checking cookie first, then localStorage).
 * Enforces the strict 30-day expiration window.
 */
export function getStoredReferralCode(): string | null {
  try {
    // 1. Try Cookie
    const fromCookie = getCookie(COOKIE_NAME);
    if (fromCookie) return fromCookie.toUpperCase();

    // 2. Try LocalStorage Fallback with timestamp validation
    if (typeof localStorage !== 'undefined') {
      const code = localStorage.getItem(LOCAL_STORAGE_REF_KEY);
      const tsRaw = localStorage.getItem(LOCAL_STORAGE_REF_TS_KEY);
      if (code && tsRaw) {
        const ts = parseInt(tsRaw, 10);
        const age = Date.now() - ts;
        const maxAge = COOKIE_EXPIRY_DAYS * 24 * 60 * 60 * 1000;
        if (age <= maxAge) {
          // Re-sync to cookie
          setCookie(COOKIE_NAME, code, COOKIE_EXPIRY_DAYS);
          return code.toUpperCase();
        } else {
          clearStoredReferralCode();
        }
      }
    }
  } catch {
    // Fallback
  }
  return null;
}

/**
 * Clears referral tracking from cookies and localStorage.
 */
export function clearStoredReferralCode(): void {
  deleteCookie(COOKIE_NAME);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LOCAL_STORAGE_REF_KEY);
      localStorage.removeItem(LOCAL_STORAGE_REF_TS_KEY);
    }
  } catch {
    // Fallback
  }
}

/**
 * Extracts '?ref=CODE' parameter from URL if present and persists it in a 30-day cookie.
 */
export function checkUrlForReferralCode(currentUserId?: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const urlParams = new URLSearchParams(window.location.search);
    const refParam = urlParams.get('ref') || urlParams.get('affiliate') || urlParams.get('r');
    if (refParam) {
      const stored = storeReferralCode(refParam, currentUserId);
      if (stored) return refParam.toUpperCase();
    }
  } catch {
    // Fallback
  }
  return getStoredReferralCode();
}

/**
 * Checks if the current browser URL explicitly contains a '?ref=CODE' parameter
 * so the application can automatically open the Registration modal pre-filled.
 */
export function hasDirectReferralUrlParam(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const urlParams = new URLSearchParams(window.location.search);
    const refParam = urlParams.get('ref') || urlParams.get('affiliate') || urlParams.get('r');
    if (refParam && refParam.trim().length >= 3) {
      return refParam.trim().toUpperCase();
    }
  } catch {
    // Fallback
  }
  return null;
}

/**
 * Validates a sponsor referral code and returns the matching sponsor UserAccount if found.
 */
export function validateSponsorReferralCode(
  code: string,
  usersList?: UserAccount[]
): { valid: boolean; sponsor?: UserAccount; normalizedCode: string } {
  const normalizedCode = (code || '').trim().toUpperCase();
  if (!normalizedCode || normalizedCode.length < 3) {
    return { valid: false, normalizedCode };
  }
  const users = usersList || loadAffiliateUsers();
  const sponsor = users.find((u) => String(u.referralCode || '').toUpperCase() === normalizedCode);
  if (sponsor) {
    return { valid: true, sponsor, normalizedCode };
  }
  // Also accept valid BFT-* format codes even if external partner
  const isFormatValid = /^BFT-[A-Z0-9]{3,12}$/.test(normalizedCode) || /^[A-Z0-9_-]{4,16}$/.test(normalizedCode);
  return { valid: isFormatValid, normalizedCode };
}

/**
 * Resolves the complete 3-tier upline hierarchy (Level 1 Sponsor, Level 2 Upline, Level 3 Upline)
 * for a given referral code.
 */
export function resolve3TierUplineChain(
  code: string,
  usersList?: UserAccount[]
): {
  level1?: UserAccount;
  level2?: UserAccount;
  level3?: UserAccount;
} {
  const normalizedCode = (code || '').trim().toUpperCase();
  if (!normalizedCode) return {};
  const users = usersList || loadAffiliateUsers();
  const level1 = users.find((u) => String(u.referralCode || '').toUpperCase() === normalizedCode);
  if (!level1) return {};
  const level2 = level1.referredBy ? users.find((u) => u.id === level1.referredBy) : undefined;
  const level3 = level2?.referredBy ? users.find((u) => u.id === level2.referredBy) : undefined;
  return { level1, level2, level3 };
}

/**
 * Fraud prevention: Check if code belongs to current user.
 */
export function isSelfReferral(referralCode: string, currentUserId: string, users?: UserAccount[]): boolean {
  if (!referralCode || !currentUserId) return false;
  const userList = users || INITIAL_USERS;
  const currentUser = userList.find((u) => u.id === currentUserId);
  if (!currentUser) return false;
  return String(currentUser.referralCode || '').toUpperCase() === referralCode.toUpperCase();
}

// ==========================================
// 2. INITIAL DATABASE SEED DATA
// ==========================================

// Production launch: Start with completely clean referral and user records
export const INITIAL_USERS: UserAccount[] = [];
export const INITIAL_REFERRALS: ReferralRecord[] = [];
export const INITIAL_PAYOUTS: AffiliatePayout[] = [];

// ==========================================
// 3. STORAGE ACCESSORS FOR AFFILIATE DATA
// ==========================================

const AFFILIATE_KEYS = {
  USERS: 'bft_affiliate_users_v2',
  REFERRALS: 'bft_affiliate_referrals_v2',
  PAYOUTS: 'bft_affiliate_payouts_v2',
};

const LEGACY_DEMO_USER_IDS = new Set([
  'USR-MASTER-88',
  'USR-PARENT-55',
  'usr_bft_001',
  'USR-SUB-101',
  'USR-SUB-102',
  'USR-GRAND-201',
  'USR-GRAND-202',
  'USR-LEAF-301',
  'USR-LEAF-302',
]);

const LEGACY_DEMO_REFERRAL_IDS = new Set([
  'REF-1001',
  'REF-1002',
  'REF-1003',
  'REF-1004',
  'REF-1005',
  'REF-1006',
  'REF-1007',
  'REF-1008',
  'REF-1009',
  'COMM-001',
  'COMM-002',
  'COMM-003',
  'COMM-004',
  'COMM-005',
  'COMM-006',
]);

export function loadAffiliateUsers(): UserAccount[] {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(AFFILIATE_KEYS.USERS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter((u: any) => u && !LEGACY_DEMO_USER_IDS.has(u.id));
        }
      }
    }
  } catch {
    // fallback
  }
  return [];
}

export function saveAffiliateUsers(users: UserAccount[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AFFILIATE_KEYS.USERS, JSON.stringify(users));
    }
  } catch (e) {
    console.error('Failed to save affiliate users', e);
  }
}

const LEGACY_DEMO_PAYOUT_IDS = new Set(['AFF-PAY-881', 'AFF-PAY-801']);

export function loadAffiliateReferrals(): ReferralRecord[] {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(AFFILIATE_KEYS.REFERRALS);
      if (raw) {
        const parsed: ReferralRecord[] = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (r) =>
              r &&
              !LEGACY_DEMO_REFERRAL_IDS.has(r.id) &&
              !r.id.startsWith('REF-L') &&
              r.referrerId !== 'usr_bft_001'
          );
        }
      }
    }
  } catch {
    // fallback
  }
  return [];
}

export function saveAffiliateReferrals(referrals: ReferralRecord[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AFFILIATE_KEYS.REFERRALS, JSON.stringify(referrals));
    }
  } catch (e) {
    console.error('Failed to save affiliate referrals', e);
  }
}

export function loadAffiliatePayouts(): AffiliatePayout[] {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(AFFILIATE_KEYS.PAYOUTS);
      if (raw) {
        const parsed: AffiliatePayout[] = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter((p) => !LEGACY_DEMO_PAYOUT_IDS.has(p.id));
        }
      }
    }
  } catch {
    // fallback
  }
  return [];
}

export function saveAffiliatePayouts(payouts: AffiliatePayout[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AFFILIATE_KEYS.PAYOUTS, JSON.stringify(payouts));
    }
  } catch (e) {
    console.error('Failed to save affiliate payouts', e);
  }
}

// ==========================================
// 4. BASIC VS. VIP 3-TIER COMMISSION CHAIN
// ==========================================

export const BASIC_TIER_RATES = {
  LEVEL_1: 0.10, // 10% Direct Referrals
  LEVEL_2: 0.05, // 5% Sub-referrals
  LEVEL_3: 0.02, // 2% Extended Network
  TOTAL_PACKAGE: 0.17, // 17%
  WITHDRAWAL_ROYALTY: 0.08, // 8% Direct Referral Withdrawal Commission
};

export const VIP_TIER_RATES = {
  LEVEL_1: 0.15, // 15% Direct Referrals (New referrals joined after achieving VIP status)
  LEVEL_2: 0.08, // 8% Sub-referrals
  LEVEL_3: 0.05, // 5% Extended Network
  TOTAL_PACKAGE: 0.28, // 28% Total Package Commission
  WITHDRAWAL_ROYALTY: 0.10, // 10% Direct Referral Withdrawal Commission
};

export const COMMISSION_RATES = BASIC_TIER_RATES;
export const VIP_ACTIVE_TRADERS_THRESHOLD = 1000;
export const VIP_MILESTONE_REWARD_AMOUNT = 10000;

// ==========================================
// 4B. SELF-FUNDED TURNOVER TIER CONSTANTS
// ==========================================
// First 200 referred traders (1st to 200th): 5% commission from trading turnover
// After 200 completed traders (from the 201st trader onwards): 7% commission from trading turnover
export const SELF_FUNDED_TURNOVER_THRESHOLD = 200;
export const SELF_FUNDED_TURNOVER_BASIC_RATE = 0.05;
export const SELF_FUNDED_TURNOVER_UPGRADED_RATE = 0.07;

export const SELF_FUNDED_TURNOVER_RATES = {
  BASIC_RATE: SELF_FUNDED_TURNOVER_BASIC_RATE, // 5% for traders #1 - #200
  UPGRADED_RATE: SELF_FUNDED_TURNOVER_UPGRADED_RATE, // 7% for traders #201+
  UPGRADE_THRESHOLD: SELF_FUNDED_TURNOVER_THRESHOLD, // 200 completed referred traders
};

export interface ProcessCommissionsResult {
  newReferrals: ReferralRecord[];
  allReferrals: ReferralRecord[];
  updatedUsers: UserAccount[];
}

const INACTIVE_PURCHASE_STATUSES = new Set([
  'pending',
  'failed',
  'declined',
  'rejected',
  'expired',
  'cancelled',
  'canceled',
  'unpaid',
  'void',
  'registered',
  'breached',
  'hard-breached',
  'soft-breached',
]);

/**
 * Returns true when an account, deposit, or purchase record has an active/completed status
 * (strictly excludes pending, failed, declined, expired, breached, or unregistered states).
 */
export function isPurchaseOrAccountActive(status?: string | null): boolean {
  const normalized = String(status ?? '').trim().toLowerCase();
  if (!normalized) return true;
  if (INACTIVE_PURCHASE_STATUSES.has(normalized)) return false;
  return true;
}

/**
 * Returns true if the purchase/account/deposit item represents a Self-Funded (Self-Capital / Personal Live) account or deposit.
 */
export function isSelfFundedAccountOrDeposit(item: Record<string, any> | null | undefined): boolean {
  if (!item) return false;
  const acctType = String(
    item.accountType ?? item.account_type ?? item.accountCategory ?? item.account_category ?? item.tier ?? ''
  )
    .trim()
    .toLowerCase();
  if (
    acctType === 'self_funded' ||
    acctType === 'self-funded' ||
    acctType === 'personal' ||
    acctType === 'personal_live' ||
    acctType === 'self_capital'
  ) {
    return true;
  }
  const sku = String(item.sku ?? item.packageSku ?? item.package_sku ?? '').trim().toUpperCase();
  if (sku.startsWith('BFT-SELF') || sku.startsWith('PERS')) {
    return true;
  }
  const name = String(item.name ?? item.packageName ?? item.package_name ?? item.tierName ?? item.tier_name ?? '').trim();
  if (
    /self[-\s]*funded|self[-\s]*capital|personal\s*live/i.test(name) &&
    !/1[-\s]*step|2[-\s]*step|one[-\s]*step|two[-\s]*step|instant\s*funded|evaluation/i.test(name)
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true if the purchase/account item represents a Funded Challenge account
 * (excluding Demo and Self-Funded Live deposits).
 */
export function isFundedChallengeItem(item: Record<string, any> | null | undefined): boolean {
  if (!item) return false;
  const acctType = String(
    item.accountType ?? item.account_type ?? item.accountCategory ?? item.account_category ?? item.tier ?? ''
  )
    .trim()
    .toLowerCase();
  const name = String(item.name ?? item.packageName ?? item.package_name ?? item.tierName ?? item.tier_name ?? '').trim();
  if (acctType === 'demo' || /\bdemo\b/i.test(name)) return false;
  if (isSelfFundedAccountOrDeposit(item)) return false;
  if (/payout bonus|withdrawal|royalty/i.test(name)) return false;
  return Number(item.amount ?? item.package_amount ?? item.price ?? item.size ?? 0) > 0;
}

/**
 * Strictly determines whether a referred trader has an Active Self-Capital Deposit
 * (registration alone or challenge-only purchases without an active self-capital deposit do NOT qualify).
 */
export function isReferralActiveSelfCapitalDeposited(row: Record<string, any> | null | undefined): boolean {
  if (!row) return false;
  const rowStatus = String(row.status ?? '').trim().toLowerCase();
  if (INACTIVE_PURCHASE_STATUSES.has(rowStatus)) {
    return false;
  }
  if (row.hasActiveSelfCapitalDeposit === true || row.has_active_self_capital_deposit === true) {
    return true;
  }
  if (row.hasActiveSelfCapitalDeposit === false || row.has_active_self_capital_deposit === false) {
    return false;
  }

  const explicitSelfDeposit = Number(
    row.selfCapitalDeposit ??
      row.self_capital_deposit ??
      row.selfCapitalDepositAmount ??
      row.self_capital_deposit_amount ??
      row.deposited_capital ??
      0
  );
  if (Number.isFinite(explicitSelfDeposit) && explicitSelfDeposit > 0) {
    return true;
  }

  const accts = Array.isArray(row.purchasedAccounts)
    ? row.purchasedAccounts
    : Array.isArray(row.purchased_accounts)
    ? row.purchased_accounts
    : Array.isArray(row.purchases)
    ? row.purchases
    : [];

  if (
    accts.some(
      (a: any) =>
        isSelfFundedAccountOrDeposit(a) &&
        Number(a.amount ?? a.package_amount ?? 0) > 0 &&
        isPurchaseOrAccountActive(a.status)
    )
  ) {
    return true;
  }

  // If this row comes directly from affiliate_referral_details (self-funded live balance/turnover > 0)
  // and is NOT purely a 'funded' challenge record, live self-funded balance or turnover indicates active deposit.
  const acctType = String(row.account_type ?? row.accountType ?? '').trim().toLowerCase();
  const liveBalance = Number(
    row.account_balance ?? row.accountBalance ?? row.live_balance ?? row.self_balance ?? row.current_balance ?? row.balance ?? 0
  );
  const turnover = Number(
    row.total_trade_turnover ?? row.totalTradeTurnover ?? row.trade_turnover ?? row.trading_turnover ?? row.total_turnover ?? row.turnover ?? row.total_volume ?? 0
  );
  if (acctType !== 'funded' && acctType !== 'challenge' && (liveBalance > 0 || turnover > 0)) {
    return true;
  }

  return false;
}

/**
 * An "Active Funded Trader" counts ONLY when a referred user holds at least one ACTIVE purchased Funded Challenge account.
 * Free/demo registrations ($0), pending/failed orders, or self-funded-only accounts do NOT count toward Funded Challenge tier limits.
 */
export function isUserActiveFunded(
  user: {
    id: string;
    email?: string;
    fullName?: string;
    latestPurchase?: ReferredPurchaseItem;
    purchases?: ReferredPurchaseItem[];
  },
  purchasesList?: Array<any>,
  referralsList?: ReferralRecord[]
): boolean {
  const allPurchases = resolveReferredUserPurchases(user, purchasesList, referralsList);
  return allPurchases.some(
    (p) =>
      Number(p.amount) > 0 &&
      isFundedChallengeItem(p) &&
      isPurchaseOrAccountActive(p.status)
  );
}

/**
 * Counts unique referred users who hold at least one active purchased Funded Challenge Account.
 */
export function countActiveFundedReferrals(params: {
  sponsorId: string;
  usersList?: UserAccount[];
  purchasesList?: Array<any>;
  referralsList?: ReferralRecord[];
  networkTree?: ReferredUser[];
}): number {
  const tree =
    params.networkTree ||
    buildReferredNetworkTree({
      sponsorId: params.sponsorId,
      usersList: params.usersList,
      purchasesList: params.purchasesList,
      referralsList: params.referralsList,
    });

  return tree.filter((node) => isUserActiveFunded(node, params.purchasesList, params.referralsList)).length;
}

/**
 * Determines whether a sponsor has unlocked the VIP Tier (>= 1,000 Active Funded Referrals).
 */
export function getSponsorAffiliateTier(params: {
  sponsorId: string;
  usersList?: UserAccount[];
  purchasesList?: Array<any>;
  referralsList?: ReferralRecord[];
  activeCountOverride?: number;
}): {
  tier: 'basic' | 'vip';
  activeFundedCount: number;
  vipThreshold: number;
  remainingToVip: number;
  vipProgressPercent: number;
  isVipUnlocked: boolean;
  milestoneRewardAmount: number;
} {
  const vipThreshold = VIP_ACTIVE_TRADERS_THRESHOLD;
  const activeFundedCount =
    typeof params.activeCountOverride === 'number'
      ? params.activeCountOverride
      : countActiveFundedReferrals({
          sponsorId: params.sponsorId,
          usersList: params.usersList,
          purchasesList: params.purchasesList,
          referralsList: params.referralsList,
        });

  const isVipUnlocked = activeFundedCount >= vipThreshold;
  const tier: 'basic' | 'vip' = isVipUnlocked ? 'vip' : 'basic';
  const remainingToVip = Math.max(0, vipThreshold - activeFundedCount);
  const vipProgressPercent = Math.min(100, Number(((activeFundedCount / vipThreshold) * 100).toFixed(1)));

  return {
    tier,
    activeFundedCount,
    vipThreshold,
    remainingToVip,
    vipProgressPercent,
    isVipUnlocked,
    milestoneRewardAmount: VIP_MILESTONE_REWARD_AMOUNT,
  };
}

/**
 * Registers a new user account upon Sign Up and attributes them to their Level 1 sponsor
 * using the explicit referralCode or the 30-day stored referral cookie.
 * Captures the sponsor's affiliate tier (basic vs vip) at registration time to enforce
 * strict Historical Rate Isolation.
 */
export function registerNewUserAccount(params: {
  name: string;
  email: string;
  password?: string;
  referralCodeInput?: string | null;
  users?: UserAccount[];
  existingUsers?: UserAccount[];
}): {
  newUser: UserAccount;
  sponsor?: UserAccount;
  uplineChain: {
    level1?: UserAccount;
    level2?: UserAccount;
    level3?: UserAccount;
  };
  updatedUsers: UserAccount[];
} {
  const users = [...(params.users || params.existingUsers || loadAffiliateUsers())];
  const effectiveRefCode = (params.referralCodeInput || getStoredReferralCode() || '').trim().toUpperCase();

  let sponsor: UserAccount | undefined;
  if (effectiveRefCode) {
    sponsor = users.find((u) => String(u.referralCode || '').toUpperCase() === effectiveRefCode);
    // Ensure cookie is synced with the effective referral code
    storeReferralCode(effectiveRefCode);
  }

  const uplineChain = resolve3TierUplineChain(effectiveRefCode, users);

  // Check if user already exists by email
  const existing = users.find((u) => String(u.email || '').toLowerCase() === params.email.trim().toLowerCase());
  if (existing) {
    if (!existing.referredBy && sponsor && sponsor.id !== existing.id) {
      existing.referredBy = sponsor.id;
      if (!existing.registeredTier && sponsor) {
        const sponsorTier = getSponsorAffiliateTier({ sponsorId: sponsor.id, usersList: users });
        existing.registeredTier = sponsorTier.isVipUnlocked ? 'vip' : 'basic';
      }
      saveAffiliateUsers(users);
    }
    return { newUser: existing, sponsor, uplineChain, updatedUsers: users };
  }

  const sponsorTierInfo = sponsor ? getSponsorAffiliateTier({ sponsorId: sponsor.id, usersList: users }) : null;
  const registeredTier: 'basic' | 'vip' = sponsorTierInfo?.isVipUnlocked ? 'vip' : 'basic';

  const cleanPrefix = params.name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 5) || 'TRDR';
  const newUser: UserAccount = {
    id: `usr_bft_${Date.now().toString().slice(-5)}`,
    name: params.name.trim(),
    email: params.email.trim(),
    password: params.password,
    referralCode: `BFT-${cleanPrefix}${Math.floor(10 + Math.random() * 89)}`,
    referredBy: sponsor?.id,
    registeredTier,
    createdAt: new Date().toISOString(),
  };

  users.push(newUser);
  saveAffiliateUsers(users);

  return { newUser, sponsor, uplineChain, updatedUsers: users };
}

/**
 * Awards a direct referral withdrawal commission (8% for Basic, 10% for VIP) when a referred trader processes a payout.
 * Enforces historical rate isolation: referrals registered during Basic tier earn at 8%; referrals registered after VIP earn at 10%.
 */
export function processWithdrawalCommission(params: {
  traderUserId: string;
  traderName: string;
  traderEmail: string;
  withdrawalAmount: number;
  users?: UserAccount[];
  existingReferrals?: ReferralRecord[];
}): {
  commissionRecord?: ReferralRecord;
  allReferrals: ReferralRecord[];
} {
  const users = params.users || loadAffiliateUsers();
  const referrals = [...(params.existingReferrals || loadAffiliateReferrals())];

  const trader = users.find((u) => u.id === params.traderUserId);
  const referrerId = trader?.referredBy;
  if (!referrerId) {
    return { allReferrals: referrals };
  }
  const sponsor = users.find((u) => u.id === referrerId);

  if (!sponsor || sponsor.id === params.traderUserId) {
    return { allReferrals: referrals };
  }

  // Determine rate based on trader's registration tier (Historical Rate Isolation)
  const isVipReferral = trader?.registeredTier === 'vip';
  const bonusRate = isVipReferral ? VIP_TIER_RATES.WITHDRAWAL_ROYALTY : BASIC_TIER_RATES.WITHDRAWAL_ROYALTY;
  const bonusPercentLabel = (bonusRate * 100).toFixed(0);
  const commissionAmount = Number((params.withdrawalAmount * bonusRate).toFixed(2));

  const record: ReferralRecord = {
    id: `REF-WD-${Date.now().toString().slice(-5)}`,
    referrerId: sponsor.id,
    referredUserId: params.traderUserId,
    referredUserName: params.traderName,
    referredUserEmail: maskEmail(params.traderEmail),
    level: 1,
    commissionType: 'withdrawal',
    packageTier: 'instant',
    packageName: `Profit Payout Royalty (${bonusPercentLabel}% of $${params.withdrawalAmount.toFixed(0)} Withdrawal)`,
    packagePrice: params.withdrawalAmount,
    commissionRate: bonusRate,
    commissionAmount,
    affiliateTier: isVipReferral ? 'vip' : 'basic',
    status: 'paid',
    createdAt: new Date().toISOString(),
  };

  referrals.unshift(record);
  saveAffiliateReferrals(referrals);

  return {
    commissionRecord: record,
    allReferrals: referrals,
  };
}

/**
 * Calculates and awards 3-tier multi-level commissions upon verified package payment.
 *
 * Level 1: Direct Referrer (17%)
 * Level 2: Parent of Direct Referrer (5%)
 * Level 3: Grandparent of Direct Referrer (2%)
 *
 * Enforces strict fraud prevention: Self-referrals are rejected.
 */
export interface AffiliateUserPurchaseRecord {
  id?: string;
  accountId?: string;
  userId: string;
  userEmail?: string;
  userName?: string;
  packageName: string;
  packageSku: string;
  amount: number;
  createdAt: string;
}

const AFFILIATE_PURCHASES_STORAGE_KEY = 'bft_affiliate_funded_accounts_v2';

/**
 * Formats any raw package name or SKU into the clean canonical display format
 * expected by the Full Referred Network Tree table (e.g. "$25K Funded Challenge").
 */
export function formatPurchasedPackageLabel(
  rawName?: string | null,
  rawSku?: string | null,
  fallbackAmount?: number | null
): string {
  const name = String(rawName || '').trim();
  const sku = String(rawSku || '').trim().toUpperCase();
  const combined = `${name} ${sku}`.trim();

  if (!combined) return 'No Purchase';

  // Ignore withdrawal bonus descriptions when resolving package purchases
  if (/payout bonus|withdrawal|royalty/i.test(name)) {
    return 'No Purchase';
  }

  // Strip "Level X Commission: " prefix if present
  const cleanedName = name.replace(/^Level\s*\d+\s*Commission:\s*/i, '').trim();

  // Extract account size (e.g. $25,000, $25K, 50K, $100,000)
  let sizeLabel = '';
  const kMatch = combined.match(/\$?\b(5|10|25|50|100|200)\s*[kK]\b/);
  const fullNumMatch = combined.match(/\$?\b(5,000|10,000|25,000|50,000|100,000|200,000|5000|10000|25000|50000|100000|200000)\b/);

  if (kMatch) {
    sizeLabel = `$${kMatch[1]}K`;
  } else if (fullNumMatch) {
    const numeric = Number(fullNumMatch[1].replace(/,/g, ''));
    if (numeric >= 1000) {
      sizeLabel = `$${Math.round(numeric / 1000)}K`;
    }
  } else if (fallbackAmount && fallbackAmount > 0) {
    // Infer standard BFT package size from price if size isn't in the string
    const amt = Math.round(Number(fallbackAmount));
    if (amt === 49 || amt === 59 || amt === 83 || amt === 139) sizeLabel = '$5K';
    else if (amt === 89 || amt === 99 || amt === 107 || amt === 149 || amt === 179 || amt === 249) sizeLabel = '$10K';
    else if (amt === 189 || amt === 199 || amt === 239 || amt === 250 || amt === 299 || amt === 399 || amt === 499) sizeLabel = '$25K';
    else if (amt === 279 || amt === 289 || amt === 329 || amt === 349 || amt === 719 || amt === 899 || amt === 1199) sizeLabel = '$50K';
    else if (amt === 469 || amt === 549 || amt === 599 || amt === 999 || amt === 1559 || amt === 2599) sizeLabel = '$100K';
    else if (amt === 2699 || amt === 4499) sizeLabel = '$200K';
  }

  // Determine package tier label
  let tierLabel = '';
  if (/self[-\s]*funded|personal\s*live|bft-self/i.test(combined)) {
    tierLabel = 'Self-Funded Live';
  } else if (/challenge|funded|bft-fc/i.test(combined)) {
    tierLabel = 'Direct Live Funded';
  }

  if (sizeLabel && tierLabel) {
    return `${sizeLabel} ${tierLabel}`;
  }
  if (tierLabel) {
    return tierLabel;
  }
  if (cleanedName) {
    return cleanedName;
  }
  return sku || 'Funded Package';
}

/**
 * Formats the exact purchase amount paid by a referred user (e.g., "$250" or "$250.50", or "$0" if no purchase).
 */
export function formatPurchaseAmountDisplay(amount?: number | null): string {
  const num = Number(amount || 0);
  if (!Number.isFinite(num) || num <= 0) return '$0';
  return Number.isInteger(num) ? `$${num}` : `$${num.toFixed(2)}`;
}

export const INITIAL_USER_PURCHASES: AffiliateUserPurchaseRecord[] = [];
let memoryAffiliateUserPurchases: AffiliateUserPurchaseRecord[] = [];

export function loadAffiliateUserPurchases(): AffiliateUserPurchaseRecord[] {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(AFFILIATE_PURCHASES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.filter(
            (p: any) =>
              p &&
              !LEGACY_DEMO_USER_IDS.has(p.userId) &&
              !LEGACY_DEMO_USER_IDS.has(p.user_id) &&
              p.userId !== 'usr_bft_001'
          );
        }
      }
      return [];
    }
  } catch {
    // ignore
  }
  return memoryAffiliateUserPurchases;
}

export function saveAffiliateUserPurchases(records: AffiliateUserPurchaseRecord[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AFFILIATE_PURCHASES_STORAGE_KEY, JSON.stringify(records));
      return;
    }
  } catch {
    // ignore
  }
  memoryAffiliateUserPurchases = [...records];
}

export function recordAffiliateUserPurchase(params: {
  id?: string;
  accountId?: string;
  userId: string;
  userEmail?: string;
  userName?: string;
  packageName: string;
  packageSku?: string;
  amount: number;
}): AffiliateUserPurchaseRecord[] {
  const existing = [...loadAffiliateUserPurchases()];
  const formattedName = formatPurchasedPackageLabel(params.packageName, params.packageSku, params.amount);
  const newId =
    params.id ||
    `AFFPUR-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const newRec: AffiliateUserPurchaseRecord = {
    id: newId,
    accountId: params.accountId,
    userId: params.userId,
    userEmail: params.userEmail,
    userName: params.userName,
    packageName: formattedName !== 'No Purchase' ? formattedName : params.packageName,
    packageSku: params.packageSku || 'BFT-PKG',
    amount: Number(params.amount || 0),
    createdAt: new Date().toISOString(),
  };
  // Append new purchases for the same user instead of overwriting previous accounts;
  // only replace if the exact purchase ID or exact linked accountId already exists.
  const filtered = existing.filter((p) => {
    if (params.id && p.id && p.id === params.id) return false;
    if (params.accountId && p.accountId && p.accountId === params.accountId) return false;
    return true;
  });
  const updated = [newRec, ...filtered];
  saveAffiliateUserPurchases(updated);
  return updated;
}

export function process3TierCommissions(params: {
  buyerUserId: string;
  buyerName: string;
  buyerEmail: string;
  packageTier: ChallengeTier;
  packageName: string;
  packagePrice: number;
  packageSku?: string;
  referralCodeUsed?: string | null;
  users?: UserAccount[];
  existingReferrals?: ReferralRecord[];
}): ProcessCommissionsResult {
  const {
    buyerUserId,
    buyerName,
    buyerEmail,
    packageTier,
    packageName,
    packagePrice,
    packageSku,
    referralCodeUsed,
  } = params;

  const cleanDisplayPkgName =
    formatPurchasedPackageLabel(packageName, packageSku, packagePrice) !== 'No Purchase'
      ? formatPurchasedPackageLabel(packageName, packageSku, packagePrice)
      : packageName;

  const users = [...(params.users || loadAffiliateUsers())];
  const referrals = [...(params.existingReferrals || loadAffiliateReferrals())];
  const newReferrals: ReferralRecord[] = [];

  // Ensure buyer user exists or is registered (match by ID or email)
  let buyer =
    users.find((u) => u.id === buyerUserId) ||
    (buyerEmail ? users.find((u) => String(u.email || '').toLowerCase() === buyerEmail.trim().toLowerCase()) : undefined);

  if (!buyer) {
    // Check if referral code was used to find parent
    let parentId: string | undefined = undefined;
    if (referralCodeUsed) {
      const parent = users.find(
        (u) => String(u.referralCode || '').toUpperCase() === referralCodeUsed.toUpperCase()
      );
      if (parent && parent.id !== buyerUserId) {
        parentId = parent.id;
      }
    }
    buyer = {
      id: buyerUserId,
      name: buyerName,
      email: buyerEmail,
      referralCode: `BFT-${buyerName.replace(/\s+/g, '').toUpperCase().slice(0, 5)}${Math.floor(10 + Math.random() * 89)}`,
      referredBy: parentId,
      createdAt: new Date().toISOString(),
    };
    users.push(buyer);
  } else if (!buyer.referredBy && referralCodeUsed) {
    // Assign parent if not already set and not self-referral
    const parent = users.find(
      (u) => String(u.referralCode || '').toUpperCase() === referralCodeUsed.toUpperCase()
    );
    if (parent && parent.id !== buyer.id) {
      buyer.referredBy = parent.id;
    }
  }

  // Record the buyer's package purchase so the Full Referred Network Tree immediately reflects it
  recordAffiliateUserPurchase({
    userId: buyer.id,
    userEmail: buyer.email,
    userName: buyer.name,
    packageName: cleanDisplayPkgName,
    packageSku: packageSku || `BFT-${packageTier.toUpperCase()}`,
    amount: packagePrice,
  });

  // Determine applicable rates based on buyer's registered tier (Historical Rate Isolation)
  // Referrals registered during the Basic tier continue earning at Basic rates (10%/5%/2%).
  // Only new referrals joined after achieving VIP status earn VIP rates (15%/8%/5%).
  const isVipReferral = buyer.registeredTier === 'vip';
  const effectiveTier: 'basic' | 'vip' = isVipReferral ? 'vip' : 'basic';
  const rates = isVipReferral ? VIP_TIER_RATES : BASIC_TIER_RATES;

  // 1. Level 1 Referrer (Direct: 10% Basic or 15% VIP)
  if (buyer.referredBy) {
    const l1Referrer = users.find((u) => u.id === buyer?.referredBy);
    if (l1Referrer && l1Referrer.id !== buyer.id) {
      const l1Amount = Number((packagePrice * rates.LEVEL_1).toFixed(2));
      const refL1: ReferralRecord = {
        id: `REF-${Date.now()}-L1`,
        referrerId: l1Referrer.id,
        referredUserId: buyer.id,
        referredUserName: buyer.name || buyer.fullName || 'Trader',
        referredUserEmail: maskEmail(buyer.email || ''),
        level: 1,
        commissionType: 'package',
        packageTier,
        packageName: cleanDisplayPkgName,
        packagePrice,
        commissionRate: rates.LEVEL_1,
        commissionAmount: l1Amount,
        affiliateTier: effectiveTier,
        status: 'paid',
        createdAt: new Date().toISOString(),
      };
      newReferrals.push(refL1);
      referrals.unshift(refL1);

      // 2. Level 2 Referrer (Parent of L1: 5% Basic or 8% VIP)
      if (l1Referrer.referredBy) {
        const l2Referrer = users.find((u) => u.id === l1Referrer.referredBy);
        if (l2Referrer && l2Referrer.id !== buyer.id) {
          const l2Amount = Number((packagePrice * rates.LEVEL_2).toFixed(2));
          const refL2: ReferralRecord = {
            id: `REF-${Date.now()}-L2`,
            referrerId: l2Referrer.id,
            referredUserId: buyer.id,
            referredUserName: buyer.name || buyer.fullName || 'Trader',
            referredUserEmail: maskEmail(buyer.email || ''),
            level: 2,
            commissionType: 'package',
            packageTier,
            packageName: cleanDisplayPkgName,
            packagePrice,
            commissionRate: rates.LEVEL_2,
            commissionAmount: l2Amount,
            affiliateTier: effectiveTier,
            status: 'paid',
            createdAt: new Date().toISOString(),
          };
          newReferrals.push(refL2);
          referrals.unshift(refL2);

          // 3. Level 3 Referrer (Parent of L2: 2% Basic or 5% VIP)
          if (l2Referrer.referredBy) {
            const l3Referrer = users.find((u) => u.id === l2Referrer.referredBy);
            if (l3Referrer && l3Referrer.id !== buyer.id) {
              const l3Amount = Number((packagePrice * rates.LEVEL_3).toFixed(2));
              const refL3: ReferralRecord = {
                id: `REF-${Date.now()}-L3`,
                referrerId: l3Referrer.id,
                referredUserId: buyer.id,
                referredUserName: buyer.name || buyer.fullName || 'Trader',
                referredUserEmail: maskEmail(buyer.email || ''),
                level: 3,
                commissionType: 'package',
                packageTier,
                packageName: cleanDisplayPkgName,
                packagePrice,
                commissionRate: rates.LEVEL_3,
                commissionAmount: l3Amount,
                affiliateTier: effectiveTier,
                status: 'paid',
                createdAt: new Date().toISOString(),
              };
              newReferrals.push(refL3);
              referrals.unshift(refL3);
            }
          }
        }
      }
    }
  }

  saveAffiliateUsers(users);
  saveAffiliateReferrals(referrals);

  return {
    newReferrals,
    allReferrals: referrals,
    updatedUsers: users,
  };
}

/**
 * Resolves ALL distinct package purchases / accounts for a referred user across:
 * 1) Direct purchase records (`funded_accounts` / `AffiliateUserPurchaseRecord`)
 * 2) Pre-populated `purchases` or `latestPurchase` on the node
 * 3) Commission ledger entries (`ReferralRecord[]` where `referredUserId === user.id` and `commissionType !== 'withdrawal'`)
 */
export function resolveReferredUserPurchases(
  user: {
    id: string;
    fullName?: string;
    email?: string;
    latestPurchase?: ReferredPurchaseItem;
    purchases?: ReferredPurchaseItem[];
  },
  purchasesList?: Array<any>,
  referralsList?: ReferralRecord[]
): ReferredPurchaseItem[] {
  const purchases = purchasesList || loadAffiliateUserPurchases();
  const referrals = referralsList || loadAffiliateReferrals();

  const items: ReferredPurchaseItem[] = [];
  const seenKeys = new Set<string>();
  let directPurchaseEndIdx = 0;

  const pushUnique = (item: ReferredPurchaseItem, sourceKind: 'purchase' | 'node' | 'commission') => {
    const amt = Number(item.amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) return;

    const cleanAccId = item.accountId ? String(item.accountId).trim() : '';
    const cleanId = item.id ? String(item.id).trim() : '';
    const isSyntheticAccountFallback = cleanId.startsWith('TA-');

    // Never duplicate the exact same purchase/deposit record ID
    if (cleanId && items.some((x) => x.id && x.id === cleanId)) return;

    // For synthetic trading_accounts fallback items (`TA-...`), skip only if that accountId is already represented
    if (isSyntheticAccountFallback && cleanAccId && items.some((x) => x.accountId && x.accountId === cleanAccId)) {
      return;
    }

    // If we already have a synthetic `TA-` item for cleanAccId and a real purchase row arrives with the same accountId,
    // upgrade/replace the synthetic row cleanly rather than showing duplicates.
    if (!isSyntheticAccountFallback && cleanAccId) {
      const syntheticIdx = items.findIndex(
        (x) => x.id && x.id.startsWith('TA-') && x.accountId === cleanAccId
      );
      if (syntheticIdx !== -1) {
        items[syntheticIdx] = {
          ...item,
          status: item.status || items[syntheticIdx].status || 'active',
        };
        if (cleanId) seenKeys.add(`id:${cleanId}`);
        return;
      }
    }

    if (sourceKind === 'commission') {
      const keyNoTs = `${item.name}|${amt}`;
      const commKey = `comm|${keyNoTs}|${item.createdAt ? String(item.createdAt).slice(0, 16) : ''}`;
      if (seenKeys.has(commKey)) return;
      seenKeys.add(commKey);
    } else if (sourceKind === 'node') {
      // Only skip if node item has NO distinct id and NO distinct accountId AND already matches direct purchases
      if (!cleanId && !cleanAccId) {
        const matchedFromDirectPurchases = items
          .slice(0, directPurchaseEndIdx)
          .some((x) => x.name === item.name && Math.abs(x.amount - amt) < 0.01);
        if (matchedFromDirectPurchases) {
          return;
        }
      }
    }

    if (cleanId) seenKeys.add(`id:${cleanId}`);
    items.push(item);
  };

  // 1. Direct purchase / deposit / trading_account rows
  for (const p of purchases) {
    if (!p) continue;
    const pUserId = String(p.userId || p.user_id || '').trim();
    const pEmail = String(p.userEmail || p.user_email || p.email || '').trim().toLowerCase();
    const matchesUser =
      (pUserId && pUserId === user.id) ||
      (user.email && pEmail && pEmail === user.email.trim().toLowerCase());
    if (!matchesUser) continue;

    const amount = Number(p.package_amount ?? p.amount ?? p.price ?? 0);
    const rawName = p.packageName || p.package_name || p.name || 'Challenge Package';
    const rawSku = p.packageSku || p.package_sku || p.sku || 'BFT-PKG';
    const formattedLabel = formatPurchasedPackageLabel(rawName, rawSku, amount);
    if (formattedLabel === 'No Purchase' && /payout bonus|withdrawal/i.test(String(rawName))) continue;

    pushUnique(
      {
        id: p.id ? String(p.id) : undefined,
        accountId: p.account_id || p.accountId ? String(p.account_id || p.accountId) : null,
        name: formattedLabel !== 'No Purchase' ? formattedLabel : rawName,
        sku: rawSku,
        amount,
        accountType: p.account_type || p.accountType,
        status: p.status ? String(p.status) : 'completed',
        createdAt: p.created_at || p.createdAt,
      },
      'purchase'
    );
  }

  directPurchaseEndIdx = items.length;

  // 2. Pre-populated node.purchases / node.latestPurchase
  if (Array.isArray(user.purchases)) {
    for (const np of user.purchases) {
      if (!np || Number(np.amount) <= 0) continue;
      const formattedLabel = formatPurchasedPackageLabel(np.name, np.sku, np.amount);
      pushUnique(
        {
          id: np.id,
          accountId: np.accountId || null,
          name: formattedLabel !== 'No Purchase' ? formattedLabel : np.name,
          sku: np.sku || 'BFT-PKG',
          amount: Number(np.amount),
          accountType: np.accountType,
          status: np.status ? String(np.status) : 'completed',
          createdAt: np.createdAt,
        },
        'node'
      );
    }
  }
  if (items.length === 0 && user.latestPurchase && Number(user.latestPurchase.amount) > 0) {
    const formattedLabel = formatPurchasedPackageLabel(
      user.latestPurchase.name,
      user.latestPurchase.sku,
      user.latestPurchase.amount
    );
    pushUnique(
      {
        id: user.latestPurchase.id,
        accountId: user.latestPurchase.accountId || null,
        name: formattedLabel !== 'No Purchase' ? formattedLabel : user.latestPurchase.name,
        sku: user.latestPurchase.sku || 'BFT-PKG',
        amount: Number(user.latestPurchase.amount),
        accountType: user.latestPurchase.accountType,
        status: user.latestPurchase.status ? String(user.latestPurchase.status) : 'completed',
        createdAt: user.latestPurchase.createdAt,
      },
      'node'
    );
  }

  // 3. Commission ledger fallback if no direct purchases were found yet
  if (items.length === 0) {
    for (const r of referrals) {
      if (
        r.commissionType !== 'withdrawal' &&
        r.sourceType !== 'withdrawal' &&
        Number(r.packagePrice) > 0 &&
        isPurchaseOrAccountActive(r.status) &&
        (r.referredUserId === user.id ||
          (user.fullName &&
            r.referredUserName &&
            r.referredUserName.trim().toLowerCase() === user.fullName.trim().toLowerCase()))
      ) {
        const formattedLabel = formatPurchasedPackageLabel(
          r.packageName || r.packagePurchased,
          r.packageTier,
          r.packagePrice
        );
        pushUnique(
          {
            id: r.id,
            accountId: null,
            name: formattedLabel !== 'No Purchase' ? formattedLabel : (r.packageName || 'Challenge Package'),
            sku: r.packageTier ? `BFT-${String(r.packageTier).toUpperCase()}` : 'BFT-PKG',
            amount: Number(r.packagePrice),
            status: 'completed',
            createdAt: r.createdAt || r.date,
          },
          'commission'
        );
      }
    }
  }

  return items;
}

/**
 * Resolves the latest package purchase for a referred user from all available sources.
 */
export function resolveReferredUserPurchase(
  user: {
    id: string;
    fullName?: string;
    email?: string;
    latestPurchase?: ReferredPurchaseItem;
    purchases?: ReferredPurchaseItem[];
  },
  purchasesList?: Array<any>,
  referralsList?: ReferralRecord[]
): ReferredPurchaseItem | undefined {
  const all = resolveReferredUserPurchases(user, purchasesList, referralsList);
  return all[0];
}

/**
 * Builds the complete 3-tier ReferredUser[] network tree (L1, L2, L3) for a sponsor,
 * merging nodes from Supabase/backend/local users and preserving ALL purchased accounts/wallets per trader.
 */
export function buildReferredNetworkTree(params: {
  sponsorId: string;
  externalNodes?: ReferredUser[];
  usersList?: UserAccount[];
  purchasesList?: Array<any>;
  referralsList?: ReferralRecord[];
}): ReferredUser[] {
  const { sponsorId, externalNodes = [], usersList, purchasesList, referralsList } = params;
  const users = usersList || loadAffiliateUsers();
  const referrals = referralsList || loadAffiliateReferrals();
  const purchases = [...(purchasesList || []), ...loadAffiliateUserPurchases()];

  const nodeMap = new Map<string, ReferredUser>();

  const enrichNodeFlags = (
    baseNode: ReferredUser,
    allPurchases: ReferredPurchaseItem[]
  ): ReferredUser => {
    const activePurchases = allPurchases.filter(
      (p) => Number(p.amount) > 0 && isPurchaseOrAccountActive(p.status)
    );
    const hasActiveFunded = activePurchases.some((p) => isFundedChallengeItem(p));
    const selfDepositSum = Number(
      activePurchases
        .filter((p) => isSelfFundedAccountOrDeposit(p))
        .reduce((s, p) => s + Number(p.amount || 0), 0)
        .toFixed(2)
    );
    const hasActiveSelfCapitalDeposit =
      selfDepositSum > 0 ||
      Boolean(baseNode.hasActiveSelfCapitalDeposit) ||
      Number(baseNode.selfCapitalDepositAmount || 0) > 0;

    const totalPurchaseAmount = Number(
      allPurchases.reduce((s, p) => s + Number(p.amount || 0), 0).toFixed(2)
    );
    const accountCount = Math.max(allPurchases.length, Number(baseNode.accountCount || 0));

    return {
      ...baseNode,
      hasPurchased: activePurchases.length > 0,
      hasActiveFunded,
      hasActiveSelfCapitalDeposit,
      selfCapitalDepositAmount:
        selfDepositSum > 0 ? selfDepositSum : Number(baseNode.selfCapitalDepositAmount || 0),
      latestPurchase: allPurchases[0],
      purchases: allPurchases,
      accountCount,
      totalPurchaseAmount:
        totalPurchaseAmount > 0 ? totalPurchaseAmount : Number(baseNode.totalPurchaseAmount || 0),
    };
  };

  // 1. Add external nodes (from Supabase or backend API)
  for (const ext of externalNodes) {
    if (!ext || !ext.id) continue;
    const allPurchases = resolveReferredUserPurchases(ext, purchases, referrals);
    nodeMap.set(
      ext.id,
      enrichNodeFlags(
        {
          ...ext,
          id: ext.id,
          fullName: ext.fullName || 'Trader',
          level: ext.level,
        },
        allPurchases
      )
    );
  }

  // 2. Traverse local 3-tier user tree strictly for sponsorId (no mock user fallbacks)
  const effectiveSponsorIds = new Set<string>([sponsorId]);

  const l1Users = users.filter((u) => u.referredBy && effectiveSponsorIds.has(u.referredBy));
  const l1Ids = new Set(l1Users.map((u) => u.id));
  const l2Users = users.filter((u) => u.referredBy && l1Ids.has(u.referredBy));
  const l2Ids = new Set(l2Users.map((u) => u.id));
  const l3Users = users.filter((u) => u.referredBy && l2Ids.has(u.referredBy));

  const addLocalUser = (u: UserAccount, level: 1 | 2 | 3) => {
    const existing = nodeMap.get(u.id);
    const allPurchases = resolveReferredUserPurchases(
      {
        id: u.id,
        fullName: u.name,
        email: u.email,
        latestPurchase: existing?.latestPurchase,
        purchases: existing?.purchases,
      },
      purchases,
      referrals
    );
    nodeMap.set(
      u.id,
      enrichNodeFlags(
        {
          ...(existing || {}),
          id: u.id,
          fullName: existing?.fullName && existing.fullName !== 'Trader' ? existing.fullName : u.name,
          email: existing?.email || u.email,
          level: existing?.level || level,
        },
        allPurchases
      )
    );
  };

  if (externalNodes.length === 0 || effectiveSponsorIds.has(sponsorId)) {
    for (const u of l1Users) addLocalUser(u, 1);
    for (const u of l2Users) addLocalUser(u, 2);
    for (const u of l3Users) addLocalUser(u, 3);
  }

  // 3. Also ensure any user who generated a commission for this sponsor in `referrals` is present in the network tree
  for (const r of referrals) {
    if (effectiveSponsorIds.has(r.referrerId) && r.referredUserId && !nodeMap.has(r.referredUserId)) {
      const level = (r.level === 1 || r.level === 2 || r.level === 3 ? r.level : 1) as 1 | 2 | 3;
      const node: ReferredUser = {
        id: r.referredUserId,
        fullName: r.referredUserName || `Trader ${r.referredUserId.slice(0, 6)}`,
        level,
      };
      const allPurchases = resolveReferredUserPurchases(node, purchases, referrals);
      nodeMap.set(node.id, enrichNodeFlags(node, allPurchases));
    }
  }

  return Array.from(nodeMap.values()).sort((a, b) => a.level - b.level);
}

/**
 * Merges and deduplicates commission records across multiple sources (local state, Supabase, backend API)
 * and normalizes package names and tier rates (10% L1, 5% L2, 2% L3, 8% Payout Bonus).
 */
export function mergeCommissionLedgers(params: {
  sponsorIds: string[];
  localReferrals?: ReferralRecord[];
  supabaseReferrals?: ReferralRecord[];
  backendReferrals?: ReferralRecord[];
}): ReferralRecord[] {
  const validSponsorIds = new Set(params.sponsorIds.filter(Boolean));
  const combined = [
    ...(params.supabaseReferrals || []),
    ...(params.backendReferrals || []),
    ...(params.localReferrals || []),
  ];

  const seenKeys = new Set<string>();
  const result: ReferralRecord[] = [];

  for (const item of combined) {
    if (!item) continue;
    // Strictly match sponsor ID (no mock usr_bft_001 fallback records)
    const matchesSponsor =
      validSponsorIds.size === 0 ||
      validSponsorIds.has(item.referrerId);
    if (!matchesSponsor) continue;

    const isTurnoverLabel =
      String(item.packageName || '').toLowerCase().includes('turnover') ||
      String(item.packageName || '').toLowerCase().includes('self-capital') ||
      String(item.packageName || '').toLowerCase().includes('self capital') ||
      String(item.commissionType || '').toLowerCase() === 'turnover';

    const cleanPkgName =
      item.commissionType === 'withdrawal' || isTurnoverLabel
        ? item.packageName
        : formatPurchasedPackageLabel(item.packageName, item.packageTier, item.packagePrice) !== 'No Purchase'
        ? formatPurchasedPackageLabel(item.packageName, item.packageTier, item.packagePrice)
        : item.packageName;

    const isVip =
      item.affiliateTier === 'vip' ||
      item.commissionRate === VIP_TIER_RATES.LEVEL_1 ||
      (item.level === 2 && item.commissionRate === VIP_TIER_RATES.LEVEL_2) ||
      (item.level === 3 && item.commissionRate === VIP_TIER_RATES.LEVEL_3) ||
      (item.commissionType === 'withdrawal' && item.commissionRate === VIP_TIER_RATES.WITHDRAWAL_ROYALTY);

    const rates = isVip ? VIP_TIER_RATES : BASIC_TIER_RATES;

    const expectedRate =
      item.commissionType === 'withdrawal'
        ? rates.WITHDRAWAL_ROYALTY
        : item.level === 1
        ? rates.LEVEL_1
        : item.level === 2
        ? rates.LEVEL_2
        : rates.LEVEL_3;

    const normalizedAmount =
      item.commissionAmount > 0
        ? Number(item.commissionAmount.toFixed(2))
        : Number((Number(item.packagePrice || 0) * expectedRate).toFixed(2));

    const dedupKey = `${item.referredUserId}-${item.level}-${item.commissionType}-${Number(item.packagePrice).toFixed(2)}-${normalizedAmount.toFixed(2)}`;
    if (seenKeys.has(item.id) || seenKeys.has(dedupKey)) continue;
    seenKeys.add(item.id);
    seenKeys.add(dedupKey);

    result.push({
      ...item,
      packageName: cleanPkgName,
      commissionRate: item.commissionRate || expectedRate,
      commissionAmount: normalizedAmount,
      affiliateTier: isVip ? 'vip' : 'basic',
    });
  }

  return result.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

const MILESTONE_CLAIMED_KEY = 'bft_affiliate_milestone_claimed_v1';

export function isMilestoneRewardClaimed(userId: string): boolean {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(`${MILESTONE_CLAIMED_KEY}_${userId}`) === 'true';
    }
  } catch {}
  return false;
}

export function claimVipMilestoneReward(params: {
  userId: string;
  userName?: string;
  userEmail?: string;
  referrals?: ReferralRecord[];
  activeCountOverride?: number;
}): { success: boolean; error?: string; rewardRecord?: ReferralRecord } {
  const { userId, userName = 'Affiliate VIP', userEmail = '', activeCountOverride } = params;
  if (isMilestoneRewardClaimed(userId)) {
    return {
      success: false,
      error: 'The $10,000 Milestone Cash Reward has already been claimed for this account.',
    };
  }
  const tierInfo = getSponsorAffiliateTier({ sponsorId: userId, activeCountOverride });
  if (!tierInfo.isVipUnlocked) {
    return {
      success: false,
      error: `VIP status requires 1,000 active funded referrals. You currently have ${tierInfo.activeFundedCount} active funded traders (${tierInfo.remainingToVip} more required).`,
    };
  }

  const rewardRecord: ReferralRecord = {
    id: `REF-MILESTONE-${Date.now()}`,
    referrerId: userId,
    referredUserId: userId,
    referredUserName: userName,
    referredUserEmail: userEmail,
    level: 1,
    commissionType: 'package',
    packageTier: 'instant',
    packageName: '$10,000 VIP Milestone Cash Reward (1,000 Active Funded Traders Achieved)',
    packagePrice: VIP_MILESTONE_REWARD_AMOUNT,
    commissionRate: 1.0,
    commissionAmount: VIP_MILESTONE_REWARD_AMOUNT,
    affiliateTier: 'vip',
    status: 'paid',
    createdAt: new Date().toISOString(),
  };

  const referrals = [...(params.referrals || loadAffiliateReferrals())];
  referrals.unshift(rewardRecord);
  saveAffiliateReferrals(referrals);

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${MILESTONE_CLAIMED_KEY}_${userId}`, 'true');
    }
  } catch {}

  return { success: true, rewardRecord };
}

/**
 * Calculates aggregated stats for the current user across all 3 tiers with Basic vs. VIP tiers.
 */
export function calculateAffiliateStats(
  userId: string,
  referralsList?: ReferralRecord[],
  payoutsList?: AffiliatePayout[],
  usersList?: UserAccount[],
  purchasesList?: Array<any>,
  activeCountOverride?: number
): AffiliateStats {
  const allRefs = referralsList || loadAffiliateReferrals();
  const referrals = allRefs.filter((r) => r.referrerId === userId);
  const payouts = (payoutsList || loadAffiliatePayouts()).filter((p) => p.userId === userId);

  let lifetimeEarnings = 0;
  let pendingCommission = 0;

  let l1Count = 0;
  let l1Earnings = 0;
  let l2Count = 0;
  let l2Earnings = 0;
  let l3Count = 0;
  let l3Earnings = 0;
  let withdrawalEarnings = 0;

  for (const ref of referrals) {
    if (ref.status === 'paid') {
      lifetimeEarnings += ref.commissionAmount;
    } else {
      pendingCommission += ref.commissionAmount;
    }

    if (ref.commissionType === 'withdrawal') {
      withdrawalEarnings += ref.commissionAmount;
    }

    if (ref.level === 1) {
      l1Count += 1;
      l1Earnings += ref.commissionAmount;
    } else if (ref.level === 2) {
      l2Count += 1;
      l2Earnings += ref.commissionAmount;
    } else if (ref.level === 3) {
      l3Count += 1;
      l3Earnings += ref.commissionAmount;
    }
  }

  // Deduct completed or processing payouts from available balance
  const totalPaidOut = payouts
    .filter((p) => p.status === 'completed' || p.status === 'processing')
    .reduce((sum, p) => sum + p.amount, 0);

  const availableBalance = Math.max(0, Number((lifetimeEarnings - totalPaidOut).toFixed(2)));

  const tierInfo = getSponsorAffiliateTier({
    sponsorId: userId,
    usersList,
    purchasesList,
    referralsList: allRefs,
    activeCountOverride,
  });

  return {
    totalEarnings: Number(lifetimeEarnings.toFixed(2)),
    availableBalance,
    withdrawnAmount: Number(totalPaidOut.toFixed(2)),
    lifetimeEarnings: Number(lifetimeEarnings.toFixed(2)),
    pendingCommission: Number(pendingCommission.toFixed(2)),
    totalReferralsCount: referrals.length,
    activeTradersCount: tierInfo.activeFundedCount,
    activeFundedCount: tierInfo.activeFundedCount,
    vipThreshold: tierInfo.vipThreshold,
    vipProgressPercent: tierInfo.vipProgressPercent,
    remainingToVip: tierInfo.remainingToVip,
    affiliateTier: tierInfo.tier,
    currentTier: String(tierInfo.tier || '').toUpperCase() === 'VIP' ? 'vip' : 'basic',
    isVipUnlocked: tierInfo.isVipUnlocked,
    milestoneRewardAmount: tierInfo.milestoneRewardAmount,
    milestoneBonusEarned: tierInfo.milestoneRewardAmount,
    milestoneProgressPercent: tierInfo.vipProgressPercent,
    milestoneClaimed: isMilestoneRewardClaimed(userId),
    level1Count: l1Count,
    level1Earnings: Number(l1Earnings.toFixed(2)),
    level2Count: l2Count,
    level2Earnings: Number(l2Earnings.toFixed(2)),
    level3Count: l3Count,
    level3Earnings: Number(l3Earnings.toFixed(2)),
    withdrawalBonusEarnings: Number(withdrawalEarnings.toFixed(2)),
    withdrawalEarnings: Number(withdrawalEarnings.toFixed(2)),
  };
}

export const AFFILIATE_MIN_WITHDRAWAL = 100;
export const AFFILIATE_MIN_ACTIVE_TRADERS = 15;
export const COUNTRY_MANAGER_REFERRALS_GUIDELINE = 200;
export const FRIDAY_ONLY_WITHDRAWAL_NOTICE = 'Withdrawals are only available on Fridays.';

export interface AffiliateWithdrawalEligibility {
  isFriday: boolean;
  isMinTradersMet: boolean;
  isMinAmountMet: boolean;
  isSufficientBalance: boolean;
  canSubmit: boolean;
  activeTradersCount: number;
  minActiveTraders: number;
  minWithdrawal: number;
  fridayNotice: string | null;
  tradersWarning: string | null;
  amountError: string | null;
  blockingReason: string | null;
}

/**
 * Counts unique referred traders who hold an active Funded Challenge OR an active Self-Capital Deposit.
 * Empty ($0) registrations and pending/failed orders never count.
 */
export function countCombinedActiveReferrals(networkNodes: ReferredUser[] = []): number {
  const uniqueIds = new Set<string>();
  for (const node of networkNodes) {
    if (!node || !node.id) continue;
    const purchases =
      Array.isArray(node.purchases) && node.purchases.length > 0
        ? node.purchases
        : node.latestPurchase
        ? [node.latestPurchase]
        : [];
    const hasAnyActivePurchase = purchases.some(
      (p) => Number(p?.amount || 0) > 0 && isPurchaseOrAccountActive(p?.status)
    );
    if (
      Boolean(node.hasActiveFunded) ||
      Boolean(node.hasActiveSelfCapitalDeposit) ||
      hasAnyActivePurchase
    ) {
      uniqueIds.add(String(node.id));
    }
  }
  return uniqueIds.size;
}

/**
 * Evaluates all strict Affiliate Withdrawal rules:
 * 1. Friday-only schedule (now.getDay() === 5)
 * 2. Minimum 15 active trading referrals (combined Funded Challenge OR Self-Funded active deposits)
 * 3. Minimum $100.00 withdrawal amount and sufficient available balance
 */
export function evaluateAffiliateWithdrawalEligibility(params: {
  amount: number;
  availableBalance: number;
  activeTradersCount: number;
  now?: Date;
}): AffiliateWithdrawalEligibility {
  const now = params.now instanceof Date ? params.now : new Date();
  const safeAmount = Number(params.amount) || 0;
  const safeBalance = Math.max(0, Number(params.availableBalance) || 0);
  const safeActiveCount = Math.max(0, Math.floor(Number(params.activeTradersCount) || 0));

  const isFriday = now.getDay() === 5;
  const isMinTradersMet = safeActiveCount >= AFFILIATE_MIN_ACTIVE_TRADERS;
  const isMinAmountMet = safeAmount >= AFFILIATE_MIN_WITHDRAWAL;
  const isSufficientBalance =
    safeBalance >= AFFILIATE_MIN_WITHDRAWAL && safeAmount <= safeBalance;

  const fridayNotice = isFriday ? null : FRIDAY_ONLY_WITHDRAWAL_NOTICE;
  const tradersWarning = isMinTradersMet
    ? null
    : `Minimum ${AFFILIATE_MIN_ACTIVE_TRADERS} active trading referrals required (currently ${safeActiveCount}/${AFFILIATE_MIN_ACTIVE_TRADERS} combined across Funded Challenges & Self-Funded active deposits).`;

  let amountError: string | null = null;
  if (safeBalance < AFFILIATE_MIN_WITHDRAWAL) {
    amountError = `Minimum withdrawal threshold is $${AFFILIATE_MIN_WITHDRAWAL}.00 (available balance: $${safeBalance.toFixed(2)}).`;
  } else if (!isMinAmountMet) {
    amountError = `Minimum withdrawal amount is $${AFFILIATE_MIN_WITHDRAWAL}.00.`;
  } else if (safeAmount > safeBalance) {
    amountError = `Amount exceeds your available balance ($${safeBalance.toFixed(2)}).`;
  }

  const blockingReason = tradersWarning || fridayNotice || amountError || null;
  const canSubmit = isFriday && isMinTradersMet && isMinAmountMet && isSufficientBalance;

  return {
    isFriday,
    isMinTradersMet,
    isMinAmountMet,
    isSufficientBalance,
    canSubmit,
    activeTradersCount: safeActiveCount,
    minActiveTraders: AFFILIATE_MIN_ACTIVE_TRADERS,
    minWithdrawal: AFFILIATE_MIN_WITHDRAWAL,
    fridayNotice,
    tradersWarning,
    amountError,
    blockingReason,
  };
}

/**
 * Creates an affiliate payout request enforcing:
 * - Minimum $100.00 threshold
 * - Minimum 15 combined active trading referrals
 * - Friday-only withdrawal window
 */
export function requestAffiliatePayout(params: {
  userId: string;
  amount: number;
  method: 'USDT (TRC-20)' | 'Bank Transfer';
  details: string;
  payouts?: AffiliatePayout[];
  referrals?: ReferralRecord[];
  activeTradersCount?: number;
  now?: Date;
}): { success: boolean; error?: string; payout?: AffiliatePayout; updatedPayouts?: AffiliatePayout[] } {
  const { userId, amount, method, details } = params;
  const stats = calculateAffiliateStats(userId, params.referrals, params.payouts);
  const resolvedActiveCount =
    typeof params.activeTradersCount === 'number'
      ? Math.max(0, Math.floor(params.activeTradersCount))
      : stats.activeFundedCount;

  const eligibility = evaluateAffiliateWithdrawalEligibility({
    amount,
    availableBalance: stats.availableBalance,
    activeTradersCount: resolvedActiveCount,
    now: params.now,
  });

  if (eligibility.tradersWarning) {
    return { success: false, error: eligibility.tradersWarning };
  }

  if (!eligibility.isFriday) {
    return { success: false, error: FRIDAY_ONLY_WITHDRAWAL_NOTICE };
  }

  if (!eligibility.isMinAmountMet) {
    return { success: false, error: `Minimum payout threshold is $${AFFILIATE_MIN_WITHDRAWAL}.00` };
  }

  if (!details || details.trim().length < 5) {
    return { success: false, error: 'Valid payment destination details are required' };
  }

  if (amount > stats.availableBalance) {
    return {
      success: false,
      error: `Insufficient available balance. You have $${stats.availableBalance.toFixed(2)} available.`,
    };
  }

  const payouts = [...(params.payouts || loadAffiliatePayouts())];
  const newPayout: AffiliatePayout = {
    id: `AFF-PAY-${Date.now().toString().slice(-6)}`,
    userId,
    amount: Number(amount.toFixed(2)),
    method,
    walletAddress: details.trim(),
    network: method,
    details: details.trim(),
    status: 'completed', // Auto-completed via fast TRC-20 contract
    requestedAt: (params.now || new Date()).toISOString(),
    processedAt: (params.now || new Date()).toISOString(),
    txHash: method === 'USDT (TRC-20)' ? generateSampleTxHash() : undefined,
  };

  payouts.unshift(newPayout);
  saveAffiliatePayouts(payouts);

  return {
    success: true,
    payout: newPayout,
    updatedPayouts: payouts,
  };
}

function maskEmail(email: string): string {
  if (!email || !email.includes('@')) return email;
  const [user, domain] = email.split('@');
  if (user.length <= 2) return `${user}***@${domain}`;
  return `${user[0]}***${user[user.length - 1]}@${domain}`;
}

function generateSampleTxHash(): string {
  const chars = '0123456789abcdef';
  let hash = '';
  for (let i = 0; i < 44; i++) {
    hash += chars[Math.floor(Math.random() * chars.length)];
  }
  return hash;
}

// ============================================================================
// 8. SELF-FUNDED TURNOVER COMMISSION & QUOTEX-STYLE REFERRAL DETAILS ENGINE
// ============================================================================

/**
 * Determines the Self-Funded Turnover commission rate for a specific referred trader:
 * - First 200 referred traders (traderIndex 1 to 200): 5% (0.05) of trading turnover
 * - After 200 completed traders (from the 201st trader onwards, traderIndex >= 201): 7% (0.07) of trading turnover
 */
export function getSelfFundedTurnoverRateForTraderIndex(
  traderIndex1Based: number,
  completedTradersCount?: number
): number {
  const safeIndex = Math.max(1, Math.floor(Number(traderIndex1Based) || 1));
  if (safeIndex > SELF_FUNDED_TURNOVER_THRESHOLD) {
    return SELF_FUNDED_TURNOVER_UPGRADED_RATE;
  }
  if (
    typeof completedTradersCount === 'number' &&
    completedTradersCount > SELF_FUNDED_TURNOVER_THRESHOLD &&
    safeIndex > SELF_FUNDED_TURNOVER_THRESHOLD
  ) {
    return SELF_FUNDED_TURNOVER_UPGRADED_RATE;
  }
  return SELF_FUNDED_TURNOVER_BASIC_RATE;
}

/**
 * Calculates the turnover commission earned from a specific referred trader based on the 5% / 7% tier rules.
 */
export function calculateReferralTurnoverCommission(
  totalTradeTurnover: number,
  traderIndex1Based: number,
  completedTradersCount?: number
): {
  rate: number;
  ratePercent: number;
  commissionEarned: number;
  isUpgradedTier: boolean;
  tierLabel: '5% Tier (1–200)' | '7% Tier (201+)';
} {
  const safeTurnover = Math.max(0, Number(totalTradeTurnover) || 0);
  const rate = getSelfFundedTurnoverRateForTraderIndex(traderIndex1Based, completedTradersCount);
  const ratePercent = Math.round(rate * 100);
  const commissionEarned = Number((safeTurnover * rate).toFixed(2));
  const isUpgradedTier = rate >= SELF_FUNDED_TURNOVER_UPGRADED_RATE;
  return {
    rate,
    ratePercent,
    commissionEarned,
    isUpgradedTier,
    tierLabel: isUpgradedTier ? '7% Tier (201+)' : '5% Tier (1–200)',
  };
}

/**
 * Computes the affiliate's progress toward unlocking the 7% Self-Funded Turnover tier
 * Strictly counts ONLY referrals who have an Active Self-Capital Deposit (never empty signups).
 */
export function getSelfFundedTurnoverTierStatus(
  activeDepositedCount: number,
  totalRegisteredReferrals?: number
): {
  completedTradersCount: number;
  activeDepositedCount: number;
  totalRegisteredReferrals: number;
  threshold: number;
  currentRate: number;
  currentRatePercent: number;
  nextRatePercent: number;
  is7PercentUnlocked: boolean;
  remainingToUpgrade: number;
  progressPercent: number;
} {
  const safeCount = Math.max(0, Math.floor(Number(activeDepositedCount) || 0));
  const safeRegistered = Math.max(
    safeCount,
    Math.floor(Number(totalRegisteredReferrals ?? safeCount) || 0)
  );
  const is7PercentUnlocked = safeCount >= SELF_FUNDED_TURNOVER_THRESHOLD;
  const currentRate = is7PercentUnlocked
    ? SELF_FUNDED_TURNOVER_UPGRADED_RATE
    : SELF_FUNDED_TURNOVER_BASIC_RATE;
  const remainingToUpgrade = Math.max(0, SELF_FUNDED_TURNOVER_THRESHOLD - safeCount);
  const progressPercent = Math.min(
    100,
    Number(((safeCount / SELF_FUNDED_TURNOVER_THRESHOLD) * 100).toFixed(1))
  );

  return {
    completedTradersCount: safeCount,
    activeDepositedCount: safeCount,
    totalRegisteredReferrals: safeRegistered,
    threshold: SELF_FUNDED_TURNOVER_THRESHOLD,
    currentRate,
    currentRatePercent: Math.round(currentRate * 100),
    nextRatePercent: Math.round(SELF_FUNDED_TURNOVER_UPGRADED_RATE * 100),
    is7PercentUnlocked,
    remainingToUpgrade,
    progressPercent,
  };
}

/**
 * Normalizes a raw row from Supabase `affiliate_referral_details` (or backend/local referral sources)
 * into a clean `AffiliateReferralDetail` record with automatic 5% / 7% turnover commission calculation.
 * Strictly requires an Active Self-Capital Deposit to receive an active trader sequence index or 7% progression.
 */
export function normalizeAffiliateReferralDetailRow(
  row: Record<string, any>,
  index0Based: number = 0,
  activeDepositedTotalCount?: number
): AffiliateReferralDetail {
  const hasActiveSelfCapitalDeposit = isReferralActiveSelfCapitalDeposited(row);

  const rawExplicitIndex = Number(
    row.trader_index ?? row.traderIndex ?? row.referral_order ?? row.rank_index ?? 0
  );
  // Only active self-capital deposited traders earn a ranked position (1..200 = 5%, 201+ = 7%)
  const traderIndex = hasActiveSelfCapitalDeposit
    ? Number.isFinite(rawExplicitIndex) && rawExplicitIndex >= 1
      ? Math.floor(rawExplicitIndex)
      : index0Based + 1
    : 0;

  const referredUserId = String(
    row.referred_user_id ?? row.referredUserId ?? row.user_id ?? row.trader_id ?? row.id ?? `trd_${index0Based + 1}`
  ).trim();

  const referrerId = String(
    row.referrer_id ?? row.referrerId ?? row.sponsor_id ?? row.affiliate_id ?? row.referred_by ?? ''
  ).trim();

  const rawName = String(
    row.referral_name ??
      row.referralName ??
      row.referred_user_name ??
      row.full_name ??
      row.fullName ??
      row.trader_name ??
      row.name ??
      ''
  ).trim();

  const email = String(row.email ?? row.referred_user_email ?? '').trim() || undefined;
  const referralName =
    rawName ||
    (email
      ? email.split('@')[0]
      : traderIndex > 0
      ? `Trader #${String(traderIndex).padStart(3, '0')}`
      : `Registered User`);

  const rawCodeOrId = String(
    row.referral_code ??
      row.referralCodeOrId ??
      row.trader_code ??
      row.display_id ??
      ''
  ).trim();

  const shortCleanId = referredUserId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase();
  const referralCodeOrId =
    rawCodeOrId || (shortCleanId ? `UID-${shortCleanId}` : `UID-${100000 + index0Based + 1}`);

  const accountBalance = Math.max(
    0,
    Number(
      Number(
        row.account_balance ??
          row.accountBalance ??
          row.live_balance ??
          row.self_balance ??
          row.current_balance ??
          row.balance ??
          0
      ).toFixed(2)
    ) || 0
  );

  const bonusAmount = Math.max(
    0,
    Number(
      Number(
        row.bonus_amount ??
          row.bonusAmount ??
          row.active_bonus ??
          row.deposit_bonus ??
          row.bonus ??
          0
      ).toFixed(2)
    ) || 0
  );

  const totalTradeTurnover = Math.max(
    0,
    Number(
      Number(
        row.total_trade_turnover ??
          row.totalTradeTurnover ??
          row.trade_turnover ??
          row.trading_turnover ??
          row.total_turnover ??
          row.turnover ??
          row.total_volume ??
          0
      ).toFixed(2)
    ) || 0
  );

  // Automatically calculate turnover commission based strictly on active self-deposited trader rank
  const calc = hasActiveSelfCapitalDeposit
    ? calculateReferralTurnoverCommission(
        totalTradeTurnover,
        traderIndex,
        activeDepositedTotalCount
      )
    : {
        rate: SELF_FUNDED_TURNOVER_BASIC_RATE,
        ratePercent: 5,
        commissionEarned: 0,
        isUpgradedTier: false,
        tierLabel: '5% Tier (1–200)' as const,
      };

  const dbCommission = Number(
    row.commission_earned ?? row.commissionEarned ?? row.turnover_commission ?? 0
  );
  const commissionEarned = !hasActiveSelfCapitalDeposit
    ? 0
    : totalTradeTurnover > 0
    ? calc.commissionEarned
    : Math.max(0, Number(dbCommission.toFixed(2)) || 0);

  const challengeCommissionEarned = Math.max(
    0,
    Number(
      Number(row.challenge_commission_earned ?? row.challengeCommissionEarned ?? 0).toFixed(2)
    ) || 0
  );

  const purchasedAccounts = Array.isArray(row.purchasedAccounts)
    ? row.purchasedAccounts
    : Array.isArray(row.purchased_accounts)
    ? row.purchased_accounts
    : undefined;

  const selfDepositFromAccts = Array.isArray(purchasedAccounts)
    ? Number(
        purchasedAccounts
          .filter(
            (a: any) =>
              isSelfFundedAccountOrDeposit(a) &&
              Number(a.amount ?? 0) > 0 &&
              isPurchaseOrAccountActive(a.status)
          )
          .reduce((s: number, a: any) => s + Number(a.amount || 0), 0)
          .toFixed(2)
      )
    : 0;

  const selfCapitalDepositAmount = Math.max(
    0,
    Number(
      row.selfCapitalDepositAmount ??
        row.self_capital_deposit ??
        row.selfCapitalDeposit ??
        selfDepositFromAccts ??
        0
    ) || (hasActiveSelfCapitalDeposit ? accountBalance : 0)
  );

  const hasActiveFundedChallenge = Boolean(
    row.hasActiveFundedChallenge ??
      row.has_active_funded_challenge ??
      (Array.isArray(purchasedAccounts) &&
        purchasedAccounts.some(
          (a: any) =>
            Number(a.amount ?? 0) > 0 &&
            isFundedChallengeItem(a) &&
            isPurchaseOrAccountActive(a.status)
        ))
  );

  const hasPendingSelfDeposit =
    !hasActiveSelfCapitalDeposit &&
    Array.isArray(purchasedAccounts) &&
    purchasedAccounts.some(
      (a: any) =>
        isSelfFundedAccountOrDeposit(a) &&
        String(a.status || '').toLowerCase() === 'pending'
    );

  const joinedAt = String(
    row.joined_at ?? row.joinedAt ?? row.created_at ?? row.createdAt ?? new Date().toISOString()
  );

  const statusRaw = String(row.status ?? '').trim().toLowerCase();
  const status = hasActiveSelfCapitalDeposit
    ? totalTradeTurnover > 0 || statusRaw === 'completed'
      ? 'completed'
      : 'active'
    : hasPendingSelfDeposit || statusRaw === 'pending'
    ? 'pending'
    : 'registered';

  const derivedAccountType: 'self_funded' | 'funded' | 'dual' =
    hasActiveSelfCapitalDeposit && hasActiveFundedChallenge
      ? 'dual'
      : hasActiveFundedChallenge && !hasActiveSelfCapitalDeposit
      ? 'funded'
      : (row.account_type ?? row.accountType ?? 'self_funded');

  return {
    id: String(row.id ?? `ARD-${referredUserId}-${traderIndex || index0Based + 1}`),
    referrerId,
    referredUserId,
    referralName,
    referralCodeOrId,
    email,
    traderIndex,
    accountBalance,
    bonusAmount,
    totalTradeTurnover,
    turnoverCommissionRate: calc.rate,
    commissionEarned,
    challengeCommissionEarned,
    accountType: derivedAccountType,
    hasActiveSelfCapitalDeposit,
    selfCapitalDepositAmount,
    hasActiveFundedChallenge,
    accountCount:
      Number(row.account_count ?? row.accountCount ?? 0) ||
      (Array.isArray(purchasedAccounts) ? purchasedAccounts.length : 0),
    purchasedAccounts,
    status,
    joinedAt,
  };
}

/**
 * Computes aggregated Self-Funded Turnover summary metrics with strict separation between
 * Total Registered Referrals vs Active Self-Capital Deposited Accounts.
 */
export function computeSelfFundedSummary(
  details: AffiliateReferralDetail[]
): {
  totalRegisteredReferrals: number;
  activeDepositedCount: number;
  completedCount: number;
  totalBalance: number;
  totalBonus: number;
  totalTurnover: number;
  totalTurnoverCommission: number;
  tierStatus: ReturnType<typeof getSelfFundedTurnoverTierStatus>;
} {
  const totalRegisteredReferrals = details.length;
  const activeDepositedCount = details.filter(
    (d) => d.hasActiveSelfCapitalDeposit === true
  ).length;
  const totalBalance = details.reduce((s, r) => s + Number(r.accountBalance || 0), 0);
  const totalBonus = details.reduce((s, r) => s + Number(r.bonusAmount || 0), 0);
  const totalTurnover = details.reduce((s, r) => s + Number(r.totalTradeTurnover || 0), 0);
  const totalTurnoverCommission = details.reduce(
    (s, r) => s + Number(r.commissionEarned || 0),
    0
  );
  const tierStatus = getSelfFundedTurnoverTierStatus(
    activeDepositedCount,
    totalRegisteredReferrals
  );

  return {
    totalRegisteredReferrals,
    activeDepositedCount,
    completedCount: activeDepositedCount,
    totalBalance: Number(totalBalance.toFixed(2)),
    totalBonus: Number(totalBonus.toFixed(2)),
    totalTurnover: Number(totalTurnover.toFixed(2)),
    totalTurnoverCommission: Number(totalTurnoverCommission.toFixed(2)),
    tierStatus,
  };
}

/**
 * Merges `affiliate_referral_details` rows with any referred network users & commission records
 * so every referred user appears in the Quotex-style Detailed Referral Table with accurate
 * Active Self-Capital Deposit qualification, Live Account Balance, Bonus Amount, Turnover, and 5%/7% Commission.
 */
export function buildDetailedReferralList(params: {
  sponsorId: string;
  rawDetailRows?: Array<Record<string, any>>;
  networkNodes?: ReferredUser[];
  referralsList?: ReferralRecord[];
  completedTradersOverride?: number;
}): AffiliateReferralDetail[] {
  const {
    sponsorId,
    rawDetailRows = [],
    networkNodes = [],
    referralsList = [],
    completedTradersOverride,
  } = params;

  const byUserId = new Map<string, Record<string, any>>();

  // 1. Seed from `affiliate_referral_details` rows first (authoritative)
  for (const row of rawDetailRows) {
    if (!row) continue;
    const uid = String(
      row.referred_user_id ?? row.referredUserId ?? row.user_id ?? row.trader_id ?? row.id ?? ''
    ).trim();
    if (!uid) continue;
    byUserId.set(uid, { ...row, referred_user_id: uid });
  }

  // 2. Enrich or add direct/network referred users from `networkNodes`
  for (const node of networkNodes) {
    if (!node || !node.id) continue;
    const existing = byUserId.get(node.id);
    const nodePurchases =
      Array.isArray(node.purchases) && node.purchases.length > 0
        ? node.purchases
        : node.latestPurchase
        ? [node.latestPurchase]
        : [];
    const nodeAcctCount = Math.max(Number(node.accountCount || 0), nodePurchases.length);
    const derivedBalance = Number(
      (node as any).accountBalance ?? (node as any).selfBalance ?? 0
    );
    const derivedBonus = Number((node as any).bonusAmount ?? 0);
    const derivedTurnover = Number(
      (node as any).totalTradeTurnover ?? (node as any).totalVolume ?? 0
    );

    const activeSelfDepositAmount = Number(
      nodePurchases
        .filter(
          (p) =>
            isSelfFundedAccountOrDeposit(p) &&
            Number(p.amount) > 0 &&
            isPurchaseOrAccountActive(p.status)
        )
        .reduce((s, p) => s + Number(p.amount || 0), 0)
        .toFixed(2)
    );
    const nodeHasActiveSelfDeposit =
      Boolean(node.hasActiveSelfCapitalDeposit) ||
      activeSelfDepositAmount > 0 ||
      Number(node.selfCapitalDepositAmount || 0) > 0;
    const nodeHasActiveFunded =
      Boolean(node.hasActiveFunded) ||
      nodePurchases.some(
        (p) =>
          Number(p.amount) > 0 &&
          isFundedChallengeItem(p) &&
          isPurchaseOrAccountActive(p.status)
      );

    if (!existing) {
      byUserId.set(node.id, {
        referred_user_id: node.id,
        referrer_id: sponsorId,
        referral_name: node.fullName || 'Trader',
        email: node.email,
        account_balance: derivedBalance,
        bonus_amount: derivedBonus,
        total_trade_turnover: derivedTurnover,
        self_capital_deposit:
          activeSelfDepositAmount > 0
            ? activeSelfDepositAmount
            : Number(node.selfCapitalDepositAmount || 0),
        has_active_self_capital_deposit: nodeHasActiveSelfDeposit,
        has_active_funded_challenge: nodeHasActiveFunded,
        account_type:
          nodeHasActiveSelfDeposit && nodeHasActiveFunded
            ? 'dual'
            : nodeHasActiveFunded
            ? 'funded'
            : 'self_funded',
        account_count: nodeAcctCount,
        purchased_accounts: nodePurchases,
        status: nodeHasActiveSelfDeposit
          ? derivedTurnover > 0
            ? 'completed'
            : 'active'
          : 'registered',
        joined_at: node.joinedDate || new Date().toISOString(),
      });
    } else {
      if (!existing.referral_name && node.fullName) {
        existing.referral_name = node.fullName;
      }
      if (!existing.email && node.email) {
        existing.email = node.email;
      }
      existing.account_count = Math.max(
        Number(existing.account_count || 0),
        nodeAcctCount
      );
      if (
        !Array.isArray(existing.purchased_accounts) ||
        nodePurchases.length > existing.purchased_accounts.length
      ) {
        existing.purchased_accounts = nodePurchases;
      }
      if (nodeHasActiveSelfDeposit) {
        existing.has_active_self_capital_deposit = true;
        existing.self_capital_deposit = Math.max(
          Number(existing.self_capital_deposit || 0),
          activeSelfDepositAmount || Number(node.selfCapitalDepositAmount || 0)
        );
      }
      if (nodeHasActiveFunded) {
        existing.has_active_funded_challenge = true;
      }
    }
  }

  // 3. Also check `referralsList` for any direct referred traders not yet in the map
  for (const ref of referralsList) {
    if (!ref || !ref.referredUserId || ref.referredUserId === sponsorId) continue;
    if (ref.referrerId && sponsorId && ref.referrerId !== sponsorId) continue;
    const existing = byUserId.get(ref.referredUserId);
    if (!existing) {
      byUserId.set(ref.referredUserId, {
        referred_user_id: ref.referredUserId,
        referrer_id: sponsorId,
        referral_name: ref.referredUserName || 'Trader',
        email: ref.referredUserEmail,
        account_balance: 0,
        bonus_amount: 0,
        total_trade_turnover: 0,
        account_type: 'funded',
        has_active_funded_challenge:
          Number(ref.packagePrice || 0) > 0 && isPurchaseOrAccountActive(ref.status),
        has_active_self_capital_deposit: false,
        account_count: Number(ref.packagePrice || 0) > 0 ? 1 : 0,
        challenge_commission_earned: Number(ref.commissionAmount || 0),
        status: 'registered',
        joined_at: ref.createdAt || ref.date || new Date().toISOString(),
      });
    } else {
      existing.challenge_commission_earned =
        Number(existing.challenge_commission_earned || 0) + Number(ref.commissionAmount || 0);
    }
  }

  const combinedRows = Array.from(byUserId.values());

  // Assign sequential active traderIndex ONLY to referrals who have an Active Self-Capital Deposit
  let activeRankCursor = 0;
  const enrichedWithActiveFlag = combinedRows.map((row) => {
    const isActiveDeposited = isReferralActiveSelfCapitalDeposited(row);
    const explicitIndex = Number(
      row.trader_index ?? row.traderIndex ?? row.referral_order ?? row.rank_index ?? 0
    );
    let assignedIndex = 0;
    if (isActiveDeposited) {
      if (Number.isFinite(explicitIndex) && explicitIndex >= 1) {
        assignedIndex = Math.floor(explicitIndex);
        activeRankCursor = Math.max(activeRankCursor, assignedIndex);
      } else {
        activeRankCursor += 1;
        assignedIndex = activeRankCursor;
      }
    }
    return {
      ...row,
      has_active_self_capital_deposit: isActiveDeposited,
      trader_index: assignedIndex,
    };
  });

  const activeDepositedCount =
    typeof completedTradersOverride === 'number'
      ? completedTradersOverride
      : enrichedWithActiveFlag.filter((r) => r.has_active_self_capital_deposit).length;

  return enrichedWithActiveFlag.map((row, idx) =>
    normalizeAffiliateReferralDetailRow(row, idx, activeDepositedCount)
  );
}

// ============================================================================
// 9. SOCIAL MEDIA SUBMISSION LOCK & COUNTRY MANAGER APPLICATION VALIDATORS
// ============================================================================

export const AFFILIATE_SOCIAL_PLATFORMS = [
  'YouTube',
  'Telegram',
  'TikTok',
  'Instagram',
  'X (Twitter)',
  'Facebook',
  'Discord / Community',
  'Website / Blog',
] as const;

export function normalizeSocialLinksList(links: Array<string | null | undefined> | string): string[] {
  const rawList = Array.isArray(links)
    ? links
    : String(links || '')
        .split(/[\n,]+/)
        .map((s) => s.trim());
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(clean);
    }
  }
  return deduped;
}

export function validateAffiliateSocialSubmission(params: {
  platformType: string;
  links: Array<string | null | undefined>;
  alreadyLocked?: boolean;
}): {
  valid: boolean;
  error?: string;
  platformType: string;
  socialLinks: string[];
} {
  if (params.alreadyLocked) {
    return {
      valid: false,
      error: 'Your affiliate marketing profile is already Verified & Locked and cannot be edited.',
      platformType: String(params.platformType || '').trim(),
      socialLinks: [],
    };
  }
  const platformType = String(params.platformType || '').trim();
  if (!platformType) {
    return {
      valid: false,
      error: 'Please select your primary Social Media / Marketing Platform.',
      platformType: '',
      socialLinks: [],
    };
  }
  const socialLinks = normalizeSocialLinksList(params.links);
  if (socialLinks.length === 0) {
    return {
      valid: false,
      error: 'Please enter at least one Group, Page, or Channel link.',
      platformType,
      socialLinks: [],
    };
  }
  for (const link of socialLinks) {
    if (link.length < 4 || (!link.includes('.') && !link.startsWith('@') && !link.startsWith('http'))) {
      return {
        valid: false,
        error: `Please provide a valid link or channel URL (invalid entry: "${link}").`,
        platformType,
        socialLinks: [],
      };
    }
  }
  return {
    valid: true,
    platformType,
    socialLinks,
  };
}

export function validateCountryManagerApplication(params: {
  fullName: string;
  targetCountry: string;
  telegramHandle: string;
  estimatedAudienceSize: string | number;
  marketingStrategy: string;
  socialLinks: Array<string | null | undefined> | string;
}): {
  valid: boolean;
  error?: string;
  normalized?: {
    fullName: string;
    targetCountry: string;
    telegramHandle: string;
    estimatedAudienceSize: string;
    marketingStrategy: string;
    socialLinks: string[];
  };
} {
  const fullName = String(params.fullName || '').trim();
  const targetCountry = String(params.targetCountry || '').trim();
  const rawTelegram = String(params.telegramHandle || '').trim();
  const telegramHandle = rawTelegram
    ? rawTelegram.startsWith('@')
      ? rawTelegram
      : `@${rawTelegram}`
    : '';
  const estimatedAudienceSize = String(params.estimatedAudienceSize ?? '').trim();
  const marketingStrategy = String(params.marketingStrategy || '').trim();
  const socialLinks = normalizeSocialLinksList(params.socialLinks);

  if (fullName.length < 2) {
    return { valid: false, error: 'Please enter your Full Name.' };
  }
  if (targetCountry.length < 2) {
    return { valid: false, error: 'Please enter your Target Country.' };
  }
  if (telegramHandle.length < 3) {
    return { valid: false, error: 'Please enter a valid Telegram Handle (e.g., @yourhandle).' };
  }
  if (!estimatedAudienceSize) {
    return { valid: false, error: 'Please specify your Estimated Audience / Community Size.' };
  }
  if (marketingStrategy.length < 15) {
    return {
      valid: false,
      error: 'Please provide a brief Marketing Strategy description (at least 15 characters).',
    };
  }
  if (socialLinks.length === 0) {
    return { valid: false, error: 'Please provide at least one relevant Social Link.' };
  }

  return {
    valid: true,
    normalized: {
      fullName,
      targetCountry,
      telegramHandle,
      estimatedAudienceSize,
      marketingStrategy,
      socialLinks,
    },
  };
}



