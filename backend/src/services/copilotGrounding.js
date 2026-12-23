// Co-pilot grounding executor (Plan 12 Wave 1, G1/G3/G4/G8). Backs the
// search_discovery_catalogue tool (services/copilotTools.js): the model proposes a
// destination/query/category, and this module answers strictly from what is already
// stored in the discovery catalogue — it never calls Claude directly and the READ
// path here never mints a new discovery_destinations row itself. Wave 2 (Plan 12 G3) adds
// the background-generation kick: when the catalogue for an in-scope destination is
// empty or stale, this module fires runCatalogueGeneration in the background (never
// awaited by the search) and answers with whatever it already has plus a
// 'generating'/'generation_capped' state — it never lets the model see raw
// 'empty'/'stale' anymore. Row creation for the kick's own destination is legitimately
// generation's job (getOrCreateDestination), not a violation of the read path staying
// read-only for every OTHER outcome ('fresh', 'out_of_scope', 'generation_capped').
import { getDb } from '../db/database.js';
import {
  findDestination,
  listActivePlaces,
  listCountryCodedRows,
  getDailyGenerationCount,
  isCatalogueFresh,
  MAX_GENERATIONS_PER_DESTINATION_PER_DAY,
} from '../db/discoveryCatalogue.js';
// The kick is shared with the trip-scope pre-warm (D-35-3), so it lives there; this module
// still decides when to fire it.
import { kickBackgroundGeneration } from './discoveryPrewarm.js';
import { isAiOn } from './aiAccess.js';
import { rankPlaces, buildFitLine } from './discoveryRank.js';
import { buildTripScopes, listTripScopes } from './trips.js';
import { scopesMatch } from '../utils/geoIdentity.js';

// Maps a stored, active discovery_places row into the bounded G8 compact shape the
// model sees: no lat/lng, no photo fields — just enough to talk about and reference
// a real place. tripDetail is the exact getTripDetail() return shape.
function toCompactPlace(row, prefs) {
  return {
    placeId: row.id,
    name: row.name,
    category: row.category,
    description: row.description,
    whyGo: row.why_go,
    duration: row.estimated_duration,
    openingHours: row.opening_hours,
    provenance: row.provenance,
    fitLine: buildFitLine(row, prefs),
  };
}

// Resolves a free-text destination against this trip's own scopes (stored trip_scopes rows plus
// any day-derived label buildTripScopes appends). Returns null when nothing matches — that
// destination is out of scope for this trip: no catalogue read, no row creation (Plan 12 G4).
// Otherwise { matchedScope, countryCode }.
function matchTripScope(tripDetail, destinationQuery) {
  const { trip, days } = tripDetail;
  const db = getDb();

  const storedScopes = listTripScopes(trip.id);
  const scopes = buildTripScopes(days, storedScopes);
  const matchedScope = scopes.find((scope) => scopesMatch(scope.label, destinationQuery));
  if (!matchedScope) return null;

  // buildTripScopes only carries {label, canonicalKey, boundsJson} forward — it
  // deliberately drops countryCode (see trips.js). Look the match back up in the
  // raw listTripScopes result (by canonicalKey) to recover it: a stored scope
  // carries a real countryCode, a day-derived scope (appended by buildTripScopes,
  // never present in storedScopes) has none.
  const storedMatch = storedScopes.find((scope) => scope.canonicalKey === matchedScope.canonicalKey);
  let countryCode = storedMatch?.countryCode ?? '';

  // Same country-fallback idiom as routes/discovery.js's D6 guard: an
  // empty-countryCode scope adopts the single existing country-coded catalogue
  // row for this city key, but only when exactly one such row exists — zero or
  // multiple stays at the ''-bucket, never guessed at.
  if (countryCode === '') {
    const countryCodedRows = listCountryCodedRows(db, matchedScope.canonicalKey);
    if (countryCodedRows.length === 1) {
      countryCode = countryCodedRows[0].country_code;
    }
  }
  return { matchedScope, countryCode };
}

// A destination with NO row has, by construction, had zero generations today —
// it can never be capped. Only a row that exists gets a real active-places/freshness read;
// everything defaults to the "never generated" values when there's no row at all.
function readStoredCatalogue(matchedScope, countryCode) {
  const db = getDb();
  const destinationRow = findDestination(db, matchedScope.canonicalKey, countryCode);
  if (!destinationRow) return { destinationRow: null, activeRows: [], cacheIsFresh: false };
  const activeRows = listActivePlaces(db, destinationRow.id);
  return { destinationRow, activeRows, cacheIsFresh: isCatalogueFresh(destinationRow, activeRows) };
}

