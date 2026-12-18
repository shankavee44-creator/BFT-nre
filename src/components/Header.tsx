import React, { useState, useEffect } from 'react';
import {
  Zap,
  ChevronDown,
  ArrowUpRight,
  Volume2,
  VolumeX,
  LogIn,
  UserPlus,
  LogOut,
  Lock,
  Menu,
  ChevronRight,
  User,
  Award,
  ShieldCheck,
  Send,
  X,
} from 'lucide-react';
import { TradingAccount, UserProfile, PromoCodeType } from '../types';
import { CryptoTickerBar } from './CryptoTickerBar';
import { soundEngine } from '../utils/soundEffects';
import {
  isChallengeBadgeAccount,
  isPersonalLiveAccount,
  isDemoAccount,
} from '../utils/propRules';
import { getAuthoritativeAccountBalance } from '../utils/supabaseRealtimeSync';
import { isRouteProtected } from '../utils/authRouting';
import { BUILTIN_AVATARS } from '../utils/storage';
import { BftLogo } from './BftLogo';
import { QuotexAccountSwitcher } from './QuotexAccountSwitcher';
import { QuotexLeaderboardModal } from './QuotexLeaderboardModal';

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
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);

  const ADMIN_EMAILS = ['shankavee44@gmail.com', 'admin@bft.io', 'viktor.v@quant-prop.io'];
  const isUserAdmin = Boolean(
    userProfile.isLoggedIn &&
      (userProfile.role === 'admin' ||
        userProfile.isAdmin ||
        ADMIN_EMAILS.includes((userProfile.email || '').toLowerCase().trim()))
  );

  const authoritativeActiveBalance = getAuthoritativeAccountBalance(activeAccount, userProfile);
  const isPersonalModeActive = isPersonalLiveAccount(activeAccount);
  const isDemoModeActive = !activeAccount || isDemoAccount(activeAccount);

  useEffect(() => {
    const handleToggle = (e: any) => {
      setSoundActive(e.detail.enabled);
    };
    const handleOpenLeaderboard = () => {
      setLeaderboardOpen(true);
    };
    window.addEventListener('bft-sound-toggle', handleToggle);
    window.addEventListener('bft-open-leaderboard-modal', handleOpenLeaderboard);
    return () => {
      window.removeEventListener('bft-sound-toggle', handleToggle);
      window.removeEventListener('bft-open-leaderboard-modal', handleOpenLeaderboard);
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
    <header className="sticky top-0 z-[45] w-full max-w-[100vw] border-b border-white/[0.08] bg-[#07080A]/95">
      {/* Live Institutional Payout Ticker Feed (Authenticated app views only so public landing stays clean) */}
      {userProfile.isLoggedIn && (
        <CryptoTickerBar onSelectPair={() => setLeaderboardOpen(true)} />
      )}

      {/* Main Navigation Bar */}
      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-[70px] flex items-center justify-between gap-4 font-sans">
        {/* Brand Logo & Single Clean Brand Name */}
        <button
          type="button"
          onClick={handleBrandClick}
          data-testid="header-brand-lockup"
          className="flex items-center gap-2.5 cursor-pointer group select-none shrink-0 py-1 text-left"
        >
          <BftLogo
            imgClassName="h-8 sm:h-9 w-auto"
            testId="header-bft-logo"
            alt="Binaryfundedtrader Logo"
          />
          <span className="text-[15px] sm:text-lg font-bold tracking-[-0.015em] text-white leading-none whitespace-nowrap">
            Binaryfundedtrader
          </span>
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
        <div className="flex items-center gap-2 shrink-0">
          {userProfile.isLoggedIn ? (
            <>
              {/* Audio Toggle */}
              <button
                onClick={handleToggleSound}
                className={`p-2 rounded-xl border transition-all cursor-pointer flex items-center justify-center ${
                  soundActive
                    ? 'bg-[#11141A] border-[#22C55E]/40 text-[#22C55E]'
                    : 'bg-[#11141A] border-white/[0.08] text-[#9BA3AF] hover:text-white'
                }`}
                title={soundActive ? 'Mute Sound Effects' : 'Enable Sound Effects'}
              >
                {soundActive ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>

              {/* Daily Top 15 Leaderboard Button */}
              <button
                type="button"
                data-testid="header-leaderboard-btn"
                onClick={() => setLeaderboardOpen(true)}
                title="Open Daily Top 15 Leaderboard"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#11141A] hover:bg-[#171B23] border border-white/[0.08] text-[#F5F7FA] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                <Award className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
                <span className="hidden sm:inline">Leaderboard</span>
              </button>

              {/* Direct USDT (TRC-20) Deposit Button */}
              {onOpenDepositModal && (
                <button
                  type="button"
                  data-testid="header-deposit-btn"
                  onClick={onOpenDepositModal}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#05130A] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>+ Deposit</span>
                </button>
              )}

              {/* Guided Tour Button */}
              <button
                type="button"
                data-testid="header-onboarding-tour-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  window.dispatchEvent(new CustomEvent('bft-open-onboarding-tour'));
                }}
                title="Start Interactive Platform Tour"
                className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#11141A] hover:bg-[#171B23] border border-white/[0.08] text-[#F5F7FA] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>Tour</span>
              </button>

              {/* Instant Withdraw Button */}
              <button
                onClick={onOpenWithdrawalModal}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#11141A] hover:bg-[#171B23] border border-white/[0.08] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                <Zap className="w-3.5 h-3.5 text-[#22C55E]" />
                <span className="hidden sm:inline">Payout</span>
              </button>

              {/* Admin Command Center */}
              {isUserAdmin && onOpenAdminDashboard && (
                <button
                  type="button"
                  data-testid="header-admin-portal-btn"
                  onClick={onOpenAdminDashboard}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#171B23] hover:bg-[#1E2430] border border-white/[0.14] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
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
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                data-testid="header-login-btn"
                onClick={() => onOpenAuthModal('login')}
                className="px-4 py-2 rounded-lg bg-transparent hover:bg-white/[0.06] border border-white/[0.12] hover:border-white/25 text-[13px] font-semibold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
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
            className="lg:hidden p-2 rounded-lg bg-[#11141A] hover:bg-[#171B23] border border-white/[0.1] text-white cursor-pointer flex items-center justify-center transition-colors"
            aria-label="Toggle Navigation Menu"
          >
            {mobileMenuOpen ? <X className="w-4 h-4 text-[#22C55E]" /> : <Menu className="w-4 h-4 text-white" />}
          </button>
        </div>
      </div>

      {/* Slide-Down Mobile Drawer Menu */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-white/[0.08] bg-[#07080A] px-4 py-4 space-y-4">
          {/* Mobile Drawer Brand Header */}
          <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
            <div className="flex items-center gap-2.5">
              <BftLogo
                imgClassName="h-8 w-auto"
                testId="mobile-drawer-bft-logo"
                alt="Binaryfundedtrader Logo"
              />
              <span className="text-sm font-bold text-white tracking-tight">
                Binaryfundedtrader
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="p-1.5 rounded-lg bg-white/5 text-slate-400 hover:text-white"
              aria-label="Close Menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {userProfile.isLoggedIn ? (
            <div className="rounded-xl bg-[#13171d] border border-white/[0.08] overflow-hidden">
              <button
                type="button"
                data-testid="mobile-profile-popover-trigger"
                onClick={() => setMobileProfileOpen(!mobileProfileOpen)}
                className="w-full p-3 flex items-center justify-between cursor-pointer hover:bg-white/5 transition-colors text-left min-h-[50px]"
              >
                <div className="flex items-center gap-2.5 truncate">
                  <img
                    src={userProfile.avatarUrl || BUILTIN_AVATARS[0]}
                    alt={userProfile.fullName || 'Trader'}
                    className="w-9 h-9 rounded-lg object-cover ring-1 ring-white/20 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white flex items-center gap-1.5 truncate">
                      <span className="truncate">{userProfile.fullName || userProfile.email}</span>
                      <span
                        className={`text-[9px] px-1.5 py-0.5 rounded font-bold uppercase shrink-0 ${
                          userProfile.kycStatus === 'verified'
                            ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                            : 'bg-white/10 text-slate-300 border border-white/15'
                        }`}
                      >
                        {userProfile.kycStatus}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                      Balance:{' '}
                      <span className="text-[#00c864] font-semibold tabular-nums">
                        ${authoritativeActiveBalance.toLocaleString('en-US', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </span>{' '}
                      ({isPersonalModeActive
                        ? 'Live'
                        : isDemoModeActive
                        ? 'Demo'
                        : isChallengeBadgeAccount(activeAccount)
                        ? 'Funded'
                        : activeAccount?.id})
                    </div>
                  </div>
                </div>
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 transition-transform duration-200 shrink-0 ${
                    mobileProfileOpen ? 'rotate-180 text-[#00c864]' : ''
                  }`}
                />
              </button>

              {mobileProfileOpen && (
                <div className="p-2 border-t border-white/[0.08] bg-[#0e1116] space-y-1 text-xs">
                  <button
                    type="button"
                    data-testid="mobile-profile-details-link"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setMobileProfileOpen(false);
                      handleNavClick('dashboard');
                    }}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg hover:bg-white/5 text-slate-200 hover:text-white flex items-center justify-between font-medium cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <User className="w-4 h-4 text-[#00c864] shrink-0" />
                      <span>Profile &amp; Personal Details</span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </button>

                  <button
                    type="button"
                    data-testid="mobile-kyc-link"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setMobileProfileOpen(false);
                      handleNavClick('dashboard');
                    }}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg hover:bg-white/5 text-slate-200 hover:text-white flex items-center justify-between font-medium cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <ShieldCheck className="w-4 h-4 text-[#00c864] shrink-0" />
                      <span>KYC Verification</span>
                    </div>
                    <span className="text-[10px] uppercase text-slate-400">{userProfile.kycStatus}</span>
                  </button>

                  <button
                    type="button"
                    data-testid="mobile-security-link"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setMobileProfileOpen(false);
                      handleNavClick('dashboard');
                    }}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg hover:bg-white/5 text-slate-200 hover:text-white flex items-center justify-between font-medium cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <Lock className="w-4 h-4 text-slate-300 shrink-0" />
                      <span>Security &amp; 2FA Settings</span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </button>

                  <button
                    type="button"
                    data-testid="mobile-[#141418]-link"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setMobileProfileOpen(false);
                      handleNavClick('withdrawals');
                    }}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg hover:bg-white/5 text-slate-200 hover:text-white flex items-center justify-between font-medium cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <Zap className="w-4 h-4 text-[#00c864] shrink-0" />
                      <span>Withdrawals &amp; Payouts</span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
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
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg hover:bg-white/5 text-slate-200 hover:text-white flex items-center justify-between font-medium cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <Send className="w-4 h-4 text-[#00c864] shrink-0" />
                      <span>Support Desk</span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </a>

                  {onLogout && (
                    <div className="pt-2 border-t border-white/[0.08] mt-1">
                      <button
                        type="button"
                        data-testid="mobile-logout-btn"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          setMobileProfileOpen(false);
                          onLogout();
                        }}
                        className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 flex items-center justify-between font-semibold cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5">
                          <LogOut className="w-4 h-4 text-rose-400 shrink-0" />
                          <span>Log Out</span>
                        </div>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAuthModal('login');
                }}
                className="py-2.5 px-3 rounded-lg bg-[#13171d] border border-white/[0.12] text-xs font-semibold text-white flex items-center justify-center gap-1.5 min-h-[44px]"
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
                className="py-2.5 px-3 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#05130A] text-xs font-bold flex items-center justify-center gap-1.5 min-h-[44px]"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Register</span>
              </button>
            </div>
          )}

          {/* Navigation Links */}
          <div className="grid grid-cols-1 gap-1 text-sm">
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
                  className={`flex items-center justify-between p-3 min-h-[44px] rounded-lg text-left transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#11141A] text-white font-semibold border border-white/[0.08]'
                      : 'text-[#F5F7FA]/80 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <span>{item.label}</span>
                  {isActive && <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E]" />}
                </button>
              );
            })}

            <a
              href="https://t.me/bft_admin"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="mobile-drawer-support-desk-link"
              onClick={() => setMobileMenuOpen(false)}
              className="flex items-center justify-between p-3 min-h-[44px] rounded-lg text-left transition-colors cursor-pointer text-[#F5F7FA]/80 hover:text-white hover:bg-white/5"
            >
              <span className="flex items-center gap-2">
                <Send className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
                <span>Support Desk (@bft_admin)</span>
              </span>
            </a>
          </div>

          {isUserAdmin && onOpenAdminDashboard && (
            <button
              type="button"
              data-testid="mobile-admin-portal-btn"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenAdminDashboard();
              }}
              className="w-full flex items-center justify-between p-3 rounded-xl bg-[#171B23] hover:bg-[#1E2430] border border-white/[0.14] text-white text-xs font-bold cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#22C55E]" />
                <span>Admin Command Center</span>
              </div>
              <span className="text-[10px] uppercase font-bold bg-white/10 px-2 py-0.5 rounded">
                Superadmin
              </span>
            </button>
          )}

          <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenChallengeModal();
              }}
              className="flex-1 py-2.5 px-4 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#05130A] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>Get Funded</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Authenticated Mobile Quick Submenu */}
      {userProfile.isLoggedIn && (
        <div className="lg:hidden flex items-center gap-1 border-t border-white/[0.08] bg-[#07080A] py-2 px-2 text-xs overflow-x-auto no-scrollbar">
          {[
            { id: 'terminal', label: 'Trading' },
            { id: 'dashboard', label: 'Dashboard' },
            { id: 'pricing', label: 'Plans' },
            { id: 'rules', label: 'Rules' },
            { id: 'affiliate', label: 'Affiliates' },
            { id: 'withdrawals', label: 'Payouts' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => handleNavClick(tab.id)}
              className={`px-3 py-1.5 rounded-lg font-semibold text-xs whitespace-nowrap cursor-pointer flex items-center gap-1 transition-colors ${
                currentTab === tab.id
                  ? 'bg-[#22C55E] text-[#05130A] font-bold'
                  : 'text-[#F5F7FA]/80 hover:text-white bg-[#11141A]'
              }`}
            >
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Global Leaderboard Modal */}
      <QuotexLeaderboardModal
        isOpen={leaderboardOpen}
        onClose={() => setLeaderboardOpen(false)}
        userProfit={
          activeAccount
            ? Number((activeAccount.currentBalance - activeAccount.initialBalance).toFixed(2))
            : 0
        }
        userName={
          userProfile.fullName ||
          userProfile.full_name ||
          userProfile.display_name ||
          userProfile.username ||
          userProfile.email ||
          'Trader'
        }
        userProfile={userProfile}
        userCountry={userProfile.country || 'Sri Lanka'}
        userAccountId={activeAccount?.id || 'ACTIVE'}
        activeAccount={activeAccount}
        accounts={accounts}
        trades={trades}
      />
    </header>
  );
};
