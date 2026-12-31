// The rules of the pasted-plan review (Plan 47): what the four steps show, what blocks going on, and what is sent back.
// Pure, no React. A plan's days are numbers; a date is always worked out from the trip's first day.
import { toBookingConfirmPayload } from '../services/bookingPayload.js';
import { canonicalGeoKey } from './geoIdentity.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const JOURNEY_TYPES = ['flight', 'train', 'bus', 'ferry'];

export const isJourney = (type) => JOURNEY_TYPES.includes(type);

/** Mirrors addDays and layBooking of backend/src/services/planRules.js; planReview.test.js holds them equal. */
export const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export function layBooking(booking, startDate) {
  const { startDay, endDay, startTime, endTime } = booking.plan ?? {};
  if (!startDate) return booking;
  const isStay = booking.type === 'hotel';
  const at = (day, time) => (day && time ? `${addDays(startDate, day - 1)}T${time}:00` : null);
  const start = booking.startDatetime ?? at(startDay, startTime || (isStay ? '15:00' : ''));
  const end = booking.endDatetime ?? at(endDay ?? (isStay ? null : startDay), endTime || (isStay ? '11:00' : ''));
  return { ...booking, startDatetime: start, endDatetime: booking.endDatetime ?? (start && end && end <= start ? null : end) };
}

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

// A date field reports half-typed years, which parse but name no day of any trip.
export const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

const dateText = (date, options) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });

