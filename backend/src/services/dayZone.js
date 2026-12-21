// The time zone a trip day is lived in (Plan 41, D-41-2). Pure: no database, no network. geo-tz answers from bundled data.

import { find as tzFind } from 'geo-tz';
import { bookingFieldsZone, countryZone, isKnownZone } from './factZone.js';
import { gcj02ToWgs84 } from './coordinates.js';
import { wallClockMinutes } from '../utils/wallClock.js';

const knownZone = (zone) => (isKnownZone(zone) ? zone : null);

// A stop's zone from its pin; a GCJ-02 pin is read in WGS-84 first, the system geo-tz's boundaries use.
function stopZone(stop) {
  if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lng)) return null;
  const point = stop.coordinateSystem === 'gcj02' ? gcj02ToWgs84(stop.lat, stop.lng) : { lat: stop.lat, lng: stop.lng };
  return knownZone(tzFind(point.lat, point.lng)[0] ?? null);
}

/**
 * D-41-2 (Plan 41): a day's IANA time zone, derived on every read and never stored; null when nothing answers.
 * The first of these that answers wins, and every zone is checked with isKnownZone before it is returned:
 *   1. tonight's hotel (`activeHotel`, picked by the rule deriveDayGeo's layer 2 uses): its zone columns, zone detail,
 *      coordinates or own country, as a fact's booking zone is read (bookingFieldsZone);
 *   2. the destination zone of the journey landing that day (the day its last leg arrives, else departs when that leg
 *      has no arrival time, as layer 3 of deriveDayGeo counts it); several count, the one counting latest wins;
 *   3. the origin zone of the journey leaving that day, the earliest departure when several leave;
 *   4. the zone of the day's first pinned stop that is not a booking's own, in the day's order;
 *   5. the day's country, when all its zones share one offset on that date (countryZone);
 *   6. the previous day's zone.
 * `chains` are journey legs in travel order (chainJourneyLegs), `stops` the day's stops in display order.
 */
export function deriveDayZone({ date, countryCode = null, activeHotel = null, chains = [], stops = [], previousZone = null }) {
  const fromHotel = activeHotel
    ? knownZone(bookingFieldsZone({
      type: activeHotel.type,
      originTz: activeHotel.originTz,
      destinationTz: activeHotel.destinationTz,
      details: activeHotel.detailsJson || {},
    }, { at: date }))
    : null;
  if (fromHotel) return fromHotel;

  let landing = null;
  let landingAt = -Infinity;
  let leaving = null;
  let leavingAt = Infinity;
  for (const chain of chains) {
    const first = chain[0];
    const last = chain[chain.length - 1];
    const countsAt = last.endDatetime || first.startDatetime;
    const landedZone = countsAt?.slice(0, 10) === date ? knownZone(last.destinationTz) : null;
    if (landedZone) {
      const at = wallClockMinutes(countsAt) ?? -Infinity;
      if (at >= landingAt) {
        landing = landedZone;
        landingAt = at;
      }
    }
    const leftZone = first.startDatetime?.slice(0, 10) === date ? knownZone(first.originTz) : null;
    if (leftZone) {
      const at = wallClockMinutes(first.startDatetime) ?? Infinity;
      if (at < leavingAt) {
        leaving = leftZone;
        leavingAt = at;
      }
    }
  }
  if (landing) return landing;
  if (leaving) return leaving;

  for (const stop of stops) {
    if (stop.bookingId != null) continue;
    const zone = stopZone(stop);
    if (zone) return zone;
  }

  return knownZone(countryZone(countryCode, date)) ?? knownZone(previousZone);
}
