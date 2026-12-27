# Implementation Plan 44 — Saved Places (Phase 1: Save)

**Status:** **WRITTEN 2026-12-28. W0 (the mockup) is COMPLETE and approved by the owner as drawn on 2026-12-28. W1 (the backend) and W2 (the screens) are COMPLETE and were DEPLOYED 2026-12-28 with migration 044 (W3). The owner's production pass is the one thing open. The one owner question, Q-44-1, was ruled the same day (D-44-12, §3). Nothing is open.**

**Origin.** The brief `docs/superpowers/reviews/2026-12-27-trippy-saved-places-brief.md` (read its section 10 first) and the owner's rulings of 2026-12-28, D-44-1 to D-44-12 in `docs/DECISIONS.md`. The owner's direction for the screens: "if I have saved places for the city/destination, there should be a way or design to prompt that… by bringing it to them, or they might just end up with a bunch of saves in different cities."

**Scope in one sentence:** a traveller keeps a Discovery place for later with one tap, everyone on the trip sees what is saved and by whom, the saved places for a city are listed in Discovery's first tab, and Plan shows them again on the days spent in that city.

**Not in scope.**
- "Shape my days" (Phase 2) and the account-wide list of saves (Phase 3). §8 says what this phase leaves ready for them.
- Saving a place that is not a Discovery card (a search result, a pasted name). The storage has a `source` column for it; nothing writes any other value yet.
- Private saves, a share control, and the "you both saved this" match rule (D-44-1: do not re-propose).
- Saves in the co-pilot's context, in MCP `get_trip`, in `/detail` or on the public share page. Open saves make the first two allowed (brief §10), but neither is needed to save, and both carry a cost (the co-pilot's cached trip block, the MCP contract). They belong to Phase 2.
- A new bottom tab, a badge, a notification (D-44-2, D-44-3).
- Any model call. Nothing in this plan calls Anthropic, so everything works while AI is paused (Plan 43).

---

## Bottom line, in plain language

**What changes.** Take the invented trip in the mockup: Kyoto and Osaka, 12 – 17 April, Alex and Sam.

| Where | Today | After this plan |
|---|---|---|
| A Discovery card | "Add to day" needs a day now, or the place is forgotten | A mark at the top right keeps it. Filled gold is your save, a gold outline is Sam's, faint is nobody's |
| Discovery's tabs | Essentials, Food, … | **Saved** comes first: what anyone on the trip saved for the city on screen, waiting places first, places already in the plan second |
| Plan, a Kyoto day with stops | Nothing about saves | One line under the date: "4 saved for Kyoto · not planned yet". It opens the Saved tab |
| Plan, a Kyoto day with nothing planned | An empty page | Up to three saved places where the stops would be, each with an Add that puts it on that day |

- **The count is of places saved and not yet in the plan.** It falls as places are added and the line is gone at zero. Nobody has to dismiss anything.
- **A save belongs to a person and a city, not to a trip.** A second trip to Kyoto shows the same saves with nothing copied.
- **A save outlives the catalogue.** If the place is later dropped from the city's list, reported as closed, or the whole city is regenerated, the save still shows and can still be added to a day.

**Cost.** One migration (044) with one new table. One new backend module and route file. One new hook on the trip page, which adds one small request when a trip opens (a database read, no provider call). The Discovery card gains one control; Plan gains one line or one block per day. No new dependency, no new provider, no model call.

**What it cannot do.** It does not notice a place saved under one city and visited under another unless the place is added to a day. It does not tell anyone that a save was added or removed. It does not order or group the saves; that is Phase 2.

---

## 1. Validated facts (do not re-derive)

Read from the code at `203b46e` on 2026-12-28. Line numbers are for orientation; confirm before relying on them.

