import React, { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

export const WITHDRAWAL_3MIN_IMAGE_SRC =
  '/assets/aistudio/Gemini_Generated_Image__1__d50aaaaa.jpeg';

export const ThreeMinWithdrawalShowcase: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const [imageFailed, setImageFailed] = useState(false);

  if (imageFailed) {
    return null;
  }

  return (
    <section
      data-testid="withdrawal-3min-showcase"
      aria-label="3 minute withdrawal"
      className="relative w-full overflow-x-clip bg-[#07080A] border-b border-white/[0.08] pt-8 pb-10 sm:pt-12 sm:pb-16 md:pt-14 md:pb-20"
    >
      {/* Matte #0B0D10 / #101317 atmospheric backdrop pool dissolving cleanly into #07080A */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 72% 62% at 50% 44%, rgba(16, 19, 23, 0.85) 0%, rgba(11, 13, 16, 0.45) 48%, #07080A 82%)',
        }}
      />

      <div className="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col items-center text-center font-sans">
        {/* Anchored 16:9 wrapper prevents any layout shift while animating transform/opacity */}
        <div className="relative w-full max-w-[460px] sm:max-w-[660px] md:max-w-[780px] aspect-[16/9] select-none mb-6 sm:mb-8">
          {/* Layer 1: Cool steel-cyan floor illumination settling behind the metallic "3" */}
          <motion.div
            aria-hidden="true"
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.78 }}
            whileInView={{ opacity: 1, scale: 1 }}
            viewport={{ once: false, amount: 0.15 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { duration: 0.85, ease: [0.22, 1, 0.36, 1] }
            }
            className="pointer-events-none absolute -inset-4 sm:-inset-8 will-change-transform"
            style={{
              background:
                'radial-gradient(ellipse 58% 48% at 48% 58%, rgba(56, 189, 248, 0.14) 0%, rgba(148, 210, 235, 0.08) 42%, transparent 74%)',
            }}
          />

          {/* Layer 2: Replayable GPU-accelerated scroll pop-up on every viewport entry */}
          <motion.div
            data-testid="withdrawal-3min-card"
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.85, y: 28 }}
            whileInView={{ opacity: 1, scale: 1, y: 0 }}
            viewport={{ once: false, amount: 0.15 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : {
                    type: 'spring',
                    stiffness: 175,
                    damping: 19,
                    mass: 0.88,
                    opacity: { duration: 0.44, ease: [0.22, 1, 0.36, 1] },
                  }
            }
            className="relative w-full h-full will-change-transform"
          >
            {/* Intersected edge masks keep full "3 min withdrawal" crisp while dissolving all 4 sides & corners */}
            <div
              className="relative w-full h-full overflow-hidden"
              style={{
                WebkitMaskImage: [
                  'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.6) 6%, #000 15%, #000 86%, rgba(0,0,0,0.55) 95%, transparent 100%)',
                  'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.65) 6%, #000 14%, #000 78%, rgba(0,0,0,0.4) 91%, transparent 100%)',
                  'radial-gradient(ellipse 90% 86% at 52% 48%, #000 58%, rgba(0,0,0,0.72) 78%, transparent 98%)',
                ].join(', '),
                WebkitMaskComposite: 'source-in',
                maskImage: [
                  'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.6) 6%, #000 15%, #000 86%, rgba(0,0,0,0.55) 95%, transparent 100%)',
                  'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.65) 6%, #000 14%, #000 78%, rgba(0,0,0,0.4) 91%, transparent 100%)',
                  'radial-gradient(ellipse 90% 86% at 52% 48%, #000 58%, rgba(0,0,0,0.72) 78%, transparent 98%)',
                ].join(', '),
                maskComposite: 'intersect',
              }}
            >
              <img
                src={WITHDRAWAL_3MIN_IMAGE_SRC}
                alt="3 min withdrawal"
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setImageFailed(true)}
                className="w-full h-full object-contain object-center block brightness-[0.96] contrast-[1.04] saturate-[0.9]"
              />

              {/* Soft internal top/bottom perimeter feathering into matte #0B0D10 / #07080A */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(to bottom, rgba(7,8,10,0.75) 0%, transparent 14%, transparent 72%, rgba(7,8,10,0.68) 90%, #07080A 100%)',
                }}
              />
            </div>
          </motion.div>
        </div>

        {/* Matching Editorial Headline & Supporting Line */}
        <motion.div
          data-testid="withdrawal-3min-copy"
          initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: false, amount: 0.2 }}
          transition={
            prefersReducedMotion
              ? { duration: 0 }
              : { duration: 0.45, delay: 0.06, ease: [0.22, 1, 0.36, 1] }
          }
          className="will-change-transform"
        >
          <h2 className="font-display text-[28px] sm:text-[40px] md:text-[48px] lg:text-[52px] font-bold tracking-[-0.03em] text-white leading-[1.08] max-w-3xl mx-auto text-balance">
            Fast payouts without friction
          </h2>
          <p className="mt-3 sm:mt-4 text-[15px] sm:text-[17px] text-[#9BA3AF] font-normal leading-relaxed max-w-xl mx-auto text-balance">
            Profits moved in minutes, not days.
          </p>
        </motion.div>
      </div>
    </section>
  );
};
