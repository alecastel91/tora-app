import React, { useState, useEffect, useRef, useLayoutEffect } from 'react';
import { BrowserRouter as Router } from 'react-router-dom';
import Header from './components/common/Header';
import TabBar from './components/common/TabBar';
import ProfileScreen from './components/screens/ProfileScreen';
import SearchScreen from './components/screens/SearchScreen';
import TourScreen from './components/screens/TourScreen';
import BookingsScreen from './components/screens/BookingsScreen';
import MessagesScreen from './components/screens/MessagesScreen';
import NewsScreen from './components/screens/NewsScreen';
import ChatScreen from './components/screens/ChatScreen';
import ViewProfileScreen from './components/screens/ViewProfileScreen';
import LoginScreen from './components/screens/LoginScreen';
import SignupScreen from './components/screens/SignupScreen';
import ForgotPasswordScreen from './components/screens/ForgotPasswordScreen';
import ResetPasswordScreen from './components/screens/ResetPasswordScreen';
import Modal from './components/common/Modal';
import AgentPlanCard from './components/common/AgentPlanCard';
import AgentTierCard from './components/common/AgentTierCard';
import ExtrasShop from './components/common/ExtrasShop';
import { accountPlan, likeAllowance, connectionAllowance, planLabel, runningPlanTier, giftToKeep, effectiveTier } from './utils/subscription';
import { extrasFor, extrasNote } from './utils/extras';
import { consumeStripeReturnOnce } from './utils/stripeReturn';
import { formatDay } from './utils/dates';
import useBillingStatus from './hooks/useBillingStatus';
import useBillingActions from './hooks/useBillingActions';
import AppStoreNote from './components/common/AppStoreNote';
import { billingErrorText } from './utils/errors';
import { BOOKING_ACTIONS } from './utils/actionItems';
import { premiumFeatureRows } from './utils/premiumFeatures';
import { formatMoney, MEMBER_PRICES, AGENT_PRICES, normalizeCurrency, yearlyPerMonth, yearlySaving } from './utils/money';
import { useLanguage } from './contexts/LanguageContext';
import { useAppContext } from './contexts/AppContext';
import { profilesToZone } from './utils/profileZones';
import apiService, { invalidateSharedGets } from './services/api';
import { StarIcon } from './utils/icons';
import { CURRENCIES } from './utils/currencies';
import './styles/App.css';
import './styles/responsive.css';
// Last stylesheet in the graph, deliberately: desktop v2 shadows responsive.css's
// desktop rules. Inert without the desktop-v2 class on <html> (see utils/desktopV2).
import './styles/desktop-v2.css';
import './styles/desktop-v3.css';
import LoadError from './components/common/LoadError';
import LoadingGlobe from './components/common/LoadingGlobe';
import AchievementsScreen from './components/screens/AchievementsScreen';
import InviteFriendsSection from './components/common/InviteFriendsSection';
import { isDesktopV2, useNativeDesktop, useMediaQuery, isDesktopV3 } from './utils/desktopV2';
import DashboardScreen from './components/desktop/DashboardScreen';
import BookingsBoard from './components/desktop/BookingsBoard';
import SearchWorkspace from './components/desktop/SearchWorkspace';
import CommandPalette from './components/desktop/CommandPalette';
import SettingsNav from './components/desktop/SettingsNav';
import PremiumPlans from './components/desktop/PremiumPlans';
import VerificationModal from './components/common/VerificationModal';
import AppDialogHost from './components/common/AppDialogHost';
import CelebrationHost from './components/common/CelebrationHost';
import BlockedMembers from './components/common/BlockedMembers';
import StripeCheckout from './components/common/StripeCheckout';
import CheckoutTerms, { firstChargeText, preQuote } from './components/common/CheckoutTerms';
import PlanCta from './components/common/PlanCta';
import LimitReachedModal from './components/common/LimitReachedModal';
import BetaTools from './components/common/BetaTools';
import AssistantChat from './components/common/AssistantChat';
import GuideScreen from './components/common/GuideScreen';
import GettingStartedSheet from './components/common/GettingStartedSheet';
import ProfileOnlyHome from './components/screens/ProfileOnlyHome';
import PushSettingsToggle from './components/common/PushSettingsToggle';
import AiTranslateToggle from './components/common/AiTranslateToggle';
import PushNudge from './components/common/PushNudge';
import { InstallSettingsSection } from './components/common/InstallSheet';
import ToastHost from './components/common/ToastHost';
import { isStandalone } from './services/install';
import { releasePush, rebindPush, resumePush } from './services/push';
import { authErrorText } from './utils/authErrors';
import { appAlert } from './utils/dialogs';
import { goManageTab, goTourSubTab } from './utils/navigation';

// What a finished checkout says, by the server's outcome kind (/billing/refresh
// kind). Each call site keeps its own default for a new subscription.
const CHECKOUT_OUTCOME_COPY = {
  setup: { title: 'premium.cardSavedTitle', desc: 'premium.cardSaved' },
  planChange: { title: 'premium.planChangedTitle', desc: 'premium.planChangedDesc' },
  extra: { desc: 'premium.extrasSuccess' },
};

// A new profile starts on UTC: it takes the browser's zone, however the member
// got in (login, signup, a kept session), or its month and its imported events
// would run on UTC days.
async function adoptBrowserZone(profiles) {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (const profile of profilesToZone(profiles, timezone)) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await apiService.updateProfile(profile.id, { timezone });
    } catch (error) {
      console.error('[App] Failed to update timezone:', error);
    }
  }
}

