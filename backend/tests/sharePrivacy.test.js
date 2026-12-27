// D-42-2, D-42-3 (Plan 42): the public share response is built from the written PUBLIC_SHARE_FIELDS list. These
// tests hold it three ways: by value (a distinct marker in every private place never reaches the response), by
// coverage (every named booking detail is either public or has a marker) and by shape (every object in the
// response carries only listed keys, whatever a later change adds to a source).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn().mockResolvedValue({
    lat: 51.5, lng: -0.12, resolvedName: 'Resolved Place', resolvedAddress: 'Some Address',
    coordinateSystem: 'wgs84', coordinateSource: 'nominatim', locationStatus: 'resolved',
    confidence: 0.9, providerId: 'osm:1', countryCode: 'GB',
  }),
}));
vi.mock('../src/services/unsplash.js', () => ({
  selectPhoto: vi.fn().mockResolvedValue(null),
  trackDownload: vi.fn(),
}));
vi.mock('../src/services/claude.js', () => ({
  generatePhotoDescriptor: vi.fn().mockResolvedValue(null),
}));

import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import * as authService from '../src/services/auth.js';
import { createTrip, listBookingsForTrip } from '../src/services/trips.js';
import { createBooking, updateBooking } from '../src/services/bookings.js';
import { createStop } from '../src/services/stops.js';
import { createShareLink, getSharedTrip, PUBLIC_SHARE_FIELDS } from '../src/services/share.js';
import { deriveJourneys } from '../src/services/journeys.js';
import { BOOKING_DETAILS } from '../src/services/bookingDetails.js';

let tmpDir;
let owner;

const M = (name) => `MARK_${name}_7f3`;

// The details that reach the page: the legDetails keys, plus the airline's name, which arrives only as the
// resolved `leg.airlineName` (D-40-6), never as `detailsJson.airlineName`.
const PUBLIC_DETAIL_KEYS = new Set([...PUBLIC_SHARE_FIELDS.legDetails, 'airlineName']);

// A marker for every named detail that is not public, keyed by the detail's own name.
const DETAIL_MARKERS = Object.fromEntries(
  Object.keys(BOOKING_DETAILS).filter((key) => !PUBLIC_DETAIL_KEYS.has(key)).map((key) => [key, M(`DETAIL_${key}`)]),
);

// Private places inside details_json that are not named details: a passenger name (Trippy has no field for one,
// so it can only be stored under an unlisted key), another unlisted key, and provider junk beside the two IATA codes.
const privateExtras = () => ({
  passengerName: M('PAX'),
  unlistedKey: M('UNLISTED'),
});
const providerPayload = (from, to) => ({
  departure: { airport: { iata: from, name: M('AIRPORTNAME') }, terminal: M('PTERM'), gate: M('PGATE') },
  arrival: { airport: { iata: to, name: M('AIRPORTNAME2') }, terminal: M('PTERM2') },
  status: M('PSTATUS'),
  passenger: M('PPAX'),
});

const stopOf = (bookingId) => getDb().prepare('SELECT * FROM stops WHERE booking_id = ?').get(bookingId);

