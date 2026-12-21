// The cards of a flight or train section (Plan 40 D-40-1, §3.3). A journey of two or more legs is one
// card, drawn where the first of its legs appears in the section's own order; its other legs draw
// nothing of their own. A leg no journey claims, or whose journey names a booking this section does
// not hold, stays a single card, so a stale or missing journey list never hides a booking.
export function sectionEntries(sectionBookings, journeys, bookingsById) {
  const journeyByLeg = new Map();
  for (const journey of journeys) {
    for (const id of journey.legIds) journeyByLeg.set(id, journey);
  }
  const entries = [];
  const consumed = new Set();
  for (const booking of sectionBookings) {
    if (consumed.has(booking.id)) continue;
    const journey = journeyByLeg.get(booking.id);
    const legs = journey ? journey.legIds.map((id) => bookingsById[id]) : [];
    if (journey && journey.legIds.length >= 2 && legs.every(Boolean)) {
      legs.forEach((leg) => consumed.add(leg.id));
      entries.push({ kind: 'journey', key: journey.id, journey, legs });
    } else {
      const minutes = journey?.legs?.find((leg) => leg.id === booking.id)?.minutes;
      entries.push({ kind: 'single', key: booking.id, booking, minutes: minutes ?? undefined });
    }
  }
  return entries;
}
