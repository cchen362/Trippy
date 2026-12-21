import { describe, expect, it } from 'vitest';
import {
  airportPlaceName, dayOffset, formatDuration, hasClockTime, legDesignator, mergeExpenseSummaries,
  placeCity, resolvedAirlineName, terminalLong, terminalShort, wallMinutesBetween,
} from './bookingDisplay.js';

describe('terminalShort (D-40-12)', () => {
  it.each([
    ['3', 'T3'], ['Terminal 3', 'T3'], ['terminal 3', 'T3'], ['T3', 'T3'], ['t3', 'T3'], ['2E', 'T2E'],
    ['North', 'North Terminal'], ['North Terminal', 'North Terminal'], ['Terminal North', 'North Terminal'],
    ['  3  ', 'T3'], ['Terminal 1 (Domestic)', 'Terminal 1 (Domestic)'], ['', ''], [null, ''], [undefined, ''],
  ])('%j -> %j', (raw, expected) => {
    expect(terminalShort(raw)).toBe(expected);
  });
});

describe('terminalLong (D-40-12)', () => {
  it.each([
    ['1', 'Terminal 1'], ['T3', 'Terminal 3'], ['Terminal 3', 'Terminal 3'], ['2e', 'Terminal 2E'],
    ['North', 'North Terminal'], ['North Terminal', 'North Terminal'], ['Terminal 1 (Domestic)', 'Terminal 1 (Domestic)'],
    ['', ''], [null, ''],
  ])('%j -> %j', (raw, expected) => {
    expect(terminalLong(raw)).toBe(expected);
  });
});

describe('formatDuration', () => {
  it.each([
    [480, '8h 00m'], [130, '2h 10m'], [65, '1h 05m'], [60, '1h 00m'], [55, '55m'], [1, '1m'], [1500, '25h 00m'],
    [0, ''], [-5, ''], [null, ''], [undefined, ''], [NaN, ''], ['130', ''],
  ])('%j -> %j', (minutes, expected) => {
    expect(formatDuration(minutes)).toBe(expected);
  });
});

describe('dayOffset', () => {
  it('reads the offset from the two wall-clock dates', () => {
    expect(dayOffset('2027-01-23T21:00', '2027-01-24T01:00')).toBe('+1');
    expect(dayOffset('2027-01-23T21:00:00', '2027-01-25T07:10')).toBe('+2');
    expect(dayOffset('2027-01-24T03:10', '2027-01-24T07:10')).toBe('');
  });
  it('crosses a month and a year', () => {
    expect(dayOffset('2026-12-31T23:00', '2027-01-01T05:00')).toBe('+1');
    expect(dayOffset('2027-02-28T22:00', '2027-03-01T02:00')).toBe('+1');
  });
  it('gives a minus offset when the arrival date is earlier', () => {
    expect(dayOffset('2027-01-24T01:00', '2027-01-23T21:00')).toBe('-1');
  });
  it('is empty when either side is missing or unreadable', () => {
    expect(dayOffset(null, '2027-01-24T01:00')).toBe('');
    expect(dayOffset('2027-01-24T01:00', undefined)).toBe('');
    expect(dayOffset('soon', 'later')).toBe('');
  });
});

describe('wallMinutesBetween and hasClockTime', () => {
  it('counts minutes in one place and refuses a non-positive span', () => {
    expect(wallMinutesBetween('2027-01-26T19:30', '2027-01-26T22:00')).toBe(150);
    expect(wallMinutesBetween('2027-01-26T22:00', '2027-01-26T19:30')).toBeNull();
    expect(wallMinutesBetween('2027-01-26', null)).toBeNull();
  });
  it('tells a clock time from a bare date', () => {
    expect(hasClockTime('2027-01-24T09:30')).toBe(true);
    expect(hasClockTime('2027-01-24')).toBe(false);
    expect(hasClockTime(null)).toBe(false);
  });
});

describe('place names', () => {
  it('takes the text after the dash, or the city of a bare code', () => {
    expect(airportPlaceName('SIN - Singapore Changi')).toBe('Singapore Changi');
    expect(airportPlaceName('DXB - Dubai')).toBe('Dubai');
    expect(airportPlaceName('LHR')).toBe('London');
    expect(airportPlaceName('ZZZ')).toBe('ZZZ');
    expect(airportPlaceName('Chengdu East')).toBe('Chengdu East');
    expect(airportPlaceName('')).toBe('');
    expect(airportPlaceName(null)).toBe('');
  });
  it('gives a city for a headline or a layover', () => {
    expect(placeCity('SIN - Singapore Changi')).toBe('Singapore');
    expect(placeCity('DXB')).toBe('Dubai');
    expect(placeCity('DXB - Dubai')).toBe('Dubai');
    expect(placeCity('Kuala Lumpur')).toBe('Kuala Lumpur');
    expect(placeCity(undefined)).toBe('');
  });
});

describe('leg identity', () => {
  it('names a flight by its designator, else its title', () => {
    expect(legDesignator({ title: 'EK007', detailsJson: { carrierCode: 'EK', flightNumber: '007' } })).toBe('EK 007');
    expect(legDesignator({ title: 'EK007', detailsJson: {} })).toBe('EK007');
    expect(legDesignator({ title: 'x', detailsJson: { trainNumber: 'G8501' } })).toBe('G8501');
    expect(legDesignator(null)).toBe('');
  });
  it('prefers the resolved airline name over the stored one (F-40-19)', () => {
    expect(resolvedAirlineName({ airlineName: 'Emirates', detailsJson: {} })).toBe('Emirates');
    expect(resolvedAirlineName({ airlineName: null, detailsJson: { airlineName: 'Scoot' } })).toBe('Scoot');
    expect(resolvedAirlineName({ airlineName: null, detailsJson: {} })).toBe('');
  });
});

describe('mergeExpenseSummaries', () => {
  it('names the amount only when one cost exists across the legs', () => {
    const single = { amount: 100, currency: 'SGD' };
    expect(mergeExpenseSummaries([{ count: 0 }, { count: 1, single }])).toEqual({ count: 1, single });
    expect(mergeExpenseSummaries([{ count: 1, single }, { count: 1, single }])).toEqual({ count: 2 });
    expect(mergeExpenseSummaries([undefined, { count: 0 }])).toEqual({ count: 0 });
  });
});
