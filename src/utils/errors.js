import { formatTimestamp } from './dates.js';
import { isNetworkError } from './authErrors.js';

// The identity gate answers with 403 { code: 'VERIFICATION_REQUIRED' }, and
// api.js turns that into a global `tora:verification-required` event which
// opens the verification screen. A call site that ALSO shows its own generic
// "failed" alert therefore says the wrong thing twice: the user sees "Failed
// to like profile. Please try again." — which is untrue, retrying will never
// work — on top of the screen that explains the real reason.
export function isVerificationGate(error) {
  return error?.response?.data?.code === 'VERIFICATION_REQUIRED';
}

// The server refused because the two are not (or no longer) connected:
// 403 { code: 'NOT_CONNECTED' }, from messages, documents and offers.
// Retrying cannot work, so the screen says why instead of "try again".
export function isNotConnected(error) {
  return error?.response?.data?.code === 'NOT_CONNECTED';
}

// A free member out of monthly connections: the details LimitReachedModal shows, else null.
export function connectionLimitOf(error) {
  const data = error?.response?.data;
  return error?.response?.status === 403 && data?.error === 'CONNECTION_LIMIT_EXCEEDED'
    ? { limit: data.limit, tier: data.tier }
    : null;
}

// Out of today's likes (server: POST /connections/like, 403): the details
// LimitReachedModal shows, else null.
export function likeLimitOf(error) {
  const data = error?.response?.data;
  return error?.response?.status === 403 && data?.error === 'Daily like limit reached'
    ? { limit: data.limit, tier: data.tier }
    : null;
}

// A failed like: out of today's likes → onLimit(details) opens the limit sheet;
// the verification gate opens its own screen. Either way null (no alert on
// top); otherwise the alert text.
export function likeFailure(error, t, onLimit) {
  const reached = likeLimitOf(error);
  if (reached) { onLimit(reached); return null; }
  if (isVerificationGate(error)) return null;
  return serverErrorText(error, t, t('search.failedToLike'));
}

// A Fill with Claude plan limit (server: utils/fillAllowance.js) → { scope: 'free'|'day'|'month', limit }, else null.
export function fillLimitOf(error) {
  const data = error?.response?.data;
  return data?.code === 'FILL_LIMIT' ? { scope: data.scope, limit: data.limit } : null;
}

// Agent-plan refusals in the member's language (the server's text is
// English): AGENT_ROSTER_CAP — the agent's roster is full on their plan;
// AGENT_ARTIST_DORMANT — the artist is inactive on their agent's roster.
// `self` = the viewer is that agent, who is told their own plan's rule
// (and how to lift it) instead. Null for any other error.
export function agentPlanErrorText(error, t, { self = false } = {}) {
  const code = error?.response?.data?.code;
  if (code === 'AGENT_ROSTER_CAP') return t(self ? 'agentPlan.freeRule' : 'agentPlan.rosterFullOther');
  if (code === 'AGENT_ARTIST_DORMANT') return t(self ? 'agentPlan.dormantHint' : 'agentPlan.dormantOther');
  return null;
}

// An agent's own action that failed: the agent-plan rule, no connection, else
// the screen's `fallback` text (the server's English never reaches the member).
export function agentActionErrorText(error, t, fallback) {
  return serverErrorText(error, t, fallback, { self: true });
}

// The offer on screen is no longer the one on the table (server: routes/deals.js).
export const isOfferChanged = (error) => ['OFFER_CHANGED', 'DEAL_CHANGED_HANDS', 'NO_COUNTER_TO_WITHDRAW'].includes(error?.response?.data?.code);

// An artist draft taken over by the artist or erased meanwhile (server: routes/artistDrafts).
export const isDraftGone = (error) => ['DRAFT_NOT_FOUND', 'DRAFT_CLAIMED'].includes(error?.response?.data?.code);

// An agent's save that would change the link an artist was verified with:
// 403 { code: 'VERIFIED_LINK_OWNER_ONLY', field }, and nothing was saved.
// The sentence naming the link and the artist; null for any other error.
export function verifiedLinkText(error, t, name) {
  const data = error?.response?.data;
  if (data?.code !== 'VERIFIED_LINK_OWNER_ONLY') return null;
  return t(data.field === 'website' ? 'manageArtist.verifiedWebsiteOwnerOnly' : 'manageArtist.verifiedInstagramOwnerOnly', { name });
}

// Why a connection request was refused, in the member's language: the
// 90-day wait after a decline names the date; they already sent one: the
// member is pointed to theirs, in Requests. Null for any other error.
function requestRefusalText(error, t) {
  const data = error?.response?.data;
  if (data?.code === 'REQUEST_COOLDOWN' && data.retryAt) {
    return t('search.requestCooldown', { date: formatTimestamp(data.retryAt, t('dateFormat.locale'), { hour: undefined, minute: undefined }) });
  }
  if (data?.code === 'REQUEST_FROM_THEM') return t('errors.requestFromThem');
  return null;
}

