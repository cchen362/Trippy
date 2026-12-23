# Implementation Plan 43 — AI Region Lock

**Status:** 2026-12-24 — **WRITTEN AND RULED. The owner ruled Q-43-1 … Q-43-3 as recommended on 2026-12-24 (D-43-7 … D-43-9, §3). W1 is next. No code, no migration, nothing deployed.** D-43-1 … D-43-9 are in §2.1, §3 and `docs/DECISIONS.md`; W1 stamps the code markers.

**Origin.** Owner, 2026-12-24: "Anthropic has a strict policy about providing services to China... I certainly do not want to get banned just because I ask co-pilot for something while on the road in China." After the options were laid out he chose a switch over a second AI provider, and asked that it turn itself on for the trip and stay locked "so nobody can accidentally switch it off and risk the ban".

**Scope in one sentence:** while a traveller is in a place Anthropic does not serve, Trippy makes no Anthropic call on that person's behalf, the pause starts by itself from the trip's dates, it has no off switch while it lasts, and afterwards AI comes back only when the person says they have left.

**Not in scope.**
- No second AI provider. Qwen and GPT were considered and set aside by the owner (GPT has the same rule; Qwen is a project of its own).
- Nothing outside Trippy. Claude Code, the Claude app, and any MCP client the owner runs from his own device are his own use of Anthropic and are not touched by this plan. Trippy's MCP tools make no Anthropic call (Plan 28 cost boundary), so they stay available.
- No location detection. Trippy does not read GPS or IP addresses; it reads the trip.
- No change to the geography ladder (`deriveDayGeo`, D-26-2, D-40-27), to journeys, or to what a day's time zone is (D-41-2). The lock reads them.
- No change to model choice, prompts or budgets.
- Whether Trippy loads at all inside mainland China (Google Fonts, Cloudflare) is untested and is a separate question.

---

## Bottom line, in plain language

**The risk.** Anthropic's rules exclude use by anyone physically in a place it does not serve. Mainland China, Hong Kong and Macau are such places, and the rules name no exception for a visitor. Trippy calls Anthropic from its server for five jobs, and three of them start without anyone asking for AI: opening a trip, adding a stop, uploading a document.

**What changes.** Take a trip in Trippy with Shanghai on 3 – 7 February and Japan on 8 – 12 February.

| When | Trippy's AI, for each person on that trip |
|---|---|
| Before 3 Feb | Works. The trip says "AI pauses 3 – 8 Feb", so the dates can be checked before leaving. |
| 3 – 7 Feb, Shanghai | Locked. There is no switch to turn it on. |
| 8 Feb, the flight to Japan | Still locked all day: the day starts in Shanghai. |
| From 9 Feb | Paused. Trippy asks "Have you left China?" once a day; AI returns only on "I've left, turn AI on". |

- **Locked means everywhere in Trippy for that person**, not only inside the China trip. Opening the Japan trip from Shanghai is the same person in the same place.
- **Other people are untouched.** A user who is not on the China trip keeps AI, wherever they are.
- **Everything that is not AI keeps working:** the plan, Today, the map, bookings, documents already read, adding and moving stops. A stop added while paused gets its photo from its name instead of an AI-written search. A document uploaded while paused is stored and read once AI is back.
- **A pause by hand** is in the account window, for a visit Trippy cannot see.

**Cost.** One migration (043). One new server module that every AI call must pass. Small paused states on four existing screens, one question window, one account row. No new provider, no model call added.

**What it cannot do.** It cannot see a trip that has no country, a visit that is not in Trippy, or where anyone really is. It assumes everyone on a trip travels on it.

---

## 1. Validated facts (do not re-derive)

Read from the code at `17b3a4d` and from the public policy pages on 2026-12-24.

