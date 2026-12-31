// The review of an import into a trip that already holds things (Plan 47 W5, D-47-30, D-47-32): what each screen shows, what
// blocks going on, and what is sent. Pure, no React; the components draw what these return and decide nothing.
//
// `fit` is the whole state: what was read, the trip as the server last described it (`trip`, readTripState), and the person's
// choices. What the trip already holds is never stored in it. It is worked out from the choices each time (planInTrip.js),
// because moving the plan changes it.
import { canonicalGeoKey } from './geoIdentity.js';
import { heldBooking, heldPlace, heldUndated, keepsTown, mergeDay } from './planInTrip.js';
import {
  addDays, bookingLines, bookingNote, bookingPayload, bookingWhen, dateOfDay, dayOf, formatDay, formatPill, isDate, joinWords,
  keptBookings, laidBooking, openingLine, planLength, plural,
} from './planReview.js';

const minDate = (a, b) => (a < b ? a : b);
const maxDate = (a, b) => (a > b ? a : b);
const within = (date, { startDate, endDate }) => date >= startDate && date <= endDate;
const sameTown = (a, b) => canonicalGeoKey(a) === canonicalGeoKey(b);
const dayPart = (iso) => (iso ? iso.slice(0, 10) : '');
const dayText = (date, options) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });

// "7 to 9 June", "30 May to 2 June"
function rangeText(from, to) {
  const long = (date) => dayText(date, { day: 'numeric', month: 'long' });
  if (from === to) return long(from);
  return `${from.slice(0, 7) === to.slice(0, 7) ? Number(from.slice(8)) : long(from)} to ${long(to)}`;
}

// ---------------------------------------------------------------------------
// The state and its changes
// ---------------------------------------------------------------------------

// A plan with days, or with a booking that only a day number dates, needs to know when its first day is.
const needsStart = ({ bookings, days }) => days.length > 0
  || bookings.some(({ data }) => (data.plan?.startDay && !data.startDatetime) || (data.plan?.endDay && !data.endDatetime));

// D-47-32 (Plan 47): the plan's own dates when they touch the trip. A plan that only counts its days starts on the first
// day the trip is in the town the plan starts in, else on the trip's first day. Dates that lie apart are never guessed at.
function firstStart(fit) {
  const { trip, planStart } = fit;
  if (!needsStart(fit)) return { startDate: '', startsIn: null };
  if (planStart) {
    const planEnd = addDays(planStart, Math.max(planLength(fit), 1) - 1);
    const touches = planStart <= addDays(trip.endDate, 1) && planEnd >= addDays(trip.startDate, -1);
    return { startDate: touches ? planStart : '', startsIn: null };
  }
  const town = dayOf(fit, 1).night?.city || fit.destinations[0]?.city;
  const there = town ? trip.days.find((day) => day.city && sameTown(day.city, town)) : null;
  return { startDate: there?.date ?? trip.startDate, startsIn: there ? there.city : null };
}

/** The review of what was read, against the trip as it is. */
export function fitOf(extraction, trip) {
  const { trip: planTrip, days, undated } = extraction.plan;
  const fit = {
    trip,
    isPlan: extraction.plan.kind === 'plan',
    opening: planTrip ? openingLine(extraction) : extraction.summary,
    planStart: planTrip?.startDate ?? '',
    dayCount: planTrip?.dayCount ?? 0,
    destinations: planTrip?.destinations ?? [],
    bookings: extraction.bookings.map((data, index) => ({ id: `b${index}`, data })),
    days,
    undated,
    removed: {},
    anyway: {},
    dates: null, // new dates for the trip, once the person chose them
    news: '',
  };
  const first = firstStart(fit);
  return { ...fit, startDate: first.startDate, first };
}

/** The dates the trip will have. */
export const tripRange = ({ trip, dates }) => dates ?? { startDate: trip.startDate, endDate: trip.endDate };

