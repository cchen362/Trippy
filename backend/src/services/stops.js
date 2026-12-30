import { getDb } from '../db/database.js';
import { selectPhoto, trackDownload } from './unsplash.js';
import { arrivalGeoForBookingRow, assertDayAccess, assertStopAccess, getDayGeo, listBookingsForTrip } from './trips.js';
import { chainJourneyLegs } from './journeys.js';
import { resolvePlace } from './placeResolver.js';
import { lookupHotelDetails } from './lookups.js';
import { countryNameFromCode } from '../utils/countries.js';
import { airportCodeFromString, airportCoordinates, cityFromIata } from '../utils/airports.js';
import { generatePhotoDescriptor } from './claude.js';
import { isAiOn } from './aiAccess.js';
import { updateBooking } from './bookings.js';

function parseJson(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function formatStop(row) {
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
    countryCode: row.country_code,
    unsplashPhotoUrl: row.unsplash_photo_url,
    unsplashPhotoId: row.unsplash_photo_id,
    photoAttribution: parseJson(row.photo_attribution_json, null),
    photoQuery: row.photo_query,
    sceneType: row.scene_type,
    photoSource: row.photo_source,
    estimatedCost: row.estimated_cost,
    bookingRequired: Boolean(row.booking_required),
    bestTime: row.best_time,
    duration: row.duration,
    sortOrder: row.sort_order,
    isFeatured: Boolean(row.is_featured),
    doneAt: row.done_at ?? null,
    createdAt: row.created_at,
  };
}

function isPhotoEligible(type) {
  return type !== 'transit';
}

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasCoordinates(input) {
  const { lat, lng } = input ?? {};
  if (lat === null || lat === undefined || lng === null || lng === undefined) return false;
  return Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
}

function hasTrustedCoordinateMetadata(input) {
  return ['wgs84', 'gcj02'].includes(input?.coordinateSystem)
    && ['resolved', 'estimated', 'user_confirmed'].includes(input?.locationStatus || 'resolved');
}

function isGeneratedCoordinateSource(source) {
  // D-39-3: an MCP client's coordinates are a hint the resolver re-checks, like the co-pilot's.
  return source === 'discovery' || source === 'copilot' || source === 'mcp';
}

function isSimilarPlace(query, resolvedName) {
  const normalizedQuery = normalizeText(query);
  const normalizedResolved = normalizeText(resolvedName);
  if (!normalizedQuery || !normalizedResolved) return false;
  return normalizedQuery === normalizedResolved
    || normalizedQuery.includes(normalizedResolved)
    || normalizedResolved.includes(normalizedQuery);
}

function locationAliasesForInput(input) {
  return [
    input.localName,
    input.locationLocalName,
    ...(Array.isArray(input.aliases) ? input.aliases : []),
    ...(Array.isArray(input.locationAliases) ? input.locationAliases : []),
  ].map((alias) => String(alias || '').trim()).filter(Boolean);
}

function applyResolutionFields(base, resolution, locationQuery) {
  return {
    ...base,
    lat: resolution.lat ?? null,
    lng: resolution.lng ?? null,
    locationQuery,
    resolvedName: resolution.resolvedName ?? null,
    resolvedAddress: resolution.resolvedAddress ?? null,
    coordinateSystem: resolution.coordinateSystem || 'unknown',
    coordinateSource: resolution.lat !== null && resolution.lng !== null ? (resolution.coordinateSource ?? null) : null,
    locationStatus: resolution.locationStatus || 'unresolved',
    locationConfidence: resolution.confidence ?? null,
    providerId: resolution.providerId ?? null,
    countryCode: resolution.countryCode ?? null,
  };
}

// D-24-4: a manual pin (or any other trusted-coordinate write) correctly clears
// provider_id/resolvedName/resolvedAddress — the stop is no longer an attested named
// place, and that clearing is what makes the Google place-identity invariant (D-24-3)
// safe. country_code is not an identity claim, though — it's the input that selects map
// tiles, the maps app, and the coordinate datum — so it must fall back to the existing
// stop's country rather than being discarded whenever the caller (e.g. a MapTab manual
// pin) sends no countryCode of its own.
function preserveLocationFields(input, existing) {
  return {
    lat: input.lat ?? null,
    lng: input.lng ?? null,
    locationQuery: input.locationQuery ?? input.title ?? null,
    resolvedName: input.resolvedName ?? null,
    resolvedAddress: input.resolvedAddress ?? null,
    coordinateSystem: input.coordinateSystem || 'unknown',
    coordinateSource: input.coordinateSource ?? null,
    locationStatus: input.locationStatus || 'resolved',
    locationConfidence: input.locationConfidence ?? null,
    providerId: input.providerId ?? null,
    countryCode: input.countryCode ?? existing?.country_code ?? null,
  };
}

