// What saving a reviewed plan takes, whether it becomes a trip (planImport.js) or goes into one (planIntoTrip.js): the
// checks on what the client sends back, the dry run, the lookups, and the rows both write (Plan 47).
import { getDb } from '../db/database.js';
import { isRealDate } from '../utils/wallClock.js';
import { DISCOVERY_CATEGORIES } from './claude.js';
import { kickDocumentReads } from './documentFacts.js';
import { artifactFileKey, importFileRowsOf } from './documents.js';
import { assertArtifactAccess, normalizeExtractedBooking } from './importer.js';
import { PLAN_RULES, judgeOperations, resolveOperations, writeOperations } from './itineraryOps.js';
import { addDays } from './planRules.js';
import { savePastedPlaces } from './savedPlaces.js';
import { resolveBookingStopData, writeBookingStop } from './stops.js';
import { getDayGeo } from './trips.js';

const MAX_TRIP_DAYS = 366;
const MAX_PLAN_BOOKINGS = 60;
const CLOCK_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const bad = (message) => Object.assign(new Error(message), { status: 400 });
export const cancelled = () => Object.assign(new Error('Stopped before anything was saved'), { code: 'cancelled', status: 499 });
export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const text = (value) => (typeof value === 'string' ? value.trim() : '');

// ---------------------------------------------------------------------------
// The upload, and the reviewed plan as the client sends it back
// ---------------------------------------------------------------------------

/**
 * The stored upload of a plan, as { row, readFor }. `readFor` is the trip it was read for, as tripContextOf gives it, or null
 * for one that becomes a trip of its own.
 */
export function ownPlan(userId, artifactId) {
  const row = assertArtifactAccess(userId, artifactId);
  const plan = JSON.parse(row.extracted_json ?? '{}').plan;
  // A collaborator can open the upload of a shared trip, but only the person who pasted a plan can save it.
  if (row.user_id !== userId || !plan) throw Object.assign(new Error('Plan not found'), { status: 404 });
  return { row, readFor: plan.readFor ?? null };
}

export function assertTripDates(startDate, endDate) {
  if (!isRealDate(startDate) || !isRealDate(endDate) || endDate < startDate) throw bad('The trip needs a start date and an end date, in order.');
  if (endDate >= addDays(startDate, MAX_TRIP_DAYS)) throw bad(`A trip can hold at most ${MAX_TRIP_DAYS} days.`);
}

// One place, on a day or on none; `where` is how a refusal names that. seenRefs holds the refs of the whole plan.
function reviewedPlace(place, where, seenRefs) {
  const title = text(place.title) || text(place.name);
  if (!title) throw bad(`A place ${where} has no name.`);
  const ref = text(place.ref);
  if (!ref || seenRefs.has(ref)) throw bad(`"${title}" ${where} needs a ref of its own.`);
  seenRefs.add(ref);
  if (text(place.time) && !CLOCK_RE.test(text(place.time))) throw bad(`"${title}" ${where} has a time that is not a clock time.`);
  return {
    ref,
    title,
    name: text(place.name) || title,
    type: place.type,
    time: text(place.time),
    note: text(place.note),
    city: text(place.city),
    category: place.category,
    photoQuery: text(place.photoQuery),
    addAnyway: place.addAnyway === true,
  };
}

const ISSUE_TEXT = {
  too_long: 'has a name or a note that is too long',
  invalid_type: 'has no usable type',
};

export function reviewedUndated(value, seenRefs) {
  if (!Array.isArray(value) || !value.every(isObject)) throw bad('undated must be a list');
  const { limits } = PLAN_RULES;
  if (value.length > limits.maxOperations) throw bad(`A plan can hold at most ${limits.maxOperations} places without a day.`);
  return value.map((entry) => {
    const place = reviewedPlace(entry, 'without a day', seenRefs);
    if (!DISCOVERY_CATEGORIES.includes(place.category)) throw bad(`"${place.title}" has no usable category.`);
    if (place.name.length > limits.locationQueryMax || place.title.length > limits.titleMax || place.note.length > limits.noteMax) {
      throw bad(`"${place.title.slice(0, 80)}" ${ISSUE_TEXT.too_long}.`);
    }
    return place;
  });
}

export function reviewedDays(value, seenRefs) {
  if (!Array.isArray(value) || !value.every(isObject)) throw bad('days must be a list');
  const seenDays = new Set();
  return value.map((entry) => {
    const day = entry.day;
    if (!Number.isInteger(day) || day < 1 || seenDays.has(day)) throw bad('Each day needs its own number, counted from 1.');
    seenDays.add(day);
    const night = isObject(entry.night) && text(entry.night.city)
      ? { city: text(entry.night.city), countryCode: text(entry.night.countryCode).toUpperCase() || null }
      : null;
    if (!Array.isArray(entry.places) || !entry.places.every(isObject)) throw bad(`Day ${day} needs a list of places.`);
    const places = entry.places.map((place) => reviewedPlace(place, `on day ${day}`, seenRefs));
    return { day, night, places };
  }).sort((a, b) => a.day - b.day);
}

