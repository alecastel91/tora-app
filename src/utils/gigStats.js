import { isPastDay, localIsoDay } from './dates.js';

const OPEN = ['PENDING', 'NEGOTIATING', 'ACCEPTED'];

/** Offers and bookings still ahead: a show counts as ahead all of its own day. */
export const upcomingDeals = (deals) => deals.filter((d) => OPEN.includes(d.status) && !isPastDay(d.date));

/** Shows played: marked as completed, or confirmed and over. */
export const playedDeals = (deals) => deals.filter((d) => d.status === 'COMPLETED' || (d.status === 'ACCEPTED' && isPastDay(d.date)));

/** The ones played so far in the viewer's own current year. */
export const playedThisYear = (deals) => {
  const today = localIsoDay();
  return playedDeals(deals).filter((d) => String(d.date).slice(0, 4) === today.slice(0, 4) && String(d.date).slice(0, 10) <= today);
};
