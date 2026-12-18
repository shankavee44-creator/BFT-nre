import React, { useState, useEffect, useRef } from 'react';
import { Award, ShieldCheck, ArrowRight, ChevronLeft, ChevronRight, Clock, TrendingUp, Users } from 'lucide-react';

interface FastestPayoutAwardBannerProps {
  onClaimDiscount?: () => void;
  onOpenWithdrawals?: () => void;
}

const AWARD_SLIDES = [
  {
    id: 'fastest-payout',
    subtitle: 'Verified Payout Speed',
    image: '/assets/aistudio/Gemini_Generated_Image_cd6mk8cd6mk8cd6m_b651c85f.jpg',
    title: 'Fastest Payout Prop Firm 2026',
    metrics: [
      { label: 'Fastest Payout', value: '30 seconds', accent: 'green' },
      { label: 'Max SLA', value: '3 Minutes', accent: 'white' },
      { label: 'Total Payouts', value: '$4.85M+', accent: 'white' },
    ],
  },
  {
    id: 'best-binary-firm',
    subtitle: 'Institutional Binary Prop Capital',
    image: '/assets/aistudio/Gemini_Generated_Image_unvvjtunvvjtunvv_f0b85906.jpg',
    title: 'Best Binary Prop Firm 2026',
    metrics: [
      { label: 'Avg Payout', value: '$2,300', accent: 'green' },
      { label: 'Funded Capital', value: '$15M+', accent: 'white' },
      { label: 'Active Traders', value: '10K+', accent: 'white' },
    ],
  },
];

