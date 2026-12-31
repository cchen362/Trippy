import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import express from 'express';
import cookieParser from 'cookie-parser';

// A pasted plan from upload to trip (Plan 47 W1), through its real routes. Only the providers are stubbed: the model, the place
// resolver and Unsplash. Every plan here is invented.
const sdk = vi.hoisted(() => ({ stream: vi.fn(), create: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({ default: vi.fn(() => ({ messages: { stream: sdk.stream, create: sdk.create } })) }));
vi.mock('../src/services/placeResolver.js', () => ({ resolvePlace: vi.fn() }));
vi.mock('../src/services/unsplash.js', () => ({ selectPhoto: vi.fn(), trackDownload: vi.fn() }));

const { initDb, getDb } = await import('../src/db/database.js');
const { runMigrations } = await import('../src/db/migrations.js');
const authService = await import('../src/services/auth.js');
const { getTripDetail, updateDayCityOverride } = await import('../src/services/trips.js');
const { getOrCreateDestination, insertPlaces } = await import('../src/db/discoveryCatalogue.js');
const { listSavedPlaces } = await import('../src/services/savedPlaces.js');
const { createArtifactAndExtract, reextractArtifact } = await import('../src/services/importer.js');
const { savePlan } = await import('../src/services/planImport.js');
const { prewarmTripScopes } = await import('../src/services/discoveryPrewarm.js');
const { kickDocumentReads } = await import('../src/services/documentFacts.js');
const { resolvePlace } = await import('../src/services/placeResolver.js');
const { selectPhoto } = await import('../src/services/unsplash.js');
const { default: importRoutes } = await import('../src/routes/imports.js');
const { errorHandler } = await import('../src/middleware/errorHandler.js');
const { streamJob } = await import('../src/utils/eventStream.js');
const {
  NO_NIGHT, lisbonHalves, planBooking, planDay, planNight, planPlace, planStream,
} = await import('./helpers/planReply.js');

const { extractionReply } = await import('./helpers/extractionReply.js');

const PLAN_TEXT = 'Day 1: Lisbon, an invented plan';
const count = (table) => getDb().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const rowCounts = () => ['trips', 'days', 'bookings', 'stops', 'trip_scopes', 'saved_places'].map(count);

let server;
let baseUrl;
let tmpDir;
let user;

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use(cookieParser());
  app.use('/api', importRoutes);
  // A job that says nothing and ends after the second ping, so that a busy computer cannot outrun a clock.
  app.get('/quiet', (req, res, next) => streamJob(res, next, () => new Promise((resolve) => {
    const write = res.write.bind(res);
    let pings = 0;
    res.write = (text) => {
      if (text.startsWith(': ping') && (pings += 1) === 2) resolve({ ok: 1 });
      return write(text);
    };
  }), { keepAliveMs: 15 }));
  app.use(errorHandler);
  server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-plan-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  user = authService.setup('plan-user', 'password123', 'Plan User').user;
  signIn('token-1', user.id);
  sdk.stream.mockReset().mockImplementation(planStream(lisbonHalves()));
  // Import's own reader, asked beside the plan reader's two halves (Plan 47 W5); here it finds nothing.
  sdk.create.mockReset().mockResolvedValue(extractionReply({ isTravelRelated: true, bookings: [] }));
  kickDocumentReads.mockClear();
  prewarmTripScopes.mockClear();
  resolvePlace.mockReset().mockImplementation(async ({ queryText, country }) => ({
    lat: 38.7, lng: -9.1, resolvedName: queryText, resolvedAddress: 'An address', coordinateSystem: 'wgs84', coordinateSource: 'nominatim',
    locationStatus: 'resolved', confidence: 0.9, providerId: `osm:${queryText}`, countryCode: country,
  }));
  let photo = 0;
  selectPhoto.mockReset().mockImplementation(async () => { photo += 1; return { url: `https://images.example/${photo}.jpg`, id: `photo-${photo}`, photographer: 'A' }; });
  for (const method of ['log', 'warn', 'error']) vi.spyOn(console, method).mockImplementation(() => {});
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

const upload = (extra = {}, options) => post('/api/import/plans', { inputs: [{ kind: 'text', content: PLAN_TEXT }], ...extra }, options);
const reviewOf = ({ extraction: { bookings, plan } }) => ({ trip: plan.trip, bookings, days: plan.days, undated: plan.undated });
const save = (id, body, options) => post(`/api/import/plans/${id}/save`, body, options);

async function pasted(halves = lisbonHalves()) {
  sdk.stream.mockImplementation(planStream(halves));
  const { last } = await upload();
  expect(last.type).toBe('done');
  return { id: last.artifact.id, review: reviewOf(last) };
}

const dayRows = (tripId) => getTripDetail(tripId, user.id).days.map((d) => [d.date, d.resolvedCity, d.stops.map((s) => s.title)]);

describe('reading an upload', () => {
  it('streams progress, then the plan in the shape an import\'s bookings have, and stores it', async () => {
    const { status, events, last } = await upload();
    expect(status).toBe(200);
    expect(events.some((e) => e.type === 'progress' && e.places > 0)).toBe(true);
    expect(last).toMatchObject({ type: 'done', cached: false, artifact: { status: 'extracted', tripId: null } });

    const { bookings, plan, isTravelRelated } = last.extraction;
    expect(isTravelRelated).toBe(true);
    expect(plan).toMatchObject({ kind: 'plan', trip: { startDate: '2099-05-12' }, undated: [{ name: 'LX Example' }] });
    expect(bookings[0]).toMatchObject({
      type: 'flight', confirmationRef: 'DEMO01', startDatetime: '2099-05-12T08:20:00',
      detailsJson: { carrierCode: 'TP', flightNumber: '1359', importedFrom: { artifactId: last.artifact.id, filePositions: [0] } },
      plan: { startDay: 1, endDay: 1, assumed: false },
    });
    expect(JSON.parse(getDb().prepare('SELECT extracted_json FROM import_artifacts').get().extracted_json)).toEqual(last.extraction);
  });

  it('does not store a flight code that is not one, and says what the plan printed (F-47-17)', async () => {
    const halves = lisbonHalves();
    halves.bookings.result.bookings = [planBooking({
      type: 'flight', title: 'Flight to Lisbon', startDatetime: '2099-05-12T08:20',
      details: { carrierCode: 'TAP Air', flightNumber: '1359', destinationCity: 'Lisbon' },
    })];
    sdk.stream.mockImplementation(planStream(halves));
    const [flight] = (await upload()).last.extraction.bookings;
    expect(flight.detailsJson).not.toHaveProperty('carrierCode');
    expect(flight.detailsJson.flightNumber).toBe('1359');
    expect(flight.assumptions).toEqual([expect.stringContaining('"TAP Air"')]);
  });

  it('keeps the dates a plan states apart from those that follow from its day numbers, so moving the trip moves only the latter', async () => {
    const halves = lisbonHalves();
    halves.bookings.result.bookings = [
      halves.bookings.result.bookings[0],
      planBooking({ type: 'train', title: 'Train to Porto', startDay: '3', endDay: '3', startTime: '13:09', details: { originCity: 'Lisbon', destinationCity: 'Porto' } }),
    ];
    const { id, review } = await pasted(halves);
    expect(review.bookings.map((b) => b.startDatetime)).toEqual(['2099-05-12T08:20:00', null]);
    expect(review.bookings[1].plan).toMatchObject({ startDay: 3, startTime: '13:09' });

    const { last } = await save(id, { ...review, trip: { ...review.trip, startDate: '2099-05-11' } });
    expect(getTripDetail(last.tripId, user.id).bookings.map((b) => [b.title, b.startDatetime])).toEqual([
      ['TP 1359', '2099-05-12T08:20:00'], ['Train to Porto', '2099-05-13T13:09:00'],
    ]);
  });

  it('makes no second model call for the same upload, before and after it became a trip', async () => {
    const { id, review } = await pasted();
    const again = await upload();
    expect(again.last).toMatchObject({ cached: true, artifact: { id } });

    await save(id, review);
    const copy = await upload();
    expect(copy.last).toMatchObject({ cached: true, artifact: { status: 'extracted', tripId: null } });
    expect(copy.last.artifact.id).not.toBe(id);
    expect(copy.last.extraction.bookings.every((b) => b.detailsJson.importedFrom.artifactId === copy.last.artifact.id)).toBe(true);
    expect(sdk.stream).toHaveBeenCalledTimes(2);

    expect((await upload({ force: true })).last.cached).toBe(false);
    expect(sdk.stream).toHaveBeenCalledTimes(4);
  });

  it('reads the same upload once when it is sent twice at the same time', async () => {
    const [first, second] = await Promise.all([upload(), upload()]);
    expect(second.last.artifact.id).toBe(first.last.artifact.id);
    expect(sdk.stream).toHaveBeenCalledTimes(2);
  });

  it('is never mistaken for a booking import, and never read as one', async () => {
    const { id } = await pasted();
    sdk.create.mockRejectedValue(new Error('asked for the bookings'));
    await expect(createArtifactAndExtract(user.id, { inputs: [{ kind: 'text', content: PLAN_TEXT }] })).rejects.toThrow('asked for the bookings');
    await expect(reextractArtifact(user.id, id)).rejects.toMatchObject({ status: 400 });
  });

  it('answers a refusal at once with a plain status, and a failed read inside the stream', async () => {
    expect(await upload({ inputs: [] })).toMatchObject({ status: 400, json: { error: 'At least one input is required' } });

    const halves = { ...lisbonHalves(), places: () => ({ result: { kind: 'nonsense' } }) };
    sdk.stream.mockImplementation(planStream(halves));
    const failed = await upload();
    expect(failed.status === 502 || failed.last.type === 'error').toBe(true);
    expect(getDb().prepare('SELECT status FROM import_artifacts').get().status).toBe('failed');
    expect((await upload()).last?.cached).not.toBe(true);
  });
});

describe('checking the places on the map', () => {
  it('reports each place, writes nothing, and searches exactly as the save does', async () => {
    const { id, review } = await pasted();
    const before = rowCounts();
    resolvePlace.mockClear();
    const usual = resolvePlace.getMockImplementation();
    resolvePlace.mockImplementation((query) => (query.queryText === 'Casa Example'
      ? { lat: null, lng: null, locationStatus: 'unresolved', resolvedName: null }
      : usual(query)));

    // A plan without dates can be checked before the traveller chose any.
    const { events, last } = await post(`/api/import/plans/${id}/pins`, { ...review, trip: { ...review.trip, startDate: '', endDate: '' } });
    const pins = events.filter((e) => e.type === 'pin');
    expect(pins).toHaveLength(6);
    expect(pins.filter((p) => p.pin === 'no_pin')).toEqual([expect.objectContaining({ ref: review.days[0].places[1].ref })]);
    expect(last).toEqual({ type: 'done', checked: 6, pinned: 5 });
    expect(rowCounts()).toEqual(before);
    expect(selectPhoto).not.toHaveBeenCalled();

    const searched = ({ queryText, city, country, aliases }) => JSON.stringify([queryText, city, country, aliases]);
    const checked = resolvePlace.mock.calls.map(([query]) => searched(query));
    resolvePlace.mockClear();
    await save(id, review);
    const saved = resolvePlace.mock.calls.map(([query]) => searched(query));
    expect(saved).toEqual(expect.arrayContaining(checked));
  });

  it('gives each day its own map, and each pin where that map draws it (D-47-16)', async () => {
    const halves = lisbonHalves();
    halves.places.result.days = [
      planDay(1, planNight('Hong Kong', 'HK'), [planPlace('Peak Example', { city: 'Hong Kong' })]),
      planDay(2, planNight('Shenzhen', 'CN'), [planPlace('Bay Example', { city: 'Shenzhen' }), planPlace('Lost Example', { city: 'Shenzhen' })]),
      planDay(3, planNight('Shenzhen', 'CN'), []),
    ];
    const { id, review } = await pasted(halves);
    resolvePlace.mockImplementation(async ({ queryText }) => (queryText === 'Lost Example'
      ? { lat: null, lng: null, locationStatus: 'unresolved', resolvedName: null }
      : { lat: 22.5, lng: 113.9, resolvedName: queryText, coordinateSystem: 'wgs84', locationStatus: 'resolved', confidence: 0.9 }));
    const { events } = await post(`/api/import/plans/${id}/pins`, review);
    expect(events[0].type).toBe('maps');
    expect(events[0].days.map(({ day, map }) => [day, map.coordinateSystem])).toEqual([[1, 'wgs84'], [2, 'gcj02']]);
    const [peak, bay, lost] = events.filter((e) => e.type === 'pin').map((e) => e.position);
    expect(peak).toEqual({ lat: 22.5, lng: 113.9 });
    expect(bay.lng).not.toBe(113.9);
    expect(bay.lng).toBeCloseTo(113.905, 2);
    expect(lost).toBeNull();
  });

  it('searches one script at a time (F-47-19)', async () => {
    const halves = lisbonHalves();
    halves.places.result.days = [planDay(1, planNight('Chengdu', 'CN'), [planPlace('太古里 Taikoo Li', { city: 'Chengdu' })])];
    const { id, review } = await pasted(halves);
    resolvePlace.mockClear();
    await post(`/api/import/plans/${id}/pins`, review);
    expect(resolvePlace).toHaveBeenCalledWith(expect.objectContaining({ queryText: 'Taikoo Li', aliases: ['太古里'], city: 'Chengdu', country: 'CN', allowNetwork: true }));
  });
});

describe('the places without a day (D-47-3)', () => {
  const withUndated = (...places) => {
    const halves = lisbonHalves();
    halves.places.result.days = [...halves.places.result.days.slice(0, 4), planDay('', NO_NIGHT, places)];
    return halves;
  };
  const savedOf = (tripId) => listSavedPlaces(tripId, user.id);

  it('saves them for the person who pasted, in the plan\'s own words, with no lookup and no stop', async () => {
    const { id, review } = await pasted(withUndated(
      planPlace('LX Example', { note: 'best on a Sunday', time: '10:00' }),
      planPlace('Casa Fado Example', { title: 'Fado evening at Casa Fado Example', city: 'Porto', category: 'nightlife' }),
    ));
    const [lx, fado] = review.undated;
    const { events, last } = await save(id, review);
    expect(last.saved).toEqual([{ ref: lx.ref, cityName: 'Lisbon', inTrip: true }, { ref: fado.ref, cityName: 'Porto', inTrip: true }]);
    expect(last.stops).toHaveLength(6);
    expect(events.filter((e) => e.type === 'progress').at(-1)).toMatchObject({ done: 9, total: 9 });
    expect(resolvePlace.mock.calls.some(([query]) => /LX|Fado/.test(query.queryText))).toBe(false);

    const entries = savedOf(last.tripId);
    expect(entries.map((e) => [e.key, e.listed, e.place.id, e.place.description, e.place.category])).toEqual(expect.arrayContaining([
      ['lisbon|PT|lx example', true, null, '10:00 · best on a Sunday', 'culture'],
      ['porto|PT|casa fado example', true, null, 'Fado evening at Casa Fado Example', 'nightlife'],
    ]));
    expect(entries[0].savedBy).toEqual([expect.objectContaining({ userId: user.id, isYou: true })]);
    expect(entries[0].place).toMatchObject({ provenance: 'pending', lat: null, lng: null, aliases: [] });
    expect(getDb().prepare('SELECT DISTINCT source FROM saved_places').pluck().all()).toEqual(['plan']);
  });

  it('is the catalogue\'s place when the city lists one of that name, in either of its names', async () => {
    const lisbon = getOrCreateDestination(getDb(), { cityKey: 'lisbon', countryCode: 'PT', displayName: 'Lisbon' });
    const [lx, museum] = insertPlaces(getDb(), lisbon.id, [
      { category: 'hidden_gems', name: 'LX Example', description: 'From the catalogue' },
      { category: 'culture', name: 'Tile Museum Example', localName: 'Museu Example', description: 'Tiles' },
    ], 0);
    const { id, review } = await pasted(withUndated(planPlace('LX Example', { note: 'the plan\'s note' }), planPlace('Museu Example')));
    const { last } = await save(id, review);
    expect(savedOf(last.tripId).map((e) => [e.place.id, e.place.name, e.place.description]).sort()).toEqual([
      [lx.id, 'LX Example', 'From the catalogue'], [museum.id, 'Tile Museum Example', 'Tiles'],
    ].sort());
  });

  it('files two scripts as a name and a local name, and a city under the trip\'s own spelling', async () => {
    const halves = withUndated(planPlace('太古里 Taikoo Example', { city: 'Chengdu' }), planPlace('Tea House Example', { city: '' }));
    halves.bookings.result.bookings = [];
    halves.places.result.days[0] = planDay(1, planNight('Chengdu City', 'CN'), []);
    halves.places.result.days.splice(1, 3);
    const { id, review } = await pasted(halves);
    const { last } = await save(id, review);
    expect(last.saved.map((s) => [s.cityName, s.inTrip])).toEqual([['Chengdu City', true], ['Chengdu City', true]]);
    expect(savedOf(last.tripId).map((e) => [e.countryCode, e.place.name, e.place.localName]).sort()).toEqual([['CN', 'Taikoo Example', '太古里'], ['CN', 'Tea House Example', null]]);
  });

  it('keeps a place in a town the trip does not hold under that town, and says so (D-44-11)', async () => {
    const { id, review } = await pasted(withUndated(planPlace('Chapel Example', { city: 'Évora' })));
    const { last } = await save(id, review);
    expect(last.saved).toEqual([expect.objectContaining({ cityName: 'Évora', inTrip: false })]);
    expect(savedOf(last.tripId)).toEqual([]);
    expect(listSavedPlaces(last.tripId, user.id, { city: 'Evora', countryCode: 'PT' }).map((e) => e.place.name)).toEqual(['Chapel Example']);
  });

  it('leaves an earlier save of the same place alone', async () => {
    const { id, review } = await pasted(withUndated(planPlace('LX Example', { note: 'first' })));
    await save(id, review);
    const copy = (await upload()).last;
    const second = await save(copy.artifact.id, { ...reviewOf(copy), undated: review.undated.map((p) => ({ ...p, note: 'second' })) });
    expect(second.last.alreadySaved).toBe(false);
    expect(getDb().prepare('SELECT description FROM saved_places').pluck().all()).toEqual(['first']);
  });

  it('makes a trip of a bare list, and refuses a list that cannot be saved before any lookup', async () => {
    const { id, review } = await pasted();
    const bare = { trip: review.trip, bookings: [], days: [], undated: review.undated };
    resolvePlace.mockClear();
    const [place] = bare.undated;
    const refused = async (body) => (await save(id, body)).json?.error;
    expect(await refused({ ...bare, undated: undefined })).toMatch(/undated must be a list/);
    expect(await refused({ ...bare, undated: [place, place] })).toMatch(/ref of its own/);
    expect(await refused({ ...bare, undated: [{ ...place, ref: review.days[0].places[0].ref }], days: review.days })).toMatch(/ref of its own/);
    expect(await refused({ ...bare, undated: [{ ...place, category: 'shopping' }] })).toMatch(/no usable category/);
    expect(await refused({ ...bare, undated: [{ ...place, note: 'x'.repeat(4001) }] })).toMatch(/too long/);
    expect(resolvePlace).not.toHaveBeenCalled();
    expect(rowCounts()).toEqual([0, 0, 0, 0, 0, 0]);

    const { last } = await save(id, bare);
    expect(last).toMatchObject({ type: 'done', stops: [], bookings: [], saved: [{ inTrip: true }] });
  });
});

describe('saving the reviewed plan', () => {
  it('writes the trip, its bookings and its stops, each day in the order it happens', async () => {
    const { id, review } = await pasted();
    sdk.create.mockClear();
    const { events, last } = await save(id, review);

    expect(events.filter((e) => e.type === 'progress').map((e) => e.done)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(last).toMatchObject({ type: 'done', alreadySaved: false });
    expect(last.bookings).toHaveLength(3);
    expect(last.stops.every((s) => s.pinned)).toBe(true);
    // Porto has no hotel booking, so its city comes from the plan's night; the days before are the hotel's.
    expect(dayRows(last.tripId)).toEqual([
      ['2099-05-12', 'Lisbon', ['TP 1359', 'Hotel Example', 'Miradouro Example', 'Dinner at Casa Example']],
      ['2099-05-13', 'Lisbon', ['Palace Example']],
      ['2099-05-14', 'Porto', ['Museum Example', 'Train to Porto', 'Bridge Example']],
      ['2099-05-15', 'Porto', ['Market Example']],
    ]);

    const detail = getTripDetail(last.tripId, user.id);
    const dinner = detail.days[0].stops.at(-1);
    expect(dinner).toMatchObject({ type: 'food', time: '20:00', note: 'book ahead', locationQuery: 'Casa Example' });
    const photos = detail.days.flatMap((d) => d.stops).map((s) => s.unsplashPhotoUrl).filter(Boolean);
    expect(new Set(photos).size).toBe(photos.length);
    expect(detail.bookings.find((b) => b.type === 'flight')).toMatchObject({ confirmationRef: 'DEMO01' });

    expect(getDb().prepare('SELECT trip_id, status, created_booking_ids FROM import_artifacts').get()).toEqual({
      trip_id: last.tripId, status: 'confirmed', created_booking_ids: JSON.stringify(last.bookings.map((b) => b.bookingId)),
    });
    expect(sdk.create).not.toHaveBeenCalled(); // no photo descriptor, no model call at all
    expect(kickDocumentReads).toHaveBeenCalledTimes(1);
    expect(kickDocumentReads.mock.calls[0][0]).toHaveLength(1);
    expect(prewarmTripScopes).toHaveBeenCalledTimes(1);
  });

  it('searches each day trip in its own town', async () => {
    const { id, review } = await pasted();
    resolvePlace.mockClear();
    await save(id, review);
    expect(resolvePlace).toHaveBeenCalledWith(expect.objectContaining({ queryText: 'Palace Example', city: 'Sintra', country: 'PT' }));
  });

  it('gives a day the town slept in only where no booking gives it (F-47-25)', async () => {
    const { id, review } = await pasted();
    const { last } = await save(id, review);
    const overrides = getDb().prepare('SELECT date, city_override FROM days WHERE trip_id = ? ORDER BY date').all(last.tripId);
    // The train lands in Porto on the third day, so the bookings already say all of it.
    expect(overrides.every((d) => d.city_override === null)).toBe(true);

    const noTrain = { ...review, bookings: review.bookings.slice(0, 2) };
    getDb().prepare('DELETE FROM trips').run();
    const again = (await save(id, noTrain)).last;
    const days = getDb().prepare('SELECT date, city_override, city_override_country FROM days WHERE trip_id = ? ORDER BY date').all(again.tripId);
    expect(days.map((d) => d.city_override)).toEqual([null, null, 'Porto', null]);
    expect(days[2].city_override_country).toBe('PT');
    expect(dayRows(again.tripId).map((d) => d[1])).toEqual(['Lisbon', 'Lisbon', 'Porto', 'Porto']);
  });

  it('lays a plan that counts days from the date the traveller picks', async () => {
    const halves = lisbonHalves();
    Object.assign(halves.bookings.result.trip, { startDate: '', endDate: '' });
    halves.bookings.result.bookings = [
      planBooking({ title: 'Hotel Example', lodgingName: 'Hotel Example', startDay: '1', endDay: '3', details: { city: 'Lisbon', countryCode: 'PT' } }),
      planBooking({ type: 'train', title: 'Train to Porto', startDay: '3', endDay: '3', startTime: '13:09', details: { originCity: 'Lisbon', destinationCity: 'Porto' } }),
      planBooking({ type: 'bus', title: 'Bus', confirmationRef: 'DEMO04', startDay: '4', details: {} }),
    ];
    halves.places.result.days.forEach((d) => { d.date = ''; });
    const { id, review } = await pasted(halves);
    expect(review.trip.startDate).toBe('');
    expect((await save(id, review)).json.error).toMatch(/start date/);

    const { last } = await save(id, { ...review, trip: { ...review.trip, startDate: '2099-09-01', endDate: '2099-09-04' } });
    const bookings = getTripDetail(last.tripId, user.id).bookings;
    expect(Object.fromEntries(bookings.map((b) => [b.title, [b.startDatetime, b.endDatetime]]))).toEqual({
      'Hotel Example': ['2099-09-01T15:00:00', '2099-09-03T11:00:00'],
      'Train to Porto': ['2099-09-03T13:09:00', null],
      Bus: [null, null],
    });
    expect(last.bookings[2]).toMatchObject({ stopId: null, stopReason: 'no_time' });
    expect(dayRows(last.tripId)[2]).toEqual(['2099-09-03', 'Porto', ['Museum Example', 'Train to Porto', 'Bridge Example']]);
  });

  it('shows a booked tour once when the plan lists it as a place too', async () => {
    const halves = lisbonHalves();
    halves.bookings.result.bookings.push(planBooking({
      type: 'other', title: 'Palace Example', confirmationRef: 'DEMO05', startDatetime: '2099-05-13T10:00', destination: 'Palace Example', details: { city: 'Sintra', countryCode: 'PT' },
    }));
    const { id, review } = await pasted(halves);
    const { last } = await save(id, review);
    expect(dayRows(last.tripId)[1][2]).toEqual(['Palace Example']);
    expect(last.bookings[3].stopId).toBe(last.stops.find((s) => s.ref === review.days[1].places[0].ref).stopId);
  });

  it('keeps what a destination picked in the review carries, as the trip form does', async () => {
    const { id, review } = await pasted();
    const bounds = { low: { lat: 38, lng: -10 }, high: { lat: 39, lng: -8 } };
    const { last } = await save(id, { ...review, trip: { ...review.trip, destinations: [...review.trip.destinations, { city: 'Alentejo', countryCode: 'pt', kind: 'region', placeId: 'place-1', bounds }] } });
    const scope = getDb().prepare("SELECT * FROM trip_scopes WHERE trip_id = ? AND label = 'Alentejo'").get(last.tripId);
    expect(scope).toMatchObject({ country_code: 'PT', kind: 'region', place_id: 'place-1', bounds_json: JSON.stringify(bounds) });
  });

  it('keeps a booking outside the trip and says it has no day', async () => {
    const { id, review } = await pasted();
    review.bookings[0].startDatetime = '2099-05-11T08:20:00';
    const { last } = await save(id, review);
    expect(last.bookings[0]).toMatchObject({ stopId: null, stopReason: 'no_day_for_date' });
    expect(count('bookings')).toBe(3);
  });

  it('leaves out what the traveller removed, and saves bookings with no place at all', async () => {
    const { id, review } = await pasted();
    const { last } = await save(id, { ...review, days: review.days.map((d) => ({ ...d, places: [] })) });
    expect(last.stops).toEqual([]);
    expect(count('stops')).toBe(3);
  });

  it('returns the same trip when it is sent again, and saves anew once that trip is deleted', async () => {
    const { id, review } = await pasted();
    const first = (await save(id, review)).last;
    const before = rowCounts();
    expect((await save(id, review)).last).toEqual({ type: 'done', tripId: first.tripId, alreadySaved: true });
    expect(rowCounts()).toEqual(before);

    getDb().prepare('DELETE FROM trips WHERE id = ?').run(first.tripId);
    expect((await save(id, review)).last.alreadySaved).toBe(false);
  });

  it('makes one trip of two saves at the same time', async () => {
    const { id, review } = await pasted();
    const [a, b] = await Promise.all([save(id, review), save(id, review)]);
    expect(a.last.tripId).toBe(b.last.tripId);
    expect(count('trips')).toBe(1);
  });

  it('leaves nothing behind when the client goes away between two lookups', async () => {
    const { id, review } = await pasted();
    const before = rowCounts();
    const gone = new AbortController();
    let lookups = 0;
    const usual = resolvePlace.getMockImplementation();
    resolvePlace.mockImplementation(async (query) => {
      lookups += 1;
      if (lookups === 3) gone.abort();
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      return usual(query);
    });
    await expect(save(id, review, { signal: gone.signal })).rejects.toThrow();
    await new Promise((resolve) => { setTimeout(resolve, 150); });

    expect(lookups).toBeLessThan(6);
    expect(rowCounts()).toEqual(before);
    expect(getDb().prepare('SELECT status, trip_id FROM import_artifacts').get()).toEqual({ status: 'extracted', trip_id: null });
    expect(kickDocumentReads).not.toHaveBeenCalled();
    resolvePlace.mockImplementation(usual);
    expect((await save(id, review)).last.alreadySaved).toBe(false);
  });

  it('leaves nothing behind when a write fails', async () => {
    const { id, review } = await pasted();
    const before = rowCounts();
    getDb().exec("CREATE TRIGGER no_market BEFORE INSERT ON stops WHEN NEW.title = 'Market Example' BEGIN SELECT RAISE(ABORT, 'disk trouble'); END");
    const { last } = await save(id, review);
    expect(last).toEqual({ type: 'error', message: 'Something went wrong. Please try again.' });
    expect(rowCounts()).toEqual(before);
    expect(prewarmTripScopes).not.toHaveBeenCalled();
  });

  it.each([
    ['no title', (r) => { r.trip.title = ' '; }, /title/],
    ['an end before the start', (r) => { r.trip.endDate = '2099-05-01'; }, /in order/],
    ['a trip without end', (r) => { r.trip.endDate = '9999-01-01'; }, /366 days/],
    ['a place after the last day', (r) => { r.trip.endDate = '2099-05-14'; }, /"Market Example" is on day 4/],
    ['a place with no name', (r) => { Object.assign(r.days[0].places[0], { title: '', name: '' }); }, /day 1 has no name/],
    ['a ref used twice', (r) => { r.days[0].places[1].ref = r.days[0].places[0].ref; }, /ref of its own/],
    ['a time that is not one', (r) => { r.days[0].places[0].time = 'noon'; }, /not a clock time/],
    ['a type that is not one', (r) => { r.days[0].places[0].type = 'transit'; }, /"Miradouro Example" has no usable type/],
    ['a note that is too long', (r) => { r.days[0].places[0].note = 'x'.repeat(4001); }, /too long/],
    ['a file the upload does not hold', (r) => { r.bookings[0].detailsJson.importedFrom.filePositions = [3]; }, /filePositions/],
    ['nothing at all', (r) => { r.bookings = []; r.days = []; r.undated = []; }, /nothing left/],
  ])('refuses %s before any lookup', async (_name, change, message) => {
    const { id, review } = await pasted();
    const before = rowCounts();
    resolvePlace.mockClear();
    change(review);
    const refused = await save(id, review);
    expect(refused.status).toBe(400);
    expect(refused.json.error).toMatch(message);
    expect(resolvePlace).not.toHaveBeenCalled();
    expect(rowCounts()).toEqual(before);
  });

  it('is only for the person who pasted it', async () => {
    const { id, review } = await pasted();
    const other = getDb().prepare("INSERT INTO users (username, password_hash, display_name) VALUES ('other', 'x', 'Other') RETURNING id").get();
    signIn('token-2', other.id);
    expect((await save(id, review, { token: 'token-2' })).status).toBe(404);
    expect((await post(`/api/import/plans/${id}/pins`, review, { token: 'token-2' })).status).toBe(404);
    await expect(savePlan(other.id, 'missing', review)).rejects.toMatchObject({ status: 404 });
  });
});

it('a quiet job keeps its response alive', async () => {
  const text = await (await fetch(`${baseUrl}/quiet`)).text();
  expect(text.match(/: ping/g).length).toBeGreaterThanOrEqual(2);
  expect(text.endsWith('data: {"type":"done","ok":1}\n\n')).toBe(true);
});

it('a day\'s own city is still set by hand as before', async () => {
  const { id, review } = await pasted();
  const { last } = await save(id, review);
  await updateDayCityOverride(user.id, last.tripId, '2099-05-13', 'Sintra');
  expect(dayRows(last.tripId)[1][1]).toBe('Sintra');
  await updateDayCityOverride(user.id, last.tripId, '2099-05-13', null);
  expect(dayRows(last.tripId)[1][1]).toBe('Lisbon');
});
