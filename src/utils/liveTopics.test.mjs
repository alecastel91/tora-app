import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLiveTopics } from './liveTopics.js';

const wait = (ms = 15) => new Promise((r) => { setTimeout(r, ms); });
const fail = (status) => Object.assign(new Error('no'), status ? { response: { status } } : {});

function setup(answer = (names) => Object.fromEntries(names.map((n) => [n, `secret-${n}`]))) {
  const log = { asked: [], opened: [], closed: [], signals: {} };
  const live = createLiveTopics({
    getTopics: async (names) => { log.asked.push(names); return answer(names, log.asked.length); },
    openChannel: (topic, event, onSignal) => {
      log.opened.push(`${topic} ${event}`);
      log.signals[topic] = onSignal;
      return () => log.closed.push(topic);
    },
    closeAfterMs: 20,
    retryMs: [10],
  });
  return { ...live, log };
}

test('opens the private topic, once, for everyone listening to a name', async () => {
  const { listen, log } = setup();
  const got = [];
  listen('inbox:a', 'inbox_update', () => got.push(1));
  listen('inbox:a', 'inbox_update', () => got.push(2));
  listen('deals:a', 'deal_update', () => got.push(3));
  await wait();
  assert.deepEqual(log.asked, [['inbox:a', 'deals:a']]);
  assert.deepEqual(log.opened, ['secret-inbox:a inbox_update', 'secret-deals:a deal_update']);
  log.signals['secret-inbox:a']({});
  assert.deepEqual(got, [1, 2]);
});

test('closes only after the last listener leaves, and not when one comes straight back', async () => {
  const { listen, log } = setup();
  const off1 = listen('tours', 'tour_update', () => {});
  const off2 = listen('tours', 'tour_update', () => {});
  await wait();
  off1();
  await wait(40);
  assert.deepEqual(log.closed, []);
  off2();
  const off3 = listen('tours', 'tour_update', () => {});
  await wait(40);
  assert.deepEqual(log.closed, []);
  off3();
  await wait(40);
  assert.deepEqual(log.closed, ['secret-tours']);
  listen('tours', 'tour_update', () => {});
  await wait();
  assert.equal(log.opened.length, 2);
});

test('a screen that left before the answer opens nothing', async () => {
  const { listen, log } = setup(async () => { await wait(50); return { tours: 't' }; });
  listen('tours', 'tour_update', () => {})();
  await wait(90);
  assert.deepEqual(log.opened, []);
});

test('a failed request is tried again, then the listeners catch up', async () => {
  const { listen, log } = setup((names, n) => { if (n < 3) throw fail(n === 1 ? 503 : undefined); return { [names[0]]: 't' }; });
  const got = [];
  listen('inbox:a', 'inbox_update', (p) => got.push(p));
  await wait(80);
  assert.equal(log.asked.length, 3);
  assert.deepEqual(log.opened, ['t inbox_update']);
  assert.deepEqual(got, [{}]);
});

test('a refusal is not repeated until a screen listens again', async () => {
  for (const no of [() => { throw fail(403); }, () => ({})]) {
    const { listen, log } = setup(no);
    listen('inbox:b', 'inbox_update', () => {});
    await wait(50);
    assert.equal(log.asked.length, 1);
    listen('inbox:b', 'inbox_update', () => {});
    await wait();
    assert.equal(log.asked.length, 2);
    assert.deepEqual(log.opened, []);
  }
});
