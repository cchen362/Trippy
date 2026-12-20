import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';

// Only external I/O is mocked (geocoding, Unsplash, the Haiku photo descriptor). Validation,
// resolve, write and the transaction run for real against a temp SQLite DB.
vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn().mockResolvedValue({
    lat: 30.0, lng: 120.0, resolvedName: 'Resolved Place', resolvedAddress: 'Some Address',
    coordinateSystem: 'wgs84', coordinateSource: 'nominatim', locationStatus: 'resolved',
    confidence: 0.9, providerId: 'osm:1', countryCode: 'CN',
  }),
}));
vi.mock('../src/services/unsplash.js', () => ({
  selectPhoto: vi.fn().mockResolvedValue(null),
  trackDownload: vi.fn(),
}));
vi.mock('../src/services/claude.js', () => ({
  generatePhotoDescriptor: vi.fn().mockResolvedValue({ photoQuery: 'descriptor query', sceneType: 'generic' }),
}));

import { resolvePlace } from '../src/services/placeResolver.js';
import { selectPhoto } from '../src/services/unsplash.js';
import { generatePhotoDescriptor } from '../src/services/claude.js';
import {
  COPILOT_RULES,
  MCP_RULES,
  validateOperations,
  resolveOperations,
  writeOperations,
} from '../src/services/itineraryOps.js';

let tmpDir;
let userId;
let tripId;
let otherTripId;
let day1;
let day2;
let day3;
let otherDay;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-itinerary-ops-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  const db = getDb();
  userId = db.prepare(`
    INSERT INTO users (username, password_hash, display_name, is_admin)
    VALUES ('owner', 'hash', 'Owner', 1) RETURNING id
  `).get().id;
  const makeTrip = (title) => db.prepare(`
    INSERT INTO trips (title, owner_id, start_date, end_date, travellers, interest_tags, pace, status)
    VALUES (?, ?, '2027-01-23', '2027-01-25', 'couple', '[]', 'moderate', 'upcoming') RETURNING id
  `).get(title, userId).id;
  tripId = makeTrip('Trip A');
  otherTripId = makeTrip('Trip B');
  const makeDay = (trip, date) => db.prepare('INSERT INTO days (trip_id, date, city) VALUES (?, ?, \'City A\') RETURNING id').get(trip, date).id;
  day1 = makeDay(tripId, '2027-01-23');
  day2 = makeDay(tripId, '2027-01-24');
  day3 = makeDay(tripId, '2027-01-25');
  otherDay = makeDay(otherTripId, '2027-01-23');
});

