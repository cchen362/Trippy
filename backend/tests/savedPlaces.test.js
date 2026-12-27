// Saved places (Plan 44 W1), plan §6: the store, who sees what, cities, and following the catalogue.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import express from 'express';
import cookieParser from 'cookie-parser';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import * as authService from '../src/services/auth.js';
import { createTrip, deleteTrip } from '../src/services/trips.js';
import { createBooking } from '../src/services/bookings.js';
import { inviteCollaborator, removeCollaborator } from '../src/services/collaboration.js';
import { getOrCreateDestination, insertPlaces } from '../src/db/discoveryCatalogue.js';
import { listSavedPlaces, savePlace, removeSavedPlace } from '../src/services/savedPlaces.js';
import savedPlacesRoutes from '../src/routes/savedPlaces.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

vi.mock('../src/services/placeResolver.js', () => ({ resolvePlace: vi.fn().mockResolvedValue(null) }));
vi.mock('../src/services/unsplash.js', () => ({
  selectPhoto: vi.fn().mockResolvedValue(null),
  trackDownload: vi.fn(),
}));

let tmpDir;
let server;
let baseUrl;
let owner;
let collaborator;
let stranger;
let tripId;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2099-01-01T00:00:00.000Z'));
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-saved-places-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();

  owner = authService.setup('saved-owner', 'password123', 'Alex').user;
  const { value: inviteCode } = getDb().prepare("SELECT value FROM settings WHERE key='invite_code'").get();
  collaborator = authService.register('saved-collab', 'password123', 'Sam', inviteCode).user;
  stranger = authService.register('saved-stranger', 'password123', 'Kit', inviteCode).user;

  tripId = makeTrip(owner, [{ city: 'Kyoto', countryCode: 'JP' }]);
  inviteCollaborator(owner.id, tripId, 'saved-collab');

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/trips', savedPlacesRoutes);
  app.use(errorHandler);
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  vi.useRealTimers();
  await new Promise((resolve) => server.close(resolve));
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

function makeTrip(user, destinations) {
  return createTrip(user.id, {
    title: 'Kyoto and Osaka', destinations, startDate: '2099-04-12', endDate: '2099-04-15',
  }).trip.id;
}

// Moves the clock on, so two writes never share a timestamp.
const tick = () => vi.setSystemTime(new Date(Date.now() + 60_000));

const item = (name, extra = {}) => ({
  category: 'essentials', name, description: `About ${name}`, whyItFits: 'Go early',
  estimatedDuration: '2h', openingHours: '09:00-17:00', localName: null, aliases: ['Alias'],
  photoQuery: 'temple garden', ...extra,
});

function seedPlace(name, { city = 'Kyoto', cityKey = 'kyoto', countryCode = 'JP', ...extra } = {}) {
  const destination = getOrCreateDestination(getDb(), { cityKey, countryCode, displayName: city });
  return insertPlaces(getDb(), destination.id, [item(name, extra)], 0)[0];
}

const setPlace = (id, column, value) => getDb().prepare(`UPDATE discovery_places SET ${column} = ? WHERE id = ?`).run(value, id);
const saveRows = () => getDb().prepare('SELECT * FROM saved_places ORDER BY created_at, id').all();
const names = (entries) => entries.map((entry) => entry.place.name);

function verify(id, lat = 35.01, lng = 135.78) {
  getDb().prepare("UPDATE discovery_places SET provenance = 'verified', lat = ?, lng = ?, provider_place_id = 'osm:1' WHERE id = ?")
    .run(lat, lng, id);
}

