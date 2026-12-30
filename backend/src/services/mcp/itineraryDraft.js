// Plan 39 W2: the itinerary draft kind of the hosted MCP. prepareItineraryDraft judges one batch of
// stop operations against the trip, checks every new or re-located pin by name (D-39-16) and stores the
// preview; applyItineraryDraft re-judges it, checks the fingerprint, resolves, and writes the whole
// batch in one transaction (D-28-3). The rules, resolve and write phases are the shared
// itineraryOps.js module (D-39-7) under MCP_RULES; nothing here calls a model (D-28-9, D-39-4).
import { createHash } from 'crypto';
import { getDb } from '../../db/database.js';
import { assertTripAccess } from '../trips.js';
import {
  MCP_RULES,
  computeLossWarnings,
  computeTripFingerprint,
  isPlainObject,
  judgeOperations,
  lookupNameOf,
  previewPins,
  resolveOperations,
  stripNullOptionals,
  validateOperations,
  writeOperations,
} from '../itineraryOps.js';
import { createDraft, findDraftByIdempotencyKey, markDraftStatus } from './drafts.js';
import { clockInWords, dayInWords, listInWords, sharedYear } from '../../utils/dateWords.js';
import { summarizeIssues } from './validate.js';
import { describeClosedDraft, plural, quote, sentences } from './words.js';

function coded(message, code, status, extra = {}) {
  return Object.assign(new Error(message), { code, status, ...extra });
}

// D-39-8: the trip's structural fingerprint plus the content of every stop the draft targets, so an
// in-app edit of a targeted stop (or any reorder) makes the draft stale, while an edit of a stop the
// draft never touches does not. computeTripFingerprint and computeBookingFingerprint stay unchanged
// (Plan 11 D3, F-28-10): this one composes the first and does not widen it.
export function computeItineraryFingerprint(tripId, operations) {
  const targeted = new Set();
  for (const op of operations) {
    if (!isPlainObject(op)) continue;
    if (['update_stop', 'move_stop', 'remove_stop'].includes(op.action) && typeof op.stopId === 'string') {
      targeted.add(op.stopId);
    }
    if (op.action === 'order_day' && Array.isArray(op.order)) {
      for (const entry of op.order) if (typeof entry === 'string') targeted.add(entry);
    }
  }
  const db = getDb();
  const read = db.prepare('SELECT id, title, note, time, type, duration FROM stops WHERE id = ?');
  const parts = [...targeted].sort().map((id) => {
    const row = read.get(id);
    if (!row) return `${id}|missing`;
    return `${row.id}|${row.title ?? ''}|${row.note ?? ''}|${row.time ?? ''}|${row.type ?? ''}|${row.duration ?? ''}`;
  });
  return createHash('sha256').update(`${computeTripFingerprint(tripId)}::${parts.join(';')}`).digest('hex');
}

// D-39-18: null means "absent" on the wire (D-29-3), so "no time" has its own word. This runs after
// stripNullOptionals, which keeps a wire null as "unchanged", and turns "flexible" into the internal
// null that the shared rules and the stop write read as "clear the time". The caller's objects are copied.
export const FLEXIBLE_TIME = 'flexible';
export function translateFlexibleTime(operations) {
  if (!Array.isArray(operations)) return operations;
  const withTime = (value) => (isPlainObject(value) && value.time === FLEXIBLE_TIME ? { ...value, time: null } : value);
  return operations.map((op) => {
    if (!isPlainObject(op)) return op;
    if (op.action === 'add_stop' && 'stop' in op) return { ...op, stop: withTime(op.stop) };
    if (op.action === 'update_stop' && 'fields' in op) return { ...op, fields: withTime(op.fields) };
    return op;
  });
}

