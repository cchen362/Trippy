# Trippy — Engineering Guidelines

**This is the authoritative engineering guide for this repository, together with the area files in `docs/guide/`.** Every coding agent reads it, through the one `AGENTS.md` at the root: Claude Code loads it from there, Codex is told there to open it. A rule for one area goes in that area's file, and a rule for every task goes here. `AGENTS.md` holds only the way here and the list of things that break the live app. There is no `CLAUDE.md`, on purpose: with one present, Claude Code would stop reading `AGENTS.md`.

## What This Is

Trippy is a private, mobile-first travel planning PWA for consolidating bookings, building a day-by-day itinerary, discovering places, navigating during a trip, and collaborating with an AI planning co-pilot.

Living product and architecture spec: `docs/superpowers/specs/2026-04-23-trippy-design.md`

## Source-of-Truth Order

When documents disagree, use this order:

1. Live code, migrations, tests, and runtime configuration.
2. This file and the area files in `docs/guide/` for engineering constraints and repository conventions.
3. `docs/DECISIONS.md` for settled cross-tool decisions (external service tiers, quotas, closed follow-ups).
4. The living design/architecture spec for product boundaries and system shape.
5. Completed implementation plans for decision history and feature-specific detail.
6. Open implementation plans for intended future behavior only.

Do not describe planned work as shipped. Completed plans are historical implementation records; always read a plan's status header.

## Settled Decisions — how they are marked

Some behaviour in this codebase looks arbitrary and is not. Those choices are **owner decisions**, and they are marked in two places:

- **In the code they govern**, as a comment citing the decision by its own id — `D-<plan>-<n>` for Plans 24 onward (e.g. `D-26-2` in the `deriveDayGeo` JSDoc, `D-27-1` in the discovery display path), or the plan's own notation for earlier plans (e.g. `Plan 9 D4`, `Plan 6 owner decision 1`). The marker sits in the same file as the behaviour, so it cannot drift out of sync with it. **A citation is only useful if it names its plan** — a bare `(D4)` sends the reader nowhere, so always qualify it.
- **In `docs/DECISIONS.md`**, for decisions with no single code home — external service tiers, quotas, "do not re-propose" rulings.

**Before proposing a change to existing behaviour, grep for a decision marker near the code you would touch:**

```bash
grep -rnE "D-[0-9]{2}-[0-9]+|Plan [0-9]+[A-Z]?( Wave [0-9]+)? (D|G|P)[0-9]+|owner decision|Plan [0-9]+[A-Z]? decision" <the file or directory>
```

The pattern has four alternates because the notation is genuinely not uniform, and it cannot be made uniform without breaking the rule below. `D-<plan>-<n>` catches Plan 24 onward. `Plan <n> [Wave <n>] D<n>` catches the plans that numbered their own decisions (`D`, and also `G` in Plan 12, `P` in Plan 13). `owner decision` and `Plan <n> decision` catch the plans that wrote them out in prose (Plans 6, 7, 20).

**Keep a citation on one line.** This grep is line-based, so a marker whose id wraps mid-citation (`… Plan 9 Wave 3` / `D5) …`) is invisible to it even though the comment is perfectly correct. When a citation would wrap, break the line before it instead.

If you find one, the decision **stands** until the owner reopens it. Surface it and ask; do not draft a plan that silently reverses it. Explaining *why* the decision was made is welcome — reversing it unasked is not.

Coverage is honest, not universal. Plans **2, 4, 5, 16, and 23** carry no code marker (their decisions were judged self-evident from the code, scope/process notes, or superseded), and the Plan 1–23 backfill deliberately marked only decisions where *behaviour looks arbitrary and is not* — roughly a third of the ~91 decision notations in Plans 1–23. So the absence of a marker is **not** evidence that a design is open — check the plan doc and `docs/DECISIONS.md` too. When a wave settles something new, stamp the marker as part of that wave.

**Notation for pre-Plan-24 decisions (owner ruling):** use **the plan's own notation verbatim** — `Plan 6 owner decision 3`, `Plan 17 D2`, `Plan 20 decision (c)`. Do **not** retrofit a `D-<plan>-<n>` id onto a plan that never used one: the marker's job is to send a reader to the real decision, and an invented id points at a reference the plan doesn't contain. This is why the grep above carries four alternates instead of one — the ragged notation is the cost of every marker resolving to something real, and it was paid deliberately.

---

## Non-Negotiable Engineering Rules

**No bandaiding. Ever.**
If something is broken, find the root cause and fix it. Do not patch symptoms, suppress errors, add try/catch to hide failures, or work around a bug without understanding it. Tech debt compounds — leave the codebase cleaner than you found it.

**No `// TODO` or `// FIXME` left in committed code.**
If it's not implemented, don't commit it. If it needs doing, do it now or track it in the plan doc.

**Check before you assume.**
Before adding a new utility, component, or helper — grep for existing ones. Before adding a dependency — check if the existing stack already handles it.

**Fail loudly in development, gracefully in production.**
Never swallow errors silently. `console.error` at minimum; throw where appropriate in dev. User-facing errors get a clean message, not a stack trace.

