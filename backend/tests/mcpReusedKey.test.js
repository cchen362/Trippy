// F-45-36 (Plan 45): an idempotencyKey names one request of one token. The same request again gets its own draft back;
// anything else under that key is refused, so a preview never shows, or applies, something that was not asked for.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/placeResolver.js', () => ({
  resolvePlace: vi.fn().mockResolvedValue({
    lat: 41.15, lng: -8.61, resolvedName: 'Porto', resolvedAddress: 'Porto', coordinateSystem: 'wgs84', coordinateSource: 'nominatim',
    locationStatus: 'resolved', confidence: 0.9, providerId: 'osm:1', countryCode: 'PT',
  }),
}));
vi.mock('../src/services/unsplash.js', () => ({ selectPhoto: vi.fn().mockResolvedValue(null), trackDownload: vi.fn() }));

vi.mock('../src/services/claude.js', async (importOriginal) => ({
  ...(await importOriginal()),
  generatePhotoDescriptor: vi.fn().mockResolvedValue(null),
}));

import { getDb } from '../src/db/database.js';
import { createBooking } from '../src/services/bookings.js';
import { resolvePlace } from '../src/services/placeResolver.js';
import { draftCount, rowOf, startHarness, stopsOn } from './helpers/mcpHarness.js';

const KEY = 'porto-trip-change';
const NEW_TRIP = { title: 'Porto in June', startDate: '2099-06-01', endDate: '2099-06-04', destinations: [{ city: 'Porto', countryCode: 'PT' }] };

let h;
let trip;

const hotel = (title) => ({ type: 'hotel', title, startDatetime: '2099-05-11T15:00:00', endDatetime: '2099-05-12T11:00:00', destination: 'Porto' });
const callAs = (client, name, args) => client.callTool({ name, arguments: { idempotencyKey: KEY, ...args } });
const refused = (result, words) => {
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toEqual({ error: 'idempotency_key_in_use' });
  expect(result.content[0].text).toContain(words);
};

beforeEach(async () => {
  h = await startHarness();
  trip = h.makeTrip();
  resolvePlace.mockClear();
});
afterEach(() => h.stop());

describe('two assistants of one person', () => {
  it('may choose the same key, and each gets a draft of its own', async () => {
    const other = await h.connectAs(h.owner.id);
    const first = (await callAs(h.client, 'prepare_draft', { target: { newTrip: NEW_TRIP } })).structuredContent;
    const second = (await callAs(other, 'prepare_draft', { target: { newTrip: { ...NEW_TRIP, title: 'Braga in June' } } })).structuredContent;
    expect(second.draftId).not.toBe(first.draftId);
    expect(second.reused).toBeUndefined();
    expect(second.summary).toContain('Braga in June');
    expect(draftCount()).toBe(2);
  });

  it('look up a draft by key among their own only', async () => {
    const other = await h.connectAs(h.owner.id);
    await callAs(h.client, 'prepare_draft', { target: { newTrip: NEW_TRIP } });
    expect((await callAs(h.client, 'get_apply_status', {})).structuredContent.draftStatus).toBe('pending');
    expect((await callAs(other, 'get_apply_status', {})).structuredContent).toEqual({ error: 'not_found' });
  });
});

