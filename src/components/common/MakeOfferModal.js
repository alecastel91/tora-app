import { clampDateRange, formatEventDate, localIsoDay } from '../../utils/dates';
import { readAmount, parseAmount } from '../../utils/currencies';
import { setLength } from '../../utils/setLength';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { CURRENCY_OPTIONS } from './CurrencyOptions';
import ReactDOM from 'react-dom';
import { appAlert } from '../../utils/dialogs';
import { PERFORMANCE_TYPES, performanceTypeLabel } from '../../utils/dealStatus';
import { isNotConnected, isVerificationGate, serverErrorText } from '../../utils/errors';
import { useAppContext } from '../../contexts/AppContext';
import apiService from '../../services/api';
import CitySearch from './CitySearch';
import TimeField from './TimeField';
import VenueSearch from './VenueSearch';
import { countriesByZone } from '../../data/profiles';
import { useNativeDesktop } from '../../utils/desktopV2';
import { CloseIcon } from '../../utils/icons';
import { useLanguage } from '../../contexts/LanguageContext';
import { hasNights, profileRoleLabel } from '../../utils/roles';

// Many profiles carry a country but no zone; the offer needs both.
const zoneOf = (country) => Object.keys(countriesByZone).find((z) => countriesByZone[z].includes(country)) || '';

// The final payment can never be due before the deposit.
const DEADLINE_KEYS = { start: 'depositDeadline', end: 'finalPaymentDeadline' };

