import { describe, expect, it } from 'vitest';
import {
  addBody, addingLine, allHeldLine, bookingCards, countsOf, datesView, dayList, dayView, fitBlock, fitDays, fitOf, fitSteps, laterRows,
  leaveOutside, nothingToAdd, pauseQuestion, reachTo, startOn, toggleItem, tripRange, withTrip,
} from './importReview.js';
import { datedPlan } from './planReview.fixtures.js';
import { addDays, mergeBookingEdit } from './planReview.js';

// An invented trip of nine days: Lisbon from a hotel until the 14th, Sintra set by hand on the 15th, then Porto.
function tripState({ startDate = '2099-05-10', endDate = '2099-05-18', stops = {}, bookings = [], savedNames = [], basis = 'one' } = {}) {
  const days = [];
  for (let date = startDate; date <= endDate; date = addDays(date, 1)) {
    const [city, source, hotel] = date < '2099-05-14' ? ['Lisbon', 'hotel', 'Hotel Avenida'] : date === '2099-05-15' ? ['Sintra', 'override', null] : date > '2099-05-15' ? ['Porto', 'seed', null] : ['Lisbon', 'previous', null];
    days.push({ date, city, countryCode: 'PT', source, hotel, stops: (stops[date] ?? []).map(([title, time, towns], i) => ({ id: `${date}:${i}`, title, time: time ?? null, ...towns })) });
  }
  return { tripId: 't1', title: 'Portugal', startDate, endDate, days, bookings, savedNames, savedElsewhere: [], basis };
}

const STOPS = { '2099-05-12': [['Breakfast', '09:00'], ['Castle', '18:00']], '2099-05-17': [['The blue wall', null]] };
const fit = (trip = tripState(), extraction = datedPlan()) => fitOf(extraction, trip);
const undatedPlan = () => datedPlan({ startDate: '' });
const row = ({ kind, name, note, removed }) => [kind, name, note, removed].filter(Boolean).join(' | ');

