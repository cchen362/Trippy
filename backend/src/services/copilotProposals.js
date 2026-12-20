import { getDb } from '../db/database.js';
import {
  COPILOT_RULES,
  validateOperations,
  judgeOperations,
  resolveOperations,
  writeOperations,
  computeLossWarnings,
  computeTripFingerprint,
  enrichCopilotStop,
  isPlainObject,
} from './itineraryOps.js';

// Plan 11 Wave 2 — server-side proposal records, status and the co-pilot's proposal memory.
//
// A proposal is created the moment the model calls propose_itinerary_changes (Wave 1 tool).
// The rules it is judged and applied by live in itineraryOps.js (D-39-7); this module owns the
// proposal row, its status and the memory lines. The same validation runs at creation AND again at
// apply. Apply is atomic (Plan 11 D4): every external call happens before a single better-sqlite3
// transaction that commits all writes + the status flip or nothing.

// Kept as exports so every importer of the co-pilot module keeps working unchanged.
export { computeLossWarnings, computeTripFingerprint, enrichCopilotStop };

// Validates the whole proposal against the co-pilot's rules. Returns { ok: true } or
// { ok: false, reason }; the first failing operation invalidates the entire proposal (D11/D12).
export function validateProposalOperations(operations, tripId) {
  const validation = validateOperations(operations, tripId, COPILOT_RULES);
  return validation.ok ? { ok: true } : { ok: false, reason: validation.reason };
}

function proposalToJson(row) {
  return {
    id: row.id,
    tripId: row.trip_id,
    messageId: row.message_id,
    createdByUserId: row.created_by_user_id,
    operations: JSON.parse(row.operations_json),
    warnings: JSON.parse(row.warnings_json),
    status: row.status,
    statusReason: row.status_reason,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    resolvedByUserId: row.resolved_by_user_id,
  };
}

// The one pipeline every proposal goes through, at the moment the model proposes it
// (checkProposalOperations) and again when the proposal row is created (createProposal):
// sanitize + stamp, then validate. Returns the sanitized operations alongside the verdict so the
// caller stores exactly what was judged.
function judgeProposalOperations(operations, tripId) {
  return judgeOperations(operations, tripId, COPILOT_RULES);
}

