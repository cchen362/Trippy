# Trippy: deploy facts

The steps are in the `deploy` skill (`~/.claude/skills/deploy/SKILL.md` on the owner's machine). This file holds only what is specific to Trippy. Verified 2026-12-22. Never put a secret here.

| Fact | Value |
|---|---|
| Deploy branch | `main` |
| Test and build | `cd backend; npm test`, then `cd frontend; npm test` and `npm run build` |
| Server | `ssh chee@100.94.82.35` (key auth) |
| Folder on the server | `~/Trippy` (capital T), a git clone of this repo |
| Rebuild and restart | `docker compose up -d --build` |
| Containers | `trippy-trippy-1` (the app), `trippy-cloudflared-1` (its Cloudflare Tunnel) |
| Startup logs | `docker logs --since 10m trippy-trippy-1` |
| Health check (on the server) | `curl -s http://localhost:6768/api/health` answers `"status":"ok"` and `"db":"connected"` |
| Public address | `https://trippy.zyroi.com` |

## Data and backup

- The database is `~/Trippy/data/trippy.db` (SQLite, WAL mode). It lives outside the container, so a rebuild doesn't touch it.
- **Take a backup:** run `~/trippy-backup.sh` on the server. It uses `sqlite3 .backup`, checks the copy's integrity, and writes `~/backups/trippy-<date>-<time>.db`.
- **Confirm it:** the command exits 0 and the last line of `~/backups/trippy-cron.log` for that file says `OK`. The script deletes its own backups after 14 days. The same script runs nightly at 03:00.
- `~/Trippy/data` is owned by root and there is no passwordless sudo, so a restore can't be a plain copy. No restore has been rehearsed: agree the method with the owner first.

## Migrations

They run by themselves, in order, when the app starts (`runMigrations`, called from `backend/src/index.js`). The app doesn't log them. If a deploy carries new ones, confirm each filename is listed by this command on the server:

```bash
sqlite3 -readonly ~/Trippy/data/trippy.db "SELECT filename FROM _migrations ORDER BY filename DESC LIMIT 5;"
```

## Standing checks for the owner's click-script

1. Close the app fully and reopen it, twice. An open app keeps the old version until then.
2. The trip list loads.
3. One trip's Plan, Map and Today tabs open.

## Watch out for

- **The history of `main` was rewritten on 2026-12-24** to take real booking references out of the public repository. Every commit from 2026-12-21 on has a new id; authors, dates and messages are unchanged.
  - The first deploy after that date can't `git pull`. On the server, once: `git fetch origin`, then `git reset --hard origin/main`. `data/` and `backups/` are untracked, so the reset doesn't touch them. Delete this sub-point when it is done.
  - Never merge or push a branch that was cut from the old history: it would publish the references again. A branch with work from 2026-12-21 or later is safe only when `git merge-base --is-ancestor 1bf35b9 <branch>` succeeds. If it doesn't, rebase its own commits onto `main`. Don't write an old commit id in this repository: GitHub may still open it.
- Port 3001 on the server is a different app (medical-companion). Its "Authentication required" answer looks like Trippy and isn't.
- The app port is bound to `127.0.0.1` only (D-41-10), so the health check works on the server and not from another machine.
- `git status` on the server always lists `backups/` and `data/` as untracked. That is expected.
