// Plan 28 W2.6: the durable MCP draft/apply flow, exercised against a temp
// SQLite DB with only external I/O mocked (mirrors tests/copilotProposals.test.js) —
// the real validate/draft/fingerprint/transaction code runs for every case.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createHash } from 'crypto';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';

vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn().mockResolvedValue({
    lat: 30.0, lng: 120.0, resolvedName: 'Resolved Place', resolvedAddress: 'Some Address',
    coordinateSystem: 'wgs84', coordinateSource: 'nominatim', locationStatus: 'resolved',
    confidence: 0.9, providerId: 'osm:1', countryCode: 'JP',
  }),
}));
vi.mock('../src/services/unsplash.js', () => ({
  selectPhoto: vi.fn().mockResolvedValue(null),
  trackDownload: vi.fn(),
}));
// tools.js reads DISCOVERY_CATEGORIES from claude.js, so keep the real constants and stub only the model call.
vi.mock('../src/services/claude.js', async (importOriginal) => ({
  ...(await importOriginal()),
  generatePhotoDescriptor: vi.fn().mockResolvedValue(null),
}));

import { resolvePlace } from '../src/services/placeResolver.js';
import * as authService from '../src/services/auth.js';
import { createTrip } from '../src/services/trips.js';
import { createBooking } from '../src/services/bookings.js';
import { createExpense } from '../src/services/expenses.js';
import { addAttachment } from '../src/services/attachments.js';
import { createToken } from '../src/services/integrationTokens.js';
import { inviteCollaborator } from '../src/services/collaboration.js';
import { createTrippyMcpServer } from '../src/services/mcp/server.js';
import { computeBookingFingerprint } from '../src/services/mcp/drafts.js';

const APP_URL = 'http://localhost:5174';
const PUBLIC_URL = 'http://localhost:3002/mcp';

let tmpDir;
let owner;

function authInfoFor(userId, scopes, tokenRecordId) {
  return { token: 'test', clientId: tokenRecordId, scopes, extra: { userId, tokenId: tokenRecordId } };
}

async function connectClient(authInfo) {
  const server = createTrippyMcpServer({ authInfo, appUrl: APP_URL, publicUrl: PUBLIC_URL });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  return { client, server };
}

function tokenFor(userId, scopes) {
  return createToken(userId, { name: 'test-token', scopes }).record.id;
}

async function futureTrip(userId, overrides = {}) {
  return createTrip(userId, {
    title: 'Kyoto autumn',
    startDate: '2099-11-01',
    endDate: '2099-11-05',
    destinations: [{ city: 'Kyoto', countryCode: 'JP' }],
    ...overrides,
  }).trip;
}

function hotelBooking(overrides = {}) {
  return {
    type: 'hotel',
    title: 'Hotel Granvia',
    startDatetime: '2099-11-02T15:00:00',
    endDatetime: '2099-11-04T11:00:00',
    destination: 'Kyoto',
    ...overrides,
  };
}

function flightBooking(overrides = {}) {
  return {
    type: 'flight',
    title: 'ANA 123',
    confirmationRef: 'ABC123',
    startDatetime: '2099-11-02T09:00:00',
    origin: 'HND',
    destination: 'KIX',
    originTz: 'Asia/Tokyo',
    destinationTz: 'Asia/Tokyo',
    ...overrides,
  };
}

function manualSource() {
  return { kind: 'manual' };
}

function countBookingRows(tripId) {
  return getDb().prepare('SELECT COUNT(*) AS n FROM bookings WHERE trip_id = ?').get(tripId).n;
}

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-mcp-drafts-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  owner = authService.setup('mcp-drafts-owner', 'password123', 'MCP Drafts Owner').user;
  resolvePlace.mockClear();
  resolvePlace.mockResolvedValue({
    lat: 30.0, lng: 120.0, resolvedName: 'Resolved Place', resolvedAddress: 'Some Address',
    coordinateSystem: 'wgs84', coordinateSource: 'nominatim', locationStatus: 'resolved',
    confidence: 0.9, providerId: 'osm:1', countryCode: 'JP',
  });
});

