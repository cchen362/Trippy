// Plan 28 W2.3: deterministic, no-network* validation for an MCP booking draft.
// (*resolvePlace is called with allowNetwork:false for the timezone-suggestion
// path only — that is a cache read, never a fetch; see suggestTimezoneForField.)
//
// This is the single place `prepare_draft` and `apply_draft` share for turning
// raw BookingInput objects into NormalizedBooking rows plus an Issue list —
// apply.js re-runs this exact function before writing anything, so the two
// call sites can never drift.
import { getDb } from '../../db/database.js';
import { assertTripAccess, daysAfter, eachDate } from '../trips.js';
import { defaultShowInItinerary } from '../bookings.js';
import {
  BOOKING_TYPES,
  normalizeDatetime,
  normalizeTz,
  findDuplicateConfirmationRef,
  bookingDatePosition,
} from '../importer.js';
import { normalizeFlightDetails } from '../lookups.js';
import { BOOKING_DETAILS, unlistedDetailKeys } from '../bookingDetails.js';
import { isRealDate } from '../../utils/wallClock.js';
import { dayInWords, dayRangeInWords, daysInWords, listInWords, sharedYear, spanInWords } from '../../utils/dateWords.js';
import { TYPE_REQUIRED_FIELDS, sameFold, suggestTimezoneForField } from './bookingRules.js';
import { validateBookingChange } from './bookingChange.js';
import { normalizeDestinations, readTripChange, settleDroppedStops } from './tripChange.js';
import { sourceFile, uploadRefusal } from './uploads.js';
import {
  SIMILAR_BOOKING_MESSAGE, bookingName, bookingWord, describeChange, describeUnknownTimezones, detailsNotShownMessage, documentReason,
  endsBeforeStartMessage, isTransport, outsideTripDatesMessage, plural, quote, sentences, sharedReferenceMessage, timezoneUnknownMessage,
} from './words.js';

export const SOURCE_KINDS = ['screenshot', 'pdf', 'email_text', 'manual'];
const SHA256_HEX = /^[0-9a-f]{64}$/i;

// D-29-3: a null detail is "absent". D-40-5: a named detail that is empty or only whitespace is never
// stored. Both are dropped before anything reads detailsJson; every other key is kept as sent (D-40-9).
function cleanDetailsJson(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const cleaned = {};
  for (const [key, detail] of Object.entries(value)) {
    if (detail === null || detail === undefined) continue;
    if (Object.hasOwn(BOOKING_DETAILS, key) && typeof detail === 'string' && detail.trim() === '') continue;
    cleaned[key] = detail;
  }
  return cleaned;
}

function validateSourceShape(source, issues, bookingsLength) {
  if (!source || typeof source !== 'object' || !SOURCE_KINDS.includes(source.kind)) {
    issues.push({
      severity: 'blocker',
      code: 'missing_required_field',
      field: 'source.kind',
      message: `source.kind must be one of ${SOURCE_KINDS.join(', ')}.`,
    });
    return null;
  }

  // W3.4: which of the draft's N bookings the document belongs to. Defaults to 0
  // (the common single-booking case) so older callers need not supply it.
  let sourceBookingIndex = 0;
  // D-29-3: null is "absent" (source.sourceBookingIndex is optional in the schema),
  // exactly like every other optional field below — a null here defaults to 0
  // instead of becoming a blocker.
  if (source.sourceBookingIndex !== undefined && source.sourceBookingIndex !== null) {
    const n = source.sourceBookingIndex;
    if (!Number.isInteger(n) || n < 0 || (Number.isInteger(bookingsLength) && n >= bookingsLength)) {
      issues.push({
        severity: 'blocker',
        code: 'missing_required_field',
        field: 'source.sourceBookingIndex',
        message: 'source.sourceBookingIndex must be an integer index into bookings.',
      });
    } else {
      sourceBookingIndex = n;
    }
  }

  // W3.4: sha256 is the ticket's expected hash — never any raw content. A malformed
  // hex string is refused outright rather than silently dropped.
  let sha256 = null;
  if (source.sha256 !== undefined && source.sha256 !== null) {
    if (typeof source.sha256 !== 'string' || !SHA256_HEX.test(source.sha256)) {
      issues.push({
        severity: 'blocker',
        code: 'missing_required_field',
        field: 'source.sha256',
        message: 'source.sha256 must be a 64-character hex SHA-256 when supplied.',
      });
    } else {
      sha256 = source.sha256.toLowerCase();
    }
  }

  // Store exactly these fields — never email text or any other raw content (W3).
  return {
    kind: source.kind,
    sha256,
    mediaType: source.mediaType ?? null,
    sizeBytes: source.sizeBytes ?? null,
    sourceBookingIndex,
  };
}

