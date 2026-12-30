import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';

// Plan 28 cost boundary, Plan 39 W1: no MCP tool calls Anthropic or starts a Discovery
// generation. Every exported function of claude.js becomes a spy (constants stay real), and both
// halves of the Discovery kick are spies. External I/O other than that is stubbed.
vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn().mockResolvedValue({
    lat: 34.7, lng: 135.5, resolvedName: 'Resolved Place', resolvedAddress: 'Some Address',
    coordinateSystem: 'wgs84', coordinateSource: 'nominatim', locationStatus: 'resolved',
    confidence: 0.9, providerId: 'osm:1', countryCode: 'JP',
  }),
}));
vi.mock('../src/services/unsplash.js', () => ({
  selectPhoto: vi.fn().mockResolvedValue(null),
  trackDownload: vi.fn(),
}));
vi.mock('../src/services/claude.js', async (importOriginal) => {
  const actual = await importOriginal();
  const spied = {};
  for (const [name, value] of Object.entries(actual)) {
    spied[name] = typeof value === 'function' ? vi.fn().mockResolvedValue(null) : value;
  }
  return spied;
});
vi.mock('../src/services/discoveryPrewarm.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, kickBackgroundGeneration: vi.fn(), prewarmTripScopes: vi.fn() };
});

import * as claude from '../src/services/claude.js';
import { kickBackgroundGeneration, prewarmTripScopes } from '../src/services/discoveryPrewarm.js';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import * as authService from '../src/services/auth.js';
import { createTrip } from '../src/services/trips.js';
import { createBooking } from '../src/services/bookings.js';
import { createToken } from '../src/services/integrationTokens.js';
import { createTrippyMcpServer } from '../src/services/mcp/server.js';

const APP_URL = 'http://localhost:5174';
const PUBLIC_URL = 'http://localhost:3002/mcp';

let tmpDir;
let owner;

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-mcp-cost-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  owner = authService.setup('cost-owner', 'password123', 'Cost Owner').user;
});

