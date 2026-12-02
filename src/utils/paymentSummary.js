// Single source of truth for payment-state derivations on a deal.
// Both WorkflowTimeline and BookingsScreen (recap pill, history modal)
// were independently computing the same numbers and drifting — moving
// the math here keeps them in lock-step and fixes a subtle bug where the
// pill ignored depositHistory entirely.
//
// Every sum is rounded to its currency (cents, whole yen, dinar fils):
// floating point adds 100.10 + 200.20 to 300.30000000000004 and 0.1 + 0.2
// short of 0.3, so an unrounded total could miss or overshoot the fee.

import { roundAmount } from './currencies.js';

export function summarizeDealPayment(deal) {
  const payment = deal?.payment || {};
  const totalFee = Number(deal?.currentFee) || 0;
  const currency = payment.currency || deal?.currency || '';
  const history = Array.isArray(payment.depositHistory) ? payment.depositHistory : [];
  const round = (n) => roundAmount(n, currency);

  const markedDeposit = round(history.length > 0
    ? history.reduce((s, e) => s + (Number(e.amount) || 0), 0)
    : (Number(payment.depositAmount) || 0));
  const confirmedDeposit = round(history.reduce((s, e) => s + (e.confirmedAt ? (Number(e.amount) || 0) : 0), 0));

  const fullPaymentMarked = payment.status === 'FULLY_PAID';
  const fullPaymentConfirmed = !!payment.fullPaymentProof?.confirmedAt;
  const fullPaymentAmount = fullPaymentMarked
    ? Math.max(0, round((Number(payment.amount) || totalFee) - markedDeposit))
    : 0;

  const totalMarked = round(markedDeposit + fullPaymentAmount);
  const totalConfirmed = round(confirmedDeposit + (fullPaymentConfirmed ? fullPaymentAmount : 0));

  const isFullyConfirmed = fullPaymentConfirmed
    || (totalFee > 0 && confirmedDeposit >= totalFee);

  return {
    totalFee,
    currency,
    history,
    markedDeposit,
    confirmedDeposit,
    fullPaymentMarked,
    fullPaymentConfirmed,
    fullPaymentAmount,
    totalMarked,
    totalConfirmed,
    pendingConfirmation: Math.max(0, round(totalMarked - totalConfirmed)),
    remaining: Math.max(0, round(totalFee - totalMarked)),
    isFullyConfirmed,
    hasAnyPayment: totalMarked > 0,
  };
}

// Payment deadlines become binding on accept (copied into deal.payment); before
// that they live on the latest offer entry. Resolve from both so every surface
// (booking-card recap, chat offer details, timeline chips) shows the same value
// at every stage of the deal.
export function dealDeadlines(deal) {
  const history = Array.isArray(deal?.offerHistory) ? deal.offerHistory : [];
  const last = history.length ? history[history.length - 1] : null;
  return {
    depositDeadline: deal?.payment?.depositDeadline || deal?.depositDeadline || last?.depositDeadline || null,
    finalPaymentDeadline: deal?.payment?.finalPaymentDeadline || deal?.finalPaymentDeadline || last?.finalPaymentDeadline || null,
  };
}
