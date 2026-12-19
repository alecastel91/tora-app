import React, { useState } from 'react';
import { genresList } from '../../data/profiles';
import { useLanguage } from '../../contexts/LanguageContext';
import { roleLabel, ROLES } from '../../utils/roles';
import CitySearch from '../common/CitySearch';
import { useAppContext } from '../../contexts/AppContext';
import { serverErrorText } from '../../utils/errors';
import { FlowHeader, StepHeader, GenreGrid, HandleInput, OutcomeIcon, NextSteps, StepActions, stepLabelClass as labelClass, missingStyle } from '../common/StepFlow';
import apiService from '../../services/api';

const TOTAL_STEPS = 5;

const AddProfileScreen = ({ onClose, onSuccess, takenRoles = [] }) => {
  const { t } = useLanguage();
  const [step, setStep] = useState(1);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [attempted, setAttempted] = useState(false);

  // Same person, same city and sound: start from the profile in use. Links
  // are left empty, since a new role usually has its own pages (a venue's
  // Instagram is not its owner's).
  const { user: from } = useAppContext();
  const fromCity = from?.city && from?.country ? from : null;

  // Form state
  const [role, setRole] = useState('');
  const [profileName, setProfileName] = useState('');
  const [zone, setZone] = useState(fromCity?.zone || '');
  const [country, setCountry] = useState(fromCity?.country || '');
  const [city, setCity] = useState(fromCity?.city || '');
  const [genres, setGenres] = useState(() => (Array.isArray(from?.genres) ? from.genres.filter((g) => genresList.includes(g)) : []));
  const [instagram, setInstagram] = useState('');
  const [residentAdvisor, setResidentAdvisor] = useState('');
  const [soundcloud, setSoundcloud] = useState('');
  const [website, setWebsite] = useState('');
  const [linkedin, setLinkedin] = useState('');
  const [agencyName, setAgencyName] = useState('');
  const [venueCapacity, setVenueCapacity] = useState('');
  // A promoter says what it is: a person, a party brand or a radio station.
  // A radio that picks Venue ticks the box instead and joins as a promoter of
  // kind RADIO (founder 2026-12-19), so every later step treats it as one.
  const [kind, setKind] = useState('');
  const [venueRadio, setVenueRadio] = useState(false);
  const canVenueRadio = role === 'VENUE' && !takenRoles.includes('PROMOTER');
  const asRole = canVenueRadio && venueRadio ? 'PROMOTER' : role;
  const promoterKind = asRole !== 'PROMOTER' ? undefined : role === 'VENUE' ? 'RADIO' : kind;

  // --- Validation per step ---
  const canAdvance = () => {
    switch (step) {
      case 1: return !!role && (role !== 'PROMOTER' || !!kind);
      case 2: return profileName.trim().length > 0;
      case 3: return !!zone && !!country && !!city;
      case 4: return true; // genres are optional
      case 5: {
        // Instagram is the verification channel — mandatory for every role,
        // matching the torahub.io application form.
        if (!instagram.trim()) return false;
        if (asRole === 'AGENT' && !agencyName.trim()) return false;
        if (asRole === 'VENUE' && !venueCapacity.trim()) return false;
        return true;
      }
      default: return false;
    }
  };

  // Labels of the required fields still empty on the current step — drives
  // the red "Please complete: …" notice after a blocked Next/Submit.
  const missingFields = () => {
    const nameLabel = asRole === 'VENUE' ? t('addProfile.venueName')
      : asRole === 'PROMOTER' ? t('addProfile.promoterName')
      : asRole === 'AGENT' ? t('addProfile.agentName')
      : t('addProfile.artistName');
    switch (step) {
      case 1: return !role ? [t('addProfile.selectRole')] : role === 'PROMOTER' && !kind ? [t('artistPage.promoterKind')] : [];
      case 2: return profileName.trim() ? [] : [nameLabel];
      case 3: return (zone && country && city) ? [] : [t('editProfile.city')];
      case 5: {
        const missing = [];
        if (!instagram.trim()) missing.push(t('editProfile.instagram'));
        if (asRole === 'AGENT' && !agencyName.trim()) missing.push(t('editProfile.agencyName'));
        if (asRole === 'VENUE' && !venueCapacity.trim()) missing.push(t('editProfile.venueCapacity'));
        return missing;
      }
      default: return [];
    }
  };
  const missingNow = attempted ? missingFields() : [];

  // --- Genre toggle ---
  const toggleGenre = (genre) => {
    setGenres(prev =>
      prev.includes(genre) ? prev.filter(g => g !== genre) : [...prev, genre]
    );
  };

  // --- Navigation ---
  const goNext = () => {
    if (!canAdvance()) {
      setAttempted(true);
      return;
    }
    if (step < TOTAL_STEPS) {
      setError('');
      setAttempted(false);
      setStep(step + 1);
    }
  };

  const goBack = () => {
    if (step > 1) {
      setError('');
      setAttempted(false);
      setStep(step - 1);
    }
  };

  // --- Submit ---
  const handleSubmit = async () => {
    if (!canAdvance()) {
      setAttempted(true);
      return;
    }
    setError('');
    setLoading(true);

    try {
      const body = {
        role: asRole,
        promoterKind,
        profileName,
        zone,
        country,
        city,
        genres,
        instagram: instagram.trim(),
        residentAdvisor: residentAdvisor || undefined,
        soundcloud: soundcloud || undefined,
        website: website || undefined,
        linkedin: linkedin || undefined,
        agencyName: asRole === 'AGENT' ? agencyName || undefined : undefined,
        venueCapacity: asRole === 'VENUE' ? venueCapacity || undefined : undefined,
      };

      // Shared error handling: verification gate, dead session, beta report context.
      await apiService.applyForProfile(body);

      setSubmitted(true);
    } catch (err) {
      // 409 APPLICATION_PENDING: an application for this role is already waiting
      // (server: routes/invitations.js; a 409 without a code from an older server
      // means the same). ROLE_TAKEN (also a 409): the account already has this
      // role. Both codes are mapped in serverErrorText.
      setError(err.response?.status === 409 && !err.response.data?.code
        ? t('errors.applicationPending')
        : serverErrorText(err, t, t(err.response ? 'addProfile.submitFailed' : 'auth.somethingWentWrong')));
    } finally {
      setLoading(false);
    }
  };

  // --- Success screen ---
  if (submitted) {
    return (
      <div className="screen active edit-profile-screen">
        <FlowHeader title={t('addProfile.title')} onBack={onClose} />
        <div className="edit-profile-content">
          <div className="flex flex-col items-center text-center px-5 py-10">
            <OutcomeIcon />

            <h2 className="m-0 mb-3 text-[19px] font-semibold text-white font-space-grotesk uppercase tracking-[0.08em]">
              {t('addProfile.applicationSubmitted')}
            </h2>

            <p className="m-0 mb-6 max-w-[320px] text-sm leading-relaxed text-white/60">
              {t('addProfile.submittedBefore')} <strong className="text-infrared">{roleLabel(asRole, t, promoterKind)}</strong> {t('addProfile.submittedAfter')}
            </p>

            <NextSteps
              title={t('addProfile.whatHappensNext')}
              items={[
                [t('addProfile.stepReview'), t('addProfile.stepReviewDesc')],
                [t('addProfile.stepApproval'), t('addProfile.stepApprovalDesc')],
              ]}
            />

            <button className="btn btn-primary w-full max-w-[280px]" onClick={onClose}>
              {t('common.done')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- Step content renderers ---
  const renderStepContent = () => {
    switch (step) {
      case 1:
        return (
          <div className="form-group">
            <label className={labelClass}>{t('addProfile.selectRole')}</label>
            <div className="grid grid-cols-2 gap-2.5">
              {ROLES.filter((r) => !takenRoles.includes(r)).map(r => {
                const dot = {
                  ARTIST: 'bg-role-artist', PROMOTER: 'bg-role-promoter',
                  VENUE: 'bg-role-venue', AGENT: 'bg-role-agent',
                }[r];
                const active = role === r;
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRole(r)}
                    className={`flex items-center justify-center gap-2 rounded-2xl border px-3 py-4 min-h-[58px]
                                text-[11px] font-semibold uppercase tracking-[0.12em] font-tech transition-colors
                                ${active
                                  ? 'border-infrared/60 bg-infrared/10 text-white shadow-[0_0_14px_rgba(255,51,102,0.15)]'
                                  : 'border-white/10 bg-[#0a0a0e] text-white/60 hover:border-white/25'}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dot}`} />
                    {roleLabel(r, t)}
                  </button>
                );
              })}
            </div>
            {role === 'PROMOTER' && (
              <div className="mt-4">
                <label className={labelClass}>{t('artistPage.promoterKind')}</label>
                {/* A dropdown, as on the torahub.io application (founder 2026-12-19). */}
                <select
                  className="form-input"
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                  style={missingNow.length && !kind ? missingStyle : undefined}
                >
                  <option value="" disabled>{t('editProfile.choose')}</option>
                  {[['PERSON', 'artistPage.promoterPerson'], ['BRAND', 'artistPage.promoterBrand'], ['RADIO', 'artistPage.promoterRadio']].map(([k, key]) => (
                    <option key={k} value={k}>{t(key)}</option>
                  ))}
                </select>
              </div>
            )}
            {canVenueRadio && (
              <>
                {/* A button, not a <label>: the form's label styles (capitals, block) would apply. */}
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={venueRadio}
                  onClick={() => setVenueRadio((v) => !v)}
                  className={`mt-4 flex w-full items-center gap-3 rounded-2xl border px-4 py-3.5 text-left text-[14px] transition-colors
                              ${venueRadio ? 'border-infrared/60 bg-infrared/10 text-white' : 'border-white/10 bg-[#0a0a0e] text-white/70 hover:border-white/25'}`}
                >
                  <span aria-hidden className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-[12px] leading-none
                                               ${venueRadio ? 'border-infrared bg-infrared text-white' : 'border-white/30'}`}>{venueRadio ? '✓' : ''}</span>
                  {t('addProfile.radioStation')}
                </button>
                {venueRadio && <p className="m-0 mt-1.5 text-[11.5px] leading-relaxed text-white/45">{t('addProfile.radioStationNote')}</p>}
              </>
            )}
          </div>
        );

      case 2:
        return (
          <div className="form-group">
            <label className={labelClass}>
              {asRole === 'VENUE' ? t('addProfile.venueName') :
               asRole === 'PROMOTER' ? t('addProfile.promoterName') :
               asRole === 'AGENT' ? t('addProfile.agentName') :
               t('addProfile.artistName')}
            </label>
            <input
              type="text"
              className="form-input"
              style={missingNow.length && !profileName.trim() ? missingStyle : undefined}
              placeholder={
                t(asRole === 'VENUE' ? 'addProfile.namePlaceholderVenue' :
                  asRole === 'PROMOTER' ? 'addProfile.namePlaceholderPromoter' :
                  asRole === 'AGENT' ? 'addProfile.namePlaceholderAgent' :
                  'addProfile.namePlaceholderArtist')
              }
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              autoFocus
            />
          </div>
        );

      case 3:
        return (
          <div className="form-group">
            <label className={labelClass}>{t('editProfile.city')}</label>
            <CitySearch
              city={city}
              country={country}
              zone={zone}
              onSelect={(nextCity, nextCountry, nextZone) => {
                setCity(nextCity);
                setCountry(nextCountry);
                setZone(nextZone);
              }}
            />
          </div>
        );

      case 4:
        return (
          <div className="form-group">
            <label className={labelClass}>{t('addProfile.selectGenresOptional')}</label>
            <GenreGrid selected={genres} onToggle={toggleGenre} />
          </div>
        );

      case 5:
        return (
          <>
            <div className="form-group">
              <label className={labelClass}>{t('editProfile.instagram')} *</label>
              <HandleInput
                value={instagram}
                onChange={setInstagram}
                placeholder={t('addProfile.usernamePlaceholder')}
                missing={missingNow.length > 0 && !instagram.trim()}
              />
            </div>

            {/* Artist-specific */}
            {role === 'ARTIST' && (
              <>
                <div className="form-group">
                  <label className={labelClass}>{t('addProfile.raOptional')}</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder={t('editProfile.raArtistName')}
                    value={residentAdvisor}
                    onChange={(e) => setResidentAdvisor(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className={labelClass}>{t('addProfile.soundcloudOptional')}</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder={t('addProfile.soundcloudPlaceholder')}
                    value={soundcloud}
                    onChange={(e) => setSoundcloud(e.target.value)}
                  />
                </div>
              </>
            )}

            {/* Agent-specific */}
            {asRole === 'AGENT' && (
              <>
                <div className="form-group">
                  <label className={labelClass}>{t('editProfile.agencyName')} *</label>
                  <input
                    type="text"
                    className="form-input"
                    style={missingNow.length && !agencyName.trim() ? missingStyle : undefined}
                    placeholder={t('addProfile.agencyPlaceholder')}
                    value={agencyName}
                    onChange={(e) => setAgencyName(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className={labelClass}>{t('addProfile.linkedinOptional')}</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder={t('addProfile.linkedinPlaceholder')}
                    value={linkedin}
                    onChange={(e) => setLinkedin(e.target.value)}
                  />
                </div>
              </>
            )}

            {/* Venue-specific */}
            {asRole === 'VENUE' && (
              <>
                <div className="form-group">
                  <label className={labelClass}>{t('editProfile.venueCapacity')} *</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    className="form-input"
                    style={missingNow.length && !venueCapacity.trim() ? missingStyle : undefined}
                    placeholder={t('addProfile.capacityPlaceholder')}
                    value={venueCapacity}
                    onChange={(e) => setVenueCapacity(e.target.value.replace(/[^0-9]/g, ''))}
                  />
                </div>
              </>
            )}

            {/* Promoter-specific */}
            {asRole === 'PROMOTER' && (
              <div className="form-group">
                <label className={labelClass}>{t('addProfile.websiteOptional')}</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="https://..."
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                />
              </div>
            )}

            {/* Website for non-promoter roles that don't already show it */}
            {asRole !== 'PROMOTER' && (
              <div className="form-group">
                <label className={labelClass}>{t('addProfile.websiteOptional')}</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="https://..."
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                />
              </div>
            )}
          </>
        );

      default:
        return null;
    }
  };

  // Step titles
  const stepTitles = {
    1: t('editProfile.role'),
    2: t('addProfile.profileName'),
    3: t('addProfile.location'),
    4: t('editProfile.genres'),
    5: t('addProfile.linksDetails'),
  };

  return (
    <div className="screen active edit-profile-screen">
      <FlowHeader title={t('addProfile.title')} onBack={onClose} />
      <div className="edit-profile-content">
        <StepHeader t={t} step={step} total={TOTAL_STEPS} title={stepTitles[step]} />

        {/* Missing required fields (after a blocked Next/Submit) */}
        {missingNow.length > 0 && (
          <div className="error-message" style={{ marginBottom: '16px' }}>
            {t('addProfile.missingFields', { list: missingNow.join(', ') })}
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="error-message" style={{ marginBottom: '16px' }}>
            {error}
          </div>
        )}

        {/* Step content */}
        <div style={{ minHeight: '200px' }}>
          {renderStepContent()}
        </div>

        {/* Navigation buttons */}
        <StepActions
          back={step === 1 ? { label: t('editProfile.cancel'), onClick: onClose } : { label: t('addProfile.back'), onClick: goBack }}
          next={step < TOTAL_STEPS
            ? { label: t('signup.next'), onClick: goNext }
            : { label: loading ? t('addProfile.submitting') : t('addProfile.submitApplication'), onClick: handleSubmit, disabled: loading }}
        />
      </div>
    </div>
  );
};

export default AddProfileScreen;
