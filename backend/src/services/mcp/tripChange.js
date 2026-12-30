// Plan 45 W1 (D-45-2, D-45-8): `target.changes`, the edit of a trip's title, dates and destinations in a booking
// draft, and what becomes of every stop on a day the new dates drop. The stop operations are judged and written by
// itineraryOps.js under MCP_RULES (D-39-7); the trip is written by updateTrip. Neither rule set is copied here.
import { getDb } from '../../db/database.js';
import { eachDate, getTripDetail, listTripScopes } from '../trips.js';
import { MCP_RULES, computeLossWarnings, isPlainObject, judgeOperations, stripNullOptionals } from '../itineraryOps.js';
import { canonicalGeoKey } from '../../utils/geoIdentity.js';
import { countryCodeFromName } from '../../utils/countries.js';
import { isRealDate } from '../../utils/wallClock.js';

// D-45-8: the only two answers a stop on a dropped day can have.
export const DROPPED_STOP_ACTIONS = Object.freeze(['move_stop', 'remove_stop']);

const FIELD = 'target.changes';
const quote = (title) => `"${title ?? 'untitled'}"`;
const isSent = (value) => value !== undefined && value !== null;

export function normalizeDestinations(raw) {
  return (Array.isArray(raw) ? raw : [])
    .filter((d) => d && typeof d.city === 'string' && d.city.trim())
    .map((d) => ({
      city: d.city.trim(),
      countryCode: typeof d.countryCode === 'string' && d.countryCode.trim() ? d.countryCode.trim().toUpperCase() : null,
    }));
}

function invalid(issues, field, message) {
  issues.push({ severity: 'blocker', code: 'trip_change_invalid', field: `${FIELD}.${field}`, message });
}

// The trip's days: which ones the draft keeps, which it drops, and the dates it adds. Without a date change every
// day is kept.
export function daysAfter(tripRow, range) {
  const days = getDb().prepare('SELECT id, date FROM days WHERE trip_id = ? ORDER BY date ASC, id ASC').all(tripRow.id);
  const isDropped = (date) => (range.startDate > tripRow.start_date && date < range.startDate)
    || (range.endDate < tripRow.end_date && date > range.endDate);
  return {
    kept: days.filter((day) => !isDropped(day.date)),
    dropped: days.filter((day) => isDropped(day.date)),
    // updateTrip only ever adds dates past the trip's present ends, so a gap inside them stays a gap.
    added: eachDate(range.startDate, range.endDate).filter((date) => date < tripRow.start_date || date > tripRow.end_date),
  };
}

export function readDayStops(dayId) {
  return getDb().prepare(`
    SELECT id, title, time, note, type, duration, booking_id, photo_source FROM stops WHERE day_id = ? ORDER BY sort_order ASC, created_at ASC
  `).all(dayId);
}

