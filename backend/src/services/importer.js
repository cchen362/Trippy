import { createHash } from 'crypto';
import { getDb } from '../db/database.js';
import { extractBookings } from './claude.js';
import { assertAiAllowed } from './aiAccess.js';
import { createBooking } from './bookings.js';
import { assertTripAccess, listBookingsForTrip, listDaysForTrip } from './trips.js';
import { normalizeFlightDetails } from './lookups.js';
import { artifactFileKey, importFileRowsOf } from './documents.js';
import { kickDocumentReads } from './documentFacts.js';

const SIZE_CAPS = { text: 100 * 1024, image: 5 * 1024 * 1024, pdf: 10 * 1024 * 1024 };
const MEDIA_TYPE_WHITELIST = {
  text: ['text/plain'],
  image: ['image/png', 'image/jpeg', 'image/webp'],
  pdf: ['application/pdf'],
};
// A test pins this equal to claude.js EXTRACTION_FILE_NUMBERS (1..MAX_INPUTS); the two cannot import each other.
export const MAX_INPUTS = 4;
// Shared with the MCP draft validator (Plan 28 W2.1) — the importer and MCP
// must never carry two independent copies of the valid booking-type list.
export const BOOKING_TYPES = ['flight', 'train', 'bus', 'ferry', 'hotel', 'other'];
// Accepts Claude's wall-clock "YYYY-MM-DDTHH:MM" as well as the already-normalized
// "YYYY-MM-DDTHH:MM:SS" form, so re-running this on the extraction API's own output
// (as confirmArtifact does for client-edited bookings) is idempotent.
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

export function validateInputs(inputs) {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw Object.assign(new Error('At least one input is required'), { status: 400 });
  }
  if (inputs.length > MAX_INPUTS) {
    throw Object.assign(new Error(`At most ${MAX_INPUTS} inputs allowed`), { status: 400 });
  }

  return inputs.map((input, i) => {
    const kind = input.kind;
    if (!['text', 'image', 'pdf'].includes(kind)) {
      throw Object.assign(new Error(`Input ${i}: invalid kind "${kind}"`), { status: 400 });
    }
    if (!input.content || typeof input.content !== 'string') {
      throw Object.assign(new Error(`Input ${i}: content is required`), { status: 400 });
    }

    let mediaType = input.mediaType;
    if (kind === 'text') {
      mediaType = mediaType || 'text/plain';
    }
    if (!mediaType || !MEDIA_TYPE_WHITELIST[kind].includes(mediaType)) {
      throw Object.assign(new Error(`Input ${i}: unsupported mediaType "${mediaType}" for kind "${kind}"`), { status: 400 });
    }

    // Text content arrives as a raw UTF-8 string; image/pdf arrive as base64.
    const sizeBytes = kind === 'text'
      ? Buffer.byteLength(input.content, 'utf8')
      : Buffer.from(input.content, 'base64').length;

    if (sizeBytes === 0) {
      throw Object.assign(new Error(`Input ${i}: empty content`), { status: 400 });
    }
    if (sizeBytes > SIZE_CAPS[kind]) {
      throw Object.assign(new Error(`Input ${i}: exceeds max size for ${kind}`), { status: 400 });
    }

    // Plan 2A D1: artifact bytes live in SQLite as BLOBs deliberately — one Docker
    // volume, one backup story, FK CASCADE cleanup. The size caps above are what
    // make this safe.
    const contentBuffer = kind === 'text'
      ? Buffer.from(input.content, 'utf8')
      : Buffer.from(input.content, 'base64');
    const contentHash = createHash('sha256').update(contentBuffer).digest('hex');

    return {
      kind,
      mediaType,
      filename: input.filename || null,
      sizeBytes,
      contentHash,
      contentBuffer,
      base64: kind === 'text' ? null : input.content,
      text: kind === 'text' ? input.content : null,
    };
  });
}

export function assertArtifactAccess(userId, artifactId) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM import_artifacts WHERE id = ?').get(artifactId);
  if (!row) {
    throw Object.assign(new Error('Import artifact not found'), { status: 404 });
  }
  if (row.user_id === userId) return row;
  if (row.trip_id) {
    try {
      assertTripAccess(userId, row.trip_id);
      return row;
    } catch {
      // fall through to the generic 404 below
    }
  }
  throw Object.assign(new Error('Import artifact not found'), { status: 404 });
}

// A stored plan (Plan 47) is an import artifact whose extracted_json has a `plan` key; it is null until the plan is read.
export const IS_PLAN_SQL = "json_type(extracted_json, '$.plan') IS NOT NULL";

