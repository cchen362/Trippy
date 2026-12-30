// F-45-36 (Plan 45): an idempotencyKey names one request of one token. The uniqueness rule moves from the user to the
// token, so two assistants of one person cannot collide, and request_digest remembers what was asked, so a key used
// again for something else is refused. SQLite cannot alter a UNIQUE constraint, so the table is rebuilt the way 041
// did it: nothing references mcp_drafts by foreign key, and the copy is counted before the old table is dropped.
//
// Rows from before this migration keep a NULL digest: what they asked is not known, so their keys are never answered
// with the old draft. They were unique per user, so they are unique per token as well.
const COLUMNS = [
  'id', 'user_id', 'token_id', 'idempotency_key', 'kind', 'target_json', 'bookings_json',
  'issues_json', 'planned_effects_json', 'source_json', 'trip_id', 'booking_fingerprint',
  'status', 'status_reason', 'result_json', 'created_at', 'expires_at', 'applied_at', 'operations_json',
].join(', ');

export function up(db) {
  db.exec(`
    CREATE TABLE mcp_drafts_new (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_id TEXT NOT NULL REFERENCES integration_tokens(id) ON DELETE CASCADE,
      idempotency_key TEXT NOT NULL,
      request_digest TEXT NULL,
      kind TEXT NOT NULL DEFAULT 'booking' CHECK (kind IN ('booking', 'delete', 'itinerary')),
      target_json TEXT NOT NULL,
      bookings_json TEXT NOT NULL,
      issues_json TEXT NOT NULL,
      planned_effects_json TEXT NOT NULL,
      source_json TEXT NOT NULL,
      trip_id TEXT NULL REFERENCES trips(id) ON DELETE CASCADE,
      booking_fingerprint TEXT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'expired', 'stale', 'invalid', 'rejected')),
      status_reason TEXT NULL,
      result_json TEXT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      applied_at TEXT NULL,
      operations_json TEXT NULL,
      UNIQUE(token_id, idempotency_key)
    );
    INSERT INTO mcp_drafts_new (${COLUMNS}) SELECT ${COLUMNS} FROM mcp_drafts;
  `);

  const before = db.prepare('SELECT COUNT(*) AS n FROM mcp_drafts').get().n;
  const after = db.prepare('SELECT COUNT(*) AS n FROM mcp_drafts_new').get().n;
  if (before !== after) {
    throw new Error(`Migration 045 copied ${after} of ${before} mcp_drafts rows; refusing to drop the original table.`);
  }

  db.exec(`
    DROP TABLE mcp_drafts;
    ALTER TABLE mcp_drafts_new RENAME TO mcp_drafts;
    CREATE INDEX idx_mcp_drafts_status_expiry ON mcp_drafts(status, expires_at);
  `);
}
