import { getDb } from '../db/database.js';
import { airportCode } from './journeys.js';
import { isKnownZone } from './factZone.js';
import { createTrip, getTripDetail, updateTrip } from './trips.js';
import { unsupportedAirportCountry } from '../utils/airports.js';
import { countryCodeFromName, countryCodeFromZone, countryNameFromCode } from '../utils/countries.js';
import { wallClockToUtcMinutes } from '../utils/wallClock.js';

// D-43-7 (Plan 43): every place Anthropic's Supported Regions Policy leaves out, by ISO country code. A dated copy of
// https://www.anthropic.com/supported-countries, effective 2026-11-12, re-checked by script on 2026-12-24 (185 listed;
// these 13 are neither listed nor a territory of a listed country). Updated by hand when that page changes.
export const UNSUPPORTED_REGIONS = Object.freeze([
  'AF', 'BY', 'CN', 'CU', 'HK', 'IR', 'KP', 'MM', 'MO', 'RU', 'SY', 'VE', 'YE',
]);

// Who may have a model call made for them right now. The actor is always a user id: every model call in
// Trippy is on some person's behalf, so there is no "system" actor, no override and no setting.
//
// This module sits in an import cycle (claude.js -> here -> trips.js -> ... -> claude.js), so nothing
// imported from another module may be used while it loads; every use below is inside a function.

const UNSUPPORTED = new Set(UNSUPPORTED_REGIONS);
const LEG_TYPES = new Set(['flight', 'train', 'bus', 'ferry']);
const PLACE_NAMES = { HK: 'Hong Kong', MO: 'Macau', MM: 'Myanmar' };
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;
const HOUR_MS = 3600000;
const DAY_MS = 24 * HOUR_MS;

// ---------------------------------------------------------------------------
// Which dates a trip locks
// ---------------------------------------------------------------------------

const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const datePart = (value) => (typeof value === 'string' && ISO_DATE.test(value) ? value.slice(0, 10) : null);

function normalizeCode(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  return countryCodeFromName(value) ?? value.trim().toUpperCase();
}

// A zone is the clock of a locked place only when it belongs to that place (F-43-23, Plan 43): a day's zone
// can be carried over from the previous day's country.
const placeZone = (zone, code) => (isKnownZone(zone) && countryCodeFromZone(zone) === code ? zone : null);

/**
 * D-43-8 (Plan 43): the country of one end of a leg ('origin' or 'destination') of a mapped booking, and the
 * zone to read that end's date on. The first source that answers wins (F-43-22).
 */
export function legEndGeo(booking, side) {
  const origin = side === 'origin';
  const details = booking.detailsJson || {};
  const zone = origin ? booking.originTz : booking.destinationTz;
  const sources = [
    () => countryCodeFromName(origin ? details.originCountryCode : details.destinationCountryCode),
    () => countryCodeFromName(details.providerPayload?.[origin ? 'departure' : 'arrival']?.airport?.countryCode),
    () => countryCodeFromZone(zone),
    () => (booking.type === 'flight' ? unsupportedAirportCountry(airportCode(booking, side)) : null),
    () => countryCodeFromName(origin ? details.originCity : details.destinationCity),
    () => countryCodeFromName(origin ? booking.origin : booking.destination),
  ];
  let code = null;
  for (const source of sources) {
    code = source()?.toUpperCase() ?? null;
    if (code) break;
  }
  return { code, zone: code ? placeZone(zone, code) : null };
}

// The instants a locked date covers: that date on the place's clock, or, when the clock is unknown, for as
// long as the date exists anywhere on Earth (UTC+14 to UTC-12).
function dateSpan(date, zone) {
  const next = addDays(date, 1);
  if (zone) {
    return {
      startMs: wallClockToUtcMinutes(`${date}T00:00`, zone) * 60000,
      endMs: wallClockToUtcMinutes(`${next}T00:00`, zone) * 60000,
    };
  }
  return {
    startMs: Date.parse(`${date}T00:00:00Z`) - 14 * HOUR_MS,
    endMs: Date.parse(`${next}T00:00:00Z`) + 12 * HOUR_MS,
  };
}

