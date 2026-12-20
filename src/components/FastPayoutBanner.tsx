import React, { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

export const FAST_PAYOUT_BANNER_SRC =
  '/assets/aistudio/Gemini_Generated_Image_b7ca6b0fbd1a00bc_75fde77b.jpeg';

export const FastPayoutBanner: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const [imageError, setImageError] = useState(false);

  return (
    <motion.section
      aria-label="Instant Trading Withdrawal Guarantee — 3 Min Fast Payout"
      data-testid="fast-payout-banner"
      initial={
        prefersReducedMotion
          ? false
          : { opacity: 0, y: 14, scale: 0.94 }
      }
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.5, ease: [0.16, 1, 0.3, 1] }
      }
      className="group relative w-full overflow-hidden rounded-xl bg-[#11141A]"
    >
      {/* Subtle emerald & warm gold ambient glow matching banner typography and chart motifs */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-[4%] inset-y-[10%] rounded-xl opacity-85 group-hover:opacity-100 transition-opacity duration-500 bg-[radial-gradient(ellipse_48%_92%_at_24%_52%,rgba(234,179,8,0.12)_0%,rgba(34,197,94,0.06)_48%,transparent_76%),radial-gradient(ellipse_46%_92%_at_82%_52%,rgba(34,197,94,0.14)_0%,rgba(34,197,94,0.035)_52%,transparent_78%)]"
      />

      {/* Seamless blended 4.206:1 banner viewport — exact aspect ratio prevents mobile clipping while mix-blend-screen melts black edges */}
      <div className="relative w-full aspect-[4.206/1] flex items-center justify-center overflow-hidden">
        {!imageError ? (
          <img
            src={FAST_PAYOUT_BANNER_SRC}
            alt="Instant Trading Withdrawal Guarantee — 3 Min Fast Payout: Processed within 3 minutes; secure automated payouts directly to your account. 24/7 Automated, 100% Guaranteed, SLA Active."
            referrerPolicy="no-referrer"
            loading="eager"
            decoding="async"
            onError={() => setImageError(true)}
            className="h-full w-full object-contain object-center mix-blend-screen fast-payout-banner-mask select-none will-change-transform transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.015]"
          />
        ) : (
          <div className="flex w-full items-center justify-between gap-4 rounded-xl border border-[#22C55E]/25 bg-[#0C1210] px-4 sm:px-5 py-3.5">
            <div className="min-w-0">
              <div className="text-[10px] sm:text-xs font-mono font-bold tracking-wider uppercase text-[#4ADE80]">
                Instant Trading Withdrawal Guarantee
              </div>
              <div className="text-lg sm:text-2xl font-display font-extrabold tracking-tight text-white leading-tight mt-0.5">
                <span className="text-[#EAB308]">3 MIN</span> FAST PAYOUT
              </div>
              <p className="text-[11px] sm:text-xs text-[#9BA3AF] mt-0.5">
                Processed within 3 minutes; secure automated payouts directly to your account
              </p>
            </div>
            <div className="hidden sm:flex flex-col items-end shrink-0 rounded-lg bg-[#22C55E]/10 border border-[#22C55E]/35 px-3 py-1.5 text-right">
              <span className="text-xs font-bold text-[#22C55E]">24/7 AUTOMATED</span>
              <span className="text-[10px] font-mono text-[#CBD5E1]">100% GUARANTEED · SLA ACTIVE</span>
            </div>
          </div>
        )}
      </div>

      {/* Refined GPU-composited ambient light sweep & hover sheen clipped cleanly inside the card bezel */}
      {!imageError && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-[4%] inset-y-[14%] overflow-hidden rounded-xl"
        >
          <div className="absolute inset-y-0 -left-1/3 w-1/3 fast-payout-sheen" />
          <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-500 bg-[linear-gradient(112deg,transparent_28%,rgba(234,179,8,0.06)_45%,rgba(34,197,94,0.08)_55%,transparent_72%)]" />
        </div>
      )}
    </motion.section>
  );
};
