import React, { useState } from 'react';
import apiService from '../../services/api';
import { useLanguage } from '../../contexts/LanguageContext';
import useBusyAction from '../../hooks/useBusyAction';
import { ensureCalendarAiConsent } from '../../utils/aiConsent';
import { calendarImportErrorKey } from '../../utils/errors';
import { appConfirm } from '../../utils/dialogs';

/**
 * Imported calendars, on the "Calendar link & sync" page: paste the private
 * .ics address of a personal calendar (Google / Apple / Outlook) and its
 * events appear on the TORA calendar as they are — owner-only. Up to three.
 *
 * `settings` is the `{ data, reload }` from useCalendarSettings, owned by the
 * screen; `onChanged` fires after any change so the grid re-reads its events.
 */
const CalendarImportsCard = ({ profileId, settings, onChanged }) => {
  const { t } = useLanguage();
  const [busy, run] = useBusyAction(async () => { await settings.reload(); if (onChanged) onChanged(); });
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');

  const data = settings.data;
  if (!profileId || !data) return null;

  // On a plan with recognition, Claude reads the events once connected: the
  // account agrees first (once). Cancel still connects, and nothing is sent.
  const connect = () => run(async () => {
    // A failed record still connects: recognition simply asks again next time.
    if (data.yearly && !data.aiConsent) await ensureCalendarAiConsent(profileId, t, 'aiConsent.calendarImport').catch(() => false);
    await apiService.addCalendarImport(profileId, url.trim(), label.trim());
    setUrl(''); setLabel('');
  }, { toast: 'calendarSync.connected' });

  // Consent given: say so, and let the account take it back (asked again on the next recognition).
  const stopAi = async () => {
    if (busy) return;
    if (!(await appConfirm(t('calendarSync.aiStopConfirm'), { confirmLabel: t('calendarSync.aiStop') }))) return;
    run(() => apiService.revokeCalendarAiConsent(profileId), { toast: 'calendarSync.aiStopped' });
  };

  return (
    <div className="calendar-imports-card">
      {data.imports.length > 0 && (
        <ul className="calendar-imports">
          {data.imports.map((i) => (
            <li key={i.id} className="calendar-import">
              <div className="min-w-0 flex-1">
                <strong>{i.label || t('calendarSync.unnamed')}</strong>
                <small>
                  {i.lastError
                    ? <span className="text-infrared">{t('calendarSync.lastError', { error: t(calendarImportErrorKey(i.lastErrorCode)) })}</span>
                    : t('calendarSync.lastSync', { n: i.eventCount, when: i.lastSyncAt ? new Date(i.lastSyncAt).toLocaleString(t('dateFormat.locale')) : '—' })}
                </small>
              </div>
              <button className="btn btn-outline btn-sm" disabled={busy} onClick={() => run(() => apiService.removeCalendarImport(profileId, i.id))}>{t('calendarSync.remove')}</button>
            </li>
          ))}
        </ul>
      )}
      {data.imports.length < (data.maxImports || 3) && (
        <div className="calendar-import-form">
          <input type="url" className="form-input" placeholder={t('calendarSync.urlPlaceholder')} value={url} onChange={(e) => setUrl(e.target.value)} />
          <div className="flex gap-2">
            <input type="text" className="form-input flex-1" placeholder={t('calendarSync.labelPlaceholder')} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} />
            <button className="btn btn-primary" disabled={busy || !/^(https?|webcal):\/\/\S+/i.test(url.trim())} onClick={connect}>
              {busy ? '…' : t('calendarSync.connect')}
            </button>
          </div>
        </div>
      )}
      {data.yearly && data.aiConsent && (
        <p className="m-0 mt-2 text-xs leading-relaxed text-white/50">
          {t('calendarSync.aiOn')}{' '}
          <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-white underline disabled:opacity-50" disabled={busy} onClick={stopAi}>
            {t('calendarSync.aiStop')}
          </button>
        </p>
      )}
      {data.imports.length > 0 && (
        <button className="btn btn-outline btn-sm mt-2" disabled={busy} onClick={() => run(() => apiService.syncCalendarImports(profileId), { toast: 'calendarSync.refreshed' })}>{t('calendarSync.refresh')}</button>
      )}
    </div>
  );
};

export default CalendarImportsCard;
