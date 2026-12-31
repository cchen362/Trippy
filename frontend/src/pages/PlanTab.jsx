import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import AddMenu from '../components/timeline/AddMenu.jsx';
import AddPlaceModal from '../components/timeline/AddPlaceModal.jsx';
import AddBookingModal from '../components/logistics/AddBookingModal.jsx';
import CaptureFlow from '../components/import/CaptureFlow.jsx';
import DayHeader from '../components/timeline/DayHeader.jsx';
import DayTabs from '../components/timeline/DayTabs.jsx';
import PlanSavedBlock from '../components/timeline/PlanSavedBlock.jsx';
import PlanSavedLine from '../components/timeline/PlanSavedLine.jsx';
import Timeline from '../components/timeline/Timeline.jsx';
import { placeLines, planTimeline } from '../components/timeline/planJourneys.js';
import DiscoveryPanel from '../components/discovery/DiscoveryPanel.jsx';
import { tripsApi } from '../services/tripsApi.js';
import { bookingsApi } from '../services/bookingsApi.js';
import { useMapData } from '../hooks/useMapData.js';
import { useSelectDate } from '../hooks/useSelectDate.js';
import { useStops } from '../hooks/useStops.js';
import { currencyForCountry } from '../utils/currency.js';
import { dayDisplayLabel } from '../utils/dayGeo.js';
import { SAVED_TAB_KEY, savesWaitingForDay, stopFromSave } from '../utils/savedPlaces.js';
import { useTripContext } from './TripPage.jsx';

