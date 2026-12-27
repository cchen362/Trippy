import { canonicalGeoKey } from './geoIdentity.js';
import { daysHoldingPlace } from './placeInTrip.js';
import { stopFromPlace } from './stopFromPlace.js';

// Pure reads of the saved-places list. An "entry" is one element of the API's `places`.

// The Saved tab's key in Discovery; Plan opens Discovery with it.
export const SAVED_TAB_KEY = '_saved';

export function savesForCity(entries, city, countryCode) {
  const cityKey = canonicalGeoKey(city);
  if (!cityKey) return [];
  return (entries ?? []).filter((entry) => entry.cityKey === cityKey
    && (!countryCode || entry.countryCode === countryCode));
}

// D-44-3 (Plan 44): Plan counts what is saved and not yet in the plan.
export function savesWaitingForDay(entries, day, days) {
  if (!day) return [];
  return savesForCity(entries, day.resolvedCity ?? day.city, day.resolvedCountry)
    .filter((entry) => daysHoldingPlace(days, entry.place.name).length === 0);
}

export function saversLabel(savedBy) {
  const savers = savedBy ?? [];
  const names = [
    ...(savers.some((saver) => saver.isYou) ? ['You'] : []),
    ...savers.filter((saver) => !saver.isYou).map((saver) => saver.displayName),
  ];
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} and ${names.length - 1} others`;
}

// D-44-7 (Plan 44): the mark has three looks, yours ('mine'), a trip-mate's ('others') and nobody's ('none').
// A write in flight shows what it is about to make true.
export function savedLook(entry, pending) {
  const savers = entry?.savedBy ?? [];
  if (pending === 'saving') return 'mine';
  if (pending === 'removing') return savers.some((saver) => !saver.isYou) ? 'others' : 'none';
  if (savers.some((saver) => saver.isYou)) return 'mine';
  return savers.length > 0 ? 'others' : 'none';
}

// The shape a Discovery card reads, plus the save it came from.
export function placeFromSave(entry) {
  return { ...entry.place, whyItFits: entry.place.whyGo, save: entry };
}

// A save knows its own city, so the stop takes it from the save and not from the screen.
export function stopFromSave(entry) {
  return stopFromPlace(entry.place, { city: entry.cityName, country: entry.countryCode || null });
}
