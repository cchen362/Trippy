// What a trip already holds of an import, and how a pasted day goes in among the day's own rows (Plan 47 W5).
//
// Pure: no database and no provider. The review works these out in the browser each time the traveller moves the plan, and
// the save works them out again, so both must agree: frontend/src/utils/planInTrip.js mirrors this file and its test holds
// the two equal. `days` and `bookings` are those of readTripState (planTripState.js).
import { canonicalGeoKey } from '../utils/geoIdentity.js';
import { normalizeName } from '../utils/placeNames.js';
import { addDays, layBooking } from './planRules.js';

const JOURNEY_TYPES = ['flight', 'train', 'bus', 'ferry'];

// D-47-30 (Plan 47): a town the person set, a hotel decides or a journey lands in stays, whatever the plan says of that night.
const KEPT_TOWN_SOURCES = ['override', 'hotel', 'transit'];
export const keepsTown = (day) => Boolean(day?.city) && KEPT_TOWN_SOURCES.includes(day.source);

// ---------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------

const namesOf = (place) => new Set([place.title, place.name].map(normalizeName).filter(Boolean));

/**
 * D-47-30 (Plan 47): the trip's own stop of the same name as a pasted place, as { date, stopId }, or null. Its own day is
 * looked at first, then any other (D-44-12). `date` is the pasted place's day, or '' for a place without one.
 */
export function heldPlace(days, date, place) {
  const names = namesOf(place);
  const holding = days
    .map((day) => ({ date: day.date, stopId: day.stops.find((stop) => names.has(normalizeName(stop.title)))?.id }))
    .filter(({ stopId }) => stopId);
  return holding.find((h) => h.date === date) ?? holding[0] ?? null;
}

/**
 * The same for a place without a day, which can also be saved already: { date, stopId }, { saved: true } or null. A place in a
 * town the trip does not hold is saved under that town (D-47-15), so there the person's own saves of that town count.
 */
export function heldUndated({ days, savedNames, savedElsewhere }, place) {
  const stop = heldPlace(days, '', place);
  if (stop) return stop;
  const names = namesOf(place);
  const town = canonicalGeoKey(place.city);
  const known = [...savedNames, ...savedElsewhere.filter((save) => save.town === town).flatMap((save) => save.names)];
  return known.some((name) => names.has(normalizeName(name))) ? { saved: true } : null;
}

const clockOf = (time) => (/^\d{2}:\d{2}/.test(time ?? '') ? time.slice(0, 5) : '');

// Where the day's journeys first bring the traveller to a town: Map(town → the journey's place in the day). A town an earlier
// journey of the day left from was there before, so the train back to it does not count.
function landingsOf(stops, ats) {
  const landings = new Map();
  const left = new Set();
  stops.forEach((stop, i) => {
    const [from, to] = [canonicalGeoKey(stop.from), canonicalGeoKey(stop.to)];
    if (from) left.add(from);
    if (to && !left.has(to) && !landings.has(to)) landings.set(to, ats[i]);
  });
  return landings;
}

/**
 * D-47-32 (Plan 47): one day's rows, the trip's stops and the pasted places together. Both lists keep their own order. A row
 * counts from the last time stated before it in its own list, and on a tie the trip's stop goes first.
 * D-47-33 (Plan 47): a place without a time, in the town a journey of the trip lands in that day, counts from that journey,
 * unless the plan states an earlier time after it.
 * stops: [{ id, time, from?, to? }], the last two for a journey's own stop, the towns it leaves and reaches.
 * places: [{ ref, time, city, stopId?, out? }]: `stopId` for a place the day already holds, whose row is the trip's own, so
 * the places after it follow it. `out` is a place that is shown and not added; it moves nothing.
 * Returns [{ stopId, refs }] and [{ ref }], `refs` being the places that stop stands for.
 */
export function mergeDay(stops, places) {
  let last = '';
  const later = (time) => (clockOf(time) > last ? clockOf(time) : last);
  const own = stops.map((stop) => {
    last = later(stop.time);
    return { at: last, side: 0, row: { stopId: stop.id, refs: [] } };
  });
  const rowOf = new Map(own.map((entry) => [entry.row.stopId, entry]));
  const landings = landingsOf(stops, own.map((entry) => entry.at));
  const stated = places.map(({ time, stopId, out }) => rowOf.get(stopId)?.at ?? (out ? '' : clockOf(time)));
  const landedAt = (city, i) => {
    const at = landings.get(canonicalGeoKey(city)) ?? '';
    return stated.slice(i + 1).some((time) => time && time < at) ? '' : at;
  };
  last = '';
  const added = [];
  for (const [i, { ref, time, city, stopId, out }] of places.entries()) {
    const twin = rowOf.get(stopId);
    if (twin) {
      twin.row.refs.push(ref);
      last = later(twin.at);
    } else {
      const at = later(clockOf(time) || landedAt(city, i));
      if (!out) last = at;
      added.push({ at, side: 1, row: { ref } });
    }
  }
  return [...own, ...added]
    .map((entry, order) => ({ ...entry, order }))
    .sort((a, b) => a.at.localeCompare(b.at) || a.side - b.side || a.order - b.order)
    .map(({ row }) => row);
}

// ---------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------

const dateOf = (iso) => (iso ? iso.slice(0, 10) : '');
const refOf = (booking) => (booking.confirmationRef ?? '').replace(/\s+/g, '').toUpperCase();
const differ = (a, b) => Boolean(a && b && a !== b);