export default function PlanTab() {
  const {
    trip,
    days,
    activeDay,
    activeDayId,
    setActiveDayId,
    stopActions,
    discovery,
    refresh,
    reportError,
    openCopilot,
    bookings,
    journeys,
    saved,
    bookingActions,
  } = useTripContext();
  const plan = useMemo(() => planTimeline({ days, bookings: bookings || [], journeys: journeys || [] }), [days, bookings, journeys]);
  const { mapConfig, mapConfigByDay } = useMapData(trip?.id);
  const dayMapConfig = mapConfigByDay[activeDay?.id] ?? mapConfig;
  const { reorderStops, createStop, deleteStop, updateStop } = stopActions;
  // Plan 21 contract: no onError here, because the Discovery panel covers the page banner and
  // shows a failed add itself.
  const discoveryStops = useStops({ onChanged: refresh });
  const saving = stopActions.saving || discoveryStops.saving;

  // Null while Discovery is closed; initialTab is set only when Plan opens it on the saves.
  const [discoveryView, setDiscoveryView] = useState(null);
  const openViewRef = useRef(null);
  useEffect(() => {
    openViewRef.current = discoveryView;
    return () => { openViewRef.current = null; };
  }, [discoveryView]);
  const [addPlaceOpen, setAddPlaceOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [addBookingOpen, setAddBookingOpen] = useState(false);
  const selectDate = useSelectDate(days, setActiveDayId);
  // Held here, not in the block: switching day remounts the block and would offer Add again mid-add.
  const [addingSavedKey, setAddingSavedKey] = useState(null);

  const waiting = useMemo(() => savesWaitingForDay(saved.entries, activeDay, days), [saved.entries, activeDay, days]);
  const planOfDay = plan.get(activeDay?.id);
  const visibleStops = (activeDay?.stops || []).filter((stop) => !planOfDay?.folded.has(stop.id));
  const dayHasRows = placeLines(visibleStops, planOfDay?.lines).length > 0;
  const openSaved = () => setDiscoveryView({ initialTab: SAVED_TAB_KEY });

  const handleReorder = async (orderedStopIds) => {
    if (!activeDay || orderedStopIds.length === 0) return;
    try {
      await reorderStops(activeDay.id, orderedStopIds);
    } catch {
      // reorderStops already routed the failure to TripPage's shared banner via
      // useStops onError. The optimistic order in Timeline's local state
      // never made it to the server, so refetch to re-sync `day.stops` with truth.
      await refresh();
    }
  };

  // A failed move leaves the stop on its original day (no optimistic client
  // move to roll back) — surface it explicitly via the shared error banner
  // rather than swallowing it, so a Slow-3G drop doesn't look like a no-op.
  const handleMove = (stopId, targetDayId) => updateStop(stopId, { dayId: targetDayId }).catch((err) => {
    console.error('[stops] move failed:', err);
    reportError(err, 'Could not move that stop.');
  });

  const handleDeleteStop = (stopId) => deleteStop(stopId).catch((err) => {
    // deleteStop routes the failure to TripPage's shared banner via useStops onError.
    // Log locally too so the failure is never invisible (no silent swallow).
    console.error('[stops] delete failed:', err);
  });

  // If the panel that asked is gone by the time the add fails, the page banner tells it instead.
  const handleDiscoveryAdd = async (dayId, data) => {
    const askedFrom = discoveryView;
    try {
      return await discoveryStops.createStop(dayId, data);
    } catch (err) {
      if (openViewRef.current !== askedFrom) reportError(err, 'Could not add that place.');
      throw err;
    }
  };

  const handleAddPlace = (data) => createStop(activeDay.id, data);

  // useStops has already sent a failure to the page banner, so it is only logged here.
  const handleAddSaved = async (entry) => {
    setAddingSavedKey(entry.key);
    try {
      await createStop(activeDay.id, stopFromSave(entry));
    } catch (err) {
      console.error('[stops] add from saved failed:', err);
    } finally {
      setAddingSavedKey(null);
    }
  };

  const handleImported = async ({ firstDate }) => {
    await refresh();
    setCaptureOpen(false);
    if (firstDate) selectDate(firstDate);
  };

  const handleCityOverride = async (date, cityOverride) => {
    await tripsApi.patchDayCityOverride(trip.id, date, cityOverride);
    await refresh();
  };

  return (
    <>
      <div className="space-y-6">
        <DayTabs days={days} activeDayId={activeDayId} onSelect={setActiveDayId} />

        {/* Discover button with pulsing dot when loading in background */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
          <AddMenu day={activeDay} onAddPlace={() => setAddPlaceOpen(true)} onImport={() => setCaptureOpen(true)} />
          <button
            type="button"
            onClick={() => setDiscoveryView({})}
            style={{
              fontFamily: "'DM Mono', monospace",
              fontSize: '11px',
              letterSpacing: '0.18em',
              textTransform: 'uppercase',
              color: 'var(--gold)',
              border: '1px solid rgba(201,168,76,0.4)',
              borderRadius: '999px',
              padding: '5px 14px',
              background: 'transparent',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
            }}
          >
            DISCOVER
            {discovery?.isAnyLoading && (
              <span
                style={{
                  width: '6px',
                  height: '6px',
                  borderRadius: '50%',
                  background: 'var(--gold)',
                  display: 'inline-block',
                  animation: 'trippyPulse 1.4s ease-in-out infinite',
                }}
              />
            )}
          </button>
        </div>

        {/* Must NOT be wrapped in AnimatePresence: a stop card unmounting inside
            Timeline (on move/remove) is a descendant unmount beneath this keyed
            panel, which corrupts framer-motion's presence tracking and makes
            mode="wait" freeze the next day-tab switch on the exit animation. */}
        <motion.div
          key={activeDayId || 'no-day'}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="space-y-6"
        >
          <DayHeader
            day={activeDay}
            dayNumber={days.findIndex((day) => day.id === activeDayId) + 1}
            onCityOverride={handleCityOverride}
            stopCount={(activeDay?.stops || []).length - (planOfDay?.folded.size ?? 0)}
          >
            {waiting.length > 0 && dayHasRows && (
              <PlanSavedLine count={waiting.length} city={dayDisplayLabel(activeDay)} onOpen={openSaved} />
            )}
          </DayHeader>
          <Timeline day={activeDay} onReorder={handleReorder} saving={saving} onDelete={handleDeleteStop} onUpdate={updateStop} days={days} onMove={handleMove} onOpenCopilot={openCopilot} mapConfig={dayMapConfig} journeyPlan={planOfDay}
            emptyDay={waiting.length > 0 && !dayHasRows ? (
              <PlanSavedBlock
                entries={waiting}
                city={dayDisplayLabel(activeDay)}
                date={activeDay.date}
                addingKey={addingSavedKey}
                onAdd={handleAddSaved}
                onSeeAll={openSaved}
              />
            ) : null}
          />
        </motion.div>
      </div>

      {/* Outside the spaced column: its margin pushed the full-screen Discovery panel 24px down the screen. */}
      <AnimatePresence>
        {discoveryView && (
          <DiscoveryPanel
            trip={trip}
            days={days}
            activeDay={activeDay}
            onAddStop={handleDiscoveryAdd}
            onClose={() => setDiscoveryView(null)}
            discovery={discovery}
            onOpenCopilot={openCopilot}
            saved={saved}
            initialTab={discoveryView.initialTab}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {addPlaceOpen && (
          <AddPlaceModal
            open={addPlaceOpen}
            day={activeDay}
            saving={saving}
            onClose={() => setAddPlaceOpen(false)}
            onSubmit={handleAddPlace}
            lookupPlaces={bookingsApi.lookupPlaces}
            lookupPlaceDetails={bookingsApi.lookupHotelDetails}
          />
        )}
      </AnimatePresence>

      {captureOpen && (
        <CaptureFlow
          open
          onClose={() => setCaptureOpen(false)}
          onEnterManually={() => { setCaptureOpen(false); setAddBookingOpen(true); }}
          tripId={trip.id}
          onAdded={handleImported}
        />
      )}
      {addBookingOpen && (
        <AddBookingModal
          open
          onClose={() => setAddBookingOpen(false)}
          onSubmit={bookingActions.createBooking}
          saving={bookingActions.saving}
          lookupHotels={bookingActions.lookupHotels}
          lookupHotelDetails={bookingActions.lookupHotelDetails}
          lookupFlight={bookingActions.lookupFlight}
          lookupCities={bookingActions.lookupCities}
          defaultCostCurrency={currencyForCountry(activeDay?.resolvedCountry) || 'SGD'}
        />
      )}
    </>
  );
}
