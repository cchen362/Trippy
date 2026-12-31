export function errorHandler(err, req, res, next) {
  const status = err.status || err.statusCode || 500;
  const message = err.message || 'Internal server error';

  if (status >= 500) {
    console.error('[ERROR]', err);
  }

  // Plan 43: an AI refusal carries the person's status, so the screen can say why and until when.
  if (err.code === 'ai_paused' || err.code === 'ai_locked') {
    return res.status(status).json({ error: message, code: err.code, ai: err.ai });
  }

  // Plan 47 W5: the trip as it is now, so the open review can be marked again.
  if (err.code === 'trip_changed') return res.status(status).json({ error: message, code: err.code, trip: err.trip });

  res.status(status).json({ error: message });
}
