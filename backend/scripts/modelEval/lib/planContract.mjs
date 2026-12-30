// Plan 47 W0 — the contract of the whole-plan reader, a measuring prototype only (nothing in src/ imports it).
//
// Schema, prompt, request builder and answer classifier for reading a pasted trip plan into the trip, its
// bookings, its places day by day and its undated places (plan §2.1). It follows the D-34 rules: a
// hand-written frozen schema sent as output_config.format, every property required, "" for "not given",
// no maxItems, one text block parsed and re-checked against the same constant, nothing repaired.
//
// The booking is the import reader's own $def, taken from EXTRACTION_OUTPUT_SCHEMA and never copied, plus
// six plan-only fields. Those exist because the import shape cannot say two things a plan needs: which
// day a booking falls on when the plan has no dates (startDay/endDay/startTime/endTime), and that a stay
// was worked out and from which line (assumed/assumedFrom, D-47-2).
//
// Three things differ from the import shape on the wire, because the API refuses anything larger ("The
// compiled grammar is too large", measured 2026-12-31: the live import schema takes one more plain string
// and not three): `details` is a list of { key, value } over the same key names, there is no
// per-field confidence, and an undated place sits in the day list under the day "". toPlan() folds the
// first and the last back. The cost of the list is that flightNumber and carrierCode lose their patterns
// (D-34-4), so the score checks their form.
//
// Two shapes are measured (W0.2): `one-call` answers everything; `two-call` sends the same prompt and
// input twice side by side, one request answering the trip and its bookings, the other the places.

import {
  DISCOVERY_CATEGORIES, EXTRACTION_DETAIL_FIELDS, EXTRACTION_OUTPUT_SCHEMA, classifyStop, requestSettings, validateAgainstSchema,
} from '../../../src/services/claude.js';
import { MCP_RULES } from '../../../src/services/itineraryOps.js';
import { canonicalGeoKey } from '../../../src/utils/geoIdentity.js';

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

const object = (properties, description) => ({
  type: 'object',
  additionalProperties: false,
  ...(description ? { description } : {}),
  required: Object.keys(properties),
  properties,
});

const DATE = { type: 'string', pattern: '^([0-9]{4}-[0-9]{2}-[0-9]{2})?$' };
const CLOCK = { type: 'string', pattern: '^([0-2][0-9]:[0-5][0-9])?$' };
const DAY_NUMBER = { type: 'string', pattern: '^([0-9]{1,3})?$' };

const { booking: IMPORT_BOOKING, ...IMPORT_DEFS } = EXTRACTION_OUTPUT_SCHEMA.$defs;

const PLAN_BOOKING_EXTRAS = {
  startDay: { ...DAY_NUMBER, description: 'The day of the trip it starts on, counted from 1. "" when the plan does not place it on a day.' },
  endDay: { ...DAY_NUMBER, description: 'The day of the trip it ends on, counted from 1. For a stay, the day the traveller leaves the hotel.' },
  startTime: { ...CLOCK, description: 'Only when startDatetime is null: the clock time the plan states for the start, else "".' },
  endTime: { ...CLOCK, description: 'Only when endDatetime is null: the clock time the plan states for the end, else "".' },
  assumed: { enum: ['yes', 'no'], description: 'yes when any part of this stay (that it is one, or when it ends) was worked out and not stated.' },
  assumedFrom: { type: 'string', description: 'When assumed is yes: the words of the plan it was worked out from, copied exactly. Else "".' },
};

const { fieldConfidence: _fieldConfidence, ...IMPORT_FIELDS } = IMPORT_BOOKING.properties;

const PLAN_DEFS = {
  ...IMPORT_DEFS,
  booking: object({
    ...IMPORT_FIELDS,
    details: {
      type: 'array',
      description: 'One entry for each detail the plan prints or that follows from it (cities, country codes). Leave out what it does not give.',
      items: object({ key: { enum: [...EXTRACTION_DETAIL_FIELDS] }, value: { type: 'string' } }),
    },
    ...PLAN_BOOKING_EXTRAS,
  }),
};

// What the plan says of a stay, for keepsBooking() to judge (D-47-13). Only the bookings request asks for
// them: with these two the joined schema is refused as too large.
const STAY_FACTS = {
  lodgingName: { type: 'string', description: 'For a stay: the name of the hotel or lodging, as the plan prints it. "" when the plan gives none and only says the town, the island or the kind of lodging. "" for everything that is not a stay.' },
  reserved: { enum: ['yes', 'no'], description: 'yes only when the plan shows this is already reserved: a reference, "booked", "paid", "confirmed".' },
};

