import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

// --- Mock claude.js before importing the route ---
// vi.hoisted is required (not a plain top-level const) because vi.mock
// factories run before this file's own top-level code executes (ES module
// imports/const declarations are hoisted ahead of other top-level code) — a
// plain const here is a latent TDZ hazard: it happens to work when this file
// shares a worker with certain other test files (whichever ends up importing
// first "warms" things in the right order) and throws "Cannot access
// 'mockDiscoverDestination' before initialization" when it runs in a
// different scheduling context (e.g. its own isolated worker). Every other
// discovery test file in this suite already uses vi.hoisted for exactly this
// reason.
// DISCOVERY_CATEGORIES is bundled into the same vi.hoisted() call for the
// identical reason — it's referenced directly inside the vi.mock factory
// below, so it must exist before that factory runs, not merely before this
// file's own top-level code would otherwise reach it.
const { mockDiscoverDestination, DISCOVERY_CATEGORIES } = vi.hoisted(() => ({
  mockDiscoverDestination: vi.fn(),
  DISCOVERY_CATEGORIES: ['essentials', 'culture', 'food', 'nature', 'nightlife', 'hidden_gems', 'architecture', 'wellness'],
}));

// Mirrors the real normalizeName in src/services/claude.js closely enough for these tests —
// the real dedupe behavior is covered separately by discoveryCatalogue.test.js and claude.test.js.
function normalizeName(str) {
  return str
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\b(scenic area|& area|& park|national park|historic district|old town|city centre|city center)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Mirrors the real coerceSceneType in src/services/claude.js — discoveryCatalogue.js's
// insertPlaces (exercised transitively via the /discover route) imports it directly.
const SCENE_TYPES = [
  'temple_shrine', 'market', 'street_neighborhood', 'nature_outdoors', 'museum_gallery',
  'landmark_architecture', 'food_drink', 'nightlife', 'beach_water', 'viewpoint',
  'wellness', 'hotel_stay', 'entertainment', 'generic',
];
function coerceSceneType(value) {
  return SCENE_TYPES.includes(value) ? value : null;
}

// DISCOVERY_CATEGORIES mirrors the real list in src/services/claude.js — W1.5's
// catalogue_full headroom check (routes/discovery.js) iterates it directly.
// (declared above, inside vi.hoisted — see the comment there.)

vi.mock('../src/services/claude.js', () => ({
  discoverDestination: mockDiscoverDestination,
  normalizeName,
  coerceSceneType,
  DISCOVERY_CATEGORIES,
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

// --- Mock the place resolver so the fire-and-forget verification worker
// (enqueued by routes/discovery.js after every insert) never makes a real
// network call during these route-level tests. Route tests care about the SSE
// contract and catalogue writes, not verification outcomes — a default
// "unresolved" response keeps provenance at its unverified default regardless
// of the worker's (unawaited, racy-by-construction) timing relative to
// assertions. Tests that specifically exercise verification behavior override
// this per-test and await discoveryVerify's drain explicitly.
//
// vi.hoisted is required here (not a plain top-level const) because vi.mock
// factories run before any of this file's own import statements execute (ES
// module imports are hoisted ahead of other top-level code) — trips.js
// transitively imports placeResolver.js, so the factory below can run before
// a plain const would have been initialized.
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
import { __resetDiscoveryVerifyForTests, waitForVerificationDrain } from '../src/services/discoveryVerify.js';
import { __resetRunningGenerationsForTests } from '../src/services/discoveryGeneration.js';
import { searchDiscoveryCatalogue } from '../src/services/copilotGrounding.js';

let tmpDir;
let userId;
let tripId;

const FAKE_CATEGORIES = [
  { category: 'culture', items: [{ name: 'Fushimi Inari', description: 'A mountain shrine famous for its endless vermillion torii gates.', lat: 34.97, lng: 135.77 }] },
  { category: 'food', items: [] },
];

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-discovery-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();

  const result = authService.setup('admin', 'password123', 'Admin');
  userId = result.user.id;

  const trip = tripService.createTrip(userId, {
    title: 'Test Trip',
    startDate: '2026-06-01',
    endDate: '2026-06-07',
    destinations: ['Kyoto'],
    destinationCountries: ['JP'],
    interestTags: ['culture', 'food'],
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
  vi.clearAllMocks();
  mockResolvePlace.mockImplementation(async () => ({
    lat: null, lng: null, coordinateSystem: 'unknown', coordinateSource: null,
    locationStatus: 'unresolved', confidence: 0, resolvedName: null, resolvedAddress: null,
    providerId: null, provider: 'unresolved', countryCode: null,
    businessStatus: null, rating: null, ratingCount: null,
  }));
  __resetDiscoveryVerifyForTests();
  __resetRunningGenerationsForTests();
  getDb().prepare('DELETE FROM discovery_places').run();
  getDb().prepare('DELETE FROM discovery_destinations').run();
  getDb().prepare('DELETE FROM discovery_generation_daily').run();
  getDb().prepare('DELETE FROM days WHERE trip_id = ?').run(tripId);
});

// Helper: build an SSE-capable mock res and collect emitted events
function makeSseRes(events = []) {
  const res = {
    destroyed: false,
    writableEnded: false,
    headersSent: false,
    setHeader() {},
    flushHeaders() { this.headersSent = true; },
    write(chunk) {
      const line = chunk.replace(/^data: /, '').trim();
      try { events.push(JSON.parse(line)); } catch { /* ignore non-JSON */ }
    },
    end() { this.writableEnded = true; },
  };
  return { res, events };
}

// Helper: invoke the POST /:tripId/discover handler directly
// liveEvents lets a caller that does not await the request still read the stream so far.
async function callDiscover(body, liveEvents = []) {
  const { default: handler } = await import('../src/routes/discovery.js');
  const req = {
    params: { tripId },
    body,
    user: { id: userId },
    trip: getDb().prepare('SELECT * FROM trips WHERE id = ?').get(tripId),
  };
  const { res, events } = makeSseRes(liveEvents);
  let nextErr;
  const next = (err) => { nextErr = err; };

  const layer = handler.stack.find(
    (l) => l.route?.path === '/:tripId/discover' && l.route.methods.post,
  );
  if (!layer) throw new Error('Route layer not found');
  await layer.route.stack[layer.route.stack.length - 1].handle(req, res, next);

  return { events, error: nextErr };
}

// Helper: directly seed the new catalogue tables the way a prior generation would have.
function seedDestination({ cityKey, countryCode = '', displayName, lastGeneratedAt, generationCount = 1 }) {
  const db = getDb();
  db.prepare(`
    INSERT INTO discovery_destinations (city_key, country_code, display_name, last_generated_at, generation_count)
    VALUES (?, ?, ?, ?, ?)
  `).run(cityKey, countryCode, displayName, lastGeneratedAt, generationCount);
  return db.prepare('SELECT * FROM discovery_destinations WHERE city_key = ? AND country_code = ?').get(cityKey, countryCode);
}

function seedPlace(destinationId, { category, name, generatedAt = new Date().toISOString(), batch = 0, estimatedDuration = null }) {
  const db = getDb();
  db.prepare(`
    INSERT INTO discovery_places (
      destination_id, category, name, normalized_name, description, estimated_duration, provenance, status, batch, generated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'unverified', 'active', ?, ?)
  `).run(destinationId, category, name, normalizeName(name), `${name} description`, estimatedDuration, batch, generatedAt);
}

function nowSql() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

// D-36-1 (Plan 36 W1): a catalogue is fresh only when all eight categories hold an active
// place, so a test that wants a fresh destination tops the seeded places up with one filler
// place per missing category. `skip` leaves categories empty on purpose.
function completeCatalogue(destinationId, skip = []) {
  const db = getDb();
  const present = new Set(
    db.prepare(`SELECT DISTINCT category FROM discovery_places WHERE destination_id = ? AND status = 'active'`)
      .all(destinationId).map((row) => row.category),
  );
  for (const category of DISCOVERY_CATEGORIES) {
    if (!present.has(category) && !skip.includes(category)) {
      seedPlace(destinationId, { category, name: `Zzfiller ${category}` });
    }
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

describe('POST /trips/:tripId/discover — validation', () => {
  it('returns 400 when destination is missing', async () => {
    const { error } = await callDiscover({});
    expect(error).toBeDefined();
    expect(error.status).toBe(400);
    expect(error.message).toMatch(/destination/i);
  });

  it('returns 400 when destination is empty string', async () => {
    const { error } = await callDiscover({ destination: '   ' });
    expect(error).toBeDefined();
    expect(error.status).toBe(400);
  });

  it('returns 400 when countryCode is not a 2-letter uppercase code', async () => {
    const { error } = await callDiscover({ destination: 'Kyoto', countryCode: 'japan' });
    expect(error).toBeDefined();
    expect(error.status).toBe(400);
    expect(error.message).toMatch(/countryCode/i);
  });
});

// ---------------------------------------------------------------------------
// Cache hit
// ---------------------------------------------------------------------------

describe('POST /trips/:tripId/discover — cache hit', () => {
  it('streams stored active places and done:{cached:true} when within TTL', async () => {
    const dest = seedDestination({ cityKey: 'kyoto', displayName: 'Kyoto', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'culture', name: 'Kinkakuji' });
    completeCatalogue(dest.id);

    const { events, error } = await callDiscover({ destination: 'Kyoto' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent?.cached).toBe(true);
    const categoryEvent = events.find((e) => e.type === 'category' && e.category === 'culture');
    expect(categoryEvent?.items[0].name).toBe('Kinkakuji');
    expect(categoryEvent?.items[0].lat).toBeNull();
    expect(categoryEvent?.items[0].lng).toBeNull();
  });

  // D-36-1 (Plan 36 W1): "recent" alone is not fresh. A catalogue missing a category is
  // streamed at once but refreshed as a merge, so the missing categories fill in.
  it('treats a recently generated destination with places in only 4 of 8 categories as stale: stored breadth first, then a merge with exclusions', async () => {
    const dest = seedDestination({ cityKey: 'hanoi', countryCode: 'VN', displayName: 'Hanoi', lastGeneratedAt: nowSql(), generationCount: 1 });
    for (const category of ['essentials', 'culture', 'food', 'nature']) {
      seedPlace(dest.id, { category, name: `Hanoi ${category} spot` });
    }

    const missing = [
      { category: 'nightlife', items: [{ name: 'Ta Hien Street', description: 'A beer street.', lat: null, lng: null }] },
      { category: 'hidden_gems', items: [{ name: 'Long Bien Bridge Walk', description: 'A rail bridge walk.', lat: null, lng: null }] },
      { category: 'architecture', items: [{ name: 'Opera House', description: 'A French colonial theatre.', lat: null, lng: null }] },
      { category: 'wellness', items: [{ name: 'Quan Su Spa', description: 'A day spa.', lat: null, lng: null }] },
    ];
    mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
      missing.forEach((cat) => onCategory(cat));
      return missing;
    });

    const { events, error } = await callDiscover({ destination: 'Hanoi', countryCode: 'VN' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    const exclusionList = mockDiscoverDestination.mock.calls[0][2];
    expect(exclusionList.length).toBeGreaterThan(0);
    expect(exclusionList).toEqual(expect.arrayContaining(['Hanoi culture spot', 'Hanoi food spot']));

    const categoryEvents = events.filter((e) => e.type === 'category');
    // Stored breadth is streamed before the first generated category lands.
    expect(categoryEvents.slice(0, 4).map((e) => e.category).sort()).toEqual(['culture', 'essentials', 'food', 'nature']);
    const lastVersionOf = (name) => categoryEvents.filter((e) => e.category === name).at(-1);
    expect(lastVersionOf('nightlife').items.map((i) => i.name)).toEqual(['Ta Hien Street']);
    expect(lastVersionOf('food').items.map((i) => i.name)).toEqual(['Hanoi food spot']);
    expect(events.find((e) => e.type === 'done')?.cached).toBe(false);

    // The merge completes the catalogue, so the next open is served fresh.
    mockDiscoverDestination.mockClear();
    const reopen = await callDiscover({ destination: 'Hanoi', countryCode: 'VN' });
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
    expect(reopen.events.find((e) => e.type === 'done')?.cached).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Cache miss
// ---------------------------------------------------------------------------

describe('POST /trips/:tripId/discover — cache miss', () => {
  it('calls discoverDestination and stores result in the discovery catalogue', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, existingTitles, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    // Plan 26 W4.5: a country is required to CREATE a new destination row — this test is
    // about the first-generation cache-miss path, not the country_required decline.
    const { events, error } = await callDiscover({ destination: 'Tokyo', countryCode: 'JP' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    expect(mockDiscoverDestination.mock.calls[0][1]).toBe('Tokyo, Japan (JP)');

    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent?.cached).toBe(false);

    const destRow = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('tokyo');
    expect(destRow).toBeDefined();
    expect(destRow.generation_count).toBe(1);
    const places = getDb().prepare('SELECT * FROM discovery_places WHERE destination_id = ?').all(destRow.id);
    // FAKE_CATEGORIES has 1 non-empty category with 1 item — only non-empty items get rows.
    expect(places).toHaveLength(1);
    expect(places[0].name).toBe('Fushimi Inari');
  });

  // Finding H3: the discovery catalogue is shared across ALL trips/users. If the
  // requesting trip's own itinerary stops were passed to Claude as exclusions, the
  // first trip to ask about a city would permanently shrink what every other trip
  // sees for that city. Trip-owned items must be filtered client-side at display
  // time instead — the server-side generation call must never see trip stop titles.
  it('does NOT pass the requesting trip stop titles as exclusions on first generation', async () => {
    const db = getDb();
    const dayId = 'test-day-fushimi';
    db.prepare(
      `INSERT INTO days (id, trip_id, date, city) VALUES (?, ?, '2026-06-02', 'Kyoto')`,
    ).run(dayId, tripId);
    db.prepare(
      `INSERT INTO stops (day_id, title) VALUES (?, 'Fushimi Inari')`,
    ).run(dayId);

    mockDiscoverDestination.mockImplementation(async (_actor, dest, existingTitles, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    // Plan 26 W4.5: a country is required to CREATE a new destination row — this test is
    // about exclusion-list construction, not the country_required decline.
    const { error } = await callDiscover({ destination: 'Nara', countryCode: 'JP' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    const exclusionList = mockDiscoverDestination.mock.calls[0][2];
    expect(exclusionList).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Expired cache
// ---------------------------------------------------------------------------

describe('POST /trips/:tripId/discover — expired cache', () => {
  it('treats a destination whose catalogue is older than 7 days as a miss', async () => {
    const expiredTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const dest = seedDestination({ cityKey: 'hiroshima', displayName: 'Hiroshima', lastGeneratedAt: expiredTime });
    seedPlace(dest.id, { category: 'culture', name: 'Old result' });

    const freshCategories = [{ category: 'culture', items: [{ name: 'New result', description: 'A newly generated spot.', lat: null, lng: null }] }];
    mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
      freshCategories.forEach((cat) => onCategory(cat));
      return freshCategories;
    });

    const { events, error } = await callDiscover({ destination: 'Hiroshima' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent?.cached).toBe(false);
  });

  // Finding M6: last_generated_at is written via SQLite datetime('now') — UTC with
  // no zone marker — but was previously parsed with `new Date(value)`, which JS
  // interprets as LOCAL time. That only produced a correct TTL comparison when the
  // server process happened to run in UTC. Force the test process into a non-UTC
  // zone and verify the comparison is still correct in both directions.
  describe('TTL comparison is correct regardless of process timezone', () => {
    const originalTz = process.env.TZ;

    beforeEach(() => {
      // UTC-12 — as far from UTC as the IANA database goes, to make a timezone bug
      // in either direction (ahead/behind) produce an obviously wrong result.
      process.env.TZ = 'Etc/GMT+12';
    });

    afterEach(() => {
      if (originalTz === undefined) delete process.env.TZ;
      else process.env.TZ = originalTz;
    });

    it('treats a destination generated 1 hour ago (UTC, no zone marker) as fresh', async () => {
      const recentTime = new Date(Date.now() - 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
      const dest = seedDestination({ cityKey: 'sapporo', displayName: 'Sapporo', lastGeneratedAt: recentTime });
      seedPlace(dest.id, { category: 'culture', name: 'Recent' });
      completeCatalogue(dest.id);

      const { events, error } = await callDiscover({ destination: 'Sapporo' });

      expect(error).toBeUndefined();
      expect(mockDiscoverDestination).not.toHaveBeenCalled();
      const doneEvent = events.find((e) => e.type === 'done');
      expect(doneEvent?.cached).toBe(true);
    });

    it('treats a destination generated 8 days ago (UTC, no zone marker) as stale', async () => {
      const staleTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
      const dest = seedDestination({ cityKey: 'sendai', displayName: 'Sendai', lastGeneratedAt: staleTime });
      seedPlace(dest.id, { category: 'culture', name: 'Old' });

      mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
        const cats = [{ category: 'culture', items: [{ name: 'New', description: 'A newly generated spot.', lat: null, lng: null }] }];
        cats.forEach((cat) => onCategory(cat));
        return cats;
      });

      const { events, error } = await callDiscover({ destination: 'Sendai' });

      expect(error).toBeUndefined();
      expect(mockDiscoverDestination).toHaveBeenCalledOnce();
      const doneEvent = events.find((e) => e.type === 'done');
      expect(doneEvent?.cached).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------
// Merge-on-refresh (stale TTL, not an explicit "show more")
// ---------------------------------------------------------------------------

describe('POST /trips/:tripId/discover — merge-on-refresh', () => {
  it('adds freshly generated items to the existing stale catalogue instead of replacing it', async () => {
    const expiredTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const dest = seedDestination({ cityKey: 'fukuoka', displayName: 'Fukuoka', lastGeneratedAt: expiredTime });
    seedPlace(dest.id, { category: 'culture', name: 'Kinkakuji' });
    seedPlace(dest.id, { category: 'food', name: 'Ramen Alley' });

    const freshCategories = [
      { category: 'culture', items: [{ name: 'Nijo Castle', description: 'A castle with painted sliding doors and creaky nightingale floors.', lat: 35.0, lng: 135.7 }] },
      { category: 'nightlife', items: [{ name: 'Pontocho Alley', description: 'A narrow lantern-lit alley of riverside restaurants.', lat: 35.0, lng: 135.7 }] },
    ];
    mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
      freshCategories.forEach((cat) => onCategory(cat));
      return freshCategories;
    });

    const { events, error } = await callDiscover({ destination: 'Fukuoka' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();

    // Exclusions passed to Claude are the already-stored names (dedupe), not "more:true"
    const exclusionList = mockDiscoverDestination.mock.calls[0][2];
    expect(exclusionList).toEqual(expect.arrayContaining(['Kinkakuji', 'Ramen Alley']));

    // Stream contract for a stale refresh: stored breadth is streamed up front
    // (instant grid), then each category is re-streamed as its MERGED
    // (stored + new) set as soon as that category's generation completes
    // (W1.4/Q-26-2 — previously the delta was suppressed entirely and the
    // full merged set streamed only once, after the whole generation
    // finished). Either way the client's non-append protocol replaces each
    // category with the LAST version received, so this assertion — the final
    // visible state must be the MERGED set, never the bare delta — holds
    // under both the old and new mechanism. No event carries the append flag
    // (this is a full page load, not a "show more" continuation).
    const categoryEvents = events.filter((e) => e.type === 'category');
    expect(categoryEvents.every((e) => e.append === undefined)).toBe(true);
    const lastVersionOf = (name) => categoryEvents.filter((e) => e.category === name).at(-1);
    expect(lastVersionOf('culture').items.map((i) => i.name)).toEqual(['Kinkakuji', 'Nijo Castle']);
    expect(lastVersionOf('food').items.map((i) => i.name)).toEqual(['Ramen Alley']);
    expect(lastVersionOf('nightlife').items.map((i) => i.name)).toEqual(['Pontocho Alley']);
    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent?.cached).toBe(false);
    expect(doneEvent?.append).toBeUndefined();

    // But the DB retains the previously stored items AND gains the new ones
    const db = getDb();
    const activeNames = (category) => db.prepare(
      `SELECT name FROM discovery_places WHERE destination_id = ? AND category = ? AND status = 'active' ORDER BY id`,
    ).all(dest.id, category).map((r) => r.name);
    expect(activeNames('culture')).toEqual(['Kinkakuji', 'Nijo Castle']);
    expect(activeNames('food')).toEqual(['Ramen Alley']);
    expect(activeNames('nightlife')).toEqual(['Pontocho Alley']);
  });

  it('stamps newly added items with generatedAt while leaving previously stored items untouched', async () => {
    const expiredTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const dest = seedDestination({ cityKey: 'nagasaki', displayName: 'Nagasaki', lastGeneratedAt: expiredTime });
    seedPlace(dest.id, { category: 'culture', name: 'Kinkakuji', generatedAt: '2020-01-01T00:00:00.000Z' });

    mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
      const cats = [{ category: 'culture', items: [{ name: 'Glover Garden', description: 'A hillside garden of preserved merchant houses.', lat: null, lng: null }] }];
      cats.forEach((cat) => onCategory(cat));
      return cats;
    });

    const before = Date.now();
    const { error } = await callDiscover({ destination: 'Nagasaki' });
    const after = Date.now();

    expect(error).toBeUndefined();
    const db = getDb();
    const oldItem = db.prepare(`SELECT * FROM discovery_places WHERE destination_id = ? AND name = ?`).get(dest.id, 'Kinkakuji');
    expect(oldItem.generated_at).toBe('2020-01-01T00:00:00.000Z');

    const newItem = db.prepare(`SELECT * FROM discovery_places WHERE destination_id = ? AND name = ?`).get(dest.id, 'Glover Garden');
    const stampMs = new Date(newItem.generated_at).getTime();
    expect(stampMs).toBeGreaterThanOrEqual(before);
    expect(stampMs).toBeLessThanOrEqual(after);
  });

  it('stamps generatedAt on a brand-new destination (true first generation, no prior row)', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    const before = Date.now();
    // Plan 26 W4.5: a country is required to CREATE a new destination row — this test is
    // about the generatedAt stamp on first generation, not the country_required decline,
    // so it supplies one.
    const { error } = await callDiscover({ destination: 'Kobe City', countryCode: 'JP' });
    const after = Date.now();

    expect(error).toBeUndefined();
    const db = getDb();
    const dest = db.prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('kobecity');
    const item = db.prepare('SELECT * FROM discovery_places WHERE destination_id = ?').get(dest.id);
    const stampMs = new Date(item.generated_at).getTime();
    expect(stampMs).toBeGreaterThanOrEqual(before);
    expect(stampMs).toBeLessThanOrEqual(after);
  });
});

// ---------------------------------------------------------------------------
// Destination key normalization
// ---------------------------------------------------------------------------

describe('destination key normalization', () => {
  it('matches an existing destination regardless of input case', async () => {
    const dest = seedDestination({ cityKey: 'osaka', displayName: 'Osaka', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'food', name: 'Dotonbori Street Food' });
    completeCatalogue(dest.id);

    const { events, error } = await callDiscover({ destination: 'OSAKA' });

    expect(error).toBeUndefined();
    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent?.cached).toBe(true);
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Show more (append mode)
// ---------------------------------------------------------------------------

describe('POST /trips/:tripId/discover — more:true (append mode)', () => {
  it('behaves like a normal first generation when no destination catalogue exists', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, existingTitles, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    // Plan 26 W4.5: a country is required to CREATE a new destination row — this test is
    // about append-mode's first-generation fallback, not the country_required decline.
    const { events, error } = await callDiscover({ destination: 'Nagoya', more: true, countryCode: 'JP' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    const categoryEvents = events.filter((e) => e.type === 'category');
    expect(categoryEvents.every((e) => !e.append)).toBe(true);

    const destRow = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('nagoya');
    expect(destRow).toBeDefined();
  });

  it('excludes stored item names and existing stop titles, streams append:true chunks, and adds to the catalogue', async () => {
    const dest = seedDestination({ cityKey: 'kyoto', displayName: 'Kyoto', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'culture', name: 'Kinkakuji' });
    seedPlace(dest.id, { category: 'food', name: 'Ramen Alley' });

    const newCategories = [
      { category: 'culture', items: [{ name: 'Nijo Castle', description: 'A castle with painted sliding doors and creaky nightingale floors.', lat: 35.0, lng: 135.7 }] },
      { category: 'nightlife', items: [{ name: 'Pontocho Alley', description: 'A narrow lantern-lit alley of riverside restaurants.', lat: 35.0, lng: 135.7 }] },
    ];
    mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
      newCategories.forEach((cat) => onCategory(cat));
      return newCategories;
    });

    const { events, error } = await callDiscover({ destination: 'Kyoto', more: true });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    const exclusionList = mockDiscoverDestination.mock.calls[0][2];
    expect(exclusionList).toEqual(expect.arrayContaining(['Kinkakuji', 'Ramen Alley']));

    const categoryEvents = events.filter((e) => e.type === 'category');
    expect(categoryEvents.length).toBe(2);
    expect(categoryEvents.every((e) => e.append === true)).toBe(true);
    // Only the NEW items are streamed, not the pre-existing stored ones
    expect(categoryEvents.find((e) => e.category === 'culture').items.map((i) => i.name)).toEqual(['Nijo Castle']);

    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent?.append).toBe(true);

    const db = getDb();
    const activeNames = (category) => db.prepare(
      `SELECT name FROM discovery_places WHERE destination_id = ? AND category = ? AND status = 'active' ORDER BY id`,
    ).all(dest.id, category).map((r) => r.name);
    expect(activeNames('culture')).toEqual(['Kinkakuji', 'Nijo Castle']);
    expect(activeNames('nightlife')).toEqual(['Pontocho Alley']);
    // Untouched category still present
    expect(activeNames('food')).toEqual(['Ramen Alley']);
  });

  it('never removes existing stored items even when the new batch is empty', async () => {
    const dest = seedDestination({ cityKey: 'kobe', displayName: 'Kobe', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'culture', name: 'Kinkakuji' });

    mockDiscoverDestination.mockImplementation(async () => []);

    const { error } = await callDiscover({ destination: 'Kobe', more: true });

    expect(error).toBeUndefined();
    const db = getDb();
    const activeNames = db.prepare(
      `SELECT name FROM discovery_places WHERE destination_id = ? AND status = 'active' ORDER BY id`,
    ).all(dest.id).map((r) => r.name);
    expect(activeNames).toEqual(['Kinkakuji']);
  });
});

// ---------------------------------------------------------------------------
// Show more against a full catalogue (W1.5, F-26-2, F-26-16) — every category
// already at CATEGORY_ACTIVE_CAP means a generation would only buy rows
// enforceCategoryCap immediately archives (new rows are always the cap's
// first victim under neutral prefs). Decline honestly instead of spending a
// Claude call and a daily generation slot on something the user will never see.
// ---------------------------------------------------------------------------

describe('POST /trips/:tripId/discover — show more against a full catalogue (W1.5)', () => {
  it('declines with catalogue_full, without calling Claude, inserting rows, or consuming the daily generation counter, when every category is at cap', async () => {
    const { CATEGORY_ACTIVE_CAP } = await import('../src/db/discoveryCatalogue.js');
    const dest = seedDestination({ cityKey: 'fullcity', displayName: 'Fullcity', lastGeneratedAt: nowSql() });
    for (const category of DISCOVERY_CATEGORIES) {
      for (let i = 0; i < CATEGORY_ACTIVE_CAP; i += 1) {
        seedPlace(dest.id, { category, name: `${category} spot ${i}` });
      }
    }

    const { events, error } = await callDiscover({ destination: 'Fullcity', more: true });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent?.code).toBe('catalogue_full');
    expect(errorEvent?.message).toBeTruthy();
    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent).toBeUndefined();

    // Nothing was inserted and the daily generation counter never moved.
    const totalPlaces = getDb().prepare(
      'SELECT COUNT(*) AS c FROM discovery_places WHERE destination_id = ?',
    ).get(dest.id).c;
    expect(totalPlaces).toBe(DISCOVERY_CATEGORIES.length * CATEGORY_ACTIVE_CAP);
    const dailyRow = getDb().prepare(
      `SELECT count FROM discovery_generation_daily WHERE destination_id = ? AND utc_date = strftime('%Y-%m-%d','now')`,
    ).get(dest.id);
    expect(dailyRow).toBeUndefined();
  });

  it('still generates when at least one category has headroom, even though most are at cap', async () => {
    const { CATEGORY_ACTIVE_CAP } = await import('../src/db/discoveryCatalogue.js');
    const dest = seedDestination({ cityKey: 'almostfullcity', displayName: 'Almostfullcity', lastGeneratedAt: nowSql() });
    for (const category of DISCOVERY_CATEGORIES) {
      const count = category === 'wellness' ? CATEGORY_ACTIVE_CAP - 1 : CATEGORY_ACTIVE_CAP;
      for (let i = 0; i < count; i += 1) {
        seedPlace(dest.id, { category, name: `${category} spot ${i}` });
      }
    }

    mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
      const cats = [{ category: 'wellness', items: [{ name: 'Quiet Onsen', description: 'A small neighbourhood bathhouse.' }] }];
      cats.forEach((cat) => onCategory(cat));
      return cats;
    });

    const { events, error } = await callDiscover({ destination: 'Almostfullcity', more: true });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Country-qualified destination keys — (city, '') vs (city, 'MY') distinctness
// ---------------------------------------------------------------------------

describe('POST /trips/:tripId/discover — country-qualified destinations', () => {
  it('treats (city, "") and (city, "MY") as distinct catalogues with independent item sets', async () => {
    // Seed an unknown-country Georgetown with its own stored place.
    const unknownDest = seedDestination({ cityKey: 'georgetown', countryCode: '', displayName: 'Georgetown', lastGeneratedAt: nowSql() });
    seedPlace(unknownDest.id, { category: 'culture', name: 'Guyana National Museum' });

    // Now discover Georgetown, Malaysia — should be a cache MISS (distinct
    // destination row) even though an unqualified "Georgetown" already exists.
    mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
      const cats = [{ category: 'culture', items: [{ name: 'Fort Cornwallis', description: 'A star fort at the mouth of the Prai river.', lat: null, lng: null }] }];
      cats.forEach((cat) => onCategory(cat));
      return cats;
    });

    const { events, error } = await callDiscover({ destination: 'Georgetown', countryCode: 'MY' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    // Exclusions for the MY catalogue must NOT include the unqualified catalogue's items —
    // they are entirely separate destinations sharing only a city name.
    const exclusionList = mockDiscoverDestination.mock.calls[0][2];
    expect(exclusionList).toEqual([]);

    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent?.cached).toBe(false);

    const db = getDb();
    const unknownRow = db.prepare('SELECT * FROM discovery_destinations WHERE city_key = ? AND country_code = ?').get('georgetown', '');
    const myRow = db.prepare('SELECT * FROM discovery_destinations WHERE city_key = ? AND country_code = ?').get('georgetown', 'MY');
    expect(unknownRow).toBeDefined();
    expect(myRow).toBeDefined();
    expect(unknownRow.id).not.toBe(myRow.id);

    const unknownItems = db.prepare('SELECT name FROM discovery_places WHERE destination_id = ?').all(unknownRow.id).map((r) => r.name);
    const myItems = db.prepare('SELECT name FROM discovery_places WHERE destination_id = ?').all(myRow.id).map((r) => r.name);
    expect(unknownItems).toEqual(['Guyana National Museum']);
    expect(myItems).toEqual(['Fort Cornwallis']);
  });

  it('composes the country into the string sent to Claude but not into the cache key', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, existingTitles, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    const { error } = await callDiscover({ destination: 'Chengdu', countryCode: 'CN' });

    expect(error).toBeUndefined();
    const claudeDestinationArg = mockDiscoverDestination.mock.calls[0][1];
    expect(claudeDestinationArg.toLowerCase()).toContain('chengdu');
    expect(claudeDestinationArg.toLowerCase()).toContain('cn');

    const db = getDb();
    const destRow = db.prepare('SELECT * FROM discovery_destinations WHERE country_code = ?').get('CN');
    // The stored city_key stays the bare normalized city — no country suffix leaks into it.
    expect(destRow.city_key).toBe('chengdu');
  });
});

// ---------------------------------------------------------------------------
// D6 empty-country guard (Plan 9 Wave 5.1, fixture F10) — an EMPTY-countryCode
// request reuses the single existing country-coded catalogue row for the same
// city key instead of minting a fresh ''-bucket twin. Zero or multiple
// country-coded rows keep today's ''-bucket behavior exactly.
// ---------------------------------------------------------------------------

describe('POST /trips/:tripId/discover — no-country decision table (Plan 26 W4.4/W4.5/W4.8)', () => {
  // The final decision table (F-26-33): a destination is NEVER created without a human
  // confirming its country. In order:
  //   1. Empty-country row already exists for (cacheKey, '') -> serve it. No geocoder call,
  //      no decline.
  //   2. Exactly one country-coded row already exists for cacheKey -> adopt it SILENTLY. No
  //      geocoder call, no decline (the no-nag guarantee QA required).
  //   3. Zero rows, or MORE THAN ONE -> always decline with country_required; the geocoder is
  //      consulted only to pre-fill suggestedCountryCode, never to decide.
  //
  // History: D6's silent single-row adoption (Plan 9 W5.1) was removed in W4.4 because
  // canonicalGeoKey folds homonyms — adopting on the CREATION path let a folded key mint a
  // wrong-country row (F-26-14). W4.5 replaced it with an always-decline. W4.6/W4.7 then let
  // the geocoder decide case 3 (first strictly, then leniently) to kill a recurring re-prompt
  // — W4.7's lenient version broke live: a garbage destination ("qwxzptlkvv") weak-matched an
  // unrelated Google business ("Equinix Singapore") at the SAME locationStatus/confidence as
  // genuinely-correct weak hits, silently creating a junk catalogue row and spending a paid
  // Google call plus a Claude generation. W4.8 is the final shape: case 2 (a row that already
  // exists) kills the re-prompt safely by construction — there's nothing left to mis-create —
  // and case 3 never adopts, only suggests.

  it('case 3, zero rows: declines with country_required and creates no destination row', async () => {
    const db = getDb();
    const before = db.prepare('SELECT COUNT(*) AS n FROM discovery_destinations WHERE city_key = ?').get('novaria').n;

    const { events, error } = await callDiscover({ destination: 'Novaria' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toMatchObject({
      type: 'error',
      code: 'country_required',
      destination: 'Novaria',
      suggestedCountryCode: null, // default mock resolver returns no country
    });

    const after = db.prepare('SELECT COUNT(*) AS n FROM discovery_destinations WHERE city_key = ?').get('novaria').n;
    expect(after).toBe(before);
    expect(before).toBe(0);
  });

  it('case 3, zero rows, with a weak geocoder hit that DOES carry a country: still declines, but suggestedCountryCode carries it', async () => {
    // This is the case the coordinator's correction targets directly: a weak/'estimated' hit
    // must never be allowed to CREATE a row on its own authority, no matter how plausible —
    // it may only pre-fill the confirmation control the human still has to accept.
    mockResolvePlace.mockResolvedValue({
      lat: 22.62, lng: 120.31, coordinateSystem: 'wgs84', coordinateSource: 'nominatim',
      locationStatus: 'estimated', confidence: 0.55, resolvedName: '高雄市', resolvedAddress: null,
      providerId: 'osm:node/3', provider: 'nominatim', countryCode: 'TW',
      businessStatus: null, rating: null, ratingCount: null,
    });

    const { events, error } = await callDiscover({ destination: 'Kaohsiung' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled(); // no Claude call
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toMatchObject({ type: 'error', code: 'country_required', suggestedCountryCode: 'TW' });

    const rows = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').all('kaohsiung');
    expect(rows).toHaveLength(0); // getOrCreateDestination never reached
  });

  it('the Equinix regression: a garbage destination whose only hit is a weak Google business match creates no row and triggers no generation', async () => {
    // Reproduces the live QA finding verbatim: "qwxzptlkvv" missed Nominatim, fell through
    // to Google Places, and weak-matched an unrelated data centre ("Equinix Singapore") at
    // 'estimated'/0.55 — the exact same signal a genuinely correct weak hit (e.g. Kaohsiung)
    // carries. Before this fix that silently created a junk `qwxzptlkvv|SG` catalogue row and
    // spent a paid Google call plus a Claude generation. After this fix it can only ever
    // pre-select "Singapore" in a decline the user must confirm.
    mockResolvePlace.mockResolvedValue({
      lat: 1.29, lng: 103.85, coordinateSystem: 'wgs84', coordinateSource: 'google_places',
      locationStatus: 'estimated', confidence: 0.55, resolvedName: 'Equinix Singapore', resolvedAddress: 'addr',
      providerId: 'google:ChIJ_equinix', provider: 'google_places', countryCode: 'SG',
      businessStatus: 'OPERATIONAL', rating: null, ratingCount: null,
    });

    const { events, error } = await callDiscover({ destination: 'qwxzptlkvv' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled(); // no Claude generation spent
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toMatchObject({ type: 'error', code: 'country_required', suggestedCountryCode: 'SG' });

    const rows = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').all('qwxzptlkvv');
    expect(rows).toHaveLength(0); // no junk row created
  });

  it('case 3, zero rows: countryCodeFromName short-circuits — the geocoder is never called when the typed text already names its country', async () => {
    // "the first of countryCodeFromName(destination), then the geocoder" — this pins the
    // "first of" ordering: a trailing-comma country segment resolves for free, with no
    // network call at all, before suggestCountryForDestinationText would ever reach resolvePlace.
    const { events, error } = await callDiscover({ destination: 'Melaka, Malaysia' });

    expect(error).toBeUndefined();
    expect(mockResolvePlace).not.toHaveBeenCalled();
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toMatchObject({ type: 'error', code: 'country_required', suggestedCountryCode: 'MY' });

    // canonicalGeoKey folds to alphanumerics only, lowercased: "Melaka, Malaysia" -> "melakamalaysia".
    const rows = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').all('melakamalaysia');
    expect(rows).toHaveLength(0);
  });

  it('case 3, two country-coded rows: even a full-confidence "resolved" geocoder hit is still only a suggestion — never adopted, still declines', async () => {
    // Hardens the authority split, not just the leniency: this proves suggestCountryForDestinationText's
    // answer can never act on its own even at maximum confidence — only case 2 (a row that
    // ALREADY exists) may adopt silently. Two existing rows means case 3 applies regardless of
    // what the geocoder returns.
    seedDestination({ cityKey: 'georgetown', countryCode: 'MY', displayName: 'Georgetown' });
    seedDestination({ cityKey: 'georgetown', countryCode: 'GY', displayName: 'Georgetown' });
    mockResolvePlace.mockResolvedValue({
      lat: 5.41, lng: 100.34, coordinateSystem: 'wgs84', coordinateSource: 'nominatim',
      locationStatus: 'resolved', confidence: 0.95, resolvedName: 'George Town', resolvedAddress: 'addr',
      providerId: 'osm:node/4', provider: 'nominatim', countryCode: 'MY',
      businessStatus: null, rating: null, ratingCount: null,
    });

    const { events, error } = await callDiscover({ destination: 'Georgetown' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toMatchObject({ type: 'error', code: 'country_required', suggestedCountryCode: 'MY' });

    const db = getDb();
    const allRows = db.prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').all('georgetown');
    expect(allRows).toHaveLength(2); // still just the two seeded rows — no adoption, no '' twin
  });

  it('case 1: serves normally, without declining or calling the geocoder, when an empty-country row for that key already exists', async () => {
    const dest = seedDestination({ cityKey: 'novaria', countryCode: '', displayName: 'Novaria', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'culture', name: 'The Old Spire' });
    completeCatalogue(dest.id);

    const { events, error } = await callDiscover({ destination: 'Novaria' });

    expect(error).toBeUndefined();
    expect(mockResolvePlace).not.toHaveBeenCalled();
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled(); // cache hit against the existing '' row
    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent?.cached).toBe(true);
    const categoryEvent = events.find((e) => e.type === 'category' && e.category === 'culture');
    expect(categoryEvent?.items[0].name).toBe('The Old Spire');
  });

  it('case 2: exactly one country-coded row already exists — adopts it SILENTLY, no decline, geocoder never called (the no-nag guarantee)', async () => {
    const dest = seedDestination({ cityKey: 'kualalumpur', countryCode: 'MY', displayName: 'Kuala Lumpur', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'culture', name: 'Thean Hou Temple' });
    completeCatalogue(dest.id);

    const { events, error } = await callDiscover({ destination: 'Kuala Lumpur' });

    expect(error).toBeUndefined();
    expect(mockResolvePlace).not.toHaveBeenCalled(); // silent adoption never consults the geocoder
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    // Cache is fresh (seeded lastGeneratedAt = now) — served from the existing MY row.
    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent?.cached).toBe(true);

    const db = getDb();
    const allRows = db.prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').all('kualalumpur');
    expect(allRows).toHaveLength(1); // no new row minted, the existing MY row was reused
    expect(allRows[0].country_code).toBe('MY');
  });

  it('case 3, two country-coded rows sharing the key (georgetown|MY, georgetown|GY): declines, does not guess, and does not adopt either row', async () => {
    seedDestination({ cityKey: 'georgetown', countryCode: 'MY', displayName: 'Georgetown' });
    seedDestination({ cityKey: 'georgetown', countryCode: 'GY', displayName: 'Georgetown' });

    const { events, error } = await callDiscover({ destination: 'Georgetown' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
    const errorEvent = events.find((e) => e.type === 'error');
    // Default mock resolver returns no country, so suggestedCountryCode is null here too —
    // the point of this test is that MORE-THAN-ONE never silently picks one of the two rows.
    expect(errorEvent).toMatchObject({ type: 'error', code: 'country_required', suggestedCountryCode: null });

    const db = getDb();
    const allRows = db.prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').all('georgetown');
    expect(allRows).toHaveLength(2); // still just the two seeded rows — no '' twin minted
  });

  it('case 3, zero rows: declines a CJK free-text key (北京) with no country-coded twin the same way', async () => {
    const db = getDb();
    const { events, error } = await callDiscover({ destination: '北京' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toMatchObject({ type: 'error', code: 'country_required', suggestedCountryCode: null });

    const row = db.prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('北京');
    expect(row).toBeUndefined();
  });

  it('case 3: declines with country_required when the resolver throws (no country to suggest)', async () => {
    mockResolvePlace.mockRejectedValue(new Error('network exploded'));

    const { events, error } = await callDiscover({ destination: 'Explodeville' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toMatchObject({ type: 'error', code: 'country_required', suggestedCountryCode: null });

    const rows = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').all('explodeville');
    expect(rows).toHaveLength(0);
  });

  it('invariant: no path (case 1, 2, or 3, with any geocoder outcome) ever creates a discovery_destinations row with country_code = ""', async () => {
    // Case 2 with a resolved country-coded row to adopt from.
    seedDestination({ cityKey: 'resolvedcity', countryCode: 'SG', displayName: 'Resolved City', lastGeneratedAt: nowSql() });
    mockDiscoverDestination.mockImplementation(async (_actor, dest, existingTitles, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });
    await callDiscover({ destination: 'Resolved City' });

    // Case 3, zero rows, weak-but-plausible geocoder hit — must decline, not create.
    mockResolvePlace.mockResolvedValue({ locationStatus: 'estimated', confidence: 0.55, countryCode: 'SG' });
    await callDiscover({ destination: 'Some Plausible City' });

    // Case 3, zero rows, no geocoder answer at all.
    mockResolvePlace.mockResolvedValue({ locationStatus: 'unresolved', countryCode: null });
    await callDiscover({ destination: 'Another Unresolved City' });

    const emptyCountryRows = getDb()
      .prepare("SELECT COUNT(*) AS n FROM discovery_destinations WHERE country_code = ''")
      .get().n;
    expect(emptyCountryRows).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Golden fixture — route serves identical category/item sets before/after
// migrating a blob into the new catalogue (whyItFits mapped correctly)
// ---------------------------------------------------------------------------

describe('POST /trips/:tripId/discover — golden fixture parity', () => {
  it('serves the exact same category/item shape a pre-Wave-1 blob would have, after being backfilled into the catalogue', async () => {
    // This is the shape the OLD global_discovery_cache blob stored for a
    // destination, and the shape an old client expects streamed back.
    const goldenBlobCategories = [
      {
        category: 'culture',
        items: [{
          name: 'Todaiji Temple',
          description: 'A vast wooden hall housing a 15-metre bronze Buddha.',
          whyItFits: 'Arrive at opening to have the hall nearly to yourself before the tour groups.',
          estimatedDuration: '1.5 hours',
          openingHours: '8:00-17:00',
          localName: '東大寺',
          aliases: ['Todai-ji'],
          lat: null,
          lng: null,
          generatedAt: '2025-03-01T00:00:00.000Z',
        }],
      },
    ];

    const dest = seedDestination({ cityKey: 'nara2', displayName: 'Nara2', lastGeneratedAt: nowSql() });
    // Simulate the backfill: insert the golden blob's item via insertPlaces
    // (the same function migration 016 uses), rather than re-deriving field
    // mapping logic in this test.
    const { insertPlaces } = await import('../src/db/discoveryCatalogue.js');
    insertPlaces(getDb(), dest.id, goldenBlobCategories.flatMap((cat) =>
      cat.items.map((item) => ({ ...item, category: cat.category })),
    ), 0);

    const { events, error } = await callDiscover({ destination: 'Nara2' });

    expect(error).toBeUndefined();
    const categoryEvent = events.find((e) => e.type === 'category' && e.category === 'culture');
    expect(categoryEvent.items).toHaveLength(1);
    const streamedItem = categoryEvent.items[0];

    // Field-for-field parity with the original blob item, mapping whyItFits correctly.
    expect(streamedItem.name).toBe(goldenBlobCategories[0].items[0].name);
    expect(streamedItem.description).toBe(goldenBlobCategories[0].items[0].description);
    expect(streamedItem.whyItFits).toBe(goldenBlobCategories[0].items[0].whyItFits);
    expect(streamedItem.estimatedDuration).toBe(goldenBlobCategories[0].items[0].estimatedDuration);
    expect(streamedItem.openingHours).toBe(goldenBlobCategories[0].items[0].openingHours);
    expect(streamedItem.localName).toBe(goldenBlobCategories[0].items[0].localName);
    expect(streamedItem.aliases).toEqual(goldenBlobCategories[0].items[0].aliases);
    expect(streamedItem.lat).toBeNull();
    expect(streamedItem.lng).toBeNull();
    expect(streamedItem.generatedAt).toBe(goldenBlobCategories[0].items[0].generatedAt);

    // Wave 3 additive fields — old fields above stay byte-identical; these
    // are new, never a replacement for anything an old client reads.
    expect(streamedItem.whyGo).toBe(goldenBlobCategories[0].items[0].whyItFits);
    // Never verified in this test (the mocked resolver always returns
    // 'unresolved' — see beforeEach), so provenance stays at insertPlaces's
    // default. Pre-W1 that default was 'unverified'; W1.2 changes it to
    // 'pending' ("never checked" — a distinct, non-terminal state from
    // 'unverified', which now means "checked and failed", F-26-3). This row
    // was inserted but its verification attempt never ran in this test, so
    // it stays 'pending'. lat/lng confirm the "not verified stays null" rule
    // either way, even though the row's actual lat/lng columns are always
    // null anyway.
    expect(streamedItem.provenance).toBe('pending');
    expect(typeof streamedItem.batch).toBe('number');
    // insertPlaces never sets provider_place_id — no resolver has run.
    expect(streamedItem.placeRef).toBeNull();
    // Wave 4 additive field: the real discovery_places.id, needed by the
    // client to call the report/suppress endpoint (POST .../places/:id/report).
    expect(typeof streamedItem.id).toBe('number');
    // The seeded trip (see beforeAll) has interestTags: ['culture', 'food'],
    // pace: 'relaxed'. This item is category 'culture' (an honestly declared
    // interest) with estimatedDuration '1.5 hours' — under 3h, so it does
    // NOT satisfy the 'relaxed' pace-fit rule, and it is not verified. So
    // fitLine may honestly claim the category match and nothing else.
    expect(streamedItem.fitLine).toBe('Matches culture');
  });
});

// ---------------------------------------------------------------------------
// Generation failure with an existing catalogue (graceful degrade)
// ---------------------------------------------------------------------------

describe('POST /trips/:tripId/discover — generation failure', () => {
  it('serves the existing catalogue with done:{cached:true, generationFailed:true} instead of an error, when a catalogue already exists', async () => {
    const expiredTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const dest = seedDestination({ cityKey: 'nagano', displayName: 'Nagano', lastGeneratedAt: expiredTime });
    seedPlace(dest.id, { category: 'culture', name: 'Zenkoji Temple' });

    mockDiscoverDestination.mockImplementation(async () => {
      throw new Error('Claude API unavailable');
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { events, error } = await callDiscover({ destination: 'Nagano' });
    errorSpy.mockRestore();

    expect(error).toBeUndefined();
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toBeUndefined();
    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent?.cached).toBe(true);
    expect(doneEvent?.generationFailed).toBe(true);
    const categoryEvent = events.find((e) => e.type === 'category');
    expect(categoryEvent?.items.map((i) => i.name)).toEqual(['Zenkoji Temple']);
  });

  it('streams type:error when generation fails and there is no existing catalogue at all', async () => {
    mockDiscoverDestination.mockImplementation(async () => {
      throw new Error('Claude API unavailable');
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    // Plan 26 W4.5: a country is required to CREATE a new destination row — this test is
    // about the Claude-call failure path, not the country_required decline.
    const { events, error } = await callDiscover({ destination: 'Brand New City', countryCode: 'US' });
    errorSpy.mockRestore();

    expect(error).toBeUndefined();
    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toBeDefined();
    expect(errorEvent.message).toMatch(/unavailable/i);
    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent).toBeUndefined();
  });

  // Production incident (verified root cause): a generation that threw (a truncated, refused
  // or empty generation in claude.js) must never be treated as a successful generation by the route
  // — last_generated_at and the daily generation counter must stay exactly as
  // they were before the attempt, and the request must serve the stored
  // catalogue rather than committing the thin/failed result as fresh.
  it('does not update last_generated_at or the daily generation count when generation fails, and re-serves the stored catalogue unchanged', async () => {
    const expiredTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const dest = seedDestination({ cityKey: 'balitest', countryCode: 'ID', displayName: 'Bali', lastGeneratedAt: expiredTime, generationCount: 1 });
    seedPlace(dest.id, { category: 'wellness', name: 'Old Karsa Spa' });
    getDb().prepare(
      `INSERT INTO discovery_generation_daily (destination_id, utc_date, count) VALUES (?, strftime('%Y-%m-%d','now'), 1)`,
    ).run(dest.id);

    // Mirrors the real discoverDestination throwing on an empty generation.
    mockDiscoverDestination.mockImplementation(async () => {
      throw new Error('[discover] empty generation for destination=bali: 0 of 1 parsed categories had items (0 items total), 7 lines dropped as unparseable');
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { events, error } = await callDiscover({ destination: 'Balitest', countryCode: 'ID' });
    errorSpy.mockRestore();

    expect(error).toBeUndefined();
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent?.cached).toBe(true);
    expect(doneEvent?.generationFailed).toBe(true);

    // The pre-existing stored catalogue is served, untouched.
    const categoryEvent = events.find((e) => e.type === 'category');
    expect(categoryEvent?.items.map((i) => i.name)).toEqual(['Old Karsa Spa']);

    // Neither the lifetime generation_count/last_generated_at nor the daily
    // counter were bumped by the failed attempt — the DB is exactly as it
    // was before the request, apart from the row's identity.
    const destRow = getDb().prepare('SELECT * FROM discovery_destinations WHERE id = ?').get(dest.id);
    expect(destRow.last_generated_at).toBe(expiredTime);
    expect(destRow.generation_count).toBe(1);
    const dailyRow = getDb().prepare(
      `SELECT count FROM discovery_generation_daily WHERE destination_id = ? AND utc_date = strftime('%Y-%m-%d','now')`,
    ).get(dest.id);
    expect(dailyRow.count).toBe(1);
    const places = getDb().prepare('SELECT * FROM discovery_places WHERE destination_id = ?').all(dest.id);
    expect(places).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Generation limit (Plan 7 Wave 2, decision 4 — max 3 generations/destination/day)
// ---------------------------------------------------------------------------

describe('POST /trips/:tripId/discover — generation limit', () => {
  // D-36-2 (Plan 36 W1): a plain open of a not-fresh destination at the cap serves what it
  // has, instead of an error with nothing on screen.
  it('serves the stored catalogue, with done cached:true and no generation, on a plain open of a stale destination at the daily cap', async () => {
    const staleTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const dest = seedDestination({ cityKey: 'limitcity', displayName: 'Limitcity', lastGeneratedAt: staleTime });
    seedPlace(dest.id, { category: 'culture', name: 'Existing Spot' });
    getDb().prepare(
      `INSERT INTO discovery_generation_daily (destination_id, utc_date, count) VALUES (?, strftime('%Y-%m-%d','now'), 3)`,
    ).run(dest.id);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { events, error } = await callDiscover({ destination: 'Limitcity' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    const categoryEvents = events.filter((e) => e.type === 'category');
    expect(categoryEvents.map((e) => e.category)).toEqual(['culture']);
    expect(categoryEvents[0].items.map((i) => i.name)).toEqual(['Existing Spot']);
    expect(events.at(-1)).toEqual({ type: 'done', cached: true });
    expect(errorSpy).toHaveBeenCalledWith(
      '[discover] generation_limit destination=%s dailyCount=%d serving stored',
      dest.id, 3,
    );
    errorSpy.mockRestore();
  });

  it('serves the stored catalogue at the cap for a recent but incomplete destination too (D-36-2 covers "not fresh", not just "stale")', async () => {
    const dest = seedDestination({ cityKey: 'limitcity3', displayName: 'Limitcity3', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'culture', name: 'Existing Spot' });
    getDb().prepare(
      `INSERT INTO discovery_generation_daily (destination_id, utc_date, count) VALUES (?, strftime('%Y-%m-%d','now'), 3)`,
    ).run(dest.id);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { events, error } = await callDiscover({ destination: 'Limitcity3' });
    errorSpy.mockRestore();

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    expect(events.at(-1)).toEqual({ type: 'done', cached: true });
  });

  it('still declines "show more" at the daily cap with an SSE generation_limit error, even with stored places', async () => {
    const dest = seedDestination({ cityKey: 'limitcity4', displayName: 'Limitcity4', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'culture', name: 'Existing Spot' });
    getDb().prepare(
      `INSERT INTO discovery_generation_daily (destination_id, utc_date, count) VALUES (?, strftime('%Y-%m-%d','now'), 3)`,
    ).run(dest.id);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { events, error } = await callDiscover({ destination: 'Limitcity4', more: true });
    errorSpy.mockRestore();

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
    expect(events.find((e) => e.type === 'error')?.code).toBe('generation_limit');
    expect(events.find((e) => e.type === 'category')).toBeUndefined();
    expect(events.find((e) => e.type === 'done')).toBeUndefined();
  });

  it('still returns the generation_limit error at the cap when the destination holds no places', async () => {
    const staleTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const dest = seedDestination({ cityKey: 'limitcity5', displayName: 'Limitcity5', lastGeneratedAt: staleTime });
    getDb().prepare(
      `INSERT INTO discovery_generation_daily (destination_id, utc_date, count) VALUES (?, strftime('%Y-%m-%d','now'), 3)`,
    ).run(dest.id);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { events, error } = await callDiscover({ destination: 'Limitcity5' });
    errorSpy.mockRestore();

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
    expect(events.find((e) => e.type === 'error')?.code).toBe('generation_limit');
    expect(events.find((e) => e.type === 'done')).toBeUndefined();
  });

  it('allows generation on a new UTC day even though the destination has 3+ generations from a previous day', async () => {
    const staleTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const dest = seedDestination({ cityKey: 'limitcity2', displayName: 'Limitcity2', lastGeneratedAt: staleTime, generationCount: 5 });
    seedPlace(dest.id, { category: 'culture', name: 'Old Spot' });
    getDb().prepare(
      `INSERT INTO discovery_generation_daily (destination_id, utc_date, count) VALUES (?, '2020-01-01', 3)`,
    ).run(dest.id);

    mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    const { events, error } = await callDiscover({ destination: 'Limitcity2' });

    expect(error).toBeUndefined();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    expect(events.find((e) => e.type === 'error')).toBeUndefined();

    const dailyRow = getDb().prepare(
      `SELECT count FROM discovery_generation_daily WHERE destination_id = ? AND utc_date = strftime('%Y-%m-%d','now')`,
    ).get(dest.id);
    expect(dailyRow.count).toBe(1);
  });

  it('increments the daily counter on each successful generation and does not generate a 4th time within one test-driven day', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
      const cats = [{ category: 'culture', items: [{ name: `Spot ${Math.random()}`, description: 'd' }] }];
      cats.forEach((cat) => onCategory(cat));
      return cats;
    });

    // Plan 26 W4.5: a country is required to CREATE a new destination row — this test is
    // about the daily-generation counter, not the country_required decline, so every call
    // supplies the same country consistently (a bare cacheKey lookup on later calls would
    // otherwise miss the country-coded row this test's own first call creates).
    // Generation 1: brand new destination (cache miss).
    await callDiscover({ destination: 'Repeatcity', countryCode: 'US' });
    const dest = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('repeatcity');

    // Force subsequent calls to also be treated as generations by making the
    // catalogue look stale each time (this test only cares about the counter).
    const staleTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const forceStale = () => getDb().prepare(
      'UPDATE discovery_destinations SET last_generated_at = ? WHERE id = ?',
    ).run(staleTime, dest.id);

    forceStale();
    await callDiscover({ destination: 'Repeatcity', countryCode: 'US' }); // generation 2
    forceStale();
    await callDiscover({ destination: 'Repeatcity', countryCode: 'US' }); // generation 3
    forceStale();

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { events } = await callDiscover({ destination: 'Repeatcity', countryCode: 'US' }); // 4th — no generation
    errorSpy.mockRestore();

    // D-36-2: the 4th plain open serves the stored catalogue instead of generating or erroring.
    expect(mockDiscoverDestination).toHaveBeenCalledTimes(3);
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    expect(events.filter((e) => e.type === 'category').length).toBeGreaterThan(0);
    expect(events.at(-1)).toEqual({ type: 'done', cached: true });
    const dailyRow = getDb().prepare(
      `SELECT count FROM discovery_generation_daily WHERE destination_id = ? AND utc_date = strftime('%Y-%m-%d','now')`,
    ).get(dest.id);
    expect(dailyRow.count).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Single-flight generation (Plan 33 M1, D-33-1/2/3): a second request for a destination
// that is already generating joins the running generation instead of starting another.
// ---------------------------------------------------------------------------

describe('POST /trips/:tripId/discover — single-flight generation (Plan 33)', () => {
  let logSpy;
  let errorSpy;

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
    errorSpy.mockRestore();
  });

  function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  }

  const THREE_CATEGORIES = [
    { category: 'culture', items: [
      { name: 'Wat Pho', description: 'Reclining Buddha temple.' },
      { name: 'Grand Palace', description: 'The royal complex.' },
    ] },
    { category: 'food', items: [
      { name: 'Jay Fai', description: 'Crab omelette legend.' },
      { name: 'Thip Samai', description: 'Pad thai institution.' },
    ] },
    { category: 'nature', items: [
      { name: 'Lumphini Park', description: 'The city lung.' },
      { name: 'Bang Krachao', description: 'Green lung across the river.' },
    ] },
  ];

  // A generation whose categories only land when the test says so (no sleeps): land(i)
  // persists category i through the real onCategory and resolves once that has happened;
  // fail(error) makes the pending generation throw instead.
  function controlledGeneration(categories = THREE_CATEGORIES) {
    const gates = categories.map(() => deferred());
    const landed = categories.map(() => deferred());
    const started = deferred();
    mockDiscoverDestination.mockImplementation(async (_actor, dest, existingTitles, onCategory) => {
      started.resolve();
      for (let i = 0; i < categories.length; i += 1) {
        await gates[i].promise;
        onCategory(categories[i]);
        landed[i].resolve();
      }
      return categories;
    });
    return {
      started: started.promise,
      async land(i) {
        gates[i].resolve();
        await landed[i].promise;
      },
      fail(i, error) {
        gates[i].reject(error);
      },
    };
  }

  // Same shape as callDiscover, but hands back the live event list immediately so a test
  // can assert what a client has seen mid-generation.
  function startDiscover(body) {
    const events = [];
    const done = callDiscover(body, events);
    return { events, done };
  }

  const joinedCount = () => logSpy.mock.calls.filter(
    (args) => String(args[0]).includes('joined running generation'),
  ).length;

  async function waitForJoins(n) {
    await vi.waitFor(() => expect(joinedCount()).toBe(n));
  }

  // The final per-category item names a client holds when it REPLACES a category on every
  // plain chunk (the non-append protocol): the last chunk per category wins.
  function finalNamesByCategory(events) {
    const byCategory = new Map();
    for (const e of events) {
      if (e.type === 'category') byCategory.set(e.category, e.items.map((i) => i.name));
    }
    return byCategory;
  }

  function activeNamesByCategory(destinationId) {
    const byCategory = new Map();
    const rows = getDb().prepare(
      `SELECT category, name FROM discovery_places WHERE destination_id = ? AND status = 'active' ORDER BY id`,
    ).all(destinationId);
    for (const row of rows) {
      if (!byCategory.has(row.category)) byCategory.set(row.category, []);
      byCategory.get(row.category).push(row.name);
    }
    return byCategory;
  }

  const sorted = (map) => Object.fromEntries(
    [...map.entries()].map(([k, v]) => [k, [...v].sort()]),
  );

  const dailyCount = (destinationId) => getDb().prepare(
    `SELECT count FROM discovery_generation_daily WHERE destination_id = ? AND utc_date = strftime('%Y-%m-%d','now')`,
  ).get(destinationId)?.count ?? 0;

  it('two concurrent first-time requests run ONE generation, and the joiner ends with the full catalogue', async () => {
    const gen = controlledGeneration();

    const leader = startDiscover({ destination: 'Bangkok', countryCode: 'TH' });
    await gen.started;
    const joiner = startDiscover({ destination: 'Bangkok', countryCode: 'TH' });
    await waitForJoins(1);

    await gen.land(0);
    await gen.land(1);
    await gen.land(2);
    const [leaderResult, joinerResult] = await Promise.all([leader.done, joiner.done]);

    expect(leaderResult.error).toBeUndefined();
    expect(joinerResult.error).toBeUndefined();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();

    const dest = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('bangkok');
    const rows = getDb().prepare('SELECT * FROM discovery_places WHERE destination_id = ?').all(dest.id);
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.batch === 0)).toBe(true);
    expect(dest.generation_count).toBe(1);
    expect(dailyCount(dest.id)).toBe(1);

    // The joiner's last chunk per category covers every active row in the DB (the thin
    // second screen was the defect), and so does the leader's.
    expect(sorted(finalNamesByCategory(joiner.events))).toEqual(sorted(activeNamesByCategory(dest.id)));
    expect(sorted(finalNamesByCategory(leader.events))).toEqual(sorted(activeNamesByCategory(dest.id)));
    expect([...finalNamesByCategory(joiner.events).keys()].sort()).toEqual(['culture', 'food', 'nature']);

    const joinerDone = joiner.events.find((e) => e.type === 'done');
    expect(joinerDone).toEqual({ type: 'done', cached: false });
    expect(joiner.events.some((e) => e.append)).toBe(false);
    expect(joiner.events.filter((e) => e.type === 'error')).toEqual([]);
  });

  it('a joiner arriving after some categories landed receives them immediately, before the next one', async () => {
    const gen = controlledGeneration();

    const leader = startDiscover({ destination: 'Bangkok', countryCode: 'TH' });
    await gen.started;
    await gen.land(0);
    await gen.land(1);

    const joiner = startDiscover({ destination: 'Bangkok', countryCode: 'TH' });
    await waitForJoins(1);

    // Category 2 has not landed, yet the joiner already holds the two that did.
    expect([...finalNamesByCategory(joiner.events).keys()].sort()).toEqual(['culture', 'food']);
    expect(joiner.events.find((e) => e.type === 'done')).toBeUndefined();

    await gen.land(2);
    await Promise.all([leader.done, joiner.done]);

    const dest = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('bangkok');
    expect(sorted(finalNamesByCategory(joiner.events))).toEqual(sorted(activeNamesByCategory(dest.id)));
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    expect(dailyCount(dest.id)).toBe(1);
  });

  it('a null-country request adopted onto the coded row (decision-table case 2) joins that row\'s generation', async () => {
    const gen = controlledGeneration();

    const leader = startDiscover({ destination: 'Bangkok', countryCode: 'TH' });
    await gen.started;
    // No countryCode: case 2 silently adopts TH because exactly one coded row exists.
    const joiner = startDiscover({ destination: 'Bangkok' });
    await waitForJoins(1);

    await gen.land(0);
    await gen.land(1);
    await gen.land(2);
    const [, joinerResult] = await Promise.all([leader.done, joiner.done]);

    expect(joinerResult.error).toBeUndefined();
    expect(joiner.events.find((e) => e.code === 'country_required')).toBeUndefined();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    const dest = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('bangkok');
    expect(dailyCount(dest.id)).toBe(1);
    expect(sorted(finalNamesByCategory(joiner.events))).toEqual(sorted(activeNamesByCategory(dest.id)));
  });

  it('a "show more" joiner gets append chunks and an append done, and starts no second generation', async () => {
    const gen = controlledGeneration();

    const leader = startDiscover({ destination: 'Bangkok', countryCode: 'TH' });
    await gen.started;
    await gen.land(0);
    const joiner = startDiscover({ destination: 'Bangkok', countryCode: 'TH', more: true });
    await waitForJoins(1);

    await gen.land(1);
    await gen.land(2);
    await Promise.all([leader.done, joiner.done]);

    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    const chunks = joiner.events.filter((e) => e.type === 'category');
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks.every((e) => e.append === true)).toBe(true);
    expect(joiner.events.find((e) => e.type === 'done')).toEqual({ type: 'done', cached: false, append: true });
    // The leader (a plain first generation) is unaffected: no append flag anywhere.
    expect(leader.events.some((e) => e.append)).toBe(false);

    const dest = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('bangkok');
    expect(dailyCount(dest.id)).toBe(1);
    expect(dest.generation_count).toBe(1);
  });

  it('a "show more" joiner is not refused as catalogue_full while a generation is running', async () => {
    const { CATEGORY_ACTIVE_CAP } = await import('../src/db/discoveryCatalogue.js');
    const { runCatalogueGeneration } = await import('../src/services/discoveryGeneration.js');
    const dest = seedDestination({ cityKey: 'fullrun', countryCode: 'JP', displayName: 'Fullrun', lastGeneratedAt: nowSql() });
    for (const category of DISCOVERY_CATEGORIES) {
      for (let i = 0; i < CATEGORY_ACTIVE_CAP; i += 1) {
        seedPlace(dest.id, { category, name: `${category} spot ${i}` });
      }
    }
    const gen = controlledGeneration();
    // A generation already running for this destination (started elsewhere, e.g. a kick).
    const running = runCatalogueGeneration(getDb(), {
      destinationRow: dest, claudeDestination: 'Fullrun, Japan (JP)', useExclusions: true,
    });
    await gen.started;

    const joiner = startDiscover({ destination: 'Fullrun', countryCode: 'JP', more: true });
    await waitForJoins(1);
    await gen.land(0);
    await gen.land(1);
    await gen.land(2);
    await Promise.all([running, joiner.done]);

    expect(joiner.events.find((e) => e.code)).toBeUndefined();
    expect(joiner.events.find((e) => e.type === 'done')).toEqual({ type: 'done', cached: false, append: true });
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
  });

  it('a leader failure with a stored catalogue reaches the joiner as the existing fallback (rows, then generationFailed)', async () => {
    const staleTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const dest = seedDestination({ cityKey: 'faillong', countryCode: 'JP', displayName: 'Faillong', lastGeneratedAt: staleTime });
    seedPlace(dest.id, { category: 'culture', name: 'Stored Temple' });
    const gen = controlledGeneration();

    const leader = startDiscover({ destination: 'Faillong', countryCode: 'JP' });
    await gen.started;
    const joiner = startDiscover({ destination: 'Faillong', countryCode: 'JP' });
    await waitForJoins(1);
    gen.fail(0, new Error('Claude API unavailable'));
    const [leaderResult, joinerResult] = await Promise.all([leader.done, joiner.done]);

    expect(leaderResult.error).toBeUndefined();
    expect(joinerResult.error).toBeUndefined();
    expect(joiner.events.find((e) => e.type === 'error')).toBeUndefined();
    expect(finalNamesByCategory(joiner.events).get('culture')).toEqual(['Stored Temple']);
    expect(joiner.events.find((e) => e.type === 'done')).toEqual({ type: 'done', cached: true, generationFailed: true });
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    expect(dailyCount(dest.id)).toBe(0);
  });

  it('a leader failure with no rows at all reaches the joiner as the error event', async () => {
    const gen = controlledGeneration();

    const leader = startDiscover({ destination: 'Failempty', countryCode: 'US' });
    await gen.started;
    const joiner = startDiscover({ destination: 'Failempty', countryCode: 'US' });
    await waitForJoins(1);
    gen.fail(0, new Error('Claude API unavailable'));
    await Promise.all([leader.done, joiner.done]);

    const errorEvent = joiner.events.find((e) => e.type === 'error');
    expect(errorEvent.message).toMatch(/unavailable/i);
    expect(joiner.events.find((e) => e.type === 'done')).toBeUndefined();
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
  });

  it('a joiner on a destination already at the daily cap still joins while the generation runs (no generation_limit)', async () => {
    const gen = controlledGeneration();

    const leader = startDiscover({ destination: 'Capcity', countryCode: 'JP' });
    await gen.started;
    const dest = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('capcity');
    getDb().prepare(
      `INSERT INTO discovery_generation_daily (destination_id, utc_date, count) VALUES (?, strftime('%Y-%m-%d','now'), 3)`,
    ).run(dest.id);

    const joiner = startDiscover({ destination: 'Capcity', countryCode: 'JP' });
    await waitForJoins(1);
    await gen.land(0);
    await gen.land(1);
    await gen.land(2);
    await Promise.all([leader.done, joiner.done]);

    expect(joiner.events.find((e) => e.code === 'generation_limit')).toBeUndefined();
    expect(joiner.events.find((e) => e.type === 'done')).toEqual({ type: 'done', cached: false });
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    // Only the leader's own completed generation spent anything (3 seeded + 1).
    expect(dailyCount(dest.id)).toBe(4);
  });

  it('once the generation finishes the registry is clear, so the next stale refresh generates again', async () => {
    const gen = controlledGeneration();
    const leader = startDiscover({ destination: 'Bangkok', countryCode: 'TH' });
    await gen.started;
    await gen.land(0);
    await gen.land(1);
    await gen.land(2);
    await leader.done;

    // The three-category fake generation is short (D-36-1), so top the catalogue up to complete;
    // the cache is then fresh: served from cache, never joined, never generated.
    completeCatalogue(getDb().prepare('SELECT id FROM discovery_destinations WHERE city_key = ?').get('bangkok').id);
    const { events } = await callDiscover({ destination: 'Bangkok', countryCode: 'TH' });
    expect(events.find((e) => e.type === 'done')).toEqual({ type: 'done', cached: true });
    expect(joinedCount()).toBe(0);
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
  });

  it('a co-pilot kick and a route request for the same destination share one generation (route first)', async () => {
    const gen = controlledGeneration();

    const leader = startDiscover({ destination: 'Kyoto', countryCode: 'JP' });
    await gen.started;

    const result = await searchDiscoveryCatalogue(await tripService.getTripDetail(tripId, userId), { destination: 'Kyoto' }, { actor: userId });
    expect(result.catalogueState).toBe('generating');

    await gen.land(0);
    await gen.land(1);
    await gen.land(2);
    await leader.done;

    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    const dest = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('kyoto');
    expect(dailyCount(dest.id)).toBe(1);
  });

  it('a co-pilot kick and a route request for the same destination share one generation (co-pilot first)', async () => {
    const gen = controlledGeneration();

    const result = await searchDiscoveryCatalogue(await tripService.getTripDetail(tripId, userId), { destination: 'Kyoto' }, { actor: userId });
    expect(result.catalogueState).toBe('generating');
    await gen.started;

    const joiner = startDiscover({ destination: 'Kyoto', countryCode: 'JP' });
    await waitForJoins(1);
    await gen.land(0);
    await gen.land(1);
    await gen.land(2);
    await joiner.done;

    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    const dest = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('kyoto');
    expect(dailyCount(dest.id)).toBe(1);
    expect(dest.generation_count).toBe(1);
    expect(sorted(finalNamesByCategory(joiner.events))).toEqual(sorted(activeNamesByCategory(dest.id)));
    expect(joiner.events.find((e) => e.type === 'done')).toEqual({ type: 'done', cached: false });
  });

  // D-35-2 (Plan 35 W2): the stream says what a running generation is doing.
  const progressOf = (e) => ({
    phase: e.phase, categoriesDone: e.categoriesDone, writing: e.writing, first: e.first,
  });
  const statusEvents = (events) => events.filter((e) => e.type === 'status').map(progressOf);

  it('a true first generation announces itself before any category, then advances status per category', async () => {
    const gen = controlledGeneration();

    const leader = startDiscover({ destination: 'Bangkok', countryCode: 'TH' });
    await gen.started;
    expect(leader.events[0]).toEqual({
      type: 'status', phase: 'generating', categoriesDone: 0, writing: 'essentials', first: true,
    });
    expect(leader.events.some((e) => e.type === 'category')).toBe(false);

    await gen.land(0);
    await gen.land(1);
    await gen.land(2);
    const { error } = await leader.done;
    expect(error).toBeUndefined();

    expect(statusEvents(leader.events)).toEqual([
      { phase: 'generating', categoriesDone: 0, writing: 'essentials', first: true },
      { phase: 'generating', categoriesDone: 1, writing: 'food', first: true },
      { phase: 'generating', categoriesDone: 2, writing: 'nature', first: true },
      { phase: 'generating', categoriesDone: 3, writing: 'nightlife', first: true },
    ]);
    // Each status follows the chunk of the category that advanced it.
    const order = leader.events.map((e) => (e.type === 'status' ? `status:${e.categoriesDone}` : e.type));
    expect(order).toEqual([
      'status:0', 'category', 'status:1', 'category', 'status:2', 'category', 'status:3', 'done',
    ]);
  });

  it('a stale refresh reports first:false and still writes status for a category that adds no chunk', async () => {
    const expired = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const dest = seedDestination({ cityKey: 'bangkok', countryCode: 'TH', displayName: 'Bangkok', lastGeneratedAt: expired });
    seedPlace(dest.id, { category: 'culture', name: 'Wat Arun' });
    // An empty category: the merge writes no chunk for it, yet categoriesDone must advance.
    const gen = controlledGeneration([{ category: 'food', items: [] }]);

    const run = startDiscover({ destination: 'Bangkok', countryCode: 'TH' });
    await gen.started;
    await gen.land(0);
    await run.done;

    expect(statusEvents(run.events)).toEqual([
      { phase: 'generating', categoriesDone: 0, writing: 'essentials', first: false },
      { phase: 'generating', categoriesDone: 1, writing: 'nature', first: false },
    ]);
  });

  it('a joiner gets status after the already-saved chunks, then advancing with each later category', async () => {
    const gen = controlledGeneration();

    const leader = startDiscover({ destination: 'Bangkok', countryCode: 'TH' });
    await gen.started;
    await gen.land(0);

    const joiner = startDiscover({ destination: 'Bangkok', countryCode: 'TH' });
    await waitForJoins(1);
    const joinerOrder = joiner.events.map((e) => (e.type === 'status' ? `status:${e.categoriesDone}` : e.type));
    expect(joinerOrder).toEqual(['category', 'status:1']);
    expect(progressOf(joiner.events[1])).toEqual({
      phase: 'joined', categoriesDone: 1, writing: 'food', first: true,
    });

    await gen.land(1);
    await gen.land(2);
    await Promise.all([leader.done, joiner.done]);

    expect(statusEvents(joiner.events).map((s) => [s.phase, s.categoriesDone, s.writing])).toEqual([
      ['joined', 1, 'food'],
      ['joined', 2, 'nature'],
      ['joined', 3, 'nightlife'],
    ]);
  });

  describe('keep-alive pings carry progress', () => {
    beforeEach(() => {
      // Only the interval is faked; the gates and vi.waitFor keep running on real timers.
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('the generating request and a joiner each ping with phase, categoriesDone, writing and first', async () => {
      const gen = controlledGeneration();

      const leader = startDiscover({ destination: 'Bangkok', countryCode: 'TH' });
      await gen.started;
      await gen.land(0);
      const joiner = startDiscover({ destination: 'Bangkok', countryCode: 'TH' });
      await waitForJoins(1);

      vi.advanceTimersByTime(8000);
      const pingOf = (events) => events.filter((e) => e.type === 'thinking').map(progressOf);
      expect(pingOf(leader.events)).toEqual([
        { phase: 'generating', categoriesDone: 1, writing: 'food', first: true },
      ]);
      expect(pingOf(joiner.events)).toEqual([
        { phase: 'joined', categoriesDone: 1, writing: 'food', first: true },
      ]);

      await gen.land(1);
      await gen.land(2);
      await Promise.all([leader.done, joiner.done]);
    });
  });

  it('the fresh path emits no status event', async () => {
    const dest = seedDestination({ cityKey: 'bangkok', countryCode: 'TH', displayName: 'Bangkok', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'culture', name: 'Wat Arun' });
    completeCatalogue(dest.id);

    const { events } = await callDiscover({ destination: 'Bangkok', countryCode: 'TH' });

    expect(events.filter((e) => e.type === 'status' || e.type === 'thinking')).toEqual([]);
    expect(events.at(-1)).toEqual({ type: 'done', cached: true });
    expect(mockDiscoverDestination).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Report/suppress endpoint
// ---------------------------------------------------------------------------

async function callReport(placeId, body, requestingUserId) {
  const { discoveryPlacesRouter } = await import('../src/routes/discovery.js');
  const req = {
    params: { placeId: String(placeId) },
    body,
    user: { id: requestingUserId ?? userId },
  };
  const res = {
    jsonBody: null,
    json(payload) { this.jsonBody = payload; },
  };
  let nextErr;
  const next = (err) => { nextErr = err; };

  const layer = discoveryPlacesRouter.stack.find(
    (l) => l.route?.path === '/places/:placeId/report' && l.route.methods.post,
  );
  if (!layer) throw new Error('report route not found');
  await layer.route.stack[layer.route.stack.length - 1].handle(req, res, next);

  return { res, error: nextErr };
}

describe('POST /api/discovery/places/:placeId/report', () => {
  it('suppresses the place, logs, and excludes it from listActivePlaces and future exclusion names', async () => {
    const dest = seedDestination({ cityKey: 'reportcity', displayName: 'Reportcity', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'food', name: 'Bad Ramen' });
    const place = getDb().prepare('SELECT * FROM discovery_places WHERE destination_id = ?').get(dest.id);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { res, error } = await callReport(place.id, { tripId });
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('[discovery] suppressed'),
      place.id, place.name, userId, tripId,
    );
    errorSpy.mockRestore();

    expect(error).toBeUndefined();
    expect(res.jsonBody).toEqual({ suppressed: true });

    const updated = getDb().prepare('SELECT * FROM discovery_places WHERE id = ?').get(place.id);
    expect(updated.status).toBe('suppressed');

    const { listActivePlaces, listExclusionNames } = await import('../src/db/discoveryCatalogue.js');
    expect(listActivePlaces(getDb(), dest.id)).toHaveLength(0);
    expect(listExclusionNames(getDb(), dest.id)).toContain('Bad Ramen');
  });

  it('rejects with 400 when tripId is missing from the body', async () => {
    const dest = seedDestination({ cityKey: 'reportcity2', displayName: 'Reportcity2', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'food', name: 'Some Spot' });
    const place = getDb().prepare('SELECT * FROM discovery_places WHERE destination_id = ?').get(dest.id);

    const { error } = await callReport(place.id, {});
    expect(error).toBeDefined();
    expect(error.status).toBe(400);
  });

  it('rejects with 404 when the requesting user has no access to the given trip', async () => {
    const dest = seedDestination({ cityKey: 'reportcity3', displayName: 'Reportcity3', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'food', name: 'Some Spot' });
    const place = getDb().prepare('SELECT * FROM discovery_places WHERE destination_id = ?').get(dest.id);

    const { error } = await callReport(place.id, { tripId: 'nonexistent-trip-id' });
    expect(error).toBeDefined();
    expect(error.status).toBe(404);
  });

  it('rejects with 404 when the place does not exist', async () => {
    const { error } = await callReport(999999, { tripId });
    expect(error).toBeDefined();
    expect(error.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// Verification worker failure isolation (route-level, using the SSE harness)
// ---------------------------------------------------------------------------

describe('verification worker — failure isolation', () => {
  it('a resolvePlace throw for one item leaves that item unverified without affecting others or the SSE response', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
      const cats = [{
        category: 'culture',
        items: [
          { name: 'Good Place', description: 'd1' },
          { name: 'Bad Place', description: 'd2' },
        ],
      }];
      cats.forEach((cat) => onCategory(cat));
      return cats;
    });

    mockResolvePlace.mockImplementation(async ({ queryText }) => {
      if (queryText === 'Bad Place') throw new Error('lookup exploded');
      return {
        lat: 1, lng: 2, coordinateSystem: 'wgs84', coordinateSource: 'manual_lookup',
        locationStatus: 'resolved', confidence: 0.9, resolvedName: queryText, resolvedAddress: 'addr',
        providerId: 'osm:node/1', provider: 'nominatim', countryCode: 'MY',
        businessStatus: null, rating: null, ratingCount: null,
      };
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    // Country-coded destination + matching resolved country, so the surviving
    // item genuinely reaches 'verified'. Plan 26 W2.2 narrowed isConfidentHit so
    // an EMPTY-country destination can no longer earn 'verified' at all — with
    // the old ''-bucket fixture this test would still pass while silently
    // measuring nothing (both rows unverified), which would stop it testing the
    // failure isolation it is named for.
    const { events, error } = await callDiscover({ destination: 'Failtown', countryCode: 'MY' });

    expect(error).toBeUndefined();
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent).toBeDefined();

    const dest = getDb().prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').get('failtown');
    await waitForVerificationDrain(dest.id);
    errorSpy.mockRestore();

    const rows = getDb().prepare('SELECT * FROM discovery_places WHERE destination_id = ? ORDER BY name').all(dest.id);
    const bad = rows.find((r) => r.name === 'Bad Place');
    const good = rows.find((r) => r.name === 'Good Place');
    expect(bad.provenance).toBe('unverified');
    expect(good.provenance).toBe('verified');
  });
});

// ---------------------------------------------------------------------------
// Pollution invariant: two trips with different prefs browsing the same
// destination must leave the global tables identical regardless of order.
// ---------------------------------------------------------------------------

describe('pollution invariant', () => {
  async function callDiscoverAsTrip(tripRow, body) {
    const { default: handler } = await import('../src/routes/discovery.js');
    const req = { params: { tripId: tripRow.id }, body, user: { id: userId }, trip: tripRow };
    const { res, events } = makeSseRes();
    let nextErr;
    const next = (err) => { nextErr = err; };
    const layer = handler.stack.find(
      (l) => l.route?.path === '/:tripId/discover' && l.route.methods.post,
    );
    await layer.route.stack[layer.route.stack.length - 1].handle(req, res, next);
    return { events, error: nextErr };
  }

  function snapshotDestination(cityKey) {
    const db = getDb();
    const destRows = db.prepare('SELECT * FROM discovery_destinations WHERE city_key = ?').all(cityKey);
    const placeRows = db.prepare(`
      SELECT category, name, description, provenance, status, batch
      FROM discovery_places WHERE destination_id IN (SELECT id FROM discovery_destinations WHERE city_key = ?)
      ORDER BY category, name
    `).all(cityKey);
    return {
      destinations: destRows.map((r) => ({ country_code: r.country_code, display_name: r.display_name })),
      places: placeRows,
    };
  }

  it('leaves discovery_destinations/discovery_places identical whichever of two differently-prefed trips generates first', async () => {
    const tripA = tripService.createTrip(userId, {
      title: 'Pollution A', startDate: '2026-06-01', endDate: '2026-06-05',
      destinations: ['Pollutionville'], destinationCountries: ['JP'],
      interestTags: ['food'], pace: 'fast', travellers: 1,
    }).trip;
    const tripB = tripService.createTrip(userId, {
      title: 'Pollution B', startDate: '2026-06-01', endDate: '2026-06-05',
      destinations: ['Pollutionville'], destinationCountries: ['JP'],
      interestTags: ['nightlife'], pace: 'relaxed', travellers: 4,
    }).trip;

    mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    // Plan 26 W4.5: a country is required to CREATE a new destination row — this test is
    // about generation-order pollution, not the country_required decline, so both trips
    // pass the countryCode their own destinationCountries already declare.
    await callDiscoverAsTrip(tripA, { destination: 'Pollutionville', countryCode: 'JP' });
    await callDiscoverAsTrip(tripB, { destination: 'Pollutionville', countryCode: 'JP' });
    const orderAB = snapshotDestination('pollutionville');

    getDb().prepare('DELETE FROM discovery_places').run();
    getDb().prepare('DELETE FROM discovery_destinations').run();
    getDb().prepare('DELETE FROM discovery_generation_daily').run();
    mockDiscoverDestination.mockClear();
    mockDiscoverDestination.mockImplementation(async (_actor, d, existingTitles, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    await callDiscoverAsTrip(tripB, { destination: 'Pollutionville', countryCode: 'JP' });
    await callDiscoverAsTrip(tripA, { destination: 'Pollutionville', countryCode: 'JP' });
    const orderBA = snapshotDestination('pollutionville');

    expect(orderAB.destinations).toHaveLength(1);
    expect(orderBA.destinations).toEqual(orderAB.destinations);
    expect(orderBA.places).toEqual(orderAB.places);
  });
});

// ---------------------------------------------------------------------------
// Wave 3 scenario 1 (plan §Wave 3, review doc §3 row 1): solo fast-paced food
// trip vs. slow-paced family trip browsing the SAME catalogue must get
// different category order, different item order, and different fitLines —
// but the identical underlying set of rows.
// ---------------------------------------------------------------------------

describe('Wave 3 — scenario 1: same catalogue, different trip prefs', () => {
  async function callDiscoverAsTrip(tripRow, body) {
    const { default: handler } = await import('../src/routes/discovery.js');
    const req = { params: { tripId: tripRow.id }, body, user: { id: userId }, trip: tripRow };
    const { res, events } = makeSseRes();
    let nextErr;
    const next = (err) => { nextErr = err; };
    const layer = handler.stack.find(
      (l) => l.route?.path === '/:tripId/discover' && l.route.methods.post,
    );
    await layer.route.stack[layer.route.stack.length - 1].handle(req, res, next);
    return { events, error: nextErr };
  }

  it('same global rows, different category order, different item order, different fit lines', async () => {
    // All eight categories are seeded (D-36-1: fewer would not be a fresh catalogue). The
    // alphabetical DB order (architecture, culture, essentials, food, hidden_gems, nature,
    // nightlife, wellness) is NOT already "nightlife last" — otherwise the
    // family-demotes-nightlife rule would be a no-op and prove nothing.
    const dest = seedDestination({ cityKey: 'scenario1city', displayName: 'Scenario1City', lastGeneratedAt: nowSql() });

    seedPlace(dest.id, { category: 'essentials', name: 'Essential Spot' });
    seedPlace(dest.id, { category: 'culture', name: 'Culture Spot' });
    seedPlace(dest.id, { category: 'nightlife', name: 'Night Owl' });
    seedPlace(dest.id, { category: 'wellness', name: 'Spa Retreat' });
    seedPlace(dest.id, { category: 'nature', name: 'Garden Walk' });
    seedPlace(dest.id, { category: 'hidden_gems', name: 'Back Alley' });
    seedPlace(dest.id, { category: 'architecture', name: 'Old Hall' });
    // Two food items with different durations — pace-fit is the only thing
    // that differentiates them (same category, same provenance, same batch).
    seedPlace(dest.id, { category: 'food', name: 'Quick Bite', estimatedDuration: '1 hour' });
    seedPlace(dest.id, { category: 'food', name: 'Long Feast', estimatedDuration: '4 hours' });

    const tripADto = tripService.createTrip(userId, {
      title: 'Scenario1 A', startDate: '2026-06-01', endDate: '2026-06-05',
      destinations: ['Scenario1City'], destinationCountries: ['JP'],
      interestTags: ['food & drink'], pace: 'fast', travellers: 'solo',
    }).trip;
    const tripBDto = tripService.createTrip(userId, {
      title: 'Scenario1 B', startDate: '2026-06-01', endDate: '2026-06-05',
      destinations: ['Scenario1City'], destinationCountries: ['JP'],
      interestTags: [], pace: 'relaxed', travellers: 'family',
    }).trip;
    // req.trip in production is the RAW SQL row (set by requireTripAccess),
    // not tripService's camelCase DTO — re-fetch raw rows so interest_tags
    // (snake_case, JSON-string column) is actually readable by the route,
    // matching real middleware behavior exactly.
    const tripA = getDb().prepare('SELECT * FROM trips WHERE id = ?').get(tripADto.id);
    const tripB = getDb().prepare('SELECT * FROM trips WHERE id = ?').get(tripBDto.id);

    const { events: eventsA, error: errorA } = await callDiscoverAsTrip(tripA, { destination: 'Scenario1City' });
    const { events: eventsB, error: errorB } = await callDiscoverAsTrip(tripB, { destination: 'Scenario1City' });

    expect(errorA).toBeUndefined();
    expect(errorB).toBeUndefined();

    const categoryEventsA = eventsA.filter((e) => e.type === 'category');
    const categoryEventsB = eventsB.filter((e) => e.type === 'category');

    const categoryOrderA = categoryEventsA.map((e) => e.category);
    const categoryOrderB = categoryEventsB.map((e) => e.category);

    // Profile A: solo, fast pace, interested in food & drink -> 'food' is
    // interest-mapped and moves up right after essentials; nightlife has no
    // reason to move since travellers isn't 'family'.
    expect(categoryOrderA).toEqual(['essentials', 'food', 'architecture', 'culture', 'hidden_gems', 'nature', 'nightlife', 'wellness']);
    // Profile B: family, relaxed pace, no declared interests -> categories
    // stay in their natural (alphabetical) order EXCEPT nightlife, which is
    // demoted all the way to the end because travellers === 'family'.
    expect(categoryOrderB).toEqual(['essentials', 'architecture', 'culture', 'food', 'hidden_gems', 'nature', 'wellness', 'nightlife']);
    expect(categoryOrderA).not.toEqual(categoryOrderB);

    // Item order within 'food' (present in both) must differ: A's fast pace
    // favors the short item, B's relaxed pace favors the long one.
    const foodItemsA = categoryEventsA.find((e) => e.category === 'food').items.map((i) => i.name);
    const foodItemsB = categoryEventsB.find((e) => e.category === 'food').items.map((i) => i.name);
    expect(foodItemsA).toEqual(['Quick Bite', 'Long Feast']);
    expect(foodItemsB).toEqual(['Long Feast', 'Quick Bite']);

    // Fit lines reflect each trip's own honestly-declared prefs.
    const quickBiteA = categoryEventsA.find((e) => e.category === 'food').items.find((i) => i.name === 'Quick Bite');
    const longFeastB = categoryEventsB.find((e) => e.category === 'food').items.find((i) => i.name === 'Long Feast');
    expect(quickBiteA.fitLine).toBe('Matches food · ~1h');
    expect(longFeastB.fitLine).toBe('~4h');

    // Same underlying set of rows for both — only order/fitLines differ.
    const allNamesA = categoryEventsA.flatMap((e) => e.items.map((i) => i.name)).sort();
    const allNamesB = categoryEventsB.flatMap((e) => e.items.map((i) => i.name)).sort();
    expect(new Set(allNamesA)).toEqual(new Set(allNamesB));
    expect(allNamesA).toEqual([
      'Back Alley', 'Culture Spot', 'Essential Spot', 'Garden Walk', 'Long Feast', 'Night Owl', 'Old Hall', 'Quick Bite', 'Spa Retreat',
    ]);
  });

  it('never claims an interest the trip did not declare (fitLine honesty gate)', async () => {
    // A trip that only declared 'history' (maps to 'culture') browsing a
    // destination with a strong food item must never say "Matches food" —
    // even though the item objectively fits the food category.
    const dest = seedDestination({ cityKey: 'honestycity', displayName: 'HonestyCity', lastGeneratedAt: nowSql() });
    seedPlace(dest.id, { category: 'food', name: 'Tempting Ramen Stall', estimatedDuration: '1 hour' });
    seedPlace(dest.id, { category: 'culture', name: 'History Museum', estimatedDuration: '2 hours' });

    const tripDto = tripService.createTrip(userId, {
      title: 'Honesty Trip', startDate: '2026-06-01', endDate: '2026-06-05',
      destinations: ['HonestyCity'], destinationCountries: ['JP'],
      interestTags: ['history'], pace: 'moderate', travellers: 'couple',
    }).trip;
    const trip = getDb().prepare('SELECT * FROM trips WHERE id = ?').get(tripDto.id);

    const { events, error } = await callDiscoverAsTrip(trip, { destination: 'HonestyCity' });
    expect(error).toBeUndefined();

    const foodEvent = events.find((e) => e.type === 'category' && e.category === 'food');
    const ramen = foodEvent.items.find((i) => i.name === 'Tempting Ramen Stall');
    expect(ramen.fitLine).not.toContain('Matches food');
    // Moderate pace is neutral, so no duration claim either. Nothing honest
    // applies -> empty fitLine. (Provenance stopped contributing to this line
    // in the Plan 27 follow-up; trust lives in the Details metadata row.)
    expect(ramen.fitLine).toBe('');

    // The declared interest (history -> culture) DOES get an honest claim.
    const cultureEvent = events.find((e) => e.type === 'category' && e.category === 'culture');
    const museum = cultureEvent.items.find((i) => i.name === 'History Museum');
    expect(museum.fitLine).toBe('Matches culture');
  });
});
