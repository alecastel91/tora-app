import { GEAR_ITEMS } from './venueRooms';
import apiService from '../services/api';
import { ensureAiConsent } from './aiConsent';

/* Search by description (backend services/searchAsk): the pieces the phone
   Search screen and the desktop Search workspace share. A described search
   comes back as filters; the ones only it can set (near a city, venue
   capacity, venue equipment, who travels where) are the "extras" here. */

export const NO_EXTRAS = {
  near: null, // null or { city, country, zone, radiusKm }
  minCapacity: null, maxCapacity: null,
  gear: [], // [{ ids, brands }]: a venue needs something from each group
  travel: null, // null or { from, to } (YYYY-MM-DD): the place filters are then the destination
};

// A sentence, not a name: three words, or a CJK phrase (no spaces to count).
// Three capitalised words with nothing else ("The Black Madonna") stay a name.
export const isDescription = (q) => {
  const words = q.split(/\s+/).filter(Boolean);
  if (/[぀-ヿ㐀-鿿가-힯]{4,}/.test(q)) return true;
  if (words.length < 3) return false;
  return !(words.length === 3 && words.every((w) => /^\p{Lu}/u.test(w)));
};

/** The member's own date, YYYY-MM-DD ("next month" is theirs, not the server's). */
export const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Read a description into filters. The first one asks once before the words
 * go to Anthropic (utils/aiConsent); `onSend` runs once the member agreed,
 * just before the request. → the api's { filters, unmatched }, or null when
 * the member cancelled. Errors are the api's, thrown as they come.
 */
export async function askDescribed(text, { t, accountId, today = localToday(), onSend }) {
  if (!(await ensureAiConsent('search', t, accountId))) return null;
  onSend?.();
  return apiService.askSearch(text, today);
}

/** Same filters (and extras), whatever the object identity: a late answer is only for the filters it was asked from. */
export const sameFilters = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const brandName = (lower) => GEAR_ITEMS.find((i) => i.brand?.toLowerCase() === lower)?.brand
  || lower.replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase());
const TURNTABLE_ID = /^(technics-sl-|pioneer-plx-)/;
/** "Funktion-One", "Turntables", "CDJ-3000 / CDJ-3000X", or "DJM-A9 / DJM-V10 +2". */
const gearLabel = (g, t) => {
  if (g.brands?.length) return g.brands.map(brandName).join(' / ');
  if (g.ids.length > 1 && g.ids.every((id) => TURNTABLE_ID.test(id))) return t('search.gearTurntables');
  const names = g.ids.map((id) => GEAR_ITEMS.find((i) => i.id === id)).filter(Boolean).map((i) => i.model || i.brand);
  return names.length > 2 ? `${names.slice(0, 2).join(' / ')} +${names.length - 2}` : names.join(' / ');
};

/** The extras as /api/profiles/search params. */
export const extrasParams = (x) => ({
  ...(x.near && { nearCity: x.near.city, nearCountry: x.near.country, radiusKm: x.near.radiusKm }),
  ...(x.minCapacity && { minCapacity: x.minCapacity }),
  ...(x.maxCapacity && { maxCapacity: x.maxCapacity }),
  ...(x.gear.length && { gear: JSON.stringify(x.gear) }),
  ...(x.travel && { travelFrom: x.travel.from, ...(x.travel.to && { travelTo: x.travel.to }) }),
});

const dayLabel = (d, t) => new Date(`${d}T00:00:00`).toLocaleDateString(t('dateFormat.locale'), { day: 'numeric', month: 'short' });

/**
 * One chip per extra: { key, label, clear } where `clear` is the patch that
 * removes it. Dropping the travel dates also drops `placeKeys` (they named
 * the destination, and would otherwise turn into where people live).
 */
export const extraChips = (x, t, placeKeys = {}) => [
  x.near && { key: 'near', label: `${x.near.city} · ${x.near.radiusKm} km`, clear: { near: null } },
  (x.minCapacity || x.maxCapacity) && {
    key: 'capacity',
    label: x.minCapacity && x.maxCapacity
      ? t('search.askCapacityRange', { min: x.minCapacity, max: x.maxCapacity })
      : x.minCapacity ? t('search.askCapacityMin', { min: x.minCapacity }) : t('search.askCapacityMax', { max: x.maxCapacity }),
    clear: { minCapacity: null, maxCapacity: null },
  },
  ...x.gear.map((g, i) => ({ key: `gear${i}`, label: gearLabel(g, t), clear: { gear: x.gear.filter((_, j) => j !== i) } })),
  x.travel && {
    key: 'travel',
    label: x.travel.to
      ? t('search.askTravel', { from: dayLabel(x.travel.from, t), to: dayLabel(x.travel.to, t) })
      : t('search.askTravelFrom', { from: dayLabel(x.travel.from, t) }),
    clear: { travel: null, ...placeKeys },
  },
].filter(Boolean);

/** A "near a city" place outside the member's country (FREE search can't reach it). */
export const isNearElsewhere = (near, country) => !!near && near.country !== country;

/**
 * A described search's answer, made fit for this member: FREE members search
 * their own country (a place elsewhere is set aside, and the note says so),
 * and who travels where is premium. → { name, read, placeLocked, travelLocked }
 */
export function fitAnswer(got, { premium, country }) {
  const { search: name = '', ...read } = got;
  if (premium) return { name, read, placeLocked: false, travelLocked: false };
  const travelLocked = !!read.travel;
  const nearElsewhere = isNearElsewhere(read.near, country);
  const placeLocked = !!(read.zones?.length || read.countries?.length || read.cities?.length || nearElsewhere);
  return {
    name,
    read: { ...read, travel: null, ...(placeLocked && { zones: [], countries: [], cities: [], ...(nearElsewhere && { near: null }) }) },
    placeLocked,
    travelLocked,
  };
}

/** The note under the search bar: what a described search could not use. */
export const askNotes = (ask, t, place) => [
  ask?.busy && t('search.askBusy'),
  ask?.unmatched?.length > 0 && t('search.askUnmatched', { list: ask.unmatched.join(', ') }),
  ask?.placeLocked && t('search.askPlaceLocked', { country: place }),
  ask?.error,
].filter(Boolean);
