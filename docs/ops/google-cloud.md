# Google Cloud — Trippy's own project and keys

**Status (2026-12-05):** audit done, repo hardened; console steps 1–6 waiting for the owner; key swap, verification and retirement follow.

## Why this exists

Until December 2026 Trippy's Google key ("Trippy", created 2026-04-24) lived in the unrelated project `rag-comparison-app`. That project was abused on 1–4 Dec 2026 through a service-account key leaked from a different public repo (`RAG-Indexing-Comparison`). Trippy's key was not the vector, but sharing a project meant sharing its blast radius and its billing state. Trippy now gets an isolated project.

## Audit (2026-12-05)

| Question | Answer |
|---|---|
| Where is the key read? | One env var, `GOOGLE_PLACES_API_KEY`, required at boot by `backend/src/config.js`. Server-side only: sent as the `X-Goog-Api-Key` header. No `VITE_*` variable carries it, so it never reaches the browser bundle. |
| Where is it set? | Production: `/home/chee/Trippy/.env` (loaded by `docker-compose.yml` `env_file`). Dev: the repo-root `.env` and `backend/.env`. All three held the same key. No CI, no Vercel/Netlify/Cloud Run. |
| Which Google APIs does the code call? | **Places API (New) only** — `places:autocomplete` (`lookups.js`), `places/{id}` details (`lookups.js`), `places:searchText` (`placeResolver.js`). Google Fonts and the `google.com/maps` deep links need no key. |
| Secrets in git history? | **None.** gitleaks over all history: the only hits were fixed fake test values (`trp_ab12cd34`, `newtrip-*` idempotency keys), now allowlisted in `.gitleaks.toml`. No `.env` other than `.env.example` was ever committed. No history scrub is needed. |
| GitHub | Repo is public. Secret scanning and push protection were already enabled. |
| Server egress | One public IPv4, no IPv6 egress. Not written here: the repo is public and the origin sits behind a Cloudflare Tunnel. Read it on the server with `curl -s -4 https://api.ipify.org`. |

## Console steps (owner)

Do these signed in as the account that owns the billing account. Order matters: restrict the keys before pasting them anywhere.

1. **Project.** Create `trippy-prod` (no organisation needed). Link it to the billing account and re-enable billing on *this project only*. Never re-enable billing on `rag-comparison-app`.
2. **APIs.** APIs & Services → Library → enable **Places API (New)** (`places.googleapis.com`). Nothing else. (Do not enable the legacy "Places API" — Trippy does not call it.)
3. **Server key** — APIs & Services → Credentials → Create credentials → API key. Name it `trippy-prod-server`.
   - Application restriction: **IP addresses** → the server's public IPv4 (run `curl -s -4 https://api.ipify.org` on the server).
   - API restriction: **Restrict key** → Places API (New) only.
4. **Dev key** — a second key, `trippy-dev`.
   - Application restriction: **None** (the laptop's public IP changes as you travel; an IP lock would break dev).
   - API restriction: Places API (New) only.
   - It shares the project's daily caps (step 5), which is what bounds it.
5. **Hard caps** — APIs & Services → Places API (New) → Quotas & System Limits. Before setting them, open the *old* project's Places API (New) → Metrics page and note the busiest day of the last 30 days. Set each **per-day** request limit (autocomplete, get place, search text) to about **3× that peak**, or to 300/day if the old metrics are empty. A quota cap is a hard stop: once hit, Google refuses further calls that day, Trippy logs `Google Places … failed`, and Nominatim-first discovery carries on.
6. **Budget** — Billing → Budgets & alerts → scope to `trippy-prod`, amount SGD 20/month, alerts at 50 / 90 / 100 % of actual spend, email to billing admins.

**Kill switch not adopted.** A budget → Pub/Sub → disable-billing function was considered and not built: the per-day quota caps in step 5 already stop runaway spend per API, without deploying a Cloud Function (one more service with billing-admin rights to secure) and without the all-or-nothing outage of unlinking billing from the whole project.

## Key swap (agent, after the owner shares the keys)

The owner pastes the two keys into chat or straight into the files — never into a committed file.

- Production: replace the `GOOGLE_PLACES_API_KEY=` line in `/home/chee/Trippy/.env` with the `trippy-prod-server` key, then `docker compose up -d trippy`. **`docker compose restart` does not re-read `env_file`** — the container must be recreated.
- Dev: same line in the repo-root `.env` and `backend/.env` with the `trippy-dev` key; restart the backend (backend/.env wins over root — both must match).

## Verification

1. From the server: one request to each of the three methods with the new key returns 200.
2. From the laptop with the **server** key: refused with `API_KEY_IP_ADDRESS_BLOCKED` (proves the IP lock is live).
3. Server container log shows no `Google Places … failed` after a real lookup.
4. Owner, in the app (full app restart first): Logistics → add a hotel → type a hotel name → suggestions appear → pick one → the address and map pin fill in. That exercises autocomplete and details on the production key.

## Retirement (after verification, owner's go-ahead)

1. In `rag-comparison-app`: delete the "Trippy" API key.
2. Shut down `rag-comparison-app` (IAM & Admin → Settings → Shut down). Google holds it 30 days before deletion.

## Repo guardrails added

- `.gitignore` covers `.env.*` (except `.env.example`), `credentials/`, `*credentials*.json`, `*service-account*.json`, `*.pem`, `*.p12` — including the `.env.credentials` name that leaked in the other repo.
- `.githooks/pre-commit` runs gitleaks on staged changes with `.gitleaks.toml`. Enable it once per clone: `git config core.hooksPath .githooks`. It fails, loudly, if gitleaks is not installed.
- Trippy uses **no service-account JSON keys** and should not start to: an API key with API + IP restrictions is sufficient for a server calling Places.
