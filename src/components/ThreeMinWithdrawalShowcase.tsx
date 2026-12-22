import React, { useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { useShowcaseScrollChoreography } from '../hooks/useShowcaseScrollChoreography';

export const WITHDRAWAL_3MIN_IMAGE_SRC =
  '/assets/aistudio/Gemini_Generated_Image__1__d50aaaaa.jpeg';

export const ThreeMinWithdrawalShowcase: React.FC = () => {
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
      data-testid="withdrawal-3min-showcase"
      aria-label="3 minute withdrawal"
      className="relative w-full overflow-x-clip bg-[#090b0f] pt-10 pb-12 sm:pt-14 sm:pb-16 md:pt-16 md:pb-20"
    >
      {/* Seamless matte #090b0f atmospheric pool (no hard borders or seams) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 72% 62% at 50% 44%, rgba(16, 20, 27, 0.85) 0%, rgba(9, 11, 15, 0.5) 52%, #090b0f 84%)',
        }}
      />

      <div className="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col items-center text-center font-sans">
        {/* Anchored 16:9 wrapper prevents any layout shift while animating transform/opacity */}
        <div className="group relative w-full max-w-[460px] sm:max-w-[660px] md:max-w-[780px] aspect-[16/9] select-none mb-6 sm:mb-8">
          {/* Layer 1: Cool steel-cyan ambient illumination with counter-depth scroll parallax */}
          <div
            ref={glowRef}
            aria-hidden="true"
            className="pointer-events-none absolute -inset-4 sm:-inset-8 will-change-[transform,opacity]"
            style={{
              background:
                'radial-gradient(ellipse 58% 48% at 48% 58%, rgba(56, 189, 248, 0.16) 0%, rgba(148, 210, 235, 0.09) 42%, transparent 74%)',
            }}
          />

          {/* Layer 2: Bidirectional GPU-composited image depth (opacity + translate3d + soft scale) */}
          <div
            ref={imageRef}
            data-testid="withdrawal-3min-card"
            className="relative w-full h-full will-change-[transform,opacity]"
          >
            {/* Intersected edge masks keep full "3 min withdrawal" crisp while dissolving all 4 sides & corners into #090b0f */}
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
                className="w-full h-full object-contain object-center block brightness-[0.96] contrast-[1.04] saturate-[0.9] will-change-transform transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.018]"
              />

              {/* Soft internal top/bottom perimeter feathering into matte #090b0f */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(to bottom, rgba(9,11,15,0.78) 0%, transparent 14%, transparent 72%, rgba(9,11,15,0.72) 90%, #090b0f 100%)',
                }}
              />

              {/* Subtle GPU hover sheen sweep */}
              {!prefersReducedMotion && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-0 group-hover:opacity-100 -translate-x-full group-hover:translate-x-full transition-[transform,opacity] duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] bg-[linear-gradient(112deg,transparent_30%,rgba(148,210,235,0.07)_48%,rgba(255,255,255,0.1)_52%,transparent_72%)] will-change-[transform,opacity]"
                />
              )}
            </div>
          </div>
        </div>

        {/* Staggered Editorial Headline & Sub-Caption (GPU transform + opacity) */}
        <div data-testid="withdrawal-3min-copy" className="max-w-3xl mx-auto">
          <h2
            ref={headingRef}
            className="font-display text-[28px] sm:text-[40px] md:text-[48px] lg:text-[52px] font-bold tracking-[-0.03em] text-white leading-[1.08] max-w-3xl mx-auto text-balance will-change-[transform,opacity]"
          >
            Fast payouts without friction
          </h2>
          <p
            ref={captionRef}
            className="mt-3 sm:mt-4 text-[15px] sm:text-[17px] text-[#9BA3AF] font-normal leading-relaxed max-w-xl mx-auto text-balance will-change-[transform,opacity]"
          >
            Profits moved in minutes, not days.
          </p>
        </div>
      </div>
    </section>
  );
};
