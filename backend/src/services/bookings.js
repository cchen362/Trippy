import { getDb } from '../db/database.js';
import { syncStopWithBooking } from './stops.js';
import { assertBookingAccess, assertTripAccess } from './trips.js';
import { resolveBookingDocuments } from './documents.js';
import { resolveAirlineName } from './airlines.js';
import { normalizeFlightDetails } from './lookups.js';
import { prepareExpenseCreate, insertPreparedExpense, finalizeExpenseCreate } from './expenses.js';

function parseJson(value) {
  if (!value) return {};
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

export function formatBooking(row, expenseSummary = null) {
  const detailsJson = parseJson(row.details_json);
  return {
    id: row.id,
    tripId: row.trip_id,
    type: row.type,
    title: row.title,
    confirmationRef: row.confirmation_ref,
    bookingSource: row.booking_source,
    startDatetime: row.start_datetime,
    endDatetime: row.end_datetime,
    origin: row.origin,
    destination: row.destination,
    terminalOrStation: row.terminal_or_station,
    showInItinerary: Boolean(row.show_in_itinerary),
    originTz:      row.origin_tz      || null,
    destinationTz: row.destination_tz || null,
    detailsJson,
    // D-40-6 (Plan 40): the airline's name for display, resolved here and nowhere else; detailsJson stays as stored.
    airlineName: row.type === 'flight' ? resolveAirlineName(detailsJson) : null,
    createdAt: row.created_at,
    documents: resolveBookingDocuments(row.id, detailsJson),
    expenseSummary: expenseSummary || null,
  };
}

// One grouped query for the whole trip — never per-booking. MIN() columns are only
// trusted when count = 1, where they identify the sole linked expense exactly.
function computeBookingExpenseSummaries(tripId) {
  const rows = getDb().prepare(`
    SELECT booking_id, COUNT(*) AS count,
           MIN(id) AS only_expense_id, MIN(amount) AS only_amount, MIN(currency) AS only_currency
    FROM expenses WHERE trip_id = ? AND booking_id IS NOT NULL
    GROUP BY booking_id
  `).all(tripId);

  const map = new Map();
  for (const row of rows) {
    map.set(row.booking_id, {
      count: row.count,
      single: row.count === 1
        ? { expenseId: row.only_expense_id, amount: row.only_amount, currency: row.only_currency }
        : null,
    });
  }
  return map;
}

function normalizeDetailsJson(value) {
  if (!value) return '{}';
  return JSON.stringify(value);
}

// F-40-5 (Plan 40): a flight whose title is its designator ("EK007") and which holds no flightNumber
// detail is stored as carrierCode + flightNumber, on every write path (manual form, import, MCP apply).
function detailsForWrite(type, title, detailsJson) {
  if (type !== 'flight') return detailsJson;
  return normalizeFlightDetails(detailsJson || {}, { title });
}

function validateBookingPayload(input, { partial = false } = {}) {
  if (!partial || input.type !== undefined) {
    if (!input.type) {
      throw Object.assign(new Error('Booking type is required'), { status: 400 });
    }
  }

  if (!partial || input.title !== undefined) {
    if (!input.title?.trim()) {
      throw Object.assign(new Error('Booking title is required'), { status: 400 });
    }
  }
}

// Exported for the MCP draft validator (Plan 28 W2.3), whose preview must show the
// same "will a stop be created" answer the insert will produce — one rule, one home.
// D-40-34 (Plan 40): bus and ferry bookings show in the Plan by default, like flights and trains.
export function defaultShowInItinerary(input) {
  if (input.showInItinerary !== undefined) return input.showInItinerary ? 1 : 0;
  if (['hotel', 'train', 'flight', 'bus', 'ferry'].includes(input.type)) return 1;
  if (input.type === 'other') return input.startDatetime && input.destination ? 1 : 0;
  return 0;
}

export function listBookings(userId, tripId) {
  assertTripAccess(userId, tripId);
  const db = getDb();
  const rows = db.prepare(`
    SELECT *
    FROM bookings
    WHERE trip_id = ?
    ORDER BY COALESCE(start_datetime, end_datetime, created_at) ASC, created_at ASC
  `).all(tripId);
  const summaries = computeBookingExpenseSummaries(tripId);
  return rows.map((row) => formatBooking(row, summaries.get(row.id) || null));
}

// Plan 28 W2: the raw INSERT lives here alone so the MCP write phase can insert a
// booking through the exact same row shape the app uses — never a second copy.
export function writeBookingRow(tripId, input) {
  return getDb().prepare(`
    INSERT INTO bookings (
      trip_id, type, title, confirmation_ref, booking_source, start_datetime, end_datetime,
      origin, destination, terminal_or_station, details_json, show_in_itinerary,
      origin_tz, destination_tz
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING *
  `).get(
    tripId,
    input.type,
    input.title.trim(),
    input.confirmationRef || null,
    input.bookingSource || null,
    input.startDatetime || null,
    input.endDatetime || null,
    input.origin || null,
    input.destination || null,
    input.terminalOrStation || null,
    normalizeDetailsJson(detailsForWrite(input.type, input.title, input.detailsJson)),
    defaultShowInItinerary(input),
    input.originTz      || null,
    input.destinationTz || null,
  );
}

export async function createBooking(userId, tripId, input, { pendingBookings } = {}) {
  validateBookingPayload(input);
  assertTripAccess(userId, tripId);
  const db = getDb();

  // A `cost` alongside the booking is prepared (validated + resolved) BEFORE any
  // write, so an invalid cost throws with nothing persisted — the transaction below
  // never opens on an already-doomed cost payload.
  let preparedCost = null;
  if (input.cost) {
    if (input.cost.bookingId !== undefined) {
      throw Object.assign(new Error('cost must not carry a bookingId — it links to the booking being created'), { status: 400 });
    }
    preparedCost = prepareExpenseCreate(userId, tripId, input.cost);
  }

  let row;
  let expenseId;
  const run = db.transaction(() => {
    row = writeBookingRow(tripId, input);

    if (preparedCost) {
      expenseId = insertPreparedExpense(db, preparedCost, row.id);
    }
  });
  run();

  const expenseSummary = preparedCost
    ? { count: 1, single: { expenseId, amount: preparedCost.input.amount, currency: preparedCost.currency } }
    : null;
  if (preparedCost) {
    finalizeExpenseCreate(preparedCost, expenseId);
  }

  await syncStopWithBooking(row, { actor: userId, pendingBookings });
  return formatBooking(row, expenseSummary);
}

// The row an update will store: the stored row with `input` laid over it. A field left out or null keeps its
// stored value. Pure, so the MCP path can resolve a stop for the changed booking before anything is written.
// D-45-1 (Plan 45): with clearEmpty, "" clears a text field to NULL. Only the MCP path asks for it; the REST route stores "" as sent.
export function nextBookingRow(existing, input, { clearEmpty = false } = {}) {
  const textField = (sent, stored) => (clearEmpty && sent === '' ? null : sent ?? stored);

  // The details the row will hold: the incoming ones, else the stored ones, with a flight's designator
  // taken from the title when no flight number is held. details_json is written only when the client
  // sent it or the normalisation changed it, so an unrelated edit never rewrites it.
  const nextType = input.type ?? existing.type;
  const nextTitle = input.title?.trim() ?? existing.title;
  const detailsSent = input.detailsJson !== undefined;
  const currentDetails = detailsSent ? input.detailsJson : parseJson(existing.details_json);
  const nextDetails = detailsForWrite(nextType, nextTitle, currentDetails);
  const detailsJsonColumn = detailsSent || nextDetails !== currentDetails
    ? normalizeDetailsJson(nextDetails)
    : existing.details_json;

  return {
    ...existing,
    type: nextType,
    title: nextTitle,
    confirmation_ref: textField(input.confirmationRef, existing.confirmation_ref),
    booking_source: textField(input.bookingSource, existing.booking_source),
    start_datetime: textField(input.startDatetime, existing.start_datetime),
    end_datetime: textField(input.endDatetime, existing.end_datetime),
    origin: textField(input.origin, existing.origin),
    destination: textField(input.destination, existing.destination),
    terminal_or_station: textField(input.terminalOrStation, existing.terminal_or_station),
    details_json: detailsJsonColumn,
    show_in_itinerary: input.showInItinerary !== undefined ? (input.showInItinerary ? 1 : 0) : existing.show_in_itinerary,
    origin_tz: input.originTz !== undefined ? (input.originTz || null) : existing.origin_tz,
    destination_tz: input.destinationTz !== undefined ? (input.destinationTz || null) : existing.destination_tz,
  };
}

// The one UPDATE of a booking's own columns, taking a row from nextBookingRow. Database only, so the MCP
// apply can run it inside its transaction beside the stop write.
export function writeBookingUpdate(row) {
  return getDb().prepare(`
    UPDATE bookings
    SET
      type = ?,
      title = ?,
      confirmation_ref = ?,
      booking_source = ?,
      start_datetime = ?,
      end_datetime = ?,
      origin = ?,
      destination = ?,
      terminal_or_station = ?,
      details_json = ?,
      show_in_itinerary = ?,
      origin_tz = ?,
      destination_tz = ?
    WHERE id = ?
    RETURNING *
  `).get(
    row.type,
    row.title,
    row.confirmation_ref,
    row.booking_source,
    row.start_datetime,
    row.end_datetime,
    row.origin,
    row.destination,
    row.terminal_or_station,
    row.details_json,
    row.show_in_itinerary,
    row.origin_tz,
    row.destination_tz,
    row.id,
  );
}

export async function updateBooking(userId, bookingId, input) {
  validateBookingPayload(input, { partial: true });
  const existing = assertBookingAccess(userId, bookingId);
  const row = writeBookingUpdate(nextBookingRow(existing, input));

  await syncStopWithBooking(row, { actor: userId });
  // Editing a booking never changes its expense linkage — the caller already holds
  // an accurate expenseSummary from its last list/detail load, so this response
  // doesn't need to recompute it.
  return formatBooking(row);
}

export function deleteBooking(userId, bookingId, options = {}) {
  const booking = assertBookingAccess(userId, bookingId);
  const db = getDb();

  const rawIds = options.deleteExpenseIds;
  const ids = rawIds === undefined || rawIds === null ? [] : rawIds;
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || id.length === 0)) {
    throw Object.assign(new Error('deleteExpenseIds must be an array of expense ids'), { status: 400 });
  }
  const dedupedIds = [...new Set(ids)];

  // Every expense id is validated (existence, trip membership, and linkage to this
  // booking) before the transaction opens below — a bad payload must never
  // partially apply, matching the prepareExpenseCreate validate-then-write pattern.
  for (const expenseId of dedupedIds) {
    const row = db.prepare('SELECT id, trip_id, booking_id FROM expenses WHERE id = ?').get(expenseId);
    if (!row || row.trip_id !== booking.trip_id) {
      throw Object.assign(new Error('Expense not found'), { status: 404 });
    }
    if (row.booking_id !== bookingId) {
      throw Object.assign(new Error('Expense is not linked to this booking'), { status: 400 });
    }
  }

  const run = db.transaction(() => {
    for (const expenseId of dedupedIds) {
      db.prepare('DELETE FROM expenses WHERE id = ?').run(expenseId);
    }
    db.prepare('DELETE FROM stops WHERE booking_id = ? AND booking_required = 1').run(bookingId);
    db.prepare('UPDATE stops SET booking_id = NULL WHERE booking_id = ?').run(bookingId);
    db.prepare('DELETE FROM bookings WHERE id = ?').run(bookingId);
  });
  run();

  return { ok: true, deletedExpenseCount: dedupedIds.length };
}
