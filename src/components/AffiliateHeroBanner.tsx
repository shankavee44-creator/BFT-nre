import React, { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

const AFFILIATE_BANNER_SRC =
  '/assets/aistudio/Gemini_Generated_Image_a82e76367a168cc5_59fc17a0.jpeg';

export const AffiliateHeroBanner: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const [imageError, setImageError] = useState(false);

  return (
    <motion.section
      aria-label="Affiliate Program Highlight"
      data-testid="affiliate-hero-banner"
      initial={prefersReducedMotion ? false : { opacity: 0, y: 10, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.55, ease: [0.16, 1, 0.3, 1] }
      }
      className="group isolate relative w-full overflow-hidden rounded-xl bg-gradient-to-b from-[#0E1217] via-[#0B0E13] to-[#090B0F] border border-white/10 hover:border-[#22C55E]/30 transition-colors duration-500 shadow-[0_14px_34px_-22px_rgba(0,0,0,0.9)]"
    >
      {/* Subtle emerald ambient glow centered behind headline */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-80 group-hover:opacity-100 transition-opacity duration-700 bg-[radial-gradient(ellipse_52%_88%_at_50%_52%,rgba(34,197,94,0.12)_0%,rgba(34,197,94,0.035)_45%,transparent_75%)]"
      />

      {/* Compact horizontal strip — mix-blend-screen shares the card backdrop so pure black dissolves seamlessly */}
      <div className="relative flex h-[124px] sm:h-[154px] lg:h-[182px] w-full items-center justify-center">
        {!imageError ? (
          <img
            src={AFFILIATE_BANNER_SRC}
            alt="The more you refer, the more you earn — Earn unlimited lifetime commissions on every referral with fast, automated payouts and no caps"
            referrerPolicy="no-referrer"
            loading="eager"
            decoding="async"
            onError={() => setImageError(true)}
            className="h-full w-full max-w-[358px] sm:max-w-[510px] lg:max-w-[610px] object-cover object-center mix-blend-screen affiliate-banner-mask select-none will-change-transform transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.018]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
            <p className="text-xl sm:text-3xl lg:text-4xl font-display font-bold tracking-tight text-white leading-tight">
              The more you refer,
              <span className="block text-[#22C55E]">the more you earn</span>
            </p>
            <p className="mt-1.5 max-w-md text-[11px] sm:text-xs text-[#9BA3AF]">
              Earn unlimited lifetime commissions on every referral with fast, automated payouts and no caps
            </p>
          </div>
        )}
      </div>

      {/* Soft perimeter vignette fading smoothly into surrounding matte slate */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_88%_86%_at_50%_50%,transparent_60%,rgba(9,11,15,0.65)_100%)]"
      />

      {/* Refined GPU-composited ambient light sweep */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 affiliate-banner-sheen"
      />

      {/* Subtle interactive hover specular sheen */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-500 bg-[linear-gradient(115deg,transparent_30%,rgba(34,197,94,0.06)_48%,rgba(255,255,255,0.04)_52%,transparent_70%)]"
      />

      {/* Top emerald hairline accent */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#22C55E]/40 to-transparent opacity-75 group-hover:opacity-100 transition-opacity duration-500"
      />

      {/* Bottom hairline depth */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-white/[0.06] to-transparent"
      />
    </motion.section>
  );
};
