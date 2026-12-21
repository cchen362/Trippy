# Trippy — Engineering Guidelines

**This is the single authoritative engineering guide for this repository.** It is read by every coding agent: Claude Code loads it via `CLAUDE.md`, Codex via `AGENTS.md`. Edit this file, never a per-tool wrapper — the wrappers exist only so each tool finds its way here.

## What This Is

Trippy is a private, mobile-first travel planning PWA for consolidating bookings, building a day-by-day itinerary, discovering places, navigating during a trip, and collaborating with an AI planning co-pilot.

Living product and architecture spec: `docs/superpowers/specs/2026-04-23-trippy-design.md`

## Source-of-Truth Order

When documents disagree, use this order:

1. Live code, migrations, tests, and runtime configuration.
2. This file for engineering constraints and repository conventions.
3. `docs/DECISIONS.md` for settled cross-tool decisions (external service tiers, quotas, closed follow-ups).
4. The living design/architecture spec for product boundaries and system shape.
5. Completed implementation plans for decision history and feature-specific detail.
6. Open implementation plans for intended future behavior only.

Do not describe planned work as shipped. Plans 1–14 are historical implementation records; always read their status headers.

## Settled Decisions — how they are marked

Some behaviour in this codebase looks arbitrary and is not. Those choices are **owner decisions**, and they are marked in two places:

- **In the code they govern**, as a comment citing the decision by its own id — `D-<plan>-<n>` for Plans 24 onward (e.g. `D-26-2` in the `deriveDayGeo` JSDoc, `D-27-1` in the discovery display path), or the plan's own notation for earlier plans (e.g. `Plan 9 D4`, `Plan 6 owner decision 1`). The marker sits in the same file as the behaviour, so it cannot drift out of sync with it. **A citation is only useful if it names its plan** — a bare `(D4)` sends the reader nowhere, so always qualify it.
- **In `docs/DECISIONS.md`**, for decisions with no single code home — external service tiers, quotas, "do not re-propose" rulings.

**Before proposing a change to existing behaviour, grep for a decision marker near the code you would touch:**

```bash
grep -rnE "D-[0-9]{2}-[0-9]+|Plan [0-9]+[A-Z]?( Wave [0-9]+)? (D|G|P)[0-9]+|owner decision|Plan [0-9]+[A-Z]? decision" <the file or directory>
```

The pattern has four alternates because the notation is genuinely not uniform, and it cannot be made uniform without breaking the rule below. `D-<plan>-<n>` catches Plans 24–27. `Plan <n> [Wave <n>] D<n>` catches the plans that numbered their own decisions (`D`, and also `G` in Plan 12, `P` in Plan 13). `owner decision` and `Plan <n> decision` catch the plans that wrote them out in prose (Plans 6, 7, 20).

**Keep a citation on one line.** This grep is line-based, so a marker whose id wraps mid-citation (`… Plan 9 Wave 3` / `D5) …`) is invisible to it even though the comment is perfectly correct. When a citation would wrap, break the line before it instead.

If you find one, the decision **stands** until the owner reopens it. Surface it and ask; do not draft a plan that silently reverses it. Explaining *why* the decision was made is welcome — reversing it unasked is not.

Coverage is honest, not universal: markers span Plans 2A–27 — **74 marker lines across 38 of 179 source files**, measured 2026-07-30, after the Plan 1–23 backfill. Plans **2, 4, 5, 16, and 23** carry no code marker (their decisions were judged self-evident from the code, scope/process notes, or superseded), and the backfill deliberately marked only decisions where *behaviour looks arbitrary and is not* — roughly a third of the ~91 decision notations in Plans 1–23. So the absence of a marker is **not** evidence that a design is open — check the plan doc and `docs/DECISIONS.md` too. When a wave settles something new, stamp the marker as part of that wave.

**Notation for pre-Plan-24 decisions (owner ruling):** use **the plan's own notation verbatim** — `Plan 6 owner decision 3`, `Plan 17 D2`, `Plan 20 decision (c)`. Do **not** retrofit a `D-<plan>-<n>` id onto a plan that never used one: the marker's job is to send a reader to the real decision, and an invented id points at a reference the plan doesn't contain. This is why the grep above carries four alternates instead of one — the ragged notation is the cost of every marker resolving to something real, and it was paid deliberately.

---

## Non-Negotiable Engineering Rules

**No bandaiding. Ever.**
If something is broken, find the root cause and fix it. Do not patch symptoms, suppress errors, add try/catch to hide failures, or work around a bug without understanding it. Tech debt compounds — leave the codebase cleaner than you found it.

**No `// TODO` or `// FIXME` left in committed code.**
If it's not implemented, don't commit it. If it needs doing, do it now or create a tracked issue.

**Check before you assume.**
Before adding a new utility, component, or helper — grep for existing ones. Before adding a dependency — check if the existing stack already handles it.

**Fail loudly in development, gracefully in production.**
Never swallow errors silently. `console.error` at minimum; throw where appropriate in dev. User-facing errors get a clean message, not a stack trace.

**Secrets never enter git.**
Keys live only in the ignored `.env` files (production: the server's `~/Trippy/.env`). Every clone runs the gitleaks pre-commit hook — enable it once with `git config core.hooksPath .githooks` (needs `gitleaks` installed). Never bypass it with `--no-verify`; a false positive on a fixed test fake is fixed by narrowing the allowlist in `.gitleaks.toml`, never by skipping the scan. Google keys and their restrictions: `docs/ops/google-cloud.md`.

**SQLite discipline.**
Always use parameterised queries (never string interpolation). Run migrations in order. Never modify existing migration files — add new ones.

**No meeting in the middle. (Owner ruling 2026-10-19, set during Plan 30 Q-30-3.)**
When a change — a model upgrade, a dependency bump, a fix, a feature — can be made either by the smallest, safest edit or by the sound one, do the sound one. If the sound one needs architecture, protocol or prompt work, or a product ruling, do that work and ask for that ruling instead of routing around the cause. "Smallest change" is a tie-breaker between equally sound options, never a reason to accept a compromise, and "it passed the gate" is not a reason either when the gate was met by narrowing what the product does. Signs you are meeting in the middle: turning a capability off to preserve a display artefact; forwarding one channel's output as if it were another's; accepting a measured regression because the rest passed; a fix that holds only for the current model, provider version or client; a prompt rewritten to coax an old behaviour out of a new model when the surrounding contract was the real problem. The case that set this rule: Sonnet 5.5 hid the co-pilot's pre-proposal explanation inside a thinking block; the measured workaround (thinking off, forward the API's summary line as the reply) was rejected for a turn-protocol change that makes the explanation the model's final text — one more model step per proposal, and correct on every model.

