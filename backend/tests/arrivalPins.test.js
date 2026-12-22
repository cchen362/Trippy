// owner decision 2026-12-22 (arrival pins): a transport stop is pinned at the arrival, searched with the booking's
// own geography and never with the departure day's. Only global fetch is stubbed; the real resolver runs.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';

vi.mock('../src/services/unsplash.js', () => ({
  selectPhoto: vi.fn().mockResolvedValue(null),
  trackDownload: vi.fn(),
}));
// No Google key, so a Nominatim miss stays a miss and every provider request is visible as one kind of URL.
vi.mock('../src/config.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, config: { ...actual.config, googlePlacesKey: '' } };
});
vi.mock('../src/services/claude.js', async (importOriginal) => ({
  ...(await importOriginal()),
  generatePhotoDescriptor: vi.fn().mockResolvedValue(null),
}));

import * as authService from '../src/services/auth.js';
import { createTrip, getDayGeo } from '../src/services/trips.js';
import { confirmArtifact } from '../src/services/importer.js';
import { createBooking, updateBooking } from '../src/services/bookings.js';
import { repairTripStopLocations } from '../src/services/stops.js';
import { createToken } from '../src/services/integrationTokens.js';
import { createTrippyMcpServer } from '../src/services/mcp/server.js';
import { planRepair, applyRepair } from '../scripts/arrivalPinRepair.js';

const CHANGI = JSON.parse(readFileSync(new URL('../src/utils/airportCoordinates.json', import.meta.url), 'utf8')).airports.SIN;
const WRONG_TATTOO = "Sin's Saint's Tattoos";
const WRONG_RAIL = '沪渝蓉高速铁路';

let tmpDir;
let userId;
let requests;
// Queries the stubbed Nominatim finds nothing for.
let misses;

function stubNominatim() {
  requests = [];
  misses = new Set();
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.hostname !== 'nominatim.openstreetmap.org') throw new Error(`unexpected request ${url.href}`);
    const q = url.searchParams.get('q');
    requests.push({ q, countrycodes: url.searchParams.get('countrycodes') });
    const found = misses.has(q) ? [] : [{
      lat: '29.6', lon: '106.5', name: q.split(',')[0], display_name: q, osm_type: 'node', osm_id: requests.length,
    }];
    return { ok: true, json: async () => found };
  });
}

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-arrival-pins-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  userId = authService.setup('pins-owner', 'password123', 'Pins Owner').user.id;
  stubNominatim();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(() => {
  try {
    rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    // Windows keeps the last database open until the process exits.
  }
});

function londonTrip() {
  return createTrip(userId, {
    title: 'London', startDate: '2099-05-01', endDate: '2099-05-04',
    destinations: [{ city: 'London', countryCode: 'GB' }],
  }).trip.id;
}

function chengduTrip() {
  return createTrip(userId, {
    title: 'Sichuan', startDate: '2099-05-01', endDate: '2099-05-04',
    destinations: [{ city: 'Chengdu', countryCode: 'CN' }],
  }).trip.id;
}

const flight = (overrides = {}) => ({
  type: 'flight', title: 'EK352', startDatetime: '2099-05-02T09:00:00',
  origin: 'DXB', destination: 'SIN', destinationTz: 'Asia/Singapore', ...overrides,
});

const train = (overrides = {}) => ({
  type: 'train', title: 'G8613 Chengdu East → Chongqing North', startDatetime: '2099-05-02T09:00:00',
  origin: 'Chengdu East', destination: 'Chongqing', ...overrides,
});

const stopOf = (bookingId) => getDb().prepare('SELECT * FROM stops WHERE booking_id = ?').get(bookingId);

// The row production holds: a pin from the departure side, with the departure country.
function setWrongPin(bookingId, name, country, status = 'resolved') {
  getDb().prepare(`
    UPDATE stops SET lat = 51.4, lng = 0.01, resolved_name = ?, resolved_address = 'Bromley', country_code = ?,
      coordinate_system = 'wgs84', coordinate_source = 'manual_lookup', location_status = ?, provider_id = 'node:9'
    WHERE booking_id = ?
  `).run(name, country, status, bookingId);
}

