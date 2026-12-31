import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';
import express from 'express';
import cookieParser from 'cookie-parser';

// Plan 43 boundary: no Anthropic call is made for a person while a trip locks them. The SDK itself is the recorder,
// so nothing between a route and the provider is stubbed away. Two layers: each of claude.js's six model functions
// on its own, then every job of F-43-8 through its real route or service, once for a locked person and once for a
// person who is 'on' (so the test cannot pass by breaking the feature).
const sdk = vi.hoisted(() => ({ create: vi.fn(), stream: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => {
  class APIUserAbortError extends Error {}
  class APIConnectionError extends Error {}
  const Anthropic = vi.fn(() => ({ messages: { create: sdk.create, stream: sdk.stream } }));
  Anthropic.APIUserAbortError = APIUserAbortError;
  Anthropic.APIConnectionError = APIConnectionError;
  return { default: Anthropic };
});
vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn(async () => ({
    lat: 35.0116, lng: 135.7681, resolvedName: 'Resolved Place', resolvedAddress: 'Some Address',
    coordinateSystem: 'wgs84', coordinateSource: 'nominatim', locationStatus: 'resolved',
    confidence: 0.9, providerId: 'osm:1', countryCode: 'JP',
  })),
}));
vi.mock('../src/services/unsplash.js', () => ({
  selectPhoto: vi.fn(async () => ({ url: 'https://images.example/by-name.jpg', id: 'photo-1', photographer: 'A' })),
  trackDownload: vi.fn(),
}));
// The suite-wide stubs would hide two of the jobs under test.
vi.unmock('../src/services/discoveryPrewarm.js');
vi.unmock('../src/services/documentFacts.js');

import { config } from '../src/config.js';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import * as authService from '../src/services/auth.js';
import { createTrip, getTripDetail } from '../src/services/trips.js';
import { readTripState } from '../src/services/planTripState.js';
import {
  extractBookings, discoverDestination, generatePhotoDescriptor, readDocumentFacts, readPlan, readUpload, streamCopilotResponse,
} from '../src/services/claude.js';
import { searchDiscoveryCatalogue } from '../src/services/copilotGrounding.js';
import { createProposal } from '../src/services/copilotProposals.js';
import {
  __resetDocumentFactsForTests, documentReadsIdle, requeueUnreadDocuments,
} from '../src/services/documentFacts.js';
import { __resetRunningGenerationsForTests } from '../src/services/discoveryGeneration.js';
import { createToken } from '../src/services/integrationTokens.js';
import { issueUploadTicket, consumeUploadTicket } from '../src/services/mcp/uploads.js';
import { selectPhoto } from '../src/services/unsplash.js';
import aiRoutes from '../src/routes/ai.js';
import tripRoutes from '../src/routes/trips.js';
import copilotRoutes from '../src/routes/copilot.js';
import discoveryRoutes from '../src/routes/discovery.js';
import stopRoutes from '../src/routes/stops.js';
import bookingRoutes from '../src/routes/bookings.js';
import importRoutes from '../src/routes/imports.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const PDF = Buffer.from('%PDF-1.4 a booking document');
const isoDay = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const sdkCalls = () => sdk.create.mock.calls.length + sdk.stream.mock.calls.length;
const count = (sql, ...params) => getDb().prepare(sql).get(...params).n;

let server;
let baseUrl;
let tmpDir;
let user;

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use(cookieParser());
  app.use('/api/ai', aiRoutes);
  app.use('/api/trips', tripRoutes);
  app.use('/api/trips', copilotRoutes);
  app.use('/api/trips', discoveryRoutes);
  app.use('/api', stopRoutes);
  app.use('/api', bookingRoutes);
  app.use('/api', importRoutes);
  app.use(errorHandler);
  server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-ai-lock-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  user = authService.setup('lock-user', 'password123', 'Lock User').user;
  getDb().prepare("INSERT INTO auth_sessions (id, user_id, token, expires_at) VALUES ('s1', ?, 'token-1', datetime('now', '+1 day'))").run(user.id);
  config.documentFactsEnabled = true;
  __resetDocumentFactsForTests();
  __resetRunningGenerationsForTests();
  const answer = {
    content: [{ type: 'text', text: '{}' }], stop_reason: 'end_turn', model: 'mock', usage: { input_tokens: 1, output_tokens: 1 },
  };
  sdk.create.mockReset().mockResolvedValue(answer);
  sdk.stream.mockReset().mockImplementation(() => {
    const stream = { on: () => stream, abort: () => {}, finalMessage: async () => answer };
    return stream;
  });
  for (const method of ['log', 'warn', 'error']) vi.spyOn(console, method).mockImplementation(() => {});
});

