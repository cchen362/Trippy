# Implementation Plan 45 — MCP Connector Refinement

**Status:** **WRITTEN 2026-12-29, APPROVED 2026-12-30. W1 to W4 COMPLETE and DEPLOYED 2026-12-31 at `946492e`. The production pass PASSED the same day (W5). **PLAN CLOSED.** The owner ruled D-45-1 to D-45-6 on 2026-12-29 and D-45-7 to D-45-9 on 2026-12-30 (§3). No owner question is open.**

**Origin.** The connector review of 2026-12-29: six real conversations with the owner's assistant (Edward, GPT through his own MCP client) against production, every write card declined, and a scratch server on an invented trip for apply, upload and the failure cases. The owner's words on the result: the connector was built "quite basic in the beginning just to let it connect with Edward quickly, but it's time to refine and improve on this."

**Scope in one sentence:** an assistant can change a booking and a trip instead of deleting and re-adding, can see what the traveller saved and spent, reads previews a person can read, and a new client can be connected from the token screen without opening a plan document.

**Not in scope.**
- Sign-in for Claude.ai, Claude Desktop and ChatGPT (OAuth). It was to be Plan 46 (D-45-9), **shelved by the owner 2026-12-31** (`docs/DECISIONS.md`, Plan 45 section). This plan builds nothing of it and is held to the foundation rules in §2 so Plan 46 has nothing to redo.
- Changing how the app itself shortens a trip. The app still asks for a day's stops to be removed first; the MCP path gives the same rule a way to be satisfied in one step (D-45-8).
- Writing costs over MCP (adding an expense, marking a repayment settled). Costs are read here and changed in the app.
- Saving or un-saving a place over MCP. Saves are read here and made in the app.
- Any model call on the MCP path. The cost boundary of Plan 28 is untouched, and `tests/mcpCostBoundary.test.js` must drive every new input.
- Edward's own card layout (`meet-edweird`, `services/graph/trippy_layout.py`). It reads Trippy's structured result strictly and falls back to Trippy's sentence for a shape it does not know, so nothing here breaks it. Laying out an update on his card is a follow-up in his repository, named in W5.
- A companion skill. D-45-6.

---

## Bottom line, in plain language

**What changes.** Take an invented trip: Porto, 8 – 11 April, one flight `TP1337` under reference `DEMO04`, seat 12C.

| The traveller says | Today | After this plan |
|---|---|---|
| "My flight now leaves at 10:40 and I'm in 14A" | Two cards: add a new flight, delete the old one. The assistant retypes every field; in the review it dropped the arrival time. Approving the delete card first loses the flight | One card: "Change TP1337: departs 10:40 (was 09:10), seat 14A (was 12C)". The booking keeps its documents, costs and stop |
| "Start a Lisbon trip for March, nothing booked yet" | The assistant invents a fake booking so the trip can exist | One card: "Create the trip Lisbon, 3 – 7 March" |
| "Add a day to the Porto trip" | Not possible | One card naming the new dates |
| "We're coming home a day early" (the last day has two stops) | Not possible | One card: "Porto now ends Sat 10 Apr. Sun 11 Apr is dropped: Livraria Lello moves to Sat 10 Apr; the Foz dinner is removed." |
| "What have I saved for Porto that isn't planned?" | The assistant cannot see saves | It lists them, with who saved each, and can add one to a day |
| "What did the trip cost, and who owes me?" | The assistant searches mail and memory | It reads Trippy's own costs and open repayments |
| "When is the hotel's cancellation deadline?" | Answered only if someone typed it into a note | Read from the booking's document, with the sentence it came from |
| A preview in any assistant | `2027-04-08T10:40:00 → …; 1 note: multi_leg_detected` | "Thu 8 Apr, 10:40 am to 12:05 pm. Two legs under one reference." |
| Connecting a new tool | Token only; the address and setup are in a plan's appendix | The token screen shows the address and a ready setup line per client |

**Cost.** No migration. No new tool: the nine stay nine, so Edward's ticked list is unchanged. `prepare_draft` and `get_trip` gain inputs; every existing call keeps working. One frontend screen changes (Integrations). One user-facing guide is written. No new dependency, provider or model call.

**What it cannot do.** It does not let an assistant add or settle a cost. It does not connect Claude.ai or ChatGPT. It does not make an old preview sentence come back: a client that parsed the English summary instead of the structured result will read different words (F-45-9).

---

## 1. Validated facts (do not re-derive)

Read from the code at `def1074` and measured on 2026-12-29. Line numbers are for orientation.

