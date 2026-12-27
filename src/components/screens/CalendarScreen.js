import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useLanguage } from '../../contexts/LanguageContext';
import { isArtistSideForDeal } from '../../utils/contractSigner';
import { OFF_STATUSES, dealIsForArtist, performanceTypeLabel, formatFee, statusLabel } from '../../utils/dealStatus';
import { profileRoleLabel } from '../../utils/roles';
import { useAppContext } from '../../contexts/AppContext';
import { zones, countriesByZone, citiesByCountry } from '../../data/profiles';
import { CalendarIcon, ListIcon, LockIcon } from '../../utils/icons';
import Modal from '../common/Modal';
import apiService from '../../services/api';
import { clampDateRange, localIsoDay } from '../../utils/dates';
import { appAlert } from '../../utils/dialogs';
import { isYearlyViewer } from '../../utils/subscription';
import { useNativeDesktop } from '../../utils/desktopV2';
import CalendarSyncScreen from '../common/CalendarSyncScreen';
import CalendarReviewSheet from '../common/CalendarReviewSheet';
import CalendarDaySheet from '../common/CalendarDaySheet';
import useCalendarSettings from '../../hooks/useCalendarSettings';
import useExternalEvents, { announceEventsChanged } from '../../hooks/useExternalEvents';
import useLiveDeals from '../../hooks/useLiveDeals';
import { serverErrorText } from '../../utils/errors';
import { ensureCalendarAiConsent } from '../../utils/aiConsent';
import { createDateSaveQueue, keepUnsaved, putBackUnsaved, sendInOrder, settleUnsaved, takeUnsaved, waitingSends } from '../../utils/dateSaveQueue';

/**
 * Own availability + travel schedule. With `targetProfile` (an agent editing a
 * represented artist from Tour > Calendar) every read and write goes to that
 * profile instead of the active one, and updates flow back through
 * `onTargetUpdated` rather than the app context.
 */
