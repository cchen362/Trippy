// D-39-7: the one home of stop-operation rules (validate, resolve, write) shared by the co-pilot (COPILOT_RULES) and the MCP (MCP_RULES, wired to a tool in W2).
import { createHash } from 'crypto';
import { getDb } from '../db/database.js';
import {
  STOP_TIME_RE,
  resolveCreateStopData,
  writeCreateStop,
  resolveUpdateStopData,
  writeUpdateStop,
  deleteStop,
  previewStopLocation,
} from './stops.js';
import { buildTripScopes, listTripScopes } from './trips.js';
import { findSavedPlaceForTrip } from './savedPlaces.js';

// Plan 11 Wave 2 — the rules every itinerary change goes through, whoever proposes it.
//
// The same validation runs when a change is first judged AND again when it is applied (fact 3:
// the cross-trip hole is closed by matching every referenced day/stop against the trip; D6:
// booking-linked stops are off-limits; D7: time is HH:MM|null; D12: unknown actions/fields fail
// loudly; D11/D12: the whole set is all-or-nothing). Apply is atomic (Plan 11 D4): every external
// call happens in resolveOperations, before a single better-sqlite3 transaction in which
// writeOperations commits all writes (and the caller's own status flip) or nothing.

// What the co-pilot may do, exactly as before this module existed. Every function below takes a
// rules profile explicitly so a caller can never silently get the wrong set.
//
// updateFields mirrors the tool's update_stop.fields allowlist exactly (copilotTools.js). Photo
// fields, dayId, and anything else are rejected — moves go through move_stop only.
//
// opKeys is exactly which keys (besides `action`) each op may carry. Anything else is a schema
// violation. This is what enforces the "exactly one of" shape the tool schema describes in
// prose but cannot express structurally.
export const COPILOT_RULES = Object.freeze({
  stopTypes: Object.freeze(['experience', 'food', 'explore', 'transit']),
  actions: Object.freeze(['add_stop', 'remove_stop', 'move_stop', 'update_stop']),
  opKeys: Object.freeze({
    add_stop: Object.freeze(['dayId', 'stop', 'placeId', 'placeVerified']),
    remove_stop: Object.freeze(['stopId']),
    move_stop: Object.freeze(['stopId', 'toDayId', 'position']),
    update_stop: Object.freeze(['stopId', 'fields']),
  }),
  addStopKeys: Object.freeze(['title', 'type', 'time', 'note', 'lat', 'lng']),
  updateFields: Object.freeze(['title', 'type', 'time', 'note', 'duration', 'estimatedCost', 'bestTime']),
  // How an invalid time is described to this caller (the co-pilot's text is unchanged).
  timeFormat: '24-hour "HH:MM" or null',
  photoDescriptor: true,
  oneOperationPerStop: false,
  coordinateTag: 'copilot',
  fullChecks: false,
  limits: null,
  movePosition: 'required',
  messages: Object.freeze({
    emptySet: 'A proposal must contain at least one operation.',
    bookingLinked: (label, action) => `${label} (${action}) targets a booking-linked stop. Manage bookings in Logistics.`,
  }),
});

// What an MCP client may do (Plan 39 W1). Differences from the co-pilot: no transit stops, a ref and
// an optional position on add_stop, duration / locationQuery / photoQuery on a stop, order_day, one
// operation per stop, and no model call for photos. Its messages state facts, never instructions (D-29-4).
export const MCP_RULES = Object.freeze({
  // D-39-12: no transit stops over MCP.
  stopTypes: Object.freeze(['experience', 'food', 'explore']),
  actions: Object.freeze(['add_stop', 'remove_stop', 'move_stop', 'update_stop', 'order_day']),
  opKeys: Object.freeze({
    // D-45-3 (Plan 45): savedId is an MCP input only; the co-pilot's rules do not list it.
    add_stop: Object.freeze(['dayId', 'stop', 'placeId', 'savedId', 'placeVerified', 'ref', 'position']),
    remove_stop: Object.freeze(['stopId']),
    move_stop: Object.freeze(['stopId', 'toDayId', 'position']),
    update_stop: Object.freeze(['stopId', 'fields']),
    order_day: Object.freeze(['dayId', 'order']),
  }),
  addStopKeys: Object.freeze(['title', 'type', 'time', 'note', 'duration', 'locationQuery', 'lat', 'lng', 'photoQuery']),
  updateFields: Object.freeze(['title', 'type', 'time', 'note', 'duration', 'locationQuery']),
  // The MCP's wire value for no time is "flexible" (D-39-18); itineraryDraft.js translates it before validation.
  timeFormat: '24-hour "HH:MM", or "flexible" for no time',
  // D-39-4: the MCP path never calls Anthropic for a photo descriptor (Plan 28 cost boundary).
  photoDescriptor: false,
  oneOperationPerStop: true,
  // D-39-3: client coordinates are a hint the resolver re-checks, tagged 'mcp'.
  coordinateTag: 'mcp',
  fullChecks: true,
  // D-39-6: the tool's JSON schema reads these same numbers, so the declared limits and the checks below cannot drift.
  limits: Object.freeze({
    maxOperations: 60, noteMax: 4000, titleMax: 200, durationMax: 60,
    locationQueryMax: 200, photoQueryMax: 120, orderMax: 100, refMax: 64,
  }),
  movePosition: 'optional',
  messages: Object.freeze({
    emptySet: 'A draft must contain at least one operation.',
    // D-39-5 and Plan 11 D6: a booking-linked stop is untouchable except to be repositioned by order_day.
    bookingLinked: (label, action) => `${label} (${action}) is about a booking's own stop, which follows that booking; only its place in the day's order can change here.`,
  }),
});

