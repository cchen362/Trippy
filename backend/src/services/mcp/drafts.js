// Plan 28 W2.4: durable staging for a hosted-MCP booking draft between
// `prepare_draft` and `apply_draft` — mirrors copilot_proposals' propose/apply
// split (services/copilotProposals.js), but for an external MCP client instead
// of the in-app co-pilot, and with an idempotency key an MCP client can safely
// retry against.
import { createHash } from 'crypto';
import { getDb } from '../../db/database.js';
import { bookingChangeFingerprintPart } from './bookingChange.js';
import { tripChangeFingerprintPart } from './tripChange.js';

// D-28-4: a draft is a preview of external-client intent, not a saved document —
// 30 minutes is long enough for a human to read a chat preview and say "apply it"
// without the row lingering indefinitely if they never do.
export const DRAFT_TTL_MS = 30 * 60 * 1000;

// F-28-10 / Plan 11 D3: deliberately separate from computeTripFingerprint, which
// is trip-wide (every day's stop signature) and used by the co-pilot's proposal
// apply path. This fingerprint instead covers exactly what a booking draft can go
// stale over — the trip's day dates (so a re-seeded day range invalidates it) and
// every existing booking's identity/schedule fields, ordered by id for stability.
// Never widen computeTripFingerprint to also serve this case. A delete draft does not use this
// trip-wide fingerprint (D-39-19): see computeDeleteFingerprint in prepareDelete.js.
export function bookingFingerprintPart(b) {
  return `${b.id}|${b.type}|${b.confirmation_ref ?? ''}|${b.start_datetime ?? ''}|${b.end_datetime ?? ''}|${b.origin ?? ''}|${b.destination ?? ''}`;
}

// `except` leaves named bookings out: see computeDraftFingerprint.
export function computeBookingFingerprint(tripId, { except = new Set() } = {}) {
  const db = getDb();
  const days = db.prepare('SELECT date FROM days WHERE trip_id = ? ORDER BY date ASC, id ASC').all(tripId);
  const dayPart = days.map((d) => d.date).join(',');

  const bookings = db.prepare(`
    SELECT id, type, confirmation_ref, start_datetime, end_datetime, origin, destination
    FROM bookings WHERE trip_id = ? ORDER BY id ASC
  `).all(tripId);
  const bookingPart = bookings.filter((b) => !except.has(b.id)).map(bookingFingerprintPart).join(';');

  return createHash('sha256').update(`${dayPart}::${bookingPart}`).digest('hex');
}

const DUPLICATE_CODES = new Set(['duplicate_confirmation_ref', 'probable_duplicate']);

// D-45-1, D-45-8 (Plan 45): a booking draft is stale only when something it touches changed. New bookings keep the trip-wide
// fingerprint, because their duplicate and multi-leg checks read the whole trip; a change covers the bookings it
// names; a trip edit covers the trip row, its days and every stop on a day it drops. A draft that does several is
// stale when any part is.
// One exception inside the trip-wide part: a booking the preview named as the likely duplicate of a new one is left
// out, so deleting the old copy first cannot make its replacement unappliable (F-45-3). `issues` are the ones
// stored at prepare time, at both ends.
export function computeDraftFingerprint({ tripId, bookings, changes, issues }) {
  const adds = bookings.some((entry) => entry && !entry.bookingId);
  const changedIds = bookings.filter((entry) => entry?.bookingId).map((entry) => entry.bookingId);
  const parts = [];
  if (adds) {
    const except = new Set(issues
      .filter((issue) => DUPLICATE_CODES.has(issue.code) && bookings[issue.bookingIndex] && !bookings[issue.bookingIndex].bookingId)
      .map((issue) => issue.existingBookingId));
    parts.push(computeBookingFingerprint(tripId, { except }));
  }
  if (changedIds.length > 0) parts.push(bookingChangeFingerprintPart(changedIds));
  if (changes) parts.push(tripChangeFingerprintPart(tripId, changes));
  if (adds && parts.length === 1) return parts[0];
  return createHash('sha256').update(parts.join('::')).digest('hex');
}

function sweepIfExpired(row) {
  if (!row) return row;
  if (row.status === 'pending' && row.expires_at < new Date().toISOString()) {
    return getDb().prepare(`
      UPDATE mcp_drafts SET status = 'expired', status_reason = ? WHERE id = ? RETURNING *
    `).get('Draft expired after 30 minutes', row.id);
  }
  return row;
}

// A null or absent field says the same thing to every tool (D-29-3), and the order of an object's fields says nothing.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] != null).map((key) => [key, canonical(value[key])]));
}

export function requestDigest(request) {
  return createHash('sha256').update(JSON.stringify(canonical(request))).digest('hex');
}

