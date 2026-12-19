import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveCustomAvatarUrl,
  getCustomAvatarStorageKey,
  resolveInitialProfileKycStep,
} from './profileAvatar';

test('resolveCustomAvatarUrl treats empty, sentinel, and index-0 default placeholder as unset', () => {
  const defaults = ['data:image/svg+xml;utf8,default0', 'data:image/svg+xml;utf8,alt1'];
  assert.equal(resolveCustomAvatarUrl(undefined, defaults), null);
  assert.equal(resolveCustomAvatarUrl('', defaults), null);
  assert.equal(resolveCustomAvatarUrl('[SAVED_DOC_TOO_LARGE]', defaults), null);
  assert.equal(resolveCustomAvatarUrl(defaults[0], defaults), null);
  assert.equal(resolveCustomAvatarUrl(defaults[1], defaults), defaults[1]);
  assert.equal(resolveCustomAvatarUrl('data:image/jpeg;base64,/9j/4AAQ', defaults), 'data:image/jpeg;base64,/9j/4AAQ');
});

test('getCustomAvatarStorageKey prioritizes normalized email then id', () => {
  assert.equal(
    getCustomAvatarStorageKey({ id: 'U-1', email: ' Trader@Example.COM ' }),
    'bft_custom_avatar_v1_trader@example.com'
  );
  assert.equal(
    getCustomAvatarStorageKey({ id: 'U-99', email: '' }),
    'bft_custom_avatar_v1_u-99'
  );
  assert.equal(getCustomAvatarStorageKey(null), 'bft_custom_avatar_v1_guest');
});

test('resolveInitialProfileKycStep locks Step 2 until Step 1 Personal Details are confirmed', () => {
  assert.equal(resolveInitialProfileKycStep(false), 1);
  assert.equal(resolveInitialProfileKycStep(false, 2), 1);
  assert.equal(resolveInitialProfileKycStep(true), 2);
  assert.equal(resolveInitialProfileKycStep(true, 1), 1);
  assert.equal(resolveInitialProfileKycStep(true, 2), 2);
});