async function resolveLocationForStop({ day, title, input, existing = null, pendingBookings = [] }) {
  const explicitLocationQuery = input.locationQuery ?? input.location ?? null;
  const locationQuery = (explicitLocationQuery || input.resolvedName || title || '').trim();
  // City/country bias follows the derived day geography (deriveDayGeo via getDayGeo),
  // not the seeded day row — this is the fix for the geocoder ignoring the derivation
  // it sits next to (review §1.3): a day whose resolved city has moved past its seed
  // now biases geocoding correctly. The active hotel's resolutionAnchor, when present,
  // is more specific evidence than the resolved city and takes priority over it for
  // bias (Plan 8 Wave 5 §5.1). Explicit caller overrides (discovery) still win first.
  const dayGeo = getDayGeo(day.id, { pendingBookings });
  // owner decision 2026-12-22 (arrival pins): a given locationContext is the complete search context; its nulls never fall back to the day.
  const { locationContext } = input;
  const resolutionCity = locationContext
    ? locationContext.city
    : input.locationCity ?? input.city ?? dayGeo.resolutionAnchor?.label ?? dayGeo.city ?? day.city;
  // Plan 28 W3.1: `?? day.city_country` is a no-op for a real day (deriveDayGeo's
  // layer 5 already yields the seeded city_country when nothing above it is set) and
  // is the only country evidence for a provisional newTrip day, whose id is null so
  // getDayGeo returns an all-null geo.
  const resolutionCountry = locationContext
    ? locationContext.country
    : input.locationCountry ?? input.country ?? dayGeo.resolutionAnchor?.countryCode ?? dayGeo.countryCode ?? day.city_country;
  const locationAliases = locationAliasesForInput(input);
  const inputHasCoordinates = hasCoordinates(input);
  const trustedCoordinates = inputHasCoordinates && hasTrustedCoordinateMetadata(input);
  const generatedCoordinates = inputHasCoordinates && isGeneratedCoordinateSource(input.coordinateSource);

  if (trustedCoordinates && !generatedCoordinates) {
    return preserveLocationFields({ ...input, locationQuery }, existing);
  }

  const existingQuery = existing?.location_query || existing?.title || '';
  // D-39-18: only a query this input supplies can re-resolve; a time, note or move never moves a pin.
  const inputSuppliesQuery = input.title !== undefined || Boolean(explicitLocationQuery) || Boolean(input.resolvedName);
  const queryChanged = Boolean(existing) && inputSuppliesQuery && normalizeText(locationQuery) !== normalizeText(existingQuery);
  const protectedUserPin = existing?.location_status === 'user_confirmed'
    && !input.reResolveLocation
    && !trustedCoordinates;

  if (protectedUserPin) {
    return {
      lat: existing.lat,
      lng: existing.lng,
      locationQuery: existing.location_query,
      resolvedName: existing.resolved_name,
      resolvedAddress: existing.resolved_address,
      coordinateSystem: existing.coordinate_system,
      coordinateSource: existing.coordinate_source,
      locationStatus: existing.location_status,
      locationConfidence: existing.location_confidence,
      providerId: existing.provider_id,
      countryCode: existing.country_code,
    };
  }

  const shouldResolve = Boolean(locationQuery)
    && (!existing || input.reResolveLocation || queryChanged || generatedCoordinates || (!inputHasCoordinates && input.locationQuery !== undefined));

  if (shouldResolve) {
    let resolution = await resolvePlace({
      queryText: locationQuery,
      city: resolutionCity,
      country: resolutionCountry,
      aliases: locationAliases,
      allowNetwork: Boolean(explicitLocationQuery || input.reResolveLocation || input.coordinateSource === 'booking' || generatedCoordinates),
      preferNominatim: generatedCoordinates,
    });

    if (generatedCoordinates && resolution.locationStatus === 'unresolved') {
      resolution = await resolvePlace({
        queryText: locationQuery,
        city: resolutionCity,
        country: resolutionCountry,
        aliases: locationAliases,
        allowNetwork: false,
        preferNominatim: false,
      });
    }

    if (generatedCoordinates && resolution.locationStatus === 'unresolved' && resolutionCity) {
      resolution = await resolvePlace({
        queryText: locationQuery,
        city: null,
        country: resolutionCountry,
        aliases: locationAliases,
        allowNetwork: false,
        preferNominatim: false,
      });
    }

    if (resolution.lat !== null && resolution.lng !== null && (!inputHasCoordinates || isSimilarPlace(locationQuery, resolution.resolvedName))) {
      const confirmedResolution = generatedCoordinates && resolution.coordinateSystem === 'unknown'
        ? { ...resolution, locationStatus: 'estimated', confidence: Math.min(resolution.confidence ?? 0.68, 0.68) }
        : resolution;
      return applyResolutionFields({}, confirmedResolution, locationQuery);
    }

    if (inputHasCoordinates && !generatedCoordinates) {
      return {
        lat: input.lat,
        lng: input.lng,
        locationQuery,
        resolvedName: resolution.resolvedName ?? null,
        resolvedAddress: resolution.resolvedAddress ?? null,
        coordinateSystem: input.coordinateSystem || (input.coordinateSource === 'discovery' ? 'wgs84' : 'unknown'),
        coordinateSource: input.coordinateSource || 'discovery',
        locationStatus: 'estimated',
        locationConfidence: Math.min(resolution.confidence ?? 0.5, 0.68),
        providerId: resolution.providerId ?? null,
        countryCode: resolution.countryCode ?? input.countryCode ?? null,
      };
    }

    // The caller gave no new location signal (no coordinates, no explicit
    // locationQuery) — only an implicit re-resolve off a changed title/note
    // triggered this attempt (queryChanged, above), and it found nothing
    // (allowNetwork is off for this path). A failed guess must never discard a
    // pin the stop already had — same intent as protectedUserPin, just not
    // gated to user_confirmed only (Plan 1 Redesign Maps: "protected from
    // normal title/note edits unless reResolveLocation is explicitly
    // requested"). Preserve the existing location untouched.
    if (!inputHasCoordinates && existing?.lat !== null && existing?.lat !== undefined
      && existing?.lng !== null && existing?.lng !== undefined) {
      return {
        lat: existing.lat,
        lng: existing.lng,
        locationQuery: existing.location_query,
        resolvedName: existing.resolved_name,
        resolvedAddress: existing.resolved_address,
        coordinateSystem: existing.coordinate_system,
        coordinateSource: existing.coordinate_source,
        locationStatus: existing.location_status,
        locationConfidence: existing.location_confidence,
        providerId: existing.provider_id,
        countryCode: existing.country_code,
      };
    }

    return applyResolutionFields({}, resolution, locationQuery);
  }

  if (inputHasCoordinates) {
    if (generatedCoordinates) {
      return {
        lat: null,
        lng: null,
        locationQuery,
        resolvedName: input.resolvedName ?? existing?.resolved_name ?? null,
        resolvedAddress: input.resolvedAddress ?? existing?.resolved_address ?? null,
        coordinateSystem: 'unknown',
        coordinateSource: input.coordinateSource ?? existing?.coordinate_source ?? null,
        locationStatus: existing?.location_status ?? 'unresolved',
        locationConfidence: input.locationConfidence ?? existing?.location_confidence ?? null,
        providerId: input.providerId ?? existing?.provider_id ?? null,
        countryCode: input.countryCode ?? existing?.country_code ?? null,
      };
    }

    return {
      lat: input.lat,
      lng: input.lng,
      locationQuery,
      resolvedName: input.resolvedName ?? existing?.resolved_name ?? null,
      resolvedAddress: input.resolvedAddress ?? existing?.resolved_address ?? null,
      coordinateSystem: input.coordinateSystem || existing?.coordinate_system || 'unknown',
      coordinateSource: input.coordinateSource ?? existing?.coordinate_source ?? null,
      locationStatus: input.locationStatus || existing?.location_status || 'estimated',
      locationConfidence: input.locationConfidence ?? existing?.location_confidence ?? null,
      providerId: input.providerId ?? existing?.provider_id ?? null,
      countryCode: input.countryCode ?? existing?.country_code ?? null,
    };
  }

  return {
    lat: existing?.lat ?? null,
    lng: existing?.lng ?? null,
    locationQuery: existing?.location_query ?? locationQuery ?? null,
    resolvedName: existing?.resolved_name ?? null,
    resolvedAddress: existing?.resolved_address ?? null,
    coordinateSystem: existing?.coordinate_system ?? 'unknown',
    coordinateSource: existing?.coordinate_source ?? null,
    locationStatus: existing?.location_status ?? 'unresolved',
    locationConfidence: existing?.location_confidence ?? null,
    providerId: existing?.provider_id ?? null,
    countryCode: existing?.country_code ?? null,
  };
}

// All photo ids already assigned to stops in a trip, for trip-level dedup (Plan 10
// Wave 2 §2.2). excludeStopId lets a stop being updated exclude its own current photo
// from the "already used" set (a stop's photo is never "used" against itself).
function getTripPhotoIds(tripId, excludeStopId = null) {
  const db = getDb();
  const rows = excludeStopId
    ? db.prepare(`
      SELECT s.unsplash_photo_id AS id
      FROM stops s
      JOIN days d ON s.day_id = d.id
      WHERE d.trip_id = ? AND s.unsplash_photo_id IS NOT NULL AND s.id != ?
    `).all(tripId, excludeStopId)
    : db.prepare(`
      SELECT s.unsplash_photo_id AS id
      FROM stops s
      JOIN days d ON s.day_id = d.id
      WHERE d.trip_id = ? AND s.unsplash_photo_id IS NOT NULL
    `).all(tripId);
  return rows.map((row) => row.id);
}