/** Puts the plan's first day on a date. Longer dates were chosen for where the plan was, so they go. */
export const startOn = (fit, startDate) => ({ ...fit, startDate, dates: null });

/** Makes the trip long enough to hold a date. */
export function reachTo(fit, date) {
  const { startDate, endDate } = tripRange(fit);
  return { ...fit, dates: { startDate: minDate(startDate, date), endDate: maxDate(endDate, date) } };
}

// ---------------------------------------------------------------------------
// What goes in and what stays out
// ---------------------------------------------------------------------------

const heldOf = {
  booking: (fit, { data }) => {
    const found = heldBooking(fit.trip.bookings, data, fit.startDate);
    return found.reason ? found : null;
  },
  place: (fit, place, number) => (fit.startDate ? heldPlace(fit.trip.days, dateOfDay(fit, number), place) : null),
  undated: (fit, place) => heldUndated(fit.trip, place),
};

function everything(fit) {
  const entry = (id, held, rest) => {
    let status = 'in';
    if (held && !fit.anyway[id]) status = 'held';
    else if (!held && fit.removed[id]) status = 'removed';
    return { id, held, status, ...rest };
  };
  return [
    ...fit.bookings.map((b) => entry(b.id, heldOf.booking(fit, b), { kind: 'booking', name: b.data.title })),
    ...fit.days.flatMap(({ day, places }) => places.map((place) => (
      entry(place.ref, heldOf.place(fit, place, day), { kind: 'place', name: place.title, day, place })
    ))),
    ...fit.undated.map((place) => entry(place.ref, heldOf.undated(fit, place), { kind: 'undated', name: place.title, place })),
  ];
}

const marksOf = (fit) => new Map(everything(fit).map((item) => [item.id, item]));

/** Takes one thing out or puts it back in. What the trip already holds goes in only on purpose (D-47-30). */
export function toggleItem(fit, id) {
  const key = marksOf(fit).get(id).held ? 'anyway' : 'removed';
  return { ...fit, [key]: { ...fit[key], [id]: !fit[key][id] } };
}

// The fit as planReview.js takes a draft: everything that is not added counts as removed, and the trip ends when it will.
function draftOfFit(fit, marks = marksOf(fit)) {
  const out = [...marks.values()].filter(({ status }) => status !== 'in').map(({ id }) => [id, true]);
  return { ...fit, removed: Object.fromEntries(out), endDate: tripRange(fit).endDate, chips: [] };
}

function outsideDates(fit, marks = marksOf(fit)) {
  if (!fit.startDate) return [];
  const range = tripRange(fit);
  const dates = [...marks.values()].filter(({ kind, status }) => kind === 'place' && status === 'in').map(({ day }) => dateOfDay(fit, day));
  return [...new Set(dates)].filter((date) => !within(date, range)).sort();
}

/** Leaves out the places on every day the trip does not reach. */
export function leaveOutside(fit) {
  const outside = new Set(outsideDates(fit));
  const refs = fit.days.filter(({ day }) => outside.has(dateOfDay(fit, day))).flatMap(({ places }) => places.map(({ ref }) => ref));
  return { ...fit, removed: { ...fit.removed, ...Object.fromEntries(refs.map((ref) => [ref, true])) }, anyway: { ...fit.anyway, ...Object.fromEntries(refs.map((ref) => [ref, false])) } };
}

/** How much is added: { bookings, places, undated }. */
export function countsOf(fit) {
  const marks = [...marksOf(fit).values()].filter(({ status }) => status === 'in');
  const count = (kind) => marks.filter((mark) => mark.kind === kind).length;
  return { bookings: count('booking'), places: count('place'), undated: count('undated') };
}

export const nothingToAdd = (fit) => Object.values(countsOf(fit)).every((n) => n === 0);