// D-45-2: reads title, dates and destinations. Only a field that differs from the trip is kept in `changes`; null or
// absent keeps the trip's own. Returns the dates the trip will have, or range null when the dates sent are unusable.
export function readTripChange({ userId, tripRow, raw, issues }) {
  const changes = {};
  const effects = [];
  const present = { startDate: tripRow.start_date, endDate: tripRow.end_date };
  if (!isPlainObject(raw)) return { changes, effects, range: present };

  if (isSent(raw.title)) {
    const title = String(raw.title).trim();
    if (!title) invalid(issues, 'title', 'A trip\'s title cannot be empty.');
    else if (title !== tripRow.title) {
      changes.title = title;
      effects.push({ field: 'title', from: tripRow.title, to: title });
    }
  }

  let range = { ...present };
  for (const key of ['startDate', 'endDate']) {
    if (!isSent(raw[key])) continue;
    if (!isRealDate(raw[key])) {
      invalid(issues, key, `${key} must be an ISO date (YYYY-MM-DD).`);
      range = null;
    } else if (range) range[key] = raw[key];
  }
  if (range && range.endDate < range.startDate) {
    invalid(issues, 'endDate', `The trip would end (${range.endDate}) before it starts (${range.startDate}).`);
    range = null;
  }
  for (const key of ['startDate', 'endDate']) {
    if (!range || range[key] === present[key]) continue;
    changes[key] = range[key];
    effects.push({ field: key, from: present[key], to: range[key] });
  }

  if (isSent(raw.destinations)) {
    const next = normalizeDestinations(raw.destinations);
    if (next.length === 0) {
      invalid(issues, 'destinations', 'destinations must include at least one entry with a city.');
    } else {
      const scopes = listTripScopes(tripRow.id);
      const detail = getTripDetail(tripRow.id, userId);
      const nextLabels = next.map((d) => d.city);
      const sameLabels = (labels) => JSON.stringify(labels) === JSON.stringify(nextLabels);
      const shown = detail.trip.destinations;
      if (!sameLabels(shown) && !sameLabels(scopes.map((scope) => scope.label))) {
        changes.destinations = next;
        effects.push({ field: 'destinations', from: shown, to: nextLabels });
        // Plan 6 owner decision 1: a destination edit never rewrites days, so a city the days still name stays on the trip.
        const nextKeys = new Set(next.map((d) => canonicalGeoKey(d.city)));
        const keptDays = detail.days.filter((day) => !range || (day.date >= range.startDate && day.date <= range.endDate));
        for (const city of shown.filter((name) => !nextKeys.has(canonicalGeoKey(name)))) {
          const count = keptDays.filter((day) => canonicalGeoKey(day.resolvedCity) === canonicalGeoKey(city)).length;
          if (count === 0) continue;
          issues.push({
            severity: 'info', code: 'destination_still_in_days', field: `${FIELD}.destinations`, inSummary: true,
            message: `${city} stays listed on the trip because ${count === 1 ? '1 day is' : `${count} days are`} in ${city}.`,
          });
        }
      }
      // updateTrip keeps the country a stored destination already has.
      const storedByKey = new Map(scopes.map((scope) => [scope.canonicalKey, scope]));
      for (const destination of next) {
        const scope = storedByKey.get(canonicalGeoKey(destination.city));
        const sent = destination.countryCode ? (countryCodeFromName(destination.countryCode) ?? destination.countryCode) : null;
        if (!scope || !sent || sent === scope.countryCode) continue;
        issues.push({
          severity: 'info', code: 'destination_country_kept', field: `${FIELD}.destinations`, inSummary: true,
          message: `${destination.city} is already on the trip and keeps its stored country (${scope.countryCode ?? 'none'}).`,
        });
      }
    }
  }
  return { changes, effects, range };
}

const holdsDate = (days, date) => days.kept.some((day) => day.date === date) || days.added.includes(date);

