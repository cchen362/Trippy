# Trippy: Saved Places and "Shape my days" (brief for Plan 44)

Written 2026-12-27 against `main` at `9836a8a`. This is input for an implementation plan, not the plan itself. File references come from reading the code; confirm them before relying on them.

**Status, 2026-12-28:** the owner answered every question and changed one decision. Section 10 lists what no longer holds; read it before sections 3 to 8. The rulings are D-44-1 to D-44-5 in `docs/DECISIONS.md`.

**Mockup:** `docs/superpowers/mockups/plan44-saved-places.html`, approved by the owner as drawn on 2026-12-28 (D-44-6 to D-44-10). **Plan:** `docs/superpowers/plans/Implementation Plan 44 Saved Places.md`, which supersedes this brief wherever the two differ.

## Your task in this session

1. Read `docs/ENGINEERING.md` and `docs/DECISIONS.md`.
2. Recap your understanding in plain language, and challenge anything below that is wrong or weak.
3. Ask the owner the open questions (section 7), one or two at a time.
4. Make one standalone HTML mockup of the Phase 1 screens in the obsidian material, at 375px and desktop.
5. **Stop for the owner's review.** Write Plan 44 only after the mockup is approved. No product code in this session.

## 1. The idea

A traveller saves places they find interesting without deciding on a day. Later, Trippy turns those saves into a sensible itinerary, with reasons, as a proposal to review.

The itch: when AI plans a trip, it can put two neighbouring sights on different days, and the traveller has to spot and fix it.

## 2. Scenarios (owner-approved; these lead the design)

1. **Blank trip.** Dates and a pile of saves, no plan. Trippy spreads the saves across the days.
2. **Half-planned trip.** Some days have stops. Saves fill in around them.
3. **One loose day.** "Day 3 is thin, what have I saved nearby?"
4. **Leftovers.** What doesn't fit stays saved, with the reason. Shape can be run again after saving more.
5. **No trip yet.** Places saved for someday, seen in the account by destination.

Scenarios 1 to 3 are one feature with different amounts already fixed. Do not build three modes.

## 3. Decided by the owner

- **Phases.** 1: Save. 2: Shape (scenarios 1 to 4). 3: Account library (scenario 5), later. The Phase 1 design must let Phase 3 arrive without a data migration or rebuild.
- **Placed stops stay put.** Shape fills around them and never moves, retimes or removes them.
- **Day and visiting order, normally no times.**
- **Saves are private by default.** The saver chooses which to share with a trip.
- **How full a day is needs judgement, with reasoning.** It depends on the trip and the travellers. No single fixed default, and never "as many as fit".
- **Seat numbers and flight views are not part of this work.**

## 4. Phase 1: Save

**In scope**

- Save and unsave on a Discovery card, beside "Add to day".
- A Saved list inside the trip, showing the viewer's saves for that trip's destinations plus saves shared with the trip.
- Add a saved place to a day by hand from that list.
- Share or unshare a save with the trip.

**Storage principles**

- **A save belongs to a person and a destination, not to a trip.** A trip's Saved list is a view of it. This is what makes Phase 3 cheap.
- **Sharing is a separate link** between a save and a trip, so one save can be shared with one trip and stay private in another.
- **A save keeps its own copy of the place** (name, local name, coordinates, provider place ID, duration, hours, reason to go, photo query), plus an optional link to the catalogue row. The link must not cascade. Reasons:
  - The catalogue archives rows past a category cap (`enforceCategoryCap`), and a report suppresses a row for everyone.
  - Past migrations have deleted destinations, and their places cascade.
  - `lookupGroundedPlace` (`itineraryOps.js`) treats any row that isn't `active` as unusable, so a save that relies only on `placeId` could later fail to be added.
- **Place identity:** provider place ID when verified, otherwise destination plus normalised name. One save per person per place.
- **Destination identity** includes the country. Reuse the existing `canonicalGeoKey` and country rules; a name alone confuses homonyms such as the Georgetowns.
- Leave room for a save that did not come from Discovery (search, or a pasted name), without building it.

**Behaviour to settle in the plan**

- Adding to a day does not delete the save. The list shows it as "In trip" using the card's existing rule.
- What the viewer sees if a saved place is later reported as wrong or closed.
- What happens to shared saves when someone leaves the trip, or a trip is deleted. The person's own save must survive both.
- Saves never appear on the public share page, or in the trip details other people's MCP clients can read, unless shared with the trip.

## 5. The match idea: "you both saved this"

**The problem.** Private saves mean two travellers can save the same place without knowing.

**The tension.** Telling someone "another person saved this" breaks the promise that saves are private.

