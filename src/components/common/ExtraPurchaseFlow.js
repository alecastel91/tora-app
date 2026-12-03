import React, { useState } from 'react';
import StripeCheckout from './StripeCheckout';
import CheckoutTerms from './CheckoutTerms';
import { useAppContext } from '../../contexts/AppContext';
import { useLanguage } from '../../contexts/LanguageContext';

/**
 * The checkout + success half of an extra purchase, shared by ExtrasShop and
 * LimitReachedModal so the purchase behavior can never drift between the two
 * surfaces. The parent owns the surrounding modal chrome.
 */
const ExtraPurchaseFlow = ({ item, onClose }) => {
  const { t } = useLanguage();
  const { user, reloadProfileData, billingCurrency } = useAppContext();
  const [done, setDone] = useState(false);
  const [quote, setQuote] = useState(null);

  if (done) {
    return (
      <>
        <p className="extras-success">{t('premium.extrasSuccess')}</p>
        <button className="btn btn-primary btn-full" onClick={onClose}>{t('common.gotIt')}</button>
      </>
    );
  }
  // Same legal block as the subscription summary (timing, no refunds,
  // Terms + tokushōhō); the EU waiver tick comes with StripeCheckout.
  return (
    <>
      <CheckoutTerms kind="extra" quote={quote} />
      <StripeCheckout
        key={`${user?.id}|${item.key}`}
        profileId={user?.id}
        extraItem={item.key}
        currency={billingCurrency}
        onQuote={setQuote}
        onSuccess={async () => {
          setDone(true);
          try { await reloadProfileData(); } catch { /* poll will catch up */ }
        }}
      />
    </>
  );
};

export default ExtraPurchaseFlow;