// What each operation names, read from the trip, for the preview's operations list and summary. A
// target that does not exist (a blocked draft) reads as null rather than failing.
function describeOperations(operations, tripId) {
  const db = getDb();
  const stopTitle = db.prepare(`
    SELECT s.title, s.time FROM stops s JOIN days d ON d.id = s.day_id WHERE s.id = ? AND d.trip_id = ?
  `);
  const dayDate = db.prepare('SELECT date FROM days WHERE id = ? AND trip_id = ?');
  return operations.map((op, index) => {
    if (!isPlainObject(op)) return { index, action: null };
    const base = { index, action: typeof op.action === 'string' ? op.action : null };
    if (op.action === 'add_stop') {
      return { ...base, ref: op.ref ?? null, dayId: op.dayId ?? null, title: op.stop?.title ?? null };
    }
    if (op.action === 'order_day') {
      return { ...base, dayId: op.dayId ?? null, date: dayDate.get(op.dayId, tripId)?.date ?? null, entries: Array.isArray(op.order) ? op.order.length : 0 };
    }
    const currentStop = stopTitle.get(op.stopId, tripId);
    const current = currentStop?.title ?? null;
    if (op.action === 'update_stop') {
      const descriptor = { ...base, stopId: op.stopId ?? null, title: op.fields?.title ?? current, fields: isPlainObject(op.fields) ? Object.keys(op.fields) : [] };
      if (isPlainObject(op.fields) && 'time' in op.fields) descriptor.time = { from: currentStop?.time ?? null, to: op.fields.time };
      return descriptor;
    }
    if (op.action === 'move_stop') {
      return { ...base, stopId: op.stopId ?? null, title: current, toDayId: op.toDayId ?? null };
    }
    return { ...base, stopId: op.stopId ?? null, title: current };
  });
}

const FIELD_WORDS = { title: 'name', type: 'type', note: 'note', duration: 'length', locationQuery: 'place on the map' };
const timeWords = (time) => (time ? clockInWords(time) : 'no set time');

// D-29-2 / D-29-4, D-45-5: the count, then every removed, added, changed, moved and ordered item by name with its day, then every
// issue. Facts only.
function summarizeItineraryDraft({ trip, operations, descriptors, pins, issues, pinsChecked }) {
  const of = (action) => descriptors.filter((d) => d.action === action);
  const titles = (list) => listInWords(list.map((d) => quote(d.title)));
  const pinOf = (descriptor) => pins.find((pin) => pin.operationIndex === descriptor.index);
  const readDate = getDb().prepare('SELECT date FROM days WHERE id = ? AND trip_id = ?');
  const knownYear = sharedYear(trip.start_date, trip.end_date);
  const dayOf = (dayId) => {
    const date = typeof dayId === 'string' ? readDate.get(dayId, trip.id)?.date : null;
    return date ? dayInWords(date, { knownYear }) : null;
  };
  // Items for one day are said together: "adds to Thu 8 Apr: …".
  const byDay = (list, key) => {
    const groups = new Map();
    for (const d of list) groups.set(d[key], [...(groups.get(d[key]) ?? []), d]);
    return [...groups].map(([dayId, items]) => ({ day: dayOf(dayId), items }));
  };

  const parts = [`${plural(operations.length, 'operation')} for ${quote(trip.title)}`];
  if (of('remove_stop').length) parts.push(`removes ${titles(of('remove_stop'))}`);
  for (const { day, items } of byDay(of('add_stop'), 'dayId')) {
    parts.push(`adds${day ? ` to ${day}` : ''}: ${items.map((d) => {
      const pin = pinOf(d);
      return `${quote(d.title)}${pin ? ` (${pin.pin === 'pinned' ? 'pinned' : 'no pin'})` : ''}`;
    }).join(', ')}`);
  }
  for (const d of of('update_stop')) {
    const changed = d.fields.filter((field) => field !== 'time').map((field) => FIELD_WORDS[field] ?? field);
    const notes = [
      d.time ? `${timeWords(d.time.to)} (${d.time.from ? `was ${timeWords(d.time.from)}` : 'no set time before'})` : null,
      changed.length ? `new ${listInWords(changed)}` : null,
      pinOf(d)?.pin === 'no_pin' ? 'no pin' : null,
    ].filter(Boolean);
    parts.push(`changes ${quote(d.title)}${notes.length ? `: ${notes.join(', ')}` : ''}`);
  }
  for (const { day, items } of byDay(of('move_stop'), 'toDayId')) parts.push(`moves ${titles(items)}${day ? ` to ${day}` : ''}`);
  const ordered = of('order_day').map((d) => dayOf(d.dayId)).filter(Boolean);
  if (ordered.length) parts.push(`sets the order of ${listInWords(ordered)}`);
  if (!pinsChecked) parts.push('pins were not checked, because this cannot be applied');
  parts.push(...summarizeIssues(issues));
  return sentences(parts);
}

