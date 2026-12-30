// Plan 28 W3.5 (D-28-8, amended by D-39-1): delete_booking exists ONLY as prepare_delete → apply_draft,
// the only way to delete a booking over MCP, and it never runs without a preview the user has seen.
// D-39-1: nothing is destroyed over MCP except through a preview the user confirms with apply_draft; an
// itinerary draft's stop removals follow the same rule.
// D-39-19: one delete draft names one or more bookings of a single trip, all applied in one transaction.
// I-28-2: linked costs are kept and unlinked unless the client names them in
// deleteExpenseIds, exactly like the app's BookingDeleteReview default.
import { createHash } from 'crypto';
import { getDb } from '../../db/database.js';
import { assertBookingAccess } from '../trips.js';
import { fetchOwedRows } from '../expenses.js';
import { formatMinor } from '../../utils/currency.js';
import { bookingFingerprintPart } from './drafts.js';
import { dayInWords } from '../../utils/dateWords.js';
import { summarizeIssues } from './validate.js';
import { bookingWord, plural, quote, sentences } from './words.js';

// Mirrors frontend/src/utils/owedNames.js's normalizeOwedName exactly — a comparison
// key only, never a rewrite of the stored name. Duplicated rather than shared because
// backend and frontend have no shared module today (same split as utils/currency.js).
function normalizeOwedName(name) {
  return (name || '').toLowerCase().replace(/\s+/g, '');
}

function openRepaymentsConsequence(ownerRows, currency) {
  if (ownerRows.length === 0) return null;
  const sum = ownerRows.reduce((total, row) => total + row.amount, 0);
  const people = new Set(ownerRows.map((row) => normalizeOwedName(row.name))).size;
  if (people === 1) {
    return `includes ${ownerRows[0].name}'s ${formatMinor(sum, currency)} open repayment`;
  }
  return `includes ${formatMinor(sum, currency)} in open repayments across ${people} people`;
}

// Mirrors BookingDeleteReview.jsx's formatOpenRepaymentsAggregate: sums open owed rows
// per currency across every willDelete expense, joined with ' + ', never summed across
// currencies.
function formatOpenRepaymentsAggregate(byCurrency) {
  if (byCurrency.size === 0) return null;
  return [...byCurrency.entries()].map(([currency, amount]) => formatMinor(amount, currency)).join(' + ');
}

// D-39-19: the most bookings one delete draft may name; prepare_delete publishes it as maxItems.
export const MAX_DELETE_BOOKINGS = 25;

function invalidArgument(message, field) {
  return Object.assign(new Error(message), { code: 'invalid_argument', status: 400, field });
}

// bookingId (the single form live clients send) and bookingIds (D-39-19) are exclusive; null is absent (D-29-3).
export function resolveBookingIds({ bookingId, bookingIds }) {
  const hasOne = bookingId !== undefined && bookingId !== null;
  const hasMany = bookingIds !== undefined && bookingIds !== null;
  if (hasOne && hasMany) throw invalidArgument('Send either bookingId or bookingIds, not both.', 'bookingIds');
  if (!hasOne && !hasMany) throw invalidArgument('bookingIds (or bookingId) is required.', 'bookingIds');
  // Each message names the field the client actually sent, so a bad bookingId is never reported as bookingIds.
  if (hasOne && (typeof bookingId !== 'string' || bookingId.length === 0)) {
    throw invalidArgument(
      bookingId === '' ? 'bookingId is empty; send the id of the booking to delete.' : 'bookingId must be a booking id string.',
      'bookingId',
    );
  }
  if (hasMany) {
    if (!Array.isArray(bookingIds)) throw invalidArgument('bookingIds must be an array of booking ids.', 'bookingIds');
    if (bookingIds.length === 0) throw invalidArgument('bookingIds is empty; name at least one booking id.', 'bookingIds');
    const badIndex = bookingIds.findIndex((id) => typeof id !== 'string' || id.length === 0);
    if (badIndex !== -1) throw invalidArgument(`bookingIds[${badIndex}] must be a non-empty booking id string.`, 'bookingIds');
  }
  const list = hasOne ? [bookingId] : bookingIds;
  if (list.length > MAX_DELETE_BOOKINGS) {
    throw invalidArgument(`bookingIds holds ${list.length} ids; one delete draft names at most ${MAX_DELETE_BOOKINGS}.`, 'bookingIds');
  }
  if (new Set(list).size !== list.length) {
    throw invalidArgument('bookingIds lists the same booking more than once.', 'bookingIds');
  }
  return list;
}

