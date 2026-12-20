// Plan 39 W3b (D-39-18): updating a stop keeps an absent time, clears a null time to SQL NULL, sets an
// "HH:MM" time, and refuses anything else. Everything else on the row is proven untouched, and no
// provider is called when only the time changes. The co-pilot's proposal path is covered too.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import express from 'express';
import cookieParser from 'cookie-parser';

vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn().mockResolvedValue({
    lat: 30.0, lng: 120.0, resolvedName: 'Resolved Place', resolvedAddress: 'Some Address',
    coordinateSystem: 'wgs84', coordinateSource: 'nominatim', locationStatus: 'resolved',
    confidence: 0.9, providerId: 'osm:1', countryCode: 'CN',
  }),
}));
vi.mock('../src/services/unsplash.js', () => ({
  selectPhoto: vi.fn().mockResolvedValue(null),
  trackDownload: vi.fn(),
}));
vi.mock('../src/services/claude.js', () => ({
  generatePhotoDescriptor: vi.fn().mockResolvedValue(null),
}));

import { resolvePlace } from '../src/services/placeResolver.js';
import { selectPhoto } from '../src/services/unsplash.js';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import * as authService from '../src/services/auth.js';
import { createTrip } from '../src/services/trips.js';
import { updateStop, reorderStops, STOP_TIME_RE } from '../src/services/stops.js';
import { COPILOT_RULES, validateOperations } from '../src/services/itineraryOps.js';
import stopRoutes from '../src/routes/stops.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const { createProposal, applyProposal } = await import('../src/services/copilotProposals.js');

let tmpDir;
let owner;
let token;
let trip;
let day1;
let day2;
let server;
let baseUrl;

function seedPinnedStop(dayId, { title = 'Gion walk', time = '14:00', sortOrder = 1, status = 'user_confirmed' } = {}) {
  return getDb().prepare(`
    INSERT INTO stops (
      day_id, title, type, sort_order, time, note, duration, estimated_cost, best_time,
      lat, lng, location_status, coordinate_source, coordinate_system, provider_id, resolved_name,
      resolved_address, location_confidence, country_code, location_query,
      unsplash_photo_url, unsplash_photo_id, photo_attribution_json, photo_source, photo_query, scene_type
    ) VALUES (?, ?, 'experience', ?, ?, 'Bring cash', '~2h', '1000', 'dusk',
      35.0, 135.7, ?, 'nominatim', 'wgs84', 'osm:9', 'Gion',
      'Kyoto', 0.9, 'JP', ?,
      'https://img/x.jpg', 'ph1', '{"name":"A"}', 'user', 'gion lanterns', 'landmark')
    RETURNING id
  `).get(dayId, title, sortOrder, time, status, title).id;
}

const row = (id) => getDb().prepare('SELECT * FROM stops WHERE id = ?').get(id);
const withoutTime = ({ time: _time, ...rest }) => rest;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-stop-time-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  owner = authService.setup('time-owner', 'password123', 'Time Owner').user;
  token = authService.login('time-owner', 'password123').token;
  trip = createTrip(owner.id, {
    title: 'Kyoto', startDate: '2099-11-01', endDate: '2099-11-02',
    destinations: [{ city: 'Kyoto', countryCode: 'JP' }],
  }).trip;
  [day1, day2] = getDb().prepare('SELECT id FROM days WHERE trip_id = ? ORDER BY date').all(trip.id).map((r) => r.id);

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

beforeEach(() => {
  resolvePlace.mockClear();
  selectPhoto.mockClear();
});

