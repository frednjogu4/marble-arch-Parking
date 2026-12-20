// Consistent SQLite online backup, retention, integrity checks, and isolated restore testing.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const { nowIso, notify, round2 } = require('./lib');

function defaultBackupDir(dbPath) {
  if (process.env.BACKUP_DIR) return path.resolve(process.env.BACKUP_DIR);
  return path.join(path.dirname(dbPath || path.join(__dirname, '..', 'data', 'parking.db')), 'backups');
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

function reconcileFinancialSnapshot(db) {
  const q = (sql) => {
    try { return db.prepare(sql).get() || {}; } catch { return {}; }
  };
  const paymentsSettled = q("SELECT COUNT(*) n, COALESCE(SUM(amount),0) total FROM payments WHERE verification_status IN ('verified','manual')");
  const paymentsAll = q('SELECT COUNT(*) n, COALESCE(SUM(amount),0) total FROM payments');
  const byMethod = {};
  try {
    for (const r of db.prepare("SELECT method, COUNT(*) n, COALESCE(SUM(amount),0) total FROM payments WHERE verification_status IN ('verified','manual') GROUP BY method").all()) {
      byMethod[r.method] = { count: r.n, total: round2(r.total) };
    }
  } catch {}
  const sessions = q('SELECT COUNT(*) n, COALESCE(SUM(amount_paid),0) paid, COALESCE(SUM(base_amount),0) base FROM parking_sessions');
  const refunds = q("SELECT COUNT(*) n, COALESCE(SUM(amount),0) total FROM refunds WHERE status = 'processed'");
  const discounts = q("SELECT COUNT(*) n, COALESCE(SUM(discount_amount),0) total FROM discounts WHERE status IN ('applied','approved')");
  const invoices = q("SELECT COUNT(*) n, COALESCE(SUM(total),0) total, COALESCE(SUM(amount_paid),0) paid FROM invoices WHERE status != 'voided'");
  const subs = q('SELECT COUNT(*) n, COALESCE(SUM(amount),0) total FROM subscription_payments');
  return {
    captured_at: nowIso(),
    payments_settled_count: paymentsSettled.n || 0,
    payments_settled_total: round2(paymentsSettled.total || 0),
    payments_all_count: paymentsAll.n || 0,
    payments_by_method: byMethod,
    sessions_count: sessions.n || 0,
    sessions_paid_total: round2(sessions.paid || 0),
    refunds_processed_count: refunds.n || 0,
    refunds_processed_total: round2(refunds.total || 0),
    discounts_count: discounts.n || 0,
    discounts_total: round2(discounts.total || 0),
    invoices_count: invoices.n || 0,
    invoices_total: round2(invoices.total || 0),
    invoices_paid_total: round2(invoices.paid || 0),
    subscription_payments_count: subs.n || 0,
    subscription_payments_total: round2(subs.total || 0)
  };
}

function verifySqliteFile(filePath) {
  const ro = new Database(filePath, { readonly: true, fileMustExist: true });
  try {
    const integrityRows = ro.pragma('integrity_check');
    const integrityOk = integrityRows.length === 1 && integrityRows[0].integrity_check === 'ok';
    const fkRows = ro.pragma('foreign_key_check');
    const fkOk = fkRows.length === 0;
    const financial = reconcileFinancialSnapshot(ro);
    return {
      integrity_ok: integrityOk,
      integrity_detail: integrityRows.map(r => r.integrity_check),
      fk_ok: fkOk,
      fk_violations: fkRows.slice(0, 20),
      financial
    };
  } finally {
    ro.close();
  }
}

async function createOnlineBackup(db, { dbPath, backupDir, triggerType = 'manual', createdBy = null, retentionDays, keepMin } = {}) {
  const dir = backupDir || defaultBackupDir(dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `parking-backup-${ts}.db`;
  const destPath = path.join(dir, filename);
  const createdAt = nowIso();

  try {
    // better-sqlite3 native online backup API: atomic & consistent even during live writes.
    await db.backup(destPath);
    const stat = fs.statSync(destPath);
    const sha = sha256File(destPath);
    const check = verifySqliteFile(destPath);
    const ok = check.integrity_ok && check.fk_ok;
    const r = db.prepare(`INSERT INTO backup_logs (filename, file_path, size_bytes, sha256, trigger_type, status, integrity_ok, fk_ok, error_message, created_by, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      filename, destPath, stat.size, sha, triggerType, ok ? 'ok' : 'failed',
      check.integrity_ok ? 1 : 0, check.fk_ok ? 1 : 0,
      ok ? '' : `integrity=${check.integrity_ok} fk=${check.fk_ok}`,
      createdBy, createdAt
    );
    if (!ok) {
      notify(db, {
        type: 'backup_failed',
        title: 'Database backup integrity warning',
        message: `Backup ${filename} failed verification (integrity=${check.integrity_ok}, fk=${check.fk_ok}).`,
        link: '/backups',
        audience_role: 'Administrator'
      });
    }
    const pruned = applyRetentionPolicy(db, dir, {
      retentionDays: retentionDays ?? (Number(process.env.BACKUP_RETENTION_DAYS) || 30),
      keepMin: keepMin ?? (Number(process.env.BACKUP_KEEP_MIN) || 7)
    });
    return {
      id: Number(r.lastInsertRowid),
      filename,
      file_path: destPath,
      size_bytes: stat.size,
      sha256: sha,
      trigger_type: triggerType,
      status: ok ? 'ok' : 'failed',
      integrity_ok: check.integrity_ok,
      fk_ok: check.fk_ok,
      financial: check.financial,
      pruned_count: pruned,
      created_at: createdAt
    };
  } catch (err) {
    const msg = String((err && err.message) || 'Backup failed').slice(0, 500);
    try {
      db.prepare(`INSERT INTO backup_logs (filename, file_path, size_bytes, sha256, trigger_type, status, integrity_ok, fk_ok, error_message, created_by, created_at)
        VALUES (?,?,0,'',?,'failed',0,0,?,?,?)`).run(filename, destPath, triggerType, msg, createdBy, createdAt);
      notify(db, {
        type: 'backup_failed',
        title: 'Database backup failed',
        message: `Backup failed: ${msg}`,
        link: '/backups',
        audience_role: 'Administrator'
      });
    } catch {}
    // Clean partial file if any.
    try { if (fs.existsSync(destPath)) fs.unlinkSync(destPath); } catch {}
    throw err;
  }
}

function applyRetentionPolicy(db, backupDir, { retentionDays = 30, keepMin = 7 } = {}) {
  const rows = db.prepare("SELECT * FROM backup_logs WHERE status = 'ok' ORDER BY id DESC").all();
  if (rows.length <= keepMin) return 0;
  const cutoff = Date.now() - retentionDays * 86400000;
  let pruned = 0;
  for (let i = keepMin; i < rows.length; i++) {
    const row = rows[i];
    const ageMs = new Date(row.created_at).getTime();
    if (!Number.isFinite(ageMs) || ageMs >= cutoff) continue;
    // Only delete files strictly inside the backupDir.
    const resolved = path.resolve(row.file_path);
    const resolvedDir = path.resolve(backupDir);
    if (!resolved.startsWith(resolvedDir + path.sep)) continue;
    try {
      if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
      db.prepare("UPDATE backup_logs SET status = 'pruned' WHERE id = ?").run(row.id);
      pruned++;
    } catch {}
  }
  return pruned;
}

// Safely test restoring a backup into an ISOLATED temporary database.
// NEVER touches the active production database.
function testRestoreInTemp(backupFilePath, { expectedSha256 = null, activeFinancial = null } = {}) {
  if (!fs.existsSync(backupFilePath)) {
    throw new Error('Backup file not found: ' + backupFilePath);
  }
  const actualSha = sha256File(backupFilePath);
  const shaOk = expectedSha256 ? actualSha === expectedSha256 : true;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ma-restore-test-'));
  const tempDbPath = path.join(tempDir, 'restored.db');
  try {
    fs.copyFileSync(backupFilePath, tempDbPath);
    const check = verifySqliteFile(tempDbPath);
    let financialMatches = null;
    if (activeFinancial) {
      financialMatches =
        check.financial.payments_settled_total === activeFinancial.payments_settled_total &&
        check.financial.payments_settled_count === activeFinancial.payments_settled_count &&
        check.financial.refunds_processed_total === activeFinancial.refunds_processed_total &&
        check.financial.invoices_paid_total === activeFinancial.invoices_paid_total &&
        check.financial.subscription_payments_total === activeFinancial.subscription_payments_total;
    }
    return {
      ok: Boolean(shaOk && check.integrity_ok && check.fk_ok && (financialMatches !== false)),
      sha256_ok: shaOk,
      sha256_actual: actualSha,
      integrity_ok: check.integrity_ok,
      integrity_detail: check.integrity_detail,
      fk_ok: check.fk_ok,
      fk_violations: check.fk_violations,
      financial: check.financial,
      financial_matches_active: financialMatches,
      tested_at: nowIso()
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

module.exports = {
  defaultBackupDir,
  sha256File,
  reconcileFinancialSnapshot,
  verifySqliteFile,
  createOnlineBackup,
  applyRetentionPolicy,
  testRestoreInTemp
};
