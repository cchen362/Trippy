# Implementation Plan 41 — Today Redesign

**Status:** 2026-12-22 — **W0, W1, W2 and W3 complete. W2 and W3 merged to main and DEPLOYED 2026-12-22 at `a3a2486` with migration 042 (W4). The production pass on a throwaway trip passed 2026-12-22, offline step not run (W4). PLAN CLOSED; F-41-50 and F-41-51 were fixed and deployed at `e262c8c`; F-41-50 has not been seen on a live trip in production.** The owner ruled all eight questions on 2026-12-22 (D-41-1 … D-41-8, §4), and D-41-7 was clarified the same day (anything with a time passes by the clock); the mockup `docs/superpowers/mockups/plan41-today.html` is what W3 builds against. Two rulings are the owner's own change to the first recommendation: Plan order leads (D-41-3) and a place can be ticked off (D-41-7), which adds migration 042.

**Origin.** Owner ruling D-40-36 (2026-12-22): Today should show a journey as Plan does. On reflection the owner asked for a wider look, because Today predates most of what Trippy now knows and he has never seen it: the tab exists only while a trip is live.

**Scope in one sentence:** Today becomes the screen that knows where you are in the day, on a travel day as well as an ordinary one, using what Trippy already holds (journeys, named booking details, document conditions, stop notes, pins and photos), with no new provider call and no model call.

**Not in scope.**
- No change to what a journey is (D-40-1, D-40-10) or to Plan, Logistics or the Map.
- No offline saving. A tick (D-41-7) needs signal, like every other write in Trippy.
- No tick in Plan, in the public share or over the MCP.
- No editing on Today. Stops are edited in Plan and bookings in Logistics.
- No new flight-status behaviour. The status check stays a refresh on demand with its 10-minute cache (Plan 3 D6).
- No live position, no gate push, no notifications.
- No model call, and no facts in any place D-37-7 keeps them out of.
- No change to when a trip counts as live, except what Q-41-8 rules.

---

## Bottom line, in plain language

**What Today is now.** While a trip is running, the first tab is Today instead of Trips. It shows one framed card for the next thing that has a time, a plain list of the rest of the day, tonight's hotel and one line about tomorrow. It was built in Plan 3, before journeys, booking details, document conditions and stop photos existed, and it uses none of them.

**What that looks like on your London trip** (screenshots in §2):
- At 19:30 on the day you leave, the card says `FLIGHT · 21:00 · EK 355 · DEMO01`. It does not say London, Terminal 1, Business or Seat 23K. Plan says all of that for the same flight.
- Underneath: "Tomorrow starts at 03:10 — EK007". Your connection in Dubai is presented as tomorrow's first appointment.
- At 22:30, an hour and a half into the flight, Today says "Free day — nothing on the clock."
- On the day you land it leads with the hotel and never mentions that you are arriving from Singapore.
- Navigate on the flight card, before you leave home, opens Dubai airport.

**What changes.**
- A travel day reads as one journey that moves through its phases: before you leave, on the way, between flights, landed.
- The focal block shows what you need for the thing in front of you: terminal, seat, the stop's note, the place's photo.
- Deadlines and conditions from your documents that matter today appear on Today.
- Today keeps the time of the place you are in, not the time your phone happens to show.
- Tonight and tomorrow become one quiet line each, and nothing is shown twice.
- You tick a place when you are finished with it, and Today moves to the next one in your Plan order. The next fixed time stays on screen so you cannot lose it.

**Cost.** One additive migration (042: when a stop was ticked, D-41-7). No new paid call. One additive, derived field on the trip read (a time zone per day) if Q-41-2 is ruled yes. The Today model is rewritten and its 15 tests replaced; five small components are replaced. A mockup is approved before any build.

---

## 1. Validated facts (do not re-derive)

Read from the code at `5b34a29` on 2026-12-22.

**How Today appears**
- **F-41-1.** A trip is live when the device's local date is within its start and end dates, nothing else (`frontend/src/utils/tripStatus.js:6-10`). `TripPage.jsx:143` computes it and passes `live` to the outlet context (`:197`) and to `BottomNav` (`:243`).
- **F-41-2.** While live, the nav's first slot is Today in place of Trips (`components/nav/BottomNav.jsx:33-35`), and a trip card opens `/today` instead of `/plan` (`components/trips/TripCard.jsx:20`). A trip that is not live redirects `/today` to Plan (`pages/TodayTab.jsx:25`). The header's "← Trips" link is the only way back to the trip list while live.

**What Today reads**
- **F-41-3.** `TodayTab` reads `trip`, `days`, `bookings` and `live` from the outlet context (`TodayTab.jsx:14`). It does not read `journeys`, which the same context already carries (`hooks/useTrip.js:63`), and it does not load document facts.
- **F-41-4.** It calls `useMapData` (`TodayTab.jsx:15`), which requests `/api/trips/:id/map-data` (`services/mapApi.js:5`), only to learn the day's map provider for Navigate links.
- **F-41-5.** Offline, the service worker caches `/detail`, `/map-config`, import files and attachments (`frontend/vite.config.js:62-135`). Its comment says the `/map-config` cache exists for Today offline, but Today requests `/map-data`, which is not cached, and `/facts` is not cached either. So with no signal Today still draws from the cached trip, but the day's map provider is unknown; `NavigateIcon` then depends on each stop's own country and draws nothing when that is unknown too (D-24-7). *Read from code; W0 confirms it in a browser with the network off.*
- **F-41-6.** The screen re-reads the clock every 60 seconds (`TodayTab.jsx:18-21`).

**How Today decides what to show** (`frontend/src/utils/todayModel.js`, 215 lines, 15 tests in `todayModel.test.js`)
- **F-41-7.** "Today" is the device's local date (`todayModel.js:100`, `TodayTab.jsx:27`). The trip's own time zone plays no part.
- **F-41-8.** An anchor is a stop with a time, or a non-hotel booking that starts today and has no stop (`:110-143`). A booking counts only on its departure date, never its arrival date (`:94-98`).
- **F-41-9.** An anchor linked to a booking is judged "passed" against the booking's own time zone (`:155-156`, Plan 3 D1). A stop with no booking is judged against the device's clock (`:157`).
- **F-41-10.** The hero is the next anchor that has not passed; with none left it is tonight's hotel; with no hotel it is the sentence "Free day — nothing on the clock." (`:183-191`, `TodayTab.jsx:57-60`).
- **F-41-11.** A stop with no time collapses into "N earlier stops" only when a timed anchor placed after it has passed (`:193-209`). Otherwise it is listed under the hero, even when the hero is hours later in the day.
- **F-41-12.** "Tonight" is the hotel whose stay covers today, from check-in up to the night before check-out (`:34-46`). Check-out day itself has no hotel and check-out is never an anchor.
- **F-41-13.** "Tomorrow starts at…" is the earliest timed stop or booking on tomorrow's date (`:60-81`), whatever it is.
- **F-41-14.** A journey's later legs are ordinary stops to this model. `planJourneys.js` folds them in Plan (D-40-11) and says they keep their place "in map and Today order" (`components/timeline/planJourneys.js:83-84`).

