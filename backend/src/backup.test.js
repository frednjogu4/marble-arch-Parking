// Backup, isolated restore verification, financial reconciliation, and race-safe seeding tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { openDatabase, checkDatabaseHealth } = require('./db');
const { createOnlineBackup, testRestoreInTemp, reconcileFinancialSnapshot, applyRetentionPolicy } = require('./backup');

test('online SQLite backup, checksum, FK integrity, isolated temp restore & financial match', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ma-bak-'));
  const dbPath = path.join(dir, 'live.db');
  const backupDir = path.join(dir, 'backups');
  const db = await openDatabase(dbPath);
  try {
    // Insert a realistic vehicle session + payment so financial snapshot is non-zero
    const cat = db.prepare("SELECT id FROM parking_categories WHERE code = 'daily'").get();
    const now = new Date().toISOString();
    const v = db.prepare("INSERT INTO vehicles (registration, vehicle_type, created_at, updated_at) VALUES ('KDA555K','Saloon',?,?)").run(now, now);
    const s = db.prepare(`INSERT INTO parking_sessions (ticket_no, vehicle_id, registration, category_id, entry_time, status, base_amount, amount_paid, payment_status, entry_user_id, created_at, updated_at)
      VALUES ('MA-20261220-0001', ?, 'KDA555K', ?, ?, 'exited', 400, 400, 'paid', 1, ?, ?)`).run(v.lastInsertRowid, cat.id, now, now, now);
    db.prepare(`INSERT INTO payments (session_id, amount, method, reference, verification_status, received_by, paid_at, created_at)
      VALUES (?, 400, 'cash', '', 'verified', 1, ?, ?)`).run(s.lastInsertRowid, now, now);

    const health = checkDatabaseHealth(db, dbPath);
    assert.equal(health.integrity_ok, true);
    assert.equal(health.fk_ok, true);
    assert.equal(health.foreign_keys_enabled, true);
    assert.equal(health.journal_mode, 'delete');

    const beforeFin = reconcileFinancialSnapshot(db);
    assert.equal(beforeFin.payments_settled_total, 400);

    const bak = await createOnlineBackup(db, { dbPath, backupDir, triggerType: 'manual', createdBy: 1 });
    assert.equal(bak.status, 'ok');
    assert.equal(bak.integrity_ok, true);
    assert.equal(bak.fk_ok, true);
    assert.ok(fs.existsSync(bak.file_path));
    assert.equal(bak.sha256.length, 64);

    // Restore into isolated temporary DB & prove financial totals match identically
    const restored = testRestoreInTemp(bak.file_path, { expectedSha256: bak.sha256, activeFinancial: beforeFin });
    assert.equal(restored.ok, true);
    assert.equal(restored.sha256_ok, true);
    assert.equal(restored.integrity_ok, true);
    assert.equal(restored.fk_ok, true);
    assert.equal(restored.financial_matches_active, true);
    assert.equal(restored.financial.payments_settled_total, 400);

    // Confirm active live DB is completely untouched
    const afterFin = reconcileFinancialSnapshot(db);
    assert.equal(afterFin.payments_settled_total, 400);
    assert.equal(afterFin.sessions_count, 1);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('backup retention policy prunes expired backups while preserving minimum count', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ma-ret-'));
  const dbPath = path.join(dir, 'live.db');
  const backupDir = path.join(dir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const db = await openDatabase(dbPath);
  try {
    const oldDate = new Date(Date.now() - 45 * 86400000).toISOString();
    const freshDate = new Date().toISOString();
    for (let i = 0; i < 4; i++) {
      const f = path.join(backupDir, `old-${i}.db`);
      fs.writeFileSync(f, 'x');
      db.prepare("INSERT INTO backup_logs (filename, file_path, size_bytes, sha256, trigger_type, status, integrity_ok, fk_ok, created_at) VALUES (?,?,1,'abc','scheduled','ok',1,1,?)")
        .run(`old-${i}.db`, f, i < 2 ? oldDate : freshDate);
    }
    const pruned = applyRetentionPolicy(db, backupDir, { retentionDays: 30, keepMin: 2 });
    assert.equal(pruned, 2);
    const okCount = db.prepare("SELECT COUNT(*) c FROM backup_logs WHERE status = 'ok'").get().c;
    const prunedCount = db.prepare("SELECT COUNT(*) c FROM backup_logs WHERE status = 'pruned'").get().c;
    assert.equal(okCount, 2);
    assert.equal(prunedCount, 2);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('race-safe concurrent first-run seeding leaves exactly one admin and intact DB', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ma-race-'));
  const dbPath = path.join(dir, 'fresh.db');
  const [db1, db2] = await Promise.all([openDatabase(dbPath), openDatabase(dbPath)]);
  try {
    const admins = db1.prepare("SELECT COUNT(*) c FROM users WHERE username = 'admin'").get().c;
    const spaces = db1.prepare('SELECT COUNT(*) c FROM parking_spaces').get().c;
    assert.equal(admins, 1);
    assert.equal(spaces, 150);
    const health = checkDatabaseHealth(db1, dbPath);
    assert.equal(health.integrity_ok, true);
    assert.equal(health.fk_ok, true);
  } finally {
    db1.close();
    db2.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