// What saving a pasted plan may do (Plan 47): add the plan's places to the days of the trip being made, nothing else. No model
// call for photos, because the plan's reader already gave each place its own photoQuery (F-47-8). The operations are built by
// planImport.js, never taken from a client, so the location hints are the server's own. The reader's place types repeat
// stopTypes; a test pins the equality.
export const PLAN_RULES = Object.freeze({
  stopTypes: MCP_RULES.stopTypes,
  actions: Object.freeze(['add_stop']),
  opKeys: Object.freeze({ add_stop: Object.freeze(['dayId', 'stop', 'ref']) }),
  addStopKeys: Object.freeze([
    'title', 'type', 'time', 'note', 'photoQuery', 'locationQuery', 'locationAliases', 'locationCity', 'locationCountry',
  ]),
  updateFields: Object.freeze([]),
  timeFormat: '24-hour "HH:MM" or null',
  photoDescriptor: false,
  oneOperationPerStop: false,
  coordinateTag: null,
  fullChecks: true,
  // W0's longest plan, 14 days, held 79 places.
  limits: Object.freeze({ ...MCP_RULES.limits, maxOperations: 400 }),
  movePosition: 'optional',
  messages: Object.freeze({
    emptySet: 'A plan with no places has nothing to add to its days.',
    bookingLinked: (label, action) => `${label} (${action}) targets a booking's own stop.`,
  }),
});

export function isPlainObject(v) {
  return v != null && typeof v === 'object' && !Array.isArray(v);
}

function isTimeValid(value) {
  return value === null || value === undefined || (typeof value === 'string' && STOP_TIME_RE.test(value));
}

function isNullableString(value) {
  return value === null || value === undefined || typeof value === 'string';
}

function isNullableNumber(value) {
  return value === null || value === undefined || (typeof value === 'number' && Number.isFinite(value));
}

// Stops arrive as { title, type, time, note, lat, lng } with no locationQuery. Default the query
// to the title so the resolver attempts a geocode, and tag any caller-supplied coordinates with
// the caller's tag so stops.js routes them through the generated-coordinate verification path
// instead of trusting hallucinated values.
function enrichStop(stop, coordinateTag) {
  const enriched = {
    ...stop,
    locationQuery: stop?.locationQuery ?? stop?.title,
  };
  if (stop?.lat != null && stop?.lng != null) {
    enriched.coordinateSource = coordinateTag;
  }
  return enriched;
}

export function enrichCopilotStop(stop) {
  return enrichStop(stop, COPILOT_RULES.coordinateTag);
}

// Look up a day and its owning trip id (cross-trip check, fact 3).
function dayTripId(dayId) {
  const db = getDb();
  const row = db.prepare('SELECT trip_id FROM days WHERE id = ?').get(dayId);
  return row?.trip_id ?? null;
}

// Look up a stop's owning trip id + booking linkage (cross-trip + D6).
function stopMeta(stopId) {
  const db = getDb();
  return db.prepare(`
    SELECT s.id, s.booking_id, d.trip_id
    FROM stops s
    JOIN days d ON d.id = s.day_id
    WHERE s.id = ?
  `).get(stopId) ?? null;
}

// G5 grounded-add lookup: resolves an add_stop op's placeId against the catalogue and this
// trip's own scopes. A place is in-scope iff its discovery_destinations row's city_key is
// among the trip's scope canonical keys (buildTripScopes — the same trip-scope idiom
// copilotGrounding.js uses to resolve a free-text destination, applied here to a place's
// already-known destination instead). Returns a discriminated result so the caller (both
// validation and the resolve phase) gets a distinct reason per failure mode.
function lookupGroundedPlace(placeId, tripId) {
  const db = getDb();
  const place = db.prepare('SELECT * FROM discovery_places WHERE id = ?').get(placeId);
  if (!place) return { kind: 'unknown' };
  if (place.status !== 'active') return { kind: 'inactive' };

  const destinationRow = db.prepare('SELECT * FROM discovery_destinations WHERE id = ?').get(place.destination_id);
  if (!destinationRow) return { kind: 'unknown' };

  const dayRows = db.prepare('SELECT city, city_override FROM days WHERE trip_id = ?').all(tripId);
  const scopes = buildTripScopes(dayRows, listTripScopes(tripId));
  const inScope = scopes.some((scope) => scope.canonicalKey === destinationRow.city_key);
  if (!inScope) return { kind: 'out_of_scope' };

  return { kind: 'ok', place, destinationRow };
}

// Shared stop-membership + booking-linked (Plan 11 D6) check for remove/move/update. Returns the
// first failing check as { code, message }, or { meta } when the stop may be touched.
function requireInTripStop(label, action, stopId, tripId, rules) {
  if (typeof stopId !== 'string' || !stopId) {
    return { issue: { code: 'missing_stop_id', message: `${label} (${action}) is missing a valid stopId.` } };
  }
  const meta = stopMeta(stopId);
  if (!meta || meta.trip_id !== tripId) {
    return { issue: { code: 'stop_not_in_trip', message: `${label} (${action}) targets a stop that is not part of this trip.` } };
  }
  if (meta.booking_id != null) {
    return {
      issue: {
        code: 'booking_linked',
        message: rules.messages.bookingLinked(label, action),
      },
    };
  }
  return { meta };
}

