// Maps a thrown request error (see services/api.js) to user-facing copy.
// Pure function: no DOM, no navigator, no imports.
// `fallback` is the caller's own words for an error that carries no status and is not a
// connection failure (e.g. "Could not move that stop."); without one, the generic line.
export function friendlyError(err, context, fallback) {
  if (err?.code === 'NETWORK_ERROR' || err?.code === 'TIMEOUT') {
    return context === 'trips'
      ? "We can't load your trips right now. Check your connection and try again."
      : "Can't reach Trippy right now. Check your connection and try again.";
  }
  if (err?.status === 429) {
    return 'Too many attempts. Please wait before trying again.';
  }
  if (err?.status) {
    return err.message;
  }
  return fallback || 'Something went wrong. Please try again.';
}
