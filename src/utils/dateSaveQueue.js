/**
 * Per-tap saving of a profile's open dates (PATCH available-dates). A save
 * sends only the days added or removed since the last save, never the whole
 * set, so a day an imported calendar closed meanwhile is not opened again.
 * Each save is its own change: one that fails is undone on its own, on the
 * days nothing later has touched, and the taps made after it stand.
 *
 * Pure state, no React: the screen passes in what is selected now and puts
 * the returned set on screen.
 */
export function createDateSaveQueue(initial) {
  let saved = new Set(initial || []); // the open dates as the server last had them
  let inflight = []; // [{ add, remove }] sent, not answered yet
  let sentSeq = 0;
  let answeredSeq = 0;

  // Days a later save or a tap not saved yet decides: an answer leaves them alone.
  const laterDays = (selected) => {
    const later = new Set(inflight.flatMap((d) => [...d.add, ...d.remove]));
    for (const d of selected) if (!saved.has(d)) later.add(d);
    for (const d of saved) if (!selected.has(d)) later.add(d);
    return later;
  };
  const settle = (entry) => { inflight = inflight.filter((d) => d !== entry.delta); };

  return {
    get saved() { return saved; },
    seed(list) { saved = new Set(list || []); },
    /** Another profile's calendar: a new baseline, and the old saves in flight no longer count. */
    reset(list) { saved = new Set(list || []); inflight = []; },

    /** The change to send for `dates`, or null when nothing changed. */
    begin(dates) {
      const sent = new Set(dates);
      const delta = { add: [...sent].filter((d) => !saved.has(d)), remove: [...saved].filter((d) => !sent.has(d)) };
      if (!delta.add.length && !delta.remove.length) return null;
      saved = sent;
      inflight = [...inflight, delta];
      return { delta, seq: ++sentSeq };
    },

    /** All that is not answered yet as one change (the last word on each day), or null. */
    pending() {
      const open = new Map();
      for (const { add, remove } of inflight) { for (const d of remove) open.set(d, false); for (const d of add) open.set(d, true); }
      const days = [...open.keys()];
      return days.length ? { add: days.filter((d) => open.get(d)), remove: days.filter((d) => !open.get(d)) } : null;
    },

    /**
     * The server answered with its whole set. Returns the set to show: the
     * server's, with the saves still in flight and the unsaved taps on top,
     * or null when an older request answered after a newer one (skip it).
     */
    succeed(entry, serverDates, selected) {
      settle(entry);
      if (entry.seq < answeredSeq) return null;
      answeredSeq = entry.seq;
      const later = laterDays(selected);
      const apply = (set) => {
        const next = new Set(serverDates || []);
        for (const d of later) { if (set.has(d)) next.add(d); else next.delete(d); }
        return next;
      };
      saved = apply(saved);
      return apply(selected);
    },

    /** The save failed: undo its change on untouched days; returns the set to show. */
    fail(entry, selected) {
      settle(entry);
      const later = laterDays(selected);
      const undo = (set) => {
        const next = new Set(set);
        for (const d of entry.delta.add) if (!later.has(d)) next.delete(d);
        for (const d of entry.delta.remove) if (!later.has(d)) next.add(d);
        return next;
      };
      saved = undo(saved);
      return undo(selected);
    },
  };
}

// Saves go one at a time, so closing the app right after a few taps would lose
// the ones still waiting. What is not answered yet stays on this device and is
// sent when that calendar next opens, unless it is too old to still be meant.
const UNSAVED_FOR = 10 * 60 * 1000;
const unsavedKey = (profileId) => `tora:unsaved-dates:${profileId}`;

export function keepUnsaved(profileId, change) {
  try {
    if (change) localStorage.setItem(unsavedKey(profileId), JSON.stringify({ at: Date.now(), change }));
    else localStorage.removeItem(unsavedKey(profileId));
  } catch { /* storage full or off: nothing kept */ }
}

/** What is kept, once, as { at, change }, or null. */
export function takeUnsaved(profileId) {
  try {
    const kept = JSON.parse(localStorage.getItem(unsavedKey(profileId)));
    localStorage.removeItem(unsavedKey(profileId));
    return kept && Date.now() - kept.at < UNSAVED_FOR ? kept : null;
  } catch { return null; }
}

// Requests not answered yet, per profile, in the order they were asked for:
// a calendar closed and opened again waits its turn behind its own older taps.
const lines = new Map(); // profileId → [{ change, done }]

/** Send `change` once every earlier one of this profile is answered. → send()'s own result. */
export function sendInOrder(profileId, change, send) {
  const line = lines.get(profileId) || [];
  lines.set(profileId, line);
  const sent = Promise.resolve(line.at(-1)?.done).then(send);
  const entry = { change };
  entry.done = sent.catch(() => {}).then(() => {
    line.splice(line.indexOf(entry), 1);
    if (!line.length) lines.delete(profileId);
  });
  line.push(entry);
  return sent;
}

/** Resolves when all that was asked for so far is answered; null when nothing waits. */
export const waitingSends = (profileId) => lines.get(profileId)?.at(-1)?.done || null;

const without = (days, others) => days.filter((d) => !others.includes(d));

/**
 * A change was saved after its calendar left the screen: only the rest stays
 * kept, with the days a request still waiting is about to decide.
 */
export function settleUnsaved(profileId, change) {
  const kept = takeUnsaved(profileId);
  if (!kept) return;
  const line = lines.get(profileId) || [];
  const later = line.slice(line.findIndex((e) => e.change === change) + 1).flatMap((e) => [...e.change.add, ...e.change.remove]);
  const rest = {
    add: without(kept.change.add, without(change.add, later)),
    remove: without(kept.change.remove, without(change.remove, later)),
  };
  if (rest.add.length || rest.remove.length) putBackUnsaved(profileId, { ...kept, change: rest });
}

/** Keep again what takeUnsaved gave, as old as it was; days kept meanwhile have the last word. */
export function putBackUnsaved(profileId, { at, change }) {
  const { add, remove } = takeUnsaved(profileId)?.change || { add: [], remove: [] };
  const newer = [...add, ...remove];
  try {
    localStorage.setItem(unsavedKey(profileId), JSON.stringify({
      at, change: { add: [...without(change.add, newer), ...add], remove: [...without(change.remove, newer), ...remove] },
    }));
  } catch { /* storage full or off: nothing kept */ }
}
