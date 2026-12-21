import { describe, expect, it } from 'vitest';
import { cityFromAirportString } from './airports.js';

describe('cityFromAirportString', () => {
  it('reads a bare three-letter code through the airport table (F-40-21)', () => {
    expect(cityFromAirportString('LHR')).toBe('London');
    expect(cityFromAirportString(' dxb'.toUpperCase())).toBe('Dubai');
  });

  it('gives null for a bare code the table does not know', () => {
    expect(cityFromAirportString('ZZZ')).toBeNull();
  });

  it('does not treat lower-case or longer words as codes', () => {
    expect(cityFromAirportString('lhr')).toBeNull();
    expect(cityFromAirportString('Paris')).toBeNull();
  });

  it('keeps the dashed form: the table first, then the text after the dash', () => {
    expect(cityFromAirportString('LHR - London Heathrow')).toBe('London');
    expect(cityFromAirportString('ZZZ - Nowhere Intl')).toBe('Nowhere Intl');
  });

  it('is null for empty input', () => {
    expect(cityFromAirportString('')).toBeNull();
    expect(cityFromAirportString(null)).toBeNull();
  });
});
