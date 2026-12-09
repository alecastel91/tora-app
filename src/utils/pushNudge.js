// When the notifications soft-ask card comes back (web PushNudge + mobile).
// - 'ready' (never asked): "Not now" brings it back after 14 days, 3 "Not now" in all.
// - 'denied' (blocked on the device): a "turn them on in Settings" card, first
//   30 days after we first saw the block, then 30 days after each "Not now", 2 in all.
// Pure: the caller reads/writes the log (localStorage) and passes `now`.

export const PUSH_NUDGE_KEY = 'tora-push-nudge';
export const LEGACY_DISMISS_KEY = 'tora-push-nudge-dismissed';

const DAY = 86400000;
const RULES = {
  ask: { wait: 14 * DAY, max: 3 },
  blocked: { wait: 30 * DAY, max: 2 },
};

/** Parses the stored log; the old one-shot flag counts as one "Not now" made `now`. */
export function parseNudgeLog(raw, legacyDismissed, now) {
  try {
    const log = raw ? JSON.parse(raw) : null;
    if (log && typeof log === 'object') return log;
  } catch { /* corrupt → start over */ }
  return legacyDismissed ? { ask: { n: 1, at: now } } : {};
}

/** Remembers when a block was first seen (the 30-day wait starts there);
 *  forgets it once unblocked, so a later block waits its own 30 days. */
export function noteState(state, log, now) {
  if (state !== 'denied') {
    if (!log.blocked?.since) return log;
    const { since, ...blocked } = log.blocked;
    return { ...log, blocked };
  }
  if (log.blocked?.since) return log;
  return { ...log, blocked: { n: 0, ...log.blocked, since: now } };
}

/** 'ask' | 'blocked' | null — which card to show for this push state. */
export function nudgeToShow(state, log, now) {
  if (log.done) return null;
  const kind = state === 'ready' ? 'ask' : state === 'denied' ? 'blocked' : null;
  if (!kind) return null;
  const { wait, max } = RULES[kind];
  const entry = log[kind] || {};
  const n = entry.n || 0;
  if (n >= max) return null;
  // A block always waits from its own start, even after earlier "Not now"s.
  const from = kind === 'blocked' ? (entry.since == null ? null : Math.max(entry.since, entry.at || 0)) : n > 0 ? entry.at : null;
  if (from == null) return kind === 'ask' ? kind : null;
  return now - from >= wait ? kind : null;
}

/** Log after "Not now" on the `kind` card. */
export function afterDismiss(kind, log, now) {
  return { ...log, [kind]: { ...log[kind], n: (log[kind]?.n || 0) + 1, at: now } };
}

/** Log once notifications are on: no card ever again on this device. */
export const afterEnabled = (log) => ({ ...log, done: true });
