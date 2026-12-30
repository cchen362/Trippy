import { find as tzFind } from 'geo-tz';
import { config } from '../config.js';
import { searchPhotos } from './unsplash.js';
import { gcj02ToWgs84 } from './coordinates.js';
import { canonicalGeoKey } from '../utils/geoIdentity.js';
import { countryCodeFromName } from '../utils/countries.js';

export async function lookupHotelPredictions(input, sessionToken) {
  const query = input?.trim();
  if (!query || query.length < 2) {
    throw Object.assign(new Error('Hotel query must be at least 2 characters'), {
      status: 400,
    });
  }

  if (!config.googlePlacesKey) {
    throw Object.assign(new Error('Google Places API key is not configured'), {
      status: 503,
    });
  }

  const response = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': config.googlePlacesKey,
    },
    body: JSON.stringify({
      input: query,
      includedPrimaryTypes: ['lodging'],
      languageCode: 'en',
      ...(sessionToken ? { sessionToken } : {}),
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw Object.assign(new Error(body || 'Google Places lookup failed'), {
      status: 502,
    });
  }

  const payload = await response.json();
  return (payload.suggestions || [])
    .map((suggestion) => suggestion.placePrediction)
    .filter(Boolean)
    .map((prediction) => ({
      place: prediction.place,
      placeId: prediction.placeId,
      text: prediction.text?.text || prediction.structuredFormat?.mainText?.text || '',
      mainText: prediction.structuredFormat?.mainText?.text || '',
      secondaryText: prediction.structuredFormat?.secondaryText?.text || '',
    }));
}

export async function lookupPlacePredictions(input, sessionToken, near) {
  const query = input?.trim();
  if (!query || query.length < 3) {
    throw Object.assign(new Error('Place query must be at least 3 characters'), {
      status: 400,
    });
  }

  if (!config.googlePlacesKey) {
    throw Object.assign(new Error('Google Places API key is not configured'), {
      status: 503,
    });
  }

  const biasedQuery = near?.trim() ? `${query}, ${near.trim()}` : query;

  const response = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': config.googlePlacesKey,
    },
    body: JSON.stringify({
      input: biasedQuery,
      languageCode: 'en',
      ...(sessionToken ? { sessionToken } : {}),
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw Object.assign(new Error(body || 'Google Places lookup failed'), {
      status: 502,
    });
  }

  const payload = await response.json();
  return (payload.suggestions || [])
    .map((suggestion) => suggestion.placePrediction)
    .filter(Boolean)
    .map((prediction) => ({
      place: prediction.place,
      placeId: prediction.placeId,
      text: prediction.text?.text || prediction.structuredFormat?.mainText?.text || '',
      mainText: prediction.structuredFormat?.mainText?.text || '',
      secondaryText: prediction.structuredFormat?.secondaryText?.text || '',
    }));
}

export async function lookupHotelDetails(placeId, sessionToken) {
  const normalizedPlaceId = placeId?.trim();
  if (!normalizedPlaceId) {
    throw Object.assign(new Error('placeId is required'), { status: 400 });
  }

  if (!config.googlePlacesKey) {
    throw Object.assign(new Error('Google Places API key is not configured'), {
      status: 503,
    });
  }

  // sessionToken on the details call signals Google this completes the session — billing discount applied.
  // languageCode=en keeps structured address evidence in English (the matching plane) regardless of
  // Google's per-place default language — see Plan 9 §0 fact 1 (CJK/romanized evidence bug).
  const detailsParams = new URLSearchParams({ languageCode: 'en' });
  if (sessionToken) detailsParams.set('sessionToken', sessionToken);
  const detailsUrl = `https://places.googleapis.com/v1/places/${encodeURIComponent(normalizedPlaceId)}?${detailsParams.toString()}`;
  const response = await fetch(detailsUrl, {
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': config.googlePlacesKey,
      'X-Goog-FieldMask': 'id,displayName,formattedAddress,addressComponents,location',
    },
  });

  if (!response.ok) {
    const body = await response.text();
    throw Object.assign(new Error(body || 'Google Places details lookup failed'), {
      status: 502,
    });
  }

  const place = await response.json();
  const hasLocation = place.location?.latitude != null && place.location?.longitude != null;
  let lat = hasLocation ? place.location.latitude : null;
  let lng = hasLocation ? place.location.longitude : null;

  // Google Places returns GCJ-02 ("Mars") coordinates for mainland-China results, but
  // reports true WGS-84 for Hong Kong/Macau/Taiwan. Gate strictly on the country
  // component (not a bounding-box check) so HK/MO/TW — which fall inside the China
  // bbox geographically — are never double-converted. This function backs hotel
  // bookings, the manual place-search add, and the Map tab search, so fixing here
  // covers all three callers.
  const countryCode = extractCountryCodeFromAddressComponents(place.addressComponents);
  if (hasLocation && countryCode === 'CN') {
    const converted = gcj02ToWgs84(lat, lng);
    lat = converted.lat;
    lng = converted.lng;
  }

  const tz = hasLocation ? tzFind(lat, lng)[0] || null : null;
  return {
    placeId: place.id || normalizedPlaceId,
    name: place.displayName?.text || '',
    address: place.formattedAddress || '',
    city: extractCityFromAddressComponents(place.addressComponents),
    tz,
    lat,
    lng,
    countryCode,
    locality: extractLocalityFromAddressComponents(place.addressComponents),
    sublocality: extractSublocalityFromAddressComponents(place.addressComponents),
    adminAreas: extractAdminAreasFromAddressComponents(place.addressComponents),
  };
}