async function validateOneBooking(booking, index, { tripRow, range, existingBookingRows, dayDates, targetResolved, hasDocument }) {
  const issues = [];

  if (!booking || typeof booking !== 'object') {
    issues.push({
      severity: 'blocker', code: 'missing_required_field', bookingIndex: index, field: 'type',
      message: 'A booking object is required.',
    });
    return { normalized: null, issues, plannedEffect: null };
  }

  // D-28-9: `cost` is never accepted on a booking prepared over MCP — the app's
  // expense flow (with its own validation/currency resolution) is the only
  // supported way to attach a cost, so a `cost` key here is refused outright
  // rather than silently dropped or partially re-validated.
  if (Object.prototype.hasOwnProperty.call(booking, 'cost')) {
    issues.push({
      severity: 'blocker', code: 'cost_not_accepted', bookingIndex: index, field: 'cost',
      message: 'cost is not accepted on a booking here; costs are added in the app.',
    });
  }

  const type = booking.type;
  if (!BOOKING_TYPES.includes(type)) {
    issues.push({
      severity: 'blocker', code: 'missing_required_field', bookingIndex: index, field: 'type',
      message: `type must be one of ${BOOKING_TYPES.join(', ')}.`,
    });
  }

  const requiredFields = TYPE_REQUIRED_FIELDS[type] || TYPE_REQUIRED_FIELDS.other;
  for (const field of requiredFields) {
    let value = booking[field];
    if (typeof value === 'string') value = value.trim();
    if (value === undefined || value === null || value === '') {
      issues.push({
        severity: 'blocker', code: 'missing_required_field', bookingIndex: index, field,
        message: `${field} is required for ${!type || type === 'other' ? 'this booking' : `a ${type}`}.`,
      });
    }
  }

  let startDatetime = null;
  if (booking.startDatetime !== undefined && booking.startDatetime !== null && booking.startDatetime !== '') {
    startDatetime = normalizeDatetime(booking.startDatetime);
    if (!startDatetime) {
      issues.push({
        severity: 'blocker', code: 'invalid_datetime', bookingIndex: index, field: 'startDatetime',
        message: 'startDatetime could not be parsed.',
      });
    }
  }

  let endDatetime = null;
  if (booking.endDatetime !== undefined && booking.endDatetime !== null && booking.endDatetime !== '') {
    endDatetime = normalizeDatetime(booking.endDatetime);
    if (!endDatetime) {
      issues.push({
        severity: 'blocker', code: 'invalid_datetime', bookingIndex: index, field: 'endDatetime',
        message: 'endDatetime could not be parsed.',
      });
    }
  }

  if (startDatetime && endDatetime && endDatetime < startDatetime) {
    issues.push({
      severity: 'blocker', code: 'end_before_start', bookingIndex: index,
      message: endsBeforeStartMessage(type, startDatetime, endDatetime),
    });
  }

  const originTzProvided = booking.originTz !== undefined && booking.originTz !== null && booking.originTz !== '';
  let originTz = null;
  if (originTzProvided) {
    originTz = normalizeTz(booking.originTz);
    if (!originTz) {
      issues.push({
        severity: 'blocker', code: 'invalid_timezone', bookingIndex: index, field: 'originTz',
        message: 'originTz is not a recognized IANA time zone.',
      });
    }
  }

  const destinationTzProvided = booking.destinationTz !== undefined && booking.destinationTz !== null && booking.destinationTz !== '';
  let destinationTz = null;
  if (destinationTzProvided) {
    destinationTz = normalizeTz(booking.destinationTz);
    if (!destinationTz) {
      issues.push({
        severity: 'blocker', code: 'invalid_timezone', bookingIndex: index, field: 'destinationTz',
        message: 'destinationTz is not a recognized IANA time zone.',
      });
    }
  }

  const rawDetailsJson = cleanDetailsJson(booking.detailsJson);
  const detailsJson = type === 'flight' ? normalizeFlightDetails(rawDetailsJson, { title: booking.title }) : rawDetailsJson;

  // D-40-9: a detail key that is neither shown for this type nor Trippy's own is stored as sent. The
  // preview states that as a fact, once per booking; it never blocks and a sparse booking raises nothing (D-40-5).
  const unlistedKeys = type ? unlistedDetailKeys(type, detailsJson) : [];
  if (unlistedKeys.length) {
    issues.push({
      severity: 'info', code: 'details_not_shown', bookingIndex: index, keys: unlistedKeys, inSummary: true,
      message: detailsNotShownMessage(unlistedKeys),
    });
  }

  // D-28-10: tz omitted (not "invalid" — that's handled above) is informational only.
  const tzGapsToCheck = [];
  if (['flight', 'train', 'bus', 'ferry'].includes(type)) {
    if (!originTzProvided) tzGapsToCheck.push({ field: 'originTz', locationValue: booking.origin });
    if (!destinationTzProvided) tzGapsToCheck.push({ field: 'destinationTz', locationValue: booking.destination });
  } else if (type === 'hotel') {
    if (!destinationTzProvided) tzGapsToCheck.push({ field: 'destinationTz', locationValue: booking.destination });
  }
  for (const gap of tzGapsToCheck) {
    const suggestion = await suggestTimezoneForField(detailsJson, gap.locationValue);
    issues.push({
      severity: 'info',
      code: 'timezone_unknown',
      bookingIndex: index,
      field: gap.field,
      message: timezoneUnknownMessage(gap.field, type),
      ...(suggestion ? { suggestion } : {}),
    });
  }

  let existingDuplicate = null;
  if (tripRow) {
    // The dates the trip will have once this draft is applied; null while the draft's own dates are unusable.
    const position = range ? bookingDatePosition({ start_date: range.startDate, end_date: range.endDate }, { startDatetime }) : null;
    if (position) {
      issues.push({
        severity: 'blocker', code: 'outside_trip_dates', bookingIndex: index,
        message: outsideTripDatesMessage(startDatetime, position.side, range),
      });
    }

    existingDuplicate = findDuplicateConfirmationRef(existingBookingRows, {
      type, confirmationRef: booking.confirmationRef ?? null,
    });
    if (existingDuplicate) {
      issues.push({
        severity: 'warning', code: 'duplicate_confirmation_ref', bookingIndex: index,
        existingBookingId: existingDuplicate.id,
        message: 'A booking with the same reference is already on this trip.',
      });
    }

    if (startDatetime) {
      const startDate = startDatetime.slice(0, 10);
      const probableMatch = existingBookingRows.find((eb) => {
        if (existingDuplicate && eb.id === existingDuplicate.id) return false;
        if (eb.type !== type) return false;
        if (!eb.start_datetime || eb.start_datetime.slice(0, 10) !== startDate) return false;
        return sameFold(eb.origin, booking.origin ?? null) && sameFold(eb.destination, booking.destination ?? null);
      });
      if (probableMatch) {
        issues.push({
          severity: 'warning', code: 'probable_duplicate', bookingIndex: index,
          existingBookingId: probableMatch.id,
          message: SIMILAR_BOOKING_MESSAGE,
        });
      }
    }
  }

  // The same rule writeBookingRow applies at insert time, so the preview and the
  // written row can never disagree about whether a stop is due.
  // D-29-3: a null showInItinerary is "absent" — it must reach defaultShowInItinerary
  // as undefined so the per-type default applies, not as a falsy "explicitly hidden".
  const showInItinerary = Boolean(defaultShowInItinerary({
    type, startDatetime, destination: booking.destination ?? null, showInItinerary: booking.showInItinerary ?? undefined,
  }));

  let plannedEffect = null;
  if (targetResolved && startDatetime) {
    const startDate = startDatetime.slice(0, 10);
    if (!showInItinerary) {
      plannedEffect = { bookingIndex: index, stop: { willCreate: false, date: startDate, reason: 'not_shown_in_itinerary' } };
    } else if (!dayDates.has(startDate)) {
      issues.push({
        severity: 'info', code: 'no_day_for_date', bookingIndex: index,
        message: `The trip has no day for ${dayInWords(startDate)}.`,
      });
      plannedEffect = { bookingIndex: index, stop: { willCreate: false, date: startDate, reason: 'no_day_for_date' } };
    } else {
      plannedEffect = { bookingIndex: index, stop: { willCreate: true, date: startDate } };
    }
  }

  // D-39-14: an info note, never a blocker, for an `other` booking that carries no reservation detail.
  const hasText = (value) => typeof value === 'string' && value.trim() !== '';
  if (type === 'other' && !hasText(booking.confirmationRef) && !hasText(booking.bookingSource) && !hasDocument) {
    issues.push({
      severity: 'info', code: 'other_without_reservation', bookingIndex: index, inSummary: true,
      message: 'This booking has no reference, provider or document. Trippy keeps places to visit as itinerary stops, and bookings hold reservations.',
    });
  }

  const normalized = {
    type: type ?? null,
    title: typeof booking.title === 'string' ? booking.title.trim() : (booking.title ?? null),
    confirmationRef: booking.confirmationRef ?? null,
    bookingSource: booking.bookingSource ?? null,
    startDatetime,
    endDatetime,
    origin: booking.origin ?? null,
    destination: booking.destination ?? null,
    terminalOrStation: booking.terminalOrStation ?? null,
    originTz,
    destinationTz,
    detailsJson,
    showInItinerary,
  };

  return { normalized, issues, plannedEffect };
}

