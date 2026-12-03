import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from './Modal';
import MakeOfferModal from './MakeOfferModal';
import LimitReachedModal from './LimitReachedModal';
import LoadingGlobe from './LoadingGlobe';
import { HandshakeIcon, InfoIcon, UserIcon } from '../../utils/icons';
import { useLanguage } from '../../contexts/LanguageContext';
import { useAppContext } from '../../contexts/AppContext';
import { appAlert } from '../../utils/dialogs';
import { isVerificationGate, connectionLimitOf, requestFailureText } from '../../utils/errors';
import { toRepEntries } from '../../utils/representation';
import apiService from '../../services/api';

// Who an offer for an artist can go to — their live agents and whether they
// take offers only through them (GET /profiles/:id/offer-route, the rule the
// server enforces) — by artist id, for a minute: the chooser opens at once
// when the screen warmed it (prefetchOfferRoute) or the booker opens it twice.
// The answer depends on who asks (blocks), so entries are per signed-in
// account (its token) and a block or unblock empties the cache.
const ROUTE_TTL_MS = 60 * 1000;
const routeCache = new Map();
const routeKeyFor = (artistId) => `${apiService.token || ''}:${artistId}`;
if (typeof window !== 'undefined') window.addEventListener('tora:blocks-changed', () => routeCache.clear());

function freshRoute(artistId) {
  const key = routeKeyFor(artistId);
  const hit = routeCache.get(key);
  if (hit && Date.now() - hit.at < ROUTE_TTL_MS) return hit;
  if (hit) routeCache.delete(key);
  return null;
}

function loadRoute(artistId) {
  const hit = freshRoute(artistId);
  if (hit) return hit.promise;
  const key = routeKeyFor(artistId);
  const entry = { at: Date.now() };
  entry.promise = apiService.getOfferRoute(artistId)
    .then((r) => { entry.value = { agents: r?.agents || [], agentOnly: !!r?.agentOnly }; return entry.value; })
    .catch((error) => { routeCache.delete(key); throw error; });
  routeCache.set(key, entry);
  return entry.promise;
}

// Whether opening the flow for this profile needs the server at all.
function needsAgentLookup(profile) {
  if (profile?.role !== 'ARTIST') return false;
  // Some lists carry no representation at all, so an empty list isn't proof.
  return !(Array.isArray(profile.representedBy) && !toRepEntries(profile.representedBy).length);
}

/** Warm the offer route before the booker taps Make an Offer. */
export function prefetchOfferRoute(profile) {
  if (needsAgentLookup(profile)) loadRoute(profile.id).catch(() => {});
}

/* Make an Offer, for every entry point. An artist with an agent first asks who
   the offer is for: some artists book certain regions themselves and have
   different agents elsewhere, so the booker chooses. Offers only go between
   connected members, so anyone not yet connected gets a connection request
   first (the server refuses the offer otherwise). */
