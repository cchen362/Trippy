import { describe, expect, it } from 'vitest';
import { heldBooking, heldPlace, heldUndated, mergeDay } from '../src/services/planInTripRules.js';

// What a trip already holds of an import, and the order of a day (Plan 47 W5, D-47-30, D-47-32). Everything here is invented.
const DAYS = [
  { date: '2099-05-12', stops: [{ id: 's1', title: 'TP 1359', time: '09:40' }, { id: 's2', title: 'Museum Example', time: null }] },
  { date: '2099-05-13', stops: [] },
  { date: '2099-05-14', stops: [{ id: 's3', title: 'Museum Example!', time: '10:00' }] },
];
const place = (name, extra = {}) => ({ name, title: name, ...extra });

describe('a place the trip holds', () => {
  it('is found by its name or its title, on its own day first', () => {
    expect(heldPlace(DAYS, '2099-05-14', place('museum example'))).toEqual({ date: '2099-05-14', stopId: 's3' });
    expect(heldPlace(DAYS, '2099-05-13', place('Museum Example'))).toEqual({ date: '2099-05-12', stopId: 's2' });
    expect(heldPlace(DAYS, '2099-05-13', place('Museum Example', { title: 'Morning at the museum' }))).toMatchObject({ stopId: 's2' });
    expect(heldPlace(DAYS, '2099-05-13', place('Museum'))).toBeNull();
    expect(heldPlace([{ date: 'x', stops: [{ id: 's', title: '!!!' }] }], 'x', place('…'))).toBeNull();
  });

  it('without a day is held by a stop or by a save', () => {
    const trip = {
      days: DAYS, savedNames: ['LX Example', '太古里 Taikoo Li'], savedElsewhere: [],
    };
    expect(heldUndated(trip, place('Museum Example'))).toMatchObject({ date: '2099-05-12' });
    expect(heldUndated(trip, place('Lx example'))).toEqual({ saved: true });
    expect(heldUndated(trip, place('太古里 Taikoo Li'))).toEqual({ saved: true });
    expect(heldUndated(trip, place('Palace Example'))).toBeNull();
  });

  it('without a day in a town the trip does not hold is held by a save of that town alone', () => {
    const trip = { days: DAYS, savedNames: [], savedElsewhere: [{ town: 'evora', names: ['Bone Chapel'] }] };
    expect(heldUndated(trip, { ...place('Bone Chapel'), city: 'Évora' })).toEqual({ saved: true });
    expect(heldUndated(trip, { ...place('Bone Chapel'), city: 'Faro' })).toBeNull();
  });
});

