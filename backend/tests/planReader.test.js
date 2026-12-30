import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'crypto';

// The whole-plan reader's contract (Plan 47): the D-34 rules on its two schemas, its request bodies, and what a read does when a
// half fails. The provider is the only thing stubbed.
const sdk = vi.hoisted(() => ({ stream: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({ default: vi.fn(() => ({ messages: { stream: sdk.stream } })) }));
vi.mock('../src/services/aiAccess.js', () => ({ assertAiAllowed: vi.fn(), isAiOn: vi.fn(() => true) }));

const {
  PLAN_MODEL, PLAN_PARTS, PLAN_PLACE_TYPES, PLAN_SYSTEM, EXTRACTION_OUTPUT_SCHEMA, buildPlanRequest, classifyPlanResponse,
  profileFor, readPlan, validateAgainstSchema,
} = await import('../src/services/claude.js');
const { PLAN_RULES } = await import('../src/services/itineraryOps.js');
const { DISCOVERY_CATEGORIES } = await import('../src/services/claude.js');
const { lisbonHalves, planMessage, planStream } = await import('./helpers/planReply.js');

const FILES = [{ kind: 'text', content: 'Day 1: Lisbon' }];
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function everyObjectSchema(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'object') visit(node);
  Object.values(node).forEach((child) => everyObjectSchema(child, visit));
}

beforeEach(() => {
  sdk.stream.mockReset();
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