// D-45-10 (F-45-36): an idempotencyKey names one request of one token. A client retrying a call whose answer was lost gets its
// own draft back; the key used for anything else throws, because answering with the old draft would show one thing
// and apply another. Every prepare tool asks this before it does any work.
export function findRepeatedRequest({ tokenId, idempotencyKey, kind, digest }) {
  const row = getDb().prepare('SELECT * FROM mcp_drafts WHERE token_id = ? AND idempotency_key = ?').get(tokenId, idempotencyKey);
  if (!row) return null;
  if (row.kind === kind && row.request_digest !== null && row.request_digest === digest) return draftToJson(sweepIfExpired(row));
  const message = row.kind === kind
    ? 'The idempotencyKey was already used for a different request, so nothing was prepared.'
    : `The idempotencyKey was already used for ${row.kind === 'itinerary' ? 'an' : 'a'} ${row.kind} draft, so nothing was prepared.`;
  throw Object.assign(new Error(message), { code: 'idempotency_key_in_use', status: 409 });
}

export function createDraft({ userId, tokenId, idempotencyKey, digest = null, kind = 'booking', target, bookings, issues, plannedEffects, source, tripId, fingerprint, operations = null }) {
  const db = getDb();

  // Asked again here: the same call can arrive twice while the first is still being prepared.
  const existing = findRepeatedRequest({ tokenId, idempotencyKey, kind, digest });
  if (existing) return { ...existing, reused: true };

  const now = new Date();
  const expiresAt = new Date(now.getTime() + DRAFT_TTL_MS).toISOString();

  const row = db.prepare(`
    INSERT INTO mcp_drafts (
      user_id, token_id, idempotency_key, request_digest, kind, target_json, bookings_json, issues_json,
      planned_effects_json, source_json, trip_id, booking_fingerprint, status, created_at, expires_at, operations_json
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
    RETURNING *
  `).get(
    userId,
    tokenId,
    idempotencyKey,
    digest,
    kind,
    JSON.stringify(target),
    JSON.stringify(bookings),
    JSON.stringify(issues),
    JSON.stringify(plannedEffects),
    JSON.stringify(source),
    tripId ?? null,
    fingerprint ?? null,
    now.toISOString(),
    expiresAt,
    operations === null ? null : JSON.stringify(operations),
  );

  return { ...draftToJson(row), reused: false };
}

export function getDraftForUser(userId, draftId) {
  const db = getDb();
  // Never distinguish "not yours" from "doesn't exist" — both read as null so the
  // tool layer can return the same not_found result either way (never leak existence).
  const row = db.prepare('SELECT * FROM mcp_drafts WHERE id = ? AND user_id = ?').get(draftId, userId);
  if (!row) return null;
  return draftToJson(sweepIfExpired(row));
}

export function findDraftByIdempotencyKey(tokenId, idempotencyKey) {
  const row = getDb().prepare('SELECT * FROM mcp_drafts WHERE token_id = ? AND idempotency_key = ?').get(tokenId, idempotencyKey);
  if (!row) return null;
  return draftToJson(sweepIfExpired(row));
}

export function markDraftStatus(draftId, status, reason = null, extra = {}) {
  const db = getDb();
  // COALESCE keeps the existing result_json/applied_at when extra doesn't supply
  // them (every non-apply status transition) — only the apply flip ever sets them.
  const row = db.prepare(`
    UPDATE mcp_drafts
    SET status = ?, status_reason = ?,
        result_json = COALESCE(?, result_json),
        applied_at = COALESCE(?, applied_at)
    WHERE id = ?
    RETURNING *
  `).get(
    status,
    reason,
    extra.resultJson ?? null,
    extra.appliedAt ?? null,
    draftId,
  );
  return draftToJson(row);
}

export function draftToJson(row) {
  return {
    id: row.id,
    userId: row.user_id,
    tokenId: row.token_id,
    idempotencyKey: row.idempotency_key,
    kind: row.kind,
    target: JSON.parse(row.target_json),
    bookings: JSON.parse(row.bookings_json),
    issues: JSON.parse(row.issues_json),
    plannedEffects: JSON.parse(row.planned_effects_json),
    source: JSON.parse(row.source_json),
    tripId: row.trip_id,
    bookingFingerprint: row.booking_fingerprint,
    status: row.status,
    statusReason: row.status_reason,
    result: row.result_json ? JSON.parse(row.result_json) : null,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    appliedAt: row.applied_at,
    // D-39-9: the stored operations of an itinerary draft; null for the other kinds.
    operations: row.operations_json ? JSON.parse(row.operations_json) : null,
  };
}
