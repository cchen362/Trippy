import { naiveIsoToAbsolute } from './date.js';
import { dayDisplayLabel } from './dayGeo.js';
import { cardConditionLines } from '../components/logistics/cardConditions.js';
import { deadlineSortKey, deviceZone } from '../components/logistics/deadlineTime.js';
import { dueLines } from '../components/logistics/dueLines.js';
import { hasClockTime, legZone } from '../components/logistics/bookingDisplay.js';
import {
  arrivalLineText, beforeDepartureText, betweenLegsText, journeyRowText, legPlaceCity, onTheWayText,
  placeLines, planTimeline,
} from '../components/timeline/planJourneys.js';

/**
 * Plan 41 W2: what Today shows, as a pure function of the trip and the moment. No React, no device-local
 * date getters: every date and clock is worked out with Intl in an explicit zone. `deviceTz` is only the
 * last fallback for a trip whose first day names no zone (D-41-2, section 3.5).
 *
 * computeToday({ days, bookings, journeys, factsByBooking, now, deviceTz }) returns, flat and explicit:
 *
 * {
 *   day, dayIndex, dayCount,   // the trip day that is "today" on the trip's clock (null before/after the trip);
 *                              // dayIndex is 1-based
 *   here: { zone, city },      // where the trip says you are: the leg's origin while in the air, the layover
 *                              // city between legs, otherwise today's zone and city
 *   header: { title, journey },// the day's place, or while a journey is under way the journey's own title
 *   now: Item | null,          // D-41-3: the first thing in Plan order neither ticked nor passed; a journey
 *                              // under way is always Now. Null only on a day with nothing left and no hotel.
 *   nextFixed: { item, time, zone, zoneLabel, minutesAway, soon } | null,
 *                              // the next thing with a clock time, when Now is not itself that thing; null while
 *                              // a journey is under way (its block carries its own countdown). soon = under 60 min
 *   due: { key, label, at, tz, titles, instant, minutesAway } | null,   // D-41-6: first deadline within 24 hours
 *   earlier: Item[],           // passed or ticked, in Plan order (a ticked place carries doneAt)
 *   rest: Item[],              // everything else, in Plan order; a landed journey's arrival line sits here
 *   restZoneLabel,             // "London time" when the day's zone is not the one you are in, else null
 *   calm,                      // 'nothing-fixed' | 'nothing-else' | null
 *   tonight: { booking, stop, checkInToday, checkInTime } | null,   // null when the hotel is Now
 *   tomorrow: { kind: 'lands', text } | { kind: 'first', time, title, zoneLabel, item }
 *             | { kind: 'checkout', time, title, zoneLabel, item, then: { time, title, zoneLabel } | null } | null,
 * }
 *
 * Item: { kind, id, title, time, instant, zone, zoneLabel, stop, booking, journey, legs, tickable, ticked,
 *         doneAt, passed, note, duration, photo, ... } where kind is
 *   'place'    a stop that is not a booking's own (a transit stop with no booking included); tickable; passes by
 *              its clock when it has a time, else waits for a tick (D-41-7); note, duration and photo ride on it
 *   'booking'  a booking that is not a journey leg or a hotel (its own stop, or an anchor when it has none)
 *   'journey'  hosted by its first shown leg's stop (D-40-11: later legs' stops never appear); carries
 *              phase ('before' | 'on-the-way' | 'between'), legIndex, focusLeg, text {eyebrow,title,body,meta,time},
 *              countdownTo and countdownKind ('until' | 'remaining')
 *   'checkin'  the hotel's own stop on check-in day (carries checkInTime); only ever shown as Now, else Tonight
 *   'checkout' an anchor on check-out day (S-41-9)
 *   'hotel'    tonight's hotel, as Now once everything has passed (carries checkOut {date, time})
 *   'arrival'  Plan's arrival line once the journey has landed (arrived)
 * The Now item also carries `conditions` (up to two lines from the focused booking's documents, D-41-6).
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const SOON_MINUTES = 60;
const MAX_CONDITIONS = 2;

// ---------------------------------------------------------------------------------------- clock helpers

const zoneChecks = new Map();
function usableZone(tz) {
  if (typeof tz !== 'string' || !tz) return false;
  if (!zoneChecks.has(tz)) {
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone: tz });
      zoneChecks.set(tz, true);
    } catch {
      zoneChecks.set(tz, false);
    }
  }
  return zoneChecks.get(tz);
}
const zoneOr = (tz, fallback) => (usableZone(tz) ? tz : fallback);

const wallFormats = new Map();
// Wall-clock { date: 'YYYY-MM-DD', time: 'HH:MM' } of an instant in a zone, via Intl.
function wallClock(instant, tz) {
  let format = wallFormats.get(tz);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    wallFormats.set(tz, format);
  }
  const parts = format.formatToParts(instant);
  const get = (type) => parts.find((p) => p.type === type).value;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

const dateOf = (iso) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : '');
const clockOf = (iso) => (hasClockTime(iso) ? iso.slice(11, 16) : '');
const instantAt = (date, clock, tz) => naiveIsoToAbsolute(`${date}T${clock}`, tz);
const minutesUntil = (instant, now) => Math.round((instant.getTime() - now.getTime()) / MINUTE_MS);

// D-41-2, section 3.5: each day's zone is the one /detail derived; a day with none takes the previous day's, and a
// first day with none takes the device's.
function dayZones(days, fallback) {
  let previous = fallback;
  return days.map((day) => {
    previous = zoneOr(day.timeZone, previous);
    return previous;
  });
}

// "Today" outside a journey (D-41-2): the earliest day whose date is now's wall date in that day's own zone;
// if none matches (a gap where zones jump forward), the latest day whose own midnight has passed. Before the
// first day, and after the last, there is no day.
function locateDay(days, zones, now) {
  const exact = days.findIndex((day, i) => wallClock(now, zones[i]).date === day.date);
  if (exact >= 0) return exact;
  let latest = -1;
  days.forEach((day, i) => {
    if (instantAt(day.date, '00:00', zones[i]) <= now) latest = i;
  });
  return latest >= 0 && latest < days.length - 1 ? latest : -1;
}

// ------------------------------------------------------------------------------------------- bookings

const TRANSPORT = new Set(['flight', 'train', 'bus', 'ferry']);

// A booking's own zone on one side: a transport leg reads its stored or airport zone, any other booking
// (a hotel above all) the zone it was written in.
function bookingZone(booking, side, fallback) {
  if (TRANSPORT.has(booking.type)) return zoneOr(legZone(booking, side), fallback);
  return zoneOr(booking.originTz || booking.destinationTz, fallback);
}

function stopOfEachBooking(days) {
  const map = new Map();
  for (const day of days) {
    for (const stop of day.stops || []) {
      if (stop.bookingId != null && !map.has(stop.bookingId)) map.set(stop.bookingId, stop);
    }
  }
  return map;
}

// ------------------------------------------------------------------------------------------- journeys

// A journey as the clock sees it (section 3.3). A journey whose legs are missing, carry no clock time, or
// that has no stop to host its row is left alone: its bookings then read as ordinary ones.
function describeJourney(journey, bookingsById, stopOfBooking, fallbackZone, now) {
  const legs = journey.legIds.map((id) => bookingsById.get(id));
  if (legs.length === 0 || !legs.every(Boolean)) return null;
  if (!legs.every((leg) => hasClockTime(leg.startDatetime) && hasClockTime(leg.endDatetime))) return null;
  const hostLeg = legs.find((leg) => stopOfBooking.has(leg.id));
  if (!hostLeg) return null;

  const oZones = legs.map((leg) => bookingZone(leg, 'origin', fallbackZone));
  const dZones = legs.map((leg, i) => bookingZone(leg, 'destination', oZones[i]));
  const deps = legs.map((leg, i) => naiveIsoToAbsolute(leg.startDatetime, oZones[i]));
  const arrs = legs.map((leg, i) => naiveIsoToAbsolute(leg.endDatetime, dZones[i]));

  let phase = 'landed';
  let legIndex = legs.length - 1;
  if (now < deps[0]) {
    phase = 'before';
    legIndex = 0;
  } else {
    for (let i = 0; i < legs.length; i += 1) {
      if (deps[i] <= now && now < arrs[i]) { phase = 'on-the-way'; legIndex = i; break; }
      if (arrs[i] <= now && i + 1 < legs.length && now < deps[i + 1]) { phase = 'between'; legIndex = i + 1; break; }
    }
  }
  return { journey, legs, oZones, dZones, deps, arrs, phase, legIndex, hostStop: stopOfBooking.get(hostLeg.id) };
}

// ----------------------------------------------------------------------------------------------- items

function newItem(kind, fields) {
  return {
    kind, id: null, title: '', time: null, instant: null, zone: null, zoneLabel: null,
    stop: null, booking: null, journey: null, legs: null,
    tickable: false, ticked: false, doneAt: null, passed: false,
    ...fields,
  };
}

const labelFor = (zone, city, hereZone) => (zone && city && zone !== hereZone ? `${city} time` : null);

function journeyItem(ctx, info, stop, forNow) {
  const { journey, legs, phase, legIndex } = info;
  const focusLeg = legs[legIndex];
  let text;
  let countdownTo = null;
  let countdownKind = null;
  if (phase === 'on-the-way') {
    const zoneLabel = labelFor(info.dZones[legIndex], legPlaceCity(focusLeg, 'destination'), ctx.here.zone) || '';
    text = onTheWayText(journey, legs, legIndex, { zoneLabel });
    countdownTo = info.arrs[legIndex];
    countdownKind = 'remaining';
  } else if (phase === 'between') {
    const zoneLabel = labelFor(info.dZones[legIndex], legPlaceCity(focusLeg, 'destination'), ctx.here.zone) || '';
    text = betweenLegsText(journey, legs, legIndex, { zoneLabel });
    countdownTo = info.deps[legIndex];
    countdownKind = 'until';
  } else {
    text = forNow ? beforeDepartureText(journey, legs) : journeyRowText(journey, legs);
    countdownTo = info.deps[0];
    countdownKind = 'until';
  }
  const instant = phase === 'between' ? info.deps[legIndex] : info.deps[0];
  const zone = phase === 'between' ? info.oZones[legIndex] : info.oZones[0];
  const city = legPlaceCity(phase === 'between' ? focusLeg : legs[0], 'origin');
  return newItem('journey', {
    id: stop?.id ?? journey.id, title: text.title, time: text.time || null, instant, zone, zoneLabel: labelFor(zone, city, ctx.here.zone),
    stop, journey, legs, booking: focusLeg, phase, legIndex, focusLeg, text, countdownTo, countdownKind,
  });
}

function placeItem(ctx, stop, dayCity, dayZone) {
  const instant = stop.time ? instantAt(ctx.day.date, stop.time, dayZone) : null;
  return newItem('place', {
    id: stop.id, title: stop.title, time: stop.time || null, instant, zone: dayZone, zoneLabel: labelFor(dayZone, dayCity, ctx.here.zone),
    stop, tickable: true, ticked: Boolean(stop.doneAt), doneAt: stop.doneAt || null,
    note: stop.note || '', duration: stop.duration || '',
    photo: stop.unsplashPhotoUrl ? { url: stop.unsplashPhotoUrl, attribution: stop.photoAttribution || null } : null,
  });
}

function bookingStartInstant(booking, stop, dayDate, zone, dayZone) {
  if (hasClockTime(booking.startDatetime)) return naiveIsoToAbsolute(booking.startDatetime, zone);
  return stop?.time ? instantAt(dayDate, stop.time, dayZone) : null;
}

function bookingItem(ctx, booking, stop, dayCity, dayZone) {
  const zone = bookingZone(booking, 'origin', dayZone);
  const city = TRANSPORT.has(booking.type) ? legPlaceCity(booking, 'origin') || dayCity : dayCity;
  const instant = bookingStartInstant(booking, stop, ctx.day.date, zone, dayZone);
  const clock = clockOf(booking.startDatetime) || stop?.time || null;
  return newItem('booking', {
    id: stop?.id ?? `booking-${booking.id}`, title: stop?.title || booking.title, time: clock, instant, zone,
    zoneLabel: labelFor(zone, city, ctx.here.zone), stop, booking,
  });
}

function checkinItem(ctx, booking, stop, dayCity, dayZone) {
  const zone = bookingZone(booking, 'origin', dayZone);
  const clock = clockOf(booking.startDatetime) || stop.time || null;
  return newItem('checkin', {
    id: stop.id, title: booking.title, time: clock, instant: bookingStartInstant(booking, stop, ctx.day.date, zone, dayZone),
    zone, zoneLabel: labelFor(zone, dayCity, ctx.here.zone), stop, booking, checkInTime: clock,
  });
}

// S-41-9: check-out is an anchor on check-out day, synthetic because the hotel's own stop sits on check-in day.
function checkoutItem(ctx, booking, stop, dayCity, dayZone) {
  const zone = bookingZone(booking, 'origin', dayZone);
  return newItem('checkout', {
    id: `checkout-${booking.id}`, title: booking.title, time: clockOf(booking.endDatetime),
    instant: naiveIsoToAbsolute(booking.endDatetime, zone), zone, zoneLabel: labelFor(zone, dayCity, ctx.here.zone), stop, booking,
  });
}

function arrivalItem(ctx, line) {
  const info = ctx.jinfoById.get(line.journey.id);
  if (!info || info.arrs[info.arrs.length - 1] > ctx.now) return null;
  const text = arrivalLineText(line.journey, info.legs);
  const zone = info.dZones[info.dZones.length - 1];
  return newItem('arrival', {
    id: `arrival-${line.journey.id}`, title: text.title, time: text.time || null, instant: info.arrs[info.arrs.length - 1], zone,
    zoneLabel: labelFor(zone, legPlaceCity(info.legs[info.legs.length - 1], 'destination'), ctx.here.zone),
    journey: line.journey, legs: info.legs, text, arrived: true,
  });
}

// One day's items in Plan order: its stops (folded legs left out, D-40-11), Plan's arrival line once the
// journey has landed, and the synthetic anchors Plan has no row for (check-out; a booking with no stop).
function buildItems(ctx, idx) {
  const day = ctx.days[idx];
  const dayZone = ctx.zones[idx];
  const dayCity = dayDisplayLabel(day);
  const dayCtx = { ...ctx, day };
  const dp = ctx.plan.get(day.id) || { rows: new Map(), folded: new Set(), lines: [] };
  const stops = [...(day.stops || [])].sort((a, b) => a.sortOrder - b.sortOrder).filter((s) => !dp.folded.has(s.id));

  const items = [];
  for (const entry of placeLines(stops, dp.lines.filter((line) => line.kind === 'arrival'))) {
    if (entry.kind === 'line') {
      const item = arrivalItem(dayCtx, entry.line);
      if (item) items.push(item);
      continue;
    }
    const { stop } = entry;
    const booking = stop.bookingId != null ? ctx.bookingsById.get(stop.bookingId) || null : null;
    const row = dp.rows.get(stop.id);
    const info = row ? ctx.jinfoById.get(row.journey.id) : null;
    if (info) items.push(journeyItem(dayCtx, info, stop, false));
    else if (booking?.type === 'hotel') items.push(checkinItem(dayCtx, booking, stop, dayCity, dayZone));
    else if (booking) items.push(bookingItem(dayCtx, booking, stop, dayCity, dayZone));
    else items.push(placeItem(dayCtx, stop, dayCity, dayZone));
  }

  const synthetic = [];
  for (const booking of ctx.bookings) {
    if (booking.type === 'hotel') {
      if (dateOf(booking.endDatetime) === day.date && hasClockTime(booking.endDatetime)) {
        synthetic.push(checkoutItem(dayCtx, booking, ctx.stopOfBooking.get(booking.id) || null, dayCity, dayZone));
      }
    } else if (!ctx.legIds.has(booking.id) && !ctx.stopOfBooking.has(booking.id)
      && dateOf(booking.startDatetime) === day.date && hasClockTime(booking.startDatetime)) {
      synthetic.push(bookingItem(dayCtx, booking, null, dayCity, dayZone));
    }
  }
  // Each goes right after the last timed item at or before its own time, or to the start of the day.
  synthetic.sort((a, b) => a.instant - b.instant);
  for (const item of synthetic) {
    let at = 0;
    items.forEach((other, i) => {
      if (other.kind !== 'arrival' && other.instant && other.instant <= item.instant) at = i + 1;
    });
    items.splice(at, 0, item);
  }
  return items;
}

// ---------------------------------------------------------------------------------- the passing rule

const isFixed = (item) => item.kind !== 'arrival' && item.instant !== null;

// D-41-7: anything with a clock time passes at its own instant; only a place with no time waits for a tick. A timed place may still be ticked early.
/**
 * The one rule for what has been left behind (Plan 41 section 3.4). Kept in one place because an owner ruling may
 * revise it. `items` is the day in Plan order; sets item.passed on each.
 *  - Anything with a clock time passes at its own instant: a timed place (a transit stop with no booking is one), a
 *    booking's own stop, a journey's departure, a check-in and a check-out. A timed place that is ticked early
 *    is passed at once, and stays passed after its time whether ticked or not.
 *  - A place with no time passes when it is ticked, or when a fixed time placed after it in the day has passed.
 *  - An arrival line passes (folds into earlier) once a fixed time after it has passed.
 */
