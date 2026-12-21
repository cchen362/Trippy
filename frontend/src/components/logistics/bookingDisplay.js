import { cityFromAirportString, tzFromIata } from '../../utils/airports.js';
import { formatTime, iataFromOriginString } from './bookingCardUtils.js';

// Display helpers shared by the transport cards, the journey card and the booking sheet
// (Plan 40, D-40-12). Pure functions of stored strings: nothing here reads a booking.

const TERMINAL_CODE = /^T?(\d{1,2}[A-Za-z]?)$/i;
const TERMINAL_WORD = /^[A-Za-z][A-Za-z ]+$/;

function terminalCore(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return '';
  return text.replace(/^terminal\s+/i, '').trim();
}

// D-40-12: the one place a terminal is worded. Short form for cards: "3", "Terminal 3" and "T3"
// are T3, "2E" is T2E, "North" is "North Terminal". Anything it cannot read is shown as stored.
export function terminalShort(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const core = terminalCore(raw);
  if (!core) return text;
  const code = core.match(TERMINAL_CODE);
  if (code) return `T${code[1].toUpperCase()}`;
  if (TERMINAL_WORD.test(core)) return /terminal$/i.test(core) ? core : `${core} Terminal`;
  return text;
}

// Long form for the sheet: "1" is "Terminal 1", "T3" is "Terminal 3", "North" is "North Terminal".
export function terminalLong(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const core = terminalCore(raw);
  if (!core) return text;
  const code = core.match(TERMINAL_CODE);
  if (code) return `Terminal ${code[1].toUpperCase()}`;
  if (TERMINAL_WORD.test(core)) return /terminal$/i.test(core) ? core : `${core} Terminal`;
  return text;
}

// 480 -> "8h 00m", 130 -> "2h 10m", 65 -> "1h 05m", 55 -> "55m". Empty for anything that is not a
// positive whole number of minutes, so a missing duration takes no space (D-40-5).
export function formatDuration(minutes) {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) return '';
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function wallDay(iso) {
  const match = typeof iso === 'string' ? iso.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000;
}

// The calendar-day offset of an arrival from its departure, read from the two wall-clock strings
// as stored (each in its own place's zone, which is how a ticket prints it): "+1", "+2", "-1", or ''.
export function dayOffset(departIso, arriveIso) {
  const a = wallDay(departIso);
  const b = wallDay(arriveIso);
  if (a === null || b === null) return '';
  const diff = Math.round(b - a);
  if (diff === 0) return '';
  return diff > 0 ? `+${diff}` : `${diff}`;
}

// Minutes between two wall-clock strings read in the same place (an "other" booking's start and end).
export function wallMinutesBetween(startIso, endIso) {
  const parse = (iso) => {
    const m = typeof iso === 'string' ? iso.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/) : null;
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0)) / 60000;
  };
  const a = parse(startIso);
  const b = parse(endIso);
  if (a === null || b === null || b <= a) return null;
  return b - a;
}

// True when the stored string carries a clock time, so a date-only value is not shown as 00:00.
export function hasClockTime(iso) {
  return typeof iso === 'string' && /T\d{2}:\d{2}/.test(iso);
}

// The place name for a stored airport string: the text after the dash ("SIN - Singapore Changi"
// is "Singapore Changi"), else the city of a bare code ("LHR" is "London"), else the string itself.
export function airportPlaceName(stored) {
  const text = typeof stored === 'string' ? stored.trim() : '';
  if (!text) return '';
  const dash = text.match(/^[A-Z]{3}\s*[-\u2013]\s*(.+)$/);
  if (dash) return dash[1].trim();
  if (/^[A-Z]{3}$/.test(text)) return cityFromAirportString(text) || text;
  return text;
}

// The city for a stored airport or station string, for a headline or a layover ("DXB - Dubai" and
// "DXB" are both "Dubai"). A string with no city to read stands as itself.
// D-40-30 (Plan 40): a bare airport code reads as its city ("LHR" is "London"); no airport-name table is kept.
export function placeCity(stored) {
  const text = typeof stored === 'string' ? stored.trim() : '';
  if (!text) return '';
  return cityFromAirportString(text) || airportPlaceName(text);
}

