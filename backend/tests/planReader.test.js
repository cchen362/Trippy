import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'crypto';

// The whole-plan reader's contract (Plan 47): the D-34 rules on its two schemas, its request bodies, and what a read does when a
// half fails. The provider is the only thing stubbed.
const sdk = vi.hoisted(() => ({ stream: vi.fn(), create: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({ default: vi.fn(() => ({ messages: { stream: sdk.stream, create: sdk.create } })) }));
vi.mock('../src/services/aiAccess.js', () => ({ assertAiAllowed: vi.fn(), isAiOn: vi.fn(() => true) }));

const {
  PLAN_MODEL, PLAN_PARTS, PLAN_PLACE_TYPES, PLAN_SYSTEM, EXTRACTION_OUTPUT_SCHEMA, buildPlanRequest, classifyPlanResponse,
  extractBookings, profileFor, readPlan, readUpload, validateAgainstSchema,
} = await import('../src/services/claude.js');
const { PLAN_RULES } = await import('../src/services/itineraryOps.js');
const { DISCOVERY_CATEGORIES } = await import('../src/services/claude.js');
const {
  NO_NIGHT, lisbonHalves, planBooking, planDay, planMessage, planNight, planPlace, planStream,
} = await import('./helpers/planReply.js');
const { extractionReply } = await import('./helpers/extractionReply.js');

const FILES = [{ kind: 'text', content: 'Day 1: Lisbon' }];
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function everyObjectSchema(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'object') visit(node);
  Object.values(node).forEach((child) => everyObjectSchema(child, visit));
}

beforeEach(() => {
  sdk.stream.mockReset();
  sdk.create.mockReset();
  for (const method of ['log', 'warn']) vi.spyOn(console, method).mockImplementation(() => {});
});

describe('the contract of each half (D-34-1, D-34-5)', () => {
  for (const [part, { schema }] of Object.entries(PLAN_PARTS)) {
    it(`${part}: frozen, every property required, nothing extra allowed`, () => {
      let objects = 0;
      everyObjectSchema(schema, (node) => {
        objects += 1;
        expect(Object.isFrozen(node)).toBe(true);
        expect(node.additionalProperties).toBe(false);
        expect([...node.required].sort()).toEqual(Object.keys(node.properties).sort());
      });
      expect(objects).toBeGreaterThan(4);
      expect(JSON.stringify(schema)).not.toContain('maxItems');
    });

    it(`${part}: accepts the shape it asks for`, () => {
      expect(validateAgainstSchema(lisbonHalves()[part], schema)).toMatchObject({ ok: true });
    });
  }

  it('takes the booking from the import reader and leaves that schema alone', () => {
    const { details, confidence, ...shared } = EXTRACTION_OUTPUT_SCHEMA.$defs.booking.properties;
    delete shared.fieldConfidence;
    expect(PLAN_PARTS.bookings.schema.$defs.booking.properties).toMatchObject(shared);
    expect(EXTRACTION_OUTPUT_SCHEMA.$defs.booking.properties).toHaveProperty('fieldConfidence');
  });

  it('offers the place types a save accepts and the categories Discovery has', () => {
    expect([...PLAN_PLACE_TYPES]).toEqual([...PLAN_RULES.stopTypes]);
    expect(PLAN_PARTS.places.schema.$defs.place.properties.category.enum).toEqual([...DISCOVERY_CATEGORIES]);
  });

  // The text measured in Plan 47 W0 and W1 Part A. A change here is a change to what was measured: measure it again.
  it('sends the measured prompt and schemas', () => {
    const body = (part) => sha256(JSON.stringify(buildPlanRequest(profileFor('plan'), { part, today: '2026-12-31', files: FILES })));
    expect(profileFor('plan')).toMatchObject({ model: PLAN_MODEL, maxTokens: 32000, effort: 'medium' });
    expect(sha256(PLAN_SYSTEM)).toBe('24c9f4da956da68a0b41a9c26f7e129d67e63dcdf09fb624178954931b84c00c');
    expect(body('bookings')).toBe('a3416b73d8b523c391ea8d762dde7066f6eb3c5243429f60d0b6bb47748e609f');
    expect(body('places')).toBe('745c8f28f94223ca059c5cc9b0d6445566244d958ee96dc1c821fdc14f9c5c0f');
  });
});

describe('classifyPlanResponse', () => {
  const classify = (value, options) => classifyPlanResponse(planMessage(value, options), { part: 'bookings', fileCount: 1 });

  it('trusts only a complete answer of the right shape', () => {
    const { bookings } = lisbonHalves();
    expect(classify(bookings).outcome).toBe('complete');
    expect(classify(bookings, { stopReason: 'max_tokens' }).outcome).toBe('truncated');
    expect(classify(bookings, { stopReason: 'refusal' }).outcome).toBe('refused');
    expect(classify('{"summary":').outcome).toBe('invalid');
    expect(classify({ ...bookings, extra: 1 }).outcome).toBe('invalid');
  });

  it('refuses a file that was not sent and a detail named twice', () => {
    const { bookings } = lisbonHalves();
    bookings.result.bookings[0].sourceFiles = [2];
    expect(classify(bookings).reason).toMatch(/file 2 of 1/);
    bookings.result.bookings[0].sourceFiles = [1];
    bookings.result.bookings[0].details.push({ key: 'carrierCode', value: 'TP' });
    expect(classify(bookings).reason).toMatch(/twice/);
  });
});

describe('readPlan', () => {
  it('sends both halves, streamed, and reports the places as they are written', async () => {
    sdk.stream.mockImplementation(planStream(lisbonHalves()));
    const seen = [];
    const { plan, model, usage } = await readPlan({ actor: 'u1', files: FILES, onProgress: (p) => seen.push(p) });

    expect(sdk.stream).toHaveBeenCalledTimes(2);
    expect(model).toBe(PLAN_MODEL);
    expect(usage).toEqual({ input_tokens: 20, output_tokens: 10 });
    expect(plan.days).toHaveLength(4);
    expect(seen.at(-1).bookingsRead || seen.some((p) => p.bookingsRead)).toBe(true);
    expect(Math.max(...seen.map((p) => p.places))).toBe(8); // every place written, before the rulings take Porto out
  });

  it('asks again for a half that broke off, and only for that one', async () => {
    const halves = lisbonHalves();
    const { places } = halves;
    halves.places = (attempt) => { if (attempt === 1) throw Object.assign(new Error('overloaded'), { status: 529 }); return places; };
    sdk.stream.mockImplementation(planStream(halves));
    const { plan } = await readPlan({ actor: 'u1', files: FILES });
    expect(plan.days).toHaveLength(4);
    expect(sdk.stream).toHaveBeenCalledTimes(3);
  });

  it('fails whole when a half keeps failing, and stops the other', async () => {
    let bookingsSignal;
    const halves = {
      bookings: (_attempt, { signal }) => new Promise((_resolve, reject) => {
        bookingsSignal = signal;
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      }),
      places: () => { throw new Error('socket hang up'); },
    };
    sdk.stream.mockImplementation(planStream(halves));
    await expect(readPlan({ actor: 'u1', files: FILES })).rejects.toMatchObject({ status: 502, code: 'plan_error' });
    expect(bookingsSignal.aborted).toBe(true);
    expect(sdk.stream).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['a refused request is not sent again', () => { throw Object.assign(new Error('bad'), { status: 400 }); }, 'plan_error'],
    ['a declined read', () => planMessage('{}', { stopReason: 'refusal' }), 'plan_refused'],
    ['a cut-off answer', () => planMessage('{', { stopReason: 'max_tokens' }), 'plan_truncated'],
    ['an answer of another shape', () => ({ result: { kind: 'bookings' } }), 'plan_invalid'],
  ])('%s', async (_name, places, code) => {
    sdk.stream.mockImplementation(planStream({ ...lisbonHalves(), places }));
    const error = await readPlan({ actor: 'u1', files: FILES }).catch((err) => err);
    expect(error).toMatchObject({ status: 502, code });
    expect(error.message).toMatch(/plan/);
    expect(sdk.stream).toHaveBeenCalledTimes(2);
  });
});

// Plan 47 W5: whatever a person adds is read three ways at once.
describe('readUpload', () => {
  const TRIP = { startDate: '2099-05-10', endDate: '2099-05-20', destinations: [{ city: 'Lisbon', countryCode: 'PT' }, { city: 'Porto', countryCode: null }] };
  const flight = (overrides = {}) => ({
    type: 'flight', title: 'TP1359 London to Lisbon', confirmationRef: 'DEMO01', startDatetime: '2099-05-12T08:20', endDatetime: '2099-05-12T11:05',
    origin: 'LHR - London', destination: 'LIS - Lisbon', details: { carrierCode: 'TP', flightNumber: '1359', seat: '14A' },
    confidence: { overall: 'high', fields: { origin: 'low' } }, ...overrides,
  });
  const imported = (...bookings) => sdk.create.mockImplementation(async () => extractionReply({ isTravelRelated: true, bookings }));
  // One flight and nothing else: no place, no assumed stay, no booking with only a day number.
  function confirmationHalves() {
    const halves = lisbonHalves();
    halves.bookings.result.bookings = halves.bookings.result.bookings.slice(0, 1);
    halves.places.result.days = [];
    return halves;
  }
  const answers = (halves) => sdk.stream.mockImplementation(planStream(halves));

  it('sends all three, tells both readers of the trip, and leaves the measured text alone without one', async () => {
    answers(lisbonHalves());
    imported(flight());
    await readUpload({ actor: 'u1', files: FILES, trip: TRIP, today: '2026-12-31' });
    const firstTexts = sdk.stream.mock.calls.map(([request]) => request.messages[0].content[0].text);
    expect(firstTexts).toEqual(Array(2).fill('Today\'s date: 2026-12-31. This goes into a trip the traveller already has, from 2099-05-10 to 2099-05-20: Lisbon (PT), Porto. '
      + 'Use the trip only to settle a date the input prints without a year, or one that can be read day first or month first: take the reading that falls inside the trip. '
      + "The trip's dates are not the plan's. When the input prints no dates, leave them empty as rule 2 says."));
    expect(sdk.create.mock.calls[0][0].messages[0].content[0].text).toContain('Trip date range: 2099-05-10 to 2099-05-20. Trip destinations: Lisbon (PT), Porto.');

    sdk.stream.mockClear();
    await readUpload({ actor: 'u1', files: FILES, today: '2026-12-31' });
    const measured = ['bookings', 'places'].map((part) => JSON.stringify(buildPlanRequest(profileFor('plan'), { part, today: '2026-12-31', files: FILES })));
    expect(sdk.stream.mock.calls.map(([request]) => JSON.stringify(request)).sort()).toEqual(measured.sort());
  });

  it('gives bookings alone exactly as Import reads them, and only when they go into a trip (F-47-51)', async () => {
    answers(confirmationHalves());
    imported(flight());
    const { extraction: alone } = await extractBookings({ actor: 'u1', files: FILES, tripContext: TRIP });
    const { plan, extraction } = await readUpload({ actor: 'u1', files: FILES, trip: TRIP });
    expect(plan).toBeNull();
    expect(extraction).toEqual(alone);

    const newTrip = await readUpload({ actor: 'u1', files: FILES });
    expect(newTrip.plan.bookings).toEqual([expect.objectContaining({ title: 'TP1359 London to Lisbon', startDay: '1' })]);
  });

  it.each([
    ['a place', (h) => { h.places.result.days = [planDay(1, planNight('Lisbon'), [planPlace('Museum Example')])]; }],
    ['a place without a day', (h) => { h.places.result.days = [planDay('', NO_NIGHT, [planPlace('Museum Example')])]; }],
    ['an assumed stay', (h) => { h.bookings.result.bookings.push(planBooking({ lodgingName: 'Hotel Example', startDatetime: '2099-05-12T15:00', assumed: 'yes' })); }],
    ['a booking with only a day number', (h) => { h.bookings.result.bookings.push(planBooking({ type: 'train', startDay: '2', startTime: '10:04' })); }],
  ])('takes %s for a plan', async (_name, add) => {
    const halves = confirmationHalves();
    add(halves);
    answers(halves);
    imported(flight());
    expect((await readUpload({ actor: 'u1', files: FILES, trip: TRIP })).plan).not.toBeNull();
  });

  it('keeps what only the plan reader found, although nothing else says plan', async () => {
    answers(confirmationHalves());
    imported();
    expect((await readUpload({ actor: 'u1', files: FILES, trip: TRIP })).plan.bookings).toHaveLength(1);
  });

  it.each([
    ['the plan reader', () => { answers({ ...lisbonHalves(), places: () => { throw Object.assign(new Error('bad'), { status: 400 }); } }); }, 'plan_error'],
    ['Import\'s reader', () => { answers(lisbonHalves()); sdk.create.mockRejectedValue(Object.assign(new Error('{"type":"error"}'), { status: 529 })); }, 'plan_error'],
  ])('fails whole when %s fails, in words for a person', async (_name, prepare, code) => {
    imported(flight());
    prepare();
    const error = await readUpload({ actor: 'u1', files: FILES }).catch((err) => err);
    expect(error).toMatchObject({ status: 502, code });
    expect(error.message).toMatch(/plan reader/);
  });

  it('stops the plan reader when Import\'s reader fails', async () => {
    const signals = [];
    const wait = (_attempt, { signal }) => new Promise((_resolve, reject) => { signals.push(signal); signal.addEventListener('abort', () => reject(new Error('aborted'))); });
    answers({ bookings: wait, places: wait });
    sdk.create.mockImplementation(async () => { await new Promise((r) => { setTimeout(r, 20); }); return { content: [], stop_reason: 'refusal' }; });
    await expect(readUpload({ actor: 'u1', files: FILES })).rejects.toMatchObject({ status: 502 });
    expect(signals.map((s) => s.aborted)).toEqual([true, true]);
  });
});
