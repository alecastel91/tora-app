import React, { useEffect, useMemo, useRef, useState } from 'react';
import { loadStripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, AddressElement, useStripe, useElements } from '@stripe/react-stripe-js';
import apiService from '../../services/api';
import { useLanguage } from '../../contexts/LanguageContext';

// One Stripe instance for the whole app. Publishable key is public by design;
// it's injected at build time (VITE_STRIPE_PUBLISHABLE_KEY).
const PUBLISHABLE_KEY = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY;
const stripePromise = PUBLISHABLE_KEY ? loadStripe(PUBLISHABLE_KEY) : null;

// TORA-dark Payment Element theme.
const appearance = {
  theme: 'night',
  variables: {
    colorPrimary: '#ff3366',
    colorBackground: '#0c0c11',
    colorText: '#f3f2f5',
    colorTextSecondary: '#86858f',
    colorDanger: '#ff3b5c',
    borderRadius: '12px',
    fontFamily: 'system-ui, -apple-system, sans-serif',
  },
};

import { formatMoney, normalizeCurrency } from '../../utils/money';
import { billingErrorText } from '../../utils/errors';
import { rememberPendingCheckout, forgetPendingCheckout, stripeReturnUrl, intentIdOf } from '../../utils/stripeReturn';
import { firstChargeText, toQuote } from './CheckoutTerms';

// The app locale (dateFormat.locale) as a Stripe Elements locale, so Stripe's
// own field labels and card errors match the app: the language part, except
// pt-BR, which Stripe takes as is.
const stripeLocaleFor = (locale) => (locale === 'pt-BR' ? locale : String(locale || '').split('-')[0] || 'auto');

// Launch-promo banner shown when Stripe applied a coupon (the launch 25%,
// also after the free month). Surfaces the discount + what is due today; in a
// free period the timing line already says when the discounted charge comes,
// and the coupon's own name is English-only, so it is never shown.
const PromoBanner = ({ coupon, amountDue, currency, t }) => {
  if (!coupon) return null;
  return (
    <div className="checkout-promo">
      <span className="checkout-promo-badge">
        {t('premium.promoOff', { percent: coupon.percentOff })}
      </span>
      {amountDue != null && (
        <span className="checkout-promo-due">
          {t('premium.promoDueToday', { due: formatMoney(amountDue, currency) })}
        </span>
      )}
    </div>
  );
};

// Billing-address step — shown only when the backend answers ADDRESS_REQUIRED
// (Stripe Tax is on and the customer has no saved address). Stripe's own
// AddressElement handles countries/ISO codes/autocomplete; we pass the result
// back so the subscribe call can be retried with it.
const AddressStep = ({ onContinue, t }) => {
  const elements = useElements();
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!elements || busy) return;
    setBusy(true);
    const { complete, value } = await elements.getElement(AddressElement).getValue();
    if (!complete) { setBusy(false); return; } // element shows its own field errors
    onContinue(value.address); // { country (ISO-2), postal_code, city, line1, state }
  };

  return (
    <form onSubmit={submit}>
      <p className="m-0 mb-3 text-sm text-white/70">{t('premium.billingAddress')}</p>
      <AddressElement options={{ mode: 'billing' }} />
      <button type="submit" className="btn btn-primary btn-full mt-5" disabled={busy}>
        {busy ? t('premium.processing') : t('premium.billingAddressContinue')}
      </button>
    </form>
  );
};

