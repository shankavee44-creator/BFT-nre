import React, { useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useBidirectionalReveal } from '../hooks/useBidirectionalReveal';

export const REGULATED_BROKER_BANNER_SRC =
  '/assets/aistudio/Gemini_Generated_Image_0cc26b4c213e43ca_e91d591f.jpeg';

export const RegulatedBrokerBanner: React.FC = () => {
  const sectionRef = useRef<HTMLElement | null>(null);
  const prefersReducedMotion = useReducedMotion();
  const [imageError, setImageError] = useState(false);
  const isVisible = useBidirectionalReveal(sectionRef, { prefersReducedMotion });

  return (
    <section
      ref={sectionRef}
      data-testid="regulated-broker-banner-section"
      aria-label="Binaryfundedtrader is a licensed and regulated online broker"
      className="relative w-full overflow-x-clip bg-[#07080A] border-b border-white/[0.08] pt-8 pb-12 sm:pt-12 sm:pb-16 md:pt-14 md:pb-20 select-none"
    >
      {/* Subtle #090b0f atmospheric glow pool melting seamlessly into #07080A */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 74% 66% at 50% 50%, rgba(15, 19, 26, 0.72) 0%, rgba(9, 11, 15, 0.45) 52%, #07080A 86%)',
        }}
      />

      <div className="relative z-10 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div
          data-testid="regulated-broker-banner"
          data-revealed={isVisible ? 'true' : 'false'}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 20, scale: 0.975 }}
          animate={isVisible ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 20, scale: 0.975 }}
          transition={
            prefersReducedMotion
              ? { duration: 0 }
              : isVisible
              ? { duration: 0.56, ease: [0.22, 1, 0.36, 1] }
              : { duration: 0.16, ease: 'easeOut' }
          }
          className={`group relative w-full overflow-hidden rounded-2xl bg-[#090b0f] border transition-[border-color,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 will-change-transform ${
            isVisible
              ? 'border-white/[0.11] hover:border-white/[0.18]'
              : 'border-white/[0.06]'
          }`}
          style={{
            boxShadow: '0 22px 54px -26px rgba(0, 0, 0, 0.85)',
          }}
        >
          {/* Matte-dark radial surface depth & hover aura behind headline and badges */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-80 group-hover:opacity-100 transition-opacity duration-500 bg-[radial-gradient(ellipse_68%_72%_at_50%_46%,rgba(28,36,48,0.42)_0%,rgba(14,18,24,0.28)_48%,rgba(9,11,15,0.92)_100%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-500 bg-[radial-gradient(ellipse_55%_44%_at_50%_76%,rgba(34,197,94,0.065)_0%,transparent_72%)]"
          />

          {/* Seamless 3332:1152 blended artwork container balanced vertically inside the frame */}
          <div className="relative w-full px-3 sm:px-8 md:px-12 pb-2 sm:pb-4">
            <div className="relative w-full aspect-[3332/1152] -mt-4 sm:-mt-9 md:-mt-12 flex items-center justify-center overflow-hidden">
              {!imageError ? (
                <img
                  src={REGULATED_BROKER_BANNER_SRC}
                  alt="Binaryfundedtrader is a licensed and regulated online broker — The Financial Commission, Compensation Fund €20,000, Verify My Trade, Financial Verification, Financial Societas"
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={() => setImageError(true)}
                  className="w-full h-full object-contain object-center block mix-blend-screen trust-broker-banner-mask select-none will-change-transform transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.012]"
                />
              ) : (
                <div className="flex flex-col items-center justify-center text-center py-6 px-4">
                  <h3 className="font-display text-xl sm:text-3xl font-bold text-white tracking-tight">
                    Binaryfundedtrader is a licensed and regulated online broker
                  </h3>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-4 text-xs text-[#9BA3AF] font-medium">
                    <span>The Financial Commission</span>
                    <span>•</span>
                    <span>Compensation Fund €20,000</span>
                    <span>•</span>
                    <span>Verify My Trade</span>
                  </div>
                </div>
              )}

              {/* Soft internal vignette ensuring zero rectangular edges */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(ellipse 92% 86% at 50% 52%, transparent 60%, rgba(9,11,15,0.52) 86%, #090b0f 100%)',
                }}
              />
            </div>
          </div>

          {/* Calm GPU-composited entrance border highlight + ambient light sweep */}
          {!imageError && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl"
            >
              <div className="absolute inset-y-0 -left-1/3 w-1/3 trust-broker-sheen" />
              {!prefersReducedMotion && (
                <motion.div
                  initial={false}
                  animate={
                    isVisible
                      ? { x: '340%', opacity: [0, 0.9, 0] }
                      : { x: '-120%', opacity: 0 }
                  }
                  transition={
                    isVisible
                      ? { duration: 0.85, delay: 0.14, ease: [0.22, 1, 0.36, 1] }
                      : { duration: 0.12 }
                  }
                  className="absolute inset-y-0 left-0 w-1/3 skew-x-[-18deg] bg-[linear-gradient(90deg,transparent_0%,rgba(255,255,255,0.035)_45%,rgba(34,197,94,0.06)_55%,transparent_100%)] will-change-transform"
                />
              )}
              <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-500 bg-[linear-gradient(112deg,transparent_28%,rgba(255,255,255,0.035)_47%,rgba(34,197,94,0.04)_53%,transparent_72%)]" />
              <div
                className={`absolute inset-x-10 top-0 h-px transition-opacity duration-700 ${
                  isVisible ? 'opacity-75 group-hover:opacity-100' : 'opacity-20'
                } bg-gradient-to-r from-transparent via-white/30 to-transparent`}
              />
            </div>
          )}
        </motion.div>
      </div>
    </section>
  );
};
