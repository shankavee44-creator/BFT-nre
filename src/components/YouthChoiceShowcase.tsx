import React, { useRef, useState } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import { useBidirectionalReveal } from '../hooks/useBidirectionalReveal';

export const YOUTH_CHOICE_AWARD_SRC = '/assets/aistudio/1797669806082.jpg_e2aee51a.jpeg';

export const YouthChoiceShowcase: React.FC = () => {
  const sectionRef = useRef<HTMLElement | null>(null);
  const prefersReducedMotion = useReducedMotion();
  const [imageFailed, setImageFailed] = useState(false);
  const isVisible = useBidirectionalReveal(sectionRef, { prefersReducedMotion });

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start end', 'end start'],
  });

  const imageParallaxY = useTransform(
    scrollYProgress,
    [0, 1],
    prefersReducedMotion ? [0, 0] : [20, -20]
  );
  const glowParallaxY = useTransform(
    scrollYProgress,
    [0, 1],
    prefersReducedMotion ? [0, 0] : [12, -12]
  );

  if (imageFailed) {
    return null;
  }

  return (
    <section
      ref={sectionRef}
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
        <div className="group relative w-full max-w-[460px] sm:max-w-[660px] md:max-w-[780px] aspect-[16/9] select-none mb-6 sm:mb-8">
          {/* Layer 1: Warm metallic gold ambient bloom with subtle scroll-linked depth */}
          <motion.div
            aria-hidden="true"
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.86 }}
            animate={isVisible ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.86 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : isVisible
                ? { duration: 0.65, ease: [0.22, 1, 0.36, 1] }
                : { duration: 0.16, ease: 'easeOut' }
            }
            className="pointer-events-none absolute -inset-5 sm:-inset-10 will-change-transform"
            style={{
              y: glowParallaxY,
              background:
                'radial-gradient(ellipse 64% 52% at 50% 52%, rgba(234, 179, 8, 0.15) 0%, rgba(217, 119, 6, 0.07) 44%, transparent 76%)',
            }}
          />

          {/* Layer 2: Scroll-linked parallax depth wrapper + bidirectional pop/upward reveal */}
          <motion.div
            data-testid="youth-choice-parallax"
            style={{ y: imageParallaxY }}
            className="relative w-full h-full will-change-transform"
          >
            <motion.div
              data-testid="youth-choice-showcase-card"
              data-revealed={isVisible ? 'true' : 'false'}
              initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.97, y: 24 }}
              animate={isVisible ? { opacity: 1, scale: 1, y: 0 } : { opacity: 0, scale: 0.97, y: 24 }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : isVisible
                  ? { duration: 0.52, ease: [0.22, 1, 0.36, 1] }
                  : { duration: 0.16, ease: 'easeOut' }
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
                  className="w-full h-full object-contain object-center block select-none brightness-[0.96] contrast-[1.03] saturate-[0.96] will-change-transform transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.018]"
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

                {/* Subtle warm metallic GPU hover sheen sweep */}
                {!prefersReducedMotion && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 opacity-0 group-hover:opacity-100 -translate-x-full group-hover:translate-x-full transition-[transform,opacity] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] bg-[linear-gradient(112deg,transparent_30%,rgba(234,179,8,0.08)_48%,rgba(255,255,255,0.09)_52%,transparent_72%)] will-change-transform"
                  />
                )}
              </div>
            </motion.div>
          </motion.div>
        </div>

        {/* Staggered Editorial Headline & Supporting Line (~90ms after artwork entrance) */}
        <motion.div
          data-testid="youth-choice-copy"
          data-revealed={isVisible ? 'true' : 'false'}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
          animate={isVisible ? { opacity: 1, y: 0 } : { opacity: 0, y: 18 }}
          transition={
            prefersReducedMotion
              ? { duration: 0 }
              : isVisible
              ? { duration: 0.5, delay: 0.09, ease: [0.22, 1, 0.36, 1] }
              : { duration: 0.14, ease: 'easeOut' }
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
