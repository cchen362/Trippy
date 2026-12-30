// Saved places (Plan 44). A save belongs to a person and a city, never to a trip: a trip's list is
// worked out on every read from who is on the trip and which city is asked for.
//
// D-44-1 (Plan 44): every save is open to everyone on the trip, with the saver's name; there are no private saves.
import { getDb } from '../db/database.js';
import {
  COPIED_PLACE_COLUMNS,
  listTripSavesInCity,
  listTripSavesOfPlace,
  findTripSave,
  findOwnSave,
  findCataloguePlaceById,
  findCataloguePlaceByIdentity,
  listActiveCataloguePlaces,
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
import { canonicalGeoKey, scopesMatch } from '../utils/geoIdentity.js';
import { normalizeName } from '../utils/placeNames.js';

// The trip's cities: its stored scopes, then every city its days resolve to.
function tripCities(tripId, viewerId) {
  const days = listDaysForTrip(tripId, viewerId, listBookingsForTrip(tripId));
  const dayDerivedPairs = deriveTripDestinationPairsFromDays(
    days.map((d) => ({ city: d.resolvedCity, cityCountry: d.resolvedCountry })),
  );
  return mergeDestinationPairs(listTripScopes(tripId), dayDerivedPairs)
    .map((pair) => ({ cityName: pair.city, cityKey: pair.canonicalKey, countryCode: pair.countryCode }));
}

const catalogueRowOf = (db, save) => findCataloguePlaceByIdentity(db, {
  cityKey: save.city_key,
  countryCode: save.country_code,
  normalizedName: save.normalized_name,
});

// An archived or missing row says nothing about the place; the freshest copy stands for it.
const freshestCopy = (saves) => saves.reduce((best, save) => (save.copied_at > best.copied_at ? save : best));

const placeKey = (save) => `${save.city_key}|${save.country_code}|${save.normalized_name}`;

/**
 * Turns every save of one place into the entry a trip sees, bringing the copies up to date with the
 * catalogue on the way (plan §2.4). Call inside a transaction: it writes.
 * @param {object[]} saves rows of one place, in saving order
 */
function readEntry(db, saves, viewerId, now) {
  const [first] = saves;
  const row = catalogueRowOf(db, first);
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

  const freshest = freshestCopy(saves);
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

// Every place the trip's people saved in the asked-for cities, as { entry, saves }, best first.
function readTripSaves(tripId, viewerId, { city, countryCode } = {}) {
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
      .map((saves) => ({ entry: readEntry(db, saves, viewerId, now), saves }))
      .sort((a, b) => compareEntries(a.entry, b.entry));
  })();
}

export function listSavedPlaces(tripId, viewerId, asked) {
  return readTripSaves(tripId, viewerId, asked).map(({ entry }) => entry);
}

// The same list with one id per place that an MCP add_stop can cite: the viewer's own save, else the first
// saver's. The app's wire keeps sending an id for the viewer's own save only (F-45-25, Plan 45).
export function listCitableSavedPlaces(tripId, viewerId) {
  return readTripSaves(tripId, viewerId).map(({ entry, saves }) => ({
    ...entry,
    savedId: (saves.find((save) => save.user_id === viewerId) ?? saves[0]).id,
  }));
}

/**
 * The place a savedId stands for on this trip, as the list shows it: the active catalogue row, else the
 * freshest copy held by the trip's people. Reads only. A save by someone who is not on the trip is 'unknown',
 * the same as an id that does not exist.
 * @returns {{kind: 'unknown'} | {kind: 'out_of_scope', cityName: string}
 *   | {kind: 'ok', place: object, cityName: string, countryCode: string}}
 */
export function findSavedPlaceForTrip(tripId, savedId) {
  const db = getDb();
  const cited = findTripSave(db, tripId, savedId);
  if (!cited) return { kind: 'unknown' };

  // The saver is on the trip, and a trip's cities are the same for everyone on it.
  const inTrip = tripCities(tripId, cited.user_id).some((city) => city.cityKey === cited.city_key
    && (city.countryCode === null || city.countryCode === cited.country_code));
  if (!inTrip) return { kind: 'out_of_scope', cityName: cited.city_name };

  const row = catalogueRowOf(db, cited);
  const freshest = freshestCopy(listTripSavesOfPlace(db, tripId, {
    cityKey: cited.city_key,
    countryCode: cited.country_code,
    normalizedName: cited.normalized_name,
  }));
  return {
    kind: 'ok',
    place: row?.status === 'active' ? row : freshest,
    cityName: freshest.city_name,
    countryCode: cited.country_code,
  };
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

// The Discovery place a pasted one is: the same name in the same city, in either of the names a catalogue row holds.
function sameCataloguePlace(db, city, names) {
  const wanted = names.filter(Boolean).map(normalizeName).filter(Boolean);
  const rows = listActiveCataloguePlaces(db, city);
  return rows.find((row) => wanted.includes(row.normalized_name))
    ?? rows.find((row) => row.local_name && wanted.includes(normalizeName(row.local_name)));
}

/**
 * Saves places a traveller brought in a plan, for that traveller. Call inside the transaction that makes the trip.
 *
 * D-47-3 (Plan 47): a save may be of a place Discovery never listed. It then stands on its own copy, with no pin
 * ('pending': nothing has looked it up yet), and becomes the catalogue's place if Discovery lists one of its name later.
 * A place the city's catalogue already holds is saved as that place, as if from its Discovery card.
 *
 * A city written another way than the trip writes it is filed under the trip's spelling, or the trip would not list it. A
 * place in a town the trip does not hold keeps its own town (`inTrip` false): the trip's list leaves it out, and
 * Discovery shows it when that town is opened (D-44-11).
 * @param {{name: string, localName: string|null, description: string, category: string, photoQuery: string,
 *   city: string|null, countryCode: string|null}[]} places
 * @returns {{cityName: string, inTrip: boolean}[]} in the order given
 */
export function savePastedPlaces(tripId, userId, places) {
  assertTripAccess(userId, tripId);
  const db = getDb();
  const cities = tripCities(tripId, userId);
  const now = new Date().toISOString();

  return places.map((place) => {
    const tripCity = place.city ? cities.find((city) => scopesMatch(city.cityName, place.city)) : cities[0];
    const cityName = tripCity?.cityName ?? place.city;
    const cityKey = tripCity?.cityKey ?? canonicalGeoKey(cityName);
    if (!cityKey) {
      throw Object.assign(new Error(`"${place.name}" has no city, so it cannot be saved for later. Give the trip a destination.`), { status: 400 });
    }
    const countryCode = (tripCity ? tripCity.countryCode : place.countryCode) ?? '';

    const listed = sameCataloguePlace(db, { cityKey, countryCode }, [place.name, place.localName]);
    insertSave(db, userId, listed ?? {
      city_key: cityKey,
      country_code: countryCode,
      city_name: cityName,
      normalized_name: normalizeName(place.name),
      name: place.name,
      local_name: place.localName,
      aliases_json: '[]',
      category: place.category,
      description: place.description,
      why_go: null,
      estimated_duration: null,
      opening_hours: null,
      provider_place_id: null,
      lat: null,
      lng: null,
      provenance: 'pending',
      photo_query: place.photoQuery || null,
      scene_type: null,
    }, now, 'plan');
    return { cityName, inTrip: Boolean(tripCity) };
  });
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
