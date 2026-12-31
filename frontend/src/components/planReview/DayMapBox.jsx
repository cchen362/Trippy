import { lazy, Suspense } from 'react';
import ChunkErrorBoundary from '../common/ChunkErrorBoundary.jsx';

// Loaded on its own, so Leaflet stays out of Trips Home.
const PlanDayMap = lazy(() => import('./PlanDayMap.jsx'));

const FINDING = 'Finding your places…';

// The still map of one reviewed day. `places` ([{ ref, number }]) are those that are added; `check` is usePlanPins'.
export default function DayMapBox({ places, check, resetKey }) {
  const { pins, maps, failed } = check;
  const checking = !failed && places.some((place) => !pins[place.ref]);
  const marks = places.flatMap(({ ref, number }) => {
    const position = pins[ref]?.position;
    return position ? [{ ref, number, ...position }] : [];
  });
  const map = marks.length > 0 ? maps[marks[0].ref] : null;

  if (!map) return checking ? <div className="plan-walk-map"><em>{FINDING}</em></div> : null;
  return (
    <div className="plan-walk-map">
      <ChunkErrorBoundary variant="inline" resetKey={resetKey}>
        <Suspense fallback={<em>{FINDING}</em>}>
          <PlanDayMap key={`${resetKey}:${map.tileProvider}`} config={map} places={marks} />
          {checking && <em>{FINDING}</em>}
        </Suspense>
      </ChunkErrorBoundary>
    </div>
  );
}