const EMPTY_PHOTO = { url: null, photoId: null, attribution: null, photoQuery: null, sceneType: null };

// existing, when provided, is the { url, photoId, attribution, photoQuery, sceneType }
// to keep unchanged (explicit override from input, or the stop's own stored photo when
// a refresh isn't warranted) — no search is performed in that case.
//
// Plan 10 D6: photo stability — a stored photo survives every field change EXCEPT
// title or type. Never re-fetch a stored selection merely to render it (Unsplash
// cost discipline).
async function resolvePhotoUrl({ actor, title, type, city, countryCode, resolvedName, photoQuery, sceneType, excludeIds = [], existing, useDescriptor = true }) {
  if (existing !== undefined) {
    return {
      url: existing?.url ?? null,
      photoId: existing?.photoId ?? null,
      attribution: existing?.attribution ?? null,
      photoQuery: existing?.photoQuery ?? null,
      sceneType: existing?.sceneType ?? null,
    };
  }
  if (!isPhotoEligible(type)) return EMPTY_PHOTO;

  // D3/§3.3: no descriptor was supplied by the caller (discovery catalogue item or
  // an explicit override) — generate one via a single cheap Haiku call. Never blocks:
  // generatePhotoDescriptor swallows every failure and returns null, in which case
  // effectiveQuery/effectiveScene stay as given and the precedence chain below falls
  // through to resolvedName+city exactly as it did before this descriptor existed.
  let effectiveQuery = photoQuery;
  let effectiveScene = sceneType;
  // D-39-4: useDescriptor false skips the Haiku call and falls through to the query chain below.
  // D-43-6 (Plan 43): so does a person who is not 'on'; the stop is saved with a photo found by name.
  if (useDescriptor && (!effectiveQuery || !effectiveQuery.trim()) && isAiOn(actor)) {
    try {
      const descriptor = await generatePhotoDescriptor({
        actor, title, resolvedName, city, country: countryNameFromCode(countryCode), type,
      });
      if (descriptor) {
        effectiveQuery = descriptor.photoQuery;
        if (effectiveScene === undefined || effectiveScene === null) effectiveScene = descriptor.sceneType;
      }
    } catch (err) {
      console.warn('[photo] descriptor generation failed', { title, error: err?.message });
    }
  }

  const query = (effectiveQuery && effectiveQuery.trim())
    || (resolvedName ? `${resolvedName} ${city || ''}`.trim() : '')
    || `${title} ${city || ''}`.trim();
  const country = countryNameFromCode(countryCode) || '';

  try {
    const photo = await selectPhoto({ query, sceneType: effectiveScene ?? null, country, city, excludeIds });
    if (!photo?.url) {
      console.warn('[photo] no unsplash result', { query });
      return { ...EMPTY_PHOTO, photoQuery: query, sceneType: effectiveScene ?? null };
    }
    trackDownload(photo);
    return {
      url: photo.url,
      photoId: photo.id || null,
      attribution: photo.photographer
        ? { photographer: photo.photographer, photographerUrl: photo.photographerUrl, unsplashUrl: photo.unsplashUrl }
        : null,
      photoQuery: query,
      sceneType: effectiveScene ?? null,
    };
  } catch (err) {
    console.warn('[photo] unsplash lookup failed', { title, city, error: err?.message });
    return { ...EMPTY_PHOTO, photoQuery: query, sceneType: effectiveScene ?? null };
  }
}

// Input may carry an explicit photo (a caller-supplied override, e.g. a future swap
// or a test suppressing the network call) — undefined means "resolve via search".
function photoOverrideFromInput(input) {
  if (input.unsplashPhotoUrl === undefined) return undefined;
  return {
    url: input.unsplashPhotoUrl,
    photoId: input.unsplashPhotoId ?? null,
    attribution: input.photoAttribution ?? null,
    photoQuery: input.photoQuery ?? null,
    sceneType: input.sceneType ?? null,
  };
}

function nextSortOrder(dayId) {
  const db = getDb();
  const row = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS nextOrder FROM stops WHERE day_id = ?').get(dayId);
  return row.nextOrder;
}

// Plan 11 Wave 2 (fact 11): createStop is split into an async resolve phase (external
// geocode + photo I/O) and a sync write phase (DB only), so the write can sit inside the
// atomic-apply transaction. createStop composes both and is behaviourally identical for
// every existing caller.
// The access check, title rule and location resolution a new stop goes through. Shared by
// resolveCreateStopData and previewStopLocation so a preview can never resolve differently from the apply.
// `providedDay` stands in for a day that is not written yet (Plan 47: a pasted plan is looked up before its trip exists), as
// resolveBookingStopData's own `day` does. Its row carries the city and country to search in, and a null id and trip_id.
async function resolveCreateLocation(userId, dayId, input, providedDay) {
  const day = providedDay ?? assertDayAccess(userId, dayId);
  const title = input.title?.trim();

  if (!title) {
    throw Object.assign(new Error('Stop title is required'), { status: 400 });
  }

  const location = await resolveLocationForStop({ day, title, input });
  return { day, title, location };
}

// claimedPhotoIds: photo ids chosen earlier in the same resolve batch. Their stops are not in the database
// until the batch's write transaction, so getTripPhotoIds cannot see them; the caller shares one array across
// the batch and each resolve adds the id it picks, so no two stops of a batch receive the same photo.
function claimPhoto(claimedPhotoIds, photo) {
  if (claimedPhotoIds && photo?.photoId) claimedPhotoIds.push(photo.photoId);
}

export async function resolveCreateStopData(userId, dayId, input, { photoDescriptor = true, claimedPhotoIds = null, day: providedDay } = {}) {
  const { day, title, location } = await resolveCreateLocation(userId, dayId, input, providedDay);

  const type = input.type || 'explore';
  const dayGeo = getDayGeo(day.id);
  const excludeIds = [...getTripPhotoIds(day.trip_id), ...(claimedPhotoIds ?? [])];
  const photo = await resolvePhotoUrl({
    actor: userId,
    title,
    type,
    // Photos want broad-scope imagery, so the resolved city (not the anchor) — Plan 8 Wave 5 §5.1.
    city: dayGeo.city ?? day.city,
    countryCode: location.countryCode,
    resolvedName: location.resolvedName,
    photoQuery: input.photoQuery,
    sceneType: input.sceneType,
    excludeIds,
    existing: photoOverrideFromInput(input),
    useDescriptor: photoDescriptor,
  });
  claimPhoto(claimedPhotoIds, photo);
  const photoSource = input.unsplashPhotoUrl !== undefined ? 'user' : (photo.url ? 'auto' : null);

  return { userId, dayId, day, input, title, type, location, photo, photoSource };
}

