# Implementation Plan 42 — Share Page Redesign

**Status:** 2026-12-22 — **W0 COMPLETE (F-42-27 … F-42-34); W1 COMPLETE: the owner approved the mockup as drawn, with no changes; W2 COMPLETE (`4f72673`); W3 COMPLETE (`5e879c2`); W4 DEPLOYED at `a3a2486` with Plan 41 and verified on production; the owner's production pass PASSED 2026-12-22. PLAN CLOSED.** The owner ruled Q-42-1 … Q-42-8 as recommended (D-42-1 … D-42-8, §4 and `docs/DECISIONS.md`). No W0 result changed a ruling's footing. The public response is built from `PUBLIC_SHARE_FIELDS` (W2 status below) and the page is rebuilt to the mockup (W3 status below). Two choices in the build differ from the mockup and wait on the owner (W3, "For the owner"). Both open W3 choices stay as built. W2 and Plan 41 W2 (`claude/gifted-roentgen-8516a0`) merge without conflict and pass the backend suite together (1,751 tests, checked 2026-12-22 on a throwaway merge).

**Origin.** Owner, 2026-12-22, on the public share page: it "is already almost an endless scroll with just stops added in one day, practically unusable in a proper trip with stops added everyday", and "the transit/logistic cards may need to be relooked at given all the enhancements we have done". His example is the London Business Trip link.

**Scope in one sentence:** the page a share link opens becomes a one-screen outline of the trip that opens a day at a time, reads transport the way Plan now does, and sends a stranger only the fields a stranger is meant to see, each named in a list and held by a test.

**Not in scope.**
- No change to who can create or revoke a link, to the token, or to the one-link-per-trip rule (`services/share.js:151-182`).
- No editing, commenting or sign-in on the shared page.
- No change to what a journey is (D-40-1, D-40-10), to Plan, Logistics, Today or the Map.
- No new provider call and no model call. Stored photos are reused, never searched (ENGINEERING "API Cost and Provider Discipline").
- No document facts, ever (D-37-7).
- No map of the whole trip on the shared page.
- No link preview for chat apps (the page has no `og:` tags, F-42-17). Noted as a follow-up, not planned here.
- The mobile field-zoom, overflow and bottom-bar work belongs to another session.

---

## Bottom line, in plain language

**What the page is now.** One long column. Every stop of every day is a tall card with a photo strip on top, and every day is open. It was built before stop photos were on every place, before journeys, and before Plan learned to write transport as text.

**What that looks like** (screenshots in §2):
- Your London link has stops on one day only, and it is **9 phone screens long**. That one day, Sunday 24 January, is 7½ screens by itself.
- A 10-day trip with stops every day (Chengdu – Chongqing, 32 stops, on the dev copy) is **18 phone screens**. Desktop is no better: 16 screens, one column, each card a metre-wide photo strip.
- Your flight to London is two boxes on two different days that say only `21:00 · TRANSIT · EK 355` and `03:10 · TRANSIT · EK007`. Nothing says Singapore, London, Dubai or when you land. Plan says all of it in one row.
- The dates read `2027-01-23 to 2027-01-29`.
- Every day is headed "London", seven times. Three of them say only "No stops scheduled".
- Opening the link downloads every photo at once: 13 photos, 2.6 MB, for the London trip.

**What changes.**
- The page opens as an outline: the trip's name, dates and route, then one short line per day. A 10-day trip fits in about two phone screens.
- Tapping a day opens it in place. Inside, places are the compact photo cards Plan uses and transport is text.
- A journey reads once, where it leaves ("Singapore to London. Lands 07:10 on Sunday. One stop in Dubai, 2h 10m."), with an arrival line on the day it lands.
- Photos load only for a day that is open.
- The server sends a stranger a named list of fields and nothing else. Seat, cabin, confirmation reference, baggage, booking notes, documents, conditions and costs are never in that list, and a test fails if one appears.

**Cost.** No migration (D-42-4). One additive block on the public response. The share page is rewritten (166 lines today). A mockup is approved before any build.

---

## 1. Validated facts (do not re-derive)

Read from the code at `a782d17` on 2026-12-22, and from the live and local pages the same day.

**The page**
- **F-42-1.** `/share/:token` is routed before any auth check (`frontend/src/App.jsx:25-31`) to `ShareViewPage` (`frontend/src/pages/ShareViewPage.jsx`, 166 lines), which has no child components of its own beyond `NoteText` and `LoadingScreen`. It fetches `GET /api/share/:token` once (`services/tripsApi.js:20`).
- **F-42-2.** Layout: a header (eyebrow "Shared itinerary", title, `startDate to endDate` printed raw, `:127-135`), then every day as a section, every section open (`:139-161`). A day is headed `Day n / Sat, Jan 23` and the day's city (`:142-147`). An empty day prints "No stops scheduled" (`:155-157`).
- **F-42-3.** Every stop, whatever its type, is the same `StopPreview` card (`:17-82`): a 144px photo strip on top when a photo exists, then time (gold), a type pill, the title, the note clamped to four lines, and pills for duration, best time and cost. This card exists only here. Plan's card puts the photo *behind* the text at a minimum height of 136px (`components/timeline/StopCard.jsx:219-224`).
- **F-42-4.** The page is one column at every width: `max-w-5xl` with `grid gap-4` and no columns (`:125`, `:149`). On a 1280px screen a card is 976px wide.
- **F-42-5.** Photos are CSS backgrounds (`:29`), so the browser requests every one on load; there is no lazy loading. Unsplash attribution (photographer and Unsplash links) is drawn on each photo (`:31-60`) and must stay.
- **F-42-6.** Cards animate in with framer-motion (`:19-22`), staggered by index within the day.
- **F-42-7.** The page is wrapped in the app's `AuthProvider` (`App.jsx:65-72`), which calls `/api/auth/status` and `/api/auth/me` on mount. A stranger's page view makes both calls (seen live: 200 and 401). Both count against the auth rate limiter, 20 per 15 minutes per IP (`backend/src/middleware/rateLimit.js:3-13`; `trust proxy` is set, `index.js:34`, so it is per visitor).
- **F-42-8.** The share response is cached by the service worker for offline reading, network first, 7 days (`frontend/vite.config.js:79-91`). A phone that opened the link before a deploy keeps the old bundle until it restarts, so the response may only gain fields, never rename one the old page reads (title, startDate, endDate, days, stops).