// The first failing check of one operation as { code, message }, or null when it passes.
function firstOperationIssue(op, label, tripId, rules) {
  if (!isPlainObject(op)) {
    return { code: 'not_an_object', message: `${label} is not a valid operation object.` };
  }
  if (!rules.actions.includes(op.action)) {
    return { code: 'unknown_action', message: `${label} has an unknown action "${op.action}".` };
  }

  // Reject any key that does not belong to this action (enforces the schema's
  // "exactly one of" intent — a disguised move via update_stop.dayId is rejected here).
  const allowedKeys = rules.opKeys[op.action];
  for (const key of Object.keys(op)) {
    if (key !== 'action' && !allowedKeys.includes(key)) {
      return { code: 'unexpected_field', message: `${label} (${op.action}) has an unexpected field "${key}".` };
    }
  }

  if (op.action === 'add_stop') {
    if (typeof op.dayId !== 'string' || !op.dayId) {
      return { code: 'missing_day_id', message: `${label} (add_stop) is missing a valid dayId.` };
    }
    if (dayTripId(op.dayId) !== tripId) {
      return { code: 'day_not_in_trip', message: `${label} (add_stop) targets a day that is not part of this trip.` };
    }
    const stop = op.stop;
    if (!isPlainObject(stop)) {
      return { code: 'missing_stop', message: `${label} (add_stop) is missing the stop details.` };
    }
    for (const key of Object.keys(stop)) {
      if (!rules.addStopKeys.includes(key)) {
        return { code: 'unexpected_stop_field', message: `${label} (add_stop) stop has an unexpected field "${key}".` };
      }
    }
    if (typeof stop.title !== 'string' || !stop.title.trim()) {
      return { code: 'missing_title', message: `${label} (add_stop) needs a stop title.` };
    }
    if (!rules.stopTypes.includes(stop.type)) {
      return { code: 'invalid_type', message: `${label} (add_stop) has an invalid stop type "${stop.type}".` };
    }
    if (!isTimeValid(stop.time)) {
      return { code: 'invalid_time', message: `${label} (add_stop) time must be ${rules.timeFormat}.` };
    }
    if (!isNullableString(stop.note)) {
      return { code: 'invalid_note', message: `${label} (add_stop) note must be text or null.` };
    }
    if (!isNullableNumber(stop.lat) || !isNullableNumber(stop.lng)) {
      return { code: 'invalid_coordinates', message: `${label} (add_stop) coordinates must be numbers or null.` };
    }
    // G5: placeVerified is a server-stamped display flag — it may only ride alongside
    // a placeId (a model claiming verification with no place to back it up is a
    // schema violation, not a real proposal).
    if ('placeVerified' in op && !('placeId' in op)) {
      return { code: 'place_verified_without_place', message: `${label} (add_stop) placeVerified requires a placeId.` };
    }
    if ('placeVerified' in op && typeof op.placeVerified !== 'boolean') {
      return { code: 'place_verified_not_boolean', message: `${label} (add_stop) placeVerified must be a boolean.` };
    }
    if ('placeId' in op) {
      if (!Number.isInteger(op.placeId)) {
        return { code: 'place_id_not_integer', message: `${label} (add_stop) placeId must be an integer.` };
      }
      const lookup = lookupGroundedPlace(op.placeId, tripId);
      if (lookup.kind === 'unknown') {
        return { code: 'place_unknown', message: `${label} (add_stop) references a catalogue place that does not exist.` };
      }
      if (lookup.kind === 'inactive') {
        return { code: 'place_inactive', message: `${label} (add_stop) references a catalogue place that is no longer available.` };
      }
      if (lookup.kind === 'out_of_scope') {
        return { code: 'place_out_of_scope', message: `${label} (add_stop) references a place outside this trip's destinations.` };
      }
    }
    if ('savedId' in op) {
      if (typeof op.savedId !== 'string' || !op.savedId) {
        return { code: 'invalid_saved_id', message: `${label} (add_stop) savedId must be non-empty text.` };
      }
      const lookup = findSavedPlaceForTrip(tripId, op.savedId);
      if (lookup.kind === 'unknown') {
        return { code: 'saved_place_unknown', message: `${label} (add_stop) references a saved place that nobody on this trip holds.` };
      }
      if (lookup.kind === 'out_of_scope') {
        return { code: 'saved_place_out_of_scope', message: `${label} (add_stop) references a place saved for ${lookup.cityName}, which is not one of this trip's cities.` };
      }
    }
  } else if (op.action === 'remove_stop') {
    return requireInTripStop(label, 'remove_stop', op.stopId, tripId, rules).issue ?? null;
  } else if (op.action === 'move_stop') {
    const check = requireInTripStop(label, 'move_stop', op.stopId, tripId, rules);
    if (check.issue) return check.issue;
    if (typeof op.toDayId !== 'string' || !op.toDayId) {
      return { code: 'missing_to_day_id', message: `${label} (move_stop) is missing a valid toDayId.` };
    }
    if (dayTripId(op.toDayId) !== tripId) {
      return { code: 'day_not_in_trip', message: `${label} (move_stop) targets a day that is not part of this trip.` };
    }
    const positionGiven = rules.movePosition === 'optional' ? op.position !== undefined : true;
    if (positionGiven && (!Number.isInteger(op.position) || op.position < 0)) {
      return { code: 'invalid_position', message: `${label} (move_stop) position must be a non-negative integer.` };
    }
  } else if (op.action === 'order_day') {
    // D-39-5: order_day sets the whole display order of one day, booking-linked stops included.
    if (typeof op.dayId !== 'string' || !op.dayId) {
      return { code: 'missing_day_id', message: `${label} (order_day) is missing a valid dayId.` };
    }
    if (dayTripId(op.dayId) !== tripId) {
      return { code: 'day_not_in_trip', message: `${label} (order_day) targets a day that is not part of this trip.` };
    }
    if (!Array.isArray(op.order)) {
      return { code: 'invalid_order', message: `${label} (order_day) order must be a list of stop ids and { ref } entries.` };
    }
    for (const entry of op.order) {
      const isId = typeof entry === 'string' && entry.length > 0;
      const isRef = isPlainObject(entry) && Object.keys(entry).length === 1
        && typeof entry.ref === 'string' && entry.ref.length > 0;
      if (!isId && !isRef) {
        return { code: 'invalid_order_entry', message: `${label} (order_day) order entries must be a stop id or { "ref": text }.` };
      }
    }
  } else if (op.action === 'update_stop') {
    const check = requireInTripStop(label, 'update_stop', op.stopId, tripId, rules);
    if (check.issue) return check.issue;
    const fields = op.fields;
    if (!isPlainObject(fields) || Object.keys(fields).length === 0) {
      return { code: 'no_fields', message: `${label} (update_stop) has no fields to change.` };
    }
    for (const key of Object.keys(fields)) {
      if (!rules.updateFields.includes(key)) {
        return { code: 'field_not_allowed', message: `${label} (update_stop) cannot change field "${key}".` };
      }
    }
    if ('type' in fields && !rules.stopTypes.includes(fields.type)) {
      return { code: 'invalid_type', message: `${label} (update_stop) has an invalid stop type "${fields.type}".` };
    }
    if ('time' in fields && !isTimeValid(fields.time)) {
      return { code: 'invalid_time', message: `${label} (update_stop) time must be ${rules.timeFormat}.` };
    }
    if ('title' in fields && (typeof fields.title !== 'string' || !fields.title.trim())) {
      return { code: 'empty_title', message: `${label} (update_stop) title cannot be empty.` };
    }
  }
  return null;
}