/** "Adding 2 bookings, 18 places, 2 for later." */
export function addingLine(fit) {
  const { bookings, places, undated } = countsOf(fit);
  const parts = [bookings && plural(bookings, 'booking'), places && plural(places, 'place'), undated && `${undated} for later`].filter(Boolean);
  return parts.length ? `Adding ${parts.join(', ')}.` : 'There is nothing left to add.';
}

/** The words of the screen for something the trip holds all of already, or '' when anything in it is new. */
export function allHeldLine(fit) {
  const marks = everything(fit);
  if (marks.length === 0 || marks.some(({ status }) => status !== 'held')) return '';
  const count = (test) => marks.filter(test).length;
  const [bookings, saved] = [count(({ kind }) => kind === 'booking'), count(({ held }) => held.saved)];
  const places = marks.length - bookings - saved;
  const parts = [bookings && plural(bookings, 'booking'), places && `${plural(places, 'place')} on your days`, saved && `${saved} in Saved`].filter(Boolean);
  return `Everything in ${fit.isPlan ? 'this plan' : 'it'} is in your trip: ${joinWords(parts)}. Nothing was added again.`;
}

// ---------------------------------------------------------------------------
// The steps
// ---------------------------------------------------------------------------

/** One step alone is shown without the row of steps: bookings and nothing else have no dates to place and no days to see. */
export function fitSteps(fit) {
  const dated = fit.days.length > 0;
  const steps = [
    needsStart(fit) && { key: 'dates', label: 'Dates', headline: 'Where it lands.' },
    fit.bookings.length > 0 && { key: 'booked', label: 'Booked', headline: fit.isPlan ? 'What is booked.' : 'Here is what we found.', next: 'Next: Bookings' },
    (dated || fit.undated.length > 0) && {
      key: 'days', label: dated ? 'Days' : 'Places', headline: dated ? 'Your days.' : 'Your places.', next: dated ? 'Next: Your days' : 'Next: Your places',
    },
  ];
  return steps.filter(Boolean);
}

/** Why the review cannot go on, or ''. */
export function fitBlock(fit) {
  if (needsStart(fit) && !fit.startDate) return 'Choose the day it starts on to go on.';
  const outside = outsideDates(fit);
  if (outside.length === 0) return '';
  const { startDate, endDate } = tripRange(fit);
  const early = outside[0] < startDate;
  const late = outside.at(-1) > endDate;
  const where = early && late ? 'days outside your trip' : `${early ? 'first' : 'last'} day${outside.length > 1 ? 's' : ''}`;
  return `Choose what happens to the ${where}.`;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

// What to do with places on days the trip does not reach: { text, change, leave, dates }, or null.
function outsideOf(fit) {
  const outside = outsideDates(fit);
  if (outside.length === 0) return null;
  const range = tripRange(fit);
  const [first, last] = [outside[0], outside.at(-1)];
  const early = first < range.startDate;
  const late = last > range.endDate;
  const days = first === last ? formatDay(first) : `${formatDay(first)} to ${formatDay(last)}`;
  const dates = { startDate: minDate(first, range.startDate), endDate: maxDate(last, range.endDate) };
  let text = `Your trip ${early ? `starts on ${formatDay(range.startDate)}` : `ends on ${formatDay(range.endDate)}`}, and your plan has places on ${days}.`;
  let change = early ? `Start the trip on ${formatDay(first)}` : `End the trip on ${formatDay(last)}`;
  if (early && late) {
    text = `Your trip runs from ${formatDay(range.startDate)} to ${formatDay(range.endDate)}, and your plan has places before and after it.`;
    change = `Make it ${formatDay(first)} to ${formatDay(last)}`;
  }
  return { text, change, leave: `Leave ${outside.length > 1 ? 'those days' : 'that day'} out`, dates };
}

function leadOf(fit) {
  const { startDate, planStart, first, trip } = fit;
  if (!startDate) {
    const planEnd = addDays(planStart, Math.max(planLength(fit), 1) - 1);
    return `Your plan is for ${rangeText(planStart, planEnd)}. This trip runs from ${rangeText(trip.startDate, trip.endDate)}. Tap the day it should start on.`;
  }
  if (startDate === planStart) return 'Its dates fit your trip, so each day keeps its own.';
  const why = startDate !== first.startDate || planStart ? '' : first.startsIn ? `, your first day in ${first.startsIn}` : ', the first day of your trip';
  return `Day 1 is on ${formatDay(startDate)}${why}. Tap another day to move it.`;
}

// The weeks that hold the trip and the plan, Monday first.
function weeksOf(fit) {
  const { trip, startDate } = fit;
  const range = tripRange(fit);
  const length = planLength(fit);
  const outside = outsideDates(fit);
  const weekday = (date) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  const first = minDate(range.startDate, outside[0] ?? range.startDate);
  const last = maxDate(range.endDate, outside.at(-1) ?? range.endDate);
  const from = addDays(first, -weekday(first));
  const to = addDays(last, 6 - weekday(last));
  const newOn = new Map();
  everything(fit).filter(({ kind, status }) => kind === 'place' && status === 'in' && startDate)
    .forEach(({ day }) => newOn.set(dateOfDay(fit, day), (newOn.get(dateOfDay(fit, day)) ?? 0) + 1));
  const stopsOn = new Map(trip.days.map((day) => [day.date, day.stops.length]));

  const cells = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const isTrip = within(date, range);
    const inPlan = Boolean(startDate) && date >= startDate && date < addDays(startDate, length);
    const added = newOn.get(date) ?? 0;
    const has = stopsOn.get(date) ?? 0;
    cells.push({
      date,
      label: String(Number(date.slice(8))),
      month: date.endsWith('-01') && date !== from ? dayText(date, { month: 'short' }) : '',
      isTrip,
      inPlan: inPlan && isTrip,
      isFirst: date === startDate,
      isOver: added > 0 && !isTrip,
      added,
      has,
      canStart: within(date, trip),
      name: [formatDay(date), has && `${has} already there`, added && `${added} from your plan`].filter(Boolean).join(', '),
    });
  }
  return { caption: monthsText(first, last), cells };
}