**What Today draws** (`frontend/src/components/today/`)
- **F-41-15.** `HeroCard.jsx`: a gold-bordered gradient card with a gold eyebrow (the raw stop or booking type: `TRANSIT`, `FLIGHT`, `BOOKED`, `FOOD`), the time, the title, a gold confirmation reference, a gold Navigate circle, a gold Ticket button and the flight status pill. That is five gold elements in one component; the design rule is one.
- **F-41-16.** The title is the booking's or stop's stored title (`HeroCard.jsx:35`), so a flight reads "EK 355". No origin, destination, terminal, seat, cabin, note or photo is read anywhere in the folder.
- **F-41-17.** Ticket opens `documents[0]` only (`HeroCard.jsx:19`).
- **F-41-18.** The flight status pill looks the flight up when the card mounts unless a result under 10 minutes old is in `sessionStorage` (`StatusPill.jsx:84-96`). Seen in the screenshots: "CHECKED 19:30" with no tap. Each first sight of a flight hero is one AeroDataBox request.
- **F-41-19.** `TodayTab.jsx:73` hides the Tonight card only when the hero's kind is `hotel`. On check-in day the hotel is the hero as a *stop*, so the hotel shows twice (screenshot 4).
- **F-41-20.** No row is tappable. Nothing on Today opens the booking sheet, a stop's note or the document list.
- **F-41-21.** Navigate on a booking's stop opens that stop's pin, and a transport booking's stop is pinned at its destination (D-40-31). So Navigate on a flight that has not left yet opens the airport you are flying to.
- **F-41-22.** Layout is one column, `max-w-xl` (`TodayTab.jsx:39`); desktop is the same column, centred.

**What the rest of the app now holds that Today could use**
- **F-41-23. Journeys.** `journeys` on `/detail`: per journey `legIds`, `origin`, `destination`, `departsAt`, `arrivesAt`, `minutes`, per-leg minutes and `layovers` (place, minutes) (`backend/src/services/journeys.js:60-80`).
- **F-41-24. Plan's journey wording** is pure functions of days, bookings and journeys: `planTimeline` (host row, folded stops, arrival and transit lines per day), `journeyRowText`, `arrivalLineText`, `transitLineText` (`components/timeline/planJourneys.js`). The transit line already says "In transit · On the way to London · Lands 07:10 tomorrow."
- **F-41-25. Named details** per booking type (seat, cabin, arrival terminal, baggage, room type, note…) through `namedDetailsOf` (`utils/bookingDetails.js`); departure terminal in `terminalOrStation`; resolved `airlineName` on the booking.
- **F-41-26. The booking sheet** takes `booking`, `journey`, `bookingsById` and callbacks and sits on `ModalShell` (`components/logistics/BookingSheet.jsx:62`); it can be opened from any tab.
- **F-41-27. Document facts.** `useDocumentFacts(tripId)` gives facts by booking; `dueLines` gives deadlines still ahead, ordered, with a countdown (`components/logistics/dueLines.js`, D-37-6); `cardConditionLines` gives a booking's condition lines (`cardConditions.js:4`). Fact times carry a zone when one is known (D-37-10). Facts are private to the signed-in app (D-37-7); Today is inside it.
- **F-41-28. Stops** carry `note`, `duration`, a stored photo with attribution, a pin with its coordinate system, and a country code. Today uses the pin only.
- **F-41-29. Time zones.** A booking stores `originTz` and `destinationTz`. A stop and a day store none. The backend already has `geo-tz` and `countryZone` (`backend/src/services/factZone.js`) for giving a zone to a place.
- **F-41-30. The co-pilot** already accepts `today` as a screen context (`utils/copilotContext.js:1`) and stamps each message with the time it was sent.

**How the screenshots were made**
- **F-41-31.** A throwaway copy of the London trip (the Plan 40 fixture data plus a few London stops) was inserted into the dev database by script, with no provider call, and the browser's clock was replaced in the page so the trip read as live. The trip, its session and the login page were deleted afterwards; the dev database holds the same seven trips as before. Production was not touched. The browser's zone stayed Singapore throughout, which is what a phone in flight mode does.

**W0 results (2026-12-22)**
- **F-41-32. Offline, Navigate disappears for any stop with no country of its own.** `/map-data` and `/facts` match none of the service worker's cached routes; `/detail` and `/map-config` do. With the day's map config missing, `resolveDeepLinkTarget` returned `null` for a pinned stop with no `countryCode` and a Google target for one with `GB` (run against the real function). In the dev Chengdu trip every stop has a null country, so offline there Today would show no Navigate at all. This confirms F-41-5 by executing the code; it was not run in a browser with the network off, because the dev server registers no service worker.
- **F-41-33. Plan's journey wording can be used by Today as it is.** `planJourneys.js` imports no React and ran under plain Node against `londonFixtures.js`: `journeyRowText` gave "Singapore to London / Lands 07:10 on Sunday. One stop in Dubai, 2h 10m. / T1 · Business · Seat 23K", `transitLineText` "On the way to London / Lands 07:10 tomorrow.", `arrivalLineText` "London / From Singapore, by way of Dubai." Nothing needs to move; Today's new phase wording ("In the air", "In Dubai") is added beside these functions.
- **F-41-34. Production holds departure coordinates for 2 of 9 transport bookings** (read-only, 2026-12-22: 6 trips, 41 days, 21 bookings). The two are flights that came from Lookup Flight. The five flights with no lookup, which include all four London flights, and both trains hold none. All nine hold an origin time zone. Trippy already bundles an airport list keyed by IATA code for zone and city (`frontend/src/utils/airports.js`); it carries no coordinates.
- **F-41-35. Production holds document facts for 1 of 21 bookings**: one hotel, 24 facts, of which 2 are deadlines and 4 are windows. No flight or train has a fact, because their documents were never sent to Trippy (D-40-35). On today's data §3.6 would show something on one hotel only.
- **F-41-36. The day-zone rule as first written was wrong on travel days, and is corrected in §3.5.** "The day's first pinned stop" gave 23 January the zone of Dubai, because a flight's stop is pinned where it lands. With the corrected order (hotel that night, a journey landing that day, a journey leaving that day, the first pinned stop that is not a booking's, a single-zone country, the previous day's zone), all 41 production days get a zone: 33 from the hotel, 3 from a landing, 2 from a departure, 1 from a stop, 2 from the previous day. The London trip reads Singapore on the 23rd, London on the 24th to 28th and Singapore on the 29th. The two days that needed the previous day are in China, which has more than one zone and so cannot be answered from the country alone.

---

## 2. What Today looks like now (375px)

All nine are the London trip: EK 355 + EK 007, Singapore to London by way of Dubai, on booking DEMO01; Citadines Barbican; EK 010 + EK 352 home.