function isValidRef(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

// JSON Schema maxLength counts code points, so the limit checks do too.
function codePointLength(value) {
  return [...value].length;
}

function isNullableQuery(value) {
  return value === null || value === undefined || (typeof value === 'string' && value.trim().length > 0);
}

// The checks a profile with `fullChecks` adds. All of them are reported, not just the first. `index` is the
// operation's 0-based position, used for the `field` path (operations[3].stop.note).
function strictOperationIssues(op, label, index, limits) {
  const issues = [];
  const add = (code, message, field) => issues.push({ code, message, ...(field ? { field } : {}) });
  const checkLength = (value, max, path, name) => {
    if (typeof value !== 'string') return;
    const length = codePointLength(value);
    if (length > max) {
      add('too_long', `${label} (${op.action}) ${name} is ${length.toLocaleString('en-US')} characters; the limit is ${max.toLocaleString('en-US')}.`, `operations[${index}].${path}`);
    }
  };
  if (op.action === 'add_stop') {
    if ('ref' in op && !isValidRef(op.ref, limits.refMax)) {
      add('invalid_ref', `${label} (add_stop) ref must be text of 1 to ${limits.refMax} characters.`, `operations[${index}].ref`);
    }
    if ('position' in op && (!Number.isInteger(op.position) || op.position < 0)) {
      add('invalid_position', `${label} (add_stop) position must be a non-negative integer.`);
    }
    if (isPlainObject(op.stop)) {
      const stop = op.stop;
      if (!isNullableString(stop.duration)) add('invalid_duration', `${label} (add_stop) duration must be text or null.`);
      if (!isNullableQuery(stop.locationQuery)) add('invalid_location_query', `${label} (add_stop) locationQuery must be non-empty text or null.`);
      if (!isNullableString(stop.photoQuery)) add('invalid_photo_query', `${label} (add_stop) photoQuery must be text or null.`);
      checkLength(stop.title, limits.titleMax, 'stop.title', 'stop.title');
      checkLength(stop.note, limits.noteMax, 'stop.note', 'stop.note');
      checkLength(stop.duration, limits.durationMax, 'stop.duration', 'stop.duration');
      checkLength(stop.locationQuery, limits.locationQueryMax, 'stop.locationQuery', 'stop.locationQuery');
      checkLength(stop.photoQuery, limits.photoQueryMax, 'stop.photoQuery', 'stop.photoQuery');
      if ('placeId' in op || 'savedId' in op) {
        const [code, cited, supplier] = 'placeId' in op
          ? ['place_id_conflicts_with_stop_field', 'placeId', 'catalogue place']
          : ['saved_id_conflicts_with_stop_field', 'savedId', 'saved place'];
        for (const key of ['locationQuery', 'lat', 'lng', 'photoQuery']) {
          if (stop[key] != null) {
            add(code, `${label} (add_stop) stop.${key} cannot be combined with a ${cited}; the ${supplier} supplies it.`);
          }
        }
      }
    }
    if ('placeId' in op && 'savedId' in op) {
      add('place_id_conflicts_with_saved_id', `${label} (add_stop) has both a placeId and a savedId; a stop comes from one place.`);
    }
  } else if (op.action === 'update_stop' && isPlainObject(op.fields)) {
    const fields = op.fields;
    if (!isNullableString(fields.duration)) add('invalid_duration', `${label} (update_stop) duration must be text or null.`);
    if (!isNullableQuery(fields.locationQuery)) add('invalid_location_query', `${label} (update_stop) locationQuery must be non-empty text or null.`);
    checkLength(fields.title, limits.titleMax, 'fields.title', 'fields.title');
    checkLength(fields.note, limits.noteMax, 'fields.note', 'fields.note');
    checkLength(fields.duration, limits.durationMax, 'fields.duration', 'fields.duration');
    checkLength(fields.locationQuery, limits.locationQueryMax, 'fields.locationQuery', 'fields.locationQuery');
  } else if (op.action === 'order_day' && Array.isArray(op.order) && op.order.length > limits.orderMax) {
    add('too_long', `${label} (order_day) order lists ${op.order.length.toLocaleString('en-US')} entries; the limit is ${limits.orderMax.toLocaleString('en-US')}.`, `operations[${index}].order`);
  }
  return issues;
}

// Cross-operation checks (`fullChecks`). Only operations that passed their own checks take part.
function crossOperationIssues(operations, validIndexes, rules) {
  const db = getDb();
  const issues = [];
  const push = (index, code, message) => {
    issues.push({ operationIndex: index, action: operations[index].action, code, message });
  };
  const valid = operations.map((op, index) => ({ op, index })).filter(({ index }) => validIndexes.has(index));
  const label = (index) => `Operation ${index + 1}`;

  if (rules.oneOperationPerStop) {
    const touched = new Map();
    for (const { op, index } of valid) {
      if (!['remove_stop', 'move_stop', 'update_stop'].includes(op.action)) continue;
      if (touched.has(op.stopId)) {
        push(index, 'duplicate_stop_operation', `${label(index)} (${op.action}) targets a stop that Operation ${touched.get(op.stopId) + 1} already changes.`);
      } else {
        touched.set(op.stopId, index);
      }
    }
  }

  const refs = new Map();
  for (const { op, index } of valid) {
    if (op.action !== 'add_stop' || !('ref' in op)) continue;
    if (refs.has(op.ref)) {
      push(index, 'duplicate_ref', `${label(index)} (add_stop) ref "${op.ref}" is already used by Operation ${refs.get(op.ref) + 1}.`);
    } else {
      refs.set(op.ref, index);
    }
  }
  const knownRefsByDay = new Map();
  for (const { op } of valid) {
    if (op.action === 'add_stop' && typeof op.ref === 'string') {
      if (!knownRefsByDay.has(op.dayId)) knownRefsByDay.set(op.dayId, new Set());
      knownRefsByDay.get(op.dayId).add(op.ref);
    }
  }

  // D-39-5: one order_day per day, listing every stop the day will hold once the draft is applied.
  const orderedDays = new Set();
  for (const { op, index } of valid) {
    if (op.action !== 'order_day') continue;
    if (orderedDays.has(op.dayId)) {
      push(index, 'duplicate_order_day', `${label(index)} (order_day) targets a day that another order_day already orders.`);
      continue;
    }
    orderedDays.add(op.dayId);

    const expectedIds = new Set(
      db.prepare('SELECT id FROM stops WHERE day_id = ?').all(op.dayId).map((row) => row.id),
    );
    for (const other of valid) {
      if (other.op.action === 'remove_stop') expectedIds.delete(other.op.stopId);
      if (other.op.action === 'move_stop') {
        if (other.op.toDayId === op.dayId) expectedIds.add(other.op.stopId);
        else expectedIds.delete(other.op.stopId);
      }
    }
    const expectedRefs = knownRefsByDay.get(op.dayId) ?? new Set();

    const seen = new Set();
    for (const entry of op.order) {
      const key = typeof entry === 'string' ? entry : entry.ref;
      const known = typeof entry === 'string' ? expectedIds.has(key) : expectedRefs.has(key);
      const shown = typeof entry === 'string' ? entry : `{ ref: "${key}" }`;
      const seenKey = `${typeof entry === 'string' ? 'id' : 'ref'}:${key}`;
      if (!known) {
        push(index, typeof entry === 'string' ? 'order_unknown_stop' : 'order_unknown_ref',
          `${label(index)} (order_day) lists ${shown}, which the day will not hold after this draft.`);
      } else if (seen.has(seenKey)) {
        push(index, 'order_repeats_entry', `${label(index)} (order_day) lists ${shown} more than once.`);
      }
      seen.add(seenKey);
    }
    const omitted = [
      ...[...expectedIds].filter((id) => !seen.has(`id:${id}`)),
      ...[...expectedRefs].map((ref) => ({ ref })).filter((entry) => !seen.has(`ref:${entry.ref}`)).map((entry) => `{ ref: "${entry.ref}" }`),
    ];
    if (omitted.length > 0) {
      push(index, 'order_omits_stop', `${label(index)} (order_day) leaves out ${omitted.length === 1 ? 'a stop' : 'stops'} the day will hold: ${omitted.join(', ')}.`);
    }
  }

  for (const { op, index } of valid) {
    if (op.action === 'add_stop' && orderedDays.has(op.dayId)) {
      if (!('ref' in op)) {
        push(index, 'ref_required_for_ordered_day', `${label(index)} (add_stop) needs a ref because its day is ordered by an order_day.`);
      }
      if ('position' in op) {
        push(index, 'position_conflicts_with_order_day', `${label(index)} (add_stop) position cannot be combined with an order_day for the same day.`);
      }
    }
    if (op.action === 'move_stop' && orderedDays.has(op.toDayId) && op.position !== undefined) {
      push(index, 'position_conflicts_with_order_day', `${label(index)} (move_stop) position cannot be combined with an order_day for the target day.`);
    }
  }

  return issues;
}

// Validates the whole set against the rules profile + trip membership + D6 + D7. Returns
// { ok: true } or { ok: false, reason, issues }. All-or-nothing: any failing operation
// invalidates the entire set (D11/D12). Under COPILOT_RULES each operation reports its first
// failure and validation moves on to the next, so `reason` (the first issue's message) is exactly
// the single reason the co-pilot has always reported. Under MCP_RULES the extra checks are all
// reported, in operation order, followed by the cross-operation issues.
export function validateOperations(operations, tripId, rules) {
  if (!Array.isArray(operations) || operations.length === 0) {
    const message = rules.messages.emptySet;
    return { ok: false, reason: message, issues: [{ operationIndex: null, action: null, code: 'no_operations', message }] };
  }

  const issues = [];
  const validIndexes = new Set();
  for (let i = 0; i < operations.length; i += 1) {
    const op = operations[i];
    const label = `Operation ${i + 1}`;
    const found = [];
    const shared = firstOperationIssue(op, label, tripId, rules);
    if (shared) found.push(shared);
    if (rules.fullChecks && isPlainObject(op) && rules.actions.includes(op.action)) {
      found.push(...strictOperationIssues(op, label, i, rules.limits));
    }
    if (found.length === 0) validIndexes.add(i);
    for (const issue of found) {
      issues.push({
        operationIndex: i,
        action: isPlainObject(op) && typeof op.action === 'string' ? op.action : null,
        code: issue.code,
        message: issue.message,
        ...(issue.field ? { field: issue.field } : {}),
      });
    }
  }

  // D-39-6: an over-long set is one set-level issue, and every operation is still checked so the report is complete.
  if (rules.limits && operations.length > rules.limits.maxOperations) {
    issues.push({
      operationIndex: null,
      action: null,
      code: 'too_many_operations',
      message: `The draft has ${operations.length.toLocaleString('en-US')} operations; the limit is ${rules.limits.maxOperations.toLocaleString('en-US')}.`,
      field: 'operations',
    });
  }

  if (rules.fullChecks) issues.push(...crossOperationIssues(operations, validIndexes, rules));

  if (issues.length > 0) return { ok: false, reason: issues[0].message, issues };
  return { ok: true };
}

// D5 loss warnings — computed at creation for remove_stop/update_stop targets carrying a
// user note or a user-pinned photo (photo_source = 'user'), which re-adding cannot recover.
export function computeLossWarnings(operations, tripId) {
  const db = getDb();
  const warnings = [];
  for (const op of operations) {
    if (op.action !== 'remove_stop' && op.action !== 'update_stop') continue;
    const stop = db.prepare(`
      SELECT s.id, s.title, s.note, s.photo_source, d.trip_id
      FROM stops s JOIN days d ON d.id = s.day_id
      WHERE s.id = ?
    `).get(op.stopId);
    if (!stop || stop.trip_id !== tripId) continue;

    const hasNote = typeof stop.note === 'string' && stop.note.trim().length > 0;
    const hasUserPhoto = stop.photo_source === 'user';
    if (!hasNote && !hasUserPhoto) continue;

    const losses = [];
    if (hasNote) losses.push('note');
    if (hasUserPhoto) losses.push('photo');
    warnings.push({
      stopId: stop.id,
      stopTitle: stop.title,
      action: op.action,
      losses,
    });
  }
  return warnings;
}

// Deterministic hash over the trip's STRUCTURAL state — ordered day ids, and per day the
// ordered stop ids with each stop's time + booking_id. Any structural change between
// proposal creation and apply (a reorder, a new/removed stop, a retimed stop, a booking
// linking) changes this hash → the proposal goes stale (409). Cosmetic edits (a note,
// a photo) deliberately do not.
export function computeTripFingerprint(tripId) {
  const db = getDb();
  const days = db.prepare('SELECT id FROM days WHERE trip_id = ? ORDER BY date ASC, id ASC').all(tripId);
  const parts = days.map((day) => {
    const stops = db.prepare(
      'SELECT id, time, booking_id FROM stops WHERE day_id = ? ORDER BY sort_order ASC, created_at ASC',
    ).all(day.id);
    const stopSig = stops.map((s) => `${s.id}|${s.time ?? ''}|${s.booking_id ?? ''}`).join(',');
    return `${day.id}:${stopSig}`;
  });
  return createHash('sha256').update(parts.join(';')).digest('hex');
}

// Post-deployment follow-up (2026-07-15): a natural-language "move X to day Y" carries no
// positional intent, so the model routinely omits move_stop.position — which
// validateOperations then hard-rejects, even though the tool schema can't
// structurally require it (a single polymorphic op object, "exactly one of" enforced only
// in prose). Defaulting to append-to-end here — rather than loosening the validator — keeps
// the position contract intact for callers who do supply one, while making the common
// no-position case work. Only defaults when toDayId already resolves to a real day of this
// trip; a malformed/hallucinated toDayId is left alone so it still fails validation honestly.
function defaultMoveStopPosition(op, tripId) {
  if (Number.isInteger(op.position) && op.position >= 0) return op;
  if (typeof op.toDayId !== 'string' || !op.toDayId) return op;
  if (dayTripId(op.toDayId) !== tripId) return op;
  const count = getDb().prepare('SELECT COUNT(*) AS count FROM stops WHERE day_id = ?').get(op.toDayId).count;
  return { ...op, position: count };
}

// G5: sanitizes + stamps every add_stop op's placeVerified flag BEFORE validation, on
// copies of the caller's operations (never mutated in place). The server is the only
// authority on verification — any model-supplied placeVerified is stripped first, then
// re-stamped true only when the placeId resolves to a provenance === 'verified' catalogue
// row. The stamped array is what gets validated, stored in operations_json, and returned,
// so the SSE payload and listProposalsForTrip both carry the flag with no further plumbing
// (Wave 4's badge hook). Also defaults a missing move_stop.position — see
// defaultMoveStopPosition above.
export function sanitizeAndStampOperations(operations, tripId, rules) {
  if (!Array.isArray(operations)) return operations;
  return operations.map((op) => {
    if (!isPlainObject(op)) return op;
    if (op.action === 'move_stop') return rules.movePosition === 'required' ? defaultMoveStopPosition(op, tripId) : op;
    if (op.action !== 'add_stop') return op;
    const { placeVerified: _modelClaimedVerified, ...rest } = op;
    if (!Number.isInteger(rest.placeId)) return rest;
    const lookup = lookupGroundedPlace(rest.placeId, tripId);
    if (lookup.kind === 'ok' && lookup.place.provenance === 'verified') {
      return { ...rest, placeVerified: true };
    }
    return rest;
  });
}

// D-29-3: an explicit null means "absent" for every optional input, but the operation rules test key
// presence ('ref' in op), so the nulls are removed before anything is validated. Only the three levels
// that carry optionals are touched; anything that is not an object passes through so validation still
// reports it.
export function stripNullOptionals(operations) {
  if (!Array.isArray(operations)) return operations;
  const withoutNulls = (value) => (isPlainObject(value)
    ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null))
    : value);
  return operations.map((op) => {
    if (!isPlainObject(op)) return op;
    const cleaned = withoutNulls(op);
    if ('stop' in cleaned) cleaned.stop = withoutNulls(cleaned.stop);
    if ('fields' in cleaned) cleaned.fields = withoutNulls(cleaned.fields);
    return cleaned;
  });
}

