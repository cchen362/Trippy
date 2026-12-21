import { describe, expect, it } from 'vitest';
import {
  CITADINES, EK007, EK010, EK352, EK355, BACK_JOURNEY, LONDON_FACTS, LOWCOST_A, LOWCOST_B, LOWCOST_JOURNEY,
  OUT_JOURNEY, londonDays,
} from '../components/logistics/londonFixtures.js';
import {
  arrivalLineText, beforeDepartureText, betweenLegsText, journeyRowText, onTheWayText,
} from '../components/timeline/planJourneys.js';
import { computeToday } from './todayModel.js';

// Every case runs with the phone on Singapore time and on Los Angeles time: the answer is the trip's, never the device's.
const DEVICE_ZONES = ['Asia/Singapore', 'America/Los_Angeles'];

const LONDON_BOOKINGS = [EK355, EK007, EK010, EK352, CITADINES];
const LONDON_JOURNEYS = [OUT_JOURNEY, BACK_JOURNEY];
const ids = (items) => items.map((item) => item.id);

function stop(id, sortOrder, extra = {}) {
  return {
    id, dayId: null, bookingId: null, type: 'sight', time: null, title: id, note: '', duration: '', sortOrder,
    lat: null, lng: null, unsplashPhotoUrl: null, photoAttribution: null, doneAt: null, ...extra,
  };
}
function plainDay(date, stops, timeZone = 'Europe/London') {
  return { id: `day-${date}`, date, timeZone, resolvedCity: 'London', stops };
}
function booking(id, type, extra = {}) {
  return { id, type, title: id, startDatetime: null, endDatetime: null, originTz: null, documents: [], detailsJson: {}, ...extra };
}