| # | When | Screenshot | What it shows |
|---|---|---|---|
| 0 | Sat 23 Jan, Plan tab, for comparison | [plan](../mockups/plan41-today-as-built/375-0-plan-same-day-for-comparison.jpg) | "Singapore to London. Lands 07:10 on Sunday. One stop in Dubai, 2h 10m. T1 · Business · Seat 23K" |
| 1 | Sat 23 Jan 16:00, before the car | [1](../mockups/plan41-today-as-built/375-1-departure-day-1600.jpg) | Card: `TRANSIT 18:15 Car to Changi`. Row: `21:00 EK 355`. "Tomorrow starts at 03:10 — EK007" |
| 2 | Sat 23 Jan 19:30, at the airport | [2](../mockups/plan41-today-as-built/375-2-departure-day-1930.jpg) | Card: `FLIGHT 21:00 EK 355 DEMO01`, Navigate, "No status yet · checked 19:30" |
| 3 | Sat 23 Jan 22:30, in the air | [3](../mockups/plan41-today-as-built/375-3-in-the-air-2230.jpg) | "2 earlier stops. Free day — nothing on the clock." |
| 4 | Sun 24 Jan, on EK 007, phone still on Singapore time | [4](../mockups/plan41-today-as-built/375-4-arrival-day-mid-flight.jpg) | Header "London". Card: `HOTEL 09:30 Citadines`. Then lunch, Tate, dinner, and the hotel again as Tonight |
| 5 | Tue 26 Jan 08:00, an ordinary day | [5](../mockups/plan41-today-as-built/375-5-ordinary-day-0800.jpg) | Card: `BOOKED 09:30 Client workshop`. Two untimed places, dinner at 19:00, Tonight |
| 6 | Tue 26 Jan 14:00 | [6](../mockups/plan41-today-as-built/375-6-ordinary-day-1400.jpg) | Card jumps to `FOOD 19:00 Dishoom`. The two places for the afternoon sit below it |
| 7 | Tue 26 Jan 21:30 | [7](../mockups/plan41-today-as-built/375-7-ordinary-day-2130.jpg) | "4 earlier stops". Card: Tonight, the hotel |
| 8 | Thu 28 Jan 15:00, the day you fly home | [8](../mockups/plan41-today-as-built/375-8-return-day-1500.jpg) | Card: `FLIGHT 20:25 EK010`. One place. "Tomorrow starts at 10:05 — EK352". Check-out at 11:00 was never shown |
| 9 | Fri 29 Jan, between flights in Dubai | [9](../mockups/plan41-today-as-built/375-9-return-connection-day.jpg) | Header "Singapore". Card: `FLIGHT 10:05 EK352`, a Dubai time with no zone |

### Findings

| Id | Severity | What you would see | Root cause |
|---|---|---|---|
| S-41-1 | High | A connection reads as two unrelated flights, the second one "tomorrow's start" (1, 2, 8) | Today never reads `journeys` (F-41-3, F-41-13, F-41-14) |
| S-41-2 | High | In the air, Today says "Free day" (3) | A booking exists to the model only at its departure instant; nothing is "in progress" (F-41-8, F-41-10) |
| S-41-3 | High | The day you land has no arrival; it opens on the hotel (4) | Bookings never anchor on their arrival date (F-41-8); Plan's arrival line is not used |
| S-41-4 | High | The flight card holds less than Plan's text row for the same flight: no route, terminal, cabin, seat (2 against 0) | The card reads only title, time and reference (F-41-16) |
| S-41-5 | High | Navigate before departure opens the destination airport (2) | A transport stop is pinned where it lands (F-41-21) |
| S-41-6 | Medium | With the phone on home time, London stops count as passed eight hours early, and "today" can be the wrong date | Unbooked stops and the date itself use the device clock (F-41-7, F-41-9) |
| S-41-7 | Medium | At 14:00 the card shows dinner at 19:00, above the two places you would visit first (6) | The hero is pulled out of day order; untimed stops are never "next" (F-41-10, F-41-11) |
| S-41-8 | Medium | The hotel twice on check-in day (4) | The duplicate guard checks the hero's kind, not its booking (F-41-19) |
| S-41-9 | Medium | Check-out day never says "check out by 11:00" (8) | Check-out is not an anchor (F-41-12) |
| S-41-10 | Medium | A note such as "Level 31, ask for reception pass" is not on Today; nothing can be tapped (5) | Notes, photos, sheet: none are read (F-41-16, F-41-20) |
| S-41-11 | Medium | Nothing from your documents: no deadline due today, no check-in window, no baggage allowance | Facts are not loaded (F-41-3) |
| S-41-12 | Medium | A time in another zone is shown bare (9); the header names the day's city while you are elsewhere (4, 9) | No zone label; the header is the day's seeded geography |
| S-41-13 | Low | Five gold elements on one card; transport drawn as a card after D-40-19 chose text for Plan | F-41-15 |
| S-41-14 | Low | Offline, Navigate may be missing | `/map-data` is not cached (F-41-5) |
| S-41-15 | Low | A status lookup is spent every time a flight card first appears | F-41-18. Existing behaviour under Plan 3 D6; kept, but only for the leg in front of you |

The ordinary day (5, 6, 7) is the part that works: one clear next thing, the rest listed, the hotel at the end. The redesign keeps that shape.

---

## 3. Design

### 3.1 Purpose

> **Today tells you where you are in your day: what is happening now, what comes next and what you need for it, without opening another tab.**

Plan is the whole trip, for arranging. Logistics is the paperwork, for looking things up. Today is one day, for living it, read on a phone in one hand.

### 3.2 The screen, top to bottom

1. **Header.** Weekday, day n of N, and where you are. On an ordinary day that is the day's place. While a journey is under way it is the journey ("Singapore to London").
2. **Now.** One focal block for the thing in front of you: a framed panel in the obsidian material (D-41-1), the only block on the screen with weight.
   **Next fixed time.** One line directly under it, whenever Now is not itself the next thing with a clock time (D-41-3).
3. **Due today.** At most one line, only when a deadline from your documents falls today or within the next 24 hours (§3.6).
4. **The rest of the day**, as text on a rail in Plan's language: time, label, name, one line of body. Earlier items collapse as they do now.
5. **Tonight.** One line: the hotel, its Navigate, and "Check-in from 15:00" on the day you arrive.
6. **Tomorrow.** One line, journey-aware.

Nothing appears twice. A booking that is the Now block is not also a row or the Tonight line. The one deliberate repeat is the next fixed time (D-41-3): it is named on its line under the Now block and keeps its own row in the day's order.

### 3.3 A live journey, phase by phase

The phase is worked out from the journey's legs and the trip's clock (§3.5). The wording reuses `planJourneys.js` so Plan and Today cannot drift.

