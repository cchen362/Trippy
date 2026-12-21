import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import LoadingScreen from '../components/common/LoadingScreen.jsx';
import ShareDayHead from '../components/share/ShareDayHead.jsx';
import ShareDayTimeline from '../components/share/ShareDayTimeline.jsx';
import ShareFoot from '../components/share/ShareFoot.jsx';
import ShareMasthead from '../components/share/ShareMasthead.jsx';
import OpenAllButton from '../components/share/ShareOpenAll.jsx';
import ShareOutline from '../components/share/ShareOutline.jsx';
import { buildShareDays } from '../components/share/shareDay.js';
import { cityGroups, dayRow, tripCities } from '../components/share/shareOutline.js';
import { locatedCount } from '../components/trips/TripRouteCover.jsx';
import useMediaQuery from '../hooks/useMediaQuery.js';
import { tripsApi } from '../services/tripsApi.js';
import { localIso } from '../utils/date.js';
import { tripIsLive } from '../utils/tripStatus.js';

const DATE_HASH = /^#(\d{4}-\d{2}-\d{2})$/;

// A share link's day anchor ("…/share/<token>#2027-01-24"): the date it points at, if any.
function hashDate(hash) {
  const match = DATE_HASH.exec(hash || '');
  return match ? match[1] : null;
}

// The shared page (Plan 42): a one-screen outline of the trip that opens a day at a time. It reads only
// the public response, which is built from PUBLIC_SHARE_FIELDS on the server (D-42-2, D-42-3).
export default function ShareViewPage() {
  const { token } = useParams();
  const location = useLocation();
  const wide = useMediaQuery('(min-width: 1024px)');
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    tripsApi.sharedDetail(token)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Share link unavailable.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (loading) return <LoadingScreen label="Opening shared itinerary..." />;

  if (error || !detail?.trip) {
    return (
      <div className="min-h-screen flex items-center justify-center px-6 text-center" style={{ background: 'var(--ink-deep)' }}>
        <div>
          <p className="font-mono text-xs tracking-[0.28em] uppercase mb-3" style={{ color: '#e05a5a' }}>Share Unavailable</p>
          <p className="font-body text-xl" style={{ color: 'var(--cream-dim)' }}>
            {error || 'This shared itinerary could not be loaded.'}
          </p>
        </div>
      </div>
    );
  }

  return <SharedTrip detail={detail} wide={wide} hash={location.hash} />;
}

function SharedTrip({ detail, wide, hash }) {
  const { trip } = detail;
  const shareDays = useMemo(() => buildShareDays(detail), [detail]);
  const groups = useMemo(() => cityGroups(shareDays, trip.stays), [shareDays, trip.stays]);
  const places = useMemo(() => tripCities(groups, trip), [groups, trip]);
  const openable = useMemo(
    () => shareDays.filter(({ entries }) => !dayRow(entries).free).map(({ day }) => day.date),
    [shareDays],
  );

  // A live trip marks today, and today takes the page's one gold; otherwise the eyebrow does, unless the
  // route cover's gold line is drawn (Plan 42 W1, the approved gold placement).
  const todayDate = tripIsLive(trip) ? localIso() : null;
  const coverDrawn = locatedCount(trip.destinationsGeo) >= 2;
  const eyebrowGold = !todayDate && !coverDrawn;

  const anchored = hashDate(hash);
  const anchorDate = anchored && openable.includes(anchored) ? anchored : null;

  // D-42-1: on a phone days open in place, several at once; a link with a day anchor opens that day.
  const [openDates, setOpenDates] = useState(() => new Set(anchorDate ? [anchorDate] : []));
  // D-42-1: on desktop one day reads on the right: the anchored day, else today, else the first day with something in it.
  const [chosenDate, setChosenDate] = useState(() => anchorDate
    || (todayDate && openable.includes(todayDate) ? todayDate : null)
    || openable[0]
    || null);

  useEffect(() => {
    if (!anchorDate) return;
    setOpenDates((current) => (current.has(anchorDate) ? current : new Set([...current, anchorDate])));
    setChosenDate(anchorDate);
    document.getElementById(anchorDate)?.scrollIntoView({ block: 'start' });
  }, [anchorDate]);

  const toggleDay = useCallback((date) => {
    setOpenDates((current) => {
      const next = new Set(current);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  }, []);

  const allOpen = openable.length > 0 && openable.every((date) => openDates.has(date));
  const toggleAll = () => setOpenDates(allOpen ? new Set() : new Set(openable));

  const renderDay = useCallback(
    ({ day, entries }) => <ShareDayTimeline entries={entries} mapConfig={day.mapConfig} />,
    [],
  );

  const masthead = (
    <ShareMasthead trip={trip} dayCount={shareDays.length} places={places} eyebrowGold={eyebrowGold} />
  );

  if (wide) {
    const chosen = shareDays.find(({ day }) => day.date === chosenDate);
    return (
      <main className="share-page">
        <div className="share-desk">
          <aside className="share-left">
            {masthead}
            <ShareOutline
              groups={groups}
              todayDate={todayDate}
              openDates={openDates}
              onToggleDay={setChosenDate}
              chosenDate={chosenDate}
              variant="desktop"
            />
            <ShareFoot />
          </aside>
          <section className="share-right">
            {chosen && (
              <>
                <ShareDayHead day={chosen.day} />
                <div className="share-day-body">{renderDay(chosen)}</div>
              </>
            )}
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="share-page">
      {masthead}
      <ShareOutline
        groups={groups}
        todayDate={todayDate}
        openDates={openDates}
        onToggleDay={toggleDay}
        variant="phone"
        renderDay={renderDay}
      />
      {/* D-42-1: "Open all days" is on the phone layout only; desktop shows one day at a time. */}
      {openable.length > 0 && <OpenAllButton allOpen={allOpen} onClick={toggleAll} />}
      <ShareFoot />
    </main>
  );
}
