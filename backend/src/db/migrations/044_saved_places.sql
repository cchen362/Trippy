-- Saved places (Plan 44 W1): one row per person, city and place.
--
-- Additive only - one new table and its two indexes, no change to any existing table. The row holds
-- the city and the place BY VALUE, copied from the Discovery catalogue: it references neither the
-- discovery tables nor a trip, so a save outlives an archived, reported or regenerated catalogue row
-- and a deleted trip. (user_id, city_key, country_code, normalized_name) is the catalogue's own
-- identity for a place with the person added. Times are ISO-8601 UTC strings written by the server.
CREATE TABLE saved_places (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  city_key TEXT NOT NULL,
  country_code TEXT NOT NULL DEFAULT '',
  city_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  name TEXT NOT NULL,
  local_name TEXT,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  why_go TEXT,
  estimated_duration TEXT,
  opening_hours TEXT,
  provider_place_id TEXT,
  lat REAL,
  lng REAL,
  provenance TEXT NOT NULL,
  photo_query TEXT,
  scene_type TEXT,
  source TEXT NOT NULL DEFAULT 'discovery',
  unlisted_at TEXT,
  copied_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_saved_places_identity
  ON saved_places(user_id, city_key, country_code, normalized_name);
CREATE INDEX idx_saved_places_city
  ON saved_places(city_key, country_code);
