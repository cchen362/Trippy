# Implementation Plan 43 — AI Region Lock

**Status:** **CLOSED 2026-12-24: every wave is deployed and the owner's pass is complete.** History: **WRITTEN AND RULED. The owner ruled Q-43-1 … Q-43-3 as recommended on 2026-12-24 (D-43-7 … D-43-9, §3). On the same day he approved where each piece sits on screen and a mockup before the screens are built (D-43-10, §2.6). W1 (the lock, backend) is COMPLETE and verified on 2026-12-24, deployed with W4. W2 (the mockup) is COMPLETE: the owner approved it the same day and ruled D-43-11 … D-43-14. The D-43-11 rule is built. W3 (the screens) is COMPLETE and verified on 2026-12-24. W4: DEPLOYED on 2026-12-24 at `94917ae`, migration 043 applied in production; the owner's pass is complete. W5 (the pause line in New trip and Edit trip, D-43-15) is COMPLETE and deployed on 2026-12-24.** The rulings are in §2.1, §3 and `docs/DECISIONS.md`; those the backend carries out are marked in the code.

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
| Before 3 Feb | Works. Edit trip says "AI pauses 3 – 8 Feb", so the dates can be checked, and a week before, Trippy says so once. |
| 3 – 7 Feb, Shanghai | Locked. There is no switch to turn it on. |
| 8 Feb, the flight to Japan | Still locked all day: the day starts in Shanghai. |
| From 9 Feb | Paused. Trippy asks "Have you left China?" once a day; AI returns only on "I've left, turn AI on". |

- **Locked means everywhere in Trippy for that person**, not only inside the China trip. Opening the Japan trip from Shanghai is the same person in the same place.
- **Other people are untouched.** A user who is not on the China trip keeps AI, wherever they are.
- **Everything that is not AI keeps working:** the plan, Today, the map, bookings, documents already read, adding and moving stops. A stop added while paused gets its photo from its name instead of an AI-written search. A document uploaded while paused is stored and read once AI is back.
- **A pause by hand** is in the account window, for a visit Trippy cannot see.

**Cost.** One migration (043). One new server module that every AI call must pass. Paused states that take the place of what is already on four screens, two sheets that open and go away, two lines in the account sheet and one in Edit trip. Nothing permanent is added to Plan, Today, Logistics or Map (D-43-10). No new provider, no model call added.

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
- **F-43-22** (W1, 2026-12-24). How a leg's country is read at either end. The first of these that answers wins: the stored code (`originCountryCode` / `destinationCountryCode`); the flight lookup's own airport country (`providerPayload.departure` or `.arrival` `.airport.countryCode`); the country of the end's stored zone (`origin_tz` / `destination_tz`, `countryCodeFromZone`, the D-40-28 rule); for a flight, its IATA code in a new table of the 807 airports in the thirteen places (`backend/src/utils/unsupportedAirports.json`, Wikidata, CC0, written by `backend/scripts/generateUnsupportedAirports.mjs`); the stored city or place text when it is a country's name ("Hong Kong"). All nine transport legs in the production copy of 2026-12-23 hold both zones, so the zone answers today. The airport table is there because a flight typed by hand or sent over MCP can hold a bare "HKG" and nothing else: Trippy's own airport list has no Hong Kong or Macau airport, and `geo-tz` places Macau's coordinates in Hong Kong and Aden's in Riyadh.
- **F-43-23** (W1, 2026-12-24). A day's zone is not always the clock of the day's country. `countryZone('CN')` is `null` because the platform lists two zones for China, so a Shanghai day with no hotel, landing or pin takes the previous day's zone (`deriveDayZone`, step 6). After a day in Los Angeles that is Los Angeles time, and 3 February in Shanghai would start 16 hours late. The lock therefore uses a zone only when it belongs to the locked place, and treats any other as unknown (§2.2: the widest span). This holds for every rule, a country-less day beside a locked date (rule 3) included.

