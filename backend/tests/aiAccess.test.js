import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import express from 'express';
import cookieParser from 'cookie-parser';
import Database from 'better-sqlite3';

// Plan 43: which dates a trip locks, a person's state, the routes, the held reads and migration 043.
// The boundary itself (no request for a locked person) is tests/aiRegionLock.test.js.
vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn(async () => ({
    lat: null, lng: null, coordinateSystem: 'unknown', coordinateSource: null, locationStatus: 'unresolved',
    confidence: 0, resolvedName: null, resolvedAddress: null, providerId: null, countryCode: null,
  })),
}));
vi.mock('../src/services/unsplash.js', () => ({ selectPhoto: vi.fn(async () => null), trackDownload: vi.fn() }));
vi.mock('../src/services/claude.js', async (importOriginal) => ({
  ...(await importOriginal()),
  generatePhotoDescriptor: vi.fn(async () => null),
  discoverDestination: vi.fn(async () => []),
  readDocumentFacts: vi.fn(async () => ({ outcome: 'complete', value: { facts: [] }, model: 'mock', totalMs: 1 })),
}));
vi.unmock('../src/services/documentFacts.js');

import { config } from '../src/config.js';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import { up as migration043 } from '../src/db/migrations/043_ai_region_lock.js';
import * as authService from '../src/services/auth.js';
import { createTrip, deleteTrip, getTripDetail, updateTrip } from '../src/services/trips.js';
import { createBooking } from '../src/services/bookings.js';
import { inviteCollaborator } from '../src/services/collaboration.js';
import { addAttachment } from '../src/services/attachments.js';
import { readDocumentFacts } from '../src/services/claude.js';
import { resolvePlace } from '../src/services/placeResolver.js';
import {
  __resetDocumentFactsForTests, documentReadsIdle, listTripFacts, requeueUnreadDocuments,
} from '../src/services/documentFacts.js';
import {
  aiStateFor, aiStatusFor, assertAiAllowed, deriveLockWindows, isAiOn, legEndGeo, pauseAi, previewLockWindows,
  resumeAi, sweepAiLocks,
} from '../src/services/aiAccess.js';
import aiRoutes from '../src/routes/ai.js';
import discoveryRoutes from '../src/routes/discovery.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

let tmpDir;
let owner;

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-ai-access-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  owner = authService.setup('access-owner', 'password123', 'Owner').user;
  config.documentFactsEnabled = true;
  __resetDocumentFactsForTests();
  for (const method of ['log', 'warn', 'error']) vi.spyOn(console, method).mockImplementation(() => {});
});

