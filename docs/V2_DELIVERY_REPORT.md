# Marble Arch Hotel Nairobi — Enterprise v2 Delivery Report

**Date:** 2026-12-20  
**Repository:** `frednjogu4/marble-arch-Parking`  
**Working Branch:** `arena/b138c85b-marble-arch-parking` (fixed Arena session branch; `redesign/v2` could not be created separately under Arena session tracking rules)

---

## 1. Repository Audit Findings
- **Stack retained:** React 18, TypeScript, Vite 6, Node.js, Express 4, SQLite (`better-sqlite3`), HS256 JWT (now HttpOnly cookie + CSRF with Bearer compatibility), RBAC matrix, and honest Daraja M-Pesa integration.
- **Critical business-day timezone defect discovered:** All 74 SQLite date filters in `backend/src/routes.js` used `'localtime'` and `backend/src/lib.js` used server-local `getFullYear()/getMonth()/getDate()`. On UTC cloud hosts (Render/Docker), business dates rolled over 3 hours late relative to Nairobi (00:00–02:59 EAT mapped to the previous day).
- **Role coverage gap:** `Accountant` and strictly read-only `Auditor` roles were not defined in `ROLE_PERMS`.
- **Dashboard & navigation gaps:** No 30-day revenue series, no entry+exit traffic trends, no paid-vs-complimentary visual comparison, no monthly subscription MTD performance panel, no dashboard business-date picker, no breadcrumb bar, no pending approvals/reconciliation/unverified M-Pesa alerts, and no bay-management controls inside the Live Parking Map modal.
- **Previously fixed defects (preserved from PR #5):** Missing `body: payload` in `mpesa.js`, missing `JOIN` in `GET /api/complimentary`, `errMsg(e)` typo in `Shifts.tsx`, HttpOnly cookie + CSRF, JWT revocation & `token_version`, active Helmet CSP, IDOR fix on notifications, `Idempotency-Key` offline outbox, and online SQLite backup/restore verification.

## 2. Changes Implemented

### Backend (`8079c18`)
- **Africa/Nairobi (`EAT`, UTC+3) enforcement:**
  - `backend/src/lib.js`: `TZ = process.env.BUSINESS_TIMEZONE || 'Africa/Nairobi'`, `SQL_TZ_MOD` (`+180 minutes`), `sqlDate()`, `sqlHour()`, and `Intl.DateTimeFormat('en-CA', { timeZone: TZ })` inside `todayStr()`.
  - `backend/src/routes.js`: Replaced all 74 `'localtime'` SQLite modifiers with `'+180 minutes'`.
- **New RBAC Roles (additive, backward-compatible):**
  - `backend/src/auth.js`: Added `Accountant` and strictly read-only `Auditor` (zero write/collect/manage/approve/authorize permissions). Retained `Accounts` and all prior roles unchanged.
  - `backend/src/db.js`: Added non-destructive `ensureRoleRows(db)` so already-seeded production databases automatically receive the new roles and permission mappings without modifying existing users or records.
- **Expanded Executive Dashboard API (`GET /api/dashboard`):**
  - Accepts `?date=YYYY-MM-DD` business-date filter.
  - Returns `timezone`, `business_date`, `revenue_series_daily30` (30d), `revenue_series_daily` (14d), `revenue_series_weekly` (8w), `revenue_series_monthly` (6m), `traffic_series` (7d entries & exits), `paid_vs_comp`, `monthly.new_this_month`, `monthly.revenue_month`, `approvals`, and actionable alerts for pending supervisor approvals, pending reconciliations, and unverified manual M-Pesa entries.

### Frontend
- **Africa/Nairobi formatting (`frontend/src/api.ts`):** `fmtDT()`, `fmtD()`, and `todayStr()` now explicitly format in `Africa/Nairobi` (`hour12: false`).
- **Vector icons (`frontend/src/components/Icons.tsx`):** Added `building`, `utensils`, `briefcase`, `gift`, `checkSquare`, `smartphone`, `rotateCcw`, `printer`, `sliders` — zero external CDN dependencies (CSP-safe).
- **Navigation A–F & Breadcrumbs (`frontend/src/components/Layout.tsx`):**
  - Reorganized sidebar into **A. OVERVIEW**, **B. PARKING OPERATIONS**, **C. CUSTOMERS & PERMITS**, **D. FINANCE**, **E. MANAGEMENT & CONTROL**, and **F. ADMINISTRATION**, every link pointing to a functioning route or deep-linked tab.
  - Added query-aware active highlighting and a live **Breadcrumb bar** (`Marble Arch Hotel / SECTION / Page`) with `EAT (UTC+3)` badge.
- **Executive Dashboard (`frontend/src/pages/Dashboard.tsx`):**
  - Business-date picker + Refresh button.
  - **10 KPI cards** backed solely by real database queries (Currently Parked, Entered Today, Exited Today, Verified Revenue, Available Bays, Occupied Bays, Complimentary, Monthly Subscribers, Outstanding, Current Shift).
  - **7 Days / 30 Days / Weekly (8w) / Monthly (6m)** revenue chart toggle.
  - **7-Day Entry & Exit Trends**, **Paid vs Complimentary** split bar, and **Monthly Subscriptions** performance panel.
- **Live Parking Map Bay Management (`frontend/src/pages/LiveView.tsx`):**
  - Authorized users (`spaces.manage`) can now update bay status (`available`, `reserved`, `out_of_service`), change bay type (`standard`, `reserved`, `vip`, `disabled`, `staff`, `motorcycle`), and save bay notes directly inside the bay modal (`PUT /api/spaces/:id`, audited server-side). Replaced emoji button label with SVG icon.
- **Deep-link query param support & polish:**
  - `Parking.tsx` (`?tab=history`), `Payments.tsx` (`?tab=mpesa|refunds`, removed emoji alerts & clearly labels manual M-Pesa as **unverified**), `Promotions.tsx` (`?tab=discounts|comp|promos`), `Users.tsx` (`?tab=roles`), `Reports.tsx` (`?r=occupancy|...`), `Validations.tsx` (`?type=guest|restaurant|conference` tailors heading & notes).
- **Styling (`frontend/src/styles.css`):** Added responsive styles for breadcrumbs, 5-column KPI grid (adapts to 3 / 2 / 1 columns across tablet/mobile), 3-column analytics strip, traffic bars, split bar, and bay management panel.

## 3. Test Results
- **Backend (`npm test`):** **51/51 passed, 0 failed** (includes new assertions for `Africa/Nairobi` midnight boundary `2026-12-20T22:30:00Z -> 2026-12-21`, 30-day revenue series, entry+exit traffic trends, date-filtered dashboard, `Accountant` existence, and read-only `Auditor` 200/403 RBAC enforcement).
- **Cloudflare Worker (`npm run test:worker`):** **3/3 passed, 0 failed**.
- **Frontend build (`npm --prefix frontend run build`):** Passed cleanly (`tsc -b && vite build`, 311 modules, 0 errors).
- **Live isolated upgrade smoke test:** Existing preview DB migrated non-destructively (preserved all 3 active vehicles and `1200` revenue), added `Accountant` and `Auditor` roles cleanly, and served `assets/index-CNMJsXE8.js`.

## 4. Database Changes
- Strictly additive, zero destructive operations: `ensureRoleRows(db)` inserts `Accountant` and `Auditor` role rows and permission mappings via `INSERT OR IGNORE` on existing databases.

## 5. Remaining External Dependencies & Notes
- **Safaricom Daraja credentials** (`MPESA_*` + `MPESA_CALLBACK_TOKEN`) must be supplied by the owner to enable live STK push; manual M-Pesa entries remain honestly flagged `unverified`.
- **Visual browser screenshots:** Headless browser binaries are unavailable inside the offline sandbox; please verify desktop, tablet, and mobile viewports in the live preview.
- **Off-site backups:** Pair local persistent-disk SQLite backups (`/data/backups`) with encrypted off-site replication.
- **Hosting/Deployment:** No automatic deployment performed; deploy manually following `docs/DEPLOYMENT_READINESS.md`.
