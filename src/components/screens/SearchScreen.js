import AgencyTeamSheet, { AgencySearchCard } from '../common/AgencyTeamSheet';
import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import OverlayPortal from '../common/OverlayPortal';
import { appAlert } from '../../utils/dialogs';
import { isVerificationGate, likeFailure, requestFailureText } from '../../utils/errors';
import { zones, countriesByZone, citiesByCountry, genresList } from '../../data/profiles';
import { HeartIcon, FilterIcon, SlashCircleIcon, SearchIcon, GlobeIcon, ListIcon } from '../../utils/icons';
import LikeConnectTip from '../common/LikeConnectTip';
import ViewProfileScreen from './ViewProfileScreen';
import PhotoCard, { PhotoCardLike } from '../common/PhotoCard';
import Modal from '../common/Modal';
import ConnectionChoiceModal from '../common/ConnectionChoiceModal';
import { useAppContext } from '../../contexts/AppContext';
import { useLanguage } from '../../contexts/LanguageContext';
import apiService from '../../services/api';
import LoadingGlobe from '../common/LoadingGlobe';
import LoadError from '../common/LoadError';
import FilterList from '../common/FilterList';
import CitySearch from '../common/CitySearch';
import LimitReachedModal from '../common/LimitReachedModal';
import ProfileMiniGrid from '../common/ProfileMiniGrid';
import useProfileSuggestions from '../../hooks/useProfileSuggestions';
import { isPremiumViewer, searchTierNameKey } from '../../utils/subscription';
import useBlocksChanged, { isBlockedRow } from '../../hooks/useBlocksChanged';
import { toRepEntries, repEntryId, repEntryName, findRepEntry } from '../../utils/representation';
import { NO_EXTRAS, isDescription, extrasParams, extraChips, fitAnswer, askNotes, askDescribed, sameFilters, isNearElsewhere } from '../../utils/describedSearch';
import { parseQuickSearch, mergeList } from '../../utils/quickSearch';
import { isLocalPlaceName } from '../../data/placeNames';
import { roleLabel } from '../../utils/roles';
// The globe pulls in d3-geo + a world topojson (~150KB) — only load it when the
// user actually switches to the globe view (matches the PdfViewer lazy pattern).
const SearchGlobe = lazy(() => import('../common/SearchGlobe'));

// "Near a city": anywhere within the radius, whatever the town is called.
const NEAR_RADII = [25, 50, 100, 300];
const DEFAULT_NEAR_KM = 100;

// The filter sheet's lists, plus what only a described search sets
// (utils/describedSearch: near a city, venue capacity and equipment, travel).
const EMPTY_FILTERS = { roles: [], zones: [], countries: [], cities: [], genres: [], ...NO_EXTRAS };
const LIST_KEYS = ['roles', 'zones', 'countries', 'cities', 'genres'];

