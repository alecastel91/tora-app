import test from 'node:test';
import assert from 'node:assert/strict';
import { genresList } from '../data/profiles.js';
import { OTHER_GENRES, canonicalGenre, onlyOtherGenres, sameGenre, sameGenres, suggestGenres, typedGenres } from './genres.js';

test('a known genre takes its usual spelling, an unknown one stays as typed', () => {
  assert.equal(canonicalGenre(' ACID  house '), 'Acid House');
  assert.equal(canonicalGenre('drum n bass'), 'Drum & Bass');
  assert.equal(canonicalGenre('Brazilian Funk'), 'Baile Funk');
  assert.equal(canonicalGenre('Rai'), 'Raï');
  assert.equal(canonicalGenre('Gqom'), 'Gqom');
  assert.deepEqual(typedGenres('Rave, breakbeat、 ,DNB'), ['Rave', 'Breakbeat', 'Drum & Bass']);
});

test('genres the founder keeps apart stay apart', () => {
  for (const [a, b] of [['Acid', 'Acid House'], ['Breaks', 'Breakbeat'], ['Micro House', 'Minimal']]) {
    assert.equal(canonicalGenre(a), a); assert.equal(canonicalGenre(b), b); assert.ok(!sameGenre(a, b));
  }
});

test('suggestions: from two letters, six at most, picked ones left out, none in the main list twice', () => {
  assert.deepEqual(suggestGenres('a', []), []);
  assert.deepEqual(suggestGenres('acid', []), ['Acid', 'Acid House']);
  assert.deepEqual(suggestGenres('acid', ['Acid']), ['Acid House']);
  assert.equal(suggestGenres('ho', []).length, 6);
  assert.deepEqual(OTHER_GENRES.filter((g) => genresList.includes(g)), []);
  assert.ok(!sameGenre('テクノ', 'ハウス'));
});

test('at least one genre of the main list, whatever its spelling; none at all is fine', () => {
  assert.ok(onlyOtherGenres(['Gqom', 'Acid House']));
  assert.ok(!onlyOtherGenres(['Gqom', 'TECHNO']));
  assert.ok(!onlyOtherGenres([]));
  assert.ok(sameGenres(['RAVE', 'Gqom'], ['Gqom', 'Rave']) && !sameGenres(['Rave'], ['Gqom', 'Rave']));
});
