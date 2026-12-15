import React, { useEffect, useState } from 'react';
import { useLanguage } from '../../contexts/LanguageContext';
import apiService from '../../services/api';
import { showToast } from '../../utils/toast';
import { LinkIcon } from '../../utils/icons';
import PublicShareSheet, { ShareGlyph } from './PublicShareSheet';

export const PUBLIC_SITE = (import.meta.env.VITE_PUBLIC_SITE_URL || 'https://torahub.io').replace(/\/$/, '');
export const publicPageUrl = (slug) => `${PUBLIC_SITE}/@${slug}`;
// The website only reads prod: on beta every /@slug link and share image 404s,
// so beta shows a note in their place.
export const PUBLIC_SITE_REACHABLE = import.meta.env.VITE_TORA_ENV !== 'beta';
// Fired by the public page settings after a save, with { profileId, state }.
export const PUBLIC_PAGE_CHANGED = 'tora:public-page-changed';

const igStepKey = (profileId) => `tora:ig-bio-step:${profileId}`;
const readIgStep = (profileId) => { try { return localStorage.getItem(igStepKey(profileId)) === '1'; } catch { return false; } };

/* A member's own profile, any role: is my public page live, my link (one
   tap copies it), and the one step that makes the page work — putting the
   link in the Instagram bio. Publishing itself lives in Edit profile → Public
   page; this card only offers it. */
const PublicPageCard = ({ profile, onVerify, onEdit, onState, compact = false }) => {
  const { t } = useLanguage();
  const [state, setState] = useState(null);
  const [igDone, setIgDone] = useState(() => readIgStep(profile?.id));
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState(null);
    setIgDone(readIgStep(profile?.id));
    if (!profile?.id) return undefined;
    apiService.getPublicPage(profile.id)
      .then((s) => { if (!cancelled) { setState(s); onState?.(s); } })
      .catch(() => { if (!cancelled) setState(null); });
    return () => { cancelled = true; };
    // Saving the profile can change what the page shows, not whether it is live.
  }, [profile?.id, profile?.verifyStatus]);

  // On desktop the card sits beside the editor: a publish or a new link
  // saved there shows here at once.
  useEffect(() => {
    const onChanged = (e) => {
      if (e.detail?.profileId !== profile?.id) return;
      setState(e.detail.state);
      onState?.(e.detail.state);
    };
    window.addEventListener(PUBLIC_PAGE_CHANGED, onChanged);
    return () => window.removeEventListener(PUBLIC_PAGE_CHANGED, onChanged);
  }, [profile?.id, onState]);

  if (!state) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(publicPageUrl(state.slug));
      showToast('artistPage.linkCopied');
    } catch {
      window.prompt(t('artistPage.copyLink'), publicPageUrl(state.slug));
    }
  };

  const markIgDone = () => {
    try { localStorage.setItem(igStepKey(profile.id), '1'); } catch { /* private mode: the tick just won't stick */ }
    setIgDone(true);
  };

  if (state.problem === 'VERIFICATION_REQUIRED') {
    return (
      <button type="button" onClick={onVerify} className={`public-page-card w-full cursor-pointer text-left ${compact ? "" : "mb-5"}`}>
        <span className="public-page-dot bg-white/25" />
        <span className="min-w-0 flex-1 text-[13px] text-white/70">{t('artistPage.publishNeedsVerification')}</span>
        <span className="shrink-0 text-[12px] font-semibold text-infrared">{t('verify.verifyButton')}</span>
      </button>
    );
  }
  if (state.problem) return null;

  if (!state.enabled) {
    return (
      <button type="button" onClick={onEdit} className={`public-page-card w-full cursor-pointer text-left ${compact ? "" : "mb-5"}`}>
        <span className="public-page-dot bg-white/25" />
        <span className="min-w-0 flex-1 text-[13px] text-white/70">{t('artistPage.pageOff')}</span>
        <span className="shrink-0 text-[12px] font-semibold text-infrared">{t('artistPage.publish')}</span>
      </button>
    );
  }

  return (
    <div className={`flex flex-col gap-2.5 ${compact ? '' : 'mb-5'}`}>
      <div className="public-page-line">
        <span className="public-page-dot bg-[#00C875]" />
        <span className="min-w-0 flex-1 text-[13px] text-white/70">
          <span className="block truncate">{t('artistPage.pageLive')} · {publicPageUrl(state.slug).replace(/^https?:\/\//, '')}</span>
          {PUBLIC_SITE_REACHABLE ? (
            <a href={publicPageUrl(state.slug)} target="_blank" rel="noopener noreferrer" className="text-[12px] text-infrared no-underline hover:underline">
              {t('artistPage.seeWhatPeopleSee')}
            </a>
          ) : (
            <span className="block text-[12px] text-white/50">{t('artistPage.betaNoPublicSite')}</span>
          )}
        </span>
        {PUBLIC_SITE_REACHABLE && (<>
        <button type="button" onClick={copy} aria-label={t('artistPage.copyLink')} title={t('artistPage.copyLink')} className="public-page-copy">
          <LinkIcon />
        </button>
        <button type="button" onClick={() => setSharing(true)} aria-label={t('artistPage.share')} title={t('artistPage.share')} className="public-page-copy">
          <ShareGlyph />
        </button>
        </>)}
      </div>
      {sharing && <PublicShareSheet site={PUBLIC_SITE} slug={state.slug} url={publicPageUrl(state.slug)} updatedAt={profile?.updatedAt} onClose={() => setSharing(false)} />}
      {!igDone && PUBLIC_SITE_REACHABLE && (
        <div className="public-page-card items-start">
          <button type="button" onClick={markIgDone} aria-label={t('artistPage.igStepDone')} className="public-page-check" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-semibold text-white">{t('artistPage.igStepTitle')}</span>
            <span className="mt-0.5 block text-[12px] text-white/50">{t(profile?.role === 'PROMOTER' || profile?.role === 'VENUE' ? 'artistPage.igStepBodyHost' : 'artistPage.igStepBody')}</span>
          </span>
        </div>
      )}
    </div>
  );
};

export default PublicPageCard;