// D-28-5: the client supplies title/dates/destinations; Trippy validates and NEVER
// infers a date range from a booking — an omitted date is new_trip_invalid, not a guess.
function validateNewTrip(newTrip, issues) {
  if (!newTrip || typeof newTrip !== 'object') {
    issues.push({ severity: 'blocker', code: 'new_trip_invalid', field: 'newTrip', message: 'newTrip is required.' });
    return null;
  }

  const title = typeof newTrip.title === 'string' ? newTrip.title.trim() : '';
  if (!title) {
    issues.push({ severity: 'blocker', code: 'new_trip_invalid', field: 'newTrip.title', message: 'newTrip.title is required.' });
  }

  const startDate = newTrip.startDate;
  const startValid = isRealDate(startDate);
  if (!startValid) {
    issues.push({ severity: 'blocker', code: 'new_trip_invalid', field: 'newTrip.startDate', message: 'newTrip.startDate must be an ISO date (YYYY-MM-DD).' });
  }

  const endDate = newTrip.endDate;
  const endValid = isRealDate(endDate);
  if (!endValid) {
    issues.push({ severity: 'blocker', code: 'new_trip_invalid', field: 'newTrip.endDate', message: 'newTrip.endDate must be an ISO date (YYYY-MM-DD).' });
  }

  if (startValid && endValid && endDate < startDate) {
    issues.push({ severity: 'blocker', code: 'new_trip_invalid', field: 'newTrip.endDate', message: 'newTrip.endDate must be on or after newTrip.startDate.' });
  }

  const validDestinations = normalizeDestinations(newTrip.destinations);
  if (validDestinations.length === 0) {
    issues.push({ severity: 'blocker', code: 'new_trip_invalid', field: 'newTrip.destinations', message: 'newTrip.destinations must include at least one entry with a city.' });
  }

  if (!title || !startValid || !endValid || (startValid && endValid && endDate < startDate) || validDestinations.length === 0) {
    return null;
  }

  return { title, startDate, endDate, destinations: validDestinations };
}

