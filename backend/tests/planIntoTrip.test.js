import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import express from 'express';
import cookieParser from 'cookie-parser';

// An import into a trip that already holds things (Plan 47 W5), through its real routes. Only the providers are stubbed: the
// model, the place resolver and Unsplash. Every trip and plan here is invented.
const sdk = vi.hoisted(() => ({ stream: vi.fn(), create: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({ default: vi.fn(() => ({ messages: { stream: sdk.stream, create: sdk.create } })) }));
vi.mock('../src/services/placeResolver.js', () => ({ resolvePlace: vi.fn() }));
vi.mock('../src/services/unsplash.js', () => ({ selectPhoto: vi.fn(), trackDownload: vi.fn() }));

const { initDb, getDb } = await import('../src/db/database.js');
const { runMigrations } = await import('../src/db/migrations.js');
const authService = await import('../src/services/auth.js');
const { createTrip, getTripDetail, writeDayCityOverride } = await import('../src/services/trips.js');
const { writeBookingRow } = await import('../src/services/bookings.js');
const { savePastedPlaces } = await import('../src/services/savedPlaces.js');
const { kickDocumentReads } = await import('../src/services/documentFacts.js');
const { resolvePlace } = await import('../src/services/placeResolver.js');
const { selectPhoto } = await import('../src/services/unsplash.js');
const { default: importRoutes } = await import('../src/routes/imports.js');
const { errorHandler } = await import('../src/middleware/errorHandler.js');
const {
  NO_NIGHT, lisbonHalves, planBooking, planDay, planNight, planPlace, planStream,
} = await import('./helpers/planReply.js');
const { extractionReply } = await import('./helpers/extractionReply.js');

let server;
let baseUrl;
let tmpDir;
let user;
let tripId;

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use(cookieParser());
  app.use('/api', importRoutes);
  app.use(errorHandler);
  server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const addStop = (date, title, time = null, photo = null) => getDb().prepare(`
  INSERT INTO stops (day_id, title, type, time, note, sort_order, unsplash_photo_id)
  VALUES ((SELECT id FROM days WHERE trip_id = ? AND date = ?), ?, 'explore', ?, 'mine', (SELECT COUNT(*) + 1 FROM stops), ?) RETURNING id
`).get(tripId, date, title, time, photo).id;

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-into-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  user = authService.setup('plan-user', 'password123', 'Plan User').user;
  signIn('token-1', user.id);
  for (const method of ['log', 'warn', 'error']) vi.spyOn(console, method).mockImplementation(() => {});

  // Nine days in Lisbon, with a hotel for the first three nights, a day set to Sintra by hand, and stops on three days.
  tripId = createTrip(user.id, {
    title: 'Portugal', startDate: '2099-05-10', endDate: '2099-05-18', destinations: [{ city: 'Lisbon', countryCode: 'PT' }],
  }, { prewarmDiscovery: false }).trip.id;
  writeBookingRow(tripId, {
    type: 'hotel', title: 'Hotel Avenida Example', confirmationRef: 'DEMO90', startDatetime: '2099-05-10T15:00:00', endDatetime: '2099-05-13T11:00:00',
    detailsJson: { city: 'Lisbon', countryCode: 'PT' },
  });
  writeDayCityOverride(tripId, '2099-05-15', { city: 'Sintra', countryCode: 'PT' });
  addStop('2099-05-12', 'Breakfast Example', '09:00');
  addStop('2099-05-12', 'My own walk');
  addStop('2099-05-12', 'Concert Example', '21:30');
  addStop('2099-05-17', 'Lunch Example', '13:00', 'photo-1');

  sdk.stream.mockReset().mockImplementation(planStream(lisbonHalves()));
  sdk.create.mockReset().mockResolvedValue(extractionReply({ isTravelRelated: true, bookings: [] }));
  kickDocumentReads.mockClear();
  resolvePlace.mockReset().mockImplementation(async ({ queryText, country }) => ({
    lat: 38.7, lng: -9.1, resolvedName: queryText, resolvedAddress: 'An address', coordinateSystem: 'wgs84', coordinateSource: 'nominatim',
    locationStatus: 'resolved', confidence: 0.9, providerId: `osm:${queryText}`, countryCode: country,
  }));
  let photo = 1;
  selectPhoto.mockReset().mockImplementation(async () => { photo += 1; return { url: `https://images.example/${photo}.jpg`, id: `photo-${photo}`, photographer: 'A' }; });
});

