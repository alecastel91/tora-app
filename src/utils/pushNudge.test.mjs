import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNudgeLog, noteState, nudgeToShow, afterDismiss, afterEnabled } from './pushNudge.js';

const DAY = 86400000;
const T0 = Date.UTC(2027, 0, 1);

test('never asked: shows at once, back 14 days after each "Not now", 3 in all', () => {
  let log = {};
  assert.equal(nudgeToShow('ready', log, T0), 'ask');
  for (let i = 1; i <= 3; i += 1) {
    const at = T0 + (i - 1) * 20 * DAY;
    log = afterDismiss('ask', log, at);
    assert.equal(nudgeToShow('ready', log, at + 13 * DAY), null);
    assert.equal(nudgeToShow('ready', log, at + 14 * DAY), i < 3 ? 'ask' : null);
  }
});

test('blocked: first card 30 days after the block was seen, 2 in all', () => {
  let log = noteState('denied', {}, T0);
  assert.equal(nudgeToShow('denied', log, T0 + 29 * DAY), null);
  assert.equal(nudgeToShow('denied', log, T0 + 30 * DAY), 'blocked');
  assert.equal(noteState('denied', log, T0 + 40 * DAY), log, 'first sighting kept');
  log = afterDismiss('blocked', log, T0 + 30 * DAY);
  assert.equal(nudgeToShow('denied', log, T0 + 59 * DAY), null);
  assert.equal(nudgeToShow('denied', log, T0 + 60 * DAY), 'blocked');
  log = afterDismiss('blocked', log, T0 + 60 * DAY);
  assert.equal(nudgeToShow('denied', log, T0 + 400 * DAY), null);
});

test('blocked without a recorded sighting shows nothing', () => {
  assert.equal(nudgeToShow('denied', {}, T0), null);
});

test('enabled, subscribed or unsupported: no card', () => {
  assert.equal(nudgeToShow('ready', afterEnabled({}), T0), null);
  for (const s of ['subscribed', 'granted', 'unsupported', 'ios-needs-install', 'expo-go']) {
    assert.equal(nudgeToShow(s, {}, T0), null);
  }
});

test('old one-shot flag counts as one "Not now"; corrupt log starts over', () => {
  const log = parseNudgeLog(null, '1', T0);
  assert.equal(nudgeToShow('ready', log, T0 + 13 * DAY), null);
  assert.equal(nudgeToShow('ready', log, T0 + 14 * DAY), 'ask');
  assert.deepEqual(parseNudgeLog('{oops', null, T0), {});
  assert.deepEqual(parseNudgeLog('null', null, T0), {});
});

test('unblocked then blocked again: waits 30 days from the new block', () => {
  let log = noteState('denied', {}, T0);
  log = afterDismiss('blocked', log, T0 + 30 * DAY);
  log = noteState('ready', log, T0 + 40 * DAY);
  assert.equal(log.blocked.since, undefined);
  log = noteState('denied', log, T0 + 200 * DAY);
  assert.equal(nudgeToShow('denied', log, T0 + 201 * DAY), null);
  assert.equal(nudgeToShow('denied', log, T0 + 230 * DAY), 'blocked');
});