function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  // Signed in from the stored token, but the boot /auth/me failed on a
  // transient error (offline, 429, 5xx): no account or profile loaded yet.
  const [sessionPending, setSessionPending] = useState(false);
  const retrySession = useRef(null);
  // /reset-password?token=... on boot enters the reset flow. URL is stable
  // after mount, so the token is a one-shot const rather than state.
  const resetToken = typeof window !== 'undefined' && window.location.pathname === '/reset-password'
    ? new URLSearchParams(window.location.search).get('token')
    : null;
  // 'login' | 'signup' | 'forgot' | 'reset'
  // ?code=TORA-... in the URL (invitation emails link here) boots straight
  // into Activate Your Account with the code prefilled — no hunting for the
  // signup link on the login screen.
  const inviteCodeFromUrl = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('code') || ''
    : '';
  const [authMode, setAuthMode] = useState(resetToken ? 'reset' : (inviteCodeFromUrl ? 'signup' : 'login'));
  const [loading, setLoading] = useState(true);
  // News is home: first tab in the bar, and where every session starts.
  // Desktop v3 (flag + >= 1024px) lands on the dashboard instead and swaps
  // three tabs for desktop-native screens; the phone never takes this branch.
  const nativeDesktop = useNativeDesktop();
  const HOME_TAB = nativeDesktop ? 'home' : 'news';
  // A reload (app update, iOS reclaiming a backgrounded tab) reopens the tab
  // the member was on; a fresh launch still starts at home.
  const [activeTab, setActiveTab] = useState(() => {
    try { return sessionStorage.getItem('tora:tab') || HOME_TAB; } catch { return HOME_TAB; }
  });
  useEffect(() => {
    try { sessionStorage.setItem('tora:tab', activeTab); } catch { /* private mode */ }
  }, [activeTab]);

  // Narrowing the window (or turning v3 off) unmounts the Dashboard and drops
  // Home from the tab bar; without this the main area is left blank with no
  // way back to it.
  useEffect(() => {
    if (!nativeDesktop && activeTab === 'home') switchTab('news');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nativeDesktop, activeTab]);

  // Cross-screen tab navigation (e.g. ViewProfile -> Tour Kickstart).
  // Goes through switchTab so the target joins mountedTabs (keep-mounted
  // invariant) and scroll bookkeeping runs.
  useEffect(() => {
    const onNav = (e) => e.detail?.tab && switchTab(e.detail.tab);
    window.addEventListener('tora:navigate-tab', onNav);
    return () => window.removeEventListener('tora:navigate-tab', onNav);
  });

  // A push-notification tap while the app is open: the service worker posts
  // the target URL (/?tab=...) instead of re-navigating the window. A tap
  // that LAUNCHES the app arrives as a real URL — handled by the same param.
  // A chat push also names the conversation and the profile it was sent to
  // (/?tab=messages&chat=<from>&as=<to>); opened once the profiles are known.
  const [pushChat, setPushChat] = useState(null);
  useEffect(() => {
    const toTab = (url) => {
      const q = new URL(url, window.location.origin).searchParams;
      const tab = q.get('tab');
      if (tab === 'messages' && q.get('chat')) setPushChat({ chat: q.get('chat'), as: q.get('as') });
      // /?tab=tour&tour=kickstart: a tour push opens that sub-tab, even before Tour first mounts.
      if (tab === 'tour' && ['kickstart', 'calendar'].includes(q.get('tour'))) { goTourSubTab(q.get('tour')); return; }
      if (tab) switchTab(tab);
    };
    const onSwMessage = (e) => {
      if (e.data?.type === 'tora:push-navigate' && e.data.url) { invalidateSharedGets(); toTab(e.data.url); }
    };
    navigator.serviceWorker?.addEventListener?.('message', onSwMessage);
    // Cold start from a notification tap. The chat params are dropped from the
    // address so a later reload does not reopen that conversation.
    toTab(window.location.href);
    if (new URLSearchParams(window.location.search).has('chat')) window.history.replaceState(null, '', '/?tab=messages');
    // Opening (or returning to) the app clears the icon badge the push set.
    const clearBadge = () => {
      if (document.visibilityState === 'visible') navigator.clearAppBadge?.().catch(() => {});
    };
    clearBadge();
    document.addEventListener('visibilitychange', clearBadge);
    return () => {
      navigator.serviceWorker?.removeEventListener?.('message', onSwMessage);
      document.removeEventListener('visibilitychange', clearBadge);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep-mounted tabs: once visited, a tab's screen stays mounted and is
  // hidden with display:none, so switching back is instant — no refetch,
  // no rebuild. Realtime subscriptions (deals, inbox) and the context poll
  // keep hidden tabs fresh. Scroll position is saved per tab.
  const [mountedTabs, setMountedTabs] = useState(() => [...new Set([HOME_TAB, activeTab])]);
  const appContentRef = useRef(null);
  const tabScrollPositions = useRef({});
  const switchTab = (tab) => {
    if (activeTab !== tab && appContentRef.current) {
      tabScrollPositions.current[activeTab] = appContentRef.current.scrollTop;
    }
    setActiveTab(tab);
    setMountedTabs((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
    // Activation checklist: "explore Tour Kickstart" completes on first visit.
    // Recorded on the server per profile (so it holds on every device) and in
    // localStorage keyed by the ACTIVE PROFILE id as the instant signal — the
    // same key the checklist reads — until the next /auth/me refresh.
    if (tab === 'tour' && user?.id) {
      if (!user.tourVisitedAt) apiService.markTourVisited(user.id).catch(() => {});
      localStorage.setItem(`tora:visited-tour:${user.id}`, '1');
      // The Profile tab stays mounted while the member is on Tour, so the
      // checklist would not re-read storage — tell it.
      window.dispatchEvent(new CustomEvent('tora:visited-tour'));
    }
    closeAllOverlays();
  };

  // Open a conversation AND land on the Messages tab.
  //
  // Callers used to do this as two calls — onOpenChat(profile) then
  // onNavigateToMessages() — which quietly cancelled itself: switchTab runs
  // closeAllOverlays, so the second call wiped the chat the first had just
  // opened and the user arrived at the conversation list instead. Doing both
  // here makes the order explicit (clear, then set) and gives the three
  // screens one thing to call.
  const openChatInMessages = (profile, deal = null, draft = null) => {
    if (!profile) return;
    closeAllOverlays();
    setActiveTab('messages');
    setMountedTabs((prev) => (prev.includes('messages') ? prev : [...prev, 'messages']));
    setActiveChatUser(profile);
    setChatOpenDeal(deal);
    setChatDraft(draft);
  };

  // Overlays belong to the context they were opened in — closed on tab
  // navigation and on logout (a stale overlay otherwise survives re-login).
  const closeAllOverlays = () => {
    setActiveChatUser(null);
    setChatOpenDeal(null);
    setShowGuide(false);
    setViewingProfile(null);
    setShowSettings(false);
    setShowPremium(false);
    setShowAchievements(false);
  };

  /* One sub-page at a time. The guide, a profile, Settings, Premium and
     Achievements all occupy the same layer inside the frame, and they are
     rendered as siblings in a fixed order — so stacking them means the one
     you open last is not necessarily the one on top. Opening any of them
     closes the rest, which is also what the header chrome expects: it sits
     above this layer so the bell stays reachable whatever is open. */
  const closeSubPages = (keep) => {
    // Desktop only. The phone stacks these as full-screen pages and relies on
    // it: opening Premium from a locked feature on someone's profile and then
    // dismissing it should return you to that profile, not to the tab.
    if (!nativeDesktop) return;
    if (keep !== 'guide') setShowGuide(false);
    if (keep !== 'profile') setViewingProfile(null);
    if (keep !== 'settings') setShowSettings(false);
    if (keep !== 'premium') setShowPremium(false);
    if (keep !== 'achievements') setShowAchievements(false);
  };
  const goGuide = () => { closeSubPages('guide'); setShowGuide(true); };
  // `from`: where it was opened, for the viewed member's Insights.
  const goProfile = (profile, from = null) => { closeSubPages('profile'); setViewingFrom(from); setViewingProfile(profile); };
  const goSettings = () => { closeSubPages('settings'); setShowSettings(true); };
  const goPremium = () => { closeSubPages('premium'); setShowPremium(true); };
  const goAchievements = () => { closeSubPages('achievements'); setShowAchievements(true); };
  useLayoutEffect(() => {
    if (appContentRef.current) {
      appContentRef.current.scrollTop = tabScrollPositions.current[activeTab] || 0;
    }
  }, [activeTab]);
  // Warm the remaining tabs shortly after login: they mount hidden and
  // fetch their data in the background, so even the FIRST visit to a tab
  // shows content immediately. Delayed so the landing tab paints first.
  useEffect(() => {
    if (!isAuthenticated) {
      setMountedTabs([HOME_TAB]);
      return;
    }
    const warmup = setTimeout(
      () => setMountedTabs([HOME_TAB, 'search', 'profile', 'tour', 'bookings', 'messages']),
      1000
    );
    return () => clearTimeout(warmup);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);
  // Identity gate UX: any API call rejected with VERIFICATION_REQUIRED
  // raises this event (api.js interceptor) and we open the verify prompt.
  const [verifyPrompt, setVerifyPrompt] = useState(null);
  useEffect(() => {
    const onRequired = () => setVerifyPrompt({
      contextMessage: t('verify.blockedContext'),
    });
    window.addEventListener('tora:verification-required', onRequired);
    return () => window.removeEventListener('tora:verification-required', onRequired);
  }, []);
  // The written guide is what the help icon opens; the Assistant is offered
  // from inside it rather than being the only way in.
  const [showGuide, setShowGuide] = useState(false);
  useEffect(() => {
    const open = () => goGuide();
    window.addEventListener('tora:open-guide', open);
    return () => window.removeEventListener('tora:open-guide', open);
  }, []);
  const [activeChatUser, setActiveChatUser] = useState(null);
  // Deal the chat should open on arrival (Bookings "Review" CTA) — consumed once.
  const [chatOpenDeal, setChatOpenDeal] = useState(null);
  const [chatDraft, setChatDraft] = useState(null); // prefilled composer text (tour match / tour card)
  const [viewingProfile, setViewingProfile] = useState(null);
  const [viewingFrom, setViewingFrom] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showPremium, setShowPremium] = useState(false);
  const [showAchievements, setShowAchievements] = useState(false);
  const [showSubscription, setShowSubscription] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState(null);
  // Real charge quoted by the backend once checkout mounts — on plan changes
  // this is the prorated difference, not the headline plan price.
  const [checkoutQuote, setCheckoutQuote] = useState(null);
  // What the checkout ended in, for the success step: the refresh answer's
  // kind ('subscription' | 'planChange' | 'setup').
  const [checkoutResult, setCheckoutResult] = useState(null);
  const [subscriptionStep, setSubscriptionStep] = useState('payment'); // payment, processing, success
  const [infoFeature, setInfoFeature] = useState(null); // premium feature whose explainer is open
  const [offerLimit, setOfferLimit] = useState(null); // free booker out of monthly offers: { limit, tier, resetDate }
  const [showPasswordChange, setShowPasswordChange] = useState(false);
  const [passwordChangeData, setPasswordChangeData] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: ''
  });
  const [passwordChangeError, setPasswordChangeError] = useState('');
  const [passwordChangeSuccess, setPasswordChangeSuccess] = useState(false);
  const [passwordChangeLoading, setPasswordChangeLoading] = useState(false);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [unreadProposalsCount, setUnreadProposalsCount] = useState(0);
  // Bookings tab notification dot: shows whenever there are pending booking
  // actions (offers, counters, contracts to sign/send, payments to mark/confirm)
  // and the user isn't currently on the Bookings tab. It persists until those
  // actions are actually handled (the count drops to 0), so a still-unhandled
  // item keeps signalling instead of vanishing after one glance.
  const [bookingsActionCount, setBookingsActionCount] = useState(0);

  // Desktop v2 feed rail: gated on the SAME 1280px breakpoint as its CSS, so on
  // a phone the subtree never mounts at all (.desktop-only would only hide it —
  // InviteFriendsSection would still mount and fetch).
  const showD2Rail = useMediaQuery('(min-width: 1280px)', isDesktopV2() && !isDesktopV3()); // v3 keeps News for news; the rail's pieces live on the Dashboard
  // First-login "Getting started" carousel (reopenable from Settings).
  const [showGettingStarted, setShowGettingStarted] = useState(false);
  const [preferredCurrency, setPreferredCurrency] = useState('USD');
  const [accountUser, setAccountUser] = useState(null); // Account-level user data (email, currency, etc)

  // Show Getting Started once per ACCOUNT (server-side onboardedAt — any
  // device). Skip counts as seen; reopenable from Settings. The localStorage
  // flag is only a fast-path guard for accounts that closed it before the
  // next /auth/me refresh.
  useEffect(() => {
    if (
      isAuthenticated && accountUser?.id && !accountUser.onboardedAt
      && !localStorage.getItem(`tora:onboarded:${accountUser.id}`)
    ) {
      setShowGettingStarted(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, accountUser?.id, accountUser?.onboardedAt]);
  // Signed in again: notifications come back if signing out is what stopped them.
  useEffect(() => { if (isAuthenticated && accountUser?.id) resumePush(accountUser.id); }, [isAuthenticated, accountUser?.id]);
  // Install tracking: running standalone means the PWA is installed — record
  // it once per device (server keeps only the first timestamp per user).
  useEffect(() => {
    if (isAuthenticated && isStandalone() && !localStorage.getItem('tora:pwa-tracked')) {
      apiService.markPwaInstalled()
        .then(() => localStorage.setItem('tora:pwa-tracked', '1'))
        .catch(() => {}); // retried on a later launch
    }
  }, [isAuthenticated]);

  const closeGettingStarted = () => {
    if (accountUser?.id) {
      localStorage.setItem(`tora:onboarded:${accountUser.id}`, '1');
      if (!accountUser.onboardedAt) {
        setAccountUser((u) => (u ? { ...u, onboardedAt: new Date().toISOString() } : u));
        apiService.updateUserPreferences({ onboarded: true }).catch(() => {});
      }
    }
    setShowGettingStarted(false);
  };
  const { t, language, changeLanguage, availableLanguages, syncAccountLanguage } = useLanguage();
  // Once per signed-in account: open in the account's language, or teach the
  // account this device's (its emails follow it).
  const accountId = accountUser?.id;
  const accountLanguage = accountUser?.language;
  useEffect(() => {
    if (accountId) syncAccountLanguage(accountLanguage);
  }, [accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  const { updateUser, user, setPreferredCurrency: setContextCurrency, setAccountSubscriptionTier, setRefreshAccountUserCallback, setBillingCurrency, replaceProfiles, userProfiles, setProfileOnly, switchProfile } = useAppContext();

  // Open the pushed conversation: switch to the profile it was sent to when
  // that is one of ours, then load the sender and open the chat. Signing out
  // drops a chat still waiting, so the next account never opens it. A sender
  // who cannot be loaded (blocked, deleted) leaves the member on Messages.
  const pushChatBusy = useRef(false);
  useEffect(() => {
    if (!pushChat || !user?.id || !userProfiles.length || pushChatBusy.current) return;
    if (pushChat.as && pushChat.as !== user.id) {
      // Sent to a profile this account no longer has: stay on Messages.
      if (userProfiles.some((p) => p.id === pushChat.as)) switchProfile(pushChat.as);
      else setPushChat(null);
      return;
    }
    pushChatBusy.current = true;
    apiService.getProfile(pushChat.chat)
      .then((data) => { const p = data?.profile || data; if (p?.id) openChatInMessages(p); })
      .catch(() => {})
      .finally(() => { pushChatBusy.current = false; setPushChat(null); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pushChat, user?.id, userProfiles]);

  // Free-tier offer limit tripped anywhere: the shared limit dialog, with the
  // +1/+3 offer extras next to Upgrade. Declared after t/setShowPremium so the
  // [t] dependency isn't read before init.
  useEffect(() => {
    const onLimit = (e) => {
      const limit = e.detail?.limit ?? 3;
      const nextMonth = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1);
      const when = nextMonth.toLocaleDateString(t('dateFormat.locale'), { month: 'long', day: 'numeric' });
      // Only FREE venues/promoters have an offer cap (backend utils/offerLimit.js).
      setOfferLimit({ limit, tier: 'FREE', resetDate: when });
    };
    window.addEventListener('tora:offer-limit', onLimit);
    return () => window.removeEventListener('tora:offer-limit', onLimit);
  }, [t]);

  // Open the Premium screen from anywhere (e.g. the agent at-cap modal); with
  // a plan in the detail, straight into that plan's checkout.
  useEffect(() => {
    const openPremium = (e) => {
      goPremium();
      if (['monthly', 'yearly'].includes(e.detail?.plan)) handleSelectPlan(e.detail.plan);
    };
    window.addEventListener('tora:open-premium', openPremium);
    return () => window.removeEventListener('tora:open-premium', openPremium);
  }, []);

  // Token expired/invalid mid-session (F6-01). api.js raises this on a
  // token-rejection 401; without it the app looked logged in while every call
  // failed, recovering only on a manual reload. Clear the dead token locally
  // (no backend /logout — the token is already rejected) and drop to login.
  useEffect(() => {
    const onExpired = () => {
      apiService.removeToken();
      // The token is already refused, so the server binding cannot be
      // removed; dropping the browser subscription kills the endpoint (the
      // server prunes it on the next send) so this browser stops getting
      // the old account's pushes.
      releasePush({ server: false });
      setAccountUser(null);
      updateUser(null);
      closeAllOverlays();
      setPushChat(null);
      setActiveTab(HOME_TAB);
      setSessionPending(false);
      setIsAuthenticated(false);
    };
    window.addEventListener('tora:session-expired', onExpired);
    return () => window.removeEventListener('tora:session-expired', onExpired);
  }, [updateUser]);


  // Check if user is already logged in
  useEffect(() => {
    const checkAuth = async () => {
      const token = localStorage.getItem('token');
      if (token) {
        try {
          const data = await apiService.getCurrentUser();
          if (data.user) {
            setAccountUser(data.user);
            const currency = data.user.preferredCurrency || 'USD';
            setPreferredCurrency(currency);
            setContextCurrency(currency);
          }
          updateUser(data.profiles || data.profile);
          setIsAuthenticated(true);
          adoptBrowserZone(data.profiles || data.profile);
        } catch (error) {
          // Only clear the token on a genuine auth failure. 429 (rate limit),
          // 5xx, or network errors are transient — keep the user signed in
          // and let them retry instead of bouncing them to the login screen.
          const status = error?.response?.status;
          if (status === 401 || status === 403) {
            console.error('Auth check failed — token rejected:', error);
            // Unless another tab signed in again meanwhile: that one stays.
            if (localStorage.getItem('token') === token) localStorage.removeItem('token');
          } else {
            console.warn(`Auth check transient error (status ${status ?? 'network'}); keeping session`, error);
            // Optimistically authenticate based on token presence; the
            // account load is retried below (backoff + online/focus).
            setSessionPending(true);
            setIsAuthenticated(true);
          }
        }
      }
      setLoading(false);
    };
    checkAuth();
  }, []);

  // A boot that kept the session on a transient error has nothing loaded
  // (AppContext's poll needs a profile to run), so retry here: a bounded
  // backoff, and at once whenever the browser comes back online or the
  // window regains focus. A refused token ends it via the session-expired
  // sign-out like any other call.
  useEffect(() => {
    if (!isAuthenticated || !sessionPending) return undefined;
    const BACKOFF_MS = [2000, 5000, 15000, 30000, 60000];
    let alive = true;
    let timer = null;
    let step = 0;
    let inFlight = false;
    const attempt = async () => {
      if (!alive || inFlight || !apiService.token) return;
      inFlight = true;
      try {
        const data = await apiService.getCurrentUser();
        if (!alive) return;
        if (data.user) {
          setAccountUser(data.user);
          const currency = data.user.preferredCurrency || 'USD';
          setPreferredCurrency(currency);
          setContextCurrency(currency);
        }
        updateUser(data.profiles || data.profile);
        setSessionPending(false);
        adoptBrowserZone(data.profiles || data.profile);
      } catch (error) {
        const status = error?.response?.status;
        if (status === 401 || status === 403) {
          // Signed out already by api.js, unless a newer session took over.
          if (localStorage.getItem('token') === apiService.token) window.dispatchEvent(new CustomEvent('tora:session-expired', { detail: error?.response?.data }));
        } else {
          console.warn(`[auth] account retry failed (status ${status ?? 'network'})`);
        }
      } finally {
        inFlight = false;
      }
    };
    const schedule = () => {
      const ms = BACKOFF_MS[Math.min(step, BACKOFF_MS.length - 1)];
      step += 1;
      timer = setTimeout(async () => { await attempt(); if (alive) schedule(); }, ms);
    };
    const onVisible = () => { if (document.visibilityState === 'visible') attempt(); };
    schedule();
    retrySession.current = attempt;
    window.addEventListener('online', attempt);
    window.addEventListener('focus', attempt);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener('online', attempt);
      window.removeEventListener('focus', attempt);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, sessionPending]);

  // Refresh accountUser from backend (called after likes, connections, etc.)
  // AppContext passes the /auth/me it just fetched; otherwise fetch it here.
  const refreshAccountUser = async (fetched) => {
    try {
      const data = fetched || await apiService.getCurrentUser();
      if (data.user) {
        setAccountUser(data.user);
      }
    } catch (error) {
      console.error('Error refreshing account user:', error);
    }
  };

  // Register the refresh callback with AppContext so it can trigger accountUser updates
  useEffect(() => {
    if (setRefreshAccountUserCallback) {
      setRefreshAccountUserCallback(() => refreshAccountUser);
    }
  }, [isAuthenticated]);

  // Sync account-level data to AppContext when accountUser loads
  useEffect(() => {
    if (accountUser) {
      if (accountUser.preferredCurrency) {
        setPreferredCurrency(accountUser.preferredCurrency);
        setContextCurrency(accountUser.preferredCurrency);
      }
      // Subscription tier is now per-profile, synced from active profile
      if (user?.subscriptionTier) {
        setAccountSubscriptionTier(user.subscriptionTier);
      }
    }
  }, [accountUser]);

  // Pre-launch profile-only account (tora-backend utils/access.js): the app is
  // ProfileOnlyHome until access opens, and nothing polls the member graph.
  const profileOnly = accountUser?.accessLevel === 'PROFILE_ONLY';
  useEffect(() => { setProfileOnly(accountUser ? profileOnly : null); }, [accountUser, profileOnly, setProfileOnly]);

  // Fetch unread messages count (includes both unread messages and connection requests)
  useEffect(() => {
    // Clear the previous profile's badges immediately on switch (F6-02): these
    // counts are App-level state, so without this reset the new profile's tab
    // bar briefly shows the old profile's unread count / bookings dot until the
    // async refetch below lands. Zero-then-fill avoids the cross-profile flash.
    setUnreadMessagesCount(0);
    setBookingsActionCount(0);

    const fetchUnreadCount = async () => {
      if (!isAuthenticated || !user || !user.id || profileOnly) return;

      try {
        // Badge = unread messages + pending connection requests. Uses the
        // lightweight count endpoint instead of downloading every
        // conversation just to sum unreadCount fields.
        const [countData, requestsData, actionData] = await Promise.all([
          apiService.getUnreadCount(user.id),
          apiService.getReceivedRequests(user.id),
          apiService.getActionSummary(user.id).catch(() => null)
        ]);

        // `requests` leaves out filtered ones (they wait in their folder, never badged).
        const requestsCount = (requestsData.requests || []).length;
        setUnreadMessagesCount((countData.unreadCount || 0) + requestsCount);

        // Bookings dot: count booking-workflow actions only (representation
        // requests route to Messages, not Bookings).
        if (actionData?.counts?.byType) {
          const bt = actionData.counts.byType;
          setBookingsActionCount([...BOOKING_ACTIONS].reduce((sum, type) => sum + (bt[type] || 0), 0));
        }
      } catch (error) {
        console.error('Error fetching unread count:', error);
      }
    };

    fetchUnreadCount();

    // Refresh every 30 seconds when authenticated — but only while the tab is
    // actually being looked at. A background tab polling around the clock is
    // work nobody sees: it was the bulk of the traffic on prod, and there is
    // nothing to update in a view that isn't on screen.
    const interval = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (isAuthenticated && user && user.id) {
        fetchUnreadCount();
      }
    }, 30000);

    // Coming back to the tab refreshes immediately, so pausing never shows a
    // stale badge.
    const onVisible = () => {
      if (document.visibilityState === 'visible' && isAuthenticated && user?.id) {
        fetchUnreadCount();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // Depend on ids, not object identities — the AppContext poll republishes
    // `user` and would otherwise restart this effect every cycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, user?.id, activeChatUser?.id, profileOnly]);

  const handleLoginSuccess = async (data) => {
    console.log('[App] Login success, received data:', data);
    console.log('[App] Profiles:', data.profiles);
    console.log('[App] Profile:', data.profile);

    // A login inside the 30-day window cancels a pending account deletion.
    if (data.restored) appAlert(t('auth.accountRestored'));

    // Store account-level user data
    if (data.user) {
      setAccountUser(data.user);
      const currency = data.user.preferredCurrency || 'USD';
      setPreferredCurrency(currency);
      setContextCurrency(currency); // Also update AppContext
    }
    // Use profiles array if available, otherwise fallback to single profile
    const profileData = data.profiles || data.profile;
    console.log('[App] Updating user with profile data:', profileData);
    updateUser(profileData);
    setSessionPending(false);
    setIsAuthenticated(true);
    // The login response carries no marketingConsent (and other account-only
    // fields); /auth/me does, so Settings is right straight after a login.
    refreshAccountUser();

    adoptBrowserZone(profileData);
  };

  const handleSignupSuccess = (data) => {
    // Same account-level state as login: accessLevel decides the profile-only home.
    if (data.user) {
      setAccountUser(data.user);
      const currency = data.user.preferredCurrency || 'USD';
      setPreferredCurrency(currency);
      setContextCurrency(currency);
    }
    updateUser(data.profiles || data.profile);
    setSessionPending(false);
    setIsAuthenticated(true);
    adoptBrowserZone(data.profiles || data.profile);
  };

  // Delete account (Settings): password re-check, then the GDPR cascade.
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [deleteAccountPassword, setDeleteAccountPassword] = useState('');
  const [deleteAccountError, setDeleteAccountError] = useState('');
  const [deleteAccountBusy, setDeleteAccountBusy] = useState(false);
  const closeDeleteAccount = () => {
    setShowDeleteAccount(false);
    setDeleteAccountPassword('');
    setDeleteAccountError('');
  };
  const handleDeleteAccount = async () => {
    if (!deleteAccountPassword || deleteAccountBusy) return;
    setDeleteAccountBusy(true);
    setDeleteAccountError('');
    // Unbind this browser's push while the token still works (a deactivated
    // account's token is refused); the browser subscription is kept until
    // the deletion lands, so a failure can re-attach it.
    await releasePush({ keepBrowser: true });
    try {
      await apiService.deleteAccount(deleteAccountPassword);
      closeDeleteAccount();
      // The dialog host lives in the signed-in tree: confirm first, then leave.
      await appAlert(t('settings.accountDeleted'));
      handleLogout({ pushReleased: true });
    } catch (err) {
      rebindPush();
      setDeleteAccountError(err.code === 'LIVE_BOOKINGS'
        ? t('settings.deleteAccountLiveBookings')
        : authErrorText(err, t, { fallbackKey: 'settings.deleteAccountFailed', wrongPasswordKey: 'auth.currentPasswordIncorrect' }));
    } finally {
      setDeleteAccountBusy(false);
    }
  };

  const handleLogout = ({ pushReleased = false } = {}) => {
    // Release this browser's push binding with the session's own token, then
    // sign out on the server. The UI leaves at once; the token is dropped
    // after the release unless a new login replaced it meanwhile. A server
    // that never answers does not keep it: a reload would sign back in.
    const token = apiService.token;
    Promise.race([releasePush({ server: !pushReleased }), new Promise((done) => { setTimeout(done, 5000); })]).finally(() => {
      if (apiService.token === token) apiService.logout();
    });
    setSessionPending(false);
    setIsAuthenticated(false);
    setAccountUser(null);
    updateUser(null);
    // Deep links parked for a screen not yet mounted belong to this session only.
    // (and the tour a Kickstart link named).
    try { Object.keys(sessionStorage).filter((k) => /^tora:(.*-intent|tour-kickstart-tour)$/.test(k)).forEach((k) => sessionStorage.removeItem(k)); } catch { /* storage blocked */ }
    // next login starts fresh on the home tab
    closeAllOverlays();
    setPushChat(null);
    setActiveTab(HOME_TAB);
  };

  const handlePasswordChange = async () => {
    setPasswordChangeError('');

    // Validate passwords
    if (passwordChangeData.newPassword !== passwordChangeData.confirmPassword) {
      setPasswordChangeError(t('auth.passwordsDontMatch'));
      return;
    }

    if (passwordChangeData.newPassword.length < 6) {
      setPasswordChangeError(t('auth.passwordMinLength'));
      return;
    }

    setPasswordChangeLoading(true);

    try {
      await apiService.changePassword(
        passwordChangeData.currentPassword,
        passwordChangeData.newPassword
      );
      // The server dropped every push target of the account (a lost phone
      // must go quiet); this browser carries on, so re-attach it.
      rebindPush();

      setPasswordChangeSuccess(true);
      setTimeout(() => {
        setShowPasswordChange(false);
        setPasswordChangeData({ currentPassword: '', newPassword: '', confirmPassword: '' });
        setPasswordChangeSuccess(false);
      }, 2000);
    } catch (error) {
      setPasswordChangeError(authErrorText(error, t, { fallbackKey: 'settingsExtra.changePasswordFailed', wrongPasswordKey: 'auth.currentPasswordIncorrect' }));
    } finally {
      setPasswordChangeLoading(false);
    }
  };

  // A preferences answer carries a subset of the account row: merge it
  // (dropping onboardedAt would re-open Getting Started), and only into the
  // account that asked — never one signed in while the request was away.
  const mergeAccountUser = (saved) => {
    if (saved) setAccountUser((u) => (u && u.id === saved.id ? { ...u, ...saved } : u));
  };

  const handleCurrencyChange = async (currencyCode) => {
    if (!accountUser) return;

    try {
      // Update local state immediately for better UX
      setPreferredCurrency(currencyCode);
      setContextCurrency(currencyCode); // Also update AppContext

      // Update on backend (account-level, not profile-level)
      const response = await apiService.updateUserPreferences({
        preferredCurrency: currencyCode
      });

      // Update account user state
      mergeAccountUser(response.user);
    } catch (error) {
      console.error('Failed to update currency preference:', error);
      // Revert on error
      const originalCurrency = accountUser.preferredCurrency || 'USD';
      setPreferredCurrency(originalCurrency);
      setContextCurrency(originalCurrency);
    }
  };

  const handleMarketingConsentChange = async (nextValue) => {
    if (!accountUser) return;
    const previousValue = accountUser.marketingConsent === true;
    // Functional updates: a copy of accountUser taken here would undo any
    // other preference saved while this one is in flight.
    setAccountUser((u) => (u ? { ...u, marketingConsent: nextValue } : u));
    try {
      const response = await apiService.updateUserPreferences({
        marketingConsent: nextValue
      });
      mergeAccountUser(response.user);
    } catch (error) {
      console.error('Failed to update marketing consent:', error);
      setAccountUser((u) => (u ? { ...u, marketingConsent: previousValue } : u));
    }
  };

  const tabScreens = {
    ...(nativeDesktop && {
      home: <DashboardScreen onOpenChat={openChatInMessages} onSwitchTab={switchTab} isActive={activeTab === 'home'} />,
      search: <SearchWorkspace onOpenChat={openChatInMessages} onOpenProfile={(p) => goProfile(p, 'search')} onOpenPremium={goPremium} />,
      bookings: <BookingsBoard onOpenChat={openChatInMessages} onNavigateToMessages={() => switchTab('messages')} isActive={activeTab === 'bookings'} onActionCountChange={setBookingsActionCount} />,
    }),
    profile: <ProfileScreen onOpenPremium={goPremium} onOpenAchievements={goAchievements} accountUser={accountUser} onSwitchTab={switchTab} />,
    ...(!nativeDesktop && { search: <SearchScreen onOpenChat={openChatInMessages} onNavigateToMessages={() => switchTab('messages')} onOpenPremium={goPremium} accountUser={accountUser} /> }),
    news: <NewsScreen onOpenProfile={(p) => goProfile(p, 'feed')} onOpenPremium={goPremium} />,
    tour: <TourScreen onOpenChat={openChatInMessages} onNavigateToMessages={() => switchTab('messages')} onUnreadProposalsChange={setUnreadProposalsCount} onOpenPremium={goPremium} accountUser={accountUser} isActive={activeTab === 'tour'} />,
    ...(!nativeDesktop && { bookings: <BookingsScreen onOpenChat={openChatInMessages} onNavigateToMessages={() => switchTab('messages')} isActive={activeTab === 'bookings'} onActionCountChange={setBookingsActionCount} /> }),
    // chatOpen (not a key remount): MessagesScreen refetches once when a
    // chat closes, to pick up read-state changes. A key here remounted the
    // permanently-mounted screen twice per chat session.
    messages: <MessagesScreen onOpenChat={openChatInMessages} onCloseChat={() => setActiveChatUser(null)} chatOpen={!!activeChatUser} isActive={activeTab === 'messages'} />,
  };

  // /billing/status for the active profile (Settings + Premium page):
  // renewal or first-charge line, cancel vs resume, portal access, the plan
  // really running, a gift to keep, which extras apply. Not refetched while a
  // checkout is open (it reads its own pre-quote); refreshed once it closes.
  const { status: billingInfo, load: billingLoad, reload: refreshBillingInfo } = useBillingStatus(user?.id, {
    enabled: (showSettings || showPremium) && !showSubscription,
  });
  // Stripe portal (card, invoices), cancel and resume.
  const billing = useBillingActions(user?.id, refreshBillingInfo);
  // Account billing currency (EUR | JPY | USD) comes with /auth/me: fixed
  // once a Stripe customer exists, previewed from the verified country before
  // that. Drives every price on the Premium page and in checkout, and is
  // shared through the context for the extras/upgrade modals.
  const cur = normalizeCurrency(accountUser?.billingCurrency);
  useEffect(() => { setBillingCurrency(cur); }, [cur, setBillingCurrency]);
  const money = (n) => formatMoney(n, cur);
  const memberPrice = MEMBER_PRICES[cur];
  // The price the active profile subscribes to: the flat Agent plan on an
  // agent profile, the membership everywhere else.
  const planPrice = user?.role === 'AGENT' ? AGENT_PRICES[cur] : memberPrice;
  // A live subscription is what can be cancelled or resumed; the portal needs
  // a Stripe customer.
  const billingLive = !!billingInfo?.live;
  const hasBillingAccount = !!billingInfo?.hasBillingAccount;
  // A plan bought on the iPhone: changed and cancelled in the App Store only.
  const appleBilled = !!billingInfo?.appStore?.live;

  // Pull the fresh tier onto every profile after a payment so premium
  // unlocks immediately across the app.
  const reloadAccount = async () => {
    try {
      const data = await apiService.getCurrentUser();
      // One plan covers the whole account — every profile's tier moved.
      updateUser(data.profiles?.length ? data.profiles : data.profile);
      const active = (data.profiles || []).find((p) => p.id === user?.id) || data.profile;
      if (active) setAccountSubscriptionTier(active.subscriptionTier);
      if (data.user) setAccountUser(data.user);
    } catch { /* webhook will reconcile */ }
  };

  // Back from a bank's 3-D Secure page (read at load, utils/stripeReturn).
  // What the member is told comes from /billing/refresh for the intent in the
  // URL — never from the URL or the remembered context alone.
  useEffect(() => {
    if (!user?.id) return;
    const ret = consumeStripeReturnOnce();
    if (!ret) return;
    const profileId = ret.pending?.profileId || user.id;
    (async () => {
      if (ret.status !== 'succeeded') {
        appAlert(t(ret.status === 'processing' ? 'premium.paymentPending' : 'premium.errPaymentNotCompleted'));
        return;
      }
      let res;
      try {
        res = await apiService.refreshSubscription(ret.isSetup
          ? { profileId, setupIntentId: ret.intentId, subscriptionId: ret.pending?.subscriptionId }
          : { profileId, paymentIntentId: ret.intentId });
      } catch (e) {
        appAlert(billingErrorText(e, t));
        return;
      }
      await reloadAccount();
      if (res?.completed !== true) { appAlert(t('premium.paymentPending')); return; }
      appAlert(t(CHECKOUT_OUTCOME_COPY[res.kind]?.desc || 'premium.welcomeDesc'));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Deep link from lifecycle emails: /?upgrade=premium opens the Premium page.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('upgrade') && user?.id) {
      goPremium();
      params.delete('upgrade');
      const qs = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : ''));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Open Settings at a named section (/?settings=<section> or the
  // tora:open-settings event); the section is scrolled into view once Settings
  // has rendered it. Agency pushes arrive as /?manage=agency; older ones as
  // /?settings=agency — both land on Manage → Agency.
  useEffect(() => {
    if (!user?.id) return undefined;
    const open = (section) => {
      if (section === 'agency') { goManageTab('agency'); return; }
      goSettings();
      if (!section) return;
      let tries = 0;
      const seek = () => {
        // The last match: a section the desktop rail also shows comes first in the DOM.
        const el = [...document.querySelectorAll(`.${section}-section`)].pop();
        if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
        else if (tries++ < 20) setTimeout(seek, 100);
      };
      setTimeout(seek, 50);
    };
    const params = new URLSearchParams(window.location.search);
    const manageTab = params.get('manage');
    if (manageTab) {
      goManageTab(manageTab.replace(/[^a-z-]/g, ''));
      params.delete('manage');
      const qs = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : ''));
    }
    const fromUrl = params.get('settings');
    if (fromUrl) {
      open(fromUrl.replace(/[^a-z-]/g, ''));
      params.delete('settings');
      const qs = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : ''));
    }
    const onOpen = (e) => open(e.detail?.section);
    window.addEventListener('tora:open-settings', onOpen);
    return () => window.removeEventListener('tora:open-settings', onOpen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const handleSelectPlan = (plan) => {
    setSelectedPlan(plan);
    setCheckoutQuote(null);
    setCheckoutResult(null);
    // Keep the Premium screen mounted underneath so closing the checkout
    // returns there (not to the profile page).
    setShowSubscription(true);
    setSubscriptionStep('payment');
  };

  // A checkout belongs to one profile: switching profile closes it (below),
  // and its pre-quote is not fetched for the profile it is closing for.
  const checkoutProfileRef = useRef(user?.id);
  // The pre-quote: /billing/status?interval= for the plan being bought, read
  // before the checkout creates anything. It says whether this is a plan
  // change and what is charged when, so the legal lines (and the EU waiver
  // tick under them) are right from the start. A failure offers Retry.
  const { status: pre, load: preLoad, reload: loadCheckoutStatus } = useBillingStatus(user?.id, {
    enabled: showSubscription && !!selectedPlan && checkoutProfileRef.current === user?.id,
    interval: selectedPlan === 'yearly' ? 'year' : 'month',
    reset: true,
  });
  useEffect(() => {
    if (checkoutProfileRef.current !== user?.id) {
      checkoutProfileRef.current = user?.id;
      setShowSubscription(false);
      setSelectedPlan(null);
    }
  }, [user?.id]);

  // Closing the checkout mid-flow returns to TORA Premium; on the success
  // step it finishes and drops the user into the app.
  const handleCloseSubscription = () => {
    if (subscriptionStep === 'success') { handleSubscriptionComplete(); return; }
    setShowSubscription(false);
    setSelectedPlan(null);
  };

  // A feature-table label that reveals a plain-language explainer when tapped.
  // Keeps the comparison table scannable while making each row self-explaining
  // for people who don't yet know the app's vocabulary.
  const FeatureName = ({ k }) => (
    <button type="button" className="feature-name feature-name-info" onClick={() => setInfoFeature(k)}>
      <span>{t(`premium.${k}`)}</span>
      <svg className="feature-info-dot" width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" />
        <path d="M12 11v5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <circle cx="12" cy="7.5" r="1.1" fill="currentColor" />
      </svg>
    </button>
  );

  // One comparison row from utils/premiumFeatures (the desktop plan columns
  // read the same data): true = ✓, false = —, a string is shown as is.
  const cell = (v) => (v === true ? '✓' : v === false ? '—' : v);
  const FeatureRow = ({ row, style }) => (
    <div className="features-table-row" style={style}>
      <FeatureName k={row.key} />
      <div className="tier-value">{cell(row.free)}</div>
      <div className="tier-value">{cell(row.monthly)}</div>
      <div className="tier-value tier-value-highlight">{cell(row.yearly)}</div>
    </div>
  );
  const featureRows = premiumFeatureRows(user, t);

  const handleSubscriptionComplete = () => {
    setShowSubscription(false);
    setShowPremium(false);
    setSubscriptionStep('payment');
    setSelectedPlan(null);
    // Here you would update the user's premium status
  };

  // Show loading screen while checking auth — just the brand globe, centered
  if (loading) {
    return (
      // .auth-screen CSS sets align-items:flex-start — !items-center overrides
      <div className="auth-screen flex min-h-[100dvh] !items-center justify-center">
        <LoadingGlobe label="" size={75} className="py-0" />
      </div>
    );
  }

  // Show login/signup/forgot/reset screen if not authenticated
  if (!isAuthenticated) {
    const goToLogin = () => {
      // Clear ?token= from the URL when leaving the reset screen so a refresh
      // doesn't reopen it with the now-used (or expired) token.
      if (typeof window !== 'undefined' && window.location.pathname === '/reset-password') {
        window.history.replaceState({}, '', '/');
      }
      setAuthMode('login');
    };
    if (authMode === 'reset' && resetToken) {
      return <ResetPasswordScreen token={resetToken} onBackToLogin={goToLogin} />;
    }
    if (authMode === 'forgot') {
      return <ForgotPasswordScreen onBackToLogin={goToLogin} />;
    }
    if (authMode === 'signup') {
      return (
        <>
          <SignupScreen
            onSignupSuccess={handleSignupSuccess}
            onSwitchToLogin={() => setAuthMode('login')}
            initialCode={inviteCodeFromUrl}
          />
          {/* Its confirms (declining an agent's profile) need the styled host. */}
          <AppDialogHost />
        </>
      );
    }
    return (
      <>
        <LoginScreen
          onLoginSuccess={handleLoginSuccess}
          onSwitchToSignup={() => setAuthMode('signup')}
          onSwitchToForgotPassword={() => setAuthMode('forgot')}
        />
      </>
    );
  }

  // No profile yet: every screen reads one. The retry above brings it in.
  if (sessionPending && !user) {
    return (
      <div className="auth-screen flex min-h-[100dvh] !items-center justify-center">
        <LoadError onRetry={() => retrySession.current?.()}>
          <button type="button" className="settings-quiet-link" onClick={() => handleLogout()}>{t('settings.signOut')}</button>
        </LoadError>
      </div>
    );
  }

  if (profileOnly) {
    return (
      <>
        <ProfileOnlyHome onSignOut={handleLogout} verifyPrompt={verifyPrompt} onVerifyClosed={() => setVerifyPrompt(null)} />
        <AppDialogHost />
        <ToastHost />
      </>
    );
  }

  return (
    <Router>
      <div className={`app-container tab-${activeTab}`}>
        <BetaTools />
      <AppDialogHost />
      <ToastHost />
      <CelebrationHost />
        <AssistantChat />
        {showGuide && <GuideScreen onClose={() => setShowGuide(false)} />}
        <GettingStartedSheet open={showGettingStarted} onClose={closeGettingStarted} />
        <Header
          onOpenSettings={goSettings}
          onSwitchTab={switchTab}
          activeTab={activeTab}
        />
        <main className="app-content" ref={appContentRef}>
          {/* Notifications soft-ask: visible right after login on ANY tab
              (one card, dismissible; native prompt only on its button). */}
          <PushNudge />
          {/* The active tab always renders even if a code path bypassed
              switchTab's mount bookkeeping — never a blank main area. */}
          {(mountedTabs.includes(activeTab) ? mountedTabs : [...mountedTabs, activeTab]).map((tab) => (
            <div
              key={tab}
              className="tab-panel"
              style={{ display: activeTab === tab ? undefined : 'none' }}
            >
              {tabScreens[tab]}
              {/* Desktop v2 feed rail. Added as a SIBLING of the screen so
                  NewsScreen itself is untouched; the panel becomes a two-column
                  grid in desktop-v2.css. Everything here reuses state already in
                  this component and existing nav.* keys — no new copy, no new
                  fetches. Not mounted below 1280px or when the flag is off. */}
              {/* Desktop v3 Messages: the list keeps its column and the
                  thread area says so until a conversation is open. */}
              {tab === 'messages' && nativeDesktop && !activeChatUser && (
                <div className="d3-msg-empty desktop-only"><p>{t('desktop.selectThread')}</p></div>
              )}
              {tab === 'news' && showD2Rail && (
                <aside className="d2-rail desktop-only">
                  <div className="d2-rail-card">
                    {[
                      { id: 'bookings', count: bookingsActionCount },
                      { id: 'messages', count: unreadMessagesCount },
                      { id: 'tour', count: unreadProposalsCount },
                    ].map(({ id, count }) => (
                      <button key={id} className="d2-rail-row" onClick={() => switchTab(id)}>
                        <span>{t(`nav.${id}`)}</span>
                        <span className={`d2-rail-count${count > 0 ? ' is-active' : ''}`}>{count}</span>
                      </button>
                    ))}
                  </div>
                  <InviteFriendsSection />
                </aside>
              )}
            </div>
          ))}
        </main>
        {verifyPrompt && (
          <VerificationModal
            contextMessage={verifyPrompt.contextMessage}
            onClose={() => setVerifyPrompt(null)}
          />
        )}
        {activeChatUser && !viewingProfile && (
          <ChatScreen
            key={activeChatUser.id} // a chat switch remounts: fresh load state, no leaked thread
            user={activeChatUser}
            openDeal={chatOpenDeal}
            onOpenDealHandled={() => setChatOpenDeal(null)}
            initialDraft={chatDraft}
            onClose={() => { setActiveChatUser(null); setChatOpenDeal(null); setChatDraft(null); }}
            onOpenProfile={(p) => goProfile(p, 'chat')}
          />
        )}
        {viewingProfile && (
          <ViewProfileScreen
            profile={viewingProfile}
            from={viewingFrom}
            onClose={() => setViewingProfile(null)}
            onOpenChat={openChatInMessages}
          />
        )}
        {nativeDesktop && (
          <CommandPalette
            pages={[
              { id: 'home', label: t('desktop.home') },
              ...['news', 'search', 'tour', 'bookings', 'messages', 'profile'].map((id) => ({ id, label: t(`nav.${id}`) })),
              { id: 'settings', label: t('settings.title') },
            ]}
            onGo={(id) => (id === 'settings' ? goSettings() : switchTab(id))}
            onOpenProfile={(p) => goProfile(p, 'search')}
          />
        )}
        <TabBar activeTab={activeTab} onTabChange={switchTab} unreadMessagesCount={unreadMessagesCount} unreadProposalsCount={unreadProposalsCount} bookingsHasDot={bookingsActionCount > 0 && activeTab !== 'bookings'} homeTab={nativeDesktop} />
        
        {/* Achievements Screen */}
        {showAchievements && (
          <AchievementsScreen onClose={() => setShowAchievements(false)} />
        )}

        {/* Settings Screen */}
        {showSettings && (
          <div className="screen active settings-screen">
            <div className="settings-header">
              <button className="back-button" onClick={() => setShowSettings(false)}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M19 12H5M12 19l-7-7 7-7"/>
                </svg>
              </button>
              <h1>{t('settings.title')}</h1>
              <div style={{ width: '24px' }}></div>
            </div>

            {/* Desktop v3: a section index beside the content (desktop-v3.css
                lays the screen out as a grid when the nav is present). */}
            {nativeDesktop && <SettingsNav />}
            <div className="settings-content">
            {/* Subscription & Usage Section — first: the plan is what members open Settings for */}
            <div className="settings-section subscription-section">
              <h3>{user?.role === 'AGENT' ? t('settingsExtra.agentPlan') : t('settingsExtra.subscriptionUsage')}</h3>
              {/* The Premium page left the header (2026-09-06); this card is
                  its entrance for every tier and role. */}
              <div className="settings-premium-card">
                <strong>{t('premium.title')}</strong>
                <p>{t('settingsExtra.premiumTeaser')}</p>
                <button
                  className="btn btn-primary"
                  onClick={goPremium}
                >
                  {t('settingsExtra.explorePremium')}
                </button>
              </div>

              {(() => {
                const planKind = accountPlan(userProfiles, accountUser).kind;
                // The 48h trial no longer exists: an ended legacy TRIAL reads as
                // Free; one the server still honours (no end date) keeps its name,
                // so the label matches the gates it opens.
                const tier = user?.subscriptionTier === 'TRIAL' ? effectiveTier(user) : (user?.subscriptionTier || 'FREE');
                // From /billing/status only, never guessed: Manage billing
                // with a Stripe customer (invoices and card, also without a
                // running plan); cancel or resume on a live subscription. A
                // gift has nothing to cancel. Same for agents and members:
                // one plan per account.
                const billingActions = billingLoad === 'error' ? (
                  <p className="billing-status-line">
                    {t('premium.billingStatusFailed')}{' '}
                    <button type="button" className="settings-quiet-link" onClick={refreshBillingInfo}>{t('common.retry')}</button>
                  </p>
                ) : billingLoad === 'ok' && (hasBillingAccount || billingLive || appleBilled) && (
                  <>
                    {appleBilled && <AppStoreNote />}
                    {hasBillingAccount && (
                      <button className="btn btn-outline manage-billing-btn" onClick={billing.openPortal}>
                        {t('premium.manageBilling')}
                      </button>
                    )}
                    {/* cancelling is available, never prominent */}
                    {billingLive && (billingInfo.cancelAtPeriodEnd ? (
                      <button type="button" className="btn btn-outline manage-billing-btn" disabled={billing.busy} onClick={billing.resume}>
                        {t('premium.resumeSubscription')}
                      </button>
                    ) : (
                      <button type="button" className="settings-quiet-link" disabled={billing.busy} onClick={billing.cancel}>
                        {t('premium.cancelSubscription')}
                      </button>
                    ))}
                  </>
                );
                return user?.role === 'AGENT' ? (
                <>
                  <AgentTierCard
                    profile={user}
                    plan={planKind}
                    onManage={goPremium}
                  />
                  {billingActions}
                </>
              ) : (
                <>
                  <div className="subscription-tier-badge">
                    <span className={`tier-label ${tier.toLowerCase()}`}>
                      {planLabel(t, tier)}
                    </span>
                    {tier === 'FREE' && (
                      <button
                        className="btn btn-upgrade-small"
                        onClick={() => {
                          goPremium();
                        }}
                      >
                        {t('premium.upgradeToPremium')}
                      </button>
                    )}
                    {/* Covered by the account's Agent plan: the Premium page
                        only offers a switch to a membership there, so no
                        "Upgrade to Yearly" here. */}
                    {tier === 'MONTHLY' && planKind !== 'agent' && !appleBilled && (
                      <button
                        className="btn btn-upgrade-small"
                        onClick={() => {
                          goPremium();
                        }}
                      >
                        {t('premium.upgradeToYearly')}
                      </button>
                    )}
                  </div>
                  {planKind === 'membership' && <p className="premium-note">{t('premium.coversAllProfiles')}</p>}
                  {planKind === 'agent' && <p className="premium-note">{t('premium.coveredByAgency')}</p>}
                  {/* Must sit OUTSIDE the pill row or the row overflows the
                      viewport on MONTHLY. */}
                  {billingActions}
                </>
              ); })()}

              {/* Renewal / cancellation / first-charge status line, from
                  /billing/status: 'trial' = a live plan not charged yet (the
                  first payment), 'renewal' = a paying plan, no live plan
                  on a paid tier = a gift, which does not renew. */}
              {billingInfo && (() => {
                const day = (d) => formatDay(d, t('dateFormat.locale'));
                const { renewsAt, firstChargeDate } = billingInfo;
                if (!billingLive) {
                  return !appleBilled && ['MONTHLY', 'YEARLY'].includes(billingInfo.tier) && billingInfo.subscriptionEndDate
                    ? <p className="billing-status-line">{t('premium.subNoRenewal', { date: day(billingInfo.subscriptionEndDate) })}</p>
                    : null;
                }
                if (billingInfo.cancelAtPeriodEnd && renewsAt) {
                  return <p className="billing-status-line is-cancelled">{t('premium.subEndsOn', { date: day(renewsAt) })}</p>;
                }
                if (billingInfo.chargeKind === 'trial' && firstChargeDate) {
                  return (
                    <p className="billing-status-line">
                      {billingInfo.firstChargeAmount != null
                        ? t('premium.firstChargeOn', { amount: formatMoney(billingInfo.firstChargeAmount, billingInfo.currency || cur), date: day(firstChargeDate) })
                        : t('premium.firstChargeOnDate', { date: day(firstChargeDate) })}
                    </p>
                  );
                }
                return renewsAt ? <p className="billing-status-line">{t('premium.subRenewsOn', { date: day(renewsAt) })}</p> : null;
              })()}

              {/* Usage Stats (per-profile) */}
              <div className="usage-stats">
                <h4>{t('settingsExtra.usageThisPeriod')}</h4>

                {/* Likes Today */}
                {(() => {
                  const used = user?.likesSentToday || 0;
                  const limit = likeAllowance(user);
                  const unlimited = limit === Infinity;
                  return (
                    <div className="usage-item">
                      <div className="usage-header">
                        <span className="usage-label">{t('settingsExtra.likesToday')}</span>
                        {/* Bought extra likes, and the like a connection request
                            carries, count past the daily limit; show it capped. */}
                        <span className="usage-count">
                          {unlimited ? `${used} / ∞` : `${Math.min(used, limit)} / ${limit}`}
                        </span>
                      </div>
                      {!unlimited && (
                        <div className="usage-progress-bar">
                          <div
                            className={`usage-progress-fill ${used >= limit ? 'danger' : used >= limit - 1 ? 'warning' : 'safe'}`}
                            style={{ width: `${Math.min((used / limit) * 100, 100)}%` }}
                          />
                        </div>
                      )}
                      <div className="usage-reset">
                        {unlimited ? t('settingsExtra.unlimitedLikes') : t('settingsExtra.resetsDaily')}
                      </div>
                    </div>
                  );
                })()}

                {/* Connections This Month */}
                {(() => {
                  const used = user?.connectionsSentThisMonth || 0;
                  const limit = connectionAllowance(user);
                  const unlimited = limit === Infinity;
                  const now = new Date();
                  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
                  const daysUntil = Math.ceil((nextMonth - now) / (1000 * 60 * 60 * 24));
                  return (
                    <div className="usage-item">
                      <div className="usage-header">
                        <span className="usage-label">{t('settingsExtra.connectionsThisMonth')}</span>
                        <span className="usage-count">{used} / {unlimited ? '∞' : limit}</span>
                      </div>
                      {!unlimited && (
                        <div className="usage-progress-bar">
                          <div
                            className={`usage-progress-fill ${used >= limit ? 'danger' : used >= limit - 1 ? 'warning' : 'safe'}`}
                            style={{ width: `${Math.min((used / limit) * 100, 100)}%` }}
                          />
                        </div>
                      )}
                      <div className="usage-reset">
                        {unlimited
                          ? t('settingsExtra.unlimitedConnections')
                          : t(daysUntil === 1 ? 'settingsExtra.resetsInDay' : 'settingsExtra.resetsInDays', { n: daysUntil, date: nextMonth.toLocaleDateString(t('dateFormat.locale'), { month: 'short', day: 'numeric' }) })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Account Section */}
            <div className="settings-section">
              <h3>{t('settings.account')}</h3>
              {(accountUser?.firstName || accountUser?.lastName) && (
                <div className="settings-item">
                  <span>{t('settingsExtra.name')}</span>
                  <span className="settings-value">{[accountUser.firstName, accountUser.lastName].filter(Boolean).join(' ')}</span>
                </div>
              )}
              {accountUser?.phone && (
                <div className="settings-item">
                  <span>{t('settingsExtra.phone')}</span>
                  <span className="settings-value">{accountUser.phone}</span>
                </div>
              )}
              <div className="settings-item">
                <span>{t('settings.email')}</span>
                <span className="settings-value">{accountUser?.email || user?.email || t('common.notAvailable')}</span>
              </div>
              <button className="btn btn-outline btn-change-password" onClick={() => setShowPasswordChange(true)}>{t('settings.changePassword')}</button>
            </div>

            <div className="settings-section">
              <h3>{t('push.settingsSection')}</h3>
              <PushSettingsToggle />
            </div>

            <div className="settings-section">
              <h3>{t('settingsExtra.emailPreferences')}</h3>
              <div className="settings-item">
                <label className="settings-toggle">
                  <input
                    type="checkbox"
                    checked={accountUser?.marketingConsent === true}
                    onChange={(e) => handleMarketingConsentChange(e.target.checked)}
                  />
                  <span>{t('settingsExtra.marketingToggle')}</span>
                </label>
              </div>
              <div className="settings-item">
                <label className="settings-toggle settings-toggle-locked">
                  <input type="checkbox" checked disabled readOnly />
                  <span>{t('settingsExtra.transactionalToggle')}</span>
                </label>
              </div>
            </div>

            <div className="settings-section">
              <h3>{t('settings.language')}</h3>
              <select
                className="form-input currency-dropdown"
                value={language}
                onChange={(e) => changeLanguage(e.target.value)}
              >
                {availableLanguages.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.nativeName}
                  </option>
                ))}
              </select>
              <AiTranslateToggle key={accountUser?.id} accountId={accountUser?.id} />
            </div>

            <div className="settings-section">
              <h3>{t('settingsExtra.preferredCurrency')}</h3>
              <select
                className="form-input currency-dropdown"
                value={preferredCurrency}
                onChange={(e) => handleCurrencyChange(e.target.value)}
              >
                {CURRENCIES.map((curr) => (
                  <option key={curr.code} value={curr.code}>
                    {curr.symbol}  {curr.code} — {curr.name}
                  </option>
                ))}
              </select>
            </div>

            <InviteFriendsSection />

            <div className="settings-section">
              <h3>{t('install.settingsSection')}</h3>
              <InstallSettingsSection />
            </div>

            <div className="settings-section">
              <h3>{t('onboarding.helpSection')}</h3>
              <button
                type="button"
                className="btn btn-outline btn-full-width"
                onClick={() => { setShowSettings(false); setShowGettingStarted(true); }}
              >
                {t('onboarding.reopen')}
              </button>
            </div>

            <BlockedMembers />

            <div className="settings-section">
              <h3>{t('settings.about')}</h3>
              <div className="settings-item">
                <span>{t('settings.version')}</span>
                <span className="settings-value">1.0.0</span>
              </div>
              <div className="settings-item">
                <button className="settings-link" onClick={() => window.open('https://torahub.io/terms', '_blank', 'noopener')}>{t('settings.termsOfService')}</button>
              </div>
              <div className="settings-item">
                <button className="settings-link" onClick={() => window.open('https://torahub.io/privacy', '_blank', 'noopener')}>{t('settings.privacyPolicy')}</button>
              </div>
            </div>
            
            <div className="settings-actions">
              <button className="btn btn-outline" onClick={handleLogout}>{t('settings.signOut') || 'Sign Out'}</button>
              <button className="btn btn-danger" onClick={() => setShowDeleteAccount(true)}>{t('settings.deleteAccount')}</button>
            </div>
            </div>
          </div>
        )}

        {/* Delete Account Modal — App Store + GDPR self-service deletion */}
        <Modal isOpen={showDeleteAccount} onClose={closeDeleteAccount} title={t('settings.deleteAccount')}>
          <div className="password-change-content">
            <p className="text-sm text-white/70 mb-4">{t('settings.deleteAccountWarning')}</p>
            {deleteAccountError && <div className="error-message">{deleteAccountError}</div>}
            <div className="form-group">
              <label>{t('settingsExtra.currentPassword')}</label>
              <input
                type="password"
                value={deleteAccountPassword}
                onChange={(e) => setDeleteAccountPassword(e.target.value)}
                placeholder={t('settingsExtra.enterCurrentPassword')}
                className="form-input"
                autoComplete="current-password"
              />
            </div>
            <div className="flex gap-2 mt-4">
              <button className="btn btn-outline btn-full" onClick={closeDeleteAccount} disabled={deleteAccountBusy}>{t('common.cancel')}</button>
              <button className="btn btn-danger btn-full" onClick={handleDeleteAccount} disabled={deleteAccountBusy || !deleteAccountPassword}>
                {deleteAccountBusy ? t('common.loading') : t('settings.deleteAccountConfirm')}
              </button>
            </div>
          </div>
        </Modal>

        {/* Password Change Modal */}
        <Modal
          isOpen={showPasswordChange}
          onClose={() => {
            setShowPasswordChange(false);
            setPasswordChangeData({ currentPassword: '', newPassword: '', confirmPassword: '' });
            setPasswordChangeError('');
            setPasswordChangeSuccess(false);
          }}
          title={t('settings.changePassword')}
        >
          <div className="password-change-content">
            {passwordChangeSuccess ? (
              <div className="success-state">
                <div className="success-icon">✓</div>
                <h3>{t('settingsExtra.passwordChanged')}</h3>
                <p>{t('settingsExtra.passwordUpdatedDesc')}</p>
              </div>
            ) : (
              <>
                {passwordChangeError && (
                  <div className="error-message">
                    {passwordChangeError}
                  </div>
                )}

                <div className="form-group">
                  <label>{t('settingsExtra.currentPassword')}</label>
                  <input
                    type="password"
                    value={passwordChangeData.currentPassword}
                    onChange={(e) => setPasswordChangeData({
                      ...passwordChangeData,
                      currentPassword: e.target.value
                    })}
                    placeholder={t('settingsExtra.enterCurrentPassword')}
                    className="form-input"
                  />
                </div>

                <div className="form-group">
                  <label>{t('auth.newPassword')}</label>
                  <input
                    type="password"
                    value={passwordChangeData.newPassword}
                    onChange={(e) => setPasswordChangeData({
                      ...passwordChangeData,
                      newPassword: e.target.value
                    })}
                    placeholder={t('auth.newPasswordPlaceholder')}
                    className="form-input"
                  />
                </div>

                <div className="form-group">
                  <label>{t('auth.confirmNewPassword')}</label>
                  <input
                    type="password"
                    value={passwordChangeData.confirmPassword}
                    onChange={(e) => setPasswordChangeData({
                      ...passwordChangeData,
                      confirmPassword: e.target.value
                    })}
                    placeholder={t('settingsExtra.reenterNewPassword')}
                    className="form-input"
                  />
                </div>

                <button
                  className="btn btn-primary btn-full"
                  onClick={handlePasswordChange}
                  disabled={passwordChangeLoading ||
                    !passwordChangeData.currentPassword ||
                    !passwordChangeData.newPassword ||
                    !passwordChangeData.confirmPassword}
                >
                  {passwordChangeLoading ? t('settingsExtra.changingPassword') : t('settings.changePassword')}
                </button>
              </>
            )}
          </div>
        </Modal>

        {/* Premium Upgrade Screen */}
        {showPremium && (() => {
          // One plan per account covers every profile on it. The Agent plan
          // also covers the person's member profiles; a membership covers an
          // agent profile with one active artist.
          const { kind: planKind } = accountPlan(userProfiles, accountUser);
          const onAgentPlan = planKind === 'agent';
          const onMembership = planKind === 'membership';
          // The plan really running comes from /billing/status (a live
          // subscription's own interval). A gift (founders' free months) is
          // not one: no card is current or disabled, the cards start a normal
          // checkout and the server answers in setup mode with the gift's end
          // as first charge. A covered account (comp, admin) buys nothing.
          const status = billingInfo;
          const runningTier = runningPlanTier(user, accountUser, status);
          const running = onAgentPlan ? 'FREE' : runningTier;
          const covered = !!status?.covered || appleBilled;
          const gift = covered ? null : giftToKeep(user, accountUser, status);
          const planNote = appleBilled ? <AppStoreNote /> : covered ? (
            <p className="premium-note" style={{ marginTop: 0 }}>{t('premium.coveredNote')}</p>
          ) : gift && (
            <p className="premium-note premium-gift-note" style={{ marginTop: 0 }}>
              {gift.endsAt ? t('premium.giftKeep', { date: formatDay(gift.endsAt, t('dateFormat.locale'), 'long') }) : t('premium.giftKeepNoDate')}
            </p>
          );
          // Web prices are lower than in the stores (their commission is in
          // those). Said here on the web only, never inside the mobile app.
          const webPriceNote = !appleBilled && <p className="premium-note">{t('premium.webPriceNote')}</p>;
          const hasMonthly = running === 'MONTHLY';
          const hasYearly = running === 'YEARLY';
          // Extras only where this profile can buy them (none on Yearly).
          const extras = extrasFor(user, undefined, status?.extras);
          const likeExtras = extras.filter((i) => i.kind === 'likes');
          const connectionExtras = extras.filter((i) => i.kind === 'connections');
          return (
          <div className="screen active premium-screen">
            <div className="premium-header">
              <button className="back-button" onClick={() => setShowPremium(false)}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M19 12H5M12 19l-7-7 7-7"/>
                </svg>
              </button>
              <h1>{t('premium.title')}</h1>
              <div style={{ width: '24px' }}></div>
            </div>

            <div className="premium-content">
            <div className="premium-hero">
              <div className="premium-icon-large">
                <StarIcon />
              </div>
              <h2 className="premium-title">{t('premium.unlockGlobalAccess')}</h2>
              <p className="premium-description">
                {t('premium.subtitle')}
              </p>
            </div>
            
            {/* Desktop v3: three plan columns (free / monthly / yearly), the
                price on top and what each includes beneath. Agents keep the
                per-seat pricing below. Same prices and handlers either way. */}
            {nativeDesktop && user?.role !== 'AGENT' ? (
              <PremiumPlans
                user={user}
                money={money}
                memberPrice={memberPrice}
                currency={cur}
                hasMonthly={hasMonthly}
                hasYearly={hasYearly}
                gift={!!gift}
                locked={covered}
                note={planNote}
                extraItems={[...likeExtras, ...connectionExtras]}
                onAgentPlan={onAgentPlan}
                onMembership={onMembership}
                onSelectPlan={handleSelectPlan}
                onExplain={setInfoFeature}
              />
            ) : (
            <>
            <div className="premium-features">
              <h3>{t('premium.comparePlans')}</h3>
              <div className="features-table">
                <div className="features-table-header">
                  <div className="feature-name-col">{t('premium.feature')}</div>
                  <div className="tier-col">{t('premium.free')}</div>
                  <div className="tier-col">{t('premium.monthly')}</div>
                  <div className="tier-col tier-col-highlight">{t('premium.yearly')}</div>
                </div>

                {featureRows.filter((r) => r.key !== 'connectionRequests').map((r) => <FeatureRow key={r.key} row={r} />)}
              </div>

              {likeExtras.length > 0 && (
                <div className="premium-extras-note">
                  <div className="extras-text">({extrasNote(likeExtras, cur, t)})</div>
                </div>
              )}

              <div className="features-table" style={{ marginTop: '0' }}>
                <FeatureRow row={featureRows.find((r) => r.key === 'connectionRequests')} style={{ borderTop: '1px solid rgba(255, 255, 255, 0.05)' }} />
              </div>

              {connectionExtras.length > 0 && (
                <div className="premium-extras-note">
                  <div className="extras-text">({extrasNote(connectionExtras, cur, t)})</div>
                </div>
              )}
            </div>
            
            {user?.role === 'AGENT' ? (
              <div style={{ marginTop: '24px' }}>
                {planNote}
                <AgentPlanCard profile={user} currency={cur} planKind={planKind} runningTier={runningTier} locked={covered} onSelectPlan={handleSelectPlan} />
                {webPriceNote}
              </div>
            ) : (() => {
              // Reflect the current plan: a Monthly subscriber sees Monthly as
              // their current plan and Yearly as an upgrade; a Yearly subscriber
              // is already at the top; FREE/TRIAL and gift members see both
              // as choices.
              // Covered by the account's Agent plan: the cards become a way back
              // to a plain membership (the agent profile then keeps one active
              // artist; the rest go dormant, nothing is removed). Nothing runs
              // there (running is FREE), so both stay choosable.
              const cta = (plan) => (
                <PlanCta
                  plan={plan} hasMonthly={hasMonthly} hasYearly={hasYearly}
                  locked={covered && !onAgentPlan}
                  label={onAgentPlan ? t('premium.switchToMembership') : undefined}
                  onSelect={handleSelectPlan}
                />
              );
              return (
              <>
                {onAgentPlan && <p className="premium-note" style={{ marginTop: 0 }}>{t('premium.coveredByAgency')}</p>}
                {onMembership && <p className="premium-note" style={{ marginTop: 0 }}>{t('premium.coversAllProfiles')}</p>}
                {planNote}
                <div className="premium-pricing">
                  {/* Yearly leads (founder decision 2026-12-04): its lower
                      price is the permanent offer. */}
                  <div className={`price-card featured${hasYearly ? ' is-current' : ''}`}>
                    <div className="badge">{hasYearly ? t('premium.currentPlan') : t('premium.yearlySaveBadge', { amount: money(yearlySaving(memberPrice)) })}</div>
                    <h4>{t('premium.yearly')}</h4>
                    {/* Lead with the per-month equivalent — a yearly total reads
                        as expensive; the struck monthly price shows the saving. */}
                    <div className="price">
                      <s className="price-was">{money(memberPrice.monthly)}</s>
                      {money(yearlyPerMonth(memberPrice.yearly))}<span>/{t('agentSeat.perMonth')}</span>
                    </div>
                    <div className="price-billed">{t('premium.billedYearly', { total: money(memberPrice.yearly) })}</div>
                    {cta('yearly')}
                  </div>
                  <div className={`price-card${hasMonthly ? ' is-current' : ''}`}>
                    {hasMonthly && <div className="badge badge-current">{t('premium.currentPlan')}</div>}
                    <h4>{t('premium.monthly')}</h4>
                    <div className="price">{money(memberPrice.monthly)}<span>/{t('agentSeat.perMonth')}</span></div>
                    {cta('monthly')}
                  </div>
                </div>

                <p className="premium-note">
                  {t('premium.cancelAnytime')}
                </p>
                {webPriceNote}
              </>
              );
            })()}
            </>
            )}

            <ExtrasShop user={user} items={extras} />
          </div>
          </div>
          );
        })()}

        {offerLimit && (
          <LimitReachedModal type="offers" data={offerLimit} onClose={() => setOfferLimit(null)} onOpenPremium={goPremium} />
        )}

        {/* Feature explainer — plain-language description of a table row */}
        <Modal
          isOpen={!!infoFeature}
          onClose={() => setInfoFeature(null)}
          className="explainer-modal"
          title={infoFeature ? t(`premium.${infoFeature}`) : ''}
        >
          <div className="feature-explainer">
            <p className="feature-explainer-text">
              {infoFeature ? t(`premium.explain.${infoFeature}`) : ''}
            </p>
            <button className="btn btn-primary btn-full" onClick={() => setInfoFeature(null)}>
              {t('common.gotIt')}
            </button>
          </div>
        </Modal>

        {/* Subscription Modal */}
        <Modal
          isOpen={showSubscription}
          onClose={handleCloseSubscription}
          className="subscription-modal"
          title={t(subscriptionStep !== 'success' ? 'premium.completeSubscription'
            : CHECKOUT_OUTCOME_COPY[checkoutResult]?.title || 'premium.welcomeTitle')}
        >
          <div className="subscription-content">
            {subscriptionStep === 'payment' && (() => {
              // Agents subscribe to the flat Agent plan; everyone else to the
              // membership (planPrice picks by the active profile's role).
              const isYearly = selectedPlan === 'yearly';
              // The server's pre-quote decides: a live subscription → this
              // modifies it (prorated, and it must wait for a click); none →
              // a new subscription, in setup mode when a gift or free month
              // means nothing is charged today.
              const isPlanChange = !!pre?.live;
              const quote = checkoutQuote || preQuote(pre);
              const giftEnds = pre?.giftEndsAt || null;
              const cycleWord = isYearly ? t('agentSeat.perYear') : t('agentSeat.perMonth');
              const priceLabel = money(isYearly ? planPrice.yearly : planPrice.monthly);
              const perMonthEq = money(yearlyPerMonth(planPrice.yearly));
              const planName = user?.role === 'AGENT' ? t('agentPlan.name') : t('premium.title');
              return (
              <>
                <div className="subscription-summary">
                  <div className="summary-plan">
                    <div className="summary-plan-name">
                      {planName}
                      <span className="summary-plan-cycle">
                        {isYearly ? t('premium.yearly') : t('premium.monthly')}
                      </span>
                    </div>
                    <div className="summary-plan-price">
                      {priceLabel}
                      <em>/{cycleWord}</em>
                    </div>
                  </div>
                  {isYearly && perMonthEq && (
                    <div className="summary-saving">
                      <span className="summary-saving-badge">{t('premium.yearlySaveBadge', { amount: money(yearlySaving(planPrice)) })}</span>
                      <span className="summary-saving-eq">≈ {perMonthEq}/{t('agentSeat.perMonth')}</span>
                    </div>
                  )}
                  {(() => {
                    // The backend quote is the real charge: prorated on plan
                    // changes, nothing in setup mode. Show it as "Due today" whenever it differs
                    // from the headline price.
                    const headline = isYearly ? planPrice.yearly : planPrice.monthly;
                    const showDue = quote?.amountDue != null
                      && (quote.change || quote.mode === 'setup' || quote.amountDue !== headline);
                    return (
                      <>
                        <div className="summary-total">
                          <span>{showDue ? t('premium.dueToday') : t('premium.total')}</span>
                          <span className="total-value">
                            {showDue ? formatMoney(quote.amountDue, quote.currency || cur) : priceLabel}
                          </span>
                        </div>
                        {quote?.change && (
                          <p className="summary-change-note">
                            {t('premium.thenRecurring', { price: priceLabel, cycle: cycleWord })}
                          </p>
                        )}
                      </>
                    );
                  })()}
                  <p className="summary-renewal">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M20 11a8 8 0 1 0-.6 3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                      <path d="M20 5v6h-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    {t('premium.autoRenew', { cycle: cycleWord })}
                  </p>
                  {/* 改正特商法 12条の6: price and period above; when payment is
                      taken (the real first-charge date under a gift or trial),
                      how to cancel and the legal links in the shared block. */}
                  <CheckoutTerms
                    kind={isPlanChange ? 'change' : 'subscription'}
                    quote={quote}
                    laterDate={giftEnds}
                    isAgent={user?.role === 'AGENT'}
                  />
                </div>

                <div className="payment-section">
                  <h3>{t('premium.paymentMethod')}</h3>
                  {preLoad === 'loading' ? (
                    <p className="py-6 text-center text-sm text-white/50">{t('common.loading')}</p>
                  ) : preLoad === 'error' ? (
                    <div className="py-4 text-center">
                      <p className="m-0 text-sm text-infrared">{t('premium.billingStatusFailed')}</p>
                      <button type="button" className="btn btn-outline mt-4" onClick={loadCheckoutStatus}>{t('common.retry')}</button>
                    </div>
                  ) : pre?.appStore?.live ? (
                    <div className="py-6 text-center"><AppStoreNote /></div>
                  ) : pre?.covered ? (
                    <p className="py-6 text-center text-sm text-white/70">{t('premium.errAlreadyCovered')}</p>
                  ) : (
                    <StripeCheckout
                      key={`${user?.id}|${selectedPlan}`}
                      profileId={user?.id}
                      interval={isYearly ? 'year' : 'month'}
                      currency={pre?.currency || cur}
                      confirmFirst={isPlanChange}
                      previewChange={!pre?.legacy}
                      onQuote={setCheckoutQuote}
                      onSuccess={async (result) => {
                        setCheckoutResult(result?.kind || (isPlanChange ? 'planChange' : 'subscription'));
                        setSubscriptionStep('success');
                        await reloadAccount();
                      }}
                    />
                  )}
                  <p className="payment-note">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <rect x="4" y="10" width="16" height="10" rx="2" stroke="currentColor" strokeWidth="1.7" />
                      <path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                    </svg>
                    {t('premium.securedByStripe')}
                  </p>
                </div>
              </>
              );
            })()}

            {subscriptionStep === 'processing' && (
              <div className="processing-state">
                <LoadingGlobe label="" className="py-2" />
                <h3>{t('premium.processingPayment')}</h3>
                <p>{t('premium.processingWait')}</p>
              </div>
            )}

            {subscriptionStep === 'success' && (
              <div className="success-state">
                <div className="success-icon">
                  <svg width="30" height="30" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                {/* Per outcome: a card saved for later (gift or free month:
                    say when it is charged), a plan change, or a new plan. */}
                <h2>{t(CHECKOUT_OUTCOME_COPY[checkoutResult]?.title || 'premium.nowPremium')}</h2>
                <p>
                  {(checkoutResult === 'setup' && firstChargeText(t, checkoutQuote))
                    || t(CHECKOUT_OUTCOME_COPY[checkoutResult]?.desc || 'premium.welcomeDesc')}
                </p>
                {/* A change settled on the saved card ('none' + an amount): say what was charged. */}
                {checkoutQuote?.mode === 'none' && checkoutQuote.amountDue > 0 && (
                  <p>{t('premium.chargedSavedCard', { amount: formatMoney(checkoutQuote.amountDue, checkoutQuote.currency || cur) })}</p>
                )}

                {/* What you actually unlocked, per role. The comparison table
                    above this screen has always been role-aware; this list was
                    a fixed four, so a venue was told "Travel mode enabled" —
                    a feature that only exists for the artist side. */}
                {checkoutResult === 'subscription' && <div className="success-features">
                  {(user?.role === 'ARTIST' || user?.role === 'AGENT'
                    ? ['successGlobalSearch', 'successCalendarMatching', 'successTourKickstart',
                       'successTravelMode', 'successFeePrivacy', 'successPrioritySearch']
                    : ['successGlobalSearch', 'successCalendarMatching', 'successTourKickstart',
                       'successTravelAlerts', 'successCalendarPrivacy', 'successPrioritySearch']
                  ).map((k) => (
                    <div key={k} className="success-feature"><span>✓</span> {t(`premium.${k}`)}</div>
                  ))}
                </div>}

                <button
                  className="btn btn-primary btn-full"
                  onClick={handleSubscriptionComplete}
                >
                  {t('premium.startExploring')}
                </button>
              </div>
            )}
          </div>
        </Modal>
      </div>
    </Router>
  );
}

export default App;