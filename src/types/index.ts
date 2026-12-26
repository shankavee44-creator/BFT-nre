export type ChallengeTier = 'funded-challenge' | 'demo' | 'personal' | string;
export type AccountSize = 5000 | 10000 | 25000 | 50000 | 100000 | 200000 | number;
export type PromoCodeType = 'NONE' | 'SPOOKY40' | 'BFT40' | string | null;
export type BinaryOptionDirection = 'CALL' | 'PUT';
export type KYCDocumentType = 'id_card' | 'passport' | 'driving_license' | string;
export type WithdrawalPaymentMethod = 'crypto_trc20' | 'crypto_bep20' | 'binance_pay' | 'bank_transfer' | string;
export type RuleViolationLog = any;
export type ReferralLevel = 1 | 2 | 3 | number;
export type KYCStatus = 'unverified' | 'pending' | 'verified' | 'rejected' | string;

export interface EvaluationPackage {
  id?: string;
  tier: ChallengeTier;
  tierName: string;
  size: AccountSize;
  price: number;
  originalPrice?: number;
  dailyLossLimitPercent?: number;
  maxOverallLossPercent?: number;
  profitTargetPhase1Percent?: number;
  profitTargetPhase2Percent?: number;
  profitSplitPercent?: number;
  minTradingDays?: number;
  dailyWithdrawalsFee?: number;
  dailyWithdrawalsUnlocked?: boolean;
  promoCodeApplied?: PromoCodeType;
  sku?: string;
  profitTarget?: number;
  step2Target?: number;
  maxDailyDrawdown?: number;
  maxOverallLoss?: number;
  maxRiskPerTradePercent?: number;
  profitDaysRequirement?: number;
  minProfitableDayPercent?: number;
  minTradingDaysText?: string;
  payoutSplit?: number;
  upgradedPayoutSplit?: number;
  leverage?: string;
  unlimitedTime?: boolean;
  refundOnFirstPayout?: boolean;
  resetCourtesyDiscount?: number;
  withdrawalFrequency?: 'WEEKLY' | 'DAILY';
  [key: string]: any;
}

export type AccountTierBadge = 'LIVE' | 'DEMO' | 'CHALLENGE' | 'REAL_FUNDED';
export type AccountBadgeColor = 'green' | 'yellow' | 'red' | 'purple';

export interface TradingAccount {
  id: string;
  supabaseAccountId?: string;
  userId?: string;
  user_id?: string;
  userEmail?: string;
  loginId: string;
  passwordHash: string;
  tier: ChallengeTier;
  accountType?: string;
  accountCategory?: 'prop' | 'personal_live' | 'demo' | string;
  account_category?: string;
  account_tier?: AccountTierBadge;
  badge_color?: AccountBadgeColor;
  tierName: string;
  size: number;
  initialBalance: number;
  depositedCapital?: number;
  currentBalance: number;
  startingDayEquity: number;
  equity: number;
  dailyLossLimitPercent: number;
  maxOverallLossPercent: number;
  maxRiskPerTradePercent?: number;
  profitTargetPercent?: number;
  status: 'active' | 'breached' | 'passed' | 'passed_phase_1' | 'soft-breached' | 'hard-breached' | string;
  breachType?: 'none' | 'daily' | 'overall' | 'soft' | 'hard' | string;
  breachReason?: string;
  phase: 'phase_1' | 'phase_2' | 'funded' | 'demo' | 'personal_live' | string;
  tradingDaysCompleted: number;
  tradesCount: number;
  winRate: number;
  dailyWithdrawalsUnlocked?: boolean;
  withdrawalFrequency?: 'WEEKLY' | 'DAILY';
  isRealFunded?: boolean;
  is_real_funded?: boolean;
  principal_locked?: boolean;
  profit_split_percent?: number;
  certificate_unlocked?: boolean;
  passed_at?: string;
  firstWithdrawalCompleted?: boolean;
  monthsCompleted?: number;
  scalingActive?: boolean;
  certificateId?: string;
  bonusBalance?: number;
  bonus_balance?: number;
  totalTurnoverRequired?: number;
  total_turnover_required?: number;
  currentTurnover?: number;
  current_turnover?: number;
  createdDate: string;
  lastActiveDate: string;
  [key: string]: any;
}

