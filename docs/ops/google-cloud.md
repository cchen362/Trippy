# Google Cloud — Trippy's own project and keys

**Status (2026-12-05): complete.** New project live; production and dev run on the new keys, verified end to end. The old key is deleted and `rag-comparison-app` is shut down (permanently deleted on or after 2027-01-04). Open only: the owner's in-app hotel check.

## Why this exists

Until December 2026 Trippy's Google key ("Trippy", created 2026-04-24) lived in the unrelated project `rag-comparison-app`. That project was abused on 1–4 Dec 2026 through a service-account key leaked from a different public repo (`RAG-Indexing-Comparison`). Trippy's key was not the vector: Google only lets a key reach Vertex AI or Gemini when it is bound to a service account, and the Trippy key never was. But sharing a project meant sharing its blast radius and its billing state, so Trippy now has an isolated project.

## Audit (2026-12-05)

| Question | Answer |
|---|---|
| Where is the key read? | One env var, `GOOGLE_PLACES_API_KEY`, required at boot by `backend/src/config.js`. Server-side only: sent as the `X-Goog-Api-Key` header. No `VITE_*` variable carries it, so it never reaches the browser bundle. |
| Where is it set? | Production: `/home/chee/Trippy/.env` (loaded by `docker-compose.yml` `env_file`). Dev: the repo-root `.env` and `backend/.env`. No CI, no Vercel/Netlify/Cloud Run. |
| Which Google APIs does the code call? | **Places API (New) only**, three methods: `places:autocomplete` and `places/{id}` details (`lookups.js`), `places:searchText` (`placeResolver.js`). Google Fonts and the `google.com/maps` deep links need no key. |
| Secrets in git history? | **None.** gitleaks over all history: the only hits were fixed fake test values (`trp_ab12cd34`, `newtrip-*` idempotency keys), now allowlisted in `.gitleaks.toml`. No `.env` other than `.env.example` was ever committed. No history scrub is needed. |
| GitHub | Repo is public. Secret scanning and push protection were already enabled. |
| Server egress | One public IPv4, no IPv6 egress. Not written here: the repo is public and the origin sits behind a Cloudflare Tunnel. Read it on the server with `curl -s -4 https://api.ipify.org`. |
| Real usage | 1,140 Places (New) requests in the 30 days to 2026-12-05 (~38 a day). |

## What exists now

