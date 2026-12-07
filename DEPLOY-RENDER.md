# Marble Arch Parking — Deploy to Render (one page)

Target: single Docker service on Render (Starter + 1 GB disk ≈ $7.25/mo).
Free tier will NOT work (no persistent disk → database wipes on every deploy).

## What you are deploying
- Backend: Node/Express API + SQLite (`DB_PATH=/data/parking.db` on the Render disk)
- Frontend: React/Vite app served by the same service (single container)
- Login enforced (`OPEN_ACCESS=false`, `NO_LOGIN=false`); first user is seeded `admin`
- M-Pesa runs in clearly-labelled MANUAL mode until Daraja credentials are added

## Step 1 — Code on GitHub
Repo root `frednjogu4/marble-arch-Parking`, branch `main`, must contain:
`render.yaml`, `Dockerfile`, `start.sh`, `backend/`, `frontend/`, `supabase/`,
`backend/.env.example`. Delete any `.zip` from the repo (bloat, not source).

## Start command (native services only — Blueprint/Docker ignores this)
If the service was created manually (not through the Blueprint), set:
- **Build Command:** `npm run build` (creates `frontend/dist`)
- **Start Command:** `npm start` (repo root; equivalent: `npm --prefix backend start`)

Never use `./start.sh` on Render — it is a local dev helper that launches the
Vite dev server and exits, so Render never sees a bound port
("Port scan timed out"). The backend must be the main process; it listens on
`0.0.0.0:$PORT` automatically (`PORT` is injected by Render).

## Step 2 — Render Blueprint
1. dashboard.render.com → **New → Blueprint** → select `marble-arch-Parking`
2. Leave **Blueprint Path empty** (defaults to `render.yaml` at root)
3. **Apply** (confirm **Starter** plan) → wait 3–5 min for first build

What `render.yaml` provisions: web service `marble-arch-parking` (docker,
health check `/api/health`), 1 GB disk mounted at `/data`, env
`DB_PATH=/data/parking.db`, `NODE_ENV=production`, `OPEN_ACCESS/NO_LOGIN=false`,
generated `JWT_SECRET` + `SEED_ADMIN_PASSWORD`.

## Step 3 — First login (do this immediately)
1. Render → service → **Environment** → copy `SEED_ADMIN_PASSWORD`
2. Open the service URL → log in as `admin` + that password
3. **Change the admin password** in the app right away

## Verify it worked
- `https://<your-service>.onrender.com/api/health` returns `{"ok":true,"db":"up",...}`
- `/` shows the login page (NOT a JSON message)
- `/api/dashboard` without login returns 401
- Startup logs show `Production configuration validated: JWT_SECRET set (value hidden); ...`
  (the log never prints the secret itself)
- Restart the service → log in again → data you entered is still there (disk works)

## Troubleshooting
| Symptom | Cause → fix |
|---|---|
| `Set JWT_SECRET to a long random secret of at least 32 characters in production` (process exits at startup) | `JWT_SECRET` missing, shorter than 32 chars, the dev value, or the unedited `.env.example` placeholder → Render → service → **Environment**: add `JWT_SECRET` (generate with `openssl rand -hex 32`), or redeploy through the Blueprint which auto-generates it. **If the service already boots with a valid secret, do NOT rotate it** — changing the secret invalidates every existing login token. Values are never logged by the app. |
| `NODE_ENV must be set to "production" on Render` | `NODE_ENV` missing on the service → set `NODE_ENV=production` (guards are otherwise silently disabled) |
| `OPEN_ACCESS and NO_LOGIN must be disabled in production` | Set both to `false` in the service environment, redeploy |
| `Set SEED_ADMIN_PASSWORD ... before initializing a production database` | Only on first boot of a **new** database → set a strong 12+ char password; existing databases do not need it |
| `Port scan timed out` | Render never saw the app bind `$PORT`. Check Logs for the first line `Starting Marble Arch Parking API (...)`: if it is absent, the Start Command never ran `backend/src/server.js` → set Start Command to `npm start`; if it is followed by the `JWT_SECRET` error, fix the environment variable (row above); never use `./start.sh` on Render |
| "Missing script: start" | Start Command is `npm start` at the repo root — the root `package.json` must contain the `start` script (present in current repo) |
| "Blueprint file render.yaml not found" | Wrong repo connected, or file missing → connect `marble-arch-Parking`, leave path empty |
| 502 right after Apply | Build still running or failed → wait, then check Logs |
| Data disappears after deploy | Disk not attached → check service has disk at `/data` |
| Login screen skipped / no password asked | `NO_LOGIN`/`OPEN_ACCESS` true → set both `false`, redeploy |
| M-Pesa "NOT_CONFIGURED" | Normal until Daraja keys are set → use manual recording |

## Costs (Oct 2026 pricing)
Starter $7/mo + 1 GB disk $0.25/mo ≈ **$7.25/mo**. Keep the disk — without it
SQLite resets on every deploy.

Fresh production databases do not create demo users. Existing databases may still contain demo accounts; disable or reset them before deployment. To put Cloudflare in front of this service, see [DEPLOY-CLOUDFLARE.md](DEPLOY-CLOUDFLARE.md).
