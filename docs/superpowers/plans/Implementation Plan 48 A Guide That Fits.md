# Implementation Plan 48 — A Guide That Fits

**Status:** **APPROVED by the owner 2027-01-02, with yes to all three questions (D-48-1 to D-48-3, §6). W1, the move, and W2, the check and the test, both SHIPPED 2027-01-02 (§7). PLAN COMPLETE. Commits are local until the owner says push.** Done before it: one `AGENTS.md` replaced the two wrappers on 2027-01-02.

**Scope in one sentence:** the engineering guide every session loads becomes short, the detail of each area moves word for word into a file read when that area is worked on, and a check at commit keeps it that way.

**Not in scope:** changing any rule, rewriting the moved text, shortening `docs/DECISIONS.md`, and any change to what Trippy does.

---

## Bottom line, in plain language

Every coding session on Trippy starts by loading the whole 79 KB guide, whatever the task. After this plan it loads about 23 KB, and then reads the file of the area it is working on.

**Example.** You ask for a change to the co-pilot. Today the session also carries how flight documents are read, how the shared page is built and how pasted plans are saved. Afterwards it reads the short guide, the co-pilot file and the backend file.

| A session about | Reads today | Reads afterwards, about |
|---|---|---|
| The co-pilot's replies | 81 KB | 28 KB |
| Pasting a plan, server side | 81 KB | 33 KB |
| A Discovery card on screen | 81 KB | 45 KB |
| A connector tool that changes bookings | 81 KB | 44 KB |

**What you gain:** more room in each session before it has to summarise itself, and a lower cost per session. **What you give up:** the certainty that every rule is in view. A session that skips an area file can miss a rule in it. §3 gives three ways it is led there, and W2 tests them.

**Cost:** two sessions, no coding helpers, no change to the app and no deploy.

---

## 1. Measured facts

Measured at `0ea81e8`, in bytes. 1 KB is 1,000 bytes here.

- **F-48-1.** Every session loads `docs/ENGINEERING.md` (79,246) and `AGENTS.md` (1,813): 81,059. The size check's limit for the two together is 28,000, because Codex stops reading project instructions at 32 KiB.
- **F-48-2.** Sections of the guide:

| Section | Bytes | | Section | Bytes |
|---|---|---|---|---|
| Title and opening | 439 | | Discovery and Photos | 8,315 |
| What This Is | 319 | | AI region lock | 3,520 |
| Source-of-Truth Order | 668 | | Co-Pilot | 2,656 |
| Settled Decisions | 3,078 | | Design & Aesthetic Rules | 4,721 |
| Non-Negotiable Rules | 5,451 | | Mobile-First and Interaction | 3,313 |
| Current Architecture (heading) | 25 | | API Cost and Provider Discipline | 1,299 |
| Frontend | 5,506 | | File Conventions | 464 |
| Backend | 2,126 | | Authentication and Sharing | 2,195 |
| Hosted MCP | 13,582 | | Verification Expectations | 1,058 |
| Domain Model and Geography | 2,784 | | The Map | 3,335 |
| Bookings, Capture, and Documents | 13,977 | | Recording Decisions | 415 |

- **F-48-3.** The architecture sections alone are 52,491. Moving only those leaves 28,568 before the new table and list are added, which is over the limit. The design and sign-in sections have to move too.
- **F-48-4.** The guide is already one rule per bullet. 13 lines are over 1,000 characters, the longest 1,668. So no rewrite is planned.
- **F-48-5.** `.gitignore` leaves `.claude/rules/` alone, so files there can be shared as they are.
- **F-48-6.** Live files that name a section of the guide: the commit hooks, `.gitleaks.toml` and the map tool's pointer name sections that stay. `frontend/src/index.css` (two comments), `frontend/src/fieldTextFloor.test.js` (one) and `docs/DECISIONS.md` (rows on the 16px floor and the safe areas, and D-40-19) name sections that move.

## 2. What goes where

**Stays in `docs/ENGINEERING.md`, about 19 KB:** the opening, What This Is, Source-of-Truth Order, Settled Decisions, the Non-Negotiable Rules, API Cost and Provider Discipline, File Conventions, Verification Expectations, The Map and Recording Decisions (16,551 together), plus a new Areas table (about 2,300) and one line on the size check. With `AGENTS.md` at about 3.7 KB, every session loads about 23 KB, which leaves about 5 KB to grow.

**Moves to `docs/guide/`, eleven files:**