export function writeCreateStop(resolved) {
  const { dayId, day, input, title, type, location, photo, photoSource } = resolved;
  const db = getDb();

  const row = db.prepare(`
    INSERT INTO stops (
      day_id, booking_id, time, title, type, note, lat, lng, unsplash_photo_url,
      unsplash_photo_id, photo_attribution_json, photo_query, scene_type, photo_source,
      estimated_cost, booking_required, best_time, duration, sort_order, is_featured,
      location_query, resolved_name, resolved_address, coordinate_system, coordinate_source,
      location_status, location_confidence, provider_id, country_code
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING *
  `).get(
    dayId,
    input.bookingId || null,
    input.time || null,
    title,
    type,
    input.note || null,
    location.lat,
    location.lng,
    photo.url,
    photo.photoId,
    photo.attribution ? JSON.stringify(photo.attribution) : null,
    photo.photoQuery,
    photo.sceneType,
    photoSource,
    input.estimatedCost || null,
    input.bookingRequired ? 1 : 0,
    input.bestTime || null,
    input.duration || null,
    input.sortOrder ?? nextSortOrder(dayId),
    input.isFeatured ? 1 : 0,
    location.locationQuery,
    location.resolvedName,
    location.resolvedAddress,
    location.coordinateSystem,
    location.coordinateSource,
    location.locationStatus,
    location.locationConfidence,
    location.providerId,
    location.countryCode,
  );

  if (input.source === 'discovery') {
    // Keep-vs-browse metric (Plan 7 Wave 4, review §9) — informational, not
    // an error, so this follows discoveryCatalogue.js's console.log
    // convention for non-error structured logs rather than console.error
    // (which this codebase reserves for actual failures/loud errors).
    console.log(
      '[discovery] add trip=%s place=%s provenance=%s',
      day.trip_id, title, input.provenance || 'unknown',
    );
  }

  return formatStop(row);
}

export async function createStop(userId, dayId, input) {
  return writeCreateStop(await resolveCreateStopData(userId, dayId, input));
}

// Plan 11 Wave 2 (fact 11): same resolve/write split as createStop. resolveUpdateStopData
// runs every external call and computes the final field values; writeUpdateStop is pure DB
// and transaction-safe. updateStop composes both, unchanged for existing callers.
// The access checks, title rule and location resolution an existing stop's update goes through.
// Shared by resolveUpdateStopData and previewStopLocation (see resolveCreateLocation).
async function resolveUpdateLocation(userId, stopId, input) {
  const existing = assertStopAccess(userId, stopId);

  const isMoving = input.dayId && input.dayId !== existing.day_id;
  const targetDayId = isMoving ? input.dayId : existing.day_id;
  const day = assertDayAccess(userId, targetDayId);

  const title = (input.title ?? existing.title)?.trim();
  const location = await resolveLocationForStop({ day, title, input, existing });
  return { existing, isMoving, targetDayId, day, title, location };
}

// 24-hour clock, the only shape a stop's time may take (the optional-ness is the caller's: see resolveUpdateTime).
export const STOP_TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

// D-39-18: an absent time is kept, null clears it to NULL, "HH:MM" sets it; nothing else is accepted.
function resolveUpdateTime(requested, existingTime) {
  if (requested === undefined) return existingTime;
  if (requested === null) return null;
  if (typeof requested === 'string' && STOP_TIME_RE.test(requested)) return requested;
  throw Object.assign(new Error('Stop time must be 24-hour "HH:MM" or null.'), { status: 400 });
}

export async function resolveUpdateStopData(userId, stopId, input, { photoDescriptor = true, claimedPhotoIds = null } = {}) {
  // Validated first so a bad value fails before any provider lookup.
  resolveUpdateTime(input.time, undefined);
  const { existing, isMoving, targetDayId, day, title, location } = await resolveUpdateLocation(userId, stopId, input);

  const type = input.type ?? existing.type;
  const time = resolveUpdateTime(input.time, existing.time);
  const dayGeo = getDayGeo(day.id);
  const hasExplicitPhoto = input.unsplashPhotoUrl !== undefined;
  const isUserPinned = existing.photo_source === 'user';
  // D6 (Plan 10 Wave 2 §2.4): a bare day move must not re-roll the photo — only a
  // title/type/explicit-photo change warrants a refresh. A user-pinned photo (Plan 10
  // Wave 4 §4.1) is immune to title/type auto-reroll — only an explicit new swap
  // (hasExplicitPhoto) replaces it; "explicit choice wins until the user swaps again".
  const shouldRefreshPhoto = hasExplicitPhoto || ((input.title !== undefined || input.type !== undefined) && !isUserPinned);
  const titleChanged = input.title !== undefined && normalizeText(title) !== normalizeText(existing.title);
  const photo = shouldRefreshPhoto
    ? await resolvePhotoUrl({
      actor: userId,
      title,
      type,
      // Photos want broad-scope imagery, so the resolved city (not the anchor) — Plan 8 Wave 5 §5.1.
      city: dayGeo.city ?? day.city,
      countryCode: location.countryCode,
      resolvedName: location.resolvedName,
      // A title change makes the old stored descriptor stale — fall through to
      // resolvedName+city / title+city instead of reusing it.
      photoQuery: input.photoQuery ?? (titleChanged ? undefined : existing.photo_query),
      sceneType: input.sceneType ?? existing.scene_type,
      excludeIds: [...getTripPhotoIds(day.trip_id, stopId), ...(claimedPhotoIds ?? [])],
      existing: photoOverrideFromInput(input),
      useDescriptor: photoDescriptor,
    })
    : {
      url: existing.unsplash_photo_url,
      photoId: existing.unsplash_photo_id,
      attribution: parseJson(existing.photo_attribution_json, null),
      photoQuery: existing.photo_query,
      sceneType: existing.scene_type,
    };
  if (shouldRefreshPhoto) claimPhoto(claimedPhotoIds, photo);
  const photoSource = hasExplicitPhoto ? 'user' : (shouldRefreshPhoto ? (photo.url ? 'auto' : null) : existing.photo_source);
  // Unsplash API terms require download-tracking on every use of a photo, including a
  // manual swap — the override branch of resolvePhotoUrl skips the search path (and its
  // own trackDownload call), so fire it here from the transient photoDownloadLocation.
  if (hasExplicitPhoto && input.photoDownloadLocation) {
    trackDownload({ downloadLocation: input.photoDownloadLocation });
  }

  return { userId, stopId, existing, input, isMoving, targetDayId, title, type, time, location, photo, photoSource };
}

// D-39-16: the location half of an add (dayId) or an update (stopId), resolved exactly as the real
// create/update would resolve it, with no photo lookup and no write. The resolver's own cache rows
// are the only side effect, and they are what lets the apply reuse the lookup.
export async function previewStopLocation(userId, { dayId, stopId, input, day }) {
  if (stopId) return (await resolveUpdateLocation(userId, stopId, input)).location;
  return (await resolveCreateLocation(userId, dayId, input, day)).location;
}

