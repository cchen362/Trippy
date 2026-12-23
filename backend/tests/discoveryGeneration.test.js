import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

// --- Mock claude.js before importing the module under test — mirrors
// discovery.test.js's fakes closely enough (real dedupe/scene-type behavior is
// covered separately by discoveryCatalogue.test.js and claude.test.js).
// vi.hoisted is required (not a plain top-level const) because vi.mock
// factories run before this file's own import statements execute.
const { mockDiscoverDestination } = vi.hoisted(() => ({
  mockDiscoverDestination: vi.fn(),
}));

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

// --- Mock the place resolver so the fire-and-forget verification worker
// enqueued after every insert never makes a real network call.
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
import { getOrCreateDestination, getDailyGenerationCount, isCatalogueFresh, listActivePlaces } from '../src/db/discoveryCatalogue.js';
import { __resetDiscoveryVerifyForTests, waitForVerificationDrain } from '../src/services/discoveryVerify.js';
import {
  runCatalogueGeneration,
  getRunningGeneration,
  generationProgress,
  __resetRunningGenerationsForTests,
} from '../src/services/discoveryGeneration.js';

let tmpDir;

const FAKE_CATEGORIES = [
  { category: 'culture', items: [{ name: 'Fushimi Inari', description: 'A mountain shrine famous for its endless vermillion torii gates.' }] },
  { category: 'food', items: [{ name: 'Ramen Alley', description: 'A narrow alley of ramen counters.' }] },
];

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-discovery-generation-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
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
});

function makeDestination(overrides = {}) {
  const db = getDb();
  return getOrCreateDestination(db, {
    cityKey: 'kyoto',
    countryCode: 'JP',
    displayName: 'Kyoto',
    ...overrides,
  });
}

