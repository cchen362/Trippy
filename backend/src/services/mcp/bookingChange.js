// Plan 45 W1 (D-45-1): a booking entry that carries a bookingId is a change to that booking. This module reads
// what the client sent, works out the row the booking will hold, and judges that row; apply.js writes the same row.
import { getDb } from '../../db/database.js';
import { nextBookingRow } from '../bookings.js';
import { normalizeDatetime, normalizeTz, findDuplicateConfirmationRef, bookingDatePosition } from '../importer.js';
import { normalizeFlightDetails } from '../lookups.js';
import { DETAIL_KEYS_BY_TYPE, namedDetailsOf, unlistedDetailKeys } from '../bookingDetails.js';
import { canonicalGeoKey } from '../../utils/geoIdentity.js';
import { momentInWords, sharedYear, timeInWords } from '../../utils/dateWords.js';
import { TYPE_REQUIRED_FIELDS, sameFold, suggestTimezoneForField } from './bookingRules.js';
import { SIMILAR_BOOKING_MESSAGE, detailsNotShownMessage, endsBeforeStartMessage, fieldNoun, outsideTripDatesMessage, quote, timezoneUnknownMessage } from './words.js';

const COLUMN_BY_FIELD = {
  title: 'title',
  confirmationRef: 'confirmation_ref',
  bookingSource: 'booking_source',
  startDatetime: 'start_datetime',
  endDatetime: 'end_datetime',
  origin: 'origin',
  destination: 'destination',
  terminalOrStation: 'terminal_or_station',
  originTz: 'origin_tz',
  destinationTz: 'destination_tz',
};
const DATETIME_FIELDS = ['startDatetime', 'endDatetime'];
const TZ_FIELDS = ['originTz', 'destinationTz'];
const TRANSPORT_TYPES = ['flight', 'train', 'bus', 'ferry'];

// Trippy's own evidence about a place, which get_trip never lists, so a client cannot know to change it. Left in
// place, a hotel moved to a new address would keep the old one's pin.
const PLACE_EVIDENCE = [
  'placeId', 'place', 'placeText', 'suggestionName', 'displayName', 'formattedAddress', 'address', 'localName',
  'lat', 'lng', 'tz', 'locality', 'sublocality', 'adminAreas',
];
const FLIGHT_LOOKUP_EVIDENCE = ['provider', 'providerPayload', 'lookupStatus'];

function parseDetails(row) {
  try {
    return JSON.parse(row.details_json || '{}') || {};
  } catch {
    return {};
  }
}

const minuteOf = (value) => String(value).slice(0, 16);
const heldText = (value) => (value === undefined || value === null || value === '' ? null : value);
const sameValue = (a, b) => JSON.stringify(heldText(a)) === JSON.stringify(heldText(b));

// The booking an entry names, on this trip only. A booking of another trip and one that does not exist read the same.
export function readTripBooking(tripId, bookingId) {
  if (typeof bookingId !== 'string' || !bookingId) return null;
  return getDb().prepare('SELECT * FROM bookings WHERE id = ? AND trip_id = ?').get(bookingId, tripId) ?? null;
}