afterEach(() => {
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

describe('prepare_draft idempotency', () => {
  it('returns the same draftId for the same idempotencyKey and inserts exactly one row', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const args = { idempotencyKey: 'key-1', target: { tripId: trip.id }, bookings: [hotelBooking()], source: manualSource() };
      const first = await client.callTool({ name: 'prepare_draft', arguments: args });
      const second = await client.callTool({ name: 'prepare_draft', arguments: args });
      expect(first.structuredContent.draftId).toBe(second.structuredContent.draftId);
      const count = getDb().prepare('SELECT COUNT(*) AS n FROM mcp_drafts WHERE idempotency_key = ?').get('key-1').n;
      expect(count).toBe(1);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('apply_draft happy path', () => {
  it('honours MCP_APPLY_RESOLVE_DELAY_MS during the resolve phase (Cloudflare timing seam)', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    process.env.MCP_APPLY_RESOLVE_DELAY_MS = '300';
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'apply-delay', target: { tripId: trip.id }, bookings: [hotelBooking()], source: manualSource() },
      });
      const started = Date.now();
      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
      expect(Date.now() - started).toBeGreaterThanOrEqual(300);
      expect(applied.structuredContent.status).toBe('applied');
      expect(countBookingRows(trip.id)).toBe(1);
    } finally {
      delete process.env.MCP_APPLY_RESOLVE_DELAY_MS;
      await client.close();
      await server.close();
    }
  });

  it('applies once, creates one booking and one stop, and is idempotent on retry', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'apply-1', target: { tripId: trip.id }, bookings: [hotelBooking()], source: manualSource() },
      });
      expect(prepared.structuredContent.applyAllowed).toBe(true);
      const draftId = prepared.structuredContent.draftId;

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(applied.isError).toBeFalsy();
      expect(applied.structuredContent.status).toBe('applied');
      expect(applied.structuredContent.bookings).toHaveLength(1);
      const bookingId = applied.structuredContent.bookings[0].bookingId;
      const stopId = applied.structuredContent.bookings[0].stopId;
      expect(bookingId).toBeTruthy();
      expect(stopId).toBeTruthy();
      expect(countBookingRows(trip.id)).toBe(1);
      const stopRow = getDb().prepare('SELECT * FROM stops WHERE id = ?').get(stopId);
      expect(stopRow.booking_id).toBe(bookingId);
      // A manual source has no document to hand over; W3 adds upload tickets.
      expect(applied.structuredContent.sourceDocument).toEqual({ status: 'not_requested' });

      const appliedAgain = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(appliedAgain.structuredContent.status).toBe('already_applied');
      expect(appliedAgain.structuredContent.bookings[0].bookingId).toBe(bookingId);
      expect(countBookingRows(trip.id)).toBe(1);
      expect(getDb().prepare('SELECT COUNT(*) AS n FROM stops WHERE booking_id = ?').get(bookingId).n).toBe(1);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('issues a pending upload ticket for a screenshot source with a sha256', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'apply-shot',
          target: { tripId: trip.id },
          bookings: [hotelBooking()],
          source: { kind: 'screenshot', sha256: 'a'.repeat(64), mediaType: 'image/png', sizeBytes: 1234 },
        },
      });
      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
      expect(applied.structuredContent.status).toBe('applied');
      expect(applied.structuredContent.sourceDocument.status).toBe('pending_upload');
      expect(applied.structuredContent.sourceDocument.ticket.uploadUrl.startsWith(PUBLIC_URL)).toBe(true);
      expect(applied.structuredContent.sourceDocument.ticket.requiredSha256).toBe('a'.repeat(64));

      const bookingId = applied.structuredContent.bookings[0].bookingId;
      const ticketRow = getDb().prepare('SELECT * FROM mcp_upload_tickets WHERE booking_id = ?').get(bookingId);
      expect(ticketRow).toBeTruthy();
      expect(ticketRow.status).toBe('pending');
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('stale detection', () => {
  it('goes stale when a manual booking is created on the trip between prepare and apply', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'stale-1', target: { tripId: trip.id }, bookings: [hotelBooking()], source: manualSource() },
      });
      const draftId = prepared.structuredContent.draftId;

      await createBooking(owner.id, trip.id, { type: 'other', title: 'Manual add', startDatetime: '2099-11-03T09:00:00', destination: 'Kyoto' });

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(applied.isError).toBe(true);
      expect(applied.structuredContent.error).toBe('stale');
      expect(countBookingRows(trip.id)).toBe(1); // only the manual one

      const status = await client.callTool({ name: 'get_apply_status', arguments: { draftId } });
      expect(status.structuredContent.draftStatus).toBe('stale');
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('blocker refusal', () => {
  it('refuses a cost field with a blocker and writes nothing', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const booking = { ...hotelBooking(), cost: { amount: 100, currency: 'USD' } };
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'blocker-1', target: { tripId: trip.id }, bookings: [booking], source: manualSource() },
      });
      expect(prepared.structuredContent.applyAllowed).toBe(false);
      expect(prepared.structuredContent.issues.some((i) => i.code === 'cost_not_accepted')).toBe(true);
      const draftId = prepared.structuredContent.draftId;

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(applied.isError).toBe(true);
      expect(applied.structuredContent.error).toBe('apply_refused');
      expect(countBookingRows(trip.id)).toBe(0);

      const status = await client.callTool({ name: 'get_apply_status', arguments: { draftId } });
      expect(status.structuredContent.draftStatus).toBe('invalid');
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('resolver failure leaves the draft pending', () => {
  it('writes zero rows on a resolver rejection and succeeds on retry', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      // destinationTz is supplied so re-validation's timezone_unknown suggestion
      // lookup never calls resolvePlace — the mocked rejection below must be
      // consumed by the actual stop-geocode call in the resolve phase, not by
      // an unrelated tz-suggestion lookup during apply's re-validation step.
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'resolver-fail-1', target: { tripId: trip.id }, bookings: [hotelBooking({ destinationTz: 'Asia/Tokyo' })], source: manualSource() },
      });
      const draftId = prepared.structuredContent.draftId;

      // The MCP SDK converts an uncaught handler exception into an isError tool
      // result rather than a protocol-level rejection — this is standard
      // registerTool behavior, not something apply.js/tools.js opts into. What
      // matters here is that the failure was never one of validate/drafts/apply's
      // own deliberate refusal codes, and that nothing was written.
      resolvePlace.mockRejectedValueOnce(new Error('simulated resolver failure'));
      const failed = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(failed.isError).toBe(true);
      expect(failed.structuredContent).toBeUndefined();
      expect(countBookingRows(trip.id)).toBe(0);

      const statusAfterFailure = await client.callTool({ name: 'get_apply_status', arguments: { draftId } });
      expect(statusAfterFailure.structuredContent.draftStatus).toBe('pending');

      const retried = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(retried.isError).toBeFalsy();
      expect(retried.structuredContent.status).toBe('applied');
      expect(countBookingRows(trip.id)).toBe(1);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('showInItinerary and outside_trip_dates', () => {
  it('plans no stop when showInItinerary is false and applies with stopId null', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const booking = hotelBooking({ showInItinerary: false });
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'noshow-1', target: { tripId: trip.id }, bookings: [booking], source: manualSource() },
      });
      expect(prepared.structuredContent.plannedEffects[0]).toMatchObject({ stop: { willCreate: false, reason: 'not_shown_in_itinerary' } });
      const draftId = prepared.structuredContent.draftId;

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(applied.structuredContent.bookings[0].stopId).toBeNull();
      expect(applied.structuredContent.bookings[0].stopReason).toBe('not_shown_in_itinerary');
    } finally {
      await client.close();
      await server.close();
    }
  });

  // D-40-34 (Plan 40): a bus or ferry sent with no showInItinerary is planned into the Plan as a transit stop.
  it('previews and applies a bus and a ferry as transit stops when showInItinerary is absent', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const bus = { type: 'bus', title: 'Kyoto to Nara bus', startDatetime: '2099-11-02T09:00:00', origin: 'Kyoto', destination: 'Nara' };
      const ferry = { type: 'ferry', title: 'Nara ferry', startDatetime: '2099-11-03T09:00:00', origin: 'Nara', destination: 'Osaka' };
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'bus-ferry-1', target: { tripId: trip.id }, bookings: [bus, ferry], source: manualSource() },
      });
      expect(prepared.structuredContent.plannedEffects[0]).toMatchObject({ stop: { willCreate: true } });
      expect(prepared.structuredContent.plannedEffects[1]).toMatchObject({ stop: { willCreate: true } });

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
      expect(applied.isError).toBeFalsy();
      const types = getDb().prepare('SELECT s.type FROM stops s JOIN bookings b ON s.booking_id = b.id WHERE b.trip_id = ?').all(trip.id).map((r) => r.type);
      expect(types).toEqual(['transit', 'transit']);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('flags outside_trip_dates as a blocker', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const booking = hotelBooking({ startDatetime: '2099-12-01T15:00:00', endDatetime: '2099-12-02T11:00:00' });
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'outside-1', target: { tripId: trip.id }, bookings: [booking], source: manualSource() },
      });
      expect(prepared.structuredContent.applyAllowed).toBe(false);
      expect(prepared.structuredContent.issues.some((i) => i.code === 'outside_trip_dates')).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('no_day_for_date', () => {
  it('flags an info issue and applies with stopReason no_day_for_date when the day row is missing', async () => {
    const trip = await futureTrip(owner.id);
    getDb().prepare('DELETE FROM days WHERE trip_id = ? AND date = ?').run(trip.id, '2099-11-02');

    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'noday-1', target: { tripId: trip.id }, bookings: [hotelBooking()], source: manualSource() },
      });
      expect(prepared.structuredContent.issues.some((i) => i.code === 'no_day_for_date')).toBe(true);
      expect(prepared.structuredContent.applyAllowed).toBe(true);
      const draftId = prepared.structuredContent.draftId;

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(applied.structuredContent.bookings[0].stopId).toBeNull();
      expect(applied.structuredContent.bookings[0].stopReason).toBe('no_day_for_date');
      expect(countBookingRows(trip.id)).toBe(1);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('timezone suggestions', () => {
  it('is an info issue that does not block apply when tz is omitted', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const flight = { type: 'flight', title: 'JL123', startDatetime: '2099-11-01T10:00:00', origin: 'Tokyo', destination: 'Kyoto' };
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'tz-1', target: { tripId: trip.id }, bookings: [flight], source: manualSource() },
      });
      const tzIssues = prepared.structuredContent.issues.filter((i) => i.code === 'timezone_unknown');
      expect(tzIssues.length).toBe(2); // originTz + destinationTz
      expect(prepared.structuredContent.applyAllowed).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('suggests a valid IANA zone when detailsJson carries lat/lng', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const flight = {
        type: 'flight', title: 'JL123', startDatetime: '2099-11-01T10:00:00', origin: 'Tokyo', destination: 'Kyoto',
        detailsJson: { lat: 35.0, lng: 135.7 },
      };
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'tz-2', target: { tripId: trip.id }, bookings: [flight], source: manualSource() },
      });
      const tzIssue = prepared.structuredContent.issues.find((i) => i.code === 'timezone_unknown' && i.field === 'destinationTz');
      expect(tzIssue.suggestion).toBe('Asia/Tokyo');
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('field validation blockers', () => {
  async function prepareAndGetIssues(client, booking, key) {
    const trip = await futureTrip(owner.id, { title: `Trip ${key}` });
    const result = await client.callTool({
      name: 'prepare_draft',
      arguments: { idempotencyKey: key, target: { tripId: trip.id }, bookings: [booking], source: manualSource() },
    });
    return result.structuredContent.issues;
  }

  it('flags invalid_datetime, end_before_start, invalid_timezone, and missing_required_field', async () => {
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const badDatetime = await prepareAndGetIssues(client, hotelBooking({ startDatetime: 'not-a-date' }), 'bad-dt');
      expect(badDatetime.some((i) => i.code === 'invalid_datetime' && i.field === 'startDatetime')).toBe(true);

      const reversed = await prepareAndGetIssues(client, hotelBooking({ startDatetime: '2099-11-04T10:00:00', endDatetime: '2099-11-02T10:00:00' }), 'reversed');
      expect(reversed.some((i) => i.code === 'end_before_start')).toBe(true);

      const badTz = await prepareAndGetIssues(client, hotelBooking({ destinationTz: 'Not/AZone' }), 'bad-tz');
      expect(badTz.some((i) => i.code === 'invalid_timezone' && i.field === 'destinationTz')).toBe(true);

      const missingEnd = await prepareAndGetIssues(client, { type: 'hotel', title: 'No End Hotel', startDatetime: '2099-11-02T15:00:00', destination: 'Kyoto' }, 'missing-end');
      expect(missingEnd.some((i) => i.code === 'missing_required_field' && i.field === 'endDatetime')).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('duplicate detection', () => {
  it('flags duplicate_confirmation_ref and probable_duplicate', async () => {
    const trip = await futureTrip(owner.id);
    await createBooking(owner.id, trip.id, {
      type: 'hotel', title: 'Existing Hotel', confirmationRef: 'ABC123',
      startDatetime: '2099-11-02T15:00:00', endDatetime: '2099-11-04T11:00:00', destination: 'Kyoto',
    });
    await createBooking(owner.id, trip.id, {
      type: 'flight', title: 'Existing Flight',
      startDatetime: '2099-11-03T09:00:00', origin: 'Tokyo', destination: 'Osaka',
    });

    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const dupRef = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'dup-ref', target: { tripId: trip.id },
          bookings: [hotelBooking({ confirmationRef: 'abc123' })], source: manualSource(),
        },
      });
      const dupIssue = dupRef.structuredContent.issues.find((i) => i.code === 'duplicate_confirmation_ref');
      expect(dupIssue).toBeTruthy();
      expect(dupIssue.existingBookingId).toBeTruthy();

      const probable = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'dup-probable', target: { tripId: trip.id },
          bookings: [{ type: 'flight', title: 'Different title', startDatetime: '2099-11-03T09:00:00', origin: 'Tokyo', destination: 'Osaka' }],
          source: manualSource(),
        },
      });
      const probableIssue = probable.structuredContent.issues.find((i) => i.code === 'probable_duplicate');
      expect(probableIssue).toBeTruthy();
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('cross-user isolation and collaborator access', () => {
  it('returns not_found for a stranger and allows a collaborator to prepare and apply', async () => {
    const trip = await futureTrip(owner.id);
    const { value: inviteCode } = getDb().prepare("SELECT value FROM settings WHERE key='invite_code'").get();
    const stranger = authService.register('mcp-drafts-stranger', 'password123', 'Stranger', inviteCode).user;
    const collaborator = authService.register('mcp-drafts-collab', 'password123', 'Collaborator', inviteCode).user;
    inviteCollaborator(owner.id, trip.id, collaborator.username);

    const ownerTokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client: ownerClient, server: ownerServer } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], ownerTokenId));
    let draftId;
    try {
      const prepared = await ownerClient.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'isolation-1', target: { tripId: trip.id }, bookings: [hotelBooking()], source: manualSource() },
      });
      draftId = prepared.structuredContent.draftId;
    } finally {
      await ownerClient.close();
      await ownerServer.close();
    }

    const strangerTokenId = tokenFor(stranger.id, ['trips:read', 'trips:write']);
    const { client: strangerClient, server: strangerServer } = await connectClient(authInfoFor(stranger.id, ['trips:read', 'trips:write'], strangerTokenId));
    try {
      const strangerApply = await strangerClient.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(strangerApply.isError).toBe(true);
      expect(strangerApply.structuredContent.error).toBe('not_found');

      const strangerStatus = await strangerClient.callTool({ name: 'get_apply_status', arguments: { draftId } });
      expect(strangerStatus.isError).toBe(true);
      expect(strangerStatus.structuredContent.error).toBe('not_found');
    } finally {
      await strangerClient.close();
      await strangerServer.close();
    }

    const collabTokenId = tokenFor(collaborator.id, ['trips:read', 'trips:write']);
    const { client: collabClient, server: collabServer } = await connectClient(authInfoFor(collaborator.id, ['trips:read', 'trips:write'], collabTokenId));
    try {
      const collabPrepared = await collabClient.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'isolation-collab', target: { tripId: trip.id }, bookings: [hotelBooking({ confirmationRef: 'COLLAB1' })], source: manualSource() },
      });
      expect(collabPrepared.isError).toBeFalsy();
      const collabApplied = await collabClient.callTool({ name: 'apply_draft', arguments: { draftId: collabPrepared.structuredContent.draftId } });
      expect(collabApplied.isError).toBeFalsy();
      expect(collabApplied.structuredContent.status).toBe('applied');
    } finally {
      await collabClient.close();
      await collabServer.close();
    }
  });
});