export function writeUpdateStop(resolved) {
  const { stopId, existing, input, isMoving, targetDayId, title, type, time, location, photo, photoSource } = resolved;
  const db = getDb();

  const sortOrder = isMoving ? nextSortOrder(targetDayId) : (input.sortOrder ?? existing.sort_order);

  const row = db.prepare(`
    UPDATE stops
    SET
      day_id = ?,
      time = ?,
      title = ?,
      type = ?,
      note = ?,
      lat = ?,
      lng = ?,
      unsplash_photo_url = ?,
      unsplash_photo_id = ?,
      photo_attribution_json = ?,
      photo_query = ?,
      scene_type = ?,
      photo_source = ?,
      estimated_cost = ?,
      booking_required = ?,
      best_time = ?,
      duration = ?,
      sort_order = ?,
      is_featured = ?,
      location_query = ?,
      resolved_name = ?,
      resolved_address = ?,
      coordinate_system = ?,
      coordinate_source = ?,
      location_status = ?,
      location_confidence = ?,
      provider_id = ?,
      country_code = ?
    WHERE id = ?
    RETURNING *
  `).get(
    targetDayId,
    time,
    title,
    type,
    input.note ?? existing.note,
    location.lat,
    location.lng,
    photo.url,
    photo.photoId,
    photo.attribution ? JSON.stringify(photo.attribution) : null,
    photo.photoQuery,
    photo.sceneType,
    photoSource,
    input.estimatedCost ?? existing.estimated_cost,
    input.bookingRequired !== undefined ? (input.bookingRequired ? 1 : 0) : existing.booking_required,
    input.bestTime ?? existing.best_time,
    input.duration ?? existing.duration,
    sortOrder,
    input.isFeatured !== undefined ? (input.isFeatured ? 1 : 0) : existing.is_featured,
    location.locationQuery,
    location.resolvedName,
    location.resolvedAddress,
    location.coordinateSystem,
    location.coordinateSource,
    location.locationStatus,
    location.locationConfidence,
    location.providerId,
    location.countryCode,
    stopId,
  );

  return formatStop(row);
}

// D-39-20: Remove on a booking's own stop hides its booking from the Plan (show in itinerary off); the booking stays in Logistics. Edits stay locked.
// On the user-facing routes a booking's stop may be reordered, have its photo changed and its map pin
// corrected (D-25-1: a confirmed pin outlives booking sync), and nothing else. Edit refusals sit on
// updateStop; deleteStop is the raw delete for native stops and refuses a booking's stop, and the route
// reaches a booking's stop through removeStopFromPlan. Booking sync, deleteBooking and the MCP/co-pilot
// apply path (itineraryOps has its own booking-linked check and calls deleteStop only for native stops,
// and resolveUpdateStopData/writeUpdateStop directly) never pass through updateStop.
const BOOKING_STOP_EDITABLE_FIELDS = new Set([
  'sortOrder',
  'unsplashPhotoUrl', 'unsplashPhotoId', 'photoAttribution', 'photoQuery', 'sceneType', 'photoDownloadLocation',
  'lat', 'lng', 'coordinateSystem', 'coordinateSource', 'locationStatus', 'locationConfidence',
  'providerId', 'resolvedName', 'resolvedAddress', 'countryCode',
]);

function bookingStopRefusal(action) {
  return Object.assign(
    new Error(`This stop belongs to its booking, so it can't be ${action} here. Change it in Logistics.`),
    { status: 409 },
  );
}

// D-41-7 (Plan 41): done is a boolean, true stamps the server's clock, false clears it; absent leaves it alone.
function resolveDone(requested) {
  if (requested === undefined || typeof requested === 'boolean') return requested;
  throw Object.assign(new Error('Done must be true or false.'), { status: 400 });
}

// D-41-7 (Plan 41): the tick is one column write. It never resolves a place, searches a photo or moves the stop.
function writeStopDone(stopId, done) {
  const row = getDb().prepare('UPDATE stops SET done_at = ? WHERE id = ? RETURNING *')
    .get(done ? new Date().toISOString() : null, stopId);
  return formatStop(row);
}

export async function updateStop(userId, stopId, input) {
  const existing = assertStopAccess(userId, stopId);
  // D-41-7 (Plan 41): done is not a booking-stop field, so the guard below refuses it there like any other edit.
  if (existing.booking_id) {
    const locked = Object.keys(input || {}).some((key) => input[key] !== undefined && !BOOKING_STOP_EDITABLE_FIELDS.has(key));
    if (locked) throw bookingStopRefusal('edited');
  }
  const { done, ...fields } = input || {};
  const tick = resolveDone(done);
  const hasFields = Object.values(fields).some((value) => value !== undefined);
  if (!hasFields && tick !== undefined) return writeStopDone(stopId, tick);
  const stop = writeUpdateStop(await resolveUpdateStopData(userId, stopId, fields));
  return tick === undefined ? stop : writeStopDone(stopId, tick);
}

export function deleteStop(userId, stopId) {
  const db = getDb();
  const existing = assertStopAccess(userId, stopId);
  if (existing.booking_id) throw bookingStopRefusal('removed');
  db.prepare('DELETE FROM stops WHERE id = ?').run(stopId);
  return { ok: true };
}

// The user-facing Remove. A native stop is deleted. A booking's stop is never deleted on its own: its
// booking's "show in itinerary" is turned off through updateBooking, the path the Logistics checkbox
// uses, and booking sync then removes the stop. The booking itself stays.
// D-40-14 (Plan 40): Remove on a journey's stop hides every leg of the journey (show in itinerary off on each); the bookings stay in Logistics.
// The legs come from chainJourneyLegs over the trip's bookings; a booking journeys ignore is its own chain.
// hiddenBookingIds lists the bookings whose flag this call turned off, in leg order.
export async function removeStopFromPlan(userId, stopId) {
  const existing = assertStopAccess(userId, stopId);
  if (!existing.booking_id) return deleteStop(userId, stopId);
  const owner = getDb().prepare('SELECT trip_id FROM bookings WHERE id = ?').get(existing.booking_id);
  const tripBookings = owner ? listBookingsForTrip(owner.trip_id) : [];
  const chain = chainJourneyLegs(tripBookings).find((legs) => legs.some((leg) => leg.id === existing.booking_id));
  const legs = chain || tripBookings.filter((b) => b.id === existing.booking_id);
  const hiddenBookingIds = [];
  for (const leg of legs) {
    if (!leg.showInItinerary && leg.id !== existing.booking_id) continue;
    await updateBooking(userId, leg.id, { showInItinerary: false });
    hiddenBookingIds.push(leg.id);
  }
  // Sync handles the one stop it finds for the booking. If this stop is still here (an adopted native
  // stop, which sync only unlinks, or a second stop on the same booking), the traveller asked for it gone.
  getDb().prepare('DELETE FROM stops WHERE id = ?').run(stopId);
  return { ok: true, hiddenBookingIds };
}

export function reorderStops(userId, dayId, orderedStopIds) {
  const db = getDb();
  assertDayAccess(userId, dayId);

  const existingIds = db.prepare('SELECT id FROM stops WHERE day_id = ? ORDER BY sort_order ASC, created_at ASC').all(dayId).map((row) => row.id);
  if (existingIds.length !== orderedStopIds.length || existingIds.some((id) => !orderedStopIds.includes(id))) {
    throw Object.assign(new Error('orderedStopIds must contain every stop for the day exactly once'), {
      status: 400,
    });
  }

  const reorder = db.transaction(() => {
    const update = db.prepare('UPDATE stops SET sort_order = ? WHERE id = ?');
    orderedStopIds.forEach((id, index) => {
      update.run(index + 1, id);
    });
  });

  reorder();

  return db.prepare('SELECT * FROM stops WHERE day_id = ? ORDER BY sort_order ASC, created_at ASC').all(dayId).map(formatStop);
}

