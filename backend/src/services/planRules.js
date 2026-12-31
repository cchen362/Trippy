// The owner's rulings on a plan a traveller brings (Plan 47), applied to what the reader states.
//
// The reader (readPlan, claude.js) copies facts out of the plan; everything it would have to decide is decided here,
// so a ruling holds on every read and is changed in one place. Pure: no database, no provider, no import of claude.js.
import { canonicalGeoKey } from '../utils/geoIdentity.js';
import { isRealDate } from '../utils/wallClock.js';

const TRANSPORT_TYPES = ['flight', 'train', 'bus', 'ferry'];
const DAY_MS = 24 * 60 * 60 * 1000;

/** The date `days` after a "YYYY-MM-DD". */
export const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const daysBetween = (from, to) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;

// D-47-13 (Plan 47): what counts as a booking. A stay has a named lodging or is already reserved; a journey has a clock
// time or a service number, or a reference. Anything else the plan says of a night or a journey is not a booking.
export function keepsBooking(b) {
  if (b.type === 'hotel') return b.lodgingName !== '' || b.reserved === 'yes' || Boolean(b.confirmationRef);
  if (!TRANSPORT_TYPES.includes(b.type)) return true;
  return Boolean(b.startDatetime || b.endDatetime || b.startTime || b.endTime || b.details.flightNumber || b.details.trainNumber || b.confirmationRef);
}

// D-47-12 (Plan 47): a town only travelled to is not a place. The town slept in is a place of the day when the plan has the
// traveller do something in it, and otherwise only the day's city. It is judged against its own day's night, so a day
// trip to a town slept in later stays a place. A name that holds more than the town ("Rouen Cathedral", "Naxos Old
// Town") is never the town, and something eaten there or taken part in was done there, whatever `doneThere` says.
export function keepsPlace(place, night) {
  if (!night?.town || night.doneThere || place.type !== 'explore') return true;
  // A plan can print both spellings ("丽江 Lijiang"), so each is taken out and nothing may be left.
  return [night.town, night.city].map(canonicalGeoKey).filter(Boolean)
    .reduce((name, town) => name.replace(town, ''), canonicalGeoKey(place.name)) !== '';
}

// D-47-14 (Plan 47): a day that names no place, but says what to do in the town slept in ("a full day in Bruges, follow the
// canals wherever they lead"), gets one row for that town in the plan's own words, so a paste never loses what a day is for.
function townRow(night) {
  const words = night.doneThere.trim();
  return {
    name: night.town,
    title: words.charAt(0).toUpperCase() + words.slice(1),
    type: 'explore',
    time: '',
    note: '',
    city: night.city || night.town,
    category: 'essentials',
    photoQuery: night.city || night.town,
  };
}

function placesOf(day) {
  const kept = day.places.filter((p) => keepsPlace(p, day.night));
  return kept.length === 0 && day.night?.town && day.night.doneThere.trim() ? [townRow(day.night)] : kept;
}

// One plan out of the answers of one or two requests. The two halves classify separately; either one holding something
// makes the input a plan, and the disagreement is kept so the measuring harness can show it. What the rulings took out
// is kept for the same reason.
export function toPlan(values) {
  const kinds = values.map((v) => v.result.kind);
  const pick = (key, empty) => values.map((v) => v.result[key]).find((v) => v !== undefined) ?? empty;
  const head = values.find((v) => v.summary !== undefined);
  const days = pick('days', []);
  const dated = days.filter((d) => d.day !== '');
  const bookings = pick('bookings', []).map((b) => ({ ...b, details: Object.fromEntries(b.details.map((d) => [d.key, d.value])) }));
  return {
    kind: kinds.includes('plan') ? 'plan' : kinds[0],
    kindsDisagree: new Set(kinds).size > 1,
    summary: head.summary,
    language: head.language,
    trip: pick('trip', null),
    bookings: bookings.filter(keepsBooking),
    droppedBookings: bookings.filter((b) => !keepsBooking(b)),
    days: dated.map((d) => ({ ...d, places: placesOf(d) })),
    droppedPlaces: dated.flatMap((d) => d.places.filter((p) => !keepsPlace(p, d.night)).map((p) => ({ ...p, day: d.day }))),
    undated: days.filter((d) => d.day === '').flatMap((d) => d.places),
  };
}

