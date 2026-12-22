import { RefObject, useEffect } from 'react';

export interface ShowcaseLayerTransforms {
  progress: number;
  imageOpacity: number;
  imageScale: number;
  imageY: number;
  glowOpacity: number;
  glowY: number;
  glowScale: number;
  headingOpacity: number;
  headingY: number;
  captionOpacity: number;
  captionY: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Pure bidirectional scroll-linked transform calculator for showcase sections.
 * `progress` = 0 when section top touches viewport bottom, 0.5 when centered,
 * 1 when section bottom touches viewport top.
 * Every curve is symmetric and smoothly reversible when scrolling down or up.
 */
export function computeShowcaseScrollTransforms(params: {
  top: number;
  height: number;
  viewportHeight: number;
  reducedMotion?: boolean | null;
}): ShowcaseLayerTransforms {
  if (
    params.reducedMotion ||
    !Number.isFinite(params.viewportHeight) ||
    params.viewportHeight <= 0 ||
    !Number.isFinite(params.height) ||
    params.height <= 0
  ) {
    return {
      progress: 0.5,
      imageOpacity: 1,
      imageScale: 1,
      imageY: 0,
      glowOpacity: 0.9,
      glowY: 0,
      glowScale: 1,
      headingOpacity: 1,
      headingY: 0,
      captionOpacity: 1,
      captionY: 0,
    };
  }

  const totalTravel = params.viewportHeight + params.height;
  const progress = clamp01((params.viewportHeight - params.top) / totalTravel);

  // Direction-aware smooth fade-in/out window (reversible both scrolling down & up)
  const imageEnter = smoothstep(0.0, 0.27, progress);
  const imageExit = 1 - smoothstep(0.75, 1.0, progress);
  const imageVis = imageEnter * imageExit;

  // Staggered headline (~70ms visual lead behind image)
  const headEnter = smoothstep(0.055, 0.33, progress);
  const headExit = 1 - smoothstep(0.71, 0.97, progress);
  const headVis = headEnter * headExit;

  // Staggered sub-caption (~70ms visual lead behind headline)
  const capEnter = smoothstep(0.11, 0.39, progress);
  const capExit = 1 - smoothstep(0.67, 0.94, progress);
  const capVis = capEnter * capExit;

  // Subtle opposing direction float when approaching from bottom (+y) vs leaving top (-y)
  const centerOffset = 0.5 - progress; // +0.5 at bottom entry, 0 at center, -0.5 at top exit
  const verticalDir = progress < 0.5 ? 1 : -1;

  return {
    progress,
    imageOpacity: imageVis,
    imageScale: 0.97 + 0.03 * imageVis,
    imageY: centerOffset * 40, // +20px -> 0px -> -20px parallax
    glowOpacity: 0.85 * imageVis,
    glowY: centerOffset * 26, // softer counter-depth
    glowScale: 0.92 + 0.08 * imageVis,
    headingOpacity: headVis,
    headingY: verticalDir * (1 - headVis) * 14 || 0,
    captionOpacity: capVis,
    captionY: verticalDir * (1 - capVis) * 14 || 0,
  };
}

export interface ShowcaseChoreographyRefs {
  sectionRef: RefObject<HTMLElement | null>;
  imageRef: RefObject<HTMLDivElement | null>;
  glowRef: RefObject<HTMLDivElement | null>;
  headingRef: RefObject<HTMLHeadingElement | null>;
  captionRef: RefObject<HTMLParagraphElement | null>;
}

/**
 * Attaches a GPU-only, rAF-damped bidirectional scroll choreography loop directly
 * to DOM refs so scrolling up and down never triggers React re-renders or layout thrash.
 */
export function useShowcaseScrollChoreography(
  refs: ShowcaseChoreographyRefs,
  reducedMotion: boolean | null | undefined
): void {
  const { sectionRef, imageRef, glowRef, headingRef, captionRef } = refs;

  useEffect(() => {
    const apply = (t: ShowcaseLayerTransforms) => {
      if (imageRef.current) {
        imageRef.current.style.opacity = t.imageOpacity.toFixed(4);
        imageRef.current.style.transform = `translate3d(0, ${t.imageY.toFixed(2)}px, 0) scale(${t.imageScale.toFixed(4)})`;
      }
      if (glowRef.current) {
        glowRef.current.style.opacity = t.glowOpacity.toFixed(4);
        glowRef.current.style.transform = `translate3d(0, ${t.glowY.toFixed(2)}px, 0) scale(${t.glowScale.toFixed(4)})`;
      }
      if (headingRef.current) {
        headingRef.current.style.opacity = t.headingOpacity.toFixed(4);
        headingRef.current.style.transform = `translate3d(0, ${t.headingY.toFixed(2)}px, 0)`;
      }
      if (captionRef.current) {
        captionRef.current.style.opacity = t.captionOpacity.toFixed(4);
        captionRef.current.style.transform = `translate3d(0, ${t.captionY.toFixed(2)}px, 0)`;
      }
    };

    if (reducedMotion || typeof window === 'undefined') {
      apply(
        computeShowcaseScrollTransforms({
          top: 0,
          height: 500,
          viewportHeight: 900,
          reducedMotion: true,
        })
      );
      return;
    }

    const measureTarget = (): ShowcaseLayerTransforms => {
      const node = sectionRef.current;
      if (!node) {
        return computeShowcaseScrollTransforms({
          top: 0,
          height: 500,
          viewportHeight: 900,
          reducedMotion: true,
        });
      }
      const rect = node.getBoundingClientRect();
      const vh = window.innerHeight || document.documentElement?.clientHeight || 900;
      return computeShowcaseScrollTransforms({
        top: rect.top,
        height: rect.height,
        viewportHeight: vh,
        reducedMotion: false,
      });
    };

    let current = measureTarget();
    let target = current;
    let rafId: number | null = null;
    apply(current);

    const lerp = (a: number, b: number, factor: number) => a + (b - a) * factor;
    const isSettled = (a: ShowcaseLayerTransforms, b: ShowcaseLayerTransforms) =>
      Math.abs(a.progress - b.progress) < 0.001 &&
      Math.abs(a.imageY - b.imageY) < 0.08 &&
      Math.abs(a.headingY - b.headingY) < 0.08 &&
      Math.abs(a.captionY - b.captionY) < 0.08 &&
      Math.abs(a.imageOpacity - b.imageOpacity) < 0.004 &&
      Math.abs(a.captionOpacity - b.captionOpacity) < 0.004;

    const tick = () => {
      // Smooth exponential damping for silky up/down reversals without snaps
      const factor = 0.16;
      current = {
        progress: lerp(current.progress, target.progress, factor),
        imageOpacity: lerp(current.imageOpacity, target.imageOpacity, factor),
        imageScale: lerp(current.imageScale, target.imageScale, factor),
        imageY: lerp(current.imageY, target.imageY, factor),
        glowOpacity: lerp(current.glowOpacity, target.glowOpacity, factor),
        glowY: lerp(current.glowY, target.glowY, factor),
        glowScale: lerp(current.glowScale, target.glowScale, factor),
        headingOpacity: lerp(current.headingOpacity, target.headingOpacity, factor),
        headingY: lerp(current.headingY, target.headingY, factor),
        captionOpacity: lerp(current.captionOpacity, target.captionOpacity, factor),
        captionY: lerp(current.captionY, target.captionY, factor),
      };

      if (isSettled(current, target)) {
        current = target;
        apply(current);
        rafId = null;
        return;
      }

      apply(current);
      rafId = window.requestAnimationFrame(tick);
    };

    const scheduleUpdate = () => {
      target = measureTarget();
      if (rafId === null) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    // Capture-phase listener catches scrolling on window, body, or #root reliably
    document.addEventListener('scroll', scheduleUpdate, { passive: true, capture: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });
    const settleTimer = window.setTimeout(scheduleUpdate, 180);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      document.removeEventListener('scroll', scheduleUpdate, { capture: true });
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, [sectionRef, imageRef, glowRef, headingRef, captionRef, reducedMotion]);
}
