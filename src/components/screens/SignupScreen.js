import React, { useEffect, useState } from 'react';
import apiService from '../../services/api';
import { genresList, zones, countriesByZone, citiesByCountry } from '../../data/profiles';
import { useLanguage } from '../../contexts/LanguageContext';
import { authErrorText } from '../../utils/authErrors';
import { appConfirm } from '../../utils/dialogs';

const SignupScreen = ({ onSignupSuccess, onSwitchToLogin, initialCode = '' }) => {
  const { t } = useLanguage();
  const [step, setStep] = useState(1); // 1: Basic info, 2: Profile details
  const [formData, setFormData] = useState({
    // Step 1 - Account
    email: '',
    password: '',
    confirmPassword: '',
    marketingConsent: false,
    // Step 2 - Profile
    name: '',
    role: 'ARTIST',
    zone: '',
    city: '',
    country: '',
    genres: []
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [customCity, setCustomCity] = useState('');
  const [showCustomCityInput, setShowCustomCityInput] = useState(false);
  const [invitationCode, setInvitationCode] = useState(initialCode);
  const [invitationData, setInvitationData] = useState(null);
  const [validatingCode, setValidatingCode] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [validatedCode, setValidatedCode] = useState('');
  // A profile an agent built for this artist (invitation `draft`): any address
  // works, and the artist may decline it instead.
  const draft = invitationData?.draft || null;
  const emailLocked = !!(invitationData?.email && !draft);
  const [declined, setDeclined] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [declineError, setDeclineError] = useState('');
  const decline = async () => {
    if (declining || loading || !(await appConfirm(t('signup.draftDeclineConfirm'), { danger: true, confirmLabel: t('signup.draftDecline') }))) return;
    setDeclining(true);
    setDeclineError('');
    try {
      await apiService.declineInvitation(invitationCode.trim());
      // A reload must not reopen this form with a code that no longer exists.
      window.history.replaceState({}, '', '/');
      setDeclined(true);
    } catch (err) {
      // 404: the agent made a new link, or the profile was already taken over.
      setDeclineError(t(err?.response?.status === 404 ? 'signup.invalidCode' : 'signup.draftDeclineFailed'));
    } finally {
      setDeclining(false);
    }
  };

  const validateCode = async (code) => {
    // Already checked: the server allows a few checks an hour, so a blur on the
    // field must not spend one (and lose a valid invitation to a 429).
    if (invitationData && code?.trim() === validatedCode) return invitationData;
    if (!code || code.length < 5) {
      setInvitationData(null);
      setCodeError('');
      return null;
    }
    setValidatingCode(true);
    setCodeError('');
    try {
      const API_URL = import.meta.env.VITE_API_URL || '/api';
      const response = await fetch(`${API_URL}/invitations/validate/${code}`);
      if (response.status === 429) {
        setCodeError(t('auth.tooManyAttempts'));
        return null;
      }
      const data = await response.json();
      if (data.valid) {
        setInvitationData(data);
        setValidatedCode(code.trim());
        setFormData(prev => ({
          ...prev,
          email: data.email || prev.email
        }));
        return data;
      }
      setInvitationData(null);
      setCodeError(t('signup.invalidCode')); // the server only ever says "Invalid invitation code"
    } catch (err) {
      setCodeError(t('signup.couldNotValidate'));
    } finally {
      setValidatingCode(false);
    }
    return null;
  };

  // A code from the invitation link (?code=) is checked as soon as the screen
  // opens, so the account it pre-created is claimed instead of re-asking for
  // the profile.
  useEffect(() => {
    if (initialCode) validateCode(initialCode);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleChange = (e) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
  };

  const toggleGenre = (genre) => {
    setFormData(prev => ({
      ...prev,
      genres: prev.genres.includes(genre)
        ? prev.genres.filter(g => g !== genre)
        : [...prev.genres, genre]
    }));
  };

  // Cascading dropdown handlers
  const handleZoneChange = (zone) => {
    setFormData({
      ...formData,
      zone,
      country: '', // Reset country when zone changes
      city: ''     // Reset city when zone changes
    });
    setShowCustomCityInput(false);
    setCustomCity('');
  };

  const handleCountryChange = (country) => {
    setFormData({
      ...formData,
      country,
      city: '' // Reset city when country changes
    });
    setShowCustomCityInput(false);
    setCustomCity('');
  };

  const handleCityChange = (city) => {
    if (city === 'Other') {
      setShowCustomCityInput(true);
      setFormData({ ...formData, city: customCity });
    } else {
      setShowCustomCityInput(false);
      setCustomCity('');
      setFormData({ ...formData, city });
    }
  };

  const handleCustomCityChange = (value) => {
    setCustomCity(value);
    setFormData({ ...formData, city: value });
  };

  // Get available countries based on selected zone
  const availableCountries = formData.zone ? countriesByZone[formData.zone] || [] : [];

  // Get available cities based on selected country
  const availableCities = formData.country ? citiesByCountry[formData.country] || [] : [];

  const handleNextStep = async (e) => {
    e.preventDefault();
    setError('');

    // Validate passwords
    if (formData.password !== formData.confirmPassword) {
      setError(t('auth.passwordsDontMatch'));
      return;
    }

    if (formData.password.length < 6) {
      setError(t('auth.passwordMinLength'));
      return;
    }

    // The server refuses every signup without a code, so don't let Step 2 be
    // filled in for nothing.
    if (!invitationCode.trim()) {
      setError(t('auth.invitationCodeRequired'));
      return;
    }

    // A code typed without leaving the field (Enter) has not been checked yet:
    // check it now. With a code entered we never fall through to Step 2.
    const invitation = invitationData
      || (invitationCode.trim() ? await validateCode(invitationCode.trim()) : null);
    if (invitationCode.trim() && !invitation) return;

    // If invitation code is present, skip Step 2 — profile already exists
    if (invitation) {
      setLoading(true);
      try {
        const signupData = {
          email: formData.email,
          password: formData.password,
          invitationCode: invitationCode,
          marketingConsent: formData.marketingConsent
        };

        const data = await apiService.signup(signupData);
        onSignupSuccess(data);
      } catch (err) {
        setError(draft && err.response?.data?.code === 'EMAIL_TAKEN'
          ? t('signup.draftEmailTaken')
          : authErrorText(err, t, { fallbackKey: 'signup.failed', signup: true }));
        setLoading(false);
      }
      return;
    }

    // No invitation — go to Step 2 for manual profile setup
    setStep(2);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      // Combine city and country into location string
      const location = formData.city && formData.country
        ? `${formData.city}, ${formData.country}`
        : '';

      // Remove temporary fields and add location
      const { confirmPassword, zone, ...signupData } = formData;
      signupData.location = location;
      if (invitationCode) {
        signupData.invitationCode = invitationCode;
      }

      const data = await apiService.signup(signupData);

      // Save user data and redirect
      onSignupSuccess(data);
    } catch (err) {
      setError(authErrorText(err, t, { fallbackKey: 'signup.failed', signup: true }));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-screen">
      <div aria-hidden className="auth-cover" />
      <div className="auth-container">
        <div className="auth-header">
          <img src="/tora_logo_white.png" alt="TORA" className="auth-logo" />
          <p className="auth-subtitle">WHERE MUSIC MEETS</p>
        </div>

        {declined ? (
          <div className="auth-form">
            <h2>{t('signup.draftDeclinedTitle')}</h2>
            <p className="text-sm leading-relaxed text-white/70">{t('signup.draftDeclined')}</p>
            <button type="button" className="btn btn-outline btn-full mt-4" onClick={onSwitchToLogin}>{t('auth.backToLogin')}</button>
          </div>
        ) : step === 1 ? (
          // Step 1: Account Info
          <form className="auth-form" onSubmit={handleNextStep}>
            <h2>{t('signup.activateTitle')}</h2>
            {!invitationData && <div className="step-indicator">{t('addProfile.stepOf', { n: 1, m: 2 })}</div>}

            {error && (
              <div className="error-message">
                {error}
              </div>
            )}

            <div className="form-group">
              <label>{t('signup.invitationCode')}</label>
              <div className="invitation-code-row">
                <input
                  type="text"
                  placeholder={t('signup.enterInvitationCode')}
                  aria-label={t('signup.invitationCode')}
                  value={invitationCode}
                  onChange={(e) => setInvitationCode(e.target.value)}
                  onBlur={() => validateCode(invitationCode)}
                  className="form-input"
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-validate"
                  onClick={() => validateCode(invitationCode)}
                  disabled={validatingCode || !invitationCode}
                >
                  {validatingCode ? '...' : t('signup.validate')}
                </button>
              </div>
              {codeError && (
                <div className="invitation-error">{codeError}</div>
              )}
              {draft ? (
                <div className="invitation-success">
                  {draft.agentName
                    ? t('signup.draftReady', { agent: draft.agentName, artist: draft.artistName })
                    : t('signup.draftReadyNoAgent', { artist: draft.artistName })}
                  {draft.agentName && <small className="mt-1 block opacity-80">{t('signup.draftConsent', { agent: draft.agentName })}</small>}
                </div>
              ) : invitationData && (
                <div className="invitation-success">
                  {invitationData.firstName && invitationData.packageLabel
                    ? t('signup.invitationWelcomePackage', { name: invitationData.firstName, package: invitationData.packageLabel })
                    : invitationData.firstName
                      ? t('signup.invitationWelcome', { name: invitationData.firstName })
                      : t('signup.invitationReady')}
                </div>
              )}
            </div>

            <div className="form-group">
              <input
                type="email"
                name="email"
                placeholder={t('auth.email')}
                aria-label={t('auth.email')}
                autoComplete="email"
                value={formData.email}
                onChange={handleChange}
                required
                readOnly={emailLocked}
                className={`form-input ${emailLocked ? 'form-input-readonly' : ''}`}
              />
            </div>

            <div className="form-group">
              <input
                type="password"
                name="password"
                placeholder={t('signup.passwordPlaceholder')}
                aria-label={t('auth.password')}
                autoComplete="new-password"
                value={formData.password}
                onChange={handleChange}
                required
                className="form-input"
              />
            </div>

            <div className="form-group">
              <input
                type="password"
                name="confirmPassword"
                placeholder={t('auth.confirmPassword')}
                aria-label={t('auth.confirmPassword')}
                autoComplete="new-password"
                value={formData.confirmPassword}
                onChange={handleChange}
                required
                className="form-input"
              />
            </div>

            <p className="signup-terms-notice">
              {t('signup.termsBefore')}{' '}
              <a href="https://torahub.io/terms" target="_blank" rel="noopener noreferrer">{t('signup.termsOfService')}</a>
              {' '}{t('signup.and')}{' '}
              <a href="https://torahub.io/privacy" target="_blank" rel="noopener noreferrer">{t('signup.privacyPolicy')}</a>.
              {t('signup.termsReaffirm')}
            </p>

            <label className="signup-marketing-consent">
              <input
                type="checkbox"
                name="marketingConsent"
                checked={formData.marketingConsent}
                onChange={(e) => setFormData({ ...formData, marketingConsent: e.target.checked })}
              />
              <span>
                {t('signup.marketingConsent')}
                <small> {t('signup.marketingConsentSmall')}</small>
              </span>
            </label>

            <button
              type="submit"
              className="btn btn-primary btn-full"
              disabled={loading || declining}
            >
              {loading ? t('signup.creatingAccount') : invitationData ? t('signup.createAccount') : t('signup.next')}
            </button>

            {draft && (
              <>
                <button type="button" className="btn-link mt-3 block text-sm" onClick={decline} disabled={declining || loading} aria-busy={declining}>
                  {declining ? '…' : t('signup.draftNotMe')}
                </button>
                {declineError && <p className="mt-1 text-xs text-[#FF5757]" role="alert">{declineError}</p>}
              </>
            )}

            <div className="auth-footer">
              <p>{t('signup.alreadyMember')}</p>
              <button
                type="button"
                className="btn-link"
                onClick={onSwitchToLogin}
              >
                {t('auth.logIn')}
              </button>
            </div>
          </form>
        ) : (
          // Step 2: Profile Info
          <form className="auth-form" onSubmit={handleSubmit}>
            <h2>{t('signup.completeProfile')}</h2>
            <div className="step-indicator">{t('addProfile.stepOf', { n: 2, m: 2 })}</div>

            {error && (
              <div className="error-message">
                {error}
              </div>
            )}

            <div className="form-group">
              <input
                type="text"
                name="name"
                placeholder={t('signup.namePlaceholder')}
                aria-label={t('signup.namePlaceholder')}
                autoComplete="name"
                value={formData.name}
                onChange={handleChange}
                required
                className="form-input"
              />
            </div>

            <div className="form-group">
              <label>{t('signup.iAmA')}</label>
              <div className="role-selector">
                {['ARTIST', 'VENUE', 'PROMOTER', 'AGENT'].map(role => (
                  <button
                    key={role}
                    type="button"
                    className={`role-option ${formData.role === role ? 'active' : ''}`}
                    onClick={() => setFormData({ ...formData, role })}
                  >
                    {role}
                  </button>
                ))}
              </div>
            </div>

            {/* Cascading Location Dropdowns */}
            <div className="form-group">
              <label>{t('editProfile.zone')}</label>
              <select
                value={formData.zone || ''}
                onChange={(e) => handleZoneChange(e.target.value)}
                required
                className="form-input"
              >
                <option value="">{t('editProfile.selectZone')}</option>
                {zones.map(zone => (
                  <option key={zone} value={zone}>{zone}</option>
                ))}
              </select>
            </div>

            {formData.zone && (
              <div className="form-group">
                <label>{t('editProfile.country')}</label>
                <select
                  value={formData.country || ''}
                  onChange={(e) => handleCountryChange(e.target.value)}
                  required
                  className="form-input"
                >
                  <option value="">{t('editProfile.selectCountry')}</option>
                  {availableCountries.map(country => (
                    <option key={country} value={country}>{country}</option>
                  ))}
                </select>
              </div>
            )}

            {formData.country && (
              <div className="form-group">
                <label>{t('editProfile.city')}</label>
                <select
                  value={formData.city || ''}
                  onChange={(e) => handleCityChange(e.target.value)}
                  required
                  className="form-input"
                >
                  <option value="">{t('editProfile.selectCity')}</option>
                  {availableCities.map(city => (
                    <option key={city} value={city}>{city}</option>
                  ))}
                </select>
              </div>
            )}

            {showCustomCityInput && (
              <div className="form-group">
                <label>{t('editProfile.enterCityName')}</label>
                <input
                  type="text"
                  value={customCity}
                  onChange={(e) => handleCustomCityChange(e.target.value)}
                  placeholder={t('editProfile.enterCityPlaceholder')}
                  aria-label={t('editProfile.enterCityName')}
                  autoComplete="address-level2"
                  required
                  className="form-input"
                />
              </div>
            )}

            <div className="form-group">
              <label>{t('signup.selectGenresOptional')}</label>
              <div className="genre-selector">
                {genresList.map(genre => (
                  <button
                    key={genre}
                    type="button"
                    className={`genre-chip ${formData.genres.includes(genre) ? 'active' : ''}`}
                    onClick={() => toggleGenre(genre)}
                  >
                    {genre}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setStep(1)}
              >
                Back
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={loading}
              >
                {loading ? t('signup.creatingAccount') : t('signup.signUp')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default SignupScreen;