export interface UserProfile {
  id: string;
  numeric_id?: string | number;
  numericId?: string | number;
  fullName: string;
  full_name?: string;
  email: string;
  phone?: string;
  country: string;
  timezone?: string;
  address?: string;
  dateOfBirth?: string;
  telegramHandle?: string;
  avatarUrl?: string;
  kycStatus: 'unverified' | 'pending' | 'verified' | 'rejected' | string;
  kycAutoVerified?: boolean;
  kyc_auto_verified?: boolean;
  kycDocumentType?: KYCDocumentType;
  kycDocumentNumber?: string;
  kycSubmittedAt?: string;
  kycVerifiedAt?: string;
  kycReviewedAt?: string;
  kycReviewedBy?: string;
  kycRejectionReason?: string;
  kycStorageProvider?: string;
  kycTimerEndsAt?: number;
  kycFrontFileName?: string;
  kycBackFileName?: string;
  kycSelfieFileName?: string;
  kycFrontUrl?: string;
  kycBackUrl?: string;
  kycSelfieUrl?: string;
  profileLocked?: boolean;
  isLoggedIn?: boolean;
  isAdmin?: boolean;
  role?: string;
  referralCode?: string;
  referredBy?: string | null;
  affiliateTier?: 'basic' | 'vip' | string;
  selfBalance?: number;
  self_balance?: number;
  self_capital_balance?: number;
  bonusBalance?: number;
  bonus_balance?: number;
  totalTurnoverRequired?: number;
  total_turnover_required?: number;
  currentTurnover?: number;
  current_turnover?: number;
  hasUsedBft100?: boolean;
  has_used_bft100?: boolean;
  demoBalance?: number;
  demo_balance?: number;
  fundedBalance?: number;
  funded_balance?: number;
  is_2fa_enabled?: boolean;
  totp_secret?: string;
  onboarding_completed?: boolean;
  onboardingCompleted?: boolean;
  affiliate_profile_locked?: boolean;
  affiliateProfileLocked?: boolean;
  social_platform_type?: string;
  social_platform_links?: string[];
  affiliate_social_platform?: string;
  affiliateSocialPlatform?: string;
  affiliate_social_links?: string[];
  affiliateSocialLinks?: string[];
  affiliate_social_submitted_at?: string;
  affiliateSocialSubmittedAt?: string;
  is_country_manager_applied?: boolean;
  country_manager_status?: string;
  createdAt?: string;
  [key: string]: any;
}

export interface UserAccount {
  id: string;
  fullName?: string;
  name?: string;
  email?: string;
  passwordHash?: string;
  country?: string;
  referralCode?: string;
  referredBy?: string | null;
  affiliateTier?: 'basic' | 'vip' | string;
  createdAt?: string;
  [key: string]: any;
}

export interface BinaryTrade {
  id: string;
  accountId: string;
  accountTier?: string;
  accountCategory?: string;
  asset: string;
  direction: BinaryOptionDirection;
  strikePrice: number;
  closePrice?: number;
  settlementPrice?: number;
  exit_price?: number;
  rawClosePrice?: number;
  settlementAdjustmentReason?: string | null;
  investment: number;
  stakeFromSelf?: number;
  stakeFromBonus?: number;
  payoutPercentage: number;
  potentialPayout: number;
  payoutAmount?: number;
  pnl?: number;
  creditedAmount?: number;
  startTime: number;
  endTime: number;
  durationSeconds: number;
  status: 'active' | 'won' | 'lost' | 'tie' | 'cancelled' | string;
  isCopyTrade?: boolean;
  copySubscriptionId?: string;
  providerId?: string;
  providerName?: string;
  [key: string]: any;
}