function inferBookingStop(booking) {
  if (!booking.show_in_itinerary) return null;

  if (booking.type === 'hotel') {
    const [datePart, timePart] = String(booking.start_datetime || '').split('T');
    const date = datePart || null;
    if (!date) return null;
    return {
      date,
      time: timePart ? timePart.slice(0, 5) : '15:00',
      title: booking.title,
      type: 'hotel',
      note: [booking.booking_source, booking.confirmation_ref].filter(Boolean).join(' • ') || null,
      bookingRequired: true,
      isFeatured: true,
      locationQuery: booking.destination || booking.title,
      cityHint: booking.destination || booking.origin || '',
    };
  }

  if (!booking.start_datetime || !String(booking.start_datetime).includes('T')) {
    return null;
  }

  const [date, time] = booking.start_datetime.split('T');
  // owner decision 2026-12-22 (arrival pins): a bare code the airport table lacks is searched as an airport, not as three letters.
  const destination = booking.destination?.trim();
  const unlistedAirport = booking.type === 'flight' && airportCodeFromString(destination) === destination
    && destination && !airportCoordinates(destination);
  return {
    date,
    time: time.slice(0, 5),
    title: booking.title,
    // D-40-34 (Plan 40): a bus is transport, so its stop is a transit stop like a train's or a ferry's.
    type: ['train', 'flight', 'ferry', 'bus'].includes(booking.type) ? 'transit' : 'booked',
    note: [booking.origin, booking.destination, booking.confirmation_ref].filter(Boolean).join(' • ') || null,
    bookingRequired: true,
    isFeatured: booking.type === 'flight',
    locationQuery: unlistedAirport
      ? `${destination} airport`
      : booking.type === 'other' ? (booking.destination || booking.title) : (booking.destination || booking.origin || booking.title),
    cityHint: booking.destination || booking.origin || '',
  };
}

function cleanupLinkedStop(stop) {
  if (!stop) return;
  const db = getDb();
  if (stop.booking_required) {
    db.prepare('DELETE FROM stops WHERE id = ?').run(stop.id);
  } else {
    db.prepare('UPDATE stops SET booking_id = NULL WHERE id = ?').run(stop.id);
  }
}

function findMatchingStopForBooking(dayId, booking, location) {
  if (booking.type !== 'other') return null;
  const db = getDb();
  const title = normalizeText(booking.title);
  const destination = normalizeText(booking.destination);
  const providerId = location?.providerId;

  const rows = db.prepare(`
    SELECT *
    FROM stops
    WHERE day_id = ?
      AND (booking_id IS NULL OR booking_id = ?)
    ORDER BY sort_order ASC, created_at ASC
  `).all(dayId, booking.id);

  return rows.find((stop) => {
    const stopTitle = normalizeText(stop.title);
    const stopQuery = normalizeText(stop.location_query);
    const textMatch = (title && (stopTitle === title || stopQuery === title))
      || (destination && (stopTitle === destination || stopQuery === destination));
    const providerMatch = providerId && stop.provider_id && providerId === stop.provider_id;
    return textMatch || providerMatch;
  }) || null;
}

export async function backfillTripPhotos(userId, tripId) {
  const db = getDb();
  const trip = db.prepare('SELECT id FROM trips WHERE id = ? AND owner_id = ?').get(tripId, userId);
  if (!trip) throw Object.assign(new Error('Not found'), { status: 404 });

  const nullStops = db.prepare(`
    SELECT s.id, s.title, s.type, s.day_id, d.city, d.trip_id, d.date,
      s.photo_query, s.scene_type, s.resolved_name, s.country_code
    FROM stops s
    JOIN days d ON s.day_id = d.id
    WHERE d.trip_id = ? AND s.unsplash_photo_url IS NULL AND s.type != 'transit'
  `).all(tripId);

  const excludeIds = getTripPhotoIds(tripId);
  const updated = [];
  for (const s of nullStops) {
    // Photos want broad-scope imagery, so the resolved city (not the anchor) — Plan 8 Wave 5 §5.1.
    const dayGeo = getDayGeo(s.day_id);
    const photo = await resolvePhotoUrl({
      actor: userId,
      title: s.title,
      type: s.type,
      city: dayGeo.city ?? s.city,
      countryCode: s.country_code,
      resolvedName: s.resolved_name,
      photoQuery: s.photo_query,
      sceneType: s.scene_type,
      excludeIds,
    });
    if (photo.url) {
      db.prepare(`
        UPDATE stops
        SET unsplash_photo_url = ?, unsplash_photo_id = ?, photo_attribution_json = ?, photo_query = ?, scene_type = ?
        WHERE id = ?
      `).run(
        photo.url,
        photo.photoId,
        photo.attribution ? JSON.stringify(photo.attribution) : null,
        photo.photoQuery,
        photo.sceneType,
        s.id,
      );
      updated.push(s.id);
      if (photo.photoId) excludeIds.push(photo.photoId);
    }
  }
  return updated;
}

export async function repairTripStopLocations(userId, tripId) {
  const db = getDb();
  const trip = db.prepare('SELECT id FROM trips WHERE id = ? AND owner_id = ?').get(tripId, userId);
  if (!trip) throw Object.assign(new Error('Not found'), { status: 404 });

  // Include curated-source stops: they were previously set from AI-estimated curated data
  // and need to be re-resolved with accurate Nominatim data.
  const stopsToRepair = db.prepare(`
    SELECT s.*
    FROM stops s
    JOIN days d ON d.id = s.day_id
    WHERE d.trip_id = ?
      AND s.location_status != 'user_confirmed'
      AND (s.coordinate_system = 'unknown' OR s.coordinate_source = 'curated')
      AND (s.location_query IS NOT NULL OR s.title IS NOT NULL)
  `).all(tripId);

  let repairedCount = 0;
  for (const stop of stopsToRepair) {
    // owner decision 2026-12-22 (arrival pins): a transport booking's stop is repaired the way booking sync resolves it, never by its day.
    const booking = stop.booking_id ? db.prepare('SELECT * FROM bookings WHERE id = ?').get(stop.booking_id) : null;
    if (booking && TRANSPORT_TYPES.has(booking.type) && booking.destination?.trim()) {
      const { ok, location } = await resolveBookingStopData(booking, { actor: userId });
      if (ok && location.lat !== null && location.locationStatus !== 'unresolved'
        && (location.lat !== stop.lat || location.lng !== stop.lng)) {
        writeStopLocation(stop.id, location);
        repairedCount += 1;
      }
      continue;
    }

    const queryText = (stop.location_query || stop.title).trim();
    // Same derived-geography bias as create/update — city_override alone was the
    // weakest available signal; the full precedence (hotel/transit/previous-day) wins.
    const dayGeo = getDayGeo(stop.day_id);
    const city = dayGeo.city;
    const country = dayGeo.countryCode;

    // Use Nominatim for accurate OSM WGS-84 data; fall back to city=null if city-specific fails
    let resolution = await resolvePlace({ queryText, city, country, allowNetwork: true, preferNominatim: true });
    if (resolution.locationStatus === 'unresolved' && city) {
      resolution = await resolvePlace({ queryText, city: null, country, allowNetwork: true, preferNominatim: true });
    }
    if (resolution.locationStatus === 'unresolved') {
      resolution = await resolvePlace({ queryText, city, country, allowNetwork: false, preferNominatim: false });
    }
    if (resolution.locationStatus === 'unresolved' && city) {
      resolution = await resolvePlace({ queryText, city: null, country, allowNetwork: false, preferNominatim: false });
    }
    if (resolution.locationStatus !== 'unresolved' && resolution.lat !== null) {
      db.prepare(`
        UPDATE stops
        SET lat = ?, lng = ?, coordinate_system = ?, coordinate_source = ?,
            location_status = ?, location_confidence = ?, provider_id = ?,
            resolved_name = COALESCE(resolved_name, ?),
            resolved_address = COALESCE(resolved_address, ?),
            country_code = COALESCE(country_code, ?)
        WHERE id = ?
      `).run(
        resolution.lat,
        resolution.lng,
        resolution.coordinateSystem,
        resolution.coordinateSource,
        resolution.locationStatus,
        resolution.confidence,
        resolution.providerId,
        resolution.resolvedName,
        resolution.resolvedAddress,
        resolution.countryCode,
        stop.id,
      );
      repairedCount += 1;
    }
  }

  return { repaired: repairedCount, total: stopsToRepair.length };
}