// D-45-1 (Plan 45): an entry with a bookingId changes that booking; any other entry is a new one.
const isChange = (entry) => Boolean(entry) && typeof entry === 'object' && entry.bookingId !== undefined && entry.bookingId !== null;

// D-45-2 (Plan 45): `bookings` may be empty when the target creates or changes a trip. Only a new booking has to say where it
// came from: a trip edit, or a change the traveller just asked for, has no document behind it, and a source left out is
// then read as "manual".
export async function validateBookingDraft({ userId, target, bookings: rawBookings, source }) {
  const issues = [];
  const bookings = Array.isArray(rawBookings) ? rawBookings : [];
  let tripRow = null;
  let normalizedNewTrip = null;
  let tripChange = null;

  if (!target || typeof target !== 'object') {
    issues.push({ severity: 'blocker', code: 'missing_required_field', field: 'target', message: 'target is required.' });
  } else if (target.newTrip) {
    normalizedNewTrip = validateNewTrip(target.newTrip, issues);
    if (target.changes) {
      issues.push({ severity: 'blocker', code: 'trip_change_invalid', field: 'target.changes', message: 'target.changes edits an existing trip and cannot be combined with newTrip.' });
    }
  } else if (target.tripId) {
    try {
      // D-28-7: the only membership check on this path — never a raw query.
      tripRow = assertTripAccess(userId, target.tripId);
    } catch (error) {
      if (error.status === 404) {
        throw Object.assign(new Error('Trip not found'), { code: 'not_found', status: 404 });
      }
      throw error;
    }
    tripChange = readTripChange({ userId, tripRow, raw: target.changes, issues });
  } else {
    issues.push({ severity: 'blocker', code: 'missing_required_field', field: 'target', message: 'target must include tripId or newTrip.' });
  }

  const sourceOptional = bookings.every(isChange) && (source === undefined || source === null);
  const normalizedSource = sourceOptional ? { kind: 'manual' } : validateSourceShape(source, issues, bookings.length || undefined);
  if (bookings.length === 0 && normalizedSource?.sha256) {
    issues.push({
      severity: 'info', code: 'source_without_booking', field: 'source', inSummary: true,
      message: 'A document is stored with a booking; this draft holds no booking, so the document is not stored.',
    });
  }

  let existingBookingRows = [];
  let dayDates = new Set();
  if (tripRow) {
    const db = getDb();
    existingBookingRows = db.prepare(`
      SELECT id, type, confirmation_ref, start_datetime, origin, destination
      FROM bookings WHERE trip_id = ?
    `).all(tripRow.id);
    const days = daysAfter(tripRow, tripChange.range ?? { startDate: tripRow.start_date, endDate: tripRow.end_date });
    dayDates = new Set([...days.kept.map((day) => day.date), ...days.added]);

    // source_already_attached: only meaningful once a real trip and its attachments
    // exist — a newTrip target has no bookings/attachments to collide with yet.
    if (normalizedSource?.sha256) {
      const existingAttachment = db.prepare(`
        SELECT ba.id, ba.booking_id
        FROM booking_attachments ba
        JOIN bookings b ON b.id = ba.booking_id
        WHERE b.trip_id = ? AND ba.content_hash = ?
      `).get(tripRow.id, normalizedSource.sha256);
      if (existingAttachment) {
        issues.push({
          severity: 'warning', code: 'source_already_attached',
          existingBookingId: existingAttachment.booking_id,
          attachmentId: existingAttachment.id,
          message: 'A document with this content is already attached to a booking on this trip.',
        });
      }
    }
  } else if (normalizedNewTrip) {
    dayDates = new Set(eachDate(normalizedNewTrip.startDate, normalizedNewTrip.endDate));
  }

  const changesTrip = Boolean(tripChange) && Object.keys(tripChange.changes).length > 0;
  const sendsTripChange = Boolean(tripRow) && target.changes !== undefined && target.changes !== null;
  if (bookings.length === 0 && !target?.newTrip && !changesTrip) {
    issues.push(sendsTripChange
      ? { severity: 'blocker', code: 'nothing_to_apply', field: 'target.changes', message: 'The draft holds no booking and changes nothing about the trip.' }
      : { severity: 'blocker', code: 'missing_required_field', field: 'bookings', message: 'At least one booking is required.' });
  }

  const normalizedBookings = [];
  const plannedEffects = [];
  // "A target resolved" gates plannedEffects/no_day_for_date — either an existing
  // trip (tripRow) or a validated newTrip, so a newTrip draft gets the same
  // "will a stop be created" preview an existing-trip draft gets.
  const targetResolved = Boolean(tripRow || normalizedNewTrip);

  // Changes are judged first, so a new booking in the same draft is compared with the trip's bookings as the draft
  // leaves them.
  const hasDocument = (index) => Boolean(normalizedSource?.sha256) && normalizedSource.sourceBookingIndex === index;
  const changeResults = new Map();
  const bookingEffects = new Map();
  for (let i = 0; i < bookings.length; i += 1) {
    if (!isChange(bookings[i])) continue;
    const { bookingId } = bookings[i];
    const result = await validateBookingChange(bookings[i], i, {
      tripRow,
      range: tripChange?.range ?? null,
      heldDates: dayDates,
      otherRows: existingBookingRows.filter((row) => row.id !== bookingId),
      hasDocument: hasDocument(i),
    });
    if (bookingEffects.has(bookingId)) {
      result.issues.push({ severity: 'blocker', code: 'duplicate_booking_change', bookingIndex: i, field: 'bookingId', message: 'Another entry of this draft already changes this booking.' });
    } else if (result.next) {
      bookingEffects.set(bookingId, result.plannedEffect.stop);
      existingBookingRows = existingBookingRows.map((row) => (row.id === bookingId ? result.next : row));
    }
    changeResults.set(i, result);
  }

  if (bookings.length > 0) {
    // W3.2 retires the W2-only multi_booking_not_available blocker: the write path
    // now inserts every booking in one transaction, so N > 1 is allowed outright.
    // multi_leg_detected still fires as the informational signal, once per draft, when ≥ 2 bookings
    // share type and case-insensitive confirmationRef.
    const byReference = new Map();
    for (const booking of bookings) {
      if (isChange(booking) || !booking?.type || !booking.confirmationRef) continue;
      const key = JSON.stringify([booking.type, booking.confirmationRef.toLowerCase()]);
      byReference.set(key, [...(byReference.get(key) ?? []), booking]);
    }
    const shared = [...byReference.values()].filter((group) => group.length > 1);
    if (shared.length > 0) issues.push({ severity: 'info', code: 'multi_leg_detected', message: sharedReferenceMessage(shared) });

    for (let i = 0; i < bookings.length; i += 1) {
      const result = changeResults.get(i) ?? await validateOneBooking(bookings[i], i, {
        tripRow, range: tripChange?.range ?? null, existingBookingRows, dayDates, targetResolved, hasDocument: hasDocument(i),
      });
      issues.push(...result.issues);
      normalizedBookings.push(result.normalized);
      if (result.plannedEffect) plannedEffects.push(result.plannedEffect);
    }
  }

  // D-45-8 (Plan 45): every stop on a day the new dates drop is settled here, by an operation or by its booking's change.
  let droppedStops = null;
  if (tripRow && tripChange.range) {
    const settled = settleDroppedStops({ tripRow, range: tripChange.range, stops: target.changes?.stops, bookingEffects, issues });
    if (settled.operations.length > 0) tripChange.changes.stops = settled.operations;
    if (changesTrip) {
      plannedEffects.push({
        trip: {
          changes: tripChange.effects,
          addedDates: settled.addedDates,
          droppedDays: settled.droppedDays,
        },
      });
    }
    if (settled.unanswered) {
      droppedStops = { startDate: tripChange.range.startDate, endDate: tripChange.range.endDate, droppedDays: settled.droppedDays, keptDays: settled.keptDays, addedDates: settled.addedDates };
    }
  }

  const applyAllowed = issues.every((issue) => issue.severity !== 'blocker');
  let normalizedTarget = target;
  if (normalizedNewTrip) normalizedTarget = { newTrip: normalizedNewTrip };
  else if (tripRow) normalizedTarget = { tripId: tripRow.id, ...(sendsTripChange ? { changes: tripChange.changes } : {}) };

  return {
    target: normalizedTarget,
    tripRow,
    newTrip: normalizedNewTrip,
    bookings: normalizedBookings,
    issues,
    plannedEffects,
    applyAllowed,
    droppedStops,
    source: normalizedSource,
  };
}

