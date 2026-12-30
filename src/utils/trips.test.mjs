import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tripDay, tripOnDay, tripsOverlap, tripChange, tripClashes, tripRemoval } from './trips.js';

// npm test runs in São Paulo, west of UTC, where these used to move a day back.
const trip = { id: 'a', zone: 'Asia', startDate: '2027-03-10', endDate: '2027-03-12T00:00:00.000Z' };

test('a trip keeps its days west of UTC', () => {
  assert.equal(tripDay(trip.endDate), '2027-03-12');
  assert.equal(tripOnDay([trip], '2027-03-09'), null);
  assert.deepEqual(tripOnDay([trip], '2027-03-10'), { trip, first: true, last: false });
  assert.deepEqual(tripOnDay([trip], '2027-03-12'), { trip, first: false, last: true });
  assert.equal(tripOnDay([trip], '2027-03-13'), null);
});

test('two trips overlap from the first shared day', () => {
  assert.equal(tripsOverlap(trip, { startDate: '2027-03-12', endDate: '2027-03-14' }), true);
  assert.equal(tripsOverlap(trip, { startDate: '2027-03-13', endDate: '2027-03-14' }), false);
});

test('only the change is sent, never the whole list', () => {
  const form = { zone: 'Asia', country: 'Japan', city: '', startDate: '2027-04-01', endDate: '2027-04-02' };
  assert.deepEqual(tripChange(form, null, 'n'), { add: [{ id: 'n', ...form }] });
  assert.deepEqual(tripChange(form, trip, 'n'), { update: [{ id: 'a', ...form }] });
  const { id: _id, ...old } = trip;
  assert.deepEqual(tripChange(form, old, 'n'), { remove: [old], add: [{ id: 'n', ...form }] });
  assert.deepEqual([tripRemoval(trip), tripRemoval(old)], [{ remove: ['a'] }, { remove: [old] }]);
});

test('a trip never clashes with itself, even when the list was read again', () => {
  const list = [{ ...trip }, { id: 'b', startDate: '2027-03-20', endDate: '2027-03-22' }];
  const form = (startDate, endDate) => ({ zone: 'Asia', startDate, endDate });
  assert.equal(tripClashes(form('2027-03-12', '2027-03-15'), list, trip), false);
  assert.equal(tripClashes(form('2027-03-12', '2027-03-20'), list, trip), true);
  const { id: _id, ...old } = trip;
  assert.equal(tripClashes(form('2027-03-12', '2027-03-15'), [{ ...old }], old), false);
  // A new one saved already, its answer lost.
  assert.equal(tripClashes(form('2027-03-20', '2027-03-21'), list, null, 'b'), false);
  assert.equal(tripClashes(form('2027-03-20', '2027-03-21'), list, null, 'c'), true);
  // Two already overlapping: only new days are checked.
  assert.equal(tripClashes(form('2027-03-10', '2027-03-12'), [trip, { id: 'c', startDate: '2027-03-11', endDate: '2027-03-11' }], trip), false);
});
