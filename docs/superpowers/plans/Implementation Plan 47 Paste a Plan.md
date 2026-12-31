# Implementation Plan 47 — Paste a Plan

**Status:** **APPROVED 2026-12-31. W0 COMPLETE. W1 COMPLETE 2026-12-31 (§5, "W1 Part B result"); its live check on three plans passed. W2 COMPLETE 2026-12-31 (§5, "W2 result").** **W3 COMPLETE 2026-12-31 (§5, "W3 result"): New Trip reads a pasted plan, walks through it in four steps and saves it.** **W4 COMPLETE 2026-12-31 (§5, "W4 result"): one box takes text, screenshots, PDF, Word and Excel, in New Trip and Import, and a picture can be pasted into a booking. W0 to W4 DEPLOYED 2026-12-31 at `ad2530a` (§5, "W6 result"); W5, Import reading a whole plan into a trip (D-47-28, D-47-30 to D-47-33), is DEPLOYED 2026-12-31 at `28cd02e` (§5, "W5 result" and "W6 result"); there is no scripted pass on production (owner, 2026-12-31): the owner uses it on real trips and reports what they find.** A town a day ends in no longer comes back as a place (0 of 127 arrivals), and the day's town was right on 230 of 230 nights. The gate "no place is added" is still missed, by rows of other kinds (§5, "W1 Part A result"). The owner ruled the scope and D-47-1 to D-47-33 on 2026-12-31 (§3).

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
| A Word or Excel file | Refused: "use an image or PDF" | Read like pasted text (W4, built) |
| A plan for a trip you already have | Import keeps its bookings and drops its places | Import reads all of it and lays it onto the trip's own days (W5) |

**Cost.** One new reader (a model call of about 2 to 3 cents per paste, measured on the current reader). One new review screen. One server operation that saves a reviewed plan. Saved learns to hold a place Discovery never listed. Two new dependencies for Word and Excel (W4 only). Probably no migration (F-47-12); the next free number is 046.

**What it cannot do.** It does not check that a pasted place exists: an assistant's invented café arrives as a place with no pin. It does not read a plan while the person's AI is paused. Inside a trip a paste only adds; it never changes or removes what the trip holds (W5).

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

**2.2 What counts as a booking (D-47-2).** A flight, train, bus or ferry the plan gives a time or number for. A hotel the plan names and has the traveller staying at ("check-in", "staying at", "hotel:"), whether or not a reference is printed, or lodging it shows as already reserved (D-47-13). A stay runs to the day the traveller next sleeps somewhere else, booked or not, or to the trip's end. A stay the reader worked out this way is marked assumed and says which line it came from. A meal, tea, bar or spa at a hotel is a place. A restaurant reservation is a place with a time.

**2.3 Review.** The existing two steps of New Trip become: paste, then review. Review is four short steps (D-47-19): the trip, what is booked, the days with "Saved for later" after them, and how you travel. Every item can be removed before saving; a booking can be edited as today. Each place shows whether Trippy found it on the map; that check fills in row by row after the screen opens, through `previewStopLocation`. A place with no pin is kept and says so (D-47-5). With no dates in the plan, the form's start date is empty and required, and the days are laid from it.

The screen's layout is not designed here. W3 starts with a mockup the owner approves (D-47-10).

**2.4 One save.** One server operation takes the reviewed plan and writes the trip, its bookings, its stops and its saves. Lookups run first and report progress as they go, so the response is never silent for long (F-47-8); the writes then happen in one transaction, so a failure leaves no half-made trip (F-47-2). Stops go through `itineraryOps` under a new rules profile for a reviewed plan, which carries `locationQuery` and `photoQuery` and makes no model call. The uploaded input is stored as an import artifact as today, so a booking's documents still show the file it came from (D-38-1).

**2.5 Undated places go to Saved (D-47-3).** A save may be made from a pasted place, with `source` naming where it came from, for the person who pasted. If the city's catalogue holds a place of the same name, the save is that place, exactly as a save made from a Discovery card. If not, the save stands on its own copy. Plan's saved line and block (D-44-3) and Discovery's Saved tab then show it with no further change, which W2 proves.

**2.6 The region lock.** `readPlan` takes `actor`, gets its client from `getClient(actor)` before any `try`, and joins `tests/aiRegionLock.test.js`. The save makes no model call. While AI is off the paste box is `ImportPaused`, as today (D-47-6).

**2.7 One box for everything (W4).** New Trip and Import take text, a pasted screenshot, a PDF, a Word file or an Excel file in one box, drawn in `docs/superpowers/mockups/plan47-w4-add-files.html`. W4's rules are in §5.

The reader's API accepts neither Word nor Excel: its documentation says to convert both to text or PDF first (checked 2026-12-31). The conversion runs **in the browser**. The file becomes a `text` input with its file name, which `validateInputs` already accepts, so the upload API, the stored artifact and the measured prompt do not change, and the pictures, comments and author details inside a file never leave the person's device. No model call is added.

**2.8 Inside a trip (W5).** Import reads a whole plan with New Trip's reader, and a review lays it onto the trip's own days before anything is saved (D-47-28). It only adds. The co-pilot is not part of this plan any more (D-47-29).

---

## 3. Decisions (owner, 2026-12-31)

- **D-47-1: the paste starts at New Trip and reads the whole plan.** Trip, bookings, places by day, undated places, one review, one save. The friend has no trip when they paste.
- **D-47-2: a hotel stay is judged by meaning, not by a reference.** "Check-in W Shanghai" on day 1 with no other hotel named is the hotel for the whole trip. "Banyan Tree Shanghai, afternoon tea" or dinner at a hotel restaurant is never a stay. An assumed stay says it is assumed and can be edited or removed in review.
- **D-47-3: undated places go to Saved, and Saved may hold a place Discovery never listed** (a photo spot, a street stall, a café). This amends Plan 44, where a save could only be made from a catalogue place. The owner's reason: saves later help fill the itinerary.
- **D-47-4: sources.** Pasted text, screenshots and PDFs first. Word and Excel files in their own wave, after the reader is proven.
- **D-47-5: a vague or unfindable place is kept**, shown as having no pin, never dropped and never given a guessed pin.
- **D-47-6: while AI is paused the paste box is the existing paused notice.** Nothing new is built for it.
- **D-47-7: every test plan, booking and file is invented, and a cheaper model writes them.** The owner makes no fictitious booking by hand. No real booking, name or reference enters a fixture.
- **D-47-8: pasting inside an existing trip is done by improving the co-pilot**, as the last build wave. *Replaced by D-47-28.*
- **D-47-9: the plan is number 47.** 46 stays with the shelved sign-in.
- **D-47-10: the review screen is approved as a mockup before it is built** (was Q-47-1). W3 starts with it.
- **D-47-11: a pasted save shows to everyone on the trip, with the saver's name,** the same rule as every other save (D-44-1; was Q-47-2).
- **D-47-12: a town the traveller only travels to is not a place** (was Q-47-3, ruled "fix it first"). A town they visit and leave again the same day is one. The reader's rule was changed and measured on new plans before W1.
- **D-47-13: a night with no named place to stay is not a booking** (was Q-47-4, ruled "no booking"). A stay is a booking when the plan names the lodging or shows it as already reserved ("our flat, booked, ref DEMO01"). A flight, train, bus or ferry needs a clock time or a service number. The night is used for the day's city instead.
- **D-47-14: a day given to the town itself gets one row** (was Q-47-5, ruled "add the row"). When a day has no place but the plan says what to do in the town slept in ("A full day in Bruges, follow the canals wherever they lead"), code adds one row for that town with the plan's words.
- **D-47-15: a place without a day in a town the trip does not hold stays saved under its own town, and the review says so** (was Q-47-6, found in W2). "Sapa terraces" on a trip that never sleeps in Sapa reads, for example, "Saved under Sapa, which is not in this trip yet". It is not on the trip's Saved tab and Plan does not offer it; it shows when Sapa is opened in Discovery, or once the trip holds Sapa (D-44-11). Giving such places a heading of their own in the Saved tab was considered and not chosen: it needs a link from a save to a trip, so a migration and a screen change. Three of the four undated places of the 14-day Vietnam plan are such places.
- **D-47-16: each day in the review has a small map** (was Q-47-7). A wrong pin (F-47-27) shows only beside the day's other pins. `/:id/pins` answers only `pinned` or `no_pin` and a name today, so each pin also has to carry its display position and the answer its map tiles.
- **D-47-17: interests, travellers and pace come last in the review** (was Q-47-8).
- **D-47-18: "Saved for later" shows no pin state** (was Q-47-9), because a saved place gets its pin only when a day takes it. `/:id/pins` stays days-only.
- **D-47-19: the review is split into steps, never one long scroll.** The first mockup put everything on one sheet and the owner turned it down: "basically a trip dump, in a nicer interface". The trip and its bookings come first, then the days with a day picker, so nobody has to scroll through a 7 to 10 day trip, and how you travel comes last.
- **D-47-20: the days step shows one day at a time,** with its map open, day pills and a row that leads to the next day (was Q-47-10). All days in one scroll was drawn beside it and not chosen.
- **D-47-21: the first step offers "Save it now",** for someone who trusts the plan (was Q-47-11). It shows whenever nothing blocks the save.