**What the review measured**
- **F-45-1.** With no guidance beyond the tool descriptions, the assistant chose the right tool in all six scenarios, wrote wall-clock times unconverted, generated idempotency keys, cited the file's sha256 and size for a screenshot, and went to `apply_draft` only through its host's approval card. Every failure below is a missing capability, not missing guidance.
- **F-45-2.** A retimed flight became two drafts: `prepare_draft` (a copy, flagged `duplicate_confirmation_ref`) and `prepare_delete`. The copy carried no `endDatetime`: the arrival time was lost in the retyping.
- **F-45-3.** On the scratch server, applying the delete draft first made the add draft fail with "The trip changed since this draft was prepared." A booking draft's fingerprint is `computeBookingFingerprint(tripId)`, the whole trip's bookings (`services/mcp/drafts.js:25`); a delete draft's covers only its own bookings (D-39-19). The flight was gone and its replacement was not saved.
- **F-45-4.** A trip with no booking cannot be created: `validateBookingDraft` raises the blocker "At least one booking is required." (`services/mcp/validate.js:485`), and the schema says `minItems: 1`. The assistant proposed a booking titled "Planning placeholder (nothing booked yet)".
- **F-45-5.** `initialize` returns no `instructions`. No tool carries `annotations`. `prompts/list` and `resources/list` answer "Method not found". The whole `tools/list` is 19,953 characters.
- **F-45-6.** In `prepare_draft`, `target` and `source` are `{ type: 'object', description }` with no properties: their shape is prose only.
- **F-45-7.** A preview of a booking that carries a screenshot does not say a document will be attached, in its text or in `plannedEffects`. Apply, the upload ticket, the upload, a repeated upload and a repeated apply all worked.
- **F-45-8.** A missing, wrong, revoked and expired token all get the same 401, "The access token is missing or invalid" (`routes/mcp.js`).
- **F-45-9.** The preview sentence is built for a model: ISO timestamps and issue codes (`summarizeDraft`, `summarizeDelete`, `prepareItineraryDraft`). The owner's assistant re-lays it for its own card from the structured result; any other host shows the sentence as it is. D-29-2 requires the sentence to name every issue; it does not require the code.

**What exists to build on**
- **F-45-10.** `updateBooking(userId, bookingId, input)` (`services/bookings.js:182`) is the app's own partial update: a field left out keeps its stored value, the booking's stop is re-synchronised, and documents and cost links are untouched. It cannot clear a field: `input.x ?? existing.x` treats `null` as "keep".
- **F-45-11.** `updateTrip(userId, tripId, input)` (`services/trips.js:1069`) is the app's own trip edit. Shortening a trip over a day that holds stops throws `Cannot shorten trip — <date> has stops. Remove them first.` A destination edit rewrites scopes only, never days (Plan 6 owner decision 1). It starts the Discovery pre-warm unless called with `{ prewarmDiscovery: false }`.
- **F-45-12.** `createTrip(userId, input, { prewarmDiscovery })` needs title, start and end date. The MCP path already calls it with the pre-warm off (Plan 28 cost boundary, D-35-3).
- **F-45-13.** `listSavedPlaces(tripId, viewerId, { city, countryCode })` (`services/savedPlaces.js:101`) returns a trip's saves with who saved each. Reading it also brings each save's copy up to date (ENGINEERING, "Saved places"). Saves never enter `getTripDetail`, by design; that stays true.
- **F-45-14.** A save outlives its catalogue row, so a save may have no live `placeId`. `add_stop` takes a `placeId` from `search_places`, or a typed stop.
- **F-45-15.** `listExpenses(userId, tripId)` is async because it reads FX rates (`services/fx.js`); the app keeps this off every trip screen for a ~700 ms budget (Plan 20). `computeTotals(tripId, userId, summaryCurrency)` gives the viewer's spent, awaiting-repayment and net share. `fetchOwedRows` holds who owes what and whether it is settled.
- **F-45-16.** `listTripFacts(tripId, { days })` (`services/documentFacts.js:488`) returns each booking's facts with the quote and `quote_verified`. D-37-7 excludes facts from MCP `get_trip`, and `tests/documentFactsPrivacy.test.js` holds that.
- **F-45-17.** `mcp_drafts.kind` is CHECK-constrained to `booking`, `delete`, `itinerary` (migration 041). A new kind needs a table rebuild. This plan adds no kind.
- **F-45-18.** The Integrations panel (`components/integrations/IntegrationsPanel.jsx`) shows a token's name, prefix, scopes and dates. It shows no server address and no setup text. Its `trips:write` label reads "add bookings after a preview"; that scope also deletes bookings and changes the itinerary. The README sends a new user to Plan 28's Appendix B.
- **F-45-19.** The owner's assistant has all nine tools ticked, every one `auto` except `apply_draft` (`confirm`), reads the tool list once at connection start and passes `inputSchema` through verbatim.