describe('mergeDay', () => {
  const line = (stops, places) => mergeDay(stops, places).map(({ stopId, ref, refs }) => (stopId ? [stopId, ...refs].join('=') : ref)).join(' ');
  const stop = (id, time = null) => ({ id, time });
  const row = (ref, time = '', extra = {}) => ({ ref, time, ...extra });

  it.each([
    ['nothing there', [], [row('p1'), row('p2')], 'p1 p2'],
    ['the trip goes first where neither says a time', [stop('s1'), stop('s2')], [row('p1'), row('p2')], 's1 s2 p1 p2'],
    ['a row counts from the last time before it', [stop('s1', '09:40'), stop('s2'), stop('s3', '20:00')], [row('p1', '09:30'), row('p2'), row('p3', '14:00'), row('p4')], 'p1 p2 s1 s2 p3 p4 s3'],
    ['a tie goes to the trip', [stop('s1', '10:00')], [row('p1', '10:00')], 's1 p1'],
    ['both lists keep their own order, even against their times', [stop('s1', '18:00'), stop('s2', '09:00')], [row('p1', '19:00'), row('p2', '08:00')], 's1 s2 p1 p2'],
    ['what follows a place the day holds follows the trip\'s row', [stop('s1', '09:30'), stop('s2', '16:00')], [row('p1', '09:00', { stopId: 's1' }), row('p2')], 's1=p1 p2 s2'],
    ['a place that is left out moves nothing', [stop('s1', '12:00')], [row('p1', '15:00', { out: true }), row('p2')], 'p2 s1 p1'],
    ['a time that is no clock time counts for nothing', [stop('s1', 'flexible')], [row('p1')], 's1 p1'],
  ])('%s', (_name, stops, places, expected) => expect(line(stops, places)).toBe(expected));

  const leg = (id, time, from, to) => ({ ...stop(id, time), from, to });
  const inTown = (city, ref, time, extra) => row(ref, time, { city, ...extra });
  const FLIGHT = leg('fly', '07:20', 'Zurich', 'Lisbon');
  it.each([
    ['a landing goes before the first untimed place in its town', [FLIGHT, stop('hotel', '15:00')], [inTown('Lisbon', 'p1'), inTown('Lisbon', 'p2'), inTown('Lisbon', 'p3', '19:30')], 'fly p1 p2 hotel p3'],
    ['what is done before leaving stays above it', [FLIGHT], [inTown('Zurich', 'p1'), inTown('lisbon', 'p2')], 'p1 fly p2'],
    ['a stated time still decides', [FLIGHT], [inTown('Lisbon', 'p1', '06:00'), inTown('Lisbon', 'p2')], 'p1 fly p2'],
    ['also for the places the plan puts before it', [FLIGHT], [inTown('Lisbon', 'p1'), inTown('Lisbon', 'p2', '06:00'), inTown('Lisbon', 'p3')], 'p1 p2 fly p3'],
    ['a place left out states nothing', [FLIGHT], [inTown('Lisbon', 'p1'), inTown('Lisbon', 'p2', '06:00', { out: true })], 'fly p1 p2'],
    ['the last leg of a connection is the one that lands', [leg('one', '07:20', 'Zurich', 'Madrid'), leg('two', '11:00', 'Madrid', 'Lisbon')], [inTown('Lisbon', 'p1')], 'one two p1'],
    ['a day trip leaves the morning before it alone', [leg('out', '09:00', 'Lisbon', 'Sintra'), leg('back', '18:00', 'Sintra', 'Lisbon')], [inTown('Lisbon', 'p1'), inTown('Sintra', 'p2'), inTown('Lisbon', 'p3')], 'p1 out p2 p3 back'],
    ['the trip\'s own rows never move for it', [stop('walk'), FLIGHT], [inTown('Lisbon', 'p1')], 'walk fly p1'],
    ['a journey that names no town moves nothing', [leg('fly', '07:20', null, null)], [inTown('', 'p1')], 'p1 fly'],
  ])('%s (D-47-33)', (_name, stops, places, expected) => expect(line(stops, places)).toBe(expected));
});