/** Destinations with each city once, in order. The first spelling and the first country win. */
function uniqueCities(pairs) {
  const seen = new Map();
  for (const { city, countryCode } of pairs) {
    const key = canonicalGeoKey(city);
    if (!key) continue;
    if (!seen.has(key)) seen.set(key, { city: city.trim(), countryCode: countryCode || null });
    else if (!seen.get(key).countryCode && countryCode) seen.get(key).countryCode = countryCode;
  }
  return [...seen.values()];
}

// F-47-24 (Plan 47): the trip's destinations are the towns slept in. The reader's own list can hold a city only flown out of,
// or one city twice, so it serves only a plan with no nights (a bare list), and then the places' own cities after it.
function destinationsOf(plan) {
  const lists = [
    plan.days.map((d) => d.night).filter((night) => night?.city),
    plan.trip?.destinations ?? [],
    [...plan.days.flatMap((d) => d.places), ...plan.undated].map((p) => ({ city: p.city })),
  ];
  return lists.map(uniqueCities).find((list) => list.length > 0) ?? [];
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const joinWords = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

const BOOKING_WORDS = {
  flight: ['flight'], train: ['train'], bus: ['bus', 'buses'], ferry: ['ferry', 'ferries'], hotel: ['stay'], other: ['other booking'],
};

// F-47-23 (Plan 47): Trippy's own line about what was read, counted from what is shown. Each request sees only its half and may
// write of "the separate request", so the reader's own summary is never shown.
export function planSummary({ kind, trip, bookings, days, undated }) {
  if (kind === 'not_travel') return 'This does not look like a travel plan.';
  if (kind === 'travel_no_plan') return 'This is about travel, but it holds no booking and no place to visit.';
  const where = joinWords(trip.destinations.map((d) => d.city));
  const subject = [trip.dayCount ? plural(trip.dayCount, 'day') : 'A plan', where && (trip.dayCount ? 'in' : 'for'), where].filter(Boolean).join(' ');
  const placeCount = days.reduce((n, d) => n + d.places.length, 0);
  const parts = Object.entries(BOOKING_WORDS)
    .map(([type, words]) => [bookings.filter((b) => b.type === type).length, words])
    .filter(([n]) => n > 0)
    .map(([n, words]) => plural(n, ...words));
  if (placeCount) parts.push(plural(placeCount, 'place'));
  if (undated.length) parts.push(`${plural(undated.length, 'place')} without a day`);
  return `${subject}: ${joinWords(parts)}.`;
}

/**
 * The plan as the app holds it, from toPlan(): numbers instead of numerals, every day's date worked out from the first
 * day, each place under a `ref` of its own ("p1", "p2", …), and nothing the reader decided for itself.
 * Returns { kind, language, summary, trip, bookings, days, undated }; `trip` is null unless kind is 'plan'.
 */
export function finishPlan(raw) {
  const placeCount = raw.days.reduce((n, d) => n + d.places.length, 0) + raw.undated.length;
  if (raw.kind !== 'plan' || (raw.bookings.length === 0 && placeCount === 0)) {
    // Everything it named may have been ruled out: a plan of unnamed nights and undecided journeys holds nothing to save.
    const kind = raw.kind === 'plan' ? 'travel_no_plan' : raw.kind;
    return { kind, language: raw.language, summary: planSummary({ kind }), trip: null, bookings: [], days: [], undated: [] };
  }

  let nextRef = 0;
  const place = (p) => {
    nextRef += 1;
    // "25:30" is how some plans write half past one at night. It is no clock time, so it is kept as the plan's words.
    const isClock = p.time === '' || Number(p.time.slice(0, 2)) < 24;
    // "19:00 Dinner" with a time of 19:00 would show its hour twice.
    const title = (p.time && p.title.startsWith(p.time) && p.title.slice(p.time.length).replace(/^[\s:–—-]+/, '')) || p.title;
    return { ref: `p${nextRef}`, ...p, title, ...(isClock ? {} : { time: '', note: [p.time, p.note].filter(Boolean).join(' · ') }) };
  };

  const startDate = isRealDate(raw.trip?.startDate) ? raw.trip.startDate : '';
  const statedEnd = startDate && isRealDate(raw.trip.endDate) && raw.trip.endDate >= startDate ? raw.trip.endDate : '';
  const dayCount = Math.max(
    Number(raw.trip?.dayCount || 0),
    statedEnd ? daysBetween(startDate, statedEnd) + 1 : 0,
    ...raw.days.map((d) => Number(d.day)),
  );
  const destinations = destinationsOf(raw);
  const plan = {
    kind: 'plan',
    language: raw.language,
    trip: {
      title: raw.trip?.title.trim() || joinWords(destinations.map((d) => d.city)),
      startDate,
      endDate: startDate ? addDays(startDate, Math.max(dayCount, 1) - 1) : '',
      dayCount,
      destinations,
    },
    bookings: raw.bookings,
    // The two halves can settle on different years, so a day is its number and its date follows from the trip's start.
    days: raw.days.map((d) => ({
      day: Number(d.day),
      date: startDate ? addDays(startDate, Number(d.day) - 1) : '',
      night: d.night?.town ? { town: d.night.town, city: d.night.city || d.night.town, countryCode: d.night.countryCode || null } : null,
      places: d.places.map(place),
    })),
    undated: raw.undated.map(place),
  };
  return { ...plan, summary: planSummary(plan) };
}

const NO_PLAN_PART = Object.freeze({ startDay: '', endDay: '', startTime: '', endTime: '', assumed: 'no', assumedFrom: '' });

const referenceOf = (booking) => (booking.confirmationRef ?? '').replace(/\s+/g, '').toUpperCase();

/**
 * Whether an upload read for a trip is a plan, and not bookings alone (Plan 47 W5): it names a place, a stay worked out from the
 * plan, or a booking the plan only gives a day number. One more case counts: Import's reader found no booking and the
 * plan reader did, such as a train written down with its time but no reference, which would otherwise be lost.
 */
export function isWholePlan(plan, extraction) {
  if (plan.kind !== 'plan') return false;
  return plan.undated.length > 0 || plan.days.some((d) => d.places.length > 0)
    || plan.bookings.some((b) => b.assumed === 'yes' || (!b.startDatetime && b.startDay !== ''))
    || (extraction.bookings.length === 0 && plan.bookings.length > 0);
}

/**
 * The plan with its bookings as Import's reader read them (F-47-49, Plan 47). The plan reader decides which bookings there
 * are. Two are the same one when the type and the stated start minute are equal, the same reference first. An assumed stay
 * and a booking without a printed date are never paired. A paired booking takes every field Import's reader gives and keeps
 * its own day of the plan. One that only Import's reader found is added when it has a printed reference (D-47-13), but not
 * when the plan holds the same one under another date: the same reference, with the same type or the same start.
 * plan: finishPlan()'s. extraction: extractBookings()'s. Its bookings come out in Import's shape, plus their plan part.
 */
export function withImportDetails(plan, extraction) {
  if (plan.kind !== 'plan') return plan;
  const left = new Set(extraction.bookings);
  const minute = (b) => (b.startDatetime ?? '').slice(0, 16);
  const canPair = (b) => b.assumed !== 'yes' && Boolean(b.startDatetime);
  const pairs = new Map();
  const pair = (same) => plan.bookings.filter((b) => canPair(b) && !pairs.has(b)).forEach((b) => {
    const match = [...left].find((i) => i.type === b.type && minute(i) === minute(b) && same(b, i));
    if (!match) return;
    pairs.set(b, match);
    left.delete(match);
  });
  pair((a, b) => referenceOf(a) !== '' && referenceOf(a) === referenceOf(b));
  pair(() => true);

  // What both readers read under different dates is one booking, matched one for one because two legs can share a reference.
  plan.bookings.filter((b) => !pairs.has(b) && referenceOf(b)).forEach((b) => {
    const same = [...left].find((i) => referenceOf(i) === referenceOf(b) && (i.type === b.type || (minute(b) && minute(i) === minute(b))));
    if (same) left.delete(same);
  });

  const given = (fields) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null && value !== ''));
  const bookings = plan.bookings.map(({ sourceFiles, lodgingName: _name, reserved: _reserved, ...booking }) => ({
    ...booking, confidence: { overall: booking.confidence.overall, fields: {} }, filePositions: sourceFiles.map((n) => n - 1),
  })).map((booking, i) => {
    const match = pairs.get(plan.bookings[i]);
    return match ? { ...booking, ...given(match), details: { ...booking.details, ...match.details } } : booking;
  });
  const added = [...left].filter((b) => referenceOf(b)).map((b) => ({ ...b, ...NO_PLAN_PART }));
  const merged = { ...plan, bookings: [...bookings, ...added] };
  return { ...merged, summary: planSummary(merged) };
}

