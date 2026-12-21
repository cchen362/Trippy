import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

vi.mock('../src/config.js', () => ({
  config: { anthropicApiKey: 'test-key' },
}));
// A flight's own stop is resolved at write time: stub the provider boundary (no network in unit tests).
vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn().mockResolvedValue({
    lat: 25.2, lng: 55.3, resolvedName: 'Dubai', resolvedAddress: 'Dubai', coordinateSystem: 'wgs84',
    coordinateSource: 'nominatim', locationStatus: 'resolved', confidence: 0.9, providerId: 'osm:1', countryCode: 'AE',
  }),
}));
vi.mock('../src/services/unsplash.js', () => ({
  selectPhoto: vi.fn().mockResolvedValue(null),
  trackDownload: vi.fn(),
}));
vi.mock('../src/services/claude.js', () => ({
  generatePhotoDescriptor: vi.fn().mockResolvedValue(null),
}));

const { initDb, getDb } = await import('../src/db/database.js');
const { runMigrations } = await import('../src/db/migrations.js');
const authService = await import('../src/services/auth.js');
const { createTrip } = await import('../src/services/trips.js');
const { createBooking, updateBooking, listBookings } = await import('../src/services/bookings.js');
const { resolveAirlineName } = await import('../src/services/airlines.js');
const { BOOKING_DETAILS, DETAIL_KEYS_BY_TYPE, unlistedDetailKeys, namedDetailsOf } = await import('../src/services/bookingDetails.js');

let tmpDir;
let owner;
let tripId;

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-details-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  owner = authService.setup('owner', 'password123', 'Trip Owner').user;
  tripId = createTrip(owner.id, {
    title: 'Dubai', destinations: ['Dubai'], destinationCountries: ['AE'],
    startDate: '2026-09-10', endDate: '2026-09-20', travellers: 'solo', interestTags: [], pace: 'moderate',
  }).trip.id;
});