async function seedTrip() {
  const trip = createTrip(owner.id, {
    title: 'London week',
    destinations: [{ city: 'London', countryCode: 'GB' }],
    startDate: '2099-11-01',
    endDate: '2099-11-12',
    travellers: M('TRAVELLERS'),
    interestTags: [M('TAG')],
    pace: M('PACE'),
  }).trip;

  const flightBase = {
    type: 'flight',
    bookingSource: M('SOURCE'),
    terminalOrStation: M('TERMINAL'),
  };
  const leg1 = await createBooking(owner.id, trip.id, {
    ...flightBase,
    title: 'EK 413',
    confirmationRef: M('CONFREF'),
    origin: 'SIN Singapore Changi',
    destination: 'DXB Dubai',
    startDatetime: '2099-11-02T08:00',
    endDatetime: '2099-11-02T11:30',
    originTz: 'Asia/Singapore',
    destinationTz: 'Asia/Dubai',
    detailsJson: {
      ...DETAIL_MARKERS, ...privateExtras(),
      airlineName: 'Emirates', carrierCode: 'EK', flightNumber: '413',
      providerPayload: providerPayload('SIN', 'DXB'),
    },
  });
  const leg2 = await createBooking(owner.id, trip.id, {
    ...flightBase,
    title: 'EK 7',
    confirmationRef: M('CONFREF'),
    origin: 'DXB Dubai',
    destination: 'LHR London Heathrow',
    startDatetime: '2099-11-02T14:00',
    endDatetime: '2099-11-02T18:30',
    originTz: 'Asia/Dubai',
    destinationTz: 'Europe/London',
    detailsJson: {
      ...DETAIL_MARKERS, ...privateExtras(),
      airlineName: 'Emirates', carrierCode: 'EK', flightNumber: '7',
      providerPayload: providerPayload('DXB', 'LHR'),
    },
  });
  const back = await createBooking(owner.id, trip.id, {
    ...flightBase,
    title: 'SQ 317',
    confirmationRef: M('CONFREF2'),
    origin: 'LHR London Heathrow',
    destination: 'SIN Singapore Changi',
    startDatetime: '2099-11-10T20:00',
    endDatetime: '2099-11-11T16:00',
    originTz: 'Europe/London',
    destinationTz: 'Asia/Singapore',
    detailsJson: {
      ...DETAIL_MARKERS, ...privateExtras(),
      carrierCode: 'SQ', flightNumber: '317',
      providerPayload: providerPayload('LHR', 'SIN'),
    },
  });
  const hotel = await createBooking(owner.id, trip.id, {
    type: 'hotel',
    title: 'The Langham London',
    confirmationRef: M('HOTELREF'),
    bookingSource: M('HOTELSOURCE'),
    destination: 'London',
    startDatetime: '2099-11-03T15:00',
    endDatetime: '2099-11-10T11:00',
    detailsJson: { ...DETAIL_MARKERS, ...privateExtras() },
  });
  const train = await createBooking(owner.id, trip.id, {
    type: 'train',
    title: 'GWR 1234',
    confirmationRef: M('TRAINREF'),
    bookingSource: M('TRAINSOURCE'),
    terminalOrStation: M('TRAINSTATION'),
    origin: 'London',
    destination: 'Bristol',
    startDatetime: '2099-11-05T09:00',
    endDatetime: '2099-11-05T10:45',
    detailsJson: {
      ...DETAIL_MARKERS, ...privateExtras(),
      trainNumber: '1234', originStation: 'London Paddington', destinationStation: 'Bristol Temple Meads',
    },
  });

  const days = getDb().prepare('SELECT id, date FROM days WHERE trip_id = ? ORDER BY date').all(trip.id);
  const dayOn = (date) => days.find((d) => d.date === date).id;
  const place = await createStop(owner.id, dayOn('2099-11-04'), {
    title: 'Borough Market', type: 'explore', time: '11:00', note: 'Go hungry, the stalls close at four.',
  });
  getDb().prepare('UPDATE stops SET unsplash_photo_url = ?, photo_attribution_json = ? WHERE id = ?').run(
    'https://images.example/borough.jpg',
    JSON.stringify({
      photographer: 'Ada Photo', photographerUrl: 'https://unsplash.example/@ada', unsplashUrl: 'https://unsplash.example/p/1',
      downloadLocation: M('DOWNLOAD'),
    }),
    place.id,
  );

  // Private data that lives beside a booking: a cost, a document, a document fact, a co-pilot message.
  const db = getDb();
  db.prepare(`
    INSERT INTO expenses (trip_id, booking_id, payer_user_id, title, note, category, amount, currency, expense_date)
    VALUES (?, ?, ?, ?, ?, 'transport', 9876543, 'USD', '2099-11-02')
  `).run(trip.id, leg1.id, owner.id, M('COSTTITLE'), M('COSTNOTE'));
  const attachmentId = db.prepare(`
    INSERT INTO booking_attachments (booking_id, media_type, filename, size_bytes, content, content_hash, source)
    VALUES (?, 'application/pdf', ?, 1, ?, 'h', 'manual') RETURNING id
  `).get(leg1.id, `${M('DOCNAME')}.pdf`, Buffer.from('x')).id;
  const readId = db.prepare(`
    INSERT INTO document_fact_reads (trip_id, booking_id, attachment_id, content_hash, model, prompt_version, status, fact_count, verified_count)
    VALUES (?, ?, ?, 'h', 'claude-haiku-5-5', '37.1', 'complete', 1, 1) RETURNING id
  `).get(trip.id, leg1.id, attachmentId).id;
  db.prepare(`
    INSERT INTO document_facts (read_id, trip_id, booking_id, attachment_id, kind, label, value, quote, page, verified_page, quote_verified, tz_source, confidence, position)
    VALUES (?, ?, ?, ?, 'deadline', ?, ?, ?, 1, 1, 1, 'none', 'high', 0)
  `).run(readId, trip.id, leg1.id, attachmentId, M('FACTLABEL'), M('FACTVALUE'), M('FACTQUOTE'));
  db.prepare("INSERT INTO copilot_messages (trip_id, user_id, role, content) VALUES (?, ?, 'user', ?)")
    .run(trip.id, owner.id, M('COPILOT'));

  // D-44-1 (Plan 44): a save is open to the trip's people, never to a stranger with the share link.
  db.prepare(`
    INSERT INTO saved_places (user_id, city_key, country_code, city_name, normalized_name, name, local_name,
      aliases_json, category, description, why_go, estimated_duration, opening_hours, provenance, copied_at, created_at)
    VALUES (?, 'london', 'GB', 'London', ?, ?, ?, ?, 'essentials', ?, ?, ?, ?, 'pending', ?, ?)
  `).run(owner.id, M('SAVEDKEY'), M('SAVEDNAME'), M('SAVEDLOCAL'), JSON.stringify([M('SAVEDALIAS')]), M('SAVEDTEXT'),
    M('SAVEDWHY'), M('SAVEDDURATION'), M('SAVEDHOURS'), '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z');

  const { token } = createShareLink(owner.id, trip.id);
  return { trip, token, leg1, leg2, back, hotel, train, place };
}

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-share-privacy-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  owner = authService.setup('share-owner', 'password123', 'Share Owner').user;
});

