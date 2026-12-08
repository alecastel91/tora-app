import React, { useState, useEffect } from 'react';
import { useAppContext } from '../../contexts/AppContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { renderSystemText } from '../../utils/systemMessage';
import apiService from '../../services/api';
import { subscribeToInbox } from '../../services/realtime';
import LoadingGlobe from '../common/LoadingGlobe';
import LoadError from '../common/LoadError';
import { getAvatarClass } from '../../utils/roles';
import { appAlert, appConfirm } from '../../utils/dialogs';
import { isVerificationGate, serverErrorText } from '../../utils/errors';
import CountBadge from '../common/CountBadge';
import Modal from '../common/Modal';
import { FilterButton } from '../common/FilterSheet';
import { readContractModification } from '../../utils/contractModification';
import RequestFilterSetting, { REQUEST_FILTER_DEFAULT, canSetRequestFilter } from '../common/RequestFilterSetting';

// A member message's preview: a contract modification request leads with its
// label in the reader's language, as the chat bubble does.
function previewText(msg, t) {
  const { text, isMod } = readContractModification(msg);
  return isMod ? `${t('chat.contractModificationRequest')}: ${text}` : text;
}

const MessagesScreen = ({ onOpenChat, onCloseChat, chatOpen = false, isActive = true }) => {
  const { user, getConversations, acceptRequest, declineRequest } = useAppContext();
  const { t } = useLanguage();
  const [conversations, setConversations] = useState([]);
  const [connectionRequests, setConnectionRequests] = useState([]);
  // Requests that didn't pass a venue's/promoter's request filter: a folder
  // of their own, never in the tab count or the nav badge.
  const [filteredRequests, setFilteredRequests] = useState([]);
  // Agencies asking this artist to confirm they know them, plus what was
  // recently answered — so a mis-tap is findable and reversible.
  const [vouches, setVouches] = useState({ pending: [], answered: [] });
  const [vouchBusy, setVouchBusy] = useState(null);
  // The request being answered: both its buttons wait, so a double tap can't answer twice.
  const [requestBusy, setRequestBusy] = useState(null);
  const [activeTab, setActiveTab] = useState('messages'); // 'messages' or 'requests'
  const [showFiltered, setShowFiltered] = useState(false);
  const [showFilterPicker, setShowFilterPicker] = useState(false);
  // Venues and promoters choose, right here, which artists' requests reach the list.
  const canFilter = canSetRequestFilter(user?.role);

  // A notification whose subject lives on the Requests sub-tab has to land
  // there; opening the Messages tab alone shows a conversation list the item
  // will never be in.
  useEffect(() => {
    const onSubtab = (e) => { if (e.detail?.subtab) setActiveTab(e.detail.subtab); };
    window.addEventListener('tora:messages-subtab', onSubtab);
    return () => window.removeEventListener('tora:messages-subtab', onSubtab);
  }, []);
  const [loading, setLoading] = useState(false);
  // The profile whose lists last loaded. A failed load for any other profile
  // (the first, or right after a switch) shows Retry: never an empty inbox,
  // and never the previous profile's threads. A failed refresh keeps the list.
  const loadedForRef = React.useRef(null);
  const [loadFailed, setLoadFailed] = useState(false);

  // Function to fetch all data
  // Accepting a request fires two refreshes almost at once: the handler's own,
  // and the one the server's realtime broadcast triggers. A plain in-flight
  // guard silently dropped whichever arrived second — usually the one that
  // would have shown the newly-opened conversation, so the list only caught up
  // on a page refresh. Coalesce instead: remember that a refresh was asked for
  // and re-run once the current one lands, so the last state always wins.
  const inFlightRef = React.useRef(false);
  const refetchQueuedRef = React.useRef(false);
  // Callers that outlive a render (the realtime subscription, the queued
  // re-run) go through fetchRef so they always run the latest fetchData:
  // an old closure still thinks it's the first load (globe over the list)
  // or fetches for the profile that was active back then.
  const fetchRef = React.useRef(null);
  const activeIdRef = React.useRef(user?.id);
  activeIdRef.current = user?.id;

  const answerVouch = async (vouchId, confirm, { wasConfirmed = false, agentName = '' } = {}) => {
    if (vouchBusy) return;
    // Taking a confirmation back also removes them as your agent, which ends
    // their access to your bookings. Too consequential to happen on one tap.
    if (!confirm && wasConfirmed) {
      const ok = await appConfirm(
        t('verify.vouchWithdrawWarning', { name: agentName }),
        { confirmLabel: t('verify.vouchWithdrawConfirm'), danger: true },
      );
      if (!ok) return;
    }
    setVouchBusy(vouchId);
    try {
      await apiService.respondToVouch(vouchId, confirm);
      await fetchData();
    } catch (error) {
      appAlert(serverErrorText(error, t, t('verify.vouchAnswerFailed')));
    } finally {
      setVouchBusy(null);
    }
  };

  const fetchData = async ({ cover = false } = {}) => {
    if (!user || !user.id) {
      setLoading(false);
      return;
    }

    if (inFlightRef.current) {
      refetchQueuedRef.current = true;
      return;
    }
    inFlightRef.current = true;
    const uid = user.id;

    try {
      // The globe covers a profile's first load, a profile switch and a
      // Retry. Later refreshes (realtime, tab re-activation) swap data in
      // place with no flash, also while the Retry message is showing.
      if (cover || (loadedForRef.current !== uid && !loadFailed)) setLoading(true);

      // OPTIMIZED: Fetch both in parallel
      const [convos, requestsData, vouchData] = await Promise.all([
        getConversations(),
        apiService.getReceivedRequests(user.id),
        // Only artists are ever asked to vouch; skip the call for everyone else.
        user.role === 'ARTIST'
          ? apiService.getReceivedVouches(user.id).catch((err) => {
              // Not fatal to the rest of the screen, but it must not read as
              // "nothing to answer" — an agent would wait out the full TTL.
              console.error('Failed to load vouch requests:', err);
              return { vouches: [], answered: [], failed: true };
            })
          : Promise.resolve({ vouches: [], answered: [] }),
      ]);

      // Switched profile while this was loading: the answer belongs to the old one.
      if (activeIdRef.current !== uid) return;
      setConversations(convos);
      setConnectionRequests(requestsData.requests || []);
      setFilteredRequests(requestsData.filteredRequests || []);
      setVouches({ pending: vouchData.vouches || [], answered: vouchData.answered || [] });
      loadedForRef.current = uid;
      setLoadFailed(false);
    } catch (error) {
      console.error('Error fetching messages data:', error);
      if (activeIdRef.current === uid && loadedForRef.current !== uid) {
        setConversations([]);
        setConnectionRequests([]);
        setFilteredRequests([]);
        setVouches({ pending: [], answered: [] });
        setLoadFailed(true);
      }
    } finally {
      setLoading(false);
      inFlightRef.current = false;
      if (refetchQueuedRef.current) {
        refetchQueuedRef.current = false;
        fetchRef.current();
      }
    }
  };

  useEffect(() => { fetchRef.current = fetchData; });

  useEffect(() => {
    // Fetch data when component mounts or user changes
    fetchData({ cover: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Keep-mounted awareness: while this tab is hidden, don't refetch on every
  // inbox broadcast — just mark the list stale and refetch once on reveal.
  const isActiveRef = React.useRef(isActive);
  isActiveRef.current = isActive;
  useEffect(() => {
    if (isActive) {
      fetchData(); // silent after first load — cheap freshness on every visit
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive]);

  // Refetch once when a chat closes (messages were marked read there).
  // Replaces the old key-remount which refetched on open AND close.
  const prevChatOpenRef = React.useRef(chatOpen);
  useEffect(() => {
    if (prevChatOpenRef.current && !chatOpen) {
      if (isActiveRef.current) fetchData();
      // hidden tab: the unconditional refetch-on-activation covers it
    }
    prevChatOpenRef.current = chatOpen;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatOpen]);

  // Realtime: subscribe to inbox updates so the conversation list refreshes
  // automatically when a new message arrives or a request is sent.
  useEffect(() => {
    if (!user?.id) return;
    const unsubscribe = subscribeToInbox(user.id, () => {
      if (isActiveRef.current) fetchRef.current();
      // hidden tab: the unconditional refetch-on-activation covers it
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const getTimeAgo = (timestamp) => {
    const now = new Date();
    const messageTime = new Date(timestamp);
    const diffMs = now - messageTime;
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return t('messages.justNow');
    if (diffMins < 60) return t('messages.minutesShort', { n: diffMins });
    if (diffHours < 24) return t('messages.hoursShort', { n: diffHours });
    if (diffDays < 7) return t('messages.daysShort', { n: diffDays });
    return messageTime.toLocaleDateString(t('dateFormat.locale'));
  };

  const getInitial = (name) => {
    return name ? name.charAt(0).toUpperCase() : 'U';
  };


  // Obsidian Neon segmented tab (Messages / Requests) with count pill.
  const TabButton = ({ id, label, count }) => (
    <button
      className={`flex-1 flex items-center justify-center gap-[7px] py-3.5 text-[11px] font-tech font-semibold
                  uppercase tracking-[0.15em] whitespace-nowrap border-b-2 -mb-px transition-colors cursor-pointer
                  ${activeTab === id
                    ? 'text-white border-infrared'
                    : 'text-white/65 border-transparent hover:text-white'}`}
      onClick={() => { if (id !== activeTab && chatOpen) onCloseChat?.(); setActiveTab(id); }}
    >
      {label}
      <CountBadge count={count} />
    </button>
  );

  if (loading) {
    return (
      <div className="screen active messages-screen">
        <LoadingGlobe />
      </div>
    );
  }

  const totalUnread = conversations.reduce((sum, conv) => sum + (conv.unreadCount || 0), 0);

  const respond = async (request, accept) => {
    const id = request.requestId;
    if (requestBusy) return;
    setRequestBusy(id);
    try {
      if (request.type === 'REPRESENTATION_REQUEST') {
        await (accept ? apiService.acceptRepresentationRequest(id) : apiService.declineRepresentationRequest(id));
      } else {
        await (accept ? acceptRequest(id) : declineRequest(id));
      }
    } catch (error) {
      // The verification gate opens its own screen; a second alert would say the wrong thing.
      if (!isVerificationGate(error)) {
        appAlert(serverErrorText(error, t, t(accept ? 'search.failedToAcceptRequest' : 'search.failedToDeclineRequest'), { self: user.role === 'AGENT' }));
      }
    }
    // Refetch either way (a failure may mean it was already answered), and only
    // then free the buttons, so they don't come back before the card leaves.
    try {
      await fetchData();
    } finally {
      setRequestBusy(null);
    }
  };
  const nothingPending = !connectionRequests.length && !filteredRequests.length
    && !vouches.pending.length && !vouches.answered.length;

  // inFolder: a filtered request, drawn quieter inside its folder with the
  // artist's genres, so the venue sees why it landed there.
  const renderRequest = (request, inFolder = false) => (
    <div
      key={request.requestId}
      className={`rounded-2xl border p-3.5 cursor-pointer ${inFolder ? 'border-white/[0.06] bg-white/[0.02]' : 'border-white/10 bg-[#0a0a0e]'}
                 transition-colors hover:border-infrared/40 hover:bg-[#111117]`}
      onClick={() => onOpenChat && onOpenChat(request.profile)}
    >
      <div className="flex items-center gap-3">
        <div className={`message-avatar shrink-0 ${getAvatarClass(request.profile.role)}`}>
          {request.profile.avatar ? (
            <img src={request.profile.avatar} alt={request.profile.name} />
          ) : (
            getInitial(request.profile.name)
          )}
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-[15px] font-medium text-white truncate">{request.profile.name}</h3>
          {inFolder && request.profile.genres?.length > 0 ? (
            <p className="text-[11px] text-white/35 truncate mt-0.5">{request.profile.genres.join(' · ')}</p>
          ) : null}
          <p className="text-xs text-white/50 truncate mt-0.5">
            {request.type === 'REPRESENTATION_REQUEST'
              ? t('messages.representationRequest')
              : (request.message || t('messages.connectionRequest'))}
          </p>
        </div>
      </div>
      <div className="flex gap-2 mt-3">
        <button
          className="btn btn-sm btn-primary flex-1"
          disabled={requestBusy === request.requestId}
          onClick={(e) => { e.stopPropagation(); respond(request, true); }}
        >
          {t('messages.accept')}
        </button>
        <button
          className="btn btn-sm btn-outline flex-1"
          disabled={requestBusy === request.requestId}
          onClick={(e) => { e.stopPropagation(); respond(request, false); }}
        >
          {t('messages.decline')}
        </button>
      </div>
    </div>
  );

  return (
    <div className="screen active messages-screen relative isolate">
      {/* faint engineering grid fading from the top (quiet-premium backdrop) */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-48 -z-10 bg-grid
                   [mask-image:radial-gradient(70%_100%_at_50%_0%,black,transparent)]"
      />
      {/* Tab Navigation */}
      <div className="flex border-b border-white/10 mb-5 px-1">
        <TabButton
          id="messages"
          label={t('messages.title')}
          count={totalUnread}
        />
        <TabButton
          id="requests"
          label={t('messages.requests')}
          count={connectionRequests.length + vouches.pending.length}
        />
      </div>

      <div className="flex flex-col gap-3 px-4 pb-4">
        {loadFailed ? (
          <LoadError className="py-16" onRetry={() => fetchRef.current({ cover: true })} />
        ) : activeTab === 'messages' ? (
          // Messages Tab
          conversations.length > 0 ? (
            conversations.map(conv => {
              const isDeleted = conv.profile.isDeleted || false;
              const unread = conv.unreadCount > 0;
              return (
                <div
                  key={conv.profile.id}
                  className={`flex items-center gap-3 rounded-2xl border p-3.5 cursor-pointer transition-colors
                              ${unread ? 'border-infrared/30 bg-[#0e0e13]' : 'border-white/10 bg-[#0a0a0e]'}
                              ${isDeleted ? 'opacity-70' : ''} hover:border-infrared/40 hover:bg-[#111117]`}
                  onClick={() => onOpenChat && onOpenChat(conv.profile)}
                >
                  <div className={`message-avatar shrink-0 ${isDeleted ? 'avatar-deleted' : getAvatarClass(conv.profile.role)}`}>
                    {conv.profile.avatar ? (
                      <img src={conv.profile.avatar} alt={conv.profile.name} />
                    ) : (
                      getInitial(conv.profile.name)
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className={`text-[15px] truncate ${unread ? 'font-bold' : 'font-medium'}
                                    ${isDeleted ? 'text-white/40' : 'text-white'}`}>
                      {conv.profile.name}
                    </h3>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      {conv.lastMessage.isSystemMessage && conv.lastMessage.dealId && (
                        <span className="shrink-0 text-infrared/70 [&>svg]:w-3.5 [&>svg]:h-3.5">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                            <line x1="16" y1="2" x2="16" y2="6"></line>
                            <line x1="8" y1="2" x2="8" y2="6"></line>
                            <line x1="3" y1="10" x2="21" y2="10"></line>
                            <polygon points="12,11.5 13.2,14 15.8,14.3 13.9,16.1 14.4,18.7 12,17.4 9.6,18.7 10.1,16.1 8.2,14.3 10.8,14" fill="currentColor" stroke="none"></polygon>
                          </svg>
                        </span>
                      )}
                      <p className={`text-xs truncate ${unread ? 'text-white/80 font-semibold' : 'text-white/50'}
                                     ${isDeleted ? 'text-white/40' : ''}`}>
                        {conv.lastMessage.isSystemMessage
                          ? renderSystemText(conv.lastMessage.text, t, (conv.lastMessage.fromProfileId ?? conv.lastMessage.from?.id) === user?.id ? user?.name : null)
                          : previewText(conv.lastMessage, t)}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className="text-[10px] text-white/40 font-tech">{getTimeAgo(conv.lastMessage.createdAt)}</span>
                    {unread && (
                      <span className="min-w-5 h-5 px-1.5 rounded-full bg-infrared text-white text-[10px] font-semibold
                                       flex items-center justify-center shadow-[0_0_8px_rgba(255,51,102,0.5)]">
                        {conv.unreadCount}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <p className="text-center text-sm text-white/40 py-16">{t('messages.noMessages')}</p>
          )
        ) : (
          // Requests Tab — vouch requests, connection/representation requests,
          // then anything recently answered that can still be reversed.
          <>
          {canFilter && (
            <>
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0 text-[12px] text-white/50 truncate">
                  {t('requestFilter.title')}: <span className="text-white/80">{t(`requestFilter.${user?.requestFilter || REQUEST_FILTER_DEFAULT}.label`)}</span>
                </span>
                <FilterButton label={t('requestFilter.title')} onClick={() => setShowFilterPicker(true)} />
              </div>
              <Modal isOpen={showFilterPicker} onClose={() => setShowFilterPicker(false)} title={t('requestFilter.title')}>
                <RequestFilterSetting onSaved={() => setShowFilterPicker(false)} />
              </Modal>
            </>
          )}
          {vouches.pending.map((v) => (
            <div key={v.id} className="rounded-2xl border border-white/10 bg-[#0a0a0e] p-3.5">
              <div className="flex items-center gap-3">
                {v.agent?.avatar ? (
                  <img src={v.agent.avatar} alt={v.agent.name} className="w-10 h-10 rounded-xl object-cover" />
                ) : (
                  <span className={`w-10 h-10 rounded-xl flex items-center justify-center text-base font-bold text-white ${getAvatarClass('AGENT')}`}>
                    {(v.agent?.name || '?').charAt(0).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="m-0 truncate text-sm font-semibold text-white">{v.agent?.name}</p>
                  <p className="m-0 text-xs text-white/50">{t('verify.vouchQuestion')}</p>
                </div>
              </div>
              <p className="mt-2.5 mb-0 text-[12px] leading-relaxed text-white/40">{t('verify.vouchExplainer')}</p>
              <div className="flex gap-2 mt-3">
                <button
                  className="btn btn-sm btn-primary flex-1"
                  disabled={!!vouchBusy}
                  onClick={() => answerVouch(v.id, true)}
                >
                  {vouchBusy === v.id ? '...' : t('verify.vouchConfirm')}
                </button>
                <button
                  className="btn btn-sm btn-outline flex-1"
                  disabled={!!vouchBusy}
                  onClick={() => answerVouch(v.id, false)}
                >
                  {t('verify.vouchDecline')}
                </button>
              </div>
            </div>
          ))}

          {vouches.answered.map((v) => (
            <div key={v.id} className="rounded-2xl border border-white/[0.07] bg-[#08080b] p-3.5">
              <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-white/70">{v.agent?.name}</span>
                  <span className="block text-[11px] text-white/35">
                    {v.status === 'CONFIRMED' ? t('verify.vouchYouConfirmed') : t('verify.vouchYouDeclined')}
                  </span>
                </span>
                <button
                  className="btn btn-sm btn-outline shrink-0"
                  disabled={!!vouchBusy}
                  onClick={() => answerVouch(v.id, v.status !== 'CONFIRMED', {
                    wasConfirmed: v.status === 'CONFIRMED',
                    agentName: v.agent?.name || '',
                  })}
                >
                  {vouchBusy === v.id
                    ? '...'
                    : (v.status === 'CONFIRMED' ? t('verify.vouchWithdraw') : t('verify.vouchUndo'))}
                </button>
              </div>
            </div>
          ))}

            {connectionRequests.map((r) => renderRequest(r))}

            {filteredRequests.length > 0 && (
              <div className="mt-2 rounded-2xl border border-white/[0.07] bg-[#08080b]">
                <button
                  type="button"
                  className="w-full flex items-center justify-between px-3.5 py-3 text-left"
                  onClick={() => setShowFiltered((v) => !v)}
                  aria-expanded={showFiltered}
                >
                  <span className="min-w-0">
                    <span className="block text-[13px] text-white/70">{t('messages.filteredRequests', { count: filteredRequests.length })}</span>
                    <span className="block text-[11px] text-white/35 mt-0.5">{t('messages.filteredRequestsHint')}</span>
                  </span>
                  <span className="shrink-0 text-white/40 text-xs ml-3">{showFiltered ? '−' : '+'}</span>
                </button>
                {/* No InlineDrawer: its height cap would clip a long folder. */}
                {showFiltered && (
                  <div className="flex flex-col gap-2.5 px-2.5 pb-2.5">
                    {filteredRequests.map((r) => renderRequest(r, true))}
                  </div>
                )}
              </div>
            )}

            {nothingPending && (
              <p className="text-center text-sm text-white/40 py-16">{t('messages.noPendingRequests')}</p>
            )}
          </>
        )}
      </div>
    </div>
  );
};

// Keep-mounted tabs re-render on every App state change; memo keeps
// hidden tabs cheap when their props are unchanged.
export default React.memo(MessagesScreen);