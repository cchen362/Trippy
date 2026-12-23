// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { AiStatusProvider, useAiStatus } from './AiStatusContext.jsx';
import { aiApi } from '../services/aiApi.js';

vi.mock('../services/aiApi.js', () => ({ aiApi: { status: vi.fn(), pause: vi.fn(), resume: vi.fn() } }));

const on = { state: 'on', upcoming: [], tripsWithoutCountry: [] };
const paused = { ...on, state: 'paused', reason: 'region' };
const locked = { ...on, state: 'locked', reason: 'region' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const mount = async (first = on) => {
  aiApi.status.mockResolvedValueOnce(first);
  const view = renderHook(() => useAiStatus(), { wrapper: AiStatusProvider });
  await waitFor(() => expect(view.result.current.settled).toBe(true));
  return view.result;
};

describe('AiStatusProvider', () => {
  it('reads the status on mount and again when the app returns to the foreground', async () => {
    const result = await mount();
    expect(result.current.status).toBe(on);
    expect(result.current.off).toBe(false);

    aiApi.status.mockResolvedValueOnce(locked);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(result.current.status).toBe(locked));
    expect(result.current.off).toBe(true);
    expect(aiApi.status).toHaveBeenCalledTimes(2);
  });

  it('settles as not off when the read fails', async () => {
    aiApi.status.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useAiStatus(), { wrapper: AiStatusProvider });
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.status).toBeNull();
    expect(result.current.off).toBe(false);
  });

  it('takes the status of an AI refusal and ignores an ordinary error', async () => {
    const result = await mount();
    let taken;
    act(() => { taken = result.current.reportRefusal(new Error('boom')); });
    expect(taken).toBe(false);
    expect(result.current.status).toBe(on);
    act(() => {
      taken = result.current.reportRefusal(Object.assign(new Error('paused'), { code: 'ai_paused', ai: paused }));
    });
    expect(taken).toBe(true);
    expect(result.current.status).toBe(paused);
  });

  it('does not let a slow earlier read overwrite a later resume', async () => {
    const result = await mount(paused);
    let answer;
    aiApi.status.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    let stale;
    act(() => { stale = result.current.refresh(); });
    aiApi.resume.mockResolvedValueOnce(on);
    await act(() => result.current.resume());
    await act(async () => { answer(paused); await stale; });
    expect(result.current.status).toBe(on);
  });

  it('keeps the status and explains when resume cannot reach the server', async () => {
    const result = await mount(paused);
    aiApi.resume.mockRejectedValueOnce(Object.assign(new Error('Failed to fetch'), { code: 'NETWORK_ERROR' }));
    let ok;
    await act(async () => { ok = await result.current.resume(); });
    expect(ok).toBe(false);
    expect(result.current.actionError).toEqual(expect.any(String));
    expect(result.current.status).toBe(paused);
    expect(result.current.busy).toBe(false);
  });

  it('takes the locked status, with no error, when resume is refused', async () => {
    const result = await mount(paused);
    aiApi.resume.mockRejectedValueOnce(Object.assign(new Error('locked'), { code: 'ai_locked', ai: locked }));
    let ok;
    await act(async () => { ok = await result.current.resume(); });
    expect(ok).toBe(false);
    expect(result.current.status).toBe(locked);
    expect(result.current.actionError).toBeNull();
  });

  it('throws outside the provider', () => {
    expect(() => renderHook(() => useAiStatus())).toThrow('useAiStatus must be used within AiStatusProvider');
  });
});
