import React, { useCallback, useEffect, useState } from 'react';
import apiService from '../../services/api';
import { useLanguage } from '../../contexts/LanguageContext';
import { appConfirm } from '../../utils/dialogs';
import { showToast } from '../../utils/toast';
import { formatEventDate } from '../../utils/dates';
import { formatMoney } from '../../utils/money';
import Modal from './Modal';
import MakeOfferModal from './MakeOfferModal';

// Close to the server's check (a top-level domain of 2+ letters), so a bad address is caught here.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/;
const STATUS_KEYS = {
  WAITING: 'externalOffer.statusWaiting',
  DELIVERED: 'externalOffer.statusDelivered',
  EXPIRED: 'externalOffer.statusExpired',
  WITHDRAWN: 'externalOffer.statusWithdrawn',
};
const row = 'flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-[#101015] px-4 py-3 text-left';

/* A promoter or venue books an artist who is not on TORA: name, email and
   the email's language, then the usual offer form. The offer reaches the
   artist by email and lands in Bookings, still an offer to answer, once
   TORA accepts their application. Below, the
   offers sent this way, the waiting ones withdrawable (server:
   routes/externalOffers.js). */
const ExternalOffers = ({ booker, isActive = true }) => {
  const { t, language, availableLanguages } = useLanguage();
  const [offers, setOffers] = useState([]);
  const [askOpen, setAskOpen] = useState(false);
  const [draft, setDraft] = useState({ name: '', email: '', lang: language });
  const [draftError, setDraftError] = useState('');
  const [outsider, setOutsider] = useState(null);
  const [formKey, setFormKey] = useState(0); // a fresh offer form for each artist
  const [busy, setBusy] = useState(null); // offer id being withdrawn
  const [showHow, setShowHow] = useState(false);

  const load = useCallback(() => {
    apiService.getExternalOffers(booker.id).then((r) => setOffers(r.offers || [])).catch(() => {});
  }, [booker.id]);
  // Bookings stays mounted while hidden: load when it is on screen.
  useEffect(() => { if (isActive) load(); }, [isActive, load]);

  const openAsk = () => {
    setDraft({ name: '', email: '', lang: language });
    setDraftError('');
    setAskOpen(true);
  };
  const toForm = (e) => {
    e.preventDefault();
    const name = draft.name.trim();
    const email = draft.email.trim();
    if (!name) setDraftError(t('externalOffer.nameRequired'));
    else if (!EMAIL.test(email)) setDraftError(t('externalOffer.invalidEmail'));
    else {
      setAskOpen(false);
      setFormKey((k) => k + 1);
      setOutsider({ name, email, lang: draft.lang });
    }
  };
  const withdraw = async (offer) => {
    if (busy || !(await appConfirm(t('externalOffer.withdrawConfirm', { name: offer.artistName })))) return;
    setBusy(offer.id);
    try {
      await apiService.withdrawExternalOffer(offer.id, booker.id);
    } catch (err) {
      // Delivered or expired meanwhile: the reload shows that, nothing failed.
      if (err.code !== 'NOT_WAITING') showToast('externalOffer.withdrawFailed');
    }
    setBusy(null);
    load();
  };

  return (
    <section className="mb-4 mt-3 flex flex-col gap-2" aria-label={t('externalOffer.listTitle')}>
      {/* The title starts the offer; the arrow opens how it works, folded by default to keep Bookings short. */}
      <div className="rounded-2xl border border-white/10 bg-[#101015]">
        <div className="flex items-center gap-1 pr-2">
          <button type="button" className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-4 py-3 text-left" onClick={openAsk}>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/15 text-[20px] text-white">+</span>
            <span className="min-w-0 text-[14px] font-semibold text-white">{t('externalOffer.start')}</span>
          </button>
          <button
            type="button"
            className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-white/50 hover:text-white"
            aria-expanded={showHow}
            aria-label={t(showHow ? 'profile.seeLess' : 'profile.seeMore')}
            onClick={() => setShowHow((v) => !v)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`h-4 w-4 transition-transform ${showHow ? 'rotate-180' : ''}`} aria-hidden="true">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>
        {showHow && (
          <div className="flex flex-col gap-1 px-4 pb-3 pl-[68px]">
            <span className="block text-[12px] text-white/55">{t('externalOffer.startHint')}</span>
            <span className="block text-[12px] text-white/75">{t('externalOffer.rewardHint')}</span>
          </div>
        )}
      </div>

      {offers.map((o) => (
        <div key={o.id} className={row}>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold text-white">{o.artistName}</span>
            <span className="block text-[12px] text-white/55">
              {[o.eventName, formatEventDate(o.date, t('dateFormat.locale')), o.fee != null && formatMoney(o.fee, o.currency)].filter(Boolean).join(' · ')}
            </span>
            <span className={`block text-[12px] ${o.status === 'DELIVERED' ? 'text-[#43E97B]' : 'text-white/40'}`}>{t(STATUS_KEYS[o.status] || STATUS_KEYS.WAITING)}</span>
          </span>
          {o.status === 'WAITING' && (
            <button type="button" className="btn btn-sm btn-outline shrink-0" disabled={busy === o.id} onClick={() => withdraw(o)}>
              {busy === o.id ? '...' : t('externalOffer.withdraw')}
            </button>
          )}
        </div>
      ))}

      <Modal isOpen={askOpen} onClose={() => setAskOpen(false)} title={t('externalOffer.title')}>
        <form onSubmit={toForm} className="flex flex-col gap-3">
          <p className="text-[13px] text-white/65">{t('externalOffer.startHint')}</p>
          {draftError && <div className="error-message">{draftError}</div>}
          <label className="form-group">
            <span>{t('externalOffer.name')}</span>
            <input className="form-input" value={draft.name} maxLength={100} autoComplete="off"
              onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <label className="form-group">
            <span>{t('externalOffer.email')}</span>
            <input className="form-input" type="email" inputMode="email" autoCapitalize="none" value={draft.email}
              onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
          </label>
          <label className="form-group">
            <span>{t('externalOffer.lang')}</span>
            <select className="form-input" value={draft.lang} onChange={(e) => setDraft({ ...draft, lang: e.target.value })}>
              {availableLanguages.map((l) => <option key={l.code} value={l.code}>{l.nativeName}</option>)}
            </select>
          </label>
          <button type="submit" className="btn btn-primary">{t('externalOffer.continue')}</button>
        </form>
      </Modal>

      <MakeOfferModal
        // Nothing from an abandoned form carries over to the next artist.
        key={formKey}
        isOpen={!!outsider}
        outsider={outsider}
        onClose={() => setOutsider(null)}
        onSuccess={() => {
          showToast('externalOffer.sent', { name: outsider?.name });
          load();
        }}
      />
    </section>
  );
};

export default ExternalOffers;
