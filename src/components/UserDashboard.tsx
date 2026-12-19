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
  Smartphone,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Info,
  BarChart3,
  Award,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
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
import { BftLogo } from './BftLogo';
import { validateDemoBalance, persistCustomDemoBalance } from '../utils/demoBalanceManager';
import {
  canUserWithdraw,
  validateAndLockProfileDetails,
  evaluateKycDocumentUpload,
  requiresDualSidedUpload,
  formatKycStatusBadgeText,
  KYC_WITHDRAWAL_LOCK_MESSAGE,
  markKycVerifiedLock,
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
  apiLockProfile,
  apiSubmitKyc,
  apiGetKycStatus,
  apiUpdateProfile,
  apiGetAdminUsers,
  apiGetUserPurchases,
  apiGenerate2fa,
  apiVerify2fa,
  apiDisable2fa,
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
import { P2PBalanceTransferModal } from './P2PBalanceTransferModal';
import { NotificationBellDropdown } from './NotificationBellDropdown';
import {
  resolveUserNumericId,
  resolveTransferableLiveBalance,
  extractProfileSelfCapitalBalance,
  loadLocalP2PTransferHistory,
  fetchP2PTransfersFromSupabase,
  deduplicateP2PTransferRecords,
  type P2PTransferRecord,
} from '../utils/p2pTransfer';
import { mapPurchaseOrdersToAccounts } from '../utils/accountLoader';
import { FundedWalletAnalyticsModal } from './FundedWalletAnalyticsModal';
import { LiveFundedDashboardView } from './LiveFundedDashboardView';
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
  onNavigateToPricing?: () => void;
  onPassChallengePhase?: (account: TradingAccount) => void;
  onOpenPassedCertificate?: (account: TradingAccount) => void;
  initialTab?:
    | 'accounts'
    | 'live_funded'
    | 'analytics'
    | 'affiliate'
    | 'kyc'
    | 'profile'
    | 'security'
    | 'admin_users';
  onLogout?: () => void;
  onOpenAdminDashboard?: () => void;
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
  onNavigateToPricing,
  onPassChallengePhase,
  onOpenPassedCertificate,
  initialTab = 'accounts',
  onLogout,
  onOpenAdminDashboard,
}) => {
  const ADMIN_EMAILS = ['shankavee44@gmail.com', 'admin@bft.io', 'viktor.v@quant-prop.io'];
  const isUserAdmin = Boolean(
    userProfile.role === 'admin' ||
    userProfile.isAdmin ||
    ADMIN_EMAILS.includes((userProfile.email || '').toLowerCase().trim())
  );

  const [activeTab, setActiveTab] = useState<
    | 'accounts'
    | 'live_funded'
    | 'analytics'
    | 'affiliate'
    | 'kyc'
    | 'profile'
    | 'security'
    | 'admin_users'
  >(initialTab === 'admin_users' && !isUserAdmin ? 'accounts' : initialTab);
  const [isMobileTabDropdownOpen, setIsMobileTabDropdownOpen] = useState(false);

  // Personal Profile Details State (Full Name, Address, Date of Birth)
  const [fullName, setFullName] = useState(userProfile.fullName || '');
  const [address, setAddress] = useState(userProfile.address || '');
  const [dateOfBirth, setDateOfBirth] = useState(userProfile.dateOfBirth || '');
  const [country, setCountry] = useState(userProfile.country || 'United States');
  const [telegramHandle, setTelegramHandle] = useState(userProfile.telegramHandle || '');
  const [twoFactor, setTwoFactor] = useState(
    Boolean(
      userProfile.twoFactorEnabled ||
      (userProfile as any).is2faEnabled ||
      (userProfile as any).is_2fa_enabled
    )
  );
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

  // Mobile Step Progression State for Mobile Viewports
  const [kycMobileStep, setKycMobileStep] = useState<1 | 2>(() => {
    return userProfile.profileLocked ? 2 : 1;
  });

  // Keep a mutable ref to the latest userProfile so async polling never overwrites state with a stale closure
  const userProfileRef = React.useRef<UserProfile>(userProfile);
  useEffect(() => {
    userProfileRef.current = userProfile;
  }, [userProfile]);

  useEffect(() => {
    if (userProfile.profileLocked) {
      setKycMobileStep(2);
    }
  }, [userProfile.profileLocked]);

  useEffect(() => {
    if (initialTab && (initialTab !== 'admin_users' || isUserAdmin)) {
      setActiveTab(initialTab);
    }
  }, [initialTab, isUserAdmin]);

  useEffect(() => {
    const handleSelectSubTab = (e: Event) => {
      const custom = e as CustomEvent;
      const nextSub = custom.detail?.subTab;
      if (
        nextSub &&
        [
          'accounts',
          'live_funded',
          'kyc',
          'security',
          'profile',
          'analytics',
          'affiliate',
        ].includes(nextSub)
      ) {
        setActiveTab(nextSub);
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
  const [isP2PModalOpen, setIsP2PModalOpen] = useState(false);
  const [copiedNumericId, setCopiedNumericId] = useState(false);
  const [fundedWallets, setFundedWallets] = useState<PurchasedFundedWallet[]>([]);
  const [analyticsModalAccount, setAnalyticsModalAccount] = useState<TradingAccount | null>(null);
  const [p2pDashboardToast, setP2pDashboardToast] = useState<{
    type: 'success' | 'error';
    title: string;
    message: string;
  } | null>(null);

  const userNumericId = React.useMemo(
    () => resolveUserNumericId(userProfile),
    [userProfile]
  );

  const transferableLiveBalanceInfo = React.useMemo(
    () => resolveTransferableLiveBalance(userProfile, accounts),
    [userProfile, accounts]
  );

  const [dashboardP2PTransfers, setDashboardP2PTransfers] = useState<P2PTransferRecord[]>(() =>
    loadLocalP2PTransferHistory(userProfile.id, userNumericId)
  );

  const dedupedP2PTransfers = React.useMemo(() => {
    return deduplicateP2PTransferRecords(dashboardP2PTransfers);
  }, [dashboardP2PTransfers]);

  useEffect(() => {
    let isMounted = true;
    const syncP2PHistory = async () => {
      const records = await fetchP2PTransfersFromSupabase({
        userId: userProfile.id,
        userNumericId,
      }).catch(() => loadLocalP2PTransferHistory(userProfile.id, userNumericId));
      if (isMounted && Array.isArray(records)) {
        setDashboardP2PTransfers(deduplicateP2PTransferRecords(records));
      }
    };
    syncP2PHistory();

    const handleDepositOrProfileUpdate = () => {
      handleRefreshBalanceAfterP2P();
      syncP2PHistory();
    };

    window.addEventListener('bft-p2p-history-updated', syncP2PHistory);
    window.addEventListener('bft-user-notification-received', handleDepositOrProfileUpdate);
    window.addEventListener('bft-deposit-processed', handleDepositOrProfileUpdate);
    window.addEventListener('bft-deposit-completed', handleDepositOrProfileUpdate);
    window.addEventListener('bft-realtime-profile-update', handleDepositOrProfileUpdate);

    let profileChannel: any = null;
    let notifChannel: any = null;
    let depositChannel: any = null;
    let balanceTransfersChannel: any = null;
    if (userProfile.id && typeof supabase?.channel === 'function') {
      try {
        profileChannel = supabase
          .channel(`user-dashboard-profile-${userProfile.id}-${Date.now()}`)
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'profiles',
              filter: `id=eq.${userProfile.id}`,
            },
            () => {
              if (isMounted) {
                handleRefreshBalanceAfterP2P();
              }
            }
          )
          .subscribe();

        notifChannel = supabase
          .channel(`user-dashboard-notifs-${userProfile.id}-${Date.now()}`)
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'user_notifications',
              filter: `user_id=eq.${userProfile.id}`,
            },
            () => {
              if (isMounted) {
                handleRefreshBalanceAfterP2P();
                syncP2PHistory();
              }
            }
          )
          .subscribe();

        depositChannel = supabase
          .channel(`user-dashboard-deposits-${userProfile.id}-${Date.now()}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'crypto_deposits',
              filter: `user_id=eq.${userProfile.id}`,
            },
            () => {
              if (isMounted) {
                handleRefreshBalanceAfterP2P();
                syncP2PHistory();
              }
            }
          )
          .subscribe();

        balanceTransfersChannel = supabase
          .channel(`user-dashboard-balance-transfers-${userProfile.id}-${Date.now()}`)
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'balance_transfers',
              filter: `receiver_id=eq.${userProfile.id}`,
            },
            () => {
              if (isMounted) {
                handleRefreshBalanceAfterP2P();
                syncP2PHistory();
              }
            }
          )
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'balance_transfers',
              filter: `sender_id=eq.${userProfile.id}`,
            },
            () => {
              if (isMounted) {
                handleRefreshBalanceAfterP2P();
                syncP2PHistory();
              }
            }
          )
          .subscribe();
      } catch {
        // ignore
      }
    }

    return () => {
      isMounted = false;
      window.removeEventListener('bft-p2p-history-updated', syncP2PHistory);
      window.removeEventListener('bft-user-notification-received', handleDepositOrProfileUpdate);
      window.removeEventListener('bft-deposit-processed', handleDepositOrProfileUpdate);
      window.removeEventListener('bft-deposit-completed', handleDepositOrProfileUpdate);
      window.removeEventListener('bft-realtime-profile-update', handleDepositOrProfileUpdate);
      if (profileChannel && typeof profileChannel.unsubscribe === 'function') {
        profileChannel.unsubscribe();
      }
      if (notifChannel && typeof notifChannel.unsubscribe === 'function') {
        notifChannel.unsubscribe();
      }
      if (depositChannel && typeof depositChannel.unsubscribe === 'function') {
        depositChannel.unsubscribe();
      }
      if (balanceTransfersChannel && typeof balanceTransfersChannel.unsubscribe === 'function') {
        balanceTransfersChannel.unsubscribe();
      }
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
    setP2pDashboardToast({
      type: 'success',
      title: 'Numeric ID Copied',
      message: `Your unique Trader Numeric ID (#${userNumericId}) has been copied to clipboard.`,
    });
    setTimeout(() => setCopiedNumericId(false), 2500);
  };

  const handleRefreshBalanceAfterP2P = async () => {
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
        setP2pDashboardToast({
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

        setP2pDashboardToast({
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

  // Live query Supabase profiles, backend KYC state, deposits, and withdrawals
  useEffect(() => {
    let isMounted = true;
    const isUuid = (val?: string) =>
      Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val));

    async function syncLiveSupabaseData() {
      try {
        const currentProfile = userProfileRef.current;
        const { data: { user } } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
        const targetUserId = user?.id || currentProfile.id;
        const targetUuid = isUuid(user?.id) ? user!.id : isUuid(currentProfile.id) ? currentProfile.id : undefined;
        const targetEmail = user?.email || currentProfile.email;
        if (!targetUserId && !targetEmail) return;

        // 1. Sync from backend SQLite KYC endpoint (authoritative across reloads)
        let backendKyc: any = null;
        try {
          const kycRes = await apiGetKycStatus({ userId: targetUserId, email: targetEmail });
          if (kycRes?.ok) {
            backendKyc = kycRes;
          }
        } catch {
          // ignore offline
        }

        // 2. Query Supabase profiles (by UUID or email fallback)
        let supaProfile: any = await fetchSupabaseProfileRow({
          userId: targetUserId,
          userEmail: targetEmail,
          authUid: targetUuid,
        });

        if (isMounted && (supaProfile || backendKyc?.user || backendKyc?.kycSubmission || user?.user_metadata)) {
          const latest = userProfileRef.current;
          const bUser = backendKyc?.user;
          const bSub = backendKyc?.kycSubmission;
          const meta = user?.user_metadata || {};

          const resolvedKycStatus: UserProfile['kycStatus'] = resolveStableKycStatus(
            [
              bUser?.kycStatus,
              bSub?.status,
              supaProfile?.kyc_status,
              meta.kyc_status,
              latest.kycStatus,
            ],
            { userId: targetUserId, email: targetEmail }
          );

          // Ensure Supabase `profiles.kyc_status` is updated to 'verified' if resolvedKycStatus is 'verified'
          // so that background profile polling never sees a stale 'unverified' row.
          if (
            resolvedKycStatus === 'verified' &&
            supaProfile &&
            String(supaProfile.kyc_status || '').toLowerCase() !== 'verified'
          ) {
            commitKycVerifiedToSupabase({
              userId: supaProfile.id || targetUuid || targetUserId,
              userEmail: targetEmail,
              fullName: latest.fullName,
            }).catch(() => {});
          }

          const resolvedAddress =
            bSub?.address ||
            bUser?.address ||
            meta.address ||
            supaProfile?.address ||
            latest.address ||
            '';
          const resolvedDob =
            bSub?.date_of_birth ||
            bUser?.dateOfBirth ||
            meta.date_of_birth ||
            supaProfile?.date_of_birth ||
            latest.dateOfBirth ||
            '';
          const resolvedCountry =
            bSub?.country ||
            meta.country ||
            supaProfile?.country ||
            (bUser?.profileLocked ? bUser?.country : '') ||
            latest.country ||
            'United States';
          const resolvedFullName =
            bSub?.full_name ||
            bUser?.fullName ||
            supaProfile?.full_name ||
            meta.full_name ||
            latest.fullName ||
            '';

          const resolvedLocked = Boolean(
            latest.profileLocked ||
              bUser?.profileLocked ||
              supaProfile?.profile_locked ||
              meta.profile_locked ||
              resolvedKycStatus === 'pending' ||
              resolvedKycStatus === 'verified' ||
              (resolvedAddress && resolvedDob)
          );

          const resolvedDocType =
            bUser?.kycDocType ||
            bSub?.doc_type ||
            meta.kyc_doc_type ||
            latest.kycDocumentType;
          const resolvedDocNumber =
            bUser?.kycDocumentNumber ||
            bSub?.document_number ||
            meta.kyc_doc_number ||
            latest.kycDocumentNumber;
          const resolvedFrontUrl =
            bUser?.kycFrontDocumentUrl ||
            bSub?.front_document_url ||
            meta.front_document_url ||
            latest.kycFrontDocumentUrl;
          const resolvedBackUrl =
            bUser?.kycBackDocumentUrl ||
            bSub?.back_document_url ||
            meta.back_document_url ||
            latest.kycBackDocumentUrl;
          const resolvedFrontFile =
            bUser?.kycDocumentFileName ||
            bSub?.front_file_name ||
            meta.front_file_name ||
            latest.kycDocumentFileName;
          const resolvedBackFile =
            bUser?.kycBackDocumentFileName ||
            bSub?.back_file_name ||
            meta.back_file_name ||
            latest.kycBackDocumentFileName;

          const guardedSync = applyRealtimeProfileUpdate(latest, [], supaProfile, {
            source: 'poll',
            userId: latest.id,
            userEmail: latest.email,
          });
          const nextSelfBalance = guardedSync.updatedProfile.selfBalance;
          const nextDemoBalance = guardedSync.updatedProfile.demoBalance;
          const nextFundedBalance = guardedSync.updatedProfile.fundedBalance;
          const nextNumericId =
            supaProfile?.numeric_id !== undefined && supaProfile?.numeric_id !== null
              ? String(supaProfile.numeric_id).trim()
              : guardedSync.updatedProfile.numericId ?? latest.numericId ?? latest.numeric_id;

          const hasChanges =
            resolvedKycStatus !== latest.kycStatus ||
            resolvedLocked !== Boolean(latest.profileLocked) ||
            (resolvedAddress && resolvedAddress !== latest.address) ||
            (resolvedDob && resolvedDob !== latest.dateOfBirth) ||
            (resolvedLocked && resolvedCountry && resolvedCountry !== latest.country) ||
            (resolvedFullName && resolvedFullName !== latest.fullName) ||
            (resolvedFrontUrl && resolvedFrontUrl !== latest.kycFrontDocumentUrl) ||
            (resolvedBackUrl && resolvedBackUrl !== latest.kycBackDocumentUrl) ||
            nextSelfBalance !== latest.selfBalance ||
            nextDemoBalance !== latest.demoBalance ||
            nextFundedBalance !== latest.fundedBalance ||
            String(nextNumericId ?? '') !== String(latest.numericId ?? latest.numeric_id ?? '');

          if (hasChanges) {
            onUpdateProfile({
              ...latest,
              id: supaProfile?.id || latest.id,
              email: supaProfile?.email || latest.email,
              fullName: resolvedFullName || latest.fullName,
              address: resolvedAddress || latest.address,
              dateOfBirth: resolvedDob || latest.dateOfBirth,
              country: resolvedLocked ? resolvedCountry : latest.country,
              profileLocked: resolvedLocked,
              referralCode: supaProfile?.referral_code || latest.referralCode,
              kycStatus: resolvedKycStatus,
              referredBy: supaProfile?.referred_by || latest.referredBy,
              kycDocumentType: (resolvedDocType as KYCDocumentType) || latest.kycDocumentType,
              kycDocumentNumber: resolvedDocNumber || latest.kycDocumentNumber,
              kycFrontDocumentUrl: resolvedFrontUrl || latest.kycFrontDocumentUrl,
              kycBackDocumentUrl: resolvedBackUrl || latest.kycBackDocumentUrl,
              kycDocumentFileName: resolvedFrontFile || latest.kycDocumentFileName,
              kycBackDocumentFileName: resolvedBackFile || latest.kycBackDocumentFileName,
              selfBalance: nextSelfBalance,
              demoBalance: nextDemoBalance,
              fundedBalance: nextFundedBalance,
              numericId: nextNumericId,
              numeric_id: nextNumericId,
            });
          }
        }

        const effectiveUserUuid =
          targetUuid || (supaProfile?.id && isUuid(String(supaProfile.id)) ? String(supaProfile.id) : undefined);

        let mergedPurchases: NormalizedPurchaseRecord[] = [];
        let mergedDeposits: any[] = [];

        // Fetch from backend /api/purchases and /api/crypto-deposits
        try {
          const [apiPurchasesRes, apiCryptoRes] = await Promise.all([
            apiGetUserPurchases({ userId: targetUserId, email: targetEmail }),
            fetch(`/api/crypto-deposits${targetUserId ? `?userId=${encodeURIComponent(targetUserId)}` : ''}`).then(
              (r) => safeJsonResponse(r, { deposits: [] })
            ),
          ]);
          if (Array.isArray(apiPurchasesRes?.purchases)) {
            for (const row of apiPurchasesRes.purchases) {
              mergedPurchases = mergeRealtimePurchase(mergedPurchases, row, 'INSERT');
            }
          }
          if (Array.isArray(apiCryptoRes?.deposits)) {
            mergedDeposits = [...apiCryptoRes.deposits];
            for (const row of apiCryptoRes.deposits) {
              mergedPurchases = mergeRealtimePurchase(mergedPurchases, row, 'INSERT');
            }
          }
        } catch {
          // ignore offline error
        }

        if (effectiveUserUuid) {
          await expireStaleSupabaseCryptoDeposits(effectiveUserUuid).catch(() => {});
          // Query Supabase funded_accounts, deposits, crypto_deposits, withdrawals, and user_trades tables
          const [fundedRes, depositsRes, cryptoDepsRes, wdsRes, userTradesRes] = await Promise.all([
            supabase
              .from('funded_accounts')
              .select('*')
              .eq('user_id', effectiveUserUuid)
              .order('created_at', { ascending: false }),
            supabase
              .from('deposits')
              .select('*')
              .eq('user_id', effectiveUserUuid)
              .order('created_at', { ascending: false }),
            supabase
              .from('crypto_deposits')
              .select('*')
              .eq('user_id', effectiveUserUuid)
              .order('created_at', { ascending: false }),
            supabase
              .from('withdrawals')
              .select('*')
              .eq('user_id', effectiveUserUuid)
              .order('created_at', { ascending: false }),
            supabase
              .from('user_trades')
              .select('*')
              .eq('user_id', effectiveUserUuid)
              .order('created_at', { ascending: false }),
          ]);

          if (Array.isArray(fundedRes.data)) {
            for (const row of fundedRes.data) {
              const sizeNum = Number(row.account_size || 5000);
              const sizeK = sizeNum >= 1000 ? `${Math.round(sizeNum / 1000)}K` : String(sizeNum);
              mergedPurchases = mergeRealtimePurchase(
                mergedPurchases,
                {
                  id: row.id,
                  user_id: row.user_id,
                  account_id: row.id,
                  package_id: `DLF-${sizeK}`,
                  package_name: `Direct Live Funded ($${sizeNum.toLocaleString('en-US')})`,
                  package_sku: `DLF-${sizeK}`,
                  amount: Number(row.paid_amount || 0),
                  package_amount: sizeNum,
                  account_type: 'challenge',
                  status: 'completed',
                  created_at: row.created_at,
                },
                'INSERT'
              );
            }
          }

          if (Array.isArray(depositsRes.data)) {
            for (const row of depositsRes.data) {
              mergedPurchases = mergeRealtimePurchase(mergedPurchases, row, 'INSERT');
              if (!mergedDeposits.some((d) => String(d.id) === String(row.id))) {
                mergedDeposits.unshift(row);
              }
            }
          }

          if (Array.isArray(cryptoDepsRes.data)) {
            for (const row of cryptoDepsRes.data) {
              mergedPurchases = mergeRealtimePurchase(mergedPurchases, row, 'INSERT');
              if (!mergedDeposits.some((d) => String(d.id) === String(row.id))) {
                mergedDeposits.unshift(row);
              }
            }
          }

          mergedDeposits.sort(
            (a, b) =>
              new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
          );

          if (isMounted) {
            if (wdsRes.data) setSupabaseWithdrawals(wdsRes.data);
            if (Array.isArray(userTradesRes.data)) {
              setSupabaseUserTrades(userTradesRes.data.map((row) => mapFromSupabaseRow(row)));
            }
          }
        } else if (targetUserId) {
          const fetchedTrades = await fetchUserTrades(targetUserId).catch(() => []);
          if (isMounted && Array.isArray(fetchedTrades)) {
            setSupabaseUserTrades(fetchedTrades);
          }
        }

        if (isMounted) {
          setLivePurchases(mergedPurchases);
          if (mergedDeposits.length > 0) {
            setSupabaseDeposits(mergedDeposits);
          } else if (mergedPurchases.length > 0) {
            setSupabaseDeposits(mergedPurchases);
          }
        }
      } catch (err) {
        console.warn('Live Supabase data sync notice:', err);
      }
    }

    syncLiveSupabaseData();

    const realtimeChannel = supabase
      .channel(`realtime:user_dashboard:${userProfileRef.current.id || 'session'}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'profiles',
          ...(userProfileRef.current.id ? { filter: `id=eq.${userProfileRef.current.id}` } : {}),
        },
        () => {
          if (isMounted) syncLiveSupabaseData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'withdrawals' },
        () => {
          if (isMounted) syncLiveSupabaseData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'funded_accounts' },
        () => {
          if (isMounted) syncLiveSupabaseData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'deposits' },
        () => {
          if (isMounted) syncLiveSupabaseData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'crypto_deposits' },
        () => {
          if (isMounted) syncLiveSupabaseData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'trading_accounts' },
        () => {
          if (isMounted) syncLiveSupabaseData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'user_trades' },
        () => {
          if (isMounted) syncLiveSupabaseData();
        }
      )
      .subscribe();

    const interval = setInterval(syncLiveSupabaseData, 5000);
    return () => {
      isMounted = false;
      clearInterval(interval);
      supabase.removeChannel(realtimeChannel);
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
    if (userProfile.telegramHandle) setTelegramHandle(userProfile.telegramHandle);
    setTwoFactor(userProfile.twoFactorEnabled);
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
  }, [
    userProfile.id,
    userProfile.profileLocked,
    userProfile.kycStatus,
    userProfile.kycDocumentFileName,
    userProfile.kycBackDocumentFileName,
  ]);

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUpdateProfile({
          ...userProfile,
          avatarUrl: reader.result,
        });
        soundEngine.playTradeWin();
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveAndLockPersonalDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileErrorMessage(null);
    setProfileSaveMessage(null);

    // If profile is already locked, only allow updating Telegram contact handle
    if (userProfile.profileLocked) {
      const updatedProfile: UserProfile = {
        ...userProfile,
        telegramHandle,
      };
      try {
        await apiUpdateProfile({
          country: userProfile.country,
          telegramHandle,
        });
      } catch {
        // Fallback
      }
      onUpdateProfile(updatedProfile);
      setProfileSaveMessage('Contact preferences updated. Personal identity details remain permanently locked.');
      soundEngine.playTradeWin();
      return;
    }

    const result = validateAndLockProfileDetails(userProfile, {
      fullName,
      address,
      dateOfBirth,
      country,
      telegramHandle,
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
    const trimmedTelegram = telegramHandle.trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      userProfile.id || ''
    );

    // Persist immediately in Supabase (profiles + Auth user_metadata) and backend SQLite DB
    try {
      if (isUuid) {
        await supabase
          .from('profiles')
          .update({ full_name: trimmedName })
          .eq('id', userProfile.id);

        await supabase.auth
          .updateUser({
            data: {
              full_name: trimmedName,
              address: trimmedAddress,
              date_of_birth: trimmedDob,
              country: trimmedCountry,
              telegram_handle: trimmedTelegram,
              profile_locked: true,
            },
          })
          .catch(() => {});
      }

      const apiRes = await apiLockProfile({
        userId: userProfile.id,
        email: userProfile.email,
        fullName: trimmedName,
        address: trimmedAddress,
        dateOfBirth: trimmedDob,
        country: trimmedCountry,
        telegramHandle: trimmedTelegram,
      });

      const updated: UserProfile = {
        ...result.updatedProfile,
        fullName: apiRes?.user?.fullName || trimmedName,
        address: apiRes?.user?.address || trimmedAddress,
        dateOfBirth: apiRes?.user?.dateOfBirth || trimmedDob,
        country: apiRes?.user?.country || trimmedCountry,
        profileLocked: true,
      };

      userProfileRef.current = updated;
      onUpdateProfile(updated);
    } catch {
      userProfileRef.current = result.updatedProfile;
      onUpdateProfile(result.updatedProfile);
    } finally {
      setIsSavingDetails(false);
    }

    setExtractedDocName(trimmedName);
    setExtractedDocDob(trimmedDob);
    setKycMobileStep(2);
    setProfileSaveMessage(
      'Personal details (Full Name, Address, Date of Birth, Country) saved to database and permanently locked! Proceed to Step 2 to upload your Front & Back ID documents.'
    );
    soundEngine.playTradeWin();
    setTimeout(() => {
      const step2El = document.getElementById('kyc-step2-container');
      if (step2El) {
        step2El.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 100);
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
    const safeUserId = userProfile.id || 'user';
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      userProfile.id || ''
    );
    const safeFrontName = fName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const safeBackName = (bName || 'back.png').replace(/[^a-zA-Z0-9._-]/g, '_');
    const safeSelfieName = (sName || 'selfie.png').replace(/[^a-zA-Z0-9._-]/g, '_');

    let frontUrl =
      userProfile.kycFrontDocumentUrl ||
      `https://kwmjonjcwdwvaijcrtjw.supabase.co/storage/v1/object/public/kyc-documents/${safeUserId}/front_${ts}_${safeFrontName}`;
    let backUrl =
      requiresDualSidedUpload(docType) || bName
        ? userProfile.kycBackDocumentUrl ||
          `https://kwmjonjcwdwvaijcrtjw.supabase.co/storage/v1/object/public/kyc-documents/${safeUserId}/back_${ts}_${safeBackName}`
        : '';
    let selfieUrl =
      userProfile.kycSelfieUrl ||
      `https://kwmjonjcwdwvaijcrtjw.supabase.co/storage/v1/object/public/kyc-documents/${safeUserId}/selfie_${ts}_${safeSelfieName}`;

    try {
      // 1. Upload Front Side file to Supabase Storage bucket `kyc-documents`
      if (selectedFrontFile && userProfile.id) {
        const frontPath = `${userProfile.id}/front_${ts}_${safeFrontName}`;
        const { error: frontUploadErr } = await supabase.storage
          .from('kyc-documents')
          .upload(frontPath, selectedFrontFile, { upsert: true });

        const { data: frontPub } = supabase.storage.from('kyc-documents').getPublicUrl(frontPath);
        if (frontPub?.publicUrl) {
          frontUrl = frontPub.publicUrl;
        }
        if (frontUploadErr) {
          console.warn('Supabase Storage front upload notice (using public bucket URL):', frontUploadErr.message);
        }
      }

      // 2. Upload Back Side file to Supabase Storage bucket `kyc-documents`
      if (selectedBackFile && userProfile.id) {
        const backPath = `${userProfile.id}/back_${ts}_${safeBackName}`;
        const { error: backUploadErr } = await supabase.storage
          .from('kyc-documents')
          .upload(backPath, selectedBackFile, { upsert: true });

        const { data: backPub } = supabase.storage.from('kyc-documents').getPublicUrl(backPath);
        if (backPub?.publicUrl) {
          backUrl = backPub.publicUrl;
        }
        if (backUploadErr) {
          console.warn('Supabase Storage back upload notice (using public bucket URL):', backUploadErr.message);
        }
      }

      // 3. Upload Live Selfie Photo to Supabase Storage bucket `kyc-documents`
      if (selectedSelfieFile && userProfile.id) {
        const selfiePath = `${userProfile.id}/selfie_${ts}_${safeSelfieName}`;
        const { error: selfieUploadErr } = await supabase.storage
          .from('kyc-documents')
          .upload(selfiePath, selectedSelfieFile, { upsert: true });

        const { data: selfiePub } = supabase.storage.from('kyc-documents').getPublicUrl(selfiePath);
        if (selfiePub?.publicUrl) {
          selfieUrl = selfiePub.publicUrl;
        }
        if (selfieUploadErr) {
          console.warn('Supabase Storage selfie upload notice:', selfieUploadErr.message);
        }
      }

      // 4. Save KYC submission & public URLs to Supabase tables + Auth metadata with status "verified"
      if (isUuid) {
        await supabase
          .from('kyc_requests')
          .insert({
            user_id: userProfile.id,
            id_photo_url: frontUrl,
            status: 'verified',
          })
          .then(
            () => {},
            () => {}
          );

        await commitKycVerifiedToSupabase({
          userId: userProfile.id,
          userEmail: userProfile.email,
          fullName: userProfile.fullName,
        });

        await supabase.auth
          .updateUser({
            data: {
              full_name: userProfile.fullName,
              address: userProfile.address,
              date_of_birth: userProfile.dateOfBirth,
              country: userProfile.country,
              kyc_status: 'verified',
              profile_locked: true,
              kyc_doc_type: docType,
              kyc_doc_number: documentNumber.trim(),
              front_document_url: frontUrl,
              back_document_url: backUrl,
              selfie_url: selfieUrl,
              front_file_name: fName,
              back_file_name: bName,
              selfie_file_name: sName,
            },
          })
          .catch(() => {});
      } else {
        await commitKycVerifiedToSupabase({
          userId: userProfile.id,
          userEmail: userProfile.email,
          fullName: userProfile.fullName,
        });
      }

      // 5. Persist & Automated verification via backend API (`users`, `kyc_submissions`, `kyc_documents`)
      await apiSubmitKyc({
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
        status: 'verified',
        autoVerify: true,
      });
    } catch (e) {
      console.warn('Supabase KYC upload notice:', e);
    } finally {
      setIsUploadingKyc(false);
    }

    markKycVerifiedLock({ userId: userProfile.id, email: userProfile.email });

    const verifiedProfile: UserProfile = {
      ...userProfile,
      ...evalResult.updatedProfile,
      kycStatus: 'verified',
      profileLocked: true,
      kycDocumentType: docType,
      kycDocumentNumber: documentNumber.trim(),
      kycDocumentFileName: fName,
      kycBackDocumentFileName: bName || undefined,
      kycSelfieFileName: sName || undefined,
      kycFrontDocumentUrl: frontUrl,
      kycBackDocumentUrl: backUrl || undefined,
      kycSelfieUrl: selfieUrl || undefined,
      kycSubmittedAt: new Date(ts).toISOString(),
    };

    userProfileRef.current = verifiedProfile;
    onUpdateProfile(verifiedProfile);
    setKycFeedbackSuccess(
      `KYC Documents & Live Selfie verified successfully! Your account is now Verified and withdrawals are fully unlocked.`
    );
    soundEngine.playTradeWin();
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
      setWithdrawalBlockNotice('Two-Factor Authentication (2FA) is mandatory for withdrawals. Please enable Google Authenticator in the Security & 2FA tab.');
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
        setTwoFactor(true);
        setTwoFactorSetupState('idle');
        setVerificationCode('');
        setTwoFactorSuccess('Google Authenticator 2FA successfully linked and verified!');
        onUpdateProfile({
          ...userProfile,
          twoFactorEnabled: true,
          is2faEnabled: true,
          totpSecret,
        });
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
        setTwoFactor(false);
        setTwoFactorSetupState('idle');
        setTotpSecret('');
        setOtpUrl('');
        setQrCodeDataUrl('');
        setTwoFactorSuccess('2FA has been disabled. You can re-enable it anytime.');
        onUpdateProfile({
          ...userProfile,
          twoFactorEnabled: false,
          is2faEnabled: false,
        });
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

  // Authoritative real user trades merged from Supabase `user_trades` and current session trades
  const authoritativeUserTrades = React.useMemo(
    () => mergeTradesAuthoritatively(trades, supabaseUserTrades),
    [trades, supabaseUserTrades]
  );

  // Real Trading Summary dynamically computed for the active logged-in user
  const currentActiveAccount = accounts.find((a) => a.id === activeAccountId) || accounts[0];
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

  // Filter trades based on the currently selected account for history and analytics consistency.
  // If the selected live account is unfunded ($0 balance) or has 0 trades, isolate it to prevent other account trades from corrupting it.
  const effectiveTrades = React.useMemo(() => {
    if (!currentActiveAccount) return [];
    if (!isSelectedAccountDemo && !isCurrentActiveAccountEligible) {
      return authoritativeUserTrades.filter((t) => t.accountId === currentActiveAccount.id);
    }
    return activeAccountId
      ? authoritativeUserTrades.filter((t) => t.accountId === activeAccountId)
      : authoritativeUserTrades;
  }, [authoritativeUserTrades, currentActiveAccount, isSelectedAccountDemo, isCurrentActiveAccountEligible, activeAccountId]);
  const wonTradesCount = effectiveTrades.filter((t) => t.status === 'won').length;
  const lostTradesCount = effectiveTrades.filter((t) => t.status === 'lost').length;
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
    .filter((t) => t.status === 'won')
    .reduce((sum, t) => sum + Math.max(0, t.pnl || 0), 0);
  const grossLossAmount = effectiveTrades
    .filter((t) => t.status === 'lost')
    .reduce((sum, t) => sum + Math.abs(Math.min(0, t.pnl || -t.investment)), 0);
  const profitFactorDisplay =
    grossLossAmount > 0
      ? (grossWinAmount / grossLossAmount).toFixed(2)
      : grossWinAmount > 0
      ? grossWinAmount.toFixed(2)
      : '0.00';

  const computeBucketStats = (bucketTrades: BinaryTrade[]) => {
    const settled = bucketTrades.filter((t) => t.status === 'won' || t.status === 'lost');
    const wins = settled.filter((t) => t.status === 'won').length;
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

  const isMinimalDashboard = new Set<string>(['accounts', 'live_funded']).has(activeTab);

  const orderedSwitcherAccounts = React.useMemo(() => {
    const seen = new Set<string>();
    const unique = accounts.filter((acc) => {
      if (!acc?.id || seen.has(acc.id)) return false;
      seen.add(acc.id);
      return true;
    });
    const personal = unique.filter((acc) => isPersonalLiveAccount(acc));
    const activeFunded = unique.filter(
      (acc) =>
        !isPersonalLiveAccount(acc) &&
        !isDemoAccount(acc) &&
        !isBreachedOrTerminatedAccount(acc, fundedWallets)
    );
    const breachedFunded = unique.filter(
      (acc) =>
        !isPersonalLiveAccount(acc) &&
        !isDemoAccount(acc) &&
        isBreachedOrTerminatedAccount(acc, fundedWallets)
    );
    const demo = unique.filter((acc) => isDemoAccount(acc));
    return [...personal, ...activeFunded, ...demo, ...breachedFunded];
  }, [accounts, fundedWallets]);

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
    ? resolveLiveFundedAccountMetrics(currentActiveAccount, selectedFundedWallet)
    : null;

  const selectedBalance = currentActiveAccount
    ? isSelectedFunded && selectedLiveMetrics
      ? selectedLiveMetrics.currentBalance
      : Number(currentActiveAccount.currentBalance ?? currentActiveAccount.equity ?? 0)
    : 0;

  const settledEffectiveTrades = effectiveTrades.filter(
    (t) => t.status === 'won' || t.status === 'lost' || t.status === 'draw'
  );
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

  if (isMinimalDashboard) {
    return (
      <div
        data-testid="minimal-dashboard-view"
        className="min-h-[calc(100vh-80px)] w-full bg-[#0B0D10] py-6 sm:py-10 px-4 sm:px-6 lg:px-8 font-sans overflow-x-clip"
      >
        <div className="max-w-6xl mx-auto space-y-6 sm:space-y-8 min-w-0">
          {/* Top Bar: Minimal Title + Quick Terminal Action + Compact Vertical Account Switcher */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-5">
            <div className="space-y-3 pt-0.5 min-w-0">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-xl sm:text-2xl font-display font-semibold tracking-tight text-[#F5F7FA]">
                    Dashboard
                  </h1>
                  {isDashboardActiveBreached && (
                    <BreachStatusBadge
                      accountLabel={dashboardActiveBreachLabel}
                      reason={dashboardActiveBreachReason}
                      isSoft={dashboardActiveIsSoft}
                    />
                  )}
                </div>
                {currentActiveAccount && activeAccountMeta ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-[#9BA3AF]">
                    <span
                      className={`inline-block w-1.5 h-1.5 rounded-full ${
                        isDashboardActiveBreached
                          ? dashboardActiveIsSoft
                            ? 'bg-amber-400'
                            : 'bg-[#F43F5E]'
                          : 'bg-[#22C55E]'
                      }`}
                    />
                    <span className="text-[#E5E7EB] font-medium">{activeAccountMeta.label}</span>
                    <span className="text-white/20">·</span>
                    <span>
                      {isDashboardActiveBreached
                        ? dashboardActiveIsSoft
                          ? 'Paused'
                          : 'Breached'
                        : activeAccountMeta.sublabel}
                    </span>
                  </div>
                ) : (
                  <p className="text-xs sm:text-sm text-[#9BA3AF]">No active account selected</p>
                )}
              </div>

              {currentActiveAccount && !isDashboardActiveBreached && (
                <button
                  type="button"
                  data-testid="dashboard-open-terminal-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    onOpenTerminal(currentActiveAccount.id);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>Open Terminal</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Compact Top-Right Vertical Account Switcher */}
            <div
              data-testid="dashboard-account-switcher"
              className="w-full sm:w-[300px] shrink-0 rounded-xl bg-[#101317] border border-white/[0.08] overflow-hidden"
            >
              <div className="flex items-center justify-between px-3 py-2 border-b border-white/[0.07]">
                <span className="text-[11px] font-medium text-[#9BA3AF]">
                  Accounts ({orderedSwitcherAccounts.length})
                </span>
                {orderedSwitcherAccounts.length > 1 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="Previous account"
                      disabled={activeSwitcherIndex <= 0}
                      onClick={() => handleStepAccount(-1)}
                      className="w-6 h-6 rounded-md flex items-center justify-center text-[#9BA3AF] hover:text-[#F5F7FA] hover:bg-white/[0.06] disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Next account"
                      disabled={activeSwitcherIndex >= orderedSwitcherAccounts.length - 1}
                      onClick={() => handleStepAccount(1)}
                      className="w-6 h-6 rounded-md flex items-center justify-center text-[#9BA3AF] hover:text-[#F5F7FA] hover:bg-white/[0.06] disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {orderedSwitcherAccounts.length === 0 ? (
                <div className="p-3.5 text-center space-y-2.5">
                  <p className="text-xs text-[#9BA3AF]">No active accounts available.</p>
                  <button
                    type="button"
                    onClick={onOpenChallengeModal}
                    className="w-full px-3 py-2 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A] text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Get Live Funded Account
                  </button>
                </div>
              ) : (
                <div
                  ref={switcherListRef}
                  className="max-h-[144px] overflow-y-auto p-1.5 space-y-1"
                  style={{ scrollbarWidth: 'thin', scrollbarColor: 'rgba(255,255,255,0.14) transparent' }}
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
                        data-account-idx={idx}
                        data-testid={`switcher-account-${acc.id}`}
                        onClick={() => {
                          soundEngine.playUiClick();
                          onSelectAccount(acc.id);
                        }}
                        className={`w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-3 text-left transition-colors cursor-pointer border ${
                          isActive
                            ? 'bg-white/[0.07] border-white/[0.14]'
                            : 'bg-transparent border-transparent hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              accBreached
                                ? accSoft
                                  ? 'bg-amber-400'
                                  : 'bg-[#F43F5E]'
                                : isActive
                                ? 'bg-[#22C55E]'
                                : meta.kind === 'funded'
                                ? 'bg-white/30'
                                : 'bg-white/15'
                            }`}
                          />
                          <div className="min-w-0">
                            <div
                              className={`text-xs font-medium truncate ${
                                isActive ? 'text-[#F5F7FA]' : 'text-[#D1D5DB]'
                              }`}
                            >
                              {meta.label}
                            </div>
                            <div
                              className={`text-[11px] truncate ${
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
                        <div
                          className={`text-xs font-mono tabular-nums font-medium shrink-0 ${
                            isActive ? 'text-[#F5F7FA]' : 'text-[#9BA3AF]'
                          }`}
                        >
                          {formatUsdPlain(accBalance)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* 8 Required Wallet & Trading Metrics Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {/* 1. Balance */}
            <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-5 flex flex-col justify-between gap-3 min-w-0">
              <span className="text-xs font-medium text-[#9BA3AF]">Balance</span>
              <div className="text-2xl font-mono tabular-nums font-semibold tracking-tight text-[#F5F7FA] truncate">
                {formatUsdPlain(selectedBalance)}
              </div>
              <span className="text-[11px] text-[#7D8590] font-mono tabular-nums truncate">
                {isSelectedFunded && selectedLiveMetrics
                  ? `Starting ${formatUsdPlain(selectedLiveMetrics.initialBalance)}`
                  : isSelectedPersonalLive
                  ? 'Self Capital'
                  : isSelectedAccountDemo
                  ? 'Virtual practice balance'
                  : 'Current account balance'}
              </span>
            </div>

            {/* 2. Loss Limit & Remaining Buffer */}
            <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-5 flex flex-col justify-between gap-2.5 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#9BA3AF]">Loss Limit</span>
                {isSelectedFunded && (
                  <span className="text-[11px] font-mono tabular-nums text-[#9BA3AF] font-medium">
                    {maxLossLimitPercent}% · {formatUsdPlain(maxLossLimitAmount)}
                  </span>
                )}
              </div>
              <div
                className={`text-2xl font-mono tabular-nums font-semibold tracking-tight truncate ${
                  isSelectedFunded && isMaxLossBreached
                    ? 'text-[#F43F5E]'
                    : 'text-[#F5F7FA]'
                }`}
              >
                {isSelectedFunded ? formatUsdPlain(maxLossRemainingAmount) : 'No Limit'}
              </div>
              {isSelectedFunded ? (
                <div className="space-y-1.5">
                  <div className="w-full h-1 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        maxLossUsedPercent >= 80
                          ? 'bg-[#F43F5E]'
                          : maxLossUsedPercent > 0
                          ? 'bg-white/45'
                          : 'bg-[#22C55E]/70'
                      }`}
                      style={{ width: `${maxLossUsedPercent > 0 ? Math.max(4, maxLossUsedPercent) : 0}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#7D8590] font-mono tabular-nums">
                    <span>Remaining buffer</span>
                    <span>{formatUsdPlain(maxLossUsedAmount)} used</span>
                  </div>
                </div>
              ) : (
                <span className="text-[11px] text-[#7D8590]">
                  {isSelectedPersonalLive ? 'Own capital account' : 'Practice account'}
                </span>
              )}
            </div>

            {/* 3. Profit */}
            <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-5 flex flex-col justify-between gap-3 min-w-0">
              <span className="text-xs font-medium text-[#9BA3AF]">Profit</span>
              <div
                className={`text-2xl font-mono tabular-nums font-semibold tracking-tight truncate ${pnlToneClass(
                  selectedCurrentProfit
                )}`}
              >
                {formatSignedUsd(selectedCurrentProfit)}
              </div>
              <span className="text-[11px] text-[#7D8590] font-mono tabular-nums truncate">
                {isSelectedFunded && selectedLiveMetrics
                  ? `${selectedLiveMetrics.netProfitPercent > 0 ? '+' : ''}${selectedLiveMetrics.netProfitPercent.toFixed(2)}% net change`
                  : 'Current account profit'}
              </span>
            </div>

            {/* 4. 90% Profit Split */}
            <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-5 flex flex-col justify-between gap-3 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#9BA3AF]">90% Profit Split</span>
                <span
                  className={`text-[11px] font-mono tabular-nums font-semibold ${
                    isSelectedAccountDemo ? 'text-[#7D8590]' : 'text-[#22C55E]'
                  }`}
                >
                  {isSelectedFunded
                    ? `${fundedProfitSplitPercent}%`
                    : isSelectedPersonalLive
                    ? '100%'
                    : 'Demo'}
                </span>
              </div>
              <div
                className={`text-2xl font-mono tabular-nums font-semibold tracking-tight truncate ${
                  !isSelectedAccountDemo && traderProfitSplitAmount > 0
                    ? 'text-[#22C55E]'
                    : 'text-[#F5F7FA]'
                }`}
              >
                {isSelectedAccountDemo ? '$0.00' : formatUsdPlain(traderProfitSplitAmount)}
              </div>
              <span className="text-[11px] text-[#7D8590] truncate">
                {isSelectedFunded
                  ? traderProfitSplitAmount > 0
                    ? 'Eligible profit share'
                    : 'No withdrawable profit yet'
                  : isSelectedPersonalLive
                  ? 'Full own capital profit'
                  : 'Not applicable on demo'}
              </span>
            </div>

            {/* 5. Total Trades */}
            <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-5 flex flex-col justify-between gap-3 min-w-0">
              <span className="text-xs font-medium text-[#9BA3AF]">Total Trades</span>
              <div className="text-2xl font-mono tabular-nums font-semibold tracking-tight text-[#F5F7FA]">
                {effectiveTrades.length.toLocaleString('en-US')}
              </div>
              <span className="text-[11px] text-[#7D8590] font-mono tabular-nums truncate">
                {effectiveTrades.length === 0
                  ? 'No trades recorded'
                  : openEffectiveTradesCount > 0
                  ? `${settledEffectiveTrades.length.toLocaleString('en-US')} closed · ${openEffectiveTradesCount.toLocaleString('en-US')} open`
                  : `${settledEffectiveTrades.length.toLocaleString('en-US')} closed trades`}
              </span>
            </div>

            {/* 6. Win Rate */}
            <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-5 flex flex-col justify-between gap-3 min-w-0">
              <span className="text-xs font-medium text-[#9BA3AF]">Win Rate</span>
              <div className="text-2xl font-mono tabular-nums font-semibold tracking-tight text-[#F5F7FA]">
                {totalSettled > 0 ? `${winRatePercent.toFixed(1)}%` : '0.0%'}
              </div>
              <span className="text-[11px] text-[#7D8590] font-mono tabular-nums truncate">
                {totalSettled > 0
                  ? `${wonTradesCount.toLocaleString('en-US')} Won · ${lostTradesCount.toLocaleString('en-US')} Lost`
                  : '0 Won · 0 Lost'}
              </span>
            </div>

            {/* 7. Net Total Profit / Loss */}
            <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-5 flex flex-col justify-between gap-3 min-w-0">
              <span className="text-xs font-medium text-[#9BA3AF]">Net Total Profit / Loss</span>
              <div
                data-testid="dashboard-net-pnl"
                className={`text-2xl font-mono tabular-nums font-semibold tracking-tight truncate ${pnlToneClass(
                  netRealizedPnl
                )}`}
              >
                {formatSignedUsd(netRealizedPnl)}
              </div>
              <span className="text-[11px] text-[#7D8590] truncate">
                {settledEffectiveTrades.length === 0
                  ? 'No closed trades'
                  : netRealizedPnl > 0.004
                  ? 'Net realized profit'
                  : netRealizedPnl < -0.004
                  ? 'Net realized loss'
                  : 'Break-even'}
              </span>
            </div>

            {/* 8. Total Turnover */}
            <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-5 flex flex-col justify-between gap-3 min-w-0">
              <span className="text-xs font-medium text-[#9BA3AF]">Total Turnover</span>
              <div className="text-2xl font-mono tabular-nums font-semibold tracking-tight text-[#F5F7FA] truncate">
                {formatUsdPlain(totalTurnover)}
              </div>
              <span className="text-[11px] text-[#7D8590] truncate">
                {effectiveTrades.length === 0 ? 'No volume recorded' : 'Total traded volume'}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (new Set<string>(['affiliate']).has(activeTab)) {
    return (
      <div
        data-testid="affiliate-only-view"
        className="min-h-[calc(100vh-80px)] w-full bg-[#0B0D10] py-6 sm:py-10 px-4 sm:px-6 lg:px-8 font-sans overflow-x-clip"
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
      {/* Ultra-Compact Trader Profile Header Card */}
      <div className="p-3.5 sm:p-7 rounded-2xl sm:rounded-3xl bg-[#11141A]/95 backdrop-blur-md border border-white/[0.08] shadow-[0_8px_30px_rgba(0,0,0,0.65)] mb-4 sm:mb-6">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 sm:gap-6">
          {/* Top / Left Identity Row: Compact side-by-side layout on mobile */}
          <div className="flex items-center gap-3 sm:gap-5 text-left min-w-0">
            <div className="relative group shrink-0">
              <img
                src={userProfile.avatarUrl || BUILTIN_AVATARS[0]}
                alt={userProfile.fullName || 'Trader'}
                className="w-14 h-14 sm:w-20 sm:h-20 rounded-xl sm:rounded-2xl object-cover ring-2 ring-white/20 bg-[#07080A]"
              />
              <label
                htmlFor="quick-avatar-upload"
                className="absolute inset-0 bg-black/60 rounded-xl sm:rounded-2xl opacity-0 group-hover:opacity-100 flex items-center justify-center cursor-pointer transition-opacity"
                title="Upload Custom Profile Photo"
              >
                <Camera className="w-4 h-4 sm:w-6 sm:h-6 text-[#22C55E]" />
                <input
                  id="quick-avatar-upload"
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoUpload}
                  className="hidden"
                />
              </label>
              <span
                data-testid="user-kyc-status-badge"
                className={`absolute -bottom-1 -right-1 px-1.5 sm:px-2 py-0.5 rounded-full text-[8px] sm:text-[9px] font-black uppercase tracking-wider font-mono border shadow-sm ${
                  userProfile.kycStatus === 'verified'
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : userProfile.kycStatus === 'pending'
                    ? 'bg-sky-500/20 text-sky-300 border-sky-400/40'
                    : 'bg-rose-600 text-white border-rose-400'
                }`}
              >
                {formatKycStatusBadgeText(userProfile.kycStatus)}
              </span>
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2.5">
                <BftLogo
                  imgClassName="h-5 sm:h-8 w-auto shrink-0"
                  testId="dashboard-header-bft-logo"
                  alt="BFT Bull Logo"
                />
                <h1 className="text-sm sm:text-2xl font-display font-bold tracking-tight text-[#F5F7FA] truncate">
                  {userProfile.fullName || 'New BFT Trader'}
                </h1>
                <button
                  type="button"
                  data-testid="dashboard-header-numeric-id-badge"
                  onClick={handleCopyUserNumericId}
                  title="Click to copy your unique Trader Numeric ID (numeric_id) for P2P transfers"
                  className="inline-flex items-center gap-1.5 text-[10px] sm:text-xs font-mono tabular-nums text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 px-2.5 py-0.5 rounded-lg font-black shrink-0 cursor-pointer transition-colors"
                >
                  <span>Numeric ID: #{userNumericId}</span>
                  {copiedNumericId ? (
                    <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                  ) : (
                    <Copy className="w-3 h-3 text-emerald-400 shrink-0" />
                  )}
                </button>
                <span className="text-[10px] sm:text-xs font-mono text-sky-300 bg-sky-500/10 border border-sky-400/30 px-2 sm:px-2.5 py-0.5 rounded-lg font-bold shrink-0">
                  Ref Code: {userProfile.referralCode || (userProfile.id ? `BFT-${String(userProfile.id).replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase()}` : 'BFT-TRADER')}
                </span>
                {isProfileLocked && (
                  <span
                    data-testid="header-profile-locked-pill"
                    className="inline-flex items-center gap-1 text-[9.5px] sm:text-[10px] font-mono bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 px-2 py-0.5 rounded-lg font-bold shrink-0"
                  >
                    <Lock className="w-2.5 h-2.5 sm:w-3 sm:h-3" /> Identity Locked
                  </span>
                )}
              </div>

              <p className="text-[11px] sm:text-xs text-[#9BA3AF] mt-0.5 sm:mt-1 font-mono truncate">
                {userProfile.email}
              </p>

              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1.5 sm:mt-2.5 text-[10.5px] sm:text-xs text-[#9BA3AF]">
                <span data-testid="profile-header-country" className="flex items-center gap-1 font-mono">
                  <Globe className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#9BA3AF] shrink-0" />
                  <CountryFlagIcon country={userProfile.country} className="w-4 h-3 sm:w-5 sm:h-3.5 rounded-[2px] shadow-sm border border-white/10 shrink-0 inline-block align-middle object-cover" />
                  <span className="truncate">{userProfile.country || 'United States'}</span>
                </span>
                {userProfile.dateOfBirth && (
                  <span className="flex items-center gap-1 font-mono text-[#9BA3AF]">
                    <Calendar className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#9BA3AF]" /> DOB: {userProfile.dateOfBirth}
                  </span>
                )}
                <span
                  data-testid="dashboard-kyc-summary-text"
                  className={`flex items-center gap-1 font-semibold font-mono ${
                    userProfile.kycStatus === 'verified'
                      ? 'text-emerald-400'
                      : userProfile.kycStatus === 'pending'
                      ? 'text-sky-300'
                      : 'text-rose-400'
                  }`}
                >
                  <ShieldCheck className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                  <span>KYC Status: {formatKycStatusBadgeText(userProfile.kycStatus)}</span>
                </span>
              </div>
            </div>
          </div>

          {/* Action Buttons: Compact 2x2 Grid on Mobile, Horizontal Row on Desktop */}
          <div
            data-testid="profile-header-actions-grid"
            className="grid grid-cols-2 sm:flex sm:flex-wrap items-center justify-center gap-1.5 sm:gap-2 w-full lg:w-auto pt-2.5 lg:pt-0 border-t border-white/10 lg:border-t-0"
          >
            <NotificationBellDropdown
              userProfile={userProfile}
              accounts={accounts}
              onUpdateProfile={onUpdateProfile}
              onUpdateAccount={onUpdateAccount}
              onTriggerInstantToast={(toast) => setP2pDashboardToast(toast)}
            />

            <button
              type="button"
              data-testid="dashboard-open-p2p-transfer-btn"
              onClick={() => {
                soundEngine.playUiClick();
                setIsP2PModalOpen(true);
              }}
              className="min-h-[38px] sm:min-h-[42px] px-2.5 py-2 sm:px-4 sm:py-2.5 rounded-xl bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.12] text-[#F5F7FA] font-mono text-[11px] sm:text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer bft-touch-scale"
            >
              <Send className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span className="truncate">P2P Transfer</span>
            </button>

            <button
              type="button"
              data-testid="dashboard-request-withdrawal-btn"
              onClick={() => handleAttemptWithdrawal()}
              className={`min-h-[38px] sm:min-h-[42px] px-2.5 py-2 sm:px-4 sm:py-2.5 rounded-xl font-mono text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border bft-touch-scale ${
                kycWithdrawalCheck.allowed
                  ? 'bg-[#22C55E] hover:bg-[#16A34A] text-white border-[#22C55E]'
                  : 'bg-[#171B23] hover:bg-white/[0.08] text-[#F5F7FA] border-white/[0.12]'
              }`}
            >
              {kycWithdrawalCheck.allowed ? (
                <Zap className="w-3.5 h-3.5 fill-current shrink-0" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              )}
              <span className="truncate">Request Withdrawal</span>
            </button>

            <button
              type="button"
              data-testid="dashboard-export-csv-btn"
              onClick={() => handleExportCSV()}
              className="min-h-[38px] sm:min-h-[42px] px-2.5 py-2 sm:px-4 sm:py-2.5 rounded-xl bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.12] text-[#F5F7FA] font-mono text-[11px] sm:text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer bft-touch-scale"
            >
              <Download className="w-3.5 h-3.5 text-[#9BA3AF] shrink-0" />
              <span className="truncate">Export CSV</span>
            </button>

            <button
              type="button"
              data-testid="dashboard-buy-challenge-btn"
              onClick={onOpenChallengeModal}
              className="min-h-[38px] sm:min-h-[42px] px-2.5 py-2 sm:px-5 sm:py-2.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-white font-bold text-[11px] sm:text-xs transition-all cursor-pointer shrink-0 font-mono flex items-center justify-center gap-1.5 bft-touch-scale"
            >
              <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {accounts.length === 0 ? 'Choose a Plan / Buy Challenge' : '+ Buy Another Account'}
              </span>
            </button>

            {onLogout && (
              <button
                type="button"
                data-testid="dashboard-profile-logout-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  onLogout();
                }}
                className="min-h-[38px] sm:min-h-[42px] px-2.5 py-2 sm:px-4 sm:py-2.5 rounded-xl bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/40 text-rose-300 hover:text-white font-mono text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer shrink-0 bft-touch-scale"
                title="Sign Out of Your Profile"
              >
                <LogOut className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span className="truncate">Sign Out</span>
              </button>
            )}

            {isUserAdmin && (
              <button
                type="button"
                data-testid="dashboard-open-admin-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  if (onOpenAdminDashboard) {
                    onOpenAdminDashboard();
                  } else {
                    setActiveTab('admin_users');
                  }
                }}
                className="col-span-2 sm:col-span-1 min-h-[38px] sm:min-h-[42px] px-3 py-2 sm:px-4 sm:py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-mono text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer shrink-0 bft-touch-scale"
                title="Open Administrative Command Center"
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Admin Console</span>
              </button>
            )}
          </div>
        </div>

        {/* KYC Compliance / Pending Banner */}
        {userProfile.kycStatus !== 'verified' && (
          <div
            data-testid="dashboard-kyc-lock-banner"
            className="mt-3 sm:mt-5 p-2.5 sm:p-4 rounded-xl sm:rounded-2xl bg-[#0B0D10] border border-white/[0.08] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 sm:gap-3 text-[11px] sm:text-xs font-mono"
          >
            <div className="flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 sm:w-5 sm:h-5 text-sky-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-[#F5F7FA] uppercase">
                  KYC Status: {formatKycStatusBadgeText(userProfile.kycStatus)} —{' '}
                  {userProfile.kycStatus === 'pending'
                    ? 'Document Review In Progress'
                    : 'Withdrawals Restricted'}
                </div>
                <p className="text-[#9BA3AF] mt-0.5 text-[10.5px] sm:text-xs">
                  {userProfile.kycStatus === 'pending'
                    ? 'Your personal details and dual-sided ID documents have been saved to the database and are currently Pending Verification.'
                    : KYC_WITHDRAWAL_LOCK_MESSAGE}
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid="goto-kyc-tab-btn"
              onClick={() => {
                soundEngine.playUiClick();
                setActiveTab('kyc');
              }}
              className="w-full sm:w-auto px-3.5 py-2 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-white font-bold text-[11px] sm:text-xs uppercase shrink-0 cursor-pointer transition-colors text-center"
            >
              {userProfile.kycStatus === 'pending' ? 'View KYC Status →' : 'Complete Automated KYC →'}
            </button>
          </div>
        )}

        {/* Explicit Withdrawal Blocked Alert Notice when user clicks Request Withdrawal while Unverified or 2FA disabled */}
        {withdrawalBlockNotice && (
          <div
            data-testid="withdrawal-blocked-alert"
            className="mt-2.5 sm:mt-3 p-3 rounded-xl bg-rose-950/90 border border-rose-500 text-xs font-mono text-rose-200 flex items-center justify-between gap-3"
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
                  setActiveTab('security');
                } else {
                  setActiveTab('kyc');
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
      </div>

      {/* Navigation Tabs (Desktop view) */}
      <div className="hidden lg:flex gap-2 border-b border-white/[0.08] mb-8 overflow-x-auto pb-2 font-mono">
        {[
          { id: 'accounts', label: `My Trading Accounts (${accounts.length})` },
          { id: 'live_funded', label: 'Live Funded Account' },
          { id: 'kyc', label: `KYC Verification (${formatKycStatusBadgeText(userProfile.kycStatus)})` },
          { id: 'profile', label: 'Profile & Personal Details' },
          { id: 'analytics', label: 'Performance Analytics' },
          { id: 'affiliate', label: 'Affiliate Program' },
          { id: 'security', label: 'Security & 2FA' },
          ...(isUserAdmin ? [{ id: 'admin_users', label: 'Admin Command Center (RBAC)' }] : []),
        ].map((tab) => {
          const isIceBlueTab = tab.id === 'live_funded';
          return (
            <button
              key={tab.id}
              data-testid={`dashboard-tab-${tab.id}`}
              onClick={() => {
                soundEngine.playUiClick();
                setActiveTab(tab.id as any);
              }}
              className={`px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer touch-manipulation ${
                activeTab === tab.id
                  ? isIceBlueTab
                    ? 'bg-[#38BDF8] text-[#07080A] font-bold'
                    : 'bg-[#22C55E] text-white font-bold'
                  : isIceBlueTab
                  ? 'text-[#38BDF8] hover:text-white hover:bg-[#38BDF8]/10 border border-[#38BDF8]/25'
                  : 'text-[#9BA3AF] hover:text-white hover:bg-white/[0.05]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Navigation Tabs (Mobile & Tablet Glassmorphic Dropdown Popover) */}
      <div className="lg:hidden mb-4 sm:mb-6 relative font-mono">
        <label className="text-[10px] uppercase font-mono font-bold tracking-wider text-[#9BA3AF] block mb-1.5">
          Select Profile Section:
        </label>
        <div className="relative">
          <button
            type="button"
            data-testid="mobile-dashboard-tab-dropdown-btn"
            aria-expanded={isMobileTabDropdownOpen}
            onClick={() => {
              soundEngine.playUiClick();
              setIsMobileTabDropdownOpen(!isMobileTabDropdownOpen);
            }}
            className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-[#11141A] border text-[#F5F7FA] text-xs font-bold flex items-center justify-between transition-all duration-200 cursor-pointer touch-manipulation bft-touch-scale ${
              isMobileTabDropdownOpen
                ? 'border-white/25'
                : 'border-white/[0.1] hover:border-white/20'
            }`}
          >
            <div className="flex items-center gap-2.5 truncate">
              <span className="w-7 h-7 rounded-lg bg-white/[0.06] border border-white/[0.08] flex items-center justify-center shrink-0">
                {activeTab === 'accounts' && <CreditCard className="w-4 h-4 text-[#22C55E]" />}
                {activeTab === 'live_funded' && <Zap className="w-4 h-4 text-[#38BDF8]" />}
                {activeTab === 'kyc' && <ShieldCheck className="w-4 h-4 text-[#22C55E]" />}
                {activeTab === 'profile' && <User className="w-4 h-4 text-[#22C55E]" />}
                {activeTab === 'analytics' && <TrendingUp className="w-4 h-4 text-[#22C55E]" />}
                {activeTab === 'affiliate' && <Sparkles className="w-4 h-4 text-[#22C55E]" />}
                {activeTab === 'security' && <Smartphone className="w-4 h-4 text-[#22C55E]" />}
                {activeTab === 'admin_users' && <ShieldCheck className="w-4 h-4 text-purple-400" />}
              </span>

              <span className="truncate">
                {activeTab === 'accounts' && `My Trading Accounts (${accounts.length})`}
                {activeTab === 'live_funded' && 'Live Funded Account'}
                {activeTab === 'kyc' && `KYC Verification (${formatKycStatusBadgeText(userProfile.kycStatus)})`}
                {activeTab === 'profile' && 'Profile & Personal Details'}
                {activeTab === 'analytics' && 'Performance Analytics'}
                {activeTab === 'affiliate' && 'Affiliate Program'}
                {activeTab === 'security' && 'Security & 2FA'}
                {activeTab === 'admin_users' && 'Admin Command Center'}
              </span>

              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#22C55E]/15 border border-[#22C55E]/40 text-[#22C55E] text-[9.5px] font-bold uppercase tracking-wider shrink-0">
                <Check className="w-2.5 h-2.5 stroke-[3]" />
                <span>Active</span>
              </span>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-[#9BA3AF] transition-transform duration-200 shrink-0 ${
                isMobileTabDropdownOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {isMobileTabDropdownOpen && (
            <div className="absolute left-0 right-0 top-full mt-2 z-50 rounded-xl bg-[#11141A] border border-white/[0.12] shadow-2xl p-1.5 space-y-1 text-xs">
              {[
                { id: 'accounts', label: `My Trading Accounts (${accounts.length})`, icon: <CreditCard className="w-4 h-4 shrink-0" /> },
                { id: 'live_funded', label: 'Live Funded Account', icon: <Zap className="w-4 h-4 text-[#38BDF8] shrink-0" /> },
                { id: 'kyc', label: 'KYC Verification', icon: <ShieldCheck className="w-4 h-4 shrink-0" />, badge: formatKycStatusBadgeText(userProfile.kycStatus) },
                { id: 'profile', label: 'Profile & Personal Details', icon: <User className="w-4 h-4 shrink-0" /> },
                { id: 'analytics', label: 'Performance Analytics', icon: <TrendingUp className="w-4 h-4 shrink-0" /> },
                { id: 'affiliate', label: 'Affiliate Program', icon: <Sparkles className="w-4 h-4 shrink-0" /> },
                { id: 'security', label: 'Security & 2FA', icon: <Smartphone className="w-4 h-4 shrink-0" /> },
                ...(isUserAdmin ? [{ id: 'admin_users', label: 'Admin Command Center', icon: <ShieldCheck className="w-4 h-4 text-purple-400 shrink-0" /> }] : []),
              ].map((tab) => {
                const isTabSelected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    data-testid={`mobile-tab-item-${tab.id}`}
                    onClick={() => {
                      soundEngine.playUiClick();
                      setActiveTab(tab.id as any);
                      setIsMobileTabDropdownOpen(false);
                    }}
                    className={`w-full min-h-[44px] px-3 py-2.5 rounded-lg flex items-center justify-between font-bold text-left transition-all duration-150 cursor-pointer touch-manipulation bft-touch-scale ${
                      isTabSelected
                        ? 'bg-white/[0.08] border border-white/[0.15] text-white font-bold'
                        : 'text-[#9BA3AF] hover:text-white hover:bg-white/[0.04] border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 truncate">
                      <span
                        className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${
                          isTabSelected
                            ? 'bg-[#22C55E] text-white'
                            : 'bg-white/5 text-[#9BA3AF] border border-white/10'
                        }`}
                      >
                        {tab.icon}
                      </span>
                      <span className="truncate">{tab.label}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 ml-2">
                      {tab.badge && (
                        <span className="text-[9.5px] px-2 py-0.5 rounded font-bold uppercase bg-[#07080A] text-sky-300 border border-white/10">
                          {tab.badge}
                        </span>
                      )}
                      {isTabSelected && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#22C55E]/15 border border-[#22C55E]/40 text-[#22C55E] text-[10px] font-bold">
                          <Check className="w-3 h-3 stroke-[3]" />
                          <span>✓ (Active)</span>
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Tab 1: My Trading Accounts */}
      {activeTab === 'accounts' && (
        <div className="space-y-4">
          {/* P2P Balance Transfer & Trader Numeric ID Quick Bar */}
          <div
            data-testid="dashboard-p2p-transfer-card"
            className="p-4 sm:p-5 rounded-2xl bg-[#11141A] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 font-mono"
          >
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center text-sky-400 shrink-0">
                <Send className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm sm:text-base font-display font-bold text-[#F5F7FA]">
                    P2P Instant Balance Transfer
                  </h3>
                  <span
                    data-testid="dashboard-card-numeric-id"
                    className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-bold tabular-nums"
                  >
                    Your Numeric ID: #{userNumericId}
                  </span>
                </div>
                <p className="text-xs text-[#9BA3AF] mt-0.5 font-sans">
                  Self-Capital Balance:{' '}
                  <strong
                    data-testid="dashboard-p2p-live-balance"
                    className="text-emerald-400 font-mono tabular-nums"
                  >
                    ${transferableLiveBalanceInfo.availableLiveBalance.toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    USD
                  </strong>{' '}
                  • Transfers are only allowed from your Self-Capital (Live Balance) with 0% fee.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="dashboard-copy-trading-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  window.dispatchEvent(new CustomEvent('bft-open-copy-trading-modal'));
                }}
                className="px-3.5 py-2.5 rounded-xl bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.12] text-[#F5F7FA] text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <UserCheck className="w-3.5 h-3.5 text-sky-400" />
                <span>Copy Trading</span>
              </button>
              <button
                type="button"
                data-testid="dashboard-copy-numeric-id-btn"
                onClick={handleCopyUserNumericId}
                className="px-3 py-2.5 rounded-xl bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.12] text-[#F5F7FA] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                {copiedNumericId ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-400">Copied #{userNumericId}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-[#9BA3AF]" />
                    <span>Copy ID</span>
                  </>
                )}
              </button>
              <button
                type="button"
                data-testid="dashboard-send-p2p-balance-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  setIsP2PModalOpen(true);
                }}
                className="px-4 py-2.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-white text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send P2P Balance</span>
              </button>
            </div>
          </div>

          {p2pDashboardToast && (
            <div
              data-testid="dashboard-p2p-toast-banner"
              className={`p-3.5 rounded-xl border text-xs font-mono flex items-center justify-between gap-3 ${
                p2pDashboardToast.type === 'success'
                  ? 'bg-emerald-950/85 border-emerald-500/50 text-emerald-200'
                  : 'bg-rose-950/85 border-rose-500/50 text-rose-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {p2pDashboardToast.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span>
                  <strong className="text-white">{p2pDashboardToast.title}:</strong>{' '}
                  {p2pDashboardToast.message}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setP2pDashboardToast(null)}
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
                        ? 'border-purple-500/60 hover:border-purple-400'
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
                            <span className="text-base font-black text-white font-mono">
                              {isPersonal
                                ? `Personal Live (${acc.id})`
                                : isDemo
                                ? `Demo (${acc.id})`
                                : isChallengeCard
                                ? 'Challenge'
                                : acc.id}
                            </span>
                            <span
                              data-testid={`account-tier-badge-${acc.id}`}
                              data-badge-color={isPassedChallenge ? 'emerald' : badgeMeta.badge_color}
                              className={`text-[10px] font-black ${
                                isChallengeCard ? '' : 'uppercase '
                              }px-2 py-0.5 rounded font-mono border ${
                                isPersonal
                                  ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/45'
                                  : isDemo
                                  ? 'bg-amber-400/15 text-amber-300 border-amber-400/45'
                                  : isRealFunded
                                  ? 'bg-purple-500/20 text-purple-300 border-purple-500/55'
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
                                ? 'REAL FUNDED'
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
                            ? 'bg-purple-950/80 text-purple-300 border border-purple-500/50'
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
                        className="mb-3 p-2.5 rounded-xl bg-purple-950/25 border border-purple-500/35 font-mono text-[11px] flex flex-wrap items-center justify-between gap-2"
                      >
                        <span className="text-purple-200 font-bold flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-purple-400 shrink-0" />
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
                          <span>Unlocks Purple REAL FUNDED &amp; Certificate on completion</span>
                          {challengeTarget.isTargetMet && onPassChallengePhase && (
                            <button
                              type="button"
                              data-testid={`claim-live-account-btn-${acc.id}`}
                              onClick={() => onPassChallengePhase(acc)}
                              className="px-2 py-0.5 rounded bg-purple-500 text-white font-black uppercase cursor-pointer"
                            >
                              Unlock Real Funded →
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
                              className="px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer font-mono bg-purple-500/20 hover:bg-purple-500/30 text-purple-200 border border-purple-500/50 transition-all whitespace-nowrap shrink-0"
                            >
                              <Award className="w-3.5 h-3.5 text-purple-300 shrink-0" />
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
                    No deposit requests recorded in Supabase yet.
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
                        depStatus === 'approved' ||
                        depStatus === 'completed' ||
                        depStatus === 'active';
                      const isDepFailed =
                        depStatus === 'failed' ||
                        depStatus === 'declined' ||
                        depStatus === 'rejected';
                      return (
                        <div
                          key={dep.id}
                          data-testid={`supabase-deposit-row-${dep.id}`}
                          className="p-3 rounded-xl bg-[#11141A] border border-white/[0.08] flex items-center justify-between text-xs"
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-black text-[#22C55E]">
                                +${Number(dep.amount || dep.package_amount || 0).toFixed(2)} USDT
                              </span>
                              <span
                                data-testid={`deposit-status-badge-${dep.id}`}
                                className={`px-2 py-0.5 rounded text-[9px] font-bold uppercase border ${
                                  isDepSuccess
                                    ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                                    : isDepFailed
                                    ? 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                                    : 'bg-sky-500/20 text-sky-300 border-sky-400/40'
                                }`}
                              >
                                {depStatus}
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

            {/* P2P Transfers Payment History Section (Sent & Received) */}
            <div
              data-testid="dashboard-p2p-payment-history-section"
              className="mt-6 p-4 rounded-2xl bg-[#0B0D10] border border-white/[0.08] space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase text-white flex items-center gap-1.5">
                  <Send className="w-4 h-4 text-sky-400" /> P2P Transfers Payment History ({dedupedP2PTransfers.length})
                </h4>
                <span className="text-[10px] text-[#9BA3AF]">
                  Self-Capital Ledger (<code className="text-sky-300">transfer_balance_p2p</code>)
                </span>
              </div>

              {dedupedP2PTransfers.length === 0 ? (
                <div className="p-4 rounded-xl bg-[#11141A] text-center text-xs text-[#9BA3AF]">
                  No P2P Self-Capital transfers recorded yet.
                </div>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {dedupedP2PTransfers.map((p2p) => {
                    const isSent = p2p.direction === 'sent' || p2p.type === 'P2P Transfer Sent';
                    const counterpartyName = isSent ? p2p.receiverName : p2p.senderName;
                    const counterpartyId = isSent ? p2p.receiverNumericId : p2p.senderNumericId;
                    const counterpartyDisplay = counterpartyName
                      ? `${counterpartyName} (#${counterpartyId})`
                      : `#${counterpartyId}`;
                    const isFailed = p2p.status === 'failed';
                    return (
                      <div
                        key={`p2p-ledger-${p2p.id}`}
                        data-testid={`dashboard-p2p-payment-row-${p2p.id}`}
                        className="p-3 rounded-xl bg-[#16161c] border border-white/10 flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`font-black tabular-nums ${
                                isSent ? 'text-rose-400' : 'text-[#00e676]'
                              }`}
                            >
                              {isSent ? `-$${p2p.amount.toFixed(2)}` : `+$${p2p.amount.toFixed(2)}`}
                            </span>
                            <span className="font-bold text-white">
                              {isSent ? 'P2P Transfer Sent' : 'P2P Deposit Received'}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[9px] font-black uppercase border ${
                                isSent
                                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                                  : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              }`}
                            >
                              {isSent
                                ? `Receiver: ${counterpartyDisplay}`
                                : `Sender: ${counterpartyDisplay}`}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[9px] font-black uppercase border ${
                                isFailed
                                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                                  : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              }`}
                            >
                              {isFailed ? 'FAILED' : 'COMPLETED'}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 mt-1">
                            ID: {p2p.id} • Self-Capital Balance
                          </div>
                        </div>
                        <div className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                          {new Date(p2p.createdAt).toLocaleString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab: Live Funded Account Cockpit */}
      {activeTab === 'live_funded' && (
        <LiveFundedDashboardView
          accounts={accounts}
          activeAccountId={activeAccountId}
          fundedWallets={fundedWallets}
          userProfile={userProfile}
          nowTick={nowTick}
          onSelectAccount={onSelectAccount}
          onOpenTerminal={onOpenTerminal}
          onOpenAnalytics={(acc) => setAnalyticsModalAccount(acc)}
          onRequestPayout={(accId) => handleAttemptWithdrawal(accId)}
          onOpenChallengeModal={onOpenChallengeModal}
          onOpenPassedCertificate={onOpenPassedCertificate}
        />
      )}

      {/* Tab 2: Strict KYC Identity Verification & Profile Lock */}
      {activeTab === 'kyc' && (
        <div className="space-y-4">
          {/* KYC Status Header Banner */}
          <div
            data-testid="kyc-tab-status-header"
            className="p-4 sm:p-5 rounded-2xl bg-[#11141A] border border-white/[0.08] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 font-mono"
          >
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[#9BA3AF]">
                BFT Institutional Compliance & Identity Verification
              </div>
              <h2 className="text-base sm:text-lg font-display font-bold text-[#F5F7FA] mt-0.5">
                KYC Identity Verification Module
              </h2>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-xs text-[#9BA3AF]">Current Status:</span>
              <span
                data-testid="kyc-tab-status-badge"
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wide border ${
                  userProfile.kycStatus === 'verified' || userProfile.kycStatus === 'approved'
                    ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                    : userProfile.kycStatus === 'pending'
                    ? 'bg-sky-500/20 text-sky-300 border-sky-400/40'
                    : 'bg-[#171B23] text-rose-400 border-rose-500/40'
                }`}
              >
                {formatKycStatusBadgeText(userProfile.kycStatus)}
              </span>
            </div>
          </div>

          {/* Mobile Responsive Stepper Tabs (< 1024px) */}
          <div className="lg:hidden p-1 rounded-2xl bg-[#0B0D10] border border-white/[0.08] flex font-mono text-xs">
            <button
              type="button"
              data-testid="kyc-mobile-step1-btn"
              onClick={() => setKycMobileStep(1)}
              className={`flex-1 py-3 px-3 rounded-xl font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] ${
                kycMobileStep === 1
                  ? 'bg-[#22C55E] text-white'
                  : 'text-[#9BA3AF] hover:text-white'
              }`}
            >
              <span>1. Personal Details</span>
              {isProfileLocked && <Check className="w-3.5 h-3.5 text-white" />}
            </button>
            <button
              type="button"
              data-testid="kyc-mobile-step2-btn"
              onClick={() => {
                if (isProfileLocked) setKycMobileStep(2);
              }}
              className={`flex-1 py-3 px-3 rounded-xl font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] ${
                kycMobileStep === 2
                  ? 'bg-[#22C55E] text-white'
                  : isProfileLocked
                  ? 'text-[#F5F7FA] hover:text-white'
                  : 'text-slate-600 cursor-not-allowed'
              }`}
            >
              <span>2. Upload Document</span>
              {!isProfileLocked && <Lock className="w-3.5 h-3.5" />}
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Step 1 Column (5 cols): Personal Profile Details & Permanent Lock */}
            <div className={`lg:col-span-5 p-5 sm:p-6 rounded-3xl bg-[#11141A] border border-white/[0.08] flex flex-col justify-between ${kycMobileStep === 2 ? 'hidden lg:flex' : 'flex'}`}>
            <div>
              <div className="flex items-center justify-between mb-4">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/[0.1] text-[#F5F7FA] text-xs font-mono font-bold uppercase">
                  Step 1 of 2 • Identity Details
                </span>
                {isProfileLocked ? (
                  <span
                    data-testid="profile-locked-badge"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 text-[11px] font-mono font-bold"
                  >
                    <Lock className="w-3 h-3" /> Locked & Immutable
                  </span>
                ) : (
                  <span className="text-[11px] font-mono text-sky-300 font-bold">
                    Action Required
                  </span>
                )}
              </div>

              <h3 className="text-lg font-black text-white font-mono">
                Official Personal Profile Details
              </h3>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                Enter your official legal <strong className="text-white">Full Name</strong>, <strong className="text-white">Residential Address</strong>, <strong className="text-white">Date of Birth</strong>, and <strong className="text-white">Country</strong> exactly as shown on your government ID. Once saved, these fields are permanently locked and cannot be edited.
              </p>

              {profileErrorMessage && (
                <div
                  data-testid="profile-lock-error"
                  className="mt-4 p-3 rounded-xl bg-rose-950/80 border border-rose-500/50 text-xs text-rose-200 font-mono flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{profileErrorMessage}</span>
                </div>
              )}

              {profileSaveMessage && (
                <div
                  data-testid="profile-lock-success"
                  className="mt-4 p-3 rounded-xl bg-emerald-950/80 border border-emerald-500/50 text-xs text-emerald-200 font-mono flex items-start gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{profileSaveMessage}</span>
                </div>
              )}

              <form onSubmit={handleSaveAndLockPersonalDetails} className="space-y-4 mt-5">
                <div>
                  <label
                    htmlFor="kyc-fullname-input"
                    className="flex items-center justify-between text-xs font-mono text-[#9BA3AF] mb-1.5"
                  >
                    <span>Official Full Name *</span>
                    {isProfileLocked && <Lock className="w-3.5 h-3.5 text-emerald-400" />}
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-[#9BA3AF] absolute left-3.5 top-3" />
                    <input
                      id="kyc-fullname-input"
                      data-testid="kyc-fullname-input"
                      type="text"
                      required
                      disabled={isProfileLocked}
                      readOnly={isProfileLocked}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Jordan Vance"
                      className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${
                        isProfileLocked
                          ? 'bg-[#0B0D10] border-white/[0.08] text-[#9BA3AF] cursor-not-allowed'
                          : 'bg-[#0B0D10] border-white/15 text-white focus:border-[#22C55E]'
                      }`}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="kyc-address-input"
                    className="flex items-center justify-between text-xs font-mono text-[#9BA3AF] mb-1.5"
                  >
                    <span>Residential Address *</span>
                    {isProfileLocked && <Lock className="w-3.5 h-3.5 text-emerald-400" />}
                  </label>
                  <div className="relative">
                    <MapPin className="w-4 h-4 text-[#9BA3AF] absolute left-3.5 top-3" />
                    <input
                      id="kyc-address-input"
                      data-testid="kyc-address-input"
                      type="text"
                      required
                      disabled={isProfileLocked}
                      readOnly={isProfileLocked}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Street Address, City, Postal Code, Country"
                      className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${
                        isProfileLocked
                          ? 'bg-[#0B0D10] border-white/[0.08] text-[#9BA3AF] cursor-not-allowed'
                          : 'bg-[#0B0D10] border-white/15 text-white focus:border-[#22C55E]'
                      }`}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="kyc-dob-input"
                    className="flex items-center justify-between text-xs font-mono text-[#9BA3AF] mb-1.5"
                  >
                    <span>Date of Birth *</span>
                    {isProfileLocked && <Lock className="w-3.5 h-3.5 text-emerald-400" />}
                  </label>
                  <div className="relative">
                    <Calendar className="w-4 h-4 text-[#9BA3AF] absolute left-3.5 top-3" />
                    <input
                      id="kyc-dob-input"
                      data-testid="kyc-dob-input"
                      type="date"
                      required
                      disabled={isProfileLocked}
                      readOnly={isProfileLocked}
                      value={dateOfBirth}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                      className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${
                        isProfileLocked
                          ? 'bg-[#0B0D10] border-white/[0.08] text-[#9BA3AF] cursor-not-allowed'
                          : 'bg-[#0B0D10] border-white/15 text-white focus:border-[#22C55E]'
                      }`}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="kyc-country-select"
                    className="flex items-center justify-between text-xs font-mono text-[#9BA3AF] mb-1.5"
                  >
                    <span>Country of Residence (National Flag) *</span>
                    {isProfileLocked && <Lock className="w-3.5 h-3.5 text-emerald-400" />}
                  </label>
                  <select
                    id="kyc-country-select"
                    data-testid="kyc-country-select"
                    disabled={isProfileLocked}
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${
                      isProfileLocked
                        ? 'bg-[#0B0D10] border-white/[0.08] text-[#9BA3AF] cursor-not-allowed'
                        : 'bg-[#0B0D10] border-white/15 text-white focus:border-[#22C55E]'
                    }`}
                  >
                    {SUPPORTED_COUNTRIES.map((c) => (
                      <option key={c.code} value={c.name}>
                        {c.flag} {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                {!isProfileLocked ? (
                  <button
                    type="submit"
                    disabled={isSavingDetails}
                    data-testid="save-lock-profile-btn"
                    className="w-full py-3.5 min-h-[44px] rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-white font-bold text-xs font-mono uppercase tracking-wider cursor-pointer transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <Lock className="w-4 h-4" />
                    <span>
                      {isSavingDetails
                        ? 'Saving to Database & Locking...'
                        : 'Save & Permanently Lock Personal Details'}
                    </span>
                  </button>
                ) : (
                  <div
                    data-testid="immutable-profile-notice"
                    className="p-3.5 rounded-xl bg-[#0B0D10] border border-white/[0.08] text-[11px] font-mono text-[#9BA3AF] flex items-center gap-2.5"
                  >
                    <Lock className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>
                      Personal details are permanently locked in the database and immutable for AML/KYC security compliance.
                    </span>
                  </div>
                )}
              </form>
            </div>
          </div>

          {/* Step 2 Column (7 cols): Dual-Sided Document Upload & Backend Storage */}
          <div id="kyc-step2-container" className={`lg:col-span-7 p-5 sm:p-6 rounded-3xl bg-[#11141A] border border-white/[0.08] ${kycMobileStep === 1 && !isProfileLocked ? 'hidden lg:block' : 'block'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/[0.1] text-[#F5F7FA] text-xs font-mono font-bold uppercase">
                Step 2 of 2 • Dual-Sided Document Upload
              </span>
              <span
                data-testid="kyc-panel-status-pill"
                className={`px-3 py-1 rounded-full text-xs font-bold uppercase font-mono border ${
                  userProfile.kycStatus === 'verified' || userProfile.kycStatus === 'approved'
                    ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                    : userProfile.kycStatus === 'pending'
                    ? 'bg-sky-500/20 text-sky-300 border-sky-400/40'
                    : 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                }`}
              >
                {formatKycStatusBadgeText(userProfile.kycStatus)}
              </span>
            </div>

            <h3 className="text-lg font-display font-bold text-[#F5F7FA] flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#22C55E]" />
              Government ID Dual-Sided Upload & Storage
            </h3>
            <p className="text-xs text-[#9BA3AF] mt-1">
              Upload both <strong className="text-white">Front Side</strong> and <strong className="text-white">Back Side</strong> of your government-issued ID (or single-page bio page for Passports). Files are uploaded to the <code className="text-sky-300">kyc-documents</code> Supabase Storage bucket and linked to your KYC record.
            </p>

            {/* Guard if Step 1 is not locked yet */}
            {!isProfileLocked ? (
              <div
                data-testid="kyc-step2-locked-overlay"
                className="mt-6 p-8 rounded-2xl bg-[#0B0D10] border border-white/[0.08] text-center space-y-3"
              >
                <Lock className="w-8 h-8 text-sky-400 mx-auto" />
                <div className="text-sm font-black text-white font-mono">
                  Complete & Lock Step 1 Personal Details First
                </div>
                <p className="text-xs text-[#9BA3AF] max-w-md mx-auto">
                  Please enter and save your official Full Name, Residential Address, Date of Birth, and Country in Step 1 to unlock identification document upload.
                </p>
              </div>
            ) : (
              <div className="mt-5 space-y-5">
                {/* Pending Verification Status Card */}
                {userProfile.kycStatus === 'pending' && (
                  <div
                    data-testid="kyc-pending-timer-card"
                    className="p-5 rounded-2xl bg-[#0B0D10] border border-sky-400/40 space-y-3 font-mono"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <Clock className="w-5 h-5 text-sky-400 shrink-0" />
                        <div>
                          <div className="text-xs font-bold text-white uppercase">
                            Documents Submitted — Pending Verification
                          </div>
                          <div className="text-[11px] text-[#9BA3AF] mt-0.5">
                            Full Name: <strong className="text-white">{userProfile.fullName}</strong> • DOB:{' '}
                            <strong className="text-white">{userProfile.dateOfBirth}</strong> • Country:{' '}
                            <strong className="text-white">{userProfile.country}</strong>
                          </div>
                        </div>
                      </div>
                      <span
                        data-testid="kyc-countdown-timer"
                        className="text-xs font-bold text-sky-300 bg-sky-500/15 border border-sky-400/35 px-3.5 py-1.5 rounded-xl text-center shrink-0"
                      >
                        Pending Verification
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-white/[0.08] text-[11px]">
                      <div className="p-2.5 rounded-xl bg-[#11141A] border border-white/[0.08]">
                        <span className="text-[#9BA3AF] block text-[10px] uppercase">Front Side Document</span>
                        <span className="text-emerald-400 font-bold truncate block">
                          ✓ {userProfile.kycDocumentFileName || frontFileName || 'Front_ID_Uploaded'}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#11141A] border border-white/[0.08]">
                        <span className="text-[#9BA3AF] block text-[10px] uppercase">Back Side Document</span>
                        <span className="text-emerald-400 font-bold truncate block">
                          {userProfile.kycBackDocumentFileName || backFileName
                            ? `✓ ${userProfile.kycBackDocumentFileName || backFileName}`
                            : 'Single-Page Passport'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row items-center justify-between gap-2 pt-1 text-xs text-[#9BA3AF]">
                      <span>
                        Your KYC submission and document URLs are synced with the backend database under status{' '}
                        <strong className="text-sky-300">Pending Verification</strong>.
                      </span>
                    </div>
                  </div>
                )}

                {kycFeedbackError && (
                  <div
                    data-testid="kyc-error-banner"
                    className="p-3.5 rounded-xl bg-rose-950/90 border border-rose-500/50 text-xs text-rose-200 font-mono flex items-start gap-2.5"
                  >
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{kycFeedbackError}</span>
                  </div>
                )}

                {kycFeedbackSuccess && (
                  <div
                    data-testid="kyc-success-banner"
                    className="p-3.5 rounded-xl bg-emerald-950/90 border border-emerald-500/50 text-xs text-emerald-200 font-mono flex items-start gap-2.5"
                  >
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{kycFeedbackSuccess}</span>
                  </div>
                )}

                {userProfile.kycStatus === 'verified' ? (
                  <div
                    data-testid="kyc-verified-card"
                    className="p-6 rounded-2xl bg-emerald-950/30 border border-emerald-500/40 space-y-3 font-mono"
                  >
                    <div className="flex items-center gap-3">
                      <FileCheck className="w-7 h-7 text-emerald-400 shrink-0" />
                      <div>
                        <h4 className="text-base font-black text-white uppercase">
                          KYC Identity Verified & Approved
                        </h4>
                        <p className="text-xs text-emerald-300">
                          Your personal details and {userProfile.kycDocumentType || docType} have been verified. Instant
                          USDT (TRC-20) and Bank Wire withdrawals are unlocked.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 text-xs">
                      <div className="p-2.5 rounded-xl bg-[#0a0a0a] border border-white/10">
                        <span className="text-[10px] text-slate-400 block">VERIFIED NAME</span>
                        <span className="font-bold text-white">{userProfile.fullName}</span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#0a0a0a] border border-white/10">
                        <span className="text-[10px] text-slate-400 block">DOCUMENT TYPE</span>
                        <span className="font-bold text-emerald-400">
                          {userProfile.kycDocumentType || docType} ({userProfile.kycDocumentNumber || documentNumber})
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#0a0a0a] border border-white/10">
                        <span className="text-[10px] text-slate-400 block">WITHDRAWAL ACCESS</span>
                        <span className="font-bold text-emerald-400">UNLOCKED (3-MIN SLA)</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleKycSubmit} className="space-y-4">
                    {/* 3 KYC Document Type Tabs: ID Card,Passport, Driving License */}
                    <div className="grid grid-cols-3 gap-2 font-mono text-xs">
                      {(['ID Card', 'Passport', 'Driving License'] as const).map((type) => (
                        <button
                          key={type}
                          type="button"
                          data-testid={`kyc-doctype-${type.toLowerCase().replace(/\s+/g, '-')}`}
                          onClick={() => setDocType(type)}
                          className={`py-3 px-3 min-h-[44px] rounded-xl border font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                            docType === type
                              ? 'bg-[#22C55E] text-white border-[#22C55E]'
                              : 'bg-[#0B0D10] text-[#9BA3AF] border-white/[0.08] hover:text-white'
                          }`}
                        >
                          <CreditCard className="w-4 h-4 shrink-0" />
                          <span className="truncate">{type}</span>
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono text-xs">
                      <div>
                        <label className="block text-[11px] text-[#9BA3AF] mb-1">
                          {docType} Document Number *
                        </label>
                        <input
                          data-testid="kyc-doc-number-input"
                          type="text"
                          required
                          value={documentNumber}
                          onChange={(e) => setDocumentNumber(e.target.value)}
                          className="w-full px-3 py-2.5 rounded-xl bg-[#0B0D10] border border-white/15 text-white text-xs font-mono focus:outline-none focus:border-[#22C55E]"
                          placeholder="e.g. ID-89401293"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-[#9BA3AF] mb-1">
                          Name on {docType} (OCR Check) *
                        </label>
                        <input
                          data-testid="kyc-doc-name-input"
                          type="text"
                          required
                          value={extractedDocName}
                          onChange={(e) => setExtractedDocName(e.target.value)}
                          className="w-full px-3 py-2.5 rounded-xl bg-[#0B0D10] border border-white/15 text-white text-xs font-mono focus:outline-none focus:border-[#22C55E]"
                          placeholder="Must match Full Name"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-[#9BA3AF] mb-1">
                          DOB on {docType} (OCR Check) *
                        </label>
                        <input
                          data-testid="kyc-doc-dob-input"
                          type="date"
                          required
                          value={extractedDocDob}
                          onChange={(e) => setExtractedDocDob(e.target.value)}
                          className="w-full px-3 py-2.5 rounded-xl bg-[#0B0D10] border border-white/15 text-white text-xs font-mono focus:outline-none focus:border-[#22C55E]"
                        />
                      </div>
                    </div>

                    {/* Document & Selfie Upload Grid (3 Columns) */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      {/* Front Side Upload */}
                      <div>
                        <label className="block text-xs font-mono text-[#9BA3AF] mb-1.5 font-bold">
                          1. Front Side of {docType} *
                        </label>
                        <div className="border-2 border-dashed border-white/15 hover:border-[#22C55E] rounded-2xl p-4 text-center transition-colors bg-[#0B0D10]">
                          <UploadCloud className="w-6 h-6 text-[#22C55E] mx-auto mb-1.5" />
                          <input
                            type="file"
                            id="kyc-file-front"
                            data-testid="kyc-file-front-input"
                            accept="image/*,.pdf"
                            className="hidden"
                            onChange={(e) => {
                              if (e.target.files && e.target.files[0]) {
                                setSelectedFrontFile(e.target.files[0]);
                                setFrontFileName(e.target.files[0].name);
                                if (!extractedDocName) setExtractedDocName(userProfile.fullName);
                                if (!extractedDocDob) setExtractedDocDob(userProfile.dateOfBirth || '');
                              }
                            }}
                          />
                          <label
                            htmlFor="kyc-file-front"
                            className="cursor-pointer mt-1 px-3 py-2.5 rounded-xl bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.12] active:scale-[0.98] text-[#F5F7FA] font-bold text-xs font-mono uppercase tracking-wider transition-all min-h-[44px] flex items-center justify-center gap-1.5"
                          >
                            <Camera className="w-4 h-4 text-[#22C55E] shrink-0" />
                            <span data-testid="kyc-front-filename" className="truncate">
                              {frontFileName ? `✓ ${frontFileName}` : 'Front Side'}
                            </span>
                          </label>
                          <span className="text-[10px] text-[#9BA3AF] block mt-2 font-mono">
                            Photo ID page (Required)
                          </span>
                        </div>
                      </div>

                      {/* Back Side Upload */}
                      <div>
                        <label className="block text-xs font-mono text-[#9BA3AF] mb-1.5 font-bold">
                          2. Back Side of {docType} {docType === 'Passport' ? '(Optional)' : '*'}
                        </label>
                        <div className="border-2 border-dashed border-white/15 hover:border-[#22C55E] rounded-2xl p-4 text-center transition-colors bg-[#0B0D10]">
                          <UploadCloud className="w-6 h-6 text-[#22C55E] mx-auto mb-1.5" />
                          <input
                            type="file"
                            id="kyc-file-back"
                            data-testid="kyc-file-back-input"
                            accept="image/*,.pdf"
                            className="hidden"
                            onChange={(e) => {
                              if (e.target.files && e.target.files[0]) {
                                setSelectedBackFile(e.target.files[0]);
                                setBackFileName(e.target.files[0].name);
                              }
                            }}
                          />
                          <label
                            htmlFor="kyc-file-back"
                            className="cursor-pointer mt-1 px-3 py-2.5 rounded-xl bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.12] active:scale-[0.98] text-[#F5F7FA] font-bold text-xs font-mono uppercase tracking-wider transition-all min-h-[44px] flex items-center justify-center gap-1.5"
                          >
                            <Camera className="w-4 h-4 text-[#22C55E] shrink-0" />
                            <span data-testid="kyc-back-filename" className="truncate">
                              {backFileName
                                ? `✓ ${backFileName}`
                                : docType === 'Passport'
                                ? 'Optional'
                                : 'Back Side'}
                            </span>
                          </label>
                          <span className="text-[10px] text-[#9BA3AF] block mt-2 font-mono">
                            {docType === 'Passport'
                              ? 'Single-Page Passport'
                              : 'Reverse side (Required)'}
                          </span>
                        </div>
                      </div>

                      {/* Live Selfie Upload */}
                      <div>
                        <label className="block text-xs font-mono text-[#9BA3AF] mb-1.5 font-bold">
                          3. Live Selfie Photo *
                        </label>
                        <div className="border-2 border-dashed border-white/15 hover:border-[#22C55E] rounded-2xl p-4 text-center transition-colors bg-[#0B0D10]">
                          <Camera className="w-6 h-6 text-[#22C55E] mx-auto mb-1.5" />
                          <input
                            type="file"
                            id="kyc-file-selfie"
                            data-testid="kyc-file-selfie-input"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              if (e.target.files && e.target.files[0]) {
                                setSelectedSelfieFile(e.target.files[0]);
                                setSelfieFileName(e.target.files[0].name);
                              }
                            }}
                          />
                          <label
                            htmlFor="kyc-file-selfie"
                            className="cursor-pointer mt-1 px-3 py-2.5 rounded-xl bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.12] active:scale-[0.98] text-[#F5F7FA] font-bold text-xs font-mono uppercase tracking-wider transition-all min-h-[44px] flex items-center justify-center gap-1.5"
                          >
                            <Camera className="w-4 h-4 text-[#22C55E] shrink-0" />
                            <span data-testid="kyc-selfie-filename" className="truncate">
                              {selfieFileName ? `✓ ${selfieFileName}` : 'Upload Selfie'}
                            </span>
                          </label>
                          <span className="text-[10px] text-[#9BA3AF] block mt-2 font-mono">
                            Clear facial photo (Required)
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isUploadingKyc}
                      data-testid="submit-kyc-doc-btn"
                      className="w-full py-3.5 min-h-[44px] rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-white font-bold text-xs font-mono uppercase tracking-wider cursor-pointer transition-colors disabled:opacity-60"
                    >
                      {isUploadingKyc
                        ? 'Uploading Documents to Storage...'
                        : userProfile.kycStatus === 'pending'
                        ? `Re-Upload & Update ${docType} Documents`
                        : `Submit ${docType} Documents for Verification`}
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    )}

      {/* Tab 3: Profile Settings & Immutable Personal Details */}
      {activeTab === 'profile' && (
        <div className="p-6 sm:p-8 rounded-3xl bg-[#11141A] border border-white/[0.08] max-w-2xl">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-display font-bold text-[#F5F7FA]">
              Trader Profile & Personal Details
            </h3>
            {isProfileLocked && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 text-xs font-mono font-bold">
                <Lock className="w-3.5 h-3.5" /> Identity Fields Locked
              </span>
            )}
          </div>

          {profileErrorMessage && (
            <div className="mb-4 p-3 rounded-xl bg-rose-950/80 border border-rose-500/50 text-xs text-rose-200 font-mono">
              {profileErrorMessage}
            </div>
          )}

          {profileSaveMessage && (
            <div className="mb-4 p-3 rounded-xl bg-emerald-950/80 border border-emerald-500/50 text-xs text-emerald-200 font-mono">
              {profileSaveMessage}
            </div>
          )}

          <form onSubmit={handleSaveAndLockPersonalDetails} className="space-y-5">
            {/* Custom Photo Upload Box */}
            <div className="p-4 rounded-2xl bg-[#0B0D10] border border-white/[0.08] flex flex-col sm:flex-row items-center gap-4">
              <img
                src={userProfile.avatarUrl || BUILTIN_AVATARS[0]}
                alt={userProfile.fullName || 'Trader'}
                className="w-16 h-16 rounded-2xl object-cover ring-2 ring-white/20"
              />
              <div className="flex-1 text-center sm:text-left">
                <div className="text-xs font-bold text-white mb-1">Custom Profile Picture</div>
                <p className="text-[11px] text-[#9BA3AF] mb-2">
                  Upload your own custom profile photo or choose an institutional avatar below.
                </p>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.12] text-[#F5F7FA] text-xs font-mono font-bold cursor-pointer">
                  <Camera className="w-3.5 h-3.5 text-[#22C55E]" />
                  <span>Upload Custom Photo</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div>
              <label className="block text-xs font-mono text-[#9BA3AF] mb-2">
                Or Choose Built-In Institutional Avatar
              </label>
              <div className="flex gap-3">
                {BUILTIN_AVATARS.map((url, idx) => (
                  <img
                    key={idx}
                    src={url}
                    alt={`Avatar ${idx + 1}`}
                    onClick={() => onUpdateProfile({ ...userProfile, avatarUrl: url })}
                    className={`w-12 h-12 rounded-xl object-cover cursor-pointer transition-all ${
                      userProfile.avatarUrl === url
                        ? 'ring-2 ring-[#22C55E] scale-105'
                        : 'opacity-60 hover:opacity-100'
                    }`}
                  />
                ))}
              </div>
            </div>

            <div>
              <label className="flex items-center justify-between text-xs font-mono text-[#9BA3AF] mb-1">
                <span>Official Full Name {isProfileLocked && '(Locked)'}</span>
                {isProfileLocked && <Lock className="w-3.5 h-3.5 text-emerald-400" />}
              </label>
              <input
                data-testid="profile-fullname-input"
                type="text"
                required
                disabled={isProfileLocked}
                readOnly={isProfileLocked}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Enter your full legal name"
                className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${
                  isProfileLocked
                    ? 'bg-[#0B0D10] border-white/[0.08] text-[#9BA3AF] cursor-not-allowed'
                    : 'bg-[#0B0D10] border-white/15 text-white focus:border-[#22C55E]'
                }`}
              />
            </div>

            <div>
              <label className="flex items-center justify-between text-xs font-mono text-[#9BA3AF] mb-1">
                <span>Residential Address {isProfileLocked && '(Locked)'}</span>
                {isProfileLocked && <Lock className="w-3.5 h-3.5 text-emerald-400" />}
              </label>
              <input
                data-testid="profile-address-input"
                type="text"
                required
                disabled={isProfileLocked}
                readOnly={isProfileLocked}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street Address, City, Postal Code, Country"
                className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${
                  isProfileLocked
                    ? 'bg-[#0B0D10] border-white/[0.08] text-[#9BA3AF] cursor-not-allowed'
                    : 'bg-[#0B0D10] border-white/15 text-white focus:border-[#22C55E]'
                }`}
              />
            </div>

            <div>
              <label className="flex items-center justify-between text-xs font-mono text-[#9BA3AF] mb-1">
                <span>Date of Birth {isProfileLocked && '(Locked)'}</span>
                {isProfileLocked && <Lock className="w-3.5 h-3.5 text-emerald-400" />}
              </label>
              <input
                data-testid="profile-dob-input"
                type="date"
                required
                disabled={isProfileLocked}
                readOnly={isProfileLocked}
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${
                  isProfileLocked
                    ? 'bg-[#0B0D10] border-white/[0.08] text-[#9BA3AF] cursor-not-allowed'
                    : 'bg-[#0B0D10] border-white/15 text-white focus:border-[#22C55E]'
                }`}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="profile-country-select" className="flex items-center justify-between text-xs font-mono text-[#9BA3AF] mb-1">
                  <span>Country of Residence {isProfileLocked && '(Locked)'}</span>
                  {isProfileLocked && <Lock className="w-3.5 h-3.5 text-emerald-400" />}
                </label>
                <select
                  id="profile-country-select"
                  data-testid="profile-country-select"
                  disabled={isProfileLocked}
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${
                    isProfileLocked
                      ? 'bg-[#0B0D10] border-white/[0.08] text-[#9BA3AF] cursor-not-allowed'
                      : 'bg-[#0B0D10] border-white/15 text-white focus:border-[#22C55E]'
                  }`}
                >
                  {SUPPORTED_COUNTRIES.map((c) => (
                    <option key={c.code} value={c.name}>
                      {c.flag} {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-mono text-[#9BA3AF] mb-1">Telegram Handle</label>
                <input
                  type="text"
                  value={telegramHandle}
                  onChange={(e) => setTelegramHandle(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0D10] border border-white/15 text-white text-xs font-mono focus:outline-none focus:border-[#22C55E]"
                />
              </div>
            </div>

            <button
              type="submit"
              data-testid="profile-save-btn"
              className="px-6 py-3 min-h-[44px] rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-white font-bold text-xs font-mono uppercase cursor-pointer transition-colors"
            >
              {isProfileLocked
                ? 'Save Contact Preferences (Identity Locked)'
                : 'Save & Permanently Lock Personal Details'}
            </button>
          </form>

          {/* Customizable Demo Account Balance ($1 to $10,000) Card */}
          <div className="p-6 rounded-3xl bg-[#0B0D10] border border-white/[0.08] space-y-4 font-mono mt-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-sky-400" />
                  Customizable Practice Capital (Demo Account)
                </h3>
                <p className="text-xs text-[#9BA3AF] mt-1 font-sans">
                  Set any custom demo balance between <strong className="text-white">$1.00</strong> and <strong className="text-white">$10,000.00</strong>. Automatically synchronizes with your top Account Switcher and OTC Trading Terminal.
                </p>
              </div>
              <div className="text-left sm:text-right">
                <span className="text-[10px] text-[#9BA3AF] block uppercase">Current Demo Balance</span>
                <span className="text-xl font-black text-sky-300">
                  ${(userProfile.demoBalance ?? 10000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                soundEngine.playUiClick();
                const val = validateDemoBalance(dashboardDemoBalanceInput);
                if (!val.valid) {
                  setDashboardDemoNotice({ text: val.error || 'Invalid amount.', isError: true });
                  return;
                }
                setIsSavingDashboardDemo(true);
                setDashboardDemoNotice(null);
                try {
                  await persistCustomDemoBalance({
                    userId: userProfile.id,
                    userEmail: userProfile.email,
                    newBalance: val.normalized,
                  });
                  onUpdateProfile({
                    ...userProfile,
                    demoBalance: val.normalized,
                  });
                  const demoAcc = accounts.find((a) => a.id === 'BFT-DEMO' || a.tier === 'demo');
                  if (demoAcc && onUpdateAccount) {
                    onUpdateAccount({
                      ...demoAcc,
                      currentBalance: val.normalized,
                      initialBalance: val.normalized,
                      startingDayEquity: val.normalized,
                      equity: val.normalized,
                    });
                  }
                  soundEngine.playTradeWin();
                  setDashboardDemoNotice({ text: `Successfully updated Demo balance to $${val.normalized.toLocaleString('en-US', { minimumFractionDigits: 2 })}!` });
                } catch (err: any) {
                  setDashboardDemoNotice({ text: err?.message || 'Failed to update balance.', isError: true });
                } finally {
                  setIsSavingDashboardDemo(false);
                }
              }}
              className="space-y-3 pt-2 border-t border-white/[0.08]"
            >
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div className="relative flex-1">
                  <span className="absolute left-3.5 top-2.5 text-[#9BA3AF] text-sm">$</span>
                  <input
                    type="number"
                    min="1"
                    max="10000"
                    step="0.01"
                    value={dashboardDemoBalanceInput}
                    onChange={(e) => {
                      setDashboardDemoBalanceInput(e.target.value);
                      setDashboardDemoNotice(null);
                    }}
                    placeholder="10000.00"
                    className="w-full pl-8 pr-4 py-2.5 rounded-xl bg-[#11141A] border border-white/15 text-sm font-bold text-white focus:outline-none focus:border-[#22C55E]"
                  />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto">
                  {[500, 1000, 5000, 10000].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setDashboardDemoBalanceInput(String(amt))}
                      className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300 border border-white/10 cursor-pointer transition-colors"
                    >
                      ${amt.toLocaleString()}
                    </button>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={isSavingDashboardDemo}
                  className="px-6 py-2.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-white font-bold text-xs uppercase tracking-wide cursor-pointer transition-all disabled:opacity-50 shrink-0"
                >
                  {isSavingDashboardDemo ? 'Saving...' : 'Set Demo Balance'}
                </button>
              </div>

              {dashboardDemoNotice && (
                <div
                  className={`text-xs p-3 rounded-xl border ${
                    dashboardDemoNotice.isError
                      ? 'bg-rose-950/40 border-rose-500/40 text-rose-300'
                      : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                  }`}
                >
                  {dashboardDemoNotice.text}
                </div>
              )}
            </form>
          </div>
        </div>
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

      {/* Tab 6: Security & 2FA */}
      {activeTab === 'security' && (
        <div className="p-6 sm:p-8 rounded-3xl bg-[#11141A] border border-white/[0.08] max-w-2xl font-mono">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4 pb-4 border-b border-white/[0.08]">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-widest px-2.5 py-0.5 rounded bg-white/[0.06] text-[#9BA3AF] border border-white/[0.1]">
                ACCOUNT PROTECTION & CREDENTIALS
              </span>
              <h3 className="text-xl font-display font-bold text-[#F5F7FA] mt-1 flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#22C55E]" />
                Two-Factor Authentication (2FA)
              </h3>
            </div>
            <span
              className={`px-3 py-1 rounded-full text-xs font-bold uppercase border shrink-0 text-center ${
                twoFactor
                  ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                  : 'bg-rose-500/20 text-rose-400 border-rose-500/40'
              }`}
            >
              {twoFactor ? '2FA Active' : '2FA Disabled'}
            </span>
          </div>

          <p className="text-xs text-[#9BA3AF] mb-6 leading-relaxed">
            Protect your funded trading accounts, balance credits, and TRC-20 withdrawals using time-based one-time password (TOTP) authentication via Google Authenticator or Authy.
          </p>

          {/* Feedback Success Banner */}
          {twoFactorSuccess && (
            <div
              data-testid="twofactor-success-banner"
              className="mb-6 p-4 rounded-2xl bg-emerald-950/80 border border-emerald-500/50 text-xs text-emerald-200 flex items-start gap-3"
            >
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="flex-1">
                <strong className="block font-bold text-white mb-0.5">Success</strong>
                <span>{twoFactorSuccess}</span>
              </div>
              <button
                type="button"
                onClick={() => setTwoFactorSuccess(null)}
                className="text-slate-400 hover:text-white text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>
          )}

          {/* Feedback Error Banner */}
          {twoFactorError && (
            <div
              data-testid="twofactor-error-banner"
              className="mb-6 p-4 rounded-2xl bg-rose-950/80 border border-rose-500/50 text-xs text-rose-200 flex items-start gap-3"
            >
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="flex-1">
                <strong className="block font-bold text-white mb-0.5">Security Notice</strong>
                <span>{twoFactorError}</span>
              </div>
              <button
                type="button"
                onClick={() => setTwoFactorError(null)}
                className="text-slate-400 hover:text-white text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>
          )}

          {/* STATE 1: 2FA IS ALREADY ENABLED */}
          {twoFactor && twoFactorSetupState !== 'verifying' ? (
            <div className="space-y-5">
              <div
                data-testid="twofactor-enabled-card"
                className="p-5 sm:p-6 rounded-2xl bg-emerald-950/20 border border-emerald-500/40 space-y-4"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0">
                    <ShieldCheck className="w-7 h-7" />
                  </div>
                  <div>
                    <h4 className="text-base font-black text-white">
                      Google Authenticator 2FA is Active
                    </h4>
                    <p className="text-xs text-emerald-300 mt-0.5">
                      Your account is protected against unauthorized withdrawals and logins.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-3 border-t border-emerald-500/20 text-xs">
                  <div className="p-3 rounded-xl bg-[#0B0D10] border border-white/[0.08] flex items-center gap-2">
                    <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="text-slate-300">TRC-20 Withdrawals Unlocked</span>
                  </div>
                  <div className="p-3 rounded-xl bg-[#0B0D10] border border-white/[0.08] flex items-center gap-2">
                    <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="text-slate-300">TOTP Protected Sign-In</span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={handleStart2faSetup}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.12] text-slate-200 text-xs font-bold cursor-pointer transition-colors"
                  >
                    Reconfigure / Re-link Authenticator
                  </button>
                  <button
                    type="button"
                    disabled={isDisabling2fa}
                    onClick={handleDisable2fa}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-rose-950/50 hover:bg-rose-900/60 border border-rose-500/40 text-rose-300 text-xs font-bold cursor-pointer transition-colors"
                  >
                    {isDisabling2fa ? 'Disabling 2FA...' : 'Disable 2FA'}
                  </button>
                </div>
              </div>
            </div>
          ) : twoFactorSetupState === 'generating' ? (
            /* STATE 2: GENERATING CREDENTIALS SPINNER */
            <div className="p-10 rounded-2xl bg-[#0B0D10] border border-white/[0.08] text-center space-y-3">
              <Clock className="w-8 h-8 text-[#22C55E] mx-auto animate-spin" />
              <h4 className="text-sm font-bold text-white">Generating Unique TOTP Secret & QR Code...</h4>
              <p className="text-xs text-[#9BA3AF]">
                Contacting security module to generate your cryptographic key pair...
              </p>
            </div>
          ) : twoFactorSetupState === 'verifying' ? (
            /* STATE 3: STEP-BY-STEP QR CODE & 6-DIGIT VERIFICATION FLOW */
            <div data-testid="twofactor-setup-flow" className="space-y-6">
              {/* Stepper Header */}
              <div className="flex items-center gap-2 text-xs text-[#9BA3AF] font-bold">
                <span className="px-2 py-0.5 rounded bg-[#22C55E] text-white font-bold">
                  Step 1
                </span>
                <span className="text-white">Scan QR / Save Key</span>
                <span className="text-slate-600">→</span>
                <span className="px-2 py-0.5 rounded bg-white/10 text-slate-300">
                  Step 2
                </span>
                <span className="text-slate-300">Enter 6-Digit Code</span>
              </div>

              {/* Step 1 Box: QR Code & Manual Secret Key */}
              <div className="p-5 rounded-2xl bg-[#0B0D10] border border-white/[0.08] space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-[#22C55E]" />
                    1. Link with Google Authenticator or Authy
                  </h4>
                  <span className="text-[10px] text-[#9BA3AF]">Standard RFC 6238 TOTP</span>
                </div>

                <p className="text-xs text-[#9BA3AF]">
                  Open your authenticator app, tap <strong className="text-white">+ (Add Account)</strong>, and scan this QR code:
                </p>

                {/* QR Code Canvas */}
                <div className="flex flex-col sm:flex-row items-center gap-6 p-4 rounded-xl bg-[#11141A] border border-white/[0.08]">
                  <div
                    data-testid="totp-qrcode-container"
                    className="p-3 bg-white rounded-xl shadow-lg border border-white/20 shrink-0 flex items-center justify-center"
                  >
                    {otpUrl ? (
                      <QRCodeSVG value={otpUrl} size={168} level="M" />
                    ) : qrCodeDataUrl ? (
                      <img src={qrCodeDataUrl} alt="2FA QR Code" className="w-[168px] h-[168px]" />
                    ) : (
                      <div className="w-[168px] h-[168px] flex items-center justify-center text-slate-900 text-xs">
                        QR Code Loading...
                      </div>
                    )}
                  </div>

                  {/* Manual Entry Secret Key Section */}
                  <div className="flex-1 space-y-3 w-full text-center sm:text-left">
                    <div>
                      <span className="text-[10px] text-[#9BA3AF] uppercase tracking-wider block mb-1">
                        Can&apos;t scan? Enter Secret Key manually:
                      </span>
                      <div className="flex items-center gap-2">
                        <code
                          data-testid="totp-secret-key"
                          className="flex-1 px-3 py-2 rounded-lg bg-[#0B0D10] border border-white/15 text-sky-300 font-bold text-xs sm:text-sm tracking-wider select-all break-all"
                        >
                          {totpSecret || 'JBSWY3DPEHPK3PXP'}
                        </code>
                        <button
                          type="button"
                          data-testid="copy-totp-secret-btn"
                          onClick={handleCopySecretKey}
                          className="px-3 py-2 rounded-lg bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.12] text-[#F5F7FA] text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                        >
                          {copiedSecret ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              <span className="text-emerald-400">Copied!</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="text-[11px] text-[#9BA3AF] space-y-1">
                      <div>Account: <strong className="text-slate-300">{userProfile.email}</strong></div>
                      <div>Issuer: <strong className="text-slate-300">BFT-Trading</strong></div>
                      <div>Key Type: <strong className="text-slate-300">Time-based (30s interval)</strong></div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Step 2 Box: 6-Digit Code Verification */}
              <form onSubmit={handleVerify2faCode} className="p-5 rounded-2xl bg-[#0B0D10] border border-white/[0.1] space-y-4">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2 mb-1">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    2. Verify 6-Digit Code from Authenticator
                  </h4>
                  <p className="text-xs text-[#9BA3AF]">
                    Enter the current 6-digit confirmation code generated by your app:
                  </p>
                </div>

                <div className="max-w-xs mx-auto">
                  <input
                    id="twofactor-verification-code-input"
                    data-testid="twofactor-verification-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    required
                    maxLength={6}
                    value={verificationCode}
                    onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full px-4 py-3 rounded-xl bg-[#11141A] border border-white/20 text-white text-center tracking-[0.5em] font-mono text-xl font-black focus:outline-none focus:border-[#22C55E]"
                  />
                  <span className="text-[10px] text-[#9BA3AF] block text-center mt-1.5">
                    {verificationCode.length}/6 digits entered
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={verificationCode.length !== 6 || isVerifyingCode}
                    data-testid="verify-enable-2fa-btn"
                    className="w-full sm:flex-1 py-3.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 text-white font-bold text-xs uppercase tracking-wider cursor-pointer transition-colors flex items-center justify-center gap-2"
                  >
                    <ShieldCheck className="w-4 h-4 stroke-[2.5]" />
                    <span>
                      {isVerifyingCode ? 'Verifying Code...' : 'Verify & Enable 2FA Officially'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setTwoFactorSetupState('idle');
                      setTwoFactorError(null);
                      setVerificationCode('');
                    }}
                    className="w-full sm:w-auto px-5 py-3.5 rounded-xl bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.12] text-[#9BA3AF] hover:text-white text-xs font-bold cursor-pointer transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          ) : (
            /* STATE 4: IDLE - 2FA IS NOT ENABLED YET */
            <div className="space-y-4">
              <div
                data-testid="twofactor-disabled-card"
                className="p-5 sm:p-6 rounded-2xl bg-[#0B0D10] border border-white/[0.12] space-y-4"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-xl bg-sky-500/15 border border-sky-400/35 flex items-center justify-center text-sky-400 shrink-0">
                    <ShieldAlert className="w-7 h-7" />
                  </div>
                  <div>
                    <h4 className="text-base font-bold text-white">
                      Two-Factor Authentication is Not Configured
                    </h4>
                    <p className="text-xs text-sky-300 mt-0.5">
                      Withdrawals are blocked until Google Authenticator is enabled on your profile.
                    </p>
                  </div>
                </div>

                <p className="text-xs text-[#9BA3AF] leading-relaxed">
                  Setting up 2FA requires scanning a QR code with the Google Authenticator or Authy app on your phone. It adds an impenetrable secondary security layer to your trading accounts and payouts.
                </p>

                <button
                  type="button"
                  data-testid="start-2fa-setup-btn"
                  onClick={handleStart2faSetup}
                  className="w-full py-3.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-white font-bold text-xs uppercase tracking-wider cursor-pointer transition-colors flex items-center justify-center gap-2"
                >
                  <Smartphone className="w-4 h-4 stroke-[2.5]" />
                  <span>Enable 2FA & Link Google Authenticator</span>
                  <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                </button>
              </div>
            </div>
          )}

          {onLogout && (
            <div className="mt-8 pt-6 border-t border-white/[0.08]">
              <h4 className="text-sm font-bold text-white mb-1 flex items-center gap-2">
                <LogOut className="w-4 h-4 text-rose-400" /> Session & Profile Logout
              </h4>
              <p className="text-xs text-[#9BA3AF] mb-4 font-mono">
                Currently authenticated as <strong className="text-white">{userProfile.email}</strong>. Sign out to clear your active session.
              </p>
              <button
                type="button"
                data-testid="security-tab-logout-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  onLogout();
                }}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-mono text-xs font-bold transition-colors flex items-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out of Profile</span>
              </button>
            </div>
          )}
        </div>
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

      {/* P2P Balance Transfer Modal */}
      <P2PBalanceTransferModal
        isOpen={isP2PModalOpen}
        onClose={() => setIsP2PModalOpen(false)}
        userProfile={userProfile}
        accounts={accounts}
        onUpdateProfile={onUpdateProfile}
        onUpdateAccount={onUpdateAccount}
        onRefreshBalance={handleRefreshBalanceAfterP2P}
        onNotifyToast={(toast) => {
          setP2pDashboardToast(toast);
        }}
      />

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