/**
 * Extracts a city name from a Google Places addressComponents array.
 * Tries locality first (most cities globally), then postal_town (what Google gives a UK address in
 * place of a locality, F-40-20, Plan 40), then administrative_area_level_2
 * (used for prefecture-level cities in China like Chongqing, Chengdu).
 */
export function extractCityFromAddressComponents(components) {
  if (!Array.isArray(components)) return null;
  const find = (type) => components.find((c) => c.types?.includes(type))?.longText ?? null;
  return find('locality') || find('postal_town') || find('administrative_area_level_2') || find('administrative_area_level_1') || null;
}

/**
 * Extracts the ISO alpha-2 country short code from a Google Places addressComponents
 * array (mirrors the country-component lookup in placeResolver.js's searchGooglePlaces).
 */
function extractCountryCodeFromAddressComponents(components) {
  if (!Array.isArray(components)) return null;
  const countryComponent = components.find((c) => c.types?.includes('country'));
  return countryComponent?.shortText ? countryComponent.shortText.toUpperCase() : null;
}

/**
 * Extracts the locality component's longText, or null when absent. A UK address carries its town as
 * postal_town and no locality (F-40-20, Plan 40, verified against a live Place Details response), so
 * postal_town stands in when locality is absent.
 */
export function extractLocalityFromAddressComponents(components) {
  if (!Array.isArray(components)) return null;
  const find = (type) => components.find((c) => c.types?.includes(type))?.longText ?? null;
  return find('locality') || find('postal_town');
}

/**
 * Extracts the most specific sublocality component's longText, trying
 * sublocality_level_1, then sublocality, then neighborhood.
 */
function extractSublocalityFromAddressComponents(components) {
  if (!Array.isArray(components)) return null;
  const find = (type) => components.find((c) => c.types?.includes(type))?.longText ?? null;
  return find('sublocality_level_1') || find('sublocality') || find('neighborhood') || null;
}

/**
 * Extracts the administrative_area_level_1 and administrative_area_level_2
 * component longTexts, each null when absent.
 */
function extractAdminAreasFromAddressComponents(components) {
  if (!Array.isArray(components)) return { aal1: null, aal2: null };
  const find = (type) => components.find((c) => c.types?.includes(type))?.longText ?? null;
  return { aal1: find('administrative_area_level_1'), aal2: find('administrative_area_level_2') };
}

async function fetchDestinationAutocomplete(query, includedPrimaryTypes, sessionToken) {
  const response = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': config.googlePlacesKey,
    },
    body: JSON.stringify({
      input: query,
      includedPrimaryTypes,
      languageCode: 'en',
      ...(sessionToken ? { sessionToken } : {}),
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw Object.assign(new Error(body || 'Google Places destination lookup failed'), { status: 502 });
  }

  const payload = await response.json();
  return (payload.suggestions || [])
    .map((s) => s.placePrediction)
    .filter(Boolean)
    .map((p) => ({
      label: p.structuredFormat?.mainText?.text || p.text?.text || '',
      countryCode: countryCodeFromName(p.structuredFormat?.secondaryText?.text || ''),
      placeId: p.placeId,
    }))
    .filter((entry) => entry.label);
}

/**
 * Merges, ranks, and dedupes city + region destination predictions for a query.
 * Exported standalone so it can be unit-tested without mocking fetch.
 * @param {string} query
 * @param {Array<{label: string, countryCode: string|null, kind: string}>} cityResults
 * @param {Array<{label: string, countryCode: string|null, kind: string}>} regionResults
 * @returns {Array<{label: string, countryCode: string|null, kind: string}>}
 */