/**
 * A booking with its own dates, for a plan that counts days instead ("Day 2, train at 10:04"): laid from the trip's first
 * day. What the plan or the traveller stated always wins. A stay without a time gets the check-in and check-out hours the
 * import reader uses. A journey without a clock time gets no date, because a time is never invented; it is saved without a
 * place in the day plan. `booking.plan` holds { startDay, endDay, startTime, endTime }.
 */
export function layBooking(booking, startDate) {
  const { startDay, endDay, startTime, endTime } = booking.plan ?? {};
  if (!startDate) return booking;
  const isStay = booking.type === 'hotel';
  const at = (day, time) => (day && time ? `${addDays(startDate, day - 1)}T${time}:00` : null);
  const start = booking.startDatetime ?? at(startDay, startTime || (isStay ? '15:00' : ''));
  const end = booking.endDatetime ?? at(endDay ?? (isStay ? null : startDay), endTime || (isStay ? '11:00' : ''));
  // An arrival before its own departure means a night in between that the plan does not say, or a day read wrong.
  return { ...booking, startDatetime: start, endDatetime: booking.endDatetime ?? (start && end && end <= start ? null : end) };
}

/**
 * The order of one day's rows. The plan's places keep the plan's order; each booking's own row is put among them.
 * places: [{ id, time, city }] in the plan's order. bookings: [{ id, type, time, city, fromCity }], `city` being where a
 * journey lands or a stay is. Returns the ids.
 *
 * A stated clock time is followed first. Between those, a journey to another city or a stay goes before the first place in
 * that city, so what is done before leaving stays above the train and what is done after it stays below. With nothing to
 * go by, a morning time goes first and an afternoon time last.
 */
