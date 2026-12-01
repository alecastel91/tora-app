import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instagramUrl } from './urls.js';

test('an Instagram link is built from a handle, an @handle or a pasted profile URL', () => {
  assert.equal(instagramUrl('tora.hub'), 'https://instagram.com/tora.hub');
  assert.equal(instagramUrl(' @tora_hub '), 'https://instagram.com/tora_hub');
  assert.equal(instagramUrl('https://www.instagram.com/tora.hub/?hl=en'), 'https://instagram.com/tora.hub');
  assert.equal(instagramUrl('instagram.com/tora.hub'), 'https://instagram.com/tora.hub');
});

test('a value that is not a handle gives no link', () => {
  for (const v of ['', null, 'dj tora', 'https://example.com/tora']) assert.equal(instagramUrl(v), null, String(v));
});
