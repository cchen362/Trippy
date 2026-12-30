// Plan 30 W1 — opt-in live smoke test against the real Anthropic API.
//
// One tiny request per workload SHAPE (extraction text+image, descriptor, co-pilot tools+stream,
// discovery NDJSON stream), plus one document-facts read of a two-page PDF (Plan 37) and three whole plans
// (Plan 47, two requests each), sent with the
// real SDK client and the settings production sends (requestSettings(profileFor(workload))). It
// answers one question the mocked suite cannot: does the currently configured model/SDK/profile
// combination still produce responses the parsers read correctly — known block types, text read only
// from `text` blocks, usage present, a normal stop.
//
// COST: about $0.20 per run. The three plans are about $0.14 of it; the rest is 9 small requests of a few hundred
// output tokens on Sonnet, and a few thousand on the Haiku 5.5 facts read of the PDF. To run the plans alone, add
// `-t "whole plan"`. NEVER part of `npm test`: the
// whole suite is skipped, and makes zero API calls, unless LIVE_ANTHROPIC=1.
//
// RUN (PowerShell, from backend/ — config.js loads backend/.env, which holds the real key):
//   $env:LIVE_ANTHROPIC='1'; npx vitest run tests/live
//   Remove-Item Env:LIVE_ANTHROPIC

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { deflateSync } from 'node:zlib';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../../src/config.js';
import {
  profileFor, requestSettings, classifyStop, extractBookings, generatePhotoDescriptor, validateAgainstSchema,
  PHOTO_DESCRIPTOR_OUTPUT_FORMAT, PHOTO_DESCRIPTOR_OUTPUT_SCHEMA, PHOTO_DESCRIPTOR_SYSTEM, SCENE_TYPES, readDocumentFacts, readPlan,
} from '../../src/services/claude.js';
import { extractPdfPages, findQuote } from '../../src/services/documentText.js';
import {
  PROPOSE_ITINERARY_CHANGES_TOOL, SEARCH_DISCOVERY_CATALOGUE_TOOL, CHECK_TRIP_HEALTH_TOOL,
} from '../../src/services/copilotTools.js';
import { initDb, getDb } from '../../src/db/database.js';
import { runMigrations } from '../../src/db/migrations.js';
import * as authService from '../../src/services/auth.js';

const KNOWN_BLOCK_TYPES = new Set(['text', 'thinking', 'redacted_thinking', 'tool_use']);

// A valid 16x16 solid-colour PNG built at runtime, so there is no opaque base64 constant to trust.
function tinyPngBase64() {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const size = 16;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, 0xc8)]); // filter 0 + grey pixels
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

// Text is read ONLY from `text` blocks — the rule every parser in claude.js follows.
function textOf(message) {
  return message.content.filter((block) => block.type === 'text').map((block) => block.text).join('');
}

// The assertions every workload shape must satisfy.
function expectUsableResponse(response, profile) {
  expect(response.model.startsWith(profile.model)).toBe(true);
  expect(response.content.length).toBeGreaterThan(0);
  for (const block of response.content) {
    expect(KNOWN_BLOCK_TYPES.has(block.type), `unknown block type "${block.type}"`).toBe(true);
    if (block.type === 'text') expect(typeof block.text).toBe('string');
    if (block.type === 'thinking') expect(typeof block.thinking).toBe('string');
  }
  expect(response.usage.input_tokens).toBeGreaterThan(0);
  expect(response.usage.output_tokens).toBeGreaterThan(0);
  expect(classifyStop(response).outcome).toBe('complete');
}

