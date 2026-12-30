# Implementation Plan 47 — Paste a Plan

**Status:** **WRITTEN 2026-12-31. Not approved, nothing built.** The owner ruled the scope and D-47-1 to D-47-9 on 2026-12-31 (§3). Two owner questions are open (§4). W0 is a measurement and gates every later wave.

**Origin.** The session that scoped sign-in for the connector (Plan 46, shelved by the owner 2026-12-31) ended on a different way to lower the barrier for a friend trying Trippy: plan the trip in the assistant they already use, copy the result, paste it into Trippy. No connection, no token.

**Scope in one sentence:** New Trip reads a whole plan a person brings (pasted text, a screenshot, a PDF, later a Word or Excel file) and offers the trip, its bookings, its places day by day and its undated places for review, and saves them in one go.

**Not in scope.**
- Sign-in for the connector. Shelved; this plan does not reopen it.
- Any model call on the MCP path (Plan 28 cost boundary).
- Trippy inventing or adding places of its own to a pasted plan. The reader copies what the plan says.
- Trippy assigning an undated place to a day. Undated places go to Saved, and Plan already offers saves back to each day (D-44-3).
- A paste that changes or removes what a trip already holds. A paste only adds.
- Reading a plan from a link (a shared chat URL, a Google Doc).

---

## Bottom line, in plain language

**What changes.** Take an invented plan a friend copied out of their assistant: five days in Lisbon in May, two flights, "Check-in Hotel Avenida Palace" on day 1, about twenty places across the days, and three more under "still to fit in somewhere".

| | Today | After this plan |
|---|---|---|
| Paste it into New Trip | The two flights are found. The hotel is found one time in two. Every place is dropped without a word | One review: the trip and its dates, the flights, the hotel stay, the places on each day, and three places "saved for later" |
| A plan with no bookings | "We couldn't find any bookings in that." Start from scratch | The same review, with no bookings in it |
| A plan with no dates | Dead end | The review asks for a start date and the days follow from it |
| "Check-in W Shanghai" on day 1, no reference | Sometimes a booking, sometimes nothing | A hotel stay for the trip, marked as assumed, which the person can edit or remove |
| "Afternoon tea at the Banyan Tree" | n/a | A place on that day, never a hotel stay |
| A street stall or a photo spot no map knows | n/a | Kept, shown as having no pin yet, never dropped |
| A screenshot or PDF of an itinerary | Bookings only | The same full review |
| A Word or Excel file | Refused: "use an image or PDF" | Read like pasted text (W4) |
| Paste into the co-pilot inside a trip | Works for places, but under half get a map pin | Places get their pin; the box takes several lines (W5) |

**Cost.** One new reader (a model call of about 2 to 3 cents per paste, measured on the current reader). One new review screen. One server operation that saves a reviewed plan. Saved learns to hold a place Discovery never listed. Two new dependencies for Word and Excel (W4 only). Probably no migration (F-47-12); the next free number is 046.

**What it cannot do.** It does not check that a pasted place exists: an assistant's invented café arrives as a place with no pin. It does not read a plan while the person's AI is paused. It does not merge a paste into a trip that already has a plan, except through the co-pilot (W5).

---

## 1. Validated facts (do not re-derive)

Read from the code at `19094d9` and measured on 2026-12-31 on a scratch database with three invented plans (a full Lisbon plan with flights, a Kyoto plan with no dates, five Taipei places). 12 reader and co-pilot calls and two applies, $0.37 in total, Google Places key empty.

