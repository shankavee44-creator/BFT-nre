import React, { useEffect, useRef, useState } from 'react';

export const WITHDRAWAL_3MIN_IMAGE_SRC =
  '/assets/aistudio/Gemini_Generated_Image__1__d50aaaaa.jpeg';

export const ThreeMinWithdrawalShowcase: React.FC = () => {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry?.isIntersecting) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      {
        threshold: 0.2,
        rootMargin: '0px 0px -40px 0px',
      }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  if (imageFailed) {
    return null;
  }

  return (
    <section
      ref={sectionRef}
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
        <div
          className={`relative w-full max-w-[780px] lg:max-w-[860px] aspect-[16/9] select-none will-change-transform ${
            isVisible ? 'animate-bft-popup-reveal' : 'opacity-0'
          }`}
          style={
            !isVisible
              ? { transform: 'translate3d(0, 28px, 0) scale(0.88)' }
              : undefined
          }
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
