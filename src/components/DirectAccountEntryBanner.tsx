import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

export const DIRECT_ACCOUNT_BANNER_SRC = '/assets/aistudio/1797658291026_4a156115.png';

interface DirectAccountEntryBannerProps {
  onClaimDirectAccount: () => void;
  onDismiss?: () => void;
}

export const DirectAccountEntryBanner: React.FC<DirectAccountEntryBannerProps> = ({
  onClaimDirectAccount,
  onDismiss,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [isVisible, setIsVisible] = useState(true);
  const [imageReady, setImageReady] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setImageReady(true);
    }, 650);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!isVisible) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsVisible(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isVisible]);

  if (imageFailed) {
    return null;
  }

  const handleDismiss = () => {
    setIsVisible(false);
  };

  const handleClaim = () => {
    setIsVisible(false);
    onClaimDirectAccount();
  };

  return (
    <AnimatePresence onExitComplete={() => onDismiss?.()}>
      {isVisible && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="No Challenge Direct Account"
          data-testid="direct-account-entry-banner"
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: imageReady ? 1 : 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.26, ease: 'easeOut' }}
          onClick={handleDismiss}
          className="fixed inset-0 z-[90] flex items-center justify-center p-3.5 sm:p-6 bg-[#07080A]/82 overflow-hidden"
        >
          {/* Centered Pop-Up Frame */}
          <motion.div
            data-testid="direct-account-banner-card"
            initial={
              prefersReducedMotion
                ? false
                : { opacity: 0, scale: 0.88, y: 22 }
            }
            animate={
              imageReady
                ? { opacity: 1, scale: 1, y: 0 }
                : { opacity: 0, scale: 0.88, y: 22 }
            }
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.94, y: 12 }
            }
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : {
                    type: 'spring',
                    stiffness: 230,
                    damping: 22,
                    mass: 0.85,
                    opacity: { duration: 0.34, ease: [0.22, 1, 0.36, 1] },
                  }
            }
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-[800px] will-change-transform"
          >
            {/* Atmospheric Red Rose Backlighting Aura */}
            <motion.div
              aria-hidden="true"
              initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.92 }}
              animate={imageReady ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.92 }}
              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
              className="pointer-events-none absolute -inset-8 sm:-inset-14 -z-10"
              style={{
                background:
                  'radial-gradient(ellipse 70% 66% at 50% 52%, rgba(244, 63, 94, 0.44) 0%, rgba(225, 29, 72, 0.25) 40%, rgba(159, 18, 57, 0.1) 66%, transparent 84%)',
                filter: 'blur(28px)',
              }}
            />

            {/* Tight Rose Halo Framing the Dark Banner Edges */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -inset-[3px] -z-10 rounded-[23px] sm:rounded-[31px]"
              style={{
                background:
                  'radial-gradient(ellipse 88% 88% at 50% 50%, rgba(244, 63, 94, 0.34), rgba(225, 29, 72, 0.14) 65%, transparent 100%)',
                filter: 'blur(10px)',
              }}
            />

            {/* Crisp Cropped Banner Card (1306x610 visible card inside 1536x666 asset) */}
            <div
              className="relative w-full rounded-[20px] sm:rounded-[28px] overflow-hidden bg-[#0B0D10] ring-1 ring-[#F43F5E]/35 shadow-[0_0_55px_-8px_rgba(244,63,94,0.42),0_26px_70px_-14px_rgba(225,29,72,0.45),0_20px_50px_-12px_rgba(0,0,0,0.9)]"
              style={{ aspectRatio: '1306 / 610' }}
            >
              <button
                type="button"
                data-testid="direct-account-banner-cta"
                onClick={handleClaim}
                aria-label="No Challenge Direct Account — Claim Direct Account"
                className="block relative w-full h-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F43F5E]"
              >
                <img
                  src={DIRECT_ACCOUNT_BANNER_SRC}
                  alt="No Challenge Direct Account — Start trading immediately with zero assessment hurdles"
                  decoding="async"
                  fetchPriority="high"
                  draggable={false}
                  onLoad={() => setImageReady(true)}
                  onError={() => setImageFailed(true)}
                  className="max-w-none block select-none pointer-events-none"
                  style={{
                    position: 'absolute',
                    left: '-8.8055%',
                    top: '-4.5902%',
                    width: '117.611%',
                    height: '109.1803%',
                  }}
                />
                {/* Soft inner perimeter blend so edges merge smoothly into #0B0D10 / #101317 */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    boxShadow: 'inset 0 0 28px 6px rgba(11, 13, 16, 0.55)',
                  }}
                />
              </button>

              <button
                type="button"
                data-testid="direct-account-banner-close"
                onClick={handleDismiss}
                aria-label="Close banner"
                className="absolute top-2.5 right-2.5 sm:top-4 sm:right-4 z-20 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[#101317]/90 hover:bg-[#181D24] border border-white/15 hover:border-[#F43F5E]/50 text-[#D1D5DB] hover:text-white flex items-center justify-center transition-colors cursor-pointer shadow-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