**Secrets never enter git.**
Keys live only in the ignored `.env` files (production: the server's `~/Trippy/.env`). Every clone runs the gitleaks hooks (`pre-commit` for the staged files, `commit-msg` for the message) — enable them once with `git config core.hooksPath .githooks` (needs `gitleaks` installed). Never bypass it with `--no-verify`; a false positive on a fixed test fake is fixed by narrowing the allowlist in `.gitleaks.toml`, never by skipping the scan. A top-level allowlist there must name its `targetRules`: without them gitleaks 8.30 skips the whole file, which left every test file unscanned until 2026-12-24. After changing the config, stage a planted fake in a test file and see it blocked. Once the secrets check passes, the same `pre-commit` checks this guide ("Verification Expectations") and the architecture map ("The Map", both below). Google keys and their restrictions: `docs/ops/google-cloud.md`.

**Real booking details and personal information never enter git. (Owner rule, set 2026-12-24.)**
This repository is public, and a pushed commit cannot be taken back: after a history rewrite GitHub still opens the old commits by id until its support team removes them. The rule covers every file, commit message, branch name, pull request and issue, on every branch, pushed or not.
- **Never commit:** a real confirmation, agent or ticket reference; a frequent-flyer, passport or payment number; a traveller's or collaborator's name; an email address, phone number, home address or date of birth; a live share link; a real booking document, or a database copy or export. The owner's own details count.
- **Invent the value, never copy and alter it.** Use `DEMO01` for a reference, `name@example.com` for an email, `176 0000 000 000` for a ticket. This holds for plans, mockups, tests and fixtures, and also when the finding came from production: describe what was wrong with the booking, not which booking it was.
- **Take screenshots and captured pages from an invented trip.** If only a real trip shows the problem, open the image and cover these details before staging it.
- **Read the staged diff for these before every commit** (`git diff --cached`). The commit hooks are a net, not a replacement for reading: they block an email address, and a code that follows a word such as "confirmation", "ref" or "ticket number" or the dot on a card (`SIN · DXB · code`), in the files and in the commit message. They miss a reference with no such word beside it, a name, a phone number, and anything inside an image. Run against the commits that leaked, they stop 10 of 12.
- **If one gets in,** stop and tell the owner before pushing. If it is only local, take it out of the commits themselves, because a later commit that deletes it leaves it in the history. If it was pushed, treat the detail as exposed: have it reissued where that is possible, then plan the clean-up with the owner.

The case that set this rule: the references of an upcoming trip reached the public repository through Plans 40 to 42, and removing them took a rewrite of `main` and a GitHub Support request.

**SQLite discipline.**
Always use parameterised queries (never string interpolation). Run migrations in order. Never modify existing migration files — add new ones.

**No meeting in the middle. (Owner ruling 2026-10-19, set during Plan 30 Q-30-3.)**
When a change — a model upgrade, a dependency bump, a fix, a feature — can be made either by the smallest, safest edit or by the sound one, do the sound one. If the sound one needs architecture, protocol or prompt work, or a product ruling, do that work and ask for that ruling instead of routing around the cause. "Smallest change" is a tie-breaker between equally sound options, never a reason to accept a compromise, and "it passed the gate" is not a reason either when the gate was met by narrowing what the product does. Signs you are meeting in the middle: turning a capability off to preserve a display artefact; forwarding one channel's output as if it were another's; accepting a measured regression because the rest passed; a fix that holds only for the current model, provider version or client; a prompt rewritten to coax an old behaviour out of a new model when the surrounding contract was the real problem. The case that set this rule: Sonnet 5.5 hid the co-pilot's pre-proposal explanation inside a thinking block; the measured workaround (thinking off, forward the API's summary line as the reply) was rejected for a turn-protocol change that makes the explanation the model's final text — one more model step per proposal, and correct on every model.

---

## Areas

**Before you plan or change anything in an area, read its file in `docs/guide/`, in full.** Most tasks touch more than one. The exact files of each area are the `paths:` in `.claude/rules/<area>.md`. Claude Code is reminded when it opens one of them; Codex is not, and neither is anyone after a search or a shell edit, so start from this table.

| Area file | What it covers | Read it also when |
|---|---|---|
| `backend.md` | Everything in `backend/`: routes, services, the database, migrations | |
| `frontend.md` | Everything in `frontend/`: the app shell, trip data and errors, Trips Home, Today, Expenses, the PWA | |
| `design.md` | Everything a person sees: type, colours, cards, sheets, phone layout | You draw a mockup |
| `mcp.md` | The connector: `/mcp`, its tools, drafts, uploads and tokens, the Integrations panel, `docs/mcp.md` | A service the connector shares changes: bookings, trips, stops, saved places, costs |
| `geography.md` | A day's city and country, trip scopes, stop pins, coordinates, the map | A booking changes where or when somebody lands; anything reads a day's city |
| `bookings.md` | Bookings, their details and sheet, connecting legs, documents and the facts read from them | A booking is shown or read anywhere else: Plan, Today, the map, the connector, the public page |
| `imports.md` | The box that takes files and text, the readers, pasted plans, Import into a trip | Any model call's output schema changes |
| `discovery.md` | The catalogue, its generation and pre-warm, saved places, stop photos | A model or its settings change; a stop is made from a place or gets a photo |
| `ai-lock.md` | When AI is paused for a person, and what each screen says | A model call is added or moved; a screen offers AI; trip dates or destinations change |
| `copilot.md` | The co-pilot's turns, proposals, context and sheet | The stop rules in `itineraryOps.js` change |
| `access.md` | Sign-in, who may edit, sharing, the public page | A booking, stop or trip gains a field |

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