// What the client sent, checked field by field and otherwise unread: a missing or null field is absent, "" clears
// one (D-39-18's rule). This is what the draft stores, so apply judges exactly what the preview judged.
function readSent(entry, type, index, issues) {
  const sent = {};
  const invalid = (code, field, message) => issues.push({ severity: 'blocker', code, bookingIndex: index, field, message });

  for (const field of Object.keys(COLUMN_BY_FIELD)) {
    const raw = entry[field];
    if (raw === undefined || raw === null) continue;
    const value = String(raw).trim();
    if (value === '') {
      sent[field] = '';
    } else if (DATETIME_FIELDS.includes(field)) {
      const datetime = normalizeDatetime(value);
      if (datetime) sent[field] = datetime;
      else invalid('invalid_datetime', field, `${field} could not be parsed.`);
    } else if (TZ_FIELDS.includes(field)) {
      if (normalizeTz(value)) sent[field] = value;
      else invalid('invalid_timezone', field, `${field} is not a recognized IANA time zone.`);
    } else {
      sent[field] = value;
    }
  }
  if (typeof entry.showInItinerary === 'boolean') sent.showInItinerary = entry.showInItinerary;

  const details = entry.detailsJson;
  if (details && typeof details === 'object' && !Array.isArray(details)) {
    let sentDetails = {};
    for (const [key, value] of Object.entries(details)) {
      if (value === undefined || value === null) continue;
      if (key === 'importedFrom') {
        invalid('detail_not_accepted', 'detailsJson.importedFrom', 'importedFrom is Trippy\'s own record of the booking\'s source files and cannot be changed.');
        continue;
      }
      sentDetails[key] = typeof value === 'string' && value.trim() === '' ? '' : value;
    }
    // "TP1339" in flightNumber carries its airline code with it, exactly as on a new booking.
    if (type === 'flight') sentDetails = normalizeFlightDetails(sentDetails);
    if (Object.keys(sentDetails).length > 0) sent.detailsJson = sentDetails;
  }
  return sent;
}

// The details the booking will hold: the stored ones with the sent keys laid over them, less the place and lookup
// evidence that described a place the change replaces. A key the client sent is never dropped.
function nextDetails(row, sent, routeChanged, dateChanged) {
  const stored = parseDetails(row);
  const sentDetails = sent.detailsJson ?? {};
  const details = { ...stored };
  for (const [key, value] of Object.entries(sentDetails)) {
    if (value === '') delete details[key];
    else details[key] = value;
  }
  const drop = (keys) => {
    for (const key of keys) if (!Object.hasOwn(sentDetails, key)) delete details[key];
  };
  // "Porto" stays the city of a booking whose new address still names Porto.
  const dropGeo = (cityKey, countryKey, place) => {
    const city = canonicalGeoKey(stored[cityKey]);
    if (city && canonicalGeoKey(place)?.includes(city)) return;
    drop([cityKey, countryKey]);
  };

  if (TRANSPORT_TYPES.includes(row.type)) {
    if (routeChanged.origin) dropGeo('originCity', 'originCountryCode', sent.origin);
    if (routeChanged.destination) {
      dropGeo('destinationCity', 'destinationCountryCode', sent.destination);
      drop(PLACE_EVIDENCE);
    }
    const flightChanged = ['carrierCode', 'flightNumber'].some((key) => !sameValue(stored[key], details[key]));
    if (row.type === 'flight' && (routeChanged.origin || routeChanged.destination || flightChanged)) drop(FLIGHT_LOOKUP_EVIDENCE);
    // departureDate is the date the flight lookup form reopens with.
    if (dateChanged && stored.departureDate && !Object.hasOwn(sentDetails, 'departureDate')) details.departureDate = sent.startDatetime.slice(0, 10);
  } else if (routeChanged.destination) {
    drop(PLACE_EVIDENCE);
    dropGeo('city', 'countryCode', sent.destination);
  }
  return details;
}

// The row a booking will hold once `sent` is applied, through the app's own update rule (nextBookingRow). Pure: the
// preview, the resolve phase and the write all call it.
export function changedBookingRow(row, sent) {
  const input = {};
  for (const [field, column] of Object.entries(COLUMN_BY_FIELD)) {
    if (!(field in sent)) continue;
    const same = DATETIME_FIELDS.includes(field) && row[column] && minuteOf(row[column]) === minuteOf(sent[field]);
    if (!same) input[field] = sent[field];
  }
  if ('showInItinerary' in sent) input.showInItinerary = sent.showInItinerary;

  const changed = (field) => field in input && !sameValue(input[field], row[COLUMN_BY_FIELD[field]]);
  const dateChanged = changed('startDatetime') && Boolean(input.startDatetime)
    && input.startDatetime.slice(0, 10) !== String(row.start_datetime ?? '').slice(0, 10);
  const details = nextDetails(row, sent, { origin: changed('origin'), destination: changed('destination') }, dateChanged);
  if (JSON.stringify(details) !== JSON.stringify(parseDetails(row))) input.detailsJson = details;
  return nextBookingRow(row, input, { clearEmpty: true });
}

