# Changelog — Marble Arch Parking Security Remediation & Dashboard Redesign

**Branch:** `arena/b138c85b-marble-arch-parking` (from `main` `a30f7ddb`)  
**Date:** 2026-12-20

> **Branch note:** Arena sessions operate on one fixed working branch (`arena/b138c85b-marble-arch-parking`). A separate branch named `feature/marble-arch-parking-security-dashboard` was not created to preserve session tracking.

---

## Security & Authentication
- Migrated frontend auth from `localStorage` JWT to `HttpOnly; SameSite=Lax; Secure` (production/HTTPS) cookie auth (`ma_session`) with double-submit CSRF protection (`ma_csrf` + `x-csrf-token` verified via `crypto.timingSafeEqual`). Legacy `localStorage` tokens are cleared automatically. Bearer/`x-auth-token` headers remain supported for API compatibility.
- Added server-side JWT revocation via `jti` + `revoked_tokens` table (immediate invalidation on logout and token rotation on `/api/auth/refresh`).
- Added `users.token_version` column via non-destructive migration; bumped on password change, admin password reset, role change, deactivation, and soft delete to invalidate prior sessions immediately.
- Enabled tested production Content Security Policy via Helmet, HSTS in production, strict `referrerPolicy`, tighter JSON body limit (`1mb`), clean `400`/`413` error handlers, tighter login rate limiting (`20/15m`), `sensitiveLimiter` on sensitive routes, and constant-time dummy bcrypt check on unknown usernames.
- Fixed IDOR in `POST /api/notifications/:id/read`, parameterized `user_id` filters in `/api/reports/shifts` and `/api/reports/user-activity`, replaced raw `req.body` audit log on user update, stopped polling spam in `audit_logs`, and used `timingSafeEqualStr` for `MPESA_CALLBACK_TOKEN`.
- Added `idempotency_keys` table and `Idempotency-Key` middleware for entry, payment, exit, monthly subscription, and invoice payment mutations.

## Bug Fixes
- Fixed critical missing `body: payload` bug in `backend/src/mpesa.js` (`initiateStkPush`).
- Fixed missing `JOIN` keyword SQL syntax crash in `GET /api/complimentary`.
- Fixed `errMsg(e)` typo (should be `errMsg(err)`) in `frontend/src/pages/Shifts.tsx`.

## Database & Backup Protection
- Made first-run seeding race-safe inside a single `db.transaction` with pre-lock bcrypt hashing and in-lock `roleCount` re-check.
- Added `PRAGMA busy_timeout = 5000`, `backup_logs` ledger, and targeted indexes (`idx_payments_ref`, `idx_sessions_status_entry`).
- Added `backend/src/backup.js` implementing online SQLite backup (`db.backup()`), SHA-256 checksums, integrity/FK verification, financial reconciliation snapshots, retention pruning, failure alert notifications, and isolated temporary-DB restore testing.
- Added CLI scripts `backend/scripts/backup-db.js` and `backend/scripts/restore-test.js`, admin API endpoints (`/api/admin/db/health`, `/api/admin/backups`, `/api/admin/backups/run`, `/api/admin/backups/:id/verify`), and optional scheduled backup timer (`BACKUP_SCHEDULE_HOURS`).

## Dashboard, Navigation & Operations
- Redesigned UI into **Marble Arch Parking – Operations Command Centre** with dark navy/charcoal foundation, hospitality gold accents, green success states, red critical alerts, self-hosted SVG icon system, and responsive desktop/tablet/mobile layouts (white print/ticket/receipt styles preserved).
- Reorganized sidebar into 6 numbered RBAC-filtered groups: `01. OVERVIEW`, `02. GATE OPERATIONS`, `03. REVENUE & FINANCE`, `04. CUSTOMERS`, `05. ADMINISTRATION`, `06. CONFIGURATION`.
- Upgraded `/api/dashboard` with usable-capacity occupancy formula (`occupied / (total - out_of_service) * 100`), revenue intelligence (today/yesterday/week/month, refunds, complimentary excluded, daily/weekly/monthly series), active attendants, long-stay count, structured actionable alerts, and server-side financial redaction for non-financial roles.
- Added `GET /api/dashboard/activity` live vehicle activity feed with search, status/date filters, pagination, duration, attendant, and expected/actual fee.
- Added `frontend/src/pages/Backups.tsx` (`/backups`), enhanced `Shifts.tsx` (entries, exits, cash refunds, expected drawer cash), added `outstanding` and `attendant-performance` reports, and added Offline Sync Outbox review UI in topbar modal and `Notifications.tsx`.

## Tests & Documentation
- Added `backend/src/security.test.js` (10 tests), `backend/src/backup.test.js` (3 tests), and `backend/src/dashboard.test.js` (2 tests). Total: **51/51 backend tests**, **3/3 Cloudflare Worker tests**, clean `tsc -b && vite build`.
- Created all 8 required docs under `docs/`.

## Remaining Limitations & Owner Action Required
- No automated deployment or merge performed.
- No production database or production secrets modified.
- Review PR, run visual check across desktop/tablet/mobile, verify environment variables, and approve merge/deploy manually.
