import { useCallback, useEffect, useRef, useState } from 'react';
import { planApi } from '../services/planApi.js';

const EMPTY = { artifactId: null, pins: {}, maps: {}, checking: false, failed: false };

/**
 * The map check of a plan under review: which places Trippy finds, one by one, and the map settings each is drawn with.
 * Both are kept by place, because starting the trip earlier numbers its days anew.
 * It runs while `active` until it has finished once; `body` is the plan as it was read. Stopping it (a save starts, the
 * review closes) and coming back starts it again, and the server answers what it already looked up from its cache.
 */
export function usePlanPins({ artifactId, body, active }) {
  const [state, setState] = useState(EMPTY);
  const [attempt, setAttempt] = useState(0);
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const finishedRef = useRef(null); // the upload whose check ended, well or not

  useEffect(() => {
    if (!active || !artifactId || finishedRef.current === artifactId) return undefined;
    const places = bodyRef.current.days.some((day) => day.places.length > 0);
    if (!places) return undefined;
    const controller = new AbortController();
    const update = (change) => {
      if (!controller.signal.aborted) setState((current) => ({ ...current, ...change(current) }));
    };
    setState((current) => ({ ...(current.artifactId === artifactId ? current : EMPTY), artifactId, checking: true, failed: false }));
    planApi.checkPins(artifactId, bodyRef.current, {
      signal: controller.signal,
      onMaps: (days) => {
        const mapOfDay = new Map(days.map(({ day, map }) => [day, map]));
        const byPlace = bodyRef.current.days.flatMap((day) => day.places.map((place) => [place.ref, mapOfDay.get(day.day)]));
        update(() => ({ maps: Object.fromEntries(byPlace) }));
      },
      onPin: ({ ref, pin, position, resolvedName }) => update((current) => ({ pins: { ...current.pins, [ref]: { pin, position, resolvedName } } })),
    }).then(() => {
      if (controller.signal.aborted) return;
      finishedRef.current = artifactId;
      update(() => ({ checking: false }));
    }).catch((err) => {
      if (controller.signal.aborted) return;
      console.error('[plan] map check failed:', err?.message || err);
      finishedRef.current = artifactId;
      update(() => ({ checking: false, failed: true }));
    });
    return () => controller.abort();
  }, [active, artifactId, attempt]);

  const retry = useCallback(() => {
    finishedRef.current = null;
    setAttempt((n) => n + 1);
  }, []);

  const current = state.artifactId === artifactId ? state : EMPTY;
  return { pins: current.pins, maps: current.maps, checking: current.checking, failed: current.failed, retry };
}