describe.skipIf(process.env.LIVE_ANTHROPIC !== '1')('live Anthropic smoke (Plan 30 W1, opt-in)', () => {
  let client;
  // Plan 43: the service functions make a call for a person only, so the smoke has a throwaway database with one user.
  let tmpDir;
  let actor;

  afterAll(() => {
    getDb().close();
    rmSync(tmpDir, { recursive: true });
  });

  beforeAll(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'trippy-live-'));
    initDb(join(tmpDir, 'live.db'));
    await runMigrations();
    actor = authService.setup('live-smoke', 'password123', 'Live Smoke').user.id;

    expect(config.anthropicApiKey, 'ANTHROPIC_API_KEY must be set in backend/.env').toBeTruthy();
    client = new Anthropic({ apiKey: config.anthropicApiKey });
  });

  it('extraction shape: text + image, non-streaming, extraction profile', async () => {
    const profile = profileFor('extraction');
    const response = await client.messages.create({
      ...requestSettings(profile),
      system: 'You describe inputs. Reply with one short sentence.',
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'Flight CA 421 PEK to CTU on 2027-04-03 08:30. What kind of document is this, and what is in the attached image?' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: tinyPngBase64() } },
        ],
      }],
    });

    expectUsableResponse(response, profile);
    expect(textOf(response).length).toBeGreaterThan(0);
  }, 120_000);

  it('extraction through the real extractBookings: schema-constrained JSON mapped to the app shape', async () => {
    const { extraction, model, usage } = await extractBookings({
      actor,
      files: [{ kind: 'text', content: 'Flight CA 421, Beijing PEK to Chengdu CTU, 3 April 2027 08:30-11:55. Booking ref ABC123.' }],
    });

    expect(model).toBe(profileFor('extraction').model);
    expect(Object.keys(extraction)).toEqual(['isTravelRelated', 'summary', 'language', 'bookings']);
    expect(extraction.isTravelRelated).toBe(true);
    expect(extraction.bookings).toHaveLength(1);
    const [booking] = extraction.bookings;
    expect(booking.type).toBe('flight');
    expect(booking.details.carrierCode).toBe('CA');
    expect(booking.details.flightNumber).toBe('421');
    expect(Object.values(booking.details)).not.toContain('');
    expect(typeof booking.confidence.fields).toBe('object');
    expect(booking).not.toHaveProperty('fieldConfidence');
    expect(usage.input_tokens).toBeGreaterThan(0);
    expect(usage.output_tokens).toBeGreaterThan(0);
  }, 120_000);

  it('descriptor shape: non-streaming, descriptor profile, schema-shaped answer (D-34-1)', async () => {
    const profile = profileFor('descriptor');
    const response = await client.messages.create({
      ...requestSettings(profile, { format: PHOTO_DESCRIPTOR_OUTPUT_FORMAT }),
      system: PHOTO_DESCRIPTOR_SYSTEM,
      messages: [{ role: 'user', content: 'Senso-ji, Tokyo, Japan, stop type: sight' }],
    });

    expectUsableResponse(response, profile);
    const textBlocks = response.content.filter((block) => block.type === 'text');
    expect(textBlocks).toHaveLength(1);
    const checked = validateAgainstSchema(JSON.parse(textBlocks[0].text), PHOTO_DESCRIPTOR_OUTPUT_SCHEMA);
    expect(checked.ok).toBe(true);
  }, 60_000);

  it('descriptor through the real generatePhotoDescriptor returns a usable descriptor', async () => {
    const result = await generatePhotoDescriptor({
      actor, title: 'Wuhou Shrine', resolvedName: 'Wuhou Shrine Museum', city: 'Chengdu', country: 'China', type: 'sight',
    });

    expect(result).not.toBeNull();
    expect(typeof result.photoQuery).toBe('string');
    expect(result.photoQuery.trim().length).toBeGreaterThan(0);
    expect(result.photoQuery.trim().split(/\s+/).length).toBeLessThanOrEqual(8);
    expect(SCENE_TYPES).toContain(result.sceneType);
  }, 60_000);

  it('co-pilot shape: streamed, with the three co-pilot tools, copilot profile', async () => {
    const profile = profileFor('copilot');
    const stream = client.messages.stream({
      ...requestSettings(profile),
      system: [{ type: 'text', text: 'You are a travel co-pilot. Answer in one short sentence and do not call any tool.' }],
      messages: [{ role: 'user', content: 'Say hello to the traveller.' }],
      tools: [PROPOSE_ITINERARY_CHANGES_TOOL, SEARCH_DISCOVERY_CATALOGUE_TOOL, CHECK_TRIP_HEALTH_TOOL],
    });
    let streamed = '';
    stream.on('text', (delta) => { streamed += delta; });
    const response = await stream.finalMessage();

    expectUsableResponse(response, profile);
    // The streamed text deltas are exactly the text blocks — thinking never leaks into them.
    expect(streamed).toBe(textOf(response));
  }, 120_000);

  it('discovery shape: streamed NDJSON from text deltas, discovery profile', async () => {
    const profile = profileFor('discovery');
    const stream = client.messages.stream({
      ...requestSettings(profile),
      system: 'Return ONLY newline-delimited JSON, one object per line, no prose, no markdown fences. '
        + 'Each line: {"category":"<name>","items":[{"name":"<place>"}]}',
      messages: [{ role: 'user', content: 'Output exactly 2 lines, for the categories food and culture, with 2 items each, for Kyoto.' }],
    });
    let streamed = '';
    stream.on('text', (delta) => { streamed += delta; });
    const response = await stream.finalMessage();

    expectUsableResponse(response, profile);
    expect(streamed).toBe(textOf(response));
    const parsed = streamed.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => JSON.parse(line));
    expect(parsed.length).toBeGreaterThan(0);
    for (const entry of parsed) {
      expect(typeof entry.category).toBe('string');
      expect(Array.isArray(entry.items)).toBe(true);
    }
  }, 120_000);

  it('document facts through the real readDocumentFacts: a two-page PDF reads into quoted facts (Plan 37)', async () => {
    const bytes = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'documentText', 'hotel-kanade-2p.pdf'));
    const result = await readDocumentFacts({
      actor,
      document: { kind: 'pdf', mediaType: 'application/pdf', content: bytes.toString('base64') },
      context: {
        bookings: [{
          type: 'hotel', title: 'Hotel Kanade Kyoto', startDatetime: '2026-11-14T15:00', endDatetime: '2026-11-17T11:00',
          originTz: 'Asia/Tokyo', destinationTz: 'Asia/Tokyo',
        }],
        trip: { startDate: '2026-11-13', endDate: '2026-11-20' },
      },
    });

    expect(result.outcome).toBe('complete');
    expect(result.stopReason).toBe('end_turn');
    expect(result.model).toBe(profileFor('facts').model);
    expect(result.usage.inputTokens).toBeGreaterThan(0);
    expect(result.usage.outputTokens).toBeGreaterThan(0);
    expect(result.value.facts.length).toBeGreaterThan(0);
    for (const fact of result.value.facts) expect(fact.quote.trim().length).toBeGreaterThan(0);
    const { pages } = await extractPdfPages(bytes);
    expect(result.value.facts.some((fact) => findQuote(pages, fact.quote).found)).toBe(true);
  }, 180_000);

  // Three invented plans of the model evaluation, each with its answer sheet: dates and references, a city break with no
  // year, and day numbers with no dates at all.
  it.each(['lisbon-full', 'lyon-weekend-no-year', 'kyoto-day-numbers-no-dates'])('a whole plan through the real readPlan: %s (Plan 47)', async (id) => {
    const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'modelEval', 'fixtures', 'plan');
    const { today, expected } = JSON.parse(readFileSync(join(fixtures, `${id}.json`), 'utf8'));
    const { plan } = await readPlan({
      actor, today, files: [{ kind: 'text', content: readFileSync(join(fixtures, 'texts', `${id}.txt`), 'utf8') }],
    });

    expect(plan.kind).toBe('plan');
    expect(plan.trip).toMatchObject({ startDate: expected.trip.startDate, endDate: expected.trip.endDate, dayCount: expected.trip.dayCount });
    expect(plan.bookings.map((b) => b.type).sort()).toEqual(expected.bookings.map((b) => b.type).sort());
    expect(plan.days.every((day) => day.places.length > 0)).toBe(true);
    expect([expected.trip.destinations[0].city].flat()).toContain(plan.days[0].night?.city);
  }, 180_000);
});
