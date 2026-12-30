// Plan 45 W1 (D-45-2, D-45-8): a trip is created, edited and shortened over MCP.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/placeResolver.js', () => ({ resolvePlace: vi.fn() }));
vi.mock('../src/services/unsplash.js', () => ({ selectPhoto: vi.fn().mockResolvedValue(null), trackDownload: vi.fn() }));
vi.mock('../src/services/claude.js', async (importOriginal) => ({
  ...(await importOriginal()),
  generatePhotoDescriptor: vi.fn().mockResolvedValue(null),
}));

import { getDb } from '../src/db/database.js';
import { resolvePlace } from '../src/services/placeResolver.js';
import { createBooking } from '../src/services/bookings.js';
import { listTripScopes, updateTrip } from '../src/services/trips.js';
import { addStop, codesOf, datesOf, dayId, draftCount, rowOf, startHarness, stopOfBooking, stopsOn } from './helpers/mcpHarness.js';

let h;
let trip;

const hotel = (overrides = {}) => ({
  type: 'hotel', title: 'Casa Demo', confirmationRef: 'DEMO05', startDatetime: '2099-05-13T15:00:00', endDatetime: '2099-05-14T11:00:00',
  destination: 'Porto', ...overrides,
});
const edit = (changes, bookings) => h.prepare({
  target: { tripId: trip.id, changes }, ...(bookings ? { bookings, source: { kind: 'manual' } } : {}),
});
const tripState = () => ({
  trip: rowOf('trips', trip.id),
  days: datesOf(trip.id),
  stops: getDb().prepare('SELECT * FROM stops ORDER BY id').all(),
  bookings: getDb().prepare('SELECT * FROM bookings ORDER BY id').all(),
});

beforeEach(async () => {
  resolvePlace.mockReset().mockResolvedValue({
    lat: 41.15, lng: -8.61, resolvedName: 'Somewhere', resolvedAddress: null, coordinateSystem: 'wgs84', coordinateSource: 'nominatim',
    locationStatus: 'resolved', confidence: 0.9, providerId: 'osm:1', countryCode: 'PT',
  });
  h = await startHarness();
  trip = h.makeTrip();
});
afterEach(() => h.stop());

describe('a trip with no booking (D-45-2)', () => {
  const newTrip = { title: 'Lisbon weekend', startDate: '2099-06-01', endDate: '2099-06-03', destinations: [{ city: 'Lisbon', countryCode: 'PT' }] };

  it('is created from the target alone, once', async () => {
    const preview = await h.prepare({ target: { newTrip } });
    expect(preview).toMatchObject({ applyAllowed: true, issues: [], bookings: [] });
    expect(preview.summary).toBe('Creates the trip "Lisbon weekend", Mon 1 Jun to Wed 3 Jun 2099, in Lisbon.');
    const applied = (await h.apply(preview.draftId)).structuredContent;
    expect(applied).toMatchObject({ status: 'applied', createdTrip: true, bookings: [], sourceDocument: { status: 'not_requested' } });
    expect(datesOf(applied.tripId)).toEqual(['2099-06-01', '2099-06-02', '2099-06-03']);
    expect((await h.apply(preview.draftId)).content[0].text).toBe('This draft was already applied, and nothing was written again. Created the trip "Lisbon weekend", Mon 1 Jun to Wed 3 Jun 2099.');
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM trips').get().n).toBe(2);

    const status = (await h.call('get_apply_status', { draftId: preview.draftId })).structuredContent;
    expect(status).toMatchObject({ draftStatus: 'applied', tripId: applied.tripId, tripUrl: `http://localhost:5174/trips/${applied.tripId}` });
  });

  it('names every missing field, takes null and [] alike, and refuses a date that does not exist', async () => {
    const empty = await h.prepare({ target: { newTrip: {} }, bookings: null, source: null });
    expect(empty.issues.map((i) => i.field)).toEqual(['newTrip.title', 'newTrip.startDate', 'newTrip.endDate', 'newTrip.destinations']);
    const impossible = await h.prepare({ target: { newTrip: { ...newTrip, startDate: '2099-02-30' } }, bookings: [] });
    expect(impossible.applyAllowed).toBe(false);
  });

  it('still needs a booking when the target changes nothing', async () => {
    expect(codesOf(await h.prepare({ target: { tripId: trip.id } }))).toEqual(['missing_required_field']);
    expect(codesOf(await h.prepare({ target: { tripId: trip.id, changes: {} } }))).toEqual(['nothing_to_apply']);
    expect(codesOf(await edit({ title: trip.title }))).toEqual(['nothing_to_apply']);
  });

  it('says a document sent with no booking is not stored', async () => {
    const preview = await h.prepare({ target: { newTrip }, source: { kind: 'pdf', sha256: 'd'.repeat(64) } });
    expect(codesOf(preview)).toEqual(['source_without_booking']);
    expect((await h.apply(preview.draftId)).structuredContent.sourceDocument).toEqual({ status: 'unsupported', reason: 'no_booking' });
  });

  it('refuses newTrip and changes together', async () => {
    expect(codesOf(await h.prepare({ target: { newTrip, changes: { title: 'x' } } }), 'blocker')).toEqual(['trip_change_invalid']);
  });
});

