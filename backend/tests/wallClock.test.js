import { describe, expect, it } from 'vitest';
import { wallClockMinutes, wallClockToUtcMinutes } from '../src/utils/wallClock.js';

const utc = (iso) => Math.floor(Date.parse(iso) / 60000);

describe('wallClockMinutes', () => {
  it('reads times with and without seconds to the same scale', () => {
    expect(wallClockMinutes('2026-06-09T11:18') - wallClockMinutes('2026-06-08T12:25:00')).toBe(22 * 60 + 53);
  });

  it('returns null for text that is not a date with a time', () => {
    expect(wallClockMinutes(null)).toBeNull();
    expect(wallClockMinutes('2026-06-09')).toBeNull();
    expect(wallClockMinutes('tomorrow')).toBeNull();
    expect(wallClockMinutes('2026-13-09T10:00')).toBeNull();
  });
});

describe('wallClockToUtcMinutes', () => {
  it('converts a fixed-offset zone', () => {
    expect(wallClockToUtcMinutes('2027-01-23T21:00', 'Asia/Singapore')).toBe(utc('2027-01-23T13:00:00Z'));
    expect(wallClockToUtcMinutes('2027-01-24T03:10:00', 'Asia/Dubai')).toBe(utc('2027-01-23T23:10:00Z'));
  });

  it('follows daylight saving time in Europe/London across the late-March change', () => {
    // 2027-03-28 01:00 UTC is the change: before it London is GMT (+0), after it BST (+1).
    expect(wallClockToUtcMinutes('2027-03-27T12:00', 'Europe/London')).toBe(utc('2027-03-27T12:00:00Z'));
    expect(wallClockToUtcMinutes('2027-03-28T12:00', 'Europe/London')).toBe(utc('2027-03-28T11:00:00Z'));
    expect(wallClockToUtcMinutes('2027-03-28T00:30', 'Europe/London')).toBe(utc('2027-03-28T00:30:00Z'));
    expect(wallClockToUtcMinutes('2027-03-28T02:30', 'Europe/London')).toBe(utc('2027-03-28T01:30:00Z'));
  });

  it('returns null for an unknown zone, a missing zone or an unreadable time', () => {
    expect(wallClockToUtcMinutes('2027-01-23T21:00', 'Mars/Olympus')).toBeNull();
    expect(wallClockToUtcMinutes('2027-01-23T21:00', null)).toBeNull();
    expect(wallClockToUtcMinutes('soon', 'Asia/Dubai')).toBeNull();
  });
});
