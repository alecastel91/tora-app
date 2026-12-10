// Before a feature first sends a member's words to an outside AI service, say
// what goes where and ask once (the phone's App Store 5.1.2 notice, mirrored).
// Remembered per account on this browser; Cancel asks again next time.
import { appConfirm } from './dialogs';
import apiService from '../services/api';

const key = (feature, accountId) => `tora:ai-consent:${feature}:${accountId || ''}`;

// A second call while the notice is open shares its answer instead of queueing another notice.
const asking = {};

/**
 * true when the member agreed (now or before); false when they cancelled.
 * `rememberNo`: a Cancel is kept too (a feature that still works without AI,
 * like Translate, would otherwise ask on every tap).
 */
export function ensureAiConsent(feature, t, accountId, { rememberNo = false } = {}) {
  const k = key(feature, accountId);
  try {
    const saved = localStorage.getItem(k);
    if (saved === '1') return Promise.resolve(true);
    if (rememberNo && saved === '0') return Promise.resolve(false);
  } catch { /* storage unavailable: ask */ }
  if (!asking[k]) {
    // The notice does not take focus: the search field would keep it, so a second
    // Enter would run the search twice and typing would change a sentence already sent.
    try { document.activeElement?.blur?.(); } catch { /* no DOM */ }
    asking[k] = appConfirm(t(`aiConsent.${feature}`), { title: t('aiConsent.title'), confirmLabel: t('aiConsent.continue') })
      .then((ok) => {
        if (ok || rememberNo) { try { localStorage.setItem(k, ok ? '1' : '0'); } catch { /* asked again next time */ } }
        return ok;
      })
      .finally(() => { delete asking[k]; });
  }
  return asking[k];
}

/**
 * Calendar recognition keeps its consent on the server, per account (the
 * phone asks the same account once): ask, and record a Continue there.
 * `messageKey` = the notice text (the import's says Cancel still connects).
 * true when agreed; false when cancelled. A failed record throws.
 */
export async function ensureCalendarAiConsent(profileId, t, messageKey = 'aiConsent.calendar') {
  try { document.activeElement?.blur?.(); } catch { /* no DOM */ }
  const ok = await appConfirm(t(messageKey), { title: t('aiConsent.title'), confirmLabel: t('aiConsent.continue') });
  if (!ok) return false;
  await apiService.recordCalendarAiConsent(profileId);
  return true;
}

/** The stored answer for `feature`: true, false, or null (never asked). */
export function aiConsentState(feature, accountId) {
  try { const v = localStorage.getItem(key(feature, accountId)); return v === '1' ? true : v === '0' ? false : null; } catch { return null; }
}

/** Change the answer from Settings (either way, any time). */
export function setAiConsent(feature, accountId, on) {
  try { localStorage.setItem(key(feature, accountId), on ? '1' : '0'); } catch { /* not stored: asked again */ }
}

/**
 * Translate a chat message or a bio into `language`: with Claude (TORA's
 * translation guidelines) once the member agreed to Anthropic, else with the
 * standard service. Asked once per account on this browser; Settings changes it.
 */
export async function translateWithConsent(text, language, t, accountId) {
  // No account id yet: never a consent shared by every account on this browser.
  const ai = !!accountId && await ensureAiConsent('translate', t, accountId, { rememberNo: true });
  return apiService.translateMessage(text, language, { ai });
}
