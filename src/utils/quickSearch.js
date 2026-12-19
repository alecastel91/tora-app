import { genresList } from '../data/profiles.js';

/* Quick search words: "techno dj" read into the Search filters on the spot,
   with no AI call and no daily quota. Genre names (the app's own list) and
   role words become the roles/genres filters; whatever is left is searched
   as text. Longer phrases are matched first ("deep house" before "house"). */

// Other spellings of a genre in the list.
const GENRE_ALIASES = {
  'Drum & Bass': ['drum and bass', 'drum n bass', "drum 'n' bass", 'dnb', 'd&b', "d'n'b"],
  'Hip Hop': ['hip-hop', 'hiphop'],
  'R&B': ['rnb', "r'n'b"],
  'Afro House': ['afrohouse', 'afro-house'],
  'Tech House': ['techhouse', 'tech-house'],
  'Funk/Soul': ['funk', 'soul'],
  'Psytrance': ['psy trance', 'psy-trance'],
};

// Role words, in the app's 8 languages where obvious.
export const ROLE_WORDS = {
  ARTIST: ['dj', 'djs', 'artist', 'artists', 'producer', 'producers', 'live act', 'live acts',
    'artista', 'artistas', 'artisti', 'artiste', 'artistes',
    'アーティスト', 'ディージェー', '艺人', '아티스트', '디제이'],
  AGENT: ['booking agent', 'booking agents', 'booking agency', 'agent', 'agents', 'agency', 'agencies',
    'agente', 'agentes', 'agenti', 'agencia', 'agenzia', 'agence',
    'エージェント', 'エージェンシー', '经纪人', '经纪公司', '에이전트', '에이전시'],
  PROMOTER: ['promoter', 'promoters', 'collective', 'collectives',
    'promotor', 'promotores', 'promoteur', 'promoteurs', 'colectivo', 'collettivo', 'collectif', 'coletivo',
    'プロモーター', '主办方', '프로모터'],
  VENUE: ['venue', 'venues', 'club', 'clubs', 'nightclub', 'nightclubs',
    'sala', 'salas', 'salle', 'salles', 'locale', 'locali', 'clube', 'clubes', 'casa noturna', 'discoteca',
    'ヴェニュー', 'ベニュー', 'クラブ', '场地', '俱乐部', '베뉴', '클럽'],
  // Not a role: a promoter of kind RADIO (utils/roles ROLE_LABEL_KEYS).
  RADIO: ['radio', 'radios', 'radio station', 'radio stations', 'online radio', 'web radio',
    'emisora', 'emisoras', 'emittente', 'radio en ligne', 'rádio', 'rádios',
    'ラジオ', 'ラジオ局', '电台', '電台', '라디오', '라디오 방송국'],
};

const CJK = /[぀-ヿ㐀-鿿가-힯]/;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// [{ phrase, kind, value }], longest phrase first.
const ENTRIES = [
  ...genresList.flatMap((g) => [g, ...(GENRE_ALIASES[g] || [])].map((phrase) => ({ phrase, kind: 'genres', value: g }))),
  ...Object.entries(ROLE_WORDS).flatMap(([role, words]) => words.map((phrase) => ({ phrase, kind: 'roles', value: role }))),
].sort((a, b) => b.phrase.length - a.phrase.length)
  .map((e) => ({
    ...e,
    // CJK has no spaces between words: a plain substring. Anything else is a whole word.
    re: CJK.test(e.phrase)
      ? new RegExp(`()${escape(e.phrase)}`, 'g')
      // The leading boundary is captured, not a lookbehind (Safari before 16.4 throws on one at load).
      : new RegExp(`(^|[^\\p{L}\\p{N}])${escape(e.phrase)}(?![\\p{L}\\p{N}])`, 'giu'),
  }));

/**
 * Read genre and role words out of a short search. → { roles, genres, text }
 * (text = the leftover words), or null when nothing matched — then the
 * search stays a plain name search. Only for text that is not a description
 * (utils/describedSearch#isDescription), which the AI reads instead.
 *
 * A name written capitalised ("Disco Lies", "Agent Orange", "Club Kid") stays
 * a name: only a single word equal to a genre or role ("Techno") reads as one.
 */
export function parseQuickSearch(q) {
  const original = (q || '').trim();
  if (!original) return null;
  let rest = original;
  const roles = [];
  const genres = [];
  for (const { re, kind, value } of ENTRIES) {
    const next = rest.replace(re, '$1 ');
    if (next === rest) continue;
    rest = next;
    const list = kind === 'roles' ? roles : genres;
    if (!list.includes(value)) list.push(value);
  }
  if (!roles.length && !genres.length) return null;
  const text = rest.replace(/\s+/g, ' ').trim();
  const words = original.split(/\s+/);
  if (text && words.length > 1 && words.every((w) => /^\p{Lu}/u.test(w))) return null;
  return { roles, genres, text };
}

/** Add what was read to a list filter without repeating what is already on. */
export const mergeList = (current, add) => [...current, ...add.filter((v) => !current.includes(v))];