describe.each(DEVICE_ZONES)('computeToday on the London trip, phone on %s', (deviceTz) => {
  const london = (when, { days = londonDays(), facts = LONDON_FACTS, tick = [] } = {}) => {
    for (const day of days) for (const s of day.stops) if (tick.includes(s.id)) s.doneAt = '2027-01-26T15:30:00.000Z';
    return computeToday({
      days, bookings: LONDON_BOOKINGS, journeys: LONDON_JOURNEYS, factsByBooking: facts, now: new Date(when), deviceTz,
    });
  };

  describe('a journey, phase by phase (section 3.3)', () => {
    it('before: 16:00 in Singapore, the car is Now and the journey is the next row; no "tomorrow starts at 03:10"', () => {
      const t = london('2027-01-23T16:00+08:00');
      expect(t.day.date).toBe('2027-01-23');
      expect(t.dayIndex).toBe(1);
      expect(t.header).toEqual({ title: 'Singapore', journey: false });
      expect(t.now.title).toBe('Car to Changi');
      expect(t.now.note).toBe('Driver confirmed, pickup at the lobby.');
      expect(t.nextFixed).toBeNull();
      expect(t.rest.map((i) => i.kind)).toEqual(['journey']);
      expect(t.rest[0].text.title).toBe('Singapore to London');
      expect(t.tomorrow).toEqual({ kind: 'lands', text: 'Lands 07:10 in London.' });
      expect(t.due.label).toBe('Free cancellation until');
      expect(t.due.minutesAway).toBe(960);
    });

    it('before: 19:30, the journey is Now with the first leg\'s terminal, cabin and seat, and counts down', () => {
      const t = london('2027-01-23T19:30+08:00');
      expect(t.now.kind).toBe('journey');
      expect(t.now.phase).toBe('before');
      expect(t.now.legIndex).toBe(0);
      expect(t.now.text.eyebrow).toEqual(['Emirates', 'EK 355 + EK 007']);
      expect(t.now.text.body).toBe('Lands 07:10 on Sunday. One stop in Dubai, 2h 10m.');
      expect(t.now.text.meta).toEqual(['T1', 'Business', 'Seat 23K']);
      expect(t.now.countdownTo.toISOString()).toBe('2027-01-23T13:00:00.000Z');
      expect(t.now.countdownKind).toBe('until');
      expect(ids(t.earlier)).toEqual(['car']);
      expect(t.nextFixed).toBeNull();
      expect(t.now.conditions).toEqual([]);
    });

    it('on the way: 22:30 in the air is never "free day"', () => {
      const t = london('2027-01-23T22:30+08:00');
      expect(t.now.kind).toBe('journey');
      expect(t.now.phase).toBe('on-the-way');
      expect(t.now.text.eyebrow).toEqual(['In the air', 'EK 355']);
      expect(t.now.text.title).toBe('On the way to Dubai');
      expect(t.now.text.body).toBe('Lands 01:00 Dubai time. Then 2h 10m in Dubai before EK 007.');
      expect(t.now.text.meta).toEqual(['Seat 23K']);
      expect(t.now.countdownKind).toBe('remaining');
      expect(t.now.countdownTo.toISOString()).toBe('2027-01-23T21:00:00.000Z');
      expect(t.here).toEqual({ zone: 'Asia/Singapore', city: 'Singapore' });
      expect(t.header).toEqual({ title: 'Singapore to London', journey: true });
      expect(t.rest).toEqual([]);
      expect(t.calm).toBe('nothing-else');
      expect(t.nextFixed).toBeNull();
      expect(t.tomorrow).toEqual({ kind: 'lands', text: 'Lands 07:10 in London.' });
    });

    it('between legs: 01:25 in Dubai, EK 007 is Now with the terminal EK 355 landed at; the rest of the day is London time', () => {
      const t = london('2027-01-24T01:25+04:00');
      expect(t.now.phase).toBe('between');
      expect(t.now.legIndex).toBe(1);
      expect(t.now.text).toEqual({
        time: '03:10', eyebrow: ['In Dubai', '2h 10m'], title: 'EK 007 to London', body: 'Lands 07:10 London time.',
        meta: ['T3', 'Business', 'Seat 23K'],
      });
      expect(t.now.countdownKind).toBe('until');
      expect(t.here).toEqual({ zone: 'Asia/Dubai', city: 'Dubai' });
      expect(t.day.date).toBe('2027-01-24');
      expect(t.header).toEqual({ title: 'Singapore to London', journey: true });
      expect(t.restZoneLabel).toBe('London time');
      expect(ids(t.rest)).toEqual(['borough', 'tate', 'stjohn']);
      expect(t.rest[0].zoneLabel).toBe('London time');
      expect(t.tonight.checkInToday).toBe(true);
      expect(t.tonight.checkInTime).toBe('09:30');
      expect(t.nextFixed).toBeNull();
      expect(t.tomorrow).toBeNull();
    });

    it('on EK007 with the phone on Singapore time: still on the way, today is the 24th, no London stop has passed (S-41-6)', () => {
      const t = london('2027-01-24T05:00+04:00');
      expect(t.now.phase).toBe('on-the-way');
      expect(t.now.legIndex).toBe(1);
      expect(t.now.text.title).toBe('On the way to London');
      expect(t.now.text.body).toBe('Lands 07:10 London time.');
      expect(t.day.date).toBe('2027-01-24');
      expect(ids(t.rest)).toEqual(['borough', 'tate', 'stjohn']);
      expect(t.earlier).toEqual([]);
    });

    it('landed: 07:40 in London, the arrival line sits in the rest and the hotel is Now exactly once', () => {
      const t = london('2027-01-24T07:40+00:00');
      expect(t.now.kind).toBe('checkin');
      expect(t.now.checkInTime).toBe('09:30');
      expect(t.header).toEqual({ title: 'London', journey: false });
      expect(t.tonight).toBeNull();
      expect(t.rest[0].kind).toBe('arrival');
      expect(t.rest[0].text.body).toBe('From Singapore, by way of Dubai.');
      expect(t.rest[0].time).toBe('07:10');
      expect(ids(t.rest).slice(1)).toEqual(['borough', 'tate', 'stjohn']);
      const everywhere = [t.now, ...t.rest, ...t.earlier].filter((i) => i.booking?.id === 'hotel1');
      expect(everywhere).toHaveLength(1);
    });

    it('landed: once check-in has passed the arrival line folds into earlier, and the hotel is Tonight, not a row', () => {
      const t = london('2027-01-24T10:00+00:00');
      expect(t.now.id).toBe('borough');
      expect(ids(t.earlier)).toEqual(['arrival-ek355']);
      expect(t.tonight.booking.id).toBe('hotel1');
      expect(t.nextFixed).toBeNull();
    });

    it('the return journey: leaving, in the air, in Dubai, home', () => {
      const leaving = london('2027-01-28T19:00+00:00', { tick: ['columbia'] });
      expect(leaving.now.id).toBe('s010');
      expect(leaving.now.phase).toBe('before');
      expect(leaving.now.text.title).toBe('London to Singapore');
      expect(leaving.now.text.meta).toEqual(['North Terminal', 'Seat 12K']);

      const air = london('2027-01-28T21:00+00:00');
      expect(air.now.text.title).toBe('On the way to Dubai');
      expect(air.now.text.body).toBe('Lands 07:20 Dubai time. Then 2h 45m in Dubai before EK 352.');
      expect(air.here.zone).toBe('Europe/London');
      expect(air.day.date).toBe('2027-01-28');

      const dubai = london('2027-01-29T08:00+04:00');
      expect(dubai.now.text.eyebrow).toEqual(['In Dubai', '2h 45m']);
      expect(dubai.now.text.title).toBe('EK 352 to Singapore');
      expect(dubai.now.text.body).toBe('Lands 21:45 Singapore time.');
      expect(dubai.now.text.meta).toEqual(['Seat 10F']);
      expect(dubai.day.date).toBe('2027-01-29');
      expect(dubai.header.title).toBe('London to Singapore');
      expect(dubai.calm).toBe('nothing-else');
      expect(dubai.tomorrow).toBeNull();

      const home = london('2027-01-29T21:50+08:00');
      expect(home.now).toBeNull();
      expect(home.rest.map((i) => i.kind)).toEqual(['arrival']);
    });

    it('a journey\'s later legs never draw as rows (S-41-1): EK007 is not 24 January\'s first fixed thing', () => {
      const t = london('2027-01-23T16:00+08:00');
      expect([t.now, ...t.rest, ...t.earlier].some((i) => i.stop?.id === 's007')).toBe(false);
      const day24 = london('2027-01-23T10:00+00:00');
      expect(day24.day.date).toBe('2027-01-23');
    });

    it('a low-cost two-leg journey with no details shows no terminal, cabin or seat (D-40-5)', () => {
      const days = [{
        ...plainDay('2027-03-13', [stop('sa', 0, { type: 'flight', bookingId: 'ak706', time: '08:10' }), stop('sb', 1, { type: 'flight', bookingId: 'ak852', time: '10:50' })], 'Asia/Singapore'),
        resolvedCity: 'Singapore',
      }];
      const at = (when) => computeToday({
        days, bookings: [LOWCOST_A, LOWCOST_B], journeys: [LOWCOST_JOURNEY], now: new Date(when), deviceTz,
      });
      const before = at('2027-03-13T07:00+08:00');
      expect(before.now.phase).toBe('before');
      expect(before.now.text.meta).toEqual([]);
      const between = at('2027-03-13T09:20+08:00');
      expect(between.now.phase).toBe('between');
      expect(between.now.text.meta).toEqual([]);
      expect(between.now.text.eyebrow[1]).toBe('1h 35m');
      expect(ids(between.rest)).toEqual([]);
    });

    it('a one-leg journey has no "between" phase and no "then" sentence', () => {
      const one = { id: 'ek352', type: 'flight', legIds: ['ek352'], origin: 'DXB', destination: 'SIN', departsAt: EK352.startDatetime, arrivesAt: EK352.endDatetime, layovers: [] };
      const days = [plainDay('2027-01-29', [stop('s352', 0, { type: 'flight', bookingId: 'ek352', time: '10:05' })], 'Asia/Dubai')];
      const t = computeToday({ days, bookings: [EK352], journeys: [one], now: new Date('2027-01-29T14:00+04:00'), deviceTz });
      expect(t.now.phase).toBe('on-the-way');
      expect(t.now.text.body).toBe('Lands 21:45 Singapore time.');
    });

    it('a day wholly in transit is "on the way" all day with nothing else on the clock', () => {
      const long = booking('long1', 'flight', {
        title: 'LX 1', origin: 'SIN', destination: 'LHR', startDatetime: '2027-02-01T22:00', endDatetime: '2027-02-03T06:00',
        originTz: 'Asia/Singapore', destinationTz: 'Europe/London', detailsJson: { carrierCode: 'LX', flightNumber: '1' },
      });
      const journey = { id: 'long1', type: 'flight', legIds: ['long1'], origin: 'SIN', destination: 'LHR', departsAt: long.startDatetime, arrivesAt: long.endDatetime, layovers: [] };
      const days = [
        plainDay('2027-02-01', [stop('h', 0, { type: 'flight', bookingId: 'long1', time: '22:00' })], 'Asia/Singapore'),
        plainDay('2027-02-02', [], 'Asia/Singapore'),
        plainDay('2027-02-03', [], 'Europe/London'),
      ];
      const t = computeToday({ days, bookings: [long], journeys: [journey], now: new Date('2027-02-02T12:00+08:00'), deviceTz });
      expect(t.day.date).toBe('2027-02-02');
      expect(t.now.phase).toBe('on-the-way');
      expect(t.rest).toEqual([]);
      expect(t.calm).toBe('nothing-else');
      expect(t.tomorrow).toEqual({ kind: 'lands', text: 'Lands 06:00 in London.' });
    });

    it('parity: the model\'s journey wording is Plan\'s own functions\' output', () => {
      const outLegs = [EK355, EK007];
      expect(london('2027-01-23T19:30+08:00').now.text).toEqual(beforeDepartureText(OUT_JOURNEY, outLegs));
      expect(london('2027-01-23T22:30+08:00').now.text).toEqual(onTheWayText(OUT_JOURNEY, outLegs, 0, { zoneLabel: 'Dubai time' }));
      expect(london('2027-01-24T01:25+04:00').now.text).toEqual(betweenLegsText(OUT_JOURNEY, outLegs, 1, { zoneLabel: 'London time' }));
      expect(london('2027-01-24T07:40+00:00').rest[0].text).toEqual(arrivalLineText(OUT_JOURNEY, outLegs));
      const row = london('2027-01-28T08:30+00:00').rest.find((i) => i.kind === 'journey');
      expect(row.text).toEqual(journeyRowText(BACK_JOURNEY, [EK010, EK352]));
    });
  });

  describe('an ordinary day (section 3.4, D-41-3, D-41-7)', () => {
    it('Tue 08:00: the workshop is Now with its note and duration, and is itself the next fixed time', () => {
      const t = london('2027-01-26T08:00+00:00');
      expect(t.now.id).toBe('workshop');
      expect(t.now.note).toBe('Level 31, ask for reception pass.');
      expect(t.now.duration).toBe('2 hours');
      expect(t.now.countdownTo.toISOString()).toBe('2027-01-26T09:30:00.000Z');
      expect(t.nextFixed).toBeNull();
      expect(ids(t.rest)).toEqual(['british', 'daunt', 'dishoom']);
      expect(t.tonight.checkInToday).toBe(false);
      expect(t.calm).toBeNull();
    });

    it('Tue 14:00: the workshop has passed by its clock, British Museum is Now, dinner is the next fixed time', () => {
      const t = london('2027-01-26T14:00+00:00');
      expect(t.now.id).toBe('british');
      expect(ids(t.earlier)).toEqual(['workshop']);
      expect(t.nextFixed.item.id).toBe('dishoom');
      expect(t.nextFixed.minutesAway).toBe(300);
      expect(t.nextFixed.soon).toBe(false);
    });

    it('ticking British Museum makes Daunt Books Now and records when', () => {
      const t = london('2027-01-26T15:30+00:00', { tick: ['british'] });
      expect(t.now.id).toBe('daunt');
      expect(ids(t.earlier)).toEqual(['workshop', 'british']);
      expect(t.earlier[1].doneAt).toBe('2027-01-26T15:30:00.000Z');
      expect(t.earlier[1].ticked).toBe(true);
    });

    it('18:20 untouched: Daunt Books is still Now and the 19:00 dinner is soon', () => {
      const t = london('2027-01-26T18:20+00:00', { tick: ['british'] });
      expect(t.now.id).toBe('daunt');
      expect(t.nextFixed.item.id).toBe('dishoom');
      expect(t.nextFixed.minutesAway).toBe(40);
      expect(t.nextFixed.soon).toBe(true);
    });

    it('21:30: the hotel is Now, British Museum reads as done, Daunt Books folded without a done mark', () => {
      const t = london('2027-01-26T21:30+00:00', { tick: ['british'] });
      expect(t.now.kind).toBe('hotel');
      expect(t.now.checkOut).toEqual({ date: '2027-01-28', time: '11:00' });
      expect(t.tonight).toBeNull();
      expect(ids(t.earlier)).toEqual(['workshop', 'british', 'daunt', 'dishoom']);
      expect(t.earlier.find((i) => i.id === 'british').doneAt).not.toBeNull();
      expect(t.earlier.find((i) => i.id === 'daunt').doneAt).toBeNull();
      expect(t.rest).toEqual([]);
    });

    it('never ticking breaks nothing: an untimed place folds once a later fixed time has passed', () => {
      expect(london('2027-01-26T15:30+00:00').now.id).toBe('british');
      const after = london('2027-01-26T19:05+00:00');
      expect(after.now.kind).toBe('hotel');
      expect(ids(after.earlier)).toEqual(['workshop', 'british', 'daunt', 'dishoom']);
    });

    it('ticking out of order leaves Now on the earlier unticked place', () => {
      const t = london('2027-01-26T14:00+00:00', { tick: ['daunt'] });
      expect(t.now.id).toBe('british');
      expect(ids(t.earlier)).toEqual(['workshop', 'daunt']);
    });

    it('a timed place can be ticked before its time and goes to earlier at once; after its time it is earlier ticked or not', () => {
      const early = london('2027-01-26T12:00+00:00', { tick: ['dishoom'] });
      expect(ids(early.earlier)).toEqual(['workshop', 'dishoom']);
      expect(early.now.id).toBe('british');
      expect(early.nextFixed).toBeNull();
      const late = london('2027-01-26T19:01+00:00');
      expect(late.earlier.find((i) => i.id === 'dishoom').ticked).toBe(false);
      expect(late.nextFixed).toBeNull();
    });

    it('Mon: nothing is fixed, so Now is the first place and the day says so', () => {
      const t = london('2027-01-25T10:00+00:00');
      expect(t.calm).toBe('nothing-fixed');
      expect(t.now.id).toBe('soane');
      expect(t.now.tickable).toBe(true);
      expect(ids(t.rest)).toEqual(['hampstead']);
      expect(t.nextFixed).toBeNull();
      expect(t.tonight.booking.id).toBe('hotel1');
    });

    it('Thu 08:30: check-out leads the day ahead of Columbia Road; the journey home is one row; tomorrow says where it lands', () => {
      const t = london('2027-01-28T08:30+00:00');
      expect(t.now.kind).toBe('checkout');
      expect(t.now.time).toBe('11:00');
      expect(t.now.countdownTo.toISOString()).toBe('2027-01-28T11:00:00.000Z');
      expect(t.nextFixed).toBeNull();
      expect(t.rest.map((i) => i.kind)).toEqual(['place', 'journey']);
      expect(t.rest[1].text.meta).toEqual(['North Terminal', 'Seats 12K, 10F']);
      expect(t.tonight).toBeNull();
      expect(t.tomorrow).toEqual({ kind: 'lands', text: 'Lands 21:45 in Singapore.' });
      const noon = london('2027-01-28T12:00+00:00');
      expect(noon.now.id).toBe('columbia');
      expect(noon.nextFixed.item.kind).toBe('journey');
    });

    it('a booking with no stop anchors the day by its own time', () => {
      const train = booking('t1', 'train', { title: 'Train to Bath', startDatetime: '2027-01-26T12:00', endDatetime: '2027-01-26T13:30', originTz: 'Europe/London', destinationTz: 'Europe/London' });
      const t = computeToday({
        days: londonDays(), bookings: [...LONDON_BOOKINGS, train], journeys: LONDON_JOURNEYS, now: new Date('2027-01-26T11:00+00:00'), deviceTz,
      });
      expect(t.now.id).toBe('booking-t1');
      expect(t.now.kind).toBe('booking');
      expect(ids(t.earlier)).toEqual(['workshop']);
    });

    it('Due: shown within 24 hours, absent beyond and after the deadline; a document\'s conditions ride on the Now booking', () => {
      expect(london('2027-01-23T16:00+08:00').due.key).toBe('fact-cancel');
      expect(london('2027-01-22T23:00+00:00').due).toBeNull();
      expect(london('2027-01-24T00:30+00:00').due).toBeNull();
      const facts = { hotel1: [...LONDON_FACTS.hotel1, { id: 'fact-in', kind: 'window', label: 'Check-in', value: 'from 15:00', at: '2027-01-24T15:00', tz: 'Europe/London' }] };
      const t = london('2027-01-24T07:40+00:00', { facts });
      expect(t.now.kind).toBe('checkin');
      expect(t.now.conditions.map((c) => c.label)).toEqual(['Check-in']);
      const before = london('2027-01-23T16:00+08:00', { facts });
      expect(before.now.conditions).toEqual([]);
    });

    it('before the trip and after it there is no day, and nothing throws', () => {
      for (const when of ['2027-01-20T10:00+00:00', '2027-02-10T10:00+00:00']) {
        const t = london(when);
        expect(t.day).toBeNull();
        expect(t.now).toBeNull();
        expect(t.dayCount).toBe(7);
      }
    });
  });
});