describe('updateStop time rule (D-39-18)', () => {
  it('null clears the time to SQL NULL and changes nothing else, with no provider call', async () => {
    const id = seedPinnedStop(day1);
    const before = row(id);
    const stop = await updateStop(owner.id, id, { time: null });
    const after = row(id);
    expect(after.time).toBeNull();
    expect(stop.time).toBeNull();
    expect(withoutTime(after)).toEqual(withoutTime(before));
    expect(resolvePlace).not.toHaveBeenCalled();
    expect(selectPhoto).not.toHaveBeenCalled();
  });

  it('clears the time of an unconfirmed, already-resolved pin without a lookup too', async () => {
    const id = seedPinnedStop(day1, { status: 'resolved' });
    const before = row(id);
    await updateStop(owner.id, id, { time: null });
    expect(row(id).time).toBeNull();
    expect(withoutTime(row(id))).toEqual(withoutTime(before));
    expect(resolvePlace).not.toHaveBeenCalled();
  });

  it('"HH:MM" sets a time on a flexible stop and changes nothing else', async () => {
    const id = seedPinnedStop(day1, { time: null });
    const before = row(id);
    await updateStop(owner.id, id, { time: '09:30' });
    const after = row(id);
    expect(after.time).toBe('09:30');
    expect(withoutTime(after)).toEqual(withoutTime(before));
    expect(resolvePlace).not.toHaveBeenCalled();
  });

  it('an absent time is kept by a note edit, a move to another day, and a reorder', async () => {
    const id = seedPinnedStop(day1);
    const sibling = seedPinnedStop(day1, { title: 'Sibling', time: '18:45', sortOrder: 2 });
    await updateStop(owner.id, id, { note: 'x' });
    expect(row(id).time).toBe('14:00');
    await updateStop(owner.id, id, { dayId: day2 });
    expect(row(id).time).toBe('14:00');
    expect(row(id).day_id).toBe(day2);
    const timesBefore = getDb().prepare('SELECT id, time FROM stops WHERE day_id = ? ORDER BY id').all(day1);
    const ids = getDb().prepare('SELECT id FROM stops WHERE day_id = ? ORDER BY sort_order ASC, created_at ASC').all(day1).map((r) => r.id);
    reorderStops(owner.id, day1, ids.reverse());
    expect(getDb().prepare('SELECT id, time FROM stops WHERE day_id = ? ORDER BY id').all(day1)).toEqual(timesBefore);
    expect(row(sibling).time).toBe('18:45');
    expect(row(id).time).toBe('14:00');
  });

  it.each([[''], ['25:00'], ['9:30'], ['24:00'], ['12:60'], [930], [true], [{}]])('refuses %j with a 400 and leaves the row untouched', async (bad) => {
    const id = seedPinnedStop(day1);
    const before = row(id);
    await expect(updateStop(owner.id, id, { time: bad })).rejects.toMatchObject({ status: 400, message: 'Stop time must be 24-hour "HH:MM" or null.' });
    expect(row(id)).toEqual(before);
    expect(resolvePlace).not.toHaveBeenCalled();
  });

  it('the route PATCH /stops/:id clears a time with null and refuses ""', async () => {
    const id = seedPinnedStop(day1);
    const patch = (body) => fetch(`${baseUrl}/api/stops/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `auth_token=${token}` },
      body: JSON.stringify(body),
    });
    const before = row(id);
    const cleared = await patch({ time: null });
    expect(cleared.status).toBe(200);
    expect((await cleared.json()).stop.time).toBeNull();
    expect(row(id).time).toBeNull();
    expect(withoutTime(row(id))).toEqual(withoutTime(before));
    const bad = await patch({ time: '' });
    expect(bad.status).toBe(400);
    expect(row(id).time).toBeNull();
  });
});

describe('a time or note edit never moves a pin whose stored query differs from its title (D-39-18)', () => {
  function seedChaotianmen() {
    const id = seedPinnedStop(day1, { title: 'Chaotianmen Square', status: 'resolved' });
    getDb().prepare("UPDATE stops SET location_query = 'Chongqing Chaotianmen Square' WHERE id = ?").run(id);
    return id;
  }

  it.each([[{ time: null }], [{ note: 'x' }], [{ time: '10:00' }], [{ duration: '1h' }]])('%j leaves every location column alone', async (input) => {
    const id = seedChaotianmen();
    const before = row(id);
    await updateStop(owner.id, id, input);
    const after = row(id);
    expect(resolvePlace).not.toHaveBeenCalled();
    for (const col of ['lat', 'lng', 'location_query', 'resolved_name', 'provider_id', 'location_status', 'coordinate_source']) {
      expect(after[col]).toEqual(before[col]);
    }
    const { time: _t, note: _n, duration: _d, ...rest } = after;
    const { time: _bt, note: _bn, duration: _bd, ...restBefore } = before;
    expect(rest).toEqual(restBefore);
  });

  it('a day move leaves the pin alone', async () => {
    const id = seedChaotianmen();
    const before = row(id);
    await updateStop(owner.id, id, { dayId: day2 });
    expect(resolvePlace).not.toHaveBeenCalled();
    expect(row(id).lat).toBe(before.lat);
    expect(row(id).location_query).toBe(before.location_query);
  });

  it('a title change still re-resolves', async () => {
    const id = seedChaotianmen();
    await updateStop(owner.id, id, { title: 'Hongyadong' });
    expect(resolvePlace).toHaveBeenCalled();
    expect(row(id).location_query).toBe('Hongyadong');
  });
});

describe('co-pilot proposals (D-39-18)', () => {
  it('applying update_stop with time null clears the time to NULL and leaves the rest', async () => {
    const id = seedPinnedStop(day1);
    const before = row(id);
    const { proposalId } = createProposal({
      tripId: trip.id, userId: owner.id, messageId: null,
      operations: [{ action: 'update_stop', stopId: id, fields: { time: null } }],
    });
    await applyProposal({ tripId: trip.id, userId: owner.id, proposalId });
    const after = row(id);
    expect(after.time).toBeNull();
    expect(withoutTime(after)).toEqual(withoutTime(before));
  });

  it('keeps its invalid_time wording byte-identical', () => {
    const id = seedPinnedStop(day1);
    const verdict = validateOperations([{ action: 'update_stop', stopId: id, fields: { time: '2pm' } }], trip.id, COPILOT_RULES);
    expect(verdict.ok).toBe(false);
    expect(verdict.issues[0]).toMatchObject({ code: 'invalid_time' });
    expect(verdict.issues[0].message).toMatch(/\(update_stop\) time must be 24-hour "HH:MM" or null\.$/);
  });
});

describe('the one time pattern', () => {
  it('accepts 00:00 to 23:59 only', () => {
    expect(STOP_TIME_RE.test('00:00')).toBe(true);
    expect(STOP_TIME_RE.test('23:59')).toBe(true);
    expect(STOP_TIME_RE.test('24:00')).toBe(false);
  });
});