export function orderDay(places, bookings) {
  const cities = places.map((p) => canonicalGeoKey(p.city));
  const slotOf = (booking) => {
    const lastBefore = places.findLastIndex((p) => p.time && p.time <= booking.time) + 1;
    const firstAfter = places.findIndex((p) => p.time && p.time > booking.time);
    const latest = Math.max(lastBefore, firstAfter === -1 ? places.length : firstAfter);
    const city = canonicalGeoKey(booking.city);
    if (city && city !== canonicalGeoKey(booking.fromCity) && (booking.type === 'hotel' || TRANSPORT_TYPES.includes(booking.type))) {
      const firstThere = cities.findIndex((c, i) => i >= lastBefore && c === city);
      return firstThere === -1 ? latest : Math.min(firstThere, latest);
    }
    return booking.time < '12:00' ? lastBefore : latest;
  };
  // A stay's hour is often the usual check-in time and not the plan's, so a journey that shares its slot goes above it.
  const stayLast = (b) => (b.type === 'hotel' ? 1 : 0);
  const placed = bookings.map((b) => ({ ...b, slot: slotOf(b) }))
    .sort((a, b) => a.slot - b.slot || stayLast(a) - stayLast(b) || a.time.localeCompare(b.time));
  return [...places, null].flatMap((place, i) => [
    ...placed.filter((b) => b.slot === i).map((b) => b.id),
    ...(place ? [place.id] : []),
  ]);
}

