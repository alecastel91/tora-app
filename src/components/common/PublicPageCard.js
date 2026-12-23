import React, { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../../contexts/LanguageContext';
import apiService from '../../services/api';
import { showToast } from '../../utils/toast';
import { appAlert } from '../../utils/dialogs';
import { isVerificationGate, serverErrorText, slugErrorText } from '../../utils/errors';
import { LinkIcon } from '../../utils/icons';
import PublicShareSheet, { ShareGlyph, cardUrl } from './PublicShareSheet';
import OverlayPortal from './OverlayPortal';

export const PUBLIC_SITE = (import.meta.env.VITE_PUBLIC_SITE_URL || 'https://torahub.io').replace(/\/$/, '');
export const publicPageUrl = (slug) => `${PUBLIC_SITE}/@${slug}`;
// The website only reads prod: on beta every /@slug link and share image 404s,
// so beta shows a note in their place.
export const PUBLIC_SITE_REACHABLE = import.meta.env.VITE_TORA_ENV !== 'beta';
// Fired after every save of a public page, with { profileId, state }.
export const PUBLIC_PAGE_CHANGED = 'tora:public-page-changed';
export const announcePublicPage = (profileId, state) => window.dispatchEvent(new CustomEvent(PUBLIC_PAGE_CHANGED, { detail: { profileId, state } }));

// Per-profile flags in localStorage. Private mode can't keep them: each one
// then just comes back.
const readFlag = (key) => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };
const saveFlag = (key) => { try { localStorage.setItem(key, '1'); } catch { /* private mode */ } };

const IG_STEP = 'tora:ig-bio-step';
const igStepKey = (profileId) => `${IG_STEP}:${profileId}`;
const readIgStep = (profileId) => readFlag(igStepKey(profileId));

