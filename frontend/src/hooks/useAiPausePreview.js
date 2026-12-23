import { useEffect, useMemo, useState } from 'react';
import { aiApi } from '../services/aiApi.js';

const SETTLE_MS = 300;
const DAY_MS = 24 * 60 * 60 * 1000;
// The server's own limit. A date field reports half-typed years (0002-12-24), which are not worth asking about.
const MAX_DAYS = 730;

function isRange(startDate, endDate) {
  const days = (Date.parse(endDate) - Date.parse(startDate)) / DAY_MS;
  return days >= 0 && days < MAX_DAYS;
}

/**
 * D-43-15 (Plan 43): when AI would pause for the trip in an open form, as the server works it out. Null while the form
 * is incomplete, until the first answer, and after a failure, so the caller shows what it knew before. The server's
 * answer for an earlier state of the form stays until the next one arrives, so the line does not blink while typing.
 */
export function useAiPausePreview({ active, tripId = null, startDate, endDate, chips, bookings }) {
  const [windows, setWindows] = useState(null);
  const body = useMemo(() => {
    const destinations = chips.map((chip) => ({ city: chip.label, countryCode: chip.countryCode || null, kind: chip.kind || null }));
    // A saved trip's days keep their places when every destination is removed; a new trip has nowhere to be yet.
    if (!active || !isRange(startDate, endDate) || (!tripId && destinations.length === 0)) return null;
    return JSON.stringify({ tripId, startDate, endDate, destinations, bookings });
  }, [active, tripId, startDate, endDate, chips, bookings]);

  useEffect(() => {
    if (!body) {
      setWindows(null);
      return undefined;
    }
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const answer = await aiApi.preview(JSON.parse(body));
        if (current) setWindows(answer.windows);
      } catch (err) {
        if (!current) return;
        console.error('[ai] pause preview failed:', err?.message || err);
        setWindows(null);
      }
    }, SETTLE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [body]);

  return windows;
}