describe('a trip edited (D-45-2)', () => {
  it('changes title, dates and destinations in one draft', async () => {
    const preview = await edit({ title: 'Porto and Braga', endDate: '2099-05-16', destinations: [{ city: 'Porto', countryCode: 'PT' }, { city: 'Braga', countryCode: 'PT' }] });
    expect(preview.applyAllowed).toBe(true);
    expect(preview.plannedEffects).toEqual([{
      trip: {
        changes: [
          { field: 'title', from: 'Porto in May', to: 'Porto and Braga' },
          { field: 'endDate', from: '2099-05-14', to: '2099-05-16' },
          { field: 'destinations', from: ['Porto'], to: ['Porto', 'Braga'] },
        ],
        addedDates: ['2099-05-15', '2099-05-16'],
        droppedDays: [],
      },
    }]);
    expect(preview.summary).toContain('ends Sat 16 May 2099 (was Thu 14 May 2099)');
    const applied = await h.apply(preview.draftId);
    expect(applied.structuredContent.trip).toMatchObject({ addedDates: ['2099-05-15', '2099-05-16'], droppedDates: [] });
    expect(rowOf('trips', trip.id)).toMatchObject({ title: 'Porto and Braga', end_date: '2099-05-16' });
    expect(datesOf(trip.id)).toHaveLength(7);
    expect(listTripScopes(trip.id).map((s) => s.label)).toEqual(['Porto', 'Braga']);
    // The preview read again still says what it said.
    expect(applied.content[0].text).toContain('title "Porto and Braga" (was "Porto in May")');
  });

  it('refuses an empty title, an empty destination list, a bad date and an inverted range', async () => {
    const fields = async (changes) => (await edit(changes)).issues.filter((i) => i.severity === 'blocker').map((i) => i.field);
    expect(await fields({ title: ' ' })).toContain('target.changes.title');
    expect(await fields({ destinations: [] })).toContain('target.changes.destinations');
    expect(await fields({ endDate: '2099-02-30' })).toContain('target.changes.endDate');
    expect(await fields({ endDate: '2099-05-01' })).toContain('target.changes.endDate');
  });

  it('cannot reach a trip the user is not on', async () => {
    expect((await h.prepare({ target: { tripId: 'nope', changes: { title: 'x' } } })).error).toBe('not_found');
  });

  it('puts a new booking on a day the same draft adds, searched in that day\'s city', async () => {
    const preview = await edit({ endDate: '2099-05-16' }, [{ type: 'other', title: 'Fado night', startDatetime: '2099-05-16T20:00', showInItinerary: true }]);
    expect(preview.applyAllowed).toBe(true);
    resolvePlace.mockClear();
    const applied = (await h.apply(preview.draftId)).structuredContent;
    expect(stopOfBooking(applied.bookings[0].bookingId)).toMatchObject({ date: '2099-05-16' });
    expect(JSON.stringify(resolvePlace.mock.calls)).toContain('Porto');
    expect((await edit({ title: 'y' }, [hotel({ startDatetime: '2099-05-20T15:00', endDatetime: '2099-05-21T11:00' })])).applyAllowed).toBe(false);
  });

  it('moves a trip to later dates that do not touch the old ones, leaving no stray day', async () => {
    const preview = await edit({ startDate: '2099-05-20', endDate: '2099-05-22' });
    await h.apply(preview.draftId);
    expect(datesOf(trip.id)).toEqual(['2099-05-20', '2099-05-21', '2099-05-22']);
  });

  it('is stale after the trip is renamed in the app, and not after a stop is added to a day it keeps', async () => {
    const survives = await edit({ endDate: '2099-05-13' });
    addStop(trip.id, '2099-05-11', 'Added meanwhile');
    expect((await h.apply(survives.draftId)).structuredContent.status).toBe('applied');
    const goesStale = await edit({ endDate: '2099-05-12' });
    updateTrip(h.owner.id, trip.id, { title: 'Renamed' }, { prewarmDiscovery: false });
    expect((await h.apply(goesStale.draftId)).structuredContent.error).toBe('stale');
  });
});