afterEach(() => {
  vi.restoreAllMocks();
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

function signIn(token, userId) {
  getDb().prepare("INSERT INTO auth_sessions (id, user_id, token, expires_at) VALUES (?, ?, ?, datetime('now', '+1 day'))").run(token, userId, token);
}

async function post(path, body, { token = 'token-1', signal } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json', Cookie: `auth_token=${token}` }, body: JSON.stringify(body),
  });
  const text = await response.text();
  const isJson = response.headers.get('content-type')?.includes('application/json');
  const events = text.split('\n\n').filter((f) => f.startsWith('data: ')).map((f) => JSON.parse(f.slice(6)));
  return { status: response.status, json: isJson ? JSON.parse(text) : null, events, last: events.at(-1) };
}

const upload = (extra = {}, options) => post('/api/import/plans', { tripId, inputs: [{ kind: 'text', content: 'An invented plan' }], ...extra }, options);
const add = (id, body, options) => post(`/api/import/plans/${id}/add`, body, options);

// Reads `halves` and returns the upload's id with the body the review sends when nothing in it is touched.
async function pasted(halves = lisbonHalves(), { startDate, options } = {}) {
  sdk.stream.mockImplementation(planStream(halves));
  const { last } = await upload({}, options);
  expect(last.type).toBe('done');
  const { plan, bookings } = last.extraction;
  return {
    id: last.artifact.id,
    trip: last.trip,
    extraction: last.extraction,
    body: {
      basis: last.trip.basis, startDate: startDate ?? (plan.trip?.startDate || null), dates: null, destinations: plan.trip?.destinations ?? [],
      bookings, days: plan.days, undated: plan.undated,
    },
  };
}

const TABLES = ['trips', 'days', 'bookings', 'stops', 'trip_scopes', 'saved_places', 'import_artifacts'];
const everything = () => JSON.stringify(TABLES.map((table) => getDb().prepare(`SELECT * FROM ${table} ORDER BY id`).all()));
const detail = () => getTripDetail(tripId, user.id);
const dayOn = (date) => detail().days.find((d) => d.date === date);
const titles = (date) => dayOn(date).stops.map((s) => s.title);
const towns = () => Object.fromEntries(detail().days.map((d) => [d.date.slice(8), d.resolvedCity]));

// A plan of days alone: [[day, night, [place, …]], …].
function daysOnly(days, bookings = [], { startDate = '2099-05-13' } = {}) {
  const halves = lisbonHalves();
  Object.assign(halves.bookings.result.trip, { startDate, endDate: '', dayCount: '' });
  halves.bookings.result.bookings = bookings;
  halves.places.result.days = days.map(([day, night, places]) => planDay(day, night, places));
  return halves;
}