describe('a booking the trip holds', () => {
  const START = '2099-05-12';
  const booking = (type, title, overrides = {}) => ({ type, title, confirmationRef: null, startDatetime: null, endDatetime: null, origin: null, destination: null, detailsJson: {}, ...overrides });
  const train = (overrides) => booking('train', 'Train', { origin: 'Porto', destination: 'Braga', startDatetime: '2099-05-14T09:15:00', ...overrides });
  const hotel = (title, from, to, overrides) => booking('hotel', title, { startDatetime: `${from}T15:00:00`, endDatetime: to && `${to}T11:00:00`, ...overrides });
  const flight = (number, overrides) => booking('flight', 'Flight', {
    origin: 'LHR - London Heathrow', destination: 'LIS', startDatetime: '2099-05-12T08:20:00', detailsJson: { carrierCode: 'TP', flightNumber: number }, ...overrides,
  });
  const reason = (held, pasted) => heldBooking([held], pasted, START).reason;
  const HOTEL = hotel('Hotel Example', '2099-05-12', '2099-05-16', { confirmationRef: 'DEMO02' });

  it.each([
    ['the same reference and date', train({ confirmationRef: 'DEMO05' }), train({ confirmationRef: 'demo 05', title: 'IC' }), 'reference'],
    ['the same route and date, one without a reference', train({ confirmationRef: 'DEMO05' }), train({ startDatetime: '2099-05-14T09:20:00' }), 'route'],
    ['one printing the city and the other the station', train({ origin: 'Porto Campanhã', detailsJson: { originCity: 'Porto' } }), train(), 'route'],
    ['one flight written two ways', flight('1359'), flight('01359', { origin: 'London (LHR)', destination: 'Lisbon LIS' }), 'route'],
    ['a hotel under its reference with other dates', HOTEL, hotel('Hotel Example', '2099-05-13', '2099-05-17', { confirmationRef: 'DEMO02' }), 'other_dates'],
    ['the same hotel for some of the same nights', HOTEL, hotel('hotel example', '2099-05-15', '2099-05-18'), 'stay'],
    ['a ticket of the same title and date', booking('other', 'Fado Example', { startDatetime: '2099-05-13T20:00:00' }), booking('other', 'fado example', { startDatetime: '2099-05-13T21:00:00' }), 'title'],
    ['a train the plan only gives a day number', train({ confirmationRef: 'DEMO05' }), train({ startDatetime: null, plan: { startDay: 3, startTime: '' } }), 'route'],
  ])('%s', (_name, held, pasted, expected) => expect(reason(held, pasted)).toBe(expected));

  it.each([
    ['the return leg on the same day under the same reference (F-47-53)', train({ confirmationRef: 'DEMO05' }), train({ confirmationRef: 'DEMO05', origin: 'Braga', destination: 'Porto', startDatetime: '2099-05-14T18:34:00' })],
    ['the return leg on a later day', train({ confirmationRef: 'DEMO05' }), train({ confirmationRef: 'DEMO05', origin: 'Braga', destination: 'Porto', startDatetime: '2099-05-19T18:34:00' })],
    ['two travellers on one flight with two references', flight('1359', { confirmationRef: 'DEMO01' }), flight('1359', { confirmationRef: 'DEMO09' })],
    ['one route with two flight numbers', flight('1359'), flight('1361')],
    ['a route the paste does not give in full', train(), train({ destination: null })],
    ['the same hotel on other nights', HOTEL, hotel('Hotel Example', '2099-05-16', '2099-05-18')],
    ['two rooms under two references', HOTEL, hotel('Hotel Example', '2099-05-12', '2099-05-16', { confirmationRef: 'DEMO08' })],
    ['another hotel on other nights under one agency reference', HOTEL, hotel('Casa Example', '2099-05-16', '2099-05-18', { confirmationRef: 'DEMO02' })],
    ['two tickets of one order', booking('other', 'Fado Example', { confirmationRef: 'DEMO06', startDatetime: '2099-05-13T20:00:00' }), booking('other', 'Tile Museum', { confirmationRef: 'DEMO06', startDatetime: '2099-05-13T10:00:00' })],
    ['another type under one reference', HOTEL, train({ confirmationRef: 'DEMO02', startDatetime: '2099-05-12T15:00:00' })],
  ])('never: %s', (_name, held, pasted) => expect(reason(held, pasted)).toBeNull());

  it('goes by the title when neither has a date, as for a train the plan gave no time', () => {
    const undated = (title, confirmationRef = null) => booking('train', title, { confirmationRef, plan: { startDay: 3 } });
    expect(reason(undated('Train to Sintra', 'DEMO03'), undated('Train to Sintra', 'DEMO03'))).toBe('reference');
    expect(reason(undated('Train to Sintra', 'DEMO03'), undated('train to sintra'))).toBe('title');
    expect(reason(undated('Train to Sintra', 'DEMO03'), undated('Train to Sintra', 'DEMO04'))).toBeNull();
    expect(reason(undated('Train to Sintra', 'DEMO03'), undated('Train to Lisbon', 'DEMO03'))).toBeNull();
  });

  it('leaves out a stay the plan only assumes on nights with a hotel, and notes the hotel beside a reserved one', () => {
    const assumed = hotel('Casa Example', '2099-05-14', '2099-05-16', { plan: { assumed: true } });
    expect(heldBooking([HOTEL], assumed, START)).toMatchObject({ reason: 'other_hotel', booking: { title: 'Hotel Example' } });
    expect(heldBooking([HOTEL], { ...assumed, plan: { assumed: false } }, START)).toEqual({ reason: null, booking: null, beside: HOTEL });
  });

  it('follows the plan when it is moved: a day-numbered booking is looked for on its new date', () => {
    const pasted = train({ startDatetime: null, plan: { startDay: 2, startTime: '09:15' } });
    expect(heldBooking([train()], pasted, '2099-05-13').reason).toBe('route');
    expect(heldBooking([train()], pasted, '2099-05-12').reason).toBeNull();
  });
});
