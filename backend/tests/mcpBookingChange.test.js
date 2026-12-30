// Plan 45 W1 (D-45-1): a saved booking is changed in place over MCP.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/placeResolver.js', () => ({ resolvePlace: vi.fn() }));
vi.mock('../src/services/unsplash.js', () => ({ selectPhoto: vi.fn().mockResolvedValue(null), trackDownload: vi.fn() }));
vi.mock('../src/services/claude.js', async (importOriginal) => ({
  ...(await importOriginal()),
  generatePhotoDescriptor: vi.fn().mockResolvedValue(null),
}));

import { getDb } from '../src/db/database.js';
import { resolvePlace } from '../src/services/placeResolver.js';
import { createBooking, updateBooking } from '../src/services/bookings.js';
import { createExpense } from '../src/services/expenses.js';
import { addAttachment } from '../src/services/attachments.js';
import { codesOf, draftCount, rowOf, startHarness, stopOfBooking } from './helpers/mcpHarness.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

let h;
let trip;

const flight = (overrides = {}) => ({
  type: 'flight', title: 'TP1337', confirmationRef: 'DEMO04', bookingSource: 'Example Air',
  startDatetime: '2099-05-11T09:00:00', endDatetime: '2099-05-11T11:20:00', origin: 'LHR', destination: 'OPO',
  originTz: 'Europe/London', destinationTz: 'Europe/Lisbon', terminalOrStation: '2',
  detailsJson: { seat: '14A', cabin: 'Economy' }, ...overrides,
});
const hotel = (overrides = {}) => ({
  type: 'hotel', title: 'Casa Demo', confirmationRef: 'DEMO05', startDatetime: '2099-05-11T15:00:00', endDatetime: '2099-05-13T11:00:00',
  destination: 'Porto', ...overrides,
});
const save = (input) => createBooking(h.owner.id, trip.id, input);
const change = (bookings, extra = {}) => h.prepare({ target: { tripId: trip.id }, bookings, source: { kind: 'manual' }, ...extra });

beforeEach(async () => {
  resolvePlace.mockReset().mockResolvedValue({
    lat: 41.15, lng: -8.61, resolvedName: 'Somewhere', resolvedAddress: null, coordinateSystem: 'wgs84', coordinateSource: 'nominatim',
    locationStatus: 'resolved', confidence: 0.9, providerId: 'osm:1', countryCode: 'PT',
  });
  h = await startHarness();
  trip = h.makeTrip();
});
afterEach(() => h.stop());

