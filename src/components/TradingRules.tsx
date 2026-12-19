import React from 'react';
import {
  AlertTriangle,
  Clock,
  TrendingUp,
  Ban,
  Award,
  Flame,
  Layers,
} from 'lucide-react';
import { PACKAGES } from '../utils/propRules';

export const TradingRules: React.FC = () => {
  return (
    <section
      id="rules"
      data-testid="trading-rules-section"
      className="py-16 md:py-24 relative bg-[#0B0D10] border-b border-white/[0.08] font-sans overflow-x-clip"
    >
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 min-w-0">
        {/* Header */}
        <div className="text-center max-w-3xl mx-auto mb-14">
          <div className="text-xs font-semibold uppercase tracking-[0.14em] text-[#22C55E] mb-3">
            Trading Rules &amp; Risk Engine
          </div>
          <h2 className="font-display text-3xl sm:text-5xl font-bold text-white tracking-[-0.025em] leading-[1.1] mb-4">
            Direct Live Funded Specifications
          </h2>
          <p className="text-[#9BA3AF] text-base sm:text-[17px] font-normal leading-relaxed">
            Every Binaryfundedtrader account starts directly as a Live Funded account upon purchase with no evaluation phase, real-time risk enforcement, and transparent payout terms.
          </p>
        </div>

        {/* Direct Live Funded Overview + Package Tiers + Withdrawal Policy */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-14 font-sans">
          {/* 1. Direct Live Funded Criteria */}
          <div className="p-6 rounded-2xl bg-[#11141A] border border-white/[0.08]">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#22C55E]">
              1. Direct Live Funded
            </span>
            <h3 className="text-xl font-bold text-white mt-2 mb-4 tracking-tight">Account Specifications</h3>
            <ul className="space-y-2.5 text-xs sm:text-[13px] text-[#9BA3AF] font-medium">
              <li className="flex justify-between py-1.5 border-b border-white/[0.08]">
                <span>Profit Target:</span>
                <strong className="text-[#22C55E] font-semibold tabular-nums">None (No Challenge)</strong>
              </li>
              <li className="flex justify-between py-1.5 border-b border-white/[0.08]">
                <span>Max Loss Limit:</span>
                <strong className="text-rose-400 font-semibold tabular-nums">12% Overall (Hard Breach)</strong>
              </li>
              <li className="flex justify-between py-1.5 border-b border-white/[0.08]">
                <span>Min Trading Days:</span>
                <strong className="text-[#22C55E] font-semibold tabular-nums">None</strong>
              </li>
              <li className="flex justify-between py-1.5 border-b border-white/[0.08]">
                <span>Max Risk &amp; Open Position:</span>
                <strong className="text-white font-semibold tabular-nums">2% of Capital</strong>
              </li>
              <li className="flex justify-between py-1.5 border-b border-white/[0.08]">
                <span>Same-Asset Trade Limit:</span>
                <strong className="text-white font-semibold">Max 1 Open / Asset</strong>
              </li>
              <li className="pt-2 text-xs font-normal text-[#9BA3AF] leading-relaxed">
                Every purchased account activates immediately as a{' '}
                <strong className="text-white font-semibold">Live Funded account</strong> with no profit target and no minimum trading days.
              </li>
            </ul>
          </div>

          {/* 2. Exact Package Sizes & Pricing */}
          <div className="p-6 rounded-2xl bg-[#11141A] border border-white/[0.08]">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
              2. Funded Accounts
            </span>
            <h3 className="text-xl font-bold text-white mt-2 mb-4 tracking-tight">Account Sizes &amp; One-Time Fees</h3>
            <ul className="space-y-2 text-xs sm:text-[13px] text-[#9BA3AF] font-medium">
              {PACKAGES.map((pkg) => (
                <li
                  key={pkg.id}
                  className="flex justify-between py-1.5 border-b border-white/[0.08] last:border-b-0"
                >
                  <span className="text-white font-semibold tabular-nums">
                    ${pkg.size.toLocaleString('en-US')} Account
                  </span>
                  <strong className="text-[#22C55E] font-bold tabular-nums">
                    ${pkg.price.toLocaleString('en-US')}
                  </strong>
                </li>
              ))}
            </ul>
          </div>

          {/* 3. Withdrawal Terms */}
          <div className="p-6 rounded-2xl bg-[#11141A] border border-white/[0.08]">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#22C55E]">
              3. Live Funded Withdrawals
            </span>
            <h3 className="text-xl font-bold text-white mt-2 mb-4 tracking-tight">Payout Schedule &amp; Split</h3>
            <ul className="space-y-2.5 text-xs sm:text-[13px] text-[#9BA3AF] font-medium">
              <li className="flex justify-between py-1.5 border-b border-white/[0.08]">
                <span>Standard Schedule:</span>
                <strong className="text-[#22C55E] font-semibold">Weekly (Every 7 Days)</strong>
              </li>
              <li className="flex justify-between py-1.5 border-b border-white/[0.08]">
                <span>Daily Withdrawals Add-On:</span>
                <strong className="text-white font-semibold">+30% Account Fee</strong>
              </li>
              <li className="flex justify-between py-1.5 border-b border-white/[0.08]">
                <span>Cycle Start:</span>
                <strong className="text-white font-semibold tabular-nums">From Activation Date</strong>
              </li>
              <li className="flex justify-between py-1.5 border-b border-white/[0.08]">
                <span>Reward Split:</span>
                <strong className="text-[#22C55E] font-semibold tabular-nums">90% Trader Split</strong>
              </li>
              <li className="flex justify-between py-1.5 border-b border-white/[0.08]">
                <span>Withdrawal Fee / Min:</span>
                <strong className="text-slate-200 font-semibold tabular-nums">10% Fee · $250 Min</strong>
              </li>
              <li className="pt-2 text-xs font-normal text-[#9BA3AF] leading-relaxed">
                Standard funded withdrawals are processed <strong className="text-white">weekly (every 7 days from purchase/activation)</strong>. Opting for the Daily Withdrawal Add-On costs <strong className="text-[#22C55E]">+30% of account price</strong>.
              </li>
            </ul>
          </div>
        </div>

        {/* Prohibited Funded Trading Rules — Immediate Hard Breach */}
        <div
          data-testid="prohibited-funded-rules-agreement"
          className="mb-10 p-6 rounded-2xl bg-[#101317] border border-[#F43F5E]/35"
        >
          <div className="flex items-start gap-3 mb-4">
            <div className="w-9 h-9 rounded-lg bg-[#F43F5E]/10 border border-[#F43F5E]/30 flex items-center justify-center text-[#F43F5E] shrink-0">
              <Ban className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-white tracking-tight">
                Prohibited Funded Account Rules (Immediate Hard Breach)
              </h3>
              <p className="text-xs text-[#9BA3AF] mt-1 leading-relaxed">
                Funded accounts allow orders to submit without pre-placement UI blocks. Violating any rule below triggers an <strong className="text-[#F43F5E]">immediate hard breach</strong> and terminates the funded account at that moment:
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="p-4 rounded-xl bg-[#0B0D10] border border-white/[0.08]">
              <div className="text-[#F43F5E] font-semibold mb-1">1. Martingale Prohibited</div>
              <p className="text-[#9BA3AF] leading-relaxed">
                Martingale trading (increasing/doubling stake size after a loss) is strictly prohibited on funded accounts.
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#0B0D10] border border-white/[0.08]">
              <div className="text-[#F43F5E] font-semibold mb-1">2. Hedging Prohibited</div>
              <p className="text-[#9BA3AF] leading-relaxed">
                Hedging (opening opposing CALL and PUT positions concurrently on the same asset) is strictly prohibited.
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#0B0D10] border border-white/[0.08]">
              <div className="text-[#F43F5E] font-semibold mb-1">3. Sub-30s Trades Prohibited</div>
              <p className="text-[#9BA3AF] leading-relaxed">
                Trades shorter than <strong className="text-white">30 seconds (&lt; 30s expiry)</strong> are strictly prohibited on funded accounts.
              </p>
            </div>
          </div>
        </div>

        {/* 6 Core Institutional Rules Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mb-14">
          <div className="p-6 rounded-2xl bg-[#11141A] border border-white/[0.08] flex flex-col justify-between">
            <div>
              <div className="w-9 h-9 rounded-lg bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 mb-4">
                <Flame className="w-4 h-4" />
              </div>
              <h3 className="text-base font-bold text-white mb-2">1. Max 2% Risk &amp; Open Position</h3>
              <p className="text-xs text-[#9BA3AF] leading-relaxed mb-4">
                No single trade may risk more than <strong className="text-rose-400">2% of capital</strong>, and total combined max open position exposure cannot exceed <strong className="text-rose-400">2% of capital</strong>. Any violation triggers an immediate <strong className="text-rose-400">HARD BREACH</strong>.
              </p>
            </div>
            <div className="text-[11px] font-mono text-rose-300 font-semibold bg-[#07080A] border border-white/[0.08] px-3 py-1.5 rounded-lg">
              Enforcement: Immediate HARD_BREACH
            </div>
          </div>

          <div className="p-6 rounded-2xl bg-[#11141A] border border-white/[0.08] flex flex-col justify-between">
            <div>
              <div className="w-9 h-9 rounded-lg bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 mb-4">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <h3 className="text-base font-bold text-white mb-2">2. 12% Max Loss Limit</h3>
              <p className="text-xs text-[#9BA3AF] leading-relaxed mb-4">
                Direct Live Funded accounts are governed by a <strong className="text-rose-400">12% max overall loss limit</strong>. Reaching 12% total drawdown immediately triggers a permanent <strong className="text-rose-400">HARD BREACH</strong>.
              </p>
            </div>
            <div className="text-[11px] font-mono text-rose-300 font-semibold bg-[#07080A] border border-white/[0.08] px-3 py-1.5 rounded-lg">
              Limit: 12% Max Loss → HARD_BREACH
            </div>
          </div>

          <div className="p-6 rounded-2xl bg-[#11141A] border border-white/[0.08] flex flex-col justify-between">
            <div>
              <div className="w-9 h-9 rounded-lg bg-white/[0.06] border border-white/[0.1] flex items-center justify-center text-slate-200 mb-4">
                <Layers className="w-4 h-4" />
              </div>
              <h3 className="text-base font-bold text-white mb-2">3. Max 1 Open Trade Per Asset</h3>
              <p className="text-xs text-[#9BA3AF] leading-relaxed mb-4">
                Maximum <strong className="text-white">1 open trade per asset at a time</strong>. Opening a 2nd concurrent trade on the same asset <strong className="text-rose-400">permanently breaches the account</strong>. Multiple positions are allowed only on different assets within 2% total open position risk.
              </p>
            </div>
            <div className="text-[11px] font-mono text-rose-300 font-semibold bg-[#07080A] border border-white/[0.08] px-3 py-1.5 rounded-lg">
              2nd Same-Asset Trade → Permanent Breach
            </div>
          </div>

          <div className="p-6 rounded-2xl bg-[#11141A] border border-white/[0.08] flex flex-col justify-between">
            <div>
              <div className="w-9 h-9 rounded-lg bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 mb-4">
                <Ban className="w-4 h-4" />
              </div>
              <h3 className="text-base font-bold text-white mb-2">4. No Martingale or Hedging</h3>
              <p className="text-xs text-[#9BA3AF] leading-relaxed mb-4">
                <strong className="text-rose-400">Martingale trading</strong> (stake doubling after losses) and <strong className="text-rose-400">Hedging</strong> (opposing positions on the same asset) are strictly prohibited and immediately trigger a permanent <strong className="text-rose-400">HARD BREACH</strong>.
              </p>
            </div>
            <div className="text-[11px] font-mono text-rose-400 font-semibold bg-[#07080A] border border-white/[0.08] px-3 py-1.5 rounded-lg">
              Violation: Immediate HARD_BREACH
            </div>
          </div>

          <div className="p-6 rounded-2xl bg-[#11141A] border border-white/[0.08] flex flex-col justify-between">
            <div>
              <div className="w-9 h-9 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/30 flex items-center justify-center text-[#22C55E] mb-4">
                <Award className="w-4 h-4" />
              </div>
              <h3 className="text-base font-bold text-white mb-2">5. Direct Live Funded &amp; 90% Split</h3>
              <p className="text-xs text-[#9BA3AF] leading-relaxed mb-4">
                Accounts start directly as a <strong className="text-white">Live Funded account</strong> with <strong className="text-white">no profit target</strong>, <strong className="text-white">no minimum trading days</strong>, and a flat <strong className="text-[#22C55E]">90% reward split</strong>.
              </p>
            </div>
            <div className="text-[11px] font-mono text-[#22C55E] font-semibold bg-[#07080A] border border-white/[0.08] px-3 py-1.5 rounded-lg">
              No Target · No Min Days · 90% Split
            </div>
          </div>

          <div className="p-6 rounded-2xl bg-[#11141A] border border-white/[0.08] flex flex-col justify-between">
            <div>
              <div className="w-9 h-9 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/30 flex items-center justify-center text-[#22C55E] mb-4">
                <Clock className="w-4 h-4" />
              </div>
              <h3 className="text-base font-bold text-white mb-2">6. No &lt;30s Trades &amp; Weekly Payouts</h3>
              <p className="text-xs text-[#9BA3AF] leading-relaxed mb-4">
                For funded accounts, <strong className="text-[#F43F5E]">trades shorter than 30 seconds (&lt; 30s duration/expiry) are prohibited</strong> and immediately trigger a permanent <strong className="text-[#F43F5E]">HARD BREACH</strong> upon execution (Self-Capital allows 5s+). Standard withdrawals are processed <strong className="text-[#22C55E]">Weekly (every 7 days)</strong>.
              </p>
            </div>
            <div className="text-[11px] font-mono text-rose-400 font-semibold bg-[#07080A] border border-white/[0.08] px-3 py-1.5 rounded-lg">
              &lt; 30s Trade → Immediate HARD_BREACH
            </div>
          </div>
        </div>

        {/* Affiliate Commission Schedule */}
        <div
          data-testid="rules-affiliate-schedule"
          className="p-6 sm:p-8 rounded-2xl bg-[#11141A] border border-white/[0.08]"
        >
          <div className="flex items-center gap-3 mb-6">
            <div className="w-9 h-9 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/30 flex items-center justify-center text-[#22C55E] shrink-0">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-white">
                Dual Affiliate Commission Structure (Funded &amp; Self-Funded Turnover)
              </h3>
              <p className="text-xs text-[#9BA3AF]">
                Multi-level commissions on Funded purchases plus automatic 5% / 7% commissions on Self-Funded trading turnover.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 font-mono text-xs">
            <div className="p-4 rounded-xl bg-[#07080A] border border-white/[0.08]">
              <div className="text-[#22C55E] font-bold uppercase text-[11px] mb-1">
                Level 1 (Direct Ref)
              </div>
              <div className="text-2xl font-bold text-white mb-1">10% / 15%</div>
              <p className="text-[11px] text-[#9BA3AF] font-sans">
                10% Basic (15% VIP after 1,000 active funded traders) on direct referral purchases.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#07080A] border border-white/[0.08]">
              <div className="text-slate-200 font-bold uppercase text-[11px] mb-1">
                Level 2 (Sub-Ref)
              </div>
              <div className="text-2xl font-bold text-white mb-1">5% / 8%</div>
              <p className="text-[11px] text-[#9BA3AF] font-sans">
                5% Basic (8% VIP) commission on purchases by your Level 2 sub-referral network.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#07080A] border border-white/[0.08]">
              <div className="text-slate-200 font-bold uppercase text-[11px] mb-1">
                Level 3 (Network)
              </div>
              <div className="text-2xl font-bold text-white mb-1">2% / 5%</div>
              <p className="text-[11px] text-[#9BA3AF] font-sans">
                2% Basic (5% VIP) commission across your Level 3 extended trader network.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#07080A] border border-white/[0.08]">
              <div className="text-slate-200 font-bold uppercase text-[11px] mb-1">
                Direct Payout Bonus
              </div>
              <div className="text-2xl font-bold text-white mb-1">8% / 10%</div>
              <p className="text-[11px] text-[#9BA3AF] font-sans">
                8% Basic (10% VIP + $10K Milestone) earned on direct referrals&apos; profit withdrawals.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#07080A] border border-white/[0.08]">
              <div className="text-[#22C55E] font-bold uppercase text-[11px] mb-1">
                Self-Funded Turnover
              </div>
              <div className="text-2xl font-bold text-[#22C55E] mb-1">5% → 7%</div>
              <p className="text-[11px] text-[#9BA3AF] font-sans">
                5% of trading turnover for your first 200 referred traders; 7% from your 201st trader onwards.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