afterEach(() => {
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

function claudeCalls() {
  return Object.entries(claude)
    .filter(([, value]) => typeof value === 'function' && value.mock)
    .filter(([, value]) => value.mock.calls.length > 0)
    .map(([name]) => name);
}

describe('no MCP tool reaches Anthropic or starts a Discovery generation', () => {
  it('holds for every registered tool', async () => {
    const tokenRecord = createToken(owner.id, { name: 'cost', scopes: ['trips:read', 'trips:write', 'documents:write'] }).record;
    const authInfo = { token: 'test', clientId: tokenRecord.id, scopes: tokenRecord.scopes ?? ['trips:read', 'trips:write', 'documents:write'], extra: { userId: owner.id, tokenId: tokenRecord.id } };
    const server = createTrippyMcpServer({ authInfo, appUrl: APP_URL, publicUrl: PUBLIC_URL });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'cost-client', version: '1.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const existing = createTrip(owner.id, {
        title: 'Osaka existing',
        startDate: '2099-11-01',
        endDate: '2099-11-05',
        destinations: [{ city: 'Osaka', countryCode: 'JP' }],
      }).trip;
      const booking = await createBooking(owner.id, existing.id, {
        type: 'hotel', title: 'Hotel Cost', startDatetime: '2099-11-02T15:00:00', endDatetime: '2099-11-03T11:00:00', destination: 'Osaka',
      });

      // A stale catalogue (generated long ago) and an unbuilt one (no row for the second city).
      const db = getDb();
      db.prepare(`
        INSERT INTO discovery_destinations (city_key, country_code, display_name, last_generated_at, generation_count)
        VALUES ('osaka', 'JP', 'Osaka', datetime('now', '-40 days'), 1)
      `).run();

      // The clean slate: setup above (createTrip is the app's own path and may pre-warm).
      vi.clearAllMocks();

      const driven = new Set();
      const call = async (name, args) => {
        driven.add(name);
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError, `${name}: ${JSON.stringify(result.structuredContent)}`).toBeFalsy();
        return result;
      };

      await call('list_trips', {});
      // Plan 45 W2: a save, a cost and an unread document, so each opt-in section has something to read.
      const savedId = db.prepare(`
        INSERT INTO saved_places (user_id, city_key, country_code, city_name, normalized_name, name, category, description, provenance, copied_at, created_at)
        VALUES (?, 'osaka', 'JP', 'Osaka', 'cost saved', 'Cost Saved', 'food', 'A saved place', 'unverified', '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z')
        RETURNING id
      `).get(owner.id).id;
      db.prepare(`
        INSERT INTO expenses (trip_id, booking_id, payer_user_id, title, category, amount, currency, expense_date)
        VALUES (?, ?, ?, 'Cost dinner', 'food', 9000, 'JPY', '2099-11-02')
      `).run(existing.id, booking.id, owner.id);
      db.prepare(`
        INSERT INTO booking_attachments (booking_id, media_type, filename, size_bytes, content, content_hash, source)
        VALUES (?, 'application/pdf', 'cost.pdf', 1, ?, 'cost-hash', 'manual')
      `).run(booking.id, Buffer.from('x'));
      const read = await call('get_trip', { tripId: existing.id, include: ['days', 'bookings', 'stops', 'saved', 'costs', 'conditions'] });
      expect(read.structuredContent.saved[0].savedId).toBe(savedId);
      expect(read.structuredContent.costs.expenses).toHaveLength(1);
      expect(read.structuredContent.conditions.bookings).toEqual([]);
      expect(db.prepare('SELECT COUNT(*) AS n FROM document_fact_reads').get().n).toBe(0);
      const stale = await call('search_places', { tripId: existing.id, destination: 'Osaka' });
      expect(stale.structuredContent.catalogueState).toBe('not_generated');
      db.prepare(`
        INSERT INTO discovery_places (destination_id, category, name, normalized_name, description, estimated_duration, provenance, status, batch, generated_at)
        VALUES ((SELECT id FROM discovery_destinations WHERE city_key = 'osaka'), 'essentials', 'Osaka Castle', 'osaka castle', 'A castle', '~2h', 'unverified', 'active', 0, datetime('now'))
      `).run();
      const staleAfter = await call('search_places', { tripId: existing.id, destination: 'Osaka' });
      expect(staleAfter.structuredContent.catalogueState).toBe('stale');

      const prepared = await call('prepare_draft', {
        idempotencyKey: 'cost-1',
        target: { newTrip: { title: 'Cost New', startDate: '2099-12-01', endDate: '2099-12-04', destinations: [{ city: 'Osaka', countryCode: 'JP' }] } },
        bookings: [
          { type: 'hotel', title: 'Hotel A', startDatetime: '2099-12-02T15:00:00', endDatetime: '2099-12-03T11:00:00', destination: 'Osaka', destinationTz: 'Asia/Tokyo' },
          { type: 'other', title: 'Show B', startDatetime: '2099-12-02T19:00:00', destination: 'Osaka', destinationTz: 'Asia/Tokyo' },
        ],
        source: { kind: 'manual' },
      });
      const applied = await call('apply_draft', { draftId: prepared.structuredContent.draftId });
      expect(applied.structuredContent.status).toBe('applied');
      await call('get_apply_status', { draftId: prepared.structuredContent.draftId });
      expect(db.prepare('SELECT COUNT(*) AS n FROM stops s JOIN days d ON d.id = s.day_id WHERE d.trip_id = ?').get(applied.structuredContent.tripId).n).toBeGreaterThan(0);

      // Plan 39 W2: an itinerary draft adds, edits and removes stops, with a pin lookup at preview and at apply.
      const costDay = db.prepare('SELECT id FROM days WHERE trip_id = ? ORDER BY date').get(existing.id).id;
      const costStop = db.prepare("INSERT INTO stops (day_id, title, type, sort_order) VALUES (?, 'Cost Stop', 'explore', 1) RETURNING id").get(costDay).id;
      const itinerary = await call('prepare_itinerary_draft', {
        idempotencyKey: 'cost-itinerary',
        tripId: existing.id,
        operations: [
          { action: 'add_stop', dayId: costDay, stop: { title: 'Cost Added', type: 'food', locationQuery: 'Dotonbori' } },
          { action: 'add_stop', dayId: costDay, savedId, stop: { title: 'Cost Saved', type: 'food' } },
          { action: 'update_stop', stopId: costStop, fields: { title: 'Cost Renamed' } },
        ],
      });
      expect(itinerary.structuredContent.applyAllowed).toBe(true);
      const itineraryApplied = await call('apply_draft', { draftId: itinerary.structuredContent.draftId });
      expect(itineraryApplied.structuredContent).toMatchObject({ status: 'applied', kind: 'itinerary' });

      // Plan 45 W1: a changed booking, a changed and shortened trip, and a trip with no booking. The changed hotel gets a
      // new address, so its stop is looked up again; the stop on the dropped day is moved.
      const days = db.prepare('SELECT id, date FROM days WHERE trip_id = ? ORDER BY date').all(existing.id);
      const lastStop = db.prepare("INSERT INTO stops (day_id, title, type, sort_order) VALUES (?, 'Cost Last', 'explore', 1) RETURNING id").get(days.at(-1).id).id;
      const edited = await call('prepare_draft', {
        idempotencyKey: 'cost-edit',
        target: {
          tripId: existing.id,
          changes: {
            title: 'Osaka and Nara', startDate: '2099-10-31', endDate: '2099-11-04',
            destinations: [{ city: 'Osaka', countryCode: 'JP' }, { city: 'Nara', countryCode: 'JP' }],
            stops: [{ action: 'move_stop', stopId: lastStop, toDayId: days[0].id }],
          },
        },
        bookings: [
          { bookingId: booking.id, destination: 'Umeda, Osaka', detailsJson: { roomType: 'Twin' } },
          { type: 'other', title: 'Show C', startDatetime: '2099-10-31T19:00:00', destination: 'Osaka', showInItinerary: true },
        ],
        source: { kind: 'manual' },
      });
      expect(edited.structuredContent.applyAllowed).toBe(true);
      expect((await call('apply_draft', { draftId: edited.structuredContent.draftId })).structuredContent.status).toBe('applied');

      const unanswered = await call('prepare_draft', {
        idempotencyKey: 'cost-shorten', target: { tripId: existing.id, changes: { startDate: '2099-11-03' } },
      });
      expect(unanswered.structuredContent.draftId).toBeNull();

      const bare = await call('prepare_draft', {
        idempotencyKey: 'cost-bare',
        target: { newTrip: { title: 'Cost Bare', startDate: '2099-12-10', endDate: '2099-12-12', destinations: [{ city: 'Nara', countryCode: 'JP' }] } },
      });
      expect((await call('apply_draft', { draftId: bare.structuredContent.draftId })).structuredContent.createdTrip).toBe(true);

      await call('request_upload_ticket', { bookingId: booking.id, mediaType: 'image/png', sizeBytes: 1000, sha256: 'e'.repeat(64) });

      const del = await call('prepare_delete', { idempotencyKey: 'cost-del', bookingId: booking.id });
      await call('apply_draft', { draftId: del.structuredContent.draftId });

      const registered = (await client.listTools()).tools.map((tool) => tool.name).sort();
      expect([...driven].sort()).toEqual(registered);

      expect(claudeCalls()).toEqual([]);
      expect(kickBackgroundGeneration).not.toHaveBeenCalled();
      expect(prewarmTripScopes).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await server.close();
    }
  });
});
