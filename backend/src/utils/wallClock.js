// Wall-clock times as stored on bookings ("2026-06-08T12:25:00" or "2026-06-09T11:18"): a local time with no
// zone. Pure functions; platform zone data via Intl, no offset table is kept here.

const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/;

/**
 * Minutes since 1970-01-01T00:00 read as if the wall-clock time were UTC, so two times at the SAME place compare
 * and subtract directly. Seconds are dropped. Null when the text is not a date with a time.
 */
export function wallClockMinutes(text) {
  if (typeof text !== 'string') return null;
  const m = WALL_CLOCK.exec(text.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  return Math.floor(Date.UTC(y, mo - 1, d, h, mi) / 60000);
}

// The zone's UTC offset, in minutes, at a given UTC instant (ms).
function offsetAt(zone, utcMs) {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(new Date(utcMs)).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = /^GMT(?:([+-])(\d{2}):(\d{2}))?$/.exec(part);
  if (!m) throw new Error(`Unreadable UTC offset "${part}" for zone ${zone}`);
  if (!m[1]) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

/**
 * The UTC instant, in whole minutes since the epoch, of a wall-clock time in an IANA zone; correct across a DST
 * change. Null for an unparsable time or an unknown zone. The zone's offset is read at the instant the naive
 * reading implies, then re-read at the instant that first offset gives, so the offset is the one in force at the
 * wall-clock time itself. A time inside a spring-forward gap or a repeated fall-back hour is ambiguous by nature;
 * it resolves to one of its two readings and never throws.
 */
export function wallClockToUtcMinutes(text, zone) {
  const local = wallClockMinutes(text);
  if (local === null || typeof zone !== 'string' || zone === '') return null;
  try {
    const naiveMs = local * 60000;
    const firstOffset = offsetAt(zone, naiveMs);
    const offset = offsetAt(zone, naiveMs - firstOffset * 60000);
    return local - offset;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/** True for a "YYYY-MM-DD" that names a day that exists; "2027-02-30" does not, although Date.parse accepts it. */
export function isRealDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}
