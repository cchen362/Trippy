// Plan 45 W3 (D-45-5, D-45-6, D-45-9): what a person reads from the MCP endpoint. Every tool is driven through its previews,
// refusals, applies and repeats, and every sentence is held to the same rules: no ISO date or time, no arrow, no code.
import { readFileSync, readdirSync } from 'fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/placeResolver.js', () => ({ resolvePlace: vi.fn() }));
vi.mock('../src/services/unsplash.js', () => ({ selectPhoto: vi.fn().mockResolvedValue(null), trackDownload: vi.fn() }));
vi.mock('../src/services/claude.js', async (importOriginal) => ({
  ...(await importOriginal()),
  generatePhotoDescriptor: vi.fn().mockResolvedValue(null),
}));

import { getDb } from '../src/db/database.js';
import { resolvePlace } from '../src/services/placeResolver.js';
import { addAttachment } from '../src/services/attachments.js';
import { createBooking } from '../src/services/bookings.js';
import { createExpense } from '../src/services/expenses.js';
import { BOOKING_DETAILS } from '../src/services/bookingDetails.js';
import { INSTRUCTIONS } from '../src/services/mcp/server.js';
import * as words from '../src/services/mcp/words.js';
import { addStop, dayId, startHarness } from './helpers/mcpHarness.js';

const CLIENT_NAMES = /edward|claude|anthropic|codex|chatgpt|openai|gemini|copilot|cursor/i;
// An input a client sent badly may be named as the client wrote it, so the operation names are allowed.
const INPUT_NAMES = /\b(add_stop|update_stop|move_stop|remove_stop|order_day)\b/g;