// A failed connection request (or pitch): serverErrorText with the request
// screen's "try again" as the default fallback key.
export function requestFailureText(error, t, fallbackKey = 'search.failedToSendRequest') {
  return serverErrorText(error, t, t(fallbackKey));
}

// Any failed call, in the member's language. api.js always sets err.message
// to the server's English, so `err.message || t(...)` never translated: only
// the codes are trusted. Known codes get their own sentence; anything else is
// `fallback`, the screen's already-translated text. `self` as in agentPlanErrorText.
const SERVER_ERROR_KEYS = {
  NOT_CONNECTED: 'errors.notConnected',
  DEPOSIT_OVER_FEE: 'errors.depositOverFee',
  PAYMENT_ALREADY_RECORDED: 'errors.paymentAlreadyRecorded',
  PARTY_DEACTIVATED: 'errors.partyDeactivated',
  TOUR_CLOSED_TO_OFFERS: 'errors.tourClosedToOffers',
  DEAL_CLOSED: 'errors.dealClosed',
  TOO_MANY_PENDING: 'errors.tooManyPending',
  AGENT_PLAN_ACTIVE: 'errors.agentPlanActive',
  SAME_ACCOUNT_REPRESENTATION: 'errors.sameAccount',
  // Booking steps another tab or the other side already took (server: routes/deals.js, contracts.js).
  CONTRACT_SIGNED: 'errors.contractSigned',
  CONTRACT_CHANGED: 'errors.contractChanged',
  EVENT_DATE_PASSED: 'errors.eventDatePassed',
  OFFER_CHANGED: 'errors.offerChanged',
  DEAL_CHANGED_HANDS: 'errors.offerChanged',
  NO_COUNTER_TO_WITHDRAW: 'errors.offerChanged',
  GENRE_FROM_LIST_REQUIRED: 'editProfile.genreFromList',
  ALREADY_COMPLETED: 'errors.alreadyCompleted',
  ALREADY_SETTLED: 'errors.alreadySettled',
  ALREADY_CANCELLED: 'errors.alreadyCancelled',
  VENUE_CONSENT_PENDING: 'errors.venueConsentPending',
  TOUR_DATE_OUT_OF_RANGE: 'errors.tourDateOutOfRange',
  EVENT_NOT_YET_PASSED: 'errors.eventNotYetPassed',
  // Invitations (server: routes/invitations.js) and a new profile's role.
  ALREADY_MEMBER: 'errors.alreadyMember',
  INVITE_PENDING: 'errors.invitePending',
  REFERRAL_CAP: 'errors.referralCap',
  REFERRAL_DAILY_LIMIT: 'errors.referralDailyLimit',
  APPLICATION_PENDING: 'errors.applicationPending',
  ROLE_TAKEN: 'errors.roleTaken',
  LIVE_BOOKINGS: 'profile.deleteLiveBookings', // a profile; the account's own text is in App.js
  // Trips (server: utils/trips.js, routes/calendar.js).
  TRIP_OVERLAP: 'calendar.scheduleOverlap',
  TRIP_NOT_FOUND: 'calendar.tripGone',
  TRIP_DATES_INVALID: 'calendar.endBeforeStart',
  TRIP_ZONE_REQUIRED: 'editProfile.selectZone',
  TRIP_COUNTRY_REQUIRED: 'editProfile.selectCountry',
  // Calendar imports (server: routes/calendar.js).
  CALENDAR_IMPORT_DUPLICATE: 'errors.calendarImportDuplicate',
  CALENDAR_IMPORT_LIMIT: 'errors.calendarImportLimit',
  CALENDAR_SYNC_TOO_SOON: 'errors.calendarSyncTooSoon',
  // An offer by email to an artist not on TORA (server: routes/externalOffers.js).
  ALREADY_ON_TORA: 'errors.alreadyOnTora',
  INVALID_EMAIL: 'externalOffer.invalidEmail',
  INVALID_NAME: 'externalOffer.nameRequired',
  EXTERNAL_OFFER_ALREADY_SENT: 'errors.externalOfferAlreadySent',
  EXTERNAL_OFFER_DAILY_LIMIT: 'errors.externalOfferDailyLimit',
  // A connection request to someone you're already connected with (server: routes/connections.js).
  ALREADY_CONNECTED: 'errors.alreadyConnected',
  // Agencies (server: routes/organisations.js).
  ORG_PENDING: 'agency.blocker.ORG_PENDING',
  ORG_AGENT_PROFILE_REQUIRED: 'agency.agentProfileRequired',
  ORG_WORK_EMAIL_REQUIRED: 'agency.blocker.ORG_WORK_EMAIL_REQUIRED',
  ORG_INVITE_EXISTS: 'errors.invitePending',
  ORG_INVITE_DAILY_LIMIT: 'errors.referralDailyLimit',
  ORG_LAST_ADMIN: 'agency.error.ORG_LAST_ADMIN',
  ORG_ALREADY_MEMBER: 'agency.error.ORG_ALREADY_MEMBER',
  ORG_REQUEST_TOO_SOON: 'agency.error.ORG_REQUEST_TOO_SOON',
  ORG_INVITE_PENDING_LIMIT: 'agency.error.ORG_INVITE_PENDING_LIMIT',
  ORG_NO_MATCH: 'agency.error.ORG_NO_MATCH',
  ORG_ADMIN_ONLY: 'agency.error.ORG_ADMIN_ONLY',
};

