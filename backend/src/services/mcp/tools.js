// Plan 28 W1: read-only MCP tools backing the hosted /mcp server. Every tool
// here is a thin translation layer over the same trip services the REST API
// already uses — no parallel read path, no ad-hoc SQL (F-28-11).
import { fromJsonSchema } from '@modelcontextprotocol/server';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/server/validators/ajv';
import { assertTripAccess, getTripDetail, listTripsForUser } from '../trips.js';
import { SOURCE_KINDS, validateBookingDraft, summarizeDraft, summarizeDroppedStops, summarizeIssues } from './validate.js';
import { bookingName, describeChange, describeClosedDraft, describeRepeat, describeTimeLeft, documentReason, plural, quote, sentences } from './words.js';
import { dayInWords, dayRangeInWords, daysInWords, listInWords, sharedYear } from '../../utils/dateWords.js';
import { DROPPED_STOP_ACTIONS } from './tripChange.js';
import { BOOKING_TYPES } from '../importer.js';
import { DISCOVERY_CATEGORIES } from '../claude.js';
import { searchStoredPlaces } from '../copilotGrounding.js';
import { MEDIA_TYPE_WHITELIST } from '../attachments.js';
import { resolveAirlineName } from '../airlines.js';
import { countBookingDocuments } from '../documents.js';
import { BOOKING_DETAILS, DETAIL_KEYS_BY_TYPE, namedDetailsOf } from '../bookingDetails.js';
import { createDraft, getDraftForUser, findDraftByIdempotencyKey, findRepeatedRequest, computeDraftFingerprint, requestDigest } from './drafts.js';
import { applyDraft } from './apply.js';
import { savedSection, describeSaved, costsSection, describeCosts, conditionsSection, describeConditions } from './tripSections.js';
import { prepareItineraryDraft } from './itineraryDraft.js';
import { MCP_RULES } from '../itineraryOps.js';
import { TICKET_TTL_MS, issueUploadTicket, getUploadTicket, uploadUrlFor } from './uploads.js';
import { validateDelete, computeDeleteFingerprint, summarizeDelete, deletedBookingLabel, resolveBookingIds, MAX_DELETE_BOOKINGS } from './prepareDelete.js';

// D-40-9 (Plan 40): prepare_draft publishes every named booking detail (D-40-8) as an optional string, so a
// client sees the keys in tools/list. There is no additionalProperties: false, because a key that is not
// named is still stored and named by the preview. The description names the keys Trippy itself reads off a
// booking (lat, lng, city, countryCode).
const DETAILS_JSON_SCHEMA = {
  type: 'object',
  description:
    'Named booking details, each an optional string: leave a key out when the document does not print it. ' +
    `Shown for a flight: ${DETAIL_KEYS_BY_TYPE.flight.join(', ')}. Shown for a train, bus or ferry: ${DETAIL_KEYS_BY_TYPE.train.join(', ')}. ` +
    `Shown for a hotel: ${DETAIL_KEYS_BY_TYPE.hotel.join(', ')}. Shown for other: ${DETAIL_KEYS_BY_TYPE.other.join(', ')}. ` +
    'A key that is not listed is stored and not shown in the app. ' +
    'lat and lng (the booking\'s coordinates, numbers) and city and countryCode (its city and country) are read by Trippy and are not shown as details.',
  properties: Object.fromEntries(
    Object.entries(BOOKING_DETAILS).map(([key, { description }]) => [key, { type: 'string', description }]),
  ),
};

const DATE_SCHEMA = { type: 'string', description: 'YYYY-MM-DD.' };
const DESTINATIONS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: { city: { type: 'string' }, countryCode: { type: 'string', description: 'ISO 3166-1 alpha-2, e.g. PT.' } },
    required: ['city'],
  },
};

// D-29-1: the ONLY place `content` is built in this file. Every return site —
// success, refusal, not-found, scope error — goes through this constructor so the
// text/structured relationship is a guarantee, not a convention. A host that reads
// only content[].text (F-29-1/G-29-1) still gets the full structured object, as the
// MCP spec's backwards-compatibility guidance requires: a second text block, never
// appended to the first, carrying JSON.stringify(structuredContent) with no
// indentation (bytes matter on every call). A result with no structuredContent
// (there are none today, but a future tool could omit it) gets a single text block.
function toolResult({ text, structuredContent, isError }) {
  const content = [{ type: 'text', text }];
  if (structuredContent !== undefined) {
    content.push({ type: 'text', text: JSON.stringify(structuredContent) });
  }
  const result = { content };
  if (structuredContent !== undefined) result.structuredContent = structuredContent;
  if (isError) result.isError = true;
  return result;
}

// D-29-3: every optional property in every tool schema accepts `null` as "absent"
// (G-29-2). A host that builds tool schemas through Pydantic, zod `.nullable()`, or
// OpenAI strict mode presents optionals as nullable, and models then send `null` for
// "not applicable" — ajv (the validator behind fromJsonSchema, ajv@8.18.0, confirmed
// in node_modules) refuses `null` for a bare `type: "string"` but accepts it for
// `type: ["string", "null"]`, and for an `enum` only once `null` is listed in it.
// This walks an object schema's `properties` recursively (into `items` and nested
// `properties`) and makes every property NOT in that object's own `required` list
// nullable — a required property is left untouched, so a required `null` is still a
// validation error, which is the right answer. Wrap every fromJsonSchema(...) call in
// this file with it so a new tool cannot opt out by forgetting.
function makeNullable(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  const next = { ...schema };
  if (Array.isArray(next.type)) {
    if (!next.type.includes('null')) next.type = [...next.type, 'null'];
  } else if (typeof next.type === 'string' && next.type !== 'null') {
    next.type = [next.type, 'null'];
  }
  if (Array.isArray(next.enum) && !next.enum.includes(null)) {
    next.enum = [...next.enum, null];
  }
  return next;
}

function withNullableOptionals(schema) {
  if (!schema || typeof schema !== 'object') return schema;

  if (schema.type === 'object' && schema.properties) {
    const required = new Set(schema.required || []);
    const properties = {};
    for (const [key, propSchema] of Object.entries(schema.properties)) {
      const walked = withNullableOptionals(propSchema);
      properties[key] = required.has(key) ? walked : makeNullable(walked);
    }
    return { ...schema, properties };
  }

  if (schema.type === 'array' && schema.items) {
    return { ...schema, items: withNullableOptionals(schema.items) };
  }

  return schema;
}

// D-39-6: the limits are declared in the schema so a client sees them in tools/list, but the SDK
// validates input with Ajv before the handler runs, and an Ajv rejection would stop at the first
// failure with no actual lengths and no preview. This validator checks everything in the schema EXCEPT
// the declared limit keywords, which the handler then reports in full (every violation, actual length).
// fromJsonSchema publishes the schema it is given unchanged, so tools/list still shows the limits.
const LIMIT_KEYWORDS = ['maxLength', 'maxItems'];

function withoutLimitKeywords(schema) {
  if (Array.isArray(schema)) return schema.map(withoutLimitKeywords);
  if (!schema || typeof schema !== 'object') return schema;
  const copy = {};
  for (const [key, value] of Object.entries(schema)) {
    if (LIMIT_KEYWORDS.includes(key) && typeof value === 'number') continue;
    copy[key] = withoutLimitKeywords(value);
  }
  return copy;
}

const limitDeferringValidator = (() => {
  const inner = new AjvJsonSchemaValidator();
  return { getValidator: (schema) => inner.getValidator(withoutLimitKeywords(schema)) };
})();