export function mergeDestinationPredictions(query, cityResults, regionResults) {
  const seen = new Set();
  const deduped = [];
  for (const entry of [...cityResults, ...regionResults]) {
    const key = canonicalGeoKey(entry.label);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(entry);
  }

  const queryKey = canonicalGeoKey(query);
  const tierOf = (entry) => {
    const entryKey = canonicalGeoKey(entry.label);
    if (entryKey === queryKey) return 0;
    if (entryKey.startsWith(queryKey)) return 1;
    return 2;
  };

  return deduped
    .map((entry) => ({ entry, tier: tierOf(entry) }))
    .sort((a, b) => a.tier - b.tier)
    .slice(0, 8)
    .map(({ entry }) => entry);
}

// sessionToken threads into both autocomplete calls (Plan 9 Wave 2 §2.3) so a completed
// autocomplete->destination-bounds Place Details pair gets Google's billing discount —
// mirrors lookupHotelPredictions/lookupHotelDetails's existing session-token handling.
export async function lookupDestinationPredictions(input, sessionToken) {
  const query = input?.trim();
  if (!query || query.length < 2) {
    throw Object.assign(new Error('Destination query must be at least 2 characters'), { status: 400 });
  }

  if (!config.googlePlacesKey) {
    throw Object.assign(new Error('Google Places API key is not configured'), { status: 503 });
  }

  const [cityResults, regionResults] = await Promise.all([
    fetchDestinationAutocomplete(query, ['locality', 'administrative_area_level_2'], sessionToken),
    fetchDestinationAutocomplete(query, ['administrative_area_level_1'], sessionToken),
  ]);

  return mergeDestinationPredictions(
    query,
    cityResults.map((entry) => ({ ...entry, kind: 'city' })),
    regionResults.map((entry) => ({ ...entry, kind: 'region' })),
  );
}

/**
 * Fetches a destination's viewport bounds from Google Place Details (Plan 9 Wave 2 §2.3) —
 * used to give a picked destination chip a bounding box for later geocoding bias. Mirrors
 * lookupHotelDetails's URL/header/session-token handling: languageCode=en keeps the field
 * mask response in English regardless of Google's per-place default locale, and the
 * sessionToken (when present) closes out the billing-discounted autocomplete session.
 * @param {string} placeId
 * @param {string|undefined} sessionToken
 * @returns {Promise<{placeId: string, bounds: {low:{lat,lng},high:{lat,lng}}|null}>}
 */
export async function lookupDestinationBounds(placeId, sessionToken) {
  const normalizedPlaceId = placeId?.trim();
  if (!normalizedPlaceId) {
    throw Object.assign(new Error('placeId is required'), { status: 400 });
  }

  if (!config.googlePlacesKey) {
    throw Object.assign(new Error('Google Places API key is not configured'), { status: 503 });
  }

  const detailsParams = new URLSearchParams({ languageCode: 'en' });
  if (sessionToken) detailsParams.set('sessionToken', sessionToken);
  const detailsUrl = `https://places.googleapis.com/v1/places/${encodeURIComponent(normalizedPlaceId)}?${detailsParams.toString()}`;
  const response = await fetch(detailsUrl, {
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': config.googlePlacesKey,
      'X-Goog-FieldMask': 'id,location,viewport',
    },
  });

  if (!response.ok) {
    const body = await response.text();
    throw Object.assign(new Error(body || 'Google Places details lookup failed'), { status: 502 });
  }

  const place = await response.json();
  const viewport = place.viewport;
  const hasViewport = viewport?.low?.latitude != null && viewport?.low?.longitude != null
    && viewport?.high?.latitude != null && viewport?.high?.longitude != null;

  return {
    placeId: place.id || normalizedPlaceId,
    bounds: hasViewport
      ? {
        low: { lat: viewport.low.latitude, lng: viewport.low.longitude },
        high: { lat: viewport.high.latitude, lng: viewport.high.longitude },
      }
      : null,
  };
}

export async function lookupPhotos(query) {
  return searchPhotos(query);
}

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function cleanFlightPart(value) {
  return value?.trim().replace(/[\s-]+/g, '').toUpperCase() || '';
}

// An airline code is a 3-letter ICAO code or a 2-character IATA code. An IATA
// code may carry one digit (U2 easyJet, 3K Jetstar Asia, B6 JetBlue) but never
// two: an all-digit pair would read a bare flight number "5401" as airline "54".
const CARRIER_CODE = '[A-Z]{3}|[A-Z]{2}|[A-Z][0-9]|[0-9][A-Z]';
const FLIGHT_NUMBER = '[0-9]{1,4}[A-Z]?';
const CARRIER_CODE_RE = new RegExp(`^(?:${CARRIER_CODE})$`);
const FLIGHT_NUMBER_RE = new RegExp(`^${FLIGHT_NUMBER}$`);
// A combined designator splits at most one way: a flight number starts with a
// digit and a 3-character code is all letters, so "KE012" is KE + 012, "U28123"
// is U2 + 8123 and "ABC12" is ABC + 12.
const FLIGHT_DESIGNATOR_RE = new RegExp(`^(${CARRIER_CODE})(${FLIGHT_NUMBER})$`);