afterEach(() => {
  vi.clearAllMocks();
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

// The marker strings every private place holds (the details markers plus every other marker the fixture plants).
const ALL_MARKER_PREFIX = 'MARK_';
const OTHER_PRIVATE_VALUES = ['9876543'];

describe('by value: no private text reaches the public response', () => {
  it('holds no marker, and does hold the public values', async () => {
    const { token, trip, hotel } = await seedTrip();
    const shared = getSharedTrip(token);
    const text = JSON.stringify(shared);

    // The fixture really did plant the private values (a marker that was never stored proves nothing).
    const stored = JSON.stringify({
      bookings: getDb().prepare('SELECT * FROM bookings WHERE trip_id = ?').all(trip.id),
      stops: getDb().prepare('SELECT note FROM stops WHERE day_id IN (SELECT id FROM days WHERE trip_id = ?)').all(trip.id),
    });
    for (const marker of Object.values(DETAIL_MARKERS)) expect(stored).toContain(marker);
    const savedRows = JSON.stringify(getDb().prepare("SELECT * FROM saved_places WHERE city_key = 'london'").all());
    for (const name of ['KEY', 'NAME', 'LOCAL', 'ALIAS', 'TEXT', 'WHY', 'DURATION', 'HOURS']) {
      expect(savedRows).toContain(M(`SAVED${name}`));
    }
    expect(stored).toContain(M('CONFREF'));
    expect(stored).toContain(M('PAX'));
    expect(stopOf(hotel.id).note).toContain(M('HOTELREF'));

    expect(text).not.toContain(ALL_MARKER_PREFIX);
    for (const value of OTHER_PRIVATE_VALUES) expect(text).not.toContain(value);

    // Public values are present, so an empty response cannot pass.
    const byId = new Map(shared.legs.map((leg) => [leg.title, leg]));
    expect(byId.get('EK 413').detailsJson.providerPayload).toEqual({
      departure: { airport: { iata: 'SIN' } }, arrival: { airport: { iata: 'DXB' } },
    });
    expect(byId.get('EK 7').detailsJson.providerPayload.arrival.airport.iata).toBe('LHR');
    expect(byId.get('EK 413').detailsJson).toMatchObject({ carrierCode: 'EK', flightNumber: '413' });
    expect(byId.get('EK 413').airlineName).toBe('Emirates');
    expect(byId.get('GWR 1234').detailsJson).toMatchObject({
      trainNumber: '1234', originStation: 'London Paddington', destinationStation: 'Bristol Temple Meads',
    });
    expect(shared.trip.stays).toEqual([{ name: 'The Langham London', firstNight: '2099-11-03', nights: 7 }]);
    const stops = shared.days.flatMap((d) => d.stops);
    expect(stops.find((s) => s.title === 'Borough Market').photoAttribution).toEqual({
      photographer: 'Ada Photo', photographerUrl: 'https://unsplash.example/@ada', unsplashUrl: 'https://unsplash.example/p/1',
    });
  });

  it('never sends the trip travellers, pace or interest tags, or a map tile URL', async () => {
    const { token } = await seedTrip();
    const shared = getSharedTrip(token);
    expect(shared.trip).not.toHaveProperty('travellers');
    expect(shared.trip).not.toHaveProperty('pace');
    expect(shared.trip).not.toHaveProperty('interestTags');
    for (const day of shared.days) expect(Object.keys(day.mapConfig)).toEqual(['deepLinkProvider']);
    expect(JSON.stringify(shared)).not.toMatch(/tileUrl|maptiler|api[_-]?key/i);
  });
});

describe('every named booking detail is decided', () => {
  it('each key of BOOKING_DETAILS is either public or has a marker, never both', () => {
    for (const key of Object.keys(BOOKING_DETAILS)) {
      const isPublic = PUBLIC_DETAIL_KEYS.has(key);
      const hasMarker = Object.prototype.hasOwnProperty.call(DETAIL_MARKERS, key);
      expect(isPublic !== hasMarker, `${key} must be public or marked, and not both`).toBe(true);
    }
  });
});

// Each object's own entity, by the key that holds it. A key that holds an object with no entry here fails the walk.
const CHILD_ENTITY = {
  response: { trip: 'trip', days: 'day', legs: 'leg', journeys: 'journey' },
  trip: { scopes: 'scope', destinationsGeo: 'destinationGeo', stays: 'stay' },
  day: { mapConfig: 'dayMapConfig', stops: 'stop' },
  stop: { photoAttribution: 'photoAttribution' },
  leg: { detailsJson: 'legDetails' },
  legDetails: { providerPayload: 'providerPayload' },
  providerPayload: { departure: 'providerPayloadSide', arrival: 'providerPayloadSide' },
  providerPayloadSide: { airport: 'airport' },
  journey: { legs: 'journeyLeg', layovers: 'layover' },
};

function walk(value, entity, path, problems) {
  const allowed = PUBLIC_SHARE_FIELDS[entity];
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) problems.push(`${path}.${key} is not in PUBLIC_SHARE_FIELDS.${entity}`);
    const child = value[key];
    if (child === null || typeof child !== 'object') continue;
    const childEntity = CHILD_ENTITY[entity]?.[key];
    const items = Array.isArray(child) ? child : [child];
    for (const [index, item] of items.entries()) {
      const itemPath = Array.isArray(child) ? `${path}.${key}[${index}]` : `${path}.${key}`;
      if (item === null || typeof item !== 'object') continue;
      if (!childEntity) problems.push(`${itemPath} is an object at a position with no entity`);
      else walk(item, childEntity, itemPath, problems);
    }
  }
}