describe('reading for a trip', () => {
  it('answers with what the review relies on, and stores the upload with the trip', async () => {
    const { trip, extraction } = await pasted();
    expect(trip).toMatchObject({ tripId, startDate: '2099-05-10', endDate: '2099-05-18', savedNames: [], savedElsewhere: [], basis: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(trip.days[2]).toEqual({
      date: '2099-05-12', city: 'Lisbon', countryCode: 'PT', source: 'hotel', hotel: 'Hotel Avenida Example',
      stops: [{ id: expect.any(String), title: 'Breakfast Example', time: '09:00' }, { id: expect.any(String), title: 'My own walk', time: null }, { id: expect.any(String), title: 'Concert Example', time: '21:30' }],
    });
    expect(trip.days[5]).toMatchObject({ city: 'Sintra', source: 'override', hotel: null });
    expect(trip.bookings).toEqual([expect.objectContaining({ title: 'Hotel Avenida Example', confirmationRef: 'DEMO90' })]);
    expect(extraction.plan.readFor).toEqual({ tripId, startDate: '2099-05-10', endDate: '2099-05-18', destinations: [{ city: 'Lisbon', countryCode: 'PT' }, { city: 'Sintra', countryCode: 'PT' }] });
    expect(getDb().prepare('SELECT trip_id FROM import_artifacts').pluck().get()).toBe(tripId);
  });

  it('changes nothing in the trip, however the review ends', async () => {
    const before = JSON.parse(everything()).slice(0, 6);
    const { id, body } = await pasted();
    await post(`/api/import/plans/${id}/pins`, { trip: { destinations: body.destinations }, bookings: body.bookings, days: body.days });
    expect(JSON.parse(everything()).slice(0, 6)).toEqual(before);
  });

  it('gives bookings alone as Import reads them, without a trip or a day', async () => {
    const halves = lisbonHalves();
    halves.bookings.result.bookings = halves.bookings.result.bookings.slice(0, 1);
    halves.places.result.days = [];
    sdk.create.mockResolvedValue(extractionReply({
      isTravelRelated: true, summary: 'One flight.', bookings: [{ type: 'flight', title: 'TP1359', startDatetime: '2099-05-12T08:20', details: { seat: '14A' }, confidence: { overall: 'high', fields: { origin: 'low' } } }],
    }));
    const { extraction } = await pasted(halves);
    expect(extraction).toMatchObject({ summary: 'One flight.', plan: { kind: 'bookings', trip: null, days: [], undated: [] } });
    expect(extraction.bookings[0]).toMatchObject({ detailsJson: { carrierCode: 'TP', flightNumber: '1359', seat: '14A' }, confidence: { fields: { origin: 'low' } }, plan: { startDay: null, assumed: false } });
  });

  it('uses a stored reading again only for the same trip with the same dates and towns, never for New Trip', async () => {
    const { id } = await pasted();
    expect((await upload()).last).toMatchObject({ cached: true, artifact: { id } });
    expect((await upload({ tripId: null })).last.cached).toBe(false);
    addStop('2099-05-11', 'Another stop');
    expect((await upload()).last.cached).toBe(true);
    writeDayCityOverride(tripId, '2099-05-16', { city: 'Porto', countryCode: 'PT' });
    expect((await upload()).last.cached).toBe(false);
  });

  it('is only for someone on the trip', async () => {
    const other = getDb().prepare("INSERT INTO users (username, password_hash, display_name) VALUES ('other', 'x', 'Other') RETURNING id").get();
    signIn('token-2', other.id);
    expect((await upload({}, { token: 'token-2' })).status).toBeGreaterThanOrEqual(403);
    expect(sdk.stream).not.toHaveBeenCalled();
  });
});

describe('adding a plan', () => {
  it('puts places, bookings and saves in, and changes no row that was there but its order', async () => {
    const { id, body } = await pasted();
    const rows = (table) => new Map(getDb().prepare(`SELECT * FROM ${table}`).all().map((row) => [row.id, row]));
    const before = Object.fromEntries(['trips', 'days', 'bookings', 'stops'].map((table) => [table, rows(table)]));
    sdk.create.mockClear();
    sdk.stream.mockClear();

    const { events, last } = await add(id, body);
    expect(last).toMatchObject({ type: 'done', tripId, alreadySaved: false, firstDate: '2099-05-12' });
    expect(events.filter((e) => e.type === 'progress').at(-1)).toEqual({ type: 'progress', done: 9, total: 9 });
    expect(sdk.create).not.toHaveBeenCalled();
    expect(sdk.stream).not.toHaveBeenCalled();

    expect(titles('2099-05-12')).toEqual(['TP 1359', 'Miradouro Example', 'Breakfast Example', 'My own walk', 'Hotel Example', 'Dinner at Casa Example', 'Concert Example']);
    expect(titles('2099-05-14')).toEqual(['Museum Example', 'Train to Porto', 'Bridge Example']);
    expect(last.saved).toEqual([expect.objectContaining({ cityName: 'Lisbon', inTrip: true })]);

    for (const [table, held] of Object.entries(before)) {
      const after = rows(table);
      for (const [rowId, row] of held) {
        const { sort_order: _was, updated_at: _wasAt, ...was } = row;
        const { sort_order: _is, updated_at: _isAt, ...is } = after.get(rowId);
        expect(is).toEqual(was);
      }
    }
    expect(getDb().prepare('SELECT COUNT(*) FROM trip_scopes').pluck().get()).toBe(1);
    const photos = getDb().prepare('SELECT unsplash_photo_id FROM stops WHERE unsplash_photo_id IS NOT NULL').pluck().all();
    expect(new Set(photos).size).toBe(photos.length);
    expect(kickDocumentReads).toHaveBeenCalledTimes(1);
  });

  it('puts the places of an arrival day after the flight the trip has (D-47-33)', async () => {
    const flight = writeBookingRow(tripId, { type: 'flight', title: 'TP 1359', startDatetime: '2099-05-14T07:20:00', endDatetime: '2099-05-14T09:40:00', origin: 'ZRH - Zurich', destination: 'LIS - Lisbon', detailsJson: {} });
    getDb().prepare("INSERT INTO stops (day_id, booking_id, title, type, time, sort_order) VALUES ((SELECT id FROM days WHERE trip_id = ? AND date = '2099-05-14'), ?, 'TP 1359', 'transit', '07:20', 1)").run(tripId, flight.id);
    const { id, body, trip } = await pasted(daysOnly([[2, planNight('Lisbon'), [planPlace('Square Example'), planPlace('Castle Example')]]]));
    expect(trip.days.find((d) => d.date === '2099-05-14').stops).toEqual([expect.objectContaining({ from: 'Zurich', to: 'Lisbon' })]);
    await add(id, body);
    expect(titles('2099-05-14')).toEqual(['TP 1359', 'Square Example', 'Castle Example']);
  });

  it('leaves out what the trip holds, unless the person adds it anyway (D-47-30)', async () => {
    const halves = daysOnly([
      [1, planNight('Lisbon'), [planPlace('Breakfast Example', { time: '08:00' }), planPlace('Tower Example')]],
      [2, planNight('Lisbon'), [planPlace('Lunch Example')]],
      ['', NO_NIGHT, [planPlace('Concert Example'), planPlace('LX Example'), planPlace('New Example')]],
    ], [planBooking({ title: 'Hotel Avenida Example', lodgingName: 'x', confirmationRef: 'DEMO90', startDatetime: '2099-05-10T15:00', endDatetime: '2099-05-13T11:00' })], { startDate: '2099-05-12' });
    savePastedPlaces(tripId, user.id, [{ name: 'LX Example', localName: null, description: '', category: 'culture', photoQuery: '', city: 'Lisbon', countryCode: 'PT' }]);
    const { id, body } = await pasted(halves);
    const { last } = await add(id, body);
    expect(last.bookings).toEqual([]);
    expect(last.stops).toHaveLength(1);
    expect(last.saved).toHaveLength(1);
    // Tower follows the trip's own breakfast, which the plan names before it.
    expect(titles('2099-05-12')).toEqual(['Breakfast Example', 'My own walk', 'Tower Example', 'Concert Example']);

    const again = await pasted(halves);
    again.body.days[1].places[0].addAnyway = true;
    again.body.bookings[0].addAnyway = true;
    const anyway = (await add(again.id, again.body)).last;
    expect(anyway.stops).toHaveLength(1);
    expect(anyway.bookings).toHaveLength(1);
    expect(titles('2099-05-13')).toEqual(['Lunch Example']);
    expect(titles('2099-05-17')).toEqual(['Lunch Example']);
  });

  it('adds the return leg of a ticket the trip has one leg of (F-47-53), by itself, on one day', async () => {
    writeBookingRow(tripId, { type: 'train', title: 'Out', confirmationRef: 'DEMO05', startDatetime: '2099-05-12T09:15:00', origin: 'Lisbon', destination: 'Sintra', detailsJson: {} });
    const leg = (title, origin, destination, time) => ({ type: 'train', title, confirmationRef: 'DEMO05', startDatetime: `2099-05-12T${time}`, origin, destination, confidence: { overall: 'high' } });
    sdk.create.mockResolvedValue(extractionReply({ isTravelRelated: true, bookings: [leg('Out', 'Lisbon', 'Sintra', '09:15'), leg('Back', 'Sintra', 'Lisbon', '18:34')] }));
    const halves = lisbonHalves();
    halves.bookings.result = { kind: 'travel_no_plan' };
    halves.places.result = { kind: 'travel_no_plan' };
    const { id, body } = await pasted(halves);
    const { last } = await add(id, body);
    expect(last.bookings).toHaveLength(1);
    expect(titles('2099-05-12')).toEqual(['Breakfast Example', 'My own walk', 'Back', 'Concert Example']);
  });

  it('moves with day 1, but leaves a printed date where it is', async () => {
    const { id, body } = await pasted(lisbonHalves(), { startDate: '2099-05-14' });
    const { last } = await add(id, body);
    expect(last.firstDate).toBe('2099-05-12');
    expect(titles('2099-05-14')).toEqual(['Miradouro Example', 'Train to Porto', 'Dinner at Casa Example']);
    expect(titles('2099-05-12')).toContain('TP 1359');
    expect(titles('2099-05-17')).toEqual(['Market Example', 'Lunch Example']);
  });

  it('lengthens the trip only with the save, and never shortens it', async () => {
    const { id, body } = await pasted(lisbonHalves(), { startDate: '2099-05-17' });
    const before = everything();
    expect((await add(id, body)).json.error).toMatch(/outside the trip/);
    expect((await add(id, { ...body, dates: { startDate: '2099-05-11', endDate: '2099-05-20' } })).json.error).toMatch(/never shorter/);
    expect(everything()).toBe(before);

    const { last } = await add(id, { ...body, dates: { startDate: '2099-05-10', endDate: '2099-05-20' } });
    expect(last.alreadySaved).toBe(false);
    expect(detail().trip.endDate).toBe('2099-05-20');
    expect(titles('2099-05-20')).toEqual(['Market Example']);
  });

  it('saves bookings outside the trip without a stop', async () => {
    const { id, body } = await pasted();
    body.bookings[0].startDatetime = '2099-06-01T08:20:00';
    expect((await add(id, body)).last.bookings[0]).toMatchObject({ stopId: null, stopReason: 'no_day_for_date' });
  });

  it('lets a booked ticket take over the trip\'s own stop of the same name, and nothing else (F-47-56)', async () => {
    const halves = daysOnly([], [planBooking({ type: 'other', title: 'Concert Example', confirmationRef: 'DEMO06', startDatetime: '2099-05-12T21:30', destination: 'Concert Example' })]);
    const { id, body } = await pasted(halves);
    const { last } = await add(id, body);
    expect(titles('2099-05-12')).toEqual(['Breakfast Example', 'My own walk', 'Concert Example']);
    expect(dayOn('2099-05-12').stops[2]).toMatchObject({ id: last.bookings[0].stopId, bookingId: last.bookings[0].bookingId, note: 'mine' });
  });
});

describe('the town of a day', () => {
  it('keeps what a hotel, a landing or the person decides, and fills in the rest (F-47-54)', async () => {
    writeBookingRow(tripId, { type: 'train', title: 'To Evora', startDatetime: '2099-05-14T09:00:00', endDatetime: '2099-05-14T11:00:00', destination: 'Evora', detailsJson: { destinationCity: 'Evora', destinationCountryCode: 'PT' } });
    writeDayCityOverride(tripId, '2099-05-17', { city: 'Lisbon', countryCode: 'PT' });
    addStop('2099-05-18', 'Farewell Example');
    const porto = planNight('Porto');
    const { id, body } = await pasted(daysOnly([1, 2, 3, 4, 5].map((day) => [day, porto, [planPlace(`Place ${day}`)]]), [], { startDate: '2099-05-12' }));
    await add(id, body);
    // 12 the hotel, 13 the plan, 14 the train that lands, 15 set by hand, 16 the plan, 17 set by hand.
    expect(towns()).toEqual({ 10: 'Lisbon', 11: 'Lisbon', 12: 'Lisbon', 13: 'Porto', 14: 'Evora', 15: 'Sintra', 16: 'Porto', 17: 'Lisbon', 18: 'Lisbon' });
  });

  it('gives a later day with stops its town back, lets an empty one follow, and leaves both to a hotel booked afterwards', async () => {
    writeDayCityOverride(tripId, '2099-05-15', { city: null, countryCode: null });
    const { id, body } = await pasted(daysOnly([[1, planNight('Porto'), [planPlace('Bridge Example')]]], [], { startDate: '2099-05-14' }));
    await add(id, body);
    expect(towns()).toMatchObject({ 13: 'Lisbon', 14: 'Porto', 15: 'Porto', 16: 'Porto', 17: 'Lisbon', 18: 'Lisbon' });
    writeBookingRow(tripId, { type: 'hotel', title: 'Later Example', startDatetime: '2099-05-15T15:00:00', endDatetime: '2099-05-17T11:00:00', detailsJson: { city: 'Coimbra', countryCode: 'PT', locality: 'Coimbra' } });
    expect(towns()).toMatchObject({ 14: 'Porto', 15: 'Coimbra', 16: 'Coimbra', 17: 'Lisbon' });
  });

  const casa = (city, from, to) => planBooking({
    title: 'Casa Example', lodgingName: 'Casa Example', confirmationRef: 'DEMO07', startDatetime: `${from}T15:00`, endDatetime: `${to}T11:00`, details: { city, countryCode: 'PT' },
  });

  it('lets a pasted hotel give a night its town before the plan does, but never where a hotel already gives it', async () => {
    getDb().prepare("INSERT INTO trip_scopes (trip_id, label, country_code, kind, source, canonical_key, position) VALUES (?, 'Porto', 'PT', 'city', 'user', 'porto', 1)").run(tripId);
    const { id, body } = await pasted(daysOnly([1, 2, 3].map((day) => [day, planNight('Braga'), []]), [casa('Porto', '2099-05-12', '2099-05-14')], { startDate: '2099-05-12' }));
    await add(id, body);
    expect(towns()).toMatchObject({ 11: 'Lisbon', 12: 'Lisbon', 13: 'Porto', 14: 'Braga', 15: 'Sintra' });
  });

  it('writes no town for bookings alone: each decides as one entered by hand does', async () => {
    const halves = lisbonHalves();
    halves.bookings.result.bookings = [casa('Lisbon', '2099-05-15', '2099-05-17')];
    halves.places.result.days = [];
    sdk.create.mockResolvedValue(extractionReply({ isTravelRelated: true, bookings: [{
      type: 'hotel', title: 'Casa Example', confirmationRef: 'DEMO07', startDatetime: '2099-05-15T15:00', endDatetime: '2099-05-17T11:00', details: { city: 'Lisbon', countryCode: 'PT' }, confidence: { overall: 'high' },
    }] }));
    const before = getDb().prepare('SELECT date, city_override FROM days ORDER BY date').all();
    const { id, body, extraction } = await pasted(halves);
    expect(extraction.plan.kind).toBe('bookings');
    expect((await add(id, body)).last.bookings).toHaveLength(1);
    expect(getDb().prepare('SELECT date, city_override FROM days ORDER BY date').all()).toEqual(before);
  });
});

describe('the trip changes meanwhile', () => {
  it('is refused before the lookups, with the trip as it is now', async () => {
    const { id, body } = await pasted();
    addStop('2099-05-13', 'Someone else added this');
    const before = everything();
    resolvePlace.mockClear();
    const { status, json } = await add(id, body);
    expect(status).toBe(409);
    expect(json).toMatchObject({ code: 'trip_changed', trip: { tripId } });
    expect(json.trip.days[3].stops[0].title).toBe('Someone else added this');
    expect(json.trip.basis).not.toBe(body.basis);
    expect(resolvePlace).not.toHaveBeenCalled();
    expect(everything()).toBe(before);
    expect((await add(id, { ...body, basis: json.trip.basis })).last.alreadySaved).toBe(false);
  });

  it('is refused when it happens during the lookups, and nothing is written', async () => {
    const { id, body } = await pasted();
    const usual = resolvePlace.getMockImplementation();
    let changed;
    resolvePlace.mockImplementation(async (query) => {
      if (!changed) { addStop('2099-05-13', 'In between'); changed = everything(); }
      return usual(query);
    });
    const { last } = await add(id, body);
    expect(last).toMatchObject({ type: 'error', code: 'trip_changed', trip: { tripId } });
    expect(everything()).toBe(changed);
  });

  it('does not count a note, a time, a new order or a saved place', async () => {
    const { id, body } = await pasted();
    getDb().prepare("UPDATE stops SET note = 'new', time = '10:15', sort_order = 90 WHERE title = 'Breakfast Example'").run();
    savePastedPlaces(tripId, user.id, [{ name: 'Garden Example', localName: null, description: '', category: 'nature', photoQuery: '', city: 'Lisbon', countryCode: 'PT' }]);
    const { last } = await add(id, body);
    expect(last.alreadySaved).toBe(false);
    expect(titles('2099-05-12').indexOf('Breakfast Example')).toBeGreaterThan(titles('2099-05-12').indexOf('Concert Example'));
  });
});

describe('all of it, once, or none of it', () => {
  it('leaves the trip byte for byte as it was when a write fails, whichever it is', async () => {
    const { id, body } = await pasted();
    const wide = { ...body, dates: { startDate: '2099-05-09', endDate: '2099-05-19' } };
    const before = everything();
    for (const [table, when] of [
      ['INSERT ON bookings', "NEW.type = 'train'"], ['INSERT ON stops', "NEW.title = 'Market Example'"], ['INSERT ON stops', "NEW.title = 'Train to Porto'"],
      ['INSERT ON saved_places', '1'], ['UPDATE ON import_artifacts', "NEW.status = 'confirmed'"], ['UPDATE ON stops', 'NEW.sort_order = 3'],
    ]) {
      getDb().exec(`CREATE TRIGGER trouble BEFORE ${table} WHEN ${when} BEGIN SELECT RAISE(ABORT, 'disk trouble'); END`);
      const answer = await add(id, wide);
      expect(answer.last?.type === 'error' || answer.status === 500).toBe(true);
      getDb().exec('DROP TRIGGER trouble');
      expect(everything()).toBe(before);
    }
    expect(kickDocumentReads).not.toHaveBeenCalled();
    expect((await add(id, wide)).last.alreadySaved).toBe(false);
  }, 20000);

  it('adds nothing when it is sent a second time, or twice at once', async () => {
    const { id, body } = await pasted();
    const [a, b] = await Promise.all([add(id, body), add(id, body)]);
    expect([a.last.alreadySaved, b.last.alreadySaved].sort()).toEqual([false, true]);
    const before = everything();
    expect((await add(id, body)).last).toEqual({ type: 'done', tripId, alreadySaved: true });
    expect(everything()).toBe(before);
  });

  it('finds everything held when the same plan is pasted again, and refuses to add nothing', async () => {
    const { id, body } = await pasted();
    await add(id, body);
    const again = await pasted();
    expect(again.id).not.toBe(id);
    expect((await add(again.id, again.body)).json.error).toMatch(/nothing left to add/);
  });

  it('is open to a collaborator, and closed to anyone else, to New Trip\'s save and to a plan read for none', async () => {
    const other = getDb().prepare("INSERT INTO users (username, password_hash, display_name) VALUES ('other', 'x', 'Other') RETURNING id").get();
    signIn('token-2', other.id);
    const mine = await pasted();
    expect((await add(mine.id, mine.body, { token: 'token-2' })).status).toBe(404);
    expect((await post(`/api/import/plans/${mine.id}/save`, mine.body)).status).toBe(400);
    const forNone = (await upload({ tripId: null })).last;
    expect((await add(forNone.artifact.id, mine.body)).status).toBe(400);

    getDb().prepare("INSERT INTO trip_collaborators (trip_id, user_id, role) VALUES (?, ?, 'editor')").run(tripId, other.id);
    expect((await add(mine.id, mine.body, { token: 'token-2' })).status).toBe(404);
    const theirs = await pasted(lisbonHalves(), { options: { token: 'token-2' } });
    expect((await add(theirs.id, theirs.body, { token: 'token-2' })).last.alreadySaved).toBe(false);

    const late = await pasted(daysOnly([[1, NO_NIGHT, [planPlace('Late Example')]]]), { options: { token: 'token-2' } });
    getDb().prepare('DELETE FROM trip_collaborators').run();
    expect((await add(late.id, late.body, { token: 'token-2' })).status).toBeGreaterThanOrEqual(403);
  });
});
