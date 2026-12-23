import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instagramUrl, raProfileUrl } from './urls.js';

test('an Instagram link is built from a handle, an @handle or a pasted profile URL', () => {
  assert.equal(instagramUrl('tora.hub'), 'https://instagram.com/tora.hub');
  assert.equal(instagramUrl(' @tora_hub '), 'https://instagram.com/tora_hub');
  assert.equal(instagramUrl('https://www.instagram.com/tora.hub/?hl=en'), 'https://instagram.com/tora.hub');
  assert.equal(instagramUrl('instagram.com/tora.hub'), 'https://instagram.com/tora.hub');
});

test('a value that is not a handle gives no link', () => {
  for (const v of ['', null, 'dj tora', 'https://example.com/tora']) assert.equal(instagramUrl(v), null, String(v));
});

test('a Resident Advisor link: the stored link, or an artist by name', () => {
  const ra = (residentAdvisor, role = 'ARTIST') => raProfileUrl({ role, residentAdvisor });
  assert.equal(ra('https://ra.co/dj/dng-1'), 'https://ra.co/dj/dng-1');
  for (const role of ['ARTIST', 'VENUE']) {
    assert.equal(ra('ra.co/clubs/123', role), 'https://ra.co/clubs/123');
    assert.equal(ra('www.residentadvisor.net/dj/x', role), 'https://www.residentadvisor.net/dj/x');
  }
  assert.equal(ra('DNG (1)'), 'https://ra.co/dj/dng-1');
  assert.equal(ra('Womb', 'VENUE'), null); // /dj/womb is somebody else
  for (const v of ['', '  ', null, 'https://']) assert.equal(ra(v), null, String(v));
  assert.equal(raProfileUrl(null), null);
});
