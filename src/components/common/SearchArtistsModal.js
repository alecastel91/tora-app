import React, { useState, useEffect } from 'react';
import OverlayPortal from './OverlayPortal';
import { appAlert } from '../../utils/dialogs';
import { isVerificationGate, requestFailureText, connectionLimitOf, agentActionErrorText } from '../../utils/errors';
import { useAppContext } from '../../contexts/AppContext';
import LimitReachedModal from './LimitReachedModal';
import { CloseIcon } from '../../utils/icons';
import apiService from '../../services/api';
import ViewProfileScreen from '../screens/ViewProfileScreen';
import LoadingGlobe from './LoadingGlobe';
import { useLanguage } from '../../contexts/LanguageContext';
import { profileRoleLabel } from '../../utils/roles';
import { useNativeDesktop } from '../../utils/desktopV2';

const SearchArtistsModal = ({ onClose, onSelectArtist, currentAgentId, onOpenPremium }) => {
  // The shared connect path: it announces a travel alert when the request's
  // like arms one and refreshes the app-wide sent list. currentAgentId is always
  // the active profile here, which is who that path sends from.
  const { sendConnectionRequest } = useAppContext();
  const [connectionLimit, setConnectionLimit] = useState(null);
  const nativeDesktop = useNativeDesktop(); // desktop-v3.css .d3-agents
  const { t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [artists, setArtists] = useState([]);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [viewingProfile, setViewingProfile] = useState(null);
  const [sentRequestIds, setSentRequestIds] = useState(new Set());
  const [acceptedRequestIds, setAcceptedRequestIds] = useState(new Set());
  const [declinedRequestIds, setDeclinedRequestIds] = useState(new Set());
  const [connectedIds, setConnectedIds] = useState(new Set());
  const [pendingConnectionIds, setPendingConnectionIds] = useState(new Set());
  const [sending, setSending] = useState(false);
  const [showMessageModal, setShowMessageModal] = useState(false);
  const [selectedArtist, setSelectedArtist] = useState(null);
  const [messageText, setMessageText] = useState('');
  const [showConnectionModal, setShowConnectionModal] = useState(false);
  const [connectionMessage, setConnectionMessage] = useState('');
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [reviewingRequest, setReviewingRequest] = useState(null);
  const [receivedRequestIds, setReceivedRequestIds] = useState(new Set());

  // Fetch sent requests on mount (but NOT the full artist list — search only)
  useEffect(() => {
    console.log('[SearchArtistsModal] Mounting - fetching request data for agent:', currentAgentId);
    fetchSentRequests();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Run on mount

  const fetchSentRequests = async () => {
    try {
      const data = await apiService.getProfileData(currentAgentId);

      console.log('[SearchArtistsModal] Profile data received:', {
        agentId: currentAgentId,
        sentRequestsCount: data.sentRequests?.length,
        receivedRequestsCount: data.requests?.length,
        representingArtistsCount: data.profile?.representingArtists?.length
      });

      // Extract IDs of artists we've sent PENDING representation requests to
      const sentRequestedArtistIds = (data.sentRequests || [])
        .filter(req => req.type === 'REPRESENTATION_REQUEST' && req.status === 'PENDING')
        .map(req => String(req.to.id || req.to));

      // Extract IDs of artists who sent us PENDING representation OR connection requests
      const receivedRepRequestArtistIds = (data.requests || [])
        .filter(req => req.type === 'REPRESENTATION_REQUEST' && req.status === 'PENDING')
        .map(req => String(req.from.id || req.from));

      const receivedConnRequestArtistIds = (data.requests || [])
        .filter(req => req.type === 'CONNECTION_REQUEST' && req.status === 'PENDING')
        .map(req => String(req.from.id || req.from));

      const receivedRequestedArtistIds = [...receivedRepRequestArtistIds, ...receivedConnRequestArtistIds];

      // Extract IDs from representingArtists array (source of truth for accepted representations)
      const representedArtistIds = (data.profile?.representingArtists || [])
        .map(artist => String(artist.profileId));

      console.log('[SearchArtistsModal] representingArtists:', data.profile?.representingArtists);
      console.log('[SearchArtistsModal] representedArtistIds:', representedArtistIds);

      // Also check ACCEPTED requests for backward compatibility
      const acceptedRequestedArtistIds = (data.sentRequests || [])
        .filter(req => req.type === 'REPRESENTATION_REQUEST' && req.status === 'ACCEPTED')
        .map(req => String(req.to.id || req.to));

      const acceptedReceivedArtistIds = (data.requests || [])
        .filter(req => req.type === 'REPRESENTATION_REQUEST' && req.status === 'ACCEPTED')
        .map(req => String(req.from.id || req.from));

      // Combine both sent and received pending requests
      const allPendingRequestIds = [...sentRequestedArtistIds, ...receivedRequestedArtistIds];

      // Combine all accepted: from representingArtists array + ACCEPTED requests
      const allAcceptedRequestIds = [...representedArtistIds, ...acceptedRequestedArtistIds, ...acceptedReceivedArtistIds];

      console.log('[SearchArtistsModal] allAcceptedRequestIds:', allAcceptedRequestIds);

      setSentRequestIds(new Set(allPendingRequestIds));
      setAcceptedRequestIds(new Set(allAcceptedRequestIds));
      setReceivedRequestIds(new Set(receivedRequestedArtistIds)); // Track received requests separately

      // Extract IDs of artists who DECLINED our representation requests
      const declinedArtistIds = (data.sentRequests || [])
        .filter(req => req.type === 'REPRESENTATION_REQUEST' && req.status === 'REJECTED')
        .map(req => String(req.to.id || req.to));
      setDeclinedRequestIds(new Set(declinedArtistIds));

      // Extract IDs of artists we're connected to
      // Use connectedProfileIds from backend (already processed)
      const connectedArtistIds = (data.connectedProfileIds || []).map(id => String(id));

      console.log('[SearchArtistsModal] Connection data:', {
        connectedProfileIdsCount: connectedArtistIds.length,
        connectedIds: connectedArtistIds
      });

      setConnectedIds(new Set(connectedArtistIds));

      // Extract IDs of artists with pending connection requests
      const pendingConnectionArtistIds = (data.sentRequests || [])
        .filter(req => req.type === 'CONNECTION_REQUEST' && req.status === 'PENDING')
        .map(req => String(req.to.id || req.to));
      setPendingConnectionIds(new Set(pendingConnectionArtistIds));

      console.log('[SearchArtistsModal] Final state:', {
        connectedCount: connectedArtistIds.length,
        pendingCount: pendingConnectionArtistIds.length,
        representationRequestsCount: allPendingRequestIds.length,
        acceptedRepresentationCount: allAcceptedRequestIds.length,
        representedArtistIds: representedArtistIds,
        acceptedRequestIds: [...acceptedRequestedArtistIds, ...acceptedReceivedArtistIds],
        allAcceptedIds: allAcceptedRequestIds
      });
    } catch (error) {
      console.error('[SearchArtistsModal] Error fetching sent requests:', error);
    }
  };

  const fetchArtists = async (query = '') => {
    setLoading(true);
    try {
      const params = {
        roles: 'ARTIST' // Only search for artists
      };

      if (query) {
        params.search = query;
      }

      const response = await apiService.searchProfiles(params);
      const profiles = response.profiles || response || [];

      // Filter out current agent's profile (just in case)
      const filteredArtists = (profiles || []).filter(profile => {
        const profileId = profile.id;
        return profileId !== currentAgentId;
      });

      setArtists(filteredArtists);
      setHasSearched(true);
    } catch (error) {
      console.error('Error fetching artists:', error);
      setArtists([]);
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = (e) => {
    e.preventDefault();
    fetchArtists(searchQuery);
  };

  const handleSearchInputChange = (e) => {
    const value = e.target.value;
    setSearchQuery(value);

    // Clear results when input is cleared
    if (value.length === 0) {
      setArtists([]);
      setHasSearched(false);
    }
  };

  const getInitial = (name) => {
    return name ? name.charAt(0).toUpperCase() : 'A';
  };

  const handleCardClick = (artist) => {
    console.log('[SearchArtistsModal] Card clicked, opening profile:', artist.id);
    setViewingProfile(artist);  // Pass full artist object
  };

  const handleConnectClick = (artist) => {
    // Show connection modal when user clicks "Connect"
    setSelectedArtist(artist);
    setConnectionMessage(''); // Reset message
    setShowConnectionModal(true);
  };

  const handleRequestClick = (artist) => {
    // Show message modal when user clicks "Send Request"
    setSelectedArtist(artist);
    setMessageText(''); // Reset message
    setShowMessageModal(true);
  };

  const handleSendRequest = async () => {
    if (!selectedArtist) return;

    setSending(true);
    try {
      const artistId = selectedArtist.id;

      // Call the parent's onSelectArtist function with the artist and message
      await onSelectArtist(selectedArtist, messageText);

      // Update local state to show "Requested" immediately
      setSentRequestIds(prev => new Set([...prev, artistId]));

      // Close the message modal
      setShowMessageModal(false);
      setSelectedArtist(null);
      setMessageText('');

      // Refetch data to update UI
      await fetchSentRequests();

    } catch (error) {
      console.error('Error in handleSendRequest:', error);
      // The agent sending is the one whose roster rule applies.
      if (!isVerificationGate(error)) appAlert(agentActionErrorText(error, t, t('auth.somethingWentWrong')));
    } finally {
      setSending(false);
    }
  };

  const handleSendConnection = async () => {
    if (!selectedArtist) return;
    // The server refuses a request with no message; say so instead of a vague failure.
    if (!connectionMessage.trim()) { appAlert(t('search.pleaseWriteMessage')); return; }

    setSending(true);
    try {
      const artistId = selectedArtist.id;

      // Send connection request (from currentAgentId to artistId)
      await sendConnectionRequest(artistId, connectionMessage.trim());

      // Update local state to show "Requested" immediately
      setPendingConnectionIds(prev => new Set([...prev, artistId]));

      // Close the connection modal
      setShowConnectionModal(false);
      setSelectedArtist(null);
      setConnectionMessage('');

      // Refetch data to update UI
      await fetchSentRequests();

    } catch (error) {
      console.error('Error sending connection request:', error);
      const limit = connectionLimitOf(error);
      if (limit) {
        setShowConnectionModal(false);
        setConnectionLimit(limit);
      } else if (!isVerificationGate(error)) {
        appAlert(requestFailureText(error, t, 'findArtist.failedToSendConnection'));
      }
    } finally {
      setSending(false);
    }
  };

  const handleCancelConnection = () => {
    setShowConnectionModal(false);
    setSelectedArtist(null);
    setConnectionMessage('');
  };

  const handleCancelMessage = () => {
    setShowMessageModal(false);
    setSelectedArtist(null);
    setMessageText('');
  };

  const handleReviewClick = async (artist) => {
    try {
      const artistId = String(artist.id);
      // Fetch the full profile data to get the request details
      const data = await apiService.getProfileData(currentAgentId);

      // Find the request from this artist (either representation or connection)
      const request = (data.requests || []).find(req => {
        const fromId = String(req.from.id || req.from);
        return fromId === artistId &&
               (req.type === 'REPRESENTATION_REQUEST' || req.type === 'CONNECTION_REQUEST') &&
               req.status === 'PENDING';
      });

      if (request) {
        setReviewingRequest(request);
        setSelectedArtist(artist);
        setShowReviewModal(true);
      }
    } catch (error) {
      console.error('Error fetching request details:', error);
    }
  };

  const handleAcceptRepresentation = async () => {
    if (!reviewingRequest || !selectedArtist) return;

    setSending(true);
    try {
      const requestId = reviewingRequest.id;
      const artistId = String(selectedArtist.id);

      await apiService.acceptRequestByType(reviewingRequest);

      // Update local state based on request type
      if (reviewingRequest.type === 'CONNECTION_REQUEST') {
        // For connection requests, update connected state
        setConnectedIds(prev => new Set([...prev, artistId]));
      } else {
        // For representation requests, update accepted state
        setAcceptedRequestIds(prev => new Set([...prev, artistId]));
      }

      // Remove from received and sent request lists
      setReceivedRequestIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(artistId);
        return newSet;
      });
      setSentRequestIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(artistId);
        return newSet;
      });

      // Close modal
      setShowReviewModal(false);
      setReviewingRequest(null);
      setSelectedArtist(null);

      // Refetch data to update UI
      await fetchSentRequests();

    } catch (error) {
      console.error('Error accepting request:', error);
      appAlert(t('findArtist.failedToAccept'));
    } finally {
      setSending(false);
    }
  };

  const handleDeclineRepresentation = async () => {
    if (!reviewingRequest || !selectedArtist) return;

    setSending(true);
    try {
      const requestId = reviewingRequest.id;

      await apiService.declineRequestByType(reviewingRequest);

      // Update local state
      const artistId = String(selectedArtist.id);
      setDeclinedRequestIds(prev => new Set([...prev, artistId]));
      setReceivedRequestIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(artistId);
        return newSet;
      });
      setSentRequestIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(artistId);
        return newSet;
      });

      // Close modal
      setShowReviewModal(false);
      setReviewingRequest(null);
      setSelectedArtist(null);

      // Refetch data to update UI
      await fetchSentRequests();

    } catch (error) {
      console.error('Error declining representation request:', error);
      appAlert(t('findArtist.failedToDecline'));
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      {/* Main Search Modal */}
      <div className={`screen active search-artists-screen${nativeDesktop ? ' d3-agents' : ''}`}>
        <div className="search-agents-header">
          <button className="back-btn" onClick={onClose}>
            {nativeDesktop ? <CloseIcon /> : (
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M19 12H5M12 19l-7-7 7-7"/>
              </svg>
            )}
          </button>
          <h1>{t('findArtist.title')}</h1>
          <div style={{ width: '24px' }}></div>
        </div>

        <div className="search-agents-content">
          {/* Search Bar */}
          <form onSubmit={handleSearch} className="search-form">
            <input
              type="text"
              placeholder={t('findArtist.searchPlaceholder')}
              value={searchQuery}
              onChange={handleSearchInputChange}
              className="search-input"
            />
            <button type="submit" className="btn btn-primary">
              {t('findArtist.search')}
            </button>
          </form>

          {/* Loading State */}
          {loading && (
            <LoadingGlobe label={t('findArtist.searchingArtists')} />
          )}

          {/* Prompt to search */}
          {!loading && !hasSearched && (
            <div className="empty-state">
              <p>{t('findArtist.prompt')}</p>
            </div>
          )}

          {/* Results */}
          {!loading && hasSearched && (
            <div className="artists-list">
              {artists.length === 0 ? (
                <div className="empty-state">
                  <p>{t('findArtist.noArtistsFound')}</p>
                  {searchQuery && (
                    <p className="empty-state-hint">{t('findArtist.tryDifferentSearch')}</p>
                  )}
                </div>
              ) : (
                <>
                  {/* Info banner about connection requirement */}
                  <div className="info-banner" style={{
                    padding: '12px 16px',
                    marginBottom: '16px',
                    backgroundColor: 'rgba(255, 51, 102, 0.1)',
                    border: '1px solid rgba(255, 51, 102, 0.3)',
                    borderRadius: '8px',
                    fontSize: '14px',
                    color: 'rgba(255,255,255,0.6)'
                  }}>
                    {t('findArtist.connectionRequirement')}
                  </div>

                  <div className="results-header">
                    <p>{artists.length === 1 ? t('findArtist.artistFound', { count: artists.length }) : t('findArtist.artistsFound', { count: artists.length })}</p>
                  </div>
                  {artists.map((artist) => {
                    const artistId = String(artist.id);
                    const hasRequested = sentRequestIds.has(artistId);
                    const hasAccepted = acceptedRequestIds.has(artistId);
                    const wasDeclined = declinedRequestIds.has(artistId);
                    const isConnected = connectedIds.has(artistId);

                    console.log('[SearchArtistsModal] Checking artist:', artist.name, artistId, 'hasAccepted:', hasAccepted, 'acceptedRequestIds:', [...acceptedRequestIds]);

                    // Simplified button logic: always show Send Request (greyed out if not connected)
                    let buttonText = t('findArtist.sendRequest');
                    let buttonClass = 'btn-primary';
                    let buttonDisabled = false;
                    let buttonAction = () => handleRequestClick(artist);

                    if (hasAccepted) {
                      buttonText = t('findArtist.represented');
                      buttonClass = 'btn-success';
                      buttonDisabled = true;
                      buttonAction = null;
                    } else if (wasDeclined) {
                      buttonText = t('findArtist.declined');
                      buttonClass = 'btn-secondary';
                      buttonDisabled = true;
                      buttonAction = null;
                    } else if (hasRequested) {
                      // Already sent representation request
                      buttonText = t('findArtist.pending');
                      buttonClass = 'btn-secondary';
                      buttonDisabled = true;
                      buttonAction = null;
                    } else if (!isConnected) {
                      // Not connected - grey out the button
                      buttonText = t('findArtist.sendRequest');
                      buttonClass = 'btn-disabled';
                      buttonDisabled = true;
                      buttonAction = null;
                    }

                    return (
                      <div key={artistId} className="artist-item clickable" onClick={() => handleCardClick(artist)}>
                        <div className="artist-info">
                          <div className="artist-avatar">
                            {artist.avatar ? (
                              <img src={artist.avatar} alt={artist.name} />
                            ) : (
                              getInitial(artist.name)
                            )}
                          </div>
                          <div className="artist-details">
                            <h4>{artist.name}</h4>
                            <p className="artist-location">{artist.location}</p>
                          </div>
                        </div>
                        <button
                          className={`btn btn-sm ${buttonClass}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!buttonDisabled && buttonAction) {
                              buttonAction();
                            }
                          }}
                          disabled={buttonDisabled}
                        >
                          {buttonText}
                        </button>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Profile View Modal - rendered on top */}
      {/* Portaled: the finder is itself a fixed overlay, so a sibling viewer
          would paint beneath it. */}
      {viewingProfile && (
        <OverlayPortal>
          <ViewProfileScreen
            profile={viewingProfile}
            from="search"
            onClose={() => setViewingProfile(null)}
          />
        </OverlayPortal>
      )}

      {/* Connection Modal - rendered on top of everything */}
      {showConnectionModal && selectedArtist && (
        <OverlayPortal><div className="modal-overlay" onClick={handleCancelConnection}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{t('findArtist.connectWith', { name: selectedArtist.name })}</h2>
              <button className="close-btn" onClick={handleCancelConnection}>
                <CloseIcon />
              </button>
            </div>

            <div className="modal-body">
              <p className="modal-description">
                {t('findArtist.sendConnectionRequestTo')} <strong>{selectedArtist.name}</strong>
              </p>

              <div className="form-group">
                <label>{t('findArtist.messageOptional')}</label>
                <textarea
                  value={connectionMessage}
                  onChange={(e) => setConnectionMessage(e.target.value)}
                  placeholder={t('findArtist.connectionPlaceholder')}
                  rows={5}
                  className="form-control"
                  maxLength={500}
                />
                <small className="character-count">{connectionMessage.length}/500</small>
              </div>
            </div>

            <div className="modal-footer">
              <button
                className="btn btn-outline"
                onClick={handleCancelConnection}
                disabled={sending}
              >
                {t('findArtist.cancel')}
              </button>
              <button
                className="btn btn-primary"
                onClick={handleSendConnection}
                disabled={sending}
              >
                {sending ? t('findArtist.sending') : t('findArtist.connect')}
              </button>
            </div>
          </div>
        </div></OverlayPortal>
      )}

      {/* Message Modal - rendered on top of everything */}
      {showMessageModal && selectedArtist && (
        <OverlayPortal><div className="modal-overlay rep-request-modal" onClick={handleCancelMessage}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{t('findArtist.sendRepresentationRequest')}</h2>
              <button className="close-btn" onClick={handleCancelMessage}>
                <CloseIcon />
              </button>
            </div>

            <div className="modal-body">
              <p className="modal-description">
                {t('findArtist.sendingRepRequestTo')}<br /><strong>{selectedArtist.name}</strong>
              </p>

              <div className="form-group">
                <label>{t('findArtist.messageOptional')}</label>
                <textarea
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  placeholder={t('findArtist.messagePlaceholder')}
                  rows={5}
                  className="form-control"
                  maxLength={500}
                />
                <small className="character-count">{messageText.length}/500</small>
              </div>
            </div>

            <div className="modal-footer">
              <button
                className="btn btn-outline"
                onClick={handleCancelMessage}
                disabled={sending}
              >
                {t('findArtist.cancel')}
              </button>
              <button
                className="btn btn-primary"
                onClick={handleSendRequest}
                disabled={sending}
              >
                {sending ? t('findArtist.sending') : t('findArtist.sendRequest')}
              </button>
            </div>
          </div>
        </div></OverlayPortal>
      )}

      {/* Review Representation Request Modal */}
      {showReviewModal && selectedArtist && reviewingRequest && (
        <OverlayPortal><div className="modal-overlay" onClick={() => {
          setShowReviewModal(false);
          setSelectedArtist(null);
          setReviewingRequest(null);
        }}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>
                {reviewingRequest.type === 'CONNECTION_REQUEST'
                  ? t('findArtist.connectionRequestFrom', { name: selectedArtist.name })
                  : t('findArtist.representationRequestFrom', { name: selectedArtist.name })}
              </h2>
              <button className="close-btn" onClick={() => {
                setShowReviewModal(false);
                setSelectedArtist(null);
                setReviewingRequest(null);
              }}>
                <CloseIcon />
              </button>
            </div>

            <div className="modal-body">
              <div className="review-modal-profile">
                <div className="artist-avatar">
                  {selectedArtist.avatar ? (
                    <img src={selectedArtist.avatar} alt={selectedArtist.name} />
                  ) : (
                    getInitial(selectedArtist.name)
                  )}
                </div>
                <div className="review-modal-info">
                  <h3>{selectedArtist.name}</h3>
                  <p className="artist-location">{selectedArtist.location}</p>
                  <span className={`role-badge ${selectedArtist.role.toLowerCase()}`}>
                    {profileRoleLabel(selectedArtist, t)}
                  </span>
                </div>
              </div>

              {reviewingRequest.message && reviewingRequest.message.trim() ? (
                <div className="review-modal-message">
                  <label>{t('findArtist.messageLabel')}</label>
                  <div className="message-content">{reviewingRequest.message}</div>
                </div>
              ) : (
                <div className="review-modal-message">
                  <p className="system-message-text">
                    {reviewingRequest.type === 'CONNECTION_REQUEST'
                      ? t('findArtist.wantsToConnect', { name: selectedArtist.name })
                      : t('findArtist.wantsYouToRepresentThem', { name: selectedArtist.name })}
                  </p>
                </div>
              )}
            </div>

            <div className="modal-footer">
              <button
                className="btn btn-outline"
                onClick={handleDeclineRepresentation}
                disabled={sending}
              >
                {sending ? t('findArtist.processing') : t('findArtist.decline')}
              </button>
              <button
                className="btn btn-primary"
                onClick={handleAcceptRepresentation}
                disabled={sending}
              >
                {sending ? t('findArtist.processing') : t('findArtist.accept')}
              </button>
            </div>
          </div>
        </div></OverlayPortal>
      )}

      {connectionLimit && (
        <LimitReachedModal
          type="connections"
          data={connectionLimit}
          onClose={() => setConnectionLimit(null)}
          onOpenPremium={onOpenPremium}
        />
      )}
    </>
  );
};

export default SearchArtistsModal;
