import React, { useCallback, useEffect, useRef, useState } from 'react';
import apiService from '../../services/api';
import { useLanguage } from '../../contexts/LanguageContext';
import { showToast } from '../../utils/toast';
import { appConfirm, copyText } from '../../utils/dialogs';
import { agentActionErrorText, isDraftGone } from '../../utils/errors';
import { onlyOtherGenres, sameGenres } from '../../utils/genres';
import { downscaleImageToBlob } from '../../utils/image';
import { getAvatarClass } from '../../utils/roles';
import CitySearch from '../common/CitySearch';
import AvatarCropModal from '../common/AvatarCropModal';
import LoadingGlobe from '../common/LoadingGlobe';
import {
  FlowHeader, StepHeader, GenreGrid, HandleInput, OutcomeIcon, NextSteps, StepActions, stepLabelClass,
} from '../common/StepFlow';

/* An artist profile the agent builds before the artist is on TORA (backend
   utils/artistDrafts), in the steps a member adds a profile with
   (AddProfileScreen): who the artist is, their profile, their own contact
   details, then a review that sends it to TORA. Each step saves on Next; the
   first creates the profile. Once sent, the screen follows the invitation's
   stage: TORA's review, then the hand-over (the link to share, an email TORA
   sends, a new link). Without `artist` it starts a new profile; with one it
   opens on the first step still missing something, or on its stage. */

const ERROR_KEYS = {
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
  REQUEST_DAILY_LIMIT: 'drafts.requestLimit',
};
// What the agent hears after confirming a representation request (backend representation-by-email).
const DONE_TOASTS = {
  sent: 'drafts.repSentDone', waiting: 'drafts.repWaiting',
  already_sent: 'drafts.repAlreadySent', already_represented: 'drafts.repAlreadyRepresented',
};
// The artist's own details, as their application would give them (private: they become the account's).
const CONTACT_FIELDS = [
  { key: 'firstName', type: 'text', autoComplete: 'off' },
  { key: 'lastName', type: 'text', autoComplete: 'off' },
  { key: 'email', type: 'email', autoComplete: 'off' },
  { key: 'phone', type: 'tel', autoComplete: 'off' },
];
// Short labels for the review rows.
const CONTACT_LABELS = { firstName: 'drafts.contact.firstName', lastName: 'drafts.contact.lastName', email: 'auth.email', phone: 'settingsExtra.phone' };
const NO_CONTACT = { firstName: '', lastName: '', email: '', phone: '' };
// After approval the address changes by sending the invitation there (the form below the link).
const LIVE_FIELDS = CONTACT_FIELDS.filter((f) => f.key !== 'email');
const heldContact = (c) => ({ ...NO_CONTACT, ...Object.fromEntries(Object.entries(c || {}).map(([k, v]) => [k, v || ''])) });