**What a paste does today**
- **F-47-1.** New Trip already opens on a paste box (`NewTripModal.jsx`, `CaptureInput.jsx`): text up to 100 KB, images up to 5 MB, PDFs up to 10 MB, four inputs at most. Any other file type is refused in the browser (`importApi.js` `fileToInput`). `deriveTripPrefill` fills the title, dates and destinations from the extracted bookings.
- **F-47-2.** The trip and its bookings are saved by two requests from the browser, one after the other (`TripsHomePage.jsx` `handleCreateTrip`: create the trip, then `importApi.confirm`). A failure of the second leaves a trip with no bookings.
- **F-47-3.** The import reader (`extractBookings`, Sonnet 5.5 at `medium`) returned both flights of the full plan on 2 runs of 2, the hotel ("Check-in Hotel Avenida Palace", no reference) on 1 run of 2, and no place on any run. When it took the hotel it gave it the whole trip, first day 15:00 to last day 11:00. It never made "afternoon tea at the Four Seasons Hotel Ritz" a hotel. The two plans with no booking returned `travel_no_booking`, which New Trip shows as "We couldn't find any bookings in that." 1.4 to 9 seconds and 1.1 to 2.7 cents a call.
- **F-47-4.** The co-pilot (Sonnet 5.5 at `low`), given the same pastes as a message on a trip that already had dates, proposed 22 and 23 valid `add_stop` operations for the full plan on the right days, set only the three times the plan stated, refused the flights and the hotel and said to add them in Logistics, and kept the vague and the invented places. 10 to 29 seconds and 3 to 8 cents a turn. One attempt was refused once for an unexpected field and corrected itself.
- **F-47-5.** A paste with its line breaks removed (what the one-line `<input>` in `CopilotPanel.jsx` does to it) was read as well as one with them.
- **F-47-6.** Undated places had no home: the full plan's "still to fit in" items were left out of the proposal, and the five anchor places were spread over days of the co-pilot's own choosing.
- **F-47-7.** The co-pilot searched the Discovery catalogue 3 to 5 times a turn for a paste, to no use, and told the traveller the stops "have no map pins yet". That is untrue: pins are looked up when the proposal is applied.
- **F-47-8.** Applying 23 stops took 26 seconds with the place lookups already cached; 21 photo-descriptor calls made one after another were about 19 seconds of it (0.2 cents). A first-time apply, with paced lookups, was not timed. The apply route answers once at the end with no progress (`routes/copilot.js`), and production's tunnel cuts a response that is silent for 100 seconds.
- **F-47-9.** 10 of the 23 stops got a pin, on the free lookup alone. Every stop titled as an activity failed ("Dinner at Cervejaria Ramiro", "Afternoon tea at Four Seasons Hotel Ritz Lisbon"), because a co-pilot stop has no place name apart from its title: `COPILOT_RULES.addStopKeys` has no `locationQuery`, and `enrichStop` falls back to the title. `MCP_RULES` has `locationQuery` and `photoQuery`.

**What exists to build on**
- **F-47-10.** `EXTRACTION_OUTPUT_SCHEMA` and its rules (D-34-1 to D-34-5): an API-enforced schema, no optional property, `""` for "not given", 4 of 16 union definitions used. `extractBookings` labels each file "File n of N" and each booking names its `sourceFiles` (D-38-1).
- **F-47-11.** `services/itineraryOps.js` validates, resolves and writes a batch of stop operations in one transaction under an explicit rules profile (D-39-7). Under `MCP_RULES` a stop carries `locationQuery` and `photoQuery`, no model call is made for a photo (D-39-4), an unconfirmed pin is never stored (D-39-15), and `previewStopLocation` reports `pinned` or `no_pin` before anything is written (D-39-16). Stops resolved in one batch share `claimedPhotoIds`.
- **F-47-12.** `saved_places` (migration 044) holds its own copy of a place and has a `source` column that defaults to `'discovery'`. `category` and `description` are `NOT NULL`. `savePlace(tripId, viewerId, placeId)` accepts only an active catalogue row. A save is matched to its catalogue row by city key, country and `normalized_name` on every read.
- **F-47-13.** `createTrip(userId, input, { prewarmDiscovery })` needs a title, start and end date. `POST /api/ai/preview` shows a trip form its pause dates before it is saved (D-43-15), and New Trip already passes it the captured bookings.
- **F-47-14.** Every model call goes through `getClient(actor)` (`claude.js`) and is listed in `tests/aiRegionLock.test.js`. While AI is off, New Trip shows `ImportPaused` in place of the paste box (D-43-10).
- **F-47-15.** `backend/scripts/modelEval/` holds the measuring harness: a recorder for every model call, recorded prices (`lib/pricing.mjs`), a cost stop, a working copy of the database, and `renderExtractionFixtures.mjs`, which renders an invented booking to a screenshot and a PDF.
- **F-47-16.** Mainland China is in `UNSUPPORTED_REGIONS`. A pasted Shanghai plan is read while the person plans at home; the trip it creates pauses their AI on its own dates, and the form says so first (F-47-13).

