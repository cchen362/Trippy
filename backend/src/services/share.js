import { randomBytes } from 'crypto';
import { getDb } from '../db/database.js';
import {
  assertTripAccess, deriveDayGeo, listBookingsForTrip, deriveTripDestinationPairsFromDays,
  buildTripScopes, listTripScopes, mergeDestinationsWithScopes, buildTripDestinationsGeo,
} from './trips.js';
import { deriveJourneys } from './journeys.js';
import { getMapConfigForCountry } from './mapConfig.js';

const freezeLists = (lists) => Object.freeze(Object.fromEntries(
  Object.entries(lists).map(([entity, keys]) => [entity, Object.freeze([...keys])]),
));

// D-42-2, D-42-3 (Plan 42): the public share response is built from this list; a key not listed never reaches a stranger.
// Every public object is constructed by picking exactly these keys from a source (`pick` below), never by spreading a
// row, booking or JSON blob and deleting what is private. tests/sharePrivacy.test.js reads this same constant.
export const PUBLIC_SHARE_FIELDS = freezeLists({
  response: ['trip', 'days', 'legs', 'journeys'],
  trip: ['id', 'title', 'destinations', 'destinationCountries', 'scopes', 'startDate', 'endDate', 'destinationsGeo', 'stays'],
  scope: ['label', 'countryCode', 'kind', 'source'],
  destinationGeo: ['name', 'countryCode', 'lat', 'lng', 'coordinateSystem'],
  stay: ['name', 'firstNight', 'nights'],
  day: [
    'id', 'tripId', 'date', 'city', 'phase', 'hotel', 'theme', 'colorCode', 'dayIndex',
    'resolvedCity', 'resolvedCountry', 'resolutionAnchor', 'mapConfig', 'stops',
  ],
  dayMapConfig: ['deepLinkProvider'],
  stop: [
    'id', 'dayId', 'bookingId', 'time', 'title', 'type', 'note', 'lat', 'lng', 'coordinateSystem', 'countryCode',
    'unsplashPhotoUrl', 'photoAttribution', 'estimatedCost', 'bestTime', 'duration', 'sortOrder', 'isFeatured',
  ],
  photoAttribution: ['photographer', 'photographerUrl', 'unsplashUrl'],
  leg: [
    'id', 'type', 'title', 'origin', 'destination', 'startDatetime', 'endDatetime', 'originTz', 'destinationTz',
    'airlineName', 'detailsJson',
  ],
  legDetails: [
    'carrierCode', 'flightNumber', 'trainNumber', 'originCity', 'destinationCity', 'originStation',
    'destinationStation', 'providerPayload',
  ],
  providerPayload: ['departure', 'arrival'],
  providerPayloadSide: ['airport'],
  airport: ['iata'],
  journey: ['id', 'type', 'legIds', 'origin', 'destination', 'departsAt', 'arrivesAt', 'minutes', 'legs', 'layovers'],
  journeyLeg: ['id', 'minutes'],
  layover: ['place', 'minutes'],
});

