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

test('radio is a role word like the others, with the same name rule', () => {
  assert.deepEqual(parseQuickSearch('techno radio'), { roles: ['RADIO'], genres: ['Techno'], text: '' });
  assert.deepEqual(parseQuickSearch('radio'), { roles: ['RADIO'], genres: [], text: '' });
  assert.deepEqual(parseQuickSearch('online radio'), { roles: ['RADIO'], genres: [], text: '' });
  assert.deepEqual(parseQuickSearch('ラジオ局'), { roles: ['RADIO'], genres: [], text: '' });
  assert.equal(parseQuickSearch('ラジオヘッド'), null); // Radiohead, a name
  assert.equal(parseQuickSearch('クラブハウス'), null);
  assert.deepEqual(parseQuickSearch('テクノ クラブ')?.roles, ['VENUE']);
  assert.deepEqual(parseQuickSearch('nts radio'), { roles: ['RADIO'], genres: [], text: 'nts' });
  assert.equal(parseQuickSearch('Radio Slave'), null);
  assert.equal(parseQuickSearch('NTS Radio'), null);
});

test('who + where works the same for every role', () => {
  assert.deepEqual(parseQuickSearch('radio asia'), { roles: ['RADIO'], genres: [], text: 'asia' });
  assert.deepEqual(parseQuickSearch('Radio Asia'), { roles: ['RADIO'], genres: [], text: 'Asia' });
  assert.deepEqual(parseQuickSearch('Venues Asia'), { roles: ['VENUE'], genres: [], text: 'Asia' });
  assert.deepEqual(parseQuickSearch('Promoters Mexico'), { roles: ['PROMOTER'], genres: [], text: 'Mexico' });
  assert.deepEqual(parseQuickSearch('Japan radio'), { roles: ['RADIO'], genres: [], text: 'Japan' });
  assert.deepEqual(parseQuickSearch('Techno Japan'), { roles: [], genres: ['Techno'], text: 'Japan' });
  assert.deepEqual(parseQuickSearch('Clubs Mexico City'), { roles: ['VENUE'], genres: [], text: 'Mexico City' });
  // Three words or more are a sentence, read by the AI with the place as a filter.
  assert.equal(isDescription('techno radio europe'), true);
  assert.equal(isDescription('venues in asia'), true);
});

test('a role followed by a place in another language stays a search', () => {
  assert.deepEqual(parseQuickSearch('Venues Europa')?.roles, ['VENUE']); // zone names are built in
  // Cities and countries come from the screen's isPlace (data/placeNames isLocalPlaceName).
  const isPlace = (t) => ['méxico', 'tokio'].includes(t.toLowerCase());
  assert.deepEqual(parseQuickSearch('Clubs México', { isPlace })?.roles, ['VENUE']);
  assert.deepEqual(parseQuickSearch('Promoters Tokio', { isPlace })?.roles, ['PROMOTER']);
  assert.equal(parseQuickSearch('Promoters Tokio'), null); // without it, a capitalised name
});
