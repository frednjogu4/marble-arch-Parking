const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const { openDatabase } = require('./db');
const { validateProductionEnv, signToken, verifyToken } = require('./auth');

function withEnv(overrides, fn) {
  const keys = ['NODE_ENV', 'JWT_SECRET', 'OPEN_ACCESS', 'NO_LOGIN', 'RENDER'];
  const saved = {};
  for (const k of keys) saved[k] = process.env[k];
  try {
    for (const k of keys) delete process.env[k];
    Object.assign(process.env, overrides);
    return fn();
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

test('production database seeds only an administrator with a configured password', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parking-production-'));
  const oldEnv = process.env.NODE_ENV;
  const oldPassword = process.env.SEED_ADMIN_PASSWORD;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.SEED_ADMIN_PASSWORD;
    await assert.rejects(openDatabase(path.join(dir, 'parking.db')), /SEED_ADMIN_PASSWORD/);
    process.env.SEED_ADMIN_PASSWORD = 'correct-horse-battery-staple';
    const db = await openDatabase(path.join(dir, 'parking.db'));
    assert.deepEqual(db.prepare('SELECT username FROM users').all(), [{ username: 'admin' }]);
    db.close();
  } finally {
    if (oldEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldEnv;
    if (oldPassword === undefined) delete process.env.SEED_ADMIN_PASSWORD; else process.env.SEED_ADMIN_PASSWORD = oldPassword;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const VALID_SECRET = 'TestSecret_0123456789_abcdefghijklmnop'; // 38 chars, test-only

test('production rejects missing, short, dev and example JWT secrets with actionable errors', () => {
  const cases = [
    {},
    { JWT_SECRET: 'too-short' },
    { JWT_SECRET: 'dev-secret-CHANGE-ME' },
    { JWT_SECRET: 'replace-with-a-long-random-secret' } // .env.example placeholder is 33 chars — must still be refused
  ];
  for (const extra of cases) {
    withEnv({ NODE_ENV: 'production', ...extra }, () => {
      assert.throws(validateProductionEnv, /Set JWT_SECRET to a long random secret of at least 32 characters in production\./);
    });
  }
});

test('production validates a strong secret and reports every misconfiguration in one pass without leaking values', () => {
  withEnv({ NODE_ENV: 'production', JWT_SECRET: VALID_SECRET }, () => {
    assert.doesNotThrow(validateProductionEnv);
  });
  withEnv({ NODE_ENV: 'production', JWT_SECRET: 'replace-with-a-long-random-secret', OPEN_ACCESS: 'true', NO_LOGIN: 'true' }, () => {
    assert.throws(validateProductionEnv, (err) => {
      assert.match(err.message, /Set JWT_SECRET to a long random secret of at least 32 characters in production\./);
      assert.match(err.message, /OPEN_ACCESS and NO_LOGIN must be disabled in production\./);
      assert.ok(!err.message.includes('replace-with-a-long-random-secret'), 'error must never contain the secret value');
      return true;
    });
  });
  withEnv({ NODE_ENV: 'production', JWT_SECRET: VALID_SECRET, OPEN_ACCESS: 'true' }, () => {
    assert.throws(validateProductionEnv, (err) => {
      assert.match(err.message, /OPEN_ACCESS and NO_LOGIN must be disabled in production\./);
      assert.ok(!err.message.includes('JWT_SECRET'), 'a valid secret must not be flagged');
      return true;
    });
  });
  withEnv({ NODE_ENV: 'production', OPEN_ACCESS: 'true' }, () => {
    assert.throws(validateProductionEnv, /OPEN_ACCESS and NO_LOGIN must be disabled in production\./);
  });
});

test('validation is inert outside production and refuses to run with guards disabled on Render', () => {
  withEnv({}, () => {
    assert.doesNotThrow(validateProductionEnv);
    assert.doesNotThrow(() => signToken({ id: 1, username: 'u', role_name: 'staff' }));
  });
  withEnv({ RENDER: 'true' }, () => {
    assert.throws(validateProductionEnv, /NODE_ENV must be set to "production" on Render/);
  });
});

test('production token flow: HS256 preserved, dev fallback never used', () => {
  withEnv({ NODE_ENV: 'production', JWT_SECRET: VALID_SECRET }, () => {
    const token = signToken({ id: 7, username: 'admin', role_name: 'admin' });
    const decoded = jwt.decode(token, { complete: true });
    assert.equal(decoded.header.alg, 'HS256');
    const payload = verifyToken(token);
    assert.equal(payload.sub, 7);
    assert.equal(payload.username, 'admin');
  });
  withEnv({ NODE_ENV: 'production' }, () => {
    assert.throws(() => signToken({ id: 1, username: 'u', role_name: 'staff' }), /Set JWT_SECRET to a long random secret of at least 32 characters in production\./);
  });
  withEnv({ NODE_ENV: 'production', JWT_SECRET: 'too-short-for-production-use' }, () => {
    const stale = jwt.sign({ sub: 1 }, 'dev-secret-CHANGE-ME');
    assert.throws(() => verifyToken(stale), /Set JWT_SECRET to a long random secret of at least 32 characters in production\./);
  });
});
