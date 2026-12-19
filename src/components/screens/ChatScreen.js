import React, { useState, useRef, useEffect } from 'react';
import OverlayPortal from '../common/OverlayPortal';
import { CURRENCY_OPTIONS } from '../common/CurrencyOptions';
import { useAppContext } from '../../contexts/AppContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { renderSystemText } from '../../utils/systemMessage';
import { formatEventDate, clampDateRange, localIsoDay } from '../../utils/dates';
import { readAmount, roundAmount } from '../../utils/currencies';
import apiService from '../../services/api';
import { celebrateMoment, MOMENT } from '../../utils/celebrations';
import contractService from '../../services/contractService';
import { subscribeToChat } from '../../services/realtime';
import OfferFlow, { prefetchOfferRoute } from '../common/OfferFlow';
import SignContractModal from '../common/SignContractModal';
import ContractViewer from '../common/ContractViewer';
import AddContractModal from '../common/AddContractModal';
import DraftContractModal from '../common/DraftContractModal';
import ShareDocumentsModal from '../common/ShareDocumentsModal';
import PdfViewerModal from '../common/PdfViewerModal';
import ImageLightbox from '../common/ImageLightbox';
import SafetyMenu from '../common/SafetyMenu';
import EventLogisticsDetails from '../common/EventLogisticsDetails';
import { deriveSignerCapacity, signerCapacityLabel, deriveRecipientName, isArtistSideForDeal, signatureIsArtistSide } from '../../utils/contractSigner';
import { DOC_CATEGORIES, DOC_CATEGORY_KEYS, BROADCAST_DOC_CATEGORY_KEYS } from '../../utils/documentCategories';
import { getAuthedBackendUrl, isPdfFile } from '../../utils/urls';
import { PlaneIcon } from '../../utils/icons';
import { profileRoleLabel, getAvatarClass } from '../../utils/roles';
import { appAlert, appConfirm } from '../../utils/dialogs';
import { translateWithConsent } from '../../utils/aiConsent';
import { performanceTypeLabel } from '../../utils/dealStatus';
import { isNotConnected, isVerificationGate, serverErrorText } from '../../utils/errors';
import { isSubmitEnter } from '../../utils/keyboard';
import { dealDeadlines } from '../../utils/paymentSummary';
import { setLength } from '../../utils/setLength';
import { readContractModification } from '../../utils/contractModification';

// Hoisted out of renderTranslateAffordance so we don't rebuild these objects
// for every text bubble on every render.
// The label above a message sent with "Request modification" on a contract
// card (utils/contractModification).
const CONTRACT_MOD_LABEL_STYLE = {
  margin: '0 0 4px',
  fontSize: '11px',
  fontWeight: 600,
  color: 'rgba(255,193,7,1)',
};

const CONTRACT_MOD_LINK_STYLE = {
  background: 'none',
  border: 'none',
  padding: 0,
  font: 'inherit',
  color: 'inherit',
  textDecoration: 'underline',
  cursor: 'pointer',
};

const TRANSLATED_TEXT_STYLE = {
  marginTop: '6px',
  paddingTop: '6px',
  borderTop: '1px solid rgba(255,255,255,0.12)',
  opacity: 0.95,
};
const TRANSLATE_BUTTON_STYLE = {
  display: 'inline-block',
  marginTop: '4px',
  padding: 0,
  background: 'none',
  border: 'none',
  color: 'rgba(255,255,255,0.5)',
  fontSize: '11px',
  fontWeight: 600,
  textTransform: 'uppercase',
  letterSpacing: '0.03em',
};

// Counter-offers are deal system messages recognised by their body prefix
// (the backend sets no structured kind on them yet).
// The final payment can never be due before the deposit (same rule as MakeOffer).
const DEADLINE_KEYS = { start: 'depositDeadline', end: 'finalPaymentDeadline' };

/* The terms on the table now: a counter writes its extras (JSON in
   additionalTerms) and deadlines to the newest offerHistory entry, while
   deal.extras keeps the original offer's. */
const latestTerms = (deal) => {
  const history = Array.isArray(deal?.offerHistory) ? deal.offerHistory : [];
  const last = history[history.length - 1] || {};
  let extras = deal?.extras || {};
  const raw = last.additionalTerms ?? deal?.additionalTerms;
  if (raw) {
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (parsed && typeof parsed === 'object') extras = parsed;
    } catch { /* free-text terms: keep the original extras */ }
  }
  return {
    extras,
    depositDeadline: last.depositDeadline || deal?.depositDeadline || '',
    finalPaymentDeadline: last.finalPaymentDeadline || deal?.finalPaymentDeadline || '',
  };
};

// A document category's name in the member's language (DOC_CATEGORIES labels are English).
const catLabel = (key, t) => t(`chat.${key}`);

const isCounterOfferMessage = (m) => !!m?.text && m.text.startsWith('Counter-Offer:');
// The offer / accept / decline card. Every other booking event (receipt
// confirmed, contract step reopened, hand-over to the agent, …) is a plain
// system line: as a card it was labelled "sent an offer".
// Same sentences as utils/systemMessage LINES (decline casing included).
const isNewOfferText = (m) => /New Booking Offer/.test(m?.text || '');
const isAcceptText = (m) => /Booking Confirmed!/.test(m?.text || '');
const isDeclineText = (m) => /Booking [Oo]ffer [Dd]eclined/.test(m?.text || '');
const isOfferCardMessage = (m) => !!m?.data?.pendingVenueConfirmation || !!m?.data?.venueDeclined
  || isNewOfferText(m) || isAcceptText(m) || isDeclineText(m);