// Filters the active rows by category and free-text query, then ranks them for this trip's tastes.
function filterAndRankPlaces(activeRows, trip, input) {
  const category = typeof input?.category === 'string' ? input.category : null;
  const query = typeof input?.query === 'string' && input.query.trim()
    ? input.query.trim().toLowerCase()
    : null;

  const filtered = activeRows.filter((row) => {
    if (category && row.category !== category) return false;
    if (query) {
      const aliases = JSON.parse(row.aliases_json || '[]');
      // why_go is part of the haystack deliberately: meal/occasion language ("dinner",
      // "sunset", "rainy day") tends to live there rather than in the description.
      const haystack = [row.name, row.local_name, row.description, row.why_go, ...aliases]
        .filter(Boolean)
        .map((s) => String(s).toLowerCase());
      if (!haystack.some((s) => s.includes(query))) return false;
    }
    return true;
  });

  const prefs = {
    interestTags: trip.interestTags || [],
    pace: trip.pace,
    travellers: trip.travellers,
  };
  return { ranked: rankPlaces(filtered, prefs), prefs };
}

export async function searchDiscoveryCatalogue(tripDetail, input, { actor } = {}) {
  const { trip } = tripDetail;
  const destinationQuery = String(input?.destination ?? '').trim();

  const db = getDb();

  const match = matchTripScope(tripDetail, destinationQuery);
  if (!match) {
    return { catalogueState: 'out_of_scope', places: [] };
  }
  const { matchedScope, countryCode } = match;

  const { destinationRow, activeRows, cacheIsFresh } = readStoredCatalogue(matchedScope, countryCode);
  const dailyGenerationCount = destinationRow ? getDailyGenerationCount(db, destinationRow.id) : 0;

  // Plan 12 G3 (Wave 2, owner decision): the model never sees raw 'empty'/'stale' — both
  // resolve to either 'generation_capped' (today's generation budget for this
  // destination is spent — no kick fires) or 'generating' (a background kick just
  // fired, or one for this same destination was already in flight). Both still
  // return whatever the stale catalogue had; 'generation_capped' with no row is
  // impossible per the invariant above.
  let catalogueState;
  if (cacheIsFresh) {
    catalogueState = 'fresh';
  } else if (dailyGenerationCount >= MAX_GENERATIONS_PER_DESTINATION_PER_DAY) {
    catalogueState = 'generation_capped';
  } else if (!isAiOn(actor)) {
    // D-43-6 (Plan 43): a turn that began before the window opened still answers, from what is stored.
    catalogueState = 'generation_paused';
  } else {
    catalogueState = 'generating';
    kickBackgroundGeneration(db, {
      actor,
      cityKey: matchedScope.canonicalKey,
      countryCode,
      label: matchedScope.label,
      // Stale (some active places already stored) uses merge/exclusion semantics
      // like the route's stale-refresh path; empty (no row, or a row with zero
      // active places) has nothing to exclude yet.
      useExclusions: activeRows.length > 0,
    });
  }

  const note = catalogueState === 'generation_paused'
    ? { note: 'Trippy is not gathering new places right now. Use only the places returned here.' }
    : {};

  if (activeRows.length === 0) {
    return { catalogueState, ...note, places: [] };
  }

  const { ranked, prefs } = filterAndRankPlaces(activeRows, trip, input);
  const places = ranked
    .slice(0, 8)
    .map((row) => toCompactPlace(row, prefs));

  return { catalogueState, ...note, places };
}

const MAX_STORED_PLACES = 20;

// D-39-13: reads what Trippy has already stored for one of the trip's destinations and nothing
// else — it never kicks a generation and never creates a destination row, so the MCP path costs
// no model call. States: out_of_scope (no trip scope matches), not_generated (no row, or no active
// places), fresh (isCatalogueFresh), stale (stored but not fresh; lastGeneratedAt says when).
export function searchStoredPlaces(tripDetail, input) {
  const destinationQuery = String(input?.destination ?? '').trim();
  const match = matchTripScope(tripDetail, destinationQuery);
  if (!match) {
    // The labels it was matched against, so an out-of-scope answer can name the trip's destinations.
    const tripDestinations = buildTripScopes(tripDetail.days, listTripScopes(tripDetail.trip.id)).map((scope) => scope.label);
    return { catalogueState: 'out_of_scope', places: [], tripDestinations };
  }

  const { destinationRow, activeRows, cacheIsFresh } = readStoredCatalogue(match.matchedScope, match.countryCode);
  if (!destinationRow || activeRows.length === 0) {
    return { catalogueState: 'not_generated', places: [], totalActive: 0 };
  }

  const { ranked } = filterAndRankPlaces(activeRows, tripDetail.trip, input);
  const places = ranked.slice(0, MAX_STORED_PLACES).map((row) => ({
    placeId: row.id,
    name: row.name,
    localName: row.local_name,
    category: row.category,
    description: row.description,
    whyGo: row.why_go,
    duration: row.estimated_duration,
    openingHours: row.opening_hours,
    provenance: row.provenance,
  }));

  return {
    catalogueState: cacheIsFresh ? 'fresh' : 'stale',
    places,
    matched: ranked.length,
    totalActive: activeRows.length,
    lastGeneratedAt: destinationRow.last_generated_at ?? null,
    destination: match.matchedScope.label,
  };
}
