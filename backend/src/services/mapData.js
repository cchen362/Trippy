import { getDb } from '../db/database.js';
import { getMapConfig, getMapConfigForCountry, linkCoordinateSystemForProvider } from './mapConfig.js';
import { toDisplayCoordinates } from './coordinates.js';
import { googlePlaceIdForStop } from '../utils/googlePlaceIdentity.js';
import {
  assertTripAccess, deriveDayGeo, deriveTripDestinationsFromDays, buildTripScopes, listTripScopes,
} from './trips.js';

const TRANSIT_TYPES = new Set(['flight', 'train', 'bus', 'ferry']);

function parseJson(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function normalizeCity(value) {
  return String(value || '').trim();
}

function periodForTime(time) {
  if (!time) return '';
  const hour = Number(String(time).slice(0, 2));
  if (!Number.isFinite(hour)) return '';
  return hour < 12 ? 'AM' : 'PM';
}

function localSegmentLabel(city, stops) {
  const period = periodForTime(stops.find((stop) => stop.time)?.time);
  const fallback = period === 'PM' ? 'Afternoon' : 'Morning';
  return [normalizeCity(city) || fallback, period].filter(Boolean).join(' ');
}

function transitDestinationCity(stop, booking) {
  const details = parseJson(booking?.details_json, {});
  return normalizeCity(details.destinationCity)
    || normalizeCity(booking?.destination)
    || normalizeCity(stop.resolved_name)
    || normalizeCity(stop.title);
}

function isTransitStop(stop, booking) {
  return stop.type === 'transit' || TRANSIT_TYPES.has(booking?.type);
}

function buildSegmentsForDay(day, dayStops, bookingById, resolvedCity) {
  const segments = [];
  let localStops = [];
  let currentCity = normalizeCity(resolvedCity);
  let segmentIndex = 1;

  const flushLocal = () => {
    if (localStops.length === 0) return;
    const id = `day:${day.id}:segment:${segmentIndex}`;
    segments.push({
      id,
      dayId: day.id,
      label: localSegmentLabel(currentCity, localStops),
      type: 'local',
      city: currentCity || null,
      stopIds: localStops.map((stop) => stop.id),
    });
    segmentIndex += 1;
    localStops = [];
  };

  for (const stop of dayStops) {
    const booking = bookingById.get(stop.booking_id);
    if (!isTransitStop(stop, booking)) {
      localStops.push(stop);
      continue;
    }

    flushLocal();
    const id = `day:${day.id}:segment:${segmentIndex}`;
    segments.push({
      id,
      dayId: day.id,
      label: 'Transit',
      type: 'transit',
      city: null,
      stopIds: [stop.id],
    });
    segmentIndex += 1;
    // Only a booked journey moves the day to a new city, as in deriveDayGeo's layer 3. A
    // transit stop with no booking (a co-pilot "Tube · A → B" hop) splits the route but
    // carries no city: its title is a journey description, not a place name.
    if (booking) currentCity = transitDestinationCity(stop, booking) || currentCity;
  }

  flushLocal();
  return segments;
}

function formatMapStop(row, mapConfig, routeNumber, routeSegmentId, deepLinkProvider) {
  // Tile-datum coordinates for marker rendering — unchanged (D-24-2, F3).
  const display = toDisplayCoordinates(row, mapConfig);
  // Link-datum coordinates are additive, not a repoint of `display`: the tile provider
  // (mapConfig) and the link provider (deepLinkProvider) can legitimately disagree — e.g.
  // an HK/MO/TW stop on a mainland-China day tiles in gcj02 but must link to Google in
  // wgs84 (D-24-1). Reusing toDisplayCoordinates means F5's null-on-untrustworthy-
  // provenance behavior (unknown datum, not estimated) holds for the link pair too.
  const link = toDisplayCoordinates(row, { coordinateSystem: linkCoordinateSystemForProvider(deepLinkProvider) });
  return {
    id: row.id,
    dayId: row.day_id,
    title: row.title,
    type: row.type,
    lat: row.lat,
    lng: row.lng,
    displayLat: display.displayLat,
    displayLng: display.displayLng,
    displayCoordinateSystem: display.displayCoordinateSystem,
    linkLat: link.displayLat,
    linkLng: link.displayLng,
    locationStatus: row.location_status,
    locationConfidence: row.location_confidence,
    googlePlaceId: googlePlaceIdForStop(row),
    routeNumber,
    routeSegmentId,
    deepLinkProvider,
    canRenderMarker: display.canRenderMarker,
    isEstimated: display.isEstimated,
    bookingId: row.booking_id,
    sortOrder: row.sort_order,
    time: row.time,
    createdAt: row.created_at,
  };
}

// Bookings shaped just enough for deriveDayGeo (id, tripId, type, confirmationRef, start/end datetimes,
// origin/destination and their zones, parsed detailsJson; the journey rule of D-40-27 reads all of them) — this file otherwise works with raw snake_case rows
// for segment-building, so it deliberately doesn't reuse trips.js's full mapBooking().
// id/tripId are included so the hotel-city demotion warn (trips.js extractGeoFromBooking)
// has a real booking/trip id to log rather than undefined. createdAt feeds deriveDayGeo's
// overlapping-hotel tie-break (Plan 9 Wave 3 D5) — the latest check-in date wins, and a
// tie on check-in date is broken by the latest createdAt.
function toGeoBooking(row) {
  return {
    id: row.id,
    tripId: row.trip_id,
    type: row.type,
    confirmationRef: row.confirmation_ref,
    startDatetime: row.start_datetime,
    endDatetime: row.end_datetime,
    origin: row.origin,
    originTz: row.origin_tz || null,
    destinationTz: row.destination_tz || null,
    detailsJson: parseJson(row.details_json, {}),
    destination: row.destination,
    createdAt: row.created_at,
  };
}

function computeDayGeographies(days, bookingRows, storedScopes = []) {
  const geoBookings = bookingRows.map(toGeoBooking);
  const tripScopes = buildTripScopes(
    days.map((d) => ({ city: d.city, cityOverride: d.city_override })),
    storedScopes,
  );
  const geoByDayId = new Map();
  let previousResolvedGeo = null;
  for (const day of days) {
    const dayForDerivation = {
      date: day.date,
      city: day.city,
      cityOverride: day.city_override ?? null,
      cityOverrideCountry: day.city_override_country ?? null,
      cityCountry: day.city_country ?? null,
    };
    const geo = deriveDayGeo(dayForDerivation, geoBookings, previousResolvedGeo, tripScopes);
    previousResolvedGeo = geo;
    geoByDayId.set(day.id, geo);
  }
  return geoByDayId;
}

// Computes both the trip-level fallback mapConfig (unchanged shape/behavior) and a
// per-day mapConfig keyed by day id, derived from each day's resolved country. Shared
// by GET /map-config and GET /map-data so both surfaces agree on per-day provider choice.
export function getMapConfigsForTrip(trip) {
  const db = getDb();

  const days = db.prepare(`
    SELECT id, date, city, city_override, city_country, city_override_country
    FROM days
    WHERE trip_id = ?
    ORDER BY date ASC
  `).all(trip.id);

  const bookingRows = db.prepare('SELECT * FROM bookings WHERE trip_id = ?').all(trip.id);
  const storedScopes = listTripScopes(trip.id);
  const geoByDayId = computeDayGeographies(days, bookingRows, storedScopes);

  // Use each day's resolved (override/booking-aware) geo, not the raw seed columns — a
  // real trip's multi-country identity can come entirely from an active hotel booking
  // (deriveDayGeo layer 2), with every day's raw seed sharing one country.
  const { destinationCountries } = deriveTripDestinationsFromDays(
    days.map((d) => ({ city: geoByDayId.get(d.id)?.city, cityCountry: geoByDayId.get(d.id)?.countryCode })),
  );
  const mapConfig = getMapConfig(destinationCountries);

  const mapConfigByDay = {};
  for (const day of days) {
    mapConfigByDay[day.id] = getMapConfigForCountry(geoByDayId.get(day.id)?.countryCode);
  }

  return { mapConfig, mapConfigByDay, geoByDayId, days, bookingRows };
}

export function getTripMapData(userId, tripId) {
  const trip = assertTripAccess(userId, tripId);
  const { mapConfig, mapConfigByDay, geoByDayId, days, bookingRows } = getMapConfigsForTrip(trip);
  const db = getDb();
  const bookingById = new Map(bookingRows.map((booking) => [booking.id, booking]));

  const stops = db.prepare(`
    SELECT s.*
    FROM stops s
    JOIN days d ON d.id = s.day_id
    WHERE d.trip_id = ?
    ORDER BY d.date ASC, s.sort_order ASC, s.created_at ASC
  `).all(tripId);

  const stopsByDay = new Map(days.map((day) => [day.id, []]));
  for (const stop of stops) {
    if (!stopsByDay.has(stop.day_id)) stopsByDay.set(stop.day_id, []);
    stopsByDay.get(stop.day_id).push(stop);
  }

  const segments = [];
  const segmentByStopId = new Map();
  for (const day of days) {
    const daySegments = buildSegmentsForDay(
      day, stopsByDay.get(day.id) || [], bookingById, geoByDayId.get(day.id)?.city,
    );
    for (const segment of daySegments) {
      segments.push(segment);
      for (const stopId of segment.stopIds) {
        segmentByStopId.set(stopId, segment.id);
      }
    }
  }

  const routeCountByDay = new Map();
  const mapStops = stops.map((stop) => {
    const routeNumber = (routeCountByDay.get(stop.day_id) || 0) + 1;
    routeCountByDay.set(stop.day_id, routeNumber);
    const dayMapConfig = mapConfigByDay[stop.day_id] || mapConfig;
    // Option C over A: a stop's own resolved country outranks its day's for deep links.
    const linkCountry = stop.country_code || geoByDayId.get(stop.day_id)?.countryCode || null;
    const deepLinkProvider = getMapConfigForCountry(linkCountry).deepLinkProvider;
    return formatMapStop(stop, dayMapConfig, routeNumber, segmentByStopId.get(stop.id) || null, deepLinkProvider);
  });

  return {
    mapConfig,
    mapConfigByDay,
    segments,
    stops: mapStops,
  };
}