// Would Trippy accept these operations as a proposal right now? Same verdict createProposal
// reaches, without writing anything. The co-pilot loop asks this before it lets the model explain a
// proposal, so a proposal that cannot be accepted is never explained as though it had been made.
export function checkProposalOperations(operations, tripId) {
  const { validation } = judgeProposalOperations(operations, tripId);
  return validation.ok ? { ok: true } : { ok: false, reason: validation.reason };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MAX_DESCRIBED_TITLE_LENGTH = 120;
const MAX_DESCRIBED_OPERATIONS = 20;
const MAX_DESCRIBED_FIELDS = 8;
const MAX_REASON_LENGTH = 300;
const UNKNOWN_STOP_TEXT = 'a stop that is not on this trip';
const UNKNOWN_DAY_TEXT = 'a day that is not on this trip';

// One line, no control or format characters, capped. Titles and reasons can carry model-authored
// text, and the result is shown to the model inside a "[Trippy record: ...]" line.
function toSingleLine(value, maxLength) {
  const line = String(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return line.length > maxLength ? `${line.slice(0, maxLength - 1).trimEnd()}…` : line;
}

function formatDayDate(date) {
  const match = typeof date === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(date) : null;
  if (!match) return null;
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${Number(match[3])} ${month}` : null;
}

// Plain-English description of a proposal's operations, with the CURRENT titles and day numbers
// (Day N = 1-based position in the trip's days ordered `date ASC, id ASC`, the same order
// computeTripFingerprint uses). It runs on operations that may be invalid or hallucinated, so it
// never throws: anything it cannot resolve becomes a fixed phrase. Always a single line.
export function describeProposalOperations(operations, tripId) {
  if (!Array.isArray(operations) || operations.length === 0) return 'an unreadable operation';
  const db = getDb();
  const dayById = new Map();
  db.prepare('SELECT id, date FROM days WHERE trip_id = ? ORDER BY date ASC, id ASC').all(tripId)
    .forEach((day, index) => dayById.set(day.id, { number: index + 1, date: day.date }));
  const stopTitle = db.prepare(`
    SELECT s.title FROM stops s JOIN days d ON d.id = s.day_id WHERE s.id = ? AND d.trip_id = ?
  `);

  const dayText = (dayId) => {
    const day = typeof dayId === 'string' ? dayById.get(dayId) : null;
    if (!day) return UNKNOWN_DAY_TEXT;
    const date = formatDayDate(day.date);
    return date ? `Day ${day.number} (${date})` : `Day ${day.number}`;
  };
  const stopText = (stopId) => {
    const row = typeof stopId === 'string' ? stopTitle.get(stopId, tripId) : null;
    return row ? `"${toSingleLine(row.title ?? '', MAX_DESCRIBED_TITLE_LENGTH)}"` : UNKNOWN_STOP_TEXT;
  };

  const described = operations.slice(0, MAX_DESCRIBED_OPERATIONS).map((op) => {
    if (!isPlainObject(op)) return 'an unreadable operation';
    if (op.action === 'move_stop') return `move ${stopText(op.stopId)} to ${dayText(op.toDayId)}`;
    if (op.action === 'remove_stop') return `remove ${stopText(op.stopId)}`;
    if (op.action === 'add_stop') {
      const title = isPlainObject(op.stop) && typeof op.stop.title === 'string' ? toSingleLine(op.stop.title, MAX_DESCRIBED_TITLE_LENGTH) : '';
      return `add ${title ? `"${title}"` : 'a stop with no title'} to ${dayText(op.dayId)}`;
    }
    if (op.action === 'update_stop') {
      const fields = isPlainObject(op.fields)
        ? Object.keys(op.fields).slice(0, MAX_DESCRIBED_FIELDS).map((key) => toSingleLine(key, 40)).filter(Boolean)
        : [];
      return fields.length > 0 ? `update ${stopText(op.stopId)} (${fields.join(', ')})` : `update ${stopText(op.stopId)}`;
    }
    return 'an unreadable operation';
  });
  if (operations.length > MAX_DESCRIBED_OPERATIONS) {
    described.push(`and ${operations.length - MAX_DESCRIBED_OPERATIONS} more`);
  }
  return described.join('; ');
}

// The description is the summary stored at creation; a row from before migration 040 has none and
// is described best-effort from its operations as they stand now.
function proposalDescription(row, tripId) {
  return row.summary ?? describeProposalOperations(JSON.parse(row.operations_json), tripId);
}

function cleanedReason(row) {
  return toSingleLine(row.status_reason ?? 'no reason was recorded', MAX_REASON_LENGTH).replace(/\.+$/, '');
}

// Proposals of a trip the traveller resolved (applied, rejected, or refused at apply time) at or
// after `sinceCreatedAt`, oldest first. One query for the whole conversation window; includes
// legacy rows whose message_id is NULL. Timestamps are the stored 'YYYY-MM-DD HH:MM:SS' strings.
export function listResolvedProposalsSince(tripId, sinceCreatedAt) {
  return getDb().prepare(`
    SELECT id, status, status_reason, summary, operations_json, resolved_at
    FROM copilot_proposals
    WHERE trip_id = ? AND resolved_at IS NOT NULL AND resolved_at >= ?
    ORDER BY resolved_at ASC, rowid ASC
  `).all(tripId, sinceCreatedAt);
}

// The line placed at the top of the first traveller message sent after a proposal was resolved, so
// the model can tell WHEN the traveller acted (the line after the reply only shows where the
// proposal stands now). A resolved row with a status that cannot be resolved throws, like
// proposalContextLine.
export function proposalEventLine(row, tripId) {
  const description = proposalDescription(row, tripId);
  const head = '[Trippy record: before this message, the traveller';
  switch (row.status) {
    case 'applied':
      return `${head} applied the proposal: ${description}.]`;
    case 'rejected':
      return `${head} rejected the proposal: ${description}. Nothing changed.]`;
    case 'stale':
      return `${head} tried to apply the proposal: ${description}. It could not be applied because the trip had changed. Nothing changed.]`;
    case 'invalid':
      return `${head} tried to apply the proposal: ${description}. Trippy could not accept it (${cleanedReason(row)}). Nothing changed.]`;
    default:
      throw new Error(`Unknown resolved co-pilot proposal status "${row.status}" on proposal ${row.id}`);
  }
}

// The line the model is shown after a past reply (copilot.js composes it after the reply's text).
// It is immutable: it states only what was true when the reply was sent, so the history reads as a
// chronological log and a truthful "still waiting" never looks wrong in hindsight. What the
// traveller later did arrives as an event line on their next message (proposalEventLine). An
// invalid row WITH resolved_at was accepted at creation and refused only at apply time. An unknown
// status throws: a record that cannot be told truthfully must not be silently dropped.
export function proposalContextLine(row, tripId) {
  const description = proposalDescription(row, tripId);
  const head = `[Trippy record: this reply sent a proposal: ${description}. `;
  switch (row.status) {
    case 'pending':
    case 'applied':
    case 'rejected':
    case 'stale':
      return `${head}The traveller was shown it to apply or reject.]`;
    case 'invalid':
      if (row.resolved_at) return `${head}The traveller was shown it to apply or reject.]`;
      return `${head}Trippy could not accept it (${cleanedReason(row)}). Nothing changed.]`;
    default:
      throw new Error(`Unknown co-pilot proposal status "${row.status}" on proposal ${row.id}`);
  }
}

// The one line on the newest traveller message listing proposals still waiting for them, oldest
// first, or null when none is pending. `rows` are the pending proposals of the conversation window.
export function proposalWaitingLine(rows, tripId) {
  if (rows.length === 0) return null;
  return `[Trippy record: still waiting for the traveller to apply or reject: ${rows.map((row) => proposalDescription(row, tripId)).join('; ')}.]`;
}

// Creates the audit record the instant a tool call arrives. A schema/trip/booking/time
// violation still produces a row — status 'invalid' with the reason — so the failure is
// visible and auditable rather than a silent no-op (Plan 11 D12). The plain-English summary is
// stored with the row: after an applied remove_stop the stop is gone, so only a description
// written now can still name it in the co-pilot's history.
export function createProposal({ tripId, userId, messageId, operations }) {
  const db = getDb();
  const { sanitizedOperations, validation } = judgeProposalOperations(operations, tripId);
  const status = validation.ok ? 'pending' : 'invalid';
  const statusReason = validation.ok ? null : validation.reason;
  const warnings = validation.ok ? computeLossWarnings(sanitizedOperations, tripId) : [];
  const fingerprint = computeTripFingerprint(tripId);
  const summary = describeProposalOperations(sanitizedOperations, tripId);

  const row = db.prepare(`
    INSERT INTO copilot_proposals
      (trip_id, message_id, created_by_user_id, operations_json, warnings_json, trip_fingerprint, status, status_reason, summary)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING *
  `).get(
    tripId,
    messageId ?? null,
    userId ?? null,
    JSON.stringify(sanitizedOperations),
    JSON.stringify(warnings),
    fingerprint,
    status,
    statusReason,
    summary,
  );

  return {
    proposalId: row.id,
    operations: sanitizedOperations,
    warnings,
    status,
    statusReason,
  };
}

function markStatus(proposalId, status, statusReason, userId) {
  getDb().prepare(`
    UPDATE copilot_proposals
    SET status = ?, status_reason = ?, resolved_at = datetime('now'), resolved_by_user_id = ?
    WHERE id = ?
  `).run(status, statusReason ?? null, userId ?? null, proposalId);
}

// Applies a pending proposal atomically (Plan 11 D4). Throws with a status code on any
// refusal: 404 not found / wrong trip, 409 already resolved or stale fingerprint, 422
// re-validation failure. On success every write and the status→applied flip commit in
// one transaction.
//
// Plan 11 D5: there is no undo in co-pilot v1. Preview + explicit confirm + the audit
// record IS the safety model — do not add a rollback path without reopening this.
export async function applyProposal({ tripId, userId, proposalId }) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM copilot_proposals WHERE id = ?').get(proposalId);
  if (!row || row.trip_id !== tripId) {
    throw Object.assign(new Error('Proposal not found'), { status: 404 });
  }
  if (row.status !== 'pending') {
    throw Object.assign(new Error(`This suggestion was already ${row.status}.`), { status: 409 });
  }

  const operations = JSON.parse(row.operations_json);

  // Re-validate: guards against a stop being deleted or booking-linked since creation in a
  // way the fingerprint alone would not explain in user terms.
  const validation = validateProposalOperations(operations, tripId);
  if (!validation.ok) {
    markStatus(proposalId, 'invalid', validation.reason, userId);
    throw Object.assign(new Error(validation.reason), { status: 422 });
  }

  // Re-fingerprint: any structural drift since creation → stale (Plan 11 D3).
  if (computeTripFingerprint(tripId) !== row.trip_fingerprint) {
    const reason = 'The trip changed since this suggestion was made. Ask again to get a fresh one.';
    markStatus(proposalId, 'stale', reason, userId);
    throw Object.assign(new Error(reason), { status: 409 });
  }

  // Resolve phase — ALL external calls (geocode, photos) happen here, before the transaction,
  // producing ready-to-write row data (fact 11).
  const resolved = await resolveOperations({ userId, tripId, operations, rules: COPILOT_RULES });

  // Write phase — one transaction: the operations, then the status flip. Any throw rolls the whole
  // thing back, leaving the trip and the proposal untouched (D4 atomicity).
  const applyTxn = db.transaction(() => {
    writeOperations(db, userId, resolved);
    db.prepare(`
      UPDATE copilot_proposals
      SET status = 'applied', status_reason = NULL, resolved_at = datetime('now'), resolved_by_user_id = ?
      WHERE id = ?
    `).run(userId ?? null, proposalId);
  });
  applyTxn();

  return proposalId;
}

export function rejectProposal({ tripId, userId, proposalId }) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM copilot_proposals WHERE id = ?').get(proposalId);
  if (!row || row.trip_id !== tripId) {
    throw Object.assign(new Error('Proposal not found'), { status: 404 });
  }
  if (row.status !== 'pending') {
    throw Object.assign(new Error(`This suggestion was already ${row.status}.`), { status: 409 });
  }
  markStatus(proposalId, 'rejected', null, userId);
  return proposalId;
}

// Recent proposals for the trip, so the panel can restore pending previews and render
// applied/rejected/stale states on the message thread after a refresh (Wave 3).
export function listProposalsForTrip(tripId, limit = 50) {
  const rows = getDb().prepare(`
    SELECT * FROM copilot_proposals
    WHERE trip_id = ?
    ORDER BY created_at DESC
    LIMIT ?
  `).all(tripId, limit);
  return rows.map(proposalToJson);
}
