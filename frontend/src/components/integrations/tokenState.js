export const EXPIRY_NOTICE_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

export function tokenState(token, now) {
  if (token.revokedAt) return { state: 'revoked', daysLeft: null };
  if (!token.expiresAt) return { state: 'live', daysLeft: null };
  const msLeft = new Date(token.expiresAt).getTime() - new Date(now).getTime();
  if (msLeft <= 0) return { state: 'expired', daysLeft: 0 };
  return {
    state: msLeft <= EXPIRY_NOTICE_DAYS * DAY_MS ? 'expiring' : 'live',
    daysLeft: Math.ceil(msLeft / DAY_MS),
  };
}
