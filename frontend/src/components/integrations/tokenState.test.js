import { describe, expect, it } from 'vitest';
import { EXPIRY_NOTICE_DAYS, tokenState } from './tokenState.js';

const NOW = Date.parse('2027-01-01T00:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const at = (ms) => ({ expiresAt: new Date(NOW + ms).toISOString(), revokedAt: null });

describe('tokenState', () => {
  it('uses a 14 day notice', () => {
    expect(EXPIRY_NOTICE_DAYS).toBe(14);
  });

  it.each([
    ['exactly 14 days left', at(14 * DAY_MS), 'expiring', 14],
    ['14 days and 1 ms left', at(14 * DAY_MS + 1), 'live', 15],
    ['1 ms left', at(1), 'expiring', 1],
    ['expiry exactly now', at(0), 'expired', 0],
    ['expiry passed', at(-DAY_MS), 'expired', 0],
    ['no expiry', { expiresAt: null, revokedAt: null }, 'live', null],
    ['revoked and expired', { ...at(-DAY_MS), revokedAt: '2026-12-01T00:00:00.000Z' }, 'revoked', null],
    ['revoked and live', { ...at(90 * DAY_MS), revokedAt: '2026-12-01T00:00:00.000Z' }, 'revoked', null],
  ])('%s', (_, token, state, daysLeft) => {
    expect(tokenState(token, NOW)).toEqual({ state, daysLeft });
  });
});