// Inner form — needs the <Elements> context around it. In 'setup' mode the
// client secret is a SetupIntent: the Payment Element saves the card and
// nothing is charged until firstChargeDate.
const PaymentForm = ({ mode, clientSecret, subscriptionId, paymentIntentId, profileId, coupon, amountDue, currency, firstCharge, cta, onSuccess }) => {
  const { t } = useLanguage();
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Confirmed with Stripe, but our server can't confirm it went through yet
  // (bank still processing, or the refresh call failed): the webhook finishes
  // it. Nothing more to press here.
  const [awaitingBank, setAwaitingBank] = useState(false);
  const isSetup = mode === 'setup';

  const submit = async (e) => {
    e.preventDefault();
    if (!stripe || !elements || busy) return;
    setBusy(true);
    setError('');

    // A bank may insist on a 3-D Secure redirect; App.js finishes the flow
    // on the way back from what is remembered here.
    rememberPendingCheckout({ intentId: intentIdOf(clientSecret), profileId, subscriptionId });
    let confirmError;
    let intent;
    try {
      const params = {
        elements,
        redirect: 'if_required', // stay in-app unless the bank forces a redirect for SCA
        confirmParams: { return_url: stripeReturnUrl() },
      };
      const result = await (isSetup ? stripe.confirmSetup(params) : stripe.confirmPayment(params));
      confirmError = result.error;
      intent = result.setupIntent || result.paymentIntent;
    } catch (e) {
      // Stripe throws (rather than resolving with `error`) when the Payment
      // Element never mounted — e.g. the publishable key belongs to a
      // different Stripe account than the backend's secret key. Without this
      // the button sat on "Processing…" forever.
      confirmError = e;
    }

    if (confirmError) {
      forgetPendingCheckout();
      // Stripe's own messages are already in the Elements locale.
      setError(confirmError.message || t('premium.paymentFailed'));
      setBusy(false);
      return;
    }
    forgetPendingCheckout();
    // Confirmed with Stripe — flip the tier now (don't wait on the webhook).
    // For plan changes and extras, paymentIntentId tells the backend what the
    // payment covered. Only the server's answer counts as done.
    try {
      const res = await apiService.refreshSubscription(isSetup
        ? { profileId, subscriptionId, setupIntentId: intent?.id || intentIdOf(clientSecret) }
        : { profileId, subscriptionId, paymentIntentId: paymentIntentId || (subscriptionId ? undefined : intent?.id) });
      if (res?.completed === false) { setAwaitingBank(true); return; }
      onSuccess(res || {});
    } catch (err) {
      if (err?.response?.data?.code === 'PAYMENT_NOT_COMPLETED') {
        setError(billingErrorText(err, t));
        setBusy(false);
        return;
      }
      setAwaitingBank(true); // Stripe took it; the webhook applies it
    }
  };

  if (awaitingBank) return <p className="py-6 text-center text-sm text-white/70">{t('premium.paymentPending')}</p>;

  return (
    <form onSubmit={submit}>
      <PromoBanner coupon={coupon} amountDue={isSetup ? null : amountDue} currency={currency} t={t} />
      {firstCharge && <p className="checkout-first-charge">{firstCharge}</p>}
      <PaymentElement
        options={{ layout: 'tabs' }}
        // The element failing to load (key/account mismatch, network) is
        // otherwise silent: the form renders empty and Subscribe never works.
        onLoadError={(ev) => setError(ev?.error?.message || t('premium.notConfigured'))}
      />
      {error && <p className="m-0 mt-3 text-sm text-infrared">{error}</p>}
      <button type="submit" className="btn btn-primary btn-full mt-5" disabled={!stripe || busy}>
        {busy ? t('premium.processing') : (cta || t(isSetup ? 'premium.saveCard' : 'premium.subscribeNow'))}
      </button>
    </form>
  );
};

/**
 * Embedded subscription checkout. On mount it creates the subscription and
 * mounts the Payment Element with the returned client secret.
 *
 * EU consumer law: a digital service that starts at once needs the buyer's
 * express request plus acknowledgement that the 14-day withdrawal right is
 * lost. Currency is routed by verified country, so EUR means EEA/UK/CH. The
 * server requires that tick (withdrawalWaiver) before it creates anything, so
 * for EUR nothing starts until it is ticked.
 *
 * Mount it with a key of profile + interval (or item): one
 * instance is one checkout, so a change of profile or plan starts afresh.
 * onSuccess(result) gets the server's answer ({ kind: 'subscription' |
 * 'planChange' | 'extra' | 'setup' }).
 *
 * Plan changes (confirmFirst): /subscribe without confirmChange only quotes
 * ({ needsConfirm, amountDue }) and charges nothing, so it runs on mount; the
 * change runs from one explicit tap, sending confirmChange with the quoted
 * amount (amountDueMinor, minor units) as expectedAmount. A moved price answers 409
 * PLAN_CHANGE_AMOUNT_CHANGED with the new amount, shown for a second tap.
 * previewChange is false against an older server whose /subscribe would
 * execute on that first call: then nothing runs before the tap.
 */