/**
 * Where each place of a reviewed plan is searched: { query, aliases, city, country }. The plan gives a place its city but
 * no country, so the country comes from whatever else in the plan names that city, and otherwise from its day, or for a
 * place without a day from the trip's first destination.
 */
export function placeSearches({ trip, bookings, days, undated = [] }) {
  const countries = new Map();
  const learn = (city, countryCode) => {
    const key = canonicalGeoKey(city);
    if (key && countryCode && !countries.has(key)) countries.set(key, countryCode);
  };
  days.forEach((d) => learn(d.night?.city, d.night?.countryCode));
  trip.destinations.forEach((d) => learn(d.city, d.countryCode));
  bookings.forEach(({ detailsJson: d = {} }) => {
    learn(d.city, d.countryCode);
    learn(d.destinationCity, d.destinationCountryCode);
    learn(d.originCity, d.originCountryCode);
  });
  const first = trip.destinations[0] ?? { city: null, countryCode: null };
  const searches = new Map();
  const add = (place, near) => searches.set(place.ref, {
    ...lookupNames(place.name),
    city: place.city || near.city || null,
    country: countries.get(canonicalGeoKey(place.city)) ?? near.countryCode ?? null,
  });
  let last = first;
  for (const day of days) {
    if (day.night?.city) last = day.night;
    day.places.forEach((place) => add(place, last));
  }
  undated.forEach((place) => add(place, first));
  return searches;
}

const LATIN = /\p{Script=Latin}/u;
const OTHER_LETTER = /[^\P{L}\p{Script=Latin}]/u;
// A run of one script, with the marks and digits that belong to it ("Taipei 101", "台北101").
const LATIN_RUN = /\p{Script=Latin}[\p{Script=Latin}\p{M}\p{N}\s'’.&-]*/gu;
const OTHER_RUN = /[^\P{L}\p{Script=Latin}](?:[^\P{L}\p{Script=Latin}]|[\p{M}\p{N}])*/gu;

// What is left of a name once the other script is out of it, without the brackets and separators that joined the two.
const tidy = (half) => half
  .replace(/[([（【]\s*[)\]）】]/g, ' ')
  .replace(/\s+/g, ' ')
  .replace(/^[\s,，、/|·:：–—-]+|[\s,，、/|·:：–—-]+$/g, '')
  .replace(/^[([（【]([^()[\]（）【】]*)[)\]）】]$/, '$1')
  .trim();

// F-47-19 (Plan 47): a name written in two scripts ("太古里 Taikoo Li") finds no pin, or a wrong one, when it is searched as
// it stands. Returns { query, aliases }: one script first, the other as the second try, never both together. The Latin half
// goes first because it found more of them (15 of 16 against 13).
export function lookupNames(name) {
  if (!LATIN.test(name) || !OTHER_LETTER.test(name)) return { query: name, aliases: [] };
  const latin = tidy(name.normalize('NFC').replace(OTHER_RUN, ' '));
  const other = tidy(name.normalize('NFC').replace(LATIN_RUN, ' '));
  // One stray letter ("故宫 A馆") is no name of its own, so the plan's own writing stands.
  if (latin.replace(/\P{L}/gu, '').length < 3 || other.replace(/\P{L}/gu, '').length < 2) return { query: name, aliases: [] };
  return { query: latin, aliases: [other] };
}