**Read on 2026-12-30, for D-45-8 and D-45-9**
- **F-45-20.** `updateTrip`'s shortening check counts every stop on a dropped day, a booking's own stop included, from the start or the end of the trip (`services/trips.js:1114`–`1164`). Once no stop is left it deletes the day rows.
- **F-45-21.** The tools know the caller only as `{ userId, tokenId, scopes }`, taken from the SDK's `authInfo` in `createTrippyMcpServer` (`services/mcp/server.js:22`–`47`). No tool reads `integration_tokens`. The bearer check in `routes/mcp.js` is the one place a credential is turned into that object.
- **F-45-22.** `mcp_drafts.token_id` and `mcp_upload_tickets.token_id` are `NOT NULL` foreign keys to `integration_tokens` (migrations 041, 035). A sign-in credential that is not a row of that table cannot own a draft today. That is Plan 46's to design; this plan adds no third table keyed that way.
- **F-45-23.** After an apply that carries a document, the result tells the client to send the file with `curl -T` to the ticket address. An assistant inside a chat app has no shell.

---

## 2. Design

**One preview tool for bookings and the trip (D-45-1, D-45-2).** `prepare_draft` keeps its name and gains three inputs. Nothing is renamed and no existing call changes meaning.

- A booking entry may carry `bookingId`. It is then a change to that booking: only the fields sent are changed, `null` or absent keeps a field, `""` clears an optional one (the rule of D-39-18). `type` cannot change. A draft may mix new bookings and changes, applied all or nothing.
- `target` may be `{ tripId, changes: { title?, startDate?, endDate?, destinations? } }`: the trip edit, in the same draft as its bookings or alone.
- `bookings` may be empty when the target creates or changes a trip.

The preview states each change as *field: new (was old)*. Apply calls `updateBooking`, `updateTrip` and `createTrip`, never a second copy of their rules. `updateBooking` learns to clear a field; the REST route keeps its present behaviour.

**A shorter trip says what becomes of every stop it drops (D-45-8).** A day that holds stops is never dropped silently, in the app or here. Over MCP the same draft that changes the dates carries the answer for each stop.

- `target.changes` may carry `stops`: `move_stop` and `remove_stop` operations, the same two that `prepare_itinerary_draft` takes, checked by the same `MCP_RULES` in `services/itineraryOps.js` (D-39-7) and counted against the same limit of 60.
- Every native stop on a dropped day must be named: moved to a day the trip keeps, or removed. A booking whose own stop is on a dropped day is answered by the booking, not the stop: a `bookingId` entry in the same draft that moves it to a kept date, or `showInItinerary: false`, which keeps the booking in Logistics and takes its row off the plan (D-39-20). Deleting a booking stays with `prepare_delete`.
- A preview that leaves a stop unanswered is not a dead end. It writes no draft and returns the dropped days, each with its stops (`stopId`, title, time, `bookingLinked` and the `bookingId`), and the days the trip keeps. That is the whole of what the assistant needs for its next call; the result states it as facts (D-29-4).
- Apply runs the stop operations, the booking changes and then `updateTrip` in one transaction, so the app's own check passes because the days are empty by then. The card reads as one decision.

**A draft is stale only when what it touches changed.** A change's fingerprint covers the bookings it names (as D-39-19 did for delete). A draft that only adds keeps today's trip-wide fingerprint, because its duplicate and multi-leg checks read the whole trip. A trip edit's fingerprint covers the trip row, its day list, and every stop on a day it drops, so a stop added to such a day after the preview makes the draft stale instead of blocking the apply halfway.

**Three opt-in reads on `get_trip` (D-45-3, D-45-4, D-45-7).** `include` gains `saved`, `costs` and `conditions`. None is in a default response. All three are read under `trips:read`: the three scopes of D-28-6 stay three.

- `saved`: each save's `savedId`, name, city, category, who saved it, and `inPlan` with the dates of the stops that hold it (`daysHoldingPlace`'s rule, D-44-12, ported or shared with the backend). `add_stop` accepts `savedId` in place of `placeId`.
- `costs`: each expense (date, title, amount and currency, payer, linked `bookingId`, who owes what and whether settled), and the viewer's totals from `computeTotals`. Read through `listExpenses`, so the FX read is paid only when asked for.
- `conditions`: per booking, each fact with its kind, text, time, the quote it came from and `verified`. Served from what is stored; asking for it never starts a document read.

**Words a person can read (D-45-5).** Every preview and result sentence gives dates and times in words ("Thu 8 Apr, 10:40 am") and each issue in a sentence. The structured result keeps every code, id and ISO time exactly as today. A preview of a draft that carries a document says the document will be attached.

