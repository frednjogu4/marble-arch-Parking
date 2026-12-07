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
- **Build Command:** `npm run build` (installs backend AND frontend dependencies
  with `npm ci`, then creates `frontend/dist` — without the backend install the
  Start Command dies with `Cannot find module 'express'`)
- **Start Command:** `npm start` (repo root; equivalent: `npm --prefix backend start`)
- **Health Check Path:** `/api/health` (must be set on manually-created services;
  the Blueprint sets it automatically)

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

## Reading Render's status honestly
- **`update_failed` on the latest deploy ≠ service down, and "Deployed" on the
  service ≠ latest code is live.** The service page shows the state of the last
  *successful* deploy; the deploy list shows each attempt. A string of
  `update_failed` entries after a "Deployed" badge means production is still
  running the OLD build while every new build crashed (typically before
  binding `$PORT` → `Port scan timed out`).
- Never treat the badge as proof: confirm with (1) deploy list — latest entry
  `live` for the expected commit SHA, (2) startup logs containing
  `Starting Marble Arch Parking API ...` then `Production configuration validated: ...`,
  (3) `GET /api/health` → `{"ok":true,"db":"up"}`.

## Environment variables & environment groups (service level)
Check **service → Environment** and, separately, any linked **environment
group** — group values are inherited and can shadow/omit service values.
Required names (values are secret, never paste them into tickets/chat):
`JWT_SECRET` (≥32 chars; never rotate a working one), `NODE_ENV=production`,
`OPEN_ACCESS=false`, `NO_LOGIN=false`, `DB_PATH=/data/parking.db`,
`SEED_ADMIN_PASSWORD` (fresh DB only), `PORT` (Render injects), optional
`MPESA_*`, optional `CORS_ORIGINS` (comma-separated allow-list; production
sends no cross-origin CORS headers when unset — same-origin UI needs none).

## Persistent storage — data location, backup, migration plan (OWNER APPROVAL REQUIRED)
**Current risk:** the live service is on the **Free plan with no disk**, while
production config expects `/data/parking.db`. Without a disk, the SQLite file
lives on the container's ephemeral filesystem and **is destroyed on every
deploy/restart**. The Free plan cannot attach a disk — a paid plan
(Starter per `render.yaml`) + 1 GB disk is required. **Do not change plan or
attach a disk without the owner's explicit approval (paid change).**

Determining where records live today (Render Shell, read-only):
```sh
ls -la /data /app/backend/data ./backend/data 2>/dev/null
node -e "const D=require('better-sqlite3');const p=process.env.DB_PATH||'backend/data/parking.db';const db=new D(p,{fileMustExist:true});for(const t of ['users','vehicles','parking_sessions','payments','audit_logs'])console.log(t,db.prepare('SELECT COUNT(*) c FROM '+t).get().c);console.log('integrity',db.pragma('integrity_check',{simple:true}));"
```
If the file is missing/0 bytes wherever you look, no production data exists yet
(all deploys failed before first successful boot) — then there is nothing to
migrate and the disk can be attached on the next deploy.

Backup BEFORE any storage change (safe, non-destructive; run in shell):
```sh
node -e "const D=require('better-sqlite3');const db=new D(process.env.DB_PATH||'backend/data/parking.db',{fileMustExist:true});db.pragma('wal_checkpoint(TRUNCATE)');db.backup('/data/parking-backup-'+Date.now()+'.db').then(()=>console.log('backup ok'))"
```
Migration plan (only after owner approves the paid plan + disk):
1. Attach 1 GB disk at `/data`; set `DB_PATH=/data/parking.db`.
2. If a pre-existing DB was found in step 1: copy it to `/data/parking.db`
   (keep the original in place until verified — never delete it first).
3. Redeploy. Verify: startup log, `/api/health`, record counts match the
   pre-migration counts exactly, `PRAGMA integrity_check` = `ok`,
   `PRAGMA foreign_key_check` = empty.
4. Rollback = detach nothing; restore the untouched original file / previous
   deploy. Only after a full verification window may the old copy be removed.

The app runs SQLite in `journal_mode=DELETE`, `synchronous=FULL`,
`foreign_keys=ON` — one file, one writer; Render runs a single instance, which
matches SQLite's single-writer requirement. Never run two instances against
the same file.

## Administrator recovery (no auth bypass, no credential exposure)
- Normal path: a second account with `users.manage` uses
  **Users → Reset password** (sets a temporary password + forces change at
  next login; audited).
- If NO administrator can log in: Render Shell →
  `DB_PATH=/data/parking.db node backend/scripts/reset-user-password.js <username>`
  — hidden prompt (never argv/logs), min 12 chars, bcrypt-stored, forces
  change at next login, writes `password_reset_recovery` to audit_logs.
  The script refuses to run if the database file does not exist.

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
