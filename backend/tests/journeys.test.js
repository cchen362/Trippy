import { describe, expect, it } from 'vitest';
import { deriveJourneys } from '../src/services/journeys.js';

let nextId = 1;
function leg(overrides) {
  return {
    id: `b${nextId++}`,
    type: 'flight',
    confirmationRef: 'DEMO01',
    origin: null,
    destination: null,
    startDatetime: null,
    endDatetime: null,
    originTz: null,
    destinationTz: null,
    detailsJson: {},
    ...overrides,
  };
}

const EK355 = () => leg({
  id: 'EK355', origin: 'SIN - Singapore Changi', destination: 'DXB - Dubai',
  startDatetime: '2027-01-23T21:00', endDatetime: '2027-01-24T01:00',
  originTz: 'Asia/Singapore', destinationTz: 'Asia/Dubai',
  detailsJson: { providerPayload: { arrival: { airport: { iata: 'DXB' } } } },
});
const EK007 = () => leg({
  id: 'EK007', origin: 'DXB', destination: 'LHR',
  startDatetime: '2027-01-24T03:10:00', endDatetime: '2027-01-24T07:10:00',
  originTz: 'Asia/Dubai', destinationTz: 'Europe/London',
});
const EK010 = () => leg({
  id: 'EK010', origin: 'LGW', destination: 'DXB',
  startDatetime: '2027-01-28T20:25:00', endDatetime: '2027-01-29T07:20:00',
  originTz: 'Europe/London', destinationTz: 'Asia/Dubai',
});
const EK352 = () => leg({
  id: 'EK352', origin: 'DXB', destination: 'SIN',
  startDatetime: '2027-01-29T10:05:00', endDatetime: '2027-01-29T21:45:00',
  originTz: 'Asia/Dubai', destinationTz: 'Asia/Singapore',
});

describe('deriveJourneys — the London trip', () => {
  it('forms exactly two journeys with their layovers and durations', () => {
    const journeys = deriveJourneys([EK355(), EK007(), EK010(), EK352()]);
    expect(journeys).toHaveLength(2);

    const [out, back] = journeys;
    expect(out).toMatchObject({
      id: 'EK355', type: 'flight', legIds: ['EK355', 'EK007'],
      origin: 'SIN - Singapore Changi', destination: 'LHR',
      departsAt: '2027-01-23T21:00', arrivesAt: '2027-01-24T07:10:00',
      minutes: 1090,
      legs: [{ id: 'EK355', minutes: 480 }, { id: 'EK007', minutes: 480 }],
      layovers: [{ place: 'DXB - Dubai', minutes: 130 }],
    });
    expect(back).toMatchObject({
      id: 'EK010', legIds: ['EK010', 'EK352'], origin: 'LGW', destination: 'SIN',
      layovers: [{ place: 'DXB', minutes: 165 }],
    });
  });

  it('is the same when the legs arrive out of order', () => {
    const journeys = deriveJourneys([EK352(), EK007(), EK010(), EK355()]);
    expect(journeys.map((j) => j.legIds)).toEqual([['EK355', 'EK007'], ['EK010', 'EK352']]);
  });
});