const SearchScreen = ({ onOpenChat, onNavigateToMessages, onOpenPremium, accountUser }) => {
  const { user, likedProfiles, toggleLike, sentRequests, sendConnectionRequest, connectedUsers, receivedRequests } = useAppContext();
  const { t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  // What the globe has open (a city or a country); carried into the list
  // filters when the view switches so the selection is not lost.
  const [globeSelection, setGlobeSelection] = useState(null);
  const [globeRestore, setGlobeRestore] = useState(null); // place to reopen when back from the list
  const [viewMode, setViewMode] = useState('globe'); // 'globe' | 'list' — the globe IS the search landing
  // "Suggested for you" — complementary-role recommendations shown on the
  // list view's empty state (no query, no filters).
  const suggestedProfiles = useProfileSuggestions(user?.id);
  // FREE member tapped a locked city or the Travelling view: { kind: 'city', city } | { kind: 'travel' } | null
  const [globeUpsell, setGlobeUpsell] = useState(null);
  const stageRef = useRef(null);
  const [stageH, setStageH] = useState(0);
  const [showFilters, setShowFilters] = useState(false);
  const filtersOnOpen = useRef(null); // snapshot to restore when filters are dismissed via X
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  // A described search in flight or just read: { busy } | { unmatched } | { error } | null.
  const [ask, setAsk] = useState(null);
  const [searchResults, setSearchResults] = useState([]);
  const [agencyResults, setAgencyResults] = useState([]);
  const [openAgencyId, setOpenAgencyId] = useState(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [viewingProfile, setViewingProfile] = useState(null);
  const [showMessageModal, setShowMessageModal] = useState(false);
  const [showConnectionChoice, setShowConnectionChoice] = useState(false);
  const [selectedProfile, setSelectedProfile] = useState(null);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [profilesLoaded, setProfilesLoaded] = useState(false); // Track if profiles loaded
  // The last browse or search failed: Retry, never "no results".
  const [loadFailed, setLoadFailed] = useState(false);
  const [likeLimitData, setLikeLimitData] = useState(null);
  const [showConnectionLimitModal, setShowConnectionLimitModal] = useState(false);
  const [connectionLimitData, setConnectionLimitData] = useState(null);

  // Dropdown states
  const [openDropdown, setOpenDropdown] = useState(null);

  // Global search access = the shared premium gate (expires TRIAL correctly,
  // unlike the old local tier-list copy).
  const hasGlobalSearch = () => isPremiumViewer(user);

  // Debug: Log when showConnectionChoice changes
  useEffect(() => {
    console.log('showConnectionChoice state changed:', showConnectionChoice);
    console.log('selectedProfile:', selectedProfile?.name);
  }, [showConnectionChoice, selectedProfile]);

  // One numbering for the browse list and the searches: only the newest
  // request may paint, clear the spinner or report a failure.
  const searchSeq = useRef(0);

  // Fetch profiles from backend
  const fetchProfiles = async () => {
    const seq = ++searchSeq.current;

    const startTime = performance.now();
    console.log('🔍 [SearchScreen] Starting to fetch profiles');

    setLoading(true);
    setLoadFailed(false);
    try {
      const apiStartTime = performance.now();
      // Use the authenticated search endpoint with location restrictions (pass active profile for tier check).
      // limit: 500 — this browse fetch also feeds the globe's city pins, and
      // the default 100-row page silently drops older profiles from the map.
      const response = await apiService.searchProfiles({ activeProfileId: user?.id, limit: 500 });
      if (seq !== searchSeq.current) return; // a search or a newer browse took over
      const apiEndTime = performance.now();

      // Handle both response formats (old: array, new: object with profiles array)
      const profiles = response.profiles || response;
      console.log(`✅ [SearchScreen] API call completed in ${(apiEndTime - apiStartTime).toFixed(0)}ms, got ${profiles?.length || 0} profiles`);
      console.log(`📍 [SearchScreen] User location restriction: ${response.userCity || 'N/A'}, tier: ${user?.subscriptionTier || 'FREE'}`);

      // Filter out current user's profile
      const filteredProfiles = (profiles || []).filter(profile => {
        return profile.id !== user?.id;
      });
      setSearchResults(filteredProfiles);
      setAgencyResults([]); // the browse list has no agency cards
      setProfilesLoaded(true);

      const endTime = performance.now();
      console.log(`✅ [SearchScreen] Total fetch time: ${(endTime - startTime).toFixed(0)}ms`);
    } catch (error) {
      if (seq !== searchSeq.current) return;
      console.error('❌ [SearchScreen] Error fetching profiles:', error);
      // What is on screen stays: a failed refresh says so, it does not empty the list.
      setLoadFailed(true);
    } finally {
      if (seq === searchSeq.current) setLoading(false);
    }
  };

  useEffect(() => {
    // Reset and reload profiles when user changes (e.g., login/logout)
    setProfilesLoaded(false);
    setSearchResults([]);
    setAgencyResults([]);
    // The list starts over, so the words and filters shown above it do too.
    lastQuery.current = '';
    setSearchQuery('');
    clearFilters();
    setHasSearched(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    // Load the browse list on mount, after a reset, and again for a new
    // profile even when the previous profile's load never finished.
    if (!profilesLoaded) {
      fetchProfiles();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profilesLoaded, user?.id]);

  // Full-bleed globe stage: fill exactly between the app header and the tab
  // bar. Measured off the (always-visible) header/tab-bar so it's correct even
  // while this tab is pre-warmed inside a hidden keep-mounted panel.
  useEffect(() => {
    if (viewMode !== 'globe' || viewingProfile) return undefined;
    const measure = () => {
      const header = document.querySelector('.app-header');
      const tabBar = document.querySelector('.tab-bar');
      const top = header ? header.getBoundingClientRect().bottom : 56;
      // Desktop (≥1024px) turns .tab-bar into a fixed LEFT SIDEBAR with top 0
      // — a tab-bar top at/above the header means it isn't below the content,
      // so the stage extends to the bottom of the window instead.
      const tabTop = tabBar ? tabBar.getBoundingClientRect().top : -1;
      const bottom = tabTop > top + 50 ? tabTop : window.innerHeight;
      setStageH(Math.max(420, Math.round(bottom - top)));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [viewMode, viewingProfile]);

  // The one way into the list (view switch, or a search typed on the globe):
  // the open city/country becomes the list filter, and the filters to use are
  // returned. FREE members can only browse their own country, so for them the
  // selection is dropped rather than tripping the upgrade alert. Read through
  // a ref so a search answered after an await sees the globe as it is now.
  const globeNow = useRef(null);
  globeNow.current = { viewMode, globeSelection };
  const toListView = (base, { keepPlace = true } = {}) => {
    const { viewMode: mode, globeSelection: sel } = globeNow.current;
    setGlobeSelection(null);
    setViewMode('list');
    if (!keepPlace || mode !== 'globe' || !sel || !hasGlobalSearch()) return base;
    return sel.city
      ? { ...base, cities: [sel.city], countries: [], zones: [] }
      : { ...base, countries: [sel.country], cities: [], zones: [] };
  };
  const switchView = (key) => {
    if (key === 'list') {
      const next = toListView(filters);
      if (next !== filters) {
        setFilters(next);
        handleSearch(next);
      }
      setGlobeRestore(null);
      return;
    }
    // List → globe with one city or country as the filter: the globe reopens
    // that place (closing its list clears the filter) and shows everyone again.
    let restore = null;
    if (key === 'globe' && viewMode === 'list' && !filters.zones.length
      && filters.cities.length + filters.countries.length === 1) {
      restore = filters.cities.length ? { city: filters.cities[0] } : { country: filters.countries[0] };
      const next = { ...filters, cities: [], countries: [] };
      setFilters(next);
      handleSearch(next);
    }
    setGlobeRestore(restore);
    setGlobeSelection(restore);
    setViewMode(key);
  };

  // Live search: the list follows the query as it is typed (Enter still works).
  const lastQuery = useRef(searchQuery);
  useEffect(() => {
    if (lastQuery.current === searchQuery) return undefined; // mount, StrictMode re-run
    lastQuery.current = searchQuery;
    const id = setTimeout(() => handleSearch(), 350);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const handleSearch = async (nextFilters = filters, query = searchQuery) => {
    const f = nextFilters;
    // Check if FREE tier user is trying to use location filters
    if (!hasGlobalSearch()) {
      const hasLocationFilters = f.zones.length > 0 || f.countries.length > 0 || f.cities.length > 0;

      if (hasLocationFilters) {
        const tierName = t(searchTierNameKey(user));
        // Show alert and clear location filters
        appAlert(t('search.locationFiltersAlert', { tierName, city: user.country || user.city }));

        // Clear location filters but keep other filters
        setFilters({
          ...f,
          zones: [],
          countries: [],
          cities: []
        });

        return; // Don't proceed with search
      }
    }

    // Numbered only once it really runs: a search refused above must not
    // throw away the answer of the one still in flight.
    const seq = ++searchSeq.current;
    setHasSearched(true);
    setLoading(true);
    setLoadFailed(false);
    try {
      const params = {};

      // Add active profile ID for per-profile subscription check
      if (user?.id) params.activeProfileId = user.id;
      // Add filters to params - send all selected values as arrays for OR logic
      if (query) params.search = query;
      params.limit = 500; // the globe needs the whole network, not the newest page
      if (f.roles.length > 0) params.roles = f.roles.join(',');
      if (f.zones.length > 0) params.zones = f.zones.join(',');
      if (f.countries.length > 0) params.countries = f.countries.join(',');
      if (f.cities.length > 0) params.cities = f.cities.join(',');
      if (f.genres.length > 0) params.genres = f.genres.join(',');
      Object.assign(params, extrasParams(f));

      const response = await apiService.searchProfiles(params);
      if (seq !== searchSeq.current) return; // a newer search is in flight
      // Handle both response formats (old: array, new: object with profiles array)
      const profiles = response.profiles || response;
      // Filter out current user's profile
      const filteredProfiles = (profiles || []).filter(profile => {
        return profile.id !== user?.id;
      });
      setSearchResults(filteredProfiles);
      setAgencyResults(response.agencies || []);

      // Beta T11: searched with a city filter beyond the member's own city.
      if (import.meta.env.VITE_TORA_ENV === 'beta'
        && f.cities.some((c) => c && c !== user?.city)) {
        window.dispatchEvent(new CustomEvent('tora:beta-task', { detail: { code: 'T11' } }));
      }
    } catch (error) {
      if (seq !== searchSeq.current) return;
      console.error('Search error:', error);
      setLoadFailed(true); // results already on screen stay under the Retry banner
    } finally {
      if (seq === searchSeq.current) setLoading(false);
    }
  };

  // Load again what is on screen: the search when there was one, else the browse list.
  const retryLoad = () => (hasSearched ? handleSearch() : fetchProfiles());

  // A block or unblock elsewhere: the server applies it per request, so drop
  // the person now and refetch the list as it stands (same query, filters).
  useBlocksChanged((change) => {
    if (change.blocked) setSearchResults((rows) => rows.filter((p) => !isBlockedRow(p, change)));
    if (hasSearched) handleSearch(filters);
    else setProfilesLoaded(false);
  });

  const toggleFilterItem = (filterType, value) => {
    const newFilters = { ...filters };
    const currentArray = newFilters[filterType];
    
    if (currentArray.includes(value)) {
      newFilters[filterType] = currentArray.filter(item => item !== value);
    } else {
      newFilters[filterType] = [...currentArray, value];
    }
    
    setFilters(newFilters);
  };


  // Anything newer than a described search in flight (typing, a plain
  // search, clearing) wins over its late answer.
  const askSeq = useRef(0);
  const dropAsk = () => { askSeq.current += 1; setAsk(null); };
  // The filters a described search was asked from: changed by the time it
  // answers (a chip removed, the sheet applied, globe ↔ list), the late answer
  // must not overwrite them. Read through a ref: the answer arrives after an await.
  const filtersNow = useRef(filters);
  filtersNow.current = filters;
  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    dropAsk();
  };
  const onQueryChange = (value) => {
    if (ask) dropAsk();
    setSearchQuery(value);
  };

  // Enter: a name searches as typed; a description is read into filters first.
  // A form, not a keydown: on iPhone, Return with an autocorrection pending
  // ("january" → "January") comes as a composing keydown and was dropped.
  const onQuerySubmit = (e) => { e.preventDefault(); submitQuery(); };
  const searchBox = (
    <form role="search" onSubmit={onQuerySubmit} className="min-w-0 flex-1">
      <input
        type="text"
        enterKeyHint="search"
        placeholder={t('search.askPlaceholder')}
        maxLength={200}
        value={searchQuery}
        onChange={(e) => onQueryChange(e.target.value)}
        className="h-11 w-full rounded-full border border-white/10 bg-black/35 px-4 text-sm text-white placeholder-white/40 outline-none backdrop-blur-md focus:border-white/25"
      />
    </form>
  );
  const submitQuery = () => {
    const text = searchQuery.trim();
    if (!isDescription(text)) {
      dropAsk();
      const quick = parseQuickSearch(text, { isPlace: isLocalPlaceName });
      if (quick) runQuick(quick); else handleSearch();
      return;
    }
    runAsk(text);
  };
  // "techno dj": genre and role words become chips on the spot (no AI, no
  // quota); what is left stays in the box as the text search.
  const runQuick = ({ roles, genres, text }) => {
    const next = toListView({ ...filters, roles: mergeList(filters.roles, roles), genres: mergeList(filters.genres, genres) });
    lastQuery.current = text; // the live search must not re-run the words
    setSearchQuery(text);
    setFilters(next);
    handleSearch(next, text);
  };
  const runAsk = async (text) => {
    const seq = ++askSeq.current;
    const askedFrom = filters;
    const stale = () => seq !== askSeq.current;
    const filtersChanged = () => !sameFilters(filtersNow.current, askedFrom);
    try {
      const answer = await askDescribed(text, { t, accountId: user?.userId || user?.id, onSend: () => setAsk({ busy: true }) });
      if (stale()) return;
      if (!answer) { dropAsk(); handleSearch(); return; } // cancelled the AI notice: a plain name search
      if (filtersChanged()) { setAsk(null); return; }
      const { filters: got, unmatched } = answer;
      const { name, read, placeLocked, travelLocked } = fitAnswer(got, { premium: hasGlobalSearch(), country: user?.country });
      if (travelLocked) setGlobeUpsell({ kind: 'travel' }); // who travels where is the Travelling view's premium data
      const next = { ...EMPTY_FILTERS, ...read };
      lastQuery.current = name; // the live search must not re-run the sentence
      setSearchQuery(name);
      setFilters(next);
      filtersOnOpen.current = next; // the sheet still open: its X keeps the answer, not what it replaced
      setAsk({ unmatched: unmatched || [], placeLocked });
      toListView(next, { keepPlace: false }); // the description decides the place, not the globe
      handleSearch(next, name);
    } catch (error) {
      if (stale()) return;
      if (filtersChanged()) { setAsk(null); return; }
      const code = error?.response?.data?.code;
      setAsk({ error: t(code === 'SEARCH_ASK_LIMIT' ? 'search.askLimit' : 'search.askFailed') });
      // The words as a plain search, rather than nothing, within the open globe
      // place; the note shows under the list's search bar, not on the globe.
      const next = toListView(filters);
      setFilters(next);
      handleSearch(next);
    }
  };
  // One removable chip per active filter: what a description was read into is
  // visible at a glance, including what only a description can set.
  const openFilters = () => { filtersOnOpen.current = filters; setShowFilters(true); };
  const removeFilter = (patch) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    handleSearch(next);
  };
  const listChip = (key, label) => (v) => ({
    key: `${key}:${v}`, label: label(v),
    // Without venues, venue capacity and equipment mean nothing.
    clear: { [key]: filters[key].filter((x) => x !== v), ...(key === 'roles' && v === 'VENUE' && { minCapacity: null, maxCapacity: null, gear: [] }) },
  });
  const askChips = [
    ...filters.roles.map(listChip('roles', (r) => roleLabel(r, t))),
    ...LIST_KEYS.slice(1).flatMap((k) => filters[k].map(listChip(k, (v) => v))),
    ...extraChips(filters, t, { zones: [], countries: [], cities: [] }),
  ];
  // A FREE member's own "Near a city" pick abroad: the server keeps search to
  // their country, so say so instead of showing an unexplained empty list.
  const nearLocked = !hasGlobalSearch() && isNearElsewhere(filters.near, user?.country);
  const notes = askNotes(nearLocked ? { ...ask, placeLocked: true } : ask, t, user?.country || user?.city || '');
  const setNear = (patch) => setFilters((f) => {
    const next = { ...(f.near || { radiusKm: DEFAULT_NEAR_KM }), ...patch };
    return { ...f, near: next.city ? next : null };
  });

  const getAvailableCountries = () => {
    if (filters.zones.length > 0) {
      return filters.zones.flatMap(zone => countriesByZone[zone] || []).sort();
    }
    return Object.values(countriesByZone).flat().sort();
  };

  const getAvailableCities = () => {
    let cities;
    if (filters.countries.length > 0) {
      cities = filters.countries.flatMap(country => citiesByCountry[country] || []);
    } else {
      cities = Object.values(citiesByCountry).flat();
    }

    // Remove duplicate "Other" entries - keep only one
    const uniqueCities = [...new Set(cities)];

    // Sort alphabetically, but put "Other" at the end
    return uniqueCities.sort((a, b) => {
      if (a === 'Other') return 1;
      if (b === 'Other') return -1;
      return a.localeCompare(b);
    });
  };

  const activeFilterCount = askChips.length;

  const handleLike = async (profileId, likedProfile) => {
    console.log('Like button clicked for profile:', profileId);
    console.log('Current user:', user);

    // Check if user is already liked (unlike action is always allowed)
    const isAlreadyLiked = likedProfiles.has(profileId);

    try {
      console.log('Calling toggleLike...');
      await toggleLike(profileId, likedProfile);
      console.log('Toggle like successful!');
    } catch (error) {
      console.error('Error liking profile:', error);
      console.error('Error details:', {
        status: error.response?.status,
        data: error.response?.data,
        message: error.message
      });

      const text = likeFailure(error, t, setLikeLimitData);
      if (text) appAlert(text);
    }
  };

  const handleConnect = (profile) => {
    console.log('SearchScreen handleConnect called with profile:', profile);
    console.log('profile.representedBy:', profile.representedBy);

    const profileId = profile.id;
    if (!sentRequests.has(profileId)) {
      setSelectedProfile(profile);

      const representedByArray = toRepEntries(profile.representedBy);
      const hasValidAgent = representedByArray.some(a => repEntryName(a) && repEntryId(a));

      console.log('hasValidAgent:', hasValidAgent);
      console.log('  profile.representedBy:', profile.representedBy);

      // If artist has a valid agent, show connection choice modal
      // Otherwise show the regular message modal
      if (hasValidAgent) {
        console.log('Opening ConnectionChoiceModal');
        setShowConnectionChoice(true);
      } else {
        console.log('Opening message modal');
        setShowMessageModal(true);
      }
    }
  };

  const handleConnectionChoice = async (targetProfileId, type, artistContext = null, userMessage = '') => {
    try {
      // Use the user's message if provided
      await sendConnectionRequest(targetProfileId, userMessage);

      // Show success feedback
      let targetName = selectedProfile.name;
      if (type === 'AGENT' && artistContext) {
        // An artist can have several agents — name the one actually being
        // contacted, not whichever happens to sit first in the array.
        targetName = repEntryName(findRepEntry(artistContext.representedBy, targetProfileId)) || t('search.agent');
      }
      appAlert(t('search.connectionRequestSent', { name: targetName }));
    } catch (error) {
      console.error('Error sending connection request:', error);
      console.error('Error details:', {
        status: error.response?.status,
        data: error.response?.data,
        message: error.message
      });

      // Check if this is a connection limit error (403)
      if (error.response?.status === 403 && error.response?.data?.error === 'CONNECTION_LIMIT_EXCEEDED') {
        const { limit, tier } = error.response.data;

        console.log('Connection limit reached! Opening modal with:', { limit, tier });

        // Show connection limit modal
        setConnectionLimitData({ limit, tier });
        setShowConnectionLimitModal(true);
        return;
      }

      // Only show alert for non-limit errors
      console.error('Connection request failed:', error);
      if (!isVerificationGate(error)) appAlert(requestFailureText(error, t));
    }
  };

  const handleMessage = (profile) => {
    // onOpenChat lands on the Messages tab itself. Calling
    // onNavigateToMessages as well used to undo it — tab navigation closes
    // overlays, including the chat just opened.
    if (onOpenChat) onOpenChat(profile);
  };

  const handleSendMessage = async () => {
    if (selectedProfile) {
      if (!message.trim()) {
        appAlert(t('search.pleaseWriteMessage'));
        return;
      }
      const profileId = selectedProfile.id;
      try {
        await sendConnectionRequest(profileId, message.trim());
        setShowMessageModal(false);
        setMessage('');
        setSelectedProfile(null);

        // Refetch what is on screen (the search and its filters, or the browse list)
        await retryLoad();
      } catch (error) {
        console.error('Error sending connection request:', error);
        console.error('Error details:', {
          status: error.response?.status,
          data: error.response?.data,
          message: error.message
        });

        // Check if this is a connection limit error (403)
        if (error.response?.status === 403 && error.response?.data?.error === 'CONNECTION_LIMIT_EXCEEDED') {
          const { limit, tier } = error.response.data;

          console.log('Connection limit reached! Opening modal with:', { limit, tier });

          // Close message modal first
          setShowMessageModal(false);
          setMessage('');
          setSelectedProfile(null);

          // Show connection limit modal
          setConnectionLimitData({ limit, tier });
          setShowConnectionLimitModal(true);
          return;
        }

        // Only show alert for non-limit errors
        if (!isVerificationGate(error)) appAlert(requestFailureText(error, t));
      }
    }
  };

  const handleProfileClick = (profile) => {
    setViewingProfile(profile);
  };

  // FREE discovery spans the whole country, but the list leads with the
  // member's own city (stable sort keeps the server order within each group).
  const listResults = hasGlobalSearch()
    ? searchResults
    : [...searchResults].sort(
        (a, b) => (a.city === user?.city ? 0 : 1) - (b.city === user?.city ? 0 : 1)
      );

  // FREE-tier upgrade pill — the single banner (premium members see none),
  // rendered identically right under the search line in both views.
  const upgradePill = user && !hasGlobalSearch() && (
    <button
      onClick={onOpenPremium}
      className="pointer-events-auto mx-auto mt-2 flex w-full max-w-[640px] items-center justify-center gap-2 rounded-full border border-infrared/35 bg-infrared/10 px-4 py-2 text-xs text-white/85 backdrop-blur-md"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5 shrink-0 text-infrared">
        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
      <span className="truncate">{t('profile.searchLimitedTo')} {user.country || user.city}</span>
      <span className="shrink-0 font-semibold text-infrared">{t('search.upgradeNow')}</span>
    </button>
  );

  // Icon-only Globe/List switch — lives on the same line as search + filter
  // in BOTH views so the chrome never moves when you flip.
  const viewToggle = (
    <div className="flex shrink-0 rounded-full border border-white/10 bg-black/35 p-0.5 backdrop-blur-md">
      {[
        { key: 'globe', Icon: GlobeIcon, label: t('search.viewGlobe') },
        { key: 'list', Icon: ListIcon, label: t('search.viewList') },
      ].map(({ key, Icon, label }) => (
        <button
          key={key}
          onClick={() => switchView(key)}
          aria-label={label}
          className={`flex h-10 w-10 items-center justify-center rounded-full transition [&_svg]:h-4 [&_svg]:w-4 ${
            viewMode === key ? 'bg-infrared/70 text-white' : 'text-white/45'
          }`}
        >
          <Icon />
        </button>
      ))}
    </div>
  );

  // Show viewing profile if selected. In list view the results stay docked
  // on the left and the profile opens as a right-hand pane on desktop
  // (mobile hides the master via CSS — full-screen as before).
  if (viewingProfile) {
    const profileDetail = (
      <ViewProfileScreen
        profile={viewingProfile}
        from="search"
        onClose={() => setViewingProfile(null)}
        onOpenChat={onOpenChat}
        onNavigateToMessages={onNavigateToMessages}
        onOpenPremium={onOpenPremium}
      />
    );
    if (viewMode === 'list') {
      return (
        <div className="md-split md-split-wide">
          <div className="md-master">{renderMain()}</div>
          <div className="md-detail">{profileDetail}</div>
        </div>
      );
    }
    return profileDetail;
  }

  return renderMain();

  function renderMain() {
  return (
    <div className="screen active search-screen" style={viewMode === 'globe' ? { padding: 0, minHeight: 0 } : undefined}>
      {/* ===== GLOBE — the search landing: a full-bleed map with floating chrome ===== */}
      {viewMode === 'globe' && (
        <div ref={stageRef} className="relative overflow-hidden" style={{ height: stageH || 'calc(100dvh - 130px)' }}>
          {loadFailed && !loading && (
            <div className="absolute inset-x-4 top-24 z-30 rounded-2xl border border-white/10 bg-black/70">
              <LoadError className="py-4" onRetry={retryLoad} />
            </div>
          )}
          <Suspense fallback={<div className="flex h-full items-center justify-center"><LoadingGlobe label={t('search.loadingProfiles')} /></div>}>
            <SearchGlobe
              profiles={searchResults}
              loading={loading}
              onSelectionChange={setGlobeSelection}
              restoreSelection={globeRestore}
              onSelectProfile={handleProfileClick}
              locked={!hasGlobalSearch()}
              userCity={user?.city}
              userCountry={user?.country}
              onLockedCity={(city) => setGlobeUpsell({ kind: 'city', city })}
              onLockedTravel={() => setGlobeUpsell({ kind: 'travel' })}
              topInset={user && !hasGlobalSearch() ? 118 : 66}
              bottomInset={8}
            />
          </Suspense>

          {/* floating translucent search bar + icon-only filter button */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-30 px-4 pt-3">
            <div className="pointer-events-auto mx-auto flex max-w-[640px] items-center gap-2">
              {searchBox}
              <button
                onClick={openFilters}
                aria-label={t('search.filters')}
                className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-black/35 text-white/80 backdrop-blur-md"
              >
                <span className="[&>svg]:h-4 [&>svg]:w-4"><FilterIcon /></span>
                {activeFilterCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-infrared px-1 text-[9px] font-semibold text-white">
                    {activeFilterCount}
                  </span>
                )}
              </button>
              {viewToggle}
            </div>

            {/* FREE tier only: a compact Premium ad (premium members see no banner) */}
            {upgradePill}
          </div>

        </div>
      )}

      {/* ===== LIST view ===== */}
      {viewMode === 'list' && (
      <div className="search-board relative isolate">
      {/* faint engineering grid fading from the top (quiet-premium backdrop) */}
      <div
        aria-hidden
        className="pointer-events-none absolute -inset-x-4 -top-3 h-48 -z-10 bg-grid
                   [mask-image:radial-gradient(70%_100%_at_50%_0%,black,transparent)]"
      />
      <div className="search-header mb-4">
        {/* Search bar + icon-only filter button — identical to the globe view */}
        <div className="flex items-center gap-2">
          {searchBox}
          <button
            onClick={openFilters}
            aria-label={t('search.filters')}
            className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-black/35 text-white/80 backdrop-blur-md"
          >
            <span className="[&>svg]:h-4 [&>svg]:w-4"><FilterIcon /></span>
            {activeFilterCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-infrared px-1 text-[9px] font-semibold text-white">
                {activeFilterCount}
              </span>
            )}
          </button>
          {viewToggle}
        </div>

        {/* FREE tier only: compact upgrade pill right under (premium sees no banner) */}
        {upgradePill}

        {/* A described search: what was read into filters, and what could not be */}
        {(notes.length > 0 || askChips.length > 0) && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-left" aria-live="polite">
            {askChips.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => removeFilter(c.clear)}
                aria-label={t('search.removeFilter', { label: c.label })}
                className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs text-white/85"
              >
                {c.label}<span aria-hidden className="text-white/45">×</span>
              </button>
            ))}
            {notes.map((n) => <span key={n} className={`w-full text-xs ${n === ask?.error ? 'text-[#FFB800]' : 'text-white/45'}`}>{n}</span>)}
          </div>
        )}

      </div>

      {/* Suggested for you — recommendation strip on the empty state
          (no query, no filters) */}
      {searchQuery.trim() === '' && activeFilterCount === 0 && suggestedProfiles.length > 0 && (
        <div className="mb-5 text-left">
          <p className="poster-h2 px-1">{t('search.suggestedForYou')}</p>
          <ProfileMiniGrid
            variant="scroll"
            poster
            showMeta
            profiles={suggestedProfiles}
            onOpenProfile={handleProfileClick}
          />
        </div>
      )}

      <LikeConnectTip viewerRole={user?.role} className="mb-4" />

      {/* Search Results */}
      <div className="search-results">
        {!loading && agencyResults.map((agency) => <AgencySearchCard key={agency.id} agency={agency} onOpen={setOpenAgencyId} />)}
        {openAgencyId && <AgencyTeamSheet organisationId={openAgencyId} onClose={() => setOpenAgencyId(null)} onOpenProfile={handleProfileClick} />}
        {loadFailed && !loading && listResults.length > 0 && <LoadError className="py-4" onRetry={retryLoad} />}
        {loading ? (
          <LoadingGlobe label={t('search.loadingProfiles')} />
        ) : loadFailed && listResults.length === 0 ? (
          <LoadError className="py-20" onRetry={retryLoad} />
        ) : listResults.length > 0 ? (
          listResults.map(profile => {
            const profileId = profile.id;
            const isLiked = likedProfiles.has(profileId);
            const isRequested = sentRequests.has(profileId);
            const isConnected = connectedUsers.has(profileId);
            const hasReceivedRequest = receivedRequests.has(profileId);

            return (
              <PhotoCard
                key={profileId}
                profile={profile}
                place={profile.distanceKm >= 5 ? `${profile.location} · ${t('search.kmAway', { km: profile.distanceKm })}` : profile.location}
                onOpen={() => handleProfileClick(profile)}
                actions={(
                  <>
                    <PhotoCardLike liked={isLiked} onClick={() => handleLike(profileId, profile)} />
                    {isConnected ? (
                      <button className="btn btn-primary" onClick={() => handleMessage(profile)}>
                        {t('search.message')}
                      </button>
                    ) : hasReceivedRequest || isRequested ? (
                      <button className="btn btn-disabled" disabled>
                        {t('search.pending')}
                      </button>
                    ) : (
                      <button className="btn btn-primary" onClick={() => handleConnect(profile)}>
                        {t('search.connect')}
                      </button>
                    )}
                  </>
                )}
              />
            );
          })
        ) : agencyResults.length > 0 ? null : (
          <div className="flex flex-col items-center py-20 text-center">
            <span aria-hidden className="text-white/15 [&>svg]:w-9 [&>svg]:h-9 mb-4"><SearchIcon /></span>
            <p className="text-sm text-white/50">{hasSearched ? t('search.noResults') : t('search.startSearching')}</p>
            <p className="text-xs text-white/30 mt-1.5">
              {hasSearched ? t('search.tryDifferentKeywords') : t('search.searchByNameOrFilters')}
            </p>
          </div>
        )}
      </div>
      </div>
      )}

      {/* Filter Full-Page Screen */}
      {showFilters && (
        <div className="screen active filter-screen">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-48 bg-grid
                       [mask-image:radial-gradient(70%_100%_at_50%_0%,black,transparent)]"
          />
          <div className="screen-header">
            <button
              className="back-btn"
              onClick={() => {
                // back = leave without applying: restore the snapshot taken at open
                if (filtersOnOpen.current) setFilters(filtersOnOpen.current);
                setShowFilters(false);
              }}
            >
              ←
            </button>
            <h2>{t('search.filters')}</h2>
            <div style={{ width: '32px' }}></div>
          </div>
          <div className="filter-screen-content">
          {/* Roles Dropdown */}
          <div className="filter-dropdown-group">
            <div 
              className="filter-dropdown-header"
              onClick={() => setOpenDropdown(openDropdown === 'roles' ? null : 'roles')}
            >
              <span>{t('search.roles')}</span>
              <span className="dropdown-value">
                {filters.roles.length > 0
                  ? t('search.nSelected', { n: filters.roles.length })
                  : t('search.selectRoles')
                }
              </span>
              <span className="dropdown-arrow">{openDropdown === 'roles' ? '▲' : '▼'}</span>
            </div>
            {openDropdown === 'roles' && (
              <div className="filter-dropdown-content">
                {['ARTIST', 'AGENT', 'PROMOTER', 'VENUE', 'RADIO'].map(role => (
                  <label key={role} className="filter-dropdown-item">
                    <input
                      type="checkbox"
                      checked={filters.roles.includes(role)}
                      onChange={() => toggleFilterItem('roles', role)}
                    />
                    {/* The other roles' labels are capitals in every language; radio matches them. */}
                    {role === 'RADIO'
                      ? <span className="uppercase">{t('search.roleRadio')}</span>
                      : <span>{t(`editProfile.${role.toLowerCase()}`)}</span>}
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Zones Dropdown */}
          <div className="filter-dropdown-group">
            <div 
              className="filter-dropdown-header"
              onClick={() => setOpenDropdown(openDropdown === 'zones' ? null : 'zones')}
            >
              <span>{t('search.zones')}</span>
              <span className="dropdown-value">
                {filters.zones.length > 0
                  ? t('search.nSelected', { n: filters.zones.length })
                  : t('search.selectZones')
                }
              </span>
              <span className="dropdown-arrow">{openDropdown === 'zones' ? '▲' : '▼'}</span>
            </div>
            {openDropdown === 'zones' && (
              <div className="filter-dropdown-content">
                {zones.map(zone => (
                  <label key={zone} className="filter-dropdown-item">
                    <input
                      type="checkbox"
                      checked={filters.zones.includes(zone)}
                      onChange={() => toggleFilterItem('zones', zone)}
                    />
                    <span>{zone}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Countries Dropdown */}
          <div className="filter-dropdown-group">
            <div 
              className="filter-dropdown-header"
              onClick={() => setOpenDropdown(openDropdown === 'countries' ? null : 'countries')}
            >
              <span>{t('search.countries')}</span>
              <span className="dropdown-value">
                {filters.countries.length > 0
                  ? t('search.nSelected', { n: filters.countries.length })
                  : t('search.selectCountries')
                }
              </span>
              <span className="dropdown-arrow">{openDropdown === 'countries' ? '▲' : '▼'}</span>
            </div>
            {openDropdown === 'countries' && (
              <FilterList items={getAvailableCountries()}>
                {(country) => (
                  <label key={country} className="filter-dropdown-item">
                    <input
                      type="checkbox"
                      checked={filters.countries.includes(country)}
                      onChange={() => toggleFilterItem('countries', country)}
                    />
                    <span>{country}</span>
                  </label>
                )}
              </FilterList>
            )}
          </div>

          {/* Cities Dropdown */}
          <div className="filter-dropdown-group">
            <div 
              className="filter-dropdown-header"
              onClick={() => setOpenDropdown(openDropdown === 'cities' ? null : 'cities')}
            >
              <span>{t('search.cities')}</span>
              <span className="dropdown-value">
                {filters.cities.length > 0
                  ? t('search.nSelected', { n: filters.cities.length })
                  : t('search.selectCities')
                }
              </span>
              <span className="dropdown-arrow">{openDropdown === 'cities' ? '▲' : '▼'}</span>
            </div>
            {openDropdown === 'cities' && (
              <FilterList items={getAvailableCities()}>
                {(city) => (
                  <label key={city} className="filter-dropdown-item">
                    <input
                      type="checkbox"
                      checked={filters.cities.includes(city)}
                      onChange={() => toggleFilterItem('cities', city)}
                    />
                    <span>{city}</span>
                  </label>
                )}
              </FilterList>
            )}
          </div>

          {/* Near a city */}
          <div className="filter-dropdown-group">
            <div
              className="filter-dropdown-header"
              onClick={() => setOpenDropdown(openDropdown === 'near' ? null : 'near')}
            >
              <span>{t('search.nearCity')}</span>
              <span className="dropdown-value">
                {filters.near
                  ? `${filters.near.city} · ${filters.near.radiusKm} km`
                  : t('search.nearAnywhere')}
              </span>
              <span className="dropdown-arrow">{openDropdown === 'near' ? '▲' : '▼'}</span>
            </div>
            {openDropdown === 'near' && (
              <div className="filter-dropdown-content flex flex-col gap-3" style={{ padding: 14 }}>
                <CitySearch
                  city={filters.near?.city || ''}
                  country={filters.near?.country || ''}
                  zone={filters.near?.zone || ''}
                  onSelect={(city, country, zone) => setNear({ city, country, zone })}
                />
                <div className="flex flex-wrap gap-2">
                  {NEAR_RADII.map((km) => (
                    <button key={km} type="button" onClick={() => setNear({ radiusKm: km })}
                      className={`cursor-pointer rounded-full border px-3 py-1 text-[12px] ${(filters.near?.radiusKm || DEFAULT_NEAR_KM) === km ? 'border-infrared bg-infrared/15 text-white' : 'border-white/15 bg-transparent text-white/70'}`}>
                      {km} km
                    </button>
                  ))}
                </div>
                <p className="m-0 text-[11px] leading-relaxed text-white/40">{t('search.nearHint')}</p>
              </div>
            )}
          </div>

          {/* Genres Dropdown */}
          <div className="filter-dropdown-group">
            <div 
              className="filter-dropdown-header"
              onClick={() => setOpenDropdown(openDropdown === 'genres' ? null : 'genres')}
            >
              <span>{t('search.genres')}</span>
              <span className="dropdown-value">
                {filters.genres.length > 0
                  ? t('search.nSelected', { n: filters.genres.length })
                  : t('search.selectGenres')
                }
              </span>
              <span className="dropdown-arrow">{openDropdown === 'genres' ? '▲' : '▼'}</span>
            </div>
            {openDropdown === 'genres' && (
              <FilterList items={genresList}>
                {(genre) => (
                  <label key={genre} className="filter-dropdown-item">
                    <input
                      type="checkbox"
                      checked={filters.genres.includes(genre)}
                      onChange={() => toggleFilterItem('genres', genre)}
                    />
                    <span>{genre}</span>
                  </label>
                )}
              </FilterList>
            )}
          </div>

          {/* Filter Actions */}
          <div className="filter-screen-actions">
            <button className="btn btn-outline" onClick={clearFilters}>
              {t('search.clearFilters')}
            </button>
            <button className="btn btn-primary" onClick={() => {
              handleSearch();
              setShowFilters(false);
            }}>
              {t('search.applyFilters')}
            </button>
          </div>
        </div>
        </div>
      )}

      {/* Message Modal */}
      {showMessageModal && selectedProfile && (
        <OverlayPortal><div className="message-modal-overlay" onClick={() => {
          setShowMessageModal(false);
          setSelectedProfile(null);
          setMessage('');
        }}>
          <div className="message-modal-bottom" onClick={(e) => e.stopPropagation()}>
            <h2 className="message-modal-title">{t('search.sendMessageTo')} {selectedProfile.name}</h2>
            <textarea
              placeholder={t('messages.writeMessage')}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={500}
              rows="5"
              className="message-textarea-bottom"
            />
            <div className="message-modal-actions">
              <button
                className="btn btn-outline btn-modal-cancel"
                onClick={() => {
                  setShowMessageModal(false);
                  setSelectedProfile(null);
                  setMessage('');
                }}
              >
                {t('messages.cancel')}
              </button>
              <button
                className="btn btn-primary btn-modal-send"
                onClick={handleSendMessage}
              >
                {t('messages.send')}
              </button>
            </div>
          </div>
        </div></OverlayPortal>
      )}

      {/* Connection Choice Modal */}
      {showConnectionChoice && selectedProfile && (
        <ConnectionChoiceModal
          artist={selectedProfile}
          onClose={() => {
            setShowConnectionChoice(false);
            setSelectedProfile(null);
          }}
          onConnect={handleConnectionChoice}
        />
      )}

      {/* Like Limit Modal */}
      {likeLimitData && (
        <LimitReachedModal
          type="likes"
          data={likeLimitData}
          onClose={() => setLikeLimitData(null)}
          onOpenPremium={onOpenPremium}
        />
      )}

      {/* Connection Limit Modal */}
      {showConnectionLimitModal && connectionLimitData && (
        <LimitReachedModal
          type="connections"
          data={connectionLimitData}
          onClose={() => setShowConnectionLimitModal(false)}
          onOpenPremium={onOpenPremium}
        />
      )}

      {/* Globe locked-city upsell (FREE members tapping a Premium pin) */}
      {globeUpsell && (
        <OverlayPortal><div className="modal-overlay" onClick={() => setGlobeUpsell(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{t(globeUpsell.kind === 'travel' ? 'globe.travelling' : 'search.globeLockedTitle')}</h3>
              <button className="modal-close" onClick={() => setGlobeUpsell(null)}>×</button>
            </div>
            <div className="modal-body">
              <div className="limit-message-centered">
                <div className="limit-icon">
                  <SlashCircleIcon />
                </div>
                <p className="limit-main-text">{globeUpsell.kind === 'travel' ? t('globe.travelLockedBody') : t('search.globeLockedBody', { city: globeUpsell.city })}</p>
              </div>
            </div>
            <div className="modal-footer">
              <button
                className="btn btn-outline"
                onClick={() => setGlobeUpsell(null)}
              >
                {t('common.close')}
              </button>
              <button
                className="btn btn-upgrade"
                onClick={() => {
                  setGlobeUpsell(null);
                  if (onOpenPremium) {
                    onOpenPremium();
                  }
                }}
              >
                {t('search.upgrade')}
              </button>
            </div>
          </div>
        </div></OverlayPortal>
      )}
    </div>
  );
  }
};

// Keep-mounted tabs re-render on every App state change; memo keeps
// hidden tabs cheap when their props are unchanged.
export default React.memo(SearchScreen);