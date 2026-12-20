# API Security Review — Marble Arch Parking Management System

**Date:** 2026-12-20

---

## 1. Previously Existing Functionality
- All operational, configuration, user, customer, reporting, billing, access, validation, gate, and audit endpoints enforced server-side `requireAuth` and `requirePerm(...)` middleware.
- Only `/`, `/api/health`, `/api/auth/mode`, `/api/auth/login`, `/api/auth/auto-login` (disabled in production), and `/api/mpesa/callback` (optional token) were intentionally unauthenticated.
- Global rate limit (`2000 / 15m`), login rate limit (`40 / 15m`), and production CORS restriction (`origin: false` unless `CORS_ORIGINS` set).

## 2. Problems Discovered
- `POST /api/mpesa/callback` compared `MPESA_CALLBACK_TOKEN` with `!==` (non-constant-time).
- `GET /api/complimentary` crashed with a SQL syntax error (missing `JOIN`).
- `POST /api/notifications/:id/read` allowed marking any notification ID read across users/roles (IDOR).
- `GET /api/dashboard` leaked revenue, variance, and outstanding amounts to non-financial roles (`Security`).
- `GET /api/reports/shifts` and `GET /api/reports/user-activity` interpolated `Number(user_id)` directly into SQL text.
- Mutating payment/entry endpoints lacked `Idempotency-Key` deduplication.
- Cookie-authenticated CSRF protection was absent (not previously using cookies).
- `express.json({ limit: '2mb' })` was larger than needed; invalid JSON fell through to 500.
- `PUT /api/users/:id` logged full `req.body` into `audit_logs`.

## 3. Changes Implemented
- **Authentication & CSRF:** Every protected endpoint validates JWT signature (`HS256`), expiry, `revoked_tokens` table (`jti`), `users.active = 1`, `users.deleted_at IS NULL`, and `users.token_version === payload.ver`. Cookie-authenticated mutating calls require matching `x-csrf-token` header checked with `crypto.timingSafeEqual`.
- **Rate Limiting:** Global `2000/15m`; login tightened to `20/15m` (`LOGIN_RATE_LIMIT_MAX`); `sensitiveLimiter` (`60/15m`, configurable via `SENSITIVE_RATE_LIMIT_MAX`) added to `/api/auth/change-password`, `/api/users/:id/reset-password`, `DELETE /api/users/:id`, `/api/admin/backups/run`, and `/api/admin/backups/:id/verify`.
- **Idempotency (`Idempotency-Key`):** Enabled on `POST /api/sessions/entry`, `POST /api/sessions/:id/pay`, `POST /api/sessions/:id/exit`, `POST /api/monthly/subscriptions`, and `POST /api/invoices/:id/pay`. Duplicate replays return the stored response with `X-Idempotent-Replay: true`.
- **New Protected Endpoints:**
  - `POST /api/auth/refresh` (`requireAuth`) — rotates JWT and cookies cleanly.
  - `GET /api/dashboard/activity` (`requireAuth`, `sessions.view`) — paginated, searchable, filterable live vehicle activity.
  - `GET /api/admin/db/health` (`requireAuth`, `settings.manage`) — SQLite integrity, FK check, and financial snapshot.
  - `GET /api/admin/backups` (`requireAuth`, `settings.manage`) — backup ledger and retention info.
  - `POST /api/admin/backups/run` (`requireAuth`, `settings.manage`, `sensitiveLimiter`) — consistent online backup.
  - `POST /api/admin/backups/:id/verify` (`requireAuth`, `settings.manage`, `sensitiveLimiter`) — isolated temp-DB restore verification.
  - `GET /api/reports/outstanding` (`reports.financial` or `payments.view`) and `GET /api/reports/attendant-performance` (`reports.view`).
- **Parameterized Queries & Hygiene:** All `user_id` report filters now use `?` bindings; `POST /api/notifications/:id/read` enforces user/role scoping; `PUT /api/users/:id` audits explicit allow-listed fields only; `POST /api/mpesa/callback` uses `timingSafeEqualStr`.
- **Request Limits & Error Responses:** JSON limit reduced to `1mb`; clean `400 INVALID_JSON` and `413 PAYLOAD_TOO_LARGE` responses without stack traces.

## 4. Tests Completed
- Verified in `backend/src/security.test.js`: 401 on missing/tampered JWT, HttpOnly cookie + CSRF 403/201 enforcement, logout revocation, password change/reset revocation, complimentary 200 regression, notification IDOR 403, idempotency replay header, malformed JSON 400, login 429 rate limit, and CSP/security headers.
- Verified in `backend/src/dashboard.test.js`: Security role receives `financial_restricted: true` and `revenue: null`.

## 5. Remaining Limitations
- `MPESA_CALLBACK_TOKEN` is optional until configured; in production with Daraja enabled, it must be set to a strong random token.
- `GET /api/shifts/:id` permits any user with `shifts.view` to inspect shift details; if strict per-attendant shift privacy is desired, restrict cashiers/attendants to `s.user_id === req.user.id || hasPerm('shifts.review')`.

## 6. Items Requiring Owner Authorization
- Confirm whether cashiers/attendants should be restricted to viewing only their own past shifts.
- Set `MPESA_CALLBACK_TOKEN` when enabling Daraja callbacks.
