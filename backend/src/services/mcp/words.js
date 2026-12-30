// D-45-5 (Plan 45): every sentence the MCP endpoint returns is written for a person. This is the vocabulary those sentences
// share: what a field, a booking and a reason code are called. The codes, ids, field names and ISO times stay in the
// structured result, which no function here touches. It imports no other MCP module, so any of them can use it.
import { BOOKING_DETAILS } from '../bookingDetails.js';
import { dayInWords, listInWords, momentInWords, timeInWords } from '../../utils/dateWords.js';

const TRANSPORT_TYPES = ['flight', 'train', 'bus', 'ferry'];
export const isTransport = (type) => TRANSPORT_TYPES.includes(type);

export const quote = (title) => `"${title ?? 'untitled'}"`;
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const bookingWord = (type) => (!type || type === 'other' ? 'booking' : type);

// Joins parts into sentences: each starts with a capital and ends with one full stop.
export function sentences(parts) {
  return parts.filter(Boolean)
    .map((part) => `${part[0].toUpperCase()}${part.slice(1)}${/[.!?]$/.test(part) ? '' : '.'}`)
    .join(' ');
}

const byType = (type, transport, hotel, other) => {
  if (isTransport(type)) return transport;
  return type === 'hotel' ? hotel : other;
};

// What a field is called: `noun` in "the arrival time was not given", `says` before a value ("arrives 12:05 pm").
function fieldWords(field, type) {
  const pairs = {
    title: ['title'],
    confirmationRef: ['reference'],
    bookingSource: ['provider'],
    startDatetime: byType(type, ['departure time', 'departs'], ['check-in'], ['start time', 'starts']),
    endDatetime: byType(type, ['arrival time', 'arrives'], ['check-out'], ['end time', 'ends']),
    origin: ['departure place', 'leaves from'],
    destination: byType(type, ['arrival place', 'goes to'], ['address'], ['place']),
    terminalOrStation: type === 'flight' ? ['departure terminal'] : ['terminal or station'],
    originTz: byType(type, ['departure time zone'], ['time zone it is reached from'], ['starting time zone']),
    destinationTz: byType(type, ['arrival time zone'], ['time zone'], ['time zone']),
    startDate: ['start date', 'starts'],
    endDate: ['end date', 'ends'],
    destinations: ['destinations'],
  };
  if (Object.hasOwn(pairs, field)) {
    const [noun, says = noun] = pairs[field];
    return { noun, says };
  }
  const key = field.replace(/^detailsJson\./, '');
  const label = BOOKING_DETAILS[key]?.label;
  const noun = label ? `${label[0].toLowerCase()}${label.slice(1)}` : `detail ${quote(key)}`;
  return { noun, says: noun };
}
export const fieldNoun = (field, type) => fieldWords(field, type).noun;

const WHOLE_MOMENT = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$/;
function valueInWords(value, options) {
  if (Array.isArray(value)) return listInWords(value);
  if (typeof value === 'string' && WHOLE_MOMENT.test(value)) return momentInWords(value, options);
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[\s,]/.test(text) ? quote(text) : text;
}

// D-45-1, D-45-2 (Plan 45): every change gives the new value, then the old one: "departs 10:40 am (was 9:10 am)".
export function describeChange({ field, from, to }, { type, knownYear } = {}) {
  if (field === 'showInItinerary') return to ? 'shown in the plan (was not)' : 'no longer shown in the plan';
  const { noun, says } = fieldWords(field, type);
  if (to === null || to === undefined) return `${noun} removed (was ${valueInWords(from, { knownYear })})`;
  if (from === null || from === undefined) return `${says} ${valueInWords(to, { knownYear })} (not set before)`;
  // On the same day only the time has changed, so only the time is said.
  const sameDay = ['startDatetime', 'endDatetime'].includes(field) && dayInWords(from) === dayInWords(to);
  if (sameDay && timeInWords(from) && timeInWords(to)) return `${says} ${timeInWords(to)} (was ${timeInWords(from)})`;
  return `${says} ${valueInWords(to, { knownYear })} (was ${valueInWords(from, { knownYear })})`;
}

// The two ends of a transport booking, and nothing for any other: only a journey has two time zones.
const zoneEnd = (field, type) => (isTransport(type) ? (field === 'originTz' ? 'departure' : 'arrival') : null);

export function timezoneUnknownMessage(field, type) {
  const end = zoneEnd(field, type);
  return `No time zone was given${end ? ` for the ${end}` : ''}, so the time is saved exactly as printed.`;
}

