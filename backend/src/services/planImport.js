// A whole plan a traveller brings (Plan 47): read and stored, checked on the map for the review screen, and saved as a trip of
// its own. Saving one into a trip that exists already is planIntoTrip.js; what both saves share is planSave.js.
//
// The upload is an import artifact like any other (importer.js), so a booking made from it still shows the file it came from
// (D-38-1). What was read is stored on it as { isTravelRelated, summary, language, bookings, plan: { kind, trip, days,
// undated } }, `bookings` in the import reader's own shape so its cards and its confirm rules apply unchanged; each also
// carries `plan`: the day it falls on, and what an assumed stay was worked out from (D-47-2). Its dates are only the ones the
// plan states. One the plan places by its day number gets a date from the trip's first day (layBooking), in the review and
// again in the save, so moving that first day moves it. What counts as a booking or a place is ruled in planRules.js. Only
// readPlanUpload makes a model call; saving never does (F-47-8).
//
// An upload read for a trip also carries `plan.readFor`, the dates and towns it was read against. When it holds bookings
// alone, its bookings are Import's reader's as they came and `plan.kind` is 'bookings', without a trip or a day.
import { getDb } from '../db/database.js';
import { scopesMatch } from '../utils/geoIdentity.js';
import { assertAiAllowed } from './aiAccess.js';
import { writeBookingRow } from './bookings.js';
import { readUpload } from './claude.js';
import { toDisplayCoordinates } from './coordinates.js';
import { prewarmTripScopes } from './discoveryPrewarm.js';
import {
  IS_PLAN_SQL, artifactWithSameFiles, filesForReader, getArtifactDetail, markArtifactFailed, normalizeExtractedBooking, storeArtifact,
  validateInputs,
} from './importer.js';
import { PLAN_RULES } from './itineraryOps.js';
import { normalizeFlightDetails, validCarrierCode, validFlightNumber } from './lookups.js';
import { getMapConfigForCountry } from './mapConfig.js';
import { addDays, layBooking, orderDay, placeSearches } from './planRules.js';
import {
  assertTripDates, bad, cancelled, dryRun, isObject, lookUpPlan, markSaved, ownPlan, readDocumentsOf, reviewedBookings, reviewedDays,
  reviewedDestinations, reviewedUndated, savedTripOf, searchInput, standInDay, text, writePlanStops, writeUndated,
} from './planSave.js';
import { readTripState, tripContextOf } from './planTripState.js';
import { previewStopLocation, reorderStops } from './stops.js';
import { createTrip, getDayGeo, listTripScopes, writeDayCityOverride } from './trips.js';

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

// A booking's `plan` part; a booking of a confirmation has nothing in it.
const planPart = ({ startDay = '', endDay = '', startTime = '', endTime = '', assumed = 'no', assumedFrom = '' }) => ({
  startDay: startDay ? Number(startDay) : null,
  endDay: endDay ? Number(endDay) : null,
  startTime,
  endTime,
  assumed: assumed === 'yes',
  assumedFrom,
});

// What readUpload answered, as it is stored and as the review takes it. readFor: see the head of this file.
function storedExtraction({ plan, extraction }, stamp, readFor) {
  if (!plan) {
    const { bookings, ...head } = extraction;
    const nothingFound = extraction.isTravelRelated ? 'travel_no_plan' : 'not_travel';
    return {
      ...head,
      bookings: bookings.map((raw) => ({ ...normalizeExtractedBooking(raw, stamp), plan: planPart({}) })),
      plan: { kind: bookings.length > 0 ? 'bookings' : nothingFound, trip: null, days: [], undated: [], readFor },
    };
  }
  const { kind, summary, language, trip, days, undated } = plan;
  return {
    isTravelRelated: kind !== 'not_travel',
    summary,
    language,
    bookings: plan.bookings.map((raw) => ({ ...normalizeExtractedBooking(checkedFlight(raw), stamp), plan: planPart(raw) })),
    plan: { kind, trip, days, undated, ...(readFor ? { readFor } : {}) },
  };
}

function writeExtraction(artifactId, { model, extraction }) {
  getDb().prepare(`
    UPDATE import_artifacts
    SET status = 'extracted', model = ?, extracted_json = ?, extracted_at = datetime('now'), error = NULL
    WHERE id = ?
  `).run(model, JSON.stringify(extraction), artifactId);
}