**The screens at 375 × 812** (the dev app, Chengdu – Chongqing trip, 2026-12-24)
- **F-43-19.** A trip screen has no free row. The header holds the back link, the title and four buttons (expenses, people, edit, admin), and the title is already cut to "Chen…". On Plan, the date strip, the Add place and Discover buttons and the day heading follow, and the first stop begins a little over halfway down the screen. Logistics opens on its heading and the two import buttons.
- **F-43-20.** The account button is on Trips Home only (`pages/TripsHomePage.jsx`); inside a trip there is none. The account sheet holds two rows, Integrations and Sign out.
- **F-43-21.** Each AI action already has one slot of its own: the message box at the foot of the co-pilot sheet, the paste box and Extract button of the import sheet, the notice slot of the Discovery panel (F-43-11), the "Reading…" row of a booking's conditions. Edit trip (`components/trips/EditTripModal.jsx`) is a sheet that scrolls and holds the trip's destinations and dates.

---

## 2. Design

### 2.1 Rulings already made (owner, 2026-12-24)

- **D-43-1. The pause starts by itself and cannot be switched off while it lasts.** It is worked out from the trip, never from a setting someone can flip.
- **D-43-2. It follows people, not trips and not the whole app.** Everyone on a trip that puts them in an unsupported place (owner and every collaborator) is locked across all their trips. A user who is not on that trip is not affected. Trippy cannot tell who really travels, so someone only helping to plan is removed as a collaborator before the trip if they want to keep AI.
- **D-43-3. It covers the days in the place and the day of leaving, not the whole trip.** A trip that goes on to a supported country gets AI back there.
- **D-43-4. AI never comes back by itself.** After the lock, each person is asked "Have you left China?" at most once a day, and a button stays where AI would be. Only an explicit yes turns AI on; closing the question means "not yet". The question never appears while locked. Each person answers for themselves.
- **D-43-5. Anyone can pause their own AI by hand**, for a visit Trippy cannot see. It is undone with the same button.
- **D-43-6. While AI is off for someone, nothing else stops.** Stops are added with a photo found by name (the D-39-4 path), documents are stored and read later, Discovery shows what is stored.
- **D-43-10. The pause adds nothing permanent to a trip screen.** Every paused state takes the place of the AI action it stands for, or sits on a sheet that has room; Plan, Today, Logistics and Map look the same locked as unlocked. The week-before reminder is a sheet shown once, not a line on the trip. The owner approves a mockup before the screens are built (W2).
- **D-43-11. A trip that lists a locked place none of its days is in locks for all its dates** (owner, 2026-12-24, on seeing the W2 mockup; built the same day). When a trip's destinations (`trip_scopes`) hold an `UNSUPPORTED` country and no day of the trip resolves to that country, every date of the trip is locked with that place's name, until a day resolves there; from then on the rules of §2.2 decide. This is rule 5 of §2.2. Why it is needed: saving destinations never rewrites days, so a trip with no country kept five country-less days after Shanghai was added in Edit trip (tried on a copy of the dev database, 2026-12-24), and a new trip seeds every day from its first destination (Plan 9 D4), so "Tokyo, Shanghai" with no hotels has no China day. Accepted cost: such a trip is paused in its other places too until its bookings are in.
- **D-43-12. Two lines of §2.6 are reworded.** Edit trip, when neither a day nor a destination of the trip has a country: "Trippy can't tell which country this trip is in. Add a city." It replaces "Add a country so Trippy can pause AI on this trip.", because the field offers cities and regions, never a country. The line goes once a destination has a country. The account sheet names the place, not the trip: "AI is on. It pauses 8 – 17 Jun for your days in China."
- **D-43-13. A pause made by hand has its own wording:** "You paused AI." with the button "Turn AI on", in the co-pilot and in the account sheet. "I've left" is only for a pause that came from a trip.
- **D-43-14. A co-pilot with no conversation hides its suggested questions while AI is not `on`.** Tapping one would send a message that is refused. They return with AI.
- **D-43-15. New trip says when AI will pause, before the trip is made, and Edit trip's line follows unsaved edits.** Asked for by the owner on his live pass (2026-12-24). Once a destination and both dates are in: "AI pauses 24 – 26 Dec for your days in China." Nothing shows for a trip that does not pause. The dates come from the server's own rule, never from a second copy of it (W5).

