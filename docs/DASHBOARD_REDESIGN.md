# Dashboard & Navigation Redesign — Operations Command Centre

**Date:** 2026-12-20  
**Target:** `MARBLE ARCH PARKING – OPERATIONS COMMAND CENTRE`

---

## 1. Previously Existing Functionality
- Single-page React 18 + Vite + TypeScript dashboard (`frontend/src/pages/Dashboard.tsx`) with light background theme, flat sidebar list of 21 routes, OS emoji icons, basic KPI tiles, 7-day revenue bar chart, payment method pie chart, occupancy donut (`occupied / total`), expiring monthly subscriptions table, and recent audit activity table.
- Responsive mobile bottom navigation bar and collapsible mobile drawer.

## 2. Problems Discovered
- **Occupancy formula error:** Dashboard previously divided `occupied` by `total` spaces instead of `usable_capacity` (`total - out_of_service`), understating real utilization when bays are out of service.
- **Incomplete KPI & intelligence coverage:** Missing yesterday/week/month revenue comparisons, refunds today, complimentary count today, active parking attendants count, and long-stay (24h+) detection.
- **Unstructured alerts:** Plain text alert strings without severity indicators or direct links to the relevant operational screens.
- **Flat navigation:** 21 ungrouped navigation links with inconsistent OS emoji rendering and no desktop collapse toggle.
- **Security visibility leak:** Users without financial permissions could still see revenue/outstanding aggregates from `/api/dashboard`.
- **Minor UI bug:** `frontend/src/pages/Shifts.tsx` passed `e` (FormEvent) instead of `err` into `errMsg()` inside `closeShift` catch block.
- **Missing reports & backup UI:** No dedicated Backup Management screen, no `outstanding` or `attendant-performance` report views, and no offline outbox review modal.

## 3. Changes Implemented
- **Design System (`frontend/src/styles.css`, `frontend/index.html`):**
  - Dark navy & charcoal foundation (`#0b1220`, `#111b2e`, `#16233b`, `#1b2b48`) with Marble Arch hospitality gold accents (`#c9943e` / `#e0b45a`), emerald green success (`#22c55e`), amber warnings (`#f59e0b`), and crisp red critical alerts (`#ef4444`).
  - Crisp black-on-white styling preserved strictly for printable tickets, thermal receipts, and invoices (`@media print`, `.ticket`, `.thermal`, `.inv-doc`).
  - Responsive breakpoints for desktop (`>1200px`), tablet (`768px–1200px`), and mobile (`<768px`, `<480px`), with mobile card-layout tables.
- **Vector Icon System (`frontend/src/components/Icons.tsx`):**
  - Self-hosted inline SVG icon set with zero external CDN dependencies (CSP-compliant and offline-ready).
- **6-Section Numbered Sidebar (`frontend/src/components/Layout.tsx`):**
  - `01. OVERVIEW`: Dashboard, Notifications
  - `02. GATE OPERATIONS`: Vehicle Entry, Vehicle Exit, Live Parking, Validations, Ticket Lookup
  - `03. REVENUE & FINANCE`: Payments, Shifts, Reconciliation, Financial Reports, Daily Report, Promotions
  - `04. CUSTOMERS`: Customer Records, Monthly Parking, Customer History
  - `05. ADMINISTRATION`: Users and Roles, Access Control, Audit Logs
  - `06. CONFIGURATION`: System Settings, Billing & Invoices, Settlement, Parking Rates, Backup Management
  - Empty sections automatically hide when the logged-in user lacks permission for all items in that group.
  - Desktop sidebar collapse toggle, mobile slide-out drawer with backdrop, top command bar with connectivity indicator, free usable bays chip, active shift chip, and clickable offline sync queue modal.
- **Operations Command Centre (`frontend/src/pages/Dashboard.tsx`):**
  - **8 Executive KPIs** (100% real DB queries): Currently Parked, Entries Today, Exits Today, Available Spaces, Revenue Today (permission-gated), Outstanding Payments (permission-gated), Monthly Customers, Active Attendants.
  - **Live Parking Occupancy Panel:** SVG radial gauge displaying `Occupancy % = (Occupied / Total usable capacity) × 100`, alongside Total, Usable, Occupied, Available, Reserved, and Disabled/Unavailable counts.
  - **Revenue Intelligence Panel** (permission-gated): Today / Yesterday / 7-Day / Month-to-Date strip, Refunds Today, Complimentary Today (excluded from revenue), Daily (14d) / Weekly (8w) / Monthly (6m) segmented chart toggle, and Cash / M-Pesa / Card donut breakdown.
  - **Quick Operational Actions:** 8 permission-gated shortcuts directly wired to live routes (`/entry`, `/exit`, `/parking`, `/payments`, `/customers`, `/monthly`, `/shifts`, `/reconciliation`).
  - **Operational Alerts:** Severity-coded clickable cards linking directly to actionable screens (lot full/high occupancy, unpaid active tickets, long-stay 24h+, failed/pending M-Pesa, unclosed 12h+ shifts, cash variance, expired/expiring monthly subs, backup failures/missing backup, and pending/failed offline sync).
  - **Live Vehicle Activity Table:** Search by plate/ticket, status filter, date filter, pagination, duration, assigned attendant, and expected/actual fee.
- **New & Fixed Pages:**
  - `frontend/src/pages/Backups.tsx` (`/backups`): Database health, integrity/FK checks, financial reconciliation snapshot, manual online backup trigger, and isolated temp-DB restore testing.
  - `frontend/src/pages/Shifts.tsx`: Fixed `errMsg(err)` bug; added entries/exits count, cash refunds, and expected drawer cash display.
  - `frontend/src/pages/Reports.tsx`: Added `Outstanding balances` and `Attendant performance` reports with CSV/PDF/Print support.
  - `frontend/src/pages/Notifications.tsx`: Added Offline Sync Outbox review table showing true sync states (`pending`, `failed`, `conflict`).

## 4. Tests Completed
- TypeScript compilation (`tsc -b`) passes with 0 errors.
- Vite production build (`vite build`) succeeds cleanly (`dist/index.html`, JS/CSS bundles).
- Backend API tests verify occupancy math (`1 / 148 = 0.7%`), revenue exclusion of complimentary parking, alert generation, Security role financial restriction, activity search/filter/pagination, and new reports (`dashboard.test.js`).

## 5. Remaining Limitations
- Automated visual screenshots (Playwright/Chromium) could not be captured inside the offline sandbox environment; owners should visually verify desktop, tablet, and mobile viewports via the live preview before merging.
- Revenue charts use lightweight dependency-free SVG bars and donuts for speed, zero external dependencies, and CSP compliance; interactive hover tooltips are native SVG `<title>` tooltips.

## 6. Items Requiring Owner Authorization
- Visual sign-off on the dark navy & gold Command Centre aesthetic across desktop, tablet, and mobile.
- Confirm whether `Customer History` shortcut should open a dedicated tab/page or remain filtered via `/customers`.
