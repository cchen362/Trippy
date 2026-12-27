import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import { Edit2, Users, Wallet } from 'lucide-react';
import AdminSettingsPanel from '../components/admin/AdminSettingsPanel.jsx';
import ChunkErrorBoundary from '../components/common/ChunkErrorBoundary.jsx';
import ErrorBanner from '../components/common/ErrorBanner.jsx';
import LoadingScreen from '../components/common/LoadingScreen.jsx';
import TabLoadingFallback from '../components/common/TabLoadingFallback.jsx';
import BottomNav from '../components/nav/BottomNav.jsx';
import TopBar from '../components/nav/TopBar.jsx';
import CopilotFab from '../components/copilot/CopilotFab.jsx';
import CopilotPanel from '../components/copilot/CopilotPanel.jsx';
import { useAnySheetOpen } from '../components/shell/ModalShell.jsx';
import TripShareModal from '../components/collaboration/TripShareModal.jsx';
import EditTripModal from '../components/trips/EditTripModal.jsx';
import { useAiStatus } from '../context/AiStatusContext.jsx';
import { useBookings } from '../hooks/useBookings.js';
import { useCopilot } from '../hooks/useCopilot.js';
import { useDiscovery } from '../hooks/useDiscovery.js';
import { useSavedPlaces } from '../hooks/useSavedPlaces.js';
import { useStops } from '../hooks/useStops.js';
import { useTrip } from '../hooks/useTrip.js';
import { bookingsApi } from '../services/bookingsApi.js';
import { tripsApi } from '../services/tripsApi.js';
import { tripIsLive } from '../utils/tripStatus.js';
import { todayNow } from '../utils/todayClock.js';
import { friendlyError } from '../utils/apiError.js';
import { contextForRoute } from '../utils/copilotContext.js';
import { discoveryCountryForDay } from '../utils/dayGeo.js';

export function useTripContext() {
  return useOutletContext();
}