// An upload identical to one this person already had read is not read again, whatever trip that one became. One that was saved
// is copied, because an artifact belongs to the trip it was saved as. A reading leans on the trip it was made for (its dates
// settle a date without a year), so it serves again only for the same trip with the same dates and towns.
function reusePlan(userId, validated, readFor) {
  const stored = getDb().prepare(`
    SELECT id, status, model FROM import_artifacts
    WHERE user_id = ? AND status IN ('extracted', 'confirmed') AND ${IS_PLAN_SQL}
      AND json_extract(extracted_json, '$.plan.readFor') IS ?
    ORDER BY created_at DESC, rowid DESC
  `).all(userId, readFor && JSON.stringify(readFor));
  const match = artifactWithSameFiles(stored, validated.map((f) => f.contentHash));
  if (!match) return null;
  if (match.status === 'extracted') return getArtifactDetail(userId, match.id);

  const { extraction } = getArtifactDetail(userId, match.id);
  const copyId = getDb().transaction(() => {
    const id = storeArtifact(userId, { tripId: readFor?.tripId ?? null, validated });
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
 * Reads an upload and stores what it holds. inputs: as an import's. tripId: the trip it goes into, or null for one that
 * becomes a trip of its own. Returns { artifact, extraction, cached }, and for a trip also `trip`, what the review relies on
 * (readTripState), read when the answer is there. onProgress({ places, bookingsRead }) is called as it is read. A read is
 * never stopped half-way: it is paid for, and its answer is there when the same upload comes again. `force` reads an
 * upload again that was read before.
 */
export async function readPlanUpload(userId, { inputs, tripId = null, force = false, onProgress = () => {} }) {
  const readFor = tripId ? { tripId, ...tripContextOf(readTripState(userId, tripId)) } : null;
  const validated = validateInputs(inputs);
  const answer = await storedOrRead(userId, validated, { readFor, force, onProgress });
  return tripId ? { ...answer, trip: readTripState(userId, tripId) } : answer;
}

async function storedOrRead(userId, validated, { readFor, force, onProgress }) {
  if (!force) {
    const stored = reusePlan(userId, validated, readFor);
    if (stored) return { ...stored, cached: true };
  }

  const key = [userId, JSON.stringify(readFor), ...validated.map((f) => f.contentHash)].join(':');
  const running = runningReads.get(key);
  if (running) {
    running.listeners.add(onProgress);
    return running.promise;
  }

  // After the reuse above, which makes no model call, and before anything is stored.
  assertAiAllowed(userId);
  const listeners = new Set([onProgress]);
  const promise = readAndStore(userId, validated, readFor, (progress) => listeners.forEach((listener) => listener(progress)))
    .finally(() => runningReads.delete(key));
  runningReads.set(key, { promise, listeners });
  return promise;
}

async function readAndStore(userId, validated, readFor, onProgress) {
  const artifactId = storeArtifact(userId, { tripId: readFor?.tripId ?? null, validated, extractedJson: JSON.stringify({ plan: null }) });
  try {
    const answer = await readUpload({ actor: userId, files: filesForReader(validated), trip: readFor, onProgress });
    const stamp = { artifactId, model: answer.model, extractedAt: new Date().toISOString(), fileCount: validated.length };
    writeExtraction(artifactId, { model: answer.model, extraction: storedExtraction(answer, stamp, readFor) });
    return { ...getArtifactDetail(userId, artifactId), cached: false };
  } catch (err) {
    markArtifactFailed(artifactId, err);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// The save as a trip of its own
// ---------------------------------------------------------------------------

// The whole reviewed plan, checked before anything is looked up. Days are numbers here and nowhere dates, so changing the
// trip's first day moves every place with it.
function reviewedPlan(row, body) {
  if (!isObject(body?.trip)) throw bad('trip is required');
  const { startDate, endDate } = body.trip;
  const title = text(body.trip.title);
  if (!title) throw bad('The trip needs a title.');
  assertTripDates(startDate, endDate);

  const seenRefs = new Set();
  const days = reviewedDays(body.days, seenRefs);
  const undated = reviewedUndated(body.undated, seenRefs);
  const outside = days.find((d) => d.places.length > 0 && addDays(startDate, d.day - 1) > endDate);
  if (outside) throw bad(`"${outside.places[0].title}" is on day ${outside.day}, after the trip's last day.`);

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
    bookings: reviewedBookings(body.bookings, row).map((booking) => layBooking(booking, startDate)),
    days: days.filter((d) => addDays(startDate, d.day - 1) <= endDate),
    undated,
  };
}

// ---------------------------------------------------------------------------
// The map check of the review screen
// ---------------------------------------------------------------------------

/**
 * D-47-5 (Plan 47): which places of a plan under review Trippy finds on the map, one by one: onPin({ ref, pin: 'pinned' |
 * 'no_pin', resolvedName, position }). Each day has a map of its own (D-47-16, Plan 47): onMaps([{ day, map }]) is called once,
 * first, with the map settings of each day that has places, and a `position` is { lat, lng } as that day's map draws it. A
 * place without a pin is kept and shown as such. Saves nothing to the trip. The search is the one the save makes, so the
 * save reads these answers back from the place cache. body: { trip: { destinations }, bookings, days }, as for savePlan,
 * except that the trip needs no dates yet.
 */
export async function checkPlanPins(userId, artifactId, body, { onMaps = () => {}, onPin, signal }) {
  const { readFor } = ownPlan(userId, artifactId);
  const days = reviewedDays(body?.days, new Set());
  const trip = { destinations: [...reviewedDestinations(body.trip?.destinations), ...(readFor?.destinations ?? [])] };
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

// The trip with its bookings, its days' cities and its places without a day, but without a stop. Runs twice: once inside a
// transaction that always rolls back, to know the days before anything is looked up, and once for good.
function writeTripFrame(userId, plan, searches, dateOf) {
  // Pre-warming starts work outside the transaction, so savePlan kicks it after the commit.
  const { trip } = createTrip(userId, plan.trip, { prewarmDiscovery: false });
  const bookingRows = plan.bookings.map((booking) => writeBookingRow(trip.id, booking));
  writeNightTowns(trip.id, plan.days, dateOf);
  // After the bookings and the nights, which decide the trip's cities.
  const saved = writeUndated(userId, trip.id, plan.undated, searches);
  const dayRows = getDb().prepare('SELECT * FROM days WHERE trip_id = ? ORDER BY date').all(trip.id);
  return { tripId: trip.id, bookingRows, dayRows, saved };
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
  const { row, readFor } = ownPlan(userId, artifactId);
  if (readFor) throw bad('This plan was read for a trip you already have. Add it there, or paste it into New trip.');
  const savedAs = savedTripOf(artifactId);
  if (savedAs) return { tripId: savedAs, alreadySaved: true };

  const plan = reviewedPlan(row, body);
  const placeCount = plan.days.reduce((n, d) => n + d.places.length, 0);
  if (placeCount === 0 && plan.undated.length === 0 && plan.bookings.length === 0) throw bad('There is nothing left in this plan to save.');
  const dateOf = (day) => addDays(plan.trip.startDate, day - 1);
  const searches = placeSearches(plan);
  const writeFrame = () => writeTripFrame(userId, plan, searches, dateOf);
  const dry = dryRun({ plan, searches, dateOf, writeFrame });
  const lookups = await lookUpPlan(userId, dry, { onProgress, signal });

  const result = getDb().transaction(() => {
    // Asked again here: a second request for the same plan can have finished its lookups first.
    const already = savedTripOf(artifactId);
    if (already) return { tripId: already, alreadySaved: true };

    const frame = writeFrame();
    const { stops, bookings, rowsOn } = writePlanStops(userId, { plan, frame, days: dry.days, ...lookups });
    const stopOf = new Map(stops.map((stop) => [stop.ref, stop.stopId]));
    const placesOn = new Map(plan.days.map(({ day, places }) => [dateOf(day), places]));
    for (const { id, date } of frame.dayRows.filter((row) => rowsOn.has(row.date))) {
      const places = (placesOn.get(date) ?? []).map(({ ref, time, city }) => ({ stopId: stopOf.get(ref), time, city }));
      writeDayOrder(userId, id, places, rowsOn.get(date));
    }
    markSaved(artifactId, frame.tripId, bookings);
    return { tripId: frame.tripId, alreadySaved: false, bookings, stops, saved: frame.saved };
  })();

  if (!result.alreadySaved) {
    // Work of its own, started once the trip is there: the bookings' documents are read (D-37-3) and Discovery is warmed (D-35-3).
    readDocumentsOf(plan.bookings);
    prewarmTripScopes(getDb(), listTripScopes(result.tripId), { tripId: result.tripId, actor: userId });
    console.log('[plan] saved trip=%s bookings=%d stops=%d undated=%d', result.tripId, result.bookings.length, result.stops.length, result.saved.length);
  }
  return result;
}
