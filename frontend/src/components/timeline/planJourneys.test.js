import { describe, expect, it } from 'vitest';
import {
  EK355, EK007, EK010, EK352, OUT_JOURNEY, BACK_JOURNEY, LOWCOST_A, LOWCOST_B, LOWCOST_JOURNEY,
} from '../logistics/londonFixtures.js';
import {
  arrivalLineText, beforeDepartureText, betweenLegsText, focusLegMeta, journeyRowText, legPlaceCity, onTheWayText, placeLines, planTimeline, removeConfirmText, transitLineText, withFolded,
} from './planJourneys.js';

const DATES = ['2027-01-23', '2027-01-24', '2027-01-25', '2027-01-26', '2027-01-27', '2027-01-28', '2027-01-29'];
const stop = (id, bookingId, extra = {}) => ({ id, bookingId: bookingId ?? null, type: bookingId ? 'transit' : 'sight', title: id, time: null, ...extra });

function londonDays() {
  return DATES.map((date, i) => ({ id: `d${i}`, date, stops: [] }));
}
function londonTrip() {
  const days = londonDays();
  days[0].stops.push(stop('s355', 'ek355', { time: '21:00', type: 'flight' }));
  days[1].stops.push(stop('s007', 'ek007', { time: '03:10', type: 'flight' }), stop('hotel', null, { time: '15:00', type: 'hotel' }));
  days[5].stops.push(stop('s010', 'ek010', { time: '20:25' }));
  days[6].stops.push(stop('s352', 'ek352', { time: '10:05' }));
  return { days, bookings: [EK355, EK007, EK010, EK352], journeys: [OUT_JOURNEY, BACK_JOURNEY] };
}

describe('planTimeline: the London trip', () => {
  const trip = londonTrip();
  const plan = planTimeline(trip);

  it('puts one row on the 23rd and folds EK007 away on the 24th', () => {
    expect([...plan.get('d0').rows.keys()]).toEqual(['s355']);
    expect(plan.get('d0').rows.get('s355').legs.map((l) => l.id)).toEqual(['ek355', 'ek007']);
    expect([...plan.get('d1').folded]).toEqual(['s007']);
    expect(plan.get('d1').rows.size).toBe(0);
  });

  it('puts an arrival line on the 24th and 29th, and nothing on the days between', () => {
    expect(plan.get('d1').lines.map((l) => [l.kind, l.time])).toEqual([['arrival', '07:10']]);
    expect(plan.get('d6').lines.map((l) => [l.kind, l.time])).toEqual([['arrival', '21:45']]);
    expect(plan.get('d0').lines).toEqual([]);
    expect(plan.get('d3').lines).toEqual([]);
  });

  it('reads the outbound row', () => {
    const text = journeyRowText(OUT_JOURNEY, [EK355, EK007]);
    expect(text.time).toBe('21:00');
    expect(text.eyebrow).toEqual(['Emirates', 'EK 355 + EK 007']);
    expect(text.title).toBe('Singapore to London');
    expect(text.body).toBe('Lands 07:10 on Sunday. One stop in Dubai, 2h 10m.');
    expect(text.meta).toEqual(['T1', 'Business', 'Seat 23K']);
    expect(text.legLines.map((l) => [l.designator, l.route, l.offset])).toEqual([
      ['EK 355', 'SIN 21:00 \u2192 DXB 01:00', '+1'],
      ['EK 007', 'DXB 03:10 \u2192 LHR 07:10', ''],
    ]);
    expect(text.layovers).toEqual([{ text: '2h 10m in Dubai' }]);
  });

  it('reads the return row with different seats', () => {
    const text = journeyRowText(BACK_JOURNEY, [EK010, EK352]);
    expect(text.title).toBe('London to Singapore');
    expect(text.meta).toEqual(['North Terminal', 'Seats 12K, 10F']);
    expect(text.body).toBe('Lands 21:45 on Friday. One stop in Dubai, 2h 45m.');
  });

  it('reads the arrival lines', () => {
    expect(arrivalLineText(OUT_JOURNEY, [EK355, EK007])).toEqual({
      time: '07:10', eyebrow: ['Arrive', 'EK 007'], title: 'London', body: 'From Singapore, by way of Dubai.', meta: [],
    });
    expect(arrivalLineText(BACK_JOURNEY, [EK010, EK352]).title).toBe('Singapore');
  });

  it('places the arrival before the 15:00 hotel stop', () => {
    const seq = placeLines(trip.days[1].stops.filter((s) => !plan.get('d1').folded.has(s.id)), plan.get('d1').lines);
    expect(seq.map((e) => (e.kind === 'line' ? e.line.kind : e.stop.id))).toEqual(['arrival', 'hotel']);
  });
});