describe('flight pins from the airport table', () => {
  it.each([
    ['SIN', 'Singapore'],
    ['SIN - Singapore Changi', 'Singapore Changi'],
  ])('pins %s at Changi on a London day with no lookup', async (destination, name) => {
    const booking = await createBooking(userId, londonTrip(), flight({ destination }));

    expect(stopOf(booking.id)).toMatchObject({
      ...CHANGI, resolved_name: name, resolved_address: null, coordinate_system: 'wgs84',
      coordinate_source: 'airport', location_status: 'resolved', location_confidence: 0.95,
      provider_id: null, country_code: 'SG', location_query: destination,
    });
    expect(requests).toEqual([]);
  });

  it('replaces a wrong pin and its country on the next booking save', async () => {
    const booking = await createBooking(userId, londonTrip(), flight());
    setWrongPin(booking.id, WRONG_TATTOO, 'GB');

    await updateBooking(userId, booking.id, { confirmationRef: 'ABC' });

    expect(stopOf(booking.id)).toMatchObject({ ...CHANGI, country_code: 'SG', resolved_name: 'Singapore' });
  });

  it('keeps no country from the old pin when the arrival country is unknown', async () => {
    const booking = await createBooking(userId, londonTrip(), flight({ destinationTz: null }));
    setWrongPin(booking.id, WRONG_TATTOO, 'GB');

    await updateBooking(userId, booking.id, { confirmationRef: 'ABC' });

    expect(stopOf(booking.id)).toMatchObject({ ...CHANGI, country_code: null });
  });

  it('never moves a pin the traveller confirmed', async () => {
    const booking = await createBooking(userId, londonTrip(), flight());
    setWrongPin(booking.id, 'My own pin', 'GB', 'user_confirmed');

    await updateBooking(userId, booking.id, { confirmationRef: 'ABC' });

    expect(stopOf(booking.id)).toMatchObject({ lat: 51.4, lng: 0.01, resolved_name: 'My own pin', country_code: 'GB' });
  });

  it('lets a booking placeId win over the table', async () => {
    const booking = await createBooking(userId, londonTrip(), flight({
      detailsJson: { placeId: 'abc', lat: 1.35, lng: 103.99, displayName: 'Terminal 3' },
    }));

    expect(stopOf(booking.id)).toMatchObject({
      lat: 1.35, lng: 103.99, coordinate_source: 'places', provider_id: 'google:abc', country_code: 'SG',
    });
  });

  it('searches an unlisted code as an airport, with no day city', async () => {
    const booking = await createBooking(userId, londonTrip(), flight({ destination: 'QQQ' }));

    expect(requests[0]).toEqual({ q: 'QQQ airport', countrycodes: 'sg' });
    expect(stopOf(booking.id).location_query).toBe('QQQ airport');
  });
});

describe('ground transport searches by its own arrival', () => {
  it('asks for Chongqing in CN, never Chengdu', async () => {
    await createBooking(userId, chengduTrip(), train({
      destinationTz: 'Asia/Shanghai', detailsJson: { destinationCity: 'Chongqing' },
    }));

    expect(requests[0]).toEqual({ q: 'Chongqing, Chongqing', countrycodes: 'cn' });
    expect(requests.some((r) => r.q.includes('Chengdu'))).toBe(false);
  });

  it('sends no city and no country when the booking has no arrival evidence', async () => {
    await createBooking(userId, chengduTrip(), train());

    expect(requests[0]).toEqual({ q: 'Chongqing', countrycodes: null });
  });

  it('keeps the day context when there is no destination', async () => {
    await createBooking(userId, chengduTrip(), train({ destination: null }));

    expect(requests[0]).toEqual({ q: 'Chengdu East, Chengdu', countrycodes: 'cn' });
  });

  it('repairs an unconfirmed transport stop by the arrival, not the day', async () => {
    const tripId = chengduTrip();
    const booking = await createBooking(userId, tripId, train({ destinationTz: 'Asia/Shanghai' }));
    getDb().prepare("UPDATE stops SET lat = 30.6, lng = 104.0, coordinate_system = 'unknown', location_status = 'estimated' WHERE booking_id = ?").run(booking.id);
    getDb().prepare('DELETE FROM place_resolution_cache').run();
    requests.length = 0;

    await repairTripStopLocations(userId, tripId);

    expect(requests.every((r) => !r.q.includes('Chengdu'))).toBe(true);
    expect(stopOf(booking.id)).toMatchObject({ lat: 29.6, lng: 106.5, country_code: 'CN' });
  });
});

