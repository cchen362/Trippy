import { request, requestStream } from './api.js';

export const copilotApi = {
  history: (tripId) => request(`/api/trips/${tripId}/copilot/history`),
  send: (tripId, message, context, onChunk, signal) =>
    requestStream(`/api/trips/${tripId}/copilot`, { message, context, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }, onChunk, signal),
  apply: (tripId, proposalId) =>
    request(`/api/trips/${tripId}/copilot/apply`, {
      method: 'POST',
      body: { proposalId },
    }),
  reject: (tripId, proposalId) =>
    request(`/api/trips/${tripId}/copilot/proposals/${proposalId}/reject`, { method: 'POST' }),
  removeExchange: (tripId, messageId) =>
    request(`/api/trips/${tripId}/copilot/exchanges/${messageId}`, { method: 'DELETE' }),
  clear: (tripId) =>
    request(`/api/trips/${tripId}/copilot/history`, { method: 'DELETE' }),
};
