import React, { useState, useEffect } from 'react';
import { appAlert, appConfirm } from '../../utils/dialogs';
import { useAppContext } from '../../contexts/AppContext';
import { CloseIcon, AddIcon, TrashIcon } from '../../utils/icons';
import PhotoCard from '../common/PhotoCard';
import ViewProfileScreen from './ViewProfileScreen';
import ManageArtistScreen from './ManageArtistScreen';
import SearchArtistsModal from '../common/SearchArtistsModal';
import AgentUpgradeModal from '../common/AgentUpgradeModal';
import ArtistDraftScreen from './ArtistDraftScreen';
import { dummyProfiles } from '../../data/profiles';
import apiService from '../../services/api';
import { rosterUsage, isDormantArtist } from '../../utils/agentTiers';
import LoadingGlobe from '../common/LoadingGlobe';
import { useLanguage } from '../../contexts/LanguageContext';
import { isDraftGone, serverErrorText } from '../../utils/errors';

const RepresentedArtistsScreen = ({ onClose, onSwitchTab, onOpenPremium }) => {
  const { t } = useLanguage();
  const { user, reloadProfileData, updateUser } = useAppContext();
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [viewingProfile, setViewingProfile] = useState(null);
  const [fullProfileData, setFullProfileData] = useState(null);
  const [managingArtist, setManagingArtist] = useState(null);
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  // The roster JSONB is a SNAPSHOT taken when representation was accepted, so
  // an artist who has since renamed still shows their old name here while the
  // tap-through (keyed on profileId) opens the right profile — which is how
  // "aloetic" appeared for a profile called Vela. GET /profiles/:id already
  // merges each artist's current identity, so use that as the source of truth
  // and keep the snapshot only until it arrives.
  const [hydratedRoster, setHydratedRoster] = useState(null);
  const snapshotRoster = user?.representingArtists || [];
  const representedArtists = hydratedRoster || snapshotRoster;
  const [removingArtistId, setRemovingArtistId] = useState(null);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const usage = rosterUsage(user);
  const [switchingId, setSwitchingId] = useState(null);
  // A profile the agent builds for an artist not on TORA yet: {} creates one,
  // { artist } continues or hands over an existing one.
  const [draftSheet, setDraftSheet] = useState(null);
  // Building an artist profile needs the Agent plan itself (the server's same
  // rule: any capped roster is refused), so without it the plan is shown instead.
  const openCreateDraft = () => (usage.cap !== Infinity ? setShowUpgradeModal(true) : setDraftSheet({}));
  const refreshRoster = async () => {
    await reloadProfileData();
    setRefreshKey((k) => k + 1);
  };

  // Free plan: one artist stays active; the agent picks which (once every 30 days).
  const makeActive = async (artist) => {
    const artistId = artist.profileId || artist.id;
    if (switchingId) return;
    if (!(await appConfirm(t('agentPlan.switchConfirm', { name: artist.name }), { confirmLabel: t('agentPlan.makeActive') }))) return;
    setSwitchingId(artistId);
    try {
      const r = await apiService.setFreeActiveArtist(user.id, artistId);
      updateUser({ ...user, freeActiveArtistId: r.freeActiveArtistId, freeActiveArtistChangedAt: r.freeActiveArtistChangedAt });
    } catch (e) {
      const next = e.response?.data?.nextSwitchAt;
      appAlert(next
        ? t('agentPlan.switchTooSoon', { date: new Date(next).toLocaleDateString(t('dateFormat.locale')) })
        : serverErrorText(e, t, t('common.error')));
    } finally {
      setSwitchingId(null);
    }
  };
  // Pink dot on Manage CTA when the represented artist has pending action
  // items (read from the agent's own summary, like ProfileScreen).
  const [artistActionsMap, setArtistActionsMap] = useState({});
  // The representingArtists JSONB snapshot doesn't carry an avatar, so the card
  // fell back to an initial. Enrich each artist with its live profile avatar.
  const [avatarMap, setAvatarMap] = useState({});

  useEffect(() => {
    if (!user?.id) return undefined;
    // The last artist (or draft) just left: the hydrated list goes with it.
    if (snapshotRoster.length === 0) { setHydratedRoster(null); return undefined; }
    let cancelled = false;
    // One request for the whole roster, instead of one per artist for avatars
    // alone — and it carries current names and locations too.
    apiService.getProfile(user.id)
      .then((p) => {
        if (cancelled) return;
        const live = (p?.profile || p)?.representingArtists;
        if (Array.isArray(live)) {
          setHydratedRoster(live);
          setAvatarMap(Object.fromEntries(
            live.map((a) => [a.profileId || a.id, a.avatar || null])
          ));
        }
      })
      .catch(() => { /* snapshot still renders — names may be stale, links are not */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, snapshotRoster.length, refreshKey]);

  useEffect(() => {
    if (!user?.id || user.role !== 'AGENT' || representedArtists.length === 0) return undefined;
    let cancelled = false;
    // The agent's own summary tags every roster item with its artistId: one
    // call for the whole roster instead of one per artist.
    apiService.getActionSummary(user.id)
      .catch(() => null)
      .then((d) => {
        if (cancelled) return;
        const items = Array.isArray(d?.items) ? d.items : [];
        const withItems = new Set(items.map((i) => i.artistId).filter(Boolean));
        const map = {};
        for (const a of representedArtists) {
          const artistId = a.profileId || a.id;
          map[artistId] = withItems.has(artistId);
        }
        setArtistActionsMap(map);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.role, representedArtists.length, refreshKey]);

  const handleRemoveArtist = async (artist) => {
    const artistId = artist.profileId || artist.id;
    // A profile the agent built and nobody took over is erased, not just let go.
    if (!(await appConfirm(t(artist.draft ? 'drafts.deleteConfirm' : 'roster.removeConfirm', { name: artist.name || '' }), { danger: true }))) return;

    setRemovingArtistId(artistId);
    try {
      if (artist.draft) await apiService.deleteArtistDraft(artistId, user.id);
      else await apiService.cancelRepresentation({ artistId, currentProfileId: user?.id });
      await reloadProfileData();
    } catch (error) {
      console.error('Error removing artist:', error);
      // The artist took the profile over (or it was erased) meanwhile: not the agent's to delete any more.
      if (isDraftGone(error)) {
        appAlert(t('drafts.gone'));
        refreshRoster();
      } else appAlert(t('roster.failedToRemove'));
    } finally {
      setRemovingArtistId(null);
    }
  };

  const handleSelectArtist = async (artist, message = '') => {
    try {
      const agentProfileId = user.id;
      const artistProfileId = artist.id;

      await apiService.sendRepresentationRequest(
        agentProfileId,
        artistProfileId,
        message // Use the provided message (can be empty)
      );

      // Don't close the modal - let the user send multiple requests
      // The button will turn grey automatically via SearchArtistsModal's state update
    } catch (error) {
      console.error('Error sending representation request:', error);
      throw error; // Re-throw so SearchArtistsModal can handle it
    }
  };


  const handleViewProfile = async (artist) => {
    // Fetch the full profile data from the API
    // Note: artist object from representingArtists has profileId field
    const artistId = artist.profileId || artist.id;
    if (artistId) {
      setLoading(true);
      try {
        const response = await apiService.getProfile(artistId);
        setFullProfileData(response);
        setViewingProfile(artistId);
      } catch (error) {
        console.error('Error fetching artist profile:', error);
        appAlert(t('roster.failedToLoadProfile'));
      } finally {
        setLoading(false);
      }
    }
  };

  // Reset full profile data when closing the profile view
  useEffect(() => {
    if (!viewingProfile) {
      setFullProfileData(null);
    }
  }, [viewingProfile]);

  const handleManageArtist = (artist) => {
    setManagingArtist(artist);
  };

  const handleCloseManage = async () => {
    setManagingArtist(null);
    // Reload profile data to get updated representingArtists array
    console.log('[RepresentedArtistsScreen] Reloading profile data after closing ManageArtistScreen');
    await reloadProfileData();
    setRefreshKey(prev => prev + 1); // Force re-render
  };

  // Show manage artist screen if selected
  if (managingArtist) {
    return (
      <ManageArtistScreen
        key={managingArtist.profileId || managingArtist.id}
        artist={managingArtist}
        onClose={handleCloseManage}
        onSwitchTab={onSwitchTab}
      />
    );
  }

  // An artist profile being built or handed over: a full screen, like Add profile.
  if (draftSheet) {
    return (
      <ArtistDraftScreen
        agentProfileId={user.id}
        artist={draftSheet.artist || null}
        onCreated={refreshRoster}
        onManage={handleManageArtist}
        onRosterFull={() => setShowUpgradeModal(true)}
        onGone={refreshRoster}
        // Name, photo and city may have changed: the roster cards follow.
        onClose={() => { setDraftSheet(null); refreshRoster(); }}
      />
    );
  }

  // Show viewing profile if selected and data is loaded
  if (viewingProfile && fullProfileData) {
    return (
      <ViewProfileScreen
        profile={fullProfileData}
        from="network"
        onClose={() => setViewingProfile(null)}
      />
    );
  }

  // Show loading state while fetching profile
  if (loading) {
    return (
      <div className="screen active represented-artists-screen">
        <div className="represented-artists-header">
          <button className="back-btn" onClick={onClose}>
            <CloseIcon />
          </button>
          <h1>{t('roster.title')}</h1>
        </div>
        <LoadingGlobe label={t('roster.loadingProfile')} className="h-[60vh]" />
      </div>
    );
  }

  return (
    <div className="screen active represented-artists-screen">
      <div className="represented-artists-header">
        <button className="back-btn" onClick={onClose}>
          <CloseIcon />
        </button>
        <h1>{t('roster.title')}</h1>
        <button
          className="btn btn-primary add-artist-cta"
          onClick={() => usage.atLimit ? setShowUpgradeModal(true) : setShowSearchModal(true)}
          title={usage.atLimit ? t('roster.limitReachedTitle') : t('roster.addArtist')}
          style={usage.atLimit ? { opacity: 0.5 } : undefined}
        >
          {t('roster.addArtist')}
        </button>
      </div>

      {usage.cap !== Infinity && (
        <div className="flex items-center justify-between gap-3 mx-4 mt-4 mb-3 px-4 py-3 rounded-2xl border border-white/10 bg-[#0a0a0e]">
          <div className="min-w-0">
            <div className="text-sm font-medium text-white">{t('agentPlan.freeName')}</div>
            <div className="text-xs text-white/50 mt-0.5">{usage.dormant ? t('agentPlan.freeStatus', { n: usage.dormant }) : t('agentPlan.freeIncludes')}</div>
          </div>
          <button type="button" onClick={() => setShowUpgradeModal(true)} className="btn btn-outline btn-sm shrink-0">
            {t('agentPlan.choose')}
          </button>
        </div>
      )}

      <div className="represented-artists-content">
        {representedArtists.length > 0 && (
          <button
            type="button"
            onClick={openCreateDraft}
            className="mb-3 flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border border-dashed border-white/15 bg-transparent px-4 py-3 text-left"
          >
            <span className="min-w-0">
              <span className="block text-sm font-medium text-white">{t('drafts.createCta')}</span>
              <span className="mt-0.5 block text-xs text-white/50">{t('drafts.createCtaSub')}</span>
            </span>
            <AddIcon />
          </button>
        )}
        {representedArtists.length > 0 ? (
          <div className="artists-list">
            {representedArtists.map((artist) => {
              const dormant = isDormantArtist(user, artist.profileId || artist.id);
              const manageButton = (
                <button
                  className="btn btn-outline"
                  onClick={() => handleManageArtist(artist)}
                  style={{ position: 'relative' }}
                >
                  {t('roster.manage')}
                  {artistActionsMap[artist.profileId || artist.id] && (
                    <span
                      aria-label={t('manage.actionsRequired')}
                      style={{
                        position: 'absolute',
                        top: '4px',
                        right: '6px',
                        width: '7px',
                        height: '7px',
                        background: '#FF3366',
                        borderRadius: '50%',
                        boxShadow: '0 0 5px rgba(255, 51, 102, 0.7)',
                      }}
                    />
                  )}
                </button>
              );
              return (
              <PhotoCard
                key={artist.profileId || artist.id}
                variant="tile"
                hideRole
                dim={dormant}
                profile={{ ...artist, role: 'ARTIST', avatar: artist.avatar || avatarMap[artist.profileId || artist.id] }}
                place={artist.location}
                chip={dormant ? t('agentPlan.dormant') : artist.draft ? t('drafts.chip') : null}
                onOpen={() => handleViewProfile(artist)}
                topRight={(
                  <button
                    type="button"
                    className="photo-card-round"
                    aria-label={t(artist.draft ? 'drafts.deleteLabel' : 'roster.removeLabel', { name: artist.name })}
                    onClick={() => handleRemoveArtist(artist)}
                    disabled={removingArtistId === (artist.profileId || artist.id)}
                  >
                    {removingArtistId === (artist.profileId || artist.id) ? '...' : <TrashIcon />}
                  </button>
                )}
                actions={(
                  <div className="flex flex-col gap-1.5">
                    {/* A draft can be handed over whatever the plan says. */}
                    {artist.draft && <button className="btn btn-primary" onClick={() => setDraftSheet({ artist })}>{t('drafts.invite')}</button>}
                    {dormant ? (
                      <button
                        className="btn btn-outline"
                        disabled={!!switchingId}
                        title={t('agentPlan.dormantHint')}
                        onClick={() => makeActive(artist)}
                      >
                        {switchingId === (artist.profileId || artist.id) ? '...' : t('agentPlan.makeActive')}
                      </button>
                    ) : manageButton}
                  </div>
                )}
              />
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <div className="flex justify-center mb-4 text-white/25">
              <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 18V5l12-2v13" />
                <circle cx="6" cy="18" r="3" />
                <circle cx="18" cy="16" r="3" />
              </svg>
            </div>
            <h2>{t('roster.noArtistsYet')}</h2>
            <p>{t('roster.startBuilding')}</p>
            <button className="btn btn-primary" onClick={() => setShowSearchModal(true)}>
              <AddIcon /> {t('roster.addFirstArtist')}
            </button>
            <button className="btn btn-outline mt-3" onClick={openCreateDraft}>
              {t('drafts.createCta')}
            </button>
          </div>
        )}

        {showSearchModal && (
          <SearchArtistsModal
            onClose={() => setShowSearchModal(false)}
            onSelectArtist={handleSelectArtist}
            currentAgentId={user?.id}
            onOpenPremium={onOpenPremium}
          />
        )}

      </div>

      <AgentUpgradeModal
        isOpen={showUpgradeModal}
        onClose={() => setShowUpgradeModal(false)}
      />
    </div>
  );
};

export default RepresentedArtistsScreen;