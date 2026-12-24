import { test } from 'node:test';
import assert from 'node:assert/strict';
import { counterExtras, dealExtras, extraLabel, parseExtras } from './offerExtras.js';

const first = { extras: { travelIn: 'Included', meals: '' }, additionalTerms: null };

test('the first offer\'s extras hold until a counter names its own', () => {
  assert.deepEqual(dealExtras({ extras: first.extras, offerHistory: [first] }), { travelIn: 'Included' });
  assert.deepEqual(dealExtras({ extras: first.extras, offerHistory: [first, { additionalTerms: null }] }), { travelIn: 'Included' });
  assert.deepEqual(dealExtras({ extras: first.extras, offerHistory: [first, { additionalTerms: '{"meals":"Dinner"}' }] }), { meals: 'Dinner' });
});

test('a counter that took every extra away leaves none, in the list too', () => {
  assert.deepEqual(dealExtras({ extras: first.extras, offerHistory: [first, { additionalTerms: '{}' }, { additionalTerms: null }] }), {});
  // Lists carry only the newest entry: the deal's own column answers.
  assert.deepEqual(dealExtras({ extras: first.extras, additionalTerms: '{}', offerHistory: [{ additionalTerms: null }] }), {});
});

test('free-text terms are not extras', () => {
  assert.equal(parseExtras('Hotel near the venue'), null);
  assert.deepEqual(dealExtras({ extras: first.extras, additionalTerms: 'Hotel near the venue' }), { travelIn: 'Included' });
  assert.deepEqual(dealExtras(null), {});
});

test('what a counter sends', () => {
  assert.equal(counterExtras({ meals: 'Included', travelIn: '' }, {}), '{"meals":"Included"}');
  assert.equal(counterExtras({ travelIn: '' }, { travelIn: 'Included' }), '{}');
  assert.equal(counterExtras({}, {}), null); // never any: free-text terms on the deal stay
});

test('names: translated when known, readable when not', () => {
  assert.equal(extraLabel('travelIn', (k) => `[${k}]`), '[chat.travelIn]');
  assert.equal(extraLabel('lateCheckOut', (k) => k), 'late Check Out');
});
