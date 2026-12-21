import { describe, expect, it } from 'vitest';
import { cityFromAirportString } from '../src/utils/airports.js';

describe('cityFromAirportString', () => {
  it('reads a bare three-letter code (the shape the MCP stores)', () => {
    expect(cityFromAirportString('LHR')).toBe('London');
    expect(cityFromAirportString(' SIN ')).toBe('Singapore');
  });

  it('returns null for an unknown bare code', () => {
    expect(cityFromAirportString('ZZZ')).toBeNull();
  });

  it('reads the dashed form as before', () => {
    expect(cityFromAirportString('LHR - London Heathrow')).toBe('London');
    expect(cityFromAirportString('ZZZ - Somewhere Field')).toBe('Somewhere Field');
  });

  it('reads the en-dash form', () => {
    expect(cityFromAirportString('CTU – Chengdu Shuangliu')).toBe('Chengdu');
  });

  it('returns null for nothing', () => {
    expect(cityFromAirportString(null)).toBeNull();
    expect(cityFromAirportString('')).toBeNull();
  });
});
