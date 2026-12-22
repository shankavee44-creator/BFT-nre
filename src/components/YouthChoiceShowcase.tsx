import React, { useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { useShowcaseScrollChoreography } from '../hooks/useShowcaseScrollChoreography';

export const YOUTH_CHOICE_AWARD_SRC = '/assets/aistudio/1797669806082.jpg_e2aee51a.jpeg';

export const YouthChoiceShowcase: React.FC = () => {
  const sectionRef = useRef<HTMLElement | null>(null);
  const imageRef = useRef<HTMLDivElement | null>(null);
  const glowRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const captionRef = useRef<HTMLParagraphElement | null>(null);
  const prefersReducedMotion = useReducedMotion();
  const [imageFailed, setImageFailed] = useState(false);

  useShowcaseScrollChoreography(
    { sectionRef, imageRef, glowRef, headingRef, captionRef },
    prefersReducedMotion
  );

  if (imageFailed) {
    return null;
  }

  return (
    <section
      ref={sectionRef}
      data-testid="youth-choice-showcase"
      aria-label="Youth's Choice — The Most Popular Prop Firm for Young Traders"
      className="relative w-full overflow-x-clip bg-[#090b0f] pt-10 pb-12 sm:pt-14 sm:pb-16 md:pt-16 md:pb-20"
    >
      {/* Seamless matte #090b0f atmospheric pool merging softly with neighboring sections */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 74% 62% at 50% 44%, rgba(16, 20, 27, 0.88) 0%, rgba(9, 11, 15, 0.5) 52%, #090b0f 84%)',
        }}
      />

      <div className="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col items-center text-center font-sans">
        {/* Anchored 16:9 wrapper prevents any layout shift while animating transform/opacity */}
        <div className="group relative w-full max-w-[460px] sm:max-w-[660px] md:max-w-[780px] aspect-[16/9] select-none mb-6 sm:mb-8">
          {/* Layer 1: Warm metallic gold ambient bloom with counter-depth scroll parallax */}
          <div
            ref={glowRef}
            aria-hidden="true"
            className="pointer-events-none absolute -inset-5 sm:-inset-10 will-change-[transform,opacity]"
            style={{
              background:
                'radial-gradient(ellipse 64% 52% at 50% 52%, rgba(234, 179, 8, 0.15) 0%, rgba(217, 119, 6, 0.07) 44%, transparent 76%)',
            }}
          />

          {/* Layer 2: Bidirectional GPU-composited image depth (opacity + translate3d + soft scale) */}
          <div
            ref={imageRef}
            data-testid="youth-choice-showcase-card"
            className="relative w-full h-full will-change-[transform,opacity]"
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
                className="w-full h-full object-contain object-center block select-none brightness-[0.96] contrast-[1.03] saturate-[0.96] will-change-transform transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.018]"
              />

              {/* Subtle perimeter dark atmospheric blend matching #090b0f */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(ellipse 92% 88% at 50% 49%, transparent 62%, rgba(9,11,15,0.6) 88%, #090b0f 100%)',
                }}
              />

              {/* Subtle warm metallic GPU hover sheen sweep */}
              {!prefersReducedMotion && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-0 group-hover:opacity-100 -translate-x-full group-hover:translate-x-full transition-[transform,opacity] duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] bg-[linear-gradient(112deg,transparent_30%,rgba(234,179,8,0.08)_48%,rgba(255,255,255,0.09)_52%,transparent_72%)] will-change-[transform,opacity]"
                />
              )}
            </div>
          </div>
        </div>

        {/* Staggered Editorial Headline & Sub-Caption (GPU transform + opacity) */}
        <div data-testid="youth-choice-copy" className="max-w-3xl mx-auto">
          <h2
            ref={headingRef}
            className="font-display text-[28px] sm:text-[40px] md:text-[48px] lg:text-[52px] font-bold tracking-[-0.03em] text-white leading-[1.08] max-w-3xl mx-auto text-balance will-change-[transform,opacity]"
          >
            Trusted by young traders everywhere
          </h2>
          <p
            ref={captionRef}
            className="mt-3 sm:mt-4 text-[15px] sm:text-[17px] text-[#9BA3AF] font-normal leading-relaxed max-w-xl mx-auto text-balance will-change-[transform,opacity]"
          >
            Built for speed, clarity, and real execution.
          </p>
        </div>
      </div>
    </section>
  );
};
