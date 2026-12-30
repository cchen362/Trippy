import { getDb } from '../db/database.js';
import { cityFromIata, cityFromAirportString, canonicalCity } from '../utils/airports.js';
import { countryCodeFromName, countryCodeFromZone } from '../utils/countries.js';
import { resolveBookingDocuments } from './documents.js';
import { resolveAirlineName } from './airlines.js';
import { chainJourneyLegs, deriveJourneys } from './journeys.js';
import { deriveDayZone } from './dayZone.js';
import { wallClockMinutes } from '../utils/wallClock.js';
import { resolvePlace } from './placeResolver.js';
import { canonicalGeoKey, scopesMatch, knownCityLabel } from '../utils/geoIdentity.js';
import { googlePlaceIdForStop } from '../utils/googlePlaceIdentity.js';
import { prewarmTripScopes } from './discoveryPrewarm.js';

function toIsoDate(value) {
  return new Date(value).toISOString().slice(0, 10);
}

function parseJson(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function computeTripStatus(startDate, endDate, today = toIsoDate(new Date())) {
  if (today < startDate) return 'upcoming';
  if (today > endDate) return 'past';
  return 'active';
}

function mapTrip(row, today, destinations = [], destinationCountries = [], destinationsGeo = []) {
  return {
    id: row.id,
    title: row.title,
    ownerId: row.owner_id,
    destinations,
    destinationCountries,
    destinationsGeo,
    startDate: row.start_date,
    endDate: row.end_date,
    travellers: row.travellers,
    interestTags: parseJson(row.interest_tags, []),
    pace: row.pace,
    status: computeTripStatus(row.start_date, row.end_date, today),
    storedStatus: row.status,
    summaryCurrency: row.summary_currency || null,
    createdAt: row.created_at,
  };
}

function mapStop(row) {
  return {
    id: row.id,
    dayId: row.day_id,
    bookingId: row.booking_id,
    time: row.time,
    title: row.title,
    type: row.type,
    note: row.note,
    lat: row.lat,
    lng: row.lng,
    locationQuery: row.location_query,
    resolvedName: row.resolved_name,
    resolvedAddress: row.resolved_address,
    coordinateSystem: row.coordinate_system,
    coordinateSource: row.coordinate_source,
    locationStatus: row.location_status,
    locationConfidence: row.location_confidence,
    providerId: row.provider_id,
    googlePlaceId: googlePlaceIdForStop(row),
    countryCode: row.country_code,
    unsplashPhotoUrl: row.unsplash_photo_url,
    unsplashPhotoId: row.unsplash_photo_id,
    photoAttribution: parseJson(row.photo_attribution_json, null),
    photoQuery: row.photo_query,
    sceneType: row.scene_type,
    estimatedCost: row.estimated_cost,
    bookingRequired: Boolean(row.booking_required),
    bestTime: row.best_time,
    duration: row.duration,
    sortOrder: row.sort_order,
    isFeatured: Boolean(row.is_featured),
    // D-41-7 (Plan 41): Today's tick, ISO-8601 UTC or null; served by /detail only, never by the share, MCP or co-pilot.
    doneAt: row.done_at ?? null,
    createdAt: row.created_at,
  };
}

function mapBooking(row) {
  const detailsJson = parseJson(row.details_json, {});
  return {
    id: row.id,
    tripId: row.trip_id,
    type: row.type,
    title: row.title,
    confirmationRef: row.confirmation_ref,
    bookingSource: row.booking_source,
    startDatetime: row.start_datetime,
    endDatetime: row.end_datetime,
    origin: row.origin,
    destination: row.destination,
    terminalOrStation: row.terminal_or_station,
    showInItinerary: Boolean(row.show_in_itinerary),
    originTz:      row.origin_tz      || null,
    destinationTz: row.destination_tz || null,
    detailsJson,
    // D-40-6 (Plan 40): the same resolution formatBooking applies; the detail endpoint is the one the app reads.
    airlineName: row.type === 'flight' ? resolveAirlineName(detailsJson) : null,
    createdAt: row.created_at,
    documents: resolveBookingDocuments(row.id, detailsJson),
  };
}

// Plan 28 W3.1: exported so services/mcp/validate.js can build a newTrip draft's
// dayDates set from the client-supplied range without re-deriving this logic.
export function eachDate(startDate, endDate) {
  const dates = [];
  const cursor = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);

  while (cursor <= end) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return dates;
}

function normalizeArray(value) {
  if (Array.isArray(value)) return value.filter(Boolean);
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
}

// destinations accepts either the legacy string-array shape (["Chengdu"]), the Plan 6
// paired shape ([{ city, countryCode }]), or the Plan 9 chip shape ([{ city, countryCode,
// kind, placeId, bounds }]) — all normalize to { city, countryCode, kind, placeId, bounds }
// pairs. String items and object items missing kind/placeId/bounds get those fields as
// null so every caller can rely on the full shape being present.
function normalizeDestinationPairs(value) {
  if (!Array.isArray(value)) {
    const city = typeof value === 'string' ? value.trim() : '';
    return city ? [{ city, countryCode: null, kind: null, placeId: null, bounds: null }] : [];
  }

  return value
    .map((item) => {
      if (item && typeof item === 'object') {
        const city = String(item.city || '').trim();
        if (!city) return null;
        const rawCode = item.countryCode ? String(item.countryCode).trim() : '';
        const countryCode = rawCode ? (countryCodeFromName(rawCode) ?? rawCode.toUpperCase()) : null;
        const kind = item.kind ? String(item.kind) : null;
        const placeId = item.placeId ? String(item.placeId) : null;
        const bounds = item.bounds && typeof item.bounds === 'object' ? item.bounds : null;
        return { city, countryCode, kind, placeId, bounds };
      }
      const city = String(item || '').trim();
      return city ? { city, countryCode: null, kind: null, placeId: null, bounds: null } : null;
    })
    .filter(Boolean);
}

/**
 * Builds a trip's destination scopes — these are the "chips" a hotel's raw city evidence
 * is allowed to promote to (Task 2.1/2.2, Plan 8/9 Wave 2). Stored scopes (the trip's
 * persisted trip_scopes rows, position-ordered) come first, then any day-derived seed/
 * override label not already present is appended — so a chip with no matching day still
 * appears, and a day's raw seed still appears even on a trip with no stored scopes yet
 * (pre-Plan-9 trips, or the 023 backfill window). Deduped by canonicalGeoKey; a stored
 * scope's label/bounds win over a day-derived duplicate. Callers pass either mapped
 * camelCase days ({city, cityOverride}) or raw snake_case rows ({city, city_override}) —
 * both shapes are supported.
 * @param {Array<object>} days
 * @param {Array<{label: string, canonicalKey: string, boundsJson: string|null}>} storedScopes
 * @returns {Array<{label: string, canonicalKey: string, boundsJson: string|null}>}
 */
export function buildTripScopes(days, storedScopes = []) {
  const scopes = [];
  const seenKeys = new Set();

  for (const stored of storedScopes || []) {
    const key = stored.canonicalKey || canonicalGeoKey(stored.label);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    scopes.push({ label: stored.label, canonicalKey: key, boundsJson: stored.boundsJson ?? null });
  }

  const addLabel = (label) => {
    const trimmed = typeof label === 'string' ? label.trim() : '';
    if (!trimmed) return;
    const key = canonicalGeoKey(trimmed);
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    scopes.push({ label: trimmed, canonicalKey: key, boundsJson: null });
  };

  for (const day of days || []) {
    addLabel(day.city);
    addLabel(day.cityOverride ?? day.city_override);
  }

  return scopes;
}

// Distinct bad boundsJson strings already warned about in this process — keeps the
// hygiene warn (parseScopeBounds) to once per distinct string rather than once per
// derivation, since a trip's scopes get re-parsed on every day/booking fold.
const warnedBadBounds = new Set();

/**
 * Parses a trip_scopes row's `boundsJson` into a usable `{low, high}` box, or null when
 * the string is unusable (Plan 9 Wave 3 §3.3 bounds hygiene): unparseable JSON, missing
 * or non-finite low/high lat/lng, inverted latitude (low.lat > high.lat), or zero-area
 * (equal lats or equal lngs — a degenerate point/line box can't meaningfully "contain"
 * anything). Longitude is allowed to wrap (low.lng > high.lng is a valid antimeridian-
 * crossing box, handled by boundsContain/boundsArea, not rejected here). Never throws;
 * warns once per distinct bad string (module-level warnedBadBounds Set) and returns null.
 * @param {{label: string, boundsJson: string|null}} scope
 * @returns {{low: {lat: number, lng: number}, high: {lat: number, lng: number}}|null}
 */