| Phase | When | Now block reads | Actions |
|---|---|---|---|
| **Before you leave** | Today is the departure date, first leg not yet departed | `EMIRATES · EK 355 + EK 007` / **21:00** · *in 1h 30m* / *Singapore to London* / "Lands 07:10 on Sunday. One stop in Dubai, 2h 10m." / `T1 · BUSINESS · SEAT 23K` | Navigate to the departure airport (D-41-4), Ticket, Status for EK 355, tap for the sheet |
| **On the way** | Between a leg's departure and its arrival | `IN THE AIR · EK 355` / *On the way to Dubai* / "Lands 01:00 Dubai time. Then 2h 10m in Dubai before EK 007." / `SEAT 23K` | Ticket, tap for the sheet |
| **Between legs** | Between one leg's arrival and the next leg's departure | `IN DUBAI · 2H 10M` / **03:10** · *in 1h 45m* / *EK 007 to London* / "Lands 07:10 London time." / `T3 · BUSINESS · SEAT 23K` | Ticket, Status for EK 007, tap for the sheet |
| **Landed** | After the last leg arrives, until the next anchor passes | Arrival line as text: `ARRIVED 07:10 · EK 007` / *London* / "From Singapore, by way of Dubai." / `T3`. The Now block moves to what is next: the hotel, with "Check-in from 09:30" | Navigate to the hotel |

- A one-leg journey has the same phases without "between legs".
- Trains, buses and ferries use the same phases with their own words ("On the train", station for terminal), as `journeyRowText` already does.
- **Folded legs.** The later legs' stops never draw as rows of their own (D-40-11). They are still stored, and the Map is unchanged.
- **A day wholly in transit** (neither departure nor landing date) is the "on the way" phase all day; the rest of the day is empty and the screen says so in one line.
- **Seat and terminal follow the leg in front of you**, not the whole journey: before EK 355 it is T1 and its seat; between legs it is Dubai's terminal and EK 007's seat. D-40-32's "Seat 12K on EK 010" form is not needed, because one leg is in focus at a time.
- **The arrival line** is the same text Plan draws (`arrivalLineText`), with the arrival terminal when Trippy holds it (D-40-5: nothing when it does not).

### 3.4 An ordinary day (D-41-3, D-41-7)

**What is "now".** The day is read in Plan order. Now is the first item that is neither ticked nor passed:
- **Anything with a time passes by the clock, at its own time** (owner ruling 2026-12-22, part of D-41-7: "otherwise it's going to turn into a chore ticking off places even though the time had obviously passed"). That is a booking's own stop, a journey, a check-out, and any stop with a time, a place or a ride alike. A booking's stop, a journey and a check-out carry no tick.
- A place with a time can also be ticked before its time, if you are done early. Once its time has passed it is in "earlier" with or without a tick, so at 19:05 Now is already whatever follows dinner.
- A place with no time is the only thing that waits for you: it passes when you tick it, or when a fixed time placed after it in the day has passed (the rule Today has now, F-41-11).

**The next fixed time is always on screen.** When Now is not itself the next thing with a clock time, one line sits directly under the Now block: `NEXT FIXED TIME · 19:00 · Dishoom King's Cross · in 5h`. Its countdown is cream, and gold when under an hour away; in that state the Now block's own eyebrow is not gold.

**The tick.**
- A quiet "Done" control on the Now block when it is a place, and a quiet check on each place row. Never gold, never on a booking's stop, a journey, an arrival line, the hotel or the Tonight line.
- Ticking stores the moment on the stop (`done_at`, migration 042). Today moves to the next item at once; nothing else changes. The "earlier" list shows a ticked place with its time ("done 15:30") and lets you undo it.
- Never ticking breaks nothing: the clock rules above still fold the day away.
- The tick is Today's alone. Plan draws nothing for it, the public share never sends it, MCP `get_trip` does not carry it, and it is in neither `computeTripFingerprint` (which reads `id`, `time`, `booking_id`; `services/itineraryOps.js:577-588`) nor `computeItineraryFingerprint`, so a tick never makes a co-pilot proposal or an MCP draft stale.
- A tick is a write, so it needs signal. Offline it fails with the app's usual message and stays unticked.
- A collaborator on the trip sees the same ticks; the trip is shared.

**The rest.**
- Now gains what the thing holds: a place's stored photo (reused, never fetched, D-41-5), its note and expected duration; a booking's named details.
- **Check-out** is an anchor on check-out day: `CHECK OUT BY 11:00 · Citadines` (S-41-9).
- **Tonight** is one line of text. On check-in day it reads "Check-in from 15:00".
- **A day with nothing timed** says "Nothing fixed today." and leads with the first unticked place.
- **After everything has passed**, Now is tonight's hotel, as today.

### 3.5 The trip's clock

Every "now", "passed" and "today" is decided on the trip's clock, not the phone's (D-41-2):
- A booking's times are instants in the booking's own zones (already true, F-41-9).
- A stop with no booking is timed in its day's zone. The day's zone is new, derived and never stored. In order (corrected by W0, F-41-36): tonight's hotel's zone; the zone where a journey lands that day; the zone a journey leaves from that day; the zone of the day's first pinned stop that is not a booking's own (`geo-tz`); the day's country when it has a single zone (`countryZone`); the previous day's zone. Only a trip whose first day answers none of these falls back to the phone's clock.
- "Today" is the trip day whose date is the current date *in that day's zone*.
- A time is shown in the place's own time, as everywhere else in Trippy. It carries a zone label ("Dubai time") only when that zone differs from the zone of the place you are in.
- This adds one additive field, `timeZone`, to each day on `/detail`, computed beside `deriveDayGeo`. No migration.

### 3.6 Conditions and deadlines

- **Due today:** `dueLines` filtered to deadlines within the next 24 hours of the trip's clock, one line, same wording and countdown as the Logistics Due strip (D-37-6). Absent when there is none.
- **On the Now block:** when it is a booking, up to two of its condition lines from `cardConditionLines` (for example "Check-in · from 15:00", "Baggage · 40 kg"). The full list stays in the sheet (D-37-5).
- Facts load through `useDocumentFacts`, which already degrades quietly on failure. The "Reading…" row (D-37-15) is not shown on Today; a document being read is Logistics' business.
- The display never filters a fact by its content (D-37-14); Today chooses by kind and time only.
- `/facts` is added to the service worker's cached reads so conditions survive a flight (W0 confirms the cache rule; facts stay private and authenticated).

### 3.7 Navigate

- A place: its pin, as today (`NavigateIcon`, D-24-7).
- A journey you have not started: the airport it leaves from, from coordinates added to the bundled airport list (D-41-4, `frontend/src/utils/airports.js`). A train: its station pin when the booking holds one, otherwise no Navigate.
- A journey under way: no Navigate.
- Landed: the next place, usually the hotel.
- The day's map provider comes from `/map-config`, which is already cached offline, in place of `/map-data` (S-41-14).

### 3.8 Tapping

- The Now block or a row for a booking opens the booking sheet with its journey (F-41-26). Editing from that sheet behaves as it does in Logistics.
- A row for a place opens in place to show its note, photo and duration. No edit controls.
- Ticket lists every document of the leg in focus, not only the first (S-41-10, F-41-17).

### 3.9 Material and type