afterEach(async () => {
  await documentReadsIdle();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(readDocumentFacts).mockClear();
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

// Only Date is faked, so timers, immediates and sockets run as usual.
function clock(iso) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
}

function addUser(username, isAdmin = 0) {
  return getDb().prepare(
    "INSERT INTO users (username, password_hash, display_name, is_admin, created_at) VALUES (?, 'x', ?, ?, '2026-01-01 00:00:00') RETURNING id",
  ).get(username, username, isAdmin).id;
}

// Users made by authService are created "now" by SQLite; a fixed past creation keeps faked clocks meaningful.
const backdate = () => getDb().prepare("UPDATE users SET created_at = '2026-01-01 00:00:00'").run();

function trip(userId, { title = 'Trip', start, end, city, countryCode }) {
  return createTrip(userId, {
    title, startDate: start, endDate: end, destinations: [{ city, countryCode }],
  }, { prewarmDiscovery: false }).trip;
}

const window1 = (status) => status.upcoming[0];
const day = (date, resolvedCountry, timeZone = null) => ({ date, resolvedCountry, timeZone });
const flight = (fields) => ({ type: 'flight', detailsJson: {}, ...fields });
const span = (w) => [w.start, w.end];

async function shanghaiThenTokyo() {
  backdate();
  const t = createTrip(owner.id, {
    title: 'Shanghai and Tokyo', startDate: '2027-02-03', endDate: '2027-02-12',
    destinations: [{ city: 'Shanghai', countryCode: 'CN' }, { city: 'Tokyo', countryCode: 'JP' }],
  }, { prewarmDiscovery: false }).trip;
  await createBooking(owner.id, t.id, {
    type: 'hotel', title: 'Shanghai Hotel', startDatetime: '2027-02-03T15:00', endDatetime: '2027-02-08T11:00',
    originTz: 'Asia/Shanghai', destinationTz: 'Asia/Shanghai', detailsJson: { city: 'Shanghai', countryCode: 'CN' },
  });
  await createBooking(owner.id, t.id, {
    type: 'hotel', title: 'Tokyo Hotel', startDatetime: '2027-02-08T15:00', endDatetime: '2027-02-12T11:00',
    originTz: 'Asia/Tokyo', destinationTz: 'Asia/Tokyo', detailsJson: { city: 'Tokyo', countryCode: 'JP' },
  });
  return t;
}

describe('the windows a trip locks', () => {
  it('Shanghai then Tokyo locks 3 to 8 February on the clock of Shanghai', async () => {
    await shanghaiThenTokyo();
    const status = aiStatusFor(owner.id, new Date('2027-01-01T00:00:00Z'));
    expect(status.upcoming).toHaveLength(1);
    expect(window1(status)).toMatchObject({
      start: '2027-02-02T16:00:00.000Z', end: '2027-02-08T16:00:00.000Z',
      startDate: '2027-02-03', endDate: '2027-02-08', place: 'China', tripTitle: 'Shanghai and Tokyo',
    });
    expect(status.state).toBe('on');
  });

  it('a China-only trip locks through its last day and not beyond it', () => {
    const [w] = deriveLockWindows({ days: [day('2027-03-01', 'CN', 'Asia/Shanghai'), day('2027-03-02', 'CN', 'Asia/Shanghai')] });
    expect(span(w)).toEqual(['2027-02-28T16:00:00.000Z', '2027-03-02T16:00:00.000Z']);
  });

  it('the day of leaving is locked on the clock of the place left', () => {
    const [w] = deriveLockWindows({ days: [day('2027-03-01', 'CN', 'Asia/Shanghai'), day('2027-03-02', 'JP', 'Asia/Tokyo'), day('2027-03-03', 'JP', 'Asia/Tokyo')] });
    expect([w.startDate, w.endDate]).toEqual(['2027-03-01', '2027-03-02']);
    expect(w.end).toBe('2027-03-02T16:00:00.000Z');
  });

  it('a Russia day with no zone takes the widest span', () => {
    const [w] = deriveLockWindows({ days: [day('2027-03-01', 'RU')] });
    expect(span(w)).toEqual(['2027-02-28T10:00:00.000Z', '2027-03-02T12:00:00.000Z']);
    expect(w.place).toBe('Russia');
  });

  it("a China day carrying another country's zone takes the widest span (F-43-23)", () => {
    const [w] = deriveLockWindows({ days: [day('2027-02-03', 'CN', 'America/Los_Angeles')] });
    expect(span(w)).toEqual(['2027-02-02T10:00:00.000Z', '2027-02-04T12:00:00.000Z']);
  });

  it('a bare HKG layover, with no zone and no country, locks its date', () => {
    const [w] = deriveLockWindows({
      days: [day('2027-03-02', 'JP', 'Asia/Tokyo')],
      bookings: [
        flight({ origin: 'SIN', destination: 'HKG', startDatetime: '2027-03-02T08:00', endDatetime: '2027-03-02T12:00' }),
        flight({ origin: 'HKG', destination: 'NRT', startDatetime: '2027-03-02T14:00', endDatetime: '2027-03-02T19:00' }),
      ],
    });
    expect(span(w)).toEqual(['2027-03-01T10:00:00.000Z', '2027-03-03T12:00:00.000Z']);
    expect(w.place).toBe('Hong Kong');
  });

  it("a layover with zones locks its date on Hong Kong's clock", () => {
    const [w] = deriveLockWindows({
      days: [day('2027-03-02', 'JP', 'Asia/Tokyo')],
      bookings: [flight({ origin: 'SIN', destination: 'HKG', originTz: 'Asia/Singapore', destinationTz: 'Asia/Hong_Kong', startDatetime: '2027-03-02T08:00', endDatetime: '2027-03-02T12:00' })],
    });
    expect(span(w)).toEqual(['2027-03-01T16:00:00.000Z', '2027-03-02T16:00:00.000Z']);
  });

  it("a leg outside the trip's own days still locks its date", () => {
    const [w] = deriveLockWindows({
      days: [day('2027-03-05', 'JP', 'Asia/Tokyo')],
      bookings: [flight({ origin: 'PVG', destination: 'NRT', originTz: 'Asia/Shanghai', destinationTz: 'Asia/Tokyo', startDatetime: '2027-03-01T23:00', endDatetime: '2027-03-02T03:00' })],
    });
    expect([w.startDate, w.endDate]).toEqual(['2027-03-01', '2027-03-01']);
  });

  it('reads a leg end from the stored code first, then the lookup, the zone, the airport and the name', () => {
    expect(legEndGeo(flight({ destination: 'HKG', detailsJson: { destinationCountryCode: 'jp' } }), 'destination').code).toBe('JP');
    expect(legEndGeo(flight({ detailsJson: { providerPayload: { departure: { airport: { countryCode: 'cn' } } } } }), 'origin').code).toBe('CN');
    expect(legEndGeo(flight({ destination: 'MFM' }), 'destination').code).toBe('MO');
    expect(legEndGeo({ type: 'train', destination: 'Hong Kong', detailsJson: {} }, 'destination').code).toBe('HK');
  });

  it('leaves no hole between consecutive dates on two clocks', () => {
    const windows = deriveLockWindows({
      bookings: [
        flight({ origin: 'VVO', destination: 'NRT', originTz: 'Asia/Vladivostok', destinationTz: 'Asia/Tokyo', startDatetime: '2027-03-01T10:00', endDatetime: '2027-03-01T12:00' }),
        flight({ origin: 'IST', destination: 'SVO', originTz: 'Europe/Istanbul', destinationTz: 'Europe/Moscow', startDatetime: '2027-03-02T10:00', endDatetime: '2027-03-02T14:00' }),
      ],
    });
    expect(windows).toHaveLength(1);
    expect(span(windows[0])).toEqual(['2027-02-28T14:00:00.000Z', '2027-03-02T21:00:00.000Z']);
  });

  it('locks a run of days with no country that touches a locked date', () => {
    const [w] = deriveLockWindows({
      days: [day('2027-03-01', null), day('2027-03-02', null), day('2027-03-03', 'CN', 'Asia/Shanghai'), day('2027-03-04', 'JP'), day('2027-03-06', null)],
    });
    expect([w.startDate, w.endDate]).toEqual(['2027-03-01', '2027-03-04']);
  });

  it("reads such a run's dates on the locked place's clock only, never on a zone carried over from elsewhere", () => {
    const run = (zone) => deriveLockWindows({ days: [day('2027-03-01', null, zone), day('2027-03-02', 'CN', 'Asia/Shanghai')] })[0];
    expect(span(run('Asia/Shanghai'))).toEqual(['2027-02-28T16:00:00.000Z', '2027-03-02T16:00:00.000Z']);
    expect(span(run('America/Los_Angeles'))).toEqual(['2027-02-28T10:00:00.000Z', '2027-03-02T16:00:00.000Z']);
  });

  it('a listed place no day is in locks every date, on the widest span, until a day resolves there (D-43-11)', () => {
    const tokyo = [day('2027-03-01', 'JP', 'Asia/Tokyo'), day('2027-03-02', 'JP', 'Asia/Tokyo'), day('2027-03-03', 'JP', 'Asia/Tokyo')];
    const scopes = [{ countryCode: 'JP' }, { countryCode: 'CN' }];
    const [w, ...rest] = deriveLockWindows({ days: tokyo, scopes });
    expect(rest).toEqual([]);
    expect(span(w)).toEqual(['2027-02-28T10:00:00.000Z', '2027-03-04T12:00:00.000Z']);
    expect([w.startDate, w.endDate, w.place]).toEqual(['2027-03-01', '2027-03-03', 'China']);

    const settled = deriveLockWindows({ days: [tokyo[0], tokyo[1], day('2027-03-03', 'CN', 'Asia/Shanghai')], scopes });
    expect(settled.map((x) => [x.startDate, x.endDate])).toEqual([['2027-03-03', '2027-03-03']]);
  });

  it('asks for a day in each listed place, and ignores places Anthropic serves', () => {
    const days = [day('2027-03-01', 'HK', 'Asia/Hong_Kong'), day('2027-03-02', 'JP', 'Asia/Tokyo'), day('2027-03-03', 'JP', 'Asia/Tokyo'), day('2027-03-04', 'JP', 'Asia/Tokyo')];
    const [both] = deriveLockWindows({ days, scopes: [{ countryCode: 'HK' }, { countryCode: 'CN' }] });
    expect([both.startDate, both.endDate, [...both.codes].sort()]).toEqual(['2027-03-01', '2027-03-04', ['CN', 'HK']]);
    const [one] = deriveLockWindows({ days, scopes: [{ countryCode: 'HK' }, { countryCode: 'JP' }, { countryCode: 'TW' }, { countryCode: null }] });
    expect([one.startDate, one.endDate]).toEqual(['2027-03-01', '2027-03-02']);
  });

  it('Shanghai added to a saved trip locks it at once, and a Shanghai hotel narrows it to those days', async () => {
    backdate();
    const t = trip(owner.id, { title: 'Two cities', start: '2027-03-01', end: '2027-03-06', city: 'Tokyo', countryCode: 'JP' });
    const now = new Date('2027-03-01T12:00:00Z');
    expect(aiStateFor(owner.id, now).state).toBe('on');

    updateTrip(owner.id, t.id, {
      destinations: [{ city: 'Tokyo', countryCode: 'JP' }, { city: 'Shanghai', countryCode: 'CN' }],
    });
    expect(window1(aiStatusFor(owner.id, new Date('2027-01-01T00:00:00Z')))).toMatchObject({ startDate: '2027-03-01', endDate: '2027-03-06', place: 'China' });
    expect(aiStateFor(owner.id, now)).toMatchObject({ state: 'locked', place: 'China', lockedUntilDate: '2027-03-07' });

    await createBooking(owner.id, t.id, {
      type: 'hotel', title: 'Shanghai Hotel', startDatetime: '2027-03-04T15:00', endDatetime: '2027-03-06T11:00',
      originTz: 'Asia/Shanghai', destinationTz: 'Asia/Shanghai', detailsJson: { city: 'Shanghai', countryCode: 'CN' },
    });
    expect(window1(aiStatusFor(owner.id, now))).toMatchObject({ startDate: '2027-03-04', endDate: '2027-03-06' });
    // Seen locked, so it ends with the question, never straight back on (D-43-9).
    expect(aiStateFor(owner.id, now).state).toBe('paused');
  });

  it('does not name a trip whose destination has a country though none of its days do (D-43-12)', () => {
    backdate();
    const t = createTrip(owner.id, { title: 'Bare', startDate: '2027-03-01', endDate: '2027-03-03', destinations: [] }, { prewarmDiscovery: false }).trip;
    const now = new Date('2027-01-01T00:00:00Z');
    expect(aiStatusFor(owner.id, now).tripsWithoutCountry).toHaveLength(1);
    updateTrip(owner.id, t.id, { destinations: [{ city: 'Shanghai', countryCode: 'CN' }] });
    expect(getTripDetail(t.id, owner.id).days.map((d) => d.resolvedCountry ?? null)).toEqual([null, null, null]);
    const status = aiStatusFor(owner.id, now);
    expect(status.tripsWithoutCountry).toEqual([]);
    expect(window1(status)).toMatchObject({ startDate: '2027-03-01', endDate: '2027-03-03', place: 'China' });
  });

  it('gives no window for a trip with no country, and names it', () => {
    backdate();
    createTrip(owner.id, { title: 'Somewhere', startDate: '2027-03-01', endDate: '2027-03-03', destinations: ['Somewhere'] }, { prewarmDiscovery: false });
    const status = aiStatusFor(owner.id, new Date('2027-03-02T00:00:00Z'));
    expect(status.state).toBe('on');
    expect(status.upcoming).toEqual([]);
    expect(status.tripsWithoutCountry).toEqual([expect.objectContaining({ tripTitle: 'Somewhere' })]);
  });

  it('merges two touching trips into one lock while upcoming lists both', () => {
    backdate();
    trip(owner.id, { title: 'One', start: '2027-03-01', end: '2027-03-02', city: 'Shanghai', countryCode: 'CN' });
    trip(owner.id, { title: 'Two', start: '2027-03-03', end: '2027-03-04', city: 'Macau', countryCode: 'MO' });
    const now = new Date('2027-03-01T12:00:00Z');
    expect(aiStateFor(owner.id, now)).toMatchObject({ state: 'locked', lockedUntilDate: '2027-03-05', place: 'China and Macau' });
    expect(aiStatusFor(owner.id, now).upcoming.map((w) => w.tripTitle)).toEqual(['One', 'Two']);
  });
});

describe('people', () => {
  it('locks the owner and every collaborator, and nobody else', () => {
    backdate();
    const friend = addUser('friend');
    const stranger = addUser('stranger');
    const t = trip(owner.id, { start: '2027-03-01', end: '2027-03-02', city: 'Shanghai', countryCode: 'CN' });
    trip(friend, { title: 'Friend alone', start: '2027-03-01', end: '2027-03-02', city: 'Taipei', countryCode: 'TW' });
    inviteCollaborator(owner.id, t.id, 'friend');
    const now = new Date('2027-03-01T03:00:00Z');
    expect(aiStateFor(owner.id, now).state).toBe('locked');
    expect(aiStateFor(friend, now).state).toBe('locked');
    expect(aiStateFor(stranger, now).state).toBe('on');
  });

  it('refuses a missing or unknown actor', () => {
    for (const actor of [undefined, null, '', 'nobody']) {
      expect(() => isAiOn(actor)).toThrow('AI access needs the acting user');
      expect(() => assertAiAllowed(actor)).toThrow('AI access needs the acting user');
    }
  });
});

describe('the state', () => {
  it('goes on, locked, paused, and on again only when the person says so', async () => {
    await shanghaiThenTokyo();
    expect(aiStateFor(owner.id, new Date('2027-02-01T00:00:00Z')).state).toBe('on');

    clock('2027-02-05T00:00:00Z');
    expect(aiStateFor(owner.id)).toMatchObject({
      state: 'locked', reason: 'region', place: 'China', lockedUntil: '2027-02-08T16:00:00.000Z',
      lockedUntilDate: '2027-02-09', pausedSince: '2027-02-02T16:00:00.000Z', pausedSinceDate: '2027-02-03',
    });
    expect(() => resumeAi(owner.id)).toThrow(expect.objectContaining({ status: 409, code: 'ai_locked' }));
    expect(() => assertAiAllowed(owner.id)).toThrow('AI is paused while you are in China.');
    expect(pauseAi(owner.id).state).toBe('locked');

    vi.setSystemTime(new Date('2027-03-20T00:00:00Z'));
    expect(aiStateFor(owner.id)).toMatchObject({ state: 'paused', reason: 'region', place: 'China', pausedSince: '2027-02-02T16:00:00.000Z', pausedSinceDate: '2027-02-03' });
    expect(() => assertAiAllowed(owner.id)).toThrow('AI is paused until you confirm you have left China.');

    expect(resumeAi(owner.id)).toMatchObject({ state: 'on', reason: null, pausedSince: null, pausedSinceDate: null });
    expect(aiStateFor(owner.id).state).toBe('on');
  });

  it('asks after a window nobody saw', async () => {
    await shanghaiThenTokyo();
    expect(aiStateFor(owner.id, new Date('2027-02-20T00:00:00Z'))).toMatchObject({ state: 'paused', reason: 'region', place: 'China' });
  });

  it('keeps a lock that was seen when the trip is deleted (D-43-9)', async () => {
    const t = await shanghaiThenTokyo();
    clock('2027-02-05T00:00:00Z');
    sweepAiLocks();
    deleteTrip(owner.id, t.id);
    expect(aiStateFor(owner.id)).toMatchObject({ state: 'paused', reason: 'region', place: 'China', pausedSince: '2027-02-05T00:00:00.000Z', pausedSinceDate: null });
  });

  it('pauses by hand and comes back with the same person', () => {
    expect(pauseAi(owner.id)).toMatchObject({ state: 'paused', reason: 'manual', place: null });
    expect(() => assertAiAllowed(owner.id)).toThrow('You paused AI.');
    expect(resumeAi(owner.id).state).toBe('on');
  });

  it('sweeps past one person it cannot evaluate', () => {
    backdate();
    // Ids chosen so the broken account comes before the healthy one in either row order or id order.
    const insert = getDb().prepare("INSERT INTO users (id, username, password_hash, display_name, created_at) VALUES (?, ?, 'x', ?, ?)");
    insert.run('0-broken', 'broken', 'broken', 'not a date');
    insert.run('~later', 'later', 'later', '2026-01-01 00:00:00');
    trip('~later', { start: '2027-03-01', end: '2027-03-02', city: 'Shanghai', countryCode: 'CN' });
    sweepAiLocks(new Date('2027-03-01T03:00:00Z'));
    expect(console.error).toHaveBeenCalledWith('[ai] lock sweep failed user=%s:', '0-broken', expect.any(Error));
    expect(getDb().prepare("SELECT ai_pause_reason FROM users WHERE id = '~later'").get().ai_pause_reason).toBe('region');
  });
});

describe('the preview of an unsaved trip (D-43-15)', () => {
  const SHANGHAI = { city: 'Shanghai', countryCode: 'CN' };
  const TOKYO = { city: 'Tokyo', countryCode: 'JP' };
  const shown = (status) => status.upcoming.map(({ startDate, endDate, place }) => ({ startDate, endDate, place }));
  const everyRow = () => Object.fromEntries(getDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
    .map(({ name }) => [name, getDb().prepare(`SELECT * FROM "${name}"`).all()]));
  // The preview's answer, having checked that it left every row of every table as it was.
  const preview = (userId, input) => {
    const before = everyRow();
    const windows = previewLockWindows(userId, input);
    expect(everyRow()).toEqual(before);
    expect(getDb().inTransaction).toBe(false);
    return windows;
  };

  it.each([
    ['a trip to China', [SHANGHAI]],
    ['China first of two', [SHANGHAI, TOKYO]],
    ['China second of two', [TOKYO, SHANGHAI]],
    ['two locked places', [SHANGHAI, { city: 'Hong Kong', countryCode: 'HK' }]],
    ['no locked place', [TOKYO]],
    ['a place with no country', [{ city: 'Somewhere', countryCode: null }]],
  ])('says what saving a new trip then does: %s', (_, destinations) => {
    backdate();
    clock('2027-01-10T04:00:00Z');
    const input = { startDate: '2027-02-03', endDate: '2027-02-06', destinations };
    const windows = preview(owner.id, input);
    createTrip(owner.id, { title: 'Saved', ...input }, { prewarmDiscovery: false });
    expect(windows).toEqual(shown(aiStatusFor(owner.id)));
    expect(windows).toHaveLength(destinations.some((d) => ['CN', 'HK'].includes(d.countryCode)) ? 1 : 0);
  });

  it('counts the bookings read from a new trip\'s documents', async () => {
    backdate();
    clock('2027-01-10T04:00:00Z');
    const bookings = [
      { type: 'hotel', title: 'Shanghai Hotel', startDatetime: '2027-02-03T15:00', endDatetime: '2027-02-05T11:00', originTz: 'Asia/Shanghai', destinationTz: 'Asia/Shanghai', detailsJson: { city: 'Shanghai', countryCode: 'CN' } },
      { type: 'hotel', title: 'Tokyo Hotel', startDatetime: '2027-02-05T15:00', endDatetime: '2027-02-09T11:00', originTz: 'Asia/Tokyo', destinationTz: 'Asia/Tokyo', detailsJson: { city: 'Tokyo', countryCode: 'JP' } },
    ];
    const input = { startDate: '2027-02-03', endDate: '2027-02-09', destinations: [SHANGHAI, TOKYO] };
    const windows = preview(owner.id, { ...input, bookings });
    expect(windows).toEqual([{ startDate: '2027-02-03', endDate: '2027-02-05', place: 'China' }]);
    const saved = createTrip(owner.id, { title: 'Saved', ...input }, { prewarmDiscovery: false }).trip;
    for (const booking of bookings) await createBooking(owner.id, saved.id, booking);
    expect(windows).toEqual(shown(aiStatusFor(owner.id)));
  });

  it('says what saving an edit then does: a place added, the end moved, and both undone', async () => {
    backdate();
    clock('2027-01-10T04:00:00Z');
    const t = trip(owner.id, { start: '2027-02-03', end: '2027-02-06', city: 'Tokyo', countryCode: 'JP' });
    for (const edit of [
      { endDate: '2027-02-06', destinations: [TOKYO] },
      { endDate: '2027-02-06', destinations: [TOKYO, SHANGHAI] },
      { endDate: '2027-02-09', destinations: [TOKYO, SHANGHAI] },
      { endDate: '2027-02-04', destinations: [SHANGHAI] },
      { endDate: '2027-02-06', destinations: [TOKYO] },
    ]) {
      const windows = preview(owner.id, { tripId: t.id, startDate: '2027-02-03', ...edit });
      updateTrip(owner.id, t.id, edit, { prewarmDiscovery: false });
      expect(windows).toEqual(shown(aiStatusFor(owner.id)));
    }
  });

  it('stamps nobody, though the trip would lock today, and leaves AI on', () => {
    backdate();
    clock('2027-02-04T04:00:00Z');
    expect(preview(owner.id, { startDate: '2027-02-04', endDate: '2027-02-05', destinations: [SHANGHAI] }))
      .toEqual([{ startDate: '2027-02-04', endDate: '2027-02-05', place: 'China' }]);
    expect(aiStateFor(owner.id).state).toBe('on');
  });

  it('says nothing for a trip that is already over', () => {
    clock('2027-03-01T04:00:00Z');
    expect(preview(owner.id, { startDate: '2027-02-04', endDate: '2027-02-05', destinations: [SHANGHAI] })).toEqual([]);
  });

  it("refuses another person's trip, and a save that would be refused", () => {
    const t = trip(owner.id, { start: '2027-02-03', end: '2027-02-06', city: 'Shanghai', countryCode: 'CN' });
    const edit = { tripId: t.id, startDate: '2027-02-03', endDate: '2027-02-04', destinations: [SHANGHAI] };
    expect(() => preview(addUser('stranger'), edit)).toThrow(expect.objectContaining({ status: 404 }));
    getDb().prepare("INSERT INTO stops (day_id, title, type) SELECT id, 'Bund', 'experience' FROM days WHERE trip_id = ? AND date = '2027-02-06'").run(t.id);
    expect(() => preview(owner.id, edit)).toThrow(/Cannot shorten/);
  });

  it.each([
    ['a half-typed year', { startDate: '0002-12-24' }],
    ['a date that does not exist', { startDate: '2027-02-30' }],
    ['dates out of order', { endDate: '2027-02-01' }],
    ['no destinations list', { destinations: null }],
    ['bookings that are not objects', { bookings: ['x'] }],
  ])('refuses %s before touching the database', (_, change) => {
    const input = { startDate: '2027-02-03', endDate: '2027-02-06', destinations: [SHANGHAI], ...change };
    expect(() => preview(owner.id, input)).toThrow(expect.objectContaining({ status: 400 }));
  });
});

describe('held document reads', () => {
  function documentOn(userId, tripId, name) {
    const bookingId = getDb().prepare(
      "INSERT INTO bookings (trip_id, type, title, start_datetime, details_json) VALUES (?, 'hotel', ?, '2099-04-01T15:00', '{}') RETURNING id",
    ).get(tripId, name).id;
    return addAttachment(userId, bookingId, { mediaType: 'application/pdf', content: Buffer.from(`%PDF ${name}`).toString('base64') }).id;
  }
  const reads = () => getDb().prepare('SELECT COUNT(*) AS n FROM document_fact_reads').get().n;

  it('holds a paused uploader\'s document without spending budget, and reads it after resume', async () => {
    const friend = addUser('friend');
    const t = trip(owner.id, { start: '2099-04-01', end: '2099-04-03', city: 'Kyoto', countryCode: 'JP' });
    inviteCollaborator(owner.id, t.id, 'friend');
    const budget = config.documentReadsDailyBudget;
    config.documentReadsDailyBudget = 1;
    try {
      pauseAi(owner.id);
      const held = documentOn(owner.id, t.id, 'held');
      await documentReadsIdle();
      expect(reads()).toBe(0);
      expect(listTripFacts(t.id).readsHeld).toEqual([{ key: `attachment:${held}`, bookingIds: [expect.any(String)] }]);
      expect(requeueUnreadDocuments()).toBe(0);

      // The one read of the day is still there for somebody whose AI is on.
      documentOn(friend, t.id, 'friends');
      await documentReadsIdle();
      expect(reads()).toBe(1);
      expect(readDocumentFacts).toHaveBeenLastCalledWith(expect.objectContaining({ actor: friend }));

      config.documentReadsDailyBudget = 2;
      resumeAi(owner.id);
      expect(requeueUnreadDocuments({ reader: owner.id })).toBe(1);
      await documentReadsIdle();
      expect(readDocumentFacts).toHaveBeenLastCalledWith(expect.objectContaining({ actor: owner.id }));
      expect(listTripFacts(t.id).readsHeld).toEqual([]);
    } finally {
      config.documentReadsDailyBudget = budget;
    }
  });

  it('reads a document with no recorded uploader as the trip owner', async () => {
    const t = trip(owner.id, { start: '2099-04-01', end: '2099-04-03', city: 'Kyoto', countryCode: 'JP' });
    pauseAi(owner.id);
    documentOn(owner.id, t.id, 'old');
    await documentReadsIdle();
    getDb().prepare('UPDATE booking_attachments SET uploaded_by_user_id = NULL').run();
    expect(requeueUnreadDocuments()).toBe(0);
    resumeAi(owner.id);
    expect(requeueUnreadDocuments()).toBe(1);
    await documentReadsIdle();
    expect(readDocumentFacts).toHaveBeenCalledWith(expect.objectContaining({ actor: owner.id }));
  });

  it('reports nothing held while reading is switched off', async () => {
    const t = trip(owner.id, { start: '2099-04-01', end: '2099-04-03', city: 'Kyoto', countryCode: 'JP' });
    pauseAi(owner.id);
    documentOn(owner.id, t.id, 'off');
    await documentReadsIdle();
    config.documentFactsEnabled = false;
    expect(listTripFacts(t.id).readsHeld).toEqual([]);
  });
});

describe('the routes', () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/ai', aiRoutes);
    app.use('/api/trips', discoveryRoutes);
    app.get('/plain', (req, res, next) => next(Object.assign(new Error('nope'), { status: 400, code: 'something_else' })));
    app.use(errorHandler);
    server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    getDb().prepare("INSERT INTO auth_sessions (id, user_id, token, expires_at) VALUES ('s1', ?, 'token-1', datetime('now', '+1 day'))").run(owner.id);
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const call = async (method, path, body) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method, headers: { 'Content-Type': 'application/json', Cookie: 'auth_token=token-1' }, body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    return {
      status: response.status,
      json: response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : null,
      events: text.split('\n\n').filter((f) => f.startsWith('data: ')).map((f) => JSON.parse(f.slice(6))),
    };
  };

  it('status, pause and resume all answer the status object', async () => {
    const shape = ['state', 'reason', 'place', 'lockedUntil', 'lockedUntilDate', 'pausedSince', 'pausedSinceDate', 'upcoming', 'tripsWithoutCountry'];
    for (const [method, path, state] of [['GET', '/api/ai/status', 'on'], ['POST', '/api/ai/pause', 'paused'], ['POST', '/api/ai/resume', 'on']]) {
      const { status, json } = await call(method, path);
      expect(status).toBe(200);
      expect(Object.keys(json)).toEqual(shape);
      expect(json.state).toBe(state);
    }
  });

  it('previews an unsaved trip, saves nothing, and answers 400 to a form that is not ready', async () => {
    const year = new Date().getUTCFullYear() + 1;
    const body = { startDate: `${year}-03-01`, endDate: `${year}-03-04`, destinations: [{ city: 'Shanghai', countryCode: 'CN' }] };
    expect(await call('POST', '/api/ai/preview', body)).toMatchObject({
      status: 200, json: { windows: [{ startDate: `${year}-03-01`, endDate: `${year}-03-04`, place: 'China' }] },
    });
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM trips').get().n).toBe(0);
    expect((await call('POST', '/api/ai/preview', { ...body, endDate: '' })).status).toBe(400);
  });

  it('needs a signed-in user', async () => {
    expect((await fetch(`${baseUrl}/api/ai/status`)).status).toBe(401);
  });

  it('answers a resume during a lock with 409 and the status', async () => {
    trip(owner.id, { start: new Date().toISOString().slice(0, 10), end: new Date().toISOString().slice(0, 10), city: 'Shanghai', countryCode: 'CN' });
    const { status, json } = await call('POST', '/api/ai/resume');
    expect(status).toBe(409);
    expect(json).toMatchObject({ error: 'AI is paused while you are in China.', code: 'ai_locked', ai: { state: 'locked' } });
  });

  it("leaves every other error's body as it was", async () => {
    expect((await call('GET', '/plain')).json).toEqual({ error: 'nope' });
  });

  it('serves stored Discovery places to a paused person, and creates nothing for the rest', async () => {
    const t = trip(owner.id, { start: '2099-04-01', end: '2099-04-03', city: 'Kyoto', countryCode: 'JP' });
    const destinationId = getDb().prepare(
      "INSERT INTO discovery_destinations (city_key, country_code, display_name) VALUES ('kyoto', 'JP', 'Kyoto') RETURNING id",
    ).get().id;
    getDb().prepare(`
      INSERT INTO discovery_places (destination_id, category, name, normalized_name, description, provenance, status, batch, generated_at)
      VALUES (?, 'culture', 'Kinkakuji', 'kinkakuji', 'Gold', 'unverified', 'active', 0, datetime('now'))
    `).run(destinationId);
    pauseAi(owner.id);

    const stored = await call('POST', `/api/trips/${t.id}/discover`, { destination: 'Kyoto' });
    expect(stored.events.map((e) => e.type)).toEqual(['category', 'done']);
    expect(stored.events[1]).toMatchObject({ cached: true, notice: 'ai_paused', ai: { state: 'paused', reason: 'manual' } });

    const more = await call('POST', `/api/trips/${t.id}/discover`, { destination: 'Kyoto', more: true });
    expect(more.events).toEqual([expect.objectContaining({ type: 'error', code: 'ai_paused', message: 'You paused AI.' })]);

    vi.mocked(resolvePlace).mockClear();
    const unknown = await call('POST', `/api/trips/${t.id}/discover`, { destination: 'Nowhereville' });
    expect(unknown.events).toEqual([expect.objectContaining({ type: 'error', code: 'ai_paused' })]);
    expect(resolvePlace).not.toHaveBeenCalled();
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM discovery_destinations').get().n).toBe(1);
  });
});

