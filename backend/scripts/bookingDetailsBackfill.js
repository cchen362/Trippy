// One-off: move old booking detail keys to the names Plan 40 shows (Plan 40 W1b).
// Plan 40 W1 named one list of booking details (bookingDetails.js). Bookings written before it hold
// some details under older names the app does not show (flight `class`, hotel `room`, `notes`, an
// import's `seatClass` on a flight or hotel, `transfer`), flights titled "EK007" carry no carrierCode
// or flightNumber, and a flight with a stored provider payload carries its terminals only there.
//
// Usage (run from backend/):
//   node scripts/bookingDetailsBackfill.js          (dry-run: prints only)
//   node scripts/bookingDetailsBackfill.js --apply  (writes, in one transaction)
//
// D-40-18 (Plan 40): a flight's cabin holds the cabin only; the fare type or booking class goes in fare.
// D-40-15 (Plan 40): the owner's renames and the transfer-into-note move.
// Plan 40 W1b: the designator from the title and the terminals from a stored provider payload.
// D-40-12 (Plan 40): the departure terminal goes in terminal_or_station, the arrival terminal in arrivalTerminal.
// D-40-5 (Plan 40): never write an empty or placeholder detail; an empty source key is only removed.
// D-40-7 (Plan 40): no field is ever filled from a document; only stored booking data is read.
// D-40-6 (Plan 40): airlineName is never written here; the booking mapper resolves it at read time.
// It never overwrites a different value: a clash is listed as a conflict and --apply refuses while
// one is unresolved. It writes only bookings.details_json and bookings.terminal_or_station, directly
// (never through updateBooking, which re-syncs stops). A second run reports "already correct".

import { pathToFileURL } from 'url';
import { config } from '../src/config.js';
import { initDb, getDb } from '../src/db/database.js';
import { normalizeFlightDetails } from '../src/services/lookups.js';
import { unlistedDetailKeys } from '../src/services/bookingDetails.js';

// Source -> target, per booking type (a flight's class and seatClass go through the cabin split below). `notes` -> `note` applies to every type (listed last).
const RENAMES_BY_TYPE = Object.freeze({
  hotel: Object.freeze([['room', 'roomType'], ['seatClass', 'roomType']]),
});
const ALL_TYPE_RENAMES = Object.freeze([['notes', 'note']]);

// D-40-18 (Plan 40): the cabin words a flight's cabin value may start with, longest first.
const CABIN_WORDS = Object.freeze(['Premium Economy', 'Economy', 'Business', 'First']);
const FLIGHT_CABIN_SOURCES = Object.freeze(['class', 'seatClass']);

// A cabin word at the start, optionally with the word "class" or "cabin" that names it ("Economy Class",
// "First-class"), ending at a word boundary. Longest cabin word first, so "Premium Economy" is never read as Premium + Economy.
const CABIN_RE = new RegExp(
  `^(${CABIN_WORDS.map((w) => w.replace(' ', '\\s+')).join('|')})(?:[\\s-]+(?:class|cabin))?(?![\\p{L}\\p{N}])`,
  'iu',
);

// Splits "Business Flex" into { cabin: 'Business', fare: 'Flex' } and "Economy (X)" into Economy + X.
// The cabin keeps its printed words ("Economy Class"); "class" or "cabin" is never read as a fare.
// Returns null when the value does not start with a cabin word followed by a word boundary.
export function splitCabin(value) {
  const text = String(value ?? '').trim();
  const match = CABIN_RE.exec(text);
  if (!match) return null;
  let rest = text.slice(match[0].length).replace(/^[\s\-–—,/:|·]+/u, '').trim();
  const wrapped = /^\(([^()]*)\)$/.exec(rest);
  if (wrapped) rest = wrapped[1].trim();
  return { cabin: match[0], fare: rest === '' ? null : rest };
}

const sameText = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPresent = (v) => typeof v === 'string' && v.trim() !== '';
const show = (v) => (v === undefined || v === null ? '(none)' : JSON.stringify(v));