export const FastestPayoutAwardBanner: React.FC<FastestPayoutAwardBannerProps> = ({
  onClaimDiscount,
  onOpenWithdrawals,
}) => {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    if (isHovered) return;
    const interval = setInterval(() => {
      setCurrentIndex((prev) => (prev + 1) % AWARD_SLIDES.length);
    }, 5500);
    return () => clearInterval(interval);
  }, [isHovered]);

  const currentSlide = AWARD_SLIDES[currentIndex];

  const handlePrev = () => {
    setCurrentIndex((prev) => (prev === 0 ? AWARD_SLIDES.length - 1 : prev - 1));
  };

  const handleNext = () => {
    setCurrentIndex((prev) => (prev + 1) % AWARD_SLIDES.length);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches && e.touches[0]) {
      touchStartXRef.current = e.touches[0].clientX;
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null) return;
    if (e.changedTouches && e.changedTouches[0]) {
      const diffX = e.changedTouches[0].clientX - touchStartXRef.current;
      if (Math.abs(diffX) > 40) {
        if (diffX > 0) handlePrev();
        else handleNext();
      }
    }
    touchStartXRef.current = null;
  };

  return (
    <section
      id="about"
      data-testid="about-section"
      className="py-16 sm:py-24 bg-[#0B0D10] border-b border-white/[0.08] relative overflow-hidden font-sans"
    >
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        {/* Clean Minimal Section Header */}
        <div className="text-center mb-12 sm:mb-14">
          <div className="text-xs font-semibold uppercase tracking-[0.14em] text-[#22C55E] mb-3">
            About Binaryfundedtrader
          </div>
          <h2 className="font-display text-2xl sm:text-4xl lg:text-[42px] font-bold text-white tracking-[-0.025em] leading-[1.12] text-balance max-w-3xl mx-auto">
            Institutional Funding Without the Evaluation Wait
          </h2>
          <p className="text-sm sm:text-base text-[#9BA3AF] font-normal leading-relaxed mt-3 max-w-2xl mx-auto">
            Start directly on a Live Funded account up to $200,000 with a 90% reward split, automated risk protection, and sub-3-minute TRC-20 payouts.
          </p>
        </div>

        {/* Clean Key Stats Row */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-10">
          <div className="p-5 rounded-xl bg-[#11141A] border border-white/[0.08]">
            <div className="flex items-center gap-2 text-xs text-[#9BA3AF] mb-2">
              <TrendingUp className="w-4 h-4 text-[#22C55E]" />
              <span>Total Trader Payouts</span>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-white tracking-tight tabular-nums">
              $4,850,000+
            </div>
          </div>
          <div className="p-5 rounded-xl bg-[#11141A] border border-white/[0.08]">
            <div className="flex items-center gap-2 text-xs text-[#9BA3AF] mb-2">
              <Clock className="w-4 h-4 text-[#22C55E]" />
              <span>Avg Payout Speed</span>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-[#22C55E] tracking-tight tabular-nums">
              1m 42s
            </div>
          </div>
          <div className="p-5 rounded-xl bg-[#11141A] border border-white/[0.08]">
            <div className="flex items-center gap-2 text-xs text-[#9BA3AF] mb-2">
              <Award className="w-4 h-4 text-[#22C55E]" />
              <span>Reward Split</span>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-white tracking-tight tabular-nums">
              90%
            </div>
          </div>
          <div className="p-5 rounded-xl bg-[#11141A] border border-white/[0.08]">
            <div className="flex items-center gap-2 text-xs text-[#9BA3AF] mb-2">
              <Users className="w-4 h-4 text-[#22C55E]" />
              <span>Active Traders</span>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-white tracking-tight tabular-nums">
              10,000+
            </div>
          </div>
        </div>

        {/* Clean Matte Showcase Carousel */}
        <div
          className="rounded-2xl bg-[#11141A] border border-white/[0.08] overflow-hidden"
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          {/* Header Bar */}
          <div className="w-full bg-[#07080A] border-b border-white/[0.08] px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-[#F5F7FA] font-semibold truncate min-w-0">
              <span className="w-2 h-2 rounded-full bg-[#22C55E] shrink-0" />
              <span className="truncate">{currentSlide.title}</span>
              <span className="hidden sm:inline text-white/25">·</span>
              <span className="hidden sm:inline text-[#9BA3AF] font-normal">
                {currentSlide.subtitle}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {AWARD_SLIDES.map((slide, idx) => (
                <button
                  key={slide.id}
                  type="button"
                  onClick={() => setCurrentIndex(idx)}
                  className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                    idx === currentIndex ? 'w-6 bg-[#22C55E]' : 'w-2 bg-white/20 hover:bg-white/40'
                  }`}
                  title={`Go to slide ${idx + 1}`}
                />
              ))}
            </div>
          </div>

          {/* Award Image Track */}
          <div className="relative w-full overflow-hidden bg-[#07080A]">
            <div
              className="flex transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] w-full"
              style={{ transform: `translateX(-${currentIndex * 100}%)` }}
            >
              {AWARD_SLIDES.map((slide) => (
                <div key={slide.id} className="w-full shrink-0 relative aspect-[16/9] max-h-[520px] bg-[#07080A]">
                  <img
                    src={slide.image}
                    alt={slide.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover object-center block"
                  />
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={handlePrev}
              className="absolute left-3 sm:left-5 top-1/2 -translate-y-1/2 w-9 sm:w-10 h-9 sm:h-10 rounded-full bg-[#07080A]/85 hover:bg-[#11141A] text-white border border-white/[0.12] flex items-center justify-center transition-colors cursor-pointer z-20"
              title="Previous Award"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={handleNext}
              className="absolute right-3 sm:right-5 top-1/2 -translate-y-1/2 w-9 sm:w-10 h-9 sm:h-10 rounded-full bg-[#07080A]/85 hover:bg-[#11141A] text-white border border-white/[0.12] flex items-center justify-center transition-colors cursor-pointer z-20"
              title="Next Award"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

          {/* Bottom Metrics & Actions */}
          <div className="w-full p-4 sm:p-6 bg-[#11141A] border-t border-white/[0.08] flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex flex-wrap items-center justify-center md:justify-start gap-2.5 text-xs w-full md:w-auto">
              {currentSlide.metrics.map((m, i) => (
                <div
                  key={i}
                  className="px-3.5 py-2 rounded-lg bg-[#07080A] border border-white/[0.08] text-[#9BA3AF] flex items-center gap-2"
                >
                  <span>{m.label}:</span>
                  <strong
                    className={
                      m.accent === 'green'
                        ? 'text-[#22C55E] font-bold tabular-nums'
                        : 'text-white font-bold tabular-nums'
                    }
                  >
                    {m.value}
                  </strong>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-3 shrink-0 w-full md:w-auto justify-center">
              {onOpenWithdrawals && (
                <button
                  type="button"
                  onClick={onOpenWithdrawals}
                  className="flex-1 md:flex-initial px-4 py-2.5 rounded-xl bg-[#07080A] hover:bg-[#171B23] border border-white/[0.12] text-white text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <ShieldCheck className="w-4 h-4 text-[#22C55E]" />
                  <span>3-Min Payout SLA</span>
                </button>
              )}

              {onClaimDiscount && (
                <button
                  type="button"
                  onClick={onClaimDiscount}
                  className="flex-1 md:flex-initial px-5 py-2.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#05130A] text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <span>View Funded Plans</span>
                  <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
