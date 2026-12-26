import React, { useState, useEffect, useRef } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  UploadCloud,
  CheckCircle2,
  Copy,
  Check,
  ArrowRight,
  Lock,
  Globe,
  Send,
  Download,
  TrendingUp,
  PieChart as PieIcon,
  Clock,
  ShoppingBag,
  Camera,
  FileCheck,
  CreditCard,
  AlertTriangle,
  UserCheck,
  Calendar,
  MapPin,
  User,
  Zap,
  Ban,
  LogOut,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Info,
  BarChart3,
  BarChart2,
  Wallet,
  Shield,
  Users,
  ArrowLeftRight,
  RefreshCw,
  Award,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
  ReferenceDot,
} from 'recharts';
import {
  UserProfile,
  TradingAccount,
  BinaryTrade,
  ReferralRecord,
  AffiliatePayout,
  KYCDocumentType,
} from '../types';
import { exportTradesToCSV } from '../utils/csvExport';
import { BUILTIN_AVATARS, SUPPORTED_COUNTRIES, getFlagForCountry } from '../utils/storage';
import { soundEngine } from '../utils/soundEffects';
import { CountryFlagIcon } from './CountryFlagIcon';
import { AffiliateDashboard } from './AffiliateDashboard';
import { ProfileKycView } from './ProfileKycView';
import { BftLogo } from './BftLogo';
import { SelfCapitalDiamondIcon, FundedIceDiamondIcon } from './AccountMenuIcons';
import { persistCustomAvatarBackup } from '../utils/profileAvatar';
import { validateDemoBalance, persistCustomDemoBalance } from '../utils/demoBalanceManager';
import {
  canUserWithdraw,
  validateAndLockProfileDetails,
  evaluateKycDocumentUpload,
  requiresDualSidedUpload,
  formatKycStatusBadgeText,
  KYC_WITHDRAWAL_LOCK_MESSAGE,
  markKycVerifiedLock,
  prepareKycUploadDataUrl,
  resolveDeterministicKycStatus,
  resolveStableKycStatus,
} from '../utils/kycVerification';
import {
  isLiveFundedAccount,
  isRealFundedAccount,
  isPassedChallengeAccount,
  isPersonalLiveAccount,
  isDemoAccount,
  isAccountSoftBreached,
  isAccountHardBreached,
  getAccountStatusBadgeLabel,
  resolveAccountBadgeMeta,
  calculateRealFundedWithdrawalAllowance,
  getChallengeProfitTarget,
  getPackageSku,
} from '../utils/propRules';
import {
  apiGetMe,
  apiLockProfile,
  apiSubmitKyc,
  apiGetKycStatus,
  apiUpdateProfile,
  apiGetAdminUsers,
  apiGetUserPurchases,
  apiGetWithdrawals,
  apiGetUserTrades,
  apiGenerate2fa,
  apiVerify2fa,
  apiDisable2fa,
  getStoredAuthToken,
  safeJsonResponse,
  generateFallbackBase32Secret,
} from '../utils/apiClient';
import { supabase } from '../utils/supabase';
import {
  applyRealtimeProfileUpdate,
  fetchSupabaseProfileRow,
  cancelSupabaseWithdrawal,
  computeWithdrawalRefund,
  commitProfileBalanceToSupabase,
  commitKycVerifiedToSupabase,
  mapPurchaseRecord,
  mergeRealtimePurchase,
  NormalizedPurchaseRecord,
  expireStaleSupabaseCryptoDeposits,
} from '../utils/supabaseRealtimeSync';
import {
  DEPOSIT_EXPIRY_MS,
  evaluateDepositStatusWithExpiry,
  formatDepositCountdown,
} from '../config/directDeposit';
import {
  fetchUserTrades,
  mapFromSupabaseRow,
  mergeTradesAuthoritatively,
  computeUserTradingSummary,
  isAccountEligibleForTradingSummary,
} from '../utils/supabaseTradeSync';
import { normalizeTradeStatus } from '../utils/tradeSettlementMath';
import { NotificationBellDropdown } from './NotificationBellDropdown';
import {
  resolveUserNumericId,
  extractProfileSelfCapitalBalance,
} from '../utils/p2pTransfer';
import { mapPurchaseOrdersToAccounts } from '../utils/accountLoader';
import { hasTwoFactorEnabled, requestAccountStateSync } from '../utils/accountSync';
import { FundedWalletAnalyticsModal } from './FundedWalletAnalyticsModal';
import {
  clearExpiredSoftBreachInFundedWallet,
  ensureFundedWalletsForAccounts,
  findWalletForAccount,
  resolveFundedWalletBreachState,
  resolveLiveFundedAccountMetrics,
  subscribePurchasedFundedWalletsRealtime,
  type PurchasedFundedWallet,
} from '../utils/fundedWalletAnalytics';
import {
  BreachStatusBadge,
  isBreachedOrTerminatedAccount,
  resolveBreachAccountLabel,
  resolveBreachReasonText,
} from './BreachStatusBadge';
import { BreachedFundedAccountsSection } from './BreachedFundedAccountsSection';
import {
  filterEligibleActiveAccounts,
  resolveFallbackActiveAccount,
} from '../utils/accountBreachFilter';
import { extractBreachedFundedAccounts } from '../utils/breachedAccountDisplay';
import {
  EQUITY_CURVE_RANGES,
  buildEquityCurveSeries,
  buildRecentDashboardTradeRows,
  computeDashboardSummaryStats,
  computeTodayRealizedPnl,
  computeWinLossBarPercentages,
  computeWinLossTieBarPercentages,
  filterTradesMatchingAccount,
  formatDashboardProfitShareBadge,
  formatDashboardSignedUsd,
  formatDashboardUsd,
  resolveNetPnlSublabel,
  resolveSyncStatusDisplay,
  type DashboardSyncMode,
  type EquityCurveRange,
} from '../utils/dashboardMetrics';

interface UserDashboardProps {
  userProfile: UserProfile;
  onUpdateProfile: (updated: UserProfile) => void;
  accounts: TradingAccount[];
  activeAccountId?: string;
  onUpdateAccount?: (updated: TradingAccount) => void;
  trades?: BinaryTrade[];
  referrals?: ReferralRecord[];
  payouts?: AffiliatePayout[];
  purchases?: any[];
  onAddPayout?: (payout: AffiliatePayout) => void;
  onSelectAccount: (accountId: string) => void;
  onOpenTerminal: (accountId?: string) => void;
  onOpenChallengeModal: () => void;
  onOpenWithdrawalModal?: () => void;
  onOpenRules?: () => void;
  onNavigateToPricing?: () => void;
  onPassChallengePhase?: (account: TradingAccount) => void;
  onOpenPassedCertificate?: (account: TradingAccount) => void;
  initialTab?:
    | 'accounts'
    | 'analytics'
    | 'affiliate'
    | 'kyc'
    | 'profile'
    | 'admin_users';
  onLogout?: () => void;
  onAccountDeleted?: () => void;
  onOpenAdminDashboard?: () => void;
  isProfileLoading?: boolean;
  lastSyncedAt?: string | null;
  syncStatus?: DashboardSyncMode;
}

