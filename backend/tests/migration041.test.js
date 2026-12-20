import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import { up } from '../src/db/migrations/041_mcp_itinerary_drafts.js';

// Plan 39 W2 (D-39-9): migration 041 rebuilds mcp_drafts. The runner cannot stop at 040, so the test
// migrates a fresh database, puts the table back into its 034 shape with rows of every status, and runs
// 041's own up() inside a transaction, exactly as the runner does.

const TABLE_034 = `
  CREATE TABLE mcp_drafts (
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_id TEXT NOT NULL REFERENCES integration_tokens(id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'booking' CHECK (kind IN ('booking', 'delete')),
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
    UNIQUE(user_id, idempotency_key)
  );
  CREATE INDEX idx_mcp_drafts_status_expiry ON mcp_drafts(status, expires_at);
`;

const OLD_COLUMNS = [
  'id', 'user_id', 'token_id', 'idempotency_key', 'kind', 'target_json', 'bookings_json',
  'issues_json', 'planned_effects_json', 'source_json', 'trip_id', 'booking_fingerprint',
  'status', 'status_reason', 'result_json', 'created_at', 'expires_at', 'applied_at',
];

let tmpDir;
let userId;
let tokenId;

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-migration041-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  const db = getDb();
  userId = db.prepare(`
    INSERT INTO users (username, password_hash, display_name, is_admin) VALUES ('mig', 'hash', 'Mig', 1) RETURNING id
  `).get().id;
  tokenId = db.prepare(`
    INSERT INTO integration_tokens (user_id, name, token_hash, token_prefix, scopes_json)
    VALUES (?, 'mig', 'hash', 'trp_mig', '["trips:write"]') RETURNING id
  `).get(userId).id;
});

afterEach(() => {
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

function rebuildAs034() {
  getDb().exec('DROP TABLE mcp_drafts;');
  getDb().exec(TABLE_034);
}

function insertOldRow(db, { key, kind = 'booking', status, resultJson = null, appliedAt = null }) {
  return db.prepare(`
    INSERT INTO mcp_drafts (
      user_id, token_id, idempotency_key, kind, target_json, bookings_json, issues_json,
      planned_effects_json, source_json, booking_fingerprint, status, status_reason, result_json,
      created_at, expires_at, applied_at
    ) VALUES (?, ?, ?, ?, '{"tripId":"t"}', '[{"title":"x"}]', '[]', '[]', '{"kind":"manual"}', 'fp-' || ?, ?, ?, ?, '2026-12-01 10:00:00', '2026-12-01T10:30:00.000Z', ?)
    RETURNING id
  `).get(userId, tokenId, key, kind, key, status, status === 'applied' ? null : `reason ${key}`, resultJson, appliedAt).id;
}

describe('migration 041', () => {
  it('is applied in order after 040 on a fresh database', () => {
    const files = getDb().prepare('SELECT filename FROM _migrations ORDER BY id').all().map((r) => r.filename);
    expect(files.indexOf('041_mcp_itinerary_drafts.js')).toBe(files.indexOf('040_copilot_proposal_summary.sql') + 1);
  });

  it('keeps every row and every column value, adds operations_json as NULL, and accepts the itinerary kind', () => {
    const db = getDb();
    rebuildAs034();
    insertOldRow(db, { key: 'k-pending', status: 'pending' });
    insertOldRow(db, { key: 'k-applied', status: 'applied', resultJson: '{"status":"applied","bookings":[{"bookingId":"b1"}]}', appliedAt: '2026-12-01T10:05:00.000Z' });
    insertOldRow(db, { key: 'k-delete', kind: 'delete', status: 'applied', resultJson: '{"status":"applied","deleted":{"bookingId":"b2"}}', appliedAt: '2026-12-01T10:06:00.000Z' });
    insertOldRow(db, { key: 'k-stale', status: 'stale' });
    insertOldRow(db, { key: 'k-expired', status: 'expired' });
    insertOldRow(db, { key: 'k-invalid', status: 'invalid' });
    insertOldRow(db, { key: 'k-rejected', status: 'rejected' });

    const select = `SELECT ${OLD_COLUMNS.join(', ')} FROM mcp_drafts ORDER BY idempotency_key`;
    const before = db.prepare(select).all();
    expect(before).toHaveLength(7);

    db.transaction(() => up(db))();

    const after = db.prepare(select).all();
    expect(after).toEqual(before);
    expect(after.find((r) => r.idempotency_key === 'k-applied')).toMatchObject({
      status: 'applied',
      result_json: '{"status":"applied","bookings":[{"bookingId":"b1"}]}',
      applied_at: '2026-12-01T10:05:00.000Z',
    });
    expect(db.prepare('SELECT operations_json FROM mcp_drafts').all().every((r) => r.operations_json === null)).toBe(true);

    const insertItinerary = (kind, key) => db.prepare(`
      INSERT INTO mcp_drafts (user_id, token_id, idempotency_key, kind, target_json, bookings_json, issues_json, planned_effects_json, source_json, expires_at, operations_json)
      VALUES (?, ?, ?, ?, '{}', '[]', '[]', '{}', '{}', '2026-12-01T10:30:00.000Z', '[]')
    `).run(userId, tokenId, key, kind);
    expect(() => insertItinerary('itinerary', 'new-itinerary')).not.toThrow();
    expect(() => insertItinerary('mystery', 'new-mystery')).toThrow(/CHECK constraint/);

    // The pre-existing uniqueness rule and the status/expiry index survive the rebuild.
    expect(() => insertItinerary('itinerary', 'new-itinerary')).toThrow(/UNIQUE/);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_mcp_drafts_status_expiry'").get()).toBeTruthy();
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'mcp_drafts_new'").get()).toBeUndefined();
  });

  it('rebuilds an empty table', () => {
    const db = getDb();
    rebuildAs034();
    db.transaction(() => up(db))();
    expect(db.prepare('SELECT COUNT(*) AS n FROM mcp_drafts').get().n).toBe(0);
    expect(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'mcp_drafts'").get().sql).toContain("'itinerary'");
  });
});
