// Plan 43 (AI region lock): each user's AI pause state, and who uploaded a booking attachment, so a document
// read that runs later is done as that person.
//
// ai_cleared_at (when the person last turned AI on) is backfilled to this migration's own time, so trips that
// ended before the deploy put nobody in 'paused'. Timestamps are ISO 8601 UTC written from JS: SQLite's
// datetime('now') text carries no zone and Date reads it as local time.
//
// New migration file only; never modify 001-042.

export function up(db) {
  db.exec('ALTER TABLE users ADD COLUMN ai_cleared_at TEXT');
  db.exec('ALTER TABLE users ADD COLUMN ai_paused_at TEXT');
  db.exec("ALTER TABLE users ADD COLUMN ai_pause_reason TEXT CHECK (ai_pause_reason IN ('region','manual'))");
  db.exec('ALTER TABLE users ADD COLUMN ai_pause_place TEXT');
  db.exec('ALTER TABLE booking_attachments ADD COLUMN uploaded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL');
  db.prepare('UPDATE users SET ai_cleared_at = ?').run(new Date().toISOString());
}