**What every client is told (D-45-6).** `McpServer` gets `instructions`: under 1,200 characters, facts about how Trippy works (preview then apply, times as printed, bookings versus stops, what `include` offers). It states facts and never scripts the client (D-29-4). Each tool gets `annotations`: `readOnlyHint` on the three reads and `get_apply_status`, `destructiveHint` on `apply_draft`, `idempotentHint` where a repeat is safe. `target` and `source` get typed schemas with nullable optionals (D-29-3).

**Connecting from the token screen.** After a token is made, and from each live token's row, the panel shows the server address (from `/api/health`'s public URL, never a literal) and a setup line for Claude Code, for Codex CLI and for any other client, each with a copy control. The token itself is in the line only on the reveal screen. Scope labels say what each scope allows today. A token within 14 days of expiry says so on its row. An expired or revoked token gets a 401 whose description says which.

**Built so sign-in can be added without redoing it (D-45-9).** Plan 46 adds a second way to prove who is calling. It must not have to touch a tool, a sentence or the setup screen's structure. Seven rules hold this plan to that:

1. **One seam.** Every new input and read takes the caller as `{ userId, tokenId, scopes }` and nothing else (F-45-21). Nothing added here reads `integration_tokens`, a token's name or its prefix from inside a tool, and no new table is keyed on `token_id` (F-45-22).
2. **Scopes are final in meaning.** A sign-in screen will show these three scopes to a person who must say yes. What each allows is settled here, with the new reads included, and is not widened again without a ruling.
3. **One list of scope words.** The name and plain-language sentence of each scope live in one backend list, served to the Integrations panel. A consent screen later reads the same list, so the two cannot disagree.
4. **Every tool describes itself to a host's own interface.** Each tool carries a short human `title` beside its annotations. A chat app decides from `readOnlyHint` and `destructiveHint` whether to ask the person first, and shows the title when it does.
5. **Nothing is written for one client.** No sentence, instruction or schema names Edward, Claude Code or Codex, or assumes a shell, except the one upload line (F-45-23), which stays as it is and is listed for Plan 46's spike.
6. **The address has one source.** The setup screen and the 401's `WWW-Authenticate` both take the server address from `MCP_PUBLIC_URL`. Sign-in discovery hangs off the same value.
7. **The setup screen is a list of clients.** Each client is one entry with its own steps, so a client that signs in instead of pasting a token is one more entry, not a second screen.

---

## 3. Decisions (owner, 2026-12-29)

- **D-45-1: a booking can be changed over MCP, in place.** Delete-and-re-add is no longer the way to correct a booking. The change is previewed and applied like every other write.
- **D-45-2: a trip can be created with no booking, and its title, dates and destinations changed, over MCP.** Saved places made a trip worth having before anything is booked.
- **D-45-3: an assistant can read saved places.** This ends Plan 44's "not in MCP `get_trip`" for the opt-in `saved` section only. Saves still never enter `getTripDetail`, `/detail`, the public share, the co-pilot or any fingerprint.
- **D-45-4: an assistant can read costs and open repayments.** Read only. "A `cost` field is never accepted on a booking" stands, and costs are still added and settled in the app.
- **D-45-5: previews are written for a person.** Every host shows the sentence; only the owner's assistant re-lays it.
- **D-45-6: no companion skill. Guidance that every client needs goes in the server's own instructions and tool annotations.** A skill reaches one client; the review found no failure a skill would have prevented (F-45-1).

**Ruled 2026-12-30**

- **D-45-7: an assistant can read a booking's conditions.** This amends D-37-7 for the opt-in `conditions` section of MCP `get_trip` only. Facts still never enter a default `get_trip`, `/detail`, the public share or the co-pilot context.
- **D-45-8: shortening a trip over days that hold stops is never a bare refusal over MCP.** The owner's words: the assistant "should be able to handle that seamlessly and not blatantly refuse the action and that's it". One draft carries the new dates and what becomes of each stop on a dropped day; a preview that leaves a stop unanswered returns those stops and the kept days. No day with stops is dropped without each stop being named on the card.
- **D-45-9: sign-in for Claude.ai, Claude Desktop and ChatGPT is Plan 46, and Plan 45 is built as its foundation.** D-28-1's "W4 is not planned" is reopened for Plan 46; personal tokens stay. Plan 46 opens with a spike against the real apps before anything is built. The seven foundation rules in §2 bind every wave here.

---

## 4. Owner questions

None open. Q-45-1 became D-45-7 (yes). Q-45-2 became D-45-8 (the owner asked for more than the recommendation: not a refusal that names the days, but one draft that settles the stops). Q-45-3 became D-45-9.

