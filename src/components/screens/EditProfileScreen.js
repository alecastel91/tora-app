import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useAppContext } from '../../contexts/AppContext';
import { useLanguage } from '../../contexts/LanguageContext';
import RoomGearEditor from '../common/RoomGearEditor';
import { roomsFromCount, roomsHaveContent } from '../../utils/venueRooms';
import { genresList, getZoneFromCountry, countriesByZone } from '../../data/profiles';
import { CloseIcon, UploadIcon } from '../../utils/icons';
import apiService from '../../services/api';
import CitySearch from '../common/CitySearch';
import { downscaleImageToDataUrl } from '../../utils/image';
import { appAlert } from '../../utils/dialogs';
import { RA_URL_RE } from '../common/HighlightsList';
import { useNativeDesktop } from '../../utils/desktopV2';
import { EditHeader, EditIndex, EditPreview } from '../desktop/EditShell';
import GenreOrder from '../common/GenreOrder';
import useFitScreenHeight from '../../hooks/useFitScreenHeight';
import { MediaLinksEditor, ReleasesEditor, PressPhotosEditor, NightsEditor, FlyerPicker, PublicPageSettings, MoveButtons, move, MEDIA_CAPS, mediaUrls, isNewMedia } from '../common/ProfileMediaEditors';
import FillWithClaudeSheet from '../common/FillWithClaude';
import { TRAVEL_ENABLED } from '../../utils/travelFlag';
import useProfilePhoto from '../../hooks/useProfilePhoto';
import { FocusIcon } from '../common/PhotoFocusModal';
import { agentActionErrorText, verifiedLinkText, serverErrorText } from '../../utils/errors';
import { isSubmitEnter } from '../../utils/keyboard';
import { agentWording } from '../../utils/agentWording';
import { setsOf } from '../../utils/mediaLinks';
import { onlyOtherGenres, sameGenre, sameGenres, suggestGenres, typedGenres } from '../../utils/genres';
import { hasMusic, hasNights, nightsWording, PROMOTER_KIND_KEYS } from '../../utils/roles';

const ALL_COUNTRIES = Object.values(countriesByZone).flat().sort((a, b) => a.localeCompare(b));

const PLAY_STYLES = ['DJ_SET', 'VINYL', 'HYBRID', 'LIVE'];

const MAX_PROFILE_PHOTOS = 8;
// Plausible highlight years — upper bound derived from today. The three core
// fields (venue / city-or-artist / year) are MANDATORY for rows added or
// edited in this session; only the RA link stays optional (but must be a
// valid RA host when present). Rows loaded from the profile and left
// untouched are GRANDFATHERED — legacy lenient-era entries never lock the
// Save button. Blank rows the user never filled are dropped, not blocking.
const HIGHLIGHT_YEAR_MIN = 1980;
const HIGHLIGHT_YEAR_MAX = new Date().getFullYear();
// Ten is the cap (beta feedback: long lists read as padding). The profile
// shows three and tucks the rest in a drawer; the server grandfathers anyone
// already above ten so nothing is deleted behind their back.
const HIGHLIGHT_MAX = 10;
const highlightMidField = (role) => (role === 'ARTIST' ? 'city' : 'artist');
const highlightRowBlank = (h) =>
  !String(h?.venue || '').trim() && !String(h?.city || '').trim()
  && !String(h?.artist || '').trim() && !String(h?.year || '').trim()
  && !String(h?.raUrl || '').trim() && !h?.flyer;
// Mirrors the server's grandfather signature (raw values, all fields but the flyer).
const highlightSignature = (h) => JSON.stringify([
  String(h?.venue || ''), String(h?.city || ''), String(h?.artist || ''),
  String(h?.year || ''), String(h?.raUrl || ''), String(h?.country || ''),
]);
const sameShow = (h) => [h?.venue, h?.city, h?.artist, h?.year].map((v) => String(v || '').trim().toLowerCase()).join('|');
// null | 'incomplete' | 'year' | 'raUrl' — blank rows never block
const highlightRowIssue = (h, role) => {
  if (!h || highlightRowBlank(h)) return null;
  const mid = String(h[highlightMidField(role)] || '').trim();
  if (!String(h.venue || '').trim() || !mid || !String(h.year || '').trim()) return 'incomplete';
  const n = parseInt(h.year, 10);
  if (!(Number.isInteger(n) && n >= HIGHLIGHT_YEAR_MIN && n <= HIGHLIGHT_YEAR_MAX)) return 'year';
  if (String(h.raUrl || '').trim() && !RA_URL_RE.test(h.raUrl)) return 'raUrl';
  return null;
};