function applyPassingRule(items, now) {
  const laterFixedPassed = (i) => items.some((other, j) => j > i && isFixed(other) && other.instant <= now);
  items.forEach((item, i) => {
    if (item.kind === 'arrival') item.passed = laterFixedPassed(i);
    else if (item.instant !== null) item.passed = item.ticked || item.instant <= now;
    else item.passed = item.ticked || laterFixedPassed(i);
  });
}

// ----------------------------------------------------------------------------------- the pieces

// Tonight's hotel: check-in ≤ date < check-out. Overlapping stays resolve as the backend's activeHotelForNight
// does (Plan 9 Wave 3 D5): the latest check-in wins, a tie going to the latest createdAt.
function tonightOf(ctx, day) {
  let booking = null;
  for (const b of ctx.bookings) {
    const checkIn = dateOf(b.startDatetime);
    const checkOut = dateOf(b.endDatetime);
    if (b.type !== 'hotel' || !checkIn || !checkOut || !(checkIn <= day.date && day.date < checkOut)) continue;
    const held = booking ? dateOf(booking.startDatetime) : '';
    if (!booking || checkIn > held || (checkIn === held && (b.createdAt || '') > (booking.createdAt || ''))) booking = b;
  }
  if (!booking) return null;
  return {
    booking,
    stop: ctx.stopOfBooking.get(booking.id) || null,
    checkInToday: dateOf(booking.startDatetime) === day.date,
    checkInTime: clockOf(booking.startDatetime) || null,
  };
}

