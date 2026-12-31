// Saving an import into a trip that already holds things (Plan 47 W5): a whole plan, or bookings alone.
//
// It only adds. What the trip holds already is left out (D-47-30, planInTripRules.js), and an existing row changes nothing but
// its place in its day's order, with one exception that is older than this: an `other` booking takes over a stop of the
// same name on its day (F-47-56, findMatchingStopForBooking). No model is called.
import { getDb } from '../db/database.js';
import { scopesMatch } from '../utils/geoIdentity.js';
import { isRealDate } from '../utils/wallClock.js';
import { writeBookingRow } from './bookings.js';
import { heldBooking, heldPlace, heldUndated, keepsTown, mergeDay } from './planInTripRules.js';
import { addDays, layBooking, orderDay, placeSearches } from './planRules.js';
import {
  assertTripDates, bad, dryRun, isObject, lookUpPlan, markSaved, ownPlan, readDocumentsOf, reviewedBookings, reviewedDays,
  reviewedDestinations, reviewedUndated, savedTripOf, writePlanStops, writeUndated,
} from './planSave.js';
import { readTripState } from './planTripState.js';
import { reorderStops } from './stops.js';
import { getDayGeo, updateTrip, writeDayCityOverride } from './trips.js';

const tripChanged = (trip) => Object.assign(new Error('Your trip changed while this was open. Look again, then add it.'), { status: 409, code: 'trip_changed', trip });

function currentState(userId, tripId, basis) {
  const state = readTripState(userId, tripId);
  if (state.basis !== basis) throw tripChanged(state);
  return state;
}

// D-47-32 (Plan 47): the trip's dates change only when the person asked for it, only with the save, and only to make it longer.
function reviewedDates(value, state) {
  if (value === null || value === undefined) return null;
  if (!isObject(value)) throw bad('dates must hold a startDate and an endDate');
  const { startDate, endDate } = value;
  assertTripDates(startDate, endDate);
  if (startDate > state.startDate || endDate < state.endDate) throw bad('An import can make a trip longer, never shorter.');
  return startDate === state.startDate && endDate === state.endDate ? null : { startDate, endDate };
}

// What is added, on dates, once everything the trip holds is out of it. A place its own day holds stays in `rowsOf` as the
// trip's stop it stands for, because the places after it follow it (mergeDay).
function whatIsAdded(row, body, state) {
  const startDate = body?.startDate || '';
  if (startDate && !isRealDate(startDate)) throw bad('startDate must be a date');
  const seenRefs = new Set();
  const days = reviewedDays(body?.days, seenRefs);
  const undated = reviewedUndated(body?.undated, seenRefs);
  if (days.length > 0 && !startDate) throw bad('A plan with days needs the date of its first day.');

  const dates = reviewedDates(body?.dates, state);
  const { startDate: from, endDate: to } = dates ?? state;
  const rowsOf = new Map();
  const onDays = days.map(({ day, night, places }) => {
    const date = addDays(startDate, day - 1);
    const rows = places
      .map((place) => ({ place, held: place.addAnyway ? null : heldPlace(state.days, date, place) }))
      .filter(({ held }) => !held || held.date === date)
      .map(({ place, held }) => ({ ...place, stopId: held?.stopId ?? null }));
    const added = rows.filter((place) => !place.stopId);
    if (added.length > 0 && (date < from || date > to)) throw bad(`"${added[0].title}" is on a day outside the trip.`);
    rowsOf.set(date, rows);
    return { day, date, night, places: added };
  });

  return {
    dates,
    destinations: [...reviewedDestinations(body.destinations), ...state.days.filter((d) => d.city)],
    startDate,
    rowsOf,
    days: onDays.filter(({ date }) => date >= from && date <= to),
    undated: undated.filter((place) => place.addAnyway || !heldUndated(state, place)),
    bookings: reviewedBookings(body.bookings, row)
      .filter((booking) => booking.addAnyway || !heldBooking(state.bookings, booking, startDate).reason)
      .map((booking) => layBooking(booking, startDate)),
  };
}

const sameTown = (geo, town) => scopesMatch(geo.city, town.city) && Boolean(geo.countryCode || !town.countryCode);

// Each day's town, by the precedence of deriveDayGeo, which is untouched. A day the person, a hotel or a landing gave a town
// keeps it, also when a pasted hotel for the same night would take over. Any other day gets the town the plan sleeps in, as
// New Trip writes it (F-47-25). F-47-54 (Plan 47): a town written on one day carries on to the days after it, so a later day
// the plan does not mention, with stops of its own, is given back the town it had. An empty one follows, as when a town is
// set by hand. Bookings alone name no towns, so there each booking decides as one entered by hand does.
function writeTowns(state, plan, dayRows) {
  if (plan.days.length === 0) return;
  const before = new Map(state.days.map((day) => [day.date, day]));
  const planned = new Map(plan.days.map((day) => [day.date, day]));
  for (const { id, date } of dayRows) {
    const was = before.get(date);
    const geo = getDayGeo(id);
    if (keepsTown(was)) {
      if (!sameTown(geo, was)) writeDayCityOverride(state.tripId, date, was);
    } else if (planned.has(date)) {
      const { night } = planned.get(date);
      if (night && geo.citySource !== 'hotel' && !sameTown(geo, night)) writeDayCityOverride(state.tripId, date, night);
    } else if (was?.city && was.stops.length > 0 && geo.citySource === 'previous' && !sameTown(geo, was)) {
      writeDayCityOverride(state.tripId, date, was);
    }
  }
}

