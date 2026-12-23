// D-40-1, D-40-10 (Plan 40): a journey is derived output, never stored. Legs stay separate bookings; this joins
// consecutive legs of one ticket by rule (docs plan 40 §3.2) and is computed fresh from a trip's bookings.

import { wallClockMinutes, wallClockToUtcMinutes } from '../utils/wallClock.js';

const JOURNEY_TYPES = new Set(['flight', 'train', 'bus', 'ferry']);
const MAX_CONNECTION_MINUTES = 24 * 60;
const STANDALONE_CODE = /\b[A-Z]{3}\b/;

function clean(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

// A flight's airport: the provider payload's IATA code, else the first standalone three-capital word of the stored string.
export function airportCode(booking, side) {
  const payloadSide = side === 'origin' ? 'departure' : 'arrival';
  const fromPayload = booking.detailsJson?.providerPayload?.[payloadSide]?.airport?.iata;
  if (typeof fromPayload === 'string' && /^[A-Za-z]{3}$/.test(fromPayload.trim())) return fromPayload.trim().toUpperCase();
  const text = typeof booking[side] === 'string' ? booking[side] : '';
  return STANDALONE_CODE.exec(text)?.[0] ?? '';
}

// Other types: station, then city, then the stored string. Each tier decides only when both sides hold it.
function placesMatch(earlier, later) {
  if (earlier.type === 'flight') {
    const from = airportCode(earlier, 'destination');
    const to = airportCode(later, 'origin');
    return Boolean(from) && from === to;
  }
  const e = earlier.detailsJson || {};
  const l = later.detailsJson || {};
  const tiers = [
    [clean(e.destinationStation), clean(l.originStation)],
    [clean(e.destinationCity), clean(l.originCity)],
    [clean(earlier.destination), clean(later.origin)],
  ];
  const decisive = tiers.find(([a, b]) => a && b);
  return Boolean(decisive) && decisive[0] === decisive[1];
}

function continues(earlier, later) {
  if (earlier.type !== later.type) return false;
  const ref = clean(earlier.confirmationRef);
  if (!ref || ref !== clean(later.confirmationRef)) return false;
  if (!placesMatch(earlier, later)) return false;
  const arrives = wallClockMinutes(earlier.endDatetime);
  const departs = wallClockMinutes(later.startDatetime);
  if (arrives === null || departs === null) return false;
  const gap = departs - arrives;
  return gap >= 0 && gap <= MAX_CONNECTION_MINUTES;
}

function legMinutes(leg) {
  const start = wallClockToUtcMinutes(leg.startDatetime, leg.originTz);
  const end = wallClockToUtcMinutes(leg.endDatetime, leg.destinationTz);
  if (start === null || end === null || end < start) return null;
  return end - start;
}

function buildJourney(chain) {
  const first = chain[0];
  const last = chain[chain.length - 1];
  const start = wallClockToUtcMinutes(first.startDatetime, first.originTz);
  const end = wallClockToUtcMinutes(last.endDatetime, last.destinationTz);
  return {
    id: first.id,
    type: first.type,
    legIds: chain.map((leg) => leg.id),
    origin: first.origin ?? null,
    destination: last.destination ?? null,
    departsAt: first.startDatetime ?? null,
    arrivesAt: last.endDatetime ?? null,
    minutes: start === null || end === null || end < start ? null : end - start,
    legs: chain.map((leg) => ({ id: leg.id, minutes: legMinutes(leg) })),
    layovers: chain.slice(1).map((leg, i) => ({
      place: chain[i].destination ?? null,
      minutes: wallClockMinutes(leg.startDatetime) - wallClockMinutes(chain[i].endDatetime),
    })),
  };
}

/**
 * The journeys as chains of the bookings themselves, each in travel order. deriveJourneys serializes these; the
 * day-geography ladder reads them directly because it needs a last leg's own details (D-40-27).
 */
export function chainJourneyLegs(bookings) {
  const legs = (bookings || [])
    .filter((b) => JOURNEY_TYPES.has(b?.type))
    .map((booking, position) => ({ booking, position, departs: wallClockMinutes(booking.startDatetime) }))
    .sort((a, b) => {
      if (a.departs === null && b.departs === null) return a.position - b.position;
      if (a.departs === null) return 1;
      if (b.departs === null) return -1;
      return a.departs - b.departs || a.position - b.position;
    })
    .map((entry) => entry.booking);

  const chains = [];
  for (const leg of legs) {
    // Of the chains this leg can continue, the one that arrived latest (the nearest connection) takes it.
    let best = null;
    let bestArrival = -Infinity;
    for (const chain of chains) {
      const tail = chain[chain.length - 1];
      if (!continues(tail, leg)) continue;
      const arrival = wallClockMinutes(tail.endDatetime);
      if (arrival > bestArrival) {
        best = chain;
        bestArrival = arrival;
      }
    }
    if (best) best.push(leg);
    else chains.push([leg]);
  }
  return chains;
}

/**
 * Joins a trip's flight/train/bus/ferry bookings into journeys. Every such booking lands in exactly one journey;
 * hotels and other bookings are ignored. Journeys come out ordered by their first leg's departure.
 */
export function deriveJourneys(bookings) {
  return chainJourneyLegs(bookings).map(buildJourney);
}
