import React, { useState, useRef, useEffect } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Send,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Edit2,
  RotateCcw,
  User,
  Check,
  Copy,
  X,
  TrendingUp,
} from 'lucide-react';
import {
  DepositWalletIcon,
  WithdrawalCardIcon,
  TradingTerminalCandlesIcon,
  KycShieldCardIcon,
  ProfileCircleAvatarIcon,
  SupportHeadsetIcon,
  LogoutDoorIcon,
  SelfCapitalDiamondIcon,
  FundedIceDiamondIcon,
} from './AccountMenuIcons';
import { TradingAccount, UserProfile } from '../types';
import { soundEngine } from '../utils/soundEffects';
import {
  validateDemoBalance,
  formatAccountBalance,
  getNumericTraderId,
  persistCustomDemoBalance,
  DEMO_BALANCE_LIMITS,
} from '../utils/demoBalanceManager';
import {
  isPersonalLiveAccount,
  isDemoAccount,
  resolveAccountBadgeMeta,
} from '../utils/propRules';
import { resolveUserNumericId } from '../utils/p2pTransfer';
import { HeaderNotificationCenter } from './HeaderNotificationCenter';
import { ScopedErrorBoundary } from './ScopedErrorBoundary';
import { readLocalFundedWallets } from '../utils/fundedWalletAnalytics';
import {
  filterEligibleActiveAccounts,
  isSingleAccountEligible,
  resolveFallbackActiveAccount,
} from '../utils/accountBreachFilter';
import { BUILTIN_AVATARS } from '../utils/storage';
import { loadCustomAvatarBackup, resolveCustomAvatarUrl } from '../utils/profileAvatar';

interface QuotexAccountSwitcherProps {
  userProfile: UserProfile;
  accounts: TradingAccount[];
  activeAccount: TradingAccount | undefined;
  onSelectAccount: (accountId: string) => void;
  onUpdateProfile?: (updated: UserProfile) => void;
  onUpdateAccount?: (updated: TradingAccount) => void;
  onOpenDepositModal?: () => void;
  onOpenWithdrawalModal?: () => void;
  onNavigateTab: (tabId: string) => void;
  onLogout?: () => void;
}

