# Implementation Plan 40 — Logistics Journeys and Booking Details

**Status:** 2026-12-21 — **WRITTEN, awaiting owner approval.** Owner rulings D-40-1 … D-40-6 were given in the planning discussion on 2026-12-21 and are recorded in §2 and in `docs/DECISIONS.md`. Design decisions D-40-7 … D-40-14 are proposed with this plan and stand once it is approved. No code changed. Production access was read-only (the London trip's bookings, stops, attachments and document reads). W0 is next.

**Origin.** The owner's real trip "London Business Trip" (2027-01-23 → 2027-01-29) was added by his assistant, Edward, over the MCP from two documents: an Emirates ticket receipt and an Egencia itinerary. In the app the four flights show as four unrelated cards with no airline on three of them, no terminals, no layovers, and nothing of the seat, cabin or baggage the documents state. The Plan tab shows each flight as a tile of three strings.

**Scope in one sentence:** every booking type gets one shared set of named details that all three entry routes can fill, connecting legs are shown as one journey in Logistics and in Plan, and the detail sheet shows everything Trippy holds, with nothing shown for a detail it does not hold.

**Not in scope.**
- No stored link between bookings and no manual link or unlink. Journeys are worked out by rule (D-40-1).
- No pairing of an outbound journey with its return. They are two journeys.
- No change to stop rows, map segments, trip health or the geography ladder. A leg keeps its own stop row (D-40-11).
- No price on a booking. Costs stay in Expenses (Plan 19: "Bookings never gain a price column").
- No passenger or traveller list.
- No model call on the MCP path (D-39-4 stands) and no flight lookup started from it.
- No "document missing" badge, icon or warning anywhere in the app (D-40-4).
- No change to Edward. His rule against sending the owner's files to a service is his own, in his own repository (O-40-4).
- The Today tab is not redesigned here (O-40-5).

---

## Bottom line, in plain language

**What you see today.** Your trip to London is two journeys, each with a change in Dubai. Trippy shows four separate flight cards. Three have no airline name. None shows a terminal, a seat or the layover. Tap a card and the sheet repeats the card. In Plan, the flight is a small box reading `DXB • LHR • DEMO01`.

**What changes.**
- Logistics shows "Singapore → London, 1 stop in Dubai, 2h 10m" as one card with both flights inside it.
- Tapping a flight shows what Trippy knows about it: airline, both terminals, cabin, seat, aircraft, baggage, ticket number.
- Plan shows the journey once on the day you leave, and a short arrival line on the day you land.
- An assistant has named places to put each of these details, so it no longer has to guess or drop them.
- Lookup Flight fills in the terminals it already fetches.
- A booking with few details looks finished. Trippy never shows an empty row or a warning for something it was not given.

**Cost.** No migration. One shared details list used by the MCP, the import reader and the manual form. One new derived list on the trip's bookings (journeys). New layouts for the journey card, the detail sheet and the Plan row, approved as a mockup before they are built. The import reader's prompt changes, so it is re-measured on the eval harness (a small paid run). No model call is added anywhere.

---

## 1. Validated facts (do not re-derive)

- **F-40-1 — What production holds for the London trip (read-only, 2026-12-21).** Trip `d2b779db883704703885716e23a61a4a`: 4 flights and 1 hotel, all created 2026-12-16 over the MCP, all with confirmation `DEMO01` (flights) or `00000SH000000` (hotel).
  - EK 355 (edited by the owner with Lookup Flight): `details_json` has `airlineName: "Emirates"`, `carrierCode`, `flightNumber`, `aircraft`, the full AeroDataBox `providerPayload`, plus `seat`, `class` and `transfer` from the assistant. `terminal_or_station` is `NULL`, although `providerPayload.departure.terminal` is `"1"` and `providerPayload.arrival.terminal` is `"3"`.
  - EK007, EK010, EK352 (untouched): `details_json` is only `{ seat, aircraft, class }` (EK352 also `transfer`). No `airlineName`, no `carrierCode`, no `flightNumber`. `origin` and `destination` are bare codes (`DXB`, `LHR`). Only EK010 has a terminal (`North`).
  - Hotel: `details_json` has `room` and `notes` from the assistant, plus the Places fields.
  - `origin_tz` and `destination_tz` are set on all five.
- **F-40-2 — No document reached Trippy.** The trip has 0 rows in `booking_attachments` and 0 rows in `document_fact_reads`. The container log for 2026-12-16 no longer exists (the container was rebuilt on 2026-12-21), so whether an upload was attempted is unknown.
- **F-40-3 — What the two source documents state and Trippy does not hold.** Airline name; departure and arrival terminal for every leg; layovers (2h 10m and 2h 45m); flight durations; baggage (`40Kgs` on the ticket, `1 bag included` on the itinerary); check-in opening time per leg; ticket number; frequent-flyer number; the agent's reference `AGENT1`; the change and refund rule "Before 23 Jan, 2027 1:00 PM"; the hotel cancellation cut-off. The ticket's seat for EK 352 (`06K`) is older than the stored `10F`: the owner changed the seat after the ticket was issued, and the stored value is right.
- **F-40-4 — A booking has no named flight details.** `bookings` columns are `id, trip_id, type, title, confirmation_ref, booking_source, start_datetime, end_datetime, origin, destination, terminal_or_station, details_json, created_at, show_in_itinerary, origin_tz, destination_tz` (migrations 003, 009, 010). `terminal_or_station` is the departure side only. Everything else lives in free-form `details_json`. The keys the manual form writes are in `frontend/src/components/logistics/bookingForm.js:116-151`: flight `carrierCode, flightNumber, departureDate, airlineName, originCity, destinationCity`; train, bus and ferry `trainNumber, originStation, destinationStation, originCity, destinationCity, seatClass`.
- **F-40-5 — The MCP gives an assistant no key names.** In `prepare_draft` (`backend/src/services/mcp/tools.js:460-524`) a booking's only home for extras is `detailsJson`, described as "Free-form extras (seat, room type, lat/lng if known)." Airline, cabin, terminals on arrival, baggage and ticket number are named nowhere. The server does no enrichment: `normalizeFlightDetails` (`backend/src/services/importer.js:157-163`, called at `backend/src/services/mcp/validate.js:239`) only splits a designator found in `detailsJson.flightNumber`. It does not read the title, which is why `EK007` was stored with no carrier code.
- **F-40-6 — The import reader has more named keys than the MCP, and still not these.** `EXTRACTION_OUTPUT_SCHEMA` (`backend/src/services/claude.js:256-396`) requires 16 string keys in `details`, among them `carrierCode`, `flightNumber`, `airlineName` and `seatClass`. It has no terminal on arrival, seat, cabin, baggage, ticket number or aircraft. Under D-34-5 a new key must be a required string where `""` means "not given".
- **F-40-7 — Lookup Flight drops the terminals it fetches.** `normalizeAeroDataBoxFlight` (`backend/src/services/lookups.js:459-494`) returns `departureTerminal`, `arrivalTerminal`, `departureGate` and `arrivalGate`. `handleFlightLookup` (`frontend/src/components/logistics/AddBookingModal.jsx:130-176`) sets `terminalOrigin: current.terminalOrigin` (`:156`) and never reads either terminal.
- **F-40-8 — There is no airline-code table.** Neither `frontend/src` nor `backend/src` maps `EK` to "Emirates". The name comes only from AeroDataBox or from the import reader's `airlineName`. An airport table does exist on both sides (`cityFromIata` in `frontend/src/utils/airports.js:259` and `backend/src/utils/airports.js:151`).
- **F-40-9 — Nothing links two bookings.** No table, column or code path is a journey, leg, connection or layover. The only cross-booking signal is the MCP info issue `multi_leg_detected` (`validate.js:471-489`), raised when two bookings in one draft share type and confirmation reference, and nothing about it is stored. No decision marker and no `docs/DECISIONS.md` entry rules on grouping. "One booking per leg" comes from Plan 2A ("one object per leg/stay") and Plan 28 I-28-C, as a storage shape.
- **F-40-10 — Logistics draws one card per booking.** `groupBookings` (`frontend/src/pages/LogisticsTab.jsx:37-44`) groups by type; sections render flight, hotel, other, train. Order within a section is the backend's `ORDER BY COALESCE(start_datetime, end_datetime, created_at), created_at` (`backend/src/services/bookings.js:97`). The flight card (`FlightBookingCard.jsx` through `TicketStubCard.jsx`) shows the airline eyebrow, two airport codes, the flight number or the title, both times, the reference, a cost line, condition lines and a paperclip. It shows no terminal, aircraft, cabin, seat or duration.
- **F-40-11 — The detail sheet is one generic layout and shows no details.** `LogisticsTab.jsx:311-399` renders type, title, Start, End, Origin, Destination and Reference as raw strings, then Documents, Conditions (D-37-5) and Costs, for every booking type. It reads nothing from `detailsJson` and not the terminal. It is a hand-built `fixed inset-0` overlay and does not use `ModalShell`.
- **F-40-12 — The Plan tile is built from three strings.** `inferBookingStop` (`backend/src/services/stops.js:785-821`) gives a flight, train or ferry a `transit` stop whose title is the booking title and whose note is `[origin, destination, confirmation_ref].join(' • ')`. `TransitStop.jsx` renders that stop and receives no booking. Trip `bookings` are already in `TripPage`'s outlet context, and a stop carries `bookingId` (`backend/src/services/trips.js:53`).
- **F-40-13 — The transit tile does not match the written design rule.** `docs/ENGINEERING.md` says transit stops have "no card and no photo; render as subordinate inline itinerary text". `TransitStop.jsx` renders a bordered `timeline-card` (also recorded as F-39-15).
- **F-40-14 — A booking's stop is locked and private.** The app's stop routes refuse edits of a booking's own stop, and Remove turns the booking's show-in-itinerary off (D-39-20). The public share nulls the note of a booking-linked stop (`backend/src/services/share.js:65-73`) and returns no bookings.
- **F-40-15 — Document facts never hold a seat or a cabin, by design.** The fact reader's rule 10 (`claude.js:1207`) excludes the booking's own identity and schedule. Baggage is read as an `allowance` and a check-in time as a `window` or `deadline`. D-37-14 forbids filtering facts at display.
- **F-40-16 — Edward can send a file and is told not to.** His workbench (`Desktop\meet-edweird\backend\services\graph\tools\workbench.py`) has a shell, `curl`, public internet and the owner's shared folders read-only under `/folders`. His manual says never to upload a file from `/folders` to a website or service on his own initiative. Whether a file attached in his chat reaches the workbench was not checked.
- **F-40-17 — Decision markers near this code.** D-28-3, D-28-5, D-28-9, D-28-10 (MCP booking drafts); D-29-3 (a `null` optional means absent); D-29-4 (MCP text states facts, never instructs); D-34-4, D-34-5 (extraction schema); D-37-5, D-37-7, D-37-14 (document facts); D-38-3 (file provenance); D-39-4 (no model call on the MCP path); D-39-18, D-39-20 (a booking's stop); Plan 3 D6 (live flight fields are optional); Plan 18 D1 (tap-outside close stays off).
- **F-40-18 — A side finding.** The default for "show in itinerary" disagrees for bus and ferry: the backend's `defaultShowInItinerary` (`bookings.js:83-88`) gives 0, the form's (`bookingForm.js:61-65`) gives true (O-40-3).

---

## 2. Decisions

### Owner rulings, 2026-12-21

- **D-40-1 — A leg stays one booking, and Trippy joins legs into a journey by rule.** Nothing is stored and nothing is linked by hand. Lookup, live status and a seat per leg all need the leg to remain its own booking. The rule is in §3.2.
- **D-40-2 — Plan shows a journey once, on the day it departs, and an arrival line on the day it lands.** The arrival is what the day is planned around. A connection's later legs do not get rows of their own.
- **D-40-3 — Baggage is a booking detail; check-in times come from the document reader.** The reader already handles deadlines and windows and quotes its source, so a check-in time is a Condition, not a typed field.
- **D-40-4 — A booking without a document is stated to the assistant and never flagged in the app.** Many bookings have no document, a manual one for example. The MCP result says how many documents a booking has, as a fact (D-29-4). The app shows no badge, icon, warning or reminder for a booking that has none.
- **D-40-5 — A detail Trippy does not hold takes no space.** Bookings differ in how much is known: a low-cost flight may have no seat and no checked bag. No empty row, no "not provided", no dash, no completeness meter. No detail is ever required, by the app or over the MCP, and a missing optional detail is never reported as a problem. Every layout is checked at its sparsest and its fullest.
- **D-40-6 — The airline's name comes from whoever read the booking.** The assistant, the import reader or Lookup Flight supplies it. A bundled code table is a fallback for a booking that has only a code. When both miss, the flight number stands alone. Nobody maintains the table as a duty, and a supplied name always overrides it.

### Design decisions (approved with this plan)

- **D-40-7 — A typed detail wins over a document.** A document can be older than the booking, as the EK 352 seat shows (F-40-3). Reading a document never changes a booking field. This is already how facts work (F-40-15); it is written down so no later wave "syncs" fields from documents.
- **D-40-8 — One details list, in one module.** `backend/src/services/bookingDetails.js` defines, per booking type, the named detail keys, each with a label and a one-line description. The MCP schema, the extraction schema, the booking mapper and the frontend all read from it (the frontend through the API response and a mirrored constant covered by a test that fails when the two differ). The list is in §3.1.
- **D-40-9 — `detailsJson` stays the one field, with its keys published.** The MCP schema lists the named keys under `detailsJson` with descriptions, so they appear in `tools/list`. A second field beside it would give two homes for one fact. A key that is not in the list is stored and not shown, and the preview carries one `info` issue naming those keys as stored and not shown. Free text an assistant wants the owner to read goes in `note`, which is shown.
- **D-40-10 — Journeys are derived output, never persisted.** The trip's bookings response gains `journeys`, computed by one backend function from the bookings. It follows the `destinationsGeo` precedent (Plan 22): additive, read-only, no migration.
- **D-40-11 — Stop rows do not change; the Plan timeline folds them.** Each leg keeps its booking-linked `transit` stop, because map segments, trip health and the geography ladder read those rows. The timeline renders the first shown leg's stop as the journey row and does not render the other legs' stops. The arrival line is drawn from the journey, not from a stop.
- **D-40-12 — The departure terminal stays in its column; the arrival terminal is a detail.** `terminal_or_station` keeps its meaning. `arrivalTerminal` is a named detail. Display formats both through one helper (`"3"` → `T3`, `"North"` → `North Terminal`).
- **D-40-13 — The extraction schema gains the new keys as required strings.** Under D-34-5, `""` means not given. The prompt and schema change is measured on the eval harness before it ships (W0, O-40-2).
- **D-40-14 — Remove on a journey row hides every leg.** It follows D-39-20: Remove turns show-in-itinerary off for each leg of the journey, after a confirmation that names them. Ticking any leg again in Logistics brings the journey row back. A journey row is shown when at least one of its legs is shown, and always describes the whole journey.

---

## 3. Design

### 3.1 The details list (D-40-8)

All keys are optional strings. Keys in *italics* exist today.

| Type | Keys |
|---|---|
| flight | *`airlineName`*, *`carrierCode`*, *`flightNumber`*, `operatedBy`, `arrivalTerminal`, `cabin`, `seat`, `aircraft`, `baggage`, `ticketNumber`, `loyaltyNumber` |
| train, bus, ferry | *`trainNumber`*, *`originStation`*, *`destinationStation`*, *`seatClass`*, `coach`, `seat`, `ticketNumber` |
| hotel | `roomType`, `board`, `phone` |
| every type | `agentReference`, *`note`* |

- `cabin` holds the cabin and fare name as printed ("Business Flex"). `baggage` holds the allowance as printed ("40 kg", "1 bag included").
- `agentReference` is a travel agent's own reference (`AGENT1`), separate from the airline's or hotel's confirmation.
- `aircraft` written by Lookup Flight and by an assistant use the same key.
- Keys Trippy writes for itself (`providerPayload`, `lookupStatus`, `importedFrom`, Places fields, city and country keys) are not in the list and are never shown as details.

**Airline name (D-40-6).** One backend helper resolves it in this order: stored `airlineName`; the bundled table by `carrierCode`; none. The booking mapper returns the resolved name, so the cards, the sheet and the Plan row agree. On write, when a flight has no `flightNumber` detail, the designator is parsed from the title (`EK007` → `EK`, `007`), which closes F-40-5's gap.

### 3.2 Journeys (D-40-1, D-40-10)

`deriveJourneys(bookings)` in `backend/src/services/journeys.js` returns `[{ id, type, legIds, origin, destination, departsAt, arrivesAt, layovers: [{ place, minutes }] }]`. `id` is the first leg's booking id.

Two bookings are consecutive legs of one journey when all of these hold:
1. Same trip and same type, and the type is flight, train, bus or ferry.
2. Same confirmation reference, and it is not empty.
3. The later leg's origin is the earlier leg's destination. Flights compare airport codes; other types compare station, then city, case-insensitively.
4. The earlier leg has an arrival time, and the later leg departs between 0 minutes and 24 hours after it. Both times are wall-clock at the same place, so they compare directly.

A booking that joins nothing is a journey of one leg. An outbound and its return fail rule 4 and are two journeys. A different airport on the way back (Heathrow in, Gatwick out) changes nothing. Two separate tickets that the traveller connects by themselves fail rule 2 and stay separate; that is the accepted cost of D-40-1.

A leg's duration is computed from `start_datetime` in `origin_tz` and `end_datetime` in `destination_tz`, and is absent when either zone is missing.

### 3.3 Logistics

- Within the flight and train sections, a journey of two or more legs is one card, in the position of its first leg. A one-leg journey is the card it is today, with the new details.
- The journey card carries the whole route, the stop count and each layover with its place and length, and its legs. The layout is settled in W2.
- Tapping a leg opens that leg's sheet. Edit and delete act on one booking, as today.
- The sheet is rebuilt per type on `ModalShell` (F-40-11), keeping Plan 18 D1. It shows the schedule with terminals, the leg's place in its journey, every named detail the booking holds, then Documents, Conditions and Costs in the D-37-5 order. A hotel's sheet shows room, board and phone the same way.
- The booking form gains the new fields for its type in one collapsed "More details" group, so the short path stays short.
- Lookup Flight fills the departure terminal and `arrivalTerminal` (F-40-7).

### 3.4 Plan (D-40-2, D-40-11, D-40-14)

- **Journey row.** On the departure day, in the first shown leg's stop position: airline and flight numbers, origin and final destination with times, the day offset on arrival, each connection with its layover, and the departure terminal, cabin and seat when held.
- **Arrival line.** On every later day the journey touches, one derived line: the arrival ("Arrive London Heathrow T3 · 07:10") on the last day, and an in-transit line on a day between. It is placed by its time among the day's timed stops, is not draggable, and is not a stop.
- A one-leg flight that lands on a later day gets an arrival line too.
- The row replaces the `origin • destination • reference` note for bookings. The stop's stored note is unchanged, so the map and the co-pilot read what they read today.
- The public share is unchanged: it has no bookings, so it keeps showing a leg's title and time (F-40-14).
- W2 decides whether the row follows the written rule (inline text, no card) or the owner re-rules it (F-40-13).

### 3.5 What an assistant sees (D-40-4, D-40-9)

- `tools/list` shows the named `detailsJson` keys per type.
- `get_trip` returns each booking's named details, its resolved airline name, its `documentCount` and the trip's `journeys`. Document facts stay out (D-37-7).
- `apply_draft`'s result states each created booking's `documentCount`. It is a number and nothing else.

---

## 4. Open items

- **O-40-1 — The fallback airline table's source.** OpenFlights' `airlines.dat` is published under the Open Database License. Wikidata's airline designators are believed to be CC0; that was not confirmed. W0 picks one, records its licence and date, and writes the one-off script that generates the bundled table. If neither is usable, there is no table and W1b fills existing bookings by a one-off lookup instead; D-40-6 holds either way.
- **O-40-2 — The extraction change must not cost accuracy.** W0 adds the new keys to a copy of the schema and runs the extraction eval set, comparing against the current scores and checking schema compile time (D-34-5).
- **O-40-3 — Bus and ferry "show in itinerary" defaults disagree (F-40-18).** Which side is right is an owner ruling. Not changed until ruled.
- **O-40-4 — Edward's side.** A standing ruling in his repository that a booking's own source document may be sent to Trippy when the owner asks him to add that booking, and a check of whether a chat attachment reaches his workbench. Not part of this plan. If chat attachments cannot be sent, a "document text" route into Trippy is a candidate for a later plan.
- **O-40-5 — Today tab.** It keeps reading stop rows and is unchanged. Whether Today should show a journey is a later question.

---

## 5. Waves

### W0 — Verification

- O-40-1: choose the table source or drop the table.
- O-40-2: measure the extraction schema with the new keys.
- Run `deriveJourneys`' rule by hand against a production copy: list every trip's flights and trains and the journeys the rule would form, and read the list for a wrong join or a missed one.
- List every distinct `details_json` key in production, so W1b's mapping covers real data.

**Orchestrator:** Opus 5.5 at high effort, no coding subagent. The work is measuring and reading real data.

**Done when:** both open items have a recorded answer, the journey list is in this plan with any surprise ruled on, and the key list is recorded.

### W1 — Record

- `bookingDetails.js` and the mirrored frontend constant with its drift test (D-40-8).
- MCP: published `detailsJson` keys, the unknown-key info issue, title parsing for the designator, `documentCount` and named details in `get_trip`, `documentCount` in the apply result (D-40-4, D-40-9). `tests/mcpCostBoundary.test.js` stays green.
- Import reader: the new required keys and prompt lines (D-40-13).
- Airline resolution in the booking mapper, with the table if W0 kept it (D-40-6).
- Lookup Flight fills both terminals (F-40-7). The booking form gains "More details".

**Orchestrator:** Opus 5.5 at high effort. Two Sonnet subagents: one on `backend/` (details module, MCP, extraction, mapper), one on `frontend/` (form, lookup). They share no file.

**Done when:** backend and frontend suites are green; a real MCP client reads the keys in `tools/list` and creates a flight with them; an import of the Emirates PDF returns terminals, cabin, seat and baggage; Lookup Flight on a saved flight fills both terminals in the browser at 375px.

### W1b — Backfill

- One idempotent script: parse the designator from the title where missing; copy terminals out of a stored `providerPayload`; rename the legacy keys found in W0 (`class` → `cabin`, `room` → `roomType`, `notes` → `note`); leave every other key as it is and list it.
- Dry run on a production copy, with the before-and-after of every changed booking read by the orchestrator. Then a backup, the real run, and the same read.

**Orchestrator:** Opus 5.5 at high effort, one Sonnet subagent for the script. The judgement is in reading the dry run.

**Done when:** the London trip's four flights each carry a carrier code, a flight number and a resolved airline name, EK 355 has both terminals, and a second run changes nothing. **Deploy A** ships W1 and W1b.

### W2 — Design

- One mockup file in `docs/superpowers/mockups/`: the journey card, a one-leg flight card, the per-type sheet (flight, train, hotel, other) and the Plan journey row with its arrival line.
- Each shown at 375px and desktop, at its sparsest (a low-cost flight: route, times, reference) and its fullest (the London data).
- Built on `frontend/src/index.css` tokens only, and on the obsidian booking-card material Plan 16 set.
- F-40-13 is put to the owner with the two options drawn.

**Orchestrator:** Fable 5.2 at high effort, no coding subagent. This wave is design judgement, and the mockup is the deliverable.

**Done when:** the owner approves the mockup, and any ruling it needs is recorded as a D-40 decision.

### W3 — Logistics

- `journeys.js`, `journeys` on the bookings response and in `get_trip` (D-40-10).
- The journey card, the new details on every card type, and the per-type sheet on `ModalShell` (§3.3).

**Orchestrator:** Opus 5.5 at high effort. Two Sonnet subagents: `backend/` (journeys) first and small, `frontend/` (cards and sheet) against the approved mockup.

**Done when:** suites and build are green, and the London trip in a browser at 375px and desktop shows two journey cards with their layovers, each leg's sheet shows its details, and a sparse test booking shows no empty row.

### W4 — Plan

- The journey row, the arrival line, leg folding and Remove on a journey (§3.4, D-40-14).

**Orchestrator:** Opus 5.5 at high effort, one Sonnet subagent on `frontend/` (and the Remove route in `backend/` after it, in sequence).

**Done when:** suites and build are green; in a browser at 375px the London trip shows one row on 23 January, an arrival line on 24 January, one row on 28 January and an arrival line on 29 January; Remove hides both legs and a re-tick restores the row; the public share page is unchanged. **Deploy B** ships W3 and W4.

---

## 6. Acceptance scenario — London Business Trip

1. Logistics, Flights: two cards. "Singapore → London Heathrow, 1 stop, Dubai 2h 10m" with EK 355 and EK 007. "London Gatwick → Singapore, 1 stop, Dubai 2h 45m" with EK 010 and EK 352. Every leg says Emirates.
2. Tap EK 355: Terminal 1 to Terminal 3, Business Flex, seat 23K, Airbus A380-800. No row for anything not held.
3. Tap the hotel: its room type shows.
4. Plan, 23 January: one journey row. 24 January: "Arrive London Heathrow" at 07:10, and no separate EK 007 tile.
5. The owner attaches the two PDFs in Logistics: Conditions and the Due strip show the change deadline and the hotel cancellation cut-off; no booking field changes (D-40-7).
6. An assistant adds a low-cost flight with only a route, times and a reference: the preview reports no problem, and the card and sheet look finished.
7. No screen shows a missing-document mark for any booking.

---

## 7. Test strategy

- **Backend unit:** `deriveJourneys` against the London legs, an open-jaw return, a 25-hour gap, a missing arrival time, two tickets with different references, a train pair, and a single leg. Airline resolution in each of its three outcomes. Unknown-key reporting. Title parsing. The backfill script on a fixture, run twice.
- **MCP:** the cost-boundary test; `tools/list` snapshot of the published keys; `null` optionals (D-29-3).
- **Extraction:** the frozen schema test, and the eval harness run from W0 repeated on the shipped prompt.
- **Frontend unit:** every card and the sheet at sparsest and fullest; the frontend and backend detail lists agree; the timeline folds legs and places the arrival line.
- **Browser:** each wave's "done when", at 375px first.
- **Production:** read back the London trip after each deploy; the owner runs the signed-in pass from a click-script that starts with a full app restart.

---

## 8. Affected files

- New: `backend/src/services/bookingDetails.js`, `backend/src/services/journeys.js`, the airline table and its generator (if kept), the backfill script, the mockup file, the journey card and Plan journey row components.
- Changed: `backend/src/services/mcp/tools.js`, `mcp/validate.js`, `mcp/apply.js`, `services/claude.js`, `services/importer.js`, `services/bookings.js`, `services/stops.js` (Remove on a journey); `frontend/src/pages/LogisticsTab.jsx`, `components/logistics/*BookingCard.jsx`, `TicketStubCard.jsx`, `AddBookingModal.jsx`, `bookingForm.js`, `components/timeline/Timeline.jsx`, `TransitStop.jsx`.
- Docs: `docs/ENGINEERING.md` (bookings and Plan sections) and `docs/DECISIONS.md` as each wave ships.
- No migration. The next free number stays 042.
