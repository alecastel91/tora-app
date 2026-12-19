import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuickSearch, mergeList } from './quickSearch.js';

// isDescription lives in describedSearch.js, which pulls in the api client;
// this copy of its rule only decides which test inputs reach the quick path.
const isDescription = (q) => {
  const words = q.split(/\s+/).filter(Boolean);
  if (/[぀-ヿ㐀-鿿가-힯]{4,}/.test(q)) return true;
  if (words.length < 3) return false;
  return !(words.length === 3 && words.every((w) => /^\p{Lu}/u.test(w)));
};

test('genre + role words become filters with nothing left to search', () => {
  assert.deepEqual(parseQuickSearch('techno dj'), { roles: ['ARTIST'], genres: ['Techno'], text: '' });
  assert.deepEqual(parseQuickSearch('Techno DJs'), { roles: ['ARTIST'], genres: ['Techno'], text: '' });
  assert.deepEqual(parseQuickSearch('house venues'), { roles: ['VENUE'], genres: ['House'], text: '' });
});

test('multi-word genres win over their parts', () => {
  assert.deepEqual(parseQuickSearch('deep house'), { roles: [], genres: ['Deep House'], text: '' });
  assert.deepEqual(parseQuickSearch('dub techno'), { roles: [], genres: ['Dub Techno'], text: '' });
  assert.deepEqual(parseQuickSearch('drum & bass'), { roles: [], genres: ['Drum & Bass'], text: '' });
});

test('common spellings map to the list genre', () => {
  for (const q of ['dnb', 'D&B', 'drum and bass']) {
    assert.deepEqual(parseQuickSearch(q)?.genres, ['Drum & Bass'], q);
  }
  assert.deepEqual(parseQuickSearch('hip-hop')?.genres, ['Hip Hop']);
  assert.deepEqual(parseQuickSearch('rnb')?.genres, ['R&B']);
});

test('role phrases and other languages', () => {
  assert.deepEqual(parseQuickSearch('booking agent')?.roles, ['AGENT']);
  assert.deepEqual(parseQuickSearch('live act')?.roles, ['ARTIST']);
  assert.deepEqual(parseQuickSearch('techno collective')?.roles, ['PROMOTER']);
  assert.deepEqual(parseQuickSearch('techno クラブ'), { roles: ['VENUE'], genres: ['Techno'], text: '' });
  assert.deepEqual(parseQuickSearch('salle techno')?.roles, ['VENUE']);
  assert.deepEqual(parseQuickSearch('techno 场地')?.roles, ['VENUE']);
  assert.deepEqual(parseQuickSearch('하우스 클럽')?.roles, ['VENUE']);
});

test('leftover words are searched as text', () => {
  assert.deepEqual(parseQuickSearch('techno tokyo'), { roles: [], genres: ['Techno'], text: 'tokyo' });
  assert.deepEqual(parseQuickSearch('clubs Berlin'), { roles: ['VENUE'], genres: [], text: 'Berlin' });
});

test('plain names stay name searches', () => {
  assert.equal(parseQuickSearch('Ben Klock'), null);
  assert.equal(parseQuickSearch('Housemeister'), null); // whole words only
  assert.equal(parseQuickSearch('Disco Lies'), null); // a capitalised name, no role word
  assert.equal(parseQuickSearch('Agent Orange'), null); // a capitalised name with a role word
  assert.equal(parseQuickSearch('Club Kid'), null);
  assert.equal(parseQuickSearch(''), null);
  // A single word equal to a genre reads as the genre.
  assert.deepEqual(parseQuickSearch('Techno'), { roles: [], genres: ['Techno'], text: '' });
});

test('3+ words are a description: the AI path, not this one', () => {
  assert.equal(isDescription('deep house clubs tokyo'), true);
  assert.equal(isDescription('techno dj'), false);
});

test('mergeList adds without repeating', () => {
  assert.deepEqual(mergeList(['ARTIST'], ['ARTIST', 'VENUE']), ['ARTIST', 'VENUE']);
});

test('radio words ask for radio stations; a capitalised name stays a name', () => {
  assert.deepEqual(parseQuickSearch('techno radio'), { roles: ['RADIO'], genres: ['Techno'], text: '' });
  assert.deepEqual(parseQuickSearch('ラジオ局'), { roles: ['RADIO'], genres: [], text: '' });
  assert.equal(parseQuickSearch('Radio Slave'), null);
});
