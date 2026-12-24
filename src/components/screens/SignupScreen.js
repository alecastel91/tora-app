import React, { useEffect, useRef, useState } from 'react';
import apiService from '../../services/api';
import { useLanguage } from '../../contexts/LanguageContext';
import { authErrorText } from '../../utils/authErrors';
import { appConfirm } from '../../utils/dialogs';

const SignupScreen = ({ onSignupSuccess, onSwitchToLogin, initialCode = '' }) => {
  const { t } = useLanguage();
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    confirmPassword: '',
    marketingConsent: false,
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [invitationCode, setInvitationCode] = useState(initialCode);
  const [invitationData, setInvitationData] = useState(null);
  const [validatingCode, setValidatingCode] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [validatedCode, setValidatedCode] = useState('');
  // A profile an agent built for this artist (invitation `draft`): the artist
  // may decline it instead. Every invitation that carries an address, a draft's
  // included, is claimed only with that address (server: EMAIL_MISMATCH). A
  // draft is approved only with an address, so the field is always locked.
  const draft = invitationData?.draft || null;
  const emailLocked = !!invitationData?.email;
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

  // The check in flight ({ code, promise }): a blur and the Create account
  // click that caused it share one request, and an older code's late answer
  // never lands over a newer one.
  const checking = useRef(null);
  const validateCode = async (code) => {
    // Already checked: the server allows a few checks an hour, so a blur on the
    // field must not spend one (and lose a valid invitation to a 429).
    const trimmed = code?.trim() || '';
    if (invitationData && trimmed === validatedCode) return invitationData;
    if (checking.current?.code === trimmed) return checking.current.promise;
    if (trimmed.length < 5) {
      checking.current = null; // an older check still out answers nobody
      setValidatingCode(false);
      setInvitationData(null);
      // Too short to be a code: say so, or Create account would do nothing at all.
      setCodeError(trimmed ? t('signup.invalidCode') : '');
      return null;
    }
    setValidatingCode(true);
    const mine = { code: trimmed };
    mine.promise = checkCode(trimmed, () => checking.current === mine)
      .finally(() => { if (checking.current === mine) { checking.current = null; setValidatingCode(false); } });
    checking.current = mine;
    return mine.promise;
  };
  const checkCode = async (trimmed, current) => {
    setCodeError('');
    try {
      const data = await apiService.validateInvitation(trimmed);
      if (!current()) return null;
      // A draft without an address is one signup refuses (EMAIL_MISMATCH):
      // never offer it, nor print "Sign up with null" (the server answers
      // invalid for it too).
      if (data.valid && !(data.draft && !data.email)) {
        setInvitationData(data);
        setValidatedCode(trimmed);
        setFormData(prev => ({
          ...prev,
          email: data.email || prev.email
        }));
        return data;
      }
      setInvitationData(null);
      setCodeError(t('signup.invalidCode')); // the server only ever says "Invalid invitation code"
    } catch (err) {
      if (!current()) return null;
      const status = err.response?.status;
      if (status === 429) setCodeError(t('auth.tooManyAttempts'));
      else if (status && status < 500) {
        // A refusal (404 { valid: false }) means the code is no good; a
        // server fault (5xx) only means it could not be checked.
        setInvitationData(null);
        setCodeError(t('signup.invalidCode'));
      } else setCodeError(t('signup.couldNotValidate'));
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

    // The server refuses every signup without a code.
    if (!invitationCode.trim()) {
      setError(t('auth.invitationCodeRequired'));
      return;
    }

    // A code typed without leaving the field (Enter) has not been checked yet:
    // check it now (validateCode answers from memory for the code already
    // checked, so a code changed since is never sent with the old invitation's
    // locked address). The invitation's profile already exists: the account
    // is created with it, no profile form.
    const invitation = await validateCode(invitationCode.trim());
    if (!invitation) return;

    setLoading(true);
    try {
      const signupData = {
        // The invited address (the field shows it locked); this render's formData may predate it.
        email: invitation.email || formData.email,
        password: formData.password,
        invitationCode: invitationCode,
        marketingConsent: formData.marketingConsent
      };

      const data = await apiService.signup(signupData);
      onSignupSuccess(data);
    } catch (err) {
      setError(invitation.draft && err.response?.data?.code === 'EMAIL_TAKEN'
        ? t('signup.draftEmailTaken')
        : authErrorText(err, t, { fallbackKey: 'signup.failed', signup: true }));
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
        ) : (
          <form className="auth-form" onSubmit={handleNextStep}>
            <h2>{t('signup.activateTitle')}</h2>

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
                    ? t('signup.draftReadyEmail', { agent: draft.agentName, artist: draft.artistName, email: invitationData.email })
                    : t('signup.draftReadyNoAgentEmail', { artist: draft.artistName, email: invitationData.email })}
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
              <a href="https://torahub.io/privacy" target="_blank" rel="noopener noreferrer">{t('signup.privacyPolicy')}</a>.{' '}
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
              {loading ? t('signup.creatingAccount') : t('signup.createAccount')}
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
        )}
      </div>
    </div>
  );
};

export default SignupScreen;