import React, { useCallback, useEffect, useState } from 'react';
import OverlayPortal from './OverlayPortal';
import apiService from '../../services/api';
import { useLanguage } from '../../contexts/LanguageContext';
import { showToast } from '../../utils/toast';
import { appConfirm, copyText } from '../../utils/dialogs';
import { agentPlanErrorText } from '../../utils/errors';
import { isNetworkError } from '../../utils/authErrors';

/* An artist profile the agent builds before the artist is on TORA (backend
   utils/artistDrafts). Without `artist` it starts by asking for the name and
   creates the profile; then, or straight away with `artist`, it follows the
   invitation's stage: send the profile to TORA for approval, wait for the
   review, then hand it over (the link to share, an email TORA sends, a new link). */

const ERROR_KEYS = {
  EMAIL_IN_USE: 'drafts.emailInUse',
  INVALID_EMAIL: 'drafts.emailInvalid',
  INVITE_JUST_SENT: 'drafts.justSent',
  INVITE_DAILY_LIMIT: 'drafts.dailyLimit',
  DRAFT_CAP: 'drafts.capReached',
  INVALID_NAME: 'drafts.nameRequired',
  DRAFT_NOT_FOUND: 'drafts.gone',
  DRAFT_CLAIMED: 'drafts.gone',
  DRAFT_NOT_APPROVED: 'drafts.notApproved',
  INVALID_PHONE: 'drafts.phoneInvalid',
  DRAFT_EMAIL_LIVE: 'drafts.emailLive',
  ADDRESS_DAILY_LIMIT: 'drafts.addressLimit',
};
// The artist's own details, as their application would give them (private: they become the account's).
const CONTACT_FIELDS = [
  { key: 'firstName', type: 'text', autoComplete: 'off' },
  { key: 'lastName', type: 'text', autoComplete: 'off' },
  { key: 'email', type: 'email', autoComplete: 'off' },
  { key: 'phone', type: 'tel', autoComplete: 'off' },
];
const NO_CONTACT = { firstName: '', lastName: '', email: '', phone: '' };
// After approval the address changes by sending the invitation there (the form below the link).
const LIVE_FIELDS = CONTACT_FIELDS.filter((f) => f.key !== 'email');
const heldContact = (c) => ({ ...NO_CONTACT, ...Object.fromEntries(Object.entries(c || {}).map(([k, v]) => [k, v || ''])) });
// The server's own text is English: only ever shown through a key.
const errorText = (e, t) => {
  const data = e?.response?.data;
  if (data?.code === 'DRAFT_INCOMPLETE' && Array.isArray(data.missing)) {
    return t('drafts.missing', { list: data.missing.map((k) => t(`drafts.field.${k}`)).join(', ') });
  }
  const key = ERROR_KEYS[data?.code];
  if (key) return t(key);
  return agentPlanErrorText(e, t, { self: true }) || t(isNetworkError(e) ? 'auth.checkConnection' : 'common.error');
};
const isGone = (e) => ['DRAFT_NOT_FOUND', 'DRAFT_CLAIMED'].includes(e?.response?.data?.code);