function parseScopeBounds(scope) {
  const raw = scope.boundsJson;
  if (!raw) return null;

  const warnOnce = (reason) => {
    if (warnedBadBounds.has(raw)) return;
    warnedBadBounds.add(raw);
    console.warn('[geo] scope bounds unusable', { label: scope.label, reason });
  };

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warnOnce('unparseable');
    return null;
  }

  const low = parsed?.low;
  const high = parsed?.high;
  const lowLat = Number(low?.lat);
  const lowLng = Number(low?.lng);
  const highLat = Number(high?.lat);
  const highLng = Number(high?.lng);

  if (![lowLat, lowLng, highLat, highLng].every(Number.isFinite)) {
    warnOnce('missing or non-finite lat/lng');
    return null;
  }
  if (lowLat > highLat) {
    warnOnce('inverted latitude');
    return null;
  }
  if (lowLat === highLat || lowLng === highLng) {
    warnOnce('zero-area');
    return null;
  }

  return { low: { lat: lowLat, lng: lowLng }, high: { lat: highLat, lng: highLng } };
}

/**
 * Centroid of a trip_scopes bounds box, or null when the box is unusable.
 * Reuses parseScopeBounds hygiene. Longitude midpoint handles an antimeridian-
 * crossing box (low.lng > high.lng) by adding 360 before halving, then re-wrapping.
 * @param {string|null} boundsJson
 * @param {string} [label]  the scope's label, so the once-per-string hygiene warn names it
 * @returns {{lat:number, lng:number}|null}
 */
export function boundsCentroid(boundsJson, label = '') {
  const bounds = parseScopeBounds({ boundsJson, label });
  if (!bounds) return null;
  const lat = (bounds.low.lat + bounds.high.lat) / 2;
  let lng;
  if (bounds.low.lng <= bounds.high.lng) {
    lng = (bounds.low.lng + bounds.high.lng) / 2;
  } else {
    lng = (bounds.low.lng + bounds.high.lng + 360) / 2;
    if (lng > 180) lng -= 360;
  }
  return { lat, lng };
}

/**
 * True when `{lat, lng}` falls inside `bounds`. Latitude containment is a plain range
 * check. Longitude handles antimeridian-crossing viewports: when `low.lng <= high.lng`
 * the range is normal (lng between the two); otherwise the box wraps the 180th meridian
 * and lng is inside when it's on either side of the wrap (`lng >= low.lng || lng <= high.lng`).
 */
function boundsContain(bounds, lat, lng) {
  if (lat < bounds.low.lat || lat > bounds.high.lat) return false;
  if (bounds.low.lng <= bounds.high.lng) {
    return lng >= bounds.low.lng && lng <= bounds.high.lng;
  }
  return lng >= bounds.low.lng || lng <= bounds.high.lng;
}

// Area used only to rank overlapping containing scopes (smallest wins) — not a true
// geodesic area, a lat/lng-degree-span product is enough for a relative comparison. A
// wrapped (antimeridian-crossing) longitude span is `(high.lng - low.lng + 360)`.
function boundsArea(bounds) {
  const latSpan = bounds.high.lat - bounds.low.lat;
  const lngSpan = bounds.low.lng <= bounds.high.lng
    ? bounds.high.lng - bounds.low.lng
    : bounds.high.lng - bounds.low.lng + 360;
  return latSpan * lngSpan;
}

/**
 * Extracts a clean {city, countryCode, anchor} triple from a booking's structured
 * detailsJson. countryCode rides along from whichever extraction field matches that type
 * (destinationCountryCode for transit, countryCode for hotel/other) and is ALWAYS
 * contributed independently of whether the city resolves — per-field independence is
 * the point (Task 2.4/2.2).
 *
 * Hotel/other bookings run their raw city evidence through a promotion ladder (Task 2.2,
 * Plan 8 Wave 2, audit finding #1; extended Plan 9 Wave 3 D3) instead of trusting it
 * verbatim: structured fields (locality/adminAreas.aal2/adminAreas.aal1, in that
 * preference order) are tried first; a legacy `d.city` string is the fallback only when
 * none of those exist. The ordered candidate list is evaluated in four passes — (1) does
 * ANY candidate canonically match one of the trip's destination scopes (a region-level
 * admin area can still promote via its trip chip, e.g. Bali's AAL1 matching a "Bali" chip
 * even though the AAL2 evidence doesn't); (1.5) when rule 1 misses and the booking carries
 * a finite lat/lng point, does that point fall inside any bounded scope's viewport — the
 * smallest-area containing scope wins ties, so a district nested inside a wider region
 * still promotes to the district's own chip rather than the region's; (2) does the
 * locality candidate specifically look like a real city; (3) is ANY candidate a known city
 * name. If none of those fire, the city evidence is demoted to null (never a raw,
 * unrecognised fragment) and surfaces only via `anchor`; a console.warn records the
 * demotion for production measurement — never a throw.
 */
function extractGeoFromBooking(booking, tripScopes = []) {
  const d = booking.detailsJson || {};
  let city = null;
  let countryCode = null;
  let anchor = null;

  if (booking.type === 'hotel' || booking.type === 'other') {
    const structuredCandidates = [];
    if (d.locality) structuredCandidates.push({ value: d.locality, type: 'locality' });
    if (d.adminAreas?.aal2) structuredCandidates.push({ value: d.adminAreas.aal2, type: 'aal2' });
    if (d.adminAreas?.aal1) structuredCandidates.push({ value: d.adminAreas.aal1, type: 'aal1' });

    const candidates = structuredCandidates.length > 0
      ? structuredCandidates
      : (d.city ? [{ value: d.city, type: 'unknown' }] : []);

    if (candidates.length > 0) {
      // Rule 1: scope match, tried against every candidate in order.
      const scopeMatchCandidate = candidates.find(
        (c) => tripScopes.some((scope) => scopesMatch(c.value, scope.label)),
      );

      if (scopeMatchCandidate) {
        const matchedScope = tripScopes.find((scope) => scopesMatch(scopeMatchCandidate.value, scope.label));
        city = matchedScope.label;
      } else {
        // Rule 1.5: geometric containment (Plan 9 Wave 3 D3) — only when rule 1 missed
        // and the booking carries a finite point. Bounds-less scopes never participate
        // (parseScopeBounds returns null for them); the smallest-area containing scope
        // wins when the point falls inside more than one.
        const lat = Number(d.lat);
        const lng = Number(d.lng);
        let containmentScope = null;
        let containmentArea = Infinity;
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          for (const scope of tripScopes) {
            const bounds = parseScopeBounds(scope);
            if (!bounds || !boundsContain(bounds, lat, lng)) continue;
            const area = boundsArea(bounds);
            if (area < containmentArea) {
              containmentScope = scope;
              containmentArea = area;
            }
          }
        }

        if (containmentScope) {
          city = containmentScope.label;
        } else {
          // Rule 2: locality candidate only.
          const localityCandidate = candidates.find((c) => c.type === 'locality');
          if (localityCandidate) {
            city = localityCandidate.value;
          } else {
            // Rule 3: known-city, tried against every candidate in order.
            const knownCandidate = candidates.find((c) => knownCityLabel(c.value));
            if (knownCandidate) {
              city = canonicalCity(knownCandidate.value);
            } else {
              // Rule 4: demote — this is the production measurement instrument for plan risk #1.
              const demoted = candidates[0].value;
              console.warn('[geo] hotel city demoted to anchor', {
                tripId: booking.tripId,
                bookingId: booking.id,
                demoted,
                tripScopes: tripScopes.map((s) => s.label),
              });
              city = null;
            }
          }
        }
      }
    }

    // The hotel always contributes its country, even when its city demotes.
    countryCode = d.countryCode || null;

    const anchorLabel = d.sublocality ?? d.locality ?? d.city;
    if (anchorLabel && canonicalGeoKey(anchorLabel) !== canonicalGeoKey(city)) {
      anchor = { label: anchorLabel, countryCode: countryCode ? String(countryCode).toUpperCase() : null };
    }
  } else if (booking.type === 'train' || booking.type === 'bus' || booking.type === 'ferry') {
    city = canonicalCity(d.destinationCity) || null;
    // D-40-28 (Plan 40): with no stored arrival country, the leg's arrival zone names it.
    countryCode = d.destinationCountryCode || countryCodeFromZone(booking.destinationTz) || null;
  } else if (booking.type === 'flight') {
    if (d.destinationCity) {
      city = canonicalCity(d.destinationCity);
    } else {
      // Fall back: IATA from provider payload (AeroDataBox stores arrival.airport.iata)
      const iata = d.providerPayload?.arrival?.airport?.iata;
      city = iata ? cityFromIata(iata) : canonicalCity(cityFromAirportString(booking.destination));
    }
    // D-40-28 (Plan 40): with no stored arrival country, the leg's arrival zone names it.
    countryCode = d.destinationCountryCode || countryCodeFromZone(booking.destinationTz) || null;
  }

  return {
    city,
    countryCode: countryCode ? String(countryCode).toUpperCase() : null,
    anchor,
  };
}