function parseBookingDetails(booking) {
  try {
    return JSON.parse(booking.details_json || '{}') || {};
  } catch {
    return {};
  }
}

// Bookings created via Google Places autocomplete carry a placeId (and, since the
// coordinate plumbing fix, exact lat/lng) in details_json. Those coordinates are
// authoritative — using them skips the free-text geocoding chain entirely.
async function bookingPlaceLocation(booking) {
  const details = parseBookingDetails(booking);
  if (!details.placeId) return null;

  let { lat, lng } = details;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    // Legacy booking: placeId was stored before coordinates were kept. Backfill once.
    try {
      const place = await lookupHotelDetails(details.placeId);
      if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) return null;
      lat = place.lat;
      lng = place.lng;
      // D-45-1 (Plan 45): `booking` may be a previewed change that is not written yet, so only the coordinates are
      // added to the stored details, and only while the stored booking still names this place.
      const stored = getDb().prepare('SELECT details_json FROM bookings WHERE id = ?').get(booking.id);
      const storedDetails = stored ? parseBookingDetails(stored) : {};
      if (storedDetails.placeId === details.placeId) {
        getDb().prepare('UPDATE bookings SET details_json = ? WHERE id = ?')
          .run(JSON.stringify({ ...storedDetails, lat, lng }), booking.id);
      }
    } catch (error) {
      console.error('[stops] placeId coordinate backfill failed for booking %s: %s', booking.id, error.message);
      return null;
    }
  }

  return {
    lat,
    lng,
    coordinateSystem: 'wgs84',
    coordinateSource: 'places',
    locationStatus: 'resolved',
    locationConfidence: 0.95,
    providerId: `google:${details.placeId}`,
    resolvedName: details.displayName || booking.title,
    resolvedAddress: details.formattedAddress || null,
    countryCode: null,
  };
}

const TRANSPORT_TYPES = new Set(['flight', 'train', 'bus', 'ferry']);

// owner decision 2026-12-22 (arrival pins): a transport stop sits at the arrival, so its geography is the booking's, never the departure day's.
function bookingArrivalGeo(booking) {
  if (!TRANSPORT_TYPES.has(booking.type)) return null;
  return arrivalGeoForBookingRow(booking, parseBookingDetails(booking));
}

// owner decision 2026-12-22 (arrival pins): a flight to a code in the airport table is pinned from the table, with no provider lookup.
function bookingAirportLocation(booking, arrival) {
  if (booking.type !== 'flight') return null;
  const code = airportCodeFromString(booking.destination);
  const coordinates = airportCoordinates(code);
  if (!coordinates) return null;
  const name = booking.destination.trim().slice(code.length).replace(/^\s*[-–]\s*/, '');
  return {
    ...coordinates,
    coordinateSystem: 'wgs84',
    coordinateSource: 'airport',
    locationStatus: 'resolved',
    locationConfidence: 0.95,
    providerId: null,
    resolvedName: name || cityFromIata(code) || arrival.city || code,
    resolvedAddress: null,
    countryCode: arrival.countryCode,
  };
}

// Booking-driven stops fall back to the extraction's own country when the place
// resolver (or a placeId lookup, which never reports one) didn't provide one.
function bookingCountryCode(booking) {
  const details = parseBookingDetails(booking);
  return bookingArrivalGeo(booking)?.countryCode || details.destinationCountryCode || details.countryCode || null;
}

// D-25-1: a booking re-save must never move a stop the user has pinned. This is
// NOT redundant with resolveLocationForStop's protectedUserPin guard — that guard
// is unreachable from syncStopWithBooking, because a placeId booking's input
// (real lat/lng, coordinateSource: 'places') satisfies trustedCoordinates, and
// the earlier trustedCoordinates guard returns before protectedUserPin is ever
// evaluated. See docs/superpowers/plans/Implementation Plan 25 Booking Sync User
// Pin Precedence.md.
function linkedStopHoldsConfirmedLocation(existingStop) {
  return existingStop?.location_status === 'user_confirmed';
}

