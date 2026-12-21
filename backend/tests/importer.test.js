import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

// --- Mock @anthropic-ai/sdk before importing any service that touches claude.js ---
const mockCreate = vi.fn();

vi.mock('@anthropic-ai/sdk', () => ({
  default: vi.fn().mockImplementation(() => ({
    messages: { create: mockCreate },
  })),
}));

vi.mock('../src/config.js', () => ({
  config: { anthropicApiKey: 'test-key' },
}));

// Import after mocks are in place
const { initDb, getDb } = await import('../src/db/database.js');
const { runMigrations } = await import('../src/db/migrations.js');
const authService = await import('../src/services/auth.js');
const { createTrip } = await import('../src/services/trips.js');
const { inviteCollaborator } = await import('../src/services/collaboration.js');
const {
  createArtifactAndExtract,
  reextractArtifact,
  confirmArtifact,
  listArtifactsForTrip,
  getArtifactDetail,
  getArtifactFile,
  deleteArtifact,
  normalizeExtractedBooking,
  MAX_INPUTS,
} = await import('../src/services/importer.js');
const { EXTRACTION_FILE_NUMBERS } = await import('../src/services/claude.js');
const { normalizeFlightDetails } = await import('../src/services/lookups.js');
const { kickDocumentReads } = await import('../src/services/documentFacts.js');
const { extractionReply, textReply } = await import('./helpers/extractionReply.js');

const flightEmailText = readFileSync(join(__dirname, 'fixtures/flight-email.txt'), 'utf8');
const trainTicketBase64 = readFileSync(join(__dirname, 'fixtures/train-ticket.png')).toString('base64');

function extractionWithBookings(bookings, overrides = {}) {
  return {
    isTravelRelated: true,
    summary: 'Test extraction',
    language: 'en',
    bookings,
    ...overrides,
  };
}

function flightBooking(overrides = {}) {
  return {
    type: 'flight',
    title: 'MU5401',
    confirmationRef: 'ABC123',
    bookingSource: 'Trip.com',
    startDatetime: '2026-09-14T08:35',
    endDatetime: '2026-09-14T11:50',
    origin: 'SHA - Shanghai Hongqiao',
    destination: 'CTU - Chengdu Tianfu',
    terminalOrStation: 'Terminal 2',
    originTz: 'Asia/Shanghai',
    destinationTz: 'Asia/Shanghai',
    details: {
      originCity: 'Shanghai', destinationCity: 'Chengdu',
      originCountryCode: 'CN', destinationCountryCode: 'CN',
      city: null, carrierCode: 'MU', flightNumber: '5401', airlineName: 'China Eastern',
      trainNumber: null, originStation: null, destinationStation: null,
      seatClass: null, address: null, localName: null, note: null,
    },
    confidence: { overall: 'high', fields: {} },
    assumptions: [],
    ...overrides,
  };
}

function hotelBooking(overrides = {}) {
  return {
    type: 'hotel',
    title: 'Regent Chongqing',
    confirmationRef: 'HTL789',
    bookingSource: 'Trip.com',
    startDatetime: '2026-09-15T15:00',
    endDatetime: '2026-09-17T11:00',
    origin: null,
    destination: 'Chongqing',
    terminalOrStation: null,
    originTz: null,
    destinationTz: 'Asia/Shanghai',
    details: {
      originCity: null, destinationCity: null,
      originCountryCode: null, destinationCountryCode: null,
      city: 'Chongqing', countryCode: 'CN',
      carrierCode: null, flightNumber: null, airlineName: null,
      trainNumber: null, originStation: null, destinationStation: null,
      seatClass: null, address: null, localName: null, note: null,
    },
    confidence: { overall: 'high', fields: {} },
    assumptions: [],
    ...overrides,
  };
}

let tmpDir;
let owner;

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-import-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  vi.clearAllMocks();

  owner = authService.setup('owner', 'password123', 'Trip Owner').user;
});