describe('expiry', () => {
  it('expires a pending draft past its expires_at and refuses apply', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'expiry-1', target: { tripId: trip.id }, bookings: [hotelBooking()], source: manualSource() },
      });
      const draftId = prepared.structuredContent.draftId;
      getDb().prepare("UPDATE mcp_drafts SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(draftId);

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(applied.isError).toBe(true);
      expect(applied.structuredContent.error).toBe('expired');

      const row = getDb().prepare('SELECT status FROM mcp_drafts WHERE id = ?').get(draftId);
      expect(row.status).toBe('expired');
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('get_apply_status by idempotencyKey', () => {
  it('returns the stored result after apply', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'status-by-key', target: { tripId: trip.id }, bookings: [hotelBooking()], source: manualSource() },
      });
      const draftId = prepared.structuredContent.draftId;
      await client.callTool({ name: 'apply_draft', arguments: { draftId } });

      const status = await client.callTool({ name: 'get_apply_status', arguments: { idempotencyKey: 'status-by-key' } });
      expect(status.structuredContent.draftStatus).toBe('applied');
      expect(status.structuredContent.bookings).toHaveLength(1);
      expect(status.structuredContent.bookings[0].url).toBe(`${APP_URL}/trips/${trip.id}/logistics`);
      expect(status.structuredContent.tripUrl).toBe(`${APP_URL}/trips/${trip.id}`);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('scope enforcement', () => {
  it('refuses prepare_draft for a token without trips:write', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read'], tokenId));
    try {
      const result = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'scope-1', target: { tripId: trip.id }, bookings: [hotelBooking()], source: manualSource() },
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent.error).toBe('insufficient_scope');
      expect(result.structuredContent.requiredScope).toBe('trips:write');
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('W3.2 multi-booking / multi-leg', () => {
  it('accepts two bookings sharing type+confirmationRef, flags multi_leg_detected, and applies both', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const legs = [
        flightBooking({ title: 'Leg 1', startDatetime: '2099-11-02T09:00:00' }),
        flightBooking({ title: 'Leg 2', startDatetime: '2099-11-02T13:00:00' }),
      ];
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'two-leg-1', target: { tripId: trip.id }, bookings: legs, source: manualSource() },
      });
      expect(prepared.structuredContent.applyAllowed).toBe(true);
      expect(prepared.structuredContent.issues.some((i) => i.code === 'multi_leg_detected')).toBe(true);
      const draftId = prepared.structuredContent.draftId;

      const progressEvents = [];
      const applied = await client.callTool(
        { name: 'apply_draft', arguments: { draftId } },
        { onprogress: (event) => progressEvents.push(event) },
      );
      expect(applied.structuredContent.status).toBe('applied');
      expect(applied.structuredContent.bookings).toHaveLength(2);
      expect(countBookingRows(trip.id)).toBe(2);
      expect(progressEvents.length).toBe(3);

      const [bookingA, bookingB] = applied.structuredContent.bookings;
      const stopCount = getDb().prepare('SELECT COUNT(*) AS n FROM stops WHERE booking_id IN (?, ?)')
        .get(bookingA.bookingId, bookingB.bookingId).n;
      expect(stopCount).toBe(2);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('writes zero rows when the second leg fails to resolve, then applies both on retry', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      // QQQ is in no airport table, so each leg's stop still goes to the resolver (owner decision 2026-12-22 (arrival pins)).
      const legs = [
        flightBooking({ title: 'Leg 1', startDatetime: '2099-11-02T09:00:00', destination: 'QQQ' }),
        flightBooking({ title: 'Leg 2', startDatetime: '2099-11-02T13:00:00', destination: 'QQQ' }),
      ];
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'two-leg-fail-1', target: { tripId: trip.id }, bookings: legs, source: manualSource() },
      });
      const draftId = prepared.structuredContent.draftId;

      // originTz/destinationTz are supplied on both legs so re-validation's
      // timezone_unknown suggestion lookup never calls resolvePlace — these two
      // mocked calls must land on the resolve phase's two stop-geocode calls.
      resolvePlace.mockResolvedValueOnce({
        lat: 30.0, lng: 120.0, resolvedName: 'Leg 1 Place', resolvedAddress: 'Addr',
        coordinateSystem: 'wgs84', coordinateSource: 'nominatim', locationStatus: 'resolved',
        confidence: 0.9, providerId: 'osm:1', countryCode: 'JP',
      });
      resolvePlace.mockRejectedValueOnce(new Error('simulated resolver failure on leg 2'));

      const failed = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(failed.isError).toBe(true);
      expect(countBookingRows(trip.id)).toBe(0);

      const retried = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(retried.structuredContent.status).toBe('applied');
      expect(countBookingRows(trip.id)).toBe(2);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('W3.1 newTrip target', () => {
  const newTripTarget = (overrides = {}) => ({
    newTrip: {
      title: 'MCP New',
      startDate: '2099-12-01',
      endDate: '2099-12-04',
      destinations: [{ city: 'Osaka', countryCode: 'JP' }],
      ...overrides,
    },
  });

  it('shows plannedEffects for an in-range date and no_day_for_date for an out-of-range one, never outside_trip_dates', async () => {
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const bookings = [
        hotelBooking({ startDatetime: '2099-12-02T15:00:00', endDatetime: '2099-12-03T11:00:00', destination: 'Osaka', destinationTz: 'Asia/Tokyo' }),
        hotelBooking({ title: 'Out of range hotel', startDatetime: '2099-12-10T15:00:00', endDatetime: '2099-12-11T11:00:00', destination: 'Osaka', destinationTz: 'Asia/Tokyo' }),
      ];
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: 'newtrip-preview-1', target: newTripTarget(), bookings, source: manualSource() },
      });
      expect(prepared.structuredContent.issues.some((i) => i.code === 'outside_trip_dates')).toBe(false);
      expect(prepared.structuredContent.plannedEffects[0]).toMatchObject({ bookingIndex: 0, stop: { willCreate: true } });
      expect(prepared.structuredContent.plannedEffects[1]).toMatchObject({ bookingIndex: 1, stop: { willCreate: false, reason: 'no_day_for_date' } });
      expect(prepared.structuredContent.issues.some((i) => i.code === 'no_day_for_date' && i.bookingIndex === 1)).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('creates the trip, its days, and the booking/stop atomically on apply', async () => {
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'newtrip-apply-1',
          target: newTripTarget(),
          bookings: [hotelBooking({ startDatetime: '2099-12-02T15:00:00', endDatetime: '2099-12-03T11:00:00', destination: 'Osaka', destinationTz: 'Asia/Tokyo' })],
          source: manualSource(),
        },
      });
      const draftId = prepared.structuredContent.draftId;
      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(applied.structuredContent.status).toBe('applied');
      expect(applied.structuredContent.createdTrip).toBe(true);
      const tripId = applied.structuredContent.tripId;
      expect(tripId).toBeTruthy();

      const tripRow = getDb().prepare('SELECT * FROM trips WHERE id = ?').get(tripId);
      expect(tripRow).toBeTruthy();
      expect(tripRow.title).toBe('MCP New');

      const dayRows = getDb().prepare('SELECT * FROM days WHERE trip_id = ? ORDER BY date').all(tripId);
      expect(dayRows).toHaveLength(4);
      expect(dayRows[0].city).toBe('Osaka');
      expect(dayRows[0].city_country).toBe('JP');

      expect(countBookingRows(tripId)).toBe(1);
      const stopRow = getDb().prepare('SELECT * FROM stops WHERE booking_id = ?').get(applied.structuredContent.bookings[0].bookingId);
      expect(stopRow).toBeTruthy();
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('leaves no trip row when the resolver fails', async () => {
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'newtrip-fail-1',
          target: newTripTarget({ title: 'MCP Fail Trip' }),
          bookings: [hotelBooking({ startDatetime: '2099-12-02T15:00:00', endDatetime: '2099-12-03T11:00:00', destination: 'Osaka', destinationTz: 'Asia/Tokyo' })],
          source: manualSource(),
        },
      });
      const draftId = prepared.structuredContent.draftId;

      resolvePlace.mockRejectedValueOnce(new Error('simulated resolver failure'));
      const failed = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(failed.isError).toBe(true);

      const tripRow = getDb().prepare('SELECT * FROM trips WHERE title = ?').get('MCP Fail Trip');
      expect(tripRow).toBeUndefined();
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('flags new_trip_invalid for a missing endDate, endDate before startDate, and empty destinations', async () => {
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const missingEndDate = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'newtrip-invalid-1',
          target: { newTrip: { title: 'X', startDate: '2099-12-01', destinations: [{ city: 'Osaka' }] } },
          bookings: [hotelBooking()],
          source: manualSource(),
        },
      });
      expect(missingEndDate.structuredContent.applyAllowed).toBe(false);
      expect(missingEndDate.structuredContent.issues.some((i) => i.code === 'new_trip_invalid')).toBe(true);
      expect(missingEndDate.structuredContent.issues.some((i) => i.code === 'outside_trip_dates')).toBe(false);

      const badRange = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'newtrip-invalid-2',
          target: { newTrip: { title: 'X', startDate: '2099-12-05', endDate: '2099-12-01', destinations: [{ city: 'Osaka' }] } },
          bookings: [hotelBooking()],
          source: manualSource(),
        },
      });
      expect(badRange.structuredContent.applyAllowed).toBe(false);
      expect(badRange.structuredContent.issues.some((i) => i.code === 'new_trip_invalid')).toBe(true);

      const noDestinations = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'newtrip-invalid-3',
          target: { newTrip: { title: 'X', startDate: '2099-12-01', endDate: '2099-12-04', destinations: [] } },
          bookings: [hotelBooking()],
          source: manualSource(),
        },
      });
      expect(noDestinations.structuredContent.applyAllowed).toBe(false);
      expect(noDestinations.structuredContent.issues.some((i) => i.code === 'new_trip_invalid')).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('W3.4 source document handling', () => {
  it('warns source_already_attached when sha256 matches an existing attachment on the trip', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const existingBooking = await createBooking(owner.id, trip.id, hotelBooking({ title: 'Existing Hotel' }));
    const bytes = Buffer.from('fake-png-bytes');
    const contentHash = createHash('sha256').update(bytes).digest('hex');
    addAttachment(owner.id, existingBooking.id, { mediaType: 'image/png', filename: 'shot.png', content: bytes.toString('base64') });

    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'source-attached-1',
          target: { tripId: trip.id },
          bookings: [hotelBooking({ title: 'New Hotel', startDatetime: '2099-11-03T15:00:00', endDatetime: '2099-11-04T11:00:00' })],
          source: { kind: 'screenshot', sha256: contentHash, mediaType: 'image/png', sizeBytes: bytes.length },
        },
      });
      expect(prepared.structuredContent.issues.some((i) => i.code === 'source_already_attached')).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('never stores email_text content anywhere, and reports sourceDocument as unsupported', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'email-text-1',
          target: { tripId: trip.id },
          bookings: [hotelBooking()],
          source: { kind: 'email_text', sha256: 'b'.repeat(64) },
        },
      });
      const draftId = prepared.structuredContent.draftId;
      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(applied.structuredContent.sourceDocument).toEqual({ status: 'unsupported' });

      const row = getDb().prepare('SELECT source_json FROM mcp_drafts WHERE id = ?').get(draftId);
      const parsed = JSON.parse(row.source_json);
      expect(Object.keys(parsed).sort()).toEqual(['kind', 'mediaType', 'sha256', 'sizeBytes', 'sourceBookingIndex']);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('rejects a malformed source.sha256', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'bad-sha-1',
          target: { tripId: trip.id },
          bookings: [hotelBooking()],
          source: { kind: 'screenshot', sha256: 'not-a-hash', mediaType: 'image/png', sizeBytes: 10 },
        },
      });
      expect(prepared.structuredContent.applyAllowed).toBe(false);
      expect(prepared.structuredContent.issues.some((i) => i.field === 'source.sha256')).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('still applies the booking when the ticket cannot be issued (sizeBytes over the cap)', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'too-large-1',
          target: { tripId: trip.id },
          bookings: [hotelBooking()],
          source: { kind: 'screenshot', sha256: 'c'.repeat(64), mediaType: 'image/png', sizeBytes: 999999999 },
        },
      });
      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
      expect(applied.structuredContent.status).toBe('applied');
      expect(applied.structuredContent.sourceDocument.status).toBe('failed');
      expect(applied.structuredContent.sourceDocument.reason).toBe('too_large');
      expect(countBookingRows(trip.id)).toBe(1);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('W3.5 prepare_delete / apply delete', () => {
  it('previews the linked stop and expense as willUnlink by default, and deletes cleanly on apply', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const created = await createBooking(owner.id, trip.id, hotelBooking());
    const { expense } = createExpense(owner.id, trip.id, {
      amount: 12000, currency: 'JPY', expenseDate: '2099-11-02', category: 'lodging',
      title: 'Hotel deposit', bookingId: created.id,
    });

    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_delete',
        arguments: { idempotencyKey: 'del-1', bookingId: created.id },
      });
      expect(prepared.structuredContent.applyAllowed).toBe(true);
      expect(prepared.structuredContent.linkedStop.effect).toBe('willDelete');
      expect(prepared.structuredContent.linkedExpenses).toHaveLength(1);
      expect(prepared.structuredContent.linkedExpenses[0].effect).toBe('willUnlink');
      const draftId = prepared.structuredContent.draftId;

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(applied.structuredContent.status).toBe('applied');
      expect(applied.structuredContent.deleted.bookingId).toBe(created.id);
      expect(applied.structuredContent.deleted.stopId).toBeTruthy();
      expect(applied.structuredContent.deleted.expenseIds).toEqual([]);
      expect(applied.structuredContent.unlinked.expenseIds).toEqual([expense.id]);

      expect(getDb().prepare('SELECT * FROM bookings WHERE id = ?').get(created.id)).toBeUndefined();
      expect(getDb().prepare('SELECT * FROM stops WHERE booking_id = ?').get(created.id)).toBeUndefined();
      const expenseRow = getDb().prepare('SELECT * FROM expenses WHERE id = ?').get(expense.id);
      expect(expenseRow).toBeTruthy();
      expect(expenseRow.booking_id).toBeNull();
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('deletes the named expense too and surfaces its open repayment', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const created = await createBooking(owner.id, trip.id, hotelBooking());
    const { expense } = createExpense(owner.id, trip.id, {
      amount: 20000, currency: 'JPY', expenseDate: '2099-11-02', category: 'lodging',
      title: 'Hotel deposit', bookingId: created.id,
      owed: [{ name: 'Sarah', amount: 10000, settled: false }],
    });

    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_delete',
        arguments: { idempotencyKey: 'del-2', bookingId: created.id, deleteExpenseIds: [expense.id] },
      });
      expect(prepared.structuredContent.linkedExpenses[0].effect).toBe('willDelete');
      expect(prepared.structuredContent.linkedExpenses[0].openRepayments).toContain("Sarah's");
      const draftId = prepared.structuredContent.draftId;

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(applied.structuredContent.deleted.expenseIds).toEqual([expense.id]);
      expect(getDb().prepare('SELECT * FROM expenses WHERE id = ?').get(expense.id)).toBeUndefined();
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('refuses a deleteExpenseIds entry that belongs to another booking', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const bookingA = await createBooking(owner.id, trip.id, hotelBooking({ title: 'Booking A' }));
    const bookingB = await createBooking(owner.id, trip.id, hotelBooking({
      title: 'Booking B', startDatetime: '2099-11-03T15:00:00', endDatetime: '2099-11-04T11:00:00',
    }));
    const { expense } = createExpense(owner.id, trip.id, {
      amount: 5000, currency: 'JPY', expenseDate: '2099-11-03', category: 'lodging', bookingId: bookingB.id,
    });

    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_delete',
        arguments: { idempotencyKey: 'del-3', bookingId: bookingA.id, deleteExpenseIds: [expense.id] },
      });
      expect(prepared.structuredContent.applyAllowed).toBe(false);
      expect(prepared.structuredContent.issues.some((i) => i.code === 'expense_not_linked')).toBe(true);

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
      expect(applied.isError).toBe(true);
      expect(applied.structuredContent.error).toBe('apply_refused');
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('goes stale when an expense is added after preview', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const created = await createBooking(owner.id, trip.id, hotelBooking());

    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_delete',
        arguments: { idempotencyKey: 'del-4', bookingId: created.id },
      });
      createExpense(owner.id, trip.id, {
        amount: 3000, currency: 'JPY', expenseDate: '2099-11-02', category: 'lodging', bookingId: created.id,
      });

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
      expect(applied.isError).toBe(true);
      expect(applied.structuredContent.error).toBe('stale');
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('is idempotent on a repeat apply, and returns not_found (no draft created) for a stranger', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const created = await createBooking(owner.id, trip.id, hotelBooking());
    const { value: inviteCode } = getDb().prepare("SELECT value FROM settings WHERE key='invite_code'").get();
    const stranger = authService.register('mcp-drafts-stranger-del', 'password123', 'Stranger Del', inviteCode).user;

    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_delete',
        arguments: { idempotencyKey: 'del-5', bookingId: created.id },
      });
      const draftId = prepared.structuredContent.draftId;

      const first = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(first.structuredContent.status).toBe('applied');
      const second = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
      expect(second.structuredContent.status).toBe('already_applied');
      expect(second.structuredContent.deleted.bookingId).toBe(created.id);
    } finally {
      await client.close();
      await server.close();
    }

    const strangerTokenId = tokenFor(stranger.id, ['trips:read', 'trips:write']);
    const { client: strangerClient, server: strangerServer } = await connectClient(
      authInfoFor(stranger.id, ['trips:read', 'trips:write'], strangerTokenId),
    );
    try {
      const result = await strangerClient.callTool({
        name: 'prepare_delete',
        arguments: { idempotencyKey: 'del-stranger-1', bookingId: created.id },
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent.error).toBe('not_found');
      const draftCount = getDb().prepare('SELECT COUNT(*) AS n FROM mcp_drafts WHERE idempotency_key = ?').get('del-stranger-1').n;
      expect(draftCount).toBe(0);
    } finally {
      await strangerClient.close();
      await strangerServer.close();
    }
  });
});

