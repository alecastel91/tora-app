import React from 'react';
import { useLanguage } from '../../contexts/LanguageContext';

/**
 * A list that failed to load: says so and offers Retry, so a network error
 * never reads as "nothing here". `children`: another way out, under Retry.
 */
const LoadError = ({ onRetry, className = 'py-10', children }) => {
  const { t } = useLanguage();
  return (
    <div className={`flex flex-col items-center gap-3 text-center ${className}`}>
      <p className="m-0 text-sm text-white/50">{t('common.loadFailed')}</p>
      <button type="button" className="btn btn-outline btn-sm" onClick={onRetry}>{t('common.retry')}</button>
      {children}
    </div>
  );
};

export default LoadError;