// Every field a client can see that the change alters, as { field, from, to }; null is "not held".
function listChanges(row, next, sent) {
  const changes = [];
  const compare = (field, from, to) => {
    if (!sameValue(from, to)) changes.push({ field, from: heldText(from), to: heldText(to) });
  };
  for (const [field, column] of Object.entries(COLUMN_BY_FIELD)) compare(field, row[column], next[column]);
  compare('showInItinerary', Boolean(row.show_in_itinerary), Boolean(next.show_in_itinerary));
  const before = parseDetails(row);
  const after = parseDetails(next);
  const keys = new Set([...(DETAIL_KEYS_BY_TYPE[row.type] ?? DETAIL_KEYS_BY_TYPE.other), ...Object.keys(sent.detailsJson ?? {})]);
  for (const key of keys) compare(`detailsJson.${key}`, before[key], after[key]);
  return changes;
}

// The booking's own row in the day plan, before and after. `heldDates` are the dates the trip will have.
function stopEffect(row, next, heldDates) {
  const existing = getDb().prepare(`
    SELECT s.id, d.date FROM stops s JOIN days d ON d.id = s.day_id WHERE s.booking_id = ?
  `).get(row.id);
  const date = next.start_datetime ? next.start_datetime.slice(0, 10) : null;
  const timed = next.type === 'hotel' || String(next.start_datetime ?? '').includes('T');
  let reason = null;
  if (!next.show_in_itinerary || !date || !timed) reason = 'not_shown_in_itinerary';
  else if (!heldDates.has(date)) reason = 'no_day_for_date';

  if (reason) {
    return existing
      ? { willCreate: false, action: 'removed', stopId: existing.id, fromDate: existing.date, date, reason }
      : { willCreate: false, action: 'none', stopId: null, date, reason };
  }
  if (!existing) return { willCreate: true, action: 'created', stopId: null, date };
  return existing.date === date
    ? { willCreate: false, action: 'kept', stopId: existing.id, date }
    : { willCreate: false, action: 'moved', stopId: existing.id, fromDate: existing.date, date };
}

function flightDesignator(details, title) {
  const held = normalizeFlightDetails(details, { title });
  return held.carrierCode && held.flightNumber ? `${held.carrierCode}${held.flightNumber}`.toUpperCase() : null;
}