describe('Plan 39 W4 prepare_delete: several bookings in one draft (D-39-19)', () => {
  const SCOPES = ['trips:read', 'trips:write'];

  function otherBooking(title, overrides = {}) {
    return { type: 'other', title, startDatetime: '2099-11-03T10:00:00', ...overrides };
  }

  async function withClient(run) {
    const tokenId = tokenFor(owner.id, SCOPES);
    const { client, server } = await connectClient(authInfoFor(owner.id, SCOPES, tokenId));
    try {
      return await run(client);
    } finally {
      await client.close();
      await server.close();
    }
  }

  const bookingRowCount = (id) => getDb().prepare('SELECT COUNT(*) AS n FROM bookings WHERE id = ?').get(id).n;
  const linkedStopCount = (id) => getDb().prepare('SELECT COUNT(*) AS n FROM stops WHERE booking_id = ?').get(id).n;

  it('keeps every other pending delete draft appliable (seven-drafts incident)', async () => {
    const trip = await futureTrip(owner.id);
    const created = [];
    for (let i = 0; i < 4; i += 1) created.push(await createBooking(owner.id, trip.id, otherBooking(`Sight ${i}`)));
    const survivor = await createBooking(owner.id, trip.id, hotelBooking());

    await withClient(async (client) => {
      const draftIds = [];
      for (const [i, booking] of created.entries()) {
        const prepared = await client.callTool({ name: 'prepare_delete', arguments: { idempotencyKey: `seven-${i}`, bookingId: booking.id } });
        expect(prepared.structuredContent.applyAllowed).toBe(true);
        draftIds.push(prepared.structuredContent.draftId);
      }
      for (const draftId of draftIds) {
        const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId } });
        expect(applied.isError).toBeFalsy();
        expect(applied.structuredContent.status).toBe('applied');
      }
    });

    for (const booking of created) expect(bookingRowCount(booking.id)).toBe(0);
    expect(bookingRowCount(survivor.id)).toBe(1);
  });

  it('is not made stale by an unrelated booking being added, edited or deleted on the trip', async () => {
    const trip = await futureTrip(owner.id);
    const target = await createBooking(owner.id, trip.id, otherBooking('Target'));
    const edited = await createBooking(owner.id, trip.id, otherBooking('Edited later'));
    const removed = await createBooking(owner.id, trip.id, otherBooking('Removed later'));

    await withClient(async (client) => {
      const prepared = await client.callTool({ name: 'prepare_delete', arguments: { idempotencyKey: 'unrelated-1', bookingId: target.id } });
      await createBooking(owner.id, trip.id, otherBooking('Added later'));
      getDb().prepare("UPDATE bookings SET start_datetime = '2099-11-04T10:00:00', confirmation_ref = 'ZZZ' WHERE id = ?").run(edited.id);
      getDb().prepare('DELETE FROM bookings WHERE id = ?').run(removed.id);

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
      expect(applied.structuredContent.status).toBe('applied');
    });
    expect(bookingRowCount(target.id)).toBe(0);
  });

  it('goes stale, deleting nothing, when a named booking is edited between prepare and apply', async () => {
    const trip = await futureTrip(owner.id);
    const target = await createBooking(owner.id, trip.id, otherBooking('Target'));
    const other = await createBooking(owner.id, trip.id, otherBooking('Other target'));

    await withClient(async (client) => {
      const prepared = await client.callTool({
        name: 'prepare_delete', arguments: { idempotencyKey: 'edit-1', bookingIds: [target.id, other.id] },
      });
      getDb().prepare("UPDATE bookings SET start_datetime = '2099-11-04T10:00:00' WHERE id = ?").run(other.id);

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
      expect(applied.isError).toBe(true);
      expect(applied.structuredContent.error).toBe('stale');
    });
    expect(bookingRowCount(target.id)).toBe(1);
    expect(bookingRowCount(other.id)).toBe(1);
  });

  it('deletes three bookings of mixed types in one preview and one atomic apply, and replays as already_applied', async () => {
    const trip = await futureTrip(owner.id);
    const hotel = await createBooking(owner.id, trip.id, hotelBooking());
    const flight = await createBooking(owner.id, trip.id, flightBooking());
    const sight = await createBooking(owner.id, trip.id, otherBooking('British Museum'));
    const keep = await createBooking(owner.id, trip.id, otherBooking('Keep me', { startDatetime: '2099-11-04T10:00:00' }));
    const { expense: hotelCost } = createExpense(owner.id, trip.id, {
      amount: 12000, currency: 'JPY', expenseDate: '2099-11-02', category: 'lodging', title: 'Deposit', bookingId: hotel.id,
    });
    const { expense: sightCost } = createExpense(owner.id, trip.id, {
      amount: 2000, currency: 'JPY', expenseDate: '2099-11-03', category: 'activity', title: 'Entry', bookingId: sight.id,
      owed: [{ name: 'Sarah', amount: 1000, settled: false }],
    });
    const stopsBefore = [hotel, flight, sight].map((b) => linkedStopCount(b.id));
    expect(stopsBefore.some((n) => n > 0)).toBe(true);

    await withClient(async (client) => {
      const prepared = await client.callTool({
        name: 'prepare_delete',
        arguments: { idempotencyKey: 'multi-1', bookingIds: [hotel.id, flight.id, sight.id], deleteExpenseIds: [sightCost.id] },
      });
      const preview = prepared.structuredContent;
      expect(preview.applyAllowed).toBe(true);
      expect(preview.bookings.map((b) => b.id)).toEqual([hotel.id, flight.id, sight.id]);
      expect(preview.booking).toBeUndefined();
      expect(preview.bookings[0].linkedExpenses.map((e) => [e.id, e.effect])).toEqual([[hotelCost.id, 'willUnlink']]);
      expect(preview.bookings[2].linkedExpenses[0].effect).toBe('willDelete');
      expect(preview.bookings[2].linkedExpenses[0].openRepayments).toContain("Sarah's");
      expect(preview.summary).toContain('Delete 3 bookings');
      for (const title of ['Hotel Granvia', 'ANA 123', 'British Museum']) expect(preview.summary).toContain(`"${title}"`);

      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: preview.draftId } });
      expect(applied.structuredContent.status).toBe('applied');
      expect(applied.structuredContent.deleted.bookingIds).toEqual([hotel.id, flight.id, sight.id]);
      expect(applied.structuredContent.deleted.expenseIds).toEqual([sightCost.id]);
      expect(applied.structuredContent.unlinked.expenseIds).toEqual([hotelCost.id]);
      expect(applied.structuredContent.bookings).toHaveLength(3);

      const replay = await client.callTool({ name: 'apply_draft', arguments: { draftId: preview.draftId } });
      expect(replay.structuredContent.status).toBe('already_applied');
      expect(replay.structuredContent.deleted.bookingIds).toEqual([hotel.id, flight.id, sight.id]);
    });

    for (const b of [hotel, flight, sight]) {
      expect(bookingRowCount(b.id)).toBe(0);
      expect(linkedStopCount(b.id)).toBe(0);
    }
    expect(bookingRowCount(keep.id)).toBe(1);
    expect(getDb().prepare('SELECT * FROM expenses WHERE id = ?').get(sightCost.id)).toBeUndefined();
    expect(getDb().prepare('SELECT booking_id FROM expenses WHERE id = ?').get(hotelCost.id).booking_id).toBeNull();
  });

  it('keeps the single bookingId result fields on a one-booking draft, identical to a one-item list', async () => {
    const trip = await futureTrip(owner.id);
    const booking = await createBooking(owner.id, trip.id, hotelBooking());

    await withClient(async (client) => {
      const single = await client.callTool({ name: 'prepare_delete', arguments: { idempotencyKey: 'one-a', bookingId: booking.id } });
      const list = await client.callTool({ name: 'prepare_delete', arguments: { idempotencyKey: 'one-b', bookingIds: [booking.id], bookingId: null } });
      for (const result of [single, list]) {
        expect(result.structuredContent.booking.id).toBe(booking.id);
        expect(result.structuredContent.linkedStop.effect).toBe('willDelete');
        expect(result.structuredContent.bookings).toHaveLength(1);
      }
      expect(single.structuredContent.summary).toBe(list.structuredContent.summary);
      const rowA = getDb().prepare('SELECT target_json, booking_fingerprint FROM mcp_drafts WHERE idempotency_key = ?').get('one-a');
      const rowB = getDb().prepare('SELECT target_json, booking_fingerprint FROM mcp_drafts WHERE idempotency_key = ?').get('one-b');
      expect(rowA).toEqual(rowB);
    });
  });

  it('refuses both inputs, neither, duplicates, too many, and a list spanning trips, creating no draft', async () => {
    const trip = await futureTrip(owner.id);
    const otherTrip = await futureTrip(owner.id, { title: 'Second trip' });
    const a = await createBooking(owner.id, trip.id, otherBooking('A'));
    const b = await createBooking(owner.id, otherTrip.id, otherBooking('B'));

    await withClient(async (client) => {
      const cases = [
        ['both', { bookingId: a.id, bookingIds: [a.id] }, /not both/],
        ['neither', {}, /required/],
        ['empty-single', { bookingId: '' }, /bookingId is empty/],
        ['blank-in-list', { bookingIds: [a.id, ''] }, /bookingIds\[1\] must be a non-empty/],
        ['dup', { bookingIds: [a.id, a.id] }, /more than once/],
        ['many', { bookingIds: Array.from({ length: 26 }, (_, i) => `id-${i}`) }, /at most 25/],
        ['trips', { bookingIds: [a.id, b.id] }, /more than one trip/],
      ];
      for (const [name, args, pattern] of cases) {
        const result = await client.callTool({ name: 'prepare_delete', arguments: { idempotencyKey: `bad-${name}`, ...args } });
        expect(result.isError, name).toBe(true);
        expect(result.structuredContent.error, name).toBe('invalid_argument');
        expect(result.content[0].text, name).toMatch(pattern);
        if (name === 'empty-single') expect(result.structuredContent.field).toBe('bookingId');
      }
      // minItems is not deferred: the SDK's own input check refuses an empty list before the handler runs.
      const empty = await client.callTool({ name: 'prepare_delete', arguments: { idempotencyKey: 'bad-empty', bookingIds: [] } });
      expect(empty.isError).toBe(true);
      const missing = await client.callTool({ name: 'prepare_delete', arguments: { idempotencyKey: 'bad-missing', bookingIds: [a.id, 'nope'] } });
      expect(missing.structuredContent.error).toBe('not_found');
      expect(getDb().prepare("SELECT COUNT(*) AS n FROM mcp_drafts WHERE idempotency_key LIKE 'bad-%'").get().n).toBe(0);

      const listed = (await client.listTools()).tools.find((t) => t.name === 'prepare_delete');
      expect(listed.inputSchema.properties.bookingIds.maxItems).toBe(25);
    });
  });

  it('accepts an expense linked to any named booking and names one linked to none', async () => {
    const trip = await futureTrip(owner.id);
    const a = await createBooking(owner.id, trip.id, otherBooking('A'));
    const b = await createBooking(owner.id, trip.id, otherBooking('B'));
    const c = await createBooking(owner.id, trip.id, otherBooking('C'));
    const mk = (bookingId) => createExpense(owner.id, trip.id, {
      amount: 1000, currency: 'JPY', expenseDate: '2099-11-03', category: 'activity', bookingId,
    }).expense;
    const onB = mk(b.id);
    const onC = mk(c.id);

    await withClient(async (client) => {
      const ok = await client.callTool({ name: 'prepare_delete', arguments: { idempotencyKey: 'exp-ok', bookingIds: [a.id, b.id], deleteExpenseIds: [onB.id] } });
      expect(ok.structuredContent.applyAllowed).toBe(true);

      const bad = await client.callTool({ name: 'prepare_delete', arguments: { idempotencyKey: 'exp-bad', bookingIds: [a.id, b.id], deleteExpenseIds: [onC.id] } });
      expect(bad.structuredContent.applyAllowed).toBe(false);
      expect(bad.structuredContent.issues[0]).toMatchObject({ code: 'expense_not_linked', expenseId: onC.id });
      expect(bad.structuredContent.summary).toContain(onC.id);
    });
  });

  it('names each booking\'s documents in the preview, deletes them on apply, and goes stale when one is added or removed', async () => {
    const trip = await futureTrip(owner.id);
    const withDocs = await createBooking(owner.id, trip.id, flightBooking());
    const plain = await createBooking(owner.id, trip.id, otherBooking('No documents'));
    const attach = (bookingId, filename, text) => addAttachment(owner.id, bookingId, {
      mediaType: 'image/png', filename, content: Buffer.from(text).toString('base64'),
    });
    attach(withDocs.id, 'ticket.png', 'one');
    attach(withDocs.id, 'receipt.png', 'two');
    const docCount = (id) => getDb().prepare('SELECT COUNT(*) AS n FROM booking_attachments WHERE booking_id = ?').get(id).n;

    await withClient(async (client) => {
      const prepared = await client.callTool({ name: 'prepare_delete', arguments: { idempotencyKey: 'docs-1', bookingIds: [withDocs.id, plain.id] } });
      const preview = prepared.structuredContent;
      expect(preview.bookings[0].documents.map((d) => d.filename).sort()).toEqual(['receipt.png', 'ticket.png']);
      expect(Object.keys(preview.bookings[0].documents[0]).sort()).toEqual(['filename', 'id']);
      expect(preview.bookings[1].documents).toEqual([]);
      expect(preview.summary).toContain('2 documents deleted with it');
      expect(preview.summary.match(/documents? deleted with it/g)).toHaveLength(1);

      // A document attached after the preview makes the draft stale and deletes nothing.
      attach(plain.id, 'late.png', 'three');
      const stale = await client.callTool({ name: 'apply_draft', arguments: { draftId: preview.draftId } });
      expect(stale.structuredContent.error).toBe('stale');
      expect(bookingRowCount(withDocs.id)).toBe(1);

      // A document removed after the preview does too.
      const second = await client.callTool({ name: 'prepare_delete', arguments: { idempotencyKey: 'docs-2', bookingId: withDocs.id } });
      getDb().prepare('DELETE FROM booking_attachments WHERE booking_id = ? AND filename = ?').run(withDocs.id, 'receipt.png');
      const stale2 = await client.callTool({ name: 'apply_draft', arguments: { draftId: second.structuredContent.draftId } });
      expect(stale2.structuredContent.error).toBe('stale');

      const third = await client.callTool({ name: 'prepare_delete', arguments: { idempotencyKey: 'docs-3', bookingIds: [withDocs.id, plain.id] } });
      expect(third.structuredContent.summary).toContain('1 document deleted with it');
      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: third.structuredContent.draftId } });
      expect(applied.structuredContent.status).toBe('applied');
    });
    expect(docCount(withDocs.id)).toBe(0);
    expect(docCount(plain.id)).toBe(0);
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM booking_attachments').get().n).toBe(0);
  });

  it('answers stale, cleanly and deleting nothing, for a draft prepared by the old single-booking code', async () => {
    const trip = await futureTrip(owner.id);
    const booking = await createBooking(owner.id, trip.id, otherBooking('Old shape'));
    const tokenId = tokenFor(owner.id, SCOPES);
    const db = getDb();
    // The old fingerprint: the trip-wide booking fingerprint plus the linked stop and expense ids.
    const stopIds = db.prepare('SELECT id FROM stops WHERE booking_id = ?').all(booking.id).map((r) => r.id).sort().join(',');
    const oldFingerprint = createHash('sha256').update(`${computeBookingFingerprint(trip.id)}::${stopIds}::`).digest('hex');
    const now = new Date();
    const row = db.prepare(`
      INSERT INTO mcp_drafts (user_id, token_id, idempotency_key, kind, target_json, bookings_json, issues_json,
        planned_effects_json, source_json, trip_id, booking_fingerprint, status, created_at, expires_at)
      VALUES (?, ?, 'old-shape', 'delete', ?, '[]', '[]', '{}', '{"kind":"manual"}', ?, ?, 'pending', ?, ?)
      RETURNING id
    `).get(owner.id, tokenId, JSON.stringify({ tripId: trip.id, bookingId: booking.id, deleteExpenseIds: [] }), trip.id, oldFingerprint,
      now.toISOString(), new Date(now.getTime() + 60000).toISOString());

    await withClient(async (client) => {
      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: row.id } });
      expect(applied.isError).toBe(true);
      expect(applied.structuredContent.error).toBe('stale');
    });
    expect(bookingRowCount(booking.id)).toBe(1);
    expect(db.prepare('SELECT status FROM mcp_drafts WHERE id = ?').get(row.id).status).toBe('stale');
  });
});

