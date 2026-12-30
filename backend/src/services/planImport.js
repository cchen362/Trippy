// A whole plan a traveller brings (Plan 47): read and stored, checked on the map for the review screen, and saved as a trip.
//
// The upload is an import artifact like any other (importer.js), so a booking made from it still shows the file it came from
// (D-38-1). What was read is stored on it as { isTravelRelated, summary, language, bookings, plan: { kind, trip, days,
// undated } }, `bookings` in the import reader's own shape so its cards and its confirm rules apply unchanged; each also
// carries `plan`: the day it falls on, and what an assumed stay was worked out from (D-47-2). Its dates are only the ones the
// plan states. One the plan places by its day number gets a date from the trip's first day (layBooking), in the review and
// again in the save, so moving that first day moves it. What counts as a booking or a place is ruled in planRules.js. Only
// readPlanUpload makes a model call; saving never does (F-47-8).
import { getDb } from '../db/database.js';
import { scopesMatch } from '../utils/geoIdentity.js';
import { isRealDate } from '../utils/wallClock.js';
import { assertAiAllowed } from './aiAccess.js';
import { writeBookingRow } from './bookings.js';
import { DISCOVERY_CATEGORIES, readPlan } from './claude.js';
import { prewarmTripScopes } from './discoveryPrewarm.js';
import { toDisplayCoordinates } from './coordinates.js';
import { kickDocumentReads } from './documentFacts.js';
import { artifactFileKey, importFileRowsOf } from './documents.js';
import {
  IS_PLAN_SQL, artifactWithSameFiles, assertArtifactAccess, filesForReader, getArtifactDetail, markArtifactFailed,
  normalizeExtractedBooking, storeArtifact, validateInputs,
} from './importer.js';
import { PLAN_RULES, judgeOperations, resolveOperations, writeOperations } from './itineraryOps.js';
import { normalizeFlightDetails, validCarrierCode, validFlightNumber } from './lookups.js';
import { getMapConfigForCountry } from './mapConfig.js';
import { addDays, layBooking, orderDay, placeSearches } from './planRules.js';
import { savePastedPlaces } from './savedPlaces.js';
import { previewStopLocation, reorderStops, resolveBookingStopData, writeBookingStop } from './stops.js';
import { createTrip, getDayGeo, listTripScopes, writeDayCityOverride } from './trips.js';

const MAX_TRIP_DAYS = 366;
const MAX_PLAN_BOOKINGS = 60;
const CLOCK_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const bad = (message) => Object.assign(new Error(message), { status: 400 });
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value.trim() : '');

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

// F-47-17 (Plan 47): the reader's schema cannot hold a flight's codes to their form, so a code that is not one is not stored as
// one. What the plan printed goes to the traveller as a note on the booking instead of being lost.
function checkedFlight(raw) {
  if (raw.type !== 'flight') return raw;
  const { carrierCode, flightNumber, ...details } = normalizeFlightDetails(raw.details, { title: raw.title });
  const carrier = validCarrierCode(carrierCode);
  const number = validFlightNumber(flightNumber);
  const unusable = [carrier ? null : carrierCode, number ? null : flightNumber].filter(Boolean).join(' ');
  return {
    ...raw,
    details: { ...details, ...(carrier ? { carrierCode: carrier } : {}), ...(number ? { flightNumber: number } : {}) },
    assumptions: unusable ? [...raw.assumptions, `The plan prints "${unusable}", which is not a flight number Trippy can look up.`] : raw.assumptions,
  };
}

// One booking of readPlan() in the shape an import's bookings have, plus its `plan` part.
function storedBooking(raw, stamp) {
  const booking = normalizeExtractedBooking({
    ...checkedFlight(raw),
    confidence: { overall: raw.confidence.overall, fields: {} },
    filePositions: raw.sourceFiles.map((n) => n - 1),
  }, stamp);
  return {
    ...booking,
    plan: {
      startDay: raw.startDay ? Number(raw.startDay) : null,
      endDay: raw.endDay ? Number(raw.endDay) : null,
      startTime: raw.startTime,
      endTime: raw.endTime,
      assumed: raw.assumed === 'yes',
      assumedFrom: raw.assumedFrom,
    },
  };
}