// A row is about to go: hand focus to the next control, so keyboard users
// keep their place instead of landing back at the top of the page.
const focusAfter = (row) => {
  const next = [...document.querySelectorAll('button, a[href], input, select, textarea')]
    .find((el) => !row.contains(el) && el.offsetParent !== null && (row.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
  requestAnimationFrame(() => next?.focus({ preventScroll: true }));
};

/* A member's own profile, any role: is my public page live, my link (one
   tap copies it), and the one step that makes the page work — putting the
   link in the Instagram bio. A page that is off is published from here in one
   tap; the link and the press kit live in Edit profile → Public page. */
// "Share to your story": TORA grows when members bring their scene in, so a
// live page invites one story until the member has shared it.
const STORY_SHARED = 'tora:story-shared';
const readStoryShared = (profileId) => readFlag(`${STORY_SHARED}:${profileId}`);
// Declined with ✕: the invite goes, but it doesn't count as shared.
const STORY_OFF = 'tora:story-invite-off';
const storyInviteHidden = (profileId) => readStoryShared(profileId) || readFlag(`${STORY_OFF}:${profileId}`);
// The publish moment shows once per profile: true for the caller that shows it.
export const claimLiveMoment = (profileId) => {
  const key = `tora:page-live-moment:${profileId}`;
  if (!PUBLIC_SITE_REACHABLE || readFlag(key) || readStoryShared(profileId)) return false;
  saveFlag(key);
  return true;
};

// Every share sheet goes through here. A story shared in it is saved at once,
// but announced (which hides the invites) only when the sheet closes, not
// while the member is still in it. The ref keeps it for this session when
// storage can't. Card version: the profile's last save, else this mount, so
// the preview and the shared image are the same file and a save makes a new one.
const announceStoryDone = (profileId) => window.dispatchEvent(new CustomEvent(STORY_SHARED, { detail: { profileId } }));

const useStoryShare = (profile, slug) => {
  const [sharing, setSharing] = useState(null);
  const shared = useRef(false);
  const [mounted] = useState(() => new Date().toISOString());
  const stamp = profile?.updatedAt || mounted;
  const url = publicPageUrl(slug);
  const announce = () => announceStoryDone(profile?.id);
  useEffect(() => () => { if (shared.current) announce(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // storyFirst: the "Share to your story" buttons. Instagram can't take the
  // link with the image, so it is copied inside the tap.
  const open = (storyFirst) => {
    if (storyFirst) navigator.clipboard?.writeText(url).catch(() => {});
    setSharing({ storyFirst });
  };
  // Returns whether a story went out, so a caller can close behind it.
  const close = () => {
    setSharing(null);
    if (shared.current) announce();
    return shared.current;
  };
  const sheet = (onShared) => sharing && (
    <PublicShareSheet site={PUBLIC_SITE} slug={slug} url={url} updatedAt={stamp} storyFirst={sharing.storyFirst}
      onStoryShared={() => { shared.current = true; saveFlag(`${STORY_SHARED}:${profile.id}`); }}
      onClose={() => { if (close()) onShared?.(); }} />
  );
  return { open, close, sharing: !!sharing, sheet, cardSrc: cardUrl(PUBLIC_SITE, slug, 'story', Date.parse(stamp)) };
};

export const StoryInvite = ({ profile, slug }) => {
  const { t } = useLanguage();
  const [hidden, setHidden] = useState(() => storyInviteHidden(profile?.id));
  const [cardFailed, setCardFailed] = useState(false);
  const { open, sheet, cardSrc } = useStoryShare(profile, slug);

  useEffect(() => {
    setHidden(storyInviteHidden(profile?.id));
    const onShared = (e) => { if (e.detail?.profileId === profile?.id) setHidden(true); };
    window.addEventListener(STORY_SHARED, onShared);
    return () => window.removeEventListener(STORY_SHARED, onShared);
  }, [profile?.id]);

  if (hidden || !slug || !PUBLIC_SITE_REACHABLE) return null;
  // Not wanted: closed for good on this profile, everywhere it is shown.
  const dismiss = (e) => {
    focusAfter(e.currentTarget.parentElement);
    saveFlag(`${STORY_OFF}:${profile.id}`);
    announceStoryDone(profile.id);
  };
  // A quiet row, seen every day: the community message lives in the publish
  // moment. The sheet and ✕ sit outside the row button so their clicks don't open it.
  return (
    <div className="relative">
      <button type="button" onClick={() => open(true)} className="story-invite">
        {!cardFailed && <img src={cardSrc} alt="" className="story-invite-card" onError={() => setCardFailed(true)} />}
        <span className="min-w-0 flex-1">
          <span className="story-invite-title block text-[13.5px] font-semibold text-white">{t('artistPage.pageLiveTitle')}</span>
          <span className="mt-0.5 block text-[12.5px] font-semibold text-infrared">{t('artistPage.pageLiveShare')}<span aria-hidden="true"> →</span></span>
        </span>
      </button>
      <button type="button" onClick={dismiss} aria-label={t('verify.notNow')} title={t('verify.notNow')} className="row-dismiss">✕</button>
      {sheet()}
    </div>
  );
};

// The moment a member publishes their own page: once per profile, full screen.
// Leaving the share sheet comes back here; a story shared there closes both.
export const PageLiveMoment = ({ profile, slug, onClose }) => {
  const { t } = useLanguage();
  const { open, close, sharing, sheet, cardSrc } = useStoryShare(profile, slug);
  const dialog = useRef(null);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.querySelector('button')?.focus();
    return () => { document.body.style.overflow = prev; };
  }, []);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (!sharing || close()) onClose();
      } else if (e.key === 'Tab' && !sharing) {
        // Keep focus inside the dialog, not in the editor behind it.
        const items = [...(dialog.current?.querySelectorAll('button, a[href]') || [])];
        const i = items.indexOf(document.activeElement);
        const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i === items.length - 1 ? 0 : i + 1);
        e.preventDefault();
        items[next]?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  return (
    <OverlayPortal>
      <div ref={dialog} className="page-live-moment" role="dialog" aria-modal="true" aria-label={t('artistPage.pageLiveTitle')}>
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
          <button type="button" onClick={() => open(true)} className="btn btn-primary w-full">{t('artistPage.pageLiveShare')}</button>
          <button type="button" onClick={onClose} className="mt-3 w-full cursor-pointer border-0 bg-transparent p-0 text-[13.5px] text-white/55 hover:text-white">{t('verify.notNow')}</button>
        </div>
        </div>
        {sheet(onClose)}
      </div>
    </OverlayPortal>
  );
};

// Publish my own page in one tap, with the link the server suggests when none
// was chosen. `onEditLink`: that link can't be used, the member has to pick one.
export const usePublishPage = (profile, onEditLink) => {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState(null); // { profile, slug } while the moment is up
  // The profile on screen: another one, or none, by the time the server answers
  // means nothing to show here.
  const shown = useRef(null);
  useEffect(() => {
    shown.current = profile?.id;
    return () => { shown.current = null; };
  }, [profile?.id]);

  const publish = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const state = await apiService.updatePublicPage(profile.id, { enabled: true });
      if (shown.current === profile.id && claimLiveMoment(profile.id)) setLive({ profile, slug: state.slug });
      announcePublicPage(profile.id, state);
    } catch (err) {
      // api.js has already opened the verification screen for that refusal.
      if (shown.current !== profile.id || isVerificationGate(err)) return;
      // The form opens where the link is chosen; say what is wrong with the one TORA could make.
      const linkProblem = slugErrorText(err, t);
      if (linkProblem) { onEditLink(); appAlert(linkProblem); }
      else appAlert(serverErrorText(err, t, t('auth.somethingWentWrong')));
    } finally {
      setBusy(false);
    }
  };
  return { publish, busy, moment: live && <PageLiveMoment {...live} onClose={() => setLive(null)} /> };
};