**The catalogue a save is taken from**
- **F-44-1.** `discovery_destinations` is unique on `(city_key, country_code)` and `discovery_places` on `(destination_id, normalized_name)` (`backend/src/db/migrations/016_discovery_catalogue.js`, `idx_discovery_places_name`). Together they are the catalogue's own identity for a place: city key, country, normalised name.
- **F-44-2.** A new place is inserted with `provenance 'pending'` and `status 'active'` (`insertPlaces`, `db/discoveryCatalogue.js:114`). Its coordinates reach the client only once `provenance` is `'verified'` (`serializePlaceRow`, `routes/discovery.js:35`). Verification runs later and is budgeted, so a place can be saved minutes or days before it has a map position.
- **F-44-3.** A row stops being usable in three ways: `enforceCategoryCap` sets `status = 'archived'` past 45 per category (`db/discoveryCatalogue.js:268`); a report sets `status = 'suppressed'` for everyone (`POST /api/discovery/places/:placeId/report`, `routes/discovery.js:574`); migrations 020, 021 and 024 deleted places, and 021 and 024 deleted whole destination rows, whose places cascade.
- **F-44-4.** `normalized_name` is written by `normalizeName` (`services/claude.js:741`, mirrored in `frontend/src/utils/placeNames.js`). It is forward-only: stored values were never backfilled when the function changed, so a stored value is copied as it is and never recomputed.
- **F-44-5.** The client tells Discovery a city by label and, when it has one, a two-letter country (`POST /api/trips/:tripId/discover`, `routes/discovery.js:98`). It never holds a destination id or a city key from the server. A manual search in the panel carries no country (`DiscoveryPanel.jsx:320`). Both sides fold a label with `canonicalGeoKey` (`backend/src/utils/geoIdentity.js`, `frontend/src/utils/geoIdentity.js`).

**How a card becomes a stop today**
- **F-44-6.** "Add to day" builds an ordinary stop from the card's fields in `handleAddToDay` (`DiscoveryPanel.jsx:528`) and sends it through `createStop`. It has two shapes: a verified place with coordinates is sent pinned, any other is sent by name for the server to resolve. It never calls `lookupGroundedPlace`.
- **F-44-7.** A card reads "In trip · Day N" when a stop with the same normalised title sits on a day **whose city is the card's city** (`SuggestionCard.jsx:92`). Days of other cities are not looked at, and a stop sent to the client carries no city of its own (`mapStop`, `services/stops.js`). No decision marker governed this rule. D-44-12 changes it.
- **F-44-8.** At 375px the card's four actions use 287 of 305px (87 + 76 + 44 + 56, three 8px gaps), measured in the mockup frames, which have no scrollbar. Below 720px a half-width card cannot hold the four on one line (`frontend/src/index.css`, the 720px comment). From 1024px the grid has three columns of a fixed 236px row.

**Where the pieces live**
- **F-44-9.** `TripPage.jsx` owns Discovery's state through `useDiscovery` and hands it to the tabs as one namespaced object, `discovery`, in the outlet context (`:61`, `:220`). `PlanTab.jsx` renders `DiscoveryPanel` (`:161`) and has no way to say which tab it opens on. The panel builds its tabs in `buildTabs` (`DiscoveryPanel.jsx:50`) and holds the category labels in `CATEGORY_LABELS` (`:30`).
- **F-44-10.** A day's city on the client is `day.resolvedCity ?? day.city`, and its country `day.resolvedCountry` (set in `services/trips.js:1268`). A trip's cities are its stored scopes followed by the day-resolved pairs not already covered (`listTripScopes`, `deriveTripDestinationPairsFromDays`, `mergeDestinationsWithScopes`, `services/trips.js:614–804`).
- **F-44-11.** The people on a trip are its owner and the rows of `trip_collaborators` (`listCollaborators`, `services/collaboration.js:38`). A person's shown name is `users.display_name`. Users can be deleted (`services/auth.js:85`); trips can be deleted (`services/trips.js:1419`).
- **F-44-12.** The public share is built by `pick` from `PUBLIC_SHARE_FIELDS`; MCP `get_trip`, `/detail` and the co-pilot's trip block all start from `getTripDetail`. Anything that never enters `getTripDetail` reaches none of them.
- **F-44-13.** The service worker caches five kinds of GET (`frontend/vite.config.js`): trip detail, the share, facts, map config, and files. `/facts` is the model for a private per-trip read (`NetworkFirst`, cache `trippy-trip-facts`).
- **F-44-14.** In the Discovery panel a failure has no visible home but the panel itself: the panel is full-screen over the page banner. `SuggestionCard` logs a failed add to the console (`:116`). The panel has one notice line, `.discovery-register-notice` (`DiscoveryPanel.jsx:238`, `:711`).
- **F-44-15.** The next migration is **044**. User ids are 32-character hex text; catalogue ids are integers. Foreign keys are on.

---

## 2. Design

### 2.1 Rulings already made (owner, 2026-12-28)

