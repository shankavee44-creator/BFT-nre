import test from 'node:test';
import assert from 'node:assert/strict';
import { computeShowcaseScrollTransforms } from './useShowcaseScrollChoreography';

test('computeShowcaseScrollTransforms centers cleanly at mid-viewport with full opacity and scale 1', () => {
  const res = computeShowcaseScrollTransforms({
    top: 200,
    height: 500,
    viewportHeight: 900,
  });

  assert.equal(res.progress, 0.5);
  assert.equal(res.imageOpacity, 1);
  assert.equal(res.imageScale, 1);
  assert.equal(res.imageY, 0);
  assert.equal(res.headingOpacity, 1);
  assert.equal(res.headingY, 0);
  assert.equal(res.captionOpacity, 1);
  assert.equal(res.captionY, 0);
});

test('computeShowcaseScrollTransforms staggers heading and caption behind image on entry and reverses cleanly', () => {
  const vh = 900;
  const h = 500;
  // Entering from below: progress ≈ 0.14
  const entry = computeShowcaseScrollTransforms({
    top: vh - (vh + h) * 0.14,
    height: h,
    viewportHeight: vh,
  });

  assert.ok(entry.imageOpacity > entry.headingOpacity, 'image leads heading');
  assert.ok(entry.headingOpacity > entry.captionOpacity, 'heading leads caption');
  assert.ok(entry.imageY > 0, 'image drifts gently from below on entry');
  assert.ok(entry.headingY > 0, 'heading rises from below on entry');
  assert.ok(entry.imageScale >= 0.97 && entry.imageScale < 1, 'image scales softly between 0.97 and 1');

  // Exiting upward: progress ≈ 0.86 (symmetric mirror)
  const exit = computeShowcaseScrollTransforms({
    top: vh - (vh + h) * 0.86,
    height: h,
    viewportHeight: vh,
  });

  assert.ok(exit.imageY < 0, 'image continues upward parallax past center');
  assert.ok(exit.headingY < 0, 'heading drifts gently upward on exit');
  assert.ok(exit.imageOpacity < 1 && exit.imageOpacity > 0, 'image fades softly on exit');
});

test('computeShowcaseScrollTransforms pins crisp defaults when reducedMotion is enabled', () => {
  const res = computeShowcaseScrollTransforms({
    top: 1500,
    height: 500,
    viewportHeight: 900,
    reducedMotion: true,
  });

  assert.equal(res.imageOpacity, 1);
  assert.equal(res.imageScale, 1);
  assert.equal(res.imageY, 0);
  assert.equal(res.headingOpacity, 1);
  assert.equal(res.captionOpacity, 1);
});
