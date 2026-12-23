import { useCallback, useEffect, useReducer, useRef } from 'react';
import { discoveryApi } from '../services/discoveryApi.js';
import { canonicalGeoKey } from '../utils/geoIdentity.js';
import { normalizeName } from '../utils/placeNames.js';

// W1.5: `notice` carries a decline the server chose to surface honestly
// (e.g. 'catalogue_full', 'generation_limit') rather than a genuine failure —
// see the `type: 'error'` handling below for how the two are told apart.
const EMPTY_ENTRY = { partialResults: {}, completedCategories: new Set(), loading: false, error: null, notice: null, cached: false, progress: null, startedAt: null };

// Decline codes the server sends as `type: 'error', code: ..., message: ...`
// that are an honest "not doing this right now" rather than a failure — the
// UI must keep showing results and explain calmly, not show the generic red
// retry line (DiscoveryPanel.jsx's `error` rendering).
// 'country_required' (Plan 26 W4.5, F-26-26): the server refuses to create a
// destination whose country isn't known — resolvable by the user picking one,
// not a failure — so it routes here too, carrying `destination` and
// `suggestedCountryCode` alongside the usual code/message.
// 'ai_paused' (D-43-10, Plan 43): nothing is generated while the person's AI is off.
const DECLINE_CODES = new Set(['catalogue_full', 'generation_limit', 'country_required', 'ai_paused']);

// D-35-2 (Plan 35 W2): status/keep-alive chunks carrying a phase become the entry's progress.
// A bare { type: 'thinking' } (no phase) says nothing about progress and leaves it untouched.
function progressFromChunk(chunk) {
  if ((chunk.type !== 'status' && chunk.type !== 'thinking') || !chunk.phase) return null;
  return { phase: chunk.phase, categoriesDone: chunk.categoriesDone ?? 0, writing: chunk.writing ?? null, first: chunk.first === true };
}