// One progress reporter for every slow tool (F-28-14(b)). Either notification upgrades an 'auto'
// responseMode transport to SSE the moment it is sent, before any slow provider call, which is what
// keeps Cloudflare's 100s no-bytes timer from firing. A client with no progressToken still gets the
// keep-alive via notifications/message, which is why McpServer declares { logging: {} }.
function progressReporter(ctx, logger) {
  const mcpReq = ctx?.mcpReq;
  const progressToken = mcpReq?._meta?.progressToken;
  return ({ progress, total, message }) => {
    if (!mcpReq?.notify) return Promise.resolve();
    if (progressToken !== undefined) {
      return mcpReq.notify({ method: 'notifications/progress', params: { progressToken, progress, total, message } });
    }
    return mcpReq.notify({ method: 'notifications/message', params: { level: 'info', logger, data: message } });
  };
}

function requireScope(scopes, needed) {
  if (scopes.includes(needed)) return null;
  return toolResult({
    text: `This token lacks the ${needed} scope.`,
    structuredContent: { error: 'insufficient_scope', requiredScope: needed },
    isError: true,
  });
}

function notFoundResult() {
  return toolResult({
    text: 'Trip not found.',
    structuredContent: { error: 'not_found' },
    isError: true,
  });
}

function draftNotFoundResult() {
  return toolResult({
    text: 'Draft not found.',
    structuredContent: { error: 'not_found' },
    isError: true,
  });
}

function bookingNotFoundResult() {
  return toolResult({
    text: 'Booking not found.',
    structuredContent: { error: 'not_found' },
    isError: true,
  });
}

function errorResult(text, structuredContent) {
  return toolResult({ text, structuredContent, isError: true });
}

// F-45-36 (Plan 45): findRepeatedRequest throws for a key that already names another request.
const refusingReusedKey = (handler) => async (args) => {
  try {
    return await handler(args);
  } catch (error) {
    if (error.code === 'idempotency_key_in_use') return errorResult(error.message, { error: error.code });
    throw error;
  }
};

// limitDeferringValidator leaves the published maxLength to the handler, so every prepare tool reads its key here.
const IDEMPOTENCY_KEY_MAX = 200;
function idempotencyKeyError(idempotencyKey) {
  if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
    return errorResult('idempotencyKey is required.', { error: 'missing_required_field', field: 'idempotencyKey' });
  }
  const length = [...idempotencyKey].length;
  if (length <= IDEMPOTENCY_KEY_MAX) return null;
  return errorResult(`idempotencyKey is ${length.toLocaleString('en-US')} characters; the limit is ${IDEMPOTENCY_KEY_MAX}.`, { error: 'invalid_argument', field: 'idempotencyKey' });
}

// Every thrown { code } from validate/drafts/apply becomes one of these shapes;
// not_found always reads as "Draft not found" here — the only not_found this
// maps is getDraftForUser's, never validateBookingDraft's (that one uses
// notFoundResult() directly at its own call site since it means "trip not found").
const APPLY_ERROR_CODES = new Set(['not_found', 'apply_refused', 'expired', 'stale', 'invalid', 'rejected', 'cancelled']);
const PREPARE_ITINERARY_ERROR_CODES = new Set(['idempotency_key_in_use', 'cancelled']);

function applyErrorResult(error, readBookings) {
  // Only a deliberate refusal (one of validate/drafts/apply's own thrown { code }
  // values) becomes a graceful tool result. Anything else — a real provider/DB
  // failure with no code — is rethrown so the SDK reports it as a protocol-level
  // error instead of a normal (isError: true) result the client could mistake
  // for "the draft was refused" (it wasn't; the draft is left pending, and a
  // retry is expected to succeed once the underlying failure clears).
  if (!error.code || !APPLY_ERROR_CODES.has(error.code)) throw error;
  if (error.code === 'not_found') return draftNotFoundResult();
  const structuredContent = { error: error.code };
  if (!error.issues) return errorResult(error.message, structuredContent);
  // D-29-2: what blocks the draft is named, not only counted as "a blocking issue". The bookings are read only here: a
  // cancelled apply can arrive after shutdown has closed the database.
  structuredContent.issues = error.issues;
  return errorResult(sentences(summarizeIssues(error.issues, readBookings())), structuredContent);
}

// Plan 28 W3.4: a stored sourceDocument only ever freezes what apply_draft learned at
// apply time — a ticket's status can move on (used/expired) after that, so both
// apply_draft (already_applied replay) and get_apply_status read the ticket's LIVE
// status through this one place rather than trusting the frozen result_json.
function presentSourceDocument(stored, publicUrl) {
  if (!stored || stored.status !== 'pending_upload' || !stored.ticket) return stored;
  const live = getUploadTicket(stored.ticket.id);
  if (!live) return { status: 'failed', reason: 'ticket_not_found' };
  if (live.status === 'used') return { status: 'saved', attachmentId: live.attachmentId };
  if (live.status === 'expired') return { status: 'failed', reason: 'ticket_expired' };
  return {
    status: 'pending_upload',
    ticket: { ...stored.ticket, uploadUrl: uploadUrlFor(publicUrl, stored.ticket.id) },
  };
}

// A booking draft's preview, built from what the draft row stores so that a repeated call reads exactly like the first.
// `sent` is Trippy's own record of a change's input (validate.js, storedBookingsAsInput) and stays inside.
function presentBookingDraft(draft, { tripRow, reused }) {
  // An applied draft has already renamed the trip; its preview still reads as it did.
  const titleChange = draft.plannedEffects.find((effect) => effect.trip)?.trip.changes.find((change) => change.field === 'title');
  const preview = summarizeDraft({ ...draft, tripTitle: titleChange?.from ?? tripRow?.title, tripRow });
  const summary = reused ? describeRepeat(draft, preview) : preview;
  return {
    draftId: draft.id,
    expiresAt: draft.expiresAt,
    draftStatus: draft.status,
    target: draft.target,
    bookings: draft.bookings.map((booking) => {
      if (!booking?.sent) return booking;
      const { sent: _sent, ...shown } = booking;
      return shown;
    }),
    issues: draft.issues,
    plannedEffects: draft.plannedEffects,
    applyAllowed: draft.issues.every((issue) => issue.severity !== 'blocker'),
    summary,
    ...(reused ? { reused: true } : {}),
  };
}

// A delete draft's preview, read from the draft row alone, so what it names is what applying it deletes (F-45-36).
function presentDeleteDraft(draft) {
  const { bookings, openRepaymentsAggregate, summary: preview } = draft.plannedEffects;
  // D-39-19: a one-booking draft keeps the single-booking fields (booking, linkedStop, linkedExpenses)
  // that clients sent before the list existed; every draft carries `bookings`, one entry per booking.
  const single = bookings.length === 1 ? bookings[0] : null;
  return {
    draftId: draft.id,
    expiresAt: draft.expiresAt,
    draftStatus: draft.status,
    kind: 'delete',
    tripId: draft.tripId,
    bookings,
    ...(single ? {
      booking: {
        id: single.id, type: single.type, title: single.title,
        confirmationRef: single.confirmationRef, startDatetime: single.startDatetime, url: single.url,
      },
      linkedStop: single.linkedStops[0] ?? null,
      linkedExpenses: single.linkedExpenses,
      documents: single.documents,
    } : {}),
    openRepaymentsAggregate,
    issues: draft.issues,
    applyAllowed: draft.issues.length === 0,
    summary: draft.reused ? describeRepeat(draft, preview) : preview,
    ...(draft.reused ? { reused: true } : {}),
  };
}

