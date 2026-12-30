import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upcomingDeals, playedDeals, playedThisYear } from './gigStats.js';

const at = (iso, status = 'ACCEPTED') => ({ date: `${iso}T00:00:00.000Z`, status });
const dates = (list) => list.map((d) => d.date.slice(0, 10));

test("tonight's show is ahead all day, and played only from tomorrow", (t) => {
  // 10:00 in São Paulo (the zone npm test runs in).
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-03-10T13:00:00Z') });
  const deals = [at('2027-03-09'), at('2027-03-10'), at('2027-03-11', 'PENDING'), at('2027-03-08', 'DECLINED'), at('2027-03-10', 'COMPLETED')];
  assert.deepEqual(dates(upcomingDeals(deals)), ['2027-03-10', '2027-03-11']);
  assert.deepEqual(dates(playedDeals(deals)), ['2027-03-09', '2027-03-10']);
});

test('a show on 1 January belongs to its own year', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-02-01T13:00:00Z') });
  assert.deepEqual(dates(playedThisYear([at('2027-01-01'), at('2026-12-31'), at('2027-02-02', 'COMPLETED')])), ['2027-01-01']);
});