// `kind`, `placeId` and `bounds` come with a destination the traveller picked in the review, as in the trip form.
export const reviewedDestinations = (value) => (Array.isArray(value) ? value : [])
  .filter((d) => isObject(d) && text(d.city))
  .map((d) => ({
    city: text(d.city),
    countryCode: text(d.countryCode).toUpperCase() || null,
    kind: text(d.kind) || null,
    placeId: text(d.placeId) || null,
    bounds: isObject(d.bounds) ? d.bounds : null,
  }));

/** The reviewed bookings, stamped with the upload `row` they came from (D-38-3). */
export function reviewedBookings(value, row) {
  if (!Array.isArray(value) || !value.every(isObject)) throw bad('bookings must be a list');
  if (value.length > MAX_PLAN_BOOKINGS) throw bad(`A plan can hold at most ${MAX_PLAN_BOOKINGS} bookings.`);
  const { fileCount } = getDb().prepare('SELECT COUNT(*) AS fileCount FROM import_artifact_files WHERE artifact_id = ?').get(row.id);
  const stamp = { artifactId: row.id, model: row.model || 'unknown', extractedAt: new Date().toISOString(), fileCount };
  const dayNumber = (day) => (Number.isInteger(day) && day >= 1 ? day : null);
  const clock = (time) => (CLOCK_RE.test(text(time)) ? text(time) : '');
  return value.map((raw) => {
    const plan = isObject(raw.plan) ? raw.plan : {};
    return {
      ...normalizeExtractedBooking(raw, stamp),
      plan: {
        startDay: dayNumber(plan.startDay),
        endDay: dayNumber(plan.endDay),
        startTime: clock(plan.startTime),
        endTime: clock(plan.endTime),
        assumed: plan.assumed === true,
      },
      addAnyway: raw.addAnyway === true,
    };
  });
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

/**
 * A day as the stop lookups take one, for a day that is not written yet, or whose town the save is about to change. `tripId`
 * is that of a trip that exists already, so that a photo it shows is not picked again.
 */
export const standInDay = ({ tripId = null, city, countryCode, date = null }) => ({ id: null, trip_id: tripId, date, city, city_country: countryCode });

export const searchInput = (search) => ({
  locationQuery: search.query,
  locationAliases: search.aliases,
  ...(search.city ? { locationCity: search.city } : {}),
  ...(search.country ? { locationCountry: search.country } : {}),
});

const stopOperations = (plan, searches, dayIdOf) => plan.days.flatMap(({ day, places }) => places.map((place) => ({
  action: 'add_stop',
  dayId: dayIdOf(day),
  ref: place.ref,
  stop: {
    title: place.title,
    type: place.type,
    time: place.time || null,
    note: place.note || null,
    ...(place.photoQuery ? { photoQuery: place.photoQuery } : {}),
    ...searchInput(searches.get(place.ref)),
  },
})));

function assertPlacesFit(operations, validation) {
  if (validation.ok) return;
  const [issue] = validation.issues;
  console.warn('[plan] save refused: %s', issue.message);
  if (issue.operationIndex === null) throw bad(`A plan can hold at most ${PLAN_RULES.limits.maxOperations} places.`);
  throw bad(`"${operations[issue.operationIndex].stop.title.slice(0, 80)}" ${ISSUE_TEXT[issue.code] ?? 'cannot be saved as it is'}.`);
}

/**
 * Writes everything but the plan's stops in a transaction that always rolls back, to know the days and their towns before
 * anything is looked up. writeFrame() writes it and returns { tripId, bookingRows, dayRows }; it is called again for good.
 * existingTripId is the trip a plan goes into. Returns { bookingRows, days: Map(date → { id, day }), operations }.
 */
export function dryRun({ plan, searches, dateOf, writeFrame, existingTripId = null }) {
  const rollback = new Error('dry run only');
  let frame;
  try {
    getDb().transaction(() => {
      const { tripId, bookingRows, dayRows } = writeFrame();
      const days = new Map(dayRows.map((row) => {
        const geo = getDayGeo(row.id);
        return [row.date, { id: row.id, day: standInDay({ tripId: existingTripId, date: row.date, city: geo.city, countryCode: geo.countryCode }) }];
      }));
      const operations = stopOperations(plan, searches, (day) => days.get(dateOf(day)).id);
      if (operations.length > 0) assertPlacesFit(operations, judgeOperations(operations, tripId, PLAN_RULES).validation);
      frame = { bookingRows, days, operations };
      throw rollback;
    })();
  } catch (error) {
    if (error !== rollback) throw error;
  }
  return frame;
}

/** Every lookup of a save, before anything is written: onProgress({ done, total }); `signal` stops it between two of them. */
export async function lookUpPlan(userId, { bookingRows, days, operations }, { onProgress, signal }) {
  const total = bookingRows.length + operations.length;
  onProgress({ done: 0, total });

  // Nothing here is written yet, so every lookup is told the photos the earlier ones took.
  const claimedPhotoIds = [];
  const resolvedBookings = [];
  for (const row of bookingRows) {
    if (signal?.aborted) throw cancelled();
    const day = days.get(row.start_datetime?.slice(0, 10))?.day ?? null;
    // The dry run's row is gone, so the booking is looked up as one that does not exist yet.
    resolvedBookings.push(await resolveBookingStopData({ ...row, id: null, trip_id: null }, {
      actor: userId, day, photoDescriptor: false, claimedPhotoIds,
    }));
    onProgress({ done: resolvedBookings.length, total });
  }
  const standIns = new Map([...days.values()].map(({ id, day }) => [id, day]));
  const resolved = await resolveOperations({
    userId, tripId: null, operations, rules: PLAN_RULES, signal, days: standIns, claimedPhotoIds,
    onProgress: ({ done }) => onProgress({ done: bookingRows.length + done, total }),
  });
  if (signal?.aborted) throw cancelled();
  return { resolvedBookings, resolved };
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

// A saved place in the plan's words: its own name is the save's, so what the plan calls the visit ("Dinner at …") and a
// time without a day are kept in front of its note.
const savedDescription = ({ title, name, time, note }) => [time, title === name ? '' : title, note].filter(Boolean).join(' · ');

// D-47-3 (Plan 47): the plan's places without a day go to the traveller's saves. A name in two scripts is filed as the
// catalogue files one, a name and a local name (F-47-19). Nothing is looked up: the pin is found when a day takes the place.
export function writeUndated(userId, tripId, undated, searches) {
  const saves = savePastedPlaces(tripId, userId, undated.map((place) => {
    const { query, aliases, city, country } = searches.get(place.ref);
    return {
      name: query,
      localName: aliases[0] ?? null,
      description: savedDescription(place),
      category: place.category,
      photoQuery: place.photoQuery,
      city,
      countryCode: country,
    };
  }));
  return undated.map(({ ref }, i) => ({ ref, ...saves[i] }));
}

/**
 * Writes the stops of the plan's places and bookings into a frame written for good, from the dry run's `days` and the
 * lookups' answers. Returns { stops: [{ ref, stopId, pinned }], bookings: [{ bookingId, stopId, stopReason? }], rowsOn }.
 * rowsOn is a Map(date → each new booking's own row, as orderDay takes one).
 */
export function writePlanStops(userId, { plan, frame, days, resolvedBookings, resolved }) {
  const dayRowOf = new Map(frame.dayRows.map((row) => [row.date, row]));
  const dayOfStandIn = new Map([...days].map(([date, { id }]) => [id, dayRowOf.get(date)]));

  // Places first, so an `other` booking finds the place of the same name on its day and does not repeat it.
  for (const add of resolved.resolvedAdds) {
    const day = dayOfStandIn.get(add.dayId);
    add.dayId = day.id;
    add.data = { ...add.data, dayId: day.id, day };
  }
  const { createdStops } = writeOperations(getDb(), userId, resolved);

  const rowsOn = new Map();
  const bookings = frame.bookingRows.map((row, i) => {
    const stopData = resolvedBookings[i];
    if (!stopData.ok) {
      const reason = stopData.reason === 'not_shown_in_itinerary' && row.show_in_itinerary ? 'no_time' : stopData.reason;
      return { bookingId: row.id, stopId: null, stopReason: reason };
    }
    const day = dayRowOf.get(stopData.inferred.date);
    const stop = writeBookingStop({ ...stopData, booking: row, day });
    const details = plan.bookings[i].detailsJson;
    if (!rowsOn.has(day.date)) rowsOn.set(day.date, []);
    rowsOn.get(day.date).push({
      id: stop.id,
      type: row.type,
      time: stopData.inferred.time,
      city: row.type === 'hotel' ? details.city : details.destinationCity,
      fromCity: details.originCity,
    });
    return { bookingId: row.id, stopId: stop.id };
  });
  return { stops: createdStops.map(({ ref, stopId, pinned }) => ({ ref, stopId, pinned })), bookings, rowsOn };
}

/** The trip this upload was saved as or into, or null; null again once that trip is deleted, and then it can be saved again. */
export function savedTripOf(artifactId) {
  const row = getDb().prepare("SELECT trip_id FROM import_artifacts WHERE id = ? AND status = 'confirmed'").get(artifactId);
  return row?.trip_id ?? null;
}

export function markSaved(artifactId, tripId, bookings) {
  getDb().prepare(`
    UPDATE import_artifacts
    SET trip_id = ?, created_booking_ids = ?, status = 'confirmed', confirmed_at = datetime('now')
    WHERE id = ?
  `).run(tripId, JSON.stringify(bookings.map((b) => b.bookingId)), artifactId);
}

/** Starts reading the documents behind the saved bookings (D-37-3). Work of its own, so it is called after the commit. */
export function readDocumentsOf(bookings) {
  kickDocumentReads([...new Set(bookings.flatMap((b) => importFileRowsOf(b.detailsJson)).map((file) => artifactFileKey(file.id)))]);
}