## Verification Expectations

- Backend: `cd backend; npm test`. It makes no network calls: `tests/setup/noNetwork.js` fails any test that reaches a non-loopback host, so stub the provider boundary instead (see `docs/DECISIONS.md`). The paid live smoke runs separately: `$env:LIVE_ANTHROPIC='1'; npx vitest run tests/live`.
- Frontend: `cd frontend; npm test` and `npm run build`
- UI changes: verify the affected flow at 375px and desktop; exercise touch/pointer distinctions where relevant.
- Migration changes: prove ordered application on a disposable/copy database and keep existing migration files unchanged.
- Every change: `python ops/map/build_map.py --check` must pass. The commit hook runs it, but only in a clone with `core.hooksPath` set, and git does not run it for a clean merge, a rebase or a cherry-pick ("The Map", below).
- Guide changes: `python ops/guide/check_guide.py` must pass, and the same hook runs it. `AGENTS.md` and this file together stay under 28,000 bytes, and each file in `docs/guide/` under 40,000 characters. When one is over, move an area's rules to its own file or history to its plan; never raise the limit. It also refuses a `CLAUDE.md`, and an `AGENTS.md` that no longer loads this file or has lost its warnings.
- Documentation changes: run `git diff --check` and verify links/status claims against live files.

Never call work complete from a build alone when behavior, data migration, or a paid external provider is involved.

## The Map

`docs/map/index.html` draws this architecture as a metro map; open it in a browser on a desktop. A line is something that travels through Trippy, a stop is a part of the code, a band is where that part runs. It is drawn from one hand-edited file, `docs/map/map.json`, by `ops/map/build_map.py`. The page is generated and git-ignored, and redraws itself after a commit, merge or checkout. The rulings behind it are in `docs/DECISIONS.md` ("The architecture map").

**Every tracked file is on a stop or on the off-map list with a reason, and a commit that breaks this is refused.** `.githooks/pre-commit` runs the secrets check first, then the map's check on what is staged. When a commit is refused, each line printed names one file or stop:

- **A new file** goes into the `files` of the stop it belongs to, or into `off_map` with a reason when it is no part of a running Trippy. A new test goes into `checks` of the stop it tests. A folder or pattern a stop already claims covers new files by itself.
- **A deleted or renamed file** is corrected where it is claimed.
- **A new stop** also needs a place (`at`, `label`). The same check refuses a name on a line, a stop or another name, a stop on a line that does not call there, two lines on top of each other, a stop, its name or a band's words less than 7.5 units inside their band, two bands that overlap, anything past the edge, and more line crossings than `crossings` allows. Move the stop, its label side or the line's points, and look at the page before committing.
- **When what a stop does has changed, correct its `blurb` too.** No check can see that.
- **When something new travels through Trippy, or takes a new path, draw it (owner rule, 2026-12-31).** Add the leg to a line's `branches` and correct the line's `story`, in the same commit as the code. No check can see this either: a commit passes once its files are claimed. At the end of a wave, follow what it added from where a person starts it to where they see the result, and compare that with the lines.
- **The map is true first and tidy second (owner rule, 2026-12-31).** Never leave out a stop a journey really passes through, or put a journey on a line it does not belong to, to satisfy the check.
  - **Crossings:** `crossings` is only a number in `map.json`. Look for a better layout first, and move a stop if that helps. If the true route still needs more, raise the number and give the reason in the commit message.
  - **Colours:** the tool has eight, all in use. A new path joins a line only when it is the same kind of journey. For a truly separate ninth journey, ask the owner: merge two lines, drop one, or extend the tool.

Stage `docs/map/map.json` and commit again: the hook reads what is staged, not what is on disk. Never pass `--no-verify`; it also skips the secrets check. To check by hand, run `python ops/map/build_map.py --check`; without the flag it draws the page.

In a new clone, set `git config core.hooksPath .githooks`; the map needs nothing else. `python ops/map/install_hooks.py` changes nothing here and only proves that git runs the check.

`ops/map/` is an unchanged copy of the owner's map tool, version 2. Do not edit it here. Its home, and how to change it or take a newer version, is the `architecture-map` skill (`~/.claude/skills/architecture-map/SKILL.md`).

## Recording Decisions

When a session settles something durable that another agent could otherwise re-litigate — an external service tier or quota, a "do not re-propose" ruling, a resolved follow-up, a deliberate non-fix — append it to `docs/DECISIONS.md` in the same commit. Agent-private memory stores are not shared between tools; anything only recorded there is invisible to the next agent and will drift.
