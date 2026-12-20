import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Edit2,
  RotateCcw,
  Bell,
  User,
  ShieldAlert,
  Check,
  Copy,
  X,
  Sparkles,
} from 'lucide-react';
import {
  DepositWalletIcon,
  WithdrawalCardIcon,
  TradingTerminalCandlesIcon,
  KycShieldCardIcon,
  ProfileCircleAvatarIcon,
  SupportHeadsetIcon,
  LogoutDoorIcon,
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
import { readLocalFundedWallets } from '../utils/fundedWalletAnalytics';
import { isBreachedOrTerminatedAccount } from './BreachStatusBadge';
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
  const personalAccount = accounts.find(
    (a) => isPersonalLiveAccount(a) && !isBreachedOrTerminatedAccount(a, localWallets)
  );
  const demoAccount = accounts.find(
    (a) => isDemoAccount(a) && !isBreachedOrTerminatedAccount(a, localWallets)
  );
  const propAccounts = accounts.filter(
    (a) =>
      !isPersonalLiveAccount(a) &&
      !isDemoAccount(a) &&
      !isBreachedOrTerminatedAccount(a, localWallets)
  );

  // Determine current active mode
  const isDemoActive = !activeAccount || isDemoAccount(activeAccount);
  const isPersonalActive = Boolean(activeAccount && isPersonalLiveAccount(activeAccount));
  const isPropActive = Boolean(activeAccount && !isDemoActive && !isPersonalActive);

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
    : isPropActive && activeAccount
    ? Number(activeAccount.currentBalance ?? activeAccount.equity ?? activeAccount.initialBalance ?? 0)
    : liveBalance;

  const activeBadge = resolveAccountBadgeMeta(activeAccount);
  const isChallengeActive =
    isPropActive &&
    Boolean(activeAccount) &&
    activeBadge.account_tier === 'CHALLENGE' &&
    !activeBadge.isPassedChallenge;

  const activePillLabel = isDemoActive
    ? 'DEMO ACCOUNT'
    : isPropActive && activeAccount
    ? activeBadge.account_tier === 'REAL_FUNDED'
      ? `REAL FUNDED · ${activeAccount.id}`
      : activeBadge.isPassedChallenge
      ? `PASSED · ${activeAccount.id}`
      : 'Challenge'
    : 'LIVE ACCOUNT';

  const traderId = resolveUserNumericId(userProfile);

  // Handle switching to Live
  const handleSwitchToLive = () => {
    soundEngine.playUiClick();
    const targetLive =
      personalAccount ||
      accounts.find((a) => !isDemoAccount(a) && !isBreachedOrTerminatedAccount(a, localWallets)) ||
      accounts.find((a) => !isBreachedOrTerminatedAccount(a, localWallets)) ||
      accounts[0];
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
    <div className="relative inline-flex items-center gap-1.5 sm:gap-2" ref={dropdownRef}>
      {/* Notification Bell with Badge */}
      <div className="relative">
        <button
          type="button"
          onClick={() => {
            soundEngine.playUiClick();
            onNavigateTab('dashboard');
          }}
          className="p-2 rounded-xl bg-[#11141A] hover:bg-[#171B23] border border-white/[0.08] text-[#9BA3AF] hover:text-white transition-all cursor-pointer relative"
          title="Notifications & System Alerts"
          aria-label="Notifications"
        >
          <Bell className="w-4 h-4" />
        </button>
      </div>

      {/* Account Switcher Trigger Pill */}
      <button
        type="button"
        data-testid="account-switcher-btn"
        onClick={() => {
          soundEngine.playUiClick();
          setIsOpen(!isOpen);
        }}
        className={`flex items-center gap-2 px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl transition-all cursor-pointer border select-none ${
          isOpen
            ? 'bg-[#171B23] border-[#22C55E]/50'
            : 'bg-[#11141A] hover:bg-[#171B23] border-white/[0.12]'
        }`}
      >
        {/* Paper Plane Icon */}
        <div
          className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
            isDemoActive
              ? 'bg-amber-400/15 text-amber-400'
              : activeBadge.account_tier === 'REAL_FUNDED'
              ? 'bg-purple-500/20 text-purple-300'
              : activeBadge.account_tier === 'CHALLENGE'
              ? activeBadge.isPassedChallenge
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-red-500/15 text-red-400'
              : 'bg-[#00e676]/15 text-[#00e676]'
          }`}
        >
          <Send className="w-3.5 h-3.5 rotate-[-25deg]" />
        </div>

        {/* Account Type and Balance */}
        <div className="text-left font-mono">
          <div
            data-testid="account-switcher-tier-label"
            className={`text-[9px] font-black tracking-wider ${
              isChallengeActive ? '' : 'uppercase '
            }${
              isDemoActive
                ? 'text-amber-400'
                : activeBadge.account_tier === 'REAL_FUNDED'
                ? 'text-purple-400'
                : activeBadge.account_tier === 'CHALLENGE'
                ? activeBadge.isPassedChallenge
                  ? 'text-emerald-400'
                  : 'text-red-400'
                : 'text-[#00e676]'
            }`}
          >
            {activePillLabel}
          </div>
          <div className="text-xs sm:text-sm font-black text-white leading-none">
            {formatAccountBalance(activePillBalance, currency, hideBalance)}
          </div>
        </div>

        {/* Chevron Indicator */}
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${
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
        className="w-9 h-9 rounded-xl bg-[#11141A] hover:bg-[#171B23] border border-white/[0.12] hover:border-[#22C55E]/50 flex items-center justify-center overflow-hidden shrink-0 cursor-pointer transition-all"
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

      {/* Backdrop & Quotex-Style Two-Column Account Switcher Dropdown Menu */}
      {isOpen && (
        <>
          <div
            data-testid="account-switcher-backdrop"
            onClick={() => {
              setIsOpen(false);
              setIsEditingDemo(false);
              setDemoError(null);
            }}
            className="fixed inset-0 z-[60] bg-black/45"
            aria-hidden="true"
          />
          <div
            data-testid="account-switcher-dropdown"
            className="fixed inset-x-3 top-[104px] sm:inset-x-auto sm:absolute sm:right-0 sm:top-full sm:mt-2 w-auto sm:w-[504px] max-w-[94vw] mx-auto sm:mx-0 max-h-[calc(100dvh-118px)] overflow-y-auto rounded-2xl bg-[#0B0D10] border border-white/[0.12] shadow-[0_24px_60px_rgba(0,0,0,0.85)] z-[70] animate-in fade-in zoom-in-95 duration-150 flex flex-col sm:flex-row"
          >
          {/* Left Column: Account Details, Live & Demo Cards */}
          <div className="flex-1 p-4 border-b sm:border-b-0 sm:border-r border-white/[0.08] space-y-4">
            {/* Top Status Pill: Standard +0% profit & Eye privacy toggle */}
            <div className="p-3 rounded-xl bg-[#11141A] border border-white/[0.08] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-[#00e676]/15 flex items-center justify-center text-[#00e676]">
                  <Send className="w-3.5 h-3.5 rotate-[-25deg]" />
                </div>
                <div>
                  <div className="text-[10px] font-bold text-slate-400 uppercase font-mono tracking-wider">
                    STANDARD:
                  </div>
                  <div className="text-xs font-black text-[#00e676] font-mono">+0% profit</div>
                </div>
              </div>

              {/* Eye Privacy Toggle */}
              <button
                type="button"
                onClick={() => setHideBalance(!hideBalance)}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white transition-colors cursor-pointer"
                title={hideBalance ? 'Show Balance' : 'Hide Balance'}
                aria-label="Toggle Balance Visibility"
              >
                {hideBalance ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {/* User Profile Info: Email, ID, Currency */}
            <div className="space-y-1 font-mono text-xs">
              <div className="text-white font-bold truncate max-w-[260px]">
                {userProfile.email || 'trader@bft.io'}
              </div>
              <div className="flex items-center gap-2 text-slate-400 text-[11px]">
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
                  className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-emerald-400 cursor-pointer transition-colors"
                >
                  {copiedId ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
                {copiedId && (
                  <span className="text-[10px] text-emerald-400 font-bold">Copied!</span>
                )}
              </div>
              <div className="flex items-center gap-2 text-slate-300 text-[11px] pt-1">
                <span>Currency: <strong className="text-white">{currency}</strong></span>
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playUiClick();
                    setCurrency((prev) => (prev === 'USD' ? 'USDT' : 'USD'));
                  }}
                  className="px-2 py-0.5 rounded bg-[#171B23] hover:bg-white/10 border border-white/[0.12] text-[#F5F7FA] font-bold text-[9px] uppercase tracking-wider cursor-pointer transition-colors"
                >
                  CHANGE
                </button>
              </div>
            </div>

            <div className="border-t border-white/[0.08] my-2" />

            {/* Option 1: Personal Live Account */}
            <div
              onClick={handleSwitchToLive}
              className={`p-3 rounded-xl border transition-all cursor-pointer select-none ${
                isPersonalActive
                  ? 'bg-[#11141A] border-[#22C55E]/50'
                  : 'bg-[#11141A]/60 hover:bg-[#171B23] border-white/[0.08]'
              }`}
            >
              <div className="flex items-start gap-3">
                {/* Custom Radio Button */}
                <div
                  className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                    isPersonalActive ? 'border-white bg-transparent' : 'border-slate-500'
                  }`}
                >
                  {isPersonalActive && <div className="w-2 h-2 rounded-full bg-white" />}
                </div>

                <div className="flex-1 font-mono">
                  <div className="text-xs font-bold text-white">Live Account (Self-Funded)</div>
                  <div className="text-base font-black text-white mt-0.5">
                    {formatAccountBalance(liveBalance, currency, hideBalance)}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1">The daily limit is not set</div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      soundEngine.playUiClick();
                      setShowLimitNotice(!showLimitNotice);
                    }}
                    className="text-[10px] text-[#22C55E] hover:text-emerald-300 font-bold uppercase mt-1 cursor-pointer block"
                  >
                    SET LIMIT
                  </button>
                </div>
              </div>

              {showLimitNotice && (
                <div className="mt-2.5 p-2 rounded-lg bg-[#0B0D10] border border-white/[0.1] text-[10px] text-[#9BA3AF] font-mono">
                  Daily risk guardrails active: 10% daily drawdown threshold enforced automatically by the institutional risk engine.
                </div>
              )}
            </div>

            {/* Prop Evaluation & Funded Accounts */}
            {propAccounts.length > 0 && (
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                <div className="text-[10px] font-bold text-slate-400 uppercase font-mono tracking-wider px-1">
                  Evaluation &amp; Funded Accounts ({propAccounts.length})
                </div>
                {propAccounts.map((acc) => {
                  const isSelected = activeAccount?.id === acc.id;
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
                      className={`p-2.5 rounded-xl border transition-all cursor-pointer select-none flex items-center gap-2.5 ${
                        isSelected
                          ? isRealFunded
                            ? 'bg-[#171B23] border-purple-500/60'
                            : isPassed
                            ? 'bg-[#171B23] border-emerald-500/60'
                            : 'bg-[#171B23] border-red-500/60'
                          : 'bg-[#11141A]/60 hover:bg-[#171B23] border-white/[0.08]'
                      }`}
                    >
                      <div
                        className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
                          isSelected ? 'border-white' : 'border-slate-500'
                        }`}
                      >
                        {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                      </div>
                      <div className="flex-1 min-w-0 font-mono">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[11px] font-bold text-white truncate">
                            {isChallengeRow ? 'Challenge' : acc.id}
                          </span>
                          <span
                            data-testid={`switcher-account-badge-${acc.id}`}
                            data-badge-color={isPassed ? 'emerald' : badge.badge_color}
                            className={`text-[9px] px-1.5 py-0.5 rounded font-black ${
                              isChallengeRow ? '' : 'uppercase '
                            }border whitespace-nowrap ${
                              isRealFunded
                                ? 'bg-purple-500/20 text-purple-300 border-purple-500/50'
                                : isPassed
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/45'
                                : 'bg-red-500/20 text-red-400 border-red-500/45'
                            }`}
                          >
                            {isChallengeRow ? 'Challenge' : badge.label}
                          </span>
                        </div>
                        <div className="text-sm font-black text-white mt-0.5">
                          {formatAccountBalance(Number(acc.currentBalance ?? 0), currency, hideBalance)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Option 2: Demo Account with Custom Balance ($1 to $10,000) */}
            <div
              onClick={handleSwitchToDemo}
              className={`p-3 rounded-xl border transition-all cursor-pointer select-none ${
                isDemoActive
                  ? 'bg-[#171B23] border-amber-500/50'
                  : 'bg-[#11141A]/60 hover:bg-[#171B23] border-white/[0.08]'
              }`}
            >
              <div className="flex items-start gap-3">
                {/* Custom Radio Button */}
                <div
                  className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                    isDemoActive ? 'border-white bg-transparent' : 'border-slate-500'
                  }`}
                >
                  {isDemoActive && <div className="w-2 h-2 rounded-full bg-white" />}
                </div>

                <div className="flex-1 font-mono">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-white">Demo Account</div>
                    {/* Pencil Edit Icon */}
                    <button
                      type="button"
                      data-testid="edit-demo-balance-btn"
                      onClick={handleStartEditDemo}
                      className="p-1 rounded text-slate-400 hover:text-amber-400 transition-colors cursor-pointer"
                      title="Set Custom Demo Balance ($1 to $10,000)"
                      aria-label="Edit Demo Balance"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Balance Display with Reload Icon */}
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-base font-black text-white">
                      {formatAccountBalance(demoBalance, currency, hideBalance)}
                    </span>
                    <button
                      type="button"
                      onClick={handleResetDemoToDefault}
                      className="text-slate-400 hover:text-white transition-colors cursor-pointer"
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
                  className="mt-3 p-3 rounded-xl bg-black/60 border border-amber-500/40 space-y-2.5 font-mono"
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

                    {/* Quick Preset Buttons */}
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

          {/* Right Column: Menu Navigation Links */}
          <div className="w-full sm:w-[232px] p-2.5 bg-[#0D1015] flex flex-col justify-between text-[12.5px]">
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  setIsOpen(false);
                  if (onOpenDepositModal) onOpenDepositModal();
                }}
                className="group w-full min-h-[42px] text-left px-3 py-2 rounded-xl text-[#E8ECF2] hover:text-white hover:bg-white/[0.045] transition-[background-color,color,transform] duration-150 font-medium cursor-pointer touch-manipulation flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <DepositWalletIcon className="w-[18px] h-[18px] text-[#22C55E] shrink-0 transition-transform duration-150 group-hover:scale-105" />
                  <span className="truncate">Deposit</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-[#5D6675] group-hover:text-[#9BA3AF] group-hover:translate-x-0.5 transition-all duration-150 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  setIsOpen(false);
                  if (onOpenWithdrawalModal) {
                    onOpenWithdrawalModal();
                  } else {
                    onNavigateTab('withdrawals');
                  }
                }}
                className="group w-full min-h-[42px] text-left px-3 py-2 rounded-xl text-[#E8ECF2] hover:text-white hover:bg-white/[0.045] transition-[background-color,color,transform] duration-150 font-medium cursor-pointer touch-manipulation flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <WithdrawalCardIcon className="w-[18px] h-[18px] text-[#9BA3AF] group-hover:text-[#D1D5DB] shrink-0 transition-transform duration-150 group-hover:scale-105" />
                  <span className="truncate">Withdrawal</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-[#5D6675] group-hover:text-[#9BA3AF] group-hover:translate-x-0.5 transition-all duration-150 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  setIsOpen(false);
                  onNavigateTab('terminal');
                }}
                className="group w-full min-h-[42px] text-left px-3 py-2 rounded-xl text-[#E8ECF2] hover:text-white hover:bg-white/[0.045] transition-[background-color,color,transform] duration-150 font-medium cursor-pointer touch-manipulation flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <TradingTerminalCandlesIcon className="w-[18px] h-[18px] text-[#22C55E] shrink-0 transition-transform duration-150 group-hover:scale-105" />
                  <span className="truncate">Trading Terminal</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-[#5D6675] group-hover:text-[#9BA3AF] group-hover:translate-x-0.5 transition-all duration-150 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  setIsOpen(false);
                  onNavigateTab('kyc');
                }}
                className="group w-full min-h-[42px] text-left px-3 py-2 rounded-xl text-[#E8ECF2] hover:text-white hover:bg-white/[0.045] transition-[background-color,color,transform] duration-150 font-medium cursor-pointer touch-manipulation flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <KycShieldCardIcon className="w-[18px] h-[18px] text-[#9BA3AF] group-hover:text-[#D1D5DB] shrink-0 transition-transform duration-150 group-hover:scale-105" />
                  <span className="leading-tight">KYC Verification</span>
                </span>
                <span
                  className={`text-[9px] px-1.5 py-0.5 rounded-md font-semibold uppercase tracking-wide border shrink-0 ${
                    userProfile.kycStatus === 'verified'
                      ? 'bg-[#22C55E]/10 text-[#22C55E] border-[#22C55E]/30'
                      : userProfile.kycStatus === 'pending'
                      ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                      : 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                  }`}
                >
                  {userProfile.kycStatus}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  setIsOpen(false);
                  onNavigateTab('profile');
                }}
                className="group w-full min-h-[42px] text-left px-3 py-2 rounded-xl text-[#E8ECF2] hover:text-white hover:bg-white/[0.045] transition-[background-color,color,transform] duration-150 font-medium cursor-pointer touch-manipulation flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <ProfileCircleAvatarIcon className="w-[18px] h-[18px] text-[#9BA3AF] group-hover:text-[#D1D5DB] shrink-0 transition-transform duration-150 group-hover:scale-105" />
                  <span className="truncate">Profile &amp; Account</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-[#5D6675] group-hover:text-[#9BA3AF] group-hover:translate-x-0.5 transition-all duration-150 shrink-0" />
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
                className="group w-full min-h-[42px] text-left px-3 py-2 rounded-xl text-[#E8ECF2] hover:text-white hover:bg-white/[0.045] transition-[background-color,color,transform] duration-150 font-medium cursor-pointer touch-manipulation flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <SupportHeadsetIcon className="w-[18px] h-[18px] text-[#22C55E] shrink-0 transition-transform duration-150 group-hover:scale-105" />
                  <span className="truncate">Support Desk</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-[#5D6675] group-hover:text-[#9BA3AF] group-hover:translate-x-0.5 transition-all duration-150 shrink-0" />
              </a>
            </div>

            {/* Logout Option */}
            {onLogout && (
              <div className="pt-2 border-t border-white/[0.08] mt-2">
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playUiClick();
                    setIsOpen(false);
                    onLogout();
                  }}
                  className="group w-full min-h-[42px] text-left px-3 py-2 rounded-xl text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 font-medium flex items-center justify-between gap-2 transition-[background-color,color,transform] duration-150 cursor-pointer touch-manipulation"
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <LogoutDoorIcon className="w-[18px] h-[18px] text-rose-400 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
                    <span>Logout</span>
                  </span>
                </button>
              </div>
            )}
          </div>
          </div>
        </>
      )}
    </div>
  );
};
