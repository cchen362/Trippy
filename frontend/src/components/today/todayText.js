// Plan 41 W3: the small pieces of wording Today's components share. Journey wording never lives here: it comes
// only from components/timeline/planJourneys.js, through the Today model (Plan 41 F-41-33).

const MINUTE_MS = 60 * 1000;

// Whole minutes from `now` to `instant`, rounded as the Today model rounds nextFixed.minutesAway, so the Now
// block's countdown and the next-fixed-time line never disagree by a minute.
export function minutesBetween(now, instant) {
  if (!(instant instanceof Date) || !(now instanceof Date)) return null;
  return Math.round((instant.getTime() - now.getTime()) / MINUTE_MS);
}

// 40 -> "40m", 90 -> "1h 30m", 300 -> "5h", 65 -> "1h 05m": a countdown, so a whole hour reads bare (mockup
// "in 5h", "in 16h") and minutes keep Plan's two-digit form ("2h 10m", formatDuration).
export function formatSpan(minutes) {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 1) return '';
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, '0')}m`;
}

// The countdown on the Now block and the next-fixed-time line: "in 1h 30m" to a moment ahead, "6h 30m to go"
// for a leg under way (the model's countdownKind). Empty once the moment has come: nothing is said rather than "in 0m".
export function countdownText(minutes, kind = 'until') {
  const span = formatSpan(minutes);
  if (!span) return '';
  return kind === 'remaining' ? `${span} to go` : `in ${span}`;
}

const clockFormats = new Map();
// "19:30": the wall clock of an instant in a zone (D-41-2: always the trip's clock, never the phone's).
export function clockIn(instant, zone) {
  if (!(instant instanceof Date) || Number.isNaN(instant.getTime())) return '';
  const key = zone || '';
  let format = clockFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(zone ? { timeZone: zone } : {}) });
    clockFormats.set(key, format);
  }
  return format.format(instant);
}

// A calendar date ("2027-01-23") read as a date, in UTC so the device's zone never moves it.
function dateParts(date) {
  const [y, m, d] = String(date).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

// "Sat 23 Jan · Day 1 of 7"
export function dayEyebrow(date, dayIndex, dayCount) {
  if (!date) return '';
  const when = dateParts(date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const day = dayIndex && dayCount ? ` · Day ${dayIndex} of ${dayCount}` : '';
  return `${when.replace(',', '')}${day}`;
}

// "Thursday"
export function weekdayOf(date) {
  if (!date) return '';
  return dateParts(date).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
}