describe('a booking changed in place (D-45-1)', () => {
  it('retimes a flight in one draft and one apply, keeping the arrival, the document, the cost and the stop', async () => {
    const booking = await save(flight());
    const stop = stopOfBooking(booking.id);
    const attachment = await addAttachment(h.owner.id, booking.id, { filename: 'pass.png', mediaType: 'image/png', content: PNG.toString('base64') });
    const { expense } = await createExpense(h.owner.id, trip.id, { description: 'Flight', amount: 90, currency: 'EUR', category: 'transport', bookingId: booking.id, expenseDate: '2099-05-11' });

    const preview = await change([{ bookingId: booking.id, startDatetime: '2099-05-11T08:15' }]);
    expect(preview.applyAllowed).toBe(true);
    expect(preview.plannedEffects).toEqual([{
      bookingIndex: 0, bookingId: booking.id,
      changes: [{ field: 'startDatetime', from: '2099-05-11T09:00:00', to: '2099-05-11T08:15:00' }],
      stop: { willCreate: false, action: 'kept', stopId: stop.id, date: '2099-05-11' },
    }]);
    expect(preview.summary).toContain('departs 8:15 am (was 9:00 am)');
    expect(preview.summary).toContain('The arrival time was not given and stays 11:20 am.');
    expect(preview.bookings[0]).not.toHaveProperty('sent');
    expect(rowOf('bookings', booking.id).start_datetime).toBe('2099-05-11T09:00:00');

    const applied = await h.apply(preview.draftId);
    expect(applied.structuredContent).toMatchObject({ status: 'applied', bookings: [{ bookingId: booking.id, stopId: stop.id, changed: true, documentCount: 1 }] });
    expect(applied.content[0].text).toBe('Changed "TP1337", in the plan on Mon 11 May 2099.');
    expect(rowOf('bookings', booking.id)).toMatchObject({ start_datetime: '2099-05-11T08:15:00', end_datetime: '2099-05-11T11:20:00', confirmation_ref: 'DEMO04', terminal_or_station: '2' });
    expect(JSON.parse(rowOf('bookings', booking.id).details_json)).toMatchObject({ seat: '14A', cabin: 'Economy' });
    expect(stopOfBooking(booking.id)).toMatchObject({ id: stop.id, time: '08:15' });
    expect(rowOf('booking_attachments', attachment.id).booking_id).toBe(booking.id);
    expect(rowOf('expenses', expense.id).booking_id).toBe(booking.id);
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM bookings').get().n).toBe(1);

    const again = await h.apply(preview.draftId);
    expect(again.structuredContent.status).toBe('already_applied');
  });

  it('moves the same stop when the date changes', async () => {
    const booking = await save(flight());
    const stop = stopOfBooking(booking.id);
    const preview = await change([{ bookingId: booking.id, startDatetime: '2099-05-12T09:00', endDatetime: '2099-05-12T11:20' }]);
    expect(preview.plannedEffects[0].stop).toEqual({ willCreate: false, action: 'moved', stopId: stop.id, fromDate: '2099-05-11', date: '2099-05-12' });
    await h.apply(preview.draftId);
    expect(stopOfBooking(booking.id)).toMatchObject({ id: stop.id, date: '2099-05-12' });
  });

  it('keeps a null or absent field, clears one sent as "", and does both inside detailsJson', async () => {
    const booking = await save(flight());
    const preview = await change([{ bookingId: booking.id, terminalOrStation: '', bookingSource: null, detailsJson: { seat: '', cabin: null, note: 'Window please' } }]);
    expect(preview.plannedEffects[0].changes).toEqual([
      { field: 'terminalOrStation', from: '2', to: null },
      { field: 'detailsJson.seat', from: '14A', to: null },
      { field: 'detailsJson.note', from: null, to: 'Window please' },
    ]);
    await h.apply(preview.draftId);
    const row = rowOf('bookings', booking.id);
    expect(row).toMatchObject({ terminal_or_station: null, booking_source: 'Example Air' });
    const details = JSON.parse(row.details_json);
    expect(details).toMatchObject({ cabin: 'Economy', note: 'Window please' });
    expect(details).not.toHaveProperty('seat');
  });

  it('refuses another trip\'s booking and an unknown one alike', async () => {
    const other = h.makeTrip({ title: 'Elsewhere' });
    const foreign = await createBooking(h.owner.id, other.id, hotel());
    for (const bookingId of [foreign.id, 'nope']) {
      const preview = await change([{ bookingId, title: 'Changed' }]);
      expect(codesOf(preview, 'blocker')).toEqual(['booking_not_found']);
      expect(JSON.stringify(preview)).not.toContain('Casa Demo');
    }
  });

  it('refuses a new type, a cost, a cleared required field, a bad date and the same booking twice', async () => {
    const booking = await save(flight());
    const blockers = async (...entries) => codesOf(await change(entries.map((entry) => ({ bookingId: booking.id, ...entry }))), 'blocker');
    expect(await blockers({ type: 'train' })).toEqual(['type_cannot_change']);
    expect(await blockers({ cost: { amount: 1 }, title: 'TP1338' })).toEqual(['cost_not_accepted']);
    expect(await blockers({ destination: '' })).toEqual(['missing_required_field']);
    expect(await blockers({ startDatetime: 'soon' })).toEqual(['invalid_datetime']);
    expect(await blockers({ startDatetime: '2099-05-11T13:00' })).toEqual(['end_before_start']);
    expect(await blockers({ startDatetime: '2099-06-01T09:00', endDatetime: '2099-06-01T11:00' })).toEqual(['outside_trip_dates']);
    expect(await blockers({ terminalOrStation: '1' }, { terminalOrStation: '3' })).toEqual(['duplicate_booking_change']);
  });

  it('refuses an apply on a blocked change and writes nothing', async () => {
    const booking = await save(flight());
    const preview = await change([{ bookingId: booking.id, type: 'train', terminalOrStation: '9' }]);
    const applied = await h.apply(preview.draftId);
    expect(applied.structuredContent.error).toBe('apply_refused');
    expect(rowOf('bookings', booking.id).terminal_or_station).toBe('2');
  });

  it('needs no source for a change, and still needs one for a new booking', async () => {
    const booking = await save(flight());
    const entry = { bookingId: booking.id, terminalOrStation: '9' };
    const preview = await h.prepare({ target: { tripId: trip.id }, bookings: [entry] });
    expect(preview).toMatchObject({ applyAllowed: true, issues: [] });
    expect((await h.apply(preview.draftId)).structuredContent.sourceDocument).toEqual({ status: 'not_requested' });
    const mixed = await h.prepare({ target: { tripId: trip.id }, bookings: [entry, hotel()] });
    expect(mixed.issues.filter((i) => i.severity === 'blocker').map((i) => i.field)).toEqual(['source.kind']);
  });

  it('says so when nothing changes', async () => {
    const booking = await save(flight());
    expect(codesOf(await change([{ bookingId: booking.id, terminalOrStation: '2' }]))).toEqual(['no_changes']);
  });

  it('drops the old address\'s own evidence when a hotel moves, so its pin follows the new address', async () => {
    const booking = await save(hotel({ detailsJson: { placeId: 'demo-place', lat: 41.1, lng: -8.6, formattedAddress: 'Rua Velha 1', city: 'Porto', countryCode: 'PT', roomType: 'Double' } }));
    const preview = await change([{ bookingId: booking.id, destination: 'Rua Nova 2, Porto' }]);
    await h.apply(preview.draftId);
    const details = JSON.parse(rowOf('bookings', booking.id).details_json);
    expect(details).toEqual({ city: 'Porto', countryCode: 'PT', roomType: 'Double' });
  });

  it('warns when a kept title or zone no longer matches what changed', async () => {
    const booking = await save(flight());
    resolvePlace.mockResolvedValue({ lat: null, lng: null, locationStatus: 'unresolved' });
    const preview = await change([{ bookingId: booking.id, detailsJson: { flightNumber: '1339' }, destination: 'MAD' }]);
    expect(preview.issues.filter((i) => i.code === 'related_field_kept').map((i) => i.field)).toEqual(['destinationTz', 'title']);
  });

  it('attaches a document to a changed booking', async () => {
    const booking = await save(flight());
    const preview = await change([{ bookingId: booking.id }], { source: { kind: 'pdf', sha256: 'c'.repeat(64), mediaType: 'application/pdf', sizeBytes: 10 } });
    expect(preview).toMatchObject({ applyAllowed: true, issues: [] });
    const applied = await h.apply(preview.draftId);
    expect(applied.structuredContent.sourceDocument.status).toBe('pending_upload');
    expect(getDb().prepare('SELECT booking_id FROM mcp_upload_tickets').get().booking_id).toBe(booking.id);
  });
});

