import { RefObject, useEffect, useState } from 'react';

export interface EvaluateRevealParams {
  top: number;
  bottom: number;
  height?: number;
  viewportHeight: number;
  currentlyVisible: boolean;
  prefersReducedMotion?: boolean | null;
  exitBufferPx?: number;
}

/**
 * Pure bidirectional visibility state evaluator with hysteresis:
 * - Returns `true` immediately when any meaningful part of the element enters [0, viewportHeight]
 *   (whether scrolling down from above or scrolling up from below).
 * - Resets to `false` ONLY after the entire element clears `exitBufferPx` outside the viewport,
 *   allowing smooth replay on scroll-back in either direction without edge flicker.
 * - Never traps elements invisible when `prefersReducedMotion` is enabled or viewport height is invalid.
 */
export function evaluateRevealState({
  top,
  bottom,
  height,
  viewportHeight,
  currentlyVisible,
  prefersReducedMotion = false,
  exitBufferPx = 48,
}: EvaluateRevealParams): boolean {
  if (prefersReducedMotion) return true;
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return true;

  const measuredHeight = typeof height === 'number' ? height : Math.max(0, bottom - top);
  if (measuredHeight <= 0) {
    return currentlyVisible;
  }

  // Element intersects the active viewport window (from either scroll direction)
  const enterEdgePadding = Math.min(12, viewportHeight * 0.05);
  const isEnteringViewport =
    bottom > enterEdgePadding && top < viewportHeight - enterEdgePadding;

  if (isEnteringViewport) {
    return true;
  }

  // Element has exited well outside the viewport (above top or below bottom) -> reset for replay
  const isWellOutsideViewport =
    bottom <= -exitBufferPx || top >= viewportHeight + exitBufferPx;

  if (isWellOutsideViewport) {
    return false;
  }

  return currentlyVisible;
}

export interface UseBidirectionalRevealOptions {
  prefersReducedMotion?: boolean | null;
  exitBufferPx?: number;
}

/**
 * Reliable bidirectional scroll-reveal hook combining IntersectionObserver,
 * initial mount measurement, and rAF-throttled scroll/resize checks so elements
 * animate cleanly on both scroll-down and scroll-up and never remain stuck hidden.
 */
export function useBidirectionalReveal(
  targetRef: RefObject<Element | null>,
  options: UseBidirectionalRevealOptions = {}
): boolean {
  const { prefersReducedMotion = false, exitBufferPx = 48 } = options;
  const [isVisible, setIsVisible] = useState<boolean>(() => Boolean(prefersReducedMotion));

  useEffect(() => {
    if (prefersReducedMotion) {
      setIsVisible(true);
      return;
    }

    const el = targetRef.current;
    if (!el || typeof window === 'undefined') {
      setIsVisible(true);
      return;
    }

    let rafId: number | null = null;

    const evaluateNow = () => {
      const node = targetRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      const viewportHeight =
        window.innerHeight || document.documentElement?.clientHeight || 900;

      setIsVisible((prev) =>
        evaluateRevealState({
          top: rect.top,
          bottom: rect.bottom,
          height: rect.height,
          viewportHeight,
          currentlyVisible: prev,
          prefersReducedMotion,
          exitBufferPx,
        })
      );
    };

    const scheduleEvaluate = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        evaluateNow();
      });
    };

    // Immediate synchronous visibility check on mount so in-view elements never stall
    evaluateNow();

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        () => {
          evaluateNow();
        },
        {
          root: null,
          rootMargin: '0px',
          threshold: [0, 0.05, 0.15, 0.3],
        }
      );
      observer.observe(el);
    }

    window.addEventListener('scroll', scheduleEvaluate, { passive: true });
    window.addEventListener('resize', scheduleEvaluate, { passive: true });

    // Safety fallback tick after layout settles (fonts/images)
    const settleTimer = window.setTimeout(evaluateNow, 180);

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.clearTimeout(settleTimer);
      observer?.disconnect();
      window.removeEventListener('scroll', scheduleEvaluate);
      window.removeEventListener('resize', scheduleEvaluate);
    };
  }, [targetRef, prefersReducedMotion, exitBufferPx]);

  return prefersReducedMotion ? true : isVisible;
}