function storedExtraction(plan, stamp) {
  const { kind, summary, language, trip, days, undated } = plan;
  return {
    isTravelRelated: kind !== 'not_travel',
    summary,
    language,
    bookings: plan.bookings.map((booking) => storedBooking(booking, stamp)),
    plan: { kind, trip, days, undated },
  };
}

function writeExtraction(artifactId, { model, extraction }) {
  getDb().prepare(`
    UPDATE import_artifacts
    SET status = 'extracted', model = ?, extracted_json = ?, extracted_at = datetime('now'), error = NULL
    WHERE id = ?
  `).run(model, JSON.stringify(extraction), artifactId);
}

// An upload identical to one this person already had read is not read again, whatever trip that one became. One that became a
// trip is copied, because an artifact belongs to the trip it was saved as.
function reusePlan(userId, validated) {
  const stored = getDb().prepare(`
    SELECT id, status, model FROM import_artifacts
    WHERE user_id = ? AND status IN ('extracted', 'confirmed') AND ${IS_PLAN_SQL}
    ORDER BY created_at DESC, rowid DESC
  `).all(userId);
  const match = artifactWithSameFiles(stored, validated.map((f) => f.contentHash));
  if (!match) return null;
  if (match.status === 'extracted') return getArtifactDetail(userId, match.id);

  const { extraction } = getArtifactDetail(userId, match.id);
  const copyId = getDb().transaction(() => {
    const id = storeArtifact(userId, { validated });
    // The same files can have been uploaded in another order, so a file is matched by what it holds.
    const positions = getDb().prepare('SELECT position, content_hash FROM import_artifact_files WHERE artifact_id = ?').all(match.id);
    const newPosition = new Map(positions.map((row) => [row.position, validated.findIndex((f) => f.contentHash === row.content_hash)]));
    const bookings = extraction.bookings.map((booking) => {
      const from = booking.detailsJson.importedFrom;
      const filePositions = from.filePositions.map((p) => newPosition.get(p)).sort((a, b) => a - b);
      return { ...booking, detailsJson: { ...booking.detailsJson, importedFrom: { ...from, artifactId: id, filePositions } } };
    });
    writeExtraction(id, { model: match.model, extraction: { ...extraction, bookings } });
    return id;
  })();
  return getArtifactDetail(userId, copyId);
}

// Reads that are running, so the same upload sent again (a reload, a second tap) waits for the first instead of paying twice.
const runningReads = new Map();

/**
 * Reads an uploaded plan and stores what it holds. inputs: as an import's. Returns { artifact, extraction, cached }.
 * onProgress({ places, bookingsRead }) is called as it is read. A read is never stopped half-way: it is paid for, and its
 * answer is there when the same upload comes again. `force` reads an upload again that was read before.
 */
export async function readPlanUpload(userId, { inputs, force = false, onProgress = () => {} }) {
  const validated = validateInputs(inputs);
  if (!force) {
    const stored = reusePlan(userId, validated);
    if (stored) return { ...stored, cached: true };
  }

  const key = [userId, ...validated.map((f) => f.contentHash)].join(':');
  const running = runningReads.get(key);
  if (running) {
    running.listeners.add(onProgress);
    return running.promise;
  }

  // After the reuse above, which makes no model call, and before anything is stored.
  assertAiAllowed(userId);
  const listeners = new Set([onProgress]);
  const promise = readAndStore(userId, validated, (progress) => listeners.forEach((listener) => listener(progress)))
    .finally(() => runningReads.delete(key));
  runningReads.set(key, { promise, listeners });
  return promise;
}

