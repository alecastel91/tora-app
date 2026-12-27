/**
 * Client-side web push. The permission prompt is only ever triggered from an
 * explicit user tap (the soft-ask card or the Settings toggle) — never on
 * load. On iOS, push only exists for the INSTALLED app (Add to Home Screen,
 * iOS 16.4+), so the UI shows install guidance instead of a broken prompt.
 */
import apiService from './api';

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

/**
 * One of: 'unsupported' | 'ios-needs-install' | 'denied' | 'subscribed' | 'ready'
 * 'ready' = supported, permission not denied, not yet subscribed → show the ask.
 */
export async function getPushState() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return isIos() && !isStandalone() ? 'ios-needs-install' : 'unsupported';
  }
  if (isIos() && !isStandalone()) return 'ios-needs-install';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) return 'subscribed';
  } catch { /* no active SW yet */ }
  return 'ready';
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/** Must be called from a user gesture. Returns the new state. */
export async function enablePush() {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'ready';
  return subscribeBrowser();
}

async function subscribeBrowser() {
  const session = apiService.token;
  const { key } = await apiService.getVapidPublicKey();
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(key),
  });
  // Signed out while the browser was answering: nobody to subscribe any more.
  if (apiService.token !== session) { await sub.unsubscribe().catch(() => {}); return 'ready'; }
  await apiService.subscribePush(sub.toJSON());
  write(RESUME_KEY, null);
  // Let other surfaces (the soft-ask card) react without polling.
  window.dispatchEvent(new CustomEvent('tora:push-state', { detail: { state: 'subscribed' } }));
  return 'subscribed';
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await apiService.unsubscribePush(sub.endpoint).catch(() => {});
    await sub.unsubscribe();
  }
  write(RESUME_KEY, null);
  return 'ready';
}

// Push was on when the session ended: the next sign-in here to the SAME account
// turns it back on. Whoever else signs in on this browser never asked for it.
// Switched off in Settings there is no subscription to release, so no mark.
const RESUME_KEY = 'tora-push-resume'; // the account to resume for
const ACCOUNT_KEY = 'tora-push-account'; // the account signed in now (kept: a session can expire while the app is closed)
const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); } catch { /* storage blocked */ } };

let releasing = Promise.resolve(); // the sign-out still letting go of its subscription

// The browser's current subscription, without waiting on serviceWorker.ready
// (which never settles when no worker is registered, e.g. local dev).
async function currentSubscription() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return (await reg?.pushManager?.getSubscription()) || null;
  } catch {
    return null;
  }
}

/**
 * Unbind this browser from the signed-in account, so the account stops
 * pushing here after sign-out or deletion. Call it while the token is still
 * set (the server only removes the caller's own subscription). With
 * keepBrowser the browser subscription survives, so rebindPush() can undo
 * the release if the action that needed it fails. server: false skips the
 * server call (already released, or the token is no longer accepted).
 * Never throws.
 */
export function releasePush(opts) {
  releasing = release(opts);
  return releasing;
}
async function release({ keepBrowser = false, server = true } = {}) {
  const sub = await currentSubscription();
  if (!sub) return;
  if (!keepBrowser) write(RESUME_KEY, read(ACCOUNT_KEY));
  if (server && apiService.token) await apiService.unsubscribePush(sub.endpoint).catch(() => {});
  if (!keepBrowser) await sub.unsubscribe().catch(() => {});
}

/**
 * After a sign-in: push back on where signing out had stopped it. No prompt,
 * only with the browser's permission still granted. A failure keeps the mark
 * for the next sign-in. Never throws.
 */
export async function resumePush(accountId) {
  await releasing.catch(() => {});
  write(ACCOUNT_KEY, accountId);
  if (read(RESUME_KEY) !== accountId || !apiService.token || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { await subscribeBrowser(); } catch { /* next sign-in */ }
}

/** Re-attach the browser's existing subscription to the signed-in account. Never throws. */
export async function rebindPush() {
  const sub = await currentSubscription();
  if (sub && apiService.token) await apiService.subscribePush(sub.toJSON()).catch(() => {});
}