export interface AssetInfo {
  symbol: string;
  name: string;
  category: 'forex' | 'crypto' | 'commodities' | 'indices' | 'stocks' | string;
  basePrice: number;
  payoutPercentage?: number;
  volatility: number;
  decimals?: number;
  isOtc?: boolean;
  flag1?: string;
  flag2?: string;
  [key: string]: any;
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface TradeResultOverlayData {
  id: string;
  asset: string;
  direction: BinaryOptionDirection;
  investment: number;
  pnl?: number;
  creditedAmount?: number;
  status?: 'won' | 'lost' | 'tie';
  strikePrice: number;
  closePrice: number;
  rawClosePrice?: number;
  settlementAdjustmentReason?: string | null;
  timestamp?: number;
  isWin?: boolean;
  isTie?: boolean;
  profitAmount?: number;
  payoutPercentage?: number;
  startTime?: number;
  endTime?: number;
  [key: string]: any;
}

export interface WithdrawalRequest {
  id: string;
  accountId: string;
  userId?: string;
  amount: number;
  grossAmount?: number;
  feeAmount?: number;
  netPayout?: number;
  profitShareRate?: number;
  method?: WithdrawalPaymentMethod;
  walletAddress?: string;
  network?: string;
  bankDetails?: {
    bankName?: string;
    accountName?: string;
    accountNumber?: string;
    swiftCode?: string;
    branchName?: string;
    [key: string]: any;
  };
  status: 'pending' | 'processing' | 'completed' | 'approved' | 'rejected' | 'declined' | string;
  requestedAt: string | number;
  processedAt?: string;
  txHash?: string;
  referenceNumber?: string;
  declineReason?: string;
  [key: string]: any;
}

export interface ReferralRecord {
  id: string;
  referrerId: string;
  referredUserId: string;
  referredUserName: string;
  referredUserEmail: string;
  level: 1 | 2 | 3 | number;
  sourceType?: 'purchase' | 'withdrawal' | 'deposit' | 'trade_activity' | string;
  packagePurchased?: string;
  packagePrice: number;
  commissionRate: number;
  commissionAmount: number;
  status: 'paid' | 'pending' | string;
  date?: string;
  timestamp?: number;
  [key: string]: any;
}

export interface ReferredPurchaseItem {
  id?: string;
  accountId?: string | null;
  name: string;
  sku?: string;
  amount: number;
  accountType?: string;
  status?: string;
  createdAt?: string;
}

export interface ReferredUser {
  id: string;
  fullName?: string;
  email?: string;
  country?: string;
  joinedDate?: string;
  level: 1 | 2 | 3 | number;
  hasPurchased?: boolean;
  hasActiveFunded?: boolean;
  hasActiveSelfCapitalDeposit?: boolean;
  selfCapitalDepositAmount?: number;
  totalVolume?: number;
  totalCommissionGenerated?: number;
  latestPurchase?: ReferredPurchaseItem;
  purchases?: ReferredPurchaseItem[];
  accountCount?: number;
  totalPurchaseAmount?: number;
  status?: 'active' | 'pending' | string;
  [key: string]: any;
}

export interface AffiliateReferralDetail {
  id: string;
  referrerId: string;
  referredUserId: string;
  referralName: string;
  referralCodeOrId: string;
  email?: string;
  traderIndex: number; // 1-based active self-funded trader sequence index (1-200 = 5%, 201+ = 7%, 0 = registered without active deposit)
  accountBalance: number; // Live account balance ($)
  bonusAmount: number; // Active bonus amount ($)
  totalTradeTurnover: number; // Cumulative trading turnover ($)
  turnoverCommissionRate: number; // 0.05 (first 200 active deposited traders) or 0.07 (201st+ trader)
  commissionEarned: number; // Automatically calculated from turnover * rate ($)
  challengeCommissionEarned?: number; // Any funded challenge purchase/withdrawal commission ($)
  accountType?: 'self_funded' | 'funded' | 'dual';
  hasActiveSelfCapitalDeposit?: boolean;
  selfCapitalDepositAmount?: number;
  hasActiveFundedChallenge?: boolean;
  accountCount?: number;
  purchasedAccounts?: ReferredPurchaseItem[];
  status: 'active' | 'completed' | 'pending' | 'registered' | string;
  joinedAt: string;
}

export interface AffiliatePayout {
  id: string;
  userId?: string;
  amount: number;
  walletAddress?: string;
  network?: string;
  method?: string;
  details?: any;
  status: 'completed' | 'pending' | 'processing' | 'rejected' | string;
  requestedAt: string;
  processedAt?: string;
  txHash?: string;
  [key: string]: any;
}

export interface AffiliateStats {
  totalEarnings: number;
  availableBalance: number;
  withdrawnAmount: number;
  lifetimeEarnings: number;
  level1Earnings: number;
  level2Earnings: number;
  level3Earnings: number;
  withdrawalBonusEarnings: number;
  withdrawalEarnings: number;
  pendingCommission: number;
  level1Count: number;
  level2Count: number;
  level3Count: number;
  registeredLevel1Count?: number;
  registeredLevel2Count?: number;
  registeredLevel3Count?: number;
  totalRegisteredReferrals?: number;
  activeDepositedCount?: number;
  activeTradersCount: number;
  activeFundedCount: number;
  totalPurchasedAccountsCount?: number;
  isVipUnlocked?: boolean;
  vipThreshold: number;
  vipProgressPercent: number;
  remainingToVip: number;
  milestoneClaimed?: boolean;
  affiliateTier?: string;
  currentTier: 'basic' | 'vip' | string;
  milestoneBonusEarned: number;
  milestoneProgressPercent: number;
  // Self-Funded Turnover Tier fields
  turnoverTradersCount?: number;
  completedTurnoverTradersCount?: number;
  currentTurnoverRate?: number;
  turnoverUpgradeThreshold?: number;
  remainingTo7PercentTier?: number;
  turnoverProgressPercent?: number;
  is7PercentTurnoverUnlocked?: boolean;
  totalNetworkTurnover?: number;
  totalTurnoverCommission?: number;
  [key: string]: any;
}

export interface AffiliateSocialSubmission {
  id?: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  platformType: string;
  socialLinks: string[];
  affiliateProfileLocked: boolean;
  submittedAt: string;
}

export interface CountryManagerApplication {
  id: string;
  userId: string;
  userEmail?: string;
  fullName: string;
  targetCountry: string;
  telegramHandle: string;
  estimatedAudienceSize: string;
  marketingStrategy: string;
  socialLinks: string[];
  totalReferralsCount?: number;
  status: 'pending' | 'approved' | 'rejected' | string;
  adminNotes?: string;
  createdAt: string;
  reviewedAt?: string;
}


