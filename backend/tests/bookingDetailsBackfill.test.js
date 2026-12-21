import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import { planBackfill, applyBackfill, splitCabin } from '../scripts/bookingDetailsBackfill.js';

// Plan 40 W1b (D-40-15): the one-off production backfill. Exercises the exported plan/apply functions
// on a temp database seeded in the production London-trip shape; main() never runs under import.

const ID = {
  ek355: 'a1000000000000000000000000000355',
  ek007: 'a1000000000000000000000000000007',
  ek010: 'a1000000000000000000000000000010',
  ek352: 'a1000000000000000000000000000352',
  hotel: 'b1000000000000000000000000000001',
  sq125: 'c1000000000000000000000000000125',
  impHotel: 'c2000000000000000000000000000001',
  train: 'c3000000000000000000000000000001',
};

let tmpDir;
let db;
let tripId;

function insert(id, type, title, details, terminal = null) {
  db.prepare('INSERT INTO bookings (id, trip_id, type, title, terminal_or_station, details_json) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, tripId, type, title, terminal, typeof details === 'string' ? details : JSON.stringify(details));
}

const row = (id) => db.prepare('SELECT terminal_or_station, details_json FROM bookings WHERE id = ?').get(id);
const detailsOf = (id) => JSON.parse(row(id).details_json);
const allBookings = () => db.prepare('SELECT * FROM bookings ORDER BY id').all();

async function seed() {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-test-details-backfill-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
  db = getDb();
  db.prepare("INSERT INTO users (username, password_hash, display_name, is_admin) VALUES ('tester', 'x', 'Tester', 0)").run();
  const userId = db.prepare("SELECT id FROM users WHERE username = 'tester'").get().id;
  tripId = db.prepare(
    "INSERT INTO trips (title, owner_id, start_date, end_date) VALUES ('London', ?, '2027-01-01', '2027-01-10') RETURNING id",
  ).get(userId).id;

  insert(ID.ek355, 'flight', 'EK 355', {
    airlineName: 'Emirates', carrierCode: 'EK', flightNumber: '355', aircraft: 'Airbus A380-800', seat: '23K',
    class: 'Business Flex', transfer: 'Car to Changi T1',
    providerPayload: {
      departure: { terminal: '1', airport: { iata: 'SIN' } },
      arrival: { terminal: '3', airport: { iata: 'DXB' } },
    },
    provider: 'aerodatabox', lookupStatus: 'found',
  });
  insert(ID.ek007, 'flight', 'EK007', { seat: '23K', aircraft: 'A380', class: 'Business Flex' });
  insert(ID.ek010, 'flight', 'EK010', { seat: '12K', aircraft: '777', class: 'Business Flex' }, 'North');
  insert(ID.ek352, 'flight', 'EK352', { seat: '10F', aircraft: '777', class: 'Business Flex', transfer: 'Driver at Changi' });
  insert(ID.hotel, 'hotel', 'The Savoy', { room: 'Deluxe King', notes: 'Late check-in', city: 'London', placeId: 'x' });
  insert(ID.sq125, 'flight', 'SQ 125', {
    carrierCode: 'SQ', flightNumber: '125', seatClass: 'Economy',
    originStation: 'Kuala Lumpur International', destinationStation: 'Changi', note: 'arrives Terminal 1',
  });
  insert(ID.impHotel, 'hotel', 'Imported Hotel', { seatClass: 'Deluxe Room' });
  insert(ID.train, 'train', 'G8501', { seatClass: '二等座' });
}

beforeEach(seed);

afterEach(() => {
  getDb().close();
  rmSync(tmpDir, { recursive: true, force: true });
});

const changeOf = (plan, id) => plan.changes.find((c) => c.id === id);

describe('bookingDetailsBackfill', () => {
  it('a dry plan writes nothing', () => {
    const before = allBookings();
    const plan = planBackfill(db);
    expect(plan.changes.length).toBeGreaterThan(0);
    expect(allBookings()).toEqual(before);
  });

  it('renames flight class and seatClass to cabin, hotel room and seatClass to roomType, notes to note', () => {
    const plan = planBackfill(db);
    expect(JSON.parse(changeOf(plan, ID.ek007).after.detailsJson)).toMatchObject({ cabin: 'Business', fare: 'Flex' });
    expect(JSON.parse(changeOf(plan, ID.ek007).after.detailsJson).class).toBeUndefined();
    const sq = JSON.parse(changeOf(plan, ID.sq125).after.detailsJson);
    expect(sq.cabin).toBe('Economy');
    expect(sq.fare).toBeUndefined();
    expect(sq.seatClass).toBeUndefined();
    const hotel = JSON.parse(changeOf(plan, ID.hotel).after.detailsJson);
    expect(hotel.roomType).toBe('Deluxe King');
    expect(hotel.room).toBeUndefined();
    expect(hotel.note).toBe('Late check-in');
    expect(hotel.notes).toBeUndefined();
    expect(JSON.parse(changeOf(plan, ID.impHotel).after.detailsJson)).toEqual({ roomType: 'Deluxe Room' });
  });

  it('leaves a train seatClass alone', () => {
    const plan = planBackfill(db);
    expect(changeOf(plan, ID.train)).toBeUndefined();
    expect(plan.unlisted.find((u) => u.id === ID.train)).toBeUndefined();
  });

  it('appends transfer to note with a newline separator, once, and removes the key', () => {
    const plan = planBackfill(db);
    expect(JSON.parse(changeOf(plan, ID.ek355).after.detailsJson).note).toBe('Transfer: Car to Changi T1');
    expect(JSON.parse(changeOf(plan, ID.ek352).after.detailsJson).note).toBe('Transfer: Driver at Changi');
    expect(JSON.parse(changeOf(plan, ID.ek355).after.detailsJson).transfer).toBeUndefined();

    insert('d1000000000000000000000000000001', 'other', 'Taxi', { note: 'Meet at gate', transfer: 'Black cab' });
    insert('d1000000000000000000000000000002', 'other', 'Taxi 2', { note: 'a\nTransfer: Black cab', transfer: 'Black cab' });
    insert('d1000000000000000000000000000003', 'other', 'Taxi 3', { note: 'x', transfer: '  ' });
    const again = planBackfill(db);
    expect(JSON.parse(changeOf(again, 'd1000000000000000000000000000001').after.detailsJson).note)
      .toBe('Meet at gate\nTransfer: Black cab');
    expect(JSON.parse(changeOf(again, 'd1000000000000000000000000000002').after.detailsJson))
      .toEqual({ note: 'a\nTransfer: Black cab' });
    expect(JSON.parse(changeOf(again, 'd1000000000000000000000000000003').after.detailsJson)).toEqual({ note: 'x' });
  });

  it('takes the designator from the title when none is held, and leaves EK 355 alone', () => {
    const plan = planBackfill(db);
    const ek007 = JSON.parse(changeOf(plan, ID.ek007).after.detailsJson);
    expect(ek007.carrierCode).toBe('EK');
    expect(ek007.flightNumber).toBe('007');
    expect(ek007.airlineName).toBeUndefined();
    const ek355 = JSON.parse(changeOf(plan, ID.ek355).after.detailsJson);
    expect(ek355.carrierCode).toBe('EK');
    expect(ek355.flightNumber).toBe('355');
    expect(changeOf(plan, ID.ek355).lines.some((l) => l.startsWith('carrierCode') || l.startsWith('flightNumber'))).toBe(false);
  });

  it('lifts terminals from the stored provider payload; a held value wins', () => {
    const plan = planBackfill(db);
    expect(changeOf(plan, ID.ek355).after.terminalOrStation).toBe('1');
    expect(JSON.parse(changeOf(plan, ID.ek355).after.detailsJson).arrivalTerminal).toBe('3');
    expect(changeOf(plan, ID.ek010).after.terminalOrStation).toBe('North');

    insert('e1000000000000000000000000000001', 'flight', 'EK 001', {
      carrierCode: 'EK', flightNumber: '001', arrivalTerminal: '2',
      providerPayload: { departure: { terminal: 5 }, arrival: { terminal: '3' } },
    }, 'T4');
    const again = planBackfill(db);
    expect(changeOf(again, 'e1000000000000000000000000000001')).toBeUndefined();
  });

  it('numeric payload terminals are written as text', () => {
    insert('e1000000000000000000000000000002', 'flight', 'EK 002', {
      carrierCode: 'EK', flightNumber: '002', providerPayload: { departure: { terminal: 2 }, arrival: { terminal: 1 } },
    });
    const change = changeOf(planBackfill(db), 'e1000000000000000000000000000002');
    expect(change.after.terminalOrStation).toBe('2');
    expect(JSON.parse(change.after.detailsJson).arrivalTerminal).toBe('1');
  });

  it('removes an empty source key without creating the target, and merges an equal target', () => {
    insert('f1000000000000000000000000000001', 'flight', 'XX Empty', { class: '  ', cabin: undefined, seat: '1A' });
    insert('f1000000000000000000000000000002', 'flight', 'XX Equal', { class: 'Business', cabin: 'Business ' });
    insert('f1000000000000000000000000000003', 'flight', 'XX Both', { class: 'Business', seatClass: 'Business' });
    const plan = planBackfill(db);
    expect(JSON.parse(changeOf(plan, 'f1000000000000000000000000000001').after.detailsJson)).toEqual({ seat: '1A' });
    expect(JSON.parse(changeOf(plan, 'f1000000000000000000000000000002').after.detailsJson)).toEqual({ cabin: 'Business ' });
    expect(JSON.parse(changeOf(plan, 'f1000000000000000000000000000003').after.detailsJson)).toEqual({ cabin: 'Business' });
    expect(plan.conflicts).toEqual([]);
  });

  it('lists a different existing target as a conflict, and apply refuses and writes nothing', () => {
    insert('f2000000000000000000000000000001', 'flight', 'XX Clash', { class: 'Business', cabin: 'Economy' });
    insert('f2000000000000000000000000000002', 'hotel', 'Clash Hotel', { room: 'Suite', roomType: 'Double' });
    insert('f2000000000000000000000000000003', 'other', 'Clash Other', { notes: 'a', note: 'b' });
    insert('f2000000000000000000000000000004', 'flight', 'XX Two', { class: 'Business', seatClass: 'Economy' });
    const plan = planBackfill(db);
    const keyed = plan.conflicts.map((c) => `${c.bookingId}:${c.sourceKey}>${c.targetKey}`);
    expect(keyed).toEqual([
      'f2000000000000000000000000000001:class>cabin',
      'f2000000000000000000000000000002:room>roomType',
      'f2000000000000000000000000000003:notes>note',
      'f2000000000000000000000000000004:seatClass>cabin',
    ]);
    expect(plan.conflicts[0]).toMatchObject({ tripTitle: 'London', sourceValue: expect.any(String), targetValue: expect.any(String) });
    expect(plan.conflicts.every((c) => c.reason === 'different value')).toBe(true);
    const before = allBookings();
    expect(() => applyBackfill(db, plan)).toThrow(/conflict/);
    expect(allBookings()).toEqual(before);
    // The conflicting keys stay exactly as stored.
    expect(detailsOf('f2000000000000000000000000000001')).toEqual({ class: 'Business', cabin: 'Economy' });
  });

  it('splitCabin separates the cabin from the fare (D-40-18)', () => {
    expect(splitCabin('Business Flex')).toEqual({ cabin: 'Business', fare: 'Flex' });
    expect(splitCabin('Economy (X)')).toEqual({ cabin: 'Economy', fare: 'X' });
    expect(splitCabin('Business (I)')).toEqual({ cabin: 'Business', fare: 'I' });
    expect(splitCabin('Premium Economy Lite')).toEqual({ cabin: 'Premium Economy', fare: 'Lite' });
    expect(splitCabin('business')).toEqual({ cabin: 'business', fare: null });
    expect(splitCabin('First')).toEqual({ cabin: 'First', fare: null });
    expect(splitCabin('Businessclass')).toBeNull();
    // "class" and "cabin" name the cabin; they are never a fare.
    expect(splitCabin('Economy Class')).toEqual({ cabin: 'Economy Class', fare: null });
    expect(splitCabin('First-class')).toEqual({ cabin: 'First-class', fare: null });
    expect(splitCabin('Business Class (J)')).toEqual({ cabin: 'Business Class', fare: 'J' });
    expect(splitCabin('Economy Classic')).toEqual({ cabin: 'Economy', fare: 'Classic' });
    expect(splitCabin('Economy - Saver')).toEqual({ cabin: 'Economy', fare: 'Saver' });
    expect(splitCabin('Premium  Economy Lite')).toEqual({ cabin: 'Premium  Economy', fare: 'Lite' });
    expect(splitCabin('Economy2')).toBeNull();
    expect(splitCabin('Upper Class')).toBeNull();
    expect(splitCabin('J')).toBeNull();
  });

  it('splits Economy (X) into cabin and fare', () => {
    insert('f3000000000000000000000000000001', 'flight', 'XX Paren', { class: 'Economy (X)' });
    const change = changeOf(planBackfill(db), 'f3000000000000000000000000000001');
    expect(JSON.parse(change.after.detailsJson)).toEqual({ cabin: 'Economy', fare: 'X' });
    expect(change.lines).toContain('class -> cabin: "Economy", fare: "X"');
  });

  it('splits a combined cabin already held, with no source key', () => {
    insert('f3000000000000000000000000000002', 'flight', 'XX Held', { cabin: 'Business Flex' });
    insert('f3000000000000000000000000000003', 'flight', 'XX Held Same', { cabin: 'Business Flex', fare: 'flex' });
    const plan = planBackfill(db);
    const held = changeOf(plan, 'f3000000000000000000000000000002');
    expect(JSON.parse(held.after.detailsJson)).toEqual({ cabin: 'Business', fare: 'Flex' });
    expect(held.lines).toContain('cabin split: "Business Flex" -> cabin "Business", fare "Flex"');
    expect(JSON.parse(changeOf(plan, 'f3000000000000000000000000000003').after.detailsJson)).toEqual({ cabin: 'Business', fare: 'flex' });
    expect(plan.conflicts).toEqual([]);
  });

  it('a held fare that differs is a conflict, and apply refuses', () => {
    insert('f3000000000000000000000000000004', 'flight', 'XX Fare A', { class: 'Business Flex', fare: 'Saver' });
    insert('f3000000000000000000000000000005', 'flight', 'XX Fare B', { cabin: 'Business Flex', fare: 'Saver' });
    const plan = planBackfill(db);
    const keyed = plan.conflicts.map((c) => `${c.bookingId}:${c.sourceKey}>${c.targetKey}:${c.reason}`);
    expect(keyed).toEqual([
      'f3000000000000000000000000000004:class>fare:different value',
      'f3000000000000000000000000000005:cabin>fare:different value',
    ]);
    const before = allBookings();
    expect(() => applyBackfill(db, plan)).toThrow(/conflict/);
    expect(allBookings()).toEqual(before);
  });

  it('a class with no cabin word is a conflict, nothing is written, and a held unsplittable cabin is left alone', () => {
    insert('f3000000000000000000000000000006', 'flight', 'XX Upper', { class: 'Upper Class' });
    insert('f3000000000000000000000000000007', 'flight', 'XX Typed', { cabin: 'Upper Class' });
    const plan = planBackfill(db);
    expect(plan.conflicts).toEqual([expect.objectContaining({
      bookingId: 'f3000000000000000000000000000006', sourceKey: 'class', sourceValue: 'Upper Class',
      targetKey: 'cabin', targetValue: null, reason: 'no cabin word',
    })]);
    expect(changeOf(plan, 'f3000000000000000000000000000007')).toBeUndefined();
    const before = allBookings();
    expect(() => applyBackfill(db, plan)).toThrow(/conflict/);
    expect(allBookings()).toEqual(before);
    expect(detailsOf('f3000000000000000000000000000006')).toEqual({ class: 'Upper Class' });
  });

  it('lists unlisted keys and nothing else', () => {
    const plan = planBackfill(db);
    expect(plan.unlisted).toEqual([
      { id: ID.sq125, tripTitle: 'London', title: 'SQ 125', type: 'flight', keys: ['originStation', 'destinationStation'] },
    ]);
  });

  it('apply writes the expected rows, and a second run changes nothing', () => {
    applyBackfill(db, planBackfill(db));
    expect(detailsOf(ID.ek355)).toEqual({
      airlineName: 'Emirates', carrierCode: 'EK', flightNumber: '355', aircraft: 'Airbus A380-800', seat: '23K',
      cabin: 'Business', fare: 'Flex', note: 'Transfer: Car to Changi T1', arrivalTerminal: '3',
      providerPayload: {
        departure: { terminal: '1', airport: { iata: 'SIN' } },
        arrival: { terminal: '3', airport: { iata: 'DXB' } },
      },
      provider: 'aerodatabox', lookupStatus: 'found',
    });
    expect(row(ID.ek355).terminal_or_station).toBe('1');
    expect(detailsOf(ID.ek007)).toEqual({ seat: '23K', aircraft: 'A380', cabin: 'Business', fare: 'Flex', carrierCode: 'EK', flightNumber: '007' });
    expect(row(ID.ek010).terminal_or_station).toBe('North');
    expect(detailsOf(ID.ek352)).toEqual({
      seat: '10F', aircraft: '777', cabin: 'Business', fare: 'Flex', note: 'Transfer: Driver at Changi', carrierCode: 'EK', flightNumber: '352',
    });
    expect(detailsOf(ID.hotel)).toEqual({ city: 'London', placeId: 'x', roomType: 'Deluxe King', note: 'Late check-in' });
    expect(detailsOf(ID.train)).toEqual({ seatClass: '二等座' });

    const before = allBookings();
    const again = planBackfill(db);
    expect(again.changes).toEqual([]);
    expect(again.conflicts).toEqual([]);
    applyBackfill(db, again);
    expect(allBookings()).toEqual(before);
  });

  it('refuses when a row was edited after the plan was made, and writes nothing', () => {
    const plan = planBackfill(db);
    db.prepare('UPDATE bookings SET details_json = ? WHERE id = ?').run(JSON.stringify({ seat: '99Z', class: 'Y' }), ID.ek007);
    const before = allBookings();
    expect(() => applyBackfill(db, plan)).toThrow(/changed since the plan/);
    expect(allBookings()).toEqual(before);
  });

  it('leaves stops and every other column alone', () => {
    db.prepare("INSERT INTO days (id, trip_id, date, city) VALUES ('dd000000000000000000000000000001', ?, '2027-01-01', 'London')").run(tripId);
    db.prepare("INSERT INTO stops (id, day_id, booking_id, title, type, sort_order) VALUES ('55000000000000000000000000000001', 'dd000000000000000000000000000001', ?, 'EK 355', 'transit', 1)").run(ID.ek355);
    const stopsBefore = db.prepare('SELECT * FROM stops').all();
    const columnsBefore = db.prepare('SELECT id, trip_id, type, title FROM bookings ORDER BY id').all();
    applyBackfill(db, planBackfill(db));
    expect(db.prepare('SELECT * FROM stops').all()).toEqual(stopsBefore);
    expect(db.prepare('SELECT id, trip_id, type, title FROM bookings ORDER BY id').all()).toEqual(columnsBefore);
  });

  it('throws naming the booking when details_json is not an object', () => {
    insert('99000000000000000000000000000001', 'other', 'Bad', '[]');
    expect(() => planBackfill(db)).toThrow(/99000000000000000000000000000001/);
    db.prepare("UPDATE bookings SET details_json = '{nope' WHERE id = '99000000000000000000000000000001'").run();
    expect(() => planBackfill(db)).toThrow(/99000000000000000000000000000001/);
  });

  it('refuses a non-text value in a key it reads', () => {
    insert('99000000000000000000000000000002', 'flight', 'EK 9', { class: 5 });
    expect(() => planBackfill(db)).toThrow(/99000000000000000000000000000002.*class/);
  });
});