**The public response** (`backend/src/services/share.js`)
- **F-42-9.** `GET /api/share/:token` needs no sign-in (`routes/share.js:23-29`) and returns `{ trip, days }` from `buildPublicTripDetail` (`share.js:87-149`). There is no `bookings`, no `journeys`, no documents, no facts, no costs, no co-pilot history, no collaborators and no owner.
- **F-42-10.** `trip` carries `id`, `title`, `destinations`, `destinationCountries`, `scopes`, `startDate`, `endDate`, `travellers`, `interestTags`, `pace` (`:17-30`). The page draws three of them. `travellers` ("couple" on the London trip), `pace` and `interestTags` are sent to every visitor and drawn nowhere.
- **F-42-11.** Each day carries `id`, `tripId`, `date`, `city`, `phase`, `hotel`, `theme`, `colorCode`, `dayIndex`, `resolvedCity`, `resolvedCountry`, `resolutionAnchor` (`:32-62`). `resolutionAnchor` names the hotel's area ("Barbican") on hotel nights.
- **F-42-12.** Each stop carries `id`, `dayId`, `time`, `title`, `type`, `note`, `lat`, `lng`, photo URL and attribution, `estimatedCost`, `bestTime`, `duration`, `sortOrder`, `isFeatured` (`:64-84`). It does **not** carry `bookingId`, the coordinate system or a country code.
- **F-42-13.** A booking's own stop is sent with its `note` set to null (`:73`) and everything else intact. So today a stranger already sees, for each booking shown in the itinerary: the flight or train number (the stop's title) and its departure time; the hotel's name, check-in time, photo and map coordinates.
- **F-42-14.** A place's note (a stop with no booking) is sent in full and drawn, clamped to four lines.
- **F-42-15.** Day geography on the public response runs through the same `deriveDayGeo` as the app, with the trip's bookings as input (`:102-113`), so a shared day's city already follows the five-layer ladder (D-26-2, D-40-27). Bookings are read on the server for this and are not sent.
- **F-42-16.** Existing tests: `collaboration.test.js:158-175` (no `bookings` key, no `ownerId`), `:188-234` (the response's existing fields are pinned exactly for a single-country trip), and `documentFactsPrivacy.test.js:65-68` (no facts). None seeds a seat, cabin or reference and checks it is absent.

**What a visitor's browser does**
- **F-42-17.** The document title is "Trippy" and there are no `og:` tags, so a link pasted in a chat previews as "Trippy" with no trip name.
- **F-42-18.** The service worker registers and precaches the app shell for a visitor, and the manifest is linked. This is what makes F-42-8's offline reading work; it is kept.
- **F-42-19.** Measured on the live London link at 375px: 13 Unsplash requests on load, 2.6 MB, about 200–300 KB each. The stored URL is Unsplash's full-width rendition.

**What the app now has that the page could use**
- **F-42-20. Journey wording.** `planTimeline`, `placeLines`, `journeyRowText`, `arrivalLineText` and `transitLineText` (`frontend/src/components/timeline/planJourneys.js`) are pure functions of days, bookings and journeys. `planTimeline` needs `stop.bookingId` to find a journey's host stop and the stops it folds (`:33-38`). The wording functions read a leg's `type`, `origin`, `destination`, `startDatetime`, `endDatetime`, `terminalOrStation`, its resolved airline name and named details from `detailsJson` (`:136-198`, through `components/logistics/bookingDisplay.js`).
- **F-42-21. Journey derivation.** `deriveJourneys(bookings)` (`backend/src/services/journeys.js:122-124`) returns `id`, `type`, `legIds`, `origin`, `destination`, `departsAt`, `arrivesAt`, `minutes`, per-leg minutes and `layovers`. It carries no reference, seat or passenger, but it joins legs *by* the confirmation reference (`:43-44`), which stays on the server.
- **F-42-22. Text rows.** Plan's transport is CSS text on a rail: `.plan-line`, `.plan-dot`, `.plan-line-title`, `.plan-line-body`, `.plan-line-meta`, `.plan-arrival` (`frontend/src/index.css:1693-1725`). `JourneyRow.jsx` and `TransitStop.jsx` carry edit controls (drag handle, Remove, Navigate); `PlanArrivalLine.jsx` has none and can be used as it is.
- **F-42-23. Route cover.** `TripRouteCover` (`components/trips/TripRouteCover.jsx`, Plan 22) draws an inline-SVG route from `destinationsGeo`; it makes no request. `destinationsGeo` is built in one place, `buildTripDestinationsGeo` (`services/trips.js:822`), and is not on the public response.
- **F-42-24. Notes.** `NoteText` already renders a note read-only with a line clamp (`components/timeline/NoteText.jsx:42`).
- **F-42-25. Navigate.** `NavigateIcon` builds a maps link from a stop's pin, its coordinate system, its country and the day's map provider (D-24-7). The public stop has the pin only (F-42-12), and mainland-China pins may be GCJ-02, so a link built from the public pin alone could point at the wrong place there.

**How the screenshots were made**
- **F-42-26.** The live link was opened read-only in a headless browser. The local page is the dev database's own "Chengdu - Chongqing" trip, which already had a share link; **no data was created or changed**, in dev or in production. Each page load spends two calls of the auth limiter (F-42-7); eight live loads from this machine briefly drew a 429 on `/api/auth/status`, which clears in 15 minutes and does not affect the shared page.

**W0 results** (2026-12-22, read from the code at `bfc540f`, production read-only, nothing created or changed anywhere)
- **F-42-27. What the journey wording reads from a leg.** `planJourneys.js` and `bookingDisplay.js` read, from a leg booking: `id` (`planTimeline`), `type`, `title` (the designator's fallback, and the journey title's when no city is known), `origin`, `destination`, `startDatetime`, `endDatetime`, `originTz` and `destinationTz` (`legZone`, so `legRoute` prints each time in its own place's zone), the resolved `airlineName`, `terminalOrStation`, and from `detailsJson`: `carrierCode`, `flightNumber`, `trainNumber`, `airlineName` (fallback only), `originCity`, `destinationCity`, `originStation`, `destinationStation`, `providerPayload.departure.airport.iata` and `providerPayload.arrival.airport.iata` (`legIata`), and through `namedDetailsOf` `seat`, `cabin`, `seatClass`, `coach`, `arrivalTerminal`. From a stop: `bookingId`. From a journey: `legIds`, `type`, `origin`, `destination`, `departsAt`, `arrivesAt`, `layovers[].place`, `layovers[].minutes`.
  - **Read but forbidden by D-42-2:** `terminalOrStation`, `seat`, `cabin`, `seatClass`, `coach`, `arrivalTerminal`. Every one of them feeds only a `meta` array (`journeyRowText` `:155-162`, `arrivalLineText` `:190`); with them absent the arrays are empty and the row reads eyebrow, title and body, which is §3.3's row exactly. No eyebrow, title or body sentence reads a forbidden field.
  - **`providerPayload` is the whole flight-lookup payload** and is withheld as "anything in `details_json` not named". The wording needs only its two airport codes: without them `legIata` falls back to the first three letters of the stored string, so "London Heathrow" would print as "LON". The codes are where the leg leaves and lands, which D-42-2 allows, so W2 sends them alone, in the shape `legIata` reads.
  - **So the public leg is:** `{ id, type, title, origin, destination, startDatetime, endDatetime, originTz, destinationTz, airlineName, detailsJson: { carrierCode, flightNumber, trainNumber, originCity, destinationCity, originStation, destinationStation, providerPayload: { departure: { airport: { iata } }, arrival: { airport: { iata } } } } }`, each key present only when held. `title` is already public as the leg's stop title (F-42-13) and was checked clean in production (F-42-28). The airline name is resolved on the server, so `detailsJson.airlineName` is not sent.
- **F-42-28. Production share links.** `share_links` holds 3 rows (a revoke deletes the row, so these are the live links). Every booking on these trips has a stop, so none is hidden.

  | Trip | Days | Stops | Booking stops | Journeys |
  |---|---|---|---|---|
  | Chengdu - Chongqing (8–17 Jun 2026) | 10 | 23 | 7 (2 flights, 2 trains, 3 hotels) | 4, one leg each |
  | Shanghai - Hangzhou (W4 Test) (17–23 Aug 2026) | 7 | 14 | 2 (hotels) | 0 |
  | London Business Trip (23–29 Jan 2027) | 7 | 17 | 5 (4 flights, 1 hotel) | 2, two legs each, by way of Dubai (130 and 165 min) |

  Booking stop titles are flight numbers (`EK 355`, `EK007`, `EK010`, `EK352`, `SQ 842`, `SQ 843`), train numbers with their stations (`G8613 Chengdu East → Chongqing North`) and hotel names. None contains its booking's confirmation, e-ticket or agent reference, and none contains any user's username or display name. The London return leaves from Gatwick (`LGW`) at 20:25 on Thursday and lands in Singapore at **21:45 on Friday 29**, so Friday's row reads "Arrive 21:45 · from London" (§3.2 had no time). The production Chengdu trip is not the dev copy (23 stops against 32, a different first hotel); the mockup draws the dev copy.
- **F-42-29. A booking stop's note holds its reference.** On the dev copy the `SQ 842` stop's note reads "SIN - Singapore Changi • TFU - Chengdu Tianfu • DEMO02" and the `SQ 843` stop's ends "• DEMO03": the booking sync writes the reference into the stop's note. The `note: null` on a booking's own stop (`share.js:73`, F-42-13) is therefore load-bearing, and §7's marker fixture seeds a reference in a booking stop's note as well as in the booking.
- **F-42-30. Unsplash renditions.** Unsplash's API documentation ("Dynamically resizable images") officially supports the `w` parameter on a returned image URL, states that requests to `images.unsplash.com` do not count against the API rate limit, requires the returned URLs to be hotlinked, and requires every resized URL to keep `ixid`. So §3.4 stands: W3 replaces only `w=` in the stored URL. Measured: Buckingham Palace (London) 257,517 bytes at the stored `w=1080`, **134,710 at `w=750`** (52%), 42,002 at `w=400`; Tower Bridge 182,174 against 93,885 (52%). A 375px card at 2× density needs 750.
- **F-42-31. An old cached page renders the new response.** `ShareViewPage.jsx` reads only `trip.title`, `startDate`, `endDate`; a day's `id`, `date`, `theme`, `resolvedCity`/`city` (`dayDisplayLabel`); a stop's `id`, `time`, `type`, `title`, `note`, `unsplashPhotoUrl`, `photoAttribution.{photographer, photographerUrl, unsplashUrl}`, `duration`, `bestTime`, `estimatedCost`. It reads none of `travellers`, `pace`, `interestTags`, and React ignores keys it does not read. Proof: the current bundle (Vite dev, 375px) loaded against a hand-built response, the dev Chengdu share response less those three fields plus `journeys`, `legs`, `bookingId`/`coordinateSystem`/`countryCode` on stops, a map provider on days, and `destinationsGeo` and `stays` on the trip, served by a scratch mock API. It rendered all 10 days and 32 stops with no error state; the only console error was the expected `/api/auth/me` 401. No product code was edited.
- **F-42-32. The route cover rule on the two trips.** London's one scope ("London") has no bounds; London is located by its first non-transit stop, and Singapore (Friday 29) holds only the `EK352` stop, which `buildTripDestinationsGeo` skips as transit, so it has no coordinate. One located place: the type-only masthead, as D-42-6 says. The dev Chengdu trip's places are Chengdu and Chongqing (its last day resolves to Chengdu), so its cover is two nodes in one country joined by a ground curve; Q-42-6's example named Singapore too, which the derivation does not produce. If the owner later adds a located Singapore place to London, the same rule draws a two-node cover; that is the rule working, not a new ruling.
- **F-42-33. Landing-day order once the check-in time is withheld.** D-42-3 stops sending the hotel's clock time, so the hotel's own stop has no time on the public response. `placeLines` lets an untimed stop pass and puts a timed arrival before the first *timed* stop later in the day, so on Sunday 24 January "Arrive 07:10" would be drawn after the Citadines card. The mockup draws the arrival first. W3 must produce that order from data the page holds (the folded `EK007` stop keeps its place in the day's sort order), not by sending the time.
- **F-42-34. The collapsed outline's length.** Measured on the W1 mockup at 375px (the frame's page area is 373px inside a 1px device border), masthead, outline, "Open all days" and foot: London **900px**, 1.1 screens of 812px (masthead 166px, outline 544px); Chengdu – Chongqing **1,475px**, 1.8 screens (masthead with route cover 311px, outline 975px). Against today's 7,565px and 14,616px (§2), an eighth and a tenth. The live-trip London outline is the same 900px.

---

## 2. What the page looks like now

Folder: `docs/superpowers/mockups/plan42-share-as-built/`, beside the mockups so W1 can show each frame next to its screenshot.

**Your live London link** (stops on one day of seven)

| # | Screenshot | What it shows |
|---|---|---|
| 1 | [top, 375px](../mockups/plan42-share-as-built/live-375-1-top.jpg) | Title, `2027-01-23 to 2027-01-29`, Day 1 "London" holding one box: `21:00 · TRANSIT · EK 355` |
| 2 | [flight leg and hotel, 375px](../mockups/plan42-share-as-built/live-375-2-flight-leg-and-hotel.jpg) | Day 2: a second box `03:10 · TRANSIT · EK007`, then the hotel as a photo card, then Buckingham Palace |
| 3 | [place cards, 375px](../mockups/plan42-share-as-built/live-375-3-place-cards.jpg) | Two place cards fill the screen |
| 4 | [empty days and return, 375px](../mockups/plan42-share-as-built/live-375-4-empty-days-and-return.jpg) | Three days of "No stops scheduled", then `EK010` and `EK352` as two more boxes on two days |
| 5 | [whole page, 375px](../mockups/plan42-share-as-built/live-375-full.jpg) | 7,565px: 9.3 screens |
| 6 | [top, desktop](../mockups/plan42-share-as-built/live-desktop-1-top.jpg) | The same column, 976px wide |

**A 10-day trip with stops every day** (dev copy, Chengdu – Chongqing, 32 stops)

| # | Screenshot | What it shows |
|---|---|---|
| 7 | [top, 375px](../mockups/plan42-share-as-built/local-375-1-top.jpg) | Same header; `SQ 842` as a box |
| 8 | [train and hotel, 375px](../mockups/plan42-share-as-built/local-375-2-train-and-hotel.jpg) | `11:18 · TRANSIT · G8613 Chengdu East → Chongqing North` as a box; Regent Chongqing as a photo card |
| 9 | [untimed places, 375px](../mockups/plan42-share-as-built/local-375-3-untimed-places.jpg) | Places with no time say "FLEXIBLE" in gold |
| 10 | [whole page, 375px](../mockups/plan42-share-as-built/local-375-full.jpg) | 14,616px: 18 screens |
| 11 | [one column, desktop](../mockups/plan42-share-as-built/local-desktop-2-one-column.jpg) | Each card is a 976px-wide photo strip with a line of text under it |
| 12 | [whole page, desktop](../mockups/plan42-share-as-built/local-desktop-full.jpg) | 12,739px: 16 screens of a 1280×800 window |

**Measured**

| | London (live) | Chengdu – Chongqing (dev) |
|---|---|---|
| Days / stops | 7 / 17 | 10 / 32 |
| Page height at 375px | 7,565px (9.3 screens) | 14,616px (18 screens) |
| Page height at 1280px | 6,858px (8.6 screens) | 12,739px (16 screens) |
| A place card at 375px | 391–483px | 391–483px |
| A transport card | 123–155px | 123–155px |
| Photos requested on load | 13 (2.6 MB) | 28 |

### Findings

| Id | Severity | What a visitor sees | Root cause |
|---|---|---|---|
| S-42-1 | High | One busy day is 7½ screens; a real trip is 18. Nobody finds Thursday | Every day is open and every stop is a 390–480px card (F-42-2, F-42-3) |
| S-42-2 | High | No way to see the trip's shape: where, how long in each place, which day is which | There is no summary; the header is a title and two raw dates (F-42-2) |
| S-42-3 | High | A flight is a box reading "EK 355". A connection is two boxes on two days. No route, no landing time | The page reads a booking's stop as an ordinary stop; it has no journeys and no `bookingId` (F-42-9, F-42-12, F-42-13) |
| S-42-4 | Medium | Transport is drawn as a card, after D-40-19 chose text for Plan | `StopPreview` predates Plan 40 (F-42-3) |
| S-42-5 | Medium | "London" seven times, including the day you leave Singapore; three days of "No stops scheduled" | Every day repeats its city as a heading; empty days take a full section (F-42-2) |
| S-42-6 | Medium | Dates read `2027-01-23 to 2027-01-29` | Printed raw (`ShareViewPage.jsx:134`) |
| S-42-7 | Medium | Desktop is the phone column stretched to 976px | No wide layout (F-42-4) |
| S-42-8 | Medium | 2.6 MB of photos before the visitor has scrolled, on a link usually opened on mobile data | Background images, full-width renditions, all days open (F-42-5, F-42-19) |
| S-42-9 | Medium | The server tells every visitor "couple", the pace and the interest tags, and nothing draws them | `mapTrip` sends them (F-42-10) |
| S-42-10 | Medium | Nothing proves a seat or a reference cannot reach this page | The response is built by leaving things out, and no test seeds a private value and looks for it (F-42-16) |
| S-42-11 | Low | Gold on every card's time; "FLEXIBLE" in gold on untimed places; the page's card matches nothing else in Trippy | F-42-3 |
| S-42-12 | Low | A visitor's page makes two auth calls it has no use for, and ten reloads in 15 minutes use up that visitor's sign-in allowance | F-42-7 |
| S-42-13 | Low | Cards fade in one after another on a page meant for reading | F-42-6 |

What works and is kept: the link opens with no sign-in, it reads offline once opened (F-42-8, F-42-18), the type and palette are Trippy's, and photo credit is correct.

---

## 3. Design

### 3.1 Purpose

> **A share link is for someone who is not planning the trip: a companion without an account, family at home, a friend who asked. It lets them see the shape of the trip in one screen and read any one day in a tap, on a phone, without signing in.**

They want three things, in this order: where and when ("London, 23 to 29 January"), a particular day ("what are they doing Sunday"), and when the traveller leaves and lands. They do not arrange anything.

### 3.2 The page, top to bottom (375px)

1. **Masthead.** Eyebrow `SHARED ITINERARY`. The trip title. One line: "23 – 29 January 2027 · 7 days · London". The route cover under it when Q-42-6 is ruled yes.
2. **The outline.** Every day as one row, closed. Consecutive days in the same city sit under one city heading, so "London" is said once:

   ```
   London · 4 nights
     SAT 23   Singapore to London · departs 21:00
     SUN 24   Arrive 07:10 · 12 places
     MON 25   Open day
     TUE 26   Open day
     …
     THU 28   London to Singapore · departs 20:25
   Singapore
     FRI 29   Arrive 21:45 · from London
   ```

   A day row is: weekday and date (DM Mono), then one line built by rule from what the day holds: its journey or arrival first, then "n places" and the first two or three names. An empty day is one quiet row, not a section. On a live trip today's row carries the page's one gold mark and the word "Today".
3. **An open day.** Tapping a row opens it in place, under the row; tapping again closes it. Several days can be open. "Open all days" sits at the end of the outline for someone who wants to read or print the lot.
   - Inside, the day is Plan's rail, read-only: places as Plan's photo-backed cards (136px), transport as text rows, arrival and transit lines where a journey lands or passes.
   - A place card opens on tap to show its full note, duration, best time and cost. No edit control exists anywhere.
4. **Foot.** One quiet line: "Read-only. Shared from Trippy."

A link can point at a day: `/share/<token>#2027-01-24` opens with that day open and in view, so the sender can say "look at Sunday".

Measured on the mockup at 375px (F-42-34): London's closed page is **900px, 1.1 phone screens**, against 7,565px (9.3) today; Chengdu – Chongqing's is **1,475px, 1.8 screens**, against 14,616px (18).

### 3.3 Transport and journeys

- The page shows what Plan shows, less the private details (§3.6). The wording comes from `planJourneys.js` unchanged, so Plan and the shared page cannot drift.
- **Where a journey leaves:** one text row. `21:00 · EMIRATES · EK 355 + EK 007` / *Singapore to London* / "Lands 07:10 on Sunday. One stop in Dubai, 2h 10m." The meta line (terminal, cabin, seat) is empty here because the public legs hold none of it.
- **Where it lands:** the arrival line. `ARRIVE 07:10 · EK 007` / *London* / "From Singapore, by way of Dubai."
- **A day wholly in transit:** the transit line, "On the way to London. Lands 07:10 tomorrow."
- **Folded legs** draw nothing (D-40-11); "EK007" never appears as a row of its own.
- **Trains, buses and ferries** read the same way with their own words, as in Plan (D-40-34).
- A journey row opens on tap to list its legs and layovers, as Plan's does. It has no Remove and no drag handle.
- **A transit stop that is not a booking** ("Car to Changi") is subordinate text, as in Plan.
- **Hotels** follow Q-42-3. On the recommendation: a place card on check-in day, as in Plan, and the nights on the city heading.

### 3.4 Photos

- A closed day has no photo. An open day shows each place's stored photo behind its card with the standard gradient, as Plan does, with the photographer credit kept.
- Photos are `<img loading="lazy">`, so a day's photos are requested only when it is opened and scrolled to.
- The card asks Unsplash's image host for a rendition sized to the card through the URL's width parameter (`w=750`, keeping `ixid`). That is a property of the stored URL, not an API call: confirmed against Unsplash's documentation, and about half the bytes of the stored rendition (F-42-30).
- Transport never has a photo.

### 3.5 Desktop

From 1024px the page is two panes: the masthead and outline stay in a left column that does not scroll away; the open day reads on the right. One day is shown at a time on the right, chosen from the left. Below 1024px it is the phone layout, wider. No touch gesture is ported; every control is a button.

### 3.6 The privacy boundary

**The rule:** the public response is built from a written list of fields, field by field. Nothing is copied wholesale from a booking, so a new booking detail added later cannot reach a stranger by accident.

**A stranger with the link may see** (items marked Q are owner questions; the rest is what the page shows today):
- The trip's title and dates, and each day's date and city.
- Each place: name, time, type, photo and credit, duration, best time, typical cost, and its pin.
- Each place's note in full (Q-42-8).
- For each transport booking shown in the itinerary: the kind (flight, train, bus, ferry), where it leaves and lands as city or station names, departure and arrival date and time, and the layover city and length (Q-42-2).
- The airline's name and the flight or train number (Q-42-2; the number is already public today, F-42-13).
- The hotel's name, its check-in day, and the number of nights (Q-42-3; the name and check-in time are already public today).

**A stranger never sees, whatever is ruled:**
- Confirmation references, e-ticket numbers, agent references.
- Seat, cabin, coach, seat class, baggage, room type, and every other named detail in `bookingDetails.js`.
- A booking's own note, and anything in `details_json` not named above.
- Passenger names, costs, expenses, documents and their files, document facts and conditions (D-37-7).
- A booking that is not shown in the itinerary (its tick is off): it has no stop, so it is not on the page at all.
- Co-pilot history, collaborators, the owner, integration tokens.
- `travellers`, `pace` and `interestTags`, which stop being sent (S-42-9).

**How the response changes.** Additive, on `GET /api/share/:token`:
- `journeys`: `deriveJourneys` output for the bookings that have a stop on the trip.
- `legs`: one object per such booking, built from the list above and nothing else, shaped so `planJourneys.js` can read it. The exact key list is F-42-27.
- `bookingId` on a stop that belongs to one of those legs, so the page can fold a journey.
- `destinationsGeo` on `trip`, if Q-42-6 is yes; `coordinateSystem` and `countryCode` on a stop and a map provider per day, if Q-42-7 is yes.
- `stays` on `trip` (hotel name, first night, nights), if Q-42-3 keeps the name.

Existing fields keep their names and meaning (F-42-8). Ids stay as they are: they are random, and every endpoint that accepts one needs a sign-in.

### 3.7 Material and type

- Playfair Display italic for the title, city headings and place and journey names; Cormorant Garamond for sentences and notes; DM Mono for dates, times and labels. Tokens from `index.css` only.
- Gold once on the page chrome: the `SHARED ITINERARY` eyebrow, or "Today" on a live trip, not both. Times are cream, not gold. An untimed place shows no time at all, not "FLEXIBLE".
- The outline is type on the page's ground with hairlines, not a card grid. Place cards are Plan's. Transport is text (D-40-19).
- Opening a day is a short height and fade change that respects reduced motion. Nothing animates on load.

---

## 4. Owner questions

**Ruled 2026-12-22: the owner took every recommendation below.** Q-42-n is settled as D-42-n; the recommendation line of each question is the ruling. The mockup (W1) draws the ruled variant only, beside the page as built.

### Q-42-1 — How does a long trip stay readable?

- **Plain language.** Today every day is open at once. The page can instead open as a short list of days that you tap to open, or show one day at a time under a strip of dates like Plan, or stay fully open with a date bar pinned to the top for jumping.
- **Example.** Your sister opens the Chengdu link to see what you are doing on Friday 12 June. Today she scrolls past 15 cards to find it. With the outline she sees ten lines, taps "FRI 12", and reads four places.
- **Implication.** The outline gives the whole trip in one look and costs a tap to read a day. One-day-at-a-time is familiar from Plan but hides the shape of the trip. Fully open with a jump bar keeps everything on one page and is still long.
- **Recommendation: the outline that opens days in place, with "Open all days" for anyone who wants the long read.** The person receiving a link wants the shape first, and it is the only option where a 20-day trip is no harder than a 5-day one.

### Q-42-2 — How much of a flight or train may a stranger see?

- **Plain language.** Anyone holding the link can read it. Today they see the flight number and departure time and nothing else. The redesign can say the route and when you land, with or without the airline and number.
- **Example.** Full: "Emirates · EK 355 + EK 007 · Singapore to London. Departs 21:00. Lands 07:10 on Sunday. One stop in Dubai, 2h 10m." Without the number: "Flight · Singapore to London. Departs 21:00. Lands 07:10 on Sunday. One stop in Dubai." Least: transport left off the page.
- **Implication.** The number is what someone meeting you at the airport needs, and it is already on the page today. The route and landing time are new; they tell a reader when you are away and when you are back. Seat, cabin, terminal detail and the reference are not offered in any option.
- **Recommendation: route, times, airline and number; nothing else.** A link is sent to people you chose and can be revoked, and the page is of little use to them without when you land.

### Q-42-3 — May a stranger see where you are staying?

- **Plain language.** Today the hotel's name, photo, check-in time and map pin are on the page. That can stay, or become only the area, or go.
- **Example.** Stay as it is: "Citadines Apart'hotel Barbican London · 4 nights". Area only: "Staying in Barbican · 4 nights". Nothing: London's days list places only.
- **Implication.** A companion needs the name. For anyone else it says where you sleep on which nights.
- **Recommendation: keep the name and the nights, as today, and drop the check-in clock time.** It is what a companion opens the link for.

### Q-42-4 — One rule for every link, or a choice each time you share?

- **Plain language.** The answers to Q-42-2 and Q-42-3 can be fixed for every link, or the share window can ask "Include flights and hotels?" per link.
- **Example.** You send one trip to your travel companion and post another in a group of 40. With a switch, the second link shows places only.
- **Implication.** A switch needs a stored setting (migration 042, one column on the link), a control in the share window, and a second version of the page to keep right. A fixed rule needs none of that.
- **Recommendation: one fixed rule now.** You share with a handful of people you know. If a wider audience turns up, the switch is a small later plan and the field list in §3.6 already separates the two groups.

### Q-42-5 — Which photos?

- **Plain language.** Photos are what make the page long and heavy. They can appear only inside a day you have opened, or one per day on the outline as well, or not at all.
- **Example.** Outline only in text: ten lines. With one photo per day: ten 120px bands, the outline is three screens and ten photos load at once.
- **Implication.** Photos inside an open day cost nothing until someone opens it. A photo per day makes the outline handsome and brings back some of the scroll and the data.
- **Recommendation: photos inside an open day only, on Plan's cards.** The route cover (Q-42-6) gives the top of the page its picture.

### Q-42-6 — Should the route cover from Trips Home head the page?

- **Plain language.** Your trip cards draw the route as a gold line between cities. The shared page could open with the same drawing.
- **Example.** Chengdu – Chongqing: Singapore, Chengdu and Chongqing joined by a lofted arc and a ground line, above the outline.
- **Implication.** It costs no request and no photo. It needs the cities' coordinates on the public response, which say nothing the city names do not. For a one-city trip it is a single dot.
- **Recommendation: yes when the trip has two or more located places; a one-city trip gets the type-only masthead.**

### Q-42-7 — Should a visitor be able to open a place in their maps app?

- **Plain language.** In Plan each place has a Navigate button. The shared page has none.
- **Example.** Your companion taps Navigate on "Duke of Sussex" and their phone opens the route.
- **Implication.** Useful for a companion, of no interest to family at home. It needs three more fields per place on the public response so the link is right in mainland China (F-42-25). Pins are already public.
- **Recommendation: yes, the quiet Navigate icon on an open place card, under the existing rule that nothing is drawn when the link cannot be built correctly (D-24-7).**

### Q-42-8 — Should your notes on places be public?

- **Plain language.** Every note you write on a place is sent to anyone with the link, in full. Today the page shows four lines of it.
- **Example.** A note on a restaurant reading "Booked under Chen, 19:00, ask for the window table" is readable by whoever opens the link.
- **Implication.** Notes are most of what makes the itinerary worth reading. They are also free text you wrote for yourself. A booking's own note is already withheld.
- **Recommendation: keep notes public and say so in the share window, in one line: "Anyone with this link can read your places and their notes."** Withholding them would leave a list of names.

---

## 5. Waves

### W0 — Verification (no product code)

**Orchestrator:** Opus 5.5 at high effort, because every item is a read the design and the privacy list depend on. No coding subagents.

1. List every field `planJourneys.js` and `bookingDisplay.js` read from a leg, so the public leg in §3.6 is exactly that list and no more.
2. Production, read-only: how many trips have a share link, and for each, days, stops, booking stops and journeys. Confirm no booking stop's *title* holds a reference or a passenger name.
3. Unsplash: confirm a width parameter on the stored image URL is within their guidelines and needs no API call; record the bytes for a 750px-wide rendition.
4. Confirm an old cached share page still renders against the new response (F-42-8), by loading the current bundle against a hand-built response with the added fields.
5. Count what the collapsed outline measures for the London and Chengdu trips once W1 exists.

**Done when:** each item has a recorded result in this plan as F-42-27 onward, and any result that changes a recommendation is put back to the owner.

**Status: COMPLETE 2026-12-22.** Item 1 is F-42-27, item 2 F-42-28 (with F-42-29, F-42-32 found on the way), item 3 F-42-30, item 4 F-42-31, item 5 F-42-34; F-42-33 is a W3 requirement found while drawing W1. None changes a ruling's footing, so no question went back to the owner.

### W1 — Mockup (no product code)

**Orchestrator:** Opus 5.5 at high effort, for the design judgement. One Sonnet subagent writes the HTML from §3.

- `docs/superpowers/mockups/plan42-share-page.html`, in the language of `plan40-journeys-and-booking-details.html`, linked from `mockups/index.html`.
- Frames at 375px: the London outline closed; Sunday open; the Chengdu outline closed; a Chengdu day open; the journey row open to its legs; a live trip with Today marked. One desktop frame of each trip.
- The ruled variants only (D-42-1 … D-42-8): the outline, transport with route, times, airline and number, the hotel by name and nights, photos inside an open day, the route cover on the multi-city trip and the type-only masthead on London.
- Each frame beside its screenshot from §2.

**Done when:** the owner has approved the mockup, and anything he changes on seeing it is recorded as a further D-42-n here and in `docs/DECISIONS.md`.

**Status: COMPLETE 2026-12-22. The owner approved the mockup as drawn, with no changes, so no further D-42-n was made; the choices listed below are part of what he approved and W3 builds them.** `docs/superpowers/mockups/plan42-share-page.html`, linked first in `mockups/index.html`. Ten frames (the six asked for, the return journey open, the two desktop frames and the share window's notes line), each beside its as-built screenshot. Checked by the orchestrator in a real browser: no horizontal overflow at 375px, the three fonts loaded, no text clipped in any frame, no image in a closed outline, and no seat, cabin, reference, baggage, terminal or check-in time inside any frame. Choices the mockup makes that §3 left open, for the owner to see:
- An empty day reads **"Free day"**, not "Open day", so it cannot be mistaken for the act of opening a day.
- **Gold:** the `SHARED ITINERARY` eyebrow on London; the gold route line on Chengdu – Chongqing (its eyebrow is cream-mute); "Today" on the live trip. Inside an open day each place card keeps Plan's one gold rail dot, and its type label is cream-mute (in Plan it is gold too), so a card carries one gold, not two.
- On the landing day the arrival line comes before the hotel card (F-42-33).
- Desktop shows one day at a time on the right, so "Open all days" is on the phone layout only.
- A single-leg journey row (the Chengdu trains and flights) has no chevron: it has no legs or layovers to list.
- The place cards use `index.css`'s `.trip-card-overlay` (0.92 / 0.36 / 0.08), which is the shipped value, not the 0.30 / 0.05 quoted in `docs/ENGINEERING.md`'s photography line.

### W2 — The public response

**Orchestrator:** Opus 5.5 at high effort, because this wave decides what a stranger can read. One Sonnet subagent: backend and its tests. No frontend file changes.

- `backend/src/services/share.js`: `buildPublicTripDetail` gains the additive blocks of §3.6, each built from a named pick-list as ruled. `travellers`, `pace` and `interestTags` are no longer sent.
- A `PUBLIC_SHARE_FIELDS` constant holds the list; the D-42-n marker sits on it.
- Tests as §7. `collaboration.test.js:188-234` is updated for the three removed fields and the added ones, each change named against its ruling.
- No migration (D-42-4).

**Done when:** the backend suite passes, the privacy tests of §7 fail when a private field is added to the response by hand, and the current share page still renders against the new response in a browser.

**Status: COMPLETE 2026-12-22, merged to main at `4f72673` (branch `plan42-w2-public-response`), not deployed.** Files: `backend/src/services/share.js`, the word `export` on `buildTripDestinationsGeo` in `services/trips.js`, `backend/tests/collaboration.test.js`, new `backend/tests/sharePrivacy.test.js`. No migration, no frontend file.
- **The list.** `PUBLIC_SHARE_FIELDS` (exported from `share.js`, marker `D-42-2, D-42-3`) holds one key list per object: response, trip, scope, destinationGeo, stay, day, dayMapConfig, stop, photoAttribution, leg, legDetails, providerPayload, providerPayloadSide, airport, journey, journeyLeg, layover. Every public object is made by `pick(entity, source)`, which copies only listed keys, so the list is the code path and not a description of it. `photoAttribution` is now picked too (it was the parsed JSON as stored).
- **What changed on the response.** `trip` loses `travellers`, `pace`, `interestTags` (S-42-9) and gains `destinationsGeo` (D-42-6, the Trips Home builder) and `stays` (`{ name, firstNight, nights }`, one per hotel booking with a stop, the name being that stop's title; D-42-3). Each day gains `mapConfig: { deepLinkProvider }` only (D-42-7): the app's full map config carries a tile URL holding the MapTiler key, so nothing else of it is sent. Each stop gains `coordinateSystem` and `countryCode` (D-42-7), and `bookingId` on a leg's stop only; a hotel's stop is sent with `time: null` (D-42-3); every booking stop keeps `note: null` (F-42-29). New top-level `legs` (exactly F-42-27, each key only when held, `providerPayload` rebuilt from the two IATA codes) and `journeys`.
- **Shown is decided by a stop.** A leg, a journey and a stay come only from bookings that have a stop on the trip. `journeys` is `deriveJourneys` over those legs alone, so a hidden leg never appears, even by id: a two-leg ticket with one leg hidden reads as a one-leg journey, where Plan (which holds every booking) still draws the whole journey on the shown leg's row. W3 needs no missing-leg guard on the public data. Day geography still reads every booking (F-42-15).
- **Tests.** `sharePrivacy.test.js` (11): a marker in every private place (reference, e-ticket, agent ref, every non-public named detail, a booking note, the reference in a booking stop's note, terminal, booking source, a passenger name under an unlisted key, provider-payload junk, an expense, a document file name, a fact label/value/quote, a co-pilot message, travellers/pace/tags, Unsplash's download URL), checked stored first and then absent; every `BOOKING_DETAILS` key is either public (`legDetails` plus `airlineName`, sent only resolved) or marked, never both; a by-shape walk over actual keys at every depth, with a self-test and an assertion that `stop` never lists `doneAt`; hidden bookings; journeys equal `deriveJourneys`; hotel time, booking notes, `bookingId` placement, the provider-only map config. `collaboration.test.js` golden updated, each change cited. `documentFactsPrivacy.test.js` and the `bookings`/`ownerId` assertions unchanged and passing.
- **Verified by the orchestrator.** Full backend suite: 67 files passed, 2 skipped; 1,734 tests passed, 13 skipped. Four leaks added to `share.js` by hand were each caught by the privacy tests, then reverted byte-for-byte: a reference added to the leg list (1 failure), the booking-stop note un-withheld (2), a seat added outside the list (2), travellers sent again (2). The dev Chengdu – Chongqing response, built by this branch's `share.js` against a copy of the dev DB (F-42-31 technique), holds 10 days, 32 stops, 4 legs, 4 one-leg journeys, 3 stays (1, 4 and 4 nights), a two-node `destinationsGeo` in GCJ-02 and `amap` on every day, and none of `DEMO02`, `DEMO03` (F-42-29), seat, cabin, tile URL or travellers. The current page (Vite dev, 375px) rendered all 10 days and 32 cards from it with no error state and no horizontal overflow; the only console error was the expected `/api/auth/me` 401. On that old page a hotel now shows "Flexible" where its check-in time was: the expected reading of D-42-3 by an old bundle, gone once W3 ships (an untimed place shows no time, §3.7).
- **Not sent, and not ruled:** a stop's `googlePlaceId`. Navigate builds a correct link without it (`buildDeepLink` adds it only as a hint), so D-42-7 is met; sending it would be a new field for the owner to rule.

### W3 — The page

**Orchestrator:** Opus 5.5 at high effort. Sonnet A: masthead, outline, day rows and the desktop two-pane. Sonnet B: the open day (place card, transport rows, arrival lines) and the shared read-only pieces. The orchestrator integrates `ShareViewPage.jsx`.

- `frontend/src/components/share/` holds the page's components. Journey, arrival and transit wording is imported from `planJourneys.js`. The read-only text row is extracted from `JourneyRow.jsx` so Plan and the shared page render the same markup and Plan adds its tools around it; `PlanArrivalLine.jsx` is used as it is.
- Plan's place card is not forked: its read-only face (photo, gradient, title, time, note) is extracted from `StopCard.jsx` and used by both.
- `StopPreview` and the page's framer-motion entrance are removed.
- The share route no longer triggers the auth calls (S-42-12).
- Day anchors (`#2027-01-24`), "Open all days", lazy photos, the route cover and Navigate as ruled.
- The share window's one line about notes, if Q-42-8 is ruled as recommended.
- D-42-n markers in the code they govern; `docs/ENGINEERING.md` "Authentication and Sharing" gains the field-list rule.

**Done when:** the orchestrator has opened a local share link for the London fixture trip and for Chengdu – Chongqing in a real browser at 375px and desktop, opened and closed days, followed a day anchor, read it once with the network off, and put the screenshots beside the mockup frames; the browser's network log shows no photo requested for a closed day and no `/api/auth/*` call.

**Status: COMPLETE 2026-12-22, merged to main at `5e879c2` (branch `plan42-w3-share-page`, from `d411102`), not deployed.** No change to the public response or `PUBLIC_SHARE_FIELDS`, no migration, no provider or model call, no edit to `planJourneys.js` or `components/today/`.
- **The page.** `pages/ShareViewPage.jsx` keeps the fetch, the loading screen and "Share Unavailable", and renders the outline: masthead (eyebrow, title, the range line with the cities that hold a night or a place, the route cover at two or more located places, D-42-6), city headings with nights and the stay, one row per day, "Open all days" on the phone only, and the foot. A day opens in place (D-42-1) through `ShareDayPanel` (height transition, at once under reduced motion; the day's content is unmounted when closed, so a closed day has no `<img>`). `#YYYY-MM-DD` opens that day and scrolls it into view. Desktop (1024px and wider) is two panes: the outline held on the left, the chosen day on the right (the anchor, else today, else the first day with something to open). `StopPreview` and the framer-motion entrance are gone.
- **Day model.** `components/share/shareDay.js` builds each day's entries from `planTimeline`, `placeLines` and the text functions of `planJourneys.js` (imported, never forked): journey rows on the first shown leg, folded legs as no row, the arrival line placed where its folded landing leg sat so it comes before the untimed hotel (F-42-33), transit stops as text, places as cards, and the stay found by title and first night from `trip.stays`. `shareOutline.js` writes the day-row sentence and the city groups (a city revisited is a new group).
- **Shared with Plan, not forked.** From `StopCard.jsx`: `StopPhoto.jsx` (photo and gradient). From `JourneyRow.jsx`: `JourneyRowText.jsx` (`JourneyRowBody`, `JourneyLegList`). From `Timeline.jsx`: `PlanRail.jsx`. Plan's output is unchanged and its JourneyRow/StopCard/TransitStop tests pass unchanged. `TripRouteCover` gains a `layout="masthead"` (the card layout is byte-identical). `NavigateIcon tone="quiet"` on an open place card only (D-42-7).
- **Photos.** `<img loading="lazy">` inside an open day only, at `w=750` with every other Unsplash parameter kept, `ixid` included (D-42-5, F-42-30), with the photographer / Unsplash credit.
- **No auth on the share route (S-42-12).** `App.jsx` routes `/share/*` before `AuthProvider`; `App.routes.test.jsx` asserts no auth read on a share link.
- **Notes line (D-42-8).** The share window's link box gains "Anyone with this link can read your places and their notes."
- **Docs.** `docs/ENGINEERING.md` "Authentication and Sharing" gains the field-list rule and the page's shape.
- **Tests.** Frontend: 79 files, 789 tests pass; `npm run build` clean. New: `shareDay.test.js` (5), `shareOutline.test.js` (16: day-row sentence for a journey day, arrival day, transit day, places only, empty day; city grouping with a city revisited; the masthead cities), `ShareOutline.test.jsx` (12), `ShareMasthead.test.jsx` (4), `ShareDayTimeline.test.jsx` (14: wording parity with Plan's functions, folded legs render no row, an untimed place shows no time, no edit control), `shareRendition.test.js` (4), `ShareViewPage.test.jsx` (6: closed day has no `<img>`, anchor, Open all days, desktop chosen day, Share Unavailable), `TripRouteCover` (+4). Backend: 67 files passed, 2 skipped; 1,734 tests passed, 13 skipped.
- **Verified by the orchestrator in a real browser** (Playwright Chromium against `vite preview` of the branch's build, the API served from a copy of the dev DB with the London trip seeded from the mockup's data and private markers in every booking; the built-in pane cannot register the service worker, so the offline pass needed Chromium). All thirteen §6 steps hold:
  1. London at 375px: the outline is 857px tall (one screen and a few lines; the mockup is 900px); 0 images, 0 Unsplash requests, the only API call `/api/share/<token>`, no `/api/auth/*`; no horizontal overflow; the three fonts loaded.
  2–5. Saturday "Singapore to London · departs 21:00", opening to the journey row and its legs "EK 355 SIN 21:00 → DXB 01:00+1 · 2H 10M IN DUBAI · EK 007 DXB 03:10 → LHR 07:10"; no EK007 row. Sunday: "07:10 ARRIVE EK 007 London — From Singapore, by way of Dubai.", then the Citadines card with no time, then twelve places; 13 photos at `w=750` with `ixid`, 1.35 MB. A card opens to its whole note, its pills and Navigate. Monday to Wednesday "Free day". Thursday the return journey (2h 45m in Dubai); Friday under "Singapore", "From London, by way of Dubai." Closing Sunday leaves 0 images.
  6. The London response holds none of the seeded reference, the hotel reference, seat, cabin, room type, terminal or the hotel's note; the only "15:00" is a place's own time.
  7. No photo requested with every day closed (above).
  8. `#2027-01-24` opens Sunday at the top of the viewport, with credits shown.
  9–10. Chengdu – Chongqing: "Chengdu · 1 night", "Chongqing · 4 nights", "Chengdu · 4 nights", ten rows; the cover drawn and the eyebrow mute; Tuesday opens to "11:18 TRAIN G8613 — Chengdu to Chongqing — Lands 12:35." then the Regent card and four places.
  11. Desktop 1280, both trips: outline left, chosen day right, no "Open all days", no overflow; choosing Sun 14 replaces the right pane.
  12. An unknown token reads "Share Unavailable".
  13. With the service worker in control, the network off and a reload, the same page.
  Also: a live trip (clock set to Sunday 24 January) marks Today in gold and the eyebrow goes mute; under reduced motion a day opens and closes at once.
- **Screenshots** beside the mockup frames in `docs/superpowers/mockups/plan42-share-w3/` (`mockup-f-*` are the mockup's frames, the rest as built).
- **Plan 41 W3.** `plan42-w3-share-page` and `claude/plan41-w3` (`2b4e350`) conflict in one place: both append a block at the end of `frontend/src/index.css` (`share-*` and `td-*`, no shared selector). Keeping both blocks resolves it; on that throwaway merge the frontend suite passes (86 files) and builds, and the backend share privacy tests pass alongside Plan 41's `done_at` column (`doneAt` stays off the public response). `NavigateIcon` gained an optional `variant` in Plan 41 W3; the share card's use is unaffected.
- **For the owner** (built as below; each is a one-line change if he wants the mockup's reading instead):
  - *Title size.* The mockup's trip title renders at about 64px only because the mockup page's own heading rule overrides the share title's 34px; F-42-34's masthead measure (166px) matches 34px, so 34px was built.
  - *Transport time.* Transport rows read the time first, as Plan's rows do (one markup for both, as this wave requires); the mockup drew the time on the right.
- **Rules the brief left open, decided in the build:** a day holding only its hotel reads "Check in · <hotel>"; a day holding only a non-booking transit stop reads that stop's title; the masthead names the cities that hold a night or a place (London reads "London", not "London, Singapore", as the mockup does); the desktop's default day is as above.

### W4 — Deploy and owner pass

**Orchestrator:** Sonnet 5.5 at medium effort; it is the deploy skill and a click-script.

**Done when:** deployed through the `deploy` skill, and the owner's production pass on the London link has passed, starting with a full app restart on the phone (F-42-8).

**Status: COMPLETE 2026-12-22. Deployed at `a3a2486`; the owner ran the production pass on the phone and reported everything looks great. The two W3 choices (34px title, time first on transport rows) stay as built.** On the owner's instruction Plan 41 W1-W3 went out in the same deploy (merge conflict: the two appended blocks in `index.css`, both kept). On the merged code: frontend 904 tests and a clean build, backend 1,757 passed and 7 skipped. Database backed up on the server first (`~/backups/trippy-pre-plan41-42-2026-12-21-124855.db`, integrity ok). On production the London share response carries `trip.stays`, `trip.destinationsGeo`, 4 legs and 2 journeys; 20 private booking values were searched for in it and no booking field leaked. The six text matches are coincidences: a terminal of "1" or "North" inside public place notes, and the cabin "Business" inside the trip title.

---

## 6. Acceptance scenario

**London Business Trip link, 375px**
1. The page opens on the title, "23 – 29 January 2027 · 7 days", and an outline that fits in under two screens.
2. Saturday reads "Singapore to London · departs 21:00". Nothing on the page reads "EK007" as a row of its own.
3. Sunday opens to an arrival line at 07:10 "From Singapore, by way of Dubai", the hotel, and twelve places as compact photo cards.
4. Monday to Wednesday are one quiet row each.
5. Thursday reads "London to Singapore"; Friday is under "Singapore" with its arrival.
6. No seat, cabin, reference or baggage appears anywhere, on the page or in the response.
7. With the day closed, no photo has been requested.
8. `…#2027-01-24` opens with Sunday open and in view.

**Chengdu – Chongqing link**
9. Three city headings (Chengdu, Chongqing, Chengdu) with their nights; ten day rows.
10. The train reads as a text row, "Chengdu to Chongqing", with its number as ruled.
11. Desktop: outline on the left, the chosen day on the right.

**Any link**
12. A revoked link still reads "Share Unavailable".
13. Opened once, then with the network off: the same page.

## 7. Test strategy

- **Privacy, by value.** A fixture trip is seeded with a distinct marker string in every private place: confirmation reference, e-ticket number, agent reference, seat, cabin, coach, baggage, room type, every other named detail, a booking's note, a passenger name, a cost, a document's file name, a fact's quote, a co-pilot message. The test asserts the serialized public response contains none of the markers. A booking detail added in a later plan is covered by adding its marker to the fixture, and a test over `bookingDetails.js` fails if a named detail has no marker.
- **Privacy, by shape.** The set of every key in the public response, at every depth, equals `PUBLIC_SHARE_FIELDS`. A new field fails the test until it is added to the list on purpose.
- **Hidden bookings.** A booking with its itinerary tick off contributes no stop, no leg and no journey.
- **Existing exclusions kept.** `documentFactsPrivacy.test.js` and the `bookings`/`ownerId` assertions stay and pass unchanged.
- **Journeys.** The public `journeys` for the London fixtures match `deriveJourneys` on the same bookings; a journey with a hidden leg is handled as `planTimeline` already does (a missing leg leaves the stops alone).
- **Wording parity.** A test that the shared page's journey, arrival and transit text come from the same functions as Plan's.
- **Outline.** Unit tests on the day-row sentence and the city grouping: journey day, arrival day, transit day, places only, empty day, a city revisited.
- **Components.** Render tests: a closed day renders no `<img>`; folded legs render no row; an untimed place shows no time; no edit control is in the document.
- **Old bundle.** The response still carries every field the current page reads (F-42-8).
- **Browser.** The acceptance scenario at 375px and desktop, one pass offline. Green tests are not the proof.
- **Cost.** A test that building the public response makes no provider or model call (it runs under `tests/setup/noNetwork.js`).

## 8. Affected files (expected)

- `backend/src/services/share.js`, `backend/tests/collaboration.test.js`, a new `backend/tests/sharePrivacy.test.js`
- `frontend/src/pages/ShareViewPage.jsx`, new `frontend/src/components/share/*`
- `frontend/src/components/timeline/JourneyRow.jsx`, `StopCard.jsx`, `TransitStop.jsx` (read-only faces extracted, behaviour in Plan unchanged)
- `frontend/src/App.jsx` or `context/AuthContext.jsx` (no auth calls on the share route)
- `frontend/src/components/collaboration/ShareLinkCard.jsx` (the notes line, if ruled)
- `docs/superpowers/mockups/plan42-share-page.html`, `docs/DECISIONS.md`, `docs/ENGINEERING.md`