// limited: the free calendar. Open dates and the member's own linked calendars
// (founder 2026-12-23); trips and visibility show as locked rows that lead to Premium.
const CalendarScreen = ({ onSeeMatches = null, targetProfile = null, limited = false, onUpgrade = null }) => {
  const { t } = useLanguage();
  const { user, patchProfile } = useAppContext();
  // The user's own calendar links and imports.
  const ownerId = user?.id || null;
  const calendarSettings = useCalendarSettings(ownerId);
  // A target (agent editing a represented artist) is owned here: the parent
  // hands in { id, name, role } and this screen loads and keeps the fresh row.
  // Remounted per artist (key) by the parent, so no cross-artist bleed.
  const [target, setTarget] = useState(targetProfile);
  const profile = targetProfile ? target : user;
  const applyUpdate = (p) => (targetProfile ? setTarget((cur) => ({ ...cur, ...p, id: cur.id })) : patchProfile(p.id, p));
  // The profile as of the latest render: an answer that lands after an await
  // merges into it, never into the row captured before (other fields may
  // have changed meanwhile and would be put back).
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const mountedRef = useRef(true);
  React.useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  /** Another calendar, or none, is on screen by now. */
  const hasLeft = (profileId) => !mountedRef.current || profileRef.current?.id !== profileId;
  const applyLatest = (fields) => applyUpdate({ ...fields, id: profileRef.current?.id });
  // Calendar privacy: tightening to CONNECTED_ONLY is the Yearly perk;
  // relaxing back to EVERYONE stays available at any tier so a lapsed
  // subscriber is never trapped with a hidden calendar (backend agrees).
  // Own calendar: the viewer's tier. An artist edited by their agent: the
  // artist's Yearly flag (the API exposes it as a boolean to non-owners).
  const canEditVisibility = isYearlyViewer(profile) || !!profile?.yearlyFlag;
  const canSelectVisibility = (value) => value === 'EVERYONE' || canEditVisibility;
  const [visibilitySaving, setVisibilitySaving] = useState(false);
  const handleVisibilityChange = async (value) => {
    if (!canSelectVisibility(value) || visibilitySaving) return;
    if ((profile?.calendarVisibility || 'EVERYONE') === value) return;
    setVisibilitySaving(true);
    try {
      const updatedProfile = await apiService.updateProfile(profile.id, { calendarVisibility: value });
      // Only what changed: its dates and trips may be from before a save still under way.
      applyUpdate({ id: updatedProfile.id, calendarVisibility: updatedProfile.calendarVisibility });
    } catch (error) {
      console.error('Failed to update calendar visibility:', error);
      appAlert(t('calendar.visibilitySaveFailed'));
    } finally {
      setVisibilitySaving(false);
    }
  };
  const [selectedDates, setSelectedDates] = useState(new Set(profile?.availableDates || []));
  // Per-tap delta saving of the open dates (see utils/dateSaveQueue).
  const [saveQueue] = useState(() => createDateSaveQueue(profile?.availableDates));
  // Saves under way, dates and trips apart: a stalled trip never holds the
  // dates back. `seen` moves when one starts and when it ends: a read that
  // overlaps it may hold the calendar from before it.
  const savesRef = useRef({ dates: { busy: 0, seen: 0, chain: Promise.resolve() }, trips: { busy: 0, seen: 0, chain: Promise.resolve() } });
  const saving = async (what, promise) => {
    const saves = savesRef.current[what];
    saves.seen += 1; saves.busy += 1;
    saves.chain = Promise.allSettled([saves.chain, promise]);
    try { return await promise; } finally { saves.seen += 1; saves.busy -= 1; }
  };
  /**
   * Read the profile and hand `apply(fresh, clean)` the parts no save
   * overlapped, reading again for the others once their saves are done.
   * Stops when the calendar changes owner, or after a few tries (what is on
   * screen is then the newest there is).
   */
  const readSettled = async (profileId, parts, apply) => {
    let missing = parts;
    for (let i = 0; missing.length && i < 4; i += 1) {
      const saves = savesRef.current;
      if (i) await Promise.all(missing.map((part) => saves[part].chain));
      const before = missing.map((part) => (saves[part].busy ? null : saves[part].seen));
      const fresh = await apiService.getProfile(profileId);
      if (profileRef.current?.id !== profileId) return;
      const clean = missing.filter((part, k) => saves[part].seen === before[k]);
      if (clean.length) apply(fresh, clean);
      missing = missing.filter((part) => !clean.includes(part));
    }
  };
  // A burst of failed saves (network down) alerts once: again only after a
  // save succeeds or the queue has drained.
  const saveBurstRef = useRef({ pending: 0, alerted: false });
  const selectedRef = useRef(selectedDates);
  selectedRef.current = selectedDates;
  const seedDates = (list, { reset = false } = {}) => {
    if (reset) saveQueue.reset(list); else saveQueue.seed(list);
    setSelectedDates(new Set(list || []));
  };
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [schedules, setSchedules] = useState(profile?.travelSchedule || []);
  // Embedded in the keep-mounted Tour tab, this screen outlives a profile
  // switch: reseed from the new profile or a tap would write the previous
  // profile's date set onto it.
  React.useEffect(() => {
    seedDates(profile?.availableDates, { reset: true });
    setSchedules(profile?.travelSchedule || []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);
  const [editingScheduleId, setEditingScheduleId] = useState(null);

  // Delete confirmation state
  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
  const [scheduleToDelete, setScheduleToDelete] = useState(null);

  // Upcoming events state for Promoters/Venues
  // Every live deal of this calendar (any date). The month grid marks all
  // of them; the list below shows the next ten (derived, never a 2nd state).
  const [deals, setDeals] = useState([]);
  const [daySheet, setDaySheet] = useState(null);
  const [showPastSchedules, setShowPastSchedules] = useState(false); // phone: { day, month, year } whose events are open in a sheet
  const upcomingEvents = useMemo(() => {
    // deal.date is date-only (UTC midnight): compare the calendar day as a
    // string so a gig "today" never slips to yesterday west of UTC.
    const todayIso = localIsoDay();
    return deals
      .filter((deal) => String(deal.date).slice(0, 10) >= todayIso && ['PENDING', 'NEGOTIATING', 'ACCEPTED'].includes(deal.status))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .slice(0, 10);
  }, [deals]);
  const [expandedDealId, setExpandedDealId] = useState(null);
  const isPromoterOrVenue = profile?.role === 'PROMOTER' || profile?.role === 'VENUE';

  // Drag selection state
  const [isDragging, setIsDragging] = useState(false);
  // A touch is followed by synthesized mouse events on the same element; this
  // is how we tell them apart so a single tap is a single toggle.
  const touchedAt = useRef(0);
  const afterTouch = () => Date.now() - touchedAt.current < 800;
  const [dragStartDate, setDragStartDate] = useState(null);
  const [dragMode, setDragMode] = useState(null); // 'select' or 'deselect'
  const [hasDragged, setHasDragged] = useState(false); // Track if the user actually dragged

  // Whose trips the server has answered with: a trip saves the whole list, so
  // nobody edits it before (an artist opened by their agent starts with none).
  const tripsReadFor = useRef(null);
  const refreshCalendar = (profileId, parts = ['trips', 'dates']) => readSettled(profileId, parts, ({ availableDates, travelSchedule, ...rest }, clean) => {
    // A target profile (agent editing an artist) starts as { id, name, role }:
    // it needs the whole fresh row so the visibility toggle and tier checks
    // read the artist, not nothing.
    const fields = targetProfile ? rest : {};
    if (clean.includes('dates')) { fields.availableDates = availableDates || []; seedDates(fields.availableDates); }
    if (clean.includes('trips')) { fields.travelSchedule = travelSchedule || []; setSchedules(fields.travelSchedule); tripsReadFor.current = profileId; }
    applyLatest(fields);
  });
  const tripsReady = async () => {
    const id = profile?.id;
    if (id && tripsReadFor.current !== id) {
      try { await refreshCalendar(id, ['trips']); } catch (error) { appAlert(serverErrorText(error, t, t('common.error'))); return false; }
    }
    return !!id && tripsReadFor.current === id && profileRef.current?.id === id;
  };
  // On mount and whenever the profile being edited changes.
  React.useEffect(() => {
    tripsReadFor.current = null;
    // Taps the app was closed on before they were saved: after any save still
    // under way (a calendar left and reopened at once), before the read.
    const unsaved = profile?.id && takeUnsaved(profile.id);
    const waiting = profile?.id && waitingSends(profile.id);
    if (!unsaved && waiting) saving('dates', waiting);
    if (unsaved) {
      saving('dates', sendInOrder(profile.id, unsaved.change, () => apiService.changeAvailableDates(profile.id, unsaved.change))).catch((error) => {
        console.error('[CalendarScreen] Unsaved dates could not be sent:', error);
        // No longer on this calendar: tried again when it next opens.
        if (hasLeft(profile.id)) putBackUnsaved(profile.id, unsaved);
        // It may come up as the app opens, away from the calendar: always say it is about the dates.
        else appAlert(t('calendar.datesSaveFailed'));
      });
    }
    if (profile?.id) refreshCalendar(profile.id).catch((error) => console.error('[CalendarScreen] Failed to refresh calendar data:', error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  // Update schedules when user changes (to keep in sync with context)
  React.useEffect(() => {
    if (profile?.travelSchedule) {
      setSchedules(profile.travelSchedule);
    }
  }, [profile?.travelSchedule]);

  // Fetch upcoming events (all roles — counterparty differs per side), and
  // again whenever a booking changes (realtime, foreground, slow poll).
  const fetchUpcomingEvents = async () => {
      if (!profile?.id) return;

      try {
        // Deals are read as the caller's own profile (an agent's list already
        // includes their roster's deals); for a target artist keep only theirs.
        const response = await apiService.getDeals({ profileId: user.id });
        if (profileRef.current?.id !== profile.id) return; // the profile changed meanwhile

        if (response && response.deals) {
          if (targetProfile) {
            response.deals = response.deals.filter((d) => dealIsForArtist(d, profile.id));
          }
          setDeals(response.deals.filter((d) => !OFF_STATUSES.includes(d.status)));
        }
      } catch (error) {
        console.error('[CalendarScreen] Error fetching upcoming events:', error);
      }
  };
  useEffect(() => {
    setDeals([]); // never the previous profile's
    fetchUpcomingEvents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);
  useLiveDeals(user?.id, fetchUpcomingEvents);

  const [scheduleForm, setScheduleForm] = useState({
    zone: '',
    country: '',
    city: '',
    startDate: '',
    endDate: ''
  });

  // State for calendar navigation
  const todayDate = new Date();
  const [currentMonth, setCurrentMonth] = useState(todayDate.getMonth());
  const [currentYear, setCurrentYear] = useState(todayDate.getFullYear());
  // The viewer's own imported calendar events for the month on screen
  // (owner-only); bumped after an import is added, removed or refreshed.
  const [eventsVersion, setEventsVersion] = useState(0);
  const externalByDay = useExternalEvents(ownerId, currentYear, currentMonth);
  // Confirmed trips already live in the travel schedule (the bar on the grid): the grid, the rail and the day sheet all skip them.
  const visibleExternal = (key) => (externalByDay[key] || []).filter((e) => !(e.kind === 'TRAVEL' && e.status === 'CONFIRMED'));
  // Something changed the imported events: the review list here and every open calendar (the dashboard's 14 days) refetch.
  const eventsChanged = () => { setEventsVersion((v) => v + 1); announceEventsChanged(); };
  // An import or a refresh also closes the open dates its all-day events cover
  // (on the member's own profile): show them closed at once.
  const importsChanged = async () => {
    eventsChanged();
    if (targetProfile) return;
    try {
      await refreshCalendar(ownerId, ['dates']);
    } catch (error) { console.error('[CalendarScreen] Failed to refresh the open dates:', error); }
  };
  // What TORA recognised in those events and still waits for a decision.
  const [review, setReview] = useState(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [recognising, setRecognising] = useState(false);
  useEffect(() => { setReview(null); }, [ownerId]); // never the previous profile's
  // Again when the plan changes: trips are offered on Premium only.
  useEffect(() => {
    if (!ownerId) return undefined;
    let cancelled = false;
    apiService.getCalendarReview(ownerId).then((r) => { if (!cancelled) setReview(r); }).catch(() => {});
    return () => { cancelled = true; };
  }, [ownerId, eventsVersion, limited]);
  const recogniseNow = async () => {
    if (recognising) return;
    setRecognising(true);
    try {
      // Claude reads what the rules cannot: the account agrees once, first.
      if (!review?.aiConsent) {
        if (!(await ensureCalendarAiConsent(ownerId, t))) return;
        calendarSettings.reload();
      }
      await apiService.classifyCalendar(ownerId);
      eventsChanged();
    } catch (e) { appAlert(serverErrorText(e, t, t('common.error'))); } finally { setRecognising(false); }
  };
  // A decision came back with the target profile's new dates and trips: if
  // that is the calendar on screen, mirror it at once (and into the context).
  const onReviewDecided = ({ target }) => {
    if (target && profileRef.current?.id === target.id) {
      seedDates(target.availableDates);
      setSchedules(target.travelSchedule || []);
      savesRef.current.dates.seen += 1; savesRef.current.trips.seen += 1; // a read that began before this decision is out of date
      tripsReadFor.current = target.id;
      applyLatest({ availableDates: target.availableDates || [], travelSchedule: target.travelSchedule || [] });
    }
    eventsChanged();
  };
  
  const getDaysInMonth = (month, year) => {
    return new Date(year, month + 1, 0).getDate();
  };
  
  const getFirstDayOfMonth = (month, year) => {
    return new Date(year, month, 1).getDay();
  };
  
  // Desktop v3 shows one wide month and a rail beside it. The phone keeps one
  // month and the stacked sections below it.
  const nativeDesktop = useNativeDesktop();
  // The month at `offset` months after the one being shown, as {month, year}.
  const monthAt = (offset) => {
    const d = new Date(currentYear, currentMonth + offset, 1);
    return { month: d.getMonth(), year: d.getFullYear() };
  };
  // The day the rail is describing: {month, year, day}. Set by a plain click
  // on a cell; the desktop rail is the only thing that reads it.
  const [focusedDay, setFocusedDay] = useState(null);

  // "November 2026" / "2026年11月": the locale decides the order.
  const monthTitle = new Date(currentYear, currentMonth, 1).toLocaleDateString(t('dateFormat.locale'), { month: 'long', year: 'numeric' });

  // Determine what roles current user can look for based on their role


  // Navigation functions
  const goToPreviousMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear(currentYear - 1);
    } else {
      setCurrentMonth(currentMonth - 1);
    }
  };

  const goToNextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear(currentYear + 1);
    } else {
      setCurrentMonth(currentMonth + 1);
    }
  };

  const goToToday = () => {
    setCurrentMonth(todayDate.getMonth());
    setCurrentYear(todayDate.getFullYear());
  };

  // Save the open dates as a change against the last save (PATCH
  // available-dates, applied by the server under a row lock).
  const showDates = (next) => {
    setSelectedDates(next);
    applyLatest({ availableDates: Array.from(next) });
  };
  const saveDatesToBackend = async (dates) => {
    const profileId = profile?.id;
    if (!profileId) {
      console.error('[CalendarScreen] Cannot save available dates - Profile ID is missing, profile:', profile);
      return;
    }
    applyLatest({ availableDates: Array.from(dates) });
    const entry = saveQueue.begin(dates);
    if (!entry) return;
    // One request at a time, in tap order: two in flight may reach the
    // server's row lock in either order, and "open A" landing after "close A"
    // would leave A open on the server while the screen shows it closed.
    keepUnsaved(profileId, saveQueue.pending());
    const send = async () => {
      try {
        const { availableDates } = await apiService.changeAvailableDates(profileId, entry.delta);
        // This calendar left the screen meanwhile: its answer is not for the one there now.
        if (hasLeft(profileId)) { settleUnsaved(profileId, entry.delta); return; }
        saveBurstRef.current.alerted = false;
        const next = saveQueue.succeed(entry, availableDates, selectedRef.current);
        keepUnsaved(profileId, saveQueue.pending());
        if (next) showDates(next);
      } catch (error) {
        console.error('[CalendarScreen] Failed to save available dates:', error);
        if (profileRef.current?.id !== profileId) return;
        // Closed meanwhile: said all the same, and still kept for its next opening.
        if (mountedRef.current) {
          showDates(saveQueue.fail(entry, selectedRef.current));
          keepUnsaved(profileId, saveQueue.pending());
        }
        if (!saveBurstRef.current.alerted) {
          saveBurstRef.current.alerted = true;
          appAlert(serverErrorText(error, t, t('calendar.datesSaveFailed')));
        }
      } finally {
        const burst = saveBurstRef.current;
        burst.pending -= 1;
        if (!burst.pending) burst.alerted = false;
      }
    };
    saveBurstRef.current.pending += 1;
    await saving('dates', sendInOrder(profileId, entry.delta, send));
  };

  // Handle mouse/touch down on a date (start potential drag).
  // `month`/`year` default to the month on screen; the desktop's second month
  // passes its own, so a cell always writes the key it displays.
  const handleDateMouseDown = (day, month = currentMonth, year = currentYear) => {
    const dateKey = `${year}-${month + 1}-${day}`;
    setFocusedDay({ day, month, year });
    setIsDragging(true);
    setHasDragged(false); // Reset drag tracking
    setDragStartDate(dateKey);

    // Determine if we're selecting or deselecting based on current state
    const isCurrentlySelected = selectedDates.has(dateKey);
    setDragMode(isCurrentlySelected ? 'deselect' : 'select');

    // Toggle immediately for instant visual feedback
    const newSelected = new Set(selectedDates);
    if (isCurrentlySelected) {
      newSelected.delete(dateKey);
    } else {
      newSelected.add(dateKey);
    }

    console.log('[CalendarScreen] Mouse down on date:', dateKey, 'New state:', Array.from(newSelected));
    setSelectedDates(newSelected);
  };

  // Handle mouse/touch enter on a date (during drag)
  const handleDateMouseEnter = (day, month = currentMonth, year = currentYear) => {
    if (!isDragging) return;

    const dateKey = `${year}-${month + 1}-${day}`;

    // If entering a different date, this is a drag not a click
    if (dateKey !== dragStartDate) {
      setHasDragged(true);
      console.log('[CalendarScreen] Dragging detected');
    }

    const newSelected = new Set(selectedDates);

    if (dragMode === 'select') {
      newSelected.add(dateKey);
    } else {
      newSelected.delete(dateKey);
    }

    setSelectedDates(newSelected);
  };

  // Handle mouse/touch up (end drag or click)
  const handleDateMouseUp = async () => {
    if (isDragging) {
      console.log('[CalendarScreen] Mouse up - hasDragged:', hasDragged, 'dragStartDate:', dragStartDate);

      setIsDragging(false);
      setDragStartDate(null);
      setDragMode(null);
      setHasDragged(false);

      // Trigger save
      setShouldSave(true);
    }
  };

  // Save effect - triggered after drag/click completes
  const [shouldSave, setShouldSave] = React.useState(false);

  React.useEffect(() => {
    console.log('[CalendarScreen] Save effect triggered - shouldSave:', shouldSave, 'selectedDates:', Array.from(selectedDates));
    if (shouldSave) {
      console.log('[CalendarScreen] Saving selectedDates:', Array.from(selectedDates));

      // Call the existing saveDatesToBackend function
      saveDatesToBackend(selectedDates);

      setShouldSave(false);
    }
  }, [shouldSave, selectedDates, saveDatesToBackend]);

  // Add effect to handle global mouse up (in case user releases outside calendar)
  React.useEffect(() => {
    const handleGlobalMouseUp = () => {
      if (isDragging) {
        handleDateMouseUp();
      }
    };

    document.addEventListener('mouseup', handleGlobalMouseUp);
    document.addEventListener('touchend', handleGlobalMouseUp);

    return () => {
      document.removeEventListener('mouseup', handleGlobalMouseUp);
      document.removeEventListener('touchend', handleGlobalMouseUp);
    };
  }, [isDragging, selectedDates]);

  const handleSaveSchedule = async () => {
    if (scheduleForm.startDate && scheduleForm.endDate) {
      // Validate that end date is not before start date
      const startDate = new Date(scheduleForm.startDate);
      const endDate = new Date(scheduleForm.endDate);

      if (endDate < startDate) {
        appAlert(t('calendar.endBeforeStart'));
        return;
      }

      // Check for overlapping schedules
      const hasOverlap = schedules.some((schedule) => {
        // Skip the schedule being edited
        if (editingScheduleId && schedule.id === editingScheduleId) {
          return false;
        }

        const existingStart = new Date(schedule.startDate);
        const existingEnd = new Date(schedule.endDate);

        // Check if date ranges overlap
        // Two date ranges overlap if: start1 <= end2 AND start2 <= end1
        return startDate <= existingEnd && existingStart <= endDate;
      });

      if (hasOverlap) {
        appAlert(t('calendar.scheduleOverlap'));
        return;
      }

      let updatedSchedules;
      if (editingScheduleId) {
        // Editing existing schedule - preserve all existing fields
        updatedSchedules = schedules.map(s => {
          if (s.id === editingScheduleId) {
            return {
              ...s,              // Preserve all existing fields (including id, createdAt, etc.)
              ...scheduleForm    // Override with new form data
            };
          }
          return s;
        });
        console.log('[CalendarScreen] Editing existing schedule with id:', editingScheduleId);
      } else {
        // Adding new schedule
        const newSchedule = {
          id: `schedule-${Date.now()}`,
          ...scheduleForm,
          createdAt: new Date().toISOString()
        };
        updatedSchedules = [...schedules, newSchedule];
        console.log('[CalendarScreen] Adding new schedule with id:', newSchedule.id);
      }

      // Update local state immediately for instant feedback
      setSchedules(updatedSchedules);

      try {
        const profileId = profile.id;

        if (!profileId) {
          console.error('Profile ID is missing');
          return;
        }

        // Save to backend
        // Send only the field that changed — a spread of a not-yet-refreshed
        // target would carry the roster's stale name.
        const updatedProfile = await saving('trips', apiService.updateProfile(profileId, { travelSchedule: updatedSchedules }));

        // The trips only: its open dates may be from before a tap still saving.
        applyUpdate({ id: profileId, travelSchedule: updatedProfile.travelSchedule || updatedSchedules });

        setShowLocationModal(false);
        setEditingScheduleId(null);
        setScheduleForm({
          zone: '',
          country: '',
          city: '',
          startDate: '',
          endDate: ''
        });
      } catch (error) {
        console.error('Failed to save schedule:', error);
        // Revert local state on error
        if (profileRef.current?.id === profile.id) setSchedules(schedules);
        appAlert(t('calendar.saveScheduleFailed'));
      }
    }
  };

  const handleEditSchedule = async (schedule) => {
    if (!(await tripsReady())) return;
    // Format dates for HTML date input (YYYY-MM-DD)
    const formatDateForInput = (dateString) => {
      if (!dateString) return '';
      const date = new Date(dateString);
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    };

    // Set schedule form with properly formatted data
    setScheduleForm({
      zone: schedule.zone || '',
      country: schedule.country || '',
      city: schedule.city || '',
      startDate: formatDateForInput(schedule.startDate),
      endDate: formatDateForInput(schedule.endDate)
    });

    const scheduleId = schedule.id;
    console.log('[CalendarScreen] Editing schedule with id:', scheduleId);
    setEditingScheduleId(scheduleId);
    setShowLocationModal(true);
  };

  const handleRemoveSchedule = async (scheduleId) => {
    if (!(await tripsReady())) return;
    // Show confirmation dialog
    setScheduleToDelete(scheduleId);
    setShowDeleteConfirmation(true);
  };

  const confirmDeleteSchedule = async () => {
    if (!scheduleToDelete) return;

    const updatedSchedules = schedules.filter(s => {
      return s.id !== scheduleToDelete;
    });

    try {
      const profileId = profile.id;

      if (!profileId) {
        console.error('Profile ID is missing');
        setShowDeleteConfirmation(false);
        setScheduleToDelete(null);
        return;
      }

      // Save to backend
      const updatedProfile = await saving('trips', apiService.updateProfile(profileId, { travelSchedule: updatedSchedules }));

      // Update local state
      if (profileRef.current?.id === profileId) setSchedules(updatedSchedules);
      applyUpdate({ id: profileId, travelSchedule: updatedProfile.travelSchedule || updatedSchedules });

      // Close confirmation dialog
      setShowDeleteConfirmation(false);
      setScheduleToDelete(null);
    } catch (error) {
      console.error('Failed to remove schedule:', error);
      appAlert(t('calendar.removeScheduleFailed'));
      setShowDeleteConfirmation(false);
      setScheduleToDelete(null);
    }
  };

  const cancelDeleteSchedule = () => {
    setShowDeleteConfirmation(false);
    setScheduleToDelete(null);
  };

  const openNewScheduleModal = async () => {
    if (!(await tripsReady())) return;
    const today = new Date();
    const dateFormatted = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    setScheduleForm({
      zone: '',
      country: '',
      city: '',
      startDate: dateFormatted,
      endDate: dateFormatted
    });
    setEditingScheduleId(null);
    setShowLocationModal(true);
  };

  const getLocationLabel = (schedule) => {
    const parts = [];

    // Add each location part if it exists and is not empty
    if (schedule.city && schedule.city.trim()) {
      parts.push(schedule.city);
    }
    if (schedule.country && schedule.country.trim()) {
      parts.push(schedule.country);
    }
    if (schedule.zone && schedule.zone.trim()) {
      parts.push(schedule.zone);
    }

    // Return all parts joined with commas, or fallback
    return parts.length > 0 ? parts.join(', ') : t('calendar.noLocation');
  };

  const formatDate = (dateString) => {
    if (!dateString) return '';
    const date = new Date(dateString);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const isDateInSchedule = (day) => {
    const dateStr = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return schedules.some(schedule => {
      const start = new Date(schedule.startDate);
      const end = new Date(schedule.endDate);
      const current = new Date(dateStr);
      return current >= start && current <= end;
    });
  };

  const getSchedulePosition = (day, month = currentMonth, year = currentYear) => {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const current = new Date(dateStr);

    for (const schedule of schedules) {
      const start = new Date(schedule.startDate);
      const end = new Date(schedule.endDate);

      if (current >= start && current <= end) {
        const isStart = current.getTime() === start.getTime();
        const isEnd = current.getTime() === end.getTime();
        const isSingle = isStart && isEnd;

        return {
          hasSchedule: true,
          isStart: isStart && !isSingle,
          isEnd: isEnd && !isSingle,
          isSingle: isSingle,
          isMiddle: !isStart && !isEnd,
          schedule: schedule  // Include the schedule object
        };
      }
    }

    return { hasSchedule: false };
  };

  const getLocationDisplayText = (schedule) => {
    if (!schedule) return '';
    // Priority: City → Country → Zone
    if (schedule.city) return schedule.city;
    if (schedule.country) return schedule.country;
    if (schedule.zone) return schedule.zone;
    return '';
  };

  // Helper functions for upcoming events
  const toggleDealExpanded = (dealId) => {
    setExpandedDealId(expandedDealId === dealId ? null : dealId);
  };

  const getStatusBadgeClass = (status) => {
    const statusLower = status?.toLowerCase() || '';
    return `status-badge status-${statusLower}`;
  };

  const formatEventDate = (dateString) => {
    const date = new Date(dateString);
    return date.toLocaleDateString(t('dateFormat.locale'), {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  };

  // Deals of the month shown, keyed by day number (deal.date is date-only),
  // each with its chip label resolved once: the other party — venue/promoter
  // on an artist's (or their agent's) calendar, the artist otherwise.
  // Keyed by `YYYY-MM` so the desktop's second month can be read from the same
  // pass; `dealsFor` hands back the { day: [...] } map for one month.
  const dealsByMonth = useMemo(() => {
    const map = {};
    deals.forEach((deal) => {
      const iso = String(deal.date || '').slice(0, 10);
      if (iso.length < 10) return;
      const day = Number(iso.slice(8, 10));
      // The artist reads WHERE they play (event · venue), never the promoter's
      // name; the booker reads WHO plays (artist · event).
      const label = isArtistSideForDeal(deal, profile)
        ? [deal.eventName, deal.venueName || deal.venue?.name].filter(Boolean).join(' · ') || deal.venue?.name || '?'
        : [deal.artist?.name, deal.eventName].filter(Boolean).join(' · ') || '?';
      const byDay = (map[iso.slice(0, 7)] = map[iso.slice(0, 7)] || {});
      (byDay[day] = byDay[day] || []).push({ deal, label });
    });
    return map;
  }, [deals, profile]);

  const dealsFor = (month = currentMonth, year = currentYear) =>
    dealsByMonth[`${year}-${String(month + 1).padStart(2, '0')}`] || {};

  // A chip on the grid opens that booking's card in the list below.
  // The list below holds the next ten bookings; a past or further-out one
  // (reachable from the month grid) opens on the Bookings tab instead.
  const openDealFromGrid = (dealId) => {
    if (!document.getElementById(`cal-event-${dealId}`)) {
      window.dispatchEvent(new CustomEvent('tora:navigate-tab', { detail: { tab: 'bookings' } }));
      setTimeout(() => window.dispatchEvent(new CustomEvent('tora:open-deal', { detail: { dealId } })), 60);
      return;
    }
    setExpandedDealId(dealId);
    requestAnimationFrame(() => document.getElementById(`cal-event-${dealId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  };

  const renderCalendarDays = (month = currentMonth, year = currentYear) => {
    const days = [];
    const weekDays = t('dateFormat.weekLetters').split(',');
    const weekShort = t('dateFormat.weekShort').split(',');
    const monthDays = getDaysInMonth(month, year);
    const monthFirstDay = getFirstDayOfMonth(month, year);
    const monthDeals = dealsFor(month, year);

    // Render weekday headers
    weekDays.forEach((day, index) => {
      days.push(
        <div key={`header-${index}`} className="calendar-weekday">
          <span className="wd-letter">{day}</span>
          <span className="wd-short">{weekShort[index] || day}</span>
        </div>
      );
    });
    
    // Empty cells for days before month starts
    for (let i = 0; i < monthFirstDay; i++) {
      days.push(
        <div key={`empty-${i}`} className="calendar-day empty"></div>
      );
    }

    // Render days of month
    for (let day = 1; day <= monthDays; day++) {
      const dateKey = `${year}-${month + 1}-${day}`;
      const isSelected = selectedDates.has(dateKey);
      const schedulePos = getSchedulePosition(day, month, year);
      const dayDeals = monthDeals[day] || [];
      const isToday = todayDate.getFullYear() === year && todayDate.getMonth() === month && todayDate.getDate() === day;
      const isFocused = focusedDay && focusedDay.day === day && focusedDay.month === month && focusedDay.year === year;

      let scheduleClasses = '';
      if (schedulePos.hasSchedule) {
        if (schedulePos.isSingle) {
          scheduleClasses = 'schedule-single';
        } else if (schedulePos.isStart) {
          scheduleClasses = 'schedule-start';
        } else if (schedulePos.isEnd) {
          scheduleClasses = 'schedule-end';
        } else if (schedulePos.isMiddle) {
          scheduleClasses = 'schedule-middle';
        }
      }

      // Cells are a fixed size so the grid never reflows around its content:
      // three chips and a count on the desktop's wide month, one on the
      // phone's square days.
      const chipLimit = nativeDesktop ? 3 : 1;
      const dayExternal = visibleExternal(dateKey);
      const extraCount = Math.max(0, dayDeals.length + dayExternal.length - chipLimit);
      const externalShown = dayExternal.slice(0, Math.max(0, chipLimit - dayDeals.length));

      days.push(
        <div
          key={`day-${day}`}
          className={`calendar-day ${isSelected ? 'available' : ''} ${scheduleClasses}${isToday ? ' is-today' : ''}${dayDeals.length ? ' has-gig' : ''}${dayExternal.length ? ' has-external' : ''}${isFocused ? ' is-focused' : ''}`}
          data-weekday={new Date(year, month, day).getDay()}
          data-day={day}
          data-month={month}
          data-year={year}
          /* A tap fires touchstart, touchend AND the compatibility mouse events
             (mousedown, mouseup, click) — five in total. With a click handler
             as well that was three toggles per tap, which only looked right
             because three is odd; a plain mouse click was two and did nothing.
             So: no onClick, and the mouse handlers stand down for a moment
             after a touch, leaving exactly one toggle per interaction either
             way. */
          onMouseDown={(e) => {
            if (afterTouch()) return;
            e.preventDefault();
            handleDateMouseDown(day, month, year);
          }}
          onMouseEnter={() => { if (!afterTouch()) handleDateMouseEnter(day, month, year); }}
          onMouseUp={() => { if (!afterTouch()) handleDateMouseUp(); }}
          onTouchStart={(e) => {
            touchedAt.current = Date.now();
            e.preventDefault();
            handleDateMouseDown(day, month, year);
          }}
          onTouchMove={(e) => {
            e.preventDefault();
            // Get the element under the touch point
            const touch = e.touches[0];
            const cell = document.elementFromPoint(touch.clientX, touch.clientY)?.closest('.calendar-day[data-day]');
            // A drag can cross into the desktop's second month, so take the
            // month off the cell rather than assuming the one on screen.
            if (cell) handleDateMouseEnter(Number(cell.dataset.day), Number(cell.dataset.month), Number(cell.dataset.year));
          }}
          onTouchEnd={() => { touchedAt.current = Date.now(); handleDateMouseUp(); }}
          style={{ userSelect: 'none', WebkitUserSelect: 'none', cursor: 'pointer' }}
        >
          <span className="calendar-day-num">{day}</span>
          {/* Gig marker: the has-gig class draws a dot on phones; on desktop
              the chips render inside the cell instead. A chip must not start
              a drag-select or toggle the day, on mouse or touch. */}
          {(dayDeals.length > 0 || dayExternal.length > 0) && (
            <div className="calendar-day-events">
              {dayDeals.slice(0, chipLimit).map(({ deal, label }) => (
                <button
                  key={deal.id}
                  type="button"
                  className={`calendar-day-chip${['PENDING', 'NEGOTIATING'].includes(deal.status) ? ' is-pending' : ''}`}
                  title={label}
                  onMouseDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  onTouchEnd={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); openDealFromGrid(deal.id); }}
                >
                  {label}
                </button>
              ))}
              {/* Events from the viewer's own calendar: grey, read-only; a click
                  focuses the day in the rail without toggling it. */}
              {externalShown.map((e) => (
                <span
                  key={e.id}
                  className={`calendar-day-chip is-external${e.kind === 'GIG' && e.status === 'CONFIRMED' ? ' is-external-gig' : ''}`}
                  title={`${e.startTime ? `${e.startTime} ` : ''}${e.summary || t('calendarSync.unnamedEvent')}${e.location ? ` · ${e.location}` : ''}`}
                  onMouseDown={(ev) => ev.stopPropagation()}
                  onTouchStart={(ev) => ev.stopPropagation()}
                  onTouchEnd={(ev) => ev.stopPropagation()}
                  onClick={(ev) => { ev.stopPropagation(); if (nativeDesktop) setFocusedDay({ day, month, year }); else setDaySheet({ day, month, year }); }}
                >
                  {e.startTime ? `${e.startTime} ` : ''}{e.summary || t('calendarSync.unnamedEvent')}
                </span>
              ))}
              {/* Phone: "+N" opens the day's sheet (the desktop rail shows the day already). */}
              {extraCount > 0 && (nativeDesktop ? <span className="calendar-day-more">+{extraCount}</span> : (
                <button
                  type="button"
                  className="calendar-day-more is-tappable"
                  onMouseDown={(ev) => ev.stopPropagation()}
                  onTouchStart={(ev) => ev.stopPropagation()}
                  onTouchEnd={(ev) => ev.stopPropagation()}
                  onClick={(ev) => { ev.stopPropagation(); setDaySheet({ day, month, year }); }}
                >+{extraCount}</button>
              ))}
            </div>
          )}
          {schedulePos.hasSchedule && (() => {
            // The trip renders as ONE continuous bar: every scheduled day
            // carries a segment; the destination is written once per week
            // row (at the trip start, and again on Sundays for multi-week
            // trips), with a plane marking the departure day.
            const weekday = new Date(year, month, day).getDay();
            const isTripStart = schedulePos.isSingle || schedulePos.isStart;
            // Narrower cells on the desktop's two-month grid, so the city also
            // repeats at the start of each month, not only each week row.
            const showLabel = isTripStart || weekday === 0 || day === 1;
            return (
              <div className={`schedule-label ${showLabel ? 'has-city' : ''}`}>
                {showLabel && (
                  <>
                    {isTripStart && (
                      <svg className="schedule-plane" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                        <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z" />
                      </svg>
                    )}
                    <span className="schedule-city" title={getLocationDisplayText(schedulePos.schedule)}>{getLocationDisplayText(schedulePos.schedule)}</span>
                  </>
                )}
              </div>
            );
          })()}
        </div>
      );
    }
    
    return days;
  };

  /* ---- Desktop v3: one wide month, settings and travel in a rail ----
     Everything below is read only by the `nativeDesktop` branch of the render;
     the phone keeps the single-month, stacked-sections layout untouched. */

  // The month on screen and its counts.
  const monthsShown = [monthAt(0)];
  const monthSummary = (() => {
    const prefixes = monthsShown.map(({ month, year }) => `${year}-${month + 1}-`);
    let free = 0;
    selectedDates.forEach((key) => { if (prefixes.some((p) => String(key).startsWith(p))) free += 1; });
    const gigs = monthsShown.reduce(
      (n, { month, year }) => n + Object.values(dealsFor(month, year)).reduce((m, list) => m + list.length, 0), 0)
      + new Set(Object.values(externalByDay).flat().filter((e) => e.kind === 'GIG' && e.status === 'CONFIRMED').map((e) => e.id)).size;
    // A trip counts once if any of its nights fall inside the window.
    const windowStart = new Date(monthsShown[0].year, monthsShown[0].month, 1);
    const last = monthsShown[monthsShown.length - 1];
    const windowEnd = new Date(last.year, last.month + 1, 0);
    const trips = schedules.filter((s) => new Date(s.startDate) <= windowEnd && new Date(s.endDate) >= windowStart).length;
    return { free, gigs, trips };
  })();

  // Everything on one day: the desktop rail (last clicked day) and the phone
  // sheet (tapped event or "+N") read the same shape.
  const dayInfo = (at) => {
    if (!at) return null;
    const { day, month, year } = at;
    const key = `${year}-${month + 1}-${day}`;
    return {
      key,
      isFree: selectedDates.has(key),
      label: new Date(year, month, day).toLocaleDateString(t('dateFormat.locale'), {
        weekday: 'short', day: 'numeric', month: 'short',
      }),
      schedule: getSchedulePosition(day, month, year).schedule || null,
      deals: dealsFor(month, year)[day] || [],
      external: visibleExternal(key),
    };
  };
  const focusedInfo = dayInfo(focusedDay);
  const daySheetInfo = nativeDesktop ? null : dayInfo(daySheet);

  const toggleDayFree = (info) => {
    if (!info) return;
    const next = new Set(selectedDates);
    if (info.isFree) next.delete(info.key); else next.add(info.key);
    setSelectedDates(next);
    setShouldSave(true);
  };
  const toggleFocusedDay = () => toggleDayFree(focusedInfo);

  // Past trips stay on the grid; the list shows what is ahead, with the
  // past behind one quiet button.
  const todayLocal = `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}-${String(todayDate.getDate()).padStart(2, '0')}`;
  const pastSchedules = schedules.filter((sch) => String(sch.endDate || '').slice(0, 10) < todayLocal);
  const listedSchedules = showPastSchedules ? schedules : schedules.filter((sch) => !pastSchedules.includes(sch));
  // A Premium part of the calendar, as a free member sees it.
  const lockedSection = (title, hint) => (
    <div className="dashboard-section">
      <h3 className="flex items-center gap-2">
        <LockIcon size={14} />
        {title}
      </h3>
      <p className="form-hint m-0 mb-3">{hint}</p>
      <button type="button" className="btn btn-outline btn-sm" onClick={onUpgrade || undefined}>{t('tour.upgradeToPremium')}</button>
    </div>
  );

  // Free: adding and editing trips is locked, but trips saved while on a
  // plan can still be removed.
  const travelSection = (
      <div className="travel-schedules-section">
        {limited ? lockedSection(t('calendar.travelSchedules'), t('tour.featureTravelSchedule')) : (
        <div className="travel-schedules-header">
          <h3>{t('calendar.travelSchedules')}</h3>
          <button className="btn btn-primary btn-sm" onClick={openNewScheduleModal}>
            {t('calendar.addSchedule')}
          </button>
        </div>
        )}

        {listedSchedules.length === 0 && pastSchedules.length === 0 ? (!limited && (
      <div className="no-schedules">
        <p>{t('calendar.noSchedulesYet')}</p>
        <button
          className="add-travel-schedule-btn"
          onClick={openNewScheduleModal}
        >
          + ADD TRAVEL SCHEDULE
        </button>
      </div>
    )) : (
      <div className="travel-schedules-list">
        {listedSchedules.map((schedule) => (
          <div key={schedule.id} className="travel-schedule-item">
            <div className="schedule-location">
              {getLocationLabel(schedule)}
            </div>
            <div className="schedule-bottom-row">
              {formatDate(schedule.startDate)} - {formatDate(schedule.endDate)}
              {!limited && (
              <button className="icon-btn-edit" onClick={() => handleEditSchedule(schedule)} title={t('calendar.editSchedule')}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                </svg>
              </button>
              )}
              <button className="icon-btn-delete" onClick={() => handleRemoveSchedule(schedule.id)} title={t('calendar.deleteSchedule')}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M3 6h18"/>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>
                  <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                </svg>
              </button>
            </div>
          </div>
        ))}
        </div>
      )}
      {pastSchedules.length > 0 && (
        <button type="button" className="template-act past-schedules-toggle" onClick={() => setShowPastSchedules((v) => !v)}>
          {showPastSchedules ? t('calendar.hidePastSchedules') : t('calendar.pastSchedules', { n: pastSchedules.length })}
        </button>
      )}
      </div>
  );

  const visibilitySection = limited ? lockedSection(t('calendar.visibilityTitle'), t('tour.featureCalendarVisibility')) : (
    <div className="dashboard-section">
      <h3>{t('calendar.visibilityTitle')}</h3>
      <div className="flex gap-2">
        {['EVERYONE', 'CONNECTED_ONLY'].map((value) => {
          const active = (profile?.calendarVisibility || 'EVERYONE') === value;
          const selectable = canSelectVisibility(value);
          return (
            <button
              key={value}
              type="button"
              disabled={!selectable || visibilitySaving}
              onClick={() => handleVisibilityChange(value)}
              className={`flex-1 px-3 py-2.5 rounded-xl border text-xs font-tech uppercase tracking-[0.08em] transition-colors ${
                active
                  ? 'border-infrared/60 text-infrared bg-infrared/10'
                  : 'border-white/10 text-white/50 bg-transparent hover:bg-white/5'
              } ${selectable ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}
            >
              {value === 'EVERYONE' ? t('calendar.visibilityEveryone') : t('calendar.visibilityConnected')}
            </button>
          );
        })}
      </div>
      <small className="block mt-2 text-[11px] text-white/40">
        {canEditVisibility ? t('calendar.visibilityHint') : t('calendar.visibilityYearlyNote')}
      </small>
    </div>
  );

  // Calendars: the subscribe link for the VIEWER's own TORA calendar (an
  // agent's covers the whole active roster) and the external calendars they
  // read into TORA — both the user's own, even while editing an artist's
  // dates. Free on every plan (founder 2026-12-23).
  const reviewCounts = review ? {
    gigs: review.items.filter((i) => i.kind === 'GIG').length,
    trips: review.items.filter((i) => i.kind === 'TRAVEL').length,
  } : null;
  const syncData = calendarSettings.data;
  // Calendars: one line of status and one button to the "Calendar link &
  // sync" page; the only thing that stays on this page is what needs a
  // decision ("Found in your calendar … Review").
  const calendarsSection = ownerId ? (
    <div className="dashboard-section calendars-section">
      <h3>{t('calendarSync.title')}</h3>
      {review && review.items.length > 0 && (
        <div className="calendar-review-card">
          <p className="m-0 text-sm text-white">{t('calendarSync.foundLine', { gigs: reviewCounts.gigs, trips: reviewCounts.trips })}</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setReviewOpen(true)}>{t('calendarSync.reviewButton')}</button>
        </div>
      )}
      <div className="calendar-sync-summary">
        <p className="form-hint m-0">
          {syncData
            ? t('calendarSync.statusLine', { link: t(syncData.enabled ? 'calendarSync.statusOn' : 'calendarSync.statusOff'), n: (syncData.imports || []).length })
            : t(calendarSettings.error ? 'common.loadFailed' : 'common.loading')}
        </p>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setSyncOpen(true)}>{t('calendarSync.openSync')}</button>
      </div>
      <CalendarSyncScreen
        isOpen={syncOpen} onClose={() => setSyncOpen(false)}
        profileId={ownerId} isAgent={user.role === 'AGENT'} settings={calendarSettings} review={review}
        recognising={recognising} onRecognise={recogniseNow} onOpenReview={() => setReviewOpen(true)}
        onEventsChanged={importsChanged}
      />
      <CalendarReviewSheet isOpen={reviewOpen} profileId={ownerId} review={review} onClose={() => setReviewOpen(false)} onDecided={onReviewDecided} />
    </div>
  ) : null;

  const calendarLegend = (
    <div className="calendar-legend">
      <div className="legend-item">
        <span className="legend-dot available"></span>
        <span>{t('calendar.available')}</span>
      </div>
      <div className="legend-item">
        <span className="legend-dot has-location"></span>
        <span>{t('calendar.scheduled')}</span>
      </div>
      <div className="legend-item">
        <span className="legend-dot is-external"></span>
        <span>{t('calendarSync.external')}</span>
      </div>
    </div>
  );

  const desktopCalendarCard = (
    <div className="calendar-inline-wrapper d3-cal-wrap">
      <div className="calendar-header-inline">
        <button className="calendar-nav-btn" onClick={goToPreviousMonth} aria-label={t('common.back')}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
            <path d="M12 16L6 10L12 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </button>
        <div className="calendar-month-info">
          <h4>{monthTitle}</h4>
          <p className="calendar-instructions">{t('calendar.markInstructions')}</p>
        </div>
        {(currentMonth !== todayDate.getMonth() || currentYear !== todayDate.getFullYear()) && (
          <button type="button" className="btn btn-outline btn-sm d3-cal-today" onClick={goToToday}>{t('calendarSync.today')}</button>
        )}
        <button className="calendar-nav-btn" onClick={goToNextMonth} aria-label={t('common.next')}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
            <path d="M4 10L10 16L16 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" transform="rotate(-90 10 10)"/>
          </svg>
        </button>
      </div>
      <div className="d3-cal-months">
        <div className="calendar-grid-inline">{renderCalendarDays(currentMonth, currentYear)}</div>
      </div>
      {calendarLegend}
    </div>
  );

  const desktopDayPanel = (
    <div className="d3-cal-card">
      <p className="d3-cal-lbl">{t('desktop.calSelected')}</p>
      {!focusedInfo ? (
        <p className="d3-cal-empty">{t('desktop.calPickDay')}</p>
      ) : (
        <>
          <p className="d3-cal-day">{focusedInfo.label}</p>
          <div className="d3-cal-chips">
            {focusedInfo.isFree && <span className="d3-cal-chip is-free">{t('calendar.available')}</span>}
            {focusedInfo.schedule && (
              <span className="d3-cal-chip is-travel">✈ {getLocationDisplayText(focusedInfo.schedule)}</span>
            )}
            {focusedInfo.deals.map(({ deal, label }) => (
              <span key={deal.id} className="d3-cal-chip is-gig">{label}</span>
            ))}
            {focusedInfo.external.map((e) => (
              <span key={e.id} className={`d3-cal-chip ${e.kind === 'GIG' && e.status === 'CONFIRMED' ? 'is-gig' : 'is-external'}`} title={e.location || undefined}>
                {e.startTime ? `${e.startTime}${e.endTime ? `–${e.endTime}` : ''} ` : ''}{e.summary || t('calendarSync.unnamedEvent')}
              </span>
            ))}
            {!focusedInfo.isFree && !focusedInfo.schedule && focusedInfo.deals.length === 0 && focusedInfo.external.length === 0 && (
              <span className="d3-cal-chip">{t('desktop.calNothingPlanned')}</span>
            )}
          </div>
          {/* The control is coloured by what it does, not by the day's state:
              making a day free is green, taking it back is a neutral grey. */}
          <button type="button" className={`d3-cal-mark${focusedInfo.isFree ? ' is-busy' : ''}`} onClick={toggleFocusedDay}>
            {focusedInfo.isFree ? t('desktop.calMarkBusy') : t('desktop.calMarkFree')}
          </button>
        </>
      )}
    </div>
  );

  const desktopSummaryPanel = (
    <div className="d3-cal-card">
      <p className="d3-cal-lbl">{t('desktop.calSummary')}</p>
      <div className="d3-cal-stat"><span>{t('desktop.calNightsFree')}</span><b>{monthSummary.free}</b></div>
      <div className="d3-cal-stat"><span>{t('desktop.calGigs')}</span><b>{monthSummary.gigs}</b></div>
      <div className="d3-cal-stat"><span>{t('desktop.calTrips')}</span><b>{monthSummary.trips}</b></div>
    </div>
  );

  return (
    <div className="screen active calendar-screen calendar-embedded">
      {/* Phone: the day sheet (also on the free calendar). */}
      {daySheetInfo && (
        <CalendarDaySheet
          info={daySheetInfo} locationText={getLocationDisplayText}
          onClose={() => setDaySheet(null)}
          onToggleFree={() => toggleDayFree(daySheetInfo)}
          onOpenDeal={(id) => { setDaySheet(null); openDealFromGrid(id); }}
        />
      )}
      <div className={`calendar-content${nativeDesktop ? ' d3-cal' : ''}`} style={{ padding: 0 }}>
        {/* Calendar privacy — who sees availability + travel schedule.
            Restricting to connections-only is the Yearly perk; reopening to
            everyone stays available at any tier (no lapsed-profile trap).
            Desktop v3 shows this in the rail instead; it is a once-a-year
            setting and does not deserve the top of the page. */}
        {!nativeDesktop && !limited && profile?.role === 'ARTIST' && visibilitySection}

        {/* Schedules Display - Conditional based on role */}
        {isPromoterOrVenue ? (
          /* Promoter/Venue Layout - matches agent's dashboard */
          <>
            {/* Calendar View Section */}
            <div className="dashboard-section">
              <h3><CalendarIcon /> {t('manageArtist.calendarView')}</h3>
              {/* The other half of the loop: these dates feed the Matches sub-tab. */}
              {onSeeMatches && (
                <button
                  type="button"
                  className="mb-3 border-0 bg-transparent p-0 text-left text-[12px] text-[#FF3366] underline"
                  onClick={onSeeMatches}
                >
                  {t('calendar.seeMatches')} →
                </button>
              )}
              {nativeDesktop ? desktopCalendarCard : (
              <div className="calendar-inline-wrapper">
                <div className="calendar-header-inline">
                  <button className="calendar-nav-btn" onClick={goToPreviousMonth} aria-label={t('common.back')}>
                    <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                      <path d="M12 16L6 10L12 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  </button>
                  <div className="calendar-month-info">
                    <h4>{monthTitle}</h4>
                    <p className="calendar-instructions">
                      {t('calendar.markInstructions')}
                    </p>
                  </div>
                  <button className="calendar-nav-btn" onClick={goToNextMonth} aria-label={t('common.next')}>
                    <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                      <path d="M4 10L10 16L16 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" transform="rotate(-90 10 10)"/>
                    </svg>
                  </button>
                </div>
                <div className="calendar-grid-inline">
                  {renderCalendarDays()}
                </div>
                <div className="calendar-legend">
                  <div className="legend-item">
                    <span className="legend-dot available"></span>
                    <span>{t('calendar.available')}</span>
                  </div>
                  <div className="legend-item">
                    <span className="legend-dot has-location"></span>
                    <span>{t('calendar.scheduled')}</span>
                  </div>
                </div>
              </div>
              )}
            </div>

            {/* Upcoming Events Section */}
            <div className="dashboard-section">
              <div className="section-header">
                <h3><ListIcon /> {t('calendar.upcomingEvents')}</h3>
              </div>
              {upcomingEvents.length === 0 ? (
                <div className="no-events-message">
                  <p>{t('calendar.noUpcomingEvents')}</p>
                </div>
              ) : (
                <div className="bookings-list">
                {upcomingEvents.map((event) => {
                  const dayNumber = Number(String(event.date).slice(8, 10)); // date-only, UTC-safe
                  const otherParty = event.artist || {};
                  const isExpanded = expandedDealId === event.id;

                  return (
                    <div key={event.id} id={`cal-event-${event.id}`} className={`booking-card ${isExpanded ? 'expanded' : ''}`}>
                      <div className="booking-date-badge">
                        {dayNumber}
                      </div>
                      <div className="booking-compact-view">
                        <div
                          className="party-avatar"
                          onClick={() => toggleDealExpanded(event.id)}
                          style={{ cursor: 'pointer' }}
                        >
                          {otherParty.avatar ? (
                            <img src={otherParty.avatar} alt={otherParty.name} />
                          ) : (
                            otherParty.name?.charAt(0).toUpperCase() || '?'
                          )}
                        </div>

                        <div
                          className="party-info"
                          onClick={() => toggleDealExpanded(event.id)}
                          style={{ cursor: 'pointer', flex: 1 }}
                        >
                          <div className="party-name-role">
                            <h3>{otherParty.name || t('manageArtist.unknown')}</h3>
                            {otherParty.role && (
                              <span className={`role-badge ${otherParty.role.toLowerCase()}`}>
                                {profileRoleLabel(otherParty, t)}
                              </span>
                            )}
                          </div>
                          <p className="party-location">{otherParty.location || t('manageArtist.locationTbd')}</p>
                          <div className="party-status-row">
                            <span className={getStatusBadgeClass(event.status)}>
                              {statusLabel(event.status, t)}
                            </span>
                          </div>
                        </div>

                        <button
                          className="btn-expand-arrow"
                          onClick={() => toggleDealExpanded(event.id)}
                        >
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.3s' }}>
                            <path d="M6 9l6 6 6-6"/>
                          </svg>
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="booking-details">
                          {event.eventName && (
                            <div className="booking-detail-row">
                              <span className="detail-label">{t('manageArtist.event')}:</span>
                              <span className="detail-value">{event.eventName}</span>
                            </div>
                          )}
                          <div className="booking-detail-row">
                            <span className="detail-label">{t('manageArtist.artist')}:</span>
                            <span className="detail-value">
                              <div>{otherParty.name || t('manageArtist.unknown')}</div>
                              {otherParty.location && (
                                <div className="detail-subtext">({otherParty.location})</div>
                              )}
                            </span>
                          </div>
                          <div className="booking-detail-row">
                            <span className="detail-label">{t('manageArtist.date')}:</span>
                            <span className="detail-value">{formatEventDate(event.date, t('dateFormat.locale'))}</span>
                          </div>
                          {event.startTime && event.endTime && (
                            <div className="booking-detail-row">
                              <span className="detail-label">{t('manageArtist.eventTime')}:</span>
                              <span className="detail-value">
                                {event.startTime === 'TBC' ? t('offer.timeTbc') : `${event.startTime} - ${event.endTime}`}
                              </span>
                            </div>
                          )}
                          {event.performanceType && (
                            <div className="booking-detail-row">
                              <span className="detail-label">{t('manageArtist.type')}:</span>
                              <span className="detail-value">{performanceTypeLabel(event.performanceType, t)}</span>
                            </div>
                          )}
                          {Number(event.currentFee) > 0 && event.currency && (
                            <div className="booking-detail-row">
                              <span className="detail-label">{t('manageArtist.fee')}:</span>
                              <span className="detail-value">
                                {formatFee(event.currentFee)} {event.currency}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                </div>
              )}
            </div>
          </>
        ) : (
          /* Artist/Agent layout */
          <>
            {/* Calendar View Section */}
            <div className="dashboard-section">
              <h3><CalendarIcon /> {t('manageArtist.calendarView')}</h3>
              {onSeeMatches && (
                <button
                  type="button"
                  className="mb-3 border-0 bg-transparent p-0 text-left text-[12px] text-[#FF3366] underline"
                  onClick={onSeeMatches}
                >
                  {t('calendar.seeMatches')} →
                </button>
              )}
              {nativeDesktop ? desktopCalendarCard : (
              <div className="calendar-inline-wrapper">
                <div className="calendar-header-inline">
                  <button className="calendar-nav-btn" onClick={goToPreviousMonth} aria-label={t('common.back')}>
                    <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                      <path d="M12 16L6 10L12 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  </button>
                  <div className="calendar-month-info">
                    <h4>{monthTitle}</h4>
                    <p className="calendar-instructions">
                      {t('calendar.markInstructions')}
                    </p>
                  </div>
                  <button className="calendar-nav-btn" onClick={goToNextMonth} aria-label={t('common.next')}>
                    <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                      <path d="M4 10L10 16L16 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" transform="rotate(-90 10 10)"/>
                    </svg>
                  </button>
                </div>
                <div className="calendar-grid-inline">
                  {renderCalendarDays()}
                </div>
                <div className="calendar-legend">
                  <div className="legend-item">
                    <span className="legend-dot available"></span>
                    <span>{t('calendar.available')}</span>
                  </div>
                  <div className="legend-item">
                    <span className="legend-dot has-location"></span>
                    <span>{t('calendar.scheduled')}</span>
                  </div>
                </div>
              </div>
              )}

              {/* Travel Schedules inside Calendar View section.
                  Desktop v3 lifts this into the rail beside the grid, so a
                  trip and the nights it covers are visible together. */}
              {!nativeDesktop && travelSection}
              {/* Free: the locked visibility row follows the trips instead of opening the page. */}
              {!nativeDesktop && limited && profile?.role === 'ARTIST' && visibilitySection}
            </div>

            {/* Upcoming Events — same data the promoter/venue dashboard shows,
                from this side of the deal (counterparty = the venue) */}
            <div className="dashboard-section">
              <div className="section-header">
                <h3><ListIcon /> {t('calendar.upcomingEvents')}</h3>
              </div>
              {upcomingEvents.length === 0 ? (
                <div className="no-events-message">
                  <p>{t('calendar.noUpcomingEvents')}</p>
                </div>
              ) : (
                <div>
                  {upcomingEvents.map((event) => {
                    const d = new Date(event.date);
                    const parts = [
                      profile?.role === 'AGENT' ? event.artist?.name : null,
                      event.venue?.name,
                      event.city,
                    ].filter(Boolean);
                    return (
                      <div key={event.id} id={`cal-event-${event.id}`} className="mb-2 flex items-center gap-3 rounded-2xl border border-white/10 bg-[#0c0c11] px-4 py-3">
                        <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl border border-white/10 bg-black/40">
                          <span className="text-[9px] font-tech uppercase tracking-widest text-white/40">
                            {d.toLocaleDateString(t('dateFormat.locale'), { month: 'short', timeZone: 'UTC' })}
                          </span>
                          <span className="text-sm font-semibold text-white">{d.getUTCDate()}</span>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-white">{event.eventName || t('bookings.booking')}</div>
                          <div className="truncate text-xs text-white/45">{parts.join(' · ')}</div>
                        </div>
                        {Number(event.currentFee) > 0 && (
                          <span className="shrink-0 text-xs font-semibold text-infrared">
                            {Number(event.currentFee).toLocaleString()} {event.currency}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {/* Phone: the calendars (subscribe link + imported calendars) after everything else. */}
        {!nativeDesktop && calendarsSection}

        {/* Desktop v3 rail: the day you clicked, the month's totals, travel,
            the visibility setting and the calendars — everything that is not the grid. */}
        {nativeDesktop && (
          <aside className="d3-cal-rail">
            {desktopDayPanel}
            {desktopSummaryPanel}
            {!isPromoterOrVenue && travelSection}
            {profile?.role === 'ARTIST' && visibilitySection}
            {calendarsSection}
          </aside>
        )}
      </div>

      {/* Schedule Form Modal */}
      <Modal
        isOpen={showLocationModal}
        onClose={() => setShowLocationModal(false)}
        title={editingScheduleId ? t('calendar.editSchedule') : t('calendar.addSchedule')}
      >
        <div className="schedule-form">
          {/* Level guidance: a zone or a country is a complete schedule —
              country and city only narrow it down. */}
          <p className="form-hint" style={{ marginTop: 0, marginBottom: 14 }}>{t('calendar.scheduleLevelHint')}</p>
          <div className="form-group">
            <label>{t('calendar.zone')}</label>
            <select
              value={scheduleForm.zone}
              onChange={(e) => {
                setScheduleForm({
                  ...scheduleForm,
                  zone: e.target.value,
                  country: '',
                  city: ''
                });
              }}
            >
              <option value="">{t('editProfile.selectZone')}</option>
              {zones.map(zone => (
                <option key={zone} value={zone}>{zone}</option>
              ))}
            </select>
          </div>

          {scheduleForm.zone && (
            <div className="form-group">
              <label>{t('calendar.countryOptional')}</label>
              <select
                value={scheduleForm.country}
                onChange={(e) => {
                  setScheduleForm({
                    ...scheduleForm,
                    country: e.target.value,
                    city: ''
                  });
                }}
              >
                <option value="">{t('editProfile.selectCountry')}</option>
                {countriesByZone[scheduleForm.zone]?.map(country => (
                  <option key={country} value={country}>{country}</option>
                ))}
              </select>
            </div>
          )}

          {scheduleForm.country && (
            <div className="form-group">
              <label>{t('calendar.cityOptional')}</label>
              <select
                value={scheduleForm.city}
                onChange={(e) => {
                  setScheduleForm({
                    ...scheduleForm,
                    city: e.target.value
                  });
                }}
              >
                <option value="">{t('editProfile.selectCity')}</option>
                {citiesByCountry[scheduleForm.country]?.map(city => (
                  <option key={city} value={city}>{city}</option>
                ))}
              </select>
            </div>
          )}

          {scheduleForm.zone && (
            <p className="form-hint" style={{ marginTop: -4 }}>
              {t('calendar.savingAs', {
                scope: scheduleForm.city
                  ? `${scheduleForm.city}, ${scheduleForm.country}`
                  : scheduleForm.country
                    ? `${scheduleForm.country} · ${t('calendar.countryWide')}`
                    : `${scheduleForm.zone} · ${t('calendar.zoneWide')}`,
              })}
            </p>
          )}

          {/* One date per line: iOS native date pills ignore width rules, so
              side-by-side always overlapped. form-input opts out of native
              appearance (same as MakeOffer/EditProfile dates). */}
          <div className="form-group">
            <label>{t('calendar.startDate')}</label>
            <input
              className="form-input"
              type="date"
              value={scheduleForm.startDate}
              onChange={(e) => setScheduleForm(clampDateRange(scheduleForm, 'startDate', e.target.value))}
            />
          </div>
          <div className="form-group">
            <label>{t('calendar.endDate')}</label>
            <input
              className="form-input"
              type="date"
              min={scheduleForm.startDate || undefined}
              value={scheduleForm.endDate}
              onChange={(e) => setScheduleForm(clampDateRange(scheduleForm, 'endDate', e.target.value))}
            />
          </div>


          <div className="form-actions">
            <button 
              className="btn btn-secondary"
              onClick={() => setShowLocationModal(false)}
            >
              {t('common.cancel')}
            </button>
            <button 
              className="btn btn-primary"
              onClick={handleSaveSchedule}
            >
              {editingScheduleId ? t('calendar.updateSchedule') : t('calendar.saveSchedule')}
            </button>
          </div>
        </div>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={showDeleteConfirmation}
        onClose={cancelDeleteSchedule}
        title={t('calendar.deleteScheduleTitle')}
      >
        <div className="delete-confirmation">
          <p>{t('calendar.deleteScheduleConfirm')}</p>
          <div className="form-actions">
            <button
              className="btn btn-secondary"
              onClick={cancelDeleteSchedule}
            >
              {t('common.cancel')}
            </button>
            <button
              className="btn btn-danger"
              onClick={confirmDeleteSchedule}
            >
              {t('common.delete')}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default CalendarScreen;