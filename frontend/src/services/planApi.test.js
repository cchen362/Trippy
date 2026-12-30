import { afterEach, describe, expect, it, vi } from 'vitest';
import { planApi } from './planApi.js';
import { requestStream } from './api.js';

vi.mock('./api.js', () => ({ requestStream: vi.fn() }));
afterEach(() => vi.resetAllMocks());

const stream = (...events) => requestStream.mockImplementation(async (path, body, onChunk) => events.forEach(onChunk));

describe('planApi', () => {
  it('reports progress and returns what done carries', async () => {
    stream({ type: 'progress', places: 3, bookingsRead: false }, { type: 'done', cached: false });
    const onProgress = vi.fn();
    await expect(planApi.read([], { onProgress })).resolves.toEqual({ cached: false });
    expect(onProgress).toHaveBeenCalledWith({ places: 3, bookingsRead: false });
  });

  it('turns an error event into an Error with its code and status object', async () => {
    stream({ type: 'error', message: 'AI is paused', code: 'ai_paused', ai: { state: 'paused' } });
    await expect(planApi.read([])).rejects.toMatchObject({ message: 'AI is paused', code: 'ai_paused', ai: { state: 'paused' } });
  });

  it('calls a stream without an end, or a failed fetch, a network error', async () => {
    stream({ type: 'progress', done: 1, total: 2 });
    await expect(planApi.save('a1', {})).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    requestStream.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(planApi.save('a1', {})).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });

  it('lets a stop and a refusal through unchanged', async () => {
    requestStream.mockRejectedValueOnce(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    await expect(planApi.checkPins('a1', {})).rejects.toMatchObject({ name: 'AbortError' });
    requestStream.mockRejectedValueOnce(Object.assign(new Error('Plan not found'), { status: 404 }));
    await expect(planApi.checkPins('a1', {})).rejects.toMatchObject({ status: 404 });
  });

  it('hands over the maps and each pin', async () => {
    stream({ type: 'maps', days: [] }, { type: 'pin', ref: 'p1', pin: 'pinned' }, { type: 'done', checked: 1 });
    const onMaps = vi.fn();
    const onPin = vi.fn();
    await planApi.checkPins('a1', {}, { onMaps, onPin });
    expect(onMaps).toHaveBeenCalledWith([]);
    expect(onPin).toHaveBeenCalledWith(expect.objectContaining({ ref: 'p1' }));
  });
});
