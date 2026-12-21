import { describe, expect, it } from 'vitest';
import { buildShareDays } from './shareDay.js';
import {
  cityGroups, cityHeadNights, dayDateLabel, dayLongLabel, dayRow, formatTripRange, mastheadLine,
} from './shareOutline.js';
import { CHENGDU_SHARE, LONDON_SHARE } from './shareFixtures.js';

describe('formatTripRange', () => {
  it('writes the range the way the mockup does, in every shape', () => {
    expect(formatTripRange('2027-01-23', '2027-01-29')).toBe('23 \u2013 29 January 2027');
    expect(formatTripRange('2026-05-28', '2026-06-03')).toBe('28 May \u2013 3 June 2026');
    expect(formatTripRange('2026-12-28', '2027-01-03')).toBe('28 December 2026 \u2013 3 January 2027');
    expect(formatTripRange('2027-01-23', '2027-01-23')).toBe('23 January 2027');
    expect(formatTripRange('2027-01-23', null)).toBe('23 January 2027');
    expect(formatTripRange('', '')).toBe('');
  });
});

describe('mastheadLine', () => {
  it('joins range, day count and destinations', () => {
    expect(mastheadLine(LONDON_SHARE.trip, 7)).toBe('23 \u2013 29 January 2027 \u00b7 7 days \u00b7 London');
    expect(mastheadLine(CHENGDU_SHARE.trip, 4)).toBe('8 \u2013 11 June 2026 \u00b7 4 days \u00b7 Chengdu, Chongqing');
  });
  it('says "1 day" and leaves out an empty places part', () => {
    expect(mastheadLine({ startDate: '2027-01-23', endDate: '2027-01-23', destinations: [] }, 1)).toBe('23 January 2027 \u00b7 1 day');
  });
});

describe('day labels', () => {
  it('reads weekdays from the calendar date, not from a UTC instant', () => {
    expect(dayDateLabel('2027-01-23')).toBe('SAT 23');
    expect(dayDateLabel('2026-06-08')).toBe('MON 8');
    expect(dayLongLabel('2027-01-24')).toBe('Sunday 24 January');
  });
});

describe('dayRow', () => {
  const london = buildShareDays(LONDON_SHARE).map(({ entries }) => dayRow(entries));
  const chengdu = buildShareDays(CHENGDU_SHARE).map(({ entries }) => dayRow(entries));

  it('a journey day names where it goes and when it leaves', () => {
    expect(london[0]).toEqual({ line: 'Singapore to London \u00b7 departs 21:00', names: '', free: false });
    expect(london[5].line).toBe('London to Singapore \u00b7 departs 20:25');
  });

  it('an arrival day with places counts them and names the first three', () => {
    expect(london[1].line).toBe('Arrive 07:10 \u00b7 12 places');
    expect(london[1].names).toBe('Buckingham Palace & Victoria Memorial, St James\u2019s Park \u2014 Blue Bridge, Mounted sentries at Horse Guards\u2026');
    expect(london[1].free).toBe(false);
  });

  it('an arrival with nothing else says where it came from', () => {
    expect(london[6].line).toBe('Arrive 21:45 \u00b7 from London');
  });

  it('an empty day is a free day', () => {
    expect(london[2]).toEqual({ line: 'Free day', names: '', free: true });
    expect(chengdu[3]).toEqual({ line: 'Free day', names: '', free: true });
  });

  it('a train day with places adds the count, and the stay is not a place', () => {
    expect(chengdu[0].line).toBe('Singapore to Chengdu \u00b7 departs 12:25 \u00b7 1 place');
    expect(chengdu[0].names).toBe("People's Park (Renmin Gongyuan)");
    expect(chengdu[1].line).toBe('Chengdu to Chongqing \u00b7 departs 11:18 \u00b7 4 places');
    expect(chengdu[1].names).toBe('Luohan Temple (\u7f57\u6c49\u5bfa), People\'s Liberation Monument, Jiefangbei Pedestrian Street Food Walk\u2026');
    expect(chengdu[2].line).toBe('Chongqing to Chengdu \u00b7 departs 12:38');
  });

  it('a day with only a stay reads as a check-in', () => {
    const stay = { kind: 'place', isStay: true, stop: { title: 'Hotel Aurora' } };
    expect(dayRow([stay])).toEqual({ line: 'Check in \u00b7 Hotel Aurora', names: '', free: false });
  });

  it('a day with only a transit stop reads as that stop', () => {
    expect(dayRow([{ kind: 'transit', stop: { title: 'Car to Changi' } }]).line).toBe('Car to Changi');
  });

  it('a day in the air reads "On the way to X" and places still count after it', () => {
    const journey = {
      id: 'a', type: 'flight', legIds: ['a'], origin: 'SIN - Singapore Changi', destination: 'LHR - London Heathrow',
      departsAt: '2027-02-01T21:00', arrivesAt: '2027-02-03T07:00', layovers: [],
    };
    const leg = { id: 'a', type: 'flight', title: 'XX 1', origin: 'SIN', destination: 'LHR', startDatetime: journey.departsAt, endDatetime: journey.arrivesAt, detailsJson: {} };
    const days = ['2027-02-01', '2027-02-02', '2027-02-03'].map((date, i) => ({
      id: `d${i}`, date, city: 'Singapore', resolvedCity: 'Singapore', stops: i === 0
        ? [{ id: 's0', dayId: 'd0', bookingId: 'a', title: 'XX 1', type: 'transit', time: '21:00', sortOrder: 0 }]
        : [],
    }));
    const built = buildShareDays({ trip: { stays: [] }, days, legs: [leg], journeys: [journey] });
    expect(dayRow(built[1].entries).line).toBe('On the way to London');
    expect(dayRow(built[2].entries).line).toMatch(/^Arrive 07:00 \u00b7 from /);
  });
});