const ArtistDraftSheet = ({ agentProfileId, artist: givenArtist = null, onCreated, onManage, onRosterFull, onGone, onClose }) => {
  const { t } = useLanguage();
  const [artist, setArtist] = useState(givenArtist);
  const [invite, setInvite] = useState(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [contact, setContact] = useState(NO_CONTACT); // as typed in the drafting stage
  const [saved, setSaved] = useState(NO_CONTACT); // as the server holds it
  const [busy, setBusy] = useState(null); // 'create' | 'submit' | 'contact' | 'email' | 'renew' | 'load'
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const artistId = artist?.profileId || artist?.id;

  const fail = (e) => {
    if (isGone(e)) onGone?.();
    setError(errorText(e, t));
  };

  const load = useCallback(() => {
    setBusy('load');
    setError('');
    apiService.getDraftInvite(artistId, agentProfileId)
      .then((r) => {
        setInvite(r.invite);
        setSaved(heldContact(r.contact));
        setContact(heldContact(r.contact));
      })
      .catch(fail)
      .finally(() => setBusy(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artistId, agentProfileId]);
  useEffect(() => { if (givenArtist && artistId) load(); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (invite?.email) setEmail((typed) => typed || invite.email); }, [invite?.email]);

  const close = () => { if (!busy || busy === 'load') onClose(); };
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const run = async (what, call) => {
    if (busy && busy !== 'load') return;
    setBusy(what);
    setError('');
    setNote('');
    try { await call(); } catch (e) {
      if (e?.response?.data?.code === 'AGENT_ROSTER_CAP' && onRosterFull) { onClose(); onRosterFull(); return; }
      if (e?.response?.data?.code !== 'VERIFICATION_REQUIRED') fail(e); // that one opens its own screen
    } finally { setBusy(null); }
  };

  const create = (e) => {
    e.preventDefault();
    if (!name.trim()) { setError(t('drafts.nameRequired')); return; }
    run('create', async () => {
      const r = await apiService.createArtistDraft(agentProfileId, name.trim());
      setArtist(r.artist);
      setInvite(r.invite);
      onCreated?.(r.artist);
    });
  };

  const sendEmail = (e) => {
    e.preventDefault();
    run('email', async () => {
      const r = await apiService.emailDraftInvite(artistId, agentProfileId, email.trim());
      setInvite(r.invite);
      setNote(r.sent ? t('drafts.emailSent', { email: r.invite.email }) : t('drafts.emailNotSent'));
    });
  };

  // Only the fields that changed go to the server; what it kept (tidied) comes back into the form.
  const saveContact = async (fields) => {
    const changed = Object.fromEntries(fields.map(({ key }) => [key, contact[key].trim()]).filter(([k, v]) => v !== saved[k]));
    if (!Object.keys(changed).length) return;
    const r = await apiService.saveDraftContact(artistId, agentProfileId, changed);
    setInvite(r.invite);
    setSaved(heldContact(r.contact));
    setContact(heldContact(r.contact));
  };
  // The artist's details are saved first, then the draft goes for review.
  const submit = (e) => {
    e.preventDefault();
    run('submit', async () => {
      await saveContact(CONTACT_FIELDS);
      const r = await apiService.submitArtistDraft(artistId, agentProfileId);
      setInvite(r.invite);
    });
  };
  const saveDetails = (fields) => (e) => {
    e.preventDefault();
    run('contact', async () => {
      await saveContact(fields);
      setNote(t('drafts.contactSaved'));
    });
  };
  // The artist's own details: in every stage, so a typo is never stuck.
  const contactForm = (fields, onSubmit, submitLabel, primary) => (
    <form onSubmit={onSubmit} className="mt-4">
      <p className="m-0 mb-3 text-xs leading-relaxed text-white/50">{t('drafts.contactNote')}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {fields.map(({ key, type, autoComplete }) => (
          <div key={key}>
            <label htmlFor={`draft-contact-${key}`} className="block text-xs font-medium text-white/60 mb-1.5">{t(`drafts.contact.${key}`)}</label>
            <input
              id={`draft-contact-${key}`}
              type={type}
              className="form-input"
              value={contact[key]}
              maxLength={key === 'email' ? 255 : key === 'phone' ? 30 : 60}
              onChange={(e) => setContact((c) => ({ ...c, [key]: e.target.value }))}
              placeholder={key === 'phone' ? t('drafts.phonePlaceholder') : ''}
              autoComplete={autoComplete}
            />
          </div>
        ))}
      </div>
      {primary && errorLine}
      <button
        type="submit"
        className={primary ? 'btn btn-primary mt-4 w-full' : 'btn btn-outline btn-sm mt-3'}
        disabled={working}
        aria-busy={busy === 'submit' || busy === 'contact'}
      >
        {busy === 'submit' || busy === 'contact' ? '…' : submitLabel}
      </button>
    </form>
  );

  const renew = async () => {
    if (!(await appConfirm(t('drafts.renewConfirm'), { confirmLabel: t('drafts.renew') }))) return;
    run('renew', async () => {
      const r = await apiService.renewDraftInvite(artistId, agentProfileId);
      setInvite(r.invite);
      setNote(t('drafts.renewed'));
    });
  };

  const copy = async () => { if (await copyText(invite.link)) showToast('artistPage.linkCopied'); };
  const expired = invite && new Date(invite.expiresAt) < new Date();
  const shareText = artist ? t('drafts.shareText', { name: artist.name }) : '';
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const dateText = (d) => new Date(d).toLocaleDateString(t('dateFormat.locale'), { day: 'numeric', month: 'long', year: 'numeric' });
  // Until the invitation loads the stage is unknown: the artist's name alone, no promise.
  const stage = invite?.stage;
  const title = !artist ? t('drafts.createTitle') : !invite ? artist.name
    : t({ drafting: 'drafts.submitTitle', in_review: 'drafts.reviewTitle' }[stage] || 'drafts.inviteTitle', { name: artist.name });
  const working = !!busy && busy !== 'load';
  const errorLine = error && <p className="m-0 mt-3 text-xs leading-relaxed text-[#FF5757]" role="alert">{error}</p>;

  return (
    <OverlayPortal>
      <div className="message-modal-overlay" onClick={close}>
        <div className="message-modal-bottom" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
          <h2 className="m-0 font-[family-name:var(--font-space-grotesk)] text-[22px] font-bold text-white">{title}</h2>
          {!artist ? (
            <form onSubmit={create}>
              <p className="m-0 mt-1 text-[13px] leading-relaxed text-white/55">{t('drafts.createSub')}</p>
              <input
                type="text"
                className="form-input mt-4"
                value={name}
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('drafts.namePlaceholder')}
                aria-label={t('drafts.namePlaceholder')}
                autoFocus
              />
              {errorLine}
              <div className="message-modal-actions mt-6">
                <button type="button" className="btn btn-outline btn-modal-cancel" onClick={close} disabled={working}>{t('common.cancel')}</button>
                <button type="submit" className="btn btn-primary" disabled={working} aria-busy={busy === 'create'}>{busy === 'create' ? '…' : t('drafts.create')}</button>
              </div>
            </form>
          ) : (
            <>
              {invite && (
                <p className="m-0 mt-1 text-[13px] leading-relaxed text-white/55">
                  {t({ drafting: 'drafts.submitSub', in_review: 'drafts.reviewSub' }[stage] || 'drafts.inviteSub', { name: artist.name })}
                </p>
              )}

              {invite && stage === 'drafting' ? (
                contactForm(CONTACT_FIELDS, submit, t('drafts.submit'), true)
              ) : invite && stage === 'in_review' ? (
                <>
                  <button type="button" className="btn btn-outline btn-sm mt-4" onClick={load} disabled={busy === 'load'} aria-busy={busy === 'load'}>{busy === 'load' ? '…' : t('drafts.checkAgain')}</button>
                  {contactForm(CONTACT_FIELDS, saveDetails(CONTACT_FIELDS), t('common.save'), false)}
                  {errorLine}
                  {!error && note && <p className="m-0 mt-3 text-xs leading-relaxed text-white/60" aria-live="polite">{note}</p>}
                </>
              ) : invite ? (
                <>
                  <div className={`mt-4 flex items-center gap-2 rounded-xl border border-white/12 bg-[#101015] py-1.5 pl-3.5 pr-1.5${expired ? ' opacity-50' : ''}`}>
                    <span className="min-w-0 flex-1 truncate text-sm text-white/85">{invite.link.replace(/^https?:\/\//, '')}</span>
                    <button type="button" onClick={copy} className="btn btn-primary btn-sm shrink-0" disabled={expired}>{t('calendarSync.copy')}</button>
                  </div>
                  {!expired && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <a className="btn btn-outline btn-sm no-underline" href={`https://wa.me/?text=${encodeURIComponent(`${shareText} ${invite.link}`)}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
                      {canNativeShare && (
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => navigator.share({ text: shareText, url: invite.link }).catch(() => {})}>{t('artistPage.shareMore')}</button>
                      )}
                    </div>
                  )}

                  <form onSubmit={sendEmail} className="mt-5">
                    <label htmlFor="draft-invite-email" className="block text-xs font-medium text-white/60 mb-1.5">{t('drafts.emailLabel')}</label>
                    <div className="flex gap-2">
                      <input
                        id="draft-invite-email"
                        type="email"
                        className="form-input min-w-0 flex-1"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={t('drafts.emailPlaceholder')}
                        autoComplete="off"
                      />
                      <button type="submit" className="btn btn-outline shrink-0" disabled={working || !email.trim()} aria-busy={busy === 'email'}>{busy === 'email' ? '…' : t('drafts.send')}</button>
                    </div>
                  </form>

                  {errorLine}
                  {!error && note && <p className="m-0 mt-3 text-xs leading-relaxed text-white/60" aria-live="polite">{note}</p>}
                  {!error && !note && invite.sentAt && invite.email && (
                    <p className="m-0 mt-3 text-xs text-white/45">{t('drafts.lastSent', { email: invite.email, date: dateText(invite.sentAt) })}</p>
                  )}

                  <p className="m-0 mt-4 text-xs leading-relaxed text-white/45">{t('drafts.editResets')}</p>
                  <p className={`m-0 mt-2 text-xs leading-relaxed ${expired ? 'text-[#FFB800]' : 'text-white/45'}`}>
                    {expired ? t('drafts.expired') : t('drafts.expires', { date: dateText(invite.expiresAt) })}{' '}
                    <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-white underline disabled:opacity-50" onClick={renew} disabled={working} aria-busy={busy === 'renew'}>{busy === 'renew' ? '…' : t('drafts.renew')}</button>
                  </p>
                  {contactForm(LIVE_FIELDS, saveDetails(LIVE_FIELDS), t('common.save'), false)}
                </>
              ) : error ? (
                <>
                  {errorLine}
                  <button type="button" className="btn btn-outline btn-sm mt-3" onClick={load}>{t('common.retry')}</button>
                </>
              ) : <p className="m-0 mt-4 text-sm text-white/50">…</p>}

              <div className="message-modal-actions mt-6">
                <button type="button" className="btn btn-outline btn-modal-cancel" onClick={close} disabled={working}>{t('common.close')}</button>
                {onManage && <button type="button" className="btn btn-primary" onClick={() => { onClose(); onManage(artist); }} disabled={working}>{t('drafts.fillIn')}</button>}
              </div>
            </>
          )}
        </div>
      </div>
    </OverlayPortal>
  );
};

export default ArtistDraftSheet;
