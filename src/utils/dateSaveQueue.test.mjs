import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDateSaveQueue, keepUnsaved, putBackUnsaved, sendInOrder, settleUnsaved, takeUnsaved, waitingSends } from './dateSaveQueue.js';

const sorted = (set) => [...set].sort();
const A = '2027-01-10';
const B = '2027-01-11';
const C = '2027-01-12';

test('a tap sends only its change; no change sends nothing', () => {
  const q = createDateSaveQueue([C]);
  assert.deepEqual(q.begin(new Set([C, A])).delta, { add: [A], remove: [] });
  assert.equal(q.begin(new Set([C, A])), null);
});

test('add A then add B, A fails: A is reverted, B kept', () => {
  const q = createDateSaveQueue([]);
  const a = q.begin(new Set([A]));
  const b = q.begin(new Set([A, B]));
  assert.deepEqual(b.delta, { add: [B], remove: [] });
  const shown = q.fail(a, new Set([A, B]));
  assert.deepEqual(sorted(shown), [B]);
  assert.deepEqual(sorted(q.saved), [B]);
  // B then succeeds with the server holding only B.
  assert.deepEqual(sorted(q.succeed(b, [B], shown)), [B]);
});

test('an older answer landing after a newer one is skipped', () => {
  const q = createDateSaveQueue([]);
  const a = q.begin(new Set([A]));
  const b = q.begin(new Set([A, B]));
  assert.deepEqual(sorted(q.succeed(b, [A, B], new Set([A, B]))), [A, B]);
  assert.equal(q.succeed(a, [A], new Set([A, B])), null);
  assert.deepEqual(sorted(q.saved), [A, B]);
});

test('remove then re-add the same day, the remove fails: the day stays open', () => {
  const q = createDateSaveQueue([A]);
  const rm = q.begin(new Set());
  assert.deepEqual(rm.delta, { add: [], remove: [A] });
  const re = q.begin(new Set([A]));
  assert.deepEqual(re.delta, { add: [A], remove: [] });
  // The re-add is still in flight, so undoing the remove leaves A alone.
  assert.deepEqual(sorted(q.fail(rm, new Set([A]))), [A]);
  assert.deepEqual(sorted(q.succeed(re, [A], new Set([A]))), [A]);
});

test('a failed remove with nothing later reopens the day', () => {
  const q = createDateSaveQueue([A, B]);
  const rm = q.begin(new Set([B]));
  assert.deepEqual(sorted(q.fail(rm, new Set([B]))), [A, B]);
  assert.deepEqual(sorted(q.saved), [A, B]);
});

test('success takes the server set, with in-flight saves and unsaved taps on top', () => {
  const q = createDateSaveQueue([C]);
  const a = q.begin(new Set([C, A]));
  q.begin(new Set([C, A, B])); // B in flight
  // The member also closed C locally, not saved yet; the server holds a day
  // of its own (2027-02-01) on top of ours.
  const selected = new Set([A, B]);
  const shown = q.succeed(a, [A, C, '2027-02-01'], selected);
  // Server set + B (in flight) - C (unsaved tap) = A, B, 2027-02-01.
  assert.deepEqual(sorted(shown), [A, B, '2027-02-01']);
  // The saved set does not take the unsaved tap: C stays saved-open, B too.
  assert.deepEqual(sorted(q.saved), [A, B, C, '2027-02-01']);
});

test('success drops a day the server closed meanwhile', () => {
  const q = createDateSaveQueue([A, C]);
  const b = q.begin(new Set([A, B, C]));
  // An imported calendar closed C on the server while B was saving.
  assert.deepEqual(sorted(q.succeed(b, [A, B], new Set([A, B, C]))), [A, B]);
});

test('seed resets the baseline', () => {
  const q = createDateSaveQueue([A]);
  q.seed([B]);
  assert.deepEqual(q.begin(new Set([B, C])).delta, { add: [C], remove: [] });
});

test('reset (profile switch) drops the previous calendar\'s saves in flight', () => {
  const q = createDateSaveQueue([A]);
  q.begin(new Set([A, B])); // B in flight for the old profile
  q.reset([C]);
  // B is no longer "decided later": a fresh answer shows only the server's set.
  assert.deepEqual(sorted(q.succeed(q.begin(new Set([C, A])), [C, A], new Set([C, A]))), [A, C]);
});

