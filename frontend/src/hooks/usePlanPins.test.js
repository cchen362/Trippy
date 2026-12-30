// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { usePlanPins } from './usePlanPins.js';
import { planApi } from '../services/planApi.js';

vi.mock('../services/planApi.js', () => ({ planApi: { checkPins: vi.fn() } }));

const body = { days: [{ day: 1, places: [{ ref: 'p1' }] }] };
let calls;

beforeEach(() => {
  calls = [];
  planApi.checkPins.mockReset().mockImplementation((artifactId, sent, handlers) => new Promise((resolve, reject) => {
    calls.push({ ...handlers, resolve, reject });
  }));
});
afterEach(() => vi.restoreAllMocks());

const start = (props = {}) => renderHook((p) => usePlanPins(p), { initialProps: { artifactId: 'a1', body, active: true, ...props } });

describe('usePlanPins', () => {
  it('collects maps and pins, and does not run again once finished', async () => {
    const hook = start();
    expect(hook.result.current.checking).toBe(true);
    act(() => {
      calls[0].onMaps([{ day: 1, map: { tileProvider: 'osm' } }]);
      calls[0].onPin({ ref: 'p1', pin: 'pinned', position: { lat: 1, lng: 2 }, resolvedName: null });
    });
    await act(async () => calls[0].resolve({}));
    expect(hook.result.current).toMatchObject({ checking: false, failed: false, maps: { p1: { tileProvider: 'osm' } } });
    expect(hook.result.current.pins.p1.pin).toBe('pinned');
    hook.rerender({ artifactId: 'a1', body, active: false });
    hook.rerender({ artifactId: 'a1', body, active: true });
    expect(planApi.checkPins).toHaveBeenCalledTimes(1);
  });

  it('keeps each map by place, so it survives the days being numbered anew', () => {
    const hook = start({ body: { days: [{ day: 1, places: [{ ref: 'p1' }] }, { day: 3, places: [{ ref: 'p2' }, { ref: 'p3' }] }] } });
    act(() => calls[0].onMaps([{ day: 1, map: { tileProvider: 'osm' } }, { day: 3, map: { tileProvider: 'amap' } }]));
    expect(hook.result.current.maps).toEqual({ p1: { tileProvider: 'osm' }, p2: { tileProvider: 'amap' }, p3: { tileProvider: 'amap' } });
  });

  it('is aborted when stopped and starts again, keeping what it had', () => {
    const hook = start();
    act(() => calls[0].onPin({ ref: 'p1', pin: 'no_pin' }));
    hook.rerender({ artifactId: 'a1', body, active: false });
    expect(calls[0].signal.aborted).toBe(true);
    hook.rerender({ artifactId: 'a1', body, active: true });
    expect(planApi.checkPins).toHaveBeenCalledTimes(2);
    expect(hook.result.current.pins.p1.pin).toBe('no_pin');
  });

  it('says it failed, and checks again when asked', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hook = start();
    await act(async () => calls[0].reject(new Error('dropped')));
    await waitFor(() => expect(hook.result.current.failed).toBe(true));
    expect(spy).toHaveBeenCalled();
    act(() => hook.result.current.retry());
    expect(planApi.checkPins).toHaveBeenCalledTimes(2);
    expect(hook.result.current.failed).toBe(false);
  });

  it('asks nothing of a plan without places on days, or before the review is open', () => {
    start({ body: { days: [] } });
    start({ active: false });
    expect(planApi.checkPins).not.toHaveBeenCalled();
  });
});
