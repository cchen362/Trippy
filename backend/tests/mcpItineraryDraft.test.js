// Plan 39 W2: prepare_itinerary_draft and the itinerary branch of apply_draft / get_apply_status,
// exercised against a temp SQLite DB with only external I/O mocked (geocoder, Unsplash, the model).
// Validation, resolve, write, fingerprints and the transaction all run for real.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';

const RESOLVED = {
  lat: 34.7, lng: 135.5, resolvedName: 'Resolved Place', resolvedAddress: 'Some Address',
  coordinateSystem: 'wgs84', coordinateSource: 'nominatim', locationStatus: 'resolved',
  confidence: 0.9, providerId: 'osm:1', countryCode: 'JP',
};
const UNRESOLVED = {
  lat: null, lng: null, resolvedName: null, resolvedAddress: null, coordinateSystem: 'unknown',
  coordinateSource: null, locationStatus: 'unresolved', confidence: 0, providerId: null, countryCode: null,
};

vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn(),
}));
vi.mock('../src/services/unsplash.js', () => ({
  selectPhoto: vi.fn().mockResolvedValue(null),
  trackDownload: vi.fn(),
}));
vi.mock('../src/services/claude.js', async (importOriginal) => ({
  ...(await importOriginal()),
  generatePhotoDescriptor: vi.fn().mockResolvedValue(null),
}));

import { resolvePlace } from '../src/services/placeResolver.js';
import { selectPhoto, trackDownload } from '../src/services/unsplash.js';
import { generatePhotoDescriptor } from '../src/services/claude.js';
import * as authService from '../src/services/auth.js';
import { createTrip } from '../src/services/trips.js';
import { updateStop, reorderStops } from '../src/services/stops.js';
import { createToken } from '../src/services/integrationTokens.js';
import { createTrippyMcpServer } from '../src/services/mcp/server.js';
import { applyDraft } from '../src/services/mcp/apply.js';
import { createDraft, getDraftForUser } from '../src/services/mcp/drafts.js';
import {
  prepareItineraryDraft,
  computeItineraryFingerprint,
} from '../src/services/mcp/itineraryDraft.js';
import { MCP_RULES, stripNullOptionals } from '../src/services/itineraryOps.js';

const APP_URL = 'http://localhost:5174';
const PUBLIC_URL = 'http://localhost:3002/mcp';

let tmpDir;
let owner;
let tokenRecord;
let trip;
let otherTrip;
let d1;
let d2;
let d3;
let otherDay;
let S;
let verifiedPlace;
let unverifiedPlace;
const openClients = [];

function seedStop(dayId, title, sortOrder, extra = {}) {
  return getDb().prepare(`
    INSERT INTO stops (day_id, title, type, sort_order, note, booking_id, time)
    VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id
  `).get(dayId, title, extra.type ?? 'experience', sortOrder, extra.note ?? null, extra.bookingId ?? null, extra.time ?? null).id;
}

function titlesOf(dayId) {
  return getDb().prepare('SELECT title FROM stops WHERE day_id = ? ORDER BY sort_order ASC, created_at ASC').all(dayId).map((r) => r.title);
}

function stopTable() {
  return JSON.stringify(getDb().prepare('SELECT * FROM stops ORDER BY id').all());
}

function resolverQueries() {
  return resolvePlace.mock.calls.map((call) => call[0].queryText);
}

async function connect() {
  const authInfo = { token: 'test', clientId: tokenRecord.id, scopes: ['trips:read', 'trips:write', 'documents:write'], extra: { userId: owner.id, tokenId: tokenRecord.id } };
  const logLines = [];
  const server = createTrippyMcpServer({ authInfo, appUrl: APP_URL, publicUrl: PUBLIC_URL, logSink: (line) => logLines.push(line) });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'itinerary-client', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  openClients.push({ client, server });
  return { client, logLines };
}

function expectMirrored(result) {
  expect(result.content).toHaveLength(2);
  expect(JSON.parse(result.content[1].text)).toEqual(result.structuredContent);
}

const add = (dayId, title, extra = {}, stop = {}) => ({ action: 'add_stop', dayId, stop: { title, type: 'experience', ...stop }, ...extra });

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-mcp-itinerary-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  owner = authService.setup('itin-owner', 'password123', 'Itin Owner').user;
  tokenRecord = createToken(owner.id, { name: 'itin', scopes: ['trips:read', 'trips:write', 'documents:write'] }).record;

  resolvePlace.mockReset();
  resolvePlace.mockImplementation(async ({ queryText }) => (/nowhere/i.test(queryText) ? { ...UNRESOLVED } : { ...RESOLVED }));
  selectPhoto.mockClear();
  trackDownload.mockClear();
  generatePhotoDescriptor.mockClear();

  const db = getDb();
  trip = createTrip(owner.id, {
    title: 'Osaka Itinerary', startDate: '2099-11-01', endDate: '2099-11-03',
    destinations: [{ city: 'Osaka', countryCode: 'JP' }],
  }).trip;
  otherTrip = createTrip(owner.id, {
    title: 'Elsewhere', startDate: '2099-12-01', endDate: '2099-12-01',
    destinations: [{ city: 'Osaka', countryCode: 'JP' }],
  }).trip;
  [d1, d2, d3] = db.prepare('SELECT id FROM days WHERE trip_id = ? ORDER BY date').all(trip.id).map((r) => r.id);
  otherDay = db.prepare('SELECT id FROM days WHERE trip_id = ?').get(otherTrip.id).id;

  const bookingId = db.prepare("INSERT INTO bookings (trip_id, type, title) VALUES (?, 'hotel', 'Hotel') RETURNING id").get(trip.id).id;
  S = {
    alpha: seedStop(d1, 'Alpha', 1, { note: 'a note' }),
    beta: seedStop(d1, 'Beta', 2),
    hotel: seedStop(d1, 'Hotel stop', 3, { bookingId, type: 'booked' }),
    gamma: seedStop(d1, 'Gamma', 4),
    delta: seedStop(d2, 'Delta', 1),
    foreign: seedStop(otherDay, 'Foreign', 1),
  };

  const destinationId = db.prepare(`
    INSERT INTO discovery_destinations (city_key, country_code, display_name, last_generated_at, generation_count)
    VALUES ('osaka', 'JP', 'Osaka', datetime('now'), 1) RETURNING id
  `).get().id;
  const seedPlace = (name, provenance, lat, lng) => db.prepare(`
    INSERT INTO discovery_places (
      destination_id, category, name, normalized_name, aliases_json, description, estimated_duration,
      provenance, status, batch, generated_at, lat, lng, provider_place_id, photo_query, scene_type
    ) VALUES (?, 'essentials', ?, ?, '[]', 'd', '~2h', ?, 'active', 0, datetime('now'), ?, ?, ?, 'castle', 'landmark')
    RETURNING *
  `).get(destinationId, name, name.toLowerCase(), provenance, lat, lng, provenance === 'verified' ? 'places/xyz' : null);
  verifiedPlace = seedPlace('Osaka Castle', 'verified', 34.687, 135.525);
  unverifiedPlace = seedPlace('Hidden Alley Bar', 'unverified', null, null);
});