function describeTripResult(trip) {
  const stops = [
    trip.movedStopIds.length ? `moved ${plural(trip.movedStopIds.length, 'stop')}` : null,
    trip.removedStopIds.length ? `removed ${plural(trip.removedStopIds.length, 'stop')}` : null,
  ].filter(Boolean);
  return [
    trip.changed.length ? `changed the trip: ${trip.changed.map((change) => describeChange(change)).join(', ')}` : null,
    trip.addedDates.length ? `added ${daysInWords(trip.addedDates)}` : null,
    trip.droppedDates.length ? `dropped ${daysInWords(trip.droppedDates)}` : null,
    stops.length ? stops.join(' and ') : null,
  ];
}

// D-39-15: the text names every new stop that was saved with no pin.
function describeItineraryResult(result) {
  const counts = [
    [result.created.length, 'added'],
    [result.removedStopIds.length, 'removed'],
    [result.updatedStopIds.length, 'changed'],
    [result.movedStopIds.length, 'moved'],
  ].filter(([n]) => n > 0).map(([n, label]) => `${plural(n, 'stop')} ${label}`);
  if (result.orderedDayIds.length) counts.push(`the order of ${plural(result.orderedDayIds.length, 'day')} set`);
  const unpinned = result.created.filter((stop) => !stop.pinned).map((stop) => quote(stop.title));
  return [
    counts.join(', '),
    unpinned.length ? `saved with no pin: ${unpinned.join(', ')}` : null,
    result.created.length && !unpinned.length ? 'every new stop has a pin' : null,
  ];
}

function describeDeleteResult({ deleted, unlinked }, draft) {
  const labels = draft.bookings.map(deletedBookingLabel);
  const [stops, costs, keptStops, keptCosts] = [deleted.stopIds ?? [deleted.stopId].filter(Boolean), deleted.expenseIds, unlinked.stopIds ?? [], unlinked.expenseIds];
  return [
    `deleted ${labels.length === 1 ? labels[0] : `${labels.length} bookings: ${labels.join('; ')}`}`,
    stops.length ? `${plural(stops.length, 'stop')} came off the plan` : null,
    keptStops.length ? `${plural(keptStops.length, 'stop')} stayed in the plan` : null,
    costs.length ? `${plural(costs.length, 'linked cost')} ${costs.length === 1 ? 'was' : 'were'} deleted` : null,
    keptCosts.length ? `${plural(keptCosts.length, 'linked cost')} ${keptCosts.length === 1 ? 'was' : 'were'} kept` : null,
  ];
}

const NO_ROW_WORDS = { not_shown_in_itinerary: 'not shown in the plan', no_day_for_date: 'not in the plan, because the trip has no day for its date' };

function describeBookingResult(result, draft) {
  const newTrip = result.createdTrip ? draft.target.newTrip : null;
  return [
    newTrip ? `created the trip ${quote(newTrip.title)}, ${dayRangeInWords(newTrip.startDate, newTrip.endDate)}` : null,
    ...(result.trip ? describeTripResult(result.trip) : []),
    ...result.bookings.map((booking, index) => {
      const source = draft.bookings[index];
      const place = booking.stopId
        ? `in the plan${source?.startDatetime ? ` on ${dayInWords(source.startDatetime)}` : ''}`
        : (NO_ROW_WORDS[booking.stopReason] ?? 'not in the plan');
      return `${booking.changed ? 'changed' : 'added'} ${bookingName(source, index)}, ${place}`;
    }),
  ];
}

// D-45-5 (Plan 45): what an applied draft did, told the same way by apply_draft, by a repeated apply and by get_apply_status.
function describeApplied(result, draft, sourceDocument) {
  let done;
  if (result.kind === 'itinerary') done = describeItineraryResult(result);
  else if (result.deleted) done = describeDeleteResult(result, draft);
  else done = describeBookingResult(result, draft);
  const text = sentences([result.status === 'already_applied' ? 'this draft was already applied, and nothing was written again' : null, ...done]);
  if (sourceDocument?.status === 'pending_upload') {
    return `${text} Document pending: upload with curl -T <file> -H "Content-Type: <type>" ${sourceDocument.ticket.uploadUrl} within 15 minutes.`;
  }
  if (sourceDocument?.status === 'failed') return `${text} The document is not attached: ${documentReason(sourceDocument.reason)}. The booking is saved.`;
  if (sourceDocument?.status === 'saved') return `${text} The document is attached.`;
  return text;
}

function tripSummary(trip, appUrl) {
  return {
    id: trip.id,
    title: trip.title,
    startDate: trip.startDate,
    endDate: trip.endDate,
    status: trip.status,
    destinations: (trip.destinationsGeo || []).map((geo) => ({
      city: geo.name,
      countryCode: geo.countryCode,
    })),
    url: `${appUrl}/trips/${trip.id}`,
  };
}

function formatTripLine(trip) {
  return `${quote(trip.title)} (${dayRangeInWords(trip.startDate, trip.endDate)}, ${trip.status})`;
}

function describeStopCounts({ trip, days }) {
  const total = days.reduce((sum, day) => sum + day.stops.length, 0);
  if (total === 0) return 'No stops.';
  const knownYear = sharedYear(trip.startDate, trip.endDate);
  const perDay = days.filter((day) => day.stops.length > 0).map((day) => `${day.stops.length} on ${dayInWords(day.date, { knownYear })}`);
  return sentences([`${plural(total, 'stop')}: ${listInWords(perDay)}`]);
}

function formatEmptyTripList({ query, hiddenPastCount }) {
  const q = typeof query === 'string' && query.trim() ? ` match "${query.trim()}"` : '';
  const past = hiddenPastCount === 1 ? '1 past trip' : `${hiddenPastCount} past trips`;
  if (hiddenPastCount === 0) return q ? `No trips${q}.` : 'No trips yet.';
  if (q) return `No upcoming trips${q}. ${past} ${hiddenPastCount === 1 ? 'does' : 'do'}.`;
  return `No upcoming trips. ${past} ${hiddenPastCount === 1 ? 'is' : 'are'} on file.`;
}

// D-45-6 (Plan 45): what a host needs to decide whether to ask the person first. A preview writes only its own draft row, and MCP
// reads a missing destructiveHint as "destructive", so the previews say false.
const READS = { readOnlyHint: true };
const PREVIEWS = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };

