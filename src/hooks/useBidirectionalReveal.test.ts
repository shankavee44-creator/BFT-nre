import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRevealState } from './useBidirectionalReveal';

test('evaluateRevealState reveals elements entering from bottom (scrolling down) and top (scrolling up)', () => {
  const vh = 900;

  // Below viewport -> hidden
  assert.equal(
    evaluateRevealState({ top: 1000, bottom: 1400, viewportHeight: vh, currentlyVisible: false }),
    false
  );

  // Scrolling down: top crosses into viewport
  assert.equal(
    evaluateRevealState({ top: 820, bottom: 1220, viewportHeight: vh, currentlyVisible: false }),
    true
  );

  // Tall element spanning entire viewport -> stays visible
  assert.equal(
    evaluateRevealState({ top: -150, bottom: 1050, viewportHeight: vh, currentlyVisible: false }),
    true
  );

  // Scrolled completely above viewport past buffer -> resets to false for replay
  assert.equal(
    evaluateRevealState({ top: -500, bottom: -60, viewportHeight: vh, currentlyVisible: true }),
    false
  );

  // Scrolling back up: bottom crosses back into viewport -> reveals again
  assert.equal(
    evaluateRevealState({ top: -350, bottom: 40, viewportHeight: vh, currentlyVisible: false }),
    true
  );
});

test('evaluateRevealState applies hysteresis inside exit buffer and respects prefersReducedMotion', () => {
  const vh = 900;

  // Just barely above viewport (inside 48px buffer) -> preserves visible state without flicker
  assert.equal(
    evaluateRevealState({
      top: -420,
      bottom: -20,
      height: 400,
      viewportHeight: vh,
      currentlyVisible: true,
      exitBufferPx: 48,
    }),
    true
  );

  // Beyond buffer -> resets
  assert.equal(
    evaluateRevealState({
      top: -460,
      bottom: -60,
      height: 400,
      viewportHeight: vh,
      currentlyVisible: true,
      exitBufferPx: 48,
    }),
    false
  );

  // prefersReducedMotion always stays visible
  assert.equal(
    evaluateRevealState({
      top: 1200,
      bottom: 1600,
      viewportHeight: vh,
      currentlyVisible: false,
      prefersReducedMotion: true,
    }),
    true
  );
});