describe('planTimeline: other shapes', () => {
  it('a sparse one-leg same-day flight has no arrival line and no meta', () => {
    const leg = { ...LOWCOST_A, type: 'flight', endDatetime: '2027-03-13T09:15' };
    const journey = { id: 'x', type: 'flight', legIds: [leg.id], origin: 'SIN', destination: 'KUL', departsAt: leg.startDatetime, arrivesAt: leg.endDatetime, legs: [{ id: leg.id, minutes: 65 }], layovers: [] };
    const days = [{ id: 'a', date: '2027-03-13', stops: [stop('s1', leg.id, { time: '08:10' })] }];
    const plan = planTimeline({ days, bookings: [leg], journeys: [journey] });
    expect(plan.get('a').lines).toEqual([]);
    const text = journeyRowText(journey, [leg]);
    expect(text.meta).toEqual([]);
    expect(text.body).toBe('Lands 09:15.');
    expect(text.eyebrow).toEqual(['AK 706']);
  });

  it('an overnight multi-day journey gets a transit line between and an arrival at the end', () => {
    const leg = { id: 'qf2', type: 'flight', title: 'QF 2', origin: 'LHR', destination: 'SYD', startDatetime: '2027-02-01T21:00', endDatetime: '2027-02-03T05:10', detailsJson: {} };
    const journey = { id: 'qf2', type: 'flight', legIds: ['qf2'], origin: 'LHR', destination: 'SYD', departsAt: leg.startDatetime, arrivesAt: leg.endDatetime, legs: [], layovers: [] };
    const days = ['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04'].map((date, i) => ({ id: `q${i}`, date, stops: i === 0 ? [stop('sq', 'qf2', { time: '21:00' })] : [] }));
    const plan = planTimeline({ days, bookings: [leg], journeys: [journey] });
    expect(plan.get('q1').lines.map((l) => l.kind)).toEqual(['transit']);
    expect(plan.get('q2').lines.map((l) => l.kind)).toEqual(['arrival']);
    expect(plan.get('q3').lines).toEqual([]);
    expect(transitLineText(journey, [leg], '2027-02-02')).toMatchObject({ time: 'All day', title: 'On the way to Sydney', body: 'Lands 05:10 tomorrow.' });
    expect(transitLineText(journey, [leg], '2027-02-01').body).toBe('Lands 05:10 on Wednesday.');
  });

  it('hosts on the second leg when the first leg has no stop', () => {
    const trip = londonTrip();
    trip.days[0].stops = [];
    const plan = planTimeline(trip);
    expect([...plan.get('d1').rows.keys()]).toEqual(['s007']);
    expect(plan.get('d1').folded.size).toBe(0);
  });

  it('folds nothing and hides no stop when a leg booking is missing', () => {
    const trip = londonTrip();
    const plan = planTimeline({ ...trip, bookings: [EK355] });
    expect(plan.get('d0').rows.size).toBe(0);
    expect(plan.get('d1').folded.size).toBe(0);
    expect(plan.get('d1').lines).toEqual([]);
  });

  it('a journey with no stop at all gets no row and no lines', () => {
    const plan = planTimeline({ days: londonDays(), bookings: [EK355, EK007], journeys: [OUT_JOURNEY] });
    for (const entry of plan.values()) expect(entry.rows.size + entry.folded.size + entry.lines.length).toBe(0);
  });

  it('arrival lines with no time go first; stops without a time are skipped', () => {
    const line = { kind: 'arrival', time: null };
    const timed = { kind: 'arrival', time: '10:00' };
    const seq = placeLines([stop('a', null), stop('b', null, { time: '09:00' }), stop('c', null, { time: '11:00' })], [timed, line, { kind: 'transit' }]);
    expect(seq.map((e) => (e.kind === 'line' ? e.line.kind + (e.line.time || '') : e.stop.id))).toEqual(['transit', 'arrival', 'a', 'b', 'arrival10:00', 'c']);
    expect(placeLines([stop('a', null, { time: '09:00' })], [timed]).map((e) => e.kind)).toEqual(['stop', 'line']);
  });
});

