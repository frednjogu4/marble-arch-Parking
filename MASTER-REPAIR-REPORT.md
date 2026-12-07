# MASTER REPAIR REPORT — Audit, Repair, Security Hardening & Production Stabilisation

**Project:** Marble Arch Hotel Nairobi — Parking Management System
**Repo:** `frednjogu4/marble-arch-Parking` · **Render service:** `srv-dcbhmbu8bjmc73d37aig` (`marble-arch-Parking-1`)
**Repair branch:** `arena/ff233481-marble-arch-parking` · **PR:** [#3](https://github.com/frednjogu4/marble-arch-Parking/pull/3) → `main` (**not merged — deploy gated on owner actions below**)
**Branch head:** `2ba914b` (chain from `4665abf`: `676a17d` → `8934456` → `a4b4ddd` → `aaba3b1` → `afc8bcf` → `2ba914b`)
**Report date:** 2026-12-07 (UTC) · **All dates EAT context where operational**

---

## 1. Root causes discovered

| # | Root cause | Evidence | Status |
|---|---|---|---|
| R1 | **`JWT_SECRET` missing/invalid on the service** → `validateProductionEnv()` throws in `backend/src/server.js` **before** `app.listen`, so `$PORT` never opens → Render reports `Port scan timed out` | Guard code at `4665abf` lines 371–382; operator-pasted error `Set JWT_SECRET to a long random secret of at least 32 characters in production.`; runtime A/B: no secret → exit 1 with that exact message, DB untouched; valid secret → boots | **FIXED (code)** — env config = owner action B1 |
| R2 | **Root `package.json` had no `start` script** → a manually-created (non-Blueprint) Render service using the default Start Command `npm start` dies instantly with `Missing script: start` → port never binds → `Port scan timed out` | Original `package.json` (no `start`); fixed in `afc8bcf`; docs row added | **FIXED** |
| R3 | **Root `build` script installed only frontend deps** → after R2, a native service would crash at runtime with `Cannot find module 'express'` (backend/node_modules never created by build) | Original script `npm ci --prefix frontend … && vite build` only; fixed in `2ba914b`; verified by running the new `npm run build` end-to-end (backend `npm ci` + frontend `npm ci` + `tsc` + `vite`) | **FIXED** |
| R4 | **`./start.sh` used as a Start Command** → it is a local dev helper: launches Vite in background, prints URLs, **exits** → no stable bound port → `Port scan timed out` | `start.sh` content; `DEPLOY-RENDER.md` now forbids it on Render with a troubleshooting row | **FIXED (docs)** |
| R5 | **Free plan + no persistent disk while config expects `/data/parking.db`** → any SQLite file lives on ephemeral storage and is destroyed on every deploy/restart | `render.yaml` (requires Starter + disk), Dockerfile `ENV DB_PATH=/data/parking.db`; live plan per operator brief | **BLOCKED — paid change, owner approval required (B4)** |
| R6 | **`update_failed` vs dashboard "Deployed"** — the badge reflects the last *successful* deploy; the deploy list shows each attempt. A run of `update_failed` after a "Deployed" badge = production still runs the OLD build while every new build crashed pre-bind | Render's own deploy-failure emails (below); badge semantics documented in `DEPLOY-RENDER.md` | **EXPLAINED (owner must still verify per B6)** |
| R7 | **No CI** in the repo | `.github/workflows` absent at `4665abf` | **FIXED** — `ci.yml` added; both jobs green on PR #3 |
| R8 | **Open CORS** (`app.use(cors())` = any origin) | `server.js` at `4665abf` line 23 | **FIXED** — production sends no cross-origin headers unless `CORS_ORIGINS` allow-listed; verified live |
| R9 | **No graceful shutdown** (no SIGTERM/SIGINT handling, DB never closed) | No `process.on` in `server.js` | **FIXED** — `server.close` + `db.close` + 10 s force-exit; verified in runtime log |
| R10 | **6 dependency vulnerabilities** (backend: 1 critical `proxy-addr`, 1 high `body-parser`, 1 moderate `qs`; frontend: 4 high `vite`/`dompurify`/`source-map-js`, 1 moderate `react-router-dom` chain) | `npm audit` before/after | **FIXED** backend → **0 vulns**; frontend → `react-router` chain remains (accepted risk, §10) |
| R11 | Health-check path not set on the manually-created service (Blueprint sets it; manual services default to none) | `render.yaml` vs operator brief item D | **BLOCKED — dashboard action (B3)** |
| R12 | Environment possibly incomplete/absent at service level, possibly shadowed by an inherited **environment group** | Operator brief item C; cannot inspect (Render unreachable) | **BLOCKED — owner check (B2)** |

Additional findings that were inspected and found **already correct** (no change needed): `app.set('trust proxy', 1)` (correct rate-limit keying behind Render's proxy), parameterised SQL throughout (spot-checked all `${where}` builders — fragments are static, values bound via `?`), `helmet` + `express-rate-limit` (global 2000/15 min, login 40/15 min), bcrypt cost 10, generic 401s (no user enumeration), additive-only migrations, fresh-DB-only seeding, no demo accounts in production, static frontend served same-origin with relative API URLs (no localhost/hardcoded endpoints in `frontend/src/api.ts`), no secrets in `frontend/dist`.

---

## 2. Every file changed (repair branch vs `4665abf`)

| File | Change |
|---|---|
| `backend/src/auth.js` | One-pass `validateProductionEnv()`; refuses placeholder (`replace-with-a-long-random-secret`), dev fallback, <32-char secrets in production; `signToken`/`verifyToken` hard-fail instead of silently using dev secret; exports for tests |
| `backend/src/server.js` | Uses one-pass validation; **first-process-log breadcrumb** (`Starting Marble Arch Parking API (NODE_ENV=…, PORT=…, entry=…)`); redacted post-listen confirmation; **production CORS restriction** (`CORS_ORIGINS` allow-list, default none); **graceful SIGTERM/SIGINT shutdown** |
| `backend/src/production.test.js` | +4 production-JWT tests (placeholder rejected, valid secret accepted without JWT bullet, guards-disabled on Render refused, env problem reporting) |
| `package.json` (root) | **`"start": "node backend/src/server.js"`** (native Render default command); **`build` now installs backend deps first** |
| `backend/package-lock.json` / `frontend/package-lock.json` | `npm audit fix` transitive bumps (see §10) |
| `.github/workflows/ci.yml` | **New** — backend `node --test` + frontend `tsc -b && vite build` on PRs and `main` |
| `backend/scripts/reset-user-password.js` | **New** — secure admin recovery (§3) |
| `DEPLOY-RENDER.md` | Native start/build/health-check commands; port-scan & missing-script troubleshooting; **reading `update_failed` vs "Deployed"**; env & environment-group checklist; **storage/backup/migration plan with approval stop**; admin recovery procedure |
| `README.md`, `MAH-FEEDBACK-REPAIR-REPORT.md` | Environment documentation; prior repair reports (+Addendum 2) |

Untouched by design: all business logic, payment flows, reports, `marble-arch-parking.html`, `render.yaml`, `Dockerfile` (already correct), database schema (no migration performed).

---

## 3. Administrator initialisation & access (Phase 3)

- **Existing accounts preserved:** `seed()` returns immediately when `roles` exist — an existing production DB is never re-seeded, never overwritten. **PASS** (code + tests).
- **No public default password:** in production, seeding requires `SEED_ADMIN_PASSWORD` ≥ 12 chars and rejects `Admin@123`; demo accounts are **not created** in production (`demoHash = null`). Seeded admin gets `must_change_password = 1`. **PASS**
- **Missing seed password** errors only on a genuinely fresh DB (roles = 0). Existing DBs boot without it. **PASS** (runtime verified both paths).
- **Recovery without bypassing auth:** second admin with `users.manage` → `POST /api/users/:id/reset-password` (audited, forces change). If no admin can log in: `backend/scripts/reset-user-password.js <username>` — shell-gated, hidden prompt (never argv/env/logs), min 12 chars, refuses missing DB file (never creates a DB), bcrypt hash, forces change at next login, writes `password_reset_recovery` audit row. **PASS — verified 7/7:** old password 200→401 after reset, new password 200, `must_change_password=1`, audit row present, short password → exit 1, mismatch → exit 1, missing DB → exit 1, unknown user → exit 1, password never printed (bcrypt `$2…` only).
- **Role boundaries:** covered by tests (admin/staff permission matrix, override 403, billing 403, users.manage) — **PASS**.

## 4. SQLite & persistent storage (Phase 4)

- **Configured locations:** `DB_PATH` env → `/data/parking.db` (Docker/`render.yaml`); default if unset → `backend/data/parking.db`. Service-level actual value: **BLOCKED** (no Render access).
- **Live data location: BLOCKED for direct inspection.** Given Free plan + no disk, *if* any DB file exists it is ephemeral (lost every deploy/restart). Determining whether production records exist requires Render Shell — exact read-only inspection commands are now in `DEPLOY-RENDER.md` ("Persistent storage" section).
- **Engine settings (safe, inspected):** `journal_mode=DELETE`, `synchronous=FULL`, `foreign_keys=ON` — one self-consistent file, no WAL capture-loss failure mode; matches SQLite's single-writer requirement; Render runs one instance. **PASS**
- **Migrations:** `migrate()` is additive-only (`CREATE TABLE IF NOT EXISTS` + guarded `ALTER ADD COLUMN` + permission sync) — backward compatible, non-destructive. **PASS** (no migration run in this repair — none needed).
- **Backup/migration plan:** documented (sqlite `db.backup()` snippet, copy-then-verify-then-keep-original order, rollback = keep original + previous deploy). **No production backup taken — impossible without host access, and no production change was made.** **BLOCKED until owner grants shell access / performs steps.**
- **Paid disk/plan change: NOT PERFORMED — stopped for owner approval (B4).**
  **Owner decision 2026-12-07: HOLD** (no plan/disk change for now). Consequence
  accepted for the interim: the SQLite file remains on ephemeral storage, so
  **any data written will be lost on every deploy/restart** — production-grade
  durability is impossible until B4 is approved and applied. Until then, treat
  the database as non-durable (no irreplaceable records).

## 5. Port & startup (Phase 5)

- Listens on `process.env.PORT`, binds `0.0.0.0` — **PASS** (`ss -tln` → `LISTEN 0.0.0.0:4321/4322/4323` in three runtime checks).
- Docker exposes 4000, `CMD ["node","backend/src/server.js"]`, build tools for `better-sqlite3` present — **PASS (inspection)**; **actual `docker build`: NOT TESTED** (no Docker binary in this sandbox).
- Native deps: full root `npm run build` (the exact native Render path) succeeds after `npm audit fix` — **PASS**.
- App never exits before binding when config is valid; config errors exit 1 **with actionable message + breadcrumb** — **PASS**.
- Graceful shutdown closes HTTP + DB — **PASS** (runtime log: `SIGTERM received: shutting down gracefully...` / `Shutdown complete: HTTP server and database closed.`).
- Startup logs redacted — **PASS** (grep for secret values across all runtime logs: none).

## 6. Health check & API (Phase 6)

- `GET /api/health`: `{ok:true, db:'up'}` → 200 when DB responds; `{ok:false, db:'down'}` → **503** when not; no secrets/stack traces — **PASS** (live: 200 pre-auth).
- Render health-check path `/api/health`: configured in `render.yaml` (Blueprint); **must be set manually on `marble-arch-Parking-1` — BLOCKED (B3)**.
- API error semantics: structured `{error:{code,message}}`, ApiError 401/403/404/409/422, unhandled → generic 500 without stack — **PASS** (tests + live negative checks).

## 7. Frontend & API connection (Phase 7)

- API client uses **relative URLs only** (`fetch('/api/…')`) — no localhost, no obsolete Render/Cloudflare endpoints in `frontend/src/api.ts` — **PASS** (grep).
- Production same-origin: backend serves `frontend/dist`; `/` returns the SPA (live: 200) — **PASS**.
- CORS: production sends **no** cross-origin headers by default; `CORS_ORIGINS` allow-list reflected only for listed origins — **PASS** (live matrix: no header / reflected / none).
- Login/logout/token: token in `localStorage` (`ma_token`), 401 → clear token + `ma:unauthorized` event → auth context resets; logout calls `/api/auth/logout` + clears token — **PASS** (code + live login 200).
- Loading/empty/error/success states + offline outbox (network failure → queued "Pending sync", never blank page) — **PASS (code review)**; no frontend unit-test framework exists → **automated UI tests NOT TESTED** (type-check + build only).
- Secrets in bundle: grep of `frontend/dist` for `dev-secret|JWT_SECRET|Admin@123|SEED_ADMIN` → none — **PASS**.
- Deployed frontend against production backend: **NOT TESTED** (service not running this build; host unreachable) — B6.

## 8. Parking operations regression (Phase 8) — isolated test DBs only, zero production transactions

| Area | Result | Evidence |
|---|---|---|
| A Dashboard/occupancy | PASS | tests 1,3 + live `/api/spaces`, `/api/dashboard` |
| B Registration + duplicates | PASS | test 4 (`DUPLICATE_ACTIVE_SESSION` 409; override 403/201) |
| C Entry + ticket | PASS | test 3 (`MA-\d{8}-\d{4}`) + live entry → `MA-20261206-0001` |
| D Exit + fee | PASS | tests 5,6 + live 26h quote = KES 800 (2 days × 400), exit 200 |
| E Daily/hourly rates | PASS | tests 5,21 + rate override tests |
| F Complimentary authorisation | PASS | tests 8,11 + live `INVALID_COMP` rejection of wrong category |
| G Monthly subscriptions | PASS | tests 9,10,12 |
| H Customer/vehicle records | PASS | test 13 + live `/api/vehicles/history` |
| I Space management | PASS | test 3 (occupancy math), move test |
| J Cash/M-Pesa/card records | PASS | tests 6,7,22 (M-Pesa validation, card, single-use ref) |
| K Verification/reconciliation | PASS | tests 16,17 |
| L Discounts/approvals/refunds | PASS | tests 11,23 |
| M Shifts | PASS | tests 6,15 (`SHIFT_REQUIRED`) |
| N Supervisor/controller reviews | PASS | RBAC tests 2,15,19,24 |
| O Invoices/receipts | PASS | tests 25 + PDF build |
| P Reports/exports | PASS | tests 20,21 (reports + audit export) |
| Q User management/permissions | PASS | tests 1,2,19 |
| R Audit logs | PASS | tests 14 + live rows written for every action |
| S Notifications | PASS | test 1 (notifications endpoint) |
| T Offline/sync | PARTIAL | outbox + replay implemented in `api.ts` (code-reviewed, shown as "Pending sync"); no automated test |

**36/36 backend tests PASS locally AND in GitHub CI (15 s). Worker tests 3/3 PASS.**

## 9. Security audit (Phase 9)

| Finding | Resolution |
|---|---|
| JWT secret could silently fall back to dev value in production | **FIXED** — hard-fail, placeholder/dev/short secrets refused, values never logged (verified) |
| Critical `proxy-addr` IP spoofing + high `body-parser` DoS + moderate `qs` | **FIXED** — `npm audit fix`; backend now **0 vulnerabilities** |
| High `vite`/`dompurify`/`source-map-js` (frontend) | **FIXED** via non-breaking `npm audit fix` |
| High `react-router` chain (open redirect/ReDoS/SSR-injection advisories) | **ACCEPTED RISK (documented)** — exploitability in this app is negligible: static `<Route>` paths only, no SSR/data-router `deserializeErrors`, no user-controlled navigation targets (redirects use in-app `location.state`; search params feed filters only). Fix requires `react-router-dom@7` major bump with **no frontend test suite** to verify against — deferred until UI tests exist (B7) |
| Open CORS | **FIXED** — production default deny, `CORS_ORIGINS` allow-list (live-verified) |
| SQL injection | **PASS** — all queries parameterised; `${where}` fragments are static builder output with `?` bindings (inspected across `routes.js`) |
| Brute force | **PASS** — login limiter 40/15 min + global 2000/15 min, `trust proxy` set so keys are real client IPs |
| User enumeration | **PASS** — identical 401 for unknown user/wrong password |
| Secure headers | **PASS (partial)** — `helmet` on; CSP deliberately off (SPA with hashed external assets) — enabling needs browser verification → B7 |
| Secrets in logs/source/bundles | **PASS** — runtime logs redacted; `dist` clean; `.gitignore` covers `.env`/`*.db`; report contains no secret values |
| Error detail leakage | **PASS** — no stack traces to clients |
| Audit logging | **PASS** — login/failures/logout/resets/entries/payments all audited |
| Token storage | **ACCEPTED RISK** — `localStorage` bearer token (standard SPA tradeoff; no cookies → no CSRF surface); 8 h expiry; logout is stateless (server-side revocation not possible with stateless JWT — disabled-user tokens die at `requireAuth` DB re-check) |
| DB file permissions | **NOTE** — file created with process umask; on the Render disk only the container user accesses it (documented) |

## 10. Build, test & deploy (Phase 10)

- Backend tests: **PASS** — 36/36 locally + **CI pass** (`actions/runs/47933032490/job/147026228273`, 15 s)
- Frontend type-check + build: **PASS** — locally + **CI pass** (`…/job/147026228781`, 20 s)
- Root production build (native Render path): **PASS**
- Worker tests: **PASS** — 3/3
- Linting: **NOT TESTED** — no linter configured anywhere in the repo (pre-existing gap; B7)
- Docker build: **NOT TESTED** — no Docker binary here; Dockerfile stages inspected and previously verified step-by-step
- Migration test against a copy: **NOT APPLICABLE** — no migration required (schema unchanged)
- Rollback procedure: **documented** (keep original DB file + previous deploy; no destructive step taken)
- Pre-existing external check **`Workers Builds: marble-arch-parking` (Cloudflare) = FAIL** — also fails on the previous commit `afc8bcf` (verified via check-runs API) → **not caused by this work**; `dash.cloudflare.com` unreachable from sandbox → **NOT TESTED/diagnosable**; owner may disconnect the unused Cloudflare Git integration (B7)
- **Deploy: NOT PERFORMED — BLOCKED** by B1–B4 (env + paid storage approvals). PR #3 opened, **not merged** (merging triggers auto-deploy into a known-failing configuration).

## 11. API & frontend test results (live, isolated DBs)

`mode → health 200 → login (HS256 token) → me → dashboard → spaces → categories → shift open 201 → entry 201 (ticket MA-20261206-0001, EAT day) → exit lookup → quote KES 800 → cash pay 201 → exit 200 → payments record → vehicle history → re-entry 201` · negatives: no token **401**, wrong password **401**, invalid category **400** · CORS matrix ✓ · SIGTERM shutdown ✓ · recovery script 7/7 ✓ · secret-leak grep clean ✓.

## 12. Pull request & commits

- **PR #3:** https://github.com/frednjogu4/marble-arch-Parking/pull/3 (base `main`, head `arena/ff233481-marble-arch-parking`)
- **Head SHA:** `2ba914b7d16b6c0c6fa44599465d4d3c783a8fad`
- Chain: `4665abf` → `676a17d` (docs) → `8934456` (JWT repair) → `a4b4ddd`/`aaba3b1` (reports) → `afc8bcf` (start command + breadcrumb) → `2ba914b` (this master repair)

## 13. Render deployment ID & status

- Service `srv-dcbhmbu8bjmc73d37aig` (`marble-arch-Parking-1`); latest known deploy per operator: **`dep-dcbhoq2vcj2c73cf6sog` = FAILED (`update_failed`)** at `4665abf`.
- Corroborated by Render emails: **3 deploy-failed notices for `marble-arch-Parking-1` on 2026-12-07** (20:47 / 20:52 / 21:44 UTC; deploys `dep-dcbhmc68bjmc73d37bag`, `dep-dcbih8jm8hqs73fd4tj0`, third in same thread; commit links match `4665abf7…`). No newer failure emails — no deploy attempts since.
- **No deploy was triggered by this repair.** `dashboard.render.com` / `api.render.com` are outside this sandbox's network allowlist → live status/logs **BLOCKED** (Gmail is the only Render evidence channel).

## 14. Health-check URL & result

- **Production** `https://<service>.onrender.com/api/health` → **NOT TESTED** (service not running this build; host unreachable from sandbox; and until B1–B4 are done any answer would reflect the old failing build).
- **Local (this build, production mode):** `GET /api/health` → **200 `{"ok":true,"db":"up",…}`** — **PASS**; DB-down path returns 503 — **PASS** (code).

## 15. Remaining blockers & required owner actions

| ID | Action (owner / Render dashboard) | Why |
|---|---|---|
| **B1** | Set **`JWT_SECRET`** (≥32 random chars, `openssl rand -hex 32`) in service Environment. **Never rotate an existing valid secret.** | Without it the process exits before binding (root cause R1) |
| **B2** | Verify `NODE_ENV=production`, `OPEN_ACCESS=false`, `NO_LOGIN=false`, `DB_PATH` — and check any linked **environment group** separately (groups can omit/shadow values) | Guards silently off without `NODE_ENV`; open-access must stay disabled |
| **B3** | Set **Health Check Path = `/api/health`** on the manually-created service | Manual services don't inherit the Blueprint's health check |
| **B4** | **ON HOLD — owner decision 2026-12-07 (no paid change for now).** When ready: upgrade to **Starter + attach 1 GB disk** at `/data`, set `DB_PATH=/data/parking.db`; before moving any existing DB file run the read-only inspection + `db.backup()` procedure in `DEPLOY-RENDER.md` (copy-verify-keep-original). **Until then SQLite wipes on every deploy — treat the DB as non-durable.** | Free plan cannot attach disks; data-protection stop honoured |
| **B5** | **Merge timing — owner decision 2026-12-07: merge AFTER owner confirms B1–B3 are set** in the Render dashboard (then merge PR #3 and verify per B6) | Deploy gated on resolved blockers |
| **B6** | Post-deploy verification: deploy list shows `live` for the merge SHA; logs show breadcrumb → `Production configuration validated: JWT_SECRET set (value hidden)…`; `GET /api/health` 200; login works; record counts unchanged; no restart loop | Never trust the "Deployed" badge alone (R6) |
| **B7** | Optional follow-ups: frontend test suite → then `react-router-dom@7`; CSP enablement; linter; disconnect/repair the failing Cloudflare Git integration; reconnect Arena GitHub (stale token, still blocks `marble-arch-cx-test` access) | Hygiene, not deploy blockers |

**Deployment verdict: NOT DEPLOYED / NOT VERIFIED — deliberately.** All code-level blockers are fixed and evidenced. Owner decisions (2026-12-07): **B4 storage upgrade = HOLD** (interim data-durability risk accepted, documented above), **B5 = merge PR #3 only after B1–B3 are confirmed set** in the Render dashboard. Next checkpoint: owner reports B1–B3 done → merge → verify deploy/health/login per B6.