### 2.2 Which dates are locked

For one person, over every trip they own or collaborate on, a date of a trip is **locked** when any of these holds. `UNSUPPORTED` is the thirteen places of F-43-4 (D-43-7).

1. **A day there.** The day's resolved country is in `UNSUPPORTED`.
2. **The day of leaving.** The date after a rule-1 day, when it is still inside the trip. (Shanghai until the 7th locks the 8th.)
3. **An uncertain neighbour.** A run of days with no resolved country that touches a locked date is locked with it.
4. **A leg that touches the place** (D-43-8). A transport booking departs from or arrives in an `UNSUPPORTED` place on that date.
5. **A listed place with no day yet** (D-43-11). The trip's destinations hold an `UNSUPPORTED` country and no day resolves to that country: every date of the trip is locked. Each country is asked on its own, so a Hong Kong day does not settle a Shanghai destination.

A locked date runs from 00:00 to 24:00 **on that place's clock**: the day's own zone (D-41-2) for rules 1 and 3, the previous day's zone for rule 2, the leg's own zone at that end for rule 4. Rule 5 cannot know which day is there, so its dates have no known zone. A date whose zone is unknown is locked for as long as that date exists anywhere on Earth (UTC+14 to UTC−12). Touching and overlapping dates merge into **windows**, each with a start, an end, the trip, and the place names for the wording.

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

**The rule (D-43-10): nothing permanent is added to a trip screen** (F-43-19). A paused state takes the place of the AI action it stands for (F-43-21), or sits on a sheet that has room. All of it is in the existing design language: obsidian sheets, the three fonts, one gold per component, 16px field text, the safe-area variables. Designed and verified at 375px first; desktop is the same pieces wider.

| Piece | Where it sits | New space |
|---|---|---|
| The question | Its own sheet, once a day | None |
| Co-pilot, locked or paused | In place of the message box | About one line |
| Co-pilot button | A small paused mark on the round button | None |
| Import | In place of the paste box and Extract | None |
| Discovery | The panel's notice slot | None |
| A document waiting to be read | In place of "Reading…" | None |
| Lock dates, and a missing country | One line in Edit trip | One line, in a sheet |
| The week-before reminder | Its own sheet, once per window | None |
| Status and the hand pause | The account sheet | Two lines |

- **The question** (`components/ai/AiResumePrompt.jsx`, on `ModalShell`). Shown when the state is `paused` for `'region'`, at most once per calendar day per device (a `localStorage` date; it controls a reminder, never the lock). Headline "Have you left China?" with the window's place names. One line: "AI has been paused since 3 Feb. Turn it back on only once you are out of mainland China, Hong Kong and Macau." Buttons "I've left, turn AI on" and "Not yet". Closing it is "Not yet". Never shown while `locked`.
- **Co-pilot.** The message box gives way to one block in the same place. Locked: "AI is paused while you are in China. It can be turned back on from 9 Feb." and no button. Paused: the line and the "I've left" button. History and pending proposals stay readable; applying a pending proposal still works (its stops take the by-name photo). The round co-pilot button (`CopilotFab`) carries a small paused mark while the state is not `on`, so the state is known before the sheet is opened.
- **Import.** The sheet opens as always. The paste box and Extract give way to the same line and a button to "Enter manually".
- **Discovery.** Stored places as always. "Find more places" and a never-generated city show the paused notice in the panel's existing notice slot, not the curation manifest (D-35-2 is for a generation that is running). `TripPage`'s day-1 request is not sent when the state is not `on`.
- **Documents.** A held document reads "Will be read when AI is back on" where "Reading…" would be (D-37-15).
- **Edit trip.** One quiet line by the dates when the trip has a window: "AI pauses 3 – 8 Feb for your days in China." When no day of the trip resolves a country, the line by the destinations reads "Add a country so Trippy can pause AI on this trip." This is where dates and destinations are changed, so it is where the lock is checked.
- **The week-before reminder** (the same sheet component as the question). From seven days before a window starts, shown once per window per device: "AI pauses 3 – 8 Feb for your days in China. Import bookings and open Discovery before then." One button, "OK". It replaces the line on the trip screen first drafted here, which the screen has no room for.
- **Account sheet** (reached from Trips Home, F-43-20). Two lines under the name: the state in a sentence with any upcoming window ("AI is on. It pauses 3 – 8 Feb for Shanghai and Tokyo."), and "Pause AI" or the resume button. A trip without a country is named there too.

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

