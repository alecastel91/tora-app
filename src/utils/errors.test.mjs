import test from 'node:test';
import assert from 'node:assert/strict';
import { serverErrorText, requestFailureText } from './errors.js';

const t = (key) => `[${key}]`;
const serverError = (data, status = 400) => Object.assign(new Error(data.error || 'English from the server'), { response: { status, data } });

test('a known server code gets its own translated sentence', () => {
  assert.equal(serverErrorText(serverError({ code: 'TOUR_CLOSED_TO_OFFERS' }), t, 'fallback'), '[errors.tourClosedToOffers]');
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