---

## 2. Design

**2.1 One reader for the whole plan.** `readPlan({ actor, files })` in `claude.js`, with its own profile row in `MODEL_PROFILES` and its own frozen output schema under the D-34 rules. It returns:
- the trip: a title, a start and end date (`""` when the plan gives none), the number of days, the destinations with country codes;
- the bookings, in the import reader's own booking shape, so the booking cards, `toBookingConfirmPayload` and `bookingDetails.js` are reused unchanged;
- the days, each with its places in the plan's order;
- the undated places.

A place carries two names (F-47-9): `name`, the place itself, which is what the map lookup searches ("Cervejaria Ramiro"), and `title`, what the day shows ("Dinner at Cervejaria Ramiro"). It also carries a type, a time only when the plan states one, a note, the city, one of Discovery's eight categories, and a photo search phrase, so saving makes no photo-descriptor call (F-47-8).

One call is preferred over two, because telling a stay from a meal at a hotel needs the whole plan. W0 decides: if the joined schema will not compile inside the D-34-5 budget, the bookings stay on `extractBookings` and a second call reads the places, both on the same input.

**2.2 What counts as a booking (D-47-2).** A flight, train, bus or ferry the plan gives a time or number for. A hotel the plan has the traveller staying at ("check-in", "staying at", "hotel:"), whether or not a reference is printed. A stay runs to the next stay's first night, or to the trip's end when the plan names no other. A stay the reader worked out this way is marked assumed and says which line it came from. A meal, tea, bar or spa at a hotel is a place. A restaurant reservation is a place with a time.