describe('HTTP', () => {
  // One session per person per test: each login is a bcrypt comparison.
  let tokens;
  beforeEach(() => { tokens = new Map(); });
  const tokenFor = (name) => {
    if (!tokens.has(name)) tokens.set(name, authService.login(name, 'password123').token);
    return tokens.get(name);
  };
  const call = (name, path, { method = 'GET', body } = {}) => fetch(`${baseUrl}/api/trips/${path}`, {
    method,
    headers: {
      ...(name ? { Cookie: `auth_token=${tokenFor(name)}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  it('saves (201), saves again (200), lists and removes', async () => {
    const place = seedPlace('Fushimi Inari');
    const first = await call('saved-owner', `${tripId}/saved-places`, { method: 'POST', body: { placeId: place.id } });
    expect(first.status).toBe(201);
    const entry = await first.json();
    expect(entry).toEqual({
      key: 'kyoto|JP|fushimi inari',
      cityKey: 'kyoto',
      countryCode: 'JP',
      cityName: 'Kyoto',
      listed: true,
      place: {
        id: place.id, category: 'essentials', name: 'Fushimi Inari', localName: null, aliases: ['Alias'],
        description: 'About Fushimi Inari', whyGo: 'Go early', estimatedDuration: '2h', openingHours: '09:00-17:00',
        placeRef: null, lat: null, lng: null, provenance: 'pending', photoQuery: 'temple garden', sceneType: entry.place.sceneType,
      },
      savedBy: [{ userId: owner.id, displayName: 'Alex', isYou: true, savedId: saveRows()[0].id, savedAt: '2099-01-01T00:00:00.000Z' }],
    });
    expect(entry.key).toBe(`kyoto|JP|${saveRows()[0].normalized_name}`);

    tick();
    const again = await call('saved-owner', `${tripId}/saved-places`, { method: 'POST', body: { placeId: place.id } });
    expect(again.status).toBe(200);
    expect((await again.json()).savedBy).toEqual(entry.savedBy);
    expect(saveRows()).toHaveLength(1);

    const list = await call('saved-owner', `${tripId}/saved-places`);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ places: [entry] });

    const removed = await call('saved-owner', `${tripId}/saved-places/${entry.savedBy[0].savedId}`, { method: 'DELETE' });
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ ...entry, savedBy: [] });
    expect(saveRows()).toEqual([]);
  });

  it('refuses a person off the trip on every route, and an unsigned request', async () => {
    const place = seedPlace('Fushimi Inari');
    savePlace(tripId, owner.id, place.id);
    const savedId = saveRows()[0].id;
    const requests = [
      [`${tripId}/saved-places`, {}],
      [`${tripId}/saved-places?city=Kyoto`, {}],
      [`${tripId}/saved-places`, { method: 'POST', body: { placeId: place.id } }],
      [`${tripId}/saved-places/${savedId}`, { method: 'DELETE' }],
    ];
    for (const [path, options] of requests) {
      expect((await call('saved-stranger', path, options)).status).toBe(404);
      expect((await call(null, path, options)).status).toBe(401);
    }
    expect(saveRows()).toHaveLength(1);
  });

  it('takes the saver from the session, never from the request', async () => {
    const place = seedPlace('Fushimi Inari');
    const res = await call('saved-collab', `${tripId}/saved-places?userId=${owner.id}&user_id=${owner.id}`, {
      method: 'POST', body: { placeId: place.id, userId: owner.id, user_id: owner.id },
    });
    expect(res.status).toBe(201);
    expect(saveRows().map((row) => row.user_id)).toEqual([collaborator.id]);
  });

  it('answers 404 for another person\'s save as for an unknown id', async () => {
    savePlace(tripId, owner.id, seedPlace('Fushimi Inari').id);
    for (const id of [saveRows()[0].id, 'nothing']) {
      const res = await call('saved-collab', `${tripId}/saved-places/${id}`, { method: 'DELETE' });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'Saved place not found' });
    }
    expect(saveRows()).toHaveLength(1);
  });

  it('validates the query and the body', async () => {
    const place = seedPlace('Fushimi Inari');
    for (const query of ['city=', 'city=--', 'city=a&city=b', 'city=Kyoto&countryCode=jp', 'city=Kyoto&countryCode=JPN', 'countryCode=JP']) {
      expect((await call('saved-owner', `${tripId}/saved-places?${query}`)).status, query).toBe(400);
    }
    for (const body of [{}, { placeId: String(place.id) }, { placeId: 0 }, { placeId: -1 }, { placeId: 1.5 }, { placeId: null }]) {
      const res = await call('saved-owner', `${tripId}/saved-places`, { method: 'POST', body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const unknown = await call('saved-owner', `${tripId}/saved-places`, { method: 'POST', body: { placeId: 999999 } });
    expect(unknown.status).toBe(404);
    expect(saveRows()).toEqual([]);
  });

  it('answers 409 for a row that is no longer active', async () => {
    for (const [name, status] of [['Archived Hall', 'archived'], ['Closed Hall', 'suppressed']]) {
      const place = seedPlace(name);
      setPlace(place.id, 'status', status);
      const res = await call('saved-owner', `${tripId}/saved-places`, { method: 'POST', body: { placeId: place.id } });
      expect(res.status).toBe(409);
    }
    expect(saveRows()).toEqual([]);
  });
});

describe('the store', () => {
  it('gives one entry with two savers, in saving order, and only the viewer\'s savedId', () => {
    const place = seedPlace('Fushimi Inari');
    savePlace(tripId, collaborator.id, place.id);
    tick();
    const { entry, created } = savePlace(tripId, owner.id, place.id);
    expect(created).toBe(true);
    expect(entry.savedBy.map((s) => [s.displayName, s.isYou])).toEqual([['Sam', false], ['Alex', true]]);
    expect(entry.savedBy[0]).not.toHaveProperty('savedId');
    expect(entry.savedBy[1].savedId).toBe(saveRows()[1].id);

    const asCollaborator = listSavedPlaces(tripId, collaborator.id);
    expect(asCollaborator).toHaveLength(1);
    expect(asCollaborator[0].savedBy[0].savedId).toBe(saveRows()[0].id);
    expect(asCollaborator[0].savedBy[1]).not.toHaveProperty('savedId');
  });

  it('unsave removes only the viewer\'s own and returns the entry without them', () => {
    const place = seedPlace('Fushimi Inari');
    savePlace(tripId, owner.id, place.id);
    tick();
    const { entry } = savePlace(tripId, collaborator.id, place.id);
    const savedId = entry.savedBy[1].savedId;

    const after = removeSavedPlace(tripId, collaborator.id, savedId);
    expect(after.savedBy.map((s) => s.userId)).toEqual([owner.id]);
    expect(after.savedBy[0]).not.toHaveProperty('savedId');
    expect(after.place.name).toBe('Fushimi Inari');
    expect(saveRows().map((row) => row.user_id)).toEqual([owner.id]);
  });

  it('removes a save in a city the trip does not hold', () => {
    const place = seedPlace('Todai-ji', { city: 'Nara', cityKey: 'nara' });
    const { entry } = savePlace(tripId, owner.id, place.id);
    expect(removeSavedPlace(tripId, owner.id, entry.savedBy[0].savedId).cityName).toBe('Nara');
    expect(saveRows()).toEqual([]);
  });

  it('a deleted trip removes no save; a deleted user removes only their own', () => {
    const place = seedPlace('Fushimi Inari');
    savePlace(tripId, owner.id, place.id);
    savePlace(tripId, collaborator.id, place.id);

    deleteTrip(owner.id, tripId);
    expect(saveRows()).toHaveLength(2);
    const second = makeTrip(owner, [{ city: 'Kyoto', countryCode: 'JP' }]);
    expect(names(listSavedPlaces(second, owner.id))).toEqual(['Fushimi Inari']);

    authService.deleteUser(collaborator.id, owner.id);
    expect(saveRows().map((row) => row.user_id)).toEqual([owner.id]);
  });
});

describe('who sees what', () => {
  it('a removed collaborator\'s saves leave the trip, stay their own, and they are refused', () => {
    savePlace(tripId, collaborator.id, seedPlace('Fushimi Inari').id);
    expect(names(listSavedPlaces(tripId, owner.id))).toEqual(['Fushimi Inari']);

    removeCollaborator(owner.id, tripId, collaborator.id);
    expect(listSavedPlaces(tripId, owner.id)).toEqual([]);
    expect(() => listSavedPlaces(tripId, collaborator.id)).toThrow('Trip not found');
    const own = makeTrip(collaborator, [{ city: 'Kyoto', countryCode: 'JP' }]);
    expect(names(listSavedPlaces(own, collaborator.id))).toEqual(['Fushimi Inari']);
  });

  it('never lists the save of someone off the trip', () => {
    const theirs = makeTrip(stranger, [{ city: 'Kyoto', countryCode: 'JP' }]);
    savePlace(theirs, stranger.id, seedPlace('Fushimi Inari').id);
    expect(listSavedPlaces(tripId, owner.id)).toEqual([]);
    expect(listSavedPlaces(tripId, owner.id, { city: 'Kyoto' })).toEqual([]);
  });

  it('orders by number of savers, then by the most recent save', () => {
    const [a, b, c] = ['Alpha Temple', 'Bravo Temple', 'Charlie Temple'].map((name) => seedPlace(name));
    savePlace(tripId, owner.id, a.id);
    tick();
    savePlace(tripId, collaborator.id, a.id);
    tick();
    savePlace(tripId, owner.id, b.id);
    tick();
    savePlace(tripId, owner.id, c.id);
    expect(names(listSavedPlaces(tripId, owner.id))).toEqual(['Alpha Temple', 'Charlie Temple', 'Bravo Temple']);
    tick();
    savePlace(tripId, collaborator.id, b.id);
    expect(names(listSavedPlaces(tripId, owner.id))).toEqual(['Bravo Temple', 'Alpha Temple', 'Charlie Temple']);
  });
});

describe('cities', () => {
  it('counts a stored scope and a city reached only through a hotel booking, and no other', async () => {
    savePlace(tripId, owner.id, seedPlace('Fushimi Inari').id);
    tick();
    savePlace(tripId, owner.id, seedPlace('Todai-ji', { city: 'Nara', cityKey: 'nara' }).id);
    expect(names(listSavedPlaces(tripId, owner.id))).toEqual(['Fushimi Inari']);

    await createBooking(owner.id, tripId, {
      type: 'hotel', title: 'Invented Inn', startDatetime: '2099-04-13T15:00', endDatetime: '2099-04-14T11:00',
      detailsJson: { locality: 'Nara', countryCode: 'JP' },
      // Geography reads every booking; without its own stop there is no pin to look up.
      showInItinerary: false,
    });
    expect(names(listSavedPlaces(tripId, owner.id))).toEqual(['Todai-ji', 'Fushimi Inari']);
  });

  it('lists an asked-for city the trip does not hold, but not in the no-city list', () => {
    savePlace(tripId, owner.id, seedPlace('Osaka Castle', { city: 'Osaka', cityKey: 'osaka' }).id);
    expect(listSavedPlaces(tripId, owner.id)).toEqual([]);
    expect(names(listSavedPlaces(tripId, owner.id, { city: ' OSAKA ' }))).toEqual(['Osaka Castle']);
    expect(names(listSavedPlaces(tripId, owner.id, { city: 'Osaka', countryCode: 'JP' }))).toEqual(['Osaka Castle']);
    expect(listSavedPlaces(tripId, owner.id, { city: 'Kyoto' })).toEqual([]);
  });

  it('separates two cities of one name by country, and matches on the key without one', () => {
    const malaysia = seedPlace('Clan Jetties', { city: 'George Town', cityKey: 'georgetown', countryCode: 'MY' });
    const guyana = seedPlace('Stabroek Market', { city: 'Georgetown', cityKey: 'georgetown', countryCode: 'GY' });
    savePlace(tripId, owner.id, malaysia.id);
    tick();
    savePlace(tripId, owner.id, guyana.id);
    expect(names(listSavedPlaces(tripId, owner.id, { city: 'Georgetown', countryCode: 'MY' }))).toEqual(['Clan Jetties']);
    expect(names(listSavedPlaces(tripId, owner.id, { city: 'Georgetown' }))).toEqual(['Stabroek Market', 'Clan Jetties']);

    const scoped = makeTrip(owner, [{ city: 'Georgetown', countryCode: 'GY' }]);
    expect(names(listSavedPlaces(scoped, owner.id))).toEqual(['Stabroek Market']);
  });
});

describe('following the catalogue', () => {
  it('serves a pin verified after the save and writes it into every copy', () => {
    const place = seedPlace('Fushimi Inari');
    savePlace(tripId, owner.id, place.id);
    savePlace(tripId, collaborator.id, place.id);
    verify(place.id);

    tick();
    const [entry] = listSavedPlaces(tripId, owner.id);
    expect(entry.place).toMatchObject({ id: place.id, lat: 35.01, lng: 135.78, provenance: 'verified', placeRef: 'osm:1' });
    for (const row of saveRows()) {
      expect(row).toMatchObject({ lat: 35.01, lng: 135.78, provenance: 'verified', copied_at: new Date().toISOString() });
    }
  });

  it('writes nothing when nothing changed', () => {
    savePlace(tripId, owner.id, seedPlace('Fushimi Inari').id);
    const before = saveRows();
    tick();
    listSavedPlaces(tripId, owner.id);
    expect(saveRows()).toEqual(before);
  });

  it('does not serve the coordinates of an unverified row, from the catalogue or the copy', () => {
    const place = seedPlace('Fushimi Inari');
    getDb().prepare("UPDATE discovery_places SET lat = 1, lng = 2, provenance = 'unverified' WHERE id = ?").run(place.id);
    savePlace(tripId, owner.id, place.id);
    expect(listSavedPlaces(tripId, owner.id)[0].place).toMatchObject({ lat: null, lng: null });
    setPlace(place.id, 'status', 'archived');
    expect(listSavedPlaces(tripId, owner.id)[0].place).toMatchObject({ lat: null, lng: null });
    expect(saveRows()[0]).toMatchObject({ lat: 1, lng: 2 });
  });

  it('serves the copy of an archived row as listed, and writes nothing', () => {
    const place = seedPlace('Fushimi Inari');
    savePlace(tripId, owner.id, place.id);
    getDb().prepare("UPDATE discovery_places SET status = 'archived', description = 'Changed' WHERE id = ?").run(place.id);
    const before = saveRows();
    tick();
    const [entry] = listSavedPlaces(tripId, owner.id);
    expect(entry.listed).toBe(true);
    expect(entry.place).toMatchObject({ id: null, name: 'Fushimi Inari', description: 'About Fushimi Inari' });
    expect(saveRows()).toEqual(before);
  });

  it('a reported place stays unlisted after its row is deleted or listed again', () => {
    const place = seedPlace('Fushimi Inari');
    savePlace(tripId, owner.id, place.id);
    savePlace(tripId, collaborator.id, place.id);
    setPlace(place.id, 'status', 'suppressed');

    tick();
    const [reported] = listSavedPlaces(tripId, owner.id);
    expect(reported.listed).toBe(false);
    expect(reported.place).toMatchObject({ id: null, description: 'About Fushimi Inari' });
    expect(saveRows().map((row) => row.unlisted_at)).toEqual([new Date().toISOString(), new Date().toISOString()]);

    setPlace(place.id, 'status', 'active');
    expect(listSavedPlaces(tripId, owner.id)[0]).toMatchObject({ listed: false, place: { id: place.id } });

    getDb().prepare('DELETE FROM discovery_destinations').run();
    expect(listSavedPlaces(tripId, owner.id)[0]).toMatchObject({ listed: false, place: { id: null, name: 'Fushimi Inari' } });
  });

  it('keeps the save through a deleted destination and follows a new one by name', () => {
    const place = seedPlace('Fushimi Inari');
    savePlace(tripId, owner.id, place.id);
    getDb().prepare('DELETE FROM discovery_destinations').run();
    expect(listSavedPlaces(tripId, owner.id)[0]).toMatchObject({
      listed: true, place: { id: null, name: 'Fushimi Inari', whyGo: 'Go early' },
    });

    const again = seedPlace('Fushimi Inari', { description: 'Generated again' });
    expect(again.id).not.toBe(place.id);
    expect(listSavedPlaces(tripId, owner.id)[0].place).toMatchObject({ id: again.id, description: 'Generated again' });
    expect(saveRows()[0].description).toBe('Generated again');
  });

  it('serves the freshest of two different copies', () => {
    const place = seedPlace('Fushimi Inari');
    savePlace(tripId, owner.id, place.id);
    tick();
    setPlace(place.id, 'description', 'Newer text');
    // Saved through another trip, so the owner's copy is not read and stays old.
    const theirs = makeTrip(collaborator, [{ city: 'Kyoto', countryCode: 'JP' }]);
    savePlace(theirs, collaborator.id, place.id);
    getDb().prepare('DELETE FROM discovery_destinations').run();

    expect(saveRows().map((row) => row.description)).toEqual(['About Fushimi Inari', 'Newer text']);
    expect(listSavedPlaces(tripId, owner.id)[0].place.description).toBe('Newer text');
  });
});