// A stored change is judged again at apply from exactly what the client sent (`sent`); a stored new booking is its
// own input.
export function storedBookingsAsInput(bookings) {
  return bookings.map((entry) => (entry?.bookingId ? { bookingId: entry.bookingId, ...entry.sent } : entry));
}

// D-29-2, D-45-5 (Plan 45): a summary names every issue in its own words: what blocks the draft first, then the warnings, then
// the notes, each group in the order it was found. The code, the field and the severity are in the structured result
// only. With several bookings in a draft an issue about one of them starts with that booking's name. Shared by every
// prepare tool, so issue wording cannot drift between them.
const ISSUE_LEADS = { blocker: ['This cannot be applied: '], warning: ['Warning: ', 'Warnings: '], info: [''] };

function describeIssue(issue, bookings) {
  const about = bookings.length > 1 && Number.isInteger(issue.bookingIndex) ? `${bookingName(bookings[issue.bookingIndex], issue.bookingIndex)}: ` : '';
  return sentences([`${about}${issue.message}`]);
}

export function summarizeIssues(issues, bookings = []) {
  const parts = [];
  for (const [severity, [one, many = one]] of Object.entries(ISSUE_LEADS)) {
    const group = issues.filter((issue) => issue.severity === severity && issue.code !== 'timezone_unknown');
    // A refused apply holds a blocker both as stored and as found again; a person is told once.
    const said = [...new Set(group.map((issue) => describeIssue(issue, bookings)))];
    if (said.length) parts.push(`${said.length === 1 ? one : many}${said.join(' ')}`);
  }
  // A journey of two legs lacks four time zones, which is one thing to tell a person.
  const zones = issues.filter((issue) => issue.code === 'timezone_unknown');
  if (zones.length) parts.push(describeUnknownTimezones(zones, bookings));
  return parts;
}

