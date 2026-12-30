import { describe, expect, it } from 'vitest';
import * as backend from '../../../backend/src/services/planRules.js';
import {
  addDays, blockReason, bookingLines, bookingNote, bookingWhen, changeStart, dateOfDay, daysShown, draftOf, lateDays,
  layBooking, leaveDaysOut, mergeBookingEdit, nightGroups, nothingToSave, openingLine, outsideTrip, pinsBody, saveBody,
  startTripOn, stepsOf, toggleRemoved, townOfDay,
} from './planReview.js';
import { bareList, datedPlan } from './planReview.fixtures.js';

const draft = () => draftOf(datedPlan());

// The review lays a booking on the trip's first day exactly as the save will.
describe('layBooking mirrors the backend', () => {
  const cases = [
    ['flight', { startDay: 1, startTime: '07:20', endTime: '09:40' }, {}],
    ['flight', { startDay: 2, startTime: '22:10', endTime: '06:15' }, {}],
    ['train', { startDay: 3 }, {}],
    ['train', { startDay: 3, startTime: '10:09' }, {}],
    ['bus', { startDay: 2, endDay: 3, startTime: '23:00', endTime: '05:00' }, {}],
    ['hotel', { startDay: 1, endDay: 4 }, {}],
    ['hotel', { startDay: 2 }, {}],
    ['other', {}, {}],
    ['flight', { startDay: 1, startTime: '07:20' }, { startDatetime: '2099-01-01T10:00:00' }],
    ['flight', { startDay: 1, endTime: '09:40' }, { endDatetime: '2099-01-02T10:00:00' }],
  ];

  it.each(cases)('%s %j %j', (type, plan, stated) => {
    const booking = { type, startDatetime: null, endDatetime: null, plan, ...stated };
    for (const start of ['2099-05-12', '2099-12-31', '']) {
      expect(layBooking(booking, start)).toEqual(backend.layBooking(booking, start));
    }
  });

  it('adds days the same way', () => {
    for (const n of [-3, 0, 1, 400]) expect(addDays('2099-02-27', n)).toBe(backend.addDays('2099-02-27', n));
  });
});

describe('the opening line', () => {
  const read = (bookings, dayCount, onDays, later, cities = ['Lisbon', 'Coimbra', 'Porto']) => ({
    bookings: bookings.map((type) => ({ type })),
    plan: {
      trip: { dayCount, destinations: cities.map((city) => ({ city })) },
      days: onDays ? [{ day: 1, places: Array(onDays).fill({}) }] : [],
      undated: Array(later).fill({}),
    },
  });

  it.each([
    [read(Array(6).fill('flight'), 9, 28, 3), 'Nine days in Lisbon, Coimbra and Porto. Six bookings, 28 places on your days, and 3 more you have not placed yet.'],
    [read(['train', 'hotel'], 4, 7, 0, ['Kyoto']), 'Four days in Kyoto. A train, a place to stay and 7 places on your days.'],
    [read([], 0, 0, 5, ['Taipei']), 'Five places in Taipei, and no days yet. A good start.'],
    [read([], 1, 1, 0, ['Kyoto']), 'One day in Kyoto. One place on your days.'],
    [read(['flight', 'flight'], 12, 0, 0, ['Rome']), '12 days in Rome. Two flights.'],
    [read([], 2, 0, 1, ['Rome']), 'Two days in Rome. One place you have not placed yet.'],
    [read([], 2, 0, 0, ['Rome']), 'Two days in Rome.'],
    [read(['flight'], 0, 0, 2, ['Taipei']), 'A flight and 2 places in Taipei, and no days yet. A good start.'],
  ])('%#', (extraction, line) => {
    expect(openingLine(extraction)).toBe(line);
  });
});

