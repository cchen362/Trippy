import { placeLines, planTimeline } from '../timeline/planJourneys.js';

// What one day of a shared trip holds, in the order the page draws it. Built from the public
// response only ({ trip, days, legs, journeys }, Plan 42 W2), with Plan's own journey rules
// (planTimeline, placeLines), so the outline row and the open day can never disagree with Plan
// about which stop hosts a journey, which legs fold, or where a journey lands.
//
// An entry is one of:
//   { kind: 'journey', stop, journey, legs, landingStop }  a journey's row, hosted by its first shown leg
//   { kind: 'line', line }                                  an arrival or transit line (D-40-2)
//   { kind: 'transit', stop }                               a transit stop that is not a booking ("Car to Changi")
//   { kind: 'place', stop, isStay }                         a place card; isStay marks the hotel booking's own stop
// Folded legs (D-40-11) produce no entry.

// D-42-3: the stays list names each shown hotel booking by its stop's title and check-in date, and
// the hotel's stop is sent without its clock time. Matching name and night is how the page knows
// which place card is the stay, without a booking id on the stop.
export function isStayStop(stop, day, stays = []) {
  if (!stop || stop.bookingId != null) return false;
  return stays.some((stay) => stay.name === stop.title && stay.firstNight === day.date);
}

// F-42-33: with the hotel's time withheld (D-42-3), placeLines would draw a timed arrival after an
// untimed hotel card. The landing leg's own stop, folded into its journey, still holds its place in
// the day's sort order, so an arrival line is drawn exactly where that stop sits. A line whose
// landing stop is not on this day falls back to Plan's time rule.
function dayEntries(day, dayPlan, stays) {
  const stops = day.stops || [];
  const lines = dayPlan?.lines || [];
  const folded = dayPlan?.folded || new Set();
  const rows = dayPlan?.rows || new Map();

  const lineAtStop = new Map();
  for (const line of lines) {
    if (line.kind !== 'arrival') continue;
    const landingLegId = line.journey.legIds[line.journey.legIds.length - 1];
    const landing = stops.find((stop) => stop.bookingId === landingLegId && folded.has(stop.id));
    if (landing && !lineAtStop.has(landing.id)) lineAtStop.set(landing.id, line);
  }
  const placedLines = new Set(lineAtStop.values());
  const visible = stops.filter((stop) => !folded.has(stop.id) || lineAtStop.has(stop.id));
  const remaining = lines.filter((line) => !placedLines.has(line));

  return placeLines(visible, remaining).map((entry) => {
    if (entry.kind === 'line') return { kind: 'line', line: entry.line };
    const { stop } = entry;
    if (lineAtStop.has(stop.id)) return { kind: 'line', line: lineAtStop.get(stop.id) };
    const row = rows.get(stop.id);
    if (row) return { kind: 'journey', stop, ...row };
    if (stop.type === 'transit' || stop.bookingId != null) return { kind: 'transit', stop };
    return { kind: 'place', stop, isStay: isStayStop(stop, day, stays) };
  });
}

// One entry list per day, in the response's day order.
export function buildShareDays({ trip, days = [], legs = [], journeys = [] }) {
  const plan = planTimeline({ days, bookings: legs, journeys });
  const stays = trip?.stays || [];
  return days.map((day) => ({ day, entries: dayEntries(day, plan.get(day.id), stays) }));
}
