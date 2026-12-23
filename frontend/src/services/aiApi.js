import { request } from './api.js';

// Plan 43: a person's own AI state. Every answer is the status object described in backend/src/services/aiAccess.js.
export const aiApi = {
  status: () => request('/api/ai/status'),
  pause: () => request('/api/ai/pause', { method: 'POST' }),
  resume: () => request('/api/ai/resume', { method: 'POST' }),
};
