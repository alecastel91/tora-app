import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNativeDesktop } from '../../utils/desktopV2';
import { profileEmbeds } from '../../utils/mediaLinks';
import { dealIsForArtist } from '../../utils/dealStatus';
import PrivacyNote from '../common/PrivacyNote';
import { profileRoleLabel } from '../../utils/roles';
import { getCurrencySymbol } from '../../utils/currencies';
import RevenueChart from '../common/RevenueChart';
import { CloseIcon, CalendarIcon, DollarIcon, AlertIcon, TrendingUpIcon, ImageIcon, SlidersIcon, FileTextIcon, LocationIcon } from "../../utils/icons";
import AddContractModal from '../common/AddContractModal';
import PdfViewerModal from '../common/PdfViewerModal';
import EditProfileScreen from './EditProfileScreen';
import InvoiceSetupSection from '../common/InvoiceSetupSection';
import ContractTemplateSection from '../common/ContractTemplateSection';
import apiService from '../../services/api';
import { libraryFromProfile, readLibrary, changeLibrary, libraryChangeFor, libraryErrorText } from '../../utils/documentLibrary';
import { useAppContext } from '../../contexts/AppContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { localizeActionItem, getActionIcon, handleActionTarget } from '../../utils/actionItems';
import { getAuthedBackendUrl, instagramUrl, isBackendFileUrl, raProfileUrl, safeHttpUrl } from '../../utils/urls';
import { appAlert, appConfirm } from '../../utils/dialogs';
import { isDormantArtist } from '../../utils/agentTiers';
import { agentPlanErrorText } from '../../utils/errors';
import ArtistDraftScreen from './ArtistDraftScreen';