afterEach(() => {
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

function makeTrip() {
  return createTrip(owner.id, {
    title: 'Sichuan Trip',
    destinations: ['Chengdu'],
    destinationCountries: ['CN'],
    startDate: '2026-09-10',
    endDate: '2026-09-20',
    travellers: 'solo',
    interestTags: [],
    pace: 'moderate',
  });
}

describe('normalizeExtractedBooking', () => {
  it('appends :00 to a valid wall-clock datetime', () => {
    const result = normalizeExtractedBooking(flightBooking(), { artifactId: 'a1', model: 'm', extractedAt: 'now' });
    expect(result.startDatetime).toBe('2026-09-14T08:35:00');
    expect(result.endDatetime).toBe('2026-09-14T11:50:00');
  });

  it('normalizes a malformed datetime to null rather than padding it', () => {
    const result = normalizeExtractedBooking(flightBooking({ startDatetime: '2026-09-14' }), {
      artifactId: 'a1', model: 'm', extractedAt: 'now',
    });
    expect(result.startDatetime).toBeNull();
  });

  it('strips null-valued detail keys and stamps importedFrom server-side', () => {
    const result = normalizeExtractedBooking(flightBooking(), { artifactId: 'artifact-1', model: 'claude-sonnet-4-6', extractedAt: '2026-01-01T00:00:00.000Z' });
    expect(result.detailsJson.trainNumber).toBeUndefined();
    expect(result.detailsJson.destinationCity).toBe('Chengdu');
    expect(result.detailsJson.importedFrom).toEqual({
      artifactId: 'artifact-1', model: 'claude-sonnet-4-6', extractedAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('coerces an unrecognized type to other', () => {
    const result = normalizeExtractedBooking(flightBooking({ type: 'monorail' }), { artifactId: 'a1', model: 'm', extractedAt: 'now' });
    expect(result.type).toBe('other');
  });

  // D-34-7: the API does not guarantee enum capitalisation, so the type check lower-cases first.
  it.each([
    ['Flight', 'flight'],
    [' HOTEL ', 'hotel'],
    ['Train', 'train'],
    ['spaceship', 'other'],
    [42, 'other'],
    [undefined, 'other'],
    [null, 'other'],
  ])('maps type %j to %s (D-34-7)', (type, expected) => {
    const result = normalizeExtractedBooking(flightBooking({ type }), { artifactId: 'a1', model: 'm', extractedAt: 'now' });
    expect(result.type).toBe(expected);
  });

  it('falls back to a default title when missing', () => {
    const result = normalizeExtractedBooking(flightBooking({ title: '' }), { artifactId: 'a1', model: 'm', extractedAt: 'now' });
    expect(result.title).toBe('Untitled booking');
  });

  it('is idempotent when re-run on its own output (client-edited bookings sent back to confirm)', () => {
    const once = normalizeExtractedBooking(flightBooking(), { artifactId: 'a1', model: 'm', extractedAt: 'now' });
    const twice = normalizeExtractedBooking(once, { artifactId: 'a2', model: 'm2', extractedAt: 'later' });

    expect(twice.startDatetime).toBe('2026-09-14T08:35:00');
    expect(twice.endDatetime).toBe('2026-09-14T11:50:00');
    expect(twice.detailsJson.destinationCity).toBe('Chengdu');
    expect(twice.detailsJson.originCity).toBe('Shanghai');
    expect(twice.detailsJson.importedFrom).toEqual({ artifactId: 'a2', model: 'm2', extractedAt: 'later' });
  });

  it('carries a hotel booking countryCode through into detailsJson', () => {
    const result = normalizeExtractedBooking(hotelBooking(), { artifactId: 'a1', model: 'm', extractedAt: 'now' });
    expect(result.detailsJson.city).toBe('Chongqing');
    expect(result.detailsJson.countryCode).toBe('CN');
  });
});

describe('flight number normalisation', () => {
  const meta = { artifactId: 'a1', model: 'm', extractedAt: 'now' };
  const withFlight = (carrierCode, flightNumber) => flightBooking({
    details: { ...flightBooking().details, carrierCode, flightNumber },
  });

  it.each([
    ['KE012', 'KE', '012'],
    ['KE 012', 'KE', '012'],
    ['ke-012', 'KE', '012'],
  ])('strips the airline code from %s when it matches carrierCode', (number, carrier, expected) => {
    const { detailsJson } = normalizeExtractedBooking(withFlight(carrier, number), meta);
    expect(detailsJson.carrierCode).toBe('KE');
    expect(detailsJson.flightNumber).toBe(expected);
  });

  it.each([
    ['U2', 'U28123', '8123'],
    [null, 'U2 8123', '8123'],
    ['3K', '3K681', '681'],
  ])('splits a digit-bearing airline code (carrierCode %s, flightNumber %s)', (carrier, number, expected) => {
    const { detailsJson } = normalizeExtractedBooking(withFlight(carrier, number), meta);
    expect(detailsJson.carrierCode).toBe(number.slice(0, 2));
    expect(detailsJson.flightNumber).toBe(expected);
  });

  it('never reads a bare number as an airline code when carrierCode is missing', () => {
    const { detailsJson } = normalizeExtractedBooking(withFlight(null, '5401'), meta);
    expect(detailsJson.flightNumber).toBe('5401');
    expect(detailsJson.carrierCode).toBeUndefined();
  });

  it('leaves a number-only flight number unchanged', () => {
    const { detailsJson } = normalizeExtractedBooking(withFlight('KE', '012'), meta);
    expect(detailsJson).toMatchObject({ carrierCode: 'KE', flightNumber: '012' });
  });

  it('fills a missing carrierCode from the designator', () => {
    const { detailsJson } = normalizeExtractedBooking(withFlight(null, 'KE012'), meta);
    expect(detailsJson).toMatchObject({ carrierCode: 'KE', flightNumber: '012' });
  });

  it('leaves a designator for a different airline (codeshare) exactly as extracted', () => {
    const { detailsJson } = normalizeExtractedBooking(withFlight('KE', 'OZ202'), meta);
    expect(detailsJson).toMatchObject({ carrierCode: 'KE', flightNumber: 'OZ202' });
  });

  it('only touches flights', () => {
    const train = flightBooking({ type: 'train', details: { ...flightBooking().details, carrierCode: 'KE', flightNumber: 'KE012' } });
    expect(normalizeExtractedBooking(train, meta).detailsJson.flightNumber).toBe('KE012');
  });

  // D-34-4: the schema pattern forces the split form, so extraction output passes through unchanged.
  it.each([
    [{ carrierCode: 'KE', flightNumber: '012' }],
    [{ carrierCode: 'U2', flightNumber: '8123' }],
    [{ carrierCode: 'BA', flightNumber: '2490A' }],
    [{ carrierCode: 'CA', flightNumber: '421' }],
  ])('normalizeFlightDetails is a no-op on the schema-shaped flight %j (D-34-4)', (details) => {
    expect(normalizeFlightDetails(details)).toEqual(details);
  });

  // F-40-5 (Plan 40): a flight with no flightNumber detail takes its designator from the title.
  it('normalizeFlightDetails reads the designator from the title when no flight number is held', () => {
    expect(normalizeFlightDetails({}, { title: 'EK007' })).toEqual({ carrierCode: 'EK', flightNumber: '007' });
    expect(normalizeFlightDetails({ flightNumber: '  ', carrierCode: 'ek' }, { title: 'EK 355' })).toEqual({ carrierCode: 'EK', flightNumber: '355' });
    expect(normalizeFlightDetails({ flightNumber: null }, { title: 'ek-007' })).toEqual({ carrierCode: 'EK', flightNumber: '007' });
    const named = { airlineName: 'Emirates' };
    expect(normalizeFlightDetails(named, { title: 'Emirates to London' })).toBe(named);
    const codeshare = { carrierCode: 'QF' };
    expect(normalizeFlightDetails(codeshare, { title: 'EK007' })).toBe(codeshare);
    const held = { carrierCode: 'KE', flightNumber: '012' };
    expect(normalizeFlightDetails(held, { title: 'EK007' })).toEqual(held);
    const unparsedHeld = { flightNumber: '012' };
    expect(normalizeFlightDetails(unparsedHeld, { title: 'EK007' })).toBe(unparsedHeld);
  });

  it('normalizeExtractedBooking passes the title to the flight normalisation', () => {
    const out = normalizeExtractedBooking({ type: 'flight', title: 'EK007', details: { seat: '23K', carrierCode: '' } }, meta);
    expect(out.detailsJson).toMatchObject({ carrierCode: 'EK', flightNumber: '007', seat: '23K' });
  });

  it('is idempotent on confirm (re-normalising its own output)', () => {
    const once = normalizeExtractedBooking(withFlight('KE', 'KE012'), meta);
    const twice = normalizeExtractedBooking(once, meta);
    expect(twice.detailsJson).toMatchObject({ carrierCode: 'KE', flightNumber: '012' });
  });
});

describe('schema-shaped flights through extraction (D-34-4)', () => {
  it('stores carrierCode and flightNumber exactly as the model answered, with no empty-string details', async () => {
    const flight = flightBooking({
      title: 'KE012',
      details: { ...flightBooking().details, carrierCode: 'KE', flightNumber: '012', airlineName: 'Korean Air' },
    });
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flight])));

    const result = await createArtifactAndExtract(owner.id, { tripId: null, inputs: [{ kind: 'text', content: flightEmailText }] });

    const stored = JSON.parse(getDb().prepare('SELECT extracted_json FROM import_artifacts').get().extracted_json);
    for (const details of [result.extraction.bookings[0].detailsJson, stored.bookings[0].detailsJson]) {
      expect(details).toMatchObject({ carrierCode: 'KE', flightNumber: '012', airlineName: 'Korean Air' });
      expect(Object.values(details)).not.toContain('');
      expect(details.trainNumber).toBeUndefined();
    }
  });
});

describe('timezone validation', () => {
  it('passes through a valid IANA timezone', () => {
    const result = normalizeExtractedBooking(flightBooking({ originTz: 'Asia/Shanghai' }), { artifactId: 'a1', model: 'm', extractedAt: 'now' });
    expect(result.originTz).toBe('Asia/Shanghai');
  });

  it('normalizes an invalid timezone string to null', () => {
    const result = normalizeExtractedBooking(flightBooking({ originTz: 'Mars/Colony' }), { artifactId: 'a1', model: 'm', extractedAt: 'now' });
    expect(result.originTz).toBeNull();
  });

  it('leaves a missing timezone as null', () => {
    const result = normalizeExtractedBooking(flightBooking({ originTz: null }), { artifactId: 'a1', model: 'm', extractedAt: 'now' });
    expect(result.originTz).toBeNull();
  });
});

describe('createArtifactAndExtract — hash dedupe', () => {
  it('returns cached:true and skips a second Claude call for an identical re-post', async () => {
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking()])));

    const first = await createArtifactAndExtract(owner.id, { tripId: null, inputs: [{ kind: 'text', content: flightEmailText }] });
    expect(first.cached).toBe(false);
    expect(mockCreate).toHaveBeenCalledOnce();

    const second = await createArtifactAndExtract(owner.id, { tripId: null, inputs: [{ kind: 'text', content: flightEmailText }] });
    expect(second.cached).toBe(true);
    expect(mockCreate).toHaveBeenCalledOnce();
    expect(second.extraction.bookings[0].confirmationRef).toBe('ABC123');

    const third = await createArtifactAndExtract(owner.id, { tripId: null, inputs: [{ kind: 'text', content: flightEmailText }], force: true });
    expect(third.cached).toBe(false);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });
});