const TRIP = object({
  title: { type: 'string', description: "The plan's own title, or a short one such as \"Lisbon, May 2027\"." },
  startDate: { ...DATE, description: 'The first day of the trip. "" when the plan gives no dates.' },
  endDate: { ...DATE, description: 'The last day of the trip. "" when the plan gives no dates.' },
  dayCount: { ...DAY_NUMBER, description: 'How many days the plan covers. "" when it is not divided into days.' },
  destinations: {
    type: 'array',
    description: 'The cities the traveller stays in or the plan is about, in order. Not the towns of a day trip.',
    items: object({
      city: { type: 'string', description: 'Canonical English city name.' },
      countryCode: { type: 'string', pattern: '^([A-Z]{2})?$' },
    }),
  },
});

const PLACE = object({
  name: { type: 'string', description: 'The place itself, as the plan writes it, and nothing else: "Cervejaria Ramiro". This is what a map is searched for.' },
  title: { type: 'string', description: 'What the day shows, in the plan\'s own words and language: "Dinner at Cervejaria Ramiro".' },
  type: { enum: [...MCP_RULES.stopTypes], description: 'food for anywhere visited to eat or drink, experience for an activity, show or tour, explore for the rest.' },
  time: { ...CLOCK, description: 'Only a clock time the plan states for this place, 24-hour; the start of a range. Else "".' },
  note: { type: 'string', description: 'What the plan says about this place beyond its title, short and in its own words. "" when it says nothing.' },
  city: { type: 'string', description: 'Canonical English name of the city or town the place is in.' },
  category: { enum: [...DISCOVERY_CATEGORIES] },
  photoQuery: { type: 'string', description: 'An English stock-photo search of 3 to 8 words for this place.' },
});

const DAY = {
  day: { ...DAY_NUMBER, description: 'The day of the trip, counted from 1 on its first day. "" for the places without a day.' },
  date: DATE,
};
const DAY_PLACES = { places: { type: 'array', items: { $ref: '#/$defs/place' } } };

const DAYS = {
  type: 'array',
  description: 'One entry for each day of the plan that has a place, in order, then one with day "" for the places the plan gives no day.',
  items: object({ ...DAY, ...DAY_PLACES }),
};

// Where the traveller sleeps at the end of a day: the day's city, and what keepsPlace() judges a town by
// (D-47-12). Only the places request asks for it, so the bookings request is the one W0 measured.
const NIGHT = object({
  town: { type: 'string', description: 'The town the traveller sleeps in, as the plan writes it, worked out from the whole plan: the town of the stay that covers this night, else the town the day ends in. The town, not the hotel or the district. "" when the plan does not say, on a night spent travelling, on the day they go home, and for the places without a day.' },
  city: { type: 'string', description: 'The canonical English name of that town. "" when town is "".' },
  countryCode: { type: 'string', pattern: '^([A-Z]{2})?$' },
  doneThere: { type: 'string', description: 'What the plan has the traveller do this day in that town as a whole, in its own words: "wander the canals", "the whole day", "a walking tour". Not the places it names there. "" when it only says that they travel to it, arrive, return or sleep there.' },
});

const DAYS_WITH_NIGHTS = {
  type: 'array',
  description: 'One entry for each day of the plan, in order, with no places when it names none, then one with day "" for the places the plan gives no day.',
  items: object({ ...DAY, night: NIGHT, ...DAY_PLACES }),
};

const HEAD = {
  summary: { type: 'string', description: 'One line for the traveller: what was read, or why nothing could be.' },
  language: { type: 'string', pattern: '^[a-z]{2}$', description: "ISO 639-1 code of the input's primary language." },
};

function planSchema({ head, parts, defs }) {
  return deepFreeze(structuredClone({
    ...object({
      ...head,
      result: {
        anyOf: [
          object({ kind: { const: 'plan' }, ...parts }),
          object({ kind: { const: 'travel_no_plan' } }),
          object({ kind: { const: 'not_travel' } }),
        ],
      },
    }),
    $defs: defs,
  }));
}

const BOOKINGS = { type: 'array', items: { $ref: '#/$defs/booking' } };

export const PLAN_OUTPUT_SCHEMA = planSchema({
  head: HEAD,
  parts: { trip: TRIP, bookings: BOOKINGS, days: DAYS },
  defs: { ...PLAN_DEFS, place: PLACE },
});

export const PLAN_BOOKINGS_SCHEMA = planSchema({
  head: HEAD,
  parts: { trip: TRIP, bookings: BOOKINGS },
  defs: { ...PLAN_DEFS, booking: object({ ...PLAN_DEFS.booking.properties, ...STAY_FACTS }) },
});

export const PLAN_PLACES_SCHEMA = planSchema({
  head: {},
  parts: { days: DAYS_WITH_NIGHTS },
  defs: { place: PLACE },
});