/** "Wed 12 May" */
export const formatDay = (date) => dateText(date, { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
/** "Wed 12", for a day pill. */
export const formatPill = (date) => `${dateText(date, { weekday: 'short' })} ${dateText(date, { day: 'numeric' })}`;

// Wall-clock text is sliced out of the string itself: it is the time at the place, and no zone may move it.
const dateOfIso = (iso) => (iso ? iso.slice(0, 10) : '');
const timeOfIso = (iso) => (iso ? iso.slice(11, 16) : '');

export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
const counted = (n) => NUMBER_WORDS[n] ?? String(n);
export const joinWords = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// ---------------------------------------------------------------------------
// The draft the traveller changes
// ---------------------------------------------------------------------------

export function draftOf(extraction) {
  const { trip, days, undated } = extraction.plan;
  return {
    title: trip.title,
    startDate: trip.startDate,
    endDate: trip.endDate,
    dayCount: trip.dayCount,
    chips: trip.destinations.map(({ city, countryCode }) => ({ label: city, countryCode: countryCode ?? null, kind: null, placeId: null, bounds: null })),
    bookings: extraction.bookings.map((data, index) => ({ id: `b${index}`, data })),
    days,
    undated,
    removed: {},
    travellers: 'couple',
    pace: 'moderate',
    interestTags: [],
  };
}

export const toggleRemoved = (draft, id) => ({ ...draft, removed: { ...draft.removed, [id]: !draft.removed[id] } });

/** A booking with the dates it has on a trip that starts on the draft's first day. */
export const laidBooking = (draft, entry) => layBooking(entry.data, isDate(draft.startDate) ? draft.startDate : '');
export const keptBookings = (draft) => draft.bookings.filter(({ id }) => !draft.removed[id]).map((entry) => laidBooking(draft, entry));
export const keptPlaces = (draft, day) => day.places.filter((place) => !draft.removed[place.ref]);
export const keptUndated = (draft) => draft.undated.filter((place) => !draft.removed[place.ref]);

/** How many days the plan itself runs to. */
export const planLength = (draft) => Math.max(draft.dayCount, 0, ...draft.days.map((d) => d.day));

export function dayOf(draft, number) {
  return draft.days.find((d) => d.day === number) ?? { day: number, night: null, places: [] };
}

export const dateOfDay = (draft, number) => (isDate(draft.startDate) ? addDays(draft.startDate, number - 1) : '');

export function daysShown(draft) {
  const all = Array.from({ length: planLength(draft) }, (_, i) => i + 1);
  if (!isDate(draft.startDate) || !isDate(draft.endDate)) return all;
  return all.filter((number) => dateOfDay(draft, number) <= draft.endDate);
}

/** The days that still hold places and fall after the trip's last day. */
export function lateDays(draft) {
  const { startDate, endDate } = draft;
  if (!isDate(startDate) || !isDate(endDate) || endDate < startDate) return [];
  return draft.days
    .filter((day) => dateOfDay(draft, day.day) > endDate && keptPlaces(draft, day).length > 0)
    .map((day) => day.day)
    .sort((a, b) => a - b);
}

export function leaveDaysOut(draft, numbers) {
  const removed = { ...draft.removed };
  numbers.forEach((number) => dayOf(draft, number).places.forEach((place) => { removed[place.ref] = true; }));
  return { ...draft, removed };
}

/** Moving the first day keeps the trip's length. A list without days keeps its end, unless that is now before the start. */
export function changeStart(draft, startDate) {
  const { startDate: before, endDate, dayCount } = draft;
  if (!isDate(startDate)) return { ...draft, startDate };
  if (dayCount === 0) return { ...draft, startDate, endDate: isDate(endDate) && endDate < startDate ? startDate : endDate };
  const length = isDate(before) && isDate(endDate) && endDate >= before ? daysBetween(before, endDate) : null;
  if (length !== null) return { ...draft, startDate, endDate: addDays(startDate, length) };
  if (!endDate) return { ...draft, startDate, endDate: addDays(startDate, dayCount - 1) };
  return { ...draft, startDate };
}

/**
 * Starting the trip earlier, for a booking before it: only the first day moves. Every place and every day number counts
 * on from the new first day, so each stays on the calendar date it had.
 */
export function startTripOn(draft, startDate) {
  const shift = daysBetween(startDate, draft.startDate);
  const moved = (number) => (number ? number + shift : number);
  return {
    ...draft,
    startDate,
    dayCount: draft.dayCount ? draft.dayCount + shift : 0,
    days: draft.days.map((d) => ({ ...d, day: d.day + shift })),
    bookings: draft.bookings.map(({ id, data }) => ({
      id, data: data.plan ? { ...data, plan: { ...data.plan, startDay: moved(data.plan.startDay), endDay: moved(data.plan.endDay) } } : data,
    })),
  };
}

const sameMinute = (a, b) => (a ?? '').slice(0, 16) === (b ?? '').slice(0, 16);

/**
 * What the booking form sent back, merged into the draft. A side whose value the person did not change stays unstated, so
 * it still follows the trip's first day. A changed side is now stated, and its plan day is cleared so the server cannot
 * fill it back in.
 */
export function mergeBookingEdit(draft, id, formData) {
  const entry = draft.bookings.find((b) => b.id === id);
  const laid = laidBooking(draft, entry);
  const data = { ...entry.data, ...formData };
  const plan = entry.data.plan ? { ...entry.data.plan, assumed: false } : entry.data.plan;
  const startKept = sameMinute(formData.startDatetime, laid.startDatetime);
  const endKept = sameMinute(formData.endDatetime, laid.endDatetime);
  if (startKept) data.startDatetime = entry.data.startDatetime;
  if (endKept) data.endDatetime = entry.data.endDatetime;
  if (plan) {
    if (!startKept) {
      // A journey without an arrival day lands the day it leaves, so that day is written down before it is cleared.
      if (endKept && data.type !== 'hotel') plan.endDay = plan.endDay ?? plan.startDay;
      plan.startDay = null;
      plan.startTime = '';
    }
    if (!endKept) {
      plan.endDay = null;
      plan.endTime = '';
    }
  }
  data.plan = plan;
  return { ...draft, bookings: draft.bookings.map((b) => (b.id === id ? { id, data } : b)) };
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const BOOKING_NAMES = {
  flight: ['a flight', 'flights'], train: ['a train', 'trains'], bus: ['a bus', 'buses'], ferry: ['a ferry', 'ferries'],
  hotel: ['a place to stay', 'places to stay'], other: ['a booking', 'bookings'],
};

// One or two bookings are named by kind; more are counted.
function bookingParts(bookings) {
  if (bookings.length === 0) return [];
  if (bookings.length > 2) return [`${counted(bookings.length).toLowerCase()} bookings`];
  const [first, second] = bookings;
  if (second && first.type === second.type) return [`two ${BOOKING_NAMES[first.type][1]}`];
  return bookings.map((b) => BOOKING_NAMES[b.type][0]);
}

/** The line that opens the first step, about the plan as it was read. */
export function openingLine({ bookings, plan: { trip, days, undated } }) {
  const where = joinWords(trip.destinations.map((d) => d.city));
  const inWhere = where ? ` in ${where}` : '';
  const dayCount = Math.max(trip.dayCount, 0, ...days.map((d) => d.day));
  const onDays = days.reduce((n, d) => n + d.places.length, 0);
  const booked = bookingParts(bookings);

  if (dayCount === 0) {
    const places = onDays + undated.length;
    const count = booked.length === 0 ? counted(places) : String(places);
    const parts = [...booked, ...(places ? [`${count} ${places === 1 ? 'place' : 'places'}`] : [])];
    const subject = parts.length ? `${capital(joinWords(parts))}${inWhere}, and no days yet.` : `No days yet${inWhere}.`;
    return `${subject} A good start.`;
  }

  const first = `${counted(dayCount)} ${dayCount === 1 ? 'day' : 'days'}${inWhere}.`;
  const parts = [...booked, ...(onDays ? [`${plural(onDays, 'place')} on your days`] : [])];
  let rest = joinWords(parts);
  if (undated.length) {
    if (onDays) rest = `${parts.join(', ')}, and ${undated.length} more you have not placed yet`;
    else rest = joinWords([...parts, `${plural(undated.length, 'place')} you have not placed yet`]);
  }
  if (!rest) return first;
  // A number that starts the sentence is written as a word.
  const lead = /^\d+/.exec(rest)?.[0];
  return `${first} ${capital(lead ? `${counted(Number(lead))}${rest.slice(lead.length)}` : rest)}.`;
}

// D-47-19 (Plan 47): the review is these steps, never one long sheet.
export function stepsOf(draft) {
  const dated = planLength(draft) > 0;
  return [
    { key: 'trip', label: 'Trip', headline: 'Here is your trip.' },
    draft.bookings.length > 0 && { key: 'booked', label: 'Booked', headline: 'What is already booked.', next: 'Next: Bookings' },
    (dated || draft.undated.length > 0) && {
      key: 'days',
      label: dated ? 'Days' : 'Places',
      headline: dated ? 'Your days.' : 'Your places.',
      next: dated ? 'Next: Your days' : 'Next: Your places',
    },
    { key: 'you', label: 'You', headline: 'And how do you travel?', next: 'Last step' },
  ].filter(Boolean);
}

/** Why the review cannot go on, or ''. */
export function blockReason(draft) {
  if (!draft.title.trim()) return 'Give the trip a title to go on.';
  if (!isDate(draft.startDate)) return 'Choose a start date to go on.';
  if (!isDate(draft.endDate)) return 'Choose an end date to go on.';
  if (draft.endDate < draft.startDate) return 'The trip ends before it starts.';
  if (draft.chips.length === 0) return 'Add a destination to go on.';
  if (lateDays(draft).length > 0) return 'Choose what happens to the last days.';
  return '';
}

export const nothingToSave = (draft) => (
  keptBookings(draft).length === 0 && keptUndated(draft).length === 0 && draft.days.every((d) => keptPlaces(draft, d).length === 0)
);

/** A day's town: where it is slept, else the last night before it, else its first place, else the trip's first destination. */
export function townOfDay(draft, number) {
  const night = draft.days.filter((d) => d.day <= number && d.night?.city).sort((a, b) => a.day - b.day).at(-1)?.night;
  return night?.city || dayOf(draft, number).places.find((p) => p.city)?.city || draft.chips[0]?.label || '';
}

/** Days that follow each other in one town, with the nights slept there, for the desktop day list. */
export function nightGroups(draft) {
  const groups = [];
  for (const number of daysShown(draft)) {
    const town = townOfDay(draft, number);
    if (groups.at(-1)?.town !== town) groups.push({ town, nights: 0, days: [] });
    const group = groups.at(-1);
    group.days.push(number);
    if (dayOf(draft, number).night) group.nights += 1;
  }
  return groups;
}

// One booking's lines on one date: [sort time, words].
function linesOn(booking, date) {
  const { type, title, startDatetime: start, endDatetime: end } = booking;
  const startDate = dateOfIso(start);
  const endDate = dateOfIso(end);
  const startTime = timeOfIso(start);
  const endTime = timeOfIso(end);
  const at = (time, words) => (time ? `${words} at ${time}` : words);
  if (type === 'hotel') {
    return [
      endDate === date && [endTime, `Check out of ${title}`],
      startDate === date && [startTime, `Check in at ${title}`],
    ].filter(Boolean);
  }
  if (isJourney(type)) {
    if (startDate === date && endDate === date && startTime && endTime) return [[startTime, `${title}, ${startTime} → ${endTime}`]];
    return [
      startDate === date && [startTime, at(startTime, `${title} leaves`)],
      endDate === date && endDate !== startDate && [endTime, at(endTime, `${title} arrives`)],
    ].filter(Boolean);
  }
  return startDate === date ? [[startTime, startTime ? `${title}, ${startTime}` : title]] : [];
}

/** What is booked on a day, in the order it happens. */
export function bookingLines(draft, number) {
  const date = dateOfDay(draft, number);
  if (!date) return [];
  return keptBookings(draft)
    .flatMap((booking) => linesOn(booking, date))
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, words]) => words);
}