// `outsider` ({ name, email, lang }): an artist not on TORA. The offer goes to
// them by email and becomes a booking when TORA accepts them (server:
// routes/externalOffers.js).
const MakeOfferModal = ({ isOpen, onClose, recipientProfile: recipientProp, outsider = null, presetArtist = null, onSuccess, onAgentOnly = null, dockAsDrawer = false, preferCountry = null, tour = null, suggestedDate = null }) => {
  const { t } = useLanguage();
  const recipientProfile = useMemo(
    () => (outsider ? { id: null, role: 'ARTIST', name: outsider.name, location: outsider.email } : recipientProp),
    [outsider, recipientProp],
  );

  const { user: currentUser, preferredCurrency } = useAppContext();
  // An offer made on a Tour Kickstart tour: its dates bound the date picker.
  const tourDay = (d) => (d ? String(d).slice(0, 10) : '');
  const tourFrom = tour ? tourDay(tour.startDate) : '';
  const tourTo = tour ? tourDay(tour.endDate) : '';
  const [loading, setLoading] = useState(false);
  const nativeDesktop = useNativeDesktop(); // desktop-v3.css docks this as a drawer
  const [error, setError] = useState('');
  const [representedArtists, setRepresentedArtists] = useState([]);
  // Bumped whenever geography is prefilled externally (modal open, venue pick)
  // so the CitySearch input — which reads city/country only on mount —
  // remounts and reflects the new value.
  const [geoPrefillKey, setGeoPrefillKey] = useState(0);
  // The rooms the venue listed (Edit profile → rooms): its own for a venue,
  // the picked TORA venue's for a promoter. Picking one fills stage + capacity.
  const [pickedVenueRooms, setPickedVenueRooms] = useState(null);
  const venueRoomList = ((currentUser?.role === 'VENUE' ? currentUser.venueRoomsSpec : pickedVenueRooms) || [])
    .filter((r) => r && String(r.name || '').trim());
  // The nights a promoter runs, or a radio's shows (Edit profile → nights): one tap fills the
  // event name and venue they retyped on every offer, and the city when it
  // is the promoter's own.
  const myNights = (hasNights(currentUser) && Array.isArray(currentUser.nights) ? currentUser.nights : []).filter((n) => n && String(n.name || '').trim());
  const pickNight = (night) => {
    const ownCity = night.city && currentUser.city && night.city.trim().toLowerCase() === currentUser.city.toLowerCase();
    setFormData((prev) => ({
      ...prev,
      eventName: night.name,
      ...(night.venue && currentUser.role !== 'VENUE' ? { venueName: night.venue, eventVenueId: '' } : {}),
      ...(ownCity ? { city: currentUser.city, country: currentUser.country, zone: currentUser.zone || '' } : {}),
    }));
    if (ownCity) setGeoPrefillKey((k) => k + 1);
  };
  const pickRoom = (room) => setFormData((prev) => ({
    ...prev,
    eventStage: room.name,
    ...(room.capacity ? { eventCapacity: String(room.capacity) } : {}),
  }));

  // Form state - simplified for Venue/Promoter initial offer
  const [formData, setFormData] = useState({
    eventName: '',
    venueName: '',
    eventVenueId: '',
    zone: '',
    country: '',
    city: '',
    date: '',
    eventStartTime: '',
    eventEndTime: '',
    timeTbc: false,
    fee: '',
    currency: 'USD',
    performanceType: 'DJ Set',
    setStartTime: '',
    setEndTime: '',
    depositDeadline: '',
    finalPaymentDeadline: '',
    notes: '',
    selectedArtistId: '',
    selectedArtistName: '',
    // Event logistics (venue-facing details)
    eventCapacity: '',
    eventRoomsCount: '',
    eventStage: '',
    lineup: [''],
    entranceFee: '',
    entranceFeeCurrency: '',
    entranceFeeNote: '',
    // Extras
    includeTravelIn: false,
    travelInNote: '',
    includeTravelOut: false,
    travelOutNote: '',
    includeTransportation: false,
    transportationNote: '',
    includeAccommodation: false,
    accommodationNote: '',
    includeMeals: false,
    mealsNote: ''
  });

  // Fetch represented artists when modal opens and recipient is an agent
  useEffect(() => {
    const fetchRepresentedArtists = async () => {
      if (isOpen && recipientProfile && recipientProfile.role === 'AGENT') {
        try {
          // Fetch the full profile data to get representingArtists array
          const profileData = await apiService.getProfile(recipientProfile.id);
          const roster = profileData.representingArtists || [];
          setRepresentedArtists(roster);
          // An agent with one artist: that is who the offer is for.
          if (roster.length === 1 && roster[0].profileId) {
            setFormData((prev) => (prev.selectedArtistId ? prev : {
              ...prev,
              selectedArtistId: roster[0].profileId,
              selectedArtistName: roster[0].name || '',
            }));
          }
        } catch (error) {
          console.error('Error fetching represented artists:', error);
          setRepresentedArtists([]);
        }
      } else {
        setRepresentedArtists([]);
      }
    };

    fetchRepresentedArtists();
  }, [isOpen, recipientProfile]);

  // A venue making an offer IS the venue — prefill their name (promoters
  // book many rooms, so they keep typing it) plus their own capacity/rooms.
  // Also prefill the geography from the initiator's own profile location, and
  // seed lineup row 0 with the booked artist. Must run above the early
  // return: hooks can never sit after a conditional return.
  useEffect(() => {
    if (!isOpen) return;
    setFormData((prev) => {
      const next = { ...prev };
      // The booker already chose this artist before picking their agent.
      if (presetArtist && !next.selectedArtistId) {
        next.selectedArtistId = presetArtist.profileId;
        next.selectedArtistName = presetArtist.name;
      }
      if (currentUser.role === 'VENUE') {
        if (!next.venueName) next.venueName = currentUser.name;
        if (next.eventCapacity === '' && currentUser.venueCapacity != null) next.eventCapacity = String(currentUser.venueCapacity);
        if (next.eventRoomsCount === '' && currentUser.venueRooms != null) next.eventRoomsCount = String(currentUser.venueRooms);
        // One listed room is the room.
        const named = (currentUser.venueRoomsSpec || []).filter((r) => r && String(r.name || '').trim());
        if (named.length === 1 && !next.eventStage) next.eventStage = named[0].name;
      }
      // Geography prefill from the initiator's own profile location — unless
      // this offer is for a tour somewhere else: then the tour's country.
      const tourElsewhere = tour && (tour.country ? tour.country !== currentUser.country : tour.zone && tour.zone !== currentUser.zone);
      if (!next.city && !next.country && tourElsewhere) {
        next.country = tour.country || '';
        next.zone = tour.zone || '';
      } else if (!next.city && !next.country && currentUser.city && currentUser.country) {
        next.city = currentUser.city;
        next.country = currentUser.country;
        next.zone = currentUser.zone || zoneOf(currentUser.country);
      }
      // A one-day tour has its date; any tour has its currency (the artist's,
      // the one their minimum is in). Otherwise the member's own currency.
      if (tour && !next.date && tourFrom && tourFrom === tourTo) next.date = tourFrom;
      // From Calendar Matches: the first night both sides have open.
      if (!next.date && suggestedDate) next.date = suggestedDate;
      next.currency = (tour && tour.revenueCurrency) || preferredCurrency || next.currency;
      // An artist who only plays live is booked for a live performance.
      const styles = recipientProfile.role === 'ARTIST' ? recipientProfile.playStyles || [] : [];
      if (styles.length && styles.every((s) => s === 'LIVE')) next.performanceType = 'Live Performance';
      // Lineup row 0 = the booked artist (direct recipient, or the agent's
      // chosen artist once picked).
      const bookedName = recipientProfile.role === 'ARTIST' ? recipientProfile.name : '';
      if (bookedName && (!next.lineup?.[0] || next.lineup[0] === '')) {
        next.lineup = [bookedName, ...(next.lineup || []).slice(1)];
      }
      return next;
    });
    setGeoPrefillKey((k) => k + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Keep lineup row 0 in sync with the agent's selected artist.
  useEffect(() => {
    if (!isOpen || recipientProfile.role !== 'AGENT') return;
    setFormData((prev) => {
      const lineup = [...(prev.lineup || [''])];
      lineup[0] = formData.selectedArtistName || '';
      return { ...prev, lineup };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.selectedArtistName]);

  const formRef = useRef(null); // above the early return: hooks keep their order

  if (!isOpen) return null;

  // Event logistics (capacity / rooms / stage) are mandatory whenever the
  // offer INITIATOR is a promoter or a venue — they own the event and must
  // declare these details regardless of whether a TORA venue is tagged.
  const logisticsRequired =
    currentUser.role === 'PROMOTER' || currentUser.role === 'VENUE';

  const handleChange = (field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  // Lineup: free-text artist name rows (row 0 is the booked artist).
  const handleLineupChange = (index, value) => {
    setFormData((prev) => {
      const lineup = [...(prev.lineup || [''])];
      lineup[index] = value;
      return { ...prev, lineup };
    });
  };
  const addLineupRow = () => {
    setFormData((prev) => ({ ...prev, lineup: [...(prev.lineup || ['']), ''] }));
  };
  const removeLineupRow = (index) => {
    setFormData((prev) => {
      const lineup = (prev.lineup || ['']).filter((_, i) => i !== index);
      return { ...prev, lineup: lineup.length ? lineup : [''] };
    });
  };

  // A promoter picking a TORA venue prefills capacity/rooms/location from it.
  const handleVenuePick = (name, id, venue) => {
    setPickedVenueRooms(Array.isArray(venue?.venueRoomsSpec) ? venue.venueRoomsSpec : null);
    setFormData((prev) => {
      const next = { ...prev, venueName: name, eventVenueId: id || '' };
      if (venue) {
        if (venue.venueCapacity != null) next.eventCapacity = String(venue.venueCapacity);
        if (venue.venueRooms != null) next.eventRoomsCount = String(venue.venueRooms);
        if (venue.city && venue.country) {
          next.city = venue.city;
          next.country = venue.country;
          if (venue.zone) next.zone = venue.zone;
          setGeoPrefillKey((k) => k + 1);
        }
      }
      return next;
    });
  };

  const handleArtistChange = (e) => {
    const selectedId = e.target.value;
    const selectedArtist = representedArtists.find(artist => artist.profileId === selectedId);
    setFormData(prev => ({
      ...prev,
      selectedArtistId: selectedId,
      selectedArtistName: selectedArtist ? selectedArtist.name : ''
    }));
  };

  // Cascading dropdown handlers for location

  // From the times only (23:00–01:00 = 120); equal or partial times give 0.
  const setDuration = setLength({ setStartTime: formData.setStartTime, setEndTime: formData.setEndTime }) || 0;

  // A missing field used to only set the error at the TOP of a long form,
  // while Send sits at the bottom, so the tap seemed to do nothing. The error
  // now also shows beside Send, and the form jumps to the field itself.
  const failOn = (field, message) => {
    setError(message);
    const el = formRef.current?.querySelector(`[name="${field}"], [data-field="${field}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    (el.matches('input, select, textarea') ? el : el.querySelector('input'))?.focus({ preventScroll: true });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    // Validation
    if (recipientProfile.role === 'AGENT' && !formData.selectedArtistId) {
      failOn('selectedArtistId', t('offer.selectArtistError'));
      return;
    }
    if (!formData.venueName.trim()) {
      failOn('venueName', t('offer.venueRequired'));
      return;
    }
    if (!formData.city || !formData.country || !(formData.zone || zoneOf(formData.country))) {
      failOn('city', t('offer.cityRequired'));
      return;
    }
    if (!formData.date) {
      failOn('date', t('offer.dateRequired'));
      return;
    }

    // The date is YYYY-MM-DD: compared as a string, so the local time zone
    // cannot shift it into yesterday.
    if (formData.date < localIsoDay()) {
      appAlert(t('offer.dateInPast'));
      return;
    }

    // "1500", "1500,50", full-width digits: one reading for every keyboard,
    // rounded first (0.3 yen is no fee). Whole yen and won, cents elsewhere.
    const feeValue = readAmount(formData.fee, formData.currency);
    if (!(feeValue > 0)) {
      failOn('fee', t('chat.enterValidFee'));
      return;
    }

    // The server stores the ticket price as a whole number: read it like any
    // amount ("1 500", full-width digits) and refuse decimals or an unreadable
    // value instead of cutting "12.50" to 12 or "1,500" to 1.
    const ticketCurrency = formData.entranceFeeCurrency || formData.currency;
    const hasEntrance = String(formData.entranceFee ?? '').trim() !== '';
    const entranceValue = hasEntrance ? parseAmount(formData.entranceFee, ticketCurrency) : undefined;
    if (hasEntrance && !Number.isInteger(entranceValue)) {
      failOn('entranceFee', t('bookings.ticketPriceInvalid'));
      return;
    }

    // Event capacity + rooms + stage are required whenever the initiator is a
    // promoter or a venue. Each error names the specific missing field.
    if (logisticsRequired) {
      const cap = parseInt(formData.eventCapacity, 10);
      if (!formData.eventCapacity || Number.isNaN(cap) || cap <= 0) {
        failOn('eventCapacity', t('offer.capacityRequired'));
        return;
      }
      const rooms = parseInt(formData.eventRoomsCount, 10);
      if (!formData.eventRoomsCount || Number.isNaN(rooms) || rooms <= 0) {
        failOn('eventRoomsCount', t('offer.roomsRequired'));
        return;
      }
      if (!formData.eventStage.trim()) {
        failOn('eventStage', t('offer.stageRequired'));
        return;
      }
    }

    // Validate that set time is within event time
    if (!formData.timeTbc && formData.setStartTime && formData.setEndTime && formData.eventStartTime && formData.eventEndTime) {
      const [eventStartHour, eventStartMin] = formData.eventStartTime.split(':').map(Number);
      const [eventEndHour, eventEndMin] = formData.eventEndTime.split(':').map(Number);
      const [setStartHour, setStartMin] = formData.setStartTime.split(':').map(Number);
      const [setEndHour, setEndMin] = formData.setEndTime.split(':').map(Number);

      const eventStartTotalMin = eventStartHour * 60 + eventStartMin;
      let eventEndTotalMin = eventEndHour * 60 + eventEndMin;
      let setStartTotalMin = setStartHour * 60 + setStartMin;
      let setEndTotalMin = setEndHour * 60 + setEndMin;

      // Overnight event (22:00–05:00): put the set on the same timeline, so a
      // 01:00 set reads as after midnight rather than before the doors open.
      if (eventEndTotalMin < eventStartTotalMin) {
        eventEndTotalMin += 24 * 60;
        if (setStartTotalMin < eventStartTotalMin) setStartTotalMin += 24 * 60;
        if (setEndTotalMin < eventStartTotalMin) setEndTotalMin += 24 * 60;
      }
      if (setEndTotalMin < setStartTotalMin) {
        setEndTotalMin += 24 * 60;
      }

      // Check if set time is within event time
      if (setStartTotalMin < eventStartTotalMin || setEndTotalMin > eventEndTotalMin) {
        appAlert(t('offer.setTimeRange'));
        return;
      }
    }

    setLoading(true);

    try {
      // Build extras object
      const extras = {};
      if (formData.includeTravelIn) extras.travelIn = formData.travelInNote || 'Included';
      if (formData.includeTravelOut) extras.travelOut = formData.travelOutNote || 'Included';
      if (formData.includeTransportation) extras.transportation = formData.transportationNote || 'Included';
      if (formData.includeAccommodation) extras.accommodation = formData.accommodationNote || 'Included';
      if (formData.includeMeals) extras.meals = formData.mealsNote || 'Included';

      // Call backend API to create deal
      const dealData = {
        initiatorProfileId: currentUser.id,
        recipientProfileId: recipientProfile.id,
        eventName: formData.eventName,
        venueName: formData.venueName || recipientProfile.name,
        zone: formData.zone || zoneOf(formData.country),
        country: formData.country,
        city: formData.city,
        date: formData.date,
        // 'TBC' is stored as the time itself: every reader shows it as-is.
        startTime: formData.timeTbc ? 'TBC' : formData.eventStartTime,
        endTime: formData.timeTbc ? 'TBC' : formData.eventEndTime,
        // The hidden set-time row keeps its state so unticking restores it; nothing of it is sent.
        setStartTime: formData.timeTbc ? '' : formData.setStartTime,
        setEndTime: formData.timeTbc ? '' : formData.setEndTime,
        fee: feeValue,
        currency: formData.currency,
        performanceType: formData.performanceType,
        setDuration: formData.timeTbc ? null : setDuration,
        extras: Object.keys(extras).length > 0 ? extras : undefined,
        depositDeadline: formData.depositDeadline || undefined,
        finalPaymentDeadline: formData.finalPaymentDeadline || undefined,
        notes: formData.notes,
        artistId: formData.selectedArtistId || undefined,
        artistName: formData.selectedArtistName || undefined,
        eventVenueId: formData.eventVenueId || undefined,
        // Made from a tour: the server checks the tour is this artist's and
        // still taking offers (409 TOUR_CLOSED_TO_OFFERS otherwise). Only sent
        // when the offer is for the tour's own artist.
        tourId: tour?.id && (formData.selectedArtistId || recipientProfile?.id) === (tour.artistId || tour.artist?.id || recipientProfile?.id)
          ? tour.id : undefined,
        // Event logistics
        eventCapacity: formData.eventCapacity ? parseInt(formData.eventCapacity, 10) : undefined,
        eventRoomsCount: formData.eventRoomsCount ? parseInt(formData.eventRoomsCount, 10) : undefined,
        eventStage: formData.eventStage.trim() || undefined,
        lineup: (formData.lineup || [])
          .map((name) => name.trim())
          .filter(Boolean)
          .map((name) => ({ name })),
        entranceFee: hasEntrance ? entranceValue : undefined,
        entranceFeeCurrency: hasEntrance ? ticketCurrency : undefined,
        entranceFeeNote: formData.entranceFeeNote.trim() || undefined
      };

      const response = outsider
        // The server reads the offer terms only; the artist is the address.
        ? await apiService.sendExternalOffer({ ...dealData, artistName: outsider.name, email: outsider.email, lang: outsider.lang })
        : await apiService.createDeal(dealData);

      // Close modal on success
      setLoading(false);
      onClose();

      // Call onSuccess callback if provided
      if (onSuccess) {
        onSuccess(response);
      }

      // Reset form
      setFormData({
        eventName: '',
        venueName: '',
        eventVenueId: '',
        zone: '',
        country: '',
        city: '',
        date: '',
        eventStartTime: '',
        eventEndTime: '',
        timeTbc: false,
        fee: '',
        currency: 'USD',
        performanceType: 'DJ Set',
        setStartTime: '',
        setEndTime: '',
        depositDeadline: '',
        finalPaymentDeadline: '',
            notes: '',
        selectedArtistId: '',
        selectedArtistName: '',
        eventCapacity: '',
        eventRoomsCount: '',
        eventStage: '',
        lineup: [''],
        entranceFee: '',
        entranceFeeCurrency: '',
        entranceFeeNote: '',
        includeTravelIn: false,
        travelInNote: '',
        includeTravelOut: false,
        travelOutNote: '',
        includeTransportation: false,
        transportationNote: '',
        includeAccommodation: false,
        accommodationNote: '',
        includeMeals: false,
        mealsNote: ''
      });
    } catch (err) {
      const code = err.response?.data?.code;
      // OFFER_LIMIT / VERIFICATION_REQUIRED are handled by the global
      // dialogs (api.js events) — no second error inside the modal.
      if (isNotConnected(err)) {
        setError(t('offer.notConnected'));
      } else if (code === 'OFFERS_VIA_AGENT_ONLY') {
        // Changed since the choice was shown: say so, then back to the agents.
        const text = t('offer.viaAgentOnly', { name: recipientProfile?.name });
        if (onAgentOnly) { appAlert(text); onAgentOnly(); } else setError(text);
      } else if (code !== 'OFFER_LIMIT' && !isVerificationGate(err)) {
        setError(serverErrorText(err, t, t('offer.createFailed'), { self: currentUser?.role === 'AGENT' }));
      }
      setLoading(false);
    }
  };

  const isArtistOrAgent = currentUser.role === 'ARTIST' || currentUser.role === 'AGENT';


  // Portal to body: the desktop drawer system docks the tour screen via
  // body:has(> .md-drawer), which only matches direct body children — and
  // the overlay must escape parent stacking contexts like the chat screen.
  return ReactDOM.createPortal(
    <div className={`make-offer-modal-overlay${dockAsDrawer ? ' md-drawer' : ''}`} onClick={onClose}>
      <div className="make-offer-modal" onClick={(e) => e.stopPropagation()}>
        <div className="make-offer-header">
          <button className="back-btn" onClick={onClose}>
            {nativeDesktop ? <CloseIcon /> : (
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                <path d="M15 18L9 12L15 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            )}
          </button>
          <h2>{outsider ? t('externalOffer.title') : t('tour.makeAnOffer')}</h2>
          <div style={{ width: '24px' }}></div>
        </div>

        <div className="make-offer-recipient">
          <div className="recipient-avatar">
            {recipientProfile.avatar ? (
              <img src={recipientProfile.avatar} alt={recipientProfile.name} />
            ) : (
              recipientProfile.name.charAt(0).toUpperCase()
            )}
          </div>
          <div className="recipient-info">
            <h3>{recipientProfile.name}</h3>
            <p>{profileRoleLabel(recipientProfile, t)} • {recipientProfile.location}</p>
          </div>
        </div>
        {outsider && <p className="mx-5 mb-2 mt-3 text-[12px] leading-[18px] text-white/60">{t('externalOffer.formNote', { name: outsider.name })}</p>}

        <form ref={formRef} onSubmit={handleSubmit} className="make-offer-form">
          {error && (
            <div className="error-message">
              {error}
            </div>
          )}

          {recipientProfile.role === 'AGENT' && (
            <div className="form-section">
              <h4>{t('offer.artistSelection')}</h4>

              <div className="form-group">
                <label>{t('offer.selectArtistToBook')} *</label>
                <select
                  name="selectedArtistId"
                  value={formData.selectedArtistId}
                  onChange={handleArtistChange}
                  className="form-input"
                  required
                >
                  <option value="">{t('offer.selectAnArtist')}</option>
                  {representedArtists.map(artist => (
                    <option key={artist.profileId} value={artist.profileId}>
                      {artist.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div className="form-section">
            <h4>{t('offer.eventDetails')}</h4>

            <div className="form-group">
              <label>{t('offer.eventName')}</label>
              {myNights.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2">
                  {myNights.map((night) => (
                    <button key={night.name} type="button" onClick={() => pickNight(night)}
                      className={`cursor-pointer rounded-full border px-3 py-1 text-[12px] ${formData.eventName === night.name ? 'border-infrared bg-infrared/15 text-white' : 'border-white/15 bg-transparent text-white/70'}`}>
                      {night.name}
                    </button>
                  ))}
                </div>
              )}
              <input
                type="text"
                value={formData.eventName}
                onChange={(e) => handleChange('eventName', e.target.value)}
                placeholder={t('offer.eventNamePlaceholder')}
                className="form-input"
              />
            </div>

            <div className="form-group" data-field="venueName">
              <label>{t('offer.venueName')} *</label>
              {currentUser.role === 'PROMOTER' && !outsider ? (
                // Promoters run events in other people's rooms — autocomplete
                // against TORA venues (links eventVenueId); free text stays
                // valid for off-platform venues. An offer by email names the
                // venue in text only: it has no venue-consent step.
                <VenueSearch
                  venueName={formData.venueName}
                  venueId={formData.eventVenueId || null}
                  onSelect={handleVenuePick}
                />
              ) : (
                <input
                  type="text"
                  name="venueName"
                  value={formData.venueName}
                  onChange={(e) => handleChange('venueName', e.target.value)}
                  placeholder={isArtistOrAgent ? recipientProfile.name : t('offer.yourVenueName')}
                  className="form-input"
                  required
                />
              )}
              {!!formData.eventVenueId && (
                <p className="m-0 mt-2 text-xs leading-relaxed text-infrared/90">
                  {t('offer.venueConfirmDisclaimer')}
                </p>
              )}
            </div>

            <div className="form-group" data-field="city">
              <label>{t('editProfile.city')} *</label>
              <CitySearch
                key={`city-${geoPrefillKey}`}
                city={formData.city}
                country={formData.country}
                zone={formData.zone}
                preferCountry={preferCountry}
                onSelect={(city, country, zone) => setFormData((prev) => ({ ...prev, city, country, zone }))}
              />
            </div>

            <div className="form-group">
              <label>{t('tour.date')} *</label>
              <input className="form-input"
                type="date"
                name="date"
                value={formData.date}
                min={tourFrom || undefined}
                max={tourTo || undefined}
                onChange={(e) => handleChange('date', e.target.value)}
                required
              />
              {tour && tourFrom && (
                <span className="form-hint">{t('offer.tourDatesHint', { from: formatEventDate(tourFrom, t('dateFormat.locale')), to: formatEventDate(tourTo, t('dateFormat.locale')) })}</span>
              )}
            </div>

            <div className="form-group">
              <label className="checkbox-label">
                <input type="checkbox" checked={formData.timeTbc} onChange={(e) => handleChange('timeTbc', e.target.checked)} />
                <span>{t('offer.timeTbc')}</span>
              </label>
              <span className="form-hint">{t('offer.timeTbcHint')}</span>
            </div>
            {!formData.timeTbc && (
            <div className="form-row">
              <div className="form-group">
                <label>{t('offer.eventStartTime')}</label>
                <TimeField
                  value={formData.eventStartTime}
                  onChange={(v) => handleChange('eventStartTime', v)}
                  />
              </div>

              <div className="form-group">
                <label>{t('offer.eventEndTime')}</label>
                <TimeField
                  value={formData.eventEndTime}
                  onChange={(v) => handleChange('eventEndTime', v)}
                  />
              </div>
            </div>
            )}
          </div>

          <div className="form-section">
            <h4>{t('offer.financialTerms')}</h4>

            <div className="form-row">
              <div className="form-group" style={{ flex: 2 }}>
                <label>{t('tour.fee')} *</label>
                <input
                  type="text"
                  inputMode="decimal"
                  name="fee"
                  value={formData.fee}
                  onChange={(e) => handleChange('fee', e.target.value)}
                  placeholder="0"
                  className="form-input"
                  required
                />
                {tour && !tour.hideFee && tour.feeExpectation && (
                  <span className="form-hint">{t('offer.tourFeeHint', { fee: tour.feeExpectation })}</span>
                )}
              </div>

              <div className="form-group" style={{ flex: 1, alignSelf: 'flex-start' }}>
                <label>{t('chat.currency')}</label>
                <select
                  value={formData.currency}
                  onChange={(e) => handleChange('currency', e.target.value)}
                  className="form-input"
                >
{CURRENCY_OPTIONS}
                </select>
              </div>
            </div>

          </div>

          <div className="form-section">
            <h4>{t('chat.extras')}</h4>

            <div className="extras-grid">
              <div className="extra-item">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={formData.includeTravelIn}
                    onChange={(e) => handleChange('includeTravelIn', e.target.checked)}
                  />
                  <span>{t('chat.travelIn')}</span>
                </label>
                {formData.includeTravelIn && (
                  <input
                    type="text"
                    value={formData.travelInNote}
                    onChange={(e) => handleChange('travelInNote', e.target.value)}
                    placeholder={t('offer.travelInPlaceholder')}
                    className="form-input extra-note"
                  />
                )}
              </div>

              <div className="extra-item">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={formData.includeTravelOut}
                    onChange={(e) => handleChange('includeTravelOut', e.target.checked)}
                  />
                  <span>{t('chat.travelOut')}</span>
                </label>
                {formData.includeTravelOut && (
                  <input
                    type="text"
                    value={formData.travelOutNote}
                    onChange={(e) => handleChange('travelOutNote', e.target.value)}
                    placeholder={t('offer.travelOutPlaceholder')}
                    className="form-input extra-note"
                  />
                )}
              </div>

              <div className="extra-item">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={formData.includeTransportation}
                    onChange={(e) => handleChange('includeTransportation', e.target.checked)}
                  />
                  <span>{t('offer.groundTransportation')}</span>
                </label>
                {formData.includeTransportation && (
                  <input
                    type="text"
                    value={formData.transportationNote}
                    onChange={(e) => handleChange('transportationNote', e.target.value)}
                    placeholder={t('offer.transportationPlaceholder')}
                    className="form-input extra-note"
                  />
                )}
              </div>

              <div className="extra-item">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={formData.includeAccommodation}
                    onChange={(e) => handleChange('includeAccommodation', e.target.checked)}
                  />
                  <span>{t('chat.accommodation')}</span>
                </label>
                {formData.includeAccommodation && (
                  <input
                    type="text"
                    value={formData.accommodationNote}
                    onChange={(e) => handleChange('accommodationNote', e.target.value)}
                    placeholder={t('offer.accommodationPlaceholder')}
                    className="form-input extra-note"
                  />
                )}
              </div>

              <div className="extra-item">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={formData.includeMeals}
                    onChange={(e) => handleChange('includeMeals', e.target.checked)}
                  />
                  <span>{t('chat.meals')}</span>
                </label>
                {formData.includeMeals && (
                  <input
                    type="text"
                    value={formData.mealsNote}
                    onChange={(e) => handleChange('mealsNote', e.target.value)}
                    placeholder={t('offer.mealsPlaceholder')}
                    className="form-input extra-note"
                  />
                )}
              </div>
            </div>
          </div>

          <div className="form-section">
            <h4>{t('offer.performanceDetails')}</h4>

            <div className="form-row">
              <div className="form-group">
                <label>{t('offer.performanceType')}</label>
                <select
                  value={formData.performanceType}
                  onChange={(e) => handleChange('performanceType', e.target.value)}
                  className="form-input"
                >
                  {PERFORMANCE_TYPES.map((v) => <option key={v} value={v}>{performanceTypeLabel(v, t)}</option>)}
                </select>
              </div>
            </div>

            {!formData.timeTbc && (
            <div className="form-row">
              <div className="form-group">
                <label>{t('offer.setStartTime')}</label>
                <TimeField
                  value={formData.setStartTime}
                  onChange={(v) => handleChange('setStartTime', v)}
                  />
              </div>

              <div className="form-group">
                <label>{t('offer.setEndTime')}</label>
                <TimeField
                  value={formData.setEndTime}
                  onChange={(v) => handleChange('setEndTime', v)}
                  />
              </div>

              <div className="form-group">
                <label>{t('offer.setDuration')}</label>
                <div className="form-input" style={{
                  backgroundColor: 'rgba(255, 255, 255, 0.03)',
                  color: setDuration > 0 ? 'var(--text-white)' : 'rgba(255, 255, 255, 0.3)',
                  cursor: 'not-allowed'
                }}>
                  {setDuration > 0 ? t('offer.durationMinutes', { n: setDuration }) : '--'}
                </div>
              </div>
            </div>
            )}
          </div>

          <div className="form-section">
            <h4>{t('offer.eventLogistics')}</h4>

            {/* Capacity, rooms and stage belong to the booker; an artist or agent countering only sees the lineup. */}
            {logisticsRequired && (<>
            <div className="form-row">
              <div className="form-group">
                <label>{t('offer.eventCapacity')} *</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  name="eventCapacity"
                  value={formData.eventCapacity}
                  onChange={(e) => handleChange('eventCapacity', e.target.value)}
                  onWheel={(e) => e.target.blur()}
                  placeholder={t('offer.eventCapacityPlaceholder')}
                  className="form-input"
                  required
                />
              </div>

              <div className="form-group">
                <label>{t('offer.eventRooms')} *</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  name="eventRoomsCount"
                  value={formData.eventRoomsCount}
                  onChange={(e) => handleChange('eventRoomsCount', e.target.value)}
                  onWheel={(e) => e.target.blur()}
                  placeholder={t('offer.eventRoomsPlaceholder')}
                  className="form-input"
                  required
                />
              </div>
            </div>

            <div className="form-group">
              <label>{t('offer.eventStage')} *</label>
              {venueRoomList.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2">
                  {venueRoomList.map((room) => (
                    <button key={room.name} type="button" onClick={() => pickRoom(room)}
                      className={`cursor-pointer rounded-full border px-3 py-1 text-[12px] ${formData.eventStage === room.name ? 'border-infrared bg-infrared/15 text-white' : 'border-white/15 bg-transparent text-white/70'}`}>
                      {room.name}{room.capacity ? ` · ${room.capacity}` : ''}
                    </button>
                  ))}
                </div>
              )}
              <input
                type="text"
                name="eventStage"
                  value={formData.eventStage}
                onChange={(e) => handleChange('eventStage', e.target.value)}
                placeholder={t('offer.eventStagePlaceholder')}
                className="form-input"
                required
              />
            </div>
            </>)}

            <div className="form-group">
              <label>{t('offer.lineup')}</label>
              {(formData.lineup || ['']).map((name, i) => (
                <div key={i} className="flex items-center gap-2 mb-2">
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => handleLineupChange(i, e.target.value)}
                    placeholder={i === 0 ? t('offer.lineupHeadlinerPlaceholder') : t('offer.lineupPlaceholder')}
                    className="form-input flex-1"
                  />
                  {i > 0 && (
                    <button
                      type="button"
                      onClick={() => removeLineupRow(i)}
                      aria-label={t('offer.removeArtist')}
                      className="shrink-0 w-9 h-9 flex items-center justify-center rounded-lg bg-[#0c0c11] border border-white/10 text-white/50 hover:text-infrared hover:border-infrared/40 cursor-pointer transition-colors"
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M18 6L6 18M6 6l12 12"/>
                      </svg>
                    </button>
                  )}
                </div>
              ))}
              <button
                type="button"
                onClick={addLineupRow}
                className="mt-1 bg-transparent border-none p-0 text-xs text-infrared/90 hover:text-infrared cursor-pointer font-tech transition-colors"
              >
                + {t('offer.addArtist')}
              </button>
            </div>

            <div className="form-row">
              <div className="form-group" style={{ flex: 2 }}>
                <label>{t('offer.tickets')}</label>
                <input
                  // Text, not number: a number input hands back '' for "1,500",
                  // so the price vanished silently instead of being refused.
                  type="text"
                  inputMode="numeric"
                  name="entranceFee"
                  value={formData.entranceFee}
                  onChange={(e) => handleChange('entranceFee', e.target.value)}
                  placeholder={t('offer.entranceFeePlaceholder')}
                  className="form-input"
                />
              </div>

              <div className="form-group" style={{ flex: 1 }}>
                <label>{t('chat.currency')}</label>
                <select
                  value={formData.entranceFeeCurrency || formData.currency}
                  onChange={(e) => handleChange('entranceFeeCurrency', e.target.value)}
                  className="form-input"
                >
{CURRENCY_OPTIONS}
                </select>
              </div>
            </div>

            <div className="form-group">
              <label>{t('offer.entranceFeeNote')}</label>
              <input
                type="text"
                value={formData.entranceFeeNote}
                onChange={(e) => handleChange('entranceFeeNote', e.target.value)}
                placeholder={t('offer.entranceFeeNotePlaceholder')}
                className="form-input"
              />
            </div>
          </div>

          <div className="form-section">
            <h4>{t('offer.paymentDeadlines')}</h4>
            <p className="m-0 mb-2.5 text-xs leading-relaxed text-white/45">
              {t('offer.paymentDeadlinesHint')}
            </p>
            <div className="form-row">
              <div className="form-group">
                <label>{t('offer.depositDeadline')}</label>
                <input
                  className="form-input"
                  type="date"
                  min={localIsoDay()}
                  value={formData.depositDeadline}
                  onChange={(e) => setFormData((prev) => clampDateRange(prev, 'depositDeadline', e.target.value, DEADLINE_KEYS))}
                />
              </div>
              <div className="form-group">
                <label>{t('offer.finalPaymentDeadline')}</label>
                <input
                  className="form-input"
                  type="date"
                  min={formData.depositDeadline || localIsoDay()}
                  value={formData.finalPaymentDeadline}
                  onChange={(e) => setFormData((prev) => clampDateRange(prev, 'finalPaymentDeadline', e.target.value, DEADLINE_KEYS))}
                />
              </div>
            </div>
          </div>

          <div className="form-section">
            <h4>{t('offer.additionalInfo')}</h4>

            <div className="form-group">
              <label>{t('offer.notesOptional')}</label>
              <textarea
                value={formData.notes}
                onChange={(e) => handleChange('notes', e.target.value)}
                placeholder={t('offer.notesPlaceholder')}
                className="form-textarea"
                rows="2"
              />
            </div>
          </div>

          {error && <div className="error-message" role="alert">{error}</div>}

          <div className="make-offer-actions">
            <button type="button" className="btn btn-outline" onClick={onClose} disabled={loading}>
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={loading}
            >
              {loading ? t('offer.sendingOffer') : t('offer.sendOffer')}
            </button>
          </div>
        </form>
      </div>
    </div>
  , document.body);
};

export default MakeOfferModal;
