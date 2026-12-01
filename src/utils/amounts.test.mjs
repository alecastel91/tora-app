import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, roundAmount } from './currencies.js';
import { instagramUrl } from './urls.js';

test('a typed amount reads with a dot or a comma decimal', () => {
  assert.equal(parseAmount('1500'), 1500);
  assert.equal(parseAmount('1500.50'), 1500.5);
  assert.equal(parseAmount(' 1500,50 '), 1500.5);
});

test('anything that is not a plain amount is refused', () => {
  for (const v of ['', '1,500.50', '1.500,50', '12abc', '-5', '1.234', null]) {
    assert.ok(Number.isNaN(parseAmount(v)), String(v));
  }
});

test('yen and won are whole numbers, other currencies keep their cents', () => {
  assert.equal(roundAmount(33333.33, 'JPY'), 33333);
  assert.equal(roundAmount(1250.5, 'KRW'), 1251);
  assert.equal(roundAmount(333.335, 'EUR'), 333.34);
  assert.equal(roundAmount(0.1 + 0.2, 'USD'), 0.3);
});

test('an Instagram link is built from a handle, an @handle or a pasted profile URL', () => {
  assert.equal(instagramUrl('tora.hub'), 'https://instagram.com/tora.hub');
  assert.equal(instagramUrl(' @tora_hub '), 'https://instagram.com/tora_hub');
  assert.equal(instagramUrl('https://www.instagram.com/tora.hub/?hl=en'), 'https://instagram.com/tora.hub');
  assert.equal(instagramUrl('instagram.com/tora.hub'), 'https://instagram.com/tora.hub');
});

test('a value that is not a handle gives no link', () => {
  for (const v of ['', null, 'dj tora', 'https://example.com/tora']) assert.equal(instagramUrl(v), null, String(v));
});