function requireStringOrNull(row, details, key) {
  const v = details[key];
  if (v !== undefined && v !== null && typeof v !== 'string') {
    throw new Error(`booking ${row.id} (${row.title}) holds a non-text ${key} (${JSON.stringify(v)}) — refusing`);
  }
}

function terminalText(row, value, where) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new Error(`booking ${row.id} (${row.title}) holds a non-text ${where} (${JSON.stringify(value)}) — refusing`);
  }
  const text = String(value);
  return text.trim() === '' ? null : text;
}

// Applies every rule to one booking. Returns { details, originalSerialized, terminal, lines, conflicts }.
function backfillBooking(row, tripTitle) {
  let details;
  try {
    details = row.details_json ? JSON.parse(row.details_json) : {};
  } catch {
    throw new Error(`booking ${row.id} (${row.title}) has details_json that is not valid JSON — refusing`);
  }
  if (!isPlainObject(details)) {
    throw new Error(`booking ${row.id} (${row.title}) has details_json that is not an object — refusing`);
  }

  const originalSerialized = JSON.stringify(details);
  const lines = [];
  const conflicts = [];
  let terminal = row.terminal_or_station;

  // 1. Renames (type-specific first, then notes -> note).
  const renames = [...(RENAMES_BY_TYPE[row.type] || []), ...ALL_TYPE_RENAMES];
  for (const [source, target] of renames) {
    requireStringOrNull(row, details, source);
    requireStringOrNull(row, details, target);
    if (!(source in details)) continue;
    const value = details[source];
    if (!isPresent(value)) {
      delete details[source];
      lines.push(`${source} removed (empty)`);
    } else if (!isPresent(details[target])) {
      details[target] = value;
      delete details[source];
      lines.push(`${source} -> ${target}: ${show(value)}`);
    } else if (details[target].trim() === value.trim()) {
      delete details[source];
      lines.push(`${source} removed (same as ${target})`);
    } else {
      conflicts.push({
        bookingId: row.id, tripTitle, title: row.title,
        sourceKey: source, sourceValue: value, targetKey: target, targetValue: details[target],
        reason: 'different value',
      });
    }
  }

  // 1b. A flight's class and seatClass: split into cabin and fare (D-40-18), then a combined cabin already held.
  if (row.type === 'flight') {
    requireStringOrNull(row, details, 'cabin');
    requireStringOrNull(row, details, 'fare');
    const conflict = (sourceKey, sourceValue, targetKey, reason) => conflicts.push({
      bookingId: row.id, tripTitle, title: row.title, sourceKey, sourceValue, targetKey,
      targetValue: details[targetKey] ?? null, reason,
    });
    for (const source of FLIGHT_CABIN_SOURCES) {
      requireStringOrNull(row, details, source);
      if (!(source in details)) continue;
      const value = details[source];
      if (!isPresent(value)) {
        delete details[source];
        lines.push(`${source} removed (empty)`);
        continue;
      }
      const split = splitCabin(value);
      if (!split) {
        conflict(source, value, 'cabin', 'no cabin word');
        continue;
      }
      // A held combined cabin ('Business Flex') is compared by its cabin part; the later split moves its fare.
      const heldCabin = isPresent(details.cabin) ? (splitCabin(details.cabin)?.cabin ?? details.cabin) : null;
      const cabinClash = heldCabin !== null && !sameText(heldCabin, split.cabin);
      const fareClash = split.fare !== null && isPresent(details.fare) && !sameText(details.fare, split.fare);
      if (cabinClash) conflict(source, value, 'cabin', 'different value');
      if (fareClash) conflict(source, value, 'fare', 'different value');
      if (cabinClash || fareClash) continue;
      const parts = [];
      if (!isPresent(details.cabin)) {
        details.cabin = split.cabin;
        parts.push(`cabin: ${show(split.cabin)}`);
      }
      if (split.fare !== null && !isPresent(details.fare)) {
        details.fare = split.fare;
        parts.push(`fare: ${show(split.fare)}`);
      }
      delete details[source];
      lines.push(parts.length > 0 ? `${source} -> ${parts.join(', ')}` : `${source} removed (same as cabin)`);
    }
    if (isPresent(details.cabin)) {
      const held = splitCabin(details.cabin);
      if (held && held.fare !== null) {
        if (!isPresent(details.fare)) {
          lines.push(`cabin split: ${show(details.cabin)} -> cabin ${show(held.cabin)}, fare ${show(held.fare)}`);
          details.cabin = held.cabin;
          details.fare = held.fare;
        } else if (sameText(details.fare, held.fare)) {
          lines.push(`cabin split: ${show(details.cabin)} -> cabin ${show(held.cabin)} (fare already ${show(details.fare)})`);
          details.cabin = held.cabin;
        } else {
          conflict('cabin', details.cabin, 'fare', 'different value');
        }
      }
    }
  }

  // 2. transfer -> a "Transfer: ..." line of note.
  requireStringOrNull(row, details, 'note');
  requireStringOrNull(row, details, 'transfer');
  if ('transfer' in details) {
    const value = details.transfer;
    if (isPresent(value)) {
      const line = `Transfer: ${value}`;
      if (!isPresent(details.note)) {
        details.note = line;
        lines.push(`transfer appended to note: ${show(line)}`);
      } else if (details.note.split('\n').includes(line)) {
        lines.push(`transfer already in note: ${show(line)}`);
      } else {
        details.note = `${details.note}\n${line}`;
        lines.push(`transfer appended to note: ${show(line)}`);
      }
    } else {
      lines.push('transfer removed (empty)');
    }
    delete details.transfer;
  }

  if (row.type === 'flight') {
    // 3. Designator from the title (never airlineName: resolved at read time).
    const beforeCarrier = details.carrierCode;
    const beforeNumber = details.flightNumber;
    details = normalizeFlightDetails(details, { title: row.title });
    if (details.carrierCode !== beforeCarrier) lines.push(`carrierCode: ${show(beforeCarrier)} -> ${show(details.carrierCode)}`);
    if (details.flightNumber !== beforeNumber) lines.push(`flightNumber: ${show(beforeNumber)} -> ${show(details.flightNumber)}`);

    // 4. Terminals from a stored provider payload; a held value always wins.
    requireStringOrNull(row, details, 'arrivalTerminal');
    if (isPlainObject(details.providerPayload)) {
      const dep = terminalText(row, details.providerPayload.departure?.terminal, 'providerPayload departure terminal');
      const arr = terminalText(row, details.providerPayload.arrival?.terminal, 'providerPayload arrival terminal');
      if (dep && !isPresent(terminal)) {
        lines.push(`terminal_or_station: ${show(terminal)} -> ${show(dep)} (from providerPayload)`);
        terminal = dep;
      }
      if (arr && !isPresent(details.arrivalTerminal)) {
        lines.push(`arrivalTerminal: ${show(details.arrivalTerminal)} -> ${show(arr)} (from providerPayload)`);
        details.arrivalTerminal = arr;
      }
    }
  }

  return { details, originalSerialized, terminal, lines, conflicts };
}

