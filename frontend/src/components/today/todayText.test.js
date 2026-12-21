import { describe, expect, it } from 'vitest';
import { clockIn, countdownText, dayEyebrow, formatSpan, minutesBetween, weekdayOf } from './todayText.js';

describe('todayText', () => {
  it('formats a countdown span as the mockup does', () => {
    expect(formatSpan(40)).toBe('40m');
    expect(formatSpan(90)).toBe('1h 30m');
    expect(formatSpan(300)).toBe('5h');
    expect(formatSpan(65)).toBe('1h 05m');
    expect(formatSpan(960)).toBe('16h');
    expect(formatSpan(0)).toBe('');
    expect(formatSpan(-5)).toBe('');
    expect(formatSpan(null)).toBe('');
  });

  it('says "in …" ahead and "… to go" under way, nothing once the moment has come', () => {
    expect(countdownText(90)).toBe('in 1h 30m');
    expect(countdownText(390, 'remaining')).toBe('6h 30m to go');
    expect(countdownText(0)).toBe('');
  });

  it('counts minutes between two instants', () => {
    expect(minutesBetween(new Date('2027-01-26T18:20+00:00'), new Date('2027-01-26T19:00+00:00'))).toBe(40);
    expect(minutesBetween(new Date(), null)).toBeNull();
  });

  it('reads the wall clock in the zone it is given, not the device\'s', () => {
    const instant = new Date('2027-01-23T19:30+08:00');
    expect(clockIn(instant, 'Asia/Singapore')).toBe('19:30');
    expect(clockIn(instant, 'Europe/London')).toBe('11:30');
    expect(clockIn(instant, 'Asia/Dubai')).toBe('15:30');
  });

  it('names the day and its place in the trip', () => {
    expect(dayEyebrow('2027-01-23', 1, 7)).toBe('Sat 23 Jan · Day 1 of 7');
    expect(dayEyebrow('2027-01-26', 4, 7)).toBe('Tue 26 Jan · Day 4 of 7');
    expect(weekdayOf('2027-01-28')).toBe('Thursday');
  });
});