// Splits a full designator ("KE012", "KE 012", "ke-012") into its parts, or
// returns null when the value is not one (e.g. a number-only "012"). The single
// definition of a flight designator — the importer reuses it rather than a copy.
export function parseFlightDesignator(value) {
  if (typeof value !== 'string') return null;
  const match = cleanFlightPart(value).match(FLIGHT_DESIGNATOR_RE);
  return match ? { carrierCode: match[1], flightNumber: match[2] } : null;
}

// Shared with the MCP draft validator (Plan 28 W2.1), the importer and the booking writer —
// never duplicate this normalization logic.
// Trippy stores a flight as carrierCode "KE" + flightNumber "012": manual entry,
// the flight card and the status lookup all assume it. MCP clients and the confirm
// step's client-edited bookings often send the full designator "KE012" in
// flightNumber instead. Extraction no longer does: under the Plan 34 D-34-4 schema
// the API pattern forces the split form, so this is a no-op there (a test proves
// it) and stays only for the callers that are not schema-constrained. The airline
// code is stripped only when it matches carrierCode (or fills a missing one); a
// different airline (a codeshare) or an unparseable value is left as given.
// F-40-5 (Plan 40): a flight with no flightNumber detail takes its designator from the title
// ("EK007" is EK + 007) under the same carrierCode rule; a flightNumber that is held always wins.
export function normalizeFlightDetails(details, { title } = {}) {
  const held = typeof details.flightNumber === 'string' ? details.flightNumber.trim() : details.flightNumber;
  const hasFlightNumber = held !== undefined && held !== null && held !== '';
  const designator = parseFlightDesignator(hasFlightNumber ? details.flightNumber : title);
  if (!designator) return details;
  const carrierCode = typeof details.carrierCode === 'string' ? details.carrierCode.trim().toUpperCase() : '';
  if (carrierCode && carrierCode !== designator.carrierCode) return details;
  return { ...details, carrierCode: designator.carrierCode, flightNumber: designator.flightNumber };
}

// The form the import schema holds a flight's codes to (D-34-4). The plan reader's schema cannot carry those patterns
// (F-47-17), so planImport.js asks here. Each returns the cleaned code, or null when it is not one.
export function validCarrierCode(value) {
  const code = cleanFlightPart(value);
  return CARRIER_CODE_RE.test(code) ? code : null;
}

export function validFlightNumber(value) {
  const number = cleanFlightPart(value);
  return FLIGHT_NUMBER_RE.test(number) ? number : null;
}

export function normalizeFlightQuery({ carrierCode, flightNumber, flightQuery }) {
  const combined = cleanFlightPart(flightQuery);

  if (combined) {
    const match = combined.match(FLIGHT_DESIGNATOR_RE);
    if (!match) {
      throw badRequest('Flight number must include an airline code followed by a flight number');
    }

    return {
      carrierCode: match[1],
      flightNumber: match[2],
      flightDesignator: `${match[1]}${match[2]}`,
    };
  }

  const normalizedCarrier = cleanFlightPart(carrierCode);
  const normalizedNumber = cleanFlightPart(flightNumber);
  if (!normalizedCarrier || !normalizedNumber) {
    throw badRequest('Flight number must include an airline code and departure date');
  }
  if (!CARRIER_CODE_RE.test(normalizedCarrier) || !FLIGHT_NUMBER_RE.test(normalizedNumber)) {
    throw badRequest('Flight number must include an airline code followed by a flight number');
  }

  return {
    carrierCode: normalizedCarrier,
    flightNumber: normalizedNumber,
    flightDesignator: `${normalizedCarrier}${normalizedNumber}`,
  };
}

function manualFlightPrefill({ carrierCode, flightNumber, departureDate, note }) {
  return {
    lookupStatus: 'manual_only',
    carrierCode,
    flightNumber,
    departureDate,
    title: `${carrierCode} ${flightNumber}`,
    note: note || 'No flight data provider is configured yet, so this lookup returns a normalized prefill only.',
  };
}

function formatAirport(airport) {
  if (!airport) return null;
  const code = airport.iata || airport.icao;
  if (code && airport.name) return `${code} - ${airport.name}`;
  return code || airport.name || null;
}

