import { describe, expect, it } from 'vitest';
import {
  finishPlan, keepsBooking, keepsPlace, layBooking, lookupNames, orderDay, placeSearches, toPlan, withImportDetails,
} from '../src/services/planRules.js';
import {
  NO_NIGHT, lisbonHalves, planBooking, planDay, planNight, planPlace,
} from './helpers/planReply.js';

const read = ({ bookings, places }) => finishPlan(toPlan([bookings, places]));
const withDays = (days) => {
  const halves = lisbonHalves();
  halves.places.result.days = days;
  return halves;
};

describe('what counts as a booking (D-47-13)', () => {
  const booking = (overrides) => ({ ...planBooking(overrides), details: overrides.details ?? {} });

  it.each([
    ['a named hotel', { lodgingName: 'Hotel Example' }, true],
    ['an unnamed stay that is reserved', { reserved: 'yes' }, true],
    ['an unnamed stay with a reference', { confirmationRef: 'DEMO01' }, true],
    ['a night in a town with no place named', {}, false],
    ['a train with a clock time', { type: 'train', startTime: '10:04' }, true],
    ['a train with a number', { type: 'train', details: { trainNumber: '165' } }, true],
    ['a train that is only an intention', { type: 'train' }, false],
    ['a tour with a ticket', { type: 'other' }, true],
  ])('%s', (_name, overrides, kept) => expect(keepsBooking(booking(overrides))).toBe(kept));
});

describe('what counts as a place (D-47-12)', () => {
  const bruges = planNight('Bruges', 'BE');

  it.each([
    ['the town slept in, only travelled to', planPlace('Bruges'), bruges, false],
    ['the same town when something is done there', planPlace('Bruges'), planNight('Bruges', 'BE', 'wander the canals'), true],
    ['a town of a day trip', planPlace('Ghent'), bruges, true],
    ['a sight whose name holds the town', planPlace('Bruges Belfry'), bruges, true],
    ['a meal under the town\'s name', planPlace('Bruges', { type: 'food' }), bruges, true],
    ['a town printed in both scripts', planPlace('丽江 Lijiang'), { town: '丽江', city: 'Lijiang', countryCode: 'CN', doneThere: '' }, false],
    ['a town on a night with no town', planPlace('Bruges'), NO_NIGHT, true],
  ])('%s', (_name, place, night, kept) => expect(keepsPlace(place, night)).toBe(kept));
});

describe('a day given to the town itself (D-47-14)', () => {
  const night = planNight('Bruges', 'BE', 'follow the canals wherever they lead');

  it('gets one row for the town, in the words of the plan', () => {
    const { days } = read(withDays([planDay(1, night, [])]));
    expect(days[0].places).toEqual([expect.objectContaining({
      ref: 'p1', name: 'Bruges', title: 'Follow the canals wherever they lead', type: 'explore', time: '', city: 'Bruges',
    })]);
  });

  it('gets none when the day names a place, or the plan says nothing of the town', () => {
    const { days } = read(withDays([planDay(1, night, [planPlace('Belfry Example', { city: 'Bruges' })]), planDay(2, planNight('Bruges', 'BE'), [])]));
    expect(days.map((d) => d.places.length)).toEqual([1, 0]);
  });
});

