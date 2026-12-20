// Plan 39 (D-39-20): a booking's own stop is locked to its booking. The user-facing stop routes cannot
// edit it; they can still reorder it, change its photo and correct its pin. Remove on it hides its
// booking from the Plan (show in itinerary off) and keeps the booking. Booking sync, deleteBooking and
// "show in itinerary" still create, change and remove it.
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
    confidence: 0.9, providerId: 'osm:1', countryCode: 'JP',
  }),
}));
vi.mock('../src/services/unsplash.js', () => ({
  selectPhoto: vi.fn().mockResolvedValue(null),
  trackDownload: vi.fn(),
}));
vi.mock('../src/services/claude.js', () => ({
  generatePhotoDescriptor: vi.fn().mockResolvedValue(null),
}));

import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import * as authService from '../src/services/auth.js';
import { createTrip } from '../src/services/trips.js';
import { createBooking, updateBooking, deleteBooking } from '../src/services/bookings.js';
import { createStop, deleteStop, reorderStops, updateStop } from '../src/services/stops.js';
import stopRoutes from '../src/routes/stops.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

let tmpDir;
let owner;
let token;
let trip;
let day1;
let day2;
let server;
let baseUrl;

const row = (id) => getDb().prepare('SELECT * FROM stops WHERE id = ?').get(id);
const stopOf = (bookingId) => getDb().prepare('SELECT * FROM stops WHERE booking_id = ?').get(bookingId);

async function seedHotel(title = 'Hotel Gion') {
  const booking = await createBooking(owner.id, trip.id, {
    type: 'hotel', title, startDatetime: '2099-11-01T15:00', endDatetime: '2099-11-02T11:00', destination: 'Kyoto',
  });
  return { booking, stop: stopOf(booking.id) };
}

