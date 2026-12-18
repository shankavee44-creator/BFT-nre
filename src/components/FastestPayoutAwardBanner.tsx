import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Award, ShieldCheck, ArrowRight, Clock, TrendingUp, Users } from 'lucide-react';

interface FastestPayoutAwardBannerProps {
  onClaimDiscount?: () => void;
  onOpenWithdrawals?: () => void;
}

interface AnimatedStatNumberProps {
  endValue: number;
  formatFn: (val: number) => string;
  isTriggered: boolean;
  durationMs?: number;
  className?: string;
}

const AnimatedStatNumber: React.FC<AnimatedStatNumberProps> = ({
  endValue,
  formatFn,
  isTriggered,
  durationMs = 1200,
  className = '',
}) => {
  const [displayValue, setDisplayValue] = useState(() => formatFn(0));
  const [isCompleted, setIsCompleted] = useState(false);

  useEffect(() => {
    if (!isTriggered) return;
    if (isCompleted) return;

    let startTime: number | null = null;
    let animId: number;

    const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

    const step = (timestamp: number) => {
      if (!startTime) startTime = timestamp;
      const elapsed = timestamp - startTime;
      const progress = Math.min(elapsed / durationMs, 1);
      const easedProgress = easeOutCubic(progress);
      const current = Math.round(easedProgress * endValue);

      setDisplayValue(formatFn(current));

      if (progress < 1) {
        animId = requestAnimationFrame(step);
      } else {
        setDisplayValue(formatFn(endValue));
        setIsCompleted(true);
      }
    };

    animId = requestAnimationFrame(step);

    return () => cancelAnimationFrame(animId);
  }, [isTriggered, endValue, durationMs, isCompleted, formatFn]);

  return (
    <span className={className}>
      {isCompleted ? formatFn(endValue) : displayValue}
    </span>
  );
};