export default function TripPage() {
  const { tripId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const isExpensesRoute = location.pathname.endsWith('/expenses');
  const tripState = useTrip(tripId);
  const [pageError, setPageError] = useState(null);
  // The banner's wording comes from friendlyError, never a raw err.message: offline, fetch's own
  // "Failed to fetch" would otherwise reach the traveller (Plan 41 F-41-45).
  const reportError = useCallback((err, fallback) => setPageError(friendlyError(err, null, fallback)), []);
  // Plan 21 D3 CONTRACT: useStops opts into the shared page banner via onError; useBookings does NOT.
  // Five stop call sites depend on this banner surfacing their failures — do not remove onError
  // without re-homing them: PlanTab.handleReorder, PlanTab.handleDeleteStop,
  // StopCard.handleNoteBlur, TransitStop.handleNoteBlur, TodayTab.handleTick.
  const stopActions = useStops({ onChanged: tripState.refresh, onError: reportError });
  const bookingActions = useBookings({ tripId, onChanged: tripState.refresh });
  const ai = useAiStatus();
  const copilotState = useCopilot(tripId, { onAiRefused: ai.reportRefusal });
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotContext, setCopilotContext] = useState(null);
  const anySheetOpen = useAnySheetOpen();
  const [copilotButtonHidden, setCopilotButtonHidden] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const discovery = useDiscovery(tripId, { onAiRefused: ai.reportRefusal });
  const saved = useSavedPlaces(tripId, tripState.detail);

  useEffect(() => {
    if (tripId) window.localStorage.setItem('trippy:lastTripId', tripId);
  }, [tripId]);

  // A banner must not outlive the screen that produced it (Plan 21 D4). Every current producer
  // leaves the user on its originating tab, so clearing on pathname change is safe.
  useEffect(() => {
    setPageError(null);
  }, [location.pathname]);

  // The lock is worked out from the trip (D-43-1, Plan 43), so a change to it (dates, destinations, a booking) can
  // start or end one. Every mutation reloads the trip, so a new `detail` after the first is the moment to ask again.
  const { refresh: refreshAi } = ai;
  const seenDetailRef = useRef(null);
  useEffect(() => {
    if (!tripState.detail) return;
    if (seenDetailRef.current && seenDetailRef.current !== tripState.detail) refreshAi();
    seenDetailRef.current = tripState.detail;
  }, [tripState.detail, refreshAi]);

  const openCopilot = (context) => {
    setCopilotContext(context ? { ...context } : null);
    setCopilotOpen(true);
  };

  // Pre-warm discovery as soon as trip loads — state lives here so it survives tab navigation.
  // Not sent while AI is paused, and sent when AI comes back (Plan 43 section 2.6), so it waits for the first status.
  const aiReady = ai.settled && !ai.off;
  useEffect(() => {
    if (!tripState.trip || tripState.loading || !aiReady) return;
    // City and country must come from the SAME source (mirrors the identical
    // fix in DiscoveryPanel.jsx's defaultDestination/defaultCountry). Only
    // fall through to the trip-level destination/country when day[0] has no
    // city at all to derive from — NOT whenever discoveryCountryForDay
    // rejects day[0]'s country, since that rejected country is usually the
    // very value destinationCountries[0] also holds (a 冲绳 day's country
    // being dropped, then re-guessed straight back to the trip's own 'CN').
    const hasGeoDay = Boolean(tripState.days[0]?.resolvedCity ?? tripState.days[0]?.city);
    const destination = hasGeoDay
      ? (tripState.days[0].resolvedCity ?? tripState.days[0].city)
      : tripState.trip.destinations?.[0];
    if (!destination) return;
    // Discovery-only country trust (Plan 26 W4.2, F-26-10): a day-derived
    // country goes through discoveryCountryForDay so a country whose
    // evidence layer named a different city than the day (e.g. an Okinawa
    // override inheriting "China" from yesterday's Shanghai carry) never
    // reaches Discovery's request — and, once rejected, does not fall
    // through to destinationCountries (trip-level, not day-derived) either.
    const countryCode = hasGeoDay
      ? discoveryCountryForDay(tripState.days[0])
      : (tripState.trip.destinationCountries?.[0] ?? null);
    discovery.discover(destination, countryCode);
  }, [tripState.trip?.id, aiReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDelete = async () => {
    setDeleting(true);
    setPageError(null);
    try {
      await tripsApi.remove(tripId);
      // Deleting the trip that holds a lock leads to the question, not to AI (D-43-9, Plan 43).
      refreshAi();
      navigate('/');
    } catch (err) {
      reportError(err, 'Could not delete this trip.');
    } finally {
      setDeleting(false);
    }
  };

  const handleEditSave = async (updates) => {
    setEditSaving(true);
    setPageError(null);
    try {
      await tripsApi.update(tripId, updates);
      await tripState.refresh();
      // If interest tags changed, clear discovery so tabs update on next open
      discovery.reset();
    } catch (err) {
      reportError(err, 'Could not save trip settings.');
    } finally {
      setEditSaving(false);
    }
  };

  if (tripState.loading) {
    return <LoadingScreen label="Loading itinerary..." />;
  }

  if (tripState.error || !tripState.trip) {
    return (
      <div className="min-h-screen flex items-center justify-center px-6 text-center" style={{ background: 'var(--ink-deep)' }}>
        <div>
          <p className="font-mono text-xs tracking-[0.28em] uppercase mb-3" style={{ color: '#e05a5a' }}>Trip Unavailable</p>
          <p className="font-body text-xl" style={{ color: 'var(--cream-dim)' }}>
            {tripState.error?.message || 'We could not load this trip.'}
          </p>
        </div>
      </div>
    );
  }

  // Plan 41 W3: the dev clock (todayNow, DEV only) also decides whether the trip is live, so a browser put at a
  // moment of a future trip shows its Today tab; in production todayNow() is the real time, as before.
  const isLive = tripIsLive(tripState.trip, todayNow());

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--ink-deep)' }}>
      <TopBar
        title={tripState.trip.title}
        actions={(
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (!isExpensesRoute) {
                  navigate(`/trips/${tripId}/expenses`, { state: { from: location.pathname } });
                  return;
                }
                const from = location.state?.from;
                const target = from && from.startsWith(`/trips/${tripId}`) ? from : `/trips/${tripId}`;
                navigate(target);
              }}
              className="w-10 h-10 inline-flex items-center justify-center rounded-full border"
              style={{ borderColor: 'var(--ink-border)', color: isExpensesRoute ? 'var(--gold)' : 'var(--cream-dim)', background: 'rgba(255,255,255,0.02)' }}
              aria-label={isExpensesRoute ? 'Close trip expenses' : 'Open trip expenses'}
              title="Expenses"
            >
              <Wallet size={18} />
            </button>
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              className="w-10 h-10 inline-flex items-center justify-center rounded-full border"
              style={{ borderColor: 'var(--ink-border)', color: 'var(--cream-dim)', background: 'rgba(255,255,255,0.02)' }}
              aria-label="Open people and share settings"
              title="People and share"
            >
              <Users size={18} />
            </button>
            <button
              type="button"
              onClick={() => setEditOpen(true)}
              className="w-10 h-10 inline-flex items-center justify-center rounded-full border"
              style={{ borderColor: 'var(--ink-border)', color: 'var(--cream-dim)', background: 'rgba(255,255,255,0.02)' }}
              aria-label="Edit trip settings"
              title="Edit trip"
            >
              <Edit2 size={16} />
            </button>
            <AdminSettingsPanel />
          </div>
        )}
      />
      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 py-6 sm:py-8">
        <ErrorBanner message={pageError} onDismiss={() => setPageError(null)} className="mb-6" />
        <ChunkErrorBoundary variant="inline" resetKey={location.pathname}>
          <Suspense fallback={<TabLoadingFallback />}>
            <Outlet context={{ ...tripState, stopActions, bookingActions, discovery, saved, live: isLive, reportError, openCopilot, setCopilotButtonHidden }} />
          </Suspense>
        </ChunkErrorBoundary>
      </main>
      {/* D-40-37 (Plan 40): the co-pilot button hides while any sheet is open; it has no use there.
          The map hides it too while a pin is being moved. */}
      {!copilotOpen && !anySheetOpen && !copilotButtonHidden && (
        <CopilotFab
          paused={ai.off}
          onClick={() => {
            openCopilot(contextForRoute(location.pathname, tripState.activeDayId));
          }}
        />
      )}
      <AnimatePresence>
        {shareOpen && (
          <TripShareModal
            tripId={tripId}
            onClose={() => setShareOpen(false)}
          />
        )}
        {copilotOpen && (
          <CopilotPanel
            copilot={copilotState}
            context={copilotContext}
            trip={tripState.trip}
            days={tripState.days}
            bookings={tripState.bookings}
            activeDayId={tripState.activeDayId}
            onClose={() => setCopilotOpen(false)}
            onMutationApplied={() => tripState.refresh()}
            ownerId={tripState.trip.ownerId}
          />
        )}
        {editOpen && (
          <EditTripModal
            trip={tripState.trip}
            days={tripState.days}
            open={editOpen}
            onClose={() => setEditOpen(false)}
            onSubmit={handleEditSave}
            saving={editSaving}
            onDelete={handleDelete}
            deleting={deleting}
            lookupCities={bookingsApi.lookupCities}
          />
        )}
      </AnimatePresence>
      <BottomNav tripId={tripId} live={isLive} />
    </div>
  );
}