describe('where a plan lands (D-47-32)', () => {
  it('keeps its own dates when they fit', () => {
    expect(datesView(fit())).toMatchObject({ lead: 'Its dates fit your trip, so each day keeps its own.', outside: null, hints: [], caption: 'May 2099' });
    expect(fitBlock(fit())).toBe('');
  });

  it('puts day 1 of a plan that only counts its days on the first day in its first town', () => {
    const porto = undatedPlan();
    porto.plan.days[0].night = { city: 'porto', countryCode: 'PT' };
    expect(datesView(fit(tripState(), porto)).lead).toBe('Day 1 is on Sat 16 May, your first day in Porto. Tap another day to move it.');
    porto.plan.days[0].night = { city: 'Braga', countryCode: 'PT' };
    expect(datesView(fit(tripState(), porto)).lead).toBe('Day 1 is on Sun 10 May, the first day of your trip. Tap another day to move it.');
    expect(datesView(startOn(fit(tripState(), porto), '2099-05-13')).lead).toBe('Day 1 is on Wed 13 May. Tap another day to move it.');
  });

  it('never guesses for dates that lie apart, and shows a plan that only touches the trip', () => {
    const apart = fit(tripState({ startDate: '2099-05-16', endDate: '2099-05-20' }));
    expect(apart.startDate).toBe('');
    expect(datesView(apart).lead).toBe('Your plan is for 12 to 14 May. This trip runs from 16 to 20 May. Tap the day it should start on.');
    expect(fitBlock(apart)).toBe('Choose the day it starts on to go on.');
    expect(datesView(apart).cells.some((cell) => cell.isFirst || cell.added)).toBe(false);

    const next = fit(tripState({ startDate: '2099-05-15', endDate: '2099-05-20' }));
    expect(next.startDate).toBe('2099-05-12');
    expect(datesView(next).outside).toEqual({
      text: 'Your trip starts on Fri 15 May, and your plan has places on Tue 12 May to Thu 14 May.',
      change: 'Start the trip on Tue 12 May',
      leave: 'Leave those days out',
      dates: { startDate: '2099-05-12', endDate: '2099-05-20' },
    });
    expect(fitBlock(next)).toBe('Choose what happens to the first days.');
  });

  it('asks about the days past the end, and goes on once they are taken in or left out', () => {
    const late = startOn(fit(), '2099-05-17');
    expect(datesView(late).outside).toMatchObject({ text: 'Your trip ends on Mon 18 May, and your plan has places on Tue 19 May.', change: 'End the trip on Tue 19 May', leave: 'Leave that day out' });
    expect(fitBlock(late)).toBe('Choose what happens to the last day.');
    expect(fitDays(late)).toEqual([1, 2]);

    const longer = { ...late, dates: datesView(late).outside.dates };
    expect(fitBlock(longer)).toBe('');
    expect(fitDays(longer)).toEqual([1, 2, 3]);
    expect(datesView(longer).hints).toEqual(['Bookings keep the dates printed on them.', 'Your trip will end on Tue 19 May once you add this.']);
    expect(startOn(longer, '2099-05-12').dates).toBeNull();

    const left = leaveOutside(late);
    expect(fitBlock(left)).toBe('');
    expect(countsOf(left).places).toBe(3);
    expect(tripRange(left).endDate).toBe('2099-05-18');
  });

  it('draws whole weeks, with what is new and what is there', () => {
    const { cells } = datesView(fit(tripState({ stops: STOPS })));
    // Monday to Sunday, around a trip that starts on a Sunday and ends on a Monday.
    expect([cells[0].date, cells.at(-1).date, cells.length]).toEqual(['2099-05-04', '2099-05-24', 21]);
    expect(cells.find((c) => c.date === '2099-05-12')).toMatchObject({ isFirst: true, inPlan: true, added: 1, has: 2, canStart: true, name: 'Tue 12 May, 2 already there, 1 from your plan' });
    expect(cells.find((c) => c.date === '2099-05-09')).toMatchObject({ isTrip: false, canStart: false });
  });

  it('asks the pause preview only for a longer trip, with the nights the plan gives on its new days', () => {
    expect(pauseQuestion(fit()).active).toBe(false);
    const longer = reachTo(startOn(fit(), '2099-05-17'), '2099-05-19');
    const question = pauseQuestion(longer);
    expect(question).toMatchObject({ tripId: 't1', active: true, startDate: '2099-05-10', endDate: '2099-05-19' });
    expect(question.bookings[0]).toMatchObject({ type: 'hotel', startDatetime: '2099-05-19T00:00:00', detailsJson: { city: 'Porto', countryCode: 'PT' } });
  });
});

