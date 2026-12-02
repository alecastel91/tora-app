import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeDealPayment } from './paymentSummary.js';

const deal = (history, currency = 'EUR', fee = 300.30) => ({
  currentFee: fee,
  currency,
  payment: { currency, depositHistory: history },
});

test('100.10 + 200.20 confirmed deposits reach a 300.30 fee', () => {
  const s = summarizeDealPayment(deal([
    { amount: 100.10, confirmedAt: '2026-12-01' },
    { amount: 200.20, confirmedAt: '2026-12-02' },
  ]));
  assert.equal(s.confirmedDeposit, 300.30);
  assert.equal(s.markedDeposit, 300.30);
  assert.equal(s.totalConfirmed, 300.30);
  assert.equal(s.remaining, 0);
  assert.equal(s.pendingConfirmation, 0);
  assert.equal(s.isFullyConfirmed, true);
});

test('sums are rounded to the currency', () => {
  const s = summarizeDealPayment(deal([
    { amount: 0.1, confirmedAt: 'x' },
    { amount: 0.2 },
  ], 'EUR', 1));
  assert.equal(s.confirmedDeposit, 0.1);
  assert.equal(s.markedDeposit, 0.3);
  assert.equal(s.pendingConfirmation, 0.2);
  assert.equal(s.remaining, 0.7);
  assert.equal(s.isFullyConfirmed, false);

  const kwd = summarizeDealPayment(deal([
    { amount: 100.105, confirmedAt: 'x' },
    { amount: 200.205, confirmedAt: 'x' },
  ], 'KWD', 300.31));
  assert.equal(kwd.confirmedDeposit, 300.31);
  assert.equal(kwd.isFullyConfirmed, true);
});
