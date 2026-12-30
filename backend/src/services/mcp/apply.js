// Plan 28 W2.5/W3.2/W3.4/W3.5, Plan 39 W2: applies a pending booking, delete or itinerary draft atomically
// (an itinerary draft is handed to itineraryDraft.js, which owns its own resolve-then-write split).
// Mirrors applyProposal's resolve-then-write split (services/copilotProposals.js) —
// all provider I/O happens before the transaction opens, and the transaction
// itself is DB-only so it can never observe a cancellation.
import { getDb } from '../../db/database.js';
import { resolveBookingStopData, writeBookingStop } from '../stops.js';
import { deleteBooking, formatBooking, writeBookingRow, writeBookingUpdate } from '../bookings.js';
import { MCP_RULES, resolveOperations, writeOperations } from '../itineraryOps.js';
import { buildTripScopes, createTrip, deriveDayGeo, eachDate, getTripDetail, updateTrip } from '../trips.js';
import { countryCodeFromName } from '../../utils/countries.js';
import { maxBytesForMediaType } from '../attachments.js';
import { issueUploadTicket } from './uploads.js';
import { storedBookingsAsInput, validateBookingDraft } from './validate.js';
import { changedBookingRow, readTripBooking } from './bookingChange.js';
import { daysAfter, readDayStops } from './tripChange.js';
import { validateDelete, computeDeleteFingerprint, targetBookingIds } from './prepareDelete.js';
import { getDraftForUser, markDraftStatus, computeDraftFingerprint } from './drafts.js';
import { applyItineraryDraft } from './itineraryDraft.js';

const TERMINAL_STATUSES = ['expired', 'stale', 'invalid', 'rejected'];
const STALE_REASON = 'The trip changed since this draft was prepared. Prepare the draft again.';

function stale() {
  return Object.assign(new Error(STALE_REASON), { code: 'stale', status: 409 });
}

// W3.4: issues an upload ticket for the draft's source document, if any, INSIDE the
// same write transaction as the booking insert(s) — DB-only, so it is safe to nest
// (issueUploadTicket only reads/writes rows on the same connection). A coded failure
// (attachment_limit, too_large, …) still lets the booking save — the owner boundary is
// "a booking may be saved when the document can't be transferred, and the result must
// say so" — but an uncoded failure (a real DB fault) propagates and rolls back with it.
function issueSourceDocument({ userId, tokenId, source, bookingsResult }) {
  const kind = source?.kind;
  if (kind === 'manual' || !kind) {
    return { status: 'not_requested' };
  }
  if (kind === 'email_text') {
    // Text is recorded on the draft only (kind + sha256, never the body) — there is
    // nothing to transfer over MCP for this source kind.
    return { status: 'unsupported' };
  }
  if (kind !== 'screenshot' && kind !== 'pdf') {
    return { status: 'unsupported' };
  }
  if (!source.sha256) {
    return { status: 'unsupported', reason: 'sha256_required' };
  }
  if (bookingsResult.length === 0) {
    return { status: 'unsupported', reason: 'no_booking' };
  }

  const targetIndex = source.sourceBookingIndex ?? 0;
  const bookingId = bookingsResult[targetIndex]?.bookingId;
  const mediaType = source.mediaType ?? (kind === 'pdf' ? 'application/pdf' : 'image/png');

  try {
    const ticket = issueUploadTicket({
      userId,
      tokenId,
      bookingId,
      mediaType,
      sizeBytes: source.sizeBytes ?? maxBytesForMediaType(mediaType),
      sha256: source.sha256,
    });
    return {
      status: 'pending_upload',
      ticket: {
        id: ticket.id,
        bookingIndex: targetIndex,
        expiresAt: ticket.expiresAt,
        maxBytes: ticket.maxBytes,
        requiredSha256: ticket.requiredSha256,
      },
    };
  } catch (error) {
    if (error.code) {
      return { status: 'failed', reason: error.code };
    }
    throw error;
  }
}

