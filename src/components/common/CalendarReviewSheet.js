import React, { useState } from 'react';
import OverlayPortal from './OverlayPortal';
import apiService from '../../services/api';
import { useLanguage } from '../../contexts/LanguageContext';
import { appAlert } from '../../utils/dialogs';
import { showToast } from '../../utils/toast';
import { zones, countriesByZone } from '../../data/profiles';
import { formatEventDate } from '../../utils/dates';
import { serverErrorText } from '../../utils/errors';

const COUNTRIES = zones.flatMap((z) => countriesByZone[z]).sort((a, b) => a.localeCompare(b));

/**
 * "Found in your calendar": the gigs and trips TORA recognised in the
 * member's imported calendar, each waiting for a decision. Confirm → the
 * day closes on the artist's calendar and a trip becomes a travel-schedule
 * entry; "Not a gig / trip" → the event stays on the grid as an ordinary
 * entry and nothing else happens. Agents pick which roster artist a row is
 * about. Nothing is applied until the member says so.
 * A trip needs its country, from the list: without one it would match nobody.
 * Trips are Premium: without them (review.tripsAllowed) every row is a gig.
 */
const CalendarReviewSheet = ({ isOpen, profileId, review, onClose, onDecided }) => {
  const { t } = useLanguage();
  const [busyId, setBusyId] = useState(null);
  const [edits, setEdits] = useState({}); // id → { kind, artistProfileId, city, country }

  if (!isOpen || !review) return null;
  const items = review.items || [];
  const roster = review.roster || [];
  // An artist who left the roster, or a trip once Premium ended, no longer counts as chosen.
  const edit = (it) => {
    const e = { kind: it.kind, artistProfileId: it.artistProfileId, city: it.details?.city || '', country: COUNTRIES.includes(it.details?.country) ? it.details.country : '', ...(edits[it.id] || {}) };
    return { ...e, kind: review.tripsAllowed === false ? 'GIG' : e.kind, artistProfileId: roster.some((r) => r.id === e.artistProfileId) ? e.artistProfileId : '' };
  };
  const setEdit = (id, patch) => setEdits((m) => ({ ...m, [id]: { ...(m[id] || {}), ...patch } }));

  const decide = async (it, action) => {
    if (busyId) return;
    setBusyId(it.id);
    try {
      const e = edit(it);
      const body = { action, kind: e.kind, city: e.city, ...(e.country || edits[it.id]?.country === '' ? { country: e.country } : {}), ...(roster.length ? { artistProfileId: e.artistProfileId || null } : {}) };
      const r = await apiService.decideCalendarEvent(profileId, it.id, body);
      showToast(action === 'confirm' ? (e.kind === 'TRAVEL' ? 'calendarSync.tripAdded' : 'calendarSync.gigAdded') : 'calendarSync.dismissed');
      onDecided(r);
    } catch (err) { appAlert(serverErrorText(err, t, t('common.error'))); } finally { setBusyId(null); }
  };

  // Calendar days ('YYYY-MM-DD') in the app language, never raw ISO.
  const day = (v) => formatEventDate(v, t('dateFormat.locale')) || v;
  const when = (it) => `${day(it.startDay)}${it.endDay && it.endDay !== it.startDay ? ` → ${day(it.endDay)}` : ''}${it.startTime ? ` · ${it.startTime}${it.endTime ? `–${it.endTime}` : ''}` : ''}`;

  return (
    <OverlayPortal>
      <div className="delete-modal-overlay" onClick={onClose}>
        <div className="delete-modal calendar-review-modal" onClick={(e) => e.stopPropagation()}>
          <div className="delete-modal-content">
            <h2 className="modal-title">{t('calendarSync.reviewTitle')}</h2>
            <p className="form-hint" style={{ marginTop: 0 }}>{t('calendarSync.reviewIntro')}</p>
            {items.length === 0 ? (
              <p className="form-hint">{t('calendarSync.reviewEmpty')}</p>
            ) : items.map((it) => {
              const e = edit(it);
              const busy = busyId === it.id;
              return (
                <div key={it.id} className="calendar-review-item">
                  <div className="calendar-review-head">
                    <div className="min-w-0">
                      <strong>{it.summary || t('calendarSync.unnamedEvent')}</strong>
                      <small>{when(it)}{it.location ? ` · ${it.location}` : ''}</small>
                    </div>
                    {review.tripsAllowed !== false && <div className="calendar-review-kind">
                      {['GIG', 'TRAVEL'].map((k) => (
                        <button key={k} type="button" className={`btn btn-sm ${e.kind === k ? 'btn-liked' : 'btn-outline'}`} onClick={() => setEdit(it.id, { kind: k })}>
                          {t(k === 'GIG' ? 'calendarSync.kindGig' : 'calendarSync.kindTrip')}
                        </button>
                      ))}
                    </div>}
                  </div>
                  {(it.details?.venue || it.details?.artist) && (
                    <small className="calendar-review-read">{[it.details.artist, it.details.venue].filter(Boolean).join(' · ')}</small>
                  )}
                  <div className="calendar-review-fields">
                    {roster.length > 0 && (
                      <select className="form-input" value={e.artistProfileId} onChange={(ev) => setEdit(it.id, { artistProfileId: ev.target.value })}>
                        <option value="">{t('calendarSync.whichArtist')}</option>
                        {roster.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </select>
                    )}
                    <input type="text" className="form-input" placeholder={t('calendar.city')} value={e.city} onChange={(ev) => setEdit(it.id, { city: ev.target.value })} />
                    <select className="form-input" aria-label={t('calendar.country')} value={e.country} onChange={(ev) => setEdit(it.id, { country: ev.target.value })}>
                      <option value="">{t('editProfile.selectCountry')}</option>
                      {COUNTRIES.map((country) => <option key={country} value={country}>{country}</option>)}
                    </select>
                  </div>
                  <div className="calendar-review-actions">
                    <button type="button" className="btn btn-outline btn-sm" disabled={!!busyId} onClick={() => decide(it, 'dismiss')}>{t(e.kind === 'TRAVEL' ? 'calendarSync.notTrip' : 'calendarSync.notGig')}</button>
                    <button type="button" className="btn btn-primary btn-sm" disabled={!!busyId || (roster.length > 0 && !e.artistProfileId) || (e.kind === 'TRAVEL' && !e.country)} onClick={() => decide(it, 'confirm')}>{busy ? '…' : t('calendarSync.confirm')}</button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="delete-modal-actions">
            <button className="btn btn-outline" onClick={onClose}>{t('common.close')}</button>
          </div>
        </div>
      </div>
    </OverlayPortal>
  );
};

export default CalendarReviewSheet;