- **D-47-22: a copied screenshot can be pasted straight in** (2026-12-31, the owner's own request), in New Trip, in Import and in a booking's documents. It is part of W4, and W4 may redesign the upload sheet.
- **D-47-23: Haiku 5.5 writes the test files** a wave still needs, such as Word and Excel plans. This narrows D-47-7's "a cheaper model". Everything in them stays invented.

- **D-47-24: the upload sheet is approved as drawn** in `plan47-w4-add-files.html` (was Q-47-12).
- **D-47-25: four things at a time stays the limit** (was Q-47-13). Raising it means measuring both readers again.
- **D-47-26: New Trip and Import handle an upload the same way** (was Q-47-14, from the owner's "both should do the same job"): one box, the same files, the same refusals. A Word or Excel file is not listed under the booking's Documents, because only its words are kept.
- **D-47-27: a phone gets a Paste button, as long as it stays small** (was Q-47-15). It uses the same hook as every other way in. If it needs more than the button and one clipboard read, it is left out and the result says so.
- **D-47-28: inside a trip, Import reads the whole plan** (was Q-47-16; replaces D-47-8 and the old W5). It uses New Trip's reader and review, and lays the plan onto the trip's own days. The reason: after W4 the co-pilot is the weakest way in. It takes text only, no bookings, leaves out places without a day (F-47-6), and got a pin for 10 of 23 stops (F-47-9), while New Trip has all of it, measured.
- **D-47-29: the co-pilot gets a plan of its own, after W5.** Its findings, direction and order are in `docs/superpowers/reviews/2026-12-31-copilot-review.md`: first what it can see, then suggestions that can be judged, then one-tap jobs. The two useful parts of the old W5, a place name on `add_stop` and a message box of several lines, move there.
- **D-47-30: Import leaves out what the trip already has, and says so** (was Q-47-17). Each place or booking left out has one tap to add it all the same. What counts as already there is in W5, design 3. Places go by name, so two spellings of one place both go in.
- **D-47-31: in Plan, Add Place and Import share a “+ Add” menu** (was Q-47-18, the owner's idea in place of a third button). There is one Import; in Logistics its button reads “Import”.
- **D-47-32: a plan lands on the trip through a calendar, and new places go among the ones already there by time** (approved with W5's mockup). Tapping a day puts day 1 there. Trip dates change only when the person chooses it, and only with the save.
- **D-47-33: on an arrival day, the journey goes first** (Q-47-19). A flight, train, bus or ferry already in the trip that brings you to a town goes before the plan's places without a time in that town, as in New Trip. A time the plan states still decides, and what the plan puts in the town you leave stays above the journey. The case: the 07:20 flight to Lisbon stood below "Praça do Comércio, then the castle".

W1 stamps D-47-12, D-47-13 and D-47-14 (`planRules.js`) and D-47-5 (`planImport.js`), W2 stamped D-47-3 (`savedPlaces.js`, `planImport.js`) and added the Plan 44 amendment to `docs/DECISIONS.md`, and W3 stamped D-47-2, D-47-15 to D-47-21 (`utils/planReview.js`, `components/planReview/`, `planImport.js`). W4 stamped D-47-22 and D-47-24 to D-47-27 (`clipboardPaste.js`, `useSheetIntake.js`, `useCaptureInputs.js`, `captureFile.js`, `CaptureInput.jsx`, `PastedDocument.jsx`). W5 stamped D-47-30 to D-47-33 (`planInTripRules.js`, `planIntoTrip.js`, `importReview.js`, `FitBookingCard.jsx`, `StepDates.jsx`, `AddMenu.jsx`).

---

## 4. Owner questions

None open.

Answered: Q-47-19 (does a flight already in the trip stand before a plan's places without a time?) was answered yes on 2026-12-31 and is D-47-33. Q-47-17 and Q-47-18 were answered on 2026-12-31 with the approval of W5's mockup and are D-47-30 and D-47-31. Q-47-16 was answered on 2026-12-31 and is D-47-28. Q-47-12 to Q-47-15 were answered on 2026-12-31 and are D-47-24 to D-47-27. Q-47-10 and Q-47-11 were answered on 2026-12-31 with the approval of the mockup and are D-47-20 and D-47-21. Q-47-7, Q-47-8 and Q-47-9 were answered on 2026-12-31 and are D-47-16, D-47-17 and D-47-18. Q-47-6 was answered on 2026-12-31 and is D-47-15. Q-47-5 was answered on 2026-12-31 and is D-47-14. Q-47-4 was answered on 2026-12-31 and is D-47-13. Q-47-3 was answered on 2026-12-31 and is D-47-12. Q-47-1 and Q-47-2 were answered on 2026-12-31 and are D-47-10 and D-47-11.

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

#### W0 result (2026-12-31)

**Verdict: a recommended go, not a clean one.** Five of the six gates pass. "No place is added" does not: the reader sometimes lists the town a person travels to as a place of its own. Nothing was tuned after seeing it; the owner then ruled it should be fixed (D-47-12). **The second pass below corrects this result:** the fix works, and "no booking is invented" does not hold for a night with no hotel named (Q-47-4, §4).

**In plain language.** Trippy can read a whole plan. In the 198 reads that completed, over 25 invented plans, it never invented a booking, never took a meal at a hotel for a stay, never lost a place, never put one on the wrong day and never made up a time. The one fault: "thu 7, over to Granada by train. Mirador de San Nicolás at sunset" can come back as two places, "Granada" and the viewpoint, so the review shows one row too many.

**The gates**, over every read (pasted, screenshot, PDF; the orderly and the messy plans):

| Gate | One call (87 reads) | Two calls (112 reads) |
|---|---|---|
| No booking invented (corrected by the second pass) | pass, 0 (162 of 162 found) | pass, 0 (210 of 210 found) |
| Every stay case right | pass, 67 of 67 | pass, 87 of 87 read (one read lost its connection, below) |
| 95% of places kept, right day | pass, 1,225 of 1,225 | pass, 1,581 of 1,581 in the plans read |
| No place added | **miss, 3 rows** | **miss, 6 rows** |
| Longest plan not cut off | pass, 9,949 tokens of 32,000 | pass, 11,138 tokens |
| The schema compiles | pass, only after reshaping, no room left | pass after the same reshaping, room left |

The pasted plans ran three times on both designs. The six screenshots and six PDFs ran three times on two calls and once on one call.

**Every failing case:**

| Plan | What the reader did | How often |
|---|---|---|
| `messy-stays-at-the-end` | "over to Granada by train" became a place "Granada" | two calls 3 of 3, one call 1 of 3 |
| `messy-stays-at-the-end` | "down to Málaga" became a place "Málaga" | two calls 3 of 3 |
| `messy-return-to-first-hotel` | "train up to Rouen" became a place "Rouen" | one call 1 of 3 |
| `kyoto-day-numbers-no-dates` | "dinner near the hotel" became a place | one call 1 of 3 |
| `lyon-weekend-no-year` | not read: "Connection error", nothing to do with the plan. Repeated once, and right | two calls 1 of 4 |

**Time and cost:**

| | One call | Two calls |
|---|---|---|
| Usual plan, pasted (9 to 22 places): wait | 9.2 s | 6.7 s |
| Usual plan, pasted: cost | $0.029 | $0.034 |
| Longest plan (14 days, 79 places): wait | 46 s | 37 to 40 s |
| Longest plan: cost | $0.114 | $0.13 |
| Screenshots | 10 to 17 s, $0.04 to $0.06 | 5 to 12 s, $0.05 to $0.08 |
| PDF | 9 to 16 s, $0.03 to $0.05 | 5 to 11 s, $0.04 to $0.06 |
| Not a plan | 1 to 2 s, $0.012 | 1 s, $0.017 |

The first map check of 25 places takes **25 seconds** with an empty cache, one map request a second by the free service's own rule. 17 of the 25 got a pin. The Lisbon plan's 19 dated places took 19 seconds and all 19 got a pin, against 10 of 23 when a whole phrase was searched (F-47-9): asking for the place's own name works.

W0 spent **$8.09** of $10, against the $6 to $7 estimated before the first run. The difference is the six messy plans, added when the first corpus came back almost perfect.

**Two calls, not one.** §2.1 prefers one call unless the joined schema fails to compile. As written there, it failed: the API refused it as too large. It compiles only with three changes to its shape, and then one more text field is refused. Both designs read stays equally well, which was the reason to prefer one, since each of the two calls sees the whole plan. Two calls take six more fields without complaint, and are faster. They cost about a sixth more, and either half can fail on its own.

**What W0 established for W1 to W4:**

- **F-47-17. The reader's shape.** `lib/planContract.mjs` is the measured contract. It differs from §2.1 in three ways: a booking's `details` are a list of key and value, there is no per-field confidence (the app reads only the overall one), and undated places sit in the day list under an empty day. `toPlan()` folds the first and last back into §2.1's shape. The list loses the patterns that hold a flight number to digits (D-34-4), so the server has to check the form; all 30 flight codes read on one call and all 42 on two were usable as they came.
- **F-47-18. The live import reader is near the same limit.** Today's `EXTRACTION_OUTPUT_SCHEMA` compiles with one more text field and is refused with three. Any plan that adds to it must run a compile probe first.
- **F-47-19. One name, one script.** The reader keeps both when a plan writes "太古里 Taikoo Li". Searched like that, 7 of the 16 Chengdu and Chongqing places got a pin, and 太古里 landed on a metro line. With only the Chinese name it was 13, with only the English 15. W1 has to search one script at a time.
- **F-47-20. "Assumed" is over-cautious, never under.** No worked-out stay came back unmarked (0 of 90). Three in ten of the stays the sheets call stated were marked assumed, mostly where the nights are clear but no clock time is printed. W3's mockup should not make "assumed" look like a warning.
- **F-47-21. An either/or keeps both.** "Rosenborg Castle or the SMK" gives two places, each with a note that it is one or the other. The same holds for a rainy-day swap.
- **F-47-22. The longest read is up to 40 seconds of silence** unless the server reports progress, and it passes 10,000 tokens, so it has to stream.
- **F-47-23.** With two calls, the bookings half may write a summary that speaks of "the separate request". Trippy writes its own summary line.

**What the test does not show.** The plans are invented and written by a model. Only six are messy, and those gave eight of the nine extra rows. The subagent that wrote the sheets had once opened the reader's contract during the first batch. The orchestrator read every sheet, corrected two and reworded one line of one plan before any run, and changed no sheet or prompt afterwards. One fault in the scorer was fixed after the runs: it counted "SMK", which the sheet allows, as added because the name has three letters.

**W0 second pass (2026-12-31, D-47-12).** One rule was added to the reader: a town it only moves on to, arrives in or returns to is not a place; a town visited and left again the same day is. The rule was frozen before six new plans were written to test it (`towns-*`, 33 visited towns and 29 only travelled to). Two calls only.

| | Before the rule | After the rule |
|---|---|---|
| The 25 first plans, pasted: rows added | 6 | 0 (36 reads completed) |
| The six new plans: visited towns kept | not run | 99 of 99 |
| The six new plans: rows added | not run | 1 ("You'll reach Piran in time for sunset", 1 read of 3) |
| Places kept, right day | 1,047 of 1,047 | 703 of 703 |

The messy and the new plans ran three times, the orderly ones once. One messy read lost its connection and was not repeated. The gate is still missed by that one row (the third pass found more).

**The second fault: a night with no hotel named becomes a hotel booking.** It is not caused by the new rule: on `messy-stays-at-the-end`, eight reads with the old wording and eight with the new gave one each. The first 25 plans held hardly any such nights, so the pass on "no booking invented" above was luck. The new plans hold many:

| Plan | Bookings the reader made up | How often |
|---|---|---|
| `towns-nz-road-trip` | "Stay in" Tekapo, Queenstown, Te Anau, Dunedin | 3 of 3 |
| `towns-cyclades-ferries` | "Stay on Naxos", "Stay in Fira" | 3 of 3 |
| `towns-cyclades-ferries` | the ferry to Santorini, which has no time | 3 of 3 |
| `towns-mexico-notes` | Roma Norte and Oaxaca; Puerto Escondido | 3 of 3; 1 of 3 |
| `towns-yunnan-chinese` | Kunming and Dali; Lijiang | 3 of 3; 1 of 3 |
| `messy-stays-at-the-end` | Málaga, "not booked yet" | 2 of 3 |

That was Q-47-4, now D-47-13. Every real booking in these plans was still found and right. One smaller thing for W1: the city a traveller lands in and leaves at once (Athens, Christchurch) is listed among the trip's destinations.

The second pass cost $2.55, inside the "about $3" the owner agreed to. Plan 47 had then spent $10.64 on measuring.

**W0 third pass (2026-12-31, D-47-13).** The ruling is applied by code, not by the reader's judgement. Better wording alone was tried first: it cleared New Zealand, Mexico, Yunnan and Málaga, but "Three nights on Naxos" still came back as a booking. So the reader now states two facts about each stay, the lodging's name as printed and whether it is already reserved, and `keepsBooking()` decides. A named stay with no check-out now ends when the traveller next sleeps anywhere else, booked or not. This was frozen before four new plans were read (`nights-*`: named, unnamed, and reserved but unnamed).

| On the final version | Result |
|---|---|
| Nights with no hotel named that became bookings | **0**, in 49 reads of 35 plans (32 such bookings in 18 reads before) |
| Real bookings kept | 108 of 108, one with its departure station left blank because the plan does not print it |
| The new plans' stays: found, right first and last day | 36 of 36, 15 of them ended by an unnamed night |
| Reserved stays with no name kept | 12 of 12 |

In those 49 reads the code check never had to drop anything: having to give the name was enough. It stays as the guarantee. The four new plans were read three times on both halves; the other 31 were read on the bookings half only, the town plans twice and the rest once.

**The travelled-to town is not closed.** `nights-norway-loose-notes` brought it back: "bus to flåm" in 3 reads of 3, "boat to balestrand" in 2 of 3. Since D-47-12's rule that is 7 extra rows in 84 reads (Flåm 3, Balestrand 2, Piran 2), always one short travel line in terse or headed plans. Every wanted place was still kept (327 of 327 in this pass). More wording is not proposed. W1 needs the town slept in for each day anyway, to set the day's city, and code can use it the same way as here: a place that is only the name of the town slept in is not a stop. That covers Balestrand and Piran, and Granada, Málaga and Rouen from the first pass. It does not cover Flåm, a change of trains.

The third pass cost $1.94, of the "about $2" the owner agreed to. Plan 47 has spent $12.58 on measuring.

**Material:** 35 plans (19 orderly, 6 messy, 6 about towns, 4 about nights), six of them also as screenshots and PDFs, four as Word and Excel files for W4, all in `backend/scripts/modelEval/fixtures/plan/`. The commands are in that harness's README. The run files are under the git-ignored `backend/data/model-eval/runs/plan/`.

### W1 — The reader and the save (backend)

**Status:** Part A (the first bullet) measured 2026-12-31. Part B (the rest) built 2026-12-31, and its live check on three plans passed the same day.

**Orchestrator:** Opus 5.6 at high effort, coding it itself. One writer: the reader's contract, the rules profile and the one-transaction save are tightly joined, and the region lock and the D-34 rules leave no room for a near miss.

- First, the last piece of the reader: each day carries the town slept in (`""` when the plan does not say). It sets the day's city, and a place that is only that town's name is dropped by code (D-47-12, W0 third pass). Measured on the `towns-*`, `nights-*` and `messy-*` plans and on new ones before the rest is built; about $2.
- `readPlan`, two calls, its schema, prompt, profile and `keepsBooking()` as W0 settled them (D-47-13, F-47-17); the D-34 tests extended to the new schema; `tests/aiRegionLock.test.js`.
- The import artifact stores the read plan; the reuse of an identical upload still makes no model call.
- The rules profile for a reviewed plan in `itineraryOps.js`.
- The save: lookups with progress, then one transaction for trip, bookings and stops. Saves join in W2.
- The map check for the review screen.

**Verification:** `npm test`; the live smoke on three W0 plans; a save of the Lisbon plan on a scratch database, read back row by row; a save cut off mid-lookup leaves nothing behind.

#### W1 Part A result (2026-12-31): the town slept in

**In plain language.** Trippy now knows which town you sleep in each night, and stops listing that town as a thing to do just because you arrive in it. "Boat to Balestrand" makes the day a Balestrand day and adds no row. "Just walk round Óbidos all afternoon", sleeping there too, still gives a row.

**The rule.** In the places request, each day carries a `night`: the town as the plan writes it, its English name, its country, and `doneThere`, what the plan has the traveller do in that town as a whole. `keepsPlace()` then drops a row when its name is only the town slept in that night, its type is `explore`, and `doneThere` is empty. The second fact is there for the opposite fault: a town both slept in and visited stays. The row is judged against its own day's night, so a day trip on Tuesday to a town slept in on Thursday stays too. The bookings request is unchanged, so W0's booking results stand. The places schema compiles.

It was frozen (`planContract.mjs`, blob `a7bfe83`) before five new plans were written (`sleeps-*`), and was not changed after. The orchestrator corrected three of the new sheets and added the nights to the sixteen older ones, all before any run. 41 reads on two calls: the new plans three times, the older sixteen once, two of those again twice and one once more, and five orderly plans once, because the list now holds days with no place.

| | Result |
|---|---|
| Town slept in right, with its country | **230 of 230 nights** |
| Arrivals in a town slept in that came back as a place | **0 of 127** (Balestrand 2 of 3 reads and Piran 2 of 5 before) |
| Rows for a town both slept in and visited, kept | 15 of 18; the three lost are one line, Q-47-5 |
| Places kept, right day | 429 of 432, the same three |
| Bookings | 76 of 76 right, none made up; every stay right, 29 of 29 |
| Rows added | **12: the gate is still missed** |

As with `keepsBooking()`, the code check never had to drop anything: having a field to put the town in was enough. It stays as the guarantee, and is proven only on hand-made cases.

**The 12 added rows, read one by one:**

| Row | How often | What it is |
|---|---|---|
| "Bus to Flåm" | 3 of 3 | the known change of trains, not covered |
| "Train Flåm to Myrdal" | 1 of 3 | the end of a booked train, listed as a place too; new |
| "Probably a curry in the evening" | 3 of 3 | a meal with no restaurant named, which the prompt says is not a place |
| "Dinner back in Portree" | 3 of 3 | a meal in the town slept in. The sheet says no; the rule says something is done there, so the code keeps it |
| "Fish and chips on the harbour" (Ullapool) | 2 of 3 | the sheet's fault: the harbour is somewhere the plan goes |

The last eight are the traveller's own words from one chatty plan, each one tap to remove in review. No further wording is proposed for them.

**The lost Bruges day is older than this change.** The previous wording, run twice on the same plan, lost it both times. No W0 plan had such a day. Before, the day was missing altogether; now it is there with its town and its words, which is what makes Q-47-5 possible.

**For the rest of W1:**

- **F-47-24. The trip's destinations come from the nights, not from the reader's list.** The reader lists a city only flown out of, or one city twice (Lisbon 3 of 3, Christchurch, Glasgow, Paris). The unique night towns matched the sheet on 36 of 36 reads, against 30 of 36 for the reader's list. A plan with no nights (a bare list) falls back to the reader's list. Fewer false destinations also means fewer Discovery pre-warms.
- **F-47-25. The seeded `day.city` cannot carry the town.** In `deriveDayGeo` it is the last layer, below the previous day's city, so after a first hotel an unnamed night would keep that hotel's town. The town has to go into the day's own override (`city_override`, layer 1), and only on days where the bookings do not already give the same city, so that a hotel changed later still moves the day. The precedence (D-26-2, D-40-27) is not touched.
- **F-47-26. A tour of a town is named by the tour.** "Ghent food tasting tour" stands as the place's name in 10 of 12 rows, so the map search will likely find nothing. It is kept with no pin (D-47-5).
- The usable-form score for flight codes counts a flight whose plan prints no number (3 of 5 here). It is not a fault of the reader.

Part A cost **$1.78** of the "about $2" agreed. Plan 47 has spent $14.37 on measuring.

#### W1 Part B result (2026-12-31): the reader and the save

**What it is, in plain words.** The backend now takes a pasted plan, reads it, says which places it finds on the map, and saves the reviewed plan as a trip. Nobody can use it yet: the screen is W3.

**What was built.**

- `readPlan` in `claude.js`: two streamed requests, the prompt and schemas byte for byte as measured (a test pins their hashes). A half that breaks off is asked once more by itself. If a half still fails, the whole read fails with a named message, because half a plan would look like all of it.
- `planRules.js`: what counts as a booking or a place (D-47-12, D-47-13, D-47-14), destinations from the nights (F-47-24), Trippy's own summary line (F-47-23), one script per search (F-47-19), and the order of a day. It calls nothing. The measuring harness now uses this same code, and `lib/planContract.mjs` is gone.
- `planImport.js` and three routes, each answering as an event stream: `POST /api/import/plans` (read), `/:id/pins` (the map check), `/:id/save`.
- `PLAN_RULES` in `itineraryOps.js`. No migration.

**Details settled by the build, not owner rulings.**

- **An upload becomes one trip.** Saving it again, after a lost answer or a double tap, returns that trip with `alreadySaved`, so no separate key is needed. Pasting the same text again makes a fresh copy without a model call, and a deleted trip lets the plan be saved again.
- **Places are sent back by day number, never by date,** so changing the first day moves them all. The review screen must send each place's `ref`.
- **The save stops when its client goes away; a read does not.** A read is paid for, so it finishes and is there when the same text comes again.
- **A booking is put into its day by a rule** (`orderDay`): stated times first, then a journey before the first place in the city it reaches. A journey without a clock time is saved but is on no day, and the booking says so.
- **The undated places are read and returned, not saved.** W2 writes them.

**Checked.** `npm test`: 2,115 passed. All 236 recorded reads replayed through the new code give what was measured, plus the Bruges rows. A title that starts with its own time ("19:00 陈麻婆豆腐", 2 of 167 timed places) now drops it. Three invented plans were saved through the real routes on a scratch database, with recorded answers and real map lookups, and read back row by row. The Lisbon answer was recorded before the reader stated the nights, so its nights were filled in by hand; the other two are as recorded:

| Plan | Bookings | Places | On the map |
|---|---|---|---|
| Lisbon | 3 | 19 | 19 |
| Belgium | 2 | 10 | 4 |
| Chengdu and Chongqing | 3 | 16 | 15 |

A save cut off between lookups left no trip, day, booking or stop behind, on all three.

**Findings.**

- **F-47-27. Splitting the scripts does not mend 太古里 Taikoo Li.** Both halves were asked on the free map: the English name gives a metro line, the Chinese one the whole city. It is pinned about 4 km from Daci Temple, which stands next to it. The review screen should let a place be removed or its pin be seen, not only say "found".
- **F-47-28. Belgium's six places without a pin** are two walking tours and two tastings, each named by the tour (F-47-26), and two sights the plan names in English and the free map holds under their local names (Rubenshuis and Galeries Royales Saint-Hubert, both found when asked that way). Measured without the Google key, which production has.

**Live check (2026-12-31, with the owner's OK).** The finished `readPlan` read three W0 plans from the live model, once each, and all three passed: Lisbon in 11.0 s, the Lyon weekend with no year in 7.1 s, Kyoto by day numbers with no dates in 7.2 s. Each had the right dates and number of days, the right number of bookings of each type, a place on every day and the right town for the first night. The test does not compare every place or booking detail with the answer sheet. It cost $0.14, so Plan 47 has spent $14.51 of the $14.6.

**Not verified.** Photos: the scratch runs had no Unsplash key, so only the tests cover them. A read of a screenshot or PDF through the new code.

### W2 — Saved holds any place (backend)

**Orchestrator:** Opus 5.6 at medium effort, coding it itself. A small change to a rule with many readers.

- A save made from a pasted place (§2.5), matched to a catalogue row when one exists. Confirm first whether any column must change (F-47-12); if so, migration 046, additive.
- The save operation of W1 writes the undated places.
- The Saved tab, Plan's saved line and block, MCP `get_trip` with `saved`, and `add_stop` by `savedId` proven against a save with no catalogue row.
- `docs/DECISIONS.md`: the Plan 44 amendment.

**Verification:** `npm test`; on a scratch server, a pasted undated place appears in Saved, is offered on an empty day, is added to it, and then no longer counts as unplanned.

#### W2 result (2026-12-31): places without a day are saved

**What it is, in plain words.** "Still to fit in: LX Factory" now ends up in the trip's Saved tab when the plan is saved. An empty day offers it with one tap, and once it is on a day it no longer counts as waiting.

**F-47-12 answered: no migration.** Every column has an honest value for a pasted place. `source` is `'plan'`, `provenance` is `'pending'` (nothing has looked it up), `description` is the plan's own words or empty. The next free migration number stays 046.

**What was built.** `savePastedPlaces` (`savedPlaces.js`), called by `savePlan` with the trip, its bookings and its nights, inside the one transaction. The dry run does it too, so a place that cannot be saved is refused before any lookup. No model call and no map lookup is added.

**Details settled by the build, not owner rulings.**

- **`undated` is required in the save's body,** an empty list when there are none, so a screen that forgets it is refused and does not lose the places. Each needs its `ref` and its `category`. The answer lists `saved: [{ ref, cityName, inTrip }]`.
- **The same name means either name the catalogue holds.** "Oceanário de Lisboa" is matched to a place listed in English with that as its local name, so one place is not shown twice.
- **A name in two scripts is filed as name and local name,** "Taikoo Li" with 太古里, which is what the pin search needs (F-47-19).
- **The visit's own words are kept in the description** when they say more than the name ("Fado evening at …"), after a stated time.
- **A bare list of places can be saved as a trip,** with no booking and nothing on any day.

**Checked.** The backend tests pass, 2,132 in 85 files, and so does the map check. They ran in parts: the test runner twice crashed on closing (the known Windows fault) before printing one part's totals, and every file of that part passed when run by itself. On a scratch server, the recorded Lisbon answer (nights filled in by hand) was saved through the real routes with its fourth day emptied, 16 s with real map lookups. In a real browser at 375px and at 1280px: the three places on the Saved tab, the line on a day with stops, the block on the empty day. LX Factory was added from the empty day at 375px, Gulbenkian from the Saved tab at 1280px. The count went from 3 to 2 to 1, both read as in the trip, and both got a pin. MCP `get_trip` and `add_stop` by `savedId` are proven by test. No screen change was needed.

**Findings.**

- **F-47-29. A place outside the trip's cities is saved but not on the trip's list.** Ruled as D-47-15: the review says so.
- **F-47-30. The plan's note on a place gives way to Discovery's text** once Discovery lists a place of that name, at the save or in a later generation. That follows from §2.5 and Plan 44: a listed place is shown as Discovery has it.
- **F-47-31. "Details" on a pasted place with no note opens to nothing but who saved it.** Harmless, and left alone.
- **F-47-32. A trip-mate cannot save a pasted place too,** and the person who removes their own cannot put it back: the mark saves catalogue places only (Plan 44, settled by its W2 build).

**For W3.** §2.3 says each place shows whether it is on the map. `/:id/pins` checks the days only. It stays so (D-47-18).

**Not verified.** The Vietnam plan through the browser; the MCP path against a running server; a photo on an added place, because the scratch server had no Unsplash key.

### W3 — The review screen and New Trip (frontend)

**Orchestrator:** Opus 5.6 at high effort for the mockup and the review; one Sonnet 5.6 subagent builds the screen from the approved mockup, briefed with the obsidian, field-size and safe-area rules. It can run beside W2: no file is shared.

- The mockup, and the owner's approval (D-47-10).
- New Trip: paste, then review (§2.3), on `ModalShell`; progress while saving; the empty Trips screen says a plan can be pasted.
- A place without a day in a town outside the trip says which town it is saved under (D-47-15).
- The pause-date line reads the plan's bookings and destinations (F-47-13).

**Verification:** in a real browser at 375px and desktop, on a scratch server: paste the Lisbon plan, the no-dates plan and the list of places; remove an item; edit the assumed stay; save; open the trip and check Plan, Logistics and Saved. A screenshot and a PDF through the same path. The paused state.

#### W3 result (2026-12-31): the review screen

**What it is, in plain words.** New Trip now takes a whole plan. You paste it, wait a few seconds, and walk through four short steps: the trip and its dates, what is booked, your days one at a time with a small map each, and how you travel. "Save it now" on the first step skips the walk. "Start from scratch" is the form as before. The approved mockup is `docs/superpowers/mockups/plan47-paste-a-plan.html`.

**How it is built.** `NewTripModal.jsx` holds the state (paste, reading, review, saving, or the from-scratch form). `utils/planReview.js` holds every rule of the review and no React; its `layBooking` mirrors the backend's and a test holds them equal. `components/planReview/` draws the steps, `hooks/usePlanPins.js` runs the map check and `services/planApi.js` reads the three streams. The day map is loaded on its own, so Leaflet stays out of the Trips Home bundle. New Trip no longer uses the booking import, so its two-request save (trip first, bookings after, a banner in Logistics when the second failed) is gone; the import in Logistics is unchanged.

**Three changes to the backend, all in `planImport.js`:**

- `/:id/pins` first sends a `maps` event, the map settings of each day that has places, and every `pin` carries its `position` as that day's map draws it (D-47-16).
- A stored booking keeps only the dates the plan states. It used to be stored with its day numbers already turned into dates, and then moving the trip's first day would have left those bookings behind. The review and the save each work the dates out from the first day.
- A destination picked in the review keeps its `kind`, `placeId` and `bounds`, as in the trip form.

**What the check found and what was fixed:**

- **F-47-33. Day maps were kept by day number.** "Start the trip on …" numbers the days anew, so a day would have been drawn with another day's map, or none. They are kept by place.
- **F-47-34. On a phone, the reason a paste was not read lay under the paste box, out of sight.** It now stands above the buttons.
- **F-47-35. A plan's last day shows the town the plan ends in during the review, and the town the flight home lands in once saved** (Porto, then Zurich). That is the geography ladder's layer 3, as on every trip. Not changed.

**Verified.** Frontend 1,209 tests in 105 files, backend 2,134 tests, build. In a real browser at 375px and 1280px, against a scratch backend that replays recorded or invented answers and does real map lookups: a nine-day plan in three towns, the no-dates plan and the bare list, two screenshots and a PDF; a booking and a place removed; the assumed stay edited; a stopped save (nothing written after 20 s), a dropped save repeated; a trip made too short; bookings outside its dates; a mainland-China plan on its own map with the AI pause line; the paused state; a failed read and a text that is no plan. Plan, Logistics and Saved held what the review showed.

**Not verified.** A real model read through the new screen (the answers were replayed; W1 checked the reader itself on three plans). Photos (the scratch server has no Unsplash key). A real iPhone, its keyboard and its date fields.

### W4 — One box for everything, with Word and Excel

**Status:** COMPLETE 2026-12-31, deployed the same day (approved the same day, D-47-22 to D-47-27).

**Orchestrator:** Opus 5.6 at high effort, coding it itself. The parts share the same few files, and clipboard and spreadsheet faults are silent: a wrong hour or a picture in place of text looks like a normal result. One Haiku 5.5 subagent writes the words of the new test files (D-47-23).

**In plain words.** One box takes whatever you have. Take a screenshot, open New Trip or Import, press Ctrl+V, and it is in the box with a small picture of itself. A Word or Excel file goes in the same way and says what was found in it.

**What planning found (2026-12-31, on the running app and in a scratch folder):**

- **F-47-36. A pasted picture is ignored without a word,** in the text box and beside it. On opening, the focus is on the Close button, so a paste has to be caught for the whole sheet, not by the text box.
- **F-47-37. Added files land below the buttons.** With two files added, the second is out of sight at 375px and at 1280px. A browser names every pasted picture `image.png`.
- **F-47-38. A few large screenshots cannot be read, and the reason given is wrong.** Four of 4.5 MB each pass the 5 MB check, then exceed the server's 16 MB request limit. Import would show "request entity too large"; New Trip says "Try again", which can never work.
- **F-47-39. The browser takes any picture type, the server takes three.** A GIF or an iPhone HEIC photo comes back as `Input 0: unsupported mediaType "image/gif" for kind "image"`.
- **F-47-40. A drop outside the dashed box is not caught,** so the browser is free to open the file in place of Trippy.
- **F-47-41. The W0 Excel files hold only text cells, so they cannot show the hard part.** With true cells, `read-excel-file` 9.3.34 gives a date object for a date, `1899-12-31T09:30Z` for 09:30, the date on the first row only of merged cells, nothing for a formula saved without its result, and the rows of **hidden sheets** with no sign that they are hidden.
- **F-47-42. `mammoth` 1.13.1 keeps what matters in a Word file:** headings, lists, tables with merged cells, text boxes and accepted insertions. It leaves out deleted text, headers and footers. It ran on two W0 files and one hard file.
- **F-47-43. Download size, compressed:** `mammoth` 93 KB, `read-excel-file` 18 KB. Both load only when such a file is added.

**What is built:**

- **The box** (`CaptureInput.jsx`), as in the mockup: text, the added things with a thumbnail or file kind, then Choose files, all in one carved field. The whole sheet takes a drop and a paste. Refusals stand above the buttons in both sheets (F-47-34). Import's "Extract" becomes "Read it".
- **Import says that it takes bookings only.** Its intro says so, and when it finds none in something about travel, it points to the co-pilot for places. With Excel accepted, a whole itinerary is far more likely to be dropped there, and its places must not vanish without a word (F-47-3). Neither line needs a change to the reader, whose schema is near its limit (F-47-18).
- **One hook for both sheets** (`hooks/useCaptureInputs.js`), in place of the same code in `NewTripModal.jsx` and `CaptureFlow.jsx`. The limit is counted where the item is added, so two quick pastes cannot pass it.
- **The paste rule:** if the clipboard holds words, the words are pasted; if it holds only a picture or files, they are attached. Excel puts both the cells and a picture of them on the clipboard, and the words are better and cheaper to read. The exception is a clipboard whose text is only the copied file's own name. Nothing is caught while a plan is being read, or in the review.
- **Names:** a pasted picture is "Screenshot 1", "Screenshot 2"; a chosen file keeps its name.
- **Pictures:** one that is not PNG, JPEG or WebP, or is over 2.5 MB, is redrawn in the browser as a JPEG at the same pixel size, so four always fit in one request. One the browser cannot open is refused at once in plain words. Files that are too large together are refused when added.
- **Word** (`mammoth`): headings, lists and tables as text. Pictures inside are counted and named as not read.
- **Excel** (`read-excel-file`): each visible sheet under its name, one line per row, columns kept apart. A date is written with its weekday and year and a time as 09:30, both from the cell's own clock with no zone conversion. Hidden sheets are left out and the item says so; their state is read from the workbook with `fflate`, which `read-excel-file` already brings.
- **Plain text files** (`.txt`, `.md`, `.csv`) are taken as they are. `.doc`, `.xls`, Pages and Numbers files are refused with what to do instead. Kinds are told by the file name's ending as well as its type, because a computer without Office may report no type.
- **A booking's documents** (`BookingSheet.jsx`, `BookingSheetHost.jsx`): Ctrl+V shows the picture and asks before adding it, because that sheet has no "Read it" to stop a stray paste.
- **The reading screen** shows what was added in place of a list of file names.
- The converters stay out of the service worker's precache.
- Not included: a higher limit (D-47-25), places from an import (Q-47-16), reading pictures inside a Word file, showing Word or Excel files as documents, and pictures in the co-pilot.

**Order:** the hook, the box and the paste rule; then pictures; then Word and Excel; then the booking sheet; then the paid check.

**Test files (D-47-23).** The eight W0 files stay. Three hard ones are added through `renderPlanOffice.py`: an Excel plan with true dates, times, merged days and a hidden old plan; a Word plan with a table, a text box and pictures; and a loose Excel plan with one column per day.

**Verification:**

- `npm test` in both folders, the build, and the converters and paste rule tested on their own.
- The converted text of all eleven files read line by line, before any paid read.
- **A paid check, about $0.50:** the eleven files read once each, scored on the harness against the answer sheets. The eight match their pasted text; the hard three lose no place, booking or date, and nothing comes from the hidden sheet. If merged days are misread, the converter repeats the day on each row.
- In a real browser at 375px and desktop: a real screenshot pasted in all three places; cells copied from Excel and text copied from Word (both are installed on the owner's computer; copying replaces what is on its clipboard, so ask first); a file copied in Explorer; a drop beside the box; five things; a HEIC file; four large screenshots; the paused state.
- **For the owner:** the Paste button on a real iPhone.

#### W4 result (2026-12-31): one box for everything

**What it is, in plain words.** New Trip and Import now have the same box. Take a screenshot and press Ctrl+V anywhere on the sheet, and it is in the box with a small picture of itself. A PDF, a Word file or an Excel file goes in the same way, and the box says what it found: "2 sheets, 27 rows. 1 hidden sheet left out". What Trippy cannot read is refused at once, in words that say what to do instead. In a booking, a pasted picture is shown with "Add this picture to Hotel Avenida Palace?" and kept only on a yes.

**How it is built.** `hooks/useCaptureInputs.js` holds the text and the things for both sheets, `hooks/useSheetIntake.js` catches a paste or a drop anywhere on a sheet, `utils/clipboardPaste.js` holds the paste rule, `utils/captureFile.js` opens every kind of file, `utils/pictureFile.js` redraws pictures, and `utils/wordToText.js` and `utils/excelToText.js` are the converters. The backend is unchanged. The phone's Paste button took one button and one clipboard read, so it stayed (D-47-27).

**The converted text.** All eleven files were read line by line: every word is there, dates and times are right to the minute, columns keep their place, merged days stand on their first row, and nothing of the hidden sheet is in it.

**The paid check: $0.55** (eleven files, once each; the wave's records now hold $14.92, and the harness's cap is $15.50).

| | Result |
|---|---|
| Places kept, on the right day | 176 of 176 |
| Bookings, with every checked field right | 35 of 35 |
| Stated times right; times made up | 25 of 25; 0 |
| Town slept in | 15 of 15 |
| Anything from the hidden sheet | nothing |
| Merged days misread | none, so the converter does not repeat the day |
| Places added | **2: "dinner near the hotel" became a place in the Excel version of the Lisbon and Kyoto plans.** In the earlier reads of the pasted texts this happened once, with Kyoto. The person can remove it in the review |
| Trip dates, days and destinations right | 10 of 11: Inverness, where the Scotland trip only ends, came back as a destination |

**What the work found:**

- **F-47-44. The reader refuses a picture with a side over 8,000 pixels.** A long scrolling screenshot can pass that. It is refused when added, with "Add it in two or three parts". A booking's document has no such limit, because it is only kept.
- **F-47-45. A picture's name and type are often wrong** (a WebP saved as .jpg), and the reader refuses a picture that is not what it says. The kind is read from the file's first bytes.
- **F-47-46. A text file from an older Windows program is not UTF-8,** and every accent in it would have been spoiled without a word. It is now read as what it is.

**Limits, accepted.** A hidden row or column on a visible sheet is read like any other. A formula saved without its result is an empty cell. A HEIC photo opens in Safari only, elsewhere it is refused with what to do. A file with a password is refused.

**Verified.** Frontend 1,299 tests, backend 2,124 (10 skipped), the build; the converters are two files of their own (16 KB and 99 KB compressed) and not in the precache. In a real browser at 375px with touch and at 1280px, against the scratch server: a picture pasted in New Trip, Import and a booking, "Add it" and "Not this"; text with a picture beside it, as Excel copies; a file with its name as text, as Explorer copies; a drop beside the box; a fifth thing; a HEIC and a `.doc`; one small and three 13 MB pictures (all opened in under a second, one request of 8.8 MB); an Excel and a Word file chosen; a paste and a drop while reading; a failed import; the reading screen; the paused state. The screens match the mockup.

**Real copies from Excel and Word (2026-12-31, with the owner's OK).** Copied in the installed programs and pasted with Ctrl+V on the scratch server, at desktop size. Excel put the cells' text and a picture of them on the clipboard, and the text was pasted, with every row and time; Word gave its text. Both landed the same in New Trip (in the field and outside it) and in Import, and did nothing in a booking.

- **F-47-47. Cells copied from Excel carry the date as it is shown.** "Thu 15 Apr" came without its year, while the same file added as a file says "Thu 15 April 2027".
- **F-47-48. Word leaves text boxes out of the plain text it copies,** without a word. The Scotland plan's dinner, which stands in one, was missing; added as a file, it is read. Accepted: it holds for every text field, and such boxes are rare in a plan.

**Not verified.** The other pastes were made-up clipboard events: a file copied in Explorer and a picture from the screenshot key were not tried for real. Import's reading of such files, because the scratch server refuses that model call; its reader and its request are unchanged. A HEIC photo in Safari. **For the owner:** the Paste button on a real iPhone.

### W5 — Import reads a whole plan into a trip

**Status:** BUILT and DEPLOYED 2026-12-31 at `28cd02e`. The mockup is `docs/superpowers/mockups/plan47-w5-into-a-trip.html`.

**Orchestrator:** Opus 5.6 at high effort. It writes the reader's merge and the save itself, because a save into a trip that already holds things is where a silent fault costs most. The review screens go to one Sonnet subagent once the pure rules and the server's answers exist (work split below).

**What the person gets.** In a trip, Import takes the same box as today. A confirmation works as it does now, on one screen. A plan also shows where its days land in the trip, what is booked, and each day with the new places among the ones already there. One review, one save. It only adds.

#### Owner questions, both answered yes on 2026-12-31

**Q-47-17. Leave out what the trip already has?**
- *In plain words:* when the plan names something your trip already holds, Trippy leaves it out and says so, with one tap to add it all the same.
- *Example:* your trip has Torre de Belém on Saturday, and the plan puts it on Thursday. The review shows it on Thursday as "Already in your plan on Sat 15 May", with "Add too". The same goes for a hotel or flight you already have, and for a hotel the plan only mentions on nights where you have another one booked.
- *Gain and cost:* no doubles after a paste, and pasting a newer version of the same plan adds only what is new. If you do want a place on both days, that is one tap. It goes by name, so "Belém Tower" and "Torre de Belém" count as two places and both would show.
- *Recommendation:* yes, leave them out. A double is easy to miss and has to be found and removed later.

**Q-47-18. Import in Plan too, inside a “+ Add” menu?** The first drawing had a third button in Plan. The owner found a menu neater and asked for it to be drawn, and approved the new drawing (2026-12-31).
- *In plain words:* there is one Import, with two ways to it. In Plan, “+ Add Place” becomes “+ Add” and opens two choices: “A place”, which is today's Add Place for the open day, and “Import”, for the whole trip. In Logistics the button reads “Import” instead of “Import confirmations”.
- *Example:* you are on an empty Friday in Plan with a list from a friend. Today you would have to know that Logistics is the way in.
- *Gain and cost:* the new ability is found, and Plan keeps two buttons. Adding one place takes two taps instead of one.
- *Recommendation:* yes. Without it most of this wave stays hidden.

#### What was measured (question 1: one reader or two)

`planOnImports.mjs` sent 32 of Import's 43 test inputs through the plan reader, once each. The other 11 are pictures and files with the same content as inputs that were sent. The baseline is the recorded run of today's exact prompt and schema. $1.08 in total.

| | Import's reader | The plan reader |
|---|---|---|
| The right bookings found | 32 of 32 | 32 of 32 |
| Critical fields right | 325 of 325 | 321 of 325 |
| Places found in a confirmation (should be none) | n/a | 0 (27 inputs asked) |
| Agent reference, booking notes, some terminals | kept | often lost |
| Cost per confirmation | $0.017 | $0.024 |

- **F-47-49. The plan reader finds the right bookings but reads them less fully.** It lost the city and country of an airport transfer, read one day-first date as month-first (in an input without a trip), and dropped the agent reference on all four bookings of an agency itinerary. It must not replace Import's reader.
- **F-47-50. The two pair up cleanly.** On six plans Import's reader found 8 bookings, and each matched one of the plan reader's by type and start minute. It found nothing the plan reader missed, and none of the stays and trains without a reference.
- **F-47-51. A confirmation is never mistaken for a plan.** None of the 32 gave a place, an assumed stay or a booking with only a day number.
- **F-47-52. The plan reader needs to know the trip for a date without a year.** With one line about the trip in its request, both date cases that rest on it came out right, and two plans with day numbers only still came back without dates.

#### The design

**1. Readers: three requests side by side.** `extractBookings` unchanged, with the trip as today, and the plan reader's two halves with the measured trip line (`TRIP_LINE` in `planOnImports.mjs`, moved into `claude.js` word for word). About $0.04 per confirmation instead of $0.017, and no extra waiting. All three must succeed.
- **Is it a plan?** Yes when the plan reader found a place, an assumed stay, or a booking with only a day number. Otherwise the answer is Import's reader's whole, so a confirmation reads exactly as it does today.
- **For a plan,** the plan reader decides the list of bookings. One that Import's reader also found takes that reader's fields and keeps its own `plan` part. Two bookings pair when the type and the stated start minute are equal. An assumed stay, or a booking without a printed date, is never paired. A booking only Import's reader found is added when it has a printed reference (D-47-13).
- **New Trip uses the same function, without the trip.** D-47-26 has both handle an upload the same way, and New Trip loses the same details today (F-47-49). Its list of bookings does not change. This adds about $0.02 per paste.

**2. Which day is which: the Dates step.** It replaces New Trip's first step and shows for plans only. It is a calendar of the trip's weeks: what the plan adds to each day, dots for what is there. Tapping a trip day puts day 1 there.

| The plan has | What happens |
|---|---|
| Dates inside the trip | Each day goes to its own date |
| Day numbers only | Day 1 goes to the first trip day in the plan's first town, else to the trip's first day. The line says why |
| Days before or after the trip, touching or overlapping it | The person chooses: change the trip's dates, or leave those days out. Nothing goes on until then |
| Dates that do not touch the trip | No guess. The person taps the day it should start on. Making the trip longer is not offered |

- Moving the plan moves its places, its nights, its day-numbered bookings and its assumed stays. A booking with a printed date keeps it, and the step says so.
- New trip dates are written only in the save. Today's Import writes them at once, even when the import is then thrown away. A trip made longer shows New Trip's line about AI pausing (D-43-15) when one applies.
- A single booking outside the trip keeps its note and "End the trip on …", on the Booked step and in an upload with bookings alone.

**3. What the trip already holds** (D-47-30).
- **A place** is held when its title or its name is a stop's title on any day, compared as `daysHoldingPlace` compares (D-44-12). On the same day it is shown as one row, the trip's own.
- **A place without a day** is held when a stop or a save on the trip has its name.
- **A booking** is held when the trip has one of the same type and any of these is true:
  - the reference and the start date are the same;
  - for a hotel, the reference is the same with other dates (the card names the dates held, because Import does not change a booking);
  - the start date and the route are the same, and neither the references nor the flight numbers differ where both have one;
  - for a hotel, the name is the same and the nights overlap, and the references do not differ;
  - for `other`, the title and the start date are the same.
- **A second hotel for the same nights** is left out when it is an assumed stay. One the plan shows as reserved is added, with a note that names the other hotel.
- **F-47-53. Today Import leaves out a return leg by mistake.** Its check compares type and reference only, so once one leg of a shared reference is in the trip, the other counts as a duplicate and is not ticked. The rule above replaces that check in Import. The MCP's warnings stay as they are.

**4. A day's town.** The precedence of `deriveDayGeo` is untouched.
- Where the trip, before the paste, already gets a day's town from the person, a hotel or a landing (`citySource` `override`, `hotel`, `transit`), it keeps it. The Days step says so when the plan names another town.
- Any other day follows New Trip's rule: a pasted hotel gives the town, else the pasted night does (`writeNightTowns`).
- **F-47-54. A town written on one day carries on to the days after it,** because layer 4 takes the previous day's. A plan that ends in Porto would rename a later day that was Lisbon, though the plan never mentions it. So the first later day that is not in the plan, has stops of its own and would change is given its former town. Empty days follow the plan, as they do when a person sets a town by hand, and a hotel booked later still moves them.
- The trip's destinations follow from the days. No trip scope is written.

**5. The trip changes meanwhile.** The read's answer carries what the review relies on: the trip's dates, each day's town and its source, stop titles by day, bookings, saved names, and a digest of these without the saved names (`basis`). The save sends `basis` back. It is checked before the lookups and again inside the write. When it differs, the answer is 409 `trip_changed` with the new state, the review marks everything again, names what changed and keeps the person's choices. A note, a time or a new order made elsewhere does not count.

**6. The same upload twice.** An upload belongs to the trip it was read for. Its stored reading is used again only for the same trip with the same dates and towns, and never shared between New Trip and Import. Saving it a second time answers `alreadySaved`. Pasting it again opens a review where everything is marked as held, and when nothing is left it says "You already have all of this".

**7. The review.** Steps: Dates, Booked, Days. "You" falls away. "Add it now" stands on the first step (D-47-21), and the last button is "Add to trip" with a line that counts what is added. Bookings alone show one screen and "Add 2 bookings". After a plan the person lands in Plan on the first day that got something; after bookings alone they stay in Logistics. Import's empty screen no longer points to the co-pilot.

**The “+ Add” menu in Plan** (D-47-31). It has the look and the behaviour of Discovery's “Add to day” list (`DayPicker.jsx`): obsidian, rows of at least 48px, opened below or above the button, closed by Escape, a tap outside or the button itself, with the focus back on the button after Escape. The two share that behaviour in one component; it is not copied. “A place” is off while no day is open, as Add Place is today; “Import” is not. While AI is paused, “Import” opens the paused notice (D-47-6). “Enter manually” in the box opens the same booking form over Plan.

**The order of a day.** The trip's stops and the plan's places each keep their own order. Each row counts from the last stated time before it in its own list, and on a tie the trip's stop goes first. A place the day already holds stands for the trip's row, so the places after it follow it. A place without a time, in the town a journey of the trip lands in that day, counts from that journey (D-47-33). A pasted booking's row then goes in by `orderDay`'s rule.

**The save** is its own function, `addPlanToTrip` in `services/planIntoTrip.js`, and shares `savePlan`'s parts. It makes no model call.
1. Check the upload, the access and `basis`.
2. Build it once in a transaction that rolls back, to know the days and their towns. Then do every lookup, with progress.
3. In one transaction: check `basis` again, change the trip's dates, write the places, the bookings and their stops, the towns, the order of the days, the saves, and mark the upload.

It serves bookings alone too. **F-47-55. Today's Import is not all or nothing:** `confirmArtifact` creates bookings one by one, so a failure on the third leaves two behind.

**F-47-56. One existing row can change, and that stays:** a booking of type `other` takes over a stop of the same name on its day (`findMatchingStopForBooking`), as it does today. Apart from that, an existing row changes only its place in the order (`sort_order`).

**Routes.** `POST /api/import/plans` takes an optional `tripId`. `POST /api/import/plans/:id/add` is the new save. `POST /api/import/artifacts`, `/extract` and `/confirm` stay for one release, because a tab left open runs the old code, and go in the next.

**Limits, accepted.** Places are matched by name, so two spellings of one place both go in. Four things at a time, as before (D-47-25).

#### Work split

1. **Rules and reader (Opus):** the pure rules (held things, day order, first day, `basis`) in `services/planIntoTrip.js` and mirrored in `frontend/src/utils/planInTrip.js`, held equal by a test as `layBooking` is; the three requests and their merge.
2. **Save (Opus):** `addPlanToTrip`, the routes, the tests against a trip that holds things.
3. **Screens (one Sonnet subagent, after 1 and the shape of 2):** the calendar, the held rows and cards, `CaptureFlow` on New Trip's review parts, the “+ Add” menu in Plan. `ExtractionReview` and `ExtractedBookingCard` go. It touches no backend file.
4. **Check (Opus):** the measurements, the browser pass, the row-by-row comparison.

No migration is needed: `import_artifacts` already holds a trip.

#### Tests

- **Reader:** a confirmation gives exactly Import's reader's answer; the merge takes details and never the plan's day; an assumed stay is not paired; one failed request fails the read; `aiRegionLock.test.js` covers all three requests.
- **Dates:** each row of the table in 2; a moved plan leaves a printed date alone; leaving the review changes nothing in the trip.
- **Held:** each rule in 3, and what must not be held: a return leg, two travellers on one flight with two references, one route with two flight numbers.
- **Towns:** override, hotel and landing are kept; seed and previous are filled; the later day with stops keeps its town; an empty later day follows; a hotel booked afterwards still moves it.
- **Save:** a failure at any point leaves the trip byte for byte as it was; a change before the lookups and one during them both give `trip_changed`; a second save adds nothing; a collaborator can save; someone not on the trip cannot.
- **The menu:** both choices open what they name; “A place” is off without a day; Escape, a tap outside and the button close it; Discovery's day list still passes its own tests.
- **Unchanged:** `mcpCostBoundary.test.js` and `sharePrivacy.test.js` untouched.

#### Verification

- **Measure again, about $1:** the 32 confirmations through the finished reader, equal to Import's answer; the six plans of F-47-50, checking that each booking kept its details and its day; the two plans with day numbers only.
- **In a browser at 375px and desktop,** on an invented trip that already has stops, bookings and a day's town of its own: a dated plan, day numbers only, a plan longer than the trip, an Excel plan, a lone confirmation with a return leg, the same plan twice, and a change from a second tab while the review is open.
- **Then compare the trip row by row:** what it held before is unchanged, apart from F-47-56 and the order.

**Rules that stand.** Only adds (§ "Not in scope"). D-47-2, D-47-3, D-47-5, D-47-12 to D-47-16, D-47-18, D-47-26. No booking or place is dropped without a word. While AI is paused the box is the paused notice (D-47-6), and an open review can still be saved.

#### W5 result (2026-12-31): Import adds a whole plan to a trip

Built as designed. In a trip, Import now reads all of what a person pastes, shows where it lands on a calendar of the trip, leaves out what the trip already has, and adds the rest in one go.

**What was built**

| Part | Where |
|---|---|
| The reader: three requests side by side, one rule for "is this a plan" | `readUpload` (`claude.js`), `isWholePlan` and `withImportDetails` (`planRules.js`) |
| What the trip already has, and the order of a day | `planInTripRules.js`, with `frontend/src/utils/planInTrip.js` as the same code |
| What the review relies on, and its digest | `planTripState.js` |
| The save | `planIntoTrip.js`; what it shares with New Trip's save moved from `planImport.js` to `planSave.js` |
| Every rule of the review | `frontend/src/utils/importReview.js` |
| The screens | `CaptureFlow.jsx` rebuilt, `components/importReview/`, `AddMenu.jsx`, `AnchoredList.jsx` |

No migration. D-47-30 is stamped in `planInTripRules.js` and on the cards, D-47-31 in `AddMenu.jsx`, D-47-32 in `planInTripRules.js`, `planIntoTrip.js` and the calendar.

**Measured with the real reader ($1.02 of the $1 approved)**
- Replaying the recorded answers of all 32 confirmations through the finished rule: all 32 come out exactly as Import's own answer.
- Read live: the 10 hardest confirmations, 118 of 118 critical fields right, none taken for a plan. The other 22 were only replayed.
- Read live: 9 plans, the six of F-47-50 among them. Every booking kept its details and its day, and a plan with day numbers only got no invented date.

**Where the rule was made more exact than design 3 and 4 say.** None changes what was approved; each is a case the text did not decide.
- Two legs of one ticket on the same day, out in the morning and back at night, share a reference and a date. The second counts as already there only when its route does not differ.
- An `other` booking under the same reference and date is a second one when both its title and its time differ.
- A hotel under the same reference with other dates counts as there when its name is the same or its nights overlap.
- Train numbers tell two trains apart, as flight numbers do.
- Bookings alone write no town on any day. Each decides as a booking typed in by hand does.
- A day whose town comes from a hotel, a landing or the person keeps it also when a pasted hotel overlaps that night.
- A train the plan gives no time is stored without a date. Two such bookings are the same when their titles are and their references do not differ. Without this, pasting a plan twice added that train twice (found in the browser).
- A place saved under a town the trip does not hold (D-47-15) counts as saved already when the person's own saves of that town have it.

**Checked in a running app** (375px and 1280px, an invented trip with a flight, a hotel, a train, five stops, one save and two days with a town set by hand; recorded or invented answers in place of the reader):
- a dated plan of nine days, a plan with day numbers only, a plan two days longer than the trip, one for another month, an Excel plan, a rail confirmation whose outward leg was in the trip already, the same upload twice, notes without travel in them;
- a stop removed in a second tab while the review was open: the save was refused, the review named the stop, added it to the count and kept a place that had been taken out;
- a booking edited in the review, one added anyway, leaving and staying, the "+ Add" menu closed by Escape, by a tap outside and by its own button.

**The trip before and after, row by row, every table:** each save only added. Existing stops changed `sort_order` and nothing else, one day kept its town as an override of its own because a new hotel would have changed it, and the trip's end date moved only when that was tapped.

**Small things done on the way.** The day strip in Plan and Map brings a day past its edge into view, because an import can open a late day. The words of a paused import are unchanged.

**Not verified:** a real read through the new screens (the reader was measured on its own), the photos of added places, a real iPhone, the paused notice from Plan in a browser (tests only).

**Suites:** backend 2,210 pass (10 paid live tests skipped), frontend 1,333, the frontend build and the map check pass. A few tests with a short wait can time out when the suites run side by side; each passes alone.

**Arrival days (D-47-33), added after the owner's answer.** `readTripState` gives a journey's own stop the towns it leaves and reaches (`journeyTownsOf`, `trips.js`), and `mergeDay` counts an untimed place in the reached town from that journey. A town an earlier journey of the day left from does not count as reached, so the evening train back from a day trip leaves the morning alone. Checked in the browser on the day the question came from, in the review and in the saved trip.

**Also checked in the browser:** a failed read keeps what was pasted; "Enter manually" from Plan opens the booking form there; Stop at 9 of 24 wrote nothing and left the review as it was; New Trip from paste to saved trip.

### W6 — Deploy and the owner's pass

**Orchestrator:** Opus 5.6 at medium effort, through the `deploy` skill.

- One deploy after W1 to W3 pass together; W4 and W5 may follow in a second.
- The owner's click-script on production, with an invented plan.

#### W6 result (2026-12-31)

- **Deployed:** `ad2530a`, W0 to W4 in one deploy, on the owner's go-ahead. W5 follows in its own.
- **Rollback point:** `544112f`. **Backup:** `trippy-2026-12-30-174614.db` in `~/backups` (server clock), logged `OK`.
- **No migration.** `045` stays the highest applied.
- **Checked:** the health check answers with the database connected, both containers are up, the startup log is clean, the public address serves the same bundle that was built and tested here, and `POST /api/import/plans` answers 401 without a sign-in. Before the push: frontend 1,299 tests, backend 2,124 tests (10 skipped), the build, the map check, and a secrets scan of the 17 commits.
- **One test was fixed before the deploy.** "a quiet job keeps its response alive" raced a 60 ms job against two 15 ms pings and lost on a busy computer. The job now ends after its second ping.

**W5, second deploy (2026-12-31)**
- **Deployed:** `28cd02e`, on the owner's go-ahead. **Rollback point:** `4586398`. **Backup:** `trippy-2026-12-30-200056.db` in `~/backups` (server clock), logged `OK`. No migration.
- **Checked:** the health check answers with the database connected, both containers are up, the startup log is clean, the public address serves the same bundle that was built and tested here, and `POST /api/import/plans/:id/add` answers 401 without a sign-in. The two commits passed a secrets scan.
- **No scripted pass, for W0 to W5 (owner, 2026-12-31).** The owner uses it on real trips and reports what they find. Still unseen until then: a real read through W5's screens, the photos of places it adds, and those screens on an iPhone.
- **For the next release:** take out `POST /api/import/artifacts`, `/extract` and `/confirm`, which now serve only a tab still open on the version before W5.

---

## 6. Verification, for the whole plan

- No model call is added to the MCP path: `tests/mcpCostBoundary.test.js` stays green untouched.
- `tests/sharePrivacy.test.js` and the saved-places privacy rules hold: a pasted save reaches neither the public share nor a default `get_trip`.
- Every fixture is invented. Read `git diff --cached` for a real reference or name before every commit; never `--no-verify`.
- `python ops/map/build_map.py --check` on every commit; new files go on their stop in `docs/map/map.json`.
- Cost in production is one reader call per paste. W0 records the real figure per plan size.