export const QuotexAccountSwitcher: React.FC<QuotexAccountSwitcherProps> = ({
  userProfile,
  accounts,
  activeAccount,
  onSelectAccount,
  onUpdateProfile,
  onUpdateAccount,
  onOpenDepositModal,
  onOpenWithdrawalModal,
  onNavigateTab,
  onLogout,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [hideBalance, setHideBalance] = useState(false);
  const [isEditingDemo, setIsEditingDemo] = useState(false);
  const [customDemoInput, setCustomDemoInput] = useState('');
  const [demoError, setDemoError] = useState<string | null>(null);
  const [isSavingDemo, setIsSavingDemo] = useState(false);
  const [showLimitNotice, setShowLimitNotice] = useState(false);
  const [currency, setCurrency] = useState('USD');
  const [copiedId, setCopiedId] = useState(false);

  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const prefersReducedMotion = useReducedMotion();

  // Close dropdown on outside click or Escape key
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setIsEditingDemo(false);
        setDemoError(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        setIsEditingDemo(false);
        setDemoError(null);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const localWallets = readLocalFundedWallets();
  const eligibleAccounts = filterEligibleActiveAccounts(accounts, localWallets);
  const safeActiveAccount =
    activeAccount && isSingleAccountEligible(activeAccount, localWallets)
      ? activeAccount
      : resolveFallbackActiveAccount(eligibleAccounts, activeAccount?.id, localWallets);

  const personalAccount = eligibleAccounts.find((a) => isPersonalLiveAccount(a));
  const demoAccount = eligibleAccounts.find((a) => isDemoAccount(a));
  const propAccounts = eligibleAccounts
    .filter((a) => !isPersonalLiveAccount(a) && !isDemoAccount(a))
    .sort((a, b) => {
      if (safeActiveAccount?.id === a.id) return -1;
      if (safeActiveAccount?.id === b.id) return 1;
      return 0;
    });

  // Determine current active mode
  const isDemoActive = !safeActiveAccount || isDemoAccount(safeActiveAccount);
  const isPersonalActive = Boolean(safeActiveAccount && isPersonalLiveAccount(safeActiveAccount));
  const isPropActive = Boolean(safeActiveAccount && !isDemoActive && !isPersonalActive);

  // Authoritative balances
  const liveBalance =
    userProfile.selfBalance !== undefined && userProfile.selfBalance !== null
      ? Number(userProfile.selfBalance)
      : Number(personalAccount?.currentBalance ?? 0);

  const demoBalance =
    userProfile.demoBalance !== undefined && userProfile.demoBalance !== null
      ? Number(userProfile.demoBalance)
      : Number(demoAccount?.currentBalance ?? 10000);

  const activePillBalance = isDemoActive
    ? demoBalance
    : isPropActive && safeActiveAccount
    ? Number(safeActiveAccount.currentBalance ?? safeActiveAccount.equity ?? safeActiveAccount.initialBalance ?? 0)
    : liveBalance;

  const activeBadge = resolveAccountBadgeMeta(safeActiveAccount);
  const isChallengeActive =
    isPropActive &&
    Boolean(safeActiveAccount) &&
    activeBadge.account_tier === 'CHALLENGE' &&
    !activeBadge.isPassedChallenge;

  const isRealFundedActive =
    isPropActive &&
    Boolean(safeActiveAccount) &&
    activeBadge.account_tier === 'REAL_FUNDED';
  const isPassedActive =
    isPropActive &&
    Boolean(safeActiveAccount) &&
    activeBadge.isPassedChallenge;

  const activePillLabel = isDemoActive
    ? 'DEMO ACCOUNT'
    : isPropActive && safeActiveAccount
    ? isRealFundedActive
      ? 'Funded Account'
      : isPassedActive
      ? 'Passed Account'
      : 'Challenge'
    : 'LIVE ACCOUNT';

  const traderId = resolveUserNumericId(userProfile);

  // Handle switching to Live
  const handleSwitchToLive = () => {
    soundEngine.playUiClick();
    const targetLive =
      personalAccount ||
      eligibleAccounts.find((a) => !isDemoAccount(a)) ||
      eligibleAccounts[0];
    if (targetLive) {
      onSelectAccount(targetLive.id);
    }
  };

  // Handle switching to Demo
  const handleSwitchToDemo = () => {
    soundEngine.playUiClick();
    const targetDemo = demoAccount || accounts.find((a) => isDemoAccount(a));
    if (targetDemo) {
      onSelectAccount(targetDemo.id);
    } else {
      onSelectAccount('BFT-DEMO');
    }
  };

  // Start editing demo balance
  const handleStartEditDemo = (e: React.MouseEvent) => {
    e.stopPropagation();
    soundEngine.playUiClick();
    setCustomDemoInput(String(demoBalance.toFixed(2)));
    setDemoError(null);
    setIsEditingDemo(true);
  };

  // Save custom demo balance ($1 to $10,000)
  const handleSaveCustomDemo = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    soundEngine.playUiClick();

    const val = validateDemoBalance(customDemoInput);
    if (!val.valid) {
      setDemoError(val.error || 'Invalid amount.');
      return;
    }

    setIsSavingDemo(true);
    setDemoError(null);

    const newBal = val.normalized;

    try {
      // 1. Persist to Supabase profiles.demo_balance & backend
      await persistCustomDemoBalance({
        userId: userProfile.id,
        userEmail: userProfile.email,
        newBalance: newBal,
      });

      // 2. Update local UserProfile state
      if (onUpdateProfile) {
        onUpdateProfile({
          ...userProfile,
          demoBalance: newBal,
        });
      }

      // 3. Update Demo Trading Account state if present
      if (demoAccount && onUpdateAccount) {
        onUpdateAccount({
          ...demoAccount,
          currentBalance: newBal,
          initialBalance: newBal,
          startingDayEquity: newBal,
          equity: newBal,
        });
      }

      soundEngine.playTradeWin();
      setIsEditingDemo(false);
    } catch (err: any) {
      setDemoError(err?.message || 'Failed to persist demo balance.');
    } finally {
      setIsSavingDemo(false);
    }
  };

  const handleResetDemoToDefault = async (e: React.MouseEvent) => {
    e.stopPropagation();
    soundEngine.playUiClick();
    setCustomDemoInput('10000.00');
    setIsEditingDemo(true);
  };

  const customAvatarUrl =
    resolveCustomAvatarUrl(userProfile.avatarUrl, BUILTIN_AVATARS) ||
    resolveCustomAvatarUrl(loadCustomAvatarBackup(userProfile), BUILTIN_AVATARS);

  return (
    <div className="relative inline-flex items-center gap-1 sm:gap-2" ref={dropdownRef}>
      {/* Header Notification Center (Neon Personal Payment Alerts + Admin Global Announcements) */}
      <ScopedErrorBoundary scope="Notifications" compact resetKeys={[userProfile?.id]}>
        <HeaderNotificationCenter userId={userProfile?.id} />
      </ScopedErrorBoundary>

      {/* Account Switcher Trigger Pill */}
      <button
        type="button"
        data-testid="account-switcher-btn"
        onClick={() => {
          soundEngine.playUiClick();
          setIsOpen(!isOpen);
        }}
        className={`flex items-center gap-1 sm:gap-2.5 px-1.5 py-1 sm:px-3.5 sm:py-1.5 rounded-lg sm:rounded-xl transition-all cursor-pointer border select-none max-w-[126px] sm:max-w-none ${
          isRealFundedActive
            ? isOpen
              ? 'bg-[#0e1520] border-[#38bdf8]/65 shadow-[0_0_20px_-6px_rgba(56,189,248,0.34)]'
              : 'bg-[#0b1119] hover:bg-[#101824] border-sky-300/35 hover:border-sky-300/55 shadow-[0_0_16px_-8px_rgba(56,189,248,0.28)]'
            : isPersonalActive
            ? isOpen
              ? 'bg-[#0d1f18] border-emerald-400/60 shadow-[0_0_20px_-6px_rgba(16,185,129,0.35)]'
              : 'bg-[#0a1712] hover:bg-[#0d1f18] border-emerald-400/35 hover:border-emerald-400/55 shadow-[0_0_16px_-8px_rgba(16,185,129,0.3)]'
            : isOpen
            ? 'bg-[#171B23] border-[#22C55E]/50'
            : 'bg-[#11141A] hover:bg-[#171B23] border-white/[0.12]'
        }`}
      >
        {/* Account Tier Icon: Demo untouched, Self Capital rotating emerald diamond, Funded ice-blue diamond */}
        {isRealFundedActive ? (
          <div className="hidden sm:flex w-[26px] h-[26px] items-center justify-center shrink-0 overflow-visible">
            <FundedIceDiamondIcon className="w-[26px] h-[26px]" />
          </div>
        ) : isPersonalActive ? (
          <div className="hidden sm:flex w-[26px] h-[26px] items-center justify-center shrink-0 overflow-visible">
            <SelfCapitalDiamondIcon className="w-[26px] h-[26px]" />
          </div>
        ) : (
          <div
            className={`hidden sm:flex w-6 h-6 rounded-lg items-center justify-center shrink-0 ${
              isDemoActive
                ? 'bg-amber-400/15 text-amber-400'
                : activeBadge.account_tier === 'CHALLENGE'
                ? activeBadge.isPassedChallenge
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-red-500/15 text-red-400'
                : 'bg-amber-400/15 text-amber-400'
            }`}
          >
            <Send className="w-3.5 h-3.5 rotate-[-25deg]" />
          </div>
        )}

        {/* Account Type and Balance */}
        <div className="text-left font-mono min-w-0">
          <div
            data-testid="account-switcher-tier-label"
            className={`text-[8px] sm:text-[9px] font-black tracking-wider truncate ${
              isChallengeActive || isRealFundedActive || isPassedActive ? '' : 'uppercase '
            }${
              isDemoActive
                ? 'text-amber-400'
                : activeBadge.account_tier === 'REAL_FUNDED'
                ? 'text-[#7dd3fc]'
                : activeBadge.account_tier === 'CHALLENGE'
                ? activeBadge.isPassedChallenge
                  ? 'text-emerald-400'
                  : 'text-red-400'
                : 'text-[#00e676]'
            }`}
          >
            {activePillLabel}
          </div>
          <div className="text-[11px] sm:text-sm font-black text-white leading-none tabular-nums truncate">
            {formatAccountBalance(activePillBalance, currency, hideBalance)}
          </div>
        </div>

        {/* Chevron Indicator */}
        <ChevronDown
          className={`w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400 transition-transform duration-200 shrink-0 ${
            isOpen ? 'rotate-180 text-white' : ''
          }`}
        />
      </button>

      {/* Compact Profile Icon / Custom Avatar Button next to LIVE ACCOUNT Pill */}
      <button
        type="button"
        data-testid="header-profile-avatar-btn"
        aria-label="Open Profile & KYC"
        title="Profile & KYC Verification"
        onClick={() => {
          soundEngine.playUiClick();
          setIsOpen(false);
          onNavigateTab('profile');
        }}
        className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#11141A] hover:bg-[#171B23] border border-white/[0.12] hover:border-[#22C55E]/50 flex items-center justify-center overflow-hidden shrink-0 cursor-pointer transition-all"
      >
        {customAvatarUrl ? (
          <img
            data-testid="header-profile-avatar-img"
            src={customAvatarUrl}
            alt={userProfile.fullName || 'Trader'}
            className="w-full h-full object-cover"
          />
        ) : (
          <User
            data-testid="header-profile-fallback-icon"
            className="w-4 h-4 text-[#9BA3AF]"
          />
        )}
      </button>

      {/* Backdrop & Two-Column Account/Profile Dropdown Popup */}
      <AnimatePresence>
        {isOpen && (
          <>
            <motion.div
              data-testid="account-switcher-backdrop"
              initial={prefersReducedMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0 }}
              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.18, ease: 'easeOut' }}
              onClick={() => {
                setIsOpen(false);
                setIsEditingDemo(false);
                setDemoError(null);
              }}
              className="fixed inset-0 z-[60] bg-black/50"
              aria-hidden="true"
            />
            <motion.div
              data-testid="account-switcher-dropdown"
              initial={prefersReducedMotion ? false : { opacity: 0, y: -6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.98 }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }
              }
              className="fixed inset-x-3 top-[58px] sm:inset-x-auto sm:absolute sm:right-0 sm:top-full sm:mt-2 w-auto sm:w-[552px] max-w-[94vw] mx-auto sm:mx-0 max-h-[calc(100dvh-74px)] overflow-y-auto rounded-2xl bg-[#0D1016] border border-white/[0.11] shadow-[0_24px_64px_rgba(0,0,0,0.88)] z-[70] origin-top-right will-change-transform flex flex-col sm:flex-row"
            >
              {/* Left Column: Avatar, Profile Info, Badges, Currency, Live & Demo Cards */}
              <div className="flex-1 min-w-0 p-4 sm:p-5 border-b sm:border-b-0 sm:border-r border-white/[0.08] flex flex-col">
                {/* Top Row: Circular User Avatar + Online Green Dot, Email & ID */}
                <div className="flex items-center gap-3.5">
                  <div className="relative w-14 h-14 sm:w-16 sm:h-16 shrink-0">
                    <div className="w-full h-full rounded-full bg-[#151922] ring-2 ring-white/[0.12] overflow-hidden flex items-center justify-center">
                      {customAvatarUrl ? (
                        <img
                          data-testid="dropdown-profile-avatar-img"
                          src={customAvatarUrl}
                          alt={userProfile.fullName || 'Trader'}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <User
                          data-testid="dropdown-profile-fallback-icon"
                          className="w-7 h-7 text-[#9BA3AF]"
                        />
                      )}
                    </div>
                    <span
                      data-testid="dropdown-profile-online-dot"
                      aria-label="Online"
                      className="absolute bottom-0.5 right-0.5 w-3 h-3 rounded-full bg-[#22C55E] ring-2 ring-[#0D1016]"
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div
                      data-testid="dropdown-profile-email"
                      className="text-[14.5px] sm:text-[15px] font-bold text-white tracking-[-0.01em] truncate"
                    >
                      {userProfile.email || 'trader@bft.io'}
                    </div>
                    <div className="flex items-center gap-1.5 mt-1 text-[#9BA3AF] text-[12px] font-mono">
                      <span data-testid="profile-dropdown-numeric-id">ID: {traderId}</span>
                      <button
                        type="button"
                        data-testid="copy-profile-dropdown-numeric-id-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          soundEngine.playUiClick();
                          if (navigator?.clipboard?.writeText) {
                            navigator.clipboard.writeText(traderId).catch(() => {});
                          }
                          setCopiedId(true);
                          setTimeout(() => setCopiedId(false), 2000);
                        }}
                        title="Click to copy your Trader Numeric ID"
                        aria-label="Copy Trader ID"
                        className="p-1 rounded-md hover:bg-white/[0.08] text-[#8B95A5] hover:text-[#22C55E] cursor-pointer transition-colors"
                      >
                        {copiedId ? (
                          <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                      {copiedId && (
                        <span className="text-[10px] text-[#22C55E] font-semibold">Copied!</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Status Badges Row: STANDARD & +0% profit */}
                <div className="flex items-center gap-2 mt-4 flex-wrap">
                  <span
                    data-testid="dropdown-standard-badge"
                    className="inline-flex items-center px-3 py-1 rounded-full bg-[#161A22] border border-white/[0.11] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#A9B3C2] font-mono"
                  >
                    STANDARD
                  </span>
                  <span
                    data-testid="dropdown-profit-badge"
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#0F2418] border border-[#22C55E]/35 text-[11.5px] font-semibold text-[#22C55E] font-mono tabular-nums"
                  >
                    <TrendingUp className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
                    <span>+0% profit</span>
                  </span>
                </div>

                {/* Currency Row + Subtle Privacy Toggle */}
                <div className="flex items-center justify-between gap-2 mt-4 text-[12.5px]">
                  <div className="flex items-center gap-2.5">
                    <span className="text-[#9BA3AF]">
                      Currency:{' '}
                      <strong className="text-white font-semibold ml-1 font-mono">{currency}</strong>
                    </span>
                    <button
                      type="button"
                      data-testid="dropdown-currency-change-btn"
                      onClick={() => {
                        soundEngine.playUiClick();
                        setCurrency((prev) => (prev === 'USD' ? 'USDT' : 'USD'));
                      }}
                      className="px-2.5 py-0.5 rounded-lg bg-[#161A22] hover:bg-[#1E232E] border border-white/[0.12] text-[#E5E7EB] font-medium text-[11.5px] cursor-pointer transition-colors"
                    >
                      Change
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setHideBalance(!hideBalance)}
                    className="p-1.5 rounded-lg hover:bg-white/[0.06] text-[#7D8796] hover:text-white transition-colors cursor-pointer"
                    title={hideBalance ? 'Show Balance' : 'Hide Balance'}
                    aria-label="Toggle Balance Visibility"
                  >
                    {hideBalance ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>

                {/* Account Selector Cards: Funded Account (ice-blue) -> Live Account (emerald) -> Demo Account */}
                <div className="mt-4 space-y-3">
                  {/* 1. Funded Account(s) — Ice-Blue Card First (No Section Header, No Duplicate Badge) */}
                  {propAccounts.length > 0 && (
                    <div className="space-y-3 max-h-48 overflow-y-auto pr-0.5">
                      {propAccounts.map((acc) => {
                        const isSelected = safeActiveAccount?.id === acc.id;
                        const badge = resolveAccountBadgeMeta(acc);
                        const isRealFunded = badge.account_tier === 'REAL_FUNDED';
                        const isPassed = badge.isPassedChallenge;
                        const isChallengeRow = badge.account_tier === 'CHALLENGE' && !isPassed;
                        return (
                          <div
                            key={acc.id}
                            data-testid={`switcher-account-row-${acc.id}`}
                            onClick={() => {
                              soundEngine.playUiClick();
                              onSelectAccount(acc.id);
                              setIsOpen(false);
                            }}
                            className={`p-3.5 rounded-2xl border transition-colors cursor-pointer select-none ${
                              isSelected
                                ? isRealFunded
                                  ? 'bg-gradient-to-br from-[#0e1826] via-[#0b131e] to-[#090e16] border-[#38bdf8]/65 shadow-[0_0_20px_-6px_rgba(56,189,248,0.34)]'
                                  : isPassed
                                  ? 'bg-[#171B23] border-emerald-500/60'
                                  : 'bg-[#171B23] border-red-500/60'
                                : isRealFunded
                                ? 'bg-[#0b1119] hover:bg-[#101824] border-sky-300/20'
                                : 'bg-[#12161D] hover:bg-[#161B23] border-white/[0.08]'
                            }`}
                          >
                            <div className="flex items-start gap-3">
                              <div
                                className={`mt-0.5 w-[18px] h-[18px] rounded-full border-[1.75px] flex items-center justify-center shrink-0 ${
                                  isSelected
                                    ? isRealFunded
                                      ? 'border-[#7dd3fc]'
                                      : 'border-white'
                                    : 'border-[#4B5563]'
                                }`}
                              >
                                {isSelected && (
                                  <div
                                    className={`w-2 h-2 rounded-full ${
                                      isRealFunded ? 'bg-[#7dd3fc]' : 'bg-white'
                                    }`}
                                  />
                                )}
                              </div>

                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 text-[13.5px] font-semibold text-white leading-snug min-w-0">
                                    {isRealFunded && (
                                      <FundedIceDiamondIcon className="w-[26px] h-[26px] shrink-0" />
                                    )}
                                    <span className="truncate">
                                      {isChallengeRow
                                        ? 'Challenge'
                                        : isRealFunded
                                        ? 'Funded Account'
                                        : isPassed
                                        ? 'Passed Account'
                                        : acc.id}
                                    </span>
                                  </div>
                                  {!isRealFunded && (
                                    <span
                                      data-testid={`switcher-account-badge-${acc.id}`}
                                      data-badge-color={isPassed ? 'emerald' : badge.badge_color}
                                      className={`text-[9px] px-1.5 py-0.5 rounded font-black ${
                                        isChallengeRow ? '' : 'uppercase '
                                      }border whitespace-nowrap ${
                                        isPassed
                                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/45'
                                          : 'bg-red-500/20 text-red-400 border-red-500/45'
                                      }`}
                                    >
                                      {isChallengeRow ? 'Challenge' : badge.label}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[19px] sm:text-[20px] font-bold text-white tracking-[-0.02em] font-mono tabular-nums mt-1 leading-tight">
                                  {formatAccountBalance(Number(acc.currentBalance ?? 0), currency, hideBalance)}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* 2. Live Account (Emerald 3D Diamond, clean label) */}
                  <div
                    data-testid="dropdown-live-account-card"
                    onClick={handleSwitchToLive}
                    className={`p-3.5 rounded-2xl border transition-colors cursor-pointer select-none ${
                      isPersonalActive
                        ? 'bg-[#13191F] border-[#22C55E]/55'
                        : 'bg-[#12161D] hover:bg-[#161B23] border-white/[0.08]'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`mt-0.5 w-[18px] h-[18px] rounded-full border-[1.75px] flex items-center justify-center shrink-0 ${
                          isPersonalActive ? 'border-[#22C55E]' : 'border-[#4B5563]'
                        }`}
                      >
                        {isPersonalActive && (
                          <div className="w-2 h-2 rounded-full bg-[#22C55E]" />
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-white leading-snug">
                          <SelfCapitalDiamondIcon className="w-[26px] h-[26px] shrink-0" />
                          <span>Live Account</span>
                        </div>
                        <div className="text-[19px] sm:text-[20px] font-bold text-white tracking-[-0.02em] font-mono tabular-nums mt-1 leading-tight">
                          {formatAccountBalance(liveBalance, currency, hideBalance)}
                        </div>
                        <div className="text-[11.5px] text-[#7D8796] font-mono mt-1.5">
                          The daily limit is not set
                        </div>
                        <button
                          type="button"
                          data-testid="dropdown-set-limit-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            soundEngine.playUiClick();
                            setShowLimitNotice(!showLimitNotice);
                          }}
                          className="text-[11px] text-[#22C55E] hover:text-[#4ADE80] font-bold uppercase tracking-[0.04em] mt-1.5 cursor-pointer inline-block"
                        >
                          SET LIMIT
                        </button>
                      </div>
                    </div>

                    {showLimitNotice && (
                      <div className="mt-2.5 p-2.5 rounded-xl bg-[#090B0F] border border-white/[0.09] text-[10.5px] text-[#9BA3AF] font-mono leading-relaxed">
                        Daily risk guardrails active: 10% daily drawdown threshold enforced automatically by the institutional risk engine.
                      </div>
                    )}
                  </div>

                  {/* Option 2: Demo Account with Amber Active Border & Custom Balance */}
                  <div
                    data-testid="dropdown-demo-account-card"
                    onClick={handleSwitchToDemo}
                    className={`p-3.5 rounded-2xl border transition-colors cursor-pointer select-none ${
                      isDemoActive
                        ? 'bg-gradient-to-br from-[#1C170F] via-[#17130C] to-[#12100B] border-[#C68E28]/70'
                        : 'bg-[#12161D] hover:bg-[#161B23] border-white/[0.08]'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`mt-0.5 w-[18px] h-[18px] rounded-full border-[1.75px] flex items-center justify-center shrink-0 ${
                          isDemoActive ? 'border-[#E5A93B]' : 'border-[#4B5563]'
                        }`}
                      >
                        {isDemoActive && (
                          <div className="w-2 h-2 rounded-full bg-[#E5A93B]" />
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-[13.5px] font-semibold text-white">
                            Demo Account
                          </div>
                          <button
                            type="button"
                            data-testid="edit-demo-balance-btn"
                            onClick={handleStartEditDemo}
                            className="p-1 rounded-md text-[#9BA3AF] hover:text-[#E5A93B] hover:bg-white/[0.06] transition-colors cursor-pointer"
                            title="Set Custom Demo Balance ($1 to $10,000)"
                            aria-label="Edit Demo Balance"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-[19px] sm:text-[20px] font-bold text-white tracking-[-0.02em] font-mono tabular-nums leading-tight">
                            {formatAccountBalance(demoBalance, currency, hideBalance)}
                          </span>
                          <button
                            type="button"
                            data-testid="reset-demo-balance-btn"
                            onClick={handleResetDemoToDefault}
                            className="p-1 rounded-md text-[#8B95A5] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
                            title="Reset or edit demo balance"
                            aria-label="Reset Demo Balance"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Inline Custom Demo Balance Editor ($1 to $10,000) */}
                    {isEditingDemo && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="mt-3 p-3 rounded-xl bg-[#090B0F]/90 border border-[#C68E28]/45 space-y-2.5 font-mono"
                      >
                        <div className="text-[11px] font-bold text-amber-400 flex items-center justify-between">
                          <span>Set Custom Demo Balance</span>
                          <span className="text-[9px] text-slate-400">$1 – $10,000</span>
                        </div>

                        <form onSubmit={handleSaveCustomDemo} className="space-y-2">
                          <div className="relative">
                            <span className="absolute left-2.5 top-2 text-slate-400 text-xs">$</span>
                            <input
                              type="number"
                              min="1"
                              max="10000"
                              step="0.01"
                              value={customDemoInput}
                              onChange={(e) => {
                                setCustomDemoInput(e.target.value);
                                setDemoError(null);
                              }}
                              placeholder="10000.00"
                              className="w-full pl-6 pr-3 py-1.5 rounded-lg bg-[#14151a] border border-white/20 text-xs font-bold text-white focus:outline-none focus:border-amber-400"
                              autoFocus
                            />
                          </div>

                          <div className="grid grid-cols-4 gap-1">
                            {[500, 1000, 5000, 10000].map((amt) => (
                              <button
                                key={amt}
                                type="button"
                                onClick={() => setCustomDemoInput(String(amt))}
                                className="py-1 rounded bg-white/5 hover:bg-white/10 text-[9px] text-slate-300 font-bold border border-white/10 cursor-pointer transition-colors"
                              >
                                ${amt.toLocaleString()}
                              </button>
                            ))}
                          </div>

                          {demoError && (
                            <div className="text-[10px] text-rose-400 font-sans">{demoError}</div>
                          )}

                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="submit"
                              disabled={isSavingDemo}
                              className="flex-1 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs cursor-pointer transition-all flex items-center justify-center gap-1"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>{isSavingDemo ? 'Saving...' : 'Set Balance'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setIsEditingDemo(false)}
                              className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 text-xs cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </form>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Right Column: Clean Vertical Navigation List with Subtle Dividers */}
              <div className="w-full sm:w-[244px] bg-[#0B0D12] px-3.5 py-3 flex flex-col justify-between text-[13px] tracking-[0.005em] shrink-0">
                <div className="divide-y divide-white/[0.06]">
                  <button
                    type="button"
                    data-testid="dropdown-action-deposit"
                    onClick={() => {
                      soundEngine.playUiClick();
                      setIsOpen(false);
                      if (onOpenDepositModal) onOpenDepositModal();
                    }}
                    className="group w-full min-h-[48px] text-left px-1.5 py-3 text-[#E8ECF2] hover:text-white transition-colors duration-150 font-medium cursor-pointer touch-manipulation flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <DepositWalletIcon className="w-[18px] h-[18px] text-[#22C55E] shrink-0 transition-transform duration-150 group-hover:scale-105" />
                      <span className="truncate">Deposit</span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#64748B] group-hover:text-white group-hover:translate-x-0.5 transition-all duration-150 shrink-0" />
                  </button>

                  <button
                    type="button"
                    data-testid="dropdown-action-withdrawal"
                    onClick={() => {
                      soundEngine.playUiClick();
                      setIsOpen(false);
                      if (onOpenWithdrawalModal) {
                        onOpenWithdrawalModal();
                      } else {
                        onNavigateTab('withdrawals');
                      }
                    }}
                    className="group w-full min-h-[48px] text-left px-1.5 py-3 text-[#E8ECF2] hover:text-white transition-colors duration-150 font-medium cursor-pointer touch-manipulation flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <WithdrawalCardIcon className="w-[18px] h-[18px] text-[#9BA3AF] group-hover:text-[#E5E7EB] shrink-0 transition-transform duration-150 group-hover:scale-105" />
                      <span className="truncate">Withdrawal</span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#64748B] group-hover:text-white group-hover:translate-x-0.5 transition-all duration-150 shrink-0" />
                  </button>

                  <button
                    type="button"
                    data-testid="dropdown-action-terminal"
                    onClick={() => {
                      soundEngine.playUiClick();
                      setIsOpen(false);
                      onNavigateTab('terminal');
                    }}
                    className="group w-full min-h-[48px] text-left px-1.5 py-3 text-[#E8ECF2] hover:text-white transition-colors duration-150 font-medium cursor-pointer touch-manipulation flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <TradingTerminalCandlesIcon className="w-[18px] h-[18px] text-[#22C55E] shrink-0 transition-transform duration-150 group-hover:scale-105" />
                      <span className="truncate">Trading Terminal</span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#64748B] group-hover:text-white group-hover:translate-x-0.5 transition-all duration-150 shrink-0" />
                  </button>

                  <button
                    type="button"
                    data-testid="dropdown-action-kyc"
                    onClick={() => {
                      soundEngine.playUiClick();
                      setIsOpen(false);
                      onNavigateTab('kyc');
                    }}
                    className="group w-full min-h-[52px] text-left px-1.5 py-3 text-[#E8ECF2] hover:text-white transition-colors duration-150 font-medium cursor-pointer touch-manipulation flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <KycShieldCardIcon className="w-[18px] h-[18px] text-[#9BA3AF] group-hover:text-[#E5E7EB] shrink-0 transition-transform duration-150 group-hover:scale-105" />
                      <span className="leading-[1.2] text-[12.5px]">KYC Verification</span>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <span
                        data-testid="dropdown-kyc-badge"
                        className={`text-[9.5px] px-2 py-0.5 rounded-md font-bold uppercase tracking-[0.04em] border shrink-0 ${
                          userProfile.kycStatus === 'verified' || userProfile.kycStatus === 'approved'
                            ? 'bg-[#0F2418] text-[#22C55E] border-[#22C55E]/35'
                            : userProfile.kycStatus === 'pending'
                            ? 'bg-[#261D0D] text-amber-400 border-amber-500/35'
                            : 'bg-[#361219] text-[#F87171] border-[#EF4444]/40'
                        }`}
                      >
                        {userProfile.kycStatus === 'verified' || userProfile.kycStatus === 'approved'
                          ? 'verified'
                          : userProfile.kycStatus === 'pending'
                          ? 'pending'
                          : userProfile.kycStatus === 'rejected'
                          ? 'rejected'
                          : 'unverified'}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-[#64748B] group-hover:text-white group-hover:translate-x-0.5 transition-all duration-150 shrink-0" />
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="dropdown-action-profile"
                    onClick={() => {
                      soundEngine.playUiClick();
                      setIsOpen(false);
                      onNavigateTab('profile');
                    }}
                    className="group w-full min-h-[48px] text-left px-1.5 py-3 text-[#E8ECF2] hover:text-white transition-colors duration-150 font-medium cursor-pointer touch-manipulation flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <ProfileCircleAvatarIcon className="w-[18px] h-[18px] text-[#9BA3AF] group-hover:text-[#E5E7EB] shrink-0 transition-transform duration-150 group-hover:scale-105" />
                      <span className="truncate">Profile &amp; Account</span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#64748B] group-hover:text-white group-hover:translate-x-0.5 transition-all duration-150 shrink-0" />
                  </button>

                  <a
                    href="https://t.me/bft_admin"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="profile-menu-support-desk-link"
                    onClick={() => {
                      soundEngine.playUiClick();
                      setIsOpen(false);
                    }}
                    className="group w-full min-h-[48px] text-left px-1.5 py-3 text-[#E8ECF2] hover:text-white transition-colors duration-150 font-medium cursor-pointer touch-manipulation flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <SupportHeadsetIcon className="w-[18px] h-[18px] text-[#22C55E] shrink-0 transition-transform duration-150 group-hover:scale-105" />
                      <span className="truncate">Support Desk</span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#64748B] group-hover:text-white group-hover:translate-x-0.5 transition-all duration-150 shrink-0" />
                  </a>
                </div>

                {/* Bottom Logout Action Separated by Subtle Divider */}
                {onLogout && (
                  <div className="pt-2.5 border-t border-white/[0.08] mt-3">
                    <button
                      type="button"
                      data-testid="dropdown-action-logout"
                      onClick={() => {
                        soundEngine.playUiClick();
                        setIsOpen(false);
                        onLogout();
                      }}
                      className="group w-full min-h-[44px] text-left px-1.5 py-2 rounded-xl text-[#F43F5E] hover:text-[#FB7185] hover:bg-[#F43F5E]/10 font-medium flex items-center gap-3 transition-colors duration-150 cursor-pointer touch-manipulation"
                    >
                      <LogoutDoorIcon className="w-[18px] h-[18px] text-[#F43F5E] shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
                      <span>Logout</span>
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};