const STEPS = ['identity', 'profile', 'contact', 'review'];
const STEP_TITLES = { identity: 'drafts.stepIdentity', profile: 'drafts.stepProfile', contact: 'drafts.stepContact', review: 'drafts.stepReview' };
// What TORA needs before reviewing a draft, in the server's order (utils/artistDrafts draftGaps), and the step that fills it.
const GAP_STEP = {
  photo: 'identity', bio: 'profile', firstName: 'contact', lastName: 'contact', email: 'contact', phone: 'contact',
  instagram: 'profile', location: 'identity', genres: 'identity',
};
// The profile fields each step saves (the contact step saves CONTACT_FIELDS).
const STEP_FIELDS = { identity: ['name', 'city', 'country', 'zone', 'genres'], profile: ['bio', 'instagram', 'residentAdvisor', 'soundcloud', 'website'] };
const TEXT_FIELDS = ['name', 'city', 'country', 'zone', 'bio', 'instagram', 'residentAdvisor', 'soundcloud', 'website'];
const heldProfile = (p = {}) => ({
  ...Object.fromEntries(TEXT_FIELDS.map((k) => [k, p[k] || ''])),
  genres: Array.isArray(p.genres) ? p.genres : [],
  avatar: p.avatar || null,
});
const NO_PROFILE = heldProfile();
const fieldValue = (form, k) => (k === 'genres' ? form.genres : form[k].trim());
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// The gaps of what the server holds, the same rule as draftGaps.
const gapsOf = (p, c) => {
  const has = {
    photo: !!p.avatar, bio: !!p.bio.trim(), firstName: !!c.firstName.trim(), lastName: !!c.lastName.trim(),
    email: !!c.email.trim(), phone: !!c.phone.trim(), instagram: !!p.instagram.trim(),
    location: !!(p.city.trim() && p.country.trim()), genres: p.genres.length > 0,
  };
  return Object.keys(GAP_STEP).filter((k) => !has[k]);
};
// The server's own text is English: only ever shown through a key.
const errorText = (e, t) => {
  const data = e?.response?.data;
  if (data?.code === 'DRAFT_INCOMPLETE' && Array.isArray(data.missing)) {
    return t('drafts.missing', { list: data.missing.map((k) => t(`drafts.field.${k}`)).join(', ') });
  }
  // An artist's account comes with the representation request to send instead.
  if (data?.code === 'EMAIL_IN_USE') return t(data.hint === 'REPRESENTATION_REQUEST' ? 'drafts.emailInUse' : 'drafts.emailTaken');
  const key = ERROR_KEYS[data?.code];
  if (key) return t(key);
  return agentActionErrorText(e, t, t('drafts.failed'));
};

