import React from 'react';
import { AlertTriangle, ArrowUp, Send } from 'lucide-react';
import { BftLogo } from './BftLogo';

interface FooterProps {
  onNavigate: (tab: string) => void;
  onOpenAdminDashboard?: () => void;
}

export const Footer: React.FC<FooterProps> = ({ onNavigate, onOpenAdminDashboard }) => {
  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <footer className="border-t border-white/[0.08] bg-[#0B0D10] text-[#9BA3AF] text-xs py-14 relative font-sans overflow-x-clip">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 space-y-10 min-w-0">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
          {/* Brand Info */}
          <div className="space-y-4">
            <div className="flex items-center gap-2.5">
              <BftLogo
                imgClassName="h-8 w-auto"
                testId="footer-bft-logo"
                alt="Binaryfundedtrader Logo"
              />
              <span className="font-display text-base font-bold text-white tracking-tight">
                Binaryfundedtrader
              </span>
            </div>
            <p className="text-[#9BA3AF] text-xs leading-relaxed font-normal">
              Direct Live Funded proprietary trading capital up to $200,000 with automated risk controls and sub-3-minute TRC-20 payouts.
            </p>
            <div className="text-[11px] text-[#22C55E] font-semibold">
              3-Min Payout SLA · Double Payout Guarantee
            </div>
          </div>

          {/* Funding Tiers */}
          <div>
            <h4 className="text-xs font-semibold text-white uppercase tracking-wider mb-3">
              Direct Live Funded
            </h4>
            <ul className="space-y-2.5 font-normal">
              <li>
                <button onClick={() => onNavigate('pricing')} className="hover:text-white transition-colors cursor-pointer">
                  Direct Live Accounts ($5k – $200k)
                </button>
              </li>
              <li>
                <button onClick={() => onNavigate('rules')} className="hover:text-white transition-colors cursor-pointer">
                  No Profit Target &amp; 12% Max Loss
                </button>
              </li>
              <li>
                <button onClick={() => onNavigate('rules')} className="hover:text-white transition-colors cursor-pointer">
                  2% Max Risk &amp; Open Position
                </button>
              </li>
              <li>
                <button onClick={() => onNavigate('withdrawals')} className="hover:text-white transition-colors cursor-pointer">
                  Weekly (7d) / +30% Daily Payouts
                </button>
              </li>
            </ul>
          </div>

          {/* Trading Rules & Support */}
          <div>
            <h4 className="text-xs font-semibold text-white uppercase tracking-wider mb-3">
              Rules &amp; Support
            </h4>
            <ul className="space-y-2.5 font-normal">
              <li>
                <button onClick={() => onNavigate('rules')} className="hover:text-white transition-colors cursor-pointer">
                  30-Second Minimum Trade Duration
                </button>
              </li>
              <li>
                <button onClick={() => onNavigate('rules')} className="hover:text-white transition-colors cursor-pointer">
                  Max 1 Open Trade Per Asset
                </button>
              </li>
              <li>
                <button onClick={() => onNavigate('rules')} className="hover:text-white transition-colors cursor-pointer">
                  Martingale &amp; Hedging Policy
                </button>
              </li>
              <li>
                <button onClick={() => onNavigate('faq')} className="text-slate-200 hover:text-[#22C55E] font-medium transition-colors cursor-pointer">
                  FAQ &amp; Help Center
                </button>
              </li>
              <li>
                <a
                  href="https://t.me/bft_admin"
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="footer-support-desk-link"
                  className="inline-flex items-center gap-1.5 text-[#22C55E] hover:text-[#16A34A] font-semibold transition-colors"
                >
                  <Send className="w-3.5 h-3.5 shrink-0" />
                  <span>Support Desk (@bft_admin)</span>
                </a>
              </li>
            </ul>
          </div>

          {/* Settlement & Quick Return */}
          <div>
            <h4 className="text-xs font-semibold text-white uppercase tracking-wider mb-3">
              Settlement Rail
            </h4>
            <div className="space-y-2.5 text-xs">
              <div className="p-3.5 rounded-xl bg-[#11141A] border border-white/[0.08]">
                <span className="text-[10px] uppercase font-semibold text-[#9BA3AF] block">
                  Crypto Payout Network
                </span>
                <span className="text-[#22C55E] font-semibold">USDT TRC-20 Instant Rail</span>
                <span className="text-[11px] text-[#9BA3AF] block mt-1">
                  Average dispatch speed: 1m 42s
                </span>
              </div>
              <button
                onClick={scrollToTop}
                className="w-full py-2.5 rounded-xl bg-[#11141A] hover:bg-[#171B23] text-slate-300 hover:text-white border border-white/[0.08] flex items-center justify-center gap-1.5 transition-colors font-medium cursor-pointer"
              >
                <span>Back to Top</span>
                <ArrowUp className="w-3.5 h-3.5 text-[#22C55E]" />
              </button>
            </div>
          </div>
        </div>

        {/* Risk Disclaimer */}
        <div className="pt-6 border-t border-white/[0.08] text-[11px] leading-relaxed text-[#9BA3AF] space-y-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-[#9BA3AF] shrink-0 mt-0.5" />
            <p>
              <strong className="text-white font-semibold">Risk Notice:</strong> Binary options and leveraged proprietary trading involve significant financial risk and may not be suitable for all participants. All accounts operate under strict drawdown protection rules. Past performance does not guarantee future results.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-between text-[#9BA3AF] pt-2 gap-2">
            <span>© {new Date().getFullYear()} Binaryfundedtrader. All rights reserved.</span>
            <div className="flex items-center gap-3">
              <span>Direct Live Funded Proprietary Platform</span>
              {onOpenAdminDashboard && (
                <button
                  type="button"
                  data-testid="footer-admin-portal-link"
                  onClick={onOpenAdminDashboard}
                  className="text-[#9BA3AF] hover:text-white hover:underline cursor-pointer transition-colors"
                >
                  Admin Portal
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
};
