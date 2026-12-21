import { namedDetailsOf } from '../../utils/bookingDetails.js';
import {
  dayOffset, formatDuration, formatWeekdayLong, hasClockTime, legDesignator, legRoute, placeCity,
  resolvedAirlineName, terminalShort,
} from '../logistics/bookingDisplay.js';

// How a journey (connecting legs worked out by rule, Plan 40 D-40-1) reads in the Plan tab: one text
// row where it leaves, an arrival line where it lands, a transit line on any day it is in the air
// between. Everything here is a pure function of the trip's days, bookings and journeys.

const NUMBER_WORDS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const PLURAL = { flight: 'flights', train: 'trains', bus: 'buses', ferry: 'ferries' };
const EYEBROW_LABEL = { train: 'Train', bus: 'Bus', ferry: 'Ferry' };

const clockOf = (iso) => (hasClockTime(iso) ? iso.slice(11, 16) : '');
const dateOf = (iso) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : '');

function wordFor(count, capital = false) {
  const word = NUMBER_WORDS[count] || String(count);
  return capital ? word : word.toLowerCase();
}

function joinAnd(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

// D-40-11, D-40-14, D-40-2: which stop hosts each journey's row, which stops fold into it, and which
// days carry an arrival or transit line. A journey with a missing leg booking is left alone, so a stale
// journey list never hides a stop (the same rule sectionEntries.js holds in Logistics).
export function planTimeline({ days = [], bookings = [], journeys = [] }) {
  const bookingsById = new Map(bookings.map((booking) => [booking.id, booking]));
  const stopOfBooking = new Map();
  for (const day of days) {
    for (const stop of day.stops || []) {
      if (stop.bookingId != null && !stopOfBooking.has(stop.bookingId)) stopOfBooking.set(stop.bookingId, { stop, day });
    }
  }
  const plan = new Map(days.map((day) => [day.id, { rows: new Map(), folded: new Set(), lines: [] }]));

  for (const journey of journeys) {
    const legs = journey.legIds.map((id) => bookingsById.get(id));
    if (legs.length === 0 || !legs.every(Boolean)) continue;
    const held = journey.legIds.map((id) => stopOfBooking.get(id)).filter(Boolean);
    if (held.length === 0) continue;
    const [host, ...others] = held;
    // D-40-31 (Plan 40 W4): Navigate on a journey row goes to where it lands, as a single leg's row does.
    plan.get(host.day.id).rows.set(host.stop.id, { journey, legs, landingStop: held[held.length - 1].stop });
    for (const other of others) plan.get(other.day.id).folded.add(other.stop.id);

    const rowDate = host.day.date;
    const arrivalDate = dateOf(journey.arrivesAt);
    if (!arrivalDate || !rowDate || arrivalDate <= rowDate) continue;
    for (const day of days) {
      if (day.date > rowDate && day.date < arrivalDate) plan.get(day.id).lines.push({ kind: 'transit', journey, legs, date: day.date });
      else if (day.date === arrivalDate) {
        plan.get(day.id).lines.push({ kind: 'arrival', journey, legs, time: clockOf(journey.arrivesAt) || null });
      }
    }
  }
  return plan;
}

// The render sequence of one day: transit lines first, an untimed arrival next, then each timed
// arrival before the first stop that comes later in the day (stops with no time are skipped).
export function placeLines(stops, lines = []) {
  const out = [];
  const timedArrivals = lines
    .filter((line) => line.kind === 'arrival' && line.time)
    .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  for (const line of lines) if (line.kind === 'transit') out.push({ kind: 'line', line });
  for (const line of lines) if (line.kind === 'arrival' && !line.time) out.push({ kind: 'line', line });
  for (const stop of stops) {
    if (stop.time) {
      while (timedArrivals.length > 0 && timedArrivals[0].time < stop.time) out.push({ kind: 'line', line: timedArrivals.shift() });
    }
    out.push({ kind: 'stop', stop });
  }
  for (const line of timedArrivals) out.push({ kind: 'line', line });
  return out;
}

// reorderStops wants every stop of the day exactly once, so a folded leg's stop goes back at the
// index it held, and keeps its place in map and Today order.
export function withFolded(visibleIds, dayStops, folded) {
  const result = [...visibleIds];
  dayStops.forEach((stop, index) => {
    if (folded.has(stop.id)) result.splice(Math.min(index, result.length), 0, stop.id);
  });
  return result;
}

function cityOf(journey, side, legs) {
  const leg = side === 'origin' ? legs[0] : legs[legs.length - 1];
  if (journey.type !== 'flight') {
    const held = leg?.detailsJson?.[side === 'origin' ? 'originCity' : 'destinationCity'];
    if (typeof held === 'string' && held.trim()) return held.trim();
  }
  return placeCity(side === 'origin' ? journey.origin : journey.destination);
}

function designators(legs) {
  return legs.map(legDesignator).filter(Boolean).join(' + ');
}

function layoverClause(layovers) {
  if (!layovers || layovers.length === 0) return '';
  const stops = layovers.map((layover) => ({ city: placeCity(layover.place), duration: formatDuration(layover.minutes) }));
  if (stops.length === 1) {
    const { city, duration } = stops[0];
    return `${wordFor(1, true)} stop${city ? ` in ${city}` : ''}${duration ? `, ${duration}` : ''}.`;
  }
  const parts = stops.map(({ city, duration }) => [city, duration].filter(Boolean).join(' ')).filter(Boolean);
  return `${wordFor(stops.length, true)} stops${parts.length ? `: ${parts.join(', ')}` : ''}.`;
}

function distinctNamed(legs, key) {
  const values = legs.map((leg) => namedDetailsOf(leg.type, leg.detailsJson)[key]).filter(Boolean);
  return [...new Set(values)].join(', ');
}

// D-40-26: one seat shared by every leg reads "Seat 23K"; one per leg that differ reads "Seats 12K, 10F";
// held on only some legs, each is named with its own leg and none stands for the whole journey.
// D-40-32 (Plan 40 W4): a seat held on only some legs is named with its leg ("Seat 12K on EK 010").
function seatsText(legs) {
  const seats = legs.map((leg) => namedDetailsOf(leg.type, leg.detailsJson).seat || '');
  const held = seats.filter(Boolean);
  if (held.length === 0) return '';
  if (held.length === legs.length) {
    const distinct = [...new Set(held)];
    return distinct.length === 1 ? `Seat ${distinct[0]}` : `Seats ${held.join(', ')}`;
  }
  return legs.flatMap((leg, i) => (seats[i] ? [`Seat ${seats[i]} on ${legDesignator(leg)}`] : [])).join(', ');
}

export function journeyRowText(journey, legs) {
  const first = legs[0];
  const flight = journey.type === 'flight';
  const airline = flight ? resolvedAirlineName(first) : EYEBROW_LABEL[journey.type] || '';
  const eyebrow = [airline, designators(legs)].filter(Boolean);

  const from = cityOf(journey, 'origin', legs);
  const to = cityOf(journey, 'destination', legs);
  const title = from && to ? `${from} to ${to}` : (first.title || '');

  const arrivalClock = clockOf(journey.arrivesAt);
  let lands = '';
  if (arrivalClock) {
    const offset = dayOffset(journey.departsAt, journey.arrivesAt);
    lands = offset ? `Lands ${arrivalClock} on ${formatWeekdayLong(journey.arrivesAt)}.` : `Lands ${arrivalClock}.`;
  }
  const body = [lands, layoverClause(journey.layovers)].filter(Boolean).join(' ');

  const named = namedDetailsOf(first.type, first.detailsJson);
  const meta = flight
    ? [terminalShort(first.terminalOrStation), distinctNamed(legs, 'cabin'), seatsText(legs)]
    : [
      first.terminalOrStation || '',
      distinctNamed(legs, 'seatClass'),
      legs.length === 1 && named.coach ? `Coach ${named.coach}` : '',
      seatsText(legs),
    ];

  const layoverLines = (journey.layovers || []).map((layover) => {
    const city = placeCity(layover.place);
    const duration = formatDuration(layover.minutes);
    return { text: duration ? `${duration} in ${city || layover.place || 'transit'}` : `Stop in ${city || layover.place || 'transit'}` };
  });

  return {
    time: clockOf(journey.departsAt),
    eyebrow,
    title,
    body,
    meta: meta.filter(Boolean),
    legLines: legs.map((leg) => {
      const route = legRoute(leg);
      return { designator: legDesignator(leg), route: route.text, offset: route.offset };
    }),
    layovers: layoverLines,
  };
}

export function arrivalLineText(journey, legs) {
  const last = legs[legs.length - 1];
  const origin = cityOf(journey, 'origin', legs);
  const via = (journey.layovers || []).map((layover) => placeCity(layover.place)).filter(Boolean);
  let body = '';
  if (origin) body = via.length ? `From ${origin}, by way of ${joinAnd(via)}.` : `From ${origin}.`;
  const arrivalTerminal = journey.type === 'flight' ? namedDetailsOf(last.type, last.detailsJson).arrivalTerminal : '';
  return {
    time: clockOf(journey.arrivesAt),
    eyebrow: ['Arrive', legDesignator(last)].filter(Boolean),
    title: cityOf(journey, 'destination', legs),
    body,
    meta: arrivalTerminal ? [terminalShort(arrivalTerminal)] : [],
  };
}

export function transitLineText(journey, legs, dayDate) {
  const clock = clockOf(journey.arrivesAt);
  let body = '';
  if (clock) {
    body = dayOffset(dayDate, journey.arrivesAt) === '+1'
      ? `Lands ${clock} tomorrow.`
      : `Lands ${clock} on ${formatWeekdayLong(journey.arrivesAt)}.`;
  }
  const to = cityOf(journey, 'destination', legs);
  return {
    time: 'All day',
    eyebrow: ['In transit', designators(legs)].filter(Boolean),
    title: to ? `On the way to ${to}` : 'On the way',
    body,
    meta: [],
  };
}

// Plan 41 W2 (D-41-3, §3.3): the words Today uses while a journey is under way. They sit beside Plan's
// own so the two screens cannot drift: the same designators, city names and terminal wording.
const MODE_PHASE_LABEL = { flight: 'In the air', train: 'On the train', bus: 'On the bus', ferry: 'On the ferry' };

// The city a leg starts from or arrives at; a train, bus or ferry prefers the city its booking holds.
export function legPlaceCity(leg, side) {
  if (leg.type !== 'flight') {
    const held = leg.detailsJson?.[side === 'origin' ? 'originCity' : 'destinationCity'];
    if (typeof held === 'string' && held.trim()) return held.trim();
  }
  return placeCity(side === 'origin' ? leg.origin : leg.destination);
}

// What the traveller needs from the leg in front of them (§3.3 "Seat and terminal follow the leg"). A
// flight that holds no departure terminal takes the arrival terminal of the leg before it: a
// connection leaves from where the last one landed. Nothing held means nothing shown (D-40-5).
export function focusLegMeta(journey, legs, legIndex) {
  const leg = legs[legIndex];
  const named = namedDetailsOf(leg.type, leg.detailsJson);
  if (journey.type === 'flight') {
    const previous = legIndex > 0 ? namedDetailsOf(legs[legIndex - 1].type, legs[legIndex - 1].detailsJson) : {};
    const terminal = leg.terminalOrStation || previous.arrivalTerminal || '';
    return [terminalShort(terminal), named.cabin || '', named.seat ? `Seat ${named.seat}` : ''].filter(Boolean);
  }
  return [
    leg.terminalOrStation || '',
    named.seatClass || '',
    named.coach ? `Coach ${named.coach}` : '',
    named.seat ? `Seat ${named.seat}` : '',
  ].filter(Boolean);
}

function landsClause(clock, zoneLabel) {
  return clock ? `Lands ${clock}${zoneLabel ? ` ${zoneLabel}` : ''}.` : '';
}

// The sentence about the stop after leg `legIndex`: "Then 2h 10m in Dubai before EK 007."
function thenClause(journey, legs, legIndex) {
  const next = legs[legIndex + 1];
  if (!next) return '';
  const layover = (journey.layovers || [])[legIndex];
  const city = placeCity(layover?.place) || legPlaceCity(legs[legIndex], 'destination');
  const duration = formatDuration(layover?.minutes);
  const where = city ? ` in ${city}` : '';
  return `Then ${duration ? `${duration}${where}` : `a stop${where}`} before ${legDesignator(next)}.`;
}

// Between a leg's departure and its arrival: "In the air · EK 355 / On the way to Dubai".
export function onTheWayText(journey, legs, legIndex, { zoneLabel = '' } = {}) {
  const leg = legs[legIndex];
  const to = legPlaceCity(leg, 'destination');
  const seat = namedDetailsOf(leg.type, leg.detailsJson).seat;
  return {
    time: '',
    eyebrow: [MODE_PHASE_LABEL[journey.type] || 'On the way', legDesignator(leg)].filter(Boolean),
    title: to ? `On the way to ${to}` : 'On the way',
    body: [landsClause(clockOf(leg.endDatetime), zoneLabel), thenClause(journey, legs, legIndex)].filter(Boolean).join(' '),
    meta: seat ? [`Seat ${seat}`] : [],
  };
}

// After one leg arrives and before the next leaves: "In Dubai · 2h 10m / EK 007 to London".
export function betweenLegsText(journey, legs, nextIndex, { zoneLabel = '' } = {}) {
  const next = legs[nextIndex];
  const layover = (journey.layovers || [])[nextIndex - 1];
  const city = placeCity(layover?.place) || legPlaceCity(legs[nextIndex - 1], 'destination');
  const to = legPlaceCity(next, 'destination');
  const designator = legDesignator(next);
  return {
    time: clockOf(next.startDatetime),
    eyebrow: [city ? `In ${city}` : 'Between legs', formatDuration(layover?.minutes)].filter(Boolean),
    title: to ? `${designator} to ${to}` : designator,
    body: [landsClause(clockOf(next.endDatetime), zoneLabel), thenClause(journey, legs, nextIndex)].filter(Boolean).join(' '),
    meta: focusLegMeta(journey, legs, nextIndex),
  };
}

// Before the first leg leaves: Plan's own row, with the terminal, cabin and seat of the first leg only.
export function beforeDepartureText(journey, legs) {
  const { time, eyebrow, title, body } = journeyRowText(journey, legs);
  return { time, eyebrow, title, body, meta: focusLegMeta(journey, legs, 0) };
}

// D-40-14: one Remove hides every leg of the journey, and the sentence says so.
export function removeConfirmText(legs) {
  if (legs.length <= 1) return 'Hides it from the plan. The booking stays in Logistics.';
  const nouns = PLURAL[legs[0].type] || 'bookings';
  const names = joinAnd(legs.map(legDesignator));
  const count = legs.length === 2 ? 'both' : `all ${wordFor(legs.length)}`;
  return `Hides ${count} ${nouns}, ${names}, from the plan. The bookings stay in Logistics.`;
}