describe('what the trip already has (D-47-30)', () => {
  const booked = (type, title, rest) => ({ id: title, type, title, confirmationRef: null, startDatetime: null, endDatetime: null, origin: null, destination: null, detailsJson: {}, ...rest });
  const HELD = [
    booked('flight', 'TP 1359', { confirmationRef: 'demo01', startDatetime: '2099-05-12T07:20:00' }),
    booked('hotel', 'Hotel Avenida', { confirmationRef: 'DEMO90', startDatetime: '2099-05-10T15:00:00', endDatetime: '2099-05-14T11:00:00' }),
  ];

  it('marks bookings with why, and adds one anyway on purpose', () => {
    const start = fit(tripState({ bookings: HELD }));
    expect(bookingCards(start).map(({ status, held }) => [status, held])).toEqual([
      ['held', 'Already in your trip, with the same reference.'],
      ['held', 'Your trip already has Hotel Avenida for these nights, and this one has no reference.'],
      ['in', ''],
    ]);
    const anyway = toggleItem(start, 'b0');
    expect(bookingCards(anyway)[0].status).toBe('in');
    expect(bookingCards(toggleItem(anyway, 'b0'))[0].status).toBe('held');
    expect(bookingCards(toggleItem(start, 'b2'))[2].status).toBe('removed');
    expect(addBody(anyway).bookings.map((b) => b.addAnyway)).toEqual([true, false, false]);
  });

  it('keeps a reserved hotel and names the one beside it', () => {
    const extraction = datedPlan();
    extraction.bookings[1].plan.assumed = false;
    const [, card] = bookingCards(fit(tripState({ bookings: HELD }), extraction));
    expect(card).toMatchObject({ status: 'in', beside: 'Your trip already has Hotel Avenida for some of these nights.' });
  });

  it('shows a held place as the trip\'s own row, and the day in the order it will have', () => {
    const start = fit(tripState({ stops: STOPS }));
    expect(dayView(start, 1).rows.map(row)).toEqual(['place | Miradouro de Santa Luzia', 'trip | Breakfast', 'held | Castle | Already on this day. Your time stays.']);
    expect(dayView(start, 1).pinned).toEqual([{ ref: 'p1', number: 1 }]);
    const landing = tripState({ stops: { '2099-05-12': [['TP 1359', '07:20', { from: 'Zurich', to: 'Lisbon' }]] } });
    expect(dayView(fit(landing), 1).rows.map(row).slice(0, 2)).toEqual(['trip | TP 1359', 'place | Miradouro de Santa Luzia']);
    expect(dayView(start, 2).rows.map(row)).toEqual(['held | The blue wall | Already in your plan on Sun 17 May.']);
    expect(dayView(toggleItem(start, 'p2'), 1).rows.map(row)).toEqual(['place | Miradouro de Santa Luzia', 'trip | Breakfast', 'trip | Castle', 'place | Castle']);
    expect(dayView(toggleItem(start, 'p1'), 1).rows.map(row)).toContain('place | Miradouro de Santa Luzia | true');
    // Moved to the day the trip has it on, it is that day's own row.
    expect(dayView(startOn(start, '2099-05-16'), 2).rows.map(row)).toEqual(['held | The blue wall | Already on this day.']);
  });

  it('knows places without a day that are planned or saved, and towns the trip does not hold', () => {
    const start = fit(tripState({ savedNames: ['lx factory'] }));
    expect(laterRows(start).map(({ status, note, canToggle }) => [status, note, canToggle])).toEqual([
      ['held', 'Already in Saved.', false], ['in', 'Saved under Évora, which is not in this trip yet.', true],
    ]);
    const later = fit(tripState({ stops: { '2099-05-11': [['LX Factory']] } }));
    expect(laterRows(later)[0]).toMatchObject({ note: 'Already in your plan on Mon 11 May.', canToggle: true });
  });

  it('counts what is added, and says when the trip has all of it', () => {
    const start = fit(tripState({ stops: STOPS, bookings: HELD }));
    expect(addingLine(start)).toBe('Adding 1 booking, 2 places, 2 for later.');
    expect(allHeldLine(start)).toBe('');
    const extraction = datedPlan();
    extraction.bookings = extraction.bookings.slice(0, 2);
    const all = fit(tripState({
      bookings: HELD, savedNames: ['LX Factory', 'Capela dos Ossos'],
      stops: { '2099-05-12': [['Miradouro de Santa Luzia'], ['Castle']], '2099-05-13': [['The blue wall']], '2099-05-14': [['Serralves']] },
    }), extraction);
    expect(allHeldLine(all)).toBe('Everything in this plan is in your trip: 2 bookings, 4 places on your days and 2 in Saved. Nothing was added again.');
    expect(nothingToAdd(all)).toBe(true);
    expect(addingLine(all)).toBe('There is nothing left to add.');
  });
});

describe('a day\'s town', () => {
  it('is the trip\'s where the trip decided it, and says so only when the plan sleeps elsewhere', () => {
    const extraction = datedPlan();
    extraction.bookings = [];
    const start = startOn(fit(tripState(), extraction), '2099-05-13');
    expect(dayList(start).map(({ town, pill, isNewTown }) => [town, pill, isNewTown])).toEqual([['Lisbon', 'Wed 13', true], ['Lisbon', 'Thu 14', false], ['Sintra', 'Fri 15', true]]);
    expect(dayView(start, 1).townLine).toBe('');
    expect(dayView(start, 3)).toMatchObject({ town: 'Sintra', townLine: 'You set this day to Sintra and your plan says Porto, so the day stays Sintra.' });
    expect(dayView(startOn(start, '2099-05-11'), 3).townLine).toBe('Hotel Avenida has you in Lisbon this night and your plan says Porto, so the day stays Lisbon.');
    expect(dayView(startOn(start, '2099-05-12'), 3).town).toBe('Porto');
  });
});

