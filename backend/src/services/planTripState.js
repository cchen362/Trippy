// What a trip holds that an import into it relies on (Plan 47 W5): read when the upload is read, sent to the review, and
// compared again when it is saved, because someone else can change the trip while the review is open.
import { createHash } from 'crypto';
import { getDb } from '../db/database.js';
import { listOwnSaveNames } from '../db/savedPlaces.js';
import { listSavedPlaces } from './savedPlaces.js';
import { activeHotelForNight, getTripDetail, journeyTownsOf } from './trips.js';

const HELD_DETAILS = ['originStation', 'destinationStation', 'originCity', 'destinationCity', 'carrierCode', 'flightNumber', 'trainNumber'];

const JOURNEY_TYPES = ['flight', 'train', 'bus', 'ferry'];

const pick = (source, keys) => Object.fromEntries(keys.filter((key) => source[key]).map((key) => [key, source[key]]));

// A saved place in two scripts is known by either of its names and by both together, in either order (F-47-19).
const savedNamesOf = ({ name, localName }) => (
  localName ? [name, localName, `${name} ${localName}`, `${localName} ${name}`] : [name]
);

// Order, times and notes are left out: someone reordering a day or changing a note leaves what the review shows true.
const basisOf = ({ startDate, endDate, days, bookings }) => createHash('sha256').update(JSON.stringify([
  startDate, endDate,
  days.map((d) => [d.date, d.city, d.countryCode, d.source, d.stops.map((stop) => `${stop.id} ${stop.title}`).sort()]),
  bookings.map((b) => [b.id, b.type, b.title, b.confirmationRef, b.startDatetime, b.endDatetime, b.origin, b.destination, b.detailsJson])
    .sort((a, b) => a[0].localeCompare(b[0])),
])).digest('hex');

/**
 * The trip as a review of an import sees it. Throws for a trip this person cannot open.
 * Returns {
 *   tripId, title, startDate, endDate,
 *   days: [{ date, city, countryCode, source, hotel, stops: [{ id, title, time, from?, to? }] }],   source: what decides the town (deriveDayGeo);
 *                                             from and to: the towns of a journey, on its own stop
 *   bookings: [{ id, type, title, confirmationRef, startDatetime, endDatetime, origin, destination, detailsJson }],
 *   savedNames: [every name of a place saved on this trip],
 *   savedElsewhere: [{ town, names }],        what this person saved in any town, `town` as canonicalGeoKey writes it
 *   basis: a digest of all of it but the saves (Plan 47 W5, "The trip changes meanwhile"),
 * }
 */
export function readTripState(userId, tripId) {
  const { trip, days, bookings } = getTripDetail(tripId, userId);
  const townsOf = new Map(bookings.filter((b) => JOURNEY_TYPES.includes(b.type)).map((b) => [b.id, journeyTownsOf(b)]));
  const state = {
    tripId,
    title: trip.title,
    startDate: trip.startDate,
    endDate: trip.endDate,
    days: days.map((day) => ({
      date: day.date,
      city: day.resolvedCity ?? null,
      countryCode: day.resolvedCountry ?? null,
      source: day.resolvedCitySource ?? null,
      hotel: day.resolvedCitySource === 'hotel' ? activeHotelForNight(bookings, day.date)?.title ?? null : null,
      stops: day.stops.map(({ id, title, time, bookingId }) => ({ id, title, time, ...townsOf.get(bookingId) })),
    })),
    bookings: bookings.map(({ id, type, title, confirmationRef, startDatetime, endDatetime, origin, destination, detailsJson }) => ({
      id, type, title, confirmationRef, startDatetime, endDatetime, origin, destination, detailsJson: pick(detailsJson ?? {}, HELD_DETAILS),
    })),
    savedNames: listSavedPlaces(tripId, userId).flatMap(({ place }) => savedNamesOf(place)),
    savedElsewhere: listOwnSaveNames(getDb(), userId).map((save) => ({ town: save.city_key, names: savedNamesOf({ name: save.name, localName: save.local_name }) })),
  };
  return { ...state, basis: basisOf(state) };
}

/** What the readers are told of the trip: its dates and the towns of its days, each once, in day order. */
export function tripContextOf({ startDate, endDate, days }) {
  const towns = new Map();
  days.forEach(({ city, countryCode }) => { if (city && !towns.has(city)) towns.set(city, countryCode); });
  return { startDate, endDate, destinations: [...towns].map(([city, countryCode]) => ({ city, countryCode })) };
}