async function readAndStore(userId, validated, onProgress) {
  const artifactId = storeArtifact(userId, { validated, extractedJson: JSON.stringify({ plan: null }) });
  try {
    const { plan, model } = await readPlan({ actor: userId, files: filesForReader(validated), onProgress });
    const stamp = { artifactId, model, extractedAt: new Date().toISOString(), fileCount: validated.length };
    writeExtraction(artifactId, { model, extraction: storedExtraction(plan, stamp) });
    return { ...getArtifactDetail(userId, artifactId), cached: false };
  } catch (err) {
    markArtifactFailed(artifactId, err);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// The reviewed plan, as the client sends it back
// ---------------------------------------------------------------------------

function ownPlan(userId, artifactId) {
  const row = assertArtifactAccess(userId, artifactId);
  // A collaborator can open the upload of a shared trip, but only the person who pasted a plan can save it.
  if (row.user_id !== userId || !JSON.parse(row.extracted_json ?? '{}').plan) {
    throw Object.assign(new Error('Plan not found'), { status: 404 });
  }
  return row;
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
  };
}

function reviewedUndated(value, seenRefs) {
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

function reviewedDays(value, seenRefs) {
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
const reviewedDestinations = (value) => (Array.isArray(value) ? value : [])
  .filter((d) => isObject(d) && text(d.city))
  .map((d) => ({
    city: text(d.city),
    countryCode: text(d.countryCode).toUpperCase() || null,
    kind: text(d.kind) || null,
    placeId: text(d.placeId) || null,
    bounds: isObject(d.bounds) ? d.bounds : null,
  }));

function reviewedBookings(value, stamp) {
  if (!Array.isArray(value) || !value.every(isObject)) throw bad('bookings must be a list');
  if (value.length > MAX_PLAN_BOOKINGS) throw bad(`A plan can hold at most ${MAX_PLAN_BOOKINGS} bookings.`);
  const dayNumber = (day) => (Number.isInteger(day) && day >= 1 ? day : null);
  const clock = (time) => (CLOCK_RE.test(text(time)) ? text(time) : '');
  return value.map((raw) => {
    const plan = isObject(raw.plan) ? raw.plan : {};
    return {
      ...normalizeExtractedBooking(raw, stamp),
      plan: { startDay: dayNumber(plan.startDay), endDay: dayNumber(plan.endDay), startTime: clock(plan.startTime), endTime: clock(plan.endTime) },
    };
  });
}

// The whole reviewed plan, checked before anything is looked up. Days are numbers here and nowhere dates, so changing the
// trip's first day moves every place with it.
function reviewedPlan(row, body) {
  if (!isObject(body?.trip)) throw bad('trip is required');
  const { startDate, endDate } = body.trip;
  const title = text(body.trip.title);
  if (!title) throw bad('The trip needs a title.');
  if (!isRealDate(startDate) || !isRealDate(endDate) || endDate < startDate) throw bad('The trip needs a start date and an end date, in order.');
  if (endDate >= addDays(startDate, MAX_TRIP_DAYS)) throw bad(`A trip can hold at most ${MAX_TRIP_DAYS} days.`);

  const seenRefs = new Set();
  const days = reviewedDays(body.days, seenRefs);
  const undated = reviewedUndated(body.undated, seenRefs);
  const outside = days.find((d) => d.places.length > 0 && addDays(startDate, d.day - 1) > endDate);
  if (outside) throw bad(`"${outside.places[0].title}" is on day ${outside.day}, after the trip's last day.`);

  const { fileCount } = getDb().prepare('SELECT COUNT(*) AS fileCount FROM import_artifact_files WHERE artifact_id = ?').get(row.id);
  const bookings = reviewedBookings(body.bookings, {
    artifactId: row.id, model: row.model || 'unknown', extractedAt: new Date().toISOString(), fileCount,
  });
  return {
    trip: {
      title,
      startDate,
      endDate,
      destinations: reviewedDestinations(body.trip.destinations),
      ...(text(body.trip.travellers) ? { travellers: text(body.trip.travellers) } : {}),
      ...(text(body.trip.pace) ? { pace: text(body.trip.pace) } : {}),
      ...(Array.isArray(body.trip.interestTags) ? { interestTags: body.trip.interestTags } : {}),
    },
    bookings: bookings.map((booking) => layBooking(booking, startDate)),
    days: days.filter((d) => addDays(startDate, d.day - 1) <= endDate),
    undated,
  };
}

// ---------------------------------------------------------------------------
// The map check of the review screen
// ---------------------------------------------------------------------------

// A day that exists only in the plan, as the stop lookups take one.
const standInDay = ({ city, countryCode, date = null }) => ({ id: null, trip_id: null, date, city, city_country: countryCode });

const searchInput = (search) => ({
  locationQuery: search.query,
  locationAliases: search.aliases,
  ...(search.city ? { locationCity: search.city } : {}),
  ...(search.country ? { locationCountry: search.country } : {}),
});

const cancelled = () => Object.assign(new Error('Stopped before anything was saved'), { code: 'cancelled', status: 499 });

/**
 * D-47-5 (Plan 47): which places of a plan under review Trippy finds on the map, one by one: onPin({ ref, pin: 'pinned' |
 * 'no_pin', resolvedName, position }). Each day has a map of its own (D-47-16, Plan 47): onMaps([{ day, map }]) is called once,
 * first, with the map settings of each day that has places, and a `position` is { lat, lng } as that day's map draws it. A
 * place without a pin is kept and shown as such. Saves nothing to the trip. The search is the one the save makes, so the
 * save reads these answers back from the place cache. body: { trip: { destinations }, bookings, days }, as for savePlan,
 * except that the trip needs no dates yet.
 */
export async function checkPlanPins(userId, artifactId, body, { onMaps = () => {}, onPin, signal }) {
  ownPlan(userId, artifactId);
  const days = reviewedDays(body?.days, new Set());
  const trip = { destinations: reviewedDestinations(body.trip?.destinations) };
  const bookings = (Array.isArray(body.bookings) ? body.bookings : []).filter((b) => isObject(b) && isObject(b.detailsJson));
  const places = days.flatMap(({ day, places: onDay }) => onDay.map((place) => ({ ...place, day })));
  if (places.length > PLAN_RULES.limits.maxOperations) throw bad(`A plan can hold at most ${PLAN_RULES.limits.maxOperations} places.`);
  const searches = placeSearches({ trip, bookings, days });
  // A day is drawn on the map of the country it is slept in, and on its first place's where the plan names no night.
  const mapOf = new Map(days.filter((d) => d.places.length > 0).map(({ day, night, places: [first] }) => (
    [day, getMapConfigForCountry(night?.countryCode ?? searches.get(first.ref).country)]
  )));
  onMaps([...mapOf].map(([day, map]) => ({ day, map })));
  let pinned = 0;
  for (const place of places) {
    if (signal?.aborted) throw cancelled();
    const search = searches.get(place.ref);
    const location = await previewStopLocation(userId, {
      day: standInDay({ city: search.city, countryCode: search.country }),
      input: { title: place.title, ...searchInput(search) },
    });
    const found = location.lat != null && location.lng != null;
    if (found) pinned += 1;
    const { canRenderMarker, displayLat, displayLng } = toDisplayCoordinates(location, mapOf.get(place.day));
    onPin({
      ref: place.ref,
      pin: found ? 'pinned' : 'no_pin',
      resolvedName: location.resolvedName ?? null,
      position: canRenderMarker ? { lat: displayLat, lng: displayLng } : null,
    });
  }
  return { checked: places.length, pinned };
}

// ---------------------------------------------------------------------------
// The save
// ---------------------------------------------------------------------------

// F-47-25 (Plan 47): the town the plan has the traveller sleep in becomes the day's own city, and only where the bookings do
// not already give it. A day after it carries the city on by itself, and a day a stay decides is left to that stay, so
// changing the hotel later still moves the day. The precedence of deriveDayGeo is untouched.
function writeNightTowns(tripId, days, dateOf) {
  const dayId = getDb().prepare('SELECT id FROM days WHERE trip_id = ? AND date = ?').pluck();
  for (const { day, night } of days) {
    if (!night) continue;
    const geo = getDayGeo(dayId.get(tripId, dateOf(day)));
    if (geo.citySource === 'hotel') continue;
    if (scopesMatch(geo.city, night.city) && (geo.countryCode || !night.countryCode)) continue;
    writeDayCityOverride(tripId, dateOf(day), night);
  }
}

// A saved place in the plan's words: its own name is the save's, so what the plan calls the visit ("Dinner at …") and a
// time without a day are kept in front of its note.
const savedDescription = ({ title, name, time, note }) => [time, title === name ? '' : title, note].filter(Boolean).join(' · ');

// D-47-3 (Plan 47): the plan's places without a day go to the traveller's saves. A name in two scripts is filed as the
// catalogue files one, a name and a local name (F-47-19). Nothing is looked up: the pin is found when a day takes the place.
function writeUndated(userId, tripId, plan, searches) {
  const saves = savePastedPlaces(tripId, userId, plan.undated.map((place) => {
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
  return plan.undated.map(({ ref }, i) => ({ ref, ...saves[i] }));
}

// The trip with its bookings, its days' cities and its places without a day, but without a stop. Runs twice: once inside a
// transaction that always rolls back, to know the days before anything is looked up, and once for good.
function writeTripFrame(userId, plan, searches, dateOf) {
  // Pre-warming starts work outside the transaction, so savePlan kicks it after the commit.
  const { trip } = createTrip(userId, plan.trip, { prewarmDiscovery: false });
  const bookingRows = plan.bookings.map((booking) => writeBookingRow(trip.id, booking));
  writeNightTowns(trip.id, plan.days, dateOf);
  // After the bookings and the nights, which decide the trip's cities.
  const saved = writeUndated(userId, trip.id, plan, searches);
  const dayRows = getDb().prepare('SELECT * FROM days WHERE trip_id = ? ORDER BY date').all(trip.id);
  return { tripId: trip.id, bookingRows, dayRows, saved };
}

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

const ISSUE_TEXT = {
  too_long: 'has a name or a note that is too long',
  invalid_type: 'has no usable type',
  too_many_operations: null,
};

function assertPlacesFit(operations, validation) {
  if (validation.ok) return;
  const [issue] = validation.issues;
  console.warn('[plan] save refused: %s', issue.message);
  if (issue.operationIndex === null) throw bad(`A plan can hold at most ${PLAN_RULES.limits.maxOperations} places.`);
  throw bad(`"${operations[issue.operationIndex].stop.title.slice(0, 80)}" ${ISSUE_TEXT[issue.code] ?? 'cannot be saved as it is'}.`);
}

function dryRun(userId, plan, searches, dateOf) {
  const rollback = new Error('dry run only');
  let frame;
  try {
    getDb().transaction(() => {
      const { tripId, bookingRows, dayRows } = writeTripFrame(userId, plan, searches, dateOf);
      const days = new Map(dayRows.map((row) => {
        const geo = getDayGeo(row.id);
        return [row.date, { id: row.id, day: standInDay({ date: row.date, city: geo.city, countryCode: geo.countryCode }) }];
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

function savedTripOf(artifactId) {
  const row = getDb().prepare("SELECT trip_id FROM import_artifacts WHERE id = ? AND status = 'confirmed'").get(artifactId);
  return row?.trip_id ?? null; // null again once that trip is deleted, and then the plan can be saved again
}

function writeDayOrder(userId, dayId, places, bookings) {
  const placeOf = new Map(places.map((p) => [p.stopId, p]));
  // An `other` booking takes over a place of the same name on its day, and then that place's row is the booking's own.
  const own = bookings.filter((b) => !placeOf.has(b.id));
  if (own.length === 0) return;
  reorderStops(userId, dayId, orderDay(places.map((p) => ({ ...p, id: p.stopId })), own));
}

/**
 * Saves a reviewed plan as a new trip: the trip, its bookings, its places on their days, and its places without a day as
 * saved places (D-47-3), all or nothing.
 * body: {
 *   trip: { title, startDate, endDate, destinations: [{ city, countryCode }], travellers?, pace?, interestTags? },
 *   bookings: [a booking of the stored extraction, edited or not],
 *   days: [{ day, night: { city, countryCode } | null, places: [{ ref, name, title, type, time, note, city, photoQuery }] }],
 *   undated: [a place as in `days`, with its `category`],
 * }
 * Every lookup comes first and is reported through onProgress({ done, total }); `signal` stops it between two of them, with
 * nothing written. The writes then share one transaction (F-47-2). An upload becomes one trip, so sending it again after a
 * lost answer returns that trip with `alreadySaved`.
 * Returns { tripId, alreadySaved, bookings: [{ bookingId, stopId, stopReason? }], stops: [{ ref, stopId, pinned }],
 * saved: [{ ref, cityName, inTrip }] }; stopReason is 'no_day_for_date' (outside the trip) or 'no_time' (the plan gives
 * none, so there is nowhere to put it); a saved place that is not inTrip is in a town the trip does not hold, so the trip's
 * own list of saves leaves it out.
 */
export async function savePlan(userId, artifactId, body, { onProgress = () => {}, signal } = {}) {
  const artifact = ownPlan(userId, artifactId);
  const savedAs = savedTripOf(artifactId);
  if (savedAs) return { tripId: savedAs, alreadySaved: true };

  const plan = reviewedPlan(artifact, body);
  const placeCount = plan.days.reduce((n, d) => n + d.places.length, 0);
  if (placeCount === 0 && plan.undated.length === 0 && plan.bookings.length === 0) throw bad('There is nothing left in this plan to save.');
  const dateOf = (day) => addDays(plan.trip.startDate, day - 1);
  const searches = placeSearches(plan);
  const { bookingRows, days, operations } = dryRun(userId, plan, searches, dateOf);

  const total = plan.bookings.length + operations.length;
  onProgress({ done: 0, total });

  // Nothing here is written yet, so every lookup is told the photos the earlier ones took.
  const claimedPhotoIds = [];
  const resolvedBookings = [];
  for (const row of bookingRows) {
    if (signal?.aborted) throw cancelled();
    const day = days.get(row.start_datetime?.slice(0, 10))?.day ?? null;
    // The dry run's row and day are gone, so the booking is looked up as one that does not exist yet.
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

  const result = getDb().transaction(() => {
    // Asked again here: a second request for the same plan can have finished its lookups first.
    const already = savedTripOf(artifactId);
    if (already) return { tripId: already, alreadySaved: true };

    const frame = writeTripFrame(userId, plan, searches, dateOf);
    const dayRowOf = new Map(frame.dayRows.map((row) => [row.date, row]));
    const dayOfStandIn = new Map([...days].map(([date, { id }]) => [id, dayRowOf.get(date)]));

    // Places first, so an `other` booking finds the place of the same name on its day and does not repeat it.
    for (const add of resolved.resolvedAdds) {
      const day = dayOfStandIn.get(add.dayId);
      add.dayId = day.id;
      add.data = { ...add.data, dayId: day.id, day };
    }
    const { createdStops } = writeOperations(getDb(), userId, resolved);
    const stopOf = new Map(createdStops.map((stop) => [stop.ref, stop]));

    const bookingStops = new Map();
    const bookings = frame.bookingRows.map((row, i) => {
      const stopData = resolvedBookings[i];
      if (!stopData.ok) {
        const reason = stopData.reason === 'not_shown_in_itinerary' && row.show_in_itinerary ? 'no_time' : stopData.reason;
        return { bookingId: row.id, stopId: null, stopReason: reason };
      }
      const day = dayRowOf.get(stopData.inferred.date);
      const stop = writeBookingStop({ ...stopData, booking: row, day });
      const details = plan.bookings[i].detailsJson;
      if (!bookingStops.has(day.date)) bookingStops.set(day.date, []);
      bookingStops.get(day.date).push({
        id: stop.id,
        type: row.type,
        time: stopData.inferred.time,
        city: row.type === 'hotel' ? details.city : details.destinationCity,
        fromCity: details.originCity,
      });
      return { bookingId: row.id, stopId: stop.id };
    });

    const placesOn = new Map(plan.days.map(({ day, places }) => [dateOf(day), places]));
    for (const [date, own] of bookingStops) {
      const places = (placesOn.get(date) ?? []).map(({ ref, time, city }) => ({ stopId: stopOf.get(ref).stopId, time, city }));
      writeDayOrder(userId, dayRowOf.get(date).id, places, own);
    }

    getDb().prepare(`
      UPDATE import_artifacts
      SET trip_id = ?, created_booking_ids = ?, status = 'confirmed', confirmed_at = datetime('now')
      WHERE id = ?
    `).run(frame.tripId, JSON.stringify(bookings.map((b) => b.bookingId)), artifactId);

    return {
      tripId: frame.tripId,
      alreadySaved: false,
      bookings,
      stops: createdStops.map(({ ref, stopId, pinned }) => ({ ref, stopId, pinned })),
      saved: frame.saved,
    };
  })();

  if (!result.alreadySaved) {
    // Work of its own, started once the trip is there: the bookings' documents are read (D-37-3) and Discovery is warmed (D-35-3).
    const files = new Set(plan.bookings.flatMap((b) => importFileRowsOf(b.detailsJson)).map((file) => artifactFileKey(file.id)));
    kickDocumentReads([...files]);
    prewarmTripScopes(getDb(), listTripScopes(result.tripId), { tripId: result.tripId, actor: userId });
    console.log('[plan] saved trip=%s bookings=%d stops=%d undated=%d', result.tripId, result.bookings.length, result.stops.length, result.saved.length);
  }
  return result;
}
