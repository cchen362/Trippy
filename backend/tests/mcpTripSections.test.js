// Plan 45 W2: get_trip's opt-in sections (saved, costs, conditions) and add_stop's savedId.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn().mockResolvedValue({
    lat: null, lng: null, resolvedName: null, resolvedAddress: null, coordinateSystem: 'wgs84', coordinateSource: 'none',
    locationStatus: 'unresolved', confidence: 0, providerId: null, countryCode: null,
  }),
}));
vi.mock('../src/services/unsplash.js', () => ({ selectPhoto: vi.fn().mockResolvedValue(null), trackDownload: vi.fn() }));

import { daysHoldingPlace as frontendDaysHoldingPlace } from '../../frontend/src/utils/placeInTrip.js';
import { getDb } from '../src/db/database.js';
import * as authService from '../src/services/auth.js';
import { createBooking } from '../src/services/bookings.js';
import { inviteCollaborator, removeCollaborator } from '../src/services/collaboration.js';
import { getOrCreateDestination, insertPlaces } from '../src/db/discoveryCatalogue.js';
import { listSavedPlaces, savePastedPlaces, savePlace } from '../src/services/savedPlaces.js';
import { createExpense, listExpenses } from '../src/services/expenses.js';
import { listTripFacts } from '../src/services/documentFacts.js';
import { resolvePlace } from '../src/services/placeResolver.js';
import { getTripDetail } from '../src/services/trips.js';
import { judgeOperations, COPILOT_RULES } from '../src/services/itineraryOps.js';
import { daysHoldingPlace } from '../src/utils/placeInTrip.js';
import { startHarness, addStop, dayId, stopsOn } from './helpers/mcpHarness.js';

let h;
let trip;
let sam;
let samClient;

beforeEach(async () => {
  resolvePlace.mockClear();
  h = await startHarness();
  const { value: code } = getDb().prepare("SELECT value FROM settings WHERE key='invite_code'").get();
  sam = authService.register('mcp-sam', 'password123', 'Sam', code).user;
  trip = h.makeTrip();
  inviteCollaborator(h.owner.id, trip.id, 'mcp-sam');
  samClient = await h.connectAs(sam.id);
});
afterEach(() => h.stop());

const section = async (name, client = h.client) => {
  const result = await client.callTool({ name: 'get_trip', arguments: { tripId: trip.id, include: [name] } });
  expect(JSON.parse(result.content[1].text)).toEqual(result.structuredContent);
  return { value: result.structuredContent[name], text: result.content[0].text };
};

function seedPlace(name, { cityKey = 'porto', countryCode = 'PT', displayName = 'Porto', ...extra } = {}) {
  const destination = getOrCreateDestination(getDb(), { cityKey, countryCode, displayName });
  return insertPlaces(getDb(), destination.id, [{
    category: 'culture', name, description: `About ${name}`, whyItFits: 'Go early', estimatedDuration: '2h', openingHours: '10-18', photoQuery: 'tiles', ...extra,
  }], 0)[0].id;
}
// Each save is a minute after the last, so the order never rests on two equal timestamps.
let clock = 0;
const save = (user, placeId) => {
  const { entry } = savePlace(trip.id, user.id, placeId);
  getDb().prepare('UPDATE saved_places SET created_at = ? WHERE user_id = ? AND normalized_name = ?')
    .run(new Date(Date.UTC(2099, 0, 1, 0, clock += 1)).toISOString(), user.id, entry.key.split('|')[2]);
};
const dropRow = (placeId) => getDb().prepare('DELETE FROM discovery_places WHERE id = ?').run(placeId);
const saveIdOf = (user, name) => getDb().prepare('SELECT id FROM saved_places WHERE user_id = ? AND name = ?').get(user.id, name).id;

