import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

// --- Mock claude.js (discoveryCatalogue.js imports normalizeName/coerceSceneType
// from it at module load time) — mirrors discovery.test.js's fakes closely enough,
// the real behavior is covered there and in claude.test.js.
function normalizeName(str) {
  return str
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
const SCENE_TYPES = [
  'temple_shrine', 'market', 'street_neighborhood', 'nature_outdoors', 'museum_gallery',
  'landmark_architecture', 'food_drink', 'nightlife', 'beach_water', 'viewpoint',
  'wellness', 'hotel_stay', 'entertainment', 'generic',
];
function coerceSceneType(value) {
  return SCENE_TYPES.includes(value) ? value : null;
}
// vi.hoisted: the vi.mock factory below runs before this file's own top-level code.
const { mockDiscoverDestination } = vi.hoisted(() => ({
  mockDiscoverDestination: vi.fn(),
}));
vi.mock('../src/services/claude.js', () => ({
  discoverDestination: mockDiscoverDestination,
  normalizeName,
  coerceSceneType,
  DISCOVERY_CATEGORIES: ['essentials', 'culture', 'food', 'nature', 'nightlife', 'hidden_gems', 'architecture', 'wellness'],
}));

// --- Mock config to avoid env var validation ---
vi.mock('../src/config.js', () => ({
  config: {
    anthropicApiKey: 'test-key',
    frontendUrl: 'http://localhost:5173',
    isProd: false,
    nodeEnv: 'test',
    port: 3001,
    dbPath: ':memory:',
    googlePlacesKey: '',
    discoveryRatingEnrichment: false,
    discoveryResolverDailyRequestBudget: 1000,
    discoveryEscalationDailyBudget: 50,
    discoveryReverifyDailyRequestBudget: 150,
    discoveryReverifyPerDestinationDaily: 25,
  },
}));

// --- Mock the place resolver (trips.js transitively imports it) so no real
// network call ever happens during these tests. vi.hoisted is required because
// vi.mock factories run before this file's own top-level const declarations.
const { mockResolvePlace } = vi.hoisted(() => ({
  mockResolvePlace: vi.fn(async () => ({
    lat: null, lng: null, coordinateSystem: 'unknown', coordinateSource: null,
    locationStatus: 'unresolved', confidence: 0, resolvedName: null, resolvedAddress: null,
    providerId: null, provider: 'unresolved', countryCode: null,
    businessStatus: null, rating: null, ratingCount: null,
  })),
}));
vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: mockResolvePlace,
}));

import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import * as authService from '../src/services/auth.js';
import * as tripService from '../src/services/trips.js';
import { searchDiscoveryCatalogue } from '../src/services/copilotGrounding.js';
import {
  getRunningGeneration,
  runCatalogueGeneration,
  __resetRunningGenerationsForTests,
} from '../src/services/discoveryGeneration.js';

// --- Spy on the generation pipeline but let the REAL one run: the single-flight rule
// lives in its registry (D-33-1), so these tests need the real registry and the real
// runCatalogueGeneration, with claude.js's discoverDestination (mocked above) as the
// controllable model call. The spy answers "was a kick fired, how many times, with what
// useExclusions" without replacing what it wraps. vi.hoisted is required (not a plain
// top-level const) because vi.mock factories run before this file's own top-level
// const declarations.
const { mockRunCatalogueGeneration } = vi.hoisted(() => ({
  mockRunCatalogueGeneration: vi.fn(),
}));
vi.mock('../src/services/discoveryGeneration.js', async (importOriginal) => {
  const actual = await importOriginal();
  mockRunCatalogueGeneration.mockImplementation(actual.runCatalogueGeneration);
  return { ...actual, runCatalogueGeneration: mockRunCatalogueGeneration };
});

let tmpDir;
let userId;
let tripId;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-copilot-grounding-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();

  const result = authService.setup('admin', 'password123', 'Admin');
  userId = result.user.id;

  const trip = tripService.createTrip(userId, {
    title: 'Shanghai Loop',
    startDate: '2026-06-01',
    endDate: '2026-06-07',
    destinations: ['Shanghai'],
    destinationCountries: ['CN'],
    interestTags: ['culture', 'food & drink'],
    pace: 'relaxed',
    travellers: 2,
  });
  tripId = trip.trip.id;
});