// The one pipeline every set of operations goes through before it is accepted: sanitize + stamp,
// then validate. Returns the sanitized operations alongside the verdict so the caller stores
// exactly what was judged.
export function judgeOperations(operations, tripId, rules) {
  const sanitizedOperations = sanitizeAndStampOperations(operations, tripId, rules);
  return { sanitizedOperations, validation: validateOperations(sanitizedOperations, tripId, rules) };
}

// G5 grounded-add field mapping — mirrors DiscoveryPanel.jsx's handleAddToDay exactly
// (frontend/src/components/discovery/DiscoveryPanel.jsx:411-469), so an add backed
// by a catalogue place produces the identical stop input a manual Discovery add would.
// Preview-visible fields (title, type, time, note) come ONLY from the proposed
// stop — the preview the user approved must be what gets applied; lat/lng are never taken
// from the caller. Catalogue coordinates are trusted only for provenance === 'verified' rows
// — the same line serializePlaceRow draws (routes/discovery.js:47) — because those came
// through our own resolver pipeline; any other row gets no coordinate fields at all, so
// resolveCreateStopData's normal resolver runs against the location hints below. `place` is a catalogue
// row or a saved place's copy of one: the two tables share these column names.
function buildGroundedStopInput(op, place, { cityName, countryCode }) {
  const stop = op.stop;
  const aliases = JSON.parse(place.aliases_json || '[]');
  const base = {
    title: stop.title,
    type: stop.type,
    time: stop.time ?? null,
    note: stop.note ?? null,
    locationQuery: place.name,
    locationCity: cityName,
    locationCountry: countryCode || null,
    localName: place.local_name,
    locationAliases: [place.local_name, ...aliases].filter(Boolean),
    duration: stop.duration ?? place.estimated_duration,
    source: 'discovery',
    provenance: place.provenance,
    photoQuery: place.photo_query,
    sceneType: place.scene_type,
  };

  if (place.provenance === 'verified' && Number.isFinite(place.lat) && Number.isFinite(place.lng)) {
    return {
      ...base,
      lat: place.lat,
      lng: place.lng,
      coordinateSystem: 'wgs84',
      coordinateSource: 'places',
      locationStatus: 'resolved',
      providerId: place.provider_place_id,
    };
  }

  return base;
}