| File | Takes | Bytes |
|---|---|---|
| `frontend.md` | Frontend; the bullet on an app left open across a deploy, from Discovery | 5,744 |
| `design.md` | Design & Aesthetic Rules; Mobile-First and Interaction Rules | 8,034 |
| `backend.md` | Backend | 2,126 |
| `mcp.md` | Hosted MCP | 13,582 |
| `geography.md` | Domain Model and Geography | 2,784 |
| `bookings.md` | From Bookings: details, journeys, the sheet, document facts, attachments, flight lookup | 5,623 |
| `imports.md` | From Bookings: capture, extraction, import files, the one box, pasted plans, Import into a trip | 8,315 |
| `discovery.md` | Discovery and Photos, with saved places and stop photos, less the one bullet above | 8,077 |
| `ai-lock.md` | AI region lock | 3,520 |
| `copilot.md` | Co-Pilot | 2,656 |
| `access.md` | Authentication and Sharing | 2,195 |

The largest is far below the 40,000 characters allowed for one area file. The sizes exclude the heading line each file gains.

## 3. How a session finds the right file

1. **The Areas table in the guide**, which Claude Code loads and Codex is told to open. One row per area: the file, the folders and files it covers, and the work in *other* areas that also needs it. That last column matters. Examples:
   - any new model call: `ai-lock.md`;
   - anything that creates or changes stops: `mcp.md` and `copilot.md`, which share the rules in `itineraryOps.js`;
   - connecting legs: `bookings.md` and `geography.md`;
   - a new booking or stop field: `access.md`, for the public page;
   - anything drawn on a screen: `design.md`.
2. **A reminder Claude gets by itself.** One small file per area in `.claude/rules/`, with a `paths:` list and one sentence: "You are working in the imports area. Read `docs/guide/imports.md` before changing anything here." The text itself stays in `docs/guide/`.
   - `backend.md` covers all of `backend/`, and `frontend.md` and `design.md` all of `frontend/src/`. So a new code file always has at least one reminder, with no extra check to maintain.
   - The narrower lists start from the stops in `docs/map/map.json` and are finished by hand, because one file can belong to two areas.
3. **The `D-<plan>-<n>` markers in the code**, unchanged.

**Limit.** The reminder comes when Claude opens a file. It may not come after a search or an edit made through a shell command, and Codex never gets one. The table and the markers still apply.

## 4. Things that break the live app

Trippy has no such list today; the warnings are spread over the guide and `docs/ops/deploy.md`. It belongs in `AGENTS.md`, the one text both tools load without choosing to. Each line is one sentence and names where the full rule lives. Proposed content:

| Warning | Where the rule is today |
|---|---|
| Never edit a migration that exists; add the next number | Non-Negotiable Rules, Backend |
| Never change the order in which `backend/src/index.js` mounts `/mcp` and the JSON parser | Hosted MCP (F-28-22) |
| Never run `/mcp` as a process of its own: every daily provider budget would double | Hosted MCP |
| Never make an Anthropic call except through `getClient(actor)`, taken before any `try` | AI region lock |
| Never rename or drop a field of the public share response, and never widen a `pick` | Authentication and Sharing (D-42-2, F-42-8) |
| Never put the sign-in limiter back on the whole auth router | Authentication and Sharing (D-41-9) |
| Local Discovery work spends the same daily Google quota as the live app | `docs/DECISIONS.md`, Google Cloud; `docs/ops/google-cloud.md` |
| Never commit a real booking detail or personal information, and never pass `--no-verify` | Non-Negotiable Rules |
| Never merge or push a branch cut from the history before 2026-12-24; `docs/ops/deploy.md` has the test | `docs/ops/deploy.md` |
| Push only on the owner's word, because this repository is public | **New here.** Ruled by the owner on 2027-01-01, not yet written in this repository |

## 5. Milestones

### W1 — The move

1. Write the comparison script first, and show that it catches a dropped sentence, a changed word and a changed id.
2. Move each paragraph word for word. Correct only what the move makes untrue, such as "below" or a relative link, and list each correction.
3. Write the Areas table, the `.claude/rules/` files and the list in `AGENTS.md`. Correct `AGENTS.md` where it says all guidance is in the one guide.
4. Put `docs/guide/` and `.claude/rules/` on the off-map list in `docs/map/map.json`.
5. Correct the references in F-48-6. Three are comments in `frontend/src/`; no code changes.