// D-39-18: a field that was not sent is kept, always. When the change makes a kept field look out of step with a
// changed one, the preview says so as a fact (D-29-4) and nothing is altered on the client's behalf.
async function keptFieldIssues(row, next, sent, changes, index) {
  const issues = [];
  const changed = (field) => changes.some((change) => change.field === field);
  const note = (severity, field, message, extra = {}) => issues.push({
    severity, code: 'related_field_kept', bookingIndex: index, field, inSummary: true, message, ...extra,
  });
  const after = parseDetails(next);

  if (changed('startDatetime') && !('endDatetime' in sent) && next.end_datetime) {
    const sameDay = next.end_datetime.slice(0, 10) === next.start_datetime?.slice(0, 10);
    const kept = (sameDay && timeInWords(next.end_datetime)) || momentInWords(next.end_datetime, { knownYear: sharedYear(next.start_datetime, next.end_datetime) });
    note('info', 'endDatetime', `The ${fieldNoun('endDatetime', row.type)} was not given and stays ${kept}.`);
  }
  for (const [placeField, tzField] of [['origin', 'originTz'], ['destination', 'destinationTz']]) {
    if (!changed(placeField) || tzField in sent || !next[placeField]) continue;
    if (row.type === 'other' || (row.type === 'hotel' && placeField === 'origin')) continue;
    const held = next[COLUMN_BY_FIELD[tzField]];
    const suggestion = await suggestTimezoneForField(placeField === 'destination' ? after : {}, next[placeField]);
    if (suggestion && suggestion === held) continue;
    if (held) {
      note('warning', tzField, `The ${fieldNoun(tzField, row.type)} was not given and stays ${held}, while the ${fieldNoun(placeField, row.type)} becomes ${quote(next[placeField])}.`, suggestion ? { suggestion } : {});
    } else {
      issues.push({
        severity: 'info', code: 'timezone_unknown', bookingIndex: index, field: tzField,
        message: timezoneUnknownMessage(tzField, row.type),
        ...(suggestion ? { suggestion } : {}),
      });
    }
  }

  if (row.type === 'flight') {
    const numberChanged = changed('detailsJson.flightNumber') || changed('detailsJson.carrierCode');
    const titled = flightDesignator({}, next.title);
    const numbered = flightDesignator(after, null);
    if ((changed('title') || numberChanged) && titled && numbered && titled !== numbered) {
      const [field, message] = changed('title') && !numberChanged
        ? ['detailsJson.flightNumber', `The flight number was not given and stays ${numbered}, while the title becomes "${next.title}".`]
        : ['title', `The title is "${next.title}", while the flight number becomes ${numbered}.`];
      note('warning', field, message);
    }
    if (changed('detailsJson.carrierCode') && after.airlineName && !Object.hasOwn(sent.detailsJson ?? {}, 'airlineName')) {
      note('warning', 'detailsJson.airlineName', `The airline was not given and stays "${after.airlineName}", while the airline code becomes ${after.carrierCode}.`);
    }
  }
  if (row.type === 'hotel' && changed('title') && !changed('destination') && after.placeId) {
    note('info', 'destination', next.destination
      ? `The address was not given and stays ${quote(next.destination)}, and so does the pin on the map.`
      : 'The address was not given, and the pin on the map stays where it is.');
  }
  return issues;
}

