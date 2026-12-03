import React, { useState } from 'react';
import OverlayPortal from './OverlayPortal';
import ExtraPurchaseFlow from './ExtraPurchaseFlow';
import { extrasFor, extraPriceLabel } from '../../utils/extras';
import { useAppContext } from '../../contexts/AppContext';
import { useLanguage } from '../../contexts/LanguageContext';

// One-off extras: consumable top-ups for when a tier limit is hit.
// items: the extras to sell when the page already worked them out; else
// from available (/billing/status extras, when the page has it).
const ExtrasShop = ({ user, available, items: given }) => {
  const { t } = useLanguage();
  const { billingCurrency } = useAppContext();
  const [buying, setBuying] = useState(null); // item being purchased

  // Only extras that lift a limit this profile has: nothing on Yearly, offers
  // only for free venues and promoters.
  const items = given || extrasFor(user, undefined, available);
  if (!user || !items.length) return null;

  return (
    <div className="extras-shop">
      <h3 className="extras-title">{t('premium.extrasTitle')}</h3>
      <p className="extras-sub">{t('premium.extrasSub')}</p>

      {(user.extraLikes > 0 || user.extraConnections > 0 || user.extraOffers > 0) && (
        <p className="extras-balance">
          {t('premium.extrasBalance', {
            likes: user.extraLikes || 0,
            conn: user.extraConnections || 0,
            offers: user.extraOffers || 0,
          })}
        </p>
      )}

      <div className="extras-grid">
        {items.map((item) => (
          <button key={item.key} type="button" className="extras-card" onClick={() => setBuying(item)}>
            <span className="extras-card-label">{t(`premium.${item.labelKey}`)}</span>
            <span className="extras-card-price">{extraPriceLabel(item, billingCurrency)}</span>
          </button>
        ))}
      </div>

      {buying && (
        <OverlayPortal><div className="message-modal-overlay" onClick={() => setBuying(null)}>
          <div className="message-modal-bottom" onClick={(e) => e.stopPropagation()}>
            <h2 className="message-modal-title">
              {t(`premium.${buying.labelKey}`)} · {extraPriceLabel(buying, billingCurrency)}
            </h2>
            <ExtraPurchaseFlow item={buying} onClose={() => setBuying(null)} />
          </div>
        </div></OverlayPortal>
      )}
    </div>
  );
};

export default ExtrasShop;