// owner decision 2026-12-22 (arrival pins): where a transport booking's own stop belongs, from a raw `bookings` row and its parsed details.
export function arrivalGeoForBookingRow(row, detailsJson) {
  const { city, countryCode } = extractGeoFromBooking({
    type: row.type, destination: row.destination, destinationTz: row.destination_tz, detailsJson,
  });
  return { city, countryCode };
}

// Journeys depend only on the bookings array, and every day of a trip is derived against the same array,
// so the chains are worked out once per array and not once per day.
const journeyChainsCache = new WeakMap();

function journeyChainsOf(bookings) {
  let chains = journeyChainsCache.get(bookings);
  if (!chains) {
    chains = chainJourneyLegs(bookings);
    journeyChainsCache.set(bookings, chains);
  }
  return chains;
}

// D-40-27 (Plan 40): layer 3 of deriveDayGeo; the city and country of the final destination of the latest journey that counts on `date` and names a city.
function transitGeoForDay(date, bookings, tripScopes) {
  let winner = null;
  let winnerAt = -Infinity;
  for (const chain of journeyChainsOf(bookings)) {
    const last = chain[chain.length - 1];
    const countsAt = last.endDatetime || chain[0].startDatetime;
    if (!countsAt || countsAt.slice(0, 10) !== date) continue;
    const at = wallClockMinutes(countsAt) ?? -Infinity;
    if (at < winnerAt) continue;
    const geo = extractGeoFromBooking(last, tripScopes);
    if (!geo.city) continue;
    winner = geo;
    winnerAt = at;
  }
  return winner ? { city: winner.city, countryCode: winner.countryCode } : { city: null, countryCode: null };
}

// Hotel active tonight: check-in ≤ date < check-out. Overlapping hotels (Plan 9 Wave 3 D5) are resolved by
// scanning every active hotel and keeping the one with the latest check-in date; a tie on check-in date is
// broken by the latest createdAt (missing createdAt sorts as '', so it never wins a tie against a real
// timestamp). Layer 2 of deriveDayGeo and the day's time zone (D-41-2) both read it.
function activeHotelForNight(bookings, date) {
  let activeHotel = null;
  for (const b of bookings) {
    if (b.type !== 'hotel') continue;
    const checkIn = b.startDatetime?.slice(0, 10);
    const checkOut = b.endDatetime?.slice(0, 10);
    if (!checkIn || !checkOut || !(checkIn <= date && date < checkOut)) continue;
    if (!activeHotel) {
      activeHotel = b;
      continue;
    }
    const activeCheckIn = activeHotel.startDatetime?.slice(0, 10) || '';
    if (
      checkIn > activeCheckIn
      || (checkIn === activeCheckIn && (b.createdAt || '') > (activeHotel.createdAt || ''))
    ) {
      activeHotel = b;
    }
  }
  return activeHotel;
}

/**
 * Derives {city, countryCode, resolutionAnchor} for a single day given the full bookings
 * list and the trip's destination scopes (buildTripScopes — Task 2.1/2.4, Plan 8 Wave 2).
 *
 * Priority (unchanged from the original deriveDayCity):
 * 1. Manual city_override (+ city_override_country) on the day row
 * 2. Hotel booking active that night (check-in date ≤ day.date < check-out date). When
 *    more than one hotel is active the same night (overlapping bookings,
 *    Plan 9 Wave 3 D5), the LATEST check-in date wins; a tie on check-in is broken by the LATEST
 *    `createdAt` (a booking with no `createdAt` compares as the empty string, so it loses
 *    every tie).
 * 3. Last journey landing that day (D-40-27, Plan 40). Flight/train/bus/ferry legs are joined into
 *    journeys (`chainJourneyLegs`, services/journeys.js). A journey counts on the date its LAST leg
 *    arrives (the stored arrival time is already wall-clock in the arrival's own zone) and gives the
 *    city/country of that last leg's destination, never a connection's airport: if the last leg yields
 *    no city the journey contributes nothing, and an earlier leg's destination is never borrowed. A
 *    journey whose last leg has no arrival time counts on its departure date. When several journeys
 *    count on one day, the one counting latest (last arrival, or departure when it has none) that has
 *    a city wins. An overnight journey therefore moves the city on the day it lands, not the day it
 *    leaves.
 * 4. Previous day's resolved pair
 * 5. Seeded day.city (+ day.city_country)
 *
 * City and country are picked independently, each as the first layer (in this order)
 * that has a non-null value — so they may come from different layers. E.g. an override
 * of "Melaka" with no country attached still wins the city; if the active hotel that
 * night reports countryCode "MY", the day resolves to { city: "Melaka", countryCode: "MY" }.
 *
 * `resolutionAnchor` is separate from the city/country ladder: it carries the active
 * hotel's raw evidence (locality/district/legacy city string) whenever that evidence is
 * more granular than — or was demoted in favour of — the resolved city, tagged
 * `{ label, countryCode, source: 'hotel' }`. It comes ONLY from the active-hotel layer,
 * regardless of which layer actually won the city, and is NEVER carried forward from
 * `previousResolvedGeo` — anchors are per-day evidence, not carried state.
 *
 * Plan 26 W4.1 (owner decision D-26-2): the precedence above is UNCHANGED — `city`,
 * `countryCode`, and `resolutionAnchor` come out byte-identical to before this wave for
 * every input. This wave only ADDS a layer-source signal alongside them:
 * - `citySource` / `countrySource`: which named layer ('override'|'hotel'|'transit'|
 *   'previous'|'seed') supplied the winning city/country, or null if none did.
 * - `countryEvidenceCity`: the city the COUNTRY-winning layer itself named, or null when
 *   that layer named no city at all (the hotel-demote case, Rule 4 above — a hotel can
 *   keep its country while its city nulls out). This is deliberately NOT the same value
 *   as the winning `city` whenever country and city came from different layers — that
 *   divergence is exactly the F-26-10 signal: a free-text override ("冲绳") with no
 *   country attached, following a same-trip day in a different country, carries the
 *   PREVIOUS day's country forward even though nothing about 冲绳 said "China". Discovery
 *   (F-26-10) uses `countryEvidenceCity` to decline a country whose evidence names a
 *   different place than the winning city. Trip destination chips
 *   (`deriveTripDestinationPairsFromDays`) and `stops.js`'s geocoding-bias anchor
 *   (`getDayGeo`) deliberately keep cross-layer countries as-is and must NEVER apply that
 *   decline rule — cross-layer city/country is often correct (the Melaka+MY test below)
 *   and downstream behaviour for those two callers does not change in this wave.
 */
