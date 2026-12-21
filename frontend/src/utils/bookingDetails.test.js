import { describe, expect, it } from 'vitest';
import * as mirror from './bookingDetails.js';
import * as backend from '../../../backend/src/services/bookingDetails.js';

// D-40-8 (Plan 40): the frontend's list is a mirror of the backend's. This test is the only thing
// that keeps them equal, so it reads the backend module itself rather than a copy of its data.
describe('booking details mirror (D-40-8)', () => {
  it('holds the same details, keys per type and Trippy keys as the backend', () => {
    expect(mirror.BOOKING_DETAILS).toEqual(backend.BOOKING_DETAILS);
    expect(mirror.DETAIL_KEYS_BY_TYPE).toEqual(backend.DETAIL_KEYS_BY_TYPE);
    expect(mirror.TRIPPY_DETAIL_KEYS).toEqual(backend.TRIPPY_DETAIL_KEYS);
  });

  it('exports the same names', () => {
    expect(Object.keys(mirror).sort()).toEqual(Object.keys(backend).sort());
  });

  const fixtures = [
    ['flight', { seat: '23K', class: 'J', transfer: 'x', providerPayload: { a: 1 }, flightNumber: '007', note: ' ' }],
    ['hotel', { roomType: 'Deluxe', seat: '1', city: 'Dubai' }],
    ['flight', {}],
    ['train', { seatClass: '2nd', coach: '5', agentReference: '' }],
    ['unknown', { note: 'hi', foo: 'bar' }],
  ];

  it.each(fixtures)('unlistedDetailKeys and namedDetailsOf agree for %s', (type, details) => {
    expect(mirror.unlistedDetailKeys(type, details)).toEqual(backend.unlistedDetailKeys(type, details));
    expect(mirror.namedDetailsOf(type, details)).toEqual(backend.namedDetailsOf(type, details));
  });

  it('agrees on a missing details object', () => {
    expect(mirror.unlistedDetailKeys('flight', null)).toEqual(backend.unlistedDetailKeys('flight', null));
    expect(mirror.namedDetailsOf('flight', undefined)).toEqual(backend.namedDetailsOf('flight', undefined));
  });
});