function placeName(code) {
  return PLACE_NAMES[code] ?? countryNameFromCode(code);
}

function joinPlaces(codes) {
  const names = codes.map(placeName);
  if (names.length < 2) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// Windows join when their instants overlap or touch, or when their dates are the same or consecutive: two
// places' clocks can leave hours between consecutive locked dates, and there must be no gap there.
const joins = (a, b) => (a.startMs <= b.endMs && b.startMs <= a.endMs)
  || (a.startDate <= addDays(b.endDate, 1) && b.startDate <= addDays(a.endDate, 1));

// Takes { startMs, endMs, startDate, endDate, codes } and returns the windows the callers read, in time order.
function mergeSpans(spans) {
  let merged = [];
  for (const span of [...spans].sort((a, b) => a.startMs - b.startMs || a.startDate.localeCompare(b.startDate))) {
    let next = { ...span, codes: [...span.codes] };
    // A span can bridge two windows that did not join each other, so every window is tried.
    merged = merged.filter((window) => {
      if (!joins(window, next)) return true;
      next = {
        startMs: Math.min(window.startMs, next.startMs),
        endMs: Math.max(window.endMs, next.endMs),
        startDate: window.startDate < next.startDate ? window.startDate : next.startDate,
        endDate: window.endDate > next.endDate ? window.endDate : next.endDate,
        codes: [...new Set([...window.codes, ...next.codes])],
      };
      return false;
    });
    merged.push(next);
  }
  return merged
    .sort((a, b) => a.startMs - b.startMs)
    .map(({ startMs, endMs, startDate, endDate, codes }) => ({
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      startDate,
      endDate,
      codes,
      place: joinPlaces(codes),
    }));
}

// D-43-2 (Plan 43): one person's windows across all their trips.
export function mergeLockWindows(windows) {
  return mergeSpans(windows.map((w) => ({ ...w, startMs: Date.parse(w.start), endMs: Date.parse(w.end) })));
}

/**
 * D-43-1 (Plan 43): the windows one trip locks, worked out from its days ({ date, resolvedCountry, timeZone }),
 * bookings and destinations ({ countryCode }) on every read and never stored. Pure.
 */
export function deriveLockWindows({ days = [], bookings = [], scopes = [] }) {
  const locked = [];
  const lock = (date, code, zone) => locked.push({ date, code, zone });
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const tripDates = new Set(sorted.map((day) => day.date));

  for (const day of sorted) {
    const code = normalizeCode(day.resolvedCountry);
    if (!code || !UNSUPPORTED.has(code)) continue;
    const zone = placeZone(day.timeZone, code);
    lock(day.date, code, zone);
    // D-43-3 (Plan 43): the day of leaving starts in the place, on its clock.
    const next = addDays(day.date, 1);
    if (tripDates.has(next)) lock(next, code, zone);
  }

  // D-43-8 (Plan 43): a leg that touches the place locks that date, whether or not a day is ever spent there.
  for (const booking of bookings) {
    if (!LEG_TYPES.has(booking.type)) continue;
    const departs = datePart(booking.startDatetime);
    const arrives = datePart(booking.endDatetime);
    for (const [side, date] of [['origin', departs ?? arrives], ['destination', arrives ?? departs]]) {
      if (!date) continue;
      const { code, zone } = legEndGeo(booking, side);
      if (code && UNSUPPORTED.has(code)) lock(date, code, zone);
    }
  }

  // A run of days with no country that holds or neighbours a locked date may be spent there too.
  const runs = [];
  for (const day of sorted) {
    if (day.resolvedCountry) continue;
    const run = runs[runs.length - 1];
    if (run && addDays(run[run.length - 1].date, 1) === day.date) run.push(day);
    else runs.push([day]);
  }
  const certain = [...locked];
  for (const run of runs) {
    const from = addDays(run[0].date, -1);
    const to = addDays(run[run.length - 1].date, 1);
    const touching = certain.find((entry) => entry.date >= from && entry.date <= to);
    if (!touching) continue;
    for (const day of run) lock(day.date, touching.code, placeZone(day.timeZone, touching.code));
  }

  // D-43-11 (Plan 43): a listed place that no day is in yet could be any day of the trip, so every date locks, on an
  // unknown clock, until a day resolves there. Editing destinations never rewrites days, so the days alone miss it.
  const dayCodes = new Set(sorted.map((day) => normalizeCode(day.resolvedCountry)));
  for (const code of new Set(scopes.map((scope) => normalizeCode(scope.countryCode)))) {
    if (!UNSUPPORTED.has(code) || dayCodes.has(code)) continue;
    for (const day of sorted) lock(day.date, code, null);
  }

  return mergeSpans(locked.map(({ date, code, zone }) => ({
    ...dateSpan(date, zone), startDate: date, endDate: date, codes: [code],
  })));
}

// ---------------------------------------------------------------------------
// A person's state
// ---------------------------------------------------------------------------

function loadUser(userId) {
  const user = userId
    ? getDb().prepare('SELECT id, created_at, ai_cleared_at, ai_paused_at, ai_pause_reason, ai_pause_place FROM users WHERE id = ?').get(userId)
    : null;
  if (!user) throw new Error('AI access needs the acting user');
  return user;
}

// An account made after migration 043 has no ai_cleared_at: it has been clear since it was created (SQLite UTC text).
const clearedAtMs = (user) => Date.parse(user.ai_cleared_at ?? `${user.created_at.replace(' ', 'T')}Z`);

// D-43-2 (Plan 43): every trip the person owns or collaborates on, with the windows each one locks.
function personTrips(userId, sinceMs) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT t.id, t.title, t.end_date,
      (SELECT MAX(MAX(COALESCE(b.start_datetime, ''), COALESCE(b.end_datetime, ''))) FROM bookings b WHERE b.trip_id = t.id) AS last_booking
    FROM trips t
    WHERE t.owner_id = ? OR EXISTS (SELECT 1 FROM trip_collaborators tc WHERE tc.trip_id = t.id AND tc.user_id = ?)
    ORDER BY t.start_date, t.created_at
  `).all(userId, userId);

  // A trip that was over, bookings and all, days before the person was last clear cannot change their state.
  const cutoff = new Date(sinceMs - 3 * DAY_MS).toISOString().slice(0, 10);
  return rows
    .filter((row) => row.end_date >= cutoff || (row.last_booking ?? '').slice(0, 10) >= cutoff)
    .map((row) => {
      const { trip: { scopes }, days, bookings } = getTripDetail(row.id, userId);
      return {
        id: row.id,
        title: row.title,
        endDate: row.end_date,
        // D-43-12 (Plan 43): a trip is "without a country" only when neither a day nor a destination has one.
        hasCountry: days.some((day) => day.resolvedCountry) || scopes.some((scope) => scope.countryCode),
        windows: deriveLockWindows({ days, bookings, scopes }),
      };
    });
}

const ON = Object.freeze({ state: 'on', reason: null, place: null, lockedUntil: null, lockedUntilDate: null, pausedSince: null, pausedSinceDate: null });

// When the pause began. A window's start also has a date, on its own place's clock; a stamp is only an instant, so
// its date is null and the screen reads the instant on the phone's own clock.
function pausedFrom(starts) {
  const first = starts.reduce((a, b) => (Date.parse(b.at) < Date.parse(a.at) ? b : a));
  return { pausedSince: new Date(first.at).toISOString(), pausedSinceDate: first.date };
}

// The person's state and the trips it was worked out from. Stamps a lock the first time it is seen.
function evaluate(userId, now) {
  const user = loadUser(userId);
  const nowMs = now.getTime();
  const clearedMs = clearedAtMs(user);
  const trips = personTrips(userId, Math.min(clearedMs, nowMs));
  const windows = mergeLockWindows(trips.flatMap((trip) => trip.windows));

  const current = windows.find((w) => Date.parse(w.start) <= nowMs && nowMs < Date.parse(w.end));
  const ended = windows.filter((w) => Date.parse(w.end) > clearedMs && Date.parse(w.end) <= nowMs);
  const unresolvedStarts = [
    ...ended.map((w) => ({ at: w.start, date: w.startDate })),
    ...(user.ai_paused_at ? [{ at: user.ai_paused_at, date: null }] : []),
  ];

  if (current) {
    // D-43-9 (Plan 43): a lock that was seen is remembered, so deleting or moving the trip cannot turn AI on.
    const db = getDb();
    if (user.ai_pause_reason !== 'region') {
      db.prepare("UPDATE users SET ai_paused_at = ?, ai_pause_reason = 'region', ai_pause_place = ? WHERE id = ?")
        .run(now.toISOString(), current.place, userId);
    } else if (user.ai_pause_place !== current.place) {
      db.prepare('UPDATE users SET ai_pause_place = ? WHERE id = ?').run(current.place, userId);
    }
    return {
      trips,
      status: {
        state: 'locked',
        reason: 'region',
        place: current.place,
        lockedUntil: current.end,
        lockedUntilDate: addDays(current.endDate, 1),
        ...pausedFrom([{ at: current.start, date: current.startDate }, ...unresolvedStarts]),
      },
    };
  }

  // D-43-4 (Plan 43): AI never comes back by itself; an ended window or a stamp holds until the person says so.
  if (ended.length === 0 && !user.ai_pause_reason) return { trips, status: { ...ON } };

  const latest = [...ended].sort((a, b) => Date.parse(a.end) - Date.parse(b.end)).at(-1);
  const stamped = user.ai_pause_reason === 'region';
  const useWindowPlace = latest && (!stamped || Date.parse(latest.end) > Date.parse(user.ai_paused_at));
  return {
    trips,
    status: {
      ...ON,
      state: 'paused',
      reason: ended.length > 0 || stamped ? 'region' : 'manual',
      place: useWindowPlace ? latest.place : user.ai_pause_place,
      ...pausedFrom(unresolvedStarts),
    },
  };
}

function statusOf({ trips, status }, now) {
  const nowMs = now.getTime();
  const yesterday = new Date(nowMs - DAY_MS).toISOString().slice(0, 10);
  return {
    ...status,
    upcoming: trips
      .flatMap((trip) => trip.windows
        .filter((w) => Date.parse(w.end) > nowMs)
        .map((w) => ({
          tripId: trip.id, tripTitle: trip.title, start: w.start, end: w.end,
          startDate: w.startDate, endDate: w.endDate, place: w.place,
        })))
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start)),
    tripsWithoutCountry: trips
      .filter((trip) => trip.endDate >= yesterday && !trip.hasCountry)
      .map((trip) => ({ tripId: trip.id, tripTitle: trip.title })),
  };
}

export function aiStateFor(userId, now = new Date()) {
  return evaluate(userId, now).status;
}

export function aiStatusFor(userId, now = new Date()) {
  return statusOf(evaluate(userId, now), now);
}

// A date field reports half-typed years (0002-12-24), and a preview makes one day row per date.
const MAX_PREVIEW_DAYS = 730;

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const badPreview = (message) => Object.assign(new Error(message), { status: 400 });

function isRealDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

/**
 * D-43-15 (Plan 43): the windows a trip will lock once it is saved, for a new trip or for edits to a saved one
 * (`tripId`). It makes the real save inside a transaction, reads the windows and always rolls back, so it cannot
 * disagree with the lock. `bookings` are a new trip's extracted bookings, which are saved just after the trip.
 */
export function previewLockWindows(userId, input, now = new Date()) {
  const { tripId = null, startDate, endDate, destinations, bookings = [] } = isObject(input) ? input : {};
  if (!isRealDate(startDate) || !isRealDate(endDate) || endDate < startDate) {
    throw badPreview('startDate and endDate must be dates, in order');
  }
  if ((Date.parse(endDate) - Date.parse(startDate)) / DAY_MS >= MAX_PREVIEW_DAYS) {
    throw badPreview(`A preview covers at most ${MAX_PREVIEW_DAYS} days`);
  }
  if (!Array.isArray(destinations) || !Array.isArray(bookings) || !bookings.every(isObject)) {
    throw badPreview('destinations and bookings must be lists');
  }
  const pendingBookings = bookings.map((booking) => ({
    ...booking, detailsJson: isObject(booking.detailsJson) ? booking.detailsJson : {},
  }));

  const rollback = new Error('preview only');
  let windows = [];
  try {
    getDb().transaction(() => {
      const saved = tripId
        ? updateTrip(userId, tripId, { startDate, endDate, destinations }, { prewarmDiscovery: false })
        : createTrip(userId, { title: 'Preview', startDate, endDate, destinations }, { prewarmDiscovery: false });
      const { trip: { scopes }, days, bookings: counted } = getTripDetail(saved.trip.id, userId, { pendingBookings });
      windows = deriveLockWindows({ days, bookings: counted, scopes });
      throw rollback;
    })();
  } catch (error) {
    if (error !== rollback) throw error;
  }
  return windows
    .filter((w) => Date.parse(w.end) > now.getTime())
    .map(({ startDate: from, endDate: to, place }) => ({ startDate: from, endDate: to, place }));
}

export function aiPausedMessage(status) {
  if (status.state === 'locked') return `AI is paused while you are in ${status.place}.`;
  if (status.reason === 'region') return `AI is paused until you confirm you have left ${status.place}.`;
  return 'You paused AI.'; // D-43-13 (Plan 43)
}

export function isAiOn(actor) {
  return aiStateFor(actor).state === 'on';
}

export function assertAiAllowed(actor) {
  const now = new Date();
  const result = evaluate(actor, now);
  if (result.status.state === 'on') return;
  throw Object.assign(new Error(aiPausedMessage(result.status)), { status: 423, code: 'ai_paused', ai: statusOf(result, now) });
}

// D-43-5 (Plan 43): a person pauses their own AI for a visit Trippy cannot see. It adds nothing to a pause already there.
export function pauseAi(userId) {
  const now = new Date();
  if (aiStateFor(userId, now).state === 'on') {
    getDb().prepare("UPDATE users SET ai_paused_at = ?, ai_pause_reason = 'manual', ai_pause_place = NULL WHERE id = ?")
      .run(now.toISOString(), userId);
  }
  return aiStatusFor(userId, now);
}

// D-43-4 (Plan 43): the only way back to 'on', and never during a lock.
export function resumeAi(userId) {
  const now = new Date();
  const result = evaluate(userId, now);
  if (result.status.state === 'locked') {
    throw Object.assign(new Error(aiPausedMessage(result.status)), { status: 409, code: 'ai_locked', ai: statusOf(result, now) });
  }
  getDb().prepare('UPDATE users SET ai_cleared_at = ?, ai_paused_at = NULL, ai_pause_reason = NULL, ai_pause_place = NULL WHERE id = ?')
    .run(now.toISOString(), userId);
  return aiStatusFor(userId, now);
}

// ---------------------------------------------------------------------------
// The sweep
// ---------------------------------------------------------------------------

// D-43-9 (Plan 43): evaluates everyone, so a lock is stamped even for a person who never opens Trippy during it.
export function sweepAiLocks(now = new Date()) {
  for (const { id } of getDb().prepare('SELECT id FROM users').all()) {
    try {
      aiStateFor(id, now);
    } catch (error) {
      // Logged and carried on: one person's unreadable trip must not leave everyone after them unstamped.
      console.error('[ai] lock sweep failed user=%s:', id, error);
    }
  }
}

export function startAiLockSweep() {
  sweepAiLocks();
  const timer = setInterval(() => sweepAiLocks(), HOUR_MS);
  timer.unref();
  return () => clearInterval(timer);
}