**Carried to Plan 46's spike, not decided here.** Plan 46 was shelved 2026-12-31; what its scoping found on each point is in `docs/DECISIONS.md` (Plan 45 section).
- What each app requires to connect today, measured against the real apps. **The Claude app needs no sign-in (F-45-35, tried 2026-12-31):** it connects with a token. ChatGPT's apps are still to be measured.
- How a signed-in caller owns a draft and an upload ticket (F-45-22). Since D-45-10 `token_id` also decides whose `idempotencyKey` it is, so a signed-in caller needs an identity that stays the same when its access token is renewed.
- How a chat app with no shell sends a document (F-45-23).
- Whether a chat app reads the second text block or the structured result (D-29-1).

---

## 5. Waves

### W1 — Change a booking; create and change a trip

**Orchestrator:** Opus 5.6 at high effort, coding it itself. One writer: every change is in `services/mcp/` and `services/bookings.js`, and the fingerprint rule is the part that has gone wrong twice (D-39-19, F-45-3).

- `prepare_draft`: `bookingId` on an entry, `target.changes`, empty `bookings` with a trip target; typed `target` and `source` (F-45-6).
- `validate.js`: a change is validated as the merged booking; `type` change and an unknown or foreign `bookingId` are blockers; the preview's `plannedEffects` lists each field as new and old.
- `apply.js`: changes through `updateBooking`, trip edits through `updateTrip` with the pre-warm off, inside the draft's one transaction where the services allow it and with the pending-bookings rule where they resolve places.
- `updateBooking`: `""` clears an optional field when the caller asks for clearing; REST behaviour unchanged.
- Shortening (D-45-8): `target.changes.stops`, the unanswered-stops result, and one transaction for stop operations, booking changes and `updateTrip`. The stop operations go through `itineraryOps.js`, never a second copy of its rules.
- Fingerprints as §2.
- **Done when:** the F-45-2 scenario is one draft and one apply that keeps the arrival time, the document, the cost link and the stop id; the F-45-3 order can no longer lose a booking; a trip is created with no booking; a trip is shortened over a day with a native stop and a booking's own stop in one draft, and the same request without `stops` returns every dropped stop and writes nothing; a stop added to a dropped day after the preview makes the apply fail as stale with the trip unchanged; `mcpCostBoundary` drives the new inputs.

**Status: COMPLETE 2026-12-30, not deployed.** Every "Done when" item is held by `tests/mcpBookingChange.test.js` and `tests/mcpTripChange.test.js` and was run over HTTP against a scratch server on an invented trip. A real assistant (Codex CLI) then did two of them from plain requests on that server: it retimed a flight and changed its seat, and ended a trip a day early over a native stop and a booking's own stop. Settled while building:

- **Stale rule for the F-45-3 order.** New bookings keep the trip-wide fingerprint, less any booking the preview flags as their likely duplicate. What is left: a replacement that shares neither the reference nor the type, date and route of the old booking is not flagged, so deleting the old one first still makes it stale. Changing the booking in place avoids the case.
- **`source` is optional unless the draft holds a new booking.** Both assistant turns left it out of a change, were blocked, and previewed twice. The retry after this fix is covered by a test, not by a second assistant turn.
- **A repeated `prepare_draft` call returns the stored preview**, with `reused: true`, instead of judging its input again. A key that belongs to another kind of draft answers `idempotency_key_in_use`, as `prepare_itinerary_draft` does.
- **`get_apply_status` returns the trip id and links of a draft that created its trip.** They were `null` and broken before.
- **F-45-24, found in the app after W1. FIXED 2026-12-30, not deployed.** `updateTrip` left days behind when a trip moved to later dates that did not overlap its old ones (8–11 April to 20–22 April kept every day from 12 April), because it moved each end of the range by itself. It now works out the whole range first (`daysAfter`, `services/trips.js`, which the MCP preview reads too), adds the missing days while the old ones can still give their city, then drops the days outside the range. The whole edit is one transaction, so a refused date change no longer keeps the new destinations sent with it. An end before the start is refused. Held by `tests/trips.test.js` ("both dates moved").
  - The Edit trip form was never able to cause it: its start date is locked. Only a direct `PATCH /api/trips/:tripId` with both dates could.
  - A trip already damaged has days outside its dates: `SELECT t.id, t.start_date, t.end_date, COUNT(*) AS days_outside FROM trips t JOIN days d ON d.trip_id = t.id WHERE d.date < t.start_date OR d.date > t.end_date GROUP BY t.id;`. Its next date change clears them, or is refused if one holds a stop. Production has not been checked.

### W2 — Saved places, costs and conditions

**Orchestrator:** Opus 5.6 at medium effort, coding it itself. Three thin reads over existing services.