describe('a get_trip that does not ask', () => {
  it('holds none of the three sections, in either block', async () => {
    save(h.owner, seedPlace('MARK_SAVE'));
    const booking = await createBooking(h.owner.id, trip.id, { type: 'hotel', title: 'Invented Hotel', destination: 'Porto', showInItinerary: false, startDatetime: '2099-05-10T15:00' });
    await createExpense(h.owner.id, trip.id, { title: 'MARK_COST', category: 'food', amount: 9000, currency: 'EUR', expenseDate: '2099-05-10' });
    seedFacts(booking.id);

    for (const include of [undefined, null, [], ['days'], ['bookings'], ['stops'], ['days', 'bookings', 'stops']]) {
      const result = await h.call('get_trip', { tripId: trip.id, ...(include === undefined ? {} : { include }) });
      for (const key of ['saved', 'costs', 'conditions']) expect(result.structuredContent).not.toHaveProperty(key);
      expect(JSON.stringify(result)).not.toMatch(/MARK_|savedId|readsPending|yourTotals/);
      expect(result.content[0].text).not.toMatch(/saved place|cost|condition/i);
    }
    expect(JSON.stringify(getTripDetail(trip.id, h.owner.id))).not.toMatch(/MARK_SAVE|MARK_QUOTE/);
  });

  it('refuses the sections to a token without trips:read, and the trip to a stranger', async () => {
    const include = ['saved', 'costs', 'conditions'];
    const noScope = await h.connectAs(h.owner.id, ['trips:write']);
    expect((await noScope.callTool({ name: 'get_trip', arguments: { tripId: trip.id, include } })).structuredContent.error).toBe('insufficient_scope');
    removeCollaborator(h.owner.id, trip.id, sam.id);
    expect((await samClient.callTool({ name: 'get_trip', arguments: { tripId: trip.id, include } })).structuredContent).toEqual({ error: 'not_found' });
  });
});

describe('saved (D-45-3)', () => {
  it('lists what the app lists, with one id to cite per place and the dates that hold it', async () => {
    const shared = seedPlace('Serralves Museum');
    const samOnly = seedPlace('Clérigos Tower');
    save(sam, shared);
    save(h.owner, shared);
    save(sam, samOnly);
    save(h.owner, seedPlace('Belém Tower', { cityKey: 'lisbon', displayName: 'Lisbon' }));
    addStop(trip.id, '2099-05-11', 'clérigos tower!');
    addStop(trip.id, '2099-05-13', 'Clérigos Tower');

    const mine = await section('saved');
    expect(mine.value.map((p) => p.name)).toEqual(listSavedPlaces(trip.id, h.owner.id).map((e) => e.place.name));
    expect(mine.value[0]).toEqual({
      savedId: saveIdOf(h.owner, 'Serralves Museum'), name: 'Serralves Museum', localName: null, city: 'Porto', countryCode: 'PT',
      category: 'culture', description: 'About Serralves Museum', whyGo: 'Go early', estimatedDuration: '2h', openingHours: '10-18',
      listed: true, savedBy: [{ name: 'Sam', isYou: false }, { name: 'MCP Owner', isYou: true }], inPlan: [],
    });
    expect(mine.value[1]).toMatchObject({ savedId: saveIdOf(sam, 'Clérigos Tower'), inPlan: ['2099-05-11', '2099-05-13'] });
    expect(mine.text).toContain('2 saved places, 1 in the plan.');

    const theirs = (await section('saved', samClient)).value;
    expect(theirs.map((p) => p.name)).toEqual(['Serralves Museum', 'Clérigos Tower']);
    expect(theirs[0].savedId).toBe(saveIdOf(sam, 'Serralves Museum'));
    expect(theirs[0].savedBy).toEqual([{ name: 'Sam', isYou: true }, { name: 'MCP Owner', isYou: false }]);
  });

  it('leaves the app\'s wire alone: a companion\'s save carries no id there', () => {
    save(sam, seedPlace('Clérigos Tower'));
    const [entry] = listSavedPlaces(trip.id, h.owner.id);
    expect(entry).not.toHaveProperty('savedId');
    expect(entry.savedBy[0]).not.toHaveProperty('savedId');
  });

  it('keeps a place whose catalogue row is gone, and says when it is no longer listed', async () => {
    const gone = seedPlace('Casa Invented');
    const reported = seedPlace('Reported Place');
    save(sam, gone);
    save(sam, reported);
    dropRow(gone);
    getDb().prepare("UPDATE discovery_places SET status = 'suppressed' WHERE id = ?").run(reported);
    const { value } = await section('saved');
    expect(Object.fromEntries(value.map((p) => [p.name, p.listed]))).toEqual({ 'Casa Invented': true, 'Reported Place': false });
  });

  it('uses the same rule for "in the plan" as the app', () => {
    const days = [
      { date: 'a', stops: [{ title: 'Clérigos Tower' }, { title: '故宫博物院' }, null] },
      { date: 'b', stops: [{ title: 'Peneda National Park' }, { title: 'Old Town' }] },
      { date: 'c' }, null,
    ];
    for (const name of ['clérigos  tower', '故宫博物院', '北京烤鸭', 'Peneda', 'Old Town', 'City Centre', '', null]) {
      expect(daysHoldingPlace(days, name)).toEqual(frontendDaysHoldingPlace(days, name));
    }
    expect(daysHoldingPlace(days, 'Peneda').map((d) => d.date)).toEqual(['b']);
  });
});