function describeStopEffect(stop, knownYear) {
  const day = (date) => dayInWords(date, { knownYear });
  if (stop.action === 'created') return `it goes in the plan on ${day(stop.date)}`;
  if (stop.action === 'moved') return `it moves in the plan from ${day(stop.fromDate)} to ${day(stop.date)}`;
  if (stop.action === 'removed') {
    return stop.reason === 'no_day_for_date'
      ? `it comes off the plan, because the trip has no day for ${dayInWords(stop.date)}`
      : `it comes off the plan on ${day(stop.fromDate)} and stays with the bookings`;
  }
  return null;
}

function describeTripEffect({ changes, addedDates, droppedDays }, title, knownYear) {
  const parts = [`changes the trip ${quote(title)}: ${changes.map((change) => describeChange(change)).join(', ')}`];
  if (addedDates.length) parts.push(`adds ${addedDates.length === 1 ? '' : `${addedDates.length} days, `}${daysInWords(addedDates, { knownYear })}`);
  for (const day of droppedDays.filter(({ stops }) => stops.length > 0)) {
    const stops = day.stops.filter((stop) => stop.answer).map((stop) => (stop.answer.action === 'moved'
      ? `${quote(stop.title)} moves to ${dayInWords(stop.answer.toDate, { knownYear })}`
      : `${quote(stop.title)} ${stop.bookingLinked ? 'comes off the plan' : 'is removed'}`));
    parts.push(`${dayInWords(day.date, { knownYear })} is dropped${stops.length ? `: ${stops.join(', ')}` : ''}`);
  }
  const empty = droppedDays.filter(({ stops }) => stops.length === 0).map((day) => day.date);
  if (empty.length) parts.push(`${daysInWords(empty, { knownYear })} ${empty.length === 1 ? 'is' : 'are'} dropped, with nothing planned on ${empty.length === 1 ? 'it' : 'them'}`);
  return parts;
}