describe('createArtifactAndExtract — warnings', () => {
  it('flags a duplicate booking against an existing trip booking by confirmationRef+type', async () => {
    const { createBooking } = await import('../src/services/bookings.js');
    const trip = makeTrip();
    await createBooking(owner.id, trip.trip.id, {
      type: 'flight', title: 'Existing', confirmationRef: 'abc123',
    });

    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking({ confirmationRef: 'ABC123' })])));
    const result = await createArtifactAndExtract(owner.id, { tripId: trip.trip.id, inputs: [{ kind: 'text', content: flightEmailText }] });

    const dup = result.warnings.find((w) => w.type === 'duplicate');
    expect(dup).toBeDefined();
    expect(dup.bookingIndex).toBe(0);
  });

  it('flags bookings before trip start and after trip end', async () => {
    const trip = makeTrip();
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([
      flightBooking({ startDatetime: '2026-09-01T08:00', confirmationRef: 'BEFORE' }),
      flightBooking({ startDatetime: '2026-09-25T08:00', confirmationRef: 'AFTER' }),
    ])));

    const result = await createArtifactAndExtract(owner.id, { tripId: trip.trip.id, inputs: [{ kind: 'text', content: flightEmailText }] });

    const before = result.warnings.find((w) => w.type === 'beforeTripStart');
    const after = result.warnings.find((w) => w.type === 'afterTripEnd');
    expect(before).toBeDefined();
    expect(before.bookingIndex).toBe(0);
    expect(before.suggestedStartDate).toBe('2026-09-01');
    expect(after).toBeDefined();
    expect(after.bookingIndex).toBe(1);
    expect(after.suggestedEndDate).toBe('2026-09-25');
  });

  it('flags notTravelRelated and empty together for a non-booking capture', async () => {
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([], { isTravelRelated: false, summary: 'A photo of a cat' })));

    const result = await createArtifactAndExtract(owner.id, { tripId: null, inputs: [{ kind: 'text', content: 'a cat photo' }] });

    expect(result.warnings).toEqual(expect.arrayContaining([{ type: 'notTravelRelated' }, { type: 'empty' }]));
  });

  it('maps a travel email with no booking to isTravelRelated true and only the empty warning (Q-34-1)', async () => {
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([], { summary: 'A fare sale newsletter' })));

    const result = await createArtifactAndExtract(owner.id, { tripId: null, inputs: [{ kind: 'text', content: 'SKYDEALS WEEKLY - London to Tokyo from 489' }] });

    expect(result.extraction.isTravelRelated).toBe(true);
    expect(result.extraction.bookings).toEqual([]);
    const types = result.warnings.map((w) => w.type);
    expect(types).toContain('empty');
    expect(types).not.toContain('notTravelRelated');
  });

  it('maps a not_travel reply to both the notTravelRelated and empty warnings (Q-34-1)', async () => {
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([], { isTravelRelated: false, summary: 'A photo of a cat' })));

    const result = await createArtifactAndExtract(owner.id, { tripId: null, inputs: [{ kind: 'text', content: 'a cat photo' }] });

    expect(result.extraction.isTravelRelated).toBe(false);
    expect(result.extraction.bookings).toEqual([]);
    const types = result.warnings.map((w) => w.type);
    expect(types).toEqual(expect.arrayContaining(['notTravelRelated', 'empty']));
  });

  it('flags a low-confidence booking', async () => {
    const trip = makeTrip();
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([
      flightBooking({ confidence: { overall: 'low', fields: {} } }),
    ])));

    const result = await createArtifactAndExtract(owner.id, { tripId: trip.trip.id, inputs: [{ kind: 'text', content: flightEmailText }] });

    const low = result.warnings.find((w) => w.type === 'lowConfidence');
    expect(low).toBeDefined();
    expect(low.bookingIndex).toBe(0);
  });
});