---

## Current Architecture

### Frontend

- `frontend/src/App.jsx` owns React Router. Public sharing lives at `/share/:token`; authenticated routes live under `/trips` and `/trips/:tripId`.
- The four-slot bottom-navigation mental model is stable: Trips (or Today while a trip is live), Plan, Logistics, and Map. Discovery is a panel inside Plan, not a route or fifth tab.
- **Expenses is a real route that is deliberately not in the bottom nav.** `/trips/:tripId/expenses` (`ExpensesTab`, migration 031, Plans 19–20) is reached from within the trip, not from a nav slot — the four-slot count above is correct and expenses is the documented exception, not an oversight. Its store stays **per-route and is never lifted into `TripPage`** (owner decision, Plan 20: a ~700ms FX budget would otherwise be paid on every trip screen). See `docs/DECISIONS.md`.
- `TripPage.jsx` is the authenticated trip shell. It owns trip, stop, booking, discovery, and co-pilot state and supplies tab pages through outlet context.
- **Outlet-context and error-channel contract (Plan 21).** Trip *data* (`useTrip`) is flat-spread into the outlet context; *action hooks* (`useStops`, `useBookings`) are namespaced as `stopActions`/`bookingActions` and must never be flat-spread — two hooks return identically-shaped `{ saving, error }`, so a later spread silently clobbers an earlier one. Do not namespace as `stops`/`bookings`; `bookings` is already the trip data array. A mutation failure has exactly one owner: pass `onError` at hook construction to route it to `TripPage`'s shared page banner, or handle the rejection locally to own it — never both. `useStops` opts in (`onError: reportError`); `useBookings` does not (its three modals render their own inline errors). Hooks keep rethrowing from `run()` so `await`/`catch` call sites still work; they do not hold latched `error` state for something else to read.
- Server communication belongs in `frontend/src/services/`; reusable stateful behavior belongs in `hooks/`; route-level composition belongs in `pages/`; shared UI belongs in domain folders under `components/`.
- The app is JavaScript/JSX, not TypeScript. Do not invent a `types/` layer unless a deliberate TypeScript migration is approved.
- The PWA uses `vite-plugin-pwa`. Treat cached reads as a resilience layer, not as a separate offline-write architecture.
- **Trips Home covers and status (Plan 22).** Trip index cards are **cartographic, not photographic**: `TripCard` renders a `TripRouteCover` inline-SVG route diagram (faint graticule, one gold route, DM Mono city labels) from the trip's `destinationsGeo` — no photo, no map tiles, no raster, no external request, no API cost. Photography stays reserved for place/experience cards (discovery, stops). The cover degrades by located-node count: `≥2` → route, `1` → single node, `0` → a typographic fallback (the gold hairline lives in `TripCard`'s copy layer *above* the legibility overlay, since `TripRouteCover` returns `null` for zero geo). Air-vs-ground is inferred frontend from `countryCode` clustering (dashed lofted arc between clusters, solid curve within). Status is a **bare line, never a bordered pill**: active `● Active now` (gold pulse dot, reduced-motion-safe), upcoming a humane countdown computed from `startDate` via `formatCountdown` (never the server `status`), past **silent**. Past trips subordinate cartographically — the card dims and the route loses gold (muted cream), the only visual language carrying both which-trip and how-alive. On Trips Home (`!inTrip`) `BottomNav` renders **only the Trips slot** (the disabled-tab branch was removed as dead code); the full four-slot nav returns inside a trip. `destinationsGeo: [{ name, countryCode, lat, lng, coordinateSystem }]` is **additive read-only derived output** on `GET /api/trips`, ordered identically to `destinations` — `lat/lng` may be `null` (a handled value, never a render error) and coordinate-system provenance (GCJ-02 vs WGS-84) is preserved end to end. No migration; not persisted.
- **Today (Plan 41, D-41-1 … D-41-8).** `pages/TodayTab.jsx` renders what `computeToday` (`utils/todayModel.js`, a pure function whose JSDoc is the contract) returns and decides nothing itself: one Now block in the obsidian material (`components/today/NowBlock.jsx`), the next-fixed-time line, one Due line, the rest of the day on a rail in Plan's language, Tonight and Tomorrow; a booking that is Now is never also a row. Journey wording comes only from `components/timeline/planJourneys.js`, so Plan and Today cannot drift. Every "now", "passed" and "today" is on the trip's clock, not the phone's (D-41-2). The minute tick reads `todayNow()` (`utils/todayClock.js`): in development `localStorage['trippy.todayClock']` puts the screen, and `tripIsLive` in `TripPage`, at any moment of a trip; the production bundle holds neither the key nor the override. Mounting Today requests only `/map-config` (cached), `/facts` (cached, private) and at most one flight-status lookup for the leg in focus, held by `TodayTab.test.jsx`; costs and collaborators load only once a booking sheet is opened. The booking sheet is Logistics' own, shared through `components/logistics/BookingSheetHost.jsx`. A place's tick (`done`, migration 042) goes through `stopActions` and is Today's alone: Plan, the share and the MCP never carry it, and it is in no fingerprint.

### Backend