const ChatScreen = ({ user, onClose, onOpenProfile, openDeal = null, onOpenDealHandled, initialDraft = null }) => {
  const { user: currentUser, connectedUsers, reloadProfileData, preferredCurrency } = useAppContext();
  const { t, language } = useLanguage();
  // Per-message translation state, keyed by message id:
  //   { text, showing, loading }  — translated text, whether it's currently
  //   shown (vs the original), and an in-flight flag for the spinner.
  const [translations, setTranslations] = useState({});
  // Set once if the backend reports the translate feature is unavailable
  // (503, no translation engine configured). Hides the Translate button for the session so
  // we don't spam a disabled endpoint.
  const [translateUnavailable, setTranslateUnavailable] = useState(false);
  // Seeded once per chat (App keys this screen by contact); App clears it on close.
  const [inputMessage, setInputMessage] = useState(initialDraft || '');
  const [userMessages, setUserMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const getFullUrl = (url) => getAuthedBackendUrl(url, currentUser?.id);
  // Proofs and plain chat files can be photos; press kits, riders and
  // contracts are PDFs even without a contentType.
  const openAttachment = (att) => {
    if (['paymentProof', 'attachment'].includes(att.category) && !isPdfFile(att)) {
      setImageViewer({ url: getFullUrl(att.url), title: att.category === 'paymentProof' ? t('bookings.proofOfPayment') : att.title });
    } else {
      setPdfViewerUrl(getFullUrl(att.url));
    }
  };
  // A plain chat file carries no label: it is neither a contract nor a proof.
  const attachmentLabel = (category) => (category === 'attachment' ? null : t({
    pressKit: 'chat.pressKit', technicalRider: 'chat.technicalRider', paymentProof: 'bookings.proofOfPayment',
  }[category] || 'chat.contract'));
  const [showMakeOffer, setShowMakeOffer] = useState(false);
  const [selectedOffer, setSelectedOffer] = useState(null);
  const [showOfferDetails, setShowOfferDetails] = useState(false);
  const [showReviewModal, setShowReviewModal] = useState(false);
  // Single guard for any in-flight deal/representation action; gates buttons + handler early-returns.
  // The state draws the spinners; the ref is the guard, so two clicks in one
  // frame cannot both pass.
  const [actionBusy, setActionBusyState] = useState(false);
  const busyRef = useRef(false);
  const setActionBusy = (v) => { busyRef.current = v; setActionBusyState(v); };
  const [showCounterOfferDetails, setShowCounterOfferDetails] = useState(false);
  const [counterOfferData, setCounterOfferData] = useState(null);
  const [counterOfferDeal, setCounterOfferDeal] = useState(null); // full deal for the details modal
  const [counterOfferMessage, setCounterOfferMessage] = useState(null);
  const [showDeclineComment, setShowDeclineComment] = useState(false);
  const [declineComment, setDeclineComment] = useState('');
  const [showOfferDeclineComment, setShowOfferDeclineComment] = useState(false);
  const [offerDeclineComment, setOfferDeclineComment] = useState('');
  const [showDeclineReasonModal, setShowDeclineReasonModal] = useState(false);
  const [declineReasonData, setDeclineReasonData] = useState(null);
  const [dealStatuses, setDealStatuses] = useState({}); // Cache deal statuses
  const [connectionRequests, setConnectionRequests] = useState({}); // Cache connection requests
  const [showRepresentationDetails, setShowRepresentationDetails] = useState(false);
  const [selectedRepresentationRequest, setSelectedRepresentationRequest] = useState(null);
  const [reviewData, setReviewData] = useState({
    fee: '',
    currency: preferredCurrency || 'EUR',
    extras: {},
    depositDeadline: '',
    finalPaymentDeadline: '',
    notes: ''
  });
  const [showDocumentPicker, setShowDocumentPicker] = useState(false);
  const [selectedArtistForDocs, setSelectedArtistForDocs] = useState(null);
  const [loadingArtistDocs, setLoadingArtistDocs] = useState(false);
  const [showSignContractModal, setShowSignContractModal] = useState(false);
  const [showContractViewer, setShowContractViewer] = useState(false);
  const [selectedContractData, setSelectedContractData] = useState(null);
  const [showAddContractModal, setShowAddContractModal] = useState(false);
  const [pendingContractToSign, setPendingContractToSign] = useState(null);
  const [draftContractDeal, setDraftContractDeal] = useState(null);
  const [pdfViewerUrl, setPdfViewerUrl] = useState(null);
  // { url, title }: a payment proof, or a photo sent in the chat.
  const [imageViewer, setImageViewer] = useState(null);
  // When the user opens a contract from a chat card (not from the sign modal),
  // the parent owns the tracking — record this deal id so onLoaded knows
  // what to track. Sign modal opens leave this null and use viewConfirmedSignal.
  const [pdfViewerTrackDealId, setPdfViewerTrackDealId] = useState(null);
  // Bumped when the PdfViewer reports a successful PDF load — used as a
  // "really viewed" signal to gate the sign modal's submit.
  const [viewConfirmedSignal, setViewConfirmedSignal] = useState(0);
  // Deal IDs whose contract the user opened from a chat card during this
  // session. Used to unlock the sign modal immediately without waiting for
  // the async trackContractView round-trip to land in the DB.
  const [locallyViewedDealIds, setLocallyViewedDealIds] = useState(() => new Set());

  // Every Sign button in the thread opens the full signing flow (name,
  // consent, certificate, emails) — never a one-tap signature.
  const openSignModal = async (msg) => {
    // Pre-check whether this profile has already viewed
    // the contract anywhere — if so, the sign modal
    // unlocks immediately without forcing a re-open.
    // Trust the local "opened in this session" flag
    // first so the trackContractView race can't strand
    // a user who just clicked Open seconds ago.
    // The deal also says in which capacity the viewer signs (an agent signs
    // on behalf of the artist), as on the booking page.
    let initiallyViewed = locallyViewedDealIds.has(msg.dealId);
    let deal = null;
    try {
      deal = await apiService.getDeal(msg.dealId, currentUser.id);
      const viewedBy = deal?.contract?.viewedBy || [];
      initiallyViewed = initiallyViewed || viewedBy.some((v) => v.profile === currentUser.id);
    } catch (_) { /* default to not viewed, no capacity line */ }
    setSelectedContractData({
      dealId: msg.dealId,
      contractUrl: msg.documentAttachment.url,
      senderName: user.name,
      initiallyViewed,
      deal,
    });
    setShowSignContractModal(true);
  };
  // Share-documents modal state — opened from the fully-signed contract
  // card so the artist side can pick docs without leaving the chat.
  const [shareDocsDeal, setShareDocsDeal] = useState(null);
  const messagesEndRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const skipAutoScrollRef = useRef(false);
  const [hasOlder, setHasOlder] = useState(false);
  // A thread over an agreed booking survives a block, frozen: readable, no
  // new messages. { blockedByMe } decides which line replaces the composer.
  const [frozen, setFrozen] = useState(false);
  // The server marks the partner inactive when THIS member was blocked over
  // an agreed booking — rendered exactly like a deactivated account.
  const [partnerInactive, setPartnerInactive] = useState(false);
  const partnerGone = user?.isDeleted || user?.deleted || partnerInactive;
  // A counter is answered only while the deal is open, on its newest counter,
  // and when the last word came from the other side (an agent answers for
  // its artist, so the artist's own counter is not theirs to answer).
  const canAnswerCounter = (() => {
    const d = counterOfferDeal;
    const msg = counterOfferMessage;
    if (!d || !msg || !['PENDING', 'NEGOTIATING'].includes(d.status)) return false;
    const newest = userMessages.findLast((m) => m.dealId === msg.dealId && isCounterOfferMessage(m));
    if (newest && newest.id !== msg.id) return false;
    const history = d.offerHistory || [];
    const last = history[history.length - 1];
    return !!last && last.offeredBy !== currentUser.id
      && (last.offeredBy !== d.venueId) !== isArtistSideForDeal(d, currentUser);
  })();
  // Whether the server takes a message from me to this member: the two are
  // connected, or a booking in progress ties them. The thread says which
  // (canMessage); being connected is the guess until it answers, and the
  // answer against a server that does not say yet.
  const isConnected = connectedUsers.has(user.id);
  const isConnectedRef = useRef(isConnected);
  isConnectedRef.current = isConnected;
  const [canMessage, setCanMessage] = useState(isConnected);
  // A booker chatting with an artist may tap Make an Offer: fetch the
  // artist's agents now so the "who is it for?" choice opens at once.
  useEffect(() => {
    if (isConnected && canMakeOffer()) prefetchOfferRoute(user);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConnected, user?.id, currentUser?.role]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const inputRef = useRef(null);
  const otherFileInputRef = useRef(null);
  // A profile switch on this mounted chat (it is keyed on the partner only):
  // the old pair's thread, older pages, cards and translations must not mix
  // into the new one, so reset while rendering.
  const pair = `${currentUser?.id}:${user?.id}`;
  const [pairShown, setPairShown] = useState(pair);
  if (pairShown !== pair) {
    setPairShown(pair);
    setUserMessages([]);
    setHasOlder(false);
    setDealStatuses({});
    setConnectionRequests({});
    setTranslations({});
    setFrozen(false);
    setPartnerInactive(false);
    setSelectedOffer(null);
    setShowOfferDetails(false);
    setShowCounterOfferDetails(false);
    setShowRepresentationDetails(false);
    setSelectedRepresentationRequest(null);
  }

  // Fetch full artist profile when agent selects an artist
  const handleSelectArtist = async (artist) => {
    console.log('[ChatScreen] handleSelectArtist called with artist:', artist);
    setLoadingArtistDocs(true);
    try {
      // Fetch full profile data with documents
      const artistProfileId = artist.profileId || artist.id || artist.id;
      console.log('[ChatScreen] Fetching profile for artistProfileId:', artistProfileId);
      const fullProfile = await apiService.getProfile(artistProfileId);
      console.log('[ChatScreen] Fetched full profile:', fullProfile);
      console.log('[ChatScreen] Profile documents:', fullProfile.documents);
      setSelectedArtistForDocs(fullProfile);
    } catch (error) {
      console.error('[ChatScreen] Error fetching artist profile:', error);
      // Fallback to basic artist data if fetch fails
      setSelectedArtistForDocs(artist);
    } finally {
      setLoadingArtistDocs(false);
    }
  };

  // Function to fetch messages (can be called externally)
  // isPoll: when true, skip loading spinner and only update state if messages actually changed
  const transformThreadMessage = (msg) => {
    // Older contract modification requests carry an English prefix in the text.
    const mod = readContractModification(msg);
    const legacyMod = mod.isMod && mod.text !== msg.text;
    return {
    id: msg.id,
    text: legacyMod ? mod.text : msg.text,
    timestamp: msg.createdAt,
    isMe: msg.from.id === currentUser.id,
    isSystem: msg.isSystemMessage || false,
    dealId: msg.dealId || null,
    deal: msg.deal || null,
    // Held-offer consent flags surfaced by the thread endpoint (promoter-only):
    // data.pendingVenueConfirmation / data.venueDeclined. See offerMessageMeta.js.
    data: legacyMod ? { ...(msg.data || {}), kind: 'contractModification' } : (msg.data || null),
    connectionRequestId: msg.connectionRequest ? (msg.connectionRequest.id || msg.connectionRequest) : null,
    documentAttachment: msg.documentAttachment || null
    };
  };

  // Translate a text message into the viewer's app language. Result is cached
  // in local state keyed by message id, so re-showing after "Show original"
  // never refetches. Toggling flips between original and cached translation.
  const handleTranslate = async (msgId, text) => {
    const existing = translations[msgId];
    // Already have a translation → just toggle visibility (no refetch).
    if (existing && existing.text != null) {
      setTranslations((prev) => ({
        ...prev,
        [msgId]: { ...prev[msgId], showing: !prev[msgId].showing }
      }));
      return;
    }
    if (existing && existing.loading) return; // in-flight guard

    setTranslations((prev) => ({ ...prev, [msgId]: { loading: true, showing: false, text: null } }));
    try {
      const res = await translateWithConsent(text, language, t, currentUser?.userId);
      setTranslations((prev) => ({
        ...prev,
        [msgId]: { loading: false, showing: true, text: res.translatedText }
      }));
    } catch (err) {
      // Feature off (no translation engine): hide the button for the rest of the session.
      if (err?.response?.status === 503) {
        setTranslateUnavailable(true);
      }
      setTranslations((prev) => {
        const next = { ...prev };
        delete next[msgId];
        return next;
      });
      if (err?.response?.status !== 503) {
        appAlert(t('chat.translateFailed'));
      }
    }
  };

  // Subtle "Translate" affordance rendered under a text bubble. Shows the
  // translated text (when toggled on) plus a muted link that cycles
  // Translate → Show original. Hidden entirely when the feature is
  // unavailable or the bubble has no translatable text.
  // Time under a text bubble; a faded "Sending…" while it is on its way, and
  // a retry when it did not go through.
  const renderSendState = (msg) => {
    if (msg.failed) {
      return (
        <button type="button" className="message-retry" onClick={() => retryMessage(msg)}>
          {t('chat.notSentRetry')}
        </button>
      );
    }
    if (msg.pending) return <span className="message-time">{t('chat.sending')}</span>;
    return <span className="message-time">{formatMessageTime(msg.timestamp)}</span>;
  };

  // A modification request is about the contract sent before it in this
  // thread (the request carries no deal id), so "View contract" opens that one.
  const renderContractModLabel = (msg) => {
    if (msg.data?.kind !== 'contractModification') return null;
    const sentAt = new Date(msg.timestamp);
    const contract = userMessages.findLast((m) => m.documentAttachment?.category === 'contracts'
      && m.documentAttachment.url && new Date(m.timestamp) <= sentAt);
    return (
      <p style={CONTRACT_MOD_LABEL_STYLE}>
        {t('chat.contractModificationRequest')}
        {contract && (
          <>
            {' \u00b7 '}
            <button
              type="button"
              onClick={() => setPdfViewerUrl(getFullUrl(contract.documentAttachment.url))}
              style={CONTRACT_MOD_LINK_STYLE}
            >
              {t('chat.viewContract')}
            </button>
          </>
        )}
      </p>
    );
  };

  const renderTranslateAffordance = (msg) => {
    if (translateUnavailable) return null;
    if (!msg.text || !msg.text.trim()) return null;
    const tr = translations[msg.id];
    const isLoading = !!(tr && tr.loading);
    const isShowing = !!(tr && tr.showing && tr.text != null);
    return (
      <>
        {isShowing && (
          <p style={TRANSLATED_TEXT_STYLE}>
            {tr.text}
          </p>
        )}
        <button
          type="button"
          disabled={isLoading}
          onClick={() => handleTranslate(msg.id, msg.text)}
          style={{ ...TRANSLATE_BUTTON_STYLE, cursor: isLoading ? 'default' : 'pointer' }}
        >
          {isLoading ? t('chat.translating') : isShowing ? t('chat.showOriginal') : t('chat.translate')}
        </button>
      </>
    );
  };

  // "Load earlier" pagination: prepend the page older than the oldest
  // loaded message, keeping the viewport anchored (no jump, no auto-scroll).
  const loadOlderMessages = async () => {
    const oldest = userMessages[0];
    if (loadingOlder || !oldest?.id) return;
    setLoadingOlder(true);
    try {
      const container = messagesContainerRef.current;
      const prevHeight = container ? container.scrollHeight : 0;
      const response = await apiService.getMessageThread(currentUser.id, user.id, { before: oldest.id });
      const older = (response.messages || []).map(transformThreadMessage);
      setHasOlder(!!response.hasMore);
      skipAutoScrollRef.current = true;
      setUserMessages(prev => [...older.filter(o => !prev.some(m => m.id === o.id)), ...prev]);
      setDealStatuses(prev => {
        const merged = { ...prev };
        for (const msg of (response.messages || [])) {
          if (msg.dealId && msg.deal && !merged[msg.dealId]) {
            merged[msg.dealId] = { status: msg.deal.status, declineReason: msg.deal.declineReason, deal: msg.deal };
          }
        }
        return merged;
      });
      requestAnimationFrame(() => {
        if (container) container.scrollTop += container.scrollHeight - prevHeight;
      });
    } catch (error) {
      console.error('Error loading older messages:', error);
    } finally {
      setLoadingOlder(false);
    }
  };

  // The pair whose thread is on screen: a failed refresh keeps it, a failed
  // first load of another pair must not show the previous one.
  const shownFor = useRef(null);
  // Only the latest load may touch the screen: an earlier one (the profile
  // switched meanwhile, or a slower refresh) lands late and is dropped.
  const fetchSeq = useRef(0);
  const fetchMessages = async (isPoll = false) => {
    if (!currentUser || !currentUser.id || !user || !user.id) {
      setLoading(false);
      return;
    }
    const pair = `${currentUser.id}:${user.id}`;
    const seq = ++fetchSeq.current;

    try {
      if (!isPoll) setLoading(true);
      const response = await apiService.getMessageThread(currentUser.id, user.id);
      if (seq !== fetchSeq.current) return;

      // Transform backend messages to match the format expected by the UI
      const transformedMessages = (response.messages || []).map(transformThreadMessage);
      setHasOlder(!!response.hasMore);
      setFrozen(!!response.frozen);
      setPartnerInactive(!!response.partnerInactive);
      setCanMessage(typeof response.canMessage === 'boolean' ? response.canMessage : isConnectedRef.current);

      // Backend now embeds the linked deal on each message, so we can
      // build dealStatuses from the same response — no second round-trip.
      const embeddedStatuses = {};
      for (const msg of (response.messages || [])) {
        if (msg.dealId && msg.deal && !embeddedStatuses[msg.dealId]) {
          embeddedStatuses[msg.dealId] = {
            status: msg.deal.status,
            declineReason: msg.deal.declineReason,
            declinedBy: msg.deal.declinedBy,
            deal: msg.deal,
          };
        }
      }

      // Update messages + deal statuses in the same render so chat cards
      // appear with their bottom-row CTAs already wired. React 18 batches
      // adjacent setStates so this resolves in a single commit.
      setUserMessages(prev => {
        // Keep older pages the user already loaded: everything before the
        // fresh page's oldest message survives a poll/refetch.
        const pageOldest = transformedMessages[0];
        const olderLoaded = pageOldest
          ? prev.filter(m => m.id && !transformedMessages.some(n => n.id === m.id)
              && new Date(m.timestamp) < new Date(pageOldest.timestamp))
          : [];
        // Messages still on their way (or failed) stay at the end until sent.
        // (one the server already returned — the realtime ping can beat the
        // send's own response — is dropped here, not shown twice)
        const unsent = prev.filter(m => (m.pending || m.failed) && !transformedMessages.some(n => n.isMe
          && n.text === m.text && new Date(n.timestamp) >= new Date(m.timestamp) - 60000));
        const next = [...olderLoaded, ...transformedMessages, ...unsent];
        if (prev.length === next.length) {
          const lastPrev = prev[prev.length - 1];
          const lastNew = next[next.length - 1];
          if (lastPrev?.timestamp === lastNew?.timestamp) return prev;
        }
        return next;
      });
      shownFor.current = pair;
      if (Object.keys(embeddedStatuses).length > 0) {
        setDealStatuses(embeddedStatuses);
      }

      // The thread response embeds each message's connectionRequest, so no
      // per-message fetch is needed. Attach a minimal `to` (the modal shows
      // "Awaiting response from {to.name}") from the two chat participants.
      const participants = { [currentUser.id]: currentUser, [user.id]: user };
      const requests = {};
      for (const msg of (response.messages || [])) {
        const cr = msg.connectionRequest;
        if (cr && cr.id && !requests[cr.id]) {
          requests[cr.id] = { ...cr, to: cr.to || participants[cr.toProfileId] || null };
        }
      }
      if (Object.keys(requests).length > 0) {
        setConnectionRequests(requests);
      }
    } catch (error) {
      if (seq !== fetchSeq.current) return;
      console.error('Error fetching messages:', error);
      // Refused (blocked, no longer allowed): the thread goes and so does the
      // message box. A network or server failure keeps what is on screen.
      if ([403, 404, 410].includes(error.response?.status)) {
        setUserMessages([]);
        setCanMessage(false);
        shownFor.current = null;
      } else if (!isPoll && shownFor.current !== pair) {
        setUserMessages([]);
      }
    } finally {
      if (!isPoll) setLoading(false);
    }
  };

  // Fetch messages when the chat pairing changes. Ids, not objects — the
  // AppContext poll republishes profile objects and would refetch the
  // whole thread every cycle.
  const connectionSeenRef = useRef(isConnected);
  useEffect(() => {
    connectionSeenRef.current = isConnectedRef.current;
    setCanMessage(isConnectedRef.current);
    fetchMessages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, user?.id]);

  // A connection made or removed while this chat is open changes who may
  // write: ask the thread again, quietly, instead of guessing from it — a
  // booking in progress keeps the line open without the connection.
  useEffect(() => {
    if (connectionSeenRef.current === isConnected) return;
    connectionSeenRef.current = isConnected;
    fetchMessages(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConnected]);

  // Arriving from a Bookings "Review" CTA: open the offer straight away, not
  // just the conversation. A negotiated deal opens its latest counter-offer
  // (the response actions live there); if that message is not in the loaded
  // page, leave the thread as is rather than opening the read-only original.
  // A fresh offer opens the offer details.
  useEffect(() => {
    if (!openDeal || loading) return;
    if (openDeal.status === 'NEGOTIATING') {
      const counterMsg = userMessages.findLast((m) => m.dealId === openDeal.id && isCounterOfferMessage(m));
      if (counterMsg) handleViewCounterOffer(counterMsg);
    } else {
      handleViewOffer(openDeal.id);
    }
    if (onOpenDealHandled) onOpenDealHandled();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDeal?.id, loading]);

  // Drop cached translations when the active chat OR the app language changes.
  // ChatScreen isn't remounted per chat, so without this the (msgId → text)
  // cache would leak entries across conversations and serve stale text in the
  // previous language after the user switches languages.
  useEffect(() => {
    setTranslations({});
  }, [user?.id, language]);

  // Realtime: subscribe to new messages on this chat thread.
  // The backend broadcasts on the same channel after every message create.
  useEffect(() => {
    if (!currentUser?.id || !user?.id) return;
    const unsubscribe = subscribeToChat(currentUser.id, user.id, () => {
      fetchMessages(true);
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, user?.id]);

  // Only a new last message moves the view: on the first load, for my own
  // send, or for a reader already near the bottom (one reading up in the
  // history stays where they are).
  const nearBottomRef = useRef(true);
  const lastSeenRef = useRef({ count: 0, lastId: null });
  const handleMessagesScroll = (e) => {
    const el = e.currentTarget;
    nearBottomRef.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 120;
  };
  useEffect(() => {
    const last = userMessages[userMessages.length - 1];
    const prev = lastSeenRef.current;
    lastSeenRef.current = { count: userMessages.length, lastId: last?.id || null };
    if (skipAutoScrollRef.current) {
      skipAutoScrollRef.current = false;
      return;
    }
    if (!last || last.id === prev.lastId || (prev.count && !nearBottomRef.current && !last.isMe)) return;
    scrollToBottom();
    inputRef.current?.focus();
  }, [userMessages]);

  // Fetch artist profile for contract modal when agent opens it.
  // Depend on stable ids (not the whole selectedOffer object) — otherwise
  // every message refetch churns this effect and bursts the rate limiter.
  useEffect(() => {
    const fetchArtistForContract = async () => {
      if (showAddContractModal && currentUser?.role === 'AGENT' && selectedOffer?.artist?.id) {
        try {
          const artistProfile = await apiService.getProfile(selectedOffer.artist.id);
          setSelectedArtistForDocs(artistProfile);
        } catch (error) {
          console.error('[ChatScreen] Error fetching artist profile for contract:', error);
        }
      }
    };
    fetchArtistForContract();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAddContractModal, currentUser?.role, selectedOffer?.artist?.id]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // The message box is only offered where the server takes a message, so a
  // "not connected" refusal means the connection, or the booking that tied
  // the two, ended while this chat was open. The standing notice takes the
  // box's place and says why (no pop-up repeating it on top); refresh.
  // Returns whether the error was that refusal.
  const refusedAsNotConnected = (error) => {
    if (!isNotConnected(error)) return false;
    setCanMessage(false);
    reloadProfileData();
    return true;
  };
  // A refusal no retry gets past: no longer connected, blocked by me (403
  // BLOCKED: frozen) or gone (404: deleted, deactivated, or they blocked me).
  // The standing notice in place of the message box says which, so no pop-up.
  // Returns whether it was one.
  const classifyRefusal = (error) => {
    if (refusedAsNotConnected(error)) return true;
    if (error?.response?.data?.code === 'BLOCKED') { setFrozen(true); return true; }
    if (error?.response?.status === 404) { setPartnerInactive(true); return true; }
    return false;
  };

  // Optimistic send: the message shows at once (faded until the server has
  // it), sends go out one after another so they keep their order, and a
  // failed one stays in the thread with a retry instead of vanishing.
  const sendQueueRef = useRef(Promise.resolve());
  // The sender is fixed when the message is written, so a profile switch
  // while it waits in the queue can't send it from the other profile.
  const deliverMessage = (localId, text) => {
    const fromId = currentUser.id;
    sendQueueRef.current = sendQueueRef.current.then(async () => {
      try {
        const saved = (await apiService.sendMessage(fromId, user.id, text))?.message;
        if (!saved) throw new Error('not sent'); // no message back is no proof it went
        setUserMessages(prev => prev.map(m => (m.id === localId
          ? { ...m, id: saved?.id || localId, timestamp: saved?.createdAt || m.timestamp, pending: false, failed: false }
          : m)));
        fetchMessages(true);
      } catch (error) {
        console.error('Error sending message:', error);
        // A retry can never get through: drop the bubble instead of offering one.
        if (classifyRefusal(error)) {
          setUserMessages(prev => prev.filter(m => m.id !== localId));
          return;
        }
        setUserMessages(prev => prev.map(m => (m.id === localId ? { ...m, pending: false, failed: true } : m)));
      }
    });
  };

  const handleSend = () => {
    const text = inputMessage.trim();
    if (!text) return;
    const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setUserMessages(prev => [...prev, {
      id: localId, text, timestamp: new Date().toISOString(), isMe: true, isSystem: false,
      dealId: null, deal: null, data: null, connectionRequestId: null, documentAttachment: null, pending: true,
    }]);
    setInputMessage('');
    deliverMessage(localId, text);
  };

  const retryMessage = (msg) => {
    setUserMessages(prev => prev.map(m => (m.id === msg.id ? { ...m, pending: true, failed: false } : m)));
    deliverMessage(msg.id, msg.text);
  };

  const handleKeyPress = (e) => {
    if (isSubmitEnter(e) && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleSendDocument = async (document, category) => {
    try {
      const documentMessage = {
        from: currentUser.id,
        to: user.id,
        text: `📎 ${document.title}`,
        isSystemMessage: false,
        // Whose library this doc came from. The backend auto-fills active
        // deals from a shared doc, and without this an agent's share would
        // fan out across their WHOLE roster (into other artists' bookings).
        onBehalfOfArtistId: currentUser.role === 'AGENT'
          ? (selectedArtistForDocs?.profileId || selectedArtistForDocs?.id || null)
          : currentUser.id,
        documentAttachment: {
          id: document.id,
          title: document.title,
          url: document.url,
          category: category
        }
      };
      await apiService.sendDocumentMessage(documentMessage);
      setShowDocumentPicker(false);
      await fetchMessages();
    } catch (error) {
      console.error('Error sending document:', error);
      if (classifyRefusal(error)) { setShowDocumentPicker(false); return; }
      appAlert(t('chat.failedToSendDocument'));
    }
  };

  // Ad-hoc file from device → upload → send as a chat-attachment
  // message. Unlike the categorized library sends above, this carries
  // no category, so the backend doesn't broadcast it into any deal's
  // sharedDocuments — it's a pure conversational attachment.
  const handleSendOtherFile = async (file) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      appAlert(t('chat.fileTooLarge'));
      return;
    }
    try {
      const uploaded = await apiService.uploadChatAttachment(file, currentUser.id);
      await apiService.sendDocumentMessage({
        from: currentUser.id,
        to: user.id,
        text: `📎 ${uploaded.originalName || file.name}`,
        isSystemMessage: false,
        documentAttachment: {
          id: uploaded.storagePath,
          title: uploaded.originalName || file.name,
          url: uploaded.fileUrl,
          category: 'attachment',
          contentType: uploaded.contentType,
        },
      });
      setShowDocumentPicker(false);
      await fetchMessages();
    } catch (error) {
      console.error('Error uploading chat attachment:', error);
      if (classifyRefusal(error)) { setShowDocumentPicker(false); return; }
      appAlert(serverErrorText(error, t, t('chat.failedToUploadFile')));
    }
  };

  const handleViewOffer = async (dealId) => {
    console.log('handleViewOffer called with dealId:', dealId);
    window.dispatchEvent(new CustomEvent('tora:beta-task', { detail: { code: 'T18' } }));
    try {
      const response = await apiService.getDeal(dealId, currentUser.id);
      const deal = response.deal || response;

      // If the deal has been countered, show the ORIGINAL offer values
      // (the original offer card is a snapshot of the first offer)
      const offerHistory = Array.isArray(deal.offerHistory) ? deal.offerHistory : [];
      const hasCounterOffers = offerHistory.length > 1;

      let displayedOffer = deal;
      if (hasCounterOffers) {
        const original = offerHistory[0];
        displayedOffer = {
          ...deal,
          currentFee: original.fee,
          currency: original.currency || deal.currency,
          additionalTerms: original.additionalTerms || null,
          notes: original.notes || null,
          isHistoricalView: true
        };
      }

      setSelectedOffer(displayedOffer);
      setShowOfferDetails(true);
    } catch (error) {
      console.error('Error fetching offer details:', error);
    }
  };

  const handleViewDeclineReason = async (dealId) => {
    try {
      const response = await apiService.getDeal(dealId, currentUser.id);
      const deal = response.deal || response;
      setDeclineReasonData(deal);
      setShowDeclineReasonModal(true);
    } catch (error) {
      console.error('Error fetching decline reason:', error);
    }
  };

  const handleAcceptOffer = async () => {
    if (busyRef.current || !selectedOffer) return;
    setActionBusy(true);
    try {
      await apiService.acceptDeal(selectedOffer.id, currentUser.id);
      setShowOfferDetails(false);
      setSelectedOffer(null);
      // Refresh messages to show updated status
      fetchMessages();
    } catch (error) {
      console.error('Error accepting offer:', error);
      // The verification gate opens its own screen: no "failed" on top of it.
      if (!isVerificationGate(error)) appAlert(serverErrorText(error, t, t('chat.failedToAcceptOffer')));
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeclineOffer = async () => {
    if (busyRef.current || !selectedOffer) return;

    if (!offerDeclineComment.trim()) {
      appAlert(t('chat.provideDeclineReason'));
      return;
    }

    setActionBusy(true);
    try {
      // Decline deal with reason - this will update the deal status
      await apiService.declineDeal(selectedOffer.id, currentUser.id, offerDeclineComment);

      setShowOfferDetails(false);
      setShowOfferDeclineComment(false);
      setOfferDeclineComment('');
      setSelectedOffer(null);
      // Refresh messages to show updated status
      fetchMessages();
    } catch (error) {
      console.error('Error declining offer:', error);
      // The verification gate opens its own screen: no "failed" on top of it.
      if (!isVerificationGate(error)) appAlert(serverErrorText(error, t, t('chat.failedToDeclineOffer')));
    } finally {
      setActionBusy(false);
    }
  };

  const handleOpenReview = () => {
    if (!selectedOffer) return;

    // Pre-fill review form with current offer values
    const latest = latestTerms(selectedOffer);
    const newReviewData = {
      fee: selectedOffer.currentFee ? String(roundAmount(selectedOffer.currentFee, selectedOffer.currency)) : '',
      currency: selectedOffer.currency || preferredCurrency || 'EUR',
      extras: latest.extras,
      depositDeadline: latest.depositDeadline,
      finalPaymentDeadline: latest.finalPaymentDeadline,
      notes: ''
    };
    setReviewData(newReviewData);
    // Close the card this was opened from. Every other handler here does the
    // same; this one left the offer details sitting on top of the review
    // screen, so the review had to be dug out from under it.
    setShowOfferDetails(false);
    setShowReviewModal(true);
  };

  // A history entry's set length; what the entry leaves out is the deal's.
  const entrySetLength = (e) => setLength({
    setStartTime: e.setStartTime ?? counterOfferDeal?.setStartTime,
    setEndTime: e.setEndTime ?? counterOfferDeal?.setEndTime,
    setDuration: e.setDuration ?? counterOfferDeal?.setDuration,
  });

  // Which fields did the latest counter change vs the previous offer?
  // Drives the yellow highlight in the counter-offer details modal.
  const isCounterChanged = (field) => {
    const history = counterOfferDeal?.offerHistory || [];
    if (history.length < 2) return false;
    const last = history[history.length - 1] || {};
    const prev = history[history.length - 2] || {};
    if (field === 'fee') return last.fee !== prev.fee || last.currency !== prev.currency;
    if (field === 'extras') {
      const norm = (e) => JSON.stringify(e.additionalTerms ?? e.extras ?? null);
      return norm(last) !== norm(prev);
    }
    // Counters omit untouched fields (null) — absence is not a change.
    if (last[field] === null || last[field] === undefined) return false;
    return JSON.stringify(last[field]) !== JSON.stringify(prev[field] ?? null);
  };
  const counterHighlight = (field) => (isCounterChanged(field) ? { color: '#FFC107' } : undefined);

  const handleViewCounterOffer = (msg) => {
    console.log('[ChatScreen] handleViewCounterOffer - message:', msg);
    console.log('[ChatScreen] dealId from message:', msg.dealId);

    if (!msg.dealId) {
      appAlert(t('chat.counterOfferOldVersion'));
      return;
    }

    // Full deal in the background: the details modal renders the complete
    // last offer entry (deadlines, performance, terms) from offerHistory.
    setCounterOfferDeal(null);
    apiService.getDeal(msg.dealId, currentUser.id)
      .then((resp) => setCounterOfferDeal(resp.deal || resp))
      .catch(() => setCounterOfferDeal({ offerHistory: [] })); // the modal still shows what the message carries

    // Parse the counter-offer message
    const messageText = msg.text;
    const lines = messageText.split('\n');
    const parsed = {
      dealId: msg.dealId,  // Extract dealId from the message object
      fee: '',
      currency: '',
      extras: {},
      notes: ''
    };

    let currentSection = '';

    lines.forEach(line => {
      if (line.startsWith('Fee:')) {
        // Match e.g. "Fee: 1,500 USD" or "Fee: 1,500.50 USD"
        const feeMatch = line.match(/Fee:\s*([\d,.]+)\s+(\w+)/);
        if (feeMatch) {
          parsed.fee = feeMatch[1];
          parsed.currency = feeMatch[2];
        }
      } else if (line.startsWith('Extras:')) {
        currentSection = 'extras';
      } else if (line.startsWith('Notes:')) {
        currentSection = 'notes';
        parsed.notes = line.replace('Notes:', '').trim();
      } else if (currentSection === 'extras' && line.trim().startsWith('•')) {
        const extraLine = line.replace('•', '').trim();
        const colonIndex = extraLine.indexOf(':');
        if (colonIndex > -1) {
          const key = extraLine.substring(0, colonIndex).trim();
          const value = extraLine.substring(colonIndex + 1).trim();
          // Convert "Travel In" -> "travelIn", "Travel Out" -> "travelOut", etc.
          const camelKey = key.split(' ').map((word, index) =>
            index === 0 ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
          ).join('');
          parsed.extras[camelKey] = value;
        } else {
          // Convert "Travel In" -> "travelIn", etc.
          const camelKey = extraLine.split(' ').map((word, index) =>
            index === 0 ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
          ).join('');
          parsed.extras[camelKey] = 'Included';
        }
      } else if (currentSection === 'notes' && line.trim()) {
        parsed.notes += '\n' + line.trim();
      }
    });

    setCounterOfferData(parsed);
    setCounterOfferMessage(msg);
    setShowCounterOfferDetails(true);
  };

  const handleAcceptCounterOffer = async () => {
    if (busyRef.current) return;
    if (!counterOfferData?.dealId) {
      appAlert(t('chat.dealInfoNotFound'));
      return;
    }

    setActionBusy(true);
    try {
      await apiService.acceptDeal(counterOfferData.dealId, currentUser.id);
      setShowCounterOfferDetails(false);
      fetchMessages();
    } catch (error) {
      console.error('Error accepting counter-offer:', error);
      // The verification gate opens its own screen: no "failed" on top of it.
      if (!isVerificationGate(error)) appAlert(serverErrorText(error, t, t('chat.failedToAcceptCounterOffer')));
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeclineCounterOffer = async () => {
    if (busyRef.current) return;
    if (!declineComment.trim()) {
      appAlert(t('chat.provideDeclineReason'));
      return;
    }
    if (!counterOfferData?.dealId) {
      appAlert(t('chat.dealInfoNotFound'));
      return;
    }

    setActionBusy(true);
    try {
      await apiService.declineDeal(counterOfferData.dealId, currentUser.id, declineComment);
      setShowCounterOfferDetails(false);
      setShowDeclineComment(false);
      setDeclineComment('');
      fetchMessages();
    } catch (error) {
      console.error('Error declining counter-offer:', error);
      // The verification gate opens its own screen: no "failed" on top of it.
      if (!isVerificationGate(error)) appAlert(serverErrorText(error, t, t('chat.failedToDeclineCounterOffer')));
    } finally {
      setActionBusy(false);
    }
  };

  const handleReviewCounterOffer = async () => {
    // Fetch the full deal so handleSubmitReview has selectedOffer.id available
    let deal;
    try {
      const response = await apiService.getDeal(counterOfferData.dealId, currentUser.id);
      deal = response.deal || response;
      setSelectedOffer(deal);
    } catch (error) {
      console.error('Error fetching deal for counter-offer review:', error);
      appAlert(t('chat.failedToLoadDealInfo'));
      return;
    }

    // Open review modal with the counter-offer pre-filled, payment deadlines
    // included: countering a counter used to drop them unless retyped.
    const latest = latestTerms(deal);
    setReviewData({
      // The deal holds the live terms (a counter can change its currency).
      fee: deal?.currentFee
        ? String(roundAmount(Number(deal.currentFee), deal.currency || counterOfferData.currency))
        : counterOfferData.fee.replace(/,/g, ''),
      currency: deal?.currency || counterOfferData.currency,
      extras: counterOfferData.extras,
      depositDeadline: latest.depositDeadline,
      finalPaymentDeadline: latest.finalPaymentDeadline,
      notes: ''
    });
    setShowCounterOfferDetails(false);
    setShowReviewModal(true);
  };

  // Representation request handlers
  const handleViewRepresentation = (requestId) => {
    const request = connectionRequests[requestId];
    if (request) {
      setSelectedRepresentationRequest(request);
      setShowRepresentationDetails(true);
    }
  };

  const handleAcceptRepresentation = async () => {
    if (busyRef.current || !selectedRepresentationRequest) return;
    setActionBusy(true);
    try {
      await apiService.acceptRepresentationRequest(selectedRepresentationRequest.id);

      // A completion this member caused, so it is raised right here rather
      // than noticed later from a list.
      celebrateMoment(MOMENT.REPRESENTATION, { name: user?.name || '' });

      setShowRepresentationDetails(false);
      setSelectedRepresentationRequest(null);

      await fetchMessages();

      const updatedRequest = await apiService.getConnectionRequest(selectedRepresentationRequest.id);
      setConnectionRequests(prev => ({
        ...prev,
        [selectedRepresentationRequest.id]: updatedRequest
      }));

      await reloadProfileData();
    } catch (error) {
      console.error('Error accepting representation request:', error);
      appAlert(serverErrorText(error, t, t('chat.failedToAcceptRepresentation'), { self: currentUser?.role === 'AGENT' }));
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeclineRepresentation = async () => {
    if (busyRef.current || !selectedRepresentationRequest) return;
    setActionBusy(true);
    try {
      await apiService.declineRepresentationRequest(selectedRepresentationRequest.id);

      setShowRepresentationDetails(false);
      setSelectedRepresentationRequest(null);

      await fetchMessages();

      const updatedRequest = await apiService.getConnectionRequest(selectedRepresentationRequest.id);
      setConnectionRequests(prev => ({
        ...prev,
        [selectedRepresentationRequest.id]: updatedRequest
      }));
    } catch (error) {
      console.error('Error declining representation request:', error);
      appAlert(serverErrorText(error, t, t('chat.failedToDeclineRepresentation')));
    } finally {
      setActionBusy(false);
    }
  };

  const handleSubmitReview = async () => {
    if (busyRef.current) return;

    const dealId = selectedOffer?.id || counterOfferData?.dealId;
    if (!dealId) {
      appAlert(t('chat.dealInfoNotFoundRetry'));
      return;
    }

    // Rounded first: 0.3 yen is no fee.
    const feeValue = readAmount(reviewData.fee, reviewData.currency);
    if (!(feeValue > 0)) {
      appAlert(t('chat.enterValidFee'));
      return;
    }

    setActionBusy(true);
    try {
      const extras = {};
      if (reviewData.extras && Object.keys(reviewData.extras).length > 0) {
        Object.entries(reviewData.extras).forEach(([key, value]) => {
          if (value) extras[key] = value;
        });
      }

      await apiService.counterDeal(dealId, {
        profileId: currentUser.id,
        fee: feeValue,
        currency: reviewData.currency,
        additionalTerms: Object.keys(extras).length > 0 ? JSON.stringify(extras) : null,
        depositDeadline: reviewData.depositDeadline || null,
        finalPaymentDeadline: reviewData.finalPaymentDeadline || null,
        notes: reviewData.notes || null
      });

      setShowReviewModal(false);
      setShowOfferDetails(false);
      setReviewData({ fee: '', currency: preferredCurrency || 'EUR', extras: {}, depositDeadline: '', finalPaymentDeadline: '', notes: '' });

      fetchMessages();
    } catch (error) {
      console.error('Error submitting counter-offer:', error);
      appAlert(serverErrorText(error, t, t('chat.failedToSubmitCounterOffer')));
    } finally {
      setActionBusy(false);
    }
  };

  const getInitial = (name) => {
    return name ? name.charAt(0).toUpperCase() : 'U';
  };


  const formatMessageTime = (timestamp) => {
    return new Date(timestamp).toLocaleTimeString(t('dateFormat.locale'), { 
      hour: 'numeric', 
      minute: '2-digit' 
    });
  };

  const shouldShowDateSeparator = (currentMsg, prevMsg) => {
    if (!prevMsg) return true;
    const currentDate = new Date(currentMsg.timestamp).toDateString();
    const prevDate = new Date(prevMsg.timestamp).toDateString();
    return currentDate !== prevDate;
  };

  const formatDateSeparator = (timestamp) => {
    const msgDate = new Date(timestamp);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    if (msgDate.toDateString() === today.toDateString()) {
      return t('messages.today');
    } else if (msgDate.toDateString() === yesterday.toDateString()) {
      return t('messages.yesterday');
    } else {
      // The locale orders it (ja: 10月15日木曜日, en: Thursday, October 15).
      return msgDate.toLocaleDateString(t('dateFormat.locale'), { weekday: 'long', month: 'long', day: 'numeric' });
    }
  };

  // Check if current user can make offers to the chat partner
  // Only Venue/Promoter can initiate booking offers to Artist/Agent
  const canMakeOffer = () => {
    if (!currentUser || !user) return false;

    const myRole = currentUser.role;
    const theirRole = user.role;

    // Only Venues and Promoters can make booking offers to Artists and Agents
    if ((myRole === 'VENUE' || myRole === 'PROMOTER') && (theirRole === 'ARTIST' || theirRole === 'AGENT')) {
      return true;
    }

    return false;
  };

  // Filter messages to show workflow stages instead of all messages
  // For each dealId, only show the latest stage (contract > acceptance > offer)
  const getFilteredMessages = () => {
    // Group messages by dealId
    const dealMessages = {};
    const nonDealMessages = [];

    console.log('🔍 ChatScreen: Filtering messages, total:', userMessages.length);

    userMessages.forEach(msg => {
      if (msg.dealId) {
        if (!dealMessages[msg.dealId]) {
          dealMessages[msg.dealId] = [];
        }
        dealMessages[msg.dealId].push(msg);
        console.log('  Deal message:', {
          dealId: msg.dealId,
          text: msg.text?.substring(0, 50),
          hasDoc: !!msg.documentAttachment,
          docCategory: msg.documentAttachment?.category
        });
      } else {
        nonDealMessages.push(msg);
      }
    });

    // For each deal, determine which messages to show
    // - Always show the original offer + all counter-offers (negotiation history)
    // - Plus the latest workflow stage (withdrawal > contract > acceptance) if it exists
    const filteredDealMessages = [];
    Object.keys(dealMessages).forEach(dealId => {
      const messages = dealMessages[dealId];
      console.log(`  📋 Deal ${dealId}: ${messages.length} messages`);

      const offerMsg = messages.find(isNewOfferText);
      const counterOfferMsgs = messages.filter(isCounterOfferMessage);

      // Always show the original offer (so the negotiation start is visible)
      if (offerMsg) {
        filteredDealMessages.push(offerMsg);
      }

      // Always show all counter offers (each one is a separate moment in negotiation)
      counterOfferMsgs.forEach(m => filteredDealMessages.push(m));

      // Document share + skip + payment events — each is its own card in the
      // chat history. Renderer recognises them by text prefix.
      messages.forEach(m => {
        if (!m.text) return;
        const isShare = m.documentAttachment && BROADCAST_DOC_CATEGORY_KEYS.includes(m.documentAttachment.category);
        const isSkip = m.text.includes('marked Press Kit as not needed') || m.text.includes('marked Technical Rider as not needed') || m.text.includes('marked Hospitality Rider as not needed');
        const isPayment = m.text.startsWith('💰');
        if (isShare || isSkip || isPayment) {
          filteredDealMessages.push(m);
        }
      });

      // Walk the deal's messages in chronological order. Contract messages
      // are kept; subsequent signature/withdrawal events are folded into the
      // most recent contract card so the card itself reflects current state.
      const sortedMsgs = [...messages].sort(
        (a, b) => new Date(a.timestamp || a.createdAt) - new Date(b.timestamp || b.createdAt)
      );
      const contractCardsByDeal = [];
      // Ids already emitted above (offer, counters, shares, skips, payments).
      // Folded events (withdrawal / signature) are added as they're consumed,
      // so the catch-all below re-emits neither.
      const seen = new Set(filteredDealMessages.map((m) => m.id));
      sortedMsgs.forEach((m) => {
        const isContract = (m.documentAttachment && m.documentAttachment.category === 'contracts')
          || (m.text && (m.text.includes('Contract sent') || m.text.includes('sent and signed a contract')));
        const isWithdrawal = m.text && m.text.includes('withdrawn the contract');
        const isFullySigned = m.text && (m.text.includes('Contract fully signed') || m.text.includes('fully signed'));
        const isPartialSigned = m.text && !isFullySigned && m.text.includes('signed the contract');
        const isAccept = isAcceptText(m);
        const isDecline = isDeclineText(m);

        if (isContract) {
          const card = { ...m, _withdrawn: false, _signedByOne: false, _fullySigned: false };
          contractCardsByDeal.push(card);
          filteredDealMessages.push(card);
          seen.add(m.id);
        } else if (isWithdrawal) {
          seen.add(m.id);
          const lastActive = [...contractCardsByDeal].reverse().find((c) => !c._withdrawn);
          if (lastActive) {
            lastActive._withdrawn = true;
            lastActive._withdrawnAt = m.timestamp || m.createdAt;
            lastActive._withdrawnBy = m.fromProfileId;
          }
        } else if (isFullySigned) {
          seen.add(m.id);
          const lastActive = [...contractCardsByDeal].reverse().find((c) => !c._withdrawn);
          if (lastActive) {
            lastActive._fullySigned = true;
            lastActive._fullySignedAt = m.timestamp || m.createdAt;
          }
        } else if (isPartialSigned) {
          seen.add(m.id);
          const lastActive = [...contractCardsByDeal].reverse().find((c) => !c._withdrawn && !c._fullySigned);
          if (lastActive) {
            lastActive._signedByOne = true;
            lastActive._partialSignedAt = m.timestamp || m.createdAt;
            lastActive._partialSignedBy = m.fromProfileId;
          }
        } else if (isAccept || isDecline) {
          filteredDealMessages.push(m);
          seen.add(m.id);
        } else if (!seen.has(m.id)) {
          // Anything else the rules above didn't claim. This used to be an
          // allowlist: a deal message matching none of the known English
          // phrases was dropped from the thread while still showing in the
          // conversation preview — which is exactly what happened to
          // "Booking cancelled". New system messages should appear by
          // default and be styled by the renderer, not disappear silently.
          filteredDealMessages.push(m);
        }
      });
    });

    // Combine and sort by timestamp
    const allMessages = [...nonDealMessages, ...filteredDealMessages];
    allMessages.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

    console.log('🔍 Final filtered messages:', allMessages.length);

    return allMessages;
  };

  const filteredMessages = getFilteredMessages();

  return (
    <div className="chat-screen active">
      <div className="chat-header">
        <button className="back-btn" onClick={onClose}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <path d="M15 18L9 12L15 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </button>
        <div
          className="chat-user-info"
          onClick={() => {
            if (!partnerGone && onOpenProfile) {
              onOpenProfile(user);
            }
          }}
          style={{ cursor: partnerGone ? 'default' : 'pointer' }}
        >
          <div className={`chat-avatar ${partnerGone ? 'avatar-deleted' : getAvatarClass(user.role)}`}>
            {user.avatar ? (
              <img src={user.avatar} alt={user.name} />
            ) : (
              getInitial(user.name)
            )}
          </div>
          <div className="chat-user-details">
            <h3 style={{ color: partnerGone ? '#888' : 'inherit' }}>{user.name}</h3>
            <span className="chat-role" style={{ color: partnerGone ? '#888' : 'inherit' }}>{profileRoleLabel(user, t)}</span>
            <span className="chat-location">{user.location}</span>
          </div>
        </div>
        {/* Report + block (App Review 1.2); blocking closes the thread. After a
            block (frozen) or when the partner is out of reach, Report stays:
            abuse must remain reportable, nothing else is offered. */}
        {!user?.isDeleted && !user?.deleted && (
          <SafetyMenu profile={user} className="chat-header-menu" onBlocked={onClose} reportOnly={frozen || partnerGone} />
        )}
      </div>

      {/* Banner for deleted profiles */}
      {partnerGone && (
        <div className="chat-deleted-banner">
          <span>{t('chat.profileNoLongerActive')}</span>
        </div>
      )}

      <div className="chat-messages" ref={messagesContainerRef} onScroll={handleMessagesScroll}>
        {hasOlder && (
          <button
            type="button"
            onClick={loadOlderMessages}
            disabled={loadingOlder}
            className="mx-auto mb-4 block px-4 py-2 rounded-full border border-white/15 bg-[#0c0c11] text-xs
                       uppercase tracking-[0.12em] text-white/60 font-tech cursor-pointer hover:text-white
                       hover:border-white/30 transition-colors disabled:opacity-50"
          >
            {loadingOlder ? t('chat.loading') : t('chat.loadEarlierMessages')}
          </button>
        )}
        {filteredMessages.length === 0 && (
          <div className="chat-empty">
            {loading ? <p>{t('chat.loading')}</p> : (<>
            {/* Offers are one-directional (venues/promoters send them), so an
                artist opening an empty chat with a venue is told to pitch. */}
            {['ARTIST', 'AGENT'].includes(currentUser?.role) && ['VENUE', 'PROMOTER'].includes(user?.role) ? (
              <>
                <p>{t('pitch.emptyTitle')} {user.name}</p>
                <span>{user.role === 'VENUE' ? t('pitch.hintVenue') : t('pitch.hintPromoter')}</span>
              </>
            ) : (
              <>
                <p>{t('messages.startConversationWith')} {user.name}</p>
                <span>{t('messages.sendMessageToBegin')}</span>
              </>
            )}
            </>)}
          </div>
        )}
        {filteredMessages.map((msg, index) => (
          <React.Fragment key={index}>
            {shouldShowDateSeparator(msg, filteredMessages[index - 1]) && (
              <div className="date-separator">
                <span>{formatDateSeparator(msg.timestamp)}</span>
              </div>
            )}
            {isCounterOfferMessage(msg) ? (
              <div className={`message-with-timestamp ${msg.isMe ? "card-sent" : "card-received"}`}>
                <div className="offer-card-message">
                  <div className="offer-card-content">
                    <div className="offer-card-icon counter-offer-icon">
                      <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="17 1 21 5 17 9"></polyline>
                        <path d="M3 11V9a4 4 0 0 1 4-4h14"></path>
                        <polyline points="7 23 3 19 7 15"></polyline>
                        <path d="M21 13v2a4 4 0 0 1-4 4H3"></path>
                      </svg>
                    </div>
                    <div className="offer-card-text">
                      <p className="offer-card-name">{msg.isMe ? t('chat.you') : user.name}</p>
                      <p className="offer-card-action">
                        {t('chat.counterOffered')}{msg.deal?.eventName ? ` · ${msg.deal.eventName}` : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    className="btn btn-outline btn-view-offer"
                    onClick={() => handleViewCounterOffer(msg)}
                  >
                    {t('chat.viewDetails')}
                  </button>
                </div>
                <span className="message-timestamp">{formatMessageTime(msg.timestamp)}</span>
              </div>
            ) : msg.isSystem && msg.connectionRequestId ? (
              (() => {
                const request = connectionRequests[msg.connectionRequestId];
                if (!request) return null;

                const isAccepted = request.status === 'ACCEPTED';
                const isDeclined = request.status === 'REJECTED';
                const isPending = request.status === 'PENDING';
                const isRepresentationRequest = request.type === 'REPRESENTATION_REQUEST';
                const displayName = msg.isMe ? t('chat.you') : user.name;

                // Check if the current user is the recipient (not the sender)
                const isRecipient = !msg.isMe;

                // Extract the custom message from the system message text
                const customMessage = request.message || '';

                return (
                  <div className={`message-with-timestamp ${msg.isMe ? "card-sent" : "card-received"}`}>
                    <div className="offer-card-message">
                      <div className="offer-card-content">
                        <div className={`offer-card-icon ${isDeclined ? 'declined-offer-icon' : isAccepted ? 'accepted-offer-icon' : ''}`}>
                          {isDeclined ? (
                            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <circle cx="12" cy="12" r="10"></circle>
                              <line x1="15" y1="9" x2="9" y2="15"></line>
                              <line x1="9" y1="9" x2="15" y2="15"></line>
                            </svg>
                          ) : isAccepted ? (
                            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <circle cx="12" cy="12" r="10"></circle>
                              <polyline points="9 12 11 14 15 10"></polyline>
                            </svg>
                          ) : (
                            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
                              <circle cx="9" cy="7" r="4"></circle>
                              <path d="M23 21v-2a4 4 0 0 0-3-3.87"></path>
                              <path d="M16 3.13a4 4 0 0 1 0 7.75"></path>
                            </svg>
                          )}
                        </div>
                        <div className="offer-card-text">
                          <p className="offer-card-name">{displayName}</p>
                          <p className="offer-card-action">
                            {isDeclined ? t('chat.declinedRepresentation') : isAccepted ? t('chat.acceptedRepresentation') : t('chat.sentRepresentationRequest')}
                          </p>
                        </div>
                      </div>
                      <button
                        className="btn btn-outline btn-view-offer"
                        onClick={() => handleViewRepresentation(msg.connectionRequestId)}
                      >
                        {t('roster.view')}
                      </button>
                    </div>
                    <span className="message-timestamp">{formatMessageTime(msg.timestamp)}</span>
                  </div>
                );
              })()
            ) : msg.documentAttachment && msg.documentAttachment.category === 'verificationVouch' ? (
              // An artist confirming an agency is a fact about the two of
              // them, so it stays in their thread rather than living only as
              // a notification that scrolls away.
              (() => {
                const v = msg.documentAttachment;
                return (
                  <div className={`message-with-timestamp ${msg.isMe ? 'card-sent' : 'card-received'}`}>
                    <div className="offer-card-message">
                      <div className="offer-card-content">
                        <div className="offer-card-icon accepted-offer-icon">
                          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="12" r="10"></circle>
                            <polyline points="9 12 11 14 15 10"></polyline>
                          </svg>
                        </div>
                        <div className="offer-card-text">
                          <p className="offer-card-name">{v.agentName}</p>
                          <p className="offer-card-action">
                            {msg.isMe
                              ? t('verify.vouchCardYouConfirmed', { name: v.agentName })
                              : t('verify.vouchCardConfirmedYou', { name: v.artistName })}
                          </p>
                        </div>
                      </div>
                    </div>
                    <span className="message-timestamp">{formatMessageTime(msg.timestamp)}</span>
                  </div>
                );
              })()
            ) : msg.documentAttachment && msg.documentAttachment.category === 'tourInvite' ? (
              // Invitation to make an offer on a tour. Same card idiom as an
              // offer, so it reads as something to act on rather than as a
              // line of chat — and it carries the way to the tour itself.
              (() => {
                const invite = msg.documentAttachment;
                const fmt = (d) => new Date(d).toLocaleDateString(t('dateFormat.locale'), {
                  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
                });
                return (
                  <div className={`message-with-timestamp ${msg.isMe ? 'card-sent' : 'card-received'}`}>
                    <div className="offer-card-message">
                      <div className="offer-card-content">
                        <div className="offer-card-icon">
                          <PlaneIcon />
                        </div>
                        <div className="offer-card-text">
                          <p className="offer-card-name">
                            {t('tour.tourTitle', { location: invite.destination })}
                          </p>
                          <p className="offer-card-action">
                            {msg.isMe ? t('chat.youInvitedToOffer') : t('chat.invitedYouToOffer')}
                          </p>
                          {invite.startDate && invite.endDate && (
                            <p className="offer-card-action text-white/40">
                              {fmt(invite.startDate)} – {fmt(invite.endDate)}
                            </p>
                          )}
                        </div>
                      </div>
                      <button
                        className="btn btn-outline btn-view-offer"
                        onClick={() => window.dispatchEvent(
                          new CustomEvent('tora:navigate-tab', { detail: { tab: 'tour' } })
                        )}
                      >
                        {t('chat.viewTour')}
                      </button>
                    </div>
                    <span className="message-timestamp">{formatMessageTime(msg.timestamp)}</span>
                  </div>
                );
              })()
            ) : msg.documentAttachment && msg.documentAttachment.category === 'contracts' && msg.dealId ? (
              // Contract workflow card. If the contract was later withdrawn,
              // we render the same card in a muted "withdrawn" state with
              // the action buttons removed.
              (() => {
                const cachedDealForDocs = dealStatuses[msg.dealId]?.deal;
                const pendingDocCategories = msg._fullySigned && cachedDealForDocs && isArtistSideForDeal(cachedDealForDocs, currentUser)
                  ? DOC_CATEGORY_KEYS.filter((k) => {
                      const entry = cachedDealForDocs.sharedDocuments?.[k];
                      return !entry?.documentId && !entry?.skipped;
                    })
                  : [];
                const showDocActions = pendingDocCategories.length > 0;
                return (
              <div className={`message-with-timestamp ${msg.isMe ? "card-sent" : "card-received"}`}>
                <div
                  className="offer-card-message"
                  style={{
                    ...(msg._withdrawn ? { opacity: 0.75 } : {}),
                    ...(showDocActions ? { flexDirection: 'column', alignItems: 'stretch' } : {}),
                  }}
                >
                  <div style={showDocActions ? { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', width: '100%' } : { display: 'contents' }}>
                  <div className="offer-card-content" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <div style={{ display: 'flex', alignItems: 'center', marginBottom: '6px', gap: '12px' }}>
                      <div
                        className="offer-card-icon"
                        style={{
                          color: msg._withdrawn ? 'rgba(255,193,7,1)' : 'rgba(138, 43, 226, 1)',
                        }}
                      >
                        {msg._withdrawn ? (
                          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                          </svg>
                        ) : (
                          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                            <polyline points="14 2 14 8 20 8"></polyline>
                            <line x1="16" y1="13" x2="8" y2="13"></line>
                            <line x1="16" y1="17" x2="8" y2="17"></line>
                            <polyline points="10 9 9 9 8 9"></polyline>
                          </svg>
                        )}
                      </div>
                      <div className="offer-card-text">
                        <p className="offer-card-name">{msg.isMe ? t('chat.you') : user.name}</p>
                        <p className="offer-card-action">
                          {msg._withdrawn ? t('chat.sentContractWithdrawn')
                            : msg._fullySigned ? t('chat.contractFullySigned')
                            : msg._signedByOne ? t('chat.contractSignedWaiting')
                            : t('chat.sentContract')}
                          {msg.deal?.eventName ? ` · ${msg.deal.eventName}` : ''}
                        </p>
                      </div>
                    </div>
                    {!msg._withdrawn && !msg._fullySigned && !msg._signedByOne && !msg.isMe && (
                      <div style={{ display: 'flex', gap: '6px', width: '100%' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setPdfViewerUrl(getFullUrl(msg.documentAttachment.url));
                            // Defer trackContractView until PdfViewer fires
                            // onLoaded — closing before load shouldn't count.
                            setPdfViewerTrackDealId(msg.dealId || null);
                            if (msg.dealId) {
                              setLocallyViewedDealIds((prev) => {
                                if (prev.has(msg.dealId)) return prev;
                                const next = new Set(prev);
                                next.add(msg.dealId);
                                return next;
                              });
                            }
                          }}
                          className="btn btn-outline btn-card-action"
                          style={{ flex: 1 }}
                        >
                          {t('chat.open')}
                        </button>
                        <button
                          className="btn btn-primary btn-card-action"
                          style={{ flex: 1 }}
                          onClick={() => openSignModal(msg)}
                        >
                          {t('chat.sign')}
                        </button>
                        <button
                          className="btn btn-outline btn-card-action"
                          style={{
                            flex: 1,
                            borderColor: 'rgba(255,193,7,0.5)',
                            color: 'rgba(255,193,7,1)'
                          }}
                          onClick={async () => {
                            const comment = prompt(t('chat.modificationPromptDetails'));
                            if (comment && comment.trim()) {
                              try {
                                // Sent as the raw comment + a structured kind; each
                                // reader sees the label in their own language.
                                const saved = (await apiService.sendMessage(currentUser.id, user.id, comment.trim(), null, 'contractModification'))?.message;
                                if (!saved) throw new Error(t('chat.failedToSendModificationRequest'));
                                appAlert(t('chat.modificationRequestSentTo', { name: user.name }));
                                // Refresh messages to show the new request
                                await fetchMessages();
                              } catch (err) {
                                if (!classifyRefusal(err)) appAlert(serverErrorText(err, t, t('chat.failedToSendModificationRequest')));
                              }
                            }
                          }}
                        >
                          {t('chat.editContract')}
                        </button>
                      </div>
                    )}
                  </div>
                  {!msg._withdrawn && msg.isMe && (
                    <button
                      type="button"
                      onClick={() => setPdfViewerUrl(getFullUrl(msg.documentAttachment.url))}
                      className="btn btn-outline btn-view-offer"
                    >
                      {t('chat.viewContract')}
                    </button>
                  )}
                  {(msg._fullySigned || msg._signedByOne) && !msg.isMe && (
                    <button
                      type="button"
                      onClick={() => setPdfViewerUrl(getFullUrl(msg.documentAttachment.url))}
                      className="btn btn-outline btn-view-offer"
                    >
                      {t('chat.viewContract')}
                    </button>
                  )}
                  </div>
                  {showDocActions && (
                    <div style={{
                      display: 'flex',
                      gap: '8px',
                      alignItems: 'center',
                      justifyContent: 'flex-end',
                      marginTop: '10px',
                      paddingTop: '10px',
                      borderTop: '1px solid rgba(255,255,255,0.08)',
                    }}>
                      <span style={{ fontSize: '11px', color: 'rgba(255,255,255,0.4)', marginRight: 'auto' }}>
                        {t('chat.documentsPending')}
                      </span>
                      <button
                        className="btn btn-skip"
                        onClick={async () => {
                          const list = pendingDocCategories.map((k) => catLabel(k, t)).join(', ');
                          if (!(await appConfirm(t('chat.skipDocsConfirm', { list })))) return;
                          try {
                            for (const cat of pendingDocCategories) {
                              // eslint-disable-next-line no-await-in-loop
                              await apiService.skipDocument(msg.dealId, currentUser.id, cat);
                            }
                            await fetchMessages();
                          } catch (err) {
                            appAlert(serverErrorText(err, t, t('chat.failedToSkipDocuments')));
                          }
                        }}
                      >
                        {t('chat.skip')}
                      </button>
                      <button
                        className="btn btn-primary btn-card-action"
                        onClick={() => setShareDocsDeal(cachedDealForDocs)}
                      >
                        {t('chat.shareDocuments')}
                      </button>
                    </div>
                  )}
                </div>
                <span className="message-timestamp">{formatMessageTime(msg.timestamp)}</span>
              </div>
                );
              })()
            ) : msg.documentAttachment && BROADCAST_DOC_CATEGORY_KEYS.includes(msg.documentAttachment.category) ? (
              (() => {
                return (
                  <div className={`message-with-timestamp ${msg.isMe ? "card-sent" : "card-received"}`}>
                    <div className="offer-card-message">
                      <div className="offer-card-content">
                        <div className="offer-card-icon" style={{ color: 'rgba(255,255,255,0.55)' }}>
                          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path>
                          </svg>
                        </div>
                        <div className="offer-card-text">
                          <p className="offer-card-name">{msg.isMe ? t('chat.you') : user.name}</p>
                          <p className="offer-card-action">{t('chat.sharedDoc', { label: catLabel(msg.documentAttachment.category, t) })}{msg.documentAttachment.title ? ` · ${msg.documentAttachment.title}` : ''}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPdfViewerUrl(getFullUrl(msg.documentAttachment.url))}
                        className="btn btn-outline btn-card-action"
                      >
                        {t('chat.open')}
                      </button>
                    </div>
                    <span className="message-timestamp">{formatMessageTime(msg.timestamp)}</span>
                  </div>
                );
              })()
            ) : msg.isSystem && msg.dealId && msg.text && (msg.text.includes('marked Press Kit as not needed') || msg.text.includes('marked Technical Rider as not needed') || msg.text.includes('marked Hospitality Rider as not needed')) ? (
              (() => {
                const which = msg.text.includes('Press Kit') ? t('chat.pressKit') : msg.text.includes('Technical Rider') ? t('chat.technicalRider') : t('chat.hospitalityRider');
                return (
                  <div className={`message-with-timestamp ${msg.isMe ? "card-sent" : "card-received"}`}>
                    <div className="offer-card-message">
                      <div className="offer-card-content">
                        <div className="offer-card-icon" style={{ color: 'rgba(255,255,255,0.35)' }}>
                          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="5" y1="12" x2="19" y2="12"></line>
                          </svg>
                        </div>
                        <div className="offer-card-text">
                          <p className="offer-card-name">{msg.isMe ? t('chat.you') : user.name}</p>
                          <p className="offer-card-action">{t('chat.skippedDocForBooking', { label: which })}</p>
                        </div>
                      </div>
                    </div>
                    <span className="message-timestamp">{formatMessageTime(msg.timestamp)}</span>
                  </div>
                );
              })()
            ) : msg.isSystem && msg.dealId && msg.text && msg.text.startsWith('💰') ? (
              (() => {
                const isFull = msg.text.includes('Full payment');
                // The stored text is English; rebuild the amounts line in the viewer's language.
                const deposits = /Total deposits to date: (\S+) (\w+)(?: of (\S+))?/.exec(msg.text);
                const full = /Amount: (\S+) (\w+)/.exec(msg.text);
                const amountsLine = deposits
                  ? (deposits[3]
                    ? t('chat.depositsToDateOf', { paid: deposits[1], total: deposits[3], currency: deposits[2] })
                    : t('chat.depositsToDate', { paid: deposits[1], currency: deposits[2] }))
                  : full ? `${full[1]} ${full[2]}` : null;
                return (
                  <div className={`message-with-timestamp ${msg.isMe ? "card-sent" : "card-received"}`}>
                    <div className="offer-card-message">
                      <div className="offer-card-content">
                        <div className="offer-card-icon" style={{ color: '#43E97B' }}>
                          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="12" y1="1" x2="12" y2="23"></line>
                            <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>
                          </svg>
                        </div>
                        <div className="offer-card-text">
                          <p className="offer-card-name">{msg.isMe ? t('chat.you') : user.name}</p>
                          <p className="offer-card-action">{isFull ? t('chat.recordedFullPayment') : t('chat.recordedDepositPayment')}</p>
                          <p style={{ margin: '3px 0 0', fontSize: '10px', color: 'rgba(255,255,255,0.45)' }}>{amountsLine || msg.previewText || (msg.text.split('\n').pop() || '')}</p>
                        </div>
                      </div>
                      {msg.documentAttachment?.category === 'paymentProof' && (
                        <button type="button" onClick={() => openAttachment(msg.documentAttachment)} className="btn btn-outline btn-card-action">
                          {t('bookings.viewProof')}
                        </button>
                      )}
                    </div>
                    <span className="message-timestamp">{formatMessageTime(msg.timestamp)}</span>
                  </div>
                );
              })()
            ) : msg.isSystem && msg.dealId && msg.data?.lifecycle ? (
              // How a booking ended. Same card shape as the offer/accept/
              // decline cards it sits between — recognised by a structured
              // flag rather than by its wording, so it reads the same in
              // every language and can't be lost to a phrasing change.
              (() => {
                const kind = msg.data.lifecycle;
                const displayName = msg.isMe ? t('chat.you') : user.name;
                const iconClass = kind === 'cancelled'
                  ? 'declined-offer-icon'
                  : kind === 'completed' ? 'accepted-offer-icon' : '';
                const action = kind === 'cancelled'
                  ? t('chat.cancelledBooking')
                  : kind === 'completed'
                    ? t('chat.completedBooking')
                    : msg.data.settlementOutcome === 'waived'
                      ? t('chat.closedPayment')
                      : t('chat.settledPayment');
                return (
                  <div className={`message-with-timestamp ${msg.isMe ? "card-sent" : "card-received"}`}>
                    <div className="offer-card-message">
                      <div className="offer-card-content">
                        <div className={`offer-card-icon ${iconClass}`}>
                          {kind === 'cancelled' ? (
                            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <circle cx="12" cy="12" r="10"></circle>
                              <line x1="15" y1="9" x2="9" y2="15"></line>
                              <line x1="9" y1="9" x2="15" y2="15"></line>
                            </svg>
                          ) : kind === 'completed' ? (
                            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <circle cx="12" cy="12" r="10"></circle>
                              <polyline points="9 12 11 14 15 10"></polyline>
                            </svg>
                          ) : (
                            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <line x1="12" y1="1" x2="12" y2="23"></line>
                              <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>
                            </svg>
                          )}
                        </div>
                        <div className="offer-card-text">
                          <p className="offer-card-name">{displayName}</p>
                          <p className="offer-card-action">
                            {action}
                            {msg.deal?.eventName ? ` \u00b7 ${msg.deal.eventName}` : ''}
                          </p>
                          {kind === 'cancelled' && msg.data.cancelReason && (
                            <p className="offer-card-note">
                              {t('bookings.cancelledReasonLabel')} {msg.data.cancelReason}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()
            ) : msg.isSystem && msg.dealId && isOfferCardMessage(msg) ? (
              (() => {
                // Determine card type from the message text itself, so the original
                // offer card and the decline/accept cards are distinct entries.
                const isDeclined = isDeclineText(msg);
                const isAccepted = isAcceptText(msg);
                // Held third-party-venue offer (promoter/sender only — the artist
                // never receives this message). Not yet delivered: render it as
                // pending, or venue-declined, until the venue confirms.
                const isVenuePending = !!msg.data?.pendingVenueConfirmation;
                const isVenueDeclined = !!msg.data?.venueDeclined;
                const isHeldOffer = isVenuePending || isVenueDeclined;

                // For decline/accept cards, sender of the message is the one who acted
                const displayName = msg.isMe ? t('chat.you') : user.name;

                const cachedDeal = dealStatuses[msg.dealId]?.deal;
                const showContractActions = isAccepted
                  && cachedDeal
                  && isArtistSideForDeal(cachedDeal, currentUser)
                  && (!cachedDeal.contract?.status || cachedDeal.contract.status === 'NOT_SENT');

                return (
                  <div className={`message-with-timestamp ${msg.isMe ? "card-sent" : "card-received"}`}>
                    <div
                      className={`offer-card-message${isHeldOffer ? ' offer-card-held' : ''}`}
                      style={showContractActions ? { flexDirection: 'column', alignItems: 'stretch' } : undefined}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', width: '100%' }}>
                        <div className="offer-card-content">
                          <div className={`offer-card-icon ${isDeclined ? 'declined-offer-icon' : isAccepted ? 'accepted-offer-icon' : ''}`}>
                            {isDeclined ? (
                              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                <circle cx="12" cy="12" r="10"></circle>
                                <line x1="15" y1="9" x2="9" y2="15"></line>
                                <line x1="9" y1="9" x2="15" y2="15"></line>
                              </svg>
                            ) : isAccepted ? (
                              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                <circle cx="12" cy="12" r="10"></circle>
                                <polyline points="9 12 11 14 15 10"></polyline>
                              </svg>
                            ) : (
                              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                                <line x1="16" y1="2" x2="16" y2="6"></line>
                                <line x1="8" y1="2" x2="8" y2="6"></line>
                                <line x1="3" y1="10" x2="21" y2="10"></line>
                                <polygon points="12,11.5 13.2,14 15.8,14.3 13.9,16.1 14.4,18.7 12,17.4 9.6,18.7 10.1,16.1 8.2,14.3 10.8,14" fill="currentColor" stroke="none"></polygon>
                              </svg>
                            )}
                          </div>
                          <div className="offer-card-text">
                            <p className="offer-card-name">{displayName}</p>
                            <p className="offer-card-action">
                              {isDeclined ? t('chat.declinedOffer') : isAccepted ? t('chat.acceptedOffer') : t('chat.sentAnOffer')}
                              {msg.deal?.eventName ? ` · ${msg.deal.eventName}` : ''}
                            </p>
                            {isVenuePending && (
                              <span className="offer-pending-badge">{t('chat.pendingVenueConfirmation')}</span>
                            )}
                            {isVenueDeclined && (
                              <span className="offer-pending-badge offer-declined-badge">{t('chat.venueDeclinedOffer')}</span>
                            )}
                          </div>
                        </div>
                        <button
                          className="btn btn-outline btn-view-offer"
                          onClick={() => {
                            if (isDeclined) {
                              handleViewDeclineReason(msg.dealId);
                            } else {
                              handleViewOffer(msg.dealId);
                            }
                          }}
                        >
                          {isDeclined ? t('chat.viewReason') : t('chat.viewDetails')}
                        </button>
                      </div>
                      {showContractActions && (
                        <div style={{
                          display: 'flex',
                          gap: '8px',
                          alignItems: 'center',
                          justifyContent: 'flex-end',
                          marginTop: '10px',
                          paddingTop: '10px',
                          borderTop: '1px solid rgba(255,255,255,0.08)',
                        }}>
                          <span style={{ fontSize: '11px', color: 'rgba(255,255,255,0.4)', marginRight: 'auto' }}>
                            {t('chat.contractPending')}
                          </span>
                          <button
                            className="btn btn-skip"
                            onClick={async () => {
                              if (!(await appConfirm(t('chat.skipContractConfirm')))) return;
                              try {
                                await apiService.skipContract(msg.dealId, currentUser.id);
                                await fetchMessages();
                              } catch (err) {
                                appAlert(serverErrorText(err, t, t('chat.failedToSkipContract')));
                              }
                            }}
                          >
                            {t('chat.skip')}
                          </button>
                          <button
                            className="btn btn-primary btn-card-action"
                            onClick={async () => {
                              try {
                                setSelectedOffer(cachedDeal);
                                if (cachedDeal.bookedArtistId) {
                                  const profile = await apiService.getProfile(cachedDeal.bookedArtistId);
                                  setSelectedArtistForDocs(profile);
                                }
                                setShowAddContractModal(true);
                              } catch (err) {
                                appAlert(serverErrorText(err, t, t('chat.failedToOpenContractFlow')));
                              }
                            }}
                          >
                            {t('chat.sendContract')}
                          </button>
                        </div>
                      )}
                    </div>
                    <span className="message-timestamp">{formatMessageTime(msg.timestamp)}</span>
                  </div>
                );
              })()
            ) : msg.isSystem ? (
              <div className="message-system">
                <p>{renderSystemText(msg.text, t, msg.isMe ? currentUser?.name : null)}</p>
              </div>
            ) : msg.documentAttachment ? (
              <div className={`message ${msg.isMe ? 'message-sent' : 'message-received'}`}>
                {(!msg.isMe && index === 0) || (index > 0 && userMessages[index - 1].isMe !== msg.isMe) ? (
                  <div className="message-group">
                    <div className="message-bubble document-message">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path>
                          <polyline points="13 2 13 9 20 9"></polyline>
                        </svg>
                        <div>
                          <p style={{ fontWeight: '600', marginBottom: '2px' }}>{msg.documentAttachment.title}</p>
                          {attachmentLabel(msg.documentAttachment.category) && (
                            <p style={{ fontSize: '11px', opacity: 0.7, textTransform: 'capitalize' }}>{attachmentLabel(msg.documentAttachment.category)}</p>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openAttachment(msg.documentAttachment)}
                        className="btn btn-sm"
                        style={{
                          width: '100%',
                          marginTop: '8px',
                          backgroundColor: 'rgba(255, 255, 255, 0.2)',
                          color: 'white',
                          border: '1px solid rgba(255, 255, 255, 0.3)',
                          fontWeight: '600'
                        }}
                      >
                        {t('chat.openDocument')}
                      </button>
                      {!msg.isMe && msg.documentAttachment.category === 'contracts' && msg.dealId && (
                        <div style={{ display: 'flex', gap: '8px', marginTop: '12px', flexDirection: 'column' }}>
                          <button
                            className="btn btn-primary"
                            style={{
                              width: '100%',
                              fontWeight: '600',
                              fontSize: '13px'
                            }}
                            onClick={() => openSignModal(msg)}
                          >
                            {t('chat.signContract')}
                          </button>
                          <button
                            className="btn btn-outline"
                            style={{
                              width: '100%',
                              fontWeight: '600',
                              fontSize: '13px',
                              borderColor: 'rgba(255,193,7,0.5)',
                              color: 'rgba(255,193,7,1)'
                            }}
                            onClick={() => {
                              const comment = prompt(t('chat.modificationPromptDetails'));
                              if (comment && comment.trim()) {
                                // TODO: Send modification request to backend
                                appAlert(t('chat.modificationRequestSent', { comment }));
                              }
                            }}
                          >
                            {t('chat.requestModification')}
                          </button>
                          <button
                            className="btn btn-outline"
                            style={{
                              width: '100%',
                              fontWeight: '600',
                              fontSize: '13px',
                              borderColor: 'rgba(245,87,108,0.5)',
                              color: 'rgba(245,87,108,1)'
                            }}
                            onClick={async () => {
                              if (await appConfirm(t('chat.cancelBookingConfirm'), { danger: true })) {
                                try {
                                  await apiService.cancelDeal(msg.dealId, currentUser.id);
                                  appAlert(t('chat.bookingCancelled'));
                                  // Refresh messages
                                  const response = await apiService.getMessageThread(currentUser.id, user.id);
                                  const transformedMessages = (response.messages || []).map(transformThreadMessage);
                                  setUserMessages(transformedMessages);
                                } catch (err) {
                                  appAlert(serverErrorText(err, t, t('chat.failedToCancelBooking')));
                                }
                              }
                            }}
                          >
                            {t('chat.cancelBooking')}
                          </button>
                        </div>
                      )}
                      <span className="message-time">{formatMessageTime(msg.timestamp)}</span>
                    </div>
                  </div>
                ) : (
                  <div className="message-bubble document-message">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path>
                        <polyline points="13 2 13 9 20 9"></polyline>
                      </svg>
                      <div>
                        <p style={{ fontWeight: '600', marginBottom: '2px' }}>{msg.documentAttachment.title}</p>
                        {attachmentLabel(msg.documentAttachment.category) && (
                          <p style={{ fontSize: '11px', opacity: 0.7, textTransform: 'capitalize' }}>{attachmentLabel(msg.documentAttachment.category)}</p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openAttachment(msg.documentAttachment)}
                      className="btn btn-sm"
                      style={{
                        width: '100%',
                        marginTop: '8px',
                        backgroundColor: 'rgba(255, 255, 255, 0.2)',
                        color: 'white',
                        border: '1px solid rgba(255, 255, 255, 0.3)',
                        fontWeight: '600'
                      }}
                    >
                      {t('chat.openDocument')}
                    </button>
                    {!msg.isMe && msg.documentAttachment.category === 'contracts' && msg.dealId && (
                      <div style={{ display: 'flex', gap: '8px', marginTop: '12px', flexDirection: 'column' }}>
                        <button
                          className="btn btn-primary"
                          style={{
                            width: '100%',
                            fontWeight: '600',
                            fontSize: '13px'
                          }}
                          onClick={() => openSignModal(msg)}
                        >
                          {t('chat.signContract')}
                        </button>
                        <button
                          className="btn btn-outline"
                          style={{
                            width: '100%',
                            fontWeight: '600',
                            fontSize: '13px',
                            borderColor: 'rgba(255,193,7,0.5)',
                            color: 'rgba(255,193,7,1)'
                          }}
                          onClick={() => {
                            const comment = prompt(t('chat.modificationPromptDetails'));
                            if (comment && comment.trim()) {
                              // TODO: Send modification request to backend
                              appAlert(t('chat.modificationRequestSent', { comment }));
                            }
                          }}
                        >
                          {t('chat.requestModification')}
                        </button>
                        <button
                          className="btn btn-outline"
                          style={{
                            width: '100%',
                            fontWeight: '600',
                            fontSize: '13px',
                            borderColor: 'rgba(245,87,108,0.5)',
                            color: 'rgba(245,87,108,1)'
                          }}
                          onClick={async () => {
                            if (await appConfirm(t('chat.cancelBookingConfirm'), { danger: true })) {
                              try {
                                await apiService.cancelDeal(msg.dealId, currentUser.id);
                                appAlert(t('chat.bookingCancelled'));
                                // Refresh messages
                                const response = await apiService.getMessageThread(currentUser.id, user.id);
                                const transformedMessages = (response.messages || []).map(transformThreadMessage);
                                setUserMessages(transformedMessages);
                              } catch (err) {
                                appAlert(serverErrorText(err, t, t('chat.failedToCancelBooking')));
                              }
                            }
                          }}
                        >
                          {t('chat.cancelBooking')}
                        </button>
                      </div>
                    )}
                    <span className="message-time">{formatMessageTime(msg.timestamp)}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className={`message ${msg.isMe ? 'message-sent' : 'message-received'}${msg.pending ? ' message-pending' : ''}${msg.failed ? ' message-failed' : ''}`}>
                {(!msg.isMe && index === 0) || (index > 0 && userMessages[index - 1].isMe !== msg.isMe) ? (
                  <div className="message-group">
                    <div className="message-bubble">
                      {renderContractModLabel(msg)}
                      <p>{msg.text}</p>
                      {renderTranslateAffordance(msg)}
                      {renderSendState(msg)}
                    </div>
                  </div>
                ) : (
                  <div className="message-bubble">
                    {renderContractModLabel(msg)}
                    <p>{msg.text}</p>
                    {renderTranslateAffordance(msg)}
                    {renderSendState(msg)}
                  </div>
                )}
              </div>
            )}
          </React.Fragment>
        ))}
        <div ref={messagesEndRef} />
      </div>

      {(() => {
        // Check if there's a pending connection request sent by current user
        const hasPendingRequest = Object.values(connectionRequests).some(req =>
          req && req.status === 'PENDING' && req.type === 'CONNECTION_REQUEST' && (req.fromProfileId ?? req.from?.id ?? req.from) === currentUser.id
        );

        // Frozen over an agreed booking: the record stays, the channel closes.
        if (frozen) {
          return (
            <div className="chat-input-disabled">
              <p>{t('chat.frozenByMe', { name: user.name })}</p>
            </div>
          );
        }

        // User is deleted — or, to this member, as good as
        if (partnerGone) {
          return (
            <div className="chat-input-disabled">
              <p>{t('chat.cannotMessageInactive')}</p>
            </div>
          );
        }

        // The server takes a message: show the message box. An offer still
        // needs a real connection, so its button follows that alone.
        if (canMessage) {
          return (
            <>
              {canMakeOffer() && isConnected && (
                <div className="chat-offer-button-container">
                  <button
                    className="btn-make-offer"
                    onClick={() => setShowMakeOffer(true)}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                      <line x1="3" y1="9" x2="21" y2="9"></line>
                      <line x1="8" y1="2" x2="8" y2="6"></line>
                      <line x1="16" y1="2" x2="16" y2="6"></line>
                      <path d="M9 16l2 2 4-4"></path>
                    </svg>
                    {t('tour.makeAnOffer')}
                  </button>
                </div>
              )}
              {/* The other side cannot reply until they verify. Better said
                  here than discovered by silence — and it is the sender who
                  needs to know, since nothing they do will produce an answer. */}
              {user?.verifyStatus && user.verifyStatus !== 'VERIFIED' && (
                <p className="mx-4 mb-2 rounded-xl border border-white/10 bg-[#0c0c11] px-3 py-2
                              text-[11.5px] leading-relaxed text-white/45">
                  {t('chat.recipientUnverified', { name: user.name })}
                </p>
              )}
              <div className="chat-input-container">
                <div className="chat-input-wrapper">
                  <button
                    className="attachment-btn"
                    onClick={() => setShowDocumentPicker(true)}
                    title={t('chat.attachDocument')}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path>
                    </svg>
                  </button>
                  <input
                    ref={inputRef}
                    type="text"
                    placeholder={t('messages.writeYourMessage')}
                    value={inputMessage}
                    maxLength={2000}
                    onChange={(e) => setInputMessage(e.target.value)}
                    onKeyPress={handleKeyPress}
                    className="chat-input"
                  />
                  <button
                    className="send-btn"
                    onClick={handleSend}
                    disabled={!inputMessage.trim()}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                      <path d="M22 2L11 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                      <path d="M22 2L15 22L11 13L2 9L22 2Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  </button>
                </div>
              </div>
            </>
          );
        }

        // User has pending sent connection request - show disabled message
        if (hasPendingRequest) {
          return (
            <div className="chat-input-disabled">
              <p>{t('chat.pendingRequestNotice', { name: user.name })}</p>
            </div>
          );
        }

        // Not connected - show cannot send message. Not before the thread
        // has answered: a booking in progress may keep the line open.
        if (loading) return null;
        return (
          <div className="chat-input-disabled">
            <p>{t('chat.notConnectedNotice', { name: user.name })}</p>
          </div>
        );
      })()}

      {/* Same flow as everywhere else: an artist with an agent first asks
          who the offer is for. */}
      <OfferFlow
        isOpen={showMakeOffer}
        onClose={() => setShowMakeOffer(false)}
        recipientProfile={user}
        onSuccess={() => {
          // Refresh messages to show the new offer immediately
          fetchMessages();
        }}
      />

      {/* Offer Details Modal */}
      {showOfferDetails && selectedOffer && (
        <OverlayPortal><div className="modal-overlay" onClick={() => setShowOfferDetails(false)}>
          <div className="modal-content offer-details-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{t('chat.offerDetails')}</h3>
              <button className="modal-close" onClick={() => setShowOfferDetails(false)}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M18 6L6 18M6 6l12 12"/>
                </svg>
              </button>
            </div>
            <div className="modal-body">
              <div className="offer-detail-section">
                {selectedOffer.eventName && (
                  <div className="offer-detail-row">
                    <span className="detail-label">{t('chat.eventLabel')}</span>
                    <span className="detail-value">{selectedOffer.eventName}</span>
                  </div>
                )}
                <div className="offer-detail-row">
                  <span className="detail-label">{t('chat.venueLabel')}</span>
                  <span className="detail-value">
                    <div>{selectedOffer.venueName}</div>
                    {(selectedOffer.city || selectedOffer.venue?.location) && (
                      <div className="detail-subtext">
                        ({selectedOffer.city && selectedOffer.country ? `${selectedOffer.city}, ${selectedOffer.country}` : selectedOffer.venue?.location})
                      </div>
                    )}
                  </span>
                </div>
                <div className="offer-detail-row">
                  <span className="detail-label">{t('chat.dateLabel')}</span>
                  <span className="detail-value">
                    {formatEventDate(selectedOffer.date, t('dateFormat.locale'), {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric'
                    })}
                  </span>
                </div>
                {selectedOffer.startTime && selectedOffer.endTime && (
                  <div className="offer-detail-row">
                    <span className="detail-label">{t('chat.eventTimeLabel')}</span>
                    <span className="detail-value">
                      {selectedOffer.startTime === 'TBC' ? t('offer.timeTbc') : `${selectedOffer.startTime} - ${selectedOffer.endTime}`}
                    </span>
                  </div>
                )}
                {selectedOffer.performanceType && (
                  <div className="offer-detail-row">
                    <span className="detail-label">{t('chat.typeLabel')}</span>
                    <span className="detail-value">{performanceTypeLabel(selectedOffer.performanceType, t)}</span>
                  </div>
                )}
                {selectedOffer.setStartTime && selectedOffer.setEndTime && (
                  <div className="offer-detail-row">
                    <span className="detail-label">{t('chat.setTimeLabel')}</span>
                    <span className="detail-value">
                      <div>{selectedOffer.setStartTime} - {selectedOffer.setEndTime}</div>
                      {setLength(selectedOffer) && (
                        <div className="detail-subtext">{t('chat.durationMinutes', { n: setLength(selectedOffer) })}</div>
                      )}
                    </span>
                  </div>
                )}
                <div className="offer-detail-row">
                  <span className="detail-label">{t('chat.feeLabel')}</span>
                  <span className="detail-value offer-fee">
                    {Number.isInteger(selectedOffer.currentFee)
                      ? selectedOffer.currentFee.toLocaleString()
                      : selectedOffer.currentFee.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {selectedOffer.currency}
                  </span>
                </div>
                <EventLogisticsDetails deal={selectedOffer} rowClass="offer-detail-row" />
                {selectedOffer.extras && Object.keys(selectedOffer.extras).length > 0 && (
                  <div className="offer-detail-row">
                    <span className="detail-label">{t('chat.extrasLabel')}</span>
                    <div className="detail-value extras-list">
                      {Object.entries(selectedOffer.extras).map(([key, value]) => (
                        <div key={key} className="extra-item-row">
                          <span className="extra-tick">✓</span>
                          <span className="extra-name">{key.replace(/([A-Z])/g, ' $1').trim()}</span>
                          {value && value !== 'Included' && value !== true && (
                            <span className="extra-note-inline">{value}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {selectedOffer.additionalTerms && (() => {
                  let parsedTerms = null;
                  try {
                    const parsed = typeof selectedOffer.additionalTerms === 'string'
                      ? JSON.parse(selectedOffer.additionalTerms)
                      : selectedOffer.additionalTerms;
                    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                      parsedTerms = parsed;
                    }
                  } catch (e) { /* not JSON */ }

                  return parsedTerms ? (
                    <div className="offer-detail-row">
                      <span className="detail-label">{t('chat.extrasLabel')}</span>
                      <div className="detail-value extras-list">
                        {Object.entries(parsedTerms).filter(([, v]) => v).map(([key, value]) => (
                          <div key={key} className="extra-item-row">
                            <span className="extra-tick">✓</span>
                            <span className="extra-name">{key.replace(/([A-Z])/g, ' $1').trim()}</span>
                            {value && value !== 'Included' && value !== true && (
                              <span className="extra-note-inline">{value}</span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="offer-detail-row">
                      <span className="detail-label">{t('chat.additionalTermsLabel')}</span>
                      <span className="detail-value">{selectedOffer.additionalTerms}</span>
                    </div>
                  );
                })()}
                {selectedOffer.technicalRequirements && (
                  <div className="offer-detail-row">
                    <span className="detail-label">{t('chat.technicalLabel')}</span>
                    <span className="detail-value">{selectedOffer.technicalRequirements}</span>
                  </div>
                )}
                {(() => {
                  const { depositDeadline, finalPaymentDeadline } = dealDeadlines(selectedOffer);
                  const fmt = (d) => new Date(d).toLocaleDateString(t('dateFormat.locale'), { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
                  return (
                    <>
                      {depositDeadline && (
                        <div className="offer-detail-row">
                          <span className="detail-label">{t('offer.depositDeadline')}</span>
                          <span className="detail-value">{fmt(depositDeadline)}</span>
                        </div>
                      )}
                      {finalPaymentDeadline && (
                        <div className="offer-detail-row">
                          <span className="detail-label">{t('offer.finalPaymentDeadline')}</span>
                          <span className="detail-value">{fmt(finalPaymentDeadline)}</span>
                        </div>
                      )}
                    </>
                  );
                })()}
                {selectedOffer.notes && (
                  <div className="offer-detail-row">
                    <span className="detail-label">{t('chat.notesLabel')}</span>
                    <span className="detail-value">{selectedOffer.notes}</span>
                  </div>
                )}
              </div>
            </div>
            <div className="modal-footer">
              {selectedOffer && !selectedOffer.isHistoricalView && (selectedOffer.status === 'PENDING' || selectedOffer.status === 'NEGOTIATING') &&
               (() => {
                 // Determine who can respond: the party who did NOT send the last offer
                 const offerHistory = selectedOffer.offerHistory || [];
                 const lastOffer = offerHistory.length > 0 ? offerHistory[offerHistory.length - 1] : null;
                 if (lastOffer) {
                   // Counter-offer exists: the other party can respond
                   return lastOffer.offeredBy !== currentUser.id;
                 }
                 // No counter-offers: the recipient (not initiator) can respond
                 const isArtistOrAgent = selectedOffer.artist?.id === currentUser.id ||
                   (currentUser.role === 'AGENT' && selectedOffer.bookedArtistId &&
                    currentUser.representingArtists?.some(a => a.profileId === selectedOffer.bookedArtistId)) ||
                   (currentUser.role === 'AGENT' && selectedOffer.artist?.id &&
                    currentUser.representingArtists?.some(a => a.profileId === selectedOffer.artist.id));
                 const isVenue = selectedOffer.venue?.id === currentUser.id;
                 const isInitiator = selectedOffer.initiator?.id === currentUser.id;
                 return (isArtistOrAgent || isVenue) && !isInitiator;
               })() ? (
                // Show Decline/Review/Accept for the party who can respond
                showOfferDeclineComment ? (
                  <div className="decline-comment-container">
                    <div className="decline-comment-textarea-wrapper">
                      <label className="decline-comment-label">{t('chat.declineReasonLabel')}</label>
                      <textarea
                        value={offerDeclineComment}
                        onChange={(e) => setOfferDeclineComment(e.target.value)}
                        placeholder={t('chat.declineReasonPlaceholder')}
                        className="form-textarea decline-comment-textarea"
                        rows="5"
                      />
                    </div>
                    <div className="decline-comment-actions">
                      <button
                        className="btn btn-outline"
                        onClick={() => {
                          setShowOfferDeclineComment(false);
                          setOfferDeclineComment('');
                        }}
                      >
                        {t('common.cancel')}
                      </button>
                      <button
                        className="btn btn-primary"
                        onClick={handleDeclineOffer}
                        disabled={actionBusy}
                      >
                        {actionBusy ? '...' : t('chat.submit')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <button
                      className="btn btn-outline"
                      onClick={() => setShowOfferDeclineComment(true)}
                      disabled={actionBusy}
                    >
                      {t('messages.decline')}
                    </button>
                    <button
                      className="btn btn-outline"
                      onClick={handleOpenReview}
                      disabled={actionBusy}
                    >
                      {t('chat.review')}
                    </button>
                    <button
                      className="btn btn-primary"
                      onClick={handleAcceptOffer}
                      disabled={actionBusy}
                    >
                      {actionBusy ? '...' : t('messages.accept')}
                    </button>
                  </>
                )
              ) : selectedOffer && selectedOffer.status === 'ACCEPTED' ? (() => {
                // Reflect the current contract state. Send/Skip CTAs are only
                // valid when no contract has been sent yet; once the contract
                // is in flight or signed, show a status message instead.
                const contractStatus = selectedOffer.contract?.status;
                const isSentOrLater = contractStatus && contractStatus !== 'NOT_SENT';
                const isFullySigned = contractStatus === 'FULLY_SIGNED';
                const onArtistSide = isArtistSideForDeal(selectedOffer, currentUser);
                const otherName = onArtistSide
                  ? (selectedOffer.venue?.name || t('chat.theOtherParty'))
                  : (selectedOffer.artist?.name || t('chat.theArtistSide'));

                if (isFullySigned) {
                  // A member who joined the deal later (an agent taking over)
                  // has no contract card in this chat: point at the booking.
                  const hasContractCard = userMessages.some((m) => m.dealId === selectedOffer.id
                    && (m.documentAttachment?.category === 'contracts' || m.text?.includes('Contract sent') || m.text?.includes('sent and signed a contract')));
                  return (
                    <span style={{ color: 'rgba(255,255,255,0.4)', fontSize: '13px', textAlign: 'center', width: '100%' }}>
                      {t(hasContractCard ? 'chat.contractFullySignedNotice' : 'chat.contractFullySignedSeeBooking')}
                    </span>
                  );
                }
                if (isSentOrLater) {
                  // Whose turn it is depends on who already signed, not on
                  // which side we are on (either party can send a contract).
                  const c = selectedOffer.contract || {};
                  const sigs = Array.isArray(c.signatures) ? c.signatures : [];
                  const sigIsArtistSide = (sig) => signatureIsArtistSide(sig, selectedOffer);
                  const mySideSigned = sigs.some((sig) => sigIsArtistSide(sig) === onArtistSide)
                    || (sigs.length === 0 && c.status === 'SENT' && (c.sentBy ? c.sentBy === currentUser.id : onArtistSide));
                  return (
                    <span style={{ color: 'rgba(255,255,255,0.4)', fontSize: '13px', textAlign: 'center', width: '100%' }}>
                      {mySideSigned
                        ? t('chat.contractSentWaiting', { name: otherName })
                        : t('chat.contractAwaitingSignature')}
                    </span>
                  );
                }

                // No contract sent yet.
                return onArtistSide ? (
                  <>
                    <button
                      className="btn btn-secondary"
                      disabled={actionBusy}
                      onClick={async () => {
                        if (busyRef.current) return;
                        if (!(await appConfirm(t('chat.skipContractConfirmBooking')))) return;
                        setActionBusy(true);
                        try {
                          await apiService.skipContract(selectedOffer.id, currentUser.id);
                          setShowOfferDetails(false);
                          fetchMessages();
                        } catch (err) {
                          appAlert(serverErrorText(err, t, t('chat.failedToSkipContract')));
                        } finally {
                          setActionBusy(false);
                        }
                      }}
                    >
                      {t('chat.skipContract')}
                    </button>
                    <button
                      className="btn btn-primary"
                      disabled={actionBusy}
                      onClick={async () => {
                        if (selectedOffer?.bookedArtistId) {
                          try {
                            const profile = await apiService.getProfile(selectedOffer.bookedArtistId);
                            setSelectedArtistForDocs(profile);
                            setShowAddContractModal(true);
                            setShowOfferDetails(false);
                          } catch (err) {
                            console.error('Failed to fetch artist profile:', err);
                            appAlert(t('chat.failedToLoadArtistProfile'));
                          }
                        } else {
                          setShowAddContractModal(true);
                          setShowOfferDetails(false);
                        }
                      }}
                    >
                      {t('chat.sendContract')}
                    </button>
                  </>
                ) : (
                  <span style={{ color: 'rgba(255,255,255,0.4)', fontSize: '13px', textAlign: 'center', width: '100%' }}>
                    {t('chat.waitingForContractArtistSide')}
                  </span>
                );
              })() : (
                // Show Close for sent offers or declined
                <button
                  className="btn btn-outline"
                  onClick={() => setShowOfferDetails(false)}
                >
                  {t('common.close')}
                </button>
              )}
            </div>
          </div>
        </div></OverlayPortal>
      )}

      {/* Review/Counter-Offer Modal */}
      {showReviewModal && (
        <OverlayPortal><div className="modal active review-modal-wrapper" onClick={() => setShowReviewModal(false)}>
          <div className="review-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{t('chat.reviewOffer')}</h3>
              <button className="modal-close" onClick={() => setShowReviewModal(false)}>×</button>
            </div>
            <div className="modal-body">
              <div className="review-form">
                <div className="form-row">
                  <div className="form-group" style={{ flex: 2 }}>
                    <label>{t('chat.feeAmountRequired')}</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={reviewData.fee}
                      onChange={(e) => setReviewData({ ...reviewData, fee: e.target.value })}
                      placeholder="0"
                      className="form-input"
                    />
                  </div>

                  <div className="form-group" style={{ flex: 1 }}>
                    <label>{t('chat.currency')}</label>
                    <select
                      value={reviewData.currency}
                      onChange={(e) => setReviewData({ ...reviewData, currency: e.target.value })}
                      className="form-select currency-select-full"
                    >
{CURRENCY_OPTIONS}
                    </select>
                  </div>
                </div>

                <div className="form-group">
                  <label>{t('chat.extras')}</label>
                  <div className="extras-list">
                    <div className="extra-item">
                      <div className="extra-checkbox-row">
                        <input
                          type="checkbox"
                          id="travelIn"
                          checked={!!reviewData.extras.travelIn}
                          onChange={(e) => setReviewData({
                            ...reviewData,
                            extras: { ...reviewData.extras, travelIn: e.target.checked ? (reviewData.extras.travelIn || 'Included') : '' }
                          })}
                        />
                        <label htmlFor="travelIn">{t('chat.travelIn')}</label>
                      </div>
                      {!!reviewData.extras.travelIn && (
                        <input
                          type="text"
                          value={reviewData.extras.travelIn === 'Included' || typeof reviewData.extras.travelIn !== 'string' ? '' : reviewData.extras.travelIn}
                          onChange={(e) => setReviewData({
                            ...reviewData,
                            extras: { ...reviewData.extras, travelIn: e.target.value || 'Included' }
                          })}
                          placeholder={t('chat.addDetailsPlaceholder')}
                          className="extra-note-input"
                        />
                      )}
                    </div>

                    <div className="extra-item">
                      <div className="extra-checkbox-row">
                        <input
                          type="checkbox"
                          id="travelOut"
                          checked={!!reviewData.extras.travelOut}
                          onChange={(e) => setReviewData({
                            ...reviewData,
                            extras: { ...reviewData.extras, travelOut: e.target.checked ? (reviewData.extras.travelOut || 'Included') : '' }
                          })}
                        />
                        <label htmlFor="travelOut">{t('chat.travelOut')}</label>
                      </div>
                      {!!reviewData.extras.travelOut && (
                        <input
                          type="text"
                          value={reviewData.extras.travelOut === 'Included' || typeof reviewData.extras.travelOut !== 'string' ? '' : reviewData.extras.travelOut}
                          onChange={(e) => setReviewData({
                            ...reviewData,
                            extras: { ...reviewData.extras, travelOut: e.target.value || 'Included' }
                          })}
                          placeholder={t('chat.addDetailsPlaceholder')}
                          className="extra-note-input"
                        />
                      )}
                    </div>

                    <div className="extra-item">
                      <div className="extra-checkbox-row">
                        <input
                          type="checkbox"
                          id="transportation"
                          checked={!!reviewData.extras.transportation}
                          onChange={(e) => setReviewData({
                            ...reviewData,
                            extras: { ...reviewData.extras, transportation: e.target.checked ? (reviewData.extras.transportation || 'Included') : '' }
                          })}
                        />
                        <label htmlFor="transportation">{t('chat.transportation')}</label>
                      </div>
                      {!!reviewData.extras.transportation && (
                        <input
                          type="text"
                          value={reviewData.extras.transportation === 'Included' || typeof reviewData.extras.transportation !== 'string' ? '' : reviewData.extras.transportation}
                          onChange={(e) => setReviewData({
                            ...reviewData,
                            extras: { ...reviewData.extras, transportation: e.target.value || 'Included' }
                          })}
                          placeholder={t('chat.addDetailsPlaceholder')}
                          className="extra-note-input"
                        />
                      )}
                    </div>

                    <div className="extra-item">
                      <div className="extra-checkbox-row">
                        <input
                          type="checkbox"
                          id="accommodation"
                          checked={!!reviewData.extras.accommodation}
                          onChange={(e) => setReviewData({
                            ...reviewData,
                            extras: { ...reviewData.extras, accommodation: e.target.checked ? (reviewData.extras.accommodation || 'Included') : '' }
                          })}
                        />
                        <label htmlFor="accommodation">{t('chat.accommodation')}</label>
                      </div>
                      {!!reviewData.extras.accommodation && (
                        <input
                          type="text"
                          value={reviewData.extras.accommodation === 'Included' || typeof reviewData.extras.accommodation !== 'string' ? '' : reviewData.extras.accommodation}
                          onChange={(e) => setReviewData({
                            ...reviewData,
                            extras: { ...reviewData.extras, accommodation: e.target.value || 'Included' }
                          })}
                          placeholder={t('chat.addDetailsPlaceholder')}
                          className="extra-note-input"
                        />
                      )}
                    </div>

                    <div className="extra-item">
                      <div className="extra-checkbox-row">
                        <input
                          type="checkbox"
                          id="meals"
                          checked={!!reviewData.extras.meals}
                          onChange={(e) => setReviewData({
                            ...reviewData,
                            extras: { ...reviewData.extras, meals: e.target.checked ? (reviewData.extras.meals || 'Included') : '' }
                          })}
                        />
                        <label htmlFor="meals">{t('chat.meals')}</label>
                      </div>
                      {!!reviewData.extras.meals && (
                        <input
                          type="text"
                          value={reviewData.extras.meals === 'Included' || typeof reviewData.extras.meals !== 'string' ? '' : reviewData.extras.meals}
                          onChange={(e) => setReviewData({
                            ...reviewData,
                            extras: { ...reviewData.extras, meals: e.target.value || 'Included' }
                          })}
                          placeholder={t('chat.addDetailsPlaceholder')}
                          className="extra-note-input"
                        />
                      )}
                    </div>
                  </div>
                </div>

                <div className="form-group">
                  <label>{t('offer.paymentDeadlines')}</label>
                  <p className="m-0 mb-2 text-xs leading-relaxed text-white/45">{t('offer.counterDeadlinesHint')}</p>
                  <div className="form-row">
                    <div className="form-group">
                      <label>{t('offer.depositDeadline')}</label>
                      <input
                        className="form-input"
                        type="date"
                        min={localIsoDay()}
                        value={reviewData.depositDeadline || ''}
                        onChange={(e) => setReviewData((prev) => clampDateRange(prev, 'depositDeadline', e.target.value, DEADLINE_KEYS))}
                      />
                    </div>
                    <div className="form-group">
                      <label>{t('offer.finalPaymentDeadline')}</label>
                      <input
                        className="form-input"
                        type="date"
                        min={reviewData.depositDeadline || localIsoDay()}
                        value={reviewData.finalPaymentDeadline || ''}
                        onChange={(e) => setReviewData((prev) => clampDateRange(prev, 'finalPaymentDeadline', e.target.value, DEADLINE_KEYS))}
                      />
                    </div>
                  </div>
                </div>

                <div className="form-group">
                  <label>{t('chat.generalNotes')}</label>
                  <textarea
                    value={reviewData.notes}
                    onChange={(e) => setReviewData({ ...reviewData, notes: e.target.value })}
                    placeholder={t('chat.notesPlaceholder')}
                    className="form-textarea"
                    rows="3"
                  />
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-primary btn-full-width" onClick={handleSubmitReview} disabled={actionBusy}>
                {actionBusy ? t('chat.sending') : t('chat.sendCounterOffer')}
              </button>
            </div>
          </div>
        </div></OverlayPortal>
      )}

      {/* Counter-Offer Details Modal */}
      {showCounterOfferDetails && counterOfferData && (
        <OverlayPortal><div className="modal-overlay" onClick={() => setShowCounterOfferDetails(false)}>
          <div className="modal-content offer-details-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{t('chat.counterOfferDetails')}</h3>
              <button className="modal-close" onClick={() => setShowCounterOfferDetails(false)}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M18 6L6 18M6 6l12 12"/>
                </svg>
              </button>
            </div>
            <div className="modal-body">
              <div className="offer-detail-section">
                {!counterOfferDeal ? (<p className="chat-empty"><span>{t('chat.loading')}</span></p>) : (() => {
                  const history = counterOfferDeal?.offerHistory || [];
                  const entry = history[history.length - 1] || {};
                  const deal = counterOfferDeal;
                  const dateFmt = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString(t('dateFormat.locale'), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
                  const setMins = entrySetLength(entry);
                  const anyChanged = ['fee', 'performanceType', 'setDuration', 'depositDeadline', 'finalPaymentDeadline', 'technicalRequirements', 'notes', 'extras'].some((f) => isCounterChanged(f));
                  return (
                    <>
                      {/* Same field order as the original offer details */}
                      {deal?.eventName && (
                        <div className="offer-detail-row">
                          <span className="detail-label">{t('offer.eventName')}</span>
                          <span className="detail-value">{deal.eventName}</span>
                        </div>
                      )}
                      {deal?.date && (
                        <div className="offer-detail-row">
                          <span className="detail-label">{t('tour.date')}</span>
                          <span className="detail-value">{formatEventDate(deal.date, t('dateFormat.locale'), { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                        </div>
                      )}
                      {(entry.performanceType || deal?.performanceType) && (
                        <div className="offer-detail-row">
                          <span className="detail-label">{t('offer.performanceType')}</span>
                          <span className="detail-value" style={counterHighlight('performanceType')}>{performanceTypeLabel(entry.performanceType || deal.performanceType, t)}</span>
                        </div>
                      )}
                      {setMins && (
                        <div className="offer-detail-row">
                          <span className="detail-label">{t('offer.setDuration')}</span>
                          <span className="detail-value" style={counterHighlight('setDuration')}>{t('offer.durationMinutes', { n: setMins })}</span>
                        </div>
                      )}
                      <div className="offer-detail-row">
                        <span className="detail-label">{t('chat.feeLabel')}</span>
                        <span className="detail-value offer-fee" style={counterHighlight('fee')}>
                          {counterOfferData.fee} {counterOfferData.currency}
                        </span>
                      </div>
                      <EventLogisticsDetails deal={deal} rowClass="offer-detail-row" />
                      {counterOfferData.extras && Object.keys(counterOfferData.extras).length > 0 && (
                        <div className="offer-detail-row">
                          <span className="detail-label">{t('chat.extrasLabel')}</span>
                          <div className="detail-value extras-list" style={counterHighlight('extras')}>
                            {Object.entries(counterOfferData.extras).map(([key, value]) => (
                              <div key={key} className="extra-item-row">
                                <span className="extra-tick">✓</span>
                                <span className="extra-name">{key.replace(/([A-Z])/g, ' $1').trim()}</span>
                                {value && value !== 'Included' && value !== true && (
                                  <span className="extra-note-inline">{value}</span>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {entry.depositDeadline && (
                        <div className="offer-detail-row">
                          <span className="detail-label">{t('offer.depositDeadline')}</span>
                          <span className="detail-value" style={counterHighlight('depositDeadline')}>{dateFmt(entry.depositDeadline)}</span>
                        </div>
                      )}
                      {entry.finalPaymentDeadline && (
                        <div className="offer-detail-row">
                          <span className="detail-label">{t('offer.finalPaymentDeadline')}</span>
                          <span className="detail-value" style={counterHighlight('finalPaymentDeadline')}>{dateFmt(entry.finalPaymentDeadline)}</span>
                        </div>
                      )}
                      {entry.technicalRequirements && (
                        <div className="offer-detail-row">
                          <span className="detail-label">{t('chat.technicalLabel')}</span>
                          <span className="detail-value" style={counterHighlight('technicalRequirements')}>{entry.technicalRequirements}</span>
                        </div>
                      )}
                      {counterOfferData.notes && (
                        <div className="offer-detail-row">
                          <span className="detail-label">{t('chat.notesLabel')}</span>
                          <span className="detail-value" style={counterHighlight('notes')}>{counterOfferData.notes}</span>
                        </div>
                      )}
                      {anyChanged && (
                        <p className="counter-change-legend">
                          <span className="counter-change-dot" /> {t('chat.counterChangedLegend')}
                        </p>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>
            <div className="modal-footer">
              {canAnswerCounter ? (
                showDeclineComment ? (
                  <div className="decline-comment-container">
                    <div className="decline-comment-textarea-wrapper">
                      <label className="decline-comment-label">{t('chat.declineReasonLabel')}</label>
                      <textarea
                        value={declineComment}
                        onChange={(e) => setDeclineComment(e.target.value)}
                        placeholder={t('chat.declineReasonPlaceholder')}
                        className="form-textarea decline-comment-textarea"
                        rows="5"
                      />
                    </div>
                    <div className="decline-comment-actions">
                      <button
                        className="btn btn-outline"
                        onClick={() => {
                          setShowDeclineComment(false);
                          setDeclineComment('');
                        }}
                      >
                        {t('common.cancel')}
                      </button>
                      <button
                        className="btn btn-primary"
                        onClick={handleDeclineCounterOffer}
                        disabled={actionBusy}
                      >
                        {actionBusy ? '...' : t('chat.submit')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <button
                      className="btn btn-outline"
                      onClick={() => setShowDeclineComment(true)}
                      disabled={actionBusy}
                    >
                      {t('messages.decline')}
                    </button>
                    <button
                      className="btn btn-outline"
                      onClick={handleReviewCounterOffer}
                      disabled={actionBusy}
                    >
                      {t('chat.review')}
                    </button>
                    <button
                      className="btn btn-primary"
                      onClick={handleAcceptCounterOffer}
                      disabled={actionBusy}
                    >
                      {actionBusy ? '...' : t('messages.accept')}
                    </button>
                  </>
                )
              ) : (
                <button
                  className="btn btn-outline"
                  onClick={() => setShowCounterOfferDetails(false)}
                >
                  {t('common.close')}
                </button>
              )}
            </div>
          </div>
        </div></OverlayPortal>
      )}

      {/* Decline Reason Modal */}
      {showDeclineReasonModal && declineReasonData && (
        <OverlayPortal><div className="modal-overlay" onClick={() => setShowDeclineReasonModal(false)}>
          <div className="modal-content offer-details-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{t('chat.declineReason')}</h3>
              <button className="modal-close" onClick={() => setShowDeclineReasonModal(false)}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M18 6L6 18M6 6l12 12"/>
                </svg>
              </button>
            </div>
            <div className="modal-body">
              <div className="offer-detail-section">
                <div className="offer-detail-row">
                  <span className="detail-label">{t('chat.declinedByLabel')}</span>
                  <span className="detail-value">
                    {declineReasonData.declinedBy && declineReasonData.declinedBy.id === currentUser.id
                      ? t('chat.you')
                      : (declineReasonData.declinedBy?.name || t('chat.unknown'))}
                  </span>
                </div>
                <div className="offer-detail-row">
                  <span className="detail-label">{t('chat.reasonLabel')}</span>
                  <span className="detail-value">
                    {declineReasonData.declineReason || t('chat.noReasonProvided')}
                  </span>
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button
                className="btn btn-outline"
                onClick={() => setShowDeclineReasonModal(false)}
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div></OverlayPortal>
      )}

      {/* Representation Request Details Modal */}
      {showRepresentationDetails && selectedRepresentationRequest && (
        <OverlayPortal><div className="modal-overlay" onClick={() => setShowRepresentationDetails(false)}>
          <div className="modal-content offer-details-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{t('messages.representationRequest')}</h3>
              <button className="modal-close" onClick={() => setShowRepresentationDetails(false)}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M18 6L6 18M6 6l12 12"/>
                </svg>
              </button>
            </div>
            <div className="modal-body">
              <div className="offer-detail-section" style={{ marginBottom: '24px' }}>
                {selectedRepresentationRequest.message && (
                  <div className="offer-detail-row">
                    <span className="detail-label">{t('search.messageLabel')}</span>
                    <span className="detail-value representation-message">
                      {selectedRepresentationRequest.message}
                    </span>
                  </div>
                )}
                {!selectedRepresentationRequest.message && (
                  <div className="offer-detail-row">
                    <span className="detail-value representation-no-message" style={{ textAlign: 'center', color: 'rgba(255,255,255,0.4)' }}>
                      {t('chat.noMessageIncluded')}
                    </span>
                  </div>
                )}
              </div>
              {selectedRepresentationRequest.status === 'PENDING' && (
                selectedRepresentationRequest.toProfileId === currentUser?.id ? (
                  <div className="modal-actions" style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
                    <button
                      className="btn btn-secondary"
                      onClick={handleDeclineRepresentation}
                      disabled={actionBusy}
                    >
                      {actionBusy ? '...' : t('messages.decline')}
                    </button>
                    <button
                      className="btn btn-primary"
                      onClick={handleAcceptRepresentation}
                      disabled={actionBusy}
                    >
                      {actionBusy ? '...' : t('messages.accept')}
                    </button>
                  </div>
                ) : (
                  <div className="offer-status-message" style={{ justifyContent: 'center' }}>
                    <span>{t('chat.awaitingResponseFrom', { name: selectedRepresentationRequest.to?.name || t('chat.theOtherParty') })}</span>
                  </div>
                )
              )}
              {selectedRepresentationRequest.status === 'ACCEPTED' && (
                <div className="offer-status-message accepted">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10"></circle>
                    <polyline points="9 12 11 14 15 10"></polyline>
                  </svg>
                  <span>{t('chat.requestAccepted')}</span>
                </div>
              )}
              {selectedRepresentationRequest.status === 'REJECTED' && (
                <div className="offer-status-message declined">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10"></circle>
                    <line x1="15" y1="9" x2="9" y2="15"></line>
                    <line x1="9" y1="9" x2="15" y2="15"></line>
                  </svg>
                  <span>{t('chat.requestDeclined')}</span>
                </div>
              )}
            </div>
          </div>
        </div></OverlayPortal>
      )}

      {/* Paperclip share modal — library docs (Press Kit / Tech Rider /
          Hospitality Rider) auto-broadcast into active deals between the
          two parties via the backend. "Other file" uploads an ad-hoc PDF
          or image with no workflow binding. */}
      {showDocumentPicker && (() => {
        const docsOwner = currentUser.role === 'AGENT'
          ? (selectedArtistForDocs || null)
          : currentUser;
        const needsArtistSelector = currentUser.role === 'AGENT' && !selectedArtistForDocs && !loadingArtistDocs;
        const categories = DOC_CATEGORIES.filter((c) => c.broadcast);
        const closeModal = () => {
          setShowDocumentPicker(false);
          setSelectedArtistForDocs(null);
        };
        return (
          <OverlayPortal><div className="modal-overlay" onClick={closeModal}>
            <div className="modal-content offer-details-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '560px' }}>
              <div className="modal-header">
                <h3>{t('chat.shareWith', { name: user.name })}</h3>
                <button className="modal-close" onClick={closeModal}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M18 6L6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>
              <div className="modal-body">
                {needsArtistSelector && (
                  <div>
                    <p style={{ fontSize: '14px', marginBottom: '16px', color: 'rgba(255,255,255,0.45)' }}>
                      {t('chat.selectArtistForDocs')}
                    </p>
                    {(currentUser.representingArtists || []).length === 0 ? (
                      <p style={{ fontSize: '13px', color: 'rgba(255,255,255,0.4)' }}>
                        {t('chat.noRepresentedArtistsYet')} <strong>{t('chat.representedArtistsPath')}</strong>.
                      </p>
                    ) : (
                      <div>
                        {currentUser.representingArtists.map((artist) => (
                          <div
                            key={artist.profileId || artist.id}
                            onClick={() => handleSelectArtist(artist)}
                            style={{
                              padding: '14px',
                              background: 'rgba(255,255,255,0.03)',
                              border: '1px solid rgba(255,255,255,0.1)',
                              borderRadius: '8px',
                              marginBottom: '10px',
                              cursor: 'pointer',
                              transition: 'all 0.15s',
                            }}
                            onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,51,102,0.08)'; e.currentTarget.style.borderColor = 'rgba(255,51,102,0.5)'; }}
                            onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.03)'; e.currentTarget.style.borderColor = 'rgba(255,255,255,0.1)'; }}
                          >
                            <div style={{ fontSize: '15px', fontWeight: 600 }}>{artist.name}</div>
                            <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.4)' }}>{artist.location}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {loadingArtistDocs && (
                  <p style={{ fontSize: '13px', color: 'rgba(255,255,255,0.4)', textAlign: 'center', padding: '20px' }}>{t('chat.loading')}</p>
                )}

                {!needsArtistSelector && !loadingArtistDocs && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    {currentUser.role === 'AGENT' && selectedArtistForDocs && (
                      <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.4)' }}>
                        {t('chat.sharingOnBehalfOf')} <strong style={{ color: '#fff' }}>{selectedArtistForDocs.name}</strong> · <button onClick={() => setSelectedArtistForDocs(null)} style={{ background: 'transparent', border: 'none', color: '#FF6B88', cursor: 'pointer', padding: 0, textDecoration: 'underline' }}>{t('chat.change')}</button>
                      </div>
                    )}
                    {categories.map((cat) => {
                      const docs = docsOwner?.documents?.[cat.key] || [];
                      return (
                        <div key={cat.key} style={{
                          border: '1px solid rgba(255,255,255,0.1)',
                          borderRadius: '10px',
                          padding: '14px',
                          background: 'rgba(255,255,255,0.02)',
                        }}>
                          <strong className="block mb-2.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-white/60">{catLabel(cat.key, t)}</strong>
                          {docs.length === 0 ? (
                            <p style={{ fontSize: '12px', color: 'rgba(255,255,255,0.45)', margin: 0 }}>
                              {t('chat.noDocsInLibrary', {
                                label: catLabel(cat.key, t).toLowerCase(),
                                library: currentUser.role === 'AGENT'
                                  ? t('chat.libraryOf', { name: selectedArtistForDocs?.name || t('chat.their') })
                                  : t('chat.yourLibrary'),
                              })} <strong>{t(currentUser.role === 'AGENT' ? 'chat.manageDocsPathAgent' : 'chat.manageDocsPath')}</strong>.
                            </p>
                          ) : (
                            docs.map((doc) => (
                              <div
                                key={doc.id}
                                onClick={() => handleSendDocument(doc, cat.key)}
                                title={doc.title}
                                style={{
                                  padding: '10px 12px',
                                  border: '1px solid rgba(255,255,255,0.08)',
                                  borderRadius: '6px',
                                  marginBottom: '6px',
                                  cursor: 'pointer',
                                  fontSize: '13px',
                                  fontWeight: 500,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  transition: 'all 0.15s',
                                }}
                                onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(222,42,87,0.08)'; e.currentTarget.style.borderColor = 'rgba(222,42,87,0.5)'; }}
                                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)'; }}
                              >
                                {doc.title}
                              </div>
                            ))
                          )}
                        </div>
                      );
                    })}

                    <div style={{
                      border: '1px solid rgba(255,255,255,0.1)',
                      borderRadius: '10px',
                      padding: '14px',
                      background: 'rgba(255,255,255,0.02)',
                    }}>
                      <strong className="block mb-2.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-white/60">{t('chat.otherFile')}</strong>
                      <input
                        type="file"
                        accept="application/pdf,image/*"
                        style={{ display: 'none' }}
                        ref={otherFileInputRef}
                        onChange={(e) => handleSendOtherFile(e.target.files?.[0])}
                      />
                      <button
                        type="button"
                        onClick={() => otherFileInputRef.current?.click()}
                        style={{
                          width: '100%',
                          padding: '10px 12px',
                          border: '1px dashed rgba(255,255,255,0.28)',
                          borderRadius: '10px',
                          background: 'transparent',
                          color: '#fff',
                          fontSize: '11px',
                          fontWeight: 600,
                          letterSpacing: '0.12em',
                          textTransform: 'uppercase',
                          cursor: 'pointer',
                        }}
                      >
                        {t('chat.uploadPdfOrImage')}
                      </button>
                      <p style={{ fontSize: '11px', color: 'rgba(255,255,255,0.45)', margin: '6px 0 0 0' }}>
                        {t('chat.adHocFileNote')}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div></OverlayPortal>
        );
      })()}

      {/* Sign Contract Modal */}
      {showSignContractModal && selectedContractData && (
        <SignContractModal
          isOpen={showSignContractModal}
          onClose={() => {
            setShowSignContractModal(false);
            setSelectedContractData(null);
          }}
          onSign={async (signatureData) => {
            try {
              const token = localStorage.getItem('token');
              await contractService.signContract(
                selectedContractData.dealId,
                currentUser.id,
                signatureData,
                token
              );
              appAlert(t('chat.contractSignedSuccess'));
              await fetchMessages();
              setShowSignContractModal(false);
              setSelectedContractData(null);
            } catch (err) {
              throw new Error(serverErrorText(err, t, t('chat.failedToSignContract')));
            }
          }}
          contractUrl={selectedContractData.contractUrl}
          dealId={selectedContractData.dealId}
          senderName={selectedContractData.senderName}
          signerCapacity={deriveSignerCapacity(selectedContractData.deal, currentUser)}
          signerLabel={signerCapacityLabel(selectedContractData.deal, currentUser)}
          initiallyViewed={!!selectedContractData.initiallyViewed}
          viewConfirmedSignal={viewConfirmedSignal}
          onContractViewed={async () => {
            // Fired only after the PDF actually loaded — write the
            // server-side view record at the same point.
            try {
              await contractService.trackContractView(
                selectedContractData.dealId,
                currentUser.id,
                0,
                localStorage.getItem('token')
              );
            } catch (err) {
              console.error('Failed to track view:', err);
            }
          }}
          onOpenContract={() => setPdfViewerUrl(getFullUrl(selectedContractData.contractUrl))}
        />
      )}

      {/* Contract Viewer Modal */}
      {showContractViewer && selectedContractData && (
        <ContractViewer
          isOpen={showContractViewer}
          onClose={() => {
            setShowContractViewer(false);
            setSelectedContractData(null);
          }}
          contractUrl={selectedContractData.contractUrl}
          dealId={selectedContractData.dealId}
          onTrackView={async (viewDuration) => {
            try {
              const token = localStorage.getItem('token');
              await contractService.trackContractView(
                selectedContractData.dealId,
                currentUser.id,
                viewDuration,
                token
              );
            } catch (err) {
              console.error('Failed to track contract view:', err);
            }
          }}
        />
      )}

      {/* Add Contract Modal */}
      {showAddContractModal && (
        <AddContractModal
          isOpen={showAddContractModal}
          onClose={() => {
            setShowAddContractModal(false);
            // Clear artist profile when closing modal
            if (currentUser.role === 'AGENT') {
              setSelectedArtistForDocs(null);
            }
          }}
          onDraftFromTemplate={() => {
            setShowAddContractModal(false);
            setDraftContractDeal(selectedOffer);
          }}
          existingContracts={
            selectedOffer?.artistId && selectedArtistForDocs
              ? selectedArtistForDocs?.documents?.contracts || []
              : currentUser?.documents?.contracts || []
          }
          onSave={async (contractData) => {
            // Hand the chosen contract to the sign-and-send modal so the
            // sender can pre-sign before delivery.
            setPendingContractToSign({
              documentData: {
                id: contractData.existingContract?.id || Date.now().toString(),
                title: contractData.title,
                url: contractData.url,
                file: contractData.file,
                type: contractData.type,
              },
              deal: selectedOffer,
            });
            setShowAddContractModal(false);
          }}
        />
      )}

      <DraftContractModal
        isOpen={!!draftContractDeal}
        deal={draftContractDeal}
        currentUser={currentUser}
        onClose={() => setDraftContractDeal(null)}
        onReady={(documentData) => setPendingContractToSign({ documentData, deal: draftContractDeal })}
      />

      <ShareDocumentsModal
        isOpen={!!shareDocsDeal}
        deal={shareDocsDeal}
        currentUser={currentUser}
        onClose={() => setShareDocsDeal(null)}
        onDealUpdated={() => { fetchMessages(); }}
      />

      {pendingContractToSign && (
        <SignContractModal
          isOpen={true}
          mode="sign-and-send"
          recipientName={deriveRecipientName(pendingContractToSign.deal, currentUser)}
          signerCapacity={deriveSignerCapacity(pendingContractToSign.deal, currentUser)}
          signerLabel={signerCapacityLabel(pendingContractToSign.deal, currentUser)}
          contractUrl={pendingContractToSign.documentData?.url}
          dealId={pendingContractToSign.deal?.id}
          onOpenContract={() => setPdfViewerUrl(getFullUrl(pendingContractToSign.documentData?.url))}
          onClose={() => setPendingContractToSign(null)}
          onSign={async (signatureData) => {
            try {
              await apiService.sendAndSignContract(
                pendingContractToSign.deal.id,
                currentUser.id,
                pendingContractToSign.documentData,
                signatureData,
              );
              setPendingContractToSign(null);
              await fetchMessages();
              appAlert(t('chat.contractSentAndSignedSuccess'));
            } catch (err) {
              throw new Error(serverErrorText(err, t, t('chat.failedToSendAndSignContract')));
            }
          }}
        />
      )}

      <ImageLightbox url={imageViewer?.url} title={imageViewer?.title} download onClose={() => setImageViewer(null)} />
      <PdfViewerModal
        url={pdfViewerUrl}
        onClose={() => { setPdfViewerUrl(null); setPdfViewerTrackDealId(null); }}
        onLoaded={() => {
          setViewConfirmedSignal((n) => n + 1);
          // Chat-card path: parent owns the server-side tracking.
          // Sign-modal path: pdfViewerTrackDealId is null and the
          // sign modal's own onContractViewed callback handles tracking.
          if (pdfViewerTrackDealId) {
            contractService.trackContractView(
              pdfViewerTrackDealId,
              currentUser.id,
              0,
              localStorage.getItem('token'),
            ).catch((err) => console.error('Failed to track view:', err));
          }
        }}
      />
    </div>
  );
};

export default ChatScreen;
