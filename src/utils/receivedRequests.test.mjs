import test from 'node:test';
import assert from 'node:assert/strict';
import { receivedFrom, receivedRequestsOf } from './receivedRequests.js';

// As tora-backend src/utils/requestFilter.js builds them.
const entry = (requestId, id, type = 'CONNECTION_REQUEST') => ({ requestId, profile: { id, name: id }, message: 'Hi', type, createdAt: '2026-12-27T00:00:00.000Z' });
const data = { requests: [entry('r1', 'artist'), entry('r2', 'agent', 'REPRESENTATION_REQUEST')], filteredRequests: [entry('r3', 'filtered')] };

test('a request is found by its sender, whatever its type', () => {
  assert.equal(receivedFrom(data, 'artist').requestId, 'r1');
  assert.equal(receivedFrom(data, 'agent').requestId, 'r2');
});

test('a filtered sender is found too', () => assert.equal(receivedFrom(data, 'filtered').requestId, 'r3'));

test('an answered request, a missing list or a removed sender find nothing', () => {
  assert.equal(receivedFrom(data, 'someone'), undefined);
  assert.equal(receivedFrom({}, 'artist'), undefined);
  assert.deepEqual(receivedRequestsOf({ requests: [{ requestId: 'r4', profile: null }] }), []);
});
