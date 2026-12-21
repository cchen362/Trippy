// Plan 40 W1: the named booking details on the MCP path (D-40-4, D-40-5, D-40-6, D-40-8, D-40-9). A real
// MCP client talks to the real server over an in-memory transport; only provider I/O is stubbed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';

vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn().mockResolvedValue({
    lat: 25.2, lng: 55.3, resolvedName: 'Resolved Place', resolvedAddress: 'Some Address',
    coordinateSystem: 'wgs84', coordinateSource: 'nominatim', locationStatus: 'resolved',
    confidence: 0.9, providerId: 'osm:1', countryCode: 'AE',
  }),
}));
vi.mock('../src/services/unsplash.js', () => ({
  selectPhoto: vi.fn().mockResolvedValue(null),
  trackDownload: vi.fn(),
}));
vi.mock('../src/services/claude.js', async (importOriginal) => ({
  ...(await importOriginal()),
  generatePhotoDescriptor: vi.fn().mockResolvedValue(null),
}));

import * as authService from '../src/services/auth.js';
import { createTrip } from '../src/services/trips.js';
import { addAttachment } from '../src/services/attachments.js';
import { createToken } from '../src/services/integrationTokens.js';
import { createTrippyMcpServer } from '../src/services/mcp/server.js';
import { BOOKING_DETAILS } from '../src/services/bookingDetails.js';

const APP_URL = 'http://localhost:5174';
const PUBLIC_URL = 'http://localhost:3002/mcp';

let tmpDir;
let owner;
let trip;
let client;
let server;

async function connect() {
  const tokenId = createToken(owner.id, { name: 'test-token', scopes: ['trips:read', 'trips:write'] }).record.id;
  const authInfo = { token: 'test', clientId: tokenId, scopes: ['trips:read', 'trips:write'], extra: { userId: owner.id, tokenId } };
  server = createTrippyMcpServer({ authInfo, appUrl: APP_URL, publicUrl: PUBLIC_URL });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
}

const flight = (overrides = {}) => ({
  type: 'flight',
  title: 'EK007',
  confirmationRef: 'ABC123',
  startDatetime: '2099-11-02T09:00',
  endDatetime: '2099-11-02T14:00',
  origin: 'DXB',
  destination: 'LHR',
  originTz: 'Asia/Dubai',
  destinationTz: 'Europe/London',
  ...overrides,
});

let keyCounter = 0;
const prepare = (bookings) => client.callTool({
  name: 'prepare_draft',
  arguments: { idempotencyKey: `details-${keyCounter += 1}`, target: { tripId: trip.id }, bookings, source: { kind: 'manual' } },
});

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-mcp-details-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  owner = authService.setup('mcp-details-owner', 'password123', 'MCP Details Owner').user;
  trip = createTrip(owner.id, {
    title: 'London', startDate: '2099-11-01', endDate: '2099-11-05', destinations: [{ city: 'London', countryCode: 'GB' }],
  }).trip;
  await connect();
});

afterEach(async () => {
  await client.close();
  await server.close();
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

describe('prepare_draft publishes the named details (D-40-4, D-40-8)', () => {
  it('tools/list carries every BOOKING_DETAILS key as an optional string with its description, and no additionalProperties: false', async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'prepare_draft');
    const details = tool.inputSchema.properties.bookings.items.properties.detailsJson;
    expect(Object.keys(details.properties)).toEqual(Object.keys(BOOKING_DETAILS));
    for (const [key, { description }] of Object.entries(BOOKING_DETAILS)) {
      expect(details.properties[key].description).toBe(description);
      expect([].concat(details.properties[key].type)).toEqual(expect.arrayContaining(['string']));
    }
    expect(details.additionalProperties).not.toBe(false);
    expect(details.required ?? []).toEqual([]);
    expect(details.description).toMatch(/not listed is stored and not shown in the app/);
    expect(details.description).toMatch(/lat and lng/);
    expect(tool.description).toMatch(/detailsJson\.note/);
  });
});

