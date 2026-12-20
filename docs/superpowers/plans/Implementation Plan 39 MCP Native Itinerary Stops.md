# Implementation Plan 39 — MCP Native Itinerary Stops

**Status:** 2026-12-21 — **O-39-5 and O-39-7 FIXED and LIVE 2026-12-21 at `5461a03`** (no migration; pre-deploy backup `~/backups/trippy-2026-12-20-163716.db`, server clock; clean start, health ok, public host 200, both fixes present in the running app, integrity ok; not exercised in the signed-in production app by the agent). Nothing in Plan 39 is open. `get_trip` returns the trip's destinations. D-39-20 (owner ruling): Remove on a booking's stop turns off that booking's Show in itinerary, through the same path as the Logistics checkbox, and ticking it again restores the stop; the user-facing stop routes refuse edits of a booking's stop other than reorder, photo and pin; its note is read-only on the card. Browser-checked locally at 375px: remove, booking kept with the setting off, re-tick restores. Known cost: a restored stop is a new stop, so a hand-picked photo is not kept. **PLAN 39 CLOSED. Follow-up fixes LIVE 2026-12-21 at `eb883c3`** (no migration; pre-deploy backup `~/backups/trippy-2026-12-20-160833.db`, server clock): the Plan-card photo picker has a search field, so a stop with a wrong stored photo query can be given a relevant photo; stops resolved in one batch (MCP itinerary draft, co-pilot proposal, MCP booking apply) no longer share a photo; `prepare_delete` names the field that was wrong. Clean start, health ok, public host 200, both fixes present in the running app, integrity ok. The picker was exercised locally at 375px; **the owner's phone check of the picker in production is open.** Open and unowned: O-39-5, O-39-7. **PLAN 39 ACCEPTED IN PRODUCTION 2026-12-21 (owner's London run, read back from production by the agent).** One `prepare_delete` draft removed the six remaining sightseeing bookings with one approval; one `prepare_itinerary_draft` added 12 native stops to 24 January with one approval (preview 9.7 s, apply 4.4 s). Read-only check afterwards: the trip holds 4 flights and 1 hotel, each with its confirmation reference, and no `other` booking; no orphaned stop; the day has 14 stops in unique order (EK007, 12 native, the hotel); all 12 native stops are pinned and have a photo; none is a transit stop, and Tube directions sit in stop notes; notes run 106 to 547 characters, five with line breaks and three with links; no model call and no Discovery generation in the log for the run; integrity check ok. Observed, not fixed: Tower of London and Tower Bridge received the same photo; `bookingId: ""` is refused with a message that names `bookingIds`; O-39-5 and O-39-7 stay open. **DEPLOY B LIVE 2026-12-21 at `de6ef3f`** (W4; no migration). Pre-deploy backup `~/backups/trippy-2026-12-20-153415.db` (server clock). Clean start, `/api/health` ok, `/mcp` 401 without a token, public host 200, the new delete code is in the container, integrity check ok. The London trip holds 4 flights, 1 hotel and 6 `other` bookings. **Not verified in production by the agent: the tool through a real client; the owner's London run (delete the six in one draft, then add the new day as stops) is the acceptance run and is open.** **W4 COMPLETE on `main` (2026-12-21; not pushed, not deployed; no migration).** Built after the owner's London run on production hit a defect: seven single-booking delete drafts were prepared, the first applied, and the other six returned `stale`, because a delete draft's fingerprint covered every booking on the trip. A delete draft's fingerprint now covers only its own bookings, their linked stops, linked expenses and documents; `prepare_delete` takes up to 25 bookings of one trip in one draft (D-39-19); the preview names each booking's documents; the D-39-14 note is in. Backend 1,611 tests green. MCP Inspector 2.6.0 against a local server on a dev-database copy: one draft deleted a flight with a document, a hotel and a train (preview wrote nothing; apply removed 3 bookings, 3 stops and the document; replay `already_applied`); two independent single drafts on one trip both applied; a booking edited between preview and apply returned `stale` and deleted nothing; a bare `other` booking previewed with the note and one with a confirmation reference did not. A delete draft pending at deploy time returns `stale` once and is prepared again. Production still holds six of the seven London entries (one was deleted in the run); **Deploy B and the owner's London run are next.** **DEPLOY A LIVE 2026-12-21 at `7f3a7ee`** (W1, W2, W3, W3b, the native-transit fix, migration 041). Pre-deploy backup `~/backups/trippy-2026-12-20-150355.db` (server clock). Clean start; `Migration applied: 041_mcp_itinerary_drafts.js`; `/api/health` ok with MCP enabled; the 5 existing `mcp_drafts` rows are present with the same kind and status counts as before; `operations_json` exists and `kind` accepts `itinerary`; integrity check ok, 0 foreign-key violations; `/mcp` answers 401 without a token; the public host answers 200. **Not verified in production by the agent: the signed-in app and the MCP tool list; the owner's production pass is open.** **W4 is re-scoped by the owner (2026-12-21):** the owner removes the seven London entries and has an assistant add the new day, which is the acceptance run; `retire_booking` is not built, since production holds no other `other` booking (read 2026-12-21: 7, all on the London trip); what remains of W4 is D-39-14, the note that keeps sightseeing out of bookings, **plus D-39-19, several bookings in one delete draft (owner ruling 2026-12-21, from the London run); W4 is next.** **W3b COMPLETE and merged into `main` at `59cee8d` (2026-12-21; on merged `main`: backend 1,600 tests, frontend 554 tests, build clean; not pushed, not deployed; §5 W3b records what shipped).** W2 and W3 COMPLETE and merged into `main` (2026-12-21; W2 `b1b337f`, W3 `da2ee55`; not pushed, not deployed; migration 041 proven on the 2026-12-20 production backup; §5 W2 and W3 record what shipped). The owner's real-phone pass on W3 and W3b is open. **Deploy A (W1 + W2 + W3 + W3b, migration 041) is next, once `plan39-w3b` is merged; then W4.** W1 COMPLETE and merged into `main` at `a1656d2` (2026-12-21) together with the native-transit fix `25564e5`. APPROVED (owner, 2026-12-21). W0 COMPLETE (§4: all four open items answered; D-39-10's test accepts the seven London sightseeing bookings and rejects every flight and the hotel). **Q-39-7 ruled 2026-12-21 (D-39-15), with two further rulings the same day (D-39-12 revised, D-39-16); nothing is open.** Owner rulings are recorded as D-39-1 … D-39-6, D-39-12, D-39-15 and D-39-16 (§2) and in `docs/DECISIONS.md`. No code changed. Production access was read-only (two listings of the London trip, nothing written). W0's answers to O-39-2, O-39-3 and O-39-4 come from reading the code, which is unambiguous on each; nothing was run against a database copy. W1 is next.

**Origin.** The hosted MCP (Plans 28 and 29) can read trips and write bookings, and nothing else. An external assistant asked to plan a day therefore had one way to put something on the itinerary: create a booking of type `other`. The production trip "London Business Trip" (2027-01-23 → 2027-01-29) carries seven such sightseeing entries for the 24 January Citywalk. They sit in Logistics as if they were reservations, and their itinerary stops are booking-linked, so the co-pilot refuses to touch them and their notes are overwritten whenever the booking is saved.

**Scope in one sentence:** an external assistant can read the full itinerary, look up stored Discovery places, and prepare one previewed, all-or-nothing batch of stop changes (add, edit, move, remove, reorder, and retiring a sightseeing-only `other` booking), and the app shows the resulting notes readably on a phone.

**Not in scope.**
- No automatic bulk data migration of `other` bookings. Conversion is per booking, named in a preview the owner confirms (D-39-10).
- No transit stops over MCP. A Tube or bus hop is written into the note of the stop it leads to (D-39-12).
- No new token scope. `trips:read` and `trips:write` cover it (D-28-6 stands).
- No model call on the MCP path, and no Discovery generation started from it (D-39-4, D-39-13).
- No markdown renderer. Notes are plain text with line breaks and clickable links (D-39-11).
- No change to what the public share page exposes. It already returns a native stop's note; this plan only fixes its line breaks.
- The REST stop routes' missing booking-linked guard (F-39-9) is recorded, not fixed here (O-39-5).

---

## Bottom line, in plain language

**What you see today.** Ask an assistant to plan the London Citywalk and it can only file each sight as a booking. Tower Bridge appears in Logistics next to your flight. You cannot reorder it with the co-pilot, and the note you type on it is replaced the next time the booking is saved.

**What changes.** The assistant reads the day, including which stops belong to a flight or hotel. It sends one batch: "retire these 7 sightseeing bookings, add these 14 stops in this order". You see one preview naming every booking that goes and every stop that arrives, and you confirm once. Flights and the hotel cannot be part of that batch. In the app, each stop's note keeps its line breaks, links are tappable, and Plan cards get the Navigate button that Today and Map already have.

**Cost.** One small migration, two new MCP tools (seven become nine), a shared module so the co-pilot and the MCP use one set of stop rules, and a notes view. No model call is added. Previewing a day of about 14 new stops takes roughly 15 to 30 seconds because each new pin is checked at one lookup per second (D-39-16); applying it afterwards reuses those lookups.

---

## 1. Validated facts (do not re-derive)

- **F-39-1 — The MCP cannot see stops.** `get_trip` returns `id, date, resolvedCity, resolvedCountry, stopCount` per day and nothing about the stops themselves (`backend/src/services/mcp/tools.js:273-281`). `getTripDetail` already loads every stop per day through `mapStop` (`backend/src/services/trips.js:1296-1319`).
- **F-39-2 — The co-pilot already has a typed stop-operation engine.** `backend/src/services/copilotProposals.js`: four actions (`add_stop`, `remove_stop`, `move_stop`, `update_stop`), unknown keys rejected, every id proven to belong to the trip, `HH:MM` enforced, `STOP_TYPES = ['experience','food','explore','transit']` (`:22`). `validateProposalOperations(operations, tripId)` (`:115`), `checkProposalOperations` (`:374`), `computeLossWarnings` (`:259`) and `computeTripFingerprint` (`:293`) take no SSE or model state. `lookupGroundedPlace` (`:95-110`), `buildGroundedStopInput` (`:570-603`) and `applyMove` (`:616-637`) are module-private.
- **F-39-3 — The only server-side booking-linked guard is in that engine.** `requireInTripStop` (`copilotProposals.js:237-255`, Plan 11 D6) refuses `remove_stop`, `move_stop` and `update_stop` on a stop with `booking_id` set, at creation and again at apply.
- **F-39-4 — The engine has gaps for a 16-stop day.** `add_stop` always appends through `nextSortOrder`; there is no position and no day-order action. `ALLOWED_UPDATE_FIELDS` (`:27`) excludes location. `ALLOWED_STOP_KEYS` (`:38`) is `title, type, time, note, lat, lng`, so `duration` cannot be set on add.
- **F-39-5 — The co-pilot fingerprint is structural only.** `computeTripFingerprint` hashes ordered day ids and, per day, each stop's `id|time|booking_id`. Titles and notes are deliberately excluded. `computeBookingFingerprint` (`backend/src/services/mcp/drafts.js:20-34`) covers day dates and bookings and deliberately not stops; its comment says never to widen either to serve the other (Plan 11 D3, F-28-10).
- **F-39-6 — Stop writes are already split for a transaction.** `resolveCreateStopData` / `writeCreateStop` and `resolveUpdateStopData` / `writeUpdateStop` (`backend/src/services/stops.js:435-659`) separate provider I/O from a database-only write. `applyProposal` and `applyDraft` both resolve first and then write in one `db.transaction`. Both check their fingerprint before the resolve phase and not again inside the transaction.
- **F-39-7 — Creating a stop can call a model.** `resolvePhotoUrl` (`stops.js:352-410`) calls `generatePhotoDescriptor` (Haiku) when the input carries no `photoQuery`, then Unsplash. `type === 'transit'` skips photos entirely (`isPhotoEligible`, `stops.js:54`).
- **F-39-8 — Client coordinates have an existing trust rule.** In `resolveLocationForStop` (`stops.js:142-320`) coordinates are stored as given only when they arrive with a known system and status and a `coordinateSource` other than `discovery` or `copilot`. The co-pilot tags model-supplied coordinates `coordinateSource: 'copilot'` (`enrichCopilotStop`, `copilotProposals.js:60-69`), which sends them through the resolver.
- **F-39-9 — The REST stop routes have no booking-linked guard.** `deleteStop` is a bare `DELETE` after `assertStopAccess` (`stops.js:661-666`); `reorderStops` (`:668-689`) and `writeUpdateStop` do not look at `booking_id`. Only the UI hides Move on a linked stop.
- **F-39-10 — MCP drafts carry the envelope this needs.** `mcp_drafts` (migration 034) has `UNIQUE(user_id, idempotency_key)`, a 30-minute expiry, `result_json` and `already_applied` replay. Its `kind` column is `CHECK IN ('booking','delete')`, and `bookings_json` is written on every row (`drafts.js:62-83`).
- **F-39-11 — Discovery metadata reuse exists, and the co-pilot's search is not read-only.** `buildGroundedStopInput` copies a catalogue row onto a new stop the way `DiscoveryPanel.handleAddToDay` does (name as `locationQuery`, `estimated_duration` as `duration`, `photo_query`, `scene_type`, and for a verified row the coordinates with `coordinateSource: 'places'` and the provider id). `searchDiscoveryCatalogue` (`backend/src/services/copilotGrounding.js:46-156`) calls `kickBackgroundGeneration` when the catalogue is not fresh (`:104-120`), which is a paid model call. Its output has no coordinates and returns at most 8 places.
- **F-39-12 — A stop has one `note` column, no length limit and no stop-to-place link.** No `maxLength` exists on any note field in the frontend, and the backend writes `input.note` unchecked. `stops` has no `source` column and no discovery place id.
- **F-39-13 — Notes are shown only in an edit box.** `StopCard.jsx:252-274` and `TransitStop.jsx:125-148` render the note as a 3-row `<textarea>` and only when the card is expanded. `ShareViewPage.jsx:72-76` renders it in a `<p>` with no `white-space` rule, so line breaks collapse. There is no link detection anywhere in `frontend/src`, and `frontend/package.json` has no markdown dependency. Today and the Map popup show no note.
- **F-39-14 — Navigation links are built from the pin, on two of three surfaces.** `buildDeepLink` (`frontend/src/utils/deepLink.js`) and `resolveDeepLinkTarget` (`frontend/src/utils/deepLinkTarget.js`) pick Google, Amap or Naver and convert coordinates. `NavigateIcon` is used on Today; `OpenInMapsButton` on the Map popup. Plan-tab cards have no navigation link.
- **F-39-15 — A transit stop is a `stops` row with `type = 'transit'` and no structure of its own.** The Add Place modal does not offer the type; the co-pilot and REST can create one. A transit stop becomes its own map segment and updates the running city from the booking destination, `resolved_name` or the stop's title (`backend/src/services/mapData.js:46,60-84`), and its date widens trip-health's active range (`backend/src/services/tripHealth.js:24`). `docs/ENGINEERING.md` says transit stops render as inline text; `TransitStop.jsx` renders a card.
- **F-39-16 — An `other` booking's stop.** `inferBookingStop` (`stops.js:691-727`) gives it type `booked`, `booking_required = 1`, and a note rebuilt from `origin • destination • confirmation_ref` on every sync. `defaultShowInItinerary` shows an `other` booking only when it has a start time and a destination.
- **F-39-17 — Saving an `other` booking adopts a same-named native stop.** `findMatchingStopForBooking` (`stops.js:739-762`) links an unlinked stop on that day whose title or `location_query` equals the booking's title or destination.
- **F-39-18 — Deleting a booking.** `deleteBooking` (`backend/src/services/bookings.js:217-252`) runs in one transaction: named expenses are deleted, `booking_required` stops are deleted, other linked stops are unlinked, and the row is deleted. Attachments, booking-keyed document facts and upload tickets cascade. Expenses not named are kept with `booking_id` set to NULL. There is no stop-to-expense link.
- **F-39-19 — Nothing records how a booking was created.** `bookings` has no provenance column. An import leaves `details_json.importedFrom`; an MCP draft leaves only `mcp_drafts.result_json`; a manual booking leaves nothing.
- **F-39-20 — Production.** Read-only, 2026-12-21: trip `d2b779db883704703885716e23a61a4a` "London Business Trip", 2027-01-23 → 2027-01-29, has day `598dc57cb68c62d289df6df64e16e39a` dated 2027-01-24, city London, country GB. The trip's rows are in F-39-22. No local database holds this trip, and the October production snapshots hold no `other` booking at all.
- **F-39-22 — The London trip's rows (W0, read-only, 2026-12-21).** 12 bookings: 4 flights, 1 hotel, 7 `other`. Every one of the 12 was created through the MCP, so MCP origin does not separate sightseeing from real bookings. The 24 January day holds 9 stops, all booking-linked with `booking_required = 1`: the EK007 flight stop, the Citadines Barbican hotel stop, and seven `booked` stops, one per `other` booking. The other six days hold 0 or 1 stop.
  - **All seven `other` bookings:** no confirmation reference, no attachment, no linked expense, no `importedFrom`. Each has a `booking_source` value and an end time. Six have a destination; "Sunday roast near Westminster" has none and shows in the itinerary only because the flag was set explicitly. "Thames boat to Tower Pier (check timetable)" has an origin and a destination.
  - **The flights and the hotel:** each has a confirmation reference. None has an attachment or a linked expense.
  - **The assistant's notes are in `details_json`, not on the stop.** Each `other` booking carries a `note` key, and "British Museum highlights" also a `notes` key (163 characters in all). The stop's own note is the generated `origin • destination` text (F-39-16).
  - **Pins:** six of the seven stops are `estimated` with `coordinate_source = 'manual_lookup'`; one is `estimated` from `places`.
  - **Discovery:** the trip has one scope, London / GB. Catalogue destination 31 (`london`, GB) holds 93 active places, last generated 2026-12-16.
- **F-39-23 — A hinted coordinate that cannot be confirmed is dropped.** For a `copilot`-tagged coordinate, `resolveLocationForStop` resolves by name, Nominatim first (`stops.js:192-222`). The resolver's own coordinates are stored only when it found a place whose name resembles the query (`isSimilarPlace`, `:224-229`). Otherwise the function falls through to `applyResolutionFields` with the unresolved result (`:272`), and the stop is written with no coordinates. The hint itself is never stored. The name it resolves is `locationQuery`, which defaults to the stop's title.
- **F-39-24 — A photo search without a model call already exists, behind the model call.** In `resolvePhotoUrl` the query is the supplied `photoQuery`, else `resolvedName + city`, else `title + city` (`stops.js:385-387`), and Unsplash retries a zero-result query once with a shortened one (D-31-1, `unsplash.js:144`). The Haiku descriptor (`:371-383`) runs whenever `photoQuery` is empty, and there is no input that skips it.
- **F-39-25 — A native transit stop's title becomes a map label.** `buildSegmentsForDay` (`mapData.js:70-89`) treats any `type = 'transit'` stop as a segment break and sets the running city from `transitDestinationCity`, which for a stop with no booking is `resolved_name` or the title (`:37-43`). The next local segment's label and `city` are built from it (`:58-64`), and `MapTab.jsx:299` shows the label. A stop titled "Tube · Westminster → Tower Hill" would label the rest of the day "Tube · Westminster → Tower Hill PM".
- **F-39-26 — A native transit stop can shrink trip health's active range.** `checkActivityOutsideRange` (`tripHealth.js:19-48`) replaces the trip's start and end with the first and last date carrying any transit stop. Its comment says the intent is to widen the range for an overnight flight. A trip whose only transit stops are two Tube rides on one day would flag every other day's stops as outside the range. On the London trip the flights on the first and last days bracket the range, so it is not affected.
- **F-39-21 — Decision markers near the code.** D-28-3 (all-or-nothing), D-28-4 (30-minute drafts), D-28-5, D-28-6 (three scopes), D-28-8 (sole destructive path, amended by D-39-1), D-28-9 (no cost on drafts), D-29-1 … D-29-4 (host compatibility), Plan 11 D3 (fingerprint), Plan 11 D6 (linked stops untouchable). `docs/ENGINEERING.md` "Seven tools, no more" is amended by D-39-2.

---

## 2. Decisions

### Owner rulings, 2026-12-21

- **D-39-1 — Removing over MCP is allowed, always through a confirmed preview.** A stop can be removed and a sightseeing-only `other` booking retired inside an itinerary draft. D-28-8 is amended from "`prepare_delete` is the only destructive path" to "nothing is destroyed over MCP except through a preview the user confirms with `apply_draft`". `prepare_delete` is unchanged and stays the only way to delete a flight, hotel, train or any booking that fails D-39-10's test.
- **D-39-2 — Nine tools.** `prepare_itinerary_draft` and `search_places` are added. `get_trip` gains a `stops` section. `apply_draft` and `get_apply_status` serve the new draft kind.
- **D-39-3 — Coordinates from the assistant are a hint.** They are tagged so the resolver re-checks them, exactly as the co-pilot's are (F-39-8). A wrong pin is silent and durable, so the roughly one second per stop is accepted. W0 found that the check is by name and that a hint the resolver cannot confirm is dropped, not kept (F-39-23); what the stop gets in that case is Q-39-7. Because the check is by name, an added stop takes an optional `locationQuery`, the single real place to pin ("Westminster Bridge"), separate from its display title ("Westminster Abbey, Big Ben & London Eye views").
- **D-39-4 — The assistant supplies the photo search phrase.** `photoQuery` is an optional field on an added stop. A stop grounded in a catalogue row uses the row's stored phrase. With neither, Trippy searches Unsplash with the place name and city, the fallback that already exists (F-39-24), and the stop has no photo when that finds nothing. Trippy never calls a model on this path, and a missing phrase is never a failure. The MCP caller passes an explicit switch that skips the Haiku descriptor; every other caller keeps it.
- **D-39-5 — A booking-linked stop may change position, never content.** A day-order operation may place native stops around a flight or hotel stop. Its title, time, note, day and existence are untouchable, which matches drag-reorder in the app.
- **D-39-6 — Notes are capped at 4,000 characters, and the assistant is told up front.** The cap and the per-draft operation limit are declared in the tool's JSON schema and description. A preview reports every violation in one pass with the actual lengths, and writes nothing. The reason for the cap is a readable card on a phone and the size of every later `get_trip`, not storage or latency.

- **D-39-18 — A stop's time can be changed and cleared in the app, by tapping it (owner ruling, 2026-12-21).** Until now a time could be set only in the Add Place form and never edited afterwards. With assistants adding many stops at once, an unwanted or wrong time would cost a delete and re-add, losing a long note. On an open card the time is tappable: the owner can pick another time or choose Flexible, and nothing else on the stop changes. The smaller option, a clear-only control, was rejected as half a fix. A booking-linked stop's time stays fixed, because it comes from the booking and the next booking sync would overwrite it. An assistant can make a stop flexible too, as a previewed change. This ships before any production deploy of the MCP stop tools.

- **D-39-19 — One delete draft may name several bookings (owner ruling, 2026-12-21).** Found in the owner's London run on production: removing seven entries took seven `prepare_delete` drafts and seven approval cards in the assistant app. `prepare_delete` accepts a list of bookings on one trip. The preview names every booking with what goes with it (its stop, its documents, its linked expenses); `apply_draft` deletes all of them in one transaction, or none. Any booking type is allowed. **This supersedes D-39-10: `retire_booking` is not built**, since production holds no sightseeing `other` booking outside the London trip and a general batch delete serves every future cleanup. D-39-14, the info note, stands and ships with it.

### Design decisions (approved with this plan)

- **D-39-7 — One shared operations module.** The operation rules move out of `copilotProposals.js` into `backend/src/services/itineraryOps.js`: validation, the booking-linked guard, loss warnings, the grounded-place lookup, the move/renumber write and the ordered write sequence. `copilotProposals.js` keeps the proposal row, its status and its memory lines and calls the module. The MCP calls the same module. The co-pilot's accepted operation set does not change in this plan; the new actions are enabled per caller.
- **D-39-8 — An itinerary fingerprint, composed and not widened.** `computeItineraryFingerprint` hashes `computeTripFingerprint(tripId)`, plus `id|title|note|time|type|duration` for every stop the draft targets, plus `computeBookingFingerprint(tripId)` when the draft retires a booking. Neither existing fingerprint is changed (Plan 11 D3, F-28-10). It is checked before the resolve phase and **again inside the write transaction**, so an edit made during a 30-second resolve cannot be overwritten.
- **D-39-9 — Migration 041 rebuilds `mcp_drafts`.** It adds `'itinerary'` to the `kind` check and a nullable `operations_json` column, copying every existing row. Applied draft rows are the only record of what the MCP created (F-39-19), so the rebuild must preserve them and is proven on a production copy.
- **D-39-10 — `retire_booking` has a narrow, checkable test.** It is accepted only when the booking is on this trip, is type `other`, and has no confirmation reference, no attachment, no linked expense and no `importedFrom`. Anything else is a blocker that names the failed condition and leaves `prepare_delete` as the route. A booking with a linked cost is refused, not unlinked, so no expense changes. The preview shows each retired booking's title, start and end time, origin, destination and the free text in its `details_json`, and raises a loss warning when that text is not empty, because it is deleted with the booking (F-39-22). Retirements run first in the transaction, which also prevents F-39-17's adoption from capturing a stop added by the same draft.
- **D-39-11 — Notes are plain text with line breaks and links.** One read view, `NoteText`, renders with `white-space: pre-wrap`, turns `http://` and `https://` URLs into links by tokenising to React nodes (never `dangerouslySetInnerHTML`), clamps when collapsed and expands on tap. Editing stays a textarea. The tool description states the format, so an assistant does not send markdown.
- **D-39-12 — No transit stops over MCP; a local journey lives in the next stop's note (owner ruling, 2026-12-21, replacing the first draft of this decision).** A Tube ride is not its own stop. Its station, line and direction are written at the top of the note of the stop it leads to, so the Tower Bridge stop's note opens with how to get there. `add_stop` and `update_stop` over MCP accept `experience`, `food` and `explore` only, and the tool description says where journey directions go. Booked transport (flights, trains) stays a booking. The two defects W0 found in native transit stops (F-39-25, F-39-26) are therefore not reachable from this plan and are not fixed in it; they still affect transit stops the co-pilot creates and are recorded as O-39-6.
- **D-39-15 — A stop whose pin cannot be confirmed is saved with no pin, and the result says so (owner ruling on Q-39-7, 2026-12-21).** The assistant's position is never stored unconfirmed. The owner's condition is that unpinned stops stay rare, so that pins do not have to be found by hand afterwards. D-39-16 and `locationQuery` (D-39-3) are how that condition is met.
- **D-39-16 — Pins are checked at preview, not first at apply.** `prepare_itinerary_draft` runs the same name lookup apply would run for every added or re-located stop and reports, per stop, `pinned` or `no_pin` in the preview. The assistant can correct a `locationQuery` and prepare again before the owner confirms anything, and the owner sees which stops will have no pin before saying yes. The lookups land in the resolver cache, so apply does not repeat them. A stop added from a verified catalogue place is pinned without a lookup. The cost is a preview of roughly one second per new stop, streamed with progress notifications like apply. This is the one place a prepare call makes provider requests; it writes nothing to the trip.
- **D-39-17 — A stop is the right home for a place to visit, and existing entries may be replaced, not patched (owner ruling, 2026-12-21).** The goal is that what an assistant adds to a day appears in Plan, not as `other` rows crowding Logistics. Converting a legacy entry is "retire the booking, add a stop" (D-39-10); nothing has to be preserved in place.
- **D-39-13 — Catalogue lookup over MCP reads stored rows only.** `search_places` shares the co-pilot's scope matching and ranking but never calls `kickBackgroundGeneration` and never creates a destination row. An unbuilt or stale catalogue is reported as a fact in the result (D-29-4), with whatever rows are stored.
- **D-39-14 — `other` bookings that look like sightseeing get an info note.** `prepare_draft` adds an `info` issue to an `other` booking with no confirmation reference and no source document, stating that it has no reservation details. The tool descriptions say that a place to visit belongs in an itinerary draft. Nothing is refused.

---

## 3. Design

### 3.1 Read: `get_trip` with `include: ["stops"]`

Each day gains `stops`, in display order:

```jsonc
{ "id", "position", "time", "title", "type", "note", "duration",
  "bookingLinked", "bookingId", "lat", "lng", "locationStatus" }
```

`bookingLinked` tells the assistant which stops it may only reposition. Document facts stay out (D-37-7). The text summary names the stop count per day.

### 3.2 Lookup: `search_places`

Input `{ tripId, destination, query?, category? }`. Output `{ catalogueState, places }`, where `catalogueState` is `fresh`, `stale`, `not_generated` or `out_of_scope` and each place is `{ placeId, name, localName, category, description, whyGo, duration, openingHours, provenance }`. Up to 20 places. Scope `trips:read`.

### 3.3 Write: `prepare_itinerary_draft`

Input `{ idempotencyKey, tripId, operations }`, at most 60 operations. Scope `trips:write`.

```jsonc
{ "action": "add_stop", "dayId", "ref": "a1", "position": 3,
  "stop": { "title", "type", "time", "duration", "note", "locationQuery", "lat", "lng", "photoQuery" },
  "placeId": 123 }
{ "action": "update_stop", "stopId", "fields": { "title", "type", "time", "note", "duration", "locationQuery" } }
{ "action": "move_stop", "stopId", "toDayId", "position" }
{ "action": "remove_stop", "stopId" }
{ "action": "order_day", "dayId", "order": ["<stopId>", { "ref": "a1" }] }
{ "action": "retire_booking", "bookingId" }
```

- `ref` is a client label for a stop that does not exist yet, so `order_day` can place it. `order_day` must list every stop the day will hold after the draft, exactly once.
- `note` carries `maxLength: 4000`; `title`, `duration` and `photoQuery` carry their own limits. All limits are in the schema (D-39-6). Optional properties accept `null` (D-29-3).
- One operation per existing stop, apart from `order_day`. A draft that edits and removes the same stop is refused.
- The preview returns the pin outcome of every added or re-located stop (D-39-16), `draftId`, `expiresAt`, a plain-language summary that names each retired booking and each removed stop (D-29-2), `issues`, loss warnings for a removed or rewritten stop that carries a note or a user-chosen photo, and `applyAllowed`. The structured object is repeated as a second text block (D-29-1).

### 3.4 Apply

`apply_draft` branches on `kind === 'itinerary'`:

1. Load the draft; replay `already_applied` with the stored result; refuse a terminal status.
2. Re-validate against the live trip. Blockers mark the draft `invalid`.
3. Check the itinerary fingerprint. A mismatch marks it `stale`.
4. Emit the first progress notification, then resolve each added or re-titled stop (pin from the resolver cache filled at preview, Unsplash). The client's abort signal is honoured between stops.
5. One transaction: re-check the fingerprint, then retire bookings, remove, move, update, add, apply day orders, and flip the draft to `applied` with `result_json` holding `ref → stopId` with each new stop's `locationStatus`, removed stop ids and retired booking ids. The result text names every new stop that has no pin.

Every tool call writes one secret-free log line as today; operation contents and notes are never logged.

### 3.5 Notes and navigation in the app

- `NoteText` is used on the collapsed and expanded `StopCard` and `TransitStop`, and on the share page.
- `StopCard` and `TransitStop` show `NavigateIcon` when `resolveDeepLinkTarget` returns a target.
- Tokens only from `frontend/src/index.css`; DM Mono for the "more" control, Cormorant Garamond for note text, one gold element per card. Verified at 375px first.

---

## 4. W0 results (2026-12-21)

- **O-39-1 — The London rows: answered.** F-39-22. D-39-10's test accepts all seven sightseeing bookings (type `other`; no confirmation reference, attachment, linked expense or import origin) and rejects all four flights and the hotel, on type alone and again on confirmation reference. `booking_source` is set on all seven and is correctly not part of the test. Two consequences were added to the design: the retire preview shows the notes held in `details_json` (D-39-10), and the acceptance day ends with about 16 stops, the 14 or so new ones plus the flight and hotel stops.
- **O-39-2 — The non-model photo path: answered.** F-39-24. The fallback exists; the work is one switch that skips the descriptor for the MCP caller (D-39-4). A compound title such as "Westminster Abbey, Big Ben & London Eye views" is a poor Unsplash query, which is why the assistant's phrase is the main path.
- **O-39-3 — Native transit and the map: answered, and it is a defect.** F-39-25 and F-39-26. After the owner's ruling in D-39-12 neither is reachable from this plan; see O-39-6.
- **O-39-4 — An unconfirmed hint: answered, and the plan's assumption was wrong.** F-39-23. The hint is dropped and the stop has no pin. This raises Q-39-7.
- **O-39-5 — REST guard (F-39-9).** Still an open owner question, not blocking: should the app's own stop routes refuse to delete or edit a booking-linked stop? Out of scope unless ruled in. **RESOLVED 2026-12-21 (D-39-20):** Remove on a booking's stop hides its booking from the Plan; edits of it are refused by the app's stop routes.

- **O-39-6 — Native transit defects (F-39-25, F-39-26): RESOLVED 2026-12-21** outside this plan, by the commit "fix: a transit stop with no booking no longer moves the map city or the health range" on branch `fix/native-transit-stop-map-health`. Both fixes apply one rule: only a transit stop with a booking counts as a journey between places.
  - **Map (F-39-25).** `buildSegmentsForDay` changes the running city only for a booking-backed transit stop, matching `deriveDayGeo`'s layer 3. A transit stop with no booking still splits the route. Checked at 375px on a dev trip with a co-pilot-applied "Train · Inari → Gion-Shijo" stop: the chips read `Kyoto AM · Transit · Kyoto PM`. With the fix removed, the API returned `Inari Station PM`.
  - **Trip health (F-39-26).** Only booked transit stops define arrival and departure, so a co-pilot "Tube" stop never moves the range. The first draft of this item said trip health "should only widen its active range". That was corrected before the fix: Plan 12 G6 (owner-confirmed) measures "before trip arrival / after departure", so a booked arrival inside the trip dates still flags a stop before it lands. Widen-only would have reversed part of G6. A test keeps that case (trip May 1–5, arrival lands May 2, May 1 museum flagged).

- **O-39-7 — `get_trip` has never listed a trip's destinations (found in W1, 2026-12-21; open, not in scope).** `tripSummary` (`services/mcp/tools.js`) reads `trip.destinationsGeo`, which only `listTripsForUser` builds. `getTripDetail` (`services/trips.js`) does not build it, so `get_trip` has returned `destinations: []` for every trip since Plan 28, while `list_trips` is correct. The fix is to build the field in `getTripDetail` from the same derivation the list uses, which also changes the REST trip detail, additively. W1's `search_places` does not depend on it: it names the scope labels it matched against. **RESOLVED 2026-12-21:** `getTripDetail` now builds `destinationsGeo` through the same helper as the list, so `get_trip` returns the destinations.

### Q-39-7 — What a stop gets when its pin cannot be confirmed: RULED 2026-12-21

No pin, and the result says so (D-39-15). The owner's condition is that this stays rare; D-39-16 checks pins at preview so a miss is corrected before anything is saved.

---

## 5. Waves

### W0 — Verification and rulings

**COMPLETE 2026-12-21.** O-39-1 … O-39-4 answered, with outputs recorded in §1 (F-39-22 … F-39-26) and §4. No shipped code.

**Orchestrator:** Opus 5.5 at high effort, no coding subagent. The work is reading real data and judging side-effects, with almost no code.

**Done when:** each open item has a recorded answer, and D-39-10's test is shown to accept the seven sightseeing bookings and reject every flight and hotel on the London trip.

### W1 — Shared operations module and read access

- Extract `itineraryOps.js` from `copilotProposals.js` (D-39-7). The co-pilot suite passes unchanged.
- Add `position` and `duration` to `add_stop`, add `order_day`, and add the content rule for linked stops (D-39-5), enabled for the MCP caller only.
- `get_trip` `stops` section (§3.1) and `search_places` with the read-only catalogue query (§3.2, D-39-13).
- The descriptor switch in `resolvePhotoUrl` (F-39-24, D-39-4), `locationQuery` on `add_stop` and `update_stop` (D-39-3), and the MCP type list without `transit` (D-39-12).

**Orchestrator:** Opus 5.5 at high effort. One Sonnet subagent on backend; the extraction and the new tools touch the same files, so they are sequential, not parallel.

**Done when:** backend tests are green, the co-pilot's behaviour is byte-identical on its existing tests, and a real MCP client reads a day's stops and searches a stored catalogue.

**COMPLETE 2026-12-21** on branch `plan39-w1`. Not merged and not deployed; Deploy A ships it with W2 and W3.
- **Shipped.** `services/itineraryOps.js` holds `COPILOT_RULES` and `MCP_RULES`, `validateOperations` (returns every issue, each with a `code`), `resolveOperations` (takes `signal` and `onProgress`) and `writeOperations`, which refuses to run outside a transaction. `copilotProposals.js` keeps the proposal row, status and memory lines, plus its exports.
- **MCP operations.** Under `MCP_RULES`:
  - `add_stop` takes `ref`, `position`, `duration`, `locationQuery` and `photoQuery`.
  - `update_stop` takes `locationQuery`.
  - `order_day` exists.
  - Stop types are `experience`, `food` and `explore`.
  - One operation is allowed per existing stop.
- **Photos and pins.** `resolvePhotoUrl` has a `useDescriptor` switch, and `'mcp'` is a generated coordinate source.
- **New tools.** `get_trip` takes `include: ["stops"]`, and `search_places` is new.
- **Tests.** 56 files and 1,528 tests pass, against a baseline of 54 and 1,502. The four co-pilot test files are unedited. New: `tests/itineraryOps.test.js` and `tests/mcpCostBoundary.test.js`.
- **Real client.** MCP Inspector `--cli` 2.6.0 ran against the worktree server on a copy of the dev database.
  - `tools/list` shows 8 tools.
  - `get_trip` on "MCP QA" (Kyoto) lists the 2026-11-11 stops in display order, with both hotel stops `bookingLinked: true`.
  - `search_places` returns `stale` for Kyoto (20 of 100 places; 9 for `query=temple, category=culture`), the same result with explicit `null` optionals, `out_of_scope` for Paris (naming Kyoto) and `not_generated` for Osaka.
  - Kyoto's `generation_count` was unchanged afterwards, and no Osaka or Paris catalogue row was created.
- **Deviations from §3, both deliberate.**
  - Each stop in `get_trip` also carries `coordinateSystem`, because a mainland-China pin may be GCJ-02.
  - An `add_stop` with a `placeId` may not also carry `locationQuery`, `lat`/`lng` or `photoQuery`, because the catalogue row supplies them (D-39-4). Its `duration` overrides the row's.
- **Found and fixed: the booking path called the descriptor.** An MCP `apply_draft` creating a hotel or `other` booking resolved that booking's stop photo through the Haiku descriptor. That broke the Plan 28 cost boundary. It now passes `photoDescriptor: false`, and the cost-boundary test fails if that is reverted.
- **For W2.** Facts the itinerary draft must handle:
  - Validation tests key presence (`'ref' in op`), so `prepare_itinerary_draft` must strip explicit `null` optionals (D-29-3) before validating.
  - Under `MCP_RULES`, `move_stop.position` is optional (end of the target day), because a position beside an `order_day` is refused.
  - `update_stop` with `time: null` cannot clear a time: `writeUpdateStop` uses `input.time ?? existing.time`.
  - A `locationQuery` change on a `user_confirmed` pin keeps the pin (Plan 25), so the preview's pin report (D-39-16) must say so rather than report a lookup.
- **Not fixed, recorded as O-39-7 (§4).** `get_trip`'s `trip.destinations` is always empty.

**Orchestrator, as run:** Opus 5.5 at high effort, with one Sonnet subagent. It did the extraction first, reviewed before the second step, and then the MCP rules and tools.

### W2 — The itinerary draft

- Migration 041 (D-39-9), proven on a production copy.
- `prepare_itinerary_draft` with the preview pin check (D-39-16), the `apply_draft` branch, `computeItineraryFingerprint` (D-39-8), limits in the schema (D-39-6), `get_apply_status` for the new kind, log lines.
- `docs/ENGINEERING.md` (tool list, cost boundary wording, next migration 042) and `docs/DECISIONS.md` updated; markers stamped.

**Orchestrator:** Opus 5.5 at high effort. One Sonnet subagent on backend. Runs alongside W3, which touches only frontend files.

**Done when:** a real client prepares, previews and applies a batch of adds, edits, moves, removes and a day order; a replay returns `already_applied`; an in-app note edit between prepare and apply returns `stale`.

**COMPLETE 2026-12-21** on branch `plan39-w2`. Not merged and not deployed; Deploy A ships it with W1 and W3.
- **Shipped.**
  - Migration `041_mcp_itinerary_drafts.js` (D-39-9).
  - `services/mcp/itineraryDraft.js`: `prepareItineraryDraft`, `applyItineraryDraft`, `computeItineraryFingerprint` (D-39-8) and `stripNullOptionals`.
  - `previewPins` in `itineraryOps.js` and `previewStopLocation` in `stops.js` (D-39-16). The location half of create and update is now one helper, so preview and apply resolve identically.
  - `MCP_RULES.limits` (D-39-6), the `prepare_itinerary_draft` tool, `apply_draft`/`get_apply_status` for the new kind, and one `progressReporter` shared by apply and prepare.
  - Docs: `docs/ENGINEERING.md` (nine tools, the D-39-1 wording, next migration 042) and `docs/DECISIONS.md`.
- **Migration proof.** 041 was run through the app's own runner on copies of two databases:
  - the 2026-12-20 production nightly backup: 5 drafts, 2 of them applied;
  - the dev database: 11 drafts, 5 applied, 1 of them a delete draft.

  On both, every column of every row was identical before and after, including each applied `result_json`. `operations_json` is NULL on the old rows, every other table's count is unchanged, and `foreign_key_check` is clean.
- **Tests.** 58 files and 1,565 tests pass, against a baseline of 56 and 1,531 on `78d322e`. The network guard is on. New test files: `tests/mcpItineraryDraft.test.js` (30 tests) and `tests/migration041.test.js`. The cost-boundary test drives the new tool and an itinerary apply.
- **Real client.** MCP Inspector `--cli` 2.6.0 ran against the worktree server on a copy of the dev database, on trip "MCP QA" (Kyoto), with real Nominatim lookups.
  - `tools/list` shows 9 tools, `maxItems: 60` on operations and `maxLength: 4000` on note.
  - One batch of 7 operations previewed in 1.9 s and wrote nothing:
    - 3 adds: one with a `locationQuery`, pinned at Hanamikoji-dori, and one from verified catalogue place 2623, pinned with no lookup;
    - an edit of a note and a time;
    - a move to the previous day at position 0;
    - a remove of a native transit stop;
    - an `order_day` that put a booking-linked hotel stop last.
  - `apply_draft` applied the batch exactly in the requested order and named every pin. A second `apply_draft` returned `already_applied` and wrote nothing.
  - A note edited through the app's own `updateStop` between prepare and apply returned `stale`. The owner's note was kept.
  - Over-limit title, note and duration came back as one preview with each actual length.
  - The server log has one line per call with no operation content and no model call.
- **Deviations, all deliberate.**
  - The SDK's input check runs on a schema copy without `maxLength`/`maxItems` (D-39-6, recorded in `docs/DECISIONS.md`). A `transit` type or an unknown action is still refused by the SDK's own check, which lists every schema error in one message.
  - MCP loss warnings are narrower than the co-pilot's. An update warns only when it replaces a note. The co-pilot's rule is unchanged.
  - Every MCP summary now ends with exactly one period. `finishSummary` in `validate.js` also fixes the booking and delete summaries, which ended in ".." after an issue.
- **For W4.**
  - `computeItineraryFingerprint` must add `computeBookingFingerprint` when a draft retires a booking (D-39-8).
  - Retirements run first in `writeOperations`, before removes (D-39-10).
  - The preview's `operations` list and summary need a retired-booking entry.
- **Known gap, fixed in W3b: `time: null` could not clear a stop's time.** Null means absent (D-29-3), and `writeUpdateStop` kept the old time on `null`. W3b added `time: "flexible"`.

**Orchestrator, as run:** Opus 5.5 at high effort, with one Sonnet subagent on backend. The orchestrator made the review fixes: the loss warnings, removing decision ids from the client-facing descriptions, and the summary period.

### W3 — Notes and navigation in the app

`NoteText`, its use on `StopCard`, `TransitStop` and the share page, and `NavigateIcon` on Plan cards (§3.5).

**Orchestrator:** Opus 5.5 at medium effort. One Sonnet subagent on frontend. The risk is visual, so the orchestrator's browser pass at 375px and desktop is the gate.

**Done when:** a 3,000-character note with line breaks and two links reads correctly collapsed and expanded at 375px and desktop, links open in a new tab, the share page keeps line breaks, and reduced motion is respected.

**COMPLETE 2026-12-21** on branch `plan39-w3`. Not merged and not deployed; Deploy A ships it with W1 and W2.
- **Shipped.** `utils/noteLinks.js` holds `tokenizeNote` (only `http:`/`https:` URLs, checked with `new URL`, trailing punctuation peeled off, a balanced `)` kept) and `noteEditRows`. `components/timeline/NoteText.jsx` renders the segments as React nodes with `white-space: pre-wrap`, a 68ch measure, a CSS-only clamp (`.note-text-clamped` in `index.css`, so the full text stays in the DOM) and a DM Mono More/Less control with a 44px hit area that appears only when the text overflows. Links open in a new tab with `rel="noopener noreferrer"` and never toggle the card. No animation, so reduced motion has nothing to switch off.
- **Read and edit.** A collapsed `StopCard` or `TransitStop` shows the note clamped to 2 lines. An expanded card shows it clamped to 6 lines with an `Edit note` control that swaps in the existing textarea, focused with the caret at the end; a successful save on blur returns to the read view, a failed save stays in the editor. An empty note shows the textarea directly, as before, so adding a note costs the same taps as before and editing an existing one costs one more.
- **Navigate.** `NavigateIcon` takes `tone` (`gold` by default, unchanged on Today; `quiet` on Plan cards, because the type label is already each card’s one gold element). `PlanTab` loads `useMapData` as Today does and passes the day’s map config through `Timeline`. No second link builder.
- **Share page.** `ShareViewPage` renders the note with `NoteText` (4 lines, More to expand). What the share response exposes is unchanged.
- **Verified.** Frontend 533 tests and the build green. Browser pass in the Browser pane at 375px and 1280px on a throwaway dev trip (removed afterwards): a 2,974-character note with line breaks and four links reads collapsed and expanded with no horizontal overflow; both Tower Bridge links attempt a new tab and do not toggle the card; `Edit note` → type → blur saved the note (checked in the database) and returned to the read view; Navigate pointed at the stop’s own coordinates on the three pinned stops and was absent on the unpinned one; the share page keeps 32 line breaks in the long note. Not verified: a real phone (the owner’s pass) and the link opening in an actual new tab, which the pane blocks for agent clicks.

### W3b — Edit a stop's time in the app (D-39-18)

- **Root cause first.** `writeUpdateStop` (`backend/src/services/stops.js`) uses `input.time ?? existing.time`, so the update path cannot tell "leave the time alone" from "remove the time". Give it one clear rule: a field that is absent is left alone, and `time: null` clears it. Then audit every caller that updates a stop (`frontend/src` services and hooks, `itineraryOps.js`, the co-pilot apply path, booking sync) and prove with tests that none sends `time: null` without meaning it. This is the Plan 11 bug class, where a partial update wiped map pins.
- **Stored value.** A cleared time is `NULL`, never an empty string.
- **App.** On an open `StopCard` and `TransitStop` the time is a tappable control that opens a time input with a Flexible choice. A Flexible stop can be given a time the same way. A booking-linked stop shows its time as it does today, not tappable. Design rules from `docs/ENGINEERING.md` apply; 375px first; the control must be reachable with the software keyboard open; no uninitiated motion.
- **MCP.** `update_stop` accepts an explicit value meaning "no time", distinct from `null` and from leaving the field out, both of which still mean "unchanged" (D-29-3). Proposed shape: `time: "flexible"`. The preview states the change as `14:00 → Flexible`. The fingerprint already covers `time`, so stale detection needs no change.
- **Co-pilot.** Its own `update_stop` already accepts `time: null`; confirm it now clears, and that its tests say so.

**Orchestrator:** Opus 5.5 at high effort. Two Sonnet subagents, one on backend and one on frontend, since the files do not overlap. The update-path change touches every stop edit in the app, which is why this is not a medium-effort wave.

**Done when:** backend and frontend suites and the build are green; in a real browser at 375px and desktop a timed stop is made Flexible and a Flexible stop is given a time, with its note, photo and pin unchanged in the database before and after; a booking-linked stop's time is not editable; a note-only edit and a drag-reorder leave every time untouched; a real MCP client makes a stop flexible through preview and apply.

**COMPLETE 2026-12-21** on branch `plan39-w3b`, cut from `main` at `0e43cbd`. Not merged, not pushed, not deployed; Deploy A ships it with W1, W2 and W3.
- **Root cause.** `resolveUpdateTime` in `services/stops.js` applies one rule (D-39-18 marker): an absent `time` is kept, `null` clears it to SQL `NULL`, `"HH:MM"` sets it, and anything else, `""` included, is a 400. It is validated before any lookup. `STOP_TIME_RE` is the one copy of the pattern; `itineraryOps.js` imports it.
- **Second root cause, same bug class, found in review.** `resolveLocationForStop` compared the query built from the update (the title, when nothing else was sent) with the stored `location_query`. On any stop where those differ, every note, time, photo or day-move edit looked the title up again. On a resolver-cache hit that rewrote the pin and the stored query. The 2026-12-20 production backup holds 4 unlinked stops like this (e.g. "Chaotianmen Square" / "Chongqing Chaotianmen Square", whose title is in the cache), and every MCP stop added with its own `locationQuery` (D-39-3) is one. Now only a `title`, `locationQuery`/`location` or `resolvedName` sent in this update can re-resolve. A title change re-resolves as before. A day move no longer re-resolves; before, only such divergent stops did, by accident.
- **Caller audit.** The only REST caller is `PATCH /api/stops/:id`. In the app, `onUpdate` sends `{ note }` (note save), photo fields (photo swap), `{ dayId }` (move) and pin fields (Map correction), none with `time`; the new time control sends exactly `{ time }`. Drag-reorder uses `reorderStops`, which writes `sort_order` only. The co-pilot and the MCP reach `resolveUpdateStopData` through `itineraryOps`. The MCP cannot send an unintended `null` because `stripNullOptionals` runs first. Booking sync writes its stop with its own `UPDATE` and never calls `writeUpdateStop`. Tests pin each path.
- **App.** On an open, unlinked `StopCard` or `TransitStop` the time is a DM Mono button with a dotted cream-mute underline and a 44px hit area. It opens `StopTimeEditor` directly below: a native time input (16px so iOS does not zoom), `Set`, `Flexible` (only when there is a time) and `Cancel`, on a solid `--ink-deep` tray so it reads over any photo. Enter saves and Escape cancels. A failed save keeps the editor open, and the error goes to the shared banner. No gold, no motion. Collapsed and booking-linked cards render exactly as before.
- **MCP.** `update_stop` and `add_stop` accept `time: "flexible"`, translated to the internal `null` after `stripNullOptionals`. A wire `null` or an absent field still means unchanged. The preview names each change as `14:00 → Flexible` / `Flexible → 09:00`, and each update descriptor carries `time: { from, to }`. The schema and description say so, and the W2 "cannot clear" sentence is gone from `docs/ENGINEERING.md`. The co-pilot's `invalid_time` text is byte-identical. The MCP's says `24-hour "HH:MM", or "flexible" for no time`.
- **Co-pilot.** Its `update_stop` `time: null` now clears, with a test. Nothing else changed.
- **Tests.**
  - Backend: 59 files and 1,594 tests pass (13 skipped). The baseline was 58 files and about 1,565. New: `tests/stopTimeUpdate.test.js`, plus a block in `tests/mcpItineraryDraft.test.js`. The re-resolve test was shown to fail before the fix (5 of 22).
  - Frontend: 59 files and 554 tests pass, against 58 and 533. New: `StopTimeEditor.test.jsx`, plus blocks in the two card test files. The build is green.
- **Browser.** Browser pane, against the worktree servers on a copy of the dev database, trip "MCP QA", with a full `stops` row diff after every step:
  - At 375px: Fushimi Inari 09:00 → Flexible → 10:15, and the transit stop 12:00 → Flexible.
  - At 1280px: Fushimi 10:15 → 08:30 (with Enter) → Flexible, and the transit stop Flexible → 12:00.
  - Each step changed `time` only. Note, photo, pin and every other column were identical.
  - A note-only edit changed `note` only. A drag-reorder changed `sort_order` only.
  - An open linked hotel card shows its time as plain text.
  - Every PATCH returned 200.
- **Real client.** MCP Inspector `--cli` 2.6.0 ran on the same copy. One draft set Yasaka Shrine to `"flexible"` and Fushimi to `"09:00"` with `note: null`. The preview read `updates "Yasaka Shrine" (14:00 → Flexible), "Fushimi Inari Taisha" (Flexible → 09:00)` and wrote nothing. Apply changed the two times only, and Fushimi's note was kept. The replay returned `Already applied earlier`.
- **Not verified.** A real phone, where the owner's pass covers the iOS wheel and Android clock pickers. The pane types time segments by key presses only.
- **Found, not changed.** These are recorded for the owner.
  - `note` keeps its `??` shape. `null` is a no-op and `""` clears to `''`, as the MCP's `""` convention relies on.
  - The REST `createStop` stores `input.time || null` without a format check.
  - The co-pilot prompt's timing rule ("Set time to null unless…") was written for adds. Read against `update_stop` it could make the model clear a time it meant to leave alone. No production proposal has done so, and the co-pilot preview shows `TIME → flexible` before apply.

**Orchestrator, as run:** Opus 5.5 at high effort, with two Sonnet subagents, backend and frontend, in parallel. The orchestrator found the re-resolve defect in review and added the editor's tray after the 375px pass.

### W4 — Delete several bookings in one draft, and the sightseeing note (D-39-19, D-39-14)

Re-scoped by the owner on 2026-12-21. `retire_booking` (D-39-10) is not built. The London acceptance run is the owner's own run on production, checked by the orchestrator afterwards.

- **`prepare_delete` takes a list.** Input `bookingIds` (1 to a limit kept in one constant and published in the schema), all on one trip; a list spanning trips is refused in the preview with the reason. The existing single `bookingId` input keeps working, since live clients already send it, and it produces the same draft a one-item list does. `deleteExpenseIds` stays one flat list, and each id must be linked to one of the named bookings.
- **Preview.** One entry per booking: its title, type and date, the stops that go with it, its documents, its linked expenses. All problems are reported in one pass. The summary states facts only and never instructs the client (D-29-4).
- **Apply.** One transaction for the whole list (D-28-3). The fingerprint composes the existing per-booking delete fingerprint over every named booking, so a change to any of them between preview and apply returns `stale` and nothing is deleted. Replay returns `already_applied`.
- **No schema change.** `mcp_drafts.target_json` already holds the target; a delete draft stores the list there. Drafts that are pending at deploy time hold the old single-booking shape and must still apply.
- **The info note (D-39-14).** `prepare_draft` adds an `info` issue to an `other` booking with no confirmation reference, provider or attachment, stating that Trippy keeps places to visit as itinerary stops. It never blocks the draft. The `prepare_draft` and `prepare_itinerary_draft` descriptions state which kind of thing each tool holds.
- **Cost boundary.** No model call and no Discovery kick; `tests/mcpCostBoundary.test.js` keeps covering every tool.

**Orchestrator:** Opus 5.5 at high effort. One Sonnet subagent on backend. A destructive path on real data warrants the stronger reviewer.

**Done when:** the backend suite is green; a real MCP client deletes three bookings of mixed types through one preview and one apply on a copy of the dev database, with their stops, documents and expense links checked in the database before and after; a replay returns `already_applied`; a booking edited between preview and apply returns `stale` and deletes nothing; a single-`bookingId` call still works; a draft prepared by the old code applies under the new code; a sightseeing-style `other` booking previews with the info note and a real reservation does not.

**Deploys.** A: W1 + W2 + W3 + W3b together (migration 041), live 2026-12-21. B: W4, no migration.

---

## 6. Acceptance scenario — London Citywalk, 24 January 2027

Driven through a real MCP client against a production copy, then by the owner on production.

1. `get_trip` with `stops` and `bookings` shows the seven sightseeing `other` bookings and their linked stops, and marks the hotel stop as booking-linked.
2. One `prepare_itinerary_draft`: seven `retire_booking`, about fourteen `add_stop` (each with a `locationQuery` where its title is not a single place; no transit stops, with the two Tube journeys written at the top of the note of the stop each leads to; photography instructions and walking directions in notes; a sunset-timed stop), and one `order_day`.
3. The preview names all seven bookings and all new stops, shows each booking's stored notes with a loss warning, reports every new stop as `pinned`, and has no blocker. If one reports `no_pin`, the assistant corrects its `locationQuery` and prepares again before anything is applied.
4. `apply_draft` completes in one transaction.
5. Afterwards: zero `other` sightseeing bookings on the trip; about fourteen native stops on the day in the requested order, every one with a pin, around the untouched EK007 and Citadines Barbican stops; every flight and hotel booking row byte-identical to before; every expense row unchanged; attachments and document facts unchanged.
6. In the app at 375px: notes keep their line breaks, links are tappable, Navigate opens the right place, the Tube directions read clearly at the top of the Tower Bridge stop's note, and Logistics lists only the four flights and the hotel.
7. A second `apply_draft` returns `already_applied` and writes nothing.

---

## 7. Test strategy

- **Unit, operations:** every action and every refusal: a booking-linked target, an id from another trip, two operations on one stop, an `order_day` that omits or repeats a stop, an unknown key, each limit in D-39-6 with all violations reported in one result.
- **Unit, `retire_booking`:** one test per condition of D-39-10, including a flight, a hotel, an `other` booking with a linked expense, with an attachment, with a confirmation reference, and with `importedFrom`.
- **Regression:** the co-pilot proposal suite unchanged after the extraction (D-39-7).
- **Integration, drafts:** idempotent replay, expiry, `stale` after an in-app note edit and after an in-app reorder, a fingerprint change during the resolve phase caught inside the transaction, and full rollback when a late operation fails.
- **Cost boundary:** a test asserts that no Anthropic call and no `kickBackgroundGeneration` is reachable from any MCP tool. The suite already fails on any non-loopback request.
- **Migration:** 041 applied in order to a copy, row counts and applied `result_json` values equal before and after.
- **Host compatibility:** the Plan 29 contract tests extended to the two new tools and the new draft kind.
- **Real client:** Claude Code and MCP Inspector `--cli`, per the Plan 28 technique.
- **Browser:** §3.5 at 375px and desktop, plus the share page.

---

## 8. Affected files

**Backend**
- `backend/src/services/itineraryOps.js` (new)
- `backend/src/services/copilotProposals.js`, `copilotGrounding.js`
- `backend/src/services/mcp/tools.js`, `apply.js`, `drafts.js`, `validate.js`, new `itineraryDraft.js`
- `backend/src/services/stops.js` (the descriptor switch, F-39-24)
- `backend/src/db/migrations/041_mcp_itinerary_drafts.js`
- tests alongside each

**Frontend**
- `frontend/src/components/timeline/NoteText.jsx` (new), `StopCard.jsx`, `TransitStop.jsx`
- `frontend/src/pages/ShareViewPage.jsx`
- `frontend/src/index.css`

**Docs**
- `docs/ENGINEERING.md` (Hosted MCP section, transit rendering line, next migration number)
- `docs/DECISIONS.md`
