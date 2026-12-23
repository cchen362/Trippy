import { request } from './api.js';

// Plan 43: a person's own AI state. Every answer but preview's is the status object described in backend/src/services/aiAccess.js.
export const aiApi = {
  status: () => request('/api/ai/status'),
  pause: () => request('/api/ai/pause', { method: 'POST' }),
  preview: (trip) => request('/api/ai/preview', { method: 'POST', body: trip }),
  resume: () => request('/api/ai/resume', { method: 'POST' }),
};
