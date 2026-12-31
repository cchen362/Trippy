// A response that reports as it goes (Server-Sent Events), for a long job whose client waits for the answer.
//
// The stream opens with the first event or after `keepAliveMs`, whichever comes first, so a job that is refused at once still
// answers with a plain status and body. From then on a comment line goes out whenever it has been quiet, because the tunnel
// in front of production cuts a response that sends nothing for 100 s.
const GENERIC = 'Something went wrong. Please try again.';

// What an error made for the client may carry besides its words: `ai` with ai_paused, `trip` with trip_changed.
const CLIENT_FIELDS = ['code', 'ai', 'trip'];

/**
 * Runs job({ send, signal }) and answers with its events, then { type: 'done', ...result }, or { type: 'error', … } when it
 * fails after the stream has opened. `signal` aborts when the client goes away. An error before that goes to `next`.
 */
export async function streamJob(res, next, job, { keepAliveMs = 8000 } = {}) {
  const gone = new AbortController();
  res.on('close', () => { if (!res.writableFinished) gone.abort(); });

  const write = (text) => {
    if (gone.signal.aborted || res.writableEnded) return;
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders();
    }
    res.write(text);
  };
  const send = (event) => write(`data: ${JSON.stringify(event)}\n\n`);
  const keepAlive = setInterval(() => write(': ping\n\n'), keepAliveMs);

  try {
    send({ type: 'done', ...await job({ send, signal: gone.signal }) });
    res.end();
  } catch (err) {
    if (gone.signal.aborted) {
      if (err.code !== 'cancelled') console.error('[stream] job failed after its client left:', err);
    } else if (!res.headersSent) {
      next(err);
    } else {
      if (!err.status || err.status >= 500) console.error('[stream] job failed:', err);
      // Only an error made for the client (it carries a status) tells its own words and code.
      send(err.status
        ? { type: 'error', message: err.message, ...Object.fromEntries(CLIENT_FIELDS.filter((key) => err[key]).map((key) => [key, err[key]])) }
        : { type: 'error', message: GENERIC });
      res.end();
    }
  } finally {
    clearInterval(keepAlive);
  }
}