export const UserDashboard: React.FC<UserDashboardProps> = ({
  userProfile,
  onUpdateProfile,
  accounts,
  activeAccountId,
  onUpdateAccount,
  trades = [],
  referrals = [],
  payouts = [],
  purchases = [],
  onAddPayout = () => {},
  onSelectAccount,
  onOpenTerminal,
  onOpenChallengeModal,
  onOpenWithdrawalModal,
  onOpenRules,
  onNavigateToPricing,
  onPassChallengePhase,
  onOpenPassedCertificate,
  initialTab = 'accounts',
  onLogout,
  onAccountDeleted,
  onOpenAdminDashboard,
  isProfileLoading = false,
  lastSyncedAt = null,
  syncStatus = 'polling',
}) => {
  const ADMIN_EMAILS = ['shankavee44@gmail.com', 'admin@bft.io', 'viktor.v@quant-prop.io'];
  const isUserAdmin = Boolean(
    userProfile.role === 'admin' ||
    userProfile.isAdmin ||
    ADMIN_EMAILS.includes((userProfile.email || '').toLowerCase().trim())
  );

  const [activeTab, setActiveTab] = useState<
    | 'accounts'
    | 'analytics'
    | 'affiliate'
    | 'kyc'
    | 'profile'
    | 'admin_users'
  >(initialTab === 'admin_users' && !isUserAdmin ? 'accounts' : initialTab);
  const [isMobileTabDropdownOpen, setIsMobileTabDropdownOpen] = useState(false);
  const [isAccountsDropdownOpen, setIsAccountsDropdownOpen] = useState(false);
  const [equityRange, setEquityRange] = useState<EquityCurveRange>('1D');
  const accountsDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isAccountsDropdownOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        accountsDropdownRef.current &&
        !accountsDropdownRef.current.contains(event.target as Node)
      ) {
        setIsAccountsDropdownOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsAccountsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isAccountsDropdownOpen]);

  // Personal Profile Details State (Full Name, Address, Date of Birth)
  const [fullName, setFullName] = useState(userProfile.fullName || '');
  const [address, setAddress] = useState(userProfile.address || '');
  const [dateOfBirth, setDateOfBirth] = useState(userProfile.dateOfBirth || '');
  const [country, setCountry] = useState(userProfile.country || 'United States');
  const [phone, setPhone] = useState(userProfile.phone || '');
  const [telegramHandle, setTelegramHandle] = useState(userProfile.telegramHandle || '');
  const [twoFactor, setTwoFactor] = useState(hasTwoFactorEnabled(userProfile));
  const [twoFactorSetupState, setTwoFactorSetupState] = useState<'idle' | 'generating' | 'verifying'>('idle');
  const [totpSecret, setTotpSecret] = useState('');
  const [otpUrl, setOtpUrl] = useState('');
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [twoFactorError, setTwoFactorError] = useState<string | null>(null);
  const [twoFactorSuccess, setTwoFactorSuccess] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [isVerifyingCode, setIsVerifyingCode] = useState(false);
  const [isDisabling2fa, setIsDisabling2fa] = useState(false);

  const [profileSaveMessage, setProfileSaveMessage] = useState<string | null>(null);
  const [dashboardDemoBalanceInput, setDashboardDemoBalanceInput] = useState(
    String((userProfile.demoBalance ?? 10000).toFixed(2))
  );
  const [isSavingDashboardDemo, setIsSavingDashboardDemo] = useState(false);
  const [dashboardDemoNotice, setDashboardDemoNotice] = useState<{ text: string; isError?: boolean } | null>(null);

  useEffect(() => {
    if (userProfile.demoBalance !== undefined && userProfile.demoBalance !== null) {
      setDashboardDemoBalanceInput(String(Number(userProfile.demoBalance).toFixed(2)));
    }
  }, [userProfile.demoBalance]);
  const [profileErrorMessage, setProfileErrorMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [withdrawalBlockNotice, setWithdrawalBlockNotice] = useState<string | null>(null);

  // KYC Dual-Sided Document Upload & OCR Match State
  const [docType, setDocType] = useState<KYCDocumentType>(
    (userProfile.kycDocumentType as KYCDocumentType) || 'ID Card'
  );
  const [documentNumber, setDocumentNumber] = useState<string>(
    userProfile.kycDocumentNumber || ''
  );
  const [extractedDocName, setExtractedDocName] = useState<string>(
    userProfile.kycExtractedName || userProfile.fullName || ''
  );
  const [extractedDocDob, setExtractedDocDob] = useState<string>(
    userProfile.kycExtractedDob || userProfile.dateOfBirth || ''
  );
  const [kycFeedbackError, setKycFeedbackError] = useState<string | null>(null);
  const [kycFeedbackSuccess, setKycFeedbackSuccess] = useState<string | null>(null);
  const [isSavingDetails, setIsSavingDetails] = useState(false);
  const [isUploadingKyc, setIsUploadingKyc] = useState(false);

  const [selectedFrontFile, setSelectedFrontFile] = useState<File | null>(null);
  const [selectedBackFile, setSelectedBackFile] = useState<File | null>(null);
  const [selectedSelfieFile, setSelectedSelfieFile] = useState<File | null>(null);
  const [frontFileName, setFrontFileName] = useState<string>(
    userProfile.kycDocumentFileName || ''
  );
  const [backFileName, setBackFileName] = useState<string>(
    userProfile.kycBackDocumentFileName || ''
  );
  const [selfieFileName, setSelfieFileName] = useState<string>(
    userProfile.kycSelfieFileName || ''
  );

  // Mobile Step Progression State for Profile / KYC stepper
  const [kycMobileStep, setKycMobileStep] = useState<1 | 2>(() => {
    if (initialTab === 'profile') return 1;
    if (initialTab === 'kyc') return 2;
    return userProfile.profileLocked ? 2 : 1;
  });

  // Keep a mutable ref to the latest userProfile so async polling never overwrites state with a stale closure
  const userProfileRef = React.useRef<UserProfile>(userProfile);
  useEffect(() => {
    userProfileRef.current = userProfile;
  }, [userProfile]);

  useEffect(() => {
    setTwoFactor(hasTwoFactorEnabled(userProfile));
  }, [
    userProfile.twoFactorEnabled,
    (userProfile as any).is2faEnabled,
    (userProfile as any).is_2fa_enabled,
    (userProfile as any).two_fa_enabled,
  ]);

  const prevProfileLockedRef = useRef<boolean>(Boolean(userProfile.profileLocked));
  useEffect(() => {
    const nowLocked = Boolean(userProfile.profileLocked);
    if (!prevProfileLockedRef.current && nowLocked && activeTab === 'profile') {
      setKycMobileStep(2);
      setActiveTab('kyc');
    } else if (!nowLocked && activeTab === 'profile') {
      setKycMobileStep(1);
    }
    prevProfileLockedRef.current = nowLocked;
  }, [userProfile.profileLocked, activeTab]);

  useEffect(() => {
    if (initialTab && (initialTab !== 'admin_users' || isUserAdmin)) {
      setActiveTab(initialTab);
      if (initialTab === 'profile') {
        setKycMobileStep(1);
      } else if (initialTab === 'kyc') {
        setKycMobileStep(2);
      }
    }
  }, [initialTab, isUserAdmin]);

  useEffect(() => {
    const handleSelectSubTab = (e: Event) => {
      const custom = e as CustomEvent;
      const rawNextSub = custom.detail?.subTab;
      const nextSub = rawNextSub === 'security' ? 'profile' : rawNextSub === 'live_funded' ? 'accounts' : rawNextSub;
      if (
        nextSub &&
        ['accounts', 'kyc', 'profile', 'analytics', 'affiliate'].includes(nextSub)
      ) {
        setActiveTab(nextSub);
        if (nextSub === 'profile') setKycMobileStep(1);
        if (nextSub === 'kyc') setKycMobileStep(2);
      }
    };
    window.addEventListener('bft-select-dashboard-subtab', handleSelectSubTab);
    return () => window.removeEventListener('bft-select-dashboard-subtab', handleSelectSubTab);
  }, []);

  // Live Supabase state for Purchases, Deposits, Withdrawals & Real User Trades Ledger
  const [livePurchases, setLivePurchases] = useState<NormalizedPurchaseRecord[]>([]);
  const [supabaseDeposits, setSupabaseDeposits] = useState<any[]>([]);
  const [supabaseWithdrawals, setSupabaseWithdrawals] = useState<any[]>([]);
  const [supabaseUserTrades, setSupabaseUserTrades] = useState<BinaryTrade[]>([]);
  const [adminUsersList, setAdminUsersList] = useState<any[]>([]);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [cancellingWdId, setCancellingWdId] = useState<string | null>(null);
  const cancellingWdRef = useRef<Set<string>>(new Set());
  const [copiedNumericId, setCopiedNumericId] = useState(false);
  const [fundedWallets, setFundedWallets] = useState<PurchasedFundedWallet[]>([]);
  const [analyticsModalAccount, setAnalyticsModalAccount] = useState<TradingAccount | null>(null);
  const [dashboardToast, setDashboardToast] = useState<{
    type: 'success' | 'error';
    title: string;
    message: string;
  } | null>(null);

  const userNumericId = React.useMemo(
    () => resolveUserNumericId(userProfile),
    [userProfile]
  );

  useEffect(() => {
    const handleDepositOrProfileUpdate = () => {
      handleRefreshLiveBalance();
    };

    window.addEventListener('bft-user-notification-received', handleDepositOrProfileUpdate);
    window.addEventListener('bft-deposit-processed', handleDepositOrProfileUpdate);
    window.addEventListener('bft-deposit-completed', handleDepositOrProfileUpdate);
    window.addEventListener('bft-realtime-profile-update', handleDepositOrProfileUpdate);

    return () => {
      window.removeEventListener('bft-user-notification-received', handleDepositOrProfileUpdate);
      window.removeEventListener('bft-deposit-processed', handleDepositOrProfileUpdate);
      window.removeEventListener('bft-deposit-completed', handleDepositOrProfileUpdate);
      window.removeEventListener('bft-realtime-profile-update', handleDepositOrProfileUpdate);
    };
  }, [userProfile.id, userNumericId]);

  const handleCopyUserNumericId = () => {
    soundEngine.playUiClick();
    try {
      if (navigator?.clipboard?.writeText) {
        navigator.clipboard.writeText(userNumericId).catch(() => {});
      }
    } catch {
      // ignore
    }
    setCopiedNumericId(true);
    setDashboardToast({
      type: 'success',
      title: 'Numeric ID Copied',
      message: `Your unique Trader Numeric ID (#${userNumericId}) has been copied to clipboard.`,
    });
    setTimeout(() => setCopiedNumericId(false), 2500);
  };

  const handleRefreshLiveBalance = async () => {
    try {
      const currentProfile = userProfileRef.current;
      const supaProfile = await fetchSupabaseProfileRow({
        userId: currentProfile.id,
        userEmail: currentProfile.email,
      });
      if (supaProfile) {
        const synced = applyRealtimeProfileUpdate(currentProfile, accounts, supaProfile, {
          source: 'direct',
          userId: currentProfile.id,
          userEmail: currentProfile.email,
        });
        const freshSelfBal = extractProfileSelfCapitalBalance(
          supaProfile,
          Number(synced.updatedProfile.selfBalance ?? currentProfile.selfBalance ?? 0)
        );
        const hasBalanceChanged =
          Number.isFinite(freshSelfBal) &&
          Math.abs(freshSelfBal - Number(currentProfile.selfBalance || 0)) > 0.001;

        if (synced.changed || hasBalanceChanged) {
          const resolvedSelf = Number.isFinite(freshSelfBal)
            ? freshSelfBal
            : synced.updatedProfile.selfBalance;
          const finalProfile: UserProfile = {
            ...synced.updatedProfile,
            selfBalance: resolvedSelf,
            self_capital_balance: resolvedSelf,
            numericId: supaProfile.numeric_id || synced.updatedProfile.numericId,
            numeric_id: supaProfile.numeric_id || synced.updatedProfile.numericId,
          };
          userProfileRef.current = finalProfile;
          onUpdateProfile(finalProfile);
          if (onUpdateAccount) {
            for (const acc of synced.updatedAccounts) {
              const prev = accounts.find((a) => a.id === acc.id);
              if (prev && (prev.currentBalance !== acc.currentBalance || prev.equity !== acc.equity)) {
                onUpdateAccount(acc);
              }
            }
          }
        }
      }
    } catch {
      // ignore offline error
    }
  };

  const displayPurchases = React.useMemo(() => {
    let combined: NormalizedPurchaseRecord[] = [];
    if (Array.isArray(purchases)) {
      for (const p of purchases) {
        combined = mergeRealtimePurchase(combined, p, 'INSERT');
      }
    }
    for (const lp of livePurchases) {
      combined = mergeRealtimePurchase(combined, lp, 'INSERT');
    }
    return combined;
  }, [purchases, livePurchases]);

  const purchaseAccountMap = React.useMemo(
    () => mapPurchaseOrdersToAccounts(displayPurchases, accounts),
    [displayPurchases, accounts]
  );

  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Subscribe in real time to funded_accounts analytics and ensure initial records for funded accounts
  useEffect(() => {
    ensureFundedWalletsForAccounts(accounts, userProfile?.id).then((seeded) => {
      if (seeded.length > 0) setFundedWallets(seeded);
    });

    const unsubWallets = subscribePurchasedFundedWalletsRealtime({
      userId: userProfile?.id,
      onWalletsChanged: (wallets) => {
        setFundedWallets(wallets);
      },
    });
    return () => unsubWallets();
  }, [userProfile?.id, accounts]);

  // Automatically re-enable SOFT_BREACH funded accounts once `soft_breach_until` expires
  const autoUnlockingRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const acc of accounts) {
      if (!acc || isPersonalLiveAccount(acc) || isDemoAccount(acc)) continue;
      const wallet = findWalletForAccount(fundedWallets, acc);
      const breachState = resolveFundedWalletBreachState(wallet, acc, nowTick);
      if (breachState.shouldAutoUnlock && wallet && !autoUnlockingRef.current.has(wallet.account_id)) {
        autoUnlockingRef.current.add(wallet.account_id);
        clearExpiredSoftBreachInFundedWallet(wallet, nowTick)
          .then((unlocked) => {
            setFundedWallets((prev) =>
              prev.map((w) => (w.account_id === unlocked.account_id ? unlocked : w))
            );
            if (onUpdateAccount && isAccountSoftBreached(acc)) {
              onUpdateAccount({
                ...acc,
                status: 'active',
                breachType: 'none',
                breachReason: undefined,
                softBreachResetTime: undefined,
              });
            }
          })
          .finally(() => {
            autoUnlockingRef.current.delete(wallet.account_id);
          });
      }
    }
  }, [accounts, fundedWallets, nowTick, onUpdateAccount]);

  const formatCountdownRemaining = (countdownEndsAt?: string | number): string => {
    let endsAtMs = 0;
    if (typeof countdownEndsAt === 'number') endsAtMs = countdownEndsAt;
    else if (typeof countdownEndsAt === 'string') endsAtMs = Date.parse(countdownEndsAt);
    if (!endsAtMs || Number.isNaN(endsAtMs)) return '59:59';
    const diffSec = Math.max(0, Math.floor((endsAtMs - nowTick) / 1000));
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const handleCancelUserWithdrawal = async (wd: any) => {
    const wdIdStr = String(wd?.id || '').trim();
    if (!wdIdStr || cancellingWdId || cancellingWdRef.current.has(wdIdStr)) return;

    cancellingWdRef.current.add(wdIdStr);
    setCancellingWdId(wdIdStr);
    soundEngine.playUiClick();

    try {
      const res = await cancelSupabaseWithdrawal({
        withdrawalId: wdIdStr,
        userId: userProfile.id,
        userEmail: userProfile.email,
      });

      if (!res.ok) {
        setDashboardToast({
          type: 'error',
          title: 'Cancellation Blocked',
          message: res.error || 'Withdrawal request is no longer pending or has already been cancelled.',
        });
        return;
      }

      setSupabaseWithdrawals((prev) =>
        prev.map((item) => (item.id === wd.id ? { ...item, status: 'cancelled' } : item))
      );

      // Automatic single refund of withdrawn amount back to user's account balance
      const refundAmount = Number(wd.amount || wd.gross_amount || 0);
      const isSelfWd = wd.account_type === 'self' || wd.account_type === 'personal_live' || String(wd.account_id || '').includes('PERS');
      const targetAcc = accounts.find((a) =>
        isSelfWd ? isPersonalLiveAccount(a) || String(a.id).includes('PERS') : a.phase === 'funded'
      );

      if (refundAmount > 0) {
        const refundRes = computeWithdrawalRefund({
          amount: refundAmount,
          accountType: wd.account_type,
          account: targetAcc,
          userProfile,
          nowMs: Date.now(),
        });

        onUpdateProfile(refundRes.updatedProfile);
        if (refundRes.updatedAccount && onUpdateAccount) {
          onUpdateAccount(refundRes.updatedAccount);
        }

        commitProfileBalanceToSupabase({
          userId: userProfile.id,
          userEmail: userProfile.email,
          column: refundRes.column,
          newBalance: refundRes.newBalance,
        }).catch((e) => console.warn('Supabase balance refund error:', e));

        setDashboardToast({
          type: 'success',
          title: 'Withdrawal Cancelled',
          message: `Withdrawal request #${wdIdStr.slice(0, 8)} cancelled! $${refundAmount.toFixed(2)} USD refunded to your balance.`,
        });
      }
    } catch (err) {
      console.warn('Cancel withdrawal error:', err);
    } finally {
      cancellingWdRef.current.delete(wdIdStr);
      setCancellingWdId(null);
    }
  };

  // Live sync profile, KYC state, deposits, withdrawals, and trades from Neon PostgreSQL backend
  useEffect(() => {
    let isMounted = true;

    async function syncNeonDashboardData() {
      try {
        const currentProfile = userProfileRef.current;
        const targetUserId = currentProfile.id;
        const targetEmail = currentProfile.email;
        if (!targetUserId && !targetEmail) return;

        const storedToken = getStoredAuthToken();
        const depositHeaders: Record<string, string> = {
          Accept: 'application/json',
          'Cache-Control': 'no-cache, no-store',
          Pragma: 'no-cache',
        };
        if (storedToken) {
          depositHeaders.Authorization = `Bearer ${storedToken}`;
        }

        const [meRes, kycRes, wdsRes, tradesRes, depositsRes] = await Promise.all([
          apiGetMe({ userId: targetUserId, email: targetEmail }).catch(() => null),
          apiGetKycStatus({ userId: targetUserId, email: targetEmail }).catch(() => null),
          apiGetWithdrawals({ userId: targetUserId, email: targetEmail }).catch(() => null),
          apiGetUserTrades({ userId: targetUserId, email: targetEmail }).catch(() => null),
          fetch(
            `/api/deposits/history?userId=${encodeURIComponent(targetUserId || '')}&email=${encodeURIComponent(targetEmail || '')}`,
            {
              credentials: 'include',
              cache: 'no-store',
              headers: depositHeaders,
            }
          )
            .then((r) => safeJsonResponse(r, { ok: false, deposits: [] }))
            .catch(() => ({ ok: false, deposits: [] })),
        ]);

        if (isMounted && userProfileRef.current.isLoggedIn && (meRes?.user || kycRes?.user || kycRes?.kycSubmission)) {
          const latest = userProfileRef.current;
          const bUser = meRes?.user || kycRes?.user;
          const bSub = kycRes?.kycSubmission;

          const resolvedKycStatus: UserProfile['kycStatus'] = resolveDeterministicKycStatus({
            serverProfileStatus: bUser?.kycStatus,
            serverSubmissionStatus: bSub?.status,
            fallbackLocalStatus: latest.kycStatus,
            userId: targetUserId,
            email: targetEmail,
          });

          const resolvedAddress = bSub?.address || bUser?.address || latest.address || '';
          const resolvedDob = bSub?.date_of_birth || bUser?.dateOfBirth || latest.dateOfBirth || '';
          const resolvedCountry =
            bSub?.country || bUser?.country || latest.country || 'United States';
          const resolvedFullName =
            bSub?.full_name || bUser?.fullName || latest.fullName || '';
          const resolvedPhone = bUser?.phone !== undefined ? String(bUser.phone || '') : (latest.phone || '');
          const resolvedAvatar =
            bUser?.avatarUrl !== undefined ? String(bUser.avatarUrl || '') : (latest.avatarUrl || '');
          const resolvedLocked = Boolean(
            bUser?.detailsConfirmed ||
              bUser?.profileLocked ||
              latest.profileLocked ||
              resolvedKycStatus === 'pending' ||
              resolvedKycStatus === 'verified'
          );

          const resolvedDocType = bUser?.kycDocType || bSub?.doc_type || latest.kycDocumentType;
          const resolvedDocNumber =
            bUser?.kycDocumentNumber || bSub?.document_number || latest.kycDocumentNumber;
          const resolvedFrontUrl =
            bUser?.kycFrontDocumentUrl || bSub?.front_document_url || latest.kycFrontDocumentUrl;
          const resolvedBackUrl =
            bUser?.kycBackDocumentUrl || bSub?.back_document_url || latest.kycBackDocumentUrl;
          const resolvedSelfieUrl =
            bUser?.kycSelfieUrl || bSub?.selfie_url || latest.kycSelfieUrl;
          const resolvedFrontFile =
            bUser?.kycDocumentFileName || bSub?.front_file_name || latest.kycDocumentFileName;
          const resolvedBackFile =
            bUser?.kycBackDocumentFileName || bSub?.back_file_name || latest.kycBackDocumentFileName;
          const resolvedSelfieFile =
            bUser?.kycSelfieFileName || bSub?.selfie_file_name || latest.kycSelfieFileName;

          const nextSelfBalance =
            typeof bUser?.selfBalance === 'number' ? bUser.selfBalance : latest.selfBalance;
          const nextDemoBalance =
            typeof bUser?.demoBalance === 'number' ? bUser.demoBalance : latest.demoBalance;
          const nextFundedBalance =
            typeof bUser?.fundedBalance === 'number' ? bUser.fundedBalance : latest.fundedBalance;
          const nextNumericId =
            bUser?.numericId !== undefined && bUser?.numericId !== null
              ? String(bUser.numericId).trim()
              : latest.numericId ?? latest.numeric_id;

          const hasChanges =
            resolvedKycStatus !== latest.kycStatus ||
            resolvedLocked !== Boolean(latest.profileLocked) ||
            resolvedAddress !== (latest.address || '') ||
            resolvedDob !== (latest.dateOfBirth || '') ||
            resolvedCountry !== (latest.country || '') ||
            resolvedFullName !== (latest.fullName || '') ||
            resolvedPhone !== (latest.phone || '') ||
            resolvedAvatar !== (latest.avatarUrl || '') ||
            (resolvedFrontUrl && resolvedFrontUrl !== latest.kycFrontDocumentUrl) ||
            (resolvedBackUrl && resolvedBackUrl !== latest.kycBackDocumentUrl) ||
            (resolvedSelfieUrl && resolvedSelfieUrl !== latest.kycSelfieUrl) ||
            nextSelfBalance !== latest.selfBalance ||
            nextDemoBalance !== latest.demoBalance ||
            nextFundedBalance !== latest.fundedBalance ||
            String(nextNumericId ?? '') !== String(latest.numericId ?? latest.numeric_id ?? '');

          if (hasChanges) {
            const nextProfile: UserProfile = {
              ...latest,
              id: bUser?.id || latest.id,
              email: bUser?.email || latest.email,
              fullName: resolvedFullName || latest.fullName,
              phone: resolvedPhone,
              avatarUrl: resolvedAvatar,
              address: resolvedAddress,
              dateOfBirth: resolvedDob,
              country: resolvedCountry,
              profileLocked: resolvedLocked,
              referralCode: bUser?.referralCode || latest.referralCode,
              kycStatus: resolvedKycStatus,
              referredBy: bUser?.referredBy ?? latest.referredBy,
              kycDocumentType: (resolvedDocType as KYCDocumentType) || latest.kycDocumentType,
              kycDocumentNumber: resolvedDocNumber || latest.kycDocumentNumber,
              kycFrontDocumentUrl: resolvedFrontUrl || latest.kycFrontDocumentUrl,
              kycBackDocumentUrl: resolvedBackUrl || latest.kycBackDocumentUrl,
              kycSelfieUrl: resolvedSelfieUrl || latest.kycSelfieUrl,
              kycDocumentFileName: resolvedFrontFile || latest.kycDocumentFileName,
              kycBackDocumentFileName: resolvedBackFile || latest.kycBackDocumentFileName,
              kycSelfieFileName: resolvedSelfieFile || latest.kycSelfieFileName,
              selfBalance: nextSelfBalance,
              demoBalance: nextDemoBalance,
              fundedBalance: nextFundedBalance,
              numericId: nextNumericId,
              numeric_id: nextNumericId,
            };
            userProfileRef.current = nextProfile;
            onUpdateProfile(nextProfile);
          }
        }

        let mergedPurchases: NormalizedPurchaseRecord[] = [];
        let mergedDeposits: any[] = [];

        if (Array.isArray(depositsRes?.deposits)) {
          mergedDeposits = [...depositsRes.deposits];
          for (const row of depositsRes.deposits) {
            mergedPurchases = mergeRealtimePurchase(mergedPurchases, row, 'INSERT');
          }
        }

        if (isMounted) {
          if (Array.isArray(wdsRes?.withdrawals)) {
            setSupabaseWithdrawals(wdsRes.withdrawals);
          }
          if (Array.isArray(tradesRes?.trades)) {
            setSupabaseUserTrades(tradesRes.trades);
          }
          setLivePurchases(mergedPurchases);
          setSupabaseDeposits(mergedDeposits);
        }
      } catch (err) {
        console.warn('Neon dashboard data sync error:', err);
      }
    }

    const handleTradesSnapshot = (ev: Event) => {
      if (!isMounted) return;
      const detail = (ev as CustomEvent)?.detail;
      if (Array.isArray(detail)) {
        setSupabaseUserTrades(detail);
      }
    };

    const handleDepositsEvent = (ev: Event) => {
      if (!isMounted) return;
      const detail = (ev as CustomEvent)?.detail;
      if (detail && Array.isArray(detail.deposits)) {
        setSupabaseDeposits(detail.deposits);
        return;
      }
      if (document.visibilityState === 'visible') {
        void syncNeonDashboardData();
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncNeonDashboardData();
      }
    };

    syncNeonDashboardData();
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncNeonDashboardData();
      }
    }, 10000);
    window.addEventListener('bft-trades-updated', handleTradesSnapshot);
    window.addEventListener('bft-deposits-updated', handleDepositsEvent);
    window.addEventListener('bft-payments-updated', handleDepositsEvent);
    window.addEventListener('focus', handleVisibility);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      isMounted = false;
      clearInterval(interval);
      window.removeEventListener('bft-trades-updated', handleTradesSnapshot);
      window.removeEventListener('bft-deposits-updated', handleDepositsEvent);
      window.removeEventListener('bft-payments-updated', handleDepositsEvent);
      window.removeEventListener('focus', handleVisibility);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Fetch all registered users for Admin User Management
  useEffect(() => {
    if (!isUserAdmin) return;
    let isMounted = true;
    async function loadAdminUsers() {
      try {
        const res = await apiGetAdminUsers();
        if (res?.ok && Array.isArray(res.users) && isMounted) {
          setAdminUsersList(res.users);
        }
      } catch {
        // ignore
      }
    }
    loadAdminUsers();
    return () => {
      isMounted = false;
    };
  }, [isUserAdmin]);

  // Sync local form fields when userProfile identity or lock status updates
  useEffect(() => {
    if (userProfile.fullName) setFullName(userProfile.fullName);
    if (userProfile.address) setAddress(userProfile.address);
    if (userProfile.dateOfBirth) setDateOfBirth(userProfile.dateOfBirth);
    if (userProfile.country) setCountry(userProfile.country);
    if (userProfile.phone !== undefined) setPhone(userProfile.phone || '');
    if (userProfile.telegramHandle) setTelegramHandle(userProfile.telegramHandle);
    setTwoFactor(hasTwoFactorEnabled(userProfile));
    if (userProfile.fullName) {
      setExtractedDocName(userProfile.kycExtractedName || userProfile.fullName);
    }
    if (userProfile.dateOfBirth) {
      setExtractedDocDob(userProfile.kycExtractedDob || userProfile.dateOfBirth);
    }
    if (userProfile.kycDocumentType) {
      setDocType(userProfile.kycDocumentType as KYCDocumentType);
    }
    if (userProfile.kycDocumentNumber) {
      setDocumentNumber(userProfile.kycDocumentNumber);
    }
    if (userProfile.kycDocumentFileName) {
      setFrontFileName(userProfile.kycDocumentFileName);
    }
    if (userProfile.kycBackDocumentFileName) {
      setBackFileName(userProfile.kycBackDocumentFileName);
    }
    if (userProfile.kycSelfieFileName) {
      setSelfieFileName(userProfile.kycSelfieFileName);
    }
  }, [
    userProfile.id,
    userProfile.profileLocked,
    userProfile.kycStatus,
    userProfile.kycDocumentFileName,
    userProfile.kycBackDocumentFileName,
    userProfile.kycSelfieFileName,
  ]);

  const handleUpdateCustomAvatar = async (avatarDataUrl: string | '') => {
    setProfileErrorMessage(null);
    setProfileSaveMessage(null);

    try {
      const apiRes = await apiUpdateProfile({
        userId: userProfile.id,
        email: userProfile.email,
        avatarUrl: avatarDataUrl,
      });

      if (!apiRes?.ok || !apiRes?.user) {
        const errMsg = apiRes?.error || 'Failed to save profile photo to database.';
        setProfileErrorMessage(errMsg);
        soundEngine.playErrorAlert();
        return;
      }

      const persistedAvatar = String(apiRes.user.avatarUrl ?? avatarDataUrl ?? '');
      persistCustomAvatarBackup(userProfile, persistedAvatar || null);

      const updatedProfile: UserProfile = {
        ...userProfileRef.current,
        avatarUrl: persistedAvatar,
      };
      userProfileRef.current = updatedProfile;
      onUpdateProfile(updatedProfile);
      if (persistedAvatar) {
        setProfileSaveMessage('Profile photo saved.');
        soundEngine.playTradeWin();
      } else {
        setProfileSaveMessage('Profile photo removed.');
        soundEngine.playUiClick();
      }
    } catch (err: any) {
      setProfileErrorMessage(err?.message || 'Unable to save profile photo. Please try again.');
      soundEngine.playErrorAlert();
    }
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        handleUpdateCustomAvatar(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveAndLockPersonalDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileErrorMessage(null);
    setProfileSaveMessage(null);

    const trimmedPhone = phone.trim();
    const trimmedTelegram = telegramHandle.trim();

    // If profile is already confirmed/locked, allow updating Contact details directly in Neon
    if (userProfile.profileLocked) {
      setIsSavingDetails(true);
      try {
        const apiRes = await apiUpdateProfile({
          userId: userProfile.id,
          email: userProfile.email,
          phone: trimmedPhone,
          country: userProfile.country,
          telegramHandle: trimmedTelegram,
        });

        if (!apiRes?.ok || !apiRes?.user) {
          setProfileErrorMessage(apiRes?.error || 'Failed to update contact details.');
          soundEngine.playErrorAlert();
          return;
        }

        const updatedProfile: UserProfile = {
          ...userProfileRef.current,
          phone: apiRes.user.phone ?? trimmedPhone,
          telegramHandle: apiRes.user.telegramHandle ?? trimmedTelegram,
        };
        userProfileRef.current = updatedProfile;
        onUpdateProfile(updatedProfile);
        setProfileSaveMessage('Contact details updated.');
        soundEngine.playTradeWin();
      } catch (err: any) {
        setProfileErrorMessage(err?.message || 'Failed to update contact details.');
        soundEngine.playErrorAlert();
      } finally {
        setIsSavingDetails(false);
      }
      return;
    }

    const result = validateAndLockProfileDetails(userProfile, {
      fullName,
      address,
      dateOfBirth,
      country,
      phone: trimmedPhone,
      telegramHandle: trimmedTelegram,
    });

    if (!result.success) {
      setProfileErrorMessage(result.error || 'Failed to save personal details.');
      soundEngine.playErrorAlert();
      return;
    }

    setIsSavingDetails(true);

    const trimmedName = fullName.trim();
    const trimmedAddress = address.trim();
    const trimmedDob = dateOfBirth.trim();
    const trimmedCountry = country.trim();

    try {
      const apiRes = await apiLockProfile({
        userId: userProfile.id,
        email: userProfile.email,
        fullName: trimmedName,
        address: trimmedAddress,
        dateOfBirth: trimmedDob,
        country: trimmedCountry,
        phone: trimmedPhone,
        telegramHandle: trimmedTelegram,
      });

      if (!apiRes?.ok || !apiRes?.user) {
        setProfileErrorMessage(apiRes?.error || 'Failed to save personal details to database.');
        soundEngine.playErrorAlert();
        return;
      }

      const persistedUser = apiRes.user;
      const updated: UserProfile = {
        ...result.updatedProfile,
        id: persistedUser.id || result.updatedProfile.id,
        email: persistedUser.email || result.updatedProfile.email,
        fullName: persistedUser.fullName || trimmedName,
        address: persistedUser.address || trimmedAddress,
        dateOfBirth: persistedUser.dateOfBirth || trimmedDob,
        country: persistedUser.country || trimmedCountry,
        phone: persistedUser.phone ?? trimmedPhone,
        telegramHandle: persistedUser.telegramHandle ?? trimmedTelegram,
        avatarUrl: persistedUser.avatarUrl ?? userProfileRef.current.avatarUrl,
        profileLocked: Boolean(persistedUser.detailsConfirmed ?? persistedUser.profileLocked ?? true),
      };

      userProfileRef.current = updated;
      onUpdateProfile(updated);
      setExtractedDocName(updated.fullName);
      setExtractedDocDob(updated.dateOfBirth || trimmedDob);
      setKycMobileStep(2);
      setProfileSaveMessage('Personal details confirmed. Proceed with ID and selfie upload.');
      soundEngine.playTradeWin();
      setTimeout(() => {
        const step2El = document.getElementById('kyc-step2-container');
        if (step2El) {
          step2El.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 100);
    } catch (err: any) {
      setProfileErrorMessage(err?.message || 'Unable to confirm personal details. Please try again.');
      soundEngine.playErrorAlert();
    } finally {
      setIsSavingDetails(false);
    }
  };

  const handleSavePersonalDraft = async () => {
    setProfileErrorMessage(null);
    setProfileSaveMessage(null);
    setIsSavingDetails(true);

    const trimmedName = fullName.trim();
    const trimmedAddress = address.trim();
    const trimmedDob = dateOfBirth.trim();
    const trimmedCountry = country.trim();
    const trimmedPhone = phone.trim();
    const trimmedTelegram = telegramHandle.trim();

    try {
      const apiRes = await apiUpdateProfile({
        userId: userProfile.id,
        email: userProfile.email,
        ...(userProfile.profileLocked
          ? {
              phone: trimmedPhone,
              country: userProfile.country,
              telegramHandle: trimmedTelegram,
            }
          : {
              fullName: trimmedName || undefined,
              address: trimmedAddress || undefined,
              dateOfBirth: trimmedDob || undefined,
              country: trimmedCountry || undefined,
              phone: trimmedPhone,
              telegramHandle: trimmedTelegram,
            }),
      });

      if (!apiRes?.ok) {
        setProfileErrorMessage(apiRes?.error || 'Failed to save draft.');
        soundEngine.playErrorAlert();
        return;
      }

      const persistedUser = apiRes.user || {};
      const updatedProfile: UserProfile = {
        ...userProfileRef.current,
        fullName: userProfile.profileLocked
          ? userProfileRef.current.fullName
          : persistedUser.fullName ?? (trimmedName || userProfileRef.current.fullName),
        address: userProfile.profileLocked
          ? userProfileRef.current.address
          : persistedUser.address ?? trimmedAddress,
        dateOfBirth: userProfile.profileLocked
          ? userProfileRef.current.dateOfBirth
          : persistedUser.dateOfBirth ?? trimmedDob,
        country: userProfile.profileLocked
          ? userProfileRef.current.country
          : persistedUser.country ?? (trimmedCountry || userProfileRef.current.country),
        phone: persistedUser.phone ?? trimmedPhone,
        telegramHandle: persistedUser.telegramHandle ?? trimmedTelegram,
      };
      userProfileRef.current = updatedProfile;
      onUpdateProfile(updatedProfile);
      setProfileSaveMessage(
        userProfile.profileLocked
          ? 'Contact details saved.'
          : 'Draft saved. Complete required fields to continue to Step 2.'
      );
      soundEngine.playUiClick();
    } catch (err: any) {
      setProfileErrorMessage(err?.message || 'Unable to save draft.');
      soundEngine.playErrorAlert();
    } finally {
      setIsSavingDetails(false);
    }
  };

  const handleKycSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setKycFeedbackError(null);
    setKycFeedbackSuccess(null);

    const fName = (selectedFrontFile?.name || frontFileName || '').trim();
    const bName = (selectedBackFile?.name || backFileName || '').trim();
    const sName = (selectedSelfieFile?.name || selfieFileName || '').trim();

    const evalResult = evaluateKycDocumentUpload(
      userProfile,
      {
        docType,
        documentNumber,
        frontFileName: fName,
        backFileName: bName || undefined,
        selfieFileName: sName || undefined,
        extractedFullName: extractedDocName || userProfile.fullName,
        extractedDob: extractedDocDob || userProfile.dateOfBirth,
      },
      Date.now()
    );

    if (!evalResult.matched) {
      setKycFeedbackError(evalResult.error || 'KYC document verification validation failed.');
      soundEngine.playErrorAlert();
      return;
    }

    setIsUploadingKyc(true);

    const ts = Date.now();
    const safeUserId = (userProfile.id || 'user').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'user';
    const safeFrontName = fName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const safeBackName = (bName || 'back.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
    const safeSelfieName = (sName || 'selfie.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');

    const fallbackFrontPath =
      userProfile.kycFrontDocumentUrl || `/uploads/kyc/${safeUserId}/front_${ts}_${safeFrontName}`;
    const fallbackBackPath =
      requiresDualSidedUpload(docType) || bName
        ? userProfile.kycBackDocumentUrl || `/uploads/kyc/${safeUserId}/back_${ts}_${safeBackName}`
        : '';
    const fallbackSelfiePath =
      userProfile.kycSelfieUrl || `/uploads/kyc/${safeUserId}/selfie_${ts}_${safeSelfieName}`;

    try {
      const [frontUrl, backUrl, selfieUrl] = await Promise.all([
        prepareKycUploadDataUrl(selectedFrontFile, fallbackFrontPath),
        requiresDualSidedUpload(docType) || bName
          ? prepareKycUploadDataUrl(selectedBackFile, fallbackBackPath)
          : Promise.resolve(''),
        prepareKycUploadDataUrl(selectedSelfieFile, fallbackSelfiePath),
      ]);

      const apiRes = await apiSubmitKyc({
        userId: userProfile.id,
        email: userProfile.email,
        docType,
        documentNumber: documentNumber.trim(),
        frontDocumentUrl: frontUrl,
        backDocumentUrl: backUrl,
        selfieUrl,
        frontFileName: fName,
        backFileName: bName,
        selfieFileName: sName,
        fullName: userProfile.fullName,
        address: userProfile.address,
        dateOfBirth: userProfile.dateOfBirth,
        country: userProfile.country,
      });

      if (!apiRes?.ok || !apiRes?.user) {
        setKycFeedbackError(apiRes?.error || 'Failed to save KYC verification to database.');
        soundEngine.playErrorAlert();
        return;
      }

      const persistedUser = apiRes.user;
      const persistedKycStatus = resolveDeterministicKycStatus({
        serverProfileStatus: persistedUser.kycStatus || apiRes.kycStatus,
        serverSubmissionStatus: apiRes.kycSubmission?.status,
        fallbackLocalStatus: 'verified',
        userId: userProfile.id,
        email: userProfile.email,
      });
      if (persistedKycStatus === 'verified') {
        markKycVerifiedLock({ userId: userProfile.id, email: userProfile.email });
      }
      const submittedProfile: UserProfile = {
        ...userProfileRef.current,
        ...evalResult.updatedProfile,
        kycStatus: persistedKycStatus,
        kycAutoVerified: Boolean(
          persistedUser.kycAutoVerified ?? apiRes.kycAutoVerified ?? persistedKycStatus === 'verified'
        ),
        kyc_auto_verified: Boolean(
          persistedUser.kycAutoVerified ?? apiRes.kycAutoVerified ?? persistedKycStatus === 'verified'
        ),
        profileLocked: true,
        kycDocumentType: (persistedUser.kycDocType as KYCDocumentType) || docType,
        kycDocumentNumber: persistedUser.kycDocumentNumber || documentNumber.trim(),
        kycDocumentFileName: persistedUser.kycDocumentFileName || fName,
        kycBackDocumentFileName: persistedUser.kycBackDocumentFileName || bName || undefined,
        kycSelfieFileName: persistedUser.kycSelfieFileName || sName || undefined,
        kycFrontDocumentUrl: persistedUser.kycFrontDocumentUrl || frontUrl,
        kycBackDocumentUrl: persistedUser.kycBackDocumentUrl || backUrl || undefined,
        kycSelfieUrl: persistedUser.kycSelfieUrl || selfieUrl || undefined,
        kycStorageProvider: persistedUser.kycStorageProvider || undefined,
        kycSubmittedAt:
          persistedUser.kycSubmittedAt ||
          apiRes.kycSubmission?.submitted_at ||
          new Date(ts).toISOString(),
        kycVerifiedAt:
          persistedUser.kycVerifiedAt ||
          (persistedKycStatus === 'verified' ? new Date(ts).toISOString() : undefined),
        kycRejectionReason: persistedKycStatus === 'rejected' ? persistedUser.kycRejectionReason : undefined,
        kycVerificationEndsAt: undefined,
      };

      userProfileRef.current = submittedProfile;
      onUpdateProfile(submittedProfile);
      requestAccountStateSync('kyc_submitted');
      setKycMobileStep(2);
      setKycFeedbackSuccess(
        persistedKycStatus === 'verified'
          ? apiRes.message ||
              'Identity verification completed automatically! Your account is now Verified and withdrawals are unlocked.'
          : apiRes.message ||
              'KYC documents submitted successfully. Your account status is now Pending Verification.'
      );
      soundEngine.playTradeWin();
    } catch (err: any) {
      setKycFeedbackError(err?.message || 'Unable to submit KYC verification. Please try again.');
      soundEngine.playErrorAlert();
    } finally {
      setIsUploadingKyc(false);
    }
  };

  const handleAttemptWithdrawal = (accId?: string) => {
    soundEngine.playUiClick();
    if (accId) {
      onSelectAccount(accId);
    }
    const is2faActive = Boolean(
      userProfile.twoFactorEnabled ||
      userProfile.is2faEnabled ||
      (userProfile as any).is_2fa_enabled ||
      twoFactor
    );
    if (!is2faActive) {
      setWithdrawalBlockNotice('Two-Factor Authentication (2FA) is mandatory for withdrawals. Please enable Google Authenticator in Profile & Personal Details.');
      soundEngine.playErrorAlert();
      return;
    }
    const check = canUserWithdraw(userProfile);
    if (!check.allowed) {
      setWithdrawalBlockNotice(check.message);
      soundEngine.playErrorAlert();
      return;
    }
    setWithdrawalBlockNotice(null);
    if (onOpenWithdrawalModal) {
      onOpenWithdrawalModal();
    }
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    soundEngine.playUiClick();
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleExportCSV = (accId?: string) => {
    soundEngine.playTradeWin();
    exportTradesToCSV(authoritativeUserTrades, accId);
  };

  const handleStart2faSetup = async () => {
    setTwoFactorError(null);
    setTwoFactorSuccess(null);
    setTwoFactorSetupState('generating');
    soundEngine.playUiClick();

    try {
      const data = await apiGenerate2fa({
        userId: userProfile.id,
        email: userProfile.email,
      });

      const resolvedSecret =
        data.secret || (data.ok ? generateFallbackBase32Secret(32) : '');

      if (data.ok && resolvedSecret) {
        setTotpSecret(resolvedSecret);
        const resolvedOtpUrl =
          data.otpauth_url ||
          data.otpauthUrl ||
          `otpauth://totp/BFT-Trading:${encodeURIComponent(userProfile.email)}?secret=${resolvedSecret}&issuer=BFT-Trading`;
        setOtpUrl(resolvedOtpUrl);
        if (data.qrCode) setQrCodeDataUrl(data.qrCode);

        setVerificationCode('');
        setTwoFactorSetupState('verifying');
      } else {
        setTwoFactorError(data.error || 'Failed to generate 2FA credentials. Please try again.');
        setTwoFactorSetupState('idle');
      }
    } catch (err: any) {
      setTwoFactorError(err?.message || 'Network error while generating 2FA credentials.');
      setTwoFactorSetupState('idle');
    }
  };

  const handleVerify2faCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanCode = verificationCode.replace(/\D/g, '').trim();
    if (cleanCode.length !== 6) {
      setTwoFactorError('Please enter the full 6-digit verification code from Google Authenticator.');
      return;
    }

    setTwoFactorError(null);
    setIsVerifyingCode(true);
    soundEngine.playUiClick();

    try {
      const data = await apiVerify2fa({
        userId: userProfile.id,
        email: userProfile.email,
        code: cleanCode,
        secret: totpSecret,
      });

      if (data.ok) {
        const freshUser = data.user && typeof data.user === 'object' ? data.user : {};
        const verifiedAt =
          data.two_fa_verified_at ??
          data.twoFaVerifiedAt ??
          freshUser.two_fa_verified_at ??
          new Date().toISOString();
        setTwoFactor(true);
        setTwoFactorSetupState('idle');
        setVerificationCode('');
        setTwoFactorSuccess('Google Authenticator 2FA successfully linked and verified!');
        onUpdateProfile({
          ...userProfileRef.current,
          ...freshUser,
          twoFactorEnabled: true,
          is2faEnabled: true,
          two_fa_enabled: true,
          two_fa_verified_at: verifiedAt,
          twoFaVerifiedAt: verifiedAt,
          updatedAt: freshUser.updatedAt || new Date().toISOString(),
        } as UserProfile);
        requestAccountStateSync('2fa_enabled');
        soundEngine.playTradeWin();
      } else {
        setTwoFactorError(data.error || 'Invalid 6-digit verification code. Please check Google Authenticator.');
      }
    } catch (err: any) {
      setTwoFactorError(err?.message || 'Verification failed. Please try again.');
    } finally {
      setIsVerifyingCode(false);
    }
  };

  const handleDisable2fa = async () => {
    setIsDisabling2fa(true);
    setTwoFactorError(null);
    soundEngine.playUiClick();

    try {
      const data = await apiDisable2fa({
        userId: userProfile.id,
        email: userProfile.email,
      });

      if (data.ok) {
        const freshUser = data.user && typeof data.user === 'object' ? data.user : {};
        setTwoFactor(false);
        setTwoFactorSetupState('idle');
        setTotpSecret('');
        setOtpUrl('');
        setQrCodeDataUrl('');
        setTwoFactorSuccess('2FA has been disabled. You can re-enable it anytime.');
        onUpdateProfile({
          ...userProfileRef.current,
          ...freshUser,
          twoFactorEnabled: false,
          is2faEnabled: false,
          two_fa_enabled: false,
          two_fa_verified_at: null,
          twoFaVerifiedAt: null,
          updatedAt: freshUser.updatedAt || new Date().toISOString(),
        } as UserProfile);
        requestAccountStateSync('2fa_disabled');
      } else {
        setTwoFactorError(data.error || 'Failed to disable 2FA.');
      }
    } catch (err: any) {
      setTwoFactorError(err?.message || 'Failed to disable 2FA.');
    } finally {
      setIsDisabling2fa(false);
    }
  };

  const handleCopySecretKey = () => {
    if (!totpSecret) return;
    try {
      if (navigator?.clipboard?.writeText) {
        navigator.clipboard.writeText(totpSecret).catch(() => {});
      }
    } catch {
      // fallback
    }
    setCopiedSecret(true);
    soundEngine.playUiClick();
    setTimeout(() => setCopiedSecret(false), 2500);
  };

  // Authoritative Neon PostgreSQL trades (App.tsx hydrates `trades` from `/api/realtime/snapshot` & `/api/dashboard`;
  // fall back to `supabaseUserTrades` only when `trades` is empty so deleted/edited Neon trades are never resurrected).
  const authoritativeUserTrades = React.useMemo(
    () => (trades.length > 0 ? trades : supabaseUserTrades),
    [trades, supabaseUserTrades]
  );

  // Real Trading Summary dynamically computed for the active eligible (non-breached) account
  const currentActiveAccount = React.useMemo(
    () => resolveFallbackActiveAccount(accounts, activeAccountId, fundedWallets),
    [accounts, activeAccountId, fundedWallets]
  );
  const isSelectedAccountDemo = isDemoAccount(currentActiveAccount);

  // Strict check: an account must have balance > 0 AND active trade history (completed trades > 0)
  const isCurrentActiveAccountEligible = currentActiveAccount
    ? isAccountEligibleForTradingSummary(currentActiveAccount, authoritativeUserTrades)
    : false;

  // Filter accounts strictly: accounts with balance of 0 or zero completed trades must not corrupt overall summary
  const eligibleLiveAccounts = React.useMemo(
    () => accounts.filter((acc) => isAccountEligibleForTradingSummary(acc, authoritativeUserTrades)),
    [accounts, authoritativeUserTrades]
  );

  // Calculate overall summary stats strictly using eligible funded accounts with active trade histories
  const tradingSummary = React.useMemo(
    () => computeUserTradingSummary(authoritativeUserTrades, accounts),
    [authoritativeUserTrades, accounts]
  );

  // Filter trades matching canonical UUID, legacy ID, loginId, and demo/personal aliases
  // so Neon PostgreSQL trades always render in Dashboard KPIs, Equity Curve, and Recent Trades.
  const effectiveTrades = React.useMemo(() => {
    if (!currentActiveAccount) return [];
    const allowTierFallback =
      isSelectedAccountDemo || isPersonalLiveAccount(currentActiveAccount);
    return filterTradesMatchingAccount(authoritativeUserTrades, currentActiveAccount, {
      allowTierFallback,
    });
  }, [authoritativeUserTrades, currentActiveAccount, isSelectedAccountDemo]);
  const wonTradesCount = effectiveTrades.filter((t) => normalizeTradeStatus(t.status) === 'won').length;
  const lostTradesCount = effectiveTrades.filter((t) => {
    const s = normalizeTradeStatus(t.status);
    return s === 'lost' || s === 'breached';
  }).length;
  const totalSettled = wonTradesCount + lostTradesCount;
  const winRatePercent = totalSettled > 0 ? Number(((wonTradesCount / totalSettled) * 100).toFixed(1)) : 0;

  const winLossPieData =
    totalSettled > 0
      ? [
          { name: 'Wins (ITM)', value: wonTradesCount, color: '#00e676' },
          { name: 'Losses (OTM)', value: lostTradesCount, color: '#ff334b' },
        ]
      : [{ name: 'No Trades Yet', value: 1, color: '#262b38' }];

  const profitTrajectoryData =
    effectiveTrades.length > 0
      ? effectiveTrades.slice(-30).map((t, idx) => ({
          day: `Trade ${idx + 1}`,
          profit: Number((t.pnl || 0).toFixed(2)),
        }))
      : [{ day: 'Start', profit: 0 }];

  const grossWinAmount = effectiveTrades
    .filter((t) => normalizeTradeStatus(t.status) === 'won')
    .reduce((sum, t) => sum + Math.max(0, t.pnl || 0), 0);
  const grossLossAmount = effectiveTrades
    .filter((t) => {
      const s = normalizeTradeStatus(t.status);
      return s === 'lost' || s === 'breached';
    })
    .reduce((sum, t) => sum + Math.abs(Math.min(0, t.pnl || -t.investment)), 0);
  const profitFactorDisplay =
    grossLossAmount > 0
      ? (grossWinAmount / grossLossAmount).toFixed(2)
      : grossWinAmount > 0
      ? grossWinAmount.toFixed(2)
      : '0.00';

  const computeBucketStats = (bucketTrades: BinaryTrade[]) => {
    const settled = bucketTrades.filter((t) => {
      const s = normalizeTradeStatus(t.status);
      return s === 'won' || s === 'lost' || s === 'breached';
    });
    const wins = settled.filter((t) => normalizeTradeStatus(t.status) === 'won').length;
    return {
      trades: bucketTrades.length,
      winRate: settled.length > 0 ? Number(((wins / settled.length) * 100).toFixed(1)) : 0,
    };
  };

  const durationStats = [
    {
      duration: '30s',
      ...computeBucketStats(effectiveTrades.filter((t) => t.durationSeconds <= 30)),
    },
    {
      duration: '60s',
      ...computeBucketStats(effectiveTrades.filter((t) => t.durationSeconds > 30 && t.durationSeconds <= 60)),
    },
    {
      duration: '3m',
      ...computeBucketStats(effectiveTrades.filter((t) => t.durationSeconds > 60 && t.durationSeconds <= 180)),
    },
    {
      duration: '5m',
      ...computeBucketStats(effectiveTrades.filter((t) => t.durationSeconds > 180)),
    },
  ];

  const isProfileLocked = Boolean(userProfile.profileLocked);
  const kycWithdrawalCheck = canUserWithdraw(userProfile);

  const isMinimalDashboard = new Set<string>(['accounts']).has(activeTab);

  const orderedSwitcherAccounts = React.useMemo(() => {
    const seen = new Set<string>();
    const uniqueEligible = filterEligibleActiveAccounts(accounts, fundedWallets).filter((acc) => {
      if (!acc?.id || seen.has(acc.id)) return false;
      seen.add(acc.id);
      return true;
    });
    const personal = uniqueEligible.filter((acc) => isPersonalLiveAccount(acc));
    const activeFunded = uniqueEligible.filter(
      (acc) => !isPersonalLiveAccount(acc) && !isDemoAccount(acc)
    );
    const demo = uniqueEligible.filter((acc) => isDemoAccount(acc));
    return [...personal, ...activeFunded, ...demo];
  }, [accounts, fundedWallets]);

  const breachedFundedAccounts = React.useMemo(
    () => extractBreachedFundedAccounts(accounts, fundedWallets),
    [accounts, fundedWallets]
  );

  const isDashboardActiveBreached = Boolean(
    currentActiveAccount && isBreachedOrTerminatedAccount(currentActiveAccount, fundedWallets)
  );
  const dashboardActiveIsSoft = isDashboardActiveBreached
    ? isAccountSoftBreached(currentActiveAccount)
    : false;
  const dashboardActiveBreachReason = isDashboardActiveBreached
    ? resolveBreachReasonText(currentActiveAccount, dashboardActiveIsSoft)
    : '';
  const dashboardActiveBreachLabel = isDashboardActiveBreached
    ? resolveBreachAccountLabel(currentActiveAccount)
    : '';

  const activeSwitcherIndex = React.useMemo(() => {
    if (!currentActiveAccount) return 0;
    const idx = orderedSwitcherAccounts.findIndex((a) => a.id === currentActiveAccount.id);
    return idx >= 0 ? idx : 0;
  }, [orderedSwitcherAccounts, currentActiveAccount]);

  const switcherListRef = useRef<HTMLDivElement | null>(null);

  const getCleanAccountMeta = (acc: TradingAccount) => {
    if (isPersonalLiveAccount(acc)) {
      return {
        label: 'Live Account',
        sublabel: 'Self Capital',
        kind: 'live' as const,
      };
    }
    if (isDemoAccount(acc)) {
      return {
        label: 'Demo Account',
        sublabel: 'Virtual Balance',
        kind: 'demo' as const,
      };
    }
    const size = Math.max(0, Number(acc.size || acc.initialBalance || 0));
    return {
      label: size > 0 ? `$${size.toLocaleString('en-US')} Live Funded` : 'Live Funded',
      sublabel: 'Direct Funded',
      kind: 'funded' as const,
    };
  };

  const handleStepAccount = (delta: -1 | 1) => {
    if (orderedSwitcherAccounts.length <= 1) return;
    const nextIndex = Math.max(
      0,
      Math.min(orderedSwitcherAccounts.length - 1, activeSwitcherIndex + delta)
    );
    if (nextIndex === activeSwitcherIndex) return;
    const nextAcc = orderedSwitcherAccounts[nextIndex];
    if (!nextAcc) return;
    soundEngine.playUiClick();
    onSelectAccount(nextAcc.id);
    const listEl = switcherListRef.current;
    const rowEl = listEl?.querySelector<HTMLButtonElement>(`[data-account-idx="${nextIndex}"]`);
    rowEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const formatUsdPlain = (amount: number): string => {
    const safe = Number.isFinite(amount) ? amount : 0;
    return `$${Math.abs(safe).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  const formatSignedUsd = (amount: number): string => {
    const safe = Number.isFinite(amount) ? amount : 0;
    if (Math.abs(safe) < 0.005) return '$0.00';
    return `${safe > 0 ? '+' : '-'}${formatUsdPlain(safe)}`;
  };

  const activeAccountMeta = currentActiveAccount ? getCleanAccountMeta(currentActiveAccount) : null;
  const isSelectedPersonalLive = currentActiveAccount
    ? isPersonalLiveAccount(currentActiveAccount)
    : false;
  const isSelectedFunded = Boolean(
    currentActiveAccount && !isSelectedPersonalLive && !isSelectedAccountDemo
  );

  const selectedFundedWallet = currentActiveAccount
    ? findWalletForAccount(fundedWallets, currentActiveAccount)
    : null;
  const selectedLiveMetrics = currentActiveAccount
    ? resolveLiveFundedAccountMetrics(currentActiveAccount, selectedFundedWallet, {
        preferAccountValues: true,
      })
    : null;

  const selectedBalance = currentActiveAccount
    ? Number(currentActiveAccount.currentBalance ?? currentActiveAccount.equity ?? 0)
    : 0;

  const settledEffectiveTrades = effectiveTrades.filter((t) => {
    const s = normalizeTradeStatus(t.status);
    return s === 'won' || s === 'lost' || s === 'draw' || s === 'breached' || s === 'cancelled';
  });
  const tieTradesCount = effectiveTrades.filter((t) => {
    const s = normalizeTradeStatus(t.status);
    return s === 'draw' || s === 'cancelled';
  }).length;
  const netRealizedPnlRaw = settledEffectiveTrades.reduce(
    (sum, t) => sum + (Number.isFinite(Number(t.pnl)) ? Number(t.pnl) : 0),
    0
  );
  const netRealizedPnl = Math.abs(netRealizedPnlRaw) < 0.005 ? 0 : netRealizedPnlRaw;

  const totalTurnover = effectiveTrades.reduce(
    (sum, t) => sum + Math.max(0, Number(t.investment || 0)),
    0
  );

  const selectedCurrentProfitRaw = isSelectedFunded
    ? selectedLiveMetrics?.netProfit ?? 0
    : netRealizedPnl;
  const selectedCurrentProfit =
    Math.abs(selectedCurrentProfitRaw) < 0.005 ? 0 : selectedCurrentProfitRaw;

  const maxLossLimitPercent = selectedLiveMetrics?.maxDrawdownLimitPercent || 12;
  const maxLossLimitAmount =
    selectedLiveMetrics && selectedLiveMetrics.maxDrawdownLimit > 0
      ? selectedLiveMetrics.maxDrawdownLimit
      : selectedLiveMetrics
      ? (selectedLiveMetrics.initialBalance * maxLossLimitPercent) / 100
      : 0;
  const maxLossUsedAmount = selectedLiveMetrics?.maxDrawdownUsed ?? 0;
  const maxLossRemainingAmount = Math.max(0, maxLossLimitAmount - maxLossUsedAmount);
  const isMaxLossBreached = Boolean(
    isSelectedFunded && maxLossLimitAmount > 0 && maxLossRemainingAmount <= 0
  );

  const fundedProfitSplitPercent = selectedLiveMetrics?.profitSplitPercent || 90;
  const traderProfitSplitAmount = isSelectedFunded
    ? Math.max(0, selectedCurrentProfit * (fundedProfitSplitPercent / 100))
    : isSelectedPersonalLive
    ? Math.max(0, selectedCurrentProfit)
    : 0;

  const pnlToneClass = (value: number): string => {
    if (value > 0.004) return 'text-[#22C55E]';
    if (value < -0.004) return 'text-[#F43F5E]';
    return 'text-[#F5F7FA]';
  };

  const openEffectiveTradesCount = effectiveTrades.filter((t) => t.status === 'active').length;
  const maxLossUsedPercent =
    isSelectedFunded && maxLossLimitAmount > 0
      ? Math.min(100, Math.max(0, (maxLossUsedAmount / maxLossLimitAmount) * 100))
      : 0;

  const winLossBar = computeWinLossBarPercentages(wonTradesCount, lostTradesCount);
  const winLossTieBar = computeWinLossTieBarPercentages(
    wonTradesCount,
    lostTradesCount,
    tieTradesCount
  );
  const profitShareBadge = formatDashboardProfitShareBadge({
    isFunded: isSelectedFunded,
    isPersonalLive: isSelectedPersonalLive,
    fundedSplitPercent: fundedProfitSplitPercent,
  });
  const todayPnlStats = computeTodayRealizedPnl(effectiveTrades);
  const equityCurve = buildEquityCurveSeries({
    trades: effectiveTrades,
    currentBalance: selectedBalance,
    range: equityRange,
  });
  const latestCurvePoint =
    equityCurve.points.length > 0
      ? equityCurve.points[equityCurve.points.length - 1]
      : null;
  const recentTradeRows = buildRecentDashboardTradeRows(effectiveTrades, 5);
  const summaryStats = computeDashboardSummaryStats(effectiveTrades);
  const syncDisplay = resolveSyncStatusDisplay(syncStatus, lastSyncedAt, nowTick);
  const displayWinRate =
    totalSettled > 0
      ? `${winRatePercent.toFixed(1)}%`
      : wonTradesCount + lostTradesCount + tieTradesCount > 0
      ? `${(
          (wonTradesCount / (wonTradesCount + lostTradesCount + tieTradesCount)) *
          100
        ).toFixed(1)}%`
      : '0.0%';

  if (isMinimalDashboard) {
    const hasNetPnl = Math.abs(netRealizedPnl) >= 0.005;
    const isTodayPositive = todayPnlStats.pnl > 0.004;
    const isTodayNegative = todayPnlStats.pnl < -0.004;
    const hasBestTrade = summaryStats.bestTradePnl > 0.004;
    const streakLabel =
      summaryStats.winStreak === 1 ? '1 Win' : `${summaryStats.winStreak} Wins`;

    return (
      <div
        data-testid="minimal-dashboard-view"
        className="min-h-[calc(100vh-80px)] w-full bg-[#090b0f] py-5 sm:py-7 lg:py-8 px-3 sm:px-6 lg:px-8 font-sans overflow-x-clip"
      >
        <div className="max-w-[1260px] mx-auto space-y-4 sm:space-y-5 min-w-0">
          {/* Header & Account Switcher Bar — isolated stacking context above stat grid */}
          <div className="relative z-30 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
            {/* Left: Dashboard title + active account status pill + live sync timestamp */}
            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 min-w-0">
              <h1 className="text-xl sm:text-[26px] font-display font-semibold tracking-tight text-[#F5F7FA] leading-none">
                Dashboard
              </h1>

              {isDashboardActiveBreached && (
                <BreachStatusBadge
                  accountLabel={dashboardActiveBreachLabel}
                  reason={dashboardActiveBreachReason}
                  isSoft={dashboardActiveIsSoft}
                />
              )}

              {currentActiveAccount && activeAccountMeta ? (
                <div
                  data-testid="dashboard-active-account-pill"
                  className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-[#0d1117] border border-white/[0.1] text-[11px] sm:text-xs font-medium text-[#E5E7EB] whitespace-nowrap max-w-full"
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      isDashboardActiveBreached
                        ? dashboardActiveIsSoft
                          ? 'bg-amber-400'
                          : 'bg-[#F43F5E]'
                        : isSelectedAccountDemo
                        ? 'bg-[#7dd3fc]'
                        : 'bg-[#0ecb81]'
                    }`}
                  />
                  <span className="truncate">{activeAccountMeta.label}</span>
                  <span className="text-white/25">·</span>
                  <span className="text-[#8B94A3] truncate">
                    {isDashboardActiveBreached
                      ? dashboardActiveIsSoft
                        ? 'Paused'
                        : 'Breached'
                      : activeAccountMeta.sublabel}
                  </span>
                </div>
              ) : (
                <span className="inline-flex items-center h-7 px-2.5 rounded-full bg-[#0d1117] border border-white/[0.08] text-[11px] text-[#8B94A3]">
                  No account selected
                </span>
              )}

              <span
                data-testid="dashboard-sync-status"
                data-sync-mode={syncDisplay.mode}
                className="inline-flex items-center gap-1.5 text-[11px] text-[#8B94A3] whitespace-nowrap"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    syncDisplay.mode === 'live'
                      ? 'bg-[#0ecb81]'
                      : syncDisplay.mode === 'offline'
                      ? 'bg-[#F43F5E]'
                      : 'bg-[#7dd3fc]'
                  }`}
                />
                <span
                  className={
                    syncDisplay.mode === 'live'
                      ? 'text-[#0ecb81] font-medium'
                      : syncDisplay.mode === 'offline'
                      ? 'text-[#F43F5E] font-medium'
                      : 'text-[#7dd3fc] font-medium'
                  }
                >
                  {syncDisplay.label}
                </span>
                <span className="text-white/20">·</span>
                <span className="text-[#6E7681]">{syncDisplay.detail}</span>
              </span>
            </div>

            {/* Right: Accounts (N) dropdown + Get Funded + Open Terminal -> */}
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-2.5 w-full lg:w-auto shrink-0">
              <div
                ref={accountsDropdownRef}
                data-testid="dashboard-account-switcher"
                className="relative flex-1 sm:flex-none min-w-[130px]"
              >
                <button
                  type="button"
                  data-testid="dashboard-accounts-dropdown-trigger"
                  aria-expanded={isAccountsDropdownOpen}
                  aria-haspopup="listbox"
                  onClick={() => {
                    soundEngine.playUiClick();
                    setIsAccountsDropdownOpen((prev) => !prev);
                  }}
                  className={`w-full sm:w-auto h-9 px-3.5 rounded-lg bg-[#0d1016] hover:bg-[#131822] border text-xs font-medium text-[#E5E7EB] inline-flex items-center justify-between sm:justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                    isAccountsDropdownOpen
                      ? 'border-[#7dd3fc]/45 text-white'
                      : 'border-white/[0.12]'
                  }`}
                >
                  <span>Accounts ({orderedSwitcherAccounts.length})</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-[#9BA3AF] transition-transform duration-200 ${
                      isAccountsDropdownOpen ? 'rotate-180 text-[#7dd3fc]' : ''
                    }`}
                  />
                </button>

                {/* Opaque solid-dark dropdown sitting strictly above stat grid (zero bleed-through) */}
                {isAccountsDropdownOpen && (
                  <div
                    role="listbox"
                    aria-label="Switch trading account"
                    data-testid="dashboard-accounts-dropdown-menu"
                    style={{
                      transition:
                        'transform 200ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms cubic-bezier(0.16, 1, 0.3, 1)',
                    }}
                    className="absolute left-0 sm:left-auto sm:right-0 top-[calc(100%+8px)] z-[60] w-[calc(100vw-24px)] max-w-[320px] sm:w-[320px] rounded-xl bg-[#0c0f15] border border-white/[0.14] shadow-[0_18px_48px_rgba(0,0,0,0.88),0_0_0_1px_rgba(125,211,252,0.06)] overflow-hidden will-change-[transform,opacity]"
                  >
                    <div className="flex items-center justify-between px-3 py-2 border-b border-white/[0.08] bg-[#090b0f]">
                      <span className="text-[11px] font-medium text-[#9BA3AF]">
                        Select Account
                      </span>
                      <span className="text-[10px] font-mono tabular-nums text-[#7D8590]">
                        {orderedSwitcherAccounts.length} total
                      </span>
                    </div>

                    {orderedSwitcherAccounts.length === 0 ? (
                      <div className="p-3.5 text-center space-y-2.5 bg-[#0c0f15]">
                        <p className="text-xs text-[#9BA3AF]">No active accounts available.</p>
                        <button
                          type="button"
                          onClick={() => {
                            setIsAccountsDropdownOpen(false);
                            onOpenChallengeModal();
                          }}
                          className="w-full h-9 px-3 rounded-lg bg-[#0ecb81] hover:bg-[#15db8d] text-[#05120A] text-xs font-semibold transition-colors cursor-pointer"
                        >
                          Get Live Funded Account
                        </button>
                      </div>
                    ) : (
                      <div
                        ref={switcherListRef}
                        className="max-h-[260px] overflow-y-auto p-1.5 space-y-0.5 bg-[#0c0f15]"
                        style={{
                          scrollbarWidth: 'thin',
                          scrollbarColor: 'rgba(255,255,255,0.14) transparent',
                        }}
                      >
                        {orderedSwitcherAccounts.map((acc, idx) => {
                          const meta = getCleanAccountMeta(acc);
                          const isActive = currentActiveAccount?.id === acc.id;
                          const accBreached = isBreachedOrTerminatedAccount(acc, fundedWallets);
                          const accSoft = accBreached && isAccountSoftBreached(acc);
                          const accWallet = findWalletForAccount(fundedWallets, acc);
                          const accBalance =
                            meta.kind === 'funded' && accWallet
                              ? Number(accWallet.current_balance ?? acc.currentBalance ?? 0)
                              : Number(acc.currentBalance ?? acc.equity ?? 0);

                          return (
                            <button
                              key={acc.id}
                              type="button"
                              role="option"
                              aria-selected={isActive}
                              data-account-idx={idx}
                              data-testid={`switcher-account-${acc.id}`}
                              onClick={() => {
                                soundEngine.playUiClick();
                                onSelectAccount(acc.id);
                                setIsAccountsDropdownOpen(false);
                              }}
                              className={`w-full px-2.5 py-2.5 rounded-lg flex items-center justify-between gap-3 text-left transition-colors cursor-pointer border ${
                                isActive
                                  ? 'bg-[#131922] border-[#7dd3fc]/25'
                                  : 'bg-[#0c0f15] border-transparent hover:bg-[#131822]'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                    accBreached
                                      ? accSoft
                                        ? 'bg-amber-400'
                                        : 'bg-[#F43F5E]'
                                      : meta.kind === 'live'
                                      ? 'bg-[#0ecb81]'
                                      : meta.kind === 'funded'
                                      ? 'bg-[#7dd3fc]'
                                      : 'bg-white/35'
                                  }`}
                                />
                                <div className="min-w-0">
                                  <div
                                    className={`text-xs font-medium truncate ${
                                      isActive ? 'text-white' : 'text-[#D1D5DB]'
                                    }`}
                                  >
                                    {meta.label}
                                  </div>
                                  <div
                                    className={`text-[10.5px] truncate ${
                                      accBreached
                                        ? accSoft
                                          ? 'text-amber-400/90'
                                          : 'text-[#F43F5E]/90'
                                        : 'text-[#7D8590]'
                                    }`}
                                  >
                                    {accBreached
                                      ? accSoft
                                        ? 'Paused'
                                        : 'Breached'
                                      : meta.sublabel}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <span
                                  className={`text-xs font-mono tabular-nums font-medium ${
                                    isActive ? 'text-white' : 'text-[#9BA3AF]'
                                  }`}
                                >
                                  {formatDashboardUsd(accBalance)}
                                </span>
                                <span className="w-4 h-4 flex items-center justify-center shrink-0">
                                  {isActive && <Check className="w-3.5 h-3.5 text-[#0ecb81]" />}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                data-testid="dashboard-get-funded-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  onOpenChallengeModal();
                }}
                className="h-9 px-3.5 rounded-lg bg-[#0d1016] hover:bg-[#131822] border border-white/[0.12] hover:border-white/[0.2] text-xs font-medium text-[#E5E7EB] inline-flex items-center justify-center transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Get Funded
              </button>

              {currentActiveAccount && !isDashboardActiveBreached && (
                <button
                  type="button"
                  data-testid="dashboard-open-terminal-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    onOpenTerminal(currentActiveAccount.id);
                  }}
                  className="flex-1 sm:flex-none h-9 px-3.5 sm:px-4 rounded-lg bg-[#0ecb81] hover:bg-[#15db8d] text-[#05120A] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>Open Terminal</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Unified 4x2 KPI Grid Card */}
          <section
            aria-label="Account performance overview"
            data-testid="dashboard-stat-grid"
            className="relative z-10 rounded-2xl border border-white/[0.08] bg-white/[0.07] overflow-hidden"
          >
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-px">
              {/* Row 1, Cell 1: Balance */}
              <div className="bg-[#0b0e14] p-4 sm:p-5 flex flex-col justify-between gap-2.5 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <Wallet className="w-3.5 h-3.5 text-[#6E7681] shrink-0" />
                  <span className="text-[11px] sm:text-xs font-medium text-[#8B94A3] truncate">
                    Balance
                  </span>
                </div>
                <div
                  data-testid="dashboard-stat-balance"
                  className="text-lg sm:text-[26px] leading-tight font-mono tabular-nums font-semibold tracking-tight text-[#F5F7FA] truncate"
                >
                  {formatDashboardUsd(selectedBalance)}
                </div>
                <span className="text-[10.5px] sm:text-[11.5px] text-[#6E7681] truncate">
                  {isSelectedFunded && selectedLiveMetrics
                    ? `Starting ${formatDashboardUsd(selectedLiveMetrics.initialBalance)}`
                    : isSelectedPersonalLive
                    ? 'Self-capital balance'
                    : isSelectedAccountDemo
                    ? 'Virtual practice balance'
                    : 'Current account balance'}
                </span>
              </div>

              {/* Row 1, Cell 2: Loss Limit */}
              <div className="bg-[#0b0e14] p-4 sm:p-5 flex flex-col justify-between gap-2.5 min-w-0">
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <Shield className="w-3.5 h-3.5 text-[#6E7681] shrink-0" />
                    <span className="text-[11px] sm:text-xs font-medium text-[#8B94A3] truncate">
                      Loss Limit
                    </span>
                  </div>
                  {isSelectedFunded && (
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.08] text-[10px] font-mono tabular-nums text-[#CBD5E1] shrink-0">
                      {maxLossLimitPercent}% DD
                    </span>
                  )}
                </div>
                <div
                  data-testid="dashboard-stat-loss-limit"
                  className={`text-lg sm:text-[26px] leading-tight font-mono tabular-nums font-semibold tracking-tight truncate ${
                    isSelectedFunded && isMaxLossBreached
                      ? 'text-[#F43F5E]'
                      : 'text-[#F5F7FA]'
                  }`}
                >
                  {isSelectedFunded ? formatDashboardUsd(maxLossRemainingAmount) : 'No Limit'}
                </div>
                {isSelectedFunded ? (
                  <div className="space-y-1">
                    <div className="w-full h-1 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-[width] duration-300 ${
                          maxLossUsedPercent >= 80
                            ? 'bg-[#F43F5E]'
                            : maxLossUsedPercent > 0
                            ? 'bg-[#7dd3fc]'
                            : 'bg-[#0ecb81]'
                        }`}
                        style={{
                          width: `${maxLossUsedPercent > 0 ? Math.max(4, maxLossUsedPercent) : 0}%`,
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-[#6E7681] font-mono tabular-nums">
                      <span>Buffer left</span>
                      <span>{formatDashboardUsd(maxLossUsedAmount)} used</span>
                    </div>
                  </div>
                ) : (
                  <span className="text-[10.5px] sm:text-[11.5px] text-[#6E7681] truncate">
                    {isSelectedPersonalLive ? 'No drawdown cap' : 'Practice account'}
                  </span>
                )}
              </div>

              {/* Row 1, Cell 3: Today's P&L */}
              <div className="bg-[#0b0e14] p-4 sm:p-5 flex flex-col justify-between gap-2.5 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <BarChart2 className="w-3.5 h-3.5 text-[#6E7681] shrink-0" />
                  <span className="text-[11px] sm:text-xs font-medium text-[#8B94A3] truncate">
                    Today&apos;s P&amp;L
                  </span>
                </div>
                <div
                  data-testid="dashboard-stat-profit"
                  className={`text-lg sm:text-[26px] leading-tight font-mono tabular-nums font-semibold tracking-tight truncate ${
                    isTodayNegative ? 'text-[#F43F5E]' : 'text-[#0ecb81]'
                  }`}
                >
                  {formatDashboardSignedUsd(todayPnlStats.pnl)}
                </div>
                <span className="text-[10.5px] sm:text-[11.5px] text-[#6E7681] truncate">
                  {todayPnlStats.count > 0
                    ? `${todayPnlStats.count} closed today`
                    : isTodayPositive || isTodayNegative
                    ? 'Active session'
                    : 'Active session'}
                </span>
              </div>

              {/* Row 1, Cell 4: Profit Share */}
              <div className="bg-[#0b0e14] p-4 sm:p-5 flex flex-col justify-between gap-2.5 min-w-0">
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <Users className="w-3.5 h-3.5 text-[#6E7681] shrink-0" />
                    <span className="text-[11px] sm:text-xs font-medium text-[#8B94A3] truncate">
                      Profit Share
                    </span>
                  </div>
                  <span
                    data-testid="dashboard-profit-share-badge"
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 border ${
                      profitShareBadge.isMuted
                        ? 'bg-white/[0.04] border-white/[0.08] text-[#8B94A3]'
                        : isSelectedFunded
                        ? 'bg-[#7dd3fc]/10 border-[#7dd3fc]/25 text-[#bae6fd]'
                        : 'bg-[#0ecb81]/10 border-[#0ecb81]/25 text-[#0ecb81]'
                    }`}
                  >
                    {profitShareBadge.label}
                  </span>
                </div>
                <div
                  data-testid="dashboard-stat-profit-share"
                  className={`text-lg sm:text-[26px] leading-tight font-mono tabular-nums font-semibold tracking-tight truncate ${
                    !isSelectedAccountDemo && traderProfitSplitAmount > 0
                      ? 'text-[#0ecb81]'
                      : 'text-[#F5F7FA]'
                  }`}
                >
                  {isSelectedAccountDemo ? '$0.00' : formatDashboardUsd(traderProfitSplitAmount)}
                </div>
                <span className="text-[10.5px] sm:text-[11.5px] text-[#6E7681] truncate">
                  {isSelectedFunded
                    ? traderProfitSplitAmount > 0
                      ? 'Eligible funded payout'
                      : 'No withdrawable profit'
                    : isSelectedPersonalLive
                    ? 'Full self-capital profit'
                    : 'Not applicable on demo'}
                </span>
              </div>

              {/* Row 2, Cell 1: Total Trades */}
              <div className="bg-[#0b0e14] p-4 sm:p-5 flex flex-col justify-between gap-2.5 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <ArrowLeftRight className="w-3.5 h-3.5 text-[#6E7681] shrink-0" />
                  <span className="text-[11px] sm:text-xs font-medium text-[#8B94A3] truncate">
                    Total Trades
                  </span>
                </div>
                <div
                  data-testid="dashboard-stat-total-trades"
                  className="text-lg sm:text-[26px] leading-tight font-mono tabular-nums font-semibold tracking-tight text-[#F5F7FA]"
                >
                  {settledEffectiveTrades.length.toLocaleString('en-US')}
                </div>
                <span className="text-[10.5px] sm:text-[11.5px] text-[#6E7681] truncate">
                  {openEffectiveTradesCount > 0
                    ? `Closed · ${openEffectiveTradesCount.toLocaleString('en-US')} open`
                    : 'Closed trades'}
                </span>
              </div>

              {/* Row 2, Cell 2: Win Rate + segmented win/tie/loss bar */}
              <div className="bg-[#0b0e14] p-4 sm:p-5 flex flex-col justify-between gap-2.5 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <TrendingUp className="w-3.5 h-3.5 text-[#6E7681] shrink-0" />
                  <span className="text-[11px] sm:text-xs font-medium text-[#8B94A3] truncate">
                    Win Rate
                  </span>
                </div>
                <div
                  data-testid="dashboard-stat-win-rate"
                  className="text-lg sm:text-[26px] leading-tight font-mono tabular-nums font-semibold tracking-tight text-[#F5F7FA]"
                >
                  {displayWinRate}
                </div>
                <div className="space-y-1.5">
                  <div
                    data-testid="dashboard-win-loss-bar"
                    className="w-full h-1 rounded-full bg-white/[0.08] overflow-hidden flex"
                  >
                    {(winLossTieBar.hasData || winLossBar.hasData) && (
                      <>
                        {winLossTieBar.winWidthPct > 0 && (
                          <div
                            className="h-full bg-[#0ecb81]"
                            style={{ width: `${winLossTieBar.winWidthPct}%` }}
                          />
                        )}
                        {winLossTieBar.tieWidthPct > 0 && (
                          <div
                            className="h-full bg-[#64748B]"
                            style={{ width: `${winLossTieBar.tieWidthPct}%` }}
                          />
                        )}
                        {winLossTieBar.lossWidthPct > 0 && (
                          <div
                            className="h-full bg-[#F43F5E]"
                            style={{ width: `${winLossTieBar.lossWidthPct}%` }}
                          />
                        )}
                      </>
                    )}
                  </div>
                  <span className="block text-[10.5px] sm:text-[11.5px] text-[#6E7681] truncate">
                    {wonTradesCount.toLocaleString('en-US')} won ·{' '}
                    {lostTradesCount.toLocaleString('en-US')} lost ·{' '}
                    {tieTradesCount.toLocaleString('en-US')} tie
                  </span>
                </div>
              </div>

              {/* Row 2, Cell 3: Total Net P&L */}
              <div className="bg-[#0b0e14] p-4 sm:p-5 flex flex-col justify-between gap-2.5 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <CreditCard className="w-3.5 h-3.5 text-[#6E7681] shrink-0" />
                  <span className="text-[11px] sm:text-xs font-medium text-[#8B94A3] truncate">
                    Total Net P&amp;L
                  </span>
                </div>
                <div
                  data-testid="dashboard-net-pnl"
                  className={`text-lg sm:text-[26px] leading-tight font-mono tabular-nums font-semibold tracking-tight truncate ${
                    hasNetPnl ? pnlToneClass(netRealizedPnl) : 'text-[#8B94A3]'
                  }`}
                >
                  {formatDashboardSignedUsd(netRealizedPnl)}
                </div>
                <span className="text-[10.5px] sm:text-[11.5px] text-[#6E7681] truncate">
                  {resolveNetPnlSublabel(settledEffectiveTrades.length, netRealizedPnl)}
                </span>
              </div>

              {/* Row 2, Cell 4: Total Turnover */}
              <div className="bg-[#0b0e14] p-4 sm:p-5 flex flex-col justify-between gap-2.5 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <RefreshCw className="w-3.5 h-3.5 text-[#6E7681] shrink-0" />
                  <span className="text-[11px] sm:text-xs font-medium text-[#8B94A3] truncate">
                    Total Turnover
                  </span>
                </div>
                <div
                  data-testid="dashboard-stat-turnover"
                  className="text-lg sm:text-[26px] leading-tight font-mono tabular-nums font-semibold tracking-tight text-[#F5F7FA] truncate"
                >
                  {formatDashboardUsd(totalTurnover)}
                </div>
                <span className="text-[10.5px] sm:text-[11.5px] text-[#6E7681] truncate">
                  {effectiveTrades.length === 0 ? 'No volume recorded' : 'Total traded volume'}
                </span>
              </div>
            </div>
          </section>

          {/* Middle Analytics Row: Equity Curve (~58%) + Recent Trades (~42%) */}
          <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
            {/* Equity Curve Card */}
            <section
              aria-label="Equity Curve"
              data-testid="dashboard-equity-curve-card"
              className="lg:col-span-7 rounded-2xl border border-white/[0.08] bg-[#0b0e14] p-4 sm:p-5 flex flex-col min-w-0"
            >
              <div className="flex items-center justify-between gap-3 mb-3">
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-[15px] font-semibold text-[#F5F7FA] truncate">
                    Equity Curve
                  </h2>
                  {!equityCurve.hasTradesInRange && (
                    <p className="text-[11px] text-[#6E7681] truncate">
                      Live baseline · No trades in {equityRange}
                    </p>
                  )}
                </div>

                <div
                  role="tablist"
                  aria-label="Equity curve timeframe"
                  className="inline-flex items-center p-0.5 rounded-lg bg-[#090b0f] border border-white/[0.08] shrink-0"
                >
                  {EQUITY_CURVE_RANGES.map((range) => {
                    const isSelected = equityRange === range;
                    return (
                      <button
                        key={range}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        data-testid={`equity-range-${range}`}
                        onClick={() => {
                          soundEngine.playUiClick();
                          setEquityRange(range);
                        }}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#1a202c] text-[#F5F7FA]'
                            : 'text-[#6E7681] hover:text-[#CBD5E1]'
                        }`}
                      >
                        {range}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="relative flex-1 min-h-[220px] sm:min-h-[240px] w-full">
                <ResponsiveContainer width="100%" height={232}>
                  <AreaChart
                    data={equityCurve.points}
                    margin={{ top: 26, right: 8, left: 0, bottom: 2 }}
                  >
                    <defs>
                      <linearGradient id="bftEquityGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#0ecb81" stopOpacity={0.28} />
                        <stop offset="85%" stopColor="#0ecb81" stopOpacity={0.02} />
                        <stop offset="100%" stopColor="#0ecb81" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      stroke="rgba(255,255,255,0.06)"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: '#6E7681', fontSize: 11 }}
                      minTickGap={28}
                      dy={6}
                    />
                    <YAxis
                      orientation="right"
                      domain={[equityCurve.minEquity, equityCurve.maxEquity]}
                      axisLine={false}
                      tickLine={false}
                      width={60}
                      tick={{ fill: '#6E7681', fontSize: 11 }}
                      tickFormatter={(val: number) =>
                        `$${Math.round(val).toLocaleString('en-US')}`
                      }
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0c0f15',
                        borderColor: 'rgba(255,255,255,0.12)',
                        borderRadius: '10px',
                        fontSize: '12px',
                        color: '#F5F7FA',
                        boxShadow: '0 12px 28px rgba(0,0,0,0.65)',
                      }}
                      labelStyle={{ color: '#8B94A3', marginBottom: '2px' }}
                      formatter={(value: unknown) => [
                        formatDashboardUsd(Number(value ?? 0)),
                        'Equity',
                      ]}
                    />
                    <Area
                      type="monotone"
                      dataKey="equity"
                      stroke="#0ecb81"
                      strokeWidth={2}
                      fill="url(#bftEquityGrad)"
                      isAnimationActive={false}
                      activeDot={{
                        r: 5,
                        fill: '#0ecb81',
                        stroke: '#0b0e14',
                        strokeWidth: 2,
                      }}
                    />
                    {latestCurvePoint && (
                      <ReferenceDot
                        x={latestCurvePoint.label}
                        y={latestCurvePoint.equity}
                        r={4.5}
                        fill="#0ecb81"
                        stroke="rgba(14,203,129,0.35)"
                        strokeWidth={5}
                        label={{
                          value: formatDashboardUsd(equityCurve.latestEquity),
                          position: 'top',
                          offset: 12,
                          fill: '#F5F7FA',
                          fontSize: 12,
                          fontWeight: 600,
                          textAnchor: 'end',
                        }}
                      />
                    )}
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* Recent Trades Card */}
            <section
              aria-label="Recent Trades"
              data-testid="dashboard-recent-trades-card"
              className="lg:col-span-5 rounded-2xl border border-white/[0.08] bg-[#0b0e14] p-4 sm:p-5 flex flex-col min-w-0"
            >
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-sm sm:text-[15px] font-semibold text-[#F5F7FA] truncate">
                  Recent Trades
                </h2>
                <button
                  type="button"
                  data-testid="dashboard-view-all-trades-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    setActiveTab('analytics');
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#0ecb81] hover:text-[#2ae39a] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>View All</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {recentTradeRows.length === 0 ? (
                <div className="flex-1 min-h-[200px] flex flex-col items-center justify-center text-center rounded-xl border border-dashed border-white/[0.08] bg-[#090b0f]/50 px-4 py-6">
                  <ArrowLeftRight className="w-5 h-5 text-[#6E7681] mb-2" />
                  <p className="text-xs font-medium text-[#CBD5E1]">No trades yet</p>
                  <p className="text-[11px] text-[#6E7681] mt-1 max-w-[220px]">
                    Open the terminal to place a trade and track live performance here.
                  </p>
                </div>
              ) : (
                <div className="w-full overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/[0.06] text-[11px] font-medium text-[#6E7681]">
                        <th className="py-2 pr-2 font-medium">Asset</th>
                        <th className="py-2 px-2 font-medium">Type</th>
                        <th className="py-2 px-2 font-medium text-right">Amount</th>
                        <th className="py-2 px-2 font-medium text-right">Result</th>
                        <th className="py-2 pl-2 font-medium text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05] text-xs">
                      {recentTradeRows.map((row) => {
                        const isOpen = row.status === 'active';
                        const isWin = row.pnl > 0.004;
                        const isLoss = row.pnl < -0.004;
                        return (
                          <tr
                            key={row.id}
                            className="hover:bg-white/[0.02] transition-colors"
                          >
                            <td className="py-3 pr-2 font-medium text-[#E5E7EB] whitespace-nowrap">
                              {row.asset}
                            </td>
                            <td
                              className={`py-3 px-2 font-medium whitespace-nowrap ${
                                row.isBuy ? 'text-[#0ecb81]' : 'text-[#F43F5E]'
                              }`}
                            >
                              {row.typeLabel}
                            </td>
                            <td className="py-3 px-2 font-mono tabular-nums text-[#CBD5E1] text-right whitespace-nowrap">
                              {formatDashboardUsd(row.amount)}
                            </td>
                            <td
                              className={`py-3 px-2 font-mono tabular-nums text-right whitespace-nowrap ${
                                isOpen
                                  ? 'text-[#7dd3fc]'
                                  : isWin
                                  ? 'text-[#0ecb81]'
                                  : isLoss
                                  ? 'text-[#F43F5E]'
                                  : 'text-[#8B94A3]'
                              }`}
                            >
                              {isOpen ? 'Open' : formatDashboardSignedUsd(row.pnl)}
                            </td>
                            <td className="py-3 pl-2 font-mono tabular-nums text-[#8B94A3] text-right whitespace-nowrap">
                              {row.timeLabel}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          {/* 3-Column Summary Strip */}
          <section
            aria-label="Trading highlights"
            data-testid="dashboard-summary-strip"
            className="relative z-10 rounded-xl border border-white/[0.08] bg-white/[0.07] overflow-hidden"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-px">
              <div className="bg-[#0b0e14] px-4 sm:px-5 py-3.5 sm:py-4 flex flex-col gap-1 min-w-0">
                <span className="text-[11px] font-medium text-[#6E7681]">
                  Most Traded Asset
                </span>
                <span className="text-base sm:text-lg font-semibold text-[#F5F7FA] truncate">
                  {summaryStats.mostTradedAsset}
                </span>
              </div>

              <div className="bg-[#0b0e14] px-4 sm:px-5 py-3.5 sm:py-4 flex flex-col gap-1 min-w-0">
                <span className="text-[11px] font-medium text-[#6E7681]">
                  Best Trade
                </span>
                <span
                  className={`text-base sm:text-lg font-mono tabular-nums font-semibold truncate ${
                    hasBestTrade ? 'text-[#0ecb81]' : 'text-[#8B94A3]'
                  }`}
                >
                  {hasBestTrade
                    ? formatDashboardSignedUsd(summaryStats.bestTradePnl)
                    : '$0.00'}
                </span>
              </div>

              <div className="bg-[#0b0e14] px-4 sm:px-5 py-3.5 sm:py-4 flex flex-col gap-1 min-w-0">
                <span className="text-[11px] font-medium text-[#6E7681]">
                  Win Streak
                </span>
                <span
                  className={`text-base sm:text-lg font-semibold truncate ${
                    summaryStats.winStreak > 0 ? 'text-[#0ecb81]' : 'text-[#8B94A3]'
                  }`}
                >
                  {streakLabel}
                </span>
              </div>
            </div>
          </section>

          {/* Read-Only Breached Funded Accounts Section (PC & Mobile) */}
          <BreachedFundedAccountsSection
            accounts={breachedFundedAccounts}
            onOpenRules={onOpenRules}
          />

          {/* Bottom Full-Width Discipline Strip */}
          <footer
            data-testid="dashboard-discipline-banner"
            className="relative z-10 w-full rounded-xl border border-white/[0.08] border-l-2 border-l-[#0ecb81] bg-[#0b0e14] px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
          >
            <p className="text-xs sm:text-[13px] text-[#9BA3AF]">
              One clean setup beats ten rushed entries
            </p>
            <span className="text-[11px] sm:text-xs font-medium text-[#6E7681] whitespace-nowrap shrink-0">
              Trading Discipline
            </span>
          </footer>
        </div>
      </div>
    );
  }

  if (new Set<string>(['affiliate']).has(activeTab)) {
    return (
      <div
        data-testid="affiliate-only-view"
        className="min-h-[calc(100vh-80px)] w-full bg-[#090b0f] py-4 sm:py-10 px-3 sm:px-6 lg:px-8 font-sans overflow-x-clip"
      >
        <div className="max-w-5xl mx-auto min-w-0">
          <AffiliateDashboard
            userProfile={userProfile}
            referrals={referrals}
            payouts={payouts}
            onAddPayout={onAddPayout}
            onOpenChallengeModal={onOpenChallengeModal}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      style={{ touchAction: 'pan-y' }}
      className="py-3 sm:py-10 max-w-6xl mx-auto px-2.5 sm:px-6 lg:px-8 font-sans w-full max-w-full overflow-y-visible touch-pan-y"
    >
      {withdrawalBlockNotice && (
        <div
          data-testid="withdrawal-blocked-alert"
          className="mb-4 p-3 rounded-xl bg-rose-950/90 border border-rose-500 text-xs font-mono text-rose-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <Ban className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="font-bold text-white">{withdrawalBlockNotice}</span>
          </div>
          <button
            type="button"
            data-testid="resolve-withdrawal-block-btn"
            onClick={() => {
              setWithdrawalBlockNotice(null);
              if (
                withdrawalBlockNotice.toLowerCase().includes('2fa') ||
                withdrawalBlockNotice.toLowerCase().includes('two-factor')
              ) {
                setActiveTab('profile');
                setKycMobileStep(1);
              } else {
                setActiveTab('kyc');
                setKycMobileStep(2);
              }
            }}
            className="px-3 py-1 rounded-lg bg-[#22C55E] text-white font-bold text-[11px] uppercase cursor-pointer shrink-0 hover:bg-[#16A34A] transition-colors"
          >
            {withdrawalBlockNotice.toLowerCase().includes('2fa') ||
            withdrawalBlockNotice.toLowerCase().includes('two-factor')
              ? 'Enable 2FA'
              : 'Verify KYC'}
          </button>
        </div>
      )}

      {/* Tab 1: My Trading Accounts */}
      {activeTab === 'accounts' && (
        <div className="space-y-4">
          {dashboardToast && (
            <div
              data-testid="dashboard-toast-banner"
              className={`p-3.5 rounded-xl border text-xs font-mono flex items-center justify-between gap-3 ${
                dashboardToast.type === 'success'
                  ? 'bg-emerald-950/85 border-emerald-500/50 text-emerald-200'
                  : 'bg-rose-950/85 border-rose-500/50 text-rose-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {dashboardToast.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span>
                  <strong className="text-white">{dashboardToast.title}:</strong>{' '}
                  {dashboardToast.message}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDashboardToast(null)}
                className="text-slate-400 hover:text-white text-xs font-bold cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Overall Trading Summary Card: Displayed ONLY on Real, Instant, or Challenge Accounts */}
          {!isSelectedAccountDemo && (
            <div
              data-testid="dashboard-trades-summary-card"
              className="p-4 sm:p-6 rounded-2xl bg-[#11141A] border border-white/[0.08] mb-4 font-mono"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 sm:pb-4 border-b border-white/[0.08]">
                <div className="flex items-center gap-2.5 sm:gap-3">
                  <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center text-[#22C55E] shrink-0">
                    <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm sm:text-lg font-display font-bold text-[#F5F7FA] flex flex-wrap items-center gap-2">
                      <span>Overall Trading Summary</span>
                      {tradingSummary.totalTradesCount > 0 ? (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-bold border border-emerald-500/30">
                          {tradingSummary.totalTradesCount} Total Trades
                        </span>
                      ) : (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-white/[0.06] text-[#9BA3AF] font-bold border border-white/[0.08]">
                          0 Trades
                        </span>
                      )}
                      {!isCurrentActiveAccountEligible && (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 font-medium border border-sky-400/30">
                          {Number(currentActiveAccount?.currentBalance ?? currentActiveAccount?.equity ?? 0) <= 0
                            ? 'Unfunded Live Account ($0 Balance)'
                            : '0 Executed Trades'}
                        </span>
                      )}
                    </h3>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t border-white/5 sm:border-t-0">
                  <span className="text-[10px] text-[#9BA3AF] uppercase font-mono sm:hidden">
                    Total Net Profit/Loss
                  </span>
                  <div className="text-right">
                    <span className="text-[10px] text-[#9BA3AF] hidden sm:block uppercase font-mono">
                      Total Net Profit / Loss
                    </span>
                    <span
                      data-testid="summary-net-pnl"
                      className={`text-sm sm:text-lg font-black ${
                        tradingSummary.totalTradesCount > 0 && tradingSummary.totalNetProfitLoss > 0
                          ? 'text-emerald-400'
                          : tradingSummary.totalTradesCount > 0 && tradingSummary.totalNetProfitLoss < 0
                          ? 'text-rose-400'
                          : 'text-[#F5F7FA]'
                      }`}
                    >
                      {tradingSummary.totalTradesCount > 0 ? tradingSummary.formattedNetProfitLoss : '$0.00'}
                    </span>
                  </div>
                </div>
              </div>

              {tradingSummary.totalTradesCount === 0 && (
                <div className="mt-3 py-2 px-3 rounded-lg bg-[#0B0D10] border border-white/[0.06] flex items-center gap-2 text-xs text-[#9BA3AF]">
                  <Info className="w-3.5 h-3.5 text-[#9BA3AF] shrink-0" />
                  <span>
                    No active accounts with completed trades. Default zero / empty states displayed.
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 mt-3 sm:mt-4">
                <div className="p-3 sm:p-3.5 rounded-xl bg-[#0B0D10] border border-white/[0.08]">
                  <span className="text-[10px] text-[#9BA3AF] block uppercase font-mono">
                    Total Trades Count
                  </span>
                  <span
                    data-testid="summary-total-trades"
                    className="text-sm sm:text-base font-black text-white mt-1 block"
                  >
                    {tradingSummary.totalTradesCount > 0 ? tradingSummary.totalTradesCount : '0'}
                  </span>
                  <span className="text-[10px] text-[#9BA3AF] block mt-0.5">
                    {tradingSummary.totalCompletedTrades > 0
                      ? `${tradingSummary.winningTradesCount}W / ${tradingSummary.losingTradesCount}L (${tradingSummary.totalCompletedTrades} Settled)`
                      : '0 Settled'}
                  </span>
                </div>

                <div className="p-3 sm:p-3.5 rounded-xl bg-[#0B0D10] border border-white/[0.08]">
                  <span className="text-[10px] text-[#9BA3AF] block uppercase font-mono">
                    Win Rate (%)
                  </span>
                  <span
                    data-testid="summary-win-rate"
                    className="text-sm sm:text-base font-black text-sky-300 mt-1 block"
                  >
                    {tradingSummary.totalCompletedTrades > 0 ? tradingSummary.formattedWinRate : 'N/A'}
                  </span>
                  <span className="text-[10px] text-[#9BA3AF] block mt-0.5">
                    Wins / Completed Trades
                  </span>
                </div>

                <div className="p-3 sm:p-3.5 rounded-xl bg-[#0B0D10] border border-white/[0.08]">
                  <span className="text-[10px] text-[#9BA3AF] block uppercase font-mono">
                    Total Net Profit/Loss
                  </span>
                  <span
                    className={`text-sm sm:text-base font-black mt-1 block ${
                      tradingSummary.totalTradesCount > 0 && tradingSummary.totalNetProfitLoss > 0
                        ? 'text-emerald-400'
                        : tradingSummary.totalTradesCount > 0 && tradingSummary.totalNetProfitLoss < 0
                        ? 'text-rose-400'
                        : 'text-[#F5F7FA]'
                    }`}
                  >
                    {tradingSummary.totalTradesCount > 0 ? tradingSummary.formattedNetProfitLoss : '$0.00'}
                  </span>
                  <span className="text-[10px] text-[#9BA3AF] block mt-0.5">
                    Realized Net P&amp;L
                  </span>
                </div>

                <div className="p-3 sm:p-3.5 rounded-xl bg-[#0B0D10] border border-white/[0.08]">
                  <span className="text-[10px] text-[#9BA3AF] block uppercase font-mono">
                    Total Volume Traded
                  </span>
                  <span
                    data-testid="summary-total-volume"
                    className="text-sm sm:text-base font-black text-[#F5F7FA] mt-1 block"
                  >
                    {tradingSummary.totalTradesCount > 0 ? tradingSummary.formattedVolumeTraded : '$0.00'}
                  </span>
                  <span className="text-[10px] text-[#9BA3AF] block mt-0.5">
                    Cumulative Stake Volume
                  </span>
                </div>
              </div>
            </div>
          )}

          {accounts.length === 0 ? (
            <div
              data-testid="no-active-account-state"
              className="p-8 sm:p-12 rounded-3xl bg-[#11141A] border border-white/[0.08] text-center max-w-3xl mx-auto my-4"
            >
              <div className="flex items-center justify-center mx-auto mb-4">
                <BftLogo
                  imgClassName="h-16 sm:h-20 w-auto"
                  testId="dashboard-empty-bft-logo"
                  alt="BFT Bull Logo"
                />
              </div>

              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] text-[#9BA3AF] text-[11px] font-mono font-bold uppercase tracking-wider mb-3">
                Account Status: No Active Account
              </span>

              <h2 className="text-2xl sm:text-3xl font-display font-bold text-[#F5F7FA]">
                No Active Account
              </h2>

              <p className="text-xs sm:text-sm text-[#9BA3AF] max-w-xl mx-auto mt-2 leading-relaxed">
                Welcome to Binary Funded Trader,{' '}
                <strong className="text-white">{userProfile.fullName || userProfile.email}</strong>. You have not
                yet purchased a Direct Live Funded account. Select a funded account plan below to
                receive your live OTC trading terminal credentials immediately.
              </p>

              <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
                <button
                  type="button"
                  data-testid="choose-plan-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    onOpenChallengeModal();
                  }}
                  className="w-full sm:w-auto px-6 py-3.5 min-h-[44px] rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-white font-bold text-xs sm:text-sm font-mono uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <ShoppingBag className="w-4 h-4" />
                  <span>Choose a Plan / Get Funded</span>
                  <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                </button>

                {onNavigateToPricing && (
                  <button
                    type="button"
                    data-testid="browse-all-plans-btn"
                    onClick={() => {
                      soundEngine.playUiClick();
                      onNavigateToPricing();
                    }}
                    className="w-full sm:w-auto px-6 py-3.5 min-h-[44px] rounded-xl bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.12] text-white font-bold text-xs sm:text-sm font-mono flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <span>Compare All Funded Plans</span>
                  </button>
                )}
              </div>

              <div className="mt-8 pt-6 border-t border-white/[0.08] grid grid-cols-1 sm:grid-cols-3 gap-3 text-left font-mono text-xs">
                <div className="p-3.5 rounded-xl bg-[#0B0D10] border border-white/[0.08]">
                  <div className="text-[#F5F7FA] font-bold">1. Choose Direct Live Funded</div>
                  <div className="text-[11px] text-[#9BA3AF] mt-1">
                    Select Direct Live Funded capital from $5,000 ($139) up to $200,000 ($4,499).
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#0B0D10] border border-white/[0.08]">
                  <div className="text-sky-300 font-bold">2. Complete KYC</div>
                  <div className="text-[11px] text-[#9BA3AF] mt-1">
                    Lock your personal details & upload ID for automated 2-minute verification.
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#0B0D10] border border-white/[0.08]">
                  <div className="text-[#22C55E] font-bold">3. 3-Min USDT Payouts</div>
                  <div className="text-[11px] text-[#9BA3AF] mt-1">
                    Trade OTC binary options & withdraw up to 90% profit split via TRC-20.
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 font-mono">
                <div className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                  Active Trading Accounts ({accounts.length})
                </div>
                <div className="text-[11px] text-slate-400">
                  {accounts.filter((a) => !isPersonalLiveAccount(a) && !isDemoAccount(a)).length} Direct Live Funded ·{' '}
                  {accounts.filter((a) => isPersonalLiveAccount(a)).length} Personal Live
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {accounts.map((acc, accIdx) => {
                const profit = Number((acc.currentBalance - acc.initialBalance).toFixed(2));
                const isPersonal = isPersonalLiveAccount(acc);
                const isDemo = isDemoAccount(acc);
                const isFundedCard = !isPersonal && !isDemo;
                const matchedWallet = isFundedCard ? findWalletForAccount(fundedWallets, acc) : null;
                const isRealFunded =
                  isFundedCard && Boolean(isRealFundedAccount(acc) || matchedWallet?.is_real_funded);
                const isPassedChallenge =
                  isFundedCard &&
                  !isRealFunded &&
                  Boolean(isPassedChallengeAccount(acc) || matchedWallet?.account_status === 'PASSED');
                const isLive = isRealFunded || isLiveFundedAccount(acc);
                const hasUnlockedCertificate =
                  isFundedCard &&
                  Boolean(
                    acc.certificate_unlocked ||
                      matchedWallet?.certificate_unlocked ||
                      isPassedChallenge ||
                      (isRealFunded && (acc.certificateId || matchedWallet?.certificate_id))
                  );
                const rfAllowance = isRealFunded
                  ? calculateRealFundedWithdrawalAllowance(acc)
                  : null;
                const badgeMeta = resolveAccountBadgeMeta({
                  ...acc,
                  account_tier: isRealFunded
                    ? 'REAL_FUNDED'
                    : isPersonal
                    ? 'LIVE'
                    : isDemo
                    ? 'DEMO'
                    : 'CHALLENGE',
                  status: isPassedChallenge ? 'passed' : acc.status,
                });
                const challengeTarget = getChallengeProfitTarget(
                  acc,
                  matchedWallet?.completed_profitable_days
                );
                const progressPct = challengeTarget.isChallenge
                  ? Math.min(100, Math.max(0, (Math.max(0, profit) / Math.max(1, challengeTarget.targetAmount)) * 100))
                  : 100;

                const breachState = isFundedCard
                  ? resolveFundedWalletBreachState(matchedWallet, acc, nowTick)
                  : null;

                const isHardBreached = isFundedCard
                  ? Boolean(breachState?.isHardBreach)
                  : isAccountHardBreached(acc);
                const isSoftBreached = isFundedCard
                  ? Boolean(breachState?.isSoftBreach)
                  : isAccountSoftBreached(acc);
                const statusBadgeText = isHardBreached
                  ? 'HARD BREACH'
                  : isSoftBreached
                  ? 'SOFT BREACH'
                  : isPassedChallenge
                  ? 'PASSED'
                  : isRealFunded
                  ? 'ACTIVE FUNDED'
                  : acc.status.toUpperCase();

                return (
                  <div
                    key={acc.id}
                    data-testid={`account-card-${acc.id}`}
                    className={`p-5 rounded-2xl bg-[#11141A] border transition-colors ${
                      isHardBreached
                        ? 'border-rose-500/60'
                        : isSoftBreached
                        ? 'border-sky-400/50'
                        : isPersonal
                        ? 'border-[#22C55E]/45 hover:border-[#22C55E]'
                        : isDemo
                        ? 'border-amber-400/35 hover:border-amber-400/60'
                        : isRealFunded
                        ? 'border-sky-300/40 hover:border-sky-300/65 shadow-[0_0_18px_-10px_rgba(56,189,248,0.28)]'
                        : isPassedChallenge
                        ? 'border-emerald-500/50'
                        : 'border-white/[0.1] hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-3 gap-2">
                      {(() => {
                        const isChallengeCard =
                          !isPersonal && !isDemo && !isRealFunded && !isPassedChallenge;
                        return (
                          <div className="flex items-center gap-2 flex-wrap">
                            {isPersonal && <SelfCapitalDiamondIcon className="w-[26px] h-[26px] shrink-0" />}
                            {isRealFunded && <FundedIceDiamondIcon className="w-[26px] h-[26px] shrink-0" />}
                            <span className="text-base font-black text-white font-mono">
                              {isPersonal
                                ? `Personal Live (${acc.id})`
                                : isDemo
                                ? `Demo (${acc.id})`
                                : isChallengeCard
                                ? 'Challenge'
                                : isRealFunded
                                ? 'Funded Account'
                                : acc.id}
                            </span>
                            <span
                              data-testid={`account-tier-badge-${acc.id}`}
                              data-badge-color={
                                isPassedChallenge
                                  ? 'emerald'
                                  : isRealFunded
                                  ? 'ice-blue'
                                  : badgeMeta.badge_color
                              }
                              className={`text-[10px] font-black ${
                                isChallengeCard || isRealFunded ? '' : 'uppercase '
                              }px-2 py-0.5 rounded font-mono border ${
                                isPersonal
                                  ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/45'
                                  : isDemo
                                  ? 'bg-amber-400/15 text-amber-300 border-amber-400/45'
                                  : isRealFunded
                                  ? 'bg-sky-400/15 text-[#7dd3fc] border-sky-300/45'
                                  : isPassedChallenge
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/50'
                                  : 'bg-red-500/20 text-red-400 border-red-500/45'
                              }`}
                            >
                              {isPersonal
                                ? 'LIVE'
                                : isDemo
                                ? 'DEMO'
                                : isRealFunded
                                ? 'Funded Account'
                                : isPassedChallenge
                                ? 'PASSED'
                                : 'Challenge'}
                            </span>
                          </div>
                        );
                      })()}
                      <span
                        data-testid={
                          isHardBreached
                            ? `hard-breach-badge-${acc.id}`
                            : isSoftBreached
                            ? `soft-breach-badge-${acc.id}`
                            : `account-status-badge-${acc.id}`
                        }
                        className={`text-xs font-semibold px-2.5 py-0.5 rounded-full font-mono whitespace-nowrap shrink-0 ${
                          isHardBreached
                            ? 'bg-rose-950/90 text-rose-300 border border-rose-500/70 font-black'
                            : isSoftBreached
                            ? 'bg-sky-950/90 text-sky-300 border border-sky-400/60 font-black'
                            : isRealFunded
                            ? 'bg-sky-950/75 text-[#7dd3fc] border border-sky-300/40'
                            : isPassedChallenge
                            ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-500/50 font-black'
                            : 'bg-emerald-950/60 text-emerald-400 border border-emerald-500/30'
                        }`}
                      >
                        {statusBadgeText}
                      </span>
                    </div>

                    {isFundedCard && (isHardBreached || isSoftBreached) && breachState?.breachReason && (
                      <div
                        data-testid={`breach-reason-${acc.id}`}
                        className={`mb-3 p-3 rounded-xl border text-xs font-mono ${
                          isHardBreached
                            ? 'bg-rose-950/40 border-rose-500/45 text-rose-200'
                            : 'bg-sky-950/40 border-sky-400/45 text-sky-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-black uppercase tracking-wider flex items-center gap-1.5">
                            {isHardBreached ? (
                              <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                            ) : (
                              <Clock className="w-3.5 h-3.5 text-sky-400" />
                            )}
                            {isHardBreached ? 'HARD BREACH' : 'SOFT BREACH COOLDOWN'}
                          </span>
                          {isSoftBreached && (
                            <span
                              data-testid={`soft-breach-countdown-${acc.id}`}
                              className="font-bold text-sky-300 tabular-nums"
                            >
                              Locked - Resumes in {breachState.countdownFormatted}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] opacity-90 leading-relaxed">
                          {breachState.breachReason}
                        </p>
                      </div>
                    )}

                    {/* Real Funded 90% Profit-Only & Principal Locked Notice */}
                    {isRealFunded && rfAllowance && !isHardBreached && (
                      <div
                        data-testid={`real-funded-payout-rule-${acc.id}`}
                        className="mb-3 p-2.5 rounded-xl bg-sky-950/30 border border-sky-300/30 font-mono text-[11px] flex flex-wrap items-center justify-between gap-2"
                      >
                        <span className="text-sky-200 font-bold flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-[#7dd3fc] shrink-0" />
                          <span>
                            90% Earned Profit Only · Principal Locked ($
                            {rfAllowance.fundedPrincipal.toLocaleString('en-US')})
                          </span>
                        </span>
                        <span className="text-emerald-400 font-black tabular-nums">
                          Withdrawable: ${rfAllowance.maxWithdrawableProfit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                    )}

                    {/* Legacy Challenge Progress Bar (hidden for Direct Live Funded where targetPercent is 0) */}
                    {!isLive &&
                      !isPersonal &&
                      !isDemo &&
                      challengeTarget.isChallenge &&
                      challengeTarget.targetPercent > 0 &&
                      acc.status === 'active' &&
                      !isHardBreached &&
                      !isSoftBreached && (
                      <div className="mb-3 p-3 rounded-xl bg-[#111115] border border-red-500/30 font-mono text-xs">
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[10px] uppercase font-bold text-red-400">
                            Profit Target ({challengeTarget.targetPercent}%) · {challengeTarget.completedProfitableDays}/{challengeTarget.minProfitableDays} Days
                          </span>
                          <span className="text-[11px] font-black text-white">
                            ${Math.max(0, profit).toFixed(2)} / ${challengeTarget.targetAmount.toLocaleString()}
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-[#0a0a0a] overflow-hidden border border-white/10">
                          <div
                            className="h-full bg-red-500 transition-all duration-300"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between mt-1.5 text-[10px] text-slate-400">
                          <span>Unlocks Ice-Blue Funded Account &amp; Certificate on completion</span>
                          {challengeTarget.isTargetMet && onPassChallengePhase && (
                            <button
                              type="button"
                              data-testid={`claim-live-account-btn-${acc.id}`}
                              onClick={() => onPassChallengePhase(acc)}
                              className="px-2 py-0.5 rounded bg-sky-500 hover:bg-sky-400 text-[#090b0f] font-black uppercase cursor-pointer"
                            >
                              Unlock Funded Account →
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-4 gap-2 p-3 rounded-xl bg-[#0B0D10] border border-white/[0.08] mb-4 font-mono text-xs">
                      <div>
                        <span className="text-[10px] text-[#9BA3AF] block uppercase">Balance / Equity</span>
                        <span className="font-bold text-white tabular-nums">${acc.currentBalance.toLocaleString()} / ${acc.equity.toLocaleString()}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#9BA3AF] block uppercase">
                          {isPersonal ? 'Deposited' : 'Net Profit'}
                        </span>
                        <span className={`font-bold tabular-nums ${profit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {isPersonal
                            ? `$${(acc.depositedCapital ?? acc.initialBalance).toLocaleString()}`
                            : `${profit >= 0 ? '+' : ''}$${profit.toFixed(2)}`}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#9BA3AF] block uppercase">
                          {isPersonal || isDemo ? 'Limits' : acc.dailyLossLimitPercent > 0 ? 'Limits (DD/Max)' : 'Max Loss / Risk'}
                        </span>
                        <span className="font-bold text-sky-300 tabular-nums">
                          {isPersonal || isDemo
                            ? 'NONE'
                            : acc.dailyLossLimitPercent > 0
                            ? `${acc.dailyLossLimitPercent}% / ${acc.maxOverallLossPercent}%`
                            : `${acc.maxOverallLossPercent || 12}% Max · ${acc.maxRiskPerTradePercent || 2}% Risk`}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#9BA3AF] block uppercase">Profit Target</span>
                        <span className="font-bold text-emerald-400 tabular-nums">
                          {isPersonal || isDemo || acc.tier === 'instant' || acc.accountType === 'instant' || acc.phase === 'funded'
                            ? 'NONE'
                            : `${acc.profitTargetPercent ?? 0}%`}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs text-[#9BA3AF] font-mono mb-4 bg-[#0B0D10] p-2.5 rounded-lg border border-white/[0.08]">
                      <span>
                        Password: <code className="text-[#F5F7FA]">{acc.passwordHash}</code>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(acc.passwordHash, acc.id)}
                        className="p-1 rounded hover:bg-white/10 text-[#9BA3AF] hover:text-white cursor-pointer"
                      >
                        {copiedId === acc.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {isFundedCard ? (
                        <>
                          {isHardBreached ? (
                            <button
                              type="button"
                              disabled
                              data-testid={`launch-account-terminal-btn-${acc.id}`}
                              className="flex-1 min-w-[160px] py-2.5 px-3.5 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 font-mono bg-rose-950/60 text-rose-300/70 border border-rose-500/40 cursor-not-allowed opacity-75 whitespace-nowrap"
                            >
                              <Lock className="w-3.5 h-3.5 shrink-0" />
                              <span>Launch Terminal Locked</span>
                            </button>
                          ) : isSoftBreached ? (
                            <button
                              type="button"
                              disabled
                              data-testid={`launch-account-terminal-btn-${acc.id}`}
                              className="flex-1 min-w-[190px] py-2.5 px-3.5 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 font-mono bg-sky-950/60 text-sky-300 border border-sky-400/45 cursor-not-allowed tabular-nums whitespace-nowrap"
                            >
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              <span>Locked - Resumes in {breachState?.countdownFormatted || '00:00:00'}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              data-testid={`launch-account-terminal-btn-${acc.id}`}
                              onClick={() => {
                                onSelectAccount(acc.id);
                                onOpenTerminal(acc.id);
                              }}
                              className="flex-1 min-w-[150px] py-2.5 px-3.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer font-mono bg-[#22C55E] hover:bg-[#16A34A] text-white whitespace-nowrap transition-colors"
                            >
                              <span>Launch Terminal</span>
                              <ArrowRight className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
                            </button>
                          )}

                          <button
                            type="button"
                            data-testid={`analytics-account-btn-${acc.id}`}
                            onClick={() => {
                              soundEngine.playUiClick();
                              setAnalyticsModalAccount(acc);
                            }}
                            className="px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer font-mono bg-[#171B23] hover:bg-white/[0.08] text-[#38BDF8] border border-[#38BDF8]/35 transition-all whitespace-nowrap shrink-0"
                          >
                            <BarChart3 className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                            <span>Analytics</span>
                          </button>

                          {hasUnlockedCertificate && onOpenPassedCertificate && (
                            <button
                              type="button"
                              data-testid={`view-certificate-btn-${acc.id}`}
                              onClick={() => {
                                soundEngine.playUiClick();
                                onOpenPassedCertificate(acc);
                              }}
                              className="px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer font-mono bg-sky-400/15 hover:bg-sky-400/25 text-sky-200 border border-sky-300/40 transition-all whitespace-nowrap shrink-0"
                            >
                              <Award className="w-3.5 h-3.5 text-[#7dd3fc] shrink-0" />
                              <span>View Certificate</span>
                            </button>
                          )}

                          {isHardBreached ? (
                            <button
                              type="button"
                              onClick={onOpenChallengeModal}
                              className="px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer font-mono bg-[#22C55E] hover:bg-[#16A34A] text-white whitespace-nowrap shrink-0"
                            >
                              <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                              <span>10% Reset Courtesy</span>
                            </button>
                          ) : isRealFunded ? (
                            <button
                              type="button"
                              data-testid={`withdraw-account-btn-${acc.id}`}
                              onClick={() => handleAttemptWithdrawal(acc.id)}
                              className={`px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer font-mono border whitespace-nowrap shrink-0 ${
                                kycWithdrawalCheck.allowed
                                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/30'
                                  : 'bg-[#171B23] border-white/[0.12] text-[#9BA3AF] hover:text-white'
                              }`}
                            >
                              {kycWithdrawalCheck.allowed ? (
                                <Zap className="w-3.5 h-3.5" />
                              ) : (
                                <Lock className="w-3.5 h-3.5 text-sky-400" />
                              )}
                              <span>Withdraw (90% Profit)</span>
                            </button>
                          ) : isPassedChallenge ? (
                            <div
                              data-testid={`passed-challenge-archived-${acc.id}`}
                              className="px-3 py-2.5 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-emerald-300 font-mono text-[11px] font-bold flex items-center gap-1.5 select-none whitespace-nowrap shrink-0"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Challenge Passed</span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              data-testid={`withdraw-account-btn-${acc.id}`}
                              onClick={() => handleAttemptWithdrawal(acc.id)}
                              className={`px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer font-mono border whitespace-nowrap shrink-0 ${
                                kycWithdrawalCheck.allowed
                                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/30'
                                  : 'bg-[#171B23] border-white/[0.12] text-[#9BA3AF] hover:text-white'
                              }`}
                            >
                              {kycWithdrawalCheck.allowed ? (
                                <Zap className="w-3.5 h-3.5" />
                              ) : (
                                <Lock className="w-3.5 h-3.5 text-sky-400" />
                              )}
                              <span>Withdraw (90% Profit)</span>
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            data-testid={`launch-account-terminal-btn-${acc.id}`}
                            onClick={() => {
                              onSelectAccount(acc.id);
                              onOpenTerminal(acc.id);
                            }}
                            className="flex-1 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer font-mono bg-[#22C55E] hover:bg-[#16A34A] text-white whitespace-nowrap transition-colors"
                          >
                            <span>Launch Terminal</span>
                            <ArrowRight className="w-3.5 h-3.5 stroke-[2.5]" />
                          </button>

                          {isLive ? (
                            <button
                              type="button"
                              data-testid={`withdraw-account-btn-${acc.id}`}
                              onClick={() => handleAttemptWithdrawal(acc.id)}
                              className={`px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer font-mono border whitespace-nowrap shrink-0 ${
                                kycWithdrawalCheck.allowed
                                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/30'
                                  : 'bg-[#171B23] border-white/[0.12] text-[#9BA3AF] hover:text-white'
                              }`}
                            >
                              {kycWithdrawalCheck.allowed ? (
                                <Zap className="w-3.5 h-3.5" />
                              ) : (
                                <Lock className="w-3.5 h-3.5 text-sky-400" />
                              )}
                              <span>Withdraw</span>
                            </button>
                          ) : (
                            <div
                              data-testid={`withdraw-locked-challenge-${acc.id}`}
                              title="Challenge accounts cannot withdraw funds until the profit target is reached and the Live Funded Account is provisioned."
                              className="px-3 py-2.5 rounded-xl bg-[#0B0D10] border border-white/[0.08] text-[#9BA3AF] font-mono text-[11px] font-bold flex items-center gap-1.5 select-none whitespace-nowrap shrink-0"
                            >
                              <Lock className="w-3.5 h-3.5 text-sky-400" />
                              <span>Challenge Phase (No Withdrawals)</span>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
              </div>
            </div>
          )}

          {/* Active Challenge Purchases & Order History Section */}
          <div
            data-testid="user-purchase-history-section"
            className="mt-8 p-6 rounded-3xl bg-[#11141A] border border-white/[0.08] font-mono"
          >
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-6 pb-4 border-b border-white/[0.08]">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest px-2.5 py-0.5 rounded bg-white/[0.06] text-[#9BA3AF] border border-white/[0.1]">
                  CHALLENGE PURCHASES & ORDERS
                </span>
                <h3 className="text-lg font-display font-bold text-[#F5F7FA] mt-1">
                  Active Challenge Accounts & Purchase History ({displayPurchases.length})
                </h3>
              </div>
              <span className="text-xs text-[#9BA3AF]">
                Real-Time Sync (<code className="text-sky-300">funded_accounts</code> & <code className="text-sky-300">crypto_deposits</code>)
              </span>
            </div>

            {displayPurchases.length === 0 ? (
              <div
                data-testid="empty-purchase-history"
                className="p-4 rounded-xl bg-[#0B0D10] text-center text-xs text-[#9BA3AF]"
              >
                No active challenge purchases found.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {displayPurchases.map((rawPurchase) => {
                  const purchase = mapPurchaseRecord(rawPurchase);
                  const evalExpiry = evaluateDepositStatusWithExpiry(
                    rawPurchase,
                    nowTick,
                    DEPOSIT_EXPIRY_MS
                  );
                  const liveStatus = evalExpiry.effectiveStatus;
                  const isCompleted =
                    liveStatus === 'completed' ||
                    liveStatus === 'active' ||
                    liveStatus === 'approved';
                  const isFailed = liveStatus === 'failed' || liveStatus === 'declined';
                  const accountForPurchase = isCompleted
                    ? purchaseAccountMap.get(String(purchase.id)) || null
                    : null;
                  const targetLaunchId =
                    accountForPurchase?.id ||
                    (purchase.account_id ? String(purchase.account_id) : '') ||
                    String(purchase.id);
                  return (
                    <div
                      key={purchase.id}
                      data-testid={`user-purchase-row-${purchase.id}`}
                      className="p-4 rounded-xl bg-[#0B0D10] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-white">
                            {purchase.package_name || purchase.package_sku || 'Challenge Account'}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-white/[0.06] text-sky-300 border border-white/[0.1] text-[10px] font-bold uppercase">
                            {purchase.package_sku || purchase.package_id}
                          </span>
                          <span
                            data-testid={`purchase-status-badge-${purchase.id}`}
                            className={`px-2 py-0.5 rounded text-[9px] font-bold uppercase border ${
                              isCompleted
                                ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                                : isFailed
                                ? 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                                : 'bg-sky-500/20 text-sky-300 border-sky-400/40'
                            }`}
                          >
                            {liveStatus}
                          </span>
                        </div>
                        <div className="text-xs text-[#9BA3AF] flex flex-wrap items-center gap-2">
                          <span>
                            Amount:{' '}
                            <strong className="text-emerald-400">
                              ${Number(purchase.amount || purchase.package_amount).toFixed(2)} USDT
                            </strong>
                          </span>
                          <span>•</span>
                          <span className="uppercase text-[10px] text-[#9BA3AF]">
                            {purchase.account_type === 'self_funded' ? 'Self-Funded' : 'Challenge'}
                          </span>
                          <span>•</span>
                          <span className="text-[10px] text-[#9BA3AF]">
                            Acct:{' '}
                            <strong className="text-white">
                              {accountForPurchase?.id || purchase.account_id || String(purchase.id).slice(0, 12)}
                            </strong>
                          </span>
                          {accountForPurchase && (
                            <>
                              <span>•</span>
                              <span className="text-[10px] text-emerald-400 font-bold">
                                Bal: ${Number(accountForPurchase.currentBalance ?? 0).toLocaleString()}
                              </span>
                            </>
                          )}
                        </div>
                        {liveStatus === 'pending' && (
                          <div className="inline-flex items-center gap-1 text-[10px] text-sky-300 bg-sky-500/10 border border-sky-400/30 px-2 py-0.5 rounded font-bold mt-1">
                            <Clock className="w-3 h-3" />
                            <span>
                              1h Expiry: {formatDepositCountdown(evalExpiry.remainingMs)} remaining
                            </span>
                          </div>
                        )}
                        {isFailed && (
                          <div className="text-[10px] text-rose-400 font-bold mt-0.5">
                            Expired (&gt;60m without blockchain confirmation)
                          </div>
                        )}
                      </div>
                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                        <div className="text-xs text-[#9BA3AF] text-right">
                          {purchase.created_at
                            ? new Date(purchase.created_at).toLocaleDateString()
                            : 'Today'}
                        </div>
                        {isCompleted && targetLaunchId && (
                          <button
                            type="button"
                            data-testid={`launch-purchase-terminal-btn-${purchase.id}`}
                            onClick={() => {
                              onSelectAccount(targetLaunchId);
                              onOpenTerminal(targetLaunchId);
                            }}
                            className="px-3 py-2 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-white font-bold text-[10px] transition-colors cursor-pointer"
                          >
                            Launch Terminal
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Supabase Financials & Manual Approvals Ledger */}
          <div className="mt-8 p-6 rounded-3xl bg-[#11141A] border border-white/[0.08] font-mono">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-6 pb-4 border-b border-white/[0.08]">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest px-2.5 py-0.5 rounded bg-white/[0.06] text-[#9BA3AF] border border-white/[0.1]">
                  SUPABASE DATABASE REAL-TIME LEDGER
                </span>
                <h3 className="text-lg font-display font-bold text-[#F5F7FA] mt-1">
                  Crypto Deposits &amp; Withdrawals Verification Tracker
                </h3>
              </div>
              <span className="text-xs text-[#9BA3AF]">
                Live Status from Supabase (<code className="text-sky-300">crypto_deposits</code>, <code className="text-sky-300">transactions</code> &amp; <code className="text-sky-300">withdrawals</code>)
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Deposits Column */}
              <div className="p-4 rounded-2xl bg-[#0B0D10] border border-white/[0.08] space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase text-white flex items-center gap-1.5">
                    <UploadCloud className="w-4 h-4 text-[#22C55E]" /> Crypto Deposits ({supabaseDeposits.length})
                  </h4>
                  <span className="text-[10px] text-[#9BA3AF]">Gateway / 1h Expiry</span>
                </div>

                {supabaseDeposits.length === 0 ? (
                  <div className="p-4 rounded-xl bg-[#16161b] text-center text-xs text-slate-500">
                    No deposit requests recorded yet.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {supabaseDeposits.map((dep) => {
                      const evalDep = evaluateDepositStatusWithExpiry(
                        dep,
                        nowTick,
                        DEPOSIT_EXPIRY_MS
                      );
                      const depStatus = evalDep.effectiveStatus;
                      const isDepSuccess =
                        depStatus === 'success' ||
                        depStatus === 'approved' ||
                        depStatus === 'completed' ||
                        depStatus === 'finished' ||
                        depStatus === 'active';
                      const isDepFailed =
                        depStatus === 'failed' ||
                        depStatus === 'expired' ||
                        depStatus === 'refunded' ||
                        depStatus === 'declined' ||
                        depStatus === 'rejected';
                      const depBadgeLabel = isDepSuccess ? 'Success' : isDepFailed ? 'Failed' : 'Pending';
                      const depProviderTooltip = dep.provider_status
                        ? `Provider status: ${dep.provider_status}`
                        : undefined;
                      return (
                        <div
                          key={dep.id}
                          data-testid={`supabase-deposit-row-${dep.id}`}
                          className="p-3 rounded-xl bg-[#11141A] border border-white/[0.08] flex items-center justify-between text-xs"
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`font-black font-mono tabular-nums ${
                                  isDepSuccess
                                    ? 'text-[#22C55E]'
                                    : isDepFailed
                                    ? 'text-slate-400 line-through decoration-slate-600'
                                    : 'text-amber-300'
                                }`}
                              >
                                {isDepSuccess ? '+' : ''}${Number(dep.amount || dep.package_amount || 0).toFixed(2)} USDT
                              </span>
                              <span
                                data-testid={`deposit-status-badge-${dep.id}`}
                                title={depProviderTooltip}
                                className={`px-2 py-0.5 rounded text-[9px] font-bold uppercase border ${
                                  isDepSuccess
                                    ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                                    : isDepFailed
                                    ? 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                                    : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                }`}
                              >
                                {depBadgeLabel}
                              </span>
                            </div>
                            <div className="text-[10px] text-[#9BA3AF] mt-1 flex flex-wrap items-center gap-2">
                              <span>ID: {String(dep.id).slice(0, 8)}...</span>
                              {depStatus === 'pending' && (
                                <span className="text-sky-300 font-bold">
                                  {String(dep.payment_method || dep.network || '')
                                    .toLowerCase()
                                    .includes('bank')
                                    ? '• Transaction Pending'
                                    : `• 1h Timer: ${formatDepositCountdown(evalDep.remainingMs)}`}
                                </span>
                              )}
                              {isDepFailed && (
                                <span className="text-rose-400 font-bold">
                                  • Expired (&gt;1h timeout)
                                </span>
                              )}
                              {(dep.slip_url || dep.receipt_url || dep.screenshot_url) && (
                                <a
                                  href={dep.slip_url || dep.receipt_url || dep.screenshot_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-sky-400 hover:underline flex items-center gap-0.5"
                                >
                                  View Receipt ↗
                                </a>
                              )}
                            </div>
                          </div>
                          <div className="text-[10px] text-[#9BA3AF]">
                            {dep.created_at ? new Date(dep.created_at).toLocaleDateString() : 'Today'}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Withdrawals Column */}
              <div className="p-4 rounded-2xl bg-[#0B0D10] border border-white/[0.08] space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase text-white flex items-center gap-1.5">
                    <Zap className="w-4 h-4 text-[#22C55E]" /> Withdrawals ({supabaseWithdrawals.length})
                  </h4>
                  <span className="text-[10px] text-[#9BA3AF]">Payout Records</span>
                </div>

                {supabaseWithdrawals.length === 0 ? (
                  <div className="p-4 rounded-xl bg-[#11141A] text-center text-xs text-[#9BA3AF]">
                    No withdrawal requests recorded in Supabase yet.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {supabaseWithdrawals.map((wd) => {
                      const isPendingWd = wd.status === 'pending' || wd.status === 'processing';
                      const netVal = Number(wd.net_amount ?? wd.amount ?? 0);
                      const feeVal = Number(wd.fee ?? 0);
                      const payoutLabel =
                        wd.payout_method === 'bank'
                          ? `Bank (${wd.bank_name || 'Wire'})`
                          : `Crypto (${wd.network_type || 'USDT'})`;
                      return (
                        <div
                          key={wd.id}
                          data-testid={`supabase-withdrawal-row-${wd.id}`}
                          className="p-3 rounded-xl bg-[#11141A] border border-white/[0.08] flex items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-black text-rose-400">-${Number(wd.amount).toFixed(2)} USD</span>
                              <span className="text-[10px] font-mono text-emerald-400">
                                Net: ${netVal.toFixed(2)} (Fee: ${feeVal.toFixed(2)})
                              </span>
                              <span
                                data-testid={`withdrawal-status-badge-${wd.id}`}
                                className={`px-2 py-0.5 rounded text-[9px] font-bold uppercase border ${
                                  wd.status === 'completed' || wd.status === 'paid'
                                    ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                                    : wd.status === 'rejected' || wd.status === 'cancelled'
                                    ? 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                                    : 'bg-sky-500/20 text-sky-300 border-sky-400/40'
                                }`}
                              >
                                {isPendingWd ? 'Pending Approval' : wd.status}
                              </span>
                            </div>
                            <div className="text-[10px] text-[#9BA3AF] mt-1">
                              ID: {String(wd.id).slice(0, 8)}... • {String(wd.account_type || 'self').toUpperCase()} • {payoutLabel}
                            </div>
                            {isPendingWd && (wd.account_type === 'self' || wd.account_type === 'personal_live') && (
                              <div
                                data-testid={`user-withdrawal-countdown-${wd.id}`}
                                className="mt-1.5 inline-flex items-center gap-1.5 text-[10px] font-mono font-bold text-sky-300 bg-sky-500/10 border border-sky-400/30 px-2 py-0.5 rounded"
                              >
                                <Clock className="w-3 h-3 text-sky-400" />
                                <span>1h SLA Timer: {formatCountdownRemaining(wd.countdown_ends_at)}</span>
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {isPendingWd && (
                              <button
                                type="button"
                                data-testid={`dashboard-cancel-withdrawal-btn-${wd.id}`}
                                disabled={cancellingWdId === String(wd.id)}
                                onClick={() => handleCancelUserWithdrawal(wd)}
                                className="px-2.5 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 text-[10px] font-mono font-bold cursor-pointer transition-colors"
                              >
                                {cancellingWdId === String(wd.id) ? 'Cancelling...' : 'Cancel'}
                              </button>
                            )}
                            <div className="text-[10px] text-slate-500">
                              {wd.created_at ? new Date(wd.created_at).toLocaleDateString() : 'Today'}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab: Profile & Personal Details + KYC Verification (with embedded 2FA) */}
      {(activeTab === 'profile' || activeTab === 'kyc') && (
        <ProfileKycView
          embeddedInDashboard
          userProfile={userProfile}
          isProfileLoading={isProfileLoading}
          activeStep={kycMobileStep}
          onStepChange={(step) => {
            setKycMobileStep(step);
            setActiveTab(step === 1 ? 'profile' : 'kyc');
          }}
          fullName={fullName}
          onChangeFullName={setFullName}
          address={address}
          onChangeAddress={setAddress}
          dateOfBirth={dateOfBirth}
          onChangeDateOfBirth={setDateOfBirth}
          country={country}
          onChangeCountry={setCountry}
          phone={phone}
          onChangePhone={setPhone}
          isProfileLocked={isProfileLocked}
          isSavingDetails={isSavingDetails}
          profileErrorMessage={profileErrorMessage}
          profileSaveMessage={profileSaveMessage}
          onSubmitPersonalDetails={handleSaveAndLockPersonalDetails}
          onSavePersonalDraft={handleSavePersonalDraft}
          docType={docType}
          onChangeDocType={setDocType}
          documentNumber={documentNumber}
          onChangeDocumentNumber={setDocumentNumber}
          frontFileName={frontFileName}
          backFileName={backFileName}
          selfieFileName={selfieFileName}
          onSelectFrontFile={(file) => {
            setSelectedFrontFile(file);
            setFrontFileName(file.name);
            if (!extractedDocName) setExtractedDocName(userProfile.fullName);
            if (!extractedDocDob) setExtractedDocDob(userProfile.dateOfBirth || '');
          }}
          onSelectBackFile={(file) => {
            setSelectedBackFile(file);
            setBackFileName(file.name);
          }}
          onSelectSelfieFile={(file) => {
            setSelectedSelfieFile(file);
            setSelfieFileName(file.name);
          }}
          isUploadingKyc={isUploadingKyc}
          kycFeedbackError={kycFeedbackError}
          kycFeedbackSuccess={kycFeedbackSuccess}
          onSubmitKyc={handleKycSubmit}
          onUpdateAvatar={handleUpdateCustomAvatar}
          onNavigateSubTab={(tab) => setActiveTab(tab)}
          twoFactorEnabled={twoFactor}
          twoFactorSetupState={twoFactorSetupState}
          totpSecret={totpSecret}
          otpUrl={otpUrl}
          qrCodeDataUrl={qrCodeDataUrl}
          verificationCode={verificationCode}
          twoFactorError={twoFactorError}
          twoFactorSuccess={twoFactorSuccess}
          copiedSecret={copiedSecret}
          isVerifyingCode={isVerifyingCode}
          isDisabling2fa={isDisabling2fa}
          onStart2faSetup={handleStart2faSetup}
          onVerify2faCode={handleVerify2faCode}
          onTimezoneSaved={(tz) => {
            onUpdateProfile({
              ...userProfile,
              timezone: tz,
            });
          }}
          onDisable2fa={handleDisable2fa}
          onCopySecretKey={handleCopySecretKey}
          onChangeVerificationCode={setVerificationCode}
          onCancel2faSetup={() => {
            setTwoFactorSetupState('idle');
            setTwoFactorError(null);
            setVerificationCode('');
          }}
          onDismiss2faError={() => setTwoFactorError(null)}
          onDismiss2faSuccess={() => setTwoFactorSuccess(null)}
          onAccountDeleted={onAccountDeleted}
        />
      )}


      {/* Tab 4: Analytics */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 font-mono text-xs">
            <div className="p-4 rounded-2xl bg-[#11141A] border border-white/[0.08]">
              <span className="text-[#9BA3AF] text-[11px] block uppercase">30D Win Rate</span>
              <span className="text-2xl font-black text-emerald-400 block mt-1">
                {totalSettled > 0 ? `${winRatePercent}%` : 'N/A'}
              </span>
              <span className="text-[10px] text-[#9BA3AF]">
                {wonTradesCount} Wins / {lostTradesCount} Losses
              </span>
            </div>
            <div className="p-4 rounded-2xl bg-[#11141A] border border-white/[0.08]">
              <span className="text-[#9BA3AF] text-[11px] block uppercase">Active Accounts</span>
              <span className="text-2xl font-black text-white block mt-1">{accounts.length}</span>
              <span className="text-[10px] text-emerald-400">Split: 90% Live Funded</span>
            </div>
            <div className="p-4 rounded-2xl bg-[#11141A] border border-white/[0.08]">
              <span className="text-[#9BA3AF] text-[11px] block uppercase">Profit Factor</span>
              <span className="text-2xl font-black text-sky-300 block mt-1">
                {totalSettled > 0 ? profitFactorDisplay : 'N/A'}
              </span>
              <span className="text-[10px] text-[#9BA3AF]">Gross Win / Gross Loss</span>
            </div>
            <div className="p-4 rounded-2xl bg-[#11141A] border border-white/[0.08]">
              <span className="text-[#9BA3AF] text-[11px] block uppercase">Max Risk / Open Pos</span>
              <span className="text-2xl font-black text-emerald-400 block mt-1">≤ 2.0%</span>
              <span className="text-[10px] text-[#9BA3AF]">100% Prop Rule Compliant</span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 p-5 rounded-2xl bg-[#11141A] border border-white/[0.08]">
              <h3 className="text-sm font-bold text-white font-mono flex items-center gap-2 mb-4">
                <TrendingUp className="w-4 h-4 text-[#22C55E]" />
                30-Day Cumulative Profit Trajectory
              </h3>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={profitTrajectoryData}>
                    <defs>
                      <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#22C55E" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#22C55E" stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis dataKey="day" stroke="#64748b" tick={{ fontSize: 10 }} />
                    <YAxis stroke="#64748b" tick={{ fontSize: 10 }} tickFormatter={(val) => `$${val}`} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#11141A', borderColor: 'rgba(255,255,255,0.12)', borderRadius: '12px' }}
                    />
                    <Area type="monotone" dataKey="profit" stroke="#22C55E" strokeWidth={2.5} fill="url(#profitGrad)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-[#11141A] border border-white/[0.08] flex flex-col justify-between">
              <h3 className="text-sm font-bold text-white font-mono flex items-center gap-2 mb-1">
                <PieIcon className="w-4 h-4 text-emerald-400" />
                Win / Loss Ratio
              </h3>
              <div className="h-52 w-full relative flex items-center justify-center">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={winLossPieData} cx="50%" cy="50%" innerRadius={60} outerRadius={85} paddingAngle={4} dataKey="value">
                      {winLossPieData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none font-mono">
                  <span className="text-2xl font-black text-emerald-400">
                    {totalSettled > 0 ? `${winRatePercent}%` : 'N/A'}
                  </span>
                  <span className="text-[10px] text-[#9BA3AF] uppercase">Win Rate</span>
                </div>
              </div>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-[#11141A] border border-white/[0.08]">
            <h3 className="text-sm font-bold text-white font-mono flex items-center gap-2 mb-4">
              <Clock className="w-4 h-4 text-sky-400" />
              Duration Distribution & Win Rate per Expiry
            </h3>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={durationStats}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                  <XAxis dataKey="duration" stroke="#64748b" tick={{ fontSize: 11 }} />
                  <YAxis stroke="#64748b" tick={{ fontSize: 11 }} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="trades" name="Trades Count" fill="#38BDF8" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="winRate" name="Win Rate (%)" fill="#22C55E" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Tab 5: Affiliate Program */}
      {activeTab === 'affiliate' && (
        <AffiliateDashboard
          userProfile={userProfile}
          referrals={referrals}
          payouts={payouts}
          onAddPayout={onAddPayout}
          onOpenChallengeModal={onOpenChallengeModal}
        />
      )}




      {/* Tab 7: User Management / Admin Command Center */}
      {activeTab === 'admin_users' && (
        !isUserAdmin ? (
          <div className="p-8 rounded-3xl bg-[#11141A] border border-rose-500/40 text-center font-mono space-y-3">
            <div className="w-12 h-12 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400 mx-auto">
              <Lock className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-black text-white">Access Denied: Admin Role Required</h3>
            <p className="text-xs text-[#9BA3AF] max-w-md mx-auto">
              This area is restricted to authorized administrative personnel only. Your current account role does not have administrative clearance.
            </p>
          </div>
        ) : (
        <div className="p-6 sm:p-8 rounded-3xl bg-[#11141A] border border-purple-500/40 w-full font-mono space-y-6">
          {/* Admin Command Center Launcher Card */}
          <div className="p-5 rounded-2xl bg-[#0B0D10] border border-purple-500/40 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/40 text-[10px] font-bold uppercase mb-1">
                <ShieldCheck className="w-3.5 h-3.5" /> Superadmin Console Access
              </span>
              <h3 className="text-lg font-display font-bold text-white">Full Operations & Financial Command Center</h3>
              <p className="text-xs text-[#9BA3AF] mt-0.5">
                Manage user account balances, review/approve deposits & withdrawals, verify KYC IDs, and inspect the 3-level referral matrix.
              </p>
            </div>
            {onOpenAdminDashboard && (
              <button
                type="button"
                onClick={onOpenAdminDashboard}
                className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs uppercase tracking-wider flex items-center gap-2 cursor-pointer transition-colors shrink-0"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Launch Full Admin Dashboard</span>
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] text-sky-300 text-[11px] font-bold uppercase mb-1">
                <UserCheck className="w-3.5 h-3.5" /> Registered Platform Accounts
              </span>
              <h3 className="text-xl font-display font-bold text-white">Google OAuth & Email Registered Users</h3>
              <p className="text-xs text-[#9BA3AF] mt-0.5">
                Live database tracking of all users registered via Google OAuth 2.0 or Email credentials.
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                const res = await apiGetAdminUsers();
                if (res?.ok && Array.isArray(res.users)) setAdminUsersList(res.users);
              }}
              className="px-4 py-2 rounded-xl bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.12] text-slate-200 text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Zap className="w-3.5 h-3.5 text-[#22C55E]" />
              <span>Refresh Users List</span>
            </button>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#0B0D10]">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-[#171B23] text-[#9BA3AF] border-b border-white/[0.08]">
                  <th className="p-3.5 font-bold">TRADER / USER</th>
                  <th className="p-3.5 font-bold">AUTH METHOD</th>
                  <th className="p-3.5 font-bold">SIGNUP DATE</th>
                  <th className="p-3.5 font-bold">ACTIVE ACCOUNTS</th>
                  <th className="p-3.5 font-bold">KYC STATUS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-slate-300">
                {adminUsersList.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-[#9BA3AF]">
                      No user records found in backend database.
                    </td>
                  </tr>
                ) : (
                  adminUsersList.map((u) => (
                    <tr key={u.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="p-3.5">
                        <div className="font-bold text-white">{u.fullName || 'Trader'}</div>
                        <div className="text-[11px] text-[#9BA3AF]">{u.email}</div>
                      </td>
                      <td className="p-3.5">
                        <span
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-bold ${
                            u.authMethod?.includes('Google')
                              ? 'bg-blue-500/15 border border-blue-500/40 text-blue-400'
                              : 'bg-sky-500/15 border border-sky-400/35 text-sky-300'
                          }`}
                        >
                          {u.authMethod || 'Email/Password'}
                        </span>
                      </td>
                      <td className="p-3.5 text-[#9BA3AF]">
                        {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : 'N/A'}
                      </td>
                      <td className="p-3.5">
                        <span className="font-bold text-white">{u.activeAccountsCount || 0} Accounts</span>
                      </td>
                      <td className="p-3.5">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${
                            u.kycStatus === 'verified' || u.kycStatus === 'approved'
                              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                              : u.kycStatus === 'pending'
                              ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40'
                              : 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                          }`}
                        >
                          {u.kycStatus || 'UNVERIFIED'}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
        )
      )}

      {/* Funded Wallet Real-Time Analytics Modal */}
      <FundedWalletAnalyticsModal
        isOpen={Boolean(analyticsModalAccount)}
        account={analyticsModalAccount}
        initialWallet={
          analyticsModalAccount
            ? findWalletForAccount(fundedWallets, analyticsModalAccount)
            : null
        }
        userId={userProfile?.id}
        onClose={() => setAnalyticsModalAccount(null)}
        onWalletUpdated={(updatedWallet) => {
          setFundedWallets((prev) => {
            const exists = prev.some((w) => w.account_id === updatedWallet.account_id);
            return exists
              ? prev.map((w) =>
                  w.account_id === updatedWallet.account_id ? updatedWallet : w
                )
              : [updatedWallet, ...prev];
          });
        }}
      />
    </div>
  );
};