afterEach(async () => {
  await settle();
  vi.restoreAllMocks();
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

// Lets the detached work (generation kicks, the document-read queue) reach the provider boundary and finish.
async function settle() {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
  await documentReadsIdle();
}

async function api(method, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: 'auth_token=token-1' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  const json = response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : null;
  const events = text.split('\n\n').filter((f) => f.startsWith('data: ')).map((f) => JSON.parse(f.slice(6)));
  return { status: response.status, json, events };
}

// The trip that locks: in Shanghai from yesterday to tomorrow.
function lockUser() {
  return createTrip(user.id, {
    title: 'Shanghai', startDate: isoDay(-1), endDate: isoDay(1), destinations: [{ city: 'Shanghai', countryCode: 'CN' }],
  }, { prewarmDiscovery: false }).trip;
}

// The trip the jobs run on: in Japan next year, so a lock found here can only have followed the person.
function makeJobTrip() {
  const detail = createTrip(user.id, {
    title: 'Kyoto', startDate: '2099-04-01', endDate: '2099-04-04', destinations: [{ city: 'Kyoto', countryCode: 'JP' }],
  }, { prewarmDiscovery: false });
  return { id: detail.trip.id, dayId: detail.days[0].id };
}

function insertBooking(tripId) {
  return getDb().prepare(`
    INSERT INTO bookings (trip_id, type, title, start_datetime, end_datetime, details_json)
    VALUES (?, 'hotel', 'Hotel Kyoto', '2099-04-01T15:00', '2099-04-02T11:00', '{}') RETURNING id
  `).get(tripId).id;
}

function insertStop(dayId) {
  return getDb().prepare("INSERT INTO stops (day_id, title, type, sort_order) VALUES (?, 'Old Garden', 'explore', 1) RETURNING id").get(dayId).id;
}

const attachmentCount = () => count('SELECT COUNT(*) AS n FROM booking_attachments');
const destinationCount = () => count('SELECT COUNT(*) AS n FROM discovery_destinations');
const namedPhotoStops = () => count("SELECT COUNT(*) AS n FROM stops WHERE unsplash_photo_url = 'https://images.example/by-name.jpg'");

// Every job of F-43-8. `drive` is the user's action; `done` proves the part that is not AI happened (D-43-6).
const HOTEL_WITH_FILE = { type: 'hotel', title: 'Hotel Nara', startDatetime: '2099-05-01T15:00', endDatetime: '2099-05-02T11:00', detailsJson: { importedFrom: { filePositions: [0] } } };

function addPlanFile(artifactId) {
  getDb().prepare(`
    INSERT INTO import_artifact_files (artifact_id, position, kind, media_type, filename, size_bytes, content_hash, content)
    VALUES (?, 0, 'pdf', 'application/pdf', 'p.pdf', ?, 'hash-plan', ?)
  `).run(artifactId, PDF.length, PDF);
}

const JOBS = [
  {
    name: 'a co-pilot turn',
    drive: (trip) => api('POST', `/api/trips/${trip.id}/copilot`, { message: 'What is on tomorrow?' }),
    done: (result) => {
      expect(result.status).toBe(423);
      expect(result.json).toMatchObject({ code: 'ai_paused', ai: { state: 'locked', place: 'China' } });
      expect(count('SELECT COUNT(*) AS n FROM copilot_messages')).toBe(0);
    },
  },
  {
    name: 'a booking import',
    drive: (trip) => api('POST', '/api/import/artifacts', { tripId: trip.id, inputs: [{ kind: 'text', content: 'Hotel Kyoto, 1 April' }] }),
    done: (result) => {
      expect(result.status).toBe(423);
      expect(result.json.code).toBe('ai_paused');
      expect(count('SELECT COUNT(*) AS n FROM import_artifacts')).toBe(0);
    },
  },
  {
    name: 'reading a pasted plan',
    drive: () => api('POST', '/api/import/plans', { inputs: [{ kind: 'text', content: 'Day 1: Kyoto' }] }),
    done: (result) => {
      expect(result.status).toBe(423);
      expect(result.json).toMatchObject({ code: 'ai_paused', ai: { state: 'locked', place: 'China' } });
      expect(count('SELECT COUNT(*) AS n FROM import_artifacts')).toBe(0);
    },
  },
  {
    name: 'reading an import for a trip',
    drive: (trip) => api('POST', '/api/import/plans', { tripId: trip.id, inputs: [{ kind: 'text', content: 'Day 1: Kyoto' }] }),
    done: (result) => {
      expect(result.status).toBe(423);
      expect(result.json.code).toBe('ai_paused');
      expect(count('SELECT COUNT(*) AS n FROM import_artifacts')).toBe(0);
    },
  },
  {
    // Read before the lock, added during it: the place goes in, and nothing is read or warmed (D-43-6).
    name: 'adding a pasted plan to a trip',
    prepare: (trip) => {
      const artifactId = getDb().prepare(`
        INSERT INTO import_artifacts (user_id, trip_id, status, extracted_json) VALUES (?, ?, 'extracted', ?) RETURNING id
      `).get(user.id, trip.id, JSON.stringify({ plan: { kind: 'plan', readFor: { tripId: trip.id, destinations: [] } } })).id;
      addPlanFile(artifactId);
      return { artifactId };
    },
    drive: (trip, { artifactId }) => {
      const { basis, startDate } = readTripState(user.id, trip.id);
      return api('POST', `/api/import/plans/${artifactId}/add`, {
        basis, startDate, destinations: [], undated: [], bookings: [HOTEL_WITH_FILE],
        days: [{ day: 1, night: null, places: [{ ref: 'p1', name: 'Example Park', title: 'Example Park', type: 'explore', city: 'Nara' }] }],
      });
    },
    done: (result) => {
      expect(result.events.at(-1)).toMatchObject({ type: 'done', alreadySaved: false });
      expect(namedPhotoStops()).toBeGreaterThan(0);
      expect(count('SELECT COUNT(*) AS n FROM document_fact_reads')).toBe(0);
      expect(destinationCount()).toBe(0);
    },
  },
  {
    // Read before the lock, saved during it: the trip is made, its file is held and nothing is warmed (D-43-6).
    name: 'saving a pasted plan',
    prepare: () => {
      const artifactId = getDb().prepare(`
        INSERT INTO import_artifacts (user_id, status, extracted_json) VALUES (?, 'extracted', '{"plan":{"kind":"plan"}}') RETURNING id
      `).get(user.id).id;
      addPlanFile(artifactId);
      return { artifactId };
    },
    drive: (trip, { artifactId }) => api('POST', `/api/import/plans/${artifactId}/save`, {
      trip: { title: 'Nara', startDate: '2099-05-01', endDate: '2099-05-02', destinations: [{ city: 'Nara', countryCode: 'JP' }] },
      bookings: [HOTEL_WITH_FILE],
      days: [{ day: 1, night: null, places: [{ ref: 'p1', name: 'Example Park', title: 'Example Park', type: 'explore', city: 'Nara' }] }],
      undated: [{ ref: 'p2', name: 'Example Lane', title: 'Example Lane', type: 'explore', city: 'Nara', category: 'culture' }],
    }),
    done: (result) => {
      expect(result.events.at(-1)).toMatchObject({ type: 'done', alreadySaved: false });
      expect(count("SELECT COUNT(*) AS n FROM trips WHERE title = 'Nara'")).toBe(1);
      expect(namedPhotoStops()).toBe(2);
      expect(count('SELECT COUNT(*) AS n FROM document_fact_reads')).toBe(0);
      expect(destinationCount()).toBe(0);
    },
  },
  {
    name: 'a Discovery open of a never-generated city',
    drive: (trip) => api('POST', `/api/trips/${trip.id}/discover`, { destination: 'Kyoto', countryCode: 'JP' }),
    done: (result) => {
      expect(result.events).toEqual([expect.objectContaining({ type: 'error', code: 'ai_paused' })]);
      expect(destinationCount()).toBe(0);
    },
  },
  {
    name: 'the pre-warm at trip create',
    drive: () => api('POST', '/api/trips', {
      title: 'Nara', startDate: '2099-05-01', endDate: '2099-05-03', destinations: [{ city: 'Nara', countryCode: 'JP' }],
    }),
    done: (result) => {
      expect(result.status).toBe(201);
      expect(destinationCount()).toBe(0);
    },
  },
  {
    name: 'the pre-warm at chip save',
    drive: (trip) => api('PATCH', `/api/trips/${trip.id}`, { destinations: [{ city: 'Nara', countryCode: 'JP' }] }),
    done: (result) => {
      expect(result.status).toBe(200);
      expect(destinationCount()).toBe(0);
    },
  },
  {
    name: "the co-pilot's catalogue search",
    drive: (trip) => searchDiscoveryCatalogue(getTripDetail(trip.id, user.id), { destination: 'Kyoto' }, { actor: user.id }),
    done: (result) => {
      expect(result).toMatchObject({ catalogueState: 'generation_paused', places: [] });
      expect(result.note).toBeTruthy();
      expect(destinationCount()).toBe(0);
    },
  },
  {
    name: 'a stop add',
    drive: (trip) => api('POST', `/api/days/${trip.dayId}/stops`, { title: 'Kinkakuji', type: 'explore' }),
    done: (result) => {
      expect(result.status).toBe(201);
      expect(selectPhoto).toHaveBeenCalledWith(expect.objectContaining({ query: 'Resolved Place Kyoto' }));
      expect(namedPhotoStops()).toBe(1);
    },
  },
  {
    name: 'a stop edit',
    prepare: (trip) => ({ stopId: insertStop(trip.dayId) }),
    drive: (trip, { stopId }) => api('PATCH', `/api/stops/${stopId}`, { title: 'New Garden' }),
    done: (result) => {
      expect(result.status).toBe(200);
      expect(namedPhotoStops()).toBe(1);
    },
  },
  {
    name: 'a photo backfill',
    prepare: (trip) => ({ stopId: insertStop(trip.dayId) }),
    drive: (trip) => api('POST', `/api/trips/${trip.id}/refresh-photos`),
    done: (result) => {
      expect(result.status).toBe(200);
      expect(namedPhotoStops()).toBe(1);
    },
  },
  {
    name: "a booking's own stop",
    drive: (trip) => api('POST', `/api/trips/${trip.id}/bookings`, {
      type: 'hotel', title: 'Hotel Kyoto', startDatetime: '2099-04-01T15:00', endDatetime: '2099-04-02T11:00', destination: 'Kyoto',
    }),
    done: (result) => {
      expect(result.status).toBe(201);
      expect(namedPhotoStops()).toBe(1);
    },
  },
  {
    name: 'a co-pilot proposal apply',
    prepare: (trip) => ({
      proposalId: createProposal({
        tripId: trip.id, userId: user.id, messageId: null,
        operations: [{ action: 'add_stop', dayId: trip.dayId, stop: { title: 'Nishiki Market', type: 'food' } }],
      }).proposalId,
    }),
    drive: (trip, { proposalId }) => api('POST', `/api/trips/${trip.id}/copilot/apply`, { proposalId }),
    done: (result) => {
      expect(result.status).toBe(200);
      expect(namedPhotoStops()).toBe(1);
    },
  },
  {
    name: 'a document upload',
    prepare: (trip) => ({ bookingId: insertBooking(trip.id) }),
    drive: (trip, { bookingId }) => api('POST', `/api/bookings/${bookingId}/attachments`, { mediaType: 'application/pdf', content: PDF.toString('base64') }),
    done: (result) => {
      expect(result.status).toBe(201);
      expect(attachmentCount()).toBe(1);
      expect(count('SELECT COUNT(*) AS n FROM document_fact_reads')).toBe(0);
    },
  },
  {
    name: 'a document uploaded over MCP',
    prepare: (trip) => {
      const bookingId = insertBooking(trip.id);
      const tokenId = createToken(user.id, { name: 'mcp', scopes: ['documents:write'] }).record.id;
      const sha256 = createHash('sha256').update(PDF).digest('hex');
      return { ticket: issueUploadTicket({ userId: user.id, tokenId, bookingId, mediaType: 'application/pdf', sizeBytes: PDF.length, sha256 }) };
    },
    drive: (trip, { ticket }) => consumeUploadTicket(ticket.id, { body: PDF, contentType: 'application/pdf' }),
    done: () => {
      expect(count('SELECT COUNT(*) AS n FROM booking_attachments WHERE uploaded_by_user_id = ?', user.id)).toBe(1);
    },
  },
  {
    name: 'an import confirm',
    prepare: (trip) => {
      const artifactId = getDb().prepare(
        "INSERT INTO import_artifacts (user_id, trip_id, status) VALUES (?, ?, 'extracted') RETURNING id",
      ).get(user.id, trip.id).id;
      getDb().prepare(`
        INSERT INTO import_artifact_files (artifact_id, position, kind, media_type, filename, size_bytes, content_hash, content)
        VALUES (?, 0, 'pdf', 'application/pdf', 'b.pdf', ?, 'hash-1', ?)
      `).run(artifactId, PDF.length, PDF);
      return { artifactId };
    },
    drive: (trip, { artifactId }) => api('POST', `/api/import/artifacts/${artifactId}/confirm`, {
      tripId: trip.id,
      bookings: [{ type: 'hotel', title: 'Hotel Kyoto', startDatetime: '2099-04-01T15:00', endDatetime: '2099-04-02T11:00', destination: 'Kyoto', detailsJson: {} }],
    }),
    done: (result) => {
      expect(result.status).toBe(201);
      expect(count('SELECT COUNT(*) AS n FROM bookings')).toBe(1);
      expect(namedPhotoStops()).toBe(1);
    },
  },
  {
    name: 'the boot pass',
    prepare: (trip) => {
      getDb().prepare(`
        INSERT INTO booking_attachments (booking_id, media_type, size_bytes, content, content_hash)
        VALUES (?, 'application/pdf', ?, ?, 'hash-boot')
      `).run(insertBooking(trip.id), PDF.length, PDF);
      return {};
    },
    drive: () => requeueUnreadDocuments(),
    done: (queued) => {
      expect(queued).toBe(0);
    },
  },
];

describe('every job of F-43-8', () => {
  for (const job of JOBS) {
    it(`makes no Anthropic request for a locked person: ${job.name}`, async () => {
      const trip = makeJobTrip();
      const prepared = job.prepare?.(trip) ?? {};
      lockUser();

      const result = await job.drive(trip, prepared);
      await settle();

      expect(sdkCalls()).toBe(0);
      job.done(result);
    });

    it(`reaches Anthropic for a person who is on: ${job.name}`, async () => {
      const trip = makeJobTrip();
      const prepared = job.prepare?.(trip) ?? {};

      await job.drive(trip, prepared);
      await settle();

      expect(sdkCalls()).toBeGreaterThan(0);
    });
  }

  it('reads a held document once AI is resumed, and not before', async () => {
    const trip = makeJobTrip();
    const bookingId = insertBooking(trip.id);
    const lockTrip = lockUser();
    await api('POST', `/api/bookings/${bookingId}/attachments`, { mediaType: 'application/pdf', content: PDF.toString('base64') });
    await settle();
    expect((await api('POST', '/api/ai/resume')).status).toBe(409);

    // The lock was seen, so losing the trip leaves the person paused (D-43-9), and still nothing is read.
    getDb().prepare('DELETE FROM trips WHERE id = ?').run(lockTrip.id);
    requeueUnreadDocuments();
    await settle();
    expect(sdkCalls()).toBe(0);

    const resumed = await api('POST', '/api/ai/resume');
    await settle();
    expect(resumed.json.state).toBe('on');
    expect(sdk.create).toHaveBeenCalledTimes(1);
  });
});

describe('each model function refuses on its own', () => {
  const res = { setHeader() {}, flushHeaders() {}, write() {}, end() {}, on() {}, off() {} };
  const FUNCTIONS = {
    extractBookings: (actor) => extractBookings({ actor, files: [{ kind: 'text', content: 'Hotel' }] }),
    readPlan: (actor) => readPlan({ actor, files: [{ kind: 'text', content: 'Day 1: Kyoto' }] }),
    readUpload: (actor) => readUpload({ actor, files: [{ kind: 'text', content: 'Day 1: Kyoto' }] }),
    discoverDestination: (actor) => discoverDestination(actor, 'kyoto', []),
    generatePhotoDescriptor: (actor) => generatePhotoDescriptor({ actor, title: 'Kinkakuji' }),
    readDocumentFacts: (actor) => readDocumentFacts({
      actor, document: { kind: 'text', content: 'Hotel' }, context: { bookings: [{ type: 'hotel', title: 'Hotel' }], trip: {} },
    }),
    streamCopilotResponse: (actor) => streamCopilotResponse(actor, [], {}, res),
  };

  for (const [name, call] of Object.entries(FUNCTIONS)) {
    it(`${name} makes no request for a locked person, or with no actor`, async () => {
      lockUser();
      await expect(call(user.id)).rejects.toMatchObject({ code: 'ai_paused', status: 423 });
      await expect(call(undefined)).rejects.toThrow('AI access needs the acting user');
      expect(sdkCalls()).toBe(0);
    });
  }

  it('claude.js is the only file that imports the SDK, and it builds one client', () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
    const files = readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js'));
    const importers = files.filter((f) => readFileSync(join(src, f), 'utf8').includes('@anthropic-ai/sdk'));
    expect(importers.map((f) => f.replace(/\\/g, '/'))).toEqual(['services/claude.js']);
    expect(readFileSync(join(src, 'services', 'claude.js'), 'utf8').match(/new Anthropic\(/g)).toHaveLength(1);
  });
});