// A stored delete target is { tripId, bookingIds, deleteExpenseIds }; a draft prepared before D-39-19 holds
// { tripId, bookingId, deleteExpenseIds }. Both name their bookings through here.
export function targetBookingIds(target) {
  return Array.isArray(target.bookingIds) ? target.bookingIds : [target.bookingId];
}

export function validateDelete({ userId, bookingIds, deleteExpenseIds }) {
  const rows = bookingIds.map((bookingId) => {
    try {
      return assertBookingAccess(userId, bookingId);
    } catch (error) {
      if (error.status === 404) {
        // Never distinguish "doesn't exist" from "exists but not yours" (mirrors
        // services/mcp/uploads.js's assertBookingAccessOr).
        throw Object.assign(new Error('Booking not found'), { code: 'not_found', status: 404 });
      }
      throw error;
    }
  });
  if (new Set(rows.map((row) => row.trip_id)).size > 1) {
    throw invalidArgument('The named bookings belong to more than one trip; one delete draft covers one trip.', 'bookingIds');
  }

  const rawIds = deleteExpenseIds === undefined || deleteExpenseIds === null ? [] : deleteExpenseIds;
  if (!Array.isArray(rawIds) || rawIds.some((id) => typeof id !== 'string' || id.length === 0)) {
    throw invalidArgument('deleteExpenseIds must be an array of expense ids', 'deleteExpenseIds');
  }
  const requestedIds = new Set(rawIds);

  const db = getDb();
  const issues = [];
  const openByCurrency = new Map();
  const linkedToNamed = new Set();

  const entries = rows.map((bookingRow) => {
    const linkedStopRows = db.prepare(`
      SELECT s.id, s.title, s.booking_required, d.date AS day_date
      FROM stops s
      JOIN days d ON d.id = s.day_id
      WHERE s.booking_id = ?
      ORDER BY s.booking_required DESC, s.id
    `).all(bookingRow.id);
    const linkedStops = linkedStopRows.map((row) => ({
      id: row.id,
      title: row.title,
      dayDate: row.day_date,
      effect: row.booking_required ? 'willDelete' : 'willUnlink',
    }));
    // deleteBooking removes EVERY booking_required stop and unlinks the rest — the
    // apply result reports exactly that split, not just the headline linkedStop.
    const requiredStopIds = linkedStopRows.filter((row) => row.booking_required).map((row) => row.id);

    const expenseRows = db.prepare(`
      SELECT * FROM expenses WHERE booking_id = ? ORDER BY expense_date, id
    `).all(bookingRow.id);
    const linkedExpenses = expenseRows.map((row) => {
      linkedToNamed.add(row.id);
      const effect = requestedIds.has(row.id) ? 'willDelete' : 'willUnlink';
      const entry = {
        id: row.id,
        description: row.title || row.category,
        amountMinor: row.amount,
        currency: row.currency,
        effect,
      };
      if (effect === 'willDelete') {
        const openRows = fetchOwedRows(db, row.id).filter((o) => !o.settled);
        const consequence = openRepaymentsConsequence(openRows, row.currency);
        if (consequence) {
          entry.openRepayments = consequence;
          const sum = openRows.reduce((total, o) => total + o.amount, 0);
          openByCurrency.set(row.currency, (openByCurrency.get(row.currency) || 0) + sum);
        }
      }
      return entry;
    });

    // The booking's documents go with it: booking_attachments rows cascade on the booking, and their
    // document reads and facts cascade in turn. Id and file name only, never content or facts.
    const documents = db.prepare(
      'SELECT id, filename FROM booking_attachments WHERE booking_id = ? ORDER BY created_at, id',
    ).all(bookingRow.id);

    return {
      row: bookingRow,
      booking: {
        id: bookingRow.id,
        type: bookingRow.type,
        title: bookingRow.title,
        confirmationRef: bookingRow.confirmation_ref,
        startDatetime: bookingRow.start_datetime,
        tripId: bookingRow.trip_id,
      },
      linkedStop: linkedStops[0] ?? null,
      linkedStops,
      linkedStopIds: linkedStopRows.map((row) => row.id),
      documents,
      requiredStopIds,
      linkedExpenses,
      linkedExpenseIds: expenseRows.map((row) => row.id),
    };
  });

  for (const id of requestedIds) {
    if (!linkedToNamed.has(id)) {
      issues.push({
        severity: 'blocker', code: 'expense_not_linked', field: 'deleteExpenseIds', expenseId: id,
        message: entries.length === 1
          ? `Expense ${id} is not linked to this booking.`
          : `Expense ${id} is not linked to any of the named bookings.`,
      });
    }
  }

  return {
    tripId: rows[0].trip_id,
    bookings: entries,
    deleteExpenseIds: [...requestedIds],
    openRepaymentsAggregate: formatOpenRepaymentsAggregate(openByCurrency),
    issues,
    applyAllowed: issues.length === 0,
  };
}