describe('steps and what blocks them', () => {
  it('leaves out Booked with no bookings and calls a plan without days Places', () => {
    expect(stepsOf(draft()).map((s) => s.label)).toEqual(['Trip', 'Booked', 'Days', 'You']);
    expect(stepsOf(draftOf(bareList())).map((s) => s.label)).toEqual(['Trip', 'Places', 'You']);
    const empty = { ...draftOf(bareList()), undated: [] };
    expect(stepsOf(empty).map((s) => s.label)).toEqual(['Trip', 'You']);
  });

  it('names what is missing', () => {
    expect(blockReason(draft())).toBe('');
    expect(blockReason({ ...draft(), title: ' ' })).toBe('Give the trip a title to go on.');
    expect(blockReason({ ...draft(), startDate: '' })).toBe('Choose a start date to go on.');
    expect(blockReason({ ...draft(), endDate: '' })).toBe('Choose an end date to go on.');
    expect(blockReason({ ...draft(), endDate: '2099-05-01' })).toBe('The trip ends before it starts.');
    expect(blockReason({ ...draft(), chips: [] })).toBe('Add a destination to go on.');
    expect(blockReason({ ...draft(), endDate: '2099-05-13' })).toBe('Choose what happens to the last days.');
  });

  it('leaves late days out, after which nothing blocks', () => {
    const short = { ...draft(), endDate: '2099-05-13' };
    expect(lateDays(short)).toEqual([3]);
    const out = leaveDaysOut(short, lateDays(short));
    expect(out.removed.p4).toBe(true);
    expect(blockReason(out)).toBe('');
    expect(daysShown(out)).toEqual([1, 2]);
  });

  it('knows when nothing is left to save', () => {
    let d = draft();
    for (const id of ['b0', 'b1', 'b2', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6']) d = toggleRemoved(d, id);
    expect(nothingToSave(d)).toBe(true);
    expect(nothingToSave(toggleRemoved(d, 'p6'))).toBe(false);
  });
});

describe('moving the trip', () => {
  it('keeps the length when the first day moves', () => {
    expect(changeStart(draft(), '2099-06-01')).toMatchObject({ startDate: '2099-06-01', endDate: '2099-06-03' });
  });

  it('counts the plan’s days when there was no end', () => {
    const undated = draftOf(datedPlan({ startDate: '' }));
    expect(changeStart(undated, '2099-06-01')).toMatchObject({ endDate: '2099-06-03' });
  });

  it('leaves a bare list’s end alone unless it is before the start', () => {
    const list = { ...draftOf(bareList()), startDate: '2099-06-01', endDate: '2099-06-05' };
    expect(changeStart(list, '2099-06-02').endDate).toBe('2099-06-05');
    expect(changeStart(list, '2099-06-09').endDate).toBe('2099-06-09');
    expect(changeStart(draftOf(bareList()), '2099-06-01').endDate).toBe('');
  });

  it('starts earlier with every place staying on its date', () => {
    const before = draft();
    const after = startTripOn(before, '2099-05-10');
    expect(after).toMatchObject({ startDate: '2099-05-10', endDate: '2099-05-14', dayCount: 5 });
    after.days.forEach((day, i) => expect(dateOfDay(after, day.day)).toBe(dateOfDay(before, before.days[i].day)));
    expect(after.bookings[1].data.plan).toMatchObject({ startDay: 3, endDay: 5 });
    expect(after.bookings[0].data.startDatetime).toBe('2099-05-12T07:20:00');
  });
});

describe('days', () => {
  it('shows every day up to the last, with its town', () => {
    const d = { ...draft(), dayCount: 4, endDate: '2099-05-20' };
    expect(daysShown(d)).toEqual([1, 2, 3, 4]);
    expect(townOfDay(d, 4)).toBe('Porto');
    expect(nightGroups(d).map(({ town, nights, days }) => [town, nights, days])).toEqual([
      ['Lisbon', 2, [1, 2]], ['Porto', 1, [3, 4]],
    ]);
  });

  it('says what is booked on each day, in order', () => {
    expect(bookingLines(draft(), 1)).toEqual(['TP 1359 Zurich to Lisbon, 07:20 → 09:40', 'Check in at Casa Azul']);
    expect(bookingLines(draft(), 3)).toEqual(['Check out of Casa Azul']);
    expect(bookingLines(toggleRemoved(draft(), 'b1'), 3)).toEqual([]);
  });

  it('splits a journey over midnight and keeps one without an end', () => {
    const d = draft();
    d.bookings[0].data = { ...d.bookings[0].data, startDatetime: '2099-05-12T22:10:00', endDatetime: '2099-05-13T06:15:00' };
    d.bookings[2].data = { ...d.bookings[2].data, startDatetime: '2099-05-13T10:04:00' };
    expect(bookingLines(d, 1)).toContain('TP 1359 Zurich to Lisbon leaves at 22:10');
    expect(bookingLines(d, 2)).toEqual(['TP 1359 Zurich to Lisbon arrives at 06:15', 'Train to Sintra leaves at 10:04']);
  });
});

describe('booking cards', () => {
  it('writes dates and times, or the day when there is no date yet', () => {
    const d = draft();
    expect(bookingWhen(d, d.bookings[0])).toBe('Tue 12 May · 07:20 → 09:40');
    expect(bookingWhen(d, d.bookings[1])).toBe('Tue 12 May → Thu 14 May');
    expect(bookingWhen(d, d.bookings[2])).toBe('Wed 13 May');
    const undated = draftOf(datedPlan({ startDate: '' }));
    expect(bookingWhen(undated, undated.bookings[1])).toBe('Day 1 → Day 3');
  });

  it('notes an assumed stay, a missing time and a date outside the trip', () => {
    const d = draft();
    expect(bookingNote(d, d.bookings[0])).toBeNull();
    expect(bookingNote(d, d.bookings[1])).toEqual({ kind: 'assumed', from: 'Day 1: check in at Casa Azul' });
    expect(bookingNote(d, d.bookings[2])).toEqual({ kind: 'no_time' });
    expect(bookingNote({ ...d, endDate: '2099-05-11', startDate: '2099-05-10' }, d.bookings[0])).toEqual({ kind: 'after', date: '2099-05-12' });
    expect(bookingNote({ ...d, startDate: '2099-05-13' }, d.bookings[0])).toEqual({ kind: 'before', date: '2099-05-12' });
  });
});

describe('editing a booking', () => {
  const laidStay = { startDatetime: '2099-05-12T15:00', endDatetime: '2099-05-14T11:00' };

  it('keeps a side that did not change unstated, so it still follows the first day', () => {
    const d = mergeBookingEdit(draft(), 'b1', { ...laidStay, title: 'Casa Azul Alfama' });
    const { data } = d.bookings[1];
    expect(data).toMatchObject({ title: 'Casa Azul Alfama', startDatetime: null, endDatetime: null });
    expect(data.plan).toMatchObject({ startDay: 1, endDay: 3, assumed: false });
  });

  it('states a changed side and clears its plan day', () => {
    const d = mergeBookingEdit(draft(), 'b1', { ...laidStay, endDatetime: '2099-05-13T11:00' });
    expect(d.bookings[1].data).toMatchObject({ startDatetime: null, endDatetime: '2099-05-13T11:00' });
    expect(d.bookings[1].data.plan).toMatchObject({ startDay: 1, endDay: null, endTime: '' });
  });

  it('keeps a journey’s arrival day when only its departure changes', () => {
    const d = draft();
    d.bookings[2].data = { ...d.bookings[2].data, plan: { ...d.bookings[2].data.plan, startTime: '10:00', endTime: '11:00' } };
    const next = mergeBookingEdit(d, 'b2', { startDatetime: '2099-05-13T09:00', endDatetime: '2099-05-13T11:00:00' });
    const laid = layBooking(next.bookings[2].data, next.startDate);
    expect(laid).toMatchObject({ startDatetime: '2099-05-13T09:00', endDatetime: '2099-05-13T11:00:00' });
  });
});

describe('places without a day outside the trip (D-47-15)', () => {
  const d = draft();
  const evora = d.undated[1];

  it('is outside only when no destination, night or stay names its town', () => {
    expect(outsideTrip(d, evora)).toBe(true);
    expect(outsideTrip(d, d.undated[0])).toBe(false);
    expect(outsideTrip(d, { city: '' })).toBe(false);
    expect(outsideTrip({ ...d, chips: [...d.chips, { label: 'Evora' }] }, evora)).toBe(false);
    const stay = { ...d.bookings[1].data, detailsJson: { city: 'Évora' } };
    expect(outsideTrip({ ...d, bookings: [{ id: 'b1', data: stay }] }, evora)).toBe(false);
  });
});

describe('what is sent', () => {
  it('checks the plan as it was read', () => {
    const extraction = datedPlan();
    const body = pinsBody(extraction);
    expect(body.trip.destinations).toEqual(extraction.plan.trip.destinations);
    expect(body.days.map((d) => d.day)).toEqual([1, 2, 3]);
    expect(body.days[0]).not.toHaveProperty('date');
  });

  it('saves only what is kept, with the datetimes unlaid', () => {
    let d = toggleRemoved(toggleRemoved(draft(), 'b2'), 'p3');
    d = toggleRemoved(d, 'p5');
    const body = saveBody(d);
    expect(body.bookings.map((b) => b.title)).toEqual(['TP 1359 Zurich to Lisbon', 'Casa Azul']);
    expect(body.bookings[1]).toMatchObject({ startDatetime: null, plan: { startDay: 1, endDay: 3 } });
    expect(body.days[1].places).toEqual([]);
    expect(body.undated.map((p) => p.ref)).toEqual(['p6']);
    expect(saveBody(draftOf(bareList()))).toMatchObject({ days: [], bookings: [] });
  });
});