// The one way a public object is made: copy the listed keys that the source holds (undefined is not held).
function pick(entity, source) {
  const out = {};
  for (const key of PUBLIC_SHARE_FIELDS[entity]) {
    if (source && source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

const TRANSPORT_TYPES = new Set(['flight', 'train', 'bus', 'ferry']);

function parseJson(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

// A leg's value is sent only when held: a non-empty string or a number, never null, empty text or a nested blob.
function held(value) {
  if (typeof value === 'string') return value.trim() !== '' ? value : undefined;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function heldKeys(entity, source) {
  const out = {};
  for (const key of PUBLIC_SHARE_FIELDS[entity]) {
    const value = held(source?.[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function mapTrip(row, destinations, destinationCountries, scopes, destinationsGeo, stays) {
  // S-42-9 (Plan 42): travellers, pace and interest tags are not public; nothing draws them.
  return pick('trip', {
    id: row.id,
    title: row.title,
    destinations,
    destinationCountries,
    scopes: scopes.map((scope) => pick('scope', scope)),
    startDate: row.start_date,
    endDate: row.end_date,
    destinationsGeo: destinationsGeo.map((entry) => pick('destinationGeo', entry)),
    stays,
  });
}

function mapDay(row, index) {
  return {
    id: row.id,
    tripId: row.trip_id,
    date: row.date,
    city: row.city,
    phase: row.phase,
    hotel: row.hotel,
    theme: row.theme,
    colorCode: row.color_code,
    dayIndex: index,
    stops: [],
  };
}

// Adds resolvedCity/resolvedCountry (Plan 6 Wave 3 §3.4) alongside the existing raw `city`
// field — additive only, so single-country trips' existing fields stay byte-identical.
function withResolvedGeo(day, row, bookings, previousResolvedGeo, tripScopes) {
  const geoInput = {
    date: row.date,
    city: row.city,
    cityOverride: row.city_override ?? null,
    cityCountry: row.city_country ?? null,
    cityOverrideCountry: row.city_override_country ?? null,
  };
  const geo = deriveDayGeo(geoInput, bookings, previousResolvedGeo, tripScopes);
  return {
    day: { ...day, resolvedCity: geo.city, resolvedCountry: geo.countryCode, resolutionAnchor: geo.resolutionAnchor },
    geo,
  };
}

function publicPhotoAttribution(json) {
  const parsed = parseJson(json, null);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? pick('photoAttribution', parsed) : null;
}

// legBookingIds: ids of the leg bookings that have a stop; hotelBookingIds: hotel bookings.
function mapStop(row, legBookingIds, hotelBookingIds) {
  const isBookingLinked = Boolean(row.booking_id);
  return pick('stop', {
    id: row.id,
    dayId: row.day_id,
    // Only a leg's stop names its booking: the page joins it to `legs`. Other booking stops carry no booking id.
    bookingId: legBookingIds.has(row.booking_id) ? row.booking_id : undefined,
    // D-42-3: a hotel's check-in clock time is not sent.
    time: hotelBookingIds.has(row.booking_id) ? null : row.time,
    title: row.title,
    type: row.type,
    // F-42-29 (Plan 42): the booking sync writes the confirmation reference into a booking stop's note, so a
    // booking-linked stop's note is never sent. A place's own note is (D-42-8).
    note: isBookingLinked ? null : row.note,
    lat: row.lat,
    lng: row.lng,
    coordinateSystem: row.coordinate_system,
    countryCode: row.country_code,
    unsplashPhotoUrl: row.unsplash_photo_url,
    photoAttribution: publicPhotoAttribution(row.photo_attribution_json),
    estimatedCost: row.estimated_cost,
    bestTime: row.best_time,
    duration: row.duration,
    sortOrder: row.sort_order,
    isFeatured: Boolean(row.is_featured),
  });
}

function mapLeg(booking) {
  const details = booking.detailsJson || {};
  const payload = details.providerPayload;
  const providerPayload = {};
  for (const [side, payloadSide] of [['departure', 'departure'], ['arrival', 'arrival']]) {
    const iata = held(payload?.[payloadSide]?.airport?.iata);
    if (typeof iata === 'string') providerPayload[side] = pick('providerPayloadSide', { airport: pick('airport', { iata }) });
  }
  const detailsJson = heldKeys('legDetails', details);
  if (Object.keys(providerPayload).length > 0) detailsJson.providerPayload = pick('providerPayload', providerPayload);
  // The resolved airline name reaches the page only here; detailsJson.airlineName is not a public key.
  return pick('leg', { ...heldKeys('leg', booking), detailsJson });
}

function mapJourney(journey) {
  return pick('journey', {
    ...journey,
    legs: journey.legs.map((leg) => pick('journeyLeg', leg)),
    layovers: journey.layovers.map((layover) => pick('layover', layover)),
  });
}

const datePart = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);

// D-42-3: one stay per hotel booking that has a stop; the name is that stop's own title.
function buildStays(hotelBookings, stopTitleByBookingId) {
  return hotelBookings
    .map((booking) => {
      const firstNight = datePart(booking.startDatetime);
      const checkOut = datePart(booking.endDatetime);
      const nights = firstNight && checkOut
        ? Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${firstNight}T00:00:00Z`)) / 86400000)
        : undefined;
      return pick('stay', {
        name: stopTitleByBookingId.get(booking.id),
        firstNight: firstNight ?? undefined,
        nights: nights !== undefined && nights >= 0 ? nights : undefined,
      });
    })
    .sort((a, b) => {
      if (a.firstNight === undefined && b.firstNight === undefined) return 0;
      if (a.firstNight === undefined) return 1;
      if (b.firstNight === undefined) return -1;
      return a.firstNight < b.firstNight ? -1 : a.firstNight > b.firstNight ? 1 : 0;
    });
}

// D-37-7 (Plan 37): facts are private trip data — never in the public share, MCP get_trip, or the co-pilot context.
function buildPublicTripDetail(tripId) {
  const db = getDb();
  const tripRow = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);

  if (!tripRow) {
    throw Object.assign(new Error('Trip not found'), { status: 404 });
  }

  const dayRows = db.prepare(`
    SELECT *
    FROM days
    WHERE trip_id = ?
    ORDER BY date ASC
  `).all(tripId);

  // F-42-15: day geography reads every booking, shown or not. Only what is sent changes.
  const bookings = listBookingsForTrip(tripId);
  const storedScopes = listTripScopes(tripId);
  const tripScopes = buildTripScopes(
    dayRows.map((row) => ({ city: row.city, cityOverride: row.city_override })),
    storedScopes,
  );
  let previousResolvedGeo = null;
  const days = dayRows.map((row, index) => {
    const { day, geo } = withResolvedGeo(mapDay(row, index), row, bookings, previousResolvedGeo, tripScopes);
    previousResolvedGeo = geo;
    return day;
  });

  const stopRows = db.prepare(`
    SELECT *
    FROM stops
    WHERE day_id IN (SELECT id FROM days WHERE trip_id = ?)
    ORDER BY sort_order ASC, created_at ASC
  `).all(tripId);

  // "Shown" is decided by a stop's presence, not the flag: a booking with no stop is not in the Plan.
  const bookingIdsWithStop = new Set(stopRows.map((row) => row.booking_id).filter(Boolean));
  const shownBookings = bookings.filter((booking) => bookingIdsWithStop.has(booking.id));
  const shownTransport = shownBookings.filter((booking) => TRANSPORT_TYPES.has(booking.type));
  const shownHotels = shownBookings.filter((booking) => booking.type === 'hotel');
  const legBookingIds = new Set(shownTransport.map((booking) => booking.id));
  const hotelBookingIds = new Set(shownHotels.map((booking) => booking.id));

  const stopsByDay = new Map(days.map((day) => [day.id, []]));
  const stopTitleByBookingId = new Map();
  for (const row of stopRows) {
    if (row.booking_id && hotelBookingIds.has(row.booking_id) && !stopTitleByBookingId.has(row.booking_id)) {
      stopTitleByBookingId.set(row.booking_id, row.title);
    }
    if (!stopsByDay.has(row.day_id)) stopsByDay.set(row.day_id, []);
    stopsByDay.get(row.day_id).push(mapStop(row, legBookingIds, hotelBookingIds));
  }

  // Use each day's resolved (override/booking-aware) geo, not the raw seed columns — a
  // real trip's multi-city identity can come entirely from an active hotel booking
  // (deriveDayGeo layer 2), with every day's raw seed sharing one city.
  const dayDerivedPairs = deriveTripDestinationPairsFromDays(
    days.map((d) => ({ city: d.resolvedCity, cityCountry: d.resolvedCountry })),
  );
  const { destinations, destinationCountries } = mergeDestinationsWithScopes(storedScopes, dayDerivedPairs);
  // D-42-6: the same destination coordinates Trips Home draws its cover from.
  const destinationsGeo = buildTripDestinationsGeo(db, tripId, days, storedScopes, dayDerivedPairs);
  const stays = buildStays(shownHotels, stopTitleByBookingId);

  return pick('response', {
    trip: mapTrip(tripRow, destinations, destinationCountries, storedScopes, destinationsGeo, stays),
    days: days.map((day) => pick('day', {
      ...day,
      // D-42-7: the provider name only. The full map config carries a tile URL with the MapTiler key.
      mapConfig: pick('dayMapConfig', { deepLinkProvider: getMapConfigForCountry(day.resolvedCountry).deepLinkProvider }),
      stops: stopsByDay.get(day.id) || [],
    })),
    legs: shownTransport.map(mapLeg),
    journeys: deriveJourneys(shownTransport).map(mapJourney),
  });
}

export function createShareLink(userId, tripId) {
  const db = getDb();
  assertTripAccess(userId, tripId);

  const existing = db.prepare(`
    SELECT token, created_at
    FROM share_links
    WHERE trip_id = ?
    ORDER BY created_at ASC
    LIMIT 1
  `).get(tripId);

  if (existing) {
    return { token: existing.token, createdAt: existing.created_at };
  }

  const token = randomBytes(24).toString('base64url');
  const row = db.prepare(`
    INSERT INTO share_links (trip_id, token)
    VALUES (?, ?)
    RETURNING token, created_at
  `).get(tripId, token);

  return { token: row.token, createdAt: row.created_at };
}

export function revokeShareLink(userId, tripId) {
  const db = getDb();
  assertTripAccess(userId, tripId);
  db.prepare('DELETE FROM share_links WHERE trip_id = ?').run(tripId);
  return { ok: true };
}

export function getSharedTrip(token) {
  const db = getDb();
  const normalizedToken = token?.trim();

  if (!normalizedToken) {
    throw Object.assign(new Error('Share link not found'), { status: 404 });
  }

  const link = db.prepare(`
    SELECT trip_id
    FROM share_links
    WHERE token = ?
  `).get(normalizedToken);

  if (!link) {
    throw Object.assign(new Error('Share link not found'), { status: 404 });
  }

  return buildPublicTripDetail(link.trip_id);
}
