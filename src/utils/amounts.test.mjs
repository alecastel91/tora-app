import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, roundAmount, readAmount } from './currencies.js';

test('a typed amount reads with a dot or a comma decimal', () => {
  assert.equal(parseAmount('1500'), 1500);
  assert.equal(parseAmount('1500.50'), 1500.5);
  assert.equal(parseAmount(' 1500,50 '), 1500.5);
  assert.equal(parseAmount('５００００'), 50000);
  assert.equal(parseAmount('1 500'), 1500);
  assert.equal(parseAmount('1 500 000'), 1500000);
  assert.equal(parseAmount('١٥٠٠٫٥'), 1500.5);
  assert.equal(parseAmount('۱۲۳'), 123);
  assert.equal(parseAmount('1250.375', 'KWD'), 1250.375);
  assert.equal(parseAmount('1,375', 'KWD'), 1.375);
});

test('anything that is not a plain amount is refused', () => {
  for (const v of ['', '1,500.50', '1.500,50', '12abc', '-5', '1.234', '1,500', '1 50', '15 00', '1e3', '0x3E8', null]) {
    assert.ok(Number.isNaN(parseAmount(v)), String(v));
  }
});

test('yen and won are whole numbers, other currencies keep their cents', () => {
  assert.equal(roundAmount(33333.33, 'JPY'), 33333);
  assert.equal(roundAmount(1250.5, 'KRW'), 1251);
  assert.equal(roundAmount(12500.5, 'TWD'), 12501);
  assert.equal(roundAmount(333.335, 'EUR'), 333.34);
  assert.equal(roundAmount(0.1 + 0.2, 'USD'), 0.3);
  assert.equal(roundAmount(1250.3754, 'KWD'), 1250.375);
});

test('a typed amount is read as it will be stored', () => {
  assert.equal(readAmount('0.4', 'JPY'), 0);
  assert.equal(readAmount('1500,555', 'KWD'), 1500.555);
  assert.ok(Number.isNaN(readAmount('12abc', 'EUR')));
});
