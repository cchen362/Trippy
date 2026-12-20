// Plan 39 W2 (D-39-9): mcp_drafts gains the 'itinerary' draft kind and a nullable
// operations_json column. SQLite cannot alter a CHECK constraint, so the table is rebuilt:
// create the new shape, copy every row, drop the old table, rename, recreate the index.
//
// Applied draft rows are the only record of what the MCP created (bookings carry no provenance
// column, F-39-19), so the copy must lose nothing. The row count is asserted after the copy and
// before the drop, and a mismatch throws, which rolls the whole migration back (the runner wraps
// each migration in one transaction). Nothing references mcp_drafts by foreign key, so the drop
// cannot cascade into other tables. Migrations 001-040 are never modified.
//
// booking_fingerprint keeps its name: it holds the fingerprint of the draft's own kind (a booking
// draft's booking fingerprint, a delete draft's delete fingerprint, an itinerary draft's itinerary
// fingerprint). bookings_json stays NOT NULL; an itinerary draft writes '[]' there.
const COLUMNS = [
  'id', 'user_id', 'token_id', 'idempotency_key', 'kind', 'target_json', 'bookings_json',
  'issues_json', 'planned_effects_json', 'source_json', 'trip_id', 'booking_fingerprint',
  'status', 'status_reason', 'result_json', 'created_at', 'expires_at', 'applied_at',
].join(', ');

export function up(db) {
  db.exec(`
    CREATE TABLE mcp_drafts_new (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_id TEXT NOT NULL REFERENCES integration_tokens(id) ON DELETE CASCADE,
      idempotency_key TEXT NOT NULL,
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
      UNIQUE(user_id, idempotency_key)
    );
    INSERT INTO mcp_drafts_new (${COLUMNS}) SELECT ${COLUMNS} FROM mcp_drafts;
  `);

  const before = db.prepare('SELECT COUNT(*) AS n FROM mcp_drafts').get().n;
  const after = db.prepare('SELECT COUNT(*) AS n FROM mcp_drafts_new').get().n;
  if (before !== after) {
    throw new Error(`Migration 041 copied ${after} of ${before} mcp_drafts rows; refusing to drop the original table.`);
  }

  db.exec(`
    DROP TABLE mcp_drafts;
    ALTER TABLE mcp_drafts_new RENAME TO mcp_drafts;
    CREATE INDEX idx_mcp_drafts_status_expiry ON mcp_drafts(status, expires_at);
  `);
}