describe('Plan 39 W4 the sightseeing note (D-39-14)', () => {
  const SCOPES = ['trips:read', 'trips:write'];

  async function noteFor(booking, source = manualSource()) {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, SCOPES);
    const { client, server } = await connectClient(authInfoFor(owner.id, SCOPES, tokenId));
    try {
      const result = await client.callTool({
        name: 'prepare_draft',
        arguments: { idempotencyKey: `note-${Math.random()}`, target: { tripId: trip.id }, bookings: [booking], source },
      });
      return result.structuredContent;
    } finally {
      await client.close();
      await server.close();
    }
  }

  const sightseeing = { type: 'other', title: 'Tower Bridge', startDatetime: '2099-11-03T10:00:00' };

  it('adds an info note, never a blocker, to an other booking with no reservation detail', async () => {
    const draft = await noteFor(sightseeing);
    const note = draft.issues.find((i) => i.code === 'other_without_reservation');
    expect(note.severity).toBe('info');
    expect(note.message).toContain('places to visit as itinerary stops');
    expect(draft.applyAllowed).toBe(true);
    expect(draft.summary).toContain('This booking has no reference, provider or document.');
    expect(draft.summary).toContain('itinerary stops');
  });

  it('adds no note for a real reservation, a provider, a document, or another type', async () => {
    for (const booking of [
      { ...sightseeing, confirmationRef: 'TKT-1' },
      { ...sightseeing, bookingSource: 'Tiqets' },
    ]) {
      expect((await noteFor(booking)).issues.some((i) => i.code === 'other_without_reservation')).toBe(false);
    }
    const withDoc = await noteFor(sightseeing, { kind: 'pdf', sha256: 'a'.repeat(64), mediaType: 'application/pdf', sizeBytes: 100 });
    expect(withDoc.issues.some((i) => i.code === 'other_without_reservation')).toBe(false);
    expect((await noteFor(hotelBooking())).issues.some((i) => i.code === 'other_without_reservation')).toBe(false);
  });
});