// Judges one change. `range` is the trip's dates once the draft is applied, `heldDates` its days, and `otherRows`
// the trip's bookings as the draft leaves them.
export async function validateBookingChange(entry, index, { tripRow, range, heldDates, otherRows, hasDocument }) {
  const issues = [];
  const block = (code, field, message) => issues.push({ severity: 'blocker', code, bookingIndex: index, ...(field ? { field } : {}), message });

  const row = tripRow ? readTripBooking(tripRow.id, entry.bookingId) : null;
  if (!row) {
    block('booking_not_found', 'bookingId', 'bookingId names no booking of this trip.');
    return { normalized: null, issues, plannedEffect: null };
  }
  if (Object.prototype.hasOwnProperty.call(entry, 'cost')) {
    block('cost_not_accepted', 'cost', 'cost is not accepted on a booking here; costs are added in the app.');
  }
  if (entry.type !== undefined && entry.type !== null && entry.type !== row.type) {
    block('type_cannot_change', 'type', `This booking is saved as ${row.type === 'other' ? 'type other' : `a ${row.type}`}, and the type of a saved booking cannot change.`);
  }

  const sent = readSent(entry, row.type, index, issues);
  const next = changedBookingRow(row, sent);
  const changes = listChanges(row, next, sent);
  const changed = (field) => changes.some((change) => change.field === field);

  // Only what this change empties or breaks is a blocker: a booking saved in the app may already lack a field
  // Trippy asks an MCP client for, and changing its seat must still work.
  for (const field of TYPE_REQUIRED_FIELDS[row.type] ?? TYPE_REQUIRED_FIELDS.other) {
    const cleared = sent[field] === '';
    if (cleared) block('missing_required_field', field, `${field} is required for ${row.type === 'other' ? 'this booking' : `a ${row.type}`} and cannot be cleared.`);
  }
  const endsBeforeStart = (r) => Boolean(r.start_datetime && r.end_datetime) && minuteOf(r.end_datetime) < minuteOf(r.start_datetime);
  if (endsBeforeStart(next) && !endsBeforeStart(row)) {
    block('end_before_start', null, endsBeforeStartMessage(row.type, next.start_datetime, next.end_datetime));
  }
  if (changed('startDatetime') && range) {
    const position = bookingDatePosition({ start_date: range.startDate, end_date: range.endDate }, { startDatetime: next.start_datetime });
    if (position) block('outside_trip_dates', null, outsideTripDatesMessage(next.start_datetime, position.side, range));
  }

  if (changed('confirmationRef') && next.confirmation_ref) {
    const duplicate = findDuplicateConfirmationRef(otherRows, { type: row.type, confirmationRef: next.confirmation_ref });
    if (duplicate) {
      issues.push({
        severity: 'warning', code: 'duplicate_confirmation_ref', bookingIndex: index, existingBookingId: duplicate.id,
        message: 'Another booking on this trip has the same reference.',
      });
    }
  }
  if (['startDatetime', 'origin', 'destination'].some(changed) && next.start_datetime) {
    const date = next.start_datetime.slice(0, 10);
    const similar = otherRows.find((other) => other.type === row.type && other.start_datetime?.slice(0, 10) === date
      && sameFold(other.origin, next.origin) && sameFold(other.destination, next.destination));
    if (similar) {
      issues.push({
        severity: 'warning', code: 'probable_duplicate', bookingIndex: index, existingBookingId: similar.id,
        message: SIMILAR_BOOKING_MESSAGE,
      });
    }
  }

  const unlisted = unlistedDetailKeys(row.type, sent.detailsJson).filter((key) => sent.detailsJson[key] !== '');
  if (unlisted.length) {
    issues.push({
      severity: 'info', code: 'details_not_shown', bookingIndex: index, keys: unlisted, inSummary: true,
      message: detailsNotShownMessage(unlisted),
    });
  }
  issues.push(...await keptFieldIssues(row, next, sent, changes, index));
  if (changes.length === 0 && !hasDocument && issues.length === 0) {
    issues.push({
      severity: 'warning', code: 'no_changes', bookingIndex: index,
      message: 'The booking already holds every value sent, so nothing about it changes.',
    });
  }

  return {
    row,
    next,
    issues,
    normalized: {
      bookingId: row.id,
      type: next.type,
      title: next.title,
      confirmationRef: next.confirmation_ref,
      bookingSource: next.booking_source,
      startDatetime: next.start_datetime,
      endDatetime: next.end_datetime,
      origin: next.origin,
      destination: next.destination,
      terminalOrStation: next.terminal_or_station,
      originTz: next.origin_tz,
      destinationTz: next.destination_tz,
      // As get_trip lists them: the named details only, never Trippy's own keys.
      detailsJson: namedDetailsOf(next.type, parseDetails(next)),
      showInItinerary: Boolean(next.show_in_itinerary),
      changes,
      sent,
    },
    plannedEffect: { bookingIndex: index, bookingId: row.id, changes, stop: stopEffect(row, next, heldDates) },
  };
}

// D-45-1: a change's fingerprint covers the bookings it names and nothing else, so another booking being added,
// edited or deleted never makes it stale (F-45-3). Coordinates are left out because resolving a booking saved before
// they were kept adds them to the row (bookingPlaceLocation), which is not an edit.
export function bookingChangeFingerprintPart(bookingIds) {
  const read = getDb().prepare('SELECT * FROM bookings WHERE id = ?');
  return [...bookingIds].sort().map((id) => {
    const row = read.get(id);
    if (!row) return `${id}|missing`;
    const { lat: _lat, lng: _lng, ...details } = parseDetails(row);
    return JSON.stringify([id, row.type, row.show_in_itinerary, ...Object.values(COLUMN_BY_FIELD).map((column) => heldText(row[column])), details]);
  }).join(';;');
}