export function deriveDayGeo(day, bookings, previousResolvedGeo, tripScopes = []) {
  const overrideGeo = day.cityOverride
    ? { city: day.cityOverride, countryCode: day.cityOverrideCountry || null }
    : { city: null, countryCode: null };

  const activeHotel = activeHotelForNight(bookings, day.date);
  const hotelExtract = activeHotel
    ? extractGeoFromBooking(activeHotel, tripScopes)
    : { city: null, countryCode: null, anchor: null };
  const hotelGeo = { city: hotelExtract.city, countryCode: hotelExtract.countryCode };

  // D-40-27 (Plan 40): a journey moves the day's city on the day its last leg lands, to its final destination.
  const transitGeo = transitGeoForDay(day.date, bookings, tripScopes);

  const previousGeo = previousResolvedGeo || { city: null, countryCode: null };
  const seedGeo = { city: day.city, countryCode: day.cityCountry || null };

  // Tagged explicitly rather than by spreading previousGeo — previousGeo is the PREVIOUS
  // day's full deriveDayGeo() return (now carrying citySource/countrySource/
  // countryEvidenceCity of its own), and a spread would leak those stale keys into this
  // day's layer instead of this day's own city/countryCode pair.
  const layers = [
    { source: 'override', city: overrideGeo.city, countryCode: overrideGeo.countryCode },
    { source: 'hotel', city: hotelGeo.city, countryCode: hotelGeo.countryCode },
    { source: 'transit', city: transitGeo.city, countryCode: transitGeo.countryCode },
    { source: 'previous', city: previousGeo.city, countryCode: previousGeo.countryCode },
    { source: 'seed', city: seedGeo.city, countryCode: seedGeo.countryCode },
  ];
  const cityLayer = layers.find((l) => l.city) ?? null;
  const countryLayer = layers.find((l) => l.countryCode) ?? null;
  return {
    city: cityLayer?.city ?? null,
    countryCode: countryLayer?.countryCode ?? null,
    resolutionAnchor: hotelExtract.anchor ? { ...hotelExtract.anchor, source: 'hotel' } : null,
    citySource: cityLayer?.source ?? null,
    countrySource: countryLayer?.source ?? null,
    countryEvidenceCity: countryLayer?.city ?? null,
  };
}

// Plan 6 owner decision 5: destinations are derived from resolved day geo on every read,
// never stored. Migration 015 retired trips.destinations/destination_countries; do not
// restore them as competing truth.
//
// Derives the legacy trips.destinations/destinationCountries response shape from a list of
// {city, cityCountry} pairs, unique by city, first-seen-in-day-order; a country is paired
// with its city's first occurrence and dropped (not nulled) if absent, matching the prior
// stored-column shape (Plan 6 Wave 4).
//
// Callers MUST pass each day's override-aware RESOLVED geo (resolvedCity/resolvedCountry —
// same precedence deriveDayGeo/listDaysForTrip already compute), not the raw seed
// days.city/days.city_country: a real production trip's multi-city identity can come
// entirely from an active hotel booking (layer 2), with every day's raw seed sharing one
// city — a seed-only derivation would silently collapse such a trip to one destination.
// This is a read-time fallback used only when no explicit edit is in flight
// (createTrip/updateTrip echo the caller's own input instead — see below).
export function deriveTripDestinationPairsFromDays(days) {
  const seen = new Set();
  const pairs = [];
  for (const day of days) {
    const city = day.city;
    if (!city || seen.has(city)) continue;
    seen.add(city);
    pairs.push({ city, countryCode: day.cityCountry || null });
  }
  return pairs;
}

export function deriveTripDestinationsFromDays(days) {
  const pairs = deriveTripDestinationPairsFromDays(days);
  return {
    destinations: pairs.map((p) => p.city),
    destinationCountries: pairs.map((p) => p.countryCode).filter(Boolean),
  };
}

/**
 * Loads a trip's persisted destination scopes (trip_scopes rows — Plan 9 Wave 2 §2.1),
 * position-ordered. This is the durable "what destinations does this trip have" list,
 * independent of what any day row currently resolves to.
 * @param {string} tripId
 * @returns {Array<{label, countryCode, kind, placeId, boundsJson, source, position, canonicalKey}>}
 */
export function listTripScopes(tripId) {
  const db = getDb();
  return db.prepare(`
    SELECT label, country_code, kind, place_id, bounds_json, source, position, canonical_key
    FROM trip_scopes
    WHERE trip_id = ?
    ORDER BY position ASC
  `).all(tripId).map((row) => ({
    label: row.label,
    countryCode: row.country_code,
    kind: row.kind,
    placeId: row.place_id,
    boundsJson: row.bounds_json,
    source: row.source,
    position: row.position,
    canonicalKey: row.canonical_key,
  }));
}