/** The date and time line of a booking card. */
export function bookingWhen(draft, entry) {
  const booking = laidBooking(draft, entry);
  const { startDay, endDay } = booking.plan ?? {};
  const isStay = booking.type === 'hotel';
  const dateFor = (iso, day) => dateOfIso(iso) || (day ? dateOfDay(draft, day) : '');
  const first = dateFor(booking.startDatetime, startDay);
  const last = isStay ? dateFor(booking.endDatetime, endDay) : '';
  let days = '';
  if (first) days = last ? `${formatDay(first)} → ${formatDay(last)}` : formatDay(first);
  else if (startDay) days = isStay && endDay ? `Day ${startDay} → Day ${endDay}` : `Day ${startDay}`;
  const times = isStay ? '' : [timeOfIso(booking.startDatetime), timeOfIso(booking.endDatetime)].filter(Boolean).join(' → ');
  return [days, times].filter(Boolean).join(' · ');
}

/** The one note of a booking card, or null. */
export function bookingNote(draft, entry) {
  const booking = laidBooking(draft, entry);
  if (isJourney(booking.type) && !booking.startDatetime && !booking.plan?.startTime) return { kind: 'no_time' };
  const date = dateOfIso(booking.startDatetime);
  if (date && isDate(draft.endDate) && date > draft.endDate) return { kind: 'after', date };
  if (date && isDate(draft.startDate) && date < draft.startDate) return { kind: 'before', date };
  // D-47-2 (Plan 47): a stay the reader worked out says so, with the line it came from.
  if (booking.plan?.assumed) return { kind: 'assumed', from: booking.plan.assumedFrom };
  return null;
}

