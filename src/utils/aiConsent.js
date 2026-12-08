// Before a feature first sends a member's words to an outside AI service, say
// what goes where and ask once (the phone's App Store 5.1.2 notice, mirrored).
// Remembered per account on this browser; Cancel asks again next time.
import { appConfirm } from './dialogs';

const key = (feature, accountId) => `tora:ai-consent:${feature}:${accountId || ''}`;

// A second call while the notice is open shares its answer instead of queueing another notice.
const asking = {};

/** true when the member agreed (now or before); false when they cancelled. */
export function ensureAiConsent(feature, t, accountId) {
  const k = key(feature, accountId);
  try { if (localStorage.getItem(k) === '1') return Promise.resolve(true); } catch { /* storage unavailable: ask */ }
  if (!asking[k]) {
    // The notice does not take focus: the search field would keep it, so a second
    // Enter would run the search twice and typing would change a sentence already sent.
    try { document.activeElement?.blur?.(); } catch { /* no DOM */ }
    asking[k] = appConfirm(t(`aiConsent.${feature}`), { title: t('aiConsent.title'), confirmLabel: t('aiConsent.continue') })
      .then((ok) => { if (ok) { try { localStorage.setItem(k, '1'); } catch { /* asked again next time */ } } return ok; })
      .finally(() => { delete asking[k]; });
  }
  return asking[k];
}
