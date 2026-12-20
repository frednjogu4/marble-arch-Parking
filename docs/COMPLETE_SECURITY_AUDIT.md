# Complete Security Audit — Marble Arch Parking Management System

**Audit Date:** 2026-12-20  
**Repository:** `frednjogu4/marble-arch-Parking`  
**Base Commit:** `a30f7ddb013d563d63659589345ddfbea2abaa23` (`main`)  
**Working Branch:** `arena/b138c85b-marble-arch-parking` (Arena session branch; fixed name)

---

## 1. Previously Existing Functionality
- HS256 JWT authentication (`jsonwebtoken`) with 8-hour expiry, `JWT_SECRET` production strength validation (`>= 32` chars, rejecting dev fallback and `.env.example` placeholder), and `OPEN_ACCESS` / `NO_LOGIN` production rejection guards.
- `bcryptjs` password hashing (cost factor 10) for all user accounts and forced password change (`must_change_password = 1`) for initial admin and newly created users.
- Single-source-of-truth RBAC permission matrix in `backend/src/auth.js` covering 8 roles (`Administrator`, `Manager`, `Controller`, `Supervisor`, `Cashier`, `Parking Attendant`, `Security`, `Accounts`) and 48 permission codes.
- Express rate limiting (`express-rate-limit`), Helmet base headers, production CORS restriction (`CORS_ORIGINS`), safe error middleware hiding stack traces, and SQLite parameterized queries across routes.
- Honest M-Pesa Daraja architecture returning HTTP `501 MPESA_NOT_CONFIGURED` when credentials are absent (never fabricating successful live M-Pesa payments).

## 2. Problems Discovered
| ID | Severity | Area | Finding |
|----|----------|------|---------|
| S1 | **Critical** | Payments / M-Pesa | `backend/src/mpesa.js` constructed `payload` for Daraja STK push but omitted `body: payload` from `httpJson(...)`, causing live STK requests to fail. |
| S2 | **High** | Availability / SQL | `GET /api/complimentary` in `backend/src/routes.js` was missing the `JOIN` keyword before `parking_sessions s ON s.id = ca.session_id`, causing a SQLite syntax error crash. |
| S3 | **High** | Auth / Session Storage | JWT was stored in browser `localStorage` (`ma_token`), exposing active session tokens to any XSS payload. |
| S4 | **High** | Auth / Revocation | `POST /api/auth/logout` only wrote an audit log row — JWTs remained valid until expiry (8h). Password changes, admin resets, and account deactivations did not revoke existing tokens. |
| S5 | **High** | HTTP Security Headers | `helmet({ contentSecurityPolicy: false })` disabled Content Security Policy entirely. |
| S6 | **Medium** | CSRF | Moving to cookie auth requires CSRF protection for state-changing requests. |
| S7 | **Medium** | Authorization / IDOR | `POST /api/notifications/:id/read` updated any notification row by numeric ID without checking `user_id` or `audience_role`. |
| S8 | **Medium** | Auth Timing / Brute Force | Login returned immediately without bcrypt comparison when username was unknown (timing side-channel). Login rate limiter allowed 40 attempts/15 min. |
| S9 | **Medium** | M-Pesa Callback | `MPESA_CALLBACK_TOKEN` comparison used `!==` instead of constant-time comparison. |
| S10 | **Medium** | RBAC / Data Exposure | `GET /api/dashboard` returned revenue, variance, and outstanding aggregates to any role with `dashboard.view` (including `Security`). |
| S11 | **Medium** | Offline Sync / Idempotency | Client offline outbox had no server-side `Idempotency-Key` protection against duplicate ticket/payment replay, and did not cleanly pause on HTTP `401` or flag HTTP `409` conflicts separately. |
| S12 | **Low** | Audit Hygiene & SQL Style | `PUT /api/users/:id` logged raw `req.body` into `audit_logs`. `GET /api/dashboard` wrote an audit row on every 60s poll. `reports/shifts` and `reports/user-activity` concatenated `Number(user_id)` into SQL strings instead of binding `?`. |
| S13 | **Low** | Error Handling / Body Limit | JSON body limit was `2mb` (above the ~500KB logo cap), and malformed JSON payloads fell through to generic 500 handling. |

