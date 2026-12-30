/**
 * What to do when the server refuses a session token. Signing out drops the
 * token every tab shares, so only when it is really the one refused:
 *   'ignore'  the answer is to a call made before this tab got a newer token
 *   'reload'  another tab holds a newer one (a password change signs the
 *             others out): start again with that
 *   'signOut' the session is over
 */
export function onRefusedToken({ sent, held, stored }) {
  if (sent && held && sent !== held) return 'ignore';
  return stored && stored !== held ? 'reload' : 'signOut';
}
