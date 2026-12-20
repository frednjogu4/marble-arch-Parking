// Security remediation tests: auth revocation, HttpOnly cookie + CSRF, rate limiting, CSP, IDOR, idempotency.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.JWT_SECRET = 'security-test-secret-0123456789abcdef';
process.env.SEED_ADMIN_PASSWORD = 'StrongTestPassword!99';
process.env.OPEN_ACCESS = 'false';
process.env.NO_LOGIN = 'false';
process.env.LOGIN_RATE_LIMIT_MAX = '15';

const { createApp, openDatabase } = require('./server');

let base, db, server, tmpDir, roles = {};

function parseSetCookies(res) {
  const arr = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  const map = {};
  for (const c of arr) {
    const [pair] = c.split(';');
    const idx = pair.indexOf('=');
    if (idx > 0) map[pair.slice(0, idx).trim()] = { value: decodeURIComponent(pair.slice(idx + 1).trim()), raw: c };
  }
  return map;
}

async function req(method, p, { body, token, cookie, csrf, idempotencyKey } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  if (cookie) headers.cookie = cookie;
  if (csrf) headers['x-csrf-token'] = csrf;
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  const res = await fetch(base + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, res, cookies: parseSetCookies(res) };
}

test.before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ma-sec-'));
  db = await openDatabase(path.join(tmpDir, 'sec.db'));
  server = createApp(db, { dbPath: path.join(tmpDir, 'sec.db'), backupDir: path.join(tmpDir, 'backups') }).listen(0);
  await new Promise(r => server.on('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'StrongTestPassword!99' } });
  assert.equal(login.status, 200);
  const r = await req('GET', '/api/roles', { token: login.json.token });
  for (const role of r.json.data) roles[role.name] = role.id;
});

test.after(async () => {
  server.close();
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('security headers include active Content-Security-Policy and hide x-powered-by', async () => {
  const r = await req('GET', '/api/health');
  assert.equal(r.status, 200);
  const csp = r.res.headers.get('content-security-policy') || '';
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'self'/);
  assert.equal(r.res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.res.headers.get('x-powered-by'), null);
});

test('unauthorized and tampered JWT requests are rejected with 401', async () => {
  const noAuth = await req('GET', '/api/dashboard');
  assert.equal(noAuth.status, 401);
  const badJwt = await req('GET', '/api/dashboard', { token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjF9.bad' });
  assert.equal(badJwt.status, 401);
});

test('HttpOnly cookie auth + double-submit CSRF protection enforced on mutations', async () => {
  const login = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'StrongTestPassword!99' } });
  assert.equal(login.status, 200);
  assert.ok(login.cookies.ma_session, 'ma_session cookie must be set');
  assert.ok(login.cookies.ma_csrf, 'ma_csrf cookie must be set');
  assert.match(login.cookies.ma_session.raw, /HttpOnly/i);
  assert.match(login.cookies.ma_session.raw, /SameSite=Lax/i);

  const cookieHeader = `ma_session=${encodeURIComponent(login.cookies.ma_session.value)}; ma_csrf=${encodeURIComponent(login.cookies.ma_csrf.value)}`;

  // Safe GET works with cookie alone
  const me = await req('GET', '/api/auth/me', { cookie: cookieHeader });
  assert.equal(me.status, 200);
  assert.equal(me.json.user.username, 'admin');

  // Mutating POST without CSRF header MUST fail 403
  const noCsrf = await req('POST', '/api/validations', { cookie: cookieHeader, body: { notes: 'no-csrf' } });
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.json.error.code, 'CSRF_INVALID');

  // Mutating POST with wrong CSRF header MUST fail 403
  const badCsrf = await req('POST', '/api/validations', { cookie: cookieHeader, csrf: 'wrong-token', body: { notes: 'bad-csrf' } });
  assert.equal(badCsrf.status, 403);

  // Mutating POST with matching CSRF header MUST succeed
  const okCsrf = await req('POST', '/api/validations', { cookie: cookieHeader, csrf: login.cookies.ma_csrf.value, body: { notes: 'valid-csrf' } });
  assert.equal(okCsrf.status, 201);
});

test('logout immediately revokes JWT server-side (cannot be reused)', async () => {
  const login = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'StrongTestPassword!99' } });
  const tok = login.json.token;
  assert.equal((await req('GET', '/api/auth/me', { token: tok })).status, 200);
  const out = await req('POST', '/api/auth/logout', { token: tok });
  assert.equal(out.status, 200);
  const reuse = await req('GET', '/api/auth/me', { token: tok });
  assert.equal(reuse.status, 401);
});