const StripeCheckout = ({ profileId, interval, extraItem, currency, confirmFirst = false, previewChange = false, onSuccess, onQuote }) => {
  const { t } = useLanguage();
  // The server can ask for the waiver even when the expected currency
  // wasn't EUR (currency fixed at customer creation differs from the preview).
  const [waiverAsked, setWaiverAsked] = useState(false);
  const needsWaiver = normalizeCurrency(currency) === 'EUR' || waiverAsked;
  const [waived, setWaived] = useState(false);
  const ready = !needsWaiver || waived;
  // A plan CHANGE never runs without an explicit tap (see above).
  const [state, setState] = useState(() => {
    if (confirmFirst) return previewChange ? { loading: true } : { awaitingConfirm: true };
    return needsWaiver ? { awaitingWaiver: true } : { loading: true };
  });
  // The plan-change quote the Confirm tap agrees to ({ amountDue, currency, mode }).
  const [preview, setPreview] = useState(null);
  const confirmingRef = useRef(false); // one tap, one change
  const successFired = useRef(false);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  // Only the latest start call's answer may land (a retry after a slow
  // failure must not be overwritten by the first call's late response).
  const seqRef = useRef(0);
  // Each start call creates a REAL Stripe object (subscription or
  // PaymentIntent), so this instance (one checkout, see above) starts once:
  // re-renders, StrictMode's double-invoke or a language switch can't create
  // duplicates/orphans. Cleared only to let a failed start run again.
  const startedRef = useRef(false);

  useEffect(() => {
    if (!stripePromise) { setState({ error: t('premium.notConfigured') }); return undefined; }
    // Deliberately NO cancelled flag: under StrictMode the effect runs, is
    // "unmounted", then re-runs — the guard skips the second run, so the FIRST
    // run's response must be allowed to land or the checkout hangs on Loading.
    // setState after a real unmount is a safe no-op in React 18.
    if (startedRef.current) return undefined;
    if (confirmFirst && !previewChange) return undefined; // begin() runs from the Confirm button
    // Waits for the EU waiver tick — a plan-change quote only once the
    // server has asked for it.
    if ((!confirmFirst || waiverAsked) && !ready) return undefined;
    startNow();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // Two flavours share one embedded flow: subscriptions/plan changes, and
  // one-off extras (+likes / +connections / +offers). With Stripe Tax on, the
  // backend rejects a first-time subscribe with ADDRESS_REQUIRED — we show the
  // address step and re-run with the collected address.
  // Report the real charge (prorated on plan changes, discounted under a
  // coupon, nothing today in setup mode) so the order summary and its legal
  // lines can say what is charged when.
  const reportQuote = (res) => onQuote?.(toQuote(res));

  const begin = (billingAddress, { confirm = false } = {}) => {
    const seq = ++seqRef.current;
    const withdrawalWaiver = needsWaiver && waived;
    const start = extraItem
      ? apiService.purchaseExtra({ profileId, item: extraItem, withdrawalWaiver })
      : apiService.startSubscription({
        profileId, interval, billingAddress, withdrawalWaiver,
        ...(confirm ? { confirmChange: true, expectedAmount: preview?.amountDueMinor } : {}),
      });
    start
      .then((res) => {
        if (seq !== seqRef.current) return;
        confirmingRef.current = false;
        reportQuote(res);
        if (res.needsConfirm) { setPreview(res); setState({ awaitingConfirm: true }); return; }
        setState({ ...res });
      })
      .catch((e) => {
        if (seq !== seqRef.current) return;
        confirmingRef.current = false;
        startedRef.current = false; // allow a retry after a failure
        const code = e.response?.data?.code;
        if (code === 'PLAN_CHANGE_AMOUNT_CHANGED') {
          // The price moved since the quote: show the new one, ask again.
          const data = e.response.data;
          const next = { ...preview, change: true, amountDue: data.amountDue ?? preview?.amountDue, amountDueMinor: data.amountDueMinor ?? preview?.amountDueMinor, currency: data.currency || preview?.currency };
          setPreview(next);
          reportQuote(next);
          startedRef.current = true;
          setState({ awaitingConfirm: true, amountChanged: true });
          return;
        }
        if (code === 'ADDRESS_REQUIRED') {
          startedRef.current = true;
          setState({ addressRequired: true });
          return;
        }
        if (code === 'WITHDRAWAL_WAIVER_REQUIRED') {
          setWaiverAsked(true);
          setWaived(false);
          // Ticking it re-runs the start (for a plan change: a fresh quote).
          setState(confirmFirst && preview ? { awaitingConfirm: true } : { awaitingWaiver: true });
          return;
        }
        setState({ error: billingErrorText(e, t) });
      });
  };

  // Mark started, show loading, start (see startedRef).
  const startNow = (billingAddress, opts) => {
    startedRef.current = true;
    setState({ loading: true });
    begin(billingAddress, opts);
  };

  // After a failed start: back to the step before it. The waiver tick is
  // cleared so the member re-ticks it (ticking starts the checkout again).
  const retry = () => {
    if (confirmFirst && (preview || !previewChange)) { startedRef.current = true; setState({ awaitingConfirm: true }); return; }
    if (needsWaiver && !confirmFirst) { startedRef.current = false; setWaived(false); setState({ awaitingWaiver: true }); return; }
    startNow();
  };

  // Settled without a card step (a plan change charged to the card on file,
  // or nothing due) — the backend already applied it; just finish the flow.
  useEffect(() => {
    if (!successFired.current && state.mode === 'none' && !state.clientSecret && !state.error) {
      successFired.current = true;
      onSuccessRef.current({ kind: state.change ? 'planChange' : 'subscription', completed: true });
    }
  }, [state]);

  const stripeLocale = stripeLocaleFor(t('dateFormat.locale'));
  const options = useMemo(
    () => (state.clientSecret ? { clientSecret: state.clientSecret, appearance, locale: stripeLocale } : null),
    [state.clientSecret, stripeLocale]
  );

  // The tick is locked once the checkout has started: the server already
  // recorded it with the subscription or purchase.
  const waiverBox = needsWaiver && (
    <label className="checkout-waiver">
      <input
        type="checkbox"
        checked={waived}
        disabled={!state.awaitingWaiver && !state.awaitingConfirm}
        onChange={(e) => setWaived(e.target.checked)}
      />
      <span>{t(extraItem ? 'premium.euWithdrawalExtra' : (confirmFirst || state.change) ? 'premium.euWithdrawalChange' : 'premium.euWithdrawal')}</span>
    </label>
  );

  let content;
  if (state.awaitingConfirm) {
    content = (
      <>
        {state.amountChanged && <p className="m-0 mt-4 text-sm text-infrared">{t('premium.errAmountChanged')}</p>}
        <button
          type="button"
          className="btn btn-primary btn-full mt-4"
          disabled={!ready || (previewChange && !preview)}
          onClick={() => {
            if (confirmingRef.current) return;
            confirmingRef.current = true;
            startNow(undefined, { confirm: previewChange });
          }}
        >
          {t('premium.confirmChange')}
        </button>
      </>
    );
  } else if (state.awaitingWaiver) {
    content = <p className="py-4 text-center text-sm text-white/50">{t('premium.waiverFirst')}</p>;
  } else if (state.loading) content = <p className="py-6 text-center text-sm text-white/50">{t('common.loading')}</p>;
  else if (state.error) {
    content = (
      <div className="py-4 text-center">
        <p className="m-0 text-sm text-infrared">{state.error}</p>
        <button type="button" className="btn btn-outline mt-4" onClick={retry}>{t('common.retry')}</button>
      </div>
    );
  }
  else if (state.addressRequired) {
    content = (
      <Elements stripe={stripePromise} options={{ appearance, locale: stripeLocale }}>
        <AddressStep
          t={t}
          onContinue={(address) => startNow(address)}
        />
      </Elements>
    );
  } else if (state.mode === 'none') content = <p className="py-6 text-center text-sm text-white/50">{t('premium.processing')}</p>;
  else if (!options) content = <p className="py-6 text-center text-sm text-white/50">{t('premium.notConfigured')}</p>;
  else {
    content = (
      <Elements stripe={stripePromise} options={options}>
        <PaymentForm
          mode={state.mode}
          clientSecret={state.clientSecret}
          subscriptionId={state.subscriptionId}
          paymentIntentId={state.paymentIntentId}
          profileId={profileId}
          coupon={state.coupon}
          amountDue={state.amountDue}
          currency={state.currency}
          firstCharge={firstChargeText(t, state)}
          cta={extraItem && state.amountDue != null ? t('premium.payNow', { price: formatMoney(state.amountDue, state.currency) }) : undefined}
          onSuccess={onSuccess}
        />
      </Elements>
    );
  }

  return <>{waiverBox}{content}</>;
};

export default StripeCheckout;
