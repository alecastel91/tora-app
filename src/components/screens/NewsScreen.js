import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReportDialog from '../common/ReportDialog';
import { REPORT_TARGETS } from '../../utils/safety';
import { useLanguage } from '../../contexts/LanguageContext';
import { useAppContext } from '../../contexts/AppContext';
import apiService from '../../services/api';
import LoadError from '../common/LoadError';
import { getAvatarClass, isRadio } from '../../utils/roles';
import { isVerificationGate, serverErrorText } from '../../utils/errors';
import { appAlert, appConfirm } from '../../utils/dialogs';
import { HeartIcon, MessageIcon, PlaneIcon, HandshakeIcon, ImageIcon, CloseIcon } from '../../utils/icons';
import { downscaleImageToDataUrl } from '../../utils/image';
import { isSubmitEnter } from '../../utils/keyboard';

const ROLE_LABEL_KEY = { ARTIST: 'editProfile.artist', AGENT: 'editProfile.agent', PROMOTER: 'editProfile.promoter', VENUE: 'editProfile.venue' };

const relativeTime = (iso, t) => {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return t('news.justNow');
  if (mins < 60) return t('news.minutesAgo', { n: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t('news.hoursAgo', { n: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t('news.daysAgo', { n: days });
  return new Date(iso).toLocaleDateString(t('dateFormat.locale'));
};

const URL_RE = /(https?:\/\/[^\s<>"']+)/g;

// Split text into spans + anchors so pasted links are tappable.
const linkify = (text) => {
  if (!text) return null;
  const parts = text.split(URL_RE);
  return parts.map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer"
         className="break-all text-infrared underline decoration-infrared/40 underline-offset-2 hover:decoration-infrared"
         onClick={(e) => e.stopPropagation()}>
        {part}
      </a>
    ) : part
  );
};

const domainOf = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
};

const firstUrl = (text) => {
  if (!text) return null;
  const m = text.match(URL_RE);
  return m ? m[0] : null;
};

// Compact OpenGraph preview card under posts that contain a link
const LinkPreview = ({ url }) => {
  const [meta, setMeta] = useState(null);
  useEffect(() => {
    let cancelled = false;
    apiService.getLinkPreview(url)
      .then((data) => { if (!cancelled) setMeta(data); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [url]);
  if (!meta || (!meta.title && !meta.image)) return null;
  const domain = domainOf(url);
  return (
    <a href={url} target="_blank" rel="noopener noreferrer"
       className="mt-3 flex overflow-hidden rounded-xl border border-white/10 bg-white/[0.03] no-underline transition-colors hover:border-white/25"
       onClick={(e) => e.stopPropagation()}>
      {meta.image && (
        <img src={meta.image} alt="" loading="lazy"
             className="h-[74px] w-[74px] shrink-0 object-cover"
             onError={(e) => { e.target.style.display = 'none'; }} />
      )}
      <div className="min-w-0 flex-1 px-3 py-2">
        {meta.title && <div className="truncate text-xs font-semibold text-white">{meta.title}</div>}
        {meta.description && <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-white/50">{meta.description}</div>}
        <div className="mt-1 text-[10px] font-tech uppercase tracking-[0.12em] text-white/35">{meta.siteName || domain}</div>
      </div>
    </a>
  );
};

// TORA News stories (type NEWS): headline, summary, the article's own image
// and a link out to the source. Area keys follow the brief's area tags.
const NEWS_AREA_KEY = {
  'Asia': 'asia', 'Australia & NZ': 'oceania', 'Europe': 'europe', 'North America': 'northAmerica',
  'Latin America': 'latinAmerica', 'Middle East & Africa': 'mea', 'Global': 'global',
};
// '' = all areas; Global stories show under every chip, so it has none.
const AREA_CHIPS = ['', ...Object.keys(NEWS_AREA_KEY).filter((a) => a !== 'Global')];

const AREA_STORE_KEY = 'tora:news-area';
const readArea = () => {
  try { const a = localStorage.getItem(AREA_STORE_KEY); return NEWS_AREA_KEY[a] ? a : ''; } catch { return ''; }
};

const NewsStory = ({ post, t }) => {
  const d = post.data || {};
  const domain = domainOf(d.url);
  return (
    <a href={d.url} target="_blank" rel="noopener noreferrer"
       className="mt-3 block overflow-hidden rounded-xl border border-white/10 bg-white/[0.03] no-underline transition-colors hover:border-white/25"
       onClick={(e) => e.stopPropagation()}>
      {d.imageUrl && (
        <img src={d.imageUrl} alt="" loading="lazy"
             className="aspect-[1.91/1] w-full object-cover"
             onError={(e) => { e.target.style.display = 'none'; }} />
      )}
      <div className="px-3.5 py-3">
        <div className="text-[15px] font-semibold leading-snug text-white">{d.headline}</div>
        {post.text && <p className="m-0 mt-1.5 text-[13px] leading-relaxed text-white/70">{post.text}</p>}
        <div className="mt-2 text-[10px] font-tech uppercase tracking-[0.12em] text-white/40">
          {/* The summary is Claude's, from the source's headline and teaser: say so. */}
          {t('news.aiSummary')} · {t('news.readOn', { source: d.source || domain })}
        </div>
      </div>
    </a>
  );
};

const Avatar = ({ profile, size = 'h-10 w-10', onClick }) => (
  profile?.avatar ? (
    <img src={profile.avatar} alt="" onClick={onClick}
         className={`${size} shrink-0 cursor-pointer rounded-full object-cover`} />
  ) : (
    <div onClick={onClick}
         className={`${size} ${getAvatarClass(profile?.role)} flex shrink-0 cursor-pointer items-center justify-center rounded-full text-sm font-bold text-white`}>
      {(profile?.name || '?').charAt(0).toUpperCase()}
    </div>
  )
);

// Global industry feed: member posts + automated milestones. Content is
// visible to every tier; FREE members hit an upgrade prompt when opening a
// profile outside their country (mirrors the search country-lock).
// Inline editor for a post (multiline) or a comment (single line). Holds
// its own draft so typing never re-renders the whole feed; Enter saves a
// single-line draft (not mid-IME composition), Escape cancels either.
const InlineEditor = ({ initial, multiline, maxLength, allowEmpty = false, onSave, onCancel, t }) => {
  const [text, setText] = useState(initial || '');
  const [busy, setBusy] = useState(false);
  const canSave = !busy && (allowEmpty || text.trim().length > 0);
  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    try { await onSave(text); } finally { setBusy(false); }
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); onCancel(); return; }
    if (!multiline && isSubmitEnter(e)) { e.preventDefault(); save(); }
  };
  const Field = multiline ? 'textarea' : 'input';
  return (
    <div className={multiline ? 'mt-3' : 'mt-1 flex items-center gap-2'}>
      <Field
        type={multiline ? undefined : 'text'}
        className={multiline ? 'message-textarea-bottom w-full' : 'form-input flex-1 text-xs'}
        rows={multiline ? 4 : undefined}
        value={text}
        maxLength={maxLength}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className={multiline ? 'mt-2 flex gap-2' : 'flex gap-2'}>
        <button type="button" className="btn btn-outline btn-sm" onClick={onCancel}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={!canSave} onClick={save}>{busy ? '…' : t('common.save')}</button>
      </div>
    </div>
  );
};

const NewsScreen = ({ onOpenProfile, onOpenPremium }) => {
  const { t, language } = useLanguage();
  const { user, userProfiles } = useAppContext();
  // Edit/Delete belong to the profile in use: a post by another of my profiles
  // is edited from that profile (beta feedback 7a77a940). The whole account
  // still counts for Report, so nobody reports their own other profile.
  const myProfileIds = new Set([user?.id, ...(userProfiles || []).map((p) => p.id)].filter(Boolean));
  const byActiveProfile = (authorId) => !!authorId && authorId === user?.id;
  const [posts, setPosts] = useState(null);
  // The first page failed: Retry, never "nothing here". A failed refresh
  // keeps the list already showing.
  const [loadFailed, setLoadFailed] = useState(false);
  const [cursor, setCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [draft, setDraft] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftImage, setDraftImage] = useState(null); // data URL, client-downscaled
  const [posting, setPosting] = useState(false);
  const fileInputRef = useRef(null);
  const [openComments, setOpenComments] = useState({}); // postId -> { comments, hasMore, nextCursor }
  const [commentDrafts, setCommentDrafts] = useState({});
  const [menuFor, setMenuFor] = useState(null);
  // One inline edit open at a time: { kind: 'post' | 'comment', id }.
  // The draft lives in InlineEditor; the server row is the truth after save.
  const [editing, setEditing] = useState(null);
  const isEditing = (kind, id) => editing?.kind === kind && editing.id === id;
  // Posts is null again while an area switch reloads, and a like/comment/
  // edit/delete sent before the switch can land then: patch the list only
  // when there is one (prev.map on null crashed the whole app).
  const patchPosts = (fn) => setPosts((prev) => (prev ? fn(prev) : prev));
  const bumpPostCount = (postId, field, delta) => patchPosts((prev) => prev.map((p) => (
    p.id === postId ? { ...p, [field]: Math.max(0, (p[field] || 0) + delta) } : p
  )));
  const patchComments = (postId, fn) => setOpenComments((prev) => (
    prev[postId] ? { ...prev, [postId]: { ...prev[postId], comments: fn(prev[postId].comments || []) } } : prev
  ));
  const saveEdit = async (post, comment, text) => {
    try {
      if (comment) {
        const { comment: saved } = await apiService.updateComment(post.id, comment.id, user.id, text);
        patchComments(post.id, (list) => list.map((c) => (c.id === comment.id ? { ...c, text: saved.text } : c)));
      } else {
        const { post: saved } = await apiService.updatePost(post.id, user.id, text);
        patchPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, text: saved.text } : p)));
      }
      setEditing(null);
    } catch (e) {
      appAlert(serverErrorText(e, t, t('news.editFailed')));
    }
  };
  const busyRef = useRef(false);

  // Suggested milestones arrive in their OWN array on page 1. The CLIENT
  // interleaves once and pins the picks in a ref, so a refetch never
  // reshuffles the rows; a suggested card is dropped the moment the same
  // post arrives organically (dedupe on both interleave and load-more).
  const suggestedRef = useRef(null);
  useEffect(() => { suggestedRef.current = null; }, [user?.id]);

  const interleaveSuggestions = (organic, suggested) => {
    const organicIds = new Set(organic.map((p) => p.id));
    const usable = (suggested || []).filter((s) => !organicIds.has(s.id));
    const out = [...organic];
    // one after every ~5 organic items, never consecutive; short feeds max 1
    const injectable = out.length >= 7 ? usable : usable.slice(0, 1);
    injectable.forEach((s, i) => {
      out.splice(Math.min(5 * (i + 1) + i, out.length), 0, s);
    });
    return out;
  };

  // News area filter ('' = all). Global stories show under every area.
  const [area, setArea] = useState(readArea);
  // Each page-1 load starts a new feed generation; a response (page 1 or a
  // Load more) from an older one is dropped, so a slow reply for the
  // previous area can't replace or extend the list under the current chip.
  const feedGenRef = useRef(0);
  const pickArea = (next) => {
    if (next === area) return;
    try { localStorage.setItem(AREA_STORE_KEY, next); } catch { /* private mode: this visit only */ }
    feedGenRef.current += 1;
    setPosts(null);
    setLoadFailed(false);
    // The old area's cursor would page the new filter from the wrong place.
    setCursor(null);
    setArea(next);
  };

  const load = useCallback(async () => {
    if (!user?.id) return;
    const gen = ++feedGenRef.current;
    try {
      const data = await apiService.getFeed({ profileId: user.id, lang: language, area });
      if (gen !== feedGenRef.current) return;
      if (suggestedRef.current === null) suggestedRef.current = data.suggested || [];
      setPosts(interleaveSuggestions(data.posts, suggestedRef.current));
      setCursor(data.nextCursor);
      setLoadFailed(false);
    } catch {
      if (gen === feedGenRef.current) setLoadFailed(true);
    }
  }, [user?.id, area, language]);

  // Another profile has its own likes and blocks: its feed starts empty, so a
  // failed load shows Retry instead of the previous profile's list.
  useEffect(() => { setPosts(null); setCursor(null); setLoadFailed(false); }, [user?.id]);
  useEffect(() => { load(); }, [load]);

  const loadMore = async () => {
    if (loadingMore || !cursor) return;
    const gen = feedGenRef.current;
    setLoadingMore(true);
    try {
      const data = await apiService.getFeed({ profileId: user.id, cursor, lang: language, area });
      if (gen !== feedGenRef.current) return;
      setPosts((prev) => {
        const incomingIds = new Set(data.posts.map((p) => p.id));
        const kept = (prev || []).filter((p) => !(p.suggested && incomingIds.has(p.id)));
        return [...kept, ...data.posts];
      });
      setCursor(data.nextCursor);
    } catch {
      if (gen === feedGenRef.current) appAlert(t('common.loadFailed'));
    } finally {
      setLoadingMore(false);
    }
  };

  const submitPost = async () => {
    const text = draft.trim();
    if ((!text && !draftImage) || posting) return;
    setPosting(true);
    try {
      const { post } = await apiService.createPost({ profileId: user.id, text, image: draftImage || undefined });
      // Insert below the pinned block — pinned posts always stay on top.
      // With no feed on screen (still loading, or the load failed) read it
      // from the server: a list of this one post would hide the failure.
      if (posts === null) load();
      else setPosts((prev) => {
        const list = prev || [];
        const afterPinned = list.reduce((acc, p, i) => (p.pinned ? i + 1 : acc), 0);
        return [...list.slice(0, afterPinned), post, ...list.slice(afterPinned)];
      });
      setDraft('');
      setComposerOpen(false);
      setDraftImage(null);
    } catch (e) {
      if (!isVerificationGate(e)) appAlert(serverErrorText(e, t, t('news.postFailed')));
    } finally {
      setPosting(false);
    }
  };

  const pickImage = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      // Client-side downscale keeps uploads tiny (webp ~100-300KB) so the
      // feed stays fast; the server re-normalizes to 1280px webp.
      const dataUrl = await downscaleImageToDataUrl(file, { maxDimension: 1280, quality: 0.82 });
      setDraftImage(dataUrl);
    } catch (err) {
      console.error('Image pick failed:', err);
      appAlert(serverErrorText(err, t, t('news.postFailed')));
    }
  };

  const toggleLike = async (post) => {
    if (busyRef.current) return;
    busyRef.current = true;
    // optimistic
    patchPosts((prev) => prev.map((p) => p.id === post.id
      ? { ...p, likedByMe: !p.likedByMe, likesCount: p.likesCount + (p.likedByMe ? -1 : 1) }
      : p));
    try {
      const { liked, likesCount } = await apiService.togglePostLike(post.id, user.id);
      patchPosts((prev) => prev.map((p) => p.id === post.id ? { ...p, likedByMe: liked, likesCount } : p));
    } catch {
      patchPosts((prev) => prev.map((p) => p.id === post.id
        ? { ...p, likedByMe: post.likedByMe, likesCount: post.likesCount } : p));
    } finally {
      busyRef.current = false;
    }
  };

  const toggleComments = async (post) => {
    if (openComments[post.id]) {
      setOpenComments((prev) => { const next = { ...prev }; delete next[post.id]; return next; });
      return;
    }
    try {
      const data = await apiService.getPostComments(post.id);
      setOpenComments((prev) => ({ ...prev, [post.id]: data }));
    } catch { /* leave closed */ }
  };

  const submitComment = async (post) => {
    const text = (commentDrafts[post.id] || '').trim();
    if (!text) return;
    try {
      const { comment } = await apiService.createPostComment(post.id, { profileId: user.id, text });
      setOpenComments((prev) => ({
        ...prev,
        [post.id]: { ...prev[post.id], comments: [...(prev[post.id]?.comments || []), comment] },
      }));
      setCommentDrafts((prev) => ({ ...prev, [post.id]: '' }));
      bumpPostCount(post.id, 'commentsCount', 1);
    } catch (e) {
      if (!isVerificationGate(e)) appAlert(serverErrorText(e, t, t('news.commentFailed')));
    }
  };

  // Reporting a post asks for a reason, same as reporting a person. A bare
  // confirmation filed every post in the moderation queue as "other".
  const [reportingPost, setReportingPost] = useState(null);
  const [reportingComment, setReportingComment] = useState(null);

  const deleteComment = async (post, comment) => {
    const ok = await appConfirm(t('news.deleteCommentConfirm'), { confirmLabel: t('common.delete'), danger: true });
    if (!ok) return;
    try {
      await apiService.deleteComment(post.id, comment.id, user.id);
      patchComments(post.id, (list) => list.filter((c) => c.id !== comment.id)); // no-op if the thread was closed meanwhile
      bumpPostCount(post.id, 'commentsCount', -1);
    } catch (e) {
      appAlert(serverErrorText(e, t, t('news.deleteCommentFailed')));
    }
  };

  const deletePost = async (post) => {
    setMenuFor(null);
    const ok = await appConfirm(t('news.deleteConfirm'), { confirmLabel: t('common.delete'), danger: true });
    if (!ok) return;
    try {
      await apiService.deletePost(post.id, user.id);
      patchPosts((prev) => prev.filter((p) => p.id !== post.id));
    } catch (e) {
      appAlert(serverErrorText(e, t, t('news.postFailed')));
    }
  };

  // FREE members read the global feed but can't open foreign profiles —
  // same boundary as the search country-lock.
  const openAuthor = (author) => {
    if (!author) return;
    if (author.isOfficial) { onOpenProfile && onOpenProfile(author); return; }
    const isFree = (user?.subscriptionTier || 'FREE') === 'FREE';
    if (isFree && author.country && user?.country && author.country !== user.country && author.id !== user.id) {
      appConfirm(t('news.upgradeToView'), { confirmLabel: t('search.upgradeNow') })
        .then((go) => { if (go && onOpenPremium) onOpenPremium(); });
      return;
    }
    onOpenProfile && onOpenProfile(author);
  };

  const milestone = (post) => {
    const d = post.data || {};
    switch (post.type) {
      case 'REPRESENTATION':
        return { icon: <HandshakeIcon />, text: t('news.milestoneRepresentation', { agent: d.agentName, artist: d.artistName }) };
      case 'TOUR_COMPLETED':
        return { icon: <PlaneIcon />, text: t('news.milestoneTour', { artist: d.artistName, zone: d.country || d.zone, n: d.confirmedGigs }) };
      default:
        return null;
    }
  };

  return (
    <div className="screen active news-screen px-5 pt-6 pb-24" onClick={() => menuFor && setMenuFor(null)}>
      {/* composer: one quiet line until you tap into it */}
      <div className={`mb-4 rounded-2xl border border-white/10 bg-[#0c0c11] ${composerOpen ? 'p-4' : 'px-3 py-2.5'}`}>
        <div className="flex items-center gap-3">
          <Avatar profile={user} />
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={() => setComposerOpen(true)}
            placeholder={t('news.composerPlaceholder')}
            rows={composerOpen ? 3 : 1}
            maxLength={2000}
            className={`form-input w-full !border-0 !bg-transparent !p-0 text-sm leading-relaxed ${composerOpen ? 'min-h-[60px] resize-y' : 'min-h-0 resize-none'}`}
          />
        </div>
        {draftImage && (
          <div className="relative mt-3 inline-block">
            <img src={draftImage} alt="" className="max-h-40 rounded-xl border border-white/10 object-cover" />
            <button
              className="absolute -right-2 -top-2 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-black text-white/80 [&_svg]:h-3 [&_svg]:w-3"
              onClick={() => setDraftImage(null)}
              aria-label={t('common.close')}
            >
              <CloseIcon />
            </button>
          </div>
        )}
        {composerOpen && (
        <div className="mt-2 flex items-center justify-end gap-3">
          {draft.length > 1800 && (
            <span className="text-[10px] text-white/35">{draft.length} / 2000</span>
          )}
          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={pickImage} />
          <button
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-transparent text-white/60 transition-colors hover:border-white/35 hover:text-white [&_svg]:h-4 [&_svg]:w-4"
            onClick={() => fileInputRef.current?.click()}
            aria-label={t('news.addImage')}
          >
            <ImageIcon />
          </button>
          <button className="btn btn-primary !px-6 !py-2" disabled={posting || (!draft.trim() && !draftImage)} onClick={submitPost}>
            {posting ? '...' : t('news.postCta')}
          </button>
        </div>
        )}
      </div>

      {/* Filter chips, not tabs: a group of toggle buttons (no tabpanel or
          arrow-key model behind them). */}
      <div className="news-area-chips" role="group" aria-label={t('news.industryNews')}>
        {AREA_CHIPS.map((a) => (
          <button
            key={a || 'all'}
            type="button"
            aria-pressed={area === a}
            className={`news-area-chip${area === a ? ' active' : ''}`}
            onClick={() => pickArea(a)}
          >
            {a ? t(`news.areas.${NEWS_AREA_KEY[a]}`) : t('news.allAreas')}
          </button>
        ))}
      </div>

      {posts === null && (loadFailed
        ? <LoadError onRetry={() => { setLoadFailed(false); load(); }} />
        : <p className="py-10 text-center text-sm text-white/40">{t('common.loading')}</p>
      )}
      {posts && posts.length === 0 && (
        <p className="py-10 text-center text-sm text-white/40">{t('news.empty')}</p>
      )}

      {(posts || []).map((post) => {
        const m = milestone(post);
        const isOwn = byActiveProfile(post.author?.id);
        const isMyAccount = myProfileIds.has(post.author?.id);
        const isNews = post.type === 'NEWS';
        const official = !!post.author?.isOfficial && !isNews;
        const thread = openComments[post.id];
        return (
          <div key={post.id} className={`mb-3 rounded-2xl border bg-[#0c0c11] p-4 ${official ? 'border-infrared/40' : 'border-white/10'}`}>
            {/* header */}
            <div className="flex items-start gap-3">
              <Avatar profile={post.author} onClick={() => openAuthor(post.author)} />
              <div className="min-w-0 flex-1">
                {/* Badges wrap under the name instead of squeezing it out —
                    "Pinned" is 11 chars in Italian. */}
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <button
                    className="max-w-full cursor-pointer truncate border-0 bg-transparent p-0 text-sm font-semibold text-white hover:underline"
                    onClick={() => openAuthor(post.author)}
                  >
                    {post.author?.name}
                  </button>
                  {post.pinned && (
                    <span className="shrink-0 rounded-full border border-white/20 px-2 py-0.5 text-[9px] font-tech uppercase tracking-[0.15em] text-white/60">
                      {t('news.pinned')}
                    </span>
                  )}
                  {post.suggested && (
                    <span className="shrink-0 rounded-full border border-white/20 px-2 py-0.5 text-[9px] font-tech uppercase tracking-[0.15em] text-white/60">
                      {t('news.suggested')}
                    </span>
                  )}
                  {isNews ? (
                    <span className="shrink-0 rounded-full border border-white/25 px-2 py-0.5 text-[9px] font-tech uppercase tracking-[0.15em] text-white/70">
                      {t('news.industryNews')}
                    </span>
                  ) : official ? (
                    <span className="shrink-0 rounded-full border border-infrared/60 bg-infrared/10 px-2 py-0.5 text-[9px] font-tech uppercase tracking-[0.15em] text-infrared">
                      {t('news.official')}
                    </span>
                  ) : (
                    <span className="shrink-0 text-[10px] font-tech uppercase tracking-[0.12em]"
                          style={{ color: `var(--color-role-${(post.author?.role || 'artist').toLowerCase()}, #fff)` }}>
                      {t(isRadio(post.author) ? 'search.roleRadio' : ROLE_LABEL_KEY[post.author?.role] || 'editProfile.artist')}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-white/35">
                  {isNews
                    ? `${t(`news.areas.${NEWS_AREA_KEY[post.data?.area] || 'global'}`)} · ${relativeTime(post.createdAt, t)}`
                    : official
                    ? relativeTime(post.createdAt, t)
                    : `${[post.author?.city, post.author?.country].filter(Boolean).join(', ')} · ${relativeTime(post.createdAt, t)}`}
                </div>
              </div>
              {/* menu: nothing in it for a post by another of my own profiles */}
              {((isOwn && post.type === 'TEXT') || !isMyAccount) && <div className="relative">
                <button
                  className="cursor-pointer rounded-full border-0 bg-transparent px-2 py-1 text-white/40 hover:text-white"
                  onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === post.id ? null : post.id); }}
                >
                  ···
                </button>
                {menuFor === post.id && (
                  <div className="absolute right-0 top-8 z-20 w-40 overflow-hidden rounded-xl border border-white/10 bg-[#16161c] py-1"
                       onClick={(e) => e.stopPropagation()}>
                    {isOwn && post.type === 'TEXT' && (
                      <>
                        <button className="block w-full cursor-pointer border-0 bg-transparent px-4 py-2.5 text-left text-xs text-white/80 hover:bg-white/5"
                                onClick={() => { setMenuFor(null); setEditing({ kind: 'post', id: post.id }); }}>
                          {t('common.edit')}
                        </button>
                        <button className="block w-full cursor-pointer border-0 bg-transparent px-4 py-2.5 text-left text-xs text-white/80 hover:bg-white/5"
                                onClick={() => deletePost(post)}>
                        {t('common.delete')}
                      </button>
                      </>
                    )}
                    {!isMyAccount && (
                      <button className="block w-full cursor-pointer border-0 bg-transparent px-4 py-2.5 text-left text-xs text-infrared hover:bg-white/5"
                              onClick={() => { setMenuFor(null); setReportingPost(post); }}>
                        {t('news.report')}
                      </button>
                    )}
                  </div>
                )}
              </div>}
            </div>

            {/* body */}
            {isNews ? (
              <NewsStory post={post} t={t} />
            ) : m ? (
              <>
              {post.author?.avatar ? (
                <div className="news-milestone">
                  <img src={post.author.avatar} alt="" aria-hidden loading="lazy" />
                  <p>{m.text}</p>
                </div>
              ) : (
              <div className="mt-3 flex items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3.5 py-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-infrared/40 text-infrared [&_svg]:h-4 [&_svg]:w-4">
                  {m.icon}
                </span>
                <p className="m-0 text-sm leading-relaxed text-white/80">{m.text}</p>
              </div>
              )}
              </>
            ) : (
              <>
                {isEditing('post', post.id) ? (
                  <InlineEditor initial={post.text} multiline maxLength={2000} allowEmpty={!!post.imageUrl} t={t}
                    onSave={(text) => saveEdit(post, null, text)} onCancel={() => setEditing(null)} />
                ) : post.text && (
                  <p className="m-0 mt-3 whitespace-pre-wrap text-sm leading-relaxed text-white/85">{linkify(post.text)}</p>
                )}
                {post.imageUrl && (
                  <img src={post.imageUrl} alt="" loading="lazy"
                       className="mt-3 max-h-[420px] w-full rounded-xl border border-white/[0.07] object-cover" />
                )}
                {!post.imageUrl && firstUrl(post.text) && <LinkPreview url={firstUrl(post.text)} />}
              </>
            )}

            {/* actions */}
            <div className="mt-3 flex items-center gap-5 border-t border-white/[0.06] pt-2.5">
              <button
                className={`flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-xs ${post.likedByMe ? 'text-infrared' : 'text-white/45 hover:text-white/80'} [&_svg]:h-4 [&_svg]:w-4`}
                onClick={() => toggleLike(post)}
              >
                <HeartIcon filled={post.likedByMe} />
                {post.likesCount > 0 && <span>{post.likesCount}</span>}
              </button>
              <button
                className="flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-xs text-white/45 hover:text-white/80 [&_svg]:h-4 [&_svg]:w-4"
                onClick={() => toggleComments(post)}
              >
                <MessageIcon />
                {post.commentsCount > 0 && <span>{post.commentsCount}</span>}
              </button>
            </div>

            {/* comments */}
            {thread && (
              <div className="mt-3 border-t border-white/[0.06] pt-3">
                {thread.comments.map((c) => (
                  <div key={c.id} className="mb-2.5 flex items-start gap-2.5">
                    <Avatar profile={c.author} size="h-7 w-7" onClick={() => openAuthor(c.author)} />
                    <div className="min-w-0 flex-1 rounded-xl bg-white/[0.04] px-3 py-2">
                      <div className="flex items-baseline gap-2">
                        <span className="truncate text-xs font-semibold text-white">{c.author?.name}</span>
                        <span className="shrink-0 text-[10px] text-white/30">{relativeTime(c.createdAt, t)}</span>
                        {/* Edit: your own comment. Delete: yours, any under your own post,
                            or any at all for the official account. Report: everyone else's. */}
                        {(() => {
                          const mine = byActiveProfile(c.author?.id);
                          const myAccount = myProfileIds.has(c.author?.id);
                          const link = 'shrink-0 border-0 bg-transparent p-0 text-[10px] text-white/35 underline hover:text-white/70';
                          return !isEditing('comment', c.id) && (
                            <span className="ml-auto flex shrink-0 gap-2">
                              {mine && <button type="button" className={link} onClick={() => setEditing({ kind: 'comment', id: c.id })}>{t('common.edit')}</button>}
                              {(mine || isOwn || user?.isOfficial) && <button type="button" className={link} onClick={() => deleteComment(post, c)}>{t('common.delete')}</button>}
                              {!myAccount && <button type="button" className={link} onClick={() => setReportingComment(c)}>{t('news.report')}</button>}
                            </span>
                          );
                        })()}
                      </div>
                      {isEditing('comment', c.id) ? (
                        <InlineEditor initial={c.text} maxLength={600} t={t}
                          onSave={(text) => saveEdit(post, c, text)} onCancel={() => setEditing(null)} />
                      ) : (
                        <p className="m-0 mt-0.5 whitespace-pre-wrap text-xs leading-relaxed text-white/75">{linkify(c.text)}</p>
                      )}
                    </div>
                  </div>
                ))}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={commentDrafts[post.id] || ''}
                    onChange={(e) => setCommentDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))}
                    onKeyDown={(e) => { if (isSubmitEnter(e)) submitComment(post); }}
                    placeholder={t('news.commentPlaceholder')}
                    maxLength={600}
                    className="form-input min-w-0 flex-1 !py-2 text-xs"
                  />
                  <button className="btn btn-outline !px-4 !py-2 text-xs" onClick={() => submitComment(post)}>
                    {t('news.commentCta')}
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}

      {cursor && (
        <button className="btn btn-outline mx-auto mt-2 block" disabled={loadingMore} onClick={loadMore}>
          {loadingMore ? '...' : t('news.loadMore')}
        </button>
      )}

      {reportingPost && (
        <ReportDialog
          targetType={REPORT_TARGETS.POST}
          targetId={reportingPost.id}
          name={reportingPost.author?.name}
          title={t('safety.reportPost')}
          intro={t('safety.reportPostIntro')}
          onClose={() => setReportingPost(null)}
        />
      )}
      {reportingComment && (
        <ReportDialog
          targetType={REPORT_TARGETS.COMMENT}
          targetId={reportingComment.id}
          name={reportingComment.author?.name}
          title={t('safety.reportComment')}
          intro={t('safety.reportCommentIntro')}
          onClose={() => setReportingComment(null)}
        />
      )}
    </div>
  );
};

export default NewsScreen;