afterEach(async () => {
  for (const { client, server } of openClients.splice(0)) {
    await client.close();
    await server.close();
  }
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

async function prepareVia(client, operations, key = 'k1', extra = {}) {
  const result = await client.callTool({ name: 'prepare_itinerary_draft', arguments: { idempotencyKey: key, tripId: trip.id, operations, ...extra } });
  return result;
}

function prepareDirect(operations, key = 'direct-1', options = {}) {
  return prepareItineraryDraft({ userId: owner.id, tokenId: tokenRecord.id, idempotencyKey: key, tripId: trip.id, operations, ...options });
}

describe('tools/list publishes the limits (D-39-6)', () => {
  it('shows maxLength on note and maxItems on operations, from MCP_RULES.limits', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'prepare_itinerary_draft');
    expect(tool).toBeTruthy();
    const item = tool.inputSchema.properties.operations.items;
    expect(tool.inputSchema.properties.operations.maxItems).toBe(60);
    expect(item.properties.stop.properties.note.maxLength).toBe(4000);
    expect(item.properties.fields.properties.note.maxLength).toBe(4000);
    expect(item.properties.stop.properties.title.maxLength).toBe(200);
    expect(item.properties.stop.properties.duration.maxLength).toBe(60);
    expect(item.properties.stop.properties.locationQuery.maxLength).toBe(200);
    expect(item.properties.stop.properties.photoQuery.maxLength).toBe(120);
    expect(item.properties.ref.maxLength).toBe(64);
    expect(item.properties.order.maxItems).toBe(100);
    expect(item.properties.action.enum).toEqual(['add_stop', 'remove_stop', 'move_stop', 'update_stop', 'order_day']);
    expect(item.properties.stop.properties.type.enum).toEqual(expect.arrayContaining(['experience', 'food', 'explore']));
    expect(item.properties.stop.properties.type.enum).not.toContain('transit');
    expect(tool.description).toMatch(/4,000/);
    expect(tool.description).toMatch(/60 operations/);
  });
});

describe('limits are reported in one pass with actual lengths (D-39-6)', () => {
  it('names every violation, keeps code-point counting, and writes only the blocked draft row', async () => {
    const { client } = await connect();
    const operations = [
      add(d3, 'T'.repeat(201), {}, { note: 'n'.repeat(4001), duration: 'd'.repeat(61), locationQuery: 'q'.repeat(201), photoQuery: 'p'.repeat(121) }),
      { action: 'update_stop', stopId: S.beta, fields: { note: 'x'.repeat(4001) } },
      { action: 'order_day', dayId: d3, order: Array.from({ length: 101 }, (_, i) => ({ ref: `r${i}` })) },
      ...Array.from({ length: 58 }, (_, i) => add(d3, `Filler ${i}`)),
    ];
    expect(operations).toHaveLength(61);
    const before = stopTable();
    const result = await prepareVia(client, operations, 'limits-1');
    expect(result.isError).toBeFalsy();
    expectMirrored(result);
    const preview = result.structuredContent;
    expect(preview.applyAllowed).toBe(false);
    const messages = preview.issues.map((i) => i.message);
    expect(messages).toContain('Operation 1 (add_stop) stop.title is 201 characters; the limit is 200.');
    expect(messages).toContain('Operation 1 (add_stop) stop.note is 4,001 characters; the limit is 4,000.');
    expect(messages).toContain('Operation 1 (add_stop) stop.duration is 61 characters; the limit is 60.');
    expect(messages).toContain('Operation 1 (add_stop) stop.locationQuery is 201 characters; the limit is 200.');
    expect(messages).toContain('Operation 1 (add_stop) stop.photoQuery is 121 characters; the limit is 120.');
    expect(messages).toContain('Operation 2 (update_stop) fields.note is 4,001 characters; the limit is 4,000.');
    expect(messages).toContain('Operation 3 (order_day) order lists 101 entries; the limit is 100.');
    expect(messages).toContain('The draft has 61 operations; the limit is 60.');
    expect(preview.issues.find((i) => i.message.includes('stop.note')).field).toBe('operations[0].stop.note');
    expect(preview.issues.every((i) => i.severity === 'blocker')).toBe(true);
    expect(preview.summary).toContain('Operation 1 (add_stop) stop.note is ');
    expect(preview.summary).toContain('4,001 characters');
    expect(preview.pins).toEqual([]);
    expect(resolvePlace).not.toHaveBeenCalled();
    expect(stopTable()).toBe(before);
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM mcp_drafts').get().n).toBe(1);
  });

  it('counts code points, so 4,000 emoji are within the limit and 4,001 are not', async () => {
    const { client } = await connect();
    const ok = await prepareVia(client, [add(d3, 'Fine', {}, { note: '😀'.repeat(4000) })], 'emoji-ok');
    expect(ok.structuredContent.issues.filter((i) => i.code === 'too_long')).toEqual([]);
    const over = await prepareVia(client, [add(d3, 'Over', {}, { note: '😀'.repeat(4001) })], 'emoji-over');
    expect(over.structuredContent.issues.map((i) => i.message)).toContain('Operation 1 (add_stop) stop.note is 4,001 characters; the limit is 4,000.');
  });

  it('refuses an over-long idempotencyKey with its length', async () => {
    const { client } = await connect();
    const result = await prepareVia(client, [add(d3, 'X')], 'k'.repeat(201));
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('201 characters; the limit is 200');
  });
});

