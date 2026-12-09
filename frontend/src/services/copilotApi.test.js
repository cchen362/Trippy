import { describe, expect, it, vi } from 'vitest';

vi.mock('./api.js', () => ({
  request: vi.fn(),
  requestStream: vi.fn(),
}));

const { requestStream } = await import('./api.js');
const { copilotApi } = await import('./copilotApi.js');

describe('copilotApi.send', () => {
  it("posts the message, its context and the device's IANA time zone", () => {
    const context = { tab: 'plan' };
    const onChunk = vi.fn();
    const signal = new AbortController().signal;
    copilotApi.send('trip-1', 'what tonight?', context, onChunk, signal);
    expect(requestStream).toHaveBeenCalledWith(
      '/api/trips/trip-1/copilot',
      {
        message: 'what tonight?',
        context,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      onChunk,
      signal,
    );
  });
});
