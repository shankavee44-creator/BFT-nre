import React, { useState } from 'react';
import {
  LineChart,
  Zap,
  MessageSquare,
  User,
  MoreHorizontal,
  Trophy,
  BookOpen,
  Volume2,
  VolumeX,
  Target,
  ExternalLink,
  Shield,
  X,
  Clock,
  Sparkles,
  Users,
} from 'lucide-react';
import { soundEngine } from '../utils/soundEffects';
import { BftLogo } from './BftLogo';

interface QuotexMobileNavProps {
  activeTab: 'chart' | 'signals' | 'chat' | 'hub';
  onChangeTab: (tab: 'chart' | 'signals' | 'chat' | 'hub') => void;
  onOpenSignalsDrawer: () => void;
  onOpenLeaderboard: () => void;
  onOpenRules: () => void;
  onNavigateToHub: () => void;
  onResetChartPan: () => void;
  isSoundMuted: boolean;
  onToggleSound: () => void;
  onOpenCopyTrading: () => void;
  onOpenLiveChat?: () => void;
  unreadChatCount?: number;
  signalsCount?: number;
}

export const QuotexMobileNav: React.FC<QuotexMobileNavProps> = React.memo(({
  activeTab,
  onChangeTab,
  onOpenSignalsDrawer,
  onOpenLeaderboard,
  onOpenRules,
  onNavigateToHub,
  onResetChartPan,
  isSoundMuted,
  onToggleSound,
  onOpenCopyTrading,
  onOpenLiveChat,
  unreadChatCount = 0,
  signalsCount = 3,
}) => {
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);

  return (
    <>
      {/* Bottom Navigation Bar for Mobile Terminal */}
      <nav
        data-testid="quotex-mobile-nav"
        style={{ willChange: 'transform', transform: 'translateZ(0)' }}
        className="md:hidden h-[48px] shrink-0 z-40 bg-[#0B0D10] border-t border-white/[0.08] py-0.5 px-1 flex items-center justify-around select-none safe-area-pb max-w-[100vw] overflow-x-hidden w-full hw-accelerate gpu-accelerated mobile-trading-controls"
      >
        {/* Chart Button */}
        <button
          type="button"
          data-testid="mobile-nav-chart"
          onClick={() => {
            onChangeTab('chart');
            soundEngine.playUiClick();
          }}
          className={`flex flex-col items-center justify-center flex-1 min-h-[44px] py-1 transition-colors cursor-pointer ${
            activeTab === 'chart'
              ? 'text-[#22C55E]'
              : 'text-[#9BA3AF] hover:text-white'
          }`}
        >
          <LineChart className="w-5 h-5 mb-0.5" />
          <span className="text-[10px] font-medium tracking-tight">Chart</span>
        </button>

        {/* Live Chat Button */}
        {onOpenLiveChat ? (
          <button
            type="button"
            data-testid="mobile-nav-chat"
            onClick={() => {
              onChangeTab('chat');
              onOpenLiveChat();
              soundEngine.playUiClick();
            }}
            className={`flex flex-col items-center justify-center flex-1 min-h-[44px] py-1 relative transition-colors cursor-pointer ${
              activeTab === 'chat'
                ? 'text-[#22C55E]'
                : 'text-[#9BA3AF] hover:text-white'
            }`}
          >
            <div className="relative">
              <MessageSquare className="w-5 h-5 mb-0.5" />
              {unreadChatCount > 0 && (
                <span className="absolute -top-1 -right-2 bg-[#22C55E] text-[#07080A] text-[8px] font-black px-1 rounded-full min-w-[13px] text-center leading-3">
                  {unreadChatCount > 9 ? '9+' : unreadChatCount}
                </span>
              )}
            </div>
            <span className="text-[10px] font-medium tracking-tight">Live Chat</span>
          </button>
        ) : (
          <a
            href="https://t.me/bft_admin"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="mobile-nav-chat"
            onClick={() => {
              soundEngine.playUiClick();
            }}
            className={`flex flex-col items-center justify-center flex-1 min-h-[44px] py-1 relative transition-colors cursor-pointer ${
              activeTab === 'chat'
                ? 'text-[#22C55E]'
                : 'text-[#9BA3AF] hover:text-white'
            }`}
          >
            <div className="relative">
              <MessageSquare className="w-5 h-5 mb-0.5" />
              <span className="absolute -top-1 -right-2 bg-[#22C55E] text-black text-[8px] font-black px-1 rounded-full min-w-[13px] text-center leading-3">
                1
              </span>
            </div>
            <span className="text-[10px] font-medium tracking-tight">Support Desk</span>
          </a>
        )}

        {/* Profile / KYC Button */}
        <button
          type="button"
          data-testid="mobile-nav-hub"
          onClick={() => {
            onChangeTab('hub');
            onNavigateToHub();
            soundEngine.playUiClick();
          }}
          className={`flex flex-col items-center justify-center flex-1 min-h-[44px] py-1 transition-colors cursor-pointer ${
            activeTab === 'hub'
              ? 'text-[#22C55E]'
              : 'text-[#9BA3AF] hover:text-white'
          }`}
        >
          <User className="w-5 h-5 mb-0.5" />
          <span className="text-[10px] font-medium tracking-tight">Profile/KYC</span>
        </button>

        {/* Leaderboard / Achievements Button */}
        <button
          type="button"
          data-testid="mobile-nav-leaderboard"
          onClick={() => {
            onOpenLeaderboard();
            soundEngine.playUiClick();
          }}
          className="flex flex-col items-center justify-center flex-1 min-h-[44px] py-1 relative text-[#9BA3AF] hover:text-white transition-colors cursor-pointer"
        >
          <div className="relative">
            <Trophy className="w-5 h-5 mb-0.5" />
            <span className="absolute -top-1 -right-2.5 bg-white/90 text-[#07080A] text-[8px] font-black px-1 rounded-full min-w-[14px] text-center leading-3">
              20
            </span>
          </div>
          <span className="text-[10px] font-medium tracking-tight">Leaders</span>
        </button>

        {/* Signals Quick Tab */}
        <button
          type="button"
          data-testid="mobile-nav-signals"
          onClick={() => {
            onChangeTab('signals');
            onOpenSignalsDrawer();
            soundEngine.playUiClick();
          }}
          className={`flex flex-col items-center justify-center flex-1 min-h-[44px] py-1 relative transition-colors cursor-pointer ${
            activeTab === 'signals'
              ? 'text-[#22C55E]'
              : 'text-[#9BA3AF] hover:text-white'
          }`}
        >
          <div className="relative">
            <Zap className="w-5 h-5 mb-0.5" />
            {signalsCount > 0 && (
              <span className="absolute -top-1 -right-2 bg-[#22C55E] text-slate-950 text-[9px] font-black px-1 rounded-full min-w-[14px] text-center leading-3">
                {signalsCount}
              </span>
            )}
          </div>
          <span className="text-[10px] font-medium tracking-tight">Signals</span>
        </button>

        {/* More Menu (...) */}
        <button
          type="button"
          data-testid="mobile-nav-more"
          onClick={() => {
            setIsMoreMenuOpen(true);
            soundEngine.playUiClick();
          }}
          className="flex flex-col items-center justify-center flex-1 min-h-[44px] py-1 text-[#9BA3AF] hover:text-white transition-colors cursor-pointer"
        >
          <MoreHorizontal className="w-5 h-5 mb-0.5" />
          <span className="text-[10px] font-medium tracking-tight">More</span>
        </button>
      </nav>

      {/* Slide-Up Bottom Sheet for More Options */}
      {isMoreMenuOpen && (
        <div
          data-testid="mobile-more-sheet-overlay"
          className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex flex-col justify-end md:hidden animate-fade-in"
          onClick={() => setIsMoreMenuOpen(false)}
        >
          <div
            data-testid="mobile-more-sheet"
            className="bg-[#11141A] border-t border-white/[0.1] rounded-t-2xl p-4 shadow-2xl max-h-[80vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sheet Handle */}
            <div className="w-10 h-1 bg-white/15 rounded-full mx-auto mb-3" />

            <div className="flex items-center justify-between pb-3 border-b border-white/[0.08] mb-3">
              <div className="flex items-center gap-2">
                <BftLogo
                  imgClassName="h-7 w-auto"
                  testId="mobile-sheet-bft-logo"
                  alt="BFT Bull Logo"
                />
                <span className="text-sm font-bold text-white tracking-wide">Terminal Controls & Tools</span>
                <span className="text-[10px] bg-white/[0.06] text-[#F5F7FA] border border-white/[0.1] px-2 py-0.5 rounded font-mono font-semibold">BFT OTC</span>
              </div>
              <button
                type="button"
                onClick={() => setIsMoreMenuOpen(false)}
                className="text-[#9BA3AF] hover:text-white p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              {/* Leaderboard */}
              <button
                type="button"
                data-testid="mobile-sheet-leaderboard"
                onClick={() => {
                  setIsMoreMenuOpen(false);
                  onOpenLeaderboard();
                  soundEngine.playUiClick();
                }}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-[#171B23] hover:bg-[#1C212B] border border-white/[0.08] text-left transition-colors"
              >
                <Trophy className="w-4 h-4 text-[#F5F7FA] shrink-0" />
                <div>
                  <div className="font-semibold text-white">Leaderboard</div>
                  <div className="text-[10px] text-[#9BA3AF]">Top payouts & rank</div>
                </div>
              </button>

              {/* Copy Trading */}
              <button
                type="button"
                data-testid="mobile-sheet-copy-trading"
                onClick={() => {
                  setIsMoreMenuOpen(false);
                  onOpenCopyTrading();
                  soundEngine.playUiClick();
                }}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-[#171B23] hover:bg-[#1C212B] border border-white/[0.08] text-left transition-colors relative group"
              >
                <div className="relative">
                  <Users className="w-4 h-4 text-[#F5F7FA] shrink-0" />
                  <span className="absolute -top-1 -right-1 w-1.5 h-1.5 bg-[#22C55E] rounded-full" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-white">Copy Trading</span>
                    <span className="text-[7px] font-black bg-[#22C55E]/15 text-[#22C55E] px-1 py-0.5 rounded border border-[#22C55E]/25 uppercase">Live</span>
                  </div>
                  <div className="text-[10px] text-[#9BA3AF]">Institutional Mirror</div>
                </div>
              </button>

              {/* Trading Rules */}
              <button
                type="button"
                data-testid="mobile-sheet-rules"
                onClick={() => {
                  setIsMoreMenuOpen(false);
                  onOpenRules();
                  soundEngine.playUiClick();
                }}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-[#171B23] hover:bg-[#1C212B] border border-white/[0.08] text-left transition-colors"
              >
                <BookOpen className="w-4 h-4 text-[#F5F7FA] shrink-0" />
                <div>
                  <div className="font-semibold text-white">Trading Rules</div>
                  <div className="text-[10px] text-[#9BA3AF]">Drawdowns & limits</div>
                </div>
              </button>

              {/* Reset Chart View */}
              <button
                type="button"
                data-testid="mobile-sheet-reset-chart"
                onClick={() => {
                  setIsMoreMenuOpen(false);
                  onResetChartPan();
                  soundEngine.playUiClick();
                }}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-[#171B23] hover:bg-[#1C212B] border border-white/[0.08] text-left transition-colors"
              >
                <Target className="w-4 h-4 text-[#22C55E] shrink-0" />
                <div>
                  <div className="font-semibold text-white">Reset Chart</div>
                  <div className="text-[10px] text-[#9BA3AF]">Snap to latest tick</div>
                </div>
              </button>

              {/* Sound Effects Toggle */}
              <button
                type="button"
                data-testid="mobile-sheet-sound-toggle"
                onClick={() => {
                  onToggleSound();
                  soundEngine.playUiClick();
                }}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-[#171B23] hover:bg-[#1C212B] border border-white/[0.08] text-left transition-colors"
              >
                {isSoundMuted ? (
                  <VolumeX className="w-4 h-4 text-red-400 shrink-0" />
                ) : (
                  <Volume2 className="w-4 h-4 text-[#22C55E] shrink-0" />
                )}
                <div>
                  <div className="font-semibold text-white">
                    Sound: {isSoundMuted ? 'Muted' : 'Active'}
                  </div>
                  <div className="text-[10px] text-[#9BA3AF]">Toggle FX audio</div>
                </div>
              </button>
            </div>

            {/* Quick System Status & Institutional badge */}
            <div className="mt-3 p-3 rounded-xl bg-[#0B0D10] border border-white/[0.08] flex items-center justify-between text-[11px]">
              <div className="flex items-center gap-2 text-[#9BA3AF]">
                <Shield className="w-3.5 h-3.5 text-[#22C55E]" />
                <span>BFT Ultra-Low Latency Engine</span>
              </div>
              <span className="text-[#22C55E] font-mono font-semibold flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E] inline-block" />
                Live 60fps
              </span>
            </div>

            {/* Return to Main Portal Button */}
            <button
              type="button"
              data-testid="mobile-sheet-return-portal"
              onClick={() => {
                setIsMoreMenuOpen(false);
                onNavigateToHub();
              }}
              className="mt-3 w-full py-2.5 px-4 rounded-xl bg-[#171B23] hover:bg-[#1C212B] border border-white/[0.08] text-white font-semibold text-xs flex items-center justify-center gap-2 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#9BA3AF]" />
              Return to Trader Portal & Dashboard
            </button>
          </div>
        </div>
      )}
    </>
  );
});

QuotexMobileNav.displayName = 'QuotexMobileNav';

