import React from 'react';
import { useLanguage } from '../../contexts/LanguageContext';

// Apple's own page for the member's subscriptions (opens the App Store on an iPhone).
const APPLE_SUBSCRIPTIONS_URL = 'https://apps.apple.com/account/subscriptions';

/** A plan bought on the iPhone: TORA cannot change or cancel it, Apple can. */
export default function AppStoreNote() {
  const { t } = useLanguage();
  return (
    <p className="premium-note" style={{ marginTop: 0 }}>
      {t('premium.billedByApple')}{' '}
      <a className="settings-quiet-link" href={APPLE_SUBSCRIPTIONS_URL} target="_blank" rel="noopener noreferrer">{t('premium.manageInAppStore')}</a>
    </p>
  );
}
