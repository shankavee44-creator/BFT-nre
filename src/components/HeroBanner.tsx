import React, { useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { PromoCodeType } from '../types';
import { useBidirectionalReveal } from '../hooks/useBidirectionalReveal';
import { soundEngine } from '../utils/soundEffects';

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
  onOpenTerminal,
}) => {
  const [portraitFailed, setPortraitFailed] = useState(false);
  const ctaBlockRef = useRef<HTMLDivElement | null>(null);
  const prefersReducedMotion = useReducedMotion();
  const isCtaRevealed = useBidirectionalReveal(ctaBlockRef, { prefersReducedMotion });

  return (
    <section
      data-testid="hero-section"
      className="relative overflow-hidden bg-[#07080A] border-b border-white/[0.08] pt-8 pb-12 sm:pt-12 sm:pb-16 md:pt-14 md:pb-20"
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
        {/* Centerpiece Group Portrait — Seamless Matte Dark Blend, Zero Overlaid Text/Badges */}
        <div className="relative w-full max-w-[460px] sm:max-w-[580px] md:max-w-[700px] mx-auto mb-7 sm:mb-9">
          {!portraitFailed ? (
            <div
              className="relative overflow-hidden bg-transparent aspect-[16/9]"
              style={{
                WebkitMaskImage:
                  'radial-gradient(ellipse 88% 86% at 50% 48%, #000 56%, rgba(0,0,0,0.68) 76%, transparent 100%)',
                maskImage:
                  'radial-gradient(ellipse 88% 86% at 50% 48%, #000 56%, rgba(0,0,0,0.68) 76%, transparent 100%)',
              }}
            >
              <img
                src={HERO_PORTRAIT_SRC}
                alt="Binaryfundedtrader traders team executing trades on mobile"
                referrerPolicy="no-referrer"
                onError={() => setPortraitFailed(true)}
                className="w-full h-full object-cover object-top block select-none brightness-[0.94] contrast-[1.03] saturate-[0.92]"
              />
              {/* Soft edge & corner dark vignettes dissolving naturally into #07080A / #0B0D10 */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(to top, #07080A 0%, rgba(7,8,10,0.55) 16%, transparent 42%, rgba(7,8,10,0.22) 92%, #07080A 100%)',
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(to right, #07080A 0%, rgba(7,8,10,0.45) 10%, transparent 28%, transparent 72%, rgba(7,8,10,0.45) 90%, #07080A 100%)',
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(ellipse 85% 80% at 50% 46%, transparent 52%, rgba(11,13,16,0.72) 88%, #07080A 100%)',
                }}
              />
            </div>
          ) : (
            <div className="w-full aspect-[16/9] rounded-2xl bg-[#11141A] border border-white/[0.08] flex items-center justify-center text-[#9BA3AF] text-sm">
              Binaryfundedtrader Direct Live Accounts
            </div>
          )}
        </div>

        {/* Headline + Compact Minimalist CTA inside Bidirectional Scroll-Reveal */}
        <div
          ref={ctaBlockRef}
          className="w-full flex flex-col items-center"
        >
          <motion.h1
            data-testid="hero-headline"
            data-revealed={isCtaRevealed ? 'true' : 'false'}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
            animate={isCtaRevealed ? { opacity: 1, y: 0 } : { opacity: 0, y: 14 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : isCtaRevealed
                ? { duration: 0.44, ease: [0.22, 1, 0.36, 1] }
                : { duration: 0.16, ease: 'easeOut' }
            }
            className="font-display text-[30px] sm:text-[44px] md:text-[52px] lg:text-[56px] font-bold tracking-[-0.03em] text-white leading-[1.08] max-w-3xl mx-auto text-balance mb-5 sm:mb-6 will-change-transform"
          >
            Build Conviction with every single trade
          </motion.h1>

          <motion.div
            data-testid="hero-cta-reveal"
            data-revealed={isCtaRevealed ? 'true' : 'false'}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 14, scale: 0.98 }}
            animate={
              isCtaRevealed
                ? { opacity: 1, y: 0, scale: 1 }
                : { opacity: 0, y: 14, scale: 0.98 }
            }
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : isCtaRevealed
                ? { duration: 0.46, delay: 0.06, ease: [0.22, 1, 0.36, 1] }
                : { duration: 0.16, ease: 'easeOut' }
            }
            className="flex items-center justify-center will-change-transform"
          >
            <button
              type="button"
              data-testid="hero-start-trading-btn"
              onClick={() => {
                soundEngine.playUiClick();
                onOpenTerminal();
              }}
              className="inline-flex items-center justify-center px-7 py-2.5 sm:px-8 sm:py-3 rounded-[14px] text-[13.5px] sm:text-[14.5px] font-semibold tracking-[-0.01em] text-[#050809] bg-gradient-to-r from-[#00F5A0] via-[#22FA4D] to-[#46FF00] ring-1 ring-inset ring-white/25 cursor-pointer select-none will-change-transform transition-[transform,opacity] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:opacity-95 active:translate-y-0 active:scale-[0.98] active:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00F5A0]/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#07080A] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
            >
              Start trading confidently
            </button>
          </motion.div>
        </div>
      </div>
    </section>
  );
};