describe('deriveJourneys — the rule', () => {
  it('splits an open-jaw return nine days later with the same reference', () => {
    const out = leg({ origin: 'SIN', destination: 'LHR', startDatetime: '2027-01-23T21:00', endDatetime: '2027-01-24T07:10' });
    const back = leg({ origin: 'LHR', destination: 'SIN', startDatetime: '2027-02-01T10:00', endDatetime: '2027-02-02T06:00' });
    expect(deriveJourneys([out, back])).toHaveLength(2);
  });

  it('joins at exactly 24 hours and splits at 25', () => {
    const pair = (secondDeparture) => [
      leg({ origin: 'SIN', destination: 'DXB', startDatetime: '2027-01-23T10:00', endDatetime: '2027-01-23T14:00' }),
      leg({ origin: 'DXB', destination: 'LHR', startDatetime: secondDeparture, endDatetime: '2027-01-25T20:00' }),
    ];
    expect(deriveJourneys(pair('2027-01-24T14:00'))).toHaveLength(1); // 24 h
    expect(deriveJourneys(pair('2027-01-24T15:00'))).toHaveLength(2); // 25 h
  });

  it('does not join when the earlier leg has no arrival time', () => {
    const first = leg({ origin: 'SIN', destination: 'DXB', startDatetime: '2027-01-23T10:00' });
    const second = leg({ origin: 'DXB', destination: 'LHR', startDatetime: '2027-01-23T16:00', endDatetime: '2027-01-23T20:00' });
    expect(deriveJourneys([first, second])).toHaveLength(2);
  });

  it('does not join a later leg that departs before the earlier one lands', () => {
    const first = leg({ origin: 'SIN', destination: 'DXB', startDatetime: '2027-01-23T10:00', endDatetime: '2027-01-23T14:00' });
    const second = leg({ origin: 'DXB', destination: 'LHR', startDatetime: '2027-01-23T13:00', endDatetime: '2027-01-23T20:00' });
    expect(deriveJourneys([first, second])).toHaveLength(2);
  });

  it('keeps two tickets with different references apart', () => {
    const first = leg({ origin: 'SIN', destination: 'DXB', startDatetime: '2027-01-23T10:00', endDatetime: '2027-01-23T14:00' });
    const second = leg({ confirmationRef: 'ZZ9999', origin: 'DXB', destination: 'LHR', startDatetime: '2027-01-23T16:00', endDatetime: '2027-01-23T20:00' });
    expect(deriveJourneys([first, second])).toHaveLength(2);
  });

  it('compares references trimmed and case-insensitively, and never joins on an empty one', () => {
    const mk = (ref2) => [
      leg({ confirmationRef: ' demo01 ', origin: 'SIN', destination: 'DXB', startDatetime: '2027-01-23T10:00', endDatetime: '2027-01-23T14:00' }),
      leg({ confirmationRef: ref2, origin: 'DXB', destination: 'LHR', startDatetime: '2027-01-23T16:00', endDatetime: '2027-01-23T20:00' }),
    ];
    expect(deriveJourneys(mk('DEMO01'))).toHaveLength(1);
    const blank = mk('  ');
    blank[0].confirmationRef = '  ';
    expect(deriveJourneys(blank)).toHaveLength(2);
  });

  it('joins a train pair by station name, and by city when stations are not both given', () => {
    const t1 = leg({ type: 'train', confirmationRef: 'T1', origin: 'London', destination: 'Paris', startDatetime: '2027-03-01T08:00', endDatetime: '2027-03-01T11:00', detailsJson: { destinationStation: 'Gare du Nord' } });
    const t2 = leg({ type: 'train', confirmationRef: 'T1', origin: 'Paris', destination: 'Lyon', startDatetime: '2027-03-01T12:00', endDatetime: '2027-03-01T14:00', detailsJson: { originStation: ' gare du nord ' } });
    expect(deriveJourneys([t1, t2])).toHaveLength(1);

    const t3 = leg({ type: 'train', confirmationRef: 'T1', origin: 'Paris', destination: 'Lyon', startDatetime: '2027-03-01T12:00', endDatetime: '2027-03-01T14:00', detailsJson: { originStation: 'Gare de Lyon' } });
    expect(deriveJourneys([t1, t3])).toHaveLength(2); // both give stations and they differ

    const c1 = leg({ type: 'train', confirmationRef: 'T2', destination: 'x', startDatetime: '2027-03-01T08:00', endDatetime: '2027-03-01T11:00', detailsJson: { destinationCity: 'Paris' } });
    const c2 = leg({ type: 'train', confirmationRef: 'T2', origin: 'y', startDatetime: '2027-03-01T12:00', endDatetime: '2027-03-01T14:00', detailsJson: { originCity: 'PARIS' } });
    expect(deriveJourneys([c1, c2])).toHaveLength(1);
  });

  it('never joins different types', () => {
    const f = leg({ origin: 'SIN', destination: 'DXB', startDatetime: '2027-01-23T10:00', endDatetime: '2027-01-23T14:00' });
    const t = leg({ type: 'train', origin: 'DXB', destination: 'Abu Dhabi', startDatetime: '2027-01-23T16:00', endDatetime: '2027-01-23T18:00' });
    expect(deriveJourneys([f, t])).toHaveLength(2);
  });

  it('reads the airport code from the provider payload first', () => {
    const first = leg({ origin: 'SIN', destination: 'Dubai International', startDatetime: '2027-01-23T10:00', endDatetime: '2027-01-23T14:00', detailsJson: { providerPayload: { arrival: { airport: { iata: 'DXB' } } } } });
    const second = leg({ origin: 'Dubai', destination: 'LHR', startDatetime: '2027-01-23T16:00', endDatetime: '2027-01-23T20:00', detailsJson: { providerPayload: { departure: { airport: { iata: 'DXB' } } } } });
    expect(deriveJourneys([first, second])).toHaveLength(1);
  });

  it('keeps a field with no code as a one-leg journey', () => {
    const first = leg({ origin: 'Singapore', destination: 'Dubai', startDatetime: '2027-01-23T10:00', endDatetime: '2027-01-23T14:00' });
    const second = leg({ origin: 'Dubai', destination: 'London', startDatetime: '2027-01-23T16:00', endDatetime: '2027-01-23T20:00' });
    expect(deriveJourneys([first, second])).toHaveLength(2);
  });

  it('gives a single leg its own journey, and nulls durations without zones', () => {
    const [journey] = deriveJourneys([leg({ id: 'solo', origin: 'SIN', destination: 'DXB', startDatetime: '2027-01-23T10:00', endDatetime: '2027-01-23T14:00' })]);
    expect(journey).toMatchObject({ id: 'solo', legIds: ['solo'], layovers: [], minutes: null, legs: [{ id: 'solo', minutes: null }] });
  });

  it('ignores hotels and other bookings', () => {
    expect(deriveJourneys([leg({ type: 'hotel' }), leg({ type: 'other' })])).toEqual([]);
  });
});