function monthsText(from, to) {
  const month = (date, options) => dayText(date, { month: 'long', ...options });
  if (from.slice(0, 7) === to.slice(0, 7)) return month(from, { year: 'numeric' });
  return `${month(from, from.slice(0, 4) === to.slice(0, 4) ? {} : { year: 'numeric' })} to ${month(to, { year: 'numeric' })}`;
}

/**
 * The Dates step: { opening, lead, outside, hints, caption, cells }. `outside` ({ text, change, leave, dates }) takes the
 * lead's place while there are places on days the trip does not reach. A cell is one day of the calendar.
 */
export function datesView(fit) {
  const { startDate, planStart, dates } = fit;
  const moved = planStart && startDate && startDate !== planStart;
  const printed = fit.bookings.some(({ data }) => data.startDatetime);
  const hints = [];
  if (moved && printed) hints.push('Bookings keep the dates printed on them.');
  if (dates) hints.push(newDatesLine(fit));
  return { opening: fit.opening, lead: leadOf(fit), outside: outsideOf(fit), hints, ...weeksOf(fit), hasNew: Boolean(startDate) };
}

function newDatesLine({ trip, dates }) {
  const parts = [
    dates.startDate !== trip.startDate && `start on ${formatDay(dates.startDate)}`,
    dates.endDate !== trip.endDate && `end on ${formatDay(dates.endDate)}`,
  ].filter(Boolean);
  return `Your trip will ${parts.join(' and ')} once you add this.`;
}

/**
 * D-43-15 (Plan 43): what to ask the pause preview, for a trip that gets longer. The preview takes bookings and no nights, so
 * a night the plan gives on a new day stands in as a stay for that one night.
 */