// D-41-6: the first deadline (in Due's own order) that falls due within the next 24 hours of the trip's clock. A deadline
// with a zone counts by its instant; one with no zone counts by its day on the trip's clock, today or tomorrow when it
// is date-only (the whole day is its due moment, so "tomorrow" is near enough to be worth a line).
function dueWithin24h(ctx) {
  const hereDate = wallClock(ctx.now, ctx.here.zone).date;
  for (const entry of dueLines(ctx.bookings, ctx.factsByBooking, ctx.now, ctx.here.zone)) {
    const timed = entry.at.length >= 16 && entry.at[10] === 'T';
    let instant = null;
    let counts;
    if (!entry.tz && !timed) {
      counts = [hereDate, addDays(hereDate, 1)].includes(entry.at.slice(0, 10));
    } else {
      instant = new Date(deadlineSortKey({ at: entry.at, tz: entry.tz }, ctx.here.zone));
      counts = instant > ctx.now && instant.getTime() - ctx.now.getTime() <= DAY_MS;
    }
    if (counts) {
      return { ...entry, instant: timed || entry.tz ? instant : null, minutesAway: instant ? minutesUntil(instant, ctx.now) : null };
    }
  }
  return null;
}

// Section 3.2 and the mockup: a journey landing tomorrow reads "Lands 07:10 in London."; otherwise tomorrow's first thing
// with a clock time, a journey named by its title. EK007 is never "tomorrow's start" (S-41-1): folded legs never appear.
// A check-out is a deadline, not a start (F-41-50): when it comes first it is its own kind, and `then` is the next timed
// thing that is not another check-out.
function tomorrowOf(ctx, idx) {
  const today = ctx.days[idx];
  const tomorrowDate = addDays(today.date, 1);
  for (const info of ctx.jinfos) {
    const last = info.legs[info.legs.length - 1];
    if (info.phase !== 'landed' && dateOf(info.legs[0].startDatetime) <= today.date && dateOf(last.endDatetime) === tomorrowDate) {
      const { title } = arrivalLineText(info.journey, info.legs);
      const clock = clockOf(last.endDatetime);
      return { kind: 'lands', text: `Lands ${clock}${title ? ` in ${title}` : ''}.` };
    }
  }
  if (!ctx.days[idx + 1] || ctx.days[idx + 1].date !== tomorrowDate) return null;
  // The sort is stable, so things at the same instant keep Plan order.
  const timed = buildItems(ctx, idx + 1)
    .filter((item) => item.kind !== 'arrival' && item.instant)
    .sort((a, b) => a.instant - b.instant);
  const [first] = timed;
  if (!first) return null;
  const line = { time: first.time, title: first.title, zoneLabel: first.zoneLabel, item: first };
  if (first.kind !== 'checkout') return { kind: 'first', ...line };
  const next = timed.find((item) => item.kind !== 'checkout');
  return { kind: 'checkout', ...line, then: next ? { time: next.time, title: next.title, zoneLabel: next.zoneLabel } : null };
}