const PublicPageCard = ({ profile, onVerify, onEdit, onState, compact = false, storyInvite = true }) => {
  const { t } = useLanguage();
  const [state, setState] = useState(null);
  const [igDone, setIgDone] = useState(() => readIgStep(profile?.id));
  const share = useStoryShare(profile, state?.slug);
  const { publish, busy, moment } = usePublishPage(profile, onEdit);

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
    const onIgDone = (e) => { if (e.detail?.profileId === profile?.id) setIgDone(true); };
    window.addEventListener(PUBLIC_PAGE_CHANGED, onChanged);
    window.addEventListener(IG_STEP, onIgDone);
    return () => {
      window.removeEventListener(PUBLIC_PAGE_CHANGED, onChanged);
      window.removeEventListener(IG_STEP, onIgDone);
    };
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

  // Done or declined (✕): the same for the step, on every card showing it.
  const markIgDone = (e) => {
    focusAfter(e.currentTarget.parentElement);
    saveFlag(igStepKey(profile.id));
    window.dispatchEvent(new CustomEvent(IG_STEP, { detail: { profileId: profile.id } }));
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
      <button type="button" onClick={publish} disabled={busy} className={`public-page-card w-full cursor-pointer disabled:opacity-60 text-left ${compact ? "" : "mb-5"}`}>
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
        <button type="button" onClick={() => share.open(false)} aria-label={t('artistPage.share')} title={t('artistPage.share')} className="public-page-copy">
          <ShareGlyph />
        </button>
        </>)}
      </div>
      {share.sheet()}
      {moment}
      {!igDone && PUBLIC_SITE_REACHABLE && (
        <div className="public-page-card items-start">
          <button type="button" onClick={markIgDone} aria-label={t('artistPage.igStepDone')} className="public-page-check" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-semibold text-white">{t('artistPage.igStepTitle')}</span>
            <span className="mt-0.5 block text-[12px] text-white/50">{t(profile?.role === 'PROMOTER' || profile?.role === 'VENUE' ? 'artistPage.igStepBodyHost' : 'artistPage.igStepBody')}</span>
          </span>
          <button type="button" onClick={markIgDone} aria-label={t('verify.notNow')} title={t('verify.notNow')} className="row-dismiss row-dismiss-top">✕</button>
        </div>
      )}
    </div>
  );
};

export default PublicPageCard;