export function pauseQuestion(fit) {
  const { trip, dates } = fit;
  const towns = new Map(trip.days.filter((day) => day.city).map(({ city, countryCode }) => [city, countryCode]));
  const nights = fit.days.filter(({ day, night }) => night?.city && fit.startDate && !within(dateOfDay(fit, day), trip)).map(({ day, night }) => ({
    type: 'hotel',
    title: night.city,
    startDatetime: `${dateOfDay(fit, day)}T00:00:00`,
    endDatetime: `${addDays(dateOfDay(fit, day), 1)}T00:00:00`,
    detailsJson: { city: night.city, locality: night.city, countryCode: night.countryCode },
  }));
  return {
    tripId: trip.tripId,
    ...tripRange(fit),
    active: Boolean(dates),
    chips: [...towns].map(([label, countryCode]) => ({ label, countryCode })),
    bookings: [...nights, ...keptBookings(draftOfFit(fit))],
  };
}

// ---------------------------------------------------------------------------
// Booked
// ---------------------------------------------------------------------------

const nightsOf = ({ startDatetime, endDatetime }) => [startDatetime, endDatetime].map(dayPart).filter(Boolean).map(formatDay).join(' → ');

function heldWords({ reason, booking }) {
  if (reason === 'reference') return 'Already in your trip, with the same reference.';
  if (reason === 'other_dates') return `Already in your trip with the same reference, for ${nightsOf(booking)}. Import does not change a booking.`;
  if (reason === 'other_hotel') return `Your trip already has ${booking.title} for these nights, and this one has no reference.`;
  return 'Already in your trip.';
}

/**
 * The Booked step, one entry per booking: { id, entry, status, title, type, when, reference, held, beside, note, assumptions }.
 * status: 'in' | 'removed' | 'held'. `held` is why it is left out, `beside` names a hotel the trip has for the same nights, and
 * `note` is as bookingNote gives it: a date outside the trip offers a longer one (reachTo).
 */
export function bookingCards(fit) {
  const marks = marksOf(fit);
  const { startDate, endDate } = tripRange(fit);
  return fit.bookings.map((entry) => {
    const { held, status } = marks.get(entry.id);
    const data = laidBooking(fit, entry);
    const beside = held ? null : heldBooking(fit.trip.bookings, entry.data, fit.startDate).beside;
    return {
      id: entry.id,
      entry,
      status,
      title: data.title,
      type: data.type,
      when: bookingWhen(fit, entry),
      reference: data.confirmationRef,
      held: held ? heldWords(held) : '',
      beside: beside ? `Your trip already has ${beside.title} for some of these nights.` : '',
      note: bookingNote({ startDate, endDate }, { data }),
      assumptions: data.assumptions ?? [],
    };
  });
}

// ---------------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------------

/** The numbers of the plan's days that fall inside the trip. */
export function fitDays(fit) {
  if (fit.days.length === 0 || !fit.startDate) return [];
  const range = tripRange(fit);
  return Array.from({ length: planLength(fit) }, (_, i) => i + 1).filter((number) => within(dateOfDay(fit, number), range));
}

// The town a day will have, as the save will work it out (writeTowns): one the trip decided stays, then a pasted hotel, then
// the night the plan gives, then the town of the day before.
function townOn(fit, date, hotels) {
  const was = fit.trip.days.find((day) => day.date === date);
  if (keepsTown(was)) return was.city;
  const hotel = hotels.find(({ startDatetime, endDatetime }) => dayPart(startDatetime) <= date && date < dayPart(endDatetime));
  const night = fit.days.find(({ day }) => dateOfDay(fit, day) === date)?.night;
  const own = hotel?.detailsJson.city || night?.city;
  if (own) return own;
  const before = addDays(date, -1);
  return (within(before, tripRange(fit)) && townOn(fit, before, hotels)) || was?.city || '';
}

const pastedHotels = (fit) => keptBookings(draftOfFit(fit)).filter((b) => b.type === 'hotel' && b.startDatetime && b.endDatetime && b.detailsJson?.city);