// `focus` ({ section }, a new one each time it is asked) opens the form at one section (the "+" on your own profile):
// 'links' | 'sets' | 'releases' | 'videos' | 'pressPhotos' | 'nights' | 'highlights' | 'photos'.
// `managed` = an artist's profile edited by their agent instead of the
// member's own; what the server saved comes back through `onManagedChange`
// as a patch (the fields an agent may edit, never the artist's whole row).
// The agent also has Fill with Claude and the public page; verification,
// "offers only through my agent" and the passport stay the artist's.
const EditProfileScreen = ({ onClose, focus = null, managed = null, onManagedChange = null }) => {
  const { user: self, updateUser, profileOnly } = useAppContext();
  const user = managed || self;
  const saved = managed ? onManagedChange : updateUser;
  const { t: translate } = useLanguage();
  const t = agentWording(translate, managed);
  const title = managed ? t('manageArtist.editArtistInfo') : t('profile.editProfile');
  // The main photo saves on its own (upload, then framing), not with the form.
  const { onPick: onPickPhoto, setFocusOpen: openPhotoFocus, modals: photoModals } = useProfilePhoto({ profile: user, onChange: saved });
  const avatarInputRef = useRef(null);
  // Desktop v3 wraps the SAME form in editor chrome (components/desktop/
  // EditShell): sticky header with the actions, a section index, a live
  // preview. The fields below are untouched; the phone renders as before.
  const nativeDesktop = useNativeDesktop();

  // Opened from a "+" on the profile: the form opens already at that
  // section (jumped before the first paint, no visible scroll) and flashes
  // it once. If media above it loads and pushes it away, jump back once.
  useLayoutEffect(() => {
    if (!focus) return undefined;
    const el = document.querySelector(`[data-edit-section="${focus.section}"]`);
    if (!el) return undefined;
    el.scrollIntoView();
    const landedAt = el.getBoundingClientRect().top;
    el.classList.add('edit-section-focus');
    const settle = setTimeout(() => {
      if (Math.abs(el.getBoundingClientRect().top - landedAt) > 4) el.scrollIntoView();
    }, 400);
    const unflash = setTimeout(() => el.classList.remove('edit-section-focus'), 1600);
    return () => { clearTimeout(settle); clearTimeout(unflash); };
  }, [focus]);

  // Parse existing location
  const parseLocation = (location) => {
    if (!location) return { city: '', country: '', zone: '' };
    const parts = location.split(',').map(p => p.trim());
    if (parts.length >= 2) {
      const city = parts[0];
      const country = parts[1];
      const zone = getZoneFromCountry(country) || '';
      return { city, country, zone };
    }
    return { city: '', country: '', zone: '' };
  };

  const initialLocation = parseLocation(user?.location);

  const [editedUser, setEditedUser] = useState({
    ...user,
    genres: user?.genres || [],
    ...(hasMusic(user) ? { sets: setsOf(user) } : {}),
    pastHighlights: Array.isArray(user?.pastHighlights) ? user.pastHighlights : [],
    // A venue that only ever typed a room count gets that many empty rooms
    // to fill in; the count stays derived from the list from here on.
    venueRoomsSpec: Array.isArray(user?.venueRoomsSpec) ? user.venueRoomsSpec : (user?.role === 'VENUE' ? roomsFromCount(user?.venueRooms, t('editProfile.roomDefaultName')) : undefined),
    city: initialLocation.city,
    country: initialLocation.country,
    zone: initialLocation.zone
  });
  const withMusic = hasMusic(editedUser);
  const isArtist = editedUser.role === 'ARTIST';
  const [selectedGenres, setSelectedGenres] = useState(new Set(user?.genres || []));
  // The form as it opened, in the shape Save builds: Save sends only the
  // fields that differ from it (compared by value), so a field the form merely
  // carries (availableDates, travelSchedule, documents...) changed elsewhere
  // while it was open is never put back.
  const [opening] = useState(() => ({
    ...editedUser,
    location: editedUser.city && editedUser.country ? `${editedUser.city}, ${editedUser.country}` : editedUser.location || '',
    genres: user?.genres || [],
    photos: Array.isArray(user?.photos) ? user.photos : [],
  }));
  const [showAllGenres, setShowAllGenres] = useState(false);
  const [showGenresDropdown, setShowGenresDropdown] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const errorRef = useRef(null);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [error]);
  const [showFill, setShowFill] = useState(false);

  // One field of one past-show row.
  const patchHighlight = (i, patch) => setEditedUser((p) => ({
    ...p, pastHighlights: p.pastHighlights.map((h, j) => (j === i ? { ...h, ...patch } : h)),
  }));

  // "Fill with Claude": the ticked fields go into the form; Save still decides.
  const applyFill = (f) => {
    setEditedUser((prev) => {
      const next = { ...prev };
      for (const k of ['bio', 'bioLong', 'pronouns', 'soundcloud', 'spotify', 'bandcamp', 'residentAdvisor', 'instagram', 'website']) if (f[k]) next[k] = f[k];
      if (f.city) Object.assign(next, { city: f.city, country: f.country, zone: f.zone || getZoneFromCountry(f.country) || '' });
      if (f.highlights?.length) {
        // Same show = same venue, place and year; country and the RA link
        // may be new on Fill's copy (older rows were saved without them).
        const have = new Set((prev.pastHighlights || []).map(sameShow));
        const added = f.highlights.filter((h) => !have.has(sameShow(h)));
        next.pastHighlights = [...(prev.pastHighlights || []), ...added].slice(0, Math.max(HIGHLIGHT_MAX, (prev.pastHighlights || []).length));
      }
      // Sets and releases go to the top of their lists; a link already there
      // is skipped, and only as many as the list has room for — Fill never
      // pushes the member's own items out.
      if (f.sets?.length || f.releases?.length) {
        const have = mediaUrls(prev);
        const withRoom = (fresh, old, cap) => [...fresh.filter((m) => isNewMedia(m, have)).slice(0, Math.max(0, cap - old.length)), ...old];
        next.sets = withRoom(f.sets || [], prev.sets || [], MEDIA_CAPS.sets);
        next.releases = withRoom(f.releases || [], prev.releases || [], MEDIA_CAPS.releases);
      }
      return next;
    });
    // Ticking genres means "use these": they replace the list, not add to it.
    if (f.genres?.length) setSelectedGenres(new Set(f.genres));
  };

  // Role-specific gallery (VENUE: venue photos, PROMOTER: past flyers).
  // Existing entries are Storage URLs; new ones are data URLs until save.
  const [photos, setPhotos] = useState(Array.isArray(user?.photos) ? user.photos : []);
  const photoInputRef = useRef(null);
  const hasPhotoGallery = editedUser.role === 'VENUE' || editedUser.role === 'PROMOTER';

  const handleAddPhoto = async (event) => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await downscaleImageToDataUrl(file, { maxDimension: 1280, quality: 0.8 });
      // exact duplicates skipped — photos double as stable React keys
      setPhotos((prev) => (prev.length >= MAX_PROFILE_PHOTOS || prev.includes(dataUrl) ? prev : [...prev, dataUrl]));
    } catch (err) {
      appAlert(serverErrorText(err, t, t('editProfile.saveFailed')));
    }
  };

  // Highlight validation only applies to rows ADDED or EDITED this session —
  // rows matching what the profile loaded with pass untouched (the server
  // grandfathers them too, so legacy entries are never silently deleted).
  const initialHighlightSigs = useRef(
    new Set((Array.isArray(user?.pastHighlights) ? user.pastHighlights : []).map(highlightSignature))
  );
  const highlightIssueFor = (h) =>
    (initialHighlightSigs.current.has(highlightSignature(h)) ? null : highlightRowIssue(h, user?.role));
  const highlightsBlocked = useMemo(
    () => (editedUser.pastHighlights || []).some((h) => highlightIssueFor(h)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editedUser.pastHighlights, user?.role]
  );

  // At least one genre of the main list; one stored before that rule blocks nothing until it changes.
  const genresBlocked = onlyOtherGenres([...selectedGenres]) && !sameGenres([...selectedGenres], opening.genres);
  // What to correct before saving, said by the buttons too.
  const blockedText = (genresBlocked && t('editProfile.genreFromList')) || (highlightsBlocked && t('editProfile.highlightIncomplete'));

  // Pointer-based drag-to-reorder. Mouse drags start immediately; touch
  // requires a ~250ms long-press (a wandering finger cancels it), so normal
  // swipes scroll the page instead of scrambling the order. The drag always
  // ends on a window-level pointerup so releasing outside a tile can't
  // leave it stuck.
  const dragFrom = useRef(null);
  const [draggingIdx, setDraggingIdx] = useState(null);
  const longPressTimer = useRef(null);
  const pendingDrag = useRef(null); // { index, x, y, target, pointerId }
  const photoGridRef = useRef(null);

  const beginDrag = (index, target, pointerId) => {
    dragFrom.current = index;
    setDraggingIdx(index);
    try { target.setPointerCapture(pointerId); } catch { /* already released */ }
  };
  const cancelPendingDrag = () => {
    clearTimeout(longPressTimer.current);
    pendingDrag.current = null;
  };

  const handlePhotoPointerDown = (i) => (e) => {
    if (e.pointerType === 'touch') {
      pendingDrag.current = { index: i, x: e.clientX, y: e.clientY, target: e.currentTarget, pointerId: e.pointerId };
      longPressTimer.current = setTimeout(() => {
        const p = pendingDrag.current;
        pendingDrag.current = null;
        if (p) beginDrag(p.index, p.target, p.pointerId);
      }, 250);
    } else {
      beginDrag(i, e.currentTarget, e.pointerId);
    }
  };
  const handlePhotoPointerMove = (e) => {
    if (pendingDrag.current) {
      // finger moved before the long-press armed — it's a scroll, not a drag
      if (Math.hypot(e.clientX - pendingDrag.current.x, e.clientY - pendingDrag.current.y) > 8) {
        cancelPendingDrag();
      }
      return;
    }
    const from = dragFrom.current;
    if (from === null) return;
    if (e.pointerType === 'mouse' && e.buttons === 0) { endPhotoDrag(); return; }
    const tile = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-photo-idx]');
    if (!tile) return;
    const over = Number(tile.dataset.photoIdx);
    if (Number.isNaN(over) || over === from) return;
    setPhotos((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(over, 0, moved);
      return next;
    });
    dragFrom.current = over;
    setDraggingIdx(over);
  };
  const endPhotoDrag = () => {
    cancelPendingDrag();
    dragFrom.current = null;
    setDraggingIdx(null);
  };

  // Window-level release so a pointerup anywhere ends the drag, and a
  // non-passive touchmove blocker so the page doesn't scroll mid-drag
  // (React's synthetic touch listeners are passive).
  useEffect(() => {
    const end = () => {
      clearTimeout(longPressTimer.current);
      pendingDrag.current = null;
      dragFrom.current = null;
      setDraggingIdx(null);
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, []);
  useEffect(() => {
    const el = photoGridRef.current;
    if (!el) return undefined;
    const onTouchMove = (e) => { if (dragFrom.current !== null) e.preventDefault(); };
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => el.removeEventListener('touchmove', onTouchMove);
  }, [hasPhotoGallery]);

  const handleSave = async () => {
    try {
      setSaving(true);
      setError(null);

      // Combine city and country into location string
      const location = editedUser.city && editedUser.country
        ? `${editedUser.city}, ${editedUser.country}`
        : editedUser.location || '';

      const updatedProfile = {
        ...editedUser,
        location, // Use combined location string
        genres: Array.from(selectedGenres)
      };

      // Rooms seeded from the legacy count that the venue never filled in are
      // not worth storing (and would pin English names); send only real content.
      if (!Array.isArray(user?.venueRoomsSpec) && Array.isArray(updatedProfile.venueRoomsSpec) && !roomsHaveContent(updatedProfile.venueRoomsSpec)) {
        delete updatedProfile.venueRoomsSpec;
      }

      // city/country/zone are real profile columns (search filters read
      // them). Only send them when the picker state is COMPLETE — CitySearch
      // clears all three while typing, and legacy locations may not parse, so
      // a partial state must never wipe the stored columns (bio-only saves
      // included).
      if (!(editedUser.city && editedUser.country && editedUser.zone)) {
        delete updatedProfile.city;
        delete updatedProfile.country;
        delete updatedProfile.zone;
      }
      // The photo and its framing save on their own (useProfilePhoto) —
      // echoing the loaded values back would undo a change made here.
      delete updatedProfile.avatar;
      delete updatedProfile.avatarLarge;
      delete updatedProfile.avatarFocus;

      // Photo gallery only exists for venues/promoters; other roles must not
      // echo (or wipe) the stored value.
      if (hasPhotoGallery) {
        updatedProfile.photos = photos.slice(0, MAX_PROFILE_PHOTOS);
      } else {
        delete updatedProfile.photos;
      }

      // Highlights: untouched blank rows are dropped, not sent; anything
      // added or edited this session that's still incomplete blocks the save
      // (the button is disabled too — this is the defensive path). Untouched
      // legacy rows pass through and the server grandfathers them.
      if (Array.isArray(updatedProfile.pastHighlights)) {
        updatedProfile.pastHighlights = updatedProfile.pastHighlights.filter((h) => !highlightRowBlank(h));
        if (updatedProfile.pastHighlights.some((h) => highlightIssueFor(h))) {
          setError(t('editProfile.highlightIncomplete'));
          setSaving(false);
          return;
        }
      }

      const profileId = user.id;

      if (!profileId) {
        setError(t('editProfile.profileIdMissing'));
        setSaving(false);
        return;
      }

      // Only what changed since the form opened goes out.
      for (const k of Object.keys(updatedProfile)) {
        if (JSON.stringify(updatedProfile[k]) === JSON.stringify(opening[k])) delete updatedProfile[k];
      }
      if (!Object.keys(updatedProfile).length) { onClose(); return; }

      // Save to backend (short SoundCloud/Spotify share links are expanded server-side)
      const response = await apiService.updateProfile(profileId, updatedProfile);

      // Update local state with response from backend
      // SQL backend returns { message, profile }, so extract profile
      const updatedProfileData = response.profile || response;
      saved(updatedProfileData);

      onClose();
    } catch (err) {
      console.error('Failed to save profile:', err);
      console.error('Error details:', { message: err.message, stack: err.stack });
      setError(verifiedLinkText(err, t, user?.name || '') || agentActionErrorText(err, t, t('editProfile.saveFailed')));
      setSaving(false);
    }
  };

  // Genres typed in "Other", comma between two: a known one takes its usual
  // spelling (one from the list ticks its button), an unknown one stays as
  // written. Suggestions follow the one being typed.
  const [otherGenre, setOtherGenre] = useState('');
  const addGenres = (names) => {
    const next = [...selectedGenres];
    for (const g of names) if (!next.some((x) => sameGenre(x, g))) next.push(g);
    setSelectedGenres(new Set(next));
    setOtherGenre('');
  };
  const addOtherGenre = () => addGenres(typedGenres(otherGenre));
  const [, beforeLast, lastTyped] = /^(.*[,、，;])?(.*)$/s.exec(otherGenre);
  const genreSuggestions = suggestGenres(lastTyped, Array.from(selectedGenres));

  // New picks go to the end; the order is set by dragging in "Your genres".
  const handleGenreToggle = (genre) => {
    const newGenres = new Set(selectedGenres);
    if (newGenres.has(genre)) {
      newGenres.delete(genre);
    } else {
      newGenres.add(genre);
    }
    setSelectedGenres(newGenres);
  };

  // Collapsed view keeps the first 12 PLUS anything already selected, so a
  // selection never disappears behind the "+ more" fold.
  const displayedGenres = showAllGenres
    ? genresList
    : genresList.filter((g, i) => i < 12 || selectedGenres.has(g));

  const screenRef = useRef(null);
  useFitScreenHeight(screenRef, '--edit-screen-h');
  // The app scroller keeps the Profile tab's offset: opening Edit after
  // scrolling down the profile left this screen scrolled too, its header
  // under the app header. Start at the top; give the profile its place back.
  useLayoutEffect(() => {
    const scroller = screenRef.current?.closest('.app-content');
    if (!scroller) return undefined;
    const before = scroller.scrollTop;
    scroller.scrollTop = 0;
    return () => { scroller.scrollTop = before; };
  }, []);

  return (
    <div ref={screenRef} className={`screen active edit-profile-screen${nativeDesktop ? ' d3-edit' : ''}`}>
      {nativeDesktop ? (
        <EditHeader title={title} onCancel={onClose} onSave={handleSave} saving={saving} blocked={!!blockedText} />
      ) : (
      <div className="edit-profile-header">
        <button className="back-btn" onClick={onClose}>
          <CloseIcon />
        </button>
        <h1>{title}</h1>
        <div style={{ width: '24px' }}></div>
      </div>
      )}
      {nativeDesktop && <EditIndex />}

      <div className="edit-profile-content relative isolate">
        {/* faint engineering grid fading from the top (quiet-premium backdrop) */}
        <div
          aria-hidden
          className="pointer-events-none absolute -inset-x-5 -top-5 h-40 -z-10 bg-grid
                     [mask-image:radial-gradient(70%_100%_at_50%_0%,black,transparent)]"
        />
        <button type="button" className="btn btn-outline mb-4 w-full" onClick={() => setShowFill(true)}>
          ✦ {t('fill.button')}
        </button>
        <p className="form-hint" style={{ marginTop: -8, marginBottom: 16 }}>{t('fill.buttonHint')}</p>

        {/* Basic Info Section */}
        <div className="edit-section">
          <h3>{t('editProfile.basicInformation')}</h3>

          <div className="form-group" data-edit-section="avatar">
            <label>{t('editProfile.profilePhoto')}</label>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                aria-label={user?.avatar ? t('profile.changePhoto') : t('editProfile.addPhoto')}
                className="flex h-20 w-20 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-dashed border-white/25 bg-white/[0.04] p-0 text-white/60 [&>svg]:h-6 [&>svg]:w-6"
              >
                {user?.avatar ? <img src={user.avatar} alt="" className="h-full w-full object-cover" /> : <UploadIcon />}
              </button>
              <div className="flex min-w-0 flex-col items-start gap-1.5">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => avatarInputRef.current?.click()}>
                  {user?.avatar ? t('profile.changePhoto') : t('editProfile.addPhoto')}
                </button>
                {user?.avatar && (
                  <button type="button" className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-xs text-white/60 hover:text-white [&>svg]:h-3.5 [&>svg]:w-3.5" onClick={() => openPhotoFocus(true)}>
                    <FocusIcon /> {t('profile.positionPhoto')}
                  </button>
                )}
              </div>
            </div>
            <p className="form-hint">{t('editProfile.profilePhotoHint')}</p>
            <input ref={avatarInputRef} type="file" accept="image/*" onChange={onPickPhoto} style={{ display: 'none' }} />
            {photoModals}
          </div>
          
          <div className="form-group">
            <label>{t('editProfile.name')}</label>
            <input
              type="text"
              value={editedUser.name || ''}
              onChange={(e) => setEditedUser({ ...editedUser, name: e.target.value })}
              placeholder={t('editProfile.yourNamePlaceholder')}
            />
          </div>

          {editedUser.role === 'ARTIST' && (
            <div className="form-group">
              <label>{t('artistPage.pronouns')} <span className="text-white/35">· {t('artistPage.optional')}</span></label>
              <input
                type="text"
                maxLength={40}
                value={editedUser.pronouns || ''}
                onChange={(e) => setEditedUser({ ...editedUser, pronouns: e.target.value })}
                placeholder={t('artistPage.pronounsPlaceholder')}
              />
              <p className="m-0 mt-1.5 text-[11.5px] leading-relaxed text-white/40">{t('artistPage.pronounsHint')}</p>
            </div>
          )}

          {TRAVEL_ENABLED && editedUser.role === 'ARTIST' && !managed && (
            // Passport(s): private, only shown as visa/permit guidance on bookings.
            <div className="form-group">
              <label>{t('permits.passportLabel')} <span className="text-white/35">· {t('artistPage.optional')}</span></label>
              {[0, 1].map((i) => {
                const list = editedUser.nationalities || [];
                if (i === 1 && !list[0]) return null;
                return (
                  <select
                    key={i}
                    className={i ? 'mt-2' : ''}
                    value={list[i] || ''}
                    onChange={(e) => {
                      const next = [...list];
                      next[i] = e.target.value;
                      setEditedUser({ ...editedUser, nationalities: [...new Set(next.filter(Boolean))] });
                    }}
                  >
                    <option value="">{i ? t('permits.secondPassport') : t('permits.choosePassport')}</option>
                    {ALL_COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                );
              })}
              <p className="m-0 mt-1.5 text-[11.5px] leading-relaxed text-white/40">{t('permits.passportHint')}</p>
            </div>
          )}

          {/* A profile's role is fixed at creation (the backend ignores it on
              update anyway); a different role means a second profile. */}
          <div className="form-group">
            <label>{t('editProfile.role')}</label>
            <input
              type="text"
              value={t(`search.role${(editedUser.role || 'ARTIST').charAt(0)}${(editedUser.role || 'ARTIST').slice(1).toLowerCase()}`)}
              readOnly
              disabled
            />
            {/* Before launch there is no photo menu: the home has its own "Add another profile". */}
            {!managed && !profileOnly && <p className="m-0 mt-1.5 text-[11.5px] leading-relaxed text-white/40">{t('editProfile.roleFixed')}</p>}
          </div>

          {/* A person lists their nights, a radio its shows; a party brand IS the night. */}
          {editedUser.role === 'PROMOTER' && (
            <div className="form-group">
              <label>{t('artistPage.promoterKind')}</label>
              <div className="segmented-pick">
                {Object.entries(PROMOTER_KIND_KEYS).map(([k, key]) => (
                  <button key={k} type="button" className={editedUser.promoterKind === k ? 'is-on' : ''} onClick={() => setEditedUser({ ...editedUser, promoterKind: k })}>
                    {t(key)}
                  </button>
                ))}
              </div>
              <p className="m-0 mt-1.5 text-[11.5px] leading-relaxed text-white/40">{t('artistPage.promoterKindHint')}</p>
            </div>
          )}

          {/* City-first location picker (same UX as the apply form) */}
          <div className="form-group">
            <label>{t('editProfile.city')}</label>
            <CitySearch
              city={editedUser.city || ''}
              country={editedUser.country || ''}
              zone={editedUser.zone || ''}
              onSelect={(nextCity, nextCountry, nextZone) => {
                setEditedUser({ ...editedUser, city: nextCity, country: nextCountry, zone: nextZone });
              }}
            />
          </div>

          {editedUser.role === 'VENUE' && (
            <div className="form-group">
              <label>{t('editProfile.venueCapacity')}</label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={editedUser.venueCapacity || ''}
                onChange={(e) => setEditedUser({ ...editedUser, venueCapacity: e.target.value.replace(/[^0-9]/g, '') })}
                placeholder={t('editProfile.maxCapacity')}
              />
            </div>
          )}

          {editedUser.role === 'VENUE' && (
            <RoomGearEditor
              rooms={editedUser.venueRoomsSpec || []}
              onChange={(rooms) => setEditedUser({ ...editedUser, venueRoomsSpec: rooms, venueRooms: rooms.length ? String(rooms.length) : '' })}
            />
          )}

          {editedUser.role === 'AGENT' && (
            <div className="form-group">
              <label>{t('editProfile.agencyName')}</label>
              <input
                type="text"
                value={editedUser.agencyName || ''}
                onChange={(e) => setEditedUser({ ...editedUser, agencyName: e.target.value })}
                placeholder={t('editProfile.agencyNamePlaceholder')}
              />
            </div>
          )}

          <div className="form-group" style={{ marginBottom: '0' }}>
            <label>{editedUser.role === 'ARTIST' ? t('artistPage.shortBio') : t('profile.bio')}</label>
            <textarea
              value={editedUser.bio || ''}
              onChange={(e) => setEditedUser({ ...editedUser, bio: e.target.value })}
              placeholder={t('editProfile.bioPlaceholder')}
              rows="4"
            />
          </div>

          {/* Artists: the full bio opens behind "Read full bio" under the short one. */}
          {editedUser.role === 'ARTIST' && (
            <div className="form-group" style={{ marginTop: '16px', marginBottom: '0' }}>
              <label>{t('artistPage.fullBio')}</label>
              <p className="m-0 mb-2 text-xs text-white/40">{t('artistPage.fullBioHint')}</p>
              <textarea
                value={editedUser.bioLong || ''}
                onChange={(e) => setEditedUser({ ...editedUser, bioLong: e.target.value })}
                maxLength={8000}
                rows="8"
              />
            </div>
          )}

          {editedUser.role === 'ARTIST' && (
            <>
              <div className="form-group" style={{ marginTop: '16px' }}>
                <label>{t('artistPage.howYouPlay')}</label>
                <div className="mt-1 flex flex-wrap gap-2">
                  {PLAY_STYLES.map((style) => {
                    const on = (editedUser.playStyles || []).includes(style);
                    return (
                      <button
                        key={style}
                        type="button"
                        onClick={() => setEditedUser({
                          ...editedUser,
                          playStyles: on ? editedUser.playStyles.filter((x) => x !== style) : [...(editedUser.playStyles || []), style],
                        })}
                        className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-[12.5px] transition-colors ${on ? 'border-infrared/70 bg-infrared/[0.14] text-white' : 'border-white/12 bg-transparent text-white/60 hover:border-white/30'}`}
                      >
                        {t(`artistPage.play_${style}`)}
                      </button>
                    );
                  })}
                </div>
                <p className="m-0 mt-1.5 text-[11.5px] leading-relaxed text-white/40">{t('artistPage.howYouPlayHint')}</p>
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label>{t('artistPage.label')} <span className="text-white/35">· {t('artistPage.optional')}</span></label>
                <input
                  type="text"
                  maxLength={120}
                  value={editedUser.label || ''}
                  onChange={(e) => setEditedUser({ ...editedUser, label: e.target.value })}
                  placeholder={t('artistPage.labelPlaceholder')}
                />
                {!managed && <p className="m-0 mt-1.5 text-[11.5px] leading-relaxed text-white/40">{t('artistPage.agentNote')}</p>}
              </div>
            </>
          )}
        </div>

        {/* Genres Section */}
        <div className="edit-section" style={{ marginTop: '8px' }}>
          <div className="form-group">
            <label>{t('editProfile.genres')}</label>
            <GenreOrder genres={Array.from(selectedGenres)} onChange={(next) => setSelectedGenres(new Set(next))} />
            {/* Chip cloud: every genre is a tappable pill; selected = crimson. */}
            <div className="flex flex-wrap gap-2 mt-1">
              {displayedGenres.map(genre => {
                const on = selectedGenres.has(genre);
                return (
                  <button
                    key={genre}
                    type="button"
                    onClick={() => handleGenreToggle(genre)}
                    className={`px-3 py-1.5 rounded-lg border text-[10px] font-medium uppercase tracking-[0.12em]
                                font-tech cursor-pointer transition-colors ${
                      on
                        ? 'bg-infrared/[0.12] border-infrared/60 text-infrared'
                        : 'bg-[#0a0a0e] border-white/10 text-white/50 hover:border-white/25 hover:text-white/75'
                    }`}
                  >
                    {genre}
                  </button>
                );
              })}
              {genresList.length > 12 && (
                <button
                  type="button"
                  className="px-3 py-1.5 rounded-lg border border-transparent text-[10px] font-medium uppercase
                             tracking-[0.12em] font-tech cursor-pointer text-infrared/80 hover:text-infrared
                             bg-transparent transition-colors"
                  onClick={() => setShowAllGenres(!showAllGenres)}
                >
                  {showAllGenres ? t('manageArtist.showLess') : t('manageArtist.showAllGenres', { count: genresList.length })}
                </button>
              )}
            </div>
            <div className="mt-3 flex items-center gap-2">
              <input
                type="text"
                className="form-input min-w-0 flex-1 !py-2 !text-[13px]"
                maxLength={40}
                value={otherGenre}
                onChange={(e) => setOtherGenre(e.target.value)}
                onKeyDown={(e) => { if (isSubmitEnter(e)) { e.preventDefault(); addOtherGenre(); } }}
                placeholder={t('editProfile.otherGenre')}
              />
              <button type="button" className="btn btn-outline btn-sm shrink-0" onClick={addOtherGenre} disabled={!otherGenre.trim()}>+ {t('artistPage.add')}</button>
            </div>
            {genreSuggestions.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {genreSuggestions.map((g) => (
                  <button key={g} type="button" onClick={() => addGenres([...typedGenres(beforeLast || ''), g])}
                    className="cursor-pointer rounded-full border border-dashed border-white/25 bg-transparent px-3 py-1.5 text-[12px] text-white/70 transition-colors hover:border-infrared/50 hover:text-white">+ {g}</button>
                ))}
              </div>
            )}
            {genresBlocked && <p className="mt-2 mb-0 text-[11px] text-role-venue/90" role="alert">{t('editProfile.genreFromList')}</p>}
            <p className="mt-2 mb-0 text-[10px] text-white/30">
              {selectedGenres.size > 0
                ? t('search.nSelected', { n: selectedGenres.size })
                : t('editProfile.tapGenres')}
            </p>
          </div>
        </div>

        {/* Social Links Section */}
        <div className="edit-section" data-edit-section="links">
          <h3>{t('editProfile.socialLinks')}</h3>
          
          {!withMusic && (
          <div className="form-group">
            <label>{t('editProfile.soundcloudMixtape')}</label>
            <input
              type="url"
              value={editedUser.mixtape || ''}
              onChange={(e) => setEditedUser({ ...editedUser, mixtape: e.target.value })}
              placeholder="https://soundcloud.com/..."
            />
            <p className="mt-1 text-[11px] leading-relaxed text-white/40">
              {t('editProfile.soundcloudHint')}
            </p>
          </div>
          )}

          {withMusic && (
            <>
              <div className="form-group">
                <label>SoundCloud</label>
                <input type="url" value={editedUser.soundcloud || ''} onChange={(e) => setEditedUser({ ...editedUser, soundcloud: e.target.value })} placeholder="https://soundcloud.com/..." />
              </div>
              <div className="form-group">
                <label>Bandcamp</label>
                <input type="url" value={editedUser.bandcamp || ''} onChange={(e) => setEditedUser({ ...editedUser, bandcamp: e.target.value })} placeholder="https://yourname.bandcamp.com" />
              </div>
            </>
          )}

          {withMusic && (
            <div className="form-group">
              <label>{isArtist ? t('editProfile.spotifyArtist') : 'Spotify'}</label>
              <input
                type="url"
                value={editedUser.spotify || ''}
                onChange={(e) => setEditedUser({ ...editedUser, spotify: e.target.value })}
                placeholder={isArtist ? 'https://open.spotify.com/artist/...' : 'https://open.spotify.com/...'}
              />
              {isArtist && <p className="mt-1 text-[11px] leading-relaxed text-white/40">
                {t('editProfile.spotifyHint')}
              </p>}
            </div>
          )}

          {withMusic && (
            <div className="form-group">
              <label>{t('editProfile.residentAdvisorLabel')}</label>
              <input
                type="text"
                value={editedUser.residentAdvisor || ''}
                onChange={(e) => setEditedUser({ ...editedUser, residentAdvisor: e.target.value })}
                placeholder={isArtist ? t('editProfile.raArtistName') : 'https://ra.co/...'}
              />
            </div>
          )}

          <div className="form-group">
            <label>{t('editProfile.instagram')}</label>
            <input
              type="text"
              value={editedUser.instagram || ''}
              onChange={(e) => setEditedUser({ ...editedUser, instagram: e.target.value })}
              placeholder="@username"
            />
          </div>

          <div className="form-group">
            <label>{t('editProfile.website')}</label>
            <input
              type="url"
              value={editedUser.website || ''}
              onChange={(e) => setEditedUser({ ...editedUser, website: e.target.value })}
              placeholder="https://..."
            />
          </div>

          {editedUser.role === 'AGENT' && (
            <div className="form-group">
              <label>{t('editProfile.linkedin')}</label>
              <input
                type="url"
                value={editedUser.linkedin || ''}
                onChange={(e) => setEditedUser({ ...editedUser, linkedin: e.target.value })}
                placeholder="https://linkedin.com/in/..."
              />
            </div>
          )}
        </div>

        {withMusic && (
          <>
            <div className="edit-section" data-edit-section="sets">
              <h3>{t('artistPage.sets')}</h3>
              <p className="m-0 mb-3 text-xs leading-relaxed text-white/45">{t('artistPage.setsHint')}</p>
              <MediaLinksEditor profileId={user.id} kind="set" items={editedUser.sets} onChange={(sets) => setEditedUser({ ...editedUser, sets })} />
            </div>
            <div className="edit-section" data-edit-section="releases">
              <h3>{t('artistPage.releases')}</h3>
              <p className="m-0 mb-3 text-xs leading-relaxed text-white/45">{t('artistPage.releasesHint')}</p>
              <ReleasesEditor profileId={user.id} items={editedUser.releases} onChange={(releases) => setEditedUser({ ...editedUser, releases })} />
            </div>
          </>
        )}

        {editedUser.role === 'ARTIST' && (
          <>
            <div className="edit-section" data-edit-section="videos">
              <h3>{t('artistPage.videos')}</h3>
              <p className="m-0 mb-3 text-xs leading-relaxed text-white/45">{t('artistPage.videosHint')}</p>
              <MediaLinksEditor profileId={user.id} kind="video" items={editedUser.videos} onChange={(videos) => setEditedUser({ ...editedUser, videos })} />
            </div>
            <div className="edit-section" data-edit-section="pressPhotos">
              <h3>{t('artistPage.pressPhotos')}</h3>
              <p className="m-0 mb-3 text-xs leading-relaxed text-white/45">{t('artistPage.pressPhotosHint')}</p>
              <PressPhotosEditor items={editedUser.pressPhotos} onChange={(pressPhotos) => setEditedUser({ ...editedUser, pressPhotos })} />
            </div>
          </>
        )}

        {hasNights(editedUser) && (
          <div className="edit-section" data-edit-section="nights">
            <h3>{t(nightsWording(editedUser).yours)}</h3>
            <p className="m-0 mb-3 text-xs leading-relaxed text-white/45">{t(nightsWording(editedUser).hint)}</p>
            <NightsEditor wording={nightsWording(editedUser)} items={editedUser.nights} onChange={(nights) => setEditedUser({ ...editedUser, nights })} />
          </div>
        )}

        {/* Photo gallery — venues show the space, promoters their flyers */}
        {hasPhotoGallery && (
          <div className="edit-section" data-edit-section="photos">
            <div className="flex items-baseline justify-between">
              <h3>{editedUser.role === 'VENUE' ? t('editProfile.venuePhotos') : t('editProfile.pastFlyers')}</h3>
              <span className="text-[10px] font-tech uppercase tracking-[0.15em] text-white/40">
                {photos.length}/{MAX_PROFILE_PHOTOS}
              </span>
            </div>
            <p className="m-0 mb-3 text-xs text-white/40">
              {editedUser.role === 'VENUE' ? t('editProfile.venuePhotosHint') : t('editProfile.pastFlyersHint')}
            </p>
            <div ref={photoGridRef} className="grid grid-cols-3 gap-2">
              {photos.map((src, i) => (
                <div
                  key={src}
                  data-photo-idx={i}
                  onPointerDown={handlePhotoPointerDown(i)}
                  onPointerMove={handlePhotoPointerMove}
                  className={`relative aspect-square rounded-xl border overflow-hidden bg-[#0a0a0e]
                              select-none cursor-grab active:cursor-grabbing
                              ${draggingIdx === i ? 'border-infrared/60 opacity-70' : 'border-white/10'}`}
                >
                  <img src={src} alt="" draggable={false} className="w-full h-full object-cover" />
                  <button
                    type="button"
                    aria-label={t('common.delete')}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => setPhotos((prev) => prev.filter((_, j) => j !== i))}
                    className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/70 border border-white/20
                               flex items-center justify-center text-white text-sm leading-none cursor-pointer
                               hover:border-role-venue/60 hover:text-role-venue transition-colors"
                  >
                    ×
                  </button>
                </div>
              ))}
              {photos.length < MAX_PROFILE_PHOTOS && (
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="aspect-square rounded-xl border border-dashed border-white/20 bg-transparent
                             flex flex-col items-center justify-center gap-1 text-white/50 cursor-pointer
                             hover:border-infrared/50 hover:text-infrared transition-colors"
                >
                  <span className="text-2xl leading-none">+</span>
                  <span className="text-[9px] font-tech uppercase tracking-[0.15em]">{t('editProfile.addPhoto')}</span>
                </button>
              )}
            </div>
            {photos.length > 1 && (
              <p className="m-0 mt-2 text-[10px] text-white/30">{t('editProfile.dragToReorder')}</p>
            )}
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              onChange={handleAddPhoto}
              style={{ display: 'none' }}
            />
          </div>
        )}

        {/* Past highlights — free-text career credits, all main roles.
            Artist: gigs · Promoter: past events · Venue: notable nights */}
        {['ARTIST', 'PROMOTER', 'VENUE', 'AGENT'].includes(user?.role) && (
          <div className="edit-section" data-edit-section="highlights">
            <h3>{t('artistPage.highlights')}</h3>
            <p className="m-0 mb-3 text-xs text-white/40">
              {user.role === 'AGENT'
                ? t('artistPage.agentHighlightsHint')
                : user.role === 'PROMOTER'
                ? t('editProfile.pastHighlightsHintPromoter')
                : user.role === 'VENUE'
                  ? t('editProfile.pastHighlightsHintVenue')
                  : t('editProfile.pastHighlightsHint')}
            </p>
            <div className="flex flex-col gap-2.5">
              {(editedUser.pastHighlights || []).map((h, i) => (
                <div key={i} className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    className="form-input flex-[2]"
                    placeholder={user?.role === 'VENUE' ? t('offer.eventName') : t('editProfile.venuePlaceholder')}
                    value={h.venue || ''}
                    onChange={(e) => patchHighlight(i, { venue: e.target.value })}
                  />
                  {/* middle field: artists log the city (from the city database, so the
                      country comes with it), promoters/venues the artist */}
                  {user?.role === 'ARTIST' ? (
                    <div className="min-w-0 flex-[2]">
                      <CitySearch
                        city={h.city || ''}
                        country={h.country || ''}
                        zone=""
                        compact
                        freeText
                        onSelect={(city, country) => patchHighlight(i, { city, country })}
                      />
                    </div>
                  ) : (
                    <input
                      type="text"
                      className="form-input flex-[2]"
                      placeholder={t('search.roleArtist')}
                      value={h.artist || ''}
                      onChange={(e) => patchHighlight(i, { artist: e.target.value })}
                    />
                  )}
                  <input
                    type="text"
                    inputMode="numeric"
                    className="form-input flex-1 min-w-[64px]"
                    placeholder={t('editProfile.yearPlaceholder')}
                    maxLength={4}
                    value={h.year || ''}
                    onChange={(e) => patchHighlight(i, { year: e.target.value.replace(/[^0-9]/g, '') })}
                  />
                  <button
                    type="button"
                    aria-label={t('common.delete')}
                    className="shrink-0 w-8 h-8 rounded-full border border-white/15 bg-transparent text-white/50 hover:text-role-venue hover:border-role-venue/50 cursor-pointer"
                    onClick={() => setEditedUser((p) => ({ ...p, pastHighlights: p.pastHighlights.filter((_, j) => j !== i) }))}
                  >
                    ×
                  </button>
                </div>
                {/* optional RA event link — only ra.co / residentadvisor.net URLs are stored */}
                <div className="flex items-center gap-2">
                  {isArtist && <FlyerPicker flyer={h.flyer} onChange={(flyer) => patchHighlight(i, { flyer })} />}
                  <input
                    type="url"
                    className="form-input min-w-0 flex-1 !text-xs !py-2"
                    placeholder={t('editProfile.raEventLink')}
                    value={h.raUrl || ''}
                    onChange={(e) => patchHighlight(i, { raUrl: e.target.value.trim() })}
                  />
                  <MoveButtons
                    index={i}
                    count={editedUser.pastHighlights.length}
                    onMove={(from, to) => setEditedUser((p) => ({ ...p, pastHighlights: move(p.pastHighlights, from, to) }))}
                  />
                </div>
                {(() => {
                  const issue = highlightIssueFor(h);
                  if (!issue) return null;
                  return (
                    <p className="m-0 text-[11px] text-role-venue/90">
                      {issue === 'raUrl'
                        ? t('editProfile.raLinkInvalid')
                        : issue === 'year'
                          ? t('editProfile.yearOutOfRange', { min: HIGHLIGHT_YEAR_MIN, max: HIGHLIGHT_YEAR_MAX })
                          : t('editProfile.highlightIncomplete')}
                    </p>
                  );
                })()}
                </div>
              ))}
              {(editedUser.pastHighlights || []).length < HIGHLIGHT_MAX ? (
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setEditedUser({
                    ...editedUser,
                    pastHighlights: [...(editedUser.pastHighlights || []), { venue: '', city: '', artist: '', year: '' }],
                  })}
                >
                  + {t('editProfile.addHighlight')} ({(editedUser.pastHighlights || []).length}/{HIGHLIGHT_MAX})
                </button>
              ) : (
                <p className="m-0 text-xs text-white/40">{t('editProfile.highlightsFull', { max: HIGHLIGHT_MAX })}</p>
              )}
            </div>
          </div>
        )}

        {/* Every role may publish a page (2026-11-17); an agent, their artist's. */}
        <PublicPageSettings profileId={user.id} managed={!!managed} focused={focus?.section === 'publicPage'} />

        {/* Action Buttons */}
        {blockedText && (
          <p className="m-0 mb-2 text-[11px] text-role-venue/90 text-center">
            {blockedText}
          </p>
        )}
        {/* Why the save was refused, by the buttons; brought into view because
            on desktop Save sits in the header, far from here. */}
        {error && (
          <div
            ref={errorRef}
            style={{
              padding: '12px 16px',
              marginBottom: '20px',
              backgroundColor: 'rgba(220, 53, 69, 0.1)',
              border: '1px solid rgba(220, 53, 69, 0.3)',
              borderRadius: '8px',
              color: '#F5576C'
            }}
          >
            {error}
          </div>
        )}
        <div className="edit-actions">
          <button className="btn btn-secondary btn-full" onClick={onClose} disabled={saving}>
            {t('editProfile.cancel')}
          </button>
          <button
            className="btn btn-primary btn-full"
            onClick={handleSave}
            disabled={saving || !!blockedText}
          >
            {saving ? t('editProfile.saving') : t('editProfile.saveChanges')}
          </button>
        </div>
      </div>
      {nativeDesktop && <EditPreview draft={editedUser} genres={Array.from(selectedGenres)} photos={hasPhotoGallery ? photos : []} />}
      {showFill && (
        <FillWithClaudeSheet
          profileId={user.id}
          managed={!!managed}
          current={{ ...editedUser, genres: Array.from(selectedGenres) }}
          onApply={applyFill}
          onClose={() => setShowFill(false)}
        />
      )}
    </div>
  );
};

export default EditProfileScreen;