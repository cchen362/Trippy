import { request } from './api.js';

export const importApi = {
  createArtifact: ({ tripId, inputs }) =>
    request('/api/import/artifacts', {
      method: 'POST',
      body: { tripId: tripId || null, inputs },
      timeoutMs: 120000,
    }),
  confirm: (artifactId, { tripId, bookings }) =>
    request(`/api/import/artifacts/${artifactId}/confirm`, {
      method: 'POST',
      body: { tripId, bookings },
      timeoutMs: 120000,
    }),
};
