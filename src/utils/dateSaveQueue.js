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
