import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { savedPlacesApi } from '../services/savedPlacesApi.js';
import { canonicalGeoKey } from '../utils/geoIdentity.js';
import { savesForCity } from '../utils/savedPlaces.js';

// The saved places a trip shows: the trip's own list, the list for the one city the Discovery
// panel has open, and which places have a write in flight. Held by TripPage, so it survives tabs.
//
// It holds no error state (Plan 21 contract): `save`, `unsave`, `refresh` and `openCity` reject and
// the caller owns the failure. Only the background reloads, which nothing on screen waits for, log
// here. A failed read keeps the last good lists.

const emptyStore = (tripId) => ({ tripId, entries: null, city: null, pending: {} });

const logFailure = (err) => console.error('[saved-places] reload failed:', err?.message || err);

// One key for a place however it is reached: a card ({ id, save }) or an entry.
const pendingKey = (catalogueId, saveKey) => (catalogueId != null ? `id:${catalogueId}` : `key:${saveKey}`);

const isSameCity = (city, cityKey, countryCode) => Boolean(city)
  && city.cityKey === cityKey && city.countryCode === (countryCode || '');

function putEntry(list, entry) {
  const at = list.findIndex((held) => held.key === entry.key);
  if (entry.savedBy.length === 0) return at === -1 ? list : list.filter((_, index) => index !== at);
  return at === -1 ? [...list, entry] : list.map((held, index) => (index === at ? entry : held));
}

export function useSavedPlaces(tripId, detail) {
  const [state, setState] = useState(() => emptyStore(tripId));
  // Mirrors `state` synchronously, so a second tap and a late reply read what is true now.
  const storeRef = useRef(state);
  // Moves on a trip change and on unmount: replies from before it are ignored.
  const generationRef = useRef(0);
  const requestIdRef = useRef(0);
  const latestRef = useRef(null);

  const commit = useCallback((patch) => {
    storeRef.current = { ...storeRef.current, ...patch };
    setState(storeRef.current);
  }, []);

  // Called by whatever touches the store first after a trip change, which can be a child's effect.
  const syncTrip = useCallback(() => {
    if (storeRef.current.tripId === tripId) return;
    generationRef.current += 1;
    commit(emptyStore(tripId));
  }, [tripId, commit]);

  const refresh = useCallback(() => {
    syncTrip();
    const generation = generationRef.current;
    const requestId = (requestIdRef.current += 1);
    const { city } = storeRef.current;

    const run = (async () => {
      const [tripList, cityList] = await Promise.allSettled([
        savedPlacesApi.list(tripId),
        city ? savedPlacesApi.list(tripId, { city: city.name, countryCode: city.countryCode }) : null,
      ]);
      if (generation !== generationRef.current) return undefined;
      // Superseded: settle with the newest, so an awaiting caller never resolves before the data.
      if (requestId !== requestIdRef.current) return latestRef.current;

      const patch = {};
      if (tripList.status === 'fulfilled') patch.entries = tripList.value;
      const held = storeRef.current.city;
      if (city && cityList.status === 'fulfilled' && isSameCity(held, city.cityKey, city.countryCode)) {
        patch.city = { ...held, entries: cityList.value };
      }
      commit(patch);

      const failed = [tripList, cityList].find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;
      return undefined;
    })();
    latestRef.current = run;
    return run;
  }, [tripId, syncTrip, commit]);

  useEffect(() => () => { generationRef.current += 1; }, []);

  useEffect(() => {
    syncTrip();
    if (detail) refresh().catch(logFailure);
  }, [detail, syncTrip, refresh]);

  const closeCity = useCallback(() => {
    if (storeRef.current.city) commit({ city: null });
  }, [commit]);

  const openCity = useCallback((name, countryCode) => {
    syncTrip();
    const cityKey = canonicalGeoKey(name);
    if (!cityKey) {
      closeCity();
    } else if (!isSameCity(storeRef.current.city, cityKey, countryCode)) {
      commit({ city: { name, cityKey, countryCode: countryCode || '', entries: null } });
    }
    return refresh();
  }, [syncTrip, closeCity, commit, refresh]);

  // One write per place at a time. The reload after it runs whether it worked or not: it corrects
  // the lists, supersedes any read sent before the write finished, and renews the offline copy.
  const write = useCallback(async (key, mark, send) => {
    syncTrip();
    if (storeRef.current.pending[key]) return undefined;
    const generation = generationRef.current;
    commit({ pending: { ...storeRef.current.pending, [key]: mark } });

    const withoutMark = () => {
      const pending = { ...storeRef.current.pending };
      delete pending[key];
      return pending;
    };

    let entry;
    try {
      entry = await send();
    } catch (err) {
      if (generation === generationRef.current) {
        commit({ pending: withoutMark() });
        refresh().catch(logFailure);
      }
      throw err;
    }
    if (generation !== generationRef.current) return entry;

    const { entries, city } = storeRef.current;
    const patch = { pending: withoutMark() };
    if (entries) patch.entries = putEntry(entries, entry);
    if (city?.entries && city.cityKey === entry.cityKey
      && (!city.countryCode || city.countryCode === entry.countryCode)) {
      patch.city = { ...city, entries: putEntry(city.entries, entry) };
    }
    commit(patch);
    refresh().catch(logFailure);
    return entry;
  }, [syncTrip, commit, refresh]);

  const save = useCallback((place) => write(
    pendingKey(place.id, place.save?.key),
    'saving',
    () => savedPlacesApi.save(tripId, place.id),
  ), [tripId, write]);

  const unsave = useCallback(async (entry) => {
    syncTrip();
    const { city, entries } = storeRef.current;
    // The caller may hold the entry as it was before the last write; the held one is current.
    const current = [...(city?.entries ?? []), ...(entries ?? [])].find((held) => held.key === entry.key) ?? entry;
    const savedId = current.savedBy.find((saver) => saver.isYou)?.savedId;
    if (!savedId) return undefined;
    return write(
      pendingKey(entry.place.id, entry.key),
      'removing',
      () => savedPlacesApi.remove(tripId, savedId),
    );
  }, [tripId, syncTrip, write]);

  // Until the store has caught up with a new trip it holds the old one's lists, which are not shown.
  const isCurrent = state.tripId === tripId;
  const entries = isCurrent ? state.entries : null;
  const asked = isCurrent ? state.city : null;
  const pending = isCurrent ? state.pending : null;

  const forCity = useCallback((name, countryCode) => {
    if (asked?.entries && isSameCity(asked, canonicalGeoKey(name), countryCode)) return asked.entries;
    return entries ? savesForCity(entries, name, countryCode) : null;
  }, [asked, entries]);

  const entryOf = useCallback((placeId) => {
    if (placeId == null) return undefined;
    const matches = (entry) => entry.place.id === placeId;
    return asked?.entries?.find(matches) ?? entries?.find(matches);
  }, [asked, entries]);

  const pendingOf = useCallback(
    (place) => pending?.[pendingKey(place.id, place.save?.key)],
    [pending],
  );

  return useMemo(
    () => ({ entries, forCity, entryOf, pendingOf, openCity, closeCity, save, unsave, refresh }),
    [entries, forCity, entryOf, pendingOf, openCity, closeCity, save, unsave, refresh],
  );
}
