# Implementation Plan 40 — Logistics Journeys and Booking Details

**Status:** 2026-12-22 — **CLOSED. Every wave is built and deployed (Deploy A `d852267`, Deploy B `8b5f277`), and the owner's signed-in production pass after Deploy B passed ("everything works"). The owner re-picked the Citadines address in that pass; read back in production it stores city and locality "London", so 24–27 January now read London from the hotel itself (F-40-20 closed).** Still open, each an owner ruling outside this plan's work: O-40-3 (bus/ferry show-in-itinerary default), O-40-4 (Edward's side), O-40-5 (Today tab), O-40-6 (co-pilot button above sheets). Earlier: **Deploy B LIVE (`8b5f277`: W3 + W4 + `1664a82`).** Read back in the container after the deploy: the London trip resolves London 23–28 January and Singapore 29 January (every day read Dubai before), two journeys with layovers of 130 and 165 minutes in Dubai, all four flights Emirates. See §5 Deploy B. Earlier: **W4 COMPLETE (committed on `main`, not pushed, not deployed). Every wave is built.** Plan shows each London journey once, as text, on the day it leaves, with an arrival line on the day it lands; Remove on a journey row hides every leg, and a re-tick brings the row back. Settled in W4: D-40-31 (a journey row navigates to where it lands), D-40-32 (a seat held on some legs only is named with its leg) and D-40-33 (a day's stop count leaves out folded legs); D-40-30 records the owner's ruling that a bare airport code reads as its city. Open: O-40-3 … O-40-6, all owner rulings, none blocking Deploy B. See §5 W4. Earlier: **W3 COMPLETE (committed on `main`, not pushed, not deployed; Deploy B ships W3 with W4 and `1664a82`).** Journeys are derived and shown as one card in Logistics, every leg's sheet shows its details on `ModalShell`, every sheet is obsidian, and the London trip reads London 23–28 January and Singapore 29 January on a production copy. Two decisions were settled in W3: D-40-28 (a leg's arrival country from its arrival zone) and D-40-29 (a sheet's actions in its footer). One open item was found: O-40-6 (the co-pilot button above sheets). See §5 W3. **W4 is next.** Earlier: **W3 SCOPE WIDENED (owner, 2026-12-21): the London trip's day headers read "Dubai" in production, and the three faults behind it are fixed in W3 (F-40-20 … F-40-22). The owner ruled how a journey moves a day's city: on the day it lands, at its final stop (D-40-27). This is the one change to the geography ladder in this plan; see "Not in scope". No code changed; production was read only. W3 is next.** Earlier: **W2 COMPLETE: the owner approved the mockup (`docs/superpowers/mockups/plan40-journeys-and-booking-details.html`; committed on `main`, not pushed; no product code changed). Eight decisions came out of it, D-40-19 … D-40-26: a transport entry in Plan is text; every sheet wears the obsidian material, which adds the `ModalShell` surface and a look at all twelve sheets to W3; and the six layout choices of the cards, the sheet and the Plan row. Nothing is open. W3 is next.** Earlier: **W1b COMPLETE and Deploy A LIVE (2026-12-21, `d852267`; the backfill applied in production, 9 bookings, a second run changed nothing). The owner's signed-in production pass is open. Open for W3: the flight card reads only the stored airline name (F-40-19). W2 is next.** The owner ruled D-40-18 while reading the dry run: a flight's cabin and its fare are two details. The split shipped in the details list, the import reader (re-measured, no regression) and the backfill; see §5 W1b. Earlier: **W1 COMPLETE (2026-12-21; committed on `main`, not pushed, not deployed). W1b is next; Deploy A ships W1 and W1b.** The details list, the MCP keys, the import reader's new keys, airline resolution, title parsing, Lookup Flight's terminals and the form's "More details" group are built and verified; see §5 W1. Decisions D-40-16 and D-40-17 were settled in W1. Earlier: **W0 COMPLETE (2026-12-21; no product code; nothing pushed or deployed).** O-40-1 answered: the fallback airline table comes from Wikidata (CC0), and its generator is `backend/scripts/generateAirlineTable.mjs`. O-40-2 answered: the 13 new extraction keys cost no accuracy on the 43-fixture eval set (479/479 critical fields, no refusal) and fill correctly on a four-leg flight document; cost per extraction rises about 21%; the eval spend was $1.76. The journey rule forms exactly the two London journeys and joins nothing wrongly in production. The `details_json` key list is recorded. All of it is in §4. **Q-40-1 ruled by the owner the same day (D-40-15: the backfill also moves `seatClass` and `transfer`). Nothing is open. W1 is next.** **APPROVED (owner, 2026-12-21).** Owner rulings D-40-1 … D-40-6 were given in the planning discussion on 2026-12-21 and are recorded in §2 and in `docs/DECISIONS.md`. Design decisions D-40-7 … D-40-14 were approved with the plan. No code changed. Production access was read-only (the London trip's bookings, stops, attachments and document reads). W0 is next.

**Origin.** The owner's real trip "London Business Trip" (2027-01-23 → 2027-01-29) was added by his assistant, Edward, over the MCP from two documents: an Emirates ticket receipt and an Egencia itinerary. In the app the four flights show as four unrelated cards with no airline on three of them, no terminals, no layovers, and nothing of the seat, cabin or baggage the documents state. The Plan tab shows each flight as a tile of three strings.

**Scope in one sentence:** every booking type gets one shared set of named details that all three entry routes can fill, connecting legs are shown as one journey in Logistics and in Plan, and the detail sheet shows everything Trippy holds, with nothing shown for a detail it does not hold.

**Not in scope.**
- No stored link between bookings and no manual link or unlink. Journeys are worked out by rule (D-40-1).
- No pairing of an outbound journey with its return. They are two journeys.
- No change to stop rows, map segments or trip health. A leg keeps its own stop row (D-40-11). The geography ladder keeps its five layers and their order; its transit layer reads journeys instead of single legs (D-40-27, added to W3 on 2026-12-21).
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
- **F-40-13 — The transit tile does not match the written design rule.** `docs/ENGINEERING.md` says transit stops have "no card and no photo; render as subordinate inline itinerary text". `TransitStop.jsx` renders a bordered `timeline-card` (also recorded as F-39-15). **Ruled 2026-12-21: text (D-40-19).**
- **F-40-14 — A booking's stop is locked and private.** The app's stop routes refuse edits of a booking's own stop, and Remove turns the booking's show-in-itinerary off (D-39-20). The public share nulls the note of a booking-linked stop (`backend/src/services/share.js:65-73`) and returns no bookings.
- **F-40-15 — Document facts never hold a seat or a cabin, by design.** The fact reader's rule 10 (`claude.js:1207`) excludes the booking's own identity and schedule. Baggage is read as an `allowance` and a check-in time as a `window` or `deadline`. D-37-14 forbids filtering facts at display.
- **F-40-16 — Edward can send a file and is told not to.** His workbench (`Desktop\meet-edweird\backend\services\graph\tools\workbench.py`) has a shell, `curl`, public internet and the owner's shared folders read-only under `/folders`. His manual says never to upload a file from `/folders` to a website or service on his own initiative. Whether a file attached in his chat reaches the workbench was not checked.
- **F-40-17 — Decision markers near this code.** D-28-3, D-28-5, D-28-9, D-28-10 (MCP booking drafts); D-29-3 (a `null` optional means absent); D-29-4 (MCP text states facts, never instructs); D-34-4, D-34-5 (extraction schema); D-37-5, D-37-7, D-37-14 (document facts); D-38-3 (file provenance); D-39-4 (no model call on the MCP path); D-39-18, D-39-20 (a booking's stop); Plan 3 D6 (live flight fields are optional); Plan 18 D1 (tap-outside close stays off).
- **F-40-18 — A side finding.** The default for "show in itinerary" disagrees for bus and ferry: the backend's `defaultShowInItinerary` (`bookings.js:83-88`) gives 0, the form's (`bookingForm.js:61-65`) gives true (O-40-3).

**The London trip's days read "Dubai" (reported by the owner 2026-12-21, after Deploy A; production read only).** Every day header of the trip, 23 to 29 January, reads Dubai. Replaying the live `deriveDayGeo` in the production container gives Dubai for all seven days on the live database and on the pre-Deploy-A backup (`trippy-pre-plan40-deployA-2026-12-21-070227.db`), so Plan 40's deploy did not cause it. The 03:00 nightly of 2026-12-21 resolves every day to London, but only by accident: EK 355's destination was then a bare `DXB` that nothing could read, so every day fell back to the seeded "London". Between 03:00 and 07:02 the owner re-ran Lookup Flight on EK 355 (destination `DXB - Dubai` plus the AeroDataBox payload) and re-picked the hotel through Places. Day 23 now takes "Dubai" from EK 355's arrival (layer 3), and every later day carries it forward (layer 4), because nothing on those days names London. Three faults:

- **F-40-20 — A UK hotel's city is dropped.** Google gave the Citadines Barbican `locality: null`, `adminAreas.aal2: "Greater London"`, `aal1: "England"`. "Greater London" matches no trip scope (the London scope has no bounds, so rule 1.5 cannot place the hotel's point either) and is not a known city, so `extractGeoFromBooking` demotes the city to `null` (`trips.js:386`). The hotel keeps only its country, and that decides 24 to 27 January. Likely cause, not yet checked against a live response: for UK addresses Google puts the town in `postal_town`, which `lookups.js` never reads (`extractLocalityFromAddressComponents`, `:196`; `extractCityFromAddressComponents`, `:177`). Of the 12 hotel and other bookings in production, this is the only one with the UK shape. Seven others have no `locality`: four older ones carry no Places fields, and three carry admin areas in a non-UK shape (two Shanghai hotels with `aal1: "Shang Hai Shi"`, the Kimpton Da An with `aal1: "Taipei City"`); whether those three resolve to a city was not checked here.
- **F-40-21 — A bare airport code gives no city.** `cityFromAirportString` (`backend/src/utils/airports.js:162`, mirrored in `frontend/src/utils/airports.js:268`) reads `LHR - London Heathrow` but returns `null` for `LHR` on its own, the shape the MCP stores. In production exactly three bookings have no city evidence at all: EK007 (`LHR`), EK010 (`DXB`) and EK352 (`SIN`), all on this trip.
- **F-40-22 — A connection counts as an arrival.** Layer 3 takes the last arrival of any leg that departs that day, so a two-hour change in Dubai becomes the day's city. Fixing F-40-21 alone would make this worse: EK010's `DXB` would become readable, and 28 January would read Dubai. F-40-21 and F-40-22 must ship together, and D-40-27 is how F-40-22 is fixed.

