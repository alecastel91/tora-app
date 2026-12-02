import React, { useState } from 'react';
import AuthScreenShell from '../common/AuthScreenShell';
import apiService from '../../services/api';
import { useLanguage } from '../../contexts/LanguageContext';
import { authErrorText } from '../../utils/authErrors';

const ResetPasswordScreen = ({ token, onBackToLogin }) => {
  const { t } = useLanguage();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    if (newPassword.length < 6) {
      setError(t('auth.passwordMinLength'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('auth.passwordsDontMatch'));
      return;
    }
    setLoading(true);
    try {
      await apiService.resetPassword(token, newPassword);
      setSuccess(true);
    } catch (err) {
      setError(authErrorText(err, t, { fallbackKey: 'auth.resetFailed' }));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthScreenShell subtitle={t('auth.chooseNewPassword')}>
      {success ? (
        <div className="bg-transparent">
          <div className="bg-green-500/10 border border-green-500/40 rounded-lg px-5 py-6 mb-6 text-white text-[14px] leading-relaxed">
            {t('auth.passwordUpdated')}
          </div>
          <button
            type="button"
            onClick={onBackToLogin}
            className="w-full py-3.5 bg-infrared/[0.08] border border-infrared/45 rounded-xl text-white text-[11px] font-semibold uppercase tracking-[0.15em] font-tech cursor-pointer transition-all duration-300 hover:bg-infrared/15 hover:border-infrared/70 active:scale-[0.98]"
          >
            {t('auth.goToLogin')}
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="bg-transparent">
          {error && (
            <div className="bg-red-500/10 border border-red-500/50 rounded-lg px-4 py-3 mb-6 text-red-400 text-[13px] leading-relaxed">
              {error}
            </div>
          )}

          <div className="mb-4">
            <input
              type="password"
              name="newPassword"
              placeholder={t('auth.newPasswordPlaceholder')}
              aria-label={t('auth.newPassword')}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              minLength={6}
              className="w-full px-4 py-3 bg-[#0a0a0e] border border-white/10 rounded-xl text-white text-sm placeholder:text-white/35 focus:outline-none focus:border-infrared/60 focus:bg-[#0c0c11] transition-colors duration-300"
            />
          </div>

          <div className="mb-6">
            <input
              type="password"
              name="confirmPassword"
              placeholder={t('auth.confirmNewPassword')}
              aria-label={t('auth.confirmNewPassword')}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              className="w-full px-4 py-3 bg-[#0a0a0e] border border-white/10 rounded-xl text-white text-sm placeholder:text-white/35 focus:outline-none focus:border-infrared/60 focus:bg-[#0c0c11] transition-colors duration-300"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3.5 bg-infrared/[0.08] border border-infrared/45 rounded-xl text-white text-[11px] font-semibold uppercase tracking-[0.15em] font-tech cursor-pointer transition-all duration-300 hover:bg-infrared/15 hover:border-infrared/70 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? t('auth.resetting') : t('auth.resetPassword')}
          </button>

          <div className="text-center mt-5 text-[13px] font-normal">
            <button
              type="button"
              onClick={onBackToLogin}
              className="text-gray-400 hover:text-white underline bg-transparent border-none cursor-pointer font-normal transition-colors duration-200"
            >
              {t('auth.backToLogin')}
            </button>
          </div>
        </form>
      )}
    </AuthScreenShell>
  );
};

export default ResetPasswordScreen;
