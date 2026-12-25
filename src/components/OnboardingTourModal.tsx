import React, { useState, useEffect, useCallback } from 'react';
import {
  Layers,
  Clock,
  Bell,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  Check,
  X,
  ArrowUpRight,
} from 'lucide-react';
import { UserProfile } from '../types';
import {
  ONBOARDING_TOUR_STEPS,
  OnboardingStepId,
  resolveNextTourStepIndex,
  resolveSafeSpotlightRect,
  persistOnboardingCompletedToNeon,
  persistOnboardingCompletedToSupabase,
} from '../utils/onboardingTour';
import { requestAccountStateSync } from '../utils/accountSync';
import { soundEngine } from '../utils/soundEffects';

interface OnboardingTourModalProps {
  isOpen: boolean;
  onClose: () => void;
  userProfile: UserProfile;
  onUpdateProfile: (updated: UserProfile) => void;
  currentTab: string;
  onNavigateTab: (tabId: string) => void;
  onOpenDepositModal?: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const STEP_ICONS: Record<OnboardingStepId, React.ReactNode> = {
  accounts_parity: <Layers className="w-4 h-4 text-[#7dd3fc]" />,
  clock_timezone: <Clock className="w-4 h-4 text-[#10b981]" />,
  payments_alerts: <Bell className="w-4 h-4 text-[#7dd3fc]" />,
  rules_affiliate: <ShieldCheck className="w-4 h-4 text-[#10b981]" />,
};

export const OnboardingTourModal: React.FC<OnboardingTourModalProps> = ({
  isOpen,
  onClose,
  userProfile,
  onUpdateProfile,
  currentTab,
  onNavigateTab,
  onOpenDepositModal,
}) => {
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [spotlightRect, setSpotlightRect] = useState<SpotlightRect | null>(null);
  const [isPersisting, setIsPersisting] = useState<boolean>(false);

  const currentStep = ONBOARDING_TOUR_STEPS[currentIndex] || ONBOARDING_TOUR_STEPS[0];
  const isFirstStep = currentIndex === 0;
  const isLastStep = currentIndex === ONBOARDING_TOUR_STEPS.length - 1;
  const isIceAccent = currentStep.accent === 'ice';

  // Reset to Step 1 whenever opened
  useEffect(() => {
    if (isOpen) {
      setCurrentIndex(0);
    }
  }, [isOpen]);

  // Measure target spotlight element safely without throwing on mobile/unmounted nodes
  const updateTargetSpotlight = useCallback(() => {
    if (!isOpen || typeof document === 'undefined' || typeof window === 'undefined') {
      setSpotlightRect(null);
      return;
    }

    const safeQuery = (sel: string): HTMLElement | null => {
      try {
        return typeof sel === 'string' && sel.length > 0
          ? (document.querySelector(sel) as HTMLElement | null)
          : null;
      } catch {
        return null;
      }
    };

    try {
      const vw =
        Number.isFinite(window.innerWidth) && window.innerWidth > 0 ? window.innerWidth : 390;
      const vh =
        Number.isFinite(window.innerHeight) && window.innerHeight > 0 ? window.innerHeight : 844;
      const result = resolveSafeSpotlightRect(
        Array.isArray(currentStep?.targetSelectors) ? currentStep.targetSelectors : [],
        safeQuery,
        { width: vw, height: vh },
        4
      );
      setSpotlightRect(result.rect);
    } catch {
      setSpotlightRect(null);
    }
  }, [isOpen, currentStep]);

  useEffect(() => {
    if (!isOpen) {
      setSpotlightRect(null);
      return;
    }

    const timer1 = window.setTimeout(updateTargetSpotlight, 80);
    const timer2 = window.setTimeout(updateTargetSpotlight, 300);

    window.addEventListener('resize', updateTargetSpotlight, { passive: true });
    window.addEventListener('scroll', updateTargetSpotlight, true);

    return () => {
      window.clearTimeout(timer1);
      window.clearTimeout(timer2);
      window.removeEventListener('resize', updateTargetSpotlight);
      window.removeEventListener('scroll', updateTargetSpotlight, true);
    };
  }, [isOpen, currentIndex, currentTab, updateTargetSpotlight]);

  // Persist permanent dismissal/completion to Neon PostgreSQL (`no-store`) for PC <-> Mobile parity
  const handlePersistDismiss = async () => {
    if (isPersisting) return;
    setIsPersisting(true);
    try {
      soundEngine.playUiClick();
    } catch {
      // ignore audio errors
    }

    const dismissedAt = new Date().toISOString();
    const updatedProfile: UserProfile = {
      ...userProfile,
      onboarding_completed: true,
      onboardingCompleted: true,
      updatedAt: dismissedAt,
    };
    onUpdateProfile(updatedProfile);
    onClose();

    try {
      await Promise.allSettled([
        persistOnboardingCompletedToNeon({
          userId: userProfile?.id,
          email: userProfile?.email,
          completed: true,
          nowIso: dismissedAt,
        }),
        persistOnboardingCompletedToSupabase({
          userId: userProfile?.id,
          email: userProfile?.email,
        }),
      ]);
      requestAccountStateSync('onboarding_completed');
    } finally {
      setIsPersisting(false);
    }
  };

  // Temporary non-permanent close (`Skip` button closes cleanly for now without blocking workspace)
  const handleSkipForNow = () => {
    try {
      soundEngine.playUiClick();
    } catch {
      // ignore audio errors
    }
    onClose();
  };

  const handleNext = () => {
    try {
      soundEngine.playUiClick();
    } catch {
      // ignore audio errors
    }
    const { nextIndex, isCompleted } = resolveNextTourStepIndex({
      currentIndex,
      action: 'next',
    });
    if (isCompleted) {
      void handlePersistDismiss();
      return;
    }
    setCurrentIndex(nextIndex);
  };

  const handleBack = () => {
    try {
      soundEngine.playUiClick();
    } catch {
      // ignore audio errors
    }
    const { nextIndex } = resolveNextTourStepIndex({
      currentIndex,
      action: 'back',
    });
    setCurrentIndex(nextIndex);
  };

  const handleStepDotClick = (targetIdx: number) => {
    try {
      soundEngine.playUiClick();
    } catch {
      // ignore audio errors
    }
    const { nextIndex } = resolveNextTourStepIndex({
      currentIndex,
      action: 'goto',
      targetIndex: targetIdx,
    });
    setCurrentIndex(nextIndex);
  };

  const handleQuickNavigate = (tab: string, subTab?: string) => {
    try {
      soundEngine.playUiClick();
    } catch {
      // ignore audio errors
    }
    onNavigateTab(tab);
    if (subTab && typeof window !== 'undefined') {
      window.setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent('bft-select-dashboard-subtab', {
            detail: { subTab },
          })
        );
      }, 40);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      data-testid="onboarding-tour-overlay"
      className="fixed inset-0 z-[115] pointer-events-none flex items-end md:items-end justify-center md:justify-end p-3 sm:p-5"
    >
      {/* Subtle non-blocking spotlight highlight ring (never covers or locks the workspace) */}
      {spotlightRect && (
        <div
          data-testid="onboarding-spotlight-ring"
          style={{
            transform: `translate3d(${Math.round(spotlightRect.left)}px, ${Math.round(spotlightRect.top)}px, 0)`,
            width: `${Math.round(spotlightRect.width)}px`,
            height: `${Math.round(spotlightRect.height)}px`,
          }}
          className={`fixed top-0 left-0 rounded-xl border pointer-events-none z-[114] transition-[transform,opacity] duration-200 ${
            isIceAccent
              ? 'border-[#7dd3fc]/80 bg-[#7dd3fc]/[0.06] shadow-[0_0_0_1px_rgba(125,211,252,0.18)]'
              : 'border-[#10b981]/80 bg-[#10b981]/[0.06] shadow-[0_0_0_1px_rgba(16,185,129,0.18)]'
          }`}
          aria-hidden="true"
        />
      )}