export function useDiscovery(tripId, { onAiRefused } = {}) {
  // A ref, so the returned functions keep stable identities.
  const onAiRefusedRef = useRef(onAiRefused);
  onAiRefusedRef.current = onAiRefused;

  // The stream says AI is off either way: stored places served ('done') or nothing to serve ('error').
  const reportAiPaused = useCallback((chunk) => {
    if (chunk.notice === 'ai_paused' || chunk.code === 'ai_paused') {
      onAiRefusedRef.current?.({ code: 'ai_paused', ai: chunk.ai });
    }
  }, []);

  // cacheRef is the source of truth: { [normalizedDestination]: DiscoveryEntry }
  // Using a ref avoids stale closures inside async callbacks.
  const cacheRef = useRef({});
  const abortRefs = useRef({});
  // forceRender triggers re-renders when cacheRef mutates.
  const [, forceRender] = useReducer((n) => n + 1, 0);

  // Pair-keyed cache (Plan 7 Wave 4 §4.1): the key is `canonicalGeoKey(city)|CC`
  // so two different countries' same-named cities (e.g. two Georgetowns) never
  // collide in the client cache the way they used to before country context
  // existed. CC is an empty string when the country isn't known — the
  // resulting trailing `|` (e.g. "chengdu|") is intentional, not a bug: it
  // still yields a stable, distinct key from the pair-keyed form.
  const cacheKey = (destination, countryCode) => `${canonicalGeoKey(destination)}|${countryCode || ''}`;

  const discover = useCallback(async (destination, countryCode) => {
    if (!destination?.trim()) return;
    const key = cacheKey(destination, countryCode);
    const current = cacheRef.current[key];

    // Skip if already loading or already has results for this destination
    if (current?.loading) return;
    if (current && Object.keys(current.partialResults).length > 0) return;

    abortRefs.current[key]?.abort();
    const controller = new AbortController();
    abortRefs.current[key] = controller;

    cacheRef.current[key] = { ...EMPTY_ENTRY, loading: true, startedAt: Date.now() };
    forceRender();

    try {
      await discoveryApi.discover(tripId, destination.trim(), countryCode, [], (chunk) => {
        if (chunk.type === 'category') {
          const entry = cacheRef.current[key];
          cacheRef.current[key] = {
            ...entry,
            partialResults: { ...entry.partialResults, [chunk.category]: chunk.items },
            completedCategories: new Set([...entry.completedCategories, chunk.category]),
          };
          forceRender();
        } else if (chunk.type === 'status' || chunk.type === 'thinking') {
          const progress = progressFromChunk(chunk);
          if (progress) {
            cacheRef.current[key] = { ...cacheRef.current[key], progress };
            forceRender();
          }
        } else if (chunk.type === 'done') {
          reportAiPaused(chunk);
          cacheRef.current[key] = { ...cacheRef.current[key], cached: chunk.cached ?? false, progress: null, startedAt: null };
        } else if (chunk.type === 'error') {
          reportAiPaused(chunk);
          // W1.5: a decline (e.g. 'catalogue_full') is the server honestly
          // saying "not doing this right now" — it must not read as a
          // failure. Route it to `notice`, leaving `error` for the case with
          // no known code, which is a genuine failure.
          cacheRef.current[key] = DECLINE_CODES.has(chunk.code)
            ? { ...cacheRef.current[key], loading: false, progress: null, startedAt: null, notice: { code: chunk.code, message: chunk.message, destination: chunk.destination, suggestedCountryCode: chunk.suggestedCountryCode } }
            : { ...cacheRef.current[key], loading: false, progress: null, startedAt: null, error: new Error(chunk.message || 'Discovery failed') };
          forceRender();
        }
      }, controller.signal);

      cacheRef.current[key] = { ...cacheRef.current[key], loading: false, progress: null, startedAt: null };
      forceRender();
    } catch (err) {
      if (err.name !== 'AbortError') {
        cacheRef.current[key] = { ...cacheRef.current[key], loading: false, progress: null, startedAt: null, error: err };
        forceRender();
      }
    } finally {
      if (abortRefs.current[key] === controller) delete abortRefs.current[key];
    }
  }, [tripId, reportAiPaused]);

  // Appends fresh picks that exclude everything already shown for this destination.
  // Sets loading on the existing entry WITHOUT clearing partialResults, so the grid
  // stays populated while new items stream in and merge alongside the old ones.
  const showMore = useCallback(async (destination, countryCode) => {
    if (!destination?.trim()) return;
    const key = cacheKey(destination, countryCode);
    const current = cacheRef.current[key];
    if (current?.loading) return;

    abortRefs.current[key]?.abort();
    const controller = new AbortController();
    abortRefs.current[key] = controller;

    cacheRef.current[key] = { ...(current ?? EMPTY_ENTRY), loading: true, error: null, notice: null, progress: null, startedAt: Date.now() };
    forceRender();

    try {
      await discoveryApi.discover(tripId, destination.trim(), countryCode, [], (chunk) => {
        if (chunk.type === 'category') {
          const entry = cacheRef.current[key];
          const existingItems = entry.partialResults[chunk.category] ?? [];
          const seen = new Set(
            Object.values(entry.partialResults).flat().map((item) => normalizeName(item?.name)),
          );
          const newItems = chunk.items.filter((item) => {
            const n = normalizeName(item?.name);
            if (!n || seen.has(n)) return false;
            seen.add(n);
            return true;
          });
          cacheRef.current[key] = {
            ...entry,
            partialResults: { ...entry.partialResults, [chunk.category]: [...existingItems, ...newItems] },
            completedCategories: new Set([...entry.completedCategories, chunk.category]),
          };
          forceRender();
        } else if (chunk.type === 'status' || chunk.type === 'thinking') {
          const progress = progressFromChunk(chunk);
          if (progress) {
            cacheRef.current[key] = { ...cacheRef.current[key], progress };
            forceRender();
          }
        } else if (chunk.type === 'done') {
          reportAiPaused(chunk);
          cacheRef.current[key] = { ...cacheRef.current[key], cached: chunk.cached ?? false, progress: null, startedAt: null };
        } else if (chunk.type === 'error') {
          reportAiPaused(chunk);
          // See discover()'s identical handling above — a decline must not
          // clear the grid or read as a failure; this is what keeps the
          // "Show more" button from getting stuck mid-loading on a decline
          // (loading:false is set here either way).
          cacheRef.current[key] = DECLINE_CODES.has(chunk.code)
            ? { ...cacheRef.current[key], loading: false, progress: null, startedAt: null, notice: { code: chunk.code, message: chunk.message, destination: chunk.destination, suggestedCountryCode: chunk.suggestedCountryCode } }
            : { ...cacheRef.current[key], loading: false, progress: null, startedAt: null, error: new Error(chunk.message || 'Discovery failed') };
          forceRender();
        }
      }, controller.signal, true);

      cacheRef.current[key] = { ...cacheRef.current[key], loading: false, progress: null, startedAt: null };
      forceRender();
    } catch (err) {
      if (err.name !== 'AbortError') {
        cacheRef.current[key] = { ...cacheRef.current[key], loading: false, progress: null, startedAt: null, error: err };
        forceRender();
      }
    } finally {
      if (abortRefs.current[key] === controller) delete abortRefs.current[key];
    }
  }, [tripId, reportAiPaused]);

  // Returns the discovery state for a specific destination (or an empty entry if not yet fetched)
  const getDestination = useCallback((destination, countryCode) => {
    return cacheRef.current[cacheKey(destination, countryCode)] ?? EMPTY_ENTRY;
  }, []);

  // True if any destination is currently loading — used for the pulsing dot in PlanTab
  const isAnyLoading = Object.values(cacheRef.current).some((e) => e.loading);

  // Aborts every in-flight request and wipes the cache — used when trip-level
  // context (e.g. interest tags) changes and stale discovery results would
  // otherwise linger under keys that no longer reflect the trip's settings.
  const reset = useCallback(() => {
    Object.values(abortRefs.current).forEach((controller) => controller?.abort());
    abortRefs.current = {};
    cacheRef.current = {};
    forceRender();
  }, []);

  // Plan 33 M2: an unmounted owner (TripPage) must not keep reading a stream
  // nobody can see. Aborting only closes this client's connection — the server
  // still finishes the generation and saves it (F-33-6), and the next mount
  // joins it. The cache is wiped with the controllers, not left behind: an
  // aborted entry stays `loading: true` (discover()'s AbortError branch writes
  // no state), and React StrictMode's dev mount -> cleanup -> mount would then
  // find that entry and skip the pre-warm for good. Like reset() but without
  // forceRender, since an unmounting component must never set state.
  useEffect(() => () => {
    Object.values(abortRefs.current).forEach((controller) => controller?.abort());
    abortRefs.current = {};
    cacheRef.current = {};
  }, []);

  return { discover, showMore, getDestination, isAnyLoading, reset };
}