- `get_trip` `include`: `saved`, `costs` and `conditions`. `add_stop` takes `savedId`.
- The exclusion tests change on purpose: `documentFactsPrivacy` keeps every other exclusion and gains the opt-in case; a new test holds that none of the three is in a default `get_trip`.
- **Done when:** a default `get_trip` is byte-identical to today's; each section matches what the app shows for the same trip and viewer; a collaborator's token sees exactly what that collaborator sees in the app.

**Read on 2026-12-30, before W2 starts**

- **F-45-25.** `listSavedPlaces` returns one entry per place, not per save, and sends `savedId` only on the viewer's own saver (Plan 44's wire). A place saved only by a companion has no id to cite. For MCP each entry carries one `savedId`: the viewer's own save, else the first saver's. This gives nobody a way to remove another person's save: `removeSavedPlace` finds the viewer's own rows only, and MCP has no tool to un-save. The app's wire does not change.
- **F-45-26.** Every amount in `expenses` is an integer in minor units (9000 is EUR 90.00; 9000 is JPY 9,000). An assistant given the bare number would misreport it. The `costs` section shows each amount through `formatMinor` (`utils/currency.js`), as `prepare_delete` does, and names a raw number `amountMinor` where it sends one.
- **F-45-27.** `listTripFacts` lists only bookings whose document has been read, and returns `readsPending` and `readsHeld` beside them. `conditions` passes on both as counts, so "nothing found" cannot be mistaken for "not read yet".

**Status: COMPLETE 2026-12-30, not deployed.** Held by `tests/mcpTripSections.test.js` and the changed exclusion tests, and run over HTTP on a scratch server with an invented trip and two people. There, 14 default and `days`/`bookings`/`stops` calls were byte-identical before and after, and each new section matched the app's own route for both people. A real assistant (Codex CLI) answered what was saved and not planned, what the trip cost and who owed what, and the hotel's cancellation deadline, and put a place only the companion had saved onto a day. Settled while building:

- **A place's category is not a stop type.** The first assistant turn sent the category `culture` as the stop's `type`, was refused and retried. The tool now states the difference; two further turns got it right first time.
- **`normalizeName` moved** out of `services/claude.js` to `utils/placeNames.js`, because `inPlan` needs it and the cost boundary test fails on any `claude.js` call from an MCP tool.
- **A `no_pin` message names the place that was looked up,** for a `placeId` as well as a `savedId`. It named the stop's title before.
- **`tools/list` is about 23,700 characters after W2**, which leaves W3 about 2,300 under its 26,000 limit for `annotations` and titles.
- **Known gap, the same as in the app:** a document whose read failed is in neither `readsPending` nor `readsHeld`. It is read again when the server restarts.

### W3 — Words, instructions and annotations

**Orchestrator:** Opus 5.6 at medium effort, coding it itself.

- Sentences in words for `prepare_draft`, `prepare_delete`, `prepare_itinerary_draft`, `apply_draft`, `get_apply_status` (D-45-5). Structured results unchanged.
- `instructions`, and `annotations` with a `title` per tool (D-45-6, foundation rule 4). The 401 that says expired or revoked (F-45-8), its address from `MCP_PUBLIC_URL` (rule 6).
- A test reads every tool's description, the instructions and every sentence builder and fails on a client's name (rule 5).
- **Done when:** no preview sentence holds an ISO timestamp or a bare issue code; `tools/list` stays under 26,000 characters; Edward's card still lays out an add, a delete and an itinerary draft (his strict reader is run against the new results).

**Read on 2026-12-30, before W3 starts**

- **F-45-28.** The sentence is also a field, `summary`, inside the structured result of every prepare tool. An itinerary draft stores it (`planned_effects`); a booking draft builds it again on each read. "Structured results unchanged" therefore means every code, id, field name and ISO time; `summary` and the words in `issues[].message` do change.
- **F-45-29.** Issues reach the sentence through one function, `describeIssue` (`validate.js`), shared by all three prepare tools. An `info` issue shows only its code, or its message when `inSummary` is set. Messages themselves hold ISO dates ("The trip has no day for 2027-04-08"), operation labels and input field names. Planned effects show reason codes too (`not_shown_in_itinerary`), as do the upload failures in `apply_draft`.
- **F-45-30.** The owner's assistant reads the trip's name out of the sentence with `\d+ (bookings?|operations?) for "(title)"` at its start, when the result has no title of its own. A sentence that opens differently leaves his card with the title from his own calendar record, or none. His reader also shows `issues[].message` as it is. Neither is a reason to write a sentence for one client (rule 5): the opening is kept where it reads naturally, and what changes on his card is noted for W5.
- **F-45-31.** `verifyToken` answers `null` for an unknown, a revoked and an expired token alike. It matches the full hash before it looks at either date, so saying which one it was tells only a caller who holds the exact token. A deleted token has no row and stays "missing or invalid". `metadataUrl` in `routes/mcp.js` already comes from `MCP_PUBLIC_URL`.
- **F-45-32.** All nine tools already have a `title`; two of them are sentences ("Preview bookings, booking changes and trip changes before they are saved"). `annotations` count toward the `tools/list` limit, `instructions` does not. The backend has no formatter for a wall-clock date in words.