test('pending: the unanswered saves as one change, the last word on each day', () => {
  const q = createDateSaveQueue([C]);
  assert.equal(q.pending(), null);
  const a = q.begin(new Set([C, A]));
  q.begin(new Set([C, A, B]));
  q.begin(new Set([A])); // B closed again, C closed
  assert.deepEqual(q.pending(), { add: [A], remove: [B, C] });
  q.succeed(a, [C, A], new Set([A]));
  assert.deepEqual(q.pending(), { add: [], remove: [B, C] });
});

const fakeStorage = (t) => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  t.after(() => { delete globalThis.localStorage; });
  return store;
};

test('unsaved taps are kept per calendar, handed out once, and not when old', (t) => {
  const store = fakeStorage(t);
  const change = { add: [A], remove: [] };
  keepUnsaved('one', change);
  assert.equal(takeUnsaved('two'), null);
  assert.deepEqual(takeUnsaved('one').change, change);
  assert.equal(takeUnsaved('one'), null);
  keepUnsaved('one', change); keepUnsaved('one', null);
  assert.equal(takeUnsaved('one'), null);
  store.set('tora:unsaved-dates:one', JSON.stringify({ at: Date.now() - 11 * 60 * 1000, change }));
  assert.equal(takeUnsaved('one'), null);
});

test('a save answered after the calendar was left no longer stays kept, the others do', (t) => {
  fakeStorage(t);
  settleUnsaved('one', { add: [A], remove: [] }); // nothing kept
  assert.equal(takeUnsaved('one'), null);
  keepUnsaved('one', { add: [A, B], remove: [C] });
  settleUnsaved('one', { add: [A, C], remove: [] }); // C was closed again after this save
  assert.deepEqual(takeUnsaved('one').change, { add: [B], remove: [C] });
  keepUnsaved('one', { add: [A], remove: [] });
  settleUnsaved('one', { add: [A], remove: [] });
  assert.equal(takeUnsaved('one'), null);
});

test('requests of a calendar go one at a time in order, a failed one holds nobody back', async () => {
  const log = []; const answers = [];
  const send = (name) => () => { log.push(name); return new Promise((ok, no) => { answers.push({ ok, no }); }); };
  const tick = () => new Promise((r) => { setTimeout(r); });
  const change = { add: [A], remove: [] };
  assert.equal(waitingSends('one'), null);
  const first = sendInOrder('one', change, send('first'));
  const second = sendInOrder('one', change, send('second'));
  sendInOrder('two', change, send('other calendar'));
  let all = false; waitingSends('one').then(() => { all = true; });
  await tick(); assert.deepEqual(log, ['first', 'other calendar']);
  answers[0].no(new Error('refused')); await assert.rejects(first, /refused/);
  await tick(); assert.deepEqual(log, ['first', 'other calendar', 'second']); assert.equal(all, false);
  answers[2].ok('saved'); assert.equal(await second, 'saved');
  await tick(); assert.equal(all, true); assert.equal(waitingSends('one'), null);
  answers[1].ok(); await tick();
});

test('open, closed, open again, then left: the day stays kept until its last request is answered', async (t) => {
  fakeStorage(t);
  const open = { add: [A], remove: [] }; const close = { add: [], remove: [A] }; const again = { add: [A], remove: [] };
  keepUnsaved('one', { add: [A], remove: [] });
  const seen = [];
  const answered = (change) => async () => { settleUnsaved('one', change); const k = takeUnsaved('one'); seen.push(k?.change ?? null); if (k) putBackUnsaved('one', k); };
  await Promise.all([open, close, again].map((change) => sendInOrder('one', change, answered(change))));
  assert.deepEqual(seen, [{ add: [A], remove: [] }, { add: [A], remove: [] }, null]);
});

test('what could not be sent is kept again, as old as it was, under newer taps', (t) => {
  fakeStorage(t);
  const at = Date.now() - 5 * 60 * 1000;
  putBackUnsaved('one', { at, change: { add: [A], remove: [B] } });
  assert.deepEqual(takeUnsaved('one'), { at, change: { add: [A], remove: [B] } });
  keepUnsaved('one', { add: [B], remove: [C] });
  putBackUnsaved('one', { at, change: { add: [A, C], remove: [B] } });
  assert.deepEqual(takeUnsaved('one'), { at, change: { add: [A, B], remove: [C] } });
});