// D-45-8: judges `target.changes.stops` and matches every stop on a dropped day with its answer. A native stop is
// answered by an operation. A booking's own stop is answered by its booking: `bookingEffects` maps a changed
// booking's id to its planned stop effect. `unanswered` is true when any stop is left without one.
export function settleDroppedStops({ tripRow, range, stops, bookingEffects, issues }) {
  const days = daysAfter(tripRow, range);
  const keptIds = new Map(days.kept.map((day) => [day.id, day.date]));
  const sentOps = isSent(stops) ? stripNullOptionals(stops) : [];
  const answers = new Map();
  let operations = [];

  if (!Array.isArray(sentOps) || sentOps.length > 0) {
    const { sanitizedOperations, validation } = judgeOperations(sentOps, tripRow.id, MCP_RULES);
    const path = `${FIELD}.stops`;
    const blockedIndexes = new Set();
    const block = (index, code, message, field = `${path}[${index}]`) => {
      if (index !== null) blockedIndexes.add(index);
      issues.push({ severity: 'blocker', code, ...(index !== null ? { operationIndex: index } : {}), field, message });
    };
    for (const issue of validation.issues ?? []) {
      block(issue.operationIndex, issue.code, issue.message, issue.field?.replace(/^operations/, path) ?? (issue.operationIndex === null ? path : undefined));
    }
    const droppedStopIds = new Set(days.dropped.flatMap((day) => readDayStops(day.id).map((stop) => stop.id)));
    operations = Array.isArray(sanitizedOperations) ? sanitizedOperations : [];
    operations.forEach((op, index) => {
      if (blockedIndexes.has(index)) return;
      if (!DROPPED_STOP_ACTIONS.includes(op.action)) {
        block(index, 'action_not_accepted', `Operation ${index + 1} is ${op.action}; stops here takes ${DROPPED_STOP_ACTIONS.join(' and ')} only.`);
      } else if (!droppedStopIds.has(op.stopId)) {
        block(index, 'stop_not_on_dropped_day', `Operation ${index + 1} (${op.action}) names a stop on a day the trip keeps; only stops on a dropped day are settled here.`);
      } else if (op.action === 'move_stop' && !keptIds.has(op.toDayId)) {
        block(index, 'target_day_dropped', `Operation ${index + 1} (move_stop) moves a stop to a day the trip drops.`);
      } else {
        answers.set(op.stopId, op.action === 'move_stop'
          ? { action: 'moved', toDate: keptIds.get(op.toDayId) }
          : { action: 'removed' });
      }
    });
  }

  const droppedDays = days.dropped.map((day) => ({
    dayId: day.id,
    date: day.date,
    stops: readDayStops(day.id).map((stop) => {
      let answer = answers.get(stop.id) ?? null;
      if (stop.booking_id) {
        const effect = bookingEffects.get(stop.booking_id);
        answer = null;
        // Off the plan only counts when the client asked for it: a booking that is merely edited while its day goes is unanswered.
        if (effect?.action === 'removed' && effect.reason === 'not_shown_in_itinerary') answer = { action: 'removed' };
        else if (effect && holdsDate(days, effect.date)) answer = { action: 'moved', toDate: effect.date };
      }
      return {
        stopId: stop.id,
        title: stop.title,
        time: stop.time,
        bookingLinked: stop.booking_id != null,
        bookingId: stop.booking_id ?? null,
        answer,
      };
    }),
  }));

  let unanswered = false;
  for (const day of droppedDays) {
    for (const stop of day.stops) {
      if (stop.answer) continue;
      unanswered = true;
      issues.push({
        severity: 'blocker', code: 'dropped_stop_unanswered', field: `${FIELD}.stops`, stopId: stop.stopId,
        message: stop.bookingLinked
          ? `${quote(stop.title)} on ${day.date} is the itinerary entry of booking ${stop.bookingId} and follows that booking; the new dates drop the day.`
          : `${quote(stop.title)} is on ${day.date}, a day the new dates drop.`,
      });
    }
  }

  // D-39-1: a removed stop's note and hand-picked photo go with it, and the preview says so.
  const removals = operations.filter((op) => op.action === 'remove_stop' && answers.has(op.stopId));
  for (const warning of computeLossWarnings(removals, tripRow.id)) {
    issues.push({
      severity: 'warning', code: 'loss_warning', field: `${FIELD}.stops`, stopId: warning.stopId,
      message: `Removing ${quote(warning.stopTitle)} deletes its ${warning.losses.join(' and ')}.`,
    });
  }

  return { operations, droppedDays, keptDays: days.kept.map((day) => ({ dayId: day.id, date: day.date })), addedDates: days.added, unanswered };
}

// D-45-8: a trip edit's fingerprint covers the trip row, its day list and every stop on a day it drops, so a stop
// added to such a day after the preview makes the draft stale instead of stopping the apply halfway.
export function tripChangeFingerprintPart(tripId, changes) {
  const db = getDb();
  const trip = db.prepare('SELECT id, title, start_date, end_date FROM trips WHERE id = ?').get(tripId);
  if (!trip) return `${tripId}|missing`;
  const days = db.prepare('SELECT id, date FROM days WHERE trip_id = ? ORDER BY date ASC, id ASC').all(tripId);
  const range = { startDate: changes.startDate ?? trip.start_date, endDate: changes.endDate ?? trip.end_date };
  const { dropped } = daysAfter(trip, range);
  return JSON.stringify([
    trip.title, trip.start_date, trip.end_date,
    changes.destinations ? listTripScopes(tripId).map((scope) => scope.label) : null,
    days.map((day) => [day.id, day.date]),
    dropped.map((day) => [day.id, readDayStops(day.id).map((stop) => Object.values(stop))]),
  ]);
}
