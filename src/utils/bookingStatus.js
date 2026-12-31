import { isArtistSideForDeal } from './contractSigner.js';
import { summarizeDealPayment } from './paymentSummary.js';
import { OFF_STATUSES, formatFee } from './dealStatus.js';
import { DOC_CATEGORY_KEYS, categoryStatus } from './documentCategories.js';

/**
 * Which booking steps are done. One rule for the timeline and the next-show
 * card: documents count when every category is shared or skipped, payment
 * when the artist side has confirmed the full fee.
 */
export function bookingStepsDone(deal, summary = summarizeDealPayment(deal)) {
  return {
    offerAccepted: deal.status === 'ACCEPTED' || deal.status === 'COMPLETED',
    contractSigned: deal.contract?.status === 'FULLY_SIGNED',
    documentsShared: DOC_CATEGORY_KEYS.every((k) => categoryStatus(deal.sharedDocuments, k) !== 'pending'),
    paymentReceived: summary.isFullyConfirmed,
  };
}

/** The artist side stands behind the contract: signed by one of the two at least, or skipped. */
export const contractCommitted = (deal) => !!deal.contract?.skipped
  || ['ARTIST_SIGNED', 'VENUE_SIGNED', 'FULLY_SIGNED'].includes(deal.contract?.status);

/**
 * May the booker mark a payment now? Once the contract is committed, so nobody
 * pays into a booking no one has signed; a show already played is owed anyway.
 */
export const canMarkPayment = (deal) => contractCommitted(deal)
  || (deal.status === 'COMPLETED' && summarizeDealPayment(deal).totalFee > 0);

/**
 * Was the booking ever agreed? An offer its tagged venue turned down ends up
 * CANCELLED too, with nothing to pay or settle (server: utils/dealParticipants).
 */
export const wasAgreed = (deal) => ['ACCEPTED', 'COMPLETED'].includes(deal.status)
  || (deal.status === 'CANCELLED' && !(deal.eventVenueStatus === 'DECLINED' && !deal.acceptedAt && !deal.cancelledById));

/** An artist on an agent-led deal: their agent holds the buttons. */
export function isArtistViaAgent(deal, viewer) {
  return !!deal.bookedArtistId && viewer.role === 'ARTIST';
}

/**
 * Did the offer on the table come from the viewer's side? Then the other side
 * answers it. Agents offer on the artist's behalf, also one who has since left:
 * anyone who is not the booker is artist side.
 */
export function lastOfferIsOurs(deal, viewer) {
  const last = Array.isArray(deal.offerHistory) ? deal.offerHistory[deal.offerHistory.length - 1] : null;
  const fromBooker = (last ? last.offeredBy : deal.initiatorId || deal.initiator?.id) === deal.venueId;
  return fromBooker !== isArtistSideForDeal(deal, viewer);
}

/**
 * Which offer the member is looking at, sent with their answer: the server
 * refuses it when another one took its place (OFFER_CHANGED). Undefined, so not
 * checked, when the screen does not have the history.
 */
export function offerSeen(deal) {
  if (!deal?.id || !Array.isArray(deal.offerHistory)) return undefined;
  return deal.offerHistory[deal.offerHistory.length - 1]?.createdAt || 'first';
}

/**
 * One sentence per booking card, written from the viewer's side: what is
 * waiting, and on whom. Mirrors the backend action-summary rules (which drive
 * the tab dot) and adds the "waiting for the other side" half, so a card never
 * needs the reader to decode chips, buttons and the timeline to know where
 * things stand.
 *
 * Returns { text, mine, key } or null when nothing is pending (mine = the next
 * move is the viewer's; key = which sentence, so a screen can offer its button).
 */