describe('computeToday: the cases Plan 3 pinned, re-expressed (Plan 41 section 7)', () => {
  const TODAY = '2027-02-10';
  const TOMORROW = '2027-02-11';
  const YESTERDAY = '2027-02-09';
  const at = (hhmm) => new Date(`${TODAY}T${hhmm}:00+00:00`);
  const run = (days, bookings, now) => computeToday({ days, bookings, journeys: [], now, deviceTz: 'Asia/Singapore' });
  const hotel = (start, end) => booking('h1', 'hotel', { title: 'Riverside Inn', startDatetime: `${start}T15:00`, endDatetime: `${end}T11:00`, originTz: 'Europe/London' });

  it('1. free day: nothing timed and no hotel is "nothing fixed", Now is the first place', () => {
    const t = run([plainDay(TODAY, [stop('s1', 1)])], [], at('10:00'));
    expect(t.calm).toBe('nothing-fixed');
    expect(t.now.id).toBe('s1');
    expect(t.tonight).toBeNull();
    expect(t.earlier).toEqual([]);
  });

  it('2. a morning place folds once an afternoon time has passed; the later untimed place is Now', () => {
    const days = [plainDay(TODAY, [stop('a', 1), stop('train', 2, { time: '14:00' }), stop('b', 3)])];
    const t = run(days, [], at('15:00'));
    expect(ids(t.earlier)).toEqual(['a', 'train']);
    expect(t.now.id).toBe('b');
  });

  it('3. Now is the first thing not yet passed, and the earlier timed place is earlier (D-41-7: timed places pass by clock)', () => {
    const days = [plainDay(TODAY, [stop('morning', 1, { time: '09:00' }), stop('afternoon', 2, { time: '13:00' })])];
    const t = run(days, [], at('10:00'));
    expect(t.now.id).toBe('afternoon');
    expect(ids(t.earlier)).toEqual(['morning']);
  });

  it('4. hotel on check-in day with everything passed is Now, and is not repeated as Tonight', () => {
    const days = [plainDay(TODAY, [stop('a', 1, { doneAt: '2027-02-10T15:00:00.000Z' })])];
    const t = run(days, [hotel(TODAY, TOMORROW)], at('20:00'));
    expect(t.now.kind).toBe('hotel');
    expect(t.now.booking.id).toBe('h1');
    expect(t.tonight).toBeNull();
  });

  it('4b. the hotel Now carries the hotel\'s stop so Navigate survives into the evening', () => {
    const hotelStop = stop('hs1', 1, { bookingId: 'h1', type: 'hotel', lat: 35.68, lng: 139.76 });
    const t = run([plainDay(TODAY, [hotelStop])], [hotel(TODAY, TOMORROW)], at('20:00'));
    expect(t.now.kind).toBe('hotel');
    expect(t.now.stop).toEqual(hotelStop);
  });

  it('5. the hotel is Tonight on every night of a multi-night stay', () => {
    const t = run([plainDay(TODAY, [])], [hotel(YESTERDAY, TOMORROW)], at('20:00'));
    expect(t.now.kind).toBe('hotel');
    const early = run([plainDay(TODAY, [stop('a', 1)])], [hotel(YESTERDAY, TOMORROW)], at('10:00'));
    expect(early.tonight.booking.id).toBe('h1');
    expect(early.tonight.checkInToday).toBe(false);
  });

  it('6. replaced by S-41-9: check-out day is an anchor, "check out by 11:00", then nothing', () => {
    const days = [plainDay(TODAY, [])];
    const morning = run(days, [hotel(YESTERDAY, TODAY)], at('09:00'));
    expect(morning.now.kind).toBe('checkout');
    expect(morning.now.time).toBe('11:00');
    expect(morning.tonight).toBeNull();
    const after = run(days, [hotel(YESTERDAY, TODAY)], at('12:00'));
    expect(after.now).toBeNull();
  });

  it('7. a booking with no stop anchors by its time; it sits at the start of the day, ahead of an untimed place (section 3.4)', () => {
    const flight = booking('f1', 'flight', { title: 'Connecting flight', startDatetime: `${TODAY}T11:00`, originTz: 'Europe/London', destinationTz: 'Europe/London' });
    const days = [plainDay(TODAY, [stop('morning', 1), stop('afternoon', 2, { time: '14:00' })])];
    const t = run(days, [flight], at('12:00'));
    expect(ids(t.earlier)).toEqual(['booking-f1']);
    expect(t.now.id).toBe('morning');
    expect(t.nextFixed.item.id).toBe('afternoon');
  });

  it('8. an overnight booking that departed yesterday does not anchor today', () => {
    const train = booking('t1', 'train', { title: 'Night train', startDatetime: `${YESTERDAY}T23:00`, endDatetime: `${TODAY}T02:00`, originTz: 'Europe/London', destinationTz: 'Europe/London' });
    const t = run([plainDay(TODAY, [stop('a', 1)])], [train], at('10:00'));
    expect([t.now, ...t.rest, ...t.earlier].map((i) => i.id)).toEqual(['a']);
  });

  it('9. replaced by Plan order: a stop and a booking at the same time keep the stop first, and the booking follows it', () => {
    const flight = booking('f1', 'flight', { title: 'Hidden flight', startDatetime: `${TODAY}T10:00`, originTz: 'Europe/London', destinationTz: 'Europe/London' });
    const t = run([plainDay(TODAY, [stop('museum', 1, { time: '10:00' })])], [flight], at('09:00'));
    expect(t.now.id).toBe('museum');
    expect(ids(t.rest)).toEqual(['booking-f1']);
  });

  it('10. tomorrow\'s first fixed thing, present and absent', () => {
    const withTomorrow = run([plainDay(TODAY, []), plainDay(TOMORROW, [stop('x', 1, { time: '08:15', title: 'Early departure' })])], [], at('10:00'));
    expect(withTomorrow.tomorrow).toMatchObject({ kind: 'first', time: '08:15', title: 'Early departure' });
    const without = run([plainDay(TODAY, []), plainDay(TOMORROW, [stop('y', 1)])], [], at('10:00'));
    expect(without.tomorrow).toBeNull();
  });

  it('10b. a check-out that comes first tomorrow is a deadline, and the next timed thing follows it (F-41-50)', () => {
    const stays = [hotel(YESTERDAY, TOMORROW)];
    const later = [plainDay(TODAY, []), plainDay(TOMORROW, [stop('m', 1, { time: '14:00', title: 'Museum' })])];
    expect(run(later, stays, at('10:00')).tomorrow).toMatchObject({
      kind: 'checkout', time: '11:00', title: stays[0].title, then: { time: '14:00', title: 'Museum' },
    });
    const bare = [plainDay(TODAY, []), plainDay(TOMORROW, [])];
    expect(run(bare, stays, at('10:00')).tomorrow).toMatchObject({ kind: 'checkout', time: '11:00', then: null });
    const early = [plainDay(TODAY, []), plainDay(TOMORROW, [stop('b', 1, { time: '09:00', title: 'Breakfast' })])];
    expect(run(early, stays, at('10:00')).tomorrow).toMatchObject({ kind: 'first', time: '09:00', title: 'Breakfast' });
  });

  it('11. trailing untimed places after the last passed time stay in the rest, not earlier', () => {
    const days = [plainDay(TODAY, [stop('morning', 1, { time: '08:00' }), stop('later', 2)])];
    const t = run(days, [], at('20:00'));
    expect(ids(t.earlier)).toEqual(['morning']);
    expect(t.now.id).toBe('later');
  });

  it('12. a booking linked to a stop is shown once, not as stop and anchor', () => {
    const flight = booking('f1', 'flight', { title: 'Flight', startDatetime: `${TODAY}T09:00`, originTz: 'Europe/London', destinationTz: 'Europe/London' });
    const days = [plainDay(TODAY, [stop('s1', 1, { time: '09:00', bookingId: 'f1', type: 'flight' })])];
    const t = run(days, [flight], at('08:00'));
    const all = [t.now, ...t.rest, ...t.earlier].filter(Boolean).filter((i) => i.stop?.bookingId === 'f1' || i.booking?.id === 'f1');
    expect(all).toHaveLength(1);
    expect(t.now.kind).toBe('booking');
  });

  describe('13 and 14. a booking is judged in its own zone (the naiveIsoToAbsolute day-wrap regression)', () => {
    const flight = booking('f1', 'flight', { title: 'Evening flight', startDatetime: `${TODAY}T18:30`, originTz: 'Asia/Shanghai', destinationTz: 'Asia/Shanghai' });
    const days = [plainDay(TODAY, [stop('s1', 1, { time: '18:30', bookingId: 'f1', type: 'flight' })], 'Asia/Shanghai')];
    it('13. after 18:30 China time it has passed', () => {
      const t = run(days, [flight], new Date(`${TODAY}T11:00:00.000Z`));
      expect(t.now).toBeNull();
      expect(ids(t.earlier)).toEqual(['s1']);
    });
    it('14. before 18:30 China time it is Now', () => {
      const t = run(days, [flight], new Date(`${TODAY}T09:00:00.000Z`));
      expect(t.now.id).toBe('s1');
      expect(t.earlier).toEqual([]);
    });
  });
});