export const PLAN_SYSTEM = `You are a travel-plan reading engine. You receive a plan a traveller brings (text copied from an assistant or from their notes, screenshots, or a PDF) and return what it holds as structured JSON: the trip, its bookings, its places day by day, and the places it gives no day. You copy what the plan says. You never add a place, a booking, a time or a reference of your own, and you never leave a place out.

Rules:
1. Classify the input in \`result.kind\`: \`plan\` when it holds at least one booking of the traveller's or one place they mean to visit (a full itinerary, a bare list of places and a booking confirmation all count); \`travel_no_plan\` when it is about travel but holds neither (a fare sale, a newsletter, visa advice); \`not_travel\` otherwise.
2. Dates: today's date is given below. When the plan prints a year, use it. When it prints dates without a year, use the nearest future year in which they fit, weekdays included. When it prints no dates, leave every date "" (and startDatetime and endDatetime null) and number the days from 1. Never make up a date.
3. A booking is one of these, and nothing else:
   - a flight, train, bus or ferry, only when the plan gives it a clock time or a service number. Without either ("ferry over to Ostend", "train up after breakfast") it is not a booking and not a place, however certain the journey is.
   - a hotel or other lodging the traveller sleeps at ("check in", "staying at", "hotel:", "2 nights at"), when the plan names it or shows it as already reserved, whether or not a reference is printed. A night the plan only puts in a town, or in lodging it neither names nor has reserved ("we sleep in Ghent", "two nights in Bruges, not booked yet", "some guesthouse"), is not a booking and not a place.
   - a car rental, transfer or ticket the plan shows as already reserved, as type "other".
4. Judge a stay by meaning. A hotel named only for a meal, tea, a bar, a pool or a spa is a place on that day, never a stay. A restaurant reservation is a place with a time, never a booking.
5. A stay runs from its check-in to its stated check-out. When the plan states no end, it runs to the day the traveller next sleeps somewhere else, whether or not that night is a booking, or to the last day of the trip when they sleep nowhere else. Set \`assumed\` to yes for a stay worked out this way and copy the line it came from into \`assumedFrom\`. One hotel over several nights is one booking. With a date but no clock time, use T15:00 for check-in and T11:00 for check-out and say so in \`assumptions\`.
6. Booking values: NEVER invent one. Use null for anything the plan does not print, a reference above all, and leave out a \`details\` entry you have no value for. Put the airline code in \`details.carrierCode\` and only the number in \`details.flightNumber\`; a train's number goes in \`details.trainNumber\`. Put English city names in \`details\` and the original-script name in \`details.localName\`. Country codes are ISO 3166-1 alpha-2. Give originTz and destinationTz as IANA timezones when you are confident, else null. Put every printed detail (seat, cabin, terminal, room, baggage) under its own \`details\` key.
7. A place is anywhere the plan has the traveller go: a sight, a museum, an area, a restaurant, a café, a market, a park, a viewpoint, a street stall, a photo spot, the town of a day trip. Keep every one, in the plan's order, on the day the plan puts it, even when it is vague or you do not recognise it. Two places in one line are two places. A place visited on two days is listed on both.
8. Not a place: the hotel slept at, checking in or out, an airport or station the traveller only arrives at or leaves from, a line that names nowhere ("free time", "lunch nearby", "explore the old town"), and a town the traveller only moves on to, arrives in or returns to ("train to Ghent", "on to Bruges", "back to Brussels"): getting there is not visiting a place, even when the line says nothing else. A town they visit and leave again the same day is a place: a day trip, or a stop on the way.
9. \`name\` is the place alone, without the activity, the time or a description; \`title\` is the line as the day should show it. For a place with no name of its own, \`name\` is the plan's description of it.
10. \`time\` is only a clock time the plan states for that place. "Morning", "after lunch" and "sunset" are not clock times: leave "".
11. A place the plan names without a day ("still to fit in", "if there is time", a bare list) goes in one last entry of \`days\` whose \`day\` and \`date\` are "". Never choose a day for it, and never list it under a day as well.
12. Each input file is labelled "File n of N". Several screenshots of one plan can repeat a few lines where they overlap: read each place and each booking once. In a booking's \`sourceFiles\`, list the number of every file it was read from.
13. Do not explain your reasoning in prose.`;

const PART_TEXT = {
  all: null,
  bookings: 'This request asks for the trip and its bookings only. The places are read by a separate request: apply the rules that tell a booking from a place, and leave the places out.',
  places: 'This request asks for the places only, by day and undated. The trip and its bookings are read by a separate request: apply the rules that tell a booking from a place, and leave the bookings out. Give every day its `night`. The town a day ends in belongs there; it is a place as well only when the plan has the traveller do something in it.',
};

export const PLAN_PARTS = Object.freeze({
  all: Object.freeze({ schema: PLAN_OUTPUT_SCHEMA }),
  bookings: Object.freeze({ schema: PLAN_BOOKINGS_SCHEMA }),
  places: Object.freeze({ schema: PLAN_PLACES_SCHEMA }),
});

