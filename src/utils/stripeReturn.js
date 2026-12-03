// Coming back from a bank's 3-D Secure page. Stripe only redirects when the
// bank insists; it lands on return_url (marked ?stripe_return=1) with
// ?payment_intent= / ?setup_intent= and redirect_status. The checkout that
// started it is gone by then, so it leaves its context in sessionStorage.
// That context is only a hint: what the member is told depends on what
// /billing/refresh answers for the intent in the URL, so a crafted link
// cannot make the app say a payment went through.

const KEY = 'tora:stripe-pending';
const PARAMS = [
  'payment_intent', 'payment_intent_client_secret',
  'setup_intent', 'setup_intent_client_secret',
  'redirect_status', 'stripe_return',
];

/** The intent id inside a Stripe client secret ('pi_123_secret_abc' → 'pi_123'). */
export const intentIdOf = (clientSecret) => (clientSecret ? String(clientSecret).split('_secret_')[0] : null);

/** Remember the checkout about to confirm ({ intentId, profileId, subscriptionId }). */
export function rememberPendingCheckout(ctx) {
  try { sessionStorage.setItem(KEY, JSON.stringify(ctx)); } catch { /* private mode: the URL's intent id is enough */ }
}

export function forgetPendingCheckout() {
  try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
}

/** The return_url for confirmPayment/confirmSetup: this page, marked. */
export const stripeReturnUrl = () => `${window.location.origin}${window.location.pathname}?stripe_return=1`;

/**
 * The 3-D Secure return in this URL, else null:
 * { intentId, isSetup, status, pending }. pending is the remembered checkout,
 * only when it belongs to the same intent.
 */
export function readStripeReturn(search = window.location.search) {
  const params = new URLSearchParams(search);
  if (params.get('stripe_return') !== '1') return null;
  const pi = params.get('payment_intent');
  const si = params.get('setup_intent');
  if (!pi && !si) return null;
  const intentId = pi || si;
  let pending = null;
  try { pending = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { /* ignore */ }
  return { intentId, isSetup: !pi, status: params.get('redirect_status'), pending: pending?.intentId === intentId ? pending : null };
}

/** Drop Stripe's parameters so a reload doesn't replay the return. */
export function stripStripeReturn() {
  const params = new URLSearchParams(window.location.search);
  if (!PARAMS.some((p) => params.has(p))) return;
  PARAMS.forEach((p) => params.delete(p));
  const qs = params.toString();
  window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : ''));
  forgetPendingCheckout();
}

// Read and stripped once, when this module first loads (logged in or not, so
// a reload never replays it). Module scope because the app's first render
// runs twice under StrictMode: a read during render would find the URL
// already stripped.
let atBoot = readStripeReturn();
stripStripeReturn();

/** The 3-D Secure return found at load, the first time it is asked for; null after. */
export function consumeStripeReturnOnce() {
  const ret = atBoot;
  atBoot = null;
  return ret;
}