describe('bookings alone', () => {
  const alone = () => {
    const extraction = datedPlan();
    return { ...extraction, summary: 'Found 1 flight.', bookings: extraction.bookings.slice(0, 1).map((b) => ({ ...b, plan: { ...b.plan, startDay: null } })), plan: { kind: 'bookings', trip: null, days: [], undated: [] } };
  };

  it('have one screen, no dates to choose and no first day to send', () => {
    const start = fit(tripState(), alone());
    expect(fitSteps(start)).toEqual([{ key: 'booked', label: 'Booked', headline: 'Here is what we found.', next: 'Next: Bookings' }]);
    expect(fitBlock(start)).toBe('');
    expect(start.opening).toBe('Found 1 flight.');
    expect(addBody(start)).toMatchObject({ basis: 'one', startDate: null, dates: null, days: [], undated: [] });
  });

  it('offer a longer trip for one outside it, and send it only with the save', () => {
    const start = fit(tripState({ startDate: '2099-05-14' }), alone());
    expect(bookingCards(start)[0].note).toEqual({ kind: 'before', date: '2099-05-12' });
    const longer = reachTo(start, '2099-05-12');
    expect(bookingCards(longer)[0].note).toBeNull();
    expect(addBody(longer).dates).toEqual({ startDate: '2099-05-12', endDate: '2099-05-18' });
  });
});

describe('the steps and an edit', () => {
  it('are Dates, Booked and Days, and only what is there', () => {
    expect(fitSteps(fit()).map((s) => s.key)).toEqual(['dates', 'booked', 'days']);
    const extraction = undatedPlan();
    Object.assign(extraction, { bookings: [] });
    Object.assign(extraction.plan, { days: [] });
    extraction.plan.trip.dayCount = 0;
    expect(fitSteps(fit(tripState(), extraction))).toEqual([{ key: 'days', label: 'Places', headline: 'Your places.', next: 'Next: Your places' }]);
  });

  it('looks again at a booking that was edited', () => {
    const start = fit(tripState());
    const { data } = start.bookings[2];
    const edited = mergeBookingEdit(start, 'b2', { ...data, title: 'Train', startDatetime: '2099-05-13T10:00:00' });
    expect(bookingCards(edited)[2]).toMatchObject({ title: 'Train', when: 'Wed 13 May · 10:00', note: null });
    expect(edited.trip).toBe(start.trip);
  });
});

describe('the trip changed meanwhile', () => {
  it('marks everything again, names what changed and keeps the choices', () => {
    const start = toggleItem(fit(tripState({ stops: STOPS })), 'p4');
    const now = withTrip(start, tripState({ stops: { ...STOPS, '2099-05-14': [['Miradouro de Santa Luzia', '16:30']], '2099-05-17': [] }, basis: 'two' }));
    expect(now.news).toBe('Your trip changed while this was open. Miradouro de Santa Luzia is on Thu 14 May now, so it is left out here. The blue wall is no longer in it, so it is added here. Look again, then add it.');
    expect(now.removed).toEqual({ p4: true });
    expect(addBody(now)).toMatchObject({ basis: 'two', startDate: '2099-05-12' });
  });

  it('keeps a plan where it was moved, unless the trip no longer reaches that day', () => {
    const moved = startOn(fit(), '2099-05-16');
    expect(withTrip(moved, tripState({ endDate: '2099-05-17' })).startDate).toBe('2099-05-16');
    const gone = withTrip(moved, tripState({ endDate: '2099-05-14' }));
    expect(gone.startDate).toBe('2099-05-12');
    expect(gone.news).toContain('It runs from Sun 10 May to Thu 14 May now.');
  });
});

it('sends every place that was not taken out, and lets the server leave out what the trip holds', () => {
  const start = toggleItem(toggleItem(fit(tripState({ stops: STOPS })), 'p1'), 'p3');
  const body = addBody(start);
  expect(body.days.map((d) => d.places.map((p) => [p.ref, p.addAnyway]))).toEqual([[['p2', false]], [['p3', true]], [['p4', false]]]);
  expect(body.bookings[0].plan).toEqual(start.bookings[0].data.plan);
});