| Id | Ruling |
|---|---|
| D-44-1 | A save is open to everyone on the trip, with the saver's name. No private saves, no share control, no match rule |
| D-44-2 | The Saved list is the first tab in Discovery, for the city on screen |
| D-44-3 | Trippy brings saves back to the traveller where days are planned; the prompt counts what is not yet in the plan and goes away by itself |
| D-44-4 | "Shape my days" is unavailable while AI is paused (Phase 2) |
| D-44-5 | The README's "route optimiser" line is reworded in the release that ships Shape (Phase 2) |
| D-44-6 | The mark sits in the card heading, not in the action row |
| D-44-7 | The mark has three looks: yours, a trip-mate's, nobody's |
| D-44-8 | On the Saved tab the card's third line is the category and who saved it; the ✦ tip stays in Details |
| D-44-9 | An empty day shows up to three saved places with a one-tap Add to that day |
| D-44-10 | A day with stops shows one line under its date |
| D-44-11 | Inside a trip, the Saved tab for any city on screen lists what the trip's people saved for it, whether or not a day is set to that city |
| D-44-12 | A place is in the trip when a stop of the same name is on any day of the trip, not only on days of the place's own city |

The mockup `docs/superpowers/mockups/plan44-saved-places.html` is the reference for every screen. Its `new-css` block holds the rules to add to `frontend/src/index.css`, and each frame id is named in §2.7.

### 2.2 What a save is

One row per person, city and place in a new table `saved_places`:

| Column | What it holds |
|---|---|
| `id` | hex text, like every other app id |
| `user_id` | the saver; `REFERENCES users(id) ON DELETE CASCADE` |
| `city_key`, `country_code`, `city_name` | the city **by value**, copied from the place's `discovery_destinations` row. Never a link to that table (F-44-3) |
| `normalized_name` | copied from the catalogue row as stored (F-44-4) |
| `name`, `local_name`, `aliases_json`, `category`, `description`, `why_go`, `estimated_duration`, `opening_hours`, `provider_place_id`, `lat`, `lng`, `provenance`, `photo_query`, `scene_type` | the save's own copy of the place: everything "Add to day" sends (F-44-6) and everything the card shows |
| `source` | `'discovery'`. The room for a later save that is not a card |
| `unlisted_at` | set when the place is seen to have been reported (§2.4) |
| `copied_at`, `created_at` | when the copy was last brought up to date; when the save was made |

- **Unique on `(user_id, city_key, country_code, normalized_name)`.** This is the catalogue's own identity for a place (F-44-1) with the person added. `provider_place_id` is copied as data and is not part of the identity: keying by it "when verified" would change a place's identity on the day it is verified.
- **No link to the catalogue row is stored.** The brief asked for an optional one. The natural key above finds the same row, and it still finds the place after a destination is deleted and generated again with new ids, which an id cannot. It also puts no foreign key on a table that migrations delete from.
- **Nothing about a trip is stored.** A trip's list is worked out from who is on the trip (§2.3). A person leaving a trip, or a trip being deleted, changes no row.

### 2.3 Which saves a trip shows

`listSavedPlaces(tripId, viewerId, { city, countryCode })` in `services/savedPlaces.js` is the whole rule.

- **People:** the trip's owner and collaborators at the moment of the read (F-44-11).
- **Cities, with no `city` given:** the trip's cities as F-44-10 lists them. This is what Plan needs when a trip opens.
- **Cities, with `city` given:** that city alone, whatever it is (D-44-11). This is what the Saved tab asks for when the panel shows a city the trip's own list does not hold.
- **Matching a city:** `canonicalGeoKey` of the label equals `city_key`. When the asking side has a country it must equal `country_code`; when it has none (a manual search, a day with no resolved country), the key alone decides. Accepted limit: in that one case two cities of the same name are listed together.
- **One entry per place.** Saves of the same `(city_key, country_code, normalized_name)` by several people become one entry with every saver on it, ordered by when they saved.
- **Order:** most savers first, then the most recently saved. The Saved tab and the empty-day block both use it, so the three places Plan shows are the first three of the tab.

### 2.4 A save follows its catalogue row while there is one

At read time each entry is joined to the catalogue by city key, country and normalised name.

| The catalogue row is | The entry shows | And the read also |
|---|---|---|
| `active` | the row's own fields, so a pin that arrived after the save is there | writes those fields into each saver's copy when they differ, and stamps `copied_at` |
| `suppressed` (reported) | the copy, with `listed: false` | stamps `unlisted_at` on each saver's copy, so the warning outlives the row |
| `archived`, or gone | the copy, with nothing said. Falling off the end of a long list is not a fault in the place | nothing |

