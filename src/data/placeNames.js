// Place names in the app's language, for display only: profiles keep the
// English city/country they were picked with, and search matches every
// language on the server (tora-backend utils/placeSearch.js).
//
// cityNames.json: normalized English city → { ja, zh, ko, es, fr, it, pt },
// only where the name differs from English. Built from Wikidata labels for
// every city on the globe; mirrored in tora-backend src/data/cityNames.json.
// Countries come from the browser's own CLDR names (Intl.DisplayNames).
import CITY_NAMES from './cityNames.json';
import COUNTRY_ISO from './countryIso.json';
import { normalizeCity, ATLAS_COUNTRY_NAMES } from './cityCoords';

// The globe's atlas names ("Czechia", "Dem. Rep. Congo") back to the app's.
const FROM_ATLAS = Object.fromEntries(Object.entries(ATLAS_COUNTRY_NAMES).map(([app, atlas]) => [atlas, app]));
const COUNTRY_ALIASES = { 'United States of America': 'US', UAE: 'AE', Czechia: 'CZ' };

const regionNames = {};
const regionNamesFor = (lang) => {
  if (!(lang in regionNames)) {
    try { regionNames[lang] = new Intl.DisplayNames([lang], { type: 'region' }); } catch { regionNames[lang] = null; }
  }
  return regionNames[lang];
};

export const cityLabel = (city, lang) =>
  (lang && lang !== 'en' && CITY_NAMES[normalizeCity(city)]?.[lang]) || city;

export const countryLabel = (country, lang) => {
  if (!country || !lang || lang === 'en') return country;
  const appName = FROM_ATLAS[country] || country;
  const iso = COUNTRY_ISO[appName] || COUNTRY_ALIASES[appName];
  return (iso && regionNamesFor(lang)?.of(iso)) || country;
};

// Zone names in the other languages, as the server matches them (tora-backend utils/placeSearch ZONE_NAMES).
const ZONE_NAMES = ['南北アメリカ', 'アメリカ大陸', '美洲', '아메리카', 'America', 'Américas', 'Amériques', 'Americhe',
  'ヨーロッパ', '欧州', '欧洲', '歐洲', '유럽', 'Europa', '中東', '中东', '중동', 'Oriente Medio', 'Moyen-Orient', 'Medio Oriente', 'Oriente Médio',
  'アフリカ', '非洲', '아프리카', 'África', 'Afrique', 'アジア', '亚洲', '亞洲', '아시아', 'Asie', 'Ásia', 'オセアニア', '大洋洲', '오세아니아', 'Oceanía', 'Océanie'];
// The languages the city names come in (all but English): a new one is picked up from the data.
const PLACE_LANGS = [...new Set(Object.values(CITY_NAMES).flatMap((byLang) => Object.keys(byLang)))].filter((l) => l !== 'en');

// Every zone, city and country name in the app's languages, lower case, built
// on first use (utils/quickSearch: a role followed by a place stays a search).
let localPlaces = null;
export const isLocalPlaceName = (text) => {
  if (!localPlaces) {
    const names = [...ZONE_NAMES, ...Object.values(CITY_NAMES).flatMap((byLang) => Object.values(byLang))];
    for (const lang of PLACE_LANGS) {
      const dn = regionNamesFor(lang);
      if (dn) for (const iso of Object.values(COUNTRY_ISO)) { const n = dn.of(iso); if (n && n !== iso) names.push(n); }
    }
    localPlaces = new Set(names.map((n) => n.toLowerCase()));
  }
  return localPlaces.has(String(text || '').toLowerCase());
};
