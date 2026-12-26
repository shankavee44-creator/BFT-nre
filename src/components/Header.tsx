import React, { useState, useEffect } from 'react';
import { safeFormatCurrency } from '../utils/workspaceRecovery';
import {
  Zap,
  ChevronDown,
  ArrowUpRight,
  Volume2,
  VolumeX,
  LogIn,
  UserPlus,
  Lock,
  Menu,
  ChevronRight,
  User,
  Award,
  ShieldCheck,
  Send,
  X,
  Plus,
} from 'lucide-react';
import {
  WithdrawalCardIcon,
  KycShieldCardIcon,
  ProfileCircleAvatarIcon,
  SupportHeadsetIcon,
  LogoutDoorIcon,
} from './AccountMenuIcons';
import { TradingAccount, UserProfile, PromoCodeType } from '../types';
import { soundEngine } from '../utils/soundEffects';
import {
  isChallengeBadgeAccount,
  isPersonalLiveAccount,
  isDemoAccount,
} from '../utils/propRules';
import { getAuthoritativeAccountBalance } from '../utils/supabaseRealtimeSync';
import {
  isSingleAccountEligible,
  resolveFallbackActiveAccount,
} from '../utils/accountBreachFilter';
import { readLocalFundedWallets } from '../utils/fundedWalletAnalytics';
import { isRouteProtected } from '../utils/authRouting';
import { BUILTIN_AVATARS } from '../utils/storage';
import { loadCustomAvatarBackup, resolveCustomAvatarUrl } from '../utils/profileAvatar';
import { formatMobileAccountShortType } from '../utils/mobileTerminalShell';
import { BftLogo } from './BftLogo';
import { QuotexAccountSwitcher } from './QuotexAccountSwitcher';

interface HeaderProps {
  currentTab: string;
  setCurrentTab: (tab: string) => void;
  accounts: TradingAccount[];
  activeAccount: TradingAccount | undefined;
  onSelectAccount: (accountId: string) => void;
  onUpdateProfile?: (updated: UserProfile) => void;
  onUpdateAccount?: (updated: TradingAccount) => void;
  userProfile: UserProfile;
  activePromoCode: PromoCodeType;
  onSelectPromoCode: (code: PromoCodeType) => void;
  onOpenWithdrawalModal: () => void;
  onOpenDepositModal?: () => void;
  onOpenAuthModal: (mode: 'login' | 'register') => void;
  onSimulateReferralUrl?: (refCode: string) => void;
  onLogout?: () => void;
  onOpenChallengeModal: () => void;
  onOpenAdminDashboard?: () => void;
  onOpenGitHubSync?: () => void;
  trades?: any[];
}