describe('confirmArtifact', () => {
  it('creates bookings sequentially, stamps importedFrom server-side, and marks the artifact confirmed', async () => {
    const trip = makeTrip();
    // Confirming a flight syncs its arrival-airport stop, which resolves through Nominatim.
    // Place resolution is not under test here: answer with Nominatim's empty result.
    const nominatim = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => [] });
    onTestFinished(() => nominatim.mockRestore());
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([
      flightBooking({ confirmationRef: 'LEG1' }),
      flightBooking({ confirmationRef: 'LEG2', title: 'MU5402' }),
    ])));

    const extracted = await createArtifactAndExtract(owner.id, { tripId: trip.trip.id, inputs: [{ kind: 'text', content: flightEmailText }] });

    // Realistic client round-trip: send back the actual extraction response shape
    // (detailsJson, already-normalized datetimes), with importedFrom tampered — server
    // must overwrite it regardless.
    const tamperedBookings = extracted.extraction.bookings.map((b) => ({
      ...b,
      detailsJson: { ...b.detailsJson, importedFrom: { artifactId: 'malicious', model: 'fake', extractedAt: 'fake' } },
    }));

    const result = await confirmArtifact(owner.id, extracted.artifact.id, { tripId: trip.trip.id, bookings: tamperedBookings });

    expect(result.bookings).toHaveLength(2);
    for (const booking of result.bookings) {
      expect(booking.detailsJson.importedFrom.artifactId).toBe(extracted.artifact.id);
      // Round-tripping through confirm must not drop the extracted fields or datetimes.
      expect(booking.startDatetime).toBe('2026-09-14T08:35:00');
      expect(booking.detailsJson.destinationCity).toBe('Chengdu');
    }

    const detail = getArtifactDetail(owner.id, extracted.artifact.id);
    expect(detail.artifact.status).toBe('confirmed');
    expect(detail.artifact.createdBookingIds).toHaveLength(2);
  });
});

