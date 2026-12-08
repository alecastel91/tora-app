import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { subscribeToInbox } from '../services/realtime';
import { mockUsers, mockConversations, mockExploreFeed } from '../services/mockData';
import apiService from '../services/api';
import { showToast } from '../utils/toast';

const AppContext = createContext();

// The profile last switched to on this device, so a reload or a new launch
// reopens it instead of the account's first profile.
const ACTIVE_PROFILE_KEY = 'tora:active-profile';
const rememberedProfile = (profiles) => {
  try {
    const id = localStorage.getItem(ACTIVE_PROFILE_KEY);
    return id ? profiles.find((p) => p.id === id) : undefined;
  } catch { return undefined; }
};

export const useAppContext = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useAppContext must be used within AppProvider');
  }
  return context;
};

export const AppProvider = ({ children }) => {
  const [likedProfiles, setLikedProfiles] = useState(new Set());
  const [likedProfilesData, setLikedProfilesData] = useState([]); // Full profile objects
  const [sentRequests, setSentRequests] = useState(new Set());
  const [receivedRequests, setReceivedRequests] = useState(new Set());
  const [connectedUsers, setConnectedUsers] = useState(new Set());
  const [connectedUsersData, setConnectedUsersData] = useState([]); // Full profile objects
  const [likerProfilesData, setLikerProfilesData] = useState([]); // Full profile objects for likers

  // The profile whose graph SHOULD be showing right now (F6-02). A load/poll
  // captures the id it fetched for and discards its result if a profile switch
  // superseded it — otherwise an in-flight fetch for the old profile lands on
  // the new one's cards. Cleared-and-reset by switchProfile.
  const activeProfileIdRef = useRef(null);
  // The profile whose graph (likes, connections…) has landed: readers that
  // derive "done" from the graph (the onboarding checklist) wait for it so a
  // profile switch never flashes an empty graph as "nothing done yet".
  const [graphLoadedFor, setGraphLoadedFor] = useState(null);
  // Clear every per-profile graph Set/array in one place.
  const clearProfileGraph = () => {
    setLikedProfiles(new Set());
    setLikedProfilesData([]);
    setConnectedUsers(new Set());
    setConnectedUsersData([]);
    setSentRequests(new Set());
    setReceivedRequests(new Set());
    setLikerProfilesData([]);
    setNotifications([]);
  };

  // User will be set from backend after authentication
  const [user, setUser] = useState(null);

  // Multiple profiles for the same user (to be loaded from backend)
  const [userProfiles, setUserProfiles] = useState([]);

  // Account-level preferred currency (not profile-specific)
  const [preferredCurrency, setPreferredCurrency] = useState('USD');

  // Subscription tier from active profile (per-profile, synced when user changes)
  const [accountSubscriptionTier, setAccountSubscriptionTier] = useState('FREE');
  // Pre-launch profile-only account: no member graph to load or poll (the
  // server refuses those calls with PROFILE_ONLY). App sets it from /auth/me;
  // null = not known yet, and nothing member-wide loads until it is false.
  const [profileOnly, setProfileOnly] = useState(null);
  // Read at call time: the poll and inbox closures outlive the render that made them.
  const profileOnlyRef = useRef(profileOnly);
  profileOnlyRef.current = profileOnly;

  // Callback to refresh accountUser in App.js (registered by App.js on mount)
  const [refreshAccountUserCallback, setRefreshAccountUserCallback] = useState(null);
  // Account billing currency (EUR | JPY | USD) from /auth/me — App.js keeps it
  // in sync with accountUser so price-bearing components can read it anywhere.
  const [billingCurrency, setBillingCurrency] = useState('USD');

  // Sync subscription tier from active profile whenever user changes
  useEffect(() => {
    if (user?.subscriptionTier) {
      setAccountSubscriptionTier(user.subscriptionTier);
    } else if (user) {
      setAccountSubscriptionTier('FREE');
    }
  }, [user]);

  // Load profile-specific data when user/profile changes
  useEffect(() => {
    const loadProfileData = async () => {
      const userId = user?.id;
      if (!user || !userId || profileOnly !== false) return;
      // This effect keys on user?.id, so a re-run means the profile changed —
      // it must NOT be short-circuited by an in-flight load for the OLD profile
      // (F6-02). The stale guard below discards a superseded result instead.
      activeProfileIdRef.current = userId;

      const startTime = performance.now();
      console.log('🔄 [AppContext] Starting to load profile data for:', userId);

      try {
        const apiStartTime = performance.now();
        // OPTIMIZED: Fetch all data in one request
        const data = await apiService.getProfileData(userId);
        const apiEndTime = performance.now();
        console.log(`✅ [AppContext] API call completed in ${(apiEndTime - apiStartTime).toFixed(0)}ms`);

        // A profile switch during the fetch supersedes this result — discard it
        // rather than land the old profile's graph on the new profile's cards.
        if (activeProfileIdRef.current !== userId) return;

        setLikedProfiles(new Set(data.likedProfileIds || []));
        setLikedProfilesData(data.likedProfiles || []); // Store full profile objects
        setConnectedUsers(new Set(data.connectedProfileIds || []));
        setConnectedUsersData(data.connectedProfiles || []); // Store full profile objects
        setSentRequests(new Set(data.sentRequestIds || []));
        setReceivedRequests(new Set(data.receivedRequestIds || []));
        setLikerProfilesData(data.likerProfiles || []); // Store likers full profile objects
        setNotifications(data.notifications || []);
        setGraphLoadedFor(userId);

        const endTime = performance.now();
        console.log(`✅ [AppContext] Profile data loaded in ${(endTime - startTime).toFixed(0)}ms`);
      } catch (error) {
        console.error('❌ [AppContext] Error loading profile data:', error);
        // Only reset if this is still the active profile — a superseded load's
        // error must not wipe the profile the user actually switched to.
        if (activeProfileIdRef.current === userId) { clearProfileGraph(); setGraphLoadedFor(userId); }
      }
    };

    loadProfileData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, profileOnly]); // Re-load when the active profile changes, or access opens

  const [searchResults, setSearchResults] = useState([]);
  const [conversations] = useState(mockConversations);
  const [exploreFeed] = useState(mockExploreFeed);

  // Messages will be populated as users interact
  const [messages, setMessages] = useState({});
  
  const [notifications, setNotifications] = useState([]);

  // Reloads can overlap: the 60s poll that started BEFORE a like resolves
  // AFTER the optimistic update and writes the old likedProfiles back, then
  // the post-like reload lands — heart on, off, on. Only the newest reload
  // may publish. A call is never dropped because another is in flight: the
  // caller has just changed something and needs what the server says NOW,
  // which the earlier request may have read too soon.
  const reloadSeqRef = useRef(0);

  const updateUser = (userData) => {
    if (!userData) {
      // Signed out (or the session expired): nothing of this account may
      // survive into the next login — its graph, search results and
      // threads would otherwise show on the next account's cards until its
      // own load lands (or forever, when that load fails).
      activeProfileIdRef.current = null;
      reloadSeqRef.current += 1; // a reload still in flight must not put the account back
      clearProfileGraph();
      setGraphLoadedFor(null);
      setSearchResults([]);
      setMessages({});
      setUser(null);
      setUserProfiles([]);
      setProfileOnly(null);
      return;
    }

    // Case 1: userData is already an array of profiles (from login/refresh)
    if (Array.isArray(userData)) {
      if (userData.length === 0) return;
      setUserProfiles(userData);
      // Keep the active profile when it is still in the list (a billing
      // refresh); otherwise the first one — the server puts the default first.
      setUser((prev) => userData.find((p) => p.id === prev?.id) || rememberedProfile(userData) || userData[0]);
    }
    // Case 2: userData has a profiles property (object with profiles array)
    else if (userData.profiles && Array.isArray(userData.profiles)) {
      console.log('🔍 [AppContext updateUser] Setting profiles from object - count:', userData.profiles.length);
      console.log('🔍 [AppContext updateUser] Profiles:', userData.profiles.map(p => p.name));
      setUserProfiles(userData.profiles);
      // Set the first profile as active or find the active one
      const activeProfile = rememberedProfile(userData.profiles) || userData.profiles.find(p => p.isActive) || userData.profiles[0];
      setUser(activeProfile);
    }
    // Case 3: Single profile object
    else {
      console.log('🔍 [AppContext updateUser] Setting SINGLE profile:', userData.name || userData);
      console.log('🔍 [AppContext updateUser] Profile data:', userData);
      console.log('🔍 [AppContext updateUser] Profile id:', userData.id);
      // Single profile update - update within existing profiles array
      const profileId = userData.id;

      if (!profileId) {
        console.error('🔍 [AppContext updateUser] WARNING: Profile has no id!', userData);
      }

      // Check if this profile already exists in userProfiles
      const existingIndex = userProfiles.findIndex(p => p.id === profileId);

      if (existingIndex >= 0) {
        // Update existing profile in the array
        const updatedProfiles = [...userProfiles];
        updatedProfiles[existingIndex] = userData;
        console.log('🔍 [AppContext updateUser] Updated profile in array at index', existingIndex);
        setUserProfiles(updatedProfiles);
        setUser(userData);
      } else {
        // New profile (from signup/login) - add to array
        console.log('🔍 [AppContext updateUser] Adding new profile to array');
        setUser(userData);
        setUserProfiles([...userProfiles, userData]);
      }
    }
  };

  const switchProfile = (profileId) => {
    // Re-picking the active profile is not a switch: clearing its graph here
    // would never be refilled (the user?.id reload does not fire).
    if (profileId === user?.id) return;
    const newProfile = userProfiles.find(p => p.id === profileId);
    if (newProfile) {
      // Clear the previous profile's graph immediately so its like/connection/
      // request state can't show on the new profile's cards during the reload
      // (F6-02), and point the stale guard at the new profile so an in-flight
      // fetch for the old one is discarded.
      activeProfileIdRef.current = profileId;
      clearProfileGraph();
      setUser(newProfile);
      try { localStorage.setItem(ACTIVE_PROFILE_KEY, profileId); } catch { /* private mode */ }
      // Profile data reloads via the user?.id effect.
    }
  };

  const addProfile = (newProfile) => {
    setUserProfiles(prev => [...prev, newProfile]);
  };

  const deleteProfile = async (profileId) => {
    try {
      // Call backend API to delete profile
      await apiService.deleteProfile(profileId);

      // Remove from userProfiles array
      const updatedProfiles = userProfiles.filter(p => p.id !== profileId);
      setUserProfiles(updatedProfiles);

      // If we deleted the current profile, switch to another one
      if (user.id === profileId) {
        if (updatedProfiles.length > 0) {
          switchProfile(updatedProfiles[0].id);
        }
      }
    } catch (error) {
      console.error('Error deleting profile:', error);
      throw error;
    }
  };

  // Helper function to reload profile data (call after likes/connections change)
  const lastReloadSignatureRef = useRef('');
  const reloadProfileData = async () => {
    const userId = user?.id;
    if (!user || !userId || profileOnlyRef.current === null) return;
    const seq = ++reloadSeqRef.current;

    // Profile-only: no graph, but the account still changes (verification
    // approved, page published, access opened at launch) — refresh it alone.
    if (profileOnlyRef.current) {
      try {
        const userData = await apiService.getCurrentUser();
        if (seq !== reloadSeqRef.current) return;
        const currentProfile = userData.profiles?.find(p => p.id === userId);
        if (currentProfile) {
          setUser(currentProfile);
          setUserProfiles(userData.profiles);
        }
        if (refreshAccountUserCallback) refreshAccountUserCallback(userData);
      } catch (error) {
        console.error('Error refreshing profile-only account:', error);
      }
      return;
    }

    try {
      // OPTIMIZED: Fetch all data in one request
      const [profileData, userData] = await Promise.all([
        apiService.getProfileData(userId),
        apiService.getCurrentUser()
      ]);
      if (seq !== reloadSeqRef.current) return; // a newer reload superseded this one

      // A profile switch during this poll/reload supersedes it — discard rather
      // than clobber the new profile's graph with the old profile's data (F6-02).
      if (activeProfileIdRef.current && activeProfileIdRef.current !== userId) return;

      // Publish only when something actually changed. One signature gates
      // ALL the setters: publishing fresh Set/array identities every poll
      // re-rendered every consumer (including the keep-mounted tab screens)
      // even when nothing was new.
      const signature = userId + ':' + JSON.stringify([profileData, userData.profiles]);
      if (signature !== lastReloadSignatureRef.current) {
        lastReloadSignatureRef.current = signature;

        setLikedProfiles(new Set(profileData.likedProfileIds || []));
        setLikedProfilesData(profileData.likedProfiles || []);
        setConnectedUsers(new Set(profileData.connectedProfileIds || []));
        setConnectedUsersData(profileData.connectedProfiles || []);
        setSentRequests(new Set(profileData.sentRequestIds || []));
        setReceivedRequests(new Set(profileData.receivedRequestIds || []));
        setLikerProfilesData(profileData.likerProfiles || []);
        setNotifications(profileData.notifications || []);

        const currentProfile = userData.profiles.find(p => p.id === userId);
        if (currentProfile) {
          setUser(currentProfile);
          setUserProfiles(userData.profiles);
        }
        // Also refresh accountUser in App.js (usage stats, subscription tier)
        if (refreshAccountUserCallback) {
          refreshAccountUserCallback(userData);
        }
      }
    } catch (error) {
      console.error('Error reloading profile data:', error);
    }
  };

  // Periodic polling: refresh profile data to catch cross-user changes
  // (e.g. when another user accepts your connection request). Realtime
  // broadcasts cover chat; this is only a safety net, so 60s is plenty.
  useEffect(() => {
    if (!user?.id) return;

    // Only while the tab is visible: this is a safety net behind the realtime
    // broadcasts, and a net does not need casting at a screen nobody is
    // watching. Idle tabs polling round the clock were the bulk of prod
    // traffic.
    const pollInterval = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      reloadProfileData();
    }, 60000);

    // Catch up once on return, so pausing never leaves stale data on screen.
    const onVisible = () => {
      if (document.visibilityState === 'visible') reloadProfileData();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearInterval(pollInterval);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Live refresh: when this profile's inbox gets a realtime signal (new message,
  // an accepted connection/representation request), refetch soon instead of
  // waiting for the 60s poll — so e.g. an agent's roster updates when an artist
  // accepts, no manual refresh. Debounced: inbox broadcasts also fire on every
  // chat message (MessagesScreen has its own subscription for those), so an
  // active conversation must collapse into one trailing reload, not one per
  // message.
  const inboxReloadTimerRef = useRef(null);
  useEffect(() => {
    if (!user?.id || profileOnly !== false) return undefined;
    const unsub = subscribeToInbox(user.id, () => {
      if (inboxReloadTimerRef.current) clearTimeout(inboxReloadTimerRef.current);
      inboxReloadTimerRef.current = setTimeout(() => {
        reloadProfileData();
      }, 2500);
    });
    return () => {
      if (inboxReloadTimerRef.current) clearTimeout(inboxReloadTimerRef.current);
      if (typeof unsub === 'function') unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, profileOnly]);

  // Calendar matching functionality
  const getCalendarMatches = () => {
    const hasPremium = ['TRIAL', 'MONTHLY', 'YEARLY'].includes(accountSubscriptionTier);
    if (!user || !hasPremium) {
      return [];
    }

    // Get user's available dates
    const userAvailableDates = user.availableDates || [];
    if (userAvailableDates.length === 0) {
      return [];
    }

    // Convert user's available dates to Set for faster lookup
    const userDatesSet = new Set(userAvailableDates);

    const matches = [];

    // Search through all profiles (we'll need to fetch from backend in real implementation)
    // For now, we'll use the connected users and liked profiles we already have loaded
    const allProfilesToCheck = [
      ...connectedUsersData,
      ...likedProfilesData,
      ...likerProfilesData
    ];

    // Remove duplicates by ID
    const uniqueProfiles = Array.from(
      new Map(allProfilesToCheck.map(p => [p.id, p])).values()
    );

    for (const profile of uniqueProfiles) {
      // Skip self
      if (profile.id === user.id) continue;

      // Check role compatibility
      if (!isValidMatch(user.role, profile.role)) continue;

      // Check genre matching - must have at least one genre in common
      const userGenres = user.genres || [];
      const profileGenres = profile.genres || [];
      const hasCommonGenre = userGenres.some(genre => profileGenres.includes(genre));

      if (!hasCommonGenre && userGenres.length > 0 && profileGenres.length > 0) {
        continue;
      }

      // Check for overlapping available dates
      const profileAvailableDates = profile.availableDates || [];
      const overlappingDates = profileAvailableDates.filter(date => userDatesSet.has(date));

      if (overlappingDates.length > 0) {
        // Format dates for display
        const datesFormatted = formatMatchDates(overlappingDates);

        matches.push({
          profile,
          dates: datesFormatted,
          matchCount: overlappingDates.length,
          rawDates: overlappingDates
        });
      }
    }

    // Sort by number of matching dates (most matches first)
    matches.sort((a, b) => b.matchCount - a.matchCount);

    return matches;
  };

  // Helper function to format overlapping dates for display
  const formatMatchDates = (dates) => {
    if (dates.length === 0) return '';

    // Sort dates
    const sortedDates = [...dates].sort();

    // Group consecutive dates
    const groups = [];
    let currentGroup = [sortedDates[0]];

    for (let i = 1; i < sortedDates.length; i++) {
      const prevDate = new Date(sortedDates[i - 1]);
      const currDate = new Date(sortedDates[i]);
      const dayDiff = (currDate - prevDate) / (1000 * 60 * 60 * 24);

      if (dayDiff === 1) {
        // Consecutive date
        currentGroup.push(sortedDates[i]);
      } else {
        // Gap - start new group
        groups.push(currentGroup);
        currentGroup = [sortedDates[i]];
      }
    }
    groups.push(currentGroup);

    // Format each group
    const formattedGroups = groups.slice(0, 3).map(group => {
      const startDate = new Date(group[0]);
      const endDate = new Date(group[group.length - 1]);

      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const month = monthNames[startDate.getMonth()];
      const year = startDate.getFullYear();

      if (group.length === 1) {
        return `${month} ${startDate.getDate()}, ${year}`;
      } else {
        return `${month} ${startDate.getDate()}-${endDate.getDate()}, ${year}`;
      }
    });

    return formattedGroups.join('; ');
  };

  // Helper function to determine valid matches based on roles
  const isValidMatch = (role1, role2) => {
    const validPairs = [
      ['ARTIST', 'VENUE'],
      ['ARTIST', 'PROMOTER'],
      ['PROMOTER', 'VENUE'],
      ['AGENT', 'VENUE'],
      ['AGENT', 'PROMOTER']
    ];
    
    return validPairs.some(([r1, r2]) => 
      (role1 === r1 && role2 === r2) || (role1 === r2 && role2 === r1)
    );
  };

  // Get filtered profiles based on account type and location
  const getLocationFilteredProfiles = (profiles, searchLocation = null) => {
    if (!user) return profiles;

    // Premium users can see all profiles globally
    const hasPremium = ['TRIAL', 'MONTHLY', 'YEARLY'].includes(accountSubscriptionTier);
    if (hasPremium) {
      return searchLocation 
        ? profiles.filter(p => p.city.toLowerCase().includes(searchLocation.toLowerCase()) || 
                              p.country.toLowerCase().includes(searchLocation.toLowerCase()))
        : profiles;
    }

    // Basic users only see local profiles (same city)
    return profiles.filter(p => p.city === user.city);
  };

  const searchUsers = (query, filters) => {
    let results = mockUsers;
    
    if (query) {
      results = results.filter(u => 
        u.name.toLowerCase().includes(query.toLowerCase()) ||
        u.role.toLowerCase().includes(query.toLowerCase())
      );
    }

    if (filters.role && filters.role !== 'all') {
      results = results.filter(u => u.role === filters.role);
    }

    if (filters.location) {
      results = results.filter(u => 
        u.location.toLowerCase().includes(filters.location.toLowerCase())
      );
    }

    if (filters.genres && filters.genres.length > 0) {
      results = results.filter(u => 
        filters.genres.some(genre => u.genres?.includes(genre))
      );
    }

    setSearchResults(results);
  };

  const getConversations = async () => {
    if (!user || !user.id) {
      console.error('No active user profile');
      return [];
    }

    // A failed load throws: returning [] here read as "no conversations".
    const data = await apiService.getConversations(user.id);
    return data.conversations || [];
  };

  const getMessageThread = async (otherProfileId) => {
    if (!user || !user.id) {
      console.error('No active user profile');
      return [];
    }

    try {
      const data = await apiService.getMessageThread(user.id, otherProfileId);
      return data.messages || [];
    } catch (error) {
      console.error('Error getting message thread:', error);
      return [];
    }
  };

  const sendMessage = async (otherProfileId, text, connectionRequestId = null) => {
    if (!user || !user.id) {
      console.error('No active user profile');
      return;
    }

    try {
      const data = await apiService.sendMessage(user.id, otherProfileId, text, connectionRequestId);
      return data.message;
    } catch (error) {
      console.error('Error sending message:', error);
      throw error;
    }
  };

  const addNotification = (notification) => {
    setNotifications(prev => [notification, ...prev]);
  };

  // Marks the given notifications read (all when no ids). Local first so the
  // bell dot clears at once; the server copy drives the app-icon badge.
  const markNotificationsRead = async (ids) => {
    if (!user || !user.id) return;
    const target = ids ? new Set(ids) : null;
    setNotifications(prev => prev.map(n => (!target || target.has(n.id) ? { ...n, isRead: true } : n)));
    try {
      await apiService.markNotificationsRead(user.id, ids);
    } catch (error) {
      console.error('Error marking notifications read:', error);
    }
  };

  const clearNotifications = async () => {
    if (!user || !user.id) return;

    try {
      await apiService.clearNotifications(user.id);
      setNotifications([]);
    } catch (error) {
      console.error('Error clearing notifications:', error);
    }
  };

  // Beta quasi-auto ticks: screens dispatch 'tora:beta-task' when a tester
  // performs an action only the client can see (viewed offer terms, hit a
  // tier limit, switched language twice). No-op outside the beta env.
  useEffect(() => {
    if (import.meta.env.VITE_TORA_ENV !== 'beta' || !user?.id) return undefined;
    const onBetaTask = (e) => {
      const code = e.detail?.code;
      if (code) apiService.betaUpdateTask(code, { profileId: user.id, status: 'done' }).catch(() => {});
    };
    window.addEventListener('tora:beta-task', onBetaTask);
    return () => window.removeEventListener('tora:beta-task', onBetaTask);
  }, [user?.id]);

  // A like from a venue/promoter on an artist silently arms a Yearly travel
  // alert on the backend — surface that at the moment it happens, or the
  // feature is invisible. `likedProfile` is optional context from call sites.
  const announceTravelAlert = (likedProfile, nowLiked) => {
    if (likedProfile?.role !== 'ARTIST') return;
    if (!['VENUE', 'PROMOTER'].includes(user?.role)) return;
    if (user?.subscriptionTier === 'YEARLY') {
      showToast(nowLiked ? 'travelAlerts.set' : 'travelAlerts.off', { name: likedProfile.name });
    } else if (nowLiked) {
      // Upgrade teaser: repeat weekly, per PROFILE (a device-wide key would
      // silently swallow it for every other account on the same phone).
      const teaserKey = `tora-travel-alert-teaser:${user.id}`;
      const lastShown = Number(localStorage.getItem(teaserKey) || 0);
      if (Date.now() - lastShown > 7 * 24 * 60 * 60 * 1000) {
        localStorage.setItem(teaserKey, String(Date.now()));
        showToast('travelAlerts.teaser');
      }
    }
  };

  // Profiles with a like/unlike on its way: a second tap before the first
  // answer would send another toggle and flip the heart back.
  const likeInFlightRef = useRef(new Set());
  const toggleLike = async (profileId, likedProfile) => {
    if (!user || !user.id) {
      console.error('No active user profile');
      return;
    }
    if (likeInFlightRef.current.has(profileId)) return;
    likeInFlightRef.current.add(profileId);

    // Optimistic UI update. Only this heart is touched, on the way in and on
    // the way back: restoring a whole earlier Set undid a like on someone
    // else that landed in between.
    const isCurrentlyLiked = likedProfiles.has(profileId);
    const setLiked = (on) => setLikedProfiles((prev) => {
      const next = new Set(prev);
      if (on) next.add(profileId); else next.delete(profileId);
      return next;
    });
    setLiked(!isCurrentlyLiked);

    try {
      // Call backend to toggle like
      await apiService.toggleLike(user.id, profileId);
      announceTravelAlert(likedProfile, !isCurrentlyLiked);

      await reloadProfileData();
    } catch (error) {
      console.error('Error toggling like:', error);
      // Revert optimistic update on error
      setLiked(isCurrentlyLiked);
      // Re-throw error so component handlers can show proper modal
      throw error;
    } finally {
      likeInFlightRef.current.delete(profileId);
    }
  };

  const sendConnectionRequest = async (profileId, message) => {
    if (!user || !user.id) {
      console.error('No active user profile');
      return;
    }

    try {
      // Send connection request to backend. The request also likes the
      // profile (server side); say so when that like arms a travel alert.
      const sent = await apiService.sendConnectionRequest(user.id, profileId, message);
      if (sent?.liked) announceTravelAlert(sent.liked, true);

      // Reload profile data to get updated sent requests
      await reloadProfileData();
    } catch (error) {
      console.error('Error sending connection request:', error);
      throw error;
    }
  };

  const acceptRequest = async (requestId) => {
    if (!user || !user.id) {
      console.error('No active user profile');
      return;
    }

    try {
      // Call backend to accept the request
      await apiService.acceptConnectionRequest(requestId);

      // Reload profile data to get updated connections and requests
      await reloadProfileData();
    } catch (error) {
      console.error('Error accepting connection request:', error);
      throw error;
    }
  };

  const declineRequest = async (requestId) => {
    if (!user || !user.id) {
      console.error('No active user profile');
      return;
    }

    try {
      // Call backend to decline the request
      await apiService.declineConnectionRequest(requestId);

      // Reload profile data to get updated requests
      await reloadProfileData();
    } catch (error) {
      console.error('Error declining connection request:', error);
      throw error;
    }
  };

  const removeConnection = async (profileId) => {
    if (!user || !user.id) {
      console.error('No active user profile');
      return;
    }

    try {
      // Call backend to remove the connection
      await apiService.removeConnection(user.id, profileId);

      // Reload profile data to get updated connections
      await reloadProfileData();
    } catch (error) {
      console.error('Error removing connection:', error);
      throw error;
    }
  };

  const value = {
    user,
    graphLoadedFor,
    updateUser,
    userProfiles,
    switchProfile,
    addProfile,
    deleteProfile,
    reloadProfileData,
    getCalendarMatches,
    getLocationFilteredProfiles,
    searchResults,
    searchUsers,
    conversations,
    exploreFeed,
    messages,
    getConversations,
    getMessageThread,
    sendMessage,
    notifications,
    addNotification,
    clearNotifications,
    markNotificationsRead,
    likedProfiles,
    likedProfilesData, // OPTIMIZED: Full profile objects
    toggleLike,
    sentRequests,
    receivedRequests,
    connectedUsers,
    connectedUsersData, // OPTIMIZED: Full profile objects
    likerProfilesData, // OPTIMIZED: Full profile objects for likers
    connectionRequests: sentRequests, // Backward compatibility
    sendConnectionRequest,
    acceptRequest,
    declineRequest,
    removeConnection,
    preferredCurrency,
    setPreferredCurrency,
    accountSubscriptionTier,
    profileOnly,
    setProfileOnly,
    setAccountSubscriptionTier,
    setRefreshAccountUserCallback,
    refreshAccountUser: refreshAccountUserCallback,
    billingCurrency,
    setBillingCurrency
  };

  return (
    <AppContext.Provider value={value}>
      {children}
    </AppContext.Provider>
  );
};