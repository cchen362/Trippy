// Plan 28 W2.3: deterministic, no-network* validation for an MCP booking draft.
// (*resolvePlace is called with allowNetwork:false for the timezone-suggestion
// path only — that is a cache read, never a fetch; see suggestTimezoneForField.)
//
// This is the single place `prepare_draft` and `apply_draft` share for turning
// raw BookingInput objects into NormalizedBooking rows plus an Issue list —
// apply.js re-runs this exact function before writing anything, so the two
// call sites can never drift.
import { getDb } from '../../db/database.js';
import { assertTripAccess, eachDate } from '../trips.js';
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
import { TYPE_REQUIRED_FIELDS, sameFold, suggestTimezoneForField } from './bookingRules.js';
import { validateBookingChange } from './bookingChange.js';
import { daysAfter, normalizeDestinations, readTripChange, settleDroppedStops } from './tripChange.js';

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
      message: 'cost is not accepted on a booking prepared over MCP.',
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
        message: `${field} is required for a ${type || 'booking'}.`,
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
      message: 'endDatetime is before startDatetime.',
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
      message: `detailsJson ${unlistedKeys.length === 1 ? 'key' : 'keys'} ${unlistedKeys.join(', ')} ${unlistedKeys.length === 1 ? 'is' : 'are'} stored and not shown in the app.`,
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
      message: `${gap.field} was not supplied; the wall-clock time is stored exactly as given, with no conversion.`,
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
        message: `startDatetime falls ${position.side} the trip's dates (${range.startDate} to ${range.endDate}).`,
      });
    }

    existingDuplicate = findDuplicateConfirmationRef(existingBookingRows, {
      type, confirmationRef: booking.confirmationRef ?? null,
    });
    if (existingDuplicate) {
      issues.push({
        severity: 'warning', code: 'duplicate_confirmation_ref', bookingIndex: index,
        existingBookingId: existingDuplicate.id,
        message: 'A booking with this confirmation reference already exists on this trip.',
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
          message: 'A similar booking (same type, date, origin, and destination) already exists on this trip.',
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
        message: `The trip has no day for ${startDate}.`,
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
      message: 'This other booking has no confirmation reference, provider or document. Trippy keeps places to visit as itinerary stops, and bookings hold reservations.',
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
    // multi_leg_detected still fires as the informational signal when ≥ 2 bookings
    // share type and case-insensitive confirmationRef.
    outer: for (let a = 0; a < bookings.length; a += 1) {
      for (let b = a + 1; b < bookings.length; b += 1) {
        const ba = bookings[a];
        const bb = bookings[b];
        if (!isChange(ba) && !isChange(bb) && ba?.type && ba.type === bb?.type && ba?.confirmationRef && bb?.confirmationRef
          && ba.confirmationRef.toLowerCase() === bb.confirmationRef.toLowerCase()) {
          issues.push({
            severity: 'info', code: 'multi_leg_detected',
            message: 'Multiple bookings in this draft share the same type and confirmation reference.',
          });
          break outer;
        }
      }
    }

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

// D-29-2: a summary names every blocker and warning, not just a count — a text-only
// host (G-29-1) has no other way to learn which field failed. Blockers first, then
// warnings, then info, in that fixed order; within a group, original array order
// (the order validate/prepareDelete found them in) is preserved. Location is
// `bookings[<bookingIndex>].<field>` when both are present on the issue, `<field>`
// when only the field is, and omitted entirely (code alone) otherwise. A blocker or
// warning also carries its message; an info item never does (F-29-2's issue objects
// already carry everything a summary needs — this only changes how they're rendered),
// but does carry `suggestion` when present. Shared by summarizeDraft and
// summarizeDelete so the two call sites can never drift on issue formatting.
const ISSUE_SEVERITY_LABELS = {
  blocker: ['blocker', 'blockers'],
  warning: ['warning', 'warnings'],
  info: ['note', 'notes'],
};

function issueLocation(issue) {
  if (issue.bookingIndex !== undefined && issue.bookingIndex !== null && issue.field) {
    return `bookings[${issue.bookingIndex}].${issue.field}`;
  }
  if (issue.field) return issue.field;
  return null;
}

function describeIssue(issue) {
  const location = issueLocation(issue);
  const locationPart = location ? ` at ${location}` : '';
  // D-39-14: a note that is itself a fact the reader needs (not a code plus a suggestion) sets inSummary.
  if (issue.severity === 'info' && issue.inSummary) return `${issue.code}${locationPart} — ${issue.message}`;
  if (issue.severity === 'info') {
    const suggestionPart = issue.suggestion ? ` (suggested: ${issue.suggestion})` : '';
    return `${issue.code}${locationPart}${suggestionPart}`;
  }
  return `${issue.code}${locationPart} — ${issue.message}`;
}

// Every MCP summary is one sentence of parts joined by "; ". An issue message already ends with a
// period, so the closing period is added only when the last part does not end with one.
export function finishSummary(parts) {
  const text = parts.join('; ');
  return text.endsWith('.') ? text : `${text}.`;
}

export function summarizeIssues(issues) {
  const parts = [];
  for (const severity of ['blocker', 'warning', 'info']) {
    const group = issues.filter((issue) => issue.severity === severity);
    if (!group.length) continue;
    const [singular, plural] = ISSUE_SEVERITY_LABELS[severity];
    parts.push(`${group.length} ${group.length === 1 ? singular : plural}: ${group.map(describeIssue).join('; ')}`);
  }
  return parts;
}

const shown = (value) => {
  if (value === null || value === undefined) return 'none';
  return Array.isArray(value) ? value.join(', ') : String(value);
};
// D-45-1, D-45-2 (Plan 45): every change reads "field: new (was old)".
export const describeChange = ({ field, from, to }) => `${field}: ${shown(to)} (was ${shown(from)})`;

function describeStopEffect(stop) {
  if (stop.action === 'created') return `a stop will be created on ${stop.date}`;
  if (stop.action === 'moved') return `its stop moves from ${stop.fromDate} to ${stop.date}`;
  if (stop.action === 'removed') return `its stop on ${stop.fromDate} is taken off the plan (${stop.reason})`;
  return null;
}

function describeTripEffect({ changes, addedDates, droppedDays }, title) {
  const parts = [`changes the trip "${title}": ${changes.map(describeChange).join(', ')}`];
  if (addedDates.length) parts.push(`adds ${addedDates.length === 1 ? addedDates[0] : `${addedDates.length} days (${addedDates[0]} to ${addedDates.at(-1)})`}`);
  for (const day of droppedDays) {
    const stops = day.stops.filter((stop) => stop.answer).map((stop) => (stop.answer.action === 'moved'
      ? `"${stop.title}" moves to ${stop.answer.toDate}`
      : `"${stop.title}" is ${stop.bookingLinked ? 'taken off the plan' : 'removed'}`));
    parts.push(`drops ${day.date}${stops.length ? `: ${stops.join(', ')}` : ''}`);
  }
  return parts;
}

export function summarizeDraft({ target, bookings, issues, plannedEffects, tripTitle }) {
  const tripPart = tripTitle ? ` for "${tripTitle}"` : '';
  const adds = bookings.filter((entry) => !entry?.bookingId);
  const changes = plannedEffects.filter((effect) => effect.changes);
  const parts = [];

  if (target?.newTrip?.title) {
    const { title, startDate, endDate, destinations } = target.newTrip;
    parts.push(`creates the trip "${title}", ${startDate} → ${endDate}, in ${(destinations ?? []).map((d) => d?.city).filter(Boolean).join(', ')}`);
  }
  const tripEffect = plannedEffects.find((effect) => effect.trip)?.trip;
  if (tripEffect) parts.push(...describeTripEffect(tripEffect, tripTitle));

  if (adds.length > 0) {
    const bookingParts = adds.filter(Boolean).map((b) => {
      const range = b.endDatetime ? `${b.startDatetime} → ${b.endDatetime}` : (b.startDatetime || 'no date');
      return `${b.type || 'booking'} "${b.title || 'Untitled'}" ${range}`;
    });
    parts.push(`${adds.length} booking${adds.length === 1 ? '' : 's'}${tripPart}: ${bookingParts.join('; ')}`);
  }
  for (const effect of plannedEffects.filter((entry) => entry.stop && !entry.changes)) {
    parts.push(effect.stop.willCreate ? `a stop will be created on ${effect.stop.date}` : `no stop will be created (${effect.stop.reason})`);
  }
  for (const effect of changes) {
    const booking = bookings[effect.bookingIndex];
    const details = [...effect.changes.map(describeChange), describeStopEffect(effect.stop)].filter(Boolean);
    parts.push(`changes ${booking.type} "${booking.title}"${tripPart}${details.length ? `: ${details.join(', ')}` : ''}`);
  }
  if (parts.length === 0) parts.push(`nothing to apply${tripPart}`);
  parts.push(...summarizeIssues(issues));

  const text = finishSummary(parts);
  return `${text[0].toUpperCase()}${text.slice(1)}`;
}

// D-45-8 (Plan 45): what a preview that leaves a stop unanswered says. No draft exists, and every stop is named by its issue.
export function summarizeDroppedStops({ droppedStops, issues, tripTitle }) {
  const { startDate, endDate, droppedDays, keptDays } = droppedStops;
  const count = droppedDays.reduce((total, day) => total + day.stops.length, 0);
  const dates = droppedDays.filter((day) => day.stops.length > 0).map((day) => day.date).join(', ');
  return finishSummary([
    `No draft was made. "${tripTitle}" would run ${startDate} → ${endDate}, and the days it drops hold ${count} stop${count === 1 ? '' : 's'} (${dates})`,
    `days kept: ${keptDays.map((day) => day.date).join(', ') || 'none'}`,
    ...summarizeIssues(issues),
  ]);
}
