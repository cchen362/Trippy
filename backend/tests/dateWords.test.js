// Plan 45 W3 (D-45-5): wall-clock dates and times as a person reads them.
import { describe, expect, it } from 'vitest';
import {
  clockInWords, dayInWords, dayRangeInWords, daysInWords, listInWords, momentInWords, sharedYear, spanInWords, timeInWords,
} from '../src/utils/dateWords.js';

describe('dateWords', () => {
  it('reads a clock at both ends of the day, and leaves anything else as it is', () => {
    expect(['00:05', '09:10', '12:00', '23:40'].map(clockInWords)).toEqual(['12:05 am', '9:10 am', '12:00 pm', '11:40 pm']);
    expect(['24:00', 'late', null].map(clockInWords)).toEqual(['24:00', 'late', null]);
  });

  it('says the year unless the reader already knows it', () => {
    expect(dayInWords('2027-04-08')).toBe('Thu 8 Apr 2027');
    expect(dayInWords('2027-04-08', { knownYear: 2027 })).toBe('Thu 8 Apr');
    expect(dayInWords('2026-04-08', { knownYear: 2027 })).toBe('Wed 8 Apr 2026');
  });

  it('takes the time as printed, whatever zone the process runs in or the text carries', () => {
    expect(momentInWords('2027-04-08T10:40:00')).toBe('Thu 8 Apr 2027, 10:40 am');
    expect(momentInWords('2027-04-08T23:40:00+09:00')).toBe('Thu 8 Apr 2027, 11:40 pm');
    expect(momentInWords('2027-04-08')).toBe('Thu 8 Apr 2027');
    expect(timeInWords('2027-04-08T10:40')).toBe('10:40 am');
    expect(timeInWords('2027-04-08')).toBeNull();
  });

  it('never turns a day that does not exist into another day', () => {
    expect(dayInWords('2027-02-30')).toBe('2027-02-30');
    expect(dayInWords('soon')).toBe('soon');
  });

  it('repeats the day of an end only when it is another day', () => {
    const known = { knownYear: 2027 };
    expect(spanInWords('2027-04-08T10:40', '2027-04-08T12:05', known)).toBe('Thu 8 Apr, 10:40 am to 12:05 pm');
    expect(spanInWords('2027-04-08T23:40', '2027-04-09T06:05', known)).toBe('Thu 8 Apr, 11:40 pm to Fri 9 Apr, 6:05 am');
    expect(spanInWords('2027-12-31T23:40', '2028-01-01T06:05')).toBe('Fri 31 Dec 2027, 11:40 pm to Sat 1 Jan 2028, 6:05 am');
    expect(spanInWords('2027-04-08T10:40', null, known)).toBe('Thu 8 Apr, 10:40 am');
  });

  it('says a shared year once, and both years of a range over New Year', () => {
    expect(dayRangeInWords('2027-04-08', '2027-04-11')).toBe('Thu 8 Apr to Sun 11 Apr 2027');
    expect(dayRangeInWords('2027-12-30', '2028-01-03')).toBe('Thu 30 Dec 2027 to Mon 3 Jan 2028');
    expect(dayRangeInWords('2027-04-08', '2027-04-08')).toBe('Thu 8 Apr 2027');
  });

  it('joins neighbouring days, over a month end too, and keeps the rest apart', () => {
    expect(daysInWords(['2027-05-01', '2027-04-30', '2027-05-04'], { knownYear: 2027 })).toBe('Fri 30 Apr to Sat 1 May and Tue 4 May');
  });

  it('finds a shared year and joins a list', () => {
    expect(sharedYear('2027-04-08', '2027-04-11')).toBe(2027);
    expect(sharedYear('2027-12-30', '2028-01-03')).toBeUndefined();
    expect([[], ['A'], ['A', 'B'], ['A', 'B', 'C']].map(listInWords)).toEqual(['', 'A', 'A and B', 'A, B and C']);
  });
});
