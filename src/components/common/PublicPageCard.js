import React, { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../../contexts/LanguageContext';
import apiService from '../../services/api';
import { showToast } from '../../utils/toast';
import { LinkIcon } from '../../utils/icons';
import PublicShareSheet, { ShareGlyph, cardUrl } from './PublicShareSheet';
import OverlayPortal from './OverlayPortal';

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
// "Share to your story": TORA grows when members bring their scene in, so a
// live page invites one story until the member has headed to Instagram with it.
const STORY_SHARED = 'tora:story-shared';
const storySharedKey = (profileId) => `${STORY_SHARED}:${profileId}`;
export const readStoryShared = (profileId) => { try { return localStorage.getItem(storySharedKey(profileId)) === '1'; } catch { return false; } };
const saveStoryShared = (profileId) => {
  try { localStorage.setItem(storySharedKey(profileId), '1'); } catch { /* private mode: the invite just comes back */ }
};
// Separate from saving: the invite hides once the share sheet is closed, not
// while the member is still in it.
const announceStoryShared = (profileId) => window.dispatchEvent(new CustomEvent(STORY_SHARED, { detail: { profileId } }));

// The link is copied inside the tap (Instagram can't take it with the image),
// then the share sheet opens on the story guide.
const useStoryShare = (profile, slug) => {
  const [sharing, setSharing] = useState(false);
  const shared = useRef(false);
  const url = publicPageUrl(slug);
  const open = () => {
    navigator.clipboard?.writeText(url).catch(() => {});
    setSharing(true);
  };
  const sheet = (onClose) => sharing && (
    <PublicShareSheet site={PUBLIC_SITE} slug={slug} url={url} updatedAt={profile?.updatedAt} storyFirst
      onStoryShared={() => { shared.current = true; saveStoryShared(profile.id); }}
      onClose={() => { setSharing(false); if (shared.current) announceStoryShared(profile.id); onClose?.(); }} />
  );
  return { open, sheet };
};

// One URL per mount (the profile's last save, else now): a new one after every
// save, so no cache serves an old card, and no reload on every render.
const useStoryCardSrc = (profile, slug) => {
  const [version] = useState(() => Date.parse(profile?.updatedAt) || Date.now());
  return cardUrl(PUBLIC_SITE, slug, 'story', version);
};

export const StoryInvite = ({ profile, slug }) => {
  const { t } = useLanguage();
  const [shared, setShared] = useState(() => readStoryShared(profile?.id));
  const { open, sheet } = useStoryShare(profile, slug);
  const cardSrc = useStoryCardSrc(profile, slug);

  useEffect(() => {
    setShared(readStoryShared(profile?.id));
    const onShared = (e) => { if (e.detail?.profileId === profile?.id) setShared(true); };
    window.addEventListener(STORY_SHARED, onShared);
    return () => window.removeEventListener(STORY_SHARED, onShared);
  }, [profile?.id]);

  if (shared || !slug || !PUBLIC_SITE_REACHABLE) return null;
  return (
    <div className="story-invite">
      <img src={cardSrc} alt="" className="story-invite-card" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
      <span className="min-w-0">
        <span className="story-invite-title block font-[family-name:var(--font-space-grotesk)] text-[20px] font-bold leading-tight text-white">{t('artistPage.pageLiveTitle')}</span>
        <span className="mt-2 block text-[13px] leading-relaxed text-white/70">{t('artistPage.pageLiveBody')}</span>
      </span>
      <button type="button" onClick={open} className="btn btn-primary col-span-full w-full">{t('artistPage.pageLiveShare')}</button>
      {sheet()}
    </div>
  );
};

// The moment a member publishes their own page: once per profile, full screen.
export const PageLiveMoment = ({ profile, slug, onClose }) => {
  const { t } = useLanguage();
  const { open, sheet } = useStoryShare(profile, slug);
  const cardSrc = useStoryCardSrc(profile, slug);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <OverlayPortal>
      <div className="page-live-moment" role="dialog" aria-label={t('artistPage.pageLiveTitle')}>
        <button type="button" onClick={onClose} aria-label={t('common.close')} className="page-live-close">✕</button>
        <div className="page-live-body">
        <span className="mt-14 inline-flex items-center gap-2 rounded-full border border-[#00C875]/40 bg-[#00C875]/10 px-3 py-1 text-[12px] font-semibold text-[#5fe3a6]">
          <span className="h-[7px] w-[7px] rounded-full bg-[#00C875]" />{t('artistPage.pageLive')}
        </span>
        <h2 className="m-0 mt-3 text-center font-[family-name:var(--font-space-grotesk)] text-[32px] font-bold leading-tight text-white">{t('artistPage.pageLiveTitle')}</h2>
        <span className="mt-1 block break-all text-center text-[13.5px] text-infrared">{publicPageUrl(slug).replace(/^https?:\/\//, '')}</span>
        <img src={cardSrc} alt="" className="page-live-card" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
        <p className="m-0 mt-5 text-center text-[14.5px] leading-relaxed text-white/75">{t('artistPage.pageLiveBody')}</p>
        <div className="mt-auto w-full pb-6 pt-6">
          <button type="button" onClick={open} className="btn btn-primary w-full">{t('artistPage.pageLiveShare')}</button>
          <button type="button" onClick={onClose} className="mt-3 w-full cursor-pointer border-0 bg-transparent p-0 text-[13.5px] text-white/55 hover:text-white">{t('verify.notNow')}</button>
        </div>
        </div>
        {sheet(onClose)}
      </div>
    </OverlayPortal>
  );
};

const PublicPageCard = ({ profile, onVerify, onEdit, onState, compact = false, storyInvite = true }) => {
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
      {storyInvite && <StoryInvite profile={profile} slug={state.slug} />}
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
      {sharing && <PublicShareSheet site={PUBLIC_SITE} slug={state.slug} url={publicPageUrl(state.slug)} updatedAt={profile?.updatedAt} onStoryShared={() => saveStoryShared(profile.id)} onClose={() => { setSharing(false); if (readStoryShared(profile.id)) announceStoryShared(profile.id); }} />}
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