describe('runCatalogueGeneration', () => {
  it('inserts flattened items with the destination\'s current generation_count as batch', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    const db = getDb();
    const destinationRow = makeDestination();
    expect(destinationRow.generation_count).toBe(0);

    const { inserted, insertedIds } = await runCatalogueGeneration(db, {
      destinationRow,
      claudeDestination: 'kyoto, Japan (JP)',
      useExclusions: false,
    });

    expect(inserted).toHaveLength(2);
    expect(insertedIds).toHaveLength(2);
    const rows = db.prepare('SELECT * FROM discovery_places WHERE destination_id = ? ORDER BY id').all(destinationRow.id);
    expect(rows.map((r) => r.name)).toEqual(['Fushimi Inari', 'Ramen Alley']);
    expect(rows.every((r) => r.batch === 0)).toBe(true);
    expect(rows.every((r) => r.category)).toBeTruthy();
    expect(rows.find((r) => r.name === 'Fushimi Inari').category).toBe('culture');
    expect(rows.find((r) => r.name === 'Ramen Alley').category).toBe('food');
  });

  it('uses the batch number from a destination that has already generated before', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    const db = getDb();
    let destinationRow = makeDestination({ cityKey: 'osaka' });
    // Simulate a prior generation having already bumped generation_count.
    db.prepare('UPDATE discovery_destinations SET generation_count = 2 WHERE id = ?').run(destinationRow.id);
    destinationRow = db.prepare('SELECT * FROM discovery_destinations WHERE id = ?').get(destinationRow.id);

    await runCatalogueGeneration(db, {
      destinationRow,
      claudeDestination: 'osaka, Japan (JP)',
      useExclusions: false,
    });

    const rows = db.prepare('SELECT * FROM discovery_places WHERE destination_id = ?').all(destinationRow.id);
    expect(rows.every((r) => r.batch === 2)).toBe(true);
  });

  // Pre-W1 behaviour: fresh inserts were stamped 'unverified' and
  // enforceCategoryCap ranked ALL unverified rows worst-first (brand-new ones
  // included) and archived surplus immediately — a newly generated row could
  // be archived before it was ever checked (F-26-3, the 78-row
  // archived+unverified population this plan repairs). W1.2 fixes the root
  // cause: fresh inserts are now stamped 'pending' (contract: "never
  // checked" vs. terminal 'unverified' = "checked and failed"), and the cap
  // exempts 'pending' rows from archiving entirely until they've had a real
  // verification attempt. With all 50 rows here still pending, none are
  // archived — the cap simply doesn't apply yet, which is the intended fix.
  it('does not archive never-checked (pending) rows even when a category exceeds the cap (W1.2)', async () => {
    const manyItems = Array.from({ length: 50 }, (_, i) => ({ name: `Spot ${i}`, description: 'd' }));
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, onCategory) => {
      const cats = [{ category: 'culture', items: manyItems }];
      cats.forEach((cat) => onCategory(cat));
      return cats;
    });

    const db = getDb();
    const destinationRow = makeDestination({ cityKey: 'nara' });

    await runCatalogueGeneration(db, {
      destinationRow,
      claudeDestination: 'nara, Japan (JP)',
      useExclusions: false,
    });

    const activeCount = db.prepare(
      `SELECT COUNT(*) AS c FROM discovery_places WHERE destination_id = ? AND status = 'active'`,
    ).get(destinationRow.id).c;
    expect(activeCount).toBe(50);
    const archivedCount = db.prepare(
      `SELECT COUNT(*) AS c FROM discovery_places WHERE destination_id = ? AND status = 'archived'`,
    ).get(destinationRow.id).c;
    expect(archivedCount).toBe(0);
  });

  it('enqueues the inserted ids for verification', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    const db = getDb();
    const destinationRow = makeDestination({ cityKey: 'kobe' });

    const { insertedIds } = await runCatalogueGeneration(db, {
      destinationRow,
      claudeDestination: 'kobe, Japan (JP)',
      useExclusions: false,
    });

    await waitForVerificationDrain(destinationRow.id);
    expect(mockResolvePlace).toHaveBeenCalledTimes(insertedIds.length);
  });

  it('updates last_generated_at and bumps generation_count', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    const db = getDb();
    const destinationRow = makeDestination({ cityKey: 'nagoya' });
    expect(destinationRow.last_generated_at).toBeNull();

    await runCatalogueGeneration(db, {
      destinationRow,
      claudeDestination: 'nagoya, Japan (JP)',
      useExclusions: false,
    });

    const updated = db.prepare('SELECT * FROM discovery_destinations WHERE id = ?').get(destinationRow.id);
    expect(updated.last_generated_at).not.toBeNull();
    expect(updated.generation_count).toBe(1);
  });

  it('increments the daily generation counter', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    const db = getDb();
    const destinationRow = makeDestination({ cityKey: 'sendai' });
    expect(getDailyGenerationCount(db, destinationRow.id)).toBe(0);

    await runCatalogueGeneration(db, {
      destinationRow,
      claudeDestination: 'sendai, Japan (JP)',
      useExclusions: false,
    });

    expect(getDailyGenerationCount(db, destinationRow.id)).toBe(1);
  });

  it('passes stored names as exclusions when useExclusions is true', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    const db = getDb();
    const destinationRow = makeDestination({ cityKey: 'fukuoka' });
    db.prepare(`
      INSERT INTO discovery_places (destination_id, category, name, normalized_name, description, provenance, status, batch, generated_at)
      VALUES (?, 'culture', 'Existing Spot', ?, 'd', 'unverified', 'active', 0, datetime('now'))
    `).run(destinationRow.id, normalizeName('Existing Spot'));

    await runCatalogueGeneration(db, {
      destinationRow,
      claudeDestination: 'fukuoka, Japan (JP)',
      useExclusions: true,
    });

    expect(mockDiscoverDestination.mock.calls[0][2]).toEqual(['Existing Spot']);
  });

  it('passes an empty exclusion list when useExclusions is false, even if names are stored', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, onCategory) => {
      FAKE_CATEGORIES.forEach((cat) => onCategory(cat));
      return FAKE_CATEGORIES;
    });

    const db = getDb();
    const destinationRow = makeDestination({ cityKey: 'hiroshima' });
    db.prepare(`
      INSERT INTO discovery_places (destination_id, category, name, normalized_name, description, provenance, status, batch, generated_at)
      VALUES (?, 'culture', 'Existing Spot', ?, 'd', 'unverified', 'active', 0, datetime('now'))
    `).run(destinationRow.id, normalizeName('Existing Spot'));

    await runCatalogueGeneration(db, {
      destinationRow,
      claudeDestination: 'hiroshima, Japan (JP)',
      useExclusions: false,
    });

    expect(mockDiscoverDestination.mock.calls[0][2]).toEqual([]);
  });

  // Pre-W1 behaviour: onCategory was forwarded straight through to
  // discoverDestination, so the callback it received WAS the caller's own
  // function, and it fired with raw, never-persisted Claude items (no
  // id/provenance/batch — F-26-11). Wave 1 (W1.4/Q-26-2) makes insert -> cap
  // -> enqueue run per category BEFORE the caller ever sees it, so (a) the
  // callback discoverDestination actually receives is this module's own
  // internal wrapper, not the caller's onCategory, and (b) the caller's
  // onCategory now receives the PERSISTED row (real DB id, category, name)
  // instead of the raw item. This test asserts the new contract; the old
  // identity-pass-through assertion no longer holds by design.
  it('invokes onCategory once per persisted category with real, already-inserted rows', async () => {
    const onCategory = vi.fn();
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, cb) => {
      FAKE_CATEGORIES.forEach((cat) => cb(cat));
      return FAKE_CATEGORIES;
    });

    const db = getDb();
    const destinationRow = makeDestination({ cityKey: 'sapporo' });

    await runCatalogueGeneration(db, {
      destinationRow,
      claudeDestination: 'sapporo, Japan (JP)',
      useExclusions: false,
      onCategory,
    });

    expect(mockDiscoverDestination.mock.calls[0][3]).not.toBe(onCategory);
    expect(onCategory).toHaveBeenCalledTimes(FAKE_CATEGORIES.length);

    const [firstCall, secondCall] = onCategory.mock.calls.map((args) => args[0]);
    expect(firstCall.category).toBe('culture');
    expect(firstCall.inserted).toHaveLength(1);
    expect(firstCall.inserted[0]).toMatchObject({ name: 'Fushimi Inari', category: 'culture' });
    expect(typeof firstCall.inserted[0].id).toBe('number');
    expect(secondCall.category).toBe('food');
    expect(secondCall.inserted[0]).toMatchObject({ name: 'Ramen Alley', category: 'food' });
  });

  // W1.4 acceptance requirement: prove the mid-generation-throw trade-off is
  // safe. claude.js's discoverDestination() can throw AFTER some categories
  // have already reached onCategory (a truncated or refused generation, D-30-3)
  // — with per-category persistence, those categories are already written to
  // the DB when the throw propagates, unlike the pre-W1 behaviour where
  // nothing was inserted until the whole generation succeeded. That's fine as
  // long as the catalogue is never marked "fresh" by a throw: freshness and
  // the daily count move only when discoverDestination() resolves.
  it('persists categories completed before a mid-generation throw, without marking the catalogue fresh', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, cb) => {
      cb(FAKE_CATEGORIES[0]); // 'culture' completes and is persisted...
      throw new Error('[discover] generation truncated for destination=partialcity: stop_reason=max_tokens, 1 categories with items (1 items), 0 lines dropped as unparseable');
    });

    const db = getDb();
    const destinationRow = makeDestination({ cityKey: 'partialcity' });

    await expect(runCatalogueGeneration(db, {
      destinationRow,
      claudeDestination: 'partialcity, Japan (JP)',
      useExclusions: false,
    })).rejects.toThrow(/generation truncated/);

    const rows = db.prepare('SELECT * FROM discovery_places WHERE destination_id = ?').all(destinationRow.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Fushimi Inari');
    expect(rows[0].status).toBe('active');

    const updated = db.prepare('SELECT * FROM discovery_destinations WHERE id = ?').get(destinationRow.id);
    expect(updated.last_generated_at).toBeNull();
    expect(updated.generation_count).toBe(0);
    expect(getDailyGenerationCount(db, destinationRow.id)).toBe(0);
  });

  // D-36-1: the old 4-category write-time minimum is gone. A generation that returns with a
  // usable item is stamped and counted like any other; completeness is judged at read time.
  it('stamps and counts a short but successful generation, which stays non-fresh because categories are missing', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, cb) => {
      cb(FAKE_CATEGORIES[0]);
      return [FAKE_CATEGORIES[0]];
    });

    const db = getDb();
    const destinationRow = makeDestination({ cityKey: 'shortcity' });

    await runCatalogueGeneration(db, {
      destinationRow,
      claudeDestination: 'shortcity, Japan (JP)',
      useExclusions: false,
    });

    const updated = db.prepare('SELECT * FROM discovery_destinations WHERE id = ?').get(destinationRow.id);
    expect(updated.last_generated_at).not.toBeNull();
    expect(updated.generation_count).toBe(1);
    expect(getDailyGenerationCount(db, destinationRow.id)).toBe(1);
    expect(isCatalogueFresh(updated, listActivePlaces(db, destinationRow.id))).toBe(false);
  });

  it('defaults onCategory to a no-op when omitted, without throwing', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, cb) => {
      // Exercise the callback to prove the default no-op tolerates being called.
      FAKE_CATEGORIES.forEach((cat) => cb(cat));
      return FAKE_CATEGORIES;
    });

    const db = getDb();
    const destinationRow = makeDestination({ cityKey: 'yokohama' });

    await expect(runCatalogueGeneration(db, {
      destinationRow,
      claudeDestination: 'yokohama, Japan (JP)',
      useExclusions: false,
    })).resolves.toBeDefined();
  });
});