describe('computeToday: the trip\'s clock (D-41-2)', () => {
  it('a first day that names no zone uses the device zone, and the next day without one takes the previous day\'s', () => {
    const days = [
      { id: 'a', date: '2027-07-11', timeZone: null, resolvedCity: 'Tokyo', stops: [stop('x', 1)] },
      { id: 'b', date: '2027-07-12', timeZone: null, resolvedCity: 'Tokyo', stops: [stop('y', 1)] },
    ];
    const t = computeToday({ days, bookings: [], journeys: [], now: new Date('2027-07-10T20:00:00.000Z'), deviceTz: 'Asia/Tokyo' });
    expect(t.day.id).toBe('a');
    expect(t.here.zone).toBe('Asia/Tokyo');
    const next = computeToday({ days, bookings: [], journeys: [], now: new Date('2027-07-11T20:00:00.000Z'), deviceTz: 'Asia/Tokyo' });
    expect(next.day.id).toBe('b');
  });

  it('where zones jump forward and a date is skipped, Today is the latest day whose midnight has passed', () => {
    const days = [
      { id: 'a', date: '2027-07-10', timeZone: 'Pacific/Honolulu', resolvedCity: 'Honolulu', stops: [] },
      { id: 'b', date: '2027-07-11', timeZone: 'Pacific/Auckland', resolvedCity: 'Auckland', stops: [] },
      { id: 'c', date: '2027-07-12', timeZone: 'Pacific/Auckland', resolvedCity: 'Auckland', stops: [] },
    ];
    // 2027-07-10T20:00Z: Honolulu 10:00 on the 10th (day a matches).
    expect(computeToday({ days, bookings: [], journeys: [], now: new Date('2027-07-10T20:00:00.000Z'), deviceTz: 'UTC' }).day.id).toBe('a');
    // 2027-07-11T11:30Z: Honolulu 01:30 on the 11th (no), Auckland 23:30 on the 11th (b matches).
    expect(computeToday({ days, bookings: [], journeys: [], now: new Date('2027-07-11T11:30:00.000Z'), deviceTz: 'UTC' }).day.id).toBe('b');
  });
});

describe('computeToday: tonight with overlapping stays (Plan 9 Wave 3 D5, as the backend reads it)', () => {
  it('the latest check-in wins, a tie going to the latest createdAt', () => {
    const date = '2027-02-10';
    const first = booking('h-first', 'hotel', { startDatetime: '2027-02-08T15:00', endDatetime: '2027-02-12T11:00', originTz: 'Europe/London', createdAt: '2027-01-01T00:00:00Z' });
    const later = booking('h-later', 'hotel', { startDatetime: '2027-02-09T15:00', endDatetime: '2027-02-11T11:00', originTz: 'Europe/London', createdAt: '2027-01-01T00:00:00Z' });
    const tie = booking('h-tie', 'hotel', { startDatetime: '2027-02-09T16:00', endDatetime: '2027-02-11T11:00', originTz: 'Europe/London', createdAt: '2027-01-05T00:00:00Z' });
    const days = [plainDay(date, [stop('walk', 1)])];
    const now = new Date('2027-02-10T10:00Z');
    expect(computeToday({ days, bookings: [later, first], now }).tonight.booking.id).toBe('h-later');
    expect(computeToday({ days, bookings: [first, tie, later], now }).tonight.booking.id).toBe('h-tie');
  });
});