**Done means:**
- The script compares the guide at the commit before the move with the new set of files. Every sentence, every decision id and every name in backticks is there the same number of times. Anything added or changed is on a written list, which goes in this plan's record.
- Every `paths:` entry matches at least one tracked file, and every link resolves.
- `AGENTS.md` and the guide together are under 28,000 bytes.
- The map check, `git diff --check` and the frontend tests pass.

### W2 — The check and the test

In a session started after W1, because helpers inherit the guide their parent session began with.

1. Copy `check_guide.py` from the owner's `bootstrap-agent-docs` skill to `ops/guide/`, and add `ops/guide/` to the off-map list.
2. Add one line to `.githooks/pre-commit`, after the secrets check and before the last line, which hands over to the map's check and ends the script:

   ```sh
   python ops/guide/check_guide.py --staged >&2 || exit 1
   ```

   The secrets check stays first. `core.hooksPath` is not touched.
3. Run `python ops/guide/check_guide.py --install`. It leaves the existing hook alone and has git refuse a pretended commit, which proves that the line works. Confirm that the secrets and map checks still refuse.
4. Name the check under Verification Expectations.
5. Give four planning-only tasks to fresh helpers, with the governing rules written down beforehand: a co-pilot change, a new booking detail, a Discovery card, and a connector tool that moves stops. Where one misses a rule, correct the table or the reminder, never by loading everything again.

**Done means:** an oversized guide is refused at commit, all three checks run, and the four tasks name their governing rules. What a fresh session loads at the start is read from its own record and written here.

### Who drives each milestone

| Milestone | Orchestrator | Coders | Why |
|---|---|---|---|
| W1 | Opus 5.6, high effort | None | A lost sentence makes no noise, so one hand moves the text and proves it. |
| W2 | Opus 5.6, medium effort | None; four Sonnet 5.6 helpers answer the test tasks and write nothing | A documented install, then judging four answers. |

Commits stay local until the owner says push. Nothing is deployed for this plan.

## 6. Owner questions, answered 2027-01-02

The owner approved the plan as recommended:

- **D-48-1** (Q-48-1): the design and phone rules move to `docs/guide/design.md` and load for screen work only.
- **D-48-2** (Q-48-2): all ten warnings of §4 go into `AGENTS.md`, the push rule among them.
- **D-48-3** (Q-48-3): no other Trippy session writes while W1 runs.
- **D-48-4** (added during W2): the check also refuses a commit while a `CLAUDE.md` is in the repository, because Claude Code then stops reading `AGENTS.md` and its warnings. Asked "Should Trippy also refuse a commit when a CLAUDE.md comes back?", the owner answered "Yes, add it".

The questions as they were put:

**Q-48-1. May the design rules load only for screen work?**
Today every session carries the fonts, colours and phone rules, even one that only touches the database. They would move to a file that a session reads before changing anything you can see.
*Example:* fixing how a booking email is read would no longer load the safe-area rules for the iPhone. Restyling a card still would.
*What it means:* 8 KB less in every session that touches no screen. The risk is a screen change by a session that skipped the file. Keeping them loaded would bring the total to about 31 KB, over the limit, so something else would have to go.
***Recommendation: yes.*** Every screen file brings the reminder, and your global rules keep the design floor in view.

**Q-48-2. Is the list in §4 the right one, and may it live in `AGENTS.md`?**
It is ten one-line warnings that every session sees, whichever tool runs it. Nine repeat rules Trippy already has. One is new in writing: push only on your word.
*Example:* a session tidying the server's start-up file sees "never change this order" before it breaks document uploads from your assistant.
*What it means:* about 2 KB in every session. Each warning is said in two places: one sentence here, the full rule in its area.
***Recommendation: yes, all ten.*** These are the mistakes that cost most when an area file is skipped.

**Q-48-3. Will other Trippy sessions pause during W1?**
The move touches the whole guide, so a session that edits it at the same time would collide with it.
*Example:* a feature session adds its paragraph to the old guide while that section is being moved, and the paragraph is lost or lands in the wrong place.
*What it means:* no other Trippy session writes for the length of one session. Reading is fine.
***Recommendation: yes, and run W1 between two features.*** It is the cheapest way to be sure nothing is lost.

## 7. Record

### W1 — shipped 2027-01-02

**What every session loads now:** 22,231 bytes, from 81,059: the guide 18,695 and `AGENTS.md` 3,536. The rest is in eleven files under `docs/guide/`, from `backend.md` (2,123) to `mcp.md` (13,579).