function toDatetimeLocal(value) {
  if (!value || typeof value !== 'string') return null;
  return value.replace(' ', 'T').slice(0, 16);
}

function scheduledLocal(point) {
  return point?.scheduledTime?.local
    || point?.scheduledTimeLocal
    || point?.scheduled
    || point?.time?.local
    || null;
}

function normalizeAeroDataBoxFlight(rawFlight, normalized, departureDate) {
  const airlineCode = rawFlight.airline?.iata || normalized.carrierCode;
  // AeroDataBox reports the designator as "U2 8123"; keep only the number part.
  const rawNumber = rawFlight.number || rawFlight.flightNumber;
  const flightNumberOnly = parseFlightDesignator(rawNumber)?.flightNumber || normalized.flightNumber;
  const aircraft = rawFlight.aircraft?.model || rawFlight.aircraft?.icao || rawFlight.aircraft?.reg || null;

  return {
    lookupStatus: 'found',
    provider: 'aerodatabox',
    title: `${airlineCode.toUpperCase()} ${flightNumberOnly}`,
    carrierCode: airlineCode.toUpperCase(),
    flightNumber: flightNumberOnly,
    departureDate,
    origin: formatAirport(rawFlight.departure?.airport),
    destination: formatAirport(rawFlight.arrival?.airport),
    startDatetime: toDatetimeLocal(scheduledLocal(rawFlight.departure)),
    endDatetime: toDatetimeLocal(scheduledLocal(rawFlight.arrival)),
    originTz:      rawFlight.departure?.airport?.timeZone || null,
    destinationTz: rawFlight.arrival?.airport?.timeZone  || null,
    airlineName: rawFlight.airline?.name || null,
    aircraft,
    // Live fields (Plan 3 D6) — coverage varies by airport/carrier; every field here
    // is optional and the frontend must treat absence as "not reported yet".
    status: rawFlight.status || null,
    departureTerminal: rawFlight.departure?.terminal || null,
    departureGate: rawFlight.departure?.gate || null,
    arrivalTerminal: rawFlight.arrival?.terminal || null,
    arrivalGate: rawFlight.arrival?.gate || null,
    revisedDeparture: toDatetimeLocal(rawFlight.departure?.revisedTime?.local) || null,
    revisedArrival: toDatetimeLocal(rawFlight.arrival?.revisedTime?.local) || null,
    detailsJson: {
      provider: 'aerodatabox',
      providerPayload: rawFlight,
    },
  };
}

async function lookupAeroDataBoxFlight(normalized, departureDate) {
  const host = config.aerodataboxApiHost || 'aerodatabox.p.rapidapi.com';
  const url = `https://${host}/flights/number/${encodeURIComponent(normalized.flightDesignator)}/${encodeURIComponent(departureDate)}?dateLocalRole=Departure&withAircraftImage=false&withLocation=false&withFlightPlan=false`;
  let response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'X-RapidAPI-Host': host,
        'X-RapidAPI-Key': config.aerodataboxApiKey,
      },
    });
  } catch {
    return manualFlightPrefill({
      ...normalized,
      departureDate,
      note: 'Flight schedule lookup is unavailable right now. You can still enter the details manually.',
    });
  }

  if (response.status === 204) {
    return manualFlightPrefill({
      ...normalized,
      departureDate,
      note: 'No matching flight schedule was found. You can still enter the details manually.',
    });
  }

  if (!response.ok) {
    return manualFlightPrefill({
      ...normalized,
      departureDate,
      note: 'Flight schedule lookup is unavailable right now. You can still enter the details manually.',
    });
  }

  const payload = await response.json();
  const flights = Array.isArray(payload) ? payload : payload?.flights || [];
  const flight = flights[0];
  if (!flight) {
    return manualFlightPrefill({
      ...normalized,
      departureDate,
      note: 'No matching flight schedule was found. You can still enter the details manually.',
    });
  }

  return normalizeAeroDataBoxFlight(flight, normalized, departureDate);
}

export async function lookupFlightDetails({ carrierCode, flightNumber, flightQuery, departureDate }) {
  if (!departureDate?.trim()) {
    throw Object.assign(new Error('departureDate is required'), {
      status: 400,
    });
  }

  const normalized = normalizeFlightQuery({ carrierCode, flightNumber, flightQuery });
  const trimmedDate = departureDate.trim();

  if (config.flightDataProvider !== 'aerodatabox' || !config.aerodataboxApiKey) {
    return manualFlightPrefill({ ...normalized, departureDate: trimmedDate });
  }

  return lookupAeroDataBoxFlight(normalized, trimmedDate);
}
