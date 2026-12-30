import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

// Plan 26 W4.3: updateDayCityOverride -> resolveOverrideCountry awaits resolvePlace, which
// would otherwise attempt a real network lookup. resolvePlace is used by trips.js ONLY
// through resolveOverrideCountry, so mocking it here is safe for every other test in this
// file (vi.hoisted required — see the identical pattern/reasoning in discovery.test.js).
const { mockResolvePlace } = vi.hoisted(() => ({ mockResolvePlace: vi.fn() }));
vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: mockResolvePlace,
}));

import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import * as authService from '../src/services/auth.js';
import {
  createTrip, updateTrip, listDaysForTrip, getDayGeo, listBookingsForTrip, buildTripScopes,
  listTripScopes, getTripDetail, listTripsForUser, boundsCentroid, updateDayCityOverride,
  resolveCountryForCityText, suggestCountryForDestinationText,
} from '../src/services/trips.js';
import { createBooking, listBookings } from '../src/services/bookings.js';
import { getMapConfigsForTrip } from '../src/services/mapData.js';
import { createExpense } from '../src/services/expenses.js';
import { createShareLink, getSharedTrip } from '../src/services/share.js';
import { canonicalGeoKey } from '../src/utils/geoIdentity.js';

let tmpDir;
let owner;

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-trips-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  owner = authService.setup('owner', 'password123', 'Trip Owner').user;
});