function insertTripScope(db, tripId, { label, countryCode, kind, placeId, bounds, source, position, canonicalKey }) {
  db.prepare(`
    INSERT INTO trip_scopes (trip_id, label, country_code, kind, place_id, bounds_json, source, canonical_key, position)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    tripId,
    label,
    countryCode || null,
    kind || null,
    placeId || null,
    bounds ? JSON.stringify(bounds) : null,
    source,
    canonicalKey,
    position,
  );
}

// Writes one trip_scopes row per submitted chip, in the caller's transaction — used only
// by createTrip, where every chip is brand new (no reconcile needed against prior rows).
// Chips with a blank or duplicate canonicalKey are skipped (first-seen wins).
function seedTripScopesFromChips(db, tripId, destinationPairs) {
  const seenKeys = new Set();
  let position = 0;
  for (const pair of destinationPairs) {
    const canonicalKey = canonicalGeoKey(pair.city);
    if (!canonicalKey || seenKeys.has(canonicalKey)) continue;
    seenKeys.add(canonicalKey);
    insertTripScope(db, tripId, {
      label: pair.city,
      countryCode: pair.countryCode,
      kind: pair.kind,
      placeId: pair.placeId,
      bounds: pair.bounds,
      source: pair.kind === 'freetext' ? 'freetext' : 'picker',
      position,
      canonicalKey,
    });
    position += 1;
  }
}

// Plan 9 D1: a chip stores planning SCOPE vocabulary, never a day allocation. Adding a
// chip must not create, assign, or re-assign days.
//
// Reconciles a trip's persisted scope rows against a freshly submitted chip list
// (updateTrip's destination chip editor — Plan 9 Wave 2 §2.2). Days are never touched:
// this only adds/updates/removes trip_scopes rows. A submitted chip that matches an
// existing row's canonicalKey UPDATEs that row's position/label, and only overwrites
// country/kind/placeId/bounds when the submitted chip actually carries them — so
// re-submitting a chip the client loaded from `scopes` (which never carries bounds/
// placeId) doesn't wipe out bounds a previous picker selection stored. A submitted chip
// with no matching row is INSERTed fresh. Any existing row whose canonicalKey isn't in
// the new submitted set is DELETEd.
function reconcileTripScopes(db, tripId, destinationPairs) {
  const existingScopes = listTripScopes(tripId);
  const existingByKey = new Map(existingScopes.map((scope) => [scope.canonicalKey, scope]));

  const newKeys = new Set();
  const dedupedPairs = [];
  for (const pair of destinationPairs) {
    const canonicalKey = canonicalGeoKey(pair.city);
    if (!canonicalKey || newKeys.has(canonicalKey)) continue;
    newKeys.add(canonicalKey);
    dedupedPairs.push({ ...pair, canonicalKey });
  }

  for (const scope of existingScopes) {
    if (!newKeys.has(scope.canonicalKey)) {
      db.prepare('DELETE FROM trip_scopes WHERE trip_id = ? AND canonical_key = ?').run(tripId, scope.canonicalKey);
    }
  }

  const updateStmt = db.prepare(`
    UPDATE trip_scopes
    SET position = ?, label = ?, country_code = ?, kind = ?, place_id = ?, bounds_json = ?
    WHERE trip_id = ? AND canonical_key = ?
  `);

  dedupedPairs.forEach((pair, position) => {
    const existing = existingByKey.get(pair.canonicalKey);
    if (existing) {
      const providesBounds = pair.placeId || pair.bounds;
      updateStmt.run(
        position,
        pair.city,
        providesBounds ? (pair.countryCode || null) : existing.countryCode,
        providesBounds ? (pair.kind || null) : existing.kind,
        providesBounds ? (pair.placeId || null) : existing.placeId,
        providesBounds ? (pair.bounds ? JSON.stringify(pair.bounds) : null) : existing.boundsJson,
        tripId,
        pair.canonicalKey,
      );
    } else {
      insertTripScope(db, tripId, {
        label: pair.city,
        countryCode: pair.countryCode,
        kind: pair.kind,
        placeId: pair.placeId,
        bounds: pair.bounds,
        source: pair.kind === 'freetext' ? 'freetext' : 'picker',
        position,
        canonicalKey: pair.canonicalKey,
      });
    }
  });
}

/**
 * The single ordered destination-pair list. Stored scopes first (position
 * order, deduped by canonicalGeoKey), then any day-derived city not already covered.
 * Carries the source scope object (so geo resolution can reach its bounds_json) and the
 * canonicalKey (so geo resolution can match a representative stop coordinate).
 * mergeDestinationsWithScopes and buildDestinationsGeo both fold over this one ordered
 * list, which is what guarantees destinationsGeo stays index-aligned with destinations.
 * Saved places reads it directly because each city here keeps its own country, an
 * alignment mergeDestinationsWithScopes' two arrays lose.
 * @returns {Array<{city: string, countryCode: string|null, canonicalKey: string, scope: object|null}>}
 */
export function mergeDestinationPairs(storedScopes, dayDerivedPairs) {
  const seenKeys = new Set();
  const pairs = [];
  for (const scope of storedScopes || []) {
    const canonicalKey = scope.canonicalKey || canonicalGeoKey(scope.label);
    if (!canonicalKey || seenKeys.has(canonicalKey)) continue;
    seenKeys.add(canonicalKey);
    pairs.push({ city: scope.label, countryCode: scope.countryCode || null, canonicalKey, scope });
  }
  for (const pair of dayDerivedPairs || []) {
    const canonicalKey = canonicalGeoKey(pair.city);
    if (!canonicalKey || seenKeys.has(canonicalKey)) continue;
    seenKeys.add(canonicalKey);
    pairs.push({ city: pair.city, countryCode: pair.countryCode || null, canonicalKey, scope: null });
  }
  return pairs;
}

/**
 * Combines a trip's persisted scopes with its day-derived resolved pairs into the
 * legacy trips.destinations/destinationCountries response shape (Plan 9 Wave 2 §2.2).
 * Stored scopes come first, in position order — they are the durable, user-edited
 * destination list — followed by any day-resolved city not already covered (dedup by
 * canonicalGeoKey), so a city only ever reached via booking resolution (never an
 * explicit chip) still surfaces. destinationCountries preserves the legacy
 * pairs.map(p => p.countryCode).filter(Boolean) shape/quirk exactly — a scope's country
 * comes from its own country_code.
 * @param {Array<{label, countryCode, canonicalKey}>} storedScopes
 * @param {Array<{city, countryCode}>} dayDerivedPairs
 * @returns {{destinations: string[], destinationCountries: string[]}}
 */
export function mergeDestinationsWithScopes(storedScopes, dayDerivedPairs) {
  const pairs = mergeDestinationPairs(storedScopes, dayDerivedPairs);
  return {
    destinations: pairs.map((p) => p.city),
    destinationCountries: pairs.map((p) => p.countryCode).filter(Boolean),
  };
}

/**
 * Per-destination geography for the trips list response (Plan 22 W1). Ordered
 * identically to mergeDestinationsWithScopes().destinations. Coordinate ladder:
 * (a) stored-scope bounds centroid (wgs84), (b) representative stop coord for a
 * day-derived city (stop's own coordinate_system), (c) null. A null coordinate is
 * a valid, handled value.
 * @param {Array} storedScopes  listTripScopes() rows ({label, countryCode, boundsJson, canonicalKey, ...})
 * @param {Array} dayDerivedPairs  deriveTripDestinationPairsFromDays() output ({city, countryCode})
 * @param {Map<string,{lat:number,lng:number,coordinateSystem:string}>} stopCoordByCityKey
 * @returns {Array<{name:string, countryCode:string|null, lat:number|null, lng:number|null, coordinateSystem:string|null}>}
 */
export function buildDestinationsGeo(storedScopes, dayDerivedPairs, stopCoordByCityKey) {
  const pairs = mergeDestinationPairs(storedScopes, dayDerivedPairs);
  return pairs.map((pair) => {
    let lat = null; let lng = null; let coordinateSystem = null;
    const centroid = pair.scope ? boundsCentroid(pair.scope.boundsJson, pair.scope.label) : null;
    if (centroid) {
      lat = centroid.lat; lng = centroid.lng; coordinateSystem = 'wgs84';
    } else {
      const stop = stopCoordByCityKey.get(pair.canonicalKey);
      if (stop) { lat = stop.lat; lng = stop.lng; coordinateSystem = stop.coordinateSystem; }
    }
    return { name: pair.city, countryCode: pair.countryCode || null, lat, lng, coordinateSystem };
  });
}

// The one place a trip's destinationsGeo is built, shared by the trips list and the trip
// detail (and so the MCP get_trip), so the two can never disagree.
//
// Representative stop coordinate per resolved-city key — first usable stop wins
// (date, then sort order). Skips non-finite coords and 'unknown'/null coordinate
// systems (a schematic node needs a trustworthy point; unknown-system coords are
// not render-trustworthy per coordinates.js's own toDisplayCoordinates rule).
// Also skips 'transit' stops (flights/trains): a transit pin is the *route*, not a
// place — its coordinate is the origin/arrival end (e.g. a train "Chengdu → Chongqing"
// pinned at the Chengdu end), so it must never stand in for a destination centroid.
// This is a Trips-Home-cover concern ONLY; the day's resolvedCity (its header) is
// already decided upstream in listDaysForTrip and is not affected by this filter.
export function buildTripDestinationsGeo(db, tripId, days, storedScopes, dayDerivedPairs) {
  const dayCityKeyById = new Map(days.map((d) => [d.id, canonicalGeoKey(d.resolvedCity)]));
  const stopRows = db.prepare(`
    SELECT s.day_id, s.lat, s.lng, s.coordinate_system, s.type
    FROM stops s
    JOIN days d ON d.id = s.day_id
    WHERE d.trip_id = ?
    ORDER BY d.date ASC, s.sort_order ASC, s.created_at ASC
  `).all(tripId);
  const stopCoordByCityKey = new Map();
  for (const s of stopRows) {
    const key = dayCityKeyById.get(s.day_id);
    if (!key || stopCoordByCityKey.has(key)) continue;
    if (s.type === 'transit') continue;
    if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
    if (!s.coordinate_system || s.coordinate_system === 'unknown') continue;
    stopCoordByCityKey.set(key, { lat: s.lat, lng: s.lng, coordinateSystem: s.coordinate_system });
  }
  return buildDestinationsGeo(storedScopes, dayDerivedPairs, stopCoordByCityKey);
}

export function assertTripAccess(userId, tripId) {
  const db = getDb();
  const trip = db.prepare(`
    SELECT t.*
    FROM trips t
    LEFT JOIN trip_collaborators tc ON tc.trip_id = t.id
    WHERE t.id = ?
      AND (t.owner_id = ? OR tc.user_id = ?)
    LIMIT 1
  `).get(tripId, userId, userId);

  if (!trip) {
    throw Object.assign(new Error('Trip not found'), { status: 404 });
  }

  return trip;
}

export function assertDayAccess(userId, dayId) {
  const db = getDb();
  const row = db.prepare(`
    SELECT d.*, t.owner_id
    FROM days d
    JOIN trips t ON t.id = d.trip_id
    LEFT JOIN trip_collaborators tc ON tc.trip_id = t.id
    WHERE d.id = ?
      AND (t.owner_id = ? OR tc.user_id = ?)
    LIMIT 1
  `).get(dayId, userId, userId);

  if (!row) {
    throw Object.assign(new Error('Day not found'), { status: 404 });
  }

  return row;
}

export function assertStopAccess(userId, stopId) {
  const db = getDb();
  const row = db.prepare(`
    SELECT s.*, d.trip_id
    FROM stops s
    JOIN days d ON d.id = s.day_id
    JOIN trips t ON t.id = d.trip_id
    LEFT JOIN trip_collaborators tc ON tc.trip_id = t.id
    WHERE s.id = ?
      AND (t.owner_id = ? OR tc.user_id = ?)
    LIMIT 1
  `).get(stopId, userId, userId);

  if (!row) {
    throw Object.assign(new Error('Stop not found'), { status: 404 });
  }

  return row;
}

export function assertBookingAccess(userId, bookingId) {
  const db = getDb();
  const row = db.prepare(`
    SELECT b.*
    FROM bookings b
    JOIN trips t ON t.id = b.trip_id
    LEFT JOIN trip_collaborators tc ON tc.trip_id = t.id
    WHERE b.id = ?
      AND (t.owner_id = ? OR tc.user_id = ?)
    LIMIT 1
  `).get(bookingId, userId, userId);

  if (!row) {
    throw Object.assign(new Error('Booking not found'), { status: 404 });
  }

  return row;
}

export function listTripsForUser(userId, { today = toIsoDate(new Date()) } = {}) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT DISTINCT t.*
    FROM trips t
    LEFT JOIN trip_collaborators tc ON tc.trip_id = t.id
    WHERE t.owner_id = ? OR tc.user_id = ?
    ORDER BY t.start_date ASC, t.created_at ASC
  `).all(userId, userId);

  return rows.map((row) => {
    const bookings = listBookingsForTrip(row.id);
    const days = listDaysForTrip(row.id, userId, bookings);
    const storedScopes = listTripScopes(row.id);
    const dayDerivedPairs = deriveTripDestinationPairsFromDays(
      days.map((d) => ({ city: d.resolvedCity, cityCountry: d.resolvedCountry })),
    );
    const { destinations, destinationCountries } = mergeDestinationsWithScopes(storedScopes, dayDerivedPairs);

    const destinationsGeo = buildTripDestinationsGeo(db, row.id, days, storedScopes, dayDerivedPairs);
    return mapTrip(row, today, destinations, destinationCountries, destinationsGeo);
  });
}

