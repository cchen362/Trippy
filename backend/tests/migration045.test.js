import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import { up as rebuildAs041 } from '../src/db/migrations/041_mcp_itinerary_drafts.js';
import { up } from '../src/db/migrations/045_mcp_draft_request.js';

// F-45-36: migration 045 rebuilds mcp_drafts. The runner cannot stop at 044, so the test migrates a fresh database, puts
// the table back into its 041 shape by running 041's own up() again, and runs 045 inside a transaction, as the runner does.
const STATUSES = ['pending', 'applied', 'expired', 'stale', 'invalid', 'rejected'];
const KINDS = ['booking', 'delete', 'itinerary'];

let tmpDir;
let userId;
let tokens;

const addToken = (hash) => getDb().prepare(`
  INSERT INTO integration_tokens (user_id, name, token_hash, token_prefix, scopes_json) VALUES (?, ?, ?, 'trp_mig', '["trips:write"]') RETURNING id
`).get(userId, hash, hash).id;
const addDraft = (token, key, { kind = 'booking', status = 'pending' } = {}) => getDb().prepare(`
  INSERT INTO mcp_drafts (
    user_id, token_id, idempotency_key, kind, target_json, bookings_json, issues_json, planned_effects_json, source_json,
    booking_fingerprint, status, status_reason, result_json, created_at, expires_at, applied_at, operations_json
  ) VALUES (?, ?, ?, ?, '{"tripId":"t"}', '[{"title":"x"}]', '[]', '[]', '{"kind":"manual"}', 'fp-' || ?, ?, 'why', '{"status":"applied"}',
    '2099-01-01 10:00:00', '2099-01-01T10:30:00.000Z', '2099-01-01T10:05:00.000Z', '[1]')
`).run(userId, token, key, kind, key, status);

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-migration045-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  const db = getDb();
  userId = db.prepare("INSERT INTO users (username, password_hash, display_name, is_admin) VALUES ('mig', 'hash', 'Mig', 1) RETURNING id").get().id;
  tokens = [addToken('one'), addToken('two')];
  db.transaction(() => rebuildAs041(db))();
});

afterEach(() => {
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

describe('migration 045', () => {
  it('starts from a table that has the old rule', () => {
    addDraft(tokens[0], 'same');
    expect(() => addDraft(tokens[1], 'same')).toThrow(/UNIQUE/);
  });

  it('keeps every row of every kind and status, value for value, with no digest', () => {
    const db = getDb();
    for (const kind of KINDS) for (const status of STATUSES) addDraft(tokens[0], `${kind}-${status}`, { kind, status });
    const before = db.prepare('SELECT * FROM mcp_drafts ORDER BY id').all();
    expect(before).toHaveLength(18);

    db.transaction(() => up(db))();

    const after = db.prepare('SELECT * FROM mcp_drafts ORDER BY id').all();
    expect(after).toEqual(before.map((row) => ({ ...row, request_digest: null })));
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_mcp_drafts_status_expiry'").get()).toBeTruthy();
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'mcp_drafts_new'").get()).toBeUndefined();
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });

  it('makes a key unique per token, not per person', () => {
    const db = getDb();
    db.transaction(() => up(db))();
    addDraft(tokens[0], 'same');
    expect(() => addDraft(tokens[1], 'same')).not.toThrow();
    expect(() => addDraft(tokens[0], 'same')).toThrow(/UNIQUE/);
  });
});
