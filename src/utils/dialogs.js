// Imperative, promise-based replacements for the native window.alert /
// window.confirm popups (which render OS-white and ignore the app theme).
// <AppDialogHost/> registers itself here; call sites just import appAlert /
// appConfirm. Falls back to the native dialogs if the host isn't mounted.

let pushDialog = null;

export function registerDialogHost(fn) {
  pushDialog = fn;
  return () => {
    if (pushDialog === fn) pushDialog = null;
  };
}

// Alerts on screen, by text: the same alert raised twice (a double tap whose
// two calls both succeed) shows once.
const openAlerts = new Map();

/** Styled alert. Resolves when dismissed. */
export function appAlert(message, opts = {}) {
  if (!pushDialog) {
    window.alert(message);
    return Promise.resolve();
  }
  const key = `${opts.title || ''}\n${message}`;
  if (openAlerts.has(key)) return openAlerts.get(key);
  const shown = Promise.resolve(pushDialog({ type: 'alert', message, ...opts })).finally(() => openAlerts.delete(key));
  openAlerts.set(key, shown);
  return shown;
}

/**
 * Styled confirm. Resolves true/false.
 * opts: { title, confirmLabel, cancelLabel, danger }
 */
export function appConfirm(message, opts = {}) {
  if (!pushDialog) {
    return Promise.resolve(window.confirm(message));
  }
  return pushDialog({ type: 'confirm', message, ...opts });
}

/**
 * Copy text to the clipboard. Resolves true when it worked; when the
 * clipboard is unavailable (http dev host, old WebView) shows the text in an
 * alert so it can still be copied by hand.
 */
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { appAlert(text); return false; }
}