**Status: COMPLETE 2026-12-31, not deployed.** Held by `tests/mcpSentences.test.js`, which drives all nine tools and every sentence builder, by `tests/dateWords.test.js`, and by the 401 test in `tests/mcpClient.e2e.test.js`. Over HTTP on a scratch server with an invented trip, 53 calls before and after were identical apart from the sentence, `summary` and `issues[].message`. `tools/list` is 24,072 characters and `instructions` 1,121. Three real assistant turns (Codex CLI) retimed a flight, ended a trip a day early and previewed a delete; each showed the preview and waited for a yes. The full backend suite: 1,997 passed, 7 skipped.

- **The words live in two files.** `services/mcp/words.js` is the shared vocabulary (fields, bookings, reasons, closed drafts); `utils/dateWords.js` turns wall-clock text into words and never converts a zone. The builders stay beside the draft kind they describe.
- **A date says its year unless the trip already gives it,** so a booking a year off never reads like one that is right.
- **One sentence builder tells what a draft did,** for `apply_draft`, a repeated apply and `get_apply_status`. Before, applying a delete of several bookings named only the first, by its id, and counted one stop.
- **A refused apply names what blocks it** (D-29-2). It said only that there was "a blocking issue".
- **No sentence says to prepare the draft again** (D-29-4).
- **Input the client sent badly is still named as it was sent** (`startDatetime could not be parsed`), and the SDK's own schema errors are not Trippy's sentences.
- **F-45-33, found with Edward's reader, there since W1.** His card lays out an add, a delete and an itinerary draft as before. A trip-only draft falls back to Trippy's sentence. A changed booking does **not** fall back: his reader takes it for a new one and shows "Add TP1337 … Not shown on the itinerary", with none of the old values. The sentence beside it is right. See W5.

### W4 — Connecting from the token screen

**Orchestrator:** Opus 5.6 at medium effort; the panel is one Sonnet 5.6 subagent's work, briefed with the obsidian and field-size rules, while the orchestrator writes the guide.

- `IntegrationsPanel`: address, a list of clients each with its own setup steps (rule 7), scope words from the backend's one list (rule 3), expiry notice. Designed at 375px first.
- `docs/mcp.md`: connecting each client, the scopes, what an assistant can and cannot do. The README points there, not at Plan 28.
- **Done when:** a client is connected in a real session using only what the screen shows.

**Status: COMPLETE 2026-12-31, not deployed.** On a scratch server with an invented trip, a token was created on the screen, and what its copy buttons gave was used unchanged: Claude Code (2.1.354) connected, and Codex (0.144.6) connected and listed the trip in a real session. The token was then revoked (the next call was refused, "has been revoked") and deleted. Seen at 375px and 1280px; nothing overflows at 320px. Backend: 2,001 passed, 7 skipped. Frontend: 1,137 passed, build clean. **Not covered:** a model-driven Claude Code turn (its command line has no sign-in on this machine; the connection check passed), the editor extension, and a real iPhone.