// Puts a stop at `position` (0-based, clamped to the end) in its day's display order, using
// reorderStops semantics (1-based sort_order, display order `sort_order ASC, created_at ASC`).
function placeStopAt(db, dayId, stopId, position) {
  const update = db.prepare('UPDATE stops SET sort_order = ? WHERE id = ?');
  const targetIds = db.prepare(
    'SELECT id FROM stops WHERE day_id = ? ORDER BY sort_order ASC, created_at ASC',
  ).all(dayId).map((r) => r.id);
  const without = targetIds.filter((id) => id !== stopId);
  const pos = Math.max(0, Math.min(position, without.length));
  without.splice(pos, 0, stopId);
  without.forEach((id, index) => update.run(index + 1, id));
}

// Sync move using reorderStops semantics — replaces the deleted raw-SQL move path (fact 6), so a
// moved stop lands exactly at `position` with no sort_order 0-vs-1 collision. A move with no
// position (MCP rules only) lands at the end of the target day.
function applyMove(db, op) {
  const fromRow = db.prepare('SELECT day_id FROM stops WHERE id = ?').get(op.stopId);
  const fromDayId = fromRow?.day_id ?? null;

  db.prepare('UPDATE stops SET day_id = ? WHERE id = ?').run(op.toDayId, op.stopId);
  placeStopAt(db, op.toDayId, op.stopId, op.position ?? Number.MAX_SAFE_INTEGER);

  if (fromDayId && fromDayId !== op.toDayId) {
    const update = db.prepare('UPDATE stops SET sort_order = ? WHERE id = ?');
    const srcIds = db.prepare(
      'SELECT id FROM stops WHERE day_id = ? ORDER BY sort_order ASC, created_at ASC',
    ).all(fromDayId).map((r) => r.id);
    srcIds.forEach((id, index) => update.run(index + 1, id));
  }
}