// Plan 11 D5 loss warnings, narrowed to what an MCP operation can actually lose. A remove loses the
// stop's note and a user-chosen photo. An update loses only the note, and only when it sends a
// different one: MCP_RULES has no photo field, and a user-chosen photo survives a title or type change
// (Plan 10 Wave 4). computeLossWarnings keeps the co-pilot's broader rule unchanged.
function mcpLossWarnings(operations, tripId) {
  const indexByStop = new Map();
  operations.forEach((op, index) => {
    if (op.action === 'remove_stop' || op.action === 'update_stop') indexByStop.set(op.stopId, index);
  });
  const db = getDb();
  const readNote = db.prepare('SELECT note FROM stops WHERE id = ?');
  return computeLossWarnings(operations, tripId).flatMap((warning) => {
    const operationIndex = indexByStop.get(warning.stopId);
    if (warning.action === 'remove_stop') return [{ ...warning, operationIndex }];
    const fields = operations[operationIndex].fields;
    if (!('note' in fields) || !warning.losses.includes('note')) return [];
    if (fields.note === readNote.get(warning.stopId)?.note) return [];
    return [{ ...warning, losses: ['note'], operationIndex }];
  });
}

function blockerIssues(validation) {
  if (validation.ok) return [];
  return validation.issues.map((issue) => ({ ...issue, severity: 'blocker' }));
}

// The preview object a client receives, built from what a draft row stores so a replay is exact.
function previewFromDraft(draft, { reused }) {
  const effects = draft.plannedEffects;
  return {
    draftId: draft.id,
    expiresAt: draft.expiresAt,
    draftStatus: draft.status,
    kind: 'itinerary',
    tripId: draft.tripId,
    operations: effects.operations,
    pins: effects.pins,
    lossWarnings: effects.lossWarnings,
    counts: effects.counts,
    issues: draft.issues,
    applyAllowed: effects.applyAllowed,
    summary: effects.summary,
    ...(reused ? { reused: true } : {}),
  };
}

export async function prepareItineraryDraft({ userId, tokenId, idempotencyKey, tripId, operations, signal, report = async () => {} }) {
  // The idempotency lookup comes first: a retried call must see the original preview without any
  // lookup running again (the pin check is the slow, provider-bound part).
  const existing = findDraftByIdempotencyKey(userId, idempotencyKey);
  if (existing) {
    if (existing.kind !== 'itinerary') {
      throw coded(
        `The idempotencyKey belongs to an existing ${existing.kind} draft, not an itinerary draft.`,
        'idempotency_key_in_use',
        409,
      );
    }
    return previewFromDraft(existing, { reused: true });
  }

  let trip;
  try {
    trip = assertTripAccess(userId, tripId);
  } catch (error) {
    if (error.status === 404) throw coded('Trip not found.', 'not_found', 404);
    throw error;
  }

  const { sanitizedOperations, validation } = judgeOperations(translateFlexibleTime(stripNullOptionals(operations)), tripId, MCP_RULES);
  const blockers = blockerIssues(validation);
  const issues = [...blockers];
  let pins = [];
  let lossWarnings = [];

  if (blockers.length === 0) {
    // Read before the lookups, for the no_pin messages: a cited place is looked up by its own name, not the stop's title.
    const lookupNames = sanitizedOperations.map((op) => (op.action === 'add_stop' ? lookupNameOf(op, tripId, MCP_RULES) : op.fields?.locationQuery));
    // The first notification goes out before the first provider request (F-28-14(b)); previewPins
    // sends it as its starting {done: 0} progress call.
    pins = await previewPins({
      userId,
      tripId,
      operations: sanitizedOperations,
      rules: MCP_RULES,
      signal,
      onProgress: ({ done, total }) => report({
        progress: done,
        total,
        message: done === 0 ? `Checking ${plural(total, 'pin')}…` : `Checked pin ${done} of ${total}.`,
      }),
    });
    lossWarnings = mcpLossWarnings(sanitizedOperations, tripId);
    for (const warning of lossWarnings) {
      issues.push({
        severity: 'warning',
        code: 'loss_warning',
        operationIndex: warning.operationIndex,
        field: `operations[${warning.operationIndex}]`,
        message: warning.action === 'remove_stop'
          ? `Removing ${quote(warning.stopTitle)} deletes its ${warning.losses.join(' and ')}.`
          : `Updating ${quote(warning.stopTitle)} replaces its existing note.`,
      });
    }
    for (const pin of pins.filter((entry) => entry.pin === 'no_pin')) {
      const looked = lookupNames[pin.operationIndex] ?? pin.title;
      issues.push({
        severity: 'warning',
        code: 'no_pin',
        operationIndex: pin.operationIndex,
        field: `operations[${pin.operationIndex}]`,
        message: `${quote(pin.title)} would be saved with no pin: the lookup for "${looked}" found no matching place.`,
      });
    }
  }

  const applyAllowed = blockers.length === 0;
  const descriptors = describeOperations(sanitizedOperations, tripId);
  const counts = {
    operations: sanitizedOperations.length,
    added: descriptors.filter((d) => d.action === 'add_stop').length,
    updated: descriptors.filter((d) => d.action === 'update_stop').length,
    moved: descriptors.filter((d) => d.action === 'move_stop').length,
    removed: descriptors.filter((d) => d.action === 'remove_stop').length,
    ordered: descriptors.filter((d) => d.action === 'order_day').length,
    pinned: pins.filter((pin) => pin.pin === 'pinned').length,
    noPin: pins.filter((pin) => pin.pin === 'no_pin').length,
  };
  const summary = summarizeItineraryDraft({
    trip,
    operations: sanitizedOperations,
    descriptors,
    pins,
    issues,
    pinsChecked: applyAllowed,
  });

  // Only a draft that can apply gets a fingerprint; a blocked one is refused again at apply.
  const draft = createDraft({
    userId,
    tokenId,
    idempotencyKey,
    kind: 'itinerary',
    target: { tripId },
    bookings: [],
    issues,
    plannedEffects: { operations: descriptors, pins, lossWarnings, counts, applyAllowed, summary },
    source: { kind: 'manual' },
    tripId,
    fingerprint: applyAllowed ? computeItineraryFingerprint(tripId, sanitizedOperations) : null,
    operations: sanitizedOperations,
  });
  return previewFromDraft(draft, { reused: draft.reused });
}