const dayRowsOf = (tripId) => getDb().prepare('SELECT * FROM days WHERE trip_id = ? ORDER BY date').all(tripId);

// Everything but the stops. Runs twice, as savePlan's does: once in a dry run, once for good.
function writeFrame(userId, state, plan, searches) {
  const { tripId } = state;
  if (plan.dates) updateTrip(userId, tripId, plan.dates, { prewarmDiscovery: false });
  const bookingRows = plan.bookings.map((booking) => writeBookingRow(tripId, booking));
  const dayRows = dayRowsOf(tripId);
  writeTowns(state, plan, dayRows);
  const saved = writeUndated(userId, tripId, plan.undated, searches);
  return { tripId, bookingRows, dayRows: dayRowsOf(tripId), saved };
}

// D-47-32 (Plan 47): each day that got something, in its new order. A day that got nothing is not touched.
function writeDayOrders(userId, state, plan, { stops, rowsOn }, dayRows) {
  const stopOf = new Map(stops.map((stop) => [stop.ref, stop.stopId]));
  const ownStops = new Map(state.days.map((day) => [day.date, day.stops]));
  for (const { id, date } of dayRows) {
    const places = plan.rowsOf.get(date) ?? [];
    const own = ownStops.get(date) ?? [];
    const placeOf = new Map(places.map((place) => [place.ref, place]));
    const timeOf = new Map(own.map((stop) => [stop.id, stop.time ?? '']));
    const rows = mergeDay(own, places).map(({ stopId, ref }) => (
      stopId ? { id: stopId, time: timeOf.get(stopId), city: '' } : { id: stopOf.get(ref), time: placeOf.get(ref).time, city: placeOf.get(ref).city }
    ));
    const known = new Set(rows.map((entry) => entry.id));
    const bookings = (rowsOn.get(date) ?? []).filter((booking) => !known.has(booking.id));
    if (rows.length > own.length || bookings.length > 0) reorderStops(userId, id, orderDay(rows, bookings));
  }
}

/**
 * Adds a reviewed import to the trip it was read for, all or nothing.
 * body: {
 *   basis,                                    of the trip the review was made against (readTripState)
 *   startDate,                                the date the plan's day 1 falls on; not needed for bookings alone
 *   dates: { startDate, endDate } | null,     new dates for the trip, only ever longer
 *   destinations, bookings, days, undated,    as savePlan takes them
 * }
 * A booking or a place the trip already holds is left out here too, unless it carries `addAnyway: true`. Every lookup comes
 * first: onProgress({ done, total }), and `signal` stops it between two of them with nothing written.
 * Throws 409 `trip_changed`, with the trip as it is now in `trip`, when it is no longer the one reviewed; asked before the
 * lookups and again inside the write.
 * Returns { tripId, alreadySaved, bookings, stops, saved, firstDate }: the lists as savePlan returns them, and the first day
 * that got a row, or null.
 */
export async function addPlanToTrip(userId, artifactId, body, { onProgress = () => {}, signal } = {}) {
  const { row, readFor } = ownPlan(userId, artifactId);
  if (!readFor) throw bad('This plan was not read for a trip. Add it from the trip itself.');
  const savedAs = savedTripOf(artifactId);
  if (savedAs) return { tripId: savedAs, alreadySaved: true };

  const { tripId } = readFor;
  const state = currentState(userId, tripId, body?.basis);
  const plan = whatIsAdded(row, body, state);
  if (plan.days.every((d) => d.places.length === 0) && plan.undated.length === 0 && plan.bookings.length === 0) throw bad('There is nothing left to add.');
  const dateOf = (day) => addDays(plan.startDate, day - 1);
  const searches = placeSearches({ trip: plan, bookings: plan.bookings, days: plan.days, undated: plan.undated });
  const dry = dryRun({ plan, searches, dateOf, existingTripId: tripId, writeFrame: () => writeFrame(userId, state, plan, searches) });
  const lookups = await lookUpPlan(userId, dry, { onProgress, signal });

  const result = getDb().transaction(() => {
    // Asked again here: a second request for the same upload can have finished its lookups first.
    const already = savedTripOf(artifactId);
    if (already) return { tripId: already, alreadySaved: true };
    // The trip's rows as they stand now: a stop moved by hand meanwhile keeps the order it was given.
    const now = currentState(userId, tripId, body.basis);

    const frame = writeFrame(userId, now, plan, searches);
    const written = writePlanStops(userId, { plan, frame, days: dry.days, ...lookups });
    writeDayOrders(userId, now, plan, written, frame.dayRows);
    markSaved(artifactId, tripId, written.bookings);

    const gotRows = [...written.rowsOn.keys(), ...plan.days.filter((d) => d.places.length > 0).map((d) => d.date)];
    const { stops, bookings } = written;
    return { tripId, alreadySaved: false, bookings, stops, saved: frame.saved, firstDate: gotRows.sort()[0] ?? null };
  })();

  if (!result.alreadySaved) {
    readDocumentsOf(plan.bookings);
    console.log('[plan] added to trip=%s bookings=%d stops=%d undated=%d', tripId, result.bookings.length, result.stops.length, result.saved.length);
  }
  return result;
}