- An entry with `unlisted_at` set shows `listed: false` whatever the catalogue holds later.
- **The copy is brought up to date on read, in the same transaction as the read.** The alternative was to update copies wherever a row's status changes. That is three writers today (the cap, the report, the verifier) and any migration tomorrow; one of them forgetting would leave copies stale with no failing test. One place cannot be forgotten. The cost is that a copy is only as fresh as the last time anyone opened a list holding it. The worst case is a place verified and then archived with no read in between: it is added to a day by name and resolved like any unpinned card.
- Coordinates are served only when `provenance` is `'verified'`, by the same rule as the catalogue (F-44-2).

### 2.5 The API

A new `backend/src/routes/savedPlaces.js`, mounted at `/api/trips` behind `requireAuth` and `requireTripAccess`. The trip is the access check and the list's scope; nothing about it is stored.

| Request | Does |
|---|---|
| `GET /api/trips/:tripId/saved-places` | the trip's cities (§2.3) |
| `GET /api/trips/:tripId/saved-places?city=<label>&countryCode=<CC>` | one city; `countryCode` optional, two uppercase letters when given |
| `POST /api/trips/:tripId/saved-places` with `{ placeId }` | saves that catalogue place for the signed-in person. The row must be `active`, else 409. Saving a place already saved answers with the existing save, not an error |
| `DELETE /api/trips/:tripId/saved-places/:savedId` | removes the signed-in person's own save. Anyone else's, or an unknown id, is 404 |

Every response is `{ places: [entry] }`, or the one entry for a write:

```
{ key, cityKey, countryCode, cityName, listed,
  place: { id, name, localName, aliases, category, description, whyGo, estimatedDuration,
           openingHours, placeRef, lat, lng, provenance, photoQuery, sceneType },
  savedBy: [{ userId, displayName, isYou, savedId, savedAt }] }
```

- `place` uses the catalogue's own wire names (`serializePlaceRow`), so the card and the shared stop builder read a saved place and a Discovery place the same way. `place.id` is the catalogue row's id while that row is active, else `null`; the report flag needs it.
- `savedId` is present only on the viewer's own saver entry.
- No route takes a user id. A save is always made and removed as `req.user`.

### 2.6 "In trip"

One function decides whether a place is in the plan, for the Discovery card, the two groups of the Saved tab and Plan's count. It is moved out of `SuggestionCard.jsx` into `frontend/src/utils/placeInTrip.js` so the three cannot drift. **It matches a stop of the same normalised title on any day of the trip (D-44-12).** This also changes today's Discovery cards: a place added to a day of another city now reads "In trip" with that day.

### 2.7 The screens

Frame ids are those of the mockup.

**The mark** (`f-browse`, `f-detail`, `f-wide-detail`; D-44-6, D-44-7)
- One button, 44 by 44px, last in `.discovery-card-heading`, with the lucide `Bookmark` glyph at 17px. `aria-pressed` is true for the viewer's own save, and its label says what a tap does ("Save for this trip", "Saved by Sam. Save it too", "Saved by you. Remove").
- A tap changes the mark at once and sends the request. On failure the mark goes back and the panel's notice line says so in `friendlyError`'s words. The panel owns that failure; it never also reaches the page banner (the Plan 21 contract, F-44-14).
- Details gains one last line, "Saved by You and Sam", when anyone has saved the place. From 1024px the Details panel also carries the mark beside its close button.
- The mark is on every catalogue card, the "Surprise me" pick included. It is not on the "On the map" search rows, which are not catalogue places.

**The Saved tab** (`f-saved`, `f-saved-end`, `f-saved-add`, `f-saved-empty`, `f-saved-unlisted`, `f-wide-saved`; D-44-2, D-44-8, D-44-11)
- Always the first tab, with the glyph and the number of places saved for the city, and no number at zero. The Discover button opens on Essentials as today. Plan's line and "See all" open on Saved.
- Two groups, each a labelled grid: "Not planned yet" and "In your plan". They are two grids, not one, because a label inside the wide-screen grid would take a 236px row.
- The card is the Discovery card with its third line swapped for the category and the savers ("Food · saved by You and Sam"). Names read "You", "Sam", "You and Sam", "You and 2 others".
- **Nothing moves while it is looked at.** A card that is unsaved, or added to a day, stays where it is until the tab is opened again.
- A place with `listed: false` reads "No longer listed · check before you go", has no report flag, and can still be added.
- When the panel shows a city the trip's list does not hold, the tab asks for that city (§2.5).

