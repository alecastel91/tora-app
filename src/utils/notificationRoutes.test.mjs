import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notificationRoute } from './notificationRoutes.js';

test('booking types open the booking they carry', () => {
  for (const type of ['OFFER_ACCEPTED', 'DEAL_DECLINED', 'PAYMENT_SETTLED', 'PAYMENT_RECEIVED', 'CONTRACT_FULLY_SIGNED', 'VENUE_EVENT_CONFIRMED']) {
    assert.deepEqual(notificationRoute({ type, relatedData: { dealId: 'd1' } }), { tab: 'bookings', dealId: 'd1' }, type);
  }
  assert.deepEqual(notificationRoute({ type: 'OFFER_ACCEPTED' }), { tab: 'bookings' });
});

test('legacy names still route', () => {
  assert.equal(notificationRoute({ type: 'BOOKING_ACCEPTED' }).tab, 'bookings');
  assert.equal(notificationRoute({ type: 'NEW_MESSAGE' }).tab, 'messages');
});

test('requests land on the Requests sub-tab; other connection news on Messages', () => {
  assert.deepEqual(notificationRoute({ type: 'REPRESENTATION_REQUEST' }), { tab: 'messages', subtab: 'requests' });
  assert.deepEqual(notificationRoute({ type: 'VERIFICATION_VOUCH_REQUEST' }), { tab: 'messages', subtab: 'requests' });
  assert.deepEqual(notificationRoute({ type: 'REPRESENTATION_CANCELLED' }), { tab: 'messages' });
});

test('likes, referrals, agency and agent edits', () => {
  assert.deepEqual(notificationRoute({ type: 'LIKE' }), { tab: 'profile' });
  assert.deepEqual(notificationRoute({ type: 'REFERRAL_REWARD' }), { settings: 'referrals' });
  assert.deepEqual(notificationRoute({ type: 'ORG_INVITE' }), { tab: 'profile', manageTab: 'agency' });
  assert.deepEqual(notificationRoute({ type: 'AGENT_EDITED_PROFILE', relatedData: { area: 'documents' } }), { tab: 'profile', manageTab: 'documents' });
  assert.deepEqual(notificationRoute({ type: 'AGENT_EDITED_PROFILE', relatedData: { area: 'info' } }), { tab: 'profile' });
});

test('tour types carry the tour; unknown types have no route', () => {
  assert.deepEqual(notificationRoute({ type: 'TOUR_INTEREST_INVITE', relatedData: { tourId: 't1' } }), { tab: 'tour', tourSubTab: 'kickstart', tourId: 't1' });
  assert.equal(notificationRoute({ type: 'TEXT' }), null);
  assert.equal(notificationRoute(null), null);
});
