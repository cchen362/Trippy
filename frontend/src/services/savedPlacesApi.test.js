import { describe, expect, it, vi, beforeEach } from 'vitest';
import { savedPlacesApi } from './savedPlacesApi.js';
import { request } from './api.js';

vi.mock('./api.js', () => ({ request: vi.fn() }));

beforeEach(() => {
  vi.mocked(request).mockReset().mockResolvedValue({ places: [{ key: 'k1' }] });
});

describe('savedPlacesApi', () => {
  it("asks for the trip's list and resolves to its places", async () => {
    await expect(savedPlacesApi.list('t1')).resolves.toEqual([{ key: 'k1' }]);
    expect(request).toHaveBeenCalledWith('/api/trips/t1/saved-places');
  });

  it('asks for one city, with its country when there is one', async () => {
    await savedPlacesApi.list('t1', { city: 'São Paulo', countryCode: 'BR' });
    expect(request).toHaveBeenCalledWith('/api/trips/t1/saved-places?city=S%C3%A3o+Paulo&countryCode=BR');
  });

  it.each([null, '', undefined])('leaves an empty country out (%s)', async (countryCode) => {
    await savedPlacesApi.list('t1', { city: 'Kyoto', countryCode });
    expect(request).toHaveBeenCalledWith('/api/trips/t1/saved-places?city=Kyoto');
  });

  it('saves a catalogue place', async () => {
    request.mockResolvedValue({ key: 'k1' });
    await expect(savedPlacesApi.save('t1', 7)).resolves.toEqual({ key: 'k1' });
    expect(request).toHaveBeenCalledWith('/api/trips/t1/saved-places', { method: 'POST', body: { placeId: 7 } });
  });

  it('removes a save', async () => {
    request.mockResolvedValue({ key: 'k1' });
    await expect(savedPlacesApi.remove('t1', 'abc')).resolves.toEqual({ key: 'k1' });
    expect(request).toHaveBeenCalledWith('/api/trips/t1/saved-places/abc', { method: 'DELETE' });
  });
});