**Plan** (`f-plan-day`, `f-plan-empty`, `f-wide-plan`; D-44-3, D-44-9, D-44-10)
- For each day, the saves for that day's city (F-44-10) that are not in the plan are counted.
- A day whose Plan timeline has rows shows one line under the date, "4 saved for Kyoto · not planned yet →". It opens Discovery on the Saved tab.
- A day whose timeline has no rows shows the block where the rows would be: the count, one sentence, the first three places each with "+ Add", and "See all 4 saved →". Add creates the stop on that day through the same builder as "Add to day" (below) and `stopActions`, so a failure goes to the page banner like any other stop.
- At zero, neither is drawn. Neither is a stop: no drag, no tools, nothing in the fingerprint.

**One builder for a stop made from a place.** `handleAddToDay`'s payload (F-44-6) moves to `frontend/src/utils/stopFromPlace.js`. The Discovery card, the Saved card and Plan's Add all call it, so the three cannot send different fields.

**State.** A new `useSavedPlaces(tripId)` in `TripPage.jsx`, handed to the tabs as one namespaced object, `saved`, beside `discovery` (F-44-9). It loads the trip's cities when the trip opens and again whenever the trip's days change, holds extra cities the panel asks for, and exposes `save` and `unsave`. Its functions rethrow; it holds no latched error.

**Offline.** The list is cached like `/facts` (F-44-13), so Plan's line and the Saved tab still read on a flight. A tap on the mark needs the network and fails as above.

### 2.8 What saves never reach

Saves live outside `getTripDetail` (F-44-12), so by construction they are not in the public share, MCP `get_trip`, `/detail`, the co-pilot's trip block or any fingerprint. `tests/sharePrivacy.test.js` gains a seeded save as one more private marker.

---

## 3. Owner question (ruled)

### Q-44-1 — When does a place count as "in the trip"?

**Plain language.** Trippy decides whether a place is already in your plan by looking for a stop of the same name. Today it only looks at days labelled with the place's own city.

**Example.** On a Kyoto trip you save a Nara place and add it to Day 3. Day 3 is a Kyoto day, because that is where you sleep. Trippy looks for the stop on Nara days, finds none, and the card goes back to "Add to day". With saves, the Saved tab would also keep it under "Not planned yet". The same happens with Dujiangyan from Chengdu.

**Why it is like this.** The check was written to look only at days of the card's city, most likely so that two different places with the same name in two cities of one trip are not confused. Nobody ruled that a day-trip place should not count; the code carries no decision marker (F-44-7). It is a gap in today's Discovery cards, and saves make it visible.

**Options.**
- **A. Any day of the trip.** A stop of that name on any day counts. The Discovery card and the Saved card both read "In trip · Day 3". Cost: if a trip has two different places with the same name in two cities and one is added, both read as added.
- **B. Keep today's rule.** Nothing changes in Discovery. A place added to a day of another city reads as not planned on the card, in the Saved tab and in Plan's count.

**Recommended: A.** The app already lets you add a place from one city to a day of another, so it should then say the place is added. The same-name case is rare and its cost is a wrong "In trip" label, not lost data.

**Ruled 2026-12-28: A (D-44-12).** The owner's words on first reading: "if it's added in the Plan but not counted, why?"

---

## 4. Waves

### W0 — Mockup (no product code)

**Status:** COMPLETE 2026-12-28. The owner approved `docs/superpowers/mockups/plan44-saved-places.html` as drawn the same day (D-44-6 to D-44-10) and ruled D-44-11 while this plan was written. Fifteen frames: twelve at 375px and three at 1280px, each the real screen captured from an invented trip with only the new pieces drawn on. Checked in Chromium: no page errors, no sideways scroll, every new control at least 44px tall. Not checked on a phone.

**Orchestrator:** done in the planning session (Fable 5.2).

### W1 — The store and its API (backend)

