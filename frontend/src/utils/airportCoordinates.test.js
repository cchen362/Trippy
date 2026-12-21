import { describe, expect, it } from 'vitest';
import table from './airportCoordinates.json';
import { airportCoordinates, listedAirportCodes } from './airports.js';
import { buildCoordinateTable } from '../../../backend/scripts/generateAirportCoordinates.mjs';

// D-41-4 (Plan 41): the table is generated from the codes airports.js names. This test is what fails when a code is
// added to airports.js and the script is not re-run, so the file and the script cannot silently disagree.

describe('airportCoordinates.json', () => {
  it('answers or lists as missing exactly the codes airports.js names', () => {
    const answered = Object.keys(table.airports);
    expect([...answered, ...table.missing].sort()).toEqual(listedAirportCodes());
    expect(answered.filter((code) => table.missing.includes(code))).toEqual([]);
  });

  it('names its generator and its licence', () => {
    expect(table.generatedBy).toBe('backend/scripts/generateAirportCoordinates.mjs');
    expect(table.licence).toBe('CC0 1.0');
    expect(table.retrieved).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('holds only finite, in-range coordinates', () => {
    for (const [code, { lat, lng }] of Object.entries(table.airports)) {
      expect(Number.isFinite(lat) && lat >= -90 && lat <= 90, `${code} latitude`).toBe(true);
      expect(Number.isFinite(lng) && lng >= -180 && lng <= 180, `${code} longitude`).toBe(true);
    }
  });

  it('reads a listed airport through airportCoordinates and a stranger as null', () => {
    const sin = airportCoordinates(' sin ');
    expect(sin.lat).toBeCloseTo(1.36, 1);
    expect(sin.lng).toBeCloseTo(103.99, 1);
    expect(airportCoordinates('ZZZ')).toBeNull();
    expect(airportCoordinates('')).toBeNull();
    expect(airportCoordinates(null)).toBeNull();
  });
});

describe('buildCoordinateTable', () => {
  const row = (item, code, lat, lng, links, preferred = false) => ({ item: `http://www.wikidata.org/entity/${item}`, code, lat, lng, links, preferred });

  it('takes a preferred statement over more sitelinks, then more sitelinks, then the older item', () => {
    const { airports, contested } = buildCoordinateTable(['AAA', 'BBB', 'CCC'], [
      row('Q10', 'AAA', 1, 1, 50), row('Q20', 'AAA', 2, 2, 5, true),
      row('Q30', 'BBB', 3, 3, 5), row('Q40', 'BBB', 4, 4, 9),
      row('Q60', 'CCC', 6, 6, 7), row('Q50', 'CCC', 5, 5, 7),
    ]);
    expect(airports).toEqual({ AAA: { lat: 2, lng: 2 }, BBB: { lat: 4, lng: 4 }, CCC: { lat: 5, lng: 5 } });
    expect(contested).toHaveLength(3);
  });

  it('lists an unanswered code as missing and ignores a code that was not asked for', () => {
    const { airports, missing } = buildCoordinateTable(['AAA', 'ZZZ'], [row('Q1', 'AAA', 1, 2, 3), row('Q2', 'XXX', 9, 9, 9)]);
    expect(Object.keys(airports)).toEqual(['AAA']);
    expect(missing).toEqual(['ZZZ']);
  });

  it('rounds to four decimals, keeps one coordinate per item and sorts the keys', () => {
    const { airports } = buildCoordinateTable(['BBB', 'AAA'], [
      row('Q1', 'BBB', 1.123456, 2.987654, 3),
      row('Q2', 'AAA', 5.5, 6.6, 3), row('Q2', 'AAA', 5.4, 9.9, 3),
    ]);
    expect(Object.keys(airports)).toEqual(['AAA', 'BBB']);
    expect(airports.AAA).toEqual({ lat: 5.4, lng: 9.9 });
    expect(airports.BBB).toEqual({ lat: 1.1235, lng: 2.9877 });
  });
});