// The stop input an add_stop operation resolves with. One builder for the preview and the apply
// (D-39-16), so a pin reported at preview is the pin the apply looks up.
function buildAddStopInput(op, tripId, rules) {
  if (Number.isInteger(op.placeId)) {
    // Validation already confirmed this resolves 'ok' (active, in-scope).
    const { place, destinationRow } = lookupGroundedPlace(op.placeId, tripId);
    return buildGroundedStopInput(op, place, { cityName: destinationRow.display_name, countryCode: destinationRow.country_code });
  }
  if (typeof op.savedId === 'string') {
    const saved = findSavedPlaceForTrip(tripId, op.savedId);
    // A person can remove a save between the last validation and here.
    if (saved.kind !== 'ok') {
      throw Object.assign(new Error('A saved place in this draft was removed from the saves while it was being applied.'), { code: 'stale', status: 409 });
    }
    return buildGroundedStopInput(op, saved.place, saved);
  }
  return enrichStop(op.stop, rules.coordinateTag);
}

// The name an add_stop's pin is looked up by, for a message about that lookup.
export function lookupNameOf(op, tripId, rules) {
  return buildAddStopInput(op, tripId, rules).locationQuery;
}

function cancelled() {
  return Object.assign(new Error('cancelled'), { code: 'cancelled' });
}