// owner decision 2026-12-22 (arrival pins): a new trip's days are derived from the draft's own bookings before any of it is written.
// Seeded and scoped as createTrip seeds them, so each booking is searched in the city its day will have.
function provisionalDays(newTrip, bookings) {
  const [seed] = newTrip.destinations;
  const seedCountry = seed.countryCode ? (countryCodeFromName(seed.countryCode) ?? seed.countryCode) : null;
  const dates = eachDate(newTrip.startDate, newTrip.endDate);
  const scopes = buildTripScopes(
    dates.map(() => ({ city: seed.city })),
    newTrip.destinations.map((destination) => ({ label: destination.city })),
  );
  const drafted = bookings.map((booking, index) => ({ ...booking, id: String(index) }));

  const days = new Map();
  let geo = null;
  for (const date of dates) {
    geo = deriveDayGeo({ date, city: seed.city, cityCountry: seedCountry }, drafted, geo, scopes);
    days.set(date, { id: null, trip_id: null, date, city: geo.city, city_country: geo.countryCode });
  }
  return days;
}

// The trip's dates while its old and new ranges overlap: days are added before anything moves to them, and dropped
// only once nothing is left on them.
function widenedDates(tripRow, range) {
  return {
    startDate: range.startDate < tripRow.start_date ? range.startDate : tripRow.start_date,
    endDate: range.endDate > tripRow.end_date ? range.endDate : tripRow.end_date,
  };
}

// D-45-2 (Plan 45): the days a trip edit adds, as they will be once written, so a booking landing on one is searched in that
// day's city. updateTrip itself makes them, inside a transaction that always rolls back.
function addedDays({ userId, tripRow, range, pendingBookings }) {
  const rollback = new Error('preview only');
  const days = new Map();
  try {
    getDb().transaction(() => {
      updateTrip(userId, tripRow.id, widenedDates(tripRow, range), { prewarmDiscovery: false });
      for (const day of getTripDetail(tripRow.id, userId, { pendingBookings }).days) {
        if (day.date >= tripRow.start_date && day.date <= tripRow.end_date) continue;
        days.set(day.date, { id: null, trip_id: tripRow.id, date: day.date, city: day.resolvedCity, city_country: day.resolvedCountry });
      }
      throw rollback;
    })();
  } catch (error) {
    if (error !== rollback) throw error;
  }
  return days;
}