describe('what makes a change stale', () => {
  it('an edit of the booking does; another booking does not', async () => {
    const booking = await save(flight());
    const survives = await change([{ bookingId: booking.id, terminalOrStation: '5' }]);
    const other = await save(hotel());
    await updateBooking(h.owner.id, other.id, { title: 'Casa Demo II' });
    expect((await h.apply(survives.draftId)).structuredContent.status).toBe('applied');

    const goesStale = await change([{ bookingId: booking.id, terminalOrStation: '6' }]);
    await updateBooking(h.owner.id, booking.id, { confirmationRef: 'DEMO06' });
    expect((await h.apply(goesStale.draftId)).structuredContent.error).toBe('stale');
    expect(rowOf('bookings', booking.id).terminal_or_station).toBe('5');
  });

  it('an edit made while the apply is looking places up does too', async () => {
    const booking = await save(hotel());
    const preview = await change([{ bookingId: booking.id, destination: 'Rua Nova 2, Porto' }]);
    resolvePlace.mockImplementationOnce(async () => {
      getDb().prepare("UPDATE bookings SET title = 'Edited in the app' WHERE id = ?").run(booking.id);
      return { lat: null, lng: null, locationStatus: 'unresolved' };
    });
    expect((await h.apply(preview.draftId)).structuredContent.error).toBe('stale');
    expect(rowOf('bookings', booking.id)).toMatchObject({ title: 'Edited in the app', destination: 'Porto' });
    expect(rowOf('mcp_drafts', preview.draftId).status).toBe('stale');
  });
});

