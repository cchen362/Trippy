# Implementation Plan 45 — MCP Connector Refinement

**Status:** **WRITTEN 2026-12-29. Nothing is built. The owner ruled D-45-1 to D-45-6 the same day (§3). Three owner questions are open (§4): Q-45-1 gates part of W2, Q-45-2 gates part of W1, Q-45-3 gates nothing in this plan.**

**Origin.** The connector review of 2026-12-29: six real conversations with the owner's assistant (Edward, GPT through his own MCP client) against production, every write card declined, and a scratch server on an invented trip for apply, upload and the failure cases. The owner's words on the result: the connector was built "quite basic in the beginning just to let it connect with Edward quickly, but it's time to refine and improve on this."

**Scope in one sentence:** an assistant can change a booking and a trip instead of deleting and re-adding, can see what the traveller saved and spent, reads previews a person can read, and a new client can be connected from the token screen without opening a plan document.

**Not in scope.**
- Sign-in for Claude.ai, Claude Desktop and ChatGPT (OAuth). D-28-1 stands; Q-45-3 asks whether it becomes the next plan.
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
| "What have I saved for Porto that isn't planned?" | The assistant cannot see saves | It lists them, with who saved each, and can add one to a day |
| "What did the trip cost, and who owes me?" | The assistant searches mail and memory | It reads Trippy's own costs and open repayments |
| "When is the hotel's cancellation deadline?" | Answered only if someone typed it into a note | Read from the booking's document, with the sentence it came from (if Q-45-1 is yes) |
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

---

## 2. Design

**One preview tool for bookings and the trip (D-45-1, D-45-2).** `prepare_draft` keeps its name and gains three inputs. Nothing is renamed and no existing call changes meaning.

- A booking entry may carry `bookingId`. It is then a change to that booking: only the fields sent are changed, `null` or absent keeps a field, `""` clears an optional one (the rule of D-39-18). `type` cannot change. A draft may mix new bookings and changes, applied all or nothing.
- `target` may be `{ tripId, changes: { title?, startDate?, endDate?, destinations? } }`: the trip edit, in the same draft as its bookings or alone.
- `bookings` may be empty when the target creates or changes a trip.

The preview states each change as *field: new (was old)*. Apply calls `updateBooking`, `updateTrip` and `createTrip`, never a second copy of their rules. `updateBooking` learns to clear a field; the REST route keeps its present behaviour.

**A draft is stale only when what it touches changed.** A change's fingerprint covers the bookings it names (as D-39-19 did for delete). A draft that only adds keeps today's trip-wide fingerprint, because its duplicate and multi-leg checks read the whole trip. A trip edit's fingerprint covers the trip row and its day list.

**Three opt-in reads on `get_trip` (D-45-3, D-45-4, Q-45-1).** `include` gains `saved`, `costs` and (if Q-45-1 is yes) `conditions`. None is in a default response.

- `saved`: each save's `savedId`, name, city, category, who saved it, and `inPlan` with the dates of the stops that hold it (`daysHoldingPlace`'s rule, D-44-12, ported or shared with the backend). `add_stop` accepts `savedId` in place of `placeId`.
- `costs`: each expense (date, title, amount and currency, payer, linked `bookingId`, who owes what and whether settled), and the viewer's totals from `computeTotals`. Read through `listExpenses`, so the FX read is paid only when asked for.
- `conditions`: per booking, each fact with its kind, text, time, the quote it came from and `verified`.

**Words a person can read (D-45-5).** Every preview and result sentence gives dates and times in words ("Thu 8 Apr, 10:40 am") and each issue in a sentence. The structured result keeps every code, id and ISO time exactly as today. A preview of a draft that carries a document says the document will be attached.

**What every client is told (D-45-6).** `McpServer` gets `instructions`: under 1,200 characters, facts about how Trippy works (preview then apply, times as printed, bookings versus stops, what `include` offers). It states facts and never scripts the client (D-29-4). Each tool gets `annotations`: `readOnlyHint` on the three reads and `get_apply_status`, `destructiveHint` on `apply_draft`, `idempotentHint` where a repeat is safe. `target` and `source` get typed schemas with nullable optionals (D-29-3).

**Connecting from the token screen.** After a token is made, and from each live token's row, the panel shows the server address (from `/api/health`'s public URL, never a literal) and a setup line for Claude Code, for Codex CLI and for any other client, each with a copy control. The token itself is in the line only on the reveal screen. Scope labels say what each scope allows today. A token within 14 days of expiry says so on its row. An expired or revoked token gets a 401 whose description says which.

---

## 3. Decisions (owner, 2026-12-29)

- **D-45-1: a booking can be changed over MCP, in place.** Delete-and-re-add is no longer the way to correct a booking. The change is previewed and applied like every other write.
- **D-45-2: a trip can be created with no booking, and its title, dates and destinations changed, over MCP.** Saved places made a trip worth having before anything is booked.
- **D-45-3: an assistant can read saved places.** This ends Plan 44's "not in MCP `get_trip`" for the opt-in `saved` section only. Saves still never enter `getTripDetail`, `/detail`, the public share, the co-pilot or any fingerprint.
- **D-45-4: an assistant can read costs and open repayments.** Read only. "A `cost` field is never accepted on a booking" stands, and costs are still added and settled in the app.
- **D-45-5: previews are written for a person.** Every host shows the sentence; only the owner's assistant re-lays it.
- **D-45-6: no companion skill. Guidance that every client needs goes in the server's own instructions and tool annotations.** A skill reaches one client; the review found no failure a skill would have prevented (F-45-1).

---

## 4. Owner questions