// The newest of `candidates` ([{ id }], newest first) that holds exactly the files with these hashes, or null.
export function artifactWithSameFiles(candidates, fileHashes) {
  const wanted = [...fileHashes].sort();
  const hashesOf = getDb().prepare('SELECT content_hash FROM import_artifact_files WHERE artifact_id = ?');
  return candidates.find(({ id }) => {
    const hashes = hashesOf.all(id).map((row) => row.content_hash).sort();
    return hashes.length === wanted.length && hashes.every((hash, i) => hash === wanted[i]);
  }) ?? null;
}

function findCachedArtifact(userId, tripId, fileHashes) {

  const candidates = getDb().prepare(`
    SELECT id FROM import_artifacts
    WHERE user_id = ?
      AND (trip_id IS ? OR trip_id = ?)
      AND status IN ('extracted', 'confirmed')
      AND NOT (${IS_PLAN_SQL})
    ORDER BY created_at DESC
  `).all(userId, tripId ?? null, tripId ?? null);

  return artifactWithSameFiles(candidates, fileHashes)?.id ?? null;
}

// Stores an upload and its files, before it is read. `validated` is validateInputs()'s answer. Returns the artifact id.
export function storeArtifact(userId, { tripId = null, validated, extractedJson = null }) {
  const db = getDb();
  return db.transaction(() => {
    const artifact = db.prepare(`
      INSERT INTO import_artifacts (user_id, trip_id, status, extracted_json)
      VALUES (?, ?, 'extracting', ?)
      RETURNING id
    `).get(userId, tripId, extractedJson);

    const insertFile = db.prepare(`
      INSERT INTO import_artifact_files
        (artifact_id, position, kind, media_type, filename, size_bytes, content_hash, content)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    validated.forEach((f, i) => {
      insertFile.run(artifact.id, i, f.kind, f.mediaType, f.filename, f.sizeBytes, f.contentHash, f.contentBuffer);
    });

    return artifact.id;
  })();
}

// The files as the model reader takes them.
export const filesForReader = (validated) => validated.map((f) => ({
  kind: f.kind,
  mediaType: f.mediaType,
  content: f.kind === 'text' ? f.text : f.base64,
}));

export function markArtifactFailed(artifactId, err) {
  getDb().prepare('UPDATE import_artifacts SET status = ?, error = ? WHERE id = ?').run('failed', err.message, artifactId);
  console.error('[import] extraction failed artifactId=%s:', artifactId, err);
}

// Shared with the MCP draft validator (Plan 28 W2.1) — never duplicate this
// normalization logic in the MCP write path.
export function normalizeDatetime(value) {
  if (!value || typeof value !== 'string') return null;
  if (!DATETIME_RE.test(value)) return null;
  return value.length === 16 ? `${value}:00` : value;
}

// Shared with the MCP draft validator (Plan 28 W2.1) — never duplicate this
// normalization logic in the MCP write path.
export function normalizeTz(tz) {
  if (!tz || typeof tz !== 'string') return null;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

// D-38-3 (Plan 38): the file positions a booking was read from. They come from the extraction
// (`raw.filePositions`) or, at confirm, from the round-tripped `detailsJson.importedFrom`. Unlike
// artifactId/model/extractedAt they are accepted from the client, but only after this check: every
// value must be an integer inside THIS artifact's own file range, so a tampered list can only select
// among files the same user is confirming and can already open. Absent returns null (the legacy key-omitted case, D-38-5).
function validatedFilePositions(raw, fileCount) {
  const supplied = raw.filePositions ?? raw.detailsJson?.importedFrom?.filePositions;
  if (supplied === undefined || supplied === null) return null;
  // Never empty: the schema requires at least one file (D-38-1), and an empty list would hide every document.
  const valid = Array.isArray(supplied) && supplied.length > 0
    && supplied.every((p) => Number.isInteger(p) && p >= 0 && p < fileCount);
  if (!valid) {
    throw Object.assign(
      new Error(`filePositions must be a non-empty list of integers between 0 and ${fileCount - 1}`),
      { status: 400 },
    );
  }
  return [...new Set(supplied)].sort((a, b) => a - b);
}

// Maps one extracted-booking object (Claude's schema) into createBooking()'s payload shape.
// Exported so confirmArtifact() can re-run it on client-edited bookings before persisting.
export function normalizeExtractedBooking(raw, { artifactId, model, extractedAt, fileCount }) {
  // D-34-7: the API does not guarantee enum capitalisation, so "Flight" must stay a
  // flight instead of silently becoming 'other'. Also covers client-edited bookings
  // at confirm, which are not schema-constrained.
  const typeKey = typeof raw.type === 'string' ? raw.type.trim().toLowerCase() : '';
  const type = BOOKING_TYPES.includes(typeKey) ? typeKey : 'other';
  const title = (raw.title || '').trim() || 'Untitled booking';

  // raw.details is Claude's extraction schema; raw.detailsJson is this function's own
  // output shape (present when re-normalizing client-edited bookings sent back to confirm).
  const rawDetails = raw.details || raw.detailsJson || {};
  let detailsJson = {};
  for (const [key, value] of Object.entries(rawDetails)) {
    if (value !== null && value !== undefined && value !== '') detailsJson[key] = value;
  }
  if (type === 'flight') detailsJson = normalizeFlightDetails(detailsJson, { title });
  // Server-stamped — never trust a client-supplied importedFrom: the artifact id is what grants
  // access to the files. D-38-3: filePositions is the one field read back from the client, after
  // validatedFilePositions has proved it can only select among this artifact's own files.
  const filePositions = validatedFilePositions(raw, fileCount);
  detailsJson.importedFrom = { artifactId, model, extractedAt, ...(filePositions ? { filePositions } : {}) };

  return {
    type,
    title,
    confirmationRef: raw.confirmationRef || null,
    bookingSource: raw.bookingSource || null,
    startDatetime: normalizeDatetime(raw.startDatetime),
    endDatetime: normalizeDatetime(raw.endDatetime),
    origin: raw.origin || null,
    destination: raw.destination || null,
    terminalOrStation: raw.terminalOrStation || null,
    originTz: normalizeTz(raw.originTz),
    destinationTz: normalizeTz(raw.destinationTz),
    detailsJson,
    // Extraction metadata for the review UI — not part of createBooking's payload shape.
    confidence: raw.confidence || null,
    assumptions: Array.isArray(raw.assumptions) ? raw.assumptions : [],
  };
}

// Shared with the MCP draft validator (Plan 28 W2.1) — the importer and MCP
// must apply the exact same duplicate-confirmation rule, never two copies.
// `existingBookings` are rows `{ id, type, confirmation_ref }`; `candidate` is
// `{ type, confirmationRef }`. Returns the matching existing row or null.
export function findDuplicateConfirmationRef(existingBookings, candidate) {
  if (!candidate.confirmationRef) return null;
  return existingBookings.find((eb) =>
    eb.type === candidate.type &&
    eb.confirmation_ref &&
    eb.confirmation_ref.toLowerCase() === candidate.confirmationRef.toLowerCase()) || null;
}

// Shared with the MCP draft validator (Plan 28 W2.1) — the importer and MCP
// must apply the exact same trip-date-bounds rule, never two copies.
// `tripRow` is `{ start_date, end_date }`; `candidate` is `{ startDatetime }`.
export function bookingDatePosition(tripRow, candidate) {
  const startDate = candidate.startDatetime?.slice(0, 10);
  if (!startDate) return null;
  if (startDate < tripRow.start_date) return { side: 'before', date: startDate };
  if (startDate > tripRow.end_date) return { side: 'after', date: startDate };
  return null;
}

function computeWarnings(tripId, extraction) {
  const warnings = [];

  if (!extraction.isTravelRelated) {
    warnings.push({ type: 'notTravelRelated' });
  }
  if (extraction.bookings.length === 0) {
    warnings.push({ type: 'empty' });
  }

  if (!tripId) return warnings;

  const db = getDb();
  const trip = db.prepare('SELECT start_date, end_date FROM trips WHERE id = ?').get(tripId);
  if (!trip) return warnings;

  const existingBookings = db.prepare(`
    SELECT id, type, confirmation_ref FROM bookings WHERE trip_id = ?
  `).all(tripId);

  extraction.bookings.forEach((b, index) => {
    if (b.confidence?.overall === 'low') {
      warnings.push({ type: 'lowConfidence', bookingIndex: index });
    }

    const match = findDuplicateConfirmationRef(existingBookings, { type: b.type, confirmationRef: b.confirmationRef });
    if (match) {
      warnings.push({ type: 'duplicate', bookingIndex: index, existingBookingId: match.id });
    }

    const position = bookingDatePosition(trip, { startDatetime: b.startDatetime });
    if (position?.side === 'before') {
      warnings.push({ type: 'beforeTripStart', bookingIndex: index, suggestedStartDate: position.date });
    }
    if (position?.side === 'after') {
      warnings.push({ type: 'afterTripEnd', bookingIndex: index, suggestedEndDate: position.date });
    }
  });

  return warnings;
}

export function mapArtifactMetadata(row) {
  return {
    id: row.id,
    userId: row.user_id,
    tripId: row.trip_id,
    status: row.status,
    model: row.model,
    error: row.error,
    createdBookingIds: JSON.parse(row.created_booking_ids || '[]'),
    createdAt: row.created_at,
    extractedAt: row.extracted_at,
    confirmedAt: row.confirmed_at,
  };
}

async function runExtraction(userId, artifactId, validatedFiles, tripId) {
  const db = getDb();

  let tripContext = null;
  if (tripId) {
    const trip = db.prepare('SELECT start_date, end_date FROM trips WHERE id = ?').get(tripId);
    if (trip) {
      // Derive distinct resolved {city, countryCode} pairs across the trip's days (in day
      // order, de-duped by city) instead of the legacy trips.destinations column — this
      // reflects city_override corrections and per-day booking-derived geography, giving
      // Claude the trip's actual current identity rather than the original chip list.
      const bookings = listBookingsForTrip(tripId);
      const days = listDaysForTrip(tripId, userId, bookings);
      const destinations = [];
      const seen = new Set();
      for (const day of days) {
        const city = day.resolvedCity;
        if (!city || seen.has(city)) continue;
        seen.add(city);
        destinations.push({ city, countryCode: day.resolvedCountry || null });
      }
      tripContext = {
        startDate: trip.start_date,
        endDate: trip.end_date,
        destinations,
      };
    }
  }

  try {
    const { extraction, model } = await extractBookings({ actor: userId, files: filesForReader(validatedFiles), tripContext });

    const normalizedBookings = extraction.bookings.map((b) =>
      normalizeExtractedBooking(b, {
        artifactId, model, extractedAt: new Date().toISOString(), fileCount: validatedFiles.length,
      }));
    const normalizedExtraction = { ...extraction, bookings: normalizedBookings };

    db.prepare(`
      UPDATE import_artifacts
      SET status = 'extracted', model = ?, extracted_json = ?, extracted_at = datetime('now'), error = NULL
      WHERE id = ?
    `).run(model, JSON.stringify(normalizedExtraction), artifactId);

    const detail = getArtifactDetail(userId, artifactId);
    const warnings = computeWarnings(tripId, normalizedExtraction);
    return { artifact: detail.artifact, extraction: normalizedExtraction, warnings, cached: false };
  } catch (err) {
    markArtifactFailed(artifactId, err);
    throw err;
  }
}

export async function createArtifactAndExtract(userId, { tripId, inputs, force = false }) {
  if (tripId) assertTripAccess(userId, tripId);

  const validated = validateInputs(inputs);
  const fileHashes = validated.map((f) => f.contentHash);

  if (!force) {
    const cachedId = findCachedArtifact(userId, tripId, fileHashes);
    const detail = cachedId ? getArtifactDetail(userId, cachedId) : null;
    // D-38-5 (Plan 38): a multi-file extraction stored before provenance existed has no filePositions,
    // so reusing it would mint new bookings that show every upload. Treat it as a miss and read it again.
    // A single-file artifact needs no positions (its only file is the answer), so it is still reused.
    const lacksProvenance = detail && validated.length > 1
      && detail.extraction?.bookings?.some((b) => !b.detailsJson?.importedFrom?.filePositions);
    if (detail && !lacksProvenance) {
      const warnings = computeWarnings(detail.artifact.tripId, detail.extraction);
      return { artifact: detail.artifact, extraction: detail.extraction, warnings, cached: true };
    }
  }

  // After the reuse above, which makes no model call, and before anything is stored.
  assertAiAllowed(userId);

  const artifactId = storeArtifact(userId, { tripId: tripId || null, validated });

  return runExtraction(userId, artifactId, validated, tripId);
}

export async function reextractArtifact(userId, artifactId) {
  const artifactRow = assertArtifactAccess(userId, artifactId);
  const db = getDb();
  // Reading a plan for its bookings alone would overwrite its places.
  if (db.prepare(`SELECT 1 FROM import_artifacts WHERE id = ? AND ${IS_PLAN_SQL}`).get(artifactId)) {
    throw Object.assign(new Error('This upload is a whole plan. Paste it again to have it read again.'), { status: 400 });
  }

  const fileRows = db.prepare(`
    SELECT * FROM import_artifact_files WHERE artifact_id = ? ORDER BY position
  `).all(artifactId);

  const validatedFiles = fileRows.map((row) => ({
    kind: row.kind,
    mediaType: row.media_type,
    text: row.kind === 'text' ? row.content.toString('utf8') : null,
    base64: row.kind !== 'text' ? row.content.toString('base64') : null,
  }));

  assertAiAllowed(userId);

  db.prepare("UPDATE import_artifacts SET status = 'extracting' WHERE id = ?").run(artifactId);

  return runExtraction(userId, artifactId, validatedFiles, artifactRow.trip_id);
}

export async function confirmArtifact(userId, artifactId, { tripId, bookings }) {
  const artifactRow = assertArtifactAccess(userId, artifactId);
  if (!tripId) {
    throw Object.assign(new Error('tripId is required to confirm an import'), { status: 400 });
  }
  assertTripAccess(userId, tripId);

  if (!Array.isArray(bookings) || bookings.length === 0) {
    throw Object.assign(new Error('At least one booking is required to confirm'), { status: 400 });
  }

  const db = getDb();
  const extractedAt = new Date().toISOString();
  const model = artifactRow.model || 'unknown';

  const { fileCount } = db.prepare('SELECT COUNT(*) AS fileCount FROM import_artifact_files WHERE artifact_id = ?').get(artifactId);

  // Normalize every booking before the first write, so one bad filePositions list (400) cannot leave
  // the earlier bookings of the same confirm created.
  const normalizedBookings = bookings.map((clientBooking) =>
    normalizeExtractedBooking(clientBooking, { artifactId, model, extractedAt, fileCount }));

  const created = [];
  // Sequential — each createBooking() triggers Nominatim/Unsplash network calls downstream
  // via syncStopWithBooking; do not Promise.all to avoid stampeding external APIs.
  for (const [index, normalized] of normalizedBookings.entries()) {
    const payload = {
      type: normalized.type,
      title: normalized.title,
      confirmationRef: normalized.confirmationRef,
      bookingSource: normalized.bookingSource,
      startDatetime: normalized.startDatetime,
      endDatetime: normalized.endDatetime,
      origin: normalized.origin,
      destination: normalized.destination,
      terminalOrStation: normalized.terminalOrStation,
      originTz: normalized.originTz,
      destinationTz: normalized.destinationTz,
      detailsJson: normalized.detailsJson,
    };
    // owner decision 2026-12-22 (arrival pins): the later bookings are not stored yet; the earlier ones already are.
    const booking = await createBooking(userId, tripId, payload, { pendingBookings: normalizedBookings.slice(index + 1) });
    created.push(booking);
  }

  db.prepare(`
    UPDATE import_artifacts
    SET trip_id = ?, created_booking_ids = ?, status = 'confirmed', confirmed_at = datetime('now')
    WHERE id = ?
  `).run(tripId, JSON.stringify(created.map((b) => b.id)), artifactId);

  // D-37-3 (Plan 37): the documents of the bookings just created are read in the background, every file of every kind each booking owns (a pasted confirmation included, D-37-8). Outside any transaction.
  const fileKeys = new Set();
  for (const booking of created) {
    for (const file of importFileRowsOf(booking.detailsJson)) fileKeys.add(artifactFileKey(file.id));
  }
  kickDocumentReads([...fileKeys]);

  return { bookings: created };
}

export function listArtifactsForTrip(userId, tripId) {
  assertTripAccess(userId, tripId);
  const db = getDb();
  const rows = db.prepare(`
    SELECT id, user_id, trip_id, status, model, error, created_booking_ids, created_at, extracted_at, confirmed_at
    FROM import_artifacts
    WHERE trip_id = ?
    ORDER BY created_at DESC
  `).all(tripId);
  return rows.map(mapArtifactMetadata);
}

export function getArtifactDetail(userId, artifactId) {
  const row = assertArtifactAccess(userId, artifactId);
  const extraction = row.extracted_json ? JSON.parse(row.extracted_json) : null;
  return { artifact: mapArtifactMetadata(row), extraction };
}

export function getArtifactFile(userId, artifactId, position) {
  assertArtifactAccess(userId, artifactId);
  const db = getDb();
  const file = db.prepare(`
    SELECT media_type, filename, content
    FROM import_artifact_files
    WHERE artifact_id = ? AND position = ?
  `).get(artifactId, Number(position));
  if (!file) {
    throw Object.assign(new Error('File not found'), { status: 404 });
  }
  return file;
}

export function deleteArtifact(userId, artifactId) {
  assertArtifactAccess(userId, artifactId);
  const db = getDb();
  db.prepare('DELETE FROM import_artifacts WHERE id = ?').run(artifactId);
  return { ok: true };
}
