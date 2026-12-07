// Seed-safety tests (items: fresh init, no-reseed/no-credential-overwrite on
// existing databases, concurrent-startup atomicity, integrity).
// All databases live in os.tmpdir() — never production storage.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');
const { openDatabase } = require('./db');
const { ROLE_PERMS, PERMISSIONS, checkPassword } = require('./auth');

const STRONG = 'seed-test-strong-pass-2026'; // test-only value, never production

async function withSeedEnv(fn) {
  const keys = ['NODE_ENV', 'SEED_ADMIN_PASSWORD'];
  const saved = {};
  for (const k of keys) saved[k] = process.env[k];
  try {
    for (const k of keys) delete process.env[k];
    return await fn();
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'parking-seed-'));
const cleanup = (dir) => fs.rmSync(dir, { recursive: true, force: true });

test('fresh production DB: password required, exactly one admin, no demos, integrity ok', async () => {
  const dir = tmpDir();
  const p = path.join(dir, 'parking.db');
  try {
    await withSeedEnv(async () => {
      process.env.NODE_ENV = 'production';
      // 1) genuinely new DB + no password -> actionable error, no admin created
      delete process.env.SEED_ADMIN_PASSWORD;
      await assert.rejects(openDatabase(p), /Set SEED_ADMIN_PASSWORD to a strong password of at least 12 characters/);
      // 2) short / public password also refused
      process.env.SEED_ADMIN_PASSWORD = 'short';
      await assert.rejects(openDatabase(p), /SEED_ADMIN_PASSWORD/);
      process.env.SEED_ADMIN_PASSWORD = 'Admin@123';
      await assert.rejects(openDatabase(p), /SEED_ADMIN_PASSWORD/);

      // 3) strong password -> seeds
      process.env.SEED_ADMIN_PASSWORD = STRONG;
      const db = await openDatabase(p);

      const users = db.prepare('SELECT username, password_hash, active, must_change_password FROM users').all();
      assert.deepEqual(users.map((u) => u.username), ['admin'], 'production seeds ONLY the administrator');
      assert.equal(users[0].active, 1);
      assert.equal(users[0].must_change_password, 1, 'admin must change password at first login');
      assert.equal(await checkPassword(STRONG, users[0].password_hash), true);
      assert.equal(await checkPassword('Admin@123', users[0].password_hash), false, 'public default never works');

      assert.equal(db.prepare('SELECT COUNT(*) c FROM roles').get().c, Object.keys(ROLE_PERMS).length);
      assert.equal(db.prepare('SELECT COUNT(*) c FROM permissions').get().c, PERMISSIONS.length);
      assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_logs WHERE action='seed'").get().c, 1);
      assert.equal(db.prepare('SELECT COUNT(*) c FROM parking_spaces').get().c, 150);

      assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
      assert.deepEqual(db.pragma('foreign_key_check'), []);
      db.close();
    });
  } finally { cleanup(dir); }
});

test('existing DB restarts without reseeding and never changes the admin credential', async () => {
  const dir = tmpDir();
  const p = path.join(dir, 'parking.db');
  try {
    await withSeedEnv(async () => {
      process.env.NODE_ENV = 'production';
      process.env.SEED_ADMIN_PASSWORD = STRONG;
      const db1 = await openDatabase(p);
      const before = db1.prepare('SELECT password_hash, updated_at FROM users WHERE username = ?').get('admin');
      const usersBefore = db1.prepare('SELECT COUNT(*) c FROM users').get().c;
      const seedsBefore = db1.prepare("SELECT COUNT(*) c FROM audit_logs WHERE action='seed'").get().c;
      db1.close();

      // Restart WITHOUT the seed password: must boot fine (not required anymore).
      delete process.env.SEED_ADMIN_PASSWORD;
      const db2 = await openDatabase(p);
      const after = db2.prepare('SELECT password_hash, updated_at FROM users WHERE username = ?').get('admin');
      assert.equal(after.password_hash, before.password_hash, 'existing admin hash byte-identical after restart');
      assert.equal(after.updated_at, before.updated_at, 'admin row untouched');
      assert.equal(db2.prepare('SELECT COUNT(*) c FROM users').get().c, usersBefore, 'no users added');
      assert.equal(db2.prepare("SELECT COUNT(*) c FROM audit_logs WHERE action='seed'").get().c, seedsBefore, 'no second seed');
      db2.close();

      // Restart with a DIFFERENT seed password: must not rotate the existing credential.
      process.env.SEED_ADMIN_PASSWORD = 'a-completely-different-pass!';
      const db3 = await openDatabase(p);
      const after3 = db3.prepare('SELECT password_hash FROM users WHERE username = ?').get('admin');
      assert.equal(after3.password_hash, before.password_hash, 'changed env password never overwrites the real one');
      assert.equal(await checkPassword(STRONG, after3.password_hash), true, 'original password still works');
      assert.equal(await checkPassword('a-completely-different-pass!', after3.password_hash), false);
      db3.close();
    });
  } finally { cleanup(dir); }
});

test('concurrent startups seed exactly once (atomic transaction + in-lock re-check)', async () => {
  const dir = tmpDir();
  const p = path.join(dir, 'parking.db');
  try {
    const script = `
      require('./src/db.js').openDatabase(process.env.DB_PATH)
        .then((db) => { db.close(); process.exit(0); })
        .catch((e) => { console.error(e.message); process.exit(1); });
    `;
    const env = { ...process.env, NODE_ENV: 'production', SEED_ADMIN_PASSWORD: STRONG, DB_PATH: p };
    const start = () => new Promise((resolve) => {
      const child = spawn(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), env });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { out += d; });
      child.on('exit', (code) => resolve({ code, out }));
    });
    // Both processes launch before either is awaited -> they overlap.
    const [a, b] = await Promise.all([start(), start()]);
    assert.equal(a.code, 0, `process A failed: ${a.out}`);
    assert.equal(b.code, 0, `process B failed: ${b.out}`);

    // Inspect the file directly (no seed/migrate side effects).
    const db = new Database(p, { fileMustExist: true });
    assert.equal(db.prepare('SELECT COUNT(*) c FROM users').get().c, 1, 'exactly one administrator');
    assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_logs WHERE action='seed'").get().c, 1, 'seed ran exactly once');
    assert.equal(db.prepare('SELECT COUNT(*) c FROM roles').get().c, Object.keys(ROLE_PERMS).length);
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    db.close();
  } finally { cleanup(dir); }
});