- **The address and the scope words come from `GET /api/integrations/setup`,** not `/api/health` as §2 says: health never carried the address. The source is `MCP_PUBLIC_URL` (rule 6). The words live in `services/mcp/scopes.js` (rule 3).
- **`documents:write` turned out narrower than its old label.** A new booking's own file goes with `trips:write`; the words now say so, and no scope changed.
- **Codex keeps its own approval setting.** With it untouched, Codex reads trips without asking and holds every write for a yes, because of W3's `annotations`. Plan 28's Appendix B sets `approve`, which was for tests; the guide warns against it.
- **F-45-34, fixed here.** `createdAt`, `lastUsedAt` and `revokedAt` were sent as UTC with no zone, so the panel read them as local time: a token used a minute ago said "8h ago" east of UTC. `toRecord` now sends them with `Z`.
- **"Copied" is only said when something was copied.** Without clipboard access the old panel said it anyway, on the one screen where a token cannot be seen twice.
- **F-45-35, for Plan 46.** Anthropic's documentation (read 2026-12-31) says a custom connector in the Claude app can send a fixed `authorization` header, on every plan. If that holds against Trippy, Claude needs a new entry on this screen and no sign-in. **Tried 2026-12-31 and it works:** the owner added Trippy as a custom connector with a read-only token, and the Claude app read the trips from production with it. The same connector then appeared in a running Claude Code desktop session and answered there. **Writing tried the same day** with a full token on an invented trip: Claude showed each preview in words, asked in the chat, and applied only after a yes, once for the new trip with its flight and once for a change shown old against new. Production held one booking, changed in place, with one stop. In the app's "Auto" permission mode no prompt held the save: `apply_draft` ran about a second after the reply began. The question in the chat was the only stop, and it is the model's choice, not a control. The other modes were not tried. The Claude app's steps were then added to the Integrations screen and `docs/mcp.md`, from Anthropic's instructions as read that day, and deployed 2026-12-31 at `34ba341` (rollback `946492e`, no migration). ChatGPT's own apps were not found to have an equivalent.
- **F-45-36, fixed and DEPLOYED 2026-12-31 at `544112f` (D-45-10); there since Plan 28: a reused `idempotencyKey` returns the old draft whatever the new call says.** Keys were unique per person, not per token, and never expired, and the lookup compared nothing but the kind. Seen in production 2026-12-31: the Claude app chose the key the owner's assistant had used 40 minutes before for the same trip, and got back that applied draft, whose trip had since been deleted. Claude noticed and used another key; a less careful client would report a save that did not happen, or show an old change for a new request. **`prepare_delete` was worse:** it had no early lookup, so a reused key showed the preview of the new request with the old draft's id. Reproduced in a test: the preview named Hotel B, and applying it deleted Hotel A. **Fix:** D-45-10, migration 045, one check for all three prepare tools. Checked by `tests/mcpReusedKey.test.js` and `tests/migration045.test.js`, live with two tokens on a scratch server, and by running the migration on a production copy (46 drafts and every other table unchanged).

### W5 — Deploy and the owner's pass

**Orchestrator:** Opus 5.6 at medium effort, through the `deploy` skill.

- No migration. Edward is restarted so he reads the new tool list (F-45-19).
- The owner's script: retime a flight, start an empty trip, ask what is saved and what was spent, read a preview on the card.
- A note for `meet-edweird`: lay out a booking change and a trip change, with its dropped-day stops, on the card. **The booking change comes before the deploy, not after it (F-45-33):** until then his card calls a changed booking an added one. The smallest right step there is to treat a `plannedEffects` entry with `changes` as a shape he does not know, which shows Trippy's sentence instead.
  - **F-45-33 is fixed in `meet-edweird` at `fa6896d` (2026-12-31), live and seen on his card.** Any draft that changes a booking or the trip now shows Trippy's sentence, and a draft that mixes new and changed bookings does so whole. It goes live when Edward's backend is restarted. **Gate: W5 does not deploy until the owner has heard that restart has happened.**
  - His reader lays out an added booking only while its `plannedEffects` entry is exactly `{ bookingIndex, stop }`. A field added there turns every add card into the plain sentence: safe, but tell the owner first.
- What W3 changes on his card: only the words of the warnings he already shows ("The arrival time was not given and stays 12:05 pm" for "endDatetime was not sent and stays 2027-04-08T12:05:00").
- Plan 46 was scoped after the owner's pass and shelved 2026-12-31. No document was written.

**Status: DEPLOYED 2026-12-31 at `946492e`; the production pass passed.** No migration. The rollback commit is `1cc9c7d`, and a verified backup was taken just before. Checked through the public address: health, the 401 and its address, the setup route refusing a signed-out caller, and the new panel in the served build. The owner confirmed that Edward had restarted with `fa6896d` before the deploy. He was restarted once more after it, because he reads the tool list once, when he connects (F-45-19).

- **The owner's pass, 2026-12-31.** The owner checked the app, the token screen, and creating, revoking and deleting a token. The rest ran through Edward's own screen at the owner's request, on an invented trip: an empty trip was created with no placeholder booking; an added flight kept its "Add" card; retiming it showed "departs 9:20 am (was 9:10 am), seat 14A (was 12C)" with the arrival time named as unchanged; it was moved back. Production held one booking throughout, the original row, with its one stop.
- **Costs** on a past trip matched the database: the total, each expense and every open repayment.
- **Saved places** matched too, once the owner had saved some: Edward listed every save as unplanned, as the trip's stops show, with the stored opening hours.
- **Not shown in production:** a changed booking that holds documents or costs. It was covered on the scratch server or by tests.

---

## 6. Verification

- `cd backend; npm test` and `cd frontend; npm test; npm run build`.
- Each wave is exercised through a real client before it is called done: the scratch-server recipe of the review (an invented trip, tokens from `createToken`, JSON-RPC `tools/call`), then one real assistant turn for W1 and W2.
- Every invented value in tests and docs is invented, never altered from a real one (`DEMO04`, `TP1337`).
- `python ops/map/build_map.py --check`; `git diff --check`.