**Status:** COMPLETE 2026-12-24. Deployed the same day (W4).

- **Suite:** 73 files, 1,848 tests passed; the 7 paid live tests are skipped unless asked for.
- **The gate, by hand:** with the gate taken out of one function at a time, `tests/aiRegionLock.test.js` failed each time on that function's own test and on the one-client test; restored, 37 of 37 pass.
- **Production copy** (nightly backup of 2026-12-23): 043 added one `_migrations` row and its columns and changed nothing else; all three users read `on`. The windows of its three China trips and the absence of any for Taiwan, Malaysia and London are right. A person's state costs 7 ms with six trips.
- **Live, on the dev server, with every outgoing request logged:** `qa_second` with a Shanghai trip dated today made no Anthropic request across a co-pilot turn, an import, a Discovery open of a never-generated city, a stop add and a document upload, before and after a server restart. `cchen`'s co-pilot answered while `qa_second` was locked. An unlocked `qa_second` made a request for each of the five jobs, so the log does see them. Deleting the trip led to `paused`; `resume` answered 409 while locked and, once unlocked, read the held document (11 facts).
- **Not tested live:** two people on one trip, and an upload over MCP. Both are covered by the suite.

**What the build settled beyond the text above.** Additive, for W3 to read:
- The status object also carries `lockedUntilDate` (the first date without a lock), and each window `startDate` and `endDate`, so a screen never works a date out from an instant. `upcoming` lists windows per trip; the lock itself merges them across trips.
- A refusal is HTTP 423 with `{ error, code: 'ai_paused', ai }`; a refused resume is 409 with `code: 'ai_locked'`.
- Discovery ends with `{ type: 'done', cached: true, notice: 'ai_paused', ai }` when it has stored places, else `{ type: 'error', code: 'ai_paused', message, ai }`. "Find more places" always gets the second.
- `GET /facts` returns `readsHeld: [{ key, bookingIds }]`, the documents waiting for AI, beside `readsPending`.
- Rule 4 also counts a leg dated outside the trip's own days.
- An import already read before is still served from the store while paused, because it makes no model call.
- A trip with no country anywhere, neither on a day nor on a destination (D-43-12), cannot lock. The status names such trips in `tripsWithoutCountry`.

**Added after W2 (2026-12-24): D-43-11, D-43-12's test for a trip without a country, and D-43-13's "You paused AI." in the refusal message.** The suite passes with four new tests (1,852; one PDF test timed out under four parallel shards and passes alone). The windows of the six production trips are the same with and without the rule. On the dev server, a trip saved with no destination and then given Shanghai locked at once with all five days still country-less; "Tokyo, Shanghai" with no bookings locked for all its dates; removing Shanghai led to `paused`, not `on`; no request left the server.

**Orchestrator:** Opus 5.6 at high effort, because one model call that misses the gate defeats the plan and the per-person attribution of background work is easy to get wrong. One Sonnet 5.6 subagent writes the backend and its tests; the orchestrator itself traces every path in F-43-8 against the finished code. No frontend file changes.