// D-47-15 (Plan 47): a place without a day is saved under its own town, and the review says when the trip does not hold it.
export function outsideTrip(draft, place) {
  const key = canonicalGeoKey(place.city);
  if (!key) return false;
  const towns = [
    ...draft.chips.map((chip) => chip.label),
    ...daysShown(draft).map((number) => dayOf(draft, number).night?.city),
    ...keptBookings(draft).filter((b) => b.type === 'hotel').map((b) => b.detailsJson?.city),
  ];
  return !towns.some((town) => canonicalGeoKey(town) === key);
}

// ---------------------------------------------------------------------------
// What is sent
// ---------------------------------------------------------------------------

export const bookingPayload = ({ data }) => ({ ...toBookingConfirmPayload(data), plan: data.plan });

/** The map check's body: the plan as it was read. */
export function pinsBody(extraction) {
  const { trip, days } = extraction.plan;
  return {
    trip: { destinations: trip.destinations },
    bookings: extraction.bookings,
    days: days.map(({ day, night, places }) => ({ day, night, places })),
  };
}

/** The save's body. Bookings go with their unlaid datetimes: the server lays them on the first day itself. */
export function saveBody(draft) {
  return {
    trip: {
      title: draft.title.trim(),
      startDate: draft.startDate,
      endDate: draft.endDate,
      destinations: draft.chips.map((chip) => ({
        city: chip.label,
        countryCode: chip.countryCode || null,
        kind: chip.kind || null,
        placeId: chip.placeId || null,
        bounds: chip.bounds || null,
      })),
      travellers: draft.travellers,
      pace: draft.pace,
      interestTags: draft.interestTags,
    },
    bookings: draft.bookings.filter(({ id }) => !draft.removed[id]).map(bookingPayload),
    days: draft.days
      .filter((day) => dateOfDay(draft, day.day) <= draft.endDate)
      .map((day) => ({ day: day.day, night: day.night, places: keptPlaces(draft, day) })),
    undated: keptUndated(draft),
  };
}