function call(method, path, body) {
  return fetch(`${baseUrl}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: `auth_token=${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-booking-stop-lock-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  owner = authService.setup('lock-owner', 'password123', 'Lock Owner').user;
  token = authService.login('lock-owner', 'password123').token;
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
  getDb().prepare('DELETE FROM stops').run();
  getDb().prepare('DELETE FROM bookings').run();
});

describe('a booking-linked stop through the user-facing stop routes (D-39-20)', () => {
  it('DELETE hides the booking from the Plan, keeps the booking, and ticking it again restores the stop', async () => {
    const { booking, stop } = await seedHotel();
    const res = await call('DELETE', `/stops/${stop.id}`);
    expect(res.status).toBe(200);
    expect(row(stop.id)).toBeUndefined();
    const kept = getDb().prepare('SELECT show_in_itinerary FROM bookings WHERE id = ?').get(booking.id);
    expect(kept.show_in_itinerary).toBe(0);
    // A later save of the booking leaves the stop absent.
    await updateBooking(owner.id, booking.id, { confirmationRef: 'ABC123' });
    expect(stopOf(booking.id)).toBeUndefined();
    await updateBooking(owner.id, booking.id, { showInItinerary: true });
    expect(stopOf(booking.id)).toBeTruthy();
  });

  it('DELETE on a native stop adopted by a booking removes that stop and hides the booking', async () => {
    const native = await createStop(owner.id, day1, { title: 'Hotel Gion', type: 'hotel' });
    const booking = await createBooking(owner.id, trip.id, {
      type: 'other', title: 'Hotel Gion', startDatetime: '2099-11-01T15:00', destination: 'Hotel Gion',
    });
    expect(row(native.id).booking_id).toBe(booking.id);
    const res = await call('DELETE', `/stops/${native.id}`);
    expect(res.status).toBe(200);
    expect(row(native.id)).toBeUndefined();
    expect(getDb().prepare('SELECT show_in_itinerary FROM bookings WHERE id = ?').get(booking.id).show_in_itinerary).toBe(0);
  });

  it('the raw deleteStop still refuses a booking stop', async () => {
    const { stop } = await seedHotel();
    expect(() => deleteStop(owner.id, stop.id)).toThrow(/belongs to its booking/);
    expect(row(stop.id)).toBeTruthy();
  });

  it.each([
    [{ title: 'Renamed' }], [{ type: 'food' }], [{ time: '09:00' }], [{ time: null }], [{ note: 'mine' }],
    [{ duration: '2h' }], [{ dayId: 'other' }], [{ locationQuery: 'Somewhere else' }],
  ])('refuses PATCH %j with a 409 and changes nothing', async (body) => {
    const { stop } = await seedHotel();
    const payload = body.dayId ? { dayId: day2 } : body;
    const before = row(stop.id);
    const res = await call('PATCH', `/stops/${stop.id}`, payload);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/belongs to its booking/);
    expect(row(stop.id)).toEqual(before);
  });

  it('still changes the photo, including the stored photo query', async () => {
    const { stop } = await seedHotel();
    const res = await call('PATCH', `/stops/${stop.id}`, {
      unsplashPhotoUrl: 'https://img/new.jpg',
      unsplashPhotoId: 'new1',
      photoAttribution: { photographer: 'P', photographerUrl: 'https://u/p', unsplashUrl: 'https://u/x' },
      photoQuery: 'ryokan courtyard',
    });
    expect(res.status).toBe(200);
    const after = row(stop.id);
    expect(after.unsplash_photo_url).toBe('https://img/new.jpg');
    expect(after.photo_query).toBe('ryokan courtyard');
    expect(after.photo_source).toBe('user');
    expect(after.booking_id).toBe(stop.booking_id);
    expect(after.title).toBe(stop.title);
    expect(after.note).toBe(stop.note);
  });

  it('still lets the map correct its pin (D-25-1)', async () => {
    const { stop } = await seedHotel();
    const res = await call('PATCH', `/stops/${stop.id}`, {
      lat: 35.01, lng: 135.77, coordinateSystem: 'wgs84', coordinateSource: 'user_pin',
      locationStatus: 'user_confirmed', locationConfidence: 1,
    });
    expect(res.status).toBe(200);
    expect(row(stop.id)).toMatchObject({ lat: 35.01, lng: 135.77, location_status: 'user_confirmed' });
  });

  it('still reorders it within its day', async () => {
    const { stop } = await seedHotel();
    const native = await createStop(owner.id, day1, { title: 'Nishiki Market', type: 'food' });
    const res = await call('POST', `/days/${day1}/stops/reorder`, { orderedStopIds: [native.id, stop.id] });
    expect(res.status).toBe(200);
    expect(row(native.id).sort_order).toBeLessThan(row(stop.id).sort_order);
  });

  it('leaves a native stop fully editable and removable', async () => {
    const native = await createStop(owner.id, day1, { title: 'Nishiki Market', type: 'food' });
    await updateStop(owner.id, native.id, { note: 'Go early', time: '09:00' });
    expect(row(native.id)).toMatchObject({ note: 'Go early', time: '09:00' });
    await updateStop(owner.id, native.id, { dayId: day2 });
    expect(row(native.id).day_id).toBe(day2);
    expect(deleteStop(owner.id, native.id)).toEqual({ ok: true });
    expect(row(native.id)).toBeUndefined();
  });
});

describe('the internal flows that own a booking stop are not blocked (D-39-20)', () => {
  it('booking sync still rewrites the stop when the booking is edited', async () => {
    const { booking, stop } = await seedHotel();
    await updateBooking(owner.id, booking.id, { title: 'Hotel Gion Renamed' });
    expect(row(stop.id).title).toBe('Hotel Gion Renamed');
  });

  it('turning "show in itinerary" off removes the stop and turning it on restores it', async () => {
    const { booking, stop } = await seedHotel();
    await updateBooking(owner.id, booking.id, { showInItinerary: false });
    expect(row(stop.id)).toBeUndefined();
    expect(stopOf(booking.id)).toBeUndefined();
    await updateBooking(owner.id, booking.id, { showInItinerary: true });
    expect(stopOf(booking.id)).toBeTruthy();
  });

  it('deleting the booking removes its stop', async () => {
    const { booking, stop } = await seedHotel();
    deleteBooking(owner.id, booking.id);
    expect(row(stop.id)).toBeUndefined();
  });

  it('reorderStops (service) keeps working on a day holding a booking stop', async () => {
    const { stop } = await seedHotel();
    const native = await createStop(owner.id, day1, { title: 'Nishiki Market', type: 'food' });
    reorderStops(owner.id, day1, [native.id, stop.id]);
    expect(row(native.id).sort_order).toBe(1);
  });
});
