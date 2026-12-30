import { lazy, Suspense } from 'react';
import ChunkErrorBoundary from '../common/ChunkErrorBoundary.jsx';
import PlanPlaceRow from './PlanPlaceRow.jsx';
import { bookingLines, dateOfDay, dayOf, formatDay, keptPlaces, toggleRemoved, townOfDay } from '../../utils/planReview.js';

// Loaded on its own, so Leaflet stays out of Trips Home.
const PlanDayMap = lazy(() => import('./PlanDayMap.jsx'));

const FINDING = 'Finding your places…';

export default function PlanDay({ draft, number, check, onChange }) {
  const { places } = dayOf(draft, number);
  const lines = bookingLines(draft, number);
  const { pins, maps, failed } = check;
  const kept = keptPlaces(draft, dayOf(draft, number));
  const checking = !failed && kept.some((place) => !pins[place.ref]);
  const marks = places.flatMap((place, i) => {
    const position = pins[place.ref]?.position;
    return !draft.removed[place.ref] && position ? [{ ref: place.ref, number: i + 1, ...position }] : [];
  });
  const map = marks.length > 0 ? maps[marks[0].ref] : null;
  const placeholder = <div className="plan-walk-map"><em>{FINDING}</em></div>;

  return (
    <>
      <header className="plan-walk-dayhead">
        <h3>{townOfDay(draft, number)}</h3>
        <p>
          <b>{`Day ${number}`}</b>
          {` · ${formatDay(dateOfDay(draft, number))}`}
        </p>
      </header>
      {lines.length > 0 && <p className="plan-walk-from">{`${lines.join('. ')}.`}</p>}

      {map ? (
        <div className="plan-walk-map">
          <ChunkErrorBoundary variant="inline" resetKey={number}>
            <Suspense fallback={<em>{FINDING}</em>}>
              <PlanDayMap key={`${number}:${map.tileProvider}`} config={map} places={marks} />
              {checking && <em>{FINDING}</em>}
            </Suspense>
          </ChunkErrorBoundary>
        </div>
      ) : checking && placeholder}

      {places.length === 0 && <p className="plan-walk-hint">Nothing on this day yet.</p>}
      <ul>
        {places.map((place, i) => {
          const pin = pins[place.ref]?.pin;
          const none = pin === 'no_pin';
          return (
            <PlanPlaceRow
              key={place.ref}
              place={place}
              time={place.time}
              ring={none ? '–' : i + 1}
              ringClass={none ? 'is-none' : !pin && !failed ? 'is-waiting' : ''}
              status={none ? 'Not found on the map. Kept without a pin.' : null}
              removed={Boolean(draft.removed[place.ref])}
              onToggle={() => onChange((current) => toggleRemoved(current, place.ref))}
            />
          );
        })}
      </ul>
    </>
  );
}