// Reads every booking and returns what it would write; throws, naming the booking, on any surprise.
export function planBackfill(db) {
  const rows = db.prepare(
    `SELECT b.id, b.trip_id, b.type, b.title, b.terminal_or_station, b.details_json, t.title AS trip_title
       FROM bookings b JOIN trips t ON t.id = b.trip_id
      ORDER BY t.title, b.id`,
  ).all();

  const changes = [];
  const conflicts = [];
  const unlisted = [];
  for (const row of rows) {
    const result = backfillBooking(row, row.trip_title);
    conflicts.push(...result.conflicts);

    const afterJson = JSON.stringify(result.details);
    if (afterJson !== result.originalSerialized || (result.terminal ?? null) !== (row.terminal_or_station ?? null)) {
      changes.push({
        id: row.id,
        tripTitle: row.trip_title,
        type: row.type,
        title: row.title,
        before: { detailsJson: row.details_json, terminalOrStation: row.terminal_or_station },
        after: { detailsJson: afterJson, terminalOrStation: result.terminal ?? null },
        lines: result.lines,
      });
    }

    const keys = unlistedDetailKeys(row.type, result.details);
    if (keys.length > 0) unlisted.push({ id: row.id, tripTitle: row.trip_title, title: row.title, type: row.type, keys });
  }
  return { scanned: rows.length, changes, conflicts, unlisted };
}