describe('replacing a booking (F-45-3)', () => {
  it('applies the replacement after the old copy is deleted, in either order of preparing', async () => {
    for (const deleteFirst of [true, false]) {
      const old = await save(flight());
      const prepareDelete = async () => (await h.call('prepare_delete', { idempotencyKey: `del-${deleteFirst}`, bookingId: old.id })).structuredContent;
      let del = deleteFirst ? await prepareDelete() : null;
      const add = await change([flight({ startDatetime: '2099-05-12T08:15', endDatetime: '2099-05-12T10:35' })]);
      expect(codesOf(add, 'warning')).toContain('duplicate_confirmation_ref');
      del ??= await prepareDelete();
      expect((await h.apply(del.draftId)).structuredContent.status).toBe('applied');
      expect((await h.apply(add.draftId)).structuredContent.status).toBe('applied');
      const left = getDb().prepare('SELECT id, start_datetime FROM bookings').all();
      expect(left).toHaveLength(1);
      expect(left[0].start_datetime).toBe('2099-05-12T08:15:00');
      getDb().prepare('DELETE FROM bookings').run();
    }
  });

  it('is still stale when an unrelated booking changes', async () => {
    const add = await change([flight()]);
    await save(hotel());
    expect((await h.apply(add.draftId)).structuredContent.error).toBe('stale');
  });
});

describe('a mixed draft', () => {
  it('changes one booking and adds another in one apply, judging the new one against the change', async () => {
    const booking = await save(flight());
    const preview = await change([
      { bookingId: booking.id, confirmationRef: 'DEMO07', startDatetime: '2099-05-12T09:00', endDatetime: '2099-05-12T11:20' },
      flight(),
    ]);
    expect(codesOf(preview)).not.toContain('duplicate_confirmation_ref');
    const applied = await h.apply(preview.draftId);
    expect(applied.structuredContent.bookings.map((b) => Boolean(b.changed))).toEqual([true, false]);
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM bookings').get().n).toBe(2);
  });

  it('writes neither when the second write fails', async () => {
    const booking = await save(flight());
    const preview = await change([{ bookingId: booking.id, terminalOrStation: '9' }, hotel()]);
    getDb().exec("CREATE TRIGGER refuse BEFORE INSERT ON bookings BEGIN SELECT RAISE(ABORT, 'refused'); END");
    await h.apply(preview.draftId).catch(() => {});
    expect(rowOf('bookings', booking.id).terminal_or_station).toBe('2');
    expect(rowOf('mcp_drafts', preview.draftId).status).toBe('pending');
  });
});

describe('a repeated prepare call', () => {
  it('returns the first preview even after the trip moved on, and refuses another kind\'s key', async () => {
    const booking = await save(flight());
    const args = { idempotencyKey: 'same', target: { tripId: trip.id }, bookings: [{ bookingId: booking.id, terminalOrStation: '9' }], source: { kind: 'manual' } };
    const first = await h.prepare(args);
    await h.apply(first.draftId);
    const second = await h.prepare(args);
    const summary = `This draft was already applied, and nothing was written again. What it asked for: ${first.summary}`;
    expect(second).toEqual({ ...first, draftStatus: 'applied', reused: true, summary });
    expect(draftCount()).toBe(1);

    await h.call('prepare_delete', { idempotencyKey: 'delete-key', bookingId: booking.id });
    expect((await h.prepare({ ...args, idempotencyKey: 'delete-key' })).error).toBe('idempotency_key_in_use');
  });
});

describe('the app\'s own booking edit is unchanged', () => {
  it('stores "" as sent, keeps null and absent fields, and replaces detailsJson whole', async () => {
    const booking = await save(flight());
    await updateBooking(h.owner.id, booking.id, { terminalOrStation: '', bookingSource: null, detailsJson: { cabin: 'Business' } });
    const row = rowOf('bookings', booking.id);
    expect(row).toMatchObject({ terminal_or_station: '', booking_source: 'Example Air', confirmation_ref: 'DEMO04' });
    expect(JSON.parse(row.details_json)).toEqual({ cabin: 'Business', carrierCode: 'TP', flightNumber: '1337' });
  });
});
