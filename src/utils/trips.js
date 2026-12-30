// Trips are calendar days ('YYYY-MM-DD', at times with a time behind them),
// compared as text: a Date would move them a day back west of UTC.
export const tripDay = (value) => String(value || '').slice(0, 10);

/** Do two trips share a day? */
export const tripsOverlap = (a, b) => tripDay(a.startDate) <= tripDay(b.endDate) && tripDay(b.startDate) <= tripDay(a.endDate);

/** The trip covering `day`, with where in it the day falls; null when there is none. */
export function tripOnDay(trips, day) {
  const trip = (trips || []).find((s) => tripDay(s.startDate) <= day && day <= tripDay(s.endDate));
  return trip ? { trip, first: tripDay(trip.startDate) === day, last: tripDay(trip.endDate) === day } : null;
}

/**
 * The change to send for the trip form: a new trip, or an edit of `editing`.
 * An old trip saved without an id cannot be named: it is taken out as it is
 * and put back with the new fields.
 */
export function tripChange(form, editing, newId) {
  if (!editing) return { add: [{ id: newId, ...form }] };
  return editing.id ? { update: [{ id: editing.id, ...form }] } : { remove: [editing], add: [{ id: newId, ...form }] };
}

/** The same for a trip to delete. */
export const tripRemoval = (trip) => ({ remove: [trip.id || trip] });

/**
 * Would the form's days fall on another trip? The trip itself does not count
 * (`editing`, or the new one's id when its answer was lost), nor days it already
 * had: two trips already overlapping (one imported) can still be edited.
 */
export function tripClashes(form, trips, editing, newId) {
  if (editing?.id && tripDay(editing.startDate) === form.startDate && tripDay(editing.endDate) === form.endDate) return false;
  const id = editing ? editing.id : newId;
  const itself = (s) => (id ? s.id === id : !s.id && JSON.stringify(s) === JSON.stringify(editing));
  return (trips || []).some((s) => !itself(s) && tripsOverlap(form, s));
}