describe('finishPlan', () => {
  it('returns the whole plan with refs, dates, and a line of its own', () => {
    const plan = read(lisbonHalves());
    expect(plan.kind).toBe('plan');
    expect(plan.trip).toEqual({
      title: 'Lisbon and Porto', startDate: '2099-05-12', endDate: '2099-05-15', dayCount: 4,
      destinations: [{ city: 'Lisbon', countryCode: 'PT' }, { city: 'Porto', countryCode: 'PT' }],
    });
    // The unnamed night in Porto is no booking, and Porto itself is no place of the day it is only travelled to.
    expect(plan.bookings.map((b) => b.title)).toEqual(['TP 1359', 'Hotel Example', 'Train to Porto']);
    expect(plan.days.map((d) => [d.day, d.date, d.night?.city ?? null, d.places.map((p) => p.name)])).toEqual([
      [1, '2099-05-12', 'Lisbon', ['Miradouro Example', 'Casa Example']],
      [2, '2099-05-13', 'Lisbon', ['Palace Example']],
      [3, '2099-05-14', 'Porto', ['Museum Example', 'Bridge Example']],
      [4, '2099-05-15', null, ['Market Example']],
    ]);
    const refs = [...plan.days.flatMap((d) => d.places), ...plan.undated].map((p) => p.ref);
    expect(new Set(refs).size).toBe(7);
    expect(plan.summary).toBe('4 days in Lisbon and Porto: 1 flight, 1 train, 1 stay, 6 places and 1 place without a day.');
  });

  it('works a day\'s date out from the first day when the halves disagree on the year', () => {
    const { days } = read(withDays([planDay(1, planNight('Lisbon'), [planPlace('A')], '2098-05-12'), planDay(2, planNight('Lisbon'), [planPlace('B')], '')]));
    expect(days.map((d) => d.date)).toEqual(['2099-05-12', '2099-05-13']);
  });

  it('takes the destinations from the towns slept in, not from the list of the reader (F-47-24)', () => {
    const halves = lisbonHalves();
    halves.bookings.result.trip.destinations = [{ city: 'London', countryCode: 'GB' }, { city: 'Lisbon', countryCode: 'PT' }];
    expect(read(halves).trip.destinations.map((d) => d.city)).toEqual(['Lisbon', 'Porto']);
  });

  it('falls back to the list of the reader for a bare list, each city once', () => {
    const halves = withDays([planDay('', NO_NIGHT, [planPlace('A'), planPlace('B')])]);
    Object.assign(halves.bookings.result, {
      bookings: [], trip: { title: '', startDate: '', endDate: '', dayCount: '', destinations: [{ city: 'Málaga', countryCode: '' }, { city: 'Malaga', countryCode: 'ES' }] },
    });
    const plan = read(halves);
    expect(plan.trip).toEqual({ title: 'Málaga', startDate: '', endDate: '', dayCount: 0, destinations: [{ city: 'Málaga', countryCode: 'ES' }] });
    expect(plan.summary).toBe('A plan for Málaga: 2 places without a day.');
  });

  it('gives the trip as many days as the plan uses', () => {
    const halves = withDays([planDay(6, planNight('Lisbon'), [planPlace('A')])]);
    expect(read(halves).trip).toMatchObject({ dayCount: 6, endDate: '2099-05-17' });
  });

  it('ignores a date that does not exist and an end before the start', () => {
    const halves = lisbonHalves();
    halves.bookings.result.trip.endDate = '2098-01-01';
    expect(read(halves).trip.endDate).toBe('2099-05-15');
    halves.bookings.result.trip.startDate = '2099-02-30';
    expect(read(halves).trip).toMatchObject({ startDate: '', endDate: '', dayCount: 4 });
  });

  it('keeps a time that is no clock time as words', () => {
    const { days } = read(withDays([planDay(1, planNight('Lisbon'), [planPlace('Bar Example', { time: '25:30', note: 'late' })])]));
    expect(days[0].places[0]).toMatchObject({ time: '', note: '25:30 · late' });
  });

  it('does not repeat a time that the title starts with', () => {
    const { days } = read(withDays([planDay(1, planNight('Lisbon'), [planPlace('Casa Example', { time: '19:00', title: '19:00 Dinner at Casa Example' }), planPlace('19:00', { time: '19:00' })])]));
    expect(days[0].places.map((p) => p.title)).toEqual(['Dinner at Casa Example', '19:00']);
  });

  it('is no plan when nothing in it is a booking or a place', () => {
    const halves = withDays([planDay(1, planNight('Porto'), [planPlace('Porto', { city: 'Porto' })])]);
    halves.bookings.result.bookings = halves.bookings.result.bookings.slice(3);
    expect(read(halves)).toMatchObject({ kind: 'travel_no_plan', trip: null, bookings: [], days: [], undated: [] });
  });

  it('is a plan when only one half holds something, and says what other input is', () => {
    const halves = lisbonHalves();
    halves.places.result = { kind: 'travel_no_plan' };
    expect(read(halves)).toMatchObject({ kind: 'plan', days: [] });
    halves.bookings.result = { kind: 'not_travel' };
    halves.places.result = { kind: 'not_travel' };
    expect(read(halves)).toMatchObject({ kind: 'not_travel', summary: 'This does not look like a travel plan.' });
  });
});

