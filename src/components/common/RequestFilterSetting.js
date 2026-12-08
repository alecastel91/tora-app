import React, { useState } from 'react';
import { useAppContext } from '../../contexts/AppContext';
import { useLanguage } from '../../contexts/LanguageContext';
import apiService from '../../services/api';
import { appAlert } from '../../utils/dialogs';

// Opened from the Requests tab. Venues and promoters choose which artists'
// connection requests reach the main Requests list; the rest wait in the
// filtered folder, unnotified.
// Server rule: tora-backend/src/utils/requestFilter.js. Free for every tier.
const OPTIONS = ['EVERYONE', 'GENRES', 'CIRCLE'];
export const REQUEST_FILTER_DEFAULT = 'GENRES';
export const canSetRequestFilter = (role) => role === 'VENUE' || role === 'PROMOTER';

const RequestFilterSetting = ({ onSaved }) => {
  const { user, userProfiles, updateUser } = useAppContext();
  const { t } = useLanguage();
  const [saving, setSaving] = useState(false);
  const current = user?.requestFilter || REQUEST_FILTER_DEFAULT;

  const choose = async (value) => {
    if (saving || value === current) return;
    setSaving(true);
    try {
      const updated = await apiService.updateProfile(user.id, { requestFilter: value });
      const saved = updated?.profile || updated;
      // The list form keeps whichever profile is active now: a profile switch
      // while this save was in flight must not be undone by its answer. The
      // answer is merged over the loaded profile, never swapped in whole.
      updateUser(userProfiles.map((p) => (p.id === saved.id ? { ...p, ...saved } : p)));
      onSaved?.();
    } catch (error) {
      console.error('Failed to save the request filter:', error);
      appAlert(t('requestFilter.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {OPTIONS.map((value) => {
        const active = current === value;
        return (
          <button
            key={value}
            type="button"
            disabled={saving}
            onClick={() => choose(value)}
            aria-pressed={active}
            className={`text-left px-3.5 py-3 rounded-xl border transition-colors ${
              active ? 'border-infrared/60 bg-infrared/10' : 'border-white/10 bg-transparent hover:bg-white/5'
            }`}
          >
            <span className={`block text-xs font-tech uppercase tracking-[0.08em] ${active ? 'text-infrared' : 'text-white/70'}`}>
              {t(`requestFilter.${value}.label`)}
            </span>
            <span className="block mt-1 text-[11px] text-white/40">{t(`requestFilter.${value}.hint`)}</span>
          </button>
        );
      })}
      <small className="block text-[11px] text-white/40">{t('requestFilter.note')}</small>
    </div>
  );
};

export default RequestFilterSetting;