const FILE_LABEL_KIND = { text: 'pasted text', image: 'image', pdf: 'pdf' };

function fileBlock(file) {
  if (file.kind === 'text') return { type: 'text', text: file.content };
  if (file.kind === 'image') {
    return { type: 'image', source: { type: 'base64', media_type: file.mediaType, data: file.content } };
  }
  if (file.kind === 'pdf') {
    return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.content } };
  }
  throw new Error(`a plan file must be text, image or pdf, got "${file.kind}"`);
}

// today: 'YYYY-MM-DD', pinned by the fixture, because a plan with no year is read against it.
export function buildPlanRequest(profile, { part, today, files }) {
  const content = [{ type: 'text', text: `Today's date: ${today}.` }];
  files.forEach((file, i) => {
    content.push({ type: 'text', text: `File ${i + 1} of ${files.length} (${FILE_LABEL_KIND[file.kind]}):` }, fileBlock(file));
  });
  if (PART_TEXT[part]) content.push({ type: 'text', text: PART_TEXT[part] });
  return {
    ...requestSettings(profile, { format: { type: 'json_schema', schema: PLAN_PARTS[part].schema } }),
    system: PLAN_SYSTEM,
    messages: [{ role: 'user', content }],
  };
}

// The answer of one request: { outcome: 'complete' | 'refused' | 'truncated' | 'invalid', reason, value }.
export function classifyPlanResponse(message, { part, fileCount }) {
  const stop = classifyStop(message);
  if (stop.outcome !== 'complete') return { outcome: stop.outcome, reason: stop.category ?? stop.stopReason, value: null };
  const texts = message.content.filter((b) => b.type === 'text');
  if (texts.length !== 1) return { outcome: 'invalid', reason: `expected one text block, got ${texts.length}`, value: null };
  let parsed;
  try {
    parsed = JSON.parse(texts[0].text);
  } catch (err) {
    return { outcome: 'invalid', reason: `not JSON (${err.message})`, value: null };
  }
  const checked = validateAgainstSchema(parsed, PLAN_PARTS[part].schema);
  if (!checked.ok) return { outcome: 'invalid', reason: checked.error, value: null };
  const outOfRange = (checked.value.result.bookings ?? []).flatMap((b) => b.sourceFiles).find((n) => n > fileCount);
  if (outOfRange !== undefined) return { outcome: 'invalid', reason: `sourceFiles names file ${outOfRange} of ${fileCount}`, value: null };
  for (const booking of checked.value.result.bookings ?? []) {
    const keys = booking.details.map((d) => d.key);
    if (new Set(keys).size !== keys.length) return { outcome: 'invalid', reason: `"${booking.title}" names a detail twice`, value: null };
  }
  return { outcome: 'complete', reason: null, value: checked.value };
}

// The owner's ruling on what is a booking (D-47-13), decided here and not by the model: a stay has a named
// lodging or is already reserved; a journey has a clock time or a service number.
export function keepsBooking(b) {
  if (b.type === 'hotel') return b.lodgingName === undefined || b.lodgingName !== '' || b.reserved === 'yes' || Boolean(b.confirmationRef);
  if (!['flight', 'train', 'bus', 'ferry'].includes(b.type)) return true;
  return Boolean(b.startDatetime || b.endDatetime || b.startTime || b.endTime || b.details.flightNumber || b.details.trainNumber || b.confirmationRef);
}

// The owner's ruling on a town only travelled to (D-47-12), decided the same way: the town slept in is a
// place of the day when the plan has the traveller do something in it, and otherwise only the day's city.
// It is judged against its own day's night, so a day trip to a town slept in later stays a place. A name
// that holds more than the town ("Rouen Cathedral", "Naxos Old Town") is never the town, and something
// eaten there or taken part in was done there, whatever `doneThere` says.
export function keepsPlace(place, night) {
  if (!night?.town || night.doneThere || place.type !== 'explore') return true;
  // A plan can print both spellings ("丽江 Lijiang"), so each is taken out and nothing may be left.
  const rest = [night.town, night.city].map(canonicalGeoKey).filter(Boolean)
    .reduce((name, town) => name.replace(town, ''), canonicalGeoKey(place.name));
  return rest.trim() !== '';
}

// One plan out of one or two answers. The two requests of `two-call` classify separately; either one
// holding something makes the input a plan, and the disagreement is kept so the score can show it.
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
    days: dated.map((d) => ({ ...d, places: d.places.filter((p) => keepsPlace(p, d.night)) })),
    droppedPlaces: dated.flatMap((d) => d.places.filter((p) => !keepsPlace(p, d.night)).map((p) => ({ ...p, day: d.day }))),
    undated: days.filter((d) => d.day === '').flatMap((d) => d.places),
  };
}