**The policies**
- **F-43-1.** Anthropic's Supported Regions Policy (`https://www.anthropic.com/supported-countries`, "Effective Nov 12, 2026") is one list for every product, API included. A place not on it is unsupported. Use by persons "physically located in an unsupported region" is excluded, including users of an otherwise supported customer. Territories of a listed country are supported.
- **F-43-2.** The Commercial Terms (`https://www.anthropic.com/legal/commercial-terms`, section D.2) bind the customer "and its Users" to that policy, and "Users" includes the customer's own end users (A.1). Section I.3 lets Anthropic suspend on a reasonable belief of a breach, with reasonable efforts at notice and at restoring access once cured.
- **F-43-3.** None of the four Anthropic pages read (policy, terms, the 2025-09-04 news post, the help-centre list) mentions travellers, temporary presence or VPNs. There is no stated exception and no stated tolerance.
- **F-43-4.** The list has 185 entries. Mapped to ISO codes with `backend/src/utils/countries.js` and subtracted from its 249 regions, the places that are neither listed nor a territory of a listed country are thirteen: **AF** Afghanistan, **BY** Belarus, **CN** China, **CU** Cuba, **HK** Hong Kong, **IR** Iran, **KP** North Korea, **MM** Myanmar, **MO** Macau, **RU** Russia, **SY** Syria, **VE** Venezuela, **YE** Yemen. Taiwan, Singapore, Malaysia, Japan, South Korea, Thailand, Vietnam, Laos and Cambodia are listed. Not expressible as a country code and so out of reach of this plan: Kosovo (not in the ISO table Trippy holds), Western Sahara and Antarctica (status unclear), and the five occupied regions of Ukraine the policy carves out.
- **F-43-5.** OpenAI's list omits mainland China, Hong Kong and Macau too, its terms apply the rule to end users, and its help article says access from an unsupported place may get an account "blocked or suspended" and that a traveller may have trouble. Google's Gemini API list omits the same three. This is why the owner did not switch provider.

**Where Trippy calls Anthropic**
- **F-43-6.** Every Anthropic request is made in `backend/src/services/claude.js` through one private `getClient()` (`:9-12`). Five functions use it: `extractBookings` (`:593`), `discoverDestination` (`:922`), `generatePhotoDescriptor` (`:1113`), `readDocumentFacts` (`:1336`), `streamCopilotResponse` (`:1415`). No other file imports the SDK, and the frontend never calls Anthropic.
- **F-43-7.** None of the five takes the acting user. `getClient()` takes no argument.
- **F-43-8.** What starts each one:

| Job | Started by | Does the user ask for AI? | Acting user known at the call site? |
|---|---|---|---|
| Co-pilot turn | `POST /trips/:tripId/copilot` (`routes/copilot.js:245`) | Yes | Yes, `req.user.id` |
| Booking import | `importer.js:326`, on creating an import | Yes | Yes, the function's `userId` |
| Discovery generation | the `/discover` route; `prewarmTripScopes` at trip create and chip save (`trips.js:1057`, `:1103`); the co-pilot's catalogue search (`copilotGrounding.js:148`); **and the trip page itself, which requests day 1's city on load** (`frontend/src/pages/TripPage.jsx:75-99`) | Only "Find more places" | Route yes; `kickBackgroundGeneration` and `runCatalogueGeneration` take no user |
| Photo descriptor | any stop resolve with `photoDescriptor` on: manual add and edit (`stops.js:556`, `:765`), a booking's own stop (`:975`, `:1381`), a co-pilot proposal apply (`itineraryOps.js:46`, `:741`) | No | Stop paths yes; `resolveBookingStopData(booking, options)` no |
| Document read | `kickDocumentReads(keys)` from `writeAttachment` (`attachments.js:89`) and import confirm (`importer.js:471`); the boot pass `requeueUnreadDocuments()` (`documentFacts.js:415`, called at `index.js:98`) | No | No. The queue holds keys only |

- **F-43-9.** `booking_attachments` (migrations 012, 035) has no column for who uploaded a file. `import_artifacts.user_id` (migration 011) records who made an import.
- **F-43-10.** The photo descriptor already has an off path: `photoDescriptor: false` skips the model call and searches by the client's query, else place name and city (D-39-4, `stops.js:384-401`). The MCP path uses it.
- **F-43-11.** Discovery already has a "serve what is stored" answer for a destination that may not generate (the daily cap, D-36-2, `routes/discovery.js:328`), and notice codes the panel renders (`country_required`, `generation_limit`, `catalogue_full`).
- **F-43-12.** The error handler sends `{ error: message }` only (`middleware/errorHandler.js`); an error's `code` does not reach the client through it.

