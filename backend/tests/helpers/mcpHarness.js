// The MCP endpoint over a temp database for the Plan 45 suites: one owner, one invented trip, one connected client.
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';
import { initDb, getDb } from '../../src/db/database.js';
import { runMigrations } from '../../src/db/migrations.js';
import * as authService from '../../src/services/auth.js';
import { createToken } from '../../src/services/integrationTokens.js';
import { createTrip } from '../../src/services/trips.js';
import { createTrippyMcpServer } from '../../src/services/mcp/server.js';

export async function startHarness() {
  const tmpDir = mkdtempSync(join(tmpdir(), 'trippy-mcp-harness-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  const owner = authService.setup('mcp-owner', 'password123', 'MCP Owner').user;
  const open = [];
  const connectAs = async (userId, scopes = ['trips:read', 'trips:write', 'documents:write']) => {
    const tokenId = createToken(userId, { name: 'harness', scopes }).record.id;
    const server = createTrippyMcpServer({
      authInfo: { token: 'test', clientId: tokenId, scopes, extra: { userId, tokenId } },
      appUrl: 'http://localhost:5174',
      publicUrl: 'http://localhost:3002/mcp',
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const connected = new Client({ name: 'harness', version: '1.0.0' });
    await Promise.all([server.connect(serverTransport), connected.connect(clientTransport)]);
    open.push(connected, server);
    return connected;
  };
  const client = await connectAs(owner.id);

  let keys = 0;
  const call = (name, args) => client.callTool({ name, arguments: args });
  return {
    owner,
    client,
    connectAs,
    call,
    // Prepares with a fresh key; the caller's own idempotencyKey wins.
    prepare: async (args) => (await call('prepare_draft', { idempotencyKey: `key-${keys += 1}`, ...args })).structuredContent,
    apply: (draftId) => call('apply_draft', { draftId }),
    makeTrip: (overrides = {}) => createTrip(owner.id, {
      title: 'Porto in May', startDate: '2099-05-10', endDate: '2099-05-14', destinations: [{ city: 'Porto', countryCode: 'PT' }], ...overrides,
    }, { prewarmDiscovery: false }).trip,
    async stop() {
      for (const end of open) await end.close();
      getDb().close();
      rmSync(tmpDir, { recursive: true });
    },
  };
}

export const rowOf = (table, id) => getDb().prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
export const datesOf = (tripId) => getDb().prepare('SELECT date FROM days WHERE trip_id = ? ORDER BY date').all(tripId).map((d) => d.date);
export const dayId = (tripId, date) => getDb().prepare('SELECT id FROM days WHERE trip_id = ? AND date = ?').get(tripId, date).id;
export const stopsOn = (tripId, date) => getDb().prepare(`
  SELECT s.* FROM stops s JOIN days d ON d.id = s.day_id WHERE d.trip_id = ? AND d.date = ? ORDER BY s.sort_order
`).all(tripId, date);
export const stopOfBooking = (bookingId) => getDb().prepare(`
  SELECT s.*, d.date FROM stops s JOIN days d ON d.id = s.day_id WHERE s.booking_id = ?
`).get(bookingId);
export const addStop = (tripId, date, title, extra = {}) => getDb().prepare(`
  INSERT INTO stops (day_id, title, type, sort_order, note, booking_id, booking_required) VALUES (?, ?, 'explore', ?, ?, ?, 0) RETURNING *
`).get(dayId(tripId, date), title, extra.position ?? 1, extra.note ?? null, extra.bookingId ?? null);
export const draftCount = () => getDb().prepare('SELECT COUNT(*) AS n FROM mcp_drafts').get().n;
export const codesOf = (preview, severity) => preview.issues.filter((i) => !severity || i.severity === severity).map((i) => i.code);