// Resolve phase — ALL external calls (geocode, photos) happen here, before the caller's
// transaction, producing ready-to-write row data (fact 11). The operations must already have
// passed validateOperations. Adds resolve in operation order, then updates. `signal` aborts
// between stops; `onProgress({ done, total })` is awaited after each resolved stop.
//
// `days` (Map of dayId to a stand-in day row) resolves add_stop for days that are not written yet; the caller then wires each
// resolved stop to its real day before writeOperations. `claimedPhotoIds` is shared by a caller that resolves bookings too.
export async function resolveOperations({ userId, tripId, operations, rules, signal, onProgress, days = null, claimedPhotoIds = [] }) {
  const addOps = operations.filter((op) => op.action === 'add_stop');
  const removeOps = operations.filter((op) => op.action === 'remove_stop');
  const moveOps = operations.filter((op) => op.action === 'move_stop');
  const updateOps = operations.filter((op) => op.action === 'update_stop');
  const orderOps = operations.filter((op) => op.action === 'order_day');
  // One list shared by every resolve in this call: stops resolved here are not written until the caller's
  // transaction, so each resolve must see the photos the earlier ones picked.
  const photoOptions = { photoDescriptor: rules.photoDescriptor, claimedPhotoIds };
  const total = addOps.length + updateOps.length;
  let done = 0;
  const step = async () => {
    done += 1;
    if (onProgress) await onProgress({ done, total });
  };

  // Built before the first await, so a place that changes during the lookups cannot change what is added.
  const addInputs = addOps.map((op) => buildAddStopInput(op, tripId, rules));
  const resolvedAdds = [];
  for (const [index, op] of addOps.entries()) {
    if (signal?.aborted) throw cancelled();
    const data = await resolveCreateStopData(userId, op.dayId, addInputs[index], { ...photoOptions, day: days?.get(op.dayId) });
    resolvedAdds.push({ data, ref: op.ref ?? null, dayId: op.dayId, position: op.position ?? null });
    await step();
  }
  const resolvedUpdates = [];
  for (const op of updateOps) {
    if (signal?.aborted) throw cancelled();
    resolvedUpdates.push(await resolveUpdateStopData(userId, op.stopId, op.fields, photoOptions));
    await step();
  }

  return { removeOps, moveOps, resolvedUpdates, resolvedAdds, orderOps };
}

// D-39-16: the pin outcome of every stop the draft adds or can re-locate, resolved exactly as the
// apply would resolve it, with no photo lookup and no trip write. An update can only move a pin when
// its fields carry locationQuery or title; a bare move never re-resolves. The operations must already
// have passed validateOperations. `signal` aborts between stops; `onProgress({ done, total })` is
// awaited once before the first stop (done 0) and after each stop.
export async function previewPins({ userId, tripId, operations, rules, signal, onProgress }) {
  const db = getDb();
  const targets = operations
    .map((op, operationIndex) => ({ op, operationIndex }))
    .filter(({ op }) => op.action === 'add_stop'
      || (op.action === 'update_stop' && ('locationQuery' in op.fields || 'title' in op.fields)))
    // Built before the first await, as resolveOperations does.
    .map((target) => (target.op.action === 'add_stop' ? { ...target, input: buildAddStopInput(target.op, tripId, rules) } : target));
  const pins = [];
  // A starting {done: 0} call lets the caller send its first progress notification before the first lookup.
  if (onProgress) await onProgress({ done: 0, total: targets.length });
  for (const { op, operationIndex, input } of targets) {
    if (signal?.aborted) throw cancelled();
    let location;
    let lookup;
    let title;
    if (op.action === 'add_stop') {
      location = await previewStopLocation(userId, { dayId: op.dayId, input });
      title = op.stop.title;
      // A verified catalogue place carries trusted coordinates, so no provider request is made for it.
      lookup = input.coordinateSource === 'places' && input.lat != null && input.lng != null ? 'catalogue' : 'resolver';
    } else {
      const existing = db.prepare('SELECT title, location_status FROM stops WHERE id = ?').get(op.stopId);
      location = await previewStopLocation(userId, { stopId: op.stopId, input: op.fields });
      title = op.fields.title ?? existing.title;
      // Plan 25: a user-confirmed pin is kept whatever the new query says.
      lookup = existing.location_status === 'user_confirmed' ? 'kept_user_pin' : 'resolver';
    }
    pins.push({
      operationIndex,
      action: op.action,
      ref: op.action === 'add_stop' ? (op.ref ?? null) : null,
      stopId: op.action === 'update_stop' ? op.stopId : null,
      title,
      pin: location.lat != null && location.lng != null ? 'pinned' : 'no_pin',
      locationStatus: location.locationStatus,
      resolvedName: location.resolvedName ?? null,
      lookup,
    });
    if (onProgress) await onProgress({ done: pins.length, total: targets.length });
  }
  return pins;
}

// Write phase — synchronous, database only, and only ever correct inside the caller's single
// transaction: removes first, then moves, then updates, then adds (each at its position when
// given), then day orders (D-39-5: a ref names a stop added in this same set). Any throw rolls the
// whole thing back, leaving the trip untouched (D4 atomicity).
export function writeOperations(db, userId, resolved) {
  if (!db.inTransaction) {
    throw new Error('writeOperations must run inside the caller\'s transaction.');
  }
  for (const op of resolved.removeOps) deleteStop(userId, op.stopId);
  for (const op of resolved.moveOps) applyMove(db, op);
  const updatedStopIds = resolved.resolvedUpdates.map((update) => writeUpdateStop(update).id);

  const createdStops = [];
  const idByRef = new Map();
  for (const add of resolved.resolvedAdds) {
    const stop = writeCreateStop(add.data);
    if (add.position !== null) placeStopAt(db, add.dayId, stop.id, add.position);
    if (add.ref !== null) idByRef.set(add.ref, stop.id);
    createdStops.push({
      ref: add.ref,
      stopId: stop.id,
      locationStatus: stop.locationStatus,
      title: stop.title,
      pinned: stop.lat != null && stop.lng != null,
    });
  }

  const setOrder = db.prepare('UPDATE stops SET sort_order = ? WHERE id = ?');
  for (const op of resolved.orderOps) {
    op.order
      .map((entry) => (typeof entry === 'string' ? entry : idByRef.get(entry.ref)))
      .forEach((stopId, index) => setOrder.run(index + 1, stopId));
  }

  return {
    createdStops,
    removedStopIds: resolved.removeOps.map((op) => op.stopId),
    movedStopIds: resolved.moveOps.map((op) => op.stopId),
    updatedStopIds,
    orderedDayIds: resolved.orderOps.map((op) => op.dayId),
  };
}
