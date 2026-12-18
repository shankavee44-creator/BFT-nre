import React, { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { PromoCodeType } from '../types';

export const HERO_PORTRAIT_SRC =
  '/assets/aistudio/Gemini_Generated_Image_d7833d18.jpeg';

interface HeroBannerProps {
  activePromoCode: PromoCodeType;
  onSelectPromoCode: (code: PromoCodeType) => void;
  onSelectTier: () => void;
  onOpenTerminal: () => void;
  onOpenWithdrawals: () => void;
  onOpenAuthModal?: (mode: 'login' | 'register') => void;
  isLoggedIn?: boolean;
}

export const HeroBanner: React.FC<HeroBannerProps> = ({
  onSelectTier,
  onOpenTerminal,
  onOpenAuthModal,
  isLoggedIn = false,
}) => {
  const [portraitFailed, setPortraitFailed] = useState(false);

  return (
    <section
      data-testid="hero-section"
      className="relative overflow-hidden bg-[#07080A] border-b border-white/[0.08] pt-8 pb-16 sm:pt-12 sm:pb-20 md:pt-14 md:pb-24"
    >
      {/* Subtle Matte Vertical Architectural Dark Columns Background */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 flex justify-center overflow-hidden select-none"
      >
        <div className="w-full max-w-[1600px] h-full grid grid-cols-6 sm:grid-cols-10 gap-px">
          <div className="bg-gradient-to-b from-white/[0.025] via-[#0B0D10]/60 to-[#07080A]" />
          <div className="bg-gradient-to-b from-white/[0.04] via-[#0B0D10]/80 to-[#07080A]" />
          <div className="bg-gradient-to-b from-white/[0.02] via-[#07080A] to-[#07080A]" />
          <div className="hidden sm:block bg-gradient-to-b from-white/[0.035] via-[#0B0D10]/70 to-[#07080A]" />
          <div className="hidden sm:block bg-gradient-to-b from-white/[0.025] via-[#07080A] to-[#07080A]" />
          <div className="bg-gradient-to-b from-white/[0.04] via-[#0B0D10]/75 to-[#07080A]" />
          <div className="bg-gradient-to-b from-white/[0.02] via-[#07080A] to-[#07080A]" />
          <div className="hidden sm:block bg-gradient-to-b from-white/[0.035] via-[#0B0D10]/70 to-[#07080A]" />
          <div className="hidden sm:block bg-gradient-to-b from-white/[0.025] via-[#07080A] to-[#07080A]" />
          <div className="bg-gradient-to-b from-white/[0.03] via-[#0B0D10]/60 to-[#07080A]" />
        </div>
        {/* Soft Bottom & Side Vignette Merging Seamlessly into #07080A */}
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_28%,#07080A_86%)]" />
        <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-[#07080A] via-[#07080A]/85 to-transparent" />
      </div>

      {/* Centered Vertical Hero Stack */}
      <div
        data-testid="hero-foreground-content"
        className="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col items-center text-center font-sans"
      >
        {/* Centerpiece Group Portrait — Clean Dark-Blended Framing, Zero Overlaid Text/Badges */}
        <div className="relative w-full max-w-[460px] sm:max-w-[580px] md:max-w-[680px] mx-auto mb-7 sm:mb-9">
          {!portraitFailed ? (
            <div className="relative overflow-hidden rounded-2xl bg-[#0B0D10] aspect-[16/9]">
              <img
                src={HERO_PORTRAIT_SRC}
                alt="Binaryfundedtrader traders team executing trades on mobile"
                referrerPolicy="no-referrer"
                onError={() => setPortraitFailed(true)}
                className="w-full h-full object-cover object-top block select-none"
              />
              {/* Edge & bottom dark fade so studio portrait integrates seamlessly into #07080A */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#07080A] via-transparent to-[#07080A]/20"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#07080A]/50 via-transparent to-[#07080A]/50"
              />
            </div>
          ) : (
            <div className="w-full aspect-[16/9] rounded-2xl bg-[#11141A] border border-white/[0.08] flex items-center justify-center text-[#9BA3AF] text-sm">
              Binaryfundedtrader Direct Live Accounts
            </div>
          )}
        </div>

        {/* Exact Headline Directly Below Portrait */}
        <h1
          data-testid="hero-headline"
          className="font-display text-[30px] sm:text-[44px] md:text-[52px] lg:text-[56px] font-bold tracking-[-0.03em] text-white leading-[1.08] max-w-3xl mx-auto text-balance mb-7 sm:mb-8"
        >
          Build Conviction with every single trade
        </h1>

        {/* Clean Green Primary CTA & Quiet Secondary Actions */}
        <div className="flex flex-col items-center gap-4">
          <button
            type="button"
            data-testid="hero-primary-cta-btn"
            onClick={onSelectTier}
            className="px-9 py-3.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] active:scale-[0.99] text-[#05130A] font-bold text-sm sm:text-base transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap"
          >
            <span>Get Funded</span>
            <ArrowRight className="w-4 h-4 stroke-[2.5]" />
          </button>

          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[13px] text-[#9BA3AF] font-medium">
            {!isLoggedIn && onOpenAuthModal && (
              <>
                <button
                  type="button"
                  data-testid="hero-auth-register-btn"
                  onClick={() => onOpenAuthModal('register')}
                  className="text-[#F5F7FA]/80 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  Create Free Account
                </button>
                <span aria-hidden="true" className="text-white/20">
                  ·
                </span>
              </>
            )}
            <button
              type="button"
              data-testid="hero-terminal-link"
              onClick={onOpenTerminal}
              className="text-[#F5F7FA]/80 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              Launch Live OTC Terminal
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