afterAll(() => {
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

beforeEach(() => {
  getDb().prepare('DELETE FROM discovery_places').run();
  getDb().prepare('DELETE FROM discovery_destinations').run();
  getDb().prepare('DELETE FROM discovery_generation_daily').run();
  getDb().prepare('DELETE FROM days WHERE trip_id = ?').run(tripId);
  mockRunCatalogueGeneration.mockClear();
  __resetRunningGenerationsForTests();
  // A kick that is never made to wait finishes at once with an empty generation.
  mockDiscoverDestination.mockReset();
  mockDiscoverDestination.mockResolvedValue([]);
});

function nowSql() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function staleSql(daysAgo = 8) {
  return new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

function seedDestination({ cityKey, countryCode = '', displayName, lastGeneratedAt = nowSql(), generationCount = 1 }) {
  const db = getDb();
  db.prepare(`
    INSERT INTO discovery_destinations (city_key, country_code, display_name, last_generated_at, generation_count)
    VALUES (?, ?, ?, ?, ?)
  `).run(cityKey, countryCode, displayName, lastGeneratedAt, generationCount);
  return db.prepare('SELECT * FROM discovery_destinations WHERE city_key = ? AND country_code = ?').get(cityKey, countryCode);
}

function seedPlace(destinationId, {
  category, name, description = `${name} description`, localName = null, aliases = [],
  whyGo = null, estimatedDuration = null, provenance = 'unverified', batch = 0,
  generatedAt = new Date().toISOString(), status = 'active',
}) {
  const db = getDb();
  db.prepare(`
    INSERT INTO discovery_places (
      destination_id, category, name, normalized_name, local_name, aliases_json,
      description, why_go, estimated_duration, provenance, status, batch, generated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    destinationId, category, name, normalizeName(name), localName, JSON.stringify(aliases),
    description, whyGo, estimatedDuration, provenance, status, batch, generatedAt,
  );
  return db.prepare('SELECT * FROM discovery_places WHERE destination_id = ? AND name = ?').get(destinationId, name);
}

// D-36-1 (Plan 36 W1): a catalogue is fresh only when all eight categories hold an active place,
// so a test that wants the fresh state tops the seeded places up with one filler per missing
// category. Fillers are named so no query or category filter in this file can match them.
const ALL_CATEGORIES = ['essentials', 'culture', 'food', 'nature', 'nightlife', 'hidden_gems', 'architecture', 'wellness'];
function completeCatalogue(destinationId) {
  const present = new Set(
    getDb().prepare(`SELECT DISTINCT category FROM discovery_places WHERE destination_id = ? AND status = 'active'`)
      .all(destinationId).map((row) => row.category),
  );
  for (const category of ALL_CATEGORIES) {
    if (!present.has(category)) seedPlace(destinationId, { category, name: `Zzfiller ${category}` });
  }
}

function insertDay(city, { date = '2026-06-02', id } = {}) {
  const db = getDb();
  const dayId = id || `day-${city}-${date}`;
  db.prepare(`INSERT INTO days (id, trip_id, date, city) VALUES (?, ?, ?, ?)`).run(dayId, tripId, date, city);
  return dayId;
}

async function detail() {
  return tripService.getTripDetail(tripId, userId);
}

describe('searchDiscoveryCatalogue', () => {
  it('returns fresh state with places for an in-scope, freshly generated destination', async () => {
    const dest = seedDestination({ cityKey: 'shanghai', countryCode: 'CN', displayName: 'Shanghai', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'culture', name: 'Yu Garden' });
    completeCatalogue(dest.id);

    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai', category: 'culture' }, { actor: userId });

    expect(result.catalogueState).toBe('fresh');
    expect(result.places).toHaveLength(1);
    expect(result.places[0].name).toBe('Yu Garden');
  });

  it('returns generating state and kicks a merge for a recently generated destination missing a category (D-36-1)', async () => {
    const dest = seedDestination({ cityKey: 'shanghai', countryCode: 'CN', displayName: 'Shanghai', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'culture', name: 'Yu Garden' });
    seedPlace(dest.id, { category: 'food', name: 'Din Tai Fung' });

    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai' }, { actor: userId });

    expect(result.catalogueState).toBe('generating');
    expect(result.places.map((p) => p.name).sort()).toEqual(['Din Tai Fung', 'Yu Garden']);
    expect(mockRunCatalogueGeneration).toHaveBeenCalledOnce();
    expect(mockRunCatalogueGeneration.mock.calls[0][1].useExclusions).toBe(true);
    expect(mockRunCatalogueGeneration.mock.calls[0][1].destinationRow.id).toBe(dest.id);
  });

  it('returns generating state (places still returned) when last_generated_at is 8+ days old, and fires a background generation with useExclusions=true', async () => {
    const dest = seedDestination({ cityKey: 'shanghai', countryCode: 'CN', displayName: 'Shanghai', lastGeneratedAt: staleSql(8) });
    seedPlace(dest.id, { category: 'culture', name: 'The Bund' });

    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai' }, { actor: userId });

    expect(result.catalogueState).toBe('generating');
    expect(result.places.map((p) => p.name)).toEqual(['The Bund']);
    expect(mockRunCatalogueGeneration).toHaveBeenCalledOnce();
    expect(mockRunCatalogueGeneration.mock.calls[0][1].useExclusions).toBe(true);
    expect(mockRunCatalogueGeneration.mock.calls[0][1].destinationRow.id).toBe(dest.id);
  });

  it('returns generating state and fires a background generation (useExclusions=false, creates the destination row) when no destination row exists for an in-scope destination', async () => {
    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai' }, { actor: userId });

    expect(result).toEqual({ catalogueState: 'generating', places: [] });
    expect(mockRunCatalogueGeneration).toHaveBeenCalledOnce();
    expect(mockRunCatalogueGeneration.mock.calls[0][1].useExclusions).toBe(false);

    const row = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ? AND country_code = ?').get('shanghai', 'CN');
    expect(row).toBeDefined();
  });

  it('returns generating state and fires a background generation (useExclusions=false) when a destination row exists but has zero active places', async () => {
    const dest = seedDestination({ cityKey: 'shanghai', countryCode: 'CN', displayName: 'Shanghai' });

    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai' }, { actor: userId });

    expect(result).toEqual({ catalogueState: 'generating', places: [] });
    expect(mockRunCatalogueGeneration).toHaveBeenCalledOnce();
    expect(mockRunCatalogueGeneration.mock.calls[0][1].useExclusions).toBe(false);
    expect(mockRunCatalogueGeneration.mock.calls[0][1].destinationRow.id).toBe(dest.id);
  });

  it('returns generation_capped and fires no generation when the destination is already at today\'s generation cap', async () => {
    const dest = seedDestination({ cityKey: 'shanghai', countryCode: 'CN', displayName: 'Shanghai', lastGeneratedAt: staleSql(8) });
    seedPlace(dest.id, { category: 'culture', name: 'The Bund' });
    getDb().prepare(
      `INSERT INTO discovery_generation_daily (destination_id, utc_date, count) VALUES (?, strftime('%Y-%m-%d','now'), 3)`,
    ).run(dest.id);

    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai' }, { actor: userId });

    expect(result.catalogueState).toBe('generation_capped');
    expect(result.places.map((p) => p.name)).toEqual(['The Bund']);
    expect(mockRunCatalogueGeneration).not.toHaveBeenCalled();

    const rows = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').all('shanghai');
    expect(rows).toHaveLength(1);
  });

  it('a destination with no row can never be capped — an empty catalogue always kicks generation regardless of any unrelated daily-count row', async () => {
    // No destination row exists at all for this city/country pair — the invariant
    // (0 generations today by construction) must hold even if a stray daily-count
    // row somehow existed for a different destination id.
    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai' }, { actor: userId });

    expect(result.catalogueState).toBe('generating');
    expect(mockRunCatalogueGeneration).toHaveBeenCalledOnce();
  });

  it('returns generating exactly once (single fired generation) when a second search for the same destination arrives while a kick is already in flight', async () => {
    // Hold the model call open so the first kick stays in flight; the second search must
    // find it in the shared registry and not fire another.
    let resolveModel;
    mockDiscoverDestination.mockImplementation(() => new Promise((resolve) => { resolveModel = resolve; }));

    const first = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai' }, { actor: userId });
    const dest = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('shanghai');
    const running = getRunningGeneration(dest.id);
    expect(running).not.toBeNull();
    const second = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai' }, { actor: userId });

    expect(first.catalogueState).toBe('generating');
    expect(second.catalogueState).toBe('generating');
    expect(mockRunCatalogueGeneration).toHaveBeenCalledOnce();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();

    resolveModel([]);
    await running.settled;
    expect(getRunningGeneration(dest.id)).toBeNull();
  });

  it('fires no kick when another caller (e.g. the /discover route) already has a generation running for the destination', async () => {
    // The generation is started directly through the shared pipeline, standing in for the
    // route; the co-pilot kick must see it in the registry and stand down.
    let resolveModel;
    mockDiscoverDestination.mockImplementation(() => new Promise((resolve) => { resolveModel = resolve; }));
    const dest = seedDestination({ cityKey: 'shanghai', countryCode: 'CN', displayName: 'Shanghai', lastGeneratedAt: staleSql(8) });
    seedPlace(dest.id, { category: 'culture', name: 'The Bund' });
    const external = runCatalogueGeneration(getDb(), {
      destinationRow: dest, claudeDestination: 'Shanghai, China (CN)', useExclusions: true,
    });
    mockRunCatalogueGeneration.mockClear();

    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai' }, { actor: userId });

    expect(result.catalogueState).toBe('generating');
    expect(result.places.map((p) => p.name)).toEqual(['The Bund']);
    expect(mockRunCatalogueGeneration).not.toHaveBeenCalled();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();

    resolveModel([]);
    await external;
  });

  it('a kick that finishes clears the registry, so a later search for a still-stale destination kicks again', async () => {
    const dest = seedDestination({ cityKey: 'shanghai', countryCode: 'CN', displayName: 'Shanghai', lastGeneratedAt: staleSql(8) });
    seedPlace(dest.id, { category: 'culture', name: 'The Bund' });
    // The fake generation inserts nothing, but the pipeline still bumps last_generated_at;
    // make the destination stale again so the second search is eligible to kick.
    await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai' }, { actor: userId });
    await vi.waitFor(() => expect(getRunningGeneration(dest.id)).toBeNull());
    getDb().prepare('UPDATE discovery_destinations SET last_generated_at = ?, generation_count = 0 WHERE id = ?')
      .run(staleSql(8), dest.id);
    getDb().prepare('DELETE FROM discovery_generation_daily').run();

    await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai' }, { actor: userId });

    expect(mockRunCatalogueGeneration).toHaveBeenCalledTimes(2);
  });

  it('fresh search fires no generation and leaves the daily counter unchanged', async () => {
    const dest = seedDestination({ cityKey: 'shanghai', countryCode: 'CN', displayName: 'Shanghai', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'culture', name: 'Yu Garden' });
    completeCatalogue(dest.id);

    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai' }, { actor: userId });

    expect(result.catalogueState).toBe('fresh');
    expect(mockRunCatalogueGeneration).not.toHaveBeenCalled();
    const dailyRow = getDb().prepare(
      `SELECT count FROM discovery_generation_daily WHERE destination_id = ? AND utc_date = strftime('%Y-%m-%d','now')`,
    ).get(dest.id);
    expect(dailyRow).toBeUndefined();
  });

  it('resolves an admin-suffix near match (day-derived "Kaohsiung City" scope vs searched "Kaohsiung")', async () => {
    insertDay('Kaohsiung City');
    const dest = seedDestination({ cityKey: 'kaohsiungcity', countryCode: '', displayName: 'Kaohsiung City', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'culture', name: 'Pier-2 Art Center' });
    completeCatalogue(dest.id);

    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Kaohsiung', category: 'culture' }, { actor: userId });

    expect(result.catalogueState).toBe('fresh');
    expect(result.places.map((p) => p.name)).toEqual(['Pier-2 Art Center']);
  });

  it('adopts the single existing country-coded row when the matched scope has no countryCode', async () => {
    // Day-derived scope (no stored trip_scopes row) — buildTripScopes drops countryCode
    // for these, so the resolver falls back to the D6 single-country-coded-row idiom.
    insertDay('Chengdu');
    const dest = seedDestination({ cityKey: 'chengdu', countryCode: 'CN', displayName: 'Chengdu', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'food', name: 'Kuanzhai Alley' });
    completeCatalogue(dest.id);

    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Chengdu', category: 'food' }, { actor: userId });

    expect(result.catalogueState).toBe('fresh');
    expect(result.places.map((p) => p.name)).toEqual(['Kuanzhai Alley']);
  });

  it('does NOT adopt a country-coded row when two exist for the same city key (generating state, fires a fresh-row generation)', async () => {
    insertDay('Chengdu');
    const cn = seedDestination({ cityKey: 'chengdu', countryCode: 'CN', displayName: 'Chengdu', lastGeneratedAt: nowSql() });
    seedPlace(cn.id, { category: 'food', name: 'Kuanzhai Alley' });
    const tw = seedDestination({ cityKey: 'chengdu', countryCode: 'TW', displayName: 'Chengdu (TW)', lastGeneratedAt: nowSql() });
    seedPlace(tw.id, { category: 'food', name: 'Some Other Spot' });

    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Chengdu' }, { actor: userId });

    expect(result).toEqual({ catalogueState: 'generating', places: [] });
    expect(mockRunCatalogueGeneration).toHaveBeenCalledOnce();
    expect(mockRunCatalogueGeneration.mock.calls[0][1].useExclusions).toBe(false);
  });

  it('returns out_of_scope for a destination not on the trip, and creates no catalogue row', async () => {
    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Suzhou' }, { actor: userId });

    expect(result).toEqual({ catalogueState: 'out_of_scope', places: [] });
    const row = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('suzhou');
    expect(row).toBeUndefined();
  });

  describe('filtering', () => {
    async function seedFilterFixture() {
      const dest = seedDestination({ cityKey: 'shanghai', countryCode: 'CN', displayName: 'Shanghai', lastGeneratedAt: nowSql() });
      seedPlace(dest.id, { category: 'food', name: 'Din Tai Fung', description: 'Famous soup dumplings for dinner.' });
      seedPlace(dest.id, { category: 'food', name: 'Xintiandi Bar', localName: '新天地', aliases: ['Rooftop Lounge'], description: 'A lively night spot.' });
      seedPlace(dest.id, { category: 'culture', name: 'Shanghai Museum', description: 'Bronze and ceramics collection.' });
      completeCatalogue(dest.id);
      return dest;
    }

    it('matches query against name (case-insensitive)', async () => {
      await seedFilterFixture();
      const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai', query: 'din tai' }, { actor: userId });
      expect(result.places.map((p) => p.name)).toEqual(['Din Tai Fung']);
    });

    it('matches query against local name and aliases (case-insensitive)', async () => {
      await seedFilterFixture();
      const byLocalName = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai', query: '新天地' }, { actor: userId });
      expect(byLocalName.places.map((p) => p.name)).toEqual(['Xintiandi Bar']);

      const byAlias = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai', query: 'rooftop' }, { actor: userId });
      expect(byAlias.places.map((p) => p.name)).toEqual(['Xintiandi Bar']);
    });

    it('matches query against description', async () => {
      await seedFilterFixture();
      const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai', query: 'dumplings' }, { actor: userId });
      expect(result.places.map((p) => p.name)).toEqual(['Din Tai Fung']);
    });

    it('matches query against why_go (meal/occasion language lives there)', async () => {
      const dest = seedDestination({ cityKey: 'shanghai', countryCode: 'CN', displayName: 'Shanghai', lastGeneratedAt: nowSql() });
      seedPlace(dest.id, { category: 'food', name: 'Lane House Kitchen', description: 'Shikumen-lane Shanghainese restaurant.', whyGo: 'A proper sit-down dinner without the tourist queue.' });
      seedPlace(dest.id, { category: 'food', name: 'Morning Bun Stand', description: 'Shengjianbao street stall.', whyGo: 'Breakfast the local way.' });
      completeCatalogue(dest.id);

      const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai', query: 'dinner' }, { actor: userId });
      expect(result.places.map((p) => p.name)).toEqual(['Lane House Kitchen']);
    });

    it('filters by exact category', async () => {
      await seedFilterFixture();
      const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai', category: 'culture' }, { actor: userId });
      expect(result.places.map((p) => p.name)).toEqual(['Shanghai Museum']);
    });

    it('combines category and query filters', async () => {
      await seedFilterFixture();
      const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai', category: 'food', query: 'bar' }, { actor: userId });
      expect(result.places.map((p) => p.name)).toEqual(['Xintiandi Bar']);
    });
  });

  it('caps results at 8 when more than 8 places match', async () => {
    const dest = seedDestination({ cityKey: 'shanghai', countryCode: 'CN', displayName: 'Shanghai', lastGeneratedAt: nowSql() });
    for (let i = 0; i < 10; i += 1) {
      seedPlace(dest.id, { category: 'culture', name: `Spot ${i}` });
    }
    completeCatalogue(dest.id);

    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai', category: 'culture' }, { actor: userId });

    expect(result.catalogueState).toBe('fresh');
    expect(result.places).toHaveLength(8);
  });

  it('returns the exact compact shape with no lat/lng fields', async () => {
    const dest = seedDestination({ cityKey: 'shanghai', countryCode: 'CN', displayName: 'Shanghai', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'culture', name: 'Yu Garden' });
    completeCatalogue(dest.id);

    const result = await searchDiscoveryCatalogue(await detail(), { destination: 'Shanghai', category: 'culture' }, { actor: userId });

    const place = result.places[0];
    expect(Object.keys(place).sort()).toEqual(
      ['category', 'description', 'duration', 'fitLine', 'name', 'openingHours', 'placeId', 'provenance', 'whyGo'].sort(),
    );
    expect(place).not.toHaveProperty('lat');
    expect(place).not.toHaveProperty('lng');
  });
});