export function bookingStatusLine(deal, viewer, t, { hasPendingDocs = false } = {}) {
  if (!deal || !viewer) return null;
  // A roster artist's gig this agent isn't running: say so instead of leaving a blank.
  if (deal.limitedVisibility) {
    return { text: t(deal.agentId ? 'bookings.viewOnlyCoAgent' : 'bookings.viewOnlyDirect'), mine: false, key: 'viewOnly' };
  }
  const artistSide = isArtistSideForDeal(deal, viewer);
  // An agent only has a move on deals they lead (same rule as the backend's
  // ledByViewer): on an artist-direct deal of a roster artist they just watch.
  if (viewer.role === 'AGENT' && !artistSide) return null;
  // The artist on an agent-led deal: their agent has the buttons, and the card says so.
  if (isArtistViaAgent(deal, viewer)) return null;
  const name = (artistSide ? deal.venue?.name : deal.artist?.name) || t('bookings.theOtherParty');
  const line = (key, mine, vars = {}) => ({ text: t(`bookings.line.${key}`, { name, ...vars }), mine, key });
  const summary = summarizeDealPayment(deal);
  const amountOf = (n) => `${formatFee(n)} ${summary.currency || deal.currency || ''}`.trim();
  // Already rounded to the currency (a raw difference prints 200.20000000000002).
  const awaiting = summary.pendingConfirmation;

  if (OFF_STATUSES.includes(deal.status)) {
    // Money moved on a dead booking: the owed side has to close the question
    // (backend: payment_to_confirm_received / payment_to_resolve).
    if (!artistSide || !summary.hasAnyPayment || deal.payment?.settlement) return null;
    return awaiting > 0 ? line('settle', true, { amount: amountOf(awaiting) }) : line('resolve', true);
  }

  if (deal.status === 'PENDING' || deal.status === 'NEGOTIATING') {
    const isCounter = deal.status === 'NEGOTIATING'; // lists carry only the newest offerHistory entry
    if (!lastOfferIsOurs(deal, viewer)) return line(isCounter ? 'counterToAnswer' : 'offerToAnswer', true);
    return line(isCounter ? 'waitingCounter' : 'waitingAnswer', false);
  }

  const contract = deal.contract || {};
  const status = contract.status || 'NOT_SENT';
  // Whose signature is missing: the side that did not send it, then the side that has not signed.
  const myTurnToSign = () => {
    if (contract.skipped) return false;
    if (status === 'SENT') return artistSide === (contract.sentBy === deal.venueId);
    return status === (artistSide ? 'VENUE_SIGNED' : 'ARTIST_SIGNED');
  };
  const confirmLine = () => (artistSide
    ? line('confirmPayment', true, { amount: amountOf(awaiting) })
    : line('waitingConfirm', false, { amount: amountOf(awaiting) }));
  // An invoice the artist side shared is easy to miss in chat: name it here.
  const payLine = () => (artistSide ? line('waitingPayment', false)
    : line(categoryStatus(deal.sharedDocuments, 'invoice') === 'shared' ? 'sendPaymentInvoice' : 'sendPayment', true));

  if (deal.status === 'COMPLETED') {
    // The show is over, the money may not be: owed whatever became of the
    // contract. A signature still missing is asked for until then; the
    // documents no longer are.
    if (summary.isFullyConfirmed || deal.payment?.settlement) return line('completed', false);
    if (awaiting > 0) return confirmLine();
    if (myTurnToSign()) return line('signContract', true);
    return contractCommitted(deal) || summary.totalFee > 0 ? payLine() : line('completed', false);
  }
  if (deal.status !== 'ACCEPTED') return null;

  if (status === 'NOT_SENT' && !contract.skipped) return artistSide ? line('sendContract', true) : line('waitingContract', false);

  // Money already marked beats a missing signature: the booker may pay a
  // deposit as soon as the artist side has signed (same gate as the backend).
  if (awaiting > 0) return confirmLine();

  if (status !== 'FULLY_SIGNED' && !contract.skipped) {
    return myTurnToSign() ? line('signContract', true) : line('waitingSignature', false);
  }

  if (artistSide && hasPendingDocs) return line('shareDocs', true);
  if (summary.isFullyConfirmed) return line('paid', false);
  return payLine();
}
