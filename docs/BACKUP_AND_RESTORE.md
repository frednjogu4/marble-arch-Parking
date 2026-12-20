# Backup & Restore Guide — Marble Arch Parking Management System

**Date:** 2026-12-20

---

## 1. Previously Existing Functionality
- No built-in SQLite online backup API integration, backup verification ledger, retention manager, failure alerting, or restore testing scripts existed in the repository.

## 2. Problems Discovered
- File-copy backups taken during active writes risk corruption unless synchronized with SQLite.
- No automated SHA-256 verification, integrity check, foreign-key check, or financial reconciliation check on backups.
- No safe isolated restore-testing procedure to verify backups without risking the active production database.

## 3. Changes Implemented
- **Online Backup Engine (`backend/src/backup.js`):**
  - Uses `better-sqlite3`'s native online `db.backup(destPath)` API, safe to execute while live API requests continue.
  - Saves backups inside `BACKUP_DIR` (defaults to `<dirname(DB_PATH)>/backups`).
  - Computes SHA-256 checksum, runs `PRAGMA integrity_check` and `PRAGMA foreign_key_check` against the backup file, and records metadata in `backup_logs`.
  - Creates an Administrator notification (`type: 'backup_failed'`) on any backup failure or verification failure.
  - Retention policy (`BACKUP_RETENTION_DAYS`, default `30`; `BACKUP_KEEP_MIN`, default `7`) safely prunes expired backups strictly inside `BACKUP_DIR` while never dropping below `BACKUP_KEEP_MIN`.
- **Optional Scheduled Automation (`backend/src/server.js`):**
  - Setting `BACKUP_SCHEDULE_HOURS` (e.g. `24`) enables an automatic interval timer using `.unref()` and cleaned up on graceful shutdown (`SIGTERM`/`SIGINT`).
- **Admin UI & API (`frontend/src/pages/Backups.tsx`, `backend/src/server.js`):**
  - `GET /api/admin/db/health` — Integrity, FK, journal mode, file size, table counts, financial snapshot.
  - `GET /api/admin/backups` — Backup history, retention settings, health & financial snapshot.
  - `POST /api/admin/backups/run` — Triggers an immediate consistent online backup.
  - `POST /api/admin/backups/:id/verify` — Verifies SHA-256 checksum and restores into an isolated temp directory (`os.tmpdir()`), runs integrity/FK/financial checks, and deletes the temp copy. Never touches the active production DB.
- **CLI Scripts:**
  - Create backup: `node backend/scripts/backup-db.js`
  - Test restore in temp DB: `node backend/scripts/restore-test.js /path/to/parking-backup-YYYY.db`

## 4. Tests Completed
- Verified online backup creation, SHA-256 checksum, `integrity_check = ok`, `foreign_key_check = 0`, isolated temp restore, and exact financial total match (`400.00` settled payments) in `backend/src/backup.test.js`.
- Verified retention pruning deletes only old backups beyond `retentionDays` while preserving `keepMin`.
- Verified via live preview smoke test (`POST /api/admin/backups/run` → `ok`, `POST /api/admin/backups/:id/verify` → `true`).

## 5. Standard Restoration Procedure (Emergency Recovery)
**NEVER test restoration over the active production database.**

1. **Test first (isolated temp DB):**
   ```bash
   node backend/scripts/restore-test.js /data/backups/<backup-file>.db
   ```
   Confirm `ok: true`, `sha256_ok: true`, `integrity_ok: true`, `fk_ok: true`, and review `financial` totals.
2. **Stop the running API process** so no active writer holds `parking.db`.
3. **Preserve the current database before replacing it:**
   ```bash
   cp /data/parking.db /data/parking.db.pre-restore-$(date +%Y%m%d%H%M%S)
   ```
4. **Restore the verified backup:**
   ```bash
   cp /data/backups/<backup-file>.db /data/parking.db
   rm -f /data/parking.db-wal /data/parking.db-shm
   ```
5. **Start the API server**, check `GET /api/health` returns `200 { ok: true }`, log in as Administrator, open `/backups`, and reconcile financial totals against records.

## 6. Recommended Weekly Restore Test Schedule
- Run `node backend/scripts/restore-test.js $(ls -t /data/backups/parking-backup-*.db | head -n1)` weekly via cron or click **Verify restore** in **06. CONFIGURATION → Backup Management**.

## 7. Remaining Limitations
- Local persistent-disk backups protect against logical corruption and accidental edits, **not** catastrophic loss of the entire cloud disk. Configure off-site encrypted replication (e.g., S3/Google Drive/Backblaze) in addition to local SQLite backups.

## 8. Items Requiring Owner Authorization
- Set `BACKUP_DIR=/data/backups`, `BACKUP_SCHEDULE_HOURS=24`, `BACKUP_RETENTION_DAYS=30`, `BACKUP_KEEP_MIN=7` in production environment.
- Authorize off-site backup destination and retention duration aligned with Kenyan hotel accounting/tax retention policy.
