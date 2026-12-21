import { describe, expect, it } from 'vitest';
import { computeToday } from '../../utils/todayModel.js';
import { BACK_JOURNEY, CITADINES, EK007, EK010, EK352, EK355, LONDON_FACTS, OUT_JOURNEY, londonDays } from '../logistics/londonFixtures.js';
import { actionsOf, bodyOf, departureStop, goldRule, metaOf } from './nowBlockParts.js';

const at = (when) => computeToday({
  days: londonDays(), bookings: [EK355, EK007, EK010, EK352, CITADINES], journeys: [OUT_JOURNEY, BACK_JOURNEY],
  factsByBooking: LONDON_FACTS, now: new Date(when), deviceTz: 'Asia/Singapore',
}).now;

describe('nowBlockParts', () => {
  it('departure Navigate is the first leg\'s origin airport, only before a flight (D-41-4)', () => {
    expect(departureStop(at('2027-01-23T19:30+08:00')).label).toBe('SIN');
    expect(departureStop(at('2027-01-23T22:30+08:00'))).toBeNull();
    expect(departureStop(at('2027-01-24T01:25+04:00'))).toBeNull();
  });

  it('gold falls to the eyebrow only without a countdown, and not when muted', () => {
    const journey = at('2027-01-23T19:30+08:00');
    expect(goldRule(journey, new Date('2027-01-23T19:30+08:00'), false).goldEyebrow).toBe(false);
    const place = at('2027-01-26T14:00+00:00');
    const now = new Date('2027-01-26T14:00+00:00');
    expect(goldRule(place, now, false)).toMatchObject({ count: '', goldEyebrow: true, muteEyebrow: false });
    expect(goldRule(place, now, true)).toMatchObject({ goldEyebrow: false, muteEyebrow: true });
  });

  it('holds nothing it does not have: no document, no Ticket; a place with no pin has only Done', () => {
    expect(actionsOf(at('2027-01-24T07:40+00:00'), { deepLinkProvider: 'google' }).map((a) => a.type)).toEqual([]);
    expect(actionsOf(at('2027-01-26T14:00+00:00'), null).map((a) => a.type)).toEqual(['done']);
    expect(metaOf(at('2027-01-24T07:40+00:00'))).toEqual({ plain: [], ref: 'Ref 00000SH000000' });
    expect(bodyOf({ kind: 'hotel', checkOut: { date: '2027-01-28', time: null } })).toBe('Check out on Thursday.');
  });
});
