// Saved places (Plan 44). A save belongs to a person and a city, never to a trip: a trip's list is
// worked out on every read from who is on the trip and which city is asked for.
//
// D-44-1 (Plan 44): every save is open to everyone on the trip, with the saver's name; there are no private saves.
import { getDb } from '../db/database.js';
import {
  COPIED_PLACE_COLUMNS,
  listTripSavesInCity,
  listTripSavesOfPlace,
  findOwnSave,
  findCataloguePlaceById,
  findCataloguePlaceByIdentity,
  insertSave,
  updateSaveCopy,
  markSaveUnlisted,
  deleteSave,
} from '../db/savedPlaces.js';
import {
  assertTripAccess,
  listTripScopes,
  listBookingsForTrip,
  listDaysForTrip,
  deriveTripDestinationPairsFromDays,
  mergeDestinationPairs,
} from './trips.js';
import { cataloguePlaceFields } from './discoveryPlaceWire.js';
import { canonicalGeoKey } from '../utils/geoIdentity.js';

// The trip's cities: its stored scopes, then every city its days resolve to.
function tripCities(tripId, viewerId) {
  const days = listDaysForTrip(tripId, viewerId, listBookingsForTrip(tripId));
  const dayDerivedPairs = deriveTripDestinationPairsFromDays(
    days.map((d) => ({ city: d.resolvedCity, cityCountry: d.resolvedCountry })),
  );
  return mergeDestinationPairs(listTripScopes(tripId), dayDerivedPairs)
    .map((pair) => ({ cityKey: pair.canonicalKey, countryCode: pair.countryCode }));
}

const placeKey = (save) => `${save.city_key}|${save.country_code}|${save.normalized_name}`;

/**
 * Turns every save of one place into the entry a trip sees, bringing the copies up to date with the
 * catalogue on the way (plan §2.4). Call inside a transaction: it writes.
 * @param {object[]} saves rows of one place, in saving order
 */
function readEntry(db, saves, viewerId, now) {
  const [first] = saves;
  const row = findCataloguePlaceByIdentity(db, {
    cityKey: first.city_key,
    countryCode: first.country_code,
    normalizedName: first.normalized_name,
  });
  const active = row?.status === 'active';

  if (active) {
    for (const save of saves) {
      if (COPIED_PLACE_COLUMNS.every((column) => save[column] === row[column])) continue;
      updateSaveCopy(db, save.id, row, now);
    }
  } else if (row?.status === 'suppressed') {
    // Stamped on the copy so the warning outlives the catalogue row.
    for (const save of saves) {
      if (save.unlisted_at) continue;
      markSaveUnlisted(db, save.id, now);
      save.unlisted_at = now;
    }
  }

  // An archived or missing row says nothing about the place; the freshest copy stands for it.
  const freshest = saves.reduce((best, save) => (save.copied_at > best.copied_at ? save : best));
  const source = active ? row : freshest;

  return {
    key: placeKey(first),
    cityKey: first.city_key,
    countryCode: first.country_code,
    cityName: freshest.city_name,
    listed: !saves.some((save) => save.unlisted_at),
    place: { id: active ? row.id : null, category: source.category, ...cataloguePlaceFields(source) },
    savedBy: saves.map((save) => {
      const isYou = save.user_id === viewerId;
      return {
        userId: save.user_id,
        displayName: save.saver_name,
        isYou,
        ...(isYou ? { savedId: save.id } : {}),
        savedAt: save.created_at,
      };
    }),
  };
}

// Most savers first, then the most recently saved.
function compareEntries(a, b) {
  const latest = (entry) => entry.savedBy.at(-1).savedAt;
  return (b.savedBy.length - a.savedBy.length)
    || latest(b).localeCompare(latest(a))
    || a.key.localeCompare(b.key);
}

export function listSavedPlaces(tripId, viewerId, { city, countryCode } = {}) {
  assertTripAccess(viewerId, tripId);
  const db = getDb();

  return db.transaction(() => {
    // D-44-11 (Plan 44): an asked-for city is listed whether or not the trip holds it.
    const cities = city === undefined
      ? tripCities(tripId, viewerId)
      : [{ cityKey: canonicalGeoKey(city), countryCode: countryCode ?? null }];

    const savesByPlace = new Map();
    for (const asked of cities) {
      for (const save of listTripSavesInCity(db, tripId, asked)) {
        const key = placeKey(save);
        if (!savesByPlace.has(key)) savesByPlace.set(key, []);
        savesByPlace.get(key).push(save);
      }
    }

    const now = new Date().toISOString();
    return [...savesByPlace.values()]
      .map((saves) => readEntry(db, saves, viewerId, now))
      .sort(compareEntries);
  })();
}

export function savePlace(tripId, viewerId, placeId) {
  assertTripAccess(viewerId, tripId);
  const db = getDb();

  return db.transaction(() => {
    const cataloguePlace = findCataloguePlaceById(db, placeId);
    if (!cataloguePlace) {
      throw Object.assign(new Error('Place not found'), { status: 404 });
    }
    if (cataloguePlace.status !== 'active') {
      throw Object.assign(new Error('This place is no longer listed, so it cannot be saved'), { status: 409 });
    }

    const now = new Date().toISOString();
    const created = insertSave(db, viewerId, cataloguePlace, now);
    const saves = listTripSavesOfPlace(db, tripId, {
      cityKey: cataloguePlace.city_key,
      countryCode: cataloguePlace.country_code,
      normalizedName: cataloguePlace.normalized_name,
    });
    return { entry: readEntry(db, saves, viewerId, now), created };
  })();
}

// Returns the place as the trip sees it without the viewer, because the screen keeps an unsaved card
// in place until the tab is opened again.
export function removeSavedPlace(tripId, viewerId, savedId) {
  assertTripAccess(viewerId, tripId);
  const db = getDb();

  return db.transaction(() => {
    const own = findOwnSave(db, savedId, viewerId);
    if (!own) {
      throw Object.assign(new Error('Saved place not found'), { status: 404 });
    }

    const saves = listTripSavesOfPlace(db, tripId, {
      cityKey: own.city_key,
      countryCode: own.country_code,
      normalizedName: own.normalized_name,
    });
    const entry = readEntry(db, saves, viewerId, new Date().toISOString());
    deleteSave(db, own.id);
    return { ...entry, savedBy: entry.savedBy.filter((saver) => !saver.isYou) };
  })();
}
