import { useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useTripContext } from './TripPage.jsx';
import { useMapConfig } from '../hooks/useMapConfig.js';
import { useDocumentFacts } from '../hooks/useDocumentFacts.js';
import { useWhenAiReturns } from '../hooks/useWhenAiReturns.js';
import { computeToday } from '../utils/todayModel.js';
import { todayNow } from '../utils/todayClock.js';
import NowBlock from '../components/today/NowBlock.jsx';
import NextFixedLine from '../components/today/NextFixedLine.jsx';
import DueLine from '../components/today/DueLine.jsx';
import TodayRail from '../components/today/TodayRail.jsx';
import TodayLines from '../components/today/TodayLines.jsx';
import TodayBookingSheet from '../components/today/TodayBookingSheet.jsx';
import { clockIn, dayEyebrow } from '../components/today/todayText.js';

// Today exists only while a trip is live (by the device's date, F-41-1); otherwise it is Plan.
export default function TodayTab() {
  const { live } = useTripContext();
  if (!live) return <Navigate to="../plan" replace />;
  return <TodayScreen />;
}

// Plan 41 W3: one day, for living it. What is shown is decided wholly by computeToday (utils/todayModel.js), whose
// JSDoc is the contract; nothing here re-filters or re-orders what the model returns.
function TodayScreen() {
  const { trip, days, bookings, journeys = [], stopActions, bookingActions, refresh } = useTripContext();
  // F-41-32: the day's map provider comes from /map-config, which the service worker keeps for offline use.
  const { mapConfig, mapConfigByDay } = useMapConfig(trip.id);
  // D-41-6: conditions and Due come from the documents' facts; Today never shows their "Reading…" state (section 3.6).
  const documentFacts = useDocumentFacts(trip.id);
  useWhenAiReturns(() => documentFacts.awaitReads(documentFacts.heldIds));
  // D-41-2: the model keeps the trip's clock; todayNow() is the real time (a dev-only override in development).
  const [now, setNow] = useState(() => todayNow());
  const [openBooking, setOpenBooking] = useState(null);
  const [sheetUsed, setSheetUsed] = useState(false);
  const [tickingId, setTickingId] = useState(null);

  useEffect(() => {
    const interval = setInterval(() => setNow(todayNow()), 60_000);
    return () => clearInterval(interval);
  }, []);

  const model = useMemo(
    () => computeToday({ days, bookings, journeys, factsByBooking: documentFacts.factsByBooking, now }),
    [days, bookings, journeys, documentFacts.factsByBooking, now],
  );

  const dayMapConfig = (model.day && mapConfigByDay[model.day.id]) || mapConfig;

  const showBooking = (booking) => {
    if (!booking) return;
    setSheetUsed(true);
    setOpenBooking(booking);
  };

  // D-41-7: a tick is one stop write through useStops; it is not optimistic, so the screen moves on only once the
  // trip has been read again, and a failed save leaves the place unticked.
  const handleTick = async (item, done) => {
    if (!item?.stop) return;
    setTickingId(item.id);
    try {
      await stopActions.updateStop(item.stop.id, { done });
    } catch (err) {
      // useStops already put the failure on TripPage's shared banner (onError); log it here too so it is never silent.
      console.error('[today] tick failed:', err);
    } finally {
      setTickingId(null);
    }
  };

  const clock = clockIn(now, model.here.zone);
  const where = model.here.city ? `${clock} in ${model.here.city}` : clock;
  const nowKey = model.now ? `${model.now.kind}-${model.now.id}-${model.now.phase || ''}` : 'none';

  return (
    <div className="td max-w-xl mx-auto lg:max-w-none pb-24">
      <div className="td-col">
        <header className="td-head">
          {model.day && <p className="td-eyebrow">{dayEyebrow(model.day.date, model.dayIndex, model.dayCount)}</p>}
          <h1 className="td-title">{model.header.title || trip.title}</h1>
          <p className="td-clock">{where}</p>
        </header>

        {!model.day && <p className="td-calm is-lead">Nothing on the trip&rsquo;s clock today.</p>}
        {model.calm === 'nothing-fixed' && <p className="td-calm is-lead">Nothing fixed today.</p>}

        <NowBlock
          key={nowKey}
          item={model.now}
          now={now}
          muteEyebrow={Boolean(model.nextFixed?.soon)}
          mapConfig={dayMapConfig}
          onOpenBooking={showBooking}
          onTick={(item) => handleTick(item, true)}
          ticking={tickingId != null && tickingId === model.now?.id}
        />
        {model.day && !model.now && !model.calm && <p className="td-calm is-lead">Nothing else on the clock today.</p>}
        <NextFixedLine nextFixed={model.nextFixed} />
        {model.day && <DueLine due={model.due} dayDate={model.day.date} />}
      </div>

      <div className="td-col td-side">
        <TodayRail
          earlier={model.earlier}
          rest={model.rest}
          restZoneLabel={model.restZoneLabel}
          calm={model.calm}
          here={model.here}
          dayDate={model.day?.date}
          onOpenBooking={showBooking}
          onTick={handleTick}
          tickingId={tickingId}
        />
        <TodayLines tonight={model.tonight} tomorrow={model.tomorrow} mapConfig={dayMapConfig} onOpenBooking={showBooking} />
      </div>

      {sheetUsed && (
        <TodayBookingSheet
          trip={trip}
          day={model.day}
          booking={openBooking}
          onSelect={setOpenBooking}
          bookings={bookings}
          journeys={journeys}
          bookingActions={bookingActions}
          refresh={refresh}
          documentFacts={documentFacts}
        />
      )}
    </div>
  );
}