1. Confirm F-43-4 by script against the live policy page and write the list as `UNSUPPORTED_REGIONS` in `aiAccess.js`, with the page's effective date and the D-43 marker beside it.
2. Establish how a leg's departure country is read (`origin_tz`, the flight's origin airport) and record it here as F-43-22 before building rule 4 (D-43-8).
3. Migration 043 (`.js`): the four `users` columns and `booking_attachments.uploaded_by_user_id`; `ai_cleared_at` backfilled to the migration time. Proven on a copy of the production database first.
4. `services/aiAccess.js`: the window derivation of §2.2 as a pure function over trips, days and bookings; `aiStateFor`; `assertAiAllowed`; the stamp; the boot and hourly sweep (an unref'd timer, cleared on shutdown through `shutdown.js`).
5. The gate of §2.4: `getClient(actor)`, `actor` on the five functions, every caller in F-43-8, the uploader recorded by `writeAttachment` (manual and MCP), the held read.
6. The behaviours of §2.4's table and the three routes of §2.5; `code` passed through the error handler for this error.
7. Tests as §6.
8. `docs/ENGINEERING.md` (a short "AI region lock" section, next migration 044) and `docs/DECISIONS.md` (the D-43 section already there gains what the build settles), in the same commit as the code they describe. Each D-43-n marker is stamped in the code it governs.

**Done when:** the backend suite passes; the boundary test fails when the gate is removed from any one of the five functions by hand; and, on the dev server with a second dev user owning a trip in Shanghai dated today, a co-pilot turn, an import, a Discovery open of a never-generated city, a stop add and a document upload by that user produce no line for an Anthropic request in the server log, while the first dev user's co-pilot answers normally.

### W2 — Mockup (no product code)

**Status:** COMPLETE 2026-12-24. The owner approved the mockup on 2026-12-24 and ruled D-43-11 … D-43-14 on seeing it (§2.1). `docs/superpowers/mockups/plan43-ai-pause.html` holds 23 frames: 21 at 375 × 812 and two at 1280 × 800, each beside the same screen as it is today (`plan43-ai-pause-as-built/`). A frame is the captured screen with only the paused piece swapped, so each `<template id="new-…">` in the page is the new markup and names the production element it replaces; W3 builds from those. Checked in headless Chrome at 1480px and 375px: no horizontal overflow, the three fonts loaded in every frame, no text cut that the app does not already cut. Plan and Today, locked against unlocked, differ in 28 pixels each, all inside the co-pilot button. Heights, today against paused: the co-pilot block 61 → 69px, the Discovery tile 44 → 44px, a booking card's conditions row unchanged, the booking sheet's reading block 61 → 48px. **D-43-11 is a backend rule that came after W1; it is built (see W1's status).** Visual choices made here and approved with the frames: the paused mark is two bars inside the bubble of the round button (a disc on the rim read as an unread message, bars alone hid which button it is); a paused line starts with the same two bars, in `--cream-mute`; the one gold in each paused piece is the outline of the button that turns AI on, never a fill; the question and the week-before sheet carry no eyebrow; "Not yet" sits below "I've left, turn AI on" on a phone and to its left on a wide screen; the question's sentence names mainland China, Hong Kong and Macau for any of the three, and any other place is named alone; the week-before headline is "Before you go."; the import headline is "Imports are paused."; Discovery's line takes the place of "Show more", and a city never opened reads "Nothing is stored for Leshan yet." above it with no loading dots; a waiting document is labelled "Waiting" on the card, and in the sheet "The document is saved with your booking." stands under the line. Two states have no frame of their own and follow from the rulings: while locked, the account sheet shows the locked line and no button (D-43-1); while paused after a place, the import sheet and Discovery show the paused line with "I've left" (D-43-4).

**Orchestrator:** Opus 5.6 at high effort, for the design judgement and the wording. One Sonnet 5.6 subagent writes the HTML from §2.6. It touches no file W1 touches, so it may run beside W1.

- `docs/superpowers/mockups/plan43-ai-pause.html`, in the language of `plan42-share-page.html`, linked from `mockups/index.html`.
- Frames at 375px, each beside a screenshot of the same screen as it is today: the question; the co-pilot locked; the co-pilot paused; the round button with its paused mark on Plan; the import sheet; the Discovery notice; a document waiting; Edit trip with the lock line, and with the missing-country line; the week-before sheet; the account sheet on, with an upcoming window, and paused. One desktop frame of the co-pilot and of the question.
- A Plan frame and a Today frame while locked, to show that nothing on them has moved (D-43-10).
- Real wording throughout, in the product's voice; no placeholder text.

**Done when:** the owner has approved the mockup, and anything he changes on seeing it is recorded as a further D-43-n here and in `docs/DECISIONS.md`.

### W3 — The screens (frontend)

**Orchestrator:** Opus 5.6 at high effort, for the design floor. Sonnet A: `services/aiApi.js`, the status provider and hook, the question and week-before sheets, the account lines, the Edit trip line. Sonnet B: the paused states in the co-pilot and its button, import, Discovery and documents. They share no file; the orchestrator wires the provider into the authenticated shell and `TripPage`. Needs W1 merged and W2 approved.

**Status:** COMPLETE 2026-12-24. Deployed the same day (W4).

What was built, beyond the mockup's own markup:

- One status per signed-in person, in `context/AiStatusContext.jsx` (`useAiStatus()`), mounted in `App.jsx` inside the signed-in part only, so login and the shared page make no status call. All wording is in `utils/aiStatusText.js`. An unknown status (first load, offline) counts as "not off": the server is the lock, the screens explain it.
- **The status is read at more moments than the bullet below names.** It is also read after a trip is created, changed or deleted, and when the account sheet opens. Without that, changing a trip's dates or deleting it (D-43-9) showed the old state until the app went to the background.
- **New trip has the same paused block as Import.** Its first step holds the same paste box and Extract button and was missing from §7's list; D-43-10 covers it. "Skip — start from scratch" stays.
- **One additive backend field, `pausedSinceDate`** (`services/aiAccess.js`): the calendar date a pause began when it began with a trip's window, else `null`. `pausedSince` is an instant, and printed on a phone in another zone it named the wrong day in the question.
- When AI comes back, the open screen carries on by itself (`hooks/useWhenAiReturns.js`): held documents show "Reading…" and then their conditions, and an open Discovery loads. A co-pilot message refused while the screen still thought AI was on leaves no row in the thread, and its words go back in the box.

Tests: frontend 974 passed, backend 1,852 passed and 7 skipped, frontend build passes.

**The §5 scenario, run by the orchestrator in a real browser (Chromium through Playwright, dev servers, `qa_second` as A, a throwaway B), all eleven steps passed.** The full run was at 375 × 812; at 1280 × 800 the week-before sheet, the question, the account sheet, Edit trip, the paused co-pilot, Import, Discovery and a held document were each opened and looked at. Plan, Today, Logistics and Map, locked against unlocked with the same data at both widths: every element in the same place with the same size, one added (the two bars inside the co-pilot button); apart from Today's clock turning a minute and the anti-aliasing of one line of text on Plan, the pixels differ only in those bars. The held document read "Reading" 2 seconds after "I've left, turn AI on" and showed its condition by 13 seconds. A tap on the server's outgoing requests held no Anthropic request while A was locked other than B's own.

Not covered by this run: a real phone and the installed PWA (W4), Discovery generation after AI returns (blocked in the tap to protect the Google quota; the request was seen to start), and Google Places, blocked for the same reason.

- Everything in §2.6, as the approved mockup draws it. The status is fetched on sign-in, when the app returns to the foreground, and after any `ai_paused` refusal.

**Done when:** frontend tests and build pass; the acceptance scenario (§5) passes in a real browser at 375px and desktop against W1, by the orchestrator's own hands; and Plan, Today, Logistics and Map measure the same locked as unlocked (no element added, no layout shift).

### W4 — Deploy and owner pass

**Status:** DEPLOYED 2026-12-24 at `94917ae`; the owner's pass is complete (below). Before the push: backend 1,852 passed and 7 skipped (the paid live smoke), frontend 974 passed, build passes. On the server: backup taken and checked, checkout reset once to the rewritten `main`, 043 in `_migrations`, users, trips, bookings, stops and attachments counted the same before and after, no user paused, no error in the startup log, and the public address serves the same bundle as the tested build. The previous version is `311898c`; 043 only adds columns, so that version still runs on the migrated database.

**Orchestrator:** Sonnet 5.6 at medium effort; it is the deploy skill and a click-script.

- Deploy through the `deploy` skill; confirm `043` in `_migrations`.
- The owner's click-script: the account sheet shows AI on and any upcoming window; a throwaway trip dated today in Shanghai locks his AI and nobody else's; moving its dates to end yesterday brings the question; "Not yet" keeps AI off; "I've left" turns it on; the throwaway trip is deleted.
- **Found in W3: a trip's start date cannot be changed in Edit trip**, so "moving its dates to end yesterday" cannot be done by hand. Deleting the locked trip also brings the question (D-43-9) and was checked in W3; use that step in the click-script.

- **The owner's pass, 2026-12-24.** Every step passed on the live app but one he could not try: that the other person on no such trip stays unaffected. The server's records show it: only his own user row changed. The co-pilot answered a message after AI came back on, which the server's records also show.

**Done when:** the owner's pass is recorded here and the plan is closed.

### W5 — The pause line in New trip and Edit trip (D-43-15)

**Status:** COMPLETE 2026-12-24, deployed the same day at `c22a5f8` (no migration; backup taken and checked, counts unchanged, the public address serves the tested bundle). The previous version is `94917ae`.

- `previewLockWindows` (`services/aiAccess.js`, `POST /api/ai/preview`) makes the real save inside a transaction with `createTrip` or `updateTrip`, reads the windows with `deriveLockWindows`, and always rolls back. It stamps nobody, starts no Discovery generation and calls no provider. A test compares every row of every table before and after, and the answer with the status once the same trip is saved.
- A new trip read from documents sends its extracted bookings too (`pendingBookings`), since they are saved just after the trip and can narrow the dates.
- `useAiPausePreview` asks 300 ms after the form settles, never for a half-typed year, and the newest answer wins. Until it answers, or if it fails, Edit trip shows the saved trip's dates and New trip shows nothing.
- A new trip to Shanghai and Tokyo shows its whole length. That is what the lock does (D-43-11 and Plan 9 D4: days start in the first destination) until bookings show which days are in Japan.
- Checked in a real browser at 375 × 812 and 1280 × 900: a new trip with Tokyo, both, then Shanghai; the trip created; its end moved both ways and saved; Shanghai removed. The line matched the saved lock each time, and no model or place lookup was made. Backend 1,869 passed and 7 skipped, frontend 980 passed, build passes.

---

## 5. Acceptance scenario

A dev user **A** owns "Shanghai and Tokyo", Shanghai hotel 3 – 8 Feb, Tokyo hotel 8 – 12 Feb. User **B** is on no trip of A's. The server clock is moved by changing the trip's dates around today.

1. Before the window: Edit trip and A's account sheet read "AI pauses 3 – 8 Feb". Within seven days of it the week-before sheet opens once and not again. The co-pilot answers.
2. Inside the window: Plan, Today, Logistics and Map look as they did, but for the paused mark on the co-pilot button. A's co-pilot shows the locked line and no button, on this trip **and on another trip A owns**. Import shows the same line. No request to resume is offered anywhere; `POST /api/ai/resume` answers 409.
3. Inside the window: A adds a stop. It is saved with a photo. A uploads a booking document. It is saved and reads "Will be read when AI is back on".
4. Inside the window: B's co-pilot answers on B's own trip.
5. A is added as a collaborator to B's Taiwan trip: B's co-pilot still answers there; A's does not.
6. The day after the window: A opens Trippy and is asked "Have you left China?". "Not yet" closes it; the co-pilot shows the paused line with the button; reopening the app the same day does not ask again.
7. A taps "I've left, turn AI on": the co-pilot answers, and the held document is read within a minute.
8. Inside a window, A's trip is deleted: A is `paused` and asked, not `on` (D-43-9).
9. A pauses by hand from the account sheet: the co-pilot shows the paused line; the button brings it back.
10. A trip with no country anywhere: Edit trip asks for a country, and the account sheet names the trip.
11. Through all of it, the server log holds no Anthropic request made for A while A was not `on`.

## 6. Test strategy

- **The boundary.** A new `backend/tests/aiRegionLock.test.js`, on the pattern of `mcpCostBoundary.test.js`: with a locked user, drive each job of F-43-8 through its real route or service with the SDK recorded, and assert zero requests. `getClient` with no actor throws. The same drive with an `on` user reaches the SDK, so the test cannot pass by breaking the feature.
- **Windows.** Pure-function tests: the Shanghai-then-Tokyo trip gives 3 – 8 Feb on Shanghai's clock; a China-only trip locks through its last day; the leaving day; an uncertain neighbour; a Russia day with no zone takes the widest span; a layover in Hong Kong locks its date on Hong Kong's clock; two trips whose windows touch merge; a trip with no country gives no window and is named.
- **People.** Owner and collaborator are both locked by the trip; a third user is not; a locked person is locked on a trip that has no unsupported day.
- **State.** `on` → `locked` → `paused` → `on`; resume refused while locked; the stamp on a seen lock survives the trip's deletion; a hand pause and its undo; existing users are `on` straight after the migration though past China trips exist.
- **Held work.** A document uploaded by a locked user is not read and spends no budget; it is read after resume; the boot pass skips it while held; a row with no uploader is read as the trip owner.
- **Each job's paused behaviour**, as §2.4's table, including that a stop add succeeds.
- **Migration.** Ordered application on a copy of the production database; row counts unchanged.
- **Frontend.** The question shows once per day, never while locked, and treats close as "not yet"; the week-before sheet shows once per window; each screen's locked and paused states; the day-1 Discovery request is not sent when not `on`.
- **Browser.** The acceptance scenario at 375px and desktop. Green tests are not the proof.

## 7. Affected files (expected)

- New: `backend/src/services/aiAccess.js`, `backend/src/routes/ai.js`, `backend/src/db/migrations/043_ai_region_lock.js`, `backend/tests/aiRegionLock.test.js`
- `backend/src/services/claude.js`, `importer.js`, `stops.js`, `itineraryOps.js`, `bookings.js`, `attachments.js`, `mcp/uploads.js`, `documentFacts.js`, `discoveryGeneration.js`, `discoveryPrewarm.js`, `copilotGrounding.js`, `trips.js`
- `backend/src/routes/copilot.js`, `discovery.js`, `imports.js`; `backend/src/index.js`, `shutdown.js`, `middleware/errorHandler.js`
- New: `frontend/src/services/aiApi.js`, `frontend/src/hooks/useAiStatus.js`, `frontend/src/components/ai/*`
- `frontend/src/components/copilot/CopilotPanel.jsx`, `components/import/CaptureFlow.jsx`, `components/discovery/DiscoveryPanel.jsx`, `components/logistics/BookingConditions.jsx`, `CardConditions.jsx`, `components/copilot/CopilotFab.jsx`, `components/trips/EditTripModal.jsx`, `components/common/UserAccountButton.jsx`, `pages/TripPage.jsx`, `App.jsx`
- `docs/superpowers/mockups/plan43-ai-pause.html`, `docs/superpowers/mockups/index.html`
- `docs/ENGINEERING.md`, `docs/DECISIONS.md`
