import { describe, expect, it } from 'vitest';
import { stopFromPlace } from './stopFromPlace.js';
import { VERIFIED_PLACE, UNVERIFIED_PLACE, VERIFIED_JSON, UNVERIFIED_JSON } from './stopFromPlace.fixtures.js';

describe('stopFromPlace', () => {
  it('builds the pinned shape for a verified place with coordinates, byte for byte', () => {
    expect(JSON.stringify(stopFromPlace(VERIFIED_PLACE, { city: 'Kyoto', country: 'JP' }))).toBe(VERIFIED_JSON);
  });

  it('builds the by-name shape for any other place, byte for byte', () => {
    expect(JSON.stringify(stopFromPlace(UNVERIFIED_PLACE, { city: 'Kyoto', country: null }))).toBe(UNVERIFIED_JSON);
  });

  it('sends a verified place without finite coordinates by name', () => {
    const stop = stopFromPlace({ ...VERIFIED_PLACE, lat: null }, { city: 'Kyoto', country: 'JP' });
    expect(stop).not.toHaveProperty('lat');
    expect(stop).not.toHaveProperty('coordinateSource');
  });
});