// One sentence for every missing time zone of a draft: a two-leg journey raises four.
export function describeUnknownTimezones(issues, bookings) {
  const several = bookings.length > 1;
  const suggested = [];
  const missing = new Map();
  for (const issue of issues) {
    const booking = bookings[issue.bookingIndex];
    const end = zoneEnd(issue.field, booking?.type);
    missing.set(issue.bookingIndex, [...(missing.get(issue.bookingIndex) ?? []), end]);
    const about = [several ? bookingName(booking, issue.bookingIndex) : null, end].filter(Boolean).join(' ');
    if (issue.suggestion) suggested.push(`${issue.suggestion}${about ? ` for ${about}` : ''}`);
  }
  const where = [...missing].map(([index, ends]) => {
    const end = ends.length === 1 ? ends[0] : null;
    if (!several) return end ? `the ${end}` : null;
    return `${bookingName(bookings[index], index)}${end ? ` (${end})` : ''}`;
  }).filter(Boolean);
  return `No time zone was given${where.length ? ` for ${listInWords(where)}` : ''}, so times are saved exactly as printed${suggested.length ? ` (suggested: ${suggested.join(', ')})` : ''}.`;
}

export const bookingName = (booking, index) => (booking?.title ? quote(booking.title) : `Booking ${index + 1}`);

export function detailsNotShownMessage(keys) {
  return `The ${keys.length === 1 ? 'detail' : 'details'} ${listInWords(keys.map(quote))} ${keys.length === 1 ? 'is' : 'are'} saved but not shown in the app.`;
}

export const SIMILAR_BOOKING_MESSAGE = 'A similar booking (same type, day and route) is already on this trip.';

export function endsBeforeStartMessage(type, start, end) {
  const [ends, starts] = isTransport(type) ? ['arrive', 'departs'] : ['end', 'starts'];
  return `The booking would ${ends} (${momentInWords(end)}) before it ${starts} (${momentInWords(start)}).`;
}

export function outsideTripDatesMessage(start, side, range) {
  return `${dayInWords(start)} is ${side === 'before' ? `before the trip's first day, ${dayInWords(range.startDate)}` : `after the trip's last day, ${dayInWords(range.endDate)}`}.`;
}

const COUNT_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
// `groups` holds, per shared reference, the bookings under it.
export function sharedReferenceMessage(groups) {
  return sentences(groups.map((group) => {
    const count = COUNT_WORDS[group.length] ?? String(group.length);
    const what = isTransport(group[0].type) ? 'legs' : `${group[0].type === 'other' ? '' : `${group[0].type} `}bookings`;
    return `${count} ${what} under ${groups.length === 1 ? 'one reference' : `reference ${group[0].confirmationRef}`}`;
  }));
}

const DOCUMENT_REASONS = {
  too_large: 'the file is larger than Trippy accepts',
  attachment_limit: 'the booking already holds as many documents as it can',
  unsupported_media_type: 'Trippy does not take that kind of file',
  invalid_size: 'the size given for the file is not valid',
  invalid_sha256: 'the checksum given for the file is not valid',
  not_found: 'the booking no longer exists',
  ticket_not_found: 'the upload link no longer exists',
  ticket_expired: 'the upload link expired before the file was sent',
};
export const documentReason = (code) => DOCUMENT_REASONS[code] ?? 'Trippy could not accept the file';

// A draft that can no longer be applied. States what happened, never what to do about it (D-29-4).
export function describeClosedDraft({ status, statusReason }) {
  if (status === 'expired') return 'This draft expired before it was applied, so nothing in the trip was changed.';
  if (status === 'stale') return 'What this draft covers changed after it was prepared, so it was not applied.';
  if (status === 'rejected') return 'This draft was rejected, so nothing in the trip was changed.';
  return sentences([`This draft could not be applied${statusReason ? `: ${statusReason}` : ''}`]);
}

// Put in front of the preview a repeated prepare call gets back, when that draft is no longer waiting: the preview alone reads as if it were.
export function describeRepeat(draft, summary) {
  if (draft.status === 'pending') return summary;
  const state = draft.status === 'applied' ? 'This draft was already applied, and nothing was written again.' : describeClosedDraft(draft);
  return `${state} What it asked for: ${summary}`;
}

export function describeTimeLeft(expiresAt, now = Date.now()) {
  const minutes = Math.floor((Date.parse(expiresAt) - now) / 60_000);
  return minutes < 1 ? 'less than a minute' : plural(minutes, 'minute');
}