**Proposed rule (needs the owner's ruling, Q1).** Like a dating app, reveal only what is mutual:

- When two or more people on a trip have saved the same place, those people see each other's save on that place. People who haven't saved it are told nothing.
- When everyone on the trip has saved it, celebrate it: "Everyone saved this."
- The Saved list shows one card per place with the people on it, so duplicates become a signal of interest rather than clutter.
- Say this plainly once, the first time someone saves on a shared trip.
- Shape treats a match as a stronger wish to include the place.

Matching needs no extra storage: it is worked out from saves and trip membership. It can ship as a late wave of Phase 1, or be dropped without affecting the rest.

## 6. Phase 2: Shape (outline only, so that Phase 1 supports it)

**Split of work.** Code owns the facts, AI owns the judgement, and code checks the result.

| Step | Who | What |
|---|---|---|
| 1. Facts | Code | Which days are in which city, stops already placed, tonight's hotel, arrival and departure limits, distances between places, durations |
| 2. Judgement | AI | Which saves go together, on which day, in what order, how full each day should be, and what to leave out |
| 3. Check | Code | Every place is a real save, no fixed stop changed, no place used twice, right city on the right day, no obvious backtracking |
| 4. Review | Traveller | A proposal with a short reason per day, and a list of what didn't fit and why. Apply or reject |

**Inputs to the judgement.** `trips.pace`, interests and travellers are already stored and already feed Discovery ranking. Use them as the starting point, and allow a nudge in the traveller's words ("slow mornings", "keep Sunday light").

**Known constraints**

- **Reuse the proposal pipeline** (`copilotProposals.js`, `itineraryOps.js`), including its staleness check. Two gaps found:
  - The co-pilot's `add_stop` has no position. The MCP rule set has one, plus `order_day`. Shape needs its own rule set with position, and without remove, move or update.
  - `add_stop` is grounded by catalogue `placeId`. Shape must be able to ground on a save.
- **AI region lock (Plan 43).** While a person's AI is paused, Shape makes no Anthropic call for them. Saving, the Saved list and adding by hand must keep working. See Q3.
- **Opening hours are free text written by a model, not checked facts.** Mention them as "check hours"; never present them as certain.
- **Unverified places have no coordinates.** They must be listed as "couldn't place this", not guessed.
- **Straight-line distance is a rough guide.** Rivers, hills and metro lines matter. Start without a paid routing provider.
- **The README says Trippy is not a "route optimiser"** and does not silently rearrange an itinerary. The second part still holds, because this is a reviewed proposal. The first part needs new wording (Q4).

**Test before building.** Take one real past trip the owner planned carefully. Give the harness only its places and dates, then have the owner compare the result with the real plan. Keep the trip's details out of the repository, which is public. If the result needs heavy fixing, do not build Phase 2 on it.

## 7. Questions for the owner

- **Q1. The match rule:** adopt section 5's mutual reveal, or keep private saves fully silent? *Recommended: adopt it.*
- **Q2. How sharing works:** a share control on each save, or one "share my saves with this trip" switch plus exceptions? *Recommended: per save, with "share all" in the Saved list.*
- **Q3. Shape while AI is paused:** unavailable with a clear message, or a simpler grouping by distance with no AI? *Recommended: unavailable at first.*
- **Q4. README wording:** may "route optimiser" come off the "does not" list, replaced by "it proposes, you decide"?
- **Q5. Where the Saved list lives:** inside Discovery, or in Plan? *Recommended: inside Discovery first, with a way in from an empty day. Avoid a new bottom tab.*

## 8. Phase 1 is done when

- A place can be saved in one tap and found again on another device.
- A save survives its catalogue row being archived, suppressed or deleted, and its trip being deleted.
- A private save cannot be seen by another trip member through any screen, API, co-pilot answer or MCP tool, apart from the match rule if adopted.
- Two trips to the same city show the same person's saves without copying them.
- Everything works with AI paused.
- Phase 3 can be built by adding a screen and a trip-free way to save, with no change to how saves are stored.

## 9. Out of scope

Times and schedules, moving existing stops, paid routing, an account library screen, saving from social media, notifications, and voting beyond the match rule.

## 10. Rulings and corrections (2026-12-28)

**Owner rulings (D-44-1 to D-44-5 in `docs/DECISIONS.md`)**

- **Saves are open to the trip.** Everyone on a trip sees every member's saves for the trip's cities, with names. This replaces "private by default" in section 3.
- **No longer in scope:** sharing and unsharing a save, the separate sharing link (section 4), the whole of section 5, Q1, Q2, and the "private save cannot be seen" line in section 8. Still true: saves never reach the public share page or anyone not on the trip.
- **Q5:** the Saved list is the first tab in Discovery. The owner also asked that saves be brought back to the traveller where days are planned, not left for them to remember.
- **Q3:** Shape is unavailable while AI is paused. **Q4:** the README is reworded in the release that ships Shape.

**What follows from open saves**

- The co-pilot may read a trip's saves, because they are trip data like stops.
- A Shape proposal can use the existing shared proposals. It no longer needs to be visible only to the person who ran it.
- A person leaving a trip, or a trip being deleted, needs no clean-up: a trip's list is worked out from who is on it.

**Corrections from reading the code, proposed for Plan 44**

- **The Save control cannot sit in the card's action row.** At phone width the row already holds four actions with about 19px to spare (`frontend/src/index.css`, the 720px comment). It goes in the card's heading.
- **A save follows its catalogue row while that row is active,** and keeps its own copy for when the row is archived, suppressed or deleted. A new catalogue place has no map position until it is verified later, so a copy taken once at save time would stay unpinned.
- **One save per person per city and normalised name,** the catalogue's own uniqueness rule (`idx_discovery_places_name`). The provider place ID is stored as a second way to match. Keying by ID "when verified" would change a place's identity on the day it is verified.
- **The copy holds everything "Add to day" sends** (`handleAddToDay` in `DiscoveryPanel.jsx`): also the description, aliases, scene type and category, which section 4's list leaves out.
- **Adding from a card by hand never calls `lookupGroundedPlace`.** It creates an ordinary stop from the card's fields. That reason for a copy applies to Shape (Phase 2), not to Phase 1.
- **A save stores its city by value** (city key, country code, display name), not as a link to `discovery_destinations`, whose rows migrations 021 and 024 deleted.