function describeNewBooking(booking, knownYear) {
  const route = isTransport(booking.type) && booking.origin && booking.destination ? ` from ${booking.origin} to ${booking.destination}` : '';
  const when = booking.startDatetime ? spanInWords(booking.startDatetime, booking.endDatetime, { knownYear }) : 'no date';
  return `${booking.type && booking.type !== 'other' ? `${booking.type} ` : ''}${quote(booking.title || 'Untitled')}${route}, ${when}`;
}

// Which new bookings get a row in the day plan. Why one gets none is its own issue, or was asked for.
function describePlannedRows(effects, bookings) {
  if (effects.length === 0) return null;
  if (effects.length === 1) return `it will ${effects[0].stop.willCreate ? '' : 'not '}show in the plan`;
  const names = (shows) => effects.filter((effect) => effect.stop.willCreate === shows).map((effect) => bookingName(bookings[effect.bookingIndex], effect.bookingIndex));
  const [shown, hidden] = [names(true), names(false)];
  const all = effects.length === 2 ? 'both' : `all ${effects.length}`;
  if (hidden.length === 0) return `${all} will show in the plan`;
  if (shown.length === 0) return `none of the ${effects.length} will show in the plan`;
  return `${listInWords(shown)} will show in the plan, and ${listInWords(hidden)} will not`;
}