describe('access control', () => {
  it('returns a 404-style error for a user with no relationship to the artifact', async () => {
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking()])));
    const extracted = await createArtifactAndExtract(owner.id, { tripId: null, inputs: [{ kind: 'text', content: flightEmailText }] });

    const inviteCode = authService.getInviteCode();
    const stranger = authService.register('stranger', 'password123', 'Stranger', inviteCode).user;

    expect(() => getArtifactDetail(stranger.id, extracted.artifact.id)).toThrow();
    try {
      getArtifactDetail(stranger.id, extracted.artifact.id);
    } catch (err) {
      expect(err.status).toBe(404);
    }
  });

  it('allows a trip collaborator to access an artifact linked to that trip', async () => {
    const trip = makeTrip();
    const inviteCode = authService.getInviteCode();
    const collaborator = authService.register('collab', 'password123', 'Collaborator', inviteCode).user;
    inviteCollaborator(owner.id, trip.trip.id, 'collab');

    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking()])));
    const extracted = await createArtifactAndExtract(owner.id, { tripId: trip.trip.id, inputs: [{ kind: 'text', content: flightEmailText }] });

    expect(() => getArtifactDetail(collaborator.id, extracted.artifact.id)).not.toThrow();
  });
});

describe('malformed Claude output', () => {
  // The importer logs the failure and claude.js logs the shape violation; both are expected here.
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('marks the artifact failed when the reader returns an unexpected shape', async () => {
    mockCreate.mockResolvedValue(textReply('not json at all'));

    await expect(createArtifactAndExtract(owner.id, { tripId: null, inputs: [{ kind: 'text', content: flightEmailText }] })).rejects.toThrow();

    const row = getDb().prepare('SELECT status, error FROM import_artifacts').get();
    expect(row.status).toBe('failed');
    expect(row.error).toContain('unexpected shape');
  });

  it('marks the artifact failed when the JSON breaks the schema (flightNumber carrying the airline code)', async () => {
    const reply = extractionReply(extractionWithBookings([flightBooking()]));
    const answered = JSON.parse(reply.content[0].text);
    answered.result.bookings[0].details.flightNumber = 'KE012';
    mockCreate.mockResolvedValue(textReply(JSON.stringify(answered)));

    await expect(createArtifactAndExtract(owner.id, { tripId: null, inputs: [{ kind: 'text', content: flightEmailText }] })).rejects.toThrow();

    const row = getDb().prepare('SELECT status, error FROM import_artifacts').get();
    expect(row.status).toBe('failed');
    expect(row.error).toContain('unexpected shape');
  });
});

