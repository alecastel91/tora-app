/**
 * Where a notification leads when it is tapped: one table for the web bell
 * and the phone (copy verbatim). Pure: no React, no DOM, no imports.
 *
 * Every type tora-backend creates (grep `notification.create` in src) is
 * listed, plus the legacy names older rows may still carry. A type missing
 * here renders as plain text with no tap target, so add new types here when
 * the server starts sending them.
 *
 * notificationRoute(notif) → null, or
 *   { tab }                       the tab to open
 *   + subtab                      Messages sub-tab ('requests')
 *   + dealId                      Bookings: open that booking
 *   + tourId                      Tour: the tour it is about
 *   { tab: 'profile', manageTab } Manage on a tab ('agency' | 'documents')
 *   { settings }                  Settings, scrolled to that section
 */

const BOOKINGS = { tab: 'bookings' };
const MESSAGES = { tab: 'messages' };
const REQUESTS = { tab: 'messages', subtab: 'requests' };
const PROFILE = { tab: 'profile' };
// Tour notifications open Tour Kickstart, not the Calendar Tour starts on (founder 2026-12-22).
const TOUR = { tab: 'tour', tourSubTab: 'kickstart' };
const NEWS = { tab: 'news' };

const ROUTES = {
  // Booking workflow (relatedData.dealId opens the booking)
  OFFER_RECEIVED: BOOKINGS,
  OFFER_ACCEPTED: BOOKINGS,
  COUNTER_OFFER: BOOKINGS,
  DEAL_DECLINED: BOOKINGS,
  CONTRACT_SENT: BOOKINGS,
  CONTRACT_SIGNED: BOOKINGS,
  CONTRACT_FULLY_SIGNED: BOOKINGS,
  CONTRACT_WITHDRAWN: BOOKINGS,
  DOCUMENT_SHARED: BOOKINGS,
  EVENT_PHOTO_ADDED: BOOKINGS,
  PAYMENT_RECEIVED: BOOKINGS,
  PAYMENT_SETTLED: BOOKINGS,
  DEAL_COMPLETED: BOOKINGS,
  DEAL_CANCELLED: BOOKINGS,
  DEAL_HANDED_TO_AGENT: BOOKINGS,
  DEAL_AGENT_TOOK_OVER: BOOKINGS,
  DEAL_BACK_TO_ARTIST: BOOKINGS,
  // Travel panel: a rule changed for an upcoming show, or 3 weeks to go
  TRAVEL_RULE_CHANGED: BOOKINGS,
  TRAVEL_REMINDER: BOOKINGS,
  // Event-venue consent (a promoter tagged a venue for their event)
  VENUE_EVENT_REQUEST: BOOKINGS,
  VENUE_EVENT_CONFIRMED: BOOKINGS,
  VENUE_EVENT_DECLINED: BOOKINGS,
  // An offer sent by email: its artist joined (the booking opens), or it expired.
  EXTERNAL_OFFER_DELIVERED: BOOKINGS,
  EXTERNAL_OFFER_EXPIRED: BOOKINGS,
  // Legacy names, possibly still stored on old rows
  BOOKING_ACCEPTED: BOOKINGS,
  BOOKING_DECLINED: BOOKINGS,

  // Connections, representation, messages. Requests are answered on the
  // Requests sub-tab: there is no chat thread for a vouch request at all.
  CONNECTION_REQUEST: REQUESTS,
  REPRESENTATION_REQUEST: REQUESTS,
  VERIFICATION_VOUCH_REQUEST: REQUESTS,
  CONNECTION_ACCEPTED: MESSAGES,
  REPRESENTATION_ACCEPTED: MESSAGES,
  REPRESENTATION_CANCELLED: MESSAGES,
  MESSAGE: MESSAGES,
  MESSAGE_DOCUMENT: MESSAGES,
  NEW_MESSAGE: MESSAGES, // legacy

  // Your own profile: verification outcomes, the profiles an agent built,
  // and likes (the profile lists who liked you).
  VERIFICATION_APPROVED: PROFILE,
  VERIFICATION_REJECTED: PROFILE,
  VERIFICATION_REVOKED: PROFILE,
  ARTIST_DRAFT_CLAIMED: PROFILE,
  ARTIST_DRAFT_DECLINED: PROFILE,
  ARTIST_DRAFT_APPROVED: PROFILE,
  ARTIST_DRAFT_REJECTED: PROFILE,
  LIKE: PROFILE,

  // Yearly travel alerts: a liked artist is coming to your city.
  TRAVEL_ALERT: { tab: 'search' },

  // Tour Kickstart: interest, invitations to offer, proposals
  TOUR_INTEREST: TOUR,
  TOUR_INTEREST_INVITE: TOUR,
  TOUR_PROPOSAL: TOUR,
  TOUR_PROPOSAL_ACCEPTED: TOUR,
  TOUR_PROPOSAL_DECLINED: TOUR,

  // News feed
  CONNECTION_POSTED: NEWS,
  OFFICIAL_POST: NEWS,
  POST_COMMENTED: NEWS,

  // A referral earned a free month: Settings → Invite friends.
  REFERRAL_REWARD: { settings: 'referrals' },
};

export function notificationRoute(notif) {
  const type = String(notif?.type || '');
  const rd = notif?.relatedData || {};
  // Agency (invite, request, approved, member left, dissolved): Manage → Agency.
  if (type.startsWith('ORG_')) return { tab: 'profile', manageTab: 'agency' };
  // The artist's agent changed their documents (Manage → Documents) or profile.
  if (type === 'AGENT_EDITED_PROFILE') return rd.area === 'documents' ? { tab: 'profile', manageTab: 'documents' } : PROFILE;
  const base = ROUTES[type];
  if (!base) return null;
  if (base.tab === 'bookings' && rd.dealId) return { ...base, dealId: rd.dealId };
  if (base.tab === 'tour' && rd.tourId) return { ...base, tourId: rd.tourId };
  return { ...base };
}

/** Every type with a route (tests check the server's types against it). */
export const ROUTED_TYPES = Object.keys(ROUTES);