describe('cityGroups', () => {
  it('groups consecutive days by resolved city with nights and stay names', () => {
    const groups = cityGroups(buildShareDays(LONDON_SHARE), LONDON_SHARE.trip.stays);
    expect(groups.map((g) => [g.city, g.nights, g.days.length])).toEqual([['London', 4, 6], ['Singapore', 0, 1]]);
    expect(groups[0].stayNames).toEqual(["Citadines Apart'hotel Barbican London"]);
    expect(groups[1].stayNames).toEqual([]);
  });

  it('a city visited twice is two groups, in trip order', () => {
    const groups = cityGroups(buildShareDays(CHENGDU_SHARE), CHENGDU_SHARE.trip.stays);
    expect(groups.map((g) => [g.city, g.nights, g.days.length])).toEqual([['Chengdu', 1, 1], ['Chongqing', 1, 1], ['Chengdu', 1, 2]]);
    expect(groups[0].key).not.toBe(groups[2].key);
    expect(groups[2].stayNames).toEqual(['W Chengdu']);
  });
});

describe('cityHeadNights', () => {
  it('writes the nights span, singular and plural, or nothing', () => {
    expect(cityHeadNights(1)).toBe(' \u00b7 1 night');
    expect(cityHeadNights(4)).toBe(' \u00b7 4 nights');
    expect(cityHeadNights(0)).toBe('');
    expect(cityHeadNights(undefined)).toBe('');
  });
});

describe('tripCities', () => {
  it('names the cities the trip is spent in, not a day that only lands home', async () => {
    const { tripCities: cities, cityGroups: groupsOf } = await import('./shareOutline.js');
    const { buildShareDays: build } = await import('./shareDay.js');
    const { LONDON_SHARE: london, CHENGDU_SHARE: chengdu } = await import('./shareFixtures.js');
    const londonTrip = { ...london.trip, destinations: ['London', 'Singapore'] };
    expect(cities(groupsOf(build(london), london.trip.stays), londonTrip)).toEqual(['London']);
    expect(cities(groupsOf(build(chengdu), chengdu.trip.stays), chengdu.trip)).toEqual(['Chengdu', 'Chongqing']);
    expect(cities([], { destinations: ['Bali'] })).toEqual(['Bali']);
  });
});