**Status:** COMPLETE 2026-12-28, not pushed and not deployed (W3).
- **Verified.** The backend suite passes (1,893 passed, 7 skipped). Migration 044 was applied to a copy of the production backup of 2026-12-27: it was the only one applied, the 29 existing tables beside `_migrations` kept their row counts and contents, integrity and foreign-key checks were clean, and a second run applied nothing. On a running server with invented users, two people on a trip saw each other's saves with both names, a third person got 404 on all three requests, and a save kept its fields after its catalogue row was archived, then reported, then its destination deleted. All of that ran with AI paused.
- **Not verified.** Nothing in a browser: there is no screen until W2.
- **Added to the file list of §7.** `backend/src/services/discoveryPlaceWire.js` holds the wire shape Discovery and saves share, so `routes/discovery.js` now reads it from there with the same output. `mergeDestinationPairs` in `services/trips.js` is exported, because it alone keeps each city with its own country.
- **For W2.** A `POST` answers 201 for a new save and 200 for one already there; `DELETE` answers with the entry without the viewer, whose `savedBy` may be empty. Leave `countryCode` out when there is none: an empty value is a 400. What else the build settled is in `docs/DECISIONS.md`.

**Orchestrator:** Opus 5.6 at high effort, because the list rule decides who sees whose saves and has to be traced by hand against §2.3, and the copy-on-read rule writes inside a read. One Sonnet 5.6 subagent writes the backend and its tests. No frontend file changes.

1. Migration `044_saved_places.sql`: the table of §2.2, its unique index and an index on `(city_key, country_code)`. Prove ordered application on a copy of the production database first; every existing table's row count is unchanged.
2. `backend/src/db/savedPlaces.js` (queries) and `backend/src/services/savedPlaces.js`: save from a catalogue row, unsave, and `listSavedPlaces` with the rules of §2.3 and §2.4. The trip's cities come from the functions F-44-10 names, not from a second derivation.
3. `backend/src/routes/savedPlaces.js` as §2.5, mounted in `index.js` beside the Discovery routes.
4. Tests as §6.
5. `docs/ENGINEERING.md`: a short "Saved places" paragraph under Discovery, and the next migration becomes 045. `docs/DECISIONS.md`: what the build settles. `docs/map/map.json`: each new file on its stop. Each D-44-n marker is stamped in the code it governs. All in the commit of the code they describe.

**Done when:** the backend suite passes; the migration is proven on a production copy; and on the dev server with two dev users on one trip, a save made by one is in the other's list with both names, a third user who is not on the trip gets 404 for the same request, and after the catalogue row is archived, then suppressed, then its destination deleted by hand, the save is still listed with its fields each time.

### W2 — The screens (frontend)

**Status:** COMPLETE 2026-12-28, not pushed and not deployed (W3).
- **Verified.** The frontend suite passes (1,089 tests in 100 files) and the production build passes. The acceptance scenario of §5 was run in Chromium by script, with invented users on an invented trip, four times: at 375px and at 1280px, each with AI on and with AI paused by hand (step 13). Every check passed (71 at 375px, 73 at 1280px, where the Details header also carries the mark). The runs also covered the empty state, a failed save, Surprise, a place of one city added to a day of another (D-44-12), no sideways scroll, 44px targets and a clean console. The twelve mockup frames of the chosen design were compared side by side with the same screens.
- **The offline rule was proven on the production build** in Chromium with its service worker running: the list was in `trippy-saved-places` after a save, and Plan still showed the saved place after a reload with the network off.
- **Not verified.** A real phone, iOS Safari, a screen reader, and production data. In step 1, "closing and reopening the app" was checked as a second signed-in browser.
- **Differences from the mockup.** The group label stands above the cards even when there is one group; the frame for an unlisted place drew none. The mark is the icon set's own bookmark, whose corners are slightly rounder than the drawn one. The wording for a single waiting place, and the line for a failed save, were not drawn.
- **Added to the file list of §7.** In `components/discovery/`: `SaveMark.jsx`, `SavedPlaces.jsx`, `suggestionDetailKey.js`, and `SuggestionGrid.jsx`, which moved out of `DiscoveryPanel.jsx` because the Saved tab draws the same grid. `utils/discoveryCategories.js` holds the category names Discovery and Plan share.
- **Also fixed.** Plan said "Saving order..." while a place was being added to an empty day, which has no order. It now says it only on a day with stops.
- What else the build settled is in `docs/DECISIONS.md`.

**Orchestrator:** Opus 5.6 at high effort, for the design floor and for the browser pass. The orchestrator itself moves the mockup's `new-css` block into `frontend/src/index.css` first, since both subagents read it and neither should write it. Sonnet A then does step 1 alone, because step 2 and step 3 both build on it. After that Sonnet A does step 2 and Sonnet B does step 3 at the same time: A touches only `components/discovery/`, B only `pages/PlanTab.jsx` and `components/timeline/`.