describe('details on prepare and apply', () => {
  it('stores named details, drops null and empty ones, and keeps an unnamed key as sent (D-29-3, D-40-5, D-40-9)', async () => {
    const prepared = await prepare([flight({
      detailsJson: { seat: '23K', cabin: '  ', aircraft: null, transfer: 'car', arrivalTerminal: '3' },
    })]);
    const stored = prepared.structuredContent.bookings[0].detailsJson;
    expect(stored).toEqual({ seat: '23K', transfer: 'car', arrivalTerminal: '3', carrierCode: 'EK', flightNumber: '007' });

    const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
    const row = getDb().prepare('SELECT details_json FROM bookings WHERE id = ?').get(applied.structuredContent.bookings[0].bookingId);
    expect(JSON.parse(row.details_json)).toEqual(stored);
  });

  it('names the unlisted keys once per booking as a fact, in the summary, and never blocks (D-40-9, D-29-2, D-29-4)', async () => {
    const prepared = await prepare([flight({ detailsJson: { transfer: 'car', class: 'J', seat: '1A' } })]);
    const issue = prepared.structuredContent.issues.find((i) => i.code === 'details_not_shown');
    expect(issue).toMatchObject({
      severity: 'info', bookingIndex: 0, keys: ['transfer', 'class'],
      message: 'detailsJson keys transfer, class are stored and not shown in the app.',
    });
    expect(prepared.structuredContent.issues.filter((i) => i.code === 'details_not_shown')).toHaveLength(1);
    expect(prepared.structuredContent.applyAllowed).toBe(true);
    expect(prepared.structuredContent.summary).toContain('details_not_shown — detailsJson keys transfer, class are stored and not shown in the app.');
  });

  it('raises nothing for a sparse booking, nor for Trippy\'s own keys, nor for a key that fits another type shown here', async () => {
    const sparse = await prepare([flight()]);
    expect(sparse.structuredContent.issues.some((i) => i.code === 'details_not_shown')).toBe(false);
    const own = await prepare([flight({ detailsJson: { lat: 25.2, lng: 55.3, city: 'Dubai', countryCode: 'AE', note: 'x', baggage: '30 kg' } })]);
    expect(own.structuredContent.issues.some((i) => i.code === 'details_not_shown')).toBe(false);
    const hotelSeat = await prepare([{ type: 'hotel', title: 'Hotel', startDatetime: '2099-11-02T15:00', endDatetime: '2099-11-04T11:00', destination: 'London', detailsJson: { seat: '1A' } }]);
    expect(hotelSeat.structuredContent.issues.find((i) => i.code === 'details_not_shown')?.keys).toEqual(['seat']);
  });

  it('reads the designator from the title when the flight has no flight number, and not when it holds one', async () => {
    const fromTitle = await prepare([flight({ title: 'EK 355' })]);
    expect(fromTitle.structuredContent.bookings[0].detailsJson).toEqual({ carrierCode: 'EK', flightNumber: '355' });
    const named = await prepare([flight({ title: 'Emirates to London' })]);
    expect(named.structuredContent.bookings[0].detailsJson).toEqual({});
    const held = await prepare([flight({ title: 'EK007', detailsJson: { carrierCode: 'KE', flightNumber: '012' } })]);
    expect(held.structuredContent.bookings[0].detailsJson).toEqual({ carrierCode: 'KE', flightNumber: '012' });
  });
});

describe('get_trip bookings and the apply result (D-40-4, D-40-6)', () => {
  it('get_trip lists terminalOrStation, the resolved airlineName and only the held named details', async () => {
    const prepared = await prepare([flight({
      terminalOrStation: 'T3', detailsJson: { seat: '23K', cabin: 'Business', transfer: 'car', lat: 25.2 },
    })]);
    await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });

    const { structuredContent } = await client.callTool({ name: 'get_trip', arguments: { tripId: trip.id, include: ['bookings'] } });
    const [booking] = structuredContent.bookings;
    expect(booking).toMatchObject({ terminalOrStation: 'T3', airlineName: 'Emirates', documentCount: 0 });
    expect(booking.details).toEqual({ carrierCode: 'EK', flightNumber: '007', cabin: 'Business', seat: '23K' });
    expect(booking).not.toHaveProperty('detailsJson');
    expect(JSON.stringify(booking)).not.toMatch(/facts|quote/i);
  });

  it('a flight holds cabin and fare as two named details, with no unlisted-key issue (D-40-18)', async () => {
    const prepared = await prepare([flight({ detailsJson: { cabin: 'Business', fare: 'Flex' } })]);
    expect(prepared.structuredContent.issues.some((i) => i.code === 'details_not_shown')).toBe(false);
    await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
    const { structuredContent } = await client.callTool({ name: 'get_trip', arguments: { tripId: trip.id, include: ['bookings'] } });
    expect(structuredContent.bookings[0].details).toEqual({ carrierCode: 'EK', flightNumber: '007', cabin: 'Business', fare: 'Flex' });
  });

  it('a stored airlineName wins and a non-flight has no airlineName', async () => {
    const prepared = await prepare([
      flight({ detailsJson: { airlineName: 'Emirates SkyCargo' } }),
      { type: 'hotel', title: 'Hotel', startDatetime: '2099-11-02T15:00', endDatetime: '2099-11-04T11:00', destination: 'London', detailsJson: { carrierCode: 'EK', roomType: 'Double' } },
    ]);
    await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
    const { structuredContent } = await client.callTool({ name: 'get_trip', arguments: { tripId: trip.id, include: ['bookings'] } });
    const byType = Object.fromEntries(structuredContent.bookings.map((b) => [b.type, b]));
    expect(byType.flight.airlineName).toBe('Emirates SkyCargo');
    expect(byType.hotel.airlineName).toBeNull();
    expect(byType.hotel.details).toEqual({ roomType: 'Double' });
  });

  it('the apply result carries a live documentCount, on a fresh apply, a replay and get_apply_status', async () => {
    const prepared = await prepare([flight()]);
    const draftId = prepared.structuredContent.draftId;
    const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
    const bookingId = applied.structuredContent.bookings[0].bookingId;
    expect(applied.structuredContent.bookings[0].documentCount).toBe(0);
    expect(Object.keys(applied.structuredContent.bookings[0]).filter((k) => /document/i.test(k))).toEqual(['documentCount']);

    addAttachment(owner.id, bookingId, { mediaType: 'image/png', filename: 'pass.png', content: Buffer.from('png-bytes').toString('base64') });
    const replay = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
    expect(replay.structuredContent.status).toBe('already_applied');
    expect(replay.structuredContent.bookings[0].documentCount).toBe(1);
    const status = await client.callTool({ name: 'get_apply_status', arguments: { draftId } });
    expect(status.structuredContent.bookings[0].documentCount).toBe(1);

    getDb().prepare('DELETE FROM bookings WHERE id = ?').run(bookingId);
    const gone = await client.callTool({ name: 'get_apply_status', arguments: { draftId } });
    expect(gone.structuredContent.bookings[0].documentCount).toBe(0);
  });
});