describe('every action in one batch', () => {
  it('previews, applies and leaves exactly the requested trip', async () => {
    const { client } = await connect();
    const operations = [
      { action: 'remove_stop', stopId: S.gamma },
      { action: 'update_stop', stopId: S.alpha, fields: { note: 'new note', locationQuery: 'Alpha Castle' } },
      { action: 'move_stop', stopId: S.delta, toDayId: d1 },
      add(d1, 'Added One', { ref: 'a1' }, { type: 'food', note: 'x', duration: '1h' }),
      add(d1, 'Catalogue Verified', { ref: 'a2', placeId: verifiedPlace.id }),
      add(d1, 'Catalogue Unverified', { ref: 'a3', placeId: unverifiedPlace.id }),
      add(d3, 'Early Riser', { ref: 'a4', position: 0 }),
      { action: 'order_day', dayId: d1, order: [S.hotel, { ref: 'a1' }, S.alpha, { ref: 'a2' }, S.delta, { ref: 'a3' }, S.beta] },
    ];
    const prepared = await prepareVia(client, operations, 'batch-1');
    expectMirrored(prepared);
    const preview = prepared.structuredContent;
    expect(prepared.isError).toBeFalsy();
    expect(preview.issues.filter((i) => i.severity === 'blocker')).toEqual([]);
    expect(preview.applyAllowed).toBe(true);
    expect(preview.kind).toBe('itinerary');
    expect(preview.draftStatus).toBe('pending');
    const byTitle = Object.fromEntries(preview.pins.map((p) => [p.title, p]));
    expect(byTitle['Catalogue Verified']).toMatchObject({ pin: 'pinned', lookup: 'catalogue', action: 'add_stop', ref: 'a2' });
    expect(byTitle['Catalogue Unverified']).toMatchObject({ pin: 'pinned', lookup: 'resolver' });
    expect(byTitle['Added One']).toMatchObject({ pin: 'pinned', lookup: 'resolver' });
    expect(byTitle.Alpha).toMatchObject({ action: 'update_stop', stopId: S.alpha, lookup: 'resolver' });
    // The verified catalogue place needs no provider request; everything else is looked up by name.
    expect(resolverQueries()).not.toContain('Osaka Castle');
    expect(resolverQueries()).toEqual(expect.arrayContaining(['Added One', 'Hidden Alley Bar', 'Alpha Castle', 'Early Riser']));
    expect(preview.summary).toContain('Removes "Gamma".');
    expect(preview.summary).toContain('"Catalogue Verified" (pinned)');
    expect(preview.summary).toContain('Moves "Delta" to ');
    expect(preview.summary).toContain('Sets the order of Sun 1 Nov.');
    expect(preview.lossWarnings.map((w) => w.stopId)).toEqual([S.alpha]);
    expect(preview.issues.map((i) => i.code)).toContain('loss_warning');
    expect(preview.counts).toMatchObject({ added: 4, updated: 1, moved: 1, removed: 1, ordered: 1, pinned: 5, noPin: 0 });

    const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: preview.draftId } });
    expect(applied.isError).toBeFalsy();
    expectMirrored(applied);
    const result = applied.structuredContent;
    expect(result).toMatchObject({ status: 'applied', kind: 'itinerary', tripId: trip.id });
    expect(result.removedStopIds).toEqual([S.gamma]);
    expect(result.movedStopIds).toEqual([S.delta]);
    expect(result.updatedStopIds).toEqual([S.alpha]);
    expect(result.orderedDayIds).toEqual([d1]);
    expect(result.created.map((c) => [c.ref, c.title, c.pinned])).toEqual([
      ['a1', 'Added One', true], ['a2', 'Catalogue Verified', true], ['a3', 'Catalogue Unverified', true], ['a4', 'Early Riser', true],
    ]);
    expect(result.tripUrl).toBe(`${APP_URL}/trips/${trip.id}`);
    expect(result.planUrl).toBe(`${APP_URL}/trips/${trip.id}/plan`);
    expect(applied.content[0].text).toMatch(/^4 stops added, 1 stop removed, 1 stop changed, 1 stop moved, the order of 1 day set\. Every new stop has a pin\.$/);

    expect(titlesOf(d1)).toEqual(['Hotel stop', 'Added One', 'Alpha', 'Catalogue Verified', 'Delta', 'Catalogue Unverified', 'Beta']);
    expect(titlesOf(d2)).toEqual([]);
    expect(titlesOf(d3)).toEqual(['Early Riser']);
    const alpha = getDb().prepare('SELECT * FROM stops WHERE id = ?').get(S.alpha);
    expect(alpha.note).toBe('new note');
    expect(alpha.location_query).toBe('Alpha Castle');
    expect(getDb().prepare('SELECT booking_id FROM stops WHERE id = ?').get(S.hotel).booking_id).not.toBeNull();
    const verified = getDb().prepare('SELECT * FROM stops WHERE title = ?').get('Catalogue Verified');
    expect(verified).toMatchObject({ lat: 34.687, lng: 135.525, provider_id: 'places/xyz' });
    expect(getDb().prepare('SELECT status, applied_at FROM mcp_drafts WHERE id = ?').get(preview.draftId).status).toBe('applied');
    expect(generatePhotoDescriptor).not.toHaveBeenCalled();
  });
});