1. **Foundation.** `services/savedPlacesApi.js`; `hooks/useSavedPlaces.js` in `TripPage.jsx` and the outlet context (§2.7); `utils/placeInTrip.js` (moved out of `SuggestionCard.jsx`, matching any day, D-44-12); `utils/stopFromPlace.js` (moved out of `DiscoveryPanel.jsx`); `utils/savedPlaces.js` for the city match, the not-planned count and the savers' names; the service-worker rule for the list. Unit tests for each. `SuggestionCard` and `DiscoveryPanel` use the two moved functions. What they send does not change; what the card shows changes only as D-44-12 says, and the card's test for a stop on a day of another city is rewritten to expect "In trip".
2. **Discovery.** The mark on the card and in the wide-screen Details header; the "Saved by" line in Details; the Saved tab, its two groups, its empty state and the unlisted card; an `initialTab` prop on `DiscoveryPanel`; the notice line for a failed save.
3. **Plan.** `components/timeline/PlanSavedLine.jsx` under the date and `PlanSavedBlock.jsx` on an empty day; `PlanTab` opens Discovery on Saved from both.
4. **Browser pass** by the orchestrator at 375px and at desktop width, on an invented trip with two dev users: the acceptance scenario of §5. Subagent reports and green tests do not count.
5. `docs/ENGINEERING.md` (the Discovery and Plan paragraphs gain the mark, the tab and the Plan line), `docs/map/map.json`, markers in the code.

**Done when:** frontend tests and build pass; the acceptance scenario passes in a real browser at both widths; and each new piece is compared against its mockup frame.

### W3 — Deploy and owner pass

**Status:** DEPLOYED 2026-12-28. The owner's production pass is open; the plan closes when it passes.
- **Deployed.** `main` at the commit "fix(discovery): show a failed add in the panel; keep generic-only names", which carries W1, W2 and two small Discovery fixes found during W2 (a failed "Add to day" is now told in the panel; a name made only of generic words such as "Old Town" keeps them). The rollback point is the commit before Plan 44, "feat(design): real ticket cuts, one lit card edge, carved form fields, a clear pin mover".
- **Checked on the server.** A fresh backup was taken first and logged OK. `044_saved_places.sql` is the newest row of `_migrations`; `saved_places` exists and is empty; the integrity check is `ok`; the startup log shows the migration and no error; the health check answers; the saved-places address answers 401 without a session; the public address answers 200.
- **Checked before the deploy, on the final code.** Backend 1,919 tests and frontend 1,113 tests, none failing; the production build; the map check; a secrets scan of the commits.
- **Not verified.** Anything on a real phone or with real trip data: that is the owner's pass.
- **Left open on purpose.** A day whose city and country come from different sources may not show Plan's reminder (`frontend/src/utils/savedPlaces.js`, `savesWaitingForDay`); not reproduced, and it needs a ruling on which country to trust. "The Old Town" and "The City Centre" still count as one name, because both reduce to "the".

**Orchestrator:** Sonnet 5.6 at medium effort; it is the deploy skill and a click-script.

1. Deploy through the `deploy` skill: backup, migration 044 applied in production and read back from `_migrations`, health check.
2. Hand the owner a click-script for production, starting with a full app restart (an open PWA keeps the old bundle). It follows §5 with the owner's own trip and one collaborator.
3. Close the plan: status line, `docs/DECISIONS.md`, the README unchanged (D-44-5 belongs to Phase 2).

---

## 5. Acceptance scenario

Dev users **A** and **B** are both on "Kyoto and Osaka" (invented, six days, four in Kyoto). User **C** is on no trip of theirs.

