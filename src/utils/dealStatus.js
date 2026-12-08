// Deal statuses that mean "this booking is not happening" — declined before
// acceptance or cancelled after. Shared by every surface that hides dead
// deals (Bookings tabs, the calendar's gig markers).
export const OFF_STATUSES = ['DECLINED', 'CANCELLED'];
export const isOffDeal = (deal) => OFF_STATUSES.includes(deal?.status);
/** A deal booked for this artist, directly or through an agent. */
export const dealIsForArtist = (deal, artistId) => !!artistId && (deal?.artistId === artistId || deal?.bookedArtistId === artistId);

// Performance types as stored on the deal (English values, also read by the
// server and the emails) and their labels in the app language.
const PERFORMANCE_TYPE_KEYS = {
  'DJ Set': 'offer.perfDjSet',
  'Live Performance': 'offer.perfLive',
  B2B: 'offer.perfB2B',
  'Live Band': 'offer.perfLiveBand',
  Other: 'offer.perfOther',
};
export const PERFORMANCE_TYPES = Object.keys(PERFORMANCE_TYPE_KEYS);
/** A stored performance type in the app language; any other value as typed. */
export const performanceTypeLabel = (value, t) => (PERFORMANCE_TYPE_KEYS[value] ? t(PERFORMANCE_TYPE_KEYS[value]) : value);

/** Format a fee for display; null when missing/redacted so callers can omit it instead of crashing. */
export const formatFee = (fee) => {
  const n = Number(fee);
  if (fee == null || fee === '' || Number.isNaN(n)) return null;
  // Amounts are stored rounded to their currency, so a third decimal only ever is a dinar's fils.
  return Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 });
};
/** The profile only reaches this deal as the tagged event venue (a promoter's event held here). */
export const isConsentOnlyFor = (deal, profile) =>
  !!profile && deal.eventVenueId === profile.id
  && deal.initiator?.id !== profile.id && deal.venue?.id !== profile.id && deal.artist?.id !== profile.id;

// A booking status (the card label: CONTRACT SIGNED, DOCS SHARED… included) in the app language.
const STATUS_KEY = {
  PENDING: 'statusPending',
  NEGOTIATING: 'statusNegotiating',
  ACCEPTED: 'statusAccepted',
  'CONTRACT SIGNED': 'statusContractSigned',
  'DOCS SHARED': 'statusDocsShared',
  PAID: 'statusPaid',
  COMPLETED: 'statusCompleted',
  DECLINED: 'statusDeclined',
  CANCELLED: 'statusCancelled',
};

export const statusLabel = (status, t) => (STATUS_KEY[status] ? t(`bookings.${STATUS_KEY[status]}`) : status);
