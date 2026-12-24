// The extras on an offer (travel, hotel, meals…). The first offer keeps them
// in `extras`; a counter writes its whole set as JSON in `additionalTerms`,
// where '{}' means "no extras" and null means "nothing said about them".

/** A set of extras as an object, or null for free text and nothing at all. */
export function parseExtras(raw) {
  if (!raw) return null;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.fromEntries(Object.entries(parsed).filter(([, v]) => v));
    }
  } catch { /* free-text terms */ }
  return null;
}

/** The extras on the table now: the newest counter that named them, else the first offer's. */
export function dealExtras(deal) {
  const history = Array.isArray(deal?.offerHistory) ? deal.offerHistory : [];
  const said = history.findLast((e) => e?.additionalTerms != null);
  return parseExtras(said?.additionalTerms ?? deal?.additionalTerms) || parseExtras(deal?.extras) || {};
}

/** What a counter sends: its extras, '{}' when it takes the current ones away, null when there never were any. */
export function counterExtras(chosen, current) {
  const extras = parseExtras(chosen) || {};
  return Object.keys(extras).length > 0 || Object.keys(current || {}).length > 0 ? JSON.stringify(extras) : null;
}

const EXTRA_KEYS = {
  travelIn: 'chat.travelIn',
  travelOut: 'chat.travelOut',
  transportation: 'chat.transportation',
  accommodation: 'chat.accommodation',
  meals: 'chat.meals',
};
/** An extra's name in the app language. */
export const extraLabel = (key, t) => (EXTRA_KEYS[key] ? t(EXTRA_KEYS[key]) : key.replace(/([A-Z])/g, ' $1').trim());