export const FastestPayoutAwardBanner: React.FC<FastestPayoutAwardBannerProps> = ({
  onClaimDiscount,
  onOpenWithdrawals,
}) => {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [isRevealed, setIsRevealed] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') {
      setIsRevealed(true);
      return;
    }

    if (!('IntersectionObserver' in window)) {
      setIsRevealed(true);
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsRevealed(true);
          observer.disconnect(); // once: true
        }
      },
      {
        threshold: 0.12,
        rootMargin: '0px 0px -40px 0px',
      }
    );

    if (sectionRef.current) {
      observer.observe(sectionRef.current);
    }

    return () => observer.disconnect();
  }, []);

  const formatPayouts = useCallback(
    (v: number) => '$' + v.toLocaleString('en-US') + '+',
    []
  );

  const formatSpeed = useCallback((v: number) => {
    const m = Math.floor(v / 60);
    const s = v % 60;
    return `${m}m ${s < 10 ? '0' : ''}${s}s`;
  }, []);

  const formatSplit = useCallback((v: number) => `${v}%`, []);

  const formatTraders = useCallback(
    (v: number) => v.toLocaleString('en-US') + '+',
    []
  );

  const STATS_DATA = [
    {
      icon: TrendingUp,
      label: 'Total Trader Payouts',
      endValue: 4850000,
      formatFn: formatPayouts,
      fallbackValue: '$4,850,000+',
      accent: 'white',
      subtext: 'Verified crypto & fiat settlements',
      testId: 'stat-total-payouts',
    },
    {
      icon: Clock,
      label: 'Avg Payout Speed',
      endValue: 102,
      formatFn: formatSpeed,
      fallbackValue: '1m 42s',
      accent: 'green',
      subtext: 'Sub-3-minute guaranteed execution SLA',
      testId: 'stat-payout-speed',
    },
    {
      icon: Award,
      label: 'Reward Split',
      endValue: 90,
      formatFn: formatSplit,
      fallbackValue: '90%',
      accent: 'white',
      subtext: 'Keep 90% of all generated net profits',
      testId: 'stat-reward-split',
    },
    {
      icon: Users,
      label: 'Active Traders',
      endValue: 10000,
      formatFn: formatTraders,
      fallbackValue: '10,000+',
      accent: 'white',
      subtext: 'Direct Live Funded accounts worldwide',
      testId: 'stat-active-traders',
    },
  ];

  return (
    <section
      ref={sectionRef}
      id="about"
      data-testid="about-section"
      className="py-16 sm:py-24 bg-[#0B0D10] border-b border-white/[0.08] relative overflow-hidden font-sans"
    >
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        {/* Clean Minimal Section Header */}
        <div className="text-center mb-12 sm:mb-16">
          <div className="text-xs font-semibold uppercase tracking-[0.14em] text-[#22C55E] mb-3">
            About Binaryfundedtrader
          </div>
          <h2 className="font-display text-2xl sm:text-4xl lg:text-[42px] font-bold text-white tracking-[-0.025em] leading-[1.12] text-balance max-w-3xl mx-auto">
            Institutional Funding Without the Evaluation Wait
          </h2>
          <p className="text-sm sm:text-base text-[#9BA3AF] font-normal leading-relaxed mt-3 max-w-2xl mx-auto text-balance">
            Start directly on a Live Funded account up to $200,000 with a 90% reward split, automated risk protection, and sub-3-minute TRC-20 payouts.
          </p>
        </div>

        {/* Centerpiece Animated Numbers / Stats Grid */}
        <div
          data-testid="animated-numbers-stats-block"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5"
        >
          {STATS_DATA.map((stat, idx) => {
            const Icon = stat.icon;
            return (
              <div
                key={stat.label}
                data-testid={stat.testId}
                className={`p-6 sm:p-7 rounded-2xl bg-[#11141A] border border-white/[0.08] hover:border-white/[0.16] hover:bg-[#141820] flex flex-col justify-between transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                  isRevealed
                    ? 'opacity-100 scale-100 translate-y-0'
                    : 'opacity-0 scale-[0.94] translate-y-3'
                }`}
                style={{
                  transitionDelay: isRevealed ? `${60 + idx * 80}ms` : '0ms',
                }}
              >
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#9BA3AF]">
                      {stat.label}
                    </span>
                    <div className="w-8 h-8 rounded-lg bg-white/[0.04] border border-white/[0.06] flex items-center justify-center text-[#22C55E]">
                      <Icon className="w-4 h-4" />
                    </div>
                  </div>

                  <div
                    className={`text-3xl sm:text-4xl lg:text-[44px] font-bold tracking-tight tabular-nums font-display leading-none mb-3 ${
                      stat.accent === 'green' ? 'text-[#22C55E]' : 'text-white'
                    }`}
                  >
                    <AnimatedStatNumber
                      endValue={stat.endValue}
                      formatFn={stat.formatFn}
                      isTriggered={isRevealed}
                      durationMs={1200}
                    />
                  </div>
                </div>

                <p className="text-xs text-[#9BA3AF] font-normal leading-relaxed border-t border-white/[0.06] pt-3 mt-1">
                  {stat.subtext}
                </p>
              </div>
            );
          })}
        </div>

        {/* Quiet Clean Bottom Actions */}
        {(onClaimDiscount || onOpenWithdrawals) && (
          <div
            className={`flex flex-wrap items-center justify-center gap-3 mt-10 sm:mt-12 transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              isRevealed
                ? 'opacity-100 scale-100 translate-y-0'
                : 'opacity-0 scale-[0.94] translate-y-2'
            }`}
            style={{ transitionDelay: isRevealed ? '400ms' : '0ms' }}
          >
            {onOpenWithdrawals && (
              <button
                type="button"
                data-testid="about-sla-btn"
                onClick={onOpenWithdrawals}
                className="px-5 py-2.5 rounded-xl bg-[#11141A] hover:bg-[#171B23] border border-white/[0.12] text-white text-xs font-semibold transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap"
              >
                <ShieldCheck className="w-4 h-4 text-[#22C55E]" />
                <span>3-Min Payout SLA</span>
              </button>
            )}
            {onClaimDiscount && (
              <button
                type="button"
                data-testid="about-plans-btn"
                onClick={onClaimDiscount}
                className="px-6 py-2.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#05130A] text-xs font-bold transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap"
              >
                <span>View Funded Plans</span>
                <ArrowRight className="w-4 h-4 stroke-[2.5]" />
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