export const Header: React.FC<HeaderProps> = ({
  currentTab,
  setCurrentTab,
  accounts,
  activeAccount,
  onSelectAccount,
  onUpdateProfile,
  onUpdateAccount,
  userProfile,
  onOpenWithdrawalModal,
  onOpenDepositModal,
  onOpenAuthModal,
  onLogout,
  onOpenChallengeModal,
  onOpenAdminDashboard,
  trades = [],
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileProfileOpen, setMobileProfileOpen] = useState(false);
  const [soundActive, setSoundActive] = useState(soundEngine.isEnabled());

  const ADMIN_EMAILS = ['shankavee44@gmail.com', 'admin@bft.io', 'viktor.v@quant-prop.io'];
  const isUserAdmin = Boolean(
    userProfile.isLoggedIn &&
      (userProfile.role === 'admin' ||
        userProfile.isAdmin ||
        ADMIN_EMAILS.includes((userProfile.email || '').toLowerCase().trim()))
  );

  const localWallets = readLocalFundedWallets();
  const safeActiveAccount =
    activeAccount && isSingleAccountEligible(activeAccount, localWallets)
      ? activeAccount
      : resolveFallbackActiveAccount(accounts, activeAccount?.id, localWallets);

  const authoritativeActiveBalance = getAuthoritativeAccountBalance(safeActiveAccount, userProfile);
  const isPersonalModeActive = isPersonalLiveAccount(safeActiveAccount);
  const isDemoModeActive = !safeActiveAccount || isDemoAccount(safeActiveAccount);

  useEffect(() => {
    const handleToggle = (e: any) => {
      setSoundActive(e.detail.enabled);
    };
    window.addEventListener('bft-sound-toggle', handleToggle);
    return () => {
      window.removeEventListener('bft-sound-toggle', handleToggle);
    };
  }, []);

  const handleToggleSound = () => {
    const next = soundEngine.toggle();
    setSoundActive(next);
  };

  const handleNavClick = (tabId: string) => {
    soundEngine.playUiClick();
    if (isRouteProtected(tabId) && !userProfile.isLoggedIn) {
      onOpenAuthModal('login');
      return;
    }
    setCurrentTab(tabId);
  };

  const scrollToLandingSection = (sectionId: string, fallbackTab: string) => {
    soundEngine.playUiClick();
    if (currentTab === 'home') {
      const el = document.getElementById(sectionId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth' });
        return;
      }
    }
    if (sectionId === 'about' && !userProfile.isLoggedIn) {
      setCurrentTab('home');
      setTimeout(() => {
        document.getElementById('about')?.scrollIntoView({ behavior: 'smooth' });
      }, 90);
      return;
    }
    setCurrentTab(fallbackTab);
  };

  const handleBrandClick = () => {
    if (userProfile.isLoggedIn) {
      setCurrentTab('terminal');
    } else {
      setCurrentTab('home');
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  };

  // Clean minimalist public navigation for unauthenticated visitors; full trader navigation when signed in
  const navItems = userProfile.isLoggedIn
    ? [
        { id: 'terminal', label: 'Trading' },
        { id: 'dashboard', label: 'Dashboard' },
        { id: 'pricing', label: 'Funding Plans' },
        { id: 'rules', label: 'Rules' },
        { id: 'affiliate', label: 'Affiliate' },
        { id: 'faq', label: 'Support' },
      ]
    : [
        { id: 'terminal', label: 'Trading' },
        { id: 'rules', label: 'Rules', sectionId: 'rules' },
        { id: 'faq', label: 'Support', sectionId: 'support' },
        { id: 'about', label: 'About', sectionId: 'about' },
      ];

  return (
    <header className="sticky top-0 z-[45] w-full max-w-[100vw] border-b border-white/10 bg-[#090b0f]">

      {/* Main Navigation Bar */}
      <div className="max-w-[1320px] mx-auto px-2.5 sm:px-6 lg:px-8 h-[52px] sm:h-[68px] flex items-center justify-between gap-1 sm:gap-4 font-sans">
        {/* Brand Logo & Single Clean Brand Name */}
        <button
          type="button"
          onClick={handleBrandClick}
          data-testid="header-brand-lockup"
          className="flex items-center gap-1.5 sm:gap-2.5 cursor-pointer group select-none shrink-0 py-1 text-left"
        >
          <BftLogo
            imgClassName="h-6 sm:h-9 w-auto"
            testId="header-bft-logo"
            alt="Binaryfundedtrader Logo"
          />
          {userProfile.isLoggedIn ? (
            <>
              <span className="sm:hidden text-[11px] font-bold tracking-tight text-white leading-none whitespace-nowrap">
                Binaryfundedtrader
              </span>
              <span className="hidden sm:inline text-lg font-bold tracking-[-0.015em] text-white leading-none whitespace-nowrap">
                Binaryfundedtrader
              </span>
            </>
          ) : (
            <span className="text-[15px] sm:text-lg font-bold tracking-[-0.015em] text-white leading-none whitespace-nowrap">
              Binaryfundedtrader
            </span>
          )}
        </button>

        {/* Center Nav Links — Clean Minimal Typography, No Pill Enclosures or Neon Badges */}
        <nav className="hidden lg:flex items-center gap-7">
          {navItems.map((item) => {
            const isActive = currentTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`nav-${item.id}-btn`}
                onClick={() => {
                  if (!userProfile.isLoggedIn && 'sectionId' in item && item.sectionId) {
                    scrollToLandingSection(
                      item.sectionId,
                      item.id === 'about' ? 'home' : item.id
                    );
                  } else {
                    handleNavClick(item.id);
                  }
                }}
                className={`text-[13.5px] font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'text-white font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Right Action Bar */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {userProfile.isLoggedIn ? (
            <>
              {/* Audio Toggle */}
              <button
                onClick={handleToggleSound}
                className={`hidden sm:flex p-2 rounded-xl border transition-colors cursor-pointer items-center justify-center ${
                  soundActive
                    ? 'bg-[#11141A] border-[#22C55E]/40 text-[#22C55E]'
                    : 'bg-[#11141A] border-white/[0.08] text-[#9BA3AF] hover:text-white'
                }`}
                title={soundActive ? 'Mute Sound Effects' : 'Enable Sound Effects'}
              >
                {soundActive ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>

              {/* Direct USDT (TRC-20) Deposit Button */}
              <button
                type="button"
                data-testid="header-deposit-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  if (onOpenDepositModal) onOpenDepositModal();
                  else onOpenChallengeModal();
                }}
                className="flex items-center justify-center gap-1 w-7 h-7 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 rounded-lg sm:rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#05130A] text-xs font-bold shadow-none sm:shadow-[0_6px_16px_-8px_rgba(34,197,94,0.55)] will-change-transform transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-[0.5px] active:scale-[0.97] cursor-pointer whitespace-nowrap shrink-0"
                title="Deposit Funds"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.6]" />
                <span className="hidden sm:inline">Deposit</span>
              </button>

              {/* Instant Withdraw Button */}
              <button
                onClick={onOpenWithdrawalModal}
                className="hidden sm:flex items-center justify-center gap-1 sm:px-2.5 sm:py-1.5 rounded-xl bg-[#11141A] hover:bg-[#171B23] border border-white/10 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                title="Withdrawals & Payouts"
              >
                <Zap className="w-3.5 h-3.5 text-[#22C55E]" />
                <span>Payout</span>
              </button>

              {/* Admin Command Center */}
              {isUserAdmin && onOpenAdminDashboard && (
                <button
                  type="button"
                  data-testid="header-admin-portal-btn"
                  onClick={onOpenAdminDashboard}
                  className="flex items-center justify-center gap-1.5 w-8 h-8 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 rounded-lg sm:rounded-xl bg-[#171B23] hover:bg-[#1E2430] border border-white/[0.14] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                  title="Open Administrative Command Center"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[#22C55E]" />
                  <span className="hidden sm:inline">Admin</span>
                </button>
              )}

              <QuotexAccountSwitcher
                userProfile={userProfile}
                accounts={accounts}
                activeAccount={activeAccount}
                onSelectAccount={onSelectAccount}
                onUpdateProfile={onUpdateProfile}
                onUpdateAccount={onUpdateAccount}
                onOpenDepositModal={onOpenDepositModal}
                onOpenWithdrawalModal={onOpenWithdrawalModal}
                onNavigateTab={handleNavClick}
                onLogout={onLogout}
              />
            </>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="header-login-btn"
                onClick={() => onOpenAuthModal('login')}
                className="px-3 py-1.5 sm:px-4 sm:py-2 rounded-lg bg-transparent hover:bg-white/[0.06] border border-white/[0.12] hover:border-white/25 text-xs sm:text-[13px] font-semibold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
              >
                <span>Sign In</span>
              </button>
              <button
                type="button"
                data-testid="header-register-btn"
                onClick={() => onOpenAuthModal('register')}
                className="hidden sm:flex px-4 py-2 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#05130A] text-[13px] font-bold items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
              >
                <span>Register</span>
              </button>
            </div>
          )}

          {/* Mobile Hamburger Toggle Button */}
          <button
            type="button"
            data-testid="mobile-menu-toggle-btn"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="lg:hidden w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-white cursor-pointer flex items-center justify-center active:opacity-75 transition-opacity duration-150 shrink-0"
            aria-label="Toggle Navigation Menu"
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X className="w-4 h-4 text-[#0ECB81]" /> : <Menu className="w-4 h-4 text-white" />}
          </button>
        </div>
      </div>

      {/* Slide-Down Mobile Drawer Menu (Minimalist Single-Level Matte Surface) */}
      {mobileMenuOpen && (
        <div
          data-testid="mobile-header-drawer"
          className="lg:hidden border-t border-white/[0.07] bg-[#090b0f] px-3.5 py-2.5 max-h-[calc(100dvh-52px)] overflow-y-auto bft-mobile-fade-in"
        >
          {userProfile.isLoggedIn ? (
            <div className="border-b border-white/[0.07] pb-2 mb-1.5">
              <button
                type="button"
                data-testid="mobile-profile-popover-trigger"
                onClick={() => setMobileProfileOpen(!mobileProfileOpen)}
                className="w-full py-2 px-1 flex items-center justify-between cursor-pointer active:opacity-80 transition-opacity text-left min-h-[48px]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {(() => {
                    const mobileCustomAvatar =
                      resolveCustomAvatarUrl(userProfile.avatarUrl, BUILTIN_AVATARS) ||
                      resolveCustomAvatarUrl(loadCustomAvatarBackup(userProfile), BUILTIN_AVATARS);
                    return mobileCustomAvatar ? (
                      <img
                        src={mobileCustomAvatar}
                        alt={userProfile.fullName || 'Trader'}
                        className="w-9 h-9 rounded-lg object-cover border border-white/15 shrink-0"
                      />
                    ) : (
                      <span className="w-9 h-9 rounded-lg bg-white/[0.04] border border-white/[0.08] flex items-center justify-center shrink-0">
                        <User className="w-4 h-4 text-[#9BA3AF]" />
                      </span>
                    );
                  })()}
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-white flex items-center gap-1.5 truncate">
                      <span className="truncate">{userProfile.fullName || userProfile.email}</span>
                      <span
                        className={`text-[9.5px] font-semibold uppercase shrink-0 ${
                          userProfile.kycStatus === 'verified' || userProfile.kycStatus === 'approved'
                            ? 'text-[#0ECB81]'
                            : userProfile.kycStatus === 'pending'
                            ? 'text-amber-400'
                            : 'text-[#8B94A3]'
                        }`}
                      >
                        ·{' '}
                        {userProfile.kycStatus === 'verified' || userProfile.kycStatus === 'approved'
                          ? 'Verified'
                          : userProfile.kycStatus === 'pending'
                          ? 'Pending'
                          : userProfile.kycStatus === 'rejected'
                          ? 'Rejected'
                          : 'Unverified'}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-[#8B94A3] mt-0.5 truncate tabular-nums">
                      <span className="text-[#0ECB81] font-mono font-semibold">
                        ${safeFormatCurrency(authoritativeActiveBalance)}
                      </span>
                      <span className="text-white/20 mx-1.5">·</span>
                      <span>{formatMobileAccountShortType(safeActiveAccount)}</span>
                    </div>
                  </div>
                </div>
                <ChevronDown
                  className={`w-4 h-4 text-[#8B94A3] transition-transform duration-150 shrink-0 ${
                    mobileProfileOpen ? 'rotate-180 text-[#0ECB81]' : ''
                  }`}
                />
              </button>

              {mobileProfileOpen && (
                <div className="mt-1 pt-1 border-t border-white/[0.06] divide-y divide-white/[0.05] text-[13px] bft-mobile-fade-in">
                  <button
                    type="button"
                    data-testid="mobile-profile-details-link"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setMobileProfileOpen(false);
                      handleNavClick('profile');
                    }}
                    className="w-full min-h-[44px] px-1.5 py-2 text-[#cbd5e1] active:text-white flex items-center justify-between font-medium cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <ProfileCircleAvatarIcon className="w-[17px] h-[17px] text-[#8B94A3] shrink-0" />
                      <span>Profile &amp; Personal Details</span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-[#6E7681] shrink-0" />
                  </button>

                  <button
                    type="button"
                    data-testid="mobile-kyc-link"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setMobileProfileOpen(false);
                      handleNavClick('kyc');
                    }}
                    className="w-full min-h-[44px] px-1.5 py-2 text-[#cbd5e1] active:text-white flex items-center justify-between font-medium cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <KycShieldCardIcon className="w-[17px] h-[17px] text-[#8B94A3] shrink-0" />
                      <span>KYC Verification</span>
                    </div>
                    <span
                      className={`text-[10px] font-semibold uppercase tracking-wide shrink-0 ${
                        userProfile.kycStatus === 'verified' || userProfile.kycStatus === 'approved'
                          ? 'text-[#0ECB81]'
                          : userProfile.kycStatus === 'pending'
                          ? 'text-amber-400'
                          : 'text-rose-400'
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
                  </button>

                  <button
                    type="button"
                    data-testid="mobile-security-link"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setMobileProfileOpen(false);
                      handleNavClick('security');
                    }}
                    className="w-full min-h-[44px] px-1.5 py-2 text-[#cbd5e1] active:text-white flex items-center justify-between font-medium cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <Lock className="w-4 h-4 text-[#8B94A3] shrink-0" />
                      <span>Security &amp; 2FA Settings</span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-[#6E7681] shrink-0" />
                  </button>

                  <button
                    type="button"
                    data-testid="mobile-[#141418]-link"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setMobileProfileOpen(false);
                      handleNavClick('withdrawals');
                    }}
                    className="w-full min-h-[44px] px-1.5 py-2 text-[#cbd5e1] active:text-white flex items-center justify-between font-medium cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <WithdrawalCardIcon className="w-[17px] h-[17px] text-[#8B94A3] shrink-0" />
                      <span>Withdrawals &amp; Payouts</span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-[#6E7681] shrink-0" />
                  </button>

                  <a
                    href="https://t.me/bft_admin"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="mobile-profile-support-desk-link"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setMobileProfileOpen(false);
                    }}
                    className="w-full min-h-[44px] px-1.5 py-2 text-[#cbd5e1] active:text-white flex items-center justify-between font-medium cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <SupportHeadsetIcon className="w-[17px] h-[17px] text-[#0ECB81] shrink-0" />
                      <span>Support Desk</span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-[#6E7681] shrink-0" />
                  </a>

                  {onLogout && (
                    <button
                      type="button"
                      data-testid="mobile-logout-btn"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        setMobileProfileOpen(false);
                        onLogout();
                      }}
                      className="w-full min-h-[44px] px-1.5 py-2 text-rose-400 active:opacity-80 flex items-center gap-2.5 font-semibold cursor-pointer"
                    >
                      <LogoutDoorIcon className="w-[17px] h-[17px] text-rose-400 shrink-0" />
                      <span>Log Out</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 pb-2.5 mb-1.5 border-b border-white/[0.07]">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAuthModal('login');
                }}
                className="py-2.5 px-3 rounded-lg bg-white/[0.04] border border-white/[0.1] text-xs font-semibold text-white flex items-center justify-center gap-1.5 min-h-[42px] cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5 text-slate-300" />
                <span>Sign In</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAuthModal('register');
                }}
                className="py-2.5 px-3 rounded-lg bg-[#0ECB81] hover:bg-[#15db8d] text-[#05130A] text-xs font-bold flex items-center justify-center gap-1.5 min-h-[42px] cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Register</span>
              </button>
            </div>
          )}

          {/* Single-Level Navigation Links */}
          <nav aria-label="Mobile Navigation" className="divide-y divide-white/[0.05] text-[13.5px]">
            {navItems.map((item) => {
              const isActive = currentTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    if (!userProfile.isLoggedIn && 'sectionId' in item && item.sectionId) {
                      scrollToLandingSection(
                        item.sectionId,
                        item.id === 'about' ? 'home' : item.id
                      );
                    } else {
                      handleNavClick(item.id);
                    }
                  }}
                  className={`w-full flex items-center justify-between px-1.5 py-2.5 min-h-[44px] text-left transition-colors cursor-pointer ${
                    isActive
                      ? 'text-white font-semibold'
                      : 'text-[#9BA3AF] active:text-white'
                  }`}
                >
                  <span>{item.label}</span>
                  {isActive && <span className="w-1.5 h-1.5 rounded-full bg-[#0ECB81]" />}
                </button>
              );
            })}
          </nav>

          {isUserAdmin && onOpenAdminDashboard && (
            <div className="pt-2 mt-1 border-t border-white/[0.07]">
              <button
                type="button"
                data-testid="mobile-admin-portal-btn"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAdminDashboard();
                }}
                className="w-full flex items-center justify-between px-2 py-2.5 min-h-[44px] rounded-lg bg-white/[0.04] text-white text-xs font-semibold cursor-pointer active:opacity-80"
              >
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#0ECB81]" />
                  <span>Admin Command Center</span>
                </div>
                <span className="text-[10px] uppercase font-semibold text-[#0ECB81]">
                  Superadmin
                </span>
              </button>
            </div>
          )}
        </div>
      )}

    </header>
  );
};