describe('W3.4 request_upload_ticket', () => {
  it('issues a ticket with an uploadUrl for an accessible booking', async () => {
    const trip = await futureTrip(owner.id);
    const created = await createBooking(owner.id, trip.id, hotelBooking());
    const tokenId = tokenFor(owner.id, ['documents:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['documents:write'], tokenId));
    try {
      const result = await client.callTool({
        name: 'request_upload_ticket',
        arguments: { bookingId: created.id, mediaType: 'image/png', sizeBytes: 1000, sha256: 'd'.repeat(64) },
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent.ticket.uploadUrl.startsWith(PUBLIC_URL)).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('returns insufficient_scope without documents:write', async () => {
    const trip = await futureTrip(owner.id);
    const created = await createBooking(owner.id, trip.id, hotelBooking());
    const tokenId = tokenFor(owner.id, ['trips:read']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read'], tokenId));
    try {
      const result = await client.callTool({
        name: 'request_upload_ticket',
        arguments: { bookingId: created.id, mediaType: 'image/png', sizeBytes: 1000, sha256: 'd'.repeat(64) },
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent.error).toBe('insufficient_scope');
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('returns not_found for a foreign booking', async () => {
    const trip = await futureTrip(owner.id);
    const created = await createBooking(owner.id, trip.id, hotelBooking());
    const { value: inviteCode } = getDb().prepare("SELECT value FROM settings WHERE key='invite_code'").get();
    const stranger = authService.register('mcp-drafts-stranger-ticket', 'password123', 'Stranger Ticket', inviteCode).user;
    const tokenId = tokenFor(stranger.id, ['documents:write']);
    const { client, server } = await connectClient(authInfoFor(stranger.id, ['documents:write'], tokenId));
    try {
      const result = await client.callTool({
        name: 'request_upload_ticket',
        arguments: { bookingId: created.id, mediaType: 'image/png', sizeBytes: 1000, sha256: 'd'.repeat(64) },
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent.error).toBe('not_found');
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('flight number normalisation', () => {
  it('stores a designator sent in flightNumber as carrierCode + number, same as the importer', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'flight-number-1',
          target: { tripId: trip.id },
          bookings: [flightBooking({ detailsJson: { carrierCode: 'NH', flightNumber: 'NH 123' } })],
          source: manualSource(),
        },
      });
      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
      expect(applied.structuredContent.status).toBe('applied');
      const row = getDb().prepare('SELECT details_json FROM bookings WHERE id = ?').get(applied.structuredContent.bookings[0].bookingId);
      expect(JSON.parse(row.details_json)).toMatchObject({ carrierCode: 'NH', flightNumber: '123' });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('splits a designator whose airline code carries a digit', async () => {
    const trip = await futureTrip(owner.id);
    const tokenId = tokenFor(owner.id, ['trips:read', 'trips:write']);
    const { client, server } = await connectClient(authInfoFor(owner.id, ['trips:read', 'trips:write'], tokenId));
    try {
      const prepared = await client.callTool({
        name: 'prepare_draft',
        arguments: {
          idempotencyKey: 'flight-number-digit-carrier',
          target: { tripId: trip.id },
          bookings: [flightBooking({ detailsJson: { carrierCode: null, flightNumber: '3K 681' } })],
          source: manualSource(),
        },
      });
      const applied = await client.callTool({ name: 'apply_draft', arguments: { draftId: prepared.structuredContent.draftId } });
      expect(applied.structuredContent.status).toBe('applied');
      const row = getDb().prepare('SELECT details_json FROM bookings WHERE id = ?').get(applied.structuredContent.bookings[0].bookingId);
      expect(JSON.parse(row.details_json)).toMatchObject({ carrierCode: '3K', flightNumber: '681' });
    } finally {
      await client.close();
      await server.close();
    }
  });
});