describe('loss warnings name only what an MCP operation can lose', () => {
  it('warns on removing a noted stop and on replacing its note, never on a time-only edit or an unchanged note', async () => {
    const noted = (title, sortOrder) => seedStop(d2, title, sortOrder, { note: 'keep me' });
    const ids = { timed: noted('Timed', 2), same: noted('Same', 3), replaced: noted('Replaced', 4), removed: noted('Removed', 5) };
    const preview = await prepareDirect([
      { action: 'update_stop', stopId: ids.timed, fields: { time: '09:30' } },
      { action: 'update_stop', stopId: ids.same, fields: { note: 'keep me', title: 'Same again' } },
      { action: 'update_stop', stopId: ids.replaced, fields: { note: 'a different note' } },
      { action: 'remove_stop', stopId: ids.removed },
    ], 'loss-1');
    expect(preview.lossWarnings.map((w) => [w.stopId, w.action, w.losses])).toEqual([
      [ids.replaced, 'update_stop', ['note']],
      [ids.removed, 'remove_stop', ['note']],
    ]);
    const messages = preview.issues.filter((i) => i.code === 'loss_warning').map((i) => i.message);
    expect(messages).toEqual([
      'Updating "Replaced" replaces its existing note.',
      'Removing "Removed" deletes its note.',
    ]);
    expect(preview.issues.find((i) => i.code === 'loss_warning').field).toBe('operations[2]');
    // An issue message ends the summary with its own period; the summary adds no second one.
    expect(preview.summary).toMatch(/deletes its note\.$/);
    expect(preview.summary).not.toMatch(/\.\.$/);
  });
});

describe('refusals', () => {
  async function blockedCodes(operations, key) {
    const preview = await prepareDirect(operations, key);
    expect(preview.applyAllowed).toBe(false);
    return preview.issues.filter((i) => i.severity === 'blocker').map((i) => i.code);
  }

  it('refuses every kind of bad operation, and runs no lookup for a draft that cannot apply', async () => {
    const cases = [
      ['update on a booking-linked stop', [{ action: 'update_stop', stopId: S.hotel, fields: { note: 'n' } }], 'booking_linked'],
      ['remove of a booking-linked stop', [{ action: 'remove_stop', stopId: S.hotel }], 'booking_linked'],
      ['move of a booking-linked stop', [{ action: 'move_stop', stopId: S.hotel, toDayId: d2 }], 'booking_linked'],
      ['a stop of another trip', [{ action: 'remove_stop', stopId: S.foreign }], 'stop_not_in_trip'],
      ['a day of another trip', [add(otherDay, 'Nope')], 'day_not_in_trip'],
      ['two operations on one stop', [{ action: 'remove_stop', stopId: S.beta }, { action: 'update_stop', stopId: S.beta, fields: { note: 'n' } }], 'duplicate_stop_operation'],
      ['an order_day that omits a stop', [{ action: 'order_day', dayId: d2, order: [] }], 'order_omits_stop'],
      ['an order_day that repeats a stop', [{ action: 'order_day', dayId: d2, order: [S.delta, S.delta] }], 'order_repeats_entry'],
      ['an order_day with an unknown entry', [{ action: 'order_day', dayId: d2, order: [S.delta, 'nope'] }], 'order_unknown_stop'],
      ['an unknown operation key', [{ action: 'remove_stop', stopId: S.beta, extra: 1 }], 'unexpected_field'],
      ['the transit stop type', [add(d3, 'Tube ride', {}, { type: 'transit' })], 'invalid_type'],
    ];
    for (const [index, [label, operations, code]] of cases.entries()) {
      expect(await blockedCodes(operations, `refuse-${index}`), label).toContain(code);
    }
    // A blocked batch that also holds a valid add never reaches the resolver.
    const mixed = await prepareDirect([add(d3, 'Valid add'), { action: 'remove_stop', stopId: S.hotel }], 'refuse-mixed');
    expect(mixed.applyAllowed).toBe(false);
    expect(mixed.pins).toEqual([]);
    expect(mixed.summary).toContain('Pins were not checked, because this cannot be applied.');
    expect(resolvePlace).not.toHaveBeenCalled();
  });

  it('refuses an apply of a blocked draft and marks it invalid', async () => {
    const preview = await prepareDirect([{ action: 'remove_stop', stopId: S.hotel }], 'blocked-apply');
    await expect(applyDraft({ userId: owner.id, draftId: preview.draftId })).rejects.toMatchObject({ code: 'apply_refused' });
    expect(getDraftForUser(owner.id, preview.draftId).status).toBe('invalid');
  });

  it('re-judges at apply: a stop linked to a booking after prepare invalidates the draft', async () => {
    const preview = await prepareDirect([{ action: 'update_stop', stopId: S.beta, fields: { note: 'n' } }], 'relinked');
    expect(preview.applyAllowed).toBe(true);
    const bookingId = getDb().prepare("INSERT INTO bookings (trip_id, type, title) VALUES (?, 'other', 'B') RETURNING id").get(trip.id).id;
    getDb().prepare('UPDATE stops SET booking_id = ? WHERE id = ?').run(bookingId, S.beta);
    await expect(applyDraft({ userId: owner.id, draftId: preview.draftId })).rejects.toMatchObject({ code: 'apply_refused' });
    expect(getDraftForUser(owner.id, preview.draftId).status).toBe('invalid');
  });
});