**What the lock can read**
- **F-43-13.** A trip's people are `trips.owner_id` and `trip_collaborators(trip_id, user_id, role)` (migration 002). There is no record of who actually travels.
- **F-43-14.** Each day of a trip has a resolved country (`listDaysForTrip` → `resolvedCountry`, from `deriveDayGeo`) and a derived time zone (`deriveDayZone`, `services/dayZone.js`, D-41-2). Both are derived on every read and may be `null`. A day with no evidence of its own takes the previous day's country (layer 4).
- **F-43-15.** A leg's arrival country is derivable for every transport booking (`arrivalGeoForBookingRow`, `trips.js:440`: the stored country, else the arrival zone's country, D-40-28). A connection's airport is never a day's city (D-40-27), so a layover in Hong Kong does not make that day's country `HK`. The departure side has no equivalent helper; `origin_tz` is stored.
- **F-43-16.** On the Shanghai-then-Japan example, 8 February resolves to Japan (the Tokyo hotel that night, layer 2), so "the day you leave" is not a China day by the ladder and needs its own rule.
- **F-43-17.** `users` has `id, username, password_hash, display_name, is_admin, created_at` and nothing else (migration 001). The next free migration is **043**.
- **F-43-18.** The account window is `components/common/UserAccountButton.jsx` on `ModalShell`, which does not close on a tap outside (Plan 18 D1).

---

## 2. Design

### 2.1 Rulings already made (owner, 2026-12-24)

- **D-43-1. The pause starts by itself and cannot be switched off while it lasts.** It is worked out from the trip, never from a setting someone can flip.
- **D-43-2. It follows people, not trips and not the whole app.** Everyone on a trip that puts them in an unsupported place (owner and every collaborator) is locked across all their trips. A user who is not on that trip is not affected. Trippy cannot tell who really travels, so someone only helping to plan is removed as a collaborator before the trip if they want to keep AI.
- **D-43-3. It covers the days in the place and the day of leaving, not the whole trip.** A trip that goes on to a supported country gets AI back there.
- **D-43-4. AI never comes back by itself.** After the lock, each person is asked "Have you left China?" at most once a day, and a button stays where AI would be. Only an explicit yes turns AI on; closing the question means "not yet". The question never appears while locked. Each person answers for themselves.
- **D-43-5. Anyone can pause their own AI by hand**, for a visit Trippy cannot see. It is undone with the same button.
- **D-43-6. While AI is off for someone, nothing else stops.** Stops are added with a photo found by name (the D-39-4 path), documents are stored and read later, Discovery shows what is stored.

### 2.2 Which dates are locked

For one person, over every trip they own or collaborate on, a date of a trip is **locked** when any of these holds. `UNSUPPORTED` is the thirteen places of F-43-4 (D-43-7).

1. **A day there.** The day's resolved country is in `UNSUPPORTED`.
2. **The day of leaving.** The date after a rule-1 day, when it is still inside the trip. (Shanghai until the 7th locks the 8th.)
3. **An uncertain neighbour.** A run of days with no resolved country that touches a locked date is locked with it.
4. **A leg that touches the place** (D-43-8). A transport booking departs from or arrives in an `UNSUPPORTED` place on that date.

A locked date runs from 00:00 to 24:00 **on that place's clock**: the day's own zone (D-41-2) for rules 1 and 3, the previous day's zone for rule 2, the leg's own zone at that end for rule 4. A date whose zone is unknown is locked for as long as that date exists anywhere on Earth (UTC+14 to UTC−12). Touching and overlapping dates merge into **windows**, each with a start, an end, the trip, and the place names for the wording.