export function registerReadTools(server, { userId, scopes, appUrl }) {
  server.registerTool(
    'list_trips',
    {
      title: 'List trips',
      annotations: READS,
      description:
        'Lists the trips this user owns or collaborates on. Read-only. Past trips are ' +
        'excluded unless includePast is true. query filters case-insensitively by trip ' +
        'title or destination city name.',
      inputSchema: fromJsonSchema(withNullableOptionals({
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Case-insensitive substring match on title or destination city.' },
          // Q-28-2: past trips are noise for the common "what's next" ask, so they are
          // opt-in rather than opt-out.
          includePast: { type: 'boolean', description: 'Include trips that have already ended. Defaults to false.' },
        },
      })),
    },
    async (args) => {
      const scopeError = requireScope(scopes, 'trips:read');
      if (scopeError) return scopeError;

      const includePast = args?.includePast === true;
      const query = typeof args?.query === 'string' ? args.query.trim().toLowerCase() : '';

      let trips = listTripsForUser(userId);
      if (query) {
        trips = trips.filter((trip) => {
          if (trip.title.toLowerCase().includes(query)) return true;
          return (trip.destinationsGeo || []).some((geo) => geo.name?.toLowerCase().includes(query));
        });
      }
      // D-29-4: when the past-trip filter hides everything, the result states the
      // fact ("N past trips are on file") and nothing more — it never tells the host
      // what to do next. Offering "want to see past trips instead?" and re-calling
      // with includePast is the client model's job; Trippy's job is to make the fact
      // visible to a text-only host, which "No trips found." did not.
      const hiddenPastCount = includePast ? 0 : trips.filter((trip) => trip.status === 'past').length;
      if (!includePast) trips = trips.filter((trip) => trip.status !== 'past');

      const summaries = trips.map((trip) => tripSummary(trip, appUrl));
      const text = summaries.length
        ? sentences([`${plural(summaries.length, 'trip')}: ${trips.map(formatTripLine).join('; ')}`])
        : formatEmptyTripList({ query: args?.query, hiddenPastCount });

      return toolResult({ text, structuredContent: { trips: summaries, hiddenPastCount } });
    },
  );

  server.registerTool(
    'get_trip',
    {
      title: 'Get trip detail',
      annotations: READS,
      description:
        'Fetches one trip by id, including its status and destinations. Read-only. ' +
        'Pass include: ["days"], ["bookings"] and/or ["stops"] to also fetch the day-by-day ' +
        'itinerary (resolved city/country, stop count), logistics bookings (confirmation ref, ' +
        'times, terminal or station, airline name, the named booking details it holds, document count) and each day\'s stops. "stops" includes the days section, and ' +
        'lists every stop in display order with its id, 0-based position, time, title, type, note, ' +
        'duration, coordinates, coordinateSystem and locationStatus. A stop with bookingLinked true ' +
        'is the itinerary entry of a booking (bookingId names it): its title, time and note follow ' +
        'that booking. ' +
        '"saved" lists the places anyone on the trip saved for its cities: who saved each, the dates whose stops carry its name (inPlan), ' +
        'whether the catalogue still lists it, and a savedId that add_stop can cite. ' +
        '"costs" lists every cost of the trip with who paid and who owes what (settled or not), in amounts as text; yourTotals covers only ' +
        'what this user paid. Costs change in the app only. ' +
        '"conditions" lists what the bookings\' documents state (deadlines, requirements, allowances), each with its quote; verified is true when the ' +
        'quote was matched to the document\'s own text. readsPending and readsHeld count the documents not read yet.',
      inputSchema: fromJsonSchema(withNullableOptionals({
        type: 'object',
        properties: {
          tripId: { type: 'string', description: 'The trip id.' },
          include: {
            type: 'array',
            items: { type: 'string', enum: ['days', 'bookings', 'stops', 'saved', 'costs', 'conditions'] },
            description: 'Optional additional sections to include.',
          },
        },
        required: ['tripId'],
      })),
    },
    async (args) => {
      const scopeError = requireScope(scopes, 'trips:read');
      if (scopeError) return scopeError;

      const tripId = args?.tripId;
      const include = Array.isArray(args?.include) ? args.include : [];

      let detail;
      try {
        // D-28-7: userId from the token's authInfo is passed straight into the same
        // assertTripAccess() the REST API uses — a token can read exactly what its
        // owning user can read (owner or collaborator), no separate access rule.
        assertTripAccess(userId, tripId);
        detail = getTripDetail(tripId, userId);
      } catch (error) {
        if (error.status === 404) return notFoundResult();
        throw error;
      }

      const result = {
        trip: tripSummary(detail.trip, appUrl),
      };

      // A stop list needs its day, so "stops" implies the days section.
      const withStops = include.includes('stops');
      if (include.includes('days') || withStops) {
        result.days = detail.days.map((day) => {
          const entry = {
            id: day.id,
            date: day.date,
            resolvedCity: day.resolvedCity,
            resolvedCountry: day.resolvedCountry,
            stopCount: day.stopCount,
          };
          if (withStops) {
            // Display order is the order getTripDetail returns; position is the 0-based index in it.
            // coordinateSystem rides with lat/lng because a mainland-China pin may be GCJ-02.
            // No document facts here: they are the opt-in conditions section (D-37-7, D-45-7).
            entry.stops = day.stops.map((stop, position) => ({
              id: stop.id,
              position,
              time: stop.time,
              title: stop.title,
              type: stop.type,
              note: stop.note,
              duration: stop.duration,
              bookingLinked: stop.bookingId != null,
              bookingId: stop.bookingId ?? null,
              lat: stop.lat,
              lng: stop.lng,
              coordinateSystem: stop.coordinateSystem,
              locationStatus: stop.locationStatus,
            }));
          }
          return entry;
        });
      }

      if (include.includes('bookings')) {
        result.bookings = detail.bookings.map((booking) => ({
          id: booking.id,
          type: booking.type,
          title: booking.title,
          confirmationRef: booking.confirmationRef,
          startDatetime: booking.startDatetime,
          endDatetime: booking.endDatetime,
          origin: booking.origin,
          destination: booking.destination,
          terminalOrStation: booking.terminalOrStation,
          originTz: booking.originTz,
          destinationTz: booking.destinationTz,
          // D-40-6: the same resolver formatBooking uses (a stored name, else the table, else null).
          airlineName: booking.type === 'flight' ? resolveAirlineName(booking.detailsJson) : null,
          // D-40-9: only the named details the booking holds, for its type; the rest of detailsJson is not listed.
          details: namedDetailsOf(booking.type, booking.detailsJson),
          documentCount: booking.documents.length,
          url: `${appUrl}/trips/${tripId}/logistics`,
        }));
        // D-40-10: the journeys the app shows; ids are booking ids.
        result.journeys = detail.journeys;
      }

      // Opt-in only: each of these is private to its own section and is read only when it is asked for.
      let sections = '';
      if (include.includes('saved')) {
        result.saved = savedSection({ userId, tripId, days: detail.days });
        sections += describeSaved(result.saved);
      }
      if (include.includes('costs')) {
        result.costs = await costsSection({ userId, tripId });
        sections += describeCosts(result.costs);
      }
      if (include.includes('conditions')) {
        result.conditions = conditionsSection({ tripId, days: detail.days });
        sections += describeConditions(result.conditions);
      }

      const counts = [
        result.days ? plural(result.days.length, 'day') : null,
        ...(result.bookings ? [plural(result.bookings.length, 'booking'), plural(result.journeys.length, 'journey')] : []),
      ].filter(Boolean);
      const text = `${[formatTripLine(result.trip), ...counts].join(', ')}.${withStops ? ` ${describeStopCounts(result)}` : ''}${sections}`;

      return toolResult({ text, structuredContent: result });
    },
  );

  server.registerTool(
    'search_places',
    {
      title: 'Search stored Discovery places',
      annotations: READS,
      description:
        'Read-only. Lists places already stored in Trippy\'s Discovery catalogue for one of the ' +
        'trip\'s destinations; it never generates new ones. Each place carries a placeId that an ' +
        'add_stop operation can cite. query matches name, local name, description and why-go text; ' +
        'category narrows to one Discovery category. The result reports catalogueState: fresh, stale ' +
        '(stored places exist but are older than the freshness window), not_generated (nothing stored ' +
        'for that destination) or out_of_scope (the destination is not one of the trip\'s).',
      inputSchema: fromJsonSchema(withNullableOptionals({
        type: 'object',
        properties: {
          tripId: { type: 'string', description: 'The trip id.' },
          destination: { type: 'string', description: 'One of the trip\'s destinations, e.g. a city name.' },
          query: { type: 'string', description: 'Optional text to look for in the stored places.' },
          category: { type: 'string', enum: DISCOVERY_CATEGORIES, description: 'Optional Discovery category.' },
        },
        required: ['tripId', 'destination'],
      })),
    },
    async (args) => {
      const scopeError = requireScope(scopes, 'trips:read');
      if (scopeError) return scopeError;

      let detail;
      try {
        assertTripAccess(userId, args?.tripId);
        detail = getTripDetail(args.tripId, userId);
      } catch (error) {
        if (error.status === 404) return notFoundResult();
        throw error;
      }

      const found = searchStoredPlaces(detail, {
        destination: args.destination,
        query: args.query,
        category: args.category,
      });

      // D-29-4: facts only — counts, the state, the generation date, the trip's destinations.
      let text;
      if (found.catalogueState === 'out_of_scope') {
        const names = found.tripDestinations;
        text = `"${String(args.destination).trim()}" is not one of this trip's destinations${names.length ? ` (${listInWords(names)})` : ''}.`;
      } else if (found.catalogueState === 'not_generated') {
        text = `No places are stored for ${String(args.destination).trim()}.`;
      } else {
        text = sentences([
          `${found.places.length} of ${plural(found.matched, 'matching place')} for ${found.destination} (${found.totalActive} stored)`,
          found.catalogueState === 'fresh' ? 'the stored list is up to date' : 'the stored list is out of date or incomplete',
          found.lastGeneratedAt ? `it was made on ${dayInWords(String(found.lastGeneratedAt))}` : null,
        ]);
      }

      return toolResult({ text, structuredContent: found });
    },
  );
}