const OfferFlow = ({ isOpen, onClose, recipientProfile, onSuccess, onOpenPremium, dockAsDrawer = false, preferCountry = null, tour = null, suggestedDate = null }) => {
  const { t } = useLanguage();
  const { connectedUsers, sentRequests, receivedRequests, sendConnectionRequest } = useAppContext();
  // The artist's agents to choose from, and whether they take offers only
  // through them (then there is no direct option). Null: no choice to make.
  const [choice, setChoice] = useState(null);
  const agents = choice?.agents || null;
  const agentOnly = !!choice?.agentOnly;
  const [loading, setLoading] = useState(false);
  const [offerTo, setOfferTo] = useState(null);
  const [connectTo, setConnectTo] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(null);
  // Bumped when the server says the artist now takes offers only through
  // their agent (the route changed since it was read): look it up again.
  const [routeKey, setRouteKey] = useState(0);
  // After that refusal the profile in hand may be stale (no agents yet when
  // it was read): ask the server once whatever it says.
  const relookRef = useRef(false);

  const recipientId = recipientProfile?.id;

  // Offer if connected, else ask to connect; a pending request just waits.
  const offerOrConnect = (profile, artist, { closeIfPending = false } = {}) => {
    if (connectedUsers.has(profile.id)) {
      setOfferTo({ profile, artist });
    } else if (sentRequests.has(profile.id) || receivedRequests.has(profile.id)) {
      appAlert(t('offerRoute.requestPending'));
      if (closeIfPending) onClose();
    } else {
      // The request says why: an offer is what the booker came here to send.
      setMessage(artist
        ? t('offerRoute.connectDraftFor', { name: profile.name, artist: artist.name })
        : t('offerRoute.connectDraft', { name: profile.name }));
      setConnectTo(profile);
    }
  };

  useEffect(() => {
    if (!isOpen || !recipientProfile) {
      setChoice(null);
      setLoading(false);
      setOfferTo(null);
      setConnectTo(null);
      setMessage('');
      setLimit(null);
      return undefined;
    }
    // The server sends live agents only, and agentOnly only with some.
    const route = (found) => {
      setLoading(false);
      if (found.agents.length) setChoice(found); else offerOrConnect(recipientProfile, undefined, { closeIfPending: true });
    };
    const forced = relookRef.current;
    relookRef.current = false;
    if (!forced && !needsAgentLookup(recipientProfile)) { route({ agents: [], agentOnly: false }); return undefined; }
    // Already read (a warm cache): no loading frame at all.
    const known = freshRoute(recipientProfile.id)?.value;
    if (known) { route(known); return undefined; }
    let cancelled = false;
    setLoading(true);
    loadRoute(recipientProfile.id)
      .then((found) => { if (!cancelled) route(found); })
      .catch(() => {
        if (cancelled) return;
        // The direct offer was just refused: never fall back to it again.
        if (forced) { setLoading(false); appAlert(t('offer.createFailed')); onClose(); return; }
        route({ agents: [], agentOnly: false });
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, recipientId, routeKey]);

  // The direct offer was refused: the artist takes offers only through their
  // agent now. Back to the choice, read fresh.
  const routeChanged = () => {
    routeCache.delete(routeKeyFor(recipientId));
    relookRef.current = true;
    setOfferTo(null);
    setChoice(null);
    setLoading(true);
    setRouteKey((k) => k + 1);
  };

  if (!isOpen || !recipientProfile) return null;

  if (offerTo) {
    return (
      <MakeOfferModal
        isOpen
        onClose={onClose}
        recipientProfile={offerTo.profile}
        presetArtist={offerTo.artist}
        onAgentOnly={routeChanged}
        onSuccess={onSuccess}
        dockAsDrawer={dockAsDrawer}
        preferCountry={preferCountry}
        tour={tour}
        suggestedDate={suggestedDate}
      />
    );
  }

  const sendRequest = async () => {
    if (!message.trim()) {
      appAlert(t('search.pleaseWriteMessage'));
      return;
    }
    setBusy(true);
    try {
      await sendConnectionRequest(connectTo.id, message.trim());
      appAlert(agents && connectTo.id !== recipientProfile.id
        ? t('offerRoute.connectSent', { name: connectTo.name, artist: recipientProfile.name })
        : t('search.connectionRequestSent', { name: connectTo.name }));
      onClose();
    } catch (error) {
      const reached = connectionLimitOf(error);
      if (reached) setLimit(reached);
      else if (!isVerificationGate(error)) appAlert(requestFailureText(error, t));
    } finally {
      setBusy(false);
    }
  };

  if (connectTo) {
    return createPortal(
      <div className="message-modal-overlay" onClick={onClose}>
        <div className="message-modal-bottom" onClick={(e) => e.stopPropagation()}>
          <h2 className="message-modal-title">{t('search.sendMessageTo')} {connectTo.name}</h2>
          <p className="modal-description">{t('offerRoute.connectHint', { name: connectTo.name })}</p>
          <textarea
            placeholder={t('messages.writeMessage')}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows="5"
            maxLength={500}
            className="message-textarea-bottom"
          />
          <div className="message-modal-actions">
            <button type="button" className="btn btn-outline btn-modal-cancel" onClick={() => (agents ? setConnectTo(null) : onClose())}>
              {t(agents ? 'offerRoute.back' : 'editProfile.cancel')}
            </button>
            <button type="button" className="btn btn-primary btn-modal-send" disabled={busy} onClick={sendRequest}>
              {busy ? '...' : t('search.connect')}
            </button>
          </div>
        </div>
        {limit && <LimitReachedModal type="connections" data={limit} onClose={() => setLimit(null)} onOpenPremium={onOpenPremium} />}
      </div>,
      document.body,
    );
  }

  // Something on screen at once: the tap is answered before the server is.
  if (loading) {
    return (
      <Modal isOpen onClose={onClose}>
        <LoadingGlobe label={t('common.loading')} className="py-10" />
      </Modal>
    );
  }

  if (!agents) return null;

  const artistConnected = connectedUsers.has(recipientProfile.id);
  const artistPending = !artistConnected && (sentRequests.has(recipientProfile.id) || receivedRequests.has(recipientProfile.id));

  return (
    <Modal isOpen onClose={onClose}>
      <div className="connection-choice-modal">
        <h2>{t('offerRoute.title')}</h2>
        <div className="info-banner">
          <InfoIcon />
          <span>{t(agentOnly ? 'offerRoute.agentOnly' : agents.length === 1 ? 'offerRoute.representedOne' : 'offerRoute.representedMany', { artist: recipientProfile.name })}</span>
        </div>

        {agents.map((agent) => {
          const connected = connectedUsers.has(agent.id);
          const pending = !connected && (sentRequests.has(agent.id) || receivedRequests.has(agent.id));
          const place = [agent.city, agent.country].filter(Boolean).join(', ');
          const titleKey = connected ? 'offerRoute.sendToAgent' : pending ? 'offerRoute.requestPending' : 'offerRoute.connectFirst';
          return (
            <button
              key={agent.id}
              type="button"
              className="connection-option agent-option"
              disabled={pending}
              onClick={() => offerOrConnect(
                { ...agent, location: place },
                { profileId: recipientProfile.id, name: recipientProfile.name },
              )}
            >
              <div className="option-icon"><HandshakeIcon /></div>
              <div className="option-content">
                <div className="option-title">{t(titleKey)}</div>
                <div className="option-name">{agent.name}</div>
                {place && <div className="option-description">{place}</div>}
              </div>
            </button>
          );
        })}

        {!agentOnly && (
          <button
            type="button"
            className="connection-option artist-option"
            disabled={artistPending}
            onClick={() => offerOrConnect(recipientProfile)}
          >
            <div className="option-icon"><UserIcon /></div>
            <div className="option-content">
              <div className="option-title">{t(artistConnected ? 'offerRoute.sendDirect' : artistPending ? 'offerRoute.requestPending' : 'offerRoute.connectArtistFirst')}</div>
              <div className="option-name">{recipientProfile.name}</div>
              <div className="option-description">{t('offerRoute.directHint')}</div>
            </div>
          </button>
        )}

        <button type="button" className="btn btn-secondary btn-full" onClick={onClose}>
          {t('editProfile.cancel')}
        </button>
      </div>
    </Modal>
  );
};

export default OfferFlow;
