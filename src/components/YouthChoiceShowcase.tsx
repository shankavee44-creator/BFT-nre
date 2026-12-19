import React, { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

export const YOUTH_CHOICE_AWARD_SRC = '/assets/aistudio/1797669806082.jpg_e2aee51a.jpeg';

export const YouthChoiceShowcase: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const [imageFailed, setImageFailed] = useState(false);

  if (imageFailed) {
    return null;
  }

  return (
    <section
      data-testid="youth-choice-showcase"
      aria-label="Youth's Choice — The Most Popular Prop Firm for Young Traders"
      className="relative w-full overflow-x-clip bg-[#07080A] border-b border-white/[0.08] pt-8 pb-10 sm:pt-12 sm:pb-16 md:pt-14 md:pb-20"
    >
      {/* Matte #0B0D10 / #101317 atmospheric backdrop pool merging smoothly into neighboring sections */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 74% 62% at 50% 44%, rgba(16, 19, 23, 0.88) 0%, rgba(11, 13, 16, 0.48) 50%, #07080A 84%)',
        }}
      />

      <div className="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col items-center text-center font-sans">
        {/* Anchored 16:9 wrapper prevents any layout shift while animating transform/opacity */}
        <div className="relative w-full max-w-[460px] sm:max-w-[660px] md:max-w-[780px] aspect-[16/9] select-none mb-6 sm:mb-8">
          {/* Layer 1: Warm metallic gold ambient bloom settling softly behind the visual */}
          <motion.div
            aria-hidden="true"
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.84 }}
            whileInView={{ opacity: 1, scale: 1 }}
            viewport={{ once: false, amount: 0.15 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { duration: 0.88, ease: [0.22, 1, 0.36, 1] }
            }
            className="pointer-events-none absolute -inset-5 sm:-inset-10 will-change-transform"
            style={{
              background:
                'radial-gradient(ellipse 64% 52% at 50% 52%, rgba(234, 179, 8, 0.13) 0%, rgba(217, 119, 6, 0.06) 44%, transparent 76%)',
            }}
          />

          {/* Layer 2: Smooth GPU-accelerated scroll pop-up synchronized with matte dark blending */}
          <motion.div
            data-testid="youth-choice-showcase-card"
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.88, y: 26 }}
            whileInView={{ opacity: 1, scale: 1, y: 0 }}
            viewport={{ once: false, amount: 0.15 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : {
                    type: 'spring',
                    stiffness: 180,
                    damping: 20,
                    mass: 0.88,
                    opacity: { duration: 0.46, ease: [0.22, 1, 0.36, 1] },
                  }
            }
            className="relative w-full h-full will-change-transform"
          >
            {/* Intersected edge masks eliminate any rectangular border/seam while keeping award typography & star badge unclipped */}
            <div
              className="relative w-full h-full overflow-hidden"
              style={{
                WebkitMaskImage: [
                  'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.65) 4%, #000 9%, #000 91%, rgba(0,0,0,0.65) 96%, transparent 100%)',
                  'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.65) 4.5%, #000 10%, #000 88%, rgba(0,0,0,0.55) 95.5%, transparent 100%)',
                  'radial-gradient(ellipse 96% 94% at 50% 49%, #000 66%, rgba(0,0,0,0.72) 84%, transparent 100%)',
                ].join(', '),
                WebkitMaskComposite: 'source-in',
                maskImage: [
                  'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.65) 4%, #000 9%, #000 91%, rgba(0,0,0,0.65) 96%, transparent 100%)',
                  'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.65) 4.5%, #000 10%, #000 88%, rgba(0,0,0,0.55) 95.5%, transparent 100%)',
                  'radial-gradient(ellipse 96% 94% at 50% 49%, #000 66%, rgba(0,0,0,0.72) 84%, transparent 100%)',
                ].join(', '),
                maskComposite: 'intersect',
              }}
            >
              <img
                src={YOUTH_CHOICE_AWARD_SRC}
                alt="Youth's Choice — The Most Popular Prop Firm for Young Traders, Presented to Binaryfundedtrader"
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setImageFailed(true)}
                className="w-full h-full object-contain object-center block select-none brightness-[0.96] contrast-[1.03] saturate-[0.96]"
              />

              {/* Subtle perimeter dark atmospheric blend matching #0B0D10 / #07080A */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(ellipse 92% 88% at 50% 49%, transparent 62%, rgba(7,8,10,0.55) 88%, #07080A 100%)',
                }}
              />
            </div>
          </motion.div>
        </div>

        {/* Matching Editorial Headline & Supporting Line */}
        <motion.div
          data-testid="youth-choice-copy"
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
            Trusted by young traders everywhere
          </h2>
          <p className="mt-3 sm:mt-4 text-[15px] sm:text-[17px] text-[#9BA3AF] font-normal leading-relaxed max-w-xl mx-auto text-balance">
            Built for speed, clarity, and real execution.
          </p>
        </motion.div>
      </div>
    </section>
  );
};
