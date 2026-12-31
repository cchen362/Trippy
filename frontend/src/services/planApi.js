import { requestStream } from './api.js';

const dropped = () => Object.assign(new Error('The connection dropped'), { code: 'NETWORK_ERROR' });

// The plan routes answer as event streams that end in `done` or `error`. requestStream swallows what is thrown
// inside its callback, so the end is collected there and thrown or returned once the stream is over.
async function run(path, body, onEvent, signal) {
  let end = null;
  try {
    await requestStream(path, body, (event) => {
      if (event.type === 'done' || event.type === 'error') end = event;
      else onEvent(event);
    }, signal);
  } catch (err) {
    // fetch and a broken stream both reject with a TypeError. A refusal carries its own status and passes through.
    if (err.name === 'TypeError') throw dropped();
    throw err;
  }
  if (!end) throw dropped();
  const { type, message, ...rest } = end;
  if (type === 'error') throw Object.assign(new Error(message), rest);
  return rest;
}

export const planApi = {
  /** `tripId`: the trip it goes into (Plan 47 W5). The answer then holds `trip`, what that trip has already. */
  read: (inputs, { tripId, onProgress, signal } = {}) => run('/api/import/plans', { inputs, ...(tripId ? { tripId } : {}) }, (event) => {
    if (event.type === 'progress') onProgress?.({ places: event.places, bookingsRead: event.bookingsRead });
  }, signal),
  checkPins: (artifactId, body, { onMaps, onPin, signal } = {}) => run(`/api/import/plans/${artifactId}/pins`, body, (event) => {
    if (event.type === 'maps') onMaps?.(event.days);
    if (event.type === 'pin') onPin?.(event);
  }, signal),
  save: (artifactId, body, { onProgress, signal } = {}) => run(`/api/import/plans/${artifactId}/save`, body, (event) => {
    if (event.type === 'progress') onProgress?.({ done: event.done, total: event.total });
  }, signal),
  /** Into the trip it was read for. A trip that changed meanwhile fails with code 'trip_changed' and the new `trip`. */
  add: (artifactId, body, { onProgress, signal } = {}) => run(`/api/import/plans/${artifactId}/add`, body, (event) => {
    if (event.type === 'progress') onProgress?.({ done: event.done, total: event.total });
  }, signal),
};