Windows are **derived on every read and never stored**, from the same functions Plan and Today use (F-43-14). Moving a trip's dates or fixing a wrong country therefore moves the lock at once, with no second copy to go stale.

### 2.3 A person's AI state

Three states, from one function `aiStateFor(userId, now)` in a new `backend/src/services/aiAccess.js`:

| State | When | How it ends |
|---|---|---|
| `locked` | now is inside one of the person's windows | The window ends, or the trip is changed so it no longer applies. No route or setting ends it. |
| `paused` | not locked, and either a window has ended since they last confirmed, or they were seen locked since then, or they paused by hand | `POST /api/ai/resume`, the "I've left" button |
| `on` | otherwise | |

Stored per user by migration 043 (a `.js` migration, timestamps as ISO 8601 UTC written from JS, never SQLite's `datetime('now')` text):
- `users.ai_cleared_at`: when the person last turned AI on. Set to the migration's own time for every existing user, so past trips do not put anyone in `paused` at deploy. A `null` (a user made later) reads as the account's `created_at`.
- `users.ai_paused_at`, `users.ai_pause_reason` (`'region'` or `'manual'`), `users.ai_pause_place`: stamped by a hand pause, and stamped `'region'` the first time a person is found `locked` in a window.

The `'region'` stamp is what makes a lock that was seen stick (D-43-9): if the trip is deleted or its dates moved while someone is locked, they drop to `paused` and are asked, never straight to `on`. It is written when the gate or the status route evaluates a locked person, and by a sweep over all users at boot and once an hour, so a person who never opened Trippy during the lock is covered to within the hour.

### 2.4 The gate

- `getClient(actor)` replaces `getClient()`. It is the only way to an Anthropic client, it takes the acting user, and it calls `assertAiAllowed(actor)` first. A call with no actor throws. There is no "system" actor: every model call in Trippy is on some person's behalf.
- Each of the five functions in F-43-6 takes `actor` as a required argument and passes it down. Every caller in F-43-8 supplies it.
- **Work that runs later carries its person with it.** Migration 043 adds `booking_attachments.uploaded_by_user_id`. A document read is done as its uploader: that column for an attachment, `import_artifacts.user_id` for an import file, and the trip's owner for a row that has neither (everything uploaded before this plan). A read whose person is not `on` is skipped without spending the daily budget and stays unread; `resume` and the boot pass queue it again.
- A generation or a co-pilot reply already running when a window opens finishes. The gate is checked when a call starts.

What each job does for a person who is not `on`:

| Job | Behaviour |
|---|---|
| Co-pilot turn | Refused before the SSE stream opens, with `code: 'ai_paused'` and the status object. No message row is written. History stays readable. |
| Booking import | Refused before the import is stored, same code. Entering a booking by hand is unaffected. |
| Discovery | Serves the stored catalogue with an `ai_paused` notice, on the D-36-2 pattern. Never starts a generation and never joins one. Pre-warm kicks at trip create and chip save are skipped. |
| Photo descriptor | Treated as `photoDescriptor: false`. The stop is saved; not an error. |
| Document read | The file is saved. The read is held (above). |

The MCP path is not gated, because it makes no model call; a document uploaded over MCP is read as the token's user, under the same rule.

### 2.5 The API

- `GET /api/ai/status` → `{ state, reason, place, lockedUntil, pausedSince, upcoming: [{ tripId, tripTitle, start, end, place }], tripsWithoutCountry: [{ tripId, tripTitle }] }`. `upcoming` lists windows that have not ended. `tripsWithoutCountry` lists the person's current and future trips in which no day resolves a country.
- `POST /api/ai/pause` → stamps a hand pause.
- `POST /api/ai/resume` → 409 while `locked`; otherwise sets `ai_cleared_at`, clears the pause, and queues that person's held document reads.
- Refusals from AI routes carry `code: 'ai_paused'` and the status object in the body (F-43-12: the handler must pass them through).

### 2.6 The screens

All of it in the existing design language: obsidian sheets, the three fonts, one gold per component, 16px field text, safe-area variables. Verified at 375px first.

- **The question** (`components/ai/AiResumePrompt.jsx`, on `ModalShell`). Shown when the state is `paused` for `'region'`, at most once per calendar day per device (a `localStorage` date; it controls a reminder, never the lock). Headline "Have you left China?" with the window's place names. One line: "AI has been paused since 3 Feb. Turn it back on only once you are out of mainland China, Hong Kong and Macau." Buttons "I've left, turn AI on" and "Not yet". Never shown while `locked`.
- **Co-pilot.** The composer gives way to one block. Locked: "AI is paused while you are in China. It can be turned back on from 9 Feb." and no button. Paused: the line and the "I've left" button. History and pending proposals stay readable; applying a pending proposal still works (its stops take the by-name photo).
- **Import.** The capture window says the same line in place of Extract.
- **Discovery.** Stored places as always; "Find more places" and a never-generated city show the paused notice instead of the curation manifest (D-35-2 is for a generation that is running). `TripPage`'s day-1 request is not sent when the state is not `on`.
- **Documents.** A held document reads "Will be read when AI is back on" where "Reading…" would be (D-37-15).
- **Account window.** One "AI" row: the state in a sentence, each upcoming window ("Shanghai and Tokyo · AI pauses 3 – 8 Feb"), "Pause AI" or the resume button, and a line for each trip without a country: "Trippy can't tell which country this trip is in, so it can't pause AI for it."
- **Before a trip.** From seven days before a window starts, its trip shows one line: "AI pauses on 3 Feb for your days in China. Import bookings and open Discovery before then."

---

## 3. Owner questions

**Ruled 2026-12-24: the owner took every recommendation below.** Q-43-1 is settled as D-43-7, Q-43-2 as D-43-8, Q-43-3 as D-43-9; the recommendation line of each question is the ruling. His words: on Q-43-1, "follow the same rule of course, doesn't make sense if we only lock for China and not the rest"; on Q-43-2, "it's safer and doesn't feel like a loophole"; on Q-43-3, "OK".

### Q-43-1 — Which places lock AI?

- **Plain language.** We have talked about China, Hong Kong and Macau. Anthropic leaves out ten more countries under the same rule. Trippy can lock for the three, or for all thirteen.
- **Example.** A week in Cuba, or a trip that crosses Russia or Myanmar. With the short list Trippy's AI stays on there, and the risk is the one you asked to remove for China.
- **Implication.** Nothing extra to build: it is one list in one file, and the question reads "Have you left Cuba?". The list is a dated copy of Anthropic's page (F-43-4) and is updated by hand if Anthropic changes it. Until then a newly supported country would stay locked, and a newly unsupported one would not lock.
- **Recommendation: all thirteen.** The rule that worries you is the same rule in each of them, and the cost is the same either way.

### Q-43-2 — Should a booked layover lock that day?

- **Plain language.** A connection through Hong Kong or Shanghai never becomes a day's city in Trippy, so the lock would not see it. Trippy does know where each flight lands and leaves, and can lock any date on which one of your bookings touches such a place.
- **Example.** Singapore to Tokyo with two hours in Hong Kong on 2 March. With this rule AI is locked for 2 March on Hong Kong's clock and asks "Have you left Hong Kong?" on the 3rd. Without it, you would have to remember to pause by hand before boarding.
- **Implication.** You lose AI for the whole day of a short connection, not only the two hours. You gain a lock that does not depend on remembering. A little more to build and test (the departure side of a leg, F-43-15).
- **Recommendation: yes.** The reason for the lock is that nobody has to remember, and an airport is the place you are most likely to open Trippy.

### Q-43-3 — If a locked trip is deleted or moved mid-trip, does AI come straight back?

- **Plain language.** The lock comes from the trip. If someone deletes the trip or moves its dates while you are in Shanghai, the lock has nothing to stand on. I first suggested a warning before such an edit. A stricter choice is that a lock which has started always ends with the question.
- **Example.** On 5 Feb a collaborator shortens the trip to end on the 4th. With the warning, they tap through it and AI is on for everyone, in Shanghai. With the stricter rule, each of you drops to "paused" and is asked "Have you left China?".
- **Implication.** One extra tap after a real cancellation. It also means fixing a country you set wrongly costs that tap. In return there is no edit that silently turns AI on.
- **Recommendation: the question, always.** It is the rule you already chose for the normal end of a trip (D-43-4), applied to every end. §2.3 is written this way.

---

## 4. Waves

### W1 — The lock (backend)

**Orchestrator:** Opus 5.6 at high effort, because one model call that misses the gate defeats the plan and the per-person attribution of background work is easy to get wrong. One Sonnet 5.6 subagent writes the backend and its tests; the orchestrator itself traces every path in F-43-8 against the finished code. No frontend file changes.

1. Confirm F-43-4 by script against the live policy page and write the list as `UNSUPPORTED_REGIONS` in `aiAccess.js`, with the page's effective date and the D-43 marker beside it.
2. Establish how a leg's departure country is read (`origin_tz`, the flight's origin airport) and record it here as F-43-19 before building rule 4 (D-43-8).
3. Migration 043 (`.js`): the four `users` columns and `booking_attachments.uploaded_by_user_id`; `ai_cleared_at` backfilled to the migration time. Proven on a copy of the production database first.
4. `services/aiAccess.js`: the window derivation of §2.2 as a pure function over trips, days and bookings; `aiStateFor`; `assertAiAllowed`; the stamp; the boot and hourly sweep (an unref'd timer, cleared on shutdown through `shutdown.js`).
5. The gate of §2.4: `getClient(actor)`, `actor` on the five functions, every caller in F-43-8, the uploader recorded by `writeAttachment` (manual and MCP), the held read.
6. The behaviours of §2.4's table and the three routes of §2.5; `code` passed through the error handler for this error.
7. Tests as §6.
8. `docs/ENGINEERING.md` (a short "AI region lock" section, next migration 044) and `docs/DECISIONS.md` (the D-43 section already there gains what the build settles), in the same commit as the code they describe. Each D-43-n marker is stamped in the code it governs.

**Done when:** the backend suite passes; the boundary test fails when the gate is removed from any one of the five functions by hand; and, on the dev server with a second dev user owning a trip in Shanghai dated today, a co-pilot turn, an import, a Discovery open of a never-generated city, a stop add and a document upload by that user produce no line for an Anthropic request in the server log, while the first dev user's co-pilot answers normally.

### W2 — The screens (frontend)

**Orchestrator:** Opus 5.6 at high effort, for the wording and the design floor. Sonnet A: `services/aiApi.js`, the status provider and hook, the question window, the account row, the before-a-trip line. Sonnet B: the paused states in the co-pilot, import, Discovery and documents. They share no file; the orchestrator wires the provider into the authenticated shell and `TripPage`.

- Everything in §2.6. The status is fetched on sign-in, when the app returns to the foreground, and after any `ai_paused` refusal.
- Screenshots of each state at 375px and desktop go to the owner before deploy.

**Done when:** frontend tests and build pass, and the acceptance scenario (§5) passes in a real browser at 375px and desktop against W1, by the orchestrator's own hands.

### W3 — Deploy and owner pass

**Orchestrator:** Sonnet 5.6 at medium effort; it is the deploy skill and a click-script.

- Deploy through the `deploy` skill; confirm `043` in `_migrations`.
- The owner's click-script: the account row shows AI on and any upcoming window; a throwaway trip dated today in Shanghai locks his AI and nobody else's; moving its dates to end yesterday brings the question; "Not yet" keeps AI off; "I've left" turns it on; the throwaway trip is deleted.

**Done when:** the owner's pass is recorded here and the plan is closed.

---

## 5. Acceptance scenario

A dev user **A** owns "Shanghai and Tokyo", Shanghai hotel 3 – 8 Feb, Tokyo hotel 8 – 12 Feb. User **B** is on no trip of A's. The server clock is moved by changing the trip's dates around today.

1. Before the window: A's account row reads "AI pauses 3 – 8 Feb". The co-pilot answers.
2. Inside the window: A's co-pilot shows the locked line and no button, on this trip **and on another trip A owns**. Import shows the same line. No request to resume is offered anywhere; `POST /api/ai/resume` answers 409.
3. Inside the window: A adds a stop. It is saved with a photo. A uploads a booking document. It is saved and reads "Will be read when AI is back on".
4. Inside the window: B's co-pilot answers on B's own trip.
5. A is added as a collaborator to B's Taiwan trip: B's co-pilot still answers there; A's does not.
6. The day after the window: A opens Trippy and is asked "Have you left China?". "Not yet" closes it; the co-pilot shows the paused line with the button; reopening the app the same day does not ask again.
7. A taps "I've left, turn AI on": the co-pilot answers, and the held document is read within a minute.
8. Inside a window, A's trip is deleted: A is `paused` and asked, not `on` (D-43-9).
9. A pauses by hand from the account row: the co-pilot shows the paused line; the button brings it back.
10. A trip with no country anywhere: the account row names it as a trip Trippy cannot pause for.
11. Through all of it, the server log holds no Anthropic request made for A while A was not `on`.

## 6. Test strategy

- **The boundary.** A new `backend/tests/aiRegionLock.test.js`, on the pattern of `mcpCostBoundary.test.js`: with a locked user, drive each job of F-43-8 through its real route or service with the SDK recorded, and assert zero requests. `getClient` with no actor throws. The same drive with an `on` user reaches the SDK, so the test cannot pass by breaking the feature.
- **Windows.** Pure-function tests: the Shanghai-then-Tokyo trip gives 3 – 8 Feb on Shanghai's clock; a China-only trip locks through its last day; the leaving day; an uncertain neighbour; a Russia day with no zone takes the widest span; a layover in Hong Kong locks its date on Hong Kong's clock; two trips whose windows touch merge; a trip with no country gives no window and is named.
- **People.** Owner and collaborator are both locked by the trip; a third user is not; a locked person is locked on a trip that has no unsupported day.
- **State.** `on` → `locked` → `paused` → `on`; resume refused while locked; the stamp on a seen lock survives the trip's deletion; a hand pause and its undo; existing users are `on` straight after the migration though past China trips exist.
- **Held work.** A document uploaded by a locked user is not read and spends no budget; it is read after resume; the boot pass skips it while held; a row with no uploader is read as the trip owner.
- **Each job's paused behaviour**, as §2.4's table, including that a stop add succeeds.
- **Migration.** Ordered application on a copy of the production database; row counts unchanged.
- **Frontend.** The question shows once per day, never while locked, and treats close as "not yet"; each screen's locked and paused states; the day-1 Discovery request is not sent when not `on`.
- **Browser.** The acceptance scenario at 375px and desktop. Green tests are not the proof.

## 7. Affected files (expected)

- New: `backend/src/services/aiAccess.js`, `backend/src/routes/ai.js`, `backend/src/db/migrations/043_ai_region_lock.js`, `backend/tests/aiRegionLock.test.js`
- `backend/src/services/claude.js`, `importer.js`, `stops.js`, `itineraryOps.js`, `bookings.js`, `attachments.js`, `mcp/uploads.js`, `documentFacts.js`, `discoveryGeneration.js`, `discoveryPrewarm.js`, `copilotGrounding.js`, `trips.js`
- `backend/src/routes/copilot.js`, `discovery.js`, `imports.js`; `backend/src/index.js`, `shutdown.js`, `middleware/errorHandler.js`
- New: `frontend/src/services/aiApi.js`, `frontend/src/hooks/useAiStatus.js`, `frontend/src/components/ai/*`
- `frontend/src/components/copilot/CopilotPanel.jsx`, `components/import/CaptureFlow.jsx`, `components/discovery/DiscoveryPanel.jsx`, `components/logistics/BookingConditions.jsx`, `CardConditions.jsx`, `components/common/UserAccountButton.jsx`, `pages/TripPage.jsx`, `App.jsx`
- `docs/ENGINEERING.md`, `docs/DECISIONS.md`