**Q-45-1. Should the assistant see a booking's conditions?**
- *What it is.* Trippy already reads each booking document once and keeps its deadlines, windows and requirements, each with the sentence it came from. Today only the app shows them.
- *Example.* You ask "can I still cancel the Porto hotel for free?" Today the assistant answers only if someone typed the deadline into a note. With this it answers from the document: "Free cancellation until Mon 5 Apr, 11:59 pm", and can quote the line.
- *Implication.* You gain reminders and answers grounded in the real document. You give up one line of D-37-7: facts would leave the app, to a tool holding your own token. A fact read from a screenshot is marked unverified, and the assistant sees that mark.
- *Recommendation.* **Yes.** It is the data an assistant is most useful with, it is already paid for, and the token is yours. It stays out of the public share and the co-pilot.

**Q-45-2. Shortening a trip over a day that has stops.**
- *What it is.* The app refuses to drop a day that holds stops until they are removed.
- *Example.* You tell the assistant "the Porto trip now ends on the 10th", and the 11th has two stops.
- *Implication.* Either the preview is refused with the dates that block it (as the app does), or one draft could carry the removal of those stops and the new dates together.
- *Recommendation.* **Refuse, as the app does, and name the blocking days.** The assistant can then prepare an itinerary draft for those stops. One rule in both places.

**Q-45-3. Is sign-in for Claude.ai and ChatGPT worth doing next?**
- *What it is.* Those apps connect only to a service they can sign in to (OAuth). Trippy has personal tokens instead, so today only Claude Code, Codex and Edward can connect.
- *Example.* On your phone, in the Claude app, you send a booking screenshot and say "add it to Trippy". A collaborator does the same from ChatGPT without installing anything.
- *Implication.* You gain Trippy inside the assistants people already have. The cost is a plan of its own: a sign-in and consent screen, token issue and renewal, and a security review, on a public repository. What each app requires today must be measured first, not assumed.
- *Recommendation.* **Yes, as Plan 46, after this plan.** This plan is what makes the connector worth connecting to: those apps show Trippy's own sentence and read its own instructions. Plan 46 opens with a spike against the real apps before anything is built.

---

## 5. Waves

### W1 — Change a booking; create and change a trip

**Orchestrator:** Opus 5.6 at high effort, coding it itself. One writer: every change is in `services/mcp/` and `services/bookings.js`, and the fingerprint rule is the part that has gone wrong twice (D-39-19, F-45-3).

- `prepare_draft`: `bookingId` on an entry, `target.changes`, empty `bookings` with a trip target; typed `target` and `source` (F-45-6).
- `validate.js`: a change is validated as the merged booking; `type` change and an unknown or foreign `bookingId` are blockers; the preview's `plannedEffects` lists each field as new and old.
- `apply.js`: changes through `updateBooking`, trip edits through `updateTrip` with the pre-warm off, inside the draft's one transaction where the services allow it and with the pending-bookings rule where they resolve places.
- `updateBooking`: `""` clears an optional field when the caller asks for clearing; REST behaviour unchanged.
- Fingerprints as §2. Q-45-2 as ruled.
- **Done when:** the F-45-2 scenario is one draft and one apply that keeps the arrival time, the document, the cost link and the stop id; the F-45-3 order can no longer lose a booking; a trip is created with no booking; `mcpCostBoundary` drives the new inputs.

### W2 — Saved places, costs and conditions

**Orchestrator:** Opus 5.6 at medium effort, coding it itself. Three thin reads over existing services.

- `get_trip` `include`: `saved`, `costs`, and `conditions` if Q-45-1 is yes. `add_stop` takes `savedId`.
- The exclusion tests change on purpose: `documentFactsPrivacy` keeps every other exclusion and gains the opt-in case; a new test holds that none of the three is in a default `get_trip`.
- **Done when:** a default `get_trip` is byte-identical to today's; each section matches what the app shows for the same trip and viewer; a collaborator's token sees exactly what that collaborator sees in the app.

### W3 — Words, instructions and annotations

**Orchestrator:** Opus 5.6 at medium effort, coding it itself.

- Sentences in words for `prepare_draft`, `prepare_delete`, `prepare_itinerary_draft`, `apply_draft`, `get_apply_status` (D-45-5). Structured results unchanged.
- `instructions` and `annotations` (D-45-6). The 401 that says expired or revoked (F-45-8).
- **Done when:** no preview sentence holds an ISO timestamp or a bare issue code; `tools/list` stays under 26,000 characters; Edward's card still lays out an add, a delete and an itinerary draft (his strict reader is run against the new results).

### W4 — Connecting from the token screen

**Orchestrator:** Opus 5.6 at medium effort; the panel is one Sonnet 5.6 subagent's work, briefed with the obsidian and field-size rules, while the orchestrator writes the guide.

- `IntegrationsPanel`: address, setup lines, corrected scope labels, expiry notice. Designed at 375px first.
- `docs/mcp.md`: connecting each client, the scopes, what an assistant can and cannot do. The README points there, not at Plan 28.
- **Done when:** a client is connected in a real session using only what the screen shows.

### W5 — Deploy and the owner's pass

**Orchestrator:** Opus 5.6 at medium effort, through the `deploy` skill.

- No migration. Edward is restarted so he reads the new tool list (F-45-19).
- The owner's script: retime a flight, start an empty trip, ask what is saved and what was spent, read a preview on the card.
- A note for `meet-edweird`: lay out a booking change and a trip change on the card.

---

## 6. Verification

- `cd backend; npm test` and `cd frontend; npm test; npm run build`.
- Each wave is exercised through a real client before it is called done: the scratch-server recipe of the review (an invented trip, tokens from `createToken`, JSON-RPC `tools/call`), then one real assistant turn for W1 and W2.
- Every invented value in tests and docs is invented, never altered from a real one (`DEMO04`, `TP1337`).
- `python ops/map/build_map.py --check`; `git diff --check`.