// Prepares and applies a booking draft through the real MCP server; returns each booking's stop row, in draft order.
async function applyOverMcp(args) {
  const scopes = ['trips:read', 'trips:write'];
  const tokenId = createToken(userId, { name: 'pins', scopes }).record.id;
  const server = createTrippyMcpServer({
    authInfo: { token: 'test', clientId: tokenId, scopes, extra: { userId, tokenId } },
    appUrl: 'http://localhost:5174', publicUrl: 'http://localhost:3002/mcp',
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    const prepared = await client.callTool({ name: 'prepare_draft', arguments: args });
    const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
    return applied.structuredContent.bookings.map((b) => stopOf(b.bookingId));
  } finally {
    await client.close();
    await server.close();
  }
}

describe('MCP new-trip apply', () => {
  it('biases each booking by the city the draft itself puts on its day', async () => {
    const stops = await applyOverMcp({
      idempotencyKey: 'arrival-pins-new-trip',
      target: {
        newTrip: {
          title: 'Asia', startDate: '2099-12-01', endDate: '2099-12-06',
          destinations: [{ city: 'London', countryCode: 'GB' }, { city: 'Osaka', countryCode: 'JP' }],
        },
      },
      bookings: [
        { type: 'flight', title: 'Out', startDatetime: '2099-12-01T09:00:00', endDatetime: '2099-12-02T07:00:00', origin: 'LHR', destination: 'SIN', originTz: 'Europe/London', destinationTz: 'Asia/Singapore' },
        { type: 'other', title: 'Gardens ticket', confirmationRef: 'G1', startDatetime: '2099-12-03T10:00:00', destination: 'Gardens by the Bay' },
        { type: 'hotel', title: 'Hotel Granvia', startDatetime: '2099-12-04T15:00:00', endDatetime: '2099-12-06T11:00:00', destination: 'Hotel Granvia', destinationTz: 'Asia/Tokyo', detailsJson: { city: 'Osaka', countryCode: 'JP' } },
        { type: 'flight', title: 'Home', startDatetime: '2099-12-06T13:00:00', endDatetime: '2099-12-06T20:00:00', origin: 'KIX', destination: 'LHR', originTz: 'Asia/Tokyo', destinationTz: 'Europe/London' },
      ],
      source: { kind: 'manual' },
    });

    expect(stops[0]).toMatchObject({ ...CHANGI, country_code: 'SG', coordinate_source: 'airport' });
    expect(stops[3]).toMatchObject({ country_code: 'GB', coordinate_source: 'airport' });
    expect(requests).toContainEqual({ q: 'Gardens by the Bay, Singapore', countrycodes: 'sg' });
    expect(requests).toContainEqual({ q: 'Hotel Granvia, Osaka', countrycodes: 'jp' });
  });
});

// owner decision 2026-12-22 (arrival pins): bookings that arrive together see each other before they are written.
describe('a batch added to an existing London trip', () => {
  const dinner = (date = '2099-05-02', overrides = {}) => ({
    type: 'other', title: 'Dinner', startDatetime: `${date}T19:00:00`, destination: 'Sukiyabashi Jiro', ...overrides,
  });
  const toTokyo = () => flight({
    title: 'JL44', startDatetime: '2099-05-01T19:00:00', endDatetime: '2099-05-02T15:00:00', origin: 'LHR', destination: 'HND',
    originTz: 'Europe/London', destinationTz: 'Asia/Tokyo', detailsJson: { destinationCity: 'Tokyo' },
  });
  const kyotoHotel = () => ({
    type: 'hotel', title: 'Hotel Granvia', startDatetime: '2099-05-02T17:00:00', endDatetime: '2099-05-04T11:00:00',
    destination: 'Hotel Granvia', destinationTz: 'Asia/Tokyo', detailsJson: { city: 'Kyoto', countryCode: 'JP' },
  });
  const draft = (tripId, bookings) => ({ idempotencyKey: `batch-${tripId}`, target: { tripId }, bookings, source: { kind: 'manual' } });
  const searchesFor = (name) => requests.filter((r) => r.q.startsWith(name));
  // What a search on the saved day is biased by: the hotel's anchor when there is one, else the day's city.
  const dayGeoOf = (stop) => {
    const { city, countryCode, resolutionAnchor } = getDayGeo(stop.day_id);
    return { city: resolutionAnchor?.label ?? city, countryCode: resolutionAnchor?.countryCode ?? countryCode };
  };

  async function confirmImport(tripId, bookings) {
    const artifactId = 'artifact-arrival-pins';
    getDb().prepare("INSERT INTO import_artifacts (id, user_id, trip_id, status) VALUES (?, ?, ?, 'extracted')")
      .run(artifactId, userId, tripId);
    const confirmed = await confirmArtifact(userId, artifactId, { tripId, bookings });
    return confirmed.bookings.map((booking) => stopOf(booking.id));
  }

  it.each([
    ['an MCP apply', (tripId, bookings) => applyOverMcp(draft(tripId, bookings))],
    ['an import confirm', confirmImport],
  ])('%s searches a dinner listed before the flight in the city the flight lands in', async (_, add) => {
    const [dinnerStop] = await add(londonTrip(), [dinner(), toTokyo()]);

    expect(searchesFor('Sukiyabashi Jiro')).toEqual([{ q: 'Sukiyabashi Jiro, Tokyo', countrycodes: 'jp' }]);
    expect(dayGeoOf(dinnerStop)).toEqual({ city: 'Tokyo', countryCode: 'JP' });
  });

  it.each([
    ['an MCP apply', (tripId, bookings) => applyOverMcp(draft(tripId, bookings))],
    ['an import confirm', confirmImport],
  ])('%s searches a next-day booking by the hotel arriving with it', async (_, add) => {
    const [dinnerStop] = await add(londonTrip(), [dinner('2099-05-03'), toTokyo(), kyotoHotel()]);

    expect(searchesFor('Sukiyabashi Jiro')).toEqual([{ q: 'Sukiyabashi Jiro, Kyoto', countrycodes: 'jp' }]);
    expect(dayGeoOf(dinnerStop)).toEqual({ city: 'Kyoto', countryCode: 'JP' });
  });

  it('keeps the old city on a day before the landing', async () => {
    const [dinnerStop] = await applyOverMcp(draft(londonTrip(), [dinner('2099-05-01'), toTokyo()]));

    expect(searchesFor('Sukiyabashi Jiro')).toEqual([{ q: 'Sukiyabashi Jiro, London', countrycodes: 'gb' }]);
    expect(dayGeoOf(dinnerStop)).toEqual({ city: 'London', countryCode: 'GB' });
  });

  it('leaves a booking created alone unchanged, whatever its body claims is pending', async () => {
    await createBooking(userId, londonTrip(), { ...dinner(), pendingBookings: [toTokyo()] });

    expect(searchesFor('Sukiyabashi Jiro')).toEqual([{ q: 'Sukiyabashi Jiro, London', countrycodes: 'gb' }]);
  });
});

describe('scripts/arrivalPinRepair.js', () => {
  async function wrongPins() {
    const tripId = londonTrip();
    const ek = await createBooking(userId, tripId, flight());
    const rail = await createBooking(userId, tripId, train({ destinationTz: 'Asia/Shanghai', detailsJson: { destinationCity: 'Chongqing' } }));
    const other = await createBooking(userId, tripId, flight({ title: 'EK1' }));
    setWrongPin(ek.id, WRONG_TATTOO, 'GB');
    setWrongPin(rail.id, WRONG_RAIL, 'CN');
    setWrongPin(other.id, WRONG_TATTOO, 'GB');
    requests.length = 0;
    getDb().prepare('DELETE FROM place_resolution_cache').run();
    return { ek, rail, other };
  }
  const allStops = () => getDb().prepare('SELECT * FROM stops ORDER BY id').all();

  it('plans without writing a stop, writes both targets once, and leaves other rows alone', async () => {
    const { ek, rail, other } = await wrongPins();
    const before = allStops();

    const plan = await planRepair(getDb());
    expect(allStops()).toEqual(before);
    expect(plan.writes).toHaveLength(2);
    expect(requests).toHaveLength(1);

    applyRepair(getDb(), plan);
    expect(stopOf(ek.id)).toMatchObject({ ...CHANGI, country_code: 'SG', resolved_address: null, provider_id: null });
    expect(stopOf(rail.id)).toMatchObject({ lat: 29.6, lng: 106.5, country_code: 'CN', resolved_name: 'Chongqing' });
    expect(stopOf(other.id)).toEqual(before.find((s) => s.booking_id === other.id));

    const second = await planRepair(getDb());
    expect(second.writes).toEqual([]);
    expect(second.lines.every((line) => line.includes('already correct'))).toBe(true);
  });

  it('refuses a target with no new pin', async () => {
    await wrongPins();
    misses.add('Chongqing, Chongqing');
    const before = allStops();

    await expect(planRepair(getDb())).rejects.toThrow(/refusing/);
    expect(allStops()).toEqual(before);
  });
});

describe('the airport table', () => {
  it('is byte-identical in the backend and the frontend', () => {
    const backend = readFileSync(new URL('../src/utils/airportCoordinates.json', import.meta.url));
    const frontend = readFileSync(new URL('../../frontend/src/utils/airportCoordinates.json', import.meta.url));
    expect(backend.equals(frontend)).toBe(true);
  });
});