export function applyBackfill(db, plan) {
  if (plan.conflicts.length > 0) {
    throw new Error(`${plan.conflicts.length} conflict(s) unresolved — refusing to write`);
  }
  db.transaction(() => {
    const read = db.prepare('SELECT details_json, terminal_or_station FROM bookings WHERE id = ?');
    const update = db.prepare('UPDATE bookings SET details_json = ?, terminal_or_station = ? WHERE id = ?');
    for (const change of plan.changes) {
      const current = read.get(change.id);
      if (!current
        || current.details_json !== change.before.detailsJson
        || (current.terminal_or_station ?? null) !== (change.before.terminalOrStation ?? null)) {
        throw new Error(`booking ${change.id} (${change.title}) changed since the plan was made — refusing`);
      }
      update.run(change.after.detailsJson, change.after.terminalOrStation, change.id);
    }
  })();
}

function printPlan(plan) {
  for (const c of plan.changes) {
    console.log(`${c.tripTitle} | ${c.type} | ${c.title} | ${c.id}`);
    for (const line of c.lines) console.log(`    ${line}`);
    console.log(`    before: ${c.before.detailsJson}`);
    console.log(`    after:  ${c.after.detailsJson}`);
    if ((c.before.terminalOrStation ?? null) !== (c.after.terminalOrStation ?? null)) {
      console.log(`    terminal before: ${show(c.before.terminalOrStation)}`);
      console.log(`    terminal after:  ${show(c.after.terminalOrStation)}`);
    }
  }
  console.log('');
  if (plan.conflicts.length === 0) {
    console.log('Conflicts: none');
  } else {
    console.log('Conflicts (owner to resolve; left untouched):');
    for (const k of plan.conflicts) {
      console.log(`  ${k.tripTitle} | ${k.title} | ${k.bookingId}: ${k.sourceKey}=${show(k.sourceValue)} vs ${k.targetKey}=${show(k.targetValue)} (${k.reason})`);
    }
  }
  console.log('');
  console.log('Unlisted keys left in place:');
  if (plan.unlisted.length === 0) console.log('  none');
  for (const u of plan.unlisted) console.log(`  ${u.tripTitle} | ${u.type} | ${u.title} | ${u.id}: ${u.keys.join(', ')}`);
  console.log('');
  console.log(`Summary: ${plan.scanned} booking(s) scanned, ${plan.changes.length} changed, ${plan.conflicts.length} conflict(s).`);
}

function main() {
  const apply = process.argv.includes('--apply');
  // Named first: backend/.env overrides a DB_PATH set in the shell, so the operator reads which
  // database this run opened instead of assuming it.
  console.log(`[bookingDetailsBackfill] database: ${config.dbPath}`);
  initDb(config.dbPath);
  const db = getDb();
  const plan = planBackfill(db);
  printPlan(plan);
  if (plan.changes.length === 0 && plan.conflicts.length === 0) {
    console.log('[bookingDetailsBackfill] already correct; nothing to write.');
  } else if (apply && plan.conflicts.length > 0) {
    console.error('[bookingDetailsBackfill] refusing to write: resolve the conflicts above first.');
    process.exit(1);
  } else if (apply) {
    applyBackfill(db, plan);
    console.log(`[bookingDetailsBackfill] wrote ${plan.changes.length} booking(s).`);
  } else {
    console.log('[bookingDetailsBackfill] dry run: no writes made. Re-run with --apply to write.');
  }
}

// Windows-safe entry-point check (see refetchCjkBookingEvidence.js).
const isMainModule = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  try {
    main();
  } catch (err) {
    console.error('[bookingDetailsBackfill] fatal error:', err.message);
    process.exit(1);
  }
}