## 3. Changes Implemented
- **HttpOnly Cookie Auth + CSRF (`backend/src/auth.js`, `backend/src/server.js`, `frontend/src/api.ts`, `frontend/src/auth.tsx`):**
  - Login/auto-login/refresh issue `ma_session` (`HttpOnly; SameSite=Lax; Secure` in production/HTTPS) and `ma_csrf` (`SameSite=Lax; Secure` in production/HTTPS).
  - Double-submit CSRF enforcement via `crypto.timingSafeEqual` on all cookie-authenticated mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`).
  - Frontend uses `credentials: 'include'`, attaches `x-csrf-token`, and purges any legacy `ma_token` from `localStorage` automatically (safe, zero-lockout migration).
  - Bearer / `x-auth-token` headers remain accepted for API clients and automated tests (backward compatible).
- **Server-Side Session Revocation (`backend/src/db.js`, `backend/src/auth.js`, `backend/src/server.js`):**
  - Added `jti` (UUID v4) and `ver` (`users.token_version`) claims to signed HS256 JWTs.
  - Added `revoked_tokens` table checked on every authenticated request; `POST /api/auth/logout` immediately revokes the `jti`.
  - Added `token_version` column on `users` via non-destructive `migrate(db)`; bumped on password change, admin password reset, role change, deactivation, and soft-delete so all prior sessions terminate immediately.
  - Added `POST /api/auth/refresh` for safe token rotation.
- **Active Content Security Policy & Hardening (`backend/src/server.js`):**
  - Enabled Helmet CSP: `default-src 'self'; base-uri 'self'; font-src 'self' data:; form-action 'self'; frame-ancestors 'self'; img-src 'self' data: blob:; object-src 'none'; script-src 'self'; script-src-attr 'none'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'self' blob:` (plus `upgrade-insecure-requests` and HSTS in production).
  - Tightened JSON limit to `1mb`; malformed JSON returns clean `400 INVALID_JSON` and oversized bodies return `413 PAYLOAD_TOO_LARGE` without stack traces.
  - Tightened login rate limit to `20` attempts per 15 min (configurable via `LOGIN_RATE_LIMIT_MAX`), added `sensitiveLimiter` on password change, user reset/delete, and backup operations, and added constant-time dummy bcrypt check on unknown usernames.
  - Configured CORS allow-list with `credentials: true` when `CORS_ORIGINS` is set in production.
- **API & Logic Bug Fixes (`backend/src/mpesa.js`, `backend/src/routes.js`, `backend/src/server.js`):**
  - Passed `body: payload` in Daraja `initiateStkPush`.
  - Used `timingSafeEqualStr` for `MPESA_CALLBACK_TOKEN`.
  - Fixed missing `JOIN` keyword in `GET /api/complimentary`.
  - Scoped `POST /api/notifications/:id/read` by `user_id` and `audience_role` (returns `403` on cross-user/role attempts).
  - Parameterized `user_id` filters in `/api/reports/shifts` and `/api/reports/user-activity`.
  - Restricted financial aggregates in `GET /api/dashboard` when user lacks `payments.view` / `reports.financial`.
  - Replaced raw `req.body` audit logging on `PUT /api/users/:id` with explicit allow-listed fields; removed noisy audit row on `GET /api/dashboard` polling.
- **Offline Outbox & Idempotency (`backend/src/db.js`, `backend/src/server.js`, `backend/src/routes.js`, `frontend/src/api.ts`):**
  - Added `idempotency_keys` table + middleware on entry, payment, exit, subscription creation, and invoice payment endpoints.
  - Outbox tracks `pending | syncing | failed | conflict`, `idempotencyKey`, `attempts`, `lastAttempt`, validates structure before replay, pauses safely on `401` without discarding queued records, and surfaces true sync state in the topbar modal and Notifications page.

## 4. Tests Completed
- All **51/51 backend tests** pass (`app.test.js`, `merge.test.js`, `production.test.js`, `security.test.js`, `backup.test.js`, `dashboard.test.js`).
- All **3/3 Cloudflare Worker proxy tests** pass.
- Frontend TypeScript check (`tsc -b`) and Vite production build succeed cleanly.
- Live isolated smoke test verified active CSP header, cookie + CSRF auth, `/api/health`, backup creation, and temp restore verification.

## 5. Remaining Limitations
- `style-src 'unsafe-inline'` remains enabled to support React inline style attributes (e.g., bar chart dynamic heights); future hardening could migrate to CSS variables / nonces.
- `revoked_tokens` and `idempotency_keys` are stored in SQLite and pruned on login; very high multi-instance deployments would require a shared store (Redis/PostgreSQL).
- Headless browser (Playwright/Chromium) automated screenshot verification was unavailable inside the sandbox network allow-list; CSP compatibility was verified via HTTP headers, static asset serving, and live React bundle analysis.
- Open PR #4 (`arena/ff233481-marble-arch-parking`) addresses race-safe first-run seeding; this branch also implements transactional race-safe seeding with an in-lock `roleCount` re-check. Owner should resolve/close PR #4 appropriately when reviewing this PR.

## 6. Items Requiring Owner Authorization
- Verify `NODE_ENV=production`, `JWT_SECRET` (≥ 32 chars), `SEED_ADMIN_PASSWORD` (≥ 12 chars, fresh DB only), `OPEN_ACCESS=false`, `NO_LOGIN=false` in hosting environment.
- Confirm whether `CORS_ORIGINS` is needed (not required for single-port Render/Docker deployment).
- Supply legitimate Safaricom Daraja credentials and `MPESA_CALLBACK_TOKEN` if live M-Pesa STK push is to be enabled.
- Approve merge and manual deployment after reviewing test results and live preview.