describe('migration 043', () => {
  it('adds the columns, clears every existing user to its own run time, and changes no row count', () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, created_at TEXT);
      CREATE TABLE booking_attachments (id TEXT PRIMARY KEY, content BLOB);
      INSERT INTO users VALUES ('a', 'a', '2026-01-01 00:00:00'), ('b', 'b', '2026-01-01 00:00:00');
      INSERT INTO booking_attachments VALUES ('f', x'00');
    `);
    const before = new Date().toISOString();
    migration043(db);
    const users = db.prepare('SELECT * FROM users').all();
    expect(users).toHaveLength(2);
    for (const row of users) {
      expect(row.ai_cleared_at >= before).toBe(true);
      expect(row.ai_cleared_at).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
      expect([row.ai_paused_at, row.ai_pause_reason, row.ai_pause_place]).toEqual([null, null, null]);
    }
    expect(db.prepare('SELECT uploaded_by_user_id FROM booking_attachments').all()).toEqual([{ uploaded_by_user_id: null }]);
    db.close();
  });

  it('leaves a person with a past China trip on straight after it', () => {
    trip(owner.id, { start: '2026-02-01', end: '2026-02-05', city: 'Shanghai', countryCode: 'CN' });
    getDb().prepare('UPDATE users SET ai_cleared_at = ?').run(new Date().toISOString());
    expect(aiStateFor(owner.id).state).toBe('on');
  });
});