export async function applyDraft({ userId, draftId, report = async () => {}, signal }) {
  const draft = getDraftForUser(userId, draftId);
  if (!draft) {
    throw Object.assign(new Error('Draft not found'), { code: 'not_found', status: 404 });
  }

  if (draft.status === 'applied') {
    // draft.result carries its own stored `status: 'applied'` — spread first so
    // the `already_applied` override below always wins.
    return { ...draft.result, status: 'already_applied' };
  }
  if (TERMINAL_STATUSES.includes(draft.status)) {
    throw Object.assign(
      new Error(`This draft is ${draft.status}. Prepare the draft again.`),
      { code: draft.status, status: 409 },
    );
  }

  if (draft.kind === 'delete') {
    return applyDeleteDraft({ userId, draft });
  }

  // D-39-1: an itinerary draft is the other path that destroys data, and only after a preview.
  if (draft.kind === 'itinerary') {
    return applyItineraryDraft({ userId, draft, report, signal });
  }

  // Re-validate against the CURRENT trip state (a day range or a booking may have
  // changed since prepare). A stored new booking is already normalized, so a blocker that
  // lived only on the raw input (cost_not_accepted) cannot resurface from this pass —
  // the blockers stored at prepare time are carried forward and refused alongside
  // anything the live re-check finds.
  const revalidation = await validateBookingDraft({
    userId, target: draft.target, bookings: storedBookingsAsInput(draft.bookings), source: draft.source,
  });
  const tripId = draft.tripId;
  const changes = draft.target?.changes ?? null;
  // D-28-5/W3.1: a newTrip draft has no trip yet, so its stored bookingFingerprint is
  // NULL by design — there is nothing for it to have gone stale against.
  const isStale = () => !revalidation.newTrip
    && computeDraftFingerprint({ tripId, bookings: draft.bookings, changes, issues: draft.issues }) !== draft.bookingFingerprint;

  const storedBlockers = draft.issues.filter((issue) => issue.severity === 'blocker');
  // D-45-8 (Plan 45): what changed since the preview is answered first, as stale. A stop added to a dropped day would otherwise
  // read as a fault in the draft the user approved.
  if (storedBlockers.length === 0 && isStale()) {
    markDraftStatus(draftId, 'stale', STALE_REASON);
    throw stale();
  }
  const blockers = [...storedBlockers, ...revalidation.issues.filter((issue) => issue.severity === 'blocker')];
  if (blockers.length > 0) {
    markDraftStatus(draftId, 'invalid', blockers[0].message);
    throw Object.assign(
      new Error('This draft has a blocking issue and cannot be applied.'),
      { code: 'apply_refused', status: 422, issues: blockers },
    );
  }

  const normalizedBookings = revalidation.bookings;
  const total = normalizedBookings.length;

  // Resolve phase — all provider I/O (Nominatim/Google/Unsplash, via
  // resolveBookingStopData) happens here, before any write. The very first
  // report() call below is what upgrades an SSE-capable transport before any
  // slow provider call, keeping Cloudflare's keep-alive flowing (F-28-14(b)).
  await report({
    progress: 0,
    total,
    message: total === 0 ? 'Applying the trip\'s changes…' : `Resolving ${total} booking${total === 1 ? '' : 's'}…`,
  });

  // Test seam for the Plan 28 W2 Cloudflare timing gate (F-28-14(b)): holds the
  // resolve phase open so a ≥ 120 s apply can be driven through the public host
  // without a destination that genuinely takes that long. Inert unless the env
  // var is set; never set it in a normal .env. Read per call, not at import.
  const resolveDelayMs = Number(process.env.MCP_APPLY_RESOLVE_DELAY_MS) || 0;
  if (resolveDelayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, resolveDelayMs));
  }

  // W3.1: for a newTrip target the real days don't exist yet (createTrip runs inside
  // the write transaction below, F-28-12/D-28-3) — a provisional day for the booking's
  // date, when it falls in the client-supplied range, stands in during the resolve
  // phase. `newTrip` is undefined for an existing-trip target, which makes
  // resolveBookingStopData fall back to its normal DB day lookup.
  const newTrip = revalidation.newTrip;
  const newTripDays = newTrip ? provisionalDays(newTrip, normalizedBookings) : null;

  // D-45-1 (Plan 45): a changed booking is resolved from the row it will hold, under its own id, so its stop is found and kept.
  const changedRows = normalizedBookings.map((entry) => (entry.bookingId
    ? changedBookingRow(readTripBooking(tripId, entry.bookingId), entry.sent)
    : null));
  const pendingBookings = normalizedBookings.map((entry, index) => (changedRows[index] ? formatBooking(changedRows[index]) : entry));

  const { tripRow } = revalidation;
  const range = tripRow && changes
    ? { startDate: changes.startDate ?? tripRow.start_date, endDate: changes.endDate ?? tripRow.end_date }
    : null;
  const tripDays = range ? daysAfter(tripRow, range) : null;
  const newDays = tripDays?.added.length && total > 0 ? addedDays({ userId, tripRow, range, pendingBookings }) : new Map();
  const droppedDates = new Set(tripDays?.dropped.map((day) => day.date) ?? []);
  const resolvedOperations = changes?.stops?.length
    ? await resolveOperations({ userId, tripId, operations: changes.stops, rules: MCP_RULES, signal })
    : null;

  const resolvedStops = [];
  const claimedPhotoIds = []; // photos picked earlier in this batch; its stops are not written yet
  for (let i = 0; i < total; i += 1) {
    if (signal?.aborted) {
      throw Object.assign(new Error('Apply cancelled by the client before any write'), { code: 'cancelled', status: 499 });
    }
    const normalized = normalizedBookings[i];
    // A provisional, not-yet-inserted row: resolveBookingStopData only reads from
    // it, and its existing-stop lookup by booking_id = null finds nothing — correct
    // for a booking that does not exist yet.
    const provisionalRow = changedRows[i] ?? {
      id: null,
      trip_id: tripId,
      type: normalized.type,
      title: normalized.title,
      confirmation_ref: normalized.confirmationRef,
      booking_source: normalized.bookingSource,
      start_datetime: normalized.startDatetime,
      end_datetime: normalized.endDatetime,
      origin: normalized.origin,
      destination: normalized.destination,
      terminal_or_station: normalized.terminalOrStation,
      details_json: JSON.stringify(normalized.detailsJson || {}),
      show_in_itinerary: normalized.showInItinerary ? 1 : 0,
      origin_tz: normalized.originTz,
      destination_tz: normalized.destinationTz,
    };

    // D-39-4: the MCP path never calls Anthropic (Plan 28 cost boundary), so a booking stop gets no photo descriptor.
    // owner decision 2026-12-22 (arrival pins): none of the draft is written yet, so each search sees all of it.
    let resolveOptions = { actor: userId, photoDescriptor: false, claimedPhotoIds, pendingBookings };
    const startDate = normalized.startDatetime ? normalized.startDatetime.slice(0, 10) : null;
    if (droppedDates.has(startDate)) resolveOptions.day = null;
    else if (newDays.has(startDate)) resolveOptions.day = newDays.get(startDate);
    if (newTrip) {
      resolveOptions = {
        actor: userId,
        photoDescriptor: false,
        claimedPhotoIds,
        day: newTripDays.get(startDate) ?? null,
      };
    }

    resolvedStops.push(await resolveBookingStopData(provisionalRow, resolveOptions));
    await report({ progress: i + 1, total, message: `Resolved booking ${i + 1} of ${total}.` });
  }

  const appliedAt = new Date().toISOString();

  // D-28-3: all-or-nothing — the trip (new or edited), every booking insert or change, its stop
  // write, the source-document ticket, and the draft's applied flip commit in one
  // transaction. createTrip's own db.transaction() nests as a savepoint under this
  // one (F-28-12/D-28-3), so a failure anywhere — including a booking's resolved stop
  // write — rolls the trip back too, never leaving an empty shell trip behind. Any
  // throw above this point leaves the draft `pending` untouched; this transaction is
  // DB-only and milliseconds long, so it never checks the abort signal (Plan 11 D4's
  // same reasoning for applyProposal's write phase).
  const applyTxn = getDb().transaction(() => {
    // Checked again here, so an edit made in the app during the resolve phase is never overwritten.
    if (isStale()) throw stale();
    let effectiveTripId = tripId;
    if (newTrip) {
      const created = createTrip(userId, {
        title: newTrip.title,
        startDate: newTrip.startDate,
        endDate: newTrip.endDate,
        destinations: newTrip.destinations,
      }, { prewarmDiscovery: false }); // see createTrip: no Anthropic call on the MCP path, no kick mid-transaction
      effectiveTripId = created.trip.id;
    }

    // D-45-8 (Plan 45): dates that open come first, then the stops, then the bookings, and the dates that close come last, when
    // updateTrip's own refusal to drop a day that holds a stop has nothing left to refuse.
    if (tripDays?.added.length) updateTrip(userId, tripId, widenedDates(tripRow, range), { prewarmDiscovery: false });
    const writtenStops = resolvedOperations ? writeOperations(getDb(), userId, resolvedOperations) : null;

    const bookingsResult = [];
    for (let i = 0; i < total; i += 1) {
      const normalized = normalizedBookings[i];
      const row = normalized.bookingId
        ? writeBookingUpdate(changedBookingRow(readTripBooking(tripId, normalized.bookingId), normalized.sent))
        : writeBookingRow(effectiveTripId, normalized);
      const resolved = resolvedStops[i];

      let stopId = null;
      let stopReason;
      if (resolved.ok) {
        // The resolve phase carried id: null (and, for a newTrip, day: null too); the
        // real booking and day rows now exist, so this is the one point where the
        // resolved object is wired to both before writeBookingStop reads them.
        resolved.booking = row;
        const realDay = getDb().prepare('SELECT * FROM days WHERE trip_id = ? AND date = ?')
          .get(effectiveTripId, resolved.inferred.date);
        resolved.day = realDay;
        const stop = writeBookingStop(resolved);
        stopId = stop ? stop.id : null;
      } else {
        stopReason = resolved.reason;
      }

      bookingsResult.push({
        bookingIndex: i,
        bookingId: row.id,
        stopId,
        ...(stopReason ? { stopReason } : {}),
        ...(normalized.bookingId ? { changed: true } : {}),
      });
    }

    if (changes) {
      // Sync handles the one stop it finds for a booking. An adopted stop it only unlinked, or a second stop of the
      // same booking, was answered with that booking in the preview and goes with it (removeStopFromPlan's rule).
      const answered = new Set(revalidation.plannedEffects.flatMap((effect) => effect.trip?.droppedDays ?? [])
        .flatMap((day) => day.stops).filter((stop) => stop.bookingLinked).map((stop) => stop.stopId));
      for (const day of tripDays.dropped) {
        for (const stop of readDayStops(day.id)) {
          if (answered.has(stop.id)) getDb().prepare('DELETE FROM stops WHERE id = ?').run(stop.id);
        }
      }
      const { stops: _stops, ...fields } = changes;
      updateTrip(userId, tripId, fields, { prewarmDiscovery: false });
    }

    const sourceDocument = issueSourceDocument({
      userId, tokenId: draft.tokenId, source: draft.source, bookingsResult,
    });

    const result = {
      status: 'applied',
      tripId: effectiveTripId,
      createdTrip: Boolean(newTrip),
      bookings: bookingsResult,
      sourceDocument,
      ...(changes ? {
        trip: {
          changed: revalidation.plannedEffects.find((effect) => effect.trip)?.trip.changes ?? [],
          addedDates: tripDays.added,
          droppedDates: [...droppedDates],
          movedStopIds: writtenStops?.movedStopIds ?? [],
          removedStopIds: writtenStops?.removedStopIds ?? [],
        },
      } : {}),
    };
    markDraftStatus(draftId, 'applied', null, { resultJson: JSON.stringify(result), appliedAt });
    return result;
  });

  try {
    return applyTxn();
  } catch (error) {
    // Rolled back by now, so the status flip happens outside the transaction. Any other failure leaves it pending.
    if (error.code === 'stale') markDraftStatus(draftId, 'stale', STALE_REASON);
    throw error;
  }
}