describe('layBooking', () => {
  const lay = (type, plan, dates = {}) => {
    const { startDatetime, endDatetime } = layBooking({ type, startDatetime: null, endDatetime: null, ...dates, plan }, '2099-05-12');
    return [startDatetime, endDatetime];
  };

  it('dates a stay by its days, with the usual hours', () => {
    expect(lay('hotel', { startDay: 1, endDay: 4, startTime: '', endTime: '' })).toEqual(['2099-05-12T15:00:00', '2099-05-15T11:00:00']);
  });

  it('dates a journey by its day and its clock time', () => {
    expect(lay('train', { startDay: 2, endDay: null, startTime: '10:04', endTime: '12:30' })).toEqual(['2099-05-13T10:04:00', '2099-05-13T12:30:00']);
  });

  it('never invents a time for a journey, or an arrival before its departure', () => {
    expect(lay('ferry', { startDay: 2, endDay: 2, startTime: '', endTime: '' })).toEqual([null, null]);
    expect(lay('bus', { startDay: 2, endDay: null, startTime: '22:00', endTime: '06:10' })).toEqual(['2099-05-13T22:00:00', null]);
  });

  it('keeps what the plan states', () => {
    expect(lay('train', { startDay: 1, endDay: 1, startTime: '', endTime: '' }, { startDatetime: '2099-05-14T09:00:00' })[0]).toBe('2099-05-14T09:00:00');
  });
});

describe('orderDay', () => {
  const place = (id, city, time = '') => ({ id, city, time });

  it('puts a journey between what is done before it and what is done after it', () => {
    const train = { id: 'train', type: 'train', time: '13:09', city: 'Porto', fromCity: 'Lisbon' };
    expect(orderDay([place('museum', 'Lisbon'), place('bridge', 'Porto')], [train])).toEqual(['museum', 'train', 'bridge']);
  });

  it('puts the arrival and then the hotel above the first day\'s places', () => {
    const flight = { id: 'flight', type: 'flight', time: '16:30', city: 'Lisbon', fromCity: 'London' };
    const hotel = { id: 'hotel', type: 'hotel', time: '15:00', city: 'Lisbon' };
    expect(orderDay([place('walk', 'Lisbon'), place('dinner', 'Lisbon', '20:00')], [hotel, flight])).toEqual(['flight', 'hotel', 'walk', 'dinner']);
  });

  it('puts the flight home last, and a stated time before all', () => {
    const home = { id: 'home', type: 'flight', time: '09:00', city: 'London', fromCity: 'Lisbon' };
    expect(orderDay([place('market', 'Lisbon')], [home])).toEqual(['market', 'home']);
    expect(orderDay([place('early', 'Lisbon', '07:00'), place('late', 'Lisbon', '11:00')], [home])).toEqual(['early', 'home', 'late']);
  });

  it('goes by morning and afternoon when nothing else tells', () => {
    const tour = (time) => ({ id: 'tour', type: 'other', time });
    expect(orderDay([place('a', 'Lisbon')], [tour('09:30')])).toEqual(['tour', 'a']);
    expect(orderDay([place('a', 'Lisbon')], [tour('16:00')])).toEqual(['a', 'tour']);
  });

  it('holds a day of bookings alone', () => {
    expect(orderDay([], [{ id: 'h', type: 'hotel', time: '15:00', city: 'Lisbon' }, { id: 'f', type: 'flight', time: '08:00', city: 'Lisbon' }])).toEqual(['f', 'h']);
  });
});

describe('where a place is searched', () => {
  it.each([
    ['太古里 Taikoo Li', 'Taikoo Li', ['太古里']],
    ['陈麻婆豆腐 (Chen Mapo Tofu)', 'Chen Mapo Tofu', ['陈麻婆豆腐']],
    ['Tim Ho Wan 添好運 (Sham Shui Po)', 'Tim Ho Wan (Sham Shui Po)', ['添好運']],
    ['Taipei 101 台北101', 'Taipei 101', ['台北101']],
    ['วัดโพธิ์ Wat Pho', 'Wat Pho', ['วัดโพธิ์']],
    ['Café A Brasileira', 'Café A Brasileira', []],
    ['解放碑', '解放碑', []],
    ['故宫 A馆', '故宫 A馆', []],
  ])('splits the two scripts of %s (F-47-19)', (name, query, aliases) => {
    expect(lookupNames(name)).toEqual({ query, aliases });
  });

  it('uses the place\'s own city, with a country from wherever the plan names that city', () => {
    const searches = placeSearches({
      trip: { destinations: [{ city: 'Milan', countryCode: 'IT' }] },
      bookings: [{ detailsJson: { destinationCity: 'Lugano', destinationCountryCode: 'CH' } }],
      days: [
        { day: 1, night: { city: 'Milan', countryCode: 'IT' }, places: [{ ref: 'a', name: 'Lake Example', city: 'Lugano' }, { ref: 'b', name: 'Villa Example', city: 'Como' }] },
        { day: 2, night: null, places: [{ ref: 'c', name: 'Bar Example', city: '' }] },
      ],
    });
    expect(searches.get('a')).toMatchObject({ city: 'Lugano', country: 'CH' });
    expect(searches.get('b')).toMatchObject({ city: 'Como', country: 'IT' });
    expect(searches.get('c')).toMatchObject({ city: 'Milan', country: 'IT' });
  });
});

