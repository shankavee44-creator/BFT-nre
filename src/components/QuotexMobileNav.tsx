import React, { useState } from 'react';
import {
  LineChart,
  Zap,
  MessageSquare,
  User,
  MoreHorizontal,
  LayoutDashboard,
  Wallet,
  CreditCard,
  ShieldCheck,
  Users,
  Volume2,
  VolumeX,
  Plus,
  X,
} from 'lucide-react';
import { soundEngine } from '../utils/soundEffects';
import { BftLogo } from './BftLogo';

interface QuotexMobileNavProps {
  activeTab: 'chart' | 'signals' | 'chat' | 'hub';
  onChangeTab: (tab: 'chart' | 'signals' | 'chat' | 'hub') => void;
  onOpenSignalsDrawer: () => void;
  onOpenRules?: () => void;
  onNavigateToHub: () => void;
  onNavigateTab?: (tab: string) => void;
  onOpenDepositModal?: () => void;
  onResetChartPan?: () => void;
  isSoundMuted: boolean;
  onToggleSound: () => void;
  onOpenLiveChat?: () => void;
  unreadChatCount?: number;
  signalsCount?: number;
}

export const QuotexMobileNav: React.FC<QuotexMobileNavProps> = React.memo(
  ({
    activeTab,
    onChangeTab,
    onOpenSignalsDrawer,
    onNavigateToHub,
    onNavigateTab,
    onOpenDepositModal,
    isSoundMuted,
    onToggleSound,
    onOpenLiveChat,
    unreadChatCount = 0,
    signalsCount = 3,
  }) => {
    const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);

    return (
      <>
        {/* Sleek 5-Item Mobile Bottom Navigation Bar */}
        <nav
          data-testid="quotex-mobile-nav"
          aria-label="Mobile Terminal Navigation"
          className="md:hidden h-[54px] shrink-0 z-40 bg-[#090b0f] border-t border-white/10 px-1 grid grid-cols-5 items-center select-none safe-area-pb max-w-[100vw] overflow-x-hidden w-full mobile-trading-controls"
        >
          {/* 1. Chart */}
          <button
            type="button"
            data-testid="mobile-nav-chart"
            onClick={() => {
              onChangeTab('chart');
              soundEngine.playUiClick();
            }}
            className={`flex flex-col items-center justify-center h-full transition-colors cursor-pointer ${
              activeTab === 'chart'
                ? 'text-[#0ECB81]'
                : 'text-[#8B94A3] hover:text-white'
            }`}
          >
            <LineChart className="w-[19px] h-[19px] mb-0.5 stroke-[2]" />
            <span className="text-[10px] font-medium tracking-tight leading-none">Chart</span>
          </button>

          {/* 2. Live Chat */}
          <button
            type="button"
            data-testid="mobile-nav-chat"
            onClick={() => {
              onChangeTab('chat');
              onOpenLiveChat?.();
              soundEngine.playUiClick();
            }}
            className={`flex flex-col items-center justify-center h-full relative transition-colors cursor-pointer ${
              activeTab === 'chat'
                ? 'text-[#0ECB81]'
                : 'text-[#8B94A3] hover:text-white'
            }`}
          >
            <div className="relative">
              <MessageSquare className="w-[19px] h-[19px] mb-0.5 stroke-[1.9]" />
              {unreadChatCount > 0 && (
                <span className="absolute -top-1 -right-2 bg-[#0ECB81] text-[#070A0D] text-[8.5px] font-bold px-1 rounded-full min-w-[14px] h-[14px] flex items-center justify-center leading-none tabular-nums">
                  {unreadChatCount > 9 ? '9+' : unreadChatCount}
                </span>
              )}
            </div>
            <span className="text-[10px] font-medium tracking-tight leading-none whitespace-nowrap">
              Live Chat
            </span>
          </button>

          {/* 3. Profile / KYC */}
          <button
            type="button"
            data-testid="mobile-nav-hub"
            onClick={() => {
              onChangeTab('hub');
              onNavigateToHub();
              soundEngine.playUiClick();
            }}
            className={`flex flex-col items-center justify-center h-full transition-colors cursor-pointer ${
              activeTab === 'hub'
                ? 'text-[#0ECB81]'
                : 'text-[#8B94A3] hover:text-white'
            }`}
          >
            <User className="w-[19px] h-[19px] mb-0.5 stroke-[1.9]" />
            <span className="text-[10px] font-medium tracking-tight leading-none whitespace-nowrap">
              Profile/KYC
            </span>
          </button>

          {/* 4. Signals */}
          <button
            type="button"
            data-testid="mobile-nav-signals"
            onClick={() => {
              onChangeTab('signals');
              onOpenSignalsDrawer();
              soundEngine.playUiClick();
            }}
            className={`flex flex-col items-center justify-center h-full relative transition-colors cursor-pointer ${
              activeTab === 'signals'
                ? 'text-[#0ECB81]'
                : 'text-[#8B94A3] hover:text-white'
            }`}
          >
            <div className="relative">
              <Zap className="w-[19px] h-[19px] mb-0.5 stroke-[1.9]" />
              {signalsCount > 0 && (
                <span className="absolute -top-1.5 -right-2.5 bg-[#0ECB81] text-[#05100A] text-[9px] font-bold px-1 rounded-full min-w-[15px] h-[15px] flex items-center justify-center leading-none tabular-nums">
                  {signalsCount}
                </span>
              )}
            </div>
            <span className="text-[10px] font-medium tracking-tight leading-none">Signals</span>
          </button>

          {/* 5. More */}
          <button
            type="button"
            data-testid="mobile-nav-more"
            onClick={() => {
              setIsMoreMenuOpen(true);
              soundEngine.playUiClick();
            }}
            className={`flex flex-col items-center justify-center h-full transition-colors cursor-pointer ${
              isMoreMenuOpen ? 'text-white' : 'text-[#8B94A3] hover:text-white'
            }`}
          >
            <MoreHorizontal className="w-[19px] h-[19px] mb-0.5 stroke-[2]" />
            <span className="text-[10px] font-medium tracking-tight leading-none">More</span>
          </button>
        </nav>

        {/* Minimalist Matte-Dark Slide-Up Sheet for More Options (Strict PC Parity) */}
        {isMoreMenuOpen && (
          <div
            data-testid="mobile-more-sheet-overlay"
            className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex flex-col justify-end md:hidden"
            onClick={() => setIsMoreMenuOpen(false)}
          >
            <div
              data-testid="mobile-more-sheet"
              className="bg-[#090b0f] border-t border-white/10 rounded-t-2xl p-4 shadow-2xl max-h-[80vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1 bg-white/15 rounded-full mx-auto mb-3" />

              <div className="flex items-center justify-between pb-3 border-b border-white/[0.08] mb-3">
                <div className="flex items-center gap-2">
                  <BftLogo
                    imgClassName="h-6 w-6"
                    testId="mobile-sheet-bft-logo"
                    alt="BFT Logo"
                  />
                  <span className="text-sm font-semibold text-white tracking-tight">
                    Navigation & Settings
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Close More Menu"
                  onClick={() => setIsMoreMenuOpen(false)}
                  className="text-[#8B94A3] hover:text-white p-1.5 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <button
                  type="button"
                  data-testid="mobile-sheet-dashboard"
                  onClick={() => {
                    setIsMoreMenuOpen(false);
                    soundEngine.playUiClick();
                    onNavigateTab?.('dashboard');
                  }}
                  className="flex items-center gap-2.5 p-3 rounded-xl bg-[#11151d] hover:bg-[#171c26] border border-white/10 text-left transition-colors cursor-pointer"
                >
                  <LayoutDashboard className="w-4 h-4 text-[#0ECB81] shrink-0" />
                  <div>
                    <div className="font-semibold text-white">Dashboard</div>
                    <div className="text-[10px] text-[#8B94A3]">Accounts & metrics</div>
                  </div>
                </button>

                <button
                  type="button"
                  data-testid="mobile-sheet-withdrawals"
                  onClick={() => {
                    setIsMoreMenuOpen(false);
                    soundEngine.playUiClick();
                    onNavigateTab?.('withdrawals');
                  }}
                  className="flex items-center gap-2.5 p-3 rounded-xl bg-[#11151d] hover:bg-[#171c26] border border-white/10 text-left transition-colors cursor-pointer"
                >
                  <Wallet className="w-4 h-4 text-[#0ECB81] shrink-0" />
                  <div>
                    <div className="font-semibold text-white">Withdrawals</div>
                    <div className="text-[10px] text-[#8B94A3]">Payouts & trades</div>
                  </div>
                </button>

                <button
                  type="button"
                  data-testid="mobile-sheet-pricing"
                  onClick={() => {
                    setIsMoreMenuOpen(false);
                    soundEngine.playUiClick();
                    onNavigateTab?.('pricing');
                  }}
                  className="flex items-center gap-2.5 p-3 rounded-xl bg-[#11151d] hover:bg-[#171c26] border border-white/10 text-left transition-colors cursor-pointer"
                >
                  <CreditCard className="w-4 h-4 text-[#CBD5E1] shrink-0" />
                  <div>
                    <div className="font-semibold text-white">Funded Plans</div>
                    <div className="text-[10px] text-[#8B94A3]">Direct funded tiers</div>
                  </div>
                </button>

                <button
                  type="button"
                  data-testid="mobile-sheet-rules"
                  onClick={() => {
                    setIsMoreMenuOpen(false);
                    soundEngine.playUiClick();
                    onNavigateTab?.('rules');
                  }}
                  className="flex items-center gap-2.5 p-3 rounded-xl bg-[#11151d] hover:bg-[#171c26] border border-white/10 text-left transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-[#CBD5E1] shrink-0" />
                  <div>
                    <div className="font-semibold text-white">Trading Rules</div>
                    <div className="text-[10px] text-[#8B94A3]">Drawdowns & limits</div>
                  </div>
                </button>

                <button
                  type="button"
                  data-testid="mobile-sheet-affiliates"
                  onClick={() => {
                    setIsMoreMenuOpen(false);
                    soundEngine.playUiClick();
                    onNavigateTab?.('affiliate');
                  }}
                  className="flex items-center gap-2.5 p-3 rounded-xl bg-[#11151d] hover:bg-[#171c26] border border-white/10 text-left transition-colors cursor-pointer"
                >
                  <Users className="w-4 h-4 text-[#CBD5E1] shrink-0" />
                  <div>
                    <div className="font-semibold text-white">Affiliates</div>
                    <div className="text-[10px] text-[#8B94A3]">10% / 5% / 8% rewards</div>
                  </div>
                </button>

                <button
                  type="button"
                  data-testid="mobile-sheet-sound-toggle"
                  onClick={() => {
                    onToggleSound();
                    soundEngine.playUiClick();
                  }}
                  className="flex items-center gap-2.5 p-3 rounded-xl bg-[#11151d] hover:bg-[#171c26] border border-white/10 text-left transition-colors cursor-pointer"
                >
                  {isSoundMuted ? (
                    <VolumeX className="w-4 h-4 text-rose-400 shrink-0" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-[#0ECB81] shrink-0" />
                  )}
                  <div>
                    <div className="font-semibold text-white">
                      Sound: {isSoundMuted ? 'Muted' : 'On'}
                    </div>
                    <div className="text-[10px] text-[#8B94A3]">Order audio cues</div>
                  </div>
                </button>
              </div>

              {onOpenDepositModal && (
                <button
                  type="button"
                  data-testid="mobile-sheet-deposit-btn"
                  onClick={() => {
                    setIsMoreMenuOpen(false);
                    soundEngine.playUiClick();
                    onOpenDepositModal();
                  }}
                  className="mt-3 w-full h-10 rounded-xl bg-[#0ECB81] hover:bg-[#15db8d] text-[#05120A] font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                  <span>Deposit Funds</span>
                </button>
              )}
            </div>
          </div>
        )}
      </>
    );
  }
);

QuotexMobileNav.displayName = 'QuotexMobileNav';
