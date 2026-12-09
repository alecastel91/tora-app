import React, { useEffect, useState } from 'react';
import { useLanguage } from '../../contexts/LanguageContext';
import { getPushState, enablePush } from '../../services/push';
import { PUSH_NUDGE_KEY, LEGACY_DISMISS_KEY, parseNudgeLog, noteState, nudgeToShow, afterDismiss, afterEnabled } from '../../utils/pushNudge';

const readLog = () => {
  try { return parseNudgeLog(localStorage.getItem(PUSH_NUDGE_KEY), localStorage.getItem(LEGACY_DISMISS_KEY), Date.now()); } catch { return {}; }
};
const writeLog = (log) => { try { localStorage.setItem(PUSH_NUDGE_KEY, JSON.stringify(log)); } catch { /* private mode */ } };

/**
 * Soft-ask card for notifications: never fires the native permission prompt
 * without a tap. 'ask' where push can be enabled ('ready'); 'blocked' where the
 * browser blocks it — both come back on the schedule in utils/pushNudge. While
 * still uninstalled on iOS, Settings → TORA App owns the Add-to-Home-Screen
 * education instead.
 */
const PushNudge = () => {
  const { t } = useLanguage();
  const [kind, setKind] = useState(null); // null = checking / hidden

  useEffect(() => {
    let alive = true;
    getPushState().then((s) => {
      // Always stored: a log migrated from the old flag must keep its date.
      const log = noteState(s, readLog(), Date.now());
      writeLog(log);
      if (alive) setKind(nudgeToShow(s, log, Date.now()));
    });
    // Enabling from Settings must also retire the card.
    const onPushState = (e) => {
      if (e.detail?.state === 'subscribed') {
        writeLog(afterEnabled(readLog()));
        setKind(null);
      }
    };
    window.addEventListener('tora:push-state', onPushState);
    return () => { alive = false; window.removeEventListener('tora:push-state', onPushState); };
  }, []);

  if (!kind) return null;

  const dismiss = () => { writeLog(afterDismiss(kind, readLog(), Date.now())); setKind(null); };

  const enable = async () => {
    try {
      const next = await enablePush();
      if (next === 'subscribed') { writeLog(afterEnabled(readLog())); setKind(null); return; }
      // Blocked at the native prompt: its own (slower) schedule starts now.
      if (next === 'denied') { writeLog(noteState('denied', readLog(), Date.now())); setKind(null); return; }
    } catch { /* fall through */ }
    dismiss(); // closed the native prompt without answering: same as "Not now"
  };

  const blocked = kind === 'blocked';
  return (
    <div className="mx-4 mt-4 mb-3 rounded-xl border border-white/10 bg-white/[0.04] p-4">
      <p className="m-0 text-sm font-semibold text-white">{t(blocked ? 'push.blockedTitle' : 'push.title')}</p>
      <p className="m-0 mt-1 text-xs leading-relaxed text-white/60">
        {t(blocked ? 'push.blockedBodyWeb' : 'push.body')}
      </p>
      <div className="mt-3 flex gap-2">
        {!blocked && (
          <button type="button" className="btn btn-primary btn-sm" onClick={enable}>
            {t('push.enable')}
          </button>
        )}
        <button type="button" className="btn btn-secondary btn-sm" onClick={dismiss}>
          {t('push.later')}
        </button>
      </div>
    </div>
  );
};

export default PushNudge;
