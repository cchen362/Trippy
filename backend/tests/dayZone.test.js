// Plan 41 W2 (D-41-2, F-41-36): the zone a trip day is lived in, derived on /detail and never stored.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn().mockResolvedValue({
    lat: null, lng: null, resolvedName: null, resolvedAddress: null,
    coordinateSystem: 'wgs84', coordinateSource: 'nominatim', locationStatus: 'unresolved',
    confidence: 0, providerId: null, countryCode: null,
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
import { deriveDayZone } from '../src/services/dayZone.js';
import { getSharedTrip, createShareLink } from '../src/services/share.js';

let tmpDir;
let owner;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-day-zone-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  owner = authService.setup('zone-owner', 'password123', 'Zone Owner').user;
});

afterAll(() => {
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

const flight = (id, startDatetime, endDatetime, originTz, destinationTz, origin, destination) => ({
  id, type: 'flight', confirmationRef: 'DEMO01', origin, destination, startDatetime, endDatetime, originTz, destinationTz,
  detailsJson: {},
});

describe('deriveDayZone', () => {
  it('prefers tonight\'s hotel, then a landing, then a departure, then a stop, then the country, then the previous day', () => {
    const hotel = { type: 'hotel', originTz: 'Europe/London', destinationTz: null, detailsJson: {} };
    const landing = [[flight('a', '2027-02-01T01:00', '2027-02-01T09:00', 'Asia/Dubai', 'Asia/Tokyo', 'DXB', 'NRT')]];
    const leaving = [[flight('b', '2027-02-01T20:00', '2027-02-02T06:00', 'Europe/Paris', 'Asia/Dubai', 'CDG', 'DXB')]];
    const stops = [{ bookingId: null, lat: 40.7128, lng: -74.006, coordinateSystem: 'wgs84' }];
    const base = { date: '2027-02-01', countryCode: 'JP', previousZone: 'Asia/Kolkata' };
    expect(deriveDayZone({ ...base, activeHotel: hotel, chains: landing, stops })).toBe('Europe/London');
    expect(deriveDayZone({ ...base, chains: [...landing, ...leaving], stops })).toBe('Asia/Tokyo');
    expect(deriveDayZone({ ...base, chains: leaving, stops })).toBe('Europe/Paris');
    expect(deriveDayZone({ ...base, stops })).toBe('America/New_York');
    expect(deriveDayZone(base)).toBe('Asia/Tokyo');
    expect(deriveDayZone({ ...base, countryCode: 'CN' })).toBe('Asia/Kolkata');
    expect(deriveDayZone({ date: '2027-02-01', countryCode: 'CN' })).toBeNull();
  });

  it('reads the zone of the last leg of a journey, never a connection', () => {
    const chains = [[
      flight('a', '2027-01-23T21:00', '2027-01-24T01:00', 'Asia/Singapore', 'Asia/Dubai', 'SIN', 'DXB'),
      flight('b', '2027-01-24T03:10', '2027-01-24T07:10', 'Asia/Dubai', 'Europe/London', 'DXB', 'LHR'),
    ]];
    expect(deriveDayZone({ date: '2027-01-24', chains })).toBe('Europe/London');
    expect(deriveDayZone({ date: '2027-01-23', chains })).toBe('Asia/Singapore');
    expect(deriveDayZone({ date: '2027-01-25', chains })).toBeNull();
  });

  it('skips a booking\'s own stop and a stop with no pin, and reads a GCJ-02 pin in China', () => {
    const stops = [
      { bookingId: 'x', lat: 35.68, lng: 139.69, coordinateSystem: 'wgs84' },
      { bookingId: null, lat: null, lng: null },
      { bookingId: null, lat: 30.66, lng: 104.07, coordinateSystem: 'gcj02' },
    ];
    expect(deriveDayZone({ date: '2027-03-01', stops })).toBe('Asia/Shanghai');
  });

  it('ignores a name the platform does not know', () => {
    const hotel = { type: 'hotel', originTz: 'Mars/Olympus', destinationTz: null, detailsJson: {} };
    expect(deriveDayZone({ date: '2027-03-01', activeHotel: hotel, previousZone: 'Asia/Tokyo' })).toBe('Asia/Tokyo');
  });
});

describe('timeZone on /detail', () => {
  it('reads the London trip as Singapore, London for five days, then Singapore again', async () => {
    const { trip } = createTrip(owner.id, {
      title: 'London Business Trip', startDate: '2027-01-23', endDate: '2027-01-29',
      destinations: [{ city: 'London', countryCode: 'GB' }],
    });
    const ref = { confirmationRef: 'DEMO01' };
    await createBooking(owner.id, trip.id, {
      type: 'flight', title: 'EK 355', ...ref, origin: 'SIN - Singapore Changi', destination: 'DXB - Dubai',
      startDatetime: '2027-01-23T21:00', endDatetime: '2027-01-24T01:00', originTz: 'Asia/Singapore', destinationTz: 'Asia/Dubai',
    });
    await createBooking(owner.id, trip.id, {
      type: 'flight', title: 'EK007', ...ref, origin: 'DXB', destination: 'LHR',
      startDatetime: '2027-01-24T03:10', endDatetime: '2027-01-24T07:10', originTz: 'Asia/Dubai', destinationTz: 'Europe/London',
    });
    await createBooking(owner.id, trip.id, {
      type: 'hotel', title: 'Citadines Barbican', destination: '7-21 Goswell Rd., London EC1M 7AH, UK',
      startDatetime: '2027-01-24T09:30', endDatetime: '2027-01-28T11:00', originTz: 'Europe/London',
    });
    await createBooking(owner.id, trip.id, {
      type: 'flight', title: 'EK010', ...ref, origin: 'LGW', destination: 'DXB',
      startDatetime: '2027-01-28T20:25', endDatetime: '2027-01-29T07:20', originTz: 'Europe/London', destinationTz: 'Asia/Dubai',
    });
    await createBooking(owner.id, trip.id, {
      type: 'flight', title: 'EK352', ...ref, origin: 'DXB', destination: 'SIN',
      startDatetime: '2027-01-29T10:05', endDatetime: '2027-01-29T21:45', originTz: 'Asia/Dubai', destinationTz: 'Asia/Singapore',
    });

    const days = getTripDetail(trip.id, owner.id).days;
    expect(days.map((d) => [d.date.slice(8), d.timeZone])).toEqual([
      ['23', 'Asia/Singapore'],
      ['24', 'Europe/London'],
      ['25', 'Europe/London'],
      ['26', 'Europe/London'],
      ['27', 'Europe/London'],
      ['28', 'Europe/London'],
      ['29', 'Asia/Singapore'],
    ]);

    const { token } = createShareLink(owner.id, trip.id);
    expect(JSON.stringify(getSharedTrip(token))).not.toMatch(/timeZone/);
  });

  it('answers a bare day from a pinned stop, a single-zone country, the previous day, or nothing', async () => {
    const { trip } = createTrip(owner.id, {
      title: 'Bare Days', startDate: '2027-05-01', endDate: '2027-05-05',
      destinations: [{ city: 'Tokyo', countryCode: 'JP' }],
    });
    const ids = getDb().prepare('SELECT id FROM days WHERE trip_id = ? ORDER BY date').all(trip.id).map((r) => r.id);
    const db = getDb();
    const setCountry = db.prepare('UPDATE days SET city_override = ?, city_override_country = ? WHERE id = ?');
    // An override names a day's country first. Day 1: no seeded country and no stop, so nothing answers.
    // Day 2: a pinned stop in New York. Day 3: Japan alone.
    // Day 4: China, which has two offsets and cannot answer, so it takes day 3. Day 5: China again.
    setCountry.run(null, null, ids[0]);
    setCountry.run(null, null, ids[1]);
    setCountry.run('Tokyo', 'JP', ids[2]);
    setCountry.run('Chengdu', 'CN', ids[3]);
    setCountry.run('Chengdu', 'CN', ids[4]);
    db.prepare('UPDATE days SET city = \'\', city_country = NULL WHERE trip_id = ?').run(trip.id);
    db.prepare(`
      INSERT INTO stops (day_id, title, type, lat, lng, coordinate_system, sort_order)
      VALUES (?, 'Met Museum', 'activity', 40.7794, -73.9632, 'wgs84', 0)
    `).run(ids[1]);

    const zones = getTripDetail(trip.id, owner.id).days.map((d) => d.timeZone);
    expect(zones).toEqual([null, 'America/New_York', 'Asia/Tokyo', 'Asia/Tokyo', 'Asia/Tokyo']);
  });
});