test('password change and admin password reset revoke prior sessions immediately', async () => {
  const admin = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'StrongTestPassword!99' } });
  const aTok = admin.json.token;
  const created = await req('POST', '/api/users', {
    token: aTok,
    body: { full_name: 'Revoke Test', username: 'sec_user', password: 'Password!1', role_id: roles['Cashier'] }
  });
  assert.equal(created.status, 201);

  const l1 = await req('POST', '/api/auth/login', { body: { username: 'sec_user', password: 'Password!1' } });
  const l2 = await req('POST', '/api/auth/login', { body: { username: 'sec_user', password: 'Password!1' } });
  assert.equal(l1.status, 200);
  assert.equal(l2.status, 200);

  // Change password using l1 -> l2 must be invalidated, new token returned for l1
  const ch = await req('POST', '/api/auth/change-password', {
    token: l1.json.token,
    body: { current_password: 'Password!1', new_password: 'Password!2' }
  });
  assert.equal(ch.status, 200);
  assert.equal((await req('GET', '/api/auth/me', { token: l2.json.token })).status, 401);
  assert.equal((await req('GET', '/api/auth/me', { token: ch.json.token })).status, 200);

  // Admin resets password -> ch.json.token must be invalidated
  const rst = await req('POST', `/api/users/${created.json.id}/reset-password`, {
    token: aTok,
    body: { password: 'Password!3' }
  });
  assert.equal(rst.status, 200);
  assert.equal((await req('GET', '/api/auth/me', { token: ch.json.token })).status, 401);
});

test('complimentary endpoint works (regression for missing JOIN SQL bug)', async () => {
  const admin = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'StrongTestPassword!99' } });
  const r = await req('GET', '/api/complimentary', { token: admin.json.token });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(Array.isArray(r.json.data));
});

test('notification read enforces ownership/role audience scoping (IDOR protection)', async () => {
  const admin = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'StrongTestPassword!99' } });
  const aTok = admin.json.token;
  // Create a cashier account & an admin-only notification
  const cRes = await req('POST', '/api/users', {
    token: aTok,
    body: { full_name: 'Cashier IDOR', username: 'idor_cashier', password: 'Password!1', role_id: roles['Cashier'] }
  });
  assert.equal(cRes.status, 201);
  const cLogin = await req('POST', '/api/auth/login', { body: { username: 'idor_cashier', password: 'Password!1' } });
  const ins = db.prepare("INSERT INTO notifications (type, title, message, link, audience_role, created_at) VALUES ('sec','Admin only','Secret','', 'Administrator', ?)")
    .run(new Date().toISOString());
  const attempt = await req('POST', `/api/notifications/${ins.lastInsertRowid}/read`, { token: cLogin.json.token });
  assert.equal(attempt.status, 403);
});

test('idempotency-key deduplicates vehicle entry requests', async () => {
  const admin = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'StrongTestPassword!99' } });
  const aTok = admin.json.token;
  const cats = await req('GET', '/api/categories', { token: aTok });
  const dailyId = cats.json.data.find(c => c.code === 'daily').id;
  const key = 'idem-entry-test-001';
  const r1 = await req('POST', '/api/sessions/entry', {
    token: aTok, idempotencyKey: key,
    body: { registration: 'KZZ100A', category_id: dailyId }
  });
  assert.equal(r1.status, 201);
  const r2 = await req('POST', '/api/sessions/entry', {
    token: aTok, idempotencyKey: key,
    body: { registration: 'KZZ100A', category_id: dailyId }
  });
  assert.equal(r2.status, 201);
  assert.equal(r2.res.headers.get('x-idempotent-replay'), 'true');
  assert.equal(r2.json.data.ticket_no, r1.json.data.ticket_no);
});

test('malformed JSON returns clean 400 without stack trace', async () => {
  const res = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{broken-json'
  });
  assert.equal(res.status, 400);
  const json = await res.json();
  assert.equal(json.error.code, 'INVALID_JSON');
  assert.equal(json.stack, undefined);
});

test('login rate limiting enforces 429 after threshold', async () => {
  let saw429 = false;
  for (let i = 0; i < 20; i++) {
    const r = await req('POST', '/api/auth/login', { body: { username: 'nouser', password: 'wrong' } });
    if (r.status === 429) { saw429 = true; break; }
  }
  assert.ok(saw429, 'Expected 429 rate limit response after repeated login attempts');
});