      {/* Compact floating card on desktop (max 380px) / compact bottom sheet on mobile */}
      <aside
        role="dialog"
        aria-modal="false"
        aria-labelledby="onboarding-tour-step-title"
        data-testid="onboarding-tour-dialog"
        className="pointer-events-auto relative z-[116] w-full max-w-[380px] rounded-2xl bg-[#090b0f]/95 backdrop-blur-md border border-white/[0.12] shadow-[0_18px_48px_rgba(0,0,0,0.75)] p-4 text-slate-100 font-sans transition-[transform,opacity] duration-200 will-change-transform"
      >
        {/* Top Row: Progress dots + step counter + Close */}
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2 min-w-0">
            <span
              data-testid="onboarding-step-counter"
              className={`text-[10.5px] font-mono font-semibold tabular-nums whitespace-nowrap ${
                isIceAccent ? 'text-[#7dd3fc]' : 'text-[#10b981]'
              }`}
            >
              {currentStep.stepNumber} / {ONBOARDING_TOUR_STEPS.length}
            </span>
            <div
              className="flex items-center gap-1"
              role="tablist"
              aria-label="Onboarding Tutorial Steps"
            >
              {ONBOARDING_TOUR_STEPS.map((step, idx) => {
                const isActive = idx === currentIndex;
                const isDone = idx < currentIndex;
                return (
                  <button
                    key={step.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-label={`Step ${step.stepNumber}: ${step.title}`}
                    data-testid={`onboarding-step-dot-${step.stepNumber}`}
                    onClick={() => handleStepDotClick(idx)}
                    className={`h-1.5 rounded-full cursor-pointer transition-[transform,opacity] duration-200 ${
                      isActive
                        ? step.accent === 'ice'
                          ? 'w-5 bg-[#7dd3fc]'
                          : 'w-5 bg-[#10b981]'
                        : isDone
                        ? 'w-2 bg-[#10b981]/60'
                        : 'w-2 bg-white/15 hover:bg-white/30'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          <button
            type="button"
            data-testid="onboarding-skip-btn"
            onClick={handleSkipForNow}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-medium text-slate-400 hover:text-white hover:bg-white/[0.06] transition-opacity cursor-pointer whitespace-nowrap"
          >
            <span>Skip</span>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="py-3 space-y-2.5">
          <div className="flex items-start gap-2.5">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 border ${
                isIceAccent
                  ? 'bg-[#7dd3fc]/10 border-[#7dd3fc]/25'
                  : 'bg-[#10b981]/10 border-[#10b981]/25'
              }`}
            >
              {STEP_ICONS[currentStep.id]}
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-mono text-slate-400 leading-none">
                {currentStep.kicker}
              </div>
              <h2
                id="onboarding-tour-step-title"
                data-testid="onboarding-step-title"
                className="text-sm font-semibold text-white tracking-tight leading-snug mt-1"
              >
                {currentStep.title}
              </h2>
            </div>
          </div>

          <p
            data-testid="onboarding-step-description"
            className="text-[11.5px] text-slate-300 leading-relaxed"
          >
            {currentStep.description}
          </p>

          <ul className="rounded-xl bg-white/[0.025] border border-white/[0.07] px-3 py-2.5 space-y-1.5">
            {currentStep.highlights.map((item, i) => (
              <li
                key={i}
                className="flex items-start gap-2 text-[11px] leading-snug text-slate-200"
              >
                <span
                  aria-hidden="true"
                  className={`mt-1.5 w-1 h-1 rounded-full shrink-0 ${
                    isIceAccent ? 'bg-[#7dd3fc]' : 'bg-[#10b981]'
                  }`}
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          {/* Compact Contextual Jump Link */}
          <div className="flex flex-wrap items-center gap-3 pt-0.5">
            {currentStep.id === 'accounts_parity' && currentTab !== 'terminal' && (
              <button
                type="button"
                data-testid="onboarding-action-open-terminal"
                onClick={() => handleQuickNavigate('terminal')}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7dd3fc] hover:text-sky-200 transition-opacity cursor-pointer"
              >
                <span>Open Terminal</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            )}

            {currentStep.id === 'clock_timezone' && (
              <button
                type="button"
                data-testid="onboarding-action-open-timezone"
                onClick={() => handleQuickNavigate('dashboard', 'profile')}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#10b981] hover:text-emerald-300 transition-opacity cursor-pointer"
              >
                <span>Profile Timezone</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            )}

            {currentStep.id === 'payments_alerts' && onOpenDepositModal && (
              <button
                type="button"
                data-testid="onboarding-action-open-deposit"
                onClick={() => {
                  try {
                    soundEngine.playUiClick();
                  } catch {
                    // ignore
                  }
                  onOpenDepositModal();
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7dd3fc] hover:text-sky-200 transition-opacity cursor-pointer"
              >
                <span>Deposit Popup</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            )}

            {currentStep.id === 'rules_affiliate' && (
              <button
                type="button"
                data-testid="onboarding-action-open-affiliate"
                onClick={() => handleQuickNavigate('dashboard', 'affiliate')}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#10b981] hover:text-emerald-300 transition-opacity cursor-pointer"
              >
                <span>Affiliate Tiers</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* Footer: Don't show again + Back + Next/Done */}
        <div className="pt-2.5 border-t border-white/[0.08] flex items-center justify-between gap-2">
          <button
            type="button"
            data-testid="onboarding-dont-show-again-btn"
            disabled={isPersisting}
            onClick={() => void handlePersistDismiss()}
            className="text-[10.5px] font-medium text-slate-400 hover:text-white transition-opacity cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            Don&apos;t show again
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="onboarding-back-btn"
              disabled={isFirstStep}
              onClick={handleBack}
              className={`h-8 px-2.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 border transition-opacity whitespace-nowrap ${
                isFirstStep
                  ? 'border-white/[0.06] text-slate-600 cursor-not-allowed'
                  : 'border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.08] text-slate-200 cursor-pointer'
              }`}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>

            {isLastStep ? (
              <button
                type="button"
                data-testid="onboarding-finish-btn"
                disabled={isPersisting}
                onClick={() => void handlePersistDismiss()}
                className="h-8 px-3 rounded-lg bg-[#10b981] hover:bg-[#34d399] text-[#05120d] text-[11px] font-semibold inline-flex items-center gap-1 transition-opacity cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Done</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="onboarding-next-btn"
                onClick={handleNext}
                className={`h-8 px-3 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-opacity cursor-pointer whitespace-nowrap ${
                  isIceAccent
                    ? 'bg-[#7dd3fc] hover:bg-sky-200 text-[#051018]'
                    : 'bg-[#10b981] hover:bg-[#34d399] text-[#05120d]'
                }`}
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};
