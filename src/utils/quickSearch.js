import { genresList, zones, countriesByZone, citiesByCountry } from '../data/profiles.js';

/* Quick search words: "techno dj" read into the Search filters on the spot,
   with no AI call and no daily quota. Genre names (the app's own list) and
   role words become the roles/genres filters; whatever is left is searched
   as text, which the server matches against names and places (city,
   country, zone, in every language). Longer phrases are matched first ("deep house" before "house"). */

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
    'rádio', 'rádios', 'emisora', 'emisoras', 'emittente', 'radio en ligne',
    'ラジオ', 'ラジオ局', '电台', '電台', '라디오', '라디오 방송국'],
};

// Zones, countries and cities: a place typed after a role or genre ("Promoters
// Mexico", "Radio Asia") is still a search, not a capitalised name.
// Zone names in the other languages, as the server matches them (tora-backend utils/placeSearch ZONE_NAMES).
const ZONE_NAMES = ['南北アメリカ', 'アメリカ大陸', '美洲', '아메리카', 'America', 'Américas', 'Amériques', 'Americhe',
  'ヨーロッパ', '欧州', '欧洲', '歐洲', '유럽', 'Europa', '中東', '中东', '중동', 'Oriente Medio', 'Moyen-Orient', 'Medio Oriente', 'Oriente Médio',
  'アフリカ', '非洲', '아프리카', 'África', 'Afrique', 'アジア', '亚洲', '亞洲', '아시아', 'Asie', 'Ásia', 'オセアニア', '大洋洲', '오세아니아', 'Oceanía', 'Océanie'];
const PLACES = new Set([...zones, ...ZONE_NAMES, ...Object.values(countriesByZone).flat(), ...Object.values(citiesByCountry).flat()]
  .map((p) => p.toLowerCase()));

const CJK = /[぀-ヿ㐀-鿿가-힯]/;
const KATAKANA_END = /[ァ-ヿ]$/;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// [{ phrase, kind, value }], longest phrase first.
const ENTRIES = [
  ...genresList.flatMap((g) => [g, ...(GENRE_ALIASES[g] || [])].map((phrase) => ({ phrase, kind: 'genres', value: g }))),
  ...Object.entries(ROLE_WORDS).flatMap(([role, words]) => words.map((phrase) => ({ phrase, kind: 'roles', value: role }))),
].sort((a, b) => b.phrase.length - a.phrase.length)
  .map((e) => ({
    ...e,
    // CJK has no spaces between words: a plain substring, except that a katakana
    // word must not run on into more katakana (ラジオヘッド is Radiohead).
    // Anything else is a whole word.
    re: CJK.test(e.phrase)
      ? new RegExp(`()${escape(e.phrase)}${KATAKANA_END.test(e.phrase) ? '(?![ァ-ヿ])' : ''}`, 'g')
      // The leading boundary is captured, not a lookbehind (Safari before 16.4 throws on one at load).
      : new RegExp(`(^|[^\\p{L}\\p{N}])${escape(e.phrase)}(?![\\p{L}\\p{N}])`, 'giu'),
  }));

/**
 * Read genre and role words out of a short search. → { roles, genres, text }
 * (text = the leftover words), or null when nothing matched — then the
 * search stays a plain name search. Only for text that is not a description
 * (utils/describedSearch#isDescription), which the AI reads instead.
 *
 * A name written capitalised ("Disco Lies", "Agent Orange", "Radio Slave")
 * stays a name: only a single word equal to a genre or role ("Techno"), or
 * one followed by a place ("Venues Asia"), reads as one. `isPlace`: the
 * screens pass data/placeNames isLocalPlaceName, so a city or country in any
 * app language counts too ("Clubs México", "Promoters Tokio"); kept out of
 * this file, which the phone app shares, so it imports no JSON.
 */
export function parseQuickSearch(q, { isPlace } = {}) {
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
  const text = rest.replace(/\s+/g, ' ').trim();
  if (!roles.length && !genres.length) return null;
  const words = original.split(/\s+/);
  const known = PLACES.has(text.toLowerCase()) || !!isPlace?.(text);
  if (text && !known && words.length > 1 && words.every((w) => /^\p{Lu}/u.test(w))) return null;
  return { roles, genres, text };
}

/** Add what was read to a list filter without repeating what is already on. */
export const mergeList = (current, add) => [...current, ...add.filter((v) => !current.includes(v))];