describe('explicit nulls are absent (D-29-3)', () => {
  it('accepts null optionals at operation, stop and fields level', async () => {
    const { client } = await connect();
    const operations = [
      { action: 'add_stop', dayId: d3, ref: null, position: null, placeId: null, stopId: null, fields: null, stop: { title: 'Nulls', type: 'food', time: null, duration: null, note: null, locationQuery: null, lat: null, lng: null, photoQuery: null } },
      { action: 'update_stop', stopId: S.beta, fields: { title: 'Beta 2', time: null, note: null, duration: null, locationQuery: null, type: null } },
    ];
    const result = await prepareVia(client, operations, 'nulls-1');
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent.issues.filter((i) => i.severity === 'blocker')).toEqual([]);
    expect(result.structuredContent.applyAllowed).toBe(true);
  });

  it('stripNullOptionals leaves non-objects for validation to report', () => {
    expect(stripNullOptionals(['x', 3, null])).toEqual(['x', 3, null]);
    expect(stripNullOptionals('nope')).toBe('nope');
  });
});

describe('the preview writes nothing (D-39-16)', () => {
  it('changes no stop, never touches Unsplash or the model, and sends progress notifications', async () => {
    const { client } = await connect();
    const before = stopTable();
    const events = [];
    const operations = [
      add(d3, 'One'),
      add(d3, 'Two'),
      { action: 'update_stop', stopId: S.beta, fields: { note: 'only a note' } },
    ];
    const result = await client.callTool(
      { name: 'prepare_itinerary_draft', arguments: { idempotencyKey: 'preview-1', tripId: trip.id, operations } },
      { onprogress: (event) => events.push(event) },
    );
    expect(result.structuredContent.applyAllowed).toBe(true);
    expect(stopTable()).toBe(before);
    expect(selectPhoto).not.toHaveBeenCalled();
    expect(trackDownload).not.toHaveBeenCalled();
    expect(generatePhotoDescriptor).not.toHaveBeenCalled();
    // Two stops to check: a starting notification, then one per stop. A note-only update is never looked up.
    expect(events.map((e) => e.progress)).toEqual([0, 1, 2]);
    expect(events.every((e) => e.total === 2)).toBe(true);
    expect(resolverQueries()).toEqual(['One', 'Two']);
  });
});

describe('pins (D-39-15, D-39-16)', () => {
  it('reports a stop the lookup cannot place as no_pin, warns, still allows apply, and the apply result names it', async () => {
    const { client } = await connect();
    const prepared = await prepareVia(client, [
      add(d3, 'Hidden Gem', {}, { locationQuery: 'Nowhere Land' }),
      add(d3, 'Easy Place'),
    ], 'nopin-1');
    const preview = prepared.structuredContent;
    expect(preview.pins.map((p) => [p.title, p.pin])).toEqual([['Hidden Gem', 'no_pin'], ['Easy Place', 'pinned']]);
    const warning = preview.issues.find((i) => i.code === 'no_pin');
    expect(warning).toMatchObject({ severity: 'warning', operationIndex: 0 });
    expect(warning.message).toContain('"Hidden Gem"');
    expect(warning.message).toContain('Nowhere Land');
    expect(preview.applyAllowed).toBe(true);
    expect(preview.summary).toContain('"Hidden Gem" (no pin)');
    expect(preview.counts).toMatchObject({ pinned: 1, noPin: 1 });

    const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: preview.draftId } });
    expect(applied.structuredContent.created.map((c) => [c.title, c.pinned])).toEqual([['Hidden Gem', false], ['Easy Place', true]]);
    expect(applied.content[0].text).toContain('Saved with no pin: "Hidden Gem".');
    const row = getDb().prepare('SELECT lat, lng FROM stops WHERE title = ?').get('Hidden Gem');
    expect(row).toEqual({ lat: null, lng: null });
  });

  it('says a user-confirmed pin is kept and runs no lookup for it', async () => {
    getDb().prepare("UPDATE stops SET lat = 1.5, lng = 2.5, location_status = 'user_confirmed', location_query = 'Beta' WHERE id = ?").run(S.beta);
    const preview = await prepareDirect([{ action: 'update_stop', stopId: S.beta, fields: { locationQuery: 'Somewhere Else' } }], 'kept-1');
    expect(preview.pins).toHaveLength(1);
    expect(preview.pins[0]).toMatchObject({ stopId: S.beta, lookup: 'kept_user_pin', pin: 'pinned', locationStatus: 'user_confirmed' });
    expect(resolvePlace).not.toHaveBeenCalled();
  });
});

describe('idempotency', () => {
  it('returns the stored preview for a retried key without running a lookup again', async () => {
    const operations = [add(d3, 'Once')];
    const first = await prepareDirect(operations, 'idem-1');
    const calls = resolvePlace.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    const second = await prepareDirect(operations, 'idem-1');
    expect(resolvePlace.mock.calls.length).toBe(calls);
    expect(second).toMatchObject({ draftId: first.draftId, reused: true, summary: first.summary, applyAllowed: true });
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM mcp_drafts').get().n).toBe(1);
  });

  it('refuses a key that belongs to a draft of another kind, before any lookup', async () => {
    createDraft({
      userId: owner.id, tokenId: tokenRecord.id, idempotencyKey: 'shared-key', kind: 'delete',
      target: {}, bookings: [], issues: [], plannedEffects: {}, source: { kind: 'manual' }, tripId: trip.id, fingerprint: null,
    });
    await expect(prepareDirect([add(d3, 'X')], 'shared-key')).rejects.toMatchObject({ code: 'idempotency_key_in_use' });
    expect(resolvePlace).not.toHaveBeenCalled();

    const { client } = await connect();
    const result = await prepareVia(client, [add(d3, 'X')], 'shared-key');
    expect(result.isError).toBe(true);
    expect(result.structuredContent.error).toBe('idempotency_key_in_use');
    expect(result.content[0].text).toContain('delete draft');
  });

  it('does not reveal a trip the user cannot access', async () => {
    const { client } = await connect();
    const result = await client.callTool({ name: 'prepare_itinerary_draft', arguments: { idempotencyKey: 'missing-trip', tripId: 'nope', operations: [add(d3, 'X')] } });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({ error: 'not_found' });
  });
});