// Plan 28 W2: durable-draft write tools. Every write goes through
// validateBookingDraft/createDraft/applyDraft in services/mcp/ — never a
// second copy of the normalization, fingerprint, or transaction logic here.
export function registerWriteTools(server, { userId, tokenId, scopes, appUrl, publicUrl }) {
  server.registerTool(
    'prepare_draft',
    {
      title: 'Preview booking and trip changes',
      annotations: PREVIEWS,
      description:
        'prepare_draft holds bookings and reservations (flights, hotels, trains, tickets with a confirmation) and the ' +
        'trip itself: its title, dates and destinations. Places to visit belong in prepare_itinerary_draft as itinerary stops. ' +
        'Preview only — prepare_draft never writes anything to the trip. It validates the draft and returns a draftId, a ' +
        'plain-language summary, and any issues found. Call apply_draft with that draftId only after the user has reviewed ' +
        'the preview and explicitly confirmed. One draft can hold several bookings, booking changes and a trip change; ' +
        'apply_draft writes all of it in one step, or none. ' +
        'NEW BOOKING: an entry with no bookingId. type, title and startDatetime are required; flight/train/bus/ferry also need ' +
        'origin and destination, and a hotel needs endDatetime and destination. New bookings sharing type and confirmationRef are ' +
        'flagged as a probable multi-leg itinerary. ' +
        'CHANGED BOOKING: an entry with the bookingId of a saved booking (get_trip lists them) and only the fields that change. ' +
        'A field left out or null keeps its value, "" clears it, and a detailsJson key works the same way. The booking keeps its ' +
        'documents, its linked costs and its place in the plan; its type cannot change. ' +
        'NEW TRIP: target { newTrip }, with title, startDate, endDate and destinations all supplied by the client: Trippy never ' +
        'infers them from a booking. bookings may be left out. ' +
        'CHANGED TRIP: target { tripId, changes }, where changes holds any of title, startDate, endDate and destinations (the ' +
        'whole new list). New dates that drop a day need an answer for every stop on it: a native stop through changes.stops ' +
        '(move_stop to a day the trip keeps, or remove_stop), and a booking\'s own stop through that booking, as a changed booking ' +
        'with a new startDatetime or showInItinerary false. With a stop unanswered no draft is made (draftId null) and the result ' +
        'lists the dropped days with their stops and the days that stay. ' +
        'A cost field is never accepted on a booking: costs are added in the app. Times are the wall-clock time exactly as ' +
        'printed, with no conversion; a missing time zone only produces an informational note. source says where the ' +
        'bookings came from; for a screenshot or PDF, sha256/mediaType/sizeBytes let apply_draft issue an upload ticket. ' +
        'detailsJson holds the named booking details (each is a string; leave a key out when the document does not print it). ' +
        'A detailsJson key that is not named is stored and not shown in the app; free text for the traveller goes in detailsJson.note.',
      inputSchema: fromJsonSchema(withNullableOptionals({
        type: 'object',
        properties: {
          idempotencyKey: {
            type: 'string', minLength: 1, maxLength: IDEMPOTENCY_KEY_MAX,
            description: 'A client-generated key for this one request. Calling prepare_draft again with the same key and the same input returns the original draft; the same key with other input is refused.',
          },
          target: {
            type: 'object',
            description: '{ tripId } for an existing trip, { tripId, changes } to change that trip as well, or { newTrip } to create one on apply.',
            properties: {
              tripId: { type: 'string' },
              newTrip: {
                type: 'object',
                description: 'All four fields are required and none is inferred.',
                properties: { title: { type: 'string' }, startDate: DATE_SCHEMA, endDate: DATE_SCHEMA, destinations: DESTINATIONS_SCHEMA },
              },
              changes: {
                type: 'object',
                description: 'The fields of the trip that change; a field left out keeps its value.',
                properties: {
                  title: { type: 'string' },
                  startDate: DATE_SCHEMA,
                  endDate: DATE_SCHEMA,
                  destinations: DESTINATIONS_SCHEMA,
                  stops: {
                    type: 'array',
                    maxItems: MCP_RULES.limits.maxOperations,
                    description: 'What becomes of each native stop on a day the new dates drop.',
                    items: {
                      type: 'object',
                      properties: {
                        action: { type: 'string', enum: [...DROPPED_STOP_ACTIONS] },
                        stopId: { type: 'string' },
                        toDayId: { type: 'string', description: 'move_stop: a day the trip keeps.' },
                        position: { type: 'integer', minimum: 0, description: 'move_stop: 0-based position in that day (default: the end).' },
                      },
                      required: ['action', 'stopId'],
                    },
                  },
                },
              },
            },
          },
          bookings: {
            type: 'array',
            description: 'New bookings (no bookingId) and changed bookings (with one). It may be left out when target creates or changes a trip.',
            items: {
              type: 'object',
              properties: {
                bookingId: { type: 'string', description: 'Set only to change a saved booking of this trip.' },
                type: { type: 'string', enum: BOOKING_TYPES },
                title: { type: 'string', description: 'Hotel name, flight number, train service, or a short label.' },
                confirmationRef: { type: 'string' },
                bookingSource: { type: 'string', description: 'Who issued it, e.g. Booking.com, Trip.com, the airline.' },
                startDatetime: { type: 'string', description: 'Local wall-clock time as printed, YYYY-MM-DDTHH:MM (check-in / departure).' },
                endDatetime: { type: 'string', description: 'Local wall-clock time as printed, YYYY-MM-DDTHH:MM (check-out / arrival).' },
                origin: { type: 'string', description: 'Departure airport/station/city (flight, train, bus, ferry).' },
                destination: { type: 'string', description: 'Arrival airport/station/city, or the hotel city/address.' },
                terminalOrStation: { type: 'string' },
                originTz: { type: 'string', description: 'IANA zone, optional.' },
                destinationTz: { type: 'string', description: 'IANA zone, optional.' },
                detailsJson: DETAILS_JSON_SCHEMA,
                showInItinerary: { type: 'boolean' },
              },
            },
          },
          source: {
            type: 'object',
            description: 'Where the bookings came from. Required with a new booking; left out otherwise, it reads as manual.',
            properties: {
              kind: { type: 'string', enum: SOURCE_KINDS },
              sha256: { type: 'string', description: '64-character hex SHA-256 of the file.' },
              mediaType: { type: 'string', enum: MEDIA_TYPE_WHITELIST },
              sizeBytes: { type: 'integer', minimum: 1 },
              sourceBookingIndex: { type: 'integer', minimum: 0, description: 'Which entry of bookings the document belongs to (default 0).' },
            },
            required: ['kind'],
          },
        },
        required: ['idempotencyKey', 'target'],
      }), limitDeferringValidator),
    },
    refusingReusedKey(async (args) => {
      const scopeError = requireScope(scopes, 'trips:write');
      if (scopeError) return scopeError;

      const idempotencyKey = args?.idempotencyKey;
      const keyError = idempotencyKeyError(idempotencyKey);
      if (keyError) return keyError;

      // The lookup comes first: a retried call sees the original preview, whatever the trip holds by now.
      const digest = requestDigest({ target: args?.target, bookings: args?.bookings, source: args?.source });
      const existing = findRepeatedRequest({ tokenId, idempotencyKey, kind: 'booking', digest });
      if (existing) {
        let tripRow = null;
        try {
          if (existing.tripId) tripRow = assertTripAccess(userId, existing.tripId);
        } catch (error) {
          if (error.status === 404) return notFoundResult();
          throw error;
        }
        const preview = presentBookingDraft(existing, { tripRow, reused: true });
        return toolResult({ text: preview.summary, structuredContent: preview });
      }

      let validation;
      try {
        validation = await validateBookingDraft({
          userId, target: args?.target, bookings: args?.bookings, source: args?.source,
        });
      } catch (error) {
        if (error.code === 'not_found') return notFoundResult();
        throw error;
      }

      // D-45-8 (Plan 45): a stop left without an answer makes no draft, so the same key is free for the call that answers it.
      if (validation.droppedStops) {
        const { droppedDays, keptDays, addedDates } = validation.droppedStops;
        const summary = summarizeDroppedStops({ ...validation, tripTitle: validation.tripRow.title });
        return toolResult({
          text: summary,
          structuredContent: {
            draftId: null, target: validation.target, droppedDays, keptDays, addedDates, issues: validation.issues, applyAllowed: false, summary,
          },
        });
      }

      // Only a fully-valid draft against a real trip gets a fingerprint — a blocked
      // draft (e.g. cost_not_accepted, or the newTrip refusal) is never eligible to
      // apply anyway, and apply.js's own re-validation is what actually refuses it.
      const tripId = validation.tripRow?.id ?? null;
      const fingerprint = validation.applyAllowed && tripId
        ? computeDraftFingerprint({
          tripId, bookings: validation.bookings, changes: validation.target.changes ?? null, issues: validation.issues,
        })
        : null;

      const draft = createDraft({
        userId,
        tokenId,
        idempotencyKey,
        digest,
        target: validation.target,
        bookings: validation.bookings,
        issues: validation.issues,
        plannedEffects: validation.plannedEffects,
        source: validation.source,
        tripId,
        fingerprint,
      });
      const preview = presentBookingDraft(draft, { tripRow: validation.tripRow, reused: draft.reused });
      return toolResult({ text: preview.summary, structuredContent: preview });
    }),
  );

  // Plan 39 W2 (D-39-2): one previewed, all-or-nothing batch of stop changes. The limits in the schema
  // are MCP_RULES.limits, the same numbers the handler enforces (D-39-6).
  const limits = MCP_RULES.limits;
  server.registerTool(
    'prepare_itinerary_draft',
    {
      title: 'Preview itinerary changes',
      annotations: PREVIEWS,
      description:
        'prepare_itinerary_draft holds places to visit and the order of a day as itinerary stops; ' +
        'bookings and reservations belong in prepare_draft. ' +
        'Preview only: prepare_itinerary_draft writes nothing to the trip. It validates one batch of ' +
        'stop operations (add_stop, update_stop, move_stop, remove_stop, order_day) against the trip, ' +
        'checks the pin of every added or re-located stop by name and reports each as pinned or ' +
        'no_pin (this takes about one second per stop), and returns a draftId, a plain-language ' +
        'summary and any issues. Call apply_draft with the draftId only after the user has reviewed ' +
        'the preview and confirmed. A stop whose pin cannot be confirmed is saved with no pin. ' +
        'Coordinates in lat/lng are a hint that is re-checked by name; locationQuery names the ' +
        'single real place to pin when the title is not one place, e.g. title "Westminster Abbey, Big ' +
        'Ben & London Eye views" with locationQuery "Westminster Bridge". photoQuery is the photo search ' +
        'phrase; without it the place name and city are searched. Notes are plain text with line ' +
        `breaks and http(s) links, no markdown, at most ${limits.noteMax.toLocaleString('en-US')} characters. ` +
        'A Tube, bus or walking hop is written at the top of the note of the stop it leads to, never as ' +
        'its own stop; stop type is experience, food or explore. A stop that belongs to a booking ' +
        '(bookingLinked true in get_trip) can only be repositioned by order_day; its title, time, note, ' +
        'day and existence cannot change. order_day lists every stop the day will hold after the ' +
        'draft, once each, as existing stop ids and { "ref": "<label>" } for stops added in the same draft ' +
        '(give an added stop a ref to place it). One operation per existing stop; at most ' +
        `${limits.maxOperations} operations per draft. null means the property is absent. add_stop takes ` +
        'dayId, an optional ref, an optional 0-based position (not with an order_day for that day), and ' +
        'either stop { title, type, time, duration, note, locationQuery, lat, lng, photoQuery } or ' +
        'a placeId from search_places or a savedId from get_trip (never both) plus the stop\'s title, type, time, note and duration. ' +
        'A place\'s category is not a stop type. A saved place counts as planned when a stop\'s title is its name. update_stop ' +
        'takes stopId and fields { title, type, time, note, duration, locationQuery }; "" clears a note or ' +
        'duration, and time "flexible" removes a stop\'s time. move_stop takes stopId, toDayId and an optional position (default: end of the day). ' +
        'remove_stop takes stopId.',
      inputSchema: fromJsonSchema(withNullableOptionals({
        type: 'object',
        properties: {
          idempotencyKey: {
            type: 'string', minLength: 1, maxLength: IDEMPOTENCY_KEY_MAX,
            description: 'A client-generated key for this one request. Calling prepare_itinerary_draft again with the same key and the same input returns the original draft; the same key with other input is refused.',
          },
          tripId: { type: 'string', description: 'The trip id.' },
          operations: {
            type: 'array',
            minItems: 1,
            maxItems: limits.maxOperations,
            description: `The stop operations, at most ${limits.maxOperations}.`,
            items: {
              type: 'object',
              properties: {
                action: { type: 'string', enum: [...MCP_RULES.actions] },
                dayId: { type: 'string', description: 'add_stop and order_day: the day.' },
                ref: { type: 'string', maxLength: limits.refMax, description: 'add_stop: a label for the new stop so order_day can place it.' },
                position: { type: 'integer', minimum: 0, description: 'add_stop and move_stop: 0-based position in the day.' },
                placeId: { type: 'integer', description: 'add_stop: a placeId from search_places; the catalogue place supplies location, photo phrase and duration.' },
                savedId: { type: 'string', description: 'add_stop: a savedId from get_trip\'s saved section, in place of a placeId.' },
                stop: {
                  type: 'object',
                  description: 'add_stop: the new stop.',
                  properties: {
                    title: { type: 'string', maxLength: limits.titleMax },
                    type: { type: 'string', enum: [...MCP_RULES.stopTypes] },
                    time: { type: 'string', description: '24-hour "HH:MM"; leave it out or "flexible" for a stop with no time.' },
                    duration: { type: 'string', maxLength: limits.durationMax, description: 'Free text such as "~2h".' },
                    note: { type: 'string', maxLength: limits.noteMax, description: 'Plain text with line breaks and http(s) links; no markdown.' },
                    locationQuery: { type: 'string', maxLength: limits.locationQueryMax, description: 'The single real place to pin, when the title is not one place.' },
                    lat: { type: 'number', description: 'A hint, re-checked by name.' },
                    lng: { type: 'number', description: 'A hint, re-checked by name.' },
                    photoQuery: { type: 'string', maxLength: limits.photoQueryMax, description: 'The photo search phrase.' },
                  },
                },
                stopId: { type: 'string', description: 'update_stop, move_stop, remove_stop: the stop.' },
                fields: {
                  type: 'object',
                  description: 'update_stop: the fields to change.',
                  properties: {
                    title: { type: 'string', maxLength: limits.titleMax },
                    type: { type: 'string', enum: [...MCP_RULES.stopTypes] },
                    time: { type: 'string', description: '24-hour "HH:MM", or "flexible" to remove the stop\'s time. Leaving it out or null keeps the current time.' },
                    note: { type: 'string', maxLength: limits.noteMax, description: 'Plain text with line breaks and http(s) links; no markdown.' },
                    duration: { type: 'string', maxLength: limits.durationMax },
                    locationQuery: { type: 'string', maxLength: limits.locationQueryMax },
                  },
                },
                toDayId: { type: 'string', description: 'move_stop: the target day.' },
                order: {
                  type: 'array',
                  maxItems: limits.orderMax,
                  description: 'order_day: every stop the day will hold, once each: existing stop ids and { "ref": "<label>" } entries.',
                  items: {
                    anyOf: [
                      { type: 'string' },
                      { type: 'object', properties: { ref: { type: 'string' } }, required: ['ref'] },
                    ],
                  },
                },
              },
              required: ['action'],
            },
          },
        },
        required: ['idempotencyKey', 'tripId', 'operations'],
      }), limitDeferringValidator),
    },
    async (args, ctx) => {
      const scopeError = requireScope(scopes, 'trips:write');
      if (scopeError) return scopeError;

      const idempotencyKey = args?.idempotencyKey;
      const keyError = idempotencyKeyError(idempotencyKey);
      if (keyError) return keyError;

      let preview;
      try {
        preview = await prepareItineraryDraft({
          userId,
          tokenId,
          idempotencyKey,
          tripId: args?.tripId,
          operations: args?.operations,
          signal: ctx?.mcpReq?.signal,
          report: progressReporter(ctx, 'trippy.prepare'),
        });
      } catch (error) {
        if (error.code === 'not_found') return notFoundResult();
        if (PREPARE_ITINERARY_ERROR_CODES.has(error.code)) return errorResult(error.message, { error: error.code });
        throw error;
      }

      return toolResult({ text: preview.summary, structuredContent: preview });
    },
  );

  server.registerTool(
    'apply_draft',
    {
      title: 'Apply a prepared draft',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      description:
        'Applies a draft created by prepare_draft, prepare_delete or prepare_itinerary_draft. ' +
        'A booking draft writes its new and changed bookings (each with its itinerary stop, when applicable) and its new or changed trip; a delete draft ' +
        'deletes the booking; an itinerary draft applies its whole batch of stop changes in one ' +
        'all-or-nothing step. Only call this after the user has seen the preview and explicitly ' +
        'confirmed. Calling apply_draft again on an already-applied draft is safe and returns the ' +
        'same result rather than writing twice. A draft is refused as stale when what it covers changed ' +
        'after it was prepared.',
      inputSchema: fromJsonSchema(withNullableOptionals({
        type: 'object',
        properties: { draftId: { type: 'string' } },
        required: ['draftId'],
      })),
    },
    async (args, ctx) => {
      const scopeError = requireScope(scopes, 'trips:write');
      if (scopeError) return scopeError;

      const draftId = args?.draftId;
      const mcpReq = ctx?.mcpReq;
      const report = progressReporter(ctx, 'trippy.apply');

      let result;
      try {
        result = await applyDraft({ userId, draftId, signal: mcpReq?.signal, report });
      } catch (error) {
        return applyErrorResult(error, () => getDraftForUser(userId, draftId)?.bookings);
      }

      const draft = getDraftForUser(userId, draftId);
      const tripUrl = `${appUrl}/trips/${result.tripId}`;

      if (result.kind === 'itinerary') {
        return toolResult({
          text: describeApplied(result, draft),
          structuredContent: { ...result, tripUrl, planUrl: `${tripUrl}/plan` },
        });
      }

      // A delete-kind result carries `deleted`/`unlinked`, never `bookings` — branch on
      // that shape rather than draft.kind, since get_apply_status's stored result_json
      // for an already-applied draft carries the same distinction.
      if (result.deleted) {
        return toolResult({ text: describeApplied(result, draft), structuredContent: { ...result, tripUrl } });
      }

      // D-40-4: documentCount is read live, so a document uploaded since the apply is counted.
      const bookings = result.bookings.map((booking) => ({
        ...booking, documentCount: countBookingDocuments(booking.bookingId), url: `${tripUrl}/logistics`,
      }));
      const sourceDocument = presentSourceDocument(result.sourceDocument, publicUrl);

      return toolResult({
        text: describeApplied(result, draft, sourceDocument),
        structuredContent: { ...result, tripUrl, bookings, sourceDocument },
      });
    },
  );

  server.registerTool(
    'get_apply_status',
    {
      title: 'Check a draft or apply status',
      annotations: READS,
      description:
        'Looks up a draft by draftId or idempotencyKey and reports whether it is still ' +
        'pending, was applied, or failed (expired/stale/invalid/rejected). Use this to recover ' +
        'the result of an apply_draft call whose response was lost (e.g. a dropped connection).',
      inputSchema: fromJsonSchema(withNullableOptionals({
        type: 'object',
        properties: {
          draftId: { type: 'string' },
          idempotencyKey: { type: 'string' },
        },
      })),
    },
    async (args) => {
      const scopeError = requireScope(scopes, 'trips:read');
      if (scopeError) return scopeError;

      const draftId = args?.draftId;
      const idempotencyKey = args?.idempotencyKey;
      if ((draftId && idempotencyKey) || (!draftId && !idempotencyKey)) {
        return errorResult('Pass exactly one of draftId or idempotencyKey.', {
          error: 'missing_required_field', field: 'draftId|idempotencyKey',
        });
      }

      const draft = draftId
        ? getDraftForUser(userId, draftId)
        : findDraftByIdempotencyKey(tokenId, idempotencyKey);
      if (!draft) return draftNotFoundResult();

      if (draft.status === 'pending') {
        return toolResult({
          text: `This draft has not been applied. It can be applied for another ${describeTimeLeft(draft.expiresAt)}.`,
          structuredContent: { draftStatus: 'pending', draftId: draft.id, expiresAt: draft.expiresAt },
        });
      }

      // Same shape as apply_draft's output (URLs included) so a client recovering
      // from a dropped apply response can act on either identically. A delete-kind
      // result has no `bookings` array to attach a logistics URL to — guard on its
      // presence rather than draft.kind, matching apply_draft's own branch.
      // A draft that created its trip knows the trip's id only from its result.
      const tripId = draft.result?.tripId ?? draft.tripId;
      const tripUrl = tripId ? `${appUrl}/trips/${tripId}` : undefined;
      let result = {};
      if (draft.result?.bookings) {
        const isBookingDraft = draft.kind === 'booking';
        result = {
          ...draft.result,
          bookings: draft.result.bookings.map((booking) => ({
            ...booking,
            // D-40-4: documentCount is read live, for a booking draft's bookings only.
            ...(isBookingDraft ? { documentCount: countBookingDocuments(booking.bookingId) } : {}),
            url: `${tripUrl}/logistics`,
          })),
          sourceDocument: presentSourceDocument(draft.result.sourceDocument, publicUrl),
        };
      } else if (draft.result) {
        result = { ...draft.result };
      }
      const itineraryPart = draft.kind === 'itinerary'
        ? { kind: 'itinerary', ...(draft.status === 'applied' && tripUrl ? { planUrl: `${tripUrl}/plan` } : {}) }
        : {};
      return toolResult({
        text: draft.status === 'applied'
          ? describeApplied({ ...draft.result, status: 'already_applied' }, draft, result.sourceDocument)
          : describeClosedDraft(draft),
        structuredContent: {
          draftStatus: draft.status,
          draftId: draft.id,
          tripId,
          ...(tripUrl ? { tripUrl } : {}),
          ...itineraryPart,
          ...result,
        },
      });
    },
  );

  server.registerTool(
    'request_upload_ticket',
    {
      title: 'Request an upload ticket',
      annotations: { readOnlyHint: false, destructiveHint: false },
      description:
        'Issues a one-time upload ticket for a booking the user can access. The HOST — not ' +
        'this tool — must then PUT the file bytes directly to the returned uploadUrl with ' +
        '`curl -T <file> -H "Content-Type: <mediaType>" <uploadUrl>`: no bearer token on that ' +
        'request, the ticket id in the URL is the credential. The ticket expires after 15 ' +
        'minutes; mediaType, sizeBytes, and sha256 must match the actual file exactly, or the ' +
        'upload is refused. Uploading the same bytes twice is safe and returns the same ' +
        'attachment rather than a duplicate.',
      inputSchema: fromJsonSchema(withNullableOptionals({
        type: 'object',
        properties: {
          bookingId: { type: 'string' },
          mediaType: { type: 'string', enum: MEDIA_TYPE_WHITELIST },
          sizeBytes: { type: 'integer', minimum: 1, description: 'Exact file size in bytes.' },
          sha256: { type: 'string', description: '64-character hex SHA-256 of the file bytes.' },
        },
        required: ['bookingId', 'mediaType', 'sizeBytes', 'sha256'],
      })),
    },
    async (args) => {
      const scopeError = requireScope(scopes, 'documents:write');
      if (scopeError) return scopeError;

      let ticket;
      try {
        ticket = issueUploadTicket({
          userId, tokenId, bookingId: args?.bookingId, mediaType: args?.mediaType,
          sizeBytes: args?.sizeBytes, sha256: args?.sha256,
        });
      } catch (error) {
        if (error.code === 'not_found') return bookingNotFoundResult();
        if (error.code) return errorResult(error.message, { error: error.code });
        throw error;
      }

      const uploadUrl = uploadUrlFor(publicUrl, ticket.id);
      return toolResult({
        text: `Upload with: curl -T <file> -H "Content-Type: ${ticket.mediaType}" ${uploadUrl} (expires in ${plural(TICKET_TTL_MS / 60_000, 'minute')}).`,
        structuredContent: {
          ticket: { uploadUrl, expiresAt: ticket.expiresAt, maxBytes: ticket.maxBytes },
        },
      });
    },
  );

  server.registerTool(
    'prepare_delete',
    {
      title: 'Preview deleting bookings',
      annotations: PREVIEWS,
      description:
        'Preview only — prepare_delete never deletes anything, and this pair is the only way ' +
        'to delete a booking over MCP. Nothing is destroyed over MCP except through a preview the ' +
        'user confirms with apply_draft; prepare_itinerary_draft follows the same rule for stops. ' +
        `Name one booking in bookingId, or several bookings of one trip in bookingIds (at most ${MAX_DELETE_BOOKINGS}): ` +
        'the preview lists each one and apply_draft deletes them all in one step, or none. ' +
        'Shows exactly what disappears: each booking, its ' +
        'itinerary stop (if any), and any linked costs. Linked costs are KEPT and unlinked ' +
        'from the booking by default, exactly like the app\'s own delete review — pass their ' +
        'ids in deleteExpenseIds to delete them too. Call apply_draft with the returned ' +
        'draftId only after the user has reviewed this preview and explicitly confirmed.',
      inputSchema: fromJsonSchema(withNullableOptionals({
        type: 'object',
        properties: {
          idempotencyKey: {
            type: 'string', minLength: 1, maxLength: IDEMPOTENCY_KEY_MAX,
            description: 'A client-generated key for this one request. Calling prepare_delete again with the same key and the same input returns the original draft; the same key with other input is refused.',
          },
          bookingId: { type: 'string', description: 'One booking to delete. Send this or bookingIds, not both.' },
          bookingIds: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_DELETE_BOOKINGS,
            items: { type: 'string' },
            description: `Several bookings of one trip to delete in one draft, at most ${MAX_DELETE_BOOKINGS}. Send this or bookingId, not both.`,
          },
          deleteExpenseIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'Linked expense ids to delete along with the bookings; each must be linked to one of the named bookings. Omitted or empty keeps every linked cost, unlinked from its booking.',
          },
        },
        required: ['idempotencyKey'],
      }), limitDeferringValidator),
    },
    refusingReusedKey(async (args) => {
      const scopeError = requireScope(scopes, 'trips:write');
      if (scopeError) return scopeError;

      const idempotencyKey = args?.idempotencyKey;
      const keyError = idempotencyKeyError(idempotencyKey);
      if (keyError) return keyError;

      const digest = requestDigest({ bookingId: args?.bookingId, bookingIds: args?.bookingIds, deleteExpenseIds: args?.deleteExpenseIds });
      const existing = findRepeatedRequest({ tokenId, idempotencyKey, kind: 'delete', digest });
      if (existing) {
        try {
          assertTripAccess(userId, existing.tripId);
        } catch (error) {
          if (error.status === 404) return bookingNotFoundResult();
          throw error;
        }
        const preview = presentDeleteDraft({ ...existing, reused: true });
        return toolResult({ text: preview.summary, structuredContent: preview });
      }

      let validation;
      try {
        const bookingIds = resolveBookingIds({ bookingId: args?.bookingId, bookingIds: args?.bookingIds });
        validation = validateDelete({ userId, bookingIds, deleteExpenseIds: args?.deleteExpenseIds });
      } catch (error) {
        if (error.code === 'not_found') return bookingNotFoundResult();
        if (error.code === 'invalid_argument') {
          return errorResult(error.message, { error: error.code, field: error.field });
        }
        throw error;
      }

      const fingerprint = validation.applyAllowed ? computeDeleteFingerprint(validation.bookings) : null;
      const tripId = validation.tripId;
      const bookingUrl = `${appUrl}/trips/${tripId}/logistics`;
      // The preview's per-booking entries: what each booking is and exactly what goes with it.
      const previewBookings = validation.bookings.map((entry) => ({
        id: entry.booking.id,
        type: entry.booking.type,
        title: entry.booking.title,
        confirmationRef: entry.booking.confirmationRef,
        startDatetime: entry.booking.startDatetime,
        url: bookingUrl,
        linkedStops: entry.linkedStops,
        linkedExpenses: entry.linkedExpenses,
        documents: entry.documents,
      }));

      const draft = createDraft({
        userId,
        tokenId,
        idempotencyKey,
        digest,
        kind: 'delete',
        target: { tripId, bookingIds: validation.bookings.map((entry) => entry.booking.id), deleteExpenseIds: validation.deleteExpenseIds },
        bookings: validation.bookings.map((entry) => entry.booking),
        issues: validation.issues,
        plannedEffects: { bookings: previewBookings, openRepaymentsAggregate: validation.openRepaymentsAggregate, summary: summarizeDelete(validation) },
        source: { kind: 'manual' },
        tripId,
        fingerprint,
      });

      const preview = presentDeleteDraft(draft);
      return toolResult({ text: preview.summary, structuredContent: preview });
    }),
  );
}