describe('input validation', () => {
  it('rejects zero inputs', async () => {
    await expect(createArtifactAndExtract(owner.id, { tripId: null, inputs: [] })).rejects.toThrow();
  });

  it('rejects more than 4 inputs', async () => {
    const inputs = Array.from({ length: 5 }, () => ({ kind: 'text', content: 'hi' }));
    await expect(createArtifactAndExtract(owner.id, { tripId: null, inputs })).rejects.toThrow();
  });

  it('rejects text content over the 100KB cap', async () => {
    const huge = 'x'.repeat(101 * 1024);
    await expect(createArtifactAndExtract(owner.id, { tripId: null, inputs: [{ kind: 'text', content: huge }] })).rejects.toThrow();
  });

  it('rejects a mediaType that does not match the declared kind', async () => {
    await expect(createArtifactAndExtract(owner.id, {
      tripId: null,
      inputs: [{ kind: 'image', mediaType: 'application/pdf', content: trainTicketBase64 }],
    })).rejects.toThrow();
  });
});

describe('image input path', () => {
  it('sends a correctly-shaped image content block to Claude', async () => {
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking()])));

    await createArtifactAndExtract(owner.id, {
      tripId: null,
      inputs: [{ kind: 'image', mediaType: 'image/png', content: trainTicketBase64 }],
    });

    const callArgs = mockCreate.mock.calls[0][0];
    const imageBlock = callArgs.messages[0].content.find((b) => b.type === 'image');
    expect(imageBlock).toBeDefined();
    expect(imageBlock.source.type).toBe('base64');
    expect(imageBlock.source.media_type).toBe('image/png');
  });
});

describe('getArtifactFile', () => {
  it('returns the exact bytes and media type of the stored input file', async () => {
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking()])));
    const extracted = await createArtifactAndExtract(owner.id, {
      tripId: null,
      inputs: [{ kind: 'image', mediaType: 'image/png', content: trainTicketBase64 }],
    });

    const file = getArtifactFile(owner.id, extracted.artifact.id, 0);
    expect(file.media_type).toBe('image/png');
    expect(file.content.toString('base64')).toBe(trainTicketBase64);
  });

  it('404s for a user with no relationship to the artifact', async () => {
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking()])));
    const extracted = await createArtifactAndExtract(owner.id, {
      tripId: null,
      inputs: [{ kind: 'image', mediaType: 'image/png', content: trainTicketBase64 }],
    });

    const inviteCode = authService.getInviteCode();
    const stranger = authService.register('stranger', 'password123', 'Stranger', inviteCode).user;

    expect(() => getArtifactFile(stranger.id, extracted.artifact.id, 0)).toThrow();
    try {
      getArtifactFile(stranger.id, extracted.artifact.id, 0);
    } catch (err) {
      expect(err.status).toBe(404);
    }
  });

  it('404s for a nonexistent position on a valid artifact', async () => {
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking()])));
    const extracted = await createArtifactAndExtract(owner.id, {
      tripId: null,
      inputs: [{ kind: 'image', mediaType: 'image/png', content: trainTicketBase64 }],
    });

    expect(() => getArtifactFile(owner.id, extracted.artifact.id, 5)).toThrow();
    try {
      getArtifactFile(owner.id, extracted.artifact.id, 5);
    } catch (err) {
      expect(err.status).toBe(404);
    }
  });
});