describe('apply', () => {
  it('replays an applied draft as already_applied and writes nothing twice', async () => {
    const { client } = await connect();
    const prepared = await prepareVia(client, [add(d3, 'Only Once')], 'replay-1');
    const draftId = prepared.structuredContent.draftId;
    await client.callTool({ name: 'apply_draft', arguments: { draftId } });
    const rows = stopTable();
    const again = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
    expectMirrored(again);
    expect(again.structuredContent.status).toBe('already_applied');
    expect(again.content[0].text).toMatch(/^This draft was already applied, and nothing was written again\. \d/);
    expect(again.structuredContent.created).toHaveLength(1);
    expect(stopTable()).toBe(rows);
    expect(titlesOf(d3)).toEqual(['Only Once']);
  });

  it('reports an expired draft as expired', async () => {
    const preview = await prepareDirect([add(d3, 'Late')], 'expiry-1');
    getDb().prepare("UPDATE mcp_drafts SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(preview.draftId);
    await expect(applyDraft({ userId: owner.id, draftId: preview.draftId })).rejects.toMatchObject({ code: 'expired' });
    expect(titlesOf(d3)).toEqual([]);
  });

  it('is stale after an in-app note edit of a targeted stop', async () => {
    const preview = await prepareDirect([{ action: 'update_stop', stopId: S.beta, fields: { time: '10:00' } }], 'stale-note');
    await updateStop(owner.id, S.beta, { note: 'edited in the app' });
    await expect(applyDraft({ userId: owner.id, draftId: preview.draftId })).rejects.toMatchObject({ code: 'stale' });
    expect(getDraftForUser(owner.id, preview.draftId).status).toBe('stale');
  });

  it('is stale after an in-app reorder', async () => {
    const preview = await prepareDirect([add(d3, 'Whatever')], 'stale-reorder');
    reorderStops(owner.id, d1, [S.beta, S.alpha, S.hotel, S.gamma]);
    await expect(applyDraft({ userId: owner.id, draftId: preview.draftId })).rejects.toMatchObject({ code: 'stale' });
    expect(getDraftForUser(owner.id, preview.draftId).status).toBe('stale');
  });

  it('is not stale after a note edit of a stop the draft does not touch', async () => {
    const preview = await prepareDirect([{ action: 'update_stop', stopId: S.beta, fields: { note: 'mine' } }], 'not-stale');
    await updateStop(owner.id, S.gamma, { note: 'someone else edited this' });
    const result = await applyDraft({ userId: owner.id, draftId: preview.draftId });
    expect(result.status).toBe('applied');
  });

  it('catches a change made during the resolve phase inside the transaction, writing nothing', async () => {
    const preview = await prepareDirect([
      { action: 'remove_stop', stopId: S.gamma },
      { action: 'update_stop', stopId: S.beta, fields: { note: 'planned' } },
      add(d3, 'Slow Resolve'),
    ], 'stale-resolve');
    resolvePlace.mockImplementation(async () => {
      getDb().prepare("UPDATE stops SET note = 'edited mid-resolve' WHERE id = ?").run(S.beta);
      return { ...RESOLVED };
    });
    await expect(applyDraft({ userId: owner.id, draftId: preview.draftId })).rejects.toMatchObject({ code: 'stale' });
    expect(getDraftForUser(owner.id, preview.draftId).status).toBe('stale');
    expect(getDb().prepare('SELECT note FROM stops WHERE id = ?').get(S.beta).note).toBe('edited mid-resolve');
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM stops WHERE id = ?').get(S.gamma).n).toBe(1);
    expect(titlesOf(d3)).toEqual([]);
  });

  it('rolls everything back when a late write fails, leaving the draft pending', async () => {
    const preview = await prepareDirect([
      { action: 'remove_stop', stopId: S.gamma },
      { action: 'update_stop', stopId: S.alpha, fields: { note: 'rewritten' } },
      { action: 'move_stop', stopId: S.delta, toDayId: d3 },
      add(d3, 'Fine Add'),
      add(d3, 'Boom'),
    ], 'rollback-1');
    expect(preview.applyAllowed).toBe(true);
    getDb().exec(`
      CREATE TEMP TRIGGER stop_insert_fails BEFORE INSERT ON stops WHEN NEW.title = 'Boom'
      BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END;
    `);
    await expect(applyDraft({ userId: owner.id, draftId: preview.draftId })).rejects.toThrow(/simulated write failure/);
    expect(getDraftForUser(owner.id, preview.draftId).status).toBe('pending');
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM stops WHERE id = ?').get(S.gamma).n).toBe(1);
    expect(getDb().prepare('SELECT note FROM stops WHERE id = ?').get(S.alpha).note).toBe('a note');
    expect(getDb().prepare('SELECT day_id FROM stops WHERE id = ?').get(S.delta).day_id).toBe(d2);
    expect(titlesOf(d3)).toEqual([]);
    getDb().exec('DROP TRIGGER stop_insert_fails;');
    // The draft is still pending and applies cleanly once the fault clears.
    const retry = await applyDraft({ userId: owner.id, draftId: preview.draftId });
    expect(retry.status).toBe('applied');
    expect(titlesOf(d3)).toEqual(['Delta', 'Fine Add', 'Boom']);
  });

  it('honours the abort signal between stops: cancelled, nothing written, draft pending', async () => {
    const preview = await prepareDirect([
      { action: 'remove_stop', stopId: S.gamma },
      add(d3, 'Never Written'),
    ], 'cancel-1');
    const controller = new AbortController();
    const calls = resolvePlace.mock.calls.length;
    const report = async ({ progress }) => { if (progress === 0) controller.abort(); };
    await expect(applyDraft({ userId: owner.id, draftId: preview.draftId, report, signal: controller.signal }))
      .rejects.toMatchObject({ code: 'cancelled' });
    expect(resolvePlace.mock.calls.length).toBe(calls);
    expect(getDraftForUser(owner.id, preview.draftId).status).toBe('pending');
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM stops WHERE id = ?').get(S.gamma).n).toBe(1);
  });

  it('sends its first notification before the first provider request', async () => {
    const preview = await prepareDirect([add(d3, 'Order Matters')], 'first-notify');
    const order = [];
    resolvePlace.mockImplementation(async () => { order.push('provider'); return { ...RESOLVED }; });
    await applyDraft({ userId: owner.id, draftId: preview.draftId, report: async ({ progress }) => { order.push(`report:${progress}`); } });
    expect(order).toEqual(['report:0', 'provider', 'report:1']);
  });
});

describe('fingerprint (D-39-8)', () => {
  it('changes with a targeted stop and not with an untouched one, and never widens the trip fingerprint', async () => {
    const ops = [{ action: 'update_stop', stopId: S.beta, fields: { note: 'n' } }];
    const base = computeItineraryFingerprint(trip.id, ops);
    getDb().prepare("UPDATE stops SET note = 'z' WHERE id = ?").run(S.gamma);
    expect(computeItineraryFingerprint(trip.id, ops)).toBe(base);
    getDb().prepare("UPDATE stops SET note = 'z' WHERE id = ?").run(S.beta);
    expect(computeItineraryFingerprint(trip.id, ops)).not.toBe(base);
    const orderOps = [{ action: 'order_day', dayId: d2, order: [S.delta] }];
    const orderBase = computeItineraryFingerprint(trip.id, orderOps);
    getDb().prepare("UPDATE stops SET duration = '9h' WHERE id = ?").run(S.delta);
    expect(computeItineraryFingerprint(trip.id, orderOps)).not.toBe(orderBase);
    expect(MCP_RULES.limits.maxOperations).toBe(60);
  });
});

describe('get_apply_status for an itinerary draft', () => {
  it('reports pending, then applied with the stored result and URLs', async () => {
    const { client } = await connect();
    const prepared = await prepareVia(client, [add(d3, 'Status Stop')], 'status-1');
    const draftId = prepared.structuredContent.draftId;

    const pending = await client.callTool({ name: 'get_apply_status', arguments: { draftId } });
    expectMirrored(pending);
    expect(pending.structuredContent).toMatchObject({ draftStatus: 'pending', draftId });

    await client.callTool({ name: 'apply_draft', arguments: { draftId } });
    const applied = await client.callTool({ name: 'get_apply_status', arguments: { idempotencyKey: 'status-1' } });
    expectMirrored(applied);
    expect(applied.content[0].text).toMatch(/^This draft was already applied, and nothing was written again\. \d/);
    expect(applied.structuredContent).toMatchObject({
      draftStatus: 'applied', kind: 'itinerary', tripId: trip.id, tripUrl: `${APP_URL}/trips/${trip.id}`, planUrl: `${APP_URL}/trips/${trip.id}/plan`,
    });
    expect(applied.structuredContent.created.map((c) => c.title)).toEqual(['Status Stop']);
  });

  it('reports stale and expired', async () => {
    const { client } = await connect();
    const prepared = await prepareVia(client, [{ action: 'update_stop', stopId: S.beta, fields: { note: 'n' } }], 'status-stale');
    await updateStop(owner.id, S.beta, { note: 'app edit' });
    const stale = await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
    expect(stale.isError).toBe(true);
    expect(stale.structuredContent.error).toBe('stale');
    const status = await client.callTool({ name: 'get_apply_status', arguments: { draftId: prepared.structuredContent.draftId } });
    expect(status.structuredContent.draftStatus).toBe('stale');

    const second = await prepareVia(client, [add(d3, 'Old')], 'status-expired');
    getDb().prepare("UPDATE mcp_drafts SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(second.structuredContent.draftId);
    const expired = await client.callTool({ name: 'get_apply_status', arguments: { draftId: second.structuredContent.draftId } });
    expect(expired.structuredContent.draftStatus).toBe('expired');
  });
});

describe('logging stays secret-free', () => {
  it('never writes operation contents or notes to a log line', async () => {
    const { client, logLines } = await connect();
    const secret = 'DISTINCTIVE-NOTE-7f3a9c';
    const prepared = await prepareVia(client, [add(d3, 'Logged Stop', {}, { note: secret })], 'log-1');
    const draftId = prepared.structuredContent.draftId;
    await client.callTool({ name: 'apply_draft', arguments: { draftId } });
    const joined = logLines.join('\n');
    expect(joined).not.toContain(secret);
    expect(joined).not.toContain('Logged Stop');
    const prepareLine = logLines.find((line) => line.includes('tool=prepare_itinerary_draft'));
    expect(prepareLine).toContain(`draft=${draftId}`);
    expect(prepareLine).toContain('outcome=ok');
    expect(logLines.find((line) => line.includes('tool=apply_draft'))).toContain(`draft=${draftId}`);
  });
});

describe('time "flexible" removes a stop\'s time (D-39-18)', () => {
  function seedPinned(title, time) {
    return getDb().prepare(`
      INSERT INTO stops (
        day_id, title, type, sort_order, time, note, lat, lng, location_status, coordinate_source,
        coordinate_system, provider_id, resolved_name, location_query, country_code,
        unsplash_photo_url, unsplash_photo_id, photo_attribution_json, photo_source
      ) VALUES (?, ?, 'experience', 9, ?, 'keep this note', 34.7, 135.5, 'user_confirmed', 'user',
        'wgs84', 'osm:7', 'Pinned', ?, 'JP', 'https://img/p.jpg', 'ph9', '{"name":"A"}', 'user')
      RETURNING id
    `).get(d3, title, time, title).id;
  }
  const rowOf = (id) => getDb().prepare('SELECT * FROM stops WHERE id = ?').get(id);
  const withoutTime = ({ time: _time, ...rest }) => rest;
  const update = (stopId, fields) => ({ action: 'update_stop', stopId, fields });

  it('previews "14:00 → Flexible", applies NULL, and leaves note, pin and photo alone', async () => {
    const { client } = await connect();
    const id = seedPinned('Gion walk', '14:00');
    const before = rowOf(id);
    const prepared = await prepareVia(client, [update(id, { time: 'flexible' })], 'flex-1');
    const preview = prepared.structuredContent;
    expect(preview.applyAllowed).toBe(true);
    expect(preview.summary).toContain('Changes "Gion walk": no set time (was 2:00 pm).');
    expect(preview.operations[0].time).toEqual({ from: '14:00', to: null });
    expect(getDb().prepare('SELECT operations_json FROM mcp_drafts WHERE id = ?').get(preview.draftId).operations_json).toContain('"time":null');
    expect(rowOf(id)).toEqual(before);
    const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: preview.draftId } });
    expect(applied.isError).toBeFalsy();
    expect(rowOf(id).time).toBeNull();
    expect(withoutTime(rowOf(id))).toEqual(withoutTime(before));
  });

  it('combines the time change with a no-pin note in one parenthetical', async () => {
    const { client } = await connect();
    const id = seedPinned('Lunch spot', '14:00');
    getDb().prepare("UPDATE stops SET location_status = 'unresolved', lat = NULL, lng = NULL WHERE id = ?").run(id);
    const prepared = await prepareVia(client, [update(id, { time: 'flexible', locationQuery: 'Nowhere Land' })], 'flex-nopin');
    expect(prepared.structuredContent.summary).toContain('Changes "Lunch spot": no set time (was 2:00 pm), new place on the map, no pin.');
  });

  it('sets a time on a flexible stop and previews "Flexible → 10:15"', async () => {
    const { client } = await connect();
    const id = seedPinned('Lunch', null);
    const prepared = await prepareVia(client, [update(id, { time: '10:15' })], 'flex-set');
    expect(prepared.structuredContent.summary).toContain('Changes "Lunch": 10:15 am (no set time before).');
    expect(prepared.structuredContent.operations[0].time).toEqual({ from: null, to: '10:15' });
    await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
    expect(rowOf(id).time).toBe('10:15');
  });

  it('keeps the time when the wire value is null next to another field, and blocks null alone', async () => {
    const { client } = await connect();
    const id = seedPinned('Keeper', '14:00');
    const prepared = await prepareVia(client, [update(id, { time: null, note: 'n' })], 'flex-null');
    expect(prepared.structuredContent.operations[0].time).toBeUndefined();
    expect(prepared.structuredContent.summary).not.toContain('→');
    await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
    expect(rowOf(id).time).toBe('14:00');
    expect(rowOf(id).note).toBe('n');

    const alone = await prepareVia(client, [update(id, { time: null })], 'flex-null-alone');
    expect(alone.structuredContent.applyAllowed).toBe(false);
    expect(alone.structuredContent.issues.map((i) => i.code)).toContain('no_fields');
  });

  it('refuses a wrong-case word or a loose time with the MCP wording', async () => {
    const { client } = await connect();
    const id = seedPinned('Strict', '14:00');
    for (const bad of ['Flexible', '2pm', '']) {
      const prepared = await prepareVia(client, [update(id, { time: bad })], `flex-bad-${bad || 'empty'}`);
      expect(prepared.structuredContent.applyAllowed).toBe(false);
      const issue = prepared.structuredContent.issues.find((i) => i.code === 'invalid_time');
      expect(issue.message).toBe('Operation 1 (update_stop) time must be 24-hour "HH:MM", or "flexible" for no time.');
    }
    expect(rowOf(id).time).toBe('14:00');
  });

  it('accepts "flexible" on add_stop as a stop with no time', async () => {
    const { client } = await connect();
    const prepared = await prepareVia(client, [add(d3, 'Open Ended', {}, { time: 'flexible' })], 'flex-add');
    expect(prepared.structuredContent.applyAllowed).toBe(true);
    await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
    const created = getDb().prepare("SELECT time FROM stops WHERE title = 'Open Ended'").get();
    expect(created.time).toBeNull();
  });

  it('tells the client about "flexible" in tools/list', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'prepare_itinerary_draft');
    const item = tool.inputSchema.properties.operations.items;
    expect(item.properties.fields.properties.time.description).toBe('24-hour "HH:MM", or "flexible" to remove the stop\'s time. Leaving it out or null keeps the current time.');
    expect(item.properties.stop.properties.time.description).toContain('"flexible"');
    expect(tool.description).toContain('time "flexible" removes a stop\'s time');
  });
});