afterAll(() => {
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

function insertStop({ dayId, title, sortOrder, bookingId = null, type = 'experience' }) {
  return getDb().prepare(`
    INSERT INTO stops (day_id, title, type, sort_order, booking_id)
    VALUES (?, ?, ?, ?, ?) RETURNING id
  `).get(dayId, title, type, sortOrder, bookingId).id;
}

function bookingLinkedStop(dayId, title, sortOrder) {
  const bookingId = getDb().prepare("INSERT INTO bookings (trip_id, type, title) VALUES (?, 'hotel', ?) RETURNING id").get(tripId, title).id;
  return insertStop({ dayId, title, sortOrder, bookingId, type: 'hotel' });
}

function dayOrder(dayId) {
  return getDb().prepare('SELECT id FROM stops WHERE day_id = ? ORDER BY sort_order ASC, created_at ASC').all(dayId).map((r) => r.id);
}

function dayTitles(dayId) {
  return getDb().prepare('SELECT title FROM stops WHERE day_id = ? ORDER BY sort_order ASC, created_at ASC').all(dayId).map((r) => r.title);
}

const addOp = (extra = {}, stop = {}) => ({
  action: 'add_stop', dayId: day1, stop: { title: 'New place', type: 'food', ...stop }, ...extra,
});

function codes(result) {
  return result.issues.map((i) => i.code);
}

describe('validateOperations under MCP_RULES', () => {
  it('accepts a plain add_stop and states a fact-only empty-set message', () => {
    expect(validateOperations([addOp()], tripId, MCP_RULES)).toEqual({ ok: true });
    const empty = validateOperations([], tripId, MCP_RULES);
    expect(empty.reason).toBe('A draft must contain at least one operation.');
    expect(empty.issues[0].code).toBe('no_operations');
  });

  it('refuses transit for MCP but accepts it for the co-pilot', () => {
    const op = addOp({}, { type: 'transit' });
    const mcp = validateOperations([op], tripId, MCP_RULES);
    expect(mcp.ok).toBe(false);
    expect(codes(mcp)).toEqual(['invalid_type']);
    expect(validateOperations([op], tripId, COPILOT_RULES)).toEqual({ ok: true });
  });

  it('refuses an unknown key and a co-pilot-only field', () => {
    const r = validateOperations([
      addOp({ bogus: 1 }),
      { action: 'update_stop', stopId: insertStop({ dayId: day1, title: 'U', sortOrder: 90 }), fields: { estimatedCost: '5' } },
    ], tripId, MCP_RULES);
    expect(codes(r)).toEqual(['unexpected_field', 'field_not_allowed']);
  });

  it('refuses targets in another trip', () => {
    const foreignStop = insertStop({ dayId: otherDay, title: 'Foreign', sortOrder: 1 });
    const r = validateOperations([
      { action: 'remove_stop', stopId: foreignStop },
      addOp({ dayId: otherDay }),
      { action: 'order_day', dayId: otherDay, order: [] },
    ], tripId, MCP_RULES);
    expect(codes(r)).toEqual(['stop_not_in_trip', 'day_not_in_trip', 'day_not_in_trip']);
  });

  it('refuses to change a booking-linked stop and states a fact', () => {
    const linked = bookingLinkedStop(day3, 'Hotel X', 1);
    const r = validateOperations([
      { action: 'remove_stop', stopId: linked },
      { action: 'move_stop', stopId: linked, toDayId: day1 },
      { action: 'update_stop', stopId: linked, fields: { title: 'Renamed' } },
    ], tripId, MCP_RULES);
    expect(codes(r)).toEqual(['booking_linked', 'booking_linked', 'booking_linked']);
    expect(r.reason).toBe('Operation 1 (remove_stop) targets a booking-linked stop; its content, day and existence cannot change over MCP, and order_day may only reposition it.');
    const copilot = validateOperations([{ action: 'remove_stop', stopId: linked }], tripId, COPILOT_RULES);
    expect(copilot.reason).toBe('Operation 1 (remove_stop) targets a booking-linked stop. Manage bookings in Logistics.');
  });

  it('refuses two operations on one stop', () => {
    const stopId = insertStop({ dayId: day1, title: 'Twice', sortOrder: 91 });
    const r = validateOperations([
      { action: 'update_stop', stopId, fields: { note: 'a' } },
      { action: 'remove_stop', stopId },
    ], tripId, MCP_RULES);
    expect(codes(r)).toEqual(['duplicate_stop_operation']);
    expect(r.issues[0].operationIndex).toBe(1);
    expect(validateOperations([
      { action: 'update_stop', stopId, fields: { note: 'a' } },
      { action: 'remove_stop', stopId },
    ], tripId, COPILOT_RULES).ok).toBe(true);
  });

  it('reports every issue of a draft, not just the first', () => {
    const r = validateOperations([
      addOp({ ref: '', position: -1 }, { duration: 5, photoQuery: 3, locationQuery: '  ' }),
      addOp({}, { time: '25:00' }),
    ], tripId, MCP_RULES);
    expect(codes(r)).toEqual([
      'invalid_ref', 'invalid_position', 'invalid_duration', 'invalid_location_query', 'invalid_photo_query', 'invalid_time',
    ]);
  });

  it('refuses a placeId combined with a stop field the catalogue supplies', () => {
    const r = validateOperations([addOp({ placeId: 999999 }, { locationQuery: 'Somewhere', photoQuery: 'x' })], tripId, MCP_RULES);
    expect(codes(r)).toEqual(['place_unknown', 'place_id_conflicts_with_stop_field', 'place_id_conflicts_with_stop_field']);
  });

  it('refuses duplicate refs', () => {
    const r = validateOperations([addOp({ ref: 'a' }), addOp({ ref: 'a' })], tripId, MCP_RULES);
    expect(codes(r)).toEqual(['duplicate_ref']);
  });

  describe('order_day', () => {
    it('refuses an order that omits, repeats or invents a stop', () => {
      const a = insertStop({ dayId: day2, title: 'o-a', sortOrder: 1 });
      const b = insertStop({ dayId: day2, title: 'o-b', sortOrder: 2 });
      const omit = validateOperations([{ action: 'order_day', dayId: day2, order: [a] }], tripId, MCP_RULES);
      expect(codes(omit)).toEqual(['order_omits_stop']);
      const repeat = validateOperations([{ action: 'order_day', dayId: day2, order: [a, a, b] }], tripId, MCP_RULES);
      expect(codes(repeat)).toEqual(['order_repeats_entry']);
      const unknown = validateOperations([{ action: 'order_day', dayId: day2, order: [a, b, 'no-such-stop'] }], tripId, MCP_RULES);
      expect(codes(unknown)).toEqual(['order_unknown_stop']);
      const unknownRef = validateOperations([{ action: 'order_day', dayId: day2, order: [a, b, { ref: 'zzz' }] }], tripId, MCP_RULES);
      expect(codes(unknownRef)).toEqual(['order_unknown_ref']);
      expect(validateOperations([{ action: 'order_day', dayId: day2, order: [b, a] }], tripId, MCP_RULES).ok).toBe(true);
    });

    it('refuses a removed stop in the order and accepts an omitted removed stop', () => {
      const day = day2;
      const ids = dayOrder(day);
      const [first, ...rest] = ids;
      const withRemoved = validateOperations([
        { action: 'remove_stop', stopId: first },
        { action: 'order_day', dayId: day, order: ids },
      ], tripId, MCP_RULES);
      expect(codes(withRemoved)).toEqual(['order_unknown_stop']);
      expect(validateOperations([
        { action: 'remove_stop', stopId: first },
        { action: 'order_day', dayId: day, order: rest },
      ], tripId, MCP_RULES).ok).toBe(true);
    });

    it('requires a ref for an add onto an ordered day and refuses a position beside the order', () => {
      const ids = dayOrder(day2);
      const noRef = validateOperations([
        addOp({ dayId: day2 }),
        { action: 'order_day', dayId: day2, order: ids },
      ], tripId, MCP_RULES);
      expect(codes(noRef)).toContain('ref_required_for_ordered_day');
      const conflict = validateOperations([
        addOp({ dayId: day2, ref: 'n', position: 0 }),
        { action: 'order_day', dayId: day2, order: [{ ref: 'n' }, ...ids] },
      ], tripId, MCP_RULES);
      expect(codes(conflict)).toEqual(['position_conflicts_with_order_day']);
      const moved = insertStop({ dayId: day1, title: 'mover', sortOrder: 92 });
      const moveConflict = validateOperations([
        { action: 'move_stop', stopId: moved, toDayId: day2, position: 0 },
        { action: 'order_day', dayId: day2, order: [moved, ...ids] },
      ], tripId, MCP_RULES);
      expect(codes(moveConflict)).toEqual(['position_conflicts_with_order_day']);
      expect(validateOperations([
        { action: 'move_stop', stopId: moved, toDayId: day2 },
        { action: 'order_day', dayId: day2, order: [moved, ...ids] },
      ], tripId, MCP_RULES).ok).toBe(true);
    });

    it('allows listing a booking-linked stop, and refuses two orders for one day', () => {
      const linked = bookingLinkedStop(day3, 'Hotel Y', 1);
      const ids = dayOrder(day3);
      expect(ids).toContain(linked);
      expect(validateOperations([{ action: 'order_day', dayId: day3, order: [...ids].reverse() }], tripId, MCP_RULES).ok).toBe(true);
      const twice = validateOperations([
        { action: 'order_day', dayId: day3, order: ids },
        { action: 'order_day', dayId: day3, order: ids },
      ], tripId, MCP_RULES);
      expect(codes(twice)).toEqual(['duplicate_order_day']);
    });

    it('is not an action the co-pilot has', () => {
      const r = validateOperations([{ action: 'order_day', dayId: day2, order: [] }], tripId, COPILOT_RULES);
      expect(codes(r)).toEqual(['unknown_action']);
    });
  });
});

describe('resolveOperations and writeOperations', () => {
  it('refuses to write outside a transaction', async () => {
    const resolved = await resolveOperations({ userId, tripId, operations: [], rules: MCP_RULES });
    expect(() => writeOperations(getDb(), userId, resolved)).toThrow(/transaction/);
  });

  it('adds at a position, orders a day with a booking-linked stop among new refs, and re-resolves a location', async () => {
    const db = getDb();
    const linked = bookingLinkedStop(day1, 'Hotel Z', 1);
    const before = dayOrder(day1);
    const target = insertStop({ dayId: day1, title: 'Old name', sortOrder: 50 });

    // add with a position, on a day that is not ordered
    const addAtZero = [
      { action: 'add_stop', dayId: day2, ref: 'first', position: 0, stop: { title: 'Placed first', type: 'food', duration: '1h', lat: 1.5, lng: 2.5 } },
    ];
    expect(validateOperations(addAtZero, tripId, MCP_RULES).ok).toBe(true);
    let resolved = await resolveOperations({ userId, tripId, operations: addAtZero, rules: MCP_RULES });
    let result = db.transaction(() => writeOperations(db, userId, resolved))();
    expect(result.createdStops).toHaveLength(1);
    expect(result.createdStops[0].ref).toBe('first');
    expect(dayTitles(day2)[0]).toBe('Placed first');
    const created = db.prepare('SELECT * FROM stops WHERE id = ?').get(result.createdStops[0].stopId);
    expect(created.duration).toBe('1h');
    // the 'mcp' tag sent the client's coordinates to the resolver instead of trusting them
    expect(resolvePlace).toHaveBeenCalled();
    expect(created.coordinate_source).not.toBe('mcp');

    // order a day: booking-linked stop between two new refs, an update that re-resolves location
    const ops = [
      { action: 'update_stop', stopId: target, fields: { title: 'New name', locationQuery: 'A different place' } },
      { action: 'add_stop', dayId: day1, ref: 'x', stop: { title: 'X', type: 'explore' } },
      { action: 'add_stop', dayId: day1, ref: 'y', stop: { title: 'Y', type: 'food' } },
      { action: 'order_day', dayId: day1, order: [{ ref: 'x' }, linked, { ref: 'y' }, ...before.filter((id) => id !== linked), target] },
    ];
    const v = validateOperations(ops, tripId, MCP_RULES);
    expect(v).toEqual({ ok: true });
    resolvePlace.mockClear();
    resolved = await resolveOperations({ userId, tripId, operations: ops, rules: MCP_RULES });
    expect(resolvePlace.mock.calls.some(([arg]) => arg.queryText === 'A different place')).toBe(true);
    result = db.transaction(() => writeOperations(db, userId, resolved))();
    expect(result.orderedDayIds).toEqual([day1]);
    expect(result.updatedStopIds).toEqual([target]);
    const xId = result.createdStops.find((c) => c.ref === 'x').stopId;
    const yId = result.createdStops.find((c) => c.ref === 'y').stopId;
    const order = dayOrder(day1);
    expect(order[0]).toBe(xId);
    expect(order[1]).toBe(linked);
    expect(order[2]).toBe(yId);
    expect(order[order.length - 1]).toBe(target);
    expect(db.prepare('SELECT title FROM stops WHERE id = ?').get(target).title).toBe('New name');
    // the booking-linked stop was only repositioned
    expect(db.prepare('SELECT title, booking_id FROM stops WHERE id = ?').get(linked).title).toBe('Hotel Z');
  });

  it('moves with no position to the end of the target day', async () => {
    const db = getDb();
    const mover = insertStop({ dayId: day1, title: 'Mover', sortOrder: 60 });
    const ops = [{ action: 'move_stop', stopId: mover, toDayId: day3 }];
    expect(validateOperations(ops, tripId, MCP_RULES).ok).toBe(true);
    const resolved = await resolveOperations({ userId, tripId, operations: ops, rules: MCP_RULES });
    const result = db.transaction(() => writeOperations(db, userId, resolved))();
    expect(result.movedStopIds).toEqual([mover]);
    const order = dayOrder(day3);
    expect(order[order.length - 1]).toBe(mover);
  });

  it('calls the photo descriptor only for the co-pilot rules', async () => {
    generatePhotoDescriptor.mockClear();
    const ops = [addOp({ dayId: day2 }, { title: 'Descriptor probe' })];
    await resolveOperations({ userId, tripId, operations: ops, rules: MCP_RULES });
    expect(generatePhotoDescriptor).not.toHaveBeenCalled();
    await resolveOperations({ userId, tripId, operations: ops, rules: COPILOT_RULES });
    expect(generatePhotoDescriptor).toHaveBeenCalledTimes(1);
  });

  it('gives no two stops of one batch the same photo', async () => {
    // Every search returns the same ranked list, as Unsplash does for similar queries; only excludeIds
    // moves a stop off a photo another stop of the batch already holds.
    const ranked = ['photo-a', 'photo-b', 'photo-c'];
    selectPhoto.mockImplementation(async ({ excludeIds }) => {
      const id = ranked.find((candidate) => !excludeIds.includes(candidate));
      return id ? { id, url: `https://img.test/${id}`, photographer: 'P', photographerUrl: 'u', unsplashUrl: 'u', downloadLocation: 'd' } : null;
    });
    try {
      const ops = [
        addOp({ dayId: day2 }, { title: 'Tower of London', type: 'explore' }),
        addOp({ dayId: day2 }, { title: 'Tower Bridge', type: 'explore' }),
        addOp({ dayId: day2 }, { title: 'Borough Market', type: 'explore' }),
      ];
      const resolved = await resolveOperations({ userId, tripId, operations: ops, rules: MCP_RULES });
      const ids = resolved.resolvedAdds.map((add) => add.data.photo.photoId);
      expect(ids).toEqual(['photo-a', 'photo-b', 'photo-c']);
    } finally {
      selectPhoto.mockReset();
      selectPhoto.mockResolvedValue(null);
    }
  });

  it('stops between stops when aborted and reports progress', async () => {
    const ops = [addOp({}, { title: 'p1' }), addOp({}, { title: 'p2' })];
    const progress = [];
    await resolveOperations({ userId, tripId, operations: ops, rules: MCP_RULES, onProgress: async (p) => { progress.push(p); } });
    expect(progress).toEqual([{ done: 1, total: 2 }, { done: 2, total: 2 }]);
    const controller = new AbortController();
    controller.abort();
    await expect(resolveOperations({ userId, tripId, operations: ops, rules: MCP_RULES, signal: controller.signal }))
      .rejects.toMatchObject({ message: 'cancelled', code: 'cancelled' });
  });
});