// prewarmDiscovery: D-35-3 starts every stored scope's Discovery catalogue once the trip has
// committed. The MCP apply path passes false, for two reasons. The MCP path never calls
// Anthropic (DECISIONS.md, Plan 28 cost boundary). And it calls createTrip inside its own
// all-or-nothing transaction (D-28-3), which has not committed when this returns, so a
// kick here could mint catalogue rows for a trip that then rolls back. An MCP-created trip
// warms when the traveller opens it (Day 1) or next saves its destination chips.
export function createTrip(userId, input, { prewarmDiscovery = true } = {}) {
  const db = getDb();
  const title = input.title?.trim();
  const startDate = input.startDate;
  const endDate = input.endDate;

  if (!title || !startDate || !endDate) {
    throw Object.assign(new Error('title, startDate, and endDate are required'), {
      status: 400,
    });
  }

  if (endDate < startDate) {
    throw Object.assign(new Error('endDate must be on or after startDate'), {
      status: 400,
    });
  }

  const destinationPairs = normalizeDestinationPairs(input.destinations);
  const destinations = destinationPairs.map((pair) => pair.city);
  const legacyCountries = normalizeArray(input.destinationCountries)
    .map((raw) => countryCodeFromName(raw) ?? raw);
  const pairCountries = destinationPairs.map((pair) => pair.countryCode).filter(Boolean);
  const destinationCountries = legacyCountries.length ? legacyCountries : pairCountries;
  // Scope rows carry each chip's own countryCode; the legacy destinationCountries array
  // (a separate, positional list some older callers still send) fills in only when a
  // given pair has no embedded country of its own.
  const scopeSeedPairs = destinationPairs.map((pair, index) => ({
    ...pair,
    countryCode: pair.countryCode || destinationCountries[index] || null,
  }));
  const interestTags = normalizeArray(input.interestTags);
  // Plan 9 D4: every created day seeds from chip #1. An even split across chips was
  // evaluated and rejected — it guesses an itinerary the traveller has not made yet.
  const defaultCity = destinations[0] || title;
  const defaultCityCountry = destinationPairs[0]?.countryCode || destinationCountries[0] || null;
  const tripDates = eachDate(startDate, endDate);

  const create = db.transaction(() => {
    const trip = db.prepare(`
      INSERT INTO trips (
        title, owner_id, start_date, end_date,
        travellers, interest_tags, pace, status
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 'upcoming')
      RETURNING id
    `).get(
      title,
      userId,
      startDate,
      endDate,
      input.travellers || 'couple',
      JSON.stringify(interestTags),
      input.pace || 'moderate',
    );

    const insertDay = db.prepare(`
      INSERT INTO days (trip_id, date, city, phase, hotel, theme, color_code, city_country)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const date of tripDates) {
      insertDay.run(
        trip.id,
        date,
        defaultCity,
        null,
        null,
        null,
        null,
        defaultCityCountry,
      );
    }

    seedTripScopesFromChips(db, trip.id, scopeSeedPairs);

    return trip.id;
  });

  const tripId = create();
  if (prewarmDiscovery) prewarmTripScopes(db, listTripScopes(tripId), { tripId, actor: userId });
  return getTripDetail(tripId, userId);
}

const SUMMARY_CURRENCY_RE = /^[A-Z]{3}$/;

// prewarmDiscovery: as for createTrip above; false when the caller's own transaction may still roll back.
export function updateTrip(userId, tripId, input, { prewarmDiscovery = true } = {}) {
  const db = getDb();
  const existingRow = assertTripAccess(userId, tripId);

  const title = input.title?.trim() || existingRow.title;
  const travellers = input.travellers || existingRow.travellers;
  const pace = input.pace || existingRow.pace;

  let summaryCurrency = existingRow.summary_currency;
  if (input.summaryCurrency !== undefined) {
    if (input.summaryCurrency === null) {
      summaryCurrency = null;
    } else if (typeof input.summaryCurrency === 'string' && SUMMARY_CURRENCY_RE.test(input.summaryCurrency.trim().toUpperCase())) {
      summaryCurrency = input.summaryCurrency.trim().toUpperCase();
    } else {
      throw Object.assign(new Error('summaryCurrency must be a 3-letter ISO currency code or null'), { status: 400 });
    }
  }
  const interestTags = input.interestTags !== undefined
    ? normalizeArray(input.interestTags)
    : parseJson(existingRow.interest_tags, []);

  // Destination chip-list edit (Plan 9 Wave 2 §2.2): reconciles the trip's persisted
  // trip_scopes rows against the submitted chip list — days are NEVER rewritten by a
  // chip edit (the old positional rename/removal heuristic that rewrote days.city/
  // city_country on matching-seed days is removed; see git history for that block).
  // When `destinations` isn't part of this input, no reconcile runs and getTripDetail's
  // scope+day merge reflects whatever scopes already exist.
  //
  // Plan 6 owner decision 1: editing the chip list rewrites the SEED layer only. Days
  // carrying an override, and every derivation layer above seed, are deliberately left
  // untouched.
  if (input.destinations !== undefined) {
    const newPairs = normalizeDestinationPairs(input.destinations);
    const reconcile = db.transaction(() => {
      reconcileTripScopes(db, tripId, newPairs);
    });
    reconcile();
  }

  let newEndDate = existingRow.end_date;
  let newStartDate = existingRow.start_date;

  if (input.startDate && input.startDate !== existingRow.start_date) {
    if (input.startDate > existingRow.start_date) {
      // Block shortening from the front if any removed day has stops
      const blockedDay = db.prepare(`
        SELECT d.date FROM days d
        JOIN stops s ON s.day_id = d.id
        WHERE d.trip_id = ? AND d.date < ?
        ORDER BY d.date ASC LIMIT 1
      `).get(tripId, input.startDate);

      if (blockedDay) {
        throw Object.assign(
          new Error(`Cannot shorten trip — ${blockedDay.date} has stops. Remove them first.`),
          { status: 400 },
        );
      }
      db.prepare('DELETE FROM days WHERE trip_id = ? AND date < ?').run(tripId, input.startDate);
      newStartDate = input.startDate;
    } else {
      // Extension backward — seed new days from the day that is currently first,
      // not the trip's first destination (that day's city may have been overridden
      // or derived from a later booking and no longer matches destinations[0]).
      const firstDay = db.prepare('SELECT city, city_country FROM days WHERE trip_id = ? AND date = ?').get(tripId, existingRow.start_date);
      const seedCity = firstDay?.city || existingRow.title;
      const seedCountry = firstDay?.city_country || null;
      const beforeCurrent = new Date(`${existingRow.start_date}T00:00:00Z`);
      beforeCurrent.setUTCDate(beforeCurrent.getUTCDate() - 1);
      const newDates = eachDate(input.startDate, beforeCurrent.toISOString().slice(0, 10));
      const insertDay = db.prepare('INSERT INTO days (trip_id, date, city, city_country) VALUES (?, ?, ?, ?)');
      for (const date of newDates) {
        insertDay.run(tripId, date, seedCity, seedCountry);
      }
      newStartDate = input.startDate;
    }
  }

  if (input.endDate && input.endDate !== existingRow.end_date) {
    if (input.endDate < existingRow.end_date) {
      // Block shortening if any removed day has stops
      const blockedDay = db.prepare(`
        SELECT d.date FROM days d
        JOIN stops s ON s.day_id = d.id
        WHERE d.trip_id = ? AND d.date > ?
        ORDER BY d.date DESC LIMIT 1
      `).get(tripId, input.endDate);

      if (blockedDay) {
        throw Object.assign(
          new Error(`Cannot shorten trip — ${blockedDay.date} has stops. Remove them first.`),
          { status: 400 },
        );
      }
      db.prepare('DELETE FROM days WHERE trip_id = ? AND date > ?').run(tripId, input.endDate);
      newEndDate = input.endDate;
    } else {
      // Extension forward — seed from the day that is currently last (fixes the prior
      // defect of seeding from destinations[0], which is wrong once the trip's real
      // last-day city has diverged from its first destination, e.g. a multi-city trip).
      const lastDay = db.prepare('SELECT city, city_country FROM days WHERE trip_id = ? AND date = ?').get(tripId, existingRow.end_date);
      const seedCity = lastDay?.city || existingRow.title;
      const seedCountry = lastDay?.city_country || null;
      const afterCurrent = new Date(`${existingRow.end_date}T00:00:00Z`);
      afterCurrent.setUTCDate(afterCurrent.getUTCDate() + 1);
      const newDates = eachDate(afterCurrent.toISOString().slice(0, 10), input.endDate);
      const insertDay = db.prepare('INSERT INTO days (trip_id, date, city, city_country) VALUES (?, ?, ?, ?)');
      for (const date of newDates) {
        insertDay.run(tripId, date, seedCity, seedCountry);
      }
      newEndDate = input.endDate;
    }
  }

  db.prepare(`
    UPDATE trips SET title = ?, travellers = ?, interest_tags = ?, pace = ?, start_date = ?, end_date = ?, summary_currency = ?
    WHERE id = ?
  `).run(
    title, travellers, JSON.stringify(interestTags), pace, newStartDate, newEndDate, summaryCurrency, tripId,
  );

  // D-35-3: the scope-save path. Kicked once the reconcile has committed, and after the date edit so the
  // AI region lock reads the trip as saved; scopes already fresh or generating are skipped inside.
  if (prewarmDiscovery && input.destinations !== undefined) {
    prewarmTripScopes(db, listTripScopes(tripId), { tripId, actor: userId });
  }

  return getTripDetail(tripId, userId);
}

export function listBookingsForTrip(tripId) {
  return getDb().prepare(`
    SELECT *
    FROM bookings
    WHERE trip_id = ?
    ORDER BY COALESCE(start_datetime, end_datetime, created_at) ASC, created_at ASC
  `).all(tripId).map(mapBooking);
}

// One grouped query for the whole trip — never per-booking, and never via listExpenses
// (its FX-stamping budget would tax every trip-detail load). MIN() columns are only
// trusted when count = 1, where they identify the sole linked expense exactly.
// Duplicated from bookings.js's identical helper rather than shared across files —
// this module already keeps its own booking serializer (mapBooking) independent of
// bookings.js's (formatBooking); the aggregate follows the same local convention.
function computeBookingExpenseSummaries(tripId) {
  const rows = getDb().prepare(`
    SELECT booking_id, COUNT(*) AS count,
           MIN(id) AS only_expense_id, MIN(amount) AS only_amount, MIN(currency) AS only_currency
    FROM expenses WHERE trip_id = ? AND booking_id IS NOT NULL
    GROUP BY booking_id
  `).all(tripId);

  const map = new Map();
  for (const row of rows) {
    map.set(row.booking_id, {
      count: row.count,
      single: row.count === 1
        ? { expenseId: row.only_expense_id, amount: row.only_amount, currency: row.only_currency }
        : null,
    });
  }
  return map;
}

export function listDaysForTrip(tripId, userId, bookings = []) {
  assertTripAccess(userId, tripId);
  const db = getDb();
  const rows = db.prepare(`
    SELECT d.*, COUNT(s.id) AS stop_count
    FROM days d
    LEFT JOIN stops s ON s.day_id = d.id
    WHERE d.trip_id = ?
    GROUP BY d.id
    ORDER BY d.date ASC
  `).all(tripId);

  const tripScopes = buildTripScopes(
    rows.map((row) => ({ city: row.city, cityOverride: row.city_override })),
    listTripScopes(tripId),
  );

  let previousResolvedGeo = null;
  return rows.map((row, index) => {
    const day = {
      id: row.id,
      tripId: row.trip_id,
      date: row.date,
      city: row.city,
      cityOverride: row.city_override ?? null,
      cityCountry: row.city_country ?? null,
      cityOverrideCountry: row.city_override_country ?? null,
      phase: row.phase,
      hotel: row.hotel,
      theme: row.theme,
      colorCode: row.color_code,
      stopCount: row.stop_count,
      dayIndex: index,
    };
    const geo = deriveDayGeo(day, bookings, previousResolvedGeo, tripScopes);
    previousResolvedGeo = geo;
    return {
      ...day,
      resolvedCity: geo.city,
      resolvedCountry: geo.countryCode,
      resolutionAnchor: geo.resolutionAnchor,
      resolvedCitySource: geo.citySource,
      resolvedCountrySource: geo.countrySource,
      resolvedCountryEvidenceCity: geo.countryEvidenceCity,
    };
  });
}

// owner decision 2026-12-22 (arrival pins): a batch's not-yet-written bookings count toward a day's geography as they will once saved.
// Stamped later than any stored row, and alike, as one transaction's inserts are; merged in listBookingsForTrip's order.
const PENDING_CREATED_AT = '9999-12-31 23:59:59';

// D-45-1 (Plan 45): a pending booking carrying a stored booking's id is a change to it, so it stands in for that row.
function withPendingBookings(saved, pending) {
  if (pending.length === 0) return saved;
  const savedById = new Map(saved.map((booking) => [booking.id, booking]));
  const changedIds = new Set(pending.map((booking) => booking.id).filter((id) => savedById.has(id)));
  const stored = saved.filter((booking) => !changedIds.has(booking.id));
  const rows = pending.map((booking, index) => (changedIds.has(booking.id)
    ? { ...booking, createdAt: savedById.get(booking.id).createdAt }
    : { ...booking, id: `pending:${index}`, createdAt: PENDING_CREATED_AT }));
  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const when = (booking) => booking.startDatetime || booking.endDatetime || booking.createdAt;
  return [...stored, ...rows].sort((a, b) => compare(when(a), when(b)) || compare(a.createdAt, b.createdAt));
}

/**
 * Derives {city, countryCode} for a single day by id — loads the trip's bookings and
 * walks the day sequence up to (and including) the target date so layer 4 (previous-day
 * carry) is correct. Used by geocoding-bias callers that only have a dayId, not a full
 * pre-loaded day list (stops.js). `pendingBookings` (API shape) are bookings about to be written.
 */
export function getDayGeo(dayId, { pendingBookings = [] } = {}) {
  const db = getDb();
  const targetDay = db.prepare('SELECT * FROM days WHERE id = ?').get(dayId);
  if (!targetDay) {
    return {
      city: null,
      countryCode: null,
      resolutionAnchor: null,
      citySource: null,
      countrySource: null,
      countryEvidenceCity: null,
    };
  }

  const bookings = withPendingBookings(listBookingsForTrip(targetDay.trip_id), pendingBookings);
  // Scopes are built from ALL of the trip's days (not just the ones up to the target
  // date) — a hotel evidence match should still be able to promote via a scope defined
  // by a later day — but the fold itself only replays days up to and including the
  // target date, so layer 4 (previous-day carry) stays correct.
  const allRows = db.prepare('SELECT * FROM days WHERE trip_id = ? ORDER BY date ASC').all(targetDay.trip_id);
  const tripScopes = buildTripScopes(
    allRows.map((row) => ({ city: row.city, cityOverride: row.city_override })),
    listTripScopes(targetDay.trip_id),
  );
  const rows = allRows.filter((row) => row.date <= targetDay.date);

  let previousResolvedGeo = null;
  let geo = {
    city: null,
    countryCode: null,
    resolutionAnchor: null,
    citySource: null,
    countrySource: null,
    countryEvidenceCity: null,
  };
  for (const row of rows) {
    const day = {
      date: row.date,
      city: row.city,
      cityOverride: row.city_override ?? null,
      cityCountry: row.city_country ?? null,
      cityOverrideCountry: row.city_override_country ?? null,
    };
    geo = deriveDayGeo(day, bookings, previousResolvedGeo, tripScopes);
    previousResolvedGeo = geo;
  }
  return geo;
}

// `pendingBookings` (API shape) are bookings not yet written, counted as they will be once saved.
export function getTripDetail(tripId, userId, { today = toIsoDate(new Date()), pendingBookings = [] } = {}) {
  const tripRow = assertTripAccess(userId, tripId);
  const db = getDb();

  // Load bookings first so deriveDayGeo can use them when building days
  const bookings = withPendingBookings(listBookingsForTrip(tripId), pendingBookings);

  const days = listDaysForTrip(tripId, userId, bookings);

  const storedScopes = listTripScopes(tripId);
  const dayDerivedPairs = deriveTripDestinationPairsFromDays(
    days.map((d) => ({ city: d.resolvedCity, cityCountry: d.resolvedCountry })),
  );
  const { destinations, destinationCountries } = mergeDestinationsWithScopes(storedScopes, dayDerivedPairs);
  const destinationsGeo = buildTripDestinationsGeo(db, tripId, days, storedScopes, dayDerivedPairs);
  const trip = mapTrip(tripRow, today, destinations, destinationCountries, destinationsGeo);
  trip.scopes = storedScopes.map((scope) => ({
    label: scope.label,
    countryCode: scope.countryCode,
    kind: scope.kind,
    source: scope.source,
  }));

  const stops = db.prepare(`
    SELECT *
    FROM stops
    WHERE day_id IN (SELECT id FROM days WHERE trip_id = ?)
    ORDER BY sort_order ASC, created_at ASC
  `).all(tripId).map(mapStop);
  const stopsByDay = new Map(days.map((day) => [day.id, []]));

  for (const stop of stops) {
    if (!stopsByDay.has(stop.dayId)) stopsByDay.set(stop.dayId, []);
    stopsByDay.get(stop.dayId).push(stop);
  }

  // Attached only here, right before serialization to the client — listBookingsForTrip
  // itself stays a plain read used internally by geo derivation (days.js, getDayGeo,
  // share.js), which have no use for the aggregate and shouldn't pay for the extra query.
  const expenseSummaries = computeBookingExpenseSummaries(tripId);

  // D-41-2 (Plan 41): each day's time zone, derived beside its geography and never stored; a day that
  // answers nothing takes the previous day's zone, in date order.
  let previousZone = null;
  const dayZones = new Map();
  for (const day of days) {
    previousZone = deriveDayZone({
      date: day.date,
      countryCode: day.resolvedCountry,
      activeHotel: activeHotelForNight(bookings, day.date),
      chains: journeyChainsOf(bookings),
      stops: stopsByDay.get(day.id) || [],
      previousZone,
    });
    dayZones.set(day.id, previousZone);
  }

  return {
    trip,
    days: days.map((day) => ({
      ...day,
      timeZone: dayZones.get(day.id),
      stops: stopsByDay.get(day.id) || [],
    })),
    bookings: bookings.map((booking) => ({
      ...booking,
      expenseSummary: expenseSummaries.get(booking.id) || null,
    })),
    // D-40-10 (Plan 40): derived on every read, never stored.
    journeys: deriveJourneys(bookings),
  };
}

export function deleteTrip(userId, tripId) {
  const trip = assertTripAccess(userId, tripId);
  if (trip.owner_id !== userId) {
    throw Object.assign(new Error('Only the trip owner can delete this trip'), { status: 403 });
  }
  const db = getDb();
  db.prepare('DELETE FROM trips WHERE id = ?').run(tripId);
  return { deleted: true };
}

// Shared resolver call behind both resolveCountryForCityText and
// suggestCountryForDestinationText below (Plan 26 W4.6/W4.7/W4.8). Both need "what country
// is this typed place text in", both go through the same trailing-comma-segment name match
// first and the same single resolvePlace call — the ONLY thing that differs between the two
// callers is what they're ALLOWED TO DO with the answer (silently decide vs. pre-fill a
// control a human must confirm), and that difference is deliberately left visible in each
// wrapper's own body rather than folded into a shared parameter, so a reader can see the
// authority level without cross-referencing a flag.
//
// No `priority` here — both callers await this inline while the user watches a spinner
// (updateDayCityOverride below) or a live SSE stream (routes/discovery.js), so it
// deliberately keeps resolvePlace's default 'interactive' priority (W1.1). Do not pass
// escalateWeakHit, onAttempt, or refreshCache either — those are non-interactive opt-ins
// that a structural test asserts stay out of this call path.
async function resolveCityTextCountryHit(cityText) {
  if (!cityText) return { fromName: null, resolution: null };
  const fromName = countryCodeFromName(cityText);
  if (fromName) return { fromName, resolution: null };

  try {
    const resolution = await resolvePlace({ queryText: cityText, city: cityText });
    return { fromName: null, resolution };
  } catch {
    return { fromName: null, resolution: null };
  }
}

// Resolves a typed place-text's country for DURABLE day geography
// (updateDayCityOverride below writes the result into city_override_country, which feeds
// map tiles, deep-link provider selection and geocoding bias for the rest of the trip). This
// is the ONLY caller in the codebase allowed to let a geocoder hit silently DECIDE a country
// — every other caller must treat its answer as a pre-fill a human confirms (see
// suggestCountryForDestinationText below). Requires a 'resolved' hit — Plan 26 W4.3. W2.1
// narrowed the *labelling* of weak matches to 'estimated' but this function never looked at
// the label, so it was still accepting a guess as if it were a fact; a null country is the
// honest answer, and the precedence chain in deriveDayGeo already tolerates a null-country
// day (falls through to the next layer). Do not loosen this gate to match
// suggestCountryForDestinationText's — a wrong country here is silent and durable, not a
// re-askable prompt. Unchanged by Plan 26 W4.7/W4.8.
export async function resolveCountryForCityText(cityText) {
  const { fromName, resolution } = await resolveCityTextCountryHit(cityText);
  if (fromName) return fromName;
  if (resolution?.locationStatus !== 'resolved') return null;
  return resolution.countryCode || null;
}

// Suggests (never decides) a typed destination's country, for pre-filling the
// country_required confirmation control in routes/discovery.js. Accepts a country from ANY
// resolver hit, regardless of locationStatus/confidence — Plan 26 W4.7 first tried using this
// signal to silently ADOPT a country for catalogue creation and W4.8 (F-26-33) reversed that:
// live QA found a deliberately-garbage destination ("qwxzptlkvv") missed on Nominatim, fell
// through to Google Places, and weak-matched an unrelated business ("Equinix Singapore") at
// the exact same locationStatus/confidence ('estimated'/0.55) that correct weak hits like
// Kaohsiung/Chongqing/Suzhou/Chengdu/冲绳 also carry. No threshold on this signal can tell
// those apart — it was silently creating a junk `qwxzptlkvv|SG` catalogue row and spending a
// paid Google call plus a Claude generation, exactly the failure class W4.5 exists to
// prevent. So this function's answer may ONLY ever pre-select a value in a dropdown a human
// actively confirms (routes/discovery.js's country_required decline) — it must never again be
// used to create a destination row or spend a provider/Claude call on its own authority. Do
// NOT share this function's leniency with resolveCountryForCityText above, and do NOT call
// this function anywhere that skips the human-confirmation step.
export async function suggestCountryForDestinationText(destinationText) {
  const { fromName, resolution } = await resolveCityTextCountryHit(destinationText);
  if (fromName) return fromName;
  return resolution?.countryCode || null;
}

export async function updateDayCityOverride(userId, tripId, date, cityOverride) {
  assertTripAccess(userId, tripId);
  const db = getDb();
  const cityOverrideCountry = await resolveCountryForCityText(cityOverride);
  const result = db.prepare(`
    UPDATE days SET city_override = ?, city_override_country = ? WHERE trip_id = ? AND date = ?
    RETURNING id, date, city_override, city_override_country
  `).get(cityOverride ?? null, cityOverrideCountry, tripId, date);
  if (!result) throw Object.assign(new Error('Day not found'), { status: 404 });
  return {
    date: result.date,
    cityOverride: result.city_override,
    cityOverrideCountry: result.city_override_country,
  };
}