// W3.5 (D-28-8/I-28-2): re-preview + fingerprint check, then exactly
// deleteBooking(userId, bookingId, { deleteExpenseIds }) inside one transaction — the
// same all-or-nothing unit D-28-3 uses for a booking draft, just with a single
// destructive call instead of N inserts.
// D-39-19: the draft names one or more bookings; all go in the one transaction, or none do.
function applyDeleteDraft({ userId, draft }) {
  const { deleteExpenseIds } = draft.target;

  let validation;
  try {
    validation = validateDelete({ userId, bookingIds: targetBookingIds(draft.target), deleteExpenseIds });
  } catch (error) {
    // Booking access revoked or the booking deleted elsewhere between prepare and
    // apply — the draft is marked invalid (never leak existence any further than
    // the not_found error code itself already does).
    if (error.code === 'not_found') markDraftStatus(draft.id, 'invalid', 'Booking not found.');
    throw error;
  }

  const blockers = validation.issues.filter((issue) => issue.severity === 'blocker');
  if (blockers.length > 0) {
    markDraftStatus(draft.id, 'invalid', blockers[0].message);
    throw Object.assign(
      new Error('This draft has a blocking issue and cannot be applied.'),
      { code: 'apply_refused', status: 422, issues: blockers },
    );
  }

  // A draft prepared before D-39-19 was fingerprinted over the whole trip's bookings; it never matches
  // this per-booking fingerprint and so reads as stale, which is the clean answer (it expires in 30 minutes).
  const currentFingerprint = computeDeleteFingerprint(validation.bookings);
  if (currentFingerprint !== draft.bookingFingerprint) {
    const reason = 'The booking or its linked costs changed since this draft was prepared. Prepare the draft again.';
    markDraftStatus(draft.id, 'stale', reason);
    throw Object.assign(new Error(reason), { code: 'stale', status: 409 });
  }

  const appliedAt = new Date().toISOString();
  const tripId = validation.tripId;
  // Per booking, exactly what deleteBooking removes and unlinks; `deleted` and `unlinked` are the
  // flat totals, and for a one-booking draft they read as they always have.
  const perBooking = validation.bookings.map((entry) => {
    const deletedStopIds = entry.requiredStopIds;
    return {
      bookingId: entry.booking.id,
      deletedStopIds,
      unlinkedStopIds: entry.linkedStopIds.filter((id) => !deletedStopIds.includes(id)),
      deletedExpenseIds: entry.linkedExpenses.filter((e) => e.effect === 'willDelete').map((e) => e.id),
      unlinkedExpenseIds: entry.linkedExpenses.filter((e) => e.effect === 'willUnlink').map((e) => e.id),
    };
  });

  const applyTxn = getDb().transaction(() => {
    for (const item of perBooking) {
      deleteBooking(userId, item.bookingId, { deleteExpenseIds: item.deletedExpenseIds });
    }

    const result = {
      status: 'applied',
      tripId,
      deleted: {
        bookingId: perBooking[0].bookingId,
        bookingIds: perBooking.map((item) => item.bookingId),
        stopId: perBooking[0].deletedStopIds[0] ?? null,
        stopIds: perBooking.flatMap((item) => item.deletedStopIds),
        expenseIds: perBooking.flatMap((item) => item.deletedExpenseIds),
      },
      unlinked: {
        stopIds: perBooking.flatMap((item) => item.unlinkedStopIds),
        expenseIds: perBooking.flatMap((item) => item.unlinkedExpenseIds),
      },
      bookings: perBooking,
    };
    markDraftStatus(draft.id, 'applied', null, { resultJson: JSON.stringify(result), appliedAt });
    return result;
  });

  return applyTxn();
}