// F-47-49 (Plan 47 W5): the plan reader decides which bookings there are, Import's reader what each one holds.
describe('withImportDetails', () => {
  const planWith = (...bookings) => {
    const halves = lisbonHalves();
    halves.bookings.result.bookings = bookings;
    return read(halves);
  };
  const train = (overrides) => planBooking({
    type: 'train', title: 'Train', confirmationRef: 'DEMO05', startDatetime: '2099-05-14T09:15', startDay: '3', endDay: '3', ...overrides,
  });
  const imported = (overrides) => ({
    type: 'train', title: 'IC 523', confirmationRef: 'DEMO05', bookingSource: 'Example Agency', startDatetime: '2099-05-14T09:15', endDatetime: null,
    origin: 'Lisbon', destination: 'Porto', details: { agentRef: 'DEMO77' }, confidence: { overall: 'medium', fields: { origin: 'low' } }, assumptions: ['x'], filePositions: [1], ...overrides,
  });
  const merge = (plan, ...bookings) => withImportDetails(plan, { bookings }).bookings;

  it('takes every field Import read, fills a gap from the plan, and keeps the plan\'s own day', () => {
    const [booking] = merge(planWith(train({ endDatetime: '2099-05-14T12:00', details: { trainNumber: '523' } })), imported());
    expect(booking).toMatchObject({
      title: 'IC 523', bookingSource: 'Example Agency', origin: 'Lisbon', endDatetime: '2099-05-14T12:00', startDay: '3', endDay: '3', assumed: 'no',
      details: { trainNumber: '523', agentRef: 'DEMO77' }, confidence: { overall: 'medium', fields: { origin: 'low' } }, filePositions: [1],
    });
    expect(booking).not.toHaveProperty('lodgingName');
  });

  it('pairs two travellers on one departure by their references', () => {
    const plan = planWith(train({ confirmationRef: 'DEMO05' }), train({ confirmationRef: 'DEMO06' }));
    const merged = merge(plan, imported({ confirmationRef: 'DEMO06', title: 'Second' }), imported({ confirmationRef: 'DEMO 05', title: 'First' }));
    expect(merged.map((b) => b.title)).toEqual(['First', 'Second']);
  });

  it.each([
    ['an assumed stay', planBooking({ lodgingName: 'Hotel Example', startDatetime: '2099-05-12T15:00', assumed: 'yes' }), { type: 'hotel', startDatetime: '2099-05-12T15:00', confirmationRef: null }],
    ['a booking without a printed date', train({ startDatetime: null, startTime: '09:15' }), {}],
  ])('never pairs %s, and never adds it a second time', (_name, booking, overrides) => {
    const merged = merge(planWith(booking), imported(overrides));
    expect(merged.map((b) => b.title)).toEqual([booking.title]);
  });

  it('adds what only Import found when it has a printed reference: the other leg of a ticket, and nothing without one', () => {
    const merged = withImportDetails(planWith(train()), {
      bookings: [imported(), imported({ title: 'IC 528 back', startDatetime: '2099-05-14T18:34' }), imported({ title: 'No reference', confirmationRef: null, startDatetime: '2099-05-15T10:00' })],
    });
    expect(merged.bookings.map((b) => [b.title, b.startDay, b.assumed])).toEqual([['IC 523', '3', 'no'], ['IC 528 back', '', 'no']]);
    expect(merged.summary).toContain('2 trains');
  });

  it('does not double a booking the two readers date differently', () => {
    expect(merge(planWith(train({ startDatetime: '2099-06-05T09:15' })), imported({ startDatetime: '2099-05-06T09:15' }))).toHaveLength(1);
  });
});