describe('a trip shortened over days that hold stops (D-45-8)', () => {
  let market;
  let ribeira;
  let booking;

  beforeEach(async () => {
    addStop(trip.id, '2099-05-12', 'Kept stop');
    market = addStop(trip.id, '2099-05-13', 'Bolhao market', { note: 'Go early' });
    ribeira = addStop(trip.id, '2099-05-14', 'Ribeira walk');
    booking = await createBooking(h.owner.id, trip.id, hotel());
  });

  const answers = () => ({
    changes: {
      endDate: '2099-05-12',
      stops: [
        { action: 'move_stop', stopId: market.id, toDayId: dayId(trip.id, '2099-05-12'), position: 0 },
        { action: 'remove_stop', stopId: ribeira.id },
      ],
    },
    bookings: [{ bookingId: booking.id, startDatetime: '2099-05-11T15:00', endDatetime: '2099-05-12T11:00' }],
  });

  it('settles a native stop and a booking\'s own stop in one draft and one apply', async () => {
    const bookingStop = stopOfBooking(booking.id);
    const { changes, bookings } = answers();
    const preview = await edit(changes, bookings);
    expect(preview.applyAllowed).toBe(true);
    expect(preview.plannedEffects.at(-1).trip.droppedDays.map((day) => day.stops.map((s) => [s.title, s.answer]))).toEqual([
      [['Bolhao market', { action: 'moved', toDate: '2099-05-12' }], ['Casa Demo', { action: 'moved', toDate: '2099-05-11' }]],
      [['Ribeira walk', { action: 'removed' }]],
    ]);
    expect(preview.summary).toContain('"Bolhao market" moves to Tue 12 May');
    expect(preview.summary).toContain('"Ribeira walk" is removed');

    const applied = (await h.apply(preview.draftId)).structuredContent;
    expect(applied.trip).toMatchObject({ droppedDates: ['2099-05-13', '2099-05-14'], movedStopIds: [market.id], removedStopIds: [ribeira.id] });
    expect(datesOf(trip.id)).toEqual(['2099-05-10', '2099-05-11', '2099-05-12']);
    expect(stopsOn(trip.id, '2099-05-12').map((s) => s.title)).toEqual(['Bolhao market', 'Kept stop']);
    expect(rowOf('stops', market.id).note).toBe('Go early');
    expect(rowOf('stops', ribeira.id)).toBeUndefined();
    expect(stopOfBooking(booking.id)).toMatchObject({ id: bookingStop.id, date: '2099-05-11' });
  });

  it('takes a booking off the plan and keeps it', async () => {
    const { changes } = answers();
    const preview = await edit(changes, [{ bookingId: booking.id, showInItinerary: false }]);
    expect(preview.applyAllowed).toBe(true);
    await h.apply(preview.draftId);
    expect(stopOfBooking(booking.id)).toBeUndefined();
    expect(rowOf('bookings', booking.id)).toMatchObject({ show_in_itinerary: 0, title: 'Casa Demo' });
  });

  it('without answers returns every dropped stop and the days kept, and writes nothing at all', async () => {
    const before = tripState();
    const args = { idempotencyKey: 'shorten', target: { tripId: trip.id, changes: { endDate: '2099-05-12' } } };
    const result = await h.call('prepare_draft', args);
    expect(result.isError).toBeFalsy();
    const preview = result.structuredContent;
    expect(preview).toMatchObject({ draftId: null, applyAllowed: false });
    expect(preview.droppedDays.map((d) => [d.date, d.stops.map(({ answer: _a, ...stop }) => stop)])).toEqual([
      ['2099-05-13', [
        { stopId: market.id, title: 'Bolhao market', time: null, bookingLinked: false, bookingId: null },
        { stopId: stopOfBooking(booking.id).id, title: 'Casa Demo', time: '15:00', bookingLinked: true, bookingId: booking.id },
      ]],
      ['2099-05-14', [{ stopId: ribeira.id, title: 'Ribeira walk', time: null, bookingLinked: false, bookingId: null }]],
    ]);
    expect(preview.keptDays).toEqual(['2099-05-10', '2099-05-11', '2099-05-12'].map((date) => ({ dayId: dayId(trip.id, date), date })));
    expect(result.content[0].text).toContain('No draft was made');
    for (const title of ['Bolhao market', 'Casa Demo', 'Ribeira walk']) expect(result.content[0].text).toContain(title);
    expect(draftCount()).toBe(0);
    expect(tripState()).toEqual(before);

    // The same key is free for the call that answers.
    const { changes, bookings } = answers();
    const answered = await h.prepare({ ...args, target: { tripId: trip.id, changes }, bookings, source: { kind: 'manual' } });
    expect(answered.applyAllowed).toBe(true);
  });

  it('counts one stop left over, or a booking merely edited, as unanswered', async () => {
    const { changes, bookings } = answers();
    const partial = await edit({ ...changes, stops: changes.stops.slice(0, 1) }, bookings);
    expect(partial).toMatchObject({ draftId: null });
    expect(partial.issues.filter((i) => i.code === 'dropped_stop_unanswered').map((i) => i.stopId)).toEqual([ribeira.id]);
    const seatOnly = await edit(changes, [{ bookingId: booking.id, detailsJson: { roomType: 'Twin' } }]);
    expect(seatOnly).toMatchObject({ draftId: null });
    expect(codesOf(seatOnly)).toContain('dropped_stop_unanswered');
  });

  it('refuses any other operation, a kept stop, a dropped target day and a booking\'s own stop', async () => {
    const { changes, bookings } = answers();
    const kept = stopsOn(trip.id, '2099-05-12')[0];
    const codes = async (op) => codesOf(await edit({ ...changes, stops: [...changes.stops, op] }, bookings), 'blocker');
    expect(await codes({ action: 'remove_stop', stopId: kept.id })).toEqual(['stop_not_on_dropped_day']);
    expect((await codes({ action: 'remove_stop', stopId: stopOfBooking(booking.id).id })).length).toBeGreaterThan(0);
    const toDropped = await edit({ ...changes, stops: [{ action: 'move_stop', stopId: market.id, toDayId: dayId(trip.id, '2099-05-14') }, changes.stops[1]] }, bookings);
    expect(codesOf(toDropped)).toContain('target_day_dropped');
  });

  it('names a note that a removal deletes', async () => {
    const { changes, bookings } = answers();
    const preview = await edit({ ...changes, stops: [{ action: 'remove_stop', stopId: market.id }, changes.stops[1]] }, bookings);
    expect(preview.summary).toContain('Removing "Bolhao market" deletes its note');
  });

  it('is stale when a stop is added to a dropped day after the preview, and leaves the trip as it was', async () => {
    const { changes, bookings } = answers();
    const preview = await edit(changes, bookings);
    addStop(trip.id, '2099-05-14', 'Added in the app');
    const before = tripState();
    const applied = await h.apply(preview.draftId);
    expect(applied.isError).toBe(true);
    expect(applied.structuredContent.error).toBe('stale');
    expect(tripState()).toEqual(before);
    expect(rowOf('mcp_drafts', preview.draftId).status).toBe('stale');
  });

  it('is stale when that stop is added while the apply is under way', async () => {
    const { changes, bookings } = answers();
    const preview = await edit(changes, bookings);
    let before;
    resolvePlace.mockImplementationOnce(async () => {
      addStop(trip.id, '2099-05-14', 'Added in the app');
      before = tripState();
      return { lat: null, lng: null, locationStatus: 'unresolved' };
    });
    expect((await h.apply(preview.draftId)).structuredContent.error).toBe('stale');
    expect(tripState()).toEqual(before);
  });

  it('removes a stop the booking had adopted, instead of leaving it on a day that goes', async () => {
    addStop(trip.id, '2099-05-14', 'Second row', { bookingId: booking.id });
    const { changes, bookings } = answers();
    const preview = await edit(changes, [{ bookingId: booking.id, showInItinerary: false }]);
    expect(preview.applyAllowed).toBe(true);
    expect((await h.apply(preview.draftId)).structuredContent.status).toBe('applied');
    expect(datesOf(trip.id).at(-1)).toBe('2099-05-12');
    expect(bookings).toHaveLength(1);
  });

  it('shortens from the front as well', async () => {
    const early = addStop(trip.id, '2099-05-10', 'Arrival coffee');
    const preview = await edit({ startDate: '2099-05-11', stops: [{ action: 'move_stop', stopId: early.id, toDayId: dayId(trip.id, '2099-05-11') }] });
    await h.apply(preview.draftId);
    expect(datesOf(trip.id)[0]).toBe('2099-05-11');
    expect(rowOf('stops', early.id).day_id).toBe(dayId(trip.id, '2099-05-11'));
  });
});

describe('what a client is shown', () => {
  it('publishes the typed inputs, names no client and stays within the size the hosts take', async () => {
    const { tools } = await h.client.listTools();
    expect(tools).toHaveLength(9);
    const { properties, required } = tools.find((t) => t.name === 'prepare_draft').inputSchema;
    expect(required).toEqual(['idempotencyKey', 'target']);
    expect(Object.keys(properties.target.properties)).toEqual(['tripId', 'newTrip', 'changes']);
    expect(properties.target.properties.changes.properties.stops.items.properties.action.enum).toEqual(['move_stop', 'remove_stop']);
    expect(properties.bookings.items.properties).toHaveProperty('bookingId');
    const text = JSON.stringify(tools);
    expect(text).not.toMatch(/edward|claude|codex|chatgpt/i);
    expect(text.length).toBeLessThan(26_000);
  });
});
