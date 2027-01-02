import React, { useState, useEffect, useRef, useCallback } from 'react';
import { supabase, ensureSupabaseProfileAndDemoAccount } from './utils/supabase';
import { Header } from './components/Header';
import { HeroBanner } from './components/HeroBanner';
import { FastestPayoutAwardBanner } from './components/FastestPayoutAwardBanner';
import { PricingTiers } from './components/PricingTiers';
import { RegulatedBrokerBanner } from './components/RegulatedBrokerBanner';
import { ThreeMinWithdrawalShowcase } from './components/ThreeMinWithdrawalShowcase';
import { YouthChoiceShowcase } from './components/YouthChoiceShowcase';
import { DirectAccountEntryBanner } from './components/DirectAccountEntryBanner';
import { TradingRules } from './components/TradingRules';
import { TradingTerminal } from './components/TradingTerminal';
import { PaymentModal } from './components/PaymentModal';
import { DirectDepositModal } from './components/DirectDepositModal';
import { WithdrawalModal } from './components/WithdrawalModal';
import { UserDashboard } from './components/UserDashboard';
import { AuthModal } from './components/AuthModal';
import { AdminDashboard } from './components/AdminDashboard';
import {
  PassedChallengeCertificateModal,
  buildPassedCertificateRecord,
  type PassedCertificateRecord,
} from './components/PassedChallengeCertificateModal';
import { GitHubSyncModal } from './components/GitHubSyncModal';
import { FundedRulesPopupModal } from './components/FundedRulesPopupModal';
import { evaluateFundedRulesTransition } from './utils/fundedRulesPopup';
import { FAQSection } from './components/FAQSection';
import { Footer } from './components/Footer';
const LandingAiChatWidget = React.lazy(() =>
  import('./components/LandingAiChatWidget').then((m) => ({ default: m.LandingAiChatWidget }))
);
import { ScopedErrorBoundary } from './components/ScopedErrorBoundary';
import { WORKSPACE_RESUME_EVENT } from './utils/workspaceRecovery';
import {
  TradingAccount,
  UserProfile,
  WithdrawalRequest,
  BinaryTrade,
  EvaluationPackage,
  UserAccount,
  ReferralRecord,
  AffiliatePayout,
  PromoCodeType,
} from './types/index.ts';
import {
  loadProfile,
  saveProfile,
  loadAccounts,
  saveAccounts,
  loadActiveAccountId,
  saveActiveAccountId,
  loadWithdrawals,
  saveWithdrawals,
  loadTrades,
  saveTrades,
  clearAuthSession,
  loadOrCreateUserProfileByEmail,
} from './utils/storage';
import { resolveUserNumericId } from './utils/p2pTransfer';
import {
  isRouteProtected,
  resolveTargetRoute,
} from './utils/authRouting';
import {
  checkKycTimerCompletion,
  clearKycVerifiedLocks,
  filterAccountsForUser,
  resolveDeterministicKycStatus,
} from './utils/kycVerification';
import {
  clearClientAuthStorage,
  clearDocumentSessionCookies,
  createLoggedOutProfile,
  hasStoredAuthToken,
} from './utils/authSessionCleanup';
import { loadCustomAvatarBackup, resolveCustomAvatarUrl } from './utils/profileAvatar';
import { BUILTIN_AVATARS } from './utils/storage';
import {
  parseAccountIdFromSearch,
  buildTerminalUrlWithAccountId,
  fetchAccountByIdFromDatabase,
  isExplicitNonDemoAccountId,
  findMatchingAccount,
} from './utils/accountLoader';
import {
  ACCOUNT_STATE_SYNC_EVENT,
  hasTwoFactorEnabled,
  mergeServerProfileOverLocal,
  requestAccountStateSync,
} from './utils/accountSync';
import { getActiveUserTimezone, setActiveUserTimezone } from './utils/timezonePreference';
import {
  fetchAuthoritativeRealtimeSnapshot,
  startAuthenticatedRealtimeStream,
} from './utils/realtimeSyncClient';
import {
  loadAffiliateUsers,
  saveAffiliateUsers,
  loadAffiliateReferrals,
  saveAffiliateReferrals,
  loadAffiliatePayouts,
  saveAffiliatePayouts,
  checkUrlForReferralCode,
  hasDirectReferralUrlParam,
  storeReferralCode,
  getStoredReferralCode,
  process3TierCommissions,
  processWithdrawalCommission,
} from './utils/affiliateEngine';
import { registerDynamicAssets } from './utils/storage';
import { getSynchronizedNowMs, setServerTimeOffset } from './utils/priceFeedEngine';
import { supabaseMarketSync } from './utils/supabaseMarketSync';
import { liveMarketFeed } from './utils/liveMarketFeed';
import {
  fetchUserTrades,
  fetchActiveOpenTradesFromSupabase,
  createSupabaseTrade,
  updateSupabaseTrade,
  subscribeUserTrades,
  mapFromSupabaseRow,
  reconcileLoadedTradesOnMount,
  mergeTradesAuthoritatively,
  filterTradesForActiveAccount,
  ensureTradeUuid,
} from './utils/supabaseTradeSync';
import {
  subscribeUserRealtimeChannels,
  applyRealtimeProfileUpdate,
  fetchSupabaseProfileRow,
  getAuthoritativeAccountBalance,
  resolveActiveTradingAccount,
  resolveAccountBalanceColumn,
  recordDirectBalanceCommit,
  recordAtomicTradeSettlement,
  commitProfileBalanceToSupabase,
  commitProfileBalanceToSupabaseWithResult,
  hasActiveTradesForColumn,
  rehydrateActiveTradesInLedger,
  ProfileSyncSource,
  mergeRealtimeWithdrawal,
  mapSupabaseWithdrawalToRequest,
  mergeRealtimeCommission,
  mapSupabaseCommissionToReferralRecord,
  mergeRealtimePurchase,
  NormalizedPurchaseRecord,
  insertSupabaseTradingAccount,
  updateSupabaseTradingAccountState,
  fetchSupabaseTradingAccountsForUser,
} from './utils/supabaseRealtimeSync';
import {
  insertPurchasedFundedWallet,
  insertPurchasedFundedWalletWithResult,
  syncFundedWalletBreachState,
  readLocalFundedWallets,
  purgeBreachedOrRemovedFundedWallets,
} from './utils/fundedWalletAnalytics';
import {
  filterEligibleActiveAccounts,
  isAccountRecordBreachedOrInactive,
  isSingleAccountEligible,
  isWalletRecordBreachedOrInactive,
  resolveFallbackActiveAccount,
} from './utils/accountBreachFilter';
import {
  purchaseFundedAccountInSupabase,
  applyFundedAccountRealtimeEvent,
} from './utils/fundedAccountsSync';
import {
  PACKAGES,
  advanceChallengeAccountPhase,
  createDefaultPersonalLiveAccount,
  isPersonalLiveAccount,
  isDemoAccount,
  isAccountSoftBreached,
  isAccountHardBreached,
  sanitizeAccountForAntiBreach,
  executeSelfCapitalChallengePurchase,
  resolveAvailableSelfCapitalBalance,
  type SelfCapitalChallengePurchaseResult,
} from './utils/propRules';
import {
  apiGetMe,
  apiGetAccounts,
  apiEmailSessionSync,
  apiLogout,
  apiSubmitKyc,
  apiPassChallenge,
  apiDepositPersonalAccount,
  apiPurchaseChallengeFromSelfCapital,
  apiUpdateAccountState,
  apiGetWithdrawals,
  apiGetUserPurchases,
  apiPlaceTrade,
  apiCaptureReferralCode,
  apiSettleTrade,
  apiGetUserTrades,
  apiGetDepositHistory,
} from './utils/apiClient';
import {
  mergeAuthoritativeNeonAccounts,
  mergeAuthoritativeNeonTrades,
  applyAuthoritativeAccountPatch,
  dispatchBalanceSyncEvent,
} from './utils/balanceSync';
import { normalizeTradeStatus } from './utils/tradeSettlementMath';
import { resolveOrBuildUserProfile, isTwoFactorEnabledOnProfile } from './utils/authOtpLogic';
import { broadcastSyncEvent, subscribeToSyncEvents } from './utils/crossTabSync';
import { OnboardingTourModal } from './components/OnboardingTourModal';
import {
  shouldShowOnboardingTour,
  clearLocalOnboardingCompleted,
  isUserOnboardingCompleted,
} from './utils/onboardingTour';
import { Gift, X, UserPlus, ShieldAlert, LogIn } from 'lucide-react';