| Item | Setting |
|---|---|
| Project | Name **Trippy**, ID **`trippy-zyroi-prod`** (`trippy-prod` was taken globally), number 607035057775, no organisation. Linked to "My Billing Account 1" — the only project linked to it. |
| Enabled APIs | **Places API (New)** only, plus the services Google enables on every new project (BigQuery, Logging, Monitoring, Storage…), left on: an API key cannot reach them and they cost nothing unused. |
| Key `trippy-prod-server` | API restriction: Places API (New). Application restriction: **IP address** of the server. Used by production. |
| Key `trippy-dev` | API restriction: Places API (New). Application restriction: **none** (the laptop's public IP changes as the owner travels). Used by local dev. |
| Daily quota caps | `SearchTextRequest`, `GetPlaceRequest`, `AutocompletePlacesRequest`: **150/day** each (~4× a normal day), lowered by the owner from the 300 first set on 2026-12-05. Google's own refusal confirmed 150 for `SearchTextRequest` on 2026-12-24; the other two have not been re-read in the console. The cap is per project, so production and local dev share it: one never-generated Discovery city opened in dev can use up the day's searches for production. The seven methods Trippy never calls (photo media, nearby search, media lookup/search, review posts lookup/search, user-content summary): **0/day**. A key's API restriction covers all of Places, so the zero caps are what keep a leaked key off those methods. |
| Budget "Trippy monthly" | SGD 20/month, all services, alerts at 50 / 90 / 100 % of actual spend, emailed to billing admins. |

**What a hit cap does.** Google refuses that method until the quota resets (midnight Pacific). Trippy logs `Google Places … failed` with Google's reason. Place verification falls back to Nominatim (Nominatim-first by design). Hotel autocomplete has no fallback: the hotel suggestion field shows an error for the rest of that day.

**Budget caveat, December 2026 only.** The console will not scope a budget to one project while only one project is linked, and an all-projects budget counts the whole billing account. So in December it reads SGD 624 / 20 (the fraud) and fires all three alerts once. It cannot warn about new Trippy spend until it resets on 1 January; the daily caps carry that protection meanwhile.

**Spend-cap enforcement.** Budgets can now hard-stop spending, but only for Gemini API, Vertex AI, Cloud Run and Cloud Run Functions — not Places. For any future project on Vertex or Gemini, use it: it would have stopped this incident.

**Kill switch not adopted.** A budget → Pub/Sub → disable-billing function was considered and not built: the per-day quota caps already stop runaway spend per method, without deploying a Cloud Function (one more service with billing-admin rights to secure) and without the all-or-nothing outage of unlinking billing from the whole project.

## Console traps met while setting this up

- **Enabling a Maps API auto-creates an unrestricted key** ("Maps Platform API Key", 32 APIs, no application restriction) through the Maps onboarding flow. Restrict or delete it at once; here it was renamed and restricted into `trippy-prod-server`.
- **The Maps console's "current project" drifts.** Its billing prompt once asked to *set the billing account for "RAG-Comparison-App"*. Read the project name on every billing screen before clicking.
- **Escape cancels the API-restriction picker.** Confirm a selection with its OK button.
- **The "key rotation completed" banner** on the old "Trippy" key was a display artefact: the admin-activity log for `apikeys.googleapis.com` in `rag-comparison-app` had no events in 30 days.

## Key swap (done 2026-12-05)

- Production: `GOOGLE_PLACES_API_KEY` in `/home/chee/Trippy/.env` replaced with `trippy-prod-server`, then `docker compose up -d trippy`. **`docker compose restart` does not re-read `env_file`** — the container must be recreated. The old line was kept in a mode-600 backup file until retirement, then deleted.
- Dev: the repo-root `.env` and `backend/.env` both hold `trippy-dev` (backend/.env wins over root — both must match). Restart a running backend to pick it up.

## Verification (2026-12-05)

1. `trippy-prod-server` from the server: autocomplete 200. From the laptop: **403 `ACCESS_DENIED`** — the IP lock is live.
2. `trippy-dev` from the laptop: 200.
3. Inside the recreated production container, Trippy's own `lookupHotelPredictions` and `lookupHotelDetails` returned "Park Hyatt Tokyo" with address and coordinates; `places:searchText` with the container's key returned 200. The container's key fingerprint matched `trippy-prod-server`; `/api/health` 200; no `Google Places … failed` in the log.
4. **Open — owner, in the app (full app restart first):** Logistics → add a hotel → type a hotel name → suggestions appear → pick one → the address and map pin fill in.

## Retirement (done 2026-12-05, owner's go-ahead)

1. Deleted the "Trippy" API key in `rag-comparison-app`. The console asks twice: a Delete button, then a second dialog where you must type `DELETE` — the first attempt silently did nothing because that second dialog was missed. The old key now returns `API_KEY_INVALID`; it stays restorable from "deleted credentials" for 30 days.
2. Shut down `rag-comparison-app` (IAM & Admin → Settings → Shut down, type the project ID). It is listed under "Resources pending deletion"; serving stopped, and the owner can still undo it within 30 days. This also ends the failing Vertex AI attempts against it.
3. Deleted both key backup files (laptop and server). Production re-checked afterwards: `/api/health` 200, hotel autocomplete returns results, no `Google Places … failed` in the log.

## Repo guardrails added

- `.gitignore` covers `.env.*` (except `.env.example`), `credentials/`, `*credentials*.json`, `*service-account*.json`, `*.pem`, `*.p12` — including the `.env.credentials` name that leaked in the other repo.
- `.githooks/pre-commit` runs gitleaks on staged changes, and `.githooks/commit-msg` on the commit message, with `.gitleaks.toml`. Enable them once per clone: `git config core.hooksPath .githooks`. They fail, loudly, if gitleaks is not installed. Until 2026-12-24 the config skipped test files by mistake; a rescan of all of `main` with that fixed found no secret.
- Trippy uses **no service-account JSON keys** and should not start to: an API key with API + IP restrictions is sufficient for a server calling Places.