- Playfair Display italic for place and journey names, Cormorant Garamond for body, DM Mono for labels and times. Tokens from `index.css` only.
- Gold once per component: on the Now block it is the countdown, or the eyebrow when the thing has no time. The tick is never gold. The reference, Navigate and Ticket are quiet (`tone="quiet"` exists on `NavigateIcon`).
- The hero's hand-written gradient, glow and text shadows go. The Now block's frame is the obsidian material (`--obsidian-surface`, `--obsidian-border`, D-41-1).
- Desktop is the same column, wider, with the rest of the day beside the Now block from 1024px.
- The clock still ticks once a minute; a phase change swaps content without animation beyond a fade that respects reduced motion.

---

## 4. Owner questions

**All eight were ruled by the owner on 2026-12-22.** The rulings are below and in `docs/DECISIONS.md`; the questions as they were put are kept under them for the record.

| Ruling | Question | What was ruled |
|---|---|---|
| **D-41-1** | Q-41-1 | One framed obsidian panel for whatever is now. As recommended. |
| **D-41-2** | Q-41-2 | The trip's time, not the phone's. As recommended. |
| **D-41-3** | Q-41-3 | **Plan order leads**, and the next fixed time is always on screen. Owner's change: the first recommendation was that the clock leads. |
| **D-41-4** | Q-41-4 | Navigate to the departure airport, from coordinates added to the bundled airport list. As recommended after W0. |
| **D-41-5** | Q-41-5 | A photo on the Now block only, for a place. As recommended. |
| **D-41-6** | Q-41-6 | One Due line within 24 hours, at most two condition lines on the Now block. As recommended. |
| **D-41-7** | Q-41-7 | **A place can be ticked off.** Owner's change: the first recommendation was no tick. His reason: finishing place A and opening Trippy to find place B is the natural moment to tick A, and it lets Today follow Plan order. |
| **D-41-8** | Q-41-8 | A throwaway trip for the production pass. As recommended. |

### Q-41-1 — Is the "now" block a framed panel, or text like Plan?

- **Plain language.** The thing in front of you needs to stand out. It can be the one framed block on the screen, or it can be text set larger than the rest, with no box at all.
- **Example.** At 19:30 on 23 January: "Singapore to London · 21:00 · in 1h 30m · T1 · Business · Seat 23K" either inside one dark panel, or as large type at the top of the rail.
- **Implication.** You chose text over boxes for transport in Plan (D-40-19) because it looked cleaner. A frame on Today would be the one exception; text keeps the two tabs in one language but gives the eye less to land on at a glance.
- **Recommendation: one framed panel, for whatever is "now", transport or not.** Today is read in a second, often walking; one anchored block serves that. W1 draws both so you can rule by looking.

### Q-41-2 — Should Today keep the trip's time, or your phone's?

- **Plain language.** Today has to know what time it is. It can trust your phone, or it can work out the time of the place your trip says you are in.
- **Example.** You are on EK 007 with the phone in flight mode, still on Singapore time, reading 10:00. It is 02:00 in London. On phone time, Today believes Sunday is ten hours old and counts your 13:00 lunch at Borough Market as three hours away.
- **Implication.** Trip time is right in the air and on landing before the phone catches up. It costs one derived field per day and more care in the model. Phone time costs nothing and is wrong exactly on travel days.
- **Recommendation: the trip's time.** Travel days are the days Today matters most.

### Q-41-3 — When free time comes before the next fixed time, which leads?

- **Plain language.** Some places in your day have no time. Today can lead with the next thing that has a clock time, or with whatever is next in your Plan order.
- **Example.** Tuesday 14:00: the workshop is over, British Museum and Daunt Books are untimed, dinner is 19:00. Either Now is "Dishoom 19:00" with the two places listed as "Before 19:00", or Now is "British Museum".
- **Implication.** Leading with the clock means the thing you can miss is always on top, and it is what Today does now. Leading with Plan order reads more naturally but needs you to tell Trippy when you have finished a place (Q-41-7).
- **Recommendation: lead with the clock, and label the untimed places "Before 19:00".** No new input from you.

### Q-41-4 — Before you leave, where does Navigate take you?

- **Plain language.** Today's Navigate on a flight opens the airport you land at. Before departure you want the one you leave from.
- **Example.** 18:00 on 23 January: Navigate should open Changi, not Dubai.
- **Implication.** Trippy holds coordinates for the departure airport only when the flight came from Lookup Flight. Your London flights came from Edward and hold none. The choices: show Navigate only when the departure point is known; or add a small bundled table of airport coordinates; or leave Navigate off journeys.
- **W0 result (F-41-34).** Trippy holds the departure point for 2 of your 9 flights and trains. None of the four London flights has it. So "only when Trippy holds it" would leave Navigate off the journey on exactly this trip.
- **Recommendation, revised after W0: add coordinates to the airport list Trippy already bundles, and Navigate to the departure airport from it.** That list exists today for time zones and city names; coordinates would be generated once from a public-domain source, as the airline names were (D-40-6), not kept up by hand. It is not the name table D-40-30 declined: nothing is shown from it. Trains get Navigate only when the booking holds a station pin, and nothing otherwise (D-40-5). The cost is one generated data file of a few hundred airports and a test that the script reproduces it.

### Q-41-5 — Should Today show photos?

- **Plain language.** Your places have photos in Plan. Today shows none.
- **Example.** Tuesday 08:00: the Now block for a place could carry its photo behind the text, as a Plan card does.
- **Implication.** A photo makes the block taller and warmer; it costs no request because the stored photo is reused. Transport never has one.
- **Recommendation: yes, on the Now block only, and only for a place.** Rows stay text.

### Q-41-6 — How much of your documents' conditions belong on Today?

- **Plain language.** Trippy reads conditions and deadlines out of your documents. Today can show the ones that matter today.
- **Example.** At 16:00 on 23 January in Singapore, the Citadines free-cancellation deadline (24 Jan 00:00 London) would appear as "Due · Free cancellation · in 16h". On the hotel's Now block: "Check-in · from 15:00".
- **Implication.** Useful when it is right; a wrong fact is more visible here than in Logistics. Unverified image reads are shown as they are in Logistics.
- **W0 result (F-41-35).** Today only one of your 21 bookings, a hotel, has any conditions read from a document. Your flights have none, because Edward does not send their documents (D-40-35). This part of Today would be empty on most days until more documents reach Trippy.
- **Recommendation: one Due line for deadlines within 24 hours, and at most two condition lines on the Now block.** Everything else stays in the sheet. It is cheap to build on what Logistics already has, and it takes no space when there is nothing to say.

### Q-41-7 — Do you want to tick a place off?

- **Plain language.** Today works out what has passed from the clock. It cannot know you have finished an untimed place.
- **Example.** You leave the British Museum at 15:00. It stays listed until dinner passes at 19:00.
- **Implication.** A tick needs storing (a migration) and a new habit from you. Without it, untimed places linger.
- **Recommendation: no tick in this plan.** Revisit after you have used Today on a real trip.

### Q-41-8 — How do you see Today before a trip is live?