export default function App() {
  const searchParams =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams();
  const isAutostart = searchParams.get('autostart') === '1';
  const forceTourParam = searchParams.get('tour') === '1';
  const requestedInitialTab = searchParams.get('tab');

  const [currentTab, setCurrentTab] = useState<string>(() => {
    const initialLoggedIn = Boolean(loadProfile()?.isLoggedIn);
    if (requestedInitialTab) {
      if (requestedInitialTab === 'home' && initialLoggedIn) {
        return 'terminal';
      }
      if (['profile', 'kyc', 'security'].includes(requestedInitialTab)) {
        return 'dashboard';
      }
      return requestedInitialTab;
    }
    if (isAutostart) return 'terminal';
    const rawPath =
      typeof window !== 'undefined' ? window.location.pathname.replace(/^\//, '') : '';
    if (initialLoggedIn) {
      if (['profile', 'kyc', 'security'].includes(rawPath)) {
        return 'dashboard';
      }
      if (['dashboard', 'affiliate', 'withdrawals', 'rules', 'faq', 'pricing', 'terminal'].includes(rawPath)) {
        return rawPath;
      }
    }
    return initialLoggedIn ? 'terminal' : 'home';
  });
  const [dashboardSubTab, setDashboardSubTab] = useState<
    'accounts' | 'profile' | 'kyc'
  >(() => {
    if (requestedInitialTab === 'profile' || requestedInitialTab === 'kyc') {
      return requestedInitialTab;
    }
    if (requestedInitialTab === 'security') {
      return 'profile';
    }
    const rawPath =
      typeof window !== 'undefined' ? window.location.pathname.replace(/^\//, '') : '';
    if (rawPath === 'profile' || rawPath === 'kyc') {
      return rawPath;
    }
    if (rawPath === 'security') {
      return 'profile';
    }
    return 'accounts';
  });
  const [accounts, setAccounts] = useState<TradingAccount[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string>('');
  const [userProfile, setUserProfile] = useState<UserProfile>(() => {
    const p = loadProfile();
    const resolvedNum = resolveUserNumericId(p);
    const restoredAvatar =
      resolveCustomAvatarUrl(p.avatarUrl, BUILTIN_AVATARS) ||
      resolveCustomAvatarUrl(loadCustomAvatarBackup(p), BUILTIN_AVATARS);
    const hydratedProfile: UserProfile = {
      ...p,
      avatarUrl: restoredAvatar || p.avatarUrl,
      numericId: p.numericId || resolvedNum,
      numeric_id: p.numeric_id || resolvedNum,
    };
    if (isAutostart && !p.isLoggedIn) {
      const autoProfile: UserProfile = {
        ...hydratedProfile,
        id: p.id || 'usr_bft_001',
        email: p.email || 'trader@binaryfunded.com',
        fullName: p.fullName || 'Pro Funded Trader',
        selfBalance: p.selfBalance ?? 350.0,
        isLoggedIn: true,
      };
      saveProfile(autoProfile);
      return autoProfile;
    }
    return hydratedProfile;
  });

  useEffect(() => {
    if (userProfile?.timezone) {
      setActiveUserTimezone(userProfile.timezone);
    }
  }, [userProfile?.timezone]);

  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [purchases, setPurchases] = useState<any[]>([]);
  const [trades, setTrades] = useState<BinaryTrade[]>(() => {
    const loaded = loadTrades();
    // Reconcile loaded trades on mount: keep still-running active trades alive so countdowns resume
    // seamlessly on page refresh, and settle any trades whose expiry elapsed during refresh into history.
    const { reconciledTrades = [], newlySettledTrades = [] } = reconcileLoadedTradesOnMount(loaded);
    if (Array.isArray(newlySettledTrades) && newlySettledTrades.length > 0) {
      saveTrades(reconciledTrades);
      try {
        localStorage.setItem('bft_trades', JSON.stringify(reconciledTrades));
      } catch {}
    }
    rehydrateActiveTradesInLedger(reconciledTrades);
    return reconciledTrades;
  });
  const [protectedRouteNotice, setProtectedRouteNotice] = useState<string | null>(null);
  const [directBannerDismissed, setDirectBannerDismissed] = useState<boolean>(false);
  const [isProfileHydrating, setIsProfileHydrating] = useState<boolean>(() => {
    const stored = loadProfile();
    return Boolean(stored?.isLoggedIn || hasStoredAuthToken());
  });
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<'live' | 'polling' | 'offline'>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'polling'
  );

  const authSessionEpochRef = useRef<number>(0);
  const isLoggingOutRef = useRef<boolean>(false);

  const userProfileRef = React.useRef<UserProfile>(userProfile);
  userProfileRef.current = userProfile;
  const accountsRef = React.useRef<TradingAccount[]>(accounts);
  accountsRef.current = accounts;
  const activeAccountIdRef = React.useRef<string>(activeAccountId);
  activeAccountIdRef.current = activeAccountId;
  const tradesRef = React.useRef<BinaryTrade[]>(trades);
  tradesRef.current = trades;

  const resetClientSessionState = useCallback((navigateHome: boolean = true) => {
    clearClientAuthStorage();
    clearDocumentSessionCookies();
    clearKycVerifiedLocks();
    const loggedOut = createLoggedOutProfile();
    userProfileRef.current = loggedOut;
    setUserProfile(loggedOut);
    setAccounts([]);
    setActiveAccountId('');
    setWithdrawals([]);
    setPurchases([]);
    setTrades([]);
    setProtectedRouteNotice(null);
    setIsProfileHydrating(false);
    if (navigateHome) {
      setCurrentTab('home');
      if (typeof window !== 'undefined' && window.location.pathname !== '/') {
        window.history.replaceState(null, '', '/');
      }
    }
  }, []);

  const applyProfileRowToState = React.useCallback(
    (profileRow: Record<string, any> | null | undefined, source: ProfileSyncSource = 'realtime') => {
      if (!profileRow || typeof profileRow !== 'object') return;
      if (isLoggingOutRef.current || !userProfileRef.current.isLoggedIn) return;
      setUserProfile((prevProfile) => {
        if (!prevProfile.isLoggedIn) return prevProfile;
        const { updatedProfile, changed } = applyRealtimeProfileUpdate(
          prevProfile,
          [],
          profileRow,
          {
            source,
            userId: prevProfile.id,
            userEmail: prevProfile.email,
          }
        );
        if (!changed) return prevProfile;
        userProfileRef.current = updatedProfile;
        saveProfile(updatedProfile);
        broadcastSyncEvent('PROFILE_UPDATED', updatedProfile);
        return updatedProfile;
      });
      setAccounts((prevAccounts) => {
        const { updatedAccounts, changed } = applyRealtimeProfileUpdate(
          userProfileRef.current,
          prevAccounts,
          profileRow,
          {
            source,
            userId: userProfileRef.current.id,
            userEmail: userProfileRef.current.email,
          }
        );
        if (!changed) return prevAccounts;
        saveAccounts(updatedAccounts);
        return updatedAccounts;
      });
    },
    []
  );

  // Active BFT Promo Code ('NONE' = Exact Standard Package Pricing; optional promo codes can be toggled)
  const [activePromoCode, setActivePromoCode] = useState<PromoCodeType>('NONE');
  const [dailyWithdrawalsAddOn, setDailyWithdrawalsAddOn] = useState<boolean>(false);

  // 3-Tier Multi-Level Affiliate State
  const [affiliateUsers, setAffiliateUsers] = useState<UserAccount[]>([]);
  const [affiliateReferrals, setAffiliateReferrals] = useState<ReferralRecord[]>([]);
  const [affiliatePayouts, setAffiliatePayouts] = useState<AffiliatePayout[]>([]);
  const [activeReferralNotification, setActiveReferralNotification] = useState<string | null>(null);
  const [urlRequestedAccountId, setUrlRequestedAccountId] = useState<string | null>(() =>
    typeof window !== 'undefined' ? parseAccountIdFromSearch(window.location.search) : null
  );
  const [isResolvingUrlAccount, setIsResolvingUrlAccount] = useState<boolean>(false);

  // Modals state
  const [selectedPackageToBuy, setSelectedPackageToBuy] = useState<EvaluationPackage | null>(null);
  const [selfCapitalPurchaseResult, setSelfCapitalPurchaseResult] =
    useState<SelfCapitalChallengePurchaseResult | null>(null);
  const [purchasePersistenceError, setPurchasePersistenceError] = useState<string | null>(null);
  const [purchaseErrorToast, setPurchaseErrorToast] = useState<string | null>(null);
  const purchaseInFlightRef = useRef<boolean>(false);
  const [isDepositModalOpen, setIsDepositModalOpen] = useState(false);
  const [isWithdrawalModalOpen, setIsWithdrawalModalOpen] = useState(false);
  const [passedCertificateRecord, setPassedCertificateRecord] =
    useState<PassedCertificateRecord | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');
  const [isAdminDashboardOpen, setIsAdminDashboardOpen] = useState(false);
  const [isGitHubSyncOpen, setIsGitHubSyncOpen] = useState(false);
  const [terminalRetryKey, setTerminalRetryKey] = useState(0);
  const [terminalPanelHasError, setTerminalPanelHasError] = useState(false);
  const handleRetryTerminal = React.useCallback(() => {
    setTerminalPanelHasError(false);
    setTerminalRetryKey((prev) => prev + 1);
    try {
      liveMarketFeed.reconnectAndCatchUp({ force: true, reason: 'resume' });
    } catch {
      // ignore stream reconnect errors during recovery
    }
    requestAccountStateSync('terminal_retry');
  }, []);
  const [isOnboardingTourOpen, setIsOnboardingTourOpen] = useState<boolean>(() =>
    shouldShowOnboardingTour({
      profile: userProfile,
      isAutostart,
      forceTourParam,
    })
  );

  const [isManualTutorialOpen, setIsManualTutorialOpen] = useState(false);

  useEffect(() => {
    const handleOpenTour = () => {
      setIsManualTutorialOpen(true);
      setIsOnboardingTourOpen(true);
    };
    window.addEventListener('bft-open-onboarding-tour', handleOpenTour);
    return () => {
      window.removeEventListener('bft-open-onboarding-tour', handleOpenTour);
    };
  }, []);

  // Cross-device parity: if Neon returns onboardingCompleted=true (e.g. skipped on PC),
  // automatically close any non-manual tutorial popup on Phone (and vice versa).
  useEffect(() => {
    if (
      isOnboardingTourOpen &&
      !isManualTutorialOpen &&
      (userProfile?.onboardingCompleted === true || userProfile?.onboarding_completed === true)
    ) {
      setIsOnboardingTourOpen(false);
    }
  }, [
    isOnboardingTourOpen,
    isManualTutorialOpen,
    userProfile?.onboardingCompleted,
    userProfile?.onboarding_completed,
  ]);

  // One-time cleanup of stale Live Chat / Signals browser storage keys
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const legacyKeyPattern = /^bft_.*(?:live_?chat|signals?)/i;
    const explicitLegacyKeys = [
      'bft_trader_live_chat_v1',
      'bft_trader_live_chat_sync_v1',
      'bft_signals_v1',
      'bft_signals',
      'bft_live_chat',
    ];
    const cleanStore = (store: Storage) => {
      try {
        for (const key of explicitLegacyKeys) {
          store.removeItem(key);
        }
        const toRemove: string[] = [];
        for (let i = 0; i < store.length; i += 1) {
          const key = store.key(i);
          if (key && legacyKeyPattern.test(key)) {
            toRemove.push(key);
          }
        }
        for (const key of toRemove) {
          store.removeItem(key);
        }
      } catch {
        // Ignore storage access errors in restricted browsing contexts
      }
    };
    cleanStore(window.localStorage);
    cleanStore(window.sessionStorage);
  }, []);

  // Initial load & Direct Referral URL Detection -> Auto-Open Registration Modal
  useEffect(() => {
    const localWallets = readLocalFundedWallets();
    const loadedAccounts = loadAccounts();
    const activeId = loadActiveAccountId();
    const initialUrlAccountId = parseAccountIdFromSearch(window.location.search);
    let effectiveActiveId = initialUrlAccountId || activeId;

    const matchedLoaded = effectiveActiveId
      ? findMatchingAccount(loadedAccounts, effectiveActiveId)
      : undefined;
    const walletForCandidate = localWallets.find(
      (w) =>
        effectiveActiveId &&
        (w.account_id === effectiveActiveId || w.id === effectiveActiveId)
    );
    const candidateWalletBreached = Boolean(
      walletForCandidate && isWalletRecordBreachedOrInactive(walletForCandidate)
    );
    const shouldFallbackOnMount =
      candidateWalletBreached ||
      (matchedLoaded && !isSingleAccountEligible(matchedLoaded, localWallets));

    if (shouldFallbackOnMount) {
      const fallback = resolveFallbackActiveAccount(loadedAccounts, null, localWallets);
      effectiveActiveId = fallback?.id || '';
      saveActiveAccountId(effectiveActiveId);
      if (
        initialUrlAccountId &&
        typeof window !== 'undefined' &&
        window.location.pathname.includes('/terminal')
      ) {
        const cleanUrl = buildTerminalUrlWithAccountId(
          effectiveActiveId || null,
          window.location.search
        );
        if (window.location.pathname + window.location.search !== cleanUrl) {
          window.history.replaceState(null, '', cleanUrl);
        }
      }
    }

    setAccounts(loadedAccounts);
    setActiveAccountId(effectiveActiveId);
    if (initialUrlAccountId && !shouldFallbackOnMount) {
      setUrlRequestedAccountId(initialUrlAccountId);
      saveActiveAccountId(initialUrlAccountId);
    }
    setWithdrawals(loadWithdrawals());

    setAffiliateUsers(loadAffiliateUsers());
    setAffiliateReferrals(loadAffiliateReferrals());
    setAffiliatePayouts(loadAffiliatePayouts());

    // Check URL for admin access challenge
    const initialStored = loadProfile();
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('admin') === '1' || window.location.pathname === '/admin') {
      setIsAdminDashboardOpen(true);
    }
    if (urlParams.get('tab')) {
      const requestedTab = urlParams.get('tab')!;
      setCurrentTab(
        requestedTab === 'home' && (initialStored?.isLoggedIn || userProfileRef.current?.isLoggedIn)
          ? 'terminal'
          : requestedTab
      );
    } else if (urlParams.get('autostart') === '1' || initialUrlAccountId) {
      if (window.location.pathname === '/terminal' || urlParams.get('autostart') === '1') {
        setCurrentTab('terminal');
      }
    }

    // Check live database session on backend (strictly requires a valid server session token/cookie)
    const mountSessionEpoch = authSessionEpochRef.current;
    apiGetMe()
      .then((res) => {
        if (mountSessionEpoch !== authSessionEpochRef.current || isLoggingOutRef.current) {
          return;
        }
        if (res && res.ok && res.authenticated !== false && res.user) {
          setUserProfile((prev) => {
            const isSameUser =
              prev.email &&
              res.user.email &&
              prev.email.toLowerCase() === res.user.email.toLowerCase();

            const effectiveKycStatus = resolveDeterministicKycStatus({
              serverProfileStatus: res.user.kycStatus,
              fallbackLocalStatus: isSameUser ? prev.kycStatus : 'unverified',
              userId: res.user.id || prev.id,
              email: res.user.email || prev.email,
            });

            const effectiveProfileLocked = Boolean(
              res.user.detailsConfirmed ||
                res.user.profileLocked ||
                effectiveKycStatus === 'verified' ||
                effectiveKycStatus === 'pending'
            );

          const resolvedAvatarUrl =
            res.user.avatarUrl !== undefined && res.user.avatarUrl !== null
              ? String(res.user.avatarUrl)
              : isSameUser
              ? prev.avatarUrl || ''
              : '';

          const resolvedNumericId =
            res.user.numericId !== undefined && res.user.numericId !== null
              ? String(res.user.numericId)
              : isSameUser
              ? prev.numericId
              : undefined;

          const synced: UserProfile = {
            ...prev,
            id: res.user.id || prev.id,
            numericId: resolvedNumericId,
            numeric_id: resolvedNumericId,
            email: res.user.email || prev.email,
            fullName: res.user.fullName || (isSameUser ? prev.fullName : ''),
            phone:
              res.user.phone !== undefined && res.user.phone !== null
                ? String(res.user.phone)
                : isSameUser
                ? prev.phone || ''
                : '',
            avatarUrl: resolvedAvatarUrl,
            referralCode: res.user.referralCode || (isSameUser ? prev.referralCode : ''),
            referredBy: res.user.referredBy ?? (isSameUser ? prev.referredBy : undefined),
            kycStatus: effectiveKycStatus,
            kycDocumentType: res.user.kycDocType || (isSameUser ? prev.kycDocumentType : 'ID Card'),
            kycDocumentNumber: res.user.kycDocumentNumber || (isSameUser ? prev.kycDocumentNumber : undefined),
            kycFrontDocumentUrl: res.user.kycFrontDocumentUrl || (isSameUser ? prev.kycFrontDocumentUrl : undefined),
            kycBackDocumentUrl: res.user.kycBackDocumentUrl || (isSameUser ? prev.kycBackDocumentUrl : undefined),
            kycSelfieUrl: res.user.kycSelfieUrl || (isSameUser ? prev.kycSelfieUrl : undefined),
            kycDocumentFileName: res.user.kycDocumentFileName || (isSameUser ? prev.kycDocumentFileName : undefined),
            kycBackDocumentFileName: res.user.kycBackDocumentFileName || (isSameUser ? prev.kycBackDocumentFileName : undefined),
            kycSelfieFileName: res.user.kycSelfieFileName || (isSameUser ? prev.kycSelfieFileName : undefined),
            kycSubmittedAt: res.user.kycSubmittedAt || (isSameUser ? prev.kycSubmittedAt : undefined),
            kycVerifiedAt:
              res.user.kycVerifiedAt !== undefined
                ? res.user.kycVerifiedAt || undefined
                : isSameUser
                ? prev.kycVerifiedAt
                : undefined,
            kycAutoVerified:
              res.user.kycAutoVerified !== undefined || res.user.kyc_auto_verified !== undefined
                ? Boolean(res.user.kycAutoVerified ?? res.user.kyc_auto_verified)
                : isSameUser
                ? Boolean(prev.kycAutoVerified ?? prev.kyc_auto_verified)
                : false,
            kyc_auto_verified:
              res.user.kycAutoVerified !== undefined || res.user.kyc_auto_verified !== undefined
                ? Boolean(res.user.kycAutoVerified ?? res.user.kyc_auto_verified)
                : isSameUser
                ? Boolean(prev.kycAutoVerified ?? prev.kyc_auto_verified)
                : false,
            kycReviewedAt:
              res.user.kycReviewedAt !== undefined
                ? res.user.kycReviewedAt || undefined
                : isSameUser
                ? prev.kycReviewedAt
                : undefined,
            kycReviewedBy:
              res.user.kycReviewedBy !== undefined
                ? res.user.kycReviewedBy || undefined
                : isSameUser
                ? prev.kycReviewedBy
                : undefined,
            kycRejectionReason:
              res.user.kycRejectionReason !== undefined
                ? res.user.kycRejectionReason || undefined
                : isSameUser
                ? prev.kycRejectionReason
                : undefined,
            kycStorageProvider:
              res.user.kycStorageProvider || (isSameUser ? prev.kycStorageProvider : undefined),
            profileLocked: effectiveProfileLocked,
            address:
              res.user.address !== undefined && res.user.address !== null
                ? String(res.user.address)
                : isSameUser
                ? prev.address || ''
                : '',
            dateOfBirth:
              res.user.dateOfBirth !== undefined && res.user.dateOfBirth !== null
                ? String(res.user.dateOfBirth)
                : isSameUser
                ? prev.dateOfBirth || ''
                : '',
            country: res.user.country || (isSameUser ? prev.country : 'United States'),
            telegramHandle:
              res.user.telegramHandle !== undefined && res.user.telegramHandle !== null
                ? String(res.user.telegramHandle)
                : isSameUser
                ? prev.telegramHandle || ''
                : '',
            twoFactorEnabled:
              res.user.two_fa_enabled !== undefined ||
              res.user.twoFactorEnabled !== undefined ||
              res.user.is2faEnabled !== undefined
                ? hasTwoFactorEnabled(res.user)
                : isSameUser
                ? hasTwoFactorEnabled(prev)
                : false,
            is2faEnabled:
              res.user.two_fa_enabled !== undefined ||
              res.user.twoFactorEnabled !== undefined ||
              res.user.is2faEnabled !== undefined
                ? hasTwoFactorEnabled(res.user)
                : isSameUser
                ? hasTwoFactorEnabled(prev)
                : false,
            two_fa_enabled:
              res.user.two_fa_enabled !== undefined ||
              res.user.twoFactorEnabled !== undefined ||
              res.user.is2faEnabled !== undefined
                ? hasTwoFactorEnabled(res.user)
                : isSameUser
                ? hasTwoFactorEnabled(prev)
                : false,
            twoFaVerifiedAt:
              res.user.two_fa_verified_at !== undefined || res.user.twoFaVerifiedAt !== undefined
                ? res.user.two_fa_verified_at ?? res.user.twoFaVerifiedAt ?? null
                : isSameUser
                ? (prev as any).two_fa_verified_at ?? (prev as any).twoFaVerifiedAt ?? null
                : null,
            two_fa_verified_at:
              res.user.two_fa_verified_at !== undefined || res.user.twoFaVerifiedAt !== undefined
                ? res.user.two_fa_verified_at ?? res.user.twoFaVerifiedAt ?? null
                : isSameUser
                ? (prev as any).two_fa_verified_at ?? (prev as any).twoFaVerifiedAt ?? null
                : null,
            ...(res.user.updatedAt ? { updatedAt: res.user.updatedAt } : {}),
            selfBalance:
              typeof res.user.selfBalance === 'number' ? res.user.selfBalance : prev.selfBalance,
            demoBalance:
              typeof res.user.demoBalance === 'number' ? res.user.demoBalance : prev.demoBalance,
            fundedBalance:
              typeof res.user.fundedBalance === 'number' ? res.user.fundedBalance : prev.fundedBalance,
            bonusBalance:
              typeof res.user.bonusBalance === 'number' ? res.user.bonusBalance : prev.bonusBalance,
            bonus_balance:
              typeof res.user.bonus_balance === 'number' ? res.user.bonus_balance : prev.bonus_balance,
            totalTurnoverRequired:
              typeof res.user.totalTurnoverRequired === 'number'
                ? res.user.totalTurnoverRequired
                : prev.totalTurnoverRequired,
            total_turnover_required:
              typeof res.user.total_turnover_required === 'number'
                ? res.user.total_turnover_required
                : prev.total_turnover_required,
            currentTurnover:
              typeof res.user.currentTurnover === 'number'
                ? res.user.currentTurnover
                : prev.currentTurnover,
            current_turnover:
              typeof res.user.current_turnover === 'number'
                ? res.user.current_turnover
                : prev.current_turnover,
            hasUsedBft100:
              res.user.hasUsedBft100 !== undefined ? Boolean(res.user.hasUsedBft100) : prev.hasUsedBft100,
            has_used_bft100:
              res.user.has_used_bft100 !== undefined ? Boolean(res.user.has_used_bft100) : prev.has_used_bft100,
            onboardingCompleted:
              res.user.onboardingCompleted !== undefined
                ? Boolean(res.user.onboardingCompleted)
                : prev.onboardingCompleted,
            onboarding_completed:
              res.user.onboardingCompleted !== undefined
                ? Boolean(res.user.onboardingCompleted)
                : prev.onboarding_completed,
            isLoggedIn: true,
          };
          userProfileRef.current = synced;
          saveProfile(synced);
          return synced;
        });

        setIsAuthModalOpen(false);
        setProtectedRouteNotice(null);
        if (typeof window !== 'undefined' && window.location.pathname === '/profile') {
          setDashboardSubTab('profile');
          setCurrentTab('dashboard');
        }

        if (Array.isArray(res.accounts)) {
          setAccounts((prev) => {
            const localWallets = readLocalFundedWallets();
            const mappedAccounts: TradingAccount[] = res.accounts.map((a: TradingAccount): TradingAccount => {
              const incomingRaw: TradingAccount = {
                ...a,
                ownerId: res.user.id,
                ownerEmail: res.user.email,
              };
              const serverIsBreached = isAccountRecordBreachedOrInactive(incomingRaw);
              const incoming: TradingAccount = serverIsBreached
                ? incomingRaw
                : sanitizeAccountForAntiBreach(incomingRaw);
              const localAcc = prev.find(
                (p) =>
                  p.id === incoming.id ||
                  (p.supabaseAccountId && p.supabaseAccountId === incoming.id) ||
                  p.loginId === incoming.loginId
              );
              if (!localAcc) return incoming;

              const localHasMoreTrades = (localAcc.tradesCount || 0) > (incoming.tradesCount || 0);
              const localHasPostTradeBalance =
                localHasMoreTrades &&
                Math.abs(localAcc.currentBalance - localAcc.initialBalance) > 0.01 &&
                Math.abs(incoming.currentBalance - incoming.initialBalance) < 0.01;
              const localHasTerminalStatus =
                isAccountSoftBreached(localAcc) ||
                isAccountHardBreached(localAcc) ||
                localAcc.status === 'passed' ||
                localAcc.status === 'passed_phase_1';

              if (serverIsBreached) {
                return {
                  ...incoming,
                  supabaseAccountId: localAcc.supabaseAccountId || incoming.supabaseAccountId,
                  tradesCount: Math.max(localAcc.tradesCount || 0, incoming.tradesCount || 0),
                  winRate: localAcc.winRate || incoming.winRate,
                };
              }

              return sanitizeAccountForAntiBreach({
                ...incoming,
                supabaseAccountId: localAcc.supabaseAccountId || incoming.supabaseAccountId,
                currentBalance: localHasPostTradeBalance ? localAcc.currentBalance : incoming.currentBalance,
                equity: localHasPostTradeBalance ? localAcc.equity : incoming.equity,
                startingDayEquity:
                  isAccountSoftBreached(localAcc) || localHasPostTradeBalance
                    ? localAcc.startingDayEquity
                    : incoming.startingDayEquity,
                status: localHasTerminalStatus ? localAcc.status : incoming.status,
                breachType: localAcc.breachType || incoming.breachType,
                softBreachResetTime: localAcc.softBreachResetTime || incoming.softBreachResetTime,
                tradesCount: Math.max(localAcc.tradesCount || 0, incoming.tradesCount || 0),
                winRate: localAcc.winRate || incoming.winRate,
              });
            });

            const eligibleAccounts = filterEligibleActiveAccounts(mappedAccounts, localWallets);
            purgeBreachedOrRemovedFundedWallets(
              new Set(eligibleAccounts.map((acc: TradingAccount) => String(acc.id || '')))
            );
            saveAccounts(mappedAccounts);
            return mappedAccounts;
          });

          const localWalletsPost = readLocalFundedWallets();
          const eligiblePost = filterEligibleActiveAccounts(res.accounts, localWalletsPost);
          const explicitUrlAcc = parseAccountIdFromSearch(window.location.search);
          const urlMatchedEligible = explicitUrlAcc
            ? findMatchingAccount(eligiblePost, explicitUrlAcc)
            : undefined;
          const storedActiveId = loadActiveAccountId();
          const storedStillValid = Boolean(
            storedActiveId && findMatchingAccount(eligiblePost, storedActiveId)
          );
          const preferredAcc = resolveFallbackActiveAccount(
            res.accounts,
            null,
            localWalletsPost
          );

          if (explicitUrlAcc && urlMatchedEligible) {
            activeAccountIdRef.current = urlMatchedEligible.id;
            setActiveAccountId(urlMatchedEligible.id);
            saveActiveAccountId(urlMatchedEligible.id);
          } else if (explicitUrlAcc && !urlMatchedEligible) {
            const nextActiveId = preferredAcc?.id || 'BFT-DEMO-001';
            activeAccountIdRef.current = nextActiveId;
            setActiveAccountId(nextActiveId);
            saveActiveAccountId(nextActiveId);
            setUrlRequestedAccountId(nextActiveId);
            if (typeof window !== 'undefined' && window.location.pathname.includes('/terminal')) {
              const nextUrl = buildTerminalUrlWithAccountId(nextActiveId, window.location.search);
              if (window.location.pathname + window.location.search !== nextUrl) {
                window.history.replaceState(null, '', nextUrl);
              }
            }
          } else if (!storedActiveId || !storedStillValid) {
            const nextActiveId = preferredAcc?.id || 'BFT-DEMO-001';
            activeAccountIdRef.current = nextActiveId;
            setActiveAccountId(nextActiveId);
            saveActiveAccountId(nextActiveId);
          }
        }

        fetchSupabaseProfileRow({
          userId: res.user.id,
          userEmail: res.user.email,
        })
          .then((pRow) => {
            if (mountSessionEpoch !== authSessionEpochRef.current || isLoggingOutRef.current) return;
            if (pRow) {
              applyProfileRowToState(pRow, 'poll');
            }
          })
          .catch(() => {});

        apiGetWithdrawals()
          .then((wRes) => {
            if (mountSessionEpoch !== authSessionEpochRef.current || isLoggingOutRef.current) return;
            if (wRes && wRes.ok && Array.isArray(wRes.withdrawals)) {
              const mappedW: WithdrawalRequest[] = wRes.withdrawals.map((row: any) => ({
                id: row.id,
                accountId: row.account_id,
                amount: Number(row.gross_amount ?? row.amount ?? 0),
                withdrawalFee: Number(row.fee_amount ?? row.fee ?? 0),
                netReceivedAmount: Number(row.net_payout ?? row.net_amount ?? row.amount ?? 0),
                profitSplitApplied: Math.round((row.profit_share_rate || 0.9) * 100),
                paymentMethod: row.payment_method || 'crypto_trc20',
                trc20Address: row.wallet_address,
                referenceNumber: row.reference_number,
                requestedAt: row.requested_at || row.created_at,
                completedAt: row.processed_at || row.completed_at,
                status: row.status === 'completed' ? 'paid' : row.status,
                txHash: row.tx_hash,
                isDoublePayoutEligible: false,
                timeElapsedSeconds: 92,
              }));
              saveWithdrawals(mappedW);
              setWithdrawals(mappedW);
            }
          })
          .catch(() => {});

        Promise.all([
          apiGetUserPurchases({ userId: res.user.id, email: res.user.email }).catch(() => null),
          apiGetDepositHistory({ userId: res.user.id, email: res.user.email, sync: false }).catch(() => null),
        ])
          .then(([pRes, dRes]) => {
            if (mountSessionEpoch !== authSessionEpochRef.current || isLoggingOutRef.current) return;
            const hasServerPurchases = Boolean(pRes && pRes.ok && Array.isArray(pRes.purchases));
            const hasServerDeposits = Boolean(dRes && dRes.ok && Array.isArray(dRes.deposits));
            if (!hasServerPurchases && !hasServerDeposits) return;

            let next: NormalizedPurchaseRecord[] = [];
            if (hasServerPurchases) {
              for (const row of pRes!.purchases) {
                next = mergeRealtimePurchase(next, row, 'INSERT');
              }
            }
            if (hasServerDeposits) {
              for (const dep of dRes!.deposits) {
                next = mergeRealtimePurchase(
                  next,
                  {
                    id: dep.id || dep.order_id || dep.provider_payment_id,
                    user_id: dep.user_id || res.user.id,
                    amount: Number(dep.amount ?? dep.price_amount ?? dep.priceAmount ?? dep.pay_amount ?? 0),
                    package_amount: Number(dep.amount ?? dep.price_amount ?? dep.priceAmount ?? dep.pay_amount ?? 0),
                    account_type: dep.account_type || dep.accountType || 'self_capital',
                    package_name:
                      dep.package_name ||
                      dep.account_label ||
                      `Live Deposit (${String(dep.pay_currency || dep.payCurrency || 'USDT').toUpperCase()})`,
                    status: dep.status || 'pending',
                    network: dep.network || dep.pay_currency || dep.payCurrency || 'TRC-20',
                    payment_method: dep.provider || 'nowpayments',
                    tx_hash: dep.tx_hash || (dep.provider_payment_id || dep.providerPaymentId ? `NOWPAYMENTS:${dep.provider_payment_id || dep.providerPaymentId}` : null),
                    created_at: dep.created_at_iso || dep.created_at || dep.createdAt,
                  },
                  'INSERT'
                );
              }
            }
            setPurchases(next);
          })
          .catch(() => {});
      } else if (res && res.authenticated === false && !isAutostart) {
        // Server explicitly confirms no active session: clear any stale local profile/tokens so refresh stays logged out
        resetClientSessionState(Boolean(initialStored?.isLoggedIn));
      }
    })
      .catch(() => {
        // offline or network error fallback
      })
      .finally(() => {
        if (mountSessionEpoch === authSessionEpochRef.current) {
          setIsProfileHydrating(false);
        }
      });

    // Check if user visited with ?ref=USERCODE and persist in localStorage + client cookie + HttpOnly server cookie
    const directUrlRef = hasDirectReferralUrlParam();
    const refCode = checkUrlForReferralCode(userProfile?.id);
    if (directUrlRef) {
      storeReferralCode(directUrlRef);
      void apiCaptureReferralCode(directUrlRef);
      setActiveReferralNotification(directUrlRef);
      setAuthModalMode('register');
      setIsAuthModalOpen(true);
    } else if (refCode) {
      void apiCaptureReferralCode(refCode);
      setActiveReferralNotification(refCode);
    }

    // Initial fetch of trades from Supabase user_trades
    const mergeIncomingTrades = (fetched: BinaryTrade[]) => {
      if (!Array.isArray(fetched) || fetched.length === 0) return;
      setTrades((prev) => {
        const merged = mergeTradesAuthoritatively(prev, fetched);
        saveTrades(merged);
        try {
          localStorage.setItem('bft_trades', JSON.stringify(merged));
        } catch {}
        rehydrateActiveTradesInLedger(merged);
        return merged;
      });
    };

    fetchUserTrades(userProfile.id).then((fetchedTrades) => {
      if (fetchedTrades.length > 0) {
        mergeIncomingTrades(fetchedTrades);
      }
    });

    fetchActiveOpenTradesFromSupabase(userProfile.id).then((openTrades) => {
      if (openTrades.length > 0) {
        mergeIncomingTrades(openTrades);
      }
    });

    // Global OTC Asset Discovery & Sync
    supabaseMarketSync.fetchAllOtcAssets().then((assets) => {
      if (assets.length > 0) {
        registerDynamicAssets(assets);
        supabaseMarketSync.initGlobalMarketSync();
      }
    });
  }, [userProfile.id, userProfile.isLoggedIn]);

  const handleSyncIncomingTrades = React.useCallback((incoming: BinaryTrade[]) => {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    setTrades((prev) => {
      const merged = mergeTradesAuthoritatively(prev, incoming);
      saveTrades(merged);
      try {
        localStorage.setItem('bft_trades', JSON.stringify(merged));
      } catch {}
      rehydrateActiveTradesInLedger(merged);
      return merged;
    });
  }, []);

  // Real-time Trade Subscription & Periodic Sync
  useEffect(() => {
    if (!userProfile.id && !userProfile.isLoggedIn) return;

    const subscription = subscribeUserTrades(userProfile.id, (payload) => {
      const { eventType, new: newRecord, old: oldRecord, trades: syncedTrades } = payload;

      if (eventType === 'SYNC' && Array.isArray(syncedTrades)) {
        handleSyncIncomingTrades(syncedTrades);
      } else if (eventType === 'INSERT' && newRecord) {
        const trade = mapFromSupabaseRow(newRecord);
        handleSyncIncomingTrades([trade]);
      } else if (eventType === 'UPDATE' && newRecord) {
        const trade = mapFromSupabaseRow(newRecord);
        handleSyncIncomingTrades([trade]);
      } else if (eventType === 'DELETE' && oldRecord) {
        const deletedUuid = ensureTradeUuid(String(oldRecord.id || ''));
        setTrades((prev) => {
          const next = prev.filter(
            (t) => t.id !== oldRecord.id && ensureTradeUuid(t.id) !== deletedUuid
          );
          saveTrades(next);
          return next;
        });
      }
    });

    return () => {
      subscription?.unsubscribe();
    };
  }, [userProfile.id, userProfile.isLoggedIn, handleSyncIncomingTrades]);

  // Real-time Supabase subscriptions: profiles (self_balance, demo_balance, funded_balance), withdrawals, and referral_commissions
  useEffect(() => {
    if (!userProfile.isLoggedIn && !userProfile.id && !userProfile.email) return;

    const unsubscribeRealtime = subscribeUserRealtimeChannels({
      userId: userProfile.id,
      userEmail: userProfile.email,
      accountIds: accounts.map((a) => a.id),
      onProfileRow: (profileRow, source) => {
        applyProfileRowToState(profileRow, source || 'realtime');
      },
      onWithdrawalsInitial: (rows) => {
        setWithdrawals((prev) => {
          let next = [...prev];
          for (const row of rows) {
            next = mergeRealtimeWithdrawal(next, row, 'INSERT');
          }
          saveWithdrawals(next);
          return next;
        });
      },
      onWithdrawalEvent: (eventType, newRow, oldRow) => {
        setWithdrawals((prev) => {
          const next = mergeRealtimeWithdrawal(prev, newRow, eventType, oldRow);
          saveWithdrawals(next);
          broadcastSyncEvent('WITHDRAWALS_UPDATED', next);
          return next;
        });
      },
      onCommissionsInitial: (rows) => {
        setAffiliateReferrals((prev) => {
          let next = [...prev];
          for (const row of rows) {
            next = mergeRealtimeCommission(next, row, 'INSERT');
          }
          saveAffiliateReferrals(next);
          return next;
        });
      },
      onCommissionEvent: (eventType, newRow, oldRow) => {
        setAffiliateReferrals((prev) => {
          const next = mergeRealtimeCommission(prev, newRow, eventType, oldRow);
          saveAffiliateReferrals(next);
          return next;
        });
      },
      onPurchasesInitial: (rows) => {
        setPurchases((prev) => {
          let next = [...prev];
          for (const row of rows) {
            next = mergeRealtimePurchase(next, row, 'INSERT');
          }
          return next;
        });
      },
      onPurchaseEvent: (eventType, newRow, oldRow) => {
        setPurchases((prev) => mergeRealtimePurchase(prev, newRow, eventType, oldRow));
      },
      onAccountsInitial: (supaAccounts) => {
        setAccounts((prev) => {
          let updated = [...prev];
          for (const sa of supaAccounts) {
            const idx = updated.findIndex(
              (a) =>
                a.id === sa.id ||
                (a.fundedAccountId && a.fundedAccountId === sa.id) ||
                (sa.fundedAccountId && a.id === sa.fundedAccountId) ||
                (a.supabaseAccountId && a.supabaseAccountId === sa.id) ||
                (sa.supabaseAccountId && a.id === sa.supabaseAccountId) ||
                (sa.supabaseAccountId &&
                  a.supabaseAccountId &&
                  a.supabaseAccountId === sa.supabaseAccountId) ||
                (sa.loginId && a.loginId && a.loginId === sa.loginId)
            );
            if (idx >= 0) {
              const localAcc = updated[idx];
              const isFromFundedAccounts = sa.sourceTable === 'funded_accounts';
              const localHasPostTradeMutation =
                !isFromFundedAccounts &&
                (localAcc.tradesCount || 0) > (sa.tradesCount || 0) &&
                Math.abs(localAcc.currentBalance - localAcc.initialBalance) > 0.01 &&
                Math.abs(sa.currentBalance - sa.initialBalance) < 0.01;

              const mergedBalance = localHasPostTradeMutation
                ? localAcc.currentBalance
                : sa.currentBalance;
              const mergedEquity = localHasPostTradeMutation
                ? localAcc.equity
                : sa.equity;

              const mergedEntry: TradingAccount = {
                ...localAcc,
                ...sa,
                id: isFromFundedAccounts ? sa.id : localAcc.id || sa.id,
                supabaseAccountId: sa.supabaseAccountId || sa.id || localAcc.supabaseAccountId,
                fundedAccountId: sa.fundedAccountId || localAcc.fundedAccountId,
                loginId: localAcc.loginId || sa.loginId,
                currentBalance: mergedBalance,
                equity: mergedEquity,
                startingDayEquity:
                  isAccountSoftBreached(localAcc) || localHasPostTradeMutation
                    ? localAcc.startingDayEquity
                    : sa.startingDayEquity,
                status: isFromFundedAccounts
                  ? sa.status
                  : isAccountSoftBreached(localAcc) ||
                    isAccountHardBreached(localAcc) ||
                    localAcc.status === 'passed' ||
                    localAcc.status === 'passed_phase_1'
                  ? localAcc.status
                  : sa.status,
                breachType: isFromFundedAccounts
                  ? sa.breachType
                  : localAcc.breachType || sa.breachType,
                softBreachResetTime: localAcc.softBreachResetTime,
                tradesCount: Math.max(localAcc.tradesCount || 0, sa.tradesCount || 0),
                winRate: localAcc.winRate || sa.winRate,
              };
              updated[idx] = isFromFundedAccounts
                ? mergedEntry
                : sanitizeAccountForAntiBreach(mergedEntry);
            } else {
              updated.push(
                sa.sourceTable === 'funded_accounts' ? sa : sanitizeAccountForAntiBreach(sa)
              );
            }
          }
          saveAccounts(updated);
          return updated;
        });
      },
      onAccountEvent: (eventType, account) => {
        if (!account) return;
        setAccounts((prev) => {
          const next = applyFundedAccountRealtimeEvent(prev, eventType, account);
          saveAccounts(next);
          return next;
        });
      },
    });

    return () => {
      unsubscribeRealtime();
    };
  }, [userProfile.id, userProfile.email, userProfile.isLoggedIn]);

  // Multi-Tab & Multi-View State Synchronization (BroadcastChannel & Storage Event bus)
  useEffect(() => {
    const unsubscribeSync = subscribeToSyncEvents((msg) => {
      if (msg.type === 'ACCOUNT_UPDATED') {
        const payload = msg.payload;
        if (Array.isArray(payload)) {
          setAccounts(payload);
        } else if (payload && payload.id) {
          setAccounts((prev) =>
            prev.some((a) => a.id === payload.id)
              ? prev.map((a) => (a.id === payload.id ? payload : a))
              : [...prev, payload]
          );
        }
      } else if (msg.type === 'ACCOUNT_SELECTED') {
        if (typeof msg.payload === 'string') {
          setActiveAccountId(msg.payload);
        }
      } else if (msg.type === 'TRADE_ADDED') {
        if (msg.payload && msg.payload.id) {
          setTrades((prev) => (prev.some((t) => t.id === msg.payload.id) ? prev : [msg.payload, ...prev]));
        }
      } else if (msg.type === 'TRADE_UPDATED') {
        if (Array.isArray(msg.payload)) {
          setTrades(msg.payload);
        } else if (msg.payload && msg.payload.id) {
          setTrades((prev) => prev.map((t) => (t.id === msg.payload.id ? msg.payload : t)));
        }
      } else if (msg.type === 'WITHDRAWALS_UPDATED') {
        if (Array.isArray(msg.payload)) {
          setWithdrawals(msg.payload);
        }
      } else if (msg.type === 'PROFILE_UPDATED') {
        if (msg.payload) {
          if (msg.payload.isLoggedIn === false) {
            authSessionEpochRef.current += 1;
            resetClientSessionState(true);
            return;
          }
          setUserProfile(msg.payload);
          applyProfileRowToState({
            id: msg.payload.id,
            email: msg.payload.email,
            full_name: msg.payload.fullName,
            kyc_status: msg.payload.kycStatus,
            self_balance: msg.payload.selfBalance,
            demo_balance: msg.payload.demoBalance,
            funded_balance: msg.payload.fundedBalance,
            referral_code: msg.payload.referralCode,
            referred_by: msg.payload.referredBy,
            profile_locked: msg.payload.profileLocked,
          });
        }
      }
    });

    const handleRealtimeProfileCustomEvent = (e: Event) => {
      const custom = e as CustomEvent;
      if (custom.detail && typeof custom.detail === 'object') {
        applyProfileRowToState(custom.detail);
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('bft-realtime-profile-update', handleRealtimeProfileCustomEvent);
    }

    return () => {
      unsubscribeSync();
      if (typeof window !== 'undefined') {
        window.removeEventListener('bft-realtime-profile-update', handleRealtimeProfileCustomEvent);
      }
    };
  }, [applyProfileRowToState]);

  // Neon PostgreSQL session hydration is handled authoritatively via /api/auth/me on mount and auth events.

  // Track in-flight local balance mutations so background polling never overwrites an active trade open/settle
  const inFlightAccountMutationsRef = useRef<Map<string, number>>(new Map());
  // Serialize trade open -> trade settle calls per trade ID so Neon always records open before settle
  const tradeOpenPromisesRef = useRef<Map<string, Promise<any>>>(new Map());
  // Deduplicate concurrent settlement calls per trade ID so retries/focus events never double-fire
  const tradeSettlePromisesRef = useRef<Map<string, Promise<any>>>(new Map());

  const markAccountMutationInFlight = useCallback((accountId?: string | null, ttlMs: number = 8000) => {
    if (!accountId) return;
    inFlightAccountMutationsRef.current.set(String(accountId), Date.now() + ttlMs);
  }, []);

  const clearAccountMutationInFlight = useCallback((accountId?: string | null) => {
    if (!accountId) return;
    inFlightAccountMutationsRef.current.delete(String(accountId));
  }, []);

  const getProtectedAccountIds = useCallback((): Set<string> => {
    const now = Date.now();
    const active = new Set<string>();
    for (const [accId, expiresAt] of inFlightAccountMutationsRef.current.entries()) {
      if (expiresAt > now) {
        active.add(accId);
      } else {
        inFlightAccountMutationsRef.current.delete(accId);
      }
    }
    return active;
  }, []);

  const applyAuthoritativeNeonBalanceResponse = useCallback(
    (payload: {
      accounts?: TradingAccount[] | null;
      account?: Partial<TradingAccount> | null;
      accountId?: string | null;
      accountBalance?: number | null;
      updatedBalance?: number | null;
      user?: Record<string, any> | null;
    }) => {
      if (!payload) return;
      const resolvedBalance =
        typeof payload.accountBalance === 'number' && Number.isFinite(payload.accountBalance)
          ? payload.accountBalance
          : typeof payload.updatedBalance === 'number' && Number.isFinite(payload.updatedBalance)
          ? payload.updatedBalance
          : typeof payload.account?.currentBalance === 'number' &&
            Number.isFinite(payload.account.currentBalance)
          ? payload.account.currentBalance
          : null;

      let latestDemoBal: number | null = null;
      let latestSelfBal: number | null = null;
      let latestFundedBal: number | null = null;

      if (Array.isArray(payload.accounts) && payload.accounts.length > 0) {
        setAccounts((prev) => {
          const merged = mergeAuthoritativeNeonAccounts(prev, payload.accounts!, {
            ownerId: userProfileRef.current.id,
            ownerEmail: userProfileRef.current.email,
            forceAuthoritative: true,
            normalize: sanitizeAccountForAntiBreach,
          });
          if (merged !== prev) {
            saveAccounts(merged);
          }
          return merged;
        });

        const demoAcc = payload.accounts.find((a) => isDemoAccount(a));
        const personalAcc = payload.accounts.find((a) => isPersonalLiveAccount(a));
        const fundedAcc = payload.accounts.find(
          (a) => !isDemoAccount(a) && !isPersonalLiveAccount(a) && a.phase === 'funded'
        );
        if (demoAcc) latestDemoBal = Number(demoAcc.currentBalance);
        if (personalAcc) latestSelfBal = Number(personalAcc.currentBalance);
        if (fundedAcc) latestFundedBal = Number(fundedAcc.currentBalance);
      } else if (payload.account || resolvedBalance !== null) {
        setAccounts((prev) => {
          const next = applyAuthoritativeAccountPatch(prev, {
            accountId: payload.accountId || payload.account?.id || null,
            account: payload.account || null,
            accountBalance: resolvedBalance,
          });
          if (next !== prev) {
            saveAccounts(next);
          }
          return next;
        });
      }

      if (Array.isArray(payload.accounts) && payload.accounts.length > 0) {
        const localWallets = readLocalFundedWallets();
        const eligibleFromMutation = filterEligibleActiveAccounts(payload.accounts, localWallets);
        purgeBreachedOrRemovedFundedWallets(
          new Set(eligibleFromMutation.map((acc: TradingAccount) => String(acc.id || '')))
        );
        const curActiveId = activeAccountIdRef.current;
        const curActiveAcc = findMatchingAccount(payload.accounts, curActiveId);
        if (curActiveAcc && !isSingleAccountEligible(curActiveAcc, localWallets)) {
          const fallback = resolveFallbackActiveAccount(payload.accounts, null, localWallets);
          if (fallback && fallback.id !== curActiveId) {
            activeAccountIdRef.current = fallback.id;
            setActiveAccountId(fallback.id);
            saveActiveAccountId(fallback.id);
            setUrlRequestedAccountId(fallback.id);
            if (typeof window !== 'undefined' && window.location.pathname.includes('/terminal')) {
              const nextUrl = buildTerminalUrlWithAccountId(fallback.id, window.location.search);
              if (window.location.pathname + window.location.search !== nextUrl) {
                window.history.replaceState(null, '', nextUrl);
              }
            }
          }
        }
      }

      const u = payload.user;
      if (u || latestDemoBal !== null || latestSelfBal !== null || latestFundedBal !== null) {
        setUserProfile((prev) => {
          const nextDemo =
            latestDemoBal !== null
              ? latestDemoBal
              : typeof u?.demoBalance === 'number'
              ? u.demoBalance
              : prev.demoBalance;
          const nextSelf =
            latestSelfBal !== null
              ? latestSelfBal
              : typeof u?.selfBalance === 'number'
              ? u.selfBalance
              : prev.selfBalance;
          const nextFunded =
            latestFundedBal !== null
              ? latestFundedBal
              : typeof u?.fundedBalance === 'number'
              ? u.fundedBalance
              : prev.fundedBalance;
          const nextAffiliate =
            typeof u?.affiliateBalance === 'number' ? u.affiliateBalance : (prev as any).affiliateBalance;
          const nextTotalRef =
            typeof u?.totalReferralEarnings === 'number'
              ? u.totalReferralEarnings
              : (prev as any).totalReferralEarnings;

          const unchanged =
            nextDemo === prev.demoBalance &&
            nextSelf === prev.selfBalance &&
            nextFunded === prev.fundedBalance &&
            nextAffiliate === (prev as any).affiliateBalance &&
            nextTotalRef === (prev as any).totalReferralEarnings;

          if (unchanged && !u) return prev;

          const next: UserProfile = {
            ...prev,
            ...(u
              ? {
                  id: u.id || prev.id,
                  email: u.email || prev.email,
                  fullName: u.fullName || prev.fullName,
                  phone: u.phone !== undefined && u.phone !== null ? String(u.phone) : prev.phone,
                  country: u.country || prev.country,
                  address: u.address !== undefined && u.address !== null ? String(u.address) : prev.address,
                  dateOfBirth:
                    u.dateOfBirth !== undefined && u.dateOfBirth !== null
                      ? String(u.dateOfBirth)
                      : prev.dateOfBirth,
                  avatarUrl:
                    u.avatarUrl !== undefined && u.avatarUrl !== null ? String(u.avatarUrl) : prev.avatarUrl,
                  profileLocked: Boolean(u.detailsConfirmed || u.profileLocked || prev.profileLocked),
                  kycStatus: (u.kycStatus as UserProfile['kycStatus']) || prev.kycStatus,
                }
              : {}),
            demoBalance: nextDemo,
            selfBalance: nextSelf,
            fundedBalance: nextFunded,
            ...(nextAffiliate !== undefined ? { affiliateBalance: nextAffiliate } : {}),
            ...(nextTotalRef !== undefined ? { totalReferralEarnings: nextTotalRef } : {}),
          } as UserProfile;

          userProfileRef.current = next;
          saveProfile(next);
          return next;
        });
      }
    },
    []
  );

  const handleUpdateSingleAccount = (
    updated: TradingAccount,
    options?: { skipServerPersist?: boolean }
  ) => {
    setAccounts((prev) => {
      const exists = prev.some((acc) => acc.id === updated.id);
      const newAccounts = exists
        ? prev.map((acc) => (acc.id === updated.id ? updated : acc))
        : [...prev, updated];
      saveAccounts(newAccounts);
      return newAccounts;
    });

    const balanceColumn = resolveAccountBalanceColumn(updated);
    if (balanceColumn && !hasActiveTradesForColumn(balanceColumn)) {
      recordDirectBalanceCommit(balanceColumn, updated.currentBalance);
    }

    // Keep userProfile balance fields synchronized with the updated account mode
    setUserProfile((prev) => {
      let nextProfile = prev;
      if (isPersonalLiveAccount(updated)) {
        nextProfile = { ...prev, selfBalance: updated.currentBalance };
      } else if (isDemoAccount(updated)) {
        nextProfile = { ...prev, demoBalance: updated.currentBalance };
      } else if (updated.phase === 'funded') {
        nextProfile = { ...prev, fundedBalance: updated.currentBalance };
      }
      if (nextProfile !== prev) {
        userProfileRef.current = nextProfile;
        saveProfile(nextProfile);
      }
      return nextProfile;
    });

    broadcastSyncEvent('ACCOUNT_UPDATED', updated);

    // Persist ALL account tiers (Demo, Self-Funded, and Funded) to Neon PostgreSQL
    // unless the caller is already persisting via an atomic endpoint (/api/trades, /api/trades/settle, /api/withdrawals)
    if (!options?.skipServerPersist && userProfileRef.current.isLoggedIn) {
      markAccountMutationInFlight(updated.id, 6000);
      apiUpdateAccountState(updated.id, {
        supabaseAccountId: updated.supabaseAccountId,
        userId: userProfileRef.current.id || updated.ownerId,
        userEmail: userProfileRef.current.email || updated.ownerEmail,
        accountType: updated.accountType || updated.tier,
        tier: updated.tier,
        startingBalance: updated.initialBalance || updated.size,
        currentBalance: updated.currentBalance,
        equity: updated.equity,
        startingDayEquity: updated.startingDayEquity,
        status: updated.status,
        breachReason: updated.breachReason,
        phase: updated.phase,
        tradesCount: updated.tradesCount,
        winRate: updated.winRate,
        tradingDaysCompleted: updated.tradingDaysCompleted,
        certificateId: updated.certificateId,
      })
        .then((res) => {
          clearAccountMutationInFlight(updated.id);
          if (res?.ok && (res.accounts || res.account)) {
            applyAuthoritativeNeonBalanceResponse(res);
          }
        })
        .catch(() => {
          clearAccountMutationInFlight(updated.id);
        });
    }
  };

  const handleCreditAccountDeposit = (
    accountId: string,
    amountUsdt: number,
    depositRecord?: any
  ) => {
    // Package purchases (account_type === 'challenge') must NEVER credit self_capital_balance
    const isChallengePurchase =
      depositRecord &&
      String(depositRecord.account_type || depositRecord.accountType || '')
        .toLowerCase()
        .trim() === 'challenge';
    if (isChallengePurchase) {
      return;
    }

    setAccounts((prev) => {
      let matched = false;
      const updated = prev.map((acc) => {
        if (acc.id !== accountId) return acc;
        matched = true;
        const isPersonal = isPersonalLiveAccount(acc);
        const newBal = Number((acc.currentBalance + amountUsdt).toFixed(2));
        const newEq = Number((acc.equity + amountUsdt).toFixed(2));
        const newStartEq = Number(((acc.startingDayEquity || acc.currentBalance) + amountUsdt).toFixed(2));
        const newInit = isPersonal
          ? Number(((acc.initialBalance || 0) + amountUsdt).toFixed(2))
          : acc.initialBalance;
        const newDep = isPersonal
          ? Number(((acc.depositedCapital ?? acc.initialBalance ?? 0) + amountUsdt).toFixed(2))
          : acc.depositedCapital;

        const nextAcc: TradingAccount = {
          ...acc,
          initialBalance: newInit,
          depositedCapital: newDep,
          size: isPersonal ? newInit : acc.size,
          currentBalance: newBal,
          startingDayEquity: newStartEq,
          equity: newEq,
        };
        if (isPersonal) {
          markAccountMutationInFlight(acc.id, 6000);
          apiDepositPersonalAccount({
            userId: userProfileRef.current.id,
            email: userProfileRef.current.email,
            amount: amountUsdt,
            accountId: acc.id,
          })
            .then((res) => {
              clearAccountMutationInFlight(acc.id);
              if (res?.ok && (res.accounts || res.account)) {
                applyAuthoritativeNeonBalanceResponse(res);
              }
            })
            .catch(() => {
              clearAccountMutationInFlight(acc.id);
            });
        } else {
          markAccountMutationInFlight(acc.id, 6000);
          apiUpdateAccountState(acc.id, {
            userId: userProfileRef.current.id,
            userEmail: userProfileRef.current.email,
            accountType: acc.accountType || acc.tier,
            tier: acc.tier,
            currentBalance: newBal,
            equity: newEq,
            startingDayEquity: newStartEq,
          })
            .then((res) => {
              clearAccountMutationInFlight(acc.id);
              if (res?.ok && (res.accounts || res.account)) {
                applyAuthoritativeNeonBalanceResponse(res);
              }
            })
            .catch(() => {
              clearAccountMutationInFlight(acc.id);
            });
        }
        return nextAcc;
      });

      if (!matched) {
        const personalAcc = createDefaultPersonalLiveAccount(
          userProfile.id || 'usr_bft_001',
          userProfile.email || 'trader@binaryfunded.com',
          amountUsdt
        );
        const createdWithId: TradingAccount = {
          ...personalAcc,
          id: accountId || personalAcc.id,
          loginId: accountId || personalAcc.loginId,
        };
        markAccountMutationInFlight(createdWithId.id, 6000);
        apiDepositPersonalAccount({
          userId: userProfileRef.current.id,
          email: userProfileRef.current.email,
          amount: amountUsdt,
          accountId: createdWithId.id,
        })
          .then((res) => {
            clearAccountMutationInFlight(createdWithId.id);
            if (res?.ok && (res.accounts || res.account)) {
              applyAuthoritativeNeonBalanceResponse(res);
            }
          })
          .catch(() => {
            clearAccountMutationInFlight(createdWithId.id);
          });
        const nextList = [...updated, createdWithId];
        saveAccounts(nextList);

        // Synchronize fresh Personal balance to Supabase profiles (self_capital_balance & self_balance)
        if ((userProfile.id || userProfile.email) && userProfile.isLoggedIn) {
          recordDirectBalanceCommit('self_balance', amountUsdt);
          commitProfileBalanceToSupabase({
            userId: userProfile.id,
            userEmail: userProfile.email,
            column: 'self_balance',
            newBalance: amountUsdt,
          }).catch(() => {});
          setUserProfile((prevProf) => {
            const nextProf = { ...prevProf, selfBalance: amountUsdt };
            userProfileRef.current = nextProf;
            saveProfile(nextProf);
            return nextProf;
          });
        }
        return nextList;
      }

      // Synchronize fresh Personal balance to Supabase for existing account
      const matchedPersonal = updated.find((a) => a.id === accountId && isPersonalLiveAccount(a));
      if (matchedPersonal && (userProfile.id || userProfile.email) && userProfile.isLoggedIn) {
        recordDirectBalanceCommit('self_balance', matchedPersonal.currentBalance);
        commitProfileBalanceToSupabase({
          userId: userProfile.id,
          userEmail: userProfile.email,
          column: 'self_balance',
          newBalance: matchedPersonal.currentBalance,
        }).catch(() => {});

        setUserProfile((prevProf) => {
          const nextProf = { ...prevProf, selfBalance: matchedPersonal.currentBalance };
          userProfileRef.current = nextProf;
          saveProfile(nextProf);
          return nextProf;
        });
      }

      saveAccounts(updated);
      return updated;
    });
    if (accountId) {
      setActiveAccountId(accountId);
      saveActiveAccountId(accountId);
    }
  };

  const handleSelectAccount = (id: string) => {
    const localWallets = readLocalFundedWallets();
    const resolved = findMatchingAccount(userAccounts, id);
    if (resolved && !isSingleAccountEligible(resolved, localWallets)) {
      const fallback = resolveFallbackActiveAccount(userAccounts, null, localWallets);
      const safeFallbackId = fallback?.id || 'BFT-DEMO-001';
      activeAccountIdRef.current = safeFallbackId;
      setActiveAccountId(safeFallbackId);
      saveActiveAccountId(safeFallbackId);
      setUrlRequestedAccountId(safeFallbackId);
      if (currentTab === 'terminal' && typeof window !== 'undefined') {
        const nextUrl = buildTerminalUrlWithAccountId(safeFallbackId, window.location.search);
        if (window.location.pathname + window.location.search !== nextUrl) {
          window.history.replaceState(null, '', nextUrl);
        }
      }
      broadcastSyncEvent('ACCOUNT_SELECTED', safeFallbackId);
      return;
    }
    const nextId = resolved ? resolved.id : id;
    activeAccountIdRef.current = nextId;
    setActiveAccountId(nextId);
    saveActiveAccountId(nextId);
    setUrlRequestedAccountId(nextId);
    if (currentTab === 'terminal' && typeof window !== 'undefined') {
      const nextUrl = buildTerminalUrlWithAccountId(nextId, window.location.search);
      if (window.location.pathname + window.location.search !== nextUrl) {
        window.history.replaceState(null, '', nextUrl);
      }
    }
    broadcastSyncEvent('ACCOUNT_SELECTED', nextId);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('bft-balance-sync-requested'));
    }
  };

  const handleUpdateProfile = (updated: UserProfile) => {
    userProfileRef.current = updated;
    setUserProfile(updated);
    saveProfile(updated);
    broadcastSyncEvent('PROFILE_UPDATED', updated);
  };

  // Unified authoritative Neon PostgreSQL forceSyncFromDB() routine:
  // - Single source of truth covering balances (demo/self_capital/live_funded),
  //   2FA, KYC, trades, transactions/NowPayments, withdrawals, bonuses, and commissions
  // - Always overwrites stale localStorage snapshots (even direct SQL edits without bumping updated_at)
  // - Triggered on mount, focus, visibilitychange, SSE / Neon Realtime push, mutation events,
  //   and a 3s fallback poll while visible (paused when hidden, AbortController 6s timeout, overlap guard).
  useEffect(() => {
    if (!userProfile.isLoggedIn || (!userProfile.id && !userProfile.email)) return;
    let isMounted = true;
    let isSyncing = false;
    let pendingResync = false;
    let sseConnected = false;
    let consecutiveFailures = 0;
    let activeAbort: AbortController | null = null;
    let lastAppliedVersion = '';

    const updateSyncStatus = (nextStatus: 'live' | 'polling' | 'offline') => {
      if (!isMounted) return;
      setSyncStatus((prev) => (prev === nextStatus ? prev : nextStatus));
    };

    const resolveEffectiveStatus = (fetchOk: boolean): 'live' | 'polling' | 'offline' => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return 'offline';
      }
      if (!fetchOk && consecutiveFailures >= 2) {
        return 'offline';
      }
      return sseConnected ? 'live' : 'polling';
    };

    const applyAuthoritativeSnapshot = (payload: Record<string, any>) => {
      if (!isMounted || isLoggingOutRef.current || !userProfileRef.current.isLoggedIn) return;
      const u = payload.user;
      if (!u) return;

      consecutiveFailures = 0;
      setLastSyncedAt(
        typeof payload.syncedAt === 'string' && payload.syncedAt
          ? payload.syncedAt
          : new Date().toISOString()
      );
      updateSyncStatus(resolveEffectiveStatus(true));

      if (payload.version && payload.version === lastAppliedVersion) {
        return;
      }
      if (payload.version) {
        lastAppliedVersion = String(payload.version);
      }

      const twoFactorPayload =
        payload.twoFactor && typeof payload.twoFactor === 'object' ? payload.twoFactor : null;
      const mergedServerUser = twoFactorPayload
        ? {
            ...u,
            two_fa_enabled: twoFactorPayload.two_fa_enabled,
            twoFactorEnabled: twoFactorPayload.twoFactorEnabled,
            is2faEnabled: twoFactorPayload.is2faEnabled,
            two_fa_verified_at: twoFactorPayload.two_fa_verified_at,
            twoFaVerifiedAt: twoFactorPayload.twoFaVerifiedAt,
          }
        : u;
      const protectedIds = getProtectedAccountIds();

      let freshDemoBal: number | null = null;
      let freshSelfBal: number | null = null;
      let freshFundedBal: number | null = null;

      if (Array.isArray(payload.accounts) && payload.accounts.length > 0) {
        setAccounts((prev) => {
          const merged = mergeAuthoritativeNeonAccounts(prev, payload.accounts, {
            ownerId: mergedServerUser.id || userProfileRef.current.id,
            ownerEmail: mergedServerUser.email || userProfileRef.current.email,
            protectedAccountIds: protectedIds,
            trustServerStatus: true,
            replaceWithServerList: true,
            normalize: sanitizeAccountForAntiBreach,
          });
          if (merged !== prev) {
            saveAccounts(merged);
          }
          return merged;
        });

        const demoAcc = payload.accounts.find((a: TradingAccount) => isDemoAccount(a));
        const personalAcc = payload.accounts.find((a: TradingAccount) => isPersonalLiveAccount(a));
        const fundedAcc = payload.accounts.find(
          (a: TradingAccount) => !isDemoAccount(a) && !isPersonalLiveAccount(a) && a.phase === 'funded'
        );
        if (demoAcc && !protectedIds.has(demoAcc.id)) freshDemoBal = Number(demoAcc.currentBalance);
        if (personalAcc && !protectedIds.has(personalAcc.id)) freshSelfBal = Number(personalAcc.currentBalance);
        if (fundedAcc && !protectedIds.has(fundedAcc.id)) freshFundedBal = Number(fundedAcc.currentBalance);

        // If the persisted/active account became breached, disabled, archived, or removed in Neon, immediately switch to an eligible account
        const localWallets = readLocalFundedWallets();
        const eligibleServerAccounts = filterEligibleActiveAccounts(payload.accounts, localWallets);
        purgeBreachedOrRemovedFundedWallets(
          new Set(eligibleServerAccounts.map((acc: TradingAccount) => String(acc.id || '')))
        );

        const currentActiveId = activeAccountIdRef.current;
        const currentActiveAcc = findMatchingAccount(payload.accounts, currentActiveId);
        const currentIsIneligible = Boolean(
          (currentActiveAcc && !isSingleAccountEligible(currentActiveAcc, localWallets)) ||
            (!currentActiveAcc && currentActiveId && isExplicitNonDemoAccountId(currentActiveId))
        );

        if (currentIsIneligible) {
          const fallbackAcc =
            resolveFallbackActiveAccount(payload.accounts, null, localWallets) || null;
          if (fallbackAcc && fallbackAcc.id !== currentActiveId) {
            activeAccountIdRef.current = fallbackAcc.id;
            setActiveAccountId(fallbackAcc.id);
            saveActiveAccountId(fallbackAcc.id);
            setUrlRequestedAccountId(fallbackAcc.id);
            if (typeof window !== 'undefined' && window.location.pathname.includes('/terminal')) {
              const nextUrl = buildTerminalUrlWithAccountId(fallbackAcc.id, window.location.search);
              if (window.location.pathname + window.location.search !== nextUrl) {
                window.history.replaceState(null, '', nextUrl);
              }
            }
          }
        }
      }

      setUserProfile((prev) => {
        const resolvedKycStatus = resolveDeterministicKycStatus({
          serverProfileStatus: mergedServerUser.kycStatus,
          fallbackLocalStatus: prev.kycStatus,
          userId: mergedServerUser.id || prev.id,
          email: mergedServerUser.email || prev.email,
        });
        const next = mergeServerProfileOverLocal(prev, mergedServerUser, {
          freshDemoBal,
          freshSelfBal,
          freshFundedBal,
          resolvedKycStatus,
          ignoreUpdatedAtGuard: true,
        }) as UserProfile;
        if (next !== prev) {
          userProfileRef.current = next;
          saveProfile(next);
        }
        return next;
      });

      // Hydrate trades authoritatively from Neon PostgreSQL so Dashboard KPIs,
      // Equity Curve, Recent Trades, and Win Rate always reflect direct DB edits.
      if (Array.isArray(payload.trades)) {
        setTrades((prev) => {
          const merged = mergeAuthoritativeNeonTrades(prev, payload.trades);
          if (merged !== prev) {
            tradesRef.current = merged;
            saveTrades(merged);
          }
          return merged;
        });
      }

      // Hydrate withdrawals authoritatively from Neon PostgreSQL when present.
      if (Array.isArray(payload.withdrawals)) {
        setWithdrawals((prev) => {
          const incoming: WithdrawalRequest[] = payload.withdrawals.map((row: any) =>
            mapSupabaseWithdrawalToRequest(row)
          );
          if (
            prev.length === incoming.length &&
            prev.every((w, idx) => {
              const inc = incoming[idx];
              return (
                inc &&
                String(w.id) === String(inc.id) &&
                String(w.status) === String(inc.status) &&
                Number(w.requestedAt || 0) === Number(inc.requestedAt || 0) &&
                Math.abs(Number(w.amount ?? 0) - Number(inc.amount ?? 0)) < 0.005
              );
            })
          ) {
            return prev;
          }
          saveWithdrawals(incoming);
          return incoming;
        });
      }

      // Notify dependent panels (payments, trades, withdrawals, bonuses, commissions)
      window.dispatchEvent(new CustomEvent('bft-realtime-snapshot', { detail: payload }));
      if (Array.isArray(payload.payments)) {
        window.dispatchEvent(new CustomEvent('bft-payments-updated', { detail: payload.payments }));
      }
      if (Array.isArray(payload.trades)) {
        window.dispatchEvent(new CustomEvent('bft-trades-updated', { detail: payload.trades }));
      }
      if (Array.isArray(payload.withdrawals)) {
        window.dispatchEvent(new CustomEvent('bft-withdrawals-updated', { detail: payload.withdrawals }));
      }
      if (Array.isArray(payload.bonuses)) {
        window.dispatchEvent(new CustomEvent('bft-bonuses-updated', { detail: payload.bonuses }));
      }
      if (Array.isArray(payload.commissions)) {
        window.dispatchEvent(new CustomEvent('bft-commissions-updated', { detail: payload.commissions }));
      }
      if (typeof payload.referralCount === 'number' || Array.isArray(payload.commissions)) {
        window.dispatchEvent(new CustomEvent('bft-affiliate-updated', { detail: payload }));
      }
      if (
        typeof payload.notificationsUnreadCount === 'number' ||
        typeof payload.notificationsDigest === 'string'
      ) {
        window.dispatchEvent(
          new CustomEvent('bft-notifications-updated', {
            detail: {
              unreadCount: payload.notificationsUnreadCount,
              digest: payload.notificationsDigest,
            },
          })
        );
      }
    };

    async function hydrateAllFromDB(force: boolean = false) {
      if (!isMounted || isLoggingOutRef.current || !userProfileRef.current.isLoggedIn) {
        return;
      }
      if (force) {
        lastAppliedVersion = '';
      }
      if (isSyncing) {
        // Never silently drop invalidation or mutation events arriving mid-request
        pendingResync = true;
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        updateSyncStatus('offline');
        return;
      }
      const syncEpoch = authSessionEpochRef.current;
      isSyncing = true;
      const controller = new AbortController();
      activeAbort = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), 6000);
      let succeeded = false;
      try {
        // Primary: single zero-cache snapshot across all 8 Neon domains (/api/realtime/snapshot -> /api/dashboard fallback)
        const snapRes = await fetchAuthoritativeRealtimeSnapshot(controller.signal);
        if (!isMounted || syncEpoch !== authSessionEpochRef.current || isLoggingOutRef.current) {
          return;
        }
        if (snapRes.aborted) return;
        if (snapRes.ok && snapRes.data?.user) {
          succeeded = true;
          applyAuthoritativeSnapshot(snapRes.data);
          return;
        }

        // Fallback: /api/auth/me (always direct from Neon, no cache)
        const res = await apiGetMe({ signal: controller.signal });
        if (!isMounted || syncEpoch !== authSessionEpochRef.current || isLoggingOutRef.current) {
          return;
        }
        if (res?.aborted) return;
        if (res && res.authenticated === false && !isAutostart) {
          resetClientSessionState(true);
          return;
        }
        if (!res?.ok || !res.user) return;

        let accountsPayload = Array.isArray(res.accounts) ? res.accounts : [];
        if (accountsPayload.length === 0) {
          const accRes = await apiGetAccounts({
            userId: userProfileRef.current.id,
            email: userProfileRef.current.email,
            signal: controller.signal,
          }).catch(() => null);
          if (accRes?.ok && Array.isArray(accRes.accounts) && accRes.accounts.length > 0 && isMounted) {
            accountsPayload = accRes.accounts;
          }
        }

        succeeded = true;
        applyAuthoritativeSnapshot({
          ...res,
          accounts: accountsPayload,
        });
      } catch {
        // Track failure count below to surface Offline status cleanly
      } finally {
        window.clearTimeout(timeoutId);
        if (activeAbort === controller) activeAbort = null;
        isSyncing = false;
        if (!succeeded && !controller.signal.aborted && isMounted && userProfileRef.current.isLoggedIn) {
          consecutiveFailures += 1;
          updateSyncStatus(resolveEffectiveStatus(false));
        }
        if (pendingResync && isMounted && !isLoggingOutRef.current && document.visibilityState === 'visible') {
          pendingResync = false;
          void hydrateAllFromDB(true);
        }
      }
    }

    const handleImmediateSync = () => {
      void hydrateAllFromDB(true);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void hydrateAllFromDB(true);
      }
    };

    const handleOnline = () => {
      consecutiveFailures = 0;
      updateSyncStatus(sseConnected ? 'live' : 'polling');
      void hydrateAllFromDB(true);
    };

    const handleOffline = () => {
      sseConnected = false;
      updateSyncStatus('offline');
    };

    // Immediate authoritative sync on mount/login/account identity change
    void hydrateAllFromDB(true);

    // Dual-layer real-time stream: server-sealed Neon Realtime WS (when configured)
    // + authenticated SSE stream emitting account_updated / trade_updated / auth_updated / kyc_updated,
    // keeping a safe 3s fallback poll active while visible.
    const stopRealtimeStream = startAuthenticatedRealtimeStream({
      onSnapshot: (snapshot) => {
        applyAuthoritativeSnapshot(snapshot);
      },
      onInvalidate: (eventName) => {
        if (eventName === 'referral_updated' && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('bft-affiliate-updated', { detail: { type: eventName } }));
        }
        if ((eventName === 'deposit_updated' || eventName === 'account_updated') && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('bft-deposits-updated', { detail: { type: eventName } }));
        }
        if ((eventName === 'trade_settled' || eventName === 'trade_updated') && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('bft-trade-settled', { detail: { type: eventName } }));
        }
        void hydrateAllFromDB(true);
      },
      onStatusChange: (connected) => {
        sseConnected = connected;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          updateSyncStatus('offline');
        } else if (connected) {
          consecutiveFailures = 0;
          updateSyncStatus('live');
        } else {
          updateSyncStatus(consecutiveFailures >= 2 ? 'offline' : 'polling');
        }
      },
    });

    let lastScrollActivityMs = 0;
    const handleScrollActivity = () => {
      lastScrollActivityMs = Date.now();
    };
    window.addEventListener('scroll', handleScrollActivity, { capture: true, passive: true });
    window.addEventListener('touchmove', handleScrollActivity, { passive: true });

    const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 768;
    const pollInterval = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      // Defer background sync while the user is actively scrolling to prevent mobile frame drops
      if (Date.now() - lastScrollActivityMs < 450) return;
      void hydrateAllFromDB(false);
    }, isMobileViewport ? 8000 : 3000);

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        void hydrateAllFromDB(true);
      }
    };

    window.addEventListener('focus', handleImmediateSync);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener(WORKSPACE_RESUME_EVENT, handleImmediateSync);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('bft-deposit-processed', handleImmediateSync);
    window.addEventListener('bft-deposit-completed', handleImmediateSync);
    window.addEventListener('bft-realtime-profile-update', handleImmediateSync);
    window.addEventListener('bft-user-notification-received', handleImmediateSync);
    window.addEventListener('bft-trade-settled', handleImmediateSync);
    window.addEventListener(ACCOUNT_STATE_SYNC_EVENT, handleImmediateSync);

    return () => {
      isMounted = false;
      pendingResync = false;
      activeAbort?.abort();
      stopRealtimeStream();
      window.clearInterval(pollInterval);
      window.removeEventListener('scroll', handleScrollActivity, { capture: true } as EventListenerOptions);
      window.removeEventListener('touchmove', handleScrollActivity);
      window.removeEventListener('focus', handleImmediateSync);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener(WORKSPACE_RESUME_EVENT, handleImmediateSync);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('bft-deposit-processed', handleImmediateSync);
      window.removeEventListener('bft-deposit-completed', handleImmediateSync);
      window.removeEventListener('bft-realtime-profile-update', handleImmediateSync);
      window.removeEventListener('bft-user-notification-received', handleImmediateSync);
      window.removeEventListener('bft-trade-settled', handleImmediateSync);
      window.removeEventListener(ACCOUNT_STATE_SYNC_EVENT, handleImmediateSync);
    };
  }, [
    userProfile.isLoggedIn,
    userProfile.id,
    userProfile.email,
    getProtectedAccountIds,
  ]);

  const handleAddWithdrawal = (req: WithdrawalRequest) => {
    setWithdrawals((prev) => {
      if (prev.some((w) => String(w.id) === String(req.id))) {
        return prev;
      }
      const isDuplicateQueue = prev.some((w) => {
        const sameAmount = Math.abs(Number(w.amount || 0) - Number(req.amount || 0)) < 0.01;
        const sameAccount = String(w.accountId || '') === String(req.accountId || '');
        const timeDiff = Math.abs(Number(w.requestedAt || 0) - Number(req.requestedAt || 0));
        return sameAmount && sameAccount && timeDiff < 10000;
      });
      if (isDuplicateQueue) {
        return prev;
      }

      const updated = [req, ...prev];
      saveWithdrawals(updated);
      broadcastSyncEvent('WITHDRAWALS_UPDATED', updated);
      return updated;
    });
    requestAccountStateSync('withdrawal_created');
  };

  const handleUpdateWithdrawal = (req: WithdrawalRequest) => {
    setWithdrawals((prev) => {
      const existingIdx = prev.findIndex((w) => {
        if (String(w.id) === String(req.id)) return true;
        const sameAmount = Math.abs(Number(w.amount || 0) - Number(req.amount || 0)) < 0.01;
        const sameAccount =
          w.accountType === req.accountType ||
          (String(w.accountId || '').includes('PERS') && req.accountType === 'self');
        const isOptimisticId = !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(w.id));
        return Boolean(isOptimisticId && sameAmount && sameAccount);
      });

      if (existingIdx >= 0) {
        const updated = [...prev];
        updated[existingIdx] = req;
        saveWithdrawals(updated);
        broadcastSyncEvent('WITHDRAWALS_UPDATED', updated);
        return updated;
      }

      const updated = prev.map((w) => (String(w.id) === String(req.id) ? req : w));
      saveWithdrawals(updated);
      broadcastSyncEvent('WITHDRAWALS_UPDATED', updated);
      return updated;
    });
  };

  const handleAddTrade = (trade: BinaryTrade) => {
    setTrades((prev) => {
      const updated = [trade, ...prev.filter((t) => t.id !== trade.id)];
      saveTrades(updated);
      try {
        localStorage.setItem('bft_trades', JSON.stringify(updated));
      } catch {}
      rehydrateActiveTradesInLedger(updated);
      return updated;
    });
    broadcastSyncEvent('TRADE_ADDED', trade);

    // Authoritatively persist trade open & balance deduction to Neon PostgreSQL
    if (userProfileRef.current.isLoggedIn) {
      markAccountMutationInFlight(trade.accountId, 10000);
      const isClockTrade = trade.expiryMode === 'clock' || trade.expiryMode === 'time';
      const openPromise = apiPlaceTrade({
        id: trade.id,
        userId: userProfileRef.current.id,
        email: userProfileRef.current.email,
        accountId: trade.accountId,
        asset: trade.asset,
        direction: trade.direction,
        strikePrice: Number(trade.strikePrice),
        investment: Number(trade.investment),
        payoutPercentage: Number(trade.payoutPercentage || 92),
        durationSeconds: Number(trade.durationSeconds || 30),
        startTime: trade.startTime,
        endTime: trade.endTime,
        expiryMode: isClockTrade ? 'clock' : 'timer',
        expiresAt: Number(trade.expiresAt || trade.endTime),
        accountTier: trade.accountTier,
      })
        .then((res) => {
          clearAccountMutationInFlight(trade.accountId);
          if (typeof res?.serverTime === 'number' && Number.isFinite(res.serverTime)) {
            setServerTimeOffset(res.serverTime);
          }
          if (res?.ok) {
            const serverTrade = res.trade as Record<string, any> | undefined;
            if (serverTrade) {
              const rawExp =
                typeof serverTrade.expiresAt === 'number'
                  ? serverTrade.expiresAt
                  : serverTrade.expires_at
                  ? Date.parse(String(serverTrade.expires_at))
                  : Number(serverTrade.endTime || 0);
              const serverExpiresAt =
                Number.isFinite(rawExp) && rawExp > 0 ? rawExp : Number(trade.endTime);
              const rawStart =
                typeof serverTrade.startTime === 'number'
                  ? serverTrade.startTime
                  : serverTrade.opened_at
                  ? Date.parse(String(serverTrade.opened_at))
                  : Number(trade.startTime);
              const serverStartTime =
                Number.isFinite(rawStart) && rawStart > 0 ? rawStart : Number(trade.startTime);
              const serverDurationSec = Number(serverTrade.durationSeconds ?? trade.durationSeconds);
              const serverStrikeRaw = Number(serverTrade.strikePrice ?? serverTrade.entry_price ?? trade.strikePrice);
              const serverStrike =
                Number.isFinite(serverStrikeRaw) && serverStrikeRaw > 0
                  ? serverStrikeRaw
                  : Number(trade.strikePrice);
              const serverPayoutPctRaw = Number(
                serverTrade.payoutPercentage ?? serverTrade.payout_percentage ?? trade.payoutPercentage
              );
              const serverPayoutPct =
                Number.isFinite(serverPayoutPctRaw) && serverPayoutPctRaw > 0
                  ? serverPayoutPctRaw
                  : Number(trade.payoutPercentage || 92);
              const serverStakeRaw = Number(
                serverTrade.investment ?? serverTrade.locked_stake ?? serverTrade.stake_amount ?? trade.investment
              );
              const serverStake =
                Number.isFinite(serverStakeRaw) && serverStakeRaw > 0
                  ? serverStakeRaw
                  : Number(trade.investment);
              const serverDirection: 'CALL' | 'PUT' =
                String(serverTrade.direction || trade.direction).toUpperCase() === 'PUT' ? 'PUT' : 'CALL';
              const serverPotentialPayout = Number(
                (serverStake + (serverStake * serverPayoutPct) / 100).toFixed(2)
              );

              setTrades((prev) => {
                let changed = false;
                const patched = prev.map((t) => {
                  if (t.id !== trade.id) return t;
                  if (
                    t.status === 'active' &&
                    (t.endTime !== serverExpiresAt ||
                      t.expiresAt !== serverExpiresAt ||
                      Math.abs(Number(t.strikePrice || 0) - serverStrike) > 1e-8 ||
                      Number(t.payoutPercentage || 0) !== serverPayoutPct ||
                      Math.abs(Number(t.investment || 0) - serverStake) > 0.001 ||
                      t.direction !== serverDirection)
                  ) {
                    changed = true;
                    return {
                      ...t,
                      direction: serverDirection,
                      strikePrice: serverStrike,
                      investment: serverStake,
                      payoutPercentage: serverPayoutPct,
                      potentialPayout: serverPotentialPayout,
                      startTime: serverStartTime,
                      endTime: serverExpiresAt,
                      expiresAt: serverExpiresAt,
                      durationSeconds:
                        Number.isFinite(serverDurationSec) && serverDurationSec > 0
                          ? serverDurationSec
                          : t.durationSeconds,
                    };
                  }
                  return t;
                });
                if (!changed) return prev;
                tradesRef.current = patched;
                saveTrades(patched);
                try {
                  localStorage.setItem('bft_trades', JSON.stringify(patched));
                } catch {}
                rehydrateActiveTradesInLedger(patched);
                return patched;
              });
            }
            applyAuthoritativeNeonBalanceResponse({
              accounts: res.accounts,
              account: res.account,
              accountId: trade.accountId,
              accountBalance: res.accountBalance ?? res.updatedBalance,
            });
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('bft-trade-confirmed', {
                  detail: {
                    tradeId: trade.id,
                    asset: trade.asset,
                    strikePrice: Number(serverTrade?.strikePrice ?? trade.strikePrice),
                  },
                })
              );
            }
          } else {
            // Roll back rejected optimistic trade & optimistic balance deduction cleanly
            setTrades((prev) => {
              const filtered = prev.filter((t) => t.id !== trade.id);
              tradesRef.current = filtered;
              saveTrades(filtered);
              try {
                localStorage.setItem('bft_trades', JSON.stringify(filtered));
              } catch {}
              rehydrateActiveTradesInLedger(filtered);
              return filtered;
            });
            const rollbackStake = Number(trade.investment || 0);
            if (rollbackStake > 0) {
              setAccounts((prevAccounts) => {
                const restored = prevAccounts.map((acc) => {
                  if (acc.id !== trade.accountId) return acc;
                  const nextBal = Number((Number(acc.currentBalance || 0) + rollbackStake).toFixed(2));
                  return {
                    ...acc,
                    currentBalance: nextBal,
                    equity: nextBal,
                  };
                });
                saveAccounts(restored);
                return restored;
              });
            }
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('bft-trade-rejected', {
                  detail: {
                    tradeId: trade.id,
                    code: res?.code,
                    error: res?.error || 'Trade could not be placed. Please try again.',
                  },
                })
              );
            }
            requestAccountStateSync('trade_rejected');
          }
          return res;
        })
        .catch((err: any) => {
          clearAccountMutationInFlight(trade.accountId);
          setTrades((prev) => {
            const filtered = prev.filter((t) => t.id !== trade.id);
            tradesRef.current = filtered;
            saveTrades(filtered);
            try {
              localStorage.setItem('bft_trades', JSON.stringify(filtered));
            } catch {}
            rehydrateActiveTradesInLedger(filtered);
            return filtered;
          });
          const rollbackStake = Number(trade.investment || 0);
          if (rollbackStake > 0) {
            setAccounts((prevAccounts) => {
              const restored = prevAccounts.map((acc) => {
                if (acc.id !== trade.accountId) return acc;
                const nextBal = Number((Number(acc.currentBalance || 0) + rollbackStake).toFixed(2));
                return {
                  ...acc,
                  currentBalance: nextBal,
                  equity: nextBal,
                };
              });
              saveAccounts(restored);
              return restored;
            });
          }
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('bft-trade-rejected', {
                detail: {
                  tradeId: trade.id,
                  code: 'NETWORK_ERROR',
                  error: err?.message || 'Unable to place trade due to a connection error. Please try again.',
                },
              })
            );
          }
          requestAccountStateSync('trade_error');
          return null;
        })
        .finally(() => {
          tradeOpenPromisesRef.current.delete(trade.id);
        });

      tradeOpenPromisesRef.current.set(trade.id, openPromise);
    }
  };

  const handleUpdateTrade = (trade: BinaryTrade) => {
    const canonicalTargetId = ensureTradeUuid(trade.id);
    const isSettledStatus =
      trade.status === 'won' ||
      trade.status === 'lost' ||
      trade.status === 'tie' ||
      (trade.status as string) === 'draw';

    // For logged-in accounts settling a trade, NEVER prematurely overwrite local status/closePrice
    // with unconfirmed client optimistic values before POST /api/trades/settle commits on the server.
    if (!(isSettledStatus && userProfileRef.current.isLoggedIn)) {
      const prevSnapshot = tradesRef.current;
      let foundInSnapshot = false;
      const nextSnapshot = prevSnapshot.map((t) => {
        if (t.id === trade.id || ensureTradeUuid(t.id) === canonicalTargetId) {
          foundInSnapshot = true;
          return {
            ...t,
            ...trade,
            status: trade.status,
            closePrice: trade.closePrice ?? t.closePrice,
            pnl: trade.pnl ?? t.pnl,
          };
        }
        return t;
      });
      const resolvedFinalTrades = foundInSnapshot ? nextSnapshot : [trade, ...prevSnapshot];
      tradesRef.current = resolvedFinalTrades;

      setTrades((prev) => {
        let found = false;
        const updated = prev.map((t) => {
          if (t.id === trade.id || ensureTradeUuid(t.id) === canonicalTargetId) {
            found = true;
            return {
              ...t,
              ...trade,
              status: trade.status,
              closePrice: trade.closePrice ?? t.closePrice,
              pnl: trade.pnl ?? t.pnl,
            };
          }
          return t;
        });
        const finalTrades = found ? updated : [trade, ...prev];
        tradesRef.current = finalTrades;
        saveTrades(finalTrades);
        try {
          localStorage.setItem('bft_trades', JSON.stringify(finalTrades));
        } catch {}
        rehydrateActiveTradesInLedger(finalTrades);
        return finalTrades;
      });
      broadcastSyncEvent('TRADE_UPDATED', trade);
    }

    // Authoritatively settle trade & sync credited balance in Neon PostgreSQL
    if (isSettledStatus && userProfileRef.current.isLoggedIn) {
      if (tradeSettlePromisesRef.current.has(trade.id)) {
        return;
      }
      markAccountMutationInFlight(trade.accountId, 12000);
      const pendingOpen = tradeOpenPromisesRef.current.get(trade.id);
      const settleStatus = trade.status === 'tie' ? 'draw' : trade.status;
      const settleIdempotencyKey = `settle:${trade.id}`;
      const retryDelaysMs = [450, 900, 1500, 2500, 4000];

      const executeSettleWithRetry = async () => {
        const openRes = await Promise.resolve(pendingOpen).catch(() => null);
        const serverConfirmedExpiresAt = Number(
          (openRes as any)?.trade?.expiresAt ?? trade.expiresAt ?? trade.endTime ?? 0
        );
        if (Number.isFinite(serverConfirmedExpiresAt) && serverConfirmedExpiresAt > 0) {
          const remainingMs = serverConfirmedExpiresAt - getSynchronizedNowMs();
          if (remainingMs > 0 && remainingMs <= 5000) {
            await new Promise((resolve) => setTimeout(resolve, remainingMs + 60));
          }
        }

        let lastRes: any = null;
        for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
          lastRes = await apiSettleTrade({
            tradeId: trade.id,
            userId: userProfileRef.current.id,
            email: userProfileRef.current.email,
            closePrice: Number(trade.closePrice ?? trade.currentPrice ?? trade.strikePrice),
            status: settleStatus,
            idempotencyKey: settleIdempotencyKey,
          });
          if (typeof lastRes?.serverTime === 'number' && Number.isFinite(lastRes.serverTime)) {
            setServerTimeOffset(lastRes.serverTime);
          }
          if (lastRes?.ok) {
            return lastRes;
          }
          const errCode = String(lastRes?.code || '');
          const isPermanentClientError =
            errCode === 'TRADE_NOT_FOUND' ||
            errCode === 'ACCOUNT_NOT_FOUND' ||
            errCode === 'SESSION_INVALID' ||
            errCode === 'UNAUTHORIZED';
          if (isPermanentClientError || attempt >= retryDelaysMs.length) {
            return lastRes;
          }
          const waitMs =
            errCode === 'TRADE_NOT_EXPIRED'
              ? Math.min(5000, Math.max(150, Number(lastRes?.retryAfterMs || 400) + 50))
              : retryDelaysMs[attempt];
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }
        return lastRes;
      };

      const settlePromise = executeSettleWithRetry()
        .then((res) => {
          clearAccountMutationInFlight(trade.accountId);
          let authStatus: 'won' | 'lost' | 'tie' = trade.status === 'tie' ? 'tie' : (settleStatus as 'won' | 'lost' | 'tie');
          let authClosePrice = Number(trade.closePrice ?? trade.currentPrice ?? trade.strikePrice);
          let authPnl = Number(trade.pnl ?? 0);
          let authCredit = Number(trade.creditedAmount ?? (trade as any).payoutAmount ?? 0);
          let authAdjustmentReason: string | null = (trade as any).settlementAdjustmentReason ?? null;
          let authRawClosePrice: number | undefined = (trade as any).rawClosePrice;

          if (res?.ok) {
            const st = res.trade as Record<string, any> | undefined;
            if (st) {
              const normSrv = normalizeTradeStatus(st.status ?? st.outcome ?? settleStatus);
              if (normSrv === 'won') authStatus = 'won';
              else if (normSrv === 'draw' || normSrv === 'cancelled') authStatus = 'tie';
              else if (normSrv === 'lost' || normSrv === 'breached') authStatus = 'lost';

              const srvClose = Number(st.closePrice ?? st.exit_price ?? st.close_price);
              if (Number.isFinite(srvClose) && srvClose > 0) authClosePrice = srvClose;

              const srvPnl = Number(st.pnl ?? st.netPnl ?? st.profit_loss ?? res.pnl);
              if (Number.isFinite(srvPnl)) authPnl = srvPnl;

              const srvCredit = Number(
                st.creditedAmount ?? st.payoutAmount ?? st.credited_amount ?? res.creditedAmount ?? res.credit
              );
              if (Number.isFinite(srvCredit) && srvCredit >= 0) authCredit = srvCredit;

              authAdjustmentReason =
                st.settlementAdjustmentReason ?? res.settlementAdjustmentReason ?? null;
              if (typeof st.rawClosePrice === 'number' && Number.isFinite(st.rawClosePrice)) {
                authRawClosePrice = st.rawClosePrice;
              }

              const authoritativePatch: Partial<BinaryTrade> = {
                status: authStatus,
                closePrice: authClosePrice,
                settlementPrice: authClosePrice,
                currentPrice: authClosePrice,
                ...(authRawClosePrice !== undefined ? { rawClosePrice: authRawClosePrice } : {}),
                ...(authAdjustmentReason ? { settlementAdjustmentReason: authAdjustmentReason } : {}),
                pnl: authPnl,
                creditedAmount: authCredit,
                payoutAmount: authCredit,
              };

              setTrades((prev) => {
                const patched = prev.map((t) => {
                  if (t.id === trade.id || ensureTradeUuid(t.id) === canonicalTargetId) {
                    return { ...t, ...authoritativePatch };
                  }
                  return t;
                });
                tradesRef.current = patched;
                saveTrades(patched);
                try {
                  localStorage.setItem('bft_trades', JSON.stringify(patched));
                } catch {}
                rehydrateActiveTradesInLedger(patched);
                return patched;
              });
              broadcastSyncEvent('TRADE_UPDATED', { ...trade, ...authoritativePatch });
            }

            const committedBal = Number(
              res.accountBalance ?? res.updatedBalance ?? res.account?.currentBalance
            );
            const matchedAcc =
              (Array.isArray(res.accounts)
                ? res.accounts.find((a: any) => String(a?.id) === String(trade.accountId))
                : null) ||
              res.account ||
              accounts.find((a) => a.id === trade.accountId) ||
              null;
            if (Number.isFinite(committedBal)) {
              recordAtomicTradeSettlement({
                tradeId: trade.id,
                accountId: trade.accountId,
                column: matchedAcc ? resolveAccountBalanceColumn(matchedAcc) : null,
                finalBalance: committedBal,
                nowMs: Date.now(),
              });
            }

            applyAuthoritativeNeonBalanceResponse({
              accounts: res.accounts,
              account: res.account,
              accountId: trade.accountId,
              accountBalance: res.accountBalance ?? res.updatedBalance,
            });

            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('bft-trade-settled', {
                  detail: {
                    tradeId: trade.id,
                    accountId: trade.accountId,
                    asset: trade.asset,
                    direction: trade.direction,
                    strikePrice: Number(st?.strikePrice ?? trade.strikePrice),
                    investment: Number(st?.investment ?? trade.investment),
                    payoutPercentage: Number(st?.payoutPercentage ?? trade.payoutPercentage),
                    startTime: Number(trade.startTime),
                    endTime: Number(trade.endTime),
                    status: authStatus,
                    closePrice: authClosePrice,
                    rawClosePrice: authRawClosePrice,
                    settlementAdjustmentReason: authAdjustmentReason,
                    pnl: authPnl,
                    creditedAmount: authCredit,
                    ok: true,
                  },
                })
              );
            }
          } else if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('bft-trade-settle-retry', {
                detail: {
                  tradeId: trade.id,
                  accountId: trade.accountId,
                  code: res?.code,
                },
              })
            );
          }

          dispatchBalanceSyncEvent({ reason: 'trade_settled', accountId: trade.accountId });
          requestAccountStateSync('trade_settled');
        })
        .catch(() => {
          clearAccountMutationInFlight(trade.accountId);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('bft-trade-settle-retry', {
                detail: { tradeId: trade.id, accountId: trade.accountId },
              })
            );
          }
          dispatchBalanceSyncEvent({ reason: 'trade_settled_retry', accountId: trade.accountId });
          requestAccountStateSync('trade_settled_retry');
        })
        .finally(() => {
          tradeSettlePromisesRef.current.delete(trade.id);
        });

      tradeSettlePromisesRef.current.set(trade.id, settlePromise);
    }
  };

  const handleAddAffiliatePayout = (payout: AffiliatePayout) => {
    const updated = [payout, ...affiliatePayouts];
    setAffiliatePayouts(updated);
    saveAffiliatePayouts(updated);
  };

  const handleProcessCommissions = (params: {
    buyerUserId: string;
    buyerName: string;
    buyerEmail: string;
    packageTier: any;
    packageName: string;
    packagePrice: number;
    referralCodeUsed?: string | null;
  }) => {
    const res = process3TierCommissions({
      ...params,
      users: affiliateUsers,
      existingReferrals: affiliateReferrals,
    });
    setAffiliateUsers(res.updatedUsers);
    setAffiliateReferrals(res.allReferrals);
  };

  const handleWithdrawalCommission = (payoutAmount: number) => {
    const res = processWithdrawalCommission({
      traderUserId: userProfile.id,
      traderName: userProfile.fullName,
      traderEmail: userProfile.email,
      withdrawalAmount: payoutAmount,
      users: affiliateUsers,
      existingReferrals: affiliateReferrals,
    });
    if (res.commissionRecord) {
      setAffiliateReferrals(res.allReferrals);
    }
  };

  const handlePassChallengePhase = async (accountToPass: TradingAccount) => {
    const exactPackageBalance = Number(accountToPass.size || accountToPass.initialBalance || 5000);
    const nowIso = new Date().toISOString();
    const nowDate = nowIso.split('T')[0];
    const generatedCertId =
      accountToPass.certificateId ||
      `BFT-CERT-${accountToPass.id}-${Math.floor(1000 + Math.random() * 9000)}`;

    const normalizeRealFunded = (raw: TradingAccount, certId: string): TradingAccount => ({
      ...raw,
      size: exactPackageBalance as TradingAccount['size'],
      initialBalance: exactPackageBalance,
      currentBalance: exactPackageBalance,
      equity: exactPackageBalance,
      startingDayEquity: exactPackageBalance,
      phase: 'funded',
      challengePhase: 'funded',
      status: 'active',
      account_tier: 'REAL_FUNDED',
      badge_color: 'purple',
      isRealFunded: true,
      is_real_funded: true,
      principal_locked: true,
      profit_split_percent: 90,
      scalingActive: true,
      certificate_unlocked: true,
      certificateId: certId,
      passedAt: nowDate,
      passed_at: nowIso,
      sourceChallengeAccountId: accountToPass.id,
      dailyLossLimitPercent: 0,
      maxOverallLossPercent: 12,
      profitTargetPercent: 0,
      minTradingDaysRequired: 0,
      withdrawalFrequency: accountToPass.withdrawalFrequency || 'WEEKLY',
      dailyWithdrawalsUnlocked: Boolean(accountToPass.dailyWithdrawalsUnlocked),
      ownerId: userProfile.id,
      ownerEmail: userProfile.email,
    });

    const normalizeLockedChallenge = (raw: TradingAccount, certId: string): TradingAccount => ({
      ...raw,
      status: 'passed',
      account_tier: 'CHALLENGE',
      badge_color: 'red',
      certificate_unlocked: true,
      certificateId: certId,
      passedAt: nowDate,
      passed_at: nowIso,
      ownerId: userProfile.id,
      ownerEmail: userProfile.email,
    });

    try {
      const apiRes = await apiPassChallenge({
        accountId: accountToPass.id,
        provisionLiveDirectly: true,
      });
      if (apiRes && apiRes.ok && apiRes.deployedAccount && apiRes.lockedAccount) {
        const certId = apiRes.certificateId || generatedCertId;
        const deployed = normalizeRealFunded(apiRes.deployedAccount, certId);
        const locked = normalizeLockedChallenge(apiRes.lockedAccount, certId);
        const updatedList = Array.isArray(apiRes.accounts)
          ? apiRes.accounts.map((a: TradingAccount) =>
              a.id === deployed.id
                ? deployed
                : a.id === locked.id
                ? locked
                : {
                    ...a,
                    ownerId: userProfile.id,
                    ownerEmail: userProfile.email,
                  }
            )
          : [deployed, ...accounts.map((a) => (a.id === accountToPass.id ? locked : a))];

        setAccounts(updatedList);
        saveAccounts(updatedList);
        setActiveAccountId(deployed.id);
        saveActiveAccountId(deployed.id);

        updateSupabaseTradingAccountState({
          accountId: locked.id,
          supabaseAccountId: locked.supabaseAccountId,
          userId: userProfile.id,
          userEmail: userProfile.email,
          accountType: locked.accountType || locked.tier,
          startingBalance: locked.initialBalance || locked.size,
          currentBalance: locked.currentBalance,
          equity: locked.equity,
          status: 'passed',
          phase: locked.phase,
        }).catch(() => {});
        insertSupabaseTradingAccount({
          account: locked,
          userId: userProfile.id,
          userEmail: userProfile.email,
        }).catch(() => {});
        insertSupabaseTradingAccount({
          account: deployed,
          userId: userProfile.id,
          userEmail: userProfile.email,
        }).catch(() => {});
        syncFundedWalletBreachState({
          account: locked,
          status: 'PASSED',
          userId: userProfile.id,
        }).catch(() => {});
        insertPurchasedFundedWallet(deployed, userProfile.id).catch(() => {});

        setPassedCertificateRecord(buildPassedCertificateRecord(locked, userProfile, deployed.id));
        setDashboardSubTab('accounts');
        handleNavigateTab('dashboard', { accountId: deployed.id });
        return;
      }
    } catch {
      // Fallback to client-side progression if offline
    }

    const result = advanceChallengeAccountPhase(accountToPass);
    const certId = result.certificateId || generatedCertId;
    const deployedNext = normalizeRealFunded(result.deployedNextAccount, certId);
    const lockedPrev = normalizeLockedChallenge(result.lockedPreviousAccount, certId);
    const updatedList = [
      deployedNext,
      ...accounts.map((a) => (a.id === accountToPass.id ? lockedPrev : a)),
    ];
    setAccounts(updatedList);
    saveAccounts(updatedList);
    setActiveAccountId(deployedNext.id);
    saveActiveAccountId(deployedNext.id);

    updateSupabaseTradingAccountState({
      accountId: lockedPrev.id,
      supabaseAccountId: lockedPrev.supabaseAccountId,
      userId: userProfile.id,
      userEmail: userProfile.email,
      accountType: lockedPrev.accountType || lockedPrev.tier,
      startingBalance: lockedPrev.initialBalance || lockedPrev.size,
      currentBalance: lockedPrev.currentBalance,
      equity: lockedPrev.equity,
      status: 'passed',
      phase: lockedPrev.phase,
    }).catch(() => {});
    insertSupabaseTradingAccount({
      account: lockedPrev,
      userId: userProfile.id,
      userEmail: userProfile.email,
    }).catch(() => {});
    insertSupabaseTradingAccount({
      account: deployedNext,
      userId: userProfile.id,
      userEmail: userProfile.email,
    }).catch(() => {});
    syncFundedWalletBreachState({
      account: lockedPrev,
      status: 'PASSED',
      userId: userProfile.id,
    }).catch(() => {});
    insertPurchasedFundedWallet(deployedNext, userProfile.id).catch(() => {});

    setPassedCertificateRecord(buildPassedCertificateRecord(lockedPrev, userProfile, deployedNext.id));
    setDashboardSubTab('accounts');
    handleNavigateTab('dashboard', { accountId: deployedNext.id });
  };

  const handlePurchaseRecorded = React.useCallback((purchase: NormalizedPurchaseRecord) => {
    setPurchases((prev) => mergeRealtimePurchase(prev, purchase, 'INSERT'));
  }, []);

  const handleNewAccountPurchased = (
    newAccount: TradingAccount,
    purchaseRecord?: NormalizedPurchaseRecord
  ) => {
    if (purchaseRecord) {
      handlePurchaseRecorded(purchaseRecord);
    }
    const isPersonalOrDemo = isPersonalLiveAccount(newAccount) || isDemoAccount(newAccount);
    const isRealFunded = Boolean(
      newAccount.account_tier === 'REAL_FUNDED' ||
        newAccount.isRealFunded ||
        newAccount.is_real_funded ||
        newAccount.phase === 'funded'
    );
    const ownedAccount: TradingAccount = {
      ...newAccount,
      account_tier: isPersonalOrDemo
        ? isPersonalLiveAccount(newAccount)
          ? 'LIVE'
          : 'DEMO'
        : isRealFunded
        ? 'REAL_FUNDED'
        : 'CHALLENGE',
      badge_color: isPersonalOrDemo
        ? isPersonalLiveAccount(newAccount)
          ? 'green'
          : 'yellow'
        : isRealFunded
        ? 'purple'
        : 'red',
      certificate_unlocked: Boolean(newAccount.certificate_unlocked),
      principal_locked: isRealFunded,
      profit_split_percent: isRealFunded ? 90 : undefined,
      ownerId: userProfile.id,
      ownerEmail: userProfile.email,
    };
    if (!isPersonalOrDemo) {
      insertPurchasedFundedWallet(ownedAccount, userProfile.id).catch(() => {});
    }
    const updated = [ownedAccount, ...accounts];
    setAccounts(updated);
    saveAccounts(updated);
    setActiveAccountId(ownedAccount.id);
    saveActiveAccountId(ownedAccount.id);
    setSelectedPackageToBuy(null);
    setSelfCapitalPurchaseResult(null);
    handleUpdateProfile({
      ...userProfile,
      activeAccountId: ownedAccount.id,
      isLoggedIn: true,
    });
    setProtectedRouteNotice(null);
    setCurrentTab('terminal');
  };

  const handleNavigateToPricingSection = () => {
    if (userProfileRef.current?.isLoggedIn) {
      setCurrentTab('pricing');
      if (typeof window !== 'undefined' && window.location.pathname !== '/pricing') {
        window.history.pushState(null, '', '/pricing');
      }
      setTimeout(() => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }, 40);
      return;
    }
    setCurrentTab('home');
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.pushState(null, '', '/');
    }
    setTimeout(() => {
      document.getElementById('pricing')?.scrollIntoView({ behavior: 'smooth' });
    }, 80);
  };

  const handleStartNowPackage = async (pkg: EvaluationPackage, unlockDaily?: boolean) => {
    if (purchaseInFlightRef.current) return;
    const unlockDailyFlag = Boolean(unlockDaily);
    setDailyWithdrawalsAddOn(unlockDailyFlag);

    const currentProf = userProfileRef.current;
    const ownerId = currentProf.id || '';
    const ownerEmail = currentProf.email || '';

    const activeSelfAccount = accounts.find((a) => isPersonalLiveAccount(a)) || null;
    const liveSelfBalance = activeSelfAccount
      ? Number(activeSelfAccount.currentBalance ?? 0)
      : Number(currentProf.selfBalance ?? 0);

    // Compute exact package pricing metadata locally for display; server verifies balance atomically in Neon PostgreSQL
    const quoteOutcome = executeSelfCapitalChallengePurchase({
      pkg,
      selfCapitalBalance: Number.MAX_SAFE_INTEGER,
      promoCode: activePromoCode,
      unlockDailyWithdrawals: unlockDailyFlag,
      applyBreachDiscount: false,
      ownerId: ownerId || 'usr_pending',
      ownerEmail: ownerEmail || 'trader@binaryfunded.com',
    });

    if (!quoteOutcome.ok) {
      setSelectedPackageToBuy(pkg);
      setSelfCapitalPurchaseResult(quoteOutcome);
      return;
    }

    const {
      account: templateChallengeAccount,
      deductedAmount,
      basePrice,
      dailyAddonFee,
      payoutCycle,
      promoCode: appliedPromoCode,
      packageName,
    } = quoteOutcome;
    const resolvedPayoutCycle: 'daily' | 'weekly' =
      payoutCycle || (unlockDailyFlag ? 'daily' : 'weekly');

    purchaseInFlightRef.current = true;
    setPurchasePersistenceError(null);
    setPurchaseErrorToast(null);

    try {
      const effectiveOwnerId = ownerId;
      const effectiveOwnerEmail = ownerEmail;

      // Authoritative atomic Neon PostgreSQL transaction:
      // 1. Lock & verify active `self_capital` account in `trading_accounts` (`FOR UPDATE`).
      // 2. Deduct purchase price, insert new `live_funded` account (min 30s, no martingale, no hedging).
      // 3. Record `funded_purchase` ledger entry in `wallet_transactions` & 10%/5%/8% affiliate commissions.
      const dbPurchase = await apiPurchaseChallengeFromSelfCapital({
        userId: effectiveOwnerId,
        email: effectiveOwnerEmail,
        fullName: currentProf.fullName,
        accountId: activeSelfAccount?.id,
        tier: pkg.tier,
        tierName: pkg.name || pkg.tierName || packageName,
        size: pkg.size,
        price: deductedAmount,
        final_price: deductedAmount,
        promoCode: appliedPromoCode || activePromoCode,
        dailyWithdrawalsUnlocked: unlockDailyFlag,
        daily_withdrawal_addon: unlockDailyFlag,
        payout_cycle: resolvedPayoutCycle,
        referralCode: currentProf.referredBy || getStoredReferralCode(),
      });

      const remainingSelfCapital =
        typeof dbPurchase.remainingSelfBalance === 'number'
          ? dbPurchase.remainingSelfBalance
          : Math.max(0, liveSelfBalance - deductedAmount);

      if (!dbPurchase.ok) {
        console.error('[BFT Start Now] Neon purchase failed:', {
          code: dbPurchase.code,
          error: dbPurchase.error,
          userId: effectiveOwnerId,
          accountSize: pkg.size,
          paidAmount: deductedAmount,
        });
        // Re-sync live balance immediately from Neon so UI reflects exact server state
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('bft-balance-sync-requested'));
        }
        if (dbPurchase.code === 'INSUFFICIENT_ACCOUNT_BALANCE') {
          const srvAvailable = Number(
            dbPurchase.currentBalance ?? dbPurchase.availableBalance ?? liveSelfBalance
          );
          const srvRequired = Number(dbPurchase.requiredAmount ?? deductedAmount);
          const srvShortfall = Number(
            dbPurchase.shortfallAmount ?? Math.max(0, srvRequired - srvAvailable)
          );
          const errMsg =
            dbPurchase.error ||
            `Insufficient Self-Capital balance ($${srvAvailable.toFixed(2)}). Required: $${srvRequired.toFixed(2)}.`;
          setSelectedPackageToBuy(pkg);
          setSelfCapitalPurchaseResult({
            ok: false,
            code: 'INSUFFICIENT_ACCOUNT_BALANCE',
            error: errMsg,
            message: errMsg,
            packageName: pkg.name || packageName,
            packageSize: pkg.size,
            basePrice,
            dailyAddonFee,
            finalPrice: srvRequired,
            dailyWithdrawalAddon: unlockDailyFlag,
            payoutCycle: resolvedPayoutCycle,
            promoCode: appliedPromoCode || activePromoCode,
            availableBalance: srvAvailable,
            requiredAmount: srvRequired,
            shortfallAmount: srvShortfall,
          });
        } else {
          setPurchaseErrorToast(
            dbPurchase.error ||
              'Could not complete Live Funded account purchase. Your Self-Capital balance was not changed.'
          );
        }
        return;
      }

      const srvSelfBalance =
        typeof dbPurchase.remainingSelfBalance === 'number'
          ? dbPurchase.remainingSelfBalance
          : remainingSelfCapital;
      const srvAccount = dbPurchase.account || {};
      const finalDailyUnlocked = Boolean(
        dbPurchase.dailyWithdrawalAddon ??
          dbPurchase.daily_withdrawal_addon ??
          srvAccount.dailyWithdrawalsUnlocked ??
          unlockDailyFlag
      );
      const finalPayoutCycle: 'daily' | 'weekly' =
        dbPurchase.payoutCycle === 'daily' || dbPurchase.payout_cycle === 'daily' || finalDailyUnlocked
          ? 'daily'
          : 'weekly';
      const finalDeductedAmount =
        typeof dbPurchase.finalPrice === 'number'
          ? dbPurchase.finalPrice
          : typeof dbPurchase.deductedAmount === 'number'
          ? dbPurchase.deductedAmount
          : deductedAmount;
      const activatedAccount: TradingAccount = {
        ...templateChallengeAccount,
        ...srvAccount,
        id: String(srvAccount.id || templateChallengeAccount.id),
        fundedAccountId: String(srvAccount.id || templateChallengeAccount.id),
        ownerId: String(dbPurchase.user?.id || effectiveOwnerId),
        ownerEmail: effectiveOwnerEmail,
        dailyWithdrawalsUnlocked: finalDailyUnlocked,
        withdrawalFrequency: finalDailyUnlocked ? 'DAILY' : 'WEEKLY',
        sourceTable: 'funded_accounts',
      };

      recordDirectBalanceCommit('self_balance', srvSelfBalance);

      const nextProfile: UserProfile = {
        ...currentProf,
        ...(dbPurchase.user && typeof dbPurchase.user === 'object' ? dbPurchase.user : {}),
        id: String(dbPurchase.user?.id || effectiveOwnerId),
        email: effectiveOwnerEmail,
        selfBalance: srvSelfBalance,
        self_capital_balance: srvSelfBalance,
        activeAccountId: activatedAccount.id,
        isLoggedIn: true,
      };
      userProfileRef.current = nextProfile;
      setUserProfile(nextProfile);
      saveProfile(nextProfile);
      broadcastSyncEvent('PROFILE_UPDATED', nextProfile);

      if (Array.isArray(dbPurchase.accounts) && dbPurchase.accounts.length > 0) {
        const nextList = dbPurchase.accounts.map((acc: TradingAccount) =>
          acc.id === activatedAccount.id ? { ...acc, ...activatedAccount } : acc
        );
        if (!nextList.some((acc: TradingAccount) => acc.id === activatedAccount.id)) {
          nextList.push(activatedAccount);
        }
        saveAccounts(nextList);
        setAccounts(nextList);
      } else {
        setAccounts((prev) => {
          let hasPersonal = false;
          const updatedExisting = prev.map((acc) => {
            if (isPersonalLiveAccount(acc)) {
              hasPersonal = true;
              return {
                ...acc,
                currentBalance: srvSelfBalance,
                equity: srvSelfBalance,
                startingDayEquity: srvSelfBalance,
              };
            }
            return acc;
          });
          if (!hasPersonal) {
            updatedExisting.push(
              createDefaultPersonalLiveAccount(nextProfile.id, effectiveOwnerEmail, srvSelfBalance)
            );
          }
          const nextList = applyFundedAccountRealtimeEvent(
            updatedExisting,
            'INSERT',
            activatedAccount
          );
          saveAccounts(nextList);
          return nextList;
        });
      }

      setActiveAccountId(activatedAccount.id);
      saveActiveAccountId(activatedAccount.id);
      setProtectedRouteNotice(null);

      const nowIso = new Date().toISOString();
      const purchaseRecord: NormalizedPurchaseRecord = {
        id: String(dbPurchase.walletTransaction?.id || `PUR-${Date.now().toString(36).toUpperCase()}`),
        user_id: nextProfile.id,
        account_id: activatedAccount.id,
        package_id: `challenge_funded_challenge_${pkg.size}`,
        package_name: packageName,
        package_sku: `challenge_funded_challenge_${pkg.size}`,
        amount: deductedAmount,
        package_amount: deductedAmount,
        account_type: 'challenge',
        status: 'active',
        tx_hash: String(dbPurchase.walletTransaction?.tx_hash || `SELF_CAPITAL_${Date.now()}`),
        created_at: nowIso,
      };
      handlePurchaseRecorded(purchaseRecord);

      setSelectedPackageToBuy(pkg);
      setSelfCapitalPurchaseResult({
        ...quoteOutcome,
        deductedAmount: finalDeductedAmount,
        basePrice: typeof dbPurchase.basePrice === 'number' ? dbPurchase.basePrice : basePrice,
        dailyAddonFee: typeof dbPurchase.dailyAddonFee === 'number' ? dbPurchase.dailyAddonFee : dailyAddonFee,
        finalPrice: finalDeductedAmount,
        dailyWithdrawalAddon: finalDailyUnlocked,
        payoutCycle: finalPayoutCycle,
        remainingSelfCapital: srvSelfBalance,
        account: activatedAccount,
      });
    } catch (err: any) {
      const msg = `Failed to complete Direct Live Funded purchase: ${
        err?.message || 'Unexpected error'
      }. Your Self Capital balance was not changed.`;
      console.error('[BFT Start Now] Unexpected purchase exception:', err);
      setPurchaseErrorToast(msg);
    } finally {
      purchaseInFlightRef.current = false;
    }
  };

  const handleOpenAuthModal = (mode: 'login' | 'register') => {
    setAuthModalMode(mode);
    setIsAuthModalOpen(true);
  };

  const handleNavigateTab = (tabId: string, options?: { accountId?: string }) => {
    const routeCheck = resolveTargetRoute(tabId, Boolean(userProfile?.isLoggedIn));
    if (!routeCheck.allowed) {
      setProtectedRouteNotice(routeCheck.securityNotice || 'Authentication required to access this portal.');
      setCurrentTab('home');
      setAuthModalMode('login');
      setIsAuthModalOpen(true);
      window.history.replaceState(null, '', '/');
      return;
    }
    setProtectedRouteNotice(null);

    const explicitAccId = options?.accountId ? String(options.accountId).trim() : '';
    if (explicitAccId) {
      setActiveAccountId(explicitAccId);
      saveActiveAccountId(explicitAccId);
      setUrlRequestedAccountId(explicitAccId);
    } else if (tabId !== 'terminal') {
      setUrlRequestedAccountId(null);
    }

    if (tabId === 'profile' || tabId === 'kyc' || tabId === 'security') {
      const normalizedSubTab = tabId === 'security' ? 'profile' : tabId;
      setDashboardSubTab(normalizedSubTab);
      setCurrentTab('dashboard');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('bft-select-dashboard-subtab', { detail: { subTab: normalizedSubTab } })
        );
        const path = `/${normalizedSubTab}`;
        if (window.location.pathname + window.location.search !== path) {
          window.history.pushState(null, '', path);
        }
      }
      return;
    }

    if (tabId === 'dashboard') {
      setDashboardSubTab('accounts');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('bft-select-dashboard-subtab', { detail: { subTab: 'accounts' } })
        );
      }
    }

    setCurrentTab(tabId);

    // Synchronize URL path (and ?accountId= query parameter for Trading Terminal)
    if (tabId === 'terminal') {
      const targetAccForUrl =
        explicitAccId ||
        urlRequestedAccountId ||
        (activeAccountId && activeAccountId !== 'BFT-DEMO-001' ? activeAccountId : '');
      const terminalPath = buildTerminalUrlWithAccountId(targetAccForUrl || undefined);
      if (window.location.pathname + window.location.search !== terminalPath) {
        window.history.pushState(null, '', terminalPath);
      }
    } else {
      const path = tabId === 'home' ? '/' : `/${tabId}`;
      if (window.location.pathname + window.location.search !== path) {
        window.history.pushState(null, '', path);
      }
    }
  };

  // Initial URL-to-Tab Routing Synchronization (including ?accountId=...)
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const urlAccId = parseAccountIdFromSearch(window.location.search);
    if (urlAccId) {
      setUrlRequestedAccountId(urlAccId);
      setActiveAccountId(urlAccId);
      saveActiveAccountId(urlAccId);
    }
    const rawPath = window.location.pathname.replace(/^\//, '');
    let path =
      urlParams.get('tab') ||
      (urlParams.get('autostart') === '1' ? 'terminal' : rawPath || (userProfile.isLoggedIn ? 'terminal' : 'home'));
    if (userProfile.isLoggedIn && path === 'home') {
      path = 'terminal';
    }
    const validTabs = ['home', 'terminal', 'rules', 'affiliate', 'withdrawals', 'dashboard', 'faq', 'pricing', 'profile', 'kyc', 'security'];
    if (validTabs.includes(path) && (path !== currentTab || ['profile', 'kyc', 'security'].includes(path) || Boolean(urlAccId))) {
      handleNavigateTab(path, urlAccId ? { accountId: urlAccId } : undefined);
    }

    const handlePopState = () => {
      const poppedRaw = window.location.pathname.replace(/^\//, '') || (userProfileRef.current?.isLoggedIn ? 'terminal' : 'home');
      const p = userProfileRef.current?.isLoggedIn && poppedRaw === 'home' ? 'terminal' : poppedRaw;
      const poppedAccId = parseAccountIdFromSearch(window.location.search);
      if (poppedAccId) {
        setUrlRequestedAccountId(poppedAccId);
        setActiveAccountId(poppedAccId);
        saveActiveAccountId(poppedAccId);
      } else {
        setUrlRequestedAccountId(null);
      }
      if (p === 'profile' || p === 'kyc' || p === 'security') {
        setDashboardSubTab(p === 'security' ? 'profile' : p);
        setCurrentTab('dashboard');
      } else if (validTabs.includes(p)) {
        if (p === 'dashboard') setDashboardSubTab('accounts');
        setCurrentTab(p);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [userProfile.isLoggedIn]);

  // Route protection & authenticated landing guard:
  // Unauthenticated users cannot access protected routes; logged-in users bypass the public landing page straight to Trading Chart.
  useEffect(() => {
    if (isRouteProtected(currentTab) && !userProfile.isLoggedIn) {
      const routeCheck = resolveTargetRoute(currentTab, false);
      setProtectedRouteNotice(routeCheck.securityNotice || 'Authentication required to access this portal.');
      setCurrentTab('home');
      setAuthModalMode('login');
      setIsAuthModalOpen(true);
      return;
    }
    if (userProfile.isLoggedIn && currentTab === 'home') {
      setCurrentTab('terminal');
      if (typeof window !== 'undefined' && window.location.pathname === '/') {
        window.history.replaceState(null, '', '/terminal');
      }
    }
  }, [currentTab, userProfile.isLoggedIn]);

  const handleLogout = async () => {
    authSessionEpochRef.current += 1;
    isLoggingOutRef.current = true;

    const loggedOut = createLoggedOutProfile();
    userProfileRef.current = loggedOut;
    setUserProfile(loggedOut);
    setAccounts([]);
    setActiveAccountId('');
    setWithdrawals([]);
    setPurchases([]);
    setTrades([]);
    setIsProfileHydrating(false);
    setProtectedRouteNotice(null);
    setIsAuthModalOpen(false);
    setCurrentTab('home');
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.replaceState(null, '', '/');
    }

    try {
      await apiLogout();
    } finally {
      clearAuthSession();
      broadcastSyncEvent('PROFILE_UPDATED', loggedOut);
      isLoggingOutRef.current = false;
    }
  };

  const handleAccountDeleted = () => {
    authSessionEpochRef.current += 1;
    isLoggingOutRef.current = true;
    const loggedOut = createLoggedOutProfile();
    userProfileRef.current = loggedOut;
    setUserProfile(loggedOut);
    setAccounts([]);
    setActiveAccountId('');
    setWithdrawals([]);
    setPurchases([]);
    setTrades([]);
    setIsProfileHydrating(false);
    clearAuthSession();
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {
      // storage unavailable
    }
    setProtectedRouteNotice('Your account has been permanently deleted.');
    setCurrentTab('home');
    setIsAuthModalOpen(true);
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.replaceState(null, '', '/');
    }
    broadcastSyncEvent('PROFILE_UPDATED', loggedOut);
    isLoggingOutRef.current = false;
  };

  const baseOwnedAccounts = filterAccountsForUser(accounts, userProfile);
  const userAccounts: TradingAccount[] = React.useMemo(() => {
    if (!userProfile?.isLoggedIn) return [];
    
    // Keep server trading_accounts (`currentBalance`) authoritative for Personal Live accounts;
    // only fall back to userProfile.selfBalance when the account row lacks a numeric balance.
    const list = baseOwnedAccounts.map((acc) => {
      if (isPersonalLiveAccount(acc)) {
        const authSelfBal =
          typeof acc.currentBalance === 'number' && Number.isFinite(acc.currentBalance)
            ? acc.currentBalance
            : userProfile.selfBalance ?? 0;
        return {
          ...acc,
          currentBalance: authSelfBal,
          equity: authSelfBal,
          dailyLossLimitPercent: 0,
          maxOverallLossPercent: 0,
          profitTargetPercent: 0,
        };
      }
      if (isDemoAccount(acc) && userProfile.demoBalance !== undefined) {
        return {
          ...acc,
          currentBalance: userProfile.demoBalance,
          equity: userProfile.demoBalance,
        };
      }
      return acc.sourceTable === 'funded_accounts' ? acc : sanitizeAccountForAntiBreach(acc);
    });

    // Ensure every authenticated user has a Personal Live (Self-Funded) account alongside Prop accounts
    if (!list.some((a) => isPersonalLiveAccount(a))) {
      const initialBal = userProfile.selfBalance !== undefined 
        ? userProfile.selfBalance 
        : 0;

      const defaultPersonal = createDefaultPersonalLiveAccount(
        userProfile.id || 'usr_bft_001',
        userProfile.email || 'trader@binaryfunded.com',
        initialBal
      );
      list.push(defaultPersonal);
    }

    // Ensure every authenticated user also has a Demo Practice account for effortless switching
    if (!list.some((a) => isDemoAccount(a))) {
      const today = new Date().toISOString().split('T')[0];
      const initialDemoBal = userProfile.demoBalance !== undefined ? userProfile.demoBalance : 10000;
      
      list.push({
        id: 'BFT-DEMO-001',
        ownerId: userProfile.id,
        ownerEmail: userProfile.email,
        loginId: 'BFT-DEMO-001',
        passwordHash: 'DemoPractice',
        tier: 'demo',
        tierName: 'Demo Practice Balance',
        accountCategory: 'demo',
        depositedCapital: 0,
        size: 10000,
        initialBalance: 10000,
        currentBalance: initialDemoBal,
        startingDayEquity: initialDemoBal,
        equity: initialDemoBal,
        dailyLossLimitPercent: 0,
        maxOverallLossPercent: 0,
        maxRiskPerTradePercent: 100,
        status: 'active',
        createdDate: today,
        lastActiveDate: today,
        phase: 'demo',
        tradingDaysCompleted: 0,
        tradesCount: 0,
        winRate: 0,
      });
    }

    return list;
  }, [baseOwnedAccounts, userProfile.isLoggedIn, userProfile.id, userProfile.email, userProfile.selfBalance, userProfile.demoBalance, userProfile.fundedBalance]);

  const explicitTerminalAccountId =
    currentTab === 'terminal'
      ? urlRequestedAccountId || (isExplicitNonDemoAccountId(activeAccountId) ? activeAccountId : '')
      : '';

  // Resolve an explicitly requested terminal ?accountId= directly from Supabase / backend if not yet loaded locally
  useEffect(() => {
    if (currentTab !== 'terminal' || !userProfile?.isLoggedIn) {
      setIsResolvingUrlAccount(false);
      return;
    }
    const targetId = String(explicitTerminalAccountId || '').trim();
    if (!targetId || !isExplicitNonDemoAccountId(targetId)) {
      setIsResolvingUrlAccount(false);
      return;
    }

    const existing = findMatchingAccount(userAccounts, targetId);
    if (existing) {
      const localWallets = readLocalFundedWallets();
      if (!isSingleAccountEligible(existing, localWallets)) {
        const fallbackAcc = resolveFallbackActiveAccount(userAccounts, null, localWallets);
        const nextId = fallbackAcc?.id || 'BFT-DEMO-001';
        activeAccountIdRef.current = nextId;
        setActiveAccountId(nextId);
        saveActiveAccountId(nextId);
        setUrlRequestedAccountId(nextId);
        if (typeof window !== 'undefined' && window.location.pathname.includes('/terminal')) {
          const nextUrl = buildTerminalUrlWithAccountId(nextId, window.location.search);
          if (window.location.pathname + window.location.search !== nextUrl) {
            window.history.replaceState(null, '', nextUrl);
          }
        }
        setIsResolvingUrlAccount(false);
        return;
      }
      if (activeAccountId !== existing.id) {
        activeAccountIdRef.current = existing.id;
        setActiveAccountId(existing.id);
        saveActiveAccountId(existing.id);
      }
      setIsResolvingUrlAccount(false);
      return;
    }

    let isCancelled = false;
    setIsResolvingUrlAccount(true);
    fetchAccountByIdFromDatabase(targetId, {
      userId: userProfile.id,
      userEmail: userProfile.email,
    })
      .then((fetchedAcc) => {
        if (isCancelled || !fetchedAcc) return;
        const owned: TradingAccount = {
          ...fetchedAcc,
          ownerId: fetchedAcc.ownerId || userProfile.id,
          ownerEmail: fetchedAcc.ownerEmail || userProfile.email,
        };
        const localWallets = readLocalFundedWallets();
        if (!isSingleAccountEligible(owned, localWallets)) {
          const fallbackAcc = resolveFallbackActiveAccount(userAccounts, null, localWallets);
          const nextId = fallbackAcc?.id || 'BFT-DEMO-001';
          activeAccountIdRef.current = nextId;
          setActiveAccountId(nextId);
          saveActiveAccountId(nextId);
          setUrlRequestedAccountId(nextId);
          if (typeof window !== 'undefined' && window.location.pathname.includes('/terminal')) {
            const nextUrl = buildTerminalUrlWithAccountId(nextId, window.location.search);
            if (window.location.pathname + window.location.search !== nextUrl) {
              window.history.replaceState(null, '', nextUrl);
            }
          }
          return;
        }
        setAccounts((prev) => {
          const idx = prev.findIndex(
            (a) =>
              a.id === owned.id ||
              (owned.supabaseAccountId && a.supabaseAccountId === owned.supabaseAccountId)
          );
          const next = idx >= 0 ? prev.map((a, i) => (i === idx ? { ...a, ...owned } : a)) : [owned, ...prev];
          saveAccounts(next);
          return next;
        });
        activeAccountIdRef.current = owned.id;
        setActiveAccountId(owned.id);
        saveActiveAccountId(owned.id);
      })
      .catch(() => {})
      .finally(() => {
        if (!isCancelled) {
          setIsResolvingUrlAccount(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [currentTab, explicitTerminalAccountId, userProfile?.isLoggedIn, userProfile?.id, userProfile?.email, userAccounts, activeAccountId]);

  const activeAccount = React.useMemo(
    () =>
      resolveActiveTradingAccount(
        userAccounts,
        explicitTerminalAccountId || activeAccountId,
        userProfile,
        {
          strictMatch:
            currentTab === 'terminal' &&
            Boolean(explicitTerminalAccountId) &&
            isExplicitNonDemoAccountId(explicitTerminalAccountId),
          wallets: readLocalFundedWallets(),
        }
      ),
    [userAccounts, explicitTerminalAccountId, activeAccountId, userProfile, currentTab]
  );

  // Compact Funded Rules popup: trigger every time the active account transitions into an active Funded account.
  const [isFundedRulesPopupOpen, setIsFundedRulesPopupOpen] = useState(false);
  const lastObservedFundedRulesAccountIdRef = useRef<string | null>(null);
  const handleCloseFundedRulesPopup = useCallback(() => {
    setIsFundedRulesPopupOpen(false);
  }, []);

  useEffect(() => {
    const isAuthenticated = Boolean(userProfile?.isLoggedIn);
    const transition = evaluateFundedRulesTransition({
      isAuthenticated,
      previousAccountId: lastObservedFundedRulesAccountIdRef.current,
      nextAccount: activeAccount || null,
    });
    lastObservedFundedRulesAccountIdRef.current = transition.nextObservedAccountId;
    if (!isAuthenticated) {
      setIsFundedRulesPopupOpen(false);
    } else if (transition.shouldOpen) {
      setIsFundedRulesPopupOpen(true);
    } else if (
      activeAccount &&
      lastObservedFundedRulesAccountIdRef.current === String(activeAccount.id) &&
      activeAccount.status === 'breached'
    ) {
      setIsFundedRulesPopupOpen(false);
    }
  }, [activeAccount, userProfile?.isLoggedIn]);

  // Reactive guard: if the currently selected activeAccountId ever resolves to a breached/inactive funded account,
  // auto-fallback to an eligible funded / self-capital / demo account immediately.
  useEffect(() => {
    const localWallets = readLocalFundedWallets();
    const matched = findMatchingAccount(userAccounts, activeAccountId);
    if (matched && !isSingleAccountEligible(matched, localWallets)) {
      const fallback = resolveFallbackActiveAccount(userAccounts, null, localWallets);
      const nextId = fallback?.id || 'BFT-DEMO-001';
      if (nextId !== activeAccountId) {
        activeAccountIdRef.current = nextId;
        setActiveAccountId(nextId);
        saveActiveAccountId(nextId);
        setUrlRequestedAccountId(nextId);
        if (currentTab === 'terminal' && typeof window !== 'undefined') {
          const nextUrl = buildTerminalUrlWithAccountId(nextId, window.location.search);
          if (window.location.pathname + window.location.search !== nextUrl) {
            window.history.replaceState(null, '', nextUrl);
          }
        }
      }
    }
  }, [userAccounts, activeAccountId, currentTab]);

  const activeTerminalTrades = React.useMemo(
    () => filterTradesForActiveAccount(trades, activeAccount),
    [trades, activeAccount]
  );

  return (
    <div className="min-h-screen bg-[#090b0f] text-white flex flex-col selection:bg-[#00c864] selection:text-[#07110b] w-full max-w-[100vw] overflow-x-hidden relative">
      {/* Top Header (Hidden on mobile when inside healthy full-screen Trading Terminal; kept visible on fallback) */}
      <div className={currentTab === 'terminal' && !terminalPanelHasError ? 'hidden md:block' : 'block'}>
        <Header
          currentTab={currentTab}
          setCurrentTab={handleNavigateTab}
          accounts={userAccounts}
          activeAccount={activeAccount}
          onSelectAccount={handleSelectAccount}
          onUpdateProfile={handleUpdateProfile}
          onUpdateAccount={handleUpdateSingleAccount}
          userProfile={userProfile}
          activePromoCode={activePromoCode}
          onSelectPromoCode={setActivePromoCode}
          onOpenWithdrawalModal={() => handleNavigateTab('withdrawals')}
          onOpenDepositModal={() => setIsDepositModalOpen(true)}
          onOpenAuthModal={handleOpenAuthModal}
          onLogout={handleLogout}
          onOpenChallengeModal={handleNavigateToPricingSection}
          onOpenAdminDashboard={() => setIsAdminDashboardOpen(true)}
          onOpenGitHubSync={() => setIsGitHubSyncOpen(true)}
          trades={trades}
        />
      </div>

      {/* Security Protected Route Notice Banner */}
      {protectedRouteNotice && (
        <div className="bg-[#111827] border-b border-white/[0.08] px-4 py-2.5 flex items-center justify-between text-xs text-slate-200">
          <div className="flex flex-wrap items-center gap-3 max-w-5xl mx-auto flex-1 justify-center">
            <ShieldAlert className="w-4 h-4 text-[#0066ff] shrink-0" />
            <span className="font-medium font-sans">
              <strong className="text-white uppercase tracking-wider mr-1">Protected Area:</strong>
              {protectedRouteNotice}
            </span>
            <button
              onClick={() => handleOpenAuthModal('login')}
              className="px-3 py-1 rounded-lg bg-[#0066ff] hover:bg-[#1a75ff] text-white font-bold text-xs flex items-center gap-1 cursor-pointer transition-colors"
            >
              <LogIn className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>Sign In</span>
            </button>
          </div>
          <button
            onClick={() => setProtectedRouteNotice(null)}
            className="p-1 hover:bg-white/10 rounded text-[#9ca3af] hover:text-white transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main View Switcher */}
      <main className="flex-1 w-full max-w-full overflow-x-hidden">
        {currentTab === 'home' && !userProfile?.isLoggedIn && (
          <div>
            {!directBannerDismissed && (
              <DirectAccountEntryBanner
                onDismiss={() => setDirectBannerDismissed(true)}
                onClaimDirectAccount={() => {
                  const el = document.getElementById('pricing');
                  if (el) el.scrollIntoView({ behavior: 'smooth' });
                }}
              />
            )}
            <HeroBanner
              activePromoCode={activePromoCode}
              onSelectPromoCode={setActivePromoCode}
              onSelectTier={() => {
                const el = document.getElementById('pricing');
                if (el) el.scrollIntoView({ behavior: 'smooth' });
              }}
              onOpenTerminal={() => handleNavigateTab('terminal')}
              onOpenWithdrawals={() => handleNavigateTab('withdrawals')}
              onOpenAuthModal={handleOpenAuthModal}
              isLoggedIn={Boolean(userProfile?.isLoggedIn)}
            />
            <ThreeMinWithdrawalShowcase />
            <YouthChoiceShowcase />
            <PricingTiers
              activePromoCode={activePromoCode}
              onSelectPromoCode={setActivePromoCode}
              onSelectPackage={(pkg, unlockDaily) => handleStartNowPackage(pkg, unlockDaily)}
              onOpenRules={() => setCurrentTab('rules')}
            />
            <RegulatedBrokerBanner />
            <TradingRules />
            <FAQSection />
            <React.Suspense fallback={null}>
              <LandingAiChatWidget />
            </React.Suspense>
          </div>
        )}

        {currentTab === 'pricing' && (
          <div>
            <PricingTiers
              activePromoCode={activePromoCode}
              onSelectPromoCode={setActivePromoCode}
              onSelectPackage={(pkg, unlockDaily) => handleStartNowPackage(pkg, unlockDaily)}
              onOpenRules={() => handleNavigateTab('rules')}
            />
            <RegulatedBrokerBanner />
            <TradingRules />
          </div>
        )}

        {currentTab === 'faq' && <FAQSection />}

        {currentTab === 'terminal' && (
          <ScopedErrorBoundary
            scope="Trading Terminal"
            resetKeys={[activeAccountId, userProfile?.id, terminalRetryKey]}
            onRetry={handleRetryTerminal}
            onErrorStateChange={setTerminalPanelHasError}
            showDiagnosticDetails={true}
            diagnosticContext={{
              accountMode: activeAccount?.accountType || activeAccount?.tier || 'unknown',
              timezone: userProfile?.timezone || getActiveUserTimezone(),
            }}
            fallbackClassName="min-h-[calc(100dvh-64px)] md:min-h-[calc(100vh-98px)]"
          >
            <TradingTerminal
              key={`terminal-${terminalRetryKey}`}
              account={activeAccount || null}
              accounts={Array.isArray(userAccounts) ? userAccounts : []}
              requestedAccountId={explicitTerminalAccountId || null}
              isResolvingAccount={isResolvingUrlAccount}
              onSelectAccount={handleSelectAccount}
              onUpdateAccount={handleUpdateSingleAccount}
              trades={Array.isArray(activeTerminalTrades) ? activeTerminalTrades : []}
              onAddTrade={handleAddTrade}
              onUpdateTrade={handleUpdateTrade}
              onSyncTrades={handleSyncIncomingTrades}
              onOpenWithdrawalModal={() => setIsWithdrawalModalOpen(true)}
              onOpenDepositModal={() => setIsDepositModalOpen(true)}
              onOpenChallengeModal={handleNavigateToPricingSection}
              onNavigateTab={handleNavigateTab}
              userProfile={userProfile}
              onUpdateProfile={handleUpdateProfile}
              onPassChallengePhase={handlePassChallengePhase}
              onNavigateToPricing={handleNavigateToPricingSection}
            />
          </ScopedErrorBoundary>
        )}

        {currentTab === 'rules' && <TradingRules />}

        {currentTab === 'withdrawals' && (
          <div className="py-4 sm:py-8 max-w-6xl mx-auto px-2 sm:px-6 lg:px-8">
            <ScopedErrorBoundary scope="Withdrawals" resetKeys={[activeAccountId, userProfile?.id]}>
              <WithdrawalModal
                account={activeAccount || null}
                accounts={Array.isArray(userAccounts) ? userAccounts : []}
                onSelectAccount={handleSelectAccount}
                onClose={() => handleNavigateTab('dashboard')}
                onUpdateAccount={handleUpdateSingleAccount}
                withdrawals={Array.isArray(withdrawals) ? withdrawals : []}
                purchases={Array.isArray(purchases) ? purchases : []}
                onAddWithdrawal={handleAddWithdrawal}
                onUpdateWithdrawal={handleUpdateWithdrawal}
                onWithdrawalCommissionTriggered={handleWithdrawalCommission}
                inlineMode={true}
                userProfile={userProfile}
                onUpdateProfile={handleUpdateProfile}
                onNavigateToKyc={() => handleNavigateTab('kyc')}
                onOpenChallengeModal={handleNavigateToPricingSection}
                onOpenDepositModal={() => setIsDepositModalOpen(true)}
                onNavigateTab={handleNavigateTab}
                trades={Array.isArray(trades) ? trades : []}
              />
            </ScopedErrorBoundary>
          </div>
        )}

        {(currentTab === 'dashboard' || currentTab === 'affiliate') && (
          <ScopedErrorBoundary
            scope="Dashboard"
            resetKeys={[currentTab, dashboardSubTab, userProfile?.id]}
          >
            <UserDashboard
              userProfile={userProfile}
              onUpdateProfile={handleUpdateProfile}
              accounts={Array.isArray(userAccounts) ? userAccounts : []}
              activeAccountId={activeAccountId}
              onUpdateAccount={handleUpdateSingleAccount}
              trades={Array.isArray(trades) ? trades : []}
              referrals={Array.isArray(affiliateReferrals) ? affiliateReferrals : []}
              payouts={Array.isArray(affiliatePayouts) ? affiliatePayouts : []}
              purchases={Array.isArray(purchases) ? purchases : []}
              onAddPayout={handleAddAffiliatePayout}
              onSelectAccount={handleSelectAccount}
              onOpenTerminal={(accountId?: string) =>
                handleNavigateTab('terminal', accountId ? { accountId } : undefined)
              }
              onOpenChallengeModal={handleNavigateToPricingSection}
              onOpenWithdrawalModal={() => handleNavigateTab('withdrawals')}
              onOpenRules={() => handleNavigateTab('rules')}
              onNavigateToPricing={handleNavigateToPricingSection}
              onPassChallengePhase={handlePassChallengePhase}
              onOpenPassedCertificate={(acc: TradingAccount) => {
                const linkedRealFunded = userAccounts.find(
                  (a) =>
                    a.sourceChallengeAccountId === acc.id &&
                    (a.account_tier === 'REAL_FUNDED' || a.isRealFunded || a.is_real_funded)
                );
                setPassedCertificateRecord(
                  buildPassedCertificateRecord(acc, userProfile, linkedRealFunded?.id)
                );
              }}
              initialTab={currentTab === 'affiliate' ? 'affiliate' : dashboardSubTab}
              onLogout={handleLogout}
              onAccountDeleted={handleAccountDeleted}
              onOpenAdminDashboard={() => setIsAdminDashboardOpen(true)}
              isProfileLoading={isProfileHydrating}
              lastSyncedAt={lastSyncedAt}
              syncStatus={syncStatus}
            />
          </ScopedErrorBoundary>
        )}
      </main>

      {/* Modals */}
      <PassedChallengeCertificateModal
        isOpen={Boolean(passedCertificateRecord)}
        record={passedCertificateRecord}
        onClose={() => setPassedCertificateRecord(null)}
        onOpenRealFundedAccount={(rfId) => {
          handleSelectAccount(rfId);
          setDashboardSubTab('accounts');
          handleNavigateTab('dashboard', { accountId: rfId });
        }}
      />

      {selfCapitalPurchaseResult && (
        <PaymentModal
          packageToBuy={selectedPackageToBuy}
          purchaseResult={selfCapitalPurchaseResult}
          persistenceError={purchasePersistenceError}
          userProfile={userProfile}
          activePromoCode={activePromoCode}
          initialDailyWithdrawals={dailyWithdrawalsAddOn}
          applyBreachDiscount={false}
          onClose={() => {
            setSelectedPackageToBuy(null);
            setSelfCapitalPurchaseResult(null);
            setPurchasePersistenceError(null);
          }}
          onOpenDepositModal={() => {
            setSelectedPackageToBuy(null);
            setSelfCapitalPurchaseResult(null);
            setPurchasePersistenceError(null);
            setIsDepositModalOpen(true);
          }}
          onOpenTerminal={(accId) => {
            setSelectedPackageToBuy(null);
            setSelfCapitalPurchaseResult(null);
            setPurchasePersistenceError(null);
            if (accId) {
              handleSelectAccount(accId);
            }
            handleNavigateTab('terminal', accId ? { accountId: accId } : undefined);
          }}
          onOpenDashboard={(accId) => {
            setSelectedPackageToBuy(null);
            setSelfCapitalPurchaseResult(null);
            setPurchasePersistenceError(null);
            if (accId) {
              handleSelectAccount(accId);
            }
            setDashboardSubTab('accounts');
            handleNavigateTab('dashboard', accId ? { accountId: accId } : undefined);
          }}
          onSuccess={handleNewAccountPurchased}
          onPurchaseRecorded={handlePurchaseRecorded}
          onCommissionsProcessed={handleProcessCommissions}
        />
      )}

      {purchaseErrorToast && !selfCapitalPurchaseResult && (
        <div
          role="alert"
          data-testid="funded-purchase-error-toast"
          className="fixed bottom-4 right-4 z-[70] max-w-md rounded-xl bg-[#111827] border border-red-500/45 shadow-[0_14px_40px_rgba(0,0,0,0.75)] p-3.5 flex items-start gap-2.5 text-xs text-red-100"
        >
          <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="font-bold text-red-300">Purchase Failed — Balance Protected</div>
            <div className="text-red-100/90 break-words leading-relaxed">
              {purchaseErrorToast}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPurchaseErrorToast(null)}
            aria-label="Dismiss purchase error toast"
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <DirectDepositModal
        isOpen={isDepositModalOpen}
        onClose={() => setIsDepositModalOpen(false)}
        userProfile={userProfile}
        onUpdateProfile={handleUpdateProfile}
        activeAccount={activeAccount || null}
        accounts={userAccounts}
        onSelectAccount={handleSelectAccount}
        onCreditAccountDeposit={handleCreditAccountDeposit}
        onPurchaseRecorded={handlePurchaseRecorded}
      />

      {isWithdrawalModalOpen && currentTab !== 'withdrawals' && (
        <WithdrawalModal
          account={activeAccount || null}
          accounts={userAccounts}
          onSelectAccount={handleSelectAccount}
          onClose={() => setIsWithdrawalModalOpen(false)}
          onUpdateAccount={handleUpdateSingleAccount}
          withdrawals={withdrawals}
          onAddWithdrawal={handleAddWithdrawal}
          onUpdateWithdrawal={handleUpdateWithdrawal}
          onWithdrawalCommissionTriggered={handleWithdrawalCommission}
          userProfile={userProfile}
          onUpdateProfile={handleUpdateProfile}
          onNavigateToKyc={() => {
            setIsWithdrawalModalOpen(false);
            setCurrentTab('dashboard');
          }}
          onOpenChallengeModal={() => {
            setIsWithdrawalModalOpen(false);
            handleNavigateToPricingSection();
          }}
          onOpenDepositModal={() => {
            setIsWithdrawalModalOpen(false);
            setIsDepositModalOpen(true);
          }}
          onNavigateTab={(tab) => {
            setIsWithdrawalModalOpen(false);
            handleNavigateTab(tab);
          }}
          trades={trades}
        />
      )}

      <AuthModal
        isOpen={isAuthModalOpen}
        initialMode={authModalMode}
        initialReferralCode={activeReferralNotification}
        affiliateUsers={affiliateUsers}
        onClose={() => {
          setIsAuthModalOpen(false);
          if (userProfileRef.current.isLoggedIn) {
            requestAccountStateSync('auth_modal_close');
          }
        }}
        onAuthSuccess={({
          userId,
          email,
          fullName,
          referralCode,
          referredBy,
          rememberMe,
          isNewRegistration,
          updatedAffiliateUsers,
          serverUser,
          serverAccounts,
        }) => {
          authSessionEpochRef.current += 1;
          isLoggingOutRef.current = false;
          setIsProfileHydrating(false);
          if (updatedAffiliateUsers) {
            setAffiliateUsers(updatedAffiliateUsers);
            saveAffiliateUsers(updatedAffiliateUsers);
          }
          if (isNewRegistration) {
            clearLocalOnboardingCompleted({ userId, email });
          }
          const serverOnboardingDone = Boolean(
            serverUser?.onboarding_completed === true || serverUser?.onboardingCompleted === true
          );
          const loadedOrCreatedProfile = loadOrCreateUserProfileByEmail({
            userId,
            numericId: serverUser?.numericId,
            email,
            fullName,
            referralCode,
            referredBy: referredBy || undefined,
            rememberMe,
            isNewRegistration,
            onboardingCompleted: isNewRegistration ? false : serverOnboardingDone,
            kycStatus: serverUser?.kycStatus,
            kycDocType: serverUser?.kycDocType,
            kycDocumentNumber: serverUser?.kycDocumentNumber,
            kycFrontDocumentUrl: serverUser?.kycFrontDocumentUrl,
            kycBackDocumentUrl: serverUser?.kycBackDocumentUrl,
            kycSelfieUrl: serverUser?.kycSelfieUrl,
            kycDocumentFileName: serverUser?.kycDocumentFileName,
            kycBackDocumentFileName: serverUser?.kycBackDocumentFileName,
            kycSelfieFileName: serverUser?.kycSelfieFileName,
            kycSubmittedAt: serverUser?.kycSubmittedAt,
            kycVerifiedAt: serverUser?.kycVerifiedAt,
            kycAutoVerified: Boolean(serverUser?.kycAutoVerified ?? serverUser?.kyc_auto_verified),
            kycReviewedAt: serverUser?.kycReviewedAt,
            kycReviewedBy: serverUser?.kycReviewedBy,
            kycRejectionReason: serverUser?.kycRejectionReason,
            kycStorageProvider: serverUser?.kycStorageProvider,
            profileLocked: serverUser?.detailsConfirmed ?? serverUser?.profileLocked,
            address: serverUser?.address,
            dateOfBirth: serverUser?.dateOfBirth,
            country: serverUser?.country,
            phone: serverUser?.phone,
            telegramHandle: serverUser?.telegramHandle,
            avatarUrl: serverUser?.avatarUrl,
            selfBalance: serverUser?.selfBalance,
            demoBalance: serverUser?.demoBalance,
            fundedBalance: serverUser?.fundedBalance,
            bonusBalance: serverUser?.bonusBalance ?? serverUser?.bonus_balance,
            totalTurnoverRequired:
              serverUser?.totalTurnoverRequired ?? serverUser?.total_turnover_required,
            currentTurnover: serverUser?.currentTurnover ?? serverUser?.current_turnover,
            hasUsedBft100: serverUser?.hasUsedBft100 ?? serverUser?.has_used_bft100,
            twoFactorEnabled: serverUser ? hasTwoFactorEnabled(serverUser) : undefined,
            is2faEnabled: serverUser ? hasTwoFactorEnabled(serverUser) : undefined,
            two_fa_enabled: serverUser ? hasTwoFactorEnabled(serverUser) : undefined,
            twoFaVerifiedAt:
              serverUser?.two_fa_verified_at ?? serverUser?.twoFaVerifiedAt ?? null,
            two_fa_verified_at:
              serverUser?.two_fa_verified_at ?? serverUser?.twoFaVerifiedAt ?? null,
            updatedAt: serverUser?.updatedAt,
          });
          userProfileRef.current = loadedOrCreatedProfile;
          setUserProfile(loadedOrCreatedProfile);
          requestAccountStateSync(isNewRegistration ? 'register' : 'login');

          if (Array.isArray(serverAccounts)) {
            const mappedServerAccounts = serverAccounts.map((a) => ({
              ...a,
              ownerId: userId,
              ownerEmail: email,
            }));
            const localWallets = readLocalFundedWallets();
            const eligibleServerAccounts = filterEligibleActiveAccounts(
              mappedServerAccounts,
              localWallets
            );
            purgeBreachedOrRemovedFundedWallets(
              new Set(eligibleServerAccounts.map((acc) => String(acc.id || '')))
            );
            setAccounts(mappedServerAccounts);
            saveAccounts(mappedServerAccounts);
            const preferredLoginAcc = resolveFallbackActiveAccount(
              mappedServerAccounts,
              null,
              localWallets
            );
            if (preferredLoginAcc) {
              setActiveAccountId(preferredLoginAcc.id);
              saveActiveAccountId(preferredLoginAcc.id);
            } else {
              setActiveAccountId('');
              saveActiveAccountId('');
            }
          } else {
            const ownedAccounts = filterAccountsForUser(accounts, loadedOrCreatedProfile);
            const preferredLocalAcc = resolveFallbackActiveAccount(
              ownedAccounts,
              null,
              readLocalFundedWallets()
            );
            if (preferredLocalAcc) {
              setActiveAccountId(preferredLocalAcc.id);
              saveActiveAccountId(preferredLocalAcc.id);
            } else {
              setActiveAccountId('');
              saveActiveAccountId('');
            }
          }

          // Load user's real withdrawals from SQLite (empty for new users)
          apiGetWithdrawals()
            .then((wRes) => {
              if (wRes && wRes.ok && Array.isArray(wRes.withdrawals)) {
                const mappedW: WithdrawalRequest[] = wRes.withdrawals.map((row: any) => ({
                  id: row.id,
                  accountId: row.account_id,
                  amount: row.gross_amount,
                  withdrawalFee: row.fee_amount,
                  netReceivedAmount: row.net_payout,
                  profitSplitApplied: Math.round((row.profit_share_rate || 0.9) * 100),
                  paymentMethod: row.payment_method || 'crypto_trc20',
                  trc20Address: row.wallet_address,
                  referenceNumber: row.reference_number,
                  requestedAt: row.requested_at,
                  completedAt: row.processed_at,
                  status: row.status === 'completed' ? 'paid' : row.status,
                  txHash: row.tx_hash,
                  isDoublePayoutEligible: false,
                  timeElapsedSeconds: 92,
                }));
                setWithdrawals(mappedW);
                saveWithdrawals(mappedW);
              } else {
                setWithdrawals([]);
                saveWithdrawals([]);
              }
            })
            .catch(() => {
              setWithdrawals([]);
              saveWithdrawals([]);
            });

          setProtectedRouteNotice(null);
          setIsAuthModalOpen(false);
          setCurrentTab('terminal');
          if (typeof window !== 'undefined' && window.location.pathname === '/') {
            window.history.replaceState(null, '', '/terminal');
          }

          if (isNewRegistration || !isUserOnboardingCompleted(loadedOrCreatedProfile)) {
            setIsOnboardingTourOpen(true);
          }
        }}
      />

      {/* Compact Non-Blocking 4-Step Onboarding Tutorial (isolated so it can never crash workspace) */}
      <ScopedErrorBoundary scope="Onboarding Tutorial" compact resetKeys={[userProfile?.id, isOnboardingTourOpen]}>
        <OnboardingTourModal
          isOpen={isOnboardingTourOpen}
          onClose={() => {
            setIsOnboardingTourOpen(false);
            setIsManualTutorialOpen(false);
          }}
          userProfile={userProfile}
          onUpdateProfile={handleUpdateProfile}
          currentTab={currentTab}
          onNavigateTab={handleNavigateTab}
          onOpenDepositModal={() => setIsDepositModalOpen(true)}
        />
      </ScopedErrorBoundary>

      {/* Institutional Admin Dashboard (Protected by RBAC & Key Challenge) */}
      {isAdminDashboardOpen && (
        <ScopedErrorBoundary scope="Admin Console" resetKeys={[userProfile?.id]}>
          <AdminDashboard
            currentUser={userProfile}
            onClose={() => setIsAdminDashboardOpen(false)}
            onRefreshUserData={() => {
              if (userProfile.id) {
                apiGetMe({ userId: userProfile.id, email: userProfile.email })
                  .then((res) => {
                    if (res?.ok && res.user) {
                      setUserProfile((prev) => ({
                        ...prev,
                        role: res.user.role || prev.role,
                        isAdmin: res.user.isAdmin ?? prev.isAdmin,
                        kycStatus: res.user.kycStatus || prev.kycStatus,
                      }));
                    }
                  })
                  .catch(() => {});
              }
            }}
            onOpenGitHubSync={() => setIsGitHubSyncOpen(true)}
          />
        </ScopedErrorBoundary>
      )}

      {/* GitHub Sync & Push Repository Modal */}
      <GitHubSyncModal
        isOpen={isGitHubSyncOpen}
        onClose={() => setIsGitHubSyncOpen(false)}
      />

      {/* Compact Funded Rules Popup Modal (triggered on transition into any active Funded account) */}
      <FundedRulesPopupModal
        isOpen={isFundedRulesPopupOpen}
        onClose={handleCloseFundedRulesPopup}
      />

      {/* Institutional Footer */}
      {currentTab !== 'terminal' && (
        <Footer
          onNavigate={handleNavigateTab}
          onOpenAdminDashboard={() => setIsAdminDashboardOpen(true)}
        />
      )}
    </div>
  );
}