// Why a public page link was refused (server: routes/publicPage), else null.
const SLUG_ERROR_KEYS = {
  SLUG_TAKEN: 'artistPage.slugTaken',
  SLUG_RESERVED: 'artistPage.slugReserved',
  SLUG_INVALID: 'artistPage.slugInvalid',
  SLUG_RENAME_TOO_SOON: 'artistPage.slugTooSoon',
};
export function slugErrorText(error, t) {
  const key = SLUG_ERROR_KEYS[error?.code];
  const next = error?.response?.data?.nextSlugChangeAt;
  return key ? t(key, { date: next ? new Date(next).toLocaleDateString(t('dateFormat.locale')) : '' }) : null;
}

// Why an imported calendar could not be read (server: services/calendarFeed
// fetchErrorCode; imports[].lastErrorCode, or `reason` on a refused connect).
const CALENDAR_IMPORT_ERROR_KEYS = {
  CALENDAR_FETCH_TIMEOUT: 'calendarSync.errTimeout',
  CALENDAR_FETCH_UNREACHABLE: 'calendarSync.errUnreachable',
  CALENDAR_FETCH_STATUS: 'calendarSync.errStatus',
  CALENDAR_FETCH_TOO_LARGE: 'calendarSync.errTooLarge',
  CALENDAR_FETCH_NOT_ICS: 'calendarSync.errNotIcs',
  CALENDAR_FETCH_UNSAFE: 'calendarSync.errUnsafe',
  CALENDAR_FETCH_OWN_LINK: 'calendarSync.errOwnLink',
};
/** The i18n key for an import read failure code; an unknown or missing one is the general sentence. */
export const calendarImportErrorKey = (code) => CALENDAR_IMPORT_ERROR_KEYS[code] || 'calendarSync.errFailed';
export function serverErrorText(error, t, fallback, { self = false } = {}) {
  if (isNetworkError(error)) return t('auth.checkConnection');
  const data = error?.response?.data;
  const code = data?.code || error?.code;
  // `scope` (day | month) comes through the server's fail(); a missing one reads as "later".
  if (code === 'AI_READ_LIMIT') return t(data?.scope === 'day' ? 'errors.aiReadLimitDay' : 'errors.aiReadLimit');
  if (SERVER_ERROR_KEYS[code]) return t(SERVER_ERROR_KEYS[code]);
  if (code === 'CALENDAR_IMPORT_UNREADABLE') return t('calendarSync.lastError', { error: t(calendarImportErrorKey(data?.reason)) });
  return agentPlanErrorText(error, t, { self }) || requestRefusalText(error, t) || fallback;
}

// Billing refusals (/billing/*) in the member's language. The server's text is
// English, so only the codes are trusted. Anything else falls back to
// `fallbackKey`: the "payment could not be completed" sentence for a payment,
// a plain "something went wrong" for cancel / resume / the billing portal,
// where no payment was attempted.
const BILLING_ERROR_KEYS = {
  NO_BILLING_ACCOUNT: 'premium.errNoBillingAccount',
  WITHDRAWAL_WAIVER_REQUIRED: 'premium.errWaiverRequired',
  PAYMENTS_NOT_CONFIGURED: 'premium.notConfigured',
  EXTRA_NOT_AVAILABLE: 'premium.errExtraNotAvailable',
  PLAN_ALREADY_COVERED: 'premium.errAlreadyCovered',
  PLAN_BILLED_BY_APPLE: 'premium.billedByApple',
  PAYMENT_NOT_COMPLETED: 'premium.errPaymentNotCompleted',
  NO_ACTIVE_SUBSCRIPTION: 'premium.errNoSubscription',
  NO_SUBSCRIPTION: 'premium.errNoSubscription',
  RESUME_FAILED: 'premium.errResumeFailed',
  CHECKOUT_RATE_LIMITED: 'premium.errRateLimited',
  PLAN_CHANGE_PREVIEW_FAILED: 'premium.errPreviewFailed',
  NOT_YOUR_SUBSCRIPTION: 'premium.errNotYours',
  NOT_YOUR_PAYMENT: 'premium.errNotYours',
  UNKNOWN_EXTRA: 'premium.errExtraNotAvailable',
  PAYMENT_OVERDUE: 'premium.errOverdue',
  SUBSCRIPTION_EXISTS: 'premium.errSubscriptionExists',
  CHECKOUT_IN_PROGRESS: 'premium.errCheckoutInProgress',
  PLAN_CHANGE_AMOUNT_CHANGED: 'premium.errAmountChanged',
};
export function billingErrorText(error, t, fallbackKey = 'premium.paymentFailed') {
  const code = error?.response?.data?.code || error?.code;
  return t(BILLING_ERROR_KEYS[code] || fallbackKey);
}