- **Plain language.** Today exists only during a trip, so you cannot check it in production until 23 January.
- **Example.** After the deploy, your production pass has nothing to open.
- **Implication.** Either a throwaway trip dated today, added for the pass and deleted after (no product change), or a lasting "preview this day" entry on an upcoming trip (a new feature, and one more thing to keep right).
- **Recommendation: a throwaway trip for the pass.** A preview is not needed once you trust the screen.

---

## 5. Waves

### W0 — Verification (no product code)

**Orchestrator:** Opus 5.5 at high effort, because every item is a read that the design depends on. No coding subagents.

1. Offline: with the dev app loaded and the network off, record what Today draws and whether Navigate survives (F-41-5).
2. Production, read-only: for every transport booking, whether departure coordinates are held (Q-41-4), and which fact kinds exist per booking (Q-41-6).
3. Day zone: run the proposed derivation (§3.5) over a production copy and list any day that ends with no zone.
4. Confirm `planJourneys.js` wording functions can be imported by Today unchanged, or name what must move to a shared module.

**Done when:** each item has a recorded result in this plan as F-41-32 onward, and any result that changes a recommendation is put back to the owner.

### W1 — Mockup (no product code) — COMPLETE 2026-12-22

`docs/superpowers/mockups/plan41-today.html`, linked from `mockups/index.html`. Built by one Sonnet subagent from §3 and reviewed by the orchestrator in a browser at phone width and at 1280px. The owner ruled Q-41-1 … Q-41-8 from it (D-41-1 … D-41-8) and the page was then settled to the rulings: the tick is drawn, Tuesday reads in Plan order with the next fixed time under the Now block, and the unchosen variants are marked "Not chosen".

### W2 — The model

**Orchestrator:** Opus 5.5 at high effort, because the "what is now" rule (clock, journey phase and tick together) is where this plan can go wrong. Sonnet A: the frontend model and its tests. Sonnet B: everything backend and the airport data. They share no file.