function expectPlainWords(sentence, label) {
  const text = sentence.replace(INPUT_NAMES, '');
  expect(text, label).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  expect(text, label).not.toMatch(/T\d{2}:\d{2}/);
  expect(text, label).not.toMatch(/→|->/);
  // Every issue code and reason code of more than one word is written like_this.
  expect(text, label).not.toMatch(/\b[a-z]+(_[a-z0-9]+)+\b/);
  expect(text, label).not.toMatch(/undefined|(?<!or )null|NaN|\[object/);
  expect(text, label).not.toMatch(/\.\.|: \.| {2}/);
  expect(text, label).not.toMatch(CLIENT_NAMES);
}

const NEW_TRIP = { title: 'Lisbon weekend', startDate: '2099-06-01', endDate: '2099-06-03', destinations: [{ city: 'Lisbon', countryCode: 'PT' }] };
const flight = (title, start, end, extra = {}) => ({
  type: 'flight', title, confirmationRef: 'DEMO07', startDatetime: start, endDatetime: end, origin: 'OPO', destination: 'LIS', ...extra,
});
const file = (sizeBytes) => ({ kind: 'pdf', sha256: 'a'.repeat(64), mediaType: 'application/pdf', sizeBytes });
const manual = { kind: 'manual' };
const NO_PLACE = {
  lat: null, lng: null, resolvedName: null, resolvedAddress: null, coordinateSystem: 'wgs84', coordinateSource: null, locationStatus: 'unresolved',
  confidence: 0, providerId: null, countryCode: null,
};

let h;
let trip;
let calls;
let key;

// Calls one tool, checks its sentence and every issue message, and keeps what was seen.
async function run(name, args, client = h.client) {
  const result = await client.callTool({ name, arguments: args });
  const sentence = result.content[0].text;
  calls.push({ name, sentence, data: result.structuredContent });
  expectPlainWords(sentence, `${name}: ${sentence}`);
  for (const issue of result.structuredContent?.issues ?? []) expectPlainWords(issue.message, `${name} ${issue.code}: ${issue.message}`);
  return result.structuredContent;
}
const prepare = (args) => run('prepare_draft', { idempotencyKey: `s-${key += 1}`, target: { tripId: trip.id }, ...args });
const itinerary = (operations) => run('prepare_itinerary_draft', { idempotencyKey: `s-${key += 1}`, tripId: trip.id, operations });
const remove = (args) => run('prepare_delete', { idempotencyKey: `s-${key += 1}`, ...args });
// Applied, applied again and looked up: the three ways a client hears what a draft did.
async function settle({ draftId }) {
  await run('apply_draft', { draftId });
  await run('apply_draft', { draftId });
  await run('get_apply_status', { draftId });
}

beforeEach(async () => {
  resolvePlace.mockReset().mockImplementation(async ({ queryText }) => (/nowhere/i.test(queryText) ? { ...NO_PLACE } : {
    ...NO_PLACE, lat: 41.15, lng: -8.61, resolvedName: 'Somewhere', coordinateSource: 'nominatim', locationStatus: 'resolved', confidence: 0.9, providerId: 'osm:1', countryCode: 'PT',
  }));
  h = await startHarness();
  trip = h.makeTrip();
  calls = [];
  key = 0;
});
afterEach(() => h.stop());

async function seedBookings() {
  const booked = await createBooking(h.owner.id, trip.id, {
    type: 'flight', title: 'TP1337', confirmationRef: 'DEMO04', startDatetime: '2099-05-11T09:00:00', endDatetime: '2099-05-11T11:20:00',
    origin: 'LIS', destination: 'OPO', detailsJson: { seat: '12C' },
  });
  const hotel = await createBooking(h.owner.id, trip.id, {
    type: 'hotel', title: 'Casa Demo', confirmationRef: 'DEMO05', startDatetime: '2099-05-13T15:00:00', endDatetime: '2099-05-14T11:00:00', destination: 'Porto', detailsJson: {},
  });
  await addAttachment(h.owner.id, booked.id, { filename: 'pass.pdf', mediaType: 'application/pdf', content: Buffer.from('%PDF-1.4 demo').toString('base64') });
  const { expense } = await createExpense(h.owner.id, trip.id, {
    title: 'Casa Demo', amount: 9000, currency: 'EUR', category: 'lodging', bookingId: hotel.id, expenseDate: '2099-05-13', owed: [{ name: 'Sam', amount: 3000 }],
  });
  return { booked, hotel, expense };
}

describe('every sentence a tool returns (D-45-5)', () => {
  it('reads as plain words, in every tool', async () => {
    const { booked, hotel, expense } = await seedBookings();
    const walk = addStop(trip.id, '2099-05-12', 'Ribeira walk', { note: 'Bring a coat' });
    const market = addStop(trip.id, '2099-05-14', 'Bolhao market', { position: 5 });
    const day = (date) => dayId(trip.id, date);

    // Reading
    await run('list_trips', {});
    await run('list_trips', { query: 'nothing' });
    await run('get_trip', { tripId: trip.id });
    await run('get_trip', { tripId: trip.id, include: ['days', 'bookings', 'stops', 'saved', 'costs', 'conditions'] });
    await run('get_trip', { tripId: 'nope' });
    await run('search_places', { tripId: trip.id, destination: 'Oslo' });
    await run('search_places', { tripId: trip.id, destination: 'Porto' });
    const place = getDb().prepare("SELECT id FROM discovery_destinations WHERE city_key = 'porto'").get()?.id
      ?? getDb().prepare("INSERT INTO discovery_destinations (city_key, country_code, display_name, last_generated_at) VALUES ('porto', 'PT', 'Porto', '2026-01-05 10:00:00') RETURNING id").get().id;
    getDb().prepare(`
      INSERT INTO discovery_places (destination_id, category, name, normalized_name, description, estimated_duration, provenance, status, batch, generated_at)
      VALUES (?, 'essentials', 'Livraria Lello', 'livraria lello', 'A bookshop', '~1h', 'unverified', 'active', 0, '2026-01-05 10:00:00')
    `).run(place);
    expect((await run('search_places', { tripId: trip.id, destination: 'Porto' })).catalogueState).toBe('stale');

    // New bookings
    const added = await prepare({ source: file(5000), bookings: [flight('TP1339', '2099-05-12T10:40', '2099-05-12T12:05')] });
    await run('get_apply_status', { draftId: added.draftId });
    await settle(added);
    await prepare({ source: file(50_000_000), bookings: [flight('TP1400', '2099-05-12T18:40', '2099-05-12T19:05', { confirmationRef: 'DEMO08' })] });
    await settle(await prepare({
      source: manual,
      bookings: [
        flight('TP1341', '2099-05-12T10:40', '2099-05-12T12:05', { confirmationRef: 'DEMO09', detailsJson: { transfer: 'car' } }),
        flight('TP1342', '2099-05-12T23:40', '2099-05-13T06:05', { confirmationRef: 'DEMO09', origin: 'LIS', destination: 'MAD' }),
        { type: 'hotel', title: 'Casa Two', startDatetime: '2099-05-12T15:00', endDatetime: '2099-05-13T11:00', destination: 'Porto', showInItinerary: false },
      ],
    }));
    const blocked = await prepare({
      source: manual,
      bookings: [
        flight('TP9', '2098-05-12T10:40', '2098-05-12T09:40', { confirmationRef: 'DEMO04', destination: null }),
        { type: 'other', title: 'Museum', startDatetime: 'soon', cost: 4 },
      ],
    });
    await run('apply_draft', { draftId: blocked.draftId });
    await run('get_apply_status', { draftId: blocked.draftId });
    await prepare({ source: manual, bookings: [flight('TP1337', '2099-05-11T10:00', null, { confirmationRef: null, origin: 'LIS', destination: 'OPO' })] });
    await prepare({ bookings: [] });

    // Changed bookings
    const other = await createBooking(h.owner.id, trip.id, { type: 'other', title: 'Tour', startDatetime: '2099-05-14T10:00:00', destination: 'Porto', detailsJson: {} });
    await settle(await prepare({ bookings: [{ bookingId: booked.id, startDatetime: '2099-05-11T10:40', detailsJson: { seat: '14A' } }] }));
    await prepare({
      bookings: [
        { bookingId: booked.id, title: 'TP1390', startDatetime: '2099-05-12T10:40', endDatetime: '2099-05-12T12:00', confirmationRef: '', terminalOrStation: '2', detailsJson: { boarding: '2099-05-12T10:00', seat: '' } },
        { bookingId: hotel.id, startDatetime: '2099-05-13T16:00', destination: 'Rua Demo 1, Porto', showInItinerary: false },
      ],
    });
    await prepare({ bookings: [{ bookingId: booked.id, startDatetime: '2098-05-12T10:40' }] });
    await prepare({ bookings: [{ bookingId: hotel.id, startDatetime: '2099-05-14T16:00' }] });
    await prepare({ bookings: [{ bookingId: hotel.id, title: 'Casa Demo' }] });

    // The trip itself
    await settle(await prepare({ target: { newTrip: NEW_TRIP } }));
    await prepare({ target: { newTrip: { title: '', startDate: 'June', endDate: null, destinations: [] } } });
    await prepare({ target: { newTrip: { ...NEW_TRIP, startDate: '2099-12-30', endDate: '2100-01-03' } }, source: manual, bookings: [flight('TP1', '2098-06-01T09:00', '2098-06-01T10:00')] });
    await prepare({ target: { tripId: trip.id, changes: { title: 'Porto and Braga', startDate: '2099-05-09', endDate: '2099-05-17', destinations: [{ city: 'Braga', countryCode: 'PT' }] } } });
    await prepare({ target: { tripId: trip.id, changes: { endDate: '2099-05-13' } } });
    await settle(await prepare({
      target: { tripId: trip.id, changes: { endDate: '2099-05-13', stops: [{ action: 'move_stop', stopId: market.id, toDayId: day('2099-05-13') }] } },
      bookings: [{ bookingId: other.id, startDatetime: '2099-05-13T10:00' }],
    }));

    // The itinerary
    await settle(await itinerary([
      { action: 'add_stop', dayId: day('2099-05-12'), stop: { title: 'Livraria Lello', type: 'explore', time: '10:00' } },
      { action: 'add_stop', dayId: day('2099-05-12'), stop: { title: 'Nowhere Hall', type: 'food' } },
      { action: 'update_stop', stopId: walk.id, fields: { time: '16:00', note: 'New note' } },
      { action: 'move_stop', stopId: market.id, toDayId: day('2099-05-10') },
      { action: 'order_day', dayId: day('2099-05-10'), order: [market.id] },
    ]));
    await settle(await itinerary([{ action: 'remove_stop', stopId: walk.id }]));
    await itinerary([{ action: 'add_stop', dayId: 'nope', stop: { title: 'X', type: 'food' } }]);
    const bookingStop = getDb().prepare('SELECT id FROM stops WHERE booking_id = ?').get(booked.id).id;
    await itinerary([{ action: 'update_stop', stopId: bookingStop, fields: { time: 'late' } }]);

    // Deleting
    const stale = await remove({ bookingId: booked.id });
    await remove({ bookingId: booked.id, deleteExpenseIds: ['nope'] });
    await remove({ bookingId: 'nope' });
    getDb().prepare("UPDATE bookings SET confirmation_ref = 'DEMO99' WHERE id = ?").run(booked.id);
    await run('apply_draft', { draftId: stale.draftId });
    await run('apply_draft', { draftId: stale.draftId });
    await run('get_apply_status', { draftId: stale.draftId });
    await run('request_upload_ticket', { bookingId: booked.id, mediaType: 'application/pdf', sizeBytes: 100, sha256: 'c'.repeat(64) });
    await run('request_upload_ticket', { bookingId: booked.id, mediaType: 'application/pdf', sizeBytes: 50_000_000, sha256: 'c'.repeat(64) });
    await settle(await remove({ bookingId: other.id }));
    await settle(await remove({ bookingIds: [booked.id, hotel.id], deleteExpenseIds: [expense.id] }));

    // Refusals
    await run('apply_draft', { draftId: 'nope' });
    await run('get_apply_status', {});
    await run('apply_draft', { draftId: 'x' }, await h.connectAs(h.owner.id, ['trips:read']));
    const late = await prepare({ target: { newTrip: { ...NEW_TRIP, title: 'Late' } } });
    getDb().prepare("UPDATE mcp_drafts SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(late.draftId);
    await run('apply_draft', { draftId: late.draftId });
    await run('get_apply_status', { draftId: late.draftId });

    // Nothing was left out: a new tool, or an issue that puts a value into its message, has to be driven here too.
    const { tools } = await h.client.listTools();
    expect(new Set(calls.map((call) => call.name))).toEqual(new Set(tools.map((tool) => tool.name)));
    const seen = new Set(calls.flatMap((call) => (call.data?.issues ?? []).map((issue) => issue.code)));
    for (const code of [
      'timezone_unknown', 'multi_leg_detected', 'details_not_shown', 'end_before_start', 'outside_trip_dates', 'no_day_for_date', 'duplicate_confirmation_ref',
      'probable_duplicate', 'related_field_kept', 'destination_still_in_days', 'dropped_stop_unanswered', 'no_changes', 'loss_warning', 'no_pin',
      'missing_required_field', 'new_trip_invalid', 'expense_not_linked', 'booking_linked', 'invalid_datetime', 'cost_not_accepted',
    ]) expect(seen, code).toContain(code);
    for (const status of ['applied', 'pending', 'stale', 'expired', 'invalid']) {
      expect(calls.some((call) => call.name === 'get_apply_status' && call.data.draftStatus === status), status).toBe(true);
    }
  });

  it('says a change as the new value, then the old, and what was kept', async () => {
    const { booked } = await seedBookings();
    const { summary } = await prepare({ bookings: [{ bookingId: booked.id, startDatetime: '2099-05-11T10:40' }] });
    expect(summary).toMatch(/^Changes flight "TP1337" for "Porto in May": departs 10:40 am \(was 9:00 am\)\. The arrival time was not given and stays 11:20 am\./);
  });

  it('says what becomes of a document, before and after (F-45-7)', async () => {
    const draft = (size, title) => prepare({ source: file(size), bookings: [flight(title, '2099-05-12T10:40', '2099-05-12T12:05', { confirmationRef: title })] });
    const kept = await draft(5000, 'TP1339');
    expect(kept.summary).toContain('The PDF will be attached to "TP1339".');
    expect((await draft(50_000_000, 'TP1400')).summary).toContain('The PDF will not be attached, because the file is larger than Trippy accepts.');
    await settle(kept);
    expect(calls.at(-3).sentence).toMatch(/^Added "TP1339", in the plan on Tue 12 May 2099\. Document pending: upload with curl -T /);
    expect((await prepare({ source: manual, bookings: [flight('TP1', '2099-05-12T10:40', null)] })).summary).not.toMatch(/attached/);
  });

  it('names what blocks an apply, and every booking a delete took', async () => {
    const { booked, hotel } = await seedBookings();
    const blocked = await prepare({ source: manual, bookings: [flight('TP9', '2099-05-12T10:40', null, { destination: null })] });
    await run('apply_draft', { draftId: blocked.draftId });
    expect(calls.at(-1).sentence).toBe('This cannot be applied: Destination is required for a flight.');
    const { draftId } = await remove({ bookingIds: [booked.id, hotel.id] });
    await run('apply_draft', { draftId });
    expect(calls.at(-1).sentence).toBe(
      'Deleted 2 bookings: flight "TP1337" (Mon 11 May 2099); hotel "Casa Demo" (Wed 13 May 2099). 2 stops came off the plan. 1 linked cost was kept.',
    );
  });
});

describe('every sentence builder (D-45-5)', () => {
  it('has words for every field a change can name', () => {
    const fields = [
      'title', 'confirmationRef', 'bookingSource', 'startDatetime', 'endDatetime', 'origin', 'destination', 'terminalOrStation', 'originTz', 'destinationTz',
      'showInItinerary', 'startDate', 'endDate', 'destinations', 'detailsJson.pickup', ...Object.keys(BOOKING_DETAILS).map((name) => `detailsJson.${name}`),
    ];
    for (const type of ['flight', 'train', 'bus', 'ferry', 'hotel', 'other', undefined]) {
      for (const field of fields) {
        for (const [from, to] of [['2099-05-11T09:00:00', '2099-05-12T10:40:00'], ['2099-05-11', null], [null, '2099-05-11T09:00']]) {
          const sentence = words.describeChange({ field, from, to }, { type });
          expectPlainWords(sentence, `${type} ${field}: ${sentence}`);
          if (!field.startsWith('detailsJson.')) expect(sentence, field).not.toMatch(/[a-z][A-Z]/);
        }
      }
    }
  });

  it('has a reason of its own for every code an upload can be refused with', () => {
    const source = readFileSync(new URL('../src/services/mcp/uploads.js', import.meta.url), 'utf8');
    // These answer the client's own PUT, never a tool call.
    const onlyOnPut = ['empty', 'sha256_mismatch', 'ticket_used'];
    const codes = [...new Set([...source.matchAll(/code: '([a-z0-9_]+)'/g)].map((match) => match[1]))].filter((code) => !onlyOnPut.includes(code));
    expect(codes.length).toBeGreaterThan(3);
    for (const code of codes) {
      expect(words.documentReason(code), code).not.toBe(words.documentReason('no such code'));
      expectPlainWords(words.documentReason(code), code);
    }
  });

  it('says why a closed draft cannot be applied, and never what to do next (D-29-4)', () => {
    for (const status of ['expired', 'stale', 'rejected', 'invalid']) {
      const sentence = words.describeClosedDraft({ status, statusReason: 'Destination is required for a flight.' });
      expectPlainWords(sentence, sentence);
      expect(sentence).not.toMatch(/please|again|you should|prepare the/i);
    }
  });

  it('writes no code, arrow or client name into any message in the source', () => {
    const dir = new URL('../src/services/mcp/', import.meta.url);
    const files = [...readdirSync(dir).map((name) => new URL(name, dir)), new URL('../src/services/itineraryOps.js', import.meta.url)];
    const messages = files.flatMap((url) => [...readFileSync(url, 'utf8').matchAll(/(?:message: |new Error\()(['`])((?:\\.|(?!\1).)*)\1/g)].map((match) => match[2]));
    expect(messages.length).toBeGreaterThan(60);
    for (const message of messages) expectPlainWords(message.replace(/\$\{[^}]*\}/g, 'X'), message);
  });
});

describe('what a client is told about the server and its tools (D-45-6, D-45-9)', () => {
  it('sends the instructions, inside the limit, naming no client', () => {
    expect(h.client.getInstructions()).toBe(INSTRUCTIONS);
    expect(INSTRUCTIONS.length).toBeLessThan(1_200);
    expect(INSTRUCTIONS).not.toMatch(CLIENT_NAMES);
    for (const fact of ['preview', 'apply_draft', '30 minutes', 'clock time printed', 'reservation', 'include', 'saved', 'costs', 'conditions']) expect(INSTRUCTIONS).toContain(fact);
  });

  it('marks which tools only read and which one can destroy, under short titles', async () => {
    const { tools } = await h.client.listTools();
    const hints = Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations]));
    const reads = { readOnlyHint: true };
    const previews = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };
    expect(hints).toEqual({
      list_trips: reads, get_trip: reads, search_places: reads, get_apply_status: reads,
      prepare_draft: previews, prepare_itinerary_draft: previews, prepare_delete: previews,
      apply_draft: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      request_upload_ticket: { readOnlyHint: false, destructiveHint: false },
    });
    for (const tool of tools) {
      expect(tool.title.length, tool.title).toBeLessThanOrEqual(35);
      expect(`${tool.title} ${tool.description} ${JSON.stringify(tool.inputSchema)}`, tool.name).not.toMatch(CLIENT_NAMES);
    }
  });
});
