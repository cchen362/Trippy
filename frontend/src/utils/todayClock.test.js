import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseClockOverride, todayNow } from './todayClock.js';

function stubStorage(value) {
  vi.stubGlobal('localStorage', { getItem: (key) => (key === 'trippy.todayClock' ? value : null) });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('parseClockOverride', () => {
  it('reads an instant with an offset', () => {
    expect(parseClockOverride('2027-01-23T19:30+08:00').toISOString()).toBe('2027-01-23T11:30:00.000Z');
    expect(parseClockOverride('2027-01-24T01:25:30+04:00').toISOString()).toBe('2027-01-23T21:25:30.000Z');
    expect(parseClockOverride('2027-01-24T07:10Z').toISOString()).toBe('2027-01-24T07:10:00.000Z');
  });

  it('refuses a bare local time, a date and garbage', () => {
    expect(parseClockOverride('2027-01-23T19:30')).toBeNull();
    expect(parseClockOverride('2027-01-23')).toBeNull();
    expect(parseClockOverride('tomorrow')).toBeNull();
    expect(parseClockOverride('2027-13-45T99:99+08:00')).toBeNull();
    expect(parseClockOverride(null)).toBeNull();
  });
});

describe('todayNow', () => {
  it('returns the stored override in development', () => {
    stubStorage('2027-01-26T14:00+00:00');
    expect(todayNow().toISOString()).toBe('2027-01-26T14:00:00.000Z');
  });

  it('falls back to the real time, and says so once, when the override is invalid', () => {
    stubStorage('lunchtime');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = Date.now();
    expect(todayNow().getTime()).toBeGreaterThanOrEqual(before);
    todayNow();
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('returns the real time when nothing is stored', () => {
    stubStorage(null);
    expect(Math.abs(todayNow().getTime() - Date.now())).toBeLessThan(1000);
  });
});