const STALE_REASON = describeClosedDraft({ status: 'stale' });

export async function applyItineraryDraft({ userId, draft, report = async () => {}, signal }) {
  const tripId = draft.tripId;
  const operations = draft.operations;

  try {
    assertTripAccess(userId, tripId);
  } catch (error) {
    // Access revoked or the trip deleted since prepare: never leak more than the not_found code.
    if (error.status === 404) {
      markDraftStatus(draft.id, 'invalid', 'Trip not found.');
      throw coded('Trip not found.', 'not_found', 404);
    }
    throw error;
  }

  // Re-judge the stored operations against the trip as it is now, and carry forward every blocker
  // recorded at prepare time.
  const blockers = [
    ...draft.issues.filter((issue) => issue.severity === 'blocker'),
    ...blockerIssues(validateOperations(operations, tripId, MCP_RULES)),
  ];
  if (blockers.length > 0) {
    markDraftStatus(draft.id, 'invalid', blockers[0].message);
    throw coded('This draft has a blocking issue and cannot be applied.', 'apply_refused', 422, { issues: blockers });
  }

  if (computeItineraryFingerprint(tripId, operations) !== draft.bookingFingerprint) {
    markDraftStatus(draft.id, 'stale', STALE_REASON);
    throw coded(STALE_REASON, 'stale', 409);
  }

  const total = operations.filter((op) => op.action === 'add_stop' || op.action === 'update_stop').length;
  // The first notification goes out before any provider request (F-28-14(b)).
  await report({ progress: 0, total, message: `Resolving ${plural(total, 'stop')}…` });
  const resolved = await resolveOperations({
    userId,
    tripId,
    operations,
    rules: MCP_RULES,
    signal,
    onProgress: ({ done, total: of }) => report({ progress: done, total: of, message: `Resolved stop ${done} of ${of}.` }),
  });

  const appliedAt = new Date().toISOString();
  const db = getDb();
  const applyTxn = db.transaction(() => {
    // D-39-8: checked again inside the write transaction, so an edit made during the resolve phase
    // cannot be overwritten. The transaction rolls back when this throws.
    if (computeItineraryFingerprint(tripId, operations) !== draft.bookingFingerprint) {
      throw coded(STALE_REASON, 'stale', 409);
    }
    const written = writeOperations(db, userId, resolved);
    const result = {
      status: 'applied',
      kind: 'itinerary',
      tripId,
      created: written.createdStops.map((stop) => ({
        ref: stop.ref,
        stopId: stop.stopId,
        title: stop.title,
        locationStatus: stop.locationStatus,
        pinned: stop.pinned,
      })),
      removedStopIds: written.removedStopIds,
      movedStopIds: written.movedStopIds,
      updatedStopIds: written.updatedStopIds,
      orderedDayIds: written.orderedDayIds,
    };
    markDraftStatus(draft.id, 'applied', null, { resultJson: JSON.stringify(result), appliedAt });
    return result;
  });

  try {
    return applyTxn();
  } catch (error) {
    // The transaction has rolled back, so the status flip happens outside it. Any other failure
    // leaves the draft pending and is rethrown unchanged.
    if (error.code === 'stale') markDraftStatus(draft.id, 'stale', STALE_REASON);
    throw error;
  }
}
