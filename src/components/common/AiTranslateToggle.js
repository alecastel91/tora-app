import React, { useState } from 'react';
import { useLanguage } from '../../contexts/LanguageContext';
import { aiConsentState, setAiConsent } from '../../utils/aiConsent';

/** Settings switch for Translate with Claude: the answer to the one-time notice, changeable any time. */
const AiTranslateToggle = ({ accountId }) => {
  const { t } = useLanguage();
  const [on, setOn] = useState(() => aiConsentState('translate', accountId) === true);
  return (
    <div className="settings-item">
      <label className="settings-toggle">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => { setAiConsent('translate', accountId, e.target.checked); setOn(e.target.checked); }}
        />
        <span>{t('settingsExtra.aiTranslateToggle')}</span>
      </label>
    </div>
  );
};

export default AiTranslateToggle;
