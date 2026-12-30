import { normalizeName } from './placeNames.js';

// Mirrors frontend/src/utils/placeInTrip.js; tests/mcpTripSections.test.js holds the two equal.
// D-44-12 (Plan 44): a place is in the trip when its stop is on any day, not only on days of the place's own city.
export function daysHoldingPlace(days, name) {
  const wanted = normalizeName(name);
  return (days ?? []).filter((day) => (day?.stops ?? []).some((stop) => stop && normalizeName(stop.title) === wanted));
}
