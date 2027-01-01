# Trippy

**Read `docs/ENGINEERING.md` first, in full, before any work, planning included.** It is the authoritative engineering guide for this repository: non-negotiable rules, provider cost discipline, verification expectations, and the Areas table. Claude Code loads it through the next line. Codex does not follow that line, so open the file yourself.

@docs/ENGINEERING.md

**Then read the file in `docs/guide/` of every area your task touches, before you plan or change anything there.** The architecture, the connector and the design system live in those. The guide's Areas table says which.

## Things that break the live app

Each line is a warning. The full rule is in the file named.

- Never edit a migration that exists. Add a new one with the next free number (`docs/guide/backend.md`).
- Never change the order in which `backend/src/index.js` mounts `/mcp` and the JSON parser: uploads from an assistant would break (`docs/guide/mcp.md`).
- Never run `/mcp` as a process of its own: every daily provider budget would double (`docs/guide/mcp.md`).
- Never make an Anthropic call except through `getClient(actor)`, taken before any `try` that turns errors into outcomes (`docs/guide/ai-lock.md`).
- Never rename or drop a field of the public share response, which old cached pages still read, and never widen a `pick` there (`docs/guide/access.md`).
- Never put the sign-in limiter back on the whole auth router: opening the app a few times would lock people out (`docs/guide/access.md`).
- Local Discovery work spends the same daily Google quota as the live app, so a long test can stop live searches until the next day (`docs/ops/google-cloud.md`).
- Never commit a real booking detail or personal information, and never pass `--no-verify` (`docs/ENGINEERING.md`).
- Never merge or push a branch cut from the history before 2026-12-24 (`docs/ops/deploy.md` has the test).
- Never push without the owner's word: this repository is public (`docs/DECISIONS.md`).

## Where things live

- **Make all guidance edits in `docs/ENGINEERING.md` or the area files in `docs/guide/`, never in this file.** It is a pointer by design, so that every tool reads identical rules. Do not copy guidance into it: this file once carried its own copy and drifted out of date. The one exception is the list above, because this is the only text every tool is certain to load (D-48-2).
- **There is no `CLAUDE.md`, on purpose.** Claude Code reads this file only while the repository has none, so never add one.
- Then read `docs/DECISIONS.md`, the settled cross-tool decisions that must not be re-litigated (external service tiers, closed follow-ups, deliberate non-fixes). Always read it before proposing work on a paid provider or anything marked CLOSED. When you settle something durable (an external service tier or quota, a "do not do this" ruling, a resolved follow-up), append it there in the same commit, not only to an agent's memory: memory is private to one tool and one machine, and another agent will not see it otherwise.
- Implementation plans live in `docs/superpowers/plans/`. Never rename that folder. Read a plan's status header before treating it as fact. Use the `implement-milestone`, `wrap-up` and `handoff` skills, where your tool has them, when the request matches them.
- Deploys go through the `deploy` skill, not ad-hoc ssh. The skill is shared by all the owner's projects (`~/.claude/skills/deploy/SKILL.md`); Codex reaches it through `.agents/skills/deploy/SKILL.md`. Trippy's own facts are in `docs/ops/deploy.md`.