afterEach(() => {
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

describe('resolveAirlineName (D-40-6)', () => {
  it('a stored airlineName wins over the table', () => {
    expect(resolveAirlineName({ airlineName: ' Emirates SkyCargo ', carrierCode: 'EK' })).toBe('Emirates SkyCargo');
  });

  it('falls back to the table by carrierCode, trimmed and upper-cased', () => {
    expect(resolveAirlineName({ carrierCode: 'EK' })).toBe('Emirates');
    expect(resolveAirlineName({ airlineName: '  ', carrierCode: ' ek ' })).toBe('Emirates');
  });

  it('is null when neither is held, or the code is not in the table', () => {
    expect(resolveAirlineName({})).toBeNull();
    expect(resolveAirlineName(null)).toBeNull();
    expect(resolveAirlineName({ carrierCode: 'ZZ9' })).toBeNull();
    expect(resolveAirlineName({ carrierCode: 'constructor' })).toBeNull();
  });
});

describe('formatBooking airlineName (D-40-6)', () => {
  it('a flight carries the resolved name and detailsJson stays as stored', async () => {
    const booking = await createBooking(owner.id, tripId, {
      type: 'flight', title: 'EK007 to London', startDatetime: '2026-09-14T08:35', detailsJson: { carrierCode: 'EK', flightNumber: '007' },
    });
    expect(booking.airlineName).toBe('Emirates');
    expect(booking.detailsJson).toEqual({ carrierCode: 'EK', flightNumber: '007' });
  });

  it('is null for a flight with no airline and for any other type, even with a carrierCode', async () => {
    const bare = await createBooking(owner.id, tripId, { type: 'flight', title: 'Flight home', startDatetime: '2026-09-14T08:35', detailsJson: {} });
    expect(bare.airlineName).toBeNull();
    const hotel = await createBooking(owner.id, tripId, { type: 'hotel', title: 'Hotel', startDatetime: '2026-09-14T15:00', detailsJson: { carrierCode: 'EK' } });
    expect(hotel.airlineName).toBeNull();
  });
});

describe('a flight titled with its designator is stored split on every write (F-40-5)', () => {
  it('createBooking reads the designator from the title', async () => {
    const booking = await createBooking(owner.id, tripId, { type: 'flight', title: 'EK007', startDatetime: '2026-09-14T08:35' });
    expect(booking.detailsJson).toEqual({ carrierCode: 'EK', flightNumber: '007' });
  });

  it('createBooking leaves a title that is not a designator, a codeshare and a held flight number alone', async () => {
    const titled = await createBooking(owner.id, tripId, { type: 'flight', title: 'Emirates to London', startDatetime: '2026-09-14T08:35' });
    expect(titled.detailsJson).toEqual({});
    const codeshare = await createBooking(owner.id, tripId, { type: 'flight', title: 'EK007', startDatetime: '2026-09-14T08:35', detailsJson: { carrierCode: 'QF' } });
    expect(codeshare.detailsJson).toEqual({ carrierCode: 'QF' });
    const held = await createBooking(owner.id, tripId, { type: 'flight', title: 'EK007', startDatetime: '2026-09-14T08:35', detailsJson: { carrierCode: 'KE', flightNumber: '012' } });
    expect(held.detailsJson).toEqual({ carrierCode: 'KE', flightNumber: '012' });
  });

  it('updateBooking uses the incoming title, else the stored one, and writes details only when they changed', async () => {
    const booking = await createBooking(owner.id, tripId, { type: 'flight', title: 'Flight out', startDatetime: '2026-09-14T08:35', detailsJson: { seat: '23K' } });
    const renamed = await updateBooking(owner.id, booking.id, { title: 'EK355' });
    expect(renamed.detailsJson).toEqual({ seat: '23K', carrierCode: 'EK', flightNumber: '355' });

    const stored = getDb().prepare('SELECT details_json FROM bookings WHERE id = ?').get(booking.id).details_json;
    const touched = await updateBooking(owner.id, booking.id, { confirmationRef: 'XYZ' });
    expect(getDb().prepare('SELECT details_json FROM bookings WHERE id = ?').get(booking.id).details_json).toBe(stored);
    expect(touched.detailsJson).toEqual(renamed.detailsJson);

    const sent = await updateBooking(owner.id, booking.id, { detailsJson: {} });
    expect(sent.detailsJson).toEqual({ carrierCode: 'EK', flightNumber: '355' });
  });

  it('updateBooking normalises a stored flight whose title is a designator and which holds no flight number', async () => {
    const hotel = await createBooking(owner.id, tripId, { type: 'hotel', title: 'EK007', startDatetime: '2026-09-14T15:00' });
    expect(hotel.detailsJson).toEqual({});
    const asFlight = await updateBooking(owner.id, hotel.id, { type: 'flight' });
    expect(asFlight.detailsJson).toEqual({ carrierCode: 'EK', flightNumber: '007' });
    expect(listBookings(owner.id, tripId).find((b) => b.id === hotel.id).airlineName).toBe('Emirates');
  });
});

describe('bookingDetails.js (D-40-8, D-40-9)', () => {
  it('every key shown for a type, and every Trippy key, has a description or is Trippy-owned', () => {
    for (const keys of Object.values(DETAIL_KEYS_BY_TYPE)) {
      for (const key of keys) expect(BOOKING_DETAILS[key]).toBeDefined();
    }
  });

  it('names the keys it holds that are neither shown nor Trippy-owned, and only the held, non-empty details', () => {
    expect(unlistedDetailKeys('flight', { transfer: 'x', class: 'y', seat: '1A', lat: 1, importedFrom: {} })).toEqual(['transfer', 'class']);
    expect(unlistedDetailKeys('hotel', { seat: '1A' })).toEqual(['seat']);
    expect(namedDetailsOf('flight', { seat: ' 23K ', cabin: '', aircraft: '  ', roomType: 'Deluxe' })).toEqual({ seat: ' 23K ' });
  });
});
