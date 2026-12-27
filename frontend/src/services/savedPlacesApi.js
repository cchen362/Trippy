import { request } from './api.js';

const base = (tripId) => `/api/trips/${tripId}/saved-places`;

export const savedPlacesApi = {
  // asked: one city's list instead of the trip's own. The server refuses an empty countryCode, so it is left out.
  list: async (tripId, asked) => {
    let query = '';
    if (asked) {
      const params = new URLSearchParams({ city: asked.city });
      if (asked.countryCode) params.set('countryCode', asked.countryCode);
      query = `?${params}`;
    }
    const { places } = await request(`${base(tripId)}${query}`);
    return places;
  },
  save: (tripId, placeId) => request(base(tripId), { method: 'POST', body: { placeId } }),
  remove: (tripId, savedId) => request(`${base(tripId)}/${savedId}`, { method: 'DELETE' }),
};
