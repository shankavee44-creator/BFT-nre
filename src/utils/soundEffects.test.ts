import test from 'node:test';
import assert from 'node:assert/strict';
import { HAPTIC_PATTERNS, triggerHapticFeedback, soundEngine } from './soundEffects';

test('HAPTIC_PATTERNS exposes light hover and crisp selection micro-pulses', () => {
  assert.equal(HAPTIC_PATTERNS.cardHover, 8);
  assert.equal(HAPTIC_PATTERNS.cardSelect, 15);
});

test('triggerHapticFeedback invokes navigator.vibrate safely and handles missing/throwing APIs', () => {
  const recorded: Array<number | number[]> = [];
  const ok = triggerHapticFeedback(HAPTIC_PATTERNS.cardHover, {
    vibrate: (pattern) => {
      recorded.push(pattern);
      return true;
    },
  });
  assert.equal(ok, true);
  assert.deepEqual(recorded, [8]);

  assert.equal(triggerHapticFeedback(15, {}), false);
  assert.equal(
    triggerHapticFeedback(15, {
      vibrate: () => {
        throw new Error('blocked');
      },
    }),
    false
  );
});

test('soundEngine card hover & selection methods execute safely in non-browser environments and respect mute state', () => {
  const prevSound = soundEngine.isEnabled();
  const prevHaptics = soundEngine.isHapticsEnabled();

  try {
    soundEngine.setEnabled(false);
    soundEngine.setHapticsEnabled(false);
    assert.equal(soundEngine.isEnabled(), false);
    assert.equal(soundEngine.isHapticsEnabled(), false);
    assert.equal(soundEngine.vibrate(HAPTIC_PATTERNS.cardSelect), false);

    assert.doesNotThrow(() => {
      soundEngine.playCardHover(0, false);
      soundEngine.playCardHover(2, true);
      soundEngine.playCardSelect(3);
    });

    soundEngine.setEnabled(true);
    soundEngine.setHapticsEnabled(true);
    assert.equal(soundEngine.isEnabled(), true);
    assert.equal(soundEngine.isHapticsEnabled(), true);

    assert.doesNotThrow(() => {
      soundEngine.playCardHover(1, true);
      soundEngine.playCardSelect(4);
    });
  } finally {
    soundEngine.setEnabled(prevSound);
    soundEngine.setHapticsEnabled(prevHaptics);
  }
});