describe('costs (D-45-4)', () => {
  const spend = (user, input) => createExpense(user.id, trip.id, { category: 'food', currency: 'EUR', expenseDate: '2099-05-11', ...input });

  it('gives every cost as text, and totals of what the caller paid', async () => {
    getDb().prepare("UPDATE trips SET summary_currency = 'EUR' WHERE id = ?").run(trip.id);
    await spend(h.owner, { title: 'Port tasting', amount: 9000, owed: [{ name: 'Sam', amount: 3000 }, { name: 'Kit', amount: 3000, settled: true }] });
    await spend(sam, { title: 'Dinner', amount: 6450, expenseDate: '2099-05-12' });

    const { value, text } = await section('costs');
    expect(value.summaryCurrency).toBe('EUR');
    expect(value.yourTotals).toEqual({ spent: 'EUR 90.00', awaitingRepayment: 'EUR 30.00', netShare: 'EUR 30.00', notConverted: [] });
    expect(value.expenses.map((e) => e.title)).toEqual(['Dinner', 'Port tasting']);
    expect(value.expenses[1]).toMatchObject({
      date: '2099-05-11', category: 'food', amount: 'EUR 90.00', amountMinor: 9000, currency: 'EUR', converted: 'EUR 90.00',
      paidBy: { name: 'MCP Owner', isYou: true }, bookingId: null,
      owed: [{ name: 'Sam', amount: 'EUR 30.00', amountMinor: 3000, settled: false }, { name: 'Kit', amount: 'EUR 30.00', amountMinor: 3000, settled: true }],
    });
    expect(text).toContain('2 costs; you paid EUR 90.00, of which EUR 30.00 is awaiting repayment.');

    const theirs = (await section('costs', samClient)).value;
    expect(theirs.yourTotals.spent).toBe('EUR 64.50');
    expect(theirs.expenses.map((e) => e.paidBy.isYou)).toEqual([true, false]);
    const app = await listExpenses(sam.id, trip.id);
    expect(theirs.expenses.map((e) => [e.id, e.amountMinor])).toEqual(app.expenses.map((e) => [e.id, e.amount]));
  });

  it('states no total in a currency the trip has not chosen, and shows a currency without cents as it is', async () => {
    await spend(h.owner, { title: 'Ramen', amount: 9000, currency: 'JPY' });
    const { value, text } = await section('costs');
    expect(value.yourTotals).toEqual({ spent: null, awaitingRepayment: null, netShare: null, notConverted: ['JPY 9,000'] });
    expect(value.expenses[0]).toMatchObject({ amount: 'JPY 9,000', converted: null });
    expect(text).toContain('1 cost; you paid JPY 9,000 with no conversion, so no total counts it.');
  });
});

function seedFacts(bookingId) {
  const db = getDb();
  const attachmentId = db.prepare(`
    INSERT INTO booking_attachments (booking_id, media_type, filename, size_bytes, content, content_hash, source)
    VALUES (?, 'application/pdf', 'MARK_FILE.pdf', 1, ?, 'h', 'manual') RETURNING id
  `).get(bookingId, Buffer.from('x')).id;
  const readId = db.prepare(`
    INSERT INTO document_fact_reads (trip_id, booking_id, attachment_id, content_hash, model, prompt_version, status, fact_count, verified_count)
    VALUES (?, ?, ?, 'h', 'claude-haiku-5-5', '37.2', 'complete', 1, 1) RETURNING id
  `).get(trip.id, bookingId, attachmentId).id;
  db.prepare(`
    INSERT INTO document_facts (read_id, trip_id, booking_id, attachment_id, kind, label, value, quote, page, verified_page, quote_verified, value_at, tz_source, confidence, position)
    VALUES (?, ?, ?, ?, 'deadline', 'Free cancellation', 'Until 8 May, 18:00', 'MARK_QUOTE', 1, 1, 1, '2099-05-08T18:00', 'none', 'high', 0)
  `).run(readId, trip.id, bookingId, attachmentId);
}