// F-45-7 (Plan 45): a draft that carries a document says what becomes of it, by the same rules the upload is held to.
function describeDocument(source, bookings) {
  const file = sourceFile(source);
  const index = source?.sourceBookingIndex ?? 0;
  const booking = bookings[index];
  if (!file || !booking) return null;
  const refusal = uploadRefusal({ bookingId: booking.bookingId ?? null, ...file });
  const what = `the ${source.kind === 'pdf' ? 'PDF' : 'screenshot'} will`;
  return refusal ? `${what} not be attached, because ${documentReason(refusal.code)}` : `${what} be attached to ${bookingName(booking, index)}`;
}

// `tripRow` is null for a draft that creates its trip.
export function summarizeDraft({ target, bookings, issues, plannedEffects, source, tripTitle, tripRow }) {
  const tripPart = tripTitle ? ` for ${quote(tripTitle)}` : '';
  const adds = bookings.filter((entry) => entry && !entry.bookingId);
  const changes = plannedEffects.filter((effect) => effect.changes);
  const newTrip = target?.newTrip?.title ? target.newTrip : null;
  // A trip's own dates always carry their year; inside a trip of one year the rest need not repeat it.
  const knownYear = newTrip
    ? sharedYear(newTrip.startDate, newTrip.endDate)
    : sharedYear(...[tripRow?.start_date, tripRow?.end_date, target?.changes?.startDate, target?.changes?.endDate].filter(Boolean));
  const parts = [];

  if (newTrip) {
    const cities = (newTrip.destinations ?? []).map((d) => d?.city).filter(Boolean);
    parts.push(`creates the trip ${quote(newTrip.title)}, ${dayRangeInWords(newTrip.startDate, newTrip.endDate)}, in ${listInWords(cities)}`);
  }
  const tripEffect = plannedEffects.find((effect) => effect.trip)?.trip;
  if (tripEffect) parts.push(...describeTripEffect(tripEffect, tripTitle, knownYear));

  if (adds.length > 0) {
    parts.push(`${plural(adds.length, 'booking')}${tripPart}: ${adds.map((booking) => describeNewBooking(booking, knownYear)).join('; ')}`);
  }
  parts.push(describePlannedRows(plannedEffects.filter((effect) => effect.stop && !effect.changes), bookings));
  for (const effect of changes) {
    const booking = bookings[effect.bookingIndex];
    const changed = (field) => effect.changes.some((change) => change.field === field);
    const stopPart = describeStopEffect(effect.stop, knownYear);
    // The day the booking is known by, unless the change itself gives it.
    const date = booking.startDatetime && !changed('startDatetime') ? ` on ${dayInWords(booking.startDatetime, { knownYear })}` : '';
    const details = [
      ...effect.changes.filter((change) => change.field !== 'showInItinerary' || !stopPart)
        .map((change) => describeChange(change, { type: booking.type, knownYear })),
      stopPart,
    ].filter(Boolean);
    parts.push(`changes ${bookingWord(booking.type)} ${quote(booking.title)}${date}${tripPart}${details.length ? `: ${details.join(', ')}` : ''}`);
  }
  if (!parts.some(Boolean)) parts.push(`nothing to apply${tripPart}`);
  parts.push(describeDocument(source, bookings));
  parts.push(...summarizeIssues(issues, bookings));
  return sentences(parts);
}

// D-45-8 (Plan 45): what a preview that leaves a stop unanswered says. No draft exists, and every stop is named by its issue.
export function summarizeDroppedStops({ droppedStops, issues, bookings, tripTitle, tripRow }) {
  const { startDate, endDate, droppedDays, keptDays } = droppedStops;
  const knownYear = sharedYear(tripRow.start_date, tripRow.end_date, startDate, endDate);
  const held = droppedDays.filter((day) => day.stops.length > 0);
  const count = held.reduce((total, day) => total + day.stops.length, 0);
  return sentences([
    'no draft was made',
    `${quote(tripTitle)} would run ${dayRangeInWords(startDate, endDate)}, and ${held.length === 1 ? 'a day it drops holds' : 'the days it drops hold'} ${plural(count, 'stop')}: ${daysInWords(held.map((day) => day.date), { knownYear })}`,
    keptDays.length ? `it keeps ${daysInWords(keptDays.map((day) => day.date), { knownYear })}` : 'it keeps none of its days',
    ...summarizeIssues(issues, bookings),
  ]);
}
