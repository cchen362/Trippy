// Rules a new booking (validate.js) and a changed one (bookingChange.js) are both held to over MCP.
import { find as tzFind } from 'geo-tz';
import { resolvePlace } from '../placeResolver.js';
import { cityFromIata, cityFromAirportString } from '../../utils/airports.js';

const IATA_RE = /^[A-Z]{3}$/;

export const TYPE_REQUIRED_FIELDS = {
  flight: ['title', 'startDatetime', 'origin', 'destination'],
  train: ['title', 'startDatetime', 'origin', 'destination'],
  bus: ['title', 'startDatetime', 'origin', 'destination'],
  ferry: ['title', 'startDatetime', 'origin', 'destination'],
  hotel: ['title', 'startDatetime', 'endDatetime', 'destination'],
  other: ['title', 'startDatetime'],
};

export function sameFold(a, b) {
  const an = a ?? null;
  const bn = b ?? null;
  if (an === null && bn === null) return true;
  if (an === null || bn === null) return false;
  return String(an).toLowerCase() === String(bn).toLowerCase();
}

// Cache-only geocode lookup used solely to suggest an IANA time zone. allowNetwork:
// false makes resolvePlace short-circuit to a cache hit or `unresolved()` — never a
// fetch (confirmed at the cache short-circuit in placeResolver.js) — so this keeps
// prepare_draft/apply_draft's validation pass free of network I/O.
async function tzFromCacheOnlyPlace(queryText) {
  if (!queryText) return null;
  try {
    const result = await resolvePlace({ queryText, allowNetwork: false });
    if (result && Number.isFinite(result.lat) && Number.isFinite(result.lng)) {
      return tzFind(result.lat, result.lng)[0] || null;
    }
  } catch {
    return null;
  }
  return null;
}

// D-28-10: a missing origin/destination time zone is never a blocker — the booking's
// wall-clock time is stored exactly as supplied (no conversion), the same way the
// import/confirm UI already stores it. This only computes a *suggestion* to surface
// to the model/user; it never changes what gets written.
export async function suggestTimezoneForField(detailsJson, locationValue) {
  if (Number.isFinite(detailsJson?.lat) && Number.isFinite(detailsJson?.lng)) {
    const zone = tzFind(detailsJson.lat, detailsJson.lng)[0];
    if (zone) return zone;
  }
  if (!locationValue || typeof locationValue !== 'string') return null;

  const direct = await tzFromCacheOnlyPlace(locationValue);
  if (direct) return direct;

  const trimmed = locationValue.trim();
  const cityGuess = IATA_RE.test(trimmed) ? cityFromIata(trimmed) : cityFromAirportString(trimmed);
  if (cityGuess) {
    const fromCity = await tzFromCacheOnlyPlace(cityGuess);
    if (fromCity) return fromCity;
  }
  return null;
}