// D-33-1: one generation per destination, joinable through the registry.
describe('running-generation registry (D-33-1)', () => {
  // A controllable generation: discoverDestination parks until release() is called.
  function parkedGeneration() {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    return { gate, release };
  }

  function startRun(cityKey, overrides = {}) {
    const db = getDb();
    const destinationRow = makeDestination({ cityKey });
    const run = runCatalogueGeneration(db, {
      destinationRow,
      claudeDestination: 'x',
      useExclusions: false,
      ...overrides,
    });
    return { db, destinationRow, run };
  }

  function parkAndEmit(park) {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, cb) => {
      await park.gate;
      FAKE_CATEGORIES.forEach((cat) => cb(cat));
      return FAKE_CATEGORIES;
    });
  }

  it('is null when nothing runs, registers synchronously at start, and clears on success', async () => {
    const park = parkedGeneration();
    parkAndEmit(park);

    const destinationRow = makeDestination({ cityKey: 'registryok' });
    expect(getRunningGeneration(destinationRow.id)).toBeNull();

    const run = runCatalogueGeneration(getDb(), { destinationRow, claudeDestination: 'x', useExclusions: false });
    // No await between the call and this check: registration is synchronous.
    expect(getRunningGeneration(destinationRow.id)).not.toBeNull();
    // Another destination is unaffected.
    expect(getRunningGeneration(destinationRow.id + 999)).toBeNull();

    park.release();
    await run;
    expect(getRunningGeneration(destinationRow.id)).toBeNull();
  });

  it('clears the entry after a failed generation, and settled resolves { ok:false, error } without rejecting', async () => {
    const park = parkedGeneration();
    mockDiscoverDestination.mockImplementation(async () => {
      await park.gate;
      throw new Error('model unavailable');
    });

    const { destinationRow, run } = startRun('registryfail');
    const running = getRunningGeneration(destinationRow.id);
    const runOutcome = run.catch((err) => err);

    park.release();
    const outcome = await running.settled;
    expect(outcome.ok).toBe(false);
    expect(outcome.error.message).toBe('model unavailable');
    expect((await runOutcome).message).toBe('model unavailable');
    expect(getRunningGeneration(destinationRow.id)).toBeNull();
  });

  it('clears the entry when the generation throws before reaching the model', async () => {
    const db = getDb();
    const destinationRow = makeDestination({ cityKey: 'registrysyncthrow' });
    // useExclusions reads the catalogue synchronously; a broken handle makes that throw.
    const brokenDb = { prepare() { throw new Error('db exploded'); } };
    await expect(
      runCatalogueGeneration(brokenDb, { destinationRow, claudeDestination: 'x', useExclusions: true }),
    ).rejects.toThrow('db exploded');
    expect(getRunningGeneration(destinationRow.id)).toBeNull();
    expect(getDailyGenerationCount(db, destinationRow.id)).toBe(0);
  });

  it('settled resolves { ok:true } when the generation finishes', async () => {
    const park = parkedGeneration();
    parkAndEmit(park);

    const { destinationRow, run } = startRun('registrysettled');
    const running = getRunningGeneration(destinationRow.id);
    park.release();
    await expect(running.settled).resolves.toEqual({ ok: true });
    await run;
  });

  it('throws when a second generation starts for the same destination, and leaves the first intact', async () => {
    const park = parkedGeneration();
    parkAndEmit(park);

    const { db, destinationRow, run: first } = startRun('registrydouble');

    await expect(
      runCatalogueGeneration(db, { destinationRow, claudeDestination: 'x', useExclusions: false }),
    ).rejects.toThrow(/already running/);
    // The rejected second call must not have cleared the first one's entry.
    expect(getRunningGeneration(destinationRow.id)).not.toBeNull();

    park.release();
    await first;
    expect(mockDiscoverDestination).toHaveBeenCalledOnce();
    expect(getRunningGeneration(destinationRow.id)).toBeNull();
    expect(getDailyGenerationCount(db, destinationRow.id)).toBe(1);
  });

  it('allows a new generation once the previous one has finished', async () => {
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, cb) => {
      cb(FAKE_CATEGORIES[0]);
      return FAKE_CATEGORIES;
    });
    const { db, destinationRow, run } = startRun('registryagain');
    await run;
    await expect(
      runCatalogueGeneration(db, { destinationRow, claudeDestination: 'x', useExclusions: true }),
    ).resolves.toBeDefined();
  });

  it('listeners receive each persisted category (real rows), after the leader\'s own onCategory', async () => {
    const park = parkedGeneration();
    parkAndEmit(park);
    const order = [];

    const { destinationRow, run } = startRun('registrylisten', {
      onCategory: ({ category }) => order.push(`leader:${category}`),
    });
    const received = [];
    getRunningGeneration(destinationRow.id).subscribe((event) => {
      order.push(`listener:${event.category}`);
      received.push(event);
    });
    park.release();
    await run;

    expect(order).toEqual(['leader:culture', 'listener:culture', 'leader:food', 'listener:food']);
    expect(received).toHaveLength(2);
    expect(received[0].inserted[0]).toMatchObject({ name: 'Fushimi Inari', category: 'culture' });
    expect(typeof received[0].inserted[0].id).toBe('number');
    expect(received[1].inserted[0]).toMatchObject({ name: 'Ramen Alley', category: 'food' });
  });

  it('a throwing listener is logged and unsubscribed while the leader completes and other listeners keep hearing', async () => {
    const park = parkedGeneration();
    parkAndEmit(park);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { db, destinationRow, run } = startRun('registrythrow');
    const running = getRunningGeneration(destinationRow.id);
    const bad = vi.fn(() => { throw new Error('socket gone'); });
    const good = vi.fn();
    running.subscribe(bad);
    running.subscribe(good);
    park.release();

    const result = await run;
    const calls = [...errorSpy.mock.calls];
    errorSpy.mockRestore();

    expect(result.inserted).toHaveLength(2);
    // Unsubscribed after its first failure: it only ever heard 'culture'.
    expect(bad).toHaveBeenCalledTimes(1);
    expect(good).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toContain('listener failed');
    expect(calls[0].slice(1, 4)).toEqual([destinationRow.id, 'culture', 'socket gone']);
    const updated = db.prepare('SELECT * FROM discovery_destinations WHERE id = ?').get(destinationRow.id);
    expect(updated.generation_count).toBe(1);
    expect(getDailyGenerationCount(db, destinationRow.id)).toBe(1);
  });

  it('an unsubscribed listener stops hearing categories', async () => {
    const park = parkedGeneration();
    parkAndEmit(park);
    const { destinationRow, run } = startRun('registryunsub');
    const listener = vi.fn();
    const unsubscribe = getRunningGeneration(destinationRow.id).subscribe(listener);
    unsubscribe();
    park.release();
    await run;
    expect(listener).not.toHaveBeenCalled();
  });

  it('a leader onCategory that throws still propagates and settles { ok:false }', async () => {
    const park = parkedGeneration();
    parkAndEmit(park);
    const { destinationRow, run } = startRun('registryleaderthrow', {
      onCategory: () => { throw new Error('leader boom'); },
    });
    const running = getRunningGeneration(destinationRow.id);
    const runOutcome = run.catch((err) => err);
    park.release();
    expect((await running.settled).ok).toBe(false);
    expect((await runOutcome).message).toBe('leader boom');
    expect(getRunningGeneration(destinationRow.id)).toBeNull();
  });
});