function withNowDetails(ctx, item) {
  const conditions = item.booking
    ? cardConditionLines(ctx.factsByBooking?.[item.booking.id], ctx.now, ctx.here.zone).slice(0, MAX_CONDITIONS)
    : [];
  const detailed = { ...item, conditions };
  if (item.kind !== 'journey') {
    const ahead = item.instant && item.instant > ctx.now;
    detailed.countdownTo = ahead ? item.instant : null;
    detailed.countdownKind = ahead ? 'until' : null;
  }
  if (item.kind === 'hotel') {
    detailed.checkOut = { date: dateOf(item.booking.endDatetime), time: clockOf(item.booking.endDatetime) || null };
  }
  return detailed;
}

function emptyToday(days, zone) {
  return {
    day: null, dayIndex: null, dayCount: days.length, here: { zone, city: '' }, header: { title: '', journey: false },
    now: null, nextFixed: null, due: null, earlier: [], rest: [], restZoneLabel: null, calm: null, tonight: null, tomorrow: null,
  };
}

// ----------------------------------------------------------------------------------------- the model

export function computeToday({ days = [], bookings = [], journeys = [], factsByBooking = {}, now = new Date(), deviceTz } = {}) {
  const fallbackZone = zoneOr(deviceTz, zoneOr(deviceZone(), 'UTC'));
  const zones = dayZones(days, fallbackZone);
  const bookingsById = new Map(bookings.map((b) => [b.id, b]));
  const stopOfBooking = stopOfEachBooking(days);
  const jinfos = journeys
    .map((journey) => describeJourney(journey, bookingsById, stopOfBooking, fallbackZone, now))
    .filter(Boolean);
  const jinfoById = new Map(jinfos.map((info) => [info.journey.id, info]));
  const legIds = new Set(jinfos.flatMap((info) => info.legs.map((leg) => leg.id)));
  const plan = planTimeline({ days, bookings, journeys });

  // The trip's clock (D-41-2): a journey under way fixes where you are; otherwise it is today's zone.
  const underWay = jinfos.find((info) => info.phase === 'on-the-way' || info.phase === 'between') || null;
  let idx = -1;
  let here = null;
  if (underWay) {
    const i = underWay.legIndex;
    here = underWay.phase === 'on-the-way'
      ? { zone: underWay.oZones[i], city: legPlaceCity(underWay.legs[i], 'origin') }
      : { zone: underWay.dZones[i - 1], city: legPlaceCity(underWay.legs[i - 1], 'destination') };
    const wallDate = wallClock(now, here.zone).date;
    idx = days.findIndex((day) => day.date === wallDate);
  }
  if (idx < 0) idx = locateDay(days, zones, now);
  if (idx < 0) return emptyToday(days, here?.zone || fallbackZone);
  const day = days[idx];
  if (!here) here = { zone: zones[idx], city: dayDisplayLabel(day) };

  const ctx = { days, zones, bookings, bookingsById, stopOfBooking, jinfos, jinfoById, legIds, plan, factsByBooking, now, here, day };
  const tonightStay = tonightOf(ctx, day);
  const items = buildItems(ctx, idx);
  applyPassingRule(items, now);

  // Now (D-41-3): a journey under way always; otherwise the first item neither ticked nor passed; once everything
  // has passed, tonight's hotel.
  let nowItem = null;
  if (underWay) {
    nowItem = journeyItem(ctx, underWay, underWay.hostStop, true);
  } else {
    nowItem = items.find((item) => item.kind !== 'arrival' && !item.passed) || null;
    if (nowItem?.kind === 'journey') nowItem = journeyItem(ctx, jinfoById.get(nowItem.journey.id), nowItem.stop, true);
    if (!nowItem && tonightStay) {
      nowItem = newItem('hotel', {
        id: `hotel-${tonightStay.booking.id}`, title: tonightStay.booking.title, stop: tonightStay.stop, booking: tonightStay.booking,
      });
    }
  }
  const nowSource = nowItem && items.find((item) => item.id === nowItem.id && item.kind === nowItem.kind);
  if (nowItem) nowItem = withNowDetails(ctx, nowItem);

  const earlier = [];
  const rest = [];
  for (const item of items) {
    if (item === nowSource || item.kind === 'checkin') continue;
    (item.ticked || item.passed ? earlier : rest).push(item);
  }

  let nextFixed = null;
  if (!underWay) {
    const ahead = items
      .filter((item) => item.kind !== 'arrival' && item.instant && item.instant > now && !item.ticked && !item.passed)
      .reduce((best, item) => (!best || item.instant < best.instant ? item : best), null);
    if (ahead && ahead !== nowSource) {
      const minutesAway = minutesUntil(ahead.instant, now);
      nextFixed = { item: ahead, time: ahead.time, zone: ahead.zone, zoneLabel: ahead.zoneLabel, minutesAway, soon: minutesAway < SOON_MINUTES };
    }
  }

  let calm = null;
  if (underWay && rest.length === 0) calm = 'nothing-else';
  else if (!underWay && !items.some(isFixed)) calm = 'nothing-fixed';

  const hotelIsNow = nowItem && (nowItem.kind === 'hotel' || nowItem.kind === 'checkin')
    && tonightStay && nowItem.booking?.id === tonightStay.booking.id;
  const dayCity = dayDisplayLabel(day);

  return {
    day,
    dayIndex: idx + 1,
    dayCount: days.length,
    here,
    header: underWay
      ? { title: journeyRowText(underWay.journey, underWay.legs).title, journey: true }
      : { title: dayCity, journey: false },
    now: nowItem,
    nextFixed,
    due: dueWithin24h(ctx),
    earlier,
    rest,
    restZoneLabel: labelFor(zones[idx], dayCity, here.zone),
    calm,
    tonight: hotelIsNow ? null : tonightStay,
    tomorrow: tomorrowOf(ctx, idx),
  };
}
