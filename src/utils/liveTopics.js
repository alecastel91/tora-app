const RETRY_MS = [5000, 15000, 60000];

/**
 * Live channels, shared by every screen listening to one. Listeners are
 * counted: the channel opens for the first and closes a moment after the last
 * leaves, so a screen that remounts straight away (tab switch, StrictMode)
 * keeps the live channel instead of a closing one.
 *
 * Each channel carries one event. Its topic is private and comes from the server: `getTopics(names)`
 * resolves to { name: topic }, without the names this account may not hear.
 * A failed request is tried again while someone listens; a refusal is not.
 */
export function createLiveTopics({ getTopics, openChannel, beforeEvent = () => {}, closeAfterMs = 3000, retryMs = RETRY_MS }) {
  const entries = new Map(); // name -> { event, handlers, close, closeTimer, retryTimer, asking }
  let asked = null; // names of this tick, sent as one request

  const topicOf = (name) => {
    if (!asked) {
      const names = new Set();
      const reply = new Promise((resolve) => { setTimeout(resolve, 0); }).then(() => { asked = null; return getTopics([...names]); });
      asked = { names, reply };
    }
    asked.names.add(name);
    return asked.reply.then((topics) => topics?.[name]);
  };

  const emit = (entry, payload) => {
    beforeEvent();
    for (const fn of [...entry.handlers]) fn(payload);
  };

  async function open(name, entry, attempt = 0) {
    const gone = () => entries.get(name) !== entry;
    entry.asking = true;
    entry.retryTimer = null;
    try {
      const topic = await topicOf(name);
      if (gone() || !topic) return;
      entry.close = openChannel(topic, entry.event, (payload) => emit(entry, payload));
      // Signals sent while it could not open were missed: catch up.
      if (attempt > 0) emit(entry, {});
    } catch (err) {
      const status = err?.response?.status;
      const refused = status >= 400 && status < 500 && status !== 429;
      if (gone() || refused) return;
      entry.retryTimer = setTimeout(() => open(name, entry, attempt + 1), retryMs[Math.min(attempt, retryMs.length - 1)]);
    } finally {
      entry.asking = false;
    }
  }

  function listen(name, event, handler) {
    let entry = entries.get(name);
    if (!entry) {
      entry = { event, handlers: new Set() };
      entries.set(name, entry);
    }
    clearTimeout(entry.closeTimer);
    entry.handlers.add(handler);
    if (!entry.close && !entry.asking && !entry.retryTimer) open(name, entry);

    return () => {
      entry.handlers.delete(handler);
      if (entry.handlers.size) return;
      clearTimeout(entry.closeTimer);
      entry.closeTimer = setTimeout(() => {
        if (entry.handlers.size || entries.get(name) !== entry) return;
        entries.delete(name);
        clearTimeout(entry.retryTimer);
        entry.close?.();
      }, closeAfterMs);
    };
  }

  return { listen };
}