1. A opens Discovery on a Kyoto day and taps the mark on two places. Each fills gold at once. Closing and reopening the app, and signing in on a second browser, shows the same two.
2. B opens the same tab: A's two places carry a gold outline. B taps one; it fills. A reloads and reads "saved by You and B's name" on the Saved tab.
3. The Saved tab is first, counts the places, and lists them under "Not planned yet". Its third line names the category and the savers.
4. A opens a Kyoto day with stops: one line under the date gives the count. Tapping it opens Discovery on Saved.
5. A opens a Kyoto day with nothing planned: the first places of the Saved tab stand there. "+ Add" on one creates the stop on that day, the block gives way to the timeline and the line, and the count is one lower. On an Osaka day none of this shows.
6. Back on the Saved tab the added place is under "In your plan" with its day, and reads "✓ Added".
7. A adds the last waiting place. The line is gone from every Kyoto day.
8. A removes a save A made; the mark empties and the card stays until the tab is reopened. A cannot remove B's save: the place keeps B's outline.
9. A reports a saved place as closed. It leaves Essentials for everyone and stays on the Saved tab, reading "No longer listed · check before you go", and can still be added.
10. A searches another city in the panel, saves a place there, and B sees it on that city's Saved tab (D-44-11).
11. A creates a second trip to Kyoto: the same saves are on its Saved tab and in its Plan.
12. C requests the trip's saved places and is refused. The public share page of the trip shows no saved place and no saver's name.
13. With A's AI paused by hand, every step above still works.
14. With the trip deleted, A's saves are still on the second Kyoto trip.

## 6. Test strategy

- **The store.** Save is idempotent per person and place; two people saving one place give one entry with two savers; unsave removes only the viewer's own; deleting a user removes their saves and no one else's; deleting a trip removes none.
- **Who sees what.** Owner and collaborator each see the other's saves; a removed collaborator's saves leave the trip's list and stay their own; a user off the trip is refused on every route; no route accepts a user id.
- **Cities.** The trip's cities come from scopes and from day geography; a city reached only through a hotel booking counts; `?city=` returns a city the trip does not hold; a country, when given, separates two cities of one name; no country matches on the key.
- **Following the catalogue.** A pin verified after the save is served and written into the copy; an archived row serves the copy with `listed: true`; a suppressed row serves the copy with `listed: false` and stays so after the row is deleted; a destination deleted and generated again is followed again by name.
- **Boundaries.** `tests/sharePrivacy.test.js` seeds a save as a private marker. A new assertion in the MCP suite that `get_trip` holds no save. The whole feature runs under `tests/setup/noNetwork.js`, which is the proof that it calls no provider.
- **Migration.** Ordered application on a copy of the production database; row counts unchanged.
- **Frontend.** `placeInTrip`: a stop on a day of the place's city, a stop on a day of another city (D-44-12), a different name, and the same name written with other punctuation; `stopFromPlace` gives byte-for-byte what `handleAddToDay` sent before the move, for a verified and an unverified place; the savers' names; the mark's three looks and its labels; a failed save puts the mark back and shows one line; the Saved tab's groups, empty state and unlisted card; Plan's line at one, many and zero, and the block on an empty day. `fieldTextFloor.test.js` still passes (no new field).
- **Browser.** §5 at 375px and desktop. Green tests are not the proof.

## 7. Affected files (expected)

- New: `backend/src/db/migrations/044_saved_places.sql`, `backend/src/db/savedPlaces.js`, `backend/src/services/savedPlaces.js`, `backend/src/routes/savedPlaces.js`, `backend/tests/savedPlaces.test.js`
- `backend/src/index.js`, `backend/tests/sharePrivacy.test.js`, one MCP test file
- New: `frontend/src/services/savedPlacesApi.js`, `frontend/src/hooks/useSavedPlaces.js`, `frontend/src/utils/placeInTrip.js`, `frontend/src/utils/stopFromPlace.js`, `frontend/src/utils/savedPlaces.js`, `frontend/src/components/timeline/PlanSavedLine.jsx`, `frontend/src/components/timeline/PlanSavedBlock.jsx`, and a test beside each
- `frontend/src/components/discovery/SuggestionCard.jsx`, `DiscoveryPanel.jsx`, `frontend/src/pages/TripPage.jsx`, `PlanTab.jsx`, `frontend/src/index.css`, `frontend/vite.config.js`
- `docs/ENGINEERING.md`, `docs/DECISIONS.md`, `docs/map/map.json`

## 8. What Phase 2 and Phase 3 inherit

- **Phase 3 (the account list)** needs a screen and a way to save outside a trip. The table already keys a save by person and city, and `source` already names where a save came from. No migration.
- **Phase 2 (Shape)** grounds on a save, not on a catalogue row: every entry carries its own copy, so a place that has left the catalogue can still be proposed (the brief's reason for the copy). Places with no coordinates are known by `provenance`. Shape still needs its own rule set with a position and without remove, move or update, and a ruling on putting saves in the co-pilot's context.
- **Before Phase 2 is planned,** run the brief's test: one real past trip, places and dates only, compared by the owner with the plan the owner made. The trip's details stay out of this repository.