const ManageArtistScreen = ({ artist, onClose, onSwitchTab = () => {} }) => {
  const { user, preferredCurrency, reloadProfileData } = useAppContext();
  const { t } = useLanguage();
  // Desktop v3 lays this screen out as a panel grid (desktop-v3.css .d3-manage).
  const nativeDesktop = useNativeDesktop();
  // 'actions' | 'dashboard' (= Insights) | 'info' | 'documents' (calendar: Tour > Calendar > artist)
  // A profile the agent built opens on Info: nothing can be pending on it yet.
  const [activeTab, setActiveTab] = useState(artist?.draft ? 'info' : 'actions');
  const [draftInviteOpen, setDraftInviteOpen] = useState(false);
  // The artist took the profile over (or declined it) while this was open.
  const [draftGone, setDraftGone] = useState(false);
  const [artistProfile, setArtistProfile] = useState(artist); // Store full artist profile
  const [actionItems, setActionItems] = useState([]);

  // Cached representingArtists entries use `profileId`; full Profile objects use `id`. Accept either.
  const artistProfileId = artist?.profileId || artist?.id;
  // Inactive on the agent's free plan: bookings already agreed can finish,
  // the artist's info and documents are read-only (the server refuses too).
  const dormant = isDormantArtist(user, artistProfileId);

  useEffect(() => {
    if (!user?.id || !artistProfileId) return;
    let cancelled = false;
    apiService
      .getActionSummary(user.id, { artistProfileId })
      .then((res) => { if (!cancelled) setActionItems(res.items || []); })
      .catch((err) => console.error('[ManageArtistScreen] action summary failed', err));
    return () => { cancelled = true; };
  }, [user?.id, artistProfileId]);
  
  // The artist's profile, open in the profile editor.
  const [editingInfo, setEditingInfo] = useState(false);
  const [openingInfo, setOpeningInfo] = useState(false);
  const infoChanged = useRef(false);
  
  const [upcomingGigs, setUpcomingGigs] = useState(null); // null means loading, number means loaded
  const [gigsError, setGigsError] = useState(false);
  const [ytdRevenue, setYtdRevenue] = useState(null); // null means loading, number means loaded
  const [revenueEvents, setRevenueEvents] = useState([]); // [{date, amount}] in preferred currency
  const [thisYearGigs, setThisYearGigs] = useState(null); // Total gigs this year (completed + upcoming)
  const [expectedRevenue, setExpectedRevenue] = useState(null); // Expected revenue from upcoming gigs
  const [deals, setDeals] = useState([]); // All deals for the artist
   // Track expanded deal in events list

  // The artist's document library, as their profile holds it. Only the newest
  // read or change may paint it: a slow first fetch must not undo a change
  // made meanwhile.
  const documents = useMemo(() => libraryFromProfile(artistProfile, false), [artistProfile]);
  const librarySeq = useRef(0);
  const paintLibrary = async (library) => {
    const n = ++librarySeq.current;
    const next = await library;
    if (n === librarySeq.current) setArtistProfile((p) => ({ ...p, documents: { ...p?.documents, ...next } }));
  };
  // After a refused change: usually the artist changed the list meanwhile.
  const rereadLibrary = () => paintLibrary(readLibrary(artistProfileId, false)).catch(() => {});
  // The artist's fresh profile; a library change made while it was away
  // stays, and an info save (or a newer read) made meanwhile wins.
  const artistSeq = useRef(0);
  const loadArtist = async () => {
    const n = librarySeq.current;
    const m = ++artistSeq.current;
    const freshProfile = await apiService.getProfile(artistProfileId);
    if (m !== artistSeq.current) return;
    setArtistProfile((p) => (n === librarySeq.current ? freshProfile : { ...freshProfile, documents: p?.documents ?? freshProfile.documents }));
  };
  const [showAddDocModal, setShowAddDocModal] = useState(false);
  const [editingDoc, setEditingDoc] = useState(null);
  const [docCategory, setDocCategory] = useState(''); // pressKit, technicalRider, contracts
  const [pdfViewerUrl, setPdfViewerUrl] = useState(null);

  const openDocument = (doc) => {
    if (!doc?.url) return;
    if (isBackendFileUrl(doc)) {
      setPdfViewerUrl(getAuthedBackendUrl(doc.url, user?.id));
    } else {
      window.open(doc.url, '_blank', 'noopener,noreferrer');
    }
  };

  // Fetch upcoming gigs and YTD revenue from backend
  useEffect(() => {
    if (!artist) return;

    const fetchUpcomingGigs = async () => {
      try {
        // Debug: log the artist object to see what fields it has
        console.log('ManageArtistScreen - Artist object:', artist);

        // Get artist's ID - check multiple possible field names (profileId is from representation relationships)
        const artistId = artist.profileId || artist.id || artist.id;

        console.log('ManageArtistScreen - Artist ID:', artistId);

        if (!artistId) {
          console.warn('Artist ID not found');
          setUpcomingGigs(0);
          return;
        }

        console.log('ManageArtistScreen - Fetching deals for artist:', artistId);

        // The agent's own deals (GET /deals is owner-only, so asking for the
        // artist's id was a 403), narrowed to this artist like CalendarPane does.
        const response = await apiService.getDeals({ profileId: user.id });
        const artistDeals = (response?.deals || []).filter((d) => dealIsForArtist(d, artistId));
        // Gigs this agent does not run arrive with the fee hidden. They stay on
        // the events list but out of the numbers, so gig counts and money
        // describe the same bookings.
        const deals = artistDeals.filter((d) => !d.limitedVisibility);

        console.log('ManageArtistScreen - API response:', response);

        if (response?.deals) {
          // Store all deals for events list
          setDeals(artistDeals);

          const today = new Date();
          const yearStart = new Date(today.getFullYear(), 0, 1); // January 1st of current year

          // Count upcoming gigs with PENDING, NEGOTIATING, or ACCEPTED status
          const upcoming = deals.filter(deal => {
            const dealDate = new Date(deal.date);
            const hasUpcomingDate = dealDate >= today;
            const hasActiveStatus = ['PENDING', 'NEGOTIATING', 'ACCEPTED'].includes(deal.status);
            return hasUpcomingDate && hasActiveStatus;
          });

          setUpcomingGigs(upcoming.length);
          setGigsError(false);

          // Calculate This Year Gigs: only completed or past accepted deals this year
          const thisYearDeals = deals.filter(deal => {
            const dealDate = new Date(deal.date);
            const isThisYear = dealDate >= yearStart && dealDate <= today;
            const isCompleted = deal.status === 'COMPLETED';
            const isAcceptedAndPast = deal.status === 'ACCEPTED' && dealDate < today;
            return isThisYear && (isCompleted || isAcceptedAndPast);
          });
          setThisYearGigs(thisYearDeals.length);

          // Calculate YTD Revenue: sum all COMPLETED or past ACCEPTED deals from current year
          const ytdDeals = deals.filter(deal => {
            const dealDate = new Date(deal.date);
            const isThisYear = dealDate >= yearStart && dealDate <= today;
            const isCompleted = deal.status === 'COMPLETED';
            const isAcceptedAndPast = deal.status === 'ACCEPTED' && dealDate < today;
            return isThisYear && (isCompleted || isAcceptedAndPast);
          });

          // Fetch exchange rates to convert all deals to preferred currency
          if (ytdDeals.length > 0) {
            try {
              const ratesResponse = await apiService.getCurrentRates();
              const rates = ratesResponse.rates;

              // Convert each deal to preferred currency and sum
              let totalRevenue = 0;
              for (const deal of ytdDeals) {
                const dealCurrency = deal.currency || 'USD';
                const dealFee = parseFloat(deal.currentFee) || 0;

                // Convert deal fee to preferred currency
                let convertedFee = dealFee;
                if (dealCurrency !== preferredCurrency) {
                  // Convert to USD first if needed
                  // missing rate (rate-API outage) must not NaN the sum
                  const feeInUSD = dealCurrency === 'USD' || !rates[dealCurrency] ? dealFee : dealFee / rates[dealCurrency];
                  // Then convert from USD to preferred currency
                  convertedFee = preferredCurrency === 'USD' || !rates[preferredCurrency] ? feeInUSD : feeInUSD * rates[preferredCurrency];
                }

                totalRevenue += convertedFee;
              }

              setYtdRevenue(Math.round(totalRevenue * 100) / 100); // Round to 2 decimal places
            } catch (rateError) {
              console.error('Error fetching exchange rates:', rateError);
              // Fallback: calculate without conversion (assume all in same currency)
              const total = ytdDeals.reduce((sum, deal) => sum + (parseFloat(deal.currentFee) || 0), 0);
              setYtdRevenue(Math.round(total * 100) / 100);
            }
          } else {
            // No YTD deals
            setYtdRevenue(0);
          }

          // Calculate Expected Revenue from upcoming gigs
          if (upcoming.length > 0) {
            try {
              const ratesResponse = await apiService.getCurrentRates();
              const rates = ratesResponse.rates;

              let totalExpected = 0;
              for (const deal of upcoming) {
                const dealCurrency = deal.currency || 'USD';
                const dealFee = parseFloat(deal.currentFee) || 0;

                // Convert to preferred currency
                let convertedFee = dealFee;
                if (dealCurrency !== preferredCurrency) {
                  // missing rate (rate-API outage) must not NaN the sum
                  const feeInUSD = dealCurrency === 'USD' || !rates[dealCurrency] ? dealFee : dealFee / rates[dealCurrency];
                  convertedFee = preferredCurrency === 'USD' || !rates[preferredCurrency] ? feeInUSD : feeInUSD * rates[preferredCurrency];
                }

                totalExpected += convertedFee;
              }

              setExpectedRevenue(Math.round(totalExpected * 100) / 100);
            } catch (rateError) {
              console.error('Error fetching exchange rates for expected revenue:', rateError);
              const total = upcoming.reduce((sum, deal) => sum + (parseFloat(deal.currentFee) || 0), 0);
              setExpectedRevenue(Math.round(total * 100) / 100);
            }
          } else {
            setExpectedRevenue(0);
          }

          // Revenue events for the chart (converted once to the preferred currency)
          const startDate = new Date('2024-01-01');
          const historicalDeals = deals.filter(deal => {
            const dealDate = new Date(deal.date);
            const isFrom2024 = dealDate >= startDate;
            const isCompleted = deal.status === 'COMPLETED';
            const isAcceptedAndPast = deal.status === 'ACCEPTED' && dealDate < new Date();
            return isFrom2024 && (isCompleted || isAcceptedAndPast);
          });

          let chartRates = null;
          if (historicalDeals.some(d => (d.currency || 'USD') !== preferredCurrency)) {
            try {
              chartRates = (await apiService.getCurrentRates()).rates;
            } catch (err) {
              console.error('Error fetching rates for chart:', err);
            }
          }
          setRevenueEvents(historicalDeals.map(deal => {
            const dealCurrency = deal.currency || 'USD';
            const dealFee = parseFloat(deal.currentFee) || 0;
            let amount = dealFee;
            if (dealCurrency !== preferredCurrency && chartRates) {
              const feeInUSD = dealCurrency === 'USD' ? dealFee : dealFee / chartRates[dealCurrency];
              amount = preferredCurrency === 'USD' ? feeInUSD : feeInUSD * chartRates[preferredCurrency];
            }
            return { date: deal.date, amount };
          }));
        } else {
          // No deals found, set to 0
          setUpcomingGigs(0);
          setYtdRevenue(0);
          setRevenueEvents([]);
          setGigsError(false);
        }
      } catch (error) {
        console.error('Error fetching upcoming gigs:', error);
        // Deals not migrated yet (Cluster 4) - show zeros instead of mock data
        setUpcomingGigs(0);
        setYtdRevenue(0);
        setGigsError(false);
      }
    };

    fetchUpcomingGigs();
  }, [artist, preferredCurrency, user?.id]); // Re-run when currency or the active profile changes

  // The roster hands over a summary: the full profile (calendar, documents)
  // is fetched once.
  useEffect(() => {
    if (!artistProfileId) return;
    loadArtist().catch((error) => console.error('[ManageArtistScreen] Error fetching artist profile:', error));
  }, []); // Run once on mount

  // Scroll to top when component mounts or when switching to dashboard tab
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [activeTab]);

  // Scroll revenue chart to show latest month

  if (!artist) return null;

  const getInitial = (name) => {
    return name ? name.charAt(0).toUpperCase() : 'A';
  };

  const formatCurrencyWithSymbol = (amount, currency = 'USD') => {
    const symbol = getCurrencySymbol(currency);
    const formatted = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(amount);

    return `${symbol}${formatted}`;
  };

  // Two parts: 'actions' is the Actions Required tab, 'insights' the rest.
  const renderDashboardTab = ({ part } = { part: 'insights' }) => (
    <div className="dashboard-tab">
      {/* Hero Metrics - 2x2 Grid */}
      {part === 'insights' && <div className="hero-metrics hero-metrics-four">
        {/* Top Row */}
        <div className="metric-card">
          <div className="metric-icon"><CalendarIcon /></div>
          <div className="metric-value">
            {thisYearGigs === null ? '...' : thisYearGigs}
          </div>
          <div className="metric-label">{t('manageArtist.thisYearBookings')}</div>
        </div>
        <div className="metric-card">
          <div className="metric-icon"><DollarIcon /></div>
          <div className="metric-value">
            {ytdRevenue === null ? '...' : formatCurrencyWithSymbol(ytdRevenue, preferredCurrency)}
          </div>
          <div className="metric-label">{t('manageArtist.thisYearRevenue')}</div>
        </div>
        {/* Bottom Row */}
        <div className="metric-card">
          <div className="metric-icon"><CalendarIcon /></div>
          <div className="metric-value">
            {upcomingGigs === null ? '...' : upcomingGigs}
            {gigsError && <span style={{ fontSize: '12px', color: 'rgba(255,255,255,0.45)' }}>*</span>}
          </div>
          <div className="metric-label">{t('manageArtist.upcomingBookings')}</div>
        </div>
        <div className="metric-card">
          <div className="metric-icon"><DollarIcon /></div>
          <div className="metric-value">
            {expectedRevenue === null ? '...' : formatCurrencyWithSymbol(expectedRevenue, preferredCurrency)}
          </div>
          <div className="metric-label">{t('manageArtist.expectedRevenue')}</div>
        </div>
      </div>}
      {/* Fees are redacted on roster deals this agent did not book, so the
          tiles legitimately read 0 for those gigs. */}
      {part === 'insights' && <p className="form-hint" style={{ margin: '-8px 0 16px' }}>{t('manageArtist.feesScopeHint')}</p>}

      {/* Action Items */}
      {part === 'actions' && <div className={`dashboard-section${nativeDesktop ? ' actions-required-section' : ''}`}>
        <div className="section-header">
          <h3><AlertIcon /> {t('manageArtist.actionsRequired')}</h3>
          <span className="badge">{actionItems.length}</span>
        </div>
        <div className="action-items">
          {actionItems.length === 0 ? (
            <div className="action-empty">{t('manageArtist.nothingNeedsAttention')}</div>
          ) : (
            actionItems.map(item => {
              const Icon = getActionIcon(item.type);
              const localized = localizeActionItem(item, t);
              return (
                <div key={item.id} className={`action-item${item.urgent ? ' urgent' : ''}`}>
                  <div className="action-icon"><Icon /></div>
                  <div className="action-content">
                    <div className="action-title">{localized.title}</div>
                    {localized.subtitle && <div className="action-description">{localized.subtitle}</div>}
                  </div>
                  <button className="btn btn-outline btn-sm" onClick={() => handleActionTarget(item.target, { onSwitchTab, onClose })}>
                    {localized.actionLabel}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>}

      {/* Revenue Chart */}
      {part === 'insights' && nativeDesktop && (
        <>
          <div className="dashboard-section">
            <h3><LocationIcon /> {t('manage.topCities')}</h3>
            <div className="action-empty mt-3">{t('desktop.noCitiesYet')}</div>
          </div>
          <div className="dashboard-section">
            <h3><TrendingUpIcon /> {t('manage.profileReach')} <span className="text-[10px] font-tech uppercase tracking-[0.15em] text-white/35">· {t('manage.last30')}</span></h3>
            <div className="action-empty mt-3">{t('desktop.reachArtistOnly')}</div>
          </div>
        </>
      )}
      {part === 'insights' && <div className="dashboard-section revenue-overview-section">
        <h3><TrendingUpIcon /> {t('manageArtist.revenueOverview')}</h3>
        <RevenueChart events={revenueEvents} currencySymbol={getCurrencySymbol(preferredCurrency)} />
      </div>}
    </div>
  );

  // The add/edit modal for a document (`doc`) or a new one.
  const openDocModal = (category, doc = null) => {
    setDocCategory(category);
    setEditingDoc(doc);
    setShowAddDocModal(true);
  };

  const handleDeleteDocument = async (category, docId) => {
    if (!(await appConfirm(t('manageArtist.deleteDocumentConfirm'), { danger: true }))) {
      return;
    }
    try {
      await paintLibrary(changeLibrary(artistProfileId, false, { category, removeId: docId }));
    } catch (error) {
      console.error('[ManageArtistScreen] Error deleting document:', error);
      rereadLibrary();
      appAlert(agentPlanErrorText(error, t, { self: true }) || t('auth.somethingWentWrong'));
    }
  };

  const getCategoryLabel = (category) => {
    const labels = {
      pressKit: t('manageArtist.pressKit'),
      technicalRider: t('manageArtist.technicalRider'),
      hospitalityRider: t('manageArtist.hospitalityRider'),
      contracts: t('manageArtist.contract')
    };
    return labels[category] || category;
  };

  // Documents Tab (Press Kit, Technical Riders, Contracts)
  const renderDocumentsTab = () => {
    const artistRef = { id: artistProfileId };
    const renderDocCategory = (category, icon, title, note = null) => (dormant && documents[category].length === 0 ? null :
      <div className="dashboard-section" key={category}>
        <div className="section-header">
          <h3>{icon} {title}</h3>
          {!dormant && documents[category].length > 0 && (
            <button
              onClick={() => openDocModal(category)}
              aria-label={t('manageArtist.addCategory', { title })}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#fff',
                fontSize: '22px',
                fontWeight: 700,
                lineHeight: 1,
                padding: '4px 8px',
                cursor: 'pointer',
              }}
            >
              +
            </button>
          )}
        </div>

        {documents[category].length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/15 bg-white/[0.015] px-5 py-4 text-center">
            {note && (
              <div className="mb-3 text-[11px] leading-relaxed text-white/35">
                {note}
              </div>
            )}
            <button
              className="btn btn-primary btn-small"
              onClick={() => openDocModal(category)}
            >
              + {t('manageArtist.add')}
            </button>
          </div>
        ) : (
          <div className="doc-list">
            {documents[category].map(doc => (
              <div key={doc.id} className="doc-item">
                <div className="doc-info" style={{ flex: 1, minWidth: 0 }}>
                  <div className="doc-name">{doc.title}</div>
                  <div className="doc-meta">
                    {doc.url && (
                      <button
                        type="button"
                        onClick={() => openDocument(doc)}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          padding: 0,
                          color: '#FF3366',
                          textDecoration: 'none',
                          marginBottom: '4px',
                          fontSize: '12px',
                          cursor: 'pointer',
                        }}
                      >
                        {isBackendFileUrl(doc) ? t('manageArtist.viewFile') : t('manageArtist.openLink')}
                      </button>
                    )}
                    {doc.addedDate && (
                      <div className="text-[10px] uppercase tracking-[0.08em] text-white/30">
                        {t('manageArtist.addedDate', { date: new Date(doc.addedDate).toLocaleDateString(t('dateFormat.locale')) })}
                      </div>
                    )}
                  </div>
                </div>
                {!dormant && <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flexShrink: 0 }}>
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() => openDocModal(category, doc)}
                  >
                    {t('manageArtist.edit')}
                  </button>
                  <button
                    className="bg-transparent border-none cursor-pointer text-[10px] uppercase tracking-[0.1em]
                               font-tech text-white/35 hover:text-role-venue transition-colors"
                    onClick={() => handleDeleteDocument(category, doc.id)}
                  >
                    {t('manageArtist.delete')}
                  </button>
                </div>}
              </div>
            ))}
          </div>
        )}
      </div>
    );

    return (
      <div className="artist-info-tab">
        {dormant && <p className="form-hint" style={{ gridColumn: '1 / -1' }}>{t('agentPlan.dormantHint')}</p>}
        {renderDocCategory('pressKit', <ImageIcon />, t('manageArtist.pressKit'), t('manageArtist.pressKitNote'))}
        {renderDocCategory('technicalRider', <SlidersIcon />, t('manageArtist.technicalRider'), t('manageArtist.technicalRiderNote'))}
        {renderDocCategory('hospitalityRider', <SlidersIcon />, t('manageArtist.hospitalityRider'), t('manageArtist.hospitalityRiderNote'))}
        {/* Contracts come from the templates below; files uploaded before that stay until deleted. */}
        {documents.contracts?.length > 0 && renderDocCategory('contracts', <FileTextIcon />, t('manageArtist.contracts'), t('manageArtist.contractsNote'))}
        {/* Templates on the artist's profile: added here or by the artist, seen by both. */}
        {!dormant && <>
          <p className="form-hint" style={{ gridColumn: '1 / -1' }}>{t('templates.artistSeesHint', { name: artistProfile?.name || '' })}</p>
          <InvoiceSetupSection profile={artistRef} viewer={user} />
          <ContractTemplateSection profile={artistRef} viewer={user} />
        </>}
      </div>
    );
  };

  // Artist Info Tab (Editable Profile Information)
  const renderArtistInfoTab = () => {
    const artistEmbeds = profileEmbeds(artistProfile);

    return (
      <div className="artist-info-tab">
        {/* Profile Info Box */}
        <div className="mb-4 rounded-2xl border border-white/10 bg-[#0c0c11] p-5 leading-relaxed">
          <div className="text-base font-semibold text-white">
            {artistProfile?.name || t('manageArtist.artistName')}
          </div>
          {artistProfile?.location && (
            <div className="mt-0.5 text-sm text-white/45">{artistProfile.location}</div>
          )}
          {artistProfile?.role && (
            <div className="mt-2 inline-block rounded-full border border-role-artist/60 px-2.5 py-0.5 text-[10px] font-tech uppercase tracking-[0.15em] text-role-artist">
              {profileRoleLabel(artistProfile, t)}
            </div>
          )}
          {artistProfile?.genres && artistProfile.genres.length > 0 && (
            <div className="mt-2 text-xs text-white/45">{artistProfile.genres.join(', ')}</div>
          )}
        </div>

        {/* Bio Section */}
        <div className="mb-5 rounded-2xl border border-white/10 bg-[#0c0c11] p-5">
          <p className="m-0 text-sm leading-relaxed text-white/75">
            {artistProfile?.bio || t('manageArtist.noBioAvailable')}
          </p>
        </div>

        {/* Latest Mix */}
        {artistEmbeds.soundcloud && (
          <div className="media-section" style={{ marginBottom: '24px' }}>
            <h3 className="mb-3 text-[11px] font-tech font-semibold uppercase tracking-[0.15em] text-infrared">
              {t('manageArtist.latestMix')}
            </h3>
            <iframe
              src={artistEmbeds.soundcloud}
              className="embed-iframe soundcloud-embed"
              title={t('manageArtist.soundcloudMix')}
              allow="autoplay"
            />
          </div>
        )}

        {/* Spotify Artist */}
        {artistProfile?.role === 'ARTIST' && artistEmbeds.spotify && (
          <div className="media-section" style={{ marginBottom: '24px' }}>
            <h3 className="mb-3 text-[11px] font-tech font-semibold uppercase tracking-[0.15em] text-infrared">
              {t('manageArtist.spotifyArtistHeading')}
            </h3>
            <iframe
              src={artistEmbeds.spotify}
              className="embed-iframe spotify-embed"
              title={t('manageArtist.spotifyArtistProfile')}
              allow="encrypted-media"
            />
          </div>
        )}

        {/* Events Section - RA Link */}
        {artistProfile?.role === 'ARTIST' && artistProfile?.residentAdvisor && (
          <div className="media-section" style={{ marginBottom: '24px' }}>
            <a
              href={raProfileUrl(artistProfile.residentAdvisor)}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-outline"
              style={{ width: '100%', padding: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', textDecoration: 'none' }}
            >
              <span style={{ fontSize: '10px', fontWeight: 700 }}>RA</span>
              <span>{t('manageArtist.viewFullRaProfile')}</span>
            </a>
          </div>
        )}

        {/* Social Links */}
        <div className="social-links-buttons" style={{
          display: 'flex',
          gap: '12px',
          marginBottom: '24px',
          flexWrap: 'wrap'
        }}>
          {instagramUrl(artistProfile?.instagram) && (
            <a
              href={instagramUrl(artistProfile.instagram)}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-outline"
              style={{ flex: '1', minWidth: '140px' }}
            >
              <span>{t('manageArtist.instagram')}</span>
            </a>
          )}
          {safeHttpUrl(artistProfile?.website) && (
            <a
              href={safeHttpUrl(artistProfile.website)}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-outline"
              style={{ flex: '1', minWidth: '140px' }}
            >
              <span>{t('manageArtist.website')}</span>
            </a>
          )}
        </div>

        {dormant ? <p className="form-hint">{t('agentPlan.dormantHint')}</p> : <button
          className="btn btn-primary"
          style={{ width: '100%' }}
          disabled={openingInfo}
          onClick={async () => {
            setOpeningInfo(true);
            try {
              // The editor starts from what the server holds now.
              await loadArtist();
              setEditingInfo(true);
            } catch (error) {
              console.error('[ManageArtistScreen] Error fetching fresh profile:', error);
              appAlert(t('manageArtist.loadArtistFailed'));
            } finally {
              setOpeningInfo(false);
            }
          }}
        >
          {openingInfo ? '…' : t('manageArtist.editArtistInfo')}
        </button>}
      </div>
    );
  };

  // The artist's info is edited in the same editor members use for their
  // own profile. What the server saved comes back as a patch; once the
  // editor closes, the roster (name, photo) is re-read if anything changed.
  if (editingInfo) {
    return (
      <EditProfileScreen
        managed={artistProfile}
        onManagedChange={(patch) => {
          artistSeq.current += 1;
          setArtistProfile((prev) => ({ ...prev, ...patch }));
          infoChanged.current = true;
        }}
        onClose={() => {
          setEditingInfo(false);
          if (infoChanged.current) reloadProfileData();
          infoChanged.current = false;
        }}
      />
    );
  }

  // The draft's steps and invitation: a full screen, like Add profile.
  if (draftInviteOpen) {
    return (
      <ArtistDraftScreen
        agentProfileId={user.id}
        artist={{ profileId: artistProfileId, name: artistProfile?.name || artist.name }}
        onGone={() => setDraftGone(true)}
        onClose={() => {
          setDraftInviteOpen(false);
          // What the steps saved (photo, bio, city…) shows here, and on the roster.
          loadArtist().catch(() => {});
          reloadProfileData();
        }}
      />
    );
  }

  return (
    <div className={`screen active manage-artist-screen${nativeDesktop ? ' d3-manage' : ''}`}>
      <div className="manage-artist-header">
        <button className="back-btn" onClick={onClose}>
          <CloseIcon />
        </button>
        <h1>{nativeDesktop ? t('manage.manageTitle', { name: artistProfile?.name || artist.name }) : t('manageArtist.manage')}</h1>
      </div>

      {/* Artist Info Bar */}
      <div className="artist-info-bar">
        <div className="artist-avatar-small">
          {artistProfile?.avatar ? (
            <img src={artistProfile.avatar} alt={artistProfile.name} />
          ) : (
            getInitial(artistProfile?.name || artist.name)
          )}
        </div>
        <div className="artist-info-text">
          <div className="artist-name">{artistProfile?.name || artist.name}</div>
          <div className="artist-location">{artistProfile?.location || artist.location}</div>
        </div>
      </div>

      {artist.draft && !draftGone && (
        <div className="mx-4 mb-3 flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0a0a0e] px-4 py-3">
          <p className="m-0 min-w-0 text-xs leading-relaxed text-white/60">{t('drafts.banner', { name: artistProfile?.name || artist.name })}</p>
          <button type="button" className="btn btn-primary btn-sm shrink-0" onClick={() => setDraftInviteOpen(true)}>{t('drafts.invite')}</button>
        </div>
      )}

      {/* Tab Navigation */}
      <div className="tab-navigation">
        <button
          className={`tab-button ${activeTab === 'actions' ? 'active' : ''}`}
          onClick={() => setActiveTab('actions')}
        >
          {t('manage.actionsRequired')}
          {actionItems.length > 0 && <span className="tab-attention-dot" aria-hidden="true" />}
        </button>
        <button
          className={`tab-button ${activeTab === 'dashboard' ? 'active' : ''}`}
          onClick={() => setActiveTab('dashboard')}
        >
          {t('manage.insights')}
        </button>
        <button
          className={`tab-button ${activeTab === 'info' ? 'active' : ''}`}
          onClick={() => setActiveTab('info')}
        >
          {t('manageArtist.info')}
        </button>
        <button
          className={`tab-button ${activeTab === 'documents' ? 'active' : ''}`}
          onClick={() => setActiveTab('documents')}
        >
          {t('manageArtist.documents')}
        </button>
      </div>

      {/* Tab Content */}
      <div className="manage-artist-content relative isolate">
        {/* faint engineering grid fading from the top (quiet-premium backdrop) */}
        <div
          aria-hidden
          className="pointer-events-none absolute -inset-x-5 -top-5 h-40 -z-10 bg-grid
                     [mask-image:radial-gradient(70%_100%_at_50%_0%,black,transparent)]"
        />
        {activeTab === 'actions' && <><PrivacyNote>{t('manageArtist.privateDashboard')}</PrivacyNote>{renderDashboardTab({ part: 'actions' })}</>}
        {activeTab === 'dashboard' && <><PrivacyNote>{t('manageArtist.privateDashboard')}</PrivacyNote>{renderDashboardTab({ part: 'insights' })}</>}
        {activeTab === 'info' && renderArtistInfoTab()}
        {activeTab === 'documents' && <><PrivacyNote>{t('manageArtist.docsShared', { name: artistProfile?.name || '' })}</PrivacyNote>{renderDocumentsTab()}</>}
      </div>


      {/* Add/Edit Document Modal */}
      <AddContractModal
        isOpen={showAddDocModal}
        categoryLabel={getCategoryLabel(docCategory)}
        initialTitle={editingDoc?.title || ''}
        submitLabel={editingDoc ? t('manageArtist.save') : t('manageArtist.add')}
        submittingLabel={t('manageArtist.saving')}
        editing={!!editingDoc}
        owner={{ id: artistProfileId, name: artistProfile?.name || artist?.name || '' }}
        onClose={() => {
          setShowAddDocModal(false);
          setEditingDoc(null);
        }}
        onSave={async (documentData) => {
          // The uploaded file joins the artist's library, or takes the place
          // of the document being edited; the server builds the entry. A
          // refusal stays in the modal, with what was typed.
          try {
            await paintLibrary(changeLibrary(artistProfileId, false, libraryChangeFor(docCategory, editingDoc, documentData)));
          } catch (error) {
            rereadLibrary();
            throw new Error(libraryErrorText(error, t) || agentPlanErrorText(error, t, { self: true }) || t('manageArtist.saveDocumentFailed'));
          }
          appAlert(t(editingDoc ? 'manageArtist.documentUpdated' : 'manageArtist.documentAdded'));
        }}
      />

      <PdfViewerModal url={pdfViewerUrl} onClose={() => setPdfViewerUrl(null)} />
    </div>
  );
};

export default ManageArtistScreen;
