// Queries for saved places (Plan 44). Every function takes `db` first, like db/discoveryCatalogue.js.

// The columns a save copies from its catalogue row. Insert, update and comparison all derive from
// this list, so they cannot drift. The names are the same in saved_places and discovery_places.
export const COPIED_PLACE_COLUMNS = Object.freeze([
  'name', 'local_name', 'aliases_json', 'category', 'description', 'why_go', 'estimated_duration',
  'opening_hours', 'provider_place_id', 'lat', 'lng', 'provenance', 'photo_query', 'scene_type',
]);

// D-44-1 (Plan 44): the saves of everyone who is on the trip at the moment of the read, its owner and collaborators.
const SAVES_BY_TRIP_PEOPLE = `
  SELECT s.*, u.display_name AS saver_name
  FROM saved_places s
  JOIN users u ON u.id = s.user_id
  WHERE s.user_id IN (
    SELECT owner_id FROM trips WHERE id = @tripId
    UNION
    SELECT user_id FROM trip_collaborators WHERE trip_id = @tripId
  )
`;

const SAVER_ORDER = 'ORDER BY s.created_at ASC, s.id ASC';

// A null countryCode matches the city key alone; '' is itself a country bucket and matches only ''.
export function listTripSavesInCity(db, tripId, { cityKey, countryCode }) {
  return db.prepare(`
    ${SAVES_BY_TRIP_PEOPLE}
      AND s.city_key = @cityKey
      AND (@countryCode IS NULL OR s.country_code = @countryCode)
    ${SAVER_ORDER}
  `).all({ tripId, cityKey, countryCode });
}

export function listTripSavesOfPlace(db, tripId, { cityKey, countryCode, normalizedName }) {
  return db.prepare(`
    ${SAVES_BY_TRIP_PEOPLE}
      AND s.city_key = @cityKey
      AND s.country_code = @countryCode
      AND s.normalized_name = @normalizedName
    ${SAVER_ORDER}
  `).all({ tripId, cityKey, countryCode, normalizedName });
}

// One save, when the person who made it is on the trip now.
export function findTripSave(db, tripId, savedId) {
  return db.prepare(`${SAVES_BY_TRIP_PEOPLE} AND s.id = @savedId`).get({ tripId, savedId });
}

/** The name and the town of everything one person saved, in any town. */
export function listOwnSaveNames(db, userId) {
  return db.prepare('SELECT city_key, name, local_name FROM saved_places WHERE user_id = ? ORDER BY id').all(userId);
}

export function findOwnSave(db, savedId, userId) {
  return db.prepare('SELECT * FROM saved_places WHERE id = ? AND user_id = ?').get(savedId, userId);
}

export function findCataloguePlaceById(db, placeId) {
  return db.prepare(`
    SELECT p.*, d.city_key, d.country_code, d.display_name AS city_name
    FROM discovery_places p
    JOIN discovery_destinations d ON d.id = p.destination_id
    WHERE p.id = ?
  `).get(placeId);
}

// The catalogue's own identity for a place, so a destination deleted and generated again is found.
export function findCataloguePlaceByIdentity(db, { cityKey, countryCode, normalizedName }) {
  return db.prepare(`
    SELECT p.*
    FROM discovery_destinations d
    JOIN discovery_places p ON p.destination_id = d.id
    WHERE d.city_key = ? AND d.country_code = ? AND p.normalized_name = ?
  `).get(cityKey, countryCode, normalizedName);
}

export function listActiveCataloguePlaces(db, { cityKey, countryCode }) {
  return db.prepare(`
    SELECT p.*, d.city_key, d.country_code, d.display_name AS city_name
    FROM discovery_destinations d
    JOIN discovery_places p ON p.destination_id = d.id
    WHERE d.city_key = ? AND d.country_code = ? AND p.status = 'active'
    ORDER BY p.id
  `).all(cityKey, countryCode);
}

// `place` is a catalogue row, or an object with the same column names. Returns true when a row was
// written; a person's second save of one place leaves the first alone.
export function insertSave(db, userId, place, now, source = 'discovery') {
  const columns = [
    'user_id', 'city_key', 'country_code', 'city_name', 'normalized_name',
    ...COPIED_PLACE_COLUMNS, 'source', 'copied_at', 'created_at',
  ];
  const values = {
    ...place,
    user_id: userId,
    source,
    copied_at: now,
    created_at: now,
  };
  const result = db.prepare(`
    INSERT INTO saved_places (${columns.join(', ')})
    VALUES (${columns.map((column) => `@${column}`).join(', ')})
    ON CONFLICT (user_id, city_key, country_code, normalized_name) DO NOTHING
  `).run(Object.fromEntries(columns.map((column) => [column, values[column]])));
  return result.changes === 1;
}

export function updateSaveCopy(db, savedId, cataloguePlace, now) {
  const assignments = COPIED_PLACE_COLUMNS.map((column) => `${column} = @${column}`).join(', ');
  db.prepare(`UPDATE saved_places SET ${assignments}, copied_at = @copied_at WHERE id = @id`).run({
    ...Object.fromEntries(COPIED_PLACE_COLUMNS.map((column) => [column, cataloguePlace[column]])),
    copied_at: now,
    id: savedId,
  });
}

export function markSaveUnlisted(db, savedId, now) {
  db.prepare('UPDATE saved_places SET unlisted_at = ? WHERE id = ?').run(now, savedId);
}

export function deleteSave(db, savedId) {
  db.prepare('DELETE FROM saved_places WHERE id = ?').run(savedId);
}