describe('journeyRowText: seats (D-40-26)', () => {
  const withSeats = (seats) => [EK355, EK007].map((leg, i) => ({ ...leg, detailsJson: { ...leg.detailsJson, seat: seats[i] } }));
  it('names a seat held on only some legs with its leg', () => {
    const legs = withSeats(['12K', undefined]);
    expect(journeyRowText(OUT_JOURNEY, legs).meta.at(-1)).toBe('Seat 12K on EK 355');
    expect(journeyRowText(OUT_JOURNEY, withSeats(['12K', '10F'])).meta.at(-1)).toBe('Seats 12K, 10F');
    expect(journeyRowText(OUT_JOURNEY, withSeats([undefined, undefined])).meta).toEqual(['T1', 'Business']);
  });
  it('reads a multi-stop body with a count word', () => {
    const journey = { ...LOWCOST_JOURNEY, layovers: [{ place: 'DXB - Dubai', minutes: 130 }, { place: 'DOH', minutes: 65 }] };
    expect(journeyRowText(journey, [LOWCOST_A, LOWCOST_B]).body).toBe('Lands 11:20. Two stops: Dubai 2h 10m, Doha 1h 05m.');
  });
  it('uses the held city for a train and its own label', () => {
    const train = { id: 't', type: 'train', title: 'G8501', origin: 'Hangzhou East', destination: 'Beijing South', terminalOrStation: 'Platform 3', startDatetime: '2027-05-01T08:00', endDatetime: '2027-05-01T13:30', detailsJson: { originCity: 'Hangzhou', destinationCity: 'Beijing', seatClass: 'Second class', coach: '6', seat: '12A' } };
    const journey = { id: 't', type: 'train', legIds: ['t'], origin: 'Hangzhou East', destination: 'Beijing South', departsAt: train.startDatetime, arrivesAt: train.endDatetime, legs: [], layovers: [] };
    const text = journeyRowText(journey, [train]);
    expect(text.title).toBe('Hangzhou to Beijing');
    expect(text.eyebrow).toEqual(['Train', 'G8501']);
    expect(text.meta).toEqual(['Platform 3', 'Second class', 'Coach 6', 'Seat 12A']);
  });
});

describe('removeConfirmText', () => {
  it('words one, two and three legs', () => {
    expect(removeConfirmText([EK355])).toBe('Hides it from the plan. The booking stays in Logistics.');
    expect(removeConfirmText([EK355, EK007])).toBe('Hides both flights, EK 355 and EK 007, from the plan. The bookings stay in Logistics.');
    expect(removeConfirmText([EK355, EK007, EK010])).toBe('Hides all three flights, EK 355, EK 007 and EK 010, from the plan. The bookings stay in Logistics.');
    expect(removeConfirmText([{ type: 'train', title: 'A' }, { type: 'train', title: 'B' }])).toContain('both trains');
    expect(removeConfirmText([{ type: 'bus', title: 'A' }, { type: 'bus', title: 'B' }])).toContain('both buses, A and B,');
    expect(removeConfirmText([{ type: 'ferry', title: 'A' }, { type: 'ferry', title: 'B' }])).toContain('both ferries');
  });
});

describe('withFolded', () => {
  it('puts a folded id back at its original index', () => {
    const dayStops = [{ id: 'a' }, { id: 'f' }, { id: 'b' }];
    expect(withFolded(['a', 'b'], dayStops, new Set(['f']))).toEqual(['a', 'f', 'b']);
    expect(withFolded(['b', 'a'], dayStops, new Set(['f']))).toEqual(['b', 'f', 'a']);
    expect(withFolded(['a'], [{ id: 'a' }, { id: 'x' }, { id: 'y' }], new Set(['x', 'y']))).toEqual(['a', 'x', 'y']);
    expect(withFolded(['a'], dayStops, new Set())).toEqual(['a']);
  });
});

describe('phase wording for Today (Plan 41 W2)', () => {
  const out = [EK355, EK007];

  it('names a leg\'s own cities', () => {
    expect(legPlaceCity(EK355, 'origin')).toBe('Singapore');
    expect(legPlaceCity(EK007, 'destination')).toBe('London');
  });

  it('on the way: the leg\'s eyebrow, destination, landing time and what follows', () => {
    expect(onTheWayText(OUT_JOURNEY, out, 0, { zoneLabel: 'Dubai time' })).toEqual({
      time: '', eyebrow: ['In the air', 'EK 355'], title: 'On the way to Dubai',
      body: 'Lands 01:00 Dubai time. Then 2h 10m in Dubai before EK 007.', meta: ['Seat 23K'],
    });
    expect(onTheWayText(OUT_JOURNEY, out, 1).body).toBe('Lands 07:10.');
  });

  it('between legs: the next leg, with the terminal the last one landed at', () => {
    expect(betweenLegsText(OUT_JOURNEY, out, 1, { zoneLabel: 'London time' })).toEqual({
      time: '03:10', eyebrow: ['In Dubai', '2h 10m'], title: 'EK 007 to London', body: 'Lands 07:10 London time.',
      meta: ['T3', 'Business', 'Seat 23K'],
    });
  });

  it('a leg that holds nothing shows no meta (D-40-5)', () => {
    expect(focusLegMeta(LOWCOST_JOURNEY, [LOWCOST_A, LOWCOST_B], 1)).toEqual([]);
  });

  it('before departure: Plan\'s row with the first leg\'s meta only', () => {
    const text = beforeDepartureText(OUT_JOURNEY, out);
    expect(text.meta).toEqual(['T1', 'Business', 'Seat 23K']);
    expect(text.title).toBe(journeyRowText(OUT_JOURNEY, out).title);
    expect(text.body).toBe(journeyRowText(OUT_JOURNEY, out).body);
  });

  it('Plan\'s own outputs are unchanged by the additions', () => {
    expect(journeyRowText(BACK_JOURNEY, [EK010, EK352]).meta).toEqual(['North Terminal', 'Seats 12K, 10F']);
  });
});
