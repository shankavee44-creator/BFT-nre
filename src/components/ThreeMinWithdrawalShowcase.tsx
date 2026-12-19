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
      className="relative w-full overflow-x-clip bg-[#07080A] pt-10 pb-4 sm:pt-14 sm:pb-6 md:pt-16 md:pb-8"
    >
      {/* Subtle matte surface lift centered behind the visual */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 65% 58% at 50% 48%, rgba(16, 19, 23, 0.72) 0%, #07080A 78%)',
        }}
      />

      <div className="relative z-10 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col items-center">
        {/* Anchored aspect-ratio wrapper prevents any layout shift while animating transform/opacity */}
        <div className="relative w-full max-w-[780px] lg:max-w-[860px] aspect-[16/9] select-none">
          {/* Restrained ambient rim glow that swells gently on each scroll pop-up */}
          <motion.div
            aria-hidden="true"
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.78 }}
            whileInView={{ opacity: 1, scale: 1 }}
            viewport={{ once: false, amount: 0.18 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { duration: 0.75, ease: [0.22, 1, 0.36, 1] }
            }
            className="pointer-events-none absolute inset-[8%] will-change-transform"
            style={{
              background:
                'radial-gradient(ellipse 62% 52% at 50% 52%, rgba(148, 210, 235, 0.12) 0%, rgba(16, 19, 23, 0.04) 52%, transparent 78%)',
            }}
          />

          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.84, y: 26 }}
            whileInView={{ opacity: 1, scale: 1, y: 0 }}
            viewport={{ once: false, amount: 0.18 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : {
                    type: 'spring',
                    stiffness: 185,
                    damping: 19,
                    mass: 0.85,
                    opacity: { duration: 0.42, ease: [0.22, 1, 0.36, 1] },
                  }
            }
            className="relative w-full h-full will-change-transform"
          >
            {/* Multi-stage radial + bottom mask so reflections and cyan glow dissolve smoothly with zero cut-off lines */}
            <div
              className="relative w-full h-full overflow-hidden"
              style={{
                WebkitMaskImage:
                  'radial-gradient(ellipse 78% 72% at 50% 46%, #000 42%, rgba(0,0,0,0.72) 60%, rgba(0,0,0,0.22) 78%, transparent 96%)',
                maskImage:
                  'radial-gradient(ellipse 78% 72% at 50% 46%, #000 42%, rgba(0,0,0,0.72) 60%, rgba(0,0,0,0.22) 78%, transparent 96%)',
              }}
            >
              <img
                src={WITHDRAWAL_3MIN_IMAGE_SRC}
                alt="3 min withdrawal"
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setImageFailed(true)}
                className="w-full h-full object-contain object-center block brightness-[0.95] contrast-[1.04] saturate-[0.86]"
              />

              {/* Soft clean bottom fade into #07080A eliminating reflection cut-off & colored artifacts */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(to bottom, #07080A 0%, rgba(7,8,10,0.18) 12%, transparent 26%, transparent 62%, rgba(7,8,10,0.52) 78%, rgba(7,8,10,0.92) 91%, #07080A 100%)',
                }}
              />

              {/* Side edge fades into #07080A */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(to right, #07080A 0%, rgba(7,8,10,0.45) 12%, transparent 28%, transparent 72%, rgba(7,8,10,0.45) 88%, #07080A 100%)',
                }}
              />
            </div>
          </motion.div>
        </div>
      </div>

      {/* Seamless lower fade directly into PricingTiers (#07080A) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#07080A] to-transparent"
      />
    </section>
  );
};
