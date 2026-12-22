---
name: deploy
description: Deploy the current project to its production server. Use when the user says "push to live", "deploy", "deploy to production", "merge and deploy", or invokes /deploy. Covers pre-flight checks, merge/push, backup, server update, health checks, the owner's click-script, and rollback.
---

# Deploy to Production

**The steps live in the owner's shared skill, `~/.claude/skills/deploy/SKILL.md` (on Windows `C:\Users\cchen362\.claude\skills\deploy\SKILL.md`). Read that file and follow it exactly.** Trippy's own facts are in `docs/ops/deploy.md`.

If you can't read the shared file, stop and tell the owner. Don't deploy from the facts file alone.

This file is a pointer, not a copy, so there is one procedure and not two that silently diverge.