**2.3 Review.** The existing two steps of New Trip become: paste, then review. Review shows the trip form (as today), the bookings (today's cards), the plan day by day, and "Saved for later". Every item can be removed before saving; a booking can be edited as today. Each place shows whether Trippy found it on the map; that check fills in row by row after the screen opens, through `previewStopLocation`. A place with no pin is kept and says so (D-47-5). With no dates in the plan, the form's start date is empty and required, and the days are laid from it.

The screen's layout is not designed here. W3 starts with a mockup the owner approves (Q-47-1).

**2.4 One save.** One server operation takes the reviewed plan and writes the trip, its bookings, its stops and its saves. Lookups run first and report progress as they go, so the response is never silent for long (F-47-8); the writes then happen in one transaction, so a failure leaves no half-made trip (F-47-2). Stops go through `itineraryOps` under a new rules profile for a reviewed plan, which carries `locationQuery` and `photoQuery` and makes no model call. The uploaded input is stored as an import artifact as today, so a booking's documents still show the file it came from (D-38-1).

**2.5 Undated places go to Saved (D-47-3).** A save may be made from a pasted place, with `source` naming where it came from, for the person who pasted. If the city's catalogue holds a place of the same name, the save is that place, exactly as a save made from a Discovery card. If not, the save stands on its own copy. Plan's saved line and block (D-44-3) and Discovery's Saved tab then show it with no further change, which W2 proves.

**2.6 The region lock.** `readPlan` takes `actor`, gets its client from `getClient(actor)` before any `try`, and joins `tests/aiRegionLock.test.js`. The save makes no model call. While AI is off the paste box is `ImportPaused`, as today (D-47-6).

**2.7 Word and Excel (W4).** Turned into text before the reader sees them: a Word file to its paragraphs and tables, an Excel file to its rows, sheet by sheet. No model call is added. W4 first checks whether the reader's API accepts either format directly, and whether the conversion belongs in the browser or on the server.

**2.8 Inside a trip (W5).** The co-pilot's `add_stop` gains the place name as its own field, its message box takes several lines, and its instructions gain a short section for a plan the traveller brings: use the traveller's places as given, do not search the catalogue for them, name what was left out, and never say a stop has no pin. The co-pilot still creates no booking and still changes nothing without an applied proposal.

---

## 3. Decisions (owner, 2026-12-31)

- **D-47-1: the paste starts at New Trip and reads the whole plan.** Trip, bookings, places by day, undated places, one review, one save. The friend has no trip when they paste.
- **D-47-2: a hotel stay is judged by meaning, not by a reference.** "Check-in W Shanghai" on day 1 with no other hotel named is the hotel for the whole trip. "Banyan Tree Shanghai, afternoon tea" or dinner at a hotel restaurant is never a stay. An assumed stay says it is assumed and can be edited or removed in review.
- **D-47-3: undated places go to Saved, and Saved may hold a place Discovery never listed** (a photo spot, a street stall, a café). This amends Plan 44, where a save could only be made from a catalogue place. The owner's reason: saves later help fill the itinerary.
- **D-47-4: sources.** Pasted text, screenshots and PDFs first. Word and Excel files in their own wave, after the reader is proven.
- **D-47-5: a vague or unfindable place is kept**, shown as having no pin, never dropped and never given a guessed pin.
- **D-47-6: while AI is paused the paste box is the existing paused notice.** Nothing new is built for it.
- **D-47-7: every test plan, booking and file is invented, and a cheaper model writes them.** The owner makes no fictitious booking by hand. No real booking, name or reference enters a fixture.
- **D-47-8: pasting inside an existing trip is done by improving the co-pilot**, as the last build wave.
- **D-47-9: the plan is number 47.** 46 stays with the shelved sign-in.

W2 and W3 stamp D-47-2, D-47-3 and D-47-5 in the code they govern and add the Plan 44 amendment to `docs/DECISIONS.md`.

---

## 4. Owner questions

**Q-47-1. The review screen needs your approval as a mockup before it is built.**
It is the one new screen, and it has to show up to forty items on a phone without reading as a form. Example: the Lisbon plan is 2 flights, 1 hotel, 23 places on 5 days and 3 saved for later. You gain a say in its look before any code; it costs one review round at the start of W3. Recommended: yes, with the mockup made from real screens of the app as in Plan 44.

**Q-47-2. Does a pasted save show to trip-mates like any other save?**
Plan 44 made every save visible to everyone on the trip, with the saver's name (D-44-1). Example: you paste a plan with "the ginjinha stall" undated, and your travel partner opens Saved for Lisbon. Recommended: yes, the same rule, because a second rule for one kind of save is a thing to explain and to get wrong.

---

## 5. Waves

### W0 — Measure the reader (no product code)

**Orchestrator:** Opus 5.6 at high effort, because the wave ends in a go or no-go that every later wave rests on. One Sonnet 5.6 subagent writes the invented test plans and files (D-47-7); the orchestrator writes the reader prototype and the scoring and reads the results itself.

- **W0.1 Test material, by the subagent.** At least 16 invented plans under `backend/scripts/modelEval/fixtures/plan/`, each with an answer sheet (the trip, bookings, places per day and undated places a careful person would read from it). They cover: a full plan with flights and a referenced hotel; "Check-in" with no reference and no other hotel (D-47-2); two hotels in two cities; a meal, tea and bar at hotels; a plan with day numbers and no dates; a bare list of places; a plan in a markdown table; a plan in the long chatty style assistants write; one in Chinese and one mixing two scripts; a mainland China plan (F-47-16); a plan with a place that does not exist; a plan of 14 days; a plan with a train bought on the day; text that is not a plan. Each as pasted text, and six of them also as a phone screenshot and a PDF through the existing renderer (F-47-15), and four as a Word and an Excel file for W4. Every name, reference and number invented.
- **W0.2 The reader prototype**, in `scripts/modelEval/` only: the schema of §2.1, compiled against the API, one call and two calls.
- **W0.3 Scoring**, against the answer sheets: bookings found and not invented; stays right (D-47-2); places kept, on the right day, in order; nothing added; undated places kept apart; times only where stated; the place name usable for a lookup.
- **W0.4 Timing**: the reader on the longest plan, and the first-time map check of 25 places with an empty cache (F-47-8).

**Gates.** Go when, across the corpus: no booking is invented; every stay case is right on 3 runs of 3; at least 95% of places are kept and on the right day; no place is added; the longest plan is read without a cut-off; and the schema compiles. A miss is brought to the owner with the cases, not tuned around. Budget: $10, stop and report.

**Verification:** the run files, the score table and the cases that failed, in the plan's W0 result section.

### W1 — The reader and the save (backend)

**Orchestrator:** Opus 5.6 at high effort, coding it itself. One writer: the reader's contract, the rules profile and the one-transaction save are tightly joined, and the region lock and the D-34 rules leave no room for a near miss.

- `readPlan`, its schema, prompt and profile as W0 settled them; the D-34 tests extended to the new schema; `tests/aiRegionLock.test.js`.
- The import artifact stores the read plan; the reuse of an identical upload still makes no model call.
- The rules profile for a reviewed plan in `itineraryOps.js`.
- The save: lookups with progress, then one transaction for trip, bookings and stops. Saves join in W2.
- The map check for the review screen.

**Verification:** `npm test`; the live smoke on three W0 plans; a save of the Lisbon plan on a scratch database, read back row by row; a save cut off mid-lookup leaves nothing behind.

### W2 — Saved holds any place (backend)

**Orchestrator:** Opus 5.6 at medium effort, coding it itself. A small change to a rule with many readers.

- A save made from a pasted place (§2.5), matched to a catalogue row when one exists. Confirm first whether any column must change (F-47-12); if so, migration 046, additive.
- The save operation of W1 writes the undated places.
- The Saved tab, Plan's saved line and block, MCP `get_trip` with `saved`, and `add_stop` by `savedId` proven against a save with no catalogue row.
- `docs/DECISIONS.md`: the Plan 44 amendment.

**Verification:** `npm test`; on a scratch server, a pasted undated place appears in Saved, is offered on an empty day, is added to it, and then no longer counts as unplanned.

### W3 — The review screen and New Trip (frontend)

**Orchestrator:** Opus 5.6 at high effort for the mockup and the review; one Sonnet 5.6 subagent builds the screen from the approved mockup, briefed with the obsidian, field-size and safe-area rules. It can run beside W2: no file is shared.

- The mockup, and the owner's approval (Q-47-1).
- New Trip: paste, then review (§2.3), on `ModalShell`; progress while saving; the empty Trips screen says a plan can be pasted.
- The pause-date line reads the plan's bookings and destinations (F-47-13).

**Verification:** in a real browser at 375px and desktop, on a scratch server: paste the Lisbon plan, the no-dates plan and the list of places; remove an item; edit the assumed stay; save; open the trip and check Plan, Logistics and Saved. A screenshot and a PDF through the same path. The paused state.

### W4 — Word and Excel

**Orchestrator:** Opus 5.6 at medium effort, coding it itself. Small, with one real choice to make (§2.7).

- The check of §2.7, then the conversion, the accepted types and size caps in `importApi.js` and `importer.js`.
- The four W0 files of each kind read to the same result as their pasted text.

**Verification:** `npm test`; the eight files through the browser.

### W5 — Pasting inside a trip (the co-pilot)

**Orchestrator:** Opus 5.6 at high effort, coding it itself. A change to the co-pilot's instructions moves every reply, so it is measured, not judged by eye.

- The place name on `add_stop` (tool schema, `COPILOT_RULES`), the several-line message box, the instructions of §2.8.
- The 20 existing co-pilot scenarios show no regression; three paste scenarios are added.

**Verification:** the harness results before and after; in a browser, paste the Lisbon places into an existing trip, apply, and count the pins against F-47-9.

### W6 — Deploy and the owner's pass

**Orchestrator:** Opus 5.6 at medium effort, through the `deploy` skill.

- One deploy after W1 to W3 pass together; W4 and W5 may follow in a second.
- The owner's click-script on production, with an invented plan.

---

## 6. Verification, for the whole plan

- No model call is added to the MCP path: `tests/mcpCostBoundary.test.js` stays green untouched.
- `tests/sharePrivacy.test.js` and the saved-places privacy rules hold: a pasted save reaches neither the public share nor a default `get_trip`.
- Every fixture is invented. Read `git diff --cached` for a real reference or name before every commit; never `--no-verify`.
- `python ops/map/build_map.py --check` on every commit; new files go on their stop in `docs/map/map.json`.
- Cost in production is one reader call per paste. W0 records the real figure per plan size.
