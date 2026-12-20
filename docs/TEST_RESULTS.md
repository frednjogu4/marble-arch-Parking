# Test Results — Marble Arch Parking Management System

**Date:** 2026-12-20  
**Runtime:** Node.js `v22.22.3`, npm `10.9.8`  
**Environment:** Isolated temporary SQLite databases (`os.tmpdir()` / `/tmp/ma-preview`) — zero production data touched.

---

## 1. Automated Test Summary
| Suite | Command | Passed | Failed | Notes |
|-------|---------|--------|--------|-------|
| Backend (all suites) | `npm test` (`node --test src/*.test.js`) | **51** | **0** | Duration ~10.0s |
| Cloudflare Worker proxy | `npm run test:worker` | **3** | **0** | Assets, fail-closed origin, proxy auth/body |
| Frontend TypeScript + Vite build | `npm --prefix frontend run build` | **PASS** | **0** | `tsc -b && vite build` (311 modules, 4.72s) |
| Live isolated server smoke test | `node backend/src/server.js` (`/tmp/ma-preview`) | **PASS** | **0** | CSP header, cookie+CSRF, entry/exit, backup, temp restore |

## 2. Backend Test Breakdown (51/51 Passed)
- **Existing workflow tests (`app.test.js`, `merge.test.js` — 31 tests):**
  - Login, RBAC denials, entry/occupancy math, duplicate ticket guard + override, daily quote math (26h = 2d), cash payment & exit, honest M-Pesa 501 refusal, manual M-Pesa & card reference enforcement, complimentary authorization, monthly subscription cover & expiry, discount approval workflow, shift close/variance notes, reconciliation finalize lock, audit trail, financial report RBAC, move/void, duplicate M-Pesa/card reference block, invoice lifecycle, access control verdicts, settlement aggregation, rates overrides, vehicle make/model/color, per-category caps, billing RBAC, validation codes lifecycle, lost ticket flat fee, gate logs, ANPR dedupe.
- **Production guard tests (`production.test.js` — 5 tests):**
  - Production seeding requires strong `SEED_ADMIN_PASSWORD` and seeds admin only.
  - Rejects missing/short/dev/example `JWT_SECRET`, reports all misconfigurations without leaking values, refuses Render without `NODE_ENV=production`, preserves HS256.
- **New Security tests (`security.test.js` — 10 tests):**
  1. Active `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, no `X-Powered-By`.
  2. Unauthorized and tampered JWT requests return `401`.
  3. HttpOnly `ma_session` + `ma_csrf` cookie auth + double-submit CSRF (`403` without/wrong token, `201` with valid token).
  4. Server-side logout revokes JWT immediately (`401` on reuse).
  5. Password change & admin password reset revoke prior sessions immediately.
  6. `GET /api/complimentary` regression returns `200` (fixes missing `JOIN`).
  7. Notification read IDOR blocked (`403` for cross-role notification).
  8. `Idempotency-Key` deduplicates vehicle entry (`X-Idempotent-Replay: true`).
  9. Malformed JSON returns clean `400 INVALID_JSON` with no stack trace.
  10. Login rate limiting enforces `429` after threshold.
- **New Backup & Database Protection tests (`backup.test.js` — 3 tests):**
  1. Online SQLite backup (`db.backup()`), SHA-256 checksum, `integrity_check = ok`, `foreign_key_check = 0`, isolated temp restore, and exact financial total match (`400.00`).
  2. Retention policy prunes expired backups beyond `retentionDays` while preserving `keepMin`.
  3. Concurrent race-safe first-run seeding across two simultaneous `openDatabase()` calls (1 admin, 150 spaces, intact DB).
- **New Dashboard & Shift tests (`dashboard.test.js` — 2 tests):**
  1. Occupancy % excludes `out_of_service` bays (`1 / 148 = 0.7%`).
  2. Revenue excludes complimentary parking, tracks cash/M-Pesa/card/alerts, shift `expected_drawer_cash` (`1000 + 400 = 1400`), live activity search/filter, Security role financial redaction, `outstanding` & `attendant-performance` reports.

## 3. Build Artifacts
- `dist/index.html` — `0.50 kB`
- `dist/assets/index-a30moZWg.css` — `45.03 kB`
- `dist/assets/index-DPR6hgDN.js` — `426.79 kB`
- PDF lazy/split chunks (`jspdf`, `autotable`, `purify`, `html2canvas`)

## 4. Remaining Limitations
- Automated headless browser (Playwright/Chromium) UI screenshot tests were not executed because no browser binary is installed in the sandbox and external browser CDN downloads are blocked.
- Live Daraja Safaricom sandbox/production STK push could not be exercised end-to-end without owner-provided credentials.

## 5. Items Requiring Owner Authorization
- Perform final visual inspection across desktop, tablet, and mobile via the preview URL.
- Run a live M-Pesa sandbox STK push test once Daraja credentials are supplied.