describe('a key used again for a different request is refused', () => {
  it('by prepare_draft', async () => {
    const first = (await callAs(h.client, 'prepare_draft', { target: { newTrip: NEW_TRIP } })).structuredContent;
    refused(await callAs(h.client, 'prepare_draft', { target: { newTrip: { ...NEW_TRIP, endDate: '2099-06-05' } } }), 'different request');
    expect(draftCount()).toBe(1);
    expect(rowOf('mcp_drafts', first.draftId).status).toBe('pending');
  });

  it('by prepare_itinerary_draft, before any lookup', async () => {
    const add = (title) => ({ tripId: trip.id, operations: [{ action: 'add_stop', date: '2099-05-11', title, type: 'explore' }] });
    await callAs(h.client, 'prepare_itinerary_draft', add('Livraria Lello'));
    resolvePlace.mockClear();
    refused(await callAs(h.client, 'prepare_itinerary_draft', add('Clérigos Tower')), 'different request');
    expect(resolvePlace).not.toHaveBeenCalled();
  });

  it('by prepare_delete, which must never preview one booking and delete another', async () => {
    const a = await createBooking(h.owner.id, trip.id, hotel('Hotel Aliados'));
    const b = await createBooking(h.owner.id, trip.id, hotel('Hotel Bolhão'));
    await callAs(h.client, 'prepare_delete', { bookingId: a.id });
    refused(await callAs(h.client, 'prepare_delete', { bookingId: b.id }), 'different request');
    expect(rowOf('bookings', a.id)).toBeTruthy();
  });

  it('by prepare_delete when the key belongs to another kind of draft', async () => {
    const a = await createBooking(h.owner.id, trip.id, hotel('Hotel Aliados'));
    await callAs(h.client, 'prepare_draft', { target: { newTrip: NEW_TRIP } });
    refused(await callAs(h.client, 'prepare_delete', { bookingId: a.id }), 'booking draft');
  });

  it('when the first request was stored before requests were remembered', async () => {
    const args = { target: { newTrip: NEW_TRIP } };
    await callAs(h.client, 'prepare_draft', args);
    getDb().prepare('UPDATE mcp_drafts SET request_digest = NULL').run();
    refused(await callAs(h.client, 'prepare_draft', args), 'different request');
  });
});

describe('the same request again gets its own draft back', () => {
  it('whatever the order of its fields, and with a null for a field left out', async () => {
    const first = (await callAs(h.client, 'prepare_draft', { target: { newTrip: NEW_TRIP } })).structuredContent;
    const reordered = Object.fromEntries(Object.entries(NEW_TRIP).reverse());
    const again = (await callAs(h.client, 'prepare_draft', { bookings: null, source: null, target: { newTrip: reordered } })).structuredContent;
    expect(again).toEqual({ ...first, reused: true });
    expect(draftCount()).toBe(1);
  });

  it('for a delete, with the same preview', async () => {
    const a = await createBooking(h.owner.id, trip.id, hotel('Hotel Aliados'));
    const first = (await callAs(h.client, 'prepare_delete', { bookingId: a.id })).structuredContent;
    const again = (await callAs(h.client, 'prepare_delete', { bookingId: a.id })).structuredContent;
    expect(again).toEqual({ ...first, reused: true });
  });

  it('and says first that the draft was already applied', async () => {
    const a = await createBooking(h.owner.id, trip.id, hotel('Hotel Aliados'));
    const first = (await callAs(h.client, 'prepare_delete', { bookingId: a.id })).structuredContent;
    await h.apply(first.draftId);
    const again = await callAs(h.client, 'prepare_delete', { bookingId: a.id });
    expect(again.isError).toBeFalsy();
    expect(again.structuredContent).toMatchObject({ draftId: first.draftId, draftStatus: 'applied', reused: true });
    expect(again.content[0].text).toMatch(/^This draft was already applied/);
    expect(again.structuredContent.summary).toBe(again.content[0].text);
  });

  it('and says first that the draft expired', async () => {
    const operations = [{ action: 'add_stop', date: '2099-05-11', title: 'Livraria Lello', type: 'explore' }];
    await callAs(h.client, 'prepare_itinerary_draft', { tripId: trip.id, operations });
    getDb().prepare("UPDATE mcp_drafts SET expires_at = '2020-01-01T00:00:00.000Z'").run();
    const again = await callAs(h.client, 'prepare_itinerary_draft', { tripId: trip.id, operations });
    expect(again.content[0].text).toMatch(/^This draft expired/);
    expect(stopsOn(trip.id, '2099-05-11')).toHaveLength(0);
  });
});