---

## 2. Decisions

### Owner rulings, 2026-12-21

- **D-40-1 — A leg stays one booking, and Trippy joins legs into a journey by rule.** Nothing is stored and nothing is linked by hand. Lookup, live status and a seat per leg all need the leg to remain its own booking. The rule is in §3.2.
- **D-40-2 — Plan shows a journey once, on the day it departs, and an arrival line on the day it lands.** The arrival is what the day is planned around. A connection's later legs do not get rows of their own.
- **D-40-3 — Baggage is a booking detail; check-in times come from the document reader.** The reader already handles deadlines and windows and quotes its source, so a check-in time is a Condition, not a typed field.
- **D-40-4 — A booking without a document is stated to the assistant and never flagged in the app.** Many bookings have no document, a manual one for example. The MCP result says how many documents a booking has, as a fact (D-29-4). The app shows no badge, icon, warning or reminder for a booking that has none.
- **D-40-5 — A detail Trippy does not hold takes no space.** Bookings differ in how much is known: a low-cost flight may have no seat and no checked bag. No empty row, no "not provided", no dash, no completeness meter. No detail is ever required, by the app or over the MCP, and a missing optional detail is never reported as a problem. Every layout is checked at its sparsest and its fullest.
- **D-40-15 — The backfill keeps every detail visible (ruled 2026-12-21 after W0, Q-40-1).** W1b also moves a flight's `seatClass` to `cabin` and a hotel's `seatClass` to `roomType`, and appends a `transfer` value to `note` as "Transfer: …". A flight's `originStation`/`destinationStation` stay where they are.
- **D-40-18 — A flight's cabin and its fare are two details (ruled 2026-12-21, while reading the W1b dry run).** `cabin` holds the cabin only, as printed (Economy, Premium Economy, Business, First); the new `fare` holds the fare type or booking class as printed, without the cabin ("Business Flex" → Business + Flex, "Economy (X)" → Economy + X). Amends §3.1 and the W1 descriptions. The import reader was re-measured on the change (§5 W1b).
- **D-40-19 — A transport entry in Plan is text, never a box (owner ruling 2026-12-21, on the W2 mockup; closes F-40-13).** The owner saw both drawn and chose text: "looks better and cleaner". A journey row, a one-leg booking row, the arrival line and a transit stop added by hand are each a few lines hanging off the timeline rail, with no border, no background and no gold. The written rule ("no card and no photo; subordinate inline itinerary text") stands as written, and `TransitStop.jsx`'s bordered tile goes in W4. The photo cards are then the only cards in a day.
- **D-40-20 — Every sheet wears the obsidian material (owner ruling 2026-12-21, on the W2 mockup; closes Q-40-2).** The owner found the shared sheet surface "dull" and "greyish", saw it drawn three ways and chose obsidian: "Satin still has that grey shade that I really dislike". It applies to every `ModalShell` screen, "so nothing looks out of place or inconsistent", not to the booking sheet alone. `ModalShell`'s panel takes `--obsidian-surface`, `--obsidian-border` and `--shadow-deep` in place of flat `--ink-surface` and `--ink-border`; its footer is transparent over an `--obsidian-divider` rule. No colour is added and the `--ink-surface` token keeps its value. Built in W3.
- **D-40-21 — A journey card is not one button.** Each leg row on the card opens that leg's sheet. The card's header (airline, route, times) opens nothing, because no single booking stands behind it. A one-leg flight card stays one button, as today. (Owner approval 2026-12-21, on the W2 mockup.)
- **D-40-22 — Cards show terminals, cabin and seat only.** Every other named detail a booking holds (fare, aircraft, baggage, the ticket and loyalty numbers, the agent reference, the note) is shown in the sheet, never on the card. (Owner approval 2026-12-21, on the W2 mockup.)
- **D-40-23 — The sheet's order.** The schedule first, top to bottom, each terminal beside its place. Then the large figures: seat, cabin and fare for a flight; class, coach and seat for a train. Then the reference and number rows. Then the note. Then Documents, Conditions and Costs in the D-37-5 order. A hotel is a check-in and a check-out with the nights between; any other booking is a when and a where. (Owner approval 2026-12-21, on the W2 mockup.)
- **D-40-24 — A flight's sheet links to the other leg of its journey.** The schedule continues into the layover, names the other flight and its far end, and opens that leg's sheet when tapped. (Owner approval 2026-12-21, on the W2 mockup.)
- **D-40-25 — The sheet's actions.** Attach and Edit sit in `ModalShell`'s fixed footer. Delete sits at the end of the sheet's content. Edit is not a gold button: the sheet's one gold is `ModalShell`'s eyebrow. (Owner approval 2026-12-21, on the W2 mockup.)
- **D-40-26 — Plan lists the seats when they differ along a journey.** A journey row shows one seat when every leg holds the same one ("Seat 23K") and all of them in leg order when they differ ("Seats 12K, 10F"), never the first alone. (Owner approval 2026-12-21, on the W2 mockup.)
- **D-40-27 — A journey moves a day's city on the day it lands, to its final stop (owner ruling 2026-12-21, on F-40-22).** Layer 3 of the geography ladder ("last same-day transit arrival") reads journeys (§3.2), not single legs. A journey counts on the date its last leg arrives, in the arrival's own time zone, and gives its final destination. A connection's airport is never a day's city. A journey whose last leg has no arrival time counts on its departure date, as every leg does today. The five layers and their order (D-26-2) do not change. On the London trip: 23 to 28 January read London (23 January from the seed, as before; 24 to 27 from the hotel once F-40-20 is fixed; 28 January carried forward, because the evening flight lands the next day) and 29 January reads Singapore. A same-day journey, such as a morning train to Hangzhou, changes the city that day, as now. The owner chose this over "on the day it leaves", which would have made 28 January read Singapore although the day is spent in London. It matches D-40-2: the journey row on the day you leave, the arrival line on the day you land.
- **D-40-28 — A transit leg's arrival country, when the booking stores none, is the country of its arrival time zone (settled in W3).** An MCP flight to a bare `SIN` stores no arrival city or country, only `destinationTz`, so D-40-27 alone gave 29 January "Singapore" with the hotel's `GB` carried forward. `countryCodeFromZone` (`utils/countries.js`) reads the platform's own region data, the source `factZone.js` reads the other way; a zone of more than one region gives no country. A stored `destinationCountryCode` always wins, and no zone table is kept.
- **D-40-29 — A sheet's actions sit in `ModalShell`'s footer; nothing inside a sheet paints a sticky bar of its own (settled in W3, under D-40-20).** Import's Extract and "Add N bookings" bars painted `--ink-surface` to hide the content under them, a grey band on obsidian. They moved to `ModalShell`'s `footer`, as `NewTripModal` already did, so no solid sheet colour was added.
- **D-40-30 — A place shown from a bare airport code reads as its city (owner ruling 2026-12-21, after W3).** `LHR` reads "London", not "London Heathrow". The owner prefers the short city form to full airport names, which run long, so Trippy keeps no airport-name table. A stored string that carries a name (`SIN - Singapore Changi`) still shows that name where a place is named in full (the sheet); headlines, Plan rows and layovers use the city (`placeCity`).
- **D-40-31 — A journey row's Navigate goes to where the journey lands (settled in W4).** It opens the stop of the journey's last shown leg, the pin a one-leg row already navigates to (a booking's transit stop is pinned at its destination). Pointing at the first leg's stop would have sent a London journey's Navigate to the connection in Dubai.
- **D-40-32 — A seat held on only some legs is named with its leg (settled in W4, extends D-40-26).** "Seat 12K on EK 010", joined when several are held, so no single seat reads as the whole journey's and no missing seat takes a dash (D-40-5).
- **D-40-33 — A day's stop count leaves out the legs folded into a journey row (settled in W4).** The header counted every stored stop, so 29 January read "1 stops" above a day that shows only the arrival line. It now counts what the day shows, and one stop reads "1 stop".
- **D-40-34 — Bus and ferry bookings show in the Plan by default, and a bus is a transit stop (owner ruling 2026-12-22; closes O-40-3).** "They're part of the journey too" (a three-hour bus from Bangkok to Pattaya, a ferry from Singapore to Batam). The backend default gave bus and ferry 0, so one added by import or over the MCP never reached the Plan while one added by hand did; it now gives 1, as for flights and trains, and an explicit choice still wins. A bus's stop was typed `booked` (a photo card, a place for trip health); it is `transit` like a train's or a ferry's.
- **D-40-35 — Edward's document rule stays as it is (owner ruling 2026-12-22; closes O-40-4).** Trippy already accepts a document over the MCP; Edward's own rule against sending the owner's files is his, in his repository, and is left for now.
- **D-40-36 — Today should show a journey as Plan does (owner ruling 2026-12-22; closes O-40-5 as a direction).** The owner's reasoning: a journey is part of the day, and leaving it out of Today would look disconnected. It needs its own design and plan; Plan 40 does not build it.
- **D-40-37 — The co-pilot button hides while a sheet is open (owner ruling 2026-12-22; closes O-40-6).** It has no use behind a sheet, so it steps aside, a small finish; it returns when the last sheet closes.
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
| flight | *`airlineName`*, *`carrierCode`*, *`flightNumber`*, `operatedBy`, `arrivalTerminal`, `cabin`, `fare`, `seat`, `aircraft`, `baggage`, `ticketNumber`, `loyaltyNumber` |
| train, bus, ferry | *`trainNumber`*, *`originStation`*, *`destinationStation`*, *`seatClass`*, `coach`, `seat`, `ticketNumber` |
| hotel | `roomType`, `board`, `phone` |
| every type | `agentReference`, *`note`* |

- `cabin` holds the cabin only ("Business"); `fare` holds the fare type or booking class ("Flex", "X") (D-40-18, which replaced "the cabin and fare name as printed"). `baggage` holds the allowance as printed ("40 kg", "1 bag included").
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
- The journey card carries the whole route, the stop count and each layover with its place and length, and its legs. The layout is the approved W2 mockup (D-40-21, D-40-22).
- Tapping a leg opens that leg's sheet; the card's header opens nothing (D-40-21). Edit and delete act on one booking, as today.
- The sheet is rebuilt per type on `ModalShell` (F-40-11), keeping Plan 18 D1. It shows the schedule with terminals, the leg's place in its journey, every named detail the booking holds, then Documents, Conditions and Costs in the D-37-5 order (the exact order: D-40-23; the link to the other leg: D-40-24; where the actions sit: D-40-25). A hotel's sheet shows room, board and phone the same way. Every sheet sits on the obsidian material (D-40-20).
- The booking form gains the new fields for its type in one collapsed "More details" group, so the short path stays short.
- Lookup Flight fills the departure terminal and `arrivalTerminal` (F-40-7).

### 3.4 Plan (D-40-2, D-40-11, D-40-14)

- **Journey row.** On the departure day, in the first shown leg's stop position: airline and flight numbers, origin and final destination with times, the day offset on arrival, each connection with its layover, and the departure terminal, cabin and seat when held (the seats in leg order when they differ, D-40-26).
- **Arrival line.** On every later day the journey touches, one derived line: the arrival ("Arrive London Heathrow T3 · 07:10") on the last day, and an in-transit line on a day between. It is placed by its time among the day's timed stops, is not draggable, and is not a stop.
- A one-leg flight that lands on a later day gets an arrival line too.
- The row replaces the `origin • destination • reference` note for bookings. The stop's stored note is unchanged, so the map and the co-pilot read what they read today.
- The public share is unchanged: it has no bookings, so it keeps showing a leg's title and time (F-40-14).
- The row follows the written rule: inline text, no card (D-40-19, ruled in W2 on F-40-13).

### 3.5 What an assistant sees (D-40-4, D-40-9)

- `tools/list` shows the named `detailsJson` keys per type.
- `get_trip` returns each booking's named details, its resolved airline name, its `documentCount` and the trip's `journeys`. Document facts stay out (D-37-7).
- `apply_draft`'s result states each created booking's `documentCount`. It is a number and nothing else.

---

## 4. W0 results (2026-12-21)

All of W0 ran on a copy of the nightly backup `~/backups/trippy-2026-12-21-030001.db`, pulled to a scratch folder outside the repository. Its counts were checked against the live database with one read-only query (21 bookings and 6 trips in both; newest booking 2026-12-16). Nothing was written to production. The throwaway scripts and the database copy stay outside the repository.

- **O-40-1 — The fallback airline table's source: answered, Wikidata.**
  - **Wikidata, property P229 ("IATA airline designator"), is used.** Its structured data is CC0 (stated on `Wikidata:Copyright`, read 2026-12-21), so the table needs no attribution and carries no share-alike terms. Retrieved 2026-12-21: 958 codes. It is current: TR is Scoot, VJ is VietJet Air, 9C is Spring Airlines, FZ is flydubai, OD is Batik Air Malaysia, TW is Trinity Airways (T'way's new name), and NK is absent because Spirit Airlines is recorded as dissolved in May 2026. Both codes in production flights (EK, SQ) and every common or low-cost carrier checked resolve correctly: EK, SQ, TR, AK, FR, U2, KE, CX, MH, QF, BA, LH, VJ, 5J, 3K, D7, W6, 9C, HO, FZ, TK, QR, EY, 6E, IX, 7C, LJ, QZ, JQ, GK, MM, IT, ZE, MU, CA, CZ, NH, JL, TG, VN, OZ, CI, BR, WN, B6, F9, G9, AF, KL, DL, UA, AA, AC, NZ, PR, GA, SL, FD, XJ, 3U, ZH.
  - **OpenFlights `airlines.dat` was rejected.** Its data is under the Open Database License (openflights.org/data.php), whose share-alike terms would bind the bundled table, and its last data export on GitHub is from 2017: TR is still "Tiger Airways", VJ resolves to Royal Air Cambodge, 9C to "China SSS", and VietJet is missing.
  - **Generator:** `backend/scripts/generateAirlineTable.mjs --out <path>` (beside the repository's other one-off scripts, which live in `backend/scripts/`). It drops deprecated statements, statements with an end date and dissolved airlines. It takes the English name, else the multilingual (`mul`) label Wikidata now keeps for shared names (Juneyao Air on HO has only that). When several live airlines hold one code (298 codes: cargo arms, regional subsidiaries, small operators), the one with the most Wikipedia sitelinks wins: Qantas Airways over QantasLink on QF, Turkish Airlines over AJet on TK, Peach over Malta MedAir on MM. It prints every contested code so the choices can be read, and writes `source`, `licence` and `retrievedAt` into the file. W1 chooses where the table lives, runs the generator and commits its output.
  - **For W1 to read when it commits the table:** 11 names carry Wikidata's punctuation or disambiguation, such as `Nexus Airlines (Australia)`, `Eastern Airlines, LLC` and `Island Air (Hawaii)`. Lower-case brand names (`easyJet`, `flydubai`, `airblue`) are correct as they are.
  - D-40-6 holds: a supplied name always wins, and the table is only a fallback.

- **O-40-2 — The extraction change does not cost accuracy: answered.** Measured on the eval harness (`backend/scripts/modelEval/`) at the live extraction profile (Sonnet 5.5, effort `medium`). The new keys were added to a copy of the schema on the wire; `claude.js` was not changed.
  - **What was measured.** The 13 new §3.1 keys (`operatedBy`, `arrivalTerminal`, `cabin`, `seat`, `aircraft`, `baggage`, `ticketNumber`, `loyaltyNumber`, `coach`, `roomType`, `board`, `phone`, `agentReference`) were added as required strings with a one-line description each. `details` goes from 16 to 29 keys. The same 13 names were added to the `fieldConfidence` field list. `seatClass` is now described as "Train, bus or ferry: the class as printed. A flight's cabin goes in cabin." One rule was added before the last rule, which stays last:
    > 11. Put every booking detail the input prints under its own `details` key, as printed: for a flight the arrival terminal, cabin and fare, seat, aircraft, baggage allowance, ticket number, frequent-flyer number and, when another airline flies it, the operating airline; for a train, bus or ferry the class, coach and seat; for a hotel the room type, meal plan and phone number; and a travel agent's own reference in `agentReference`. A detail printed once for several legs belongs to each leg it covers. Write "" for a detail the input does not print.
  - **The 43-fixture eval set, against a fresh control run the same day.** No regression anywhere: critical fields 479/479 in both runs, booking count 43/43, result kind 43/43, flight and train numbers as labelled 48/48, file provenance 15/15, schema-valid answers 43/43, no refusal, no service error, no `max_tokens` stop. 4 of 43 answers carried a thinking block, against 1 of 43 for control; none ran long (277 tokens at most).
  - **Schema compile time: no measurable cost.** The first three calls on the new schema took 3.1 to 5.7 s, against 6.3 to 6.9 s for control's first calls. The schema adds no optional property and no union, so the D-34-5 budget is unchanged (4 of 16 unions, 0 of 24 optional properties).
  - **Cost per extraction rises about 21%.** The median went from $0.0132 to $0.0167, from about 1,100 more input tokens (schema and prompt) and about 90 more output tokens. At the owner's volume this is a fraction of a cent per import.
  - **The new keys are filled correctly on a multi-leg flight document.** Five synthetic fixtures with invented names and references were run, kept outside the repository: a four-leg Emirates e-ticket shaped like the London ticket, as text and as a PDF with a text layer; an agency itinerary with a flight and a hotel; a Eurostar ticket with coach and seat; and a bare low-cost flight. 76 of 76 expected values were found. Each of the four legs carries its own arrival terminal, seat (23K, 23K, 12K, 06K) and aircraft, plus the ticket's shared cabin, baggage, ticket number, frequent-flyer number and agent reference. The departure terminal stays in `terminalOrStation`. The check-in opening time went to `note`; the document reader still owns it as a Condition (D-40-3). The bare low-cost flight came back with every new key empty, and its old fields scored 66/66 across the five fixtures.
  - **Nothing was invented on the standard set.** 35 bookings there gained a new key, and each value was read back to its source text: cabins, seats and coaches on trains, room types, baggage, an agency's file reference, the codeshare's operating airline. One small liberty: the ryokan's room type came back as `和室 (Japanese-style room)`, with an English gloss the document does not print.
  - **`seatClass` now separates cleanly.** On control, flights wrote their cabin to `seatClass` (5 bookings) and trains wrote class, car and seat into it together (`二等座 (Second class), Car 06, Seat 11C`). With the new keys, no flight writes `seatClass`, and a train's `seatClass` holds only the class (`二等座`, `2. Klasse`), its coach and seat in their own keys.
  - **W1 ships the measured wording, the descriptions above and the new rule as measured.** The frozen schema test and the eval run are repeated on the shipped prompt (§7).
  - **Spend: $1.76** in total ($0.74 control, $0.90 for the variant on the standard set, $0.12 for the rich fixtures). The run files are under `backend/data/model-eval/runs/extraction/control/2026-12-21T11-48-45-924Z.jsonl`, `w0p40-keys-committed/` and `w0p40-keys-rich/` (gitignored).

- **The journey rule against real data: correct, no wrong join and no missed join.** §3.2 was run as a throwaway script on the copy. Production holds 9 transport legs (7 flights, 2 trains, no bus or ferry) on 3 trips. The rule forms 7 journeys, 2 of them with two legs:
  - **London Business Trip** (`d2b779db…`): exactly two journeys, as required. EK355 + EK007, Singapore → London Heathrow, 2h 10m in Dubai. EK010 + EK352, London Gatwick → Singapore, 2h 45m in Dubai.
  - **Chengdu – Chongqing:** SQ 842 and SQ 843 share a reference and stay two journeys, because the return leaves 9 days later (rule 4). The two G-trains carry no reference and stay one-leg journeys, which is correct: they are an outbound and a return.
  - **Kuala Lumpur:** one flight, one journey.
  - No leg could have joined two journeys. The only pair that failed exactly one condition was SQ 842 → SQ 843, on time.
  - **Two data shapes `journeys.js` must handle (W3).** First, times are stored with and without seconds (`2026-06-08T12:25:00` and `2026-06-09T11:18`), so comparison must go by wall-clock minutes, not by string. Second, a flight's `origin` is not always a bare code: SQ 125 holds `KUL - Kuala Lumpur` and `SIN - Singapore Changi`. The airport code has to be read out of the field (the script took the first three-capital-letter word). A field that holds no code at all fails rule 3 and stays a one-leg journey, which is the safe outcome.

- **Every `details_json` key in production** (21 bookings: 12 hotels, 7 flights, 2 trains):
  - **Hotel (12):** `city` 12, `placeId` 9, `place` 9, `placeText` 9, `suggestionName` 9, `displayName` 9, `formattedAddress` 9, `tz` 9, `countryCode` 7, `lat` 6, `lng` 6, `locality` 5, `sublocality` 5, `adminAreas` 5, `address` 2, `note` 2, `importedFrom` 2, `seatClass` 1, `localName` 1, `room` 1, `notes` 1.
  - **Flight (7):** `aircraft` 5, `seat` 4, `class` 4, `airlineName` 3, `originCity` 3, `destinationCity` 3, `carrierCode` 3, `flightNumber` 3, `originCountryCode` 2, `destinationCountryCode` 2, `originStation` 2, `destinationStation` 2, `seatClass` 2, `note` 2, `importedFrom` 2, `transfer` 2, `provider` 1, `providerPayload` 1, `lookupStatus` 1, `departureDate` 1.
  - **Train (2):** `trainNumber`, `originStation`, `destinationStation`, `originCity`, `destinationCity`, `seatClass`, 2 each.
  - **Trippy's own keys, never shown as details:** the Places fields (`placeId`, `place`, `placeText`, `suggestionName`, `displayName`, `formattedAddress`, `lat`, `lng`, `locality`, `sublocality`, `adminAreas`, `tz`); the city and country keys; `importedFrom`; the lookup keys `provider`, `providerPayload` and `lookupStatus`; the form's `departureDate`; and the import reader's `address` and `localName`.
  - **Keys in neither group — the ones W1b must decide:**
    - `class` (4 London flights): the cabin. It is already in W1b's renames (`class` → `cabin`).
    - `room` (1 hotel) and `notes` (1 hotel): already in W1b's renames.
    - `seatClass` on a **flight** (2 imported flights): the cabin as the import reader wrote it. §3.1 gives flights no `seatClass`.
    - `seatClass` on a **hotel** (1 imported hotel): it holds the room type.
    - `originStation` / `destinationStation` on a **flight** (2 imported flights): the full airport names. §3.1 gives flights no station keys; the airport codes are already in `origin` and `destination`.
    - `transfer` (2 London flights, from the assistant): the owner's own note on getting to and from the airport. No §3.1 key holds it.
  - **Not a key problem:** two imported flights hold an arrival terminal inside `note` ("arrives Terminal 1 …"). `note` is shown, so nothing is lost, and the backfill does not parse it.

### Q-40-1 — W1b's backfill and the keys the plan did not name: RULED 2026-12-21 (D-40-15)

**Ruling (owner, 2026-12-21): widen the backfill, as recommended below.** Recorded as D-40-15 in §2 and in `docs/DECISIONS.md`.

**In plain language.** Three of the details you already have sit under names the new detail sheet will not show: the cabin on two imported flights, the room type on one imported hotel, and the transfer notes your assistant added to two London flights. The plan as written renames only three keys and leaves everything else where it is, so these would stay saved but invisible.

**Example.** You open EK355 after W3. The sheet shows Business Flex, seat 23K and both terminals, but not the line about your transfer to Changi, because that line is filed under `transfer`, a name nothing displays. On the imported Chongqing hotel, the room line is missing because the room type was filed as `seatClass`.

**Implication.** Widening the backfill costs nothing to build: it is the same one-off script with three more lines, checked in the same dry run. What it changes is the owner's data, so it is your call. Leaving it costs those details being hidden until someone edits the booking by hand.

**Recommendation: widen the backfill.** Move a flight's `seatClass` to `cabin` and a hotel's `seatClass` to `roomType`. Add the `transfer` text to the end of the booking's `note`, starting "Transfer:". Leave the flights' `originStation`/`destinationStation` as they are: they repeat the airport codes and lose nothing by staying unseen. The main reason is that every detail you were given stays visible, and nothing is dropped.

---

## 4a. Open items

- **O-40-3 — Bus and ferry "show in itinerary" defaults disagree (F-40-18). RULED 2026-12-22 (D-40-34):** they show, like flights and trains.
- **O-40-4 — Edward's side.** A standing ruling in his repository that a booking's own source document may be sent to Trippy when the owner asks him to add that booking, and a check of whether a chat attachment reaches his workbench. Not part of this plan. If chat attachments cannot be sent, a "document text" route into Trippy is a candidate for a later plan. **RULED 2026-12-22 (D-40-35): left as it is.** Trippy's MCP already takes a document (`request_upload_ticket`, `PUT /mcp/uploads/:ticket`); what stops it is Edward's own rule, and the owner leaves that for now.
- **O-40-5 — Today tab. RULED 2026-12-22 (D-40-36): Today should show a journey as Plan does,** so a travel day does not look disconnected. Not built in this plan: it needs its own design and plan.
- **O-40-6 — The co-pilot button sits above every sheet (found in W3, older than this plan).** `CopilotFab` is at layer 100 and `ModalShell` at 40, so the round button stays bright over a sheet's scrim and, at 375px, sits beside the footer of Add booking, Import and Add place. W3 did not change either layer. Whether it should hide or dim while a sheet is open is an owner ruling. **RULED 2026-12-22 (D-40-37): it hides.**

---

## 5. Waves

### W0 — Verification

- O-40-1: choose the table source or drop the table.
- O-40-2: measure the extraction schema with the new keys.
- Run `deriveJourneys`' rule by hand against a production copy: list every trip's flights and trains and the journeys the rule would form, and read the list for a wrong join or a missed one.
- List every distinct `details_json` key in production, so W1b's mapping covers real data.

**COMPLETE 2026-12-21.** All four pieces ran on a copy of the 2026-12-21 nightly backup, outside the repository; production was read once, read-only, to confirm the copy's counts. What was run:
- O-40-1: Wikidata's P229 and OpenFlights' `airlines.dat` were compared on licence, date and coverage. `backend/scripts/generateAirlineTable.mjs` was written and run once into the scratch folder (958 codes). The table is not wired in and not committed; W1 does that.
- O-40-2: a fresh control run of the extraction eval set (43 fixtures). The same set was then run through the live `extractBookings` with the new keys and rule added to a copy of the schema and prompt on the wire, plus five synthetic rich fixtures. Spend $1.76.
- The §3.2 rule as a throwaway script over every trip's flight, train, bus and ferry bookings.
- A census of every `details_json` key by booking type.
Results are in §4; Q-40-1 was ruled the same day (D-40-15). Nothing in `backend/src` or `frontend/src` changed.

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

**COMPLETE 2026-12-21.** What shipped:
- `backend/src/services/bookingDetails.js` holds the §3.1 list (D-40-8), with labels, descriptions, `TRIPPY_DETAIL_KEYS`, `unlistedDetailKeys` and `namedDetailsOf`. `frontend/src/utils/bookingDetails.js` mirrors it, and `bookingDetails.test.js` imports both and fails on any difference.
- MCP:
  - `prepare_draft` publishes all 21 keys under `detailsJson`.
  - A `null` or empty named detail is dropped.
  - Unlisted keys are stored and named in one `details_not_shown` info issue.
  - `get_trip` bookings gain `terminalOrStation`, `airlineName` and `details`.
  - `apply_draft` and `get_apply_status` give each booking a live `documentCount`.
- Extraction: the 13 keys, `seatClass`'s new description and rule 11 ship, with the reasoning line as rule 12. The shipped schema and system prompt were checked byte-identical to the W0 request.
- `formatBooking` returns a resolved `airlineName`: the stored name, else `backend/src/utils/airlines.json` by `carrierCode`, else `null`.
- `normalizeFlightDetails` moved to `lookups.js` and reads the designator from the title. It runs on every flight write: REST create and update, import, and MCP.
- Lookup Flight fills both terminals through `applyFlightLookup`, and no longer overwrites `note` (D-40-17).
- The booking form has a collapsed "More details" group per type. It starts open on a booking that holds one of the group's values.

Choices made in W1:
- The airline table lives in `backend/src/utils/airlines.json` (D-40-16). The generator now drops Wikidata's bracketed disambiguation and legal forms. Of the 11 punctuated names, 8 were cleaned, and `Jet2.com`, `Zimbabwe flyafrica.com` and `African Transport Trading & Investment Co` are kept. 958 codes, retrieved 2026-12-21.
- The eval scorer imports `normalizeFlightDetails` from `lookups.js` and calls it with the title, as the importer does.

How it was verified:
- **Suites:** backend 1655 passed, 7 skipped (pre-existing). Frontend 586 passed. `npm run build` clean.
- **Real MCP client:** MCP Inspector `--cli`, against a local server on a copy of the dev database.
  - `tools/list` showed the 21 keys with descriptions, each nullable, with no `additionalProperties`.
  - `prepare_draft` sent a flight titled `EK007` with no flight number, cabin, seat, arrival terminal, baggage, ticket number, `aircraft: null`, `loyaltyNumber: ""` and an unlisted `transfer`.
  - The preview split EK + 007, dropped the null and the empty value, and gave one note naming `transfer`.
  - `apply_draft` returned `documentCount: 0`.
  - `get_trip` returned `airlineName: "Emirates"` from the table, the named details, and no `transfer`.
- **Import:** the owner's real Emirates ticket PDF, provided in-session, read once on the copy and never committed. 4 legs came back:
  - departure terminals `Terminal 1`, `Terminal 3`, `North Terminal`, `Terminal 3`;
  - arrival terminals `3`, `3`, `3`, `1`;
  - `Business Flex` on every leg, seats `23K`, `23K`, `12K`, `06K`, baggage `40 kg`;
  - ticket and frequent-flyer numbers on every leg; `aircraft` empty, as the ticket prints none.
  - One liberty: `operatedBy: "Emirates"`, which the ticket prints although it is the same airline.
- **Lookup Flight, in the browser at 375px** (local dev servers, QA trip "Shanghai - Hangzhou (W3 verify)", SQ 832): it filled Departure Terminal `3` and Arrival terminal `2`. On save, `terminal_or_station = "3"` and `details_json.arrivalTerminal = "2"`, with no empty-string keys. The desktop width showed the collapsed group opening to two columns.
- **Eval re-run on the shipped prompt (§7):**
  - critical fields 479/479, booking count 43/43, result kind 43/43;
  - flight numbers 30/30 usable and 0/30 rewritten, file provenance 15/15;
  - 0 refusals, median $0.0169 per extraction;
  - spend $0.90, plus about $0.02 for the owner's ticket. Run file `backend/data/model-eval/runs/extraction/control/2026-12-21T12-20-08-357Z.jsonl` (gitignored).

### W1b — Backfill

- One idempotent script: parse the designator from the title where missing; copy terminals out of a stored `providerPayload`; rename the legacy keys found in W0 (`class` → `cabin`, `room` → `roomType`, `notes` → `note`); leave every other key as it is and list it. Also (D-40-15): a flight's `seatClass` → `cabin`, a hotel's `seatClass` → `roomType`, and `transfer` appended to `note` as "Transfer: …".
- Dry run on a production copy, with the before-and-after of every changed booking read by the orchestrator. Then a backup, the real run, and the same read.

**Orchestrator:** Opus 5.5 at high effort, one Sonnet subagent for the script. The judgement is in reading the dry run.

**Done when:** the London trip's four flights each carry a carrier code, a flight number and a resolved airline name, EK 355 has both terminals, and a second run changes nothing. **Deploy A** ships W1 and W1b.

**COMPLETE 2026-12-21. Deploy A (W1 + W1b) is live at `d852267`.** What was built:
- `backend/scripts/bookingDetailsBackfill.js` (tests: `backend/tests/bookingDetailsBackfill.test.js`). Dry run by default, `--apply` in one transaction. It refuses to write while any conflict is open, and refuses any booking edited since the plan was made. It writes only `details_json` and `terminal_or_station`, directly, never through `updateBooking`. It prints the database it opened first, because `backend/.env` overrides a `DB_PATH` set in the shell.
- Rules: the designator from the title through `normalizeFlightDetails`; terminals from a stored `providerPayload` only where none is held; `room`/hotel `seatClass` → `roomType`, `notes` → `note`, `transfer` → a `Transfer: …` line of `note` (D-40-15); a flight's `class`/`seatClass` split by `splitCabin` into `cabin` + `fare`, and a held combined cabin split the same way (D-40-18). A value with no leading cabin word is a conflict, never a guess.
- D-40-18 in the product: `fare` joined the details list after `cabin` (both copies), the MCP schema, the extraction schema (a required string, D-34-5) and rule 11 (`cabin, fare`).

How it was checked:
- **The nightly backup was stale.** The 03:00 backup lacked the owner's Lookup Flight edit of EK 355 that F-40-1 records. A fresh read-only backup (`~/backups/trippy-2026-12-21-062905.db`) was taken and copied to a scratch folder outside the repository.
- **Dry run on that copy: 21 bookings read, 9 changed, 0 conflicts.** London: the four flights get cabin Business and fare Flex; EK007/EK010/EK352 get EK + their number from the title; EK 355 gets departure `1` and arrival `3` from its payload; EK 355 and EK352 have their transfer text appended to `note`; the hotel gets `roomType` and `note`. Chengdu: SQ 842 Economy + X, SQ 843 Business + I, Regent Chongqing `roomType`. Kuala Lumpur: SQ 125 gets departure terminal `1` from its payload. Left in place: SQ 842 and SQ 843's `originStation`/`destinationStation` (D-40-15).
- **Apply on the copy, then a second run: 0 changed.** Read back through `formatBooking`: all four London flights resolve `airlineName` "Emirates" and hold `carrierCode` and `flightNumber`; EK 355 holds terminal `1` and `arrivalTerminal` `3`.
- **Suites:** backend 1676 passed, 7 skipped; frontend 586 passed; `npm run build` clean.
- **Extraction re-measured on D-40-18 (paid: $0.91 for the set, about $0.15 for the synthetic inputs):** the 43-fixture set gave 479/479 critical fields, 43/43 booking counts and kinds, 30/30 usable flight numbers, 15/15 file provenance, 0 refusals, median $0.0169 per extraction (unchanged). Run file `backend/data/model-eval/runs/extraction/control/2026-12-21T12-56-31-275Z.jsonl` (gitignored). No flight wrote `seatClass`. The W0 synthetic inputs, recovered from their run file, split as printed: the four Emirates legs Business + Flex, "Economy Classic" → Economy + Classic, and a new input "Economy (X)" → Economy + X and "Business (I)" → Business + I. The bare low-cost flight got neither.

Production run (2026-12-21, owner go-ahead in chat):
- `main` pushed and pulled to `d852267`; `docker compose up -d --build`; clean start, `/api/health` ok with MCP enabled. No migration (the next free number stays 042).
- Backups: `~/backups/trippy-pre-plan40-deployA-2026-12-21-070227.db` before the pull, and `~/backups/trippy-pre-plan40-w1b-apply-2026-12-21-070342.db` right before `--apply`. Both passed `PRAGMA integrity_check`, and both are named so the retention sweep keeps them.
- The dry run in the container opened `/app/data/trippy.db` and matched the rehearsal line for line: 21 read, 9 changed, 0 conflicts. `--apply` wrote 9; a second run reported "already correct".
- Read back in the container through `formatBooking` and `namedDetailsOf` (the `get_trip` shape): EK 355, EK007, EK010 and EK352 resolve `airlineName` "Emirates" and hold `carrierCode` EK, their `flightNumber`, `cabin` Business and `fare` Flex. EK 355 holds terminal `1` and `arrivalTerminal` `3`. EK010 keeps `North`. The `stops` table and every other booking column are identical to the pre-apply backup.

- **F-40-19 — The flight card ignores the resolved airline name.** `FlightBookingCard.jsx` builds its eyebrow from `detailsJson.airlineName`, not the `airlineName` the booking mapper now resolves (§3.1: "so the cards, the sheet and the Plan row agree"). EK007, EK010 and EK352 therefore still read "FLIGHT" on their cards. It is one line, and W3 rebuilds the cards. **Owner ruling 2026-12-21: fixed as part of the W3 card redesign, not as a separate deploy.** W3's cards read the resolved `airlineName`.

### W2 — Design

- One mockup file in `docs/superpowers/mockups/`: the journey card, a one-leg flight card, the per-type sheet (flight, train, hotel, other) and the Plan journey row with its arrival line.
- Each shown at 375px and desktop, at its sparsest (a low-cost flight: route, times, reference) and its fullest (the London data).
- Built on `frontend/src/index.css` tokens only, and on the obsidian booking-card material Plan 16 set.
- F-40-13 is put to the owner with the two options drawn.
- **Owner feedback on the live sheet (2026-12-21, after Deploy A), an input to the sheet design.** "Barebone and uninspiring", and the details recorded in W1b are visible only inside Edit Booking. On EK 355 the live sheet shows: an eyebrow `FLIGHT` and the title `EK 355`; `Start` and `End` as raw `2027-01-23 21:00` strings; `Origin` `SIN - Singapore Changi` and `Destination` `DXB - Dubai` as stored strings; `Reference` `DEMO01`; a `Costs` heading with only `Add cost`; then Attach, Edit booking and Delete booking. It shows no airline, no terminal (EK 355 holds T1 → T3), no cabin, fare, seat or aircraft, no duration, and nothing of the journey it belongs to. The mockup shows this booking at its fullest against that baseline.

**Orchestrator:** Fable 5.2 at high effort, no coding subagent. This wave is design judgement, and the mockup is the deliverable.

**COMPLETE 2026-12-21. The owner approved the mockup in three steps the same day: text in Plan (item 1, D-40-19), obsidian on every sheet (Q-40-2 below, D-40-20), then items 2 to 7 "as drawn" (D-40-21 … D-40-26).** The mockup is `docs/superpowers/mockups/plan40-journeys-and-booking-details.html` (open it through the `mockups` preview in `.claude/launch.json`). It holds 45 frames, each its own viewport by container query, so the 375px and desktop frames sit side by side on one page. Checked in a browser: no console error, and no frame overflows sideways. The London figures are the plan's; four clock times, the hotel's name and the transfer note's wording are stand-ins the page names as such. Approval settled seven things:

1. F-40-13: a transport entry in Plan is text (option A) or keeps today's box (option B). **Ruled 2026-12-21: text (D-40-19).**
2. A journey card is not one button. Each leg row opens that leg's sheet, and the card's header opens nothing. **D-40-21.**
3. Cards show terminals, cabin and seat only. Every other detail is in the sheet. **D-40-22.**
4. The sheet's order: the schedule, the large figures (seat, cabin, fare; or class, coach, seat), the reference and number rows, the note, then Documents, Conditions, Costs (D-37-5). **D-40-23.**
5. A flight's sheet links to the other leg of its journey. **D-40-24.**
6. Attach and Edit sit in the sheet's fixed footer, and Delete at the end of its content. Edit is no longer a gold button: the sheet's one gold is its `ModalShell` eyebrow. **D-40-25.**
7. When seats differ along a journey, Plan lists them ("Seats 12K, 10F"). **D-40-26.**

**Q-40-2 — What every sheet is made of (raised by the owner 2026-12-21 on the mockup). RULED the same day: A, obsidian, on every sheet (D-40-20).** Every sheet in the mockup's section 2 is now drawn on it. The owner found the sheet's surface "dull" and "greyish", and noticed every modal has it. The cause is one line: `ModalShell.jsx` paints its panel flat `--ink-surface`, the lightest of the three ink tones, and twelve screens render `ModalShell` (the booking sheet becomes the thirteenth in W3). The mockup's section 4 draws the flight sheet and the Edit trip form in three surfaces, at 375px and desktop. No option adds a colour:

- **Today:** flat `--ink-surface`, fields `--ink-mid`.
- **A, obsidian (chosen):** the panel takes `--obsidian-surface`, `--obsidian-border` and `--shadow-deep`, and the footer goes transparent over an `--obsidian-divider` rule. Form fields keep `--ink-mid` and now sit raised. The booking sheet's schedule loses its own box and sits between two hairlines (a divider beside it on desktop), because the sheet is now the card's material.
- **B, satin (not chosen; it keeps the grey at the top of the sheet):** the panel takes `--ink-satin`, `--ink-border-strong` and `--shadow-deep`. `.modal-input` moves to `--ink-deep`, because the sheen runs from lighter to darker than a field.

It is built in W3 with the sheet's move to `ModalShell`: one frame, one material, and each of the twelve screens looked at on a phone and on desktop before it ships. The `--ink-surface` token itself does not change: the small raised pieces outside modals (the Discovery detail panel, the error banner, the capture input) keep it.

**Done when:** the owner approves the mockup, and any ruling it needs is recorded as a D-40 decision. **Met 2026-12-21.**

### W3 — Logistics

- `journeys.js`, `journeys` on the bookings response and in `get_trip` (D-40-10).
- **Day geography (F-40-20 … F-40-22, D-40-27; added 2026-12-21).** All three ship together, in the backend subagent's work after `journeys.js`:
  - `deriveDayGeo`'s transit layer reads `deriveJourneys` and applies D-40-27. Its JSDoc (the ladder's authority) and the ladder paragraph in `docs/ENGINEERING.md` are updated, and D-40-27 is marked in the code it governs.
  - `cityFromAirportString` reads a bare three-letter code through `cityFromIata`, in both `airports.js` copies.
  - First, one Place Details call on the Citadines' stored `placeId` confirms what Google returns for a UK address. If the town is in `postal_town`, `lookups.js` reads it as the locality when `locality` is absent. If not, the cause is found before anything is built. The stored hotel is corrected by the owner re-picking its address in the app during the production pass after Deploy B; no backfill, since it is the only booking with this shape (F-40-20).
- The journey card, the new details on every card type, and the per-type sheet on `ModalShell` (§3.3).
- **Every sheet on obsidian (D-40-20).** `ModalShell.jsx`'s panel: `--obsidian-surface`, `--obsidian-border`, `--shadow-deep`. `.modal-shell-footer`: transparent, `--obsidian-divider` on top. `.modal-input` keeps `--ink-mid`. The booking sheet's schedule has no box: hairlines above and below on a phone, a divider beside it on desktop (mockup block C3). Two places inside a modal paint `--ink-surface` and would show as a grey band on the new surface: the sticky bar in `CaptureInput.jsx:108` and the panel in `ExtractionReview.jsx:65`. The twelve screens that render `ModalShell` today: `AdminSettingsPanel`, `TripShareModal`, `UserAccountButton`, `CurrencyChip`, `ExpenseSheet`, `SummaryCurrencyPrompt`, `CaptureFlow`, `IntegrationsPanel`, `AddBookingModal`, `AddPlaceModal`, `EditTripModal`, `NewTripModal`. `docs/ENGINEERING.md` and the design spec §12 are updated when it ships.

**Orchestrator:** Opus 5.5 at high effort. Two Sonnet subagents: `backend/` (journeys) first and small, `frontend/` (cards and sheet) against the approved mockup.

**Done when:** suites and build are green, and the London trip in a browser at 375px and desktop shows two journey cards with their layovers, each leg's sheet shows its details, and a sparse test booking shows no empty row. On a production copy, the London trip's days resolve London for 23 to 28 January and Singapore for 29 January (D-40-27), with every other trip's resolved days listed before and after and each change read. Each of the twelve `ModalShell` screens is opened at 375px and desktop on the obsidian surface, with no grey band, no unreadable field and two stacked sheets still told apart (D-40-20).

**Waiting to ship with W3 (owner, 2026-12-21):** `1664a82`, committed on `main` and not deployed. The booking form's Note (in "More details") and the Other type's Notes are full-width text boxes sized by `noteEditRows`; before it, both were single-line inputs that cut off a long note (owner's production pass after Deploy A). Verified locally at 375px and 1280px.

**W3 COMPLETE (2026-12-21; committed on `main`, not pushed, not deployed; Deploy B ships it with W4).**

- **Built, backend.** `services/journeys.js` (`chainJourneyLegs`, `deriveJourneys`, §3.2) with `utils/wallClock.js` for wall-clock and zone-correct minutes. `journeys` is on `GET /api/trips/:id/detail` (the one the app reads), `GET /api/trips/:id/bookings` and MCP `get_trip` (whose summary names the count). `deriveDayGeo` layer 3 is `transitGeoForDay`, reading the same chains (D-40-27); its JSDoc, the ladder paragraph in `docs/ENGINEERING.md` and the marker are updated. Both `cityFromAirportString` copies read a bare three-letter code. The live Place Details call on the Citadines' `placeId` returned `postal_town: "London"`, no `locality`, `administrative_area_level_2: "Greater London"` (F-40-20 confirmed), so `lookups.js` reads `postal_town` as the locality when `locality` is absent. `mapBooking` now returns the resolved `airlineName` as `formatBooking` already did: the app reads `/detail`, so F-40-19's root cause was the second serializer, not the card.
- **Found and settled in W3: D-40-28.** With journeys alone, 29 January read Singapore with country `GB`: the bare-`SIN` legs store no arrival country and the hotel's carried forward. A leg's arrival zone now names its country.
- **Built, frontend.** `JourneyCard` (summary, legs, layovers; each leg row opens its sheet, D-40-21), the new details on the flight, train and ticket-stub cards (D-40-22, cards read the resolved `airlineName`), and `BookingSheet` on `ModalShell` with a per-type model (`bookingSheetModel.js`, D-40-23 … D-40-25), stacked at `zBase` 205 so an expense or document opens above it and Escape closes only the top one (`DocumentViewer` now takes Escape in the capture phase). Every sheet is obsidian (D-40-20); `CaptureInput`'s and `ExtractionReview`'s `--ink-surface` bars are gone, their actions in the footer (D-40-29). The frontend subagent's first attempt added a solid colour token for those bars; it was removed, because D-40-20 adds no colour.
- **Production-copy replay** (read-only `.backup` of production; every trip's resolved day before on `main` and after on W3, detail path and map path). London, before: all seven days Dubai/GB. After: 23 January London (seed), 24–28 London (the hotel's stored city is "Greater London" until the owner re-picks the address, so 24 reads layer 3 and 25–28 carry it), 29 January Singapore/SG (layer 3). With the hotel re-picked (locality London): 24–27 London from the hotel, 28 carried, 29 Singapore. Every other trip: Kuala Lumpur's 5 August changes Singapore/MY → Singapore/SG (a fix: the old country was carried from the day before), and Chengdu's 13 June keeps Chengdu/CN with its country now from layer 3 instead of layer 4. Nothing else changes. The map path agrees with the detail path on every day. Journeys on the copy: London two two-leg journeys (layovers 130 and 165 min in Dubai); Chengdu four one-leg; Kuala Lumpur one.
- **Verified in a browser** (dev servers, the London trip copied into the dev database plus a sparse TR 610 with only a reference, all removed afterwards). At 375px and 1280px: two Emirates journey cards, "1 stop", 18h 10m and 17h 20m, layovers 2h 10m and 2h 45m in Dubai, leg rows with terminals, cabin and seat; TR 610's card and sheet with no empty row; each London leg's sheet with every detail, the link to the other leg working both ways; the hotel sheet (check-in from 09:30, four nights, check-out by 11:00, Booked via, note, Costs). All twelve `ModalShell` screens opened at both widths on obsidian with no grey band and readable fields: Admin settings, Share, Account, Currency picker, Expense, Summary currency, Import (input and review, one ~2¢ extraction of invented text, discarded), Integrations, Add booking, Add place, Edit trip, New trip. Stacked pairs told apart: Currency over Expense, Expense over a booking sheet, Account over New trip, Integrations over Account.
- **Known, accepted.** A bare `LHR` reads "London" where a full string reads "London Heathrow", as the owner ruled after W3 (D-40-30). O-40-6 (the co-pilot button above sheets) is recorded and not changed. The owner re-picks the Citadines address in the production pass after Deploy B (no backfill).
- **Suites:** backend 1718 passed, 7 skipped (67 files); frontend 685 passed (67 files); `npm run build` clean.

### W4 — Plan

- The journey row, the arrival line, leg folding and Remove on a journey (§3.4, D-40-14), drawn as text with no card (D-40-19, the mockup's section 3, option A). A transit stop added by hand becomes text too: `TransitStop.jsx` loses its bordered tile.

**Orchestrator:** Opus 5.5 at high effort, one Sonnet subagent on `frontend/` (and the Remove route in `backend/` after it, in sequence).

**Done when:** suites and build are green; in a browser at 375px the London trip shows one row on 23 January, an arrival line on 24 January, one row on 28 January and an arrival line on 29 January; Remove hides both legs and a re-tick restores the row; the public share page is unchanged. **Deploy B** ships W3 and W4.

**W4 COMPLETE (2026-12-21; committed on `main`, not pushed, not deployed; Deploy B ships it with W3 and `1664a82`).**

- **Built, frontend.** `components/timeline/planJourneys.js` holds the Plan's journey logic as pure functions: `planTimeline` picks each journey's host (its first leg that has a stop), folds the other legs' stops (D-40-11), and adds an arrival line on the landing day and an in-transit line on any day between (D-40-2); a journey with a leg booking missing from the list is left alone, so a stale list never hides a stop (the `sectionEntries` rule). `placeLines` puts an arrival line before the first later timed stop. `withFolded` gives `reorderStops` every stop of the day, each folded leg back at its own index. The row's wording (`journeyRowText`, `arrivalLineText`, `transitLineText`, `removeConfirmText`) uses W3's `bookingDisplay.js` helpers; `legRoute` moved there from `JourneyCard` so both read one copy. New `JourneyRow`, `PlanArrivalLine`, `PlanEyebrow`, `DragHandle`. `TransitStop` lost its bordered tile and gold label and is text, with every control and accessible name kept (D-40-19). The CSS is one block in `index.css`, tokens only, no gold. Place names in the row use the city form (D-40-30): "Singapore to London".
- **Built, backend.** `removeStopFromPlan` (`services/stops.js`) hides every leg of the stop's journey, read through `chainJourneyLegs` over the trip's bookings, and returns `hiddenBookingIds`; a hotel, an "other" booking or a one-leg journey hides only itself, and a native stop is deleted as before (D-40-14, following D-39-20).
- **Settled in W4:** D-40-31, D-40-32, D-40-33 (§2).
- **Suites:** backend 1724 passed, 7 skipped (67 files; 6 new D-40-14 tests in `bookingStopLock.test.js`); frontend 713 passed (70 files; new `planJourneys.test.js`, `JourneyRow.test.jsx`, `Timeline.journeys.test.jsx`); `npm run build` clean; `git diff --check` clean.
- **Verified in a browser** (dev servers; the London trip copied into the dev database from a fresh read-only `.backup` of production, removed afterwards with the 1-day QA session; production not written). At 375px: 23 January one row, "21:00 · Emirates · EK 355 + EK 007", "Singapore to London", "Lands 07:10 on Sunday. One stop in Dubai, 2h 10m.", "T1 · Business · Seat 23K"; 24 January the arrival line "07:10 · Arrive · EK 007 · London · From Singapore, by way of Dubai." above the hotel, and no EK 007 entry; 28 January one row, "London to Singapore", "Lands 21:45 on Friday. One stop in Dubai, 2h 45m.", "North Terminal · Business · Seats 12K, 10F"; 29 January the arrival line "21:45 · Arrive · EK 352 · Singapore". Opening the 23 January row showed both legs with the layover; Remove named both flights ("Hides both flights, EK 355 and EK 007, from the plan. The bookings stay in Logistics."); Remove? hid both (both bookings kept, `show_in_itinerary` 0, the return journey untouched). Re-ticking EK 007 alone in Logistics (Edit booking → Show in itinerary) brought the row back on 24 January, hosted by EK 007, where booking sync re-created its stop (at the end of the day, as sync always places a re-created stop); re-ticking EK 355 put it back on 23 January with EK 007 folded again. At 1280px the same rows, and a drag on 24 January saved (`reorder` 200) with EK 007's folded stop kept at its index.
- **Public share page: unchanged by construction.** `ShareViewPage` renders its own list and imports none of the changed components (only `NoteText`), and `backend/src/services/share.js` is untouched; it was not opened in the browser.
- **Known, accepted.** A journey whose first leg is hidden is hosted by its next shown leg, on that leg's day, and still shows the whole journey's departure time (D-40-14: the row always describes the whole journey). The Today tab and the map are unchanged (O-40-5, D-40-11).

**Deploy B (2026-12-21, owner go-ahead in chat): LIVE at `8b5f277`.**
- Pre-flight: backend 1724 passed, 7 skipped; frontend 713 passed; build clean; tree clean; no secret or data file in the diff; no migration (the next free number stays 042).
- Backup before the pull: `~/backups/trippy-pre-plan40-deployB-2026-12-21-095203.db` (`PRAGMA integrity_check` ok, 21 bookings; named so the retention sweep keeps it).
- `main` pushed, pulled on the server from `d852267` to `8b5f277`, `docker compose up -d --build`. Clean start, `/api/health` ok with MCP enabled. The nightly backup cron is active.
- Read back through `getTripDetail` in the container: London 23–28 January, Singapore 29 January; journeys SIN → LHR (130 min in Dubai) and LGW → SIN (165 min in Dubai); EK 355, EK007, EK010 and EK352 resolve "Emirates". The hotel still stores the city "Greater London" (the `[geo] hotel city demoted` log line) until the owner re-picks its address; 24–27 January read London through layer 3 and the carry-forward meanwhile.
- **Owner's signed-in production pass: PASSED 2026-12-22** ("everything works"), including the Citadines re-pick. Read back afterwards, read-only: the hotel stores city and locality "London" (no `[geo] hotel city demoted` line); the days resolve London 23–28 January and Singapore 29 January. **Plan 40 is closed.**

**After closing: the owner's rulings on O-40-3 … O-40-6 (2026-12-22, D-40-34 … D-40-37), deployed 2026-12-22 at `5b34a29`.**
- D-40-34 built: `defaultShowInItinerary` (`services/bookings.js`) shows bus and ferry; `inferBookingStop` (`services/stops.js`) types a bus's stop `transit`. The MCP preview reads the same default. Production holds no bus or ferry booking, so nothing stored changes.
- D-40-37 built: `useAnySheetOpen` (`components/shell/ModalShell.jsx`, on the shells' own open stack) hides the co-pilot button in `TripPage` while any sheet is open.
- D-40-35 (Edward's rule stays) and D-40-36 (Today should show a journey; its own plan) change no code here.
- Suites: backend 1729 passed, 7 skipped; frontend 716 passed; build clean. In the browser at 375px (dev, an invented trip, test bookings removed afterwards): a bus and a ferry created without a show choice, as an import or the MCP creates them, came back shown and appear in Plan as text rows ("09:00 · Bus · Bangkok to Pattaya · Lands 12:00 · Seat 14", "08:10 · Ferry · Singapore to Batam · Lands 09:50"); the co-pilot button was absent while Add place was open and back when it closed.
- Deploy: pre-flight backend 1729 passed, frontend 716 passed, build clean; production backup `~/backups/trippy-pre-plan40-rulings-2026-12-21-103313.db` (server clock; integrity ok, 21 bookings); no migration; container rebuilt, health ok with MCP enabled, both D-40-34 markers present in the running backend, log clean. The owner's production look at a bus or ferry booking and at a sheet with the co-pilot button hidden is his to do.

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

- **Backend unit:** `deriveJourneys` against the London legs, an open-jaw return, a 25-hour gap, a missing arrival time, two tickets with different references, a train pair, and a single leg. Airline resolution in each of its three outcomes. Unknown-key reporting. Title parsing. The backfill script on a fixture, run twice. `deriveDayGeo` under D-40-27: the London legs (a connection is never a city; an overnight journey moves the city on the day it lands), a same-day train, a journey whose last leg has no arrival time, and a hotel that still wins over a journey. `cityFromAirportString` with a bare code, an unknown bare code and the dashed form. The hotel extractor on a UK address shape.
- **MCP:** the cost-boundary test; `tools/list` snapshot of the published keys; `null` optionals (D-29-3).
- **Extraction:** the frozen schema test, and the eval harness run from W0 repeated on the shipped prompt.
- **Frontend unit:** every card and the sheet at sparsest and fullest; the frontend and backend detail lists agree; the timeline folds legs and places the arrival line.
- **Browser:** each wave's "done when", at 375px first.
- **Production:** read back the London trip after each deploy; the owner runs the signed-in pass from a click-script that starts with a full app restart.

---

## 8. Affected files

- New: `backend/src/services/bookingDetails.js`, `backend/src/services/journeys.js`, the airline table and its generator (if kept), the backfill script, the mockup file, the journey card and Plan journey row components.
- Changed: `backend/src/services/mcp/tools.js`, `mcp/validate.js`, `mcp/apply.js`, `services/claude.js`, `services/importer.js`, `services/bookings.js`, `services/stops.js` (Remove on a journey), `services/trips.js` and `services/lookups.js` (day geography, D-40-27), `backend/src/utils/airports.js` and `frontend/src/utils/airports.js` (bare codes); `frontend/src/pages/LogisticsTab.jsx`, `components/logistics/*BookingCard.jsx`, `TicketStubCard.jsx`, `AddBookingModal.jsx`, `bookingForm.js`, `components/timeline/Timeline.jsx`, `TransitStop.jsx`.
- Docs: `docs/ENGINEERING.md` (bookings and Plan sections) and `docs/DECISIONS.md` as each wave ships.
- No migration. The next free number stays 042.