- `backend/src/index.js` is the composition root: middleware, `/api` route mounting, production static serving, SPA fallback, and the terminal error handler.
- Route files validate HTTP input and access; service files own business logic and orchestration; `db/` owns the connection, ordered migrations, and catalogue queries.
- Access is enforced through `requireAuth`, `requireAdmin`, `requireTripAccess`, and the day/stop/booking ownership helpers. Never trust an object id without proving it belongs to a trip the current user can access.
- SQLite uses WAL mode, foreign keys, and ordered `.sql`/`.js` migrations recorded in **`_migrations`** (the table is `_migrations`, not `schema_migrations` — in dev and production alike). Both extensions run through the same ordered runner: several tables (`discovery_destinations`/`discovery_places` in 016, `trip_scopes` in 023) are created by `.js` migrations, so never conclude a table is missing by grepping `*.sql` alone. The next migration must be additive and use the next free sequence number — **043**. 042 (`stops.done_at`, Today's tick, Plan 41 W2, D-41-7) is the newest and has been applied in production since 2026-12-22. 041 (`mcp_drafts` rebuilt for the `itinerary` kind plus `operations_json`, Plan 39 W2, D-39-9) has been applied in production since 2026-12-21; a table rebuild that drops the old table is allowed only when nothing references it by foreign key and the copy is proven row-for-row on a production copy first. 042 is the highest applied in production, read from `_migrations` on 2026-12-22.
- External I/O is asynchronous, but database writes remain synchronous through `better-sqlite3`. Multi-row or proposal-apply changes that must succeed together belong in a transaction.

### Hosted MCP (Plan 28)

- `/mcp` is a hosted Model Context Protocol endpoint served **in-process** by the same Express app (`backend/src/routes/mcp.js`, `backend/src/services/mcp/`), never a sidecar: provider daily budgets are in-memory per process (`config.js`), so a second process would double every quota. It is flag-gated by `MCP_ENABLED=1` and needs `MCP_PUBLIC_URL` (the exact public `/mcp` URL) — with the flag off nothing is mounted and `/api/health` reports `mcp.enabled: false`.
- **Mount order is load-bearing (F-28-22).** `createMcpRouter` is mounted *before* the global `express.json({ limit: '16mb' })` in `index.js` because `POST /mcp` carries its own 1 MB JSON parser and `PUT /mcp/uploads/:ticket` its own `express.raw` — the global parser would claim (or corrupt) those bodies first. Do not reorder the mounts in `index.js`.
- **Auth is personal integration tokens, not OAuth (D-28-1).** A token is minted once in the Account modal → Integrations, shown once, and stored only as a sha256 hash (`integration_tokens`, migration 033); revoke is instant, delete is a separate cleanup allowed only on revoked rows (W5.6). Three coarse scopes (D-28-6): `trips:read`, `trips:write`, `documents:write`. Scope failures are `isError` tool results with `error: 'insufficient_scope'`, not HTTP 403. Claude.ai / Claude Desktop connectors require OAuth and therefore cannot connect; W4 (OAuth) is not planned.
- **Nine tools (D-39-2):** `list_trips`, `get_trip`, `search_places`, `prepare_draft`, `prepare_itinerary_draft`, `apply_draft`, `get_apply_status`, `request_upload_ticket`, `prepare_delete`. `get_trip` with `include: ["stops"]` lists each day's stops in display order, with `bookingLinked` marking a booking's own stop. `search_places` reads stored Discovery places only and reports `catalogueState` (`fresh`/`stale`/`not_generated`/`out_of_scope`); it never starts a generation and never creates a destination row (D-39-13). Every write goes preview → `mcp_drafts` row (30-minute TTL, D-28-4) → explicit `apply_draft`, all-or-nothing per draft (D-28-3), fingerprint-guarded against a trip that changed in between. Nothing is destroyed over MCP except through a preview the user confirms with `apply_draft` (D-28-8 as amended by D-39-1): `prepare_delete` stays the only way to delete a booking and takes one `bookingId` or a `bookingIds` list of one trip (D-39-19, at most `MAX_DELETE_BOOKINGS`), applied in one transaction; a delete draft's fingerprint covers only the bookings it names, so one apply never makes another pending delete draft stale. An itinerary draft may remove native stops.
- **Booking details over MCP (Plan 40 W1).** `prepare_draft` publishes every named detail from `bookingDetails.js` under `detailsJson` in `tools/list`; a `null` or empty named detail is dropped, an unlisted key is stored and named by one `details_not_shown` info issue (D-40-9), and a flight titled with its designator gets `carrierCode` + `flightNumber` from it. `get_trip` bookings carry `terminalOrStation`, the resolved `airlineName` and `details` (only the named details held). `apply_draft` and `get_apply_status` give each booking a live `documentCount`, a bare number (D-40-4).
- **Itinerary drafts (Plan 39 W2).** `prepare_itinerary_draft` takes one batch of at most 60 stop operations (`add_stop`, `update_stop`, `move_stop`, `remove_stop`, `order_day`) under `MCP_RULES` in `services/itineraryOps.js`; `services/mcp/itineraryDraft.js` owns the draft. The limits live in `MCP_RULES.limits` and the tool schema reads them, so a client sees `maxLength`/`maxItems` in `tools/list`; the SDK's own input check is given a schema without those two keywords so an over-limit call reaches the handler, whose preview names every violation with its actual length (D-39-6). The preview is the one prepare call that makes provider requests: it resolves the pin of every added or re-located stop by name, exactly as apply will, and reports `pinned`/`no_pin` per stop with progress notifications, writing nothing to the trip (D-39-16); an unconfirmed pin is never stored (D-39-15). The draft's fingerprint, `computeItineraryFingerprint`, composes `computeTripFingerprint` with the content of every targeted stop and is checked before the resolve phase and again inside the write transaction (D-39-8). Explicit `null` optionals are stripped before validation, so `null` never changes a field; `""` clears a note or duration, and `time: "flexible"` clears a stop's time (D-39-18).
- A new trip's title/dates/destinations always come from the client — Trippy never infers a date range from a booking (D-28-5).
- **Never add a model call on the MCP path.** The client interprets the screenshot/PDF/email; Trippy validates structured fields with the same services the REST API uses. Anthropic is not called for any MCP tool, and that is a cost boundary, not an omission. A stop created on the MCP path, including a booking's own stop from `apply_draft`, is resolved with `photoDescriptor: false`: no Haiku photo descriptor, and the photo search uses the client's `photoQuery`, else the place name and city (D-39-4). `tests/mcpCostBoundary.test.js` drives every registered tool and fails on any `claude.js` call or Discovery kick. Stop-operation rules (validation, the booking-linked guard, loss warnings, ordered writes) live in `services/itineraryOps.js`, shared by the co-pilot (`COPILOT_RULES`) and the MCP (`MCP_RULES`) (D-39-7).
- **Streaming and shutdown.** `apply_draft` emits `notifications/progress` (or `notifications/message`) before its first provider call so Cloudflare's 100 s no-bytes timeout never fires (proven at +153 s through the public host). `index.js` keeps the `http.Server` and handles `SIGTERM`/`SIGINT` through `backend/src/shutdown.js`: stop accepting → drain idle → destroy in-flight (the SDK aborts the request signal, and `apply.js` throws `cancelled` before its transaction) → close the DB. A draft interrupted mid-resolve stays `pending` and a retry applies cleanly.
- **Logs are secret-free.** Every tool call writes one line via `services/mcp/log.js` — timestamp, token prefix, user id, tool, duration, outcome, draft id — never tool arguments, response bytes, booking fields, or the plaintext token.
- Uploads: `apply_draft` (or `request_upload_ticket`) issues a one-time 15-minute ticket; the client `PUT`s raw bytes to `/mcp/uploads/:ticket` with no bearer (the ticket id is the credential), the body's sha256 must match, and a re-upload of the same bytes is idempotent. Attachments carry `content_hash` + `source` (`'manual'` | `'mcp'`, migration 035).
- **Host compatibility contract (Plan 29).** Every result carries the structured object as a second text block (D-29-1), summaries name each issue (D-29-2), optional inputs accept `null` (D-29-3), and an empty `list_trips` names how many past trips the filter hid — the fact only, never what the host should do next (D-29-4). Never assume the host reads `structuredContent`; never assume it omits an optional rather than sending `null`.

### Domain Model and Geography

- `trips` stores trip metadata, preferences, and dates. Persisted `destinations` and `destination_countries` arrays were retired by migration 015; never restore them as competing truth.
- `trip_scopes` stores user-selected planning scopes. Trip destination summaries are derived by merging those scopes with day-level geography.
- **A day's effective geography resolves through a fixed five-layer precedence — this ladder is settled design, not an implementation detail to re-derive.** In order: (1) manual day override, (2) hotel booking active that night, (3) the last journey landing that day, at its final destination (D-40-27: a journey of connecting legs, from `deriveJourneys`, counts on the date its last leg arrives, in the arrival's own zone, or on its departure date when that leg has no arrival time; a connection's airport is never a day's city; D-40-28: a leg that stores no arrival country takes its arrival time zone's), (4) previous day's resolved pair, (5) seeded `day.city`. City and country are picked **independently**, each taking the first layer that has a non-null value, so they legitimately come from different layers (override says "Melaka", hotel says `MY`). Owner decision D-26-2 (Plan 26 W4.1) re-affirmed the precedence as unchanged, and D-40-27 (Plan 40 W3) changed only what layer 3 reads (journeys instead of single legs); Plans 6, 8, and 9 W3 D5 established and refined it. Before proposing any change to the layering, read the JSDoc block above `deriveDayGeo` in `backend/src/services/trips.js` — it documents each layer's tie-break rules and the reasoning, and it is the authority. Use that shared derivation and the mirrored frontend helpers; do not infer geography ad hoc from a trip title or the first destination.
- Stops carry resolution provenance, coordinate system, confidence/status, country, provider id, and photo provenance. Preserve user-confirmed pins and user-selected photos when updating unrelated fields.
- Mainland-China provider coordinates may be GCJ-02; stored/display coordinates and deep links must pass through the existing coordinate utilities. Map configuration is selected per day when country context exists, with a trip-level fallback.

### Bookings, Capture, and Documents

- Bookings support flight, hotel, train, and flexible other types through normalized columns plus `details_json`. Booking-linked timeline stops are synchronized by backend services. A booking's own stop cannot be edited through the app's stop routes (title, type, time, note, duration, location query, day); Remove on it turns the booking's show-in-itinerary off instead of deleting anything, and re-ticking it in Logistics restores the stop (D-39-20). Remove on a journey's row turns it off for every leg of the journey in one request (D-40-14).
- **A booking's named details are one list (Plan 40, D-40-8).** `backend/src/services/bookingDetails.js` names, per booking type, the `details_json` keys that are shown (seat, cabin, arrival terminal, baggage, room type, agent reference, note and the rest), each with a label and a description. The MCP `prepare_draft` schema, the extraction schema (for the keys Plan 40 W0 measured), the booking form's "More details" group and `get_trip` all read it; `frontend/src/utils/bookingDetails.js` is its mirror, held equal by a test that imports both. Every detail is an optional string, never required, and a detail Trippy does not hold takes no space (D-40-5). A key in neither the list nor `TRIPPY_DETAIL_KEYS` (Trippy's own Places, city, provenance and lookup keys) is stored and not shown, and an MCP preview names it in one `details_not_shown` info issue (D-40-9). The departure terminal stays in `terminal_or_station`; the arrival terminal is the `arrivalTerminal` detail (D-40-12). The booking mapper returns a resolved `airlineName`: the stored name, else the fallback table `backend/src/utils/airlines.json` by `carrierCode` (Wikidata, CC0, regenerated by hand with `backend/scripts/generateAirlineTable.mjs`, never maintained as a duty), else `null` (D-40-6). A flight with no `flightNumber` detail takes its designator from a title such as `EK007` on write. A typed detail is never changed by a document read (D-40-7).
- **Connecting legs are a journey, worked out by rule and never stored (Plan 40, D-40-1, D-40-10).** `deriveJourneys` (`backend/src/services/journeys.js`) joins two flight, train, bus or ferry bookings when they share a type and a non-empty confirmation reference, the later leg leaves from where the earlier one landed (airport codes for flights; station, then city, for the rest) and it departs 0 to 24 hours after the earlier arrival, wall-clock against wall-clock. A leg stays its own booking and keeps its own stop row (D-40-11). `journeys` is additive derived output on `GET /api/trips/:id/detail`, `GET /api/trips/:id/bookings` and MCP `get_trip`, never a column. The same function feeds the geography ladder's layer 3 (D-40-27), so Logistics, the day headers and the map agree on what a journey is. Two tickets the traveller connects by themselves stay two journeys; that is the accepted cost of D-40-1. In Plan (W4, `components/timeline/planJourneys.js`) a journey is one text row hosted by its first shown leg's stop, the other legs' stops are folded (still stored, still read by the map, Today and trip health, D-40-11), and the landing day gets a derived arrival line that is not a stop (D-40-2). A reorder sends every stop of the day, folded ones at their own index.
- **The booking sheet is per type, on `ModalShell` (Plan 40 W3, D-40-23 … D-40-25).** It shows the schedule with terminals, the leg's place in its journey and a link to the other leg, then every named detail the booking holds, then Documents, Conditions and Costs (D-37-5). A detail Trippy does not hold takes no space (D-40-5). Cards read the resolved `airlineName` from the booking mapper, never `detailsJson.airlineName`.
- Channel-agnostic capture stores uploaded text/images/PDFs as `import_artifacts` and `import_artifact_files`, extracts structured bookings with Claude, then creates bookings only after confirmation.
- **Booking extraction runs under an API-enforced JSON schema (Plan 34, D-34-1, D-34-2).** `EXTRACTION_OUTPUT_SCHEMA` in `claude.js` is sent as `output_config.format`; the answer is one text block that is parsed and checked against the same frozen constant, and any deviation is a named 502, never a repair. There is no fenced-block regex and no fallback to one. The model answers a three-way `result.kind` (`bookings` / `travel_no_booking` / `not_travel`), but the app shape `{ isTravelRelated, summary, language, bookings }` is unchanged (D-34-3), because stored rows and open tabs on an old bundle read it. `flightNumber` and `carrierCode` are constrained by `pattern` (D-34-4), so a flight number arrives as the number only. **Never add an optional property to a schema (D-34-5):** compile time doubles per optional property, so a new field is another required string where `""` means "not given". The prompt keeps "Do not explain your reasoning in prose." as its last rule (rule 11 since Plan 38), because without it inputs that ask to see the reasoning draw refusals.
- **An import booking's documents are the files the reader named (Plan 38, D-38-1, D-38-3).** Each file in an extraction request is labelled `File n of N (kind):`, and every extracted booking returns a required `sourceFiles` list, stored as 0-based `importedFrom.filePositions`. Read the link only through `importFilesOf` (`services/documents.js`), never `importedFrom.artifactId` alone. One file backing several bookings shows under each of them; a booking with no `filePositions` (imported before Plan 38) shows every image and PDF of its import (D-38-5).
- **Every booking document is read once into source-quoted facts (Plan 37, D-37-1 … D-37-15).** `readDocumentFacts` (`claude.js`) runs Haiku 5.5 at `medium` under `FACTS_OUTPUT_SCHEMA`, the same API-enforced contract rules as extraction (D-37-4, D-34-5). A read is keyed by `content_hash` + `FACTS_MODEL` + `FACTS_PROMPT_VERSION` (now `'37.2'`), so changing either constant re-reads every source through the boot pass (D-37-1). Every fact carries its quote, and `quote_verified` is set only when the quote is found in the PDF text layer or the pasted text. Screenshots are stored as read from image, never verified (D-37-2). One kick, `kickDocumentReads` (`services/documentFacts.js`), is called from `writeAttachment` (manual and MCP) and from import confirm. Reads run deferred, one at a time, and capped by `DOCUMENT_READS_DAILY_BUDGET` (default 300, in memory per UTC day). A boot pass reads anything without a complete read (D-37-3). `DOCUMENT_FACTS_ENABLED=0` stops every read without a code change, and stored facts are still served (D-37-12). Facts are private: never in the public share, MCP `get_trip`, `/detail` or the co-pilot context (D-37-7). `GET /api/trips/:tripId/facts` serves them, with zone-less times given a zone per owning booking by `services/factZone.js` (D-37-10). The display never filters a fact by its content; a wrong fact is fixed in the reader (D-37-14). Logistics shows Conditions on cards and in the sheet (D-37-5, D-37-13), the one-line Due strip (D-37-6) and a "Reading…" row while a read is pending (D-37-15).
- Booking attachments are private authenticated data. Public share responses deliberately omit logistics and attachment contents.
- Flight lookup may use AeroDataBox when configured; manual normalized prefill remains supported when it is not.

### Discovery and Photos

- Discovery is a normalized shared catalogue: `discovery_destinations` + `discovery_places`, keyed by canonical geography identity and country code. The old `discovery_cache` and `global_discovery_cache` tables are retired.
- **A catalogue is fresh only when it is complete and recent (D-36-1).** Fresh means generated within seven days **and** every one of the eight categories holds an active place. `isCatalogueFresh` (`db/discoveryCatalogue.js`) is the single rule the route, the pre-warm and the co-pilot's kick share, and it is passed the active rows, never a count. Fresh rows are reused; stale or incomplete rows are refreshed and merged with the stored names excluded; explicit "show more" appends. A short generation is stored and counted, never rejected: only zero usable items throws. Generation is daily-budgeted, and at the cap a plain open of a not-fresh destination serves what is stored (D-36-2). Place verification is resolver-budgeted. Every generation logs `complete= deduped= unnamed=` on its `[discover] end` line (D-36-3).
- Discovery generation and photo descriptors use Haiku 5.5 (Plan 30 W2/W3). Discovery runs with thinking disabled, and its prompt's volume rules are keyed by model (`DISCOVERY_SELECTION_RULES`, D-30-1). Haiku 5.5's rules also define each category (Essentials = the city's must-see places, logistics in no category, D-36-4) and ask for 12 places per category per batch (D-36-6). 12 is a batch size, not a cap: "Find more places" appends up to 45 per tab. The higher show-more repeat rate that comes with the definitions is a measured, accepted cost (see `docs/DECISIONS.md`); the Haiku 4.5 rollback prompt is byte-identical to before. Booking extraction and the co-pilot use Sonnet 5.5 (effort `medium` and `low` respectively; the co-pilot explains after its proposal call, D-30-9). Sonnet 4.6 and Haiku 4.5 stay in `MODEL_PROFILES` as rollback rows. Read `MODEL_PROFILES` in `claude.js` for the live settings, and `docs/DECISIONS.md` ("Model 5.5 migration") for why each was chosen.
- The photo descriptor runs under the same output contract (D-34-1): `PHOTO_DESCRIPTOR_OUTPUT_SCHEMA` has no `photoQuery` pattern, because the API rejects a range quantifier on a group. The 8-word limit is prompt guidance, and an over-long query is logged and sent as written, never cut (D-34-12). A model-authored fallback query was measured and not adopted, so D-31-1 stands (D-34-9). Discovery keeps thinking disabled (D-34-10): thinking-on was measured better on quality but put the first category at 44 s against 11 s. Plan 35 W0 measured delivering categories one by one through a strict tool, and it was a NO-GO: the first category landed at 23–37 s, and strict decoding corrupted CJK `localName` values. Q-34-4 is closed, and that design is not re-run without a new one (`scripts/modelEval/stagedEmissionProbe.mjs` re-measures a future model).
- **A cold Discovery wait is always explained (D-35-2).** While a generation has nothing to show for the active tab, `DiscoveryPanel` shows the curation manifest, never a bare skeleton: one sentence, `CURATING · n OF 8`, and eight fixed rows in prompt order. Landed rows are tappable, and the row being written carries one gold pulse.
  - The route's SSE `status` event and 8 s keep-alive carry `{ phase, categoriesDone, writing, first }` from the D-33-1 registry's `progress()` (`discoveryGeneration.js`), on both the generate path and the join path. The client never infers progress from timing, and the model's thinking text is never forwarded (D-30-9).
- **Every stored trip scope with a country code is pre-warmed (D-35-3).** Pre-warming fires at `createTrip` and on chip save, through `prewarmTripScopes` → `kickBackgroundGeneration` (`services/discoveryPrewarm.js`, the one kick the co-pilot's search also uses). It skips scopes that are fresh, already generating, capped or without a country.
  - MCP-created trips are not pre-warmed (Plan 28 cost boundary).
  - A fresh open re-queues a destination's `pending` verification rows (`requeuePendingVerification`).
  - The unit suite stubs the pre-warm (`tests/setup/noDiscoveryPrewarm.js`).
  - The route logs `[discover] served fresh destination=<id>`, so the container log gives cold opens against all opens.
- A PWA left open across a deploy keeps the old bundle: `registerType: 'autoUpdate'` installs the new service worker but never reloads an open client. Production click-scripts start with a full app restart (close, reopen, close, reopen).
- Stop photos persist the Unsplash photo id, URL, attribution, query, scene type, and source. Displaying/selecting Unsplash results must retain attribution and download tracking. A stored photo is reused rather than fetched on every render. The stop card's photo picker searches the stored query first and has a search field for the owner's own words, sent only on submit; the query that produced the chosen photo is stored. Stops resolved in one batch (an MCP itinerary draft, a co-pilot proposal, an MCP booking apply) share a `claimedPhotoIds` list, so two stops in a batch never get the same photo.

### Co-Pilot

- The co-pilot streams over SSE from `POST /api/trips/:tripId/copilot` and persists conversation history.
- It can query the discovery catalogue and deterministic trip-health checks through a bounded server-side tool loop.
- Every turn ends in exactly one persisted assistant row carrying its `notice`, on every exit path (D-30-8). A stopped reply keeps its partial text as `stopped`, and the model sees it as abandoned, not paused. A provider error keeps its partial text as `interrupted`. Neither ever becomes a proposal. Do not reintroduce a success-path-only save: it orphans the question and puts two user turns in a row in the model's context.
- It never mutates the itinerary directly from prose. Claude proposes typed operations; the server validates and persists a `copilot_proposals` record; the user explicitly applies or rejects it. Apply is atomic and protected by a trip fingerprint against stale changes.
- The co-pilot is told what became of every proposal (`docs/DECISIONS.md`, "Co-pilot's proposal memory"). Earlier tool calls are not replayed, so the history the model sees carries `[Trippy record: …]` lines: one after each reply that sent a proposal (what it proposed and whether Trippy could accept it; never the live status), one at the top of the first traveller message sent after a proposal was applied, rejected or refused, and one on the newest message listing what is still waiting. Inside a turn the proposal is checked before the model explains it; a refused one comes back with its reason and the model gets one corrected attempt. Do not build history for the model from `copilot_messages.content` alone.
- The UI is a partial/expanded bottom sheet. Preserve manual expand/dismiss behavior, internal scrolling, and the distinct mobile-drag versus desktop-control interaction.
- Current conversation context is the most recent **`COPILOT_MESSAGE_WINDOW = 50`** messages (`backend/src/routes/copilot.js:24`, used by both the history endpoint and the streaming turn) plus the serialized trip in an ephemeral-cached system block. Read the constant rather than quoting a number — it drives prompt-cache stability and per-turn cost. Per-message UI context is persisted and injected into user turns, and so is the co-pilot's clock: each user message begins with a `[Sent: …]` line, the server's own timestamp rendered in the zone the app sent (`client_tz`), which is how the model knows what "today" and "tonight" mean. It rides the message, never the cached system block (`docs/DECISIONS.md`, "Co-pilot's clock"). Durable conversation summaries and selective trip serialization remain reviewed future work.

---

## Design & Aesthetic Rules

**Refer to:** `docs/superpowers/specs/2026-04-23-trippy-design.md` §12 for the implemented design language.

**`frontend/src/index.css` is the single source of truth for design tokens** — it is the only stylesheet the running app loads, so its `:root` values are what ship. **Read that file directly for every token value; no other file, this one included, carries a copy.** `docs/superpowers/mockups/trippy-revamped-system.css` is a design **input**, not loaded by the app; it is the owner-blessed reference the shared tokens were reconciled *toward*. As of the 2026-07-22 token-reconciliation session the two files agree on shared tokens. When they next diverge, index.css wins for anything that ships — never copy a mockup value into production without verifying it in the app at 375px and desktop. The external Luxury Dark Design System package and other files under `docs/superpowers/mockups/` remain design inputs only; do not silently replace production tokens or component behavior from a mockup.

**No AI Slop.**
- No Inter, Roboto, Arial, or system-ui as the primary font
- No purple gradients on white/dark backgrounds as a default reach
- No generic card layouts that could belong to any SaaS dashboard
- No clichéd color schemes — commit to the palette defined in `index.css`

**The palette is fixed. Do not deviate.** The token *inventory* — read `frontend/src/index.css` `:root` for the values:

- Surfaces: `--ink-deep` (primary background), `--ink-mid` (cards), `--ink-surface` (elevated)
- Hairlines: `--ink-border` (cream-based, **not** white)
- Accent: `--gold` (single accent, once per component), `--gold-soft` (gold fill), `--gold-line` (gold border)
- Text: `--cream` (primary), `--cream-dim` (secondary), `--cream-mute` (muted/label)
- Route-cover material: `--ink-border-strong`, `--ink-satin`, `--shadow-deep`, `--radius-l`
- Obsidian booking-card material: `--obsidian-*`, `--foil`

The five alpha tokens (`--ink-border`, `--gold-soft`, `--gold-line`, `--cream-dim`, `--cream-mute`) were reconciled to the revamped values on 2026-07-22; flipping any of them restyles every screen.

**Consume tokens via `var(--token)`, never a baked rgba literal** (this holds for JSX inline styles too — `style={{ color: 'var(--cream-dim)' }}` works). Hardcoding a token's current value forks it: when the token flips, the literal diverges and drifts off-palette. Deliberate one-off alphas that are *not* a shared token (e.g. discovery's local gold ramp, a component's tuned fill/border pairing) may stay literal — but anything serving a shared token's role must reference the token.

**Every sheet wears the obsidian material (Plan 40, D-40-20).** `ModalShell`'s panel takes `--obsidian-surface`, `--obsidian-border` and `--shadow-deep`; its footer is transparent over an `--obsidian-divider` rule. Nothing painted inside a sheet uses `--ink-surface` (it shows as a grey band); form fields stay `--ink-mid`. `--ink-surface` itself is unchanged and stays on small raised pieces outside modals.

**Typography is fixed. Three fonts only:**
- `Playfair Display` italic — city/place names and section titles only
- `Cormorant Garamond` — body text, notes, narrative
- `DM Mono` — all UI labels, times, badges, confirmation refs

**Photography treatment:**
- Full-bleed `object-fit: cover` within card bounds
- Gradient overlay: `linear-gradient(100deg, rgba(13,11,9,0.92) 0%, rgba(13,11,9,0.30) 65%, rgba(13,11,9,0.05) 100%)`
- Transit stops: no card and no photo; render as subordinate inline itinerary text

**Gold accent discipline:**
Used once per component. On type badges, active indicators, confirmation refs. Never as a background fill.

---

## Mobile-First and Interaction Rules

- Design and verify at 375px first. Desktop is a wider treatment of the same information architecture, not a separate product.
- Touch targets must remain usable on a phone. Forms and sheets must keep critical actions reachable with the software keyboard open.
- Do not port touch gestures to desktop. Provide explicit pointer/keyboard controls.
- Avoid uninitiated motion. Content growth must not resize the co-pilot sheet, switch tabs, or move the user unexpectedly.
- Preserve reduced-motion support for new animation work.
- **A field's text is never under 16px, on any device (2026-12-22).** iOS zooms the page into a focused input, textarea or select whose text is smaller and does not zoom back out. The floor lives in `frontend/src/index.css` (`.modal-input` and a base `input, textarea, select` rule for fields that set no size) and is held by `frontend/src/fieldTextFloor.test.js`, which reads every field's inline `fontSize`, Tailwind size classes and the `index.css` rules for its classes. Keep the look with padding or tracking, never with a smaller size, and never by disabling zoom in the viewport meta (`maximum-scale`, `user-scalable=no`), which takes pinch-zoom away from everyone.
- **A screen you go to opens at its top (2026-12-22).** `BrowserRouter` manages no scroll, so `components/common/RouteScroll.jsx` (mounted once in `App.jsx`) scrolls to the top when the path changes and returns a screen to where it was left on Back/Forward, with the browser's own restoration off. Do not add per-page `scrollTo` calls for this.
- **Date and time fields fit their container (2026-12-22).** iOS draws `date`, `time` and `datetime-local` inputs as native controls whose own width ignores `width: 100%`. The base rule in `index.css` drops the native appearance and the automatic minimum width; a form grid of fields declares `grid-cols-1` at phone width (an unstated column is `auto` and grows to its widest content), and a `flex-1` wrapper around a field carries `min-w-0`.
- **The app runs edge to edge; controls stay out of the safe areas (2026-12-22, owner-approved).** `frontend/index.html` sets `viewport-fit=cover`, so the installed iPhone PWA draws under the home indicator and, in landscape, beside the notch. `index.css` `:root` names those strips once: `--safe-bottom`, `--safe-left`, `--safe-right` (each `env(safe-area-inset-*)`, zero in a desktop browser), plus the bottom nav's `--nav-height` (48px) and `--nav-bottom-inset` (`--safe-bottom` less 14px, at least 4px). The nav stops short of the full strip on purpose: the indicator fills only its lowest ~13px, and a bar of small labels padded by all 34px read as half empty on the owner's iPhone (owner chose this, 2026-12-22; 69px bar, labels about 50px up). Anything anchored to the bottom or to a screen edge reads these: the bottom nav pads `--nav-bottom-inset`, the co-pilot button sits `--nav-height + --nav-bottom-inset + 28px` up, a sheet's footer, the co-pilot composer (keyboard closed) and the full-screen Discovery and document viewer pad the bottom, and `body`, sheets and full-screen overlays pad left and right. Read the variables, never `env()` directly and never a fixed pixel guess. To preview on a desktop browser, set `--safe-bottom: 34px` on `<html>` (the iPhone's value).

## API Cost and Provider Discipline

Check `docs/DECISIONS.md` before proposing any change to a paid provider's tier, quota, or resolver strategy — several of these are settled and explicitly closed.

- Anthropic: reuse a fresh discovery catalogue; preserve prompt-cache stability; do not add model calls for deterministic work. Thinking effort is fixed per workload in `MODEL_PROFILES` and never varied per request, because changing `output_config.effort` between requests invalidates the prompt cache. Settings are keyed by model (D-30-1): a rollback is one `*_MODEL` constant, and a profile sent to the wrong model is a 400.
- Unsplash: persist selected photo metadata, retain attribution, and call the required download-tracking endpoint. Never re-fetch a stored selection merely to render it.
- Google Places: use one session token across autocomplete and the completing details request. Request only fields the workflow needs.
- Place resolution: use the shared cache and resolver pipeline. Respect Nominatim pacing and discovery resolver budgets.
- AeroDataBox: do not poll flight status on render. Preserve the existing client cache/manual refresh behavior.
- MapTiler is optional; OSM is the default fallback, Amap is used for mainland China, and Naver is the Korean deep-link provider.

## File Conventions

Directory roles are documented where they live — read `frontend/src/` and `backend/src/` for the layout. The conventions that the layout alone would not teach:

- Keep one primary exported component per component file.
- Before creating a helper, search both frontend and backend for an existing domain equivalent.
- Route files validate; service files decide; `db/` owns schema access. Do not let business logic leak into a route handler.

## Authentication and Sharing

- First-run setup creates the first admin and invite code.
- Registration is invite-code gated. Login uses a random 30-day opaque session token stored in `auth_sessions` and sent in an httpOnly cookie.
- Login, register and setup share one brute-force limit per client address (D-41-9). `/status`, `/me`, logout and the admin routes are not counted, so never put the limiter back on the whole auth router. Production cookies are secure and same-site.
- Owners and collaborators may edit private trips according to existing access rules. Public share tokens return a deliberately reduced, read-only itinerary without bookings, confirmation references, documents, co-pilot history, or edit controls.
- **The public share response is built from a written field list (Plan 42, D-42-2, D-42-3).** `GET /api/share/:token` is assembled only from `PUBLIC_SHARE_FIELDS` in `backend/src/services/share.js`: every public object is made by `pick`, which copies the listed keys and nothing else, so a field added to a booking or a stop later cannot reach a stranger by accident. `tests/sharePrivacy.test.js` walks every key of the response at every depth and fails on any key the list does not name, and seeds a marker in every private place (reference, seat, cabin, booking note, document, fact, co-pilot message) and fails if one appears. A new public field is added to the list on purpose, with an owner ruling, never by widening a `pick`. The response may only gain fields, never rename one an old cached page reads (F-42-8).
- **The shared page (`/share/:token`, Plan 42 W3) is routed before `AuthProvider`** (`App.jsx`), so a visitor's page makes no `/api/auth/*` call and spends nothing of the auth limiter. It opens as an outline of the trip grouped by city, opens one day in place (D-42-1), reads transport with Plan's own journey functions (`planJourneys.js`, through `components/share/shareDay.js`), loads a place's photo only inside an open day, lazily, at a 750px Unsplash rendition (D-42-5), and has no edit control. The share window tells the owner that place notes are public (D-42-8).

## Verification Expectations

- Backend: `cd backend; npm test`. It makes no network calls: `tests/setup/noNetwork.js` fails any test that reaches a non-loopback host, so stub the provider boundary instead (see `docs/DECISIONS.md`). The paid live smoke runs separately: `$env:LIVE_ANTHROPIC='1'; npx vitest run tests/live`.
- Frontend: `cd frontend; npm test` and `npm run build`
- UI changes: verify the affected flow at 375px and desktop; exercise touch/pointer distinctions where relevant.
- Migration changes: prove ordered application on a disposable/copy database and keep existing migration files unchanged.
- Documentation changes: run `git diff --check` and verify links/status claims against live files.

Never call work complete from a build alone when behavior, data migration, or a paid external provider is involved.

## Recording Decisions

When a session settles something durable that another agent could otherwise re-litigate — an external service tier or quota, a "do not re-propose" ruling, a resolved follow-up, a deliberate non-fix — append it to `docs/DECISIONS.md` in the same commit. Agent-private memory stores are not shared between tools; anything only recorded there is invisible to the next agent and will drift.