// The flight designator a leg is known by: "EK 355", else its title.
export function legDesignator(booking) {
  const dj = booking?.detailsJson || {};
  if (dj.carrierCode && dj.flightNumber) return `${dj.carrierCode} ${dj.flightNumber}`;
  if (dj.trainNumber) return dj.trainNumber;
  return booking?.title || '';
}

// The resolved airline name: the booking mapper's, else what the booking stored (F-40-19, D-40-6).
export function resolvedAirlineName(booking) {
  const stored = booking?.detailsJson?.airlineName;
  return booking?.airlineName || (typeof stored === 'string' ? stored : '') || '';
}

// One cost line for the legs of a journey (Plan 40 W3): sum the legs' costs, and name the amount
// only when exactly one cost is logged across all of them.
export function mergeExpenseSummaries(summaries) {
  const present = summaries.filter(Boolean);
  const count = present.reduce((sum, s) => sum + (s.count || 0), 0);
  if (count === 1) {
    const holder = present.find((s) => s.count === 1);
    return { count, single: holder?.single };
  }
  return { count };
}

// A flight leg's airport code on one side: the lookup's own code when Lookup Flight ran, else read
// out of the stored string.
export function legIata(booking, side) {
  const payload = booking?.detailsJson?.providerPayload;
  const fromPayload = payload?.[side === 'origin' ? 'departure' : 'arrival']?.airport?.iata;
  return fromPayload || iataFromOriginString(side === 'origin' ? booking?.origin : booking?.destination);
}

function utcDateOf(iso) {
  const m = typeof iso === 'string' ? iso.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
}

// "24 Jan" from a stored wall-clock date, read as written (no zone shift).
export function formatDayMonth(iso) {
  const d = utcDateOf(iso);
  return d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '';
}

// "Sunday" from a stored wall-clock date, read as written.
export function formatWeekdayLong(iso) {
  const d = utcDateOf(iso);
  return d ? d.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }) : '';
}

// The airport code of a leg only when one is actually held: the lookup's own, else a leading
// three-letter code of the stored string. Unlike legIata it never invents one from a name.
export function heldAirportCode(booking, side) {
  const payload = booking?.detailsJson?.providerPayload;
  const fromPayload = payload?.[side === 'origin' ? 'departure' : 'arrival']?.airport?.iata;
  if (fromPayload) return fromPayload;
  const stored = side === 'origin' ? booking?.origin : booking?.destination;
  const match = typeof stored === 'string' ? stored.trim().match(/^([A-Z]{3})(?![A-Za-z])/) : null;
  return match ? match[1] : '';
}

// A train, bus or ferry leg's station on one side, as the cards print it (upper case).
export function stationName(leg, side) {
  const dj = leg.detailsJson || {};
  const name = side === 'origin' ? (dj.originStation || leg.origin) : (dj.destinationStation || leg.destination);
  return (name || '').trim().toUpperCase();
}

// The zone a leg side is read in: the stored one, else the airport's for a flight.
export function legZone(leg, side) {
  if (leg.type !== 'flight') return (side === 'origin' ? leg.originTz : leg.destinationTz) || null;
  const stored = side === 'origin' ? leg.originTz : leg.destinationTz;
  return stored || tzFromIata(legIata(leg, side)) || null;
}


// One leg's route line parts: "SIN 21:00 \u2192 DXB 01:00", its day offset and its two place codes.
export function legRoute(leg) {
  const flight = leg.type === 'flight';
  const from = flight ? legIata(leg, 'origin') : stationName(leg, 'origin');
  const to = flight ? legIata(leg, 'destination') : stationName(leg, 'destination');
  const dep = formatTime(leg.startDatetime, legZone(leg, 'origin'));
  const arr = formatTime(leg.endDatetime, legZone(leg, 'destination'));
  return {
    text: `${[from, dep].filter(Boolean).join(' ')} \u2192 ${[to, arr].filter(Boolean).join(' ')}`,
    offset: dayOffset(leg.startDatetime, leg.endDatetime),
    from,
    to,
  };
}