describe('by shape: every object carries only listed keys', () => {
  it('walks the whole response', async () => {
    const { token } = await seedTrip();
    const shared = getSharedTrip(token);
    const problems = [];
    walk(shared, 'response', 'response', problems);
    expect(problems).toEqual([]);
    // The walk reached the deep objects, so a pass is not an empty walk.
    expect(shared.legs.length).toBe(4);
    expect(shared.journeys.length).toBeGreaterThan(0);
    expect(shared.days.flatMap((d) => d.stops).length).toBeGreaterThan(0);
  });

  it('the walk itself fails on a key or object outside the list', () => {
    const problems = [];
    walk({ trip: { id: 'x', pace: 'fast' }, days: [{ stops: [{ id: 's', extra: { a: 1 } }] }], legs: [], journeys: [] }, 'response', 'r', problems);
    expect(problems.length).toBe(3);
  });

  it('a stop can never carry doneAt (Plan 41 adds stops.done_at, which is private)', () => {
    expect(PUBLIC_SHARE_FIELDS.stop).not.toContain('doneAt');
    expect(PUBLIC_SHARE_FIELDS.stop).not.toContain('done_at');
  });
});

describe('bookings that are not in the Plan', () => {
  it('a booking with its itinerary tick off contributes no stop, leg, journey or text', async () => {
    const { trip, token } = await seedTrip();
    const hidden = await createBooking(owner.id, trip.id, {
      type: 'flight', title: M('HIDDENTITLE'), confirmationRef: M('HIDDENREF'), showInItinerary: false,
      origin: 'LHR London', destination: 'AMS Amsterdam',
      startDatetime: '2099-11-07T08:00', endDatetime: '2099-11-07T10:00',
      detailsJson: { carrierCode: 'KL', flightNumber: '1002', providerPayload: providerPayload('LHR', 'AMS') },
    });
    expect(stopOf(hidden.id)).toBeUndefined();
    const shared = getSharedTrip(token);
    expect(shared.legs.map((l) => l.id)).not.toContain(hidden.id);
    expect(JSON.stringify(shared)).not.toContain(hidden.id);
    expect(JSON.stringify(shared)).not.toContain('AMS');
    expect(JSON.stringify(shared)).not.toContain('1002');
  });

  it('a journey with one leg hidden never references the hidden leg', async () => {
    const { leg1, leg2, token, trip } = await seedTrip();
    await updateBooking(owner.id, leg2.id, { showInItinerary: false });
    const shared = getSharedTrip(token);
    expect(shared.legs.map((l) => l.id)).not.toContain(leg2.id);
    expect(shared.legs.map((l) => l.id)).toContain(leg1.id);
    const text = JSON.stringify(shared.journeys);
    expect(text).not.toContain(leg2.id);
    expect(shared.journeys.every((j) => !j.legIds.includes(leg2.id))).toBe(true);
    // The stored trip still holds the hidden leg, so the day geography keeps reading it (F-42-15).
    expect(listBookingsForTrip(trip.id).map((b) => b.id)).toContain(leg2.id);
  });
});

