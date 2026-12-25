/**
 * Genres (copy of tora-application src/lib/genres.ts; tora-backend
 * src/utils/genres.js does the same on save: change all three). genresList is
 * the main list, shown as buttons. OTHER_GENRES are the ones members typed
 * under 'Other': never shown as buttons or filters, only suggested while
 * typing, so one genre is always written one way.
 */
import { genresList as GENRES } from '../data/profiles.js';

export const OTHER_GENRES = [
  'Acid', 'Acid House', 'Afro Disco', 'Afro Tech', 'Bachata', 'Baile Funk', 'Balearic', 'Bass House',
  'Bhangra', 'Big Beat', 'Bollywood', 'Bossa Nova', 'Breakbeat', 'Breaks', 'Chicago House', 'Cosmic Disco',
  'Coupé Décalé', 'Cumbia', 'Dangdut', 'Dark Wave', 'Deep Tech', 'Deep Techno', 'Detroit Techno', 'Disco House',
  'Dub', 'EDM', 'Electropunk', 'Eurodance', 'Footwork', 'Ghetto House', 'Ghettotech', 'Global Bass', 'Global Club',
  'Grime', 'Groove House', 'Hard House', 'Hard Techno', 'Hardgroove', 'Hip House', 'Hyperpop', 'Hypnotic Techno',
  'Indie', 'Indie Dance', "Jackin' House", 'Jersey Club', 'K-Pop', 'Kuduro', 'Kwaito', 'Latin House', 'Latin Tech',
  'Leftfield', 'Lo-Fi House', 'Melodic House', 'Miami Bass', 'Micro House', 'Micro Techno', 'Molam', 'Neo Soul',
  'Organic House', 'Post-Punk', 'Progressive Trance', 'Psychedelic', 'Raï', 'Rare Groove', 'Rave', 'Reggae',
  'Soca', 'Soft Rock', 'Soulful House', 'Synth-Pop', 'Trap', 'Trip Hop', 'UK Bass', 'World Music',
];

/** Case, accents, spaces and punctuation do not make a different genre. */
const genreKey = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, '');

// Other names for a genre above, by genreKey.
const ALIASES = {
  drumandbase: 'Drum & Bass', drumnbass: 'Drum & Bass', dnb: 'Drum & Bass', housemusic: 'House',
  brazilianfunk: 'Baile Funk', funkcarioca: 'Baile Funk', lowfihouse: 'Lo-Fi House',
  psychadelic: 'Psychedelic', raregrooves: 'Rare Groove', world: 'World Music',
  rnb: 'R&B', hiphopmusic: 'Hip Hop', funk: 'Funk/Soul', soul: 'Funk/Soul',
};

const ALL = [...GENRES, ...OTHER_GENRES];
const BY_KEY = new Map([...ALL.map((g) => [genreKey(g), g]), ...Object.entries(ALIASES)]);

/** The usual spelling of a typed genre; an unknown one stays as typed. */
export const canonicalGenre = (typed) => {
  const clean = typed.trim().replace(/\s+/g, ' ').slice(0, 40).trim();
  return BY_KEY.get(genreKey(clean)) ?? clean;
};

/** Genres from outside the main list only: the server refuses them on a profile. None at all is fine. */
export const onlyOtherGenres = (genres) => genres.length > 0 && !genres.some((g) => GENRES.includes(canonicalGenre(g)));

/** The same genres, whatever their order or spelling. */
export const sameGenres = (a, b) => {
  const keys = (list) => [...new Set(list.map(canonicalGenre))].sort().join();
  return keys(a) === keys(b);
};

export const sameGenre = (a, b) => a === b || (genreKey(a) !== '' && genreKey(a) === genreKey(b));

/** What was typed as separate genres: 'Rave, breakbeat' is two. */
export const typedGenres = (typed) => typed.split(/[,、，;]/).map(canonicalGenre).filter(Boolean);

/** Known genres for a half-typed one: those starting with it first, then those with a word starting with it. */
export function suggestGenres(typed, picked, max = 6) {
  const key = genreKey(typed);
  if (key.length < 2) return [];
  const starts = [];
  const inside = [];
  const exact = BY_KEY.get(key);
  for (const g of ALL) {
    if (g === exact) continue;
    if (genreKey(g).startsWith(key)) starts.push(g);
    else if (g.split(/[\s/&-]+/).some((word) => genreKey(word).startsWith(key))) inside.push(g);
  }
  return [...(exact ? [exact] : []), ...starts, ...inside].filter((g) => !picked.includes(g)).slice(0, max);
}
