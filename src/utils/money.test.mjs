import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, setMoneyLocale } from './money.js';

// Intl separates amount and symbol with no-break or narrow no-break spaces in
// some locales, and ICU versions disagree on which (or whether, for pt-BR).
const plain = (s) => s.replace(/[  ]/g, ' ');
const tight = (s) => s.replace(/[\s  ]/g, '');

test('English keeps the symbol first with a decimal point', () => {
  assert.equal(formatMoney(19.9, 'EUR', 'en-US'), '€19.90');
  assert.equal(formatMoney(22.9, 'USD', 'en-US'), '$22.90');
});

test('JPY has no decimals in any locale', () => {
  assert.equal(formatMoney(3480, 'JPY', 'en-US'), '¥3,480');
  assert.ok(!/[.,]\d{2}\b/.test(formatMoney(3480.4, 'JPY', 'fr-FR')));
});

test('Japanese uses the halfwidth yen sign, Chinese says JP¥', () => {
  assert.equal(formatMoney(3480, 'JPY', 'ja-JP'), '¥3,480');
  assert.equal(formatMoney(3480, 'JPY', 'zh-CN'), 'JP¥3,480');
  assert.equal(formatMoney(19.9, 'EUR', 'zh-CN'), '€19.90');
});

test('French, Italian and Spanish write 19,90 €', () => {
  assert.equal(plain(formatMoney(19.9, 'EUR', 'fr-FR')), '19,90 €');
  assert.equal(plain(formatMoney(19.9, 'EUR', 'it-IT')), '19,90 €');
  assert.equal(plain(formatMoney(19.9, 'EUR', 'es-ES')), '19,90 €');
});

test('the app locale drives the default; PT is Brazilian', () => {
  setMoneyLocale('pt-BR');
  assert.equal(tight(formatMoney(19.9, 'EUR')), '€19,90');
  setMoneyLocale('en-US');
  assert.equal(formatMoney(19.9, 'EUR'), '€19.90');
});

test('unknown currency falls back to USD, junk amounts to zero', () => {
  assert.equal(formatMoney('x', 'GBP', 'en-US'), '$0.00');
});