describe('journeys', () => {
  it('match deriveJourneys over the trip transport bookings when every leg is shown', async () => {
    const { trip, token, leg1, leg2 } = await seedTrip();
    const shared = getSharedTrip(token);
    const transport = listBookingsForTrip(trip.id).filter((b) => ['flight', 'train', 'bus', 'ferry'].includes(b.type));
    expect(shared.journeys).toEqual(deriveJourneys(transport));
    const joined = shared.journeys.find((j) => j.legIds.length === 2);
    expect(joined.legIds).toEqual([leg1.id, leg2.id]);
  });
});

describe('booking stops', () => {
  it('sends the hotel without a check-in time, no booking notes, and a place note in full', async () => {
    const { token, hotel, leg1, train, place } = await seedTrip();
    const shared = getSharedTrip(token);
    const stops = shared.days.flatMap((d) => d.stops);
    const byBooking = (b) => stops.find((s) => s.title === b.title);

    // The stored hotel stop does hold a time and a reference note; neither is sent.
    expect(stopOf(hotel.id).time).toBe('15:00');
    expect(byBooking(hotel).time).toBeNull();
    for (const booking of [hotel, leg1, train]) {
      expect(stopOf(booking.id).note).toBeTruthy();
      expect(byBooking(booking).note).toBeNull();
    }

    // A leg's stop names its booking; a hotel's and a place's stop do not carry the key at all.
    expect(byBooking(leg1).bookingId).toBe(leg1.id);
    expect(byBooking(train).bookingId).toBe(train.id);
    expect(byBooking(hotel)).not.toHaveProperty('bookingId');
    const placeStop = stops.find((s) => s.id === place.id);
    expect(placeStop).not.toHaveProperty('bookingId');
    expect(placeStop.note).toBe('Go hungry, the stalls close at four.');
    expect(placeStop).toMatchObject({ coordinateSystem: 'wgs84', countryCode: 'GB' });
  });

  it('gives every day its deep-link provider and nothing else of the map config', async () => {
    const { token } = await seedTrip();
    for (const day of getSharedTrip(token).days) {
      expect(day.mapConfig).toEqual({ deepLinkProvider: 'google' });
    }
  });
});