describe('reextractArtifact and listArtifactsForTrip and deleteArtifact', () => {
  it('re-extracts stored files and lists/deletes artifacts scoped to a trip', async () => {
    const trip = makeTrip();
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking()])));

    const extracted = await createArtifactAndExtract(owner.id, { tripId: trip.trip.id, inputs: [{ kind: 'text', content: flightEmailText }] });
    expect(mockCreate).toHaveBeenCalledOnce();

    const reextracted = await reextractArtifact(owner.id, extracted.artifact.id);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(reextracted.artifact.id).toBe(extracted.artifact.id);

    const list = listArtifactsForTrip(owner.id, trip.trip.id);
    expect(list.map((a) => a.id)).toContain(extracted.artifact.id);

    const deleted = deleteArtifact(owner.id, extracted.artifact.id);
    expect(deleted).toEqual({ ok: true });
    expect(() => getArtifactDetail(owner.id, extracted.artifact.id)).toThrow();
  });
});

describe('import file provenance (Plan 38 D-38-1/D-38-3/D-38-5)', () => {
  const norm = (raw, fileCount = 2) => normalizeExtractedBooking(raw, { artifactId: 'a1', model: 'm', extractedAt: 'now', fileCount });
  const twoInputs = () => [
    { kind: 'text', content: flightEmailText },
    { kind: 'image', mediaType: 'image/png', content: trainTicketBase64, filename: 'ticket.png' },
  ];

  it('claude.js file numbers are exactly 1..MAX_INPUTS', () => {
    expect(EXTRACTION_FILE_NUMBERS).toEqual(Array.from({ length: MAX_INPUTS }, (_, i) => i + 1));
  });

  it('stamps filePositions from the extraction onto importedFrom, in the stored extraction too', async () => {
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([
      flightBooking({ filePositions: [0] }),
      hotelBooking({ filePositions: [1, 0, 1] }),
    ])));

    const result = await createArtifactAndExtract(owner.id, { tripId: null, inputs: twoInputs() });

    const stored = JSON.parse(getDb().prepare('SELECT extracted_json FROM import_artifacts').get().extracted_json);
    for (const bookings of [result.extraction.bookings, stored.bookings]) {
      expect(bookings[0].detailsJson.importedFrom.filePositions).toEqual([0]);
      expect(bookings[1].detailsJson.importedFrom.filePositions).toEqual([0, 1]);
      // The top-level extraction field is folded into importedFrom; it is not carried on the booking.
      expect(bookings[0]).not.toHaveProperty('filePositions');
    }
  });

  it('keeps valid positions that a client round-trips, folded to a sorted unique list', () => {
    const result = norm({ ...flightBooking(), detailsJson: { destinationCity: 'Chengdu', importedFrom: { filePositions: [1, 0, 1] } } });
    expect(result.detailsJson.importedFrom).toEqual({ artifactId: 'a1', model: 'm', extractedAt: 'now', filePositions: [0, 1] });
  });

  it('omits the key when no positions are given (a legacy booking)', () => {
    const result = norm(flightBooking());
    expect(result.detailsJson.importedFrom).toEqual({ artifactId: 'a1', model: 'm', extractedAt: 'now' });
    expect(result.detailsJson.importedFrom).not.toHaveProperty('filePositions');
  });

  it.each([
    ['out of range', [2]],
    ['negative', [-1]],
    ['a fraction', [0.5]],
    ['a string', ['0']],
    ['not an array', 0],
    ['an object', { 0: 0 }],
    ['empty (every import booking came from at least one file, D-38-1)', []],
  ])('rejects round-tripped positions that are %s with a 400', (_name, filePositions) => {
    let thrown;
    try {
      norm({ ...flightBooking(), detailsJson: { importedFrom: { filePositions } } });
    } catch (err) {
      thrown = err;
    }
    expect(thrown?.status).toBe(400);
    expect(thrown.message).toMatch(/filePositions/);
  });


  it('confirm validates against the artifact file count, keeps good positions, and still overwrites a client artifactId', async () => {
    const trip = makeTrip();
    const nominatim = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => [] });
    onTestFinished(() => nominatim.mockRestore());
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking({ filePositions: [1] })])));
    const extracted = await createArtifactAndExtract(owner.id, { tripId: trip.trip.id, inputs: twoInputs() });

    const roundTripped = extracted.extraction.bookings.map((b) => ({
      ...b,
      detailsJson: { ...b.detailsJson, importedFrom: { ...b.detailsJson.importedFrom, artifactId: 'malicious' } },
    }));
    const result = await confirmArtifact(owner.id, extracted.artifact.id, { tripId: trip.trip.id, bookings: roundTripped });

    expect(result.bookings[0].detailsJson.importedFrom.artifactId).toBe(extracted.artifact.id);
    expect(result.bookings[0].detailsJson.importedFrom.filePositions).toEqual([1]);
  });

  it('confirm queues the files each created booking owns for a background read, once each (D-37-3)', async () => {
    const trip = makeTrip();
    const nominatim = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => [] });
    onTestFinished(() => nominatim.mockRestore());
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([
      flightBooking({ filePositions: [1] }),
      hotelBooking({ filePositions: [0, 1] }),
    ])));
    const extracted = await createArtifactAndExtract(owner.id, { tripId: trip.trip.id, inputs: twoInputs() });
    // tests/setup/noDocumentFacts.js makes the kick a spy; nothing has been queued by extraction itself.
    expect(kickDocumentReads).not.toHaveBeenCalled();

    await confirmArtifact(owner.id, extracted.artifact.id, { tripId: trip.trip.id, bookings: extracted.extraction.bookings });

    const fileIds = getDb().prepare('SELECT id FROM import_artifact_files WHERE artifact_id = ?').all(extracted.artifact.id).map((f) => `artifactFile:${f.id}`);
    expect(kickDocumentReads).toHaveBeenCalledTimes(1);
    expect(kickDocumentReads.mock.calls[0][0].toSorted()).toEqual(fileIds.toSorted());
  });

  it('confirm rejects a position outside the artifact with a 400 before creating any booking', async () => {
    const trip = makeTrip();
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking(), hotelBooking()])));
    const extracted = await createArtifactAndExtract(owner.id, { tripId: trip.trip.id, inputs: twoInputs() });
    const bookings = extracted.extraction.bookings.map((b, i) => (i === 1
      ? { ...b, detailsJson: { ...b.detailsJson, importedFrom: { filePositions: [2] } } }
      : b));

    await expect(confirmArtifact(owner.id, extracted.artifact.id, { tripId: trip.trip.id, bookings }))
      .rejects.toMatchObject({ status: 400 });
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM bookings').get().n).toBe(0);
  });

  const stripPositions = () => {
    const db = getDb();
    const row = db.prepare('SELECT id, extracted_json FROM import_artifacts').get();
    const extraction = JSON.parse(row.extracted_json);
    for (const b of extraction.bookings) delete b.detailsJson.importedFrom.filePositions;
    db.prepare('UPDATE import_artifacts SET extracted_json = ? WHERE id = ?').run(JSON.stringify(extraction), row.id);
  };

  it('a cached multi-file extraction without positions is a miss and is read again (D-38-5)', async () => {
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking({ filePositions: [0] })])));
    await createArtifactAndExtract(owner.id, { tripId: null, inputs: twoInputs() });
    stripPositions();

    const again = await createArtifactAndExtract(owner.id, { tripId: null, inputs: twoInputs() });

    expect(again.cached).toBe(false);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(again.extraction.bookings[0].detailsJson.importedFrom.filePositions).toEqual([0]);
  });

  it('a cached multi-file extraction that has positions is reused', async () => {
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking({ filePositions: [0] })])));
    await createArtifactAndExtract(owner.id, { tripId: null, inputs: twoInputs() });

    const again = await createArtifactAndExtract(owner.id, { tripId: null, inputs: twoInputs() });

    expect(again.cached).toBe(true);
    expect(mockCreate).toHaveBeenCalledOnce();
  });

  it('a cached single-file extraction without positions is still reused', async () => {
    mockCreate.mockResolvedValue(extractionReply(extractionWithBookings([flightBooking()])));
    const inputs = [{ kind: 'text', content: flightEmailText }];
    await createArtifactAndExtract(owner.id, { tripId: null, inputs });
    stripPositions();

    const again = await createArtifactAndExtract(owner.id, { tripId: null, inputs });

    expect(again.cached).toBe(true);
    expect(mockCreate).toHaveBeenCalledOnce();
  });
});