const ArtistDraftScreen = ({ agentProfileId, artist: givenArtist = null, onCreated, onManage, onRosterFull, onGone, onClose }) => {
  const { t } = useLanguage();
  const [artist, setArtist] = useState(givenArtist);
  const [invite, setInvite] = useState(null);
  const [form, setForm] = useState(NO_PROFILE); // as typed
  const [savedProfile, setSavedProfile] = useState(NO_PROFILE); // as the server holds it
  const [contact, setContact] = useState(NO_CONTACT);
  const [saved, setSaved] = useState(NO_CONTACT);
  const [pickedFile, setPickedFile] = useState(null); // in the crop step
  const [photo, setPhoto] = useState(null); // { file, blob, url }: cropped, uploaded on Next
  const [step, setStep] = useState(0);
  const [editing, setEditing] = useState(false); // in review: back in the steps
  const [serverMissing, setServerMissing] = useState(null); // DRAFT_INCOMPLETE's list
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(givenArtist ? 'load' : null); // 'load' | 'save' | 'submit' | 'contact' | 'email' | 'renew'
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  // A new profile starts with the artist's email: whose is it (backend addressOwner)?
  const [emailChecked, setEmailChecked] = useState(!!givenArtist);
  // The confirm dialog is open (no `busy` yet): a second refusal must not open another.
  const offering = useRef(false);
  const photoInput = useRef(null);
  const artistId = artist?.profileId || artist?.id;
  const name = savedProfile.name || artist?.name || '';

  /* The address belongs to an artist on TORA, or to one who applied: no new
     profile, a representation request instead (it waits for the application).
     Sent, any profile started here is deleted (it would be a second one) and
     the screen closes; the confirm says so. Cancelled, the reason stays. */
  const offerRepresentation = async (address, applied) => {
    if (offering.current) return;
    offering.current = true;
    const reason = t(applied ? 'drafts.emailApplied' : 'drafts.emailInUse');
    try {
      const ok = await appConfirm(artistId ? `${reason}\n\n${t('drafts.repDeletesDraft')}` : reason, { confirmLabel: t('drafts.repSendCta') });
      if (!ok) { setError(reason); return; }
      const r = await apiService.requestRepresentationByEmail(agentProfileId, address);
      // A profile already started for this artist would be a second one: it goes.
      if (artistId) await apiService.deleteArtistDraft(artistId, agentProfileId).catch(() => {});
      showToast(DONE_TOASTS[r.status] || 'drafts.repSentDone');
      onClose();
    } catch (e) {
      if (e?.response?.data?.code !== 'VERIFICATION_REQUIRED') setError(errorText(e, t));
    } finally {
      offering.current = false;
    }
  };

  const fail = (e) => {
    if (isDraftGone(e)) onGone?.();
    const data = e?.response?.data;
    // An artist's address (the server echoes the one it checked): the request instead.
    if (data?.hint === 'REPRESENTATION_REQUEST' && data.email) { offerRepresentation(data.email, data.code === 'EMAIL_APPLIED'); return; }
    setError(errorText(e, t));
  };

  // `opening`: a draft still being filled in opens on its first step with a gap.
  const load = useCallback((opening = false) => {
    setBusy('load');
    setError('');
    Promise.all([apiService.getDraftInvite(artistId, agentProfileId), apiService.getProfile(artistId)])
      .then(([r, p]) => {
        const held = heldProfile(p?.profile || p);
        const c = heldContact(r.contact);
        setInvite(r.invite);
        setSavedProfile(held);
        setForm(held);
        setSaved(c);
        setContact(c);
        setServerMissing(null);
        if (opening && r.invite?.stage === 'drafting') {
          const gaps = gapsOf(held, c);
          setStep(gaps.length ? Math.min(...gaps.map((g) => STEPS.indexOf(GAP_STEP[g]))) : STEPS.length - 1);
        }
      })
      .catch(fail)
      .finally(() => setBusy(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artistId, agentProfileId]);
  useEffect(() => { if (givenArtist && artistId) load(true); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (invite?.email) setEmail((typed) => typed || invite.email); }, [invite?.email]);
  const photoUrl = useRef(null);
  photoUrl.current = photo?.url;
  useEffect(() => () => { if (photoUrl.current) URL.revokeObjectURL(photoUrl.current); }, []);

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

  const wizard = !artist || (invite && (invite.stage === 'drafting' || editing));
  const stepKey = STEPS[step];
  const stepDirty = (key) => {
    if (key === 'contact') return CONTACT_FIELDS.some(({ key: k }) => contact[k].trim() !== saved[k]);
    if (!STEP_FIELDS[key]) return false;
    return (key === 'identity' && !!photo) || STEP_FIELDS[key].some((k) => !same(fieldValue(form, k), savedProfile[k]));
  };

  // Leaving drops what was typed and not saved yet: asked first.
  const asking = useRef(false);
  const leave = async () => {
    if ((busy && busy !== 'load') || asking.current) return;
    if (wizard && STEPS.some(stepDirty)) {
      asking.current = true;
      const ok = await appConfirm(t('drafts.discardConfirm'), { confirmLabel: t('drafts.discard') });
      asking.current = false;
      if (!ok) return;
    }
    onClose();
  };
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !pickedFile) leave(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Only the fields that changed go to the server; what it kept (tidied) comes back into the form.
  const saveContact = async (fields) => {
    const changed = Object.fromEntries(fields.map(({ key }) => [key, contact[key].trim()]).filter(([k, v]) => v !== saved[k]));
    if (!Object.keys(changed).length) return;
    const r = await apiService.saveDraftContact(artistId, agentProfileId, changed);
    setInvite(r.invite);
    setSaved(heldContact(r.contact));
    setContact(heldContact(r.contact));
  };

  // One step's profile fields: the first save creates the profile, then the photo, then what changed.
  const saveProfileStep = async (key) => {
    let id = artistId;
    let base = savedProfile;
    if (!id) {
      const r = await apiService.createArtistDraft(agentProfileId, form.name.trim());
      id = r.artist.profileId;
      base = { ...base, name: r.artist.name };
      setArtist(r.artist);
      setInvite(r.invite);
      setSavedProfile(base);
      onCreated?.(r.artist);
    }
    if (key === 'identity' && photo) {
      const large = await downscaleImageToBlob(photo.file, { maxDimension: 1600, quality: 0.85 }).catch(() => null);
      const r = await apiService.uploadAvatar(id, photo.blob, large);
      base = { ...base, avatar: (r.profile || r).avatar || base.avatar };
      setSavedProfile(base);
      URL.revokeObjectURL(photo.url);
      setPhoto(null);
    }
    const changes = Object.fromEntries(STEP_FIELDS[key].map((k) => [k, fieldValue(form, k)]).filter(([k, v]) => !same(v, base[k])));
    if (['city', 'country', 'zone'].some((k) => k in changes)) {
      Object.assign(changes, { city: form.city, country: form.country, zone: form.zone, location: form.city && form.country ? `${form.city}, ${form.country}` : '' });
    }
    if (Object.keys(changes).length) {
      const r = await apiService.updateProfile(id, changes);
      base = heldProfile({ ...base, ...changes, ...(r.profile || r) });
      setSavedProfile(base);
    }
    setForm((f) => ({ ...f, ...Object.fromEntries(STEP_FIELDS[key].map((k) => [k, base[k]])), avatar: base.avatar }));
  };

  const saveStep = (key) => (key === 'contact' ? saveContact(CONTACT_FIELDS) : STEP_FIELDS[key] ? saveProfileStep(key) : null);

  // At least one genre of the main list (the server refuses the save too).
  const genresBlocked = onlyOtherGenres(form.genres) && !sameGenres(form.genres, savedProfile.genres);

  const goNext = () => {
    if (stepKey === 'identity' && !form.name.trim()) { setError(t('drafts.nameRequired')); return; }
    if (stepKey === 'identity' && genresBlocked) return; // said by the genres
    run('save', async () => {
      if (stepDirty(stepKey) || !artistId) {
        await saveStep(stepKey);
        setServerMissing(null); // what TORA said is missing is out of date
      }
      setStep(step + 1);
    });
  };
  // Back keeps what was typed: the step saves when Next passes it again.
  const goTo = (i) => { setError(''); setStep(i); };

  const checkFirstEmail = async (e) => {
    e?.preventDefault();
    const address = contact.email.trim();
    if (!address) return;
    let status = null;
    await run('check', async () => { status = (await apiService.checkDraftEmail(agentProfileId, address)).status; });
    if (status === 'free') {
      setEmailChecked(true);
    } else if (status === 'artist' || status === 'applied') {
      offerRepresentation(address, status === 'applied');
    } else if (status === 'taken') {
      setError(t('drafts.emailTaken'));
    } else if (DONE_TOASTS[status]) {
      // Asked already, or on the roster: said here, with nothing to send.
      setError(t(DONE_TOASTS[status]));
    }
  };

  const submit = () => run('submit', async () => {
    try {
      const r = await apiService.submitArtistDraft(artistId, agentProfileId);
      setInvite(r.invite);
    } catch (e) {
      const data = e?.response?.data;
      if (data?.code === 'DRAFT_INCOMPLETE' && Array.isArray(data.missing)) { setServerMissing(data.missing); return; }
      throw e;
    }
  });
  const finishEditing = () => { setEditing(false); load(); };

  const sendEmail = (e) => {
    e.preventDefault();
    run('email', async () => {
      const r = await apiService.emailDraftInvite(artistId, agentProfileId, email.trim());
      setInvite(r.invite);
      // A new address sends the profile back to TORA's review (the review card says so): no email yet.
      if (r.invite?.stage === 'in_review') setNote('');
      else setNote(r.sent ? t('drafts.emailSent', { email: r.invite.email }) : t('drafts.emailNotSent'));
    });
  };
  const saveDetails = (fields) => (e) => {
    e.preventDefault();
    run('contact', async () => {
      await saveContact(fields);
      setNote(t('drafts.contactSaved'));
    });
  };
  const renew = async () => {
    if (!(await appConfirm(t('drafts.renewConfirm'), { confirmLabel: t('drafts.renew') }))) return;
    run('renew', async () => {
      const r = await apiService.renewDraftInvite(artistId, agentProfileId);
      setInvite(r.invite);
      setNote(t('drafts.renewed'));
    });
  };
  const copy = async () => { if (await copyText(invite.link)) showToast('artistPage.linkCopied'); };

  const working = !!busy && busy !== 'load';
  const errorBox = error && <div className="error-message" role="alert" style={{ marginBottom: '16px' }}>{error}</div>;
  const noteLine = !error && note && <p className="m-0 mt-3 text-xs leading-relaxed text-white/60" aria-live="polite">{note}</p>;
  const missing = serverMissing || gapsOf(savedProfile, saved);
  // A field's label: required ones carry "*", and turn red once TORA said they are missing.
  const label = (text, gap, htmlFor, required = !!gap) => (
    <label htmlFor={htmlFor} className={gap && serverMissing?.includes(gap) ? stepLabelClass.replace('text-white/40', 'text-infrared') : stepLabelClass}>
      {text}{required ? ' *' : ''}
    </label>
  );
  const textField = (k, labelText, { gap, required, placeholder, maxLength } = {}) => (
    <div className="form-group" key={k}>
      {label(labelText, gap, `draft-${k}`, required)}
      <input
        id={`draft-${k}`}
        type="text"
        className="form-input"
        value={form[k]}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))}
      />
    </div>
  );

  // The artist's own details: as a step, and in the live stage (no email there).
  const contactFields = (fields) => (
    <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-2">
      {fields.map(({ key, type, autoComplete }) => (
        <div className="form-group" key={key}>
          {label(t(`drafts.contact.${key}`), key, `draft-contact-${key}`)}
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
  );

  const avatarSrc = photo?.url || savedProfile.avatar;
  const avatar = (size) => (
    <div className={`shrink-0 overflow-hidden rounded-full flex items-center justify-center text-white font-semibold ${avatarSrc ? 'bg-[#0a0a0e]' : getAvatarClass('ARTIST')}`} style={{ width: size, height: size, fontSize: size / 2.6 }}>
      {avatarSrc ? <img src={avatarSrc} alt="" className="h-full w-full object-cover" /> : (form.name.trim()[0] || '?').toUpperCase()}
    </div>
  );

  const renderStep = () => {
    switch (stepKey) {
      case 'identity':
        return (
          <>
            {!artist && <p className="m-0 mb-5 text-[13px] leading-relaxed text-white/55">{t('drafts.createSub')}</p>}
            <div className="form-group">
              {label(t('editProfile.profilePhoto'), 'photo')}
              <div className="flex items-center gap-4">
                {avatar(72)}
                <div className="min-w-0">
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => photoInput.current?.click()}>
                    {t(avatarSrc ? 'editProfile.changePhoto' : 'editProfile.addPhoto')}
                  </button>
                  <p className="m-0 mt-2 text-xs leading-relaxed text-white/45">{t('drafts.photoHint')}</p>
                </div>
              </div>
              <input
                ref={photoInput}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) setPickedFile(f); }}
              />
            </div>
            {textField('name', t('addProfile.artistName'), { required: true, placeholder: t('addProfile.namePlaceholderArtist'), maxLength: 100 })}
            <div className="form-group">
              {label(t('editProfile.city'), 'location')}
              <CitySearch
                city={form.city}
                country={form.country}
                zone={form.zone}
                onSelect={(city, country, zone) => setForm((f) => ({ ...f, city, country, zone }))}
              />
            </div>
            <div className="form-group">
              {label(t('editProfile.genres'), 'genres')}
              <GenreGrid
                selected={form.genres}
                onToggle={(g) => setForm((f) => ({ ...f, genres: f.genres.includes(g) ? f.genres.filter((x) => x !== g) : [...f.genres, g] }))}
              />
              {genresBlocked && <p className="mt-2 mb-0 text-[11px] text-role-venue/90" role="alert">{t('editProfile.genreFromList')}</p>}
            </div>
          </>
        );

      case 'profile':
        return (
          <>
            <div className="form-group">
              {label(t('artistPage.shortBio'), 'bio', 'draft-bio')}
              <textarea
                id="draft-bio"
                className="form-input"
                rows="4"
                value={form.bio}
                placeholder={t('manageArtist.bioPlaceholder')}
                onChange={(e) => setForm((f) => ({ ...f, bio: e.target.value }))}
              />
            </div>
            <div className="form-group">
              {label(t('editProfile.instagram'), 'instagram', 'draft-instagram')}
              <HandleInput
                id="draft-instagram"
                value={form.instagram}
                onChange={(v) => setForm((f) => ({ ...f, instagram: v }))}
                placeholder={t('addProfile.usernamePlaceholder')}
              />
            </div>
            {textField('residentAdvisor', t('addProfile.raOptional'), { placeholder: t('editProfile.raArtistName') })}
            {textField('soundcloud', t('addProfile.soundcloudOptional'), { placeholder: t('addProfile.soundcloudPlaceholder') })}
            {textField('website', t('addProfile.websiteOptional'), { placeholder: 'https://...' })}
            <p className="m-0 text-xs leading-relaxed text-white/45">{t('drafts.moreLater')}</p>
          </>
        );

      case 'contact':
        return (
          <>
            <p className="m-0 mb-5 text-[13px] leading-relaxed text-white/55">{t('drafts.contactIntro', { name })}</p>
            {contactFields(CONTACT_FIELDS)}
          </>
        );

      default: {
        const show = (v) => (v ? <span className="text-white/85">{v}</span> : null);
        const card = (key, rows) => (
          <div key={key} className="mb-3 rounded-2xl border border-white/10 bg-[#0a0a0e] p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="m-0 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/40 font-tech">{t(STEP_TITLES[key])}</p>
              <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-white underline" onClick={() => goTo(STEPS.indexOf(key))}>
                {t('common.edit')}
              </button>
            </div>
            <div className="flex flex-col gap-2">
              {rows.filter(([, , gap, value]) => gap || value).map(([rowKey, rowLabel, gap, value]) => (
                <div key={rowKey} className="flex items-start justify-between gap-4 text-sm">
                  <span className="shrink-0 text-white/45">{rowLabel}</span>
                  <span className="min-w-0 break-words text-right">
                    {value || (gap && missing.includes(gap) ? <span className="text-infrared">{t('drafts.missingValue')}</span> : <span className="text-white/30">—</span>)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        );
        return (
          <>
            <p className="m-0 mb-5 text-[13px] leading-relaxed text-white/55">{t('drafts.reviewIntro', { name })}</p>
            {card('identity', [
              ['photo', t('editProfile.profilePhoto'), 'photo', savedProfile.avatar ? avatar(40) : null],
              ['name', t('addProfile.artistName'), null, show(savedProfile.name)],
              ['location', t('editProfile.city'), 'location', show(savedProfile.city && savedProfile.country ? `${savedProfile.city}, ${savedProfile.country}` : '')],
              ['genres', t('editProfile.genres'), 'genres', show(savedProfile.genres.join(', '))],
            ])}
            {card('profile', [
              ['bio', t('artistPage.shortBio'), 'bio', savedProfile.bio ? <span className="line-clamp-3 text-white/85">{savedProfile.bio}</span> : null],
              ['instagram', t('editProfile.instagram'), 'instagram', show(savedProfile.instagram && `@${savedProfile.instagram.replace(/^@/, '')}`)],
              ['residentAdvisor', 'Resident Advisor', null, show(savedProfile.residentAdvisor)],
              ['soundcloud', 'SoundCloud', null, show(savedProfile.soundcloud)],
              ['website', t('manageArtist.website'), null, show(savedProfile.website)],
            ])}
            {card('contact', CONTACT_FIELDS.map(({ key }) => [key, t(CONTACT_LABELS[key]), key, show(saved[key])]))}
            {missing.length > 0 ? (
              <div className="error-message" style={{ marginTop: '16px' }}>
                {t('drafts.missing', { list: missing.map((k) => t(`drafts.field.${k}`)).join(', ') })}
              </div>
            ) : (
              <p className="m-0 mt-4 text-[13px] leading-relaxed text-white/60">{t('drafts.readyToSend', { name })}</p>
            )}
            {onManage && (
              <p className="m-0 mt-4 text-xs leading-relaxed text-white/45">
                {t('drafts.moreLater')}{' '}
                <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-white underline" onClick={() => { onClose(); onManage(artist); }} disabled={working}>
                  {t('drafts.fillIn')}
                </button>
              </p>
            )}
          </>
        );
      }
    }
  };

  // --- First, the artist's email ---
  if (!emailChecked) {
    return (
      <div className="screen active edit-profile-screen">
        <FlowHeader title={t('drafts.createTitle')} onBack={onClose} />
        <form className="edit-profile-content" onSubmit={checkFirstEmail}>
          <h2 className="m-0 mb-2 text-[20px] font-semibold text-white">{t('drafts.emailFirstTitle')}</h2>
          <p className="m-0 mb-5 text-[13px] leading-relaxed text-white/60">{t('drafts.emailFirstSub')}</p>
          {errorBox}
          <input
            type="email"
            className="form-input"
            value={contact.email}
            onChange={(e) => setContact((c) => ({ ...c, email: e.target.value }))}
            placeholder={t('drafts.emailPlaceholder')}
            aria-label={t('drafts.emailPlaceholder')}
            autoComplete="off"
            autoFocus
          />
          <StepActions
            back={{ label: t('editProfile.cancel'), onClick: onClose, disabled: working }}
            next={{ label: busy === 'check' ? '…' : t('signup.next'), onClick: checkFirstEmail, disabled: working || !contact.email.trim(), busy: busy === 'check' }}
          />
        </form>
      </div>
    );
  }

  // --- The steps ---
  if (wizard) {
    const last = step === STEPS.length - 1;
    return (
      <div className="screen active edit-profile-screen">
        <FlowHeader title={artist ? name : t('drafts.createTitle')} onBack={leave} />
        <div className="edit-profile-content">
          <StepHeader t={t} step={step + 1} total={STEPS.length} title={t(STEP_TITLES[stepKey])} />
          {errorBox}
          <div style={{ minHeight: '200px' }}>{renderStep()}</div>
          <StepActions
            back={step === 0 ? { label: t('editProfile.cancel'), onClick: leave, disabled: working } : { label: t('addProfile.back'), onClick: () => goTo(step - 1), disabled: working }}
            next={!last
              ? { label: busy === 'save' ? '…' : t('signup.next'), onClick: goNext, disabled: working, busy: busy === 'save' }
              : editing
                ? { label: t('common.done'), onClick: finishEditing, disabled: working }
                : { label: busy === 'submit' ? t('addProfile.submitting') : t('drafts.submit'), onClick: submit, disabled: working, busy: busy === 'submit' }}
          />
        </div>
        <AvatarCropModal
          file={pickedFile}
          onCancel={() => setPickedFile(null)}
          onApply={(blob) => {
            setPhoto((prev) => {
              if (prev) URL.revokeObjectURL(prev.url);
              return { file: pickedFile, blob, url: URL.createObjectURL(blob) };
            });
            setPickedFile(null);
          }}
        />
      </div>
    );
  }

  // --- Loading, or the invitation's stage after sending ---
  const stage = invite?.stage;
  const expired = invite && new Date(invite.expiresAt) < new Date();
  const shareText = t('drafts.shareText', { name });
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const dateText = (d) => new Date(d).toLocaleDateString(t('dateFormat.locale'), { day: 'numeric', month: 'long', year: 'numeric' });
  const textLink = (onClick, text, isBusy) => (
    <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-white underline disabled:opacity-50" onClick={onClick} disabled={working} aria-busy={isBusy}>
      {isBusy ? '…' : text}
    </button>
  );

  return (
    <div className="screen active edit-profile-screen">
      <FlowHeader title={name} onBack={leave} />
      <div className="edit-profile-content">
        {!invite ? (
          error ? (
            <div className="px-5 py-10 text-center">
              {errorBox}
              <button type="button" className="btn btn-outline btn-sm" onClick={() => load(true)}>{t('common.retry')}</button>
            </div>
          ) : <LoadingGlobe label={null} className="h-[40vh]" />
        ) : (
          <div className="flex flex-col items-center px-5 py-10 text-center">
            <OutcomeIcon waiting={stage === 'in_review'} />
            <h2 className="m-0 mb-3 text-[19px] font-semibold text-white font-space-grotesk uppercase tracking-[0.08em]">
              {t(stage === 'in_review' ? 'drafts.reviewTitle' : 'drafts.inviteTitle', { name })}
            </h2>
            <p className="m-0 mb-6 max-w-[360px] text-sm leading-relaxed text-white/60">
              {t(stage === 'in_review' ? 'drafts.reviewSub' : 'drafts.inviteSub', { name })}
            </p>

            {stage === 'in_review' ? (
              <>
                <NextSteps
                  title={t('addProfile.whatHappensNext')}
                  items={[
                    [t('addProfile.stepReview'), t('drafts.nextReviewDesc')],
                    [t('drafts.nextInvite'), t('drafts.nextInviteDesc', { name })],
                    [t('drafts.nextTakeover'), t('drafts.nextTakeoverDesc', { name })],
                  ]}
                />
                <div className="w-full max-w-[340px] text-left">{errorBox}</div>
                <div className="flex w-full max-w-[340px] gap-3">
                  <button type="button" className="btn btn-outline flex-1" onClick={() => load()} disabled={busy === 'load'} aria-busy={busy === 'load'}>{busy === 'load' ? '…' : t('drafts.checkAgain')}</button>
                  <button type="button" className="btn btn-outline flex-1" onClick={() => { setError(''); setServerMissing(null); setStep(0); setEditing(true); }} disabled={!!busy}>{t('drafts.editDetails')}</button>
                </div>
              </>
            ) : (
              <div className="w-full max-w-[420px] text-left">
                <div className={`flex items-center gap-2 rounded-xl border border-white/12 bg-[#0a0a0e] py-1.5 pl-3.5 pr-1.5${expired ? ' opacity-50' : ''}`}>
                  <span className="min-w-0 flex-1 truncate text-sm text-white/85">{(invite.link || '').replace(/^https?:\/\//, '')}</span>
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

                <form onSubmit={sendEmail} className="mt-6">
                  <label htmlFor="draft-invite-email" className={stepLabelClass}>{t('drafts.emailLabel')}</label>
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
                {error && <div className="mt-3">{errorBox}</div>}
                {noteLine}
                {!error && !note && invite.sentAt && invite.email && (
                  <p className="m-0 mt-3 text-xs text-white/45">{t('drafts.lastSent', { email: invite.email, date: dateText(invite.sentAt) })}</p>
                )}

                <p className="m-0 mt-4 text-xs leading-relaxed text-white/45">{t('drafts.editResets')}</p>
                <p className={`m-0 mt-2 text-xs leading-relaxed ${expired ? 'text-[#FFB800]' : 'text-white/45'}`}>
                  {expired ? t('drafts.expired') : t('drafts.expires', { date: dateText(invite.expiresAt) })}{' '}
                  {textLink(renew, t('drafts.renew'), busy === 'renew')}
                </p>

                <form onSubmit={saveDetails(LIVE_FIELDS)} className="mt-6 rounded-2xl border border-white/10 bg-[#0a0a0e] p-4">
                  <p className="m-0 mb-4 text-xs leading-relaxed text-white/50">{t('drafts.contactNote')}</p>
                  {contactFields(LIVE_FIELDS)}
                  <button type="submit" className="btn btn-outline btn-sm" disabled={working} aria-busy={busy === 'contact'}>
                    {busy === 'contact' ? '…' : t('common.save')}
                  </button>
                </form>
              </div>
            )}

            <div className="mt-8 flex w-full max-w-[340px] flex-col gap-3">
              {onManage && <button type="button" className="btn btn-primary w-full" onClick={() => { onClose(); onManage(artist); }} disabled={working}>{t('drafts.fillIn')}</button>}
              <button type="button" className="btn btn-secondary w-full" onClick={onClose} disabled={working}>{t('common.close')}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ArtistDraftScreen;