/** The day list: [{ number, date, pill, town, isNewTown }], `isNewTown` on the first day of each run in one town. */
export function dayList(fit) {
  const hotels = pastedHotels(fit);
  let last = null;
  return fitDays(fit).map((number) => {
    const date = dateOfDay(fit, number);
    const town = townOn(fit, date, hotels);
    const isNewTown = town !== last;
    last = town;
    return { number, date, pill: formatPill(date), day: formatDay(date), town, isNewTown };
  });
}

// D-47-30 (Plan 47): a day whose town the trip decided keeps it, and says so when the plan sleeps elsewhere.
function townLine(fit, number) {
  const was = fit.trip.days.find((day) => day.date === dateOfDay(fit, number));
  const night = dayOf(fit, number).night?.city;
  if (!night || !keepsTown(was) || sameTown(night, was.city)) return '';
  const rest = `your plan says ${night}, so the day stays ${was.city}.`;
  if (was.source === 'hotel') return `${was.hotel ?? 'Your hotel'} has you in ${was.city} this night and ${rest}`;
  if (was.source === 'transit') return `You arrive in ${was.city} this day and ${rest}`;
  return `You set this day to ${was.city} and ${rest}`;
}

/**
 * One day of the Days step: { number, day, town, townLine, booked, rows, pinned }. rows, in the order the day will have:
 *   { kind: 'trip', id, name, time }                                         a stop the trip has
 *   { kind: 'held', ref, name, time, note }                                  a place it has already; toggling adds it too
 *   { kind: 'place', ref, number, name, time, sub, removed }                 a new place; `number` is its pin's
 * `pinned` ([{ ref, number }]) are the places the day's map shows: only what is added.
 */
export function dayView(fit, number) {
  const marks = marksOf(fit);
  const date = dateOfDay(fit, number);
  const stops = fit.trip.days.find((day) => day.date === date)?.stops ?? [];
  const { places } = dayOf(fit, number);
  const placeOf = new Map(places.map((place, i) => [place.ref, { place, number: i + 1, ...marks.get(place.ref) }]));
  const isTwin = ({ held, status }) => status === 'held' && held.date === date;

  const merged = mergeDay(stops, places.map(({ ref, time, city }) => {
    const mark = placeOf.get(ref);
    return { ref, time, city, stopId: isTwin(mark) ? mark.held.stopId : undefined, out: mark.status !== 'in' };
  }));
  const rows = merged.flatMap(({ stopId, ref, refs }) => {
    if (stopId) {
      const stop = stops.find(({ id }) => id === stopId);
      if (refs.length === 0) return [{ kind: 'trip', id: stopId, name: stop.title, time: stop.time ?? '' }];
      return refs.map((twin) => {
        const theirs = placeOf.get(twin).place.time;
        const keeps = stop.time && theirs && stop.time !== theirs ? ' Your time stays.' : '';
        return { kind: 'held', ref: twin, name: stop.title, time: stop.time ?? '', note: `Already on this day.${keeps}` };
      });
    }
    const { place, held, status, number: at } = placeOf.get(ref);
    if (status === 'held') return [{ kind: 'held', ref, name: place.title, time: place.time, note: `Already in your plan on ${formatDay(held.date)}.` }];
    return [{ kind: 'place', ref, number: at, name: place.title, time: place.time, sub: place.note, removed: status === 'removed' }];
  });
  return {
    number,
    day: formatDay(date),
    town: townOn(fit, date, pastedHotels(fit)),
    townLine: townLine(fit, number),
    booked: bookingLines(draftOfFit(fit, marks), number),
    rows,
    pinned: [...placeOf.values()].filter(({ status }) => status === 'in').map(({ place, number: at }) => ({ ref: place.ref, number: at })),
  };
}

/**
 * The places without a day (D-47-3): [{ ref, name, sub, status, note, canToggle }], status 'in' | 'removed' | 'held'. One that
 * is in Saved already cannot be added a second time.
 */
