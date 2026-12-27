// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useSavedPlaces } from './useSavedPlaces.js';
import { savedPlacesApi } from '../services/savedPlacesApi.js';

vi.mock('../services/savedPlacesApi.js', () => ({ savedPlacesApi: { list: vi.fn(), save: vi.fn(), remove: vi.fn() } }));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const you = { userId: 'u1', displayName: 'Alex', isYou: true, savedId: 's1' };
const sam = { userId: 'u2', displayName: 'Sam', isYou: false };

const entry = (id, { cityKey = 'kyoto', countryCode = 'JP', savedBy = [you], key = `${cityKey}-${id}` } = {}) => ({
  key, cityKey, countryCode, cityName: cityKey, place: { id, name: `Place ${id}` }, savedBy,
});

// A server with a trip list and per-city lists, which tests change as writes would.
let server;
const serveLists = () => savedPlacesApi.list.mockImplementation(
  async (_tripId, asked) => (asked ? server.cities[asked.city] ?? [] : server.trip),
);

beforeEach(() => {
  vi.resetAllMocks();
  server = { trip: [entry(1)], cities: {} };
  serveLists();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const flush = () => act(async () => {});

async function load(detail = { n: 1 }) {
  const view = renderHook(({ tripId, detail: d }) => useSavedPlaces(tripId, d), {
    initialProps: { tripId: 't1', detail },
  });
  await flush();
  return view;
}

describe('useSavedPlaces — loading', () => {
  it('waits for the trip, then loads, and loads again on a new detail only', async () => {
    const view = await load(null);
    expect(savedPlacesApi.list).not.toHaveBeenCalled();
    expect(view.result.current.entries).toBeNull();
    expect(view.result.current.forCity('Kyoto', 'JP')).toBeNull();

    const detail = { n: 2 };
    view.rerender({ tripId: 't1', detail });
    await flush();
    expect(view.result.current.entries).toEqual([entry(1)]);
    view.rerender({ tripId: 't1', detail });
    await flush();
    expect(savedPlacesApi.list).toHaveBeenCalledTimes(1);

    view.rerender({ tripId: 't1', detail: { n: 3 } });
    await flush();
    expect(savedPlacesApi.list).toHaveBeenCalledTimes(2);
  });

  it('keeps the same object and functions across a render that changes nothing', async () => {
    const view = await load();
    const first = view.result.current;
    view.rerender({ tripId: 't1', detail: { n: 1 } });
    await flush();
    const second = view.result.current;
    expect(second.openCity).toBe(first.openCity);
    expect(second.closeCity).toBe(first.closeCity);
    view.rerender({ tripId: 't1', detail: null });
    expect(view.result.current).toBe(second);
  });

  it('logs a failed background load and keeps the last good list', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = await load();
    savedPlacesApi.list.mockRejectedValue(new Error('offline'));
    view.rerender({ tripId: 't1', detail: { n: 2 } });
    await flush();
    expect(view.result.current.entries).toEqual([entry(1)]);
    expect(log).toHaveBeenCalledWith('[saved-places] reload failed:', 'offline');
  });

  it('drops the lists on a trip change and ignores the old trip\'s late reply', async () => {
    const view = await load();
    const late = deferred();
    savedPlacesApi.list.mockReturnValueOnce(late.promise);
    view.rerender({ tripId: 't1', detail: { n: 2 } });
    const next = deferred();
    savedPlacesApi.list.mockReturnValue(next.promise);
    view.rerender({ tripId: 't2', detail: { n: 2 } });
    expect(view.result.current.entries).toBeNull();

    await act(async () => late.resolve([entry(9)]));
    expect(view.result.current.entries).toBeNull();
    await act(async () => next.resolve([entry(2)]));
    expect(view.result.current.entries).toEqual([entry(2)]);
    expect(savedPlacesApi.list).toHaveBeenLastCalledWith('t2');
  });

  it('ignores a reply that lands after unmount', async () => {
    const late = deferred();
    savedPlacesApi.list.mockReturnValue(late.promise);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = await load();
    view.unmount();
    await act(async () => late.reject(new Error('gone')));
    expect(log).not.toHaveBeenCalled();
  });
});

describe('useSavedPlaces — one city', () => {
  it("asks for the open city and prefers its list, for that city and country only", async () => {
    server.cities.Nara = [entry(5, { cityKey: 'nara' })];
    const view = await load();
    await act(() => view.result.current.openCity('Nara', 'JP'));

    expect(savedPlacesApi.list).toHaveBeenCalledWith('t1', { city: 'Nara', countryCode: 'JP' });
    expect(view.result.current.forCity('Nara', 'JP')).toEqual(server.cities.Nara);
    expect(view.result.current.forCity('Nara', 'US')).toEqual([]);
    expect(view.result.current.forCity('Kyoto', 'JP')).toEqual([entry(1)]);
    expect(view.result.current.entryOf(5)).toEqual(server.cities.Nara[0]);
    expect(view.result.current.entryOf(1)).toEqual(entry(1));
    expect(view.result.current.entryOf(404)).toBeUndefined();

    act(() => view.result.current.closeCity());
    expect(view.result.current.forCity('Nara', 'JP')).toEqual([]);
    expect(view.result.current.entryOf(5)).toBeUndefined();
  });

  it("drops the previous city's list when another is opened", async () => {
    server.cities.Nara = [entry(5, { cityKey: 'nara' })];
    const view = await load();
    await act(() => view.result.current.openCity('Nara', 'JP'));
    const pending = deferred();
    savedPlacesApi.list.mockReturnValue(pending.promise);
    act(() => { view.result.current.openCity('Kobe', 'JP'); });
    expect(view.result.current.entryOf(5)).toBeUndefined();
  });

  it('rejects to the caller with the first failure and applies what did arrive', async () => {
    const view = await load();
    savedPlacesApi.list.mockImplementation(async (_t, asked) => {
      if (asked) throw new Error('city failed');
      return [entry(2)];
    });
    await act(async () => {
      await expect(view.result.current.openCity('Nara', 'JP')).rejects.toThrow('city failed');
    });
    expect(view.result.current.entries).toEqual([entry(2)]);
  });

  it('does not let a superseded refresh apply, or resolve before the newest one', async () => {
    const view = await load();
    const older = deferred();
    const newer = deferred();
    savedPlacesApi.list.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    let settled = false;
    let first;
    act(() => {
      first = view.result.current.refresh().then(() => { settled = true; });
      view.result.current.refresh();
    });

    await act(async () => older.resolve([entry(8)]));
    expect(settled).toBe(false);
    expect(view.result.current.entries).toEqual([entry(1)]);

    await act(async () => { newer.resolve([entry(9)]); await first; });
    expect(settled).toBe(true);
    expect(view.result.current.entries).toEqual([entry(9)]);
  });
});

describe('useSavedPlaces — save and unsave', () => {
  it('marks at once, puts the returned entry in both lists, then reads again', async () => {
    server.cities.Kyoto = [entry(1)];
    const view = await load();
    await act(() => view.result.current.openCity('Kyoto', 'JP'));
    const reply = deferred();
    savedPlacesApi.save.mockReturnValue(reply.promise);
    let writing;
    act(() => { writing = view.result.current.save({ id: 2 }); });
    expect(view.result.current.pendingOf({ id: 2 })).toBe('saving');

    const afterRead = deferred();
    savedPlacesApi.list.mockReturnValue(afterRead.promise);
    await act(async () => { reply.resolve(entry(2)); await writing; });
    expect(savedPlacesApi.save).toHaveBeenCalledWith('t1', 2);
    expect(view.result.current.pendingOf({ id: 2 })).toBeUndefined();
    expect(view.result.current.entries).toEqual([entry(1), entry(2)]);
    expect(view.result.current.forCity('Kyoto', 'JP')).toEqual([entry(1), entry(2)]);
    expect(savedPlacesApi.list).toHaveBeenCalledTimes(5);
  });

  it("leaves a save for another city out of the open city's list", async () => {
    server.cities.Nara = [];
    const view = await load();
    await act(() => view.result.current.openCity('Nara', 'JP'));
    savedPlacesApi.save.mockResolvedValue(entry(2));
    savedPlacesApi.list.mockReturnValue(deferred().promise);
    await act(() => view.result.current.save({ id: 2 }));
    expect(view.result.current.forCity('Nara', 'JP')).toEqual([]);
    expect(view.result.current.entryOf(2)).toEqual(entry(2));
  });

  it('does nothing for a second write of the same place while one is pending', async () => {
    const view = await load();
    const reply = deferred();
    savedPlacesApi.remove.mockReturnValue(reply.promise);
    const held = view.result.current.entries[0];
    act(() => {
      view.result.current.unsave(held);
      view.result.current.unsave(held);
      view.result.current.save({ id: 1 });
    });
    expect(savedPlacesApi.remove).toHaveBeenCalledTimes(1);
    expect(savedPlacesApi.save).not.toHaveBeenCalled();
    expect(view.result.current.pendingOf({ id: 1, save: held })).toBe('removing');
  });

  it('finds the pending mark of a save with no catalogue id by its key', async () => {
    server.trip = [entry(null, { key: 'gone' })];
    const view = await load();
    savedPlacesApi.remove.mockReturnValue(deferred().promise);
    const held = view.result.current.entries[0];
    act(() => { view.result.current.unsave(held); });
    expect(view.result.current.pendingOf({ id: null, save: held })).toBe('removing');
  });

  it("removes the viewer's own save, dropping an entry nobody else holds", async () => {
    server.trip = [entry(1), entry(2, { savedBy: [you, sam] })];
    const view = await load();
    savedPlacesApi.list.mockReturnValue(deferred().promise);
    savedPlacesApi.remove.mockResolvedValueOnce(entry(1, { savedBy: [] }));
    await act(() => view.result.current.unsave(view.result.current.entries[0]));
    expect(savedPlacesApi.remove).toHaveBeenCalledWith('t1', 's1');
    expect(view.result.current.entries).toEqual([entry(2, { savedBy: [you, sam] })]);

    savedPlacesApi.remove.mockResolvedValueOnce(entry(2, { savedBy: [sam] }));
    await act(() => view.result.current.unsave(view.result.current.entries[0]));
    expect(view.result.current.entries).toEqual([entry(2, { savedBy: [sam] })]);
  });

  it('uses the current save id when the caller holds an older entry', async () => {
    server.trip = [entry(1, { savedBy: [{ ...you, savedId: 's2' }] })];
    const view = await load();
    savedPlacesApi.remove.mockResolvedValue(entry(1, { savedBy: [] }));
    await act(() => view.result.current.unsave(entry(1, { savedBy: [sam] })));
    expect(savedPlacesApi.remove).toHaveBeenCalledWith('t1', 's2');
  });

  it('sends nothing to unsave a place the viewer has not saved', async () => {
    server.trip = [entry(1, { savedBy: [sam] })];
    const view = await load();
    await act(() => view.result.current.unsave(view.result.current.entries[0]));
    expect(savedPlacesApi.remove).not.toHaveBeenCalled();
  });

  it('clears the mark, rethrows and reads again when a write fails', async () => {
    const view = await load();
    savedPlacesApi.save.mockRejectedValue(new Error('refused'));
    await act(async () => {
      await expect(view.result.current.save({ id: 2 })).rejects.toThrow('refused');
    });
    expect(view.result.current.pendingOf({ id: 2 })).toBeUndefined();
    expect(view.result.current.entries).toEqual([entry(1)]);
    expect(savedPlacesApi.list).toHaveBeenCalledTimes(2);
  });

  it('does not let a list sent before the write finished overwrite its result', async () => {
    const view = await load();
    const stale = deferred();
    savedPlacesApi.list.mockReturnValueOnce(stale.promise);
    act(() => { view.result.current.refresh(); });
    server.trip = [entry(1), entry(2)];
    savedPlacesApi.save.mockResolvedValue(entry(2));
    await act(() => view.result.current.save({ id: 2 }));
    await act(async () => stale.resolve([entry(1)]));
    expect(view.result.current.entries).toEqual([entry(1), entry(2)]);
  });

  it('drops pending marks on a trip change and ignores the old write\'s reply', async () => {
    const view = await load();
    const reply = deferred();
    savedPlacesApi.save.mockReturnValue(reply.promise);
    act(() => { view.result.current.save({ id: 2 }); });
    server.trip = [];
    view.rerender({ tripId: 't2', detail: { n: 2 } });
    await flush();
    expect(view.result.current.pendingOf({ id: 2 })).toBeUndefined();
    await act(async () => reply.resolve(entry(2)));
    expect(view.result.current.entries).toEqual([]);
  });
});
