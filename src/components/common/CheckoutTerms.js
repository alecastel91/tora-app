import React from 'react';
import { useLanguage } from '../../contexts/LanguageContext';
import { formatMoney } from '../../utils/money';
import { formatDay } from '../../utils/dates';

/** "1 March 2027" in the app language. */
const longDate = (iso, t) => formatDay(iso, t('dateFormat.locale'), 'long');

/**
 * A server answer (/billing/subscribe, /billing/extras) as the quote the
 * order summary and these terms read.
 */
export const toQuote = (res) => ({
  amountDue: res.amountDue ?? null, currency: res.currency || null, change: !!res.change, coupon: !!res.coupon,
  mode: res.mode || null, firstChargeDate: res.firstChargeDate || null, firstChargeAmount: res.firstChargeAmount ?? null,
});

/**
 * The quote /billing/status gives before the checkout creates anything, else
 * null: a live subscription's plan-change preview (when it has an amount), or
 * the offer a new subscription would get.
 */
export function preQuote(status) {
  if (!status) return null;
  if (status.live) {
    if (!status.isPlanChange || status.amountDue == null) return null;
    return toQuote({ change: true, mode: status.mode, amountDue: status.amountDue, currency: status.currency });
  }
  return status.chargeKind === 'offer' ? toQuote(status) : null;
}

/**
 * When a quote's first payment comes later — a setup-mode answer (a founder's
 * gift or a launch free month: the card is saved now, charged later):
 * { date, amount } (either may be null), else null. One condition for the
 * order screen's legal line and the "No charge today" sentences.
 */
const laterCharge = (quote) => (quote?.mode === 'setup'
  ? { date: quote.firstChargeDate || null, amount: quote.firstChargeAmount ?? null }
  : null);

/**
 * "No charge today. First payment ¥3,480 on 1 March 2027." for a setup-mode
 * quote with a known date. Null otherwise.
 */
export function firstChargeText(t, quote) {
  const later = laterCharge(quote);
  if (!later?.date) return null;
  const date = longDate(later.date, t);
  return later.amount != null
    ? t('premium.noChargeToday', { amount: formatMoney(later.amount, quote.currency), date })
    : t('premium.noChargeTodayDate', { date });
}

/**
 * The legal block above every order button — subscriptions, plan changes and
 * one-off extras. 改正特商法 12条の6: the screen with the order button must
 * show when payment is taken and how to cancel or whether refunds exist, in
 * the same words as the tokushōhō page, with links to it and the Terms.
 *
 * kind: 'subscription' | 'change' | 'extra'. quote: what /billing/subscribe or
 * /billing/extras answered (mode, amountDue, currency, firstCharge*), or the
 * /billing/status pre-quote before anything is created; null until then.
 * laterDate: a known first-charge date before any quote (a gift's end).
 *
 * The EU withdrawal waiver lives in StripeCheckout, which both flows share,
 * because it gates starting the checkout.
 */
const CheckoutTerms = ({ kind, quote, laterDate, isAgent = false }) => {
  const { t } = useLanguage();

  let timing;
  const later = laterCharge(quote);
  if (kind === 'extra') timing = t('premium.extraTiming');
  else if (later) {
    if (!later.date) timing = t('premium.paymentTimingSetupNoDate');
    else if (later.amount != null) timing = t('premium.paymentTimingLater', { amount: formatMoney(later.amount, quote.currency), date: longDate(later.date, t) });
    else timing = t('premium.paymentTimingLaterDate', { date: longDate(later.date, t) });
  } else if (kind === 'change') timing = t('premium.changeTiming'); // says how a credit is used
  // Nothing charged today: a zero amount (later charges are handled above; a
  // plan change answered 'none' with an amount has ALREADY charged the card).
  else if (quote?.amountDue === 0) timing = t('premium.nothingDueToday');
  else if (!quote && laterDate) timing = t('premium.paymentTimingLaterDate', { date: longDate(laterDate, t) });
  else if (quote?.amountDue > 0) timing = t('premium.paymentTimingToday', { amount: formatMoney(quote.amountDue, quote.currency) });
  else timing = t('premium.paymentTiming');

  return (
    <ul className="summary-terms">
      {isAgent && kind !== 'extra' && <li className="summary-terms-agency">{t('agentPlan.checkoutLine')}</li>}
      <li>{timing}</li>
      <li>{t(kind === 'extra' ? 'premium.extraNoRefund' : 'premium.cancelTerms')}</li>
      <li className="summary-terms-legal">
        <a href="https://torahub.io/terms" target="_blank" rel="noopener noreferrer">
          {t('premium.termsLink')}
        </a>
        {' · '}
        <a href="https://torahub.io/tokushoho" target="_blank" rel="noopener noreferrer nofollow">
          {t('premium.legalDisclosure')}
        </a>
      </li>
    </ul>
  );
};

export default CheckoutTerms;