export function laterRows(fit) {
  const marks = marksOf(fit);
  const towns = new Set([
    ...fit.trip.days.map((day) => day.city),
    ...fitDays(fit).map((number) => dayOf(fit, number).night?.city),
    ...pastedHotels(fit).map((hotel) => hotel.detailsJson.city),
  ].map(canonicalGeoKey).filter(Boolean));
  return fit.undated.map((place) => {
    const { held, status } = marks.get(place.ref);
    let note = '';
    if (status === 'held') note = held.saved ? 'Already in Saved.' : `Already in your plan on ${formatDay(held.date)}.`;
    else if (canonicalGeoKey(place.city) && !towns.has(canonicalGeoKey(place.city))) note = `Saved under ${place.city}, which is not in this trip yet.`;
    return { ref: place.ref, name: place.title, sub: place.note, status, note, canToggle: !held?.saved };
  });
}

// ---------------------------------------------------------------------------
// The trip changed meanwhile, and the save
// ---------------------------------------------------------------------------

/** The same review against the trip as it is now, with every choice kept and `news` saying what is different. */
export function withTrip(fit, trip) {
  const before = marksOf(fit);
  let next = { ...fit, trip };
  if (fit.dates) {
    const dates = { startDate: minDate(fit.dates.startDate, trip.startDate), endDate: maxDate(fit.dates.endDate, trip.endDate) };
    next.dates = dates.startDate === trip.startDate && dates.endDate === trip.endDate ? null : dates;
  }
  const first = firstStart(next);
  next = { ...next, first };
  // A plan nobody moved is placed again; one that was moved stays, unless the trip no longer reaches the day it starts on.
  if (fit.startDate === fit.first.startDate || !within(fit.startDate, tripRange(next))) next.startDate = first.startDate;

  const nowHeld = [];
  const gone = [];
  for (const mark of everything(next)) {
    const was = before.get(mark.id).status;
    if (was === 'in' && mark.status === 'held') nowHeld.push(mark);
    if (was === 'held' && mark.status === 'in') gone.push(mark);
  }
  const lines = ['Your trip changed while this was open.'];
  if (trip.startDate !== fit.trip.startDate || trip.endDate !== fit.trip.endDate) lines.push(`It runs from ${formatDay(trip.startDate)} to ${formatDay(trip.endDate)} now.`);
  if (nowHeld.length > 2) lines.push(`${nowHeld.length} things are in it now, so they are left out here.`);
  else nowHeld.forEach(({ name, held }) => lines.push(`${name} is ${held.date ? `on ${formatDay(held.date)}` : held.saved ? 'in Saved' : 'in it'} now, so it is left out here.`));
  if (gone.length > 2) lines.push(`${gone.length} things are no longer in it, so they are added here.`);
  else gone.forEach(({ name }) => lines.push(`${name} is no longer in it, so it is added here.`));
  lines.push('Look again, then add it.');
  return { ...next, news: lines.join(' ') };
}

/** The body of POST /import/plans/:id/add. The server works out again what the trip holds; `addAnyway` overrules it. */
export function addBody(fit) {
  const marks = marksOf(fit);
  const sent = (id) => marks.get(id).status !== 'removed';
  const flagged = (place) => ({ ...place, addAnyway: marks.get(place.ref).held !== null && marks.get(place.ref).status === 'in' });
  const listed = (places) => places.filter(({ ref }) => sent(ref)).map(flagged);
  return {
    basis: fit.trip.basis,
    startDate: isDate(fit.startDate) ? fit.startDate : null,
    dates: fit.dates,
    destinations: fit.destinations,
    bookings: fit.bookings.filter(({ id }) => sent(id)).map((entry) => ({ ...bookingPayload(entry), addAnyway: marks.get(entry.id).held !== null && marks.get(entry.id).status === 'in' })),
    days: fit.days.map(({ day, night, places }) => ({ day, night, places: listed(places) })),
    undated: listed(fit.undated),
  };
}