function endKeys(booking, side) {
  const d = booking.detailsJson ?? {};
  return [d[`${side}Station`], d[`${side}City`], booking[side]].map(canonicalGeoKey).filter(Boolean);
}

// "LIS", "LIS - Lisbon", "Lisbon (LIS)" or "Lisbon LIS", and never the first word of "NEW YORK".
const AIRPORT_CODE = /^([A-Z]{3})\s*(?:$|[-–])|\(([A-Z]{3})\)|\s([A-Z]{3})$/;
const airportOf = (text) => AIRPORT_CODE.exec((text ?? '').trim())?.slice(1).find(Boolean);

// true, false, or null when one of the two does not say. Airports decide by their code; everything else by any name of the
// place both use, because one booking prints the station and the other only the city.
function sameEnd(a, b, side) {
  if (a.type === 'flight') {
    const [codeA, codeB] = [airportOf(a[side]), airportOf(b[side])];
    if (codeA && codeB) return codeA === codeB;
  }
  const [keysA, keysB] = [endKeys(a, side), endKeys(b, side)];
  if (keysA.length === 0 || keysB.length === 0) return null;
  return keysA.some((key) => keysB.includes(key));
}

function sameRoute(a, b) {
  const ends = [sameEnd(a, b, 'origin'), sameEnd(a, b, 'destination')];
  if (ends.includes(false)) return false;
  return ends.includes(null) ? null : true;
}

function otherService(a, b) {
  const [da, db] = [a.detailsJson ?? {}, b.detailsJson ?? {}];
  const number = (d) => String(d.flightNumber ?? d.trainNumber ?? '').replace(/\s+/g, '').replace(/^0+/, '').toUpperCase();
  return differ(number(da), number(db)) || differ(da.carrierCode, db.carrierCode);
}

const sameTitle = (a, b) => normalizeName(a.title) !== '' && normalizeName(a.title) === normalizeName(b.title);

function nightsOverlap(a, b) {
  const span = ({ startDatetime, endDatetime }) => {
    const from = dateOf(startDatetime);
    return { from, to: dateOf(endDatetime) > from ? dateOf(endDatetime) : from && addDays(from, 1) };
  };
  const [x, y] = [span(a), span(b)];
  return Boolean(x.from && y.from) && x.from < y.to && y.from < x.to;
}

// Two legs of one ticket share a reference and often a day, so a reference on the same day is the same booking only when
// nothing shows it to be another: another route, or for a ticket of another kind another title at another time.
function sameUnderReference(a, b) {
  if (JOURNEY_TYPES.includes(a.type)) return sameRoute(a, b) !== false;
  return a.type !== 'other' || sameTitle(a, b) || a.startDatetime === b.startDatetime;
}

function reasonHeld(pasted, on, held) {
  const sameDate = on !== '' && on === dateOf(held.startDatetime);
  const isStay = pasted.type === 'hotel';
  const [refA, refB] = [refOf(pasted), refOf(held)];
  // A booking the plan gives no time is stored without a date, so there its title is what can be compared.
  if (!pasted.startDatetime && !held.startDatetime) {
    if (!sameTitle(pasted, held) || differ(refA, refB)) return null;
    return refA && refB ? 'reference' : 'title';
  }
  if (refA && refA === refB) {
    if (sameDate && sameUnderReference(pasted, held)) return 'reference';
    if (isStay && !sameDate && (sameTitle(pasted, held) || nightsOverlap(pasted, held))) return 'other_dates';
  }
  if (isStay) return sameTitle(pasted, held) && nightsOverlap(pasted, held) && !differ(refA, refB) ? 'stay' : null;
  if (pasted.type === 'other') return sameDate && sameTitle(pasted, held) ? 'title' : null;
  return sameDate && sameRoute(pasted, held) === true && !differ(refA, refB) && !otherService(pasted, held) ? 'route' : null;
}

const REASONS = ['reference', 'other_dates', 'route', 'stay', 'title'];

/**
 * D-47-30 (Plan 47): what the trip already has of a pasted booking, once the plan's first day is `startDate`.
 * Returns { reason, booking, beside }. `reason` is why it is left out, or null: 'reference', 'other_dates' (the hotel is
 * there under the same reference with other dates), 'route', 'stay', 'title', or 'other_hotel' (a stay worked out from the
 * plan, on nights the trip has a hotel for). `booking` is the trip's own one meant by it. `beside` is a hotel the trip has
 * for the same nights as a stay that is added all the same, or null.
 */
export function heldBooking(bookings, pasted, startDate) {
  const laid = layBooking(pasted, startDate);
  const day = pasted.plan?.startDay;
  const on = dateOf(laid.startDatetime) || (startDate && day ? addDays(startDate, day - 1) : '');
  const sameType = bookings.filter((b) => b.type === pasted.type);
  const found = sameType.map((booking) => ({ booking, reason: reasonHeld(laid, on, booking) })).filter(({ reason }) => reason)
    .sort((a, b) => REASONS.indexOf(a.reason) - REASONS.indexOf(b.reason))[0];
  if (found) return { ...found, beside: null };
  const other = pasted.type === 'hotel' ? sameType.find((b) => nightsOverlap(laid, b)) ?? null : null;
  if (other && pasted.plan?.assumed) return { reason: 'other_hotel', booking: other, beside: null };
  return { reason: null, booking: null, beside: other };
}