- **Sonnet A.** `frontend/src/utils/todayModel.js` rewritten as a pure function of days, bookings, journeys, facts and now: the trip's clock (D-41-2), the journey phase (§3.3), "now" by Plan order with ticks (§3.4, D-41-3, D-41-7), the next fixed time, anchors including check-out, folded legs, arrival and transit lines, due lines, tonight, tomorrow. Journey wording comes from `planJourneys.js` (F-41-33). A dev-only clock override (`import.meta.env.DEV`, absent from the production bundle) so a browser can be put at any moment of a trip.
- **Sonnet B.**
  - Migration **042**, additive: `stops.done_at TEXT NULL`. Proven in order on a copy of the dev database.
  - `PATCH /api/stops/:stopId` accepts `done` (true stamps the server's time, false clears it). Refused on a booking's own stop, like its other fields (D-39-20). The stop mapper returns `doneAt`. It is not added to `PUBLIC_SHARE_FIELDS`, MCP `get_trip` or either fingerprint; a test holds each of those.
  - `timeZone` per day on `/detail`, beside `deriveDayGeo`, in the order of §3.5.
  - Airport coordinates (D-41-4): a script in `backend/scripts/` generates them from a public-domain source into the data `frontend/src/utils/airports.js` reads, for the airports that list already names; a test fails if the file and the script disagree.

**Done when:** the model's tests cover every row of §3.3 and §3.4 on the London fixtures, including the phone on home time, a day never ticked and a day ticked out of order; migration 042 applies in order on a copy; backend and frontend suites pass; no component has changed.

**W2 result (2026-12-22, complete).** Built by Sonnet A (model) and Sonnet B (backend, airports), reviewed by the orchestrator. Backend 1740 tests pass (68 files), frontend 793 (73 files), `npm run build` passes, `git diff --check` clean. No file under `components/today/` or `pages/` changed.
- **The model.** `computeToday({ days, bookings, journeys, factsByBooking, now, deviceTz })` in `frontend/src/utils/todayModel.js`; its return shape is the JSDoc at the top of the file and is what W3 renders. 70 tests in `todayModel.test.js` on `londonFixtures.js` (`londonDays()`, `LONDON_FACTS`, additive), each run with the phone on Singapore and on Los Angeles time: every §3.3 phase on both journeys, the low-cost journey with no details, a one-leg journey, a day wholly in transit, every §3.4 rule including a day never ticked, ticks out of order and a timed place ticked early, Due, tonight, tomorrow, and a parity test against Plan's own wording functions. The passing rule is one function, `applyPassingRule`, under D-41-7 as clarified on main (db8b1e6). Phase wording sits beside Plan's in `planJourneys.js` (`onTheWayText`, `betweenLegsText`, `beforeDepartureText`, `focusLegMeta`, `legPlaceCity`).
- **The 15 Plan 3 cases.** Carried over: 1, 2, 3, 4, 4b, 5, 8, 10, 11, 12, 13, 14. Replaced: 6 by S-41-9 (check-out is an anchor); 9 by D-41-3 (Plan order, not a same-time tie-break). Re-expressed: 7 (below, F-41-39).
- **TodayTab.jsx still calls the Plan 3 signature**, so on this branch the Today tab does not render until W3 rewires it. W2 is not to be merged or deployed without W3.
- **Backend.** Migration 042 applied in order on a copy of the dev database: `_migrations` 41 → 42 rows, only `042_stop_done_at.sql` new; `stops` 66 rows before and after, no older column changed. The tick (`done` on `PATCH /api/stops/:id`) is one column write with no resolution or photo search, refused on a booking's own stop with the existing 409, and absent from the share, MCP `get_trip`, the co-pilot context (all three are field whitelists) and both fingerprints; `backend/tests/stopTick.test.js` holds each. `timeZone` per day comes from `deriveDayZone` (`services/dayZone.js`), computed in `getTripDetail` only; the London trip reads Singapore on the 23rd, London on the 24th to 28th and Singapore on the 29th, as F-41-36. The hotel-tonight rule was lifted out of `deriveDayGeo` into `activeHotelForNight` so the geography ladder and the day zone share it (geography output unchanged), and `bookingFieldsZone` lets a day and a fact read a booking's zone the same way.
- **Airports.** `backend/scripts/generateAirportCoordinates.mjs` wrote `frontend/src/utils/airportCoordinates.json` from Wikidata (P238 + P625, CC0): 146 of 146 listed codes, none missing, none on a clock different from its listed zone. `airportCoordinates(iata)` in `airports.js` reads it; `airportCoordinates.test.js` fails if the listed codes and the file disagree.

**W2 findings** (decided by the orchestrator under the rulings; each is in the model's code and tests):
- **F-41-37. Ipoh was listed under IPN, which is Ipatinga in Brazil.** The coordinate run showed it; Ipoh's code is IPH. Corrected in both `frontend/src/utils/airports.js` and `backend/src/utils/airports.js`. A booking carrying IPH now gets Ipoh's city and zone. Whether any stored booking carries IPN was not checked in production; one that does now gets no city or zone from the list, rather than Ipoh's.
- **F-41-38. Which day is "today" when zones jump.** Flying Singapore to London leaves hours that belong to neither date, and flying home gives hours both dates claim. Rule: while a journey is under way, today is the date where the journey is (in the air: the zone it left; between legs: the layover's). Otherwise the earliest day whose date is the current date in that day's own zone, and in a gap the latest day whose midnight has passed. This is what puts mockup frame d ("01:25 in Dubai") on Sunday.
- **F-41-39. Check-out and a booking with no stop are placed in Plan order** right after the last timed item at or before their time, or first in the day when none is. That is how check-out leads Thursday ahead of the untimed Columbia Road (mockup "Thu 08:30"). Plan 3's old case 7 changes with it: an untimed walk before a 14:00 hidden booking is not folded by that booking.
- **F-41-40. While a journey is under way there is no next-fixed-time line;** the journey block carries its own countdown (mockup frames c and d). A Plan transit line is not drawn on Today; a day wholly in transit is the "on the way" block with "Nothing else on the clock today."
- **F-41-41. The mockup's "T3" on the London arrival line is not in the data.** EK 007 holds no arrival terminal, so the arrival line shows none (D-40-5). The T3 between legs is EK 355's arrival terminal, used as the departure terminal of a connection that holds none of its own.

### W3 — The screen

**Orchestrator:** Opus 5.5 at high effort. Sonnet A: the Now block and its journey phases. Sonnet B: the rail with its ticks and undo, the next-fixed-time line, Due line, Tonight and Tomorrow. The orchestrator integrates `TodayTab.jsx`.

- Components in `frontend/src/components/today/` replaced to the approved mockup; `HeroCard`, `UpcomingRow`, `TonightCard`, `CollapsedRow` removed; `NavigateIcon` and `StatusPill` kept.
- Booking sheet, place expand, Ticket list, Navigate per §3.7, `/map-config` in place of `/map-data`, `/facts` cached.
- The tick goes through `stopActions` (`useStops`), whose failures already reach the page banner; it is not optimistic past a failed save.
- D-41-n markers stamped in the code they govern; `docs/ENGINEERING.md` gains a Today paragraph (its next-migration number already moved to 043 in W2).
- Wire `todayNow()` (`utils/todayClock.js`) into the screen's minute tick, then confirm `trippy.todayClock` is absent from `frontend/dist` (W2 proved the strip with esbuild only, because nothing imported the module yet).

**Done when:** the orchestrator has walked the London trip through every phase in a real browser with the dev clock at 375px and desktop, with the network off for one pass, and the screenshots sit beside the mockup frames.

**W3 result (2026-12-22, complete).** Built by Sonnet A (Now block) and Sonnet B (rail, lines), integrated and reviewed by the orchestrator. Frontend 838 tests pass (79 files), backend 1740 (no backend file changed in W3), `npm run build` passes, `trippy.todayClock` is absent from `frontend/dist` and `trippy-trip-facts` is in `dist/sw.js`.
- **The screen.** `pages/TodayTab.jsx` renders `computeToday` and nothing else decides: header, `NowBlock` (one obsidian panel, D-41-1), `NextFixedLine`, `DueLine`, then `TodayRail` (rows, the "n earlier" fold with "done HH:MM" and Undo) and `TodayLines` (Tonight, Tomorrow). From 1024px the rail and lines sit beside the Now column. Styles are one `Plan 41 W3 — Today` block in `index.css`, tokens only. `HeroCard`, `UpcomingRow`, `TonightCard` and `CollapsedRow` are gone; `NavigateIcon` and `StatusPill` gained an `action` variant for the Now block's action row (quiet, never gold, §3.9).
- **The clock.** A minute tick reads `todayNow()`. To make a dated trip live under the dev clock, `TripPage` passes `todayNow()` to `tripIsLive` (chosen over a separate preview switch: one line, and in production `todayNow()` is `new Date()`, so the live rule is unchanged). Trip cards on Trips Home still use the real date.
- **Reads.** Mounting Today requests `/detail` (already loaded by the shell), `/map-config` (cached, in place of `/map-data`, S-41-14), `/facts` (new NetworkFirst rule, F-41-32) and at most one status lookup for the leg in focus; `TodayTab.test.jsx` holds it. `useMapConfig` was unused and now returns `{ mapConfig, mapConfigByDay }`.
- **The booking sheet.** Logistics' sheet wiring (attachments, viewer, edit, delete with its expenses review, cost sheet) moved into `components/logistics/BookingSheetHost.jsx`, which both tabs render; Logistics behaves as before (its 15 tests pass). Today mounts it only after the first tap, so expenses and collaborators are fetched then and never at mount (verified in the browser's request log).
- **The tick** goes through `stopActions.updateStop(id, { done })`; the row moves only after the save returns, and a failure reaches the page banner.
- **Browser walk.** London trip inserted into the dev database by script (no provider call), walked with the dev clock at 375px through every §6 step, at 1280px for two frames, and offline once; then deleted, leaving the dev database with the same 7 trips and 5 sessions it had. Screenshots: `docs/superpowers/mockups/plan41-today-as-built-w3/` (`375-a` … `375-r`, `1280-*`, `375-offline-*`). All ten §6 steps pass: Navigate opens Changi before EK 355 and Gatwick before EK 010; the Ticket list shows both EK 355 documents and opens each; the tick and undo are real writes; at 18:20 the countdown is gold and the Now eyebrow is not.
- **Offline.** On a development-mode build under `vite preview`, the service worker held `/detail`, `/map-config` and `/facts`; with the browser offline a reload drew the same screen word for word, and a tick failed and stayed unticked.

**W3 findings:**
- **F-41-42. A train, bus or ferry gets no Navigate before departure.** No booking stores a departure-station pin, so §3.7's "station pin when the booking holds one" never applies yet. Flights navigate to the airport (D-41-4).
- **F-41-43. A place row opens to its note and duration, without the photo.** §3.8 lists the photo; D-41-5 (a photo on the Now block only) is the ruling, so the ruling was followed.
- **F-41-44. A zone label qualifies a clock time only.** The walk showed "Singapore time" beside "2h 10m to go" on EK 007; the label now draws only beside a time (fixed, with a test).
- **F-41-45. An offline tick's banner reads "Failed to fetch".** `TripPage`'s `reportError` shows `err.message` as it is, so every stop write that fails offline (Plan's too) shows the browser's wording rather than `friendlyError`'s "Can't reach Trippy right now". Pre-existing and shared with Plan. **Fixed in W3 on the owner's instruction (2026-12-22):** `reportError` now words every banner through `friendlyError(err, null, fallback)`, which gained the caller's fallback for an error with no status and no connection code. Offline, a tick now reads "Can't reach Trippy right now. Check your connection and try again." (re-run of the offline pass, screenshot `375-offline-tick-fails.png`); a server error still shows the server's message, as before. Plan's and the Map's failed saves get the same wording.
- **F-41-46. The desktop app's browser pane cannot register a service worker** (the fetch of `/sw.js` succeeds, registration fails). The offline pass ran in headless Chromium through Playwright instead.
- **F-41-47. Under the dev clock, "checked HH:MM" on Status and "done HH:MM" on a tick show the real time,** because the lookup and the server stamp the real moment. In production the two clocks are one.
- **F-41-48. The hotel's Now block can show two check-in times** when the booking (09:30) and its document (from 15:00) disagree. D-37-14 keeps the fact unfiltered; noted for the owner pass.
- **F-41-49. In the air on EK 007 the header reads "09:00 in Dubai",** the zone the leg left (F-41-38). It is the model's rule and unchanged; noted for the owner pass.

### W4 — Deploy and owner pass

**Orchestrator:** Sonnet 5.5 at medium effort; it is the deploy skill and a click-script.

**Done when:** deployed through the `deploy` skill with migration 042 applied and read back from `_migrations`, and the owner's production pass on a throwaway trip dated that day (D-41-8) has passed.

**Merge facts (checked 2026-12-22 against main at `ed7af8d`).** `refs/heads/claude/plan41-w3` (tip `a0ff661`) contains W2, so merging it brings W2 and W3 together. A dry-run merge conflicts only at the end of `frontend/src/index.css`, where main's Plan 42 `share-*` block and W3's `td-*` block were each appended; keep both blocks (no shared selector; Plan 42's plan says the same). `docs/ENGINEERING.md` and `backend/src/services/trips.js` auto-merge; after the merge, check `ENGINEERING.md` names **043** as the next migration. Main also holds Plan 42 W2 and W3, merged and not deployed, so the first deploy after this merge ships both plans.

**Status: COMPLETE 2026-12-22. Deployed at `a3a2486`.** `042_stop_done_at.sql` applied at startup and read back from `_migrations`; `stops.done_at` exists. Health `ok`. Test results and the backup are in Plan 42's W4 status. The Today screen was not exercised at deploy time.

**Production pass, run by the agent on the owner's request (2026-12-22, built-in browser at 375px, throwaway trip).** Passed: Now block with the next fixed time under it; two connecting flights as one journey; Tonight's "Check-in from 15:00"; tick, undo and tick again; Navigate links to the right pins; hotel and journey sheets; the public share response of the trip carries no tick and no reference, and its page renders. Not run: the offline step (the pane registers no service worker), and a flight phase other than before departure. The throwaway trip and its share link were then deleted on the owner's word (link 404, the six earlier trips intact).
- **F-41-50. The Tomorrow line words a check-out as a start.** With only a check-out the next day it reads "Starts at 11:00 with Test Hotel Fullerton." (`components/today/TodayLines.jsx` words every first item the same way). **Fixed and deployed 2026-12-22 at `e262c8c`:** it reads "Check out by 11:00 from <hotel>.", followed by "Then <thing> at 14:00." when tomorrow has a later timed thing that is not another check-out (a `checkout` kind of `tomorrow` in `todayModel.js`). Checked in the dev app at 375px with and without the later place.
- **F-41-51. Sign-in was refused after a few app loads.** `authLimiter` (20 per 15 minutes per address) covers all of `/api/auth`, so the status and session checks on each load spend the same allowance as password attempts; the sign-in form itself got "Too many requests". Pre-existing, not from Plans 41 or 42. **Fixed and deployed 2026-12-22 at `e262c8c` (D-41-9):** the limit, unchanged at 20 per 15 minutes per address, now counts only login, register and setup.

---

## 6. Acceptance scenario — London Business Trip

1. 23 Jan 16:00: Now is the car at 18:15; the journey is the next row, reading "Singapore to London"; no "Tomorrow starts at 03:10".
2. 23 Jan 19:30: Now is the journey, with T1, Business, Seat 23K and a countdown; Navigate opens Changi.
3. 23 Jan 22:30: "In the air · EK 355 · On the way to Dubai". Never "Free day".
4. In Dubai: "In Dubai", EK 007 at 03:10 with its terminal and seat.
5. On EK 007 with the phone on Singapore time: still "On the way to London"; no London stop has passed.
6. 24 Jan after 07:10 London: the arrival line, then the hotel as Now with its check-in time. The hotel appears once.
7. 26 Jan 08:00: Now is the workshop with its note. 14:00: Now is British Museum, with "Next fixed time · 19:00 · Dishoom" under it. Tick British Museum: Now is Daunt Books. 18:20 without ticking: Daunt Books is still Now and the 19:00 countdown is gold. 21:30: the hotel; British Museum reads as done, and undo brings it back.
8. 28 Jan morning: "Check out by 11:00". Evening: the journey home, "London to Singapore", Gatwick North.
9. 29 Jan in Dubai: "In Dubai", EK 352 with "Dubai time" where it differs.
10. Any day with the network off: the same screen from the cached trip.

## 7. Test strategy

- **Model:** unit tests on `todayModel.js` with `londonFixtures.js`, one per phase and per §3.4 rule, each also run with the device zone set away from the trip's. The 15 existing cases are re-expressed against the new shape, not deleted unexamined; each either carries over or is named as replaced by a ruling.
- **Backend:** `timeZone` per day against the geography fixtures, including a day with no zone.
- **Components:** render tests for the Now block per phase and for "nothing appears twice".
- **Parity:** a test that Today's journey wording and Plan's come from the same functions.
- **Browser:** the acceptance scenario with the dev clock, 375px and desktop, one pass offline. Green tests are not the proof.
- **Tick:** the route refuses a booking's stop; the tick leaves both fingerprints unchanged (asserted before and after); the public share and MCP `get_trip` responses do not carry it.
- **Migration:** 042 applied in order on a copy of the dev database, existing rows unchanged.
- **Cost:** a test that mounting Today makes no request beyond `/detail`, `/map-config`, `/facts` and the one status lookup for the leg in focus.

## 8. Affected files (expected)

- `frontend/src/pages/TodayTab.jsx`, `frontend/src/utils/todayModel.js` (+ test), `frontend/src/components/today/*`
- `frontend/src/components/timeline/planJourneys.js` (shared wording, moved only if W0 item 4 says so)
- `frontend/vite.config.js` (cached reads)
- `backend/src/services/trips.js` (day `timeZone`), `backend/src/services/stops.js` and `backend/src/routes/stops.js` (the tick), `backend/src/db/migrations/042_*.sql`, `backend/scripts/` (airport coordinates), their tests
- `frontend/src/utils/airports.js`, `frontend/src/hooks/useStops.js`
- `docs/superpowers/mockups/plan41-today.html`, `docs/DECISIONS.md`, `docs/ENGINEERING.md`
- As built in W3: `frontend/src/components/today/` (`NowBlock`, `nowBlockParts`, `NextFixedLine`, `DueLine`, `TodayRail`, `TodayRailRow`, `TodayLines`, `TodayBookingSheet`, `todayText`, tests), `frontend/src/components/logistics/BookingSheetHost.jsx`, `frontend/src/pages/LogisticsTab.jsx`, `frontend/src/pages/TripPage.jsx`, `frontend/src/hooks/useMapConfig.js`, `frontend/src/index.css`
