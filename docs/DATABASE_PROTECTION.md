# Database Protection & Schema Integrity Report

**Date:** 2026-12-20  
**Engine:** SQLite (`better-sqlite3`, `journal_mode = DELETE`, `synchronous = FULL`, `foreign_keys = ON`)

---

## 1. Previously Existing Functionality
- SQLite single-file database at `DB_PATH` (defaults to `backend/data/parking.db`; production Render/Docker uses `/data/parking.db` on persistent disk).
- `DELETE` journal mode with `synchronous = FULL` (avoids stale `-wal` file snapshot loss during file-level backups) and `foreign_keys = ON`.
- Non-destructive forward migrations via `CREATE TABLE IF NOT EXISTS` and `ALTER TABLE ... ADD COLUMN` guarded by `pragma_table_info`.
- Production seeding refuses weak/missing `SEED_ADMIN_PASSWORD` and seeds only `admin` (no demo accounts in production).

## 2. Problems Discovered
- **Concurrent first-run seeding race:** Previously, `seed(db)` checked `roleCount`, ran async `bcrypt.hash` calls, and then inserted seed rows outside a single wrapping transaction — concurrent startup processes could collide on UNIQUE constraints.
- **No `busy_timeout` pragma:** Brief concurrent writes/backups could immediately throw `SQLITE_BUSY`.
- **No built-in DB health or integrity inspection endpoint:** Administrators had no API/UI way to verify `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, journal mode, or financial totals.
- **Missing security & operations tables:** No `revoked_tokens`, `idempotency_keys`, or `backup_logs` ledger tables, and no `users.token_version` column for global session invalidation.
- **Additional query indexes needed:** `payments(reference)` and `parking_sessions(status, entry_time)` lacked composite/targeted indexes.

## 3. Changes Implemented
- **Preserved Existing Data & Paths:** No table dropped, truncated, renamed, or recreated. No production database path or identifier changed.
- **Race-Safe Transactional Seeding (`backend/src/db.js`):**
  - Password hashing executes **before** opening the SQLite write lock.
  - All seed inserts run inside ONE atomic `db.transaction` with an in-lock `roleCount` re-check.
  - UNIQUE-race losses are treated as `already-seeded` only when roles exist; existing DBs are NEVER re-seeded or overwritten.
- **Non-Destructive Forward Schema Additions (`backend/src/db.js`):**
  - `users.token_version INTEGER NOT NULL DEFAULT 1` (added via safe `ensure()` in `migrate(db)`).
  - `revoked_tokens` table + `idx_revoked_expires`.
  - `idempotency_keys` table + `idx_idemp_created`.
  - `backup_logs` table + `idx_backup_created`.
  - Indexes `idx_payments_ref` and `idx_sessions_status_entry`.
- **SQLite Pragmas:** Added `PRAGMA busy_timeout = 5000;` alongside `journal_mode = DELETE`, `synchronous = FULL`, and `foreign_keys = ON`.
- **Health Check & Financial Reconciliation (`backend/src/db.js`, `backend/src/backup.js`):**
  - `checkDatabaseHealth(db, dbPath)` runs `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, reports journal mode, FK status, synchronous setting, file size, and key table row counts.
  - `reconcileFinancialSnapshot(db)` captures counts and sums of settled payments (by method), sessions paid, refunds processed, discounts applied, invoices paid, and subscription payments so pre-/post-backup and migration totals can be reconciled strictly.

## 4. Tests Completed
- `backend/src/backup.test.js`: verified `integrity_ok === true`, `fk_ok === true`, `foreign_keys_enabled === true`, `journal_mode === 'delete'`, and concurrent first-run seeding with two parallel `openDatabase()` calls (exactly 1 admin, 150 spaces, intact DB).
- `backend/src/production.test.js`: verified production seeding requires strong `SEED_ADMIN_PASSWORD` and seeds only `admin`.
- Existing 31 workflow tests in `app.test.js` and `merge.test.js` continue to pass unchanged.

## 5. Remaining Limitations
- SQLite remains a single-writer embedded engine; scaling to multiple horizontally replicated API nodes requires migration to PostgreSQL (a mirror DDL already exists at `supabase/migrations/001_init.sql`, not activated).
- No automatic strict `UNIQUE` index was placed on `payments.reference` to avoid breaking migration if historical duplicate records exist in production; duplicate prevention is enforced at the application layer.

## 6. Items Requiring Owner Authorization
- Confirm persistent disk mount (`/data` on Render / Railway volume) has sufficient free capacity for backups (at least 5× current DB size).
- Confirm before any future migration to PostgreSQL/Supabase.