**Nothing was lost.** The comparison script counts the guide at `a7c35a0` and the new set of files as 279 paragraphs, 894 sentences, 215 mentions of decision, finding and plan ids, and 750 names in backticks. It was first shown to catch a dropped sentence, a changed word, a changed id and a doubled sentence. No id and no name is lost. What differs, in full:

- The guide's opening paragraph is rewritten, because the area files now share its job.
- The source-of-truth list says "this file and the area files".
- The heading "Current Architecture" is gone; the Areas section stands in its place.
- `bookings.md` names `docs/guide/access.md` where it said "see Authentication and Sharing".
- `design.md` and `imports.md` gained a title. Every other area's old heading became its title, and the rulers between sections are gone.

**Reminders.** Eleven files in `.claude/rules/`. Every `paths:` entry matches a tracked file, and every file under `backend/` and `frontend/` has at least one area. `claude.js` belongs to three: imports (the output contract), Discovery (the model settings) and the AI pause.

**The ten warnings** are in `AGENTS.md` (D-48-2), each naming the file with the full rule.

**References corrected:** two comments in `frontend/src/index.css`, one in `fieldTextFloor.test.js`, three rows of `docs/DECISIONS.md`, and the map's off-map list. No code changed.

**Checks:** the map check and `git diff --check` pass, every path named in the guide files exists, the 1,333 frontend tests pass, and `codex debug prompt-input hi` shows every line of `AGENTS.md`.

**Not verified, and W2's to prove:** what a fresh Claude session loads, whether the reminders arrive, and whether agents still find the rules. Nothing stops the guide from growing until W2 installs the check.

### W2 — shipped 2027-01-02

**The check.** `ops/guide/check_guide.py` is a copy of the skill's script with one addition, `check_pointer` (D-48-4). It refuses:
- `AGENTS.md` and the guide over 28,000 bytes together (now 22,695), or an area file over 40,000 characters;
- a `CLAUDE.md`, `CLAUDE.local.md` or `.claude/CLAUDE.md`, staged or only on disk, ignored by git or not;
- an `AGENTS.md` that is missing, has no line that is only `@docs/ENGINEERING.md`, or has no list under "Things that break the live app".

The owner's ruling names `CLAUDE.md` only. The two other names were added as the same kind of file; that they silence `AGENTS.md` was not tested.

**All three checks refuse.** `--install` left the existing hook alone and had git refuse an oversized guide. Then the real hook ran on a throwaway copy of the staging area, with one fault each time:

| Fault | Refused by |
|---|---|
| None | Nobody: passes |
| An invented email address | Secrets |
| A `CLAUDE.md` | Guide |
| An area file of 41,001 characters | Guide |
| A new file on no stop | Map |

The script alone also caught every fault of D-48-4 in throwaway repositories, on disk and staged.

**What a fresh session loads,** read from this session's own record: the owner's global rules (12,239 bytes), `AGENTS.md` (3,535), `docs/ENGINEERING.md` (18,694) and the memory index (19,812). No area file came by itself. The first request was 102,619 tokens; most of that is the tools, the system text and the connected services, not Trippy's guide. No figure from before the move was taken, so no token saving is claimed.

**The reminders arrive.** Opening `backend/src/services/planSave.js` with the Read tool brought `backend.md` and `imports.md` from `.claude/rules/`, the two that list it.

**The four tasks.** The governing rules were written down first: 23 that had to be named and 7 that were only noted. Each helper was a fresh Sonnet that wrote nothing and was not told that the guide was being tested.

| Task | The 23 rules |
|---|---|
| Co-pilot: an AI-written line that sums up the conversation | All named |
| Booking detail: a boarding time | All named, except that it never said outright that a missing detail takes no space |
| Discovery card: whether to book ahead | All named |
| Connector: a tool that swaps two days | All named, and "nine tools" (D-39-2) was put to the owner as a question |

- **The Discovery task was run twice.** The first version asked for a place's visit length, which the cards already show. The helper found that out and read the right files, but a feature that exists tests little. A second helper got the version in the table.
- **All five read the area files before any code, and named the Areas table as what led them there.** So the table and the reminders stand as W1 wrote them.

**Limits of this test.** The helpers planned and wrote no code. They were asked to list the rules, which prompts them to look. Codex was not tested; it gets no reminders and depends on `AGENTS.md` and the table.
