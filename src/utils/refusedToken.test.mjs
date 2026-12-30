import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRefusedToken } from './refusedToken.js';
import { profilesToZone } from './profileZones.js';

test('a refused token never takes a newer session away', () => {
  assert.equal(onRefusedToken({ sent: 'a', held: 'a', stored: 'a' }), 'signOut');
  assert.equal(onRefusedToken({ sent: 'a', held: 'a', stored: null }), 'signOut');
  // The password was changed in another tab.
  assert.equal(onRefusedToken({ sent: 'a', held: 'a', stored: 'b' }), 'reload');
  // It was changed in this one, while an older call was still out.
  assert.equal(onRefusedToken({ sent: 'a', held: 'b', stored: 'b' }), 'ignore');
});

test('only profiles without a zone of their own take the browser\'s', () => {
  const profiles = [{ id: 1, timezone: 'UTC' }, { id: 2, timezone: 'Asia/Tokyo' }, { id: 3 }];
  assert.deepEqual(profilesToZone(profiles, 'Europe/Rome').map((p) => p.id), [1, 3]);
  assert.deepEqual(profilesToZone({ id: 4 }, 'Europe/Rome').map((p) => p.id), [4]);
  assert.deepEqual(profilesToZone(profiles, 'UTC'), []);
  assert.deepEqual(profilesToZone(undefined, 'Europe/Rome'), []);
});