// Plan 28 W2.2 (F-28-5): split, like resolveCreateStopData/writeCreateStop, into an
// async resolve phase (external geocode/photo I/O) and a sync write phase (DB only).
// The MCP apply path runs resolveBookingStopData outside a transaction and
// writeBookingStop inside one atomic transaction alongside its other writes; the app
// path (syncStopWithBooking) composes both and is behaviourally identical to before
// the split.
// Plan 28 W3.1: `{ day }` lets a newTrip apply pass a provisional day (the trip and its
// real days don't exist yet — createTrip runs inside the same outer transaction,
// F-28-12/D-28-3) — undefined (the default, every other caller) means "look the day up
// in the DB" as before; an explicit `null` means "this booking's date falls outside the
// client-supplied range", which resolves the same way a missing DB row always has.
// owner decision 2026-12-22 (arrival pins): `pendingBookings` are the batch's unwritten bookings; only server callers supply them.
export async function resolveBookingStopData(booking, { actor, day: providedDay, photoDescriptor = true, claimedPhotoIds = null, pendingBookings = [] } = {}) {
  const db = getDb();
  const existingStop = db.prepare('SELECT * FROM stops WHERE booking_id = ?').get(booking.id);
  const inferred = inferBookingStop(booking);

  if (!inferred) {
    return { ok: false, reason: 'not_shown_in_itinerary', existingStop };
  }

  const day = providedDay !== undefined
    ? providedDay
    : db.prepare('SELECT * FROM days WHERE trip_id = ? AND date = ? LIMIT 1').get(booking.trip_id, inferred.date);
  if (!day) {
    return { ok: false, reason: 'no_day_for_date', existingStop };
  }

  // Skip bookingPlaceLocation entirely for a pinned stop — it's the only path that
  // can trigger a paid lookupHotelDetails call during a booking save (the legacy
  // backfill branch above), and a pinned stop has no use for its result anyway.
  const pinned = linkedStopHoldsConfirmedLocation(existingStop);
  const arrival = bookingArrivalGeo(booking);
  const placeLocation = pinned ? null : await bookingPlaceLocation(booking);
  const knownLocation = placeLocation
    ? { ...placeLocation, countryCode: arrival?.countryCode ?? placeLocation.countryCode }
    : (pinned || !arrival ? null : bookingAirportLocation(booking, arrival));
  // An empty destination leaves the query on the origin or title, which the day's own context still fits.
  const locationContext = arrival && booking.destination?.trim()
    ? { city: arrival.city, country: arrival.countryCode }
    : undefined;
  const resolvedLocation = await resolveLocationForStop({
    day,
    title: inferred.title,
    input: knownLocation
      ? { title: inferred.title, locationQuery: inferred.locationQuery, ...knownLocation }
      : {
        title: inferred.title,
        locationQuery: inferred.locationQuery,
        coordinateSource: 'booking',
        locationContext,
      },
    // A transport booking's new pin must not inherit the country of the pin it replaces.
    existing: arrival && knownLocation ? null : existingStop,
    pendingBookings,
  });
  const location = {
    ...resolvedLocation,
    countryCode: resolvedLocation.countryCode || bookingCountryCode(booking),
  };

  // Photos want broad-scope imagery, so the resolved city wins when present, falling
  // back to the booking's own city hint then the raw seed — Plan 8 Wave 5 §5.1.
  const dayGeo = getDayGeo(day.id, { pendingBookings });
  const photo = await resolvePhotoUrl({
    actor,
    title: inferred.title,
    type: inferred.type,
    city: dayGeo.city || inferred.cityHint || day.city,
    countryCode: location.countryCode,
    resolvedName: location.resolvedName,
    // Booking stops carry no descriptor; dedup only matters for the new-INSERT search
    // path — an existing stop is a pure passthrough via `existing`.
    excludeIds: existingStop ? [] : [...getTripPhotoIds(day.trip_id), ...(claimedPhotoIds ?? [])],
    existing: existingStop
      ? {
        url: existingStop.unsplash_photo_url,
        photoId: existingStop.unsplash_photo_id,
        attribution: parseJson(existingStop.photo_attribution_json, null),
        photoQuery: existingStop.photo_query,
        sceneType: existingStop.scene_type,
      }
      : undefined,
    useDescriptor: photoDescriptor,
  });
  claimPhoto(claimedPhotoIds, photo);

  return { ok: true, booking, existingStop, day, inferred, location, photo };
}

// Writes a stop's location columns and nothing else; location is the camelCase shape the resolve phase returns.
export function writeStopLocation(stopId, location) {
  getDb().prepare(`
    UPDATE stops
    SET lat = ?, lng = ?, location_query = ?, resolved_name = ?, resolved_address = ?,
        coordinate_system = ?, coordinate_source = ?, location_status = ?,
        location_confidence = ?, provider_id = ?, country_code = ?
    WHERE id = ?
  `).run(
    location.lat,
    location.lng,
    location.locationQuery,
    location.resolvedName,
    location.resolvedAddress,
    location.coordinateSystem,
    location.coordinateSource,
    location.locationStatus,
    location.locationConfidence,
    location.providerId,
    location.countryCode,
    stopId,
  );
}

export function writeBookingStop(resolved) {
  if (!resolved.ok) {
    cleanupLinkedStop(resolved.existingStop);
    return null;
  }

  const { booking, existingStop, day, inferred, location, photo } = resolved;
  const db = getDb();

  if (existingStop) {
    const row = db.prepare(`
      UPDATE stops
      SET
        day_id = ?,
        booking_id = ?,
        time = ?,
        title = ?,
        type = ?,
        note = ?,
        lat = ?,
        lng = ?,
        unsplash_photo_url = ?,
        unsplash_photo_id = ?,
        photo_attribution_json = ?,
        photo_query = ?,
        scene_type = ?,
        booking_required = 1,
        is_featured = ?,
        location_query = ?,
        resolved_name = ?,
        resolved_address = ?,
        coordinate_system = ?,
        coordinate_source = ?,
        location_status = ?,
        location_confidence = ?,
        provider_id = ?,
        country_code = ?
      WHERE id = ?
      RETURNING *
    `).get(
      day.id,
      booking.id,
      inferred.time,
      inferred.title,
      inferred.type,
      inferred.note,
      location.lat,
      location.lng,
      photo.url,
      photo.photoId,
      photo.attribution ? JSON.stringify(photo.attribution) : null,
      photo.photoQuery,
      photo.sceneType,
      inferred.isFeatured ? 1 : 0,
      location.locationQuery,
      location.resolvedName,
      location.resolvedAddress,
      location.coordinateSystem,
      location.coordinateSource,
      location.locationStatus,
      location.locationConfidence,
      location.providerId,
      location.countryCode,
      existingStop.id,
    );
    return formatStop(row);
  }

  const matchingStop = findMatchingStopForBooking(day.id, booking, location);
  if (matchingStop) {
    const row = db.prepare(`
      UPDATE stops
      SET
        booking_id = ?,
        lat = COALESCE(lat, ?),
        lng = COALESCE(lng, ?),
        location_query = COALESCE(location_query, ?),
        resolved_name = COALESCE(resolved_name, ?),
        resolved_address = COALESCE(resolved_address, ?),
        coordinate_system = CASE WHEN coordinate_system = 'unknown' THEN ? ELSE coordinate_system END,
        coordinate_source = COALESCE(coordinate_source, ?),
        location_status = CASE WHEN location_status = 'unresolved' THEN ? ELSE location_status END,
        location_confidence = COALESCE(location_confidence, ?),
        provider_id = COALESCE(provider_id, ?),
        country_code = COALESCE(country_code, ?)
      WHERE id = ?
      RETURNING *
    `).get(
      booking.id,
      location.lat,
      location.lng,
      location.locationQuery,
      location.resolvedName,
      location.resolvedAddress,
      location.coordinateSystem,
      location.coordinateSource,
      location.locationStatus,
      location.locationConfidence,
      location.providerId,
      location.countryCode,
      matchingStop.id,
    );
    return formatStop(row);
  }

  const row = db.prepare(`
    INSERT INTO stops (
      day_id, booking_id, time, title, type, note, lat, lng, unsplash_photo_url,
      unsplash_photo_id, photo_attribution_json, photo_query, scene_type,
      booking_required, sort_order, is_featured, location_query, resolved_name,
      resolved_address, coordinate_system, coordinate_source, location_status,
      location_confidence, provider_id, country_code
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING *
  `).get(
    day.id,
    booking.id,
    inferred.time,
    inferred.title,
    inferred.type,
    inferred.note,
    location.lat,
    location.lng,
    photo.url,
    photo.photoId,
    photo.attribution ? JSON.stringify(photo.attribution) : null,
    photo.photoQuery,
    photo.sceneType,
    nextSortOrder(day.id),
    inferred.isFeatured ? 1 : 0,
    location.locationQuery,
    location.resolvedName,
    location.resolvedAddress,
    location.coordinateSystem,
    location.coordinateSource,
    location.locationStatus,
    location.locationConfidence,
    location.providerId,
    location.countryCode,
  );

  return formatStop(row);
}

export async function syncStopWithBooking(booking, { actor, pendingBookings } = {}) {
  return writeBookingStop(await resolveBookingStopData(booking, { actor, pendingBookings }));
}
