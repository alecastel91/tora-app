import { formatTimestamp } from './dates';

// The identity gate answers with 403 { code: 'VERIFICATION_REQUIRED' }, and
// api.js turns that into a global `tora:verification-required` event which
// opens the verification screen. A call site that ALSO shows its own generic
// "failed" alert therefore says the wrong thing twice: the user sees "Failed
// to like profile. Please try again." — which is untrue, retrying will never
// work — on top of the screen that explains the real reason.
export function isVerificationGate(error) {
  return error?.response?.data?.code === 'VERIFICATION_REQUIRED';
}

// A message or document the server refused because the two are not (or no
// longer) connected and share no live booking: 403 { code: 'NOT_CONNECTED' }.
// Retrying cannot work, so the chat says why instead of "try again".
export function isNotConnected(error) {
  return error?.response?.data?.code === 'NOT_CONNECTED';
}

// A free member out of monthly connections: the details LimitReachedModal shows, else null.
export function connectionLimitOf(error) {
  const data = error?.response?.data;
  return error?.response?.status === 403 && data?.error === 'CONNECTION_LIMIT_EXCEEDED'
    ? { limit: data.limit, tier: data.tier }
    : null;
}

// A Fill with Claude plan limit (server: utils/fillAllowance.js) → { scope: 'free'|'day'|'month', limit }, else null.
export function fillLimitOf(error) {
  const data = error?.response?.data;
  return data?.code === 'FILL_LIMIT' ? { scope: data.scope, limit: data.limit } : null;
}

// Why a connection request was refused, in the member's language: the
// 90-day wait after a decline names the date; anything else is the screen's
// own "try again" (fallbackKey).
export function requestFailureText(error, t, fallbackKey = 'search.failedToSendRequest') {
  const data = error?.response?.data;
  if (data?.code === 'REQUEST_COOLDOWN' && data.retryAt) {
    return t('search.requestCooldown', { date: formatTimestamp(data.retryAt, t('dateFormat.locale'), { hour: undefined, minute: undefined }) });
  }
  return t(fallbackKey);
}
