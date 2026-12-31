import test from 'node:test';
import assert from 'node:assert/strict';
import { isOfferChanged, serverErrorText, requestFailureText, likeLimitOf, calendarImportErrorKey, slugErrorText } from './errors.js';

const t = (key) => `[${key}]`;
const serverError = (data, status = 400) => Object.assign(new Error(data.error || 'English from the server'), { response: { status, data } });

test('a known server code gets its own translated sentence', () => {
  assert.equal(serverErrorText(serverError({ code: 'TOUR_CLOSED_TO_OFFERS' }), t, 'fallback'), '[errors.tourClosedToOffers]');
  assert.equal(serverErrorText(serverError({ code: 'CONTRACT_CHANGED' }), t), '[errors.contractChanged]');
  assert.equal(serverErrorText(serverError({ code: 'EVENT_DATE_PASSED' }, 409), t, 'fallback'), '[errors.eventDatePassed]');
  assert.equal(serverErrorText(serverError({ code: 'ALREADY_SETTLED' }), t, 'fallback'), '[errors.alreadySettled]');
  assert.equal(serverErrorText(serverError({ code: 'TOUR_DATE_OUT_OF_RANGE' }), t, 'fallback'), '[errors.tourDateOutOfRange]');
  assert.equal(serverErrorText(serverError({ code: 'AI_READ_LIMIT', scope: 'day' }), t, 'fallback'), '[errors.aiReadLimitDay]');
  assert.equal(serverErrorText(serverError({ code: 'AI_READ_LIMIT' }), t, 'fallback'), '[errors.aiReadLimit]');
  assert.equal(serverErrorText(serverError({ code: 'AGENT_ROSTER_CAP' }), t, 'fallback', { self: true }), '[agentPlan.freeRule]');
});

test('anything else is the screen fallback, never the server English', () => {
  assert.equal(serverErrorText(serverError({ error: 'Something specific in English' }), t, 'fallback'), 'fallback');
  assert.equal(serverErrorText(new Error('boom'), t, 'fallback'), 'fallback');
  assert.equal(serverErrorText(new TypeError('Failed to fetch'), t, 'fallback'), '[auth.checkConnection]');
});

test('their pending request points to Requests', () => {
  assert.equal(requestFailureText(serverError({ code: 'REQUEST_FROM_THEM' }), t), '[errors.requestFromThem]');
  assert.equal(requestFailureText(serverError({ code: 'OTHER' }), t), '[search.failedToSendRequest]');
});

test('only a fetch that never reached the server reads as the connection', () => {
  for (const msg of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.', 'Network request failed', 'The network connection was lost.', 'The Internet connection appears to be offline.']) {
    assert.equal(serverErrorText(new TypeError(msg), t, 'fallback'), '[auth.checkConnection]', msg);
  }
  // An app bug inside a try block is a TypeError too: the screen's own text, not "check your connection".
  assert.equal(serverErrorText(new TypeError("Cannot read properties of undefined (reading 'id')"), t, 'fallback'), 'fallback');
  assert.equal(serverErrorText(new TypeError('x.map is not a function'), t, 'fallback'), 'fallback');
});

test('invitation and profile refusals get their own sentence', () => {
  assert.equal(serverErrorText(serverError({ code: 'ALREADY_MEMBER' }, 409), t, 'fallback'), '[errors.alreadyMember]');
  assert.equal(serverErrorText(serverError({ code: 'INVITE_PENDING' }, 409), t, 'fallback'), '[errors.invitePending]');
  assert.equal(serverErrorText(serverError({ code: 'APPLICATION_PENDING' }, 409), t, 'fallback'), '[errors.applicationPending]');
  assert.equal(serverErrorText(serverError({ code: 'ROLE_TAKEN' }, 409), t, 'fallback'), '[errors.roleTaken]');
});

test('the daily like limit is read from the 403, nothing else is', () => {
  assert.deepEqual(likeLimitOf(serverError({ error: 'Daily like limit reached', limit: 2, tier: 'FREE' }, 403)), { limit: 2, tier: 'FREE' });
  assert.equal(likeLimitOf(serverError({ error: 'Daily like limit reached' }, 400)), null);
  assert.equal(likeLimitOf(serverError({ code: 'VERIFICATION_REQUIRED' }, 403)), null);
});

test('a cooldown without a date is the plain fallback, a network failure says so', () => {
  assert.equal(requestFailureText(serverError({ code: 'REQUEST_COOLDOWN' }), t), '[search.failedToSendRequest]'); // no date: the plain fallback
  assert.equal(requestFailureText(new TypeError('Failed to fetch'), t), '[auth.checkConnection]');
});

test('a cooldown with its date gets the cooldown sentence', () => {
  const tl = (key) => (key === 'dateFormat.locale' ? 'en-US' : `[${key}]`);
  assert.equal(requestFailureText(serverError({ code: 'REQUEST_COOLDOWN', retryAt: '2027-03-01T00:00:00Z' }), tl), '[search.requestCooldown]');
});

test('calendar import refusals and read failures are translated, never the server English', () => {
  assert.equal(serverErrorText(serverError({ code: 'CALENDAR_IMPORT_DUPLICATE' }, 409), t, 'fallback'), '[errors.calendarImportDuplicate]');
  assert.equal(serverErrorText(serverError({ code: 'CALENDAR_IMPORT_LIMIT' }), t, 'fallback'), '[errors.calendarImportLimit]');
  assert.equal(serverErrorText(serverError({ code: 'CALENDAR_SYNC_TOO_SOON' }, 429), t, 'fallback'), '[errors.calendarSyncTooSoon]');
  assert.equal(serverErrorText(serverError({ code: 'CALENDAR_IMPORT_UNREADABLE', reason: 'CALENDAR_FETCH_NOT_ICS' }), t, 'fallback'), '[calendarSync.lastError]');
  assert.equal(calendarImportErrorKey('CALENDAR_FETCH_TIMEOUT'), 'calendarSync.errTimeout');
  assert.equal(calendarImportErrorKey('CALENDAR_FETCH_UNSAFE'), 'calendarSync.errUnsafe');
  // An unknown code (or an import read before codes existed) is the general sentence.
  assert.equal(calendarImportErrorKey('SOMETHING_NEW'), 'calendarSync.errFailed');
  assert.equal(calendarImportErrorKey(undefined), 'calendarSync.errFailed');
});

test('an offer that changed under the member says so, whichever way it changed', () => {
  for (const code of ['OFFER_CHANGED', 'DEAL_CHANGED_HANDS', 'NO_COUNTER_TO_WITHDRAW']) {
    assert.equal(isOfferChanged(serverError({ code })), true);
    assert.equal(serverErrorText(serverError({ code }), t, 'fallback'), '[errors.offerChanged]');
  }
  assert.equal(isOfferChanged(serverError({ code: 'EVENT_DATE_PASSED' })), false);
});

test('a refused public page link says why; anything else is not about the link', () => {
  assert.equal(slugErrorText({ code: 'SLUG_TAKEN' }, t), '[artistPage.slugTaken]');
  const dated = (key, p) => (key === 'dateFormat.locale' ? 'en-US' : `${key} ${p.date}`);
  assert.equal(slugErrorText({ code: 'SLUG_RENAME_TOO_SOON', response: { data: { nextSlugChangeAt: '2027-01-15T12:00:00Z' } } }, dated), 'artistPage.slugTooSoon 1/15/2027');
  assert.equal(slugErrorText({ code: 'VERIFICATION_REQUIRED' }, t), null);
  assert.equal(slugErrorText(undefined, t), null);
});
