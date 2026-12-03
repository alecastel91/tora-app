import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import ExtraPurchaseFlow from './ExtraPurchaseFlow';
import { extrasFor, extraPriceLabel } from '../../utils/extras';
import { planLabel } from '../../utils/subscription';
import { useAppContext } from '../../contexts/AppContext';
import { useLanguage } from '../../contexts/LanguageContext';

/**
 * Shared "limit reached" dialog (daily likes / monthly connections / monthly
 * offers for free venues and promoters). Offers
 * the matching one-off extras right here — the highest-intent moment — plus
 * the Upgrade path to the full TORA Premium page.
 */
// [title, message, usage line] for the limit hit; connections for an unknown type.
const limitCopy = (type, data, t) => {
  const n = data?.limit;
  if (type === 'likes') return [t('search.dailyLikeLimitReached'), t('search.dailyLikeLimitMessage'), t('search.likesPerDay', { n })];
  // data.resetDate: the first of next month, already formatted by the caller.
  if (type === 'offers') return [t('offer.limitTitle'), t('offer.limitMessage', { n, date: data?.resetDate }), `${t('premium.sendOffers')} · ${t('premium.perMonth', { n })}`];
  return [t('search.monthlyConnectionLimitReached'), t('search.monthlyConnectionLimitMessage'), t('search.connectionsPerMonth', { n })];
};

const LimitReachedModal = ({ type, data, onClose, onOpenPremium }) => {
  const { t } = useLanguage();
  const { billingCurrency, user } = useAppContext();
  const [buying, setBuying] = useState(null);

  const [title, message, usageLine] = limitCopy(type, data, t);
  const extras = extrasFor(user, type);

  return createPortal(
    <div className="modal-overlay rep-request-modal" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{buying ? `${t(`premium.${buying.labelKey}`)} · ${extraPriceLabel(buying, billingCurrency)}` : title}</h3>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          {buying ? (
            <ExtraPurchaseFlow item={buying} onClose={onClose} />
          ) : (
            <>
              <p className="limit-modal-message">{message}</p>
              <p className="limit-modal-usage">
                {t('search.currentPlan')} <strong>{planLabel(t, data?.tier)}</strong> · {usageLine}
              </p>

              {extras.length > 0 && (
                <>
                  <p className="limit-modal-extras-label">{t('premium.extrasTitle')}</p>
                  <div className="extras-grid">
                    {extras.map((item) => (
                      <button key={item.key} type="button" className="extras-card" onClick={() => setBuying(item)}>
                        <span className="extras-card-label">{t(`premium.${item.labelKey}`)}</span>
                        <span className="extras-card-price">{extraPriceLabel(item, billingCurrency)}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              <button
                className="btn btn-primary btn-full limit-modal-upgrade"
                onClick={() => { onClose(); if (onOpenPremium) onOpenPremium(); }}
              >
                {t('search.upgrade')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
    , document.body
  );
};

export default LimitReachedModal;
