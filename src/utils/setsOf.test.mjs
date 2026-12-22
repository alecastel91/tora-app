import test from 'node:test';
import assert from 'node:assert/strict';
import { setsOf } from './mediaLinks.js';

const urls = (p) => setsOf(p).map((s) => [s.provider, s.url]);

test('the old single mix shows as the first set only while the list is empty', () => {
  const mixtape = 'https://soundcloud.com/club/podcast-01';
  assert.deepEqual(urls({ mixtape, sets: [] }), [['soundcloud', mixtape]]);
  assert.deepEqual(urls({ mixtape: 'https://www.mixcloud.com/club/1/' }), [['mixcloud', 'https://www.mixcloud.com/club/1/']]);
  const sets = [{ url: 'https://youtu.be/abc', provider: 'youtube' }];
  assert.equal(setsOf({ mixtape, sets }), sets);
});

test('a link no player opens is not a set', () => {
  for (const mixtape of ['https://evil-soundcloud.com/x', 'http://soundcloud.com/x', 'soundcloud', '', null]) assert.deepEqual(setsOf({ mixtape }), []);
  assert.deepEqual(setsOf(null), []);
});
