# Trippy

**Read `docs/ENGINEERING.md` first, in full, before any work, planning included.** It is the authoritative engineering guide for this repository: architecture, non-negotiable rules, the design system, provider cost discipline, and verification expectations. Claude Code loads it through the next line. Codex does not follow that line, so open the file yourself.

@docs/ENGINEERING.md

## Where things live

- **Make all guidance edits in `docs/ENGINEERING.md`, never in this file.** It is a pointer by design, so that every tool reads identical rules. Do not copy guidance into it: this file once carried its own copy and drifted out of date.
- **There is no `CLAUDE.md`, on purpose.** Claude Code reads this file only while the repository has none, so never add one.
- Then read `docs/DECISIONS.md`, the settled cross-tool decisions that must not be re-litigated (external service tiers, closed follow-ups, deliberate non-fixes). Always read it before proposing work on a paid provider or anything marked CLOSED. When you settle something durable (an external service tier or quota, a "do not do this" ruling, a resolved follow-up), append it there in the same commit, not only to an agent's memory: memory is private to one tool and one machine, and another agent will not see it otherwise.
- Implementation plans live in `docs/superpowers/plans/`. Never rename that folder. Read a plan's status header before treating it as fact. Use the `implement-milestone`, `wrap-up` and `handoff` skills, where your tool has them, when the request matches them.
- Deploys go through the `deploy` skill, not ad-hoc ssh. The skill is shared by all the owner's projects (`~/.claude/skills/deploy/SKILL.md`); Codex reaches it through `.agents/skills/deploy/SKILL.md`. Trippy's own facts are in `docs/ops/deploy.md`.