describe('conditions (D-45-7)', () => {
  it('serves the stored facts as the app does, with no document name or address', async () => {
    const booking = await createBooking(h.owner.id, trip.id, { type: 'hotel', title: 'Invented Hotel', destination: 'Porto', showInItinerary: false, startDatetime: '2099-05-10T15:00', destinationTz: 'Europe/Lisbon' });
    seedFacts(booking.id);
    const { value, text } = await section('conditions');
    const [app] = listTripFacts(trip.id, { days: getTripDetail(trip.id, h.owner.id).days }).bookings;
    expect(value).toEqual({
      bookings: [{
        bookingId: booking.id,
        facts: [{
          kind: 'deadline', label: 'Free cancellation', text: 'Until 8 May, 18:00', at: '2099-05-08T18:00', tz: app.facts[0].tz, tzSource: 'booking',
          appliesFrom: null, appliesTo: null, quote: 'MARK_QUOTE', verified: true,
        }],
      }],
      readsPending: 0,
      readsHeld: 0,
    });
    expect(value.bookings[0].facts[0].tz).toBe('Europe/Lisbon');
    expect(JSON.stringify(value)).not.toMatch(/MARK_FILE|\/api\//);
    expect(text).toContain('1 condition on 1 booking.');
    expect((await section('conditions', samClient)).value).toEqual(value);
  });

  it('starts no read of a document nobody has read', async () => {
    const booking = await createBooking(h.owner.id, trip.id, { type: 'hotel', title: 'Invented Hotel', destination: 'Porto', showInItinerary: false, startDatetime: '2099-05-10T15:00' });
    getDb().prepare(`
      INSERT INTO booking_attachments (booking_id, media_type, filename, size_bytes, content, content_hash, source) VALUES (?, 'application/pdf', 'a.pdf', 1, ?, 'z', 'manual')
    `).run(booking.id, Buffer.from('x'));
    const { value, text } = await section('conditions');
    expect(value).toEqual({ bookings: [], readsPending: 0, readsHeld: 0 });
    expect(text).toContain('No conditions.');
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM document_fact_reads').get().n).toBe(0);
  });
});

describe('add_stop with a savedId', () => {
  let keys = 0;
  const prepareAdd = async (op, client = h.client) => (await client.callTool({
    name: 'prepare_itinerary_draft',
    arguments: { idempotencyKey: `saved-${keys += 1}`, tripId: trip.id, operations: [{ action: 'add_stop', dayId: dayId(trip.id, '2099-05-11'), ...op }] },
  })).structuredContent;
  const stop = (title) => ({ title, type: 'explore' });
  const codes = (preview) => preview.issues.map((i) => i.code);

  it('adds a place only a companion saved, with the place\'s own pin, and it then reads as planned', async () => {
    const placeId = seedPlace('Serralves Museum');
    getDb().prepare("UPDATE discovery_places SET provenance = 'verified', lat = 41.1597, lng = -8.6598, provider_place_id = 'osm:1' WHERE id = ?").run(placeId);
    save(sam, placeId);
    const { savedId } = (await section('saved')).value[0];
    const preview = await prepareAdd({ savedId, stop: stop('Serralves Museum') });
    expect(preview.pins[0]).toMatchObject({ pin: 'pinned', lookup: 'catalogue' });
    expect((await h.apply(preview.draftId)).structuredContent.status).toBe('applied');
    expect(stopsOn(trip.id, '2099-05-11')[0]).toMatchObject({ title: 'Serralves Museum', lat: 41.1597, lng: -8.6598, duration: '2h', provider_id: 'osm:1' });
    expect((await section('saved')).value[0].inPlan).toEqual(['2099-05-11']);
    expect(resolvePlace).not.toHaveBeenCalled();
  });

  it('adds a place whose catalogue row is gone from the save\'s own copy, and names the place it looked up', async () => {
    const placeId = seedPlace('Casa Invented');
    save(sam, placeId);
    dropRow(placeId);
    const preview = await prepareAdd({ savedId: saveIdOf(sam, 'Casa Invented'), stop: stop('Lunch in the old streets') });
    expect(preview.applyAllowed).toBe(true);
    expect(preview.issues[0].message).toContain('the lookup for "Casa Invented" found no matching place');
    await h.apply(preview.draftId);
    expect(stopsOn(trip.id, '2099-05-11')[0]).toMatchObject({ title: 'Lunch in the old streets', lat: null, duration: '2h' });
  });

  it('lists a place Discovery never listed (D-47-3, Plan 47) and adds it, searched by one name with the other behind it', async () => {
    savePastedPlaces(trip.id, h.owner.id, [
      { name: 'Taikoo Example', localName: '太古里', description: '', category: 'food', photoQuery: 'lane at night', city: 'Porto', countryCode: 'PT' },
    ]);
    const [listed] = (await section('saved')).value;
    expect(listed).toMatchObject({
      name: 'Taikoo Example', localName: '太古里', city: 'Porto', countryCode: 'PT', category: 'food', description: null, whyGo: null,
      listed: true, savedBy: [{ name: 'MCP Owner', isYou: true }], inPlan: [],
    });
    const preview = await prepareAdd({ savedId: listed.savedId, stop: stop('Taikoo Example') });
    expect(preview.applyAllowed).toBe(true);
    expect(resolvePlace).toHaveBeenCalledWith(expect.objectContaining({ queryText: 'Taikoo Example', aliases: expect.arrayContaining(['太古里']), city: 'Porto', country: 'PT' }));
    expect((await h.apply(preview.draftId)).structuredContent.status).toBe('applied');
    expect((await section('saved')).value[0].inPlan).toEqual(['2099-05-11']);
  });

  it('refuses a save this trip does not hold, the same way for a stranger\'s as for no save at all', async () => {
    const placeId = seedPlace('Clérigos Tower');
    save(sam, placeId);
    const savedId = saveIdOf(sam, 'Clérigos Tower');
    const prepared = await prepareAdd({ savedId, stop: stop('Clérigos Tower') });
    removeCollaborator(h.owner.id, trip.id, sam.id);
    const strangers = await prepareAdd({ savedId, stop: stop('Clérigos Tower') });
    const nothing = await prepareAdd({ savedId: 'no-such-save', stop: stop('Clérigos Tower') });
    expect(codes(strangers)).toEqual(['saved_place_unknown']);
    expect(strangers.issues[0].message).toBe(nothing.issues[0].message);
    expect(strangers.applyAllowed).toBe(false);
    // The draft made while Sam was on the trip is refused too, and writes nothing.
    expect((await h.apply(prepared.draftId)).structuredContent.error).toBe('apply_refused');
    expect(stopsOn(trip.id, '2099-05-11')).toEqual([]);
  });

  it('refuses a save for a city the trip does not hold', async () => {
    save(h.owner, seedPlace('Belém Tower', { cityKey: 'lisbon', displayName: 'Lisbon' }));
    const preview = await prepareAdd({ savedId: saveIdOf(h.owner, 'Belém Tower'), stop: stop('Belém Tower') });
    expect(codes(preview)).toEqual(['saved_place_out_of_scope']);
    expect(preview.issues[0].message).toContain('Lisbon');
  });

  it('refuses a savedId beside a placeId or a field the place supplies, and reads null as absent', async () => {
    const placeId = seedPlace('Clérigos Tower');
    save(h.owner, placeId);
    const savedId = saveIdOf(h.owner, 'Clérigos Tower');
    expect(codes(await prepareAdd({ savedId, placeId, stop: stop('Clérigos Tower') }))).toEqual(['place_id_conflicts_with_saved_id']);
    const fields = await prepareAdd({ savedId, stop: { ...stop('Clérigos Tower'), locationQuery: 'Somewhere', lat: 1, lng: 2, photoQuery: 'x' } });
    expect(codes(fields)).toEqual(Array(4).fill('saved_id_conflicts_with_stop_field'));
    expect((await prepareAdd({ savedId, placeId: null, stop: stop('Clérigos Tower') })).applyAllowed).toBe(true);
    expect((await prepareAdd({ savedId: null, placeId, stop: stop('Clérigos Tower') })).applyAllowed).toBe(true);
    expect(codes(await prepareAdd({ savedId: '', stop: stop('Clérigos Tower') }))).toEqual(['invalid_saved_id']);
  });

  it('stays unknown to the co-pilot', () => {
    save(h.owner, seedPlace('Clérigos Tower'));
    const { validation } = judgeOperations([{
      action: 'add_stop', dayId: dayId(trip.id, '2099-05-11'), savedId: saveIdOf(h.owner, 'Clérigos Tower'), stop: stop('Clérigos Tower'),
    }], trip.id, COPILOT_RULES);
    expect(validation.issues.map((i) => i.code)).toEqual(['unexpected_field']);
  });
});