describe('generationProgress (D-35-2)', () => {
  const ALL = ['essentials', 'culture', 'food', 'nature', 'nightlife', 'hidden_gems', 'architecture', 'wellness'];

  it('nothing delivered: zero done, essentials next', () => {
    expect(generationProgress([], true)).toEqual({ categoriesDone: 0, writing: 'essentials', first: true });
  });

  it('follows the prompt order from the last delivered category', () => {
    expect(generationProgress(['essentials'], true)).toMatchObject({ categoriesDone: 1, writing: 'culture' });
  });

  it('a skipped category does not shift what is being written', () => {
    expect(generationProgress(['essentials', 'food'], true)).toMatchObject({ categoriesDone: 2, writing: 'nature' });
  });

  it('writing is null once the last category is delivered', () => {
    expect(generationProgress(ALL, true)).toMatchObject({ categoriesDone: 8, writing: null });
  });

  it('a duplicate delivery counts once', () => {
    expect(generationProgress(['essentials', 'culture', 'culture'], true)).toMatchObject({ categoriesDone: 2, writing: 'food' });
  });

  it('passes the first flag through', () => {
    expect(generationProgress([], false).first).toBe(false);
  });
});

describe('running-generation progress (D-35-2)', () => {
  it('progress() advances as categories are delivered, and first is true for a first generation', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const readings = [];
    const destinationRow = makeDestination({ cityKey: 'progressfirst' });
    mockDiscoverDestination.mockImplementation(async (_actor, dest, exclusions, cb) => {
      await gate;
      cb({ category: 'essentials', items: [{ name: 'Kyoto Station', description: 'The hub.' }] });
      cb({ category: 'food', items: [{ name: 'Ramen Alley', description: 'A narrow alley of ramen counters.' }] });
      return [];
    });
    const run = runCatalogueGeneration(getDb(), {
      destinationRow,
      claudeDestination: 'x',
      useExclusions: false,
      onCategory: () => readings.push(getRunningGeneration(destinationRow.id).progress()),
    });
    expect(getRunningGeneration(destinationRow.id).progress()).toEqual({ categoriesDone: 0, writing: 'essentials', first: true });
    release();
    await run;

    // The count is already advanced when the leader's own onCategory runs.
    expect(readings).toEqual([
      { categoriesDone: 1, writing: 'culture', first: true },
      { categoriesDone: 2, writing: 'nature', first: true },
    ]);
  });

  it('first is false for a merge generation (useExclusions)', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const destinationRow = makeDestination({ cityKey: 'progressmerge' });
    mockDiscoverDestination.mockImplementation(async () => {
      await gate;
      return [];
    });
    const run = runCatalogueGeneration(getDb(), { destinationRow, claudeDestination: 'x', useExclusions: true });
    expect(getRunningGeneration(destinationRow.id).progress()).toEqual({ categoriesDone: 0, writing: 'essentials', first: false });
    release();
    await run;
  });
});
