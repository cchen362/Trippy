// Plan 41 W2 (D-41-7): the tick on Today. PATCH /api/stops/:stopId with done stamps or clears stops.done_at and
// does nothing else. A booking's own stop is refused. The tick is Today's alone: it is in neither fingerprint,
// the public share, MCP get_trip or the co-pilot's context.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import express from 'express';
import cookieParser from 'cookie-parser';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';

vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn().mockResolvedValue({
    lat: 51.5, lng: -0.1, resolvedName: 'Resolved Place', resolvedAddress: 'Some Address',
    coordinateSystem: 'wgs84', coordinateSource: 'nominatim', locationStatus: 'resolved',
    confidence: 0.9, providerId: 'osm:1', countryCode: 'GB',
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

import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import * as authService from '../src/services/auth.js';
import { createTrip, getTripDetail } from '../src/services/trips.js';
import { createBooking } from '../src/services/bookings.js';
import { createStop } from '../src/services/stops.js';
import { createShareLink, getSharedTrip } from '../src/services/share.js';
import { computeTripFingerprint } from '../src/services/itineraryOps.js';
import { computeItineraryFingerprint } from '../src/services/mcp/itineraryDraft.js';
import { copilotTripContext } from '../src/services/copilotTools.js';
import { createToken } from '../src/services/integrationTokens.js';
import { createTrippyMcpServer } from '../src/services/mcp/server.js';
import { resolvePlace } from '../src/services/placeResolver.js';
import { selectPhoto } from '../src/services/unsplash.js';
import stopRoutes from '../src/routes/stops.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

let tmpDir;
let owner;
let token;
let trip;
let dayId;
let server;
let baseUrl;
let stop;
let bookingStop;

const row = (id) => getDb().prepare('SELECT * FROM stops WHERE id = ?').get(id);

function patch(stopId, body) {
  return fetch(`${baseUrl}/api/stops/${stopId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: `auth_token=${token}` },
    body: JSON.stringify(body),
  });
}

async function mcpGetTrip() {
  const tokenId = createToken(owner.id, { name: 'tick', scopes: ['trips:read'] }).record.id;
  const mcp = createTrippyMcpServer({
    authInfo: { token: 'test', clientId: tokenId, scopes: ['trips:read'], extra: { userId: owner.id } },
    appUrl: 'http://localhost:5174',
    publicUrl: 'http://localhost:3002/mcp',
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'tick-client', version: '1.0.0' });
  await Promise.all([mcp.connect(serverTransport), client.connect(clientTransport)]);
  try {
    const result = await client.callTool({
      name: 'get_trip', arguments: { tripId: trip.id, include: ['days', 'stops', 'bookings'] },
    });
    return JSON.stringify(result);
  } finally {
    await client.close();
    await mcp.close();
  }
}

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-stop-tick-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  owner = authService.setup('tick-owner', 'password123', 'Tick Owner').user;
  token = authService.login('tick-owner', 'password123').token;
  trip = createTrip(owner.id, {
    title: 'London', startDate: '2099-11-01', endDate: '2099-11-02',
    destinations: [{ city: 'London', countryCode: 'GB' }],
  }).trip;
  dayId = getDb().prepare('SELECT id FROM days WHERE trip_id = ? ORDER BY date').get(trip.id).id;

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api', stopRoutes);
  app.use(errorHandler);
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

beforeEach(async () => {
  getDb().prepare('DELETE FROM stops').run();
  getDb().prepare('DELETE FROM bookings').run();
  stop = await createStop(owner.id, dayId, { title: 'Tate Modern', time: '14:00' });
  const booking = await createBooking(owner.id, trip.id, {
    type: 'hotel', title: 'Citadines', startDatetime: '2099-11-01T15:00', endDatetime: '2099-11-02T11:00', destination: 'London',
  });
  bookingStop = getDb().prepare('SELECT * FROM stops WHERE booking_id = ?').get(booking.id);
  vi.clearAllMocks();
});

describe('PATCH /api/stops/:stopId with done', () => {
  it('stamps the server clock on true and returns doneAt', async () => {
    const before = Date.now();
    const res = await patch(stop.id, { done: true });
    expect(res.status).toBe(200);
    const { stop: updated } = await res.json();
    expect(new Date(updated.doneAt).toISOString()).toBe(updated.doneAt);
    expect(new Date(updated.doneAt).getTime()).toBeGreaterThanOrEqual(before);
    expect(row(stop.id).done_at).toBe(updated.doneAt);
  });

  it('clears it on false', async () => {
    await patch(stop.id, { done: true });
    const res = await patch(stop.id, { done: false });
    expect((await res.json()).stop.doneAt).toBeNull();
    expect(row(stop.id).done_at).toBeNull();
  });

  it('writes only the column: no place lookup, no photo search, nothing else changed', async () => {
    const before = row(stop.id);
    await patch(stop.id, { done: true });
    expect(resolvePlace).not.toHaveBeenCalled();
    expect(selectPhoto).not.toHaveBeenCalled();
    const after = row(stop.id);
    const { done_at: doneAt, ...rest } = after;
    const { done_at: wasDoneAt, ...restBefore } = before;
    expect(doneAt).not.toBeNull();
    expect(wasDoneAt).toBeNull();
    expect(rest).toEqual(restBefore);
  });

  it('refuses a value that is not a boolean, and writes nothing', async () => {
    for (const bad of ['yes', 1, null, {}]) {
      const res = await patch(stop.id, { done: bad });
      expect(res.status).toBe(400);
    }
    expect(row(stop.id).done_at).toBeNull();
  });

  it('refuses a booking\'s own stop like every other edit, and leaves it unchanged', async () => {
    const before = row(bookingStop.id);
    const res = await patch(bookingStop.id, { done: true });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/belongs to its booking/);
    expect(row(bookingStop.id)).toEqual(before);
  });

  it('applies a tick that rides with another field', async () => {
    const res = await patch(stop.id, { done: true, note: 'Booked the 14:00 slot' });
    const { stop: updated } = await res.json();
    expect(updated.note).toBe('Booked the 14:00 slot');
    expect(updated.doneAt).not.toBeNull();
  });

  it('keeps the tick through an unrelated edit', async () => {
    await patch(stop.id, { done: true });
    const res = await patch(stop.id, { note: 'Later edit' });
    expect((await res.json()).stop.doneAt).toBe(row(stop.id).done_at);
    expect(row(stop.id).done_at).not.toBeNull();
  });

  it('is served as doneAt on the trip detail', async () => {
    await patch(stop.id, { done: true });
    const day = getTripDetail(trip.id, owner.id).days.find((d) => d.id === dayId);
    expect(day.stops.find((s) => s.id === stop.id).doneAt).toBe(row(stop.id).done_at);
    expect(day.stops.find((s) => s.id === bookingStop.id)?.doneAt ?? null).toBeNull();
  });
});

describe('the tick stays Today\'s alone', () => {
  it('changes neither fingerprint', async () => {
    const operations = [
      { action: 'update_stop', stopId: stop.id, note: 'x' },
      { action: 'order_day', dayId, order: [stop.id, bookingStop.id] },
    ];
    const tripBefore = computeTripFingerprint(trip.id);
    const itineraryBefore = computeItineraryFingerprint(trip.id, operations);
    await patch(stop.id, { done: true });
    expect(computeTripFingerprint(trip.id)).toBe(tripBefore);
    expect(computeItineraryFingerprint(trip.id, operations)).toBe(itineraryBefore);
    await patch(stop.id, { done: false });
    expect(computeTripFingerprint(trip.id)).toBe(tripBefore);
  });

  it('is absent from the public share, MCP get_trip and the co-pilot context', async () => {
    await patch(stop.id, { done: true });
    const stamp = row(stop.id).done_at;

    const { token: shareToken } = createShareLink(owner.id, trip.id);
    const shared = JSON.stringify(getSharedTrip(shareToken));
    expect(shared).toContain('Tate Modern');
    expect(shared).not.toMatch(/done_?at/i);
    expect(shared).not.toContain(stamp);

    const mcp = await mcpGetTrip();
    expect(mcp).toContain('Tate Modern');
    expect(mcp).not.toMatch(/done_?at/i);
    expect(mcp).not.toContain(stamp);

    const context = JSON.stringify(copilotTripContext(getTripDetail(trip.id, owner.id)));
    expect(context).toContain('Tate Modern');
    expect(context).not.toMatch(/done_?at/i);
    expect(context).not.toContain(stamp);
  });
});
