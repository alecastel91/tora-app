// Translated text for a failed auth call (login, signup, password reset,
// change password, account deletion). The server answers in English and
// api.js always sets err.message, so `err.message || t(...)` showed English
// to everyone. Map by what went wrong instead.
//
// api.login throws a bare Error (no err.response), so its cases are read
// from the server's text; every other call carries err.response.status.

/**
 * fetch never reached the server (browsers throw a TypeError: "Failed to fetch",
 * "Load failed", "NetworkError…"; older iOS WebKit names the cause, "The network
 * connection was lost.", "The Internet connection appears to be offline.").
 * Only the message tells it apart: an app bug in a try block is a TypeError too
 * ("x is undefined"), and is not the connection.
 */
export const isNetworkError = (err) =>
  !err?.response && (
    (typeof navigator !== 'undefined' && navigator.onLine === false)
    || /failed to fetch|load failed|network ?error|network request failed|network connection was lost|internet connection appears to be offline|could not connect to the server|timed? ?out|aborted/i.test(String(err?.message || ''))
  );

// Signup's 400s say what is wrong with the code or the email (server:
// routes/auth.js errorMap); each has its own translated line.
const SIGNUP_REASONS = [
  [/invitation code is required/i, 'auth.invitationCodeRequired'],
  [/already been used|has expired/i, 'signup.codeUsedOrExpired'],
  [/different email/i, 'signup.codeOtherEmail'],
  [/account already exists/i, 'signup.emailTaken'],
  [/invalid invitation code/i, 'signup.invalidCode'],
];

/**
 * @param {Error} err  the thrown error
 * @param {Function} t  translate
 * @param {object} o
 *   fallbackKey       shown when nothing more specific applies
 *   wrongPasswordKey  shown on 401 / "invalid email or password" / "password is incorrect"
 *   signup            map signup's specific 400 reasons
 */
export function authErrorText(err, t, { fallbackKey = 'auth.somethingWentWrong', wrongPasswordKey = null, signup = false } = {}) {
  if (isNetworkError(err)) return t('auth.checkConnection');
  const status = err?.response?.status;
  const text = String(err?.response?.data?.error || err?.message || '');
  if (status === 429 || /too many/i.test(text)) return t('auth.tooManyAttempts');
  if (wrongPasswordKey && (status === 401 || /invalid email or password|password is incorrect/i.test(text))) return t(wrongPasswordKey);
  if (signup) {
    const hit = SIGNUP_REASONS.find(([re]) => re.test(text));
    if (hit) return t(hit[1]);
  }
  return t(fallbackKey);
}