afterEach(() => {
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

function makeTrip(overrides = {}) {
  return createTrip(owner.id, {
    title: 'Sichuan Trip',
    destinations: ['Chengdu'],
    destinationCountries: ['CN'],
    startDate: '2026-09-10',
    endDate: '2026-09-20',
    travellers: 'solo',
    interestTags: [],
    pace: 'moderate',
    ...overrides,
  });
}

function dayIdFor(tripId, date) {
  return getDb().prepare('SELECT id FROM days WHERE trip_id = ? AND date = ?').get(tripId, date).id;
}

function addStopOnDate(tripId, date) {
  const dayId = dayIdFor(tripId, date);
  getDb().prepare(`
    INSERT INTO stops (day_id, title, type) VALUES (?, 'Test Stop', 'explore')
  `).run(dayId);
}

function insertHotelBooking(tripId, { checkIn, checkOut, detailsJson, title = 'Hotel' }) {
  getDb().prepare(`
    INSERT INTO bookings (trip_id, type, title, start_datetime, end_datetime, details_json)
    VALUES (?, 'hotel', ?, ?, ?, ?)
  `).run(tripId, title, checkIn, checkOut, JSON.stringify(detailsJson));
}

describe('updateTrip — end-date extend/shorten (existing behavior, parity coverage)', () => {
  it('extends the trip end date and auto-creates new day rows seeded with the default city', () => {
    const trip = makeTrip();
    const updated = updateTrip(owner.id, trip.trip.id, { endDate: '2026-09-23' });

    expect(updated.trip.endDate).toBe('2026-09-23');
    const newDates = updated.days.filter((d) => d.date > '2026-09-20').map((d) => d.date);
    expect(newDates).toEqual(['2026-09-21', '2026-09-22', '2026-09-23']);
    expect(updated.days.find((d) => d.date === '2026-09-21').city).toBe('Chengdu');
  });

  it('shortens the trip end date and deletes the removed day rows when they have no stops', () => {
    const trip = makeTrip();
    const updated = updateTrip(owner.id, trip.trip.id, { endDate: '2026-09-15' });

    expect(updated.trip.endDate).toBe('2026-09-15');
    expect(updated.days.some((d) => d.date > '2026-09-15')).toBe(false);
  });

  it('blocks shortening the end date when a removed day has stops', () => {
    const trip = makeTrip();
    addStopOnDate(trip.trip.id, '2026-09-18');

    expect(() => updateTrip(owner.id, trip.trip.id, { endDate: '2026-09-15' }))
      .toThrow(/Cannot shorten trip.*2026-09-18/);
  });
});

describe('updateTrip — start-date extend/shorten (M4)', () => {
  it('extends the trip start date backward and auto-creates new day rows seeded with the default city', () => {
    const trip = makeTrip();
    const updated = updateTrip(owner.id, trip.trip.id, { startDate: '2026-09-07' });

    expect(updated.trip.startDate).toBe('2026-09-07');
    const newDates = updated.days.filter((d) => d.date < '2026-09-10').map((d) => d.date).sort();
    expect(newDates).toEqual(['2026-09-07', '2026-09-08', '2026-09-09']);
    expect(updated.days.find((d) => d.date === '2026-09-07').city).toBe('Chengdu');
  });

  it('shortens the trip start date and deletes the removed day rows when they have no stops', () => {
    const trip = makeTrip();
    const updated = updateTrip(owner.id, trip.trip.id, { startDate: '2026-09-13' });

    expect(updated.trip.startDate).toBe('2026-09-13');
    expect(updated.days.some((d) => d.date < '2026-09-13')).toBe(false);
  });

  it('blocks shortening the start date when a removed day has stops', () => {
    const trip = makeTrip();
    addStopOnDate(trip.trip.id, '2026-09-11');

    expect(() => updateTrip(owner.id, trip.trip.id, { startDate: '2026-09-13' }))
      .toThrow(/Cannot shorten trip.*2026-09-11/);
  });

  it('is a no-op when startDate equals the existing start date', () => {
    const trip = makeTrip();
    const updated = updateTrip(owner.id, trip.trip.id, { startDate: '2026-09-10' });
    expect(updated.trip.startDate).toBe('2026-09-10');
    expect(updated.days).toHaveLength(11); // unchanged day count
  });
});

function rawDay(tripId, date) {
  return getDb().prepare('SELECT city, city_country FROM days WHERE trip_id = ? AND date = ?').get(tripId, date);
}

describe('createTrip — paired destinations (Plan 6 Wave 1)', () => {
  it('accepts destinations as {city, countryCode} pairs and seeds city_country from the first pair', () => {
    const trip = createTrip(owner.id, {
      title: 'Multi-city Trip',
      destinations: [{ city: 'Chengdu', countryCode: 'CN' }, { city: 'Chongqing', countryCode: 'CN' }],
      startDate: '2026-09-10',
      endDate: '2026-09-12',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });

    expect(trip.trip.destinations).toEqual(['Chengdu', 'Chongqing']);
    expect(trip.trip.destinationCountries).toEqual(['CN', 'CN']);
    const day = rawDay(trip.trip.id, '2026-09-10');
    expect(day.city).toBe('Chengdu');
    expect(day.city_country).toBe('CN');
  });

  it('still accepts the legacy string-array destinations shape', () => {
    const trip = makeTrip();
    const day = rawDay(trip.trip.id, '2026-09-10');
    expect(day.city).toBe('Chengdu');
    expect(day.city_country).toBe('CN');
  });
});

describe('updateTrip — extension seeding from the adjacent day (Plan 6 Wave 1)', () => {
  it("seeds a forward extension from the current last day's pair, not destinations[0]", () => {
    const trip = makeTrip(); // destinations ['Chengdu'] / ['CN'], 2026-09-10..20
    // Simulate the last day's resolved identity having diverged from the trip's first destination.
    getDb().prepare('UPDATE days SET city = ?, city_country = ? WHERE trip_id = ? AND date = ?')
      .run('Chongqing', 'CN', trip.trip.id, '2026-09-20');

    const updated = updateTrip(owner.id, trip.trip.id, { endDate: '2026-09-22' });
    const newDay = updated.days.find((d) => d.date === '2026-09-21');
    expect(newDay.city).toBe('Chongqing');
    expect(rawDay(trip.trip.id, '2026-09-21').city_country).toBe('CN');
  });

  it("seeds a backward extension from the current first day's pair, not destinations[0]", () => {
    const trip = makeTrip();
    getDb().prepare('UPDATE days SET city = ?, city_country = ? WHERE trip_id = ? AND date = ?')
      .run('Macau', 'MO', trip.trip.id, '2026-09-10');

    const updated = updateTrip(owner.id, trip.trip.id, { startDate: '2026-09-08' });
    const newDay = updated.days.find((d) => d.date === '2026-09-09');
    expect(newDay.city).toBe('Macau');
    expect(rawDay(trip.trip.id, '2026-09-09').city_country).toBe('MO');
  });
});

// F-45-24 (Plan 45): each end of the range used to be moved by itself, so a trip moved clear of its old dates kept the gap.
describe('updateTrip — both dates moved', () => {
  const dates = (tripId) => getDb().prepare('SELECT date FROM days WHERE trip_id = ? ORDER BY date').all(tripId).map((d) => d.date);
  const stored = (tripId) => ({
    trip: getDb().prepare('SELECT * FROM trips WHERE id = ?').get(tripId),
    days: getDb().prepare('SELECT * FROM days WHERE trip_id = ? ORDER BY date').all(tripId),
    scopes: getDb().prepare('SELECT * FROM trip_scopes WHERE trip_id = ? ORDER BY position').all(tripId),
    stops: getDb().prepare('SELECT s.* FROM stops s JOIN days d ON d.id = s.day_id WHERE d.trip_id = ? ORDER BY s.id').all(tripId),
  });

  // 8 to 11 April, opening in Chengdu and closing in Macau, so a seed shows which end it came from.
  let tripId;
  beforeEach(() => {
    tripId = makeTrip({ startDate: '2026-04-08', endDate: '2026-04-11' }).trip.id;
    getDb().prepare("UPDATE days SET city = 'Macau', city_country = 'MO' WHERE trip_id = ? AND date = '2026-04-11'").run(tripId);
  });

  it('later without overlap: one day per new date, seeded from the old last day', () => {
    const updated = updateTrip(owner.id, tripId, { startDate: '2026-04-20', endDate: '2026-04-22' });

    expect(updated.trip).toMatchObject({ startDate: '2026-04-20', endDate: '2026-04-22' });
    expect(dates(tripId)).toEqual(['2026-04-20', '2026-04-21', '2026-04-22']);
    for (const date of dates(tripId)) expect(rawDay(tripId, date)).toEqual({ city: 'Macau', city_country: 'MO' });
  });

  it('earlier without overlap: one day per new date, seeded from the old first day', () => {
    const updated = updateTrip(owner.id, tripId, { startDate: '2026-03-30', endDate: '2026-04-01' });

    expect(updated.trip).toMatchObject({ startDate: '2026-03-30', endDate: '2026-04-01' });
    expect(dates(tripId)).toEqual(['2026-03-30', '2026-03-31', '2026-04-01']);
    for (const date of dates(tripId)) expect(rawDay(tripId, date)).toEqual({ city: 'Chengdu', city_country: 'CN' });
  });

  it.each([
    ['later', '2026-04-10', '2026-04-13', ['2026-04-10', '2026-04-11'], { city: 'Macau', city_country: 'MO' }],
    ['earlier', '2026-04-06', '2026-04-09', ['2026-04-08', '2026-04-09'], { city: 'Chengdu', city_country: 'CN' }],
  ])('%s with a partial overlap: the shared days stay the same rows with their stops', (_, startDate, endDate, shared, seed) => {
    addStopOnDate(tripId, shared[0]);
    const before = stored(tripId);

    updateTrip(owner.id, tripId, { startDate, endDate });

    const after = stored(tripId);
    expect(after.days).toHaveLength(4);
    expect([after.days[0].date, after.days[3].date]).toEqual([startDate, endDate]);
    expect(after.days.filter((d) => shared.includes(d.date))).toEqual(before.days.filter((d) => shared.includes(d.date)));
    expect(after.stops).toEqual(before.stops);
    for (const day of after.days.filter((d) => !shared.includes(d.date))) expect(day).toMatchObject(seed);
  });

  it.each([
    ['later without overlap', { startDate: '2026-04-20', endDate: '2026-04-22' }],
    ['earlier without overlap', { startDate: '2026-03-30', endDate: '2026-04-01' }],
    ['extended at one end and shortened over the stop at the other', { startDate: '2026-04-05', endDate: '2026-04-08' }],
  ])('refuses to drop a day that holds a stop and leaves the whole trip unchanged: %s', (_, range) => {
    addStopOnDate(tripId, '2026-04-09');
    const before = stored(tripId);

    expect(() => updateTrip(owner.id, tripId, {
      ...range, title: 'Renamed', destinations: [{ city: 'Tokyo', countryCode: 'JP' }],
    })).toThrow(expect.objectContaining({ status: 400, message: 'Cannot shorten trip — 2026-04-09 has stops. Remove them first.' }));

    expect(stored(tripId)).toEqual(before);
  });

  it('refuses an end before the start and leaves the trip unchanged', () => {
    const before = stored(tripId);
    expect(() => updateTrip(owner.id, tripId, { endDate: '2026-04-07' }))
      .toThrow(expect.objectContaining({ status: 400, message: 'endDate must be on or after startDate' }));
    expect(stored(tripId)).toEqual(before);
  });

  it('the next date change clears days an earlier move left outside the trip', () => {
    getDb().prepare("INSERT INTO days (trip_id, date, city) VALUES (?, '2026-04-05', 'Chengdu')").run(tripId);
    updateTrip(owner.id, tripId, { endDate: '2026-04-12' });
    expect(dates(tripId)).toEqual(['2026-04-08', '2026-04-09', '2026-04-10', '2026-04-11', '2026-04-12']);
  });
});

describe('deriveDayGeo / listDaysForTrip resolvedCountry (Plan 6 Wave 2)', () => {
  it('China-only trip: every day resolves the seeded country (regression anchor)', () => {
    const trip = makeTrip();
    const days = listDaysForTrip(trip.trip.id, owner.id, []);
    expect(days.every((d) => d.resolvedCity === 'Chengdu' && d.resolvedCountry === 'CN')).toBe(true);
  });

  it('carries the pair forward from the previous day when a later day has no seed country', () => {
    const trip = makeTrip();
    const db = getDb();
    // A hotel booking (layer 2) is what actually moves a day's resolved city mid-trip —
    // the previous-day layer (4) outranks the seed (5), so only override/hotel/transit
    // evidence can make a day diverge from what the day before it resolved to.
    db.prepare(`
      INSERT INTO bookings (trip_id, type, title, start_datetime, end_datetime, details_json)
      VALUES (?, 'hotel', 'Chongqing Hotel', '2026-09-11T15:00', '2026-09-12T11:00', ?)
    `).run(trip.trip.id, JSON.stringify({ city: 'Chongqing', countryCode: 'CN' }));
    db.prepare('UPDATE days SET city_country = NULL WHERE trip_id = ? AND date = ?')
      .run(trip.trip.id, '2026-09-12');

    const bookings = db.prepare('SELECT * FROM bookings WHERE trip_id = ?').all(trip.trip.id)
      .map((row) => ({
        type: row.type,
        startDatetime: row.start_datetime,
        endDatetime: row.end_datetime,
        detailsJson: JSON.parse(row.details_json),
      }));

    const days = listDaysForTrip(trip.trip.id, owner.id, bookings);
    const day11 = days.find((d) => d.date === '2026-09-11');
    const day12 = days.find((d) => d.date === '2026-09-12');
    expect(day11.resolvedCity).toBe('Chongqing');
    expect(day11.resolvedCountry).toBe('CN');
    expect(day12.resolvedCity).toBe('Chongqing'); // carried forward from 09-11
    expect(day12.resolvedCountry).toBe('CN'); // carried forward despite the null seed country
  });

  it('city and country may come from different layers: override city with no country falls through to the active hotel country', () => {
    const trip = makeTrip();
    const db = getDb();
    db.prepare('UPDATE days SET city_override = ? WHERE trip_id = ? AND date = ?')
      .run('Melaka', trip.trip.id, '2026-09-10');
    db.prepare(`
      INSERT INTO bookings (trip_id, type, title, start_datetime, end_datetime, details_json)
      VALUES (?, 'hotel', 'Melaka Hotel', '2026-09-10T15:00', '2026-09-11T11:00', ?)
    `).run(trip.trip.id, JSON.stringify({ city: 'Melaka', countryCode: 'MY' }));

    const bookings = db.prepare('SELECT * FROM bookings WHERE trip_id = ?').all(trip.trip.id)
      .map((row) => ({
        type: row.type,
        startDatetime: row.start_datetime,
        endDatetime: row.end_datetime,
        detailsJson: JSON.parse(row.details_json),
      }));

    const days = listDaysForTrip(trip.trip.id, owner.id, bookings);
    const day10 = days.find((d) => d.date === '2026-09-10');
    expect(day10.resolvedCity).toBe('Melaka'); // override wins city
    expect(day10.resolvedCountry).toBe('MY'); // no country on the override — falls through to the hotel
    // Plan 26 W4.1: additive layer-source signal — city and country come from different
    // layers here, and that's the CORRECT case (owner decision D-26-2 test-pins this: the
    // decline rule downstream must not fire just because sources differ).
    expect(day10.resolvedCitySource).toBe('override');
    expect(day10.resolvedCountrySource).toBe('hotel');
    expect(day10.resolvedCountryEvidenceCity).toBe('Melaka'); // hotel's own city agrees with the override
  });

  it('missing-country trip: a null-country day falls through the whole precedence to null', () => {
    const trip = createTrip(owner.id, {
      title: 'KL Trip',
      destinations: ['Kuala Lumpur'],
      destinationCountries: [],
      startDate: '2026-10-01',
      endDate: '2026-10-01',
      travellers: 'couple',
      interestTags: [],
      pace: 'moderate',
    });
    const days = listDaysForTrip(trip.trip.id, owner.id, []);
    expect(days[0].resolvedCity).toBe('Kuala Lumpur');
    expect(days[0].resolvedCountry).toBeNull();
  });
});

describe('updateTrip — destination chip editor semantics (Plan 9 Wave 2 §2.2 — scope reconcile, days never rewritten)', () => {
  it('renaming a chip updates only its scope row — no day row (seed or override) is ever touched', () => {
    const trip = createTrip(owner.id, {
      title: 'Multi-city Trip',
      destinations: [{ city: 'Chengdu', countryCode: 'CN' }, { city: 'Chongqing', countryCode: 'CN' }],
      startDate: '2026-09-10',
      endDate: '2026-09-12',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    // All three days seed to 'Chengdu' by default (createTrip seeds every day from the
    // first pair) — set day 3 to 'Chongqing' to simulate a real multi-city seed, and mark
    // day 2 as having an override so we can verify it's left untouched.
    getDb().prepare('UPDATE days SET city = ?, city_country = ? WHERE trip_id = ? AND date = ?')
      .run('Chongqing', 'CN', tripId, '2026-09-12');
    getDb().prepare('UPDATE days SET city_override = ?, city_override_country = ? WHERE trip_id = ? AND date = ?')
      .run('Chengdu Old Town', 'CN', tripId, '2026-09-11');

    const beforeDay10 = rawDay(tripId, '2026-09-10');
    const beforeDay12 = rawDay(tripId, '2026-09-12');

    // Rename 'Chengdu' -> 'Chengdu Renamed' (same slot/index 0)
    const updated = updateTrip(owner.id, tripId, {
      destinations: [{ city: 'Chengdu Renamed', countryCode: 'CN' }, { city: 'Chongqing', countryCode: 'CN' }],
    });

    // The scope layer reflects the rename immediately...
    expect(updated.trip.scopes.map((s) => s.label)).toEqual(['Chengdu Renamed', 'Chongqing']);
    // ...and trip.destinations puts the renamed scopes first, then still appends the
    // days' own still-unrenamed resolved geography (seed 'Chengdu', override 'Chengdu Old
    // Town') — a rename is honest about NOT having touched any day, so a day whose
    // resolved city doesn't canonically match the new scope label keeps surfacing on its
    // own, exactly as mergeDestinationsWithScopes's day-derived fallback is designed to do.
    expect(updated.trip.destinations).toEqual(['Chengdu Renamed', 'Chongqing', 'Chengdu', 'Chengdu Old Town']);
    // ...but every day row (seed AND override) is byte-identical to before the edit.
    expect(rawDay(tripId, '2026-09-10')).toEqual(beforeDay10);
    const day11 = getDb().prepare('SELECT city, city_country, city_override, city_override_country FROM days WHERE trip_id = ? AND date = ?').get(tripId, '2026-09-11');
    expect(day11.city_override).toBe('Chengdu Old Town');
    expect(day11.city_override_country).toBe('CN');
    expect(rawDay(tripId, '2026-09-12')).toEqual(beforeDay12);
  });

  it('reordering chips alone does not rewrite any day seed', () => {
    const trip = createTrip(owner.id, {
      title: 'Multi-city Trip',
      destinations: [{ city: 'Chengdu', countryCode: 'CN' }, { city: 'Chongqing', countryCode: 'CN' }],
      startDate: '2026-09-10',
      endDate: '2026-09-11',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    getDb().prepare('UPDATE days SET city = ?, city_country = ? WHERE trip_id = ? AND date = ?')
      .run('Chongqing', 'CN', tripId, '2026-09-11');

    const before10 = rawDay(tripId, '2026-09-10');
    const before11 = rawDay(tripId, '2026-09-11');

    // Same two cities, reversed order — no rename, no removal
    updateTrip(owner.id, tripId, {
      destinations: [{ city: 'Chongqing', countryCode: 'CN' }, { city: 'Chengdu', countryCode: 'CN' }],
    });

    const after10 = rawDay(tripId, '2026-09-10');
    const after11 = rawDay(tripId, '2026-09-11');
    expect(after10).toEqual(before10);
    expect(after11).toEqual(before11);
  });

  it('removing every chip leaves every day row untouched and clears the scope list (day-derived destinations still surface)', () => {
    const trip = makeTrip(); // single destination 'Chengdu'/'CN'
    const tripId = trip.trip.id;
    const beforeDay = rawDay(tripId, '2026-09-10');

    const updated = updateTrip(owner.id, tripId, { destinations: [] });

    const day = rawDay(tripId, '2026-09-10');
    expect(day).toEqual(beforeDay);
    expect(updated.trip.scopes).toEqual([]);
    // No stored scopes left, but the day's own seed still surfaces the destination via the
    // day-derived merge fallback (Plan 9 §2.2 mergeDestinationsWithScopes).
    expect(updated.trip.destinations).toEqual(['Chengdu']);
  });
});

describe('getDayGeo (Plan 6 Wave 2 — geocoding-bias helper)', () => {
  it('resolves the same pair listDaysForTrip would, for a single dayId', () => {
    const trip = makeTrip();
    const dayId = dayIdFor(trip.trip.id, '2026-09-10');
    const geo = getDayGeo(dayId);
    expect(geo).toEqual({
      city: 'Chengdu',
      countryCode: 'CN',
      resolutionAnchor: null,
      citySource: 'seed',
      countrySource: 'seed',
      countryEvidenceCity: 'Chengdu',
    });
  });

  it('carries the previous day pair forward when walking to the target day', () => {
    const trip = makeTrip();
    getDb().prepare(`
      INSERT INTO bookings (trip_id, type, title, start_datetime, end_datetime, details_json)
      VALUES (?, 'hotel', 'Chongqing Hotel', '2026-09-11T15:00', '2026-09-12T11:00', ?)
    `).run(trip.trip.id, JSON.stringify({ city: 'Chongqing', countryCode: 'CN' }));
    const dayId = dayIdFor(trip.trip.id, '2026-09-12');
    const geo = getDayGeo(dayId);
    expect(geo).toEqual({
      city: 'Chongqing',
      countryCode: 'CN',
      resolutionAnchor: null,
      citySource: 'previous',
      countrySource: 'previous',
      countryEvidenceCity: 'Chongqing',
    });
  });
});

describe('buildTripScopes (Plan 8/9 Wave 2 — Task 2.1/2.2)', () => {
  it('collects distinct seed and override cities, deduped by canonical key (first label wins)', () => {
    const days = [
      { city: 'Chengdu', cityOverride: null },
      { city: 'chengdu', cityOverride: null }, // same canonical key, different case -> dropped
      { city: 'Chongqing', cityOverride: 'Chongqing' }, // override folds to the same key as the seed
    ];
    const scopes = buildTripScopes(days);
    expect(scopes).toEqual([
      { label: 'Chengdu', canonicalKey: canonicalGeoKey('Chengdu'), boundsJson: null },
      { label: 'Chongqing', canonicalKey: canonicalGeoKey('Chongqing'), boundsJson: null },
    ]);
  });

  it('accepts raw snake_case day rows (city_override) as well as mapped camelCase (cityOverride)', () => {
    const scopes = buildTripScopes([{ city: 'Bali', city_override: 'Ubud' }]);
    expect(scopes.map((s) => s.label)).toEqual(['Bali', 'Ubud']);
  });

  it('skips blank/missing cities and tolerates an empty/undefined days array', () => {
    expect(buildTripScopes([{ city: '', cityOverride: null }, { city: null }])).toEqual([]);
    expect(buildTripScopes([])).toEqual([]);
    expect(buildTripScopes(undefined)).toEqual([]);
  });

  it('puts stored scopes first, in position order, and lets a stored label/bounds win over an overlapping day-derived duplicate', () => {
    const storedScopes = [
      { label: 'Chengdu', canonicalKey: canonicalGeoKey('Chengdu'), boundsJson: '{"low":{"lat":1,"lng":1},"high":{"lat":2,"lng":2}}' },
    ];
    const days = [{ city: 'chengdu', cityOverride: null }, { city: 'Chongqing', cityOverride: null }];
    const scopes = buildTripScopes(days, storedScopes);
    expect(scopes).toEqual([
      { label: 'Chengdu', canonicalKey: canonicalGeoKey('Chengdu'), boundsJson: storedScopes[0].boundsJson },
      { label: 'Chongqing', canonicalKey: canonicalGeoKey('Chongqing'), boundsJson: null },
    ]);
  });

  it('includes a stored-only scope with no matching day at all', () => {
    const storedScopes = [{ label: 'Hangzhou', canonicalKey: canonicalGeoKey('Hangzhou'), boundsJson: null }];
    const scopes = buildTripScopes([{ city: 'Shanghai', cityOverride: null }], storedScopes);
    expect(scopes.map((s) => s.label)).toEqual(['Hangzhou', 'Shanghai']);
  });
});

describe('hotel city promotion ladder (Plan 8 Wave 2 — Task 2.2, audit finding #1)', () => {
  let warnSpy;

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it('F1: legacy city evidence matching a second trip scope promotes via rule 1 (scope match)', () => {
    const trip = createTrip(owner.id, {
      title: 'Sichuan Multi-city',
      destinations: [{ city: 'Chengdu', countryCode: 'CN' }, { city: 'Chongqing', countryCode: 'CN' }],
      startDate: '2026-09-10',
      endDate: '2026-09-12',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    // Simulate a real multi-city seed: day 3 seeded to the second destination.
    getDb().prepare('UPDATE days SET city = ?, city_country = ? WHERE trip_id = ? AND date = ?')
      .run('Chongqing', 'CN', tripId, '2026-09-12');
    insertHotelBooking(tripId, {
      checkIn: '2026-09-11T15:00',
      checkOut: '2026-09-12T11:00',
      detailsJson: { city: 'Chongqing', countryCode: 'CN' },
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    const day11 = days.find((d) => d.date === '2026-09-11');
    expect(day11.resolvedCity).toBe('Chongqing');
    expect(day11.resolutionAnchor).toBeNull(); // evidence equals the promoted label -> no anchor
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('F2: structured AAL2 evidence with no locality resolves via rule 3 (known city)', () => {
    const trip = makeTrip(); // Chengdu-only
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      checkIn: '2026-09-10T15:00',
      checkOut: '2026-09-11T11:00',
      detailsJson: { adminAreas: { aal2: 'Chongqing' }, countryCode: 'CN' },
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    const day10 = days.find((d) => d.date === '2026-09-10');
    expect(day10.resolvedCity).toBe('Chongqing');
    expect(day10.resolvedCountry).toBe('CN');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('F3: AAL2 evidence fails scope match but AAL1 matches the trip chip — rule 1 retried across every candidate', () => {
    const trip = createTrip(owner.id, {
      title: 'Bali Trip',
      destinations: [{ city: 'Bali', countryCode: 'ID' }],
      startDate: '2026-11-01',
      endDate: '2026-11-01',
      travellers: 'couple',
      interestTags: [],
      pace: 'relaxed',
    });
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      checkIn: '2026-10-31T15:00',
      checkOut: '2026-11-02T11:00',
      detailsJson: {
        adminAreas: { aal2: 'Kabupaten Badung', aal1: 'Bali' },
        city: 'Kabupaten Badung',
        countryCode: 'ID',
      },
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    const day = days[0];
    expect(day.resolvedCity).toBe('Bali');
    expect(day.resolvedCountry).toBe('ID');
    expect(day.resolutionAnchor).toEqual({ label: 'Kabupaten Badung', countryCode: 'ID', source: 'hotel' });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('F4: legacy city evidence matching no scope and no known city demotes to null and warns; country still wins', () => {
    const trip = createTrip(owner.id, {
      title: 'Kaohsiung Trip',
      destinations: [{ city: 'Kaohsiung', countryCode: 'TW' }],
      startDate: '2026-05-01',
      endDate: '2026-05-01',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      checkIn: '2026-04-30T15:00',
      checkOut: '2026-05-02T11:00',
      detailsJson: { city: 'Sinsing District', countryCode: 'TW' },
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    const day = days[0];
    expect(day.resolvedCity).toBe('Kaohsiung'); // hotel contributes no city -> falls through to the seed
    expect(day.resolvedCountry).toBe('TW'); // hotel still contributes country despite the demotion
    expect(day.resolutionAnchor).toEqual({ label: 'Sinsing District', countryCode: 'TW', source: 'hotel' });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      '[geo] hotel city demoted to anchor',
      expect.objectContaining({ demoted: 'Sinsing District' }),
    );
    // Plan 26 W4.1: the country-winning layer is 'hotel', but the hotel's OWN city
    // demoted to null (the case this test exists to cover) — countryEvidenceCity must
    // be null, not the seed city 'Kaohsiung' that separately won the city ladder.
    expect(day.resolvedCountrySource).toBe('hotel');
    expect(day.resolvedCountryEvidenceCity).toBeNull();
  });

  it('F5: legacy city-only evidence unrelated to any scope demotes; seed wins the display city', () => {
    const trip = createTrip(owner.id, {
      title: 'Denpasar Trip',
      destinations: [{ city: 'Denpasar', countryCode: 'ID' }],
      startDate: '2026-11-10',
      endDate: '2026-11-10',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      checkIn: '2026-11-09T15:00',
      checkOut: '2026-11-11T11:00',
      detailsJson: { city: 'Kabupaten Badung', countryCode: 'ID' },
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    const day = days[0];
    expect(day.resolvedCity).toBe('Denpasar');
    expect(day.resolutionAnchor).toEqual({ label: 'Kabupaten Badung', countryCode: 'ID', source: 'hotel' });
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('F6: per-field independence — override wins the city even when the hotel\'s own evidence demotes', () => {
    const trip = makeTrip(); // Chengdu-only
    const tripId = trip.trip.id;
    getDb().prepare('UPDATE days SET city_override = ? WHERE trip_id = ? AND date = ?')
      .run('Melaka', tripId, '2026-09-10');
    insertHotelBooking(tripId, {
      checkIn: '2026-09-10T15:00',
      checkOut: '2026-09-11T11:00',
      detailsJson: { city: 'Melaka Old Town District', countryCode: 'MY' },
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    const day10 = days.find((d) => d.date === '2026-09-10');
    expect(day10.resolvedCity).toBe('Melaka'); // override (layer 1) beats the hotel (layer 2)
    expect(day10.resolvedCountry).toBe('MY'); // hotel still contributes country
  });

  it('F7: ferry same-day transit contributes destination geo (audit fact 9 fix)', () => {
    const trip = makeTrip(); // Chengdu-only
    const tripId = trip.trip.id;
    getDb().prepare(`
      INSERT INTO bookings (trip_id, type, title, start_datetime, end_datetime, details_json)
      VALUES (?, 'ferry', 'Ferry to Zhoushan', '2026-09-10T09:00', '2026-09-10T12:00', ?)
    `).run(tripId, JSON.stringify({ destinationCity: 'Zhoushan', destinationCountryCode: 'CN' }));

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    const day10 = days.find((d) => d.date === '2026-09-10');
    expect(day10.resolvedCity).toBe('Zhoushan');
    expect(day10.resolvedCountry).toBe('CN');
  });

  it('anchor suppression: hotel evidence label equal to the promoted city yields no anchor', () => {
    const trip = createTrip(owner.id, {
      title: 'Kaohsiung Trip 2',
      destinations: [{ city: 'Kaohsiung', countryCode: 'TW' }],
      startDate: '2026-05-05',
      endDate: '2026-05-05',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      checkIn: '2026-05-04T15:00',
      checkOut: '2026-05-06T11:00',
      detailsJson: { locality: 'Kaohsiung', city: 'Kaohsiung', countryCode: 'TW' },
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    expect(days[0].resolvedCity).toBe('Kaohsiung');
    expect(days[0].resolutionAnchor).toBeNull();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('no-evidence hotel (empty detailsJson) contributes no city and fires no demotion warn', () => {
    const trip = makeTrip(); // Chengdu-only
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      checkIn: '2026-09-10T15:00',
      checkOut: '2026-09-11T11:00',
      detailsJson: {},
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    const day10 = days.find((d) => d.date === '2026-09-10');
    expect(day10.resolvedCity).toBe('Chengdu'); // falls through to the seed
    expect(day10.resolutionAnchor).toBeNull();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('a clean trip with no hotel bookings never fires the demotion warn', () => {
    const trip = makeTrip();
    listDaysForTrip(trip.trip.id, owner.id, []);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('F10: importer-context parity — distinct resolved pairs use the promoted display city, not raw evidence', () => {
    const trip = createTrip(owner.id, {
      title: 'Bali Trip 2',
      destinations: [{ city: 'Bali', countryCode: 'ID' }],
      startDate: '2026-11-05',
      endDate: '2026-11-05',
      travellers: 'couple',
      interestTags: [],
      pace: 'relaxed',
    });
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      checkIn: '2026-11-04T15:00',
      checkOut: '2026-11-06T11:00',
      detailsJson: {
        adminAreas: { aal2: 'Kabupaten Badung', aal1: 'Bali' },
        city: 'Kabupaten Badung',
        countryCode: 'ID',
      },
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    const seen = new Set();
    const pairs = [];
    for (const day of days) {
      if (!day.resolvedCity || seen.has(day.resolvedCity)) continue;
      seen.add(day.resolvedCity);
      pairs.push({ city: day.resolvedCity, countryCode: day.resolvedCountry });
    }
    expect(pairs).toEqual([{ city: 'Bali', countryCode: 'ID' }]);
  });
});

describe('containment matching + overlap policy (Plan 9 Wave 3 — D3/D5)', () => {
  let warnSpy;

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  // Raw insert bypassing the insertHotelBooking helper's implicit created_at default —
  // needed to control the D5 tie-break (latest createdAt wins) deterministically.
  function insertHotelBookingWithCreatedAt(tripId, { checkIn, checkOut, detailsJson, createdAt, title = 'Hotel' }) {
    getDb().prepare(`
      INSERT INTO bookings (trip_id, type, title, start_datetime, end_datetime, details_json, created_at)
      VALUES (?, 'hotel', ?, ?, ?, ?, ?)
    `).run(tripId, title, checkIn, checkOut, JSON.stringify(detailsJson), createdAt);
  }

  it('F5: rule 1.5 promotes via a bounded scope when the point is inside it, and stamps the anchor from the finer evidence', () => {
    const trip = createTrip(owner.id, {
      title: 'Hangzhou Bounds Trip',
      destinations: [{
        city: 'Hangzhou',
        countryCode: 'CN',
        kind: 'city',
        placeId: 'place-hangzhou',
        bounds: { low: { lat: 30.0, lng: 120.0 }, high: { lat: 30.5, lng: 120.5 } },
      }],
      startDate: '2026-09-10',
      endDate: '2026-09-10',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      checkIn: '2026-09-09T15:00',
      checkOut: '2026-09-11T11:00',
      detailsJson: {
        locality: '杭州市', sublocality: '拱墅区', countryCode: 'CN', lat: 30.25, lng: 120.25,
      },
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    const day = days[0];
    expect(day.resolvedCity).toBe('Hangzhou');
    expect(day.resolutionAnchor).toEqual({ label: '拱墅区', countryCode: 'CN', source: 'hotel' });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('F5 (no-bounds control): same evidence against a Hangzhou scope with no bounds resolves via rule 2 (locality) — today\'s behavior', () => {
    const trip = createTrip(owner.id, {
      title: 'Hangzhou No-Bounds Trip',
      destinations: [{ city: 'Hangzhou', countryCode: 'CN' }], // no placeId/bounds -> boundsJson null
      startDate: '2026-09-10',
      endDate: '2026-09-10',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      checkIn: '2026-09-09T15:00',
      checkOut: '2026-09-11T11:00',
      detailsJson: {
        locality: '杭州市', sublocality: '拱墅区', countryCode: 'CN', lat: 30.25, lng: 120.25,
      },
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    const day = days[0];
    expect(day.resolvedCity).toBe('杭州市');
    expect(day.resolutionAnchor).toEqual({ label: '拱墅区', countryCode: 'CN', source: 'hotel' });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('F6: point inside two bounded scopes with no string match resolves to the smallest-area containing scope', () => {
    const trip = createTrip(owner.id, {
      title: 'Zhejiang Nested Bounds Trip',
      destinations: [
        {
          city: 'Zhejiang',
          countryCode: 'CN',
          kind: 'region',
          placeId: 'place-zhejiang',
          bounds: { low: { lat: 29.0, lng: 118.0 }, high: { lat: 31.0, lng: 121.0 } }, // area 6.0
        },
        {
          city: 'Hangzhou',
          countryCode: 'CN',
          kind: 'city',
          placeId: 'place-hangzhou',
          bounds: { low: { lat: 30.0, lng: 120.0 }, high: { lat: 30.2, lng: 120.3 } }, // area 0.06, nested inside Zhejiang
        },
      ],
      startDate: '2026-09-10',
      endDate: '2026-09-10',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      checkIn: '2026-09-09T15:00',
      checkOut: '2026-09-11T11:00',
      detailsJson: { locality: 'Somewhere Unrelated', countryCode: 'CN', lat: 30.1, lng: 120.1 },
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    expect(days[0].resolvedCity).toBe('Hangzhou');
  });

  it('F6 (rule 1 precedence): the same point also inside both scopes, but the hotel evidence string-matches the LARGER scope — rule 1 wins over containment', () => {
    const trip = createTrip(owner.id, {
      title: 'Zhejiang Nested Bounds Trip 2',
      destinations: [
        {
          city: 'Zhejiang',
          countryCode: 'CN',
          kind: 'region',
          placeId: 'place-zhejiang-2',
          bounds: { low: { lat: 29.0, lng: 118.0 }, high: { lat: 31.0, lng: 121.0 } },
        },
        {
          city: 'Hangzhou',
          countryCode: 'CN',
          kind: 'city',
          placeId: 'place-hangzhou-2',
          bounds: { low: { lat: 30.0, lng: 120.0 }, high: { lat: 30.2, lng: 120.3 } },
        },
      ],
      startDate: '2026-09-10',
      endDate: '2026-09-10',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      checkIn: '2026-09-09T15:00',
      checkOut: '2026-09-11T11:00',
      detailsJson: { locality: 'Zhejiang', countryCode: 'CN', lat: 30.1, lng: 120.1 },
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    expect(days[0].resolvedCity).toBe('Zhejiang');
  });

  it('F7: overlapping hotels — the later check-in date wins for the nights they both cover', () => {
    const trip = createTrip(owner.id, {
      title: 'Japan Overlap Trip',
      destinations: [{ city: 'Tokyo', countryCode: 'JP' }],
      startDate: '2026-07-26',
      endDate: '2026-08-01',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      title: 'Hotel A (Tokyo)',
      checkIn: '2026-07-26T15:00',
      checkOut: '2026-08-01T11:00',
      detailsJson: { city: 'Tokyo', countryCode: 'JP' },
    });
    insertHotelBooking(tripId, {
      title: 'Hotel B (Osaka)',
      checkIn: '2026-07-29T15:00',
      checkOut: '2026-07-31T11:00',
      detailsJson: { city: 'Osaka', countryCode: 'JP' },
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    const byDate = (date) => days.find((d) => d.date === date);
    expect(byDate('2026-07-29').resolvedCity).toBe('Osaka'); // both active, B's check-in is later
    expect(byDate('2026-07-30').resolvedCity).toBe('Osaka');
    expect(byDate('2026-07-31').resolvedCity).toBe('Tokyo'); // B checked out, only A active
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('F7 (tie-break): same check-in date — the later createdAt wins', () => {
    const trip = createTrip(owner.id, {
      title: 'Japan Tie Trip',
      destinations: [{ city: 'Sapporo', countryCode: 'JP' }],
      startDate: '2026-07-26',
      endDate: '2026-07-26',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    insertHotelBookingWithCreatedAt(tripId, {
      title: 'Hotel Sapporo',
      checkIn: '2026-07-26T15:00',
      checkOut: '2026-07-27T11:00',
      detailsJson: { city: 'Sapporo', countryCode: 'JP' },
      createdAt: '2020-01-01T00:00:00.000Z',
    });
    insertHotelBookingWithCreatedAt(tripId, {
      title: 'Hotel Nagoya',
      checkIn: '2026-07-26T15:00',
      checkOut: '2026-07-27T11:00',
      detailsJson: { city: 'Nagoya', countryCode: 'JP' },
      createdAt: '2020-02-01T00:00:00.000Z',
    });

    const bookings = listBookingsForTrip(tripId);
    const days = listDaysForTrip(tripId, owner.id, bookings);
    expect(days[0].resolvedCity).toBe('Nagoya'); // same check-in date -> later createdAt wins
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('bounds hygiene: unparseable and zero-area boundsJson never throw, warn once each, and fall through to rule 2', () => {
    const trip = createTrip(owner.id, {
      title: 'Bounds Hygiene Trip',
      destinations: [
        {
          city: 'BadScopeGarbage',
          countryCode: 'CN',
          kind: 'city',
          placeId: 'place-bad-garbage',
          bounds: { low: { lat: 1, lng: 1 }, high: { lat: 2, lng: 2 } }, // valid for now, clobbered below
        },
        {
          city: 'BadScopeZeroArea',
          countryCode: 'CN',
          kind: 'city',
          placeId: 'place-bad-zero',
          bounds: { low: { lat: 10, lng: 10 }, high: { lat: 10, lng: 12 } }, // zero-area (equal lats)
        },
      ],
      startDate: '2026-09-10',
      endDate: '2026-09-10',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;

    // Clobber the "garbage" scope's bounds_json to unparseable text — bounds_json is the
    // only column touched; canonical_key was already computed correctly by the normal
    // insertTripScope path above, so this doesn't bypass canonical_key computation.
    const badBoundsString = `{not valid json Wave3HygieneTest-${tripId}`;
    getDb().prepare('UPDATE trip_scopes SET bounds_json = ? WHERE trip_id = ? AND label = ?')
      .run(badBoundsString, tripId, 'BadScopeGarbage');

    insertHotelBooking(tripId, {
      checkIn: '2026-09-09T15:00',
      checkOut: '2026-09-11T11:00',
      detailsJson: { locality: 'Some City', countryCode: 'CN', lat: 11, lng: 11 },
    });

    const bookings = listBookingsForTrip(tripId);
    const days1 = listDaysForTrip(tripId, owner.id, bookings);
    expect(days1[0].resolvedCity).toBe('Some City'); // falls through to rule 2 (locality), as if boundsJson were null

    const garbageWarnCalls = () => warnSpy.mock.calls.filter(
      (call) => call[0] === '[geo] scope bounds unusable' && call[1]?.label === 'BadScopeGarbage',
    );
    const zeroAreaWarnCalls = () => warnSpy.mock.calls.filter(
      (call) => call[0] === '[geo] scope bounds unusable' && call[1]?.label === 'BadScopeZeroArea',
    );
    expect(garbageWarnCalls()).toHaveLength(1);
    expect(zeroAreaWarnCalls()).toHaveLength(1);

    // A second derivation against the same bad boundsJson string does not warn again.
    listDaysForTrip(tripId, owner.id, bookings);
    expect(garbageWarnCalls()).toHaveLength(1);
    expect(zeroAreaWarnCalls()).toHaveLength(1);
  });
});

describe('getSharedTrip — resolutionAnchor stamped on shared days (Plan 8 Wave 2 — Task 2.4)', () => {
  it('shared days carry resolutionAnchor and a healed resolvedCity from a hotel promotion', () => {
    const trip = createTrip(owner.id, {
      title: 'Kaohsiung Share Trip',
      destinations: [{ city: 'Kaohsiung', countryCode: 'TW' }],
      startDate: '2026-05-10',
      endDate: '2026-05-10',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      checkIn: '2026-05-09T15:00',
      checkOut: '2026-05-11T11:00',
      detailsJson: { city: 'Sinsing District', countryCode: 'TW' },
    });

    const { token } = createShareLink(owner.id, tripId);
    const shared = getSharedTrip(token);
    const day = shared.days[0];
    expect(day.resolvedCity).toBe('Kaohsiung');
    expect(day.resolvedCountry).toBe('TW');
    expect(day.resolutionAnchor).toEqual({ label: 'Sinsing District', countryCode: 'TW', source: 'hotel' });
  });
});

describe('getTripDetail — booking expenseSummary (Plan 20 Wave 2)', () => {
  it('attaches expenseSummary to each booking in the trip-detail payload', async () => {
    const trip = makeTrip();
    const tripId = trip.trip.id;
    const booking = await createBooking(owner.id, tripId, { type: 'hotel', title: 'Hotel' });
    createExpense(owner.id, tripId, {
      amount: 42000, currency: 'JPY', category: 'lodging', expenseDate: '2026-09-11', bookingId: booking.id,
    });

    const detail = getTripDetail(tripId, owner.id);
    const found = detail.bookings.find((b) => b.id === booking.id);
    expect(found.expenseSummary).toEqual({
      count: 1,
      single: { expenseId: expect.any(String), amount: 42000, currency: 'JPY' },
    });
  });

  it('is null for a booking with no linked expenses', async () => {
    const trip = makeTrip();
    const tripId = trip.trip.id;
    const booking = await createBooking(owner.id, tripId, { type: 'hotel', title: 'Hotel' });

    const detail = getTripDetail(tripId, owner.id);
    expect(detail.bookings.find((b) => b.id === booking.id).expenseSummary).toBe(null);
  });
});

describe('public share payload carries no expense data (Plan 20 Wave 2 regression guard)', () => {
  it('getSharedTrip never serializes bookings or expenseSummary, even when expenses exist', async () => {
    const trip = makeTrip();
    const tripId = trip.trip.id;
    const booking = await createBooking(owner.id, tripId, { type: 'hotel', title: 'Hotel' });
    createExpense(owner.id, tripId, {
      amount: 42000, currency: 'JPY', category: 'lodging', expenseDate: '2026-09-11', bookingId: booking.id,
    });

    const { token } = createShareLink(owner.id, tripId);
    const shared = getSharedTrip(token);
    const serialized = JSON.stringify(shared);
    expect(shared.bookings).toBeUndefined();
    expect(serialized).not.toContain('expenseSummary');
    expect(serialized).not.toContain('booking_id');
  });
});

describe('public share payload carries no Google place identity (Plan 24 Wave 2)', () => {
  it('getSharedTrip omits googlePlaceId and providerId even for a stop that satisfies every D-24-3 clause', () => {
    const trip = makeTrip();
    const tripId = trip.trip.id;
    const dayId = dayIdFor(tripId, '2026-09-10');
    getDb().prepare(`
      INSERT INTO stops (
        day_id, title, type, lat, lng, coordinate_system, coordinate_source, location_status, provider_id
      ) VALUES (?, 'Google Stop', 'explore', 30.66, 104.07, 'wgs84', 'places', 'resolved', 'google:ChIJtest1234')
    `).run(dayId);

    const { token } = createShareLink(owner.id, tripId);
    const shared = getSharedTrip(token);
    const serialized = JSON.stringify(shared);
    const sharedStop = shared.days.find((d) => d.id === dayId).stops.find((s) => s.title === 'Google Stop');

    expect(sharedStop.googlePlaceId).toBeUndefined();
    expect(sharedStop.providerId).toBeUndefined();
    expect(serialized).not.toContain('googlePlaceId');
    expect(serialized).not.toContain('providerId');
    expect(serialized).not.toContain('ChIJtest1234');
  });
});

describe('trip_scopes persistence (Plan 9 Wave 2 §2.1/2.2)', () => {
  it('F2: createTrip with two chips writes two trip_scopes rows in position order; every day seeds destinations[0]; response carries scopes', () => {
    const trip = createTrip(owner.id, {
      title: 'Zhejiang Trip',
      destinations: [
        { city: 'Shanghai', countryCode: 'CN' },
        { city: 'Hangzhou', countryCode: 'CN' },
      ],
      startDate: '2026-09-01',
      endDate: '2026-09-03',
      travellers: 'couple',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;

    const scopes = listTripScopes(tripId);
    expect(scopes).toHaveLength(2);
    expect(scopes[0]).toMatchObject({ label: 'Shanghai', countryCode: 'CN', position: 0, source: 'picker' });
    expect(scopes[1]).toMatchObject({ label: 'Hangzhou', countryCode: 'CN', position: 1, source: 'picker' });

    const dayRows = getDb().prepare('SELECT city, city_country FROM days WHERE trip_id = ?').all(tripId);
    expect(dayRows.every((d) => d.city === 'Shanghai' && d.city_country === 'CN')).toBe(true);

    expect(trip.trip.destinations).toEqual(['Shanghai', 'Hangzhou']);
    expect(trip.trip.scopes).toEqual([
      { label: 'Shanghai', countryCode: 'CN', kind: null, source: 'picker' },
      { label: 'Hangzhou', countryCode: 'CN', kind: null, source: 'picker' },
    ]);
  });

  it('F3: updateTrip adding a Suzhou chip inserts a scope row and touches zero day rows', () => {
    const trip = createTrip(owner.id, {
      title: 'Zhejiang Trip',
      destinations: [
        { city: 'Shanghai', countryCode: 'CN' },
        { city: 'Hangzhou', countryCode: 'CN' },
      ],
      startDate: '2026-09-01',
      endDate: '2026-09-03',
      travellers: 'couple',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    const daysBefore = getDb().prepare('SELECT id, city, city_country, city_override FROM days WHERE trip_id = ? ORDER BY date').all(tripId);

    const updated = updateTrip(owner.id, tripId, {
      destinations: [
        { city: 'Shanghai', countryCode: 'CN' },
        { city: 'Hangzhou', countryCode: 'CN' },
        { city: 'Suzhou', countryCode: 'CN' },
      ],
    });

    const daysAfter = getDb().prepare('SELECT id, city, city_country, city_override FROM days WHERE trip_id = ? ORDER BY date').all(tripId);
    expect(daysAfter).toEqual(daysBefore);

    const scopes = listTripScopes(tripId);
    expect(scopes.map((s) => s.label)).toEqual(['Shanghai', 'Hangzhou', 'Suzhou']);
    expect(updated.trip.destinations).toContain('Suzhou');

    // Re-reading the trip afresh still lists Suzhou.
    const reread = updateTrip(owner.id, tripId, {}); // no destinations key -> no reconcile, pure re-read path
    expect(reread.trip.destinations).toContain('Suzhou');
  });

  it('F4: removing the Hangzhou chip while a day resolves Hangzhou via a hotel booking deletes the scope row, leaves days untouched, and destinations still contains Hangzhou (day-derived fallback)', () => {
    const trip = createTrip(owner.id, {
      title: 'Zhejiang Trip 2',
      destinations: [
        { city: 'Shanghai', countryCode: 'CN' },
        { city: 'Hangzhou', countryCode: 'CN' },
      ],
      startDate: '2026-09-01',
      endDate: '2026-09-03',
      travellers: 'couple',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, {
      checkIn: '2026-09-02T15:00',
      checkOut: '2026-09-03T11:00',
      detailsJson: { city: 'Hangzhou', countryCode: 'CN' },
    });
    const daysBefore = getDb().prepare('SELECT id, city, city_country FROM days WHERE trip_id = ? ORDER BY date').all(tripId);

    const updated = updateTrip(owner.id, tripId, {
      destinations: [{ city: 'Shanghai', countryCode: 'CN' }],
    });

    const daysAfter = getDb().prepare('SELECT id, city, city_country FROM days WHERE trip_id = ? ORDER BY date').all(tripId);
    expect(daysAfter).toEqual(daysBefore);

    const scopes = listTripScopes(tripId);
    expect(scopes.map((s) => s.label)).toEqual(['Shanghai']);
    // The hotel booking still resolves a day to Hangzhou, so the day-derived merge
    // fallback still surfaces it in trip.destinations even with no stored scope for it.
    expect(updated.trip.destinations).toContain('Hangzhou');
  });

  it('F11: a free-text chip with no placeId/bounds writes a scope row sourced "freetext" with null country and null boundsJson', () => {
    const trip = createTrip(owner.id, {
      title: 'Xinjiang Trip',
      destinations: [{ city: '南疆', countryCode: null, kind: 'freetext', placeId: null, bounds: null }],
      startDate: '2026-10-01',
      endDate: '2026-10-02',
      travellers: 'solo',
      interestTags: [],
      pace: 'relaxed',
    });
    const tripId = trip.trip.id;

    const scopes = listTripScopes(tripId);
    expect(scopes).toHaveLength(1);
    expect(scopes[0]).toMatchObject({
      label: '南疆',
      countryCode: null,
      source: 'freetext',
      boundsJson: null,
    });
  });

  describe('scope reconcile — rename-at-position and bounds retention', () => {
    it('remove A + add B at the same index -> A row gone, B row present at that position; a kept chip with no resubmitted bounds retains its stored bounds', () => {
      const trip = createTrip(owner.id, {
        title: 'Bounds Trip',
        destinations: [
          { city: 'Chengdu', countryCode: 'CN', kind: 'city', placeId: 'place-chengdu', bounds: { low: { lat: 30, lng: 103 }, high: { lat: 31, lng: 104 } } },
          { city: 'Chongqing', countryCode: 'CN' },
        ],
        startDate: '2026-09-10',
        endDate: '2026-09-11',
        travellers: 'solo',
        interestTags: [],
        pace: 'moderate',
      });
      const tripId = trip.trip.id;
      const before = listTripScopes(tripId);
      const chengduBoundsBefore = before.find((s) => s.label === 'Chengdu').boundsJson;
      expect(chengduBoundsBefore).not.toBeNull();

      // Remove Chongqing (index 1), add Leshan at the same index — and resubmit Chengdu
      // exactly as the client loaded it from `scopes` (no placeId/bounds carried).
      updateTrip(owner.id, tripId, {
        destinations: [
          { city: 'Chengdu', countryCode: 'CN' },
          { city: 'Leshan', countryCode: 'CN' },
        ],
      });

      const after = listTripScopes(tripId);
      expect(after.map((s) => s.label)).toEqual(['Chengdu', 'Leshan']);
      expect(after.find((s) => s.label === 'Chongqing')).toBeUndefined();
      const leshan = after.find((s) => s.label === 'Leshan');
      expect(leshan.position).toBe(1);
      // Chengdu's previously-stored bounds survive even though the resubmitted chip carried none.
      const chengduAfter = after.find((s) => s.label === 'Chengdu');
      expect(chengduAfter.boundsJson).toBe(chengduBoundsBefore);
      expect(chengduAfter.placeId).toBe('place-chengdu');
    });

    it('a chip resubmitted WITH a new placeId/bounds overwrites the stored bounds', () => {
      const trip = createTrip(owner.id, {
        title: 'Bounds Overwrite Trip',
        destinations: [{ city: 'Chengdu', countryCode: 'CN', placeId: 'place-old', bounds: { low: { lat: 1, lng: 1 }, high: { lat: 2, lng: 2 } } }],
        startDate: '2026-09-10',
        endDate: '2026-09-10',
        travellers: 'solo',
        interestTags: [],
        pace: 'moderate',
      });
      const tripId = trip.trip.id;

      updateTrip(owner.id, tripId, {
        destinations: [{ city: 'Chengdu', countryCode: 'CN', placeId: 'place-new', bounds: { low: { lat: 3, lng: 3 }, high: { lat: 4, lng: 4 } } }],
      });

      const scope = listTripScopes(tripId)[0];
      expect(scope.placeId).toBe('place-new');
      expect(JSON.parse(scope.boundsJson)).toEqual({ low: { lat: 3, lng: 3 }, high: { lat: 4, lng: 4 } });
    });
  });
});

function insertStop(dayId, { lat, lng, coordinateSystem }) {
  getDb().prepare(`
    INSERT INTO stops (day_id, title, type, lat, lng, coordinate_system)
    VALUES (?, 'Test Stop', 'explore', ?, ?, ?)
  `).run(dayId, lat, lng, coordinateSystem);
}

function insertStopFull(dayId, { title = 'Test Stop', type = 'explore', lat, lng, coordinateSystem, sortOrder = 0 }) {
  getDb().prepare(`
    INSERT INTO stops (day_id, title, type, lat, lng, coordinate_system, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(dayId, title, type, lat, lng, coordinateSystem, sortOrder);
}

describe('destinationsGeo (Plan 22 W1)', () => {
  describe('boundsCentroid', () => {
    it('returns the midpoint of a normal box', () => {
      expect(boundsCentroid('{"low":{"lat":30,"lng":120},"high":{"lat":31,"lng":121}}'))
        .toEqual({ lat: 30.5, lng: 120.5 });
    });

    it('returns null for a missing, zero-area, or unparseable box', () => {
      expect(boundsCentroid(null)).toBeNull();
      expect(boundsCentroid('not json')).toBeNull();
      expect(boundsCentroid('{"low":{"lat":1,"lng":1},"high":{"lat":1,"lng":2}}')).toBeNull(); // zero-area lat
    });
  });

  it('scope-bounds node uses the bounds centroid with coordinateSystem wgs84; stop-fallback node uses the stop coord verbatim; a scope with only an unknown-system stop resolves to null; ordering matches destinations', () => {
    const trip = createTrip(owner.id, {
      title: 'Sichuan Route',
      destinations: [
        { city: 'Chengdu', countryCode: 'CN' }, // scope with no bounds
        { city: 'Chongqing', countryCode: 'CN', placeId: 'p1', bounds: { low: { lat: 1, lng: 1 }, high: { lat: 2, lng: 2 } } },
      ],
      startDate: '2026-09-10',
      endDate: '2026-09-12',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;

    // Day 3 overrides to a day-derived-only city (no matching scope).
    getDb().prepare('UPDATE days SET city_override = ? WHERE trip_id = ? AND date = ?')
      .run('Leshan', tripId, '2026-09-12');

    // Chengdu's only stop has an 'unknown' coordinate_system -> must be skipped.
    insertStop(dayIdFor(tripId, '2026-09-10'), { lat: 30.6, lng: 104.06, coordinateSystem: 'unknown' });
    // Leshan's stop carries a real coordinate_system -> used verbatim.
    insertStop(dayIdFor(tripId, '2026-09-12'), { lat: 29.55, lng: 103.72, coordinateSystem: 'gcj02' });

    const listed = listTripsForUser(owner.id).find((t) => t.id === tripId);

    expect(listed.destinations).toEqual(['Chengdu', 'Chongqing', 'Leshan']);
    expect(listed.destinationsGeo.map((g) => g.name)).toEqual(listed.destinations);

    const [chengdu, chongqing, leshan] = listed.destinationsGeo;

    expect(chengdu).toEqual({ name: 'Chengdu', countryCode: 'CN', lat: null, lng: null, coordinateSystem: null });

    expect(chongqing.countryCode).toBe('CN');
    expect(chongqing.coordinateSystem).toBe('wgs84');
    expect(chongqing.lat).toBeCloseTo(1.5);
    expect(chongqing.lng).toBeCloseTo(1.5);

    expect(leshan.countryCode).toBe('CN'); // carried forward from the previous day's resolved country (layer 4)
    expect(leshan.coordinateSystem).toBe('gcj02');
    expect(leshan.lat).toBe(29.55);
    expect(leshan.lng).toBe(103.72);
  });

  it('a transit stop (flight/train) never supplies a destination coordinate: a real place stop on the same day wins even though the transit stop sorts first; a transit-only day resolves to null (Plan 23 Track A)', () => {
    const trip = createTrip(owner.id, {
      title: 'Transit Filter',
      destinations: [{ city: 'Chengdu', countryCode: 'CN' }], // scope, no bounds
      startDate: '2026-09-10',
      endDate: '2026-09-12',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;

    // Two day-derived-only cities (no matching scope) so both reach the stop fallback.
    getDb().prepare('UPDATE days SET city_override = ? WHERE trip_id = ? AND date = ?')
      .run('Chongqing', tripId, '2026-09-11');
    getDb().prepare('UPDATE days SET city_override = ? WHERE trip_id = ? AND date = ?')
      .run('Singapore', tripId, '2026-09-12');

    // Chongqing day: the arrival train sorts FIRST but is pinned at the Chengdu departure
    // end; the hotel that follows carries the true Chongqing coordinate.
    insertStopFull(dayIdFor(tripId, '2026-09-11'), { title: 'G8613 Chengdu East -> Chongqing North', type: 'transit', lat: 30.70, lng: 104.15, coordinateSystem: 'wgs84', sortOrder: 0 });
    insertStopFull(dayIdFor(tripId, '2026-09-11'), { title: 'Regent Chongqing', type: 'hotel', lat: 29.57, lng: 106.55, coordinateSystem: 'wgs84', sortOrder: 1 });

    // Singapore day: only a flight code, geocoded to a garbage point -> must resolve to null.
    insertStopFull(dayIdFor(tripId, '2026-09-12'), { title: 'SQ 103', type: 'transit', lat: 4.55, lng: 101.11, coordinateSystem: 'wgs84', sortOrder: 0 });

    const listed = listTripsForUser(owner.id).find((t) => t.id === tripId);
    const byName = Object.fromEntries(listed.destinationsGeo.map((g) => [g.name, g]));

    // Transit skipped -> the hotel's true Chongqing coordinate wins (NOT the train's Chengdu-end pin at 30.70/104.15).
    expect(byName.Chongqing.coordinateSystem).toBe('wgs84');
    expect(byName.Chongqing.lat).toBeCloseTo(29.57);
    expect(byName.Chongqing.lng).toBeCloseTo(106.55);

    // Transit-only day -> honest null, never the flight's garbage pin (4.55/101.11).
    expect(byName.Singapore.lat).toBeNull();
    expect(byName.Singapore.lng).toBeNull();
    expect(byName.Singapore.coordinateSystem).toBeNull();
  });
});

describe('deriveDayGeo — layer-source signal (Plan 26 W4.1)', () => {
  it('F-26-10: a free-text override with no country, following a same-trip day in a different country, carries the PREVIOUS day\'s country and city as evidence — this is exactly what the frontend decline rule keys on', () => {
    const trip = createTrip(owner.id, {
      title: 'Shanghai then Okinawa',
      destinations: [{ city: 'Shanghai', countryCode: 'CN' }],
      startDate: '2026-09-10',
      endDate: '2026-09-11',
      travellers: 'solo',
      interestTags: [],
      pace: 'moderate',
    });
    const tripId = trip.trip.id;
    // Day 1 seeds Shanghai/CN (createTrip default). Day 2 gets a bare free-text override
    // with no attached country — exactly how a user typing "冲绳" into the day editor
    // produces a day row, per F-26-10.
    getDb().prepare('UPDATE days SET city_override = ? WHERE trip_id = ? AND date = ?')
      .run('冲绳', tripId, '2026-09-11');

    const days = listDaysForTrip(tripId, owner.id, []);
    const day1 = days.find((d) => d.date === '2026-09-10');
    const day2 = days.find((d) => d.date === '2026-09-11');

    expect(day1.resolvedCity).toBe('Shanghai');
    expect(day1.resolvedCountry).toBe('CN');

    // Day 2: override wins the city ladder, but nothing about the override named a
    // country, so the country carries forward from day 1 (layer 4, 'previous') — the
    // precedence itself is UNCHANGED (D-26-2). The new signal makes this decidable:
    // countryEvidenceCity ('Shanghai') is a DIFFERENT place than the winning city
    // ('冲绳'), which is exactly the divergence the frontend uses to decline the country.
    expect(day2.resolvedCity).toBe('冲绳');
    expect(day2.resolvedCountry).toBe('CN');
    expect(day2.resolvedCitySource).toBe('override');
    expect(day2.resolvedCountrySource).toBe('previous');
    expect(day2.resolvedCountryEvidenceCity).toBe('Shanghai');
  });

  it('listDaysForTrip exposes resolvedCitySource/resolvedCountrySource/resolvedCountryEvidenceCity on every day object', () => {
    const trip = makeTrip();
    const days = listDaysForTrip(trip.trip.id, owner.id, []);
    expect(days.length).toBeGreaterThan(0);
    for (const day of days) {
      expect(day).toHaveProperty('resolvedCitySource');
      expect(day).toHaveProperty('resolvedCountrySource');
      expect(day).toHaveProperty('resolvedCountryEvidenceCity');
    }
    // Single-city seeded trip, no override/hotel/transit evidence anywhere: day 1 has no
    // previous day to carry, so it resolves from its own seed; every later day's
    // 'previous' layer already carries the identical Chengdu/CN pair forward, and
    // 'previous' outranks 'seed' in the ladder, so days 2+ report 'previous' even though
    // the value never actually changes. Either way the country-evidence city is always
    // 'Chengdu' — the value never diverges across the whole trip.
    expect(days[0].resolvedCitySource).toBe('seed');
    expect(days[0].resolvedCountrySource).toBe('seed');
    expect(days.slice(1).every((d) => d.resolvedCitySource === 'previous')).toBe(true);
    expect(days.slice(1).every((d) => d.resolvedCountrySource === 'previous')).toBe(true);
    expect(days.every((d) => d.resolvedCountryEvidenceCity === 'Chengdu')).toBe(true);
  });
});

describe('resolveOverrideCountry confidence gate (Plan 26 W4.3)', () => {
  beforeEach(() => {
    mockResolvePlace.mockReset();
  });

  it('an "estimated" (weak) hit is discarded — city_override_country stored as NULL, not the guessed code', async () => {
    const trip = makeTrip();
    const tripId = trip.trip.id;
    mockResolvePlace.mockResolvedValue({ locationStatus: 'estimated', countryCode: 'CN' });

    await updateDayCityOverride(owner.id, tripId, '2026-09-10', 'Somewhere Vague');

    const stored = getDb().prepare(
      'SELECT city_override_country FROM days WHERE trip_id = ? AND date = ?',
    ).get(tripId, '2026-09-10');
    expect(stored.city_override_country).toBeNull();
  });

  it('a "resolved" (strong) hit is accepted — city_override_country stores the real code', async () => {
    const trip = makeTrip();
    const tripId = trip.trip.id;
    mockResolvePlace.mockResolvedValue({ locationStatus: 'resolved', countryCode: 'JP' });

    await updateDayCityOverride(owner.id, tripId, '2026-09-10', 'Okinawa');

    const stored = getDb().prepare(
      'SELECT city_override_country FROM days WHERE trip_id = ? AND date = ?',
    ).get(tripId, '2026-09-10');
    expect(stored.city_override_country).toBe('JP');
  });
});

// Plan 26 W4.7/W4.8 (F-26-32/F-26-33): browser QA against the live resolver found the
// day-override gate's strict 'resolved'-only bar was wrongly copied onto Discovery's
// country-SUGGESTION call too. 'estimated' there measures place-NAME-identity confidence (a
// romanised query against the geocoder's local-script/administrative-suffix name), not
// country correctness — every 'estimated' hit measured (Kaohsiung, Chongqing, Suzhou,
// Chengdu, 冲绳) carried the correct country, while the one genuinely ambiguous label measured
// ("Georgetown") came back 'resolved' at full confidence with a plausible-but-wrong country.
// W4.7 then tried using the lenient signal to silently ADOPT a country for catalogue
// creation, and live QA broke that too: a deliberately-garbage destination ("qwxzptlkvv")
// weak-matched an unrelated Google business ("Equinix Singapore") at the identical
// locationStatus/confidence a correct weak hit carries — no threshold on this signal
// separates them. W4.8's fix is authority, not confidence: resolveCountryForCityText (day
// override) may silently DECIDE a country and stays strict; suggestCountryForDestinationText
// (Discovery) may only ever PRE-FILL a control a human confirms, so it is safe to be lenient
// with locationStatus precisely because it is never allowed to act alone. This block asserts
// the split directly, side by side, against the identical mocked resolver response — see also
// trips.test.js:1437 above for the still-unchanged strict-path tests, and discovery.test.js
// for the route-level behaviour (including the Equinix regression test).
describe('resolveCountryForCityText vs suggestCountryForDestinationText — deliberate authority split (Plan 26 W4.7/W4.8)', () => {
  beforeEach(() => {
    mockResolvePlace.mockReset();
  });

  it('the same "estimated" (weak) hit is REJECTED by the strict day-override path and ACCEPTED as a suggestion by Discovery', async () => {
    mockResolvePlace.mockResolvedValue({ locationStatus: 'estimated', countryCode: 'TW' });

    const strictResult = await resolveCountryForCityText('Kaohsiung');
    const suggestedResult = await suggestCountryForDestinationText('Kaohsiung');

    expect(strictResult).toBeNull();
    expect(suggestedResult).toBe('TW');
  });

  it('a hit with no country at all is rejected by both paths', async () => {
    mockResolvePlace.mockResolvedValue({ locationStatus: 'estimated', countryCode: null });

    expect(await resolveCountryForCityText('Nowhereland')).toBeNull();
    expect(await suggestCountryForDestinationText('Nowhereland')).toBeNull();
  });

  it('a resolvePlace throw is treated as no-answer by both paths (no unhandled rejection)', async () => {
    mockResolvePlace.mockRejectedValue(new Error('network exploded'));

    expect(await resolveCountryForCityText('Explodeville')).toBeNull();
    expect(await suggestCountryForDestinationText('Explodeville')).toBeNull();
  });

  it('a "resolved" (strong) hit is accepted by both paths identically', async () => {
    mockResolvePlace.mockResolvedValue({ locationStatus: 'resolved', countryCode: 'SG' });

    expect(await resolveCountryForCityText('Singapore City')).toBe('SG');
    expect(await suggestCountryForDestinationText('Singapore City')).toBe('SG');
  });
});

// D-40-27 (Plan 40): a journey moves a day's city on the day it lands, at its final destination.
describe('deriveDayGeo layer 3 reads journeys (D-40-27, F-40-20 … F-40-22)', () => {
  function insertTransport(tripId, b) {
    getDb().prepare(`
      INSERT INTO bookings (trip_id, type, title, confirmation_ref, origin, destination,
                            start_datetime, end_datetime, origin_tz, destination_tz, details_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      tripId, b.type ?? 'flight', b.title, b.ref ?? 'DEMO01', b.origin ?? null, b.destination ?? null,
      b.start, b.end ?? null, b.originTz ?? null, b.destinationTz ?? null, JSON.stringify(b.details ?? {}),
    );
  }

  function insertLondonFlights(tripId) {
    insertTransport(tripId, { title: 'EK 355', origin: 'SIN - Singapore Changi', destination: 'DXB - Dubai', start: '2027-01-23T21:00', end: '2027-01-24T01:00', originTz: 'Asia/Singapore', destinationTz: 'Asia/Dubai' });
    insertTransport(tripId, { title: 'EK007', origin: 'DXB', destination: 'LHR', start: '2027-01-24T03:10:00', end: '2027-01-24T07:10:00', originTz: 'Asia/Dubai', destinationTz: 'Europe/London' });
    insertTransport(tripId, { title: 'EK010', origin: 'LGW', destination: 'DXB', start: '2027-01-28T20:25:00', end: '2027-01-29T07:20:00', originTz: 'Europe/London', destinationTz: 'Asia/Dubai' });
    insertTransport(tripId, { title: 'EK352', origin: 'DXB', destination: 'SIN', start: '2027-01-29T10:05:00', end: '2027-01-29T21:45:00', originTz: 'Asia/Dubai', destinationTz: 'Asia/Singapore' });
  }

  function makeLondonTrip(hotelDetails) {
    const trip = makeTrip({
      title: 'London Business Trip',
      destinations: [{ city: 'London', countryCode: 'GB' }],
      startDate: '2027-01-23',
      endDate: '2027-01-29',
    });
    const tripId = trip.trip.id;
    insertLondonFlights(tripId);
    insertHotelBooking(tripId, {
      checkIn: '2027-01-24T09:30', checkOut: '2027-01-28T11:00', title: 'Citadines Barbican', detailsJson: hotelDetails,
    });
    return tripId;
  }

  const cityByDate = (tripId) => Object.fromEntries(
    listDaysForTrip(tripId, owner.id, listBookingsForTrip(tripId)).map((d) => [d.date, d.resolvedCity]),
  );

  it('London trip, hotel re-picked with a locality: 23 to 28 January London, 29 January Singapore', () => {
    const tripId = makeLondonTrip({ locality: 'London', city: 'London', countryCode: 'GB' });
    const cities = cityByDate(tripId);
    for (const date of ['2027-01-23', '2027-01-24', '2027-01-25', '2027-01-26', '2027-01-27', '2027-01-28']) {
      expect(cities[date], date).toBe('London');
    }
    expect(cities['2027-01-29']).toBe('Singapore');
    // The bare-code legs hold no arrival country; EK352's arrival zone (Asia/Singapore) names it.
    const days = listDaysForTrip(tripId, owner.id, listBookingsForTrip(tripId));
    const byDate = Object.fromEntries(days.map((d) => [d.date, d]));
    expect(byDate['2027-01-29'].resolvedCountry).toBe('SG');
    expect(byDate['2027-01-29'].resolvedCountrySource).toBe('transit');
    for (const date of ['2027-01-23', '2027-01-24', '2027-01-25', '2027-01-26', '2027-01-27', '2027-01-28']) {
      expect(byDate[date].resolvedCountry, date).toBe('GB');
    }
  });

  it('London trip, hotel as stored today (no locality, admin areas only): the same days resolve the same way', () => {
    const tripId = makeLondonTrip({
      locality: null, adminAreas: { aal1: 'England', aal2: 'Greater London' }, city: 'Greater London', countryCode: 'GB',
    });
    const cities = cityByDate(tripId);
    for (const date of ['2027-01-23', '2027-01-24', '2027-01-25', '2027-01-26', '2027-01-27', '2027-01-28']) {
      expect(cities[date], date).toBe('London');
    }
    expect(cities['2027-01-29']).toBe('Singapore');
    const days = listDaysForTrip(tripId, owner.id, listBookingsForTrip(tripId));
    // 24 January: the journey landing at LHR names the city, the hotel's own city demotes.
    expect(days.find((d) => d.date === '2027-01-24').resolvedCitySource).toBe('transit');
    expect(days.find((d) => d.date === '2027-01-25').resolvedCitySource).toBe('previous');
  });

  it('a connection airport is never the day\'s city (Dubai appears on no day)', () => {
    const tripId = makeLondonTrip({ locality: 'London', city: 'London', countryCode: 'GB' });
    expect(Object.values(cityByDate(tripId))).not.toContain('Dubai');
  });

  it('an overnight one-leg flight moves the city on the day it lands, not the day it leaves', () => {
    const trip = makeTrip({ destinations: [{ city: 'Singapore', countryCode: 'SG' }], startDate: '2027-02-01', endDate: '2027-02-03' });
    const tripId = trip.trip.id;
    insertTransport(tripId, { title: 'SQ322', ref: 'SQ1', origin: 'SIN - Singapore Changi', destination: 'LHR - London Heathrow', start: '2027-02-01T23:30', end: '2027-02-02T06:00', originTz: 'Asia/Singapore', destinationTz: 'Europe/London', details: { destinationCountryCode: 'GB' } });
    const cities = cityByDate(tripId);
    expect(cities['2027-02-01']).toBe('Singapore');
    expect(cities['2027-02-02']).toBe('London');
    expect(cities['2027-02-03']).toBe('London');
    const days = listDaysForTrip(tripId, owner.id, listBookingsForTrip(tripId));
    expect(days.find((d) => d.date === '2027-02-02').resolvedCountry).toBe('GB'); // from the same last leg
    expect(days.find((d) => d.date === '2027-02-01').resolvedCountry).toBe('SG');
  });

  it('a same-day train changes the city that day', () => {
    const trip = makeTrip({ destinations: [{ city: 'Shanghai', countryCode: 'CN' }], startDate: '2027-03-01', endDate: '2027-03-02' });
    const tripId = trip.trip.id;
    insertTransport(tripId, { type: 'train', title: 'G7311', ref: 'T1', origin: 'Shanghai', destination: 'Hangzhou', start: '2027-03-01T08:00', end: '2027-03-01T09:00', details: { destinationCity: 'Hangzhou', destinationCountryCode: 'CN' } });
    expect(cityByDate(tripId)['2027-03-01']).toBe('Hangzhou');
  });

  it('a journey whose last leg has no arrival time counts on its departure date', () => {
    const trip = makeTrip({ destinations: [{ city: 'Singapore', countryCode: 'SG' }], startDate: '2027-02-01', endDate: '2027-02-02' });
    const tripId = trip.trip.id;
    insertTransport(tripId, { title: 'SQ322', ref: 'SQ1', origin: 'SIN', destination: 'LHR', start: '2027-02-01T23:30' });
    const cities = cityByDate(tripId);
    expect(cities['2027-02-01']).toBe('London');
  });

  it('a hotel active that night still wins over a journey landing that day', () => {
    const trip = makeTrip({ destinations: [{ city: 'Singapore', countryCode: 'SG' }], startDate: '2027-02-01', endDate: '2027-02-03' });
    const tripId = trip.trip.id;
    insertHotelBooking(tripId, { checkIn: '2027-02-02T14:00', checkOut: '2027-02-03T11:00', title: 'Hotel in Paris', detailsJson: { locality: 'Paris', city: 'Paris', countryCode: 'FR' } });
    insertTransport(tripId, { title: 'SQ322', ref: 'SQ1', origin: 'SIN', destination: 'LHR', start: '2027-02-01T23:30', end: '2027-02-02T06:00', originTz: 'Asia/Singapore', destinationTz: 'Europe/London' });
    const days = listDaysForTrip(tripId, owner.id, listBookingsForTrip(tripId));
    const feb2 = days.find((d) => d.date === '2027-02-02');
    expect(feb2.resolvedCity).toBe('Paris');
    expect(feb2.resolvedCitySource).toBe('hotel');
  });

  it('getMapConfigsForTrip resolves the same day geography as getTripDetail', () => {
    const tripId = makeLondonTrip({ locality: 'London', city: 'London', countryCode: 'GB' });
    const detail = getTripDetail(tripId, owner.id);
    const { geoByDayId } = getMapConfigsForTrip(getDb().prepare('SELECT * FROM trips WHERE id = ?').get(tripId));
    expect(detail.days.length).toBe(7);
    for (const day of detail.days) {
      const geo = geoByDayId.get(day.id);
      expect({ date: day.date, city: geo.city, country: geo.countryCode }).toEqual({
        date: day.date, city: day.resolvedCity, country: day.resolvedCountry,
      });
    }
  });
});

describe('booking serializers (F-40-19, D-40-10)', () => {
  it('getTripDetail and the bookings list return the same booking keys, including the airline name', async () => {
    const trip = makeTrip();
    const tripId = trip.trip.id;
    await createBooking(owner.id, tripId, {
      type: 'flight', title: 'EK007', confirmationRef: 'DEMO01', origin: 'DXB', destination: 'LHR',
      startDatetime: '2026-09-12T03:10', endDatetime: '2026-09-12T07:10', details: { carrierCode: 'EK' },
    });
    const fromDetail = getTripDetail(tripId, owner.id).bookings[0];
    const fromList = listBookings(owner.id, tripId)[0];
    expect(Object.keys(fromDetail).sort()).toEqual(Object.keys(fromList).sort());
    expect(fromDetail.airlineName).toBe(fromList.airlineName);
    expect(fromDetail.airlineName).toBeTruthy();
  });

  it('getTripDetail carries journeys derived from its bookings', async () => {
    const trip = makeTrip();
    const tripId = trip.trip.id;
    await createBooking(owner.id, tripId, { type: 'flight', title: 'A', confirmationRef: 'R1', origin: 'SIN', destination: 'DXB', startDatetime: '2026-09-12T10:00', endDatetime: '2026-09-12T14:00' });
    await createBooking(owner.id, tripId, { type: 'flight', title: 'B', confirmationRef: 'R1', origin: 'DXB', destination: 'LHR', startDatetime: '2026-09-12T16:00', endDatetime: '2026-09-12T20:00' });
    const { journeys, bookings } = getTripDetail(tripId, owner.id);
    expect(journeys).toHaveLength(1);
    expect(journeys[0].legIds).toHaveLength(2);
    expect(bookings.map((b) => b.id)).toEqual(expect.arrayContaining(journeys[0].legIds));
  });
});