// D-39-19: a delete draft's fingerprint covers only what the draft deletes. For each named booking:
// the booking's own content (the shared per-booking part, plus its title, which the user read in the
// preview), its linked stop ids, its document ids and EVERY linked expense id, not only the ones named in
// deleteExpenseIds, so a cost added (or removed) after preview goes stale rather than silently
// surviving or dying. A booking the draft does not name never affects it: seven drafts for seven
// bookings on one trip must each stay appliable after the first is applied.
export function computeDeleteFingerprint(entries) {
  const part = [...entries]
    .sort((a, b) => (a.row.id < b.row.id ? -1 : 1))
    .map((entry) => {
      const stopsPart = [...entry.linkedStopIds].sort().join(',');
      const expensesPart = [...entry.linkedExpenseIds].sort().join(',');
      const documentsPart = entry.documents.map((d) => d.id).sort().join(',');
      return `${bookingFingerprintPart(entry.row)}|${entry.row.title ?? ''}::${stopsPart}::${expensesPart}::${documentsPart}`;
    })
    .join(';;');
  return createHash('sha256').update(`delete::${part}`).digest('hex');
}

function describeEntry(entry, deleteSuffix = '') {
  const { linkedStop, linkedExpenses, documents } = entry;
  const fragments = [];
  if (documents.length > 0) fragments.push(`${plural(documents.length, 'document')} deleted with it`);
  if (linkedStop) {
    const day = dayInWords(linkedStop.dayDate);
    fragments.push(linkedStop.effect === 'willDelete' ? `it comes off the plan on ${day}` : `its stop on ${day} stays in the plan`);
  }
  const willUnlink = linkedExpenses.filter((e) => e.effect === 'willUnlink');
  const willDelete = linkedExpenses.filter((e) => e.effect === 'willDelete');
  if (willUnlink.length > 0) {
    const amount = willUnlink.length === 1 ? ` (${formatMinor(willUnlink[0].amountMinor, willUnlink[0].currency)})` : '';
    fragments.push(`${plural(willUnlink.length, 'cost')}${amount} linked to it ${willUnlink.length === 1 ? 'is' : 'are'} kept`);
  }
  if (willDelete.length > 0) {
    fragments.push(`${plural(willDelete.length, 'cost')} linked to it ${willDelete.length === 1 ? 'is' : 'are'} deleted${deleteSuffix}`);
  }
  return fragments;
}

// How a sentence about a delete names a booking. The year is said: nothing else in the sentence gives it.
export function deletedBookingLabel(booking) {
  return `${bookingWord(booking.type)} ${quote(booking.title)} (${booking.startDatetime ? dayInWords(booking.startDatetime) : 'no date'})`;
}

// D-29-2, D-45-5: every issue is named through validate.js's summarizeIssues, so prepare_draft and
// prepare_delete can never drift on issue wording.
export function summarizeDelete(validation) {
  const { bookings, openRepaymentsAggregate, issues } = validation;
  const parts = [];

  if (bookings.length === 1) {
    parts.push(`delete ${deletedBookingLabel(bookings[0].booking)}`);
    const suffix = openRepaymentsAggregate ? `, with ${openRepaymentsAggregate} in open repayments` : '';
    parts.push(...describeEntry(bookings[0], suffix));
  } else {
    const entries = bookings.map((entry) => [deletedBookingLabel(entry.booking), ...describeEntry(entry)].join(', '));
    parts.push(`delete ${bookings.length} bookings: ${entries.join('; ')}`);
    if (openRepaymentsAggregate) parts.push(`the deleted costs hold ${openRepaymentsAggregate} in open repayments`);
  }
  parts.push(...summarizeIssues(issues || []));
  return sentences(parts);
}